import { defaultCommandRunner, type CommandRunner } from "./command-runner.js";
import { classifyText } from "./failure.js";
import type { AgentUsage } from "./hive-protocol.js";
import {
  AgentCancelledError,
  classifiedFailure,
  type AgentAccessMode,
  type AgentReply,
  type AgentReplyInput,
  type AgentResponder,
} from "./responder.js";

/**
 * ZCode（智谱 AutoClaw 2.x 桌面端内置的 Agent CLI，`zcode -p ... --json`）的单轮结果。
 * 实测 0.17.1：{ sessionId: "sess_…", turnId, response, usage: { inputTokens, outputTokens, cacheReadTokens, … }, projection }
 */
type ZCodeResult = {
  sessionId?: string;
  response?: string;
  error?: unknown;
  usage?: {
    modelRequestCount?: number;
    inputTokens?: number;
    outputTokens?: number;
    cacheReadTokens?: number;
    cacheWriteTokens?: number;
  };
  projection?: { contextUsed?: number; contextWindow?: number };
};

/**
 * 访问档位对应 ZCode 的权限模式：只读用 plan（不改文件、不跑有副作用的命令），
 * 工作区用 edit，完全访问用 yolo。ZCode 的 -p 默认是 yolo，所以只读档必须显式传。
 */
export function zcodeMode(access: AgentAccessMode): string {
  switch (access) {
    case "read-only":
      return "plan";
    case "workspace":
      return "edit";
    case "full":
      return "yolo";
  }
}

/** 新会话或需要刷新规则时才把规则拼进消息，避免每轮重复堆积在会话历史里 */
function withInstructions(input: AgentReplyInput): string {
  return !input.threadId || input.refreshInstructions
    ? `${input.instructions}\n\n---\n\n${input.prompt}`
    : input.prompt;
}

function toUsage(result: ZCodeResult): AgentUsage | undefined {
  const usage = result.usage;
  if (!usage) return undefined;
  const cacheReadTokens = usage.cacheReadTokens ?? 0;
  const cacheWriteTokens = usage.cacheWriteTokens ?? 0;
  // ZCode 的 inputTokens 含缓存读写；Hive 的四个输入桶互斥，扣掉缓存部分
  const inputTokens = Math.max(0, (usage.inputTokens ?? 0) - cacheReadTokens - cacheWriteTokens);
  const contextUsed = result.projection?.contextUsed;
  const contextWindow = result.projection?.contextWindow;
  return {
    inputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    outputTokens: usage.outputTokens ?? 0,
    requests: usage.modelRequestCount ?? 1,
    peakContextTokens: contextUsed ?? 0,
    peakCacheWriteTokens: cacheWriteTokens,
    ...(contextUsed ? { lastContextTokens: contextUsed } : {}),
    ...(contextWindow ? { contextWindow } : {}),
  };
}

export class ZCodeResponder implements AgentResponder {
  constructor(
    private readonly options: {
      command: string;
      /** 排在 ZCode 参数前面的参数：用 App 自带的 node 跑时是 zcode.cjs 的路径 */
      commandArgs?: string[];
      cwd: string;
      access: AgentAccessMode;
      runner?: CommandRunner;
    },
  ) {}

  async reply(input: AgentReplyInput): Promise<AgentReply> {
    const args = [
      ...(this.options.commandArgs ?? []),
      "-p",
      withInstructions(input),
      "--json",
      "--mode",
      zcodeMode(this.options.access),
      "--cwd",
      this.options.cwd,
    ];
    if (input.threadId) args.push("--resume", input.threadId);

    let result;
    try {
      result = await (this.options.runner ?? defaultCommandRunner)(this.options.command, args, {
        cwd: this.options.cwd,
        ...(input.signal ? { signal: input.signal } : {}),
      });
    } catch (error) {
      if (error instanceof AgentCancelledError) throw error;
      const reason = zcodeErrorReason(error instanceof Error ? error.message : String(error));
      // 续接的会话被删掉时报 "Session not found"：归为会话失效，Bridge 会开新会话重来
      const failure = classifiedFailure(classifyText(reason), reason, input.threadId, false);
      if (failure) throw failure;
      throw new Error(`ZCode 执行失败：${reason}`, { cause: error });
    }

    const payload = parseZCodeOutput(result.stdout);
    if (!payload) {
      throw new Error(
        `ZCode 返回了无法解析的 JSON：${result.stdout.trim().slice(0, 300) || result.stderr.trim().slice(0, 300)}`,
      );
    }
    const threadId = payload.sessionId ?? input.threadId;
    if (threadId) input.onSession?.(threadId);
    const usage = toUsage(payload);
    if (usage) input.onUsage?.(usage);

    const text = payload.response?.trim();
    if (!text) {
      const detail = payload.error ? JSON.stringify(payload.error).slice(0, 240) : "";
      const message = `ZCode 没有返回可发送的文本。${detail}`;
      const failure = classifiedFailure(classifyText(message), message, input.threadId, true);
      if (failure) throw failure;
      throw new Error(message);
    }
    return { text, ...(threadId ? { threadId } : {}), ...(usage ? { usage } : {}) };
  }
}

/**
 * ZCode 出错时 stderr 先是一行 "Error: …"，后面跟着打包后的整段源码（几十 KB）。
 * 只取 Error 行（去掉 traceId），找不到就取第一行，免得把源码塞进失败说明。
 */
export function zcodeErrorReason(stderr: string): string {
  const lines = stderr.split(/\r?\n/).map((line) => line.trim());
  const line =
    lines.find((item) => /^(?:\w*Error|Error):\s/.test(item)) ?? lines.find(Boolean) ?? "";
  return (
    line
      .replace(/^Error:\s*/, "")
      .replace(/\s*\(traceId:[^)]*\)\s*$/, "")
      .slice(0, 300) || "未知错误"
  );
}

/**
 * stdout 前面可能有非 JSON 的日志行（例如 "ZCode Built-in updated revision=52 source=CDN"），
 * 取第一个以 { 开头的行到结尾当作 JSON。
 */
export function parseZCodeOutput(stdout: string): ZCodeResult | undefined {
  const trimmed = stdout.trim();
  const candidates = [trimmed];
  const start = trimmed.search(/^\{/m);
  if (start > 0) candidates.push(trimmed.slice(start));
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate) as unknown;
      if (parsed && typeof parsed === "object") return parsed as ZCodeResult;
    } catch {
      // 换下一个候选
    }
  }
  return undefined;
}

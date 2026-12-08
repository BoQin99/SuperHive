import { accessSync, constants, statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

/** 装在桌面 App 里、不放进 PATH 的 CLI：zcode（智谱 AutoClaw 2.x 桌面端内置） */
export type AppCliProvider = "zcode";

/** 用 App 自带的 node 跑 App 里的脚本：command 是 node，args 是脚本路径 */
export type AppCli = { command: string; args: string[]; app: string };

export type AppCliEnv = {
  home?: string;
  platform?: NodeJS.Platform;
  pathValue?: string;
  /** 放 App 的目录；默认 /Applications 和 ~/Applications */
  applicationDirs?: string[];
  isExecutable?: (file: string) => boolean;
  isFile?: (file: string) => boolean;
};

function defaultIsFile(file: string): boolean {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

function defaultIsExecutable(file: string): boolean {
  try {
    accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** ZCode 在 AutoClaw2.app 里的位置（相对 App 根目录）：自带的 node 和 CLI 脚本。apps/server 的 agent-clis.ts 有一份逐字一致的，由 app-cli.test.ts 核对 */
export const ZCODE_APP_NAME = "AutoClaw2.app";
export const ZCODE_APP_NODE = ["Contents", "Resources", "app", "vendor", "node", "bin", "node"];
export const ZCODE_APP_SCRIPT = ["Contents", "Resources", "app", "vendor", "zcode", "zcode.cjs"];

/**
 * 在 App 里找 CLI（只认 macOS，AutoClaw 2.x 只有 Mac 版）：AutoClaw2.app 的
 * Resources/app/vendor/node/bin/node 跑 vendor/zcode/zcode.cjs。/Applications 和 ~/Applications 都找
 */
export function findAppCli(_provider: AppCliProvider, env: AppCliEnv = {}): AppCli | undefined {
  if ((env.platform ?? process.platform) !== "darwin") return undefined;
  const home = env.home ?? homedir();
  const isExecutable = env.isExecutable ?? defaultIsExecutable;
  const isFile = env.isFile ?? defaultIsFile;
  const roots = env.applicationDirs ?? ["/Applications", path.join(home, "Applications")];
  for (const root of roots) {
    const app = path.join(root, ZCODE_APP_NAME);
    const node = path.join(app, ...ZCODE_APP_NODE);
    const script = path.join(app, ...ZCODE_APP_SCRIPT);
    if (isExecutable(node) && isFile(script)) return { command: node, args: [script], app };
  }
  return undefined;
}

function onPath(name: string, pathValue: string, isExecutable: (file: string) => boolean) {
  return pathValue
    .split(path.delimiter)
    .filter((dir) => path.isAbsolute(dir))
    .some((dir) => isExecutable(path.join(dir, name)));
}

/**
 * 实际要起的命令：显式给了 --zcode（不是默认的命令名）、或 PATH 上有 zcode 时照用；
 * 否则到 App 里找，网页起的本机 Agent 不用写包装脚本。都找不到时原样返回，由启动失败给出说明
 */
export function resolveAppCli(
  provider: AppCliProvider,
  command: string,
  env: AppCliEnv = {},
): { command: string; args: string[]; app?: string } {
  const isExecutable = env.isExecutable ?? defaultIsExecutable;
  if (command !== provider) return { command, args: [] };
  if (onPath(provider, env.pathValue ?? process.env.PATH ?? "", isExecutable)) {
    return { command, args: [] };
  }
  return findAppCli(provider, env) ?? { command, args: [] };
}

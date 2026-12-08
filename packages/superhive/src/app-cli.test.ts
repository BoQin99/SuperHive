import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { findAppCli, resolveAppCli } from "./app-cli.js";

const NODE = "/Applications/AutoClaw2.app/Contents/Resources/app/vendor/node/bin/node";
const SCRIPT = "/Applications/AutoClaw2.app/Contents/Resources/app/vendor/zcode/zcode.cjs";

function env(files: string[], extra: { platform?: NodeJS.Platform; pathValue?: string } = {}) {
  const set = new Set(files);
  return {
    home: "/h",
    platform: extra.platform ?? ("darwin" as const),
    pathValue: extra.pathValue ?? "/usr/bin",
    isExecutable: (file: string) => set.has(file),
    isFile: (file: string) => set.has(file),
  };
}

describe("findAppCli", () => {
  it("runs ZCode with the node that ships with AutoClaw2", () => {
    expect(findAppCli("zcode", env([NODE, SCRIPT]))).toEqual({
      command: NODE,
      args: [SCRIPT],
      app: "/Applications/AutoClaw2.app",
    });
  });

  it("also looks in ~/Applications", () => {
    const node = "/h/Applications/AutoClaw2.app/Contents/Resources/app/vendor/node/bin/node";
    const script = "/h/Applications/AutoClaw2.app/Contents/Resources/app/vendor/zcode/zcode.cjs";
    expect(findAppCli("zcode", env([node, script]))?.app).toBe("/h/Applications/AutoClaw2.app");
  });

  it("needs both the node and the script, and only on macOS", () => {
    expect(findAppCli("zcode", env([SCRIPT]))).toBeUndefined();
    expect(findAppCli("zcode", env([NODE]))).toBeUndefined();
    expect(findAppCli("zcode", env([NODE, SCRIPT], { platform: "linux" }))).toBeUndefined();
  });
});

describe("resolveAppCli", () => {
  it("keeps an explicit command", () => {
    expect(resolveAppCli("zcode", "/opt/zcode-wrapper.sh", env([NODE, SCRIPT]))).toEqual({
      command: "/opt/zcode-wrapper.sh",
      args: [],
    });
  });

  it("prefers zcode on PATH", () => {
    expect(
      resolveAppCli(
        "zcode",
        "zcode",
        env([NODE, SCRIPT, "/usr/local/bin/zcode"], { pathValue: "/usr/local/bin" }),
      ),
    ).toEqual({ command: "zcode", args: [] });
  });

  it("falls back to the app, then to the bare command", () => {
    expect(resolveAppCli("zcode", "zcode", env([NODE, SCRIPT]))).toEqual({
      command: NODE,
      args: [SCRIPT],
      app: "/Applications/AutoClaw2.app",
    });
    expect(resolveAppCli("zcode", "zcode", env([]))).toEqual({ command: "zcode", args: [] });
  });
});

describe("app path constants", () => {
  // apps/server/src/agent-clis.ts 也在 App 里找 ZCode（给「Agent 运行时」页面用），两份路径要逐字一致，否则页面和 Bridge 找到的不是同一个
  it("apps/server and packages/superhive look for ZCode in the same place inside AutoClaw2.app", () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const constants = (file: string) =>
      readFileSync(file, "utf8")
        .split("\n")
        .filter((line) => /^export const ZCODE_APP_(NAME|NODE|SCRIPT) = /.test(line));
    const mine = constants(path.join(here, "app-cli.ts"));
    const server = constants(path.join(here, "../../../apps/server/src/agent-clis.ts"));
    expect(mine).toHaveLength(3);
    expect(server).toEqual(mine);
  });
});

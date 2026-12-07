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

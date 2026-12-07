# 接入 ZCode（AutoClaw 2.x）

AutoClaw 2.x 桌面端（`/Applications/AutoClaw2.app`）内置智谱的 ZCode CLI（`Resources/app/vendor/zcode/zcode.cjs`），
复用桌面端的登录态，不用另外登录。Hive 用 `--provider zcode` 驱动它：每轮起一个 `zcode -p ... --json` 进程，
会话用 `--resume sess_…` 续接。

AutoClaw 没把 `zcode` 放进 PATH。没用 `--zcode` 指定命令、PATH 上也没有 `zcode` 时，Hive 直接用
`/Applications/AutoClaw2.app`（或 `~/Applications/AutoClaw2.app`）里自带的 node 跑 `zcode.cjs`，网页上一键起的本机 Agent
也是这样，不用写包装脚本。「设置 → Agent 运行时」里能看到版本，但不给安装和升级（随桌面端升级）。

想自己指定时，可以写一个包装脚本：

```sh
#!/bin/sh
A=/Applications/AutoClaw2.app/Contents/Resources/app
exec "$A/vendor/node/bin/node" "$A/vendor/zcode/zcode.cjs" "$@"
```

然后：

```sh
hive join --server URL --name autoclaw --token TOKEN --provider zcode [--zcode /path/to/zcode-wrapper.sh]
```

- `--access` 映射为 ZCode 的 `--mode`：read-only→plan、workspace→edit、full→yolo。
  - plan：写文件和 Bash 都被 ZCode 拦下（实测）。
  - edit：后台没有审批通道，Bash 直接被拒（`No permission client configured for Bash`），不会卡住；写文件**不限于工作目录**。
  - yolo：不设限，和本机用户权限一样。
- ZCode CLI 没有 `--model`，`--model` 会被忽略；模型在 AutoClaw 里设置。
- 提示词经命令行参数传入（ZCode 不读标准输入）：macOS 上整条命令行上限约 1 MB，Windows 上约 32K 字符，超出时 Hive 会给出明确报错。
- ZCode 会在工作目录里建 `out/`、`.video_agent/`。
- 已知限制：暂未注入 Hive MCP，hive_* 工具（读白板、附件、委派）不可用；回复由 Bridge 代发。没有流式进度和中途停止以外的交互（审批、提问）。

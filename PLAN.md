### What we're doing

将仓库重构为 pnpm monorepo，把 ACP/Pi 连接、会话状态、实时事件广播与保活逻辑抽离到零 `vscode` 依赖的独立 Daemon CLI（本地 HTTP + WebSocket），并将现有 VSCode Extension 改为按需自动拉起并连接该 Daemon。这样多个 VSCode 窗口和后续的 Desktop App 可以共用同一套后台会话与实时对话流，不再重复拉起 agent 进程。

### Steps

1. [x] 搭建 pnpm monorepo 结构（`packages/shared`、`packages/daemon`、`apps/vscode`），迁移现有共享类型与 VSCode Extension/Webview 代码并保证 `pnpm typecheck && pnpm build` 通过。
2. [x] 将零 `vscode` 依赖的后端模块（`agentBackend`、`acpClient`、`piBackend`、`sessionStore`、`keepalive`、`skillScanner`、`usageService`）迁入 `packages/daemon`，实现独立配置文件（`~/.vscode-chat/config.json`）与按 workspace 管理的 runtime。
3. [x] 实现 Daemon 的本地 HTTP + WebSocket 服务与 `sessionId` 订阅表，支持多客户端共享会话列表、实时同步同一会话的流式事件，并将 `KeepaliveManager` 改为仅对活跃订阅数 > 0 的会话保活。
4. [x] 实现 Daemon CLI（`start` / `stop` / `status`）及运行时状态文件（`~/.vscode-chat/daemon.json`，记录 PID、端口与本地 token），支持后台常驻、防重复启动与残留状态清理。
5. [x] 在 `apps/vscode` 中实现 `DaemonClient`（健康探测、按需自动拉起 Daemon、自动重连与订阅同步），将 `extension.ts` 从直连 backend 切换为走 Daemon，同时保留 VSCode 专属能力（Webview 宿主、Diff、批注、工作区上下文与纯 UI 设置）。
6. [x] 跑通全量类型检查、构建与端到端验证（CLI 启停、插件自动拉起、多窗口同步、断连停保活），并更新 `README.md`。

### What we're NOT doing

- 暂不开发 Desktop App，也不在本次将 Webview 拆成独立前端 UI 包
- Daemon CLI 不提供终端交互式聊天或会话管理子命令，只做 `start` / `stop` / `status` 守护进程管理
- 不支持远程访问、局域网暴露或多用户鉴权（仅绑定 `127.0.0.1` 本地回环 + 本地 token）
- 不改动现有 Webview UI 交互或重做 Diff/批注功能

### How we'll know it works

1. 手动执行 Daemon CLI 的 `start` / `status` / `stop` 可正常拉起、查询并干净停止常驻进程；停止后直接打开 VSCode Extension，插件能自动拉起 Daemon 并正常对话。
2. 打开两个 VSCode 窗口（或 Sidebar + Tab）连到同一个 Daemon 并打开同一会话，在一端发送消息时另一端实时同步流式输出与工具调用，会话列表保持一致。
3. 会话处于打开状态时按配置触发保活；关闭所有订阅该会话的面板/窗口后，Daemon 侧活跃订阅归 0 并停止继续向该会话发送保活 ping。

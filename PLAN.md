### What we're doing

Add live session reply status (`Responding`, `Running tool`, `Error`, `Idle`) and one-click jump-to-VS-Code (`vscode://local.vscode-chat/open`) to the daemon dashboard. This lets you glance at a pinned dashboard tab to see which sessions are actively working or errored, and click straight into that exact chat view in VS Code.

### Steps

1. ~~**Daemon reply status**: Add a `getSessionReplyState(agentId, sessionId)` helper in `packages/daemon/src/workspaceRuntime.ts` deriving `state` (`responding` / `running_tool` / `error` / `idle`), optional `activeTool` label, and `lastTurnError` from `runtime.store` (`isSessionStreaming`, in-progress tool calls, last error).~~ (done)
2. ~~**Dashboard API payload**: Expose `replyState` (plus `activeTool` and `lastTurnError`) on active sessions in `buildDashboardPayload()` in `packages/daemon/src/server.ts`, with tests in `packages/daemon/test/server.test.ts`.~~ (done)
3. ~~**Dashboard status display**: Render concise English status indicators (`Responding`, `Running tool`, `Error`, `Idle`) in active session rows, the session drawer, and the browser tab title when any session is responding or errored in `packages/daemon/src/dashboard.ts`.~~ (done)
4. ~~**VS Code URI handler**: Register `vscode.window.registerUriHandler` in `apps/vscode/src/extension/extension.ts` for `/open?workspace=<workspaceKey>&agent=<agentId>&session=<sessionId>`: reveal an existing tab/sidebar displaying that session if found, otherwise open a chat tab for that session.~~ (done)
5. ~~**Jump button in dashboard**: Add an `Open in VS Code` action link (`vscode://local.vscode-chat/open?...`) on each active session row and inside the session drawer in `packages/daemon/src/dashboard.ts`.~~ (done)
6. ~~**Docs & verify**: Update `docs/dashboard-design.md` with the reply status and jump behavior, then run `pnpm run check` and test jumping to an active session in VS Code.~~ (done — `pnpm run check` verified; manual VS Code URI test left to user)

### What we're NOT doing

- No WebSocket/SSE push upgrade on the dashboard; keep the existing 5s poll.
- No daemon-to-window RPC routing for multi-window disambiguation; rely on `vscode://` URI handler first.
- No tool output streaming, full error logs, or turn history timeline inside the dashboard.
- No auto-opening a closed VS Code workspace folder if it is not already open.
- No Chinese/English language switch; keep all dashboard UI copy in English per `docs/dashboard-design.md`.

### How we'll know it works

1. Start a prompt in VS Code: within 5 seconds the dashboard shows that session as `Responding` (or `Running tool` during a tool call) and returns to `Idle` when finished; trigger a turn error and it shows `Error`.
2. Click `Open in VS Code` on an open session row (or in its drawer): VS Code comes to the foreground and reveals that exact chat tab or sidebar session.
3. Click `Open in VS Code` on a session that is active in the daemon but not currently open in a tab: VS Code opens a chat tab loaded with that session.

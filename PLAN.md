### What we're doing

Build a pure-TSX native desktop app in `apps/nsh` as the primary client for `duneagent` (replacing WebUI as the daily driver, keeping `packages/webui` as fallback). The NSH app covers **Personal Agent** (continuous thread, streaming Markdown, Approval Inbox with editable reply drafts, memories, macOS menu bar tray, and native notifications) and **Dashboard overview** (quota, usage, active sessions overview, daemon connection/settings). Project-level coding chats stay in `apps/vscode` and are intentionally excluded.

### Steps

1. ~~**Extract transport-agnostic `packages/client-core`**: Create a zero-DOM, zero-Node package wrapping `duneagent` `/health`, WebSocket RPC (`request`, `onEvent`, `onStatus`, auto-reconnect, optional Bearer token), and shared typed selectors for Dashboard (`dashboard/get`) and Personal Agent (`personalAgent/get`, `personalAgent/send`, `personalAgent/approvals/decide`, `personalAgent/memories/*`). Support both browser `WebSocket` and NSH `websocket` module via a minimal socket adapter.~~ (done)
2. ~~**Scaffold `apps/nsh` (pure TSX, zero Rust)**: Initialize `apps/nsh` with `nsh.json` (`--template ts`), wire workspace TypeScript checking via repo `tsc` (so corporate TLS interception on `nsh check` TS7 download does not block CI/local checks), and add `nsh test` / `nsh build` scripts.~~ (done)
3. ~~**Build native shell, Tray, and Notifications**: Implement the main `<Window id="main">` navigation shell (Personal Agent / Dashboard tabs + connection bar), reactive macOS `Tray` title with pending-approval count and quick actions, and `Notifications.show` / `Notifications.on("press")` deep-linking to the Approval Inbox.~~ (done)
4. ~~**Build Personal Agent native view**: Implement the continuous conversation timeline with lightweight native `MarkdownView` (headings, lists, code blocks, inline code/bold/links, streaming updates), composer, Approval Inbox cards (including editable `reply_draft` textarea, approve/reject actions, and dispatch status), and Memories panel.~~ (done)
5. ~~**Build Dashboard overview native view**: Port Dashboard overview cards from WebUI — Quota summary, Usage metrics (day/week/month range toggle), active Sessions list across workspaces (status + open/focus actions, no embedded coding chat), and Daemon connection/pairing settings.~~ (done)
6. **Slim down Personal Agent backend & add daily work patrol (follow-up phase)**: Disable/strip heavy cross-project coding orchestration tools from default Personal Agent prompts, introduce lightweight `USER.md` / `MEMORY.md` / daily-note memory files, and add deterministic read-only local repo/worktree scanning paired with whitelisted Jira MCP tools to detect deployed-but-uncommented tickets and surface draft replies in the Approval Inbox.

### What we're NOT doing

- No `Chats` coding-session view in `apps/nsh` — project coding conversations stay in `apps/vscode`.
- No Rust crate / `nshm` extensions in `apps/nsh` — keep it 100% pure TSX using NSH 0.11+ built-in APIs.
- No Microsoft Teams Bot or Kanban/War-Room multi-agent orchestration (Eta / Multica style).
- No removal of `packages/webui` — keep it intact as the fallback web client.
- Do not restart the running `duneagent` daemon during development/testing unless explicitly requested.

### How we'll know it works

1. `pnpm run check` passes in `vscode-chat` (including `packages/client-core` typecheck/tests and `apps/nsh` `tsc` check), and `nsh test && nsh build` passes in `apps/nsh`.
2. Running `nsh dev apps/nsh` opens the native macOS window, connects to the running local `duneagent` daemon over WebSocket RPC, renders real Dashboard quota/usage/sessions and Personal Agent turns/approvals/memories, and updates live on WS events.
3. Menu bar `Tray` reflects pending approval count; triggering a notification and clicking it focuses the main window on the Approval Inbox.
4. Approving or rejecting a `reply_draft` in `apps/nsh` dispatches through `personalAgent/approvals/decide` and updates status identically to WebUI.

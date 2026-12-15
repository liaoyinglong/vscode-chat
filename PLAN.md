### What we're doing

Surface sessions that are waiting for you (`Unread` finished replies and `Error` turns) prominently in the daemon dashboard so you can triage across workspaces and jump straight into the right VS Code chat. We reuse the existing `unreadCount` already tracked by the VS Code extension and sync it to the daemon through the existing `subscribe` message. When any session needs attention, a compact `Waiting for you` group appears at the top of Sessions and the browser tab title prioritizes `✦N`.

### Steps

1. ~~**Sync unread count in protocol & daemon**: Add optional `unreadCount?: number` to `PanelSubscription` / `subscribe` in `packages/shared/src/daemonProtocol.ts` and store it in `packages/daemon/src/server.ts`.~~ (done)
2. ~~**Expose unread count in dashboard API**: Compute per-session `unreadCount` (max across panels subscribed to that session) and `needsAttention` (`unreadCount > 0 || replyState === 'error'`) in `buildDashboardPayload()` in `packages/daemon/src/server.ts`, with a test in `packages/daemon/test/server.test.ts`.~~ (done)
3. ~~**Send unread count from VS Code**: Update `syncAttentionIndicators()` / `subscribePanel()` in `apps/vscode/src/extension/extension.ts` and `apps/vscode/src/extension/daemonClient.ts` so changes to a view's `unreadCount` (increment on hidden turn finish, reset when panel becomes visible) re-send `subscribe`.~~ (done)
4. ~~**Render `Waiting for you` & tab title**: In `packages/daemon/src/dashboard.ts`, render a highlighted `Waiting for you` group above the session list only when `needsAttention` sessions exist (with `Unread` / `Error` badges and `Open ↗`), highlight those rows, and prioritize `✦N ` in `document.title` over `● `.~~ (done)
5. ~~**Docs & verify**: Update `docs/dashboard-design.md` with the attention group and tab title rules, then run `pnpm run check`.~~ (done)

### What we're NOT doing

- No changes to `acpClient.ts` `session/request_permission` auto-approval behavior.
- No clearing unread state on `Open ↗` click; it clears only when the VS Code panel becomes visible.
- No showing both `✦N` and `●` simultaneously in the browser tab title; `✦N` takes priority.
- No browser notifications, sounds, or WebSocket/SSE push upgrade on the dashboard (keep 5s poll).
- No Chinese/English language switch; keep all dashboard UI copy in English.

### How we'll know it works

1. Hide a chat panel, let a reply finish (or hit a turn error): within 5 seconds the dashboard shows that session inside `Waiting for you` with an `Unread` or `Error` badge and the tab title starts with `✦1`.
2. While another session is actively streaming and the first is still unread, the tab title stays `✦1` (does not switch to `●`).
3. Click `Open ↗` to reveal the hidden VS Code panel: once it becomes visible, `unreadCount` resets to `0` and within 5 seconds the session leaves `Waiting for you` and `✦1` clears from the tab title.

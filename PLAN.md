### What we're doing

Add a `duneagent session send <targetId> <message>` CLI command and daemon HTTP endpoint so an Agent (or terminal) can send a message directly to another session across workspaces. The daemon wraps the delivered prompt with sender metadata, hop count, and reply instructions (`duneagent session send <senderId> ...`), while displaying a clear sender badge on the target session's chat timeline and updating the existing one-click copy button to include both `session read` and `session send` instructions.

### Steps

1. ~~**Add agent-message metadata to shared protocol**: Extend `PersistedTurn` / `ChatTurn` in `packages/shared/src/protocol.ts` and `packages/webui/src/chat/types.ts` with an optional `agentMessageFrom` field (`sessionId`, optional `title`, `hop`), and thread it through `SessionStore.appendUserTurn` and `WorkspaceRuntime.sendPrompt`.~~ (done)
2. ~~**Implement `sendSessionById` in daemon**: Refactor session lookup in `packages/daemon/src/server.ts` into a shared helper used by both `readSessionById` and a new `sendSessionById`, validating self-send (`from === targetId`), busy/active turn conflicts, and max-hop limits (default 6).~~ (done)
3. ~~**Wrap prompt envelope and optional `--wait`**: Build the prompt envelope with sender info, hop count, and reply CLI instructions; send asynchronously by default, or await turn completion and return the assistant reply when `wait` is requested.~~ (done)
4. ~~**Expose HTTP endpoint and `duneagent session send` CLI**: Add `POST /api/sessions/:id/send` in `packages/daemon/src/httpApp.ts` and `session send <id> <message>` (`--from`, `--wait`, `--max-hops`, `--json`) in `packages/daemon/src/cli.ts`, reusing `ensureDaemonRunning`.~~ (done)
5. ~~**Render sender badge and update copy prompt in WebUI**: Display a sender badge on `agentMessageFrom` turns in `packages/webui/src/chat/components/ChatTimeline.tsx`, and update `buildSessionReadPrompt` in `packages/webui/src/chat/utils/sessionCopy.ts` so the existing copy button includes both `session read` and `session send` usage.~~ (done)
6. ~~**Add tests and run full verification**: Add unit/integration tests for `session send` (CLI parsing, envelope formatting, self-send/hop-limit guards, `--wait` / async behavior, and copy prompt output), then run `pnpm run check` without restarting the running `duneagent` daemon.~~ (done)

### What we're NOT doing

- No MCP server or built-in ACP/Pi tool wrapper — everything goes through the `duneagent` CLI.
- No automatic queuing when the target session already has a turn in progress (return a clear conflict error instead).
- No per-session opt-in/opt-out settings or allowlist UI — rely on self-send block, hop limit, and timeline Stop button.
- No separate "copy send prompt" button — keep the single existing copy button.

### How we'll know it works

1. Run `duneagent session send <B> "hello" --from <A>` and confirm Session B receives the message with sender & reply instructions, shows the sender badge in the timeline, and can reply back to `<A>`.
2. Send to the same session (`--from <A>` to `<A>`) or exceed the hop limit (e.g., `--max-hops 0` or >6 hops) and confirm the request is rejected with a clear error.
3. Click the existing copy button in the chat header or session drawer and confirm the copied prompt includes both `session read` and `session send`, and `pnpm run check` passes.

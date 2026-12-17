### What we're doing

Add `@` history session referencing to the shared `Composer` so you can pull a past conversation from the current workspace (merging all supported agents: `agy` and `pi`) into a new chat across both VS Code and the WebUI. When you send a prompt with referenced sessions, the daemon extracts the full clean `User` / `Assistant` text (stripping `toolCalls`, `thought`, and keepalive pings) and prepends it to the model prompt while keeping the chat timeline clean with compact reference badges.

### Steps

1. ~~**Extend shared protocol types**: Add `HistorySessionSummary` and `HistorySessionRef` types in `packages/shared` (`protocol.ts` and `daemonProtocol.ts`), add `sessions/listAll` RPC (returning current-workspace `agy` + `pi` sessions sorted by `updatedAt`), and add optional `historyRefs` to `prompt/send` and persisted user turns.~~ (done)
2. ~~**Implement daemon history formatting & injection**: Add a pure helper in `packages/daemon` to extract clean `User` / `Assistant` text from a `PersistedSession` (filtering out `toolCalls`, `thought`, and keepalive turns, with a safe character budget and truncation notice), and wire `sessions/listAll` plus `historyRefs` injection into `WorkspaceRuntime` and `server.ts`.~~ (done)
3. ~~**Pass workspace history into the shared `Composer`**: Expose `historySessions` on `Composer` props (`packages/webui/src/chat/`), populate it via `sessions/listAll` in `ChatsView.tsx` (WebUI) and `extension.ts` / `chatStore.ts` (VS Code), and keep it updated when sessions change.~~ (done)
4. ~~**Add history items to `@` mention popup**: Update `Composer.tsx` so typing `@` shows matching current-workspace history sessions (with agent badge `agy`/`pi` and relative time/title) alongside files, inserts an `@[title]` / pill token, and emits `historyRefs` on submit.~~ (done)
5. ~~**Render compact history badges in timeline**: Update `ChatTimeline.tsx` (and user turn persistence in `sessionStore.ts` / `chatStore.ts`) to display referenced history pills cleanly on sent user messages instead of raw injected transcript text.~~ (done)
6. ~~**Add tests and run full verification**: Add unit tests for history transcript filtering/truncation, `sessions/listAll` merging, and `Composer` `@` history selection, then run `pnpm run check` (`lint:ast && typecheck && test && build`) without restarting the running `duneagent` daemon.~~ (done)

### What we're NOT doing

- No `toolCalls` payloads, `thought` blocks, or keepalive ping turns in referenced history context.
- No scope picker (`last` / `recent N` / `full`)—always inject the full cleaned conversation (subject to the safety length cap).
- No cross-workspace history listing or semantic/vector search across transcripts.
- No separate toolbar button or modal outside the `@` mention menu, and no agent-callable `read_tab` / `send_to_tab` MCP tools.

### How we'll know it works

1. In a new VS Code or WebUI chat, type `@`, pick a past `agy` or `pi` session from the current workspace, send a follow-up question, and confirm the model answers using the prior conversation's decisions while the timeline only shows your prompt plus the compact session badge.
2. Reference a session that contains tool calls, thinking blocks, and keepalive pings, and verify (via tests/logs) that only clean `User` / `Assistant` text is injected into the daemon prompt.
3. Run `pnpm run check` and confirm `lint:ast`, `typecheck`, `test`, and `build` all pass.

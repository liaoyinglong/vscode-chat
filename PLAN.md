### What we're doing

Add a `duneagent session read <id>` CLI command and a one-click copy button in the chat UI so you can hand any session's context to an external terminal Agent across projects. By default, the CLI reuses `historyContext.ts` to output clean, recent `User` / `Assistant` text (within the 24,000-character budget), auto-starting the daemon if it is not running, while supporting `--full` and `--raw` when an Agent needs more detail.

### Steps

1. ~~**Add daemon session-read API**: Expose a local read-only endpoint in `packages/daemon/src/httpApp.ts` (and session lookup across registered workspaces/backends in `server.ts` / `workspaceRuntime.ts`) that fetches a session by ID and returns either formatted clean text (`default` / `--full`) or raw turns (`--raw`).~~ (done)
2. ~~**Add `duneagent session read` CLI command**: Extend `packages/daemon/src/cli.ts` to parse `session read <id>` with `--full`, `--raw`, and `--json`, call `ensureDaemonRunning` if the daemon is not up, query the daemon endpoint, and print the result to stdout.~~ (done)
3. ~~**Add one-click copy prompt in Chat UI**: Add a copy button in the active chat header and session drawer items (`packages/webui/src/chat/components/` and `ChatsView.tsx`) that copies the ready-to-paste instruction (`请运行 duneagent session read <id> 读取我在另一个会话中的上下文。`) to the clipboard with brief copied feedback.~~ (done)
4. ~~**Add tests and run verification**: Add unit/integration tests for session-read formatting/flags and CLI argument parsing, then run `pnpm run check` (`lint:ast && typecheck && test && build`) without restarting the running `duneagent` daemon.~~ (done)

### What we're NOT doing

- No MCP server or MCP tool for session reading.
- No cross-workspace `@@` picker or semantic search inside `Composer`.
- No remote pairing/token setup required for local CLI execution.
- No separate "copy raw ID only" vs "copy prompt" dropdown — just one-click copy of the full prompt.

### How we'll know it works

1. Click the copy button on a session in VS Code or WebUI, paste into a terminal Agent in another repo, and confirm the Agent runs `duneagent session read <id>` and receives the clean conversation context.
2. Stop the daemon (or test with a custom `--home` port), run `duneagent session read <id>`, and confirm it auto-starts the daemon and outputs the session text, with `--full` and `--raw` returning untruncated / raw turns.
3. Run `pnpm run check` and confirm `lint:ast`, `typecheck`, `test`, and `build` all pass.

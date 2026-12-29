# Personal Bot (NSH)

The Bot has one long-lived conversation. NSH and the web dashboard use the same daemon RPC. AGY / Pi / OMP remain the actual executors; the Bot layer does not implement LLM inference, tools or a second ACP client.

## Chat and context

- Native Markdown streaming, selection/quote, copy/edit/retry, images, file paths, drag/drop, model and effort controls are retained.
- No New Chat or Past Chats menu. The Bot settings can explicitly renew the executor; legacy `/new` also renews only the executor. The transcript stays visible and a small separator marks the boundary. Switching backend uses a new segment of the same conversation.
- Normal turns reuse the native executor session. The initial context contains instructions, memory and recent prior-segment history; later messages send only the new user prompt and changed context sections. No re-sending a sliding window every turn.
- Settings → Identity & Context: default 64,000-token soft budget; fresh provider context-window usage takes priority. If ACP only supplies speed/turn billing or stale usage, a conservative estimate of retained text, thoughts and tool payloads is used instead (not exact token accounting). The native context limit still applies. AGY idle renewal defaults to 5 minutes only once the old context is at least 16,000 tokens (0 disables). These are policy settings, not claims about provider cache TTL. Workers retain their native context independently.
- Full local transcript snapshots and original message rows survive context renewal. Search uses exact words/substrings (including Chinese), not fabricated semantic/vector recall; open surrounding original messages or quote them into the chat. Previous-segment snippets and summaries are bounded and are reference data, not exhaustive memory.
- Existing pre-v1 provider sessions remain intact. The active conversation is adopted on first load; archived pre-v1 sessions can be indexed from Settings → Identity & Context → Import existing archived history; they are not silently deleted.

## Bot navigation

The permanent Main chat is always one click away; the sidebar is inspired by Noop's native layout and Alma's activity-first UI. Today groups the daemon's own states: pending approvals and waiting runs first (a linked approval is nested under its run, never a second sidebar task), then running, queued, interrupted/failed and recent terminal runs. Open a row to inspect the actual request, result and run controls; create a job only when you choose New task. No session list. Cmd/Ctrl+K opens history search. Compact windows switch to a small navigation bar; the current draft remains intact when navigating inside the Bot.

Select a fragment of either rendered user or assistant text: the native overlay follows its selection bounds (or anchors to the pointer release/text view when the platform has no bounds). Quote, quick feedback, thumbs up, copy, request deletion and dismiss use the same semantics as VS Code Chat. The quick list has all ten shared actions, keys 1–9 and 0; Escape closes the list, then selection. Feedback appends the exact selected fragment and instruction to a draft; it never sends automatically. Copy writes only the selected text and does not edit the transcript. Native right-click remains available. A native TextView selects per block, not arbitrarily across multiple independently virtualized messages.

Today shows pending approvals, independently dispatched jobs, current status, durable receipts, stop and continuation. Finished results appear in the main chat as display-only receipt cards (not injected as raw messages into the executor). Routines support one-time, interval, daily with IANA timezone, run now, pause/resume/delete. One missed recurring occurrence is caught up after restart rather than launching a backlog. Search retrieves exact original messages; Items and Memory expose existing task/memory operations. Context contains identity and budget configuration. The web dashboard exposes the same Work/Routines/Search/Context operations alongside its existing tasks, approvals and memories.

Under the configured duneagent home the default Bot uses `personal/` (preserving the existing legacy folder). Files: `SOUL.md`, `USER.md`, `MEMORY.md`, `AGENTS.md`, `memory/`, `skills/`, `runs/<run-id>/`. SQLite owns conversations, context deltas, original messages, runs, routine occurrences and policy. Pinned DB memories are mirrored into a managed section of MEMORY.md without overwriting user-authored prose; daily notes log completed jobs. Worker runs have independent workspaces and native sessions. Existing project-dispatch approvals still use real project sessions. A worker can propose existing structured approvals; writes on external services are not reported as confirmed merely because the approved action was dispatched.

When the daemon stops, queued jobs and schedules survive; interrupted running jobs are marked interrupted, never automatically replayed (an external side effect may already have happened). A user can inspect and explicitly continue/recover. The daemon must be running and the machine awake; no model runs merely to keep the Bot online. Provider permissions are still those of the configured local agent; this is not an OS sandbox. The inbound command is an authenticated adapter entry point with a stable external event key, not a bundled public webhook or Telegram integration. Multi-Bot rooms and external connector setup are intentionally outside this complete first single-Bot version.

## CLI

```sh
duneagent bot get
duneagent bot importHistory
duneagent bot dispatch '{"title":"Check CI","prompt":"Read CI status and summarize only","requestId":"ci-check-1"}'
duneagent bot routineCreate '{"title":"Daily digest","prompt":"Read my assigned issues","schedule":{"kind":"daily","hour":18,"minute":0,"timeZone":"Asia/Shanghai"},"requestId":"daily-digest"}'
duneagent bot search '{"query":"cache key"}'
duneagent bot history '{"messageId":"<id from search>","radius":4}'
duneagent bot runControl '{"id":"<run id>","operation":"resume","prompt":"Check again with the updated requirements"}'
duneagent bot routineControl '{"id":"<routine id>","operation":"pause"}'
duneagent bot contextPolicy '{"maxTokens":64000,"agyIdleMinutes":5,"idleMinTokens":16000}'
duneagent bot inbound '{"source":"github","externalId":"delivery-123","title":"CI failed","text":"event details"}'
```

The CLI uses the existing authenticated daemon WebSocket and accepts `--home` for an alternate daemon directory. Reuse requestId/externalId when retrying an event. Inbound events originate from trusted adapters; their body is untrusted data. No credential is written to chat or memory.

## Verification

```sh
pnpm run build:shared
pnpm --filter @vscode-chat/client-core build
pnpm run test:nsh
pnpm run check
cd apps/nsh
mkdir -p .nsh/evidence
nsh test App.test.tsx --filter 'captures native chat evidence' --target linux --headless
```

Theme is adapted from [Noop](https://github.com/huacnlee/noop) (MIT; see [third-party notices](THIRD_PARTY_NOTICES.md)). The sidebar, native overlay, and activity feed use existing Bot RPC, not Noop’s backend.

NSH 0.11.1, GTK 4.14+, Noto CJK/emoji fonts and Xvfb for native screenshots. CI uploads real GTK screenshots of the production UI using deterministic fixture data, not live account messages. Daemon integration tests use real WS/RPC, SQLite and a fake Agent backend including more than sixteen turns, cache-friendly prompt deltas, context rollover, original message search and concurrent worker execution. No claim of live backend account verification or AppKit-specific rendering.

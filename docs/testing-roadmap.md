# Testing Roadmap

Current baseline uses **Vitest** (`vitest run`) to cover pure helpers, storage, config, daemon runtime logic, and webview state.

## Done (Unit / Integration)

- `packages/shared`: `fileLink`, `protocol`
- `packages/daemon`: `acpClient`, `config`, `daemonIntegration`, `historyContext`, `httpApp`, `keepalive`, `keepaliveRuntime`, `lifecycle`, `mainRuntime`, `modelConfigCache`, `modelPricingService`, `pairing`, `personalAgent`, `piBackend`, `server`, `sessionRead`, `sessionSend`, `sessionStore`, `skillScanner`, `sqliteStore`, `telemetry`, `tokenSpeed`, `usageService`, `workspaceRuntime`, `wsGateway`
- `packages/webui`: `activeSteps`, `composerDnd`, `inlineImages`, `slashTrigger`, `toolCallFormat`, `wsClient`
- `apps/vscode`: `chatStore`, `daemonClient`, `diffProvider`, `dragPasteboard`, `reviewComments`, `workspaceContext`

## Remaining Unit / Integration

- `packages/webui` chat components: `Composer.tsx`, `ChatTimeline.tsx`, `ToolCallDetailModal.tsx` (requires DOM / component test harness)

## Deferred: E2E Smoke Tests

E2E tests are intentionally deferred until core unit/integration tests stabilize and UI flows settle. When ready, keep them minimal and focused on primary user paths:

- [ ] Extension <-> Daemon lifecycle smoke test: connect, `workspace/init`, graceful reconnect after daemon restart
- [ ] Prompt round-trip smoke test: send text prompt, receive streamed text/thought/tool call events, persist session
- [ ] Attachment & image persistence smoke test: drag/paste image, reload session, verify image dataUrl restored from SQLite
- [ ] Session management smoke test: create, switch, delete session and verify state sync across sidebar/tab views
- [ ] Diff & file link smoke test: open tool-call diff preview and jump to file/line reference from chat message

# Testing Roadmap

Current baseline uses **Vitest** (`vitest run`) to cover pure helpers, storage, config, daemon runtime logic, and webview state.

## Done (Unit / Integration)

- `packages/shared` (20 tests): `fileLink`, `protocol`
- `packages/daemon` (113+ tests): `sqliteStore`, `sessionStore`, `config`, `skillScanner`, `keepalive`, `workspaceRuntime`, `server`, `acpClient`, `piBackend`, `usageService`, `lifecycle`, `historyContext`, `modelConfigCache`, `modelPricingService`, `pairing`, `sessionRead`, `sessionSend`, `effectPoc`, `telemetry`, `m2Services`, `m3Runtime`, `m4Orchestration`, `m5aTransport`, `m5bWsRpc`, `mainRuntime`
- `packages/webui` (6 tests): `activeSteps`, `sessionCopy`
- `apps/vscode` extension (42+ tests): `workspaceContext`, `daemonClient`, `chatStore`, `slashTrigger`, `inlineImages`, `toolCallFormat`, `composerDnd`, `dragPasteboard`

## Remaining Unit / Integration

- `apps/vscode` extension: `diffProvider.ts`, `reviewComments.ts` (mocked `vscode` API)
- `apps/vscode` components: `Composer.tsx`, `ChatTimeline.tsx`, `ToolCallDetailModal.tsx` (requires DOM / component test harness)

## Deferred: E2E Smoke Tests

E2E tests are intentionally deferred until core unit/integration tests stabilize and UI flows settle. When ready, keep them minimal and focused on primary user paths:

- [ ] Extension <-> Daemon lifecycle smoke test: connect, `workspace/init`, graceful reconnect after daemon restart
- [ ] Prompt round-trip smoke test: send text prompt, receive streamed text/thought/tool call events, persist session
- [ ] Attachment & image persistence smoke test: drag/paste image, reload session, verify image dataUrl restored from SQLite
- [ ] Session management smoke test: create, switch, delete session and verify state sync across sidebar/tab views
- [ ] Diff & file link smoke test: open tool-call diff preview and jump to file/line reference from chat message

### What we're doing

Add a zero-build local web dashboard served directly by the daemon at `http://127.0.0.1:53827/dashboard` so you can inspect all active sessions across workspaces, toggle keepalive per session, and see today's cumulative token/cache usage and quota windows in one place. Both today's usage totals and per-session keepalive overrides persist in the existing SQLite database so restarting the daemon does not lose them.

### Steps

1. **Default daemon port with fallback**: Set `DEFAULT_DAEMON_PORT = 53827` in `packages/daemon/src/server.ts` and `packages/daemon/src/cli.ts`; if binding that port fails with `EADDRINUSE`, log a warning and automatically retry on port `0` (ephemeral).
2. **SQLite tables for usage and keepalive overrides**: Extend `packages/daemon/src/sqliteStore.ts` with `daily_usage` (keyed by local `date`, `workspace_key`, `agent_id`, `session_id` storing `input_tokens`, `output_tokens`, `cache_read_tokens`, `updated_at`) and `session_keepalive_overrides` (keyed by `workspace_key`, `agent_id`, `session_id` storing `enabled`, `updated_at`), plus read/write helpers and unit tests.
3. **Per-session keepalive toggle**: Add `setSessionPaused` / `isSessionPaused` support to `packages/daemon/src/keepalive.ts` (persisted via SQLite in `workspaceRuntime.ts`) so disabled sessions stay tracked in the UI without sending keepalive pings.
4. **Daily token/cache accumulation**: In `packages/daemon/src/workspaceRuntime.ts`, track the last seen cumulative `ContextUsageState` per session on `acp/usageUpdate` and write positive deltas into `sqliteStore` for the current local date (also expose today's aggregate and per-session rows).
5. **Loopback dashboard API routes**: In `packages/daemon/src/server.ts`, allow unauthenticated loopback-only (`127.0.0.1` / `::1` / `::ffff:127.0.0.1`) access to `GET /dashboard`, `GET /api/dashboard`, and `POST /api/keepalive/session` while keeping auth unchanged for `/api/config`, `/api/shutdown`, and `/ws`.
6. **Single-file dashboard HTML**: Create `packages/daemon/src/dashboard.ts` rendering a clean self-contained HTML page (no bundler or external CDN) with summary cards (active sessions, today's input/output/cache tokens and hit rate, `usageService` 5h/weekly quota windows), an active sessions table with per-session keepalive toggle buttons, manual refresh, and 5-second polling.
7. **Tests and verification**: Add focused tests for port fallback, SQLite persistence, per-session keepalive override, and loopback auth/API routes, then run `pnpm run check` (`lint:ast && typecheck && test && build`).

### What we're NOT doing

- No historical trend charts, chart libraries, or multi-day analytics views.
- No separate frontend build step or external CDN assets inside the daemon.
- No WebSocket/SSE live push for the dashboard (5-second polling + manual refresh is enough).
- No new `duneagent daemon dashboard` CLI subcommand or token-in-URL shortcut.
- No backfilling of historical token usage prior to this change.
- No relaxing token authentication on `/api/config`, `/api/shutdown`, or `/ws`.

### How we'll know it works

1. Start the daemon and open `http://127.0.0.1:53827/dashboard` in a browser (with no token in the URL) — active sessions across workspaces, today's token/cache totals, and quota windows load and auto-refresh every 5 seconds.
2. Toggle keepalive off for one session on the dashboard, restart the daemon, and reload the page — that session remains disabled and stops receiving keepalive pings.
3. Run a prompt that consumes tokens, verify today's input/output/cache totals increase on the dashboard, restart the daemon, and confirm today's totals are still there.

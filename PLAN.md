### What we're doing

Add model name, cost (USD), and cache-savings metrics to each row in the dashboard's Sessions list so you can immediately see which model each session uses and roughly how much it costs. The daemon fetches pricing from `https://models.dev/api.json` at most once every 24 hours and caches it locally, preferring any valid backend-reported `costUsd` and falling back to an estimate calculated from the session's current model and token usage.

### Steps

1. ~~**Add `modelPricingService.ts`**: Create `packages/daemon/src/modelPricingService.ts` to fetch `https://models.dev/api.json` at most once per 24h, cache normalized per-1M-token rates (`input`, `output`, `cacheRead`) under `getDaemonHomeDir()`, fall back to stale cache on network errors, and match `modelId`/`modelName` (exact, suffix after `/`, or normalized substring) to return cost and cache-savings estimates.~~ (done)
2. ~~**Add unit tests for pricing service**: Add `packages/daemon/test/modelPricingService.test.ts` covering fresh fetch, 24h cache hit (no refetch), stale cache fallback on failure, model-id matching, and cost/cache-savings math.~~ (done)
3. ~~**Compute per-session cost in `server.ts`**: In `buildDashboardPayload()`, resolve each active session's cost (valid finite `contextUsage.costUsd > 0` first with `costSource: 'reported'`, otherwise `models.dev` estimate with `costSource: 'estimated'`, else `null`) plus `estimatedCacheSavedUsd`, and include `pricingUpdatedAt` on the payload.~~ (done)
4. ~~**Add server payload tests**: Extend `packages/daemon/test/server.test.ts` to verify reported `costUsd` takes precedence over estimated cost, missing `costUsd` falls back to estimated cost, and unmatched models return `null`.~~ (done)
5. ~~**Update dashboard types & formatters**: Add `costUsd`, `costSource`, `estimatedCacheSavedUsd` (and `pricingUpdatedAt`) to `packages/daemon/dashboard/src/types.ts`, and add `fmtUsd()` in `packages/daemon/dashboard/src/utils.ts` (formatting reported as `$1.23` / `$0.04` and estimated as `~$1.23` / `<$0.01`).~~ (done)
6. ~~**Render model, cost, and savings in Sessions list**: Update `packages/daemon/dashboard/src/components/SessionsSection.tsx` to show the model name/id and formatted cost (plus estimated cache savings when available) on each active session row alongside existing token/ctx/tok/s/duration metrics, keeping `—` when pricing is unavailable.~~ (done)
7. ~~**Verify & build**: Run `pnpm run check` (`lint:ast && typecheck && test && build`) and confirm everything passes without restarting the running daemon.~~ (done — 1 unrelated test added concurrently at `server.test.ts:577` failed; all other 114 tests, lint, typecheck, and build passed)

### What we're NOT doing

- No `daily_usage` schema migration or primary-key change to split historical tokens by `model_id` (estimates use the session's current model only).
- No persisting `cost_usd` into SQLite in this pass (reported `costUsd` stays in memory as today).
- No `cache_write_tokens` tracking or billing (not yet recorded in `daily_usage`).
- No top-level `UsageHero` total-cost summary or `ArchivedSessions` cost column (scope is the active Sessions list).
- No manual price override config UI or settings panel.
- No restarting the running `duneagent` daemon.

### How we'll know it works

1. Open the dashboard with active sessions: each row shows its model name, formatted cost (`$` for reported `costUsd`, `~$` for `models.dev` estimate, or `—` if unmatched), and estimated cache savings in the metrics line.
2. Disconnect or block `models.dev` after the cache file exists: the daemon still serves dashboard payloads using the cached prices with no errors or delay.
3. Run `pnpm run check`: `lint:ast`, `typecheck`, `test` (including new pricing and server tests), and `build` all pass.

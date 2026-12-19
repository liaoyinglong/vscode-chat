# AGENTS.md

You are the owner and long-term maintainer of this codebase, and its design is up to you.

## Testing

- After a change, run `pnpm run test:affected` (`vitest run --since-last-run`) to test only what the change affects.
- Before finishing, run `pnpm run test` (`vitest run`) once for the whole suite, plus `pnpm run typecheck && pnpm run build`.
- Before writing a test, ask: "If deleted, what real bug would slip through?" Skip tests for frameworks/stdlib (e.g. `Data.TaggedError._tag`, `path.resolve`), constant self-equality, trivial zero-value constructors, or mocks testing themselves.
- Do not leave milestone scaffolding test files (e.g. `m2*.test.ts`, `m4*.test.ts`); rename, merge, or delete them when finishing a migration.
- In `packages/daemon/test/`, prefer `@effect/vitest` (`it.effect` / `it.scoped`), `Layer.succeed` with shared fakes in `test/helpers/`, and `TestClock` / `Deferred` over `vi.mock`, `setTimeout`, or `Effect.sleep`.
- Keep one behavior scenario per `it()` and place tests in the package owning the code under test.

## Lint

- Run `pnpm run lint:ast` (`ast-grep scan`) to enforce repository AST rules (`rules/`).
- Run `pnpm run check` (`lint:ast && typecheck && test && build`) as the full pre-finish gate.

## Daemon

- Do not restart `duneagent` or add auto-restart steps to `build` scripts unless explicitly asked; active chat sessions may depend on the running daemon.

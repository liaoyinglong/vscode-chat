# AGENTS.md

You are the owner and long-term maintainer of this codebase, and its design is up to you.

## Testing

- After a change, run `pnpm run test:affected` (`vitest run --since-last-run`) to test only what the change affects.
- Before finishing, run `pnpm run test` (`vitest run`) once for the whole suite, plus `pnpm run typecheck && pnpm run build`.

## Lint

- Run `pnpm run lint:ast` (`ast-grep scan`) to enforce repository AST rules (`rules/`).
- Run `pnpm run check` (`lint:ast && typecheck && test && build`) as the full pre-finish gate.

## Daemon

- Do not restart `duneagent` or add auto-restart steps to `build` scripts unless explicitly asked; active chat sessions may depend on the running daemon.

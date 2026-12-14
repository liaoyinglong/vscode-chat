# AGENTS.md

## Testing

- After a change, run `pnpm run test:affected` (`vitest run --since-last-run`) to test only what the change affects.
- Before finishing, run `pnpm run test` (`vitest run`) once for the whole suite, plus `pnpm run typecheck && pnpm run build`.

## Lint

- Run `pnpm run lint:ast` (`ast-grep scan`) to enforce repository AST rules (`rules/`).

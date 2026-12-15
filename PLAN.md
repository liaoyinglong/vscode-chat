### What we're doing

Redesign the daemon dashboard as a pinned, glance-and-leave tab that answers two questions first: how many tokens were used today, and how much quota is left. The tone is Linear-style restraint: monochrome, hairlines, big tabular numbers, color only for state. All copy becomes English. The full design spec is in `docs/dashboard-design.md`; this plan is the build order.

### Steps

1. ~~**Copy**: Replace every UI string in `packages/daemon/src/dashboard.ts` with English per the glossary (spec §7).~~ (done)
2. ~~**Tokens and shell**: Swap CSS variables to the new light/dark tokens (spec §5), drop card shadows for hairlines, remove the theme toggle and manual refresh, move daemon meta to the footer.~~ (done)
3. ~~**Top bar and tab title**: New top bar (spec §4.1) and a live `document.title` like `1.24M · 64% left — Dune`.~~ (done)
4. ~~**Hero**: Two-column Today + Quota block (spec §4.2–4.3): total tokens as the main number, one sub line, 14-day sparkline, quota shown as remaining with amber/red thresholds and reset countdown.~~ (done)
5. ~~**Sessions**: Compact list (spec §4.4): status glyphs, default sort by today tokens, conditional search, bulk actions in a `⋯` menu, closed-today folded into one row; remove view toggle, filter tabs, sort select, keepalive stats row.~~ (done)
6. ~~**Settings popover**: Move the keepalive config drawer into a popover anchored to `⚙` (spec §4.5).~~ (done)
7. **Verify**: Run `pnpm run check`, then open the dashboard in light and dark mode at 1280px and 375px widths.

### What we're NOT doing

- No new data or API fields: per-model breakdown, cost in USD, error logs, history beyond 14 days.
- No frontend framework, build step, chart library, or external fonts/CDN; Inter is used only if installed locally.
- No changes to daemon behavior: keepalive logic, polling interval, auth, port.
- No manual theme toggle or user-customizable layout.
- No Chinese/English language switch.

### How we'll know it works

1. Open the tab: today's tokens and every quota window's remaining % and reset time are visible without scrolling at 1280×800.
2. With the tab in the background, the tab title shows today's tokens and the tightest quota remaining, and it updates within 5 seconds of a new prompt.
3. Push a quota window below 20% / 5% remaining (or mock it): the number and bar turn amber / red; nothing else on the page changes color.

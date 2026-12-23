# Dashboard Design Spec

Status: proposal · Target: `packages/daemon/src/dashboard.ts` · Served at `http://127.0.0.1:53827/dashboard`

## 1. Job

A pinned browser tab. The user glances at it and leaves. It must answer two questions in under 2 seconds, without scrolling or clicking:

1. **How many tokens did I use today?**
2. **How much quota is left, and when does it reset?**

Everything else (sessions, keepalive, settings, closed sessions) is secondary. It stays available but must not compete for attention.

## 2. Tone: Linear-style restraint

| Principle | Rule |
|---|---|
| Monochrome first | Grayscale UI. Color appears only to signal state (quota pressure, errors, keepalive on). |
| Hairlines, not cards | 1px borders and whitespace separate regions. No shadows, no gradients, no card stacks. |
| Numbers are the hero | Large tabular numerals. Labels are small and muted. |
| One accent | A single accent (indigo `#5E6AD2` light / `#7C85F0` dark) for focus, active toggles, links. |
| Quiet motion | Only number transitions (150ms) and popover fade (120ms). No pulsing dots, no spinners on a 5s poll. |
| No decoration | No brand illustration, no icon-before-every-label. Icons only on icon-only buttons. |
| English only | All copy in English, sentence case, see glossary (§7). |

## 3. Information hierarchy

| Level | Content | Treatment |
|---|---|---|
| L0 — browser tab | Active session count (when > 0) + today's tokens + tightest quota | `document.title` = `3 active · 1.24M · 64% left — Dune` (or `1.24M · 64% left — Dune` when no session is active). Readable from the tab strip without opening the tab. |
| L1 — hero | Today tokens, Quota remaining | Above the fold, largest type on the page. |
| L2 — sessions | Active sessions with keepalive toggle | Compact list below the hero. |
| L3 — on demand | Keepalive settings, session detail, closed-today sessions, daemon meta (PID, port, clients) | Popover / drawer / folded row / tooltip. Hidden by default. |

## 4. Layout

Single column, `max-width: 960px`, centered. Page padding 32px desktop, 16px below 640px.

```
┌──────────────────────────────────────────────────────────────────────┐
│ Dune  ● Connected · Updated 3s ago             Keepalive: On   ⚙     │  top bar, 48px
├──────────────────────────────────────────────────────────────────────┤
│                                                                      │
│ TODAY                              │ QUOTA                           │
│                                    │                                 │
│ 1.24M                              │ Gemini                          │
│ tokens                             │ 64% left  ▓▓▓▓▓▓▓░░░░  5h       │
│                                    │           resets in 2h 14m      │
│ 82% cached · 214K in · 18K out     │ 91% left  ▓▓▓▓▓▓▓▓▓▓░  Weekly   │
│ ▁▂▂▃▅▃▂▄▆█  +12% vs 7-day avg       │                                 │
│                                    │ Claude / GPT                    │
│                                    │ 12% left  ▓░░░░░░░░░░  5h  ⚠    │
│                                    │           resets in 41m         │
├──────────────────────────────────────────────────────────────────────┤
│ Sessions  4                                          [ Search… ]     │
│ ● Refactor daemon port    vscode-chat · agy     312K      [on ]      │
│ ● Fix mermaid preview     vscode-chat · agy      88K      [on ]      │
│ ○ Draft README            notes · pi             4K       [off]      │
│ ! Plan quota view         dune · agy             —        [on ]      │
│ ▸ 3 closed today · 120K tokens                                       │
├──────────────────────────────────────────────────────────────────────┤
│ PID 41022 · :53827 · 2 clients · Synced every 5s · Local only        │  footer, muted
└──────────────────────────────────────────────────────────────────────┘
```

Below 720px the two hero halves stack: Today first, then Quota.

### 4.1 Top bar

- Left: `Dune` wordmark (text only), connection dot + `Connected` / `Reconnecting…` / `Offline`, then `Updated 3s ago` (local 1s ticker, not re-rendered by the poll).
- Right: `Keepalive: On` / `Keepalive: Paused` text button (toggles global pause), `⚙` icon button (opens Settings popover). Theme follows OS; no theme toggle.
- Removed from top bar: PID, port, clients, workspaces, uptime → footer. Manual refresh button → removed (5s poll + re-focus refresh is enough).

### 4.2 Hero — Usage (`Today` / `Week` / `Month`)

- Header row pairs the section label (`TODAY` / `THIS WEEK` / `THIS MONTH`) with a compact segmented switcher: `Today` / `Week` / `Month` (persisted in `localStorage`).
- Calendar ranges use local time: `Today` (today), `Week` (ISO Mon–Sun), `Month` (1st to last day of month).
- Big number: total tokens for the selected range, compact format (`1.24M`, `312K`), 48px, weight 600, tabular.
- One sub line: `82% cached · 214K in · 18K out`. No stacked bar, no legend grid.
- Sparkline: 14-day bars for `Today`, 7 Mon–Sun bars for `Week`, daily month bars for `Month`; today's bar in accent, future days muted. Hover shows `Dec 12 · 980K`.
- Delta: `+12% vs 7-day avg` (`Today`), `vs last week` (`Week`), or `vs last month` (`Month`), muted. No green/red; it is information, not judgement.
- Active session token counts/sorting, drawer token section, and closed sessions list all follow the selected period. Browser tab title (`document.title`) always keeps today's tokens + tightest quota, prefixed with `<N> active · ` when at least one session is open.

### 4.3 Hero — Quota

- One block per quota group (`Gemini`, `Claude / GPT`). One row per window (`5h`, `Weekly`).
- Show **remaining**, not used: `64% left` = `100 - usedPercent`. 24px numerals.
- Thin bar (4px) filled to remaining. Neutral gray by default.
- Pressure states, applied to the number and bar only:
  - `≥ 20% left`: neutral.
  - `< 20% left`: amber `#D9822B`.
  - `< 5% left`: red `#E5484D` + `⚠`.
- `resets in 2h 14m` under the tightest window, live countdown.
- Stale data (`checkedAt` older than 10 min) → `Checked 14m ago · Refresh` inline link. No permanent refresh button.
- Error → one muted line `Quota unavailable — <error>` in place of the block. Never hidden silently.

### 4.4 Sessions

- Header: `Sessions` + count, search input on the right only when there are more than 6 sessions.
- Row 36px, columns: status glyph · title (with inline reply badge when non-idle) · `workspace · agent` + `Open ↗` link (muted) · period tokens (right-aligned, tabular) · keepalive switch.
- Reply state badge: `Responding` (pulsing accent dot), `Running tool` (pulsing accent dot; tooltip shows active tool name), `Error` (red dot; tooltip shows last turn error), `Unread` / `Unread N` (accent badge when replies finished while panel was hidden). Hidden when `Idle` and read.
- `Waiting for you` group: appears above the main session list only when at least one session has `needsAttention` (`unreadCount > 0 || replyState === 'error'`). Clears only when the VS Code panel becomes visible.
- Browser tab title prefix: prioritizes `✦N ` (attention count) over `● ` (responding / running a tool).
- `Open ↗` / drawer `Open in VS Code ↗`: posts `POST /api/dashboard/focus` (`daemon/focusSession`) to route straight to the matching VS Code window, then focuses `vscode://file<workspaceKey>` (falls back to `vscode://local.vscode-chat/open?...` if no window is connected).
- Status glyph: `●` keepalive active, `○` paused, `◐` capped, `!` error (red). Tooltip explains and shows next ping time.
- Default sort: today tokens, descending. No sort select, no view toggle, no status filter tabs.
- Bulk actions (`Turn all on` / `Turn all off`) → `⋯` menu on the section header.
- Click a row → existing detail drawer (context window, ping history, last error).
- Closed sessions → one folded row `▸ 3 closed today · 120K tokens`; expands inline.
- Empty state: `No active sessions. Start a chat in VS Code.`

### 4.5 Settings popover

Anchored to `⚙`, 320px wide. Replaces the inline config drawer.

- `Keepalive agents`: agy / pi toggles.
- `Ping interval`: number input + presets `60s 180s 240s 300s`.
- `Max idle keepalive`: number input + presets `30m 60m 120m 180m`.
- Footer: `≈ 40 pings per session` preview, `Save` primary button. Esc / outside click closes without saving.

### 4.6 Banners

Only two, full width under the top bar, one line each:

- Error: `Can't reach daemon. Retrying…`
- Paused: `Keepalive is paused. Session caches may expire.` + `Resume` button.

## 5. Visual tokens

| Token | Light | Dark |
|---|---|---|
| `--bg` | `#FBFBFC` | `#0E0F11` |
| `--surface` (popover, drawer) | `#FFFFFF` | `#16171A` |
| `--line` | `#E8E8EC` | `#232428` |
| `--text` | `#1B1C1F` | `#E6E6E9` |
| `--muted` | `#6B6F76` | `#8A8F98` |
| `--faint` | `#A0A4AB` | `#5A5E66` |
| `--accent` | `#5E6AD2` | `#7C85F0` |
| `--warn` | `#D9822B` | `#E8A15A` |
| `--danger` | `#E5484D` | `#F2555A` |

- Font: `Inter, ui-sans-serif, -apple-system, "Segoe UI", sans-serif`; numerals `font-variant-numeric: tabular-nums`.
- Type scale: 48 / 24 / 14 / 13 / 12. Labels 12px uppercase-free, `--muted`, letter-spacing 0.
- Radius: 6px controls, 8px popover/drawer. Spacing on a 4px grid; section gap 32px.

## 6. Section disposition (current → new)

| Current | Decision |
|---|---|
| Top bar meta (uptime, PID, port, clients, workspaces) | Move to footer |
| Global pause button | Keep, as `Keepalive: On/Paused` text button |
| Keepalive config drawer | Move to Settings popover |
| Theme toggle | Remove; follow OS |
| Manual refresh | Remove; poll + refresh on tab focus |
| Token ledger hero (cache hit rate as main number) | Replace: total tokens is the main number, hit rate goes to the sub line |
| Stacked bar + legend grid | Remove; one sub line |
| `Today / 7d / 14d` tabs + bar chart | Replace with calendar `Today / Week / Month` switcher + sparkline |
| Quota windows card | Promote to hero; show remaining |
| Keepalive stats row (total / on / capped / errors) | Remove; glyphs in the session list cover it |
| Sessions: list/workspace view, filter tabs, sort select | Remove |
| Sessions: search | Keep, shown only when > 6 sessions |
| Sessions: bulk on/off buttons | Move to `⋯` menu |
| Session detail drawer | Keep |
| Closed-today archive card | Fold into one row under the list |

## 7. Copy glossary

| Concept | English copy |
|---|---|
| 今日总 Token | `Today` / `tokens` |
| 缓存读取 / 新鲜输入 / 模型输出 | `cached` / `in` / `out` |
| 缓存命中率 | `82% cached` |
| 额度窗口 | `Quota` |
| 剩余 | `64% left` |
| 重置 | `resets in 2h 14m` |
| 活跃会话 | `Sessions` |
| 保活中 / 已暂停 / 已达上限 / 异常 | `Active` / `Paused` / `Capped` / `Error` |
| 全局保活 | `Keepalive: On` / `Keepalive: Paused` |
| 今日已关闭会话 | `closed today` |
| 保活配置 | `Settings` |

## 8. Components & states

### 8.1 Typography pairing

| Role | Size / line-height | Weight | Color |
|---|---|---|---|
| Hero number (Today) | 48 / 52 | 600 | `--text` |
| Quota number | 24 / 28 | 600 | `--text` (or `--warn` / `--danger`) |
| Section label (`TODAY`, `QUOTA`) | 12 / 16 | 500 | `--muted`, letter-spacing 0.04em, uppercase — the only uppercase on the page |
| Section title (`Sessions`) | 14 / 20 | 600 | `--text` |
| Body / row title | 13 / 20 | 500 | `--text` |
| Secondary (workspace, sub line, meta) | 12 / 16 | 400 | `--muted` |
| Footer | 12 / 16 | 400 | `--faint` |

- Hero number tracking: `letter-spacing: -0.02em`.
- Number + unit: unit suffix (`M`, `K`, `%`) is the same size, weight 500, color `--muted`. Word units (`tokens`, `left`) sit on their own baseline at 13px `--muted`. Example: **1.24**<span>M</span> / `tokens`.
- All numbers: `font-variant-numeric: tabular-nums`. Right-align numeric columns.
- Max 3 weights on the page: 400, 500, 600.

### 8.2 Buttons

All buttons: height 28px, padding 0 10px, radius 6px, 13px / 500, no shadow, transition `background 120ms, border-color 120ms`.

| Variant | Rest | Hover | Use |
|---|---|---|---|
| Primary | bg `--accent`, text white | bg accent −6% lightness | `Save` only — max one per view |
| Secondary | bg transparent, 1px `--line`, text `--text` | bg `--hover` | `Resume`, `Keepalive: On` |
| Ghost | no border, text `--muted` | bg `--hover`, text `--text` | `⋯`, `⚙`, close, inline `Refresh` |
| Icon-only | Ghost, 28×28, icon 16px stroke 1.5 | same | `⚙`, `⋯`, `×` |

New tokens: `--hover` = `rgba(0,0,0,0.04)` light / `rgba(255,255,255,0.05)` dark; `--active` = `0.07` / `0.08`.

`Keepalive: On/Paused` button: a 6px dot before the text — `--accent` when On, `--warn` when Paused. Text stays `--text`.

### 8.3 Switch (session keepalive)

- Track 28×16px, radius 8px; thumb 12px, white, 2px inset.
- Off: track `--line`. On: track `--accent`.
- Thumb slides 120ms `ease-out`. No label text; row tooltip explains.
- Pending (request in flight): track at 50% opacity, not clickable. On failure: snap back + row shows `!` with error tooltip — never silently revert.

### 8.4 Inputs

- Height 28px, radius 6px, 1px `--line`, bg transparent, 13px, padding 0 8px.
- Placeholder `--faint`. Hover border `--muted` at 50%.
- Number inputs: tabular, no spin buttons (`appearance: textfield`).
- Preset chips: 24px high, Ghost style; selected chip = bg `--active`, text `--text`.
- Invalid: border `--danger`, 12px `--danger` hint below. Save disabled.

### 8.5 Popover & menu

- Surface `--surface`, 1px `--line`, radius 8px, shadow `0 4px 16px rgba(0,0,0,0.08)` light / `0 4px 16px rgba(0,0,0,0.4)` dark — the only shadow on the page.
- Enter: opacity 0→1 + translateY(-4px→0), 120ms `ease-out`. Exit: 80ms, no translate.
- Menu items: 28px high, padding 0 8px, hover bg `--hover`. Destructive item (`Turn all off`) uses `--danger` text.
- Closes on Esc, outside click, or item select. Focus returns to the trigger.

### 8.6 Drawer (session detail)

- Right side, 400px wide (100% below 640px), `--surface`, left border 1px `--line`, no backdrop blur; backdrop `rgba(0,0,0,0.2)`.
- Slide 160ms `cubic-bezier(0.2, 0, 0, 1)`.
- Content: key/value list, 12px `--muted` keys, 13px `--text` values, 8px row gap.

### 8.7 Session row

- 36px high, padding 0 8px, no zebra stripes, 1px `--line` divider between rows.
- Hover: bg `--hover`, cursor pointer. Selected (drawer open): bg `--active`.
- Status glyph 8px: `●` `--accent`, `○` 1px `--faint` ring, `◐` `--warn`, `!` `--danger`.
- Title truncates with ellipsis; workspace · agent never wraps.

### 8.8 Sparkline (Today)

- 14 vertical bars, 120×24px total, bar width 6px, gap 2px, radius 1px top.
- Past days `--line` (light) / `#2E3036` (dark); today `--accent`.
- Hover a bar: bar turns `--muted`, tooltip above — `Dec 12 · 980K`, 12px, surface style from §8.5, no arrow.
- Zero-usage days render a 1px baseline, not empty space.

### 8.9 Quota bar

- 4px high, full column width, radius 2px, track `--line`.
- Fill = remaining %, color `--text` at 70% opacity by default; `--warn` < 20%; `--danger` < 5%.
- Width transitions 300ms `ease-out` on update.

### 8.10 States

| State | Treatment |
|---|---|
| Focus (keyboard) | 2px `--accent` ring, 2px offset, via `:focus-visible` only |
| Disabled | 40% opacity, `cursor: not-allowed` |
| First load | Numbers show `—` in `--faint`; no skeleton shimmer |
| Updating (5s poll) | No indicator; numbers tween 150ms. `Updated Ns ago` is the only freshness cue |
| Stale (no successful poll > 15s) | `Updated 32s ago` turns `--warn`; connection dot `--warn` |
| Offline | Connection dot `--danger`, error banner (§4.6), last known numbers stay at 50% opacity |
| Quota data stale (> 10 min) | `Checked 14m ago · Refresh` inline |
| Reduced motion | `prefers-reduced-motion: reduce` disables tweens, slides and fades |

### 8.11 Visual references

Linear surfaces closest to the target feel:

- **Issue list rows** → session list density, glyph status, hover tint.
- **Cycle / Insights header numbers** → hero number scale and muted units.
- **Settings popovers and command menu** → popover surface, single shadow, 28px items.
- **Inbox empty states** → one plain sentence, no illustration.

Explicitly not: Grafana-style panel grids, Vercel's pure black/white high contrast, glassmorphism, colored stat cards.

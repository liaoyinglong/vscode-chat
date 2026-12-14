export function renderDashboardHtml(): string {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Dune 控制台</title>
<style>
  :root {
    color-scheme: light dark;
    --bg: #f6f7f9;
    --surface: #ffffff;
    --surface-2: #f1f2f5;
    --surface-3: #e6e8ee;
    --border: rgba(17, 24, 39, 0.08);
    --border-strong: rgba(17, 24, 39, 0.16);
    --text: #111318;
    --text-2: #525866;
    --text-3: #838b99;
    --accent: #111318;
    --accent-fg: #ffffff;
    --ok: #059669;
    --ok-soft: rgba(5, 150, 105, 0.11);
    --info: #2563eb;
    --info-soft: rgba(37, 99, 235, 0.11);
    --warn: #d97706;
    --warn-soft: rgba(217, 119, 6, 0.12);
    --err: #dc2626;
    --err-soft: rgba(220, 38, 38, 0.11);
    --violet: #7c3aed;
    --violet-soft: rgba(124, 58, 237, 0.11);
    --switch-off: #d4d7df;
    --switch-knob: #ffffff;
    --shadow-card: 0 0 0 1px rgba(17, 24, 39, 0.06), 0 1px 2px rgba(17, 24, 39, 0.04), 0 6px 16px -6px rgba(17, 24, 39, 0.05);
    --shadow-btn: 0 0 0 1px rgba(17, 24, 39, 0.09), 0 1px 2px rgba(17, 24, 39, 0.04);
    --shadow-drawer: -12px 0 36px rgba(17, 24, 39, 0.14), 0 0 0 1px rgba(17, 24, 39, 0.08);
    --backdrop: rgba(17, 24, 39, 0.28);
    --radius-card: 14px;
    --radius-md: 10px;
    --radius-sm: 7px;
  }

  :root[data-theme="dark"] {
    color-scheme: dark;
    --bg: #0c0d10;
    --surface: #13151a;
    --surface-2: #191c23;
    --surface-3: #232732;
    --border: rgba(255, 255, 255, 0.075);
    --border-strong: rgba(255, 255, 255, 0.15);
    --text: #f2f4f8;
    --text-2: #98a0b0;
    --text-3: #646c7d;
    --accent: #f2f4f8;
    --accent-fg: #0c0d10;
    --ok: #34d399;
    --ok-soft: rgba(52, 211, 153, 0.13);
    --info: #60a5fa;
    --info-soft: rgba(96, 165, 250, 0.13);
    --warn: #fbbf24;
    --warn-soft: rgba(251, 191, 36, 0.13);
    --err: #f87171;
    --err-soft: rgba(248, 113, 113, 0.14);
    --violet: #a78bfa;
    --violet-soft: rgba(167, 139, 250, 0.14);
    --switch-off: #2c313f;
    --switch-knob: #f6f7f9;
    --shadow-card: 0 0 0 1px rgba(255, 255, 255, 0.07), 0 8px 24px -10px rgba(0, 0, 0, 0.55);
    --shadow-btn: 0 0 0 1px rgba(255, 255, 255, 0.1), 0 1px 2px rgba(0, 0, 0, 0.3);
    --shadow-drawer: -16px 0 44px rgba(0, 0, 0, 0.55), 0 0 0 1px rgba(255, 255, 255, 0.09);
    --backdrop: rgba(0, 0, 0, 0.52);
  }

  * { box-sizing: border-box; }

  html, body {
    margin: 0;
    padding: 0;
    min-height: 100%;
    background: var(--bg);
    color: var(--text);
    font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Inter", "Segoe UI", sans-serif;
    font-size: 13px;
    line-height: 1.45;
    -webkit-font-smoothing: antialiased;
    -moz-osx-font-smoothing: grayscale;
  }

  button, input, select {
    font: inherit;
    color: inherit;
    -webkit-tap-highlight-color: transparent;
  }

  button:focus-visible, input:focus-visible, select:focus-visible {
    outline: 2px solid var(--info);
    outline-offset: 2px;
  }

  .num {
    font-variant-numeric: tabular-nums;
  }

  .mono {
    font-family: ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace;
    font-variant-numeric: tabular-nums;
  }

  /* ── Topbar ──────────────────────────────────────────── */
  .topbar-wrap {
    position: sticky;
    top: 0;
    z-index: 30;
    background: color-mix(in srgb, var(--bg) 86%, transparent);
    backdrop-filter: blur(12px);
    -webkit-backdrop-filter: blur(12px);
    border-bottom: 1px solid var(--border);
  }

  .topbar {
    max-width: 1220px;
    margin: 0 auto;
    padding: 12px 24px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 14px;
    flex-wrap: wrap;
  }

  .brand {
    display: flex;
    align-items: center;
    gap: 12px;
    min-width: 0;
  }

  .brand-mark {
    width: 30px;
    height: 30px;
    border-radius: 9px;
    background: var(--surface);
    border: 1px solid transparent;
    box-shadow: var(--shadow-btn);
    display: grid;
    place-items: center;
    color: var(--text);
    flex-shrink: 0;
  }

  .brand-info {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .brand-row {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .brand-row h1 {
    margin: 0;
    font-size: 14.5px;
    font-weight: 600;
    letter-spacing: -0.015em;
  }

  .status-badge {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 1px 7px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 500;
    background: var(--ok-soft);
    color: var(--ok);
  }

  .status-badge.offline {
    background: var(--err-soft);
    color: var(--err);
  }

  .dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: currentColor;
    flex-shrink: 0;
  }

  .brand-meta {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 11.5px;
    color: var(--text-3);
    flex-wrap: wrap;
  }

  .brand-meta .sep {
    opacity: 0.45;
  }

  .topbar-actions {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }

  .btn {
    appearance: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    height: 30px;
    padding: 0 11px;
    border-radius: 8px;
    border: 1px solid transparent;
    background: var(--surface);
    color: var(--text);
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
    box-shadow: var(--shadow-btn);
    transition: background-color 140ms ease, color 140ms ease, box-shadow 140ms ease, transform 100ms ease, opacity 140ms ease;
    white-space: nowrap;
  }

  .btn-icon-l {
    padding-left: 9px;
  }

  .btn-icon-only {
    width: 30px;
    padding: 0;
  }

  .btn-sm {
    height: 26px;
    padding: 0 9px;
    font-size: 11.5px;
    border-radius: var(--radius-sm);
  }

  .btn-sm.btn-icon-l {
    padding-left: 7px;
  }

  .btn-primary {
    background: var(--accent);
    color: var(--accent-fg);
    box-shadow: none;
  }

  .btn-warn {
    background: var(--warn-soft);
    color: var(--warn);
    box-shadow: 0 0 0 1px color-mix(in srgb, var(--warn) 28%, transparent);
  }

  .btn-ok {
    background: var(--ok-soft);
    color: var(--ok);
    box-shadow: 0 0 0 1px color-mix(in srgb, var(--ok) 25%, transparent);
  }

  .btn-ghost {
    background: transparent;
    box-shadow: none;
    color: var(--text-2);
  }

  .btn:active:not(:disabled) {
    transform: translateY(0.5px);
  }

  .btn:disabled {
    opacity: 0.48;
    cursor: not-allowed;
  }

  .btn.active-toggle {
    background: var(--surface-3);
    color: var(--text);
  }

  @media (hover: hover) {
    .btn:hover:not(:disabled) {
      background: var(--surface-2);
    }
    .btn-primary:hover:not(:disabled) {
      background: var(--accent);
      opacity: 0.88;
    }
    .btn-warn:hover:not(:disabled) {
      background: color-mix(in srgb, var(--warn) 18%, transparent);
    }
    .btn-ok:hover:not(:disabled) {
      background: color-mix(in srgb, var(--ok) 18%, transparent);
    }
    .btn-ghost:hover:not(:disabled) {
      background: var(--surface-2);
      color: var(--text);
    }
  }

  .spinning svg {
    animation: spin 680ms linear infinite;
  }

  @keyframes spin {
    from { transform: rotate(0deg); }
    to { transform: rotate(360deg); }
  }

  /* ── Shell & Banners ─────────────────────────────────── */
  .shell {
    max-width: 1220px;
    margin: 0 auto;
    padding: 20px 24px 64px;
    display: flex;
    flex-direction: column;
    gap: 18px;
  }

  .banner {
    display: none;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 10px 14px;
    border-radius: var(--radius-md);
    font-size: 12.5px;
  }

  .banner.show {
    display: flex;
  }

  .banner-err {
    background: var(--err-soft);
    color: var(--err);
    border: 1px solid color-mix(in srgb, var(--err) 25%, transparent);
  }

  .banner-warn {
    background: var(--warn-soft);
    color: var(--warn);
    border: 1px solid color-mix(in srgb, var(--warn) 25%, transparent);
  }

  .banner-left {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  /* ── Card / Surface ──────────────────────────────────── */
  .card {
    background: var(--surface);
    border: 1px solid transparent;
    border-radius: var(--radius-card);
    box-shadow: var(--shadow-card);
    padding: 18px 20px;
  }

  .card-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 14px;
    flex-wrap: wrap;
  }

  .card-title-group {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .card-title {
    margin: 0;
    font-size: 13px;
    font-weight: 600;
    color: var(--text);
    letter-spacing: -0.01em;
  }

  .card-sub {
    font-size: 11.5px;
    color: var(--text-3);
  }

  /* ── Segmented Control (concentric: inner 7 + pad 3 = 10) */
  .seg-ctrl {
    display: inline-flex;
    align-items: center;
    padding: 3px;
    border-radius: 10px;
    background: var(--surface-2);
    border: 1px solid var(--border);
    gap: 2px;
  }

  .seg-btn {
    appearance: none;
    border: 0;
    background: transparent;
    color: var(--text-2);
    font-size: 11.5px;
    font-weight: 500;
    padding: 4px 10px;
    border-radius: 7px;
    cursor: pointer;
    transition: background-color 140ms ease, color 140ms ease, box-shadow 140ms ease;
    white-space: nowrap;
  }

  .seg-btn.active {
    background: var(--surface);
    color: var(--text);
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
  }

  @media (hover: hover) {
    .seg-btn:not(.active):hover {
      color: var(--text);
    }
  }

  /* ── Config Panel ────────────────────────────────────── */
  .config-drawer {
    display: none;
  }

  .config-drawer.open {
    display: block;
  }

  .config-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 16px;
    align-items: start;
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .field-label {
    font-size: 11.5px;
    font-weight: 500;
    color: var(--text-2);
  }

  .field-hint {
    font-size: 11px;
    color: var(--text-3);
  }

  .input-box {
    height: 32px;
    padding: 0 10px;
    border-radius: 8px;
    border: 1px solid var(--border-strong);
    background: var(--surface-2);
    color: var(--text);
    font-size: 12.5px;
    width: 100%;
  }

  .preset-row {
    display: flex;
    align-items: center;
    gap: 5px;
    flex-wrap: wrap;
    margin-top: 2px;
  }

  .preset-chip {
    appearance: none;
    border: 1px solid var(--border);
    background: var(--surface-2);
    color: var(--text-2);
    font-size: 11px;
    padding: 2px 7px;
    border-radius: 6px;
    cursor: pointer;
  }

  @media (hover: hover) {
    .preset-chip:hover {
      border-color: var(--border-strong);
      color: var(--text);
    }
  }

  .agent-check-row {
    display: flex;
    gap: 8px;
    margin-top: 2px;
  }

  .agent-toggle {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 32px;
    padding: 0 12px;
    border-radius: 8px;
    border: 1px solid var(--border-strong);
    background: var(--surface-2);
    color: var(--text-2);
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
  }

  .agent-toggle[aria-pressed="true"] {
    background: var(--ok-soft);
    border-color: color-mix(in srgb, var(--ok) 35%, transparent);
    color: var(--ok);
  }

  .config-foot {
    margin-top: 14px;
    padding-top: 12px;
    border-top: 1px solid var(--border);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
  }

  /* ── Telemetry Grid ──────────────────────────────────── */
  .telemetry {
    display: grid;
    grid-template-columns: minmax(0, 7fr) minmax(0, 5fr);
    gap: 16px;
  }

  .usage-hero {
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
    gap: 16px;
    margin-bottom: 14px;
    flex-wrap: wrap;
  }

  .hero-main {
    display: flex;
    align-items: baseline;
    gap: 10px;
  }

  .hero-value {
    font-size: 36px;
    line-height: 1;
    font-weight: 650;
    letter-spacing: -0.04em;
  }

  .hero-label {
    font-size: 12px;
    color: var(--text-2);
    font-weight: 500;
  }

  .hero-side {
    text-align: right;
  }

  .hero-side strong {
    display: block;
    font-size: 17px;
    font-weight: 600;
    letter-spacing: -0.02em;
  }

  .hero-side span {
    font-size: 11.5px;
    color: var(--text-3);
  }

  .seg-bar {
    height: 9px;
    width: 100%;
    border-radius: 999px;
    background: var(--surface-2);
    overflow: hidden;
    display: flex;
    gap: 2px;
    margin-bottom: 16px;
  }

  .seg {
    height: 100%;
    border-radius: 999px;
    transition: width 280ms cubic-bezier(0.22, 1, 0.36, 1);
  }

  .seg-cache { background: var(--ok); }
  .seg-input { background: var(--info); }
  .seg-output { background: var(--violet); }

  .legend-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 12px;
    padding-top: 14px;
    border-top: 1px solid var(--border);
  }

  .legend-item {
    display: flex;
    flex-direction: column;
    gap: 3px;
  }

  .legend-k {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 11.5px;
    color: var(--text-2);
  }

  .swatch {
    width: 7px;
    height: 7px;
    border-radius: 2px;
    flex-shrink: 0;
  }

  .legend-v {
    font-size: 17px;
    font-weight: 600;
    letter-spacing: -0.02em;
  }

  .legend-pct {
    font-size: 11px;
    color: var(--text-3);
  }

  /* ── History Trend Chart ─────────────────────────────── */
  .trend-wrap {
    display: none;
    flex-direction: column;
    gap: 12px;
  }

  .trend-wrap.show {
    display: flex;
  }

  .today-wrap.hide {
    display: none;
  }

  .trend-summary {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    font-size: 12px;
    color: var(--text-2);
    flex-wrap: wrap;
  }

  .trend-summary strong {
    color: var(--text);
    font-weight: 600;
  }

  .chart-area {
    height: 128px;
    display: flex;
    align-items: flex-end;
    gap: 6px;
    padding: 8px 2px 0;
    border-bottom: 1px solid var(--border);
  }

  .chart-col {
    flex: 1;
    min-width: 0;
    height: 100%;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: flex-end;
    gap: 6px;
    cursor: default;
  }

  .chart-stack {
    width: 100%;
    max-width: 26px;
    flex: 1;
    display: flex;
    flex-direction: column-reverse;
    justify-content: flex-start;
    align-items: stretch;
    gap: 1px;
    padding-bottom: 2px;
  }

  .chart-seg {
    width: 100%;
    border-radius: 2px;
    min-height: 2px;
    transition: height 260ms ease, opacity 140ms ease;
  }

  .chart-col.empty .chart-stack::before {
    content: "";
    display: block;
    height: 2px;
    width: 100%;
    border-radius: 2px;
    background: var(--surface-3);
  }

  .chart-lbl {
    font-size: 10px;
    color: var(--text-3);
    padding-bottom: 4px;
    white-space: nowrap;
  }

  .chart-col.today .chart-lbl {
    color: var(--text);
    font-weight: 600;
  }

  .chart-hover-bar {
    font-size: 11.5px;
    color: var(--text-2);
    min-height: 18px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
  }

  /* ── Quota & Keepalive Summary Card ──────────────────── */
  .quota-list {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .quota-group {
    display: flex;
    flex-direction: column;
    gap: 7px;
  }

  .quota-group + .quota-group {
    padding-top: 10px;
    border-top: 1px solid var(--border);
  }

  .quota-name {
    font-size: 12px;
    font-weight: 600;
    color: var(--text);
  }

  .gauge-item {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .gauge-row {
    display: grid;
    grid-template-columns: 38px minmax(0, 1fr) 36px;
    align-items: center;
    gap: 10px;
  }

  .gauge-lbl {
    font-size: 11.5px;
    color: var(--text-2);
  }

  .gauge-track {
    height: 6px;
    border-radius: 999px;
    background: var(--surface-2);
    overflow: hidden;
  }

  .gauge-fill {
    height: 100%;
    border-radius: 999px;
    background: var(--ok);
    transition: width 280ms cubic-bezier(0.22, 1, 0.36, 1);
  }

  .gauge-fill.warn { background: var(--warn); }
  .gauge-fill.crit { background: var(--err); }

  .gauge-pct {
    text-align: right;
    font-size: 11.5px;
    font-weight: 500;
    color: var(--text);
  }

  .gauge-reset {
    font-size: 11px;
    color: var(--text-3);
    padding-left: 48px;
  }

  .quota-empty {
    font-size: 12px;
    color: var(--text-3);
    padding: 8px 0;
  }

  .ka-stats {
    margin-top: 16px;
    padding-top: 14px;
    border-top: 1px solid var(--border);
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 8px;
  }

  .ka-stat {
    padding: 8px 10px;
    border-radius: var(--radius-md);
    background: var(--surface-2);
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .ka-stat span {
    font-size: 11px;
    color: var(--text-3);
  }

  .ka-stat strong {
    font-size: 15px;
    font-weight: 600;
    letter-spacing: -0.02em;
  }

  .ka-stat.has-err strong {
    color: var(--err);
  }

  /* ── Sessions Workbench ──────────────────────────────── */
  .workbench {
    padding: 0;
    overflow: hidden;
  }

  .wb-head {
    padding: 14px 18px;
    border-bottom: 1px solid var(--border);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
  }

  .wb-head-left {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
  }

  .count-chip {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 22px;
    height: 20px;
    padding: 0 7px;
    border-radius: 999px;
    background: var(--surface-2);
    color: var(--text-2);
    font-size: 11px;
    font-weight: 600;
  }

  .wb-controls {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }

  .search-wrap {
    position: relative;
    display: flex;
    align-items: center;
  }

  .search-wrap svg {
    position: absolute;
    left: 9px;
    color: var(--text-3);
    pointer-events: none;
  }

  .search-input {
    height: 28px;
    width: 190px;
    padding: 0 10px 0 28px;
    border-radius: 8px;
    border: 1px solid var(--border-strong);
    background: var(--surface-2);
    font-size: 12px;
  }

  .select-box {
    height: 28px;
    padding: 0 8px;
    border-radius: 8px;
    border: 1px solid var(--border-strong);
    background: var(--surface-2);
    font-size: 11.5px;
    color: var(--text-2);
    cursor: pointer;
  }

  .session-cols {
    display: grid;
    grid-template-columns: minmax(220px, 2.5fr) 92px 132px 136px 156px 56px;
    gap: 12px;
    padding: 8px 18px;
    font-size: 11px;
    font-weight: 500;
    color: var(--text-3);
    border-bottom: 1px solid var(--border);
    background: color-mix(in srgb, var(--surface-2) 55%, transparent);
  }

  .ws-group-head {
    padding: 8px 18px;
    background: var(--surface-2);
    border-bottom: 1px solid var(--border);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    font-size: 11.5px;
  }

  .ws-group-title {
    display: flex;
    align-items: center;
    gap: 8px;
    font-weight: 600;
    color: var(--text);
    min-width: 0;
  }

  .ws-group-path {
    font-weight: 400;
    color: var(--text-3);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .ws-group-meta {
    display: flex;
    align-items: center;
    gap: 10px;
    color: var(--text-2);
    flex-shrink: 0;
  }

  .session-row {
    display: grid;
    grid-template-columns: minmax(220px, 2.5fr) 92px 132px 136px 156px 56px;
    gap: 12px;
    align-items: center;
    padding: 12px 18px;
    border-bottom: 1px solid var(--border);
    cursor: pointer;
    transition: background-color 120ms ease;
  }

  .session-row:last-child {
    border-bottom: 0;
  }

  @media (hover: hover) {
    .session-row:hover {
      background: color-mix(in srgb, var(--surface-2) 65%, transparent);
    }
  }

  .session-row.selected {
    background: var(--info-soft);
  }

  .s-main {
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .s-title {
    font-size: 13px;
    font-weight: 500;
    color: var(--text);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .s-tags {
    display: flex;
    align-items: center;
    gap: 5px;
    flex-wrap: wrap;
  }

  .tag {
    display: inline-flex;
    align-items: center;
    padding: 1px 6px;
    border-radius: 5px;
    font-size: 10.5px;
    background: var(--surface-2);
    color: var(--text-2);
    max-width: 150px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .tag-agent {
    background: var(--info-soft);
    color: var(--info);
    font-weight: 500;
  }

  .tag-model {
    background: var(--violet-soft);
    color: var(--violet);
    font-weight: 500;
    max-width: 170px;
  }

  .state-pill {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 3px 8px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 500;
    background: var(--surface-2);
    color: var(--text-2);
    width: fit-content;
  }

  .state-pill.active { background: var(--ok-soft); color: var(--ok); }
  .state-pill.pinging { background: var(--info-soft); color: var(--info); }
  .state-pill.capped, .state-pill.warn { background: var(--warn-soft); color: var(--warn); }
  .state-pill.error { background: var(--err-soft); color: var(--err); }

  .ctx-cell, .pulse-cell {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .mini-top {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 6px;
    font-size: 11.5px;
  }

  .mini-sub {
    font-size: 10.5px;
    color: var(--text-3);
  }

  .mini-bar {
    height: 4px;
    border-radius: 999px;
    background: var(--surface-2);
    overflow: hidden;
  }

  .mini-bar > div {
    height: 100%;
    border-radius: 999px;
    background: var(--info);
    transition: width 240ms ease;
  }

  .mini-bar > div.ok { background: var(--ok); }
  .mini-bar > div.warn { background: var(--warn); }
  .mini-bar > div.crit { background: var(--err); }

  .tok-cell {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .tok-total {
    font-size: 12.5px;
    font-weight: 600;
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .tok-hit {
    font-size: 10.5px;
    font-weight: 500;
    color: var(--ok);
  }

  .tok-breakdown {
    font-size: 10.5px;
    color: var(--text-3);
    white-space: nowrap;
  }

  /* ── Switch ──────────────────────────────────────────── */
  .toggle-cell {
    display: flex;
    justify-content: flex-end;
  }

  .switch {
    appearance: none;
    position: relative;
    width: 34px;
    height: 20px;
    border-radius: 999px;
    border: 0;
    padding: 0;
    background: var(--switch-off);
    cursor: pointer;
    transition: background-color 160ms ease, opacity 140ms ease;
    flex-shrink: 0;
  }

  .switch[aria-checked="true"] {
    background: var(--ok);
  }

  .switch:disabled {
    opacity: 0.45;
    cursor: wait;
  }

  .switch-knob {
    position: absolute;
    top: 2px;
    left: 2px;
    width: 16px;
    height: 16px;
    border-radius: 50%;
    background: var(--switch-knob);
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.25);
    transition: transform 160ms cubic-bezier(0.22, 1, 0.36, 1);
  }

  .switch[aria-checked="true"] .switch-knob {
    transform: translateX(14px);
  }

  .empty-state {
    padding: 40px 20px;
    text-align: center;
    color: var(--text-3);
  }

  .empty-state strong {
    display: block;
    color: var(--text-2);
    font-size: 13px;
    margin-bottom: 4px;
  }

  /* ── Archived Today Sessions ─────────────────────────── */
  .archive-card {
    padding: 0;
    overflow: hidden;
  }

  .archive-head {
    width: 100%;
    appearance: none;
    border: 0;
    background: transparent;
    padding: 13px 18px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    cursor: pointer;
    text-align: left;
  }

  @media (hover: hover) {
    .archive-head:hover {
      background: color-mix(in srgb, var(--surface-2) 60%, transparent);
    }
  }

  .archive-head-left {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 12.5px;
    font-weight: 500;
    color: var(--text);
  }

  .archive-chevron {
    transition: transform 160ms ease;
    color: var(--text-3);
  }

  .archive-card.open .archive-chevron {
    transform: rotate(90deg);
  }

  .archive-body {
    display: none;
    border-top: 1px solid var(--border);
  }

  .archive-card.open .archive-body {
    display: block;
  }

  .archive-row {
    display: grid;
    grid-template-columns: minmax(200px, 2fr) 120px 160px 100px;
    gap: 12px;
    align-items: center;
    padding: 10px 18px;
    border-bottom: 1px solid var(--border);
    font-size: 12px;
  }

  .archive-row:last-child {
    border-bottom: 0;
  }

  /* ── Session Detail Drawer ───────────────────────────── */
  .drawer-backdrop {
    position: fixed;
    inset: 0;
    z-index: 50;
    background: var(--backdrop);
    opacity: 0;
    pointer-events: none;
    transition: opacity 180ms ease;
  }

  .drawer-backdrop.open {
    opacity: 1;
    pointer-events: auto;
  }

  .drawer {
    position: fixed;
    top: 0;
    right: 0;
    bottom: 0;
    z-index: 60;
    width: min(440px, 94vw);
    background: var(--surface);
    box-shadow: var(--shadow-drawer);
    border-left: 1px solid transparent;
    transform: translateX(102%);
    transition: transform 220ms cubic-bezier(0.22, 1, 0.36, 1);
    display: flex;
    flex-direction: column;
    overscroll-behavior: contain;
  }

  .drawer.open {
    transform: translateX(0);
  }

  .drawer-head {
    padding: 16px 18px;
    border-bottom: 1px solid var(--border);
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
  }

  .drawer-title {
    margin: 0;
    font-size: 14px;
    font-weight: 600;
    line-height: 1.35;
    word-break: break-word;
  }

  .drawer-body {
    flex: 1;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 16px 18px 28px;
    display: flex;
    flex-direction: column;
    gap: 18px;
  }

  .drawer-section {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .drawer-section-title {
    font-size: 11px;
    font-weight: 600;
    color: var(--text-3);
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }

  .kv-list {
    display: flex;
    flex-direction: column;
    border-radius: var(--radius-md);
    background: var(--surface-2);
    border: 1px solid var(--border);
    overflow: hidden;
  }

  .kv-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 8px 12px;
    border-bottom: 1px solid var(--border);
    font-size: 12px;
  }

  .kv-row:last-child {
    border-bottom: 0;
  }

  .kv-k {
    color: var(--text-2);
    flex-shrink: 0;
  }

  .kv-v {
    color: var(--text);
    text-align: right;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }

  .copy-btn {
    appearance: none;
    border: 0;
    background: var(--surface-3);
    color: var(--text-2);
    border-radius: 5px;
    padding: 2px 6px;
    font-size: 10.5px;
    cursor: pointer;
    flex-shrink: 0;
  }

  @media (hover: hover) {
    .copy-btn:hover {
      color: var(--text);
    }
  }

  .err-box {
    padding: 10px 12px;
    border-radius: var(--radius-md);
    background: var(--err-soft);
    color: var(--err);
    border: 1px solid color-mix(in srgb, var(--err) 25%, transparent);
    font-size: 11.5px;
    word-break: break-word;
    white-space: pre-wrap;
  }

  /* ── Toast & Footer ──────────────────────────────────── */
  .toast-host {
    position: fixed;
    right: 20px;
    bottom: 20px;
    z-index: 80;
    display: flex;
    flex-direction: column;
    gap: 8px;
    pointer-events: none;
  }

  .toast {
    padding: 9px 13px;
    border-radius: var(--radius-md);
    background: var(--surface);
    color: var(--text);
    border: 1px solid transparent;
    box-shadow: var(--shadow-drawer);
    font-size: 12px;
    font-weight: 500;
    pointer-events: auto;
    animation: toast-in 180ms ease;
  }

  .toast.err {
    color: var(--err);
  }

  @keyframes toast-in {
    from { opacity: 0; transform: translateY(6px); }
    to { opacity: 1; transform: translateY(0); }
  }

  .footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    font-size: 11.5px;
    color: var(--text-3);
    padding: 0 2px;
    flex-wrap: wrap;
  }

  @media (max-width: 980px) {
    .telemetry { grid-template-columns: 1fr; }
    .config-grid { grid-template-columns: 1fr; }
    .session-cols { display: none; }
    .session-row {
      grid-template-columns: minmax(0, 1fr) auto;
      gap: 8px 12px;
    }
    .ctx-cell, .pulse-cell, .tok-cell {
      grid-column: 1 / -1;
    }
    .archive-row {
      grid-template-columns: minmax(0, 1fr) auto;
    }
  }
</style>
</head>
<body>
  <div class="topbar-wrap">
    <header class="topbar">
      <div class="brand">
        <div class="brand-mark" aria-hidden="true">
          <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
            <path d="M2.5 14.5C5.5 9.5 8.5 7 11 7c2.8 0 4.5 2.5 6.5 7.5" />
            <path d="M2.5 14.5h15" />
          </svg>
        </div>
        <div class="brand-info">
          <div class="brand-row">
            <h1>Dune 控制台</h1>
            <span class="status-badge" id="daemon-badge"><span class="dot"></span><span id="daemon-badge-text">连接中</span></span>
          </div>
          <div class="brand-meta num">
            <span id="meta-uptime">运行 —</span>
            <span class="sep">·</span>
            <span id="meta-proc">PID —</span>
            <span class="sep">·</span>
            <span id="meta-port">:—</span>
            <span class="sep">·</span>
            <span id="meta-clients">0 客户端</span>
            <span class="sep">·</span>
            <span id="meta-workspaces">0 工作区</span>
          </div>
        </div>
      </div>

      <div class="topbar-actions">
        <button class="btn btn-icon-l btn-ok" id="btn-global-pause" type="button">
          <span class="dot"></span>
          <span id="btn-global-pause-text">保活运行中</span>
        </button>
        <button class="btn btn-icon-l" id="btn-toggle-config" type="button" aria-expanded="false" aria-controls="config-panel">
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <circle cx="8" cy="8" r="2.3" />
            <path d="M13.2 8a5.2 5.2 0 0 0-.08-.9l1.45-1.13-1.35-2.34-1.76.6a5.2 5.2 0 0 0-1.56-.9L9.6 1.5H6.4l-.3 1.83a5.2 5.2 0 0 0-1.56.9l-1.76-.6L1.43 5.97 2.88 7.1a5.2 5.2 0 0 0 0 1.8l-1.45 1.13 1.35 2.34 1.76-.6c.48.38 1 .68 1.56.9l.3 1.83h3.2l.3-1.83c.56-.22 1.08-.52 1.56-.9l1.76.6 1.35-2.34-1.45-1.13c.05-.3.08-.6.08-.9Z" />
          </svg>
          <span>保活配置</span>
        </button>
        <button class="btn btn-icon-l" id="btn-refresh" type="button" aria-label="刷新数据">
          <svg width="13.5" height="13.5" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M13.8 8a5.8 5.8 0 1 1-1.7-4.1" />
            <path d="M13.8 2.6v3.4h-3.4" />
          </svg>
          <span>刷新</span>
        </button>
        <button class="btn btn-icon-only" id="btn-theme" type="button" aria-label="切换明暗主题" title="切换明暗主题">
          <svg id="theme-icon" width="14.5" height="14.5" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"></svg>
        </button>
      </div>
    </header>
  </div>

  <main class="shell">
    <div class="banner banner-err" id="error-banner" role="alert">
      <div class="banner-left"><span id="error-banner-text"></span></div>
    </div>

    <div class="banner banner-warn" id="paused-banner">
      <div class="banner-left">
        <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <circle cx="8" cy="8" r="6.2" />
          <path d="M6.4 5.6v4.8M9.6 5.6v4.8" />
        </svg>
        <span>全局保活已暂停 — 所有工作区的自动 Ping 已挂起，会话缓存可能会过期。</span>
      </div>
      <button class="btn btn-sm btn-warn" id="btn-resume-banner" type="button">立即恢复</button>
    </div>

    <!-- Collapsible Keepalive Config -->
    <section class="card config-drawer" id="config-panel" aria-label="Keepalive 参数配置">
      <div class="card-head">
        <div class="card-title-group">
          <h2 class="card-title">Keepalive 全局配置</h2>
          <span class="card-sub">保存后立即同步到所有工作区与 VS Code 窗口</span>
        </div>
      </div>
      <div class="config-grid">
        <div class="field">
          <span class="field-label">启用保活的 Agent</span>
          <div class="agent-check-row">
            <button class="agent-toggle" type="button" id="cfg-agent-agy" data-agent="agy" aria-pressed="true">agy</button>
            <button class="agent-toggle" type="button" id="cfg-agent-pi" data-agent="pi" aria-pressed="false">pi</button>
          </div>
          <span class="field-hint">仅对选中的 Agent 会话执行空闲保活</span>
        </div>
        <div class="field">
          <label class="field-label" for="cfg-interval">Ping 间隔（秒）</label>
          <input class="input-box num" id="cfg-interval" type="number" min="30" max="1800" step="10" />
          <div class="preset-row">
            <button class="preset-chip num" type="button" data-interval="60">60s</button>
            <button class="preset-chip num" type="button" data-interval="180">180s</button>
            <button class="preset-chip num" type="button" data-interval="240">240s</button>
            <button class="preset-chip num" type="button" data-interval="300">300s</button>
          </div>
        </div>
        <div class="field">
          <label class="field-label" for="cfg-max-duration">单次空闲最长保活（分钟）</label>
          <input class="input-box num" id="cfg-max-duration" type="number" min="5" max="720" step="5" />
          <div class="preset-row">
            <button class="preset-chip num" type="button" data-duration="30">30m</button>
            <button class="preset-chip num" type="button" data-duration="60">60m</button>
            <button class="preset-chip num" type="button" data-duration="120">120m</button>
            <button class="preset-chip num" type="button" data-duration="180">180m</button>
          </div>
        </div>
      </div>
      <div class="config-foot">
        <span class="card-sub num" id="cfg-preview">预计单会话上限 — 次 Ping</span>
        <div style="display:flex; gap:8px;">
          <button class="btn btn-sm btn-ghost" id="btn-cancel-config" type="button">收起</button>
          <button class="btn btn-sm btn-primary" id="btn-save-config" type="button">保存配置</button>
        </div>
      </div>
    </section>

    <!-- Telemetry Row -->
    <section class="telemetry" aria-label="Token 消耗与额度概览">
      <div class="card">
        <div class="card-head">
          <div class="card-title-group">
            <h2 class="card-title">Token 账本</h2>
            <span class="card-sub num" id="stat-date">—</span>
          </div>
          <div class="seg-ctrl" role="tablist" aria-label="Token 统计周期">
            <button class="seg-btn active" type="button" data-range="today" role="tab" aria-selected="true">今日构成</button>
            <button class="seg-btn" type="button" data-range="7d" role="tab" aria-selected="false">近 7 天</button>
            <button class="seg-btn" type="button" data-range="14d" role="tab" aria-selected="false">近 14 天</button>
          </div>
        </div>

        <div class="today-wrap" id="today-view">
          <div class="usage-hero">
            <div class="hero-main">
              <div class="hero-value num" id="stat-hit">—</div>
              <div class="hero-label">缓存命中率</div>
            </div>
            <div class="hero-side">
              <strong class="num" id="stat-total">0</strong>
              <span>今日总 Token</span>
            </div>
          </div>

          <div class="seg-bar" aria-label="Token 构成比例">
            <div class="seg seg-cache" id="bar-cache" style="width:0%"></div>
            <div class="seg seg-input" id="bar-input" style="width:0%"></div>
            <div class="seg seg-output" id="bar-output" style="width:0%"></div>
          </div>

          <div class="legend-grid">
            <div class="legend-item">
              <span class="legend-k"><span class="swatch" style="background:var(--ok)"></span>缓存读取</span>
              <span class="legend-v num" id="stat-cache">0</span>
              <span class="legend-pct num" id="stat-cache-pct">0%</span>
            </div>
            <div class="legend-item">
              <span class="legend-k"><span class="swatch" style="background:var(--info)"></span>新鲜输入</span>
              <span class="legend-v num" id="stat-in">0</span>
              <span class="legend-pct num" id="stat-in-pct">0%</span>
            </div>
            <div class="legend-item">
              <span class="legend-k"><span class="swatch" style="background:var(--violet)"></span>模型输出</span>
              <span class="legend-v num" id="stat-out">0</span>
              <span class="legend-pct num" id="stat-out-pct">0%</span>
            </div>
          </div>
        </div>

        <div class="trend-wrap" id="trend-view">
          <div class="trend-summary num">
            <span>周期累计 <strong id="trend-total">0</strong> · 日均 <strong id="trend-avg">0</strong></span>
            <span>平均缓存命中 <strong id="trend-hit">—</strong></span>
          </div>
          <div class="chart-area" id="trend-chart" aria-label="历史 Token 趋势图"></div>
          <div class="chart-hover-bar num" id="trend-hover">
            <span>悬停柱状图查看单日明细</span>
            <span style="display:inline-flex; gap:10px;">
              <span class="legend-k"><span class="swatch" style="background:var(--ok)"></span>缓存</span>
              <span class="legend-k"><span class="swatch" style="background:var(--info)"></span>输入</span>
              <span class="legend-k"><span class="swatch" style="background:var(--violet)"></span>输出</span>
            </span>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <div class="card-title-group">
            <h2 class="card-title">额度窗口</h2>
            <span class="card-sub num" id="quota-checked">—</span>
          </div>
          <button class="btn btn-sm btn-icon-l" id="btn-refresh-quota" type="button">
            <svg width="12.5" height="12.5" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M13.8 8a5.8 5.8 0 1 1-1.7-4.1" />
              <path d="M13.8 2.6v3.4h-3.4" />
            </svg>
            <span>拉取最新</span>
          </button>
        </div>

        <div class="quota-list" id="quotas-body">
          <div class="quota-empty">暂无缓存额度数据，点击右上角拉取最新。</div>
        </div>

        <div class="ka-stats num" aria-label="保活状态统计">
          <div class="ka-stat">
            <span>活跃会话</span>
            <strong id="ka-total">0</strong>
          </div>
          <div class="ka-stat">
            <span>保活开启</span>
            <strong id="ka-enabled">0</strong>
          </div>
          <div class="ka-stat">
            <span>已达上限</span>
            <strong id="ka-capped">0</strong>
          </div>
          <div class="ka-stat" id="ka-err-box">
            <span>异常</span>
            <strong id="ka-errors">0</strong>
          </div>
        </div>
      </div>
    </section>

    <!-- Active Sessions Workbench -->
    <section class="card workbench" aria-label="活跃会话工作台">
      <div class="wb-head">
        <div class="wb-head-left">
          <h2 class="card-title">活跃会话</h2>
          <span class="count-chip num" id="stat-sessions">0</span>
          <div class="seg-ctrl" role="tablist" aria-label="会话视图模式">
            <button class="seg-btn active" type="button" data-view="list" role="tab" aria-selected="true">列表</button>
            <button class="seg-btn" type="button" data-view="workspace" role="tab" aria-selected="false">按工作区</button>
          </div>
        </div>

        <div class="wb-controls">
          <div class="search-wrap">
            <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <circle cx="7.2" cy="7.2" r="4.8" />
              <path d="M10.9 10.9 14 14" />
            </svg>
            <input class="search-input" id="search-input" type="search" placeholder="搜索标题 / 工作区 / 模型…" aria-label="搜索会话" />
          </div>

          <div class="seg-ctrl" role="tablist" aria-label="状态筛选">
            <button class="seg-btn active" type="button" data-filter="all" role="tab" aria-selected="true">全部</button>
            <button class="seg-btn" type="button" data-filter="active" role="tab" aria-selected="false">保活中</button>
            <button class="seg-btn" type="button" data-filter="paused" role="tab" aria-selected="false">已暂停</button>
            <button class="seg-btn" type="button" data-filter="error" role="tab" aria-selected="false">异常</button>
          </div>

          <select class="select-box" id="sort-select" aria-label="排序方式">
            <option value="usage">按今日消耗</option>
            <option value="state">按保活状态</option>
            <option value="nextPing">按下次 Ping</option>
          </select>

          <button class="btn btn-sm" id="btn-bulk-on" type="button">全部开启</button>
          <button class="btn btn-sm" id="btn-bulk-off" type="button">全部关闭</button>
        </div>
      </div>

      <div class="session-cols" aria-hidden="true">
        <div>会话 / 模型</div>
        <div>状态</div>
        <div>上下文窗口</div>
        <div>Keepalive</div>
        <div>今日消耗</div>
        <div style="text-align:right;">保活</div>
      </div>

      <div id="sessions-body">
        <div class="empty-state">
          <strong>正在加载会话数据</strong>
          <span>正在连接本地 Daemon…</span>
        </div>
      </div>
    </section>

    <!-- Archived Today Sessions -->
    <section class="card archive-card" id="archive-card" style="display:none;" aria-label="今日已关闭会话消耗">
      <button class="archive-head" id="btn-toggle-archive" type="button" aria-expanded="false">
        <span class="archive-head-left">
          <svg class="archive-chevron" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M6 3.5 10.5 8 6 12.5" />
          </svg>
          <span>今日已关闭会话消耗</span>
          <span class="count-chip num" id="archive-count">0</span>
        </span>
        <span class="card-sub num" id="archive-total-summary">0 tokens</span>
      </button>
      <div class="archive-body" id="archive-body"></div>
    </section>

    <footer class="footer num">
      <span id="last-updated">等待首次同步…</span>
      <span>每 5 秒同步 · 仅限本机 127.0.0.1 访问</span>
    </footer>
  </main>

  <!-- Session Detail Drawer -->
  <div class="drawer-backdrop" id="drawer-backdrop"></div>
  <aside class="drawer" id="session-drawer" aria-label="会话详情" aria-hidden="true">
    <div class="drawer-head">
      <h3 class="drawer-title" id="drawer-title">会话详情</h3>
      <button class="btn btn-sm btn-icon-only btn-ghost" id="btn-close-drawer" type="button" aria-label="关闭详情">
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M4 4l8 8M12 4l-8 8" />
        </svg>
      </button>
    </div>
    <div class="drawer-body" id="drawer-body"></div>
  </aside>

  <div class="toast-host" id="toast-host" aria-live="polite"></div>

<script>
(() => {
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));

  const fmtNum = (n) => {
    const num = Number(n || 0);
    if (num >= 1_000_000) return (num / 1_000_000).toFixed(2) + 'M';
    if (num >= 1_000) return (num / 1_000).toFixed(1) + 'k';
    return String(Math.round(num));
  };

  const fmtExact = (n) => Number(n || 0).toLocaleString('en-US');

  const fmtDuration = (ms) => {
    const s = Math.max(0, Math.floor((ms || 0) / 1000));
    const d = Math.floor(s / 86400);
    const h = Math.floor((s % 86400) / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    if (d > 0) return d + '天 ' + h + '时';
    if (h > 0) return h + '时 ' + m + '分';
    if (m > 0) return m + '分 ' + sec + '秒';
    return sec + '秒';
  };

  const fmtCountdown = (ts) => {
    if (!ts) return '—';
    const diff = Math.round((ts - Date.now()) / 1000);
    if (diff <= 0) return '即将执行';
    const d = Math.floor(diff / 86400);
    const h = Math.floor((diff % 86400) / 3600);
    const m = Math.floor((diff % 3600) / 60);
    const s = diff % 60;
    if (d > 0) return d + '天 ' + h + '时';
    if (h > 0) return h + '时 ' + m + '分';
    if (m > 0) return m + '分 ' + s + '秒';
    return s + '秒';
  };

  const fmtAgo = (ts) => {
    if (!ts) return '—';
    const sec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (sec < 5) return '刚刚';
    if (sec < 60) return sec + ' 秒前';
    const min = Math.floor(sec / 60);
    if (min < 60) return min + ' 分钟前';
    const hr = Math.floor(min / 60);
    if (hr < 24) return hr + ' 小时前';
    return Math.floor(hr / 24) + ' 天前';
  };

  const fmtTime = (ts) => {
    if (!ts) return '—';
    return new Date(ts).toLocaleTimeString('zh-CN', { hour12: false });
  };

  const basename = (p) => {
    if (!p) return '—';
    const parts = String(p).replace(/\\\\/g, '/').split('/').filter(Boolean);
    return parts[parts.length - 1] || p;
  };

  const toast = (msg, isErr = false) => {
    const host = document.getElementById('toast-host');
    const el = document.createElement('div');
    el.className = 'toast' + (isErr ? ' err' : '');
    el.textContent = msg;
    host.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 180ms ease';
      setTimeout(() => el.remove(), 200);
    }, 2400);
  };

  // ── Theme management ───────────────────────────────────
  const THEME_KEY = 'dune-dashboard-theme';
  const applyTheme = (theme) => {
    document.documentElement.dataset.theme = theme;
    const icon = document.getElementById('theme-icon');
    if (theme === 'dark') {
      icon.innerHTML = '<circle cx="8" cy="8" r="3.2"/><path d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M12.6 3.4l-1.1 1.1M4.5 11.5l-1.1 1.1"/>';
    } else {
      icon.innerHTML = '<path d="M13.4 9.7A5.6 5.6 0 1 1 6.3 2.6a4.5 4.5 0 0 0 7.1 7.1Z"/>';
    }
  };

  const initTheme = () => {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === 'light' || saved === 'dark') {
      applyTheme(saved);
    } else {
      const dark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
      applyTheme(dark ? 'dark' : 'light');
    }
  };
  initTheme();

  document.getElementById('btn-theme').addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    localStorage.setItem(THEME_KEY, next);
    applyTheme(next);
  });

  // ── State ──────────────────────────────────────────────
  const state = {
    data: null,
    fetchedAt: 0,
    range: 'today',
    view: 'list',
    filter: 'all',
    sort: 'usage',
    search: '',
    selectedKey: null,
    configOpen: false,
    configDirty: false,
    archiveOpen: false,
    inFlight: false,
  };

  const sessionCompositeKey = (s) => s.workspaceKey + ':' + s.agentId + ':' + s.sessionId;

  const getSessionState = (s) => {
    if (s.lastError) return { cls: 'error', text: '异常', rank: 0, tip: s.lastError };
    if (s.sending) return { cls: 'pinging', text: 'Ping 中', rank: 1, tip: '' };
    if (s.globalPaused) return { cls: 'warn', text: '全局暂停', rank: 4, tip: '' };
    if (s.capped) return { cls: 'capped', text: '已达上限', rank: 3, tip: '' };
    if (!s.keepaliveEnabled || s.paused) return { cls: '', text: '已暂停', rank: 5, tip: '' };
    if (s.hasActivity) return { cls: 'active', text: '保活中', rank: 2, tip: '' };
    return { cls: '', text: '空闲', rank: 6, tip: '' };
  };

  const showError = (msg) => {
    const banner = document.getElementById('error-banner');
    const text = document.getElementById('error-banner-text');
    const badge = document.getElementById('daemon-badge');
    const badgeText = document.getElementById('daemon-badge-text');
    if (msg) {
      banner.classList.add('show');
      text.textContent = msg;
      badge.classList.add('offline');
      badgeText.textContent = '连接异常';
    } else {
      banner.classList.remove('show');
      text.textContent = '';
      badge.classList.remove('offline');
      badgeText.textContent = '运行中';
    }
  };

  // ── Config Panel ───────────────────────────────────────
  const updateConfigPreview = () => {
    const iv = Math.max(30, Number(document.getElementById('cfg-interval').value || 240));
    const maxMin = Math.max(5, Number(document.getElementById('cfg-max-duration').value || 60));
    const maxCount = Math.max(1, Math.floor((maxMin * 60) / iv));
    document.getElementById('cfg-preview').textContent =
      '当前参数下，单会话单次空闲最多发送 ' + maxCount + ' 次保活 Ping';
  };

  const syncConfigInputs = (cfg) => {
    if (!cfg || state.configDirty) return;
    const agents = Array.isArray(cfg.enabledAgents) ? cfg.enabledAgents : ['agy'];
    document.getElementById('cfg-agent-agy').setAttribute('aria-pressed', agents.includes('agy') ? 'true' : 'false');
    document.getElementById('cfg-agent-pi').setAttribute('aria-pressed', agents.includes('pi') ? 'true' : 'false');
    document.getElementById('cfg-interval').value = String(cfg.intervalSeconds ?? 240);
    document.getElementById('cfg-max-duration').value = String(cfg.maxDurationMinutes ?? 60);
    updateConfigPreview();
  };

  const setConfigOpen = (open) => {
    state.configOpen = open;
    document.getElementById('config-panel').classList.toggle('open', open);
    const btn = document.getElementById('btn-toggle-config');
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    btn.classList.toggle('active-toggle', open);
    if (open && state.data) {
      state.configDirty = false;
      syncConfigInputs(state.data.keepaliveConfig);
    }
  };

  document.getElementById('btn-toggle-config').addEventListener('click', () => setConfigOpen(!state.configOpen));
  document.getElementById('btn-cancel-config').addEventListener('click', () => setConfigOpen(false));

  ['cfg-agent-agy', 'cfg-agent-pi'].forEach((id) => {
    document.getElementById(id).addEventListener('click', (ev) => {
      const btn = ev.currentTarget;
      const next = btn.getAttribute('aria-pressed') !== 'true';
      btn.setAttribute('aria-pressed', next ? 'true' : 'false');
      state.configDirty = true;
    });
  });

  ['cfg-interval', 'cfg-max-duration'].forEach((id) => {
    document.getElementById(id).addEventListener('input', () => {
      state.configDirty = true;
      updateConfigPreview();
    });
  });

  document.querySelectorAll('[data-interval]').forEach((el) => {
    el.addEventListener('click', () => {
      document.getElementById('cfg-interval').value = el.dataset.interval;
      state.configDirty = true;
      updateConfigPreview();
    });
  });

  document.querySelectorAll('[data-duration]').forEach((el) => {
    el.addEventListener('click', () => {
      document.getElementById('cfg-max-duration').value = el.dataset.duration;
      state.configDirty = true;
      updateConfigPreview();
    });
  });

  document.getElementById('btn-save-config').addEventListener('click', async () => {
    const saveBtn = document.getElementById('btn-save-config');
    const enabledAgents = [];
    if (document.getElementById('cfg-agent-agy').getAttribute('aria-pressed') === 'true') enabledAgents.push('agy');
    if (document.getElementById('cfg-agent-pi').getAttribute('aria-pressed') === 'true') enabledAgents.push('pi');
    const intervalSeconds = Number(document.getElementById('cfg-interval').value);
    const maxDurationMinutes = Number(document.getElementById('cfg-max-duration').value);
    saveBtn.disabled = true;
    try {
      const res = await fetch('/api/dashboard/config', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          keepaliveAgents: enabledAgents,
          keepaliveIntervalSeconds: intervalSeconds,
          keepaliveMaxDurationMinutes: maxDurationMinutes,
        }),
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      state.configDirty = false;
      toast('Keepalive 配置已保存并生效');
      await load(false);
    } catch (err) {
      toast('保存配置失败：' + (err && err.message ? err.message : String(err)), true);
    } finally {
      saveBtn.disabled = false;
    }
  });

  // ── Render Usage & Trend ───────────────────────────────
  const renderUsage = () => {
    const data = state.data;
    if (!data) return;
    const u = data.todayUsage || { date: '—', inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 };
    const inTok = Number(u.inputTokens || 0);
    const outTok = Number(u.outputTokens || 0);
    const cacheTok = Number(u.cacheReadTokens || 0);
    const totalAll = inTok + outTok + cacheTok;
    const totalPrompt = inTok + cacheTok;
    const hitRate = totalPrompt > 0 ? ((cacheTok / totalPrompt) * 100).toFixed(1) + '%' : '—';

    document.getElementById('stat-date').textContent = u.date || '—';
    document.getElementById('stat-hit').textContent = hitRate;
    document.getElementById('stat-total').textContent = fmtNum(totalAll);
    document.getElementById('stat-total').title = fmtExact(totalAll);

    const setLegend = (valId, pctId, v) => {
      const valEl = document.getElementById(valId);
      valEl.textContent = fmtNum(v);
      valEl.title = fmtExact(v) + ' tokens';
      const pct = totalAll > 0 ? Math.round((v / totalAll) * 100) : 0;
      document.getElementById(pctId).textContent = pct + '%';
    };
    setLegend('stat-cache', 'stat-cache-pct', cacheTok);
    setLegend('stat-in', 'stat-in-pct', inTok);
    setLegend('stat-out', 'stat-out-pct', outTok);

    const wCache = totalAll > 0 ? (cacheTok / totalAll) * 100 : 0;
    const wIn = totalAll > 0 ? (inTok / totalAll) * 100 : 0;
    const wOut = totalAll > 0 ? (outTok / totalAll) * 100 : 0;
    document.getElementById('bar-cache').style.width = wCache.toFixed(1) + '%';
    document.getElementById('bar-input').style.width = wIn.toFixed(1) + '%';
    document.getElementById('bar-output').style.width = wOut.toFixed(1) + '%';

    const showTrend = state.range !== 'today';
    document.getElementById('today-view').classList.toggle('hide', showTrend);
    document.getElementById('trend-view').classList.toggle('show', showTrend);

    if (!showTrend) return;
    const history = Array.isArray(data.usageHistory) ? data.usageHistory : [];
    const days = state.range === '7d' ? 7 : 14;
    const slice = history.slice(-days);
    let sumAll = 0;
    let sumCache = 0;
    let sumPrompt = 0;
    let maxDay = 0;
    for (const d of slice) {
      const t = (d.inputTokens || 0) + (d.outputTokens || 0) + (d.cacheReadTokens || 0);
      sumAll += t;
      sumCache += d.cacheReadTokens || 0;
      sumPrompt += (d.inputTokens || 0) + (d.cacheReadTokens || 0);
      if (t > maxDay) maxDay = t;
    }
    document.getElementById('trend-total').textContent = fmtNum(sumAll);
    document.getElementById('trend-avg').textContent = fmtNum(slice.length ? sumAll / slice.length : 0);
    document.getElementById('trend-hit').textContent = sumPrompt > 0 ? ((sumCache / sumPrompt) * 100).toFixed(1) + '%' : '—';

    const chart = document.getElementById('trend-chart');
    chart.innerHTML = slice.map((d, idx) => {
      const c = Number(d.cacheReadTokens || 0);
      const i = Number(d.inputTokens || 0);
      const o = Number(d.outputTokens || 0);
      const tot = c + i + o;
      const isToday = d.date === u.date || idx === slice.length - 1;
      const lbl = String(d.date || '').slice(5);
      const hPct = maxDay > 0 ? Math.max(tot > 0 ? 4 : 0, (tot / maxDay) * 100) : 0;
      const cPct = tot > 0 ? (c / tot) * hPct : 0;
      const iPct = tot > 0 ? (i / tot) * hPct : 0;
      const oPct = tot > 0 ? (o / tot) * hPct : 0;
      return '<div class="chart-col ' + (tot === 0 ? 'empty ' : '') + (isToday ? 'today' : '') + '"' +
        ' data-date="' + esc(d.date) + '" data-c="' + c + '" data-i="' + i + '" data-o="' + o + '">' +
        '<div class="chart-stack">' +
          (c > 0 ? '<div class="chart-seg seg-cache" style="height:' + cPct.toFixed(1) + '%"></div>' : '') +
          (i > 0 ? '<div class="chart-seg seg-input" style="height:' + iPct.toFixed(1) + '%"></div>' : '') +
          (o > 0 ? '<div class="chart-seg seg-output" style="height:' + oPct.toFixed(1) + '%"></div>' : '') +
        '</div>' +
        '<span class="chart-lbl">' + esc(lbl) + '</span>' +
      '</div>';
    }).join('');
  };

  document.getElementById('trend-chart').addEventListener('mouseover', (ev) => {
    const col = ev.target.closest('.chart-col');
    if (!col) return;
    const c = Number(col.dataset.c || 0);
    const i = Number(col.dataset.i || 0);
    const o = Number(col.dataset.o || 0);
    const tot = c + i + o;
    const hit = (c + i) > 0 ? ((c / (c + i)) * 100).toFixed(1) + '%' : '—';
    const hover = document.getElementById('trend-hover');
    hover.firstElementChild.textContent =
      col.dataset.date + ' · 总计 ' + fmtNum(tot) + '（缓存 ' + fmtNum(c) + ' / 输入 ' + fmtNum(i) + ' / 输出 ' + fmtNum(o) + ' · 命中 ' + hit + '）';
  });

  // ── Render Quotas ──────────────────────────────────────
  const renderQuotas = (quotas) => {
    const container = document.getElementById('quotas-body');
    const checkedEl = document.getElementById('quota-checked');
    const entries = Object.entries(quotas || {}).filter(
      ([, q]) => q && Array.isArray(q.windows) && q.windows.length > 0
    );
    if (entries.length === 0) {
      checkedEl.textContent = '未拉取';
      checkedEl.removeAttribute('data-ago-ts');
      container.innerHTML = '<div class="quota-empty">暂无缓存额度数据，点击右上角「拉取最新」。</div>';
      return;
    }
    const latestChecked = entries.reduce((acc, [, q]) => {
      const ts = q.checkedAt ? Date.parse(q.checkedAt) : 0;
      return ts > acc ? ts : acc;
    }, 0);
    if (latestChecked > 0) {
      checkedEl.dataset.agoTs = String(latestChecked);
      checkedEl.textContent = fmtAgo(latestChecked) + '更新';
    } else {
      checkedEl.textContent = '已缓存';
      checkedEl.removeAttribute('data-ago-ts');
    }

    container.innerHTML = entries.map(([key, q]) => {
      const title = q.groupName || key;
      const rows = q.windows.map((w) => {
        const used = Math.max(0, Math.min(100, Number(w.usedPercent || 0)));
        const tone = used >= 85 ? 'crit' : (used >= 65 ? 'warn' : '');
        const resetTs = w.resetsAt ? Date.parse(w.resetsAt) : 0;
        const resetHtml = resetTs > 0
          ? '<div class="gauge-reset num"><span data-reset-ts="' + resetTs + '">' + esc(fmtCountdown(resetTs)) + '</span>后重置（' + esc(fmtTime(resetTs)) + '）</div>'
          : '';
        return '<div class="gauge-item">' +
          '<div class="gauge-row">' +
            '<span class="gauge-lbl num">' + esc(w.label) + '</span>' +
            '<div class="gauge-track"><div class="gauge-fill ' + tone + '" style="width:' + used + '%"></div></div>' +
            '<span class="gauge-pct num">' + esc(used) + '%</span>' +
          '</div>' +
          resetHtml +
        '</div>';
      }).join('');
      return '<div class="quota-group"><div class="quota-name">' + esc(title) + '</div>' + rows + '</div>';
    }).join('');
  };

  // ── Render Sessions ────────────────────────────────────
  const renderSessionRowHtml = (s) => {
    const key = sessionCompositeKey(s);
    const st = getSessionState(s);
    const su = s.todayUsage || { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 };
    const totalTok = (su.inputTokens || 0) + (su.outputTokens || 0) + (su.cacheReadTokens || 0);
    const promptTok = (su.inputTokens || 0) + (su.cacheReadTokens || 0);
    const hitPct = promptTok > 0 ? Math.round((su.cacheReadTokens / promptTok) * 100) + '%' : '';

    const ctx = s.contextUsage;
    let ctxHtml = '<div class="ctx-cell"><span class="mini-sub">暂无上下文数据</span></div>';
    if (ctx && ctx.contextWindow > 0) {
      const pct = Math.max(0, Math.min(100, Number(ctx.usedPercent || 0)));
      const barCls = pct >= 90 ? 'crit' : (pct >= 75 ? 'warn' : 'ok');
      ctxHtml = '<div class="ctx-cell">' +
        '<div class="mini-top num"><span>' + esc(pct) + '%</span><span class="mini-sub">' + esc(fmtNum(ctx.usedTokens)) + ' / ' + esc(fmtNum(ctx.contextWindow)) + '</span></div>' +
        '<div class="mini-bar"><div class="' + barCls + '" style="width:' + pct + '%"></div></div>' +
      '</div>';
    }

    const maxCount = Number(s.maxCount || 0);
    const count = Number(s.count || 0);
    const kaPct = maxCount > 0 ? Math.min(100, Math.round((count / maxCount) * 100)) : 0;
    const kaBarCls = s.lastError ? 'crit' : (s.capped ? 'warn' : 'ok');
    const timingHtml = s.nextPingAt
      ? '<span class="mini-sub num" data-countdown-ts="' + s.nextPingAt + '">' + esc(fmtCountdown(s.nextPingAt)) + '</span>'
      : '<span class="mini-sub num">' + (s.lastPingAt ? esc(fmtTime(s.lastPingAt)) : '—') + '</span>';

    const modelLabel = s.modelName || s.modelId || '';
    const effortLabel = s.effortLabel || s.effortId || '';
    const modelText = modelLabel ? (effortLabel ? modelLabel + ' · ' + effortLabel : modelLabel) : '';
    const shortId = String(s.sessionId || '').slice(0, 8);
    const checked = s.keepaliveEnabled ? 'true' : 'false';

    return '<div class="session-row ' + (state.selectedKey === key ? 'selected' : '') + '" data-row-key="' + esc(key) + '">' +
      '<div class="s-main">' +
        '<div class="s-title" title="' + esc(s.title || '未命名会话') + '">' + esc(s.title || '未命名会话') + '</div>' +
        '<div class="s-tags">' +
          '<span class="tag" title="' + esc(s.workspaceKey) + '">' + esc(basename(s.workspaceKey)) + '</span>' +
          '<span class="tag tag-agent">' + esc(s.agentId) + '</span>' +
          (modelText ? '<span class="tag tag-model" title="' + esc(modelText) + '">' + esc(modelText) + '</span>' : '') +
          '<span class="tag mono">' + esc(shortId) + '</span>' +
        '</div>' +
      '</div>' +
      '<div>' +
        '<span class="state-pill ' + st.cls + '"' + (st.tip ? ' title="' + esc(st.tip) + '"' : '') + '>' +
          '<span class="dot"></span>' + esc(st.text) +
        '</span>' +
      '</div>' +
      ctxHtml +
      '<div class="pulse-cell">' +
        '<div class="mini-top num"><span>' + esc(maxCount > 0 ? count + ' / ' + maxCount : '—') + '</span>' + timingHtml + '</div>' +
        '<div class="mini-bar"><div class="' + kaBarCls + '" style="width:' + kaPct + '%"></div></div>' +
      '</div>' +
      '<div class="tok-cell num">' +
        '<div class="tok-total"><span>' + esc(fmtNum(totalTok)) + '</span>' + (hitPct ? '<span class="tok-hit">' + esc(hitPct) + ' 命中</span>' : '') + '</div>' +
        '<div class="tok-breakdown">' + esc(fmtNum(su.inputTokens)) + ' 入 · ' + esc(fmtNum(su.outputTokens)) + ' 出 · ' + esc(fmtNum(su.cacheReadTokens)) + ' 缓</div>' +
      '</div>' +
      '<div class="toggle-cell">' +
        '<button type="button" role="switch" class="switch" aria-checked="' + checked + '"' +
          ' aria-label="切换保活开关"' +
          ' data-ws="' + esc(s.workspaceKey) + '"' +
          ' data-agent="' + esc(s.agentId) + '"' +
          ' data-sid="' + esc(s.sessionId) + '"' +
          ' data-next="' + (s.keepaliveEnabled ? '0' : '1') + '">' +
          '<span class="switch-knob"></span>' +
        '</button>' +
      '</div>' +
    '</div>';
  };

  const renderSessions = () => {
    const body = document.getElementById('sessions-body');
    const sessions = Array.isArray(state.data && state.data.sessions) ? state.data.sessions : [];

    const q = state.search.trim().toLowerCase();
    const filtered = sessions.filter((s) => {
      if (state.filter === 'active' && !s.keepaliveEnabled) return false;
      if (state.filter === 'paused' && s.keepaliveEnabled && !s.paused && !s.globalPaused) return false;
      if (state.filter === 'error' && !s.lastError) return false;
      if (q) {
        const hay = [s.title, s.workspaceKey, s.agentId, s.sessionId, s.modelName, s.modelId].join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const sorted = filtered.slice().sort((a, b) => {
      if (state.sort === 'state') {
        return getSessionState(a).rank - getSessionState(b).rank;
      }
      if (state.sort === 'nextPing') {
        const ta = a.nextPingAt || Number.MAX_SAFE_INTEGER;
        const tb = b.nextPingAt || Number.MAX_SAFE_INTEGER;
        return ta - tb;
      }
      const ua = a.todayUsage ? (a.todayUsage.inputTokens + a.todayUsage.outputTokens + a.todayUsage.cacheReadTokens) : 0;
      const ub = b.todayUsage ? (b.todayUsage.inputTokens + b.todayUsage.outputTokens + b.todayUsage.cacheReadTokens) : 0;
      if (ub !== ua) return ub - ua;
      return getSessionState(a).rank - getSessionState(b).rank;
    });

    if (sessions.length === 0) {
      body.innerHTML = '<div class="empty-state"><strong>暂无活跃会话</strong><span>在 VS Code 中打开任意对话后，将自动出现在这里。</span></div>';
      return;
    }

    if (sorted.length === 0) {
      body.innerHTML = '<div class="empty-state"><strong>没有匹配的会话</strong><span>尝试清空搜索词或切换上方筛选条件。</span></div>';
      return;
    }

    if (state.view === 'workspace') {
      const groups = new Map();
      for (const s of sorted) {
        const list = groups.get(s.workspaceKey) || [];
        list.push(s);
        groups.set(s.workspaceKey, list);
      }
      let html = '';
      for (const [wsKey, list] of groups.entries()) {
        const wsTok = list.reduce((acc, s) => {
          const u = s.todayUsage || { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 };
          return acc + (u.inputTokens || 0) + (u.outputTokens || 0) + (u.cacheReadTokens || 0);
        }, 0);
        const onCount = list.filter((s) => s.keepaliveEnabled).length;
        html += '<div class="ws-group-head">' +
          '<div class="ws-group-title"><span>' + esc(basename(wsKey)) + '</span><span class="ws-group-path mono" title="' + esc(wsKey) + '">' + esc(wsKey) + '</span></div>' +
          '<div class="ws-group-meta num"><span>' + list.length + ' 会话</span><span>' + onCount + ' 开启保活</span><span>今日 ' + esc(fmtNum(wsTok)) + '</span></div>' +
        '</div>' + list.map(renderSessionRowHtml).join('');
      }
      body.innerHTML = html;
      return;
    }

    body.innerHTML = sorted.map(renderSessionRowHtml).join('');
  };

  // ── Render Archived Sessions ───────────────────────────
  const renderArchived = () => {
    const card = document.getElementById('archive-card');
    const list = Array.isArray(state.data && state.data.archivedSessions) ? state.data.archivedSessions : [];
    if (list.length === 0) {
      card.style.display = 'none';
      return;
    }
    card.style.display = 'block';
    const sorted = list.slice().sort((a, b) => {
      const ta = a.todayUsage.inputTokens + a.todayUsage.outputTokens + a.todayUsage.cacheReadTokens;
      const tb = b.todayUsage.inputTokens + b.todayUsage.outputTokens + b.todayUsage.cacheReadTokens;
      return tb - ta;
    });
    const sum = sorted.reduce(
      (acc, item) => acc + item.todayUsage.inputTokens + item.todayUsage.outputTokens + item.todayUsage.cacheReadTokens,
      0
    );
    document.getElementById('archive-count').textContent = String(sorted.length);
    document.getElementById('archive-total-summary').textContent = '共消耗 ' + fmtNum(sum) + ' tokens';

    document.getElementById('archive-body').innerHTML = sorted.map((item) => {
      const u = item.todayUsage;
      const tot = u.inputTokens + u.outputTokens + u.cacheReadTokens;
      const shortId = String(item.sessionId || '').slice(0, 8);
      return '<div class="archive-row">' +
        '<div class="s-main">' +
          '<div class="s-title" title="' + esc(item.title || item.sessionId) + '">' + esc(item.title || ('会话 ' + shortId)) + '</div>' +
          '<div class="s-tags">' +
            '<span class="tag" title="' + esc(item.workspaceKey) + '">' + esc(basename(item.workspaceKey)) + '</span>' +
            '<span class="tag tag-agent">' + esc(item.agentId) + '</span>' +
            '<span class="tag mono">' + esc(shortId) + '</span>' +
          '</div>' +
        '</div>' +
        '<div class="card-sub num">' + esc(fmtAgo(item.updatedAt)) + '</div>' +
        '<div class="tok-breakdown num">' + esc(fmtNum(u.inputTokens)) + ' 入 · ' + esc(fmtNum(u.outputTokens)) + ' 出 · ' + esc(fmtNum(u.cacheReadTokens)) + ' 缓</div>' +
        '<div class="num" style="text-align:right; font-weight:600;">' + esc(fmtNum(tot)) + '</div>' +
      '</div>';
    }).join('');
  };

  document.getElementById('btn-toggle-archive').addEventListener('click', () => {
    state.archiveOpen = !state.archiveOpen;
    document.getElementById('archive-card').classList.toggle('open', state.archiveOpen);
    document.getElementById('btn-toggle-archive').setAttribute('aria-expanded', state.archiveOpen ? 'true' : 'false');
  });

  // ── Session Detail Drawer ──────────────────────────────
  const closeDrawer = () => {
    state.selectedKey = null;
    document.getElementById('drawer-backdrop').classList.remove('open');
    const drawer = document.getElementById('session-drawer');
    drawer.classList.remove('open');
    drawer.setAttribute('aria-hidden', 'true');
    document.querySelectorAll('.session-row.selected').forEach((el) => el.classList.remove('selected'));
  };

  const renderDrawer = () => {
    if (!state.selectedKey || !state.data) return;
    const sessions = Array.isArray(state.data.sessions) ? state.data.sessions : [];
    const s = sessions.find((item) => sessionCompositeKey(item) === state.selectedKey);
    if (!s) {
      closeDrawer();
      return;
    }
    const st = getSessionState(s);
    const su = s.todayUsage || { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 };
    const tot = su.inputTokens + su.outputTokens + su.cacheReadTokens;
    const promptTot = su.inputTokens + su.cacheReadTokens;
    const hitRate = promptTot > 0 ? ((su.cacheReadTokens / promptTot) * 100).toFixed(1) + '%' : '—';
    const ctx = s.contextUsage;

    document.getElementById('drawer-title').textContent = s.title || '未命名会话';

    let html = '';
    if (s.lastError) {
      html += '<div class="drawer-section"><div class="drawer-section-title">最近错误</div><div class="err-box mono">' + esc(s.lastError) + '</div></div>';
    }

    html += '<div class="drawer-section"><div class="drawer-section-title">基本信息</div><div class="kv-list">' +
      '<div class="kv-row"><span class="kv-k">状态</span><span class="kv-v"><span class="state-pill ' + st.cls + '"><span class="dot"></span>' + esc(st.text) + '</span></span></div>' +
      '<div class="kv-row"><span class="kv-k">Agent</span><span class="kv-v">' + esc(s.agentId) + '</span></div>' +
      '<div class="kv-row"><span class="kv-k">模型</span><span class="kv-v">' + esc(s.modelName || s.modelId || '—') + '</span></div>' +
      '<div class="kv-row"><span class="kv-k">推理强度</span><span class="kv-v">' + esc(s.effortLabel || s.effortId || '—') + '</span></div>' +
      '<div class="kv-row"><span class="kv-k">Session ID</span><span class="kv-v"><span class="mono" title="' + esc(s.sessionId) + '">' + esc(s.sessionId) + '</span><button class="copy-btn" type="button" data-copy="' + esc(s.sessionId) + '">复制</button></span></div>' +
      '<div class="kv-row"><span class="kv-k">工作区路径</span><span class="kv-v"><span class="mono" title="' + esc(s.workspaceKey) + '">' + esc(s.workspaceKey) + '</span><button class="copy-btn" type="button" data-copy="' + esc(s.workspaceKey) + '">复制</button></span></div>' +
    '</div></div>';

    html += '<div class="drawer-section"><div class="drawer-section-title">Keepalive 运行态</div><div class="kv-list">' +
      '<div class="kv-row"><span class="kv-k">单会话开关</span><span class="kv-v">' + (s.keepaliveEnabled ? '已开启' : '已关闭') + '</span></div>' +
      '<div class="kv-row"><span class="kv-k">Ping 进度</span><span class="kv-v num">' + esc(s.count) + ' / ' + esc(s.maxCount) + '</span></div>' +
      '<div class="kv-row"><span class="kv-k">空闲开始</span><span class="kv-v num">' + (s.idleSince ? esc(fmtTime(s.idleSince)) + '（<span data-ago-ts="' + s.idleSince + '">' + esc(fmtAgo(s.idleSince)) + '</span>）' : '—') + '</span></div>' +
      '<div class="kv-row"><span class="kv-k">上次 Ping</span><span class="kv-v num">' + (s.lastPingAt ? esc(fmtTime(s.lastPingAt)) : '—') + '</span></div>' +
      '<div class="kv-row"><span class="kv-k">下次 Ping</span><span class="kv-v num">' + (s.nextPingAt ? '<span data-countdown-ts="' + s.nextPingAt + '">' + esc(fmtCountdown(s.nextPingAt)) + '</span>（' + esc(fmtTime(s.nextPingAt)) + '）' : '—') + '</span></div>' +
    '</div></div>';

    if (ctx) {
      html += '<div class="drawer-section"><div class="drawer-section-title">上下文窗口</div><div class="kv-list">' +
        '<div class="kv-row"><span class="kv-k">已用 / 上限</span><span class="kv-v num">' + esc(fmtExact(ctx.usedTokens)) + ' / ' + esc(fmtExact(ctx.contextWindow)) + '（' + esc(ctx.usedPercent) + '%）</span></div>' +
        '<div class="kv-row"><span class="kv-k">平均缓存命中</span><span class="kv-v num">' + (ctx.avgCacheHitPercent != null ? esc(ctx.avgCacheHitPercent) + '%' : '—') + '</span></div>' +
        '<div class="kv-row"><span class="kv-k">上轮缓存命中</span><span class="kv-v num">' + (ctx.lastCacheHitPercent != null ? esc(ctx.lastCacheHitPercent) + '%' : '—') + '</span></div>' +
        '<div class="kv-row"><span class="kv-k">生成速率</span><span class="kv-v num">' + (ctx.tokensPerSecond != null ? esc(ctx.tokensPerSecond.toFixed(1)) + ' tok/s' : '—') + '</span></div>' +
      '</div></div>';
    }

    html += '<div class="drawer-section"><div class="drawer-section-title">今日 Token 消耗</div><div class="kv-list">' +
      '<div class="kv-row"><span class="kv-k">总计</span><span class="kv-v num">' + esc(fmtExact(tot)) + '</span></div>' +
      '<div class="kv-row"><span class="kv-k">缓存命中率</span><span class="kv-v num">' + esc(hitRate) + '</span></div>' +
      '<div class="kv-row"><span class="kv-k">缓存读取</span><span class="kv-v num">' + esc(fmtExact(su.cacheReadTokens)) + '</span></div>' +
      '<div class="kv-row"><span class="kv-k">新鲜输入</span><span class="kv-v num">' + esc(fmtExact(su.inputTokens)) + '</span></div>' +
      '<div class="kv-row"><span class="kv-k">模型输出</span><span class="kv-v num">' + esc(fmtExact(su.outputTokens)) + '</span></div>' +
    '</div></div>';

    document.getElementById('drawer-body').innerHTML = html;
  };

  const openDrawer = (key) => {
    state.selectedKey = key;
    renderSessions();
    renderDrawer();
    document.getElementById('drawer-backdrop').classList.add('open');
    const drawer = document.getElementById('session-drawer');
    drawer.classList.add('open');
    drawer.setAttribute('aria-hidden', 'false');
  };

  document.getElementById('btn-close-drawer').addEventListener('click', closeDrawer);
  document.getElementById('drawer-backdrop').addEventListener('click', closeDrawer);
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && state.selectedKey) closeDrawer();
  });

  document.getElementById('drawer-body').addEventListener('click', async (ev) => {
    const btn = ev.target.closest('button.copy-btn[data-copy]');
    if (!btn) return;
    try {
      await navigator.clipboard.writeText(btn.dataset.copy || '');
      toast('已复制到剪贴板');
    } catch {
      toast('复制失败，请手动选中复制', true);
    }
  });

  // ── Render All ─────────────────────────────────────────
  const renderAll = () => {
    const data = state.data;
    if (!data) return;
    const d = data.daemon || {};
    document.getElementById('meta-uptime').textContent = '运行 ' + fmtDuration(d.uptimeMs);
    document.getElementById('meta-proc').textContent = 'PID ' + (d.pid || '—');
    document.getElementById('meta-port').textContent = ':' + (d.port || '—');
    document.getElementById('meta-clients').textContent = (d.activeClients || 0) + ' 客户端';
    document.getElementById('meta-workspaces').textContent = (d.workspaceCount || 0) + ' 工作区';

    const paused = Boolean(d.globalKeepalivePaused);
    const pauseBtn = document.getElementById('btn-global-pause');
    pauseBtn.classList.toggle('btn-warn', paused);
    pauseBtn.classList.toggle('btn-ok', !paused);
    document.getElementById('btn-global-pause-text').textContent = paused ? '全局已暂停' : '保活运行中';
    document.getElementById('paused-banner').classList.toggle('show', paused);

    syncConfigInputs(data.keepaliveConfig);
    renderUsage();
    renderQuotas(data.quotas);

    const sessions = Array.isArray(data.sessions) ? data.sessions : [];
    const enabledCount = sessions.filter((s) => s.keepaliveEnabled).length;
    const cappedCount = sessions.filter((s) => s.capped).length;
    const errCount = sessions.filter((s) => Boolean(s.lastError)).length;
    document.getElementById('stat-sessions').textContent = String(sessions.length);
    document.getElementById('ka-total').textContent = String(sessions.length);
    document.getElementById('ka-enabled').textContent = String(enabledCount);
    document.getElementById('ka-capped').textContent = String(cappedCount);
    document.getElementById('ka-errors').textContent = String(errCount);
    document.getElementById('ka-err-box').classList.toggle('has-err', errCount > 0);

    renderSessions();
    renderArchived();
    if (state.selectedKey) renderDrawer();

    document.getElementById('last-updated').textContent = '上次同步 ' + fmtTime(state.fetchedAt);
  };

  // ── Data Fetch & Mutations ─────────────────────────────
  const refreshBtn = document.getElementById('btn-refresh');
  const load = async (manual = false) => {
    if (state.inFlight) return;
    state.inFlight = true;
    if (manual) refreshBtn.classList.add('spinning');
    try {
      const res = await fetch('/api/dashboard', { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      state.data = await res.json();
      state.fetchedAt = Date.now();
      showError('');
      renderAll();
    } catch (err) {
      showError('无法获取守护进程状态：' + (err && err.message ? err.message : String(err)));
    } finally {
      state.inFlight = false;
      refreshBtn.classList.remove('spinning');
    }
  };

  const toggleGlobalPause = async (nextPaused) => {
    const btn = document.getElementById('btn-global-pause');
    btn.disabled = true;
    try {
      const res = await fetch('/api/keepalive/pause', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ paused: nextPaused }),
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      toast(nextPaused ? '已暂停全局 Keepalive' : '已恢复全局 Keepalive');
      await load(false);
    } catch (err) {
      toast('切换全局保活失败：' + (err && err.message ? err.message : String(err)), true);
    } finally {
      btn.disabled = false;
    }
  };

  document.getElementById('btn-global-pause').addEventListener('click', () => {
    const current = Boolean(state.data && state.data.daemon && state.data.daemon.globalKeepalivePaused);
    void toggleGlobalPause(!current);
  });
  document.getElementById('btn-resume-banner').addEventListener('click', () => {
    void toggleGlobalPause(false);
  });

  const bulkToggle = async (enabled) => {
    try {
      const res = await fetch('/api/keepalive/bulk', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ enabled }),
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      toast(enabled ? '已开启全部活跃会话保活' : '已关闭全部活跃会话保活');
      await load(false);
    } catch (err) {
      toast('批量操作失败：' + (err && err.message ? err.message : String(err)), true);
    }
  };

  document.getElementById('btn-bulk-on').addEventListener('click', () => { void bulkToggle(true); });
  document.getElementById('btn-bulk-off').addEventListener('click', () => { void bulkToggle(false); });

  document.getElementById('btn-refresh-quota').addEventListener('click', async () => {
    const btn = document.getElementById('btn-refresh-quota');
    btn.disabled = true;
    btn.classList.add('spinning');
    try {
      const res = await fetch('/api/quotas/refresh', { method: 'POST' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const body = await res.json();
      if (state.data && body.quotas) {
        state.data.quotas = body.quotas;
        renderQuotas(body.quotas);
      }
      toast('额度数据已更新');
    } catch (err) {
      toast('拉取额度失败：' + (err && err.message ? err.message : String(err)), true);
    } finally {
      btn.disabled = false;
      btn.classList.remove('spinning');
    }
  });

  refreshBtn.addEventListener('click', () => { void load(true); });

  // Segmented tabs & filters
  document.querySelectorAll('[data-range]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.range = btn.dataset.range || 'today';
      document.querySelectorAll('[data-range]').forEach((el) => {
        const active = el === btn;
        el.classList.toggle('active', active);
        el.setAttribute('aria-selected', active ? 'true' : 'false');
      });
      renderUsage();
    });
  });

  document.querySelectorAll('[data-view]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.view = btn.dataset.view || 'list';
      document.querySelectorAll('[data-view]').forEach((el) => {
        const active = el === btn;
        el.classList.toggle('active', active);
        el.setAttribute('aria-selected', active ? 'true' : 'false');
      });
      renderSessions();
    });
  });

  document.querySelectorAll('[data-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.filter = btn.dataset.filter || 'all';
      document.querySelectorAll('[data-filter]').forEach((el) => {
        const active = el === btn;
        el.classList.toggle('active', active);
        el.setAttribute('aria-selected', active ? 'true' : 'false');
      });
      renderSessions();
    });
  });

  document.getElementById('sort-select').addEventListener('change', (ev) => {
    state.sort = ev.target.value || 'usage';
    renderSessions();
  });

  document.getElementById('search-input').addEventListener('input', (ev) => {
    state.search = ev.target.value || '';
    renderSessions();
  });

  // Session row click & switch toggle
  document.getElementById('sessions-body').addEventListener('click', async (ev) => {
    const sw = ev.target.closest('button.switch[data-sid]');
    if (sw) {
      ev.stopPropagation();
      const nextEnabled = sw.dataset.next === '1';
      sw.setAttribute('aria-checked', nextEnabled ? 'true' : 'false');
      sw.disabled = true;
      try {
        const res = await fetch('/api/keepalive/session', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            workspaceKey: sw.dataset.ws,
            agentId: sw.dataset.agent,
            sessionId: sw.dataset.sid,
            enabled: nextEnabled,
          }),
        });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        toast(nextEnabled ? '已开启该会话保活' : '已暂停该会话保活');
        await load(false);
      } catch (err) {
        sw.setAttribute('aria-checked', nextEnabled ? 'false' : 'true');
        sw.disabled = false;
        toast('更新保活开关失败：' + (err && err.message ? err.message : String(err)), true);
      }
      return;
    }

    const row = ev.target.closest('.session-row[data-row-key]');
    if (row) {
      openDrawer(row.dataset.rowKey);
    }
  });

  // ── 1-second smooth local ticker ───────────────────────
  setInterval(() => {
    if (!state.data || !state.fetchedAt) return;
    const elapsed = Date.now() - state.fetchedAt;
    const baseUptime = Number((state.data.daemon && state.data.daemon.uptimeMs) || 0);
    document.getElementById('meta-uptime').textContent = '运行 ' + fmtDuration(baseUptime + elapsed);

    document.querySelectorAll('[data-countdown-ts]').forEach((el) => {
      const ts = Number(el.dataset.countdownTs || 0);
      if (ts > 0) el.textContent = fmtCountdown(ts);
    });
    document.querySelectorAll('[data-reset-ts]').forEach((el) => {
      const ts = Number(el.dataset.resetTs || 0);
      if (ts > 0) el.textContent = fmtCountdown(ts);
    });
    document.querySelectorAll('[data-ago-ts]').forEach((el) => {
      const ts = Number(el.dataset.agoTs || 0);
      if (ts > 0) {
        el.textContent = el.id === 'quota-checked' ? fmtAgo(ts) + '更新' : fmtAgo(ts);
      }
    });
  }, 1000);

  void load(false);
  setInterval(() => { void load(false); }, 5000);
})();
</script>
</body>
</html>`;
}

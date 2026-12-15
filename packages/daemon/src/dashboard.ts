export function renderDashboardHtml(): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Dune</title>
<style>
  :root {
    color-scheme: light dark;
    --bg: #FBFBFC;
    --surface: #FFFFFF;
    --line: #E8E8EC;
    --text: #1B1C1F;
    --muted: #6B6F76;
    --faint: #A0A4AB;
    --accent: #5E6AD2;
    --accent-hover: #515CC0;
    --accent-fg: #FFFFFF;
    --warn: #D9822B;
    --danger: #E5484D;
    --hover: rgba(0, 0, 0, 0.04);
    --active: rgba(0, 0, 0, 0.07);
    --bar-past: #E8E8EC;
    --bar-fill: rgba(27, 28, 31, 0.7);
    --shadow-popover: 0 4px 16px rgba(0, 0, 0, 0.08);
    --backdrop: rgba(0, 0, 0, 0.2);

    /* Legacy aliases kept for progressive migration */
    --surface-2: #F3F4F6;
    --surface-3: #E8E8EC;
    --border: var(--line);
    --border-strong: rgba(27, 28, 31, 0.16);
    --text-2: var(--muted);
    --text-3: var(--faint);
    --ok: var(--accent);
    --ok-soft: rgba(94, 106, 210, 0.12);
    --info: var(--accent);
    --info-soft: rgba(94, 106, 210, 0.12);
    --warn-soft: rgba(217, 130, 43, 0.12);
    --err: var(--danger);
    --err-soft: rgba(229, 72, 77, 0.12);
    --violet: var(--muted);
    --violet-soft: var(--hover);
    --switch-off: var(--line);
    --switch-knob: #FFFFFF;
    --shadow-card: none;
    --shadow-btn: none;
    --shadow-drawer: none;
    --radius-card: 0px;
    --radius-md: 8px;
    --radius-sm: 6px;
  }

  @media (prefers-color-scheme: dark) {
    :root:not([data-theme="light"]) {
      color-scheme: dark;
      --bg: #0E0F11;
      --surface: #16171A;
      --line: #232428;
      --text: #E6E6E9;
      --muted: #8A8F98;
      --faint: #5A5E66;
      --accent: #7C85F0;
      --accent-hover: #6E77E5;
      --accent-fg: #FFFFFF;
      --warn: #E8A15A;
      --danger: #F2555A;
      --hover: rgba(255, 255, 255, 0.05);
      --active: rgba(255, 255, 255, 0.08);
      --bar-past: #2E3036;
      --bar-fill: rgba(230, 230, 233, 0.7);
      --shadow-popover: 0 4px 16px rgba(0, 0, 0, 0.4);
      --backdrop: rgba(0, 0, 0, 0.4);
      --surface-2: #16171A;
      --surface-3: #232428;
      --border-strong: rgba(255, 255, 255, 0.16);
      --ok-soft: rgba(124, 133, 240, 0.14);
      --info-soft: rgba(124, 133, 240, 0.14);
      --warn-soft: rgba(232, 161, 90, 0.14);
      --err-soft: rgba(242, 85, 90, 0.14);
      --switch-off: #232428;
      --switch-knob: #FFFFFF;
    }
  }

  :root[data-theme="dark"] {
    color-scheme: dark;
    --bg: #0E0F11;
    --surface: #16171A;
    --line: #232428;
    --text: #E6E6E9;
    --muted: #8A8F98;
    --faint: #5A5E66;
    --accent: #7C85F0;
    --accent-hover: #6E77E5;
    --accent-fg: #FFFFFF;
    --warn: #E8A15A;
    --danger: #F2555A;
    --hover: rgba(255, 255, 255, 0.05);
    --active: rgba(255, 255, 255, 0.08);
    --bar-past: #2E3036;
    --bar-fill: rgba(230, 230, 233, 0.7);
    --shadow-popover: 0 4px 16px rgba(0, 0, 0, 0.4);
    --backdrop: rgba(0, 0, 0, 0.4);
    --surface-2: #16171A;
    --surface-3: #232428;
    --border-strong: rgba(255, 255, 255, 0.16);
    --ok-soft: rgba(124, 133, 240, 0.14);
    --info-soft: rgba(124, 133, 240, 0.14);
    --warn-soft: rgba(232, 161, 90, 0.14);
    --err-soft: rgba(242, 85, 90, 0.14);
    --switch-off: #232428;
    --switch-knob: #FFFFFF;
  }

  * { box-sizing: border-box; }

  html, body {
    margin: 0;
    padding: 0;
    min-height: 100%;
    background: var(--bg);
    color: var(--text);
    font-family: Inter, ui-sans-serif, -apple-system, "Segoe UI", sans-serif;
    font-size: 13px;
    line-height: 1.5;
    -webkit-font-smoothing: antialiased;
    -moz-osx-font-smoothing: grayscale;
  }

  @media (prefers-reduced-motion: reduce) {
    *, *::before, *::after {
      animation-duration: 0.01ms !important;
      animation-iteration-count: 1 !important;
      transition-duration: 0.01ms !important;
    }
  }

  button, input, select {
    font: inherit;
    color: inherit;
    -webkit-tap-highlight-color: transparent;
  }

  button:focus-visible, input:focus-visible, select:focus-visible {
    outline: 2px solid var(--accent);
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
    background: var(--bg);
    border-bottom: 1px solid var(--line);
  }

  .wordmark {
    margin: 0;
    font-size: 14px;
    line-height: 20px;
    font-weight: 600;
    letter-spacing: -0.01em;
    color: var(--text);
  }

  .conn-status {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    line-height: 16px;
    color: var(--muted);
    white-space: nowrap;
  }

  .conn-dot {
    width: 6px;
    height: 6px;
    border-radius: 999px;
    background: var(--accent);
    flex-shrink: 0;
  }

  .conn-status.stale .conn-dot { background: var(--warn); }
  .conn-status.offline .conn-dot { background: var(--danger); }

  .topbar-sep {
    color: var(--faint);
    font-size: 12px;
  }

  .updated-ago {
    font-size: 12px;
    line-height: 16px;
    color: var(--muted);
    white-space: nowrap;
  }

  .updated-ago.stale {
    color: var(--warn);
  }

  .btn-keepalive {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 28px;
    padding: 0 10px;
    border-radius: 6px;
    border: 1px solid var(--line);
    background: transparent;
    color: var(--text);
    font-size: 13px;
    font-weight: 500;
    cursor: pointer;
    transition: background 120ms, border-color 120ms;
  }

  .btn-keepalive:hover {
    background: var(--hover);
  }

  .btn-keepalive .ka-dot {
    width: 6px;
    height: 6px;
    border-radius: 999px;
    background: var(--accent);
    flex-shrink: 0;
  }

  .btn-keepalive.paused .ka-dot {
    background: var(--warn);
  }

  .settings-anchor {
    position: relative;
    display: inline-flex;
  }

  .btn-icon-only {
    width: 28px;
    height: 28px;
    padding: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border-radius: 6px;
  }

  body.is-offline .telemetry {
    opacity: 0.5;
  }

  .topbar {
    max-width: 960px;
    margin: 0 auto;
    height: 48px;
    padding: 0 32px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 14px;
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
    max-width: 960px;
    margin: 0 auto;
    padding: 32px 32px 48px;
    display: flex;
    flex-direction: column;
    gap: 32px;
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
    background: transparent;
    border: 0;
    border-top: 1px solid var(--line);
    border-radius: 0;
    box-shadow: none;
    padding: 24px 0 0;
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
    gap: 8px 16px;
    border-top: 1px solid var(--line);
    padding-top: 16px;
    font-size: 12px;
    line-height: 16px;
    color: var(--faint);
    flex-wrap: wrap;
  }

  @media (max-width: 640px) {
    .topbar { padding: 0 16px; }
    .shell { padding: 24px 16px 40px; }
  }

  /* ── Hero: Today + Quota ────────────────────────────── */
  .hero-grid {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    gap: 0;
  }

  .hero-today {
    padding-right: 32px;
    border-right: 1px solid var(--line);
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .hero-quota {
    padding-left: 32px;
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .section-label {
    font-size: 12px;
    line-height: 16px;
    font-weight: 500;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--muted);
    margin-bottom: 12px;
  }

  .usage-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 12px;
  }

  .usage-header .section-label {
    margin-bottom: 0;
  }

  .range-tabs {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    padding: 2px;
    border: 1px solid var(--line);
    border-radius: 6px;
    background: transparent;
  }

  .range-tab {
    appearance: none;
    border: 0;
    background: transparent;
    color: var(--muted);
    font: inherit;
    font-size: 12px;
    line-height: 16px;
    font-weight: 500;
    padding: 2px 8px;
    border-radius: 4px;
    cursor: pointer;
    transition: background 120ms ease-out, color 120ms ease-out;
  }

  .range-tab:hover {
    background: var(--hover);
    color: var(--text);
  }

  .range-tab.active {
    background: var(--active);
    color: var(--text);
  }

  .range-tab:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }

  .today-hero-num {
    font-size: 48px;
    line-height: 52px;
    font-weight: 600;
    letter-spacing: -0.02em;
    color: var(--text);
  }

  .today-hero-num .num-unit {
    font-weight: 500;
    color: var(--muted);
  }

  .today-hero-unit {
    font-size: 13px;
    line-height: 20px;
    color: var(--muted);
    margin-bottom: 16px;
  }

  .today-subline {
    font-size: 12px;
    line-height: 16px;
    color: var(--muted);
    margin-bottom: 12px;
  }

  .sparkline-row {
    display: flex;
    align-items: flex-end;
    gap: 12px;
    flex-wrap: wrap;
  }

  .sparkline {
    position: relative;
    display: inline-flex;
    align-items: flex-end;
    gap: 2px;
    min-width: 84px;
    max-width: 180px;
    height: 24px;
  }

  .spark-bar {
    width: 6px;
    border-radius: 1px 1px 0 0;
    background: var(--bar-past);
    transition: background 120ms ease-out;
    cursor: default;
  }

  .sparkline.month-mode .spark-bar {
    width: 4px;
  }

  .spark-bar.future {
    opacity: 0.35;
  }

  .spark-bar.today {
    background: var(--accent);
  }

  .spark-bar.zero {
    height: 1px !important;
    border-radius: 0;
  }

  .spark-bar:hover {
    background: var(--muted);
  }

  .sparkline-tip {
    position: absolute;
    bottom: 30px;
    left: 0;
    display: none;
    white-space: nowrap;
    padding: 4px 8px;
    font-size: 12px;
    line-height: 16px;
    color: var(--text);
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: 6px;
    box-shadow: var(--shadow-popover);
    pointer-events: none;
    z-index: 20;
  }

  .sparkline-tip.show {
    display: block;
  }

  .sparkline-delta {
    font-size: 12px;
    line-height: 16px;
    color: var(--muted);
  }

  .quota-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 12px;
  }

  .quota-header .section-label {
    margin-bottom: 0;
  }

  .quota-stale {
    font-size: 12px;
    line-height: 16px;
    color: var(--muted);
  }

  .inline-link-btn {
    border: 0;
    background: transparent;
    padding: 0;
    font-size: 12px;
    font-weight: 500;
    color: var(--accent);
    cursor: pointer;
  }

  .inline-link-btn:hover {
    text-decoration: underline;
  }

  .quota-groups {
    display: flex;
    flex-direction: column;
    gap: 16px;
  }

  .quota-group-block {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .quota-group-name {
    font-size: 13px;
    line-height: 20px;
    font-weight: 500;
    color: var(--text);
  }

  .quota-win-row {
    display: grid;
    grid-template-columns: 92px minmax(0, 1fr) 52px;
    align-items: center;
    gap: 12px;
  }

  .quota-rem-val {
    font-size: 24px;
    line-height: 28px;
    font-weight: 600;
    color: var(--text);
    white-space: nowrap;
  }

  .quota-rem-val .pct-sym {
    font-weight: 500;
    color: var(--muted);
  }

  .quota-rem-val .left-word {
    font-size: 13px;
    font-weight: 400;
    color: var(--muted);
    margin-left: 3px;
  }

  .quota-rem-val.warn { color: var(--warn); }
  .quota-rem-val.warn .pct-sym { color: var(--warn); }
  .quota-rem-val.danger { color: var(--danger); }
  .quota-rem-val.danger .pct-sym { color: var(--danger); }

  .quota-bar-track {
    height: 4px;
    width: 100%;
    border-radius: 2px;
    background: var(--line);
    overflow: hidden;
  }

  .quota-bar-fill {
    height: 100%;
    border-radius: 2px;
    background: var(--bar-fill);
    transition: width 300ms ease-out;
  }

  .quota-bar-fill.warn { background: var(--warn); }
  .quota-bar-fill.danger { background: var(--danger); }

  .quota-win-lbl {
    font-size: 12px;
    line-height: 16px;
    color: var(--muted);
    text-align: right;
    white-space: nowrap;
  }

  .quota-reset-line {
    font-size: 12px;
    line-height: 16px;
    color: var(--muted);
    padding-left: 104px;
    margin-top: -4px;
  }

  .quota-empty {
    font-size: 12px;
    color: var(--muted);
  }

  .quota-warn-glyph {
    color: var(--danger);
    margin-left: 4px;
  }

  @media (max-width: 720px) {
    .hero-grid {
      grid-template-columns: 1fr;
      gap: 24px;
    }
    .hero-today {
      padding-right: 0;
      padding-bottom: 24px;
      border-right: 0;
      border-bottom: 1px solid var(--line);
    }
    .hero-quota {
      padding-left: 0;
    }
  }

  /* ── Compact Sessions List ──────────────────────────── */
  .sessions-section {
    border-top: 1px solid var(--line);
    padding-top: 24px;
  }

  .sessions-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 8px;
    min-height: 28px;
  }

  .sessions-head-left {
    display: flex;
    align-items: baseline;
    gap: 8px;
  }

  .sessions-title {
    margin: 0;
    font-size: 14px;
    line-height: 20px;
    font-weight: 600;
    color: var(--text);
  }

  .sessions-count {
    font-size: 12px;
    line-height: 16px;
    color: var(--muted);
  }

  .sessions-head-right {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .compact-search {
    height: 28px;
    width: 180px;
    padding: 0 8px;
    border: 1px solid var(--line);
    border-radius: 6px;
    background: transparent;
    font-size: 13px;
    color: var(--text);
  }

  .compact-search::placeholder { color: var(--faint); }
  .compact-search:hover { border-color: color-mix(in srgb, var(--muted) 50%, transparent); }

  .menu-anchor {
    position: relative;
    display: inline-flex;
  }

  .popover {
    position: absolute;
    top: calc(100% + 6px);
    right: 0;
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: 8px;
    box-shadow: var(--shadow-popover);
    z-index: 40;
    opacity: 0;
    transform: translateY(-4px);
    pointer-events: none;
    transition: opacity 80ms ease-out, transform 120ms ease-out;
  }

  .popover.open {
    opacity: 1;
    transform: translateY(0);
    pointer-events: auto;
    transition: opacity 120ms ease-out, transform 120ms ease-out;
  }

  .menu-popover {
    min-width: 144px;
    padding: 4px;
  }

  .menu-item {
    display: flex;
    align-items: center;
    width: 100%;
    height: 28px;
    padding: 0 8px;
    border: 0;
    border-radius: 5px;
    background: transparent;
    color: var(--text);
    font-size: 13px;
    font-weight: 500;
    text-align: left;
    cursor: pointer;
  }

  .menu-item:hover { background: var(--hover); }
  .menu-item.danger { color: var(--danger); }

  .sessions-list {
    display: flex;
    flex-direction: column;
  }

  .s-row {
    display: grid;
    grid-template-columns: 16px minmax(0, 1fr) auto 64px 36px;
    align-items: start;
    gap: 2px 12px;
    padding: 8px;
    border-bottom: 1px solid var(--line);
    cursor: pointer;
    transition: background 120ms ease-out;
  }

  .s-row:first-child { border-top: 1px solid var(--line); }
  .s-row:hover { background: var(--hover); }
  .s-row.selected { background: var(--active); }

  .s-glyph {
    width: 12px;
    height: 20px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }

  .glyph-dot {
    width: 8px;
    height: 8px;
    border-radius: 999px;
    background: var(--accent);
  }

  .glyph-ring {
    width: 8px;
    height: 8px;
    border-radius: 999px;
    border: 1px solid var(--faint);
    background: transparent;
  }

  .glyph-half {
    width: 8px;
    height: 8px;
    border-radius: 999px;
    border: 1px solid var(--warn);
    background: linear-gradient(90deg, var(--warn) 50%, transparent 50%);
  }

  .glyph-err {
    font-size: 12px;
    font-weight: 600;
    line-height: 1;
    color: var(--danger);
  }

  .s-row-title {
    font-size: 13px;
    line-height: 20px;
    font-weight: 500;
    color: var(--text);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }

  .s-row-title-text {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    min-width: 0;
  }

  .reply-badge {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    flex-shrink: 0;
    padding: 1px 6px;
    border-radius: 999px;
    border: 1px solid var(--line);
    font-size: 11px;
    line-height: 16px;
    font-weight: 500;
    color: var(--muted);
    background: transparent;
  }

  .reply-badge .reply-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--faint);
    flex-shrink: 0;
  }

  .reply-badge.responding {
    color: var(--text);
  }

  .reply-badge.responding .reply-dot {
    background: var(--accent);
    animation: reply-pulse 1.4s ease-in-out infinite;
  }

  .s-row.needs-attention {
    box-shadow: inset 2px 0 0 var(--accent);
    background: color-mix(in srgb, var(--accent) 5%, transparent);
  }

  .s-row.needs-attention:hover {
    background: color-mix(in srgb, var(--accent) 9%, transparent);
  }

  .attention-group {
    margin-bottom: 12px;
    border: 1px solid color-mix(in srgb, var(--accent) 30%, var(--line));
    border-radius: 8px;
    overflow: hidden;
  }

  .attention-header {
    padding: 6px 10px;
    font-size: 11px;
    line-height: 16px;
    font-weight: 600;
    color: var(--text);
    background: color-mix(in srgb, var(--accent) 8%, transparent);
    border-bottom: 1px solid color-mix(in srgb, var(--accent) 20%, var(--line));
    letter-spacing: 0.01em;
  }

  .attention-group .s-row:first-of-type {
    border-top: 0;
  }

  .reply-badge.unread {
    color: var(--text);
    border-color: color-mix(in srgb, var(--accent) 45%, transparent);
    background: color-mix(in srgb, var(--accent) 12%, transparent);
  }

  .reply-badge.unread .reply-dot {
    background: var(--accent);
  }

  .reply-badge.error {
    color: var(--danger);
    border-color: color-mix(in srgb, var(--danger) 35%, transparent);
  }

  .reply-badge.error .reply-dot {
    background: var(--danger);
  }

  @keyframes reply-pulse {
    0%, 100% { opacity: 1; }
    50% { opacity: 0.35; }
  }

  @media (prefers-reduced-motion: reduce) {
    .reply-badge.responding .reply-dot {
      animation: none;
    }
  }

  .s-row-meta {
    font-size: 12px;
    line-height: 16px;
    color: var(--muted);
    white-space: nowrap;
    display: inline-flex;
    align-items: center;
    gap: 8px;
  }

  .open-vscode-link {
    color: var(--muted);
    text-decoration: none;
    font-size: 12px;
    line-height: 16px;
    padding: 1px 6px;
    border-radius: 4px;
    border: 1px solid var(--line);
    transition: color 120ms ease-out, border-color 120ms ease-out, background 120ms ease-out;
  }

  .open-vscode-link:hover {
    color: var(--text);
    background: var(--hover);
    border-color: var(--line-strong, var(--line));
  }

  .open-vscode-link:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }

  .drawer-open-link {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    margin-bottom: 14px;
    padding: 6px 10px;
    border-radius: 6px;
    border: 1px solid var(--line);
    color: var(--text);
    text-decoration: none;
    font-size: 12px;
    font-weight: 500;
    line-height: 16px;
    transition: background 120ms ease-out;
  }

  .drawer-open-link:hover {
    background: var(--hover);
  }

  .s-row-tok {
    font-size: 13px;
    line-height: 20px;
    color: var(--text);
    text-align: right;
    white-space: nowrap;
  }

  .s-row-tok.empty { color: var(--faint); }

  .s-row-metrics {
    grid-column: 2 / -1;
    font-size: 12px;
    line-height: 16px;
    color: var(--muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .s-row .switch {
    margin-top: 2px;
    width: 28px;
    height: 16px;
    border-radius: 8px;
    padding: 0;
    border: 0;
    background: var(--line);
    position: relative;
    cursor: pointer;
    justify-self: end;
    transition: background 120ms ease-out, opacity 120ms ease-out;
  }

  .s-row .switch[aria-checked="true"] { background: var(--accent); }
  .s-row .switch:disabled { opacity: 0.5; cursor: not-allowed; }

  .s-row .switch-knob {
    position: absolute;
    top: 2px;
    left: 2px;
    width: 12px;
    height: 12px;
    border-radius: 999px;
    background: #FFFFFF;
    transition: transform 120ms ease-out;
  }

  .s-row .switch[aria-checked="true"] .switch-knob {
    transform: translateX(12px);
  }

  .empty-line {
    padding: 16px 8px;
    font-size: 13px;
    color: var(--muted);
    border-top: 1px solid var(--line);
    border-bottom: 1px solid var(--line);
  }

  .archive-wrap {
    margin-top: 2px;
  }

  .archive-fold-row {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    height: 36px;
    padding: 0 8px;
    border: 0;
    border-bottom: 1px solid var(--line);
    background: transparent;
    color: var(--muted);
    font-size: 12px;
    cursor: pointer;
    text-align: left;
    transition: background 120ms ease-out, color 120ms ease-out;
  }

  .archive-fold-row:hover {
    background: var(--hover);
    color: var(--text);
  }

  .archive-arrow {
    display: inline-block;
    font-size: 11px;
    transition: transform 120ms ease-out;
  }

  .archive-wrap.open .archive-arrow { transform: rotate(90deg); }
  .archive-wrap .archive-body { display: none; }
  .archive-wrap.open .archive-body { display: block; }

  .archive-item {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto 64px;
    align-items: center;
    gap: 2px 12px;
    padding: 8px 8px 8px 24px;
    border-bottom: 1px solid var(--line);
    font-size: 12px;
    color: var(--muted);
  }

  .archive-item-metrics {
    grid-column: 1 / -1;
    font-size: 12px;
    line-height: 16px;
    color: var(--faint);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .archive-item-title {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  @media (max-width: 640px) {
    .s-row {
      grid-template-columns: 16px minmax(0, 1fr) 52px 32px;
      gap: 8px;
    }
    .s-row-meta { display: none; }
  }

  /* ── Settings Popover ───────────────────────────────── */
  .settings-popover {
    width: 320px;
    max-width: calc(100vw - 32px);
    padding: 16px;
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .settings-pop-title {
    font-size: 14px;
    line-height: 20px;
    font-weight: 600;
    color: var(--text);
  }

  .settings-field {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .settings-popover .input-box {
    height: 28px;
    border-radius: 6px;
    border: 1px solid var(--line);
    background: transparent;
    padding: 0 8px;
    font-size: 13px;
    color: var(--text);
    appearance: textfield;
    -moz-appearance: textfield;
  }

  .settings-popover .input-box::-webkit-outer-spin-button,
  .settings-popover .input-box::-webkit-inner-spin-button {
    -webkit-appearance: none;
    margin: 0;
  }

  .settings-popover .preset-chip {
    height: 24px;
    padding: 0 8px;
    border: 0;
    border-radius: 5px;
    background: transparent;
    color: var(--muted);
    font-size: 12px;
    cursor: pointer;
  }

  .settings-popover .preset-chip:hover {
    background: var(--hover);
    color: var(--text);
  }

  .settings-popover .preset-chip.selected {
    background: var(--active);
    color: var(--text);
  }

  .settings-pop-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding-top: 8px;
    border-top: 1px solid var(--line);
  }

  .settings-preview {
    font-size: 12px;
    line-height: 16px;
    color: var(--muted);
  }

  .btn-save-primary {
    height: 28px;
    padding: 0 12px;
    border: 0;
    border-radius: 6px;
    background: var(--accent);
    color: var(--accent-fg);
    font-size: 13px;
    font-weight: 500;
    cursor: pointer;
    transition: background 120ms ease-out;
  }

  .btn-save-primary:hover { background: var(--accent-hover); }
  .btn-save-primary:disabled { opacity: 0.4; cursor: not-allowed; }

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
        <h1 class="wordmark">Dune</h1>
        <span class="conn-status" id="daemon-badge">
          <span class="conn-dot"></span>
          <span id="daemon-badge-text">Connecting</span>
        </span>
        <span class="topbar-sep">·</span>
        <span class="updated-ago num" id="topbar-updated">Updated —</span>
      </div>

      <div class="topbar-actions">
        <button class="btn btn-keepalive" id="btn-global-pause" type="button">
          <span class="ka-dot"></span>
          <span id="btn-global-pause-text">Keepalive: On</span>
        </button>
        <div class="settings-anchor">
          <button class="btn btn-icon-only btn-ghost" id="btn-toggle-config" type="button" aria-label="Settings" title="Settings" aria-expanded="false" aria-controls="config-panel">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <circle cx="8" cy="8" r="2.3" />
              <path d="M13.2 8a5.2 5.2 0 0 0-.08-.9l1.45-1.13-1.35-2.34-1.76.6a5.2 5.2 0 0 0-1.56-.9L9.6 1.5H6.4l-.3 1.83a5.2 5.2 0 0 0-1.56.9l-1.76-.6L1.43 5.97 2.88 7.1a5.2 5.2 0 0 0 0 1.8l-1.45 1.13 1.35 2.34 1.76-.6c.48.38 1 .68 1.56.9l.3 1.83h3.2l.3-1.83c.56-.22 1.08-.52 1.56-.9l1.76.6 1.35-2.34-1.45-1.13c.05-.3.08-.6.08-.9Z" />
            </svg>
          </button>
          <div class="popover settings-popover" id="config-panel" role="dialog" aria-label="Settings">
            <div class="settings-pop-title">Settings</div>
            <div class="settings-field">
              <span class="field-label">Keepalive agents</span>
              <div class="agent-check-row">
                <button class="agent-toggle" type="button" id="cfg-agent-agy" data-agent="agy" aria-pressed="true">agy</button>
                <button class="agent-toggle" type="button" id="cfg-agent-pi" data-agent="pi" aria-pressed="false">pi</button>
              </div>
            </div>
            <div class="settings-field">
              <label class="field-label" for="cfg-interval">Ping interval (s)</label>
              <input class="input-box num" id="cfg-interval" type="number" min="30" max="1800" step="10" />
              <div class="preset-row">
                <button class="preset-chip num" type="button" data-interval="60">60s</button>
                <button class="preset-chip num" type="button" data-interval="180">180s</button>
                <button class="preset-chip num" type="button" data-interval="240">240s</button>
                <button class="preset-chip num" type="button" data-interval="300">300s</button>
              </div>
            </div>
            <div class="settings-field">
              <label class="field-label" for="cfg-max-duration">Max idle keepalive (m)</label>
              <input class="input-box num" id="cfg-max-duration" type="number" min="5" max="720" step="5" />
              <div class="preset-row">
                <button class="preset-chip num" type="button" data-duration="30">30m</button>
                <button class="preset-chip num" type="button" data-duration="60">60m</button>
                <button class="preset-chip num" type="button" data-duration="120">120m</button>
                <button class="preset-chip num" type="button" data-duration="180">180m</button>
              </div>
            </div>
            <div class="settings-pop-foot">
              <span class="settings-preview num" id="cfg-preview">≈ — pings per session</span>
              <button class="btn-save-primary" id="btn-save-config" type="button">Save</button>
            </div>
          </div>
        </div>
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
        <span>Keepalive is paused. Session caches may expire.</span>
      </div>
      <button class="btn btn-sm btn-warn" id="btn-resume-banner" type="button">Resume</button>
    </div>

    <!-- Hero: Usage + Quota -->
    <section class="hero-grid telemetry" aria-label="Token usage and quota">
      <div class="hero-col hero-today">
        <div class="usage-header">
          <div class="section-label" id="usage-period-label">Today</div>
          <div class="range-tabs" id="range-tabs" role="tablist" aria-label="Usage period">
            <button class="range-tab active" type="button" role="tab" aria-selected="true" data-range="day">Today</button>
            <button class="range-tab" type="button" role="tab" aria-selected="false" data-range="week">Week</button>
            <button class="range-tab" type="button" role="tab" aria-selected="false" data-range="month">Month</button>
          </div>
        </div>
        <div class="today-hero-num num" id="stat-total" title="0 tokens">—</div>
        <div class="today-hero-unit">tokens</div>
        <div class="today-subline num" id="today-subline">—</div>
        <div class="sparkline-row">
          <div class="sparkline" id="sparkline" aria-label="Token usage sparkline">
            <div class="sparkline-tip num" id="sparkline-tip" role="tooltip"></div>
          </div>
          <span class="sparkline-delta num" id="sparkline-delta"></span>
        </div>
      </div>

      <div class="hero-col hero-quota">
        <div class="quota-header">
          <span class="section-label">Quota</span>
          <span class="quota-stale num" id="quota-stale" style="display:none;">
            <span id="quota-checked"></span> · <button type="button" class="inline-link-btn" id="btn-refresh-quota">Refresh</button>
          </span>
        </div>
        <div class="quota-groups" id="quotas-body">
          <div class="quota-empty">No quota data yet.</div>
        </div>
      </div>
    </section>

    <!-- Compact Sessions List -->
    <section class="sessions-section" aria-label="Sessions">
      <div class="sessions-head">
        <div class="sessions-head-left">
          <h2 class="sessions-title">Sessions</h2>
          <span class="sessions-count num" id="stat-sessions">0</span>
        </div>

        <div class="sessions-head-right">
          <div class="search-wrap" id="search-wrap" style="display:none;">
            <input class="search-input compact-search" id="search-input" type="search" placeholder="Search…" aria-label="Search sessions" />
          </div>
          <div class="menu-anchor">
            <button class="btn btn-icon-only btn-ghost" id="btn-sessions-menu" type="button" aria-label="Session actions" aria-haspopup="menu" aria-expanded="false">
              <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
                <circle cx="3.5" cy="8" r="1.2" />
                <circle cx="8" cy="8" r="1.2" />
                <circle cx="12.5" cy="8" r="1.2" />
              </svg>
            </button>
            <div class="popover menu-popover" id="sessions-menu" role="menu">
              <button class="menu-item" id="btn-bulk-on" type="button" role="menuitem">Turn all on</button>
              <button class="menu-item danger" id="btn-bulk-off" type="button" role="menuitem">Turn all off</button>
            </div>
          </div>
        </div>
      </div>

      <div class="sessions-list" id="sessions-body">
        <div class="empty-line">Loading sessions…</div>
      </div>

      <div class="archive-wrap" id="archive-card" style="display:none;">
        <button class="archive-fold-row" id="btn-toggle-archive" type="button" aria-expanded="false">
          <span class="archive-arrow" id="archive-arrow">▸</span>
          <span class="num" id="archive-summary">0 closed today · 0 tokens</span>
        </button>
        <div class="archive-body" id="archive-body"></div>
      </div>
    </section>

    <footer class="footer num">
      <span>
        <span id="meta-proc">PID —</span> ·
        <span id="meta-port">:—</span> ·
        <span id="meta-clients">0 clients</span> ·
        <span id="meta-workspaces">0 workspaces</span> ·
        <span id="meta-uptime">Up —</span>
      </span>
      <span><span id="last-updated">Waiting for first sync…</span> · Synced every 5s · Local only</span>
    </footer>
  </main>

  <!-- Session Detail Drawer -->
  <div class="drawer-backdrop" id="drawer-backdrop"></div>
  <aside class="drawer" id="session-drawer" aria-label="Session details" aria-hidden="true">
    <div class="drawer-head">
      <h3 class="drawer-title" id="drawer-title">Session details</h3>
      <button class="btn btn-sm btn-icon-only btn-ghost" id="btn-close-drawer" type="button" aria-label="Close">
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
    if (d > 0) return d + 'd ' + h + 'h';
    if (h > 0) return h + 'h ' + m + 'm';
    if (m > 0) return m + 'm ' + sec + 's';
    return sec + 's';
  };

  const fmtCountdown = (ts) => {
    if (!ts) return '—';
    const diff = Math.round((ts - Date.now()) / 1000);
    if (diff <= 0) return 'due now';
    const d = Math.floor(diff / 86400);
    const h = Math.floor((diff % 86400) / 3600);
    const m = Math.floor((diff % 3600) / 60);
    const s = diff % 60;
    if (d > 0) return d + 'd ' + h + 'h';
    if (h > 0) return h + 'h ' + m + 'm';
    if (m > 0) return m + 'm ' + s + 's';
    return s + 's';
  };

  const fmtAgo = (ts) => {
    if (!ts) return '—';
    const sec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (sec < 5) return 'just now';
    if (sec < 60) return sec + 's ago';
    const min = Math.floor(sec / 60);
    if (min < 60) return min + 'm ago';
    const hr = Math.floor(min / 60);
    if (hr < 24) return hr + 'h ago';
    return Math.floor(hr / 24) + 'd ago';
  };

  const fmtTime = (ts) => {
    if (!ts) return '—';
    return new Date(ts).toLocaleTimeString('en-US', { hour12: false });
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

  // ── State ──────────────────────────────────────────────
  const RANGE_STORAGE_KEY = 'dune.dashboard.range';
  const loadSavedRange = () => {
    try {
      const v = window.localStorage.getItem(RANGE_STORAGE_KEY);
      if (v === 'week' || v === 'month' || v === 'day') return v;
    } catch {}
    return 'day';
  };
  const RANGE_META = {
    day: { label: 'Today', closedSuffix: 'closed today', drawerTitle: 'Today tokens' },
    week: { label: 'This week', closedSuffix: 'closed this week', drawerTitle: 'This week tokens' },
    month: { label: 'This month', closedSuffix: 'closed this month', drawerTitle: 'This month tokens' },
  };
  const getRangeMeta = (r) => RANGE_META[r] || RANGE_META.day;
  const getItemUsage = (item) => (item && (item.periodUsage || item.todayUsage)) || { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 };

  const state = {
    data: null,
    fetchedAt: 0,
    range: loadSavedRange(),
    view: 'list',
    filter: 'all',
    sort: 'usage',
    search: '',
    selectedKey: null,
    configOpen: false,
    configDirty: false,
    archiveOpen: false,
    inFlight: false,
    pendingReload: false,
  };

  const sessionCompositeKey = (s) => s.workspaceKey + ':' + s.agentId + ':' + s.sessionId;

  const buildVscodeOpenUrl = (s) => {
    const qs = new URLSearchParams({
      workspace: s.workspaceKey || '',
      agent: s.agentId || '',
      session: s.sessionId || '',
    });
    return 'vscode://local.vscode-chat/open?' + qs.toString();
  };

  const getSessionState = (s) => {
    if (s.lastError) return { cls: 'error', text: 'Error', rank: 0, tip: s.lastError };
    if (s.sending) return { cls: 'pinging', text: 'Pinging', rank: 1, tip: '' };
    if (s.globalPaused) return { cls: 'warn', text: 'Paused', rank: 4, tip: '' };
    if (s.capped) return { cls: 'capped', text: 'Capped', rank: 3, tip: '' };
    if (!s.keepaliveEnabled || s.paused) return { cls: '', text: 'Paused', rank: 5, tip: '' };
    if (s.hasActivity) return { cls: 'active', text: 'Active', rank: 2, tip: '' };
    if (s.isOpen) return { cls: 'active', text: 'Active', rank: 2, tip: 'Open · keepalive starts after next prompt' };
    return { cls: '', text: 'Idle', rank: 6, tip: '' };
  };

  const getReplyStateMeta = (s) => {
    const r = s && s.replyState;
    if (r === 'running_tool') {
      return { state: 'running_tool', cls: 'responding', text: 'Running tool', detail: s.activeTool || '' };
    }
    if (r === 'responding') {
      return { state: 'responding', cls: 'responding', text: 'Responding', detail: '' };
    }
    if (r === 'error') {
      return { state: 'error', cls: 'error', text: 'Error', detail: s.lastTurnError || '' };
    }
    return { state: 'idle', cls: '', text: 'Idle', detail: '' };
  };

  const isNeedsAttention = (s) => Boolean(s && (s.needsAttention || Number(s.unreadCount || 0) > 0 || s.replyState === 'error'));

  const updateTabTitle = () => {
    const data = state.data;
    if (!data) {
      document.title = 'Dune';
      return;
    }
    const u = data.todayUsage || { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 };
    const totalAll = Number(u.inputTokens || 0) + Number(u.outputTokens || 0) + Number(u.cacheReadTokens || 0);
    let tightestLeft = null;
    const quotas = data.quotas || {};
    for (const q of Object.values(quotas)) {
      if (!q || !Array.isArray(q.windows)) continue;
      for (const w of q.windows) {
        const used = Math.max(0, Math.min(100, Number(w.usedPercent || 0)));
        const left = Math.round(100 - used);
        if (tightestLeft === null || left < tightestLeft) tightestLeft = left;
      }
    }
    const sessions = Array.isArray(data.sessions) ? data.sessions : [];
    const attentionCount = sessions.filter(isNeedsAttention).length;
    const hasResponding = sessions.some((s) => s.replyState === 'responding' || s.replyState === 'running_tool');
    const prefix = attentionCount > 0 ? '✦' + attentionCount + ' ' : (hasResponding ? '● ' : '');
    const tokPart = fmtNum(totalAll).toUpperCase().replace(/K$/, 'K');
    document.title = prefix + (tightestLeft !== null
      ? tokPart + ' · ' + tightestLeft + '% left — Dune'
      : tokPart + ' — Dune');
  };

  const showError = (msg) => {
    const banner = document.getElementById('error-banner');
    const text = document.getElementById('error-banner-text');
    const badge = document.getElementById('daemon-badge');
    const badgeText = document.getElementById('daemon-badge-text');
    if (msg) {
      banner.classList.add('show');
      text.textContent = msg;
      badge.classList.remove('stale');
      badge.classList.add('offline');
      badgeText.textContent = 'Offline';
      document.body.classList.add('is-offline');
    } else {
      banner.classList.remove('show');
      text.textContent = '';
      badge.classList.remove('offline');
      badgeText.textContent = 'Connected';
      document.body.classList.remove('is-offline');
    }
  };

  // ── Config Panel ───────────────────────────────────────
  const updateConfigPreview = () => {
    const iv = Math.max(30, Number(document.getElementById('cfg-interval').value || 240));
    const maxMin = Math.max(5, Number(document.getElementById('cfg-max-duration').value || 60));
    const maxCount = Math.max(1, Math.floor((maxMin * 60) / iv));
    document.getElementById('cfg-preview').textContent =
      '≈ ' + maxCount + ' pings per session';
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

  const setConfigOpen = (open, returnFocus = false) => {
    state.configOpen = open;
    const panel = document.getElementById('config-panel');
    panel.classList.toggle('open', open);
    const btn = document.getElementById('btn-toggle-config');
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    btn.classList.toggle('active-toggle', open);
    if (open && state.data) {
      state.configDirty = false;
      syncConfigInputs(state.data.keepaliveConfig);
    }
    if (!open && returnFocus) btn.focus();
  };

  document.getElementById('btn-toggle-config').addEventListener('click', (ev) => {
    ev.stopPropagation();
    setConfigOpen(!state.configOpen);
  });

  document.addEventListener('click', (ev) => {
    const panel = document.getElementById('config-panel');
    const btn = document.getElementById('btn-toggle-config');
    if (state.configOpen && !panel.contains(ev.target) && !btn.contains(ev.target)) {
      setConfigOpen(false);
    }
  });

  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && state.configOpen) {
      setConfigOpen(false, true);
    }
  });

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
      toast('Settings saved');
      setConfigOpen(false, true);
      await load();
    } catch (err) {
      toast('Failed to save settings: ' + (err && err.message ? err.message : String(err)), true);
    } finally {
      saveBtn.disabled = false;
    }
  });

  const fmtCompactParts = (n) => {
    const num = Number(n || 0);
    if (num >= 1_000_000) return { val: (num / 1_000_000).toFixed(2), unit: 'M' };
    if (num >= 1_000) return { val: Math.round(num / 1_000).toString(), unit: 'K' };
    return { val: String(Math.round(num)), unit: '' };
  };

  const fmtCompact = (n) => {
    const p = fmtCompactParts(n);
    return p.val + p.unit;
  };

  const fmtShortDate = (dateStr) => {
    if (!dateStr) return '—';
    const d = new Date(dateStr + 'T00:00:00');
    if (Number.isNaN(d.getTime())) return String(dateStr).slice(5);
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  };

  // ── Render Usage & Sparkline ───────────────────────────
  const syncRangeTabs = () => {
    const labelEl = document.getElementById('usage-period-label');
    if (labelEl) labelEl.textContent = getRangeMeta(state.range).label;
    document.querySelectorAll('#range-tabs .range-tab').forEach((btn) => {
      const active = btn.dataset.range === state.range;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });
  };

  const renderUsage = () => {
    syncRangeTabs();
    const data = state.data;
    if (!data) return;
    const todayKey = (data.todayUsage && data.todayUsage.date) || '';
    const u = data.periodUsage || data.todayUsage || { date: '—', inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 };
    const inTok = Number(u.inputTokens || 0);
    const outTok = Number(u.outputTokens || 0);
    const cacheTok = Number(u.cacheReadTokens || 0);
    const totalAll = inTok + outTok + cacheTok;
    const totalPrompt = inTok + cacheTok;
    const hitPct = totalPrompt > 0 ? Math.round((cacheTok / totalPrompt) * 100) : null;

    const totalEl = document.getElementById('stat-total');
    const parts = fmtCompactParts(totalAll);
    totalEl.innerHTML = esc(parts.val) + (parts.unit ? '<span class="num-unit">' + esc(parts.unit) + '</span>' : '');
    totalEl.title = fmtExact(totalAll) + ' tokens';

    const sub = [];
    if (hitPct !== null) sub.push(hitPct + '% cached');
    sub.push(fmtCompact(inTok) + ' in');
    sub.push(fmtCompact(outTok) + ' out');
    document.getElementById('today-subline').textContent = sub.join(' · ');

    const rawSeries = Array.isArray(data.periodSeries)
      ? data.periodSeries
      : (Array.isArray(data.usageHistory) ? data.usageHistory.slice(-14) : []);
    const spark = document.getElementById('sparkline');
    const tipEl = document.getElementById('sparkline-tip');
    const deltaEl = document.getElementById('sparkline-delta');
    spark.classList.toggle('month-mode', state.range === 'month');

    const bars = rawSeries.map((d, idx) => {
      const tot = Number(d.inputTokens || 0) + Number(d.outputTokens || 0) + Number(d.cacheReadTokens || 0);
      const isToday = todayKey ? d.date === todayKey : idx === rawSeries.length - 1;
      const isFuture = todayKey && d.date > todayKey;
      return { date: d.date, total: tot, isToday, isFuture };
    });
    const maxDay = bars.reduce((m, b) => (b.total > m ? b.total : m), 0);
    spark.querySelectorAll('.spark-bar').forEach((el) => el.remove());
    bars.forEach((b) => {
      const div = document.createElement('div');
      const hPx = maxDay > 0 && b.total > 0 ? Math.max(2, Math.round((b.total / maxDay) * 24)) : 1;
      div.className = 'spark-bar'
        + (b.isToday ? ' today' : '')
        + (b.isFuture ? ' future' : '')
        + (b.total === 0 ? ' zero' : '');
      div.style.height = hPx + 'px';
      div.dataset.date = b.date || '';
      div.dataset.total = String(b.total);
      spark.appendChild(div);
    });
    if (tipEl && !spark.contains(tipEl)) spark.appendChild(tipEl);

    const prevTotal = typeof data.previousPeriodTotal === 'number' ? data.previousPeriodTotal : null;
    const prevLabel = data.previousPeriodLabel || 'vs 7-day avg';
    if (prevTotal !== null && prevTotal > 0) {
      const delta = Math.round(((totalAll - prevTotal) / prevTotal) * 100);
      deltaEl.textContent = (delta >= 0 ? '+' : '') + delta + '% ' + prevLabel;
    } else if (state.range === 'day') {
      const prior7 = bars.slice(Math.max(0, bars.length - 8), Math.max(0, bars.length - 1));
      const avg7 = prior7.length > 0 ? prior7.reduce((s, b) => s + b.total, 0) / prior7.length : 0;
      if (avg7 > 0) {
        const delta = Math.round(((totalAll - avg7) / avg7) * 100);
        deltaEl.textContent = (delta >= 0 ? '+' : '') + delta + '% vs 7-day avg';
      } else {
        deltaEl.textContent = '';
      }
    } else {
      deltaEl.textContent = '';
    }
  };

  document.getElementById('range-tabs').addEventListener('click', (ev) => {
    const btn = ev.target.closest('.range-tab');
    if (!btn) return;
    const nextRange = btn.dataset.range;
    if (nextRange !== 'day' && nextRange !== 'week' && nextRange !== 'month') return;
    if (nextRange === state.range) return;
    state.range = nextRange;
    try {
      window.localStorage.setItem(RANGE_STORAGE_KEY, nextRange);
    } catch {}
    syncRangeTabs();
    void load();
  });

  document.getElementById('sparkline').addEventListener('mouseover', (ev) => {
    const bar = ev.target.closest('.spark-bar');
    const tip = document.getElementById('sparkline-tip');
    if (!bar || !tip) return;
    const tot = Number(bar.dataset.total || 0);
    tip.textContent = fmtShortDate(bar.dataset.date) + ' · ' + fmtCompact(tot);
    tip.style.left = Math.max(0, bar.offsetLeft - 12) + 'px';
    tip.classList.add('show');
  });

  document.getElementById('sparkline').addEventListener('mouseleave', () => {
    const tip = document.getElementById('sparkline-tip');
    if (tip) tip.classList.remove('show');
  });

  // ── Render Quotas ──────────────────────────────────────
  const renderQuotas = (quotas) => {
    const container = document.getElementById('quotas-body');
    const staleWrap = document.getElementById('quota-stale');
    const checkedEl = document.getElementById('quota-checked');
    const allEntries = Object.entries(quotas || {}).filter(([, q]) => q);
    const validEntries = allEntries.filter(
      ([, q]) => (Array.isArray(q.windows) && q.windows.length > 0) || q.error
    );
    if (validEntries.length === 0) {
      staleWrap.style.display = 'none';
      container.innerHTML = '<div class="quota-empty">No quota data yet.</div>';
      return;
    }
    const latestChecked = validEntries.reduce((acc, [, q]) => {
      const ts = q.checkedAt ? Date.parse(q.checkedAt) : 0;
      return ts > acc ? ts : acc;
    }, 0);
    if (latestChecked > 0 && Date.now() - latestChecked > 10 * 60 * 1000) {
      checkedEl.dataset.agoTs = String(latestChecked);
      checkedEl.textContent = 'Checked ' + fmtAgo(latestChecked);
      staleWrap.style.display = 'inline';
    } else {
      checkedEl.removeAttribute('data-ago-ts');
      staleWrap.style.display = 'none';
    }

    container.innerHTML = validEntries.map(([key, q]) => {
      const title = q.groupName || key;
      if (q.error && (!Array.isArray(q.windows) || q.windows.length === 0)) {
        return '<div class="quota-group-block"><div class="quota-group-name">' + esc(title) + '</div>' +
          '<div class="quota-empty">Quota unavailable — ' + esc(q.error) + '</div></div>';
      }
      let tightestIdx = -1;
      let tightestLeft = 101;
      q.windows.forEach((w, idx) => {
        const left = Math.max(0, Math.min(100, Math.round(100 - Number(w.usedPercent || 0))));
        if (left < tightestLeft) {
          tightestLeft = left;
          tightestIdx = idx;
        }
      });
      const rows = q.windows.map((w, idx) => {
        const used = Math.max(0, Math.min(100, Number(w.usedPercent || 0)));
        const left = Math.max(0, Math.min(100, Math.round(100 - used)));
        const tone = left < 5 ? 'danger' : (left < 20 ? 'warn' : '');
        const warnGlyph = left < 5 ? '<span class="quota-warn-glyph" aria-label="Low quota">⚠</span>' : '';
        const resetTs = w.resetsAt ? Date.parse(w.resetsAt) : 0;
        const resetHtml = idx === tightestIdx && resetTs > 0
          ? '<div class="quota-reset-line num">resets in <span data-reset-ts="' + resetTs + '">' + esc(fmtCountdown(resetTs)) + '</span></div>'
          : '';
        return '<div class="quota-win-row">' +
          '<div class="quota-rem-val num ' + tone + '">' + esc(left) + '<span class="pct-sym">%</span><span class="left-word">left</span></div>' +
          '<div class="quota-bar-track"><div class="quota-bar-fill ' + tone + '" style="width:' + left + '%"></div></div>' +
          '<div class="quota-win-lbl">' + esc(w.label) + warnGlyph + '</div>' +
        '</div>' + resetHtml;
      }).join('');
      return '<div class="quota-group-block"><div class="quota-group-name">' + esc(title) + '</div>' + rows + '</div>';
    }).join('');
  };

  const renderGlyph = (s, st) => {
    if (s.lastError) return '<span class="glyph-err" aria-label="Error">!</span>';
    if (s.capped) return '<span class="glyph-half" aria-label="Capped"></span>';
    if (s.keepaliveEnabled && !s.paused && !s.globalPaused) return '<span class="glyph-dot" aria-label="Active"></span>';
    return '<span class="glyph-ring" aria-label="Paused"></span>';
  };

  const fmtSessionDuration = (createdAt) => {
    if (!createdAt) return '';
    const s = Math.max(0, Math.floor((Date.now() - createdAt) / 1000));
    const d = Math.floor(s / 86400);
    const h = Math.floor((s % 86400) / 3600);
    const m = Math.floor((s % 3600) / 60);
    if (d > 0) return d + 'd ' + h + 'h';
    if (h > 0) return h + 'h ' + m + 'm';
    if (m > 0) return m + 'm';
    return s + 's';
  };

  // ── Render Sessions ────────────────────────────────────
  const renderSessionRowHtml = (s) => {
    const key = sessionCompositeKey(s);
    const st = getSessionState(s);
    const reply = getReplyStateMeta(s);
    const su = getItemUsage(s);
    const cacheTok = Number(su.cacheReadTokens || 0);
    const inTok = Number(su.inputTokens || 0);
    const outTok = Number(su.outputTokens || 0);
    const totalTok = cacheTok + inTok + outTok;
    const promptTok = cacheTok + inTok;
    const hitPct = promptTok > 0 ? Math.round((cacheTok / promptTok) * 100) : null;
    const checked = s.keepaliveEnabled ? 'true' : 'false';
    const tipParts = [st.text];
    if (reply.state !== 'idle') tipParts.push(reply.detail ? reply.text + ': ' + reply.detail : reply.text);
    if (st.tip) tipParts.push(st.tip);
    if (s.nextPingAt) tipParts.push('next ping in ' + fmtCountdown(s.nextPingAt));
    const tip = tipParts.join(' · ');

    const metrics = [];
    if (totalTok > 0) {
      if (hitPct !== null) metrics.push(hitPct + '% cached');
      metrics.push(fmtCompact(cacheTok) + ' cache');
      metrics.push(fmtCompact(inTok) + ' in');
      metrics.push(fmtCompact(outTok) + ' out');
    }
    const ctx = s.contextUsage;
    if (ctx && ctx.contextWindow > 0) {
      metrics.push('ctx ' + Math.round(Number(ctx.usedPercent || 0)) + '%');
    }
    if (ctx && ctx.tokensPerSecond != null) {
      metrics.push(ctx.tokensPerSecond.toFixed(1) + ' tok/s');
    }
    const durationHtml = s.createdAt
      ? '<span data-elapsed-since="' + s.createdAt + '">' + esc(fmtSessionDuration(s.createdAt)) + '</span>'
      : '';
    if (durationHtml) {
      metrics.push(durationHtml);
    }

    const unreadCount = Number(s.unreadCount || 0);
    const attention = isNeedsAttention(s);
    const replyBadgeHtml = reply.state !== 'idle'
      ? '<span class="reply-badge ' + reply.cls + '" title="' + esc(reply.detail || reply.text) + '"><span class="reply-dot"></span>' + esc(reply.text) + '</span>'
      : (unreadCount > 0
          ? '<span class="reply-badge unread" title="Reply finished while panel was hidden"><span class="reply-dot"></span>' + (unreadCount > 1 ? 'Unread ' + unreadCount : 'Unread') + '</span>'
          : '');
    const openUrl = buildVscodeOpenUrl(s);

    return '<div class="s-row session-row ' + (state.selectedKey === key ? 'selected' : '') + (attention ? ' needs-attention' : '') + '" data-row-key="' + esc(key) + '" title="' + esc(tip) + '">' +
      '<span class="s-glyph">' + renderGlyph(s, st) + '</span>' +
      '<span class="s-row-title"><span class="s-row-title-text">' + esc(s.title || 'Untitled session') + '</span>' + replyBadgeHtml + '</span>' +
      '<span class="s-row-meta"><span>' + esc(basename(s.workspaceKey)) + ' · ' + esc(s.agentId) + '</span>' +
        '<a class="open-vscode-link" href="' + esc(openUrl) + '" data-ws="' + esc(s.workspaceKey) + '" data-agent="' + esc(s.agentId) + '" data-sid="' + esc(s.sessionId) + '" aria-label="Open in VS Code" title="Open in VS Code">Open ↗</a>' +
      '</span>' +
      '<span class="s-row-tok num ' + (totalTok === 0 ? 'empty' : '') + '">' + (totalTok > 0 ? esc(fmtCompact(totalTok)) : '—') + '</span>' +
      '<button type="button" role="switch" class="switch" aria-checked="' + checked + '"' +
        ' aria-label="Toggle keepalive"' +
        ' data-ws="' + esc(s.workspaceKey) + '"' +
        ' data-agent="' + esc(s.agentId) + '"' +
        ' data-sid="' + esc(s.sessionId) + '"' +
        ' data-next="' + (s.keepaliveEnabled ? '0' : '1') + '">' +
        '<span class="switch-knob"></span>' +
      '</button>' +
      (metrics.length > 0 ? '<div class="s-row-metrics num">' + metrics.join(' · ') + '</div>' : '') +
    '</div>';
  };

  const renderSessions = () => {
    const body = document.getElementById('sessions-body');
    const searchWrap = document.getElementById('search-wrap');
    const sessions = Array.isArray(state.data && state.data.sessions) ? state.data.sessions : [];

    if (searchWrap) {
      searchWrap.style.display = sessions.length > 6 ? 'block' : 'none';
    }

    const q = sessions.length > 6 ? state.search.trim().toLowerCase() : '';
    const filtered = q
      ? sessions.filter((s) => {
          const hay = [s.title, s.workspaceKey, s.agentId, s.sessionId, s.modelName, s.modelId].join(' ').toLowerCase();
          return hay.includes(q);
        })
      : sessions;

    const sorted = filtered.slice().sort((a, b) => {
      const pa = getItemUsage(a);
      const pb = getItemUsage(b);
      const ua = pa.inputTokens + pa.outputTokens + pa.cacheReadTokens;
      const ub = pb.inputTokens + pb.outputTokens + pb.cacheReadTokens;
      if (ub !== ua) return ub - ua;
      return getSessionState(a).rank - getSessionState(b).rank;
    });

    if (sessions.length === 0) {
      body.innerHTML = '<div class="empty-line">No active sessions. Start a chat in VS Code.</div>';
      return;
    }

    if (sorted.length === 0) {
      body.innerHTML = '<div class="empty-line">No matching sessions.</div>';
      return;
    }

    const waiting = sorted.filter(isNeedsAttention);
    const rest = sorted.filter((s) => !isNeedsAttention(s));

    if (waiting.length > 0) {
      body.innerHTML =
        '<div class="attention-group">' +
          '<div class="attention-header">Waiting for you <span class="num">· ' + waiting.length + '</span></div>' +
          waiting.map(renderSessionRowHtml).join('') +
        '</div>' +
        rest.map(renderSessionRowHtml).join('');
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
      const ua = getItemUsage(a);
      const ub = getItemUsage(b);
      const ta = ua.inputTokens + ua.outputTokens + ua.cacheReadTokens;
      const tb = ub.inputTokens + ub.outputTokens + ub.cacheReadTokens;
      return tb - ta;
    });
    const sum = sorted.reduce(
      (acc, item) => {
        const u = getItemUsage(item);
        return acc + u.inputTokens + u.outputTokens + u.cacheReadTokens;
      },
      0
    );
    document.getElementById('archive-summary').textContent =
      sorted.length + ' ' + getRangeMeta(state.range).closedSuffix + ' · ' + fmtCompact(sum) + ' tokens';

    document.getElementById('archive-body').innerHTML = sorted.map((item) => {
      const u = getItemUsage(item);
      const cacheTok = Number(u.cacheReadTokens || 0);
      const inTok = Number(u.inputTokens || 0);
      const outTok = Number(u.outputTokens || 0);
      const tot = cacheTok + inTok + outTok;
      const promptTok = cacheTok + inTok;
      const hitPct = promptTok > 0 ? Math.round((cacheTok / promptTok) * 100) : null;
      const shortId = String(item.sessionId || '').slice(0, 8);
      const metrics = [];
      if (hitPct !== null) metrics.push(hitPct + '% cached');
      metrics.push(fmtCompact(cacheTok) + ' cache');
      metrics.push(fmtCompact(inTok) + ' in');
      metrics.push(fmtCompact(outTok) + ' out');
      if (item.createdAt && item.updatedAt && item.updatedAt >= item.createdAt) {
        const durSec = Math.max(0, Math.floor((item.updatedAt - item.createdAt) / 1000));
        const d = Math.floor(durSec / 86400);
        const h = Math.floor((durSec % 86400) / 3600);
        const m = Math.floor((durSec % 3600) / 60);
        const dur = d > 0 ? d + 'd ' + h + 'h' : (h > 0 ? h + 'h ' + m + 'm' : (m > 0 ? m + 'm' : durSec + 's'));
        metrics.push(dur);
      }
      if (item.updatedAt) {
        metrics.push('<span data-ago-ts="' + item.updatedAt + '">' + esc(fmtAgo(item.updatedAt)) + '</span>');
      }
      return '<div class="archive-item">' +
        '<span class="archive-item-title" title="' + esc(item.title || item.sessionId) + '">' + esc(item.title || ('Session ' + shortId)) + '</span>' +
        '<span class="s-row-meta">' + esc(basename(item.workspaceKey)) + ' · ' + esc(item.agentId) + '</span>' +
        '<span class="num" style="text-align:right;">' + esc(fmtCompact(tot)) + '</span>' +
        '<div class="archive-item-metrics num">' + metrics.join(' · ') + '</div>' +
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
    const reply = getReplyStateMeta(s);
    const su = getItemUsage(s);
    const tot = su.inputTokens + su.outputTokens + su.cacheReadTokens;
    const promptTot = su.inputTokens + su.cacheReadTokens;
    const hitRate = promptTot > 0 ? ((su.cacheReadTokens / promptTot) * 100).toFixed(1) + '%' : '—';
    const ctx = s.contextUsage;

    document.getElementById('drawer-title').textContent = s.title || 'Untitled session';

    let html = '<a class="drawer-open-link open-vscode-link" href="' + esc(buildVscodeOpenUrl(s)) + '" data-ws="' + esc(s.workspaceKey) + '" data-agent="' + esc(s.agentId) + '" data-sid="' + esc(s.sessionId) + '">Open in VS Code ↗</a>';
    if (s.lastTurnError && s.lastTurnError !== s.lastError) {
      html += '<div class="drawer-section"><div class="drawer-section-title">Last turn error</div><div class="err-box mono">' + esc(s.lastTurnError) + '</div></div>';
    }
    if (s.lastError) {
      html += '<div class="drawer-section"><div class="drawer-section-title">Last error</div><div class="err-box mono">' + esc(s.lastError) + '</div></div>';
    }

    const replyLabel = reply.detail ? reply.text + ' · ' + reply.detail : reply.text;

    html += '<div class="drawer-section"><div class="drawer-section-title">Session info</div><div class="kv-list">' +
      '<div class="kv-row"><span class="kv-k">Reply</span><span class="kv-v"><span class="reply-badge ' + reply.cls + '" title="' + esc(replyLabel) + '"><span class="reply-dot"></span>' + esc(replyLabel) + '</span></span></div>' +
      '<div class="kv-row"><span class="kv-k">Status</span><span class="kv-v"><span class="state-pill ' + st.cls + '"><span class="dot"></span>' + esc(st.text) + '</span></span></div>' +
      '<div class="kv-row"><span class="kv-k">Agent</span><span class="kv-v">' + esc(s.agentId) + '</span></div>' +
      '<div class="kv-row"><span class="kv-k">Model</span><span class="kv-v">' + esc(s.modelName || s.modelId || '—') + '</span></div>' +
      '<div class="kv-row"><span class="kv-k">Effort</span><span class="kv-v">' + esc(s.effortLabel || s.effortId || '—') + '</span></div>' +
      '<div class="kv-row"><span class="kv-k">Session ID</span><span class="kv-v"><span class="mono" title="' + esc(s.sessionId) + '">' + esc(s.sessionId) + '</span><button class="copy-btn" type="button" data-copy="' + esc(s.sessionId) + '">Copy</button></span></div>' +
      '<div class="kv-row"><span class="kv-k">Workspace</span><span class="kv-v"><span class="mono" title="' + esc(s.workspaceKey) + '">' + esc(s.workspaceKey) + '</span><button class="copy-btn" type="button" data-copy="' + esc(s.workspaceKey) + '">Copy</button></span></div>' +
      '<div class="kv-row"><span class="kv-k">Duration</span><span class="kv-v num">' + (s.createdAt ? '<span data-elapsed-since="' + s.createdAt + '">' + esc(fmtSessionDuration(s.createdAt)) + '</span>' : '—') + '</span></div>' +
    '</div></div>';

    html += '<div class="drawer-section"><div class="drawer-section-title">Keepalive</div><div class="kv-list">' +
      '<div class="kv-row"><span class="kv-k">Enabled</span><span class="kv-v">' + (s.keepaliveEnabled ? 'On' : 'Off') + '</span></div>' +
      '<div class="kv-row"><span class="kv-k">Pings</span><span class="kv-v num">' + esc(s.count) + ' / ' + esc(s.maxCount) + '</span></div>' +
      '<div class="kv-row"><span class="kv-k">Idle since</span><span class="kv-v num">' + (s.idleSince ? esc(fmtTime(s.idleSince)) + ' (<span data-ago-ts="' + s.idleSince + '">' + esc(fmtAgo(s.idleSince)) + '</span>)' : '—') + '</span></div>' +
      '<div class="kv-row"><span class="kv-k">Last ping</span><span class="kv-v num">' + (s.lastPingAt ? esc(fmtTime(s.lastPingAt)) : '—') + '</span></div>' +
      '<div class="kv-row"><span class="kv-k">Next ping</span><span class="kv-v num">' + (s.nextPingAt ? '<span data-countdown-ts="' + s.nextPingAt + '">' + esc(fmtCountdown(s.nextPingAt)) + '</span> (' + esc(fmtTime(s.nextPingAt)) + ')' : '—') + '</span></div>' +
    '</div></div>';

    if (ctx) {
      html += '<div class="drawer-section"><div class="drawer-section-title">Context window</div><div class="kv-list">' +
        '<div class="kv-row"><span class="kv-k">Used / limit</span><span class="kv-v num">' + esc(fmtExact(ctx.usedTokens)) + ' / ' + esc(fmtExact(ctx.contextWindow)) + ' (' + esc(ctx.usedPercent) + '%)</span></div>' +
        '<div class="kv-row"><span class="kv-k">Avg cached</span><span class="kv-v num">' + (ctx.avgCacheHitPercent != null ? esc(ctx.avgCacheHitPercent) + '%' : '—') + '</span></div>' +
        '<div class="kv-row"><span class="kv-k">Last cached</span><span class="kv-v num">' + (ctx.lastCacheHitPercent != null ? esc(ctx.lastCacheHitPercent) + '%' : '—') + '</span></div>' +
        '<div class="kv-row"><span class="kv-k">Speed</span><span class="kv-v num">' + (ctx.tokensPerSecond != null ? esc(ctx.tokensPerSecond.toFixed(1)) + ' tok/s' : '—') + '</span></div>' +
      '</div></div>';
    }

    html += '<div class="drawer-section"><div class="drawer-section-title">' + esc(getRangeMeta(state.range).drawerTitle) + '</div><div class="kv-list">' +
      '<div class="kv-row"><span class="kv-k">Total</span><span class="kv-v num">' + esc(fmtExact(tot)) + '</span></div>' +
      '<div class="kv-row"><span class="kv-k">Cache hit</span><span class="kv-v num">' + esc(hitRate) + '</span></div>' +
      '<div class="kv-row"><span class="kv-k">cached</span><span class="kv-v num">' + esc(fmtExact(su.cacheReadTokens)) + '</span></div>' +
      '<div class="kv-row"><span class="kv-k">in</span><span class="kv-v num">' + esc(fmtExact(su.inputTokens)) + '</span></div>' +
      '<div class="kv-row"><span class="kv-k">out</span><span class="kv-v num">' + esc(fmtExact(su.outputTokens)) + '</span></div>' +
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
      toast('Copied');
    } catch {
      toast('Copy failed', true);
    }
  });

  // ── Render All ─────────────────────────────────────────
  const renderAll = () => {
    const data = state.data;
    if (!data) return;
    const d = data.daemon || {};
    document.getElementById('meta-uptime').textContent = 'Up ' + fmtDuration(d.uptimeMs);
    document.getElementById('meta-proc').textContent = 'PID ' + (d.pid || '—');
    document.getElementById('meta-port').textContent = ':' + (d.port || '—');
    document.getElementById('meta-clients').textContent = (d.activeClients || 0) + ' clients';
    document.getElementById('meta-workspaces').textContent = (d.workspaceCount || 0) + ' workspaces';

    const paused = Boolean(d.globalKeepalivePaused);
    const pauseBtn = document.getElementById('btn-global-pause');
    pauseBtn.classList.toggle('paused', paused);
    document.getElementById('btn-global-pause-text').textContent = paused ? 'Keepalive: Paused' : 'Keepalive: On';
    document.getElementById('paused-banner').classList.toggle('show', paused);

    syncConfigInputs(data.keepaliveConfig);
    renderUsage();
    renderQuotas(data.quotas);
    updateTabTitle();

    const sessions = Array.isArray(data.sessions) ? data.sessions : [];
    document.getElementById('stat-sessions').textContent = String(sessions.length);

    renderSessions();
    renderArchived();
    if (state.selectedKey) renderDrawer();

    document.getElementById('last-updated').textContent = 'Updated ' + fmtTime(state.fetchedAt);
    const topUpdated = document.getElementById('topbar-updated');
    if (topUpdated) {
      topUpdated.textContent = 'Updated ' + fmtAgo(state.fetchedAt);
      topUpdated.classList.remove('stale');
    }
    const badge = document.getElementById('daemon-badge');
    if (badge) badge.classList.remove('stale');
  };

  // ── Data Fetch & Mutations ─────────────────────────────
  const load = async () => {
    if (state.inFlight) {
      state.pendingReload = true;
      return;
    }
    state.inFlight = true;
    const requestedRange = state.range;
    try {
      const res = await fetch('/api/dashboard?range=' + encodeURIComponent(requestedRange), { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const nextData = await res.json();
      if (requestedRange !== state.range) {
        state.pendingReload = true;
        return;
      }
      state.data = nextData;
      state.fetchedAt = Date.now();
      showError('');
      renderAll();
    } catch (err) {
      showError('Can\u2019t reach daemon. Retrying\u2026 (' + (err && err.message ? err.message : String(err)) + ')');
    } finally {
      state.inFlight = false;
      if (state.pendingReload) {
        state.pendingReload = false;
        void load();
      }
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
      toast(nextPaused ? 'Keepalive paused' : 'Keepalive resumed');
      await load(false);
    } catch (err) {
      toast('Failed to toggle keepalive: ' + (err && err.message ? err.message : String(err)), true);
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
      toast(enabled ? 'Turned all on' : 'Turned all off');
      await load(false);
    } catch (err) {
      toast('Bulk update failed: ' + (err && err.message ? err.message : String(err)), true);
    }
  };

  const menuBtn = document.getElementById('btn-sessions-menu');
  const menuEl = document.getElementById('sessions-menu');
  const setMenuOpen = (open, returnFocus = false) => {
    menuEl.classList.toggle('open', open);
    menuBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (!open && returnFocus) menuBtn.focus();
  };
  menuBtn.addEventListener('click', (ev) => {
    ev.stopPropagation();
    setMenuOpen(!menuEl.classList.contains('open'));
  });
  document.addEventListener('click', (ev) => {
    if (menuEl.classList.contains('open') && !menuEl.contains(ev.target) && ev.target !== menuBtn) {
      setMenuOpen(false);
    }
  });
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && menuEl.classList.contains('open')) {
      setMenuOpen(false, true);
    }
  });

  document.getElementById('btn-bulk-on').addEventListener('click', () => { setMenuOpen(false, true); void bulkToggle(true); });
  document.getElementById('btn-bulk-off').addEventListener('click', () => { setMenuOpen(false, true); void bulkToggle(false); });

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
      toast('Quota updated');
    } catch (err) {
      toast('Failed to refresh quota: ' + (err && err.message ? err.message : String(err)), true);
    } finally {
      btn.disabled = false;
      btn.classList.remove('spinning');
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void load();
  });

  // Search input
  document.getElementById('search-input').addEventListener('input', (ev) => {
    state.search = ev.target.value || '';
    renderSessions();
  });

  // Session row click & switch toggle
  document.addEventListener('click', (ev) => {
    const link = ev.target.closest('.open-vscode-link');
    if (!link) return;
    ev.preventDefault();
    const wsKey = link.dataset.ws || '';
    const agentId = link.dataset.agent || '';
    const sid = link.dataset.sid || '';
    const fallbackHref = link.getAttribute('href') || '';
    const focusFolderUrl = wsKey
      ? 'vscode://file' + (wsKey.startsWith('/') ? '' : '/') + encodeURI(wsKey)
      : fallbackHref;
    fetch('/api/dashboard/focus', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ workspaceKey: wsKey, agentId, sessionId: sid }),
    })
      .then((res) => (res.ok ? res.json() : { delivered: 0 }))
      .then((data) => {
        if (data && data.delivered > 0) {
          window.location.href = focusFolderUrl;
        } else if (fallbackHref) {
          window.location.href = fallbackHref;
        }
      })
      .catch(() => {
        if (fallbackHref) window.location.href = fallbackHref;
      });
  });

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
        toast(nextEnabled ? 'Keepalive enabled' : 'Keepalive paused');
        await load(false);
      } catch (err) {
        sw.setAttribute('aria-checked', nextEnabled ? 'false' : 'true');
        sw.disabled = false;
        toast('Failed to update keepalive: ' + (err && err.message ? err.message : String(err)), true);
      }
      return;
    }

    if (ev.target.closest('.open-vscode-link')) {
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
    document.getElementById('meta-uptime').textContent = 'Up ' + fmtDuration(baseUptime + elapsed);

    const updatedEl = document.getElementById('topbar-updated');
    if (updatedEl) {
      const stale = elapsed > 15000;
      updatedEl.textContent = 'Updated ' + fmtAgo(state.fetchedAt);
      updatedEl.classList.toggle('stale', stale);
      const badge = document.getElementById('daemon-badge');
      if (badge && !badge.classList.contains('offline')) {
        badge.classList.toggle('stale', stale);
      }
    }

    document.querySelectorAll('[data-elapsed-since]').forEach((el) => {
      const ts = Number(el.dataset.elapsedSince || 0);
      if (ts > 0) el.textContent = fmtSessionDuration(ts);
    });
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
        el.textContent = el.id === 'quota-checked' ? 'Checked ' + fmtAgo(ts) : fmtAgo(ts);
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

export function renderDashboardHtml(): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Dune Daemon Dashboard</title>
<style>
  :root {
    --bg: #f6f7f9;
    --card: #ffffff;
    --border: #e2e6ec;
    --text: #18202c;
    --muted: #5f6c7b;
    --accent: #2563eb;
    --ok: #15803d;
    --warn: #b45309;
    --err: #b91c1c;
    --ok-bg: #dcfce7;
    --warn-bg: #fef3c7;
    --err-bg: #fee2e2;
    --muted-bg: #eef1f5;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #0f1115;
      --card: #161920;
      --border: #282d38;
      --text: #e6eaf0;
      --muted: #9aa4b2;
      --accent: #60a5fa;
      --ok: #4ade80;
      --warn: #fbbf24;
      --err: #f87171;
      --ok-bg: rgba(74, 222, 128, 0.14);
      --warn-bg: rgba(251, 191, 36, 0.14);
      --err-bg: rgba(248, 113, 113, 0.14);
      --muted-bg: rgba(154, 164, 178, 0.14);
    }
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 20px;
    font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    background: var(--bg);
    color: var(--text);
    font-size: 14px;
    line-height: 1.45;
  }
  .container { max-width: 1120px; margin: 0 auto; }
  header {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    margin-bottom: 16px;
  }
  h1 { margin: 0; font-size: 18px; font-weight: 600; }
  .meta { color: var(--muted); font-size: 12px; margin-top: 2px; }
  .actions { display: flex; align-items: center; gap: 10px; }
  button {
    appearance: none;
    border: 1px solid var(--border);
    background: var(--card);
    color: var(--text);
    border-radius: 6px;
    padding: 6px 12px;
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
  }
  button:hover { border-color: var(--accent); color: var(--accent); }
  button:disabled { opacity: 0.5; cursor: not-allowed; }
  button.btn-off { color: var(--err); }
  button.btn-on { color: var(--ok); }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
    gap: 12px;
    margin-bottom: 16px;
  }
  .card {
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 14px;
  }
  .card .label { color: var(--muted); font-size: 12px; margin-bottom: 4px; }
  .card .value { font-size: 22px; font-weight: 600; font-variant-numeric: tabular-nums; }
  .card .sub { color: var(--muted); font-size: 11px; margin-top: 2px; font-variant-numeric: tabular-nums; }
  .section {
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: 8px;
    margin-bottom: 16px;
    overflow: hidden;
  }
  .section-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 10px 14px;
    border-bottom: 1px solid var(--border);
    font-size: 13px;
    font-weight: 600;
  }
  .table-wrap { overflow-x: auto; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td {
    text-align: left;
    padding: 9px 14px;
    border-bottom: 1px solid var(--border);
    vertical-align: middle;
  }
  th { color: var(--muted); font-weight: 500; font-size: 12px; white-space: nowrap; }
  tr:last-child td { border-bottom: none; }
  .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; }
  .badge {
    display: inline-block;
    padding: 2px 7px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 500;
    background: var(--muted-bg);
    color: var(--muted);
    white-space: nowrap;
  }
  .badge.ok { background: var(--ok-bg); color: var(--ok); }
  .badge.warn { background: var(--warn-bg); color: var(--warn); }
  .badge.err { background: var(--err-bg); color: var(--err); }
  .quotas {
    display: flex;
    flex-wrap: wrap;
    gap: 12px;
    padding: 12px 14px;
  }
  .quota-group { min-width: 220px; }
  .quota-name { font-size: 12px; font-weight: 600; margin-bottom: 4px; }
  .quota-row { font-size: 12px; color: var(--muted); font-variant-numeric: tabular-nums; }
  .empty { padding: 20px 14px; color: var(--muted); text-align: center; font-size: 13px; }
  .error-banner {
    display: none;
    margin-bottom: 12px;
    padding: 8px 12px;
    border-radius: 6px;
    background: var(--err-bg);
    color: var(--err);
    font-size: 12px;
  }
</style>
</head>
<body>
<div class="container">
  <header>
    <div>
      <h1>Dune Daemon Dashboard</h1>
      <div class="meta" id="daemon-meta">Loading…</div>
    </div>
    <div class="actions">
      <span class="meta" id="last-updated">—</span>
      <button id="btn-refresh" type="button">Refresh</button>
    </div>
  </header>

  <div class="error-banner" id="error-banner"></div>

  <div class="grid">
    <div class="card">
      <div class="label">Active Sessions</div>
      <div class="value" id="stat-sessions">0</div>
      <div class="sub" id="stat-keepalive">0 keepalive enabled</div>
    </div>
    <div class="card">
      <div class="label">Today Input Tokens</div>
      <div class="value" id="stat-in">0</div>
      <div class="sub" id="stat-date">—</div>
    </div>
    <div class="card">
      <div class="label">Today Output Tokens</div>
      <div class="value" id="stat-out">0</div>
      <div class="sub">cumulative</div>
    </div>
    <div class="card">
      <div class="label">Today Cache Read</div>
      <div class="value" id="stat-cache">0</div>
      <div class="sub" id="stat-hit">hit rate —</div>
    </div>
  </div>

  <div class="section">
    <div class="section-head"><span>Quota Windows</span></div>
    <div class="quotas" id="quotas-body">
      <div class="empty">No cached quota snapshot yet.</div>
    </div>
  </div>

  <div class="section">
    <div class="section-head">
      <span>Active Sessions</span>
      <span class="meta">Auto-refresh every 5s</span>
    </div>
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Workspace</th>
            <th>Agent</th>
            <th>Session</th>
            <th>State</th>
            <th>Keepalive</th>
            <th>Next / Last Ping</th>
            <th>Today (in / out / cache)</th>
            <th>Action</th>
          </tr>
        </thead>
        <tbody id="sessions-body">
          <tr><td colspan="8" class="empty">Loading…</td></tr>
        </tbody>
      </table>
    </div>
  </div>
</div>

<script>
(() => {
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));

  const fmtNum = (n) => {
    const num = Number(n || 0);
    if (num >= 1_000_000) return (num / 1_000_000).toFixed(2) + 'M';
    if (num >= 1_000) return (num / 1_000).toFixed(1) + 'k';
    return String(num);
  };

  const fmtUptime = (ms) => {
    const s = Math.max(0, Math.floor((ms || 0) / 1000));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    if (h > 0) return h + 'h ' + m + 'm';
    if (m > 0) return m + 'm ' + sec + 's';
    return sec + 's';
  };

  const fmtTime = (ts) => {
    if (!ts) return '—';
    const d = new Date(ts);
    return d.toLocaleTimeString([], { hour12: false });
  };

  const fmtCountdown = (ts) => {
    if (!ts) return '—';
    const diff = Math.round((ts - Date.now()) / 1000);
    if (diff <= 0) return 'due';
    if (diff >= 60) return Math.floor(diff / 60) + 'm ' + (diff % 60) + 's';
    return diff + 's';
  };

  const basename = (p) => {
    if (!p) return '—';
    const parts = String(p).replace(/\\\\/g, '/').split('/').filter(Boolean);
    return parts[parts.length - 1] || p;
  };

  const showError = (msg) => {
    const el = document.getElementById('error-banner');
    if (!msg) {
      el.style.display = 'none';
      el.textContent = '';
    } else {
      el.style.display = 'block';
      el.textContent = msg;
    }
  };

  const render = (data) => {
    const d = data.daemon || {};
    document.getElementById('daemon-meta').textContent =
      'v' + (d.version || '?') + ' · pid ' + (d.pid || '?') + ' · port ' + (d.port || '?') +
      ' · up ' + fmtUptime(d.uptimeMs) + ' · ' + (d.activeClients || 0) + ' client(s)';

    const u = data.todayUsage || { date: '—', inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 };
    const totalPrompt = (u.inputTokens || 0) + (u.cacheReadTokens || 0);
    const hitRate = totalPrompt > 0 ? Math.round((u.cacheReadTokens / totalPrompt) * 100) + '%' : '—';
    const sessions = Array.isArray(data.sessions) ? data.sessions : [];
    const enabledCount = sessions.filter((s) => s.keepaliveEnabled).length;

    document.getElementById('stat-sessions').textContent = String(sessions.length);
    document.getElementById('stat-keepalive').textContent = enabledCount + ' keepalive enabled';
    document.getElementById('stat-in').textContent = fmtNum(u.inputTokens);
    document.getElementById('stat-out').textContent = fmtNum(u.outputTokens);
    document.getElementById('stat-cache').textContent = fmtNum(u.cacheReadTokens);
    document.getElementById('stat-date').textContent = u.date || '—';
    document.getElementById('stat-hit').textContent = 'hit rate ' + hitRate;

    const quotasEl = document.getElementById('quotas-body');
    const quotaEntries = Object.entries(data.quotas || {}).filter(([, q]) => q && Array.isArray(q.windows) && q.windows.length > 0);
    if (quotaEntries.length === 0) {
      quotasEl.innerHTML = '<div class="empty">No cached quota snapshot yet.</div>';
    } else {
      quotasEl.innerHTML = quotaEntries.map(([key, q]) => {
        const title = q.groupName || key;
        const rows = q.windows.map((w) => {
          const reset = w.resetsAt ? ' · resets ' + fmtTime(Date.parse(w.resetsAt)) : '';
          return '<div class="quota-row">' + esc(w.label) + ': <strong>' + esc(w.usedPercent) + '%</strong> used' + esc(reset) + '</div>';
        }).join('');
        return '<div class="quota-group"><div class="quota-name">' + esc(title) + '</div>' + rows + '</div>';
      }).join('');
    }

    const tbody = document.getElementById('sessions-body');
    if (sessions.length === 0) {
      tbody.innerHTML = '<tr><td colspan="8" class="empty">No active sessions right now.</td></tr>';
    } else {
      tbody.innerHTML = sessions.map((s) => {
        let stateBadge = '<span class="badge">idle</span>';
        if (s.lastError) {
          stateBadge = '<span class="badge err" title="' + esc(s.lastError) + '">error</span>';
        } else if (s.sending) {
          stateBadge = '<span class="badge ok">pinging</span>';
        } else if (s.capped) {
          stateBadge = '<span class="badge warn">capped</span>';
        } else if (!s.keepaliveEnabled || s.paused) {
          stateBadge = '<span class="badge">paused</span>';
        } else if (s.hasActivity) {
          stateBadge = '<span class="badge ok">active</span>';
        }

        const ka = s.maxCount > 0 ? (s.count + ' / ' + s.maxCount) : '—';
        const pingInfo = s.nextPingAt
          ? 'next ' + fmtCountdown(s.nextPingAt)
          : (s.lastPingAt ? 'last ' + fmtTime(s.lastPingAt) : '—');
        const su = s.todayUsage || { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 };
        const usageStr = fmtNum(su.inputTokens) + ' / ' + fmtNum(su.outputTokens) + ' / ' + fmtNum(su.cacheReadTokens);
        const btnLabel = s.keepaliveEnabled ? 'Disable' : 'Enable';
        const btnClass = s.keepaliveEnabled ? 'btn-off' : 'btn-on';
        const shortId = String(s.sessionId || '').slice(0, 8);

        return '<tr>' +
          '<td title="' + esc(s.workspaceKey) + '">' + esc(basename(s.workspaceKey)) + '</td>' +
          '<td><span class="badge">' + esc(s.agentId) + '</span></td>' +
          '<td><div>' + esc(s.title || 'Thread') + '</div><div class="mono meta">' + esc(shortId) + '</div></td>' +
          '<td>' + stateBadge + '</td>' +
          '<td class="mono">' + esc(ka) + '</td>' +
          '<td class="mono">' + esc(pingInfo) + '</td>' +
          '<td class="mono">' + esc(usageStr) + '</td>' +
          '<td><button type="button" class="' + btnClass + '" data-ws="' + esc(s.workspaceKey) +
            '" data-agent="' + esc(s.agentId) +
            '" data-sid="' + esc(s.sessionId) +
            '" data-next="' + (s.keepaliveEnabled ? '0' : '1') + '">' + btnLabel + '</button></td>' +
          '</tr>';
      }).join('');
    }

    document.getElementById('last-updated').textContent = 'Updated ' + fmtTime(Date.now());
  };

  let inFlight = false;
  const load = async () => {
    if (inFlight) return;
    inFlight = true;
    try {
      const res = await fetch('/api/dashboard', { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      showError('');
      render(data);
    } catch (err) {
      showError('Failed to refresh dashboard: ' + (err && err.message ? err.message : String(err)));
    } finally {
      inFlight = false;
    }
  };

  document.getElementById('btn-refresh').addEventListener('click', () => { void load(); });
  document.getElementById('sessions-body').addEventListener('click', async (ev) => {
    const btn = ev.target.closest('button[data-sid]');
    if (!btn) return;
    btn.disabled = true;
    try {
      const res = await fetch('/api/keepalive/session', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          workspaceKey: btn.dataset.ws,
          agentId: btn.dataset.agent,
          sessionId: btn.dataset.sid,
          enabled: btn.dataset.next === '1',
        }),
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      await load();
    } catch (err) {
      showError('Failed to toggle keepalive: ' + (err && err.message ? err.message : String(err)));
      btn.disabled = false;
    }
  });

  void load();
  setInterval(() => { void load(); }, 5000);
})();
</script>
</body>
</html>`;
}

import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type {
  BotConversation,
  BotRoutine,
  BotRun,
  BotSchedule,
  BotSnapshot,
  BotHistoryMessage,
  BotContextPolicy,
} from '@vscode-chat/shared/daemonProtocol';
import type { AgentId, PersistedSession } from '@vscode-chat/shared/protocol';

/** next occurrence strictly after now. Daily schedules use the requested IANA zone, not server local time. */
export function nextBotOccurrence(schedule: BotSchedule, now: number): number | null {
  if (schedule.kind === 'once') {
    if (!Number.isSafeInteger(schedule.at)) throw new Error('Invalid time');
    return schedule.at > now ? schedule.at : null;
  }
  if (schedule.kind === 'interval') {
    if (
      !Number.isSafeInteger(schedule.everyMinutes) ||
      schedule.everyMinutes < 1 ||
      schedule.everyMinutes > 525600
    )
      throw new Error('Interval must be 1–525600 minutes');
    return now + schedule.everyMinutes * 60_000;
  }
  if (
    !Number.isInteger(schedule.hour) ||
    schedule.hour < 0 ||
    schedule.hour > 23 ||
    !Number.isInteger(schedule.minute) ||
    schedule.minute < 0 ||
    schedule.minute > 59
  )
    throw new Error('Invalid daily time');
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: schedule.timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const format = (at: number) =>
    formatter
      .formatToParts(at)
      .reduce<Record<string, string>>((acc, part) => ({ ...acc, [part.type]: part.value }), {});
  const target = schedule.hour * 60 + schedule.minute;
  const base = format(now);
  const day = (parts: Record<string, string>) => `${parts.year}-${parts.month}-${parts.day}`;
  const today = day(base);
  const currentMinute = Number(base.hour) * 60 + Number(base.minute);
  // Scan minutes: also handles skipped/repeated local times at DST. A skipped time runs at
  // the first valid minute after the gap; a repeated time runs only once per local date.
  const skipToday = currentMinute >= target;
  for (
    let at = Math.floor(now / 60_000) * 60_000 + 60_000;
    at < now + 3 * 86400_000;
    at += 60_000
  ) {
    const p = format(at);
    if (skipToday && day(p) === today) continue;
    if (Number(p.hour) * 60 + Number(p.minute) >= target) return at;
  }
  throw new Error('No next occurrence');
}

type Row = { data: string };
const parse = <T>(row: Row | undefined): T | undefined =>
  row ? (JSON.parse(row.data) as T) : undefined;

/** SQLite is the authority; JSON data retains typed payloads, indexed columns claim/dedupe work. */
export class PersonalBotStore {
  constructor(private readonly db: DatabaseSync) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS bot_conversations (id TEXT PRIMARY KEY, owner TEXT NOT NULL, active INTEGER NOT NULL, data TEXT NOT NULL);
      CREATE UNIQUE INDEX IF NOT EXISTS bot_active_conversation ON bot_conversations(owner) WHERE active = 1;
      CREATE TABLE IF NOT EXISTS bot_segment_history (owner TEXT NOT NULL, agent_id TEXT NOT NULL, session_id TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(owner,agent_id,session_id));
      CREATE TABLE IF NOT EXISTS bot_settings (owner TEXT PRIMARY KEY,data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS bot_context (owner TEXT NOT NULL,agent_id TEXT NOT NULL,session_id TEXT NOT NULL,data TEXT NOT NULL,PRIMARY KEY(owner,agent_id,session_id));
      CREATE TABLE IF NOT EXISTS bot_history (owner TEXT NOT NULL,id TEXT NOT NULL,conversation_id TEXT NOT NULL,session_id TEXT NOT NULL,agent_id TEXT NOT NULL,scope TEXT NOT NULL,role TEXT NOT NULL,text TEXT NOT NULL,created_at INTEGER NOT NULL,ordinal INTEGER NOT NULL,PRIMARY KEY(owner,id));
      CREATE INDEX IF NOT EXISTS bot_history_session ON bot_history(owner,scope,agent_id,session_id,ordinal);
      CREATE TABLE IF NOT EXISTS bot_runs (id TEXT PRIMARY KEY, owner TEXT NOT NULL, request_id TEXT NOT NULL, status TEXT NOT NULL, created_at INTEGER NOT NULL, data TEXT NOT NULL, UNIQUE(owner, request_id));
      CREATE INDEX IF NOT EXISTS bot_runs_queue ON bot_runs(status, created_at);
      CREATE TABLE IF NOT EXISTS bot_routines (id TEXT PRIMARY KEY, owner TEXT NOT NULL, request_id TEXT NOT NULL, next_run_at INTEGER, data TEXT NOT NULL, UNIQUE(owner, request_id));
      CREATE INDEX IF NOT EXISTS bot_routines_due ON bot_routines(next_run_at);
    `);
    // A turn that was in-flight during shutdown may have performed side effects. Never auto-replay it.
    for (const row of db
      .prepare("SELECT data FROM bot_runs WHERE status = 'running'")
      .all() as unknown as Row[]) {
      const run = parse<BotRun>(row)!;
      this.saveRun({
        ...run,
        status: 'interrupted',
        finishedAt: Date.now(),
        error: 'Daemon stopped during execution. Review the session before resuming.',
      });
    }
  }
  conversation(owner: string): BotConversation {
    const existing = parse<BotConversation>(
      this.db
        .prepare('SELECT data FROM bot_conversations WHERE owner=? AND active=1')
        .get(owner) as Row | undefined
    );
    return existing ?? this.newConversation(owner);
  }
  conversations(owner: string): BotConversation[] {
    return (
      this.db
        .prepare('SELECT data FROM bot_conversations WHERE owner=?')
        .all(owner) as unknown as Row[]
    )
      .map((r) => parse<BotConversation>(r)!)
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }
  newConversation(owner: string): BotConversation {
    const c: BotConversation = {
      id: randomUUID(),
      title: 'New chat',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      segments: [],
    };
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('UPDATE bot_conversations SET active=0 WHERE owner=?').run(owner);
      this.db
        .prepare('INSERT INTO bot_conversations(id,owner,active,data) VALUES(?,?,1,?)')
        .run(c.id, owner, JSON.stringify(c));
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
    return c;
  }
  selectConversation(owner: string, id: string): BotConversation | undefined {
    const c = this.conversations(owner).find(
      (x) => x.id === id || x.segments.some((s) => s.sessionId === id)
    );
    if (!c) return;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('UPDATE bot_conversations SET active=0 WHERE owner=?').run(owner);
      this.db
        .prepare('UPDATE bot_conversations SET active=1 WHERE owner=? AND id=?')
        .run(owner, c.id);
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
    return c;
  }
  bind(owner: string, agentId: AgentId, sessionId: string, title?: string, startedAt?: number) {
    const c = this.conversation(owner);
    const exists = c.segments.some((s) => s.agentId === agentId && s.sessionId === sessionId);
    if (exists && (!title || c.title !== 'New chat')) return c;
    if (!exists) c.segments.push({ agentId, sessionId, startedAt: startedAt ?? Date.now() });
    if (startedAt) c.segments.sort((a, b) => (a.startedAt ?? 0) - (b.startedAt ?? 0));
    if (title && c.title === 'New chat') c.title = title.slice(0, 80);
    c.updatedAt = Date.now();
    this.db
      .prepare('UPDATE bot_conversations SET data=? WHERE owner=? AND id=?')
      .run(JSON.stringify(c), owner, c.id);
    return c;
  }
  contextDelta(
    owner: string,
    agentId: AgentId,
    sessionId: string,
    full: string
  ): { text: string; commit: () => void } {
    const previous = parse<Record<string, string>>(
      this.db
        .prepare('SELECT data FROM bot_context WHERE owner=? AND agent_id=? AND session_id=?')
        .get(owner, agentId, sessionId) as Row | undefined
    );
    const sections: Record<string, string> = {};
    // Only headers produced by the host delimit sections. Memory and conversation content is data.
    const pattern =
      /^(\[(?:User Profile \(USER\.md\)|Long-Term Memory \(MEMORY\.md\)|Recent Daily Notes|Pinned Personal Memories|Conversation History Summaries|Known Project Workspaces|Active Tasks|Pending Approval Inbox|Recent Project Session Milestones|Available Models for Project Dispatch|Structured Action Protocol|Prior executor conversation segments; reference only|Earlier conversation summary; search for exact details|Background run receipts; reference only|Bot CLI Tools)\])/gm;
    const matches = [...full.matchAll(pattern)];
    // Keep only the last occurrence of each host header so embedded data never splits or clobbers a real section.
    const lastIndexByHeader = new Map<string, number>();
    for (const match of matches) {
      if (match.index !== undefined) {
        lastIndexByHeader.set(match[1], match.index);
      }
    }
    let previousKey = 'Identity',
      offset = 0;
    for (const match of matches) {
      if (match.index === undefined || lastIndexByHeader.get(match[1]) !== match.index) continue;
      sections[previousKey] = full.slice(offset, match.index).trim();
      previousKey = match[1];
      offset = match.index;
    }
    sections[previousKey] = full.slice(offset).trim();
    const changed = previous
      ? Object.entries(sections)
          .filter(([k, v]) => previous[k] !== v)
          .map(([, v]) => v)
      : [];
    const removed = previous
      ? Object.keys(previous)
          .filter((k) => !(k in sections))
          .map((k) => `${k} is now empty.`)
      : [];
    const text = previous
      ? [...changed, ...removed].length
        ? '[Bot context changes; replace earlier values]\n' + [...changed, ...removed].join('\n\n')
        : ''
      : full;
    return {
      text,
      commit: () =>
        this.db
          .prepare(
            'INSERT OR REPLACE INTO bot_context(owner,agent_id,session_id,data) VALUES(?,?,?,?)'
          )
          .run(owner, agentId, sessionId, JSON.stringify(sections)),
    };
  }
  saveSegment(owner: string, agentId: AgentId, session: PersistedSession): void {
    const conversation = this.conversations(owner).find((c) =>
      c.segments.some((s) => s.agentId === agentId && s.sessionId === session.id)
    );
    this.storeHistory(owner, conversation?.id ?? this.conversation(owner).id, agentId, session);
  }
  storeHistory(
    owner: string,
    conversationId: string,
    agentId: AgentId,
    session: PersistedSession,
    scope = 'home'
  ): void {
    const existing = this.segment(owner, agentId, session.id, scope);
    if (
      existing &&
      existing.updatedAt === session.updatedAt &&
      JSON.stringify(existing.turns) === JSON.stringify(session.turns)
    )
      return;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db
        .prepare(
          'INSERT OR REPLACE INTO bot_segment_history(owner,agent_id,session_id,data) VALUES(?,?,?,?)'
        )
        .run(owner, agentId, `${scope}:${session.id}`, JSON.stringify(session));
      const insert = this.db.prepare(
        'INSERT OR REPLACE INTO bot_history(owner,id,conversation_id,session_id,agent_id,scope,role,text,created_at,ordinal) VALUES(?,?,?,?,?,?,?,?,?,?)'
      );
      // Ordinal locators stay stable even when a backend reconstructs IDs while restoring a session.
      for (const [index, t] of session.turns.entries())
        if (t.text.trim() && !t.isStreaming)
          insert.run(
            owner,
            `${scope}:${agentId}:${session.id}:${index}`,
            conversationId,
            session.id,
            agentId,
            scope,
            t.role,
            t.text,
            t.createdAt,
            index
          );
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
  private historyRows(rows: unknown[]): BotHistoryMessage[] {
    return (
      rows as Array<{
        id: string;
        conversation_id: string;
        session_id: string;
        agent_id: AgentId;
        role: 'user' | 'assistant';
        text: string;
        created_at: number;
      }>
    ).map((r) => ({
      id: r.id,
      conversationId: r.conversation_id,
      sessionId: r.session_id,
      agentId: r.agent_id,
      role: r.role,
      text: r.text,
      createdAt: r.created_at,
    }));
  }
  search(owner: string, query: string, limit = 20): BotHistoryMessage[] {
    const q = query.trim().toLowerCase();
    if (!q || q.length > 500) throw new Error('Search query must have 1–500 characters');
    const n = Math.max(1, Math.min(50, Math.floor(limit) || 20));
    const terms = q.split(/\s+/).filter(Boolean).slice(0, 10);
    const condition = terms.map(() => 'instr(lower(text),?)>0').join(' AND ');
    return this.historyRows(
      this.db
        .prepare(
          `SELECT * FROM bot_history WHERE owner=? AND (${condition}) ORDER BY created_at DESC LIMIT ?`
        )
        .all(owner, ...terms, n)
    ).map((m) => {
      const index = m.text.toLowerCase().indexOf(terms[0]);
      return {
        ...m,
        text: m.text.slice(Math.max(0, index - 300), Math.max(0, index - 300) + 1600),
      };
    });
  }
  history(owner: string, messageId: string, radius = 4): BotHistoryMessage[] {
    const n = Math.max(0, Math.min(10, Math.floor(radius) || 0));
    const locator = this.db
      .prepare('SELECT agent_id,session_id,scope,ordinal FROM bot_history WHERE owner=? AND id=?')
      .get(owner, messageId) as
      | { agent_id: AgentId; session_id: string; scope: string; ordinal: number }
      | undefined;
    if (!locator) throw new Error('Message not found');
    return this.historyRows(
      this.db
        .prepare(
          'SELECT * FROM bot_history WHERE owner=? AND scope=? AND agent_id=? AND session_id=? AND ordinal BETWEEN ? AND ? ORDER BY ordinal'
        )
        .all(
          owner,
          locator.scope,
          locator.agent_id,
          locator.session_id,
          locator.ordinal - n,
          locator.ordinal + n
        )
    );
  }
  segment(
    owner: string,
    agentId: AgentId,
    sessionId: string,
    scope = 'home'
  ): PersistedSession | undefined {
    return parse<PersistedSession>(
      this.db
        .prepare(
          'SELECT data FROM bot_segment_history WHERE owner=? AND agent_id=? AND session_id=?'
        )
        .get(owner, agentId, `${scope}:${sessionId}`) as Row | undefined
    );
  }
  runs(owner: string): BotRun[] {
    return (
      this.db
        .prepare('SELECT data FROM bot_runs WHERE owner=? ORDER BY created_at DESC')
        .all(owner) as unknown as Row[]
    ).map((r) => parse<BotRun>(r)!);
  }
  run(id: string): BotRun | undefined {
    return parse<BotRun>(
      this.db.prepare('SELECT data FROM bot_runs WHERE id=?').get(id) as Row | undefined
    );
  }
  enqueue(owner: string, run: BotRun): BotRun {
    this.db
      .prepare(
        'INSERT OR IGNORE INTO bot_runs(id,owner,request_id,status,created_at,data) VALUES(?,?,?,?,?,?)'
      )
      .run(run.id, owner, run.requestId, run.status, run.createdAt, JSON.stringify(run));
    return parse<BotRun>(
      this.db
        .prepare('SELECT data FROM bot_runs WHERE owner=? AND request_id=?')
        .get(owner, run.requestId) as Row
    )!;
  }
  saveRun(run: BotRun): void {
    const prior = this.run(run.id);
    const terminal = ['done', 'failed', 'cancelled', 'interrupted', 'waiting_approval'].includes(
      run.status
    );
    if (terminal && prior?.status !== run.status && run.finishedAt) {
      run = {
        ...run,
        receipts: [
          ...(prior?.receipts ?? []),
          { at: run.finishedAt, status: run.status, result: run.result, error: run.error },
        ],
      };
    }
    this.db
      .prepare('UPDATE bot_runs SET status=?,data=? WHERE id=?')
      .run(run.status, JSON.stringify(run), run.id);
  }
  currentRuns(): Array<{ owner: string; run: BotRun }> {
    return (
      this.db
        .prepare("SELECT owner,data FROM bot_runs WHERE status IN ('running','waiting_approval')")
        .all() as unknown as Array<Row & { owner: string }>
    ).map((row) => ({ owner: row.owner, run: parse<BotRun>(row)! }));
  }
  ownerOfRun(id: string): string | undefined {
    return (
      this.db.prepare('SELECT owner FROM bot_runs WHERE id=?').get(id) as
        | { owner: string }
        | undefined
    )?.owner;
  }
  routines(owner: string): BotRoutine[] {
    return (
      this.db.prepare('SELECT data FROM bot_routines WHERE owner=?').all(owner) as unknown as Row[]
    ).map((r) => parse<BotRoutine>(r)!);
  }
  createRoutine(owner: string, requestId: string, routine: BotRoutine): BotRoutine {
    this.db
      .prepare(
        'INSERT OR IGNORE INTO bot_routines(id,owner,request_id,next_run_at,data) VALUES(?,?,?,?,?)'
      )
      .run(routine.id, owner, requestId, routine.nextRunAt, JSON.stringify(routine));
    return parse<BotRoutine>(
      this.db
        .prepare('SELECT data FROM bot_routines WHERE owner=? AND request_id=?')
        .get(owner, requestId) as Row
    )!;
  }
  saveRoutine(r: BotRoutine) {
    this.db
      .prepare('UPDATE bot_routines SET next_run_at=?,data=? WHERE id=?')
      .run(r.enabled ? r.nextRunAt : null, JSON.stringify(r), r.id);
  }
  deleteRoutine(owner: string, id: string) {
    this.db.prepare('DELETE FROM bot_routines WHERE owner=? AND id=?').run(owner, id);
  }
  claimDue(
    now: number,
    makeRun: (owner: string, r: BotRoutine, requestId: string) => BotRun
  ): number {
    const due = this.db
      .prepare(
        'SELECT owner,data FROM bot_routines WHERE next_run_at<=? ORDER BY next_run_at LIMIT 50'
      )
      .all(now) as unknown as Array<Row & { owner: string }>;
    for (const row of due) {
      const routine = parse<BotRoutine>(row)!;
      if (!routine.enabled || routine.nextRunAt === null) continue;
      this.db.exec('BEGIN IMMEDIATE');
      try {
        this.enqueue(
          row.owner,
          makeRun(row.owner, routine, `routine:${routine.id}:${routine.nextRunAt}`)
        );
        const next = nextBotOccurrence(routine.schedule, now);
        this.saveRoutine({ ...routine, lastRunAt: now, nextRunAt: next, enabled: next !== null });
        this.db.exec('COMMIT');
      } catch (e) {
        this.db.exec('ROLLBACK');
        throw e;
      }
    }
    return due.length;
  }
  queued(): Array<{ owner: string; run: BotRun }> {
    return (
      this.db
        .prepare(
          "SELECT owner,data FROM bot_runs WHERE status='queued' ORDER BY created_at LIMIT 50"
        )
        .all() as unknown as Array<Row & { owner: string }>
    ).map((row) => ({ owner: row.owner, run: parse<BotRun>(row)! }));
  }
  policy(owner: string): BotContextPolicy {
    return (
      parse<BotContextPolicy>(
        this.db.prepare('SELECT data FROM bot_settings WHERE owner=?').get(owner) as Row | undefined
      ) ?? { maxTokens: 64_000, agyIdleMinutes: 5, idleMinTokens: 16_000 }
    );
  }
  setPolicy(owner: string, policy: BotContextPolicy): void {
    if (
      !Number.isSafeInteger(policy.maxTokens) ||
      policy.maxTokens < 8000 ||
      policy.maxTokens > 512000 ||
      !Number.isSafeInteger(policy.agyIdleMinutes) ||
      policy.agyIdleMinutes < 0 ||
      policy.agyIdleMinutes > 1440 ||
      !Number.isSafeInteger(policy.idleMinTokens) ||
      policy.idleMinTokens < 1000 ||
      policy.idleMinTokens > policy.maxTokens
    )
      throw new Error('Invalid context budget');
    this.db
      .prepare('INSERT OR REPLACE INTO bot_settings(owner,data) VALUES(?,?)')
      .run(owner, JSON.stringify(policy));
  }
  snapshot(owner: string): BotSnapshot {
    return {
      conversation: this.conversation(owner),
      conversations: this.conversations(owner),
      runs: this.runs(owner),
      routines: this.routines(owner),
      contextPolicy: this.policy(owner),
    };
  }
}

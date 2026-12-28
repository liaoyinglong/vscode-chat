import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Context, Effect, Fiber, Layer, Schedule } from 'effect';
import { isAgentId, type AgentId, type CacheDropInfo, type PersistedTurnImage } from '@vscode-chat/shared/protocol';
import { getDaemonHomeDir } from './config.js';

export const DEFAULT_ATTACHMENT_MAX_AGE_MS = 60 * 24 * 60 * 60 * 1000; // 60 days
export const DEFAULT_ATTACHMENT_MAX_TOTAL_BYTES = 1024 * 1024 * 1024; // 1 GB
export const DEFAULT_GC_INTERVAL_MS = 6 * 60 * 60 * 1000; // 6 hours

export interface AttachmentInput {
  token: string;
  mimeType: string;
  data: string; // base64
  name?: string;
}

export interface GcSummary {
  expiredRefs: number;
  removedOrphans: number;
  evictedLru: number;
  removedDiskFiles: number;
  freedBytes: number;
}

export type DashboardUsageRange = 'day' | 'week' | 'month';

export interface ResolvedUsageRange {
  range: DashboardUsageRange;
  startDate: string;
  endDate: string;
  /** End date for sparkline series (full calendar week/month for week/month, today for day). */
  seriesStartDate: string;
  seriesEndDate: string;
  /** Date window used for delta comparison against the current period. */
  prevStartDate: string;
  prevEndDate: string;
  prevKind: 'avg' | 'total';
  prevLabel: string;
}

export interface DailyUsageTotals {
  date: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  costUsd: number | null;
  costSource: 'reported' | 'estimated' | null;
}

export interface UsageRangeTotals {
  startDate: string;
  endDate: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  costUsd: number | null;
  costSource: 'reported' | 'estimated' | null;
}

export interface DailySessionUsageRow extends DailyUsageTotals {
  workspaceKey: string;
  agentId: AgentId;
  sessionId: string;
  title: string | null;
  updatedAt: number;
}

export interface SessionRangeUsageRow extends UsageRangeTotals {
  workspaceKey: string;
  agentId: AgentId;
  sessionId: string;
  title: string | null;
  updatedAt: number;
}

export function formatLocalDateKey(now = Date.now()): string {
  const d = new Date(now);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function resolveUsageRange(range: DashboardUsageRange, now = new Date()): ResolvedUsageRange {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const todayKey = formatLocalDateKey(today.getTime());

  if (range === 'week') {
    // ISO calendar week: Monday = 0 .. Sunday = 6
    const offsetFromMonday = (today.getDay() + 6) % 7;
    const weekStart = new Date(today.getFullYear(), today.getMonth(), today.getDate() - offsetFromMonday);
    const weekEnd = new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() + 6);
    const prevWeekStart = new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() - 7);
    const prevWeekEnd = new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() - 1);
    return {
      range,
      startDate: formatLocalDateKey(weekStart.getTime()),
      endDate: todayKey,
      seriesStartDate: formatLocalDateKey(weekStart.getTime()),
      seriesEndDate: formatLocalDateKey(weekEnd.getTime()),
      prevStartDate: formatLocalDateKey(prevWeekStart.getTime()),
      prevEndDate: formatLocalDateKey(prevWeekEnd.getTime()),
      prevKind: 'total',
      prevLabel: 'vs last week',
    };
  }

  if (range === 'month') {
    const monthStart = new Date(today.getFullYear(), today.getMonth(), 1);
    const monthEnd = new Date(today.getFullYear(), today.getMonth() + 1, 0);
    const prevMonthStart = new Date(today.getFullYear(), today.getMonth() - 1, 1);
    const prevMonthEnd = new Date(today.getFullYear(), today.getMonth(), 0);
    return {
      range,
      startDate: formatLocalDateKey(monthStart.getTime()),
      endDate: todayKey,
      seriesStartDate: formatLocalDateKey(monthStart.getTime()),
      seriesEndDate: formatLocalDateKey(monthEnd.getTime()),
      prevStartDate: formatLocalDateKey(prevMonthStart.getTime()),
      prevEndDate: formatLocalDateKey(prevMonthEnd.getTime()),
      prevKind: 'total',
      prevLabel: 'vs last month',
    };
  }

  // Default: 'day' (14-day sparkline ending today, delta vs prior 7-day avg)
  const seriesStart = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 13);
  const prevStart = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 7);
  const prevEnd = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  return {
    range: 'day',
    startDate: todayKey,
    endDate: todayKey,
    seriesStartDate: formatLocalDateKey(seriesStart.getTime()),
    seriesEndDate: todayKey,
    prevStartDate: formatLocalDateKey(prevStart.getTime()),
    prevEndDate: formatLocalDateKey(prevEnd.getTime()),
    prevKind: 'avg',
    prevLabel: 'vs 7-day avg',
  };
}

export interface DuneSqliteStoreOptions {
  homeDir?: string;
  dbPath?: string;
  maxAgeMs?: number;
  maxTotalBytes?: number;
  gcIntervalMs?: number;
  log?: (msg: string) => void;
}

const MIME_TO_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
  'image/bmp': 'bmp',
};

function extForMimeType(mimeType: string): string {
  const normalized = mimeType.trim().toLowerCase();
  return MIME_TO_EXT[normalized] ?? 'bin';
}

export class DuneSqliteStore {
  public readonly dbPath: string;
  public readonly attachmentsDir: string;
  private readonly db: DatabaseSync;
  private readonly maxAgeMs: number;
  private readonly maxTotalBytes: number;
  private readonly log: (msg: string) => void;
  private gcFiber: Fiber.Fiber<void> | null = null;
  private closed = false;

  constructor(options: DuneSqliteStoreOptions = {}) {
    const baseDir = getDaemonHomeDir(options.homeDir);
    this.dbPath = options.dbPath ?? path.join(baseDir, 'dune.db');
    this.attachmentsDir = path.join(baseDir, 'attachments');
    this.maxAgeMs = options.maxAgeMs ?? DEFAULT_ATTACHMENT_MAX_AGE_MS;
    this.maxTotalBytes = options.maxTotalBytes ?? DEFAULT_ATTACHMENT_MAX_TOTAL_BYTES;
    this.log = options.log ?? (() => {});

    if (this.dbPath !== ':memory:') {
      fs.mkdirSync(this.attachmentsDir, { recursive: true });
    }
    this.db = new DatabaseSync(this.dbPath);
    this.initSchema();

    const intervalMs = options.gcIntervalMs ?? DEFAULT_GC_INTERVAL_MS;
    if (intervalMs > 0) {
      this.gcFiber = Effect.runFork(
        makePeriodicGcEffect(this, intervalMs, (msg) => Effect.sync(() => this.log(msg)))
      );
    }

    try {
      this.runGarbageCollection();
    } catch (err) {
      this.log(`sqlite initial gc failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private initSchema(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS attachments (
        id TEXT PRIMARY KEY,
        mime_type TEXT NOT NULL,
        file_name TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        last_used_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS turn_attachments (
        workspace_key TEXT NOT NULL,
        agent_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        turn_index INTEGER NOT NULL,
        token TEXT NOT NULL,
        attachment_id TEXT NOT NULL,
        name TEXT,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (workspace_key, agent_id, session_id, turn_index, token)
      );

      CREATE INDEX IF NOT EXISTS idx_turn_attachments_session
        ON turn_attachments (workspace_key, agent_id, session_id);

      CREATE INDEX IF NOT EXISTS idx_turn_attachments_attachment
        ON turn_attachments (attachment_id);

      CREATE TABLE IF NOT EXISTS turn_meta (
        workspace_key TEXT NOT NULL,
        agent_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        turn_index INTEGER NOT NULL,
        duration_ms INTEGER,
        cache_drop_json TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (workspace_key, agent_id, session_id, turn_index)
      );

      CREATE TABLE IF NOT EXISTS daily_usage (
        date TEXT NOT NULL,
        workspace_key TEXT NOT NULL,
        agent_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        title TEXT,
        input_tokens INTEGER NOT NULL DEFAULT 0,
        output_tokens INTEGER NOT NULL DEFAULT 0,
        cache_read_tokens INTEGER NOT NULL DEFAULT 0,
        cost_usd REAL,
        cost_estimated INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (date, workspace_key, agent_id, session_id)
      );

      CREATE INDEX IF NOT EXISTS idx_daily_usage_date
        ON daily_usage (date);

      CREATE TABLE IF NOT EXISTS session_keepalive_overrides (
        workspace_key TEXT NOT NULL,
        agent_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        enabled INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (workspace_key, agent_id, session_id)
      );

      CREATE TABLE IF NOT EXISTS personal_agents (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        persona TEXT NOT NULL,
        backend_agent_id TEXT NOT NULL,
        session_id TEXT,
        workspace_cwd TEXT NOT NULL,
        auto_approve_project_dispatch INTEGER NOT NULL DEFAULT 0,
        auto_approve_workspaces_json TEXT NOT NULL DEFAULT '[]',
        max_auto_turns_per_task INTEGER NOT NULL DEFAULT 5,
        dispatch_cooldown_seconds INTEGER NOT NULL DEFAULT 15,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS personal_tasks (
        id TEXT PRIMARY KEY,
        personal_agent_id TEXT NOT NULL DEFAULT 'main',
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL,
        priority TEXT NOT NULL DEFAULT 'medium',
        workspace_cwd TEXT,
        session_id TEXT,
        backend_agent_id TEXT,
        model_id TEXT,
        effort_id TEXT,
        source TEXT NOT NULL DEFAULT 'user',
        handoff_state TEXT NOT NULL DEFAULT 'agent',
        auto_turns_used INTEGER NOT NULL DEFAULT 0,
        last_milestone_summary TEXT,
        last_receipt_text TEXT,
        last_milestone_at INTEGER,
        last_dispatched_at INTEGER,
        due_at INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_personal_tasks_agent
        ON personal_tasks (personal_agent_id, status, updated_at);

      CREATE INDEX IF NOT EXISTS idx_personal_tasks_session
        ON personal_tasks (session_id, backend_agent_id);

      CREATE TABLE IF NOT EXISTS personal_agent_events (
        id TEXT PRIMARY KEY,
        personal_agent_id TEXT NOT NULL DEFAULT 'main',
        task_id TEXT,
        workspace_cwd TEXT,
        session_id TEXT,
        backend_agent_id TEXT,
        kind TEXT NOT NULL,
        summary TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_personal_agent_events_agent
        ON personal_agent_events (personal_agent_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS personal_conversation_summaries (
        id TEXT PRIMARY KEY,
        personal_agent_id TEXT NOT NULL DEFAULT 'main',
        session_id TEXT NOT NULL,
        start_turn_index INTEGER NOT NULL,
        end_turn_index INTEGER NOT NULL,
        summary TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_personal_conv_summaries_session
        ON personal_conversation_summaries (personal_agent_id, session_id, end_turn_index);

      CREATE TABLE IF NOT EXISTS personal_approvals (
        id TEXT PRIMARY KEY,
        personal_agent_id TEXT NOT NULL DEFAULT 'main',
        kind TEXT NOT NULL,
        title TEXT NOT NULL,
        summary TEXT NOT NULL DEFAULT '',
        payload_json TEXT NOT NULL DEFAULT '{}',
        status TEXT NOT NULL DEFAULT 'pending',
        decision_note TEXT,
        result_json TEXT,
        created_at INTEGER NOT NULL,
        decided_at INTEGER
      );

      CREATE INDEX IF NOT EXISTS idx_personal_approvals_agent
        ON personal_approvals (personal_agent_id, status, created_at);

      CREATE TABLE IF NOT EXISTS personal_memories (
        id TEXT PRIMARY KEY,
        personal_agent_id TEXT NOT NULL DEFAULT 'main',
        category TEXT NOT NULL DEFAULT 'preference',
        content TEXT NOT NULL,
        pinned INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_personal_memories_agent
        ON personal_memories (personal_agent_id, pinned, updated_at);
    `);
    this.ensureDailyUsageColumns();
    this.ensurePersonalAgentColumns();
  }

  private ensurePersonalAgentColumns(): void {
    const agentCols = this.db
      .prepare('PRAGMA table_info(personal_agents)')
      .all() as Array<{ name: string }>;
    const agentColNames = new Set(agentCols.map((c) => c.name));
    if (!agentColNames.has('auto_approve_workspaces_json')) {
      this.db.exec(
        "ALTER TABLE personal_agents ADD COLUMN auto_approve_workspaces_json TEXT NOT NULL DEFAULT '[]'"
      );
    }
    if (!agentColNames.has('max_auto_turns_per_task')) {
      this.db.exec(
        'ALTER TABLE personal_agents ADD COLUMN max_auto_turns_per_task INTEGER NOT NULL DEFAULT 5'
      );
    }
    if (!agentColNames.has('dispatch_cooldown_seconds')) {
      this.db.exec(
        'ALTER TABLE personal_agents ADD COLUMN dispatch_cooldown_seconds INTEGER NOT NULL DEFAULT 15'
      );
    }

    const taskCols = this.db
      .prepare('PRAGMA table_info(personal_tasks)')
      .all() as Array<{ name: string }>;
    const taskColNames = new Set(taskCols.map((c) => c.name));
    if (!taskColNames.has('handoff_state')) {
      this.db.exec(
        "ALTER TABLE personal_tasks ADD COLUMN handoff_state TEXT NOT NULL DEFAULT 'agent'"
      );
    }
    if (!taskColNames.has('auto_turns_used')) {
      this.db.exec(
        'ALTER TABLE personal_tasks ADD COLUMN auto_turns_used INTEGER NOT NULL DEFAULT 0'
      );
    }
    if (!taskColNames.has('last_milestone_summary')) {
      this.db.exec('ALTER TABLE personal_tasks ADD COLUMN last_milestone_summary TEXT');
    }
    if (!taskColNames.has('last_milestone_at')) {
      this.db.exec('ALTER TABLE personal_tasks ADD COLUMN last_milestone_at INTEGER');
    }
    if (!taskColNames.has('last_dispatched_at')) {
      this.db.exec('ALTER TABLE personal_tasks ADD COLUMN last_dispatched_at INTEGER');
    }
    if (!taskColNames.has('model_id')) {
      this.db.exec('ALTER TABLE personal_tasks ADD COLUMN model_id TEXT');
    }
    if (!taskColNames.has('effort_id')) {
      this.db.exec('ALTER TABLE personal_tasks ADD COLUMN effort_id TEXT');
    }
    if (!taskColNames.has('last_receipt_text')) {
      this.db.exec('ALTER TABLE personal_tasks ADD COLUMN last_receipt_text TEXT');
    }
  }

  private ensureDailyUsageColumns(): void {
    const columns = this.db
      .prepare('PRAGMA table_info(daily_usage)')
      .all() as Array<{ name: string }>;
    if (!columns.some((col) => col.name === 'title')) {
      this.db.exec('ALTER TABLE daily_usage ADD COLUMN title TEXT');
    }
    if (!columns.some((col) => col.name === 'cost_usd')) {
      this.db.exec('ALTER TABLE daily_usage ADD COLUMN cost_usd REAL');
    }
    if (!columns.some((col) => col.name === 'cost_estimated')) {
      this.db.exec('ALTER TABLE daily_usage ADD COLUMN cost_estimated INTEGER NOT NULL DEFAULT 0');
    }
  }

  public saveTurnImages(params: {
    workspaceKey: string;
    agentId: AgentId;
    sessionId: string;
    turnIndex: number;
    images: AttachmentInput[];
  }): PersistedTurnImage[] {
    if (this.closed || params.images.length === 0 || params.turnIndex < 0) {
      return [];
    }

    const now = Date.now();
    const upsertAttachment = this.db.prepare(`
      INSERT INTO attachments (id, mime_type, file_name, size_bytes, created_at, last_used_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET last_used_at = excluded.last_used_at
    `);
    const upsertTurnAttachment = this.db.prepare(`
      INSERT INTO turn_attachments (
        workspace_key, agent_id, session_id, turn_index, token, attachment_id, name, created_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(workspace_key, agent_id, session_id, turn_index, token)
      DO UPDATE SET attachment_id = excluded.attachment_id, name = excluded.name
    `);

    const saved: PersistedTurnImage[] = [];
    for (const img of params.images) {
      const mimeType = img.mimeType?.trim() || 'image/png';
      const rawBase64 = img.data?.trim();
      if (!rawBase64) {
        continue;
      }
      const buffer = Buffer.from(rawBase64, 'base64');
      if (buffer.length === 0) {
        continue;
      }
      const id = crypto.createHash('sha256').update(buffer).digest('hex');
      const fileName = `${id}.${extForMimeType(mimeType)}`;
      const filePath = path.join(this.attachmentsDir, fileName);

      if (!fs.existsSync(filePath)) {
        const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
        fs.writeFileSync(tmpPath, buffer);
        fs.renameSync(tmpPath, filePath);
      }

      upsertAttachment.run(id, mimeType, fileName, buffer.length, now, now);
      upsertTurnAttachment.run(
        params.workspaceKey,
        params.agentId,
        params.sessionId,
        params.turnIndex,
        img.token,
        id,
        img.name ?? null,
        now
      );

      saved.push({
        token: img.token,
        mimeType,
        dataUrl: `data:${mimeType};base64,${rawBase64}`,
        ...(img.name ? { name: img.name } : {}),
      });
    }

    return saved;
  }

  public getSessionImages(
    workspaceKey: string,
    agentId: AgentId,
    sessionId: string
  ): Map<number, PersistedTurnImage[]> {
    const result = new Map<number, PersistedTurnImage[]>();
    if (this.closed) {
      return result;
    }

    const rows = this.db
      .prepare(
        `
        SELECT
          ta.turn_index AS turnIndex,
          ta.token AS token,
          ta.name AS name,
          a.id AS attachmentId,
          a.mime_type AS mimeType,
          a.file_name AS fileName
        FROM turn_attachments ta
        JOIN attachments a ON a.id = ta.attachment_id
        WHERE ta.workspace_key = ? AND ta.agent_id = ? AND ta.session_id = ?
        ORDER BY ta.turn_index ASC, ta.token ASC
        `
      )
      .all(workspaceKey, agentId, sessionId) as Array<{
      turnIndex: number;
      token: string;
      name: string | null;
      attachmentId: string;
      mimeType: string;
      fileName: string;
    }>;

    if (rows.length === 0) {
      return result;
    }

    const now = Date.now();
    const touchStmt = this.db.prepare('UPDATE attachments SET last_used_at = ? WHERE id = ?');
    const touched = new Set<string>();

    for (const row of rows) {
      const filePath = path.join(this.attachmentsDir, row.fileName);
      let buffer: Buffer;
      try {
        buffer = fs.readFileSync(filePath);
      } catch {
        continue;
      }

      if (!touched.has(row.attachmentId)) {
        touched.add(row.attachmentId);
        touchStmt.run(now, row.attachmentId);
      }

      const list = result.get(row.turnIndex) ?? [];
      list.push({
        token: row.token,
        mimeType: row.mimeType,
        dataUrl: `data:${row.mimeType};base64,${buffer.toString('base64')}`,
        ...(row.name ? { name: row.name } : {}),
      });
      result.set(row.turnIndex, list);
    }

    return result;
  }

  public saveTurnCacheDrop(params: {
    workspaceKey: string;
    agentId: AgentId;
    sessionId: string;
    turnIndex: number;
    cacheDrop: CacheDropInfo;
  }): void {
    if (this.closed || params.turnIndex < 0) {
      return;
    }
    const now = Date.now();
    this.db
      .prepare(
        `
        INSERT INTO turn_meta (
          workspace_key, agent_id, session_id, turn_index, cache_drop_json, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(workspace_key, agent_id, session_id, turn_index) DO UPDATE SET
          cache_drop_json = excluded.cache_drop_json,
          updated_at = excluded.updated_at
        `
      )
      .run(
        params.workspaceKey,
        params.agentId,
        params.sessionId,
        params.turnIndex,
        JSON.stringify(params.cacheDrop),
        now,
        now
      );
  }

  public getSessionCacheDrops(
    workspaceKey: string,
    agentId: AgentId,
    sessionId: string
  ): Map<number, CacheDropInfo> {
    const result = new Map<number, CacheDropInfo>();
    if (this.closed) {
      return result;
    }
    const rows = this.db
      .prepare(
        `
        SELECT turn_index AS turnIndex, cache_drop_json AS cacheDropJson
        FROM turn_meta
        WHERE workspace_key = ? AND agent_id = ? AND session_id = ? AND cache_drop_json IS NOT NULL
        ORDER BY turn_index ASC
        `
      )
      .all(workspaceKey, agentId, sessionId) as Array<{
      turnIndex: number;
      cacheDropJson: string | null;
    }>;

    for (const row of rows) {
      if (!row.cacheDropJson) {
        continue;
      }
      try {
        const parsed = JSON.parse(row.cacheDropJson) as CacheDropInfo;
        if (
          parsed &&
          typeof parsed.prevHitPercent === 'number' &&
          typeof parsed.hitPercent === 'number' &&
          typeof parsed.missedTokens === 'number' &&
          typeof parsed.promptTokens === 'number' &&
          (parsed.severity === 'warn' || parsed.severity === 'danger')
        ) {
          result.set(row.turnIndex, parsed);
        }
      } catch {
        // Ignore malformed JSON rows.
      }
    }
    return result;
  }

  public deleteSessionData(workspaceKey: string, agentId: AgentId, sessionId: string): void {
    if (this.closed) {
      return;
    }
    this.db
      .prepare(
        'DELETE FROM turn_attachments WHERE workspace_key = ? AND agent_id = ? AND session_id = ?'
      )
      .run(workspaceKey, agentId, sessionId);
    this.db
      .prepare('DELETE FROM turn_meta WHERE workspace_key = ? AND agent_id = ? AND session_id = ?')
      .run(workspaceKey, agentId, sessionId);
    this.db
      .prepare(
        'DELETE FROM session_keepalive_overrides WHERE workspace_key = ? AND agent_id = ? AND session_id = ?'
      )
      .run(workspaceKey, agentId, sessionId);
  }

  public addDailyUsage(params: {
    date?: string;
    workspaceKey: string;
    agentId: AgentId;
    sessionId: string;
    title?: string | null;
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
    costUsd?: number | null;
    costSource?: 'reported' | 'estimated' | null;
  }): void {
    if (this.closed) {
      return;
    }
    const input = Math.max(0, Math.round(params.inputTokens));
    const output = Math.max(0, Math.round(params.outputTokens));
    const cacheRead = Math.max(0, Math.round(params.cacheReadTokens));
    const costUsd =
      typeof params.costUsd === 'number' && Number.isFinite(params.costUsd) && params.costUsd > 0
        ? params.costUsd
        : null;
    const costEstimated = costUsd !== null && params.costSource === 'estimated' ? 1 : 0;
    if (input === 0 && output === 0 && cacheRead === 0 && costUsd === null) {
      return;
    }
    const date = params.date ?? formatLocalDateKey();
    const now = Date.now();
    const title = params.title?.trim() || null;
    this.db
      .prepare(
        `
        INSERT INTO daily_usage (
          date, workspace_key, agent_id, session_id, title,
          input_tokens, output_tokens, cache_read_tokens,
          cost_usd, cost_estimated, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(date, workspace_key, agent_id, session_id)
        DO UPDATE SET
          title = COALESCE(NULLIF(excluded.title, ''), daily_usage.title),
          input_tokens = input_tokens + excluded.input_tokens,
          output_tokens = output_tokens + excluded.output_tokens,
          cache_read_tokens = cache_read_tokens + excluded.cache_read_tokens,
          cost_usd = CASE
            WHEN excluded.cost_usd IS NULL THEN daily_usage.cost_usd
            ELSE COALESCE(daily_usage.cost_usd, 0) + excluded.cost_usd
          END,
          cost_estimated = MAX(daily_usage.cost_estimated, excluded.cost_estimated),
          updated_at = excluded.updated_at
        `
      )
      .run(
        date,
        params.workspaceKey,
        params.agentId,
        params.sessionId,
        title,
        input,
        output,
        cacheRead,
        costUsd,
        costEstimated,
        now
      );
  }

  public updateSessionTitle(params: {
    workspaceKey: string;
    agentId: AgentId;
    sessionId: string;
    title: string;
  }): void {
    if (this.closed) {
      return;
    }
    const trimmed = params.title.trim();
    if (!trimmed) {
      return;
    }
    this.db
      .prepare(
        `
        UPDATE daily_usage
        SET title = ?
        WHERE workspace_key = ? AND agent_id = ? AND session_id = ?
          AND (title IS NULL OR title = '' OR title != ?)
        `
      )
      .run(trimmed, params.workspaceKey, params.agentId, params.sessionId, trimmed);
  }

  public getDailyUsageSummary(date = formatLocalDateKey()): DailyUsageTotals {
    if (this.closed) {
      return {
        date,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        costUsd: null,
        costSource: null,
      };
    }
    const row = this.db
      .prepare(
        `
        SELECT
          COALESCE(SUM(input_tokens), 0) AS inputTokens,
          COALESCE(SUM(output_tokens), 0) AS outputTokens,
          COALESCE(SUM(cache_read_tokens), 0) AS cacheReadTokens,
          SUM(cost_usd) AS costUsd,
          MAX(cost_estimated) AS costEstimated
        FROM daily_usage
        WHERE date = ?
        `
      )
      .get(date) as
      | {
          inputTokens: number;
          outputTokens: number;
          cacheReadTokens: number;
          costUsd: number | null;
          costEstimated: number | null;
        }
      | undefined;
    const costUsd = typeof row?.costUsd === 'number' && Number.isFinite(row.costUsd) ? row.costUsd : null;
    return {
      date,
      inputTokens: Number(row?.inputTokens ?? 0),
      outputTokens: Number(row?.outputTokens ?? 0),
      cacheReadTokens: Number(row?.cacheReadTokens ?? 0),
      costUsd,
      costSource: costUsd === null ? null : row?.costEstimated ? 'estimated' : 'reported',
    };
  }

  public getDailyUsageBySession(date = formatLocalDateKey()): DailySessionUsageRow[] {
    if (this.closed) {
      return [];
    }
    const rows = this.db
      .prepare(
        `
        SELECT
          date,
          workspace_key AS workspaceKey,
          agent_id AS agentId,
          session_id AS sessionId,
          title,
          input_tokens AS inputTokens,
          output_tokens AS outputTokens,
          cache_read_tokens AS cacheReadTokens,
          cost_usd AS costUsd,
          cost_estimated AS costEstimated,
          updated_at AS updatedAt
        FROM daily_usage
        WHERE date = ?
        ORDER BY updated_at DESC
        `
      )
      .all(date) as Array<{
      date: string;
      workspaceKey: string;
      agentId: string;
      sessionId: string;
      title: string | null;
      inputTokens: number;
      outputTokens: number;
      cacheReadTokens: number;
      costUsd: number | null;
      costEstimated: number | null;
      updatedAt: number;
    }>;
    return rows.map((row) => {
      const costUsd = typeof row.costUsd === 'number' && Number.isFinite(row.costUsd) ? row.costUsd : null;
      return {
        date: row.date,
        workspaceKey: row.workspaceKey,
        agentId: isAgentId(row.agentId) ? row.agentId : 'agy',
        sessionId: row.sessionId,
        title: row.title ?? null,
        inputTokens: Number(row.inputTokens ?? 0),
        outputTokens: Number(row.outputTokens ?? 0),
        cacheReadTokens: Number(row.cacheReadTokens ?? 0),
        costUsd,
        costSource: costUsd === null ? null : row.costEstimated ? 'estimated' : 'reported',
        updatedAt: Number(row.updatedAt ?? 0),
      };
    });
  }

  public getUsageSummaryByRange(startDate: string, endDate: string): UsageRangeTotals {
    if (this.closed) {
      return {
        startDate,
        endDate,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        costUsd: null,
        costSource: null,
      };
    }
    const row = this.db
      .prepare(
        `
        SELECT
          COALESCE(SUM(input_tokens), 0) AS inputTokens,
          COALESCE(SUM(output_tokens), 0) AS outputTokens,
          COALESCE(SUM(cache_read_tokens), 0) AS cacheReadTokens,
          SUM(cost_usd) AS costUsd,
          MAX(cost_estimated) AS costEstimated
        FROM daily_usage
        WHERE date >= ? AND date <= ?
        `
      )
      .get(startDate, endDate) as
      | {
          inputTokens: number;
          outputTokens: number;
          cacheReadTokens: number;
          costUsd: number | null;
          costEstimated: number | null;
        }
      | undefined;
    const costUsd = typeof row?.costUsd === 'number' && Number.isFinite(row.costUsd) ? row.costUsd : null;
    return {
      startDate,
      endDate,
      inputTokens: Number(row?.inputTokens ?? 0),
      outputTokens: Number(row?.outputTokens ?? 0),
      cacheReadTokens: Number(row?.cacheReadTokens ?? 0),
      costUsd,
      costSource: costUsd === null ? null : row?.costEstimated ? 'estimated' : 'reported',
    };
  }

  public getUsageBySessionByRange(startDate: string, endDate: string): SessionRangeUsageRow[] {
    if (this.closed) {
      return [];
    }
    const rows = this.db
      .prepare(
        `
        SELECT
          workspace_key AS workspaceKey,
          agent_id AS agentId,
          session_id AS sessionId,
          COALESCE(
            (
              SELECT du2.title
              FROM daily_usage du2
              WHERE du2.workspace_key = daily_usage.workspace_key
                AND du2.agent_id = daily_usage.agent_id
                AND du2.session_id = daily_usage.session_id
                AND du2.date >= ? AND du2.date <= ?
                AND du2.title IS NOT NULL
              ORDER BY du2.date DESC, du2.updated_at DESC
              LIMIT 1
            ),
            NULL
          ) AS title,
          COALESCE(SUM(input_tokens), 0) AS inputTokens,
          COALESCE(SUM(output_tokens), 0) AS outputTokens,
          COALESCE(SUM(cache_read_tokens), 0) AS cacheReadTokens,
          SUM(cost_usd) AS costUsd,
          MAX(cost_estimated) AS costEstimated,
          MAX(updated_at) AS updatedAt
        FROM daily_usage
        WHERE date >= ? AND date <= ?
        GROUP BY workspace_key, agent_id, session_id
        ORDER BY updatedAt DESC
        `
      )
      .all(startDate, endDate, startDate, endDate) as Array<{
      workspaceKey: string;
      agentId: string;
      sessionId: string;
      title: string | null;
      inputTokens: number;
      outputTokens: number;
      cacheReadTokens: number;
      costUsd: number | null;
      costEstimated: number | null;
      updatedAt: number;
    }>;
    return rows.map((row) => {
      const costUsd = typeof row.costUsd === 'number' && Number.isFinite(row.costUsd) ? row.costUsd : null;
      return {
        startDate,
        endDate,
        workspaceKey: row.workspaceKey,
        agentId: isAgentId(row.agentId) ? row.agentId : 'agy',
        sessionId: row.sessionId,
        title: row.title ?? null,
        inputTokens: Number(row.inputTokens ?? 0),
        outputTokens: Number(row.outputTokens ?? 0),
        cacheReadTokens: Number(row.cacheReadTokens ?? 0),
        costUsd,
        costSource: costUsd === null ? null : row.costEstimated ? 'estimated' : 'reported',
        updatedAt: Number(row.updatedAt ?? 0),
      };
    });
  }

  public getDailyUsageSeriesByRange(startDate: string, endDate: string): DailyUsageTotals[] {
    const start = new Date(`${startDate}T00:00:00`);
    const end = new Date(`${endDate}T00:00:00`);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start.getTime() > end.getTime()) {
      return [];
    }
    const dates: string[] = [];
    const cursor = new Date(start.getFullYear(), start.getMonth(), start.getDate());
    while (cursor.getTime() <= end.getTime() && dates.length < 120) {
      dates.push(formatLocalDateKey(cursor.getTime()));
      cursor.setDate(cursor.getDate() + 1);
    }
    if (this.closed || dates.length === 0) {
      return dates.map((date) => ({
        date,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        costUsd: null,
        costSource: null,
      }));
    }
    const rows = this.db
      .prepare(
        `
        SELECT
          date,
          COALESCE(SUM(input_tokens), 0) AS inputTokens,
          COALESCE(SUM(output_tokens), 0) AS outputTokens,
          COALESCE(SUM(cache_read_tokens), 0) AS cacheReadTokens,
          SUM(cost_usd) AS costUsd,
          MAX(cost_estimated) AS costEstimated
        FROM daily_usage
        WHERE date >= ? AND date <= ?
        GROUP BY date
        ORDER BY date ASC
        `
      )
      .all(dates[0], dates[dates.length - 1]) as Array<{
      date: string;
      inputTokens: number;
      outputTokens: number;
      cacheReadTokens: number;
      costUsd: number | null;
      costEstimated: number | null;
    }>;
    const byDate = new Map(rows.map((r) => [r.date, r]));
    return dates.map((date) => {
      const row = byDate.get(date);
      const costUsd = typeof row?.costUsd === 'number' && Number.isFinite(row.costUsd) ? row.costUsd : null;
      return {
        date,
        inputTokens: Number(row?.inputTokens ?? 0),
        outputTokens: Number(row?.outputTokens ?? 0),
        cacheReadTokens: Number(row?.cacheReadTokens ?? 0),
        costUsd,
        costSource: costUsd === null ? null : row?.costEstimated ? 'estimated' : 'reported',
      };
    });
  }

  public getDailyUsageHistory(days = 14): DailyUsageTotals[] {
    const count = Math.max(1, Math.min(90, Math.floor(days)));
    const dates: string[] = [];
    const now = new Date();
    for (let i = count - 1; i >= 0; i -= 1) {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
      dates.push(formatLocalDateKey(d.getTime()));
    }
    if (this.closed || dates.length === 0) {
      return dates.map((date) => ({
        date,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        costUsd: null,
        costSource: null,
      }));
    }
    const startDate = dates[0];
    const endDate = dates[dates.length - 1];
    const rows = this.db
      .prepare(
        `
        SELECT
          date,
          COALESCE(SUM(input_tokens), 0) AS inputTokens,
          COALESCE(SUM(output_tokens), 0) AS outputTokens,
          COALESCE(SUM(cache_read_tokens), 0) AS cacheReadTokens,
          SUM(cost_usd) AS costUsd,
          MAX(cost_estimated) AS costEstimated
        FROM daily_usage
        WHERE date >= ? AND date <= ?
        GROUP BY date
        ORDER BY date ASC
        `
      )
      .all(startDate, endDate) as Array<{
      date: string;
      inputTokens: number;
      outputTokens: number;
      cacheReadTokens: number;
      costUsd: number | null;
      costEstimated: number | null;
    }>;
    const byDate = new Map(rows.map((r) => [r.date, r]));
    return dates.map((date) => {
      const row = byDate.get(date);
      const costUsd = typeof row?.costUsd === 'number' && Number.isFinite(row.costUsd) ? row.costUsd : null;
      return {
        date,
        inputTokens: Number(row?.inputTokens ?? 0),
        outputTokens: Number(row?.outputTokens ?? 0),
        cacheReadTokens: Number(row?.cacheReadTokens ?? 0),
        costUsd,
        costSource: costUsd === null ? null : row?.costEstimated ? 'estimated' : 'reported',
      };
    });
  }

  public setSessionKeepaliveEnabled(
    workspaceKey: string,
    agentId: AgentId,
    sessionId: string,
    enabled: boolean
  ): void {
    if (this.closed) {
      return;
    }
    const now = Date.now();
    this.db
      .prepare(
        `
        INSERT INTO session_keepalive_overrides (
          workspace_key, agent_id, session_id, enabled, updated_at
        )
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(workspace_key, agent_id, session_id)
        DO UPDATE SET enabled = excluded.enabled, updated_at = excluded.updated_at
        `
      )
      .run(workspaceKey, agentId, sessionId, enabled ? 1 : 0, now);
  }

  public getSessionKeepaliveEnabled(
    workspaceKey: string,
    agentId: AgentId,
    sessionId: string
  ): boolean | null {
    if (this.closed) {
      return null;
    }
    const row = this.db
      .prepare(
        `
        SELECT enabled FROM session_keepalive_overrides
        WHERE workspace_key = ? AND agent_id = ? AND session_id = ?
        `
      )
      .get(workspaceKey, agentId, sessionId) as { enabled: number } | undefined;
    if (!row) {
      return null;
    }
    return Boolean(row.enabled);
  }

  public listDisabledKeepaliveSessions(
    workspaceKey?: string
  ): Array<{ workspaceKey: string; agentId: AgentId; sessionId: string }> {
    if (this.closed) {
      return [];
    }
    const rows = (
      workspaceKey
        ? this.db
            .prepare(
              `
              SELECT workspace_key AS workspaceKey, agent_id AS agentId, session_id AS sessionId
              FROM session_keepalive_overrides
              WHERE enabled = 0 AND workspace_key = ?
              `
            )
            .all(workspaceKey)
        : this.db
            .prepare(
              `
              SELECT workspace_key AS workspaceKey, agent_id AS agentId, session_id AS sessionId
              FROM session_keepalive_overrides
              WHERE enabled = 0
              `
            )
            .all()
    ) as Array<{ workspaceKey: string; agentId: string; sessionId: string }>;
    return rows.map((row) => ({
      workspaceKey: row.workspaceKey,
      agentId: isAgentId(row.agentId) ? row.agentId : 'agy',
      sessionId: row.sessionId,
    }));
  }

  public runGarbageCollection(now = Date.now()): GcSummary {
    const summary: GcSummary = {
      expiredRefs: 0,
      removedOrphans: 0,
      evictedLru: 0,
      removedDiskFiles: 0,
      freedBytes: 0,
    };
    if (this.closed) {
      return summary;
    }

    // 1. Expire attachment references unused longer than maxAgeMs (60 days).
    const cutoff = now - this.maxAgeMs;
    const expiredIds = this.db
      .prepare('SELECT id FROM attachments WHERE last_used_at < ?')
      .all(cutoff) as Array<{ id: string }>;
    if (expiredIds.length > 0) {
      const delRefs = this.db.prepare('DELETE FROM turn_attachments WHERE attachment_id = ?');
      for (const row of expiredIds) {
        const res = delRefs.run(row.id);
        summary.expiredRefs += Number(res.changes ?? 0);
      }
    }

    // 2. Delete orphan attachment rows + disk files.
    const orphanRows = this.db
      .prepare(
        `
        SELECT a.id AS id, a.file_name AS fileName, a.size_bytes AS sizeBytes
        FROM attachments a
        LEFT JOIN turn_attachments ta ON ta.attachment_id = a.id
        WHERE ta.attachment_id IS NULL
        `
      )
      .all() as Array<{ id: string; fileName: string; sizeBytes: number }>;
    const delAttachment = this.db.prepare('DELETE FROM attachments WHERE id = ?');
    for (const row of orphanRows) {
      this.tryUnlink(path.join(this.attachmentsDir, row.fileName));
      delAttachment.run(row.id);
      summary.removedOrphans += 1;
      summary.freedBytes += row.sizeBytes;
    }

    // 3. Enforce maxTotalBytes (1 GB) via LRU eviction.
    const totalRow = this.db
      .prepare('SELECT COALESCE(SUM(size_bytes), 0) AS total FROM attachments')
      .get() as { total: number };
    let totalBytes = Number(totalRow?.total ?? 0);
    if (totalBytes > this.maxTotalBytes) {
      const candidates = this.db
        .prepare(
          'SELECT id, file_name AS fileName, size_bytes AS sizeBytes FROM attachments ORDER BY last_used_at ASC'
        )
        .all() as Array<{ id: string; fileName: string; sizeBytes: number }>;
      const delRefs = this.db.prepare('DELETE FROM turn_attachments WHERE attachment_id = ?');
      for (const row of candidates) {
        if (totalBytes <= this.maxTotalBytes) {
          break;
        }
        delRefs.run(row.id);
        delAttachment.run(row.id);
        this.tryUnlink(path.join(this.attachmentsDir, row.fileName));
        totalBytes -= row.sizeBytes;
        summary.evictedLru += 1;
        summary.freedBytes += row.sizeBytes;
      }
    }

    // 4. Sweep untracked files on disk.
    const trackedRows = this.db
      .prepare('SELECT file_name AS fileName FROM attachments')
      .all() as Array<{ fileName: string }>;
    const trackedFiles = new Set(trackedRows.map((row) => row.fileName));
    try {
      const entries = fs.readdirSync(this.attachmentsDir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isFile()) {
          continue;
        }
        if (!trackedFiles.has(entry.name)) {
          const fullPath = path.join(this.attachmentsDir, entry.name);
          try {
            const stat = fs.statSync(fullPath);
            this.tryUnlink(fullPath);
            summary.removedDiskFiles += 1;
            summary.freedBytes += stat.size;
          } catch {
            // File may have been removed concurrently.
          }
        }
      }
    } catch {
      // Directory missing or unreadable.
    }

    const totalCleaned =
      summary.expiredRefs +
      summary.removedOrphans +
      summary.evictedLru +
      summary.removedDiskFiles;
    if (totalCleaned > 0) {
      const freedMb = (summary.freedBytes / (1024 * 1024)).toFixed(2);
      this.log(
        `[sqlite] gc expiredRefs=${summary.expiredRefs} orphans=${summary.removedOrphans} lru=${summary.evictedLru} diskOrphans=${summary.removedDiskFiles} freed=${freedMb}MB`
      );
    }

    return summary;
  }

  private tryUnlink(filePath: string): void {
    try {
      fs.unlinkSync(filePath);
    } catch {
      // Ignore already-deleted files.
    }
  }

  public getDatabase(): DatabaseSync {
    return this.db;
  }

  public close(): void {
    if (this.closed) {
      return;
    }
    this.closed = true;
    const gcFiber = this.gcFiber;
    this.gcFiber = null;
    if (gcFiber) {
      Effect.runFork(Fiber.interrupt(gcFiber));
    }
    this.db.close();
  }
}

function makePeriodicGcEffect(
  store: DuneSqliteStore,
  intervalMs: number,
  onError: (msg: string) => Effect.Effect<void>
): Effect.Effect<void> {
  return Effect.repeat(
    Effect.try({
      try: () => store.runGarbageCollection(),
      catch: (err) => err,
    }).pipe(
      Effect.catch((err) =>
        onError(`sqlite gc failed: ${err instanceof Error ? err.message : String(err)}`)
      )
    ),
    Schedule.spaced(`${intervalMs} millis`)
  ).pipe(Effect.asVoid);
}

export class SqliteStoreService extends Context.Service<SqliteStoreService, DuneSqliteStore>()(
  'duneagent/SqliteStoreService'
) {}

/**
 * Provides a scoped `DuneSqliteStore` whose periodic GC runs on an Effect
 * `Schedule` fiber rather than a raw `setInterval`, ensuring deterministic
 * cleanup when the owning `Scope` closes.
 */
export function makeSqliteStoreLayer(
  options: DuneSqliteStoreOptions = {}
): Layer.Layer<SqliteStoreService> {
  const intervalMs = options.gcIntervalMs ?? DEFAULT_GC_INTERVAL_MS;
  return Layer.effect(
    SqliteStoreService,
    Effect.gen(function* () {
      const store = yield* Effect.acquireRelease(
        Effect.sync(() => new DuneSqliteStore({ ...options, gcIntervalMs: 0 })),
        (s) => Effect.sync(() => s.close())
      );
      if (intervalMs > 0) {
        yield* makePeriodicGcEffect(store, intervalMs, (msg) => Effect.logWarning(msg)).pipe(
          Effect.forkScoped
        );
      }
      return store;
    })
  );
}

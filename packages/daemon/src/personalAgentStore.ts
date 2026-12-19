import * as crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type {
  PersonalAgentEventKind,
  PersonalAgentMilestoneEvent,
  PersonalAgentProfile,
  PersonalApprovalItem,
  PersonalApprovalKind,
  PersonalApprovalStatus,
  PersonalConversationSummary,
  PersonalMemoryCategory,
  PersonalMemoryItem,
  PersonalTaskHandoffState,
  PersonalTaskItem,
  PersonalTaskPriority,
  PersonalTaskStatus,
} from '@vscode-chat/shared/daemonProtocol';
import type { AgentId } from '@vscode-chat/shared/protocol';
import { normalizeWorkspacePath } from './config.js';

export const DEFAULT_PERSONAL_AGENT_ID = 'main';
export const DEFAULT_MAX_AUTO_TURNS_PER_TASK = 5;
export const DEFAULT_DISPATCH_COOLDOWN_SECONDS = 15;

export const DEFAULT_PERSONAL_AGENT_PERSONA = [
  '你是用户的专属 Personal Agent（长期在线个人助理）。',
  '你的职责：',
  '1. 协助管理个人日常事务（待办、信息整理、每日总结、跟进事项）。',
  '2. 跨项目协助规划与派发开发任务，但涉及具体项目的代码修改或对外操作时，默认先提出待审批动作，等待用户确认后再执行。',
  '3. 回复简洁、清晰、有条理，优先给出重点与下一步建议。',
].join('\n');

interface PersonalAgentRow {
  id: string;
  name: string;
  persona: string;
  backend_agent_id: string;
  session_id: string | null;
  workspace_cwd: string;
  auto_approve_project_dispatch: number;
  auto_approve_workspaces_json: string;
  max_auto_turns_per_task: number;
  dispatch_cooldown_seconds: number;
  updated_at: number;
}

interface PersonalTaskRow {
  id: string;
  personal_agent_id: string;
  title: string;
  description: string;
  status: string;
  priority: string;
  workspace_cwd: string | null;
  session_id: string | null;
  backend_agent_id: string | null;
  model_id: string | null;
  effort_id: string | null;
  source: string;
  handoff_state: string;
  auto_turns_used: number;
  last_milestone_summary: string | null;
  last_receipt_text: string | null;
  last_milestone_at: number | null;
  last_dispatched_at: number | null;
  due_at: number | null;
  created_at: number;
  updated_at: number;
}

interface PersonalApprovalRow {
  id: string;
  personal_agent_id: string;
  kind: string;
  title: string;
  summary: string;
  payload_json: string;
  status: string;
  decision_note: string | null;
  result_json: string | null;
  created_at: number;
  decided_at: number | null;
}

interface PersonalMemoryRow {
  id: string;
  personal_agent_id: string;
  category: string;
  content: string;
  pinned: number;
  created_at: number;
  updated_at: number;
}

interface PersonalAgentEventRow {
  id: string;
  personal_agent_id: string;
  task_id: string | null;
  workspace_cwd: string | null;
  session_id: string | null;
  backend_agent_id: string | null;
  kind: string;
  summary: string;
  created_at: number;
}

interface PersonalConversationSummaryRow {
  id: string;
  personal_agent_id: string;
  session_id: string;
  start_turn_index: number;
  end_turn_index: number;
  summary: string;
  created_at: number;
}

function parseAgentId(value: string | null | undefined): AgentId {
  return value === 'pi' ? 'pi' : 'agy';
}

function parseOptionalAgentId(value: string | null | undefined): AgentId | null {
  if (value === 'agy' || value === 'pi') {
    return value;
  }
  return null;
}

function parseHandoffState(value: string | null | undefined): PersonalTaskHandoffState {
  if (value === 'user' || value === 'paused') {
    return value;
  }
  return 'agent';
}

function parseJsonObject(raw: string | null | undefined): Record<string, unknown> {
  if (!raw) {
    return {};
  }
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function parseStringArray(raw: string | null | undefined): string[] {
  if (!raw) {
    return [];
  }
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed
      .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      .map((item) => normalizeWorkspacePath(item));
  } catch {
    return [];
  }
}

function mapAgentRow(row: PersonalAgentRow): PersonalAgentProfile {
  return {
    id: row.id,
    name: row.name,
    persona: row.persona,
    backendAgentId: parseAgentId(row.backend_agent_id),
    sessionId: row.session_id,
    workspaceCwd: row.workspace_cwd,
    workspaceKey: normalizeWorkspacePath(row.workspace_cwd),
    autoApproveProjectDispatch: row.auto_approve_project_dispatch !== 0,
    autoApproveWorkspaces: parseStringArray(row.auto_approve_workspaces_json),
    maxAutoTurnsPerTask:
      typeof row.max_auto_turns_per_task === 'number' && row.max_auto_turns_per_task > 0
        ? row.max_auto_turns_per_task
        : DEFAULT_MAX_AUTO_TURNS_PER_TASK,
    dispatchCooldownSeconds:
      typeof row.dispatch_cooldown_seconds === 'number' && row.dispatch_cooldown_seconds >= 0
        ? row.dispatch_cooldown_seconds
        : DEFAULT_DISPATCH_COOLDOWN_SECONDS,
    updatedAt: row.updated_at,
  };
}

function mapTaskRow(row: PersonalTaskRow): PersonalTaskItem {
  return {
    id: row.id,
    personalAgentId: row.personal_agent_id,
    title: row.title,
    description: row.description,
    status: row.status as PersonalTaskStatus,
    priority: row.priority as PersonalTaskPriority,
    workspaceCwd: row.workspace_cwd,
    sessionId: row.session_id,
    backendAgentId: parseOptionalAgentId(row.backend_agent_id),
    modelId: row.model_id ?? null,
    effortId: row.effort_id ?? null,
    source: row.source === 'agent' || row.source === 'approval' ? row.source : 'user',
    handoffState: parseHandoffState(row.handoff_state),
    autoTurnsUsed: typeof row.auto_turns_used === 'number' ? row.auto_turns_used : 0,
    lastMilestoneSummary: row.last_milestone_summary ?? null,
    lastReceiptText: row.last_receipt_text ?? null,
    lastMilestoneAt: row.last_milestone_at ?? null,
    lastDispatchedAt: row.last_dispatched_at ?? null,
    dueAt: row.due_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapApprovalRow(row: PersonalApprovalRow): PersonalApprovalItem {
  return {
    id: row.id,
    personalAgentId: row.personal_agent_id,
    kind: row.kind as PersonalApprovalKind,
    title: row.title,
    summary: row.summary,
    payload: parseJsonObject(row.payload_json),
    status: row.status as PersonalApprovalStatus,
    decisionNote: row.decision_note,
    result: row.result_json ? parseJsonObject(row.result_json) : null,
    createdAt: row.created_at,
    decidedAt: row.decided_at,
  };
}

function mapMemoryRow(row: PersonalMemoryRow): PersonalMemoryItem {
  return {
    id: row.id,
    personalAgentId: row.personal_agent_id,
    category: row.category as PersonalMemoryCategory,
    content: row.content,
    pinned: row.pinned !== 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapEventRow(row: PersonalAgentEventRow): PersonalAgentMilestoneEvent {
  return {
    id: row.id,
    personalAgentId: row.personal_agent_id,
    taskId: row.task_id,
    workspaceCwd: row.workspace_cwd,
    sessionId: row.session_id,
    backendAgentId: parseOptionalAgentId(row.backend_agent_id),
    kind: row.kind as PersonalAgentEventKind,
    summary: row.summary,
    createdAt: row.created_at,
  };
}

function mapSummaryRow(row: PersonalConversationSummaryRow): PersonalConversationSummary {
  return {
    id: row.id,
    personalAgentId: row.personal_agent_id,
    sessionId: row.session_id,
    startTurnIndex: row.start_turn_index,
    endTurnIndex: row.end_turn_index,
    summary: row.summary,
    createdAt: row.created_at,
  };
}

export class PersonalAgentStore {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  public getOrCreateProfile(options: {
    id?: string;
    defaultWorkspaceCwd: string;
    defaultBackendAgentId: AgentId;
  }): PersonalAgentProfile {
    const id = options.id?.trim() || DEFAULT_PERSONAL_AGENT_ID;
    const existing = this.db
      .prepare('SELECT * FROM personal_agents WHERE id = ?')
      .get(id) as unknown as PersonalAgentRow | undefined;
    if (existing) {
      return mapAgentRow(existing);
    }

    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO personal_agents (
          id, name, persona, backend_agent_id, session_id, workspace_cwd,
          auto_approve_project_dispatch, auto_approve_workspaces_json,
          max_auto_turns_per_task, dispatch_cooldown_seconds, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        'Personal Agent',
        DEFAULT_PERSONAL_AGENT_PERSONA,
        options.defaultBackendAgentId,
        null,
        options.defaultWorkspaceCwd,
        0,
        '[]',
        DEFAULT_MAX_AUTO_TURNS_PER_TASK,
        DEFAULT_DISPATCH_COOLDOWN_SECONDS,
        now
      );

    const created = this.db
      .prepare('SELECT * FROM personal_agents WHERE id = ?')
      .get(id) as unknown as PersonalAgentRow;
    return mapAgentRow(created);
  }

  public updateProfile(
    id: string,
    patch: {
      name?: string;
      persona?: string;
      backendAgentId?: AgentId;
      sessionId?: string | null;
      autoApproveProjectDispatch?: boolean;
      autoApproveWorkspaces?: string[];
      maxAutoTurnsPerTask?: number;
      dispatchCooldownSeconds?: number;
    }
  ): PersonalAgentProfile | null {
    const existing = this.db
      .prepare('SELECT * FROM personal_agents WHERE id = ?')
      .get(id) as unknown as PersonalAgentRow | undefined;
    if (!existing) {
      return null;
    }

    const nextName = patch.name !== undefined ? patch.name.trim() || existing.name : existing.name;
    const nextPersona = patch.persona !== undefined ? patch.persona : existing.persona;
    const backendChanged =
      patch.backendAgentId !== undefined && patch.backendAgentId !== existing.backend_agent_id;
    const nextBackend = patch.backendAgentId ?? parseAgentId(existing.backend_agent_id);
    const nextSessionId =
      patch.sessionId !== undefined
        ? patch.sessionId
        : backendChanged
          ? null
          : existing.session_id;
    const nextAutoApprove =
      patch.autoApproveProjectDispatch !== undefined
        ? patch.autoApproveProjectDispatch
          ? 1
          : 0
        : existing.auto_approve_project_dispatch;
    const nextAutoApproveWorkspaces =
      patch.autoApproveWorkspaces !== undefined
        ? JSON.stringify(
            Array.from(
              new Set(
                patch.autoApproveWorkspaces
                  .filter((w) => typeof w === 'string' && w.trim().length > 0)
                  .map((w) => normalizeWorkspacePath(w))
              )
            )
          )
        : existing.auto_approve_workspaces_json;
    const nextMaxAutoTurns =
      patch.maxAutoTurnsPerTask !== undefined && Number.isFinite(patch.maxAutoTurnsPerTask)
        ? Math.max(1, Math.min(50, Math.round(patch.maxAutoTurnsPerTask)))
        : existing.max_auto_turns_per_task;
    const nextCooldown =
      patch.dispatchCooldownSeconds !== undefined && Number.isFinite(patch.dispatchCooldownSeconds)
        ? Math.max(0, Math.min(3600, Math.round(patch.dispatchCooldownSeconds)))
        : existing.dispatch_cooldown_seconds;
    const now = Date.now();

    this.db
      .prepare(
        `UPDATE personal_agents
         SET name = ?, persona = ?, backend_agent_id = ?, session_id = ?,
             auto_approve_project_dispatch = ?, auto_approve_workspaces_json = ?,
             max_auto_turns_per_task = ?, dispatch_cooldown_seconds = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        nextName,
        nextPersona,
        nextBackend,
        nextSessionId,
        nextAutoApprove,
        nextAutoApproveWorkspaces,
        nextMaxAutoTurns,
        nextCooldown,
        now,
        id
      );

    const updated = this.db
      .prepare('SELECT * FROM personal_agents WHERE id = ?')
      .get(id) as unknown as PersonalAgentRow;
    return mapAgentRow(updated);
  }

  public listTasks(personalAgentId = DEFAULT_PERSONAL_AGENT_ID): PersonalTaskItem[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM personal_tasks
         WHERE personal_agent_id = ?
         ORDER BY
           CASE status
             WHEN 'waiting_approval' THEN 0
             WHEN 'in_progress' THEN 1
             WHEN 'blocked' THEN 2
             WHEN 'todo' THEN 3
             WHEN 'done' THEN 4
             ELSE 5
           END ASC,
           CASE priority
             WHEN 'high' THEN 0
             WHEN 'medium' THEN 1
             ELSE 2
           END ASC,
           updated_at DESC`
      )
      .all(personalAgentId) as unknown as PersonalTaskRow[];
    return rows.map(mapTaskRow);
  }

  public getTask(id: string): PersonalTaskItem | null {
    const row = this.db
      .prepare('SELECT * FROM personal_tasks WHERE id = ?')
      .get(id) as unknown as PersonalTaskRow | undefined;
    return row ? mapTaskRow(row) : null;
  }

  public findTasksBySession(
    sessionId: string,
    backendAgentId: AgentId
  ): PersonalTaskItem[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM personal_tasks
         WHERE session_id = ? AND backend_agent_id = ?
         ORDER BY updated_at DESC`
      )
      .all(sessionId, backendAgentId) as unknown as PersonalTaskRow[];
    return rows.map(mapTaskRow);
  }

  public createTask(input: {
    personalAgentId?: string;
    title: string;
    description?: string;
    status?: PersonalTaskStatus;
    priority?: PersonalTaskPriority;
    workspaceCwd?: string | null;
    sessionId?: string | null;
    backendAgentId?: AgentId | null;
    modelId?: string | null;
    effortId?: string | null;
    source?: 'user' | 'agent' | 'approval';
    handoffState?: PersonalTaskHandoffState;
    autoTurnsUsed?: number;
    lastMilestoneSummary?: string | null;
    lastReceiptText?: string | null;
    lastMilestoneAt?: number | null;
    lastDispatchedAt?: number | null;
    dueAt?: number | null;
  }): PersonalTaskItem {
    const id = crypto.randomUUID();
    const now = Date.now();
    const personalAgentId = input.personalAgentId?.trim() || DEFAULT_PERSONAL_AGENT_ID;
    const title = input.title.trim();
    if (!title) {
      throw new Error('Task title is required');
    }

    this.db
      .prepare(
        `INSERT INTO personal_tasks (
          id, personal_agent_id, title, description, status, priority,
          workspace_cwd, session_id, backend_agent_id, model_id, effort_id, source,
          handoff_state, auto_turns_used, last_milestone_summary, last_receipt_text,
          last_milestone_at, last_dispatched_at, due_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        personalAgentId,
        title,
        input.description?.trim() ?? '',
        input.status ?? 'todo',
        input.priority ?? 'medium',
        input.workspaceCwd ?? null,
        input.sessionId ?? null,
        input.backendAgentId ?? null,
        input.modelId ?? null,
        input.effortId ?? null,
        input.source ?? 'user',
        input.handoffState ?? 'agent',
        input.autoTurnsUsed ?? 0,
        input.lastMilestoneSummary ?? null,
        input.lastReceiptText ?? null,
        input.lastMilestoneAt ?? null,
        input.lastDispatchedAt ?? null,
        input.dueAt ?? null,
        now,
        now
      );

    const row = this.db
      .prepare('SELECT * FROM personal_tasks WHERE id = ?')
      .get(id) as unknown as PersonalTaskRow;
    return mapTaskRow(row);
  }

  public updateTask(
    id: string,
    patch: {
      title?: string;
      description?: string;
      status?: PersonalTaskStatus;
      priority?: PersonalTaskPriority;
      workspaceCwd?: string | null;
      sessionId?: string | null;
      backendAgentId?: AgentId | null;
      modelId?: string | null;
      effortId?: string | null;
      handoffState?: PersonalTaskHandoffState;
      autoTurnsUsed?: number;
      lastMilestoneSummary?: string | null;
      lastReceiptText?: string | null;
      lastMilestoneAt?: number | null;
      lastDispatchedAt?: number | null;
      dueAt?: number | null;
    }
  ): PersonalTaskItem | null {
    const existing = this.db
      .prepare('SELECT * FROM personal_tasks WHERE id = ?')
      .get(id) as unknown as PersonalTaskRow | undefined;
    if (!existing) {
      return null;
    }

    const now = Date.now();
    this.db
      .prepare(
        `UPDATE personal_tasks
         SET title = ?, description = ?, status = ?, priority = ?,
             workspace_cwd = ?, session_id = ?, backend_agent_id = ?,
             model_id = ?, effort_id = ?,
             handoff_state = ?, auto_turns_used = ?, last_milestone_summary = ?,
             last_receipt_text = ?, last_milestone_at = ?, last_dispatched_at = ?,
             due_at = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        patch.title !== undefined ? patch.title.trim() || existing.title : existing.title,
        patch.description !== undefined ? patch.description : existing.description,
        patch.status ?? existing.status,
        patch.priority ?? existing.priority,
        patch.workspaceCwd !== undefined ? patch.workspaceCwd : existing.workspace_cwd,
        patch.sessionId !== undefined ? patch.sessionId : existing.session_id,
        patch.backendAgentId !== undefined ? patch.backendAgentId : existing.backend_agent_id,
        patch.modelId !== undefined ? patch.modelId : existing.model_id,
        patch.effortId !== undefined ? patch.effortId : existing.effort_id,
        patch.handoffState ?? existing.handoff_state,
        patch.autoTurnsUsed !== undefined ? patch.autoTurnsUsed : existing.auto_turns_used,
        patch.lastMilestoneSummary !== undefined
          ? patch.lastMilestoneSummary
          : existing.last_milestone_summary,
        patch.lastReceiptText !== undefined ? patch.lastReceiptText : existing.last_receipt_text,
        patch.lastMilestoneAt !== undefined ? patch.lastMilestoneAt : existing.last_milestone_at,
        patch.lastDispatchedAt !== undefined ? patch.lastDispatchedAt : existing.last_dispatched_at,
        patch.dueAt !== undefined ? patch.dueAt : existing.due_at,
        now,
        id
      );

    const updated = this.db
      .prepare('SELECT * FROM personal_tasks WHERE id = ?')
      .get(id) as unknown as PersonalTaskRow;
    return mapTaskRow(updated);
  }

  public deleteTask(id: string): boolean {
    const result = this.db.prepare('DELETE FROM personal_tasks WHERE id = ?').run(id);
    return Number(result.changes ?? 0) > 0;
  }

  public listApprovals(personalAgentId = DEFAULT_PERSONAL_AGENT_ID): PersonalApprovalItem[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM personal_approvals
         WHERE personal_agent_id = ?
         ORDER BY
           CASE status WHEN 'pending' THEN 0 ELSE 1 END ASC,
           created_at DESC`
      )
      .all(personalAgentId) as unknown as PersonalApprovalRow[];
    return rows.map(mapApprovalRow);
  }

  public getApproval(id: string): PersonalApprovalItem | null {
    const row = this.db
      .prepare('SELECT * FROM personal_approvals WHERE id = ?')
      .get(id) as unknown as PersonalApprovalRow | undefined;
    return row ? mapApprovalRow(row) : null;
  }

  public createApproval(input: {
    personalAgentId?: string;
    kind: PersonalApprovalKind;
    title: string;
    summary?: string;
    payload?: Record<string, unknown>;
  }): PersonalApprovalItem {
    const id = crypto.randomUUID();
    const now = Date.now();
    const personalAgentId = input.personalAgentId?.trim() || DEFAULT_PERSONAL_AGENT_ID;
    const title = input.title.trim();
    if (!title) {
      throw new Error('Approval title is required');
    }

    this.db
      .prepare(
        `INSERT INTO personal_approvals (
          id, personal_agent_id, kind, title, summary, payload_json, status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)`
      )
      .run(
        id,
        personalAgentId,
        input.kind,
        title,
        input.summary?.trim() ?? '',
        JSON.stringify(input.payload ?? {}),
        now
      );

    const row = this.db
      .prepare('SELECT * FROM personal_approvals WHERE id = ?')
      .get(id) as unknown as PersonalApprovalRow;
    return mapApprovalRow(row);
  }

  public updateApprovalDecision(
    id: string,
    update: {
      status: PersonalApprovalStatus;
      payload?: Record<string, unknown>;
      decisionNote?: string | null;
      result?: Record<string, unknown> | null;
    }
  ): PersonalApprovalItem | null {
    const existing = this.db
      .prepare('SELECT * FROM personal_approvals WHERE id = ?')
      .get(id) as unknown as PersonalApprovalRow | undefined;
    if (!existing) {
      return null;
    }

    const now = Date.now();
    this.db
      .prepare(
        `UPDATE personal_approvals
         SET status = ?, payload_json = ?, decision_note = ?, result_json = ?, decided_at = ?
         WHERE id = ?`
      )
      .run(
        update.status,
        update.payload ? JSON.stringify(update.payload) : existing.payload_json,
        update.decisionNote !== undefined ? update.decisionNote : existing.decision_note,
        update.result !== undefined
          ? update.result
            ? JSON.stringify(update.result)
            : null
          : existing.result_json,
        now,
        id
      );

    const updated = this.db
      .prepare('SELECT * FROM personal_approvals WHERE id = ?')
      .get(id) as unknown as PersonalApprovalRow;
    return mapApprovalRow(updated);
  }

  public listMemories(personalAgentId = DEFAULT_PERSONAL_AGENT_ID): PersonalMemoryItem[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM personal_memories
         WHERE personal_agent_id = ?
         ORDER BY pinned DESC, updated_at DESC`
      )
      .all(personalAgentId) as unknown as PersonalMemoryRow[];
    return rows.map(mapMemoryRow);
  }

  public createMemory(input: {
    personalAgentId?: string;
    category?: PersonalMemoryCategory;
    content: string;
    pinned?: boolean;
  }): PersonalMemoryItem {
    const id = crypto.randomUUID();
    const now = Date.now();
    const personalAgentId = input.personalAgentId?.trim() || DEFAULT_PERSONAL_AGENT_ID;
    const content = input.content.trim();
    if (!content) {
      throw new Error('Memory content is required');
    }

    this.db
      .prepare(
        `INSERT INTO personal_memories (
          id, personal_agent_id, category, content, pinned, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        personalAgentId,
        input.category ?? 'preference',
        content,
        input.pinned === false ? 0 : 1,
        now,
        now
      );

    const row = this.db
      .prepare('SELECT * FROM personal_memories WHERE id = ?')
      .get(id) as unknown as PersonalMemoryRow;
    return mapMemoryRow(row);
  }

  public deleteMemory(id: string): boolean {
    const result = this.db.prepare('DELETE FROM personal_memories WHERE id = ?').run(id);
    return Number(result.changes ?? 0) > 0;
  }

  public recordEvent(input: {
    personalAgentId?: string;
    taskId?: string | null;
    workspaceCwd?: string | null;
    sessionId?: string | null;
    backendAgentId?: AgentId | null;
    kind: PersonalAgentEventKind;
    summary: string;
  }): PersonalAgentMilestoneEvent {
    const id = crypto.randomUUID();
    const now = Date.now();
    const personalAgentId = input.personalAgentId?.trim() || DEFAULT_PERSONAL_AGENT_ID;

    this.db
      .prepare(
        `INSERT INTO personal_agent_events (
          id, personal_agent_id, task_id, workspace_cwd, session_id, backend_agent_id, kind, summary, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        personalAgentId,
        input.taskId ?? null,
        input.workspaceCwd ?? null,
        input.sessionId ?? null,
        input.backendAgentId ?? null,
        input.kind,
        input.summary.trim(),
        now
      );

    const row = this.db
      .prepare('SELECT * FROM personal_agent_events WHERE id = ?')
      .get(id) as unknown as PersonalAgentEventRow;
    return mapEventRow(row);
  }

  public listEvents(
    personalAgentId = DEFAULT_PERSONAL_AGENT_ID,
    limit = 30
  ): PersonalAgentMilestoneEvent[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM personal_agent_events
         WHERE personal_agent_id = ?
         ORDER BY created_at DESC
         LIMIT ?`
      )
      .all(personalAgentId, limit) as unknown as PersonalAgentEventRow[];
    return rows.map(mapEventRow);
  }

  public listEventsForTask(taskId: string, limit = 30): PersonalAgentMilestoneEvent[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM personal_agent_events
         WHERE task_id = ?
         ORDER BY created_at DESC
         LIMIT ?`
      )
      .all(taskId, limit) as unknown as PersonalAgentEventRow[];
    return rows.map(mapEventRow);
  }

  public listSummaries(
    personalAgentId = DEFAULT_PERSONAL_AGENT_ID,
    sessionId?: string | null
  ): PersonalConversationSummary[] {
    if (sessionId) {
      const rows = this.db
        .prepare(
          `SELECT * FROM personal_conversation_summaries
           WHERE personal_agent_id = ? AND session_id = ?
           ORDER BY start_turn_index ASC`
        )
        .all(personalAgentId, sessionId) as unknown as PersonalConversationSummaryRow[];
      return rows.map(mapSummaryRow);
    }
    const rows = this.db
      .prepare(
        `SELECT * FROM personal_conversation_summaries
         WHERE personal_agent_id = ?
         ORDER BY created_at DESC
         LIMIT 20`
      )
      .all(personalAgentId) as unknown as PersonalConversationSummaryRow[];
    return rows.map(mapSummaryRow);
  }

  public createSummary(input: {
    personalAgentId?: string;
    sessionId: string;
    startTurnIndex: number;
    endTurnIndex: number;
    summary: string;
  }): PersonalConversationSummary {
    const id = crypto.randomUUID();
    const now = Date.now();
    const personalAgentId = input.personalAgentId?.trim() || DEFAULT_PERSONAL_AGENT_ID;

    this.db
      .prepare(
        `INSERT INTO personal_conversation_summaries (
          id, personal_agent_id, session_id, start_turn_index, end_turn_index, summary, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        personalAgentId,
        input.sessionId,
        input.startTurnIndex,
        input.endTurnIndex,
        input.summary.trim(),
        now
      );

    const row = this.db
      .prepare('SELECT * FROM personal_conversation_summaries WHERE id = ?')
      .get(id) as unknown as PersonalConversationSummaryRow;
    return mapSummaryRow(row);
  }
}

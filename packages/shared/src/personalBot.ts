import type { AgentId } from './protocol.js';
import { Schema } from 'effect';

/** A Bot conversation is independent of the executor's session identifiers. */
export interface BotConversation {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  segments: Array<{ agentId: AgentId; sessionId: string; startedAt?: number }>;
}
export type BotRunStatus =
  | 'queued'
  | 'running'
  | 'waiting_approval'
  | 'done'
  | 'failed'
  | 'interrupted'
  | 'cancelled';
export interface BotRun {
  id: string;
  conversationId: string;
  title: string;
  prompt: string;
  agentId: AgentId;
  status: BotRunStatus;
  workspaceCwd: string;
  sessionId: string | null;
  routineId: string | null;
  requestId: string;
  createdAt: number;
  startedAt: number | null;
  finishedAt: number | null;
  result: string | null;
  error: string | null;
  approvalIds: string[];
  previousSessions?: string[];
  approvedActionId?: string;
  receipts?: Array<{
    at: number;
    status: BotRunStatus;
    result: string | null;
    error: string | null;
  }>;
}
export type BotSchedule =
  | { kind: 'once'; at: number }
  | { kind: 'interval'; everyMinutes: number }
  | { kind: 'daily'; hour: number; minute: number; timeZone: string };
export interface BotRoutine {
  id: string;
  conversationId: string;
  title: string;
  prompt: string;
  agentId: AgentId;
  schedule: BotSchedule;
  enabled: boolean;
  nextRunAt: number | null;
  lastRunAt: number | null;
}
export interface BotContextPolicy {
  maxTokens: number;
  agyIdleMinutes: number;
  idleMinTokens: number;
}
export interface BotSnapshot {
  conversation: BotConversation;
  conversations: BotConversation[];
  runs: BotRun[];
  routines: BotRoutine[];
  contextPolicy: BotContextPolicy;
}
const Agent = Schema.Literals(['agy', 'pi', 'omp']);
const Schedule = Schema.Union([
  Schema.Struct({ kind: Schema.Literal('once'), at: Schema.Number }),
  Schema.Struct({ kind: Schema.Literal('interval'), everyMinutes: Schema.Number }),
  Schema.Struct({
    kind: Schema.Literal('daily'),
    hour: Schema.Number,
    minute: Schema.Number,
    timeZone: Schema.String,
  }),
]);
export interface BotHistoryMessage {
  id: string;
  conversationId: string;
  sessionId: string;
  agentId: AgentId;
  role: 'user' | 'assistant';
  text: string;
  createdAt: number;
}
export const BotCommandSchema = Schema.Union([
  Schema.Struct({ action: Schema.Literal('get') }),
  Schema.Struct({ action: Schema.Literal('importHistory') }),
  Schema.Struct({
    action: Schema.Literal('contextPolicy'),
    maxTokens: Schema.Number,
    agyIdleMinutes: Schema.Number,
    idleMinTokens: Schema.Number,
  }),
  Schema.Struct({
    action: Schema.Literal('search'),
    query: Schema.String,
    limit: Schema.optional(Schema.Number),
  }),
  Schema.Struct({
    action: Schema.Literal('history'),
    messageId: Schema.String,
    radius: Schema.optional(Schema.Number),
  }),
  Schema.Struct({
    action: Schema.Literal('dispatch'),
    title: Schema.String,
    prompt: Schema.String,
    agentId: Schema.optional(Agent),
    requestId: Schema.optional(Schema.String),
  }),
  Schema.Struct({
    action: Schema.Literal('runControl'),
    id: Schema.String,
    operation: Schema.Literals(['stop', 'resume']),
    prompt: Schema.optional(Schema.String),
  }),
  Schema.Struct({
    action: Schema.Literal('routineCreate'),
    title: Schema.String,
    prompt: Schema.String,
    agentId: Schema.optional(Agent),
    schedule: Schedule,
    requestId: Schema.optional(Schema.String),
  }),
  Schema.Struct({
    action: Schema.Literal('routineControl'),
    id: Schema.String,
    operation: Schema.Literals(['pause', 'resume', 'runNow', 'delete']),
  }),
  Schema.Struct({
    action: Schema.Literal('inbound'),
    source: Schema.String,
    externalId: Schema.String,
    title: Schema.String,
    text: Schema.String,
    agentId: Schema.optional(Agent),
  }),
]);
export type BotCommand = typeof BotCommandSchema.Type;
export interface BotCommandResult {
  bot: BotSnapshot;
  run?: BotRun;
  routine?: BotRoutine;
  messages?: BotHistoryMessage[];
  imported?: number;
  importErrors?: string[];
}

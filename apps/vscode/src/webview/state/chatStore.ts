import { createStore } from 'solid-js';
import {
  isSameCacheDrop,
  type AgentId,
  type CacheDropInfo,
  type ExtensionToWebviewMessage,
  type HistorySessionRef,
  type ImageAttachment,
  type PersistedSession,
} from '@vscode-chat/shared/protocol';
import type {
  ChatRootState,
  ChatSessionState,
  ChatTurn,
  ChatTurnImage,
  QueuedPromptItem,
  ToolCallItem,
} from '../types';
import { postToExtension } from '../vscodeApi';

const [state, setState] = createStore<ChatRootState>({
  placement: 'sidebar',
  workspaceName: null,
  workspaceRoot: null,
  agentId: 'agy',
  availableAgents: [
    { id: 'agy', name: 'Antigravity', shortName: 'agy' },
    { id: 'pi', name: 'Pi', shortName: 'pi' },
  ],
  connectionState: 'disconnected',
  activeSessionId: null,
  loadingSessionId: null,
  sessions: {},
  sessionOrder: [],
  reviewComments: [],
  queuedPrompts: [],
  workspaceFiles: [],
  historySessions: [],
  slashItems: [],
  gitBranch: null,
  githubRepo: null,
  quota: null,
  sessionConfig: null,
  contextUsage: null,
  keepaliveStatus: null,
  settings: {
    defaultAgent: 'agy',
    piCommand: 'pi',
    ompCommand: 'omp',
    defaultModel: '',
    defaultEffort: '',
    toolCallsDefaultState: 'collapsed',
    thoughtDefaultState: 'collapsed',
    fontSize: 14,
    keepaliveAgents: ['agy'],
    keepaliveIntervalSeconds: 150,
    keepaliveMaxDurationMinutes: 60,
  },
});

let localDraftCounter = 0;
let queuedPromptCounter = 0;

function takeNextQueuedPrompt(sessionId: string): QueuedPromptItem | null {
  const idx = state.queuedPrompts.findIndex((item) => item.sessionId === sessionId);
  if (idx === -1) {
    return null;
  }
  const nextItem = state.queuedPrompts[idx];
  setState((draft) => {
    const targetIdx = draft.queuedPrompts.findIndex((item) => item.id === nextItem.id);
    if (targetIdx !== -1) {
      draft.queuedPrompts.splice(targetIdx, 1);
    }
  });
  return nextItem;
}

function flushNextQueuedForSession(sessionId: string): void {
  queueMicrotask(() => {
    const session = state.sessions[sessionId];
    const last = session?.turns[session.turns.length - 1];
    if (last && last.role === 'assistant' && last.isStreaming) {
      return;
    }
    const nextItem = takeNextQueuedPrompt(sessionId);
    if (!nextItem) {
      return;
    }
    sendUserPrompt(
      nextItem.text,
      {
        mentions: nextItem.mentions,
        reviewCommentIds: nextItem.reviewCommentIds,
        historyRefs: nextItem.historyRefs,
        images: nextItem.images,
      },
      sessionId
    );
  });
}

function hydrateSessions(
  draft: ChatRootState,
  sessions: PersistedSession[],
  activeId?: string | null,
  preserveExistingTurns = false
): void {
  const prevSessions = draft.sessions;
  const nextSessions: Record<string, ChatSessionState> = {};
  const order: string[] = [];
  for (const s of sessions) {
    const prevTurns = prevSessions[s.id]?.turns ?? [];
    const mappedTurns = s.turns.map((t, idx) => {
      const prev = prevTurns[idx];
      const hydratedImages =
        t.images && t.images.length > 0
          ? t.images.map((img) => ({ ...img, id: `${t.id}:${img.token}` }))
          : prev && prev.role === 'user' && prev.text === t.text
            ? prev.images
            : undefined;
      const hydratedSkillRefs =
        t.skillRefs && t.skillRefs.length > 0
          ? t.skillRefs
          : prev && prev.role === 'user' && prev.text === t.text
            ? prev.skillRefs
            : undefined;
      const hydratedHistoryRefs =
        t.historyRefs && t.historyRefs.length > 0
          ? t.historyRefs
          : prev && prev.role === 'user' && prev.text === t.text
            ? prev.historyRefs
            : undefined;
      const hydratedAgentMessageFrom =
        t.agentMessageFrom ??
        (prev && prev.role === 'user' && prev.text === t.text ? prev.agentMessageFrom : undefined);
      return {
        ...t,
        images: hydratedImages,
        ...(hydratedSkillRefs ? { skillRefs: hydratedSkillRefs } : {}),
        ...(hydratedHistoryRefs ? { historyRefs: hydratedHistoryRefs } : {}),
        ...(hydratedAgentMessageFrom ? { agentMessageFrom: hydratedAgentMessageFrom } : {}),
      };
    });
    const lastPrev = prevTurns[prevTurns.length - 1];
    const lastIncoming = mappedTurns[mappedTurns.length - 1];
    const turns =
      preserveExistingTurns && s.turns.length === 0 && prevTurns.length > 0
        ? prevTurns
        : preserveExistingTurns &&
            lastPrev?.role === 'assistant' &&
            lastPrev.isStreaming &&
            lastIncoming?.role === 'user'
          ? [...mappedTurns, lastPrev]
          : mappedTurns;
    nextSessions[s.id] = {
      id: s.id,
      title: s.title,
      turns,
      createdAt: s.createdAt,
      updatedAt: s.updatedAt,
    };
    order.push(s.id);
  }

  // Keep this panel's local pending draft session until host/activeSessionChanged binds it.
  if (
    activeId === undefined &&
    draft.activeSessionId?.startsWith('pending-') &&
    prevSessions[draft.activeSessionId]
  ) {
    nextSessions[draft.activeSessionId] = prevSessions[draft.activeSessionId];
    order.unshift(draft.activeSessionId);
  }

  draft.sessions = nextSessions;
  draft.sessionOrder = order;
  if (activeId !== undefined) {
    draft.activeSessionId = activeId;
  }
}

function ensureSessionBucket(draft: ChatRootState, sessionId: string): ChatSessionState {
  let session = draft.sessions[sessionId];
  if (!session) {
    const now = Date.now();
    session = {
      id: sessionId,
      title: 'New Chat',
      turns: [],
      createdAt: now,
      updatedAt: now,
    };
    draft.sessions[sessionId] = session;
    if (!draft.sessionOrder.includes(sessionId)) {
      draft.sessionOrder.unshift(sessionId);
    }
  }
  return session;
}

function getOrCreateStreamingAssistantTurn(session: ChatSessionState): ChatTurn {
  const last = session.turns[session.turns.length - 1];
  if (last && last.role === 'assistant' && last.isStreaming) {
    return last;
  }
  const turn: ChatTurn = {
    id: `turn-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    role: 'assistant',
    text: '',
    thought: '',
    toolCalls: [],
    isStreaming: true,
    createdAt: Date.now(),
  };
  session.turns.push(turn);
  return turn;
}

function getAskQuestionSignature(rawInput: unknown): string | null {
  if (!rawInput || typeof rawInput !== 'object' || Array.isArray(rawInput)) {
    return null;
  }
  const questions = (rawInput as Record<string, unknown>).questions;
  if (!Array.isArray(questions) || questions.length === 0) {
    return null;
  }
  const normalized = questions.map((q) => {
    const rec = q && typeof q === 'object' ? (q as Record<string, unknown>) : {};
    return {
      q: typeof rec.question === 'string' ? rec.question.trim() : '',
      o: Array.isArray(rec.options)
        ? rec.options.map((opt) => (typeof opt === 'string' ? opt.trim() : ''))
        : [],
    };
  });
  return JSON.stringify(normalized);
}

function isOpenToolCallStatus(status?: string): boolean {
  return !status || status === 'pending' || status === 'in_progress';
}

function findMatchingToolCall(
  turns: ChatTurn[],
  incoming: ToolCallItem
): ToolCallItem | undefined {
  for (let i = turns.length - 1; i >= 0; i -= 1) {
    const candidateTurn = turns[i];
    if (candidateTurn.role !== 'assistant' || !candidateTurn.toolCalls) {
      continue;
    }
    const found = candidateTurn.toolCalls.find(
      (item) => item.toolCallId === incoming.toolCallId
    );
    if (found) {
      return found;
    }
  }
  const incomingSig = getAskQuestionSignature(incoming.rawInput);
  if (!incomingSig) {
    return undefined;
  }
  for (let i = turns.length - 1; i >= 0; i -= 1) {
    const candidateTurn = turns[i];
    if (candidateTurn.role !== 'assistant' || !candidateTurn.toolCalls) {
      continue;
    }
    const found = candidateTurn.toolCalls.find(
      (item) =>
        isOpenToolCallStatus(item.status) &&
        getAskQuestionSignature(item.rawInput) === incomingSig
    );
    if (found) {
      return found;
    }
  }
  return undefined;
}

const lastAttachedCacheDrop = new Map<string, CacheDropInfo>();

export function handleExtensionMessage(message: ExtensionToWebviewMessage): void {
  let finishedSessionIdToFlush: string | null = null;
  setState((draft) => {
    switch (message.type) {
        case 'host/init': {
          draft.placement = message.payload.placement;
          draft.workspaceName = message.payload.workspaceName;
          draft.workspaceRoot = message.payload.workspaceRoot ?? null;
          draft.agentId = message.payload.agentId ?? 'agy';
          if (message.payload.availableAgents?.length) {
            draft.availableAgents = message.payload.availableAgents;
          }
          draft.connectionState = message.payload.connectionState;
          draft.reviewComments = message.payload.reviewComments ?? [];
          draft.gitBranch = message.payload.gitBranch ?? null;
          draft.githubRepo = message.payload.githubRepo ?? null;
          draft.quota = message.payload.quota ?? null;
          draft.sessionConfig = message.payload.sessionConfig ?? null;
          draft.contextUsage = message.payload.contextUsage ?? null;
          lastAttachedCacheDrop.clear();
          if (message.payload.activeSessionId && message.payload.contextUsage?.lastCacheDrop) {
            lastAttachedCacheDrop.set(
              `${draft.agentId}:${message.payload.activeSessionId}`,
              message.payload.contextUsage.lastCacheDrop
            );
          }
          draft.keepaliveStatus = message.payload.keepaliveStatus ?? null;
          draft.slashItems = message.payload.slashItems ?? [];
          draft.historySessions = message.payload.historySessions ?? [];
          if (message.payload.settings) {
            draft.settings = message.payload.settings;
          }
          hydrateSessions(draft, message.payload.sessions, message.payload.activeSessionId);
          break;
        }
        case 'host/sessionsUpdated': {
          hydrateSessions(draft, message.payload.sessions, message.payload.activeSessionId, true);
          break;
        }
        case 'host/historySessionsUpdated': {
          draft.historySessions = message.payload.sessions;
          break;
        }
        case 'host/activeSessionChanged': {
          const {
            agentId,
            sessionId,
            loadingSessionId,
            connectionState,
            connectionError,
            config,
            usage,
            keepaliveStatus,
            slashItems,
          } = message.payload;
          if (agentId) {
            draft.agentId = agentId;
          }
          if (connectionState) {
            draft.connectionState = connectionState;
            draft.connectionError = connectionError;
          }
          if (sessionId) {
            const pendingKey = draft.activeSessionId?.startsWith('pending-')
              ? draft.activeSessionId
              : null;
            if (pendingKey && draft.sessions[pendingKey]) {
              const pending = draft.sessions[pendingKey];
              delete draft.sessions[pendingKey];
              draft.sessions[sessionId] = {
                ...pending,
                id: sessionId,
              };
              draft.sessionOrder = draft.sessionOrder.map((id) =>
                id === pendingKey ? sessionId : id
              );
            } else {
              ensureSessionBucket(draft, sessionId);
            }
          }
          draft.activeSessionId = sessionId;
          if (loadingSessionId !== undefined) {
            draft.loadingSessionId = loadingSessionId;
          } else if (draft.loadingSessionId && draft.loadingSessionId !== sessionId) {
            draft.loadingSessionId = null;
          }
          if (config !== undefined) {
            draft.sessionConfig = config;
          }
          draft.contextUsage = usage ?? null;
          if (sessionId && usage !== undefined) {
            const key = `${draft.agentId}:${sessionId}`;
            if (usage?.lastCacheDrop) {
              lastAttachedCacheDrop.set(key, usage.lastCacheDrop);
            } else {
              lastAttachedCacheDrop.delete(key);
            }
          }
          draft.keepaliveStatus = keepaliveStatus ?? null;
          if (slashItems !== undefined) {
            draft.slashItems = slashItems;
          }
          break;
        }
        case 'host/reviewCommentsUpdated': {
          draft.reviewComments = message.payload.comments ?? [];
          break;
        }
        case 'host/workspaceFiles': {
          draft.workspaceFiles = message.payload.files;
          break;
        }
        case 'host/telemetry': {
          if (message.payload.gitBranch !== undefined) {
            draft.gitBranch = message.payload.gitBranch;
          }
          if (message.payload.githubRepo !== undefined) {
            draft.githubRepo = message.payload.githubRepo;
          }
          if (message.payload.quota !== undefined) {
            draft.quota = message.payload.quota;
          }
          break;
        }
        case 'host/keepaliveStatus': {
          draft.keepaliveStatus = message.payload.status ?? null;
          break;
        }
        case 'host/slashItemsUpdated': {
          if (!message.payload.agentId || message.payload.agentId === draft.agentId) {
            draft.slashItems = message.payload.items ?? [];
          }
          break;
        }
        case 'host/settingsUpdated': {
          draft.settings = message.payload.settings;
          break;
        }
        case 'acp/sessionConfig': {
          if (
            !message.payload.sessionId ||
            !draft.activeSessionId ||
            draft.activeSessionId === message.payload.sessionId
          ) {
            draft.sessionConfig = message.payload.config;
          }
          break;
        }
        case 'acp/usageUpdate': {
          if (draft.activeSessionId === message.payload.sessionId) {
            draft.contextUsage = message.payload.usage;
            const key = `${draft.agentId}:${message.payload.sessionId}`;
            const drop = message.payload.usage.lastCacheDrop ?? null;
            if (!drop) {
              lastAttachedCacheDrop.delete(key);
            } else if (!isSameCacheDrop(lastAttachedCacheDrop.get(key), drop)) {
              lastAttachedCacheDrop.set(key, drop);
              const session = draft.sessions[message.payload.sessionId];
              if (session) {
                for (let i = session.turns.length - 1; i >= 0; i -= 1) {
                  if (session.turns[i].role === 'assistant') {
                    session.turns[i].cacheDrop = drop;
                    break;
                  }
                }
              }
            }
          }
          break;
        }
        case 'acp/connectionState': {
          draft.connectionState = message.payload.state;
          draft.connectionError = message.payload.error;
          break;
        }
        case 'acp/sessionCreated': {
          const { sessionId } = message.payload;
          const pendingKey = draft.activeSessionId?.startsWith('pending-')
            ? draft.activeSessionId
            : null;
          if (pendingKey && draft.sessions[pendingKey]) {
            const pending = draft.sessions[pendingKey];
            delete draft.sessions[pendingKey];
            draft.sessions[sessionId] = {
              ...pending,
              id: sessionId,
            };
            draft.sessionOrder = draft.sessionOrder.map((id) =>
              id === pendingKey ? sessionId : id
            );
          } else {
            ensureSessionBucket(draft, sessionId);
          }
          draft.activeSessionId = sessionId;
          break;
        }
        case 'acp/agentMessageChunk': {
          const session = ensureSessionBucket(draft, message.payload.sessionId);
          const turn = getOrCreateStreamingAssistantTurn(session);
          turn.text += message.payload.text;
          session.updatedAt = Date.now();
          break;
        }
        case 'acp/agentThoughtChunk': {
          const session = ensureSessionBucket(draft, message.payload.sessionId);
          const turn = getOrCreateStreamingAssistantTurn(session);
          turn.thought = (turn.thought ?? '') + message.payload.text;
          session.updatedAt = Date.now();
          break;
        }
        case 'acp/toolCall': {
          const session = ensureSessionBucket(draft, message.payload.sessionId);
          const existing = findMatchingToolCall(session.turns, message.payload);
          if (existing) {
            existing.toolCallId = message.payload.toolCallId || existing.toolCallId;
            existing.title = message.payload.title || existing.title;
            existing.kind = message.payload.kind ?? existing.kind;
            existing.status = message.payload.status ?? existing.status;
            existing.rawInput = message.payload.rawInput ?? existing.rawInput;
            existing.rawOutput = message.payload.rawOutput ?? existing.rawOutput;
            existing.locations = message.payload.locations ?? existing.locations;
            existing.diff = message.payload.diff ?? existing.diff;
          } else {
            const turn = getOrCreateStreamingAssistantTurn(session);
            turn.toolCalls ??= [];
            turn.toolCalls.push({ ...message.payload });
          }
          session.updatedAt = Date.now();
          break;
        }
        case 'acp/turnFinished': {
          const session = draft.sessions[message.payload.sessionId];
          if (session) {
            const last = session.turns[session.turns.length - 1];
            if (last && last.role === 'assistant') {
              last.isStreaming = false;
              last.stopReason = message.payload.stopReason;
              last.completedAt = Date.now();
            }
            session.updatedAt = Date.now();
          }
          finishedSessionIdToFlush = message.payload.sessionId;
          break;
        }
        case 'acp/error': {
          const targetSessionId = message.payload.sessionId ?? draft.activeSessionId;
          if (targetSessionId && draft.sessions[targetSessionId]) {
            const session = draft.sessions[targetSessionId];
            const last = session.turns[session.turns.length - 1];
            if (last && last.role === 'assistant' && last.isStreaming) {
              last.isStreaming = false;
              last.error = message.payload.message;
              last.completedAt = Date.now();
              finishedSessionIdToFlush = targetSessionId;
            } else {
              session.turns.push({
                id: `err-${Date.now()}`,
                role: 'assistant',
                text: '',
                error: message.payload.message,
                isStreaming: false,
                createdAt: Date.now(),
              });
            }
          } else {
            draft.connectionError = message.payload.message;
          }
          break;
        }
        default:
          break;
      }
  });
  if (finishedSessionIdToFlush) {
    flushNextQueuedForSession(finishedSessionIdToFlush);
  }
}

export function sendUserPrompt(
  text: string,
  options?: {
    mentions?: string[];
    reviewCommentIds?: string[];
    historyRefs?: HistorySessionRef[];
    images?: Array<ImageAttachment & { dataUrl: string }>;
  },
  explicitSessionId?: string
): void {
  const trimmed = text.trim();
  const attachedImages = options?.images ?? [];
  const reviewCommentIds = options?.reviewCommentIds ?? [];
  const historyRefs = options?.historyRefs ?? [];
  if (!trimmed && attachedImages.length === 0 && reviewCommentIds.length === 0) {
    return;
  }
  const displayText =
    trimmed ||
    (attachedImages.length > 0
      ? attachedImages.map((img) => img.token).join(' ')
      : `Review comments (${reviewCommentIds.length})`);
  const turnImages: ChatTurnImage[] | undefined =
    attachedImages.length > 0
      ? attachedImages.map((img) => ({
          id: img.id,
          token: img.token,
          mimeType: img.mimeType,
          dataUrl: img.dataUrl,
          name: img.name,
        }))
      : undefined;

  let sessionIdForSend: string | undefined;
  setState((draft) => {
      let sid = explicitSessionId ?? draft.activeSessionId;
      if (!sid) {
        sid = `pending-${++localDraftCounter}`;
        draft.activeSessionId = sid;
      }
      const session = ensureSessionBucket(draft, sid);
      if (session.turns.length === 0) {
        session.title = displayText.slice(0, 48);
      }
      session.turns.push({
        id: `user-${Date.now()}`,
        role: 'user',
        text: displayText,
        images: turnImages,
        ...(historyRefs.length > 0 ? { historyRefs } : {}),
        createdAt: Date.now(),
      });
      session.turns.push({
        id: `asst-${Date.now()}`,
        role: 'assistant',
        text: '',
        thought: '',
        toolCalls: [],
        isStreaming: true,
        createdAt: Date.now(),
      });
      session.updatedAt = Date.now();
      sessionIdForSend = sid.startsWith('pending-') ? undefined : sid;
  });

  postToExtension({
    type: 'acp/sendPrompt',
    payload: {
      sessionId: sessionIdForSend,
      text: trimmed,
      mentions: options?.mentions,
      reviewCommentIds: reviewCommentIds.length > 0 ? reviewCommentIds : undefined,
      historyRefs: historyRefs.length > 0 ? historyRefs : undefined,
      images:
        attachedImages.length > 0
          ? attachedImages.map(({ id, token, mimeType, data, name }) => ({
              id,
              token,
              mimeType,
              data,
              name,
            }))
          : undefined,
    },
  });
}

export function enqueueUserPrompt(
  text: string,
  options?: {
    mentions?: string[];
    reviewCommentIds?: string[];
    historyRefs?: HistorySessionRef[];
    images?: Array<ImageAttachment & { dataUrl: string }>;
  },
  front = false
): void {
  const trimmed = text.trim();
  const attachedImages = options?.images ?? [];
  const reviewCommentIds = options?.reviewCommentIds ?? [];
  const historyRefs = options?.historyRefs ?? [];
  const sid = state.activeSessionId;
  if (!sid || (!trimmed && attachedImages.length === 0 && reviewCommentIds.length === 0)) {
    return;
  }
  const item: QueuedPromptItem = {
    id: `queue-${Date.now()}-${++queuedPromptCounter}`,
    sessionId: sid,
    text: trimmed,
    mentions: options?.mentions && options.mentions.length > 0 ? [...options.mentions] : undefined,
    reviewCommentIds: reviewCommentIds.length > 0 ? [...reviewCommentIds] : undefined,
    historyRefs: historyRefs.length > 0 ? [...historyRefs] : undefined,
    images: attachedImages.length > 0 ? [...attachedImages] : undefined,
    createdAt: Date.now(),
  };
  setState((draft) => {
    if (front) {
      draft.queuedPrompts.unshift(item);
    } else {
      draft.queuedPrompts.push(item);
    }
  });
}

export function removeQueuedPrompt(id: string): void {
  setState((draft) => {
    const idx = draft.queuedPrompts.findIndex((item) => item.id === id);
    if (idx !== -1) {
      draft.queuedPrompts.splice(idx, 1);
    }
  });
}

export function steerQueuedPrompt(id: string): void {
  setState((draft) => {
    const idx = draft.queuedPrompts.findIndex((item) => item.id === id);
    if (idx > 0) {
      const [item] = draft.queuedPrompts.splice(idx, 1);
      draft.queuedPrompts.unshift(item);
    }
  });
  requestCancelTurn();
}

export function interruptAndSendPrompt(
  text: string,
  options?: {
    mentions?: string[];
    reviewCommentIds?: string[];
    historyRefs?: HistorySessionRef[];
    images?: Array<ImageAttachment & { dataUrl: string }>;
  }
): void {
  enqueueUserPrompt(text, options, true);
  requestCancelTurn();
}

export function requestNewSession(): void {
  postToExtension({ type: 'acp/newSession' });
}

export function requestSwitchAgent(agentId: AgentId, ensureConfig = false): void {
  postToExtension({
    type: 'acp/switchAgent',
    payload: { agentId, ensureConfig },
  });
}

export function requestSwitchSession(sessionId: string, agentId?: AgentId): void {
  postToExtension({
    type: 'acp/switchSession',
    payload: { sessionId, agentId },
  });
}

export function requestDeleteSession(sessionId: string, agentId?: AgentId): void {
  postToExtension({
    type: 'acp/deleteSession',
    payload: { sessionId, agentId },
  });
}

export function requestCancelTurn(): void {
  const sid = state.activeSessionId;
  if (!sid || sid.startsWith('pending-')) {
    return;
  }
  postToExtension({
    type: 'acp/cancelTurn',
    payload: { sessionId: sid },
  });
}

export function requestRefreshTelemetry(): void {
  postToExtension({ type: 'webview/refreshTelemetry' });
}

export function requestToggleKeepalivePause(): void {
  postToExtension({ type: 'keepalive/togglePause' });
}

export function requestRemoveReviewComment(id: string): void {
  postToExtension({ type: 'webview/removeReviewComment', payload: { id } });
}

export function requestClearReviewComments(): void {
  postToExtension({ type: 'webview/clearReviewComments' });
}

export function requestRevealReviewComment(id: string): void {
  postToExtension({ type: 'webview/revealReviewComment', payload: { id } });
}

export function requestSetConfigOption(configId: string, value: string): void {
  const sid = state.activeSessionId;
  postToExtension({
    type: 'acp/setConfigOption',
    payload: {
      sessionId: sid && !sid.startsWith('pending-') ? sid : undefined,
      configId,
      value,
    },
  });
}

export function getActiveSession(): ChatSessionState | undefined {
  return state.activeSessionId ? state.sessions[state.activeSessionId] : undefined;
}

export function isTurnStreaming(): boolean {
  const session = getActiveSession();
  if (!session || session.turns.length === 0) {
    return false;
  }
  const last = session.turns[session.turns.length - 1];
  return last.role === 'assistant' && Boolean(last.isStreaming);
}

export { state as chatState };

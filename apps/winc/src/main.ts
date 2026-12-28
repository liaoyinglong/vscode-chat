// Winc's native page renderer handles layout, text input and theme. This adapter
// speaks Winc's framed plugin protocol and the existing duneagent WebSocket RPC;
// it does not spawn an agent or duplicate the ACP/Pi implementation.
import { randomUUID } from 'node:crypto';
import { isAbsolute, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import type {
  DaemonClientMessage,
  DaemonRpcMethod,
  DaemonRpcRequestMap,
  DaemonRpcResponseMap,
  PersonalApprovalItem,
} from '@vscode-chat/shared/daemonProtocol';
import {
  formatReferencedSkillsBlock,
  type AcpConnectionState,
  type AgentId,
  type ContextUsageState,
  type HistorySessionRef,
  type KeepaliveSessionStatus,
  type PersistedSession,
  type PersistedTurn,
  type PersistedTurnSkillRef,
  type SessionConfigState,
  type SlashCommandItem,
  type UsageQuotaState,
} from '@vscode-chat/shared/protocol';
import {
  appendReference,
  assetKey,
  attachImage,
  formatPath,
  fromStoredImage,
  imageBlocks,
  inspectAttachment,
  makePrompt,
  removeReference,
  validatedImage,
  type PromptContentBlock,
  type WincImageAttachment,
} from './attachments.js';
import {
  DaemonClient,
  daemonUrl,
  type DaemonClientOptions,
  type DaemonEventEnvelope,
} from './daemonClient.js';
import {
  compactUsage,
  MAX_REVIEWS,
  pretty,
  projectPath,
  reviewFromEditor,
  reviewFromLine,
  reviewLocation,
  reviewText,
  skillContext,
  stableId,
  toolUpdate,
  type EditorSnapshot,
  type ReviewLineEvent,
  type WincReviewComment,
  type WincToolCall,
} from './format.js';

export { DaemonClient, daemonUrl, validatedImage };

const AGENTS: readonly AgentId[] = ['agy', 'pi'];
const AGENT_NAMES = ['Antigravity', 'Pi'] as const;
const MAX_FRAME = 4 * 1024 * 1024;
const PAGE = 'chat';

export interface DaemonClientLike {
  connect(): Promise<void>;
  send(message: DaemonClientMessage): void;
  rpc<M extends DaemonRpcMethod>(
    method: M,
    params: DaemonRpcRequestMap[M]
  ): Promise<DaemonRpcResponseMap[M]>;
  close(): void;
}

export interface WincTurn {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  thought?: string;
  toolCalls?: WincToolCall[];
  images?: PersistedTurn['images'];
  imagesPending?: boolean;
  isStreaming?: boolean;
  stopReason?: string;
  error?: string;
  createdAt?: number;
}

export interface WincSession {
  id: string;
  title?: string;
  turns?: WincTurn[];
  createdAt?: number;
  updatedAt?: number;
}

export interface PreparedPrompt {
  prompt: string | PromptContentBlock[];
  displayPrompt: string;
  skillRefs?: PersistedTurnSkillRef[];
  historyRefs?: HistorySessionRef[];
}

export interface QueuedPrompt {
  id: string;
  sessionId: string;
  agent: AgentId;
  workspace: string;
  payload: PreparedPrompt;
}

export interface ReviewDraft extends WincReviewComment {
  editing?: boolean;
}

export interface WincNode {
  type: string;
  id?: string;
  text?: string;
  source?: string;
  role?: string;
  muted?: boolean;
  primary?: boolean;
  disabled?: boolean;
  icon?: string;
  compact?: boolean;
  quiet?: boolean;
  fill?: boolean;
  tooltip?: string;
  direction?: 'row' | 'column';
  gap?: number;
  style?: string;
  align?: string;
  grow?: boolean;
  anchor?: string;
  drop?: boolean;
  maxHeight?: number;
  key?: string;
  width?: number;
  alt?: string;
  language?: string;
  multiline?: boolean;
  images?: boolean;
  files?: boolean;
  submit?: string;
  placeholder?: string;
  value?: string;
  children?: WincNode[];
}

export interface WincWorkspacePlace {
  path?: string | null;
  remote?: unknown;
}

export interface WincPickItem {
  label: string;
  detail?: string;
  action?: () => unknown;
}

export type HostRequestFn = (method: string, params: Record<string, unknown>) => Promise<Record<string, unknown> | null | undefined>;
export type SendPageFn = (method: string, data: Record<string, unknown>) => void;
export type OpenEditorFn = (selection: { agent: AgentId | null; sessionId: string | null }) => void;

const copyTurns = (turns: WincTurn[] = []): WincTurn[] =>
  turns.map((t) => ({ ...t, toolCalls: [...(t.toolCalls ?? [])] }));

const cap = (s: unknown, n = 24_000): string => String(s ?? '').slice(-n);

const excerpt = (s: unknown, n = 24_000): string => {
  const text = String(s ?? '');
  return text.length > n ? text.slice(0, n) + '\n… (preview truncated)' : text;
};

export class Chat {
  public sendPage: SendPageFn;
  private readonly makeClient: (options: DaemonClientOptions) => DaemonClientLike;
  public hostRequest: HostRequestFn;
  public readonly page: string;
  public openEditor: OpenEditorFn | null;
  public images: WincImageAttachment[] = [];
  public assets = new Set<string>();
  public nextAssets = new Map<string, WincImageAttachment>();
  private assetBytes = 0;
  private attachmentQueue: Promise<void> = Promise.resolve();
  private attaching = 0;
  private scope = 0;
  public expandedImages = new Set<string>();
  public expanded = new Set<string>();
  public actions = new Map<string, () => void>();
  public sessionConfig: SessionConfigState | null = null;
  public usage: ContextUsageState | null = null;
  public quota: UsageQuotaState | null = null;
  public keepalivePaused = false;
  public keepaliveStatus: KeepaliveSessionStatus | null = null;
  public slashCommands: SlashCommandItem[] = [];
  public reviewComments: WincReviewComment[] = [];
  public reviewOpen = false;
  public reviewDraft: ReviewDraft | null = null;
  public reviewDiffs: Map<number, { path: string }>;
  public historyRefs: HistorySessionRef[] = [];
  public queue: QueuedPrompt[] = [];
  public queuePaused = false;
  public queueTimer: ReturnType<typeof setTimeout> | null = null;
  public backendState: AcpConnectionState = 'disconnected';
  public approvals: PersonalApprovalItem[] = [];
  public approvalLoaded = false;
  private slashQuery = '';
  public tab: number | null = null;
  public cwd: string | null = null;
  public agent: AgentId | null = null;
  public workspaceKey: string | null = null;
  public sessions: WincSession[] = [];
  public sessionId: string | null = null;
  public turns: WincTurn[] = [];
  public draft = '';
  public status: 'disconnected' | 'connecting' | 'connected' = 'disconnected';
  public error = '';
  public busy = false;
  public sending = false;
  public loading = false;
  public client: DaemonClientLike | null = null;
  public panelId = randomUUID();
  private epoch = 0;
  private renderTimer: ReturnType<typeof setTimeout> | null = null;
  public inputVersion = 0;

  constructor(
    sendPage: SendPageFn,
    makeClient: (options: DaemonClientOptions) => DaemonClientLike = (options) => new DaemonClient(options),
    hostRequest: HostRequestFn = async () => {
      throw new Error('Winc request unavailable.');
    },
    page: string = PAGE,
    openEditor: OpenEditorFn | null = null,
    reviewDiffs: Map<number, { path: string }> = new Map()
  ) {
    this.sendPage = sendPage;
    this.makeClient = makeClient;
    this.hostRequest = hostRequest;
    this.page = page;
    this.openEditor = openEditor;
    this.reviewDiffs = reviewDiffs;
  }

  emit(method: string, data: Record<string, unknown>): void {
    if (this.tab !== null) this.sendPage(method, { page: this.page, tab: this.tab, ...data });
  }

  resetConnection(): void {
    ++this.epoch;
    this.client?.close();
    this.client = null;
    this.workspaceKey = null;
    this.status = 'disconnected';
    this.loading = this.busy = this.sending = false;
    if (this.renderTimer) clearTimeout(this.renderTimer);
    this.renderTimer = null;
    if (this.queueTimer) clearTimeout(this.queueTimer);
    this.queueTimer = null;
    if (this.queue.length) this.queuePaused = true;
  }

  workspace(place: WincWorkspacePlace | null | undefined): void {
    const path = typeof place?.path === 'string' && isAbsolute(place.path) && !place.remote ? place.path : null;
    if (path === this.cwd) return;
    this.resetConnection();
    if (this.cwd !== null) this.reviewDiffs.clear();
    this.cwd = path;
    this.sessionId = null;
    this.sessions = [];
    this.turns = [];
    this.draft = '';
    this.images = [];
    this.expandedImages.clear();
    this.expanded.clear();
    this.sessionConfig = this.usage = this.quota = this.keepaliveStatus = null;
    this.approvals = [];
    this.approvalLoaded = false;
    this.slashCommands = [];
    this.reviewComments = [];
    this.reviewDraft = null;
    this.reviewOpen = false;
    this.historyRefs = [];
    this.queue = [];
    this.queuePaused = false;
    this.slashQuery = '';
    this.attaching = 0;
    this.attachmentQueue = Promise.resolve();
    ++this.scope;
    ++this.inputVersion;
    this.error = '';
    if (this.tab !== null) {
      this.render();
      if (path) void this.connect();
    }
  }

  subscribe(): void {
    if (!this.client || !this.cwd || !this.agent) return;
    this.client.send({
      type: 'subscribe',
      clientPanelId: this.panelId,
      cwd: this.cwd,
      agentId: this.agent,
      sessionId: this.sessionId,
      unreadCount: 0,
    });
  }

  async connect(agent: AgentId | null = this.agent, resume: string | null = this.sessionId): Promise<void> {
    if (!this.cwd || this.tab === null) {
      this.render();
      return;
    }
    this.resetConnection();
    const generation = this.epoch;
    this.status = 'connecting';
    this.error = '';
    this.loading = true;
    this.render();
    const client = this.makeClient({
      onEvent: (msg) => {
        if (this.epoch === generation) this.event(msg);
      },
      onClose: () => {
        if (this.epoch !== generation) return;
        this.status = 'disconnected';
        this.loading = this.busy = this.sending = false;
        if (this.queue.length) this.queuePaused = true;
        this.error = 'Connection closed. Retry to resume; prompts are never automatically resent.';
        this.render();
      },
    });
    this.client = client;
    try {
      await client.connect();
      const data = await client.rpc('workspace/init', {
        cwd: this.cwd,
        ...(agent ? { agentId: agent } : {}),
      });
      if (this.epoch !== generation) return;
      this.workspaceKey = data.workspaceKey;
      this.agent = AGENTS.includes(data.agentId) ? data.agentId : 'agy';
      this.sessions = Array.isArray(data.sessions) ? (data.sessions as unknown as WincSession[]) : [];
      this.backendState = data.connectionState || 'disconnected';
      this.sessionConfig = data.sessionConfig ?? null;
      this.slashCommands = data.slashCommands ?? [];
      this.keepalivePaused = Boolean(data.keepalivePaused);
      this.usage = this.quota = this.keepaliveStatus = null;
      if (data.connectionError) this.error = cap(data.connectionError, 500);
      this.sessionId = null;
      this.turns = [];
      this.status = 'connected';
      this.loading = false;
      this.subscribe();
      if (resume) await this.load(resume);
    } catch (err) {
      if (this.epoch !== generation) return;
      client.close();
      this.client = null;
      this.status = 'disconnected';
      this.loading = false;
      this.error = cap(err instanceof Error ? err.message : String(err), 500);
    }
    this.render();
  }

  async request<M extends DaemonRpcMethod>(
    method: M,
    params: Record<string, unknown> = {}
  ): Promise<DaemonRpcResponseMap[M]> {
    if (this.status !== 'connected' || !this.client) throw new Error('Connect to Dune first.');
    return this.client.rpc(method, {
      cwd: this.cwd,
      agentId: this.agent,
      ...params,
    } as DaemonRpcRequestMap[M]);
  }

  async load(id: string | null): Promise<void> {
    if (!id || this.loading || this.busy || this.sending) return;
    const generation = this.epoch;
    this.loading = true;
    this.error = '';
    this.render();
    try {
      const data = await this.request('sessions/load', { sessionId: id });
      if (generation !== this.epoch) return;
      if (!data.session) throw new Error('Session is unavailable.');
      this.sessionId = data.session.id;
      this.turns = copyTurns(data.session.turns as unknown as WincTurn[]);
      this.sessionConfig = data.sessionConfig ?? null;
      this.usage = data.usage ?? null;
      this.keepaliveStatus = data.keepaliveStatus ?? null;
      this.slashCommands = data.slashCommands ?? this.slashCommands;
      this.busy = this.turns.some((t) => t.isStreaming);
      this.subscribe();
    } catch (err) {
      if (generation === this.epoch) this.error = cap(err instanceof Error ? err.message : String(err), 500);
    } finally {
      if (generation === this.epoch) {
        this.loading = false;
        this.render();
      }
    }
  }

  async create(): Promise<WincSession> {
    const generation = this.epoch;
    const data = await this.request('sessions/create');
    if (generation !== this.epoch) throw new Error('Session creation superseded.');
    this.sessionConfig = data.sessionConfig ?? this.sessionConfig;
    this.slashCommands = data.slashCommands ?? this.slashCommands;
    this.usage = this.keepaliveStatus = null;
    return data.session as unknown as WincSession;
  }

  async newSession(): Promise<void> {
    if (this.loading || this.busy || this.sending) return;
    const generation = this.epoch;
    this.loading = true;
    this.error = '';
    this.render();
    try {
      const session = await this.create();
      if (generation !== this.epoch) return;
      this.useSession(session);
    } catch (err) {
      if (generation === this.epoch) this.error = cap(err instanceof Error ? err.message : String(err), 500);
    } finally {
      if (generation === this.epoch) {
        this.loading = false;
        this.render();
      }
    }
  }

  useSession(session: WincSession): void {
    if (!session?.id) throw new Error('Dune returned an invalid session.');
    this.sessions = [session, ...this.sessions.filter((s) => s.id !== session.id)];
    this.sessionId = session.id;
    this.turns = copyTurns(session.turns);
    if (this.queue.length) this.queuePaused = true;
    this.subscribe();
  }

  setDraft(text: string): void {
    this.draft = text;
    this.emit('winc/setInput', { id: `prompt-${this.inputVersion}`, value: text });
  }

  retainImages(): void {
    this.images = this.images.filter((i) => this.draft.includes(i.token));
  }

  addImage(image: Parameters<typeof attachImage>[2]): void {
    const item = attachImage(this.images, this.draft, image);
    this.images.push(item);
    this.setDraft(appendReference(this.draft, item.token));
    this.render();
  }

  enqueuePaths(paths: unknown, scope = this.scope): Promise<void> {
    if (scope !== this.scope || !Array.isArray(paths) || !this.cwd || this.tab === null) {
      return Promise.resolve();
    }
    const local = [...new Set(paths)].slice(0, 32) as string[];
    this.attaching++;
    this.render();
    const queue = this.attachmentQueue
      .then(async () => {
        for (const path of local) {
          if (scope !== this.scope) return;
          try {
            const item = await inspectAttachment(path);
            if (scope !== this.scope) return;
            if (item.image) this.addImage(item.image);
            else this.setDraft(appendReference(this.draft, formatPath(item.path)));
          } catch (err) {
            if (scope === this.scope) this.error = cap(err instanceof Error ? err.message : String(err), 500);
          }
        }
      })
      .finally(() => {
        if (scope === this.scope) {
          this.attaching--;
          this.render();
        }
      });
    this.attachmentQueue = queue;
    return queue;
  }

  async chooseAttachments(): Promise<void> {
    const scope = this.scope;
    try {
      const response = await this.hostRequest('winc/chooseFile', {
        title: 'Attach files or images',
        multiple: true,
      });
      if (scope === this.scope) await this.enqueuePaths(response?.paths ?? []);
    } catch (err) {
      if (scope === this.scope) {
        this.error = cap(err instanceof Error ? err.message : String(err), 500);
        this.render();
      }
    }
  }

  removeImage(token: string): void {
    this.images = this.images.filter((i) => i.token !== token);
    this.expandedImages.clear();
    this.setDraft(removeReference(this.draft, token));
    this.render();
  }

  imageNode(image: WincImageAttachment, width = 132): WincNode {
    const key = stableId(this.panelId, assetKey(image));
    if (!this.nextAssets.has(key)) {
      if (this.nextAssets.size >= 24 || this.assetBytes + image.size > 24_000_000) {
        return { type: 'text', text: image.name || image.token || 'Image attachment (preview limit)', muted: true };
      }
      this.assetBytes += image.size;
      this.nextAssets.set(key, image);
    }
    return { type: 'image', key, width, alt: image.name || image.token || 'Attachment' };
  }

  imageRows(images: WincImageAttachment[], editable = false, context = 'draft'): WincNode[] {
    return images.slice(0, 8).flatMap((image) => {
      const key = stableId(context, image.token, assetKey(image));
      return [
        {
          type: 'box',
          direction: 'row',
          gap: 8,
          children: [
            this.imageNode(image, this.expandedImages.has(key) ? 300 : editable ? 88 : 128),
            {
              type: 'box',
              gap: 4,
              children: [
                { type: 'text', text: cap(image.token || image.name || 'Image', 80), role: 'metadata' },
                {
                  type: 'box',
                  direction: 'row',
                  gap: 4,
                  children: [
                    {
                      type: 'button',
                      id: `image-view:${key}`,
                      text: this.expandedImages.has(key) ? 'Shrink' : 'Preview',
                      icon: 'winc:preview',
                      compact: true,
                      quiet: true,
                      tooltip: this.expandedImages.has(key) ? 'Shrink' : 'Preview',
                    },
                    ...(editable
                      ? [
                          {
                            type: 'button',
                            id: `image-remove:${image.token}`,
                            text: 'Remove',
                            icon: 'winc:delete',
                            compact: true,
                            quiet: true,
                            tooltip: 'Remove attachment',
                          },
                        ]
                      : []),
                  ],
                },
              ],
            },
          ],
        },
      ];
    });
  }

  async send(value: string = this.draft): Promise<void> {
    if (this.loading || this.sending || this.status !== 'connected') return;
    if (this.busy) {
      this.queuePrompt(value);
      return;
    }
    if (this.reviewDraft) {
      this.error = 'Save or cancel the review comment before sending.';
      this.render();
      return;
    }
    if (!String(value).trim() && !this.attaching && !this.reviewComments.length) return;
    // Disable the composer for this submission while already-requested file
    // reads settle, so a dropped image can never accidentally be omitted.
    if (value !== this.draft) this.draft = String(value);
    const generation = this.epoch;
    this.expanded.delete('approvals');
    this.busy = this.sending = true;
    this.error = '';
    this.render();
    try {
      await this.attachmentQueue;
      if (generation !== this.epoch) return;
      const prompt = this.draft.trim() || (this.reviewComments.length ? 'Please address these review comments.' : '');
      if (!prompt) {
        this.busy = false;
        this.sending = false;
        this.render();
        return;
      }
      const attached = imageBlocks(prompt, this.images);
      const prepared = this.preparePrompt(prompt, attached);
      if (!this.sessionId) {
        const session = await this.create();
        if (generation !== this.epoch) return;
        this.useSession(session);
      }
      const sent = await this.request('prompt/send', { sessionId: this.sessionId, ...prepared });
      if (generation !== this.epoch) return;
      if (!sent?.ok) throw new Error('Dune did not accept the prompt.');
      // The daemon broadcasts userTurnAppended before acknowledging the send.
      // Clear only this submission, not a draft typed while the request was pending.
      if (this.draft.trim() === prompt) {
        this.draft = '';
        this.images = [];
        this.expandedImages.clear();
        ++this.inputVersion;
      }
      this.reviewComments = [];
      this.reviewOpen = false;
      this.historyRefs = [];
    } catch (err) {
      if (generation !== this.epoch) return;
      this.error = cap(err instanceof Error ? err.message : String(err), 500);
      this.busy = false;
    } finally {
      if (generation === this.epoch) this.sending = false;
    }
    this.render();
  }

  async cancel(): Promise<void> {
    if (!this.busy || !this.sessionId || this.loading) return;
    const generation = this.epoch;
    if (this.queue.length) this.queuePaused = true;
    try {
      await this.request('prompt/cancel', { sessionId: this.sessionId });
    } catch (err) {
      if (generation === this.epoch) {
        this.error = cap(err instanceof Error ? err.message : String(err), 500);
        this.render();
      }
    }
  }

  event(msg: DaemonEventEnvelope): void {
    if (msg.workspaceKey !== this.workspaceKey || msg.agentId !== this.agent) return;
    const { type, payload } = msg.event ?? ({} as DaemonEventEnvelope['event']);
    if (type === 'daemon/sessionsUpdated' && Array.isArray(payload.sessions)) {
      this.sessions = payload.sessions as unknown as WincSession[];
      const session = this.sessions.find((s) => s.id === this.sessionId);
      if (session) {
        this.turns = copyTurns(session.turns);
        this.busy = this.sending || this.turns.some((t) => t.isStreaming);
      }
      if (!this.busy && !this.sending && this.queue.length && !this.queuePaused) {
        if (this.queueTimer) clearTimeout(this.queueTimer);
        this.queueTimer = setTimeout(() => void this.sendQueued(), 150);
      }
      this.render();
      return;
    }
    if (type === 'acp/connectionState') {
      this.backendState = payload.state || 'disconnected';
      if (payload.error) this.error = cap(payload.error, 500);
      this.render();
      return;
    }
    if (type === 'acp/availableCommands') {
      this.slashCommands = payload.items ?? [];
      this.render();
      return;
    }
    if (type === 'acp/sessionConfig' && (!payload.sessionId || payload.sessionId === this.sessionId)) {
      this.sessionConfig = payload.config ?? null;
      this.render();
      return;
    }
    if (type === 'daemon/quotaUpdated') {
      const quotas = Object.values(payload.quotas ?? {}).filter((q): q is UsageQuotaState => Boolean(q));
      this.quota = quotas.find((q) => q.groupName === this.quota?.groupName) ?? quotas[0] ?? this.quota;
      this.render();
      return;
    }
    if (!('sessionId' in payload) || payload.sessionId !== this.sessionId || !this.sessionId) return;
    if (type === 'acp/usageUpdate') {
      this.usage = payload.usage;
      this.scheduleRender();
      return;
    }
    if (type === 'daemon/keepaliveStatus') {
      this.keepaliveStatus = payload.status;
      this.render();
      return;
    }
    if (type === 'daemon/keepaliveCapped') {
      this.error = 'Keep-alive reached its limit.';
      this.render();
      return;
    }

    if (type === 'daemon/userTurnAppended') {
      // This broadcast carries only display text, not the image bytes or the
      // sender's panel ID. A queued prompt or another view can reuse the same
      // image token as our current draft. Never guess its thumbnail from local
      // attachments; use the daemon's authoritative persisted turn instead.
      this.turns.push({
        id: randomUUID(),
        role: 'user',
        text: payload.prompt,
        createdAt: payload.timestamp,
        imagesPending: /\[#image\d+\]/.test(payload.prompt ?? ''),
      });
      this.busy = true;
    } else if (type === 'acp/agentMessageChunk' || type === 'acp/agentThoughtChunk' || type === 'acp/toolCall') {
      let turn = this.turns.at(-1);
      if (!turn || turn.role !== 'assistant' || !turn.isStreaming) {
        turn = { id: randomUUID(), role: 'assistant', text: '', thought: '', toolCalls: [], isStreaming: true };
        this.turns.push(turn);
      }
      if (type === 'acp/agentMessageChunk') turn.text = cap(turn.text + payload.text, 250_000);
      if (type === 'acp/agentThoughtChunk') turn.thought = cap((turn.thought ?? '') + payload.text, 100_000);
      if (type === 'acp/toolCall') {
        const tools = (turn.toolCalls ??= []);
        const index = tools.findIndex((t) => t.toolCallId === payload.toolCallId);
        const tool = toolUpdate(index >= 0 ? tools[index] : null, payload);
        if (index >= 0) tools[index] = tool;
        else tools.push(tool);
      }
      this.busy = true;
    } else if (type === 'acp/turnFinished' || type === 'acp/error') {
      this.busy = false;
      const turn = this.turns.at(-1);
      if (turn?.role === 'assistant') turn.isStreaming = false;
      if (type === 'acp/error') {
        this.error = cap(payload.message, 500);
        this.queuePaused = true;
      } else if (this.queue.length && !this.queuePaused) {
        this.queueTimer = setTimeout(() => void this.sendQueued(), 150);
      }
      this.render();
      return;
    } else return;
    this.scheduleRender();
  }

  scheduleRender(): void {
    if (this.renderTimer !== null) return;
    this.renderTimer = setTimeout(() => {
      this.renderTimer = null;
      this.render();
    }, 50);
  }

  preparePrompt(prompt: string, attached: WincImageAttachment[]): PreparedPrompt {
    const review = reviewText(this.reviewComments);
    const displayPrompt = [review, prompt].filter(Boolean).join('\n\n');
    const skillRefs = this.agent === 'agy' ? skillContext(prompt, this.slashCommands) : [];
    const instructions = skillRefs.length ? formatReferencedSkillsBlock(skillRefs) : '';
    const full = [displayPrompt, instructions].filter(Boolean).join('\n\n');
    return {
      prompt: makePrompt(prompt, attached, full),
      displayPrompt,
      ...(skillRefs.length ? { skillRefs } : {}),
      ...(this.historyRefs.length ? { historyRefs: this.historyRefs.slice() } : {}),
    };
  }

  async setOption(kind: 'model' | 'effort', value: string): Promise<void> {
    if (!value || this.loading || this.busy || this.sending) return;
    const generation = this.epoch;
    this.loading = true;
    this.error = '';
    this.render();
    try {
      if (!this.sessionId) this.useSession(await this.create());
      if (generation !== this.epoch) return;
      const configId = kind === 'model' ? this.sessionConfig?.modelConfigId : this.sessionConfig?.effortConfigId;
      if (!configId) throw new Error('The agent did not advertise this configuration option.');
      const data = await this.request('config/setOption', { sessionId: this.sessionId, configId, value });
      if (generation === this.epoch) {
        this.sessionConfig = data.sessionConfig ?? this.sessionConfig;
        this.quota = null;
      }
    } catch (err) {
      if (generation === this.epoch) this.error = cap(err instanceof Error ? err.message : String(err), 500);
    } finally {
      if (generation === this.epoch) {
        this.loading = false;
        this.render();
      }
    }
  }

  async refreshQuota(): Promise<void> {
    if (!this.client || !this.cwd) return;
    const generation = this.epoch;
    try {
      const data = await this.client.rpc('quota/get', {
        cwd: this.cwd,
        ...(this.sessionConfig?.modelId ? { modelId: this.sessionConfig.modelId } : {}),
        force: true,
      });
      if (generation === this.epoch) this.quota = data.quota;
    } catch (err) {
      if (generation === this.epoch) this.error = cap(err instanceof Error ? err.message : String(err), 500);
    }
    this.render();
  }

  async toggleKeepalive(): Promise<void> {
    if (!this.client || !this.cwd) return;
    const generation = this.epoch;
    try {
      const data = await this.client.rpc('keepalive/togglePause', {
        cwd: this.cwd,
        paused: !this.keepalivePaused,
      });
      if (generation === this.epoch) this.keepalivePaused = Boolean(data.paused);
    } catch (err) {
      if (generation === this.epoch) this.error = cap(err instanceof Error ? err.message : String(err), 500);
    }
    this.render();
  }

  async syncSessions(): Promise<void> {
    if (this.busy || this.loading || this.sending) return;
    const generation = this.epoch;
    this.loading = true;
    this.render();
    try {
      const result = await this.request('sessions/sync');
      if (generation === this.epoch) {
        this.sessions = (result.sessions as unknown as WincSession[]) ?? this.sessions;
      }
    } catch (err) {
      if (generation === this.epoch) this.error = cap(err instanceof Error ? err.message : String(err), 500);
    } finally {
      if (generation === this.epoch) {
        this.loading = false;
        this.render();
      }
    }
  }

  async pickHistory(reference = false): Promise<void> {
    if (this.busy || this.loading || this.sending || !this.client || !this.cwd) return;
    const generation = this.epoch;
    try {
      const { sessions = [] } = await this.client.rpc('sessions/listAll', { cwd: this.cwd });
      if (generation !== this.epoch) return;
      const options = sessions.slice(0, 150);
      if (!options.length) {
        this.error = 'No historical sessions.';
        this.render();
        return;
      }
      const chosen = await this.hostRequest('winc/showPick', {
        title: reference ? 'Reference history' : 'Open session history',
        items: options.map((s) => ({
          label: cap(s.title || s.sessionId, 130),
          detail: `${s.agentId} · ${s.turnCount ?? 0} turns`,
        })),
      });
      if (generation !== this.epoch || !Number.isInteger(chosen?.index)) return;
      const session = options[chosen!.index as number];
      if (!session || !AGENTS.includes(session.agentId)) return;
      if (reference) {
        if (!this.historyRefs.some((x) => x.sessionId === session.sessionId && x.agentId === session.agentId)) {
          this.historyRefs.push({
            sessionId: session.sessionId,
            agentId: session.agentId,
            title: session.title || session.sessionId,
          });
        }
        this.render();
      } else if (session.agentId === this.agent) await this.load(session.sessionId);
      else await this.connect(session.agentId, session.sessionId);
    } catch (err) {
      if (generation === this.epoch) {
        this.error = cap(err instanceof Error ? err.message : String(err), 500);
        this.render();
      }
    }
  }

  async deleteSession(): Promise<void> {
    if (!this.sessionId || this.busy || this.loading || this.sending) return;
    const generation = this.epoch;
    const sessionId = this.sessionId;
    try {
      const confirm = await this.hostRequest('winc/showPick', {
        title: 'Delete this session? This cannot be undone.',
        items: [{ label: 'Cancel' }, { label: 'Delete session' }],
        selected: 0,
      });
      if (generation !== this.epoch || this.sessionId !== sessionId || confirm?.index !== 1) return;
      const response = await this.request('sessions/delete', { sessionId });
      if (generation !== this.epoch) return;
      this.sessions =
        (response.sessions as unknown as WincSession[]) ?? this.sessions.filter((s) => s.id !== sessionId);
      this.sessionId = null;
      this.turns = [];
      this.usage = this.keepaliveStatus = null;
      this.subscribe();
      this.render();
    } catch (err) {
      if (generation === this.epoch) {
        this.error = cap(err instanceof Error ? err.message : String(err), 500);
        this.render();
      }
    }
  }

  async pickSlash(): Promise<void> {
    const generation = this.epoch;
    try {
      const commands = (await this.request('slashCommands/get')).commands ?? this.slashCommands;
      if (generation !== this.epoch) return;
      this.slashCommands = commands;
      if (!commands.length) {
        this.error = 'No slash commands advertised.';
        this.render();
        return;
      }
      const options = commands.slice(0, 150);
      const chosen = await this.hostRequest('winc/showPick', {
        title: 'Commands and skills',
        items: options.map((s) => ({
          label: '/' + String(s.name || '').replace(/^\//, ''),
          detail: cap(s.description, 300),
        })),
      });
      if (generation !== this.epoch || !Number.isInteger(chosen?.index)) return;
      const item = options[chosen!.index as number];
      if (item) this.setDraft(appendReference(this.draft, item.insertText || '/' + item.name.replace(/^\//, '')));
      this.render();
    } catch (err) {
      if (generation === this.epoch) {
        this.error = cap(err instanceof Error ? err.message : String(err), 500);
        this.render();
      }
    }
  }

  slashSuggestions(): SlashCommandItem[] {
    const match = /(?:^|\s)\/([\w.-]*)$/.exec(this.draft);
    if (!match) return [];
    const query = match[1].toLowerCase();
    return this.slashCommands
      .filter((s) => String(s.name || '').replace(/^\//, '').toLowerCase().startsWith(query))
      .slice(0, 5);
  }

  insertSlash(item: SlashCommandItem): void {
    const inserted = item.insertText || '/' + item.name.replace(/^\//, '');
    this.setDraft(this.draft.replace(/(^|\s)\/[\w.-]*$/, (_, gap: string) => gap + inserted + ' '));
    this.render();
  }

  projectApproval(item: PersonalApprovalItem | null | undefined): boolean {
    const normal = (value: unknown): string | null => {
      if (typeof value !== 'string') return null;
      const result = value.replace(/\\/g, '/').replace(/\/+$/, '') || '/';
      return process.platform === 'win32' ? result.toLowerCase() : result;
    };
    return item?.kind === 'project_session_dispatch' && normal(item.payload?.workspaceCwd) === normal(this.cwd);
  }

  async refreshApprovals(): Promise<void> {
    if (!this.client) return;
    const scope = this.scope;
    const generation = this.epoch;
    try {
      // This is the daemon's personal-agent project dispatch queue, not ACP's
      // session/request_permission (which the daemon handles internally).
      const result = await this.client.rpc('personalAgent/get', {});
      if (scope !== this.scope || generation !== this.epoch) return;
      this.approvals = (result.approvals ?? []).filter((i) => this.projectApproval(i));
      this.approvalLoaded = true;
      this.expanded.add('approvals');
      this.render();
    } catch (err) {
      if (scope === this.scope) {
        this.error = cap(err instanceof Error ? err.message : String(err), 500);
        this.render();
      }
    }
  }

  async decideApproval(item: PersonalApprovalItem, decision: 'approve' | 'reject'): Promise<void> {
    if (!this.client) return;
    const scope = this.scope;
    const generation = this.epoch;
    if (!this.projectApproval(item) || item.status !== 'pending') return;
    if (decision === 'approve' && String(item.payload?.prompt ?? '').length > 50_000) {
      this.error = 'Approval is too large to review safely here; use Dune dashboard.';
      this.render();
      return;
    }
    try {
      const confirm = await this.hostRequest('winc/showPick', {
        title: `${decision === 'approve' ? 'Approve' : 'Reject'} project dispatch: ${cap(item.title, 80)}`,
        items: [
          { label: 'Cancel' },
          {
            label: decision === 'approve' ? 'Approve and dispatch' : 'Reject',
            detail: cap(item.summary || item.payload?.prompt, 300),
          },
        ],
      });
      if (scope !== this.scope || generation !== this.epoch || confirm?.index !== 1) return;
      // Never force a conflicting dispatch or approve an unrelated workspace.
      const result = await this.client.rpc('personalAgent/approvals/decide', {
        id: item.id,
        decision,
        force: false,
      });
      if (scope !== this.scope || generation !== this.epoch) return;
      if (result.conflictWarning) this.error = cap(result.conflictWarning, 500);
      const updated = result.approval;
      if (updated?.id === item.id) this.approvals = this.approvals.map((i) => (i.id === item.id ? updated : i));
      this.render();
    } catch (err) {
      if (scope === this.scope) {
        this.error = cap(err instanceof Error ? err.message : String(err), 500);
        this.render();
      }
    }
  }

  async addReview(): Promise<void> {
    const generation = this.epoch;
    try {
      // Only request editor contents in response to this explicit user action.
      const editor = (await this.hostRequest('winc/getEditor', { text: true })) as EditorSnapshot | null;
      if (generation !== this.epoch) return;
      const result = await this.hostRequest('winc/showInput', {
        title: 'Review comment for selected code',
        placeholder: 'Describe the change you want',
      });
      const comment = typeof result?.value === 'string' ? result.value : '';
      if (generation !== this.epoch || !comment.trim()) return;
      const item = reviewFromEditor(editor, comment);
      item.path = projectPath(this.cwd, item.path);
      if (this.reviewComments.length >= MAX_REVIEWS) {
        throw new Error('Send or remove existing review comments first.');
      }
      this.reviewComments.push({ ...item, id: randomUUID() });
      this.reviewOpen = true;
      this.render();
    } catch (err) {
      if (generation === this.epoch) {
        this.error = cap(err instanceof Error ? err.message : String(err), 500);
        this.render();
      }
    }
  }

  openReview(): void {
    this.reviewOpen = !this.reviewOpen;
    this.expanded.delete('approvals');
    this.render();
  }

  lineReview(event: ReviewLineEvent): void {
    if (this.page !== PAGE || !this.reviewOpen || this.sending || this.loading) return;
    try {
      const item = reviewFromLine(this.cwd, event, this.reviewDiffs);
      if (this.reviewDraft) {
        this.error = 'Save or cancel the current comment first.';
        this.render();
        return;
      }
      if (this.reviewComments.length >= MAX_REVIEWS) {
        throw new Error('Send or remove existing review comments first.');
      }
      this.reviewDraft = { ...item, id: randomUUID(), editing: false };
      this.error = '';
    } catch (err) {
      this.error = cap(err instanceof Error ? err.message : String(err), 500);
    }
    this.render();
    if (this.reviewDraft) {
      void this.hostRequest('winc/focus', {
        page: this.page,
        tab: this.tab,
        id: `review-draft:${this.reviewDraft.id}`,
        at: 'end',
      }).catch(() => {});
    }
  }

  editReview(item: WincReviewComment): void {
    if (this.sending || this.reviewDraft) return;
    this.reviewDraft = { ...item, editing: true };
    this.render();
    void this.hostRequest('winc/focus', {
      page: this.page,
      tab: this.tab,
      id: `review-draft:${item.id}`,
      at: 'end',
    }).catch(() => {});
  }

  saveReview(): void {
    const item = this.reviewDraft;
    if (!item || this.sending) return;
    if (!item.comment.trim()) {
      this.error = 'Enter a comment before saving.';
      this.render();
      return;
    }
    const saved: WincReviewComment = {
      id: item.id,
      path: item.path,
      startLine: item.startLine,
      endLine: item.endLine,
      codeSnippet: item.codeSnippet,
      comment: cap(item.comment.trim(), 2000),
      anchor: item.anchor,
    };
    if (item.editing) this.reviewComments = this.reviewComments.map((x) => (x.id === item.id ? saved : x));
    else if (this.reviewComments.length < MAX_REVIEWS) this.reviewComments.push(saved);
    this.reviewDraft = null;
    this.error = '';
    this.render();
  }

  async jumpReview(item: WincReviewComment): Promise<void> {
    try {
      if (item.anchor) {
        await this.hostRequest('winc/revealReviewLine', { ...item.anchor });
      } else {
        this.sendPage('winc/openFile', { path: item.path, line: item.startLine, column: 1, view: 'text' });
      }
    } catch {
      this.error = 'The original source changed or closed. The captured review snapshot is preserved.';
      this.render();
    }
  }

  queuePrompt(value: string = this.draft): void {
    if (!this.sessionId || !this.agent || !this.cwd || this.attaching || this.sending || this.status !== 'connected') {
      return;
    }
    if (this.reviewDraft) {
      this.error = 'Save or cancel the review comment before sending.';
      this.render();
      return;
    }
    const text = String(value).trim() || (this.reviewComments.length ? 'Please address these review comments.' : '');
    if (!text || this.queue.length >= 10) return;
    this.queue.push({
      id: randomUUID(),
      sessionId: this.sessionId,
      agent: this.agent,
      workspace: this.cwd,
      payload: this.preparePrompt(text, imageBlocks(text, this.images)),
    });
    this.draft = '';
    this.images = [];
    this.reviewComments = [];
    this.reviewOpen = false;
    this.historyRefs = [];
    ++this.inputVersion;
    this.render();
  }

  async sendQueued(): Promise<void> {
    if (this.busy || this.sending || this.loading || this.status !== 'connected') return;
    const first = this.queue[0];
    if (!first || first.sessionId !== this.sessionId || first.agent !== this.agent || first.workspace !== this.cwd) {
      if (first) {
        this.queuePaused = true;
        this.error = 'Queued prompts belong to another session. Switch back or remove them.';
        this.render();
      }
      return;
    }
    const generation = this.epoch;
    this.busy = this.sending = true;
    this.queuePaused = false;
    this.render();
    try {
      const sent = await this.request('prompt/send', { sessionId: first.sessionId, ...first.payload });
      if (generation === this.epoch) {
        if (!sent?.ok) throw new Error('Dune did not accept the queued prompt.');
        this.queue = this.queue.filter((q) => q.id !== first.id);
      }
    } catch (err) {
      if (generation === this.epoch) {
        // The daemon may have accepted the request before disconnecting; do not retry automatically.
        this.error = cap(err instanceof Error ? err.message : String(err), 500);
        this.queuePaused = true;
        this.busy = false;
      }
    } finally {
      if (generation === this.epoch) {
        this.sending = false;
        this.render();
      }
    }
  }

  action(id: string, fn: () => void): string {
    this.actions.set(id, fn);
    return id;
  }

  toggle(id: string): void {
    if (this.expanded.has(id)) this.expanded.delete(id);
    else this.expanded.add(id);
    this.render();
  }

  async showDiff(tool: Pick<WincToolCall, 'title' | 'diff'>): Promise<void> {
    try {
      const generation = this.epoch;
      const result = await this.hostRequest('winc/showDiff', {
        title: tool.diff?.path || tool.title || 'Agent change',
        left: { title: 'Before', text: tool.diff?.oldText ?? '' },
        right: { title: 'After', text: tool.diff?.newText ?? '' },
      });
      if (generation === this.epoch && Number.isSafeInteger(result?.tab) && tool.diff?.path) {
        this.reviewDiffs.set(result!.tab as number, { path: tool.diff.path });
        if (this.reviewDiffs.size > 100) {
          const oldest = this.reviewDiffs.keys().next().value;
          if (oldest !== undefined) this.reviewDiffs.delete(oldest);
        }
      }
    } catch (err) {
      this.error = cap(err instanceof Error ? err.message : String(err), 500);
      this.render();
    }
  }

  visibleSessions(): WincSession[] {
    const sessions = this.sessions.slice(0, 100);
    if (this.sessionId && !sessions.some((s) => s.id === this.sessionId)) {
      const current = this.sessions.find((s) => s.id === this.sessionId);
      if (current) sessions.push(current);
    }
    return sessions;
  }

  // Native quick-pick menus keep secondary actions out of the conversation.
  async pickAction(title: string, items: WincPickItem[], selectedIndex = 0): Promise<void> {
    const generation = this.epoch;
    const sessionId = this.sessionId;
    try {
      if (!items.length) return;
      const selected = await this.hostRequest('winc/showPick', {
        title,
        selected: Math.max(0, selectedIndex),
        items: items.map(({ label, detail }) => ({ label, ...(detail ? { detail } : {}) })),
      });
      if (generation !== this.epoch || sessionId !== this.sessionId || !Number.isInteger(selected?.index)) return;
      await items[selected!.index as number]?.action?.();
    } catch (err) {
      if (generation === this.epoch) {
        this.error = cap(err instanceof Error ? err.message : String(err), 500);
        this.render();
      }
    }
  }

  async pickSession(): Promise<void> {
    if (this.busy || this.sending || this.loading) return;
    const sessions = this.visibleSessions();
    await this.pickAction(
      'Chat sessions',
      [
        { label: '+ New chat', action: () => this.newSession() },
        ...sessions.map((s) => ({
          label: s.title || s.id,
          detail: s.id === this.sessionId ? 'Current session' : 'Open session',
          action: () => this.load(s.id),
        })),
        { label: 'Search all sessions…', action: () => this.pickHistory() },
      ],
      sessions.findIndex((s) => s.id === this.sessionId) + 1
    );
  }

  async pickModel(): Promise<void> {
    if (this.busy || this.sending || this.loading) return;
    const config = this.sessionConfig ?? {};
    const items: WincPickItem[] = [
      ...AGENTS.map((agent, i) => ({
        label: AGENT_NAMES[i],
        detail: agent === this.agent ? 'Agent · current' : 'Switch agent',
        action: () => (agent === this.agent ? undefined : this.connect(agent, null)),
      })),
      ...(config.availableModels ?? []).map((m) => ({
        label: m.name || m.value,
        detail: m.value === config.modelId ? 'Model · current' : 'Model',
        action: () => this.setOption('model', m.value),
      })),
      ...(config.availableEfforts ?? []).map((e) => ({
        label: e.name || e.value,
        detail: e.value === config.effortId ? 'Reasoning · current' : 'Reasoning',
        action: () => this.setOption('effort', e.value),
      })),
    ];
    await this.pickAction(
      'Agent, model and reasoning',
      items,
      items.findIndex((item) => item.detail === 'Model · current')
    );
  }

  async pickMore(): Promise<void> {
    const idle = !this.busy && !this.sending && !this.loading;
    await this.pickAction('Chat actions', [
      ...(this.page === PAGE && this.openEditor
        ? [{ label: 'Open in editor tab', action: () => this.openEditor?.({ agent: this.agent, sessionId: this.sessionId }) }]
        : []),
      ...(idle
        ? [
            { label: 'Search session history', action: () => this.pickHistory() },
            { label: 'Sync sessions', action: () => this.syncSessions() },
            { label: 'Commands and skills', action: () => this.pickSlash() },
            { label: 'Review selected editor code', action: () => this.addReview() },
            { label: 'Reference another session', action: () => this.pickHistory(true) },
          ]
        : []),
      { label: 'Usage, quota and keep-alive', action: () => this.pickUsage() },
      { label: 'Project approvals', action: () => this.refreshApprovals() },
      ...(idle
        ? [
            { label: 'Reconnect', action: () => this.connect() },
            ...(this.sessionId ? [{ label: 'Delete current session…', action: () => this.deleteSession() }] : []),
          ]
        : []),
    ]);
  }

  async pickUsage(): Promise<void> {
    const lines = compactUsage(this.usage);
    const quotas = (this.quota?.windows ?? []).map((q) => ({
      label: q.label,
      detail: `${q.usedPercent}% used${q.resetsAt ? ' · ' + q.resetsAt : ''}`,
    }));
    await this.pickAction('Usage and quota', [
      ...(lines.length ? lines : ['No usage reported yet']).map((label) => ({ label })),
      ...quotas,
      ...(this.quota?.error ? [{ label: this.quota.error }] : []),
      {
        label: 'Refresh quota',
        action: async () => {
          const generation = this.epoch;
          await this.refreshQuota();
          if (generation === this.epoch) await this.pickUsage();
        },
      },
      {
        label: this.keepalivePaused ? 'Resume keep-alive' : 'Pause keep-alive',
        detail: this.keepaliveStatus
          ? `${this.keepaliveStatus.count ?? 0} pings · ${this.keepaliveStatus.enabled ? 'enabled' : 'off'}`
          : '',
        action: () => this.toggleKeepalive(),
      },
    ]);
  }

  async pickQueue(): Promise<void> {
    if (this.sending) return;
    await this.pickAction('Queued prompts', [
      ...(this.queuePaused && !this.busy ? [{ label: 'Send next queued prompt', action: () => this.sendQueued() }] : []),
      ...this.queue.map((q) => ({
        label: excerpt(q.payload.displayPrompt, 130),
        detail: 'Remove from queue',
        action: () => {
          if (!this.sending) {
            this.queue = this.queue.filter((x) => x.id !== q.id);
            this.render();
          }
        },
      })),
    ]);
  }

  nodes(): WincNode[] {
    this.actions.clear();
    const button = (id: string, text: string, primary = false, disabled = false): WincNode => ({
      type: 'button',
      id,
      text,
      primary,
      disabled,
    });
    const txt = (text: string, muted = false): WincNode => ({
      type: 'text',
      text,
      muted,
      ...(muted ? { role: 'metadata' } : {}),
    });
    const reading = (source: string): WincNode => ({ type: 'markdown', role: 'reading', source });
    const row = (children: WincNode[]): WincNode => ({ type: 'box', direction: 'row', gap: 6, children });
    const bind = (id: string, label: string, fn: () => void, disabled = false): WincNode =>
      button(this.action(id, fn), label, false, disabled);
    const disclosure = (id: string, label: string, fn: () => void): WincNode => ({
      ...bind(id, label, fn),
      quiet: true,
      tooltip: label,
    });
    const icon = (id: string, name: string, tooltip: string, primary = false, disabled = false): WincNode => ({
      ...button(id, tooltip, primary, disabled),
      icon: 'winc:' + name,
      compact: true,
      quiet: !primary,
      tooltip,
    });
    const picker = (id: string, label: string, tooltip: string, disabled = false): WincNode => ({
      ...button(id, label, false, disabled),
      fill: true,
      quiet: true,
      tooltip,
    });
    const nodes: WincNode[] = [];
    if (!this.cwd) {
      nodes.push({ type: 'heading', text: 'Dune Chat' }, txt('Open a local project folder to chat.', true));
      return nodes;
    }
    if (this.status !== 'connected') {
      nodes.push(
        { type: 'heading', text: 'Dune Chat' },
        txt(this.status === 'connecting' ? 'Connecting to duneagent…' : 'Dune disconnected.', true)
      );
      if (this.error) nodes.push(txt(this.error));
      nodes.push(button('retry', 'Retry', true, this.loading));
      return nodes;
    }
    const locked = this.busy || this.loading || this.sending;
    const model = this.sessionConfig ?? {};
    const current = this.sessions.find((s) => s.id === this.sessionId);
    const title = current?.title || (this.sessionId ? 'Chat' : 'New chat');
    const short = (value: unknown, n: number): string =>
      String(value ?? '').length > n ? String(value).slice(0, n - 1) + '…' : String(value ?? '');
    const usageText =
      this.usage?.contextWindow && this.usage.contextWindow > 0
        ? `Context ${Math.round((this.usage.usedTokens / this.usage.contextWindow) * 100)}%`
        : '';
    // One unobtrusive header row. No always-open settings or session controls.
    nodes.push(
      row([
        picker('session-menu', '▾ ' + short(title, 240), title + ' · Switch session', locked),
        icon('new', 'add', 'New chat', false, locked),
        icon('review-center', 'checklist', `Review Center · ${this.reviewComments.length} pending`, false, this.sending),
        icon('more', 'settings', 'Chat actions' + (usageText ? ' · ' + usageText : '')),
      ])
    );
    const transcript: WincNode[] = [];
    if (this.reviewOpen) {
      const cwd = this.cwd;
      const label = (item: WincReviewComment): string => reviewLocation({ ...item, path: relative(cwd, item.path) });
      const snippet = (item: WincReviewComment): WincNode => ({
        type: 'code',
        language: 'text',
        text: excerpt(item.codeSnippet, 500) || '(empty line)',
      });
      const lineLabel = (item: WincReviewComment): string =>
        `Line ${item.startLine}${item.endLine !== item.startLine ? '–' + item.endLine : ''}${
          item.anchor?.side === 'before' ? ' · Before' : item.anchor?.side === 'after' ? ' · After' : ''
        }`;
      const draft = this.reviewDraft;
      transcript.push(
        row([
          picker('review-back', '‹ Chat', 'Back to conversation'),
          button('review-add-selection', '+ Selection', false, this.sending || Boolean(draft)),
        ])
      );
      transcript.push(
        { type: 'heading', text: 'Review Center' },
        txt(
          `${this.reviewComments.length} pending · ${
            this.page === PAGE ? 'Hover a line number and click + to comment.' : 'Use + Selection to add a comment.'
          }`,
          true
        )
      );
      if (draft) {
        transcript.push({
          type: 'box',
          style: 'card',
          gap: 6,
          children: [
            txt(label(draft)),
            snippet(draft),
            {
              type: 'input',
              id: `review-draft:${draft.id}`,
              multiline: true,
              placeholder: 'What should change?',
              value: draft.comment,
              disabled: this.sending,
            },
            row([button('review-save', 'Save comment', true, this.sending), button('review-cancel', 'Cancel')]),
          ],
        });
      }
      let previousPath: string | null = null;
      for (const item of [...this.reviewComments].sort(
        (a, b) => a.path.localeCompare(b.path) || a.startLine - b.startLine
      )) {
        if (previousPath !== item.path) {
          transcript.push(txt(relative(cwd, item.path), true));
          previousPath = item.path;
        }
        transcript.push({
          type: 'box',
          style: 'card',
          gap: 6,
          children: [
            row([
              picker(`review-jump:${item.id}`, lineLabel(item), label(item) + ' · Reveal original line'),
              icon(`review-edit:${item.id}`, 'format', 'Edit comment', false, Boolean(draft) || this.sending),
              icon(`review-remove:${item.id}`, 'delete', 'Remove comment', false, this.sending),
            ]),
            snippet(item),
            txt(item.comment),
          ],
        });
        this.action(`review-jump:${item.id}`, () => void this.jumpReview(item));
        this.action(`review-edit:${item.id}`, () => this.editReview(item));
        this.action(`review-remove:${item.id}`, () => {
          if (this.sending) return;
          this.reviewComments = this.reviewComments.filter((x) => x.id !== item.id);
          if (this.reviewDraft?.id === item.id) this.reviewDraft = null;
          this.render();
        });
      }
      if (!draft && !this.reviewComments.length) {
        transcript.push(txt('No pending comments. Add one in an editor or Diff.'));
      }
    } else if (this.approvalLoaded && this.expanded.has('approvals')) {
      transcript.push(row([bind('hide-approvals', '‹ Back to chat', () => this.toggle('approvals')), button('approvals', 'Refresh')]));
      if (!this.approvals.length) transcript.push(txt('No dispatch approvals for this workspace.', true));
      for (const item of this.approvals.slice(0, 30)) {
        transcript.push({
          type: 'box',
          style: 'card',
          children: [
            txt(`${item.status} · ${item.title}`),
            txt(cap(item.summary, 1000), true),
            ...(item.payload?.prompt ? [{ type: 'markdown', source: excerpt(item.payload.prompt, 50_000) }] : []),
            ...(item.status === 'pending'
              ? [
                  row([
                    bind(`approve:${stableId(item.id)}`, 'Approve…', () => void this.decideApproval(item, 'approve')),
                    bind(`reject:${stableId(item.id)}`, 'Reject…', () => void this.decideApproval(item, 'reject')),
                  ]),
                ]
              : []),
          ],
        });
      }
    } else {
      if (!this.turns.length) {
        transcript.push({
          type: 'box',
          align: 'center',
          gap: 10,
          children: [{ type: 'heading', text: 'How can I help?' }, txt('Ask about this project, or drop a file or image.', true)],
        });
      }
      let remainingText = 420_000;
      const bounded = (value: unknown, limit = 24_000): string => {
        const result = excerpt(value, Math.max(0, Math.min(limit, remainingText)));
        remainingText = Math.max(0, remainingText - result.length);
        return result;
      };
      for (const turn of this.turns.slice(-24)) {
        const turnKey = stableId(turn.id, turn.createdAt, turn.role);
        const message: WincNode[] = [
          txt(turn.role === 'user' ? 'You' : AGENT_NAMES[this.agent ? AGENTS.indexOf(this.agent) : -1] ?? 'Agent', true),
        ];
        const thoughtId = `thought:${turnKey}`;
        const toolsId = `tools:${turnKey}`;
        if (turn.thought && turn.toolCalls?.length && !this.expanded.has(thoughtId) && !this.expanded.has(toolsId)) {
          const running = turn.toolCalls.some((t) => t.status === 'in_progress' || t.status === 'pending');
          message.push(
            row([
              disclosure(thoughtId, '▸ Thinking', () => this.toggle(thoughtId)),
              disclosure(
                toolsId,
                `▸ ${running ? 'Running' : 'Used'} ${turn.toolCalls.length} tool${turn.toolCalls.length === 1 ? '' : 's'}`,
                () => this.toggle(toolsId)
              ),
            ])
          );
        } else {
          if (turn.thought) {
            const id = thoughtId;
            message.push(disclosure(id, this.expanded.has(id) ? '▾ Thinking' : '▸ Thinking', () => this.toggle(id)));
            if (this.expanded.has(id)) message.push({ type: 'markdown', source: bounded(turn.thought, 32_000) });
          }
          if (turn.toolCalls?.length) {
            const group = toolsId;
            const running = turn.toolCalls.some((t) => t.status === 'in_progress' || t.status === 'pending');
            message.push(
              disclosure(
                group,
                `${this.expanded.has(group) ? '▾' : '▸'} ${running ? 'Running' : 'Used'} ${
                  turn.toolCalls.length
                } tool${turn.toolCalls.length === 1 ? '' : 's'}`,
                () => this.toggle(group)
              )
            );
            if (this.expanded.has(group)) {
              for (const tool of turn.toolCalls.slice(-20)) {
                const id = `tool:${stableId(turnKey, tool.toolCallId)}`;
                message.push(
                  disclosure(
                    id,
                    `${this.expanded.has(id) ? '▾' : '▸'} ${cap(tool.title || 'Tool', 160)} · ${tool.status || 'unknown'}`,
                    () => this.toggle(id)
                  )
                );
                if (!this.expanded.has(id)) continue;
                const raw = `raw:${id}`;
                message.push(disclosure(raw, this.expanded.has(raw) ? 'Structured view' : 'Raw JSON', () => this.toggle(raw)));
                if (this.expanded.has(raw)) {
                  message.push({ type: 'code', language: 'json', text: bounded(pretty(tool), 40_000) });
                } else {
                  if (tool.rawInput !== undefined) {
                    message.push(txt('Input', true), { type: 'code', language: 'json', text: bounded(pretty(tool.rawInput), 18_000) });
                  }
                  if (tool.rawOutput !== undefined) {
                    message.push(txt('Output', true), { type: 'code', language: 'text', text: bounded(pretty(tool.rawOutput), 36_000) });
                  }
                  if (tool.diff) {
                    message.push(bind(`diff:${id}`, 'Open native diff · ' + cap(tool.diff.path || '', 90), () => void this.showDiff(tool)));
                  }
                  for (const [i, location] of (tool.locations ?? []).slice(0, 10).entries()) {
                    if (!isAbsolute(location.path)) continue;
                    message.push(
                      bind(
                        `loc:${id}:${i}`,
                        'Open ' + cap(location.path, 80) + (location.line ? ':' + location.line : ''),
                        () => this.sendPage('winc/openFile', { path: location.path, ...(location.line ? { line: location.line } : {}) })
                      )
                    );
                  }
                }
              }
            }
          }
        }
        if (turn.text) {
          const id = `message:${turnKey}`;
          message.push(reading(bounded(turn.text, this.expanded.has(id) ? 100_000 : 24_000)));
          if (turn.text.length > 24_000) {
            message.push(bind(id, this.expanded.has(id) ? 'Collapse long message' : 'Expand long message', () => this.toggle(id)));
          }
        }
        const stored = (turn.images ?? []).map(fromStoredImage).filter((i): i is WincImageAttachment => Boolean(i));
        if (stored.length) message.push(...this.imageRows(stored, false, turnKey));
        else if (turn.imagesPending) message.push(txt('Attachment preview pending session sync.', true));
        if (turn.error) message.push(txt(cap(turn.error, 500)));
        if (turn.stopReason && turn.stopReason !== 'end_turn') message.push(txt(`Stopped: ${turn.stopReason}`, true));
        transcript.push({ type: 'box', gap: 6, ...(turn.role === 'user' ? { style: 'card' } : {}), children: message });
      }
      if (this.busy) transcript.push(txt('Working…', true));
    }
    nodes.push({
      type: 'box',
      id: this.reviewOpen ? 'review-content' : 'transcript',
      grow: true,
      anchor: this.reviewOpen ? 'start' : 'end',
      gap: 16,
      drop: !this.reviewOpen,
      ...(!this.reviewOpen && !this.turns.length && !this.busy && !this.expanded.has('approvals') ? { align: 'center' } : {}),
      children: transcript,
    });
    if (this.error) nodes.push({ type: 'box', maxHeight: 60, children: [txt(this.error)] });
    if (this.queue.length) {
      nodes.push(
        row([
          button('queue-menu', `${this.queue.length} queued${this.queuePaused ? ' · paused' : ''} ▾`, false, this.sending),
          ...(this.queuePaused && !this.busy ? [button('send-queued', 'Resume')] : []),
        ])
      );
    }
    if (this.reviewOpen) {
      const count = this.reviewComments.length;
      nodes.push({
        type: 'box',
        style: 'card',
        gap: 6,
        children: [
          txt(
            this.reviewDraft
              ? 'Save or cancel the open comment.'
              : this.draft.trim()
                ? 'Includes your current Chat draft and attachments.'
                : 'Add instructions or attachments in Chat.',
            true
          ),
          row([
            {
              ...button(
                'review-send',
                this.busy ? `Queue review (${count})` : `Send review (${count})`,
                true,
                !count || this.loading || this.sending || Boolean(this.reviewDraft)
              ),
              fill: true,
            },
          ]),
        ],
      });
      return nodes;
    }
    const context: WincNode[] = [];
    if ((this.reviewComments.length || this.reviewDraft) && !this.reviewOpen) {
      context.push(
        row([
          picker(
            'review-center-summary',
            this.reviewDraft ? 'Unsaved review draft · Open' : `${this.reviewComments.length} review comments`,
            'Open Review Center'
          ),
        ])
      );
    }
    for (const ref of this.historyRefs) {
      context.push(
        row([
          txt(short('Ref: ' + ref.title, 38), true),
          bind(`remove-ref:${stableId(ref.sessionId, ref.agentId)}`, '×', () => {
            this.historyRefs = this.historyRefs.filter(
              (x) => x.sessionId !== ref.sessionId || x.agentId !== ref.agentId
            );
            this.render();
          }),
        ])
      );
    }
    if (context.length) nodes.push({ type: 'box', maxHeight: 80, gap: 4, children: context });
    const suggestions = !this.sending ? this.slashSuggestions() : [];
    if (suggestions.length) {
      nodes.push({
        type: 'box',
        maxHeight: 92,
        gap: 4,
        children: suggestions.map((item) =>
          bind(
            `slash-suggest:${stableId(item.name)}`,
            '/' + item.name.replace(/^\//, '') + (item.kind === 'skill' ? ' · Skill' : ''),
            () => this.insertSlash(item)
          )
        ),
      });
    }
    const agentName = (this.agent ? AGENT_NAMES[AGENTS.indexOf(this.agent)] : undefined) || 'Agent';
    const modelName =
      model.availableModels?.find((m) => m.value === model.modelId)?.name || model.modelName || model.modelId || 'Model';
    const effortName = model.availableEfforts?.find((e) => e.value === model.effortId)?.name || model.effortId || '';
    const modelLabel =
      (this.agent === 'agy' ? 'AGY' : agentName) +
      ' · ' +
      short(modelName, 160) +
      (effortName ? ' · ' + short(effortName, 60) : '');
    nodes.push({
      type: 'box',
      id: 'attachment-drop',
      drop: true,
      style: 'card',
      gap: 6,
      children: [
        ...(this.images.length ? [{ type: 'box', id: 'attachment-tray', maxHeight: 110, children: this.imageRows(this.images, true) }] : []),
        {
          type: 'input',
          id: `prompt-${this.inputVersion}`,
          multiline: true,
          images: true,
          files: true,
          submit: 'enter',
          placeholder: 'Ask anything…',
          value: this.draft,
          disabled: this.sending,
        },
        row([
          icon('attach', 'add', 'Attach files or images', false, this.sending),
          picker(
            'model-menu',
            '▾ ' + modelLabel,
            agentName + ' · ' + modelName + (effortName ? ' · ' + effortName : '') + ' · Choose agent, model or reasoning',
            locked
          ),
          ...(this.busy
            ? [
                icon('stop', 'stop', 'Stop generation', true, !this.sessionId),
                icon('send', 'send', 'Queue prompt', false, this.loading || this.sending),
              ]
            : [icon('send', 'send', 'Send prompt', true, this.loading || this.sending)]),
        ]),
        ...(this.attaching ? [txt('Preparing attachments…', true)] : []),
      ],
    });
    return nodes;
  }

  render(): void {
    if (this.renderTimer) clearTimeout(this.renderTimer);
    this.renderTimer = null;
    this.nextAssets = new Map();
    this.assetBytes = 0;
    const nodes = this.nodes();
    // Send binary image payload once and refer to native page assets by key.
    for (const [key, image] of this.nextAssets) {
      if (!this.assets.has(key)) this.sendPage('winc/putImage', { key, mime: image.mimeType, data: image.data });
    }
    this.emit('winc/render', {
      nodes,
      width: 'normal',
      inlineHeader: this.page === PAGE,
      reviewLines: this.reviewOpen && this.status === 'connected' && !this.loading && !this.sending,
      reviewMarks: this.reviewComments.map((x) => x.anchor).filter(Boolean),
    });
    for (const key of this.assets) {
      if (!this.nextAssets.has(key)) this.sendPage('winc/putImage', { key, data: null });
    }
    this.assets = new Set(this.nextAssets.keys());
  }

  handle(method: string, params: Record<string, unknown> = {}): void {
    if (method === 'winc/initialize') {
      this.workspace(params.workspace as WincWorkspacePlace | undefined);
      return;
    }
    if (method === 'winc/workspaceChanged') {
      this.workspace(params as WincWorkspacePlace);
      return;
    }
    if (method === 'winc/pageOpened' && params.page === this.page) {
      this.tab = params.tab as number;
      this.render();
      if (this.cwd && this.status === 'disconnected') void this.connect();
      return;
    }
    if (method === 'winc/exit' || (method === 'winc/pageClosed' && params.tab === this.tab)) {
      if (this.client && this.status === 'connected') {
        try {
          this.client.send({ type: 'unsubscribe', clientPanelId: this.panelId });
        } catch {
          // ignore disconnect race during teardown
        }
      }
      for (const key of this.assets) this.sendPage('winc/putImage', { key, data: null });
      this.assets.clear();
      this.images = [];
      ++this.scope;
      this.tab = null;
      this.resetConnection();
      return;
    }
    if (params.page !== this.page || params.tab !== this.tab || this.tab === null) return;
    if (method === 'winc/reviewLine') {
      this.lineReview(params as unknown as ReviewLineEvent);
      return;
    }
    if (method === 'winc/input' && this.reviewDraft && params.id === `review-draft:${this.reviewDraft.id}`) {
      this.reviewDraft.comment = cap(params.value, 2000);
      return;
    }
    if ((method === 'winc/input' || method === 'winc/submit') && params.id === `prompt-${this.inputVersion}`) {
      this.draft = String(params.value ?? '');
      const count = this.images.length;
      this.retainImages();
      if (method === 'winc/submit') void this.send(this.draft);
      else {
        const query = this.slashSuggestions().map((s) => s.name).join(' ');
        if (count !== this.images.length || query !== this.slashQuery) {
          this.slashQuery = query;
          this.render();
        }
      }
    }
    if (method === 'winc/paste' && params.id === `prompt-${this.inputVersion}` && !this.sending) {
      try {
        this.addImage(validatedImage(params.data, typeof params.mime === 'string' ? params.mime : undefined));
      } catch (err) {
        this.error = cap(err instanceof Error ? err.message : String(err), 500);
        this.render();
      }
    }
    if (
      method === 'winc/drop' &&
      [`prompt-${this.inputVersion}`, 'attachment-drop', 'transcript', 'review-content'].includes(String(params.id)) &&
      !this.sending
    ) {
      void this.enqueuePaths(params.paths);
    }
    if (method === 'winc/change' && !this.loading && !this.busy && !this.sending) {
      const index = Array.isArray(params.value) ? params.value[0] : params.value;
      if (params.id === 'agent' && typeof index === 'number' && AGENTS[index] && AGENTS[index] !== this.agent) {
        void this.connect(AGENTS[index], null);
      }
      if (params.id === 'model' && Number.isInteger(index)) {
        const option = this.sessionConfig?.availableModels?.[index as number];
        if (option) void this.setOption('model', option.value);
      }
      if (params.id === 'effort' && Number.isInteger(index)) {
        const option = this.sessionConfig?.availableEfforts?.[index as number];
        if (option) void this.setOption('effort', option.value);
      }
      if (params.id === 'session' && Number.isInteger(index) && (index as number) > 0) {
        const session = this.visibleSessions()[(index as number) - 1];
        if (session) void this.load(session.id);
      }
    }
    if (method === 'winc/click') {
      const id = String(params.id ?? '');
      const action = this.actions.get(id);
      if (action) {
        action();
        return;
      }
      if (['review-center', 'review-center-summary', 'review-back'].includes(id)) this.openReview();
      else if (id === 'review-add-selection') void this.addReview();
      else if (id === 'review-save') this.saveReview();
      else if (id === 'review-cancel') {
        this.reviewDraft = null;
        this.render();
      } else if (id === 'review-send') void this.send();
      else if (id === 'session-menu') void this.pickSession();
      else if (id === 'model-menu') void this.pickModel();
      else if (id === 'more') void this.pickMore();
      else if (id === 'queue-menu') void this.pickQueue();
      else if (id === 'retry' && !this.loading && !this.busy && !this.sending) void this.connect();
      else if (id === 'new') void this.newSession();
      else if (id === 'send') void this.send();
      else if (id === 'stop') void this.cancel();
      else if (id === 'attach' && !this.sending) void this.chooseAttachments();
      else if (id === 'history') void this.pickHistory(false);
      else if (id === 'history-ref') void this.pickHistory(true);
      else if (id === 'sync') void this.syncSessions();
      else if (id === 'delete-session') void this.deleteSession();
      else if (id === 'slash') void this.pickSlash();
      else if (id === 'review') void this.addReview();
      else if (id === 'quota') void this.refreshQuota();
      else if (id === 'approvals') void this.refreshApprovals();
      else if (id === 'editor-tab' && this.openEditor) this.openEditor({ agent: this.agent, sessionId: this.sessionId });
      else if (id === 'keepalive') void this.toggleKeepalive();
      else if (id === 'send-queued') void this.sendQueued();
      else if (id.startsWith('image-remove:') && !this.sending) this.removeImage(id.slice(13));
      else if (id.startsWith('image-view:')) {
        const key = id.slice(11);
        if (this.expandedImages.has(key)) this.expandedImages.delete(key);
        else this.expandedImages.add(key);
        this.render();
      }
    }
  }
}

// Winc uses Content-Length framed JSON-RPC over stdio (not newline framing).
export function frame(message: Record<string, unknown>): Buffer {
  const body = Buffer.from(JSON.stringify(message));
  return Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`), body]);
}

export function parser(onMessage: (message: Record<string, unknown>) => void): (chunk: Buffer) => void {
  let buffer = Buffer.alloc(0);
  return (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk]);
    while (buffer.length) {
      const offset = buffer.indexOf('\r\n\r\n');
      if (offset < 0) {
        if (buffer.length > 8192) throw new Error('Invalid Winc frame header.');
        return;
      }
      const length = Number(/(?:^|\r\n)Content-Length:\s*(\d+)/i.exec(buffer.subarray(0, offset).toString())?.[1]);
      if (!Number.isInteger(length) || length < 0 || length > MAX_FRAME) throw new Error('Invalid Winc frame length.');
      const end = offset + 4 + length;
      if (buffer.length < end) return;
      const message = JSON.parse(buffer.subarray(offset + 4, end).toString()) as Record<string, unknown>;
      buffer = buffer.subarray(end);
      onMessage(message);
    }
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const write = (message: Record<string, unknown>) => process.stdout.write(frame({ jsonrpc: '2.0', ...message }));
  const pendingHost = new Map<
    string,
    {
      resolve: (value: Record<string, unknown> | null | undefined) => void;
      reject: (err: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  const hostRequest: HostRequestFn = (method, params) =>
    new Promise((resolveHost, reject) => {
      const id = randomUUID();
      const timer = setTimeout(() => {
        pendingHost.delete(id);
        reject(new Error('Winc request timed out.'));
      }, 120_000);
      pendingHost.set(id, { resolve: resolveHost, reject, timer });
      write({ id, method, params });
    });
  const chats = new Map<number, Chat>();
  const reviewDiffs = new Map<number, { path: string }>();
  let workspace: WincWorkspacePlace | null = null;
  let pendingEditor: { agent: AgentId | null; sessionId: string | null } | null = null;
  const send: SendPageFn = (method, params) => write({ method, params });
  const openEditor: OpenEditorFn = (selection) => {
    const current = [...chats.values()].find((chat) => chat.page === 'chat-tab');
    if (current && selection.agent && !current.busy && !current.loading) {
      if (current.agent !== selection.agent) void current.connect(selection.agent, selection.sessionId);
      else if (selection.sessionId && current.sessionId !== selection.sessionId) void current.load(selection.sessionId);
    } else if (!current) pendingEditor = selection;
    send('winc/openPage', { page: 'chat-tab' });
  };
  const read = parser((message) => {
    const method = typeof message.method === 'string' ? message.method : undefined;
    const params = (message.params as Record<string, unknown> | undefined) ?? {};
    const id = typeof message.id === 'string' ? message.id : undefined;
    const error = message.error as { message?: string } | undefined;
    const result = message.result as Record<string, unknown> | null | undefined;
    if (!method && id && pendingHost.has(id)) {
      const pending = pendingHost.get(id)!;
      pendingHost.delete(id);
      clearTimeout(pending.timer);
      if (error) pending.reject(new Error(error.message || 'Winc request failed.'));
      else pending.resolve(result);
      return;
    }
    if (method === 'winc/initialize' || method === 'winc/workspaceChanged') {
      if (method === 'winc/workspaceChanged' && workspace?.path !== params.path) reviewDiffs.clear();
      workspace = (method === 'winc/initialize' ? params.workspace : params) as WincWorkspacePlace | null;
      pendingEditor = null;
      for (const chat of chats.values()) chat.workspace(workspace);
      return;
    }
    if (method === 'winc/pageOpened' && [PAGE, 'chat-tab'].includes(String(params.page))) {
      const tab = params.tab as number;
      if (!chats.has(tab)) {
        const chat = new Chat(send, undefined, hostRequest, String(params.page), openEditor, reviewDiffs);
        chat.workspace(workspace);
        if (params.page === 'chat-tab' && pendingEditor) {
          chat.agent = pendingEditor.agent;
          chat.sessionId = pendingEditor.sessionId;
          pendingEditor = null;
        }
        chats.set(tab, chat);
      }
      chats.get(tab)!.handle(method, params);
      return;
    }
    if (method === 'winc/exit') {
      for (const chat of chats.values()) chat.handle(method, params);
      process.exit(0);
    }
    if (method === 'winc/diffClosed') {
      reviewDiffs.delete(params.tab as number);
      return;
    }
    const chat = chats.get(params.tab as number);
    if (chat) {
      chat.handle(method ?? '', params);
      if (method === 'winc/pageClosed') chats.delete(params.tab as number);
    }
  });
  process.stdin.on('data', read);
  process.stdin.on('end', () => {
    for (const chat of chats.values()) chat.resetConnection();
    process.exit(0);
  });
}

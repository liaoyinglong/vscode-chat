import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from '@effect/platform-node/NodeWS';
import { Deferred, Effect, Fiber } from 'effect';
import type {
  DaemonServerMessage,
  PersonalAgentStatePayload,
  PersonalApprovalItem,
  PersonalMemoryItem,
  PersonalTaskItem,
} from '@vscode-chat/shared/daemonProtocol';
import type { AgentEvent } from '../src/agentBackend.js';
import { makeDaemonMainLayer, runDaemonWithSignal } from '../src/mainRuntime.js';
import {
  buildPersonalAgentContextPreamble,
  extractPersonalAgentActions,
  resolveDispatchModel,
  summarizeMilestoneTurn,
  summarizeTurnsWindow,
} from '../src/personalAgentService.js';
import { PersonalAgentStore } from '../src/personalAgentStore.js';
import type { StartedDaemonInfo } from '../src/server.js';
import { DuneSqliteStore } from '../src/sqliteStore.js';

interface FakeBackendHandle {
  cwd: string;
  agentId: 'agy' | 'pi';
  eventBus: {
    subscribe: (listener: (event: AgentEvent) => void) => () => void;
    emit: (event: AgentEvent) => void;
  };
  liveSessions: Set<string>;
  sendPrompt: ReturnType<typeof vi.fn>;
  cancelTurn: ReturnType<typeof vi.fn>;
}

const mocks = vi.hoisted(() => ({
  backends: [] as FakeBackendHandle[],
}));

function createFakeBackend(agentId: 'agy' | 'pi', cwd: string): FakeBackendHandle {
  const listeners = new Set<(event: AgentEvent) => void>();
  const eventBus = {
    subscribe: (listener: (event: AgentEvent) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    emit: (event: AgentEvent) => {
      for (const l of listeners) l(event);
    },
  };
  const liveSessions = new Set<string>();
  const inst = {
    cwd,
    agentId,
    connectionState: 'ready' as const,
    connectionError: undefined,
    sessionConfig: null,
    eventBus,
    liveSessions,
    onEvent: (listener: (event: AgentEvent) => void) => eventBus.subscribe(listener),
    createSession: vi.fn(async () => {
      const id = `${agentId}-sess-${liveSessions.size + 1}`;
      liveSessions.add(id);
      return id;
    }),
    loadSession: vi.fn(async (id: string) => {
      liveSessions.add(id);
      return [];
    }),
    deleteSession: vi.fn(async (id: string) => {
      liveSessions.delete(id);
    }),
    listSessions: vi.fn(async () => []),
    sendPrompt: vi.fn(async () => {}),
    cancelTurn: vi.fn(async () => {}),
    setConfigOption: vi.fn(async () => null),
    setDefaultConfig: vi.fn(),
    getSessionConfig: vi.fn(() => null),
    getSessionUsage: vi.fn(() => null),
    getAvailableCommands: vi.fn(() => []),
    hasLiveSession: vi.fn((id: string) => liveSessions.has(id)),
    dispose: vi.fn(),
  };
  mocks.backends.push(inst);
  return inst;
}

vi.mock('../src/acpClient.js', () => ({
  AgyAcpClient: class {
    constructor(opts?: { cwd?: string }) {
      return createFakeBackend('agy', opts?.cwd ?? '');
    }
  },
}));

vi.mock('../src/piBackend.js', () => ({
  PiBackend: class {
    constructor(opts?: { cwd?: string }) {
      return createFakeBackend('pi', opts?.cwd ?? '');
    }
  },
}));

const tempDirs: string[] = [];

function makeTempDir(prefix = 'dune-pa-test-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  mocks.backends.length = 0;
  while (tempDirs.length > 0) {
    try {
      fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
    } catch {
      // ignore transient Windows handle release delays
    }
  }
});

async function openWs(url: string): Promise<WebSocket> {
  const ws = new WebSocket(url);
  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', reject);
  });
  return ws;
}

function sendRpc<T = unknown>(
  ws: WebSocket,
  id: string,
  method: string,
  params: unknown = {}
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const onMsg = (raw: Buffer | string) => {
      const msg = JSON.parse(String(raw)) as DaemonServerMessage;
      if (msg.type === 'res' && msg.id === id) {
        ws.off('message', onMsg);
        if (msg.ok) {
          resolve(msg.data as T);
        } else {
          reject(new Error(msg.error));
        }
      }
    };
    ws.on('message', onMsg);
    ws.send(JSON.stringify({ type: 'req', id, method, params }));
  });
}

describe('PersonalAgentStore & helpers', () => {
  it('persists profile, tasks, approvals, and memories in SQLite', () => {
    const sqlite = new DuneSqliteStore({ dbPath: ':memory:', gcIntervalMs: 0 });
    const store = new PersonalAgentStore(sqlite.getDatabase());

    const profile = store.getOrCreateProfile({
      defaultWorkspaceCwd: path.join(os.tmpdir(), 'pa-home'),
      defaultBackendAgentId: 'agy',
    });
    expect(profile.id).toBe('main');
    expect(profile.backendAgentId).toBe('agy');
    expect(profile.sessionId).toBeNull();

    const withSession = store.updateProfile('main', { sessionId: 'sess-1' });
    expect(withSession?.sessionId).toBe('sess-1');

    // Switching backend resets continuous sessionId so a new backend session is created
    const switched = store.updateProfile('main', { name: 'Jarvis', backendAgentId: 'pi' });
    expect(switched?.name).toBe('Jarvis');
    expect(switched?.backendAgentId).toBe('pi');
    expect(switched?.sessionId).toBeNull();

    const t1 = store.createTask({ title: 'Low task', priority: 'low' });
    const t2 = store.createTask({ title: 'High active', status: 'in_progress', priority: 'high' });
    const tasks = store.listTasks();
    expect(tasks.map((t) => t.id)).toEqual([t2.id, t1.id]);

    const updated = store.updateTask(t1.id, { status: 'done' });
    expect(updated?.status).toBe('done');
    expect(store.deleteTask(t2.id)).toBe(true);

    const approval = store.createApproval({
      kind: 'project_session_dispatch',
      title: 'Implement OAuth',
      summary: 'Add OAuth login in project A',
      payload: { workspaceCwd: '/repo/a', prompt: 'Implement OAuth' },
    });
    expect(approval.status).toBe('pending');

    const decided = store.updateApprovalDecision(approval.id, {
      status: 'approved',
      decisionNote: 'Go ahead',
    });
    expect(decided?.status).toBe('approved');
    expect(decided?.decisionNote).toBe('Go ahead');

    const mem = store.createMemory({ category: 'preference', content: 'Always confirm first' });
    expect(store.listMemories()).toHaveLength(1);
    expect(store.deleteMemory(mem.id)).toBe(true);
    expect(store.listMemories()).toHaveLength(0);

    sqlite.close();
  });

  it('extracts structured personal-agent-action blocks and ignores malformed JSON', () => {
    const text = [
      '好的，我建议在项目里建一个会话来做这件事：',
      '```personal-agent-action',
      '{"type":"propose_approval","kind":"project_session_dispatch","title":"实现登录页","summary":"在 repo-a 新建会话","payload":{"workspaceCwd":"/repo/a","prompt":"实现登录页"}}',
      '```',
      '```personal-agent-action',
      '{ not valid json',
      '```',
      '```personal-agent-action',
      '{"type":"create_task","title":"整理周报","priority":"high"}',
      '```',
      '```personal-agent-action',
      '{"type":"save_memory","category":"preference","content":"回复保持简洁"}',
      '```',
    ].join('\n');

    const actions = extractPersonalAgentActions(text);
    expect(actions).toHaveLength(3);
    expect(actions[0]).toMatchObject({
      type: 'propose_approval',
      kind: 'project_session_dispatch',
      title: '实现登录页',
    });
    expect(actions[1]).toMatchObject({
      type: 'create_task',
      title: '整理周报',
      priority: 'high',
    });
    expect(actions[2]).toMatchObject({
      type: 'save_memory',
      category: 'preference',
      content: '回复保持简洁',
    });
  });

  it('builds compact context preamble with memories, workspaces, tasks, and pending approvals', () => {
    const preamble = buildPersonalAgentContextPreamble({
      profile: {
        id: 'main',
        name: 'Personal Agent',
        persona: 'Be helpful.',
        backendAgentId: 'agy',
        sessionId: null,
        workspaceCwd: '/tmp/personal',
        workspaceKey: '/tmp/personal',
        autoApproveProjectDispatch: false,
        autoApproveWorkspaces: [],
        maxAutoTurnsPerTask: 5,
        dispatchCooldownSeconds: 15,
        updatedAt: Date.now(),
      },
      workspaces: [
        { cwd: '/repo/app', workspaceKey: '/repo/app', name: 'app', isActive: true, sessionCount: 1 },
      ],
      tasks: [
        {
          id: 't1',
          personalAgentId: 'main',
          title: 'Ship Phase 1',
          description: '',
          status: 'in_progress',
          priority: 'high',
          workspaceCwd: '/repo/app',
          sessionId: null,
          backendAgentId: null,
          modelId: null,
          effortId: null,
          source: 'user',
          handoffState: 'agent',
          autoTurnsUsed: 0,
          lastMilestoneSummary: null,
          lastReceiptText: null,
          lastMilestoneAt: null,
          lastDispatchedAt: null,
          dueAt: null,
          createdAt: 1,
          updatedAt: 1,
        },
      ],
      approvals: [
        {
          id: 'a1',
          personalAgentId: 'main',
          kind: 'reply_draft',
          title: 'Reply to Alice',
          summary: 'Confirm Friday meeting',
          payload: {},
          status: 'pending',
          decisionNote: null,
          result: null,
          createdAt: 1,
          decidedAt: null,
        },
      ],
      memories: [
        {
          id: 'm1',
          personalAgentId: 'main',
          category: 'rule',
          content: 'Confirm before pushing',
          pinned: true,
          createdAt: 1,
          updatedAt: 1,
        },
      ],
    });

    expect(preamble).toContain('[Personal Agent System Context]');
    expect(preamble).toContain('Confirm before pushing');
    expect(preamble).toContain('/repo/app');
    expect(preamble).toContain('Ship Phase 1');
    expect(preamble).toContain('Reply to Alice');
  });

  it('summarizes milestone turns and rolling conversation windows concisely', () => {
    const milestone = summarizeMilestoneTurn({
      id: 't1',
      role: 'assistant',
      text: '已完成 /healthz 接口实现并通过了单测。\n```ts\nexport const ok = true;\n```',
      toolCalls: [
        { toolCallId: 'c1', title: 'edit_file', status: 'completed' },
        { toolCallId: 'c2', title: 'run_tests', status: 'completed' },
      ],
      createdAt: 1,
    });
    expect(milestone).toContain('调用 2 个工具');
    expect(milestone).toContain('已完成 /healthz 接口实现');
    expect(milestone).not.toContain('export const ok');

    const rolling = summarizeTurnsWindow([
      { id: 'u1', role: 'user', text: '帮我规划登录模块', createdAt: 1 },
      { id: 'a1', role: 'assistant', text: '已拆分为 OAuth 与会话管理两部分', createdAt: 2 },
    ]);
    expect(rolling).toContain('帮我规划登录模块');
    expect(rolling).toContain('已拆分为 OAuth');

    const resolvedFast = resolveDispatchModel(
      { tier: 'fast' },
      {
        availableModels: [
          { value: 'neon-high', name: 'Gemini Neon (High)' },
          { value: 'flash-fast', name: 'Gemini Flash' },
        ],
      }
    );
    expect(resolvedFast.modelId).toBe('flash-fast');
    expect(resolvedFast.modelLabel).toBe('Gemini Flash');

    const resolvedExplicit = resolveDispatchModel(
      { modelId: 'neon-high', tier: 'fast' },
      {
        availableModels: [
          { value: 'neon-high', name: 'Gemini Neon (High)' },
          { value: 'flash-fast', name: 'Gemini Flash' },
        ],
      }
    );
    expect(resolvedExplicit.modelId).toBe('neon-high');
  });
});

describe('Personal Agent Daemon WS integration', () => {
  it('supports continuous thread, action extraction to Approval Inbox, and dispatching a Project Session on approve', async () => {
    const homeDir = makeTempDir('dune-pa-home-');
    const projectDir = makeTempDir('dune-pa-proj-');
    const token = 'test-pa-token-123456';

    const mainLayer = makeDaemonMainLayer({
      homeDir,
      dbPath: ':memory:',
      useFileLogger: false,
    });

    const program = Effect.scoped(
      Effect.gen(function* () {
        const startedDeferred = yield* Deferred.make<StartedDaemonInfo>();
        const shutdownSignal = yield* Deferred.make<string>();

        const daemonFiber = yield* runDaemonWithSignal(
          {
            host: '127.0.0.1',
            port: 0,
            homeDir,
            token,
            writeStateFile: false,
            onStarted: (info) => {
              Effect.runFork(Deferred.succeed(startedDeferred, info));
            },
          },
          shutdownSignal
        ).pipe(Effect.forkScoped);

        const info = yield* Deferred.await(startedDeferred);
        yield* Effect.promise(async () => {
          const ws = await openWs(`ws://127.0.0.1:${info.port}/ws?token=${token}`);
          try {
            // 1. Initial getState creates default profile and hides personal workspace from workspaces/list
            const initial = await sendRpc<PersonalAgentStatePayload>(ws, 'r1', 'personalAgent/get', {});
            expect(initial.profile.id).toBe('main');
            expect(initial.tasks).toEqual([]);
            expect(initial.approvals).toEqual([]);

            const wsList = await sendRpc<{ workspaces: Array<{ workspaceKey: string }> }>(
              ws,
              'r2',
              'workspaces/list',
              {}
            );
            expect(wsList.workspaces.some((w) => w.workspaceKey === initial.profile.workspaceKey)).toBe(false);

            // 2. Add a pinned memory + task
            const memRes = await sendRpc<{ memory: PersonalMemoryItem }>(
              ws,
              'r3',
              'personalAgent/memories/create',
              { category: 'preference', content: 'Always keep replies concise' }
            );
            expect(memRes.memory.content).toBe('Always keep replies concise');

            const taskRes = await sendRpc<{ task: PersonalTaskItem }>(
              ws,
              'r4',
              'personalAgent/tasks/create',
              { title: 'Review roadmap', priority: 'high' }
            );
            expect(taskRes.task.title).toBe('Review roadmap');

            // 3. Send a message to the continuous thread
            const sendRes = await sendRpc<{ ok: true; sessionId: string }>(
              ws,
              'r5',
              'personalAgent/send',
              {
                prompt: '帮我去项目里加一个健康检查接口',
                displayPrompt: '帮我去项目里加一个健康检查接口',
              }
            );
            expect(sendRes.ok).toBe(true);
            expect(sendRes.sessionId).toBeTruthy();

            const paBackend = mocks.backends.find(
              (b) => b.agentId === 'agy' && path.resolve(b.cwd) === path.resolve(initial.profile.workspaceCwd)
            );
            expect(paBackend).toBeDefined();
            expect(paBackend!.sendPrompt).toHaveBeenCalledTimes(1);
            const sentPromptArg = String(paBackend!.sendPrompt.mock.calls[0]?.[1] ?? '');
            expect(sentPromptArg).toContain('Always keep replies concise');
            expect(sentPromptArg).toContain('Review roadmap');
            expect(sentPromptArg).toContain('帮我去项目里加一个健康检查接口');

            // 4. Simulate assistant streaming a structured personal-agent-action block & finishing turn
            const assistantReply = [
              '我已准备好在目标项目中派发会话，请确认：',
              '```personal-agent-action',
              JSON.stringify({
                type: 'propose_approval',
                kind: 'project_session_dispatch',
                title: '添加健康检查接口',
                summary: '在项目仓库中创建会话并实现 /healthz',
                payload: {
                  workspaceCwd: projectDir,
                  prompt: '请为该项目添加一个 /healthz 接口并补充测试',
                },
              }),
              '```',
            ].join('\n');

            paBackend!.eventBus.emit({
              type: 'acp/agentMessageChunk',
              payload: { sessionId: sendRes.sessionId, text: assistantReply },
            });
            paBackend!.eventBus.emit({
              type: 'acp/turnFinished',
              payload: { sessionId: sendRes.sessionId, stopReason: 'end_turn' },
            });

            // 5. Verify Approval Inbox automatically captured the proposed action
            const afterTurn = await sendRpc<PersonalAgentStatePayload>(ws, 'r6', 'personalAgent/get', {});
            expect(afterTurn.approvals).toHaveLength(1);
            expect(afterTurn.approvals[0]?.kind).toBe('project_session_dispatch');
            expect(afterTurn.approvals[0]?.status).toBe('pending');
            expect(afterTurn.session?.turns[0]?.text).toBe('帮我去项目里加一个健康检查接口');

            // 6. Approve the project session dispatch -> creates Project Session & linked Active Task
            const decideRes = await sendRpc<{
              approval: PersonalApprovalItem;
              createdTask?: PersonalTaskItem;
              dispatchedSessionId?: string;
            }>(ws, 'r7', 'personalAgent/approvals/decide', {
              id: afterTurn.approvals[0]!.id,
              decision: 'approve',
              decisionNote: '开始吧',
            });

            expect(decideRes.approval.status).toBe('executed');
            expect(decideRes.dispatchedSessionId).toBeTruthy();
            expect(decideRes.createdTask?.status).toBe('in_progress');
            expect(decideRes.createdTask?.sessionId).toBe(decideRes.dispatchedSessionId);
            expect(decideRes.createdTask?.workspaceCwd).toBe(projectDir);

            const projBackend = mocks.backends.find(
              (b) => b.agentId === 'agy' && path.resolve(b.cwd) === path.resolve(projectDir)
            );
            expect(projBackend).toBeDefined();
            expect(projBackend!.sendPrompt).toHaveBeenCalledWith(
              decideRes.dispatchedSessionId,
              '请为该项目添加一个 /healthz 接口并补充测试'
            );

            // 7. Create another approval and reject it
            const manualApproval = await sendRpc<{ approval: PersonalApprovalItem }>(
              ws,
              'r8',
              'personalAgent/approvals/create',
              {
                kind: 'reply_draft',
                title: '回复消息草稿',
                summary: '草拟一条回复',
                payload: { draftText: '好的，明天见' },
              }
            );
            const rejectRes = await sendRpc<{ approval: PersonalApprovalItem }>(
              ws,
              'r9',
              'personalAgent/approvals/decide',
              { id: manualApproval.approval.id, decision: 'reject', decisionNote: '先不发' }
            );
            expect(rejectRes.approval.status).toBe('rejected');
            expect(rejectRes.approval.decisionNote).toBe('先不发');

            // 8. Sub-session finishes a turn -> milestone summary recorded on the managed task
            projBackend!.eventBus.emit({
              type: 'acp/agentMessageChunk',
              payload: {
                sessionId: decideRes.dispatchedSessionId!,
                text: '已完成 /healthz 路由与单元测试，全部绿灯。',
              },
            });
            projBackend!.eventBus.emit({
              type: 'acp/turnFinished',
              payload: { sessionId: decideRes.dispatchedSessionId!, stopReason: 'end_turn' },
            });

            const afterMilestone = await sendRpc<PersonalAgentStatePayload>(
              ws,
              'r10',
              'personalAgent/get',
              {}
            );
            const trackedTask = afterMilestone.tasks.find((t) => t.id === decideRes.createdTask!.id);
            expect(trackedTask?.lastMilestoneSummary).toContain('已完成 /healthz 路由与单元测试');
            expect(trackedTask?.lastReceiptText).toContain('已完成 /healthz 路由与单元测试');
            expect(afterMilestone.events.some((e) => e.kind === 'milestone_completed')).toBe(true);

            // 8b. Fetch full task execution receipt (task + events + session turns)
            const receiptRes = await sendRpc<{
              task: PersonalTaskItem;
              events: Array<{ kind: string }>;
              session: { turns: Array<{ text: string }> } | null;
            }>(ws, 'r10b', 'personalAgent/tasks/getReceipt', { id: decideRes.createdTask!.id });
            expect(receiptRes.task.id).toBe(decideRes.createdTask!.id);
            expect(receiptRes.events.some((e) => e.kind === 'milestone_completed')).toBe(true);
            expect(receiptRes.session?.turns.length).toBeGreaterThan(0);

            // 9. Workspace concurrency conflict blocks second dispatch to the same repo unless forced
            const conflictApproval = await sendRpc<{ approval: PersonalApprovalItem }>(
              ws,
              'r11',
              'personalAgent/approvals/create',
              {
                kind: 'project_session_dispatch',
                title: '并行改动同仓库',
                payload: { workspaceCwd: projectDir, prompt: '重构路由' },
              }
            );
            const conflictRes = await sendRpc<{
              approval: PersonalApprovalItem;
              conflictWarning?: string;
            }>(ws, 'r12', 'personalAgent/approvals/decide', {
              id: conflictApproval.approval.id,
              decision: 'approve',
            });
            expect(conflictRes.conflictWarning).toContain('同仓库已有进行中的托管任务');
            expect(conflictRes.approval.status).toBe('pending');

            // 10. Human handoff detection: direct prompt/send to managed session switches handoffState -> user
            await sendRpc(ws, 'r13', 'prompt/send', {
              cwd: projectDir,
              agentId: 'agy',
              sessionId: decideRes.dispatchedSessionId!,
              prompt: '我亲自接手补充一个边界 case',
              displayPrompt: '我亲自接手补充一个边界 case',
            });
            const afterHandoff = await sendRpc<PersonalAgentStatePayload>(
              ws,
              'r14',
              'personalAgent/get',
              {}
            );
            const handoffTask = afterHandoff.tasks.find((t) => t.id === decideRes.createdTask!.id);
            expect(handoffTask?.handoffState).toBe('user');
            expect(afterHandoff.events.some((e) => e.kind === 'handoff_user')).toBe(true);

            // 11. Resume handoff back to Agent, then stop task (cancels backend turn)
            const resumed = await sendRpc<{ task: PersonalTaskItem }>(
              ws,
              'r15',
              'personalAgent/tasks/control',
              { id: decideRes.createdTask!.id, action: 'resume' }
            );
            expect(resumed.task.handoffState).toBe('agent');

            const stopped = await sendRpc<{ task: PersonalTaskItem }>(
              ws,
              'r16',
              'personalAgent/tasks/control',
              { id: decideRes.createdTask!.id, action: 'stop' }
            );
            expect(stopped.task.status).toBe('cancelled');
            expect(projBackend!.cancelTurn).toHaveBeenCalledWith(decideRes.dispatchedSessionId!);
            projBackend!.eventBus.emit({
              type: 'acp/turnFinished',
              payload: { sessionId: decideRes.dispatchedSessionId!, stopReason: 'cancelled' },
            });

            // 12. Per-workspace auto-approve policy executes dispatch automatically when no conflict
            await sendRpc(ws, 'r17', 'personalAgent/updateProfile', {
              autoApproveWorkspaces: [projectDir],
            });
            await sendRpc(ws, 'r18', 'personalAgent/send', {
              prompt: '自动在项目里跑一次巡检',
              displayPrompt: '自动在项目里跑一次巡检',
            });
            paBackend!.eventBus.emit({
              type: 'acp/agentMessageChunk',
              payload: {
                sessionId: sendRes.sessionId,
                text: [
                  '```personal-agent-action',
                  JSON.stringify({
                    type: 'propose_approval',
                    kind: 'project_session_dispatch',
                    title: '自动巡检项目',
                    payload: { workspaceCwd: projectDir, prompt: '运行健康检查' },
                  }),
                  '```',
                ].join('\n'),
              },
            });
            paBackend!.eventBus.emit({
              type: 'acp/turnFinished',
              payload: { sessionId: sendRes.sessionId, stopReason: 'end_turn' },
            });

            // Give the async auto-approve promise a tick to complete
            await new Promise((resolve) => setTimeout(resolve, 60));
            const afterAuto = await sendRpc<PersonalAgentStatePayload>(
              ws,
              'r19',
              'personalAgent/get',
              {}
            );
            const autoApproval = afterAuto.approvals.find((a) => a.title === '自动巡检项目');
            expect(autoApproval?.status).toBe('executed');
            expect(afterAuto.tasks.some((t) => t.title === '自动巡检项目' && t.status === 'in_progress')).toBe(
              true
            );
          } finally {
            ws.close();
          }
        });

        yield* Deferred.succeed(shutdownSignal, 'test-complete');
        yield* Fiber.await(daemonFiber);
      })
    ).pipe(Effect.provide(mainLayer));

    await Effect.runPromise(program);
  });
});

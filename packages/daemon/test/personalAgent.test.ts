import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from '@effect/vitest';
import { Deferred, Effect, Fiber, Layer } from 'effect';
import { vi } from 'vitest';
import type {
  BotCommandResult,
  PersonalAgentStatePayload,
  PersonalApprovalItem,
  PersonalMemoryItem,
  PersonalTaskItem,
} from '@vscode-chat/shared/daemonProtocol';
import { makeDaemonMainLayer, runDaemonWithSignal } from '../src/mainRuntime.js';
import {
  buildApprovedReplyDraftExecutionPrompt,
  buildPersonalAgentContextPreamble,
  estimateBotContextTokens,
  extractPersonalAgentActions,
  formatPriorBotTurns,
  resolveDispatchModel,
  stripInjectedContextFromTurnText,
  summarizeMilestoneTurn,
  summarizeTurnsWindow,
} from '../src/personalAgentService.js';
import { PersonalAgentStore } from '../src/personalAgentStore.js';
import { callBotRpc } from '../src/cli.js';
import type { StartedDaemonInfo } from '../src/server.js';
import { DuneSqliteStore } from '../src/sqliteStore.js';
import {
  createFakeBackendRegistry,
  openWs,
  sendWsRpc,
  waitUntil,
} from './helpers/fakeBackend.js';

const registry = createFakeBackendRegistry();

const tempDirs: string[] = [];

function makeTempDir(prefix = 'dune-pa-test-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  registry.clear();
  while (tempDirs.length > 0) {
    try {
      fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
    } catch {
      // ignore transient Windows handle release delays
    }
  }
});

async function sendRpc<T = unknown>(
  ws: Parameters<typeof sendWsRpc>[0],
  id: string,
  method: string,
  params: unknown = {}
): Promise<T> {
  const res = await sendWsRpc<T>(ws, id, method, params);
  if (!res.ok) {
    throw new Error(res.error);
  }
  return res.data as T;
}

function withPersonalAgentWs(
  run: (ws: Parameters<typeof sendWsRpc>[0]) => Promise<void>
) {
  const homeDir = makeTempDir('dune-pa-home-');
  const token = 'test-pa-token-123456';
  const mainLayer = Layer.mergeAll(
    makeDaemonMainLayer({ homeDir, dbPath: ':memory:', useFileLogger: false }),
    registry.layer
  );

  return Effect.scoped(
    Effect.gen(function* () {
      const started = yield* Deferred.make<StartedDaemonInfo>();
      const shutdown = yield* Deferred.make<string>();
      const daemon = yield* runDaemonWithSignal(
        {
          host: '127.0.0.1',
          port: 0,
          homeDir,
          token,
          writeStateFile: false,
          keepaliveTickMs: 100,
          onStarted: (info) => {
            Effect.runFork(Deferred.succeed(started, info));
          },
        },
        shutdown
      ).pipe(Effect.forkScoped);
      const info = yield* Deferred.await(started);
      yield* Effect.promise(async () => {
        const ws = await openWs(`ws://127.0.0.1:${info.port}/ws?token=${token}`);
        try {
          await run(ws);
        } finally {
          ws.close();
        }
      });
      yield* Deferred.succeed(shutdown, 'test-complete');
      yield* Fiber.await(daemon);
    })
  ).pipe(Effect.provide(mainLayer));
}

async function createReplyDraft(
  ws: Parameters<typeof sendWsRpc>[0],
  payload: Record<string, unknown>
) {
  const { approval } = await sendRpc<{ approval: PersonalApprovalItem }>(
    ws,
    'create-reply',
    'personalAgent/approvals/create',
    { kind: 'reply_draft', title: '回复 Jira ENG-42', payload }
  );
  return approval;
}

async function getApproval(ws: Parameters<typeof sendWsRpc>[0], id: string) {
  const state = await sendRpc<PersonalAgentStatePayload>(ws, 'get-approval', 'personalAgent/get');
  return state.approvals.find((item) => item.id === id);
}

describe('PersonalAgentStore & helpers', () => {
  it('uses fresh context measurements and estimates tool payloads if usage is stale', () => {
    const turns = [{
      id: 't', role: 'assistant' as const, text: 'Answer', createdAt: 1,
      toolCalls: [{
        sessionId: 's', toolCallId: 'read', title: 'Read',
        rawOutput: '大'.repeat(40_000),
      }],
    }];
    const usage = { usedTokens: 2000, contextWindow: 1_000_000,
      inputTokens: 0, outputTokens: 0, cacheReadTokens: null };
    expect(estimateBotContextTokens({ ...usage, contextTokensFresh: true }, turns)).toBe(2000);
    expect(estimateBotContextTokens({ ...usage, contextTokensFresh: false }, turns)).toBeGreaterThan(16000);
    expect(estimateBotContextTokens({ ...usage, usedTokens: 0 }, turns)).toBeGreaterThan(16000);
  });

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
    expect(preamble).toContain('atlassian-mcp');
    expect(preamble).toContain('"kind":"reply_draft"');
  });

  it('strips keepalive pairs and injected preambles from prior bot turns and enforces budget', () => {
    const injectedUserTurn = [
      '[Personal Agent System Context]',
      'Name: Personal Agent',
      '[Known Project Workspaces]',
      '- stale-repo: /tmp/stale',
      '[End Personal Agent System Context]',
      '',
      '[User Message]',
      'Check status of PR #42',
    ].join('\n');

    expect(stripInjectedContextFromTurnText(injectedUserTurn)).toBe('Check status of PR #42');

    const turns = [
      {
        id: 'k1',
        role: 'user' as const,
        text: '[keepalive 1/24 12:00:00] Automated cache ping. Reply only: pong',
        createdAt: 1,
        isStreaming: false,
      },
      { id: 'k2', role: 'assistant' as const, text: 'pong', createdAt: 2, isStreaming: false },
      { id: 't1', role: 'user' as const, text: injectedUserTurn, createdAt: 3, isStreaming: false },
      {
        id: 't2',
        role: 'assistant' as const,
        text: 'Line 1\n[Known Project Workspaces]\n' + 'x'.repeat(600),
        createdAt: 4,
        isStreaming: false,
      },
      ...Array.from({ length: 12 }, (_, idx) => ({
        id: `extra-${idx}`,
        role: (idx % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
        text: `Turn ${idx} ${'detail '.repeat(60)}`,
        createdAt: 5 + idx,
        isStreaming: false,
      })),
    ];

    const { summary, recentText } = formatPriorBotTurns(turns);
    expect(recentText).not.toContain('keepalive');
    expect(recentText).not.toContain('pong');
    expect(recentText).not.toContain('/tmp/stale');
    expect(recentText.length).toBeLessThanOrEqual(2400);
    expect(summary).toContain('Check status of PR #42');
    expect(summary).not.toContain('keepalive');
    expect(summary).not.toContain('/tmp/stale');
  });

  it('builds approved reply_draft execution prompt targeting Atlassian MCP without rewriting draft', () => {
    const prompt = buildApprovedReplyDraftExecutionPrompt({
      target: 'jira_comment',
      issueKey: 'ENG-42',
      url: 'https://example.atlassian.net/browse/ENG-42',
      draftText: 'Merged into main. Ready for QA.',
      title: 'Reply to ENG-42',
    });

    expect(prompt).toContain('[Approved External Action — Execute Now]');
    expect(prompt).toContain('Jira issue ENG-42');
    expect(prompt).toContain('atlassian-mcp');
    expect(prompt).toContain('Merged into main. Ready for QA.');
    expect(prompt).toContain('Do NOT emit another `personal-agent-action`');
  });

  it('summarizes milestone turns and rolling conversation windows concisely', () => {
    const milestone = summarizeMilestoneTurn({
      id: 't1',
      role: 'assistant',
      text: '已完成 /healthz 接口实现并通过了单测。\n```ts\nexport const ok = true;\n```',
      toolCalls: [
        { sessionId: 's1', toolCallId: 'c1', title: 'edit_file', status: 'completed' },
        { sessionId: 's1', toolCallId: 'c2', title: 'run_tests', status: 'completed' },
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
  it.live('supports continuous thread, action extraction to Approval Inbox, and dispatching a Project Session on approve', () => {
    const homeDir = makeTempDir('dune-pa-home-');
    const projectDir = makeTempDir('dune-pa-proj-');
    const token = 'test-pa-token-123456';

    const mainLayer = Layer.mergeAll(
      makeDaemonMainLayer({
        homeDir,
        dbPath: ':memory:',
        useFileLogger: false,
      }),
      registry.layer
    );

    return Effect.scoped(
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

            const paBackend = registry.find('agy', initial.profile.workspaceCwd);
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

            const projBackend = registry.find('agy', projectDir);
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

            await waitUntil(async () => {
              const state = await sendRpc<PersonalAgentStatePayload>(
                ws,
                `r19-${Date.now()}-${Math.random()}`,
                'personalAgent/get',
                {}
              );
              const autoApproval = state.approvals.find((a) => a.title === '自动巡检项目');
              return autoApproval?.status === 'executed';
            });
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
  });

  it.live('dispatches an edited Jira reply without claiming an external write', () =>
    withPersonalAgentWs(async (ws) => {
      const initial = await sendRpc<PersonalAgentStatePayload>(ws, 'initial', 'personalAgent/get');
      const approval = await createReplyDraft(ws, {
        target: 'jira_comment',
        issueKey: 'ENG-42',
        url: 'https://example.atlassian.net/browse/ENG-42',
        draftText: 'Original draft',
      });
      const decided = await sendRpc<{ approval: PersonalApprovalItem }>(
        ws,
        'approve',
        'personalAgent/approvals/decide',
        {
          id: approval.id,
          decision: 'approve',
          editedPayload: { draftText: 'Fixed and merged. Please verify.' },
        }
      );

      expect(decided.approval.status).toBe('approved');
      expect(decided.approval.payload.draftText).toBe('Fixed and merged. Please verify.');
      await waitUntil(async () => (await getApproval(ws, approval.id))?.status === 'dispatched');
      const state = await sendRpc<PersonalAgentStatePayload>(ws, 'after-dispatch', 'personalAgent/get');
      const dispatched = state.approvals.find((item) => item.id === approval.id);
      expect(dispatched?.result).toMatchObject({
        target: 'jira_comment',
        issueKey: 'ENG-42',
        sessionId: state.profile.sessionId,
        dispatchedVia: 'personal_agent_session',
      });
      expect(state.profile.sessionId).toBeTruthy();

      const backend = registry.find('agy', initial.profile.workspaceCwd)!;
      const prompt = String(backend.sendPrompt.mock.calls[0]?.[1] ?? '');
      expect(prompt).toContain('[Approved External Action — Execute Now]');
      expect(prompt).toContain('Fixed and merged. Please verify.');
      expect(prompt).not.toContain('Original draft');
    })
  );

  it.live('keeps approval non-blocking and persists asynchronous dispatch failure', () =>
    withPersonalAgentWs(async (ws) => {
      const initial = await sendRpc<PersonalAgentStatePayload>(ws, 'initial', 'personalAgent/get');
      await sendRpc(ws, 'start-session', 'personalAgent/send', {
        prompt: 'Prepare a reply',
        displayPrompt: 'Prepare a reply',
      });
      const backend = registry.find('agy', initial.profile.workspaceCwd)!;
      const sessionId = (await sendRpc<PersonalAgentStatePayload>(ws, 'prior', 'personalAgent/get')).profile.sessionId!;
      backend.eventBus.emit({ type: 'acp/turnFinished', payload: { sessionId, stopReason: 'end_turn' } });
      let failDispatch!: (error: Error) => void;
      const gate = new Promise<void>((_, reject) => {
        failDispatch = reject;
      });
      backend.sendPrompt.mockImplementationOnce(() => gate);
      const approval = await createReplyDraft(ws, {
        target: 'jira_comment',
        issueKey: 'ENG-42',
        draftText: 'Original draft',
      });
      const decided = await sendRpc<{ approval: PersonalApprovalItem }>(
        ws,
        'approve',
        'personalAgent/approvals/decide',
        {
          id: approval.id,
          decision: 'approve',
          decisionNote: 'Confirmed',
          editedPayload: { draftText: 'Edited draft' },
        }
      );
      // The approval RPC resolves even though the backend is still blocked.
      expect(decided.approval.status).toBe('approved');
      expect((await getApproval(ws, approval.id))?.status).toBe('approved');
      const duplicate = await sendWsRpc(ws, 'approve-again', 'personalAgent/approvals/decide', {
        id: approval.id,
        decision: 'approve',
      });
      expect(duplicate.ok).toBe(false);
      await waitUntil(() => backend.sendPrompt.mock.calls.length === 2);
      failDispatch(new Error('Backend unavailable'));
      await waitUntil(async () => (await getApproval(ws, approval.id))?.status === 'failed');
      const failed = await getApproval(ws, approval.id);
      expect(failed?.payload.draftText).toBe('Edited draft');
      expect(failed?.decisionNote).toBe('Confirmed');
      expect(failed?.result).toMatchObject({
        target: 'jira_comment',
        issueKey: 'ENG-42',
        error: expect.stringContaining('Backend unavailable'),
      });
      expect(failed?.result).not.toHaveProperty('dispatchedVia');
      expect(backend.sendPrompt).toHaveBeenCalledTimes(2);
    })
  );

  it.live('rejects an executable Jira reply missing issueKey before dispatch', () =>
    withPersonalAgentWs(async (ws) => {
      const approval = await createReplyDraft(ws, {
        target: 'jira_comment',
        draftText: 'Hello',
      });
      const { approval: failed } = await sendRpc<{ approval: PersonalApprovalItem }>(
        ws,
        'approve',
        'personalAgent/approvals/decide',
        { id: approval.id, decision: 'approve' }
      );
      expect(failed.status).toBe('failed');
      expect(failed.result?.error).toContain('issueKey');
      expect(registry.backends.every((backend) => backend.sendPrompt.mock.calls.length === 0)).toBe(true);
    })
  );

  it.live('persists personal chat image blocks and passes them to the backend', () =>
    withPersonalAgentWs(async (ws) => {
      const initial = await sendRpc<PersonalAgentStatePayload>(ws, 'start-image', 'personalAgent/get');
      const data = 'aGVsbG8=';
      const image = { type: 'image', mimeType: 'image/png', data };
      await sendRpc(ws, 'with-image', 'personalAgent/send', {
        prompt: [{ type: 'text', text: 'Inspect this' }, image],
        displayPrompt: 'Inspect this [#image1]',
      });
      const backend = registry.find('agy', initial.profile.workspaceCwd)!;
      expect(backend.sendPrompt.mock.calls[0]?.[1]).toEqual(expect.arrayContaining([image]));
      const state = await sendRpc<PersonalAgentStatePayload>(ws, 'image-state', 'personalAgent/get');
      expect(state.session?.turns.find((turn) => turn.role === 'user')).toMatchObject({
        text: 'Inspect this [#image1]',
        images: [{ token: '[#image1]', mimeType: 'image/png', dataUrl: `data:image/png;base64,${data}` }],
      });
    })
  );

  it.live('renews the executor with newChat without clearing the single Bot conversation', () =>
    withPersonalAgentWs(async (ws) => {
      const sent = await sendRpc<{ ok: true; sessionId: string }>(
        ws,
        'send-first',
        'personalAgent/send',
        { prompt: 'First topic message', displayPrompt: 'First topic message' }
      );
      const firstSessionId = sent.sessionId;
      const initial = await sendRpc<PersonalAgentStatePayload>(
        ws,
        'first-state',
        'personalAgent/get'
      );
      registry.find(initial.profile.backendAgentId, initial.profile.workspaceCwd)!.eventBus.emit({
        type: 'acp/turnFinished',
        payload: { sessionId: firstSessionId, stopReason: 'end_turn' },
      });

      const rotated = await sendRpc<{
        session: { id: string };
        pastChats: Array<{ sessionId: string; title: string }>;
      }>(ws, 'new-chat', 'personalAgent/newChat', {});
      expect(rotated.session.id).not.toBe(firstSessionId);
      const after = await sendRpc<PersonalAgentStatePayload>(
        ws,
        'after-renew',
        'personalAgent/get'
      );
      expect(after.bot?.conversation.id).toBe(initial.bot?.conversation.id);
      expect(after.bot?.conversation.segments).toHaveLength(2);
      expect(after.session?.turns.some((t) => t.text === 'First topic message')).toBe(true);
    })
  );
  it.live(
    'keeps one home thread across 16 exchanges, sends only changed context, and retrieves old exact history after rollover',
    () =>
      withPersonalAgentWs(async (ws) => {
        const initial = await sendRpc<PersonalAgentStatePayload>(
          ws,
          'initial-bot',
          'personalAgent/get'
        );
        const backend = registry.find(
          initial.profile.backendAgentId,
          initial.profile.workspaceCwd
        )!;
        const origin = initial.bot!.conversation.id;
        async function exchange(i: number) {
          const text =
            i === 0
              ? 'Remember cache key: HTTP method separates GET and POST'
              : `Follow-up number ${i}`;
          const sent = await sendRpc<{ sessionId: string }>(ws, `send-${i}`, 'personalAgent/send', {
            prompt: text,
            displayPrompt: text,
          });
          backend.eventBus.emit({
            type: 'acp/agentMessageChunk',
            payload: {
              sessionId: sent.sessionId,
              text: i === 0 ? 'Decision: keep method-aware query keys.' : `Answer ${i}`,
            },
          });
          backend.eventBus.emit({
            type: 'acp/turnFinished',
            payload: { sessionId: sent.sessionId, stopReason: 'end_turn' },
          });
          return sent.sessionId;
        }
        const first = await exchange(0);
        expect(await exchange(1)).toBe(first);
        expect(backend.sendPrompt.mock.calls[1]?.[1]).toBe('Follow-up number 1');
        for (let i = 2; i < 16; i++) await exchange(i);
        let search = await sendRpc<BotCommandResult>(ws, 'search', 'personalAgent/bot', {
          action: 'search',
          query: 'cache key',
        });
        expect(search.messages?.some((m) => m.text.includes('HTTP method'))).toBe(true);
        const message = search.messages!.find((m) => m.text.includes('HTTP method'))!;
        const nearby = await sendRpc<BotCommandResult>(ws, 'history', 'personalAgent/bot', {
          action: 'history',
          messageId: message.id,
          radius: 2,
        });
        expect(nearby.messages?.some((m) => m.text.includes('method-aware query keys'))).toBe(true);
        backend.getSessionUsage.mockReturnValue({
          usedTokens: 64001,
          contextWindow: 1_000_000,
          inputTokens: 64001,
          outputTokens: 0,
          cacheReadTokens: 0,
        });
        const rolled = await exchange(16);
        expect(rolled).not.toBe(first);
        const state = await sendRpc<PersonalAgentStatePayload>(
          ws,
          'after-roll',
          'personalAgent/get'
        );
        expect(state.bot?.conversation.id).toBe(origin);
        expect(state.session?.turns.some((t) => t.text.includes('HTTP method'))).toBe(true);
        expect(state.bot?.conversation.segments).toHaveLength(2);
        search = await sendRpc<BotCommandResult>(ws, 'again', 'personalAgent/bot', {
          action: 'search',
          query: 'cache key',
        });
        expect(search.messages?.some((m) => m.id === message.id)).toBe(true);
      })
  );

  it.live(
    'rotates a long streamed conversation when ACP only reports placeholder or stale usage',
    () =>
      withPersonalAgentWs(async (ws) => {
        const initial = await sendRpc<PersonalAgentStatePayload>(ws, 'initial', 'personalAgent/get');
        const backend = registry.find(initial.profile.backendAgentId, initial.profile.workspaceCwd)!;
        await sendRpc(ws, 'budget', 'personalAgent/bot', {
          action: 'contextPolicy', maxTokens: 8000, agyIdleMinutes: 0, idleMinTokens: 1000,
        });
        const ids: string[] = [];
        for (let i = 0; i < 3; i++) {
          const sent = await sendRpc<{ sessionId: string }>(ws, `send-${i}`, 'personalAgent/send', {
            prompt: i === 0 ? '自定义 queryKey 的唯一性由调用方负责' : `Follow-up ${i}`,
            displayPrompt: i === 0 ? '自定义 queryKey 的唯一性由调用方负责' : `Follow-up ${i}`,
          });
          ids.push(sent.sessionId);
          backend.eventBus.emit({
            type: 'acp/agentMessageChunk',
            payload: { sessionId: sent.sessionId, text: '回答'.repeat(4500) },
          });
          backend.eventBus.emit({
            type: 'acp/turnFinished',
            payload: { sessionId: sent.sessionId, stopReason: 'end_turn' },
          });
          backend.getSessionUsage.mockReturnValue({
            usedTokens: i === 0 ? 0 : 200, contextWindow: 1_000_000,
            inputTokens: 0, outputTokens: 0, cacheReadTokens: null,
            contextTokensFresh: false,
          });
        }
        expect(ids[1]).toBe(ids[0]);
        expect(ids[2]).not.toBe(ids[0]);
        const state = await sendRpc<PersonalAgentStatePayload>(ws, 'after', 'personalAgent/get');
        expect(state.bot?.conversation.id).toBe(initial.bot?.conversation.id);
        expect(state.bot?.conversation.segments).toHaveLength(2);
        const result = await sendRpc<BotCommandResult>(ws, 'search-history', 'personalAgent/bot', {
          action: 'search', query: 'queryKey',
        });
        expect(result.messages?.some((m) => m.text.includes('调用方负责'))).toBe(true);
      })
  );

  it.live(
    'rotates after AGY idle expiry with no authoritative usage and a sub-budget transcript',
    () =>
      withPersonalAgentWs(async (ws) => {
        const initial = await sendRpc<PersonalAgentStatePayload>(ws, 'initial', 'personalAgent/get');
        expect(initial.profile.backendAgentId).toBe('agy');
        const backend = registry.find('agy', initial.profile.workspaceCwd)!;
        await sendRpc(ws, 'budget', 'personalAgent/bot', {
          action: 'contextPolicy',
          maxTokens: 8000,
          agyIdleMinutes: 1,
          idleMinTokens: 1000,
        });
        const first = await sendRpc<{ sessionId: string }>(ws, 'first', 'personalAgent/send', {
          prompt: 'Remember this', displayPrompt: 'Remember this',
        });
        backend.eventBus.emit({
          type: 'acp/agentMessageChunk',
          payload: { sessionId: first.sessionId, text: '回答'.repeat(2000) },
        });
        backend.eventBus.emit({
          type: 'acp/turnFinished',
          payload: { sessionId: first.sessionId, stopReason: 'end_turn' },
        });
        backend.getSessionUsage.mockReturnValue({
          usedTokens: 0, contextWindow: 1_000_000,
          inputTokens: 0, outputTokens: 0, cacheReadTokens: null, contextTokensFresh: false,
        });
        const now = Date.now();
        const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 61_000);
        try {
          const next = await sendRpc<{ sessionId: string }>(ws, 'next', 'personalAgent/send', {
            prompt: 'Continue', displayPrompt: 'Continue',
          });
          expect(next.sessionId).not.toBe(first.sessionId);
          const state = await sendRpc<PersonalAgentStatePayload>(ws, 'after', 'personalAgent/get');
          expect(state.bot?.conversation.id).toBe(initial.bot?.conversation.id);
          expect(state.session?.turns.some((t) => t.text === 'Remember this')).toBe(true);
        } finally {
          clock.mockRestore();
        }
      })
  );

  it.live(
    'runs independent background work while home keeps chatting, deduplicates delivery and receives durable results',
    () =>
      withPersonalAgentWs(async (ws) => {
        const state = await sendRpc<PersonalAgentStatePayload>(
          ws,
          'bot-start',
          'personalAgent/get'
        );
        const cmd = {
          action: 'dispatch',
          title: 'Research background task',
          prompt: 'Inspect status',
          requestId: 'request-one',
          agentId: 'omp',
        };
        const d = await sendRpc<BotCommandResult>(ws, 'dispatch', 'personalAgent/bot', cmd);
        const id = d.run!.id;
        const duplicate = await sendRpc<BotCommandResult>(
          ws,
          'duplicate',
          'personalAgent/bot',
          cmd
        );
        expect(duplicate.run!.id).toBe(id);
        await waitUntil(
          () => !!registry.find('omp', d.run!.workspaceCwd)?.sendPrompt.mock.calls.length
        );
        const worker = registry.find('omp', d.run!.workspaceCwd)!;
        const home = await sendRpc<{ sessionId: string }>(ws, 'home', 'personalAgent/send', {
          prompt: 'Meanwhile hello',
          displayPrompt: 'Meanwhile hello',
        });
        expect(worker.cwd).not.toBe(state.profile.workspaceCwd);
        const sid = worker.sendPrompt.mock.calls[0]![0];
        worker.eventBus.emit({
          type: 'acp/agentMessageChunk',
          payload: { sessionId: sid, text: 'Background check completed: no failing checks.' },
        });
        worker.eventBus.emit({
          type: 'acp/turnFinished',
          payload: { sessionId: sid, stopReason: 'end_turn' },
        });
        const done = await sendRpc<BotCommandResult>(ws, 'run-result', 'personalAgent/bot', {
          action: 'get',
        });
        expect(done.bot.runs.find((r) => r.id === id)).toMatchObject({
          status: 'done',
          result: 'Background check completed: no failing checks.',
        });
        const current = await sendRpc<PersonalAgentStatePayload>(
          ws,
          'current',
          'personalAgent/get'
        );
        expect(current.profile.sessionId).toBe(home.sessionId);
        expect(current.bot?.runs[0]?.conversationId).toBe(state.bot?.conversation.id);
        expect(current.session?.turns.some((t) => t.text === 'Meanwhile hello')).toBe(true);
        expect(
          (
            await sendRpc<BotCommandResult>(ws, 'search-run', 'personalAgent/bot', {
              action: 'search',
              query: 'failing checks',
            })
          ).messages?.length
        ).toBe(1);
        const r = await sendRpc<BotCommandResult>(ws, 'routine', 'personalAgent/bot', {
          action: 'routineCreate',
          title: 'Daily check',
          prompt: 'Read status',
          schedule: { kind: 'interval', everyMinutes: 60 },
        });
        expect(r.routine?.enabled).toBe(true);
        const paused = await sendRpc<BotCommandResult>(ws, 'pause', 'personalAgent/bot', {
          action: 'routineControl',
          id: r.routine!.id,
          operation: 'pause',
        });
        expect(paused.routine?.enabled).toBe(false);
      })
  );
  it.live(
    'executes a due once routine through the resident daemon and exposes it through the CLI RPC',
    () =>
      withPersonalAgentWs(async (ws) => {
        const url = new URL(ws.url);
        const connection = {
          host: url.hostname,
          port: Number(url.port),
          token: url.searchParams.get('token')!,
        };
        const r = await callBotRpc(connection, {
          action: 'routineCreate',
          title: 'One-time check',
          prompt: 'Read status',
          schedule: { kind: 'once', at: Date.now() + 250 },
        });
        await waitUntil(async () =>
          Boolean(
            (await callBotRpc(connection, { action: 'get' })).bot.runs.find(
              (run) => run.routineId === r.routine!.id
            )?.sessionId
          )
        );
        const snapshot = await callBotRpc(connection, { action: 'get' });
        const run = snapshot.bot.runs.find((run) => run.routineId === r.routine!.id)!;
        expect(snapshot.bot.runs.filter((x) => x.routineId === r.routine!.id)).toHaveLength(1);
        expect(snapshot.bot.routines.find((x) => x.id === r.routine!.id)?.enabled).toBe(false);
        const worker = registry.find(run.agentId, run.workspaceCwd)!;
        worker.eventBus.emit({
          type: 'acp/agentMessageChunk',
          payload: { sessionId: run.sessionId!, text: 'Scheduled result' },
        });
        worker.eventBus.emit({
          type: 'acp/turnFinished',
          payload: { sessionId: run.sessionId!, stopReason: 'end_turn' },
        });
        const done = await callBotRpc(connection, { action: 'get' });
        expect(done.bot.runs.find((x) => x.id === run.id)?.result).toBe('Scheduled result');
      })
  );
  it.live(
    'skips keepalive pings for personal agent workspaces while still pinging regular workspaces',
    () =>
      withPersonalAgentWs(async (ws) => {
        const projectDir = makeTempDir('dune-pa-regular-ws-');
        await sendRpc(ws, 'cfg-ka', 'dashboard/updateConfig', {
          keepaliveAgents: ['agy'],
          keepaliveIntervalSeconds: 30,
          keepaliveMaxDurationMinutes: 60,
        });

        const initial = await sendRpc<PersonalAgentStatePayload>(ws, 'pa-init', 'personalAgent/get');
        const paSent = await sendRpc<{ ok: true; sessionId: string }>(
          ws,
          'pa-send',
          'personalAgent/send',
          { prompt: 'Hello personal agent', displayPrompt: 'Hello personal agent' }
        );
        const paBackend = registry.find('agy', initial.profile.workspaceCwd)!;
        paBackend.eventBus.emit({
          type: 'acp/turnFinished',
          payload: { sessionId: paSent.sessionId, stopReason: 'end_turn' },
        });
        ws.send(
          JSON.stringify({
            type: 'subscribe',
            clientPanelId: 'panel-pa',
            cwd: initial.profile.workspaceCwd,
            agentId: 'agy',
            sessionId: paSent.sessionId,
          })
        );

        const created = await sendRpc<{ session: { id: string } }>(
          ws,
          'proj-create',
          'sessions/create',
          {
            cwd: projectDir,
            agentId: 'agy',
          }
        );
        const projectSessionId = created.session.id;
        await sendRpc(ws, 'proj-send', 'prompt/send', {
          cwd: projectDir,
          agentId: 'agy',
          sessionId: projectSessionId,
          prompt: 'Hello project',
          displayPrompt: 'Hello project',
        });
        const projectBackend = registry.find('agy', projectDir)!;
        projectBackend.eventBus.emit({
          type: 'acp/turnFinished',
          payload: { sessionId: projectSessionId, stopReason: 'end_turn' },
        });
        ws.send(
          JSON.stringify({
            type: 'subscribe',
            clientPanelId: 'panel-proj',
            cwd: projectDir,
            agentId: 'agy',
            sessionId: projectSessionId,
          })
        );

        const now = Date.now();
        const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 60_000);
        try {
          await waitUntil(() => projectBackend.sendPrompt.mock.calls.length === 2);
          expect(projectBackend.sendPrompt.mock.calls[1]![1]).toContain('[keepalive 1/');
          expect(paBackend.sendPrompt.mock.calls).toHaveLength(1);
        } finally {
          clock.mockRestore();
        }
      })
  );
});

import { Clipboard, host, mount, signal, Text, View } from 'nsh';
import { Button } from 'nsh/base';
import {
  applyPersonalAgentLiveEvent,
  type DashboardPayload,
  type PersonalAgentStatePayload,
} from '@vscode-chat/client-core';
import type {
  DaemonBroadcastEvent,
  DaemonKnownWorkspacePayload,
  BotCommand,
  BotCommandResult,
  BotRun,
  BotRoutine,
} from '@vscode-chat/shared/daemonProtocol';
import {
  PersonalAgentNativeView,
  type ActiveProjectChatState,
} from '../src/PersonalAgentNativeView';
import type { NativeImageAttachment } from '../src/NativeChatComposer';

const visual = host.params?.visual === true;
const sampleRun = (id: string, title: string, status: BotRun['status'], prompt: string, approvalIds: string[] = []): BotRun => ({
  id, conversationId: 'home', title, prompt, agentId: 'pi', status,
  workspaceCwd: '/bot/runs/' + id, sessionId: status === 'queued' ? null : id + '-worker',
  routineId: null, requestId: id, createdAt: 1759999990000,
  startedAt: status === 'queued' ? null : 1759999991000, finishedAt: null,
  result: null, error: status === 'failed' ? 'Network request timed out.' : null, approvalIds,
});
const state = signal<PersonalAgentStatePayload>({
  profile: {
    id: 'main',
    name: 'Personal Agent',
    persona: '',
    backendAgentId: 'pi',
    sessionId: 'fixture',
    workspaceCwd: '/repo',
    workspaceKey: '/repo',
    autoApproveProjectDispatch: false,
    autoApproveWorkspaces: [],
    maxAutoTurnsPerTask: 10,
    dispatchCooldownSeconds: 0,
    updatedAt: 1,
  },
  connectionState: 'ready',
  session: {
    id: 'fixture',
    title: 'Demo',
    createdAt: 1,
    updatedAt: 1,
    turns: [
      { id: 'user-1', role: 'user', text: 'Review today’s changes.', createdAt: 1760000000000 },
      {
        id: 'response-1',
        role: 'assistant',
        text: '## Review complete\n\n**Two changes** are ready to review.\n\n> Check the migration before release.\n\n' + (visual
          ? '| Ticket | Type | Priority | Title | Updated |\n| --- | --- | --- | --- | --- |\n| OPS-1024 | Story | High | Admin portal: upgrade the runtime and verify deployment compatibility | 2026-12-25 |\n| OPS-1031 | Subtask | P3 | Review database migration and document rollback steps | 2026-12-23 |\n| OPS-1042 | Story | Low | Refresh the release notes for the dashboard update | 2026-12-22 |'
          : '[Release notes](https://example.com)\n\n```ts\nconst ok = true;\n```'),
        thought: 'Inspect changed files.',
        toolCalls: [
          {
            sessionId: 'fixture',
            toolCallId: 'read',
            title: 'Read changelog',
            status: 'completed',
            rawInput: { path: 'CHANGELOG.md' },
            rawOutput: 'Two changes',
          },
        ],
        createdAt: 1760000000100,
        completedAt: 1760000002500,
      },
    ],
  },
  sessionConfig: {
    modelId: 'demo',
    modelName: 'Demo model',
    modelConfigId: 'model',
    availableModels: [
      { value: 'demo', name: 'Demo model' },
      { value: 'other', name: 'Other model' },
    ],
    effortId: 'high',
    effortConfigId: 'effort',
    availableEfforts: [{ value: 'high', name: 'High' }],
  },
  isStreaming: false,
  tasks: [],
  approvals: [
    { id: 'release-approval', personalAgentId: 'main', kind: 'custom', title: 'Approve release plan', summary: 'Two changes passed CI; confirm the release scope.', payload: { draftText: 'Release notes are ready. **Review before publishing.**' }, status: 'pending', decisionNote: null, result: null, createdAt: 1759999992000, decidedAt: null },
    { id: 'draft-approval', personalAgentId: 'main', kind: 'reply_draft', title: 'Send weekly summary?', summary: 'Review the draft before sending.', payload: { draftText: 'Here is this week’s progress.' }, status: 'pending', decisionNote: null, result: null, createdAt: 1759999993000, decidedAt: null },
  ],
  memories: [],
  events: [],
  summaries: [],
  bot: {
    conversation: {
      id: 'home',
      title: 'Personal Agent',
      createdAt: 1760000000000,
      updatedAt: 1760000000000,
      segments: [{ agentId: 'pi', sessionId: 'fixture', startedAt: 1760000000000 }],
    },
    conversations: [],
    contextPolicy: { maxTokens: 64000, agyIdleMinutes: 5, idleMinTokens: 16000 },
    runs: [
      sampleRun('release', 'Prepare release', 'waiting_approval', 'Prepare release notes', ['release-approval']),
      sampleRun('working', 'Investigate cache regressions', 'running', 'Inspect slow requests'),
      sampleRun('queued', 'Check dependencies', 'queued', 'Review new package versions'),
      sampleRun('failed', 'Read staging logs', 'failed', 'Inspect errors'),
      {
        id: 'done',
        conversationId: 'home',
        title: 'Daily workspace review',
        prompt: 'Read changes',
        agentId: 'omp',
        status: 'done',
        workspaceCwd: '/bot/runs/done',
        sessionId: 'worker',
        routineId: null,
        requestId: 'done',
        createdAt: 1759999998000,
        startedAt: 1759999999000,
        finishedAt: 1759999999990,
        result: 'Reviewed 3 PRs. Two need your approval.',
        error: null,
        approvalIds: [],
      },
    ],
    routines: [
      {
        id: 'routine',
        conversationId: 'home',
        title: 'Daily Jira review',
        prompt: 'Read assigned tickets',
        agentId: 'pi',
        schedule: { kind: 'daily', hour: 18, minute: 0, timeZone: 'Asia/Shanghai' },
        enabled: true,
        nextRunAt: 1760001000000,
        lastRunAt: null,
      },
    ],
  },
});

async function botCommand(command: BotCommand): Promise<BotCommandResult> {
  const bot = state().bot!;
  if (command.action === 'dispatch') {
    const run: BotRun = {
      id: 'run-' + bot.runs.length,
      conversationId: bot.conversation.id,
      title: command.title,
      prompt: command.prompt,
      agentId: 'pi',
      status: 'queued',
      workspaceCwd: '/bot/runs/new',
      sessionId: null,
      routineId: null,
      requestId: 'new',
      createdAt: Date.now(),
      startedAt: null,
      finishedAt: null,
      result: null,
      error: null,
      approvalIds: [],
    };
    state.update((s) => ({ ...s, bot: { ...bot, runs: [run, ...bot.runs] } }));
  }
  if (command.action === 'runControl') {
    state.update((s) => ({
      ...s, bot: { ...bot, runs: bot.runs.map((r) =>
        r.id === command.id ? { ...r, status: command.operation === 'stop' ? 'cancelled' : 'queued' } : r
      ) },
    }));
  }
  if (command.action === 'routineCreate') {
    const next: BotRoutine = {
      id: 'new-routine', title: command.title, prompt: command.prompt, agentId: 'pi',
      conversationId: bot.conversation.id, enabled: true, schedule: command.schedule,
      nextRunAt: Date.now() + 3600000, lastRunAt: null,
    };
    state.update((s) => ({ ...s, bot: { ...bot, routines: [next, ...bot.routines] } }));
  }
  if (command.action === 'routineControl')
    state.update((s) => ({
      ...s,
      bot: {
        ...bot,
        routines: bot.routines.map((r) =>
          r.id === command.id ? { ...r, enabled: command.operation === 'resume' } : r
        ),
      },
    }));
  if (command.action === 'contextPolicy')
    state.update((s) => ({
      ...s,
      bot: {
        ...bot,
        contextPolicy: {
          maxTokens: command.maxTokens,
          agyIdleMinutes: command.agyIdleMinutes,
          idleMinTokens: command.idleMinTokens,
        },
      },
    }));
  if (command.action === 'search' || command.action === 'history')
    return {
      bot,
      messages: [
        {
          id: 'older-message',
          conversationId: 'home',
          sessionId: 'old',
          agentId: 'agy',
          role: 'user',
          text: 'Cache key: GET and POST must remain distinct.',
          createdAt: 1759900000000,
        },
      ],
    };
  return { bot: state().bot! };
}

function emit(event: DaemonBroadcastEvent) {
  state.set(
    applyPersonalAgentLiveEvent(state(), {
      type: 'event',
      workspaceKey: '/repo',
      agentId: state().profile.backendAgentId,
      event,
    }).next!
  );
}
const sent = signal('');
const attachmentCount = signal(0);
const copiedText = signal('');
const renewedCount = signal(0);
const sampleSlashCommands = [
  {
    name: 'compact',
    description: 'Compact conversation history',
    kind: 'command' as const,
    insertText: '/compact',
    source: 'backend' as const,
  },
  {
    name: 'fstack-build',
    description: 'Execute an approved PLAN.md step by step',
    kind: 'skill' as const,
    insertText: '/skill:fstack-build',
    filePath: '/skills/fstack-build/SKILL.md',
    source: 'local' as const,
  },
  {
    name: 'break-ui',
    description: 'Stress-test UI with worst-case data',
    kind: 'skill' as const,
    insertText: '/skill:break-ui',
    filePath: '/skills/break-ui/SKILL.md',
    source: 'local' as const,
  },
];

const sampleWorkspaces = signal<DaemonKnownWorkspacePayload[]>([
  {
    cwd: '/repos/vscode-chat',
    workspaceKey: '/repos/vscode-chat',
    name: 'vscode-chat',
    isActive: true,
    sessionCount: 1,
    repoKey: '/repos/vscode-chat',
    repoName: 'vscode-chat',
    branch: 'main',
    isMainWorktree: true,
  },
  {
    cwd: '/repos/vscode-chat-wt-ui',
    workspaceKey: '/repos/vscode-chat-wt-ui',
    name: 'vscode-chat-wt-ui',
    isActive: true,
    sessionCount: 1,
    repoKey: '/repos/vscode-chat',
    repoName: 'vscode-chat',
    branch: 'feat/nsh-multi-chat',
    isMainWorktree: false,
  },
  {
    cwd: '/repos/vscode-chat-wt-idle',
    workspaceKey: '/repos/vscode-chat-wt-idle',
    name: 'vscode-chat-wt-idle',
    isActive: false,
    sessionCount: 0,
    repoKey: '/repos/vscode-chat',
    repoName: 'vscode-chat',
    branch: 'exp/android-drawer',
    isMainWorktree: false,
    discoveredWorktree: true,
  },
  {
    cwd: '/repos/payment-gateway',
    workspaceKey: '/repos/payment-gateway',
    name: 'payment-gateway',
    isActive: false,
    sessionCount: 1,
    repoKey: '/repos/payment-gateway',
    repoName: 'payment-gateway',
    branch: 'main',
    isMainWorktree: true,
  },
  {
    cwd: '/repos/empty-repo',
    workspaceKey: '/repos/empty-repo',
    name: 'empty-repo',
    isActive: false,
    sessionCount: 0,
    repoKey: '/repos/empty-repo',
    repoName: 'empty-repo',
    branch: 'main',
    isMainWorktree: true,
  },
]);
const sampleDashboard = signal<DashboardPayload>({
  daemon: {
    pid: 1,
    port: 53827,
    uptimeMs: 1000,
    activeClients: 1,
    workspaceCount: 2,
    globalKeepalivePaused: false,
  },
  range: 'day',
  todayUsage: { date: '2026-12-30', inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 },
  usageHistory: [],
  periodUsage: {
    startDate: '2026-12-30',
    endDate: '2026-12-30',
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
  },
  periodSeries: [],
  previousPeriodTotal: 0,
  previousPeriodLabel: 'Yesterday',
  quotas: {},
  pricingUpdatedAt: null,
  sessions: [
    {
      workspaceKey: '/repos/vscode-chat-wt-ui',
      agentId: 'agy',
      sessionId: 'proj-sess-1',
      title: 'NSH sidebar and worktree UI',
      modelId: 'demo',
      modelName: 'Demo model',
      effortId: 'high',
      effortLabel: 'High',
      contextUsage: null,
      costUsd: null,
      costSource: null,
      estimatedCacheSavedUsd: null,
      isOpen: true,
      hasActivity: true,
      count: 0,
      maxCount: 0,
      capped: false,
      paused: false,
      globalPaused: false,
      keepaliveEnabled: false,
      createdAt: 1760000005000,
      idleSince: 1760000005000,
      lastPingAt: null,
      nextPingAt: null,
      sending: false,
      lastError: null,
      replyState: 'responding',
      activeTool: null,
      lastTurnError: null,
      unreadCount: 0,
      needsAttention: false,
      todayUsage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 },
      periodUsage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 },
    },
    {
      workspaceKey: '/repos/vscode-chat',
      agentId: 'agy',
      sessionId: 'proj-sess-2',
      title: 'Fix context sanitizer',
      modelId: 'demo',
      modelName: 'Demo model',
      effortId: 'high',
      effortLabel: 'High',
      contextUsage: null,
      costUsd: null,
      costSource: null,
      estimatedCacheSavedUsd: null,
      isOpen: false,
      hasActivity: false,
      count: 0,
      maxCount: 0,
      capped: false,
      paused: false,
      globalPaused: false,
      keepaliveEnabled: false,
      createdAt: 1760000001000,
      idleSince: 1760000001000,
      lastPingAt: null,
      nextPingAt: null,
      sending: false,
      lastError: null,
      replyState: 'idle',
      activeTool: null,
      lastTurnError: null,
      unreadCount: 0,
      needsAttention: false,
      todayUsage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 },
      periodUsage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 },
    },
    {
      workspaceKey: '/repos/payment-gateway',
      agentId: 'pi',
      sessionId: 'proj-sess-3',
      title: 'Webhook retry check',
      modelId: 'demo',
      modelName: 'Demo model',
      effortId: 'high',
      effortLabel: 'High',
      contextUsage: null,
      costUsd: null,
      costSource: null,
      estimatedCacheSavedUsd: null,
      isOpen: false,
      hasActivity: false,
      count: 0,
      maxCount: 0,
      capped: false,
      paused: false,
      globalPaused: false,
      keepaliveEnabled: false,
      createdAt: 1760000000500,
      idleSince: 1760000000500,
      lastPingAt: null,
      nextPingAt: null,
      sending: false,
      lastError: null,
      replyState: 'idle',
      activeTool: null,
      lastTurnError: null,
      unreadCount: 0,
      needsAttention: false,
      todayUsage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 },
      periodUsage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 },
    },
  ],
});
const activeProject = signal<ActiveProjectChatState | null>(null);

async function send(prompt: string, images: NativeImageAttachment[] = []) {
  sent.set(prompt);
  attachmentCount.set(images.length);
  emit({
    type: 'daemon/userTurnAppended',
    payload: {
      prompt,
      timestamp: Date.now(),
      sessionId: 'fixture',
      images: images.map((img, i) => ({
        token: `[#image${i + 1}]`,
        mimeType: img.mimeType,
        dataUrl: `data:${img.mimeType};base64,${img.data}`,
      })),
    },
  });
  emit({
    type: 'acp/agentThoughtChunk',
    payload: { sessionId: 'fixture', text: 'Checking the request' },
  });
  if (visual) {
    emit({ type: 'acp/toolCall', payload: { sessionId: 'fixture', toolCallId: 'live', title: 'Read notes', status: 'in_progress' } });
    emit({ type: 'acp/agentMessageChunk', payload: { sessionId: 'fixture', text: '**Streaming reply**\n\n> Quoted result.' } });
  }
}

mount(() => (
  <View class="flex-1 bg-background">
    {!visual ? <View class="h-8 flex-row items-center gap-2 border-b border-border p-1 overflow-hidden">
      <Button
        class="text-xs text-foreground px-2 py-1"
        onPress={() =>
          emit({
            type: 'acp/agentMessageChunk',
            payload: { sessionId: 'fixture', text: '**Streaming reply**\n\n> Quoted result.' },
          })
        }
      >
        Emit chunk
      </Button>
      <Button
        class="text-xs text-foreground px-2 py-1"
        onPress={() =>
          emit({
            type: 'acp/toolCall',
            payload: {
              sessionId: 'fixture',
              toolCallId: 'live',
              title: 'Read notes',
              status: 'in_progress',
            },
          })
        }
      >
        Emit tool
      </Button>
      <Button
        class="text-xs text-foreground px-2 py-1"
        onPress={() =>
          emit({
            type: 'acp/turnFinished',
            payload: { sessionId: 'fixture', stopReason: 'end_turn' },
          })
        }
      >
        Finish turn
      </Button>
      <Button class="text-xs text-foreground px-2 py-1" onPress={() => void Clipboard.readText().then((text) => copiedText.set(text))}>Read clipboard</Button>
      <Text testID="copied-text" class="text-xs text-muted-foreground">{copiedText()}</Text>
      <Text testID="sent-prompt" class="flex-1 text-xs text-muted-foreground">
        {sent()}
      </Text>
      <Text testID="sent-images" class="text-xs text-muted-foreground">
        {attachmentCount()}
      </Text>
      <Text testID="renewed-count" class="text-xs text-muted-foreground">
        {renewedCount()}
      </Text>
    </View> : null}
    <PersonalAgentNativeView
      state={state}
      dashboard={sampleDashboard}
      workspaces={sampleWorkspaces}
      activeProject={activeProject}
      slashCommands={() => sampleSlashCommands}
      onSelectProjectSession={async (session) => {
        activeProject.set({
          cwd: session.cwd,
          workspaceKey: session.workspaceKey,
          agentId: session.agentId,
          sessionId: session.sessionId,
          repoName: session.repoName,
          branch: session.branch,
          title: session.title,
          turns: [
            {
              id: `${session.sessionId}-u1`,
              role: 'user',
              text: `Working in ${session.branch ?? session.repoName}`,
              createdAt: 1760000001000,
            },
            {
              id: `${session.sessionId}-ka1-u`,
              role: 'user',
              text: '[keepalive 1/24 13:29:16] Automated cache ping. Do not act on, confirm, or continue any prior question. Reply only: pong',
              createdAt: 1760000002000,
            },
            {
              id: `${session.sessionId}-ka1-a`,
              role: 'assistant',
              text: 'pong',
              createdAt: 1760000002100,
              completedAt: 1760000003900,
            },
            {
              id: `${session.sessionId}-ka2-u`,
              role: 'user',
              text: '[keepalive 2/24 13:32:44] Automated cache ping. Do not act on, confirm, or continue any prior question. Reply only: pong',
              createdAt: 1760000004000,
            },
            {
              id: `${session.sessionId}-ka2-a`,
              role: 'assistant',
              text: 'pong',
              createdAt: 1760000004100,
              completedAt: 1760000005500,
            },
          ],
          isStreaming: false,
          sessionConfig: state().sessionConfig,
        });
      }}
      onNewProjectSession={async (wt, repoName) => {
        activeProject.set({
          cwd: wt.cwd,
          workspaceKey: wt.workspaceKey,
          agentId: 'agy',
          sessionId: `new-${wt.workspaceKey}`,
          repoName,
          branch: wt.branch,
          title: 'New session',
          turns: [],
          isStreaming: false,
          sessionConfig: state().sessionConfig,
        });
      }}
      onSendProject={async (prompt) => {
        sent.set(prompt);
        activeProject.update((curr) =>
          curr
            ? {
                ...curr,
                turns: [
                  ...curr.turns,
                  { id: `p-${Date.now()}`, role: 'user', text: prompt, createdAt: Date.now() },
                ],
              }
            : curr
        );
      }}
      onSwitchBackend={async (id) =>
        state.update((s) => ({ ...s, profile: { ...s.profile, backendAgentId: id } }))
      }
      busy={() => false}
      onSend={send}
      onCancel={async () =>
        emit({
          type: 'acp/turnFinished',
          payload: { sessionId: 'fixture', stopReason: 'cancelled' },
        })
      }
      onNewChat={async (prompt, images) => {
        renewedCount.update((n) => n + 1);
        state.update((s) => ({
          ...s,
          bot: {
            ...s.bot!,
            conversation: {
              ...s.bot!.conversation,
              segments: [
                ...s.bot!.conversation.segments,
                { agentId: s.profile.backendAgentId, sessionId: 'next', startedAt: Date.now() },
              ],
            },
          },
        }));
        if (prompt || images?.length) await send(prompt ?? '', images);
      }}
      onSwitchChat={async () => {}}
      onBot={botCommand}
      onDecideApproval={async (id, decision) => {
        state.update((s) => {
          const approvals = s.approvals.map((a) => a.id === id ? { ...a, status: decision === 'approve' ? 'approved' as const : 'rejected' as const, decidedAt: Date.now() } : a);
          const runs = s.bot!.runs.map((run) => run.approvalIds.includes(id) ? { ...run, status: 'done' as const, finishedAt: Date.now() } : run);
          return { ...s, approvals, bot: { ...s.bot!, runs } };
        });
      }}
      onManage={async () => {}}
      onConfig={async (id, value) =>
        state.update((s) => ({
          ...s,
          sessionConfig: {
            ...s.sessionConfig,
            ...(id === 'model' ? { modelId: value } : { effortId: value }),
          },
        }))
      }
    />
  </View>
));

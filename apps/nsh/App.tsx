import { effect, mount, Notifications, signal, Text, View } from 'nsh';
import { Button, TitleBar } from 'nsh/base';
import { FileDialog, Tray, Window } from 'nsh/desktop';
import websocket from 'websocket';
import {
  applyPersonalAgentLiveEvent,
  createNshSocketFactory,
  DaemonRpcClient,
  summarizeDashboard,
  type DaemonHealth,
  type DashboardPayload,
  type PersonalAgentStatePayload,
  type UsageRange,
} from '@vscode-chat/client-core';
import type { AgentId, SlashCommandItem } from '@vscode-chat/shared/protocol';
import {
  appendReferencedSkillsToPrompt,
  resolveReferencedSkills,
} from '@vscode-chat/shared/slashCommands';
import type { DaemonKnownWorkspacePayload } from '@vscode-chat/shared/daemonProtocol';
import {
  PersonalAgentNativeView,
  type ActiveProjectChatState,
} from './src/PersonalAgentNativeView';
import type { NativeImageAttachment } from './src/NativeChatComposer';
import { DashboardNativeView } from './src/DashboardNativeView';
import type { ProjectSessionItem, ProjectWorktreeItem } from './src/botNavigation';

const DEFAULT_DAEMON_URL = 'http://127.0.0.1:53827';

function App() {
  const daemonUrl = signal(DEFAULT_DAEMON_URL);
  const bearerToken = signal('');
  const activeTab = signal<'personal' | 'dashboard'>('personal');
  const usageRange = signal<UsageRange>('day');
  const connected = signal(false);
  const statusText = signal('Disconnected');
  const syncing = signal(false);
  const sending = signal(false);
  const notice = signal<string | null>(null);
  const health = signal<DaemonHealth | null>(null);
  const personalState = signal<PersonalAgentStatePayload | null>(null);
  const dashboardState = signal<DashboardPayload | null>(null);
  const workspaces = signal<DaemonKnownWorkspacePayload[]>([]);
  const activeProject = signal<ActiveProjectChatState | null>(null);
  const personalSlashCommands = signal<SlashCommandItem[]>([]);
  const archivedRepoKeys = signal<string[]>([]);

  let didInitialSync = false;
  let refreshRequest = 0;
  let dashboardRefreshTimer: ReturnType<typeof setTimeout> | null = null;

  function scheduleDashboardRefresh() {
    if (dashboardRefreshTimer !== null) return;
    dashboardRefreshTimer = setTimeout(() => {
      dashboardRefreshTimer = null;
      void refreshDashboardOnly();
    }, 800);
  }

  const client = new DaemonRpcClient({
    baseUrl: DEFAULT_DAEMON_URL,
    socketFactory: createNshSocketFactory(websocket.connect),
  });

  const focusMainWindow = () => {
    Window.get('main')?.focus();
  };

  client.onStatus((isUp, err) => {
    connected.set(isUp);
    statusText.set(isUp ? 'Connected' : err ? `Offline · ${err}` : 'Offline');
  });

  client.onReconnect(() => {
    void refreshPersonalOnly();
  });

  async function refreshPersonalSlashCommands(state: PersonalAgentStatePayload | null) {
    if (!state) return;
    try {
      const res = await client.getSlashCommands(
        state.profile.workspaceCwd,
        state.profile.backendAgentId
      );
      personalSlashCommands.set(res.commands ?? []);
    } catch {
      // Keep existing slash commands if refresh fails.
    }
  }

  async function refreshActiveProjectSlashCommands(proj: ActiveProjectChatState | null) {
    if (!proj) return;
    try {
      const res = await client.getSlashCommands(proj.cwd, proj.agentId);
      activeProject.update((curr) =>
        curr && curr.workspaceKey === proj.workspaceKey && curr.agentId === proj.agentId
          ? { ...curr, slashCommands: res.commands ?? [] }
          : curr
      );
    } catch {
      // Keep existing slash commands if refresh fails.
    }
  }

  client.onEvent((env) => {
    const evtType = env.event?.type ?? '';
    if (evtType.startsWith('dashboard') || evtType.startsWith('quota') || evtType === 'daemon/sessionsUpdated') {
      scheduleDashboardRefresh();
    }
    if (evtType === 'acp/availableCommands') {
      const pa = personalState();
      if (pa && env.workspaceKey === pa.profile.workspaceKey && env.agentId === pa.profile.backendAgentId) {
        void refreshPersonalSlashCommands(pa);
      }
      const proj = activeProject();
      if (proj && env.workspaceKey === proj.workspaceKey && env.agentId === proj.agentId) {
        void refreshActiveProjectSlashCommands(proj);
      }
    }
    const applied = applyPersonalAgentLiveEvent(personalState(), env);
    if (applied.next !== personalState()) {
      personalState.set(applied.next);
    }
    if (applied.error) {
      notice.set(applied.error);
    }
    if (applied.needsFullRefresh) {
      void refreshPersonalOnly();
    }

    const proj = activeProject();
    if (proj && env.workspaceKey === proj.workspaceKey && env.agentId === proj.agentId) {
      const synthetic: PersonalAgentStatePayload = {
        profile: {
          id: 'project',
          name: proj.title,
          persona: '',
          workspaceCwd: proj.cwd,
          workspaceKey: proj.workspaceKey,
          backendAgentId: proj.agentId,
          sessionId: proj.sessionId,
          autoApproveProjectDispatch: false,
          autoApproveWorkspaces: [],
          maxAutoTurnsPerTask: 10,
          dispatchCooldownSeconds: 0,
          updatedAt: 0,
        },
        connectionState: 'ready',
        sessionConfig: proj.sessionConfig,
        session: {
          id: proj.sessionId,
          title: proj.title,
          createdAt: 0,
          updatedAt: 0,
          turns: proj.turns,
        },
        isStreaming: proj.isStreaming,
        tasks: [],
        approvals: [],
        memories: [],
        events: [],
        summaries: [],
      };
      const projApplied = applyPersonalAgentLiveEvent(synthetic, env);
      if (projApplied.next && projApplied.next !== synthetic) {
        activeProject.set({
          ...proj,
          turns: projApplied.next.session?.turns ?? proj.turns,
          isStreaming: projApplied.next.isStreaming,
          sessionConfig: projApplied.next.sessionConfig,
          title: projApplied.next.session?.title || proj.title,
        });
      }
      if (projApplied.error) {
        notice.set(projApplied.error);
      }
      if (projApplied.needsFullRefresh) {
        void reloadActiveProject();
      }
    }
  });

  function subscribePersonalSession(state: PersonalAgentStatePayload) {
    client.subscribe(
      state.profile.workspaceCwd,
      state.profile.backendAgentId,
      state.profile.sessionId
    );
  }

  async function refreshPersonalOnly() {
    const request = ++refreshRequest;
    const before = personalState();
    try {
      const next = await client.getPersonalAgent();
      if (request !== refreshRequest) return;
      const current = personalState();
      // A same-session snapshot requested before a new chunk may lag the live reducer.
      if (current !== before && current?.isStreaming && current.session?.id === next.session?.id) {
        personalState.set({
          ...current,
          bot: next.bot,
          tasks: next.tasks,
          approvals: next.approvals,
          memories: next.memories,
        });
        return;
      }
      personalState.set(next);
      subscribePersonalSession(next);
      if (
        personalSlashCommands().length === 0 ||
        before?.profile.backendAgentId !== next.profile.backendAgentId ||
        before?.profile.workspaceCwd !== next.profile.workspaceCwd
      ) {
        void refreshPersonalSlashCommands(next);
      }
    } catch (err) {
      notice.set(err instanceof Error ? err.message : String(err));
    }
  }

  async function refreshDashboardOnly() {
    try {
      const next = await client.getDashboard(usageRange());
      dashboardState.set(next);
    } catch (err) {
      notice.set(err instanceof Error ? err.message : String(err));
    }
  }

  async function syncAll() {
    if (syncing()) {
      return;
    }
    syncing.set(true);
    notice.set(null);
    try {
      const url = daemonUrl().trim() || DEFAULT_DAEMON_URL;
      const token = bearerToken().trim() || undefined;
      client.setConnection(url, token);
      const h = await client.checkHealth();
      health.set(h);
      const [pa, dash, wsRes] = await Promise.all([
        client.getPersonalAgent(),
        client.getDashboard(usageRange()),
        client.listWorkspaces(),
      ]);
      personalState.set(pa);
      dashboardState.set(dash);
      workspaces.set(wsRes.workspaces ?? []);
      subscribePersonalSession(pa);
      void refreshPersonalSlashCommands(pa);
    } catch (err) {
      notice.set(err instanceof Error ? err.message : String(err));
    } finally {
      syncing.set(false);
    }
  }

  async function handleReconnect() {
    syncing.set(true);
    notice.set(null);
    try {
      const url = daemonUrl().trim() || DEFAULT_DAEMON_URL;
      const token = bearerToken().trim() || undefined;
      client.setConnection(url, token);
      await client.forceReconnect();
      syncing.set(false);
      await syncAll();
    } catch (err) {
      notice.set(err instanceof Error ? err.message : String(err));
      syncing.set(false);
    }
  }

  async function sendPersonalPrompt(prompt: string, images: NativeImageAttachment[] = []) {
    const missingTokens = images
      .map((img, i) => img.token ?? `[#image${i + 1}]`)
      .filter((token) => !prompt.includes(token));
    const displayPrompt = [prompt, ...missingTokens].filter(Boolean).join(' ');
    const skillRefs = resolveReferencedSkills(prompt, personalSlashCommands());
    const effectivePrompt = appendReferencedSkillsToPrompt(prompt, skillRefs);
    return client.sendPersonalMessage(images.length ? [
      ...(effectivePrompt ? [{ type: 'text', text: effectivePrompt }] : []),
      ...images.map(({ mimeType, data }) => ({ type: 'image', mimeType, data })),
    ] : effectivePrompt, undefined, displayPrompt);
  }

  async function handleSendPersonal(prompt: string, images?: NativeImageAttachment[]) {
    sending.set(true);
    notice.set(null);
    try {
      const res = await sendPersonalPrompt(prompt, images);
      const current = personalState();
      if (current && current.profile.sessionId !== res.sessionId) {
        await refreshPersonalOnly();
      }
    } catch (err) {
      notice.set(err instanceof Error ? err.message : String(err));
      throw err;
    } finally {
      sending.set(false);
    }
  }

  async function handleCancelPersonal() {
    try {
      await client.cancelPersonalAgent();
      await refreshPersonalOnly();
    } catch (err) {
      notice.set(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleNewPersonalChat(initialPrompt?: string, images: NativeImageAttachment[] = []) {
    sending.set(true);
    notice.set(null);
    try {
      await client.newPersonalChat();
      await refreshPersonalOnly();
      if (initialPrompt?.trim() || images.length) {
        await sendPersonalPrompt(initialPrompt?.trim() ?? '', images);
      }
    } catch (err) {
      notice.set(err instanceof Error ? err.message : String(err));
      throw err;
    } finally {
      sending.set(false);
    }
  }

  async function handleSwitchPersonalChat(sessionId: string) {
    sending.set(true);
    notice.set(null);
    try {
      await client.switchPersonalChat(sessionId);
      await refreshPersonalOnly();
    } catch (err) {
      notice.set(err instanceof Error ? err.message : String(err));
    } finally {
      sending.set(false);
    }
  }

  async function handlePersonalConfig(id: string, value: string) {
    sending.set(true);
    try {
      const res = await client.setPersonalConfigOption(id, value);
      personalState.update((prev) => (prev ? { ...prev, sessionConfig: res.sessionConfig } : prev));
      if (!personalState()?.profile.sessionId) await refreshPersonalOnly();
    } catch (err) {
      notice.set(err instanceof Error ? err.message : String(err));
    } finally {
      sending.set(false);
    }
  }

  async function handleSwitchBackend(agentId: AgentId) {
    sending.set(true);
    notice.set(null);
    try {
      await client.updatePersonalProfile({ backendAgentId: agentId });
      await refreshPersonalOnly();
    } catch (err) {
      notice.set(err instanceof Error ? err.message : String(err));
    } finally {
      sending.set(false);
    }
  }

  async function handleRefreshQuotas() {
    syncing.set(true);
    try {
      await client.refreshQuotas();
      await refreshDashboardOnly();
    } catch (err) {
      notice.set(err instanceof Error ? err.message : String(err));
    } finally {
      syncing.set(false);
    }
  }

  async function reloadActiveProject() {
    const proj = activeProject();
    if (!proj) return;
    try {
      const loaded = await client.loadSession(proj.cwd, proj.agentId, proj.sessionId);
      const turns = loaded.session?.turns ?? [];
      activeProject.update((curr) =>
        curr && curr.sessionId === proj.sessionId
          ? {
              ...curr,
              turns,
              title: loaded.session?.title || curr.title,
              isStreaming: turns.some((t) => Boolean(t.isStreaming)),
              sessionConfig: loaded.sessionConfig ?? curr.sessionConfig,
              slashCommands: loaded.slashCommands ?? curr.slashCommands,
            }
          : curr
      );
    } catch (err) {
      notice.set(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleSelectProjectSession(session: ProjectSessionItem) {
    sending.set(true);
    notice.set(null);
    try {
      const [initRes, loadRes] = await Promise.all([
        client.initWorkspace(session.cwd, session.agentId),
        client.loadSession(session.cwd, session.agentId, session.sessionId),
      ]);
      const resolvedId = loadRes.session?.id ?? session.sessionId;
      const turns = loadRes.session?.turns ?? [];
      activeProject.set({
        cwd: session.cwd,
        workspaceKey: session.workspaceKey,
        agentId: session.agentId,
        sessionId: resolvedId,
        repoName: session.repoName,
        branch: session.branch,
        title: loadRes.session?.title || session.title,
        turns,
        isStreaming: session.isStreaming || turns.some((t) => Boolean(t.isStreaming)),
        sessionConfig: loadRes.sessionConfig ?? initRes.sessionConfig ?? null,
        slashCommands: loadRes.slashCommands ?? initRes.slashCommands ?? [],
      });
      client.subscribe(session.cwd, session.agentId, resolvedId);
    } catch (err) {
      notice.set(err instanceof Error ? err.message : String(err));
    } finally {
      sending.set(false);
    }
  }

  async function handleNewProjectSession(worktree: ProjectWorktreeItem, repoName: string) {
    sending.set(true);
    notice.set(null);
    const agentId = activeProject()?.agentId ?? personalState()?.profile.backendAgentId ?? 'agy';
    try {
      const initRes = await client.initWorkspace(worktree.cwd, agentId);
      const created = await client.createSession(worktree.cwd, agentId);
      activeProject.set({
        cwd: worktree.cwd,
        workspaceKey: worktree.workspaceKey,
        agentId,
        sessionId: created.session.id,
        repoName,
        branch: worktree.branch,
        title: created.session.title || 'New session',
        turns: created.session.turns ?? [],
        isStreaming: false,
        sessionConfig: created.sessionConfig ?? initRes.sessionConfig ?? null,
        slashCommands: created.slashCommands ?? initRes.slashCommands ?? [],
      });
      client.subscribe(worktree.cwd, agentId, created.session.id);
      void refreshDashboardOnly();
    } catch (err) {
      notice.set(err instanceof Error ? err.message : String(err));
    } finally {
      sending.set(false);
    }
  }

  async function handleSendProject(prompt: string, images: NativeImageAttachment[] = []) {
    const proj = activeProject();
    if (!proj) return;
    sending.set(true);
    notice.set(null);
    try {
      const missingTokens = images
        .map((img, i) => img.token ?? `[#image${i + 1}]`)
        .filter((token) => !prompt.includes(token));
      const displayPrompt = [prompt, ...missingTokens].filter(Boolean).join(' ');
      const skillRefs = resolveReferencedSkills(
        prompt,
        proj.slashCommands ?? personalSlashCommands()
      );
      const effectivePrompt = appendReferencedSkillsToPrompt(prompt, skillRefs);
      await client.sendWorkspacePrompt(
        proj.cwd,
        proj.agentId,
        proj.sessionId,
        images.length
          ? [
              ...(effectivePrompt ? [{ type: 'text', text: effectivePrompt }] : []),
              ...images.map(({ mimeType, data }) => ({ type: 'image', mimeType, data })),
            ]
          : effectivePrompt,
        displayPrompt,
        skillRefs
      );
      void refreshDashboardOnly();
    } catch (err) {
      notice.set(err instanceof Error ? err.message : String(err));
      throw err;
    } finally {
      sending.set(false);
    }
  }

  async function handleCancelProject() {
    const proj = activeProject();
    if (!proj) return;
    try {
      await client.cancelWorkspacePrompt(proj.cwd, proj.agentId, proj.sessionId);
      await reloadActiveProject();
    } catch (err) {
      notice.set(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleProjectConfig(id: string, value: string) {
    const proj = activeProject();
    if (!proj) return;
    sending.set(true);
    try {
      const res = await client.setWorkspaceConfigOption(
        proj.cwd,
        proj.agentId,
        id,
        value,
        proj.sessionId
      );
      activeProject.update((prev) => (prev ? { ...prev, sessionConfig: res.sessionConfig } : prev));
    } catch (err) {
      notice.set(err instanceof Error ? err.message : String(err));
    } finally {
      sending.set(false);
    }
  }

  async function handleSwitchProjectBackend(agentId: AgentId) {
    const proj = activeProject();
    if (!proj || proj.agentId === agentId) return;
    await handleNewProjectSession(
      {
        cwd: proj.cwd,
        workspaceKey: proj.workspaceKey,
        branch: proj.branch,
        isMainWorktree: true,
        sessions: [],
      },
      proj.repoName
    );
  }

  async function handleAddWorkspace() {
    try {
      const folder = await FileDialog.openFolder();
      if (!folder) return;
      await client.addWorkspace(folder);
      const wsRes = await client.listWorkspaces();
      workspaces.set(wsRes.workspaces ?? []);
    } catch (err) {
      notice.set(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleFocusSession(workspaceKey: string, agentId: AgentId, sessionId: string) {
    try {
      await client.focusSession(workspaceKey, agentId, sessionId);
      notice.set(`Focused in VS Code: ${sessionId}`);
    } catch (err) {
      notice.set(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleToggleProjectKeepalive(
    workspaceKey: string,
    agentId: AgentId,
    sessionId: string,
    enabled: boolean
  ) {
    try {
      await client.setSessionKeepalive(workspaceKey, agentId, sessionId, enabled);
      await refreshDashboardOnly();
    } catch (err) {
      notice.set(err instanceof Error ? err.message : String(err));
    }
  }

  effect(() => {
    const off = Notifications.on('press', () => {
      activeTab.set('personal');
      focusMainWindow();
    });
    if (!didInitialSync) {
      didInitialSync = true;
      queueMicrotask(() => {
        void syncAll();
      });
    }
    return off;
  });

  effect(() => {
    Tray.set({
      tooltip: 'Dune',
      title: [{ text: 'Dune' }],
      menu: [
        {
          label: 'Main chat',
          onSelect: () => {
            activeTab.set('personal');
            focusMainWindow();
          },
        },
        {
          label: 'Dashboard',
          onSelect: () => {
            activeTab.set('dashboard');
            focusMainWindow();
          },
        },
        { label: 'Sync Now', onSelect: () => void syncAll() },
      ],
      onClick: focusMainWindow,
    });
    return () => {
      Tray.set(null);
    };
  });

  const activeSessionsCount = () => summarizeDashboard(dashboardState()).activeSessionCount;

  return (
    <View class="flex-1 flex-row bg-background">
      {/* Dashboard uses its original navigation; the Bot has its own integrated sidebar. */}
      {activeTab() === 'dashboard' ? <View class="w-[216px] border-r border-border bg-sidebar justify-between">
        <View>
          <TitleBar class="h-[44px] px-4 justify-center" />

          <View class="px-3 pb-3 gap-1">
            <View class="px-2 pb-2 gap-1">
              <Text class="text-base font-semibold text-foreground">Dune</Text>
              <View class="flex-row items-center gap-1.5">
                <View
                  class={`h-2 w-2 rounded-full ${connected() ? 'bg-green-500' : 'bg-muted-foreground/50'}`}
                />
                <Text class="text-xs text-muted-foreground">{statusText()}</Text>
              </View>
            </View>

            <View
              role="button"
              onPress={() => activeTab.set('personal')}
              class={`flex-row items-center justify-between rounded-lg px-2.5 py-2 ${
                activeTab() === 'personal' ? 'bg-accent' : 'hover:bg-accent/50'
              }`}
            >
              <Text
                class={`text-sm ${
                  activeTab() === 'personal'
                    ? 'font-semibold text-foreground'
                    : 'font-medium text-muted-foreground'
                }`}
              >
                Main chat
              </Text>
            </View>

            <View
              role="button"
              onPress={() => activeTab.set('dashboard')}
              class={`flex-row items-center justify-between rounded-lg px-2.5 py-2 ${
                activeTab() === 'dashboard' ? 'bg-accent' : 'hover:bg-accent/50'
              }`}
            >
              <Text
                class={`text-sm ${
                  activeTab() === 'dashboard'
                    ? 'font-semibold text-foreground'
                    : 'font-medium text-muted-foreground'
                }`}
              >
                Dashboard
              </Text>
              {activeSessionsCount() > 0 ? (
                <View class="rounded-full bg-primary/15 px-1.5 py-0.5">
                  <Text class="text-[11px] font-semibold text-primary">
                    {`${activeSessionsCount()}`}
                  </Text>
                </View>
              ) : null}
            </View>
          </View>
        </View>

        {/* Sidebar Footer */}
        <View class="border-t border-border p-3 gap-2">
          <Text class="font-mono text-[11px] text-muted-foreground">
            {health() ? `127.0.0.1:${health()!.port} · PID ${health()!.pid}` : daemonUrl()}
          </Text>
          <Button
            class="w-full items-center justify-center rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground active:bg-accent"
            disabled={syncing()}
            onPress={() => void syncAll()}
          >
            {syncing() ? 'Syncing...' : 'Sync Daemon'}
          </Button>
        </View>
      </View> : null}

      {/* Main Content Area */}
      <View class="flex-1 bg-background">
        {notice() ? (
          <View class="flex-row items-center justify-between border-b border-border bg-muted/60 px-4 py-1.5">
            <Text class="text-xs text-foreground">{notice()}</Text>
            <View role="button" onPress={() => notice.set(null)}>
              <Text class="text-xs text-muted-foreground">Dismiss</Text>
            </View>
          </View>
        ) : null}

        {activeTab() === 'personal' ? (
          <PersonalAgentNativeView
            state={personalState}
            dashboard={dashboardState}
            workspaces={workspaces}
            activeProject={activeProject}
            slashCommands={personalSlashCommands}
            onSelectProjectSession={handleSelectProjectSession}
            onNewProjectSession={handleNewProjectSession}
            onAddWorkspace={handleAddWorkspace}
            onSendProject={handleSendProject}
            onCancelProject={handleCancelProject}
            onProjectConfig={handleProjectConfig}
            onSwitchProjectBackend={handleSwitchProjectBackend}
            onToggleProjectKeepalive={handleToggleProjectKeepalive}
            archivedRepoKeys={() => new Set(archivedRepoKeys())}
            onArchiveRepo={(repoKey) =>
              archivedRepoKeys.update((prev) => (prev.includes(repoKey) ? prev : [...prev, repoKey]))
            }
            onRestoreRepo={(repoKey) =>
              archivedRepoKeys.update((prev) => prev.filter((k) => k !== repoKey))
            }
            onSwitchBackend={handleSwitchBackend}
            busy={sending}
            onSend={handleSendPersonal}
            onConfig={handlePersonalConfig}
            onCancel={handleCancelPersonal}
            onNewChat={handleNewPersonalChat}
            onSwitchChat={handleSwitchPersonalChat}
            onDashboard={() => activeTab.set('dashboard')}
            onSync={() => void syncAll()}
            syncing={syncing}
            onBot={async (command) => {
              const response = await client.personalBot(command);
              personalState.update((prev) => (prev ? { ...prev, bot: response.bot } : prev));
              return response;
            }}
            onManage={async (method, params) => {
              await client.personalManage(method, params);
              await refreshPersonalOnly();
            }}
            onDecideApproval={async (id, decision) => {
              await client.decideApproval({ id, decision });
              await refreshPersonalOnly();
            }}
          />
        ) : (
          <DashboardNativeView
            daemonUrl={daemonUrl}
            onDaemonUrlChange={(v) => daemonUrl.set(v)}
            bearerToken={bearerToken}
            onBearerTokenChange={(v) => bearerToken.set(v)}
            health={health}
            dashboard={dashboardState}
            usageRange={usageRange}
            onUsageRangeChange={(r) => {
              usageRange.set(r);
              if (connected()) {
                void refreshDashboardOnly();
              }
            }}
            busy={syncing}
            onReconnect={handleReconnect}
            onRefreshQuotas={handleRefreshQuotas}
            onFocusSession={handleFocusSession}
          />
        )}
      </View>
    </View>
  );
}

mount(() => (
  <Window
    id="main"
    title="Dune"
    defaultSize={{ width: 1200, height: 740 }}
    titleBar={{ style: 'hidden', height: 44 }}
    backdrop="window"
  >
    {App}
  </Window>
));

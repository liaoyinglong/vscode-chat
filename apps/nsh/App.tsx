import { effect, mount, Notifications, signal, Text, View } from 'nsh';
import { Button, TitleBar } from 'nsh/base';
import { Tray, Window } from 'nsh/desktop';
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
import type { AgentId } from '@vscode-chat/shared/protocol';
import { PersonalAgentNativeView } from './src/PersonalAgentNativeView';
import type { NativeImageAttachment } from './src/NativeChatComposer';
import { DashboardNativeView } from './src/DashboardNativeView';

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

  let didInitialSync = false;
  let refreshRequest = 0;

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

  client.onEvent((env) => {
    const evtType = env.event?.type ?? '';
    if (evtType.startsWith('dashboard') || evtType.startsWith('quota')) {
      void refreshDashboardOnly();
      return;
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
      const [pa, dash] = await Promise.all([
        client.getPersonalAgent(),
        client.getDashboard(usageRange()),
      ]);
      personalState.set(pa);
      dashboardState.set(dash);
      subscribePersonalSession(pa);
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
    const displayPrompt = [prompt, ...images.map((_, i) => `[#image${i + 1}]`)].filter(Boolean).join(' ');
    return client.sendPersonalMessage(images.length ? [
      ...(prompt ? [{ type: 'text', text: prompt }] : []),
      ...images.map(({ mimeType, data }) => ({ type: 'image', mimeType, data })),
    ] : prompt, undefined, displayPrompt);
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

  async function handleFocusSession(workspaceKey: string, agentId: AgentId, sessionId: string) {
    try {
      await client.focusSession(workspaceKey, agentId, sessionId);
      notice.set(`Focused in VS Code: ${sessionId}`);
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
      tooltip: 'DuneAgent',
      title: [{ text: 'Dune' }],
      menu: [
        {
          label: 'Personal Agent',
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
              <Text class="text-base font-semibold text-foreground">DuneAgent</Text>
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
                Personal Agent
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
    title="DuneAgent"
    defaultSize={{ width: 1040, height: 740 }}
    titleBar={{ style: 'hidden', height: 44 }}
    backdrop="window"
  >
    {App}
  </Window>
));

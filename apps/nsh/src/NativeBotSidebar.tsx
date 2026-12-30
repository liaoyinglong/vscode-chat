import { Scroll, signal, Text, View } from 'nsh';
import { Button, TitleBar, Tooltip } from 'nsh/base';
import { BotIcon, type BotIconName } from './BotIcon';
import type {
  DaemonKnownWorkspacePayload,
  PersonalAgentStatePayload,
} from '@vscode-chat/shared/daemonProtocol';
import type { DashboardSession } from '@vscode-chat/client-core';
import {
  activityRows,
  groupWorkspacesByRepo,
  type ActiveProjectSelection,
  type BotFocus,
  type BotPage,
  type ProjectSessionItem,
  type ProjectWorktreeItem,
} from './botNavigation';

export function NativeBotSidebar(props: {
  state: () => PersonalAgentStatePayload | null;
  page: () => BotPage;
  focus: () => BotFocus | null;
  navigate: (page: BotPage, focus?: BotFocus | null) => void;
  workspaces?: () => DaemonKnownWorkspacePayload[];
  dashboardSessions?: () => DashboardSession[];
  activeProject?: () => ActiveProjectSelection | null;
  onSelectProjectSession?: (session: ProjectSessionItem) => void;
  onNewProjectSession?: (worktree: ProjectWorktreeItem, repoName: string) => void;
  onAddWorkspace?: () => void;
  onDashboard?: () => void;
  onSync?: () => void;
  syncing?: () => boolean;
  compact?: boolean;
}) {
  const collapsedRepos = signal<Record<string, boolean>>({});
  const expandedInactive = signal<Record<string, boolean>>({});

  const groups = () => activityRows(props.state());
  const needCount = () => groups().needs.length;
  const projectData = () =>
    groupWorkspacesByRepo(props.workspaces?.() ?? [], props.dashboardSessions?.() ?? []);

  const isNavSelected = (page: BotPage) => props.page() === page && !props.focus();

  const toggleRepo = (repoKey: string) => {
    collapsedRepos.update((prev) => ({ ...prev, [repoKey]: !prev[repoKey] }));
  };

  const toggleInactive = (repoKey: string) => {
    expandedInactive.update((prev) => ({ ...prev, [repoKey]: !prev[repoKey] }));
  };

  const nav = (
    id: BotPage | 'dashboard',
    icon: BotIconName,
    title: string,
    onPress: () => void,
    selected: boolean,
    counter = 0
  ) => (
    <Button
      testID={`bot-tab-${id}`}
      accessibilityLabel={title}
      class={`flex-row items-center gap-2 rounded-lg px-2.5 py-2 ${selected ? 'bg-sidebar-accent' : 'hover:bg-sidebar-accent'}`}
      onPress={onPress}
    >
      <BotIcon name={icon} tone={selected ? 'foreground' : 'muted-foreground'} />
      <Text
        class={`${props.compact ? '' : 'flex-1'} text-sm ${selected ? 'font-semibold text-foreground' : 'text-muted-foreground'}`}
      >
        {title}
      </Text>
      {counter ? (
        <View class="rounded-full bg-amber-500/15 px-1.5">
          <Text class="text-xs text-amber-500">{counter}</Text>
        </View>
      ) : null}
    </Button>
  );

  if (props.compact) {
    return (
      <View class="flex-row flex-wrap items-center gap-1 bg-sidebar px-2 py-1">
        {nav('chat', 'chat', 'Chat', () => props.navigate('chat'), isNavSelected('chat'))}
        {nav('runs', 'today', 'Today', () => props.navigate('runs'), isNavSelected('runs'), needCount())}
        {props.onDashboard
          ? nav('dashboard', 'dashboard', 'Dashboard', props.onDashboard, false)
          : null}
        <Button
          testID="bot-tab-history"
          class="rounded-md px-2 py-2 text-sm text-foreground"
          accessibilityLabel="Search"
          onPress={() => props.navigate('history')}
        >
          <BotIcon name="search" />
        </Button>
        <Button
          testID="bot-tab-settings"
          class="rounded-md px-2 py-2 text-sm text-foreground"
          accessibilityLabel="Settings"
          onPress={() => props.navigate('settings')}
        >
          <BotIcon name="settings" />
        </Button>
      </View>
    );
  }

  const isSessionActive = (sessionId: string) =>
    props.page() === 'project' && props.activeProject?.()?.sessionId === sessionId;

  return (
    <View class="w-[244px] shrink-0 bg-sidebar">
      <TitleBar class="h-[44px] items-center justify-end gap-1.5 pr-3">
        <Text class="text-xs font-semibold text-muted-foreground">Dune</Text>
        <Button
          testID="bot-tab-history"
          accessibilityLabel="Search (Cmd/Ctrl+K)"
          tooltip={
            <Tooltip offset={6} class="rounded-md border border-border bg-popover px-2 py-1 shadow-md">
              <Text class="text-xs text-popover-foreground">Search projects & history (Cmd/Ctrl+K)</Text>
            </Tooltip>
          }
          class="rounded-md px-2 py-1 text-base text-muted-foreground hover:bg-sidebar-accent"
          onPress={() => props.navigate('history')}
        >
          <BotIcon name="search" />
        </Button>
      </TitleBar>

      {/* Top primary nav: Main chat / Today / Dashboard */}
      <View class="px-2.5 pt-1 pb-2 gap-0.5">
        {nav('chat', 'chat', 'Main chat', () => props.navigate('chat'), isNavSelected('chat'))}
        {nav('runs', 'today', 'Today', () => props.navigate('runs'), isNavSelected('runs'), needCount())}
        {props.onDashboard
          ? nav('dashboard', 'dashboard', 'Dashboard', props.onDashboard, false)
          : null}
      </View>

      {/* Middle scroll: Active pinned card + Projects (Repo -> Worktree -> Sessions) */}
      <Scroll class="flex-1 min-h-0" contentClass="px-2.5 pb-3 gap-3">
        {projectData().activeSessions.length > 0 ? (
          <View testID="sidebar-active-section" class="rounded-xl bg-background/60 p-1.5 gap-0.5">
            <View class="flex-row items-center justify-between px-2 py-1">
              <Text class="text-[11px] font-semibold text-muted-foreground">
                Active ({projectData().activeSessions.length})
              </Text>
            </View>
            {projectData().activeSessions.map((session) => (
              <Button
                testID={`sidebar-active-${session.sessionId}`}
                class={`flex-row items-start gap-2 rounded-lg px-2 py-1.5 ${isSessionActive(session.sessionId) ? 'bg-sidebar-accent' : 'hover:bg-sidebar-accent'}`}
                onPress={() => props.onSelectProjectSession?.(session)}
              >
                <View class="mt-1.5 h-1.5 w-1.5 rounded-full bg-link shrink-0" />
                <View class="flex-1 min-w-0 gap-0.5">
                  <Text class="text-xs font-medium text-foreground" style={{ numberOfLines: 1 }}>
                    {session.title}
                  </Text>
                  <Text class="font-mono text-[10px] text-muted-foreground" style={{ numberOfLines: 1 }}>
                    {session.repoName}
                    {session.branch ? ` · ${session.branch}` : ''}
                  </Text>
                </View>
              </Button>
            ))}
          </View>
        ) : null}

        <View class="gap-1">
          <View class="flex-row items-center justify-between px-2 py-0.5">
            <Text class="text-[11px] font-semibold text-muted-foreground">PROJECTS</Text>
            {props.onAddWorkspace ? (
              <Button
                testID="sidebar-add-workspace"
                accessibilityLabel="Add project folder"
                class="h-5 w-5 items-center justify-center rounded-md hover:bg-sidebar-accent"
                onPress={props.onAddWorkspace}
              >
                <BotIcon name="plus" size={12} />
              </Button>
            ) : null}
          </View>

          {projectData().repos.length === 0 ? (
            <Text class="px-2 py-1 text-xs text-muted-foreground">No project workspaces yet</Text>
          ) : (
            projectData().repos.map((repo) => {
              const isCollapsed = () => Boolean(collapsedRepos()[repo.repoKey]);
              const isSingleWorktree = repo.worktrees.length === 1;
              const singleWt = repo.worktrees[0]!;
              const visibleWts = repo.worktrees.filter(
                (wt) => wt.isMainWorktree || wt.sessions.length > 0
              );
              const inactiveWts = repo.worktrees.filter(
                (wt) => !wt.isMainWorktree && wt.sessions.length === 0
              );
              const showInactive = () => Boolean(expandedInactive()[repo.repoKey]);

              const renderWorktreeRow = (wt: ProjectWorktreeItem, muted = false) => (
                <View class="gap-0.5">
                  <View class="flex-row items-center gap-1.5 rounded-md px-1.5 py-1 hover:bg-sidebar-accent">
                    <BotIcon name={wt.isMainWorktree ? 'home' : 'branch'} size={12} />
                    <Text
                      class={`flex-1 font-mono text-[11px] ${muted ? 'text-muted-foreground' : 'text-foreground'}`}
                      style={{ numberOfLines: 1 }}
                    >
                      {wt.branch || wt.cwd.split(/[/\\]/).pop() || wt.cwd}
                    </Text>
                    <Button
                      testID={`worktree-new-${wt.workspaceKey}`}
                      accessibilityLabel={`New session in ${wt.branch || wt.cwd}`}
                      class="h-5 w-5 shrink-0 items-center justify-center rounded hover:bg-accent"
                      onPress={() => props.onNewProjectSession?.(wt, repo.repoName)}
                    >
                      <BotIcon name="plus" size={11} />
                    </Button>
                  </View>
                  {wt.sessions.slice(0, 6).map((session) => (
                    <Button
                      testID={`sidebar-session-${session.sessionId}`}
                      class={`flex-row items-center gap-2 rounded-md px-2 py-1.5 ${isSessionActive(session.sessionId) ? 'bg-sidebar-accent' : 'hover:bg-sidebar-accent'}`}
                      onPress={() => props.onSelectProjectSession?.(session)}
                    >
                      <View
                        class={`h-1.5 w-1.5 rounded-full shrink-0 ${session.isStreaming ? 'bg-link' : 'bg-border'}`}
                      />
                      <Text
                        class={`flex-1 text-xs ${isSessionActive(session.sessionId) ? 'font-medium text-foreground' : 'text-muted-foreground'}`}
                        style={{ numberOfLines: 1 }}
                      >
                        {session.title}
                      </Text>
                    </Button>
                  ))}
                </View>
              );

              return (
                <View class="gap-0.5" testID={`sidebar-repo-${repo.repoName}`}>
                  <View class="flex-row items-center gap-1">
                    <Button
                      class="flex-1 flex-row items-center gap-1.5 rounded-md px-1.5 py-1.5 hover:bg-sidebar-accent"
                      onPress={() => toggleRepo(repo.repoKey)}
                    >
                      <BotIcon name={isCollapsed() ? 'chevronRight' : 'chevronDown'} size={12} />
                      <BotIcon name="folder" size={13} tone="foreground" />
                      <Text class="flex-1 text-xs font-semibold text-foreground" style={{ numberOfLines: 1 }}>
                        {repo.repoName}
                      </Text>
                    </Button>
                    {isSingleWorktree ? (
                      <Button
                        testID={`worktree-new-${singleWt.workspaceKey}`}
                        accessibilityLabel={`New session in ${repo.repoName}`}
                        class="h-5 w-5 shrink-0 items-center justify-center rounded hover:bg-sidebar-accent"
                        onPress={() => props.onNewProjectSession?.(singleWt, repo.repoName)}
                      >
                        <BotIcon name="plus" size={11} />
                      </Button>
                    ) : null}
                  </View>

                  {!isCollapsed() ? (
                    <View class="pl-3.5 gap-1">
                      {isSingleWorktree ? (
                        singleWt.sessions.slice(0, 6).map((session) => (
                          <Button
                            testID={`sidebar-session-${session.sessionId}`}
                            class={`flex-row items-center gap-2 rounded-md px-2 py-1.5 ${isSessionActive(session.sessionId) ? 'bg-sidebar-accent' : 'hover:bg-sidebar-accent'}`}
                            onPress={() => props.onSelectProjectSession?.(session)}
                          >
                            <View
                              class={`h-1.5 w-1.5 rounded-full shrink-0 ${session.isStreaming ? 'bg-link' : 'bg-border'}`}
                            />
                            <Text
                              class={`flex-1 text-xs ${isSessionActive(session.sessionId) ? 'font-medium text-foreground' : 'text-muted-foreground'}`}
                              style={{ numberOfLines: 1 }}
                            >
                              {session.title}
                            </Text>
                          </Button>
                        ))
                      ) : (
                        <>
                          {visibleWts.map((wt) => renderWorktreeRow(wt))}
                          {inactiveWts.length > 0 ? (
                            <View class="gap-0.5">
                              <Button
                                testID={`toggle-inactive-${repo.repoName}`}
                                class="flex-row items-center gap-1 px-1.5 py-1 hover:bg-sidebar-accent rounded-md"
                                onPress={() => toggleInactive(repo.repoKey)}
                              >
                                <BotIcon name={showInactive() ? 'chevronDown' : 'chevronRight'} size={11} />
                                <Text class="text-[11px] text-muted-foreground">
                                  {inactiveWts.length} inactive {inactiveWts.length === 1 ? 'worktree' : 'worktrees'}
                                </Text>
                              </Button>
                              {showInactive() ? inactiveWts.map((wt) => renderWorktreeRow(wt, true)) : null}
                            </View>
                          ) : null}
                        </>
                      )}
                    </View>
                  ) : null}
                </View>
              );
            })
          )}
        </View>
      </Scroll>

      {/* Compact single-row footer: Daemon status left + Settings gear icon right */}
      <View class="h-[42px] flex-row items-center justify-between px-3">
        <Button
          class="flex-row items-center gap-1.5 rounded-md px-1.5 py-1 hover:bg-sidebar-accent"
          disabled={props.syncing?.()}
          onPress={() => props.onSync?.()}
        >
          <View
            class={`h-1.5 w-1.5 rounded-full ${props.state()?.connectionState === 'ready' ? 'bg-link' : 'bg-muted-foreground'}`}
          />
          <Text class="text-[11px] text-muted-foreground">
            {props.syncing?.()
              ? 'Connecting…'
              : props.state()?.connectionState === 'ready'
                ? 'Daemon · Local'
                : 'Reconnect'}
          </Text>
        </Button>
        <Button
          testID="bot-tab-settings"
          accessibilityLabel="Settings"
          tooltip={
            <Tooltip offset={6} class="rounded-md border border-border bg-popover px-2 py-1 shadow-md">
              <Text class="text-xs text-popover-foreground">Settings</Text>
            </Tooltip>
          }
          class={`h-7 w-7 items-center justify-center rounded-md ${['settings', 'memory', 'routines', 'items'].includes(props.page()) ? 'bg-sidebar-accent' : 'hover:bg-sidebar-accent'}`}
          onPress={() => props.navigate('settings')}
        >
          <BotIcon
            name="settings"
            size={15}
            tone={['settings', 'memory', 'routines', 'items'].includes(props.page()) ? 'foreground' : 'muted-foreground'}
          />
        </Button>
      </View>
    </View>
  );
}

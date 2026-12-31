import { Overlay, Scroll, signal, Text, View, type Point, type ViewRef } from 'nsh';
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
  type ProjectRepoGroup,
  type ProjectSessionItem,
  type ProjectSortMode,
  type ProjectWorktreeItem,
} from './botNavigation';

const SORT_CYCLE: ProjectSortMode[] = ['recent', 'status', 'name'];
const SORT_LABELS: Record<ProjectSortMode, string> = {
  recent: 'Recent',
  status: 'Status',
  name: 'Name',
};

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
  sortMode?: () => ProjectSortMode;
  onChangeSortMode?: (mode: ProjectSortMode) => void;
  archivedRepoKeys?: () => ReadonlySet<string>;
  onArchiveRepo?: (repoKey: string) => void;
  onDashboard?: () => void;
  onSync?: () => void;
  syncing?: () => boolean;
  compact?: boolean;
  width?: () => number;
  onToggleSidebar?: () => void;
}) {
  const collapsedRepos = signal<Record<string, boolean>>({});
  const expandedInactive = signal<Record<string, boolean>>({});
  const contextRepo = signal<{ repo: ProjectRepoGroup; anchor: Point } | null>(null);
  const sortMenuOpen = signal(false);
  let sortTriggerRef: ViewRef | undefined;

  const groups = () => activityRows(props.state());
  const needCount = () => groups().needs.length;
  const currentSort = () => props.sortMode?.() ?? 'recent';
  const projectData = () =>
    groupWorkspacesByRepo(props.workspaces?.() ?? [], props.dashboardSessions?.() ?? [], {
      sortMode: currentSort(),
      archivedRepoKeys: props.archivedRepoKeys?.(),
    });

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
        {nav('dashboard', 'dashboard', 'Dashboard', () => props.navigate('dashboard'), isNavSelected('dashboard'))}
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
    <View class="shrink-0 bg-sidebar" style={{ width: props.width?.() ?? 244 }}>
      <TitleBar class="h-[44px] items-center justify-end gap-1 pr-2">
        <Text class="text-xs font-semibold text-muted-foreground">Dune</Text>
        <Button
          testID="bot-tab-history"
          accessibilityLabel="Search (Cmd/Ctrl+K)"
          tooltip={
            <Tooltip offset={6} class="rounded-md border border-border bg-popover px-2 py-1 shadow-md">
              <Text class="text-xs text-popover-foreground">Search projects & history (Cmd/Ctrl+K)</Text>
            </Tooltip>
          }
          class="rounded-md px-1.5 py-1 text-base text-muted-foreground hover:bg-sidebar-accent"
          onPress={() => props.navigate('history')}
        >
          <BotIcon name="search" size={15} />
        </Button>
        {props.onToggleSidebar ? (
          <Button
            testID="sidebar-toggle"
            accessibilityLabel="Collapse sidebar (Cmd/Ctrl+\\)"
            tooltip={
              <Tooltip offset={6} class="rounded-md border border-border bg-popover px-2 py-1 shadow-md">
                <Text class="text-xs text-popover-foreground">Toggle sidebar (Cmd/Ctrl+\)</Text>
              </Tooltip>
            }
            class="rounded-md px-1.5 py-1 text-muted-foreground hover:bg-sidebar-accent"
            onPress={props.onToggleSidebar}
          >
            <BotIcon name="sidebar" size={15} />
          </Button>
        ) : null}
      </TitleBar>

      {/* Top primary nav: New chat + Main chat / Today / Dashboard */}
      <View class="px-2.5 pt-1 pb-2 gap-0.5">
        <Button
          testID="bot-tab-new-chat"
          accessibilityLabel="New chat"
          class={`mb-1 flex-row items-center gap-2 rounded-lg border px-2.5 py-2 ${
            isNavSelected('new-chat')
              ? 'border-input bg-background shadow-sm'
              : 'border-border bg-background/80 hover:bg-background'
          }`}
          onPress={() => props.navigate('new-chat')}
        >
          <BotIcon name="newChat" size={14} tone="foreground" />
          <Text class="flex-1 text-sm font-semibold text-foreground">New chat</Text>
        </Button>
        {nav('chat', 'chat', 'Main chat', () => props.navigate('chat'), isNavSelected('chat'))}
        {nav('runs', 'today', 'Today', () => props.navigate('runs'), isNavSelected('runs'), needCount())}
        {nav('dashboard', 'dashboard', 'Dashboard', () => props.navigate('dashboard'), isNavSelected('dashboard'))}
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
          <View class="flex-row items-center justify-between pl-2 pr-1 py-0.5">
            <Text class="text-[11px] font-semibold text-muted-foreground">PROJECTS</Text>
            <View class="flex-row items-center gap-1">
              {props.onChangeSortMode ? (
                <View ref={(ref) => { sortTriggerRef = ref; }}>
                  <Button
                    testID="sidebar-sort-projects"
                    accessibilityLabel="Sort projects"
                    class="h-6 flex-row items-center gap-0.5 rounded-md px-1.5 hover:bg-sidebar-accent"
                    onPress={() => sortMenuOpen.update((v) => !v)}
                  >
                    <Text class="text-[11px] font-medium text-muted-foreground">
                      {SORT_LABELS[currentSort()]} ▾
                    </Text>
                  </Button>
                </View>
              ) : null}
              {props.onAddWorkspace ? (
                <Button
                  testID="sidebar-add-workspace"
                  accessibilityLabel="Add project folder"
                  class="h-6 w-6 shrink-0 items-center justify-center rounded-md hover:bg-sidebar-accent"
                  onPress={props.onAddWorkspace}
                >
                  <BotIcon name="plus" size={12} />
                </Button>
              ) : null}
            </View>
          </View>

          {projectData().repos.length === 0 ? (
            <Text class="px-2 py-1 text-xs text-muted-foreground">No project workspaces yet</Text>
          ) : (
            projectData().repos.map((repo) => {
              const isCollapsed = () => Boolean(collapsedRepos()[repo.repoKey]);
              const isSingleWorktree = repo.worktrees.length === 1;
              const singleWt = repo.worktrees[0]!;
              const hasExpandableChildren = !isSingleWorktree || singleWt.sessions.length > 0;
              const visibleWts = repo.worktrees.filter(
                (wt) => wt.isMainWorktree || wt.sessions.length > 0
              );
              const inactiveWts = repo.worktrees.filter(
                (wt) => !wt.isMainWorktree && wt.sessions.length === 0
              );
              const showInactive = () => Boolean(expandedInactive()[repo.repoKey]);

              const renderWorktreeRow = (wt: ProjectWorktreeItem, muted = false) => (
                <View class="gap-0.5">
                  <View class="flex-row items-center gap-1.5 rounded-md pl-1.5 pr-1 py-1 hover:bg-sidebar-accent">
                    <View class="w-4 shrink-0 items-center justify-center">
                      <BotIcon name={wt.isMainWorktree ? 'home' : 'branch'} size={12} />
                    </View>
                    <Text
                      class={`flex-1 font-mono text-[11px] ${muted ? 'text-muted-foreground' : 'text-foreground'}`}
                      style={{ numberOfLines: 1 }}
                    >
                      {wt.branch || wt.cwd.split(/[/\\]/).pop() || wt.cwd}
                    </Text>
                    <Button
                      testID={`worktree-new-${wt.workspaceKey}`}
                      accessibilityLabel={`New session in ${wt.branch || wt.cwd}`}
                      class="h-6 w-6 shrink-0 items-center justify-center rounded-md hover:bg-accent"
                      onPress={() => props.onNewProjectSession?.(wt, repo.repoName)}
                    >
                      <BotIcon name="plus" size={12} />
                    </Button>
                  </View>
                  {wt.sessions.slice(0, 6).map((session) => (
                    <Button
                      testID={`sidebar-session-${session.sessionId}`}
                      class={`flex-row items-center gap-2 rounded-md pl-3 pr-2 py-1.5 ${isSessionActive(session.sessionId) ? 'bg-sidebar-accent' : 'hover:bg-sidebar-accent'}`}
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
                <View
                  class="gap-0.5"
                  testID={`sidebar-repo-${repo.repoName}`}
                  onContextMenu={(e) => {
                    if (!props.onArchiveRepo) return;
                    contextRepo.set({ repo, anchor: e.pagePosition });
                  }}
                >
                  <View class="flex-row items-center gap-1 pr-1">
                    <Button
                      testID={`sidebar-repo-btn-${repo.repoName}`}
                      class="flex-1 min-w-0 flex-row items-center gap-1.5 rounded-md pl-1.5 pr-1 py-1.5 hover:bg-sidebar-accent"
                      onPress={() => {
                        if (hasExpandableChildren) {
                          toggleRepo(repo.repoKey);
                        } else {
                          props.onNewProjectSession?.(singleWt, repo.repoName);
                        }
                      }}
                    >
                      <View class="w-4 shrink-0 items-center justify-center">
                        {hasExpandableChildren ? (
                          <BotIcon name={isCollapsed() ? 'chevronRight' : 'chevronDown'} size={12} />
                        ) : null}
                      </View>
                      <View class="w-4 shrink-0 items-center justify-center">
                        <BotIcon name="folder" size={13} tone="foreground" />
                      </View>
                      <Text class="flex-1 text-xs font-semibold text-foreground" style={{ numberOfLines: 1 }}>
                        {repo.repoName}
                      </Text>
                    </Button>
                    {isSingleWorktree ? (
                      <Button
                        testID={`worktree-new-${singleWt.workspaceKey}`}
                        accessibilityLabel={`New session in ${repo.repoName}`}
                        class="h-6 w-6 shrink-0 items-center justify-center rounded-md hover:bg-sidebar-accent"
                        onPress={() => props.onNewProjectSession?.(singleWt, repo.repoName)}
                      >
                        <BotIcon name="plus" size={12} />
                      </Button>
                    ) : null}
                  </View>

                  {hasExpandableChildren && !isCollapsed() ? (
                    <View class="pl-5 gap-0.5">
                      {isSingleWorktree ? (
                        singleWt.sessions.slice(0, 6).map((session) => (
                          <Button
                            testID={`sidebar-session-${session.sessionId}`}
                            class={`flex-row items-center gap-2 rounded-md pl-2 pr-2 py-1.5 ${isSessionActive(session.sessionId) ? 'bg-sidebar-accent' : 'hover:bg-sidebar-accent'}`}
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
                                class="flex-row items-center gap-1.5 pl-1.5 pr-1 py-1 hover:bg-sidebar-accent rounded-md"
                                onPress={() => toggleInactive(repo.repoKey)}
                              >
                                <View class="w-4 shrink-0 items-center justify-center">
                                  <BotIcon name={showInactive() ? 'chevronDown' : 'chevronRight'} size={11} />
                                </View>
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

      {/* Compact single-row footer aligned with right action column */}
      <View class="h-[42px] flex-row items-center justify-between pl-3 pr-3.5">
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
          class={`h-6 w-6 items-center justify-center rounded-md ${['settings', 'memory', 'routines', 'items', 'connection'].includes(props.page()) ? 'bg-sidebar-accent' : 'hover:bg-sidebar-accent'}`}
          onPress={() => props.navigate('settings')}
        >
          <BotIcon
            name="settings"
            size={15}
            tone={['settings', 'memory', 'routines', 'items', 'connection'].includes(props.page()) ? 'foreground' : 'muted-foreground'}
          />
        </Button>
      </View>

      {/* Sort dropdown menu */}
      {sortMenuOpen() && sortTriggerRef ? (
        <Overlay
          anchor={sortTriggerRef}
          placement="bottom"
          offset={4}
          margin={8}
          onCancel={() => sortMenuOpen.set(false)}
          onPressOutside={() => sortMenuOpen.set(false)}
        >
          <View
            testID="sidebar-sort-menu"
            class="w-[136px] rounded-xl border border-border bg-popover p-1 shadow-md gap-0.5"
          >
            {SORT_CYCLE.map((mode) => {
              const active = () => currentSort() === mode;
              return (
                <Button
                  testID={`sort-opt-${mode}`}
                  class={`flex-row items-center justify-between gap-2 rounded-md px-2.5 py-1.5 ${active() ? 'bg-sidebar-accent' : 'hover:bg-accent'}`}
                  onPress={() => {
                    props.onChangeSortMode?.(mode);
                    sortMenuOpen.set(false);
                  }}
                >
                  <Text class={`text-xs ${active() ? 'font-semibold text-foreground' : 'text-foreground'}`}>
                    {SORT_LABELS[mode]}
                  </Text>
                  {active() ? <BotIcon name="check" size={12} tone="foreground" /> : null}
                </Button>
              );
            })}
          </View>
        </Overlay>
      ) : null}
      {/* Right-click context menu for project archiving */}
      {contextRepo() ? (
        <Overlay
          anchor={contextRepo()!.anchor}
          placement="bottom"
          offset={4}
          margin={8}
          onCancel={() => contextRepo.set(null)}
          onPressOutside={() => contextRepo.set(null)}
        >
          <View
            testID="repo-context-menu"
            class="w-[196px] rounded-xl border border-border bg-popover p-1 shadow-md gap-0.5"
          >
            <Button
              class="flex-row items-center gap-2 rounded-md px-2.5 py-1.5 hover:bg-accent"
              onPress={() => {
                const target = contextRepo()!.repo;
                contextRepo.set(null);
                if (target.worktrees[0]) {
                  props.onNewProjectSession?.(target.worktrees[0], target.repoName);
                }
              }}
            >
              <BotIcon name="plus" size={12} tone="foreground" />
              <Text class="text-xs text-foreground">New session</Text>
            </Button>
            <Button
              testID="repo-context-archive"
              class="flex-row items-center gap-2 rounded-md px-2.5 py-1.5 hover:bg-accent"
              onPress={() => {
                const key = contextRepo()!.repo.repoKey;
                contextRepo.set(null);
                props.onArchiveRepo?.(key);
              }}
            >
              <BotIcon name="archive" size={12} tone="foreground" />
              <Text class="text-xs text-foreground">Archive from sidebar</Text>
            </Button>
            <Text class="px-2.5 pb-1 text-[10px] text-muted-foreground">
              Hides from sidebar only; files stay untouched.
            </Text>
          </View>
        </Overlay>
      ) : null}
    </View>
  );
}

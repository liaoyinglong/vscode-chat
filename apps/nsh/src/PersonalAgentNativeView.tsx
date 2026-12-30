import { Image, List, Scroll, signal, Text, View, keymap, windowSize, type ListRef } from 'nsh';
import { Button, TitleBar } from 'nsh/base';
import { NativeChatComposer, type NativeImageAttachment } from './NativeChatComposer';
import {
  botReceiptTurns,
  splitReferencedSkillsSuffix,
  type AgentId,
  type PersistedTurn,
  type SessionConfigState,
} from '@vscode-chat/shared/protocol';
import { NativeBotHome } from './NativeBotHome';
import { NativeBotSidebar } from './NativeBotSidebar';
import { NativeSelectionToolbar, type SelectedFragment } from './NativeSelectionToolbar';
import {
  groupWorkspacesByRepo,
  type BotFocus,
  type BotPage,
  type ProjectSessionItem,
  type ProjectWorktreeItem,
} from './botNavigation';
import type {
  BotCommand,
  BotCommandResult,
  DaemonKnownWorkspacePayload,
  DaemonRpcMethod,
  DaemonRpcRequestMap,
} from '@vscode-chat/shared/daemonProtocol';
import { NativeChatTurn } from './NativeChatTurn';
import { BotIcon } from './BotIcon';
import {
  parseNewChatCommand,
  type DashboardPayload,
  type PersonalAgentStatePayload,
} from '@vscode-chat/client-core';

export interface ActiveProjectChatState {
  cwd: string;
  workspaceKey: string;
  agentId: AgentId;
  sessionId: string;
  repoName: string;
  branch: string | null;
  title: string;
  turns: PersistedTurn[];
  isStreaming: boolean;
  sessionConfig: SessionConfigState | null;
}

export interface PersonalAgentNativeViewProps {
  state: () => PersonalAgentStatePayload | null;
  dashboard: () => DashboardPayload | null;
  workspaces?: () => DaemonKnownWorkspacePayload[];
  activeProject?: () => ActiveProjectChatState | null;
  onSelectProjectSession?: (session: ProjectSessionItem) => Promise<void>;
  onNewProjectSession?: (worktree: ProjectWorktreeItem, repoName: string) => Promise<void>;
  onAddWorkspace?: () => Promise<void>;
  onSendProject?: (prompt: string, images?: NativeImageAttachment[]) => Promise<void>;
  onCancelProject?: () => Promise<void>;
  onProjectConfig?: (id: string, value: string) => Promise<void>;
  onSwitchProjectBackend?: (id: AgentId) => Promise<void>;
  onSwitchBackend: (id: AgentId) => Promise<void>;
  busy: () => boolean;
  onSend: (prompt: string, images?: NativeImageAttachment[]) => Promise<void>;
  onCancel: () => Promise<void>;
  onNewChat: (initialPrompt?: string, images?: NativeImageAttachment[]) => Promise<void>;
  onConfig: (id: string, value: string) => Promise<void>;
  onSwitchChat: (sessionId: string) => Promise<void>;
  onDashboard?: () => void;
  onSync?: () => void;
  syncing?: () => boolean;
  onBot?: (command: BotCommand) => Promise<BotCommandResult>;
  onManage?: (
    method: DaemonRpcMethod,
    params: DaemonRpcRequestMap[DaemonRpcMethod]
  ) => Promise<void>;
  onDecideApproval?: (id: string, decision: 'approve' | 'reject') => Promise<void>;
}

const QUICK_PROMPTS = [
  '看看今天处理中的 Jira ticket',
  '检查已部署但还没去 Jira 留言的提交',
  '整理我今天的待收尾工作清单',
] as const;

const FOLLOW_UPS = [
  ['Summarize next steps', 'Summarize the next steps.'],
  ['Explain in more detail', 'Explain your last reply in more detail.'],
] as const;

export function PersonalAgentNativeView(props: PersonalAgentNativeViewProps) {
  const promptInput = signal('');
  const focusInput = signal(false);
  const images = signal<NativeImageAttachment[]>([]);
  const preview = signal<string | null>(null);
  const page = signal<BotPage>('chat');
  const focus = signal<BotFocus | null>(null);
  const selection = signal<SelectedFragment | null>(null);
  const compact = () => windowSize().width < 720;

  function dismissSelection() {
    const previous = selection();
    selection.set(null);
    previous?.clear();
  }

  function changeSelection(fragment: SelectedFragment | null, id: string) {
    if (fragment) {
      if (selection() && selection()!.sourceId !== id) selection()!.clear();
      selection.set(fragment);
    } else if (selection()?.sourceId === id) {
      selection.set(null);
    }
  }

  function navigate(next: BotPage, item: BotFocus | null = null) {
    dismissSelection();
    page.set(next);
    focus.set(item);
  }

  keymap.bind('mod+k', () => navigate('history'));

  const nearEnd = signal(true);
  const localSending = signal(false);
  let list: ListRef | undefined;
  let scrollY = 0;
  let restoredId = -1;

  const isProjectView = () => page() === 'project' && Boolean(props.activeProject?.());
  const isChatSurface = () => page() === 'chat' || isProjectView();

  const streaming = () =>
    isProjectView()
      ? Boolean(props.activeProject?.()?.isStreaming)
      : Boolean(props.state()?.isStreaming);

  const busy = () =>
    props.busy() ||
    localSending() ||
    (isProjectView() ? !props.activeProject?.() : !props.state());

  const turns = (): PersistedTurn[] => {
    if (isProjectView()) {
      return [...(props.activeProject?.()?.turns ?? [])].sort(
        (a, b) => a.createdAt - b.createdAt
      );
    }
    return [...(props.state()?.session?.turns ?? []), ...botReceiptTurns(props.state()?.bot)].sort(
      (a, b) => a.createdAt - b.createdAt
    );
  };

  const showFollowUps = () => {
    if (isProjectView()) return false;
    const last = turns().at(-1);
    return (
      !busy() &&
      !streaming() &&
      last?.role === 'assistant' &&
      !last.isStreaming &&
      !last.error &&
      !last.id.startsWith('bot-') &&
      Boolean(last.text.trim())
    );
  };

  const allProjectSessions = () => {
    const grouped = groupWorkspacesByRepo(
      props.workspaces?.() ?? [],
      props.dashboard()?.sessions ?? []
    );
    return grouped.repos.flatMap((r) => r.worktrees.flatMap((w) => w.sessions));
  };

  async function handleSelectProject(session: ProjectSessionItem) {
    dismissSelection();
    page.set('project');
    focus.set(null);
    if (props.onSelectProjectSession) {
      await props.onSelectProjectSession(session);
    }
  }

  async function handleNewProject(worktree: ProjectWorktreeItem, repoName: string) {
    dismissSelection();
    page.set('project');
    focus.set(null);
    if (props.onNewProjectSession) {
      await props.onNewProjectSession(worktree, repoName);
    }
  }

  async function handleSend(overrideText?: string, overrideImages: NativeImageAttachment[] = []) {
    if (busy() || streaming()) return;
    dismissSelection();
    const text = (overrideText ?? promptInput()).trim();
    const attachments = overrideText === undefined ? images() : overrideImages;
    if (!text && !attachments.length) return;
    const newCmd = isProjectView() ? { matched: false, rest: '' } : parseNewChatCommand(text);
    localSending.set(true);
    if (overrideText === undefined) {
      promptInput.set('');
      images.set([]);
    }
    nearEnd.set(true);
    list?.scrollToEnd({ animated: false });
    try {
      if (isProjectView()) {
        await props.onSendProject?.(text, attachments);
      } else if (newCmd.matched) {
        await props.onNewChat(newCmd.rest || undefined, attachments);
      } else {
        await props.onSend(text, attachments);
      }
    } catch {
      if (overrideText === undefined) {
        promptInput.update((draft) => [text, draft].filter(Boolean).join('\n\n'));
        images.update((current) => [...attachments, ...current]);
      }
    } finally {
      localSending.set(false);
    }
  }

  function getTurnDraft(turn: PersistedTurn) {
    const text = splitReferencedSkillsSuffix(turn.text)
      .text.replace(/\[#image\d+\]/g, (token) =>
        turn.images?.some((img) => img.token === token) ? '' : token
      )
      .trim();
    return {
      text,
      images: (turn.images ?? []).map((img) => ({
        id: restoredId--,
        name: img.name ?? img.token,
        mimeType: img.mimeType,
        data: img.dataUrl.slice(img.dataUrl.indexOf(',') + 1),
      })),
    };
  }

  function editTurn(turn: PersistedTurn) {
    const draft = getTurnDraft(turn);
    promptInput.set(draft.text);
    images.set(draft.images);
    focusInput.set(true);
  }

  function quote(text: string, instruction = '') {
    const block = text
      .trim()
      .split('\n')
      .map((line) => `> ${line}`)
      .join('\n');
    if (block === '> ') return;
    dismissSelection();
    promptInput.update(
      (draft) => [draft.trimEnd(), block, instruction].filter(Boolean).join('\n\n') + '\n\n'
    );
    focusInput.set(true);
  }

  const headerTitle = () =>
    isProjectView()
      ? props.activeProject!()!.title || 'Untitled session'
      : page() === 'chat'
        ? 'Main chat'
        : page() === 'runs'
          ? 'Today'
          : page() === 'routines'
            ? 'Settings · Routines'
            : page() === 'history'
              ? 'Search'
              : page() === 'items'
                ? 'Settings · Items'
                : page() === 'memory'
                  ? 'Settings · Memory'
                  : 'Settings';

  const sidebar = (isCompact: boolean) => (
    <NativeBotSidebar
      state={props.state}
      page={page}
      focus={focus}
      navigate={navigate}
      workspaces={props.workspaces}
      dashboardSessions={() => props.dashboard()?.sessions ?? []}
      activeProject={() => {
        const proj = props.activeProject?.();
        return proj
          ? {
              cwd: proj.cwd,
              workspaceKey: proj.workspaceKey,
              agentId: proj.agentId,
              sessionId: proj.sessionId,
              repoName: proj.repoName,
              branch: proj.branch,
              title: proj.title,
            }
          : null;
      }}
      onSelectProjectSession={(session) => void handleSelectProject(session)}
      onNewProjectSession={(wt, repoName) => void handleNewProject(wt, repoName)}
      onAddWorkspace={props.onAddWorkspace ? () => void props.onAddWorkspace!() : undefined}
      onDashboard={props.onDashboard}
      onSync={props.onSync}
      syncing={props.syncing}
      compact={isCompact}
    />
  );

  return (
    <View class="flex-1 bg-sidebar">
      {compact() ? sidebar(true) : null}
      <View class="flex-1 min-h-0 flex-row">
        {!compact() ? sidebar(false) : null}
        {/* Floating rounded card surface for all views */}
        <View
          class={`flex-1 min-w-0 min-h-0 bg-background rounded-2xl border border-sidebar-border shadow-sm overflow-hidden ${
            compact() ? 'mx-1.5 mb-1.5 mt-1' : 'mr-2.5 mt-2 mb-2.5'
          }`}
        >
          <TitleBar class={`${isProjectView() ? 'h-[54px]' : 'h-[46px]'} flex-row items-center justify-between px-5`}>
            <View class="flex-1 min-w-0 gap-0.5">
              <View class="flex-row items-center gap-2">
                {page() === 'chat' ? <BotIcon name="chat" size={15} /> : null}
                <Text class="text-sm font-semibold text-foreground" style={{ numberOfLines: 1 }}>
                  {headerTitle()}
                </Text>
              </View>
              {isProjectView() ? (
                <View class="flex-row items-center gap-1.5">
                  <BotIcon name="folder" size={11} />
                  <Text class="font-mono text-[11px] text-muted-foreground" style={{ numberOfLines: 1 }}>
                    {props.activeProject!()!.repoName}
                    {props.activeProject!()!.branch ? ` / ${props.activeProject!()!.branch}` : ''}
                  </Text>
                </View>
              ) : null}
            </View>
            <View class="flex-row items-center gap-2 shrink-0">
              {isProjectView() && props.onNewProjectSession ? (
                <Button
                  testID="project-new-session"
                  class="flex-row items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 py-1.5 hover:bg-accent active:bg-accent"
                  onPress={() => {
                    const proj = props.activeProject!()!;
                    void handleNewProject(
                      {
                        cwd: proj.cwd,
                        workspaceKey: proj.workspaceKey,
                        branch: proj.branch,
                        isMainWorktree: true,
                        sessions: [],
                      },
                      proj.repoName
                    );
                  }}
                >
                  <BotIcon name="plus" size={12} tone="foreground" />
                  <Text class="text-xs font-medium text-foreground">New session</Text>
                </Button>
              ) : null}
              {!isChatSurface() ? (
                <Button
                  testID="bot-home-toggle"
                  class="rounded-lg bg-muted px-2.5 py-1.5 text-xs text-foreground hover:bg-accent"
                  onPress={() => navigate('chat')}
                >
                  Chat
                </Button>
              ) : null}
            </View>
          </TitleBar>

          {!isChatSurface() && props.onBot && props.onDecideApproval ? (
            <NativeBotHome
              state={props.state}
              page={page}
              focus={focus}
              onNavigate={navigate}
              command={props.onBot}
              decide={props.onDecideApproval}
              manage={props.onManage}
              renew={() => props.onNewChat()}
              projectSessions={allProjectSessions}
              onSelectProjectSession={(session) => void handleSelectProject(session)}
              onQuote={(text) => {
                quote(text);
                navigate('chat');
              }}
            />
          ) : (
            <>
              {turns().length ? (
                <View class="flex-1 min-h-0">
                  <List
                    testID="chat-timeline"
                    class="flex-1"
                    each={turns()}
                    keyExtractor={(turn) => turn.id}
                    initialScrollAtEnd
                    maintainVisibleContentPosition={{ autoscrollToBottomThreshold: 80 }}
                    ref={(ref) => {
                      list = ref;
                    }}
                    onScroll={({ offset, contentSize, size }) => {
                      if (Math.abs(offset.y - scrollY) > 2 && selection()) dismissSelection();
                      scrollY = offset.y;
                      nearEnd.set(contentSize.height - size.height - offset.y < 80);
                    }}
                    contentClass="gap-6 pb-6 pt-4"
                  >
                    {(turn, index) =>
                      turn().id.startsWith('bot-divider:') ? (
                        <View class="mx-auto w-full max-w-[1120px] px-4 flex-row items-center gap-3">
                          <View class="flex-1 h-px bg-border" />
                          <Text class="text-[11px] text-muted-foreground">{turn().text}</Text>
                          <View class="flex-1 h-px bg-border" />
                        </View>
                      ) : (
                        <NativeChatTurn
                          turn={turn}
                          onQuote={quote}
                          onSelection={changeSelection}
                          onEdit={editTurn}
                          workspaceRoot={() =>
                            isProjectView()
                              ? props.activeProject!()!.cwd
                              : (props.state()?.profile.workspaceCwd ?? null)
                          }
                          onInsertReference={(ref) =>
                            promptInput.update((draft) =>
                              [draft.trimEnd(), ref].filter(Boolean).join(' ')
                            )
                          }
                          onPreview={(url) => preview.set(url)}
                          canRetry={() =>
                            !turn().id.startsWith('bot-receipt:') &&
                            !busy() &&
                            !streaming() &&
                            index() === turns().length - 1
                          }
                          onRetry={() => {
                            const previous = turns()
                              .slice(0, index())
                              .reverse()
                              .find((t) => t.role === 'user');
                            if (previous) {
                              const draft = getTurnDraft(previous);
                              void handleSend(draft.text, draft.images);
                            }
                          }}
                        />
                      )
                    }
                  </List>
                  {!nearEnd() ? (
                    <View class="items-center">
                      <Button
                        class="rounded-full border border-border bg-card px-4 py-1.5 text-xs text-foreground"
                        onPress={() => {
                          nearEnd.set(true);
                          list?.scrollToEnd({ animated: true });
                        }}
                      >
                        ↓ Latest
                      </Button>
                    </View>
                  ) : null}
                </View>
              ) : (
                <Scroll class="flex-1">
                  <View class="items-center justify-center px-8 py-20 gap-5">
                    <View class="items-center gap-1.5">
                      <Text class="text-lg font-semibold text-foreground">
                        {isProjectView()
                          ? `New session in ${props.activeProject!()!.repoName}`
                          : 'Start a conversation'}
                      </Text>
                      <Text class="text-xs text-muted-foreground">
                        {isProjectView()
                          ? props.activeProject!()!.branch
                            ? `Worktree · ${props.activeProject!()!.branch}`
                            : props.activeProject!()!.cwd
                          : 'A continuous conversation for your work and everyday life.'}
                      </Text>
                    </View>
                    {!isProjectView() ? (
                      <View class="w-full max-w-[440px] gap-2">
                        {QUICK_PROMPTS.map((q) => (
                          <Button
                            disabled={busy() || streaming()}
                            onPress={() => void handleSend(q)}
                            class="rounded-lg border border-border bg-card px-3.5 py-2.5 text-xs text-foreground active:bg-accent"
                          >
                            {q}
                          </Button>
                        ))}
                      </View>
                    ) : null}
                  </View>
                </Scroll>
              )}

              {streaming() ? (
                <View class="mx-auto w-full max-w-[1120px] px-4 py-1">
                  <Text class="text-xs text-muted-foreground">
                    {(() => {
                      const latest = turns().at(-1);
                      const active = latest?.toolCalls?.filter(
                        (call) => call.status === 'in_progress' || call.status === 'pending'
                      );
                      return active?.length
                        ? `Working · ${active.map((call) => call.title).join(', ')}`
                        : 'Responding…';
                    })()}
                  </Text>
                </View>
              ) : null}

              {showFollowUps() ? (
                <View class="mx-auto w-full max-w-[1120px] px-4 flex-row flex-wrap gap-1.5">
                  {FOLLOW_UPS.map(([label, prompt]) => (
                    <Button
                      class="flex-row items-center gap-1.5 rounded-full border border-border px-2 py-1 hover:bg-muted"
                      onPress={() => {
                        promptInput.update((draft) =>
                          [draft.trimEnd(), prompt].filter(Boolean).join('\n\n')
                        );
                        focusInput.set(true);
                      }}
                    >
                      <View class="h-4 w-4 items-center justify-center rounded-full bg-primary">
                        <BotIcon name="send" size={10} tone="primary-foreground" />
                      </View>
                      <Text class="text-xs text-foreground">{label}</Text>
                    </Button>
                  ))}
                </View>
              ) : null}

              <NativeChatComposer
                draft={promptInput}
                setDraft={(text) => promptInput.set(text)}
                focusRequested={focusInput}
                onFocusHandled={() => focusInput.set(false)}
                images={images}
                addImages={(added) => images.update((current) => [...current, ...added])}
                removeImage={(id) =>
                  images.update((current) => current.filter((img) => img.id !== id))
                }
                busy={busy}
                streaming={streaming}
                config={() =>
                  isProjectView()
                    ? (props.activeProject?.()?.sessionConfig ?? null)
                    : (props.state()?.sessionConfig ?? null)
                }
                backend={() =>
                  isProjectView()
                    ? (props.activeProject?.()?.agentId ?? 'agy')
                    : (props.state()?.profile.backendAgentId ?? 'agy')
                }
                onSwitchBackend={(id) =>
                  isProjectView()
                    ? (props.onSwitchProjectBackend?.(id) ?? Promise.resolve())
                    : props.onSwitchBackend(id)
                }
                fallbackConfig={() => {
                  const id = isProjectView()
                    ? props.activeProject?.()?.sessionId
                    : (props.state()?.session?.id ?? props.state()?.profile.sessionId);
                  return props.dashboard()?.sessions.find((s) => s.sessionId === id) ?? null;
                }}
                onConfig={(id, value) =>
                  isProjectView()
                    ? (props.onProjectConfig?.(id, value) ?? Promise.resolve())
                    : props.onConfig(id, value)
                }
                onSend={handleSend}
                onCancel={() =>
                  isProjectView()
                    ? (props.onCancelProject?.() ?? Promise.resolve())
                    : props.onCancel()
                }
                onPreview={(url) => preview.set(url)}
                placeholder={() =>
                  isProjectView()
                    ? `Message in ${props.activeProject!()!.branch ?? props.activeProject!()!.repoName}…`
                    : 'Ask anything… (/new to reset context)'
                }
              />
            </>
          )}
        </View>
      </View>

      {isChatSurface() ? (
        <NativeSelectionToolbar
          selection={selection}
          onQuote={quote}
          dismiss={dismissSelection}
        />
      ) : null}

      {preview() ? (
        <View class="absolute inset-0 items-center justify-center bg-background/95 p-6 gap-3">
          <Image src={preview()!} class="flex-1 w-full" style={{ objectFit: 'contain' }} />
          <Button
            class="rounded-lg border border-border bg-card px-4 py-2 text-sm text-foreground"
            onPress={() => preview.set(null)}
          >
            Close preview
          </Button>
        </View>
      ) : null}
    </View>
  );
}

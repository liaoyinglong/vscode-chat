import { Scroll, signal, Text, View } from 'nsh';
import { Button, Input } from 'nsh/base';
import { BotIcon } from './BotIcon';
import { NativeChatComposer, type NativeImageAttachment } from './NativeChatComposer';
import type { AgentId, SessionConfigState, SlashCommandItem } from '@vscode-chat/shared/protocol';
import type { ProjectRepoGroup, ProjectWorktreeItem } from './botNavigation';

export interface NativeNewChatViewProps {
  repos: () => ProjectRepoGroup[];
  archivedRepos: () => ProjectRepoGroup[];
  initialRepoKey: () => string | null;
  initialWorktreeKey: () => string | null;
  draft: () => string;
  setDraft: (value: string) => void;
  focusRequested: () => boolean;
  onFocusHandled: () => void;
  images: () => NativeImageAttachment[];
  addImages: (images: NativeImageAttachment[]) => void;
  removeImage: (id: number) => void;
  busy: () => boolean;
  config: () => SessionConfigState | null;
  backend: () => AgentId;
  onSwitchBackend: (id: AgentId) => Promise<void>;
  onConfig: (id: string, value: string) => Promise<void>;
  slashItems?: () => SlashCommandItem[];
  onPreview: (url: string) => void;
  onOpenFolder?: () => Promise<void>;
  onStartSession: (
    worktree: ProjectWorktreeItem,
    repoName: string,
    repoKey: string,
    wasArchived: boolean,
    prompt: string,
    images: NativeImageAttachment[]
  ) => Promise<void>;
}

export function NativeNewChatView(props: NativeNewChatViewProps) {
  const filter = signal('');
  const pickedRepoKey = signal<string | null>(props.initialRepoKey());
  const pickedWorktreeKey = signal<string | null>(props.initialWorktreeKey());

  const allRepos = () => [...props.repos(), ...props.archivedRepos()];
  const archivedKeySet = () => new Set(props.archivedRepos().map((r) => r.repoKey));

  const selectedRepo = (): ProjectRepoGroup | null => {
    const all = allRepos();
    if (!all.length) return null;
    const key = pickedRepoKey();
    return all.find((r) => r.repoKey === key) ?? all[0]!;
  };

  const selectedWorktree = (): ProjectWorktreeItem | null => {
    const repo = selectedRepo();
    if (!repo || !repo.worktrees.length) return null;
    const wtKey = pickedWorktreeKey();
    return repo.worktrees.find((w) => w.workspaceKey === wtKey) ?? repo.worktrees[0]!;
  };

  const isSelectedArchived = () => {
    const repo = selectedRepo();
    return repo ? archivedKeySet().has(repo.repoKey) : false;
  };

  const matchesFilter = (repo: ProjectRepoGroup) => {
    const q = filter().trim().toLowerCase();
    if (!q) return true;
    return (
      repo.repoName.toLowerCase().includes(q) ||
      repo.worktrees.some(
        (w) =>
          (w.branch ?? '').toLowerCase().includes(q) || w.cwd.toLowerCase().includes(q)
      )
    );
  };

  const visibleActiveRepos = () => props.repos().filter(matchesFilter);
  const visibleArchivedRepos = () => props.archivedRepos().filter(matchesFilter);

  const targetLabel = () => {
    const repo = selectedRepo();
    const wt = selectedWorktree();
    if (!repo || !wt) return 'a project';
    return wt.branch && repo.worktrees.length > 1
      ? `${repo.repoName} / ${wt.branch}`
      : repo.repoName;
  };

  return (
    <Scroll class="flex-1 min-h-0" contentClass="flex-1 justify-center px-6 py-8">
      <View class="mx-auto w-full max-w-[680px] gap-4">
        <View class="gap-1 px-1">
          <Text class="text-xl font-semibold text-foreground">Start a new session</Text>
          <Text class="text-xs text-muted-foreground">
            Choose a project (including archived ones) or open a folder to start coding.
          </Text>
        </View>

        <View testID="new-chat-target-card" class="rounded-2xl border border-border bg-card p-3 gap-3">
          <View class="flex-row items-center gap-2">
            <View class="flex-1 flex-row items-center gap-2 rounded-lg border border-border bg-background px-2.5 py-1.5">
              <BotIcon name="search" size={13} />
              <Input
                testID="new-chat-filter"
                class="flex-1 bg-transparent text-xs text-foreground"
                value={filter()}
                onChange={(e) => filter.set(e.value)}
                placeholder="Search projects, worktrees, or archived…"
              />
            </View>
            {props.onOpenFolder ? (
              <Button
                testID="new-chat-open-folder"
                class="flex-row items-center gap-1.5 rounded-lg border border-border bg-background px-3 py-1.5 hover:bg-accent active:bg-accent"
                onPress={() => void props.onOpenFolder!()}
              >
                <BotIcon name="folder" size={13} tone="foreground" />
                <Text class="text-xs font-medium text-foreground">Open folder…</Text>
              </Button>
            ) : null}
          </View>

          {visibleActiveRepos().length > 0 ? (
            <View class="gap-1.5">
              <Text class="px-1 text-[10px] font-semibold text-muted-foreground">RECENT PROJECTS</Text>
              <View class="flex-row flex-wrap gap-1.5">
                {visibleActiveRepos().map((repo) => {
                  const active = () => selectedRepo()?.repoKey === repo.repoKey;
                  return (
                    <Button
                      testID={`new-chat-repo-${repo.repoName}`}
                      class={`flex-row items-center gap-1.5 rounded-lg border px-2.5 py-1.5 ${
                        active()
                          ? 'border-primary bg-primary'
                          : 'border-border bg-background hover:bg-accent'
                      }`}
                      onPress={() => {
                        pickedRepoKey.set(repo.repoKey);
                        pickedWorktreeKey.set(repo.worktrees[0]?.workspaceKey ?? null);
                      }}
                    >
                      <BotIcon
                        name="folder"
                        size={12}
                        tone={active() ? 'primary-foreground' : 'muted-foreground'}
                      />
                      <Text
                        class={`text-xs font-medium ${active() ? 'text-primary-foreground' : 'text-foreground'}`}
                      >
                        {repo.repoName}
                      </Text>
                    </Button>
                  );
                })}
              </View>
            </View>
          ) : null}

          {visibleArchivedRepos().length > 0 ? (
            <View class="gap-1.5">
              <Text class="px-1 text-[10px] font-semibold text-muted-foreground">
                ARCHIVED (HIDDEN FROM SIDEBAR)
              </Text>
              <View class="flex-row flex-wrap gap-1.5">
                {visibleArchivedRepos().map((repo) => {
                  const active = () => selectedRepo()?.repoKey === repo.repoKey;
                  return (
                    <Button
                      testID={`new-chat-archived-${repo.repoName}`}
                      class={`flex-row items-center gap-1.5 rounded-lg border px-2.5 py-1.5 ${
                        active()
                          ? 'border-primary bg-primary'
                          : 'border-border bg-background/70 hover:bg-accent'
                      }`}
                      onPress={() => {
                        pickedRepoKey.set(repo.repoKey);
                        pickedWorktreeKey.set(repo.worktrees[0]?.workspaceKey ?? null);
                      }}
                    >
                      <BotIcon
                        name="archive"
                        size={12}
                        tone={active() ? 'primary-foreground' : 'muted-foreground'}
                      />
                      <Text
                        class={`text-xs font-medium ${active() ? 'text-primary-foreground' : 'text-muted-foreground'}`}
                      >
                        {repo.repoName}
                      </Text>
                    </Button>
                  );
                })}
              </View>
            </View>
          ) : null}

          {selectedRepo() && selectedRepo()!.worktrees.length > 1 ? (
            <View class="flex-row flex-wrap items-center gap-1.5 border-t border-border pt-2.5">
              <Text class="text-[11px] text-muted-foreground mr-1">Worktree:</Text>
              {selectedRepo()!.worktrees.map((wt) => {
                const active = () => selectedWorktree()?.workspaceKey === wt.workspaceKey;
                return (
                  <Button
                    testID={`new-chat-wt-${wt.branch || wt.workspaceKey}`}
                    class={`flex-row items-center gap-1 rounded-full border px-2.5 py-1 ${
                      active()
                        ? 'border-input bg-sidebar-accent'
                        : 'border-border bg-background hover:bg-accent'
                    }`}
                    onPress={() => pickedWorktreeKey.set(wt.workspaceKey)}
                  >
                    <BotIcon name={wt.isMainWorktree ? 'home' : 'branch'} size={11} />
                    <Text
                      class={`font-mono text-[11px] ${active() ? 'font-semibold text-foreground' : 'text-muted-foreground'}`}
                    >
                      {wt.branch || wt.cwd.split(/[/\\]/).pop() || wt.cwd}
                    </Text>
                  </Button>
                );
              })}
            </View>
          ) : null}

          {isSelectedArchived() ? (
            <Text testID="new-chat-restore-hint" class="px-1 text-[11px] text-link">
              Sending a message will reopen this archived project in the sidebar.
            </Text>
          ) : null}

          {allRepos().length === 0 ? (
            <Text class="px-1 text-xs text-muted-foreground">
              No workspaces registered yet. Click Open folder… to add a project.
            </Text>
          ) : null}
        </View>

        <NativeChatComposer
          draft={props.draft}
          setDraft={props.setDraft}
          focusRequested={props.focusRequested}
          onFocusHandled={props.onFocusHandled}
          images={props.images}
          addImages={props.addImages}
          removeImage={props.removeImage}
          busy={() => props.busy() || !selectedWorktree()}
          streaming={() => false}
          config={props.config}
          backend={props.backend}
          onSwitchBackend={props.onSwitchBackend}
          fallbackConfig={() => null}
          onConfig={props.onConfig}
          onCancel={async () => {}}
          onPreview={props.onPreview}
          slashItems={props.slashItems}
          placeholder={() => `Message in ${targetLabel()}… / commands & skills`}
          onSend={async () => {
            const repo = selectedRepo();
            const wt = selectedWorktree();
            const text = props.draft().trim();
            const imgs = props.images();
            if (!repo || !wt || (!text && !imgs.length)) return;
            props.setDraft('');
            await props.onStartSession(
              wt,
              repo.repoName,
              repo.repoKey,
              isSelectedArchived(),
              text,
              imgs
            );
          }}
        />
      </View>
    </Scroll>
  );
}

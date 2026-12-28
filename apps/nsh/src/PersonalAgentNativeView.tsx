import { Image, List, Scroll, signal, Text, View, type ListRef } from 'nsh';
import { Button, TitleBar } from 'nsh/base';
import { NativeChatComposer, type NativeImageAttachment } from './NativeChatComposer';
import {
  botReceiptTurns,
  splitReferencedSkillsSuffix,
  type AgentId,
  type PersistedTurn,
} from '@vscode-chat/shared/protocol';
import { NativeBotHome } from './NativeBotHome';
import type {
  BotCommand,
  BotCommandResult,
  DaemonRpcMethod,
  DaemonRpcRequestMap,
} from '@vscode-chat/shared/daemonProtocol';
import { NativeChatTurn } from './NativeChatTurn';
import { parseNewChatCommand, type DashboardPayload, type PersonalAgentStatePayload } from '@vscode-chat/client-core';

export interface PersonalAgentNativeViewProps {
  state: () => PersonalAgentStatePayload | null;
  dashboard: () => DashboardPayload | null;
  onSwitchBackend: (id: AgentId) => Promise<void>;
  busy: () => boolean;
  onSend: (prompt: string, images?: NativeImageAttachment[]) => Promise<void>;
  onCancel: () => Promise<void>;
  onNewChat: (initialPrompt?: string, images?: NativeImageAttachment[]) => Promise<void>;
  onConfig: (id: string, value: string) => Promise<void>;
  onSwitchChat: (sessionId: string) => Promise<void>;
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

export function PersonalAgentNativeView(props: PersonalAgentNativeViewProps) {
  const promptInput = signal('');
  const images = signal<NativeImageAttachment[]>([]);
  const preview = signal<string | null>(null);
  const showHome = signal(false);
  const nearEnd = signal(true);
  const localSending = signal(false);
  let list: ListRef | undefined;
  let restoredId = -1;
  const streaming = () => Boolean(props.state()?.isStreaming);
  const busy = () => props.busy() || localSending() || !props.state();
  const turns = () =>
    [...(props.state()?.session?.turns ?? []), ...botReceiptTurns(props.state()?.bot)].sort(
      (a, b) => a.createdAt - b.createdAt
    );

  async function handleSend(overrideText?: string, overrideImages: NativeImageAttachment[] = []) {
    if (busy() || streaming()) return;
    const text = (overrideText ?? promptInput()).trim();
    const attachments = overrideText === undefined ? images() : overrideImages;
    if (!text && !attachments.length) return;
    const newCmd = parseNewChatCommand(text);
    localSending.set(true);
    if (overrideText === undefined) {
      promptInput.set('');
      images.set([]);
    }
    nearEnd.set(true);
    list?.scrollToEnd({ animated: false });
    try {
      if (newCmd.matched) {
        await props.onNewChat(newCmd.rest || undefined, attachments);
      } else {
        await props.onSend(text, attachments);
      }
    } catch {
      // Preserve content on RPC failure; do not clobber a new draft typed in the meantime.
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
  }

  function quote(text: string, instruction = '') {
    const block = text
      .trim()
      .split('\n')
      .map((line) => `> ${line}`)
      .join('\n');
    if (block === '> ') return;
    promptInput.update(
      (draft) => [draft.trimEnd(), block, instruction].filter(Boolean).join('\n\n') + '\n\n'
    );
  }

  return (
    <View class="flex-1 bg-background">
      <TitleBar class="h-[44px] flex-row items-center justify-between border-b border-border px-5">
        <View class="flex-row items-center gap-2">
          <Text class="text-sm font-semibold text-foreground">
            {props.state()?.profile.name ?? 'Personal Agent'}
          </Text>
          <View class="rounded-full bg-muted px-2 py-0.5">
            <Text class="text-[11px] font-medium text-muted-foreground">
              {props.state()?.isStreaming
                ? 'Streaming'
                : (props.state()?.connectionState ?? 'offline')}
            </Text>
          </View>
        </View>
        <View class="flex-row items-center gap-1.5">
          {props.onBot ? (
            <Button
              testID="bot-home-toggle"
              class="rounded-md border border-border px-2.5 py-1 text-xs text-foreground"
              onPress={() => showHome.update((v) => !v)}
            >
              {showHome()
                ? 'Chat'
                : `Home${(props.state()?.bot?.runs.filter((r) => r.status === 'running' || r.status === 'queued').length ?? 0) > 0 ? ' · ' + props.state()?.bot?.runs.filter((r) => r.status === 'running' || r.status === 'queued').length : ''}`}
            </Button>
          ) : null}
        </View>
      </TitleBar>

      {showHome() && props.onBot && props.onDecideApproval ? (
        <NativeBotHome
          state={props.state}
          command={props.onBot}
          decide={props.onDecideApproval}
          manage={props.onManage}
          renew={() => props.onNewChat()}
          onQuote={(text) => {
            quote(text);
            showHome.set(false);
          }}
        />
      ) : (
        <>
          {/* Native keyed list retains rows and follows the stream only near the bottom. */}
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
                onScroll={({ offset, contentSize, size }) =>
                  nearEnd.set(contentSize.height - size.height - offset.y < 80)
                }
                contentClass="gap-5 pb-4 pt-5"
              >
                {(turn, index) =>
                  turn().id.startsWith('bot-divider:') ? (
                    <View class="mx-auto w-full max-w-[780px] px-5">
                      <Text class="text-center text-xs text-muted-foreground border-t border-border py-2">
                        {turn().text}
                      </Text>
                    </View>
                  ) : (
                    <NativeChatTurn
                      turn={turn}
                      onQuote={quote}
                      onEdit={editTurn}
                      workspaceRoot={() => props.state()?.profile.workspaceCwd ?? null}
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
                    {props.state()?.profile.name ?? 'Personal Agent'}
                  </Text>
                  <Text class="text-xs text-muted-foreground">
                    每日工作巡检、Jira 跟进与长期记忆（输入 /new 可随时开新对话）
                  </Text>
                </View>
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
              </View>
            </Scroll>
          )}
          {streaming() ? (
            <View class="mx-auto w-full max-w-[780px] px-7 py-1">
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
          <NativeChatComposer
            draft={promptInput}
            setDraft={(text) => promptInput.set(text)}
            images={images}
            addImages={(added) => images.update((current) => [...current, ...added])}
            removeImage={(id) => images.update((current) => current.filter((img) => img.id !== id))}
            busy={busy}
            streaming={streaming}
            config={() => props.state()?.sessionConfig ?? null}
            backend={() => props.state()?.profile.backendAgentId ?? 'agy'}
            onSwitchBackend={props.onSwitchBackend}
            fallbackConfig={() => {
              const id = props.state()?.session?.id ?? props.state()?.profile.sessionId;
              return props.dashboard()?.sessions.find((s) => s.sessionId === id) ?? null;
            }}
            onConfig={props.onConfig}
            onSend={handleSend}
            onCancel={props.onCancel}
            onPreview={(url) => preview.set(url)}
          />
        </>
      )}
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

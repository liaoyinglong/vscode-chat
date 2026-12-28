import { Scroll, signal, Text, View } from 'nsh';
import { Button, Input, Select, TextView, TitleBar } from 'nsh/base';
import {
  parseNewChatCommand,
  summarizePersonalAgent,
  type DashboardPayload,
  type PersonalAgentStatePayload,
} from '@vscode-chat/client-core';
import type { AgentId } from '@vscode-chat/shared/protocol';

export interface PersonalAgentNativeViewProps {
  state: () => PersonalAgentStatePayload | null;
  dashboard: () => DashboardPayload | null;
  busy: () => boolean;
  onSend: (prompt: string) => Promise<void>;
  onCancel: () => Promise<void>;
  onNewChat: (initialPrompt?: string) => Promise<void>;
  onSwitchChat: (sessionId: string) => Promise<void>;
  onSetConfigOption: (configId: string, value: string) => Promise<void>;
  onSwitchBackend: (agentId: AgentId) => Promise<void>;
}

const QUICK_PROMPTS = [
  '看看今天处理中的 Jira ticket',
  '检查已部署但还没去 Jira 留言的提交',
  '整理我今天的待收尾工作清单',
] as const;

function formatShortDate(ts: number): string {
  if (!ts) {
    return '';
  }
  const d = new Date(ts);
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${m}-${day} ${hh}:${mm}`;
}

function formatCompactToolTitle(rawTitle: string): { short: string; isLong: boolean } {
  const normalized = rawTitle.trim();
  const mcpMatch = /^MCP Tool\s+([a-zA-Z0-9_-]+)__([a-zA-Z0-9_-]+)(.*)$/s.exec(normalized);
  if (mcpMatch) {
    const server = mcpMatch[1]!.replace(/^atlassian-.*/, 'Atlassian');
    const tool = mcpMatch[2]!;
    const suffix = mcpMatch[3]!.replace(/\s+/g, ' ').trim();
    const label = suffix ? `${server} · ${tool} ${suffix}` : `${server} · ${tool}`;
    const short = label.length > 68 ? `${label.slice(0, 68)}…` : label;
    return { short, isLong: normalized.includes('\n') || label.length > 68 };
  }

  const firstLine = (normalized.split('\n').find((l) => l.trim().length > 0) ?? normalized)
    .replace(/\s+/g, ' ')
    .trim();
  const isLong = normalized.includes('\n') || firstLine.length > 68;
  const short = firstLine.length > 68 ? `${firstLine.slice(0, 68)}…` : firstLine;
  return { short: short || 'Tool call', isLong };
}

function ThoughtDisclosure(props: { text: string; isLive: boolean }) {
  const expanded = signal(false);
  const oneLine = () => {
    const lines = props.text
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    const tail = lines[lines.length - 1] ?? '';
    return tail.length > 88 ? `${tail.slice(0, 88)}…` : tail;
  };

  return (
    <View class="gap-1.5">
      <View
        role="button"
        onPress={() => expanded.update((v) => !v)}
        class="flex-row items-center gap-1.5 py-0.5"
      >
        <Text class="text-[11px] text-muted-foreground">{expanded() ? '▾' : '▸'}</Text>
        <Text class="text-xs text-muted-foreground">
          {props.isLive ? `Thinking · ${oneLine()}` : 'Thought process'}
        </Text>
      </View>
      {expanded() ? (
        <View class="border-l-2 border-border pl-3 ml-1">
          <Text class="text-xs text-muted-foreground">{props.text}</Text>
        </View>
      ) : null}
    </View>
  );
}

interface ToolCallLike {
  toolCallId: string;
  title?: string;
  status?: string;
}

function ToolCallsGroup(props: { calls: readonly ToolCallLike[]; isLive: boolean }) {
  const expanded = signal(false);
  const expandedItemId = signal<string | null>(null);

  const runningCall = () =>
    props.calls.find((c) => c.status !== 'completed' && c.status !== 'failed');
  const failedCount = () => props.calls.filter((c) => c.status === 'failed').length;
  const completedCount = () => props.calls.filter((c) => c.status === 'completed').length;

  const summaryLine = () => {
    const active = runningCall();
    if (active) {
      const { short } = formatCompactToolTitle(active.title || active.toolCallId);
      return `Running ${short} (${completedCount()}/${props.calls.length})`;
    }
    if (failedCount() > 0) {
      return `Used ${props.calls.length} tools (${failedCount()} failed)`;
    }
    const last = props.calls[props.calls.length - 1];
    const lastLabel = last ? formatCompactToolTitle(last.title || last.toolCallId).short : '';
    return props.calls.length === 1
      ? lastLabel
      : `Used ${props.calls.length} tools · ${lastLabel}`;
  };

  return (
    <View class="gap-1.5">
      <View
        role="button"
        onPress={() => expanded.update((v) => !v)}
        class="flex-row items-center gap-2 py-0.5"
      >
        <Text class="text-[11px] text-muted-foreground">{expanded() ? '▾' : '▸'}</Text>
        <View
          class={`h-1.5 w-1.5 rounded-full ${
            runningCall()
              ? 'bg-amber-500'
              : failedCount() > 0
                ? 'bg-red-500'
                : 'bg-green-500'
          }`}
        />
        <Text class="text-xs font-medium text-muted-foreground">{summaryLine()}</Text>
      </View>

      {expanded() ? (
        <View class="border-l border-border pl-3 ml-1.5 gap-1.5 py-0.5">
          {props.calls.map((tc) => {
            const raw = tc.title || tc.toolCallId;
            const { short, isLong } = formatCompactToolTitle(raw);
            const done = tc.status === 'completed';
            const failed = tc.status === 'failed';
            const isItemOpen = expandedItemId() === tc.toolCallId;
            return (
              <View class="gap-1">
                <View
                  role={isLong ? 'button' : undefined}
                  onPress={
                    isLong
                      ? () =>
                          expandedItemId.set(isItemOpen ? null : tc.toolCallId)
                      : undefined
                  }
                  class="flex-row items-center justify-between gap-2 py-0.5"
                >
                  <View class="flex-row items-center gap-2 flex-1">
                    <View
                      class={`h-1.5 w-1.5 rounded-full ${
                        failed ? 'bg-red-500' : done ? 'bg-green-500' : 'bg-amber-500'
                      }`}
                    />
                    <Text class="flex-1 text-xs text-foreground">{short}</Text>
                  </View>
                  <Text class="text-[11px] text-muted-foreground">
                    {isLong ? (isItemOpen ? 'Hide' : 'Details') : (tc.status ?? 'running')}
                  </Text>
                </View>
                {isLong && isItemOpen ? (
                  <View class="rounded-md bg-muted/60 p-2 ml-3.5">
                    <Text class="font-mono text-[11px] text-foreground">{raw}</Text>
                  </View>
                ) : null}
              </View>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

export function PersonalAgentNativeView(props: PersonalAgentNativeViewProps) {
  const promptInput = signal('');
  const showPastChats = signal(false);

  async function handleSend(overrideText?: string) {
    const text = (overrideText ?? promptInput()).trim();
    if (!text) {
      return;
    }
    if (!overrideText) {
      promptInput.set('');
    }
    const newCmd = parseNewChatCommand(text);
    if (newCmd.matched) {
      showPastChats.set(false);
      await props.onNewChat(newCmd.rest || undefined);
      return;
    }
    await props.onSend(text);
  }

  const summary = () => summarizePersonalAgent(props.state());
  const pastChats = () => props.state()?.pastChats ?? [];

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
          {pastChats().length > 0 ? (
            <Button
              class={`rounded-lg border border-border px-2.5 py-1 text-xs font-medium ${
                showPastChats()
                  ? 'bg-accent text-foreground'
                  : 'bg-card text-muted-foreground active:bg-accent'
              }`}
              onPress={() => showPastChats.update((v) => !v)}
            >
              {`Past Chats (${pastChats().length})`}
            </Button>
          ) : null}
          <Button
            class="rounded-lg border border-border bg-card px-2.5 py-1 text-xs font-medium text-foreground active:bg-accent"
            disabled={props.busy()}
            onPress={() => {
              showPastChats.set(false);
              void props.onNewChat();
            }}
          >
            New Chat
          </Button>
        </View>
      </TitleBar>

      {/* Collapsible Past Chats Drawer */}
      {showPastChats() && pastChats().length > 0 ? (
        <View class="border-b border-border bg-muted/25 px-5 py-3 gap-2">
          <View class="flex-row items-center justify-between">
            <Text class="text-xs font-semibold text-muted-foreground">
              Archived Past Chats
            </Text>
            <View role="button" onPress={() => showPastChats.set(false)}>
              <Text class="text-xs text-muted-foreground">Close</Text>
            </View>
          </View>
          <View class="gap-1.5">
            {pastChats().map((chat) => (
              <View
                role="button"
                onPress={() => {
                  showPastChats.set(false);
                  void props.onSwitchChat(chat.sessionId);
                }}
                class="flex-row items-center justify-between gap-3 rounded-lg border border-border bg-card px-3 py-2 active:bg-accent"
              >
                <Text class="flex-1 text-xs font-medium text-foreground">{chat.title}</Text>
                <Text class="text-[11px] text-muted-foreground">
                  {`${chat.turnCount} turns · ${formatShortDate(chat.updatedAt)}`}
                </Text>
              </View>
            ))}
          </View>
        </View>
      ) : null}

      {/* Thread Scroll */}
      <Scroll class="flex-1">
        {summary().recentTurns.length ? (
          <View class="mx-auto w-full max-w-[780px] gap-4 px-6 py-5">
            {(() => {
              const turns = summary().recentTurns;
              const lastIdx = turns.length - 1;
              return turns.map((turn, idx) => {
                const isLiveStreaming =
                  Boolean(props.state()?.isStreaming) &&
                  idx === lastIdx &&
                  turn.role === 'assistant';
                if (turn.role === 'user') {
                  return (
                    <View class="items-end">
                      <View class="max-w-[82%] rounded-2xl bg-primary px-4 py-2.5">
                        <Text class="text-sm text-primary-foreground">{turn.text}</Text>
                      </View>
                    </View>
                  );
                }
                const toolCalls = turn.toolCalls ?? [];
                const hasText = turn.text.trim().length > 0;
                const thoughtText = turn.thought?.trim() ?? '';
                return (
                  <View class="gap-2 py-1">
                    <Text class="text-xs font-medium text-muted-foreground">
                      {props.state()?.profile.name ?? 'Personal Agent'}
                    </Text>
                    <View class="gap-2">
                      {thoughtText ? (
                        <ThoughtDisclosure
                          text={thoughtText}
                          isLive={isLiveStreaming && !hasText}
                        />
                      ) : null}

                      {toolCalls.length > 0 ? (
                        <ToolCallsGroup calls={toolCalls} isLive={isLiveStreaming} />
                      ) : null}

                      {hasText ? (
                        <TextView
                          markdown={turn.text}
                          options={{ streaming: isLiveStreaming }}
                          selectable
                          links="open"
                          codeBlockActions={[{ id: 'copy' }]}
                        />
                      ) : isLiveStreaming && !thoughtText && toolCalls.length === 0 ? (
                        <Text class="text-xs text-muted-foreground">Thinking…</Text>
                      ) : null}
                    </View>
                  </View>
                );
              });
            })()}
          </View>
        ) : (
          <View class="flex-1 items-center justify-center px-8 py-20 gap-5">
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
                <View
                  role="button"
                  onPress={() => void handleSend(q)}
                  class="rounded-xl border border-border bg-card px-3.5 py-2.5 active:bg-accent"
                >
                  <Text class="text-xs text-foreground">{q}</Text>
                </View>
              ))}
            </View>
          </View>
        )}
      </Scroll>

      {/* VS Code Chat-style Composer */}
      <View class="mx-auto w-full max-w-[780px] px-5 pb-4 pt-2">
        <View class="rounded-2xl border border-border bg-card px-3.5 pt-2.5 pb-2 gap-2">
          <Input
            class="min-h-[44px] max-h-[140px] bg-transparent px-0.5 py-0.5 text-sm text-foreground"
            multiline
            submitBehavior="submit"
            value={promptInput()}
            onChange={(e) => promptInput.set(e.value)}
            onSubmit={() => void handleSend()}
            placeholder="Ask anything, or type /new to start a fresh context..."
          />

          <View class="flex-row flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2">
            {/* Left controls: Agent backend + Model / Effort pickers */}
            <View class="flex-row flex-wrap items-center gap-1.5">
              {(() => {
                const backend = props.state()?.profile.backendAgentId ?? 'agy';
                const sessionConfig = props.state()?.sessionConfig;
                const models = sessionConfig?.availableModels ?? [];
                const efforts = sessionConfig?.availableEfforts ?? [];
                const activeSessionId =
                  props.state()?.session?.id ?? props.state()?.profile.sessionId;
                const dashSession = props
                  .dashboard()
                  ?.sessions.find((s) => s.sessionId === activeSessionId);

                return (
                  <View class="flex-row flex-wrap items-center gap-1.5">
                    <View class="flex-row rounded-lg bg-muted p-0.5 gap-0.5">
                      {(['agy', 'pi'] as const).map((id) => (
                        <Button
                          class={`rounded-md px-2 py-0.5 text-[11px] font-medium ${
                            backend === id
                              ? 'bg-card text-foreground'
                              : 'bg-transparent text-muted-foreground'
                          }`}
                          disabled={props.busy()}
                          onPress={() => {
                            if (backend !== id) {
                              void props.onSwitchBackend(id);
                            }
                          }}
                        >
                          {id.toUpperCase()}
                        </Button>
                      ))}
                    </View>

                    {models.length > 0 && sessionConfig?.modelConfigId ? (
                      <Select
                        class="rounded-lg border border-border bg-background px-2 py-0.5 text-[11px] text-foreground"
                        value={sessionConfig.modelId ?? null}
                        placeholder={sessionConfig.modelName ?? 'Model'}
                        items={models.map((item) => ({
                          value: item.value,
                          title: item.name,
                        }))}
                        onChange={(e) => {
                          if (
                            e.value &&
                            sessionConfig.modelConfigId &&
                            e.value !== sessionConfig.modelId
                          ) {
                            void props.onSetConfigOption(sessionConfig.modelConfigId, e.value);
                          }
                        }}
                      />
                    ) : dashSession?.modelName ? (
                      <View class="rounded-lg border border-border/70 bg-muted/40 px-2 py-0.5">
                        <Text class="text-[11px] text-muted-foreground">
                          {dashSession.modelName}
                        </Text>
                      </View>
                    ) : null}

                    {efforts.length > 0 && sessionConfig?.effortConfigId ? (
                      <Select
                        class="rounded-lg border border-border bg-background px-2 py-0.5 text-[11px] text-foreground"
                        value={sessionConfig.effortId ?? null}
                        placeholder={sessionConfig.effortLabel ?? 'Effort'}
                        items={efforts.map((item) => ({
                          value: item.value,
                          title: item.name,
                        }))}
                        onChange={(e) => {
                          if (
                            e.value &&
                            sessionConfig.effortConfigId &&
                            e.value !== sessionConfig.effortId
                          ) {
                            void props.onSetConfigOption(sessionConfig.effortConfigId, e.value);
                          }
                        }}
                      />
                    ) : dashSession?.effortLabel ? (
                      <View class="rounded-lg border border-border/70 bg-muted/40 px-2 py-0.5">
                        <Text class="text-[11px] text-muted-foreground">
                          {dashSession.effortLabel}
                        </Text>
                      </View>
                    ) : null}
                  </View>
                );
              })()}
            </View>

            {/* Right controls: Shortcut hint + Send/Stop */}
            <View class="flex-row items-center gap-2">
              <Text class="text-[11px] text-muted-foreground">↵ Send · ⇧↵ Newline</Text>
              {props.state()?.isStreaming ? (
                <Button
                  class="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-1 text-xs font-medium text-destructive active:bg-destructive/20"
                  onPress={() => void props.onCancel()}
                >
                  Stop
                </Button>
              ) : (
                <Button
                  class="rounded-lg bg-primary px-3.5 py-1 text-xs font-medium text-primary-foreground active:bg-primary/90"
                  disabled={props.busy() || !promptInput().trim()}
                  onPress={() => void handleSend()}
                >
                  Send
                </Button>
              )}
            </View>
          </View>
        </View>
      </View>
    </View>
  );
}

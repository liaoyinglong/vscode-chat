import { Scroll, signal, Text, View } from 'nsh';
import { Button, Input, TextView, TitleBar } from 'nsh/base';
import {
  summarizePersonalAgent,
  type PersonalAgentStatePayload,
} from '@vscode-chat/client-core';

export interface PersonalAgentNativeViewProps {
  state: () => PersonalAgentStatePayload | null;
  busy: () => boolean;
  onSend: (prompt: string) => Promise<void>;
  onCancel: () => Promise<void>;
}

const QUICK_PROMPTS = [
  '看看今天处理中的 Jira ticket',
  '检查已部署但还没去 Jira 留言的提交',
  '整理我今天的待收尾工作清单',
] as const;

export function PersonalAgentNativeView(props: PersonalAgentNativeViewProps) {
  const promptInput = signal('');

  async function handleSend(overrideText?: string) {
    const text = (overrideText ?? promptInput()).trim();
    if (!text) {
      return;
    }
    if (!overrideText) {
      promptInput.set('');
    }
    await props.onSend(text);
  }

  const summary = () => summarizePersonalAgent(props.state());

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
      </TitleBar>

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
                return (
                  <View class="gap-1.5">
                    <Text class="text-xs font-medium text-muted-foreground">
                      {props.state()?.profile.name ?? 'Personal Agent'}
                    </Text>
                    <View class="rounded-2xl border border-border bg-card px-4 py-3">
                      <TextView
                        markdown={turn.text || '(empty)'}
                        options={{ streaming: isLiveStreaming }}
                        selectable
                        links="open"
                        codeBlockActions={[{ id: 'copy' }]}
                      />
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
                每日工作巡检、Jira 跟进与长期记忆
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

      {/* Floating Composer Card */}
      <View class="mx-auto w-full max-w-[780px] px-5 pb-4 pt-2">
        <View class="flex-row items-center gap-2 rounded-2xl border border-border bg-card px-3 py-2">
          <View class="flex-1">
            <Input
              class="bg-transparent px-1 py-1 text-sm text-foreground"
              value={promptInput()}
              onChange={(e) => promptInput.set(e.value)}
              placeholder="Ask about Jira tickets, deployed commits, or reminders..."
            />
          </View>
          {props.state()?.isStreaming ? (
            <Button
              class="rounded-xl border border-border bg-background px-3.5 py-1.5 text-xs font-medium text-foreground active:bg-accent"
              onPress={() => void props.onCancel()}
            >
              Stop
            </Button>
          ) : (
            <Button
              class="rounded-xl bg-primary px-4 py-1.5 text-xs font-medium text-primary-foreground active:bg-primary/90"
              disabled={props.busy()}
              onPress={() => void handleSend()}
            >
              Send
            </Button>
          )}
        </View>
      </View>
    </View>
  );
}

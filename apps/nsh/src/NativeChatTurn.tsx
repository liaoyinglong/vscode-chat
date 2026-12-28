import { Clipboard, Image, openUrl, signal, Text, View } from 'nsh';
import { Button, DiffView, TextView, type TextViewDocument, type TextViewInline } from 'nsh/base';
import { parseFileReference, rewriteFileLinksToRelative } from '@vscode-chat/shared/fileLink';
import {
  formatPersonalAgentTurnText,
  splitReferencedSkillsSuffix,
  type PersistedTurn,
} from '@vscode-chat/shared/protocol';

interface Props {
  turn: () => PersistedTurn;
  onQuote: (text: string, instruction?: string) => void;
  onEdit: (turn: PersistedTurn) => void;
  workspaceRoot: () => string | null;
  onInsertReference: (reference: string) => void;
  onPreview: (url: string) => void;
  canRetry: () => boolean;
  onRetry: () => void;
}

const mutedButton =
  'rounded-md px-2 py-1 text-[11px] text-muted-foreground hover:bg-accent active:bg-accent';

function formatDetails(value: unknown) {
  return typeof value === 'string' ? value : (JSON.stringify(value, null, 2) ?? '');
}

export function NativeChatTurn(props: Props) {
  const turn = props.turn;
  const thoughtOpen = signal<string | null>(null);
  const toolOpen = signal<string | null>(null);
  const detailOpen = signal<string | null>(null);
  const selected = signal<{ id: string; text: string } | null>(null);
  const selectedText = () => (selected()?.id === turn().id ? (selected()?.text ?? '') : '');
  const parsed = () => splitReferencedSkillsSuffix(turn().text);
  const text = () =>
    turn().role === 'assistant'
      ? formatPersonalAgentTurnText(turn().text, turn().isStreaming)
      : parsed()
          .text.replace(/\[#image\d+\]/g, (token) =>
            turn().images?.some((img) => img.token === token) ? '' : token
          )
          .trim();
  const refs = () => (turn().skillRefs?.length ? turn().skillRefs : parsed().skillRefs);
  const time = () =>
    new Date(turn().completedAt ?? turn().createdAt).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    });
  const duration = () => {
    const t = turn();
    if (!t.completedAt || t.completedAt < t.createdAt) return '';
    return `${((t.completedAt - t.createdAt) / 1000).toFixed(1)}s`;
  };
  const userDocument = (): TextViewDocument => {
    const blocks: TextViewDocument['blocks'] = [];
    let group: string[] = [];
    let quoted = false;
    function flush() {
      if (!group.length) return;
      const content: TextViewInline[] = group.flatMap((line, index) => [
        ...(index ? [{ type: 'break' as const }] : []),
        { type: 'text' as const, text: line },
      ]);
      const paragraph = { type: 'paragraph' as const, content };
      blocks.push(quoted ? { type: 'blockquote', children: [paragraph] } : paragraph);
      group = [];
    }
    for (const line of text().split('\n')) {
      const nextQuoted = line.startsWith('>');
      if (nextQuoted !== quoted) flush();
      quoted = nextQuoted;
      group.push(quoted ? line.replace(/^> ?/, '') : line);
    }
    flush();
    return { blocks };
  };

  function quote(instruction?: string) {
    const value = selectedText() || text().trim();
    if (value) props.onQuote(value, instruction);
  }

  function messageText() {
    return (
      <TextView
        testID={`message-${turn().id}`}
        class="text-[14px] text-foreground"
        styles={{ root: { fontSize: 14, lineHeight: 23 } }}
        markdown={turn().role === 'assistant' ? text() : null}
        document={turn().role === 'user' ? userDocument() : null}
        options={{ streaming: Boolean(turn().isStreaming) }}
        selectable
        links="report"
        onLinkPress={({ url }) => {
          if (/^https?:\/\//i.test(url) || /^mailto:/i.test(url)) {
            void openUrl(url).catch(() => {});
          } else if (!url.startsWith('#')) {
            const ref = parseFileReference(url);
            if (ref)
              props.onInsertReference(
                `${ref.path}${ref.line ? `:${ref.line}` : ''}${ref.endLine ? `-${ref.endLine}` : ''}`
              );
          }
        }}
        codeBlockActions={[{ id: 'copy' }]}
        onImagePress={({ image }) => props.onPreview(image.src)}
        onSelectionChange={({ text: selection, dragging }) => {
          if (!dragging) selected.set(selection ? { id: turn().id, text: selection } : null);
        }}
        contextMenu={[
          { id: 'quote', label: 'Quote in chat' },
          { id: 'clarify', label: 'Clarify this' },
          { id: 'copy' },
          { id: 'copyLink' },
          { id: 'openLink' },
        ]}
        onContextMenuSelect={({ id }) => {
          if (id === 'quote') quote();
          if (id === 'clarify') quote('请解释清楚这段内容。');
        }}
      />
    );
  }

  return (
    <View class="mx-auto w-full max-w-[780px] px-5 gap-2">
      {turn().role === 'user' ? (
        <View class="items-end gap-1">
          <View class="max-w-[86%] rounded-xl border border-border bg-muted/50 px-3.5 py-2.5 gap-2">
            {turn().images?.length ? (
              <View class="flex-row flex-wrap gap-2">
                {turn().images!.map((img) => (
                  <View
                    class="flex-row items-center gap-1 rounded-md border border-border p-1"
                    role="button"
                    onPress={() => props.onPreview(img.dataUrl)}
                  >
                    <Image src={img.dataUrl} class="h-9 w-9 rounded" />
                    <Text class="text-xs text-muted-foreground">{img.name ?? img.token}</Text>
                  </View>
                ))}
              </View>
            ) : null}
            {text() ? messageText() : null}
          </View>
          {turn().agentMessageFrom ? (
            <Text class="text-xs text-muted-foreground">
              From {turn().agentMessageFrom!.title || turn().agentMessageFrom!.sessionId}
            </Text>
          ) : null}
          {turn().historyRefs?.map((ref) => (
            <Text class="text-xs text-muted-foreground">↪ {ref.title}</Text>
          ))}
          {(refs() ?? []).map((ref) => (
            <Text class="text-xs text-muted-foreground">/ {ref.name}</Text>
          ))}
        </View>
      ) : (
        <View class="gap-2">
          {turn().thought ? (
            <View class="rounded-lg border border-border bg-muted/15">
              <Button
                class="flex-row justify-between rounded-lg px-3 py-1.5 text-xs text-muted-foreground"
                onPress={() => thoughtOpen.set(thoughtOpen() === turn().id ? null : turn().id)}
              >
                {thoughtOpen() === turn().id ? '▾' : '▸'}{' '}
                {turn().isStreaming ? 'Thinking…' : 'Thought process'}
              </Button>
              {thoughtOpen() === turn().id ? (
                <View selectable class="border-t border-border p-3">
                  <Text class="text-xs text-muted-foreground">{turn().thought}</Text>
                </View>
              ) : null}
            </View>
          ) : null}
          {turn().toolCalls?.length ? (
            <View class="rounded-lg border border-border bg-muted/15">
              <Button
                class="rounded-lg px-3 py-1.5 text-xs text-muted-foreground"
                onPress={() => toolOpen.set(toolOpen() === turn().id ? null : turn().id)}
              >
                {toolOpen() === turn().id ? '▾' : '▸'} {turn().toolCalls!.length} tool{' '}
                {turn().toolCalls!.length === 1 ? 'call' : 'calls'}
              </Button>
              {toolOpen() === turn().id ? (
                <View class="border-t border-border gap-1 p-2">
                  {turn().toolCalls!.map((call) => (
                    <View class="gap-1">
                      <Button
                        class="rounded-md px-2 py-1.5 text-xs text-foreground"
                        onPress={() =>
                          detailOpen.set(detailOpen() === call.toolCallId ? null : call.toolCallId)
                        }
                      >
                        {call.status === 'completed' ? '✓' : call.status === 'failed' ? '!' : '·'}{' '}
                        {call.title} · {call.status ?? 'pending'}
                      </Button>
                      {detailOpen() === call.toolCallId ? (
                        <View selectable class="gap-2 rounded-md bg-background p-2">
                          {call.locations?.map((loc) => (
                            <Text class="font-mono text-xs text-muted-foreground">
                              {loc.path}
                              {loc.line != null ? `:${loc.line}` : ''}
                            </Text>
                          ))}
                          {call.rawInput !== undefined ? (
                            <View class="gap-1">
                              <Text class="text-xs text-muted-foreground">Input</Text>
                              <Text class="font-mono text-xs text-foreground">
                                {formatDetails(call.rawInput)}
                              </Text>
                            </View>
                          ) : null}
                          {call.rawOutput !== undefined ? (
                            <View class="gap-1">
                              <Text class="text-xs text-muted-foreground">Output</Text>
                              <Text class="font-mono text-xs text-foreground">
                                {formatDetails(call.rawOutput)}
                              </Text>
                            </View>
                          ) : null}
                          {call.diff ? (
                            <View class="gap-1">
                              <Text class="text-xs text-muted-foreground">{call.diff.path}</Text>
                              <DiffView
                                class="h-[220px] rounded-md border border-border"
                                oldValue={call.diff.oldText ?? ''}
                                newValue={call.diff.newText}
                                language={call.diff.path}
                                layout="unified"
                                fontSize={12}
                              />
                            </View>
                          ) : null}
                        </View>
                      ) : null}
                    </View>
                  ))}
                </View>
              ) : null}
            </View>
          ) : null}
          {text() ? messageText() : null}
          {turn().isStreaming && !text() && !turn().thought && !turn().toolCalls?.length ? (
            <Text class="text-xs text-muted-foreground">Thinking…</Text>
          ) : null}
          {turn().error ? (
            <Text class="rounded-lg border border-destructive/30 p-2 text-sm text-destructive">
              {turn().error}
            </Text>
          ) : null}
        </View>
      )}
      {selectedText() ? (
        <View class="flex-row self-start items-center gap-1 rounded-md border border-border bg-card p-1">
          <Button class={mutedButton} onPress={() => quote()}>
            Quote selection
          </Button>
          <Button class={mutedButton} onPress={() => quote('请解释清楚这段内容。')}>
            Clarify this
          </Button>
        </View>
      ) : null}
      {!turn().isStreaming ? (
        <View class={`flex-row items-center gap-1 ${turn().role === 'user' ? 'justify-end' : ''}`}>
          <Text class="text-[11px] text-muted-foreground">
            {time()}
            {duration() ? ` · ${duration()}` : ''}
          </Text>
          {text() ? (
            <>
              <Button
                class={mutedButton}
                onPress={() =>
                  void Clipboard.writeText(
                    rewriteFileLinksToRelative(text(), props.workspaceRoot())
                  )
                }
              >
                Copy
              </Button>
              <Button testID={`quote-${turn().id}`} class={mutedButton} onPress={() => quote()}>
                Quote
              </Button>
            </>
          ) : null}
          {turn().role === 'user' && (text() || turn().images?.length) ? (
            <Button class={mutedButton} onPress={() => props.onEdit(turn())}>
              Edit
            </Button>
          ) : null}
          {turn().role === 'assistant' && props.canRetry() ? (
            <Button class={mutedButton} onPress={props.onRetry}>
              Retry
            </Button>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

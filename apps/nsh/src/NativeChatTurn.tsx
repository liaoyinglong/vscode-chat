import { Clipboard, Image, openUrl, signal, Text, token, View, type Bounds, type Point, type ViewRef } from 'nsh';
import { Button, DiffView, TextView, type TextViewDocument, type TextViewInline, type TextViewRef } from 'nsh/base';
import type { SelectedFragment } from './NativeSelectionToolbar';
import { parseFileReference, rewriteFileLinksToRelative } from '@vscode-chat/shared/fileLink';
import {
  formatPersonalAgentTurnText,
  splitReferencedSkillsSuffix,
  type PersistedTurn,
} from '@vscode-chat/shared/protocol';

interface Props {
  turn: () => PersistedTurn;
  onQuote: (text: string, instruction?: string) => void;
  onSelection: (fragment: SelectedFragment | null, sourceId: string) => void;
  onEdit: (turn: PersistedTurn) => void;
  workspaceRoot: () => string | null;
  onInsertReference: (reference: string) => void;
  onPreview: (url: string) => void;
  canRetry: () => boolean;
  onRetry: () => void;
  isThoughtOpen?: () => boolean;
  onToggleThought?: () => void;
  isToolsOpen?: () => boolean;
  onToggleTools?: () => void;
  isToolDetailOpen?: (toolCallId: string) => boolean;
  onToggleToolDetail?: (toolCallId: string) => void;
}

const mutedButton =
  'rounded-md px-2 py-1 text-[11px] text-muted-foreground hover:bg-accent active:bg-accent';

function formatDetails(value: unknown) {
  return typeof value === 'string' ? value : (JSON.stringify(value, null, 2) ?? '');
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

function toolSummary(calls: NonNullable<PersistedTurn['toolCalls']>) {
  const active = calls.find((call) => call.status !== 'completed' && call.status !== 'failed');
  const failed = calls.filter((call) => call.status === 'failed').length;
  const completed = calls.filter((call) => call.status === 'completed').length;
  if (active) {
    return `Running ${formatCompactToolTitle(active.title || active.toolCallId).short} (${completed}/${calls.length})`;
  }
  const unit = calls.length === 1 ? 'tool' : 'tools';
  return failed
    ? `Show Work · ${calls.length} ${unit} · ${failed} failed`
    : `Show Work · ${calls.length} ${unit}`;
}

export function NativeChatTurn(props: Props) {
  const turn = props.turn;
  const localThoughtOpen = signal(false);
  const localToolOpen = signal(false);
  const localDetailOpen = signal<Record<string, boolean>>({});
  const thoughtOpen = () => (props.isThoughtOpen ? props.isThoughtOpen() : localThoughtOpen());
  const toggleThought = () =>
    props.onToggleThought ? props.onToggleThought() : localThoughtOpen.update((v) => !v);
  const toolsOpen = () => (props.isToolsOpen ? props.isToolsOpen() : localToolOpen());
  const toggleTools = () =>
    props.onToggleTools ? props.onToggleTools() : localToolOpen.update((v) => !v);
  const toolDetailOpen = (callId: string) =>
    props.isToolDetailOpen ? props.isToolDetailOpen(callId) : Boolean(localDetailOpen()[callId]);
  const toggleToolDetail = (callId: string) =>
    props.onToggleToolDetail
      ? props.onToggleToolDetail(callId)
      : localDetailOpen.update((prev) => ({ ...prev, [callId]: !prev[callId] }));
  let messageRef: TextViewRef | undefined;
  let thoughtRef: ViewRef | undefined;
  let detailRef: ViewRef | undefined;
  const pointers = new Map<string, Point>();
  let snapshot: SelectedFragment | null = null;
  let exactAnchor = false;
  function pointerReleased(suffix: string, point: Point) {
    pointers.set(suffix, point);
    // Some native TextViews report selected text but no range geometry.
    // Prefer the actual pointer release over the full TextView's center.
    if (snapshot?.sourceId === sourceId(suffix) && !exactAnchor && selectedText()) {
      snapshot = { ...snapshot, anchor: point };
      props.onSelection(snapshot, sourceId(suffix));
    } else if (!selectedText()) {
      props.onSelection(null, sourceId(suffix));
    }
  }
  const sourceId = (suffix: string) => turn().id + ':' + suffix;
  function reportSelection(
    suffix: string,
    event: { text: string; dragging: boolean; pageBounds?: Bounds | null },
    ref: ViewRef | undefined
  ) {
    const source = sourceId(suffix);
    if (event.dragging) {
      snapshot = null;
      props.onSelection(null, source);
      return;
    }
    const value = event.text.trim();
    selected.set(value ? { id: turn().id, text: value } : null);
    // GTK clears the native selection as soon as an overlay button takes focus,
    // before its onPress runs. Keep the immutable selection snapshot; outside
    // presses, a fresh drag, scroll and Escape dismiss it explicitly.
    if (!value) return;
    exactAnchor = Boolean(event.pageBounds);
    const anchor = event.pageBounds ?? pointers.get(suffix) ?? ref;
    snapshot = anchor ? {
      turnId: turn().id, sourceId: source, text: value, anchor,
      clear: () => { ref?.clearSelection(); selected.set(null); snapshot = null; },
    } : null;
    props.onSelection(snapshot, source);
  }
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
    messageRef?.node.clearSelection();
    selected.set(null);
    props.onSelection(null, sourceId('message'));
  }

  function messageText() {
    return (
      <TextView
        testID={`message-${turn().id}`}
        ref={(ref) => { messageRef = ref; }}
        class="text-[15px] text-foreground"
        styles={{
          root: { fontSize: 15, lineHeight: 25 },
          tableGrid: { borderColor: token('sidebar-border') },
          tableCell: { fontSize: 13, lineHeight: 19, paddingHorizontal: 10, paddingVertical: 6, borderColor: token('sidebar-border') },
        }}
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
        onSelectionChange={(event) => reportSelection('message', event, messageRef?.node)}
        onMouseMove={({ pagePosition }) => pointers.set('message', pagePosition)}
        onMouseUp={({ pagePosition }) => pointerReleased('message', pagePosition)}
        contextMenu={[
          { id: 'quote', label: 'Quote in chat' },
          { id: 'clarify', label: 'Clarify this' },
          { id: 'delete-selection', label: 'Request deletion' },
          { id: 'copy' },
          { id: 'copyLink' },
          { id: 'openLink' },
        ]}
        onContextMenuSelect={({ id }) => {
          if (id === 'quote') quote();
          if (id === 'clarify') quote('请解释清楚这段内容。');
          if (id === 'delete-selection') quote('请删除这部分内容。');
        }}
      />
    );
  }

  return (
    <View class="mx-auto w-full max-w-[1120px] px-4 gap-1.5">
      {turn().role === 'user' ? (
        <View class="items-end gap-1">
          <View class="max-w-[88%] rounded-xl border border-border bg-sidebar-accent px-3 py-2 gap-2">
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
            <View class="gap-1.5">
              <View
                role="button"
                class="flex-row items-center gap-2 py-0.5"
                onPress={toggleThought}
              >
                <Text class="text-[11px] text-muted-foreground shrink-0">{thoughtOpen() ? '▾' : '▸'}</Text>
                <Text class="flex-1 text-xs text-muted-foreground" style={{ numberOfLines: 1 }}>
                  {turn().isStreaming && !text()
                    ? `Thinking · ${(turn().thought?.trim().split('\n').filter(Boolean).at(-1) ?? '').slice(0, 88)}`
                    : 'Thought process'}
                </Text>
              </View>
              {thoughtOpen() ? (
                <View selectable ref={(ref) => { thoughtRef = ref; }}
                  onSelectionChange={(event) => reportSelection('thought', event, thoughtRef)}
                  onMouseMove={({ pagePosition }) => pointers.set('thought', pagePosition)}
                  onMouseUp={({ pagePosition }) => pointerReleased('thought', pagePosition)}
                  class="border-l-2 border-border pl-3 ml-1">
                  <Text class="text-xs text-muted-foreground">{turn().thought}</Text>
                </View>
              ) : null}
            </View>
          ) : null}
          {turn().toolCalls?.length ? (
            <View class="gap-1">
              <Button
                testID={`tools-${turn().id}`}
                class="flex-row items-center gap-2 self-start max-w-full rounded-md px-2 py-1 hover:bg-muted active:bg-muted"
                onPress={toggleTools}
              >
                <Text class="text-xs text-link shrink-0">
                  {turn().toolCalls!.some((c) => c.status === 'failed')
                    ? '!'
                    : turn().toolCalls!.every((c) => c.status === 'completed')
                      ? '✓'
                      : '·'}
                </Text>
                <Text class="shrink text-xs font-medium text-muted-foreground" style={{ numberOfLines: 1 }}>
                  {toolSummary(turn().toolCalls!)}
                </Text>
                <Text class="text-[11px] text-muted-foreground shrink-0">
                  {toolsOpen() ? '▾' : '›'}
                </Text>
              </Button>
              {toolsOpen() ? (
                <View class="gap-0.5 pl-2 border-l border-border ml-2">
                  {turn().toolCalls!.map((call) => (
                    <View class="gap-1">
                      <Button
                        testID={`tool-${call.toolCallId}`}
                        class="flex-row items-center gap-2 rounded-md px-2 py-1 hover:bg-muted active:bg-muted"
                        onPress={() => toggleToolDetail(call.toolCallId)}
                      >
                        <Text class={`shrink-0 text-xs ${call.status === 'completed' ? 'text-link' : call.status === 'failed' ? 'text-destructive' : 'text-muted-foreground'}`}>
                          {call.status === 'completed' ? '✓' : call.status === 'failed' ? '!' : '·'}
                        </Text>
                        <Text class="flex-1 font-mono text-xs text-foreground" style={{ numberOfLines: 1 }}>
                          {formatCompactToolTitle(call.title || call.toolCallId).short}
                        </Text>
                        <Text class="shrink-0 text-[11px] text-muted-foreground">
                          {toolDetailOpen(call.toolCallId) ? '▾' : '›'}
                        </Text>
                      </Button>
                      {toolDetailOpen(call.toolCallId) ? (
                        <View selectable ref={(ref) => { detailRef = ref; }}
                          onSelectionChange={(event) => reportSelection('tool-' + call.toolCallId, event, detailRef)}
                          onMouseMove={({ pagePosition }) => pointers.set('tool-' + call.toolCallId, pagePosition)}
                          onMouseUp={({ pagePosition }) => pointerReleased('tool-' + call.toolCallId, pagePosition)}
                          class="gap-2 rounded-lg bg-card p-2.5 ml-2">
                          {formatCompactToolTitle(call.title || call.toolCallId).isLong ? <Text class="font-mono text-xs text-foreground">{call.title}</Text> : null}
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
      {!turn().isStreaming ? (
        <View class={`flex-row items-center gap-1 ${turn().role === 'user' ? 'justify-end' : ''}`}>
          <Text class="text-[11px] text-muted-foreground">
            {time()}
            {duration() ? ` · ${duration()}` : ''}
          </Text>
          {text() ? (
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

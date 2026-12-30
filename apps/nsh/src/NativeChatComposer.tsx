import { effect, Image, Overlay, Scroll, signal, Text, View, type InputRef, type ViewRef } from 'nsh';
import { Button, Input } from 'nsh/base';
import { BotIcon } from './BotIcon';
import { FileDialog } from 'nsh/desktop';
import { readFile, stat } from 'fs/promises';
import { AGENT_IDS, type AgentId, type SessionConfigState } from '@vscode-chat/shared/protocol';

const AGENT_GLYPHS: Record<AgentId, string> = {
  agy: 'A',
  pi: 'π',
  omp: 'Ω',
};

const AGENT_NAMES: Record<AgentId, string> = {
  agy: 'AGY',
  pi: 'PI',
  omp: 'OMP',
};

export interface NativeImageAttachment {
  id: number;
  token?: string;
  name: string;
  mimeType: string;
  data: string;
}

export interface NativeChatComposerProps {
  draft: () => string;
  setDraft: (draft: string) => void;
  focusRequested: () => boolean;
  onFocusHandled: () => void;
  images: () => NativeImageAttachment[];
  addImages: (images: NativeImageAttachment[]) => void;
  removeImage: (id: number) => void;
  busy: () => boolean;
  streaming: () => boolean;
  config: () => SessionConfigState | null;
  backend: () => AgentId;
  onSwitchBackend: (id: AgentId) => Promise<void>;
  fallbackConfig: () => { modelName?: string | null; effortLabel?: string | null } | null;
  onConfig: (id: string, value: string) => Promise<void>;
  onSend: () => Promise<void>;
  onCancel: () => Promise<void>;
  onPreview: (url: string) => void;
  placeholder?: () => string;
}

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const IMAGE_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
};

function imageType(path: string) {
  return IMAGE_TYPES[path.split('.').pop()?.toLowerCase() ?? ''];
}

function pathFromUri(uri: string): string {
  const url = new URL(uri);
  if (url.protocol !== 'file:') return uri;
  const path = decodeURIComponent(url.pathname);
  return url.hostname ? `//${url.hostname}${path}` : path.replace(/^\/([A-Za-z]:\/)/, '$1');
}

function encode(bytes: Uint8Array) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return btoa(binary);
}

let nextImageId = 0;
export function imageUrl(img: NativeImageAttachment) {
  return `data:${img.mimeType};base64,${img.data}`;
}

export function NativeChatComposer(props: NativeChatComposerProps) {
  const height = signal(48);
  const error = signal('');
  const dragging = signal(false);
  const attaching = signal(false);
  const pickerOpen = signal(false);
  const modelQuery = signal('');
  let input: InputRef | undefined;
  let triggerRef: ViewRef | undefined;
  effect(() => {
    if (!props.focusRequested()) return;
    queueMicrotask(() => {
      if (!input || !props.focusRequested()) return;
      input.focus();
      input.setSelection(props.draft().length);
      props.onFocusHandled();
    });
  });
  const canSend = () =>
    !props.busy() &&
    !props.streaming() &&
    !attaching() &&
    Boolean(props.draft().trim() || props.images().length);
  const actionClass =
    'rounded-md px-2 py-1 text-xs font-medium text-muted-foreground hover:bg-accent active:bg-accent';

  function nextImageToken(existing: NativeImageAttachment[], added: NativeImageAttachment[]) {
    const used = new Set(
      [...existing, ...added].map((img) => img.token).filter((t): t is string => Boolean(t))
    );
    let idx = 1;
    while (used.has(`[#image${idx}]`)) idx += 1;
    return `[#image${idx}]`;
  }

  function removeTokenFromDraft(token?: string) {
    if (!token) return;
    const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const next = props
      .draft()
      .replace(new RegExp(`\\s*${escaped}\\s*`, 'g'), ' ')
      .replace(/ {2,}/g, ' ')
      .trim();
    props.setDraft(next);
  }

  function insert(text: string) {
    if (text) input?.insertText(text);
  }

  async function addFiles(paths: string[], pasted: File[] = [], initialFailures: string[] = []) {
    attaching.set(true);
    error.set('');
    const failures = [...initialFailures];
    const added: NativeImageAttachment[] = [];
    const existing = props.images();
    try {
      for (const file of pasted) {
        if (!file.type.startsWith('image/')) {
          failures.push(`No local path for ${file.name}; drop or choose the file instead.`);
          continue;
        }
        try {
          if (!Object.values(IMAGE_TYPES).includes(file.type))
            throw new Error('unsupported image format');
          if (file.size > MAX_IMAGE_BYTES) throw new Error('image exceeds 5 MB');
          added.push({
            id: ++nextImageId,
            token: nextImageToken(existing, added),
            name: file.name,
            mimeType: file.type,
            data: encode(new Uint8Array(await file.arrayBuffer())),
          });
        } catch (err) {
          failures.push(`${file.name}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      for (const path of paths) {
        const mimeType = imageType(path);
        if (!mimeType) {
          insert(` "${path.replace(/"/g, '\\"')}" `);
          continue;
        }
        try {
          if ((await stat(path)).size > MAX_IMAGE_BYTES) throw new Error('image exceeds 5 MB');
          const data = await readFile(path);
          if (data.length > MAX_IMAGE_BYTES) throw new Error('image exceeds 5 MB');
          added.push({
            id: ++nextImageId,
            token: nextImageToken(existing, added),
            name: path.split(/[/\\\\]/).pop() || path,
            mimeType,
            data: encode(data),
          });
        } catch (err) {
          failures.push(`${path}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      if (added.length > 0) {
        props.addImages(added);
        const tokens = added
          .map((img) => img.token)
          .filter((t): t is string => Boolean(t))
          .join(' ');
        if (tokens) {
          const current = props.draft();
          const prefix = current.length > 0 && !/\s$/.test(current) ? ' ' : '';
          insert(`${prefix}${tokens} `);
        }
      }
    } finally {
      attaching.set(false);
      error.set(failures.join('\n'));
    }
  }

  async function chooseFiles() {
    try {
      await addFiles(await FileDialog.openFiles());
    } catch (err) {
      error.set(err instanceof Error ? err.message : String(err));
    }
  }

  function submit() {
    if (!canSend()) return;
    input?.commitComposition();
    void props.onSend();
  }

  const currentModelName = () =>
    props.config()?.availableModels?.find((m) => m.value === props.config()?.modelId)?.name ??
    props.config()?.modelName ??
    props.fallbackConfig()?.modelName ??
    'Model';

  const currentEffortLabel = () => {
    const raw =
      props.config()?.availableEfforts?.find((m) => m.value === props.config()?.effortId)?.name ??
      props.config()?.effortLabel ??
      props.fallbackConfig()?.effortLabel ??
      '';
    const lower = raw.toLowerCase();
    if (lower === 'medium') return 'med';
    return lower || 'auto';
  };

  const filteredModels = () => {
    const list = props.config()?.availableModels ?? [];
    const q = modelQuery().trim().toLowerCase();
    if (!q) return list;
    return list.filter((m) => m.name.toLowerCase().includes(q) || m.value.toLowerCase().includes(q));
  };

  return (
    <View class="mx-auto w-full max-w-[1120px] px-3.5 pb-3 pt-1.5">
      <View
        testID="chat-composer"
        class={`gap-1 rounded-2xl bg-card px-3 py-2 ${dragging() ? 'border border-primary' : 'border border-border/50'}`}
        onFileDragEnter={() => dragging.set(true)}
        onFileDragLeave={() => dragging.set(false)}
        onFileDrop={(event) => {
          dragging.set(false);
          insert(event.links.join('\n'));
          void addFiles(
            event.uris.map(pathFromUri),
            event.files.flatMap((f) => (f.file ? [f.file] : []))
          );
        }}
      >
        {props.images().length > 0 ? (
          <View class="flex-row flex-wrap gap-2 px-1">
            {props.images().map((img) => (
              <View class="flex-row items-center gap-1 rounded-lg border border-border bg-muted/30 p-1">
                <View
                  role="button"
                  onPress={() => props.onPreview(imageUrl(img))}
                  class="flex-row items-center gap-1"
                >
                  <Image src={imageUrl(img)} class="h-8 w-8 rounded-md" />
                  <View class="gap-0.5">
                    {img.token ? (
                      <Text class="font-mono text-[10px] font-semibold text-link">{img.token}</Text>
                    ) : null}
                    <Text class="max-w-[110px] text-xs text-muted-foreground" style={{ numberOfLines: 1 }}>
                      {img.name}
                    </Text>
                  </View>
                </View>
                <Button
                  class={actionClass}
                  accessibilityLabel={`Remove ${img.name}`}
                  onPress={() => {
                    removeTokenFromDraft(img.token);
                    props.removeImage(img.id);
                  }}
                >
                  ×
                </Button>
              </View>
            ))}
          </View>
        ) : null}
        <Input
          ref={(ref) => {
            input = ref;
          }}
          testID="chat-input"
          class="bg-transparent px-2 py-1.5 text-[15px] text-foreground"
          style={{ height: height(), lineHeight: 21 }}
          multiline
          autoCorrect={false}
          autoCapitalize="none"
          submitBehavior="submit"
          value={props.draft()}
          onChange={(e) => props.setDraft(e.value)}
          onContentSizeChange={({ size }) =>
            height.set(Math.min(180, Math.max(48, size.height + 16)))
          }
          onSubmit={submit}
          pasteBehavior="report"
          pasteMaxSize={MAX_IMAGE_BYTES}
          onPaste={(e) => {
            const paths = e.uris.map(pathFromUri);
            // File manager text often repeats the URI. Insert plain text only when it is not a duplicate.
            if (
              e.text &&
              !paths.some((path) => e.text.trim() === path) &&
              !e.uris.includes(e.text.trim())
            )
              insert(e.text);
            if (paths.length || e.files.length || e.tooLarge.length) {
              void addFiles(
                paths,
                e.files.filter((f) => !paths.some((p) => p.split(/[/\\]/).pop() === f.name)),
                e.tooLarge.map((f) => `${f.name}: exceeds 5 MB`)
              );
            }
          }}
          placeholder={props.placeholder?.() ?? 'Ask anything… (/new to reset context)'}
        />
        {error() ? <Text class="px-2 text-xs text-destructive">{error()}</Text> : null}
        <View class="flex-row items-center justify-between gap-2 px-1">
          <View class="flex-row items-center gap-1.5 flex-1">
            <Button
              accessibilityLabel="Attach files"
              class={actionClass}
              disabled={attaching()}
              onPress={() => void chooseFiles()}
            >
              <BotIcon name="plus" />
            </Button>
            <View ref={(ref) => { triggerRef = ref; }}>
              <Button
                testID="model-picker-trigger"
                accessibilityLabel="Agent, Model and Thinking Level"
                disabled={props.busy() || props.streaming()}
                class="flex-row items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 py-1 hover:bg-accent active:bg-accent"
                onPress={() => {
                  modelQuery.set('');
                  pickerOpen.update((v) => !v);
                }}
              >
                <Text class="text-xs font-bold text-link">{AGENT_GLYPHS[props.backend()]}</Text>
                <Text class="max-w-[180px] text-xs font-medium text-foreground" style={{ numberOfLines: 1 }}>
                  {currentModelName()}
                </Text>
                <View class="h-3 w-px bg-border" />
                <Text class="text-xs text-muted-foreground">{currentEffortLabel()}</Text>
                <Text class="text-[11px] text-muted-foreground">▾</Text>
              </Button>
            </View>
          </View>
          {props.streaming() ? (
            <Button
              testID="stop"
              class="rounded-lg border border-border px-3 py-1.5 text-xs font-semibold text-foreground active:bg-accent"
              onPress={() => void props.onCancel()}
            >
              Stop
            </Button>
          ) : (
            <Button
              testID="send"
              class="rounded-full bg-primary h-8 w-8 items-center justify-center text-sm font-semibold text-primary-foreground disabled:opacity-40"
              accessibilityLabel="Send message"
              disabled={!canSend()}
              onPress={submit}
            >
              <BotIcon name="send" tone="primary-foreground" />
            </Button>
          )}
        </View>
      </View>

      {pickerOpen() && triggerRef ? (
        <Overlay
          anchor={triggerRef}
          placement="top"
          offset={8}
          margin={12}
          onCancel={() => pickerOpen.set(false)}
          onPressOutside={() => pickerOpen.set(false)}
        >
          <View
            testID="model-picker-popover"
            class="w-[464px] h-[284px] flex-row rounded-xl border border-border bg-popover shadow-md overflow-hidden"
          >
            {/* Left Agent Rail */}
            <View class="w-[44px] shrink-0 border-r border-border bg-card p-1.5 gap-1 items-center">
              {AGENT_IDS.map((id) => {
                const active = () => props.backend() === id;
                return (
                  <Button
                    testID={`backend-${id}`}
                    accessibilityLabel={`Switch to ${AGENT_NAMES[id]}`}
                    class={`h-8 w-8 rounded-lg items-center justify-center ${active() ? 'bg-sidebar-accent' : 'hover:bg-accent'}`}
                    disabled={props.busy() || props.streaming()}
                    onPress={() => {
                      if (!active()) {
                        modelQuery.set('');
                        void props.onSwitchBackend(id);
                      }
                    }}
                  >
                    <Text class={`text-sm font-semibold ${active() ? 'text-link' : 'text-muted-foreground'}`}>
                      {AGENT_GLYPHS[id]}
                    </Text>
                  </Button>
                );
              })}
            </View>

            {/* Middle Searchable Model Column */}
            <View class="flex-1 min-w-0 border-r border-border">
              <View class="flex-row items-center gap-1.5 border-b border-border px-2.5 py-1.5">
                <BotIcon name="search" size={13} />
                <Input
                  testID="model-search-input"
                  class="flex-1 bg-transparent text-xs text-foreground"
                  value={modelQuery()}
                  onChange={(e) => modelQuery.set(e.value)}
                  placeholder="Search models..."
                />
              </View>
              <Scroll class="flex-1 min-h-0" contentClass="p-1.5 gap-0.5">
                {props.config()?.modelConfigId && filteredModels().length ? (
                  filteredModels().map((m) => {
                    const selected = () => m.value === props.config()?.modelId;
                    return (
                      <Button
                        testID={`model-opt-${m.value}`}
                        class={`flex-row items-center justify-between gap-2 rounded-md px-2 py-1.5 ${selected() ? 'bg-sidebar-accent' : 'hover:bg-accent'}`}
                        onPress={() => {
                          void props.onConfig(props.config()!.modelConfigId!, m.value);
                        }}
                      >
                        <View class="flex-row items-center gap-2 flex-1 min-w-0">
                          <Text class="text-xs font-bold text-link">{AGENT_GLYPHS[props.backend()]}</Text>
                          <Text class={`flex-1 text-xs ${selected() ? 'font-semibold text-foreground' : 'text-foreground'}`} style={{ numberOfLines: 1 }}>
                            {m.name}
                          </Text>
                        </View>
                        {selected() ? <BotIcon name="check" size={12} tone="foreground" /> : null}
                      </Button>
                    );
                  })
                ) : (
                  <Text class="px-2 py-3 text-xs text-muted-foreground">
                    {props.config()?.availableModels?.length ? 'No matching models' : `Loading ${AGENT_NAMES[props.backend()]} models…`}
                  </Text>
                )}
              </Scroll>
            </View>

            {/* Right Thinking Level Column */}
            <View class="w-[132px] shrink-0">
              <View class="border-b border-border px-3 py-2">
                <Text class="text-xs font-semibold text-foreground">Thinking Level</Text>
              </View>
              <Scroll class="flex-1 min-h-0" contentClass="p-1.5 gap-0.5">
                {props.config()?.effortConfigId && props.config()?.availableEfforts?.length ? (
                  props.config()!.availableEfforts!.map((eff) => {
                    const selected = () => eff.value === props.config()?.effortId;
                    return (
                      <Button
                        testID={`effort-opt-${eff.value}`}
                        class={`flex-row items-center justify-between gap-2 rounded-md px-2.5 py-1.5 ${selected() ? 'bg-sidebar-accent' : 'hover:bg-accent'}`}
                        onPress={() => {
                          void props.onConfig(props.config()!.effortConfigId!, eff.value);
                        }}
                      >
                        <Text class={`text-xs ${selected() ? 'font-semibold text-foreground' : 'text-foreground'}`}>
                          {eff.name}
                        </Text>
                        {selected() ? <BotIcon name="check" size={12} tone="foreground" /> : null}
                      </Button>
                    );
                  })
                ) : (
                  <Text class="px-2.5 py-3 text-xs text-muted-foreground">—</Text>
                )}
              </Scroll>
            </View>
          </View>
        </Overlay>
      ) : null}
    </View>
  );
}

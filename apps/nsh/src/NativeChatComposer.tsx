import { effect, Image, signal, Text, View, type InputRef } from 'nsh';
import { Button, Input, Select } from 'nsh/base';
import { BotIcon } from './BotIcon';
import { FileDialog } from 'nsh/desktop';
import { readFile, stat } from 'fs/promises';
import { AGENT_IDS, type AgentId, type SessionConfigState } from '@vscode-chat/shared/protocol';

export interface NativeImageAttachment {
  id: number;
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
  let input: InputRef | undefined;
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

  function insert(text: string) {
    if (text) input?.insertText(text);
  }

  async function addFiles(paths: string[], pasted: File[] = [], initialFailures: string[] = []) {
    attaching.set(true);
    error.set('');
    const failures = [...initialFailures];
    const added: NativeImageAttachment[] = [];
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
            name: path.split(/[/\\\\]/).pop() || path,
            mimeType,
            data: encode(data),
          });
        } catch (err) {
          failures.push(`${path}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      props.addImages(added);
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

  return (
    <View class="mx-auto w-full max-w-[1120px] px-4 pb-4 pt-2">
      <View
        testID="chat-composer"
        class={`gap-1 rounded-2xl border bg-popover px-3 py-2 shadow-sm ${dragging() ? 'border-primary' : 'border-input'}`}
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
                  <Text class="max-w-[110px] text-xs text-muted-foreground">{img.name}</Text>
                </View>
                <Button
                  class={actionClass}
                  accessibilityLabel={`Remove ${img.name}`}
                  onPress={() => props.removeImage(img.id)}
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
          placeholder="Ask anything…"
        />
        {error() ? <Text class="px-2 text-xs text-destructive">{error()}</Text> : null}
        <View class="flex-row items-center justify-between gap-2 px-1">
          <View class="flex-row flex-wrap items-center gap-1 flex-1">
            <Button
              accessibilityLabel="Attach files"
              class={actionClass}
              disabled={attaching()}
              onPress={() => void chooseFiles()}
            >
              <BotIcon name="plus" />
            </Button>
            <View class="flex-row rounded-lg bg-muted p-0.5 gap-0.5">
              {AGENT_IDS.map((id) => (
                <Button
                  testID={`backend-${id}`}
                  class={`rounded-md px-2 py-0.5 text-[11px] font-medium ${props.backend() === id ? 'bg-card text-foreground' : 'bg-transparent text-muted-foreground'}`}
                  disabled={props.busy() || props.streaming()}
                  onPress={() => {
                    if (props.backend() !== id) void props.onSwitchBackend(id);
                  }}
                >
                  {id.toUpperCase()}
                </Button>
              ))}
            </View>
            {props.config()?.modelConfigId && props.config()?.availableModels?.length ? (
              <Select
                class="max-w-[180px] rounded-md text-xs text-foreground px-2 py-1"
                accessibilityLabel="Model"
                trigger={
                  <Text class="text-xs text-foreground">
                    {props
                      .config()
                      ?.availableModels?.find((m) => m.value === props.config()?.modelId)?.name ??
                      props.config()?.modelName ??
                      'Model'}{' '}
                    ▾
                  </Text>
                }
                popupClass="rounded-lg border border-border bg-card p-1"
                itemClass="rounded-md px-3 py-2 text-xs text-foreground focus:bg-accent"
                searchClass="rounded-md border border-border px-2 py-1 text-xs text-foreground"
                placement="top"
                searchable
                items={props
                  .config()!
                  .availableModels!.map((m) => ({ value: m.value, title: m.name }))}
                value={props.config()?.modelId ?? null}
                placeholder="Model"
                disabled={props.busy() || props.streaming()}
                onChange={({ value }) => {
                  if (value) void props.onConfig(props.config()!.modelConfigId!, value);
                }}
              />
            ) : (props.config()?.modelName ?? props.fallbackConfig()?.modelName) ? (
              <Text class="text-xs text-muted-foreground">{props.config()?.modelName ?? props.fallbackConfig()?.modelName}</Text>
            ) : null}
            {props.config()?.effortConfigId && props.config()?.availableEfforts?.length ? (
              <Select
                class="max-w-[115px] rounded-md text-xs text-muted-foreground px-2 py-1"
                accessibilityLabel="Reasoning"
                trigger={
                  <Text class="text-xs text-muted-foreground">
                    {props
                      .config()
                      ?.availableEfforts?.find((m) => m.value === props.config()?.effortId)?.name ??
                      props.config()?.effortLabel ??
                      'Reasoning'}{' '}
                    ▾
                  </Text>
                }
                popupClass="rounded-lg border border-border bg-card p-1"
                itemClass="rounded-md px-3 py-2 text-xs text-foreground focus:bg-accent"
                placement="top"
                items={props
                  .config()!
                  .availableEfforts!.map((m) => ({ value: m.value, title: m.name }))}
                value={props.config()?.effortId ?? null}
                placeholder="Reasoning"
                disabled={props.busy() || props.streaming()}
                onChange={({ value }) => {
                  if (value) void props.onConfig(props.config()!.effortConfigId!, value);
                }}
              />
            ) : (props.config()?.effortLabel ?? props.fallbackConfig()?.effortLabel) ? (
              <Text class="text-xs text-muted-foreground">{props.config()?.effortLabel ?? props.fallbackConfig()?.effortLabel}</Text>
            ) : null}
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

    </View>
  );
}

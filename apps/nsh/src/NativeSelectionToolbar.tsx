import { Clipboard, effect, keymap, Overlay, signal, Text, View, type Bounds, type Point, type ViewRef } from 'nsh';
import { Button, Tooltip } from 'nsh/base';
import { BotIcon } from './BotIcon';
import { QUICK_QUOTE_ACTIONS } from '@vscode-chat/shared/protocol';

export interface SelectedFragment {
  turnId: string;
  sourceId: string;
  text: string;
  anchor: Bounds | Point | ViewRef;
  clear: () => void;
}

/** Uses the actual TextView selection rectangle, not an inline row that moves the transcript. */
export function NativeSelectionToolbar(props: {
  selection: () => SelectedFragment | null;
  onQuote: (text: string, instruction?: string) => void;
  dismiss: () => void;
}) {
  const menu = signal(false);
  const copied = signal(false);
  let copyTimer: ReturnType<typeof setTimeout> | undefined;
  effect(() => {
    props.selection();
    menu.set(false);
    copied.set(false);
    return () => {
      if (copyTimer !== undefined) clearTimeout(copyTimer);
    };
  });
  function quote(instruction?: string) {
    const text = props.selection()?.text;
    if (!text) return;
    props.onQuote(text, instruction);
    props.dismiss();
  }
  function cancel() {
    if (menu()) menu.set(false);
    else props.dismiss();
  }
  effect(() => {
    if (!props.selection() || !menu()) return;
    return keymap.bind(
      Object.fromEntries(QUICK_QUOTE_ACTIONS.map((action) => [
        action.key, () => quote(action.prompt),
      ])),
      { when: 'notEditing' }
    );
  });
  const tool = 'h-8 px-2 rounded-md items-center justify-center hover:bg-accent active:bg-accent text-xs text-foreground';
  return <>{props.selection() ? (
    <Overlay
      anchor={props.selection()!.anchor}
      placement="top"
      offset={8}
      margin={12}
      onCancel={cancel}
      onPressOutside={props.dismiss}
    >
      <View class="rounded-xl border border-border bg-popover p-1 shadow-md gap-1">
        <View class="flex-row items-center gap-0.5" testID="selection-toolbar">
          <Button testID="selection-quote" class={tool} tooltip={<Tooltip><Text class="text-xs">Quote selected text</Text></Tooltip>} accessibilityLabel="Quote selected text" onPress={() => quote()}>
            <BotIcon name="quote" tone="foreground" />
          </Button>
          <Button testID="selection-quick" class={tool + (menu() ? ' bg-accent' : '')} tooltip={<Tooltip><Text class="text-xs">Quick feedback actions</Text></Tooltip>} accessibilityLabel="Quick feedback actions" onPress={() => menu.update((v) => !v)}>
            <BotIcon name="quick" tone="foreground" />
          </Button>
          <Button testID="selection-like" class={tool} tooltip={<Tooltip><Text class="text-xs">Looks good</Text></Tooltip>} accessibilityLabel="Looks good" onPress={() => quote('Looks good.')}>
            👍
          </Button>
          <View class="h-4 w-px bg-border" />
          <Button testID="selection-copy" class={tool} tooltip={<Tooltip><Text class="text-xs">Copy selected text</Text></Tooltip>} accessibilityLabel="Copy selected text" onPress={() => {
            const value = props.selection()?.text;
            if (!value) return;
            void Clipboard.writeText(value).then((result) => {
              if (result === 'failed') return;
              copied.set(true);
              if (copyTimer !== undefined) clearTimeout(copyTimer);
              copyTimer = setTimeout(() => copied.set(false), 1200);
            }).catch(() => {});
          }}>
            <BotIcon name={copied() ? 'check' : 'copy'} tone="foreground" />
          </Button>
          <Button testID="selection-delete" class={tool + ' text-destructive'} tooltip={<Tooltip><Text class="text-xs">Request deletion</Text></Tooltip>} accessibilityLabel="Request deletion" onPress={() => quote('请删除这部分内容。')}>
            <BotIcon name="delete" tone="destructive" />
          </Button>
          <View class="h-4 w-px bg-border" />
          <Button testID="selection-dismiss" class={tool} tooltip={<Tooltip><Text class="text-xs">Dismiss</Text></Tooltip>} accessibilityLabel="Dismiss selection toolbar" onPress={props.dismiss}>
            <BotIcon name="close" />
          </Button>
        </View>
        {menu() ? (
          <View class="w-[252px] rounded-lg border-t border-border pt-1" testID="selection-quick-menu">
            <Text class="px-2 py-1 text-[10px] font-medium text-muted-foreground">QUICK FEEDBACK</Text>
            {QUICK_QUOTE_ACTIONS.map((action) => (
              <Button testID={`selection-action-${action.key}`} class="flex-row items-center gap-2 rounded-md px-2 py-1.5 hover:bg-accent active:bg-accent" onPress={() => quote(action.prompt)}>
                <View style={{ backgroundColor: action.color }} class="h-4 w-0.5 rounded-full" />
                <Text class="text-sm">{action.emoji}</Text>
                <Text class="flex-1 text-xs text-foreground">{action.label}</Text>
                <Text class="text-[11px] text-muted-foreground">{action.key}</Text>
              </Button>
            ))}
          </View>
        ) : null}
      </View>
    </Overlay>
  ) : null}</>;
}

import * as stylex from '@stylexjs/stylex';
import { createSignal, onCleanup, onMount, Show } from 'solid-js';
import { ChatTimeline } from './components/ChatTimeline';
import { Composer } from './components/Composer';
import { SessionDrawer } from './components/SessionDrawer';
import {
  chatState,
  getActiveSession,
  handleExtensionMessage,
  isTurnStreaming,
  requestCancelTurn,
  requestDeleteSession,
  requestNewSession,
  requestSwitchSession,
  sendUserPrompt,
} from './state/chatStore';
import { onExtensionMessage, postToExtension } from './vscodeApi';

const styles = stylex.create({
  shell: {
    display: 'flex',
    flexDirection: 'column',
    height: '100vh',
    width: '100%',
    boxSizing: 'border-box',
    fontFamily: 'var(--vscode-font-family, system-ui, sans-serif)',
    fontSize: 'var(--vscode-font-size, 13px)',
    color: 'var(--vscode-foreground, #e4e4e7)',
    backgroundColor: 'var(--vscode-editor-background, #18181b)',
  },
  header: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '8px 12px',
    gap: '8px',
    borderBottom: '1px solid var(--vscode-panel-border, #27272a)',
  },
  headerLeft: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    minWidth: 0,
  },
  title: {
    fontWeight: 600,
    fontSize: '12px',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  },
  badge: {
    fontSize: '10px',
    padding: '1px 6px',
    borderRadius: '999px',
    border: '1px solid var(--vscode-panel-border, #3f3f46)',
    color: 'var(--vscode-descriptionForeground, #a1a1aa)',
  },
  headerActions: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    flexShrink: 0,
  },
  iconBtn: {
    padding: '3px 8px',
    borderRadius: '4px',
    border: '1px solid var(--vscode-panel-border, #3f3f46)',
    backgroundColor: 'transparent',
    color: 'var(--vscode-foreground, #e4e4e7)',
    fontSize: '11px',
    cursor: 'pointer',
  },
});

export function App() {
  const [historyOpen, setHistoryOpen] = createSignal(false);

  onMount(() => {
    const dispose = onExtensionMessage((message) => {
      handleExtensionMessage(message);
    });
    postToExtension({ type: 'webview/ready' });
    onCleanup(dispose);
  });

  const activeTurns = () => getActiveSession()?.turns ?? [];
  const orderedSessions = () =>
    chatState.sessionOrder
      .map((id) => chatState.sessions[id])
      .filter((s): s is NonNullable<typeof s> => Boolean(s));

  return (
    <div {...stylex.props(styles.shell)}>
      <header {...stylex.props(styles.header)}>
        <div {...stylex.props(styles.headerLeft)}>
          <span {...stylex.props(styles.title)}>
            {getActiveSession()?.title ?? 'VSCode Chat'}
          </span>
          <span {...stylex.props(styles.badge)}>{chatState.connectionState}</span>
        </div>
        <div {...stylex.props(styles.headerActions)}>
          <button
            type="button"
            {...stylex.props(styles.iconBtn)}
            onClick={() => setHistoryOpen((prev) => !prev)}
          >
            History ({orderedSessions().length})
          </button>
          <button
            type="button"
            {...stylex.props(styles.iconBtn)}
            onClick={() => {
              requestNewSession();
              setHistoryOpen(false);
            }}
          >
            New
          </button>
          <Show when={chatState.placement === 'sidebar'}>
            <button
              type="button"
              {...stylex.props(styles.iconBtn)}
              onClick={() => postToExtension({ type: 'webview/openTab' })}
            >
              Open Tab
            </button>
          </Show>
        </div>
      </header>

      <Show when={historyOpen()}>
        <SessionDrawer
          sessions={orderedSessions()}
          activeSessionId={chatState.activeSessionId}
          onSelect={(sid) => {
            requestSwitchSession(sid);
            setHistoryOpen(false);
          }}
          onDelete={(sid) => requestDeleteSession(sid)}
        />
      </Show>

      <ChatTimeline turns={activeTurns()} />

      <Composer
        isStreaming={isTurnStreaming()}
        selection={chatState.editorSelection}
        workspaceFiles={chatState.workspaceFiles}
        onSend={(text, options) => sendUserPrompt(text, options)}
        onCancel={() => requestCancelTurn()}
      />
    </div>
  );
}

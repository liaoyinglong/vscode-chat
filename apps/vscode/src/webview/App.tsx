import * as stylex from '@stylexjs/stylex';
import { createEffect, createSignal, onCleanup, onSettled, Show } from 'solid-js';
import {
  ActiveStepsBar,
  ChatHostProvider,
  ChatTimeline,
  CheckIcon,
  Composer,
  CopyIcon,
  copySessionReadPrompt,
  HistoryIcon,
  OpenTabIcon,
  PlusIcon,
  SessionDrawer,
  SettingsIcon,
  type ChatHostBridge,
} from '@vscode-chat/webui/chat';
import {
  chatState,
  enqueueUserPrompt,
  getActiveSession,
  handleExtensionMessage,
  interruptAndSendPrompt,
  isTurnStreaming,
  removeQueuedPrompt,
  requestCancelTurn,
  requestClearReviewComments,
  requestDeleteSession,
  requestNewSession,
  requestRemoveReviewComment,
  requestRevealReviewComment,
  requestSetConfigOption,
  requestSwitchAgent,
  requestSwitchSession,
  requestToggleKeepalivePause,
  sendUserPrompt,
  steerQueuedPrompt,
} from './state/chatStore';
import { onExtensionMessage, postToExtension } from './vscodeApi';

const spin = stylex.keyframes({
  from: { transform: 'rotate(0deg)' },
  to: { transform: 'rotate(360deg)' },
});

const styles = stylex.create({
  shell: {
    position: 'relative',
    display: 'flex',
    flexDirection: 'column',
    height: '100vh',
    width: '100%',
    boxSizing: 'border-box',
    fontFamily: 'var(--vscode-font-family, system-ui, sans-serif)',
    fontSize: 'var(--chat-font-size, 14px)',
    color: 'var(--vscode-foreground, #e4e4e7)',
    backgroundColor: 'var(--vscode-editor-background, #18181b)',
  },
  header: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    height: '36px',
    padding: '0 10px 0 12px',
    gap: '8px',
    borderBottomWidth: '1px',
    borderBottomStyle: 'solid',
    borderBottomColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 10%, transparent)',
    flexShrink: 0,
  },
  headerLeft: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    minWidth: 0,
  },
  statusDot: {
    width: '7px',
    height: '7px',
    borderRadius: '999px',
    flexShrink: 0,
  },
  dotReady: {
    backgroundColor: 'var(--vscode-testing-iconPassed, #10b981)',
  },
  dotConnecting: {
    backgroundColor: 'var(--vscode-editorWarning-foreground, #f59e0b)',
  },
  dotDisconnected: {
    backgroundColor: 'var(--vscode-descriptionForeground, rgba(128, 128, 128, 0.45))',
  },
  dotError: {
    backgroundColor: 'var(--vscode-errorForeground, #ef4444)',
  },
  title: {
    fontWeight: 600,
    fontSize: '12px',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  },
  workspaceTag: {
    fontSize: '11px',
    padding: '1px 7px',
    borderRadius: '999px',
    backgroundColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 7%, transparent)',
    color: 'var(--vscode-descriptionForeground, #71717a)',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    maxWidth: '110px',
    flexShrink: 1,
  },
  headerActions: {
    display: 'flex',
    alignItems: 'center',
    gap: '2px',
    flexShrink: 0,
  },
  ghostBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '4px',
    height: '26px',
    padding: '0 7px',
    borderRadius: '6px',
    borderWidth: 0,
    borderStyle: 'none',
    backgroundColor: {
      default: 'transparent',
      ':hover': 'color-mix(in srgb, var(--vscode-foreground, #888) 9%, transparent)',
    },
    color: {
      default: 'var(--vscode-descriptionForeground, #71717a)',
      ':hover': 'var(--vscode-foreground, #e4e4e7)',
    },
    fontSize: '12px',
    fontWeight: 500,
    cursor: 'pointer',
    transition: 'background-color 120ms ease, color 120ms ease',
  },
  ghostIconBtn: {
    width: '26px',
    padding: 0,
  },
  ghostBtnActive: {
    backgroundColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 12%, transparent)',
    color: 'var(--vscode-foreground, #e4e4e7)',
  },
  heroStage: {
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
    justifyContent: 'center',
    alignItems: 'center',
    paddingBottom: '14vh',
    overflowY: 'auto',
  },
  heroHeader: {
    width: '100%',
    maxWidth: '740px',
    padding: '0 20px 14px 20px',
    boxSizing: 'border-box',
    display: 'flex',
    flexDirection: 'column',
    gap: '4px',
  },
  heroTitle: {
    fontSize: '20px',
    fontWeight: 600,
    letterSpacing: '-0.02em',
    color: 'var(--vscode-foreground, #e4e4e7)',
  },
  heroSubtitle: {
    fontSize: 'var(--chat-font-size, 14px)',
    color: 'var(--vscode-descriptionForeground, #71717a)',
  },
  loadingStage: {
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
    justifyContent: 'center',
    alignItems: 'center',
    gap: '10px',
    color: 'var(--vscode-descriptionForeground, #71717a)',
    fontSize: 'var(--chat-font-size, 14px)',
  },
  loadingSpinner: {
    width: '18px',
    height: '18px',
    borderRadius: '999px',
    borderWidth: '2px',
    borderStyle: 'solid',
    borderColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 18%, transparent)',
    borderTopColor: 'var(--vscode-foreground, #e4e4e7)',
    animationName: spin,
    animationDuration: '700ms',
    animationTimingFunction: 'linear',
    animationIterationCount: 'infinite',
  },
});

export function App() {
  const [historyOpen, setHistoryOpen] = createSignal(false);
  const [headerCopied, setHeaderCopied] = createSignal(false);
  let headerCopyTimer: number | undefined;
  onCleanup(() => {
    if (headerCopyTimer !== undefined) {
      window.clearTimeout(headerCopyTimer);
    }
  });
  const [pendingQuote, setPendingQuote] = createSignal<{
    seq: number;
    text: string;
    prompt?: string;
  } | null>(null);
  const [pendingDraft, setPendingDraft] = createSignal<{
    seq: number;
    text: string;
    mode?: 'replace' | 'insert';
  } | null>(null);
  const [focusRequest, setFocusRequest] = createSignal(0);
  let quoteSeq = 0;
  let draftSeq = 0;
  let focusSeq = 0;
  let focusAfterNewSession = false;
  let sessionIdBeforeNew: string | null = null;
  let historyBtnRef: HTMLButtonElement | undefined;

  const requestComposerFocus = () => {
    setFocusRequest(++focusSeq);
  };

  const startNewSession = () => {
    sessionIdBeforeNew = chatState.activeSessionId;
    focusAfterNewSession = true;
    setHistoryOpen(false);
    requestComposerFocus();
    requestNewSession();
  };

  createEffect(
    () => chatState.activeSessionId,
    (sid) => {
      if (focusAfterNewSession && sid && sid !== sessionIdBeforeNew) {
        focusAfterNewSession = false;
        requestComposerFocus();
      }
    }
  );

  const insertQuote = (text: string, prompt?: string) => {
    const trimmed = text.trim();
    if (!trimmed) {
      return;
    }
    setPendingQuote({ seq: ++quoteSeq, text: trimmed, prompt: prompt?.trim() || undefined });
  };

  const loadDraft = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed) {
      return;
    }
    setPendingDraft({ seq: ++draftSeq, text: trimmed, mode: 'replace' });
  };

  const insertSlashToken = (token: string) => {
    const trimmed = token.trim();
    if (!trimmed) {
      return;
    }
    setPendingDraft({ seq: ++draftSeq, text: trimmed, mode: 'insert' });
  };

  onSettled(() => {
    const dispose = onExtensionMessage((message) => {
      if (message.type === 'host/focusComposer') {
        requestComposerFocus();
        return;
      }
      handleExtensionMessage(message);
      if (message.type === 'host/init') {
        requestComposerFocus();
      }
    });
    postToExtension({ type: 'webview/ready' });
    requestComposerFocus();
    return dispose;
  });

  const activeTurns = () => getActiveSession()?.turns ?? [];
  const isLoadingActiveSession = () =>
    Boolean(chatState.activeSessionId && chatState.loadingSessionId === chatState.activeSessionId);
  const orderedSessions = () =>
    chatState.sessionOrder
      .map((id) => chatState.sessions[id])
      .filter((s): s is NonNullable<typeof s> => Boolean(s));

  const activeQueuedPrompts = () => {
    const sid = chatState.activeSessionId;
    if (!sid) {
      return [];
    }
    return chatState.queuedPrompts.filter((item) => item.sessionId === sid);
  };

  const renderComposer = (isHero: boolean) => (
    <Composer
      isHero={isHero}
      isStreaming={isTurnStreaming()}
      agentId={chatState.agentId}
      availableAgents={chatState.availableAgents}
      connectionState={chatState.connectionState}
      connectionError={chatState.connectionError}
      sessionConfig={chatState.sessionConfig}
      defaultModel={chatState.settings.defaultModel}
      defaultEffort={chatState.settings.defaultEffort}
      contextUsage={chatState.contextUsage}
      quota={chatState.agentId === 'agy' ? chatState.quota : null}
      keepaliveStatus={chatState.keepaliveStatus}
      reviewComments={chatState.reviewComments}
      queuedPrompts={activeQueuedPrompts()}
      pendingQuote={pendingQuote()}
      onPendingQuoteHandled={() => setPendingQuote(null)}
      pendingDraft={pendingDraft()}
      onPendingDraftHandled={() => setPendingDraft(null)}
      focusRequest={focusRequest()}
      onFocusRequestHandled={() => setFocusRequest(0)}
      workspaceFiles={chatState.workspaceFiles}
      historySessions={chatState.historySessions}
      slashItems={chatState.slashItems}
      onSend={(text, options) => sendUserPrompt(text, options)}
      onQueue={(text, options) => enqueueUserPrompt(text, options)}
      onInterruptAndSend={(text, options) => interruptAndSendPrompt(text, options)}
      onRemoveQueued={(id) => removeQueuedPrompt(id)}
      onSteerQueued={(id) => steerQueuedPrompt(id)}
      onCancel={() => requestCancelTurn()}
      onNewSession={startNewSession}
      onSwitchAgent={(agentId, ensureConfig) => requestSwitchAgent(agentId, ensureConfig)}
      onSetConfigOption={(configId, value) => requestSetConfigOption(configId, value)}
      onBootstrapConfig={() => requestNewSession()}
      onToggleKeepalivePause={() => requestToggleKeepalivePause()}
      onRemoveReviewComment={(id) => requestRemoveReviewComment(id)}
      onClearReviewComments={() => requestClearReviewComments()}
      onRevealReviewComment={(id) => requestRevealReviewComment(id)}
    />
  );

  const vscodeHost: ChatHostBridge = {
    workspaceName: () => chatState.workspaceName,
    githubRepo: () => chatState.githubRepo,
    openFile: (payload) => {
      postToExtension({
        type: 'webview/openFile',
        payload: {
          path: payload.path,
          line: payload.line ?? undefined,
          endLine: payload.endLine ?? undefined,
        },
      });
    },
    openDiff: (payload) => {
      postToExtension({
        type: 'webview/openDiff',
        payload,
      });
    },
    searchFiles: (query) => {
      postToExtension({
        type: 'webview/searchFiles',
        payload: { query },
      });
    },
    resolveDroppedFiles: (payload) => {
      postToExtension({
        type: 'webview/resolveDroppedFiles',
        payload,
      });
    },
    onDroppedFilesResolved: (handler) =>
      onExtensionMessage((message) => {
        if (message.type === 'host/droppedFilesResolved') {
          handler(message.payload);
        }
      }),
  };

  return (
    <ChatHostProvider host={vscodeHost}>
    <div
      {...stylex.attrs(styles.shell)}
      style={{ '--chat-font-size': `${chatState.settings.fontSize}px` }}
    >
      <header {...stylex.attrs(styles.header)}>
        <div {...stylex.attrs(styles.headerLeft)}>
          <span
            {...stylex.attrs(styles.title)}
            title={getActiveSession()?.title ?? 'New Thread'}
          >
            {getActiveSession()?.title ?? 'New Thread'}
          </span>
        </div>

        <div {...stylex.attrs(styles.headerActions)}>
          <Show when={chatState.activeSessionId}>
            {(sid) => (
              <button
                type="button"
                title={
                  headerCopied()
                    ? 'Copied session read prompt'
                    : 'Copy session read prompt for external agent'
                }
                aria-label="Copy session read prompt"
                {...stylex.attrs(styles.ghostBtn, styles.ghostIconBtn)}
                onClick={() => {
                  void copySessionReadPrompt(sid(), getActiveSession()?.title).then((ok) => {
                    if (!ok) return;
                    setHeaderCopied(true);
                    if (headerCopyTimer !== undefined) {
                      window.clearTimeout(headerCopyTimer);
                    }
                    headerCopyTimer = window.setTimeout(() => {
                      setHeaderCopied(false);
                    }, 1500);
                  });
                }}
              >
                <Show when={headerCopied()} fallback={<CopyIcon size={13} />}>
                  <CheckIcon size={13} />
                </Show>
              </button>
            )}
          </Show>
          <button
            ref={historyBtnRef}
            type="button"
            title="Session history"
            aria-haspopup="menu"
            aria-expanded={historyOpen() ? 'true' : 'false'}
            {...stylex.attrs(styles.ghostBtn, historyOpen() && styles.ghostBtnActive)}
            onClick={() => setHistoryOpen((prev) => !prev)}
          >
            <HistoryIcon size={13} />
            <span>{chatState.historySessions.length || orderedSessions().length}</span>
          </button>
          <button
            type="button"
            title="New thread"
            {...stylex.attrs(styles.ghostBtn)}
            onClick={startNewSession}
          >
            <PlusIcon size={13} />
            <span>New</span>
          </button>
          <button
            type="button"
            title="Settings"
            aria-label="Open VSCode Chat settings"
            {...stylex.attrs(styles.ghostBtn, styles.ghostIconBtn)}
            onClick={() => postToExtension({ type: 'webview/openSettings' })}
          >
            <SettingsIcon size={13} />
          </button>
          <button
            type="button"
            title="Open new chat tab"
            aria-label="Open new chat tab"
            {...stylex.attrs(styles.ghostBtn, styles.ghostIconBtn)}
            onClick={() => postToExtension({ type: 'webview/openTab' })}
          >
            <OpenTabIcon size={13} />
          </button>
        </div>
      </header>

      <Show when={historyOpen()}>
        <SessionDrawer
          sessions={orderedSessions()}
          historySessions={chatState.historySessions}
          currentAgentId={chatState.agentId}
          availableAgents={chatState.availableAgents}
          activeSessionId={chatState.activeSessionId}
          triggerRef={historyBtnRef}
          onClose={() => setHistoryOpen(false)}
          onSelect={(sid, aid) => {
            requestSwitchSession(sid, aid);
            setHistoryOpen(false);
          }}
          onDelete={(sid, aid) => {
            requestDeleteSession(sid, aid);
          }}
        />
      </Show>

      <Show
        when={activeTurns().length > 0}
        fallback={
          <Show
            when={isLoadingActiveSession()}
            fallback={
              <div {...stylex.attrs(styles.heroStage)}>
                <div {...stylex.attrs(styles.heroHeader)}>
                  <div {...stylex.attrs(styles.heroTitle)}>What can I help you build?</div>
                  <div {...stylex.attrs(styles.heroSubtitle)}>
                    Ask about your workspace, edit files, or inspect diffs directly in VSCode.
                  </div>
                </div>
                {renderComposer(true)}
              </div>
            }
          >
            <div {...stylex.attrs(styles.loadingStage)} role="status" aria-live="polite">
              <div {...stylex.attrs(styles.loadingSpinner)} />
              <span>Loading session history…</span>
            </div>
            {renderComposer(false)}
          </Show>
        }
      >
        <ChatTimeline
          turns={activeTurns()}
          isStreaming={isTurnStreaming()}
          workspaceRoot={chatState.workspaceRoot}
          slashItems={chatState.slashItems}
          onInsertSlash={insertSlashToken}
          toolCallsDefaultState={chatState.settings.toolCallsDefaultState}
          thoughtDefaultState={chatState.settings.thoughtDefaultState}
          onQuote={insertQuote}
          onEditPrompt={loadDraft}
          onRetryPrompt={(text) => sendUserPrompt(text)}
          onAnswerQuestion={(text) => sendUserPrompt(text)}
        />
        <ActiveStepsBar turns={activeTurns()} />
        {renderComposer(false)}
      </Show>
    </div>
    </ChatHostProvider>
  );
}

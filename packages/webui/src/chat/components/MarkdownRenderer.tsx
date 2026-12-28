import * as stylex from '@stylexjs/stylex';
import { renderMermaidSVG } from 'beautiful-mermaid';
import { marked, type Token, type Tokens } from 'marked';
import { createMemo, createSignal, For, Match, onSettled, Show, Switch } from 'solid-js';
import { Portal, type JSX } from '@solidjs/web';
import { parseFileReference, splitGitHubRefSegments } from '@vscode-chat/shared/fileLink';
import type { SlashCommandItem } from '@vscode-chat/shared/protocol';
import { matchSlashCodeToken } from '../utils/slashTrigger';
import { useChatHost } from '../hostContext';
import type { OpenFilePayload } from '../types';
import { CloseIcon } from './Icons';

const styles = stylex.create({
  root: {
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
    fontSize: 'var(--chat-font-size, 14px)',
    lineHeight: 1.55,
    wordBreak: 'break-word',
  },
  paragraph: {
    margin: 0,
  },
  heading: {
    margin: '8px 0 2px 0',
    fontWeight: 600,
    lineHeight: 1.3,
  },
  h1: { fontSize: '1.2em' },
  h2: { fontSize: '1.12em' },
  h3: { fontSize: '1.04em' },
  list: {
    margin: 0,
    paddingLeft: '20px',
    display: 'flex',
    flexDirection: 'column',
    gap: '3px',
  },
  blockquote: {
    margin: 0,
    paddingLeft: '10px',
    borderLeftWidth: '2px',
    borderLeftStyle: 'solid',
    borderLeftColor: 'var(--vscode-textBlockQuote-border, #3f3f46)',
    color: 'var(--vscode-descriptionForeground, #a1a1aa)',
  },
  hr: {
    borderWidth: 0,
    borderStyle: 'none',
    borderTopWidth: '1px',
    borderTopStyle: 'solid',
    borderTopColor: 'var(--vscode-panel-border, #27272a)',
    margin: '4px 0',
  },
  inlineCode: {
    fontFamily: 'var(--vscode-editor-font-family, monospace)',
    fontSize: '0.9em',
    padding: '1px 5px',
    borderRadius: '4px',
    backgroundColor: 'var(--vscode-textCodeBlock-background, rgba(128,128,128,0.16))',
  },
  inlineCodeBtn: {
    fontFamily: 'var(--vscode-editor-font-family, monospace)',
    fontSize: '0.88em',
    padding: '1px 5px',
    borderRadius: '4px',
    borderWidth: 0,
    borderStyle: 'none',
    cursor: 'pointer',
    color: 'var(--vscode-textLink-foreground, #60a5fa)',
    backgroundColor: 'var(--vscode-textCodeBlock-background, rgba(128,128,128,0.16))',
    textDecoration: {
      default: 'none',
      ':hover': 'underline',
    },
    transition: 'background-color 120ms ease',
  },
  codeBlock: {
    borderRadius: '6px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'var(--vscode-panel-border, #27272a)',
    backgroundColor: 'var(--vscode-textCodeBlock-background, rgba(0,0,0,0.22))',
    overflow: 'hidden',
  },
  codeHeader: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '4px 10px',
    fontSize: '11px',
    color: 'var(--vscode-descriptionForeground, #a1a1aa)',
    borderBottomWidth: '1px',
    borderBottomStyle: 'solid',
    borderBottomColor: 'var(--vscode-panel-border, #27272a)',
    backgroundColor: 'rgba(128, 128, 128, 0.08)',
  },
  headerActions: {
    display: 'flex',
    alignItems: 'center',
    gap: '4px',
  },
  copyBtn: {
    borderWidth: 0,
    borderStyle: 'none',
    backgroundColor: 'transparent',
    color: 'inherit',
    cursor: 'pointer',
    fontSize: '11px',
    padding: '1px 6px',
    borderRadius: '3px',
  },
  mermaidWrap: {
    padding: '12px',
    overflowX: 'auto',
    display: 'flex',
    justifyContent: 'center',
    cursor: 'zoom-in',
  },
  mermaidError: {
    padding: '6px 12px',
    fontSize: '11px',
    color: 'var(--vscode-errorForeground, #f87171)',
    borderBottomWidth: '1px',
    borderBottomStyle: 'solid',
    borderBottomColor: 'var(--vscode-panel-border, #27272a)',
  },
  modalBackdrop: {
    position: 'fixed',
    inset: 0,
    zIndex: 100,
    backgroundColor: 'rgba(0, 0, 0, 0.76)',
    backdropFilter: 'blur(4px)',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '16px',
    gap: '10px',
  },
  modalTopBar: {
    width: '100%',
    maxWidth: '94vw',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '12px',
    color: '#f4f4f5',
    fontSize: '12px',
  },
  modalBadge: {
    fontFamily: 'var(--vscode-editor-font-family, monospace)',
    fontSize: '11px',
    padding: '2px 8px',
    borderRadius: '999px',
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    color: '#ffffff',
    flexShrink: 0,
  },
  modalControls: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    flexShrink: 0,
  },
  modalBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    height: '26px',
    padding: '0 8px',
    borderRadius: '6px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'rgba(255, 255, 255, 0.2)',
    backgroundColor: {
      default: 'rgba(255, 255, 255, 0.08)',
      ':hover': 'rgba(255, 255, 255, 0.18)',
    },
    color: '#ffffff',
    fontSize: '12px',
    cursor: 'pointer',
  },
  modalZoomLabel: {
    minWidth: '42px',
    textAlign: 'center',
    fontSize: '12px',
    color: 'rgba(255, 255, 255, 0.85)',
    fontVariantNumeric: 'tabular-nums',
  },
  modalCloseBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '28px',
    height: '28px',
    borderRadius: '999px',
    borderWidth: 0,
    borderStyle: 'none',
    backgroundColor: {
      default: 'rgba(255, 255, 255, 0.12)',
      ':hover': 'rgba(255, 255, 255, 0.24)',
    },
    color: '#ffffff',
    cursor: 'pointer',
  },
  modalStage: {
    width: '94vw',
    maxHeight: '84vh',
    overflow: 'auto',
    borderRadius: '10px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'var(--vscode-panel-border, #3f3f46)',
    backgroundColor: 'var(--vscode-editor-background, #1e1e1e)',
    boxShadow: '0 16px 48px rgba(0, 0, 0, 0.45)',
    padding: '24px',
    display: 'flex',
    justifyContent: 'center',
    alignItems: 'flex-start',
  },
  modalSvgInner: {
    display: 'inline-block',
    flexShrink: 0,
  },
  pre: {
    margin: 0,
    padding: '10px 12px',
    overflowX: 'auto',
    fontFamily: 'var(--vscode-editor-font-family, monospace)',
    fontSize: '12px',
    lineHeight: 1.5,
  },
  link: {
    color: 'var(--vscode-textLink-foreground, #60a5fa)',
    textDecoration: 'underline',
  },
  githubRefPill: {
    display: 'inline-flex',
    alignItems: 'center',
    fontFamily: 'var(--vscode-editor-font-family, monospace)',
    fontSize: '0.88em',
    fontVariantNumeric: 'tabular-nums',
    lineHeight: 1.35,
    padding: '0 5px',
    borderRadius: '4px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'var(--vscode-panel-border, rgba(128,128,128,0.3))',
    backgroundColor: 'var(--vscode-textCodeBlock-background, rgba(128,128,128,0.12))',
    color: 'var(--vscode-foreground, inherit)',
    whiteSpace: 'nowrap',
    verticalAlign: 'baseline',
  },
  githubRefLink: {
    color: 'var(--vscode-textLink-foreground, #60a5fa)',
    textDecoration: {
      default: 'none',
      ':hover': 'underline',
    },
    cursor: 'pointer',
    transition: 'background-color 120ms ease',
    backgroundColor: {
      default: 'var(--vscode-textCodeBlock-background, rgba(128,128,128,0.12))',
      ':hover': 'rgba(128,128,128,0.2)',
    },
  },
  tableWrap: {
    overflowX: 'auto',
  },
  table: {
    borderCollapse: 'collapse',
    width: '100%',
    fontSize: '12px',
  },
  th: {
    textAlign: 'left',
    padding: '5px 8px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'var(--vscode-panel-border, #27272a)',
    backgroundColor: 'rgba(128, 128, 128, 0.1)',
    fontWeight: 600,
    wordBreak: 'normal',
    whiteSpace: 'nowrap',
    verticalAlign: 'bottom',
  },
  td: {
    padding: '5px 8px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'var(--vscode-panel-border, #27272a)',
    wordBreak: 'normal',
    verticalAlign: 'top',
  },
  tdCompact: {
    whiteSpace: 'nowrap',
    fontVariantNumeric: 'tabular-nums',
  },
});

const MERMAID_THEME_OPTIONS = {
  bg: 'var(--vscode-editor-background, #1e1e1e)',
  fg: 'var(--vscode-editor-foreground, #d4d4d4)',
  line: 'var(--vscode-descriptionForeground, #a1a1aa)',
  accent: 'var(--vscode-textLink-foreground, #60a5fa)',
  muted: 'var(--vscode-descriptionForeground, #a1a1aa)',
  surface: 'var(--vscode-editorWidget-background, #252526)',
  border: 'var(--vscode-panel-border, #3f3f46)',
  transparent: true,
} as const;

function MermaidPreviewModal(props: {
  svg: string;
  copied: boolean;
  onCopy: () => void;
  onClose: () => void;
}) {
  const [zoom, setZoom] = createSignal(1.25);

  const zoomIn = () => setZoom((z) => Math.min(3, Math.round((z + 0.25) * 100) / 100));
  const zoomOut = () => setZoom((z) => Math.max(0.5, Math.round((z - 0.25) * 100) / 100));
  const zoomReset = () => setZoom(1);

  onSettled(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        props.onClose();
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        zoomIn();
      } else if (e.key === '-') {
        e.preventDefault();
        zoomOut();
      } else if (e.key === '0') {
        e.preventDefault();
        zoomReset();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  });

  return (
    <Portal>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Mermaid diagram fullscreen preview"
        {...stylex.attrs(styles.modalBackdrop)}
        onClick={() => props.onClose()}
      >
        <div {...stylex.attrs(styles.modalTopBar)} onClick={(e) => e.stopPropagation()}>
          <span {...stylex.attrs(styles.modalBadge)}>mermaid</span>
          <div {...stylex.attrs(styles.modalControls)}>
            <button type="button" {...stylex.attrs(styles.modalBtn)} onClick={zoomOut} title="Zoom out (-)">
              -
            </button>
            <span {...stylex.attrs(styles.modalZoomLabel)}>{`${Math.round(zoom() * 100)}%`}</span>
            <button type="button" {...stylex.attrs(styles.modalBtn)} onClick={zoomIn} title="Zoom in (+)">
              +
            </button>
            <button type="button" {...stylex.attrs(styles.modalBtn)} onClick={zoomReset} title="Reset (0)">
              Reset
            </button>
            <button type="button" {...stylex.attrs(styles.modalBtn)} onClick={props.onCopy}>
              {props.copied ? 'Copied' : 'Copy'}
            </button>
            <button
              type="button"
              aria-label="Close preview"
              title="Close (Esc)"
              {...stylex.attrs(styles.modalCloseBtn)}
              onClick={() => props.onClose()}
            >
              <CloseIcon size={13} />
            </button>
          </div>
        </div>
        <div {...stylex.attrs(styles.modalStage)} onClick={(e) => e.stopPropagation()}>
          <div
            {...stylex.attrs(styles.modalSvgInner)}
            style={{ zoom: String(zoom()) }}
            innerHTML={props.svg}
          />
        </div>
      </div>
    </Portal>
  );
}

function MermaidBlock(props: { text: string }) {
  const [copied, setCopied] = createSignal(false);
  const [showSource, setShowSource] = createSignal(false);
  const [fullscreen, setFullscreen] = createSignal(false);

  const rendered = createMemo((): { svg: string; error: null } | { svg: null; error: string } => {
    try {
      const svg = renderMermaidSVG(props.text, MERMAID_THEME_OPTIONS);
      return { svg, error: null };
    } catch (err) {
      return {
        svg: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  });

  const handleCopy = () => {
    void navigator.clipboard?.writeText(props.text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };

  return (
    <div {...stylex.attrs(styles.codeBlock)}>
      <div {...stylex.attrs(styles.codeHeader)}>
        <span>mermaid</span>
        <div {...stylex.attrs(styles.headerActions)}>
          <Show when={rendered().svg !== null}>
            <button
              type="button"
              {...stylex.attrs(styles.copyBtn)}
              onClick={() => setFullscreen(true)}
            >
              Fullscreen
            </button>
            <button
              type="button"
              {...stylex.attrs(styles.copyBtn)}
              onClick={() => setShowSource((v) => !v)}
            >
              {showSource() ? 'Diagram' : 'Source'}
            </button>
          </Show>
          <button type="button" {...stylex.attrs(styles.copyBtn)} onClick={handleCopy}>
            {copied() ? 'Copied' : 'Copy'}
          </button>
        </div>
      </div>
      <Show
        when={!showSource() && rendered().svg !== null}
        fallback={
          <>
            <Show when={rendered().error !== null}>
              <div {...stylex.attrs(styles.mermaidError)}>
                {`Mermaid render fallback: ${rendered().error}`}
              </div>
            </Show>
            <pre {...stylex.attrs(styles.pre)}>
              <code>{props.text}</code>
            </pre>
          </>
        }
      >
        <div
          {...stylex.attrs(styles.mermaidWrap)}
          title="Click to open fullscreen"
          onClick={() => setFullscreen(true)}
          innerHTML={rendered().svg ?? ''}
        />
      </Show>
      <Show when={fullscreen() && rendered().svg !== null}>
        <MermaidPreviewModal
          svg={rendered().svg ?? ''}
          copied={copied()}
          onCopy={handleCopy}
          onClose={() => setFullscreen(false)}
        />
      </Show>
    </div>
  );
}

function CodeBlock(props: { lang?: string; text: string }) {
  const [copied, setCopied] = createSignal(false);

  const handleCopy = () => {
    void navigator.clipboard?.writeText(props.text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };

  return (
    <div {...stylex.attrs(styles.codeBlock)}>
      <div {...stylex.attrs(styles.codeHeader)}>
        <span>{props.lang || 'text'}</span>
        <button type="button" {...stylex.attrs(styles.copyBtn)} onClick={handleCopy}>
          {copied() ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre {...stylex.attrs(styles.pre)}>
        <code>{props.text}</code>
      </pre>
    </div>
  );
}

interface InlineRenderContext {
  githubRepo?: string | null;
  slashItems?: SlashCommandItem[];
  onInsertSlash?: (insertText: string) => void;
  onOpenFile?: (payload: OpenFilePayload) => void;
}

const COMPACT_TABLE_CELL_RE =
  /^(?:#\d{1,7}|open|closed|merged|draft|pending|passed|failed|done|todo|\d+(?:\.\d+)?%|\d{4}-\d{2}-\d{2})$/i;

function isCompactTableCell(cell: Tokens.TableCell): boolean {
  return COMPACT_TABLE_CELL_RE.test(cell.text.trim());
}

function renderTextWithGitHubRefs(text: string, githubRepo?: string | null): JSX.Element {
  const segments = splitGitHubRefSegments(text);
  if (segments.length === 1 && segments[0].type === 'text') {
    return text;
  }
  return (
    <For each={segments}>
      {(seg) => {
        if (seg.type === 'text') {
          return <>{seg.value}</>;
        }
        if (githubRepo) {
          return (
            <a
              href={`https://github.com/${githubRepo}/issues/${seg.number}`}
              target="_blank"
              rel="noreferrer"
              title={`Open ${githubRepo}${seg.raw} on GitHub`}
              {...stylex.attrs(styles.githubRefPill, styles.githubRefLink)}
            >
              {seg.raw}
            </a>
          );
        }
        return (
          <span
            {...stylex.attrs(styles.githubRefPill)}
            title={`GitHub issue / PR ${seg.raw}`}
          >
            {seg.raw}
          </span>
        );
      }}
    </For>
  );
}

function renderInlineTokens(
  tokens: Token[] | undefined,
  ctx?: InlineRenderContext
): JSX.Element {
  if (!tokens || tokens.length === 0) {
    return null;
  }
  return (
    <For each={tokens}>
      {(token) => (
        <Switch fallback={<>{'raw' in token ? token.raw : ''}</>}>
          <Match when={token.type === 'html' && isHtmlCommentToken(token)}>
            {null}
          </Match>
          <Match when={token.type === 'text'}>
            {'tokens' in token && token.tokens
              ? renderInlineTokens(token.tokens, ctx)
              : renderTextWithGitHubRefs((token as Tokens.Text).text, ctx?.githubRepo)}
          </Match>
          <Match when={token.type === 'strong'}>
            <strong>{renderInlineTokens((token as Tokens.Strong).tokens, ctx)}</strong>
          </Match>
          <Match when={token.type === 'em'}>
            <em>{renderInlineTokens((token as Tokens.Em).tokens, ctx)}</em>
          </Match>
          <Match when={token.type === 'del'}>
            <del>{renderInlineTokens((token as Tokens.Del).tokens, ctx)}</del>
          </Match>
          <Match when={token.type === 'codespan'}>
            {(() => {
              const codeText = (token as Tokens.Codespan).text;
              const slashMatch =
                ctx?.onInsertSlash && ctx?.slashItems
                  ? matchSlashCodeToken(codeText, ctx.slashItems)
                  : null;
              if (slashMatch) {
                return (
                  <button
                    type="button"
                    {...stylex.attrs(styles.inlineCodeBtn)}
                    title={`Insert ${slashMatch.insertText} into composer`}
                    onClick={() => ctx?.onInsertSlash?.(slashMatch.insertText)}
                  >
                    {codeText}
                  </button>
                );
              }
              const target = parseFileReference(codeText);
              if (target) {
                return (
                  <button
                    type="button"
                    {...stylex.attrs(styles.inlineCodeBtn)}
                    onClick={() =>
                      ctx?.onOpenFile?.({
                        path: target.path,
                        line: target.line,
                        endLine: target.endLine,
                      })
                    }
                  >
                    {codeText}
                  </button>
                );
              }
              return <code {...stylex.attrs(styles.inlineCode)}>{codeText}</code>;
            })()}
          </Match>
          <Match when={token.type === 'br'}>
            <br />
          </Match>
          <Match when={token.type === 'escape'}>
            {(token as Tokens.Escape).text}
          </Match>
          <Match when={token.type === 'link'}>
            {(() => {
              const linkToken = token as Tokens.Link;
              const trimmedHref = linkToken.href.trim();
              const localTarget = parseFileReference(trimmedHref);
              const isFileScheme = /^file:\/\//i.test(trimmedHref);
              if (localTarget || isFileScheme) {
                return (
                  <a
                    href="#"
                    {...stylex.attrs(styles.link)}
                    onClick={(e) => {
                      e.preventDefault();
                      ctx?.onOpenFile?.({
                        path: localTarget?.path ?? trimmedHref,
                        line: localTarget?.line,
                        endLine: localTarget?.endLine,
                      });
                    }}
                  >
                    {renderInlineTokens(linkToken.tokens, ctx)}
                  </a>
                );
              }
              return (
                <a
                  href={linkToken.href}
                  target="_blank"
                  rel="noreferrer"
                  {...stylex.attrs(styles.link)}
                >
                  {renderInlineTokens(linkToken.tokens, ctx)}
                </a>
              );
            })()}
          </Match>
        </Switch>
      )}
    </For>
  );
}

const HTML_COMMENT_ONLY_RE = /^(?:\s*<!--[\s\S]*?-->\s*)+$/;

function isHtmlCommentToken(token: Token): boolean {
  return token.type === 'html' && HTML_COMMENT_ONLY_RE.test(token.raw);
}

function renderBlockToken(token: Token, ctx?: InlineRenderContext): JSX.Element {
  switch (token.type) {
    case 'space':
      return null;
    case 'html':
      return isHtmlCommentToken(token)
        ? null
        : <p {...stylex.attrs(styles.paragraph)}>{token.raw}</p>;
    case 'heading': {
      const h = token as Tokens.Heading;
      const sizeStyle =
        h.depth === 1 ? styles.h1 : h.depth === 2 ? styles.h2 : styles.h3;
      return (
        <div {...stylex.attrs(styles.heading, sizeStyle)}>
          {renderInlineTokens(h.tokens, ctx)}
        </div>
      );
    }
    case 'paragraph':
      return (
        <p {...stylex.attrs(styles.paragraph)}>
          {renderInlineTokens((token as Tokens.Paragraph).tokens, ctx)}
        </p>
      );
    case 'text':
      return (
        <p {...stylex.attrs(styles.paragraph)}>
          {'tokens' in token && token.tokens
            ? renderInlineTokens(token.tokens, ctx)
            : (token as Tokens.Text).text}
        </p>
      );
    case 'code': {
      const code = token as Tokens.Code;
      if (code.lang?.trim().toLowerCase() === 'mermaid') {
        return <MermaidBlock text={code.text} />;
      }
      return <CodeBlock lang={code.lang} text={code.text} />;
    }
    case 'blockquote': {
      const bq = token as Tokens.Blockquote;
      return (
        <blockquote {...stylex.attrs(styles.blockquote)}>
          <For each={bq.tokens}>{(child) => renderBlockToken(child, ctx)}</For>
        </blockquote>
      );
    }
    case 'list': {
      const list = token as Tokens.List;
      const items = (
        <For each={list.items}>
          {(item) => (
            <li>
              <For each={item.tokens}>{(child) => renderBlockToken(child, ctx)}</For>
            </li>
          )}
        </For>
      );
      return list.ordered ? (
        <ol {...stylex.attrs(styles.list)}>{items}</ol>
      ) : (
        <ul {...stylex.attrs(styles.list)}>{items}</ul>
      );
    }
    case 'hr':
      return <hr {...stylex.attrs(styles.hr)} />;
    case 'table': {
      const table = token as Tokens.Table;
      return (
        <div {...stylex.attrs(styles.tableWrap)}>
          <table {...stylex.attrs(styles.table)}>
            <thead>
              <tr>
                <For each={table.header}>
                  {(cell) => (
                    <th {...stylex.attrs(styles.th)}>
                      {renderInlineTokens(cell.tokens, ctx)}
                    </th>
                  )}
                </For>
              </tr>
            </thead>
            <tbody>
              <For each={table.rows}>
                {(row) => (
                  <tr>
                    <For each={row}>
                      {(cell) => (
                        <td
                          {...stylex.attrs(
                            styles.td,
                            isCompactTableCell(cell) && styles.tdCompact
                          )}
                        >
                          {renderInlineTokens(cell.tokens, ctx)}
                        </td>
                      )}
                    </For>
                  </tr>
                )}
              </For>
            </tbody>
          </table>
        </div>
      );
    }
    default:
      return <p {...stylex.attrs(styles.paragraph)}>{token.raw}</p>;
  }
}

export function MarkdownRenderer(props: {
  text: string;
  slashItems?: SlashCommandItem[];
  onInsertSlash?: (insertText: string) => void;
}) {
  const host = useChatHost();
  const tokens = createMemo(() =>
    marked.lexer(props.text, { gfm: true, breaks: true })
  );

  return (
    <div {...stylex.attrs(styles.root)}>
      <For each={tokens()}>
        {(token) =>
          renderBlockToken(token, {
            githubRepo: host.githubRepo?.() ?? null,
            slashItems: props.slashItems,
            onInsertSlash: props.onInsertSlash,
            onOpenFile: host.openFile,
          })
        }
      </For>
    </div>
  );
}

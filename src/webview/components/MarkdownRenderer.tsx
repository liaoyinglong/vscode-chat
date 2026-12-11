import * as stylex from '@stylexjs/stylex';
import { marked, type Token, type Tokens } from 'marked';
import { createMemo, createSignal, For, Match, Switch, type JSX } from 'solid-js';
import { postToExtension } from '../vscodeApi';

function parseFileLinkTarget(raw: string): { path: string; line?: number } | null {
  const trimmed = raw.trim();
  if (!trimmed || /^https?:\/\//i.test(trimmed) || /^mailto:/i.test(trimmed)) {
    return null;
  }
  const normalized = trimmed.startsWith('file://')
    ? decodeURIComponent(trimmed.slice('file://'.length))
    : trimmed;
  const match = /^(.+?)(?::(\d+)(?::\d+)?|#L(\d+))?$/.exec(normalized);
  if (!match) {
    return null;
  }
  const filePath = match[1];
  if (!filePath || /\s/.test(filePath)) {
    return null;
  }
  const looksLikeFile =
    filePath.includes('/') ||
    /\.(ts|tsx|js|jsx|mjs|cjs|json|md|css|scss|html|py|go|rs|java|yaml|yml|toml)$/i.test(
      filePath
    );
  if (!looksLikeFile) {
    return null;
  }
  const lineStr = match[2] ?? match[3];
  const line = lineStr ? Number.parseInt(lineStr, 10) : undefined;
  return { path: filePath, line: Number.isFinite(line) ? line : undefined };
}

const styles = stylex.create({
  root: {
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
    fontSize: 'var(--vscode-font-size, 13px)',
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
  h1: { fontSize: '1.28em' },
  h2: { fontSize: '1.16em' },
  h3: { fontSize: '1.06em' },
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
    fontSize: '0.9em',
    padding: '1px 5px',
    borderRadius: '4px',
    borderWidth: 0,
    borderStyle: 'none',
    cursor: 'pointer',
    color: 'var(--vscode-textLink-foreground, #60a5fa)',
    backgroundColor: 'var(--vscode-textCodeBlock-background, rgba(128,128,128,0.16))',
    textDecoration: 'underline',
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
  },
  td: {
    padding: '5px 8px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'var(--vscode-panel-border, #27272a)',
  },
});

function CodeBlock(props: { lang?: string; text: string }) {
  const [copied, setCopied] = createSignal(false);

  const handleCopy = () => {
    void navigator.clipboard?.writeText(props.text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };

  return (
    <div {...stylex.props(styles.codeBlock)}>
      <div {...stylex.props(styles.codeHeader)}>
        <span>{props.lang || 'text'}</span>
        <button type="button" {...stylex.props(styles.copyBtn)} onClick={handleCopy}>
          {copied() ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre {...stylex.props(styles.pre)}>
        <code>{props.text}</code>
      </pre>
    </div>
  );
}

function renderInlineTokens(tokens: Token[] | undefined): JSX.Element {
  if (!tokens || tokens.length === 0) {
    return null;
  }
  return (
    <For each={tokens}>
      {(token) => (
        <Switch fallback={<>{'raw' in token ? token.raw : ''}</>}>
          <Match when={token.type === 'text'}>
            {'tokens' in token && token.tokens
              ? renderInlineTokens(token.tokens)
              : (token as Tokens.Text).text}
          </Match>
          <Match when={token.type === 'strong'}>
            <strong>{renderInlineTokens((token as Tokens.Strong).tokens)}</strong>
          </Match>
          <Match when={token.type === 'em'}>
            <em>{renderInlineTokens((token as Tokens.Em).tokens)}</em>
          </Match>
          <Match when={token.type === 'del'}>
            <del>{renderInlineTokens((token as Tokens.Del).tokens)}</del>
          </Match>
          <Match when={token.type === 'codespan'}>
            {(() => {
              const codeText = (token as Tokens.Codespan).text;
              const target = parseFileLinkTarget(codeText);
              if (target) {
                return (
                  <button
                    type="button"
                    {...stylex.props(styles.inlineCodeBtn)}
                    onClick={() =>
                      postToExtension({
                        type: 'webview/openFile',
                        payload: { path: target.path, line: target.line },
                      })
                    }
                  >
                    {codeText}
                  </button>
                );
              }
              return <code {...stylex.props(styles.inlineCode)}>{codeText}</code>;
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
              const localTarget = parseFileLinkTarget(linkToken.href);
              if (localTarget) {
                return (
                  <a
                    href="#"
                    {...stylex.props(styles.link)}
                    onClick={(e) => {
                      e.preventDefault();
                      postToExtension({
                        type: 'webview/openFile',
                        payload: { path: localTarget.path, line: localTarget.line },
                      });
                    }}
                  >
                    {renderInlineTokens(linkToken.tokens)}
                  </a>
                );
              }
              return (
                <a
                  href={linkToken.href}
                  target="_blank"
                  rel="noreferrer"
                  {...stylex.props(styles.link)}
                >
                  {renderInlineTokens(linkToken.tokens)}
                </a>
              );
            })()}
          </Match>
        </Switch>
      )}
    </For>
  );
}

function renderBlockToken(token: Token): JSX.Element {
  switch (token.type) {
    case 'space':
      return null;
    case 'heading': {
      const h = token as Tokens.Heading;
      const sizeStyle =
        h.depth === 1 ? styles.h1 : h.depth === 2 ? styles.h2 : styles.h3;
      return (
        <div {...stylex.props(styles.heading, sizeStyle)}>
          {renderInlineTokens(h.tokens)}
        </div>
      );
    }
    case 'paragraph':
      return (
        <p {...stylex.props(styles.paragraph)}>
          {renderInlineTokens((token as Tokens.Paragraph).tokens)}
        </p>
      );
    case 'text':
      return (
        <p {...stylex.props(styles.paragraph)}>
          {'tokens' in token && token.tokens
            ? renderInlineTokens(token.tokens)
            : (token as Tokens.Text).text}
        </p>
      );
    case 'code': {
      const code = token as Tokens.Code;
      return <CodeBlock lang={code.lang} text={code.text} />;
    }
    case 'blockquote': {
      const bq = token as Tokens.Blockquote;
      return (
        <blockquote {...stylex.props(styles.blockquote)}>
          <For each={bq.tokens}>{(child) => renderBlockToken(child)}</For>
        </blockquote>
      );
    }
    case 'list': {
      const list = token as Tokens.List;
      const items = (
        <For each={list.items}>
          {(item) => (
            <li>
              <For each={item.tokens}>{(child) => renderBlockToken(child)}</For>
            </li>
          )}
        </For>
      );
      return list.ordered ? (
        <ol {...stylex.props(styles.list)}>{items}</ol>
      ) : (
        <ul {...stylex.props(styles.list)}>{items}</ul>
      );
    }
    case 'hr':
      return <hr {...stylex.props(styles.hr)} />;
    case 'table': {
      const table = token as Tokens.Table;
      return (
        <div {...stylex.props(styles.tableWrap)}>
          <table {...stylex.props(styles.table)}>
            <thead>
              <tr>
                <For each={table.header}>
                  {(cell) => (
                    <th {...stylex.props(styles.th)}>
                      {renderInlineTokens(cell.tokens)}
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
                        <td {...stylex.props(styles.td)}>
                          {renderInlineTokens(cell.tokens)}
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
      return <p {...stylex.props(styles.paragraph)}>{token.raw}</p>;
  }
}

export function MarkdownRenderer(props: { text: string }) {
  const tokens = createMemo(() =>
    marked.lexer(props.text, { gfm: true, breaks: true })
  );

  return (
    <div {...stylex.props(styles.root)}>
      <For each={tokens()}>{(token) => renderBlockToken(token)}</For>
    </div>
  );
}

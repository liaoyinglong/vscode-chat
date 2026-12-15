import * as stylex from '@stylexjs/stylex';
import { For, Match, Show, Switch, createMemo, createSignal } from 'solid-js';

type Block =
  | { type: 'code'; lang: string; content: string }
  | { type: 'heading'; level: 1 | 2 | 3; text: string }
  | { type: 'quote'; text: string }
  | { type: 'list'; items: string[]; ordered: boolean }
  | { type: 'hr' }
  | { type: 'paragraph'; text: string };

type InlineNode =
  | { type: 'text'; value: string }
  | { type: 'code'; value: string }
  | { type: 'bold'; value: string }
  | { type: 'italic'; value: string }
  | { type: 'link'; label: string; href: string };

const styles = stylex.create({
  root: {
    display: 'flex',
    flexDirection: 'column',
    gap: 10,
    fontSize: 14,
    lineHeight: 1.6,
    color: 'var(--text)',
    wordBreak: 'break-word',
  },
  p: {
    margin: 0,
  },
  h1: {
    fontSize: 18,
    fontWeight: 650,
    letterSpacing: '-0.02em',
    lineHeight: 1.3,
    marginTop: 6,
  },
  h2: {
    fontSize: 16,
    fontWeight: 600,
    letterSpacing: '-0.015em',
    lineHeight: 1.35,
    marginTop: 4,
  },
  h3: {
    fontSize: 14,
    fontWeight: 600,
    lineHeight: 1.4,
    marginTop: 2,
  },
  list: {
    margin: 0,
    paddingLeft: 20,
    display: 'flex',
    flexDirection: 'column',
    gap: 4,
  },
  quote: {
    margin: 0,
    paddingLeft: 12,
    borderLeftWidth: 2,
    borderLeftStyle: 'solid',
    borderLeftColor: 'var(--line-strong)',
    color: 'var(--muted)',
  },
  hr: {
    borderWidth: 0,
    borderTopWidth: 1,
    borderTopStyle: 'solid',
    borderTopColor: 'var(--line)',
    marginBlock: 4,
  },
  inlineCode: {
    fontFamily: 'var(--font-mono)',
    fontSize: '0.86em',
    padding: '2px 5px',
    borderRadius: 5,
    backgroundColor: 'var(--active)',
    color: 'var(--text)',
  },
  link: {
    color: 'var(--accent)',
    textDecoration: 'none',
    borderBottomWidth: 1,
    borderBottomStyle: 'solid',
    borderBottomColor: 'color-mix(in srgb, var(--accent) 40%, transparent)',
  },
  codeBlock: {
    borderRadius: 10,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--line)',
    backgroundColor: 'var(--bg)',
    overflow: 'hidden',
  },
  codeHead: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '6px 10px',
    fontSize: 11,
    color: 'var(--muted)',
    borderBottomWidth: 1,
    borderBottomStyle: 'solid',
    borderBottomColor: 'var(--line)',
    backgroundColor: 'color-mix(in srgb, var(--active) 45%, transparent)',
    fontFamily: 'var(--font-mono)',
  },
  copyBtn: {
    height: 22,
    paddingInline: 8,
    borderRadius: 5,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'transparent',
    backgroundColor: 'transparent',
    color: 'var(--muted)',
    fontSize: 11,
    fontFamily: 'var(--font-sans)',
    fontWeight: 500,
    cursor: 'pointer',
    transition: 'transform 140ms var(--ease-out), background-color 140ms ease, color 140ms ease',
    ':active': {
      transform: 'scale(0.96)',
      backgroundColor: 'var(--active)',
    },
  },
  pre: {
    margin: 0,
    padding: '12px 14px',
    overflowX: 'auto',
    fontFamily: 'var(--font-mono)',
    fontSize: 12,
    lineHeight: 1.55,
    color: 'var(--text)',
    tabSize: 2,
  },
});

function parseBlocks(raw: string): Block[] {
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  const blocks: Block[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block
    const fence = /^```([^\s`]*)\s*$/.exec(line);
    if (fence) {
      const lang = fence[1] || 'text';
      const buf: string[] = [];
      i += 1;
      while (i < lines.length && !/^```\s*$/.test(lines[i])) {
        buf.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push({ type: 'code', lang, content: buf.join('\n') });
      continue;
    }

    if (!line.trim()) {
      i += 1;
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})\s*$/.test(line.trim())) {
      blocks.push({ type: 'hr' });
      i += 1;
      continue;
    }

    // Heading
    const heading = /^(#{1,3})\s+(.*)$/.exec(line);
    if (heading) {
      blocks.push({
        type: 'heading',
        level: heading[1].length as 1 | 2 | 3,
        text: heading[2].trim(),
      });
      i += 1;
      continue;
    }

    // Blockquote
    if (/^>\s?/.test(line)) {
      const buf: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        buf.push(lines[i].replace(/^>\s?/, ''));
        i += 1;
      }
      blocks.push({ type: 'quote', text: buf.join('\n') });
      continue;
    }

    // Unordered list
    if (/^[-*+]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*+]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^[-*+]\s+/, ''));
        i += 1;
      }
      blocks.push({ type: 'list', ordered: false, items });
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\d+\.\s+/, ''));
        i += 1;
      }
      blocks.push({ type: 'list', ordered: true, items });
      continue;
    }

    // Paragraph
    const buf: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^```/.test(lines[i]) &&
      !/^(#{1,3})\s+/.test(lines[i]) &&
      !/^>\s?/.test(lines[i]) &&
      !/^[-*+]\s+/.test(lines[i]) &&
      !/^\d+\.\s+/.test(lines[i]) &&
      !/^(-{3,}|\*{3,}|_{3,})\s*$/.test(lines[i].trim())
    ) {
      buf.push(lines[i]);
      i += 1;
    }
    blocks.push({ type: 'paragraph', text: buf.join('\n') });
  }

  return blocks;
}

function parseInline(text: string): InlineNode[] {
  const nodes: InlineNode[] = [];
  const pattern = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*\n]+\*|\[[^\]]+\]\([^)]+\))/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIdx) {
      nodes.push({ type: 'text', value: text.slice(lastIdx, match.index) });
    }
    const token = match[0];
    if (token.startsWith('`')) {
      nodes.push({ type: 'code', value: token.slice(1, -1) });
    } else if (token.startsWith('**')) {
      nodes.push({ type: 'bold', value: token.slice(2, -2) });
    } else if (token.startsWith('*')) {
      nodes.push({ type: 'italic', value: token.slice(1, -1) });
    } else {
      const linkMatch = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
      if (linkMatch) {
        if (/^https?:\/\//i.test(linkMatch[2])) {
          nodes.push({ type: 'link', label: linkMatch[1], href: linkMatch[2] });
        } else {
          // Local file:// or relative markdown links: show label cleanly without raw URL clutter
          nodes.push({ type: 'code', value: linkMatch[1] });
        }
      } else {
        nodes.push({ type: 'text', value: token });
      }
    }
    lastIdx = match.index + token.length;
  }
  if (lastIdx < text.length) {
    nodes.push({ type: 'text', value: text.slice(lastIdx) });
  }
  return nodes;
}

function InlineText(props: { text: string }) {
  const nodes = createMemo(() => parseInline(props.text));
  return (
    <For each={nodes()}>
      {(node) => (
        <Switch>
          <Match when={node.type === 'code'}>
            <code {...stylex.props(styles.inlineCode)}>
              {(node as { type: 'code'; value: string }).value}
            </code>
          </Match>
          <Match when={node.type === 'bold'}>
            <strong>{(node as { type: 'bold'; value: string }).value}</strong>
          </Match>
          <Match when={node.type === 'italic'}>
            <em>{(node as { type: 'italic'; value: string }).value}</em>
          </Match>
          <Match when={node.type === 'link'}>
            <a
              {...stylex.props(styles.link)}
              href={(node as { type: 'link'; label: string; href: string }).href}
              target="_blank"
              rel="noreferrer"
            >
              {(node as { type: 'link'; label: string; href: string }).label}
            </a>
          </Match>
          <Match when={node.type === 'text'}>
            {(node as { type: 'text'; value: string }).value}
          </Match>
        </Switch>
      )}
    </For>
  );
}

function CodeBlock(props: { lang: string; content: string }) {
  const [copied, setCopied] = createSignal(false);
  const copy = () => {
    void navigator.clipboard?.writeText(props.content).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    });
  };
  return (
    <div {...stylex.props(styles.codeBlock)}>
      <div {...stylex.props(styles.codeHead)}>
        <span>{props.lang}</span>
        <button {...stylex.props(styles.copyBtn)} type="button" onClick={copy}>
          {copied() ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre {...stylex.props(styles.pre)}>
        <code>{props.content}</code>
      </pre>
    </div>
  );
}

export function ChatMarkdown(props: { text: string }) {
  const blocks = createMemo(() => parseBlocks(props.text));
  return (
    <div {...stylex.props(styles.root)}>
      <For each={blocks()}>
        {(block) => (
          <Switch>
            <Match when={block.type === 'code'}>
              <CodeBlock
                lang={(block as { type: 'code'; lang: string; content: string }).lang}
                content={(block as { type: 'code'; lang: string; content: string }).content}
              />
            </Match>
            <Match when={block.type === 'heading'}>
              <Show
                when={(block as { type: 'heading'; level: number; text: string }).level === 1}
                fallback={
                  <Show
                    when={(block as { type: 'heading'; level: number; text: string }).level === 2}
                    fallback={
                      <h3 {...stylex.props(styles.h3)}>
                        <InlineText text={(block as { type: 'heading'; text: string }).text} />
                      </h3>
                    }
                  >
                    <h2 {...stylex.props(styles.h2)}>
                      <InlineText text={(block as { type: 'heading'; text: string }).text} />
                    </h2>
                  </Show>
                }
              >
                <h1 {...stylex.props(styles.h1)}>
                  <InlineText text={(block as { type: 'heading'; text: string }).text} />
                </h1>
              </Show>
            </Match>
            <Match when={block.type === 'quote'}>
              <blockquote {...stylex.props(styles.quote)}>
                <InlineText text={(block as { type: 'quote'; text: string }).text} />
              </blockquote>
            </Match>
            <Match when={block.type === 'list'}>
              <Show
                when={(block as { type: 'list'; ordered: boolean; items: string[] }).ordered}
                fallback={
                  <ul {...stylex.props(styles.list)}>
                    <For each={(block as { type: 'list'; items: string[] }).items}>
                      {(item) => (
                        <li>
                          <InlineText text={item} />
                        </li>
                      )}
                    </For>
                  </ul>
                }
              >
                <ol {...stylex.props(styles.list)}>
                  <For each={(block as { type: 'list'; items: string[] }).items}>
                    {(item) => (
                      <li>
                        <InlineText text={item} />
                      </li>
                    )}
                  </For>
                </ol>
              </Show>
            </Match>
            <Match when={block.type === 'hr'}>
              <hr {...stylex.props(styles.hr)} />
            </Match>
            <Match when={block.type === 'paragraph'}>
              <p {...stylex.props(styles.p)}>
                <InlineText text={(block as { type: 'paragraph'; text: string }).text} />
              </p>
            </Match>
          </Switch>
        )}
      </For>
    </div>
  );
}

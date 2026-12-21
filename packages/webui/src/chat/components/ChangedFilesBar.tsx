import * as stylex from '@stylexjs/stylex';
import { createMemo, createSignal, For, Show } from 'solid-js';
import { useChatHost } from '../hostContext';
import type { ToolCallItem } from '../types';
import { ChevronDownIcon } from './Icons';

interface AggregatedFileDiff {
  path: string;
  fileName: string;
  dirName: string;
  oldText: string;
  newText: string;
  added: number;
  removed: number;
  editCount: number;
}

const styles = stylex.create({
  box: {
    borderRadius: '10px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 14%, transparent)',
    backgroundColor: 'rgba(128, 128, 128, 0.04)',
    overflow: 'hidden',
    fontSize: '12px',
  },
  header: {
    width: '100%',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    padding: '6px 10px',
    borderWidth: 0,
    borderStyle: 'none',
    backgroundColor: {
      default: 'transparent',
      ':hover': 'color-mix(in srgb, var(--vscode-foreground, #888) 6%, transparent)',
    },
    color: 'var(--vscode-foreground, #e4e4e7)',
    fontSize: '12px',
    cursor: 'pointer',
    textAlign: 'left',
    transition: 'background-color 120ms ease',
  },
  headerLeft: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    minWidth: 0,
  },
  headerTitle: {
    fontWeight: 500,
    whiteSpace: 'nowrap',
  },
  headerRight: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    color: 'var(--vscode-descriptionForeground, #71717a)',
    fontSize: '11px',
    flexShrink: 0,
  },
  stats: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '4px',
    fontFamily: 'var(--vscode-editor-font-family, monospace)',
    fontSize: '11px',
    flexShrink: 0,
  },
  added: {
    color: 'var(--vscode-gitDecoration-addedResourceForeground, #10b981)',
  },
  removed: {
    color: 'var(--vscode-gitDecoration-deletedResourceForeground, #ef4444)',
  },
  chevron: {
    display: 'inline-flex',
    alignItems: 'center',
    transition: 'transform 140ms ease',
  },
  chevronOpen: {
    transform: 'rotate(180deg)',
  },
  list: {
    borderTopWidth: '1px',
    borderTopStyle: 'solid',
    borderTopColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 12%, transparent)',
    display: 'flex',
    flexDirection: 'column',
  },
  row: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    padding: '5px 10px',
    borderTopWidth: '1px',
    borderTopStyle: 'solid',
    borderTopColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 8%, transparent)',
    backgroundColor: {
      default: 'transparent',
      ':hover': 'color-mix(in srgb, var(--vscode-foreground, #888) 6%, transparent)',
    },
  },
  rowFirst: {
    borderTopWidth: 0,
  },
  rowMain: {
    flex: 1,
    minWidth: 0,
    display: 'flex',
    alignItems: 'baseline',
    gap: '6px',
    padding: 0,
    borderWidth: 0,
    borderStyle: 'none',
    backgroundColor: 'transparent',
    color: 'inherit',
    cursor: 'pointer',
    textAlign: 'left',
  },
  fileName: {
    fontFamily: 'var(--vscode-editor-font-family, monospace)',
    fontSize: '11.5px',
    fontWeight: 500,
    color: 'var(--vscode-foreground, #e4e4e7)',
    whiteSpace: 'nowrap',
    flexShrink: 0,
  },
  dirName: {
    fontFamily: 'var(--vscode-editor-font-family, monospace)',
    fontSize: '11px',
    color: 'var(--vscode-descriptionForeground, #71717a)',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    minWidth: 0,
  },
  rowActions: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    flexShrink: 0,
  },
  openBtn: {
    padding: '1px 6px',
    borderRadius: '5px',
    borderWidth: 0,
    borderStyle: 'none',
    backgroundColor: {
      default: 'rgba(128, 128, 128, 0.12)',
      ':hover': 'rgba(128, 128, 128, 0.22)',
    },
    color: 'var(--vscode-foreground, #e4e4e7)',
    fontSize: '11px',
    cursor: 'pointer',
  },
});

function splitPath(rawPath: string): { fileName: string; dirName: string } {
  const normalized = rawPath.replace(/\\/g, '/');
  const idx = normalized.lastIndexOf('/');
  if (idx === -1) {
    return { fileName: normalized, dirName: '' };
  }
  return {
    fileName: normalized.slice(idx + 1),
    dirName: normalized.slice(0, idx),
  };
}

function countLineDelta(oldText: string, newText: string): { added: number; removed: number } {
  if (oldText === newText) {
    return { added: 0, removed: 0 };
  }
  const oldLines = oldText ? oldText.split('\n') : [];
  const newLines = newText ? newText.split('\n') : [];

  // Trim shared prefix/suffix for fast delta calculation.
  let start = 0;
  while (start < oldLines.length && start < newLines.length && oldLines[start] === newLines[start]) {
    start++;
  }
  let oldEnd = oldLines.length - 1;
  let newEnd = newLines.length - 1;
  while (oldEnd >= start && newEnd >= start && oldLines[oldEnd] === newLines[newEnd]) {
    oldEnd--;
    newEnd--;
  }

  const oldSlice = oldLines.slice(start, oldEnd + 1);
  const newSlice = newLines.slice(start, newEnd + 1);

  if (oldSlice.length === 0) {
    return { added: newSlice.length, removed: 0 };
  }
  if (newSlice.length === 0) {
    return { added: 0, removed: oldSlice.length };
  }

  // Bag-of-lines approximation keeps O(n) even on large multi-thousand-line files.
  const counts = new Map<string, number>();
  for (const line of oldSlice) {
    counts.set(line, (counts.get(line) ?? 0) + 1);
  }
  let matched = 0;
  for (const line of newSlice) {
    const remaining = counts.get(line) ?? 0;
    if (remaining > 0) {
      counts.set(line, remaining - 1);
      matched++;
    }
  }
  return {
    added: newSlice.length - matched,
    removed: oldSlice.length - matched,
  };
}

export function ChangedFilesBar(props: { toolCalls: ToolCallItem[] }) {
  const host = useChatHost();
  const files = createMemo<AggregatedFileDiff[]>(() => {
    const byPath = new Map<string, { oldText: string; newText: string; editCount: number }>();
    for (const tc of props.toolCalls) {
      if (!tc.diff?.path) {
        continue;
      }
      const existing = byPath.get(tc.diff.path);
      if (!existing) {
        byPath.set(tc.diff.path, {
          oldText: tc.diff.oldText ?? '',
          newText: tc.diff.newText,
          editCount: 1,
        });
      } else {
        existing.newText = tc.diff.newText;
        existing.editCount += 1;
      }
    }

    const result: AggregatedFileDiff[] = [];
    for (const [filePath, entry] of byPath.entries()) {
      const { fileName, dirName } = splitPath(filePath);
      const delta = countLineDelta(entry.oldText, entry.newText);
      result.push({
        path: filePath,
        fileName,
        dirName,
        oldText: entry.oldText,
        newText: entry.newText,
        added: delta.added,
        removed: delta.removed,
        editCount: entry.editCount,
      });
    }
    return result;
  });

  const isMobileViewport =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(max-width: 768px)').matches;
  const [expanded, setExpanded] = createSignal(!isMobileViewport);

  const totals = createMemo(() => {
    let added = 0;
    let removed = 0;
    for (const f of files()) {
      added += f.added;
      removed += f.removed;
    }
    return { added, removed };
  });

  return (
    <Show when={files().length > 0}>
      <div {...stylex.attrs(styles.box)}>
        <button
          type="button"
          aria-expanded={expanded() ? 'true' : 'false'}
          {...stylex.attrs(styles.header)}
          onClick={() => setExpanded((prev) => !prev)}
        >
          <span {...stylex.attrs(styles.headerLeft)}>
            <span {...stylex.attrs(styles.headerTitle)}>
              {files().length === 1 ? '1 file changed' : `${files().length} files changed`}
            </span>
            <span {...stylex.attrs(styles.stats)}>
              <span {...stylex.attrs(styles.added)}>+{totals().added}</span>
              <span {...stylex.attrs(styles.removed)}>-{totals().removed}</span>
            </span>
          </span>
          <span {...stylex.attrs(styles.headerRight)}>
            <span>{expanded() ? 'Hide' : 'Review'}</span>
            <span {...stylex.attrs(styles.chevron, expanded() && styles.chevronOpen)}>
              <ChevronDownIcon size={12} />
            </span>
          </span>
        </button>

        <Show when={expanded()}>
          <div {...stylex.attrs(styles.list)}>
            <For each={files()}>
              {(file, idx) => (
                <div {...stylex.attrs(styles.row, idx() === 0 && styles.rowFirst)}>
                  <button
                    type="button"
                    title={`Open Diff: ${file.path}`}
                    {...stylex.attrs(styles.rowMain)}
                    onClick={() =>
                      host.openDiff?.({
                        path: file.path,
                        oldText: file.oldText,
                        newText: file.newText,
                      })
                    }
                  >
                    <span {...stylex.attrs(styles.fileName)}>{file.fileName}</span>
                    <Show when={file.dirName}>
                      <span {...stylex.attrs(styles.dirName)}>{file.dirName}</span>
                    </Show>
                  </button>
                  <div {...stylex.attrs(styles.rowActions)}>
                    <span {...stylex.attrs(styles.stats)}>
                      <span {...stylex.attrs(styles.added)}>+{file.added}</span>
                      <span {...stylex.attrs(styles.removed)}>-{file.removed}</span>
                    </span>
                    <button
                      type="button"
                      title={`Open file: ${file.path}`}
                      {...stylex.attrs(styles.openBtn)}
                      onClick={() =>
                        host.openFile?.({
                          path: file.path,
                        })
                      }
                    >
                      Open
                    </button>
                  </div>
                </div>
              )}
            </For>
          </div>
        </Show>
      </div>
    </Show>
  );
}

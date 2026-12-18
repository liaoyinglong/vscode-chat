import * as path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  class MockRange {
    public readonly start: { line: number; character: number };
    public readonly end: { line: number; character: number };
    constructor(
      a: number | { line: number; character: number },
      b: number | { line: number; character: number },
      c?: number,
      d?: number
    ) {
      if (typeof a === 'number') {
        this.start = { line: a, character: b as number };
        this.end = { line: c ?? a, character: d ?? (b as number) };
      } else {
        this.start = a;
        this.end = b as { line: number; character: number };
      }
    }
  }

  class MockSelection extends MockRange {}

  return {
    MockRange,
    MockSelection,
    registeredCommands: new Map<string, (...args: unknown[]) => unknown>(),
    mockOpenTextDocument: vi.fn(),
    mockShowTextDocument: vi.fn(),
    mockControllerDispose: vi.fn(),
  };
});

const { MockRange, registeredCommands, mockOpenTextDocument, mockControllerDispose } = mocks;

vi.mock('vscode', () => ({
  Range: mocks.MockRange,
  Selection: mocks.MockSelection,
  CommentMode: {
    Editing: 0,
    Preview: 1,
  },
  CommentThreadCollapsibleState: {
    Collapsed: 0,
    Expanded: 1,
  },
  TextEditorRevealType: {
    InCenter: 2,
  },
  comments: {
    createCommentController: () => ({
      options: undefined,
      commentingRangeProvider: undefined,
      dispose: mocks.mockControllerDispose,
    }),
  },
  commands: {
    registerCommand: (id: string, handler: (...args: unknown[]) => unknown) => {
      mocks.registeredCommands.set(id, handler);
      return { dispose: vi.fn() };
    },
    executeCommand: vi.fn(),
  },
  workspace: {
    openTextDocument: mocks.mockOpenTextDocument,
    getWorkspaceFolder: vi.fn(),
    fs: { stat: vi.fn() },
  },
  window: {
    showTextDocument: mocks.mockShowTextDocument,
    showWarningMessage: vi.fn(),
    showQuickPick: vi.fn(),
  },
  Uri: {
    file: (fsPath: string) => ({ scheme: 'file', path: fsPath, fsPath, query: '' }),
  },
}));

import { ReviewCommentManager } from '../src/extension/reviewComments.js';

function makeThread(uri: { scheme: string; path: string; fsPath: string; query: string }) {
  return {
    uri,
    range: new MockRange(1, 0, 2, 0),
    comments: [] as unknown[],
    label: '',
    canReply: false,
    collapsibleState: 0,
    dispose: vi.fn(),
  };
}

describe('ReviewCommentManager', () => {
  const cwd = path.resolve('workspace-root');

  beforeEach(() => {
    vi.clearAllMocks();
    registeredCommands.clear();
  });

  it('adds, edits, saves, cancels, and deletes pending review comments', async () => {
    mockOpenTextDocument.mockResolvedValue({
      lineCount: 10,
      lineAt: () => ({ text: 'const x = 1;' }),
      getText: () => 'const x = 1;\nconst y = 2;',
    });

    const snapshots: number[] = [];
    const manager = new ReviewCommentManager(cwd, (comments) => snapshots.push(comments.length));

    const thread = makeThread({
      scheme: 'file',
      path: path.join(cwd, 'src', 'demo.ts'),
      fsPath: path.join(cwd, 'src', 'demo.ts'),
      query: '',
    });

    const addCmd = registeredCommands.get('vscodeChat.review.addPending')!;
    await addCmd({ text: '  please rename x  ', thread });

    expect(manager.getComments()).toHaveLength(1);
    const added = manager.getComments()[0]!;
    expect(added.body).toBe('please rename x');
    expect(added.startLine).toBe(2);
    expect(added.endLine).toBe(3);
    expect(added.codeSnippet).toBe('const x = 1;\nconst y = 2;');

    const commentObj = thread.comments[0] as { body: string; mode: number };
    registeredCommands.get('vscodeChat.review.editComment')!(commentObj);
    expect(commentObj.mode).toBe(0);

    commentObj.body = 'discard me';
    registeredCommands.get('vscodeChat.review.cancelEdit')!(commentObj);
    expect(commentObj.body).toBe('please rename x');
    expect(commentObj.mode).toBe(1);

    registeredCommands.get('vscodeChat.review.editComment')!(commentObj);
    commentObj.body = 'updated note';
    registeredCommands.get('vscodeChat.review.saveComment')!(commentObj);
    expect(manager.getComments()[0]!.body).toBe('updated note');

    expect(manager.removeComment(added.id)).toBe(true);
    expect(manager.getComments()).toHaveLength(0);
    expect(thread.dispose).toHaveBeenCalledTimes(1);
    expect(snapshots).toEqual([1, 1, 0]);

    manager.dispose();
    expect(mockControllerDispose).toHaveBeenCalledTimes(1);
  });

  it('parses vscode-chat-diff metadata and supports consumeComments / clearAll', async () => {
    mockOpenTextDocument.mockResolvedValue({
      lineCount: 5,
      lineAt: () => ({ text: 'line' }),
      getText: () => 'line',
    });

    const manager = new ReviewCommentManager(cwd, () => {});
    const targetPath = path.join(cwd, 'src', 'a.ts');
    const threadBefore = makeThread({
      scheme: 'vscode-chat-diff',
      path: '/1-before-a.ts',
      fsPath: '/1-before-a.ts',
      query: targetPath,
    });
    const threadAfter = makeThread({
      scheme: 'vscode-chat-diff',
      path: '/2-after-a.ts',
      fsPath: '/2-after-a.ts',
      query: targetPath,
    });

    const addCmd = registeredCommands.get('vscodeChat.review.addPending')!;
    await addCmd({ text: 'old note', thread: threadBefore });
    await addCmd({ text: 'new note', thread: threadAfter });

    const all = manager.getComments();
    expect(all.map((c) => c.diffSide)).toEqual(['before', 'after']);

    const consumed = manager.consumeComments([all[0]!.id]);
    expect(consumed).toHaveLength(1);
    expect(consumed[0]!.body).toBe('old note');
    expect(manager.getComments()).toHaveLength(1);

    manager.clearAll();
    expect(manager.getComments()).toHaveLength(0);
    expect(threadAfter.dispose).toHaveBeenCalledTimes(1);

    manager.dispose();
  });
});

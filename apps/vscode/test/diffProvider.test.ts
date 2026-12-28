import * as path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MockPosition,
  mockExecuteCommand,
  mockGetWorkspaceFolder,
  mockOpenTextDocument,
  mockShowTextDocument,
  mockShowWarningMessage,
  mockStat,
  resetVscodeMock,
} from './helpers/mockVscode.js';

vi.mock('vscode', async () => (await import('./helpers/mockVscode.js')).vscodeMock);

import {
  openNativeDiff,
  openWorkspaceFile,
  VirtualDiffContentProvider,
} from '../src/extension/diffProvider.js';

describe('diffProvider', () => {
  beforeEach(() => {
    resetVscodeMock();
  });

  it('stores, serves, and clears virtual diff content', () => {
    const provider = new VirtualDiffContentProvider();
    const beforeUri = provider.storeContent('/repo/src/a.ts', 'before', 'old line');
    const afterUri = provider.storeContent('/repo/src/a.ts', 'after', 'new line');

    expect(beforeUri.scheme).toBe('vscode-chat-diff');
    expect(provider.provideTextDocumentContent(beforeUri)).toBe('old line');
    expect(provider.provideTextDocumentContent(afterUri)).toBe('new line');

    provider.dispose();
    expect(provider.provideTextDocumentContent(beforeUri)).toBe('');
  });

  it('opens native diff via vscode.diff command with fallback empty oldText', async () => {
    const provider = new VirtualDiffContentProvider();
    await openNativeDiff(provider, { path: '/repo/src/index.ts', newText: 'hello' });

    expect(mockExecuteCommand).toHaveBeenCalledTimes(1);
    const [cmd, leftUri, rightUri, title] = mockExecuteCommand.mock.calls[0]!;
    expect(cmd).toBe('vscode.diff');
    expect(provider.provideTextDocumentContent(leftUri)).toBe('');
    expect(provider.provideTextDocumentContent(rightUri)).toBe('hello');
    expect(title).toBe('index.ts (ACP Diff)');
  });

  it('opens an existing file at a line range and reveals directories appropriately', async () => {
    const cwd = path.resolve('repo-root');
    const editor = { selection: null as unknown, revealRange: vi.fn() };
    mockStat.mockResolvedValueOnce({ type: 1 });
    mockOpenTextDocument.mockResolvedValueOnce({
      lineCount: 20,
      lineAt: (line: number) => ({ range: { end: new MockPosition(line, 10) } }),
    });
    mockShowTextDocument.mockResolvedValueOnce(editor);

    await openWorkspaceFile('src/app.ts:3-5', cwd);
    expect(mockShowTextDocument).toHaveBeenCalledTimes(1);
    expect(editor.revealRange).toHaveBeenCalledTimes(1);

    mockStat.mockResolvedValueOnce({ type: 2 });
    mockGetWorkspaceFolder.mockReturnValueOnce({ uri: { fsPath: cwd } });
    await openWorkspaceFile('src', cwd);
    expect(mockExecuteCommand).toHaveBeenCalledWith(
      'revealInExplorer',
      expect.objectContaining({ fsPath: path.resolve(cwd, 'src') })
    );
  });

  it('opens files without a line range via vscode.open so binary/image files work', async () => {
    const cwd = path.resolve('repo-root');
    mockStat.mockResolvedValueOnce({ type: 1 });

    await openWorkspaceFile('scratch/add-page-before-submit.png', cwd);
    expect(mockExecuteCommand).toHaveBeenCalledWith(
      'vscode.open',
      expect.objectContaining({ fsPath: path.resolve(cwd, 'scratch/add-page-before-submit.png') }),
      { preview: true }
    );
    expect(mockOpenTextDocument).not.toHaveBeenCalled();
  });

  it('warns when the requested file does not exist', async () => {
    mockStat.mockRejectedValueOnce(new Error('ENOENT'));
    await openWorkspaceFile('missing.ts', path.resolve('repo-root'));
    expect(mockShowWarningMessage).toHaveBeenCalledWith(
      expect.stringContaining('File not found:')
    );
  });
});

import { describe, expect, it } from 'vitest';
import {
  extractRawOutputText,
  formatToolCallTitle,
  isCurrentWorkspaceCwd,
  parseStructuredAgyFastData,
  resolveToolFilePath,
} from '../src/webview/utils/toolCallFormat.ts';

describe('extractRawOutputText', () => {
  it('extracts text from strings, known object keys, and content arrays', () => {
    expect(extractRawOutputText('hello')).toBe('hello');
    expect(extractRawOutputText({ text: 'from text' })).toBe('from text');
    expect(extractRawOutputText({ output: 'from output' })).toBe('from output');
    expect(extractRawOutputText({ stdout: 'from stdout' })).toBe('from stdout');
    expect(extractRawOutputText({ content: [{ text: 'a' }, { text: 'b' }] })).toBe('a\nb');
    expect(extractRawOutputText({ unrelated: true })).toBeUndefined();
    expect(extractRawOutputText(null)).toBeUndefined();
  });
});

describe('formatToolCallTitle', () => {
  it('formats agy-fast tool calls with badge and toolSummary', () => {
    const formatted = formatToolCallTitle({
      toolCallId: 'tc-1',
      title: 'mcp_agy-fast_fast_batch_search',
      rawInput: { toolSummary: 'Search existing tests' },
    });
    expect(formatted.agyFastKind).toBe('batch_search');
    expect(formatted.title).toBe('Search existing tests');
    expect(formatted.badge).toBeTruthy();
  });

  it('formats update_steps input into a concise progress title', () => {
    const formatted = formatToolCallTitle({
      toolCallId: 'tc-2',
      title: 'update_steps',
      rawInput: {
        steps: [
          { title: 'Build', status: 'done' },
          { title: 'Test', status: 'in_progress' },
          { title: 'Ship', status: 'pending' },
        ],
      },
    });
    expect(formatted.badge).toBe('Steps');
    expect(formatted.title).toBe('Test (1/3)');
  });
});

describe('workspace path helpers', () => {
  it('matches workspace name against cwd basename', () => {
    expect(isCurrentWorkspaceCwd('/Users/dev/vscode-chat/', 'vscode-chat')).toBe(true);
    expect(isCurrentWorkspaceCwd('/Users/dev/other', 'vscode-chat')).toBe(false);
    expect(isCurrentWorkspaceCwd(undefined, 'vscode-chat')).toBe(false);
  });

  it('resolves relative paths against cwd while leaving absolute paths unchanged', () => {
    expect(resolveToolFilePath('./src/a.ts', '/repo/')).toBe('/repo/src/a.ts');
    expect(resolveToolFilePath('src/a.ts', '/repo')).toBe('/repo/src/a.ts');
    expect(resolveToolFilePath('/abs/a.ts', '/repo')).toBe('/abs/a.ts');
    expect(resolveToolFilePath('C:\\repo\\a.ts', '/repo')).toBe('C:\\repo\\a.ts');
  });
});

describe('parseStructuredAgyFastData', () => {
  it('parses batch_search queries paired with output sections', () => {
    const parsed = parseStructuredAgyFastData({
      toolCallId: 'tc-search',
      title: 'mcp_agy-fast_fast_batch_search',
      rawInput: {
        cwd: '/repo',
        toolSummary: 'Search tests',
        queries: [{ type: 'text', pattern: 'vitest', path: 'packages' }],
      },
      rawOutput: '## Query 1 [text] vitest\npackages/a.test.ts',
    });
    expect(parsed?.kind).toBe('batch_search');
    expect(parsed?.cwd).toBe('/repo');
    expect(parsed?.searchQueries).toHaveLength(1);
    expect(parsed?.searchQueries?.[0].pattern).toBe('vitest');
    expect(parsed?.searchQueries?.[0].output).toContain('packages/a.test.ts');
  });

  it('parses apply_edits create, overwrite, and hunk entries', () => {
    const parsed = parseStructuredAgyFastData({
      toolCallId: 'tc-edit',
      title: 'mcp_agy-fast_fast_apply_edits',
      rawInput: {
        edits: [
          { path: 'a.ts', create: 'export const a = 1;' },
          { path: 'b.ts', create: 'export const b = 2;', overwrite: true },
          { path: 'c.ts', hunks: [{ target: 'old', replacement: 'new', startLine: 1, endLine: 2 }] },
        ],
      },
    });
    expect(parsed?.kind).toBe('apply_edits');
    expect(parsed?.edits?.map((e) => e.mode)).toEqual(['create', 'overwrite', 'hunks']);
    expect(parsed?.edits?.[2].hunks).toEqual([
      { target: 'old', replacement: 'new', startLine: 1, endLine: 2 },
    ]);
  });

  it('returns null for non agy-fast tool calls', () => {
    expect(
      parseStructuredAgyFastData({
        toolCallId: 'tc-plain',
        title: 'run_command',
      })
    ).toBeNull();
  });
});

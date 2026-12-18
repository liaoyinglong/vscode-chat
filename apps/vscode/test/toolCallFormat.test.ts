import { describe, expect, it } from 'vitest';
import {
  extractRawOutputText,
  formatQuestionAnswers,
  formatToolCallTitle,
  getToolFileReference,
  groupCodemodeToolCalls,
  isCurrentWorkspaceCwd,
  parseQuestionSelections,
  parseStructuredAgyFastData,
  parseStructuredToolData,
  resolveToolFilePath,
  stripDuplicateQuestionMarkdown,
} from '../../../packages/webui/src/chat/utils/toolCallFormat.ts';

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

  it('formats ask_question input into a concise question title', () => {
    const single = formatToolCallTitle({
      toolCallId: 'tc-q1',
      title: 'Run ask_question',
      rawInput: {
        questions: [
          {
            question: 'packages/webui 的定位是什么？',
            options: ['(Recommended) 独立 SPA 包', '共享 UI 组件库'],
          },
        ],
      },
    });
    expect(single.badge).toBe('Question');
    expect(single.title).toBe('packages/webui 的定位是什么？');

    const multi = formatToolCallTitle({
      toolCallId: 'tc-q2',
      title: 'Run ask_question',
      rawInput: {
        questions: [
          { question: '定位是什么？', options: ['A', 'B'] },
          { question: '技术栈怎么定？', options: ['SolidJS', 'React'], is_multi_select: true },
        ],
      },
    });
    expect(multi.badge).toBe('Question');
    expect(multi.title).toBe('2 questions · 定位是什么？');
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

describe('parseStructuredToolData (ask_question)', () => {
  it('parses questions, options, multi-select flag, and answer output', () => {
    const parsed = parseStructuredToolData({
      toolCallId: 'tc-ask',
      title: 'Run ask_question',
      rawInput: {
        questions: [
          { question: '定位是什么？', options: ['(Recommended) SPA', '组件库'] },
          { question: '技术栈？', options: ['SolidJS', 'Vue'], is_multi_select: true },
        ],
      },
      rawOutput: 'A1: (Recommended) SPA',
    });
    expect(parsed).toEqual({
      kind: 'questions',
      questions: [
        { question: '定位是什么？', options: ['(Recommended) SPA', '组件库'] },
        { question: '技术栈？', options: ['SolidJS', 'Vue'], isMultiSelect: true },
      ],
      output: 'A1: (Recommended) SPA',
    });
  });

  it('formats single and multi-question selections into reply text', () => {
    const questions = [
      { question: '定位是什么？', options: ['A', 'B'] },
      { question: '技术栈？', options: ['SolidJS', 'Vue'], isMultiSelect: true },
    ];
    expect(formatQuestionAnswers([questions[0]], [['A']])).toBe('A');
    expect(formatQuestionAnswers(questions, [['A'], ['SolidJS', 'Vue']])).toBe(
      '1. 定位是什么？: A\n2. 技术栈？: SolidJS, Vue'
    );
    expect(formatQuestionAnswers(questions, [[], ['SolidJS']])).toBe('2. 技术栈？: SolidJS');
  });

  it('strips duplicated markdown question and option lines while preserving surrounding text', () => {
    const questions = [
      {
        question: '这次回答后，下一轮还会有重复的 Question 卡片吗？',
        options: ['(Recommended) 正常，提交这个 fix commit', '还是有重复或异常'],
      },
    ];
    const onlyDuplicate = [
      '这次回答后，下一轮还会有重复的 Question 卡片吗？',
      '• [1] (Recommended) 正常，提交这个 fix commit',
      '• [2] 还是有重复或异常',
    ].join('\n');
    expect(stripDuplicateQuestionMarkdown(onlyDuplicate, questions)).toBe('');

    const withContext = `先确认一下：\n\n${onlyDuplicate}\n\n选完我继续。`;
    expect(stripDuplicateQuestionMarkdown(withContext, questions)).toBe('先确认一下：\n\n选完我继续。');
  });

  it('parses selected preset options and custom Other text back from reply text', () => {
    const questions = [
      {
        question: '单选测试：请选择一个方案',
        options: ['(Recommended) 方案 A', '方案 B', '方案 C'],
      },
      {
        question: '多选测试：请选择需要测试的功能',
        options: ['功能 X', '功能 Y', '功能 Z'],
        isMultiSelect: true,
      },
    ];
    expect(
      parseQuestionSelections(
        questions,
        '1. 单选测试：请选择一个方案: (Recommended) 方案 A\n2. 多选测试：请选择需要测试的功能: 功能 X, xxxxx'
      )
    ).toEqual({
      selected: [['(Recommended) 方案 A'], ['功能 X']],
      others: ['', 'xxxxx'],
    });

    // Single-question exact match and custom Other
    expect(parseQuestionSelections([questions[0]], 'A1: 方案 B')).toEqual({
      selected: [['方案 B']],
      others: [''],
    });
    expect(parseQuestionSelections([questions[0]], '自定义回复')).toEqual({
      selected: [[]],
      others: ['自定义回复'],
    });

    // Unrelated manual reply on multi-question does not mis-mark options
    expect(parseQuestionSelections(questions, '我先改一下别的文件')).toEqual({
      selected: [[], []],
      others: ['', ''],
    });
  });
});

describe('pi tool formatting and codemode grouping', () => {
  it('formats read, edit, write, bash, grep, and ctx_* tools with concise summaries', () => {
    expect(
      formatToolCallTitle({
        toolCallId: 'r1',
        title: 'read',
        rawInput: {
          path: '/Users/dev/work/vscode-chat/packages/daemon/src/piBackend.ts',
          offset: 10,
          limit: 50,
        },
      })
    ).toEqual({
      badge: 'Read',
      title: '…/daemon/src/piBackend.ts:10-59',
      fullTitle: '/Users/dev/work/vscode-chat/packages/daemon/src/piBackend.ts',
    });

    expect(
      formatToolCallTitle({
        toolCallId: 'b1',
        title: 'bash',
        rawInput: { command: 'pnpm run\n  check' },
      })
    ).toEqual({
      badge: 'Bash',
      title: 'pnpm run check',
      fullTitle: 'pnpm run\n  check',
    });

    expect(
      formatToolCallTitle({
        toolCallId: 'ce1',
        title: 'ctx_execute',
        rawInput: {
          language: 'python',
          code: 'import json, pathlib\nprint(len(list(pathlib.Path(".").iterdir())))',
        },
      })
    ).toEqual({
      badge: 'Execute',
      title: 'python · print(len(list(pathlib.Path(".").iterdir())))',
      fullTitle: 'print(len(list(pathlib.Path(".").iterdir())))',
    });

    expect(
      formatToolCallTitle({
        toolCallId: 'cs1',
        title: 'ctx_search',
        rawInput: { queries: ['piBackend', 'ToolCallCard'] },
      })
    ).toEqual({
      badge: 'Search',
      title: 'piBackend, ToolCallCard',
      fullTitle: 'piBackend, ToolCallCard',
    });

    expect(
      formatToolCallTitle({
        toolCallId: 'cr1',
        title: 'ctx_resume',
        rawInput: { query: 'session-123' },
      })
    ).toEqual({
      badge: 'Resume',
      title: 'session-123',
      fullTitle: 'session-123',
    });

    expect(
      formatToolCallTitle({
        toolCallId: 'cm1',
        title: 'codemode',
        rawInput: {
          code: 'const r = await Promise.allSettled([tools.ctx_resume({}),tools.read({path:"a.ts"})]);',
        },
      })
    ).toEqual({
      badge: 'Codemode',
      title: '2 calls (ctx_resume, read)',
    });
  });

  it('extracts file reference from locations or rawInput', () => {
    expect(
      getToolFileReference({
        toolCallId: 'r1',
        title: 'read',
        rawInput: { path: 'src/a.ts', offset: 5, limit: 20 },
      })
    ).toEqual({ path: 'src/a.ts', line: 5, endLine: 24 });

    expect(
      getToolFileReference({
        toolCallId: 'b1',
        title: 'bash',
        rawInput: { command: 'ls' },
      })
    ).toBeNull();
  });

  it('folds completed codemode sub-calls under their parent while preserving indices', () => {
    const items = [
      {
        toolCallId: 'cm-1',
        title: 'codemode',
        status: 'completed',
        rawOutput: {
          details: {
            calls: [{ name: 'ctx_resume' }, { name: 'read' }, { name: 'bash' }],
          },
        },
      },
      { toolCallId: 'c-1', title: 'ctx_resume', status: 'completed' },
      { toolCallId: 'c-2', title: 'read', status: 'completed' },
      { toolCallId: 'c-3', title: 'bash', status: 'completed' },
      {
        toolCallId: 'cm-2',
        title: 'codemode',
        status: 'in_progress',
      },
      { toolCallId: 'c-4', title: 'ctx_search', status: 'in_progress' },
    ];

    const grouped = groupCodemodeToolCalls(items);
    expect(grouped).toHaveLength(2);
    expect(grouped[0].index).toBe(0);
    expect(grouped[0].children.map((c) => c.index)).toEqual([1, 2, 3]);
    expect(grouped[1].index).toBe(4);
    expect(grouped[1].children.map((c) => c.index)).toEqual([5]);
  });
});

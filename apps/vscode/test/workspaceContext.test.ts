import { describe, expect, it, vi } from 'vitest';

vi.mock('vscode', () => ({
  workspace: {
    findFiles: vi.fn(async () => [
      { fsPath: '/repo/src/b.ts' },
      { fsPath: '/repo/src/a.ts' },
      { fsPath: '/repo/README.md' },
    ]),
  },
  Uri: {
    parse: vi.fn((raw: string) => {
      if (raw.includes('bad-uri')) {
        throw new Error('bad uri');
      }
      return { fsPath: raw.replace(/^file:\/\//, '') };
    }),
  },
}));

const {
  buildPromptWithContext,
  formatReviewCommentsSection,
  resolveDroppedFilePaths,
  resolveReferencedSkills,
  searchWorkspaceFiles,
} = await import('../src/extension/workspaceContext');

describe('workspaceContext', () => {
  it('searches and sorts workspace files filtered by query', async () => {
    const all = await searchWorkspaceFiles('', '/repo');
    expect(all.map((f) => f.relativePath)).toEqual(['README.md', 'src/a.ts', 'src/b.ts']);

    const filtered = await searchWorkspaceFiles('SRC/', '/repo');
    expect(filtered.map((f) => f.relativePath)).toEqual(['src/a.ts', 'src/b.ts']);
  });

  it('resolves dropped file URIs relative to workspace and deduplicates', () => {
    const resolved = resolveDroppedFilePaths(
      [
        'file:///repo/src/a.ts',
        'file:///repo/src/a.ts',
        '/repo/src/b.ts',
        '/outside/file.ts',
        'https://example.com/page',
        'mailto:test@example.com',
        '   ',
      ],
      '/repo'
    );
    expect(resolved).toEqual(['src/a.ts', 'src/b.ts', '/outside/file.ts']);
  });

  it('formats review comments and builds prompt with mentions and comments', () => {
    const section = formatReviewCommentsSection([
      {
        id: 'c1',
        path: '/repo/src/a.ts',
        relativePath: 'src/a.ts',
        startLine: 10,
        endLine: 10,
        diffSide: 'after',
        codeSnippet: 'const x = 1;',
        body: 'Rename x',
        createdAt: 1,
      },
      {
        id: 'c2',
        path: '/repo/src/b.ts',
        relativePath: 'src/b.ts',
        startLine: 3,
        endLine: 6,
        codeSnippet: '',
        body: 'Simplify',
        createdAt: 2,
      },
    ]);
    expect(section).toContain('1. src/a.ts:10 (after)');
    expect(section).toContain('```\nconst x = 1;\n```');
    expect(section).toContain('2. src/b.ts:3-6\nComment: Simplify');

    expect(buildPromptWithContext('Fix this')).toBe('Fix this');
    const full = buildPromptWithContext('Fix this', ['src/a.ts'], [
      {
        id: 'c1',
        path: '/repo/src/a.ts',
        relativePath: 'src/a.ts',
        startLine: 1,
        endLine: 1,
        codeSnippet: '',
        body: 'Check',
        createdAt: 1,
      },
    ]);
    expect(full).toContain('Referenced workspace files:\n- src/a.ts');
    expect(full).toContain('Code review comments:');
    expect(full.endsWith('Fix this')).toBe(true);
  });

  it('resolves referenced skills from prompt text and appends SKILL.md paths', () => {
    const skills = [
      {
        name: 'upskill',
        description: 'Upskill',
        kind: 'skill' as const,
        insertText: '/skill:upskill',
        filePath: '/repo/.agents/skills/upskill/SKILL.md',
      },
      {
        name: 'd-ste',
        description: 'STE report',
        kind: 'skill' as const,
        insertText: '/skill:d-ste',
        filePath: '/home/u/.gemini/antigravity-cli/skills/d-ste/SKILL.md',
      },
      {
        name: 'compact',
        description: 'Compact',
        kind: 'command' as const,
        insertText: '/compact',
      },
      {
        name: 'remote-only',
        description: 'Skill without local file',
        kind: 'skill' as const,
        insertText: '/skill:remote-only',
      },
    ];

    const matched = resolveReferencedSkills(
      '请用 /skill:upskill 检查，再按 /d-ste 输出。忽略 https://example.com/upskill、/compact、/skill:remote-only 与 /repo/upskill',
      skills
    );
    expect(matched.map((s) => s.name)).toEqual(['upskill', 'd-ste']);

    const punctuated = resolveReferencedSkills(
      '先看 (/SKILL:Upskill)，再用 /skill:d-ste。',
      skills
    );
    expect(punctuated.map((s) => s.name)).toEqual(['upskill', 'd-ste']);

    const deduped = resolveReferencedSkills('/skill:upskill /upskill', skills);
    expect(deduped.map((s) => s.name)).toEqual(['upskill']);

    const built = buildPromptWithContext('/skill:upskill', undefined, null, [
      ...deduped,
      {
        name: 'remote-only',
        description: 'Skill without local file',
        kind: 'skill',
      },
    ]);
    expect(built).toBe(
      '/skill:upskill\n\nReferenced skills (read the SKILL.md file and follow its instructions):\n- upskill: /repo/.agents/skills/upskill/SKILL.md'
    );
  });
});

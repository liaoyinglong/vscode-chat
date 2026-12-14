import { afterEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { mergeSlashItems, scanLocalSkills } from '../src/skillScanner.js';

const tempDirs: string[] = [];
function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dune-skill-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('mergeSlashItems', () => {
  it('reconciles backend command duplicates against local skills and appends unique skills', () => {
    const merged = mergeSlashItems(
      [
        { name: 'new', description: 'New thread', kind: 'command' },
        { name: 'my-skill', description: 'Backend desc', kind: 'command' },
      ],
      [
        {
          name: 'my-skill',
          description: 'Local skill desc',
          kind: 'skill',
          insertText: '/skill:my-skill',
          source: 'workspace',
          filePath: '/repo/.agents/skills/my-skill/SKILL.md',
        },
        {
          name: 'other',
          description: 'Other skill',
          kind: 'skill',
          insertText: '/skill:other',
          source: 'user',
          filePath: '/home/u/.agents/skills/other/SKILL.md',
        },
      ]
    );
    expect(
      merged.map((i) => ({
        name: i.name,
        kind: i.kind,
        description: i.description,
        filePath: i.filePath,
      }))
    ).toEqual([
      { name: 'new', kind: 'command', description: 'New thread', filePath: undefined },
      {
        name: 'my-skill',
        kind: 'skill',
        description: 'Local skill desc',
        filePath: '/repo/.agents/skills/my-skill/SKILL.md',
      },
      {
        name: 'other',
        kind: 'skill',
        description: 'Other skill',
        filePath: '/home/u/.agents/skills/other/SKILL.md',
      },
    ]);
  });

  it('normalizes leading slashes and skill: prefix when deduplicating and preserves local filePath', () => {
    const merged = mergeSlashItems(
      [{ name: '/skill:Foo', description: 'Backend', kind: 'skill' }],
      [{ name: 'foo', description: 'Local', kind: 'skill', filePath: '/repo/.agents/skills/foo/SKILL.md' }]
    );
    expect(merged).toHaveLength(1);
    expect(merged[0].description).toBe('Backend');
    expect(merged[0].filePath).toBe('/repo/.agents/skills/foo/SKILL.md');
  });
});

describe('scanLocalSkills', () => {
  it('reads SKILL.md frontmatter including folded block descriptions', async () => {
    const workspace = makeTempDir();
    const skillDir = path.join(workspace, '.agents', 'skills', 'demo-skill');
    fs.mkdirSync(skillDir, { recursive: true });
    fs.writeFileSync(
      path.join(skillDir, 'SKILL.md'),
      [
        '---',
        'name: demo-skill-unit-test',
        'description: >',
        '  First line',
        '  second line',
        '---',
        'Body',
      ].join('\n'),
      'utf8'
    );

    const items = await scanLocalSkills('pi', workspace);
    const found = items.find((i) => i.name === 'demo-skill-unit-test');
    expect(found).toBeDefined();
    expect(found?.kind).toBe('skill');
    expect(found?.source).toBe('workspace');
    expect(found?.description).toBe('First line second line');
    expect(found?.insertText).toBe('/skill:demo-skill-unit-test');
    expect(found?.filePath).toBe(path.join(skillDir, 'SKILL.md'));
  });
});

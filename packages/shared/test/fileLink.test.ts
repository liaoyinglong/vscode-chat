import { describe, expect, it } from 'vitest';
import {
  normalizeFileUriPath,
  parseFileReference,
  rewriteFileLinksToRelative,
} from '../src/fileLink.js';

describe('normalizeFileUriPath', () => {
  it('strips file:// prefix and percent-decodes valid paths', () => {
    expect(normalizeFileUriPath('  file:///Users/me/my%20repo/src/index.ts  ')).toBe(
      '/Users/me/my repo/src/index.ts'
    );
  });

  it('keeps malformed percent-encoding instead of throwing', () => {
    expect(normalizeFileUriPath('file:///Users/me/100%/index.ts')).toBe(
      '/Users/me/100%/index.ts'
    );
  });

  it('returns plain path trimmed when no file:// prefix is present', () => {
    expect(normalizeFileUriPath('  src/app.ts  ')).toBe('src/app.ts');
  });
});

describe('parseFileReference', () => {
  it('rejects empty strings, http(s) URLs, and mailto links', () => {
    expect(parseFileReference('')).toBeNull();
    expect(parseFileReference('   ')).toBeNull();
    expect(parseFileReference('https://example.com/a.ts')).toBeNull();
    expect(parseFileReference('http://localhost:3000/a.ts#L10')).toBeNull();
    expect(parseFileReference('mailto:user@example.com')).toBeNull();
  });

  it('rejects non-file tokens, whitespace paths, and globs', () => {
    expect(parseFileReference('hello')).toBeNull();
    expect(parseFileReference('path with spaces/a.ts')).toBeNull();
    expect(parseFileReference('src/**/*.ts')).toBeNull();
    expect(parseFileReference('src/{a,b}.ts')).toBeNull();
  });

  it('parses file:// URLs with #L line ranges and column suffixes', () => {
    expect(parseFileReference('file:///repo/src/a.ts#L17-L34')).toEqual({
      path: '/repo/src/a.ts',
      line: 17,
      endLine: 34,
    });
    expect(parseFileReference('file:///repo/src/a.ts#L17-34')).toEqual({
      path: '/repo/src/a.ts',
      line: 17,
      endLine: 34,
    });
    expect(parseFileReference('file:///repo/src/a.ts#L17C5-L34C10')).toEqual({
      path: '/repo/src/a.ts',
      line: 17,
      endLine: 34,
    });
    expect(parseFileReference('file:///repo/src/a.ts#L17')).toEqual({
      path: '/repo/src/a.ts',
      line: 17,
      endLine: undefined,
    });
  });

  it('parses colon line suffixes and plain relative paths', () => {
    expect(parseFileReference('src/a.ts:17-34')).toEqual({
      path: 'src/a.ts',
      line: 17,
      endLine: 34,
    });
    expect(parseFileReference('src/a.ts:17:5')).toEqual({
      path: 'src/a.ts',
      line: 17,
      endLine: undefined,
    });
    expect(parseFileReference('src/a.ts:17')).toEqual({
      path: 'src/a.ts',
      line: 17,
      endLine: undefined,
    });
    expect(parseFileReference('README.md')).toEqual({
      path: 'README.md',
      line: undefined,
      endLine: undefined,
    });
  });
});

describe('rewriteFileLinksToRelative', () => {
  it('converts in-workspace file:// links to relative paths and preserves fragments', () => {
    const md = [
      '- [Foo.java](file:///Users/me/repo/app-server/src/Foo.java)',
      '- [Bar.ts](file:///Users/me/repo/src/Bar.ts#L17-L34)',
      '- [Root](file:///Users/me/repo)',
    ].join('\n');

    expect(rewriteFileLinksToRelative(md, '/Users/me/repo')).toBe(
      [
        '- [Foo.java](./app-server/src/Foo.java)',
        '- [Bar.ts](./src/Bar.ts#L17-L34)',
        '- [Root](.)',
      ].join('\n')
    );
  });

  it('keeps out-of-workspace links and code spans/blocks untouched', () => {
    const md = [
      '- [Outside](file:///Users/other/project/a.ts)',
      '- Inline: `[a.ts](file:///Users/me/repo/src/a.ts)`',
      '```md',
      '[b.ts](file:///Users/me/repo/src/b.ts)',
      '```',
      '- Real: [c.ts](file:///Users/me/repo/src/c.ts)',
    ].join('\n');

    expect(rewriteFileLinksToRelative(md, '/Users/me/repo')).toBe(
      [
        '- [Outside](file:///Users/other/project/a.ts)',
        '- Inline: `[a.ts](file:///Users/me/repo/src/a.ts)`',
        '```md',
        '[b.ts](file:///Users/me/repo/src/b.ts)',
        '```',
        '- Real: [c.ts](./src/c.ts)',
      ].join('\n')
    );
  });

  it('encodes spaces and parentheses and preserves unicode filenames', () => {
    const md =
      '[Doc](file:///Users/me/repo/docs/my%20file%20(1)/%E8%AF%B4%E6%98%8E.md)';
    expect(rewriteFileLinksToRelative(md, '/Users/me/repo')).toBe(
      '[Doc](./docs/my%20file%20%281%29/说明.md)'
    );
  });

  it('handles Windows drive paths and missing workspaceRoot', () => {
    const md = '[a.ts](file:///C:/repo/src/a.ts#L10)';
    expect(rewriteFileLinksToRelative(md, 'C:\\repo\\')).toBe('[a.ts](./src/a.ts#L10)');
    expect(rewriteFileLinksToRelative(md, null)).toBe(md);
    expect(rewriteFileLinksToRelative(md, '')).toBe(md);
  });

  it('avoids false prefix matches on sibling directories', () => {
    const md = '[a.ts](file:///Users/me/repo-extra/src/a.ts)';
    expect(rewriteFileLinksToRelative(md, '/Users/me/repo')).toBe(md);
  });
});

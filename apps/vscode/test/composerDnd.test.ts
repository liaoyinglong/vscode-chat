import { describe, expect, it } from 'vitest';
import {
  extractDroppedUris,
  hasDragType,
  hasMentionToken,
  isFileOrUriDrag,
  looksLikePathOrUri,
  parseCodeEditorsPayload,
  parseUriListPayload,
  syncImageChips,
  syncMentionChips,
  type DataTransferLike,
} from '../../../packages/webui/src/chat/utils/composerDnd.ts';

function makeDt(
  entries: Record<string, string>,
  files: Array<{ type: string; path?: string }> = []
): DataTransferLike {
  const types = Object.keys(entries);
  return {
    types,
    files,
    getData: (format: string) => entries[format] ?? '',
  };
}

describe('composerDnd', () => {
  describe('drag type detection', () => {
    it('matches drag types case-insensitively', () => {
      const dt = makeDt({ 'Text/URI-List': 'file:///a.ts' });
      expect(hasDragType(dt, 'text/uri-list')).toBe(true);
      expect(hasDragType(dt, 'files')).toBe(false);
      expect(hasDragType(null, 'files')).toBe(false);
    });

    it('recognizes VS Code and Finder file/URI drags', () => {
      expect(isFileOrUriDrag(makeDt({ resourceurls: '[]' }))).toBe(true);
      expect(isFileOrUriDrag(makeDt({ 'application/vnd.code.uri-list': '' }))).toBe(true);
      expect(isFileOrUriDrag(makeDt({ Files: '' }))).toBe(true);
      expect(isFileOrUriDrag(makeDt({ codefiles: '' }))).toBe(true);
      expect(isFileOrUriDrag(makeDt({ codeeditors: '[]' }))).toBe(true);
      expect(isFileOrUriDrag(makeDt({ 'text/plain': 'hello' }))).toBe(false);
      expect(isFileOrUriDrag(null)).toBe(false);
    });
  });

  describe('looksLikePathOrUri & parseUriListPayload', () => {
    it('accepts file URIs, POSIX paths, and Windows paths only', () => {
      expect(looksLikePathOrUri('file:///Users/a/b.ts')).toBe(true);
      expect(looksLikePathOrUri('/Users/a/b.ts')).toBe(true);
      expect(looksLikePathOrUri('C:\\repo\\src\\index.ts')).toBe(true);
      expect(looksLikePathOrUri('just some text')).toBe(false);
    });

    it('parses JSON array payloads and ignores non-string entries', () => {
      expect(parseUriListPayload('["file:///a.ts", 42, "file:///b.ts"]')).toEqual([
        'file:///a.ts',
        'file:///b.ts',
      ]);
    });

    it('parses newline-delimited uri-list payloads and skips comments', () => {
      expect(parseUriListPayload('# comment\r\nfile:///a.ts\n\nfile:///b.ts  ')).toEqual([
        'file:///a.ts',
        'file:///b.ts',
      ]);
    });

    it('falls back to line parsing when JSON array is malformed', () => {
      expect(parseUriListPayload('[not-json\nfile:///a.ts')).toEqual([
        '[not-json',
        'file:///a.ts',
      ]);
    });
  });

  describe('extractDroppedUris', () => {
    it('deduplicates URIs across VS Code drag formats', () => {
      const dt = makeDt({
        'application/vnd.code.uri-list': 'file:///repo/a.ts\nfile:///repo/b.ts',
        resourceurls: '["file:///repo/b.ts", "file:///repo/c.ts"]',
      });
      expect(extractDroppedUris(dt)).toEqual([
        'file:///repo/a.ts',
        'file:///repo/b.ts',
        'file:///repo/c.ts',
      ]);
    });

    it('falls back to text/plain paths when URI formats are absent', () => {
      const dt = makeDt({
        'text/plain': 'not a path\n/Users/me/repo/cli.ts\nfile:///Users/me/repo/app.ts',
      });
      expect(extractDroppedUris(dt)).toEqual([
        '/Users/me/repo/cli.ts',
        'file:///Users/me/repo/app.ts',
      ]);
    });

    it('does not fall back to text/plain when URI formats already yielded results', () => {
      const dt = makeDt({
        'text/uri-list': 'file:///repo/a.ts',
        'text/plain': '/repo/ignored.ts',
      });
      expect(extractDroppedUris(dt)).toEqual(['file:///repo/a.ts']);
    });

    it('appends non-image local File.path entries and skips image files', () => {
      const dt = makeDt({}, [
        { type: 'image/png', path: '/tmp/shot.png' },
        { type: 'text/plain', path: '/repo/notes.md' },
        { type: 'text/plain' },
      ]);
      expect(extractDroppedUris(dt)).toEqual(['/repo/notes.md']);
    });

    it('extracts URIs from VS Code codeeditors payloads (string resource, URI object, and diff editor)', () => {
      const payload = JSON.stringify([
        { resource: 'file:///repo/AGENTS.md', encoding: 'utf8' },
        {
          resource: {
            $mid: 1,
            fsPath: '/repo/src/index.ts',
            external: 'file:///repo/src/index.ts',
            path: '/repo/src/index.ts',
            scheme: 'file',
          },
        },
        {
          original: 'git:///repo/old.ts',
          modified: 'file:///repo/new.ts',
        },
      ]);
      expect(parseCodeEditorsPayload(payload)).toEqual([
        'file:///repo/AGENTS.md',
        'file:///repo/src/index.ts',
        'file:///repo/new.ts',
      ]);
      expect(extractDroppedUris(makeDt({ codeeditors: payload }))).toEqual([
        'file:///repo/AGENTS.md',
        'file:///repo/src/index.ts',
        'file:///repo/new.ts',
      ]);
      expect(parseCodeEditorsPayload('not-json')).toEqual([]);
    });

    it('returns empty array for null DataTransfer', () => {
      expect(extractDroppedUris(null)).toEqual([]);
    });
  });

  describe('mention and image chip synchronization', () => {
    it('matches mention tokens followed by end-of-string or punctuation only', () => {
      expect(hasMentionToken('see @src/a.ts', 'src/a.ts')).toBe(true);
      expect(hasMentionToken('see @src/a.ts，然后修', 'src/a.ts')).toBe(true);
      expect(hasMentionToken('see @src/a.ts.bak', 'src/a.ts')).toBe(false);
      expect(hasMentionToken('see @src/a.ts.bak and @src/a.ts!', 'src/a.ts')).toBe(true);
    });

    it('prunes removed mentions and preserves reference when unchanged', () => {
      const prev = ['src/a.ts', 'src/b.ts'];
      expect(syncMentionChips(prev, '@src/a.ts and @src/b.ts')).toBe(prev);
      expect(syncMentionChips(prev, 'only @src/b.ts left')).toEqual(['src/b.ts']);
    });

    it('prunes removed image tokens and preserves reference when unchanged', () => {
      const prev = [
        { id: '1', token: '[#image1]' },
        { id: '2', token: '[#image2]' },
      ];
      expect(syncImageChips(prev, 'check [#image1] and [#image2]')).toBe(prev);
      expect(syncImageChips(prev, 'check [#image2]')).toEqual([{ id: '2', token: '[#image2]' }]);
    });
  });
});

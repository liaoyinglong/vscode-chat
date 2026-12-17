import { describe, expect, it } from 'vitest';
import { matchPasteboardPathsByFileNames } from '../src/extension/dragPasteboard';

describe('matchPasteboardPathsByFileNames', () => {
  it('matches pasteboard paths by exact basename order-independently', () => {
    const result = matchPasteboardPathsByFileNames(
      ['/Users/demo/Desktop/b.txt', '/Users/demo/Docs/a.md'],
      ['a.md', 'b.txt']
    );
    expect(result).toEqual(['/Users/demo/Docs/a.md', '/Users/demo/Desktop/b.txt']);
  });

  it('rejects stale pasteboard entries when any dropped file name is missing', () => {
    const result = matchPasteboardPathsByFileNames(
      ['/Users/demo/Desktop/old.txt'],
      ['new.txt']
    );
    expect(result).toEqual([]);
  });

  it('consumes duplicate basenames without reusing the same path', () => {
    const result = matchPasteboardPathsByFileNames(
      ['/tmp/dir1/notes.md', '/tmp/dir2/notes.md'],
      ['notes.md', 'notes.md']
    );
    expect(result).toEqual(['/tmp/dir1/notes.md', '/tmp/dir2/notes.md']);
  });
});

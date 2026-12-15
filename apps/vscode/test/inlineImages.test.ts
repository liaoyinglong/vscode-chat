import { describe, expect, it } from 'vitest';
import {
  insertImageTokenAtCursor,
  nextImageTokenLabel,
  removeImageTokenFromText,
} from '../../../packages/webui/src/chat/utils/inlineImages.ts';

describe('nextImageTokenLabel', () => {
  it('returns the lowest unused [#imageN] placeholder', () => {
    expect(nextImageTokenLabel([])).toBe('[#image1]');
    expect(
      nextImageTokenLabel([{ token: '[#image1]' }, { token: '[#image3]' }])
    ).toBe('[#image2]');
    expect(
      nextImageTokenLabel([{ token: '[#image1]' }, { token: '[#image2]' }])
    ).toBe('[#image3]');
  });
});

describe('insertImageTokenAtCursor', () => {
  it('inserts token with tidy surrounding spaces into empty and populated text', () => {
    expect(insertImageTokenAtCursor('', 0, 0, '[#image1]')).toEqual({
      nextValue: '[#image1] ',
      nextCursor: 10,
    });
    expect(insertImageTokenAtCursor('look atthis', 7, 7, '[#image2]')).toEqual({
      nextValue: 'look at [#image2] this',
      nextCursor: 18,
    });
    expect(insertImageTokenAtCursor('a  b', 2, 2, '[#image1]')).toEqual({
      nextValue: 'a [#image1] b',
      nextCursor: 11,
    });
  });
});

describe('removeImageTokenFromText', () => {
  it('removes placeholder and collapses extra whitespace cleanly', () => {
    expect(removeImageTokenFromText('[#image1] hello', '[#image1]')).toBe('hello');
    expect(removeImageTokenFromText('see [#image1] here', '[#image1]')).toBe('see here');
    expect(removeImageTokenFromText('a[#image1]b', '[#image1]')).toBe('a b');
    expect(
      removeImageTokenFromText('  [#image1]  text [#image1]', '[#image1]')
    ).toBe('text');
  });
});

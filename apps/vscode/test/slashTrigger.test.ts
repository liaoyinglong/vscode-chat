import { describe, expect, it } from 'vitest';
import {
  BUILTIN_SLASH_COMMANDS,
  detectSlashTrigger,
  filterAndRankSlashItems,
  matchSlashCodeToken,
} from '../../../packages/webui/src/chat/utils/slashTrigger.ts';

describe('detectSlashTrigger', () => {
  it('returns null at cursor 0 or when no trigger precedes the token', () => {
    expect(detectSlashTrigger('/new', 0)).toBeNull();
    expect(detectSlashTrigger('hello world', 11)).toBeNull();
  });

  it('detects / trigger at prompt start and after whitespace or CJK punctuation', () => {
    expect(detectSlashTrigger('/ne', 3)).toEqual({
      trigger: '/',
      query: 'ne',
      rangeStart: 0,
      rangeEnd: 3,
      isAtPromptStart: true,
    });
    expect(detectSlashTrigger('试试，/rev', 7)).toEqual({
      trigger: '/',
      query: 'rev',
      rangeStart: 3,
      rangeEnd: 7,
      isAtPromptStart: false,
    });
  });

  it('rejects file paths containing a second slash or backslash even before the second slash', () => {
    expect(detectSlashTrigger('/src/a.ts', 4)).toBeNull();
    expect(detectSlashTrigger('/src/a.ts', 9)).toBeNull();
    expect(detectSlashTrigger('/foo\\bar', 4)).toBeNull();
  });

  it('detects $ trigger for skills and rejects currency amounts', () => {
    expect(detectSlashTrigger('use $foo', 8)).toEqual({
      trigger: '$',
      query: 'foo',
      rangeStart: 4,
      rangeEnd: 8,
      isAtPromptStart: false,
    });
    expect(detectSlashTrigger('cost is $10k', 12)).toBeNull();
    expect(detectSlashTrigger('price $12.50', 12)).toBeNull();
    expect(detectSlashTrigger('save $25%', 9)).toBeNull();
  });
});

describe('filterAndRankSlashItems', () => {
  const sampleItems = [
    ...BUILTIN_SLASH_COMMANDS,
    { name: 'review-code', description: 'Review diff', kind: 'skill' as const },
    { name: 'commit', description: 'Create git commit', kind: 'command' as const },
    { name: 'code-review-helper', description: 'Helper', kind: 'skill' as const },
  ];

  it('allows commands only at prompt start with / trigger', () => {
    const startMatch = detectSlashTrigger('/', 1)!;
    const midMatch = detectSlashTrigger('hi /', 4)!;
    const dollarMatch = detectSlashTrigger('$', 1)!;

    const startResults = filterAndRankSlashItems(sampleItems, startMatch);
    expect(startResults.some((i) => i.kind === 'command')).toBe(true);
    expect(startResults.some((i) => i.kind === 'skill')).toBe(true);

    const midResults = filterAndRankSlashItems(sampleItems, midMatch);
    expect(midResults.every((i) => i.kind === 'skill')).toBe(true);

    const dollarResults = filterAndRankSlashItems(sampleItems, dollarMatch);
    expect(dollarResults.every((i) => i.kind === 'skill')).toBe(true);
  });

  it('ranks exact and prefix matches before substring/description matches and supports skill: prefix', () => {
    const match = detectSlashTrigger('/skill:rev', 10)!;
    const results = filterAndRankSlashItems(sampleItems, match);
    expect(results[0]?.name).toBe('review-code');
    expect(results.every((i) => i.kind === 'skill')).toBe(true);
  });
});

describe('matchSlashCodeToken', () => {
  const sampleItems = [
    {
      name: 'fstack-build',
      description: 'Build plan',
      kind: 'skill' as const,
      insertText: '/skill:fstack-build',
    },
    {
      name: 'commit',
      description: 'Create git commit',
      kind: 'command' as const,
      insertText: '/commit',
    },
  ];

  it('matches supported skills and commands with / prefix and explicit /skill: prefix', () => {
    expect(matchSlashCodeToken('/fstack-build', sampleItems)?.insertText).toBe('/skill:fstack-build');
    expect(matchSlashCodeToken(' /skill:fstack-build ', sampleItems)?.insertText).toBe(
      '/skill:fstack-build'
    );
    expect(matchSlashCodeToken('/commit', sampleItems)?.insertText).toBe('/commit');
    expect(matchSlashCodeToken('/new', sampleItems)?.insertText).toBe('/new');
  });

  it('matches $ prefix for skills only', () => {
    expect(matchSlashCodeToken('$fstack-build', sampleItems)?.insertText).toBe('/skill:fstack-build');
    expect(matchSlashCodeToken('$commit', sampleItems)).toBeNull();
    expect(matchSlashCodeToken('$new', sampleItems)).toBeNull();
  });

  it('rejects unsupported tokens, file paths, plain names, and whitespace', () => {
    expect(matchSlashCodeToken('/unknown-cmd', sampleItems)).toBeNull();
    expect(matchSlashCodeToken('/skill:commit', sampleItems)).toBeNull();
    expect(matchSlashCodeToken('/src/a.ts', sampleItems)).toBeNull();
    expect(matchSlashCodeToken('fstack-build', sampleItems)).toBeNull();
    expect(matchSlashCodeToken('/fstack-build arg', sampleItems)).toBeNull();
  });
});

import { describe, expect, it } from 'vitest';
import {
  CACHE_DROP_MIN_PROMPT_TOKENS,
  detectCacheDrop,
  formatReferencedSkillsBlock,
  formatPersonalAgentTurnText,
  splitReferencedSkillsSuffix,
} from '../src/protocol.js';

describe('detectCacheDrop', () => {
  it('returns null when previous hit percent is missing or cache read is null', () => {
    expect(
      detectCacheDrop({
        prevHitPercent: null,
        turnInputTokens: 30_000,
        turnCacheReadTokens: 0,
      })
    ).toBeNull();
    expect(
      detectCacheDrop({
        prevHitPercent: undefined,
        turnInputTokens: 30_000,
        turnCacheReadTokens: 0,
      })
    ).toBeNull();
    expect(
      detectCacheDrop({
        prevHitPercent: 90,
        turnInputTokens: 30_000,
        turnCacheReadTokens: null,
      })
    ).toBeNull();
  });

  it('returns null when prompt tokens do not exceed minimum threshold', () => {
    expect(
      detectCacheDrop({
        prevHitPercent: 95,
        turnInputTokens: CACHE_DROP_MIN_PROMPT_TOKENS,
        turnCacheReadTokens: 0,
      })
    ).toBeNull();
    expect(
      detectCacheDrop({
        prevHitPercent: 95,
        turnInputTokens: 10_000,
        turnCacheReadTokens: 10_000,
      })
    ).toBeNull();
  });

  it('returns null when drop is below warn delta', () => {
    // 24% drop: 80% -> 56%
    expect(
      detectCacheDrop({
        prevHitPercent: 80,
        turnInputTokens: 44_000,
        turnCacheReadTokens: 56_000,
      })
    ).toBeNull();
  });

  it('returns warn severity at and above warn delta but below danger delta', () => {
    // exact warn boundary: 80% -> 55% (drop = 25)
    const warn = detectCacheDrop({
      prevHitPercent: 80,
      turnInputTokens: 45_000,
      turnCacheReadTokens: 55_000,
    });
    expect(warn).toEqual({
      prevHitPercent: 80,
      hitPercent: 55,
      missedTokens: 45_000,
      promptTokens: 100_000,
      severity: 'warn',
    });

    // just below danger boundary: 90% -> 41% (drop = 49)
    const nearDanger = detectCacheDrop({
      prevHitPercent: 90,
      turnInputTokens: 59_000,
      turnCacheReadTokens: 41_000,
    });
    expect(nearDanger?.severity).toBe('warn');
  });

  it('returns danger severity at and above danger delta', () => {
    // exact danger boundary: 90% -> 40% (drop = 50)
    const danger = detectCacheDrop({
      prevHitPercent: 90,
      turnInputTokens: 60_000,
      turnCacheReadTokens: 40_000,
    });
    expect(danger).toEqual({
      prevHitPercent: 90,
      hitPercent: 40,
      missedTokens: 60_000,
      promptTokens: 100_000,
      severity: 'danger',
    });
  });

  it('handles complete cache miss (0 cache read) on large prompt', () => {
    const result = detectCacheDrop({
      prevHitPercent: 88,
      turnInputTokens: 25_000,
      turnCacheReadTokens: 0,
    });
    expect(result).toEqual({
      prevHitPercent: 88,
      hitPercent: 0,
      missedTokens: 25_000,
      promptTokens: 25_000,
      severity: 'danger',
    });
  });
});

describe('splitReferencedSkillsSuffix', () => {
  it('splits a formatted referenced skills block back into text and skillRefs', () => {
    const refs = [
      { name: 'skill:upskill', filePath: '/Users/me/.skills/upskill/SKILL.md' },
      { name: 'skill:commit', filePath: '/Users/me/.skills/commit/SKILL.md' },
    ];
    const combined = `/skill:upskill\n\n${formatReferencedSkillsBlock(refs)}`;
    expect(splitReferencedSkillsSuffix(combined)).toEqual({
      text: '/skill:upskill',
      skillRefs: refs,
    });
  });

  it('returns original text and empty refs when no valid suffix exists', () => {
    expect(splitReferencedSkillsSuffix('plain prompt')).toEqual({
      text: 'plain prompt',
      skillRefs: [],
    });
    expect(
      splitReferencedSkillsSuffix(
        '/skill:upskill\n\nReferenced skills (read the SKILL.md file and follow its instructions):\nnot a bullet'
      )
    ).toEqual({
      text: '/skill:upskill\n\nReferenced skills (read the SKILL.md file and follow its instructions):\nnot a bullet',
      skillRefs: [],
    });
  });
});

describe('personal-agent action display', () => {
  it('keeps unfinished action JSON out of streaming Markdown and renders the completed reference', () => {
    const partial = 'Answer\n\n```personal-agent-action\n{"type":"propose_approval"';
    expect(formatPersonalAgentTurnText(partial, true)).toBe('Answer\n\n\n> 正在生成待确认动作…');
    const complete = 'Answer\n\n```personal-agent-action\n{"type":"propose_approval","title":"Review"}\n```';
    expect(formatPersonalAgentTurnText(complete)).toContain('**已提交至审批收件箱**：Review');
    expect(formatPersonalAgentTurnText(complete)).not.toContain('personal-agent-action');
  });
});

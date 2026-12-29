import { describe, expect, it } from 'vitest';
import { resolveTimelineResize } from '../src/chat/utils/timelineScroll.ts';

describe('resolveTimelineResize', () => {
  it('snaps to bottom when scroller shrinks while pinned and not streaming', () => {
    expect(
      resolveTimelineResize({
        pinnedToBottom: true,
        isStreaming: false,
        scrollerResized: true,
        distanceFromBottom: 120,
      })
    ).toEqual({
      scrollAction: 'snap',
      pinnedToBottom: true,
      showScrollBottom: false,
    });
  });

  it('snaps to bottom when scroller shrinks while pinned and streaming', () => {
    expect(
      resolveTimelineResize({
        pinnedToBottom: true,
        isStreaming: true,
        scrollerResized: true,
        distanceFromBottom: 96,
      })
    ).toEqual({
      scrollAction: 'snap',
      pinnedToBottom: true,
      showScrollBottom: false,
    });
  });

  it('does not jump to bottom when scroller shrinks while user is scrolled up', () => {
    expect(
      resolveTimelineResize({
        pinnedToBottom: false,
        isStreaming: false,
        scrollerResized: true,
        distanceFromBottom: 240,
      })
    ).toEqual({
      scrollAction: 'none',
      pinnedToBottom: false,
      showScrollBottom: true,
    });
  });

  it('re-pins when scroller grows back so content reaches the bottom', () => {
    expect(
      resolveTimelineResize({
        pinnedToBottom: false,
        isStreaming: false,
        scrollerResized: true,
        distanceFromBottom: 0,
      })
    ).toEqual({
      scrollAction: 'none',
      pinnedToBottom: true,
      showScrollBottom: false,
    });
  });

  it('schedules raf scroll when only track grows during streaming while pinned', () => {
    expect(
      resolveTimelineResize({
        pinnedToBottom: true,
        isStreaming: true,
        scrollerResized: false,
        distanceFromBottom: 160,
      })
    ).toEqual({
      scrollAction: 'raf',
      pinnedToBottom: true,
      showScrollBottom: false,
    });
  });

  it('unpins without scrolling when only track grows while not streaming', () => {
    expect(
      resolveTimelineResize({
        pinnedToBottom: true,
        isStreaming: false,
        scrollerResized: false,
        distanceFromBottom: 140,
      })
    ).toEqual({
      scrollAction: 'none',
      pinnedToBottom: false,
      showScrollBottom: true,
    });
  });

  it('stays unpinned when user expands a small section while not streaming', () => {
    expect(
      resolveTimelineResize({
        pinnedToBottom: false,
        isStreaming: false,
        scrollerResized: false,
        distanceFromBottom: 20,
      })
    ).toEqual({
      scrollAction: 'none',
      pinnedToBottom: false,
      showScrollBottom: false,
    });
  });
});

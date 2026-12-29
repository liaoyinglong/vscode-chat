export const PINNED_BOTTOM_THRESHOLD_PX = 36;
export const SHOW_SCROLL_BOTTOM_THRESHOLD_PX = 80;

export interface TimelineResizeInput {
  pinnedToBottom: boolean;
  isStreaming: boolean;
  scrollerResized: boolean;
  distanceFromBottom: number;
}

export interface TimelineResizeResult {
  scrollAction: 'none' | 'snap' | 'raf';
  pinnedToBottom: boolean;
  showScrollBottom: boolean;
}

export function resolveTimelineResize(input: TimelineResizeInput): TimelineResizeResult {
  if (input.scrollerResized && input.pinnedToBottom) {
    return {
      scrollAction: 'snap',
      pinnedToBottom: true,
      showScrollBottom: false,
    };
  }

  if (input.pinnedToBottom && input.isStreaming) {
    return {
      scrollAction: 'raf',
      pinnedToBottom: true,
      showScrollBottom: false,
    };
  }

  let nextPinned = input.pinnedToBottom;
  if (input.distanceFromBottom > PINNED_BOTTOM_THRESHOLD_PX) {
    nextPinned = false;
  } else if (input.scrollerResized) {
    nextPinned = true;
  }

  return {
    scrollAction: 'none',
    pinnedToBottom: nextPinned,
    showScrollBottom: input.distanceFromBottom > SHOW_SCROLL_BOTTOM_THRESHOLD_PX,
  };
}

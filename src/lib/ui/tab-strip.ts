interface Span {
  left: number;
  right: number;
}

// Matches the strip's padding, so the focus ring of the shown tab is not clipped
const EDGE_GAP = 6;

/** How far to scroll a horizontal strip so that one of its tabs is in view. */
export function scrollNeededToShow(strip: Span, tab: Span): number {

  const startOffset = tab.left - strip.left - EDGE_GAP;
  if (startOffset < 0) return startOffset;

  const endOffset = tab.right - strip.right + EDGE_GAP;
  return endOffset > 0 ? Math.min(startOffset, endOffset) : 0;
}

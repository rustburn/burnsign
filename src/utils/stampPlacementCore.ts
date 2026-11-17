import type { PageFrame } from './pagingSealCore.ts';

export interface StampPlacementCoords {
  x: number;
  y: number;
  pageNumber: number;
}

function clamp(val: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.max(min, Math.min(max, val));
}

/**
 * Determines which page frame currently occupies the largest visible vertical height
 * inside the scroll viewport (in unscaled docPaperRef CSS coordinates).
 */
export function detectActivePageFrame(
  pages: PageFrame[],
  viewportTopPx: number,
  viewportBottomPx: number
): PageFrame {
  const safePages = (pages || []).filter((p) => p.width > 0 && p.height > 0);
  if (safePages.length === 0) {
    return { pageIndex: 0, left: 0, top: 0, width: 794, height: 1123 };
  }

  const sorted = [...safePages].sort((a, b) => a.pageIndex - b.pageIndex);
  const visTop = Number.isFinite(viewportTopPx) ? viewportTopPx : 0;
  const visBottom =
    Number.isFinite(viewportBottomPx) && viewportBottomPx > visTop
      ? viewportBottomPx
      : visTop + 800;
  const visCenter = (visTop + visBottom) / 2;

  let bestPage = sorted[0];
  let bestOverlap = -1;
  let bestDistance = Infinity;

  for (const page of sorted) {
    const pageTop = page.top;
    const pageBottom = page.top + page.height;
    const overlap = Math.max(0, Math.min(pageBottom, visBottom) - Math.max(pageTop, visTop));
    const pageCenter = pageTop + page.height / 2;
    const dist = Math.abs(pageCenter - visCenter);

    if (overlap > bestOverlap + 1 || (Math.abs(overlap - bestOverlap) <= 1 && dist < bestDistance)) {
      bestOverlap = overlap;
      bestDistance = dist;
      bestPage = page;
    }
  }

  return bestPage;
}

/**
 * Resolves the 1-indexed page number containing the vertical center of a stamp.
 */
export function resolvePageNumberForStamp(
  stamp: { x: number; y: number; width: number; height: number },
  pages: PageFrame[]
): number {
  const safePages = (pages || []).filter((p) => p.width > 0 && p.height > 0);
  if (safePages.length === 0) return 1;

  const sorted = [...safePages].sort((a, b) => a.pageIndex - b.pageIndex);
  const centerY = stamp.y + (stamp.height || 0) / 2;

  for (const page of sorted) {
    if (centerY >= page.top && centerY <= page.top + page.height) {
      return page.pageIndex + 1;
    }
  }

  let nearest = sorted[0];
  let minDistance = Infinity;
  for (const page of sorted) {
    const clampedY = clamp(centerY, page.top, page.top + page.height);
    const d = Math.abs(centerY - clampedY);
    if (d < minDistance) {
      minDistance = d;
      nearest = page;
    }
  }
  return nearest.pageIndex + 1;
}

export interface ComputeStampPlacementParams {
  targetPage: PageFrame;
  viewportTopPx: number;
  viewportBottomPx: number;
  stampWidth: number;
  stampHeight: number;
  anchor?: { x: number; y: number } | null;
  existingStamps?: Array<{ x: number; y: number }>;
  defaultXRatio?: number;
  defaultYRatio?: number;
}

/**
 * Computes initial (x, y, pageNumber) strictly on the active visible `targetPage`,
 * snapping to `anchor` when that anchor belongs to `targetPage`, or placing cleanly
 * inside the visible region of `targetPage` so stamps never jump back to Page 1.
 */
export function computeStampPlacementOnPage(
  params: ComputeStampPlacementParams
): StampPlacementCoords {
  const {
    targetPage,
    viewportTopPx,
    viewportBottomPx,
    stampWidth,
    stampHeight,
    anchor,
    existingStamps = [],
    defaultXRatio = 0.58,
    defaultYRatio = 0.68,
  } = params;

  const safeW = Math.max(24, stampWidth || 150);
  const safeH = Math.max(24, stampHeight || 150);

  const minX = Math.round(targetPage.left + 16);
  const maxX = Math.round(targetPage.left + Math.max(16, targetPage.width - safeW - 16));
  const minY = Math.round(targetPage.top + 16);
  const maxY = Math.round(targetPage.top + Math.max(16, targetPage.height - safeH - 16));

  let x: number;
  let y: number;

  if (anchor) {
    x = clamp(Math.round(anchor.x), minX, maxX);
    y = clamp(Math.round(anchor.y), minY, maxY);
  } else {
    x = clamp(Math.round(targetPage.left + targetPage.width * defaultXRatio), minX, maxX);

    const canonicalY = clamp(
      Math.round(targetPage.top + (targetPage.height - safeH) * defaultYRatio),
      minY,
      maxY
    );

    const visTop = Number.isFinite(viewportTopPx) ? viewportTopPx : targetPage.top;
    const visBottom =
      Number.isFinite(viewportBottomPx) && viewportBottomPx > visTop
        ? viewportBottomPx
        : targetPage.top + targetPage.height;

    const visPageTop = Math.max(minY, Math.round(visTop + 24));
    const visPageBottom = Math.min(maxY, Math.round(visBottom - safeH - 24));

    if (canonicalY >= visPageTop && canonicalY <= visPageBottom) {
      y = canonicalY;
    } else if (visPageTop <= visPageBottom) {
      // Place squarely inside the visible portion of the current page
      y = clamp(
        Math.round(visPageTop + (visPageBottom - visPageTop) * 0.55),
        minY,
        maxY
      );
    } else {
      y = canonicalY;
    }
  }

  // Slight cascade offset if another stamp is already right on top of (x, y)
  for (let attempt = 0; attempt < 4; attempt++) {
    const collides = existingStamps.some(
      (s) => Math.abs(s.x - x) < 14 && Math.abs(s.y - y) < 14
    );
    if (!collides) break;
    x = clamp(x + 20, minX, maxX);
    y = clamp(y + 20, minY, maxY);
  }

  return {
    x,
    y,
    pageNumber: targetPage.pageIndex + 1,
  };
}

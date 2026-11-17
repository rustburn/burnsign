import type { PagingSealEdge, PlacedStamp, Seal } from '../types/index.ts';

export interface PageFrame {
  pageIndex: number;
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface AutoPagingSealParams {
  seal: Seal;
  pages: PageFrame[];
  edge?: PagingSealEdge;
  yRatio?: number; // 0.08 to 0.88 along usable page height (default 0.48)
  opacity?: number;
  groupId?: string;
  placedByUserId: string;
  placedByUserName: string;
  placedAt?: string;
  verificationCodeFactory?: (pageIndex: number) => string;
}

export interface AutoPagingSealResult {
  ok: boolean;
  reason?: string;
  groupId: string;
  totalPages: number;
  slices: PlacedStamp[];
}

export function clampYRatio(yRatio: number): number {
  if (!Number.isFinite(yRatio)) return 0.48;
  return Math.max(0.06, Math.min(0.9, yRatio));
}

/**
 * Generates virtual A4 page frames when a template/HTML document renders continuously without explicit section sheets.
 */
export function buildVirtualPageFrames(
  paperWidth: number,
  paperHeight: number,
  defaultPageHeight: number = 1123,
  gapPx: number = 0
): PageFrame[] {
  const safeW = Math.max(200, Math.round(paperWidth || 794));
  const safePageH = Math.max(400, Math.round(defaultPageHeight || Math.round(safeW * 1.414)));
  const safeTotalH = Math.max(safePageH, Math.round(paperHeight || safePageH));
  const count = Math.max(1, Math.ceil((safeTotalH - 24) / safePageH));

  const frames: PageFrame[] = [];
  for (let i = 0; i < count; i++) {
    const top = i * (safePageH + gapPx);
    const remaining = safeTotalH - i * safePageH;
    const height = i === count - 1 ? Math.max(300, Math.min(safePageH, remaining)) : safePageH;
    frames.push({
      pageIndex: i,
      left: 0,
      top,
      width: safeW,
      height,
    });
  }
  return frames;
}

/**
 * Splits a seal horizontally into N contiguous slices (one per page) flush against the right or left margin,
 * so placing all pages edge-to-edge reconstructs one complete authentic seal (全自动骑缝章).
 */
export function generatePagingSealSlices(params: AutoPagingSealParams): AutoPagingSealResult {
  const pages = [...(params.pages || [])]
    .filter((p) => p.width > 0 && p.height > 0)
    .sort((a, b) => a.pageIndex - b.pageIndex);

  if (pages.length < 2) {
    return {
      ok: false,
      reason: '当前文档仅检测到 1 页，跨页骑缝章至少需要 2 页文档',
      groupId: '',
      totalPages: pages.length,
      slices: [],
    };
  }

  const totalPages = pages.length;
  const edge: PagingSealEdge = params.edge === 'left' ? 'left' : 'right';
  const yRatio = clampYRatio(params.yRatio ?? 0.48);
  const opacity = typeof params.opacity === 'number' ? Math.max(0.2, Math.min(1, params.opacity)) : 0.95;
  const groupId = params.groupId || `paging-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const placedAt = params.placedAt || new Date().toLocaleString();

  // Keep full seal size balanced so even 10-page docs have legible slices
  const minFullWidthForPages = Math.min(220, Math.max(params.seal.defaultWidth || 155, totalPages * 12));
  const baseWidth = Math.max(60, params.seal.defaultWidth || 155);
  const aspect = baseWidth > 0 ? (params.seal.defaultHeight || baseWidth) / baseWidth : 1;
  const fullWidth = Math.max(baseWidth, minFullWidthForPages);
  const fullHeight = Math.max(48, Math.round(fullWidth * aspect));

  const slices: PlacedStamp[] = pages.map((page, i) => {
    const startRatio = Number((i / totalPages).toFixed(6));
    const endRatio = Number(((i + 1) / totalPages).toFixed(6));

    // Integer boundaries so adjacent slice widths sum exactly to fullWidth (min 4px visibility floor)
    const startPx = Math.round(startRatio * fullWidth);
    const endPx = Math.round(endRatio * fullWidth);
    const sliceWidth = Math.max(4, endPx - startPx);

    const x =
      edge === 'right'
        ? Math.round(page.left + page.width - sliceWidth)
        : Math.round(page.left);

    const usableY = Math.max(0, page.height - fullHeight);
    const y = Math.round(page.top + yRatio * usableY);

    const verificationCode = params.verificationCodeFactory
      ? params.verificationCodeFactory(i)
      : `QF-${groupId.slice(-6).toUpperCase()}-${i + 1}`;

    return {
      id: `${groupId}-p${i + 1}`,
      sealId: params.seal.id,
      sealName: params.seal.name,
      sealType: params.seal.type,
      imageUrl: params.seal.imageUrl,
      x,
      y,
      width: sliceWidth,
      height: fullHeight,
      rotation: 0,
      opacity,
      pageNumber: i + 1,
      placedByUserId: params.placedByUserId,
      placedByUserName: params.placedByUserName,
      placedAt,
      verificationCode,
      includeDateStamp: false,
      isSignature: false,
      pagingGroupId: groupId,
      pagingEdge: edge,
      pagingSliceIndex: i,
      pagingSliceTotal: totalPages,
      pagingSliceStartRatio: startRatio,
      pagingSliceEndRatio: endRatio,
      pagingYRatio: Number(yRatio.toFixed(4)),
    };
  });

  return {
    ok: true,
    groupId,
    totalPages,
    slices,
  };
}

/**
 * Reconstructs full seal width and current vertical ratio from any slice in a paging seal group.
 */
export function getPagingSliceMetrics(
  slice: PlacedStamp,
  pages: PageFrame[]
): {
  fullWidth: number;
  fullHeight: number;
  yRatio: number;
  edge: PagingSealEdge;
  totalPages: number;
} {
  const start = slice.pagingSliceStartRatio ?? 0;
  const end = slice.pagingSliceEndRatio ?? 1;
  const span = Math.max(0.01, end - start);
  const fullWidth = Math.max(40, Math.round(slice.width / span));
  const fullHeight = Math.max(40, Math.round(slice.height));
  const edge: PagingSealEdge = slice.pagingEdge === 'left' ? 'left' : 'right';
  const pageIdx = slice.pagingSliceIndex ?? Math.max(0, (slice.pageNumber || 1) - 1);
  const page = pages.find((p) => p.pageIndex === pageIdx) || pages[pageIdx] || pages[0];

  let yRatio =
    typeof slice.pagingYRatio === 'number' && Number.isFinite(slice.pagingYRatio)
      ? clampYRatio(slice.pagingYRatio)
      : 0.48;
  if (typeof slice.pagingYRatio !== 'number' && page && page.height > fullHeight) {
    yRatio = clampYRatio((slice.y - page.top) / (page.height - fullHeight));
  }

  return {
    fullWidth,
    fullHeight,
    yRatio,
    edge,
    totalPages: slice.pagingSliceTotal || Math.max(1, pages.length),
  };
}

/**
 * Synchronously updates all slices belonging to a paging seal group (vertical alignment, edge side, size, or opacity).
 */
export function realignPagingSealGroup(
  stamps: PlacedStamp[],
  groupId: string,
  pages: PageFrame[],
  updates: {
    edge?: PagingSealEdge;
    yRatio?: number;
    fullWidth?: number;
    fullHeight?: number;
    opacity?: number;
  }
): PlacedStamp[] {
  if (!groupId || pages.length === 0) return stamps;
  const sortedPages = [...pages].sort((a, b) => a.pageIndex - b.pageIndex);
  const sampleSlice = stamps.find((s) => s.pagingGroupId === groupId);
  if (!sampleSlice) return stamps;

  const currentMetrics = getPagingSliceMetrics(sampleSlice, sortedPages);
  const nextEdge: PagingSealEdge = updates.edge ?? currentMetrics.edge;
  const nextYRatio = clampYRatio(updates.yRatio ?? currentMetrics.yRatio);
  const nextFullWidth = Math.max(60, Math.round(updates.fullWidth ?? currentMetrics.fullWidth));
  const nextFullHeight = Math.max(40, Math.round(updates.fullHeight ?? currentMetrics.fullHeight));

  return stamps.map((s) => {
    if (s.pagingGroupId !== groupId) return s;

    const sliceIndex = s.pagingSliceIndex ?? Math.max(0, (s.pageNumber || 1) - 1);
    const total = s.pagingSliceTotal || sortedPages.length;
    const startRatio = s.pagingSliceStartRatio ?? Number((sliceIndex / total).toFixed(6));
    const endRatio = s.pagingSliceEndRatio ?? Number(((sliceIndex + 1) / total).toFixed(6));

    const startPx = Math.round(startRatio * nextFullWidth);
    const endPx = Math.round(endRatio * nextFullWidth);
    const sliceWidth = Math.max(4, endPx - startPx);

    const page = sortedPages[sliceIndex] || sortedPages[sortedPages.length - 1];
    const x =
      nextEdge === 'right'
        ? Math.round(page.left + page.width - sliceWidth)
        : Math.round(page.left);
    const usableY = Math.max(0, page.height - nextFullHeight);
    const y = Math.round(page.top + nextYRatio * usableY);

    return {
      ...s,
      x,
      y,
      width: sliceWidth,
      height: nextFullHeight,
      pagingEdge: nextEdge,
      pagingYRatio: Number(nextYRatio.toFixed(4)),
      opacity: typeof updates.opacity === 'number' ? updates.opacity : s.opacity,
    };
  });
}

/**
 * Removes all slices belonging to a paging seal group in one atomic action.
 */
export function removePagingSealGroup(stamps: PlacedStamp[], groupId: string): PlacedStamp[] {
  if (!groupId) return stamps;
  return stamps.filter((s) => s.pagingGroupId !== groupId);
}

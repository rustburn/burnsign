export interface RenderedPageBox {
  pageIndex: number;
  left: number;
  top: number;
  width: number;
  height: number;
  pdfWidthPt: number;
  pdfHeightPt: number;
}

export interface StampGeometryInput {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  opacity: number;
}

export interface PdfStampPlacement {
  pageIndex: number;
  x: number;
  y: number;
  width: number;
  height: number;
  rotationDegrees: number; // Counter-clockwise degrees expected by pdf-lib degrees()
  opacity: number;
}

/**
 * Maps a DOM stamp (top-left coordinates in CSS pixels relative to docPaperRef, CSS clockwise rotation)
 * onto every overlapping PDF page using PDF bottom-left point coordinates and center-preserving rotation math.
 */
export function mapStampToPdfPages(
  stamp: StampGeometryInput,
  pageBoxes: RenderedPageBox[]
): PdfStampPlacement[] {
  if (!pageBoxes || pageBoxes.length === 0) return [];

  const stampLeft = stamp.x;
  const stampTop = stamp.y;
  const stampRight = stamp.x + stamp.width;
  const stampBottom = stamp.y + stamp.height;

  const placements: PdfStampPlacement[] = [];

  for (const box of pageBoxes) {
    if (box.width <= 0 || box.height <= 0) continue;

    const boxRight = box.left + box.width;
    const boxBottom = box.top + box.height;

    const overlapsX = stampRight > box.left && stampLeft < boxRight;
    const overlapsY = stampBottom > box.top && stampTop < boxBottom;
    if (!overlapsX || !overlapsY) continue;

    const scaleX = box.pdfWidthPt / box.width;
    const scaleY = box.pdfHeightPt / box.height;

    const localLeftPx = stampLeft - box.left;
    const localTopPx = stampTop - box.top;

    const wPt = stamp.width * scaleX;
    const hPt = stamp.height * scaleY;

    // Unrotated bottom-left corner in PDF coordinates (origin at bottom-left)
    const x0 = localLeftPx * scaleX;
    const y0 = box.pdfHeightPt - (localTopPx + stamp.height) * scaleY;

    // Center in PDF points
    const cx = x0 + wPt / 2;
    const cy = y0 + hPt / 2;

    // CSS positive rotation is clockwise; pdf-lib degrees() is counter-clockwise
    const ccwDegrees = stamp.rotation ? -stamp.rotation : 0;
    const theta = (ccwDegrees * Math.PI) / 180;
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);

    // pdf-lib rotates around the bottom-left anchor (xDraw, yDraw);
    // solve for (xDraw, yDraw) so the rotated image center stays exact at (cx, cy).
    const xDraw = cx - ((wPt / 2) * cosT - (hPt / 2) * sinT);
    const yDraw = cy - ((wPt / 2) * sinT + (hPt / 2) * cosT);

    placements.push({
      pageIndex: box.pageIndex,
      x: Number(xDraw.toFixed(3)) || 0,
      y: Number(yDraw.toFixed(3)) || 0,
      width: Number(wPt.toFixed(3)) || 0,
      height: Number(hPt.toFixed(3)) || 0,
      rotationDegrees: ccwDegrees,
      opacity: typeof stamp.opacity === 'number' ? Math.max(0.05, Math.min(1, stamp.opacity)) : 1,
    });
  }

  return placements;
}

export interface PdfTextAnchor {
  pageIndex: number;
  text: string;
  x: number; // CSS px relative to paper container
  y: number; // CSS px relative to paper container
}

/**
 * Finds the best CSS coordinate anchor in rendered PDF text for Party B / Party A / Official Seal areas.
 */
export function findBestPdfAnchor(
  anchors: PdfTextAnchor[],
  role: 'partyB' | 'partyA',
  preferredPageIndex?: number
): PdfTextAnchor | null {
  if (!anchors || anchors.length === 0) return null;

  const scopedAnchors =
    typeof preferredPageIndex === 'number'
      ? anchors.filter((a) => a.pageIndex === preferredPageIndex)
      : anchors;
  if (scopedAnchors.length === 0) return null;

  if (role === 'partyB') {
    return (
      scopedAnchors.find(
        (a) =>
          (a.text.includes('乙方（盖章') ||
            a.text.includes('乙方(盖章') ||
            a.text.includes('乙方盖章') ||
            a.text.includes('乙方（待盖章') ||
            a.text.includes('公章：') ||
            a.text.includes('公章:')) &&
          !a.text.includes('甲方')
      ) ||
      scopedAnchors.find((a) => a.text.includes('盖章处') && !a.text.includes('甲方')) ||
      scopedAnchors.find((a) => a.text.includes('乙方') && (a.text.includes('章') || a.text.includes('签'))) ||
      null
    );
  }

  return (
    scopedAnchors.find(
      (a) =>
        (a.text.includes('甲方（盖章') ||
          a.text.includes('甲方(盖章') ||
          a.text.includes('甲方盖章') ||
          a.text.includes('甲方（签章')) &&
        !a.text.includes('乙方')
    ) ||
    scopedAnchors.find((a) => a.text.includes('甲方') && (a.text.includes('章') || a.text.includes('签'))) ||
    null
  );
}

import html2canvas from 'html2canvas-pro';
import { PDFDocument, degrees } from 'pdf-lib';
import type { DocumentItem, PlacedStamp } from '../types/index.ts';
import { base64ToUint8Array } from './documentParser.ts';
import {
  inferDocumentFileType,
  isValidPdfBuffer,
  resolveOfficeExtension,
} from './nativePdfEngine.ts';
import { mapStampToPdfPages, type RenderedPageBox } from './pdfStamperCore.ts';

export const MAX_SINGLE_PAGE_CANVAS_SIDE = 4096;
export const MISSING_ORIGINAL_FILE_ERROR = '原文件缺失，无法导出';

export interface VectorPdfExportContext {
  pdfBytes: Uint8Array;
  pageBoxes?: RenderedPageBox[];
}

export function computeSafeCanvasScale(
  width: number,
  height: number,
  preferredScale: number = 2,
  maxSide: number = MAX_SINGLE_PAGE_CANVAS_SIDE
): number {
  const safeW = Math.max(1, Number.isFinite(width) ? width : 1);
  const safeH = Math.max(1, Number.isFinite(height) ? height : 1);
  const maxDim = Math.max(safeW, safeH);
  const maxAllowed = maxSide / maxDim;
  return Math.max(0.25, Math.min(preferredScale, maxAllowed));
}

export async function buildPdfPageBoxesFromBytes(
  pdfBytes: Uint8Array
): Promise<RenderedPageBox[]> {
  const pdfDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  const pages = pdfDoc.getPages();
  const cssScale = 96 / 72;
  const pageDims = pages.map((page) => {
    const { width, height } = page.getSize();
    return {
      pdfWidthPt: width,
      pdfHeightPt: height,
      cssWidth: Math.round(width * cssScale),
      cssHeight: Math.round(height * cssScale),
    };
  });
  const maxWidth = pageDims.reduce((acc, p) => Math.max(acc, p.cssWidth), 0);
  let topOffset = 0;
  return pageDims.map((p, idx) => {
    const box: RenderedPageBox = {
      pageIndex: idx,
      left: Math.round((maxWidth - p.cssWidth) / 2),
      top: topOffset,
      width: p.cssWidth,
      height: p.cssHeight,
      pdfWidthPt: p.pdfWidthPt,
      pdfHeightPt: p.pdfHeightPt,
    };
    topOffset += p.cssHeight + 24;
    return box;
  });
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = src;
  });
}

/**
 * Rasterizes a placed seal or handwritten signature (plus optional date label) into crisp 4x PNG bytes
 * while making white/near-white background pixels transparent (mimicking mix-blend-mode: multiply).
 */
export async function renderStampToPngBytes(
  stamp: PlacedStamp
): Promise<{ pngBytes: Uint8Array; logicalWidth: number; logicalHeight: number }> {
  const scale = stamp.width < 12 ? 8 : 4;
  const hasDate = Boolean(stamp.includeDateStamp && stamp.dateStampText);
  const dateBlockHeight = hasDate ? 16 : 0;
  const logicalWidth = Math.max(1, Number(stamp.width.toFixed(2)));
  const logicalHeight = Math.max(1, Number((stamp.height + dateBlockHeight).toFixed(2)));

  const isPagingSlice =
    typeof stamp.pagingSliceStartRatio === 'number' &&
    typeof stamp.pagingSliceEndRatio === 'number' &&
    stamp.pagingSliceEndRatio > stamp.pagingSliceStartRatio;

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(logicalWidth * scale));
  canvas.height = Math.max(1, Math.round(logicalHeight * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('无法创建印章合成画布上下文');
  }

  ctx.clearRect(0, 0, canvas.width, canvas.height);

  const img = await loadImageElement(stamp.imageUrl);
  const natW = img.naturalWidth || Math.max(1, Math.round(stamp.width * scale));
  const natH = img.naturalHeight || Math.max(1, Math.round(stamp.height * scale));

  const knockOutNearWhite = (targetCanvas: HTMLCanvasElement, targetCtx: CanvasRenderingContext2D, targetH: number) => {
    const imgData = targetCtx.getImageData(0, 0, targetCanvas.width, Math.max(1, Math.ceil(targetH)));
    const data = imgData.data;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const a = data[i + 3];
      if (a > 0 && r > 240 && g > 240 && b > 240) {
        data[i + 3] = 0;
      }
    }
    targetCtx.putImageData(imgData, 0, 0);
  };

  if (isPagingSlice) {
    const startRatio = Math.max(0, Math.min(1, stamp.pagingSliceStartRatio!));
    const endRatio = Math.max(startRatio + 0.005, Math.min(1, stamp.pagingSliceEndRatio!));
    const span = endRatio - startRatio;
    const fullLogicalW =
      typeof stamp.pagingFullWidth === 'number' && Number.isFinite(stamp.pagingFullWidth) && stamp.pagingFullWidth > 0
        ? stamp.pagingFullWidth
        : Math.max(1, stamp.width / span);
    const fullLogicalH =
      typeof stamp.pagingFullHeight === 'number' && Number.isFinite(stamp.pagingFullHeight) && stamp.pagingFullHeight > 0
        ? stamp.pagingFullHeight
        : Math.max(1, stamp.height);
    const fullBoxW = Math.max(1, Math.round(fullLogicalW * scale));
    const fullBoxH = Math.max(1, Math.round(fullLogicalH * scale));

    const fullCanvas = document.createElement('canvas');
    fullCanvas.width = fullBoxW;
    fullCanvas.height = fullBoxH;
    const fullCtx = fullCanvas.getContext('2d');
    if (fullCtx) {
      const fitRatio = Math.min(fullBoxW / natW, fullBoxH / natH);
      const drawW = natW * fitRatio;
      const drawH = natH * fitRatio;
      const drawX = (fullBoxW - drawW) / 2;
      const drawY = (fullBoxH - drawH) / 2;
      fullCtx.drawImage(img, drawX, drawY, drawW, drawH);
      knockOutNearWhite(fullCanvas, fullCtx, fullBoxH);

      const sx = Math.max(0, startRatio * fullBoxW);
      const sw = Math.max(0.5, Math.min(fullBoxW - sx, span * fullBoxW));
      ctx.drawImage(fullCanvas, sx, 0, sw, fullBoxH, 0, 0, canvas.width, Math.max(1, Math.round(stamp.height * scale)));
    }
  } else {
    const boxW = stamp.width * scale;
    const boxH = stamp.height * scale;

    // Match CSS object-contain inside (width x height)
    const fitRatio = Math.min(boxW / natW, boxH / natH);
    const drawW = natW * fitRatio;
    const drawH = natH * fitRatio;
    const drawX = (boxW - drawW) / 2;
    const drawY = (boxH - drawH) / 2;

    ctx.drawImage(img, drawX, drawY, drawW, drawH);
    knockOutNearWhite(canvas, ctx, boxH);
  }

  if (hasDate && stamp.dateStampText) {
    ctx.save();
    ctx.fillStyle = '#b91c1c';
    ctx.font = `bold ${10 * scale}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      stamp.dateStampText,
      (logicalWidth * scale) / 2,
      (stamp.height + dateBlockHeight / 2) * scale
    );
    ctx.restore();
  }

  const dataUrl = canvas.toDataURL('image/png');
  const base64 = dataUrl.split(',')[1];
  return {
    pngBytes: base64ToUint8Array(base64),
    logicalWidth,
    logicalHeight,
  };
}

/**
 * Vector-stamps an authentic PDF (from LibreOffice conversion or direct PDF upload) using pdf-lib,
 * preserving 100% vector document text, tables, fonts, and sharp outlines.
 */
export async function exportStampedPdfVector(
  pdfBytes: Uint8Array,
  stamps: PlacedStamp[],
  pageBoxes: RenderedPageBox[]
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  const pages = pdfDoc.getPages();
  const effectiveBoxes =
    Array.isArray(pageBoxes) && pageBoxes.length > 0
      ? pageBoxes
      : await buildPdfPageBoxesFromBytes(pdfBytes);

  for (const stamp of stamps) {
    const { pngBytes, logicalWidth, logicalHeight } = await renderStampToPngBytes(stamp);
    const embeddedPng = await pdfDoc.embedPng(pngBytes);
    const placements = mapStampToPdfPages(
      {
        x: stamp.x,
        y: stamp.y,
        width: logicalWidth,
        height: logicalHeight,
        rotation: stamp.rotation,
        opacity: stamp.opacity,
      },
      effectiveBoxes
    );

    for (const p of placements) {
      const targetPage = pages[p.pageIndex];
      if (!targetPage) continue;
      targetPage.drawImage(embeddedPng, {
        x: p.x,
        y: p.y,
        width: p.width,
        height: p.height,
        rotate: degrees(p.rotationDegrees),
        opacity: p.opacity,
      });
    }
  }

  return await pdfDoc.save();
}

/**
 * Resolves original PDF bytes for vector stamping:
 * 1) Uses in-memory vectorPdfContext.pdfBytes when valid
 * 2) Falls back to doc.rawFileBase64 or re-fetches doc.fileUrl / storedFileName from server
 * 3) Converts Office source bytes via /api/office-to-pdf when needed
 * Returns null if original PDF bytes cannot be obtained.
 */
export async function resolveOriginalPdfBytesForExport(
  doc: DocumentItem,
  vectorPdfContext?: VectorPdfExportContext | null,
  fetcher: typeof fetch = fetch
): Promise<Uint8Array | null> {
  if (
    vectorPdfContext?.pdfBytes &&
    vectorPdfContext.pdfBytes.length > 0 &&
    isValidPdfBuffer(vectorPdfContext.pdfBytes)
  ) {
    return vectorPdfContext.pdfBytes;
  }

  let rawBytes: Uint8Array | null = null;
  if (typeof doc.rawFileBase64 === 'string' && doc.rawFileBase64.trim().length > 0) {
    const decoded = base64ToUint8Array(doc.rawFileBase64);
    if (decoded.length > 0) {
      rawBytes = decoded;
    }
  }

  if (!rawBytes) {
    const targetUrl =
      doc.fileUrl ||
      (doc.storedFileName ? `/api/files/documents/${encodeURIComponent(doc.storedFileName)}` : '');
    if (targetUrl) {
      try {
        const resp = await fetcher(targetUrl, { credentials: 'same-origin' });
        if (resp.ok) {
          const arr = await resp.arrayBuffer();
          if (arr.byteLength > 0) {
            rawBytes = new Uint8Array(arr);
          }
        }
      } catch {
        rawBytes = null;
      }
    }
  }

  if (!rawBytes || rawBytes.length === 0) {
    return null;
  }

  if (isValidPdfBuffer(rawBytes)) {
    return rawBytes;
  }

  const docType = inferDocumentFileType(doc.fileType, doc.fileName || doc.title);
  if (docType === 'docx' || docType === 'xlsx') {
    try {
      const ext = resolveOfficeExtension({
        fileName: doc.fileName || doc.title,
        explicitExt: docType === 'xlsx' ? 'xlsx' : 'docx',
        buffer: rawBytes,
      });
      const rawBuffer = rawBytes.buffer.slice(
        rawBytes.byteOffset,
        rawBytes.byteOffset + rawBytes.byteLength
      ) as ArrayBuffer;
      const resp = await fetcher('/api/office-to-pdf', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/octet-stream',
          'X-Office-Ext': ext,
          'X-Source-Filename': encodeURIComponent(doc.fileName || doc.title || ''),
        },
        body: rawBuffer,
      });
      if (resp.ok) {
        const pdfArr = await resp.arrayBuffer();
        const converted = new Uint8Array(pdfArr);
        if (converted.length > 0 && isValidPdfBuffer(converted)) {
          return converted;
        }
      }
    } catch {
      return null;
    }
  }

  return null;
}

/**
 * Triggers browser file download from a Blob
 */
export function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, 1500);
}

interface PageCaptureRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Captures a single page region of the paper element using html2canvas-pro,
 * strictly enforcing single-page canvas dimensions <= 4096px on every side.
 */
async function captureSinglePageRegion(
  paperElement: HTMLElement,
  rect: PageCaptureRect
): Promise<HTMLCanvasElement> {
  const safeScale = computeSafeCanvasScale(
    rect.width,
    rect.height,
    2,
    MAX_SINGLE_PAGE_CANVAS_SIDE
  );

  const canvas = await html2canvas(paperElement, {
    scale: safeScale,
    useCORS: true,
    allowTaint: true,
    backgroundColor: '#ffffff',
    logging: false,
    scrollX: 0,
    scrollY: 0,
    x: rect.x,
    y: rect.y,
    width: rect.width,
    height: rect.height,
    windowWidth: Math.max(window.innerWidth || 1440, 1440),
    windowHeight: Math.max(window.innerHeight || 1040, 1040),
    onclone: (_clonedDoc, clonedElement) => {
      clonedElement.style.transform = 'none';
      clonedElement.style.boxShadow = 'none';
      clonedElement.style.margin = '0 auto';
      clonedElement.style.transition = 'none';

      const clonedSections = clonedElement.querySelectorAll('section.docx, .pdf-page-sheet');
      clonedSections.forEach((s) => {
        (s as HTMLElement).style.boxShadow = 'none';
        (s as HTMLElement).style.border = 'none';
        (s as HTMLElement).style.outline = 'none';
      });
    },
    ignoreElements: (element) => {
      return (
        element.hasAttribute('data-export-ignore') ||
        element.classList.contains('export-ignore') ||
        element.getAttribute('data-html2canvas-ignore') === 'true'
      );
    },
  });

  if (canvas.width > MAX_SINGLE_PAGE_CANVAS_SIDE || canvas.height > MAX_SINGLE_PAGE_CANVAS_SIDE) {
    const downScale = Math.min(
      MAX_SINGLE_PAGE_CANVAS_SIDE / canvas.width,
      MAX_SINGLE_PAGE_CANVAS_SIDE / canvas.height
    );
    const bounded = document.createElement('canvas');
    bounded.width = Math.max(1, Math.min(MAX_SINGLE_PAGE_CANVAS_SIDE, Math.floor(canvas.width * downScale)));
    bounded.height = Math.max(1, Math.min(MAX_SINGLE_PAGE_CANVAS_SIDE, Math.floor(canvas.height * downScale)));
    const bctx = bounded.getContext('2d');
    if (bctx) {
      bctx.fillStyle = '#ffffff';
      bctx.fillRect(0, 0, bounded.width, bounded.height);
      bctx.drawImage(canvas, 0, 0, bounded.width, bounded.height);
      return bounded;
    }
  }

  return canvas;
}

/**
 * Captures every page of paperElement individually into separate PNG canvases (max 4096px per side).
 */
export async function capturePagesToCanvases(
  paperElement: HTMLElement
): Promise<HTMLCanvasElement[]> {
  const origTransform = paperElement.style.transform;
  const origBoxShadow = paperElement.style.boxShadow;
  const origTransition = paperElement.style.transition;

  try {
    paperElement.style.transform = 'none';
    paperElement.style.boxShadow = 'none';
    paperElement.style.transition = 'none';

    await new Promise((resolve) => setTimeout(resolve, 80));

    const paperRect = paperElement.getBoundingClientRect();
    const sections = Array.from(
      paperElement.querySelectorAll('section.docx, .pdf-page-sheet')
    ) as HTMLElement[];

    const pageRects: PageCaptureRect[] = [];
    if (sections.length > 0) {
      for (const section of sections) {
        const secRect = section.getBoundingClientRect();
        pageRects.push({
          x: Math.max(0, Math.round(secRect.left - paperRect.left)),
          y: Math.max(0, Math.round(secRect.top - paperRect.top)),
          width: Math.max(1, Math.round(secRect.width || section.offsetWidth || 794)),
          height: Math.max(1, Math.round(secRect.height || section.offsetHeight || 1123)),
        });
      }
    } else {
      const paperWidth = Math.max(1, paperElement.offsetWidth || 794);
      const paperHeight = Math.max(1, paperElement.offsetHeight || 1123);
      const pageHeightPx = Math.max(1, Math.round(paperWidth * 1.414));
      if (paperHeight <= pageHeightPx * 1.08) {
        pageRects.push({ x: 0, y: 0, width: paperWidth, height: paperHeight });
      } else {
        const totalPages = Math.ceil(paperHeight / pageHeightPx);
        for (let p = 0; p < totalPages; p++) {
          const y = p * pageHeightPx;
          const h = Math.min(pageHeightPx, paperHeight - y);
          if (h > 0) {
            pageRects.push({ x: 0, y, width: paperWidth, height: h });
          }
        }
      }
    }

    const canvases: HTMLCanvasElement[] = [];
    for (const rect of pageRects) {
      const pageCanvas = await captureSinglePageRegion(paperElement, rect);
      canvases.push(pageCanvas);
    }
    return canvases;
  } finally {
    paperElement.style.transform = origTransform;
    paperElement.style.boxShadow = origBoxShadow;
    paperElement.style.transition = origTransition;
  }
}

/**
 * Exports authentic Word (.docx) document with matching OpenXML specification
 */
export async function exportStampedWordDocx(doc: DocumentItem): Promise<{ success: boolean; filename: string }> {
  if (!doc.rawFileBase64) {
    throw new Error('未检测到原始 Word (.docx) 二进制内容，无法直接导出');
  }

  const bytes = base64ToUint8Array(doc.rawFileBase64);
  const blob = new Blob([bytes.buffer as ArrayBuffer], {
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });

  const safeDocTitle = (doc.title || '合同文档').replace(/\.[^/.]+$/, '');
  const timestamp = new Date().toISOString().slice(0, 10);
  const filename = `已盖章_${safeDocTitle}_${timestamp}.docx`;

  triggerBlobDownload(blob, filename);
  return { success: true, filename };
}

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error('Canvas toBlob 生成失败'));
        return;
      }
      resolve(blob);
    }, 'image/png');
  });
}

/**
 * Main export function:
 * - PDF export strictly uses original PDF bytes + pdf-lib vector stamping (never html2canvas long-image slicing).
 *   If original bytes are unavailable even after fetching fileUrl, throws "原文件缺失，无法导出".
 * - PNG export captures each page individually with canvas side strictly <= 4096px.
 */
export async function exportStampedDocument(
  doc: DocumentItem,
  stamps: PlacedStamp[],
  paperElement: HTMLElement | null,
  format: 'pdf' | 'png' = 'pdf',
  vectorPdfContext?: VectorPdfExportContext | null
): Promise<{ success: boolean; filename: string }> {
  const safeDocTitle = (doc.title || '合同文档').replace(/\.[^/.]+$/, '');
  const timestamp = new Date().toISOString().slice(0, 10);

  if (format === 'pdf') {
    const pdfBytes = await resolveOriginalPdfBytesForExport(doc, vectorPdfContext);
    if (!pdfBytes || pdfBytes.length === 0) {
      throw new Error(MISSING_ORIGINAL_FILE_ERROR);
    }

    const providedBoxes = vectorPdfContext?.pageBoxes;
    const pageBoxes =
      Array.isArray(providedBoxes) && providedBoxes.length > 0
        ? providedBoxes
        : await buildPdfPageBoxesFromBytes(pdfBytes);

    const stampedPdfBytes = await exportStampedPdfVector(pdfBytes, stamps, pageBoxes);
    const pdfBlob = new Blob([stampedPdfBytes.buffer as ArrayBuffer], {
      type: 'application/pdf',
    });
    const filename = `已盖章_${safeDocTitle}_${timestamp}.pdf`;
    triggerBlobDownload(pdfBlob, filename);
    return { success: true, filename };
  }

  // PNG export: per-page capture with strict <= 4096px canvas side limit
  if (!paperElement) {
    throw new Error('未检测到合同页面DOM节点，无法导出');
  }

  const pageCanvases = await capturePagesToCanvases(paperElement);
  if (pageCanvases.length === 0) {
    throw new Error('未检测到可导出的合同页面');
  }

  if (pageCanvases.length === 1) {
    const blob = await canvasToPngBlob(pageCanvases[0]);
    const filename = `已盖章_${safeDocTitle}_${timestamp}.png`;
    triggerBlobDownload(blob, filename);
    return { success: true, filename };
  }

  let firstFilename = `已盖章_${safeDocTitle}_${timestamp}_第1页.png`;
  for (let i = 0; i < pageCanvases.length; i++) {
    const blob = await canvasToPngBlob(pageCanvases[i]);
    const pageFilename = `已盖章_${safeDocTitle}_${timestamp}_第${i + 1}页.png`;
    if (i === 0) firstFilename = pageFilename;
    triggerBlobDownload(blob, pageFilename);
    if (i < pageCanvases.length - 1) {
      await new Promise((r) => setTimeout(r, 150));
    }
  }
  return { success: true, filename: `${firstFilename} 等 ${pageCanvases.length} 页` };
}

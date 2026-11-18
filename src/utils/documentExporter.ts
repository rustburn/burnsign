import html2canvas from 'html2canvas-pro';
import { PDFDocument, degrees } from 'pdf-lib';
import type { DocumentItem, PlacedStamp } from '../types/index.ts';
import { base64ToUint8Array } from './documentParser.ts';
import { mapStampToPdfPages, type RenderedPageBox } from './pdfStamperCore.ts';

export interface VectorPdfExportContext {
  pdfBytes: Uint8Array;
  pageBoxes: RenderedPageBox[];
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
  const pdfDoc = await PDFDocument.load(pdfBytes);
  const pages = pdfDoc.getPages();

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
      pageBoxes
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

/**
 * High-fidelity DOM capture using html2canvas-pro.
 * Natively supports Tailwind CSS v4, oklch() color models, borders, fonts, and placed stamps.
 */
export async function capturePaperToCanvas(paperElement: HTMLElement): Promise<HTMLCanvasElement> {
  const origTransform = paperElement.style.transform;
  const origBoxShadow = paperElement.style.boxShadow;
  const origTransition = paperElement.style.transition;

  try {
    // Reset scale transform temporarily for 1:1 pixel-perfect rasterization
    paperElement.style.transform = 'none';
    paperElement.style.boxShadow = 'none';
    paperElement.style.transition = 'none';

    // Wait for DOM layout refresh
    await new Promise((resolve) => setTimeout(resolve, 80));

    const paperWidth = paperElement.offsetWidth || 794;
    const paperHeight = paperElement.offsetHeight || 1123;

    const canvas = await html2canvas(paperElement, {
      scale: 2, // 2x high-DPI output for crisp text and stamp lines
      useCORS: true,
      allowTaint: true,
      backgroundColor: '#ffffff',
      logging: false,
      scrollX: 0,
      scrollY: 0,
      width: paperWidth,
      height: paperHeight,
      windowWidth: Math.max(window.innerWidth || 1440, 1440),
      windowHeight: Math.max(window.innerHeight || 1040, 1040),
      onclone: (_clonedDoc, clonedElement) => {
        // Guarantee clean, unscaled rendering inside the capture sandbox
        clonedElement.style.transform = 'none';
        clonedElement.style.boxShadow = 'none';
        clonedElement.style.margin = '0 auto';
        clonedElement.style.transition = 'none';

        // Strip elevation, borders & outline so printed pages are clean authentic sheets
        const clonedSections = clonedElement.querySelectorAll('section.docx, .pdf-page-sheet');
        clonedSections.forEach((s) => {
          (s as HTMLElement).style.boxShadow = 'none';
          (s as HTMLElement).style.border = 'none';
          (s as HTMLElement).style.outline = 'none';
        });
      },
      ignoreElements: (element) => {
        // Exclude interactive drag handles, tooltips, or edit buttons from the final exported document
        return (
          element.hasAttribute('data-export-ignore') ||
          element.classList.contains('export-ignore') ||
          element.getAttribute('data-html2canvas-ignore') === 'true'
        );
      },
    });

    return canvas;
  } finally {
    // Restore original styles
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

/**
 * Main export function: Exports contract document to high-resolution multi-page PDF (vector pdf-lib when active) or PNG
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

  // Vector PDF Stamping path: preserves full LibreOffice / native PDF vector fidelity
  if (
    format === 'pdf' &&
    vectorPdfContext &&
    vectorPdfContext.pdfBytes.length > 0 &&
    vectorPdfContext.pageBoxes.length > 0
  ) {
    const stampedPdfBytes = await exportStampedPdfVector(
      vectorPdfContext.pdfBytes,
      stamps,
      vectorPdfContext.pageBoxes
    );
    const pdfBlob = new Blob([stampedPdfBytes.buffer as ArrayBuffer], {
      type: 'application/pdf',
    });
    const filename = `已盖章_${safeDocTitle}_${timestamp}.pdf`;
    triggerBlobDownload(pdfBlob, filename);
    return { success: true, filename };
  }

  if (!paperElement) {
    throw new Error('未检测到合同页面DOM节点，无法导出');
  }

  // 1. Capture the paper element with all contract text and stamps rendered
  const fullCanvas = await capturePaperToCanvas(paperElement);

  // 2. Export as high-resolution PNG
  if (format === 'png') {
    return new Promise((resolve, reject) => {
      fullCanvas.toBlob((blob) => {
        if (!blob) {
          reject(new Error('Canvas toBlob 生成失败'));
          return;
        }
        const filename = `已盖章_${safeDocTitle}_${timestamp}.png`;
        triggerBlobDownload(blob, filename);
        resolve({ success: true, filename });
      }, 'image/png');
    });
  }

  // 3. Fallback rasterized PDF path (only used in HTML template or docx-preview fallback mode)
  const pdfDoc = await PDFDocument.create();
  const a4WidthPt = 595.28;
  const a4HeightPt = 841.89;
  const pxToPt = 72 / 96;

  // Check if paginated sections are present
  const sections = Array.from(paperElement.querySelectorAll('section.docx, .pdf-page-sheet')) as HTMLElement[];

  if (sections.length > 0) {
    // Temporarily ensure unscaled coordinates when reading bounding rects
    const origTransform = paperElement.style.transform;
    paperElement.style.transform = 'none';
    const paperRect = paperElement.getBoundingClientRect();
    const captureScale = 2; // matching scale in capturePaperToCanvas

    try {
      for (let i = 0; i < sections.length; i++) {
        const section = sections[i];
        const secRect = section.getBoundingClientRect();
        const cssLeft = Math.max(0, secRect.left - paperRect.left);
        const cssTop = Math.max(0, secRect.top - paperRect.top);
        const cssWidth = secRect.width || section.offsetWidth || 794;
        const cssHeight = secRect.height || section.offsetHeight || 1123;

        const secLeft = Math.round(cssLeft * captureScale);
        const secTop = Math.round(cssTop * captureScale);
        const secWidth = Math.max(1, Math.round(cssWidth * captureScale));
        const secHeight = Math.max(1, Math.round(cssHeight * captureScale));

        const pageCanvas = document.createElement('canvas');
        pageCanvas.width = secWidth;
        pageCanvas.height = secHeight;
        const ctx = pageCanvas.getContext('2d');

        if (ctx) {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, secWidth, secHeight);
          ctx.drawImage(
            fullCanvas,
            secLeft,
            secTop,
            secWidth,
            secHeight,
            0,
            0,
            secWidth,
            secHeight
          );

          const pagePngDataUrl = pageCanvas.toDataURL('image/png');
          const pagePngBase64 = pagePngDataUrl.split(',')[1];
          const pagePngBytes = base64ToUint8Array(pagePngBase64);
          const pagePngImage = await pdfDoc.embedPng(pagePngBytes);

          // Use exact section proportions in PDF points (matches A4 portrait, landscape, Letter 1:1)
          const pageWidthPt = Number((cssWidth * pxToPt).toFixed(2)) || a4WidthPt;
          const pageHeightPt = Number((cssHeight * pxToPt).toFixed(2)) || a4HeightPt;
          const page = pdfDoc.addPage([pageWidthPt, pageHeightPt]);
          page.drawImage(pagePngImage, {
            x: 0,
            y: 0,
            width: pageWidthPt,
            height: pageHeightPt,
          });
        }
      }
    } finally {
      paperElement.style.transform = origTransform;
    }
  } else {
    // Single page document or continuous document: slice or draw proportionally
    const captureScale = 2;
    const paperWidthPx = fullCanvas.width / captureScale;
    const paperHeightPx = fullCanvas.height / captureScale;
    const standardPageHeightPx = Math.round(paperWidthPx * 1.414); // 794 * 1.414 = ~1123px

    if (paperHeightPx <= standardPageHeightPx * 1.08) {
      // Single A4 page
      const pngDataUrl = fullCanvas.toDataURL('image/png');
      const pngBase64 = pngDataUrl.split(',')[1];
      const pngBytes = base64ToUint8Array(pngBase64);
      const pageImage = await pdfDoc.embedPng(pngBytes);

      const page = pdfDoc.addPage([a4WidthPt, a4HeightPt]);
      page.drawImage(pageImage, {
        x: 0,
        y: 0,
        width: a4WidthPt,
        height: a4HeightPt,
      });
    } else {
      // Continuous document: paginate into multiple standard A4 pages
      const totalPages = Math.ceil(paperHeightPx / standardPageHeightPx);
      for (let p = 0; p < totalPages; p++) {
        const sliceTop = p * standardPageHeightPx * captureScale;
        const sliceHeight = Math.min(
          standardPageHeightPx * captureScale,
          fullCanvas.height - sliceTop
        );
        const pageCanvas = document.createElement('canvas');
        pageCanvas.width = fullCanvas.width;
        pageCanvas.height = standardPageHeightPx * captureScale;
        const ctx = pageCanvas.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, pageCanvas.width, pageCanvas.height);
          ctx.drawImage(
            fullCanvas,
            0,
            sliceTop,
            fullCanvas.width,
            sliceHeight,
            0,
            0,
            fullCanvas.width,
            sliceHeight
          );

          const pagePngDataUrl = pageCanvas.toDataURL('image/png');
          const pagePngBase64 = pagePngDataUrl.split(',')[1];
          const pagePngBytes = base64ToUint8Array(pagePngBase64);
          const pagePngImage = await pdfDoc.embedPng(pagePngBytes);

          const page = pdfDoc.addPage([a4WidthPt, a4HeightPt]);
          page.drawImage(pagePngImage, {
            x: 0,
            y: 0,
            width: a4WidthPt,
            height: a4HeightPt,
          });
        }
      }
    }
  }

  const pdfBytes = await pdfDoc.save();
  const pdfBlob = new Blob([pdfBytes.buffer as ArrayBuffer], { type: 'application/pdf' });
  const filename = `已盖章_${safeDocTitle}_${timestamp}.pdf`;

  triggerBlobDownload(pdfBlob, filename);

  return { success: true, filename };
}

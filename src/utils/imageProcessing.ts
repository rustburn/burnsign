/**
 * Image processing utilities for seal upload, A4 white-paper background removal,
 * automatic tight cropping, and PDF scan rasterization.
 */
import {
  extractTransparentSealRgba,
  type SealCropBox,
  type SealExtractionMode,
} from './sealExtractorCore.ts';

export type { SealExtractionMode, SealCropBox };

export interface BackgroundRemovalOptions {
  tolerance: number; // 0 to 100
  boostRed: boolean;
  featherEdges: boolean;
  autoCrop?: boolean;
  mode?: SealExtractionMode;
  maxSourceDim?: number;
  maxOutputDim?: number;
}

export interface ProcessedSealResult {
  dataUrl: string;
  width: number;
  height: number;
  originalWidth: number;
  originalHeight: number;
  cropBox: SealCropBox;
  foregroundPixels: number;
  wasCropped: boolean;
}

const DEFAULT_REMOVAL_OPTIONS: Required<BackgroundRemovalOptions> = {
  tolerance: 45,
  boostRed: true,
  featherEdges: true,
  autoCrop: true,
  mode: 'red-ink',
  maxSourceDim: 1800,
  maxOutputDim: 640,
};

/**
 * Processes an uploaded seal photo / A4 paper scan into a tightly cropped RGBA transparent PNG.
 */
export async function processSealImageDetailed(
  imageSource: string,
  options: Partial<BackgroundRemovalOptions> = {}
): Promise<ProcessedSealResult> {
  const opts: Required<BackgroundRemovalOptions> = {
    ...DEFAULT_REMOVAL_OPTIONS,
    ...options,
  };

  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const originalWidth = img.naturalWidth || img.width;
      const originalHeight = img.naturalHeight || img.height;

      if (!originalWidth || !originalHeight) {
        resolve({
          dataUrl: imageSource,
          width: 0,
          height: 0,
          originalWidth: 0,
          originalHeight: 0,
          cropBox: { x: 0, y: 0, width: 0, height: 0 },
          foregroundPixels: 0,
          wasCropped: false,
        });
        return;
      }

      // Downscale giant camera photos / 600DPI A4 scans for responsive canvas processing
      const maxDim = Math.max(originalWidth, originalHeight);
      const scale = maxDim > opts.maxSourceDim ? opts.maxSourceDim / maxDim : 1;
      const srcW = Math.max(1, Math.round(originalWidth * scale));
      const srcH = Math.max(1, Math.round(originalHeight * scale));

      const srcCanvas = document.createElement('canvas');
      srcCanvas.width = srcW;
      srcCanvas.height = srcH;
      const srcCtx = srcCanvas.getContext('2d', { willReadFrequently: true });
      if (!srcCtx) {
        resolve({
          dataUrl: imageSource,
          width: originalWidth,
          height: originalHeight,
          originalWidth,
          originalHeight,
          cropBox: { x: 0, y: 0, width: originalWidth, height: originalHeight },
          foregroundPixels: originalWidth * originalHeight,
          wasCropped: false,
        });
        return;
      }

      // Fill transparent background first in case source is PNG/SVG, then draw image
      srcCtx.clearRect(0, 0, srcW, srcH);
      srcCtx.drawImage(img, 0, 0, srcW, srcH);

      const imgData = srcCtx.getImageData(0, 0, srcW, srcH);
      const extracted = extractTransparentSealRgba(imgData.data, srcW, srcH, {
        tolerance: opts.tolerance,
        boostRed: opts.boostRed,
        featherEdges: opts.featherEdges,
        autoCrop: opts.autoCrop,
        mode: opts.mode,
      });

      const outCanvas = document.createElement('canvas');
      outCanvas.width = extracted.width;
      outCanvas.height = extracted.height;
      const outCtx = outCanvas.getContext('2d');
      if (!outCtx) {
        resolve({
          dataUrl: imageSource,
          width: originalWidth,
          height: originalHeight,
          originalWidth,
          originalHeight,
          cropBox: { x: 0, y: 0, width: originalWidth, height: originalHeight },
          foregroundPixels: extracted.foregroundPixels,
          wasCropped: false,
        });
        return;
      }

      const safePixels = new Uint8ClampedArray(extracted.data);
      outCtx.putImageData(new ImageData(safePixels, extracted.width, extracted.height), 0, 0);

      // Cap final PNG dimensions so Firestore documents stay compact (< 1MB) while remaining crisp
      const extractedMax = Math.max(extracted.width, extracted.height);
      let finalCanvas = outCanvas;
      let finalW = extracted.width;
      let finalH = extracted.height;

      if (extractedMax > opts.maxOutputDim) {
        const outScale = opts.maxOutputDim / extractedMax;
        finalW = Math.max(1, Math.round(extracted.width * outScale));
        finalH = Math.max(1, Math.round(extracted.height * outScale));
        const scaledCanvas = document.createElement('canvas');
        scaledCanvas.width = finalW;
        scaledCanvas.height = finalH;
        const scaledCtx = scaledCanvas.getContext('2d');
        if (scaledCtx) {
          scaledCtx.imageSmoothingEnabled = true;
          scaledCtx.imageSmoothingQuality = 'high';
          scaledCtx.drawImage(outCanvas, 0, 0, finalW, finalH);
          finalCanvas = scaledCanvas;
        }
      }

      let finalDataUrl = finalCanvas.toDataURL('image/png');
      while (finalDataUrl.length > 700_000 && Math.max(finalW, finalH) > 200) {
        finalW = Math.max(120, Math.round(finalW * 0.78));
        finalH = Math.max(120, Math.round(finalH * 0.78));
        const compactCanvas = document.createElement('canvas');
        compactCanvas.width = finalW;
        compactCanvas.height = finalH;
        const compactCtx = compactCanvas.getContext('2d');
        if (!compactCtx) break;
        compactCtx.imageSmoothingEnabled = true;
        compactCtx.imageSmoothingQuality = 'high';
        compactCtx.drawImage(finalCanvas, 0, 0, finalW, finalH);
        finalCanvas = compactCanvas;
        finalDataUrl = finalCanvas.toDataURL('image/png');
      }

      const wasCropped = extracted.width < srcW || extracted.height < srcH;
      const invScale = scale > 0 ? 1 / scale : 1;

      resolve({
        dataUrl: finalDataUrl,
        width: finalW,
        height: finalH,
        originalWidth,
        originalHeight,
        cropBox: {
          x: Math.round(extracted.cropBox.x * invScale),
          y: Math.round(extracted.cropBox.y * invScale),
          width: Math.round(extracted.cropBox.width * invScale),
          height: Math.round(extracted.cropBox.height * invScale),
        },
        foregroundPixels: extracted.foregroundPixels,
        wasCropped,
      });
    };

    img.onerror = () => {
      reject(new Error('Failed to load image for background removal'));
    };

    img.src = imageSource;
  });
}

/**
 * Backward-compatible wrapper returning a transparent RGBA PNG data URL.
 */
export async function removeWhiteBackground(
  imageSource: string,
  options: Partial<BackgroundRemovalOptions> = {}
): Promise<string> {
  const result = await processSealImageDetailed(imageSource, options);
  return result.dataUrl;
}

/**
 * Rasterizes page 1 of an uploaded A4 PDF scan into a clean PNG data URL for seal extraction.
 */
export async function renderPdfFirstPageToDataUrl(file: File): Promise<string> {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';

  const buffer = new Uint8Array(await file.arrayBuffer());
  const loadingTask = pdfjs.getDocument({ data: buffer });
  const pdf = await loadingTask.promise;

  try {
    const page = await pdf.getPage(1);
    const baseViewport = page.getViewport({ scale: 1 });
    const longestSide = Math.max(baseViewport.width, baseViewport.height, 1);
    const scale = Math.min(2.6, Math.max(1.5, 1600 / longestSide));
    const viewport = page.getViewport({ scale });

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('无法初始化 PDF 渲染画布');
    }

    // Paint white paper base before rendering PDF page
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({
      canvas,
      canvasContext: ctx,
      viewport,
    }).promise;

    return canvas.toDataURL('image/png');
  } finally {
    await pdf.cleanup?.().catch(() => undefined);
    await loadingTask.destroy().catch(() => undefined);
  }
}

/**
 * Reads a File object as Data URL
 */
export function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(new Error('Failed to read file'));
    reader.readAsDataURL(file);
  });
}

/**
 * Pure RGBA seal extraction & A4 white-paper auto-crop utilities (zero DOM dependency).
 */

export type SealExtractionMode = 'red-ink' | 'neutral-bg';

export interface SealExtractionOptions {
  tolerance: number; // 0 to 100
  boostRed: boolean;
  featherEdges: boolean;
  autoCrop: boolean;
  mode: SealExtractionMode;
  cropPaddingPx?: number;
}

export interface SealCropBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SealExtractionResult {
  width: number;
  height: number;
  data: Uint8ClampedArray;
  cropBox: SealCropBox;
  foregroundPixels: number;
}

const DEFAULT_OPTIONS: SealExtractionOptions = {
  tolerance: 45,
  boostRed: true,
  featherEdges: true,
  autoCrop: true,
  mode: 'red-ink',
  cropPaddingPx: 6,
};

/**
 * Removes A4 white/off-white/shadowed paper background (and optionally dark printed text in 'red-ink' mode),
 * produces a true RGBA transparent alpha channel, and tightly auto-crops around the extracted stamp.
 */
export function extractTransparentSealRgba(
  sourceData: Uint8ClampedArray,
  width: number,
  height: number,
  partialOptions: Partial<SealExtractionOptions> = {}
): SealExtractionResult {
  const opts: SealExtractionOptions = { ...DEFAULT_OPTIONS, ...partialOptions };
  const out = new Uint8ClampedArray(sourceData);
  const tol = Math.max(0, Math.min(100, opts.tolerance));

  // Thresholds calibrated for A4 white paper scans / phone photos
  // Higher tolerance => stricter foreground acceptance (cleans warm/gray scanner noise)
  const minRedDiff = 10 + Math.round(tol * 0.42); // tol 45 -> ~29
  const redFeatherSpan = opts.featherEdges ? 34 : 6;
  const neutralBrightnessCutoff = 252 - Math.round(tol * 1.45); // tol 45 -> ~187
  const neutralFeatherSpan = opts.featherEdges ? 28 : 4;

  let foregroundPixels = 0;

  for (let i = 0; i < out.length; i += 4) {
    const r = out[i];
    const g = out[i + 1];
    const b = out[i + 2];
    const a = out[i + 3];

    if (a === 0) continue;

    const otherMax = g > b ? g : b;
    const redDiff = r - otherMax;
    const brightness = 0.299 * r + 0.587 * g + 0.114 * b;
    const maxCh = Math.max(r, g, b);
    const minCh = Math.min(r, g, b);
    const chroma = maxCh - minCh;

    if (opts.mode === 'red-ink') {
      // In 'red-ink' mode, reject A4 white/warm/shadowed paper AND dark gray/black printed text
      const isWarmPaper = brightness > 218 && redDiff < minRedDiff + 8;
      if (redDiff <= minRedDiff || r < 55 || isWarmPaper) {
        out[i + 3] = 0;
        continue;
      }

      const rawAlphaRatio = Math.min(1, (redDiff - minRedDiff) / Math.max(1, redFeatherSpan));
      const newAlpha = Math.round(a * rawAlphaRatio);
      if (newAlpha <= 6) {
        out[i + 3] = 0;
        continue;
      }

      out[i + 3] = newAlpha;
      foregroundPixels++;

      // Un-premultiply light paper tint & optionally boost crimson/vermilion seal ink
      if (opts.boostRed) {
        const inkStrength = Math.min(1, redDiff / 95);
        out[i] = Math.min(255, Math.round(r * (1.06 + 0.1 * inkStrength)));
        out[i + 1] = Math.max(0, Math.round(g * (0.78 - 0.12 * inkStrength)));
        out[i + 2] = Math.max(0, Math.round(b * (0.78 - 0.12 * inkStrength)));
      }
    } else {
      // 'neutral-bg' mode: remove white / neutral gray paper while keeping red, blue, or black stamps
      const isRedInk = r > 90 && redDiff >= minRedDiff;
      const isColoredInk = chroma >= Math.max(24, minRedDiff) && brightness < 238;

      if (isRedInk) {
        out[i + 3] = a;
        foregroundPixels++;
        if (opts.boostRed) {
          out[i] = Math.min(255, Math.round(r * 1.12));
          out[i + 1] = Math.round(g * 0.82);
          out[i + 2] = Math.round(b * 0.82);
        }
      } else if (isColoredInk) {
        out[i + 3] = a;
        foregroundPixels++;
      } else if (brightness >= neutralBrightnessCutoff) {
        const fade = Math.max(
          0,
          Math.min(
            1,
            (neutralBrightnessCutoff + neutralFeatherSpan - brightness) /
              Math.max(1, neutralFeatherSpan)
          )
        );
        const nextAlpha = Math.round(a * fade);
        out[i + 3] = nextAlpha;
        if (nextAlpha > 12) foregroundPixels++;
      } else {
        // Dark neutral ink (e.g., black personal square stamp)
        out[i + 3] = a;
        foregroundPixels++;
      }
    }
  }

  if (!opts.autoCrop || foregroundPixels === 0 || width <= 1 || height <= 1) {
    return {
      width,
      height,
      data: out,
      cropBox: { x: 0, y: 0, width, height },
      foregroundPixels,
    };
  }

  // Tight bounding-box scan while ignoring isolated 1-pixel scanner dust specks
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  const hasNeighborPixel = (px: number, py: number): boolean => {
    for (let dy = -1; dy <= 1; dy++) {
      const ny = py + dy;
      if (ny < 0 || ny >= height) continue;
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const nx = px + dx;
        if (nx < 0 || nx >= width) continue;
        if (out[(ny * width + nx) * 4 + 3] > 20) {
          return true;
        }
      }
    }
    return false;
  };

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const alpha = out[(y * width + x) * 4 + 3];
      if (alpha <= 24) continue;
      if (foregroundPixels >= 16 && !hasNeighborPixel(x, y)) {
        // Zero out isolated 1px dust spec so it doesn't pollute the cropped seal
        out[(y * width + x) * 4 + 3] = 0;
        continue;
      }
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }

  if (maxX < minX || maxY < minY) {
    return {
      width,
      height,
      data: out,
      cropBox: { x: 0, y: 0, width, height },
      foregroundPixels,
    };
  }

  const rawW = maxX - minX + 1;
  const rawH = maxY - minY + 1;
  const pad = Math.max(opts.cropPaddingPx ?? 6, Math.round(Math.max(rawW, rawH) * 0.03));
  const cropX = Math.max(0, minX - pad);
  const cropY = Math.max(0, minY - pad);
  const cropRight = Math.min(width - 1, maxX + pad);
  const cropBottom = Math.min(height - 1, maxY + pad);
  const cropW = cropRight - cropX + 1;
  const cropH = cropBottom - cropY + 1;

  // Skip copying if crop is already full frame
  if (cropX === 0 && cropY === 0 && cropW === width && cropH === height) {
    return {
      width,
      height,
      data: out,
      cropBox: { x: 0, y: 0, width, height },
      foregroundPixels,
    };
  }

  const cropped = new Uint8ClampedArray(cropW * cropH * 4);
  for (let row = 0; row < cropH; row++) {
    const srcStart = ((cropY + row) * width + cropX) * 4;
    const dstStart = row * cropW * 4;
    cropped.set(out.subarray(srcStart, srcStart + cropW * 4), dstStart);
  }

  return {
    width: cropW,
    height: cropH,
    data: cropped,
    cropBox: { x: cropX, y: cropY, width: cropW, height: cropH },
    foregroundPixels,
  };
}

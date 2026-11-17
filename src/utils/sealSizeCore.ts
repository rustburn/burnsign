import type { SealType } from '../types/index.ts';

export const SEAL_MIN_PX = 40;
export const SEAL_MAX_PX = 320;
export const SEAL_MIN_MM = 11;
export const SEAL_MAX_MM = 85;
export const A4_WIDTH_PX = 794;
export const PX_PER_MM = 96 / 25.4;

export interface SealSizePreset {
  id: string;
  label: string;
  shortLabel: string;
  widthPx: number;
  heightPx: number;
}

export const SEAL_SIZE_PRESETS: SealSizePreset[] = [
  {
    id: 'company-42mm',
    label: '企业标准公章 (42×42mm)',
    shortLabel: '42mm 公章',
    widthPx: 159,
    heightPx: 159,
  },
  {
    id: 'company-40mm',
    label: '常规圆形公章 (40×40mm)',
    shortLabel: '40mm 公章',
    widthPx: 151,
    heightPx: 151,
  },
  {
    id: 'contract-40x30mm',
    label: '合同/财务椭圆章 (40×30mm)',
    shortLabel: '40×30mm 椭圆',
    widthPx: 151,
    heightPx: 113,
  },
  {
    id: 'legal-22mm',
    label: '法人/个人方章 (22×22mm)',
    shortLabel: '22mm 方章',
    widthPx: 83,
    heightPx: 83,
  },
];

export function clampSealDimension(
  px: number,
  min: number = SEAL_MIN_PX,
  max: number = SEAL_MAX_PX
): number {
  if (!Number.isFinite(px)) return min;
  return Math.max(min, Math.min(max, Math.round(px)));
}

export function pxToMm(px: number): number {
  if (!Number.isFinite(px) || px <= 0) return 0;
  return Math.round((px / PX_PER_MM) * 10) / 10;
}

export function mmToPx(mm: number): number {
  if (!Number.isFinite(mm) || mm <= 0) return SEAL_MIN_PX;
  return clampSealDimension(Math.round(mm * PX_PER_MM));
}

export function getRecommendedSealSize(
  sealType: SealType,
  imageWidth?: number,
  imageHeight?: number
): { width: number; height: number } {
  const defaultBaseWidth =
    sealType === 'legal' || sealType === 'personal' ? 83 : 155;

  if (imageWidth && imageHeight && imageWidth > 0 && imageHeight > 0) {
    const aspect = imageHeight / imageWidth;
    return {
      width: clampSealDimension(defaultBaseWidth),
      height: clampSealDimension(defaultBaseWidth * aspect),
    };
  }

  if (sealType === 'contract' || sealType === 'finance') {
    return { width: 151, height: 113 };
  }
  if (sealType === 'legal' || sealType === 'personal') {
    return { width: 83, height: 83 };
  }
  return { width: 155, height: 155 };
}

export function resizeSealDimensions(params: {
  value: number;
  axis: 'width' | 'height';
  currentWidth: number;
  currentHeight: number;
  aspectRatio: number;
  lockAspectRatio: boolean;
}): { width: number; height: number } {
  const safeRatio =
    Number.isFinite(params.aspectRatio) && params.aspectRatio > 0.05
      ? params.aspectRatio
      : params.currentWidth > 0
      ? params.currentHeight / params.currentWidth
      : 1;

  if (params.axis === 'width') {
    const nextWidth = clampSealDimension(params.value);
    const nextHeight = params.lockAspectRatio
      ? clampSealDimension(nextWidth * safeRatio)
      : clampSealDimension(params.currentHeight);
    return { width: nextWidth, height: nextHeight };
  }

  const nextHeight = clampSealDimension(params.value);
  const nextWidth = params.lockAspectRatio
    ? clampSealDimension(nextHeight / safeRatio)
    : clampSealDimension(params.currentWidth);
  return { width: nextWidth, height: nextHeight };
}

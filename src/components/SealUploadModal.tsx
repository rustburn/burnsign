import React, { useState } from 'react';
import { Seal, SealType, User } from '../types/index.ts';
import { Upload, X, Sliders, Check, AlertCircle } from './Icons.tsx';
import {
  processSealImageDetailed,
  readFileAsDataUrl,
  renderPdfFirstPageToDataUrl,
  type SealExtractionMode,
} from '../utils/imageProcessing.ts';
import {
  SEAL_MIN_PX,
  SEAL_MAX_PX,
  SEAL_MIN_MM,
  SEAL_MAX_MM,
  A4_WIDTH_PX,
  PX_PER_MM,
  SEAL_SIZE_PRESETS,
  clampSealDimension,
  pxToMm,
  mmToPx,
  getRecommendedSealSize,
  resizeSealDimensions,
} from '../utils/sealSizeCore.ts';

interface SealUploadModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSaveSeal: (seal: Omit<Seal, 'id' | 'createdAt' | 'usageCount'>) => void;
  allUsers: User[];
  currentUserId: string;
}

const generateSecurityCode = () =>
  '1101080' + Math.floor(100000 + Math.random() * 900000);

export const SealUploadModal: React.FC<SealUploadModalProps> = ({
  isOpen,
  onClose,
  onSaveSeal,
  allUsers,
  currentUserId,
}) => {
  const [fileDataUrl, setFileDataUrl] = useState<string>('');
  const [processedUrl, setProcessedUrl] = useState<string>('');
  const [processedMeta, setProcessedMeta] = useState<{
    width: number;
    height: number;
    originalWidth: number;
    originalHeight: number;
    foregroundPixels: number;
    wasCropped: boolean;
  } | null>(null);
  const [sealName, setSealName] = useState<string>('');
  const [sealType, setSealType] = useState<SealType>('company');
  const [autoRemoveBg, setAutoRemoveBg] = useState<boolean>(true);
  const [autoCrop, setAutoCrop] = useState<boolean>(true);
  const [extractionMode, setExtractionMode] = useState<SealExtractionMode>('red-ink');
  const [tolerance, setTolerance] = useState<number>(45);
  const [boostRed, setBoostRed] = useState<boolean>(true);
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [authorizedUserIds, setAuthorizedUserIds] = useState<string[]>([currentUserId]);
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [defaultWidth, setDefaultWidth] = useState<number>(155);
  const [defaultHeight, setDefaultHeight] = useState<number>(155);
  const [lockAspectRatio, setLockAspectRatio] = useState<boolean>(true);
  const [sizeUnit, setSizeUnit] = useState<'mm' | 'px'>('mm');
  const [widthDraft, setWidthDraft] = useState<string>('41');
  const [heightDraft, setHeightDraft] = useState<string>('41');
  const [hasManualSize, setHasManualSize] = useState<boolean>(false);
  const [naturalAspectRatio, setNaturalAspectRatio] = useState<number>(1);

  const syncSizeDrafts = (wPx: number, hPx: number, unit: 'mm' | 'px' = sizeUnit) => {
    setWidthDraft(String(unit === 'mm' ? Math.round(pxToMm(wPx)) : Math.round(wPx)));
    setHeightDraft(String(unit === 'mm' ? Math.round(pxToMm(hPx)) : Math.round(hPx)));
  };

  if (!isOpen) return null;

  const resetForm = () => {
    setFileDataUrl('');
    setProcessedUrl('');
    setProcessedMeta(null);
    setSealName('');
    setSealType('company');
    setErrorMsg('');
    setIsProcessing(false);
    setDefaultWidth(155);
    setDefaultHeight(155);
    setLockAspectRatio(true);
    setHasManualSize(false);
    setNaturalAspectRatio(1);
    syncSizeDrafts(155, 155, sizeUnit);
  };

  const handleClose = () => {
    resetForm();
    onClose();
  };

  const processImage = async (
    raw: string,
    tol: number,
    removeBg: boolean,
    boost: boolean,
    crop: boolean,
    mode: SealExtractionMode
  ) => {
    if (!raw) return;
    setIsProcessing(true);
    try {
      if (removeBg) {
        const result = await processSealImageDetailed(raw, {
          tolerance: tol,
          boostRed: boost,
          featherEdges: true,
          autoCrop: crop,
          mode,
        });
        setProcessedUrl(result.dataUrl);
        setProcessedMeta({
          width: result.width,
          height: result.height,
          originalWidth: result.originalWidth,
          originalHeight: result.originalHeight,
          foregroundPixels: result.foregroundPixels,
          wasCropped: result.wasCropped,
        });
        if (result.width > 0 && result.height > 0) {
          const ratio = result.height / result.width;
          setNaturalAspectRatio(ratio);
          if (!hasManualSize) {
            const rec = getRecommendedSealSize(sealType, result.width, result.height);
            setDefaultWidth(rec.width);
            setDefaultHeight(rec.height);
            syncSizeDrafts(rec.width, rec.height);
          } else if (lockAspectRatio) {
            const nextH = clampSealDimension(defaultWidth * ratio);
            setDefaultHeight(nextH);
            syncSizeDrafts(defaultWidth, nextH);
          }
        }
      } else {
        setProcessedUrl(raw);
        setProcessedMeta(null);
        const img = new Image();
        img.onload = () => {
          if (img.naturalWidth > 0 && img.naturalHeight > 0) {
            const ratio = img.naturalHeight / img.naturalWidth;
            setNaturalAspectRatio(ratio);
            if (!hasManualSize) {
              const rec = getRecommendedSealSize(sealType, img.naturalWidth, img.naturalHeight);
              setDefaultWidth(rec.width);
              setDefaultHeight(rec.height);
              syncSizeDrafts(rec.width, rec.height);
            } else if (lockAspectRatio) {
              const nextH = clampSealDimension(defaultWidth * ratio);
              setDefaultHeight(nextH);
              syncSizeDrafts(defaultWidth, nextH);
            }
          }
        };
        img.src = raw;
      }
    } catch (err) {
      console.error(err);
      setProcessedUrl(raw);
      setProcessedMeta(null);
    } finally {
      setIsProcessing(false);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const lowerName = file.name.toLowerCase();
    const isPdf = file.type === 'application/pdf' || lowerName.endsWith('.pdf');
    const isImage =
      file.type.startsWith('image/') || /\.(png|jpe?g|webp|bmp)$/i.test(lowerName);

    if (!isImage && !isPdf) {
      setErrorMsg('请上传有效的印章图片或 A4 扫描件 (PNG, JPG, WebP, PDF)');
      return;
    }

    try {
      setErrorMsg('');
      setIsProcessing(true);
      const rawUrl = isPdf
        ? await renderPdfFirstPageToDataUrl(file)
        : await readFileAsDataUrl(file);
      setFileDataUrl(rawUrl);
      if (!sealName.trim()) {
        setSealName(file.name.replace(/\.[^/.]+$/, ''));
      }
      await processImage(
        rawUrl,
        tolerance,
        autoRemoveBg,
        boostRed,
        autoCrop,
        extractionMode
      );
    } catch {
      setErrorMsg('读取扫描件失败，请确认文件未损坏后重试');
      setIsProcessing(false);
    }
  };

  const handleToleranceChange = async (newTol: number) => {
    setTolerance(newTol);
    if (fileDataUrl && autoRemoveBg) {
      await processImage(fileDataUrl, newTol, true, boostRed, autoCrop, extractionMode);
    }
  };

  const handleToggleRemoveBg = async (checked: boolean) => {
    setAutoRemoveBg(checked);
    if (fileDataUrl) {
      await processImage(fileDataUrl, tolerance, checked, boostRed, autoCrop, extractionMode);
    }
  };

  const handleToggleAutoCrop = async (checked: boolean) => {
    setAutoCrop(checked);
    if (fileDataUrl && autoRemoveBg) {
      await processImage(fileDataUrl, tolerance, true, boostRed, checked, extractionMode);
    }
  };

  const handleModeChange = async (nextMode: SealExtractionMode) => {
    setExtractionMode(nextMode);
    if (fileDataUrl && autoRemoveBg) {
      await processImage(fileDataUrl, tolerance, true, boostRed, autoCrop, nextMode);
    }
  };

  const handleToggleUserAuth = (userId: string) => {
    if (authorizedUserIds.includes(userId)) {
      setAuthorizedUserIds(authorizedUserIds.filter((id) => id !== userId));
    } else {
      setAuthorizedUserIds([...authorizedUserIds, userId]);
    }
  };

  const handleDimensionDraftChange = (rawText: string, axis: 'width' | 'height') => {
    if (axis === 'width') {
      setWidthDraft(rawText);
    } else {
      setHeightDraft(rawText);
    }
    if (rawText.trim() === '') return;
    const parsed = Number(rawText);
    if (!Number.isFinite(parsed) || parsed <= 0) return;

    const rawPx = sizeUnit === 'mm' ? parsed * PX_PER_MM : parsed;
    if (rawPx < SEAL_MIN_PX) return; // wait for multi-digit input (e.g. typing "4" -> "42") before clamping

    const resized = resizeSealDimensions({
      value: rawPx,
      axis,
      currentWidth: defaultWidth,
      currentHeight: defaultHeight,
      aspectRatio: naturalAspectRatio,
      lockAspectRatio,
    });
    setHasManualSize(true);
    setDefaultWidth(resized.width);
    setDefaultHeight(resized.height);
    if (lockAspectRatio) {
      if (axis === 'width') {
        setHeightDraft(
          String(sizeUnit === 'mm' ? Math.round(pxToMm(resized.height)) : resized.height)
        );
      } else {
        setWidthDraft(
          String(sizeUnit === 'mm' ? Math.round(pxToMm(resized.width)) : resized.width)
        );
      }
    }
  };

  const handleDimensionBlur = (axis: 'width' | 'height') => {
    const rawText = axis === 'width' ? widthDraft : heightDraft;
    const parsed = Number(rawText);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      syncSizeDrafts(defaultWidth, defaultHeight);
      return;
    }
    const targetPx = sizeUnit === 'mm' ? mmToPx(parsed) : clampSealDimension(parsed);
    const resized = resizeSealDimensions({
      value: targetPx,
      axis,
      currentWidth: defaultWidth,
      currentHeight: defaultHeight,
      aspectRatio: naturalAspectRatio,
      lockAspectRatio,
    });
    setHasManualSize(true);
    setDefaultWidth(resized.width);
    setDefaultHeight(resized.height);
    syncSizeDrafts(resized.width, resized.height);
  };

  const handleApplySizePreset = (presetWidthPx: number, presetHeightPx: number) => {
    setHasManualSize(true);
    const nextW = clampSealDimension(presetWidthPx);
    const nextH =
      lockAspectRatio && processedMeta && processedMeta.width > 0 && processedMeta.height > 0
        ? clampSealDimension(presetWidthPx * naturalAspectRatio)
        : clampSealDimension(presetHeightPx);
    setDefaultWidth(nextW);
    setDefaultHeight(nextH);
    syncSizeDrafts(nextW, nextH);
  };

  const handleSealTypeChange = (nextType: SealType) => {
    setSealType(nextType);
    if (!hasManualSize) {
      const rec = getRecommendedSealSize(
        nextType,
        processedMeta?.width,
        processedMeta?.height
      );
      setDefaultWidth(rec.width);
      setDefaultHeight(rec.height);
      syncSizeDrafts(rec.width, rec.height);
    }
  };

  const handleSave = () => {
    if (!processedUrl) {
      setErrorMsg('请先上传印章图片或 A4 扫描件');
      return;
    }
    if (!sealName.trim()) {
      setErrorMsg('请输入印章名称');
      return;
    }

    const finalWidth = clampSealDimension(defaultWidth);
    const finalHeight = clampSealDimension(defaultHeight);

    onSaveSeal({
      name: sealName.trim(),
      type: sealType,
      imageUrl: processedUrl,
      securityCode: generateSecurityCode(),
      ownerOrg: '',
      isTransparent: autoRemoveBg,
      defaultWidth: finalWidth,
      defaultHeight: finalHeight,
      authorizedUserIds,
      createdBy: currentUserId,
      status: 'active',
    });

    handleClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs overflow-y-auto">
      <div className="bg-white rounded-2xl shadow-2xl max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-150">
        {/* Header */}
        <div className="px-6 py-4 border-b border-gray-200 flex items-center justify-between bg-gray-50/80">
          <div>
            <h2 className="text-lg font-bold text-gray-900 flex items-center gap-2">
              <Upload className="w-5 h-5 text-red-600" />
              <span>管理员上传印章图片 / A4 扫描件</span>
            </h2>
            <p className="text-xs text-gray-500 mt-0.5">
              自动去除 A4 白纸底色与打印文字、智能紧贴裁切白边并导出真透明 PNG
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="p-2 text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded-lg transition-colors"
            aria-label="关闭弹窗"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="p-6 overflow-y-auto space-y-6 flex-1">
          {errorMsg && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-lg flex items-center gap-2 text-xs text-red-700">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Upload Drop Area & Preview */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-gray-700 mb-1.5">
                上传章样文件 (PNG / JPG / PDF A4扫描件)
              </label>
              {!fileDataUrl ? (
                <label className="border-2 border-dashed border-gray-300 hover:border-red-500 hover:bg-red-50/20 rounded-xl p-6 flex flex-col items-center justify-center cursor-pointer transition-all h-48 text-center group">
                  <div className="w-12 h-12 rounded-full bg-red-50 group-hover:bg-red-100 flex items-center justify-center text-red-600 mb-2 transition-colors">
                    <Upload className="w-6 h-6" />
                  </div>
                  <span className="text-xs font-semibold text-gray-800">
                    点击选择或上传 A4 扫描件 / 印章照片
                  </span>
                  <span className="text-[11px] text-gray-400 mt-1">
                    支持 PNG / JPG / WebP / PDF，自动去白底并裁去空白边距
                  </span>
                  <input
                    data-testid="seal-upload-input"
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/bmp,application/pdf,.pdf"
                    className="hidden"
                    onChange={handleFileChange}
                  />
                </label>
              ) : (
                <div className="border rounded-xl p-3 bg-gray-50 flex flex-col items-center justify-center h-48 relative">
                  <img
                    src={fileDataUrl}
                    alt="Original Upload"
                    className="max-h-36 object-contain"
                  />
                  <div className="absolute top-2 right-2">
                    <label className="text-xs text-red-600 hover:text-red-700 bg-white shadow-xs px-2 py-1 rounded cursor-pointer border border-gray-200">
                      重新选择
                      <input
                        data-testid="seal-reupload-input"
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/bmp,application/pdf,.pdf"
                        className="hidden"
                        onChange={handleFileChange}
                      />
                    </label>
                  </div>
                  <span className="text-[10px] text-gray-500 mt-1">
                    原始上传图片
                    {processedMeta
                      ? ` (${processedMeta.originalWidth}×${processedMeta.originalHeight} px)`
                      : ''}
                  </span>
                </div>
              )}
            </div>

            {/* Processed Transparent Seal Preview */}
            <div>
              <label className="block text-xs font-bold text-gray-700 mb-1.5">
                透明化处理效果预览 (真 Alpha 透明通道)
              </label>
              <div className="border rounded-xl p-3 h-48 flex flex-col items-center justify-center relative overflow-hidden bg-[radial-gradient(#e5e7eb_1px,transparent_1px)] [background-size:12px_12px] bg-white">
                {/* Simulated contract document text underneath to prove true transparency */}
                <div className="absolute inset-0 p-3 text-[10px] text-gray-400 select-none overflow-hidden font-serif leading-relaxed pointer-events-none opacity-75">
                  <p>
                    根据《中华人民共和国电子签名法》有关规定，加盖合法有效之印章，具有同等纸质法律效力。双方一致同意受本协议各条款约束，特此盖章确认生效。
                  </p>
                  <p className="mt-2">乙方（盖章）：北京华创数字科技有限公司</p>
                </div>

                {isProcessing ? (
                  <div className="z-10 flex flex-col items-center gap-1 bg-white/90 px-3 py-2 rounded-lg shadow-xs">
                    <div className="w-6 h-6 border-2 border-red-600 border-t-transparent rounded-full animate-spin"></div>
                    <span className="text-[11px] text-gray-600">
                      正在提取透明印章并智能裁切 A4 白边...
                    </span>
                  </div>
                ) : processedUrl ? (
                  <div className="z-10 relative flex flex-col items-center">
                    <img
                      data-testid="processed-seal-preview"
                      src={processedUrl}
                      alt="Processed Seal"
                      className="max-h-32 object-contain"
                    />
                    {processedMeta && processedMeta.foregroundPixels === 0 ? (
                      <span className="text-[10px] text-amber-700 bg-amber-50 px-2 py-0.5 rounded-full mt-1 border border-amber-200">
                        未检测到明显红印，请尝试切换“通用去白底”或调低容差
                      </span>
                    ) : (
                      <span
                        data-testid="processed-seal-badge"
                        className="text-[10px] text-green-700 bg-green-50 px-2 py-0.5 rounded-full mt-1 border border-green-200"
                      >
                        {autoRemoveBg
                          ? `✓ 已去白底${processedMeta?.wasCropped ? '并裁切' : ''} · ${
                              processedMeta ? `${processedMeta.width}×${processedMeta.height} px` : '透明 PNG 就绪'
                            }`
                          : '✓ 已保留原图'}
                      </span>
                    )}
                  </div>
                ) : (
                  <span className="z-10 text-xs text-gray-400">请先在左侧上传章样</span>
                )}
              </div>
            </div>
          </div>

          {/* Background Removal Controls */}
          {fileDataUrl && (
            <div className="p-3.5 bg-gray-50 rounded-xl border border-gray-200/80 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="flex items-center gap-2 cursor-pointer text-xs font-bold text-gray-800">
                  <input
                    type="checkbox"
                    checked={autoRemoveBg}
                    onChange={(e) => handleToggleRemoveBg(e.target.checked)}
                    className="rounded text-red-600 focus:ring-red-500"
                  />
                  <span>开启智能白底消融 (真透明 PNG)</span>
                </label>

                <div className="flex items-center gap-4">
                  {autoRemoveBg && (
                    <label className="flex items-center gap-1.5 cursor-pointer text-xs text-gray-700">
                      <input
                        type="checkbox"
                        checked={autoCrop}
                        onChange={(e) => handleToggleAutoCrop(e.target.checked)}
                        className="rounded text-red-600 focus:ring-red-500"
                      />
                      <span>自动裁切 A4 白边</span>
                    </label>
                  )}

                  <label className="flex items-center gap-1.5 cursor-pointer text-xs text-gray-700">
                    <input
                      type="checkbox"
                      checked={boostRed}
                      onChange={(e) => {
                        setBoostRed(e.target.checked);
                        if (fileDataUrl && autoRemoveBg) {
                          processImage(
                            fileDataUrl,
                            tolerance,
                            true,
                            e.target.checked,
                            autoCrop,
                            extractionMode
                          );
                        }
                      }}
                      className="rounded text-red-600 focus:ring-red-500"
                    />
                    <span>增强朱砂红印墨色</span>
                  </label>
                </div>
              </div>

              {autoRemoveBg && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => handleModeChange('red-ink')}
                      className={`px-3 py-1.5 rounded-lg border text-xs font-semibold text-left transition-colors ${
                        extractionMode === 'red-ink'
                          ? 'bg-red-50 border-red-400 text-red-800'
                          : 'bg-white border-gray-200 text-gray-600 hover:bg-gray-100'
                      }`}
                    >
                      红印智能提取 (适合 A4 白纸扫描/含黑字)
                    </button>
                    <button
                      type="button"
                      onClick={() => handleModeChange('neutral-bg')}
                      className={`px-3 py-1.5 rounded-lg border text-xs font-semibold text-left transition-colors ${
                        extractionMode === 'neutral-bg'
                          ? 'bg-red-50 border-red-400 text-red-800'
                          : 'bg-white border-gray-200 text-gray-600 hover:bg-gray-100'
                      }`}
                    >
                      通用去白底 (蓝章 / 黑章 / 彩色印章)
                    </button>
                  </div>

                  <div>
                    <div className="flex justify-between text-xs text-gray-600 mb-1">
                      <span className="flex items-center gap-1">
                        <Sliders className="w-3.5 h-3.5" />
                        去白底容差阈值 (Tolerance)
                      </span>
                      <span className="font-mono">{tolerance}%</span>
                    </div>
                    <input
                      type="range"
                      min="10"
                      max="90"
                      value={tolerance}
                      onChange={(e) => handleToleranceChange(Number(e.target.value))}
                      className="w-full accent-red-600"
                    />
                    <div className="flex justify-between text-[10px] text-gray-400 mt-0.5">
                      <span>保留更多边缘细节</span>
                      <span>消除纸面阴影/杂色</span>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          {/* Form Fields */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-gray-700 mb-1">印章名称 *</label>
              <input
                type="text"
                value={sealName}
                onChange={(e) => setSealName(e.target.value)}
                placeholder="例如：北京华创数字科技有限公司 公章"
                className="w-full px-3 py-2 border rounded-lg text-xs focus:ring-2 focus:ring-red-500 focus:border-red-500"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-gray-700 mb-1">印章类型</label>
              <select
                value={sealType}
                onChange={(e) => handleSealTypeChange(e.target.value as SealType)}
                className="w-full px-3 py-2 border rounded-lg text-xs focus:ring-2 focus:ring-red-500 focus:border-red-500"
              >
                <option value="company">企业法定公章 (Round)</option>
                <option value="contract">合同专用章 (Oval)</option>
                <option value="finance">财务专用章 (Oval)</option>
                <option value="legal">法定代表人私章 (Square)</option>
                <option value="personal">个人签章 / 私章</option>
                <option value="custom">业务自定义印章</option>
              </select>
            </div>
          </div>

          {/* Default Seal Size Specification (A4 落印默认尺寸) */}
          <div
            data-testid="seal-upload-size-panel"
            className="p-3.5 rounded-xl border border-amber-200/90 bg-amber-50/40 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="text-xs font-bold text-gray-900">
                  指定落印大小尺寸 (A4 页面标准比例)
                </span>
                <p className="text-[11px] text-gray-500 mt-0.5">
                  设定该印章加盖到合同时的默认物理大小与宽高像素
                </p>
              </div>
              <div className="flex items-center gap-2">
                <div className="inline-flex rounded-lg border border-gray-200 bg-white p-0.5 text-[11px] font-semibold">
                  <button
                    type="button"
                    data-testid="seal-size-unit-mm"
                    onClick={() => {
                      setSizeUnit('mm');
                      syncSizeDrafts(defaultWidth, defaultHeight, 'mm');
                    }}
                    className={`px-2 py-0.5 rounded-md transition-colors ${
                      sizeUnit === 'mm' ? 'bg-red-600 text-white' : 'text-gray-600 hover:bg-gray-50'
                    }`}
                  >
                    毫米 mm
                  </button>
                  <button
                    type="button"
                    data-testid="seal-size-unit-px"
                    onClick={() => {
                      setSizeUnit('px');
                      syncSizeDrafts(defaultWidth, defaultHeight, 'px');
                    }}
                    className={`px-2 py-0.5 rounded-md transition-colors ${
                      sizeUnit === 'px' ? 'bg-red-600 text-white' : 'text-gray-600 hover:bg-gray-50'
                    }`}
                  >
                    像素 px
                  </button>
                </div>
                <label className="flex items-center gap-1 text-[11px] font-medium text-gray-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={lockAspectRatio}
                    onChange={(e) => {
                      const nextLock = e.target.checked;
                      setLockAspectRatio(nextLock);
                      if (nextLock) {
                        const nextH = clampSealDimension(defaultWidth * naturalAspectRatio);
                        setDefaultHeight(nextH);
                        syncSizeDrafts(defaultWidth, nextH);
                      }
                    }}
                    className="rounded text-red-600 focus:ring-red-500"
                  />
                  <span>等比锁定</span>
                </label>
              </div>
            </div>

            {/* Quick National Standard Size Presets */}
            <div className="flex flex-wrap gap-1.5">
              {SEAL_SIZE_PRESETS.map((preset) => {
                const isActive =
                  Math.abs(defaultWidth - preset.widthPx) <= 2 &&
                  Math.abs(defaultHeight - preset.heightPx) <= 2;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    data-testid={`seal-size-preset-${preset.id}`}
                    onClick={() => handleApplySizePreset(preset.widthPx, preset.heightPx)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors ${
                      isActive
                        ? 'bg-red-600 text-white border-red-600'
                        : 'bg-white text-gray-700 border-gray-200 hover:border-red-300 hover:text-red-700'
                    }`}
                  >
                    {preset.shortLabel}
                  </button>
                );
              })}
            </div>

            {/* Numeric Width/Height Inputs & Slider */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
              <div>
                <label
                  htmlFor="seal-upload-width-input"
                  className="block text-[11px] font-semibold text-gray-700 mb-1"
                >
                  印章宽度 ({sizeUnit})
                </label>
                <input
                  id="seal-upload-width-input"
                  data-testid="seal-upload-width-input"
                  type="number"
                  min={sizeUnit === 'mm' ? SEAL_MIN_MM : SEAL_MIN_PX}
                  max={sizeUnit === 'mm' ? SEAL_MAX_MM : SEAL_MAX_PX}
                  step={1}
                  value={widthDraft}
                  onChange={(e) => handleDimensionDraftChange(e.target.value, 'width')}
                  onBlur={() => handleDimensionBlur('width')}
                  className="w-full px-2.5 py-1.5 border border-gray-300 rounded-lg text-xs font-mono bg-white focus:ring-2 focus:ring-red-500 focus:border-red-500"
                />
              </div>

              <div>
                <label
                  htmlFor="seal-upload-height-input"
                  className="block text-[11px] font-semibold text-gray-700 mb-1"
                >
                  印章高度 ({sizeUnit})
                </label>
                <input
                  id="seal-upload-height-input"
                  data-testid="seal-upload-height-input"
                  type="number"
                  min={sizeUnit === 'mm' ? SEAL_MIN_MM : SEAL_MIN_PX}
                  max={sizeUnit === 'mm' ? SEAL_MAX_MM : SEAL_MAX_PX}
                  step={1}
                  value={heightDraft}
                  onChange={(e) => handleDimensionDraftChange(e.target.value, 'height')}
                  onBlur={() => handleDimensionBlur('height')}
                  className="w-full px-2.5 py-1.5 border border-gray-300 rounded-lg text-xs font-mono bg-white focus:ring-2 focus:ring-red-500 focus:border-red-500"
                />
              </div>

              <div>
                <div className="flex justify-between text-[11px] text-gray-600 mb-1">
                  <span>快速缩放</span>
                  <span className="font-mono font-bold text-red-700">
                    {defaultWidth}×{defaultHeight}px
                  </span>
                </div>
                <input
                  type="range"
                  min={SEAL_MIN_PX}
                  max={280}
                  value={Math.min(280, defaultWidth)}
                  onChange={(e) => {
                    const nextPx = Number(e.target.value);
                    const resized = resizeSealDimensions({
                      value: nextPx,
                      axis: 'width',
                      currentWidth: defaultWidth,
                      currentHeight: defaultHeight,
                      aspectRatio: naturalAspectRatio,
                      lockAspectRatio,
                    });
                    setHasManualSize(true);
                    setDefaultWidth(resized.width);
                    setDefaultHeight(resized.height);
                    syncSizeDrafts(resized.width, resized.height);
                  }}
                  className="w-full accent-red-600"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-gray-600 border-t border-amber-200/60">
              <span>
                实体尺寸换算：约{' '}
                <strong className="text-gray-900 font-mono">
                  {pxToMm(defaultWidth)} × {pxToMm(defaultHeight)} mm
                </strong>{' '}
                （A4 页宽占比约 {Math.round((defaultWidth / A4_WIDTH_PX) * 100)}%）
              </span>
              <span className="font-mono text-gray-500">
                画布默认：{defaultWidth} × {defaultHeight} px
              </span>
            </div>
          </div>

          {/* User Authorization Matrix */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <label className="block text-xs font-bold text-gray-700">
                授权盖章人员 (仅被勾选的用户可使用此章)
              </label>
              <span className="text-[11px] text-gray-500">已授权 {authorizedUserIds.length} 人</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-36 overflow-y-auto p-1 border rounded-lg">
              {(Array.isArray(allUsers) ? allUsers : []).map((user) => {
                const isAuth = authorizedUserIds.includes(user.id);
                return (
                  <button
                    type="button"
                    key={user.id}
                    onClick={() => handleToggleUserAuth(user.id)}
                    className={`flex items-center justify-between p-2 rounded-lg border text-left text-xs transition-colors ${
                      isAuth
                        ? 'border-red-300 bg-red-50/70 text-red-900'
                        : 'border-gray-200 hover:bg-gray-50 text-gray-700'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <span className="text-base">{user.avatar}</span>
                      <div>
                        <div className="font-bold flex items-center gap-1">
                          <span>{user.name}</span>
                          {user.role === 'admin' && (
                            <span className="text-[9px] px-1 bg-red-100 text-red-700 rounded">
                              管理员
                            </span>
                          )}
                        </div>
                        <p className="text-[10px] text-gray-500">
                          {user.department} · {user.title}
                        </p>
                      </div>
                    </div>
                    <div
                      className={`w-4 h-4 rounded border flex items-center justify-center ${
                        isAuth ? 'bg-red-600 border-red-600 text-white' : 'border-gray-300'
                      }`}
                    >
                      {isAuth && <Check className="w-3 h-3 stroke-[3]" />}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-gray-200 bg-gray-50 flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={handleClose}
            className="px-4 py-2 text-xs font-medium text-gray-700 hover:bg-gray-200 rounded-lg transition-colors"
          >
            取消
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={!processedUrl || !sealName.trim() || isProcessing}
            className="px-5 py-2 text-xs font-bold text-white bg-red-600 hover:bg-red-700 disabled:opacity-50 disabled:pointer-events-none rounded-lg shadow-sm transition-colors flex items-center gap-1.5"
          >
            <Check className="w-4 h-4" />
            <span>保存并加入印章库</span>
          </button>
        </div>
      </div>
    </div>
  );
};

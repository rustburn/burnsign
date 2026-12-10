import React, { useEffect, useState } from 'react';
import { DocumentItem, User, DocumentFileType } from '../types/index.ts';
import {
  Plus,
  Search,
  Stamp,
  Trash2,
  X,
  Upload,
  FileUp,
  FileCheck2,
  Download,
  ShieldCheck,
  HelpCircle,
  ChevronDown,
  ChevronUp,
  AlertCircle,
} from './Icons.tsx';
import { PDFDocument } from 'pdf-lib';
import {
  arrayBufferToBase64,
  base64ToUint8Array,
  parseDocxFile,
  parseExcelFile,
  parsePdfFile,
} from '../utils/documentParser.ts';
import {
  buildPdfPageBoxesFromBytes,
  exportStampedDocument,
} from '../utils/documentExporter.ts';
import { hydrateDocumentBinaryFromServer } from '../utils/sqliteApiClient.ts';
import { CloudSyncBanner } from './CloudSyncBanner.tsx';
import {
  getEngineDisplayMeta,
  inferDocumentFileType,
  isValidPdfBuffer,
  resolveOfficeExtension,
  type EngineHealthPayload,
  type PdfConversionEngineId,
} from '../utils/nativePdfEngine.ts';

interface DocumentListViewProps {
  documents: DocumentItem[];
  currentUser: User;
  onSelectDocumentForStamping: (docId: string) => void;
  onCreateDocument: (doc: Omit<DocumentItem, 'id' | 'createdAt' | 'updatedAt' | 'stamps'>) => void;
  onDeleteDocument: (docId: string) => void;
  isCloudSynced?: boolean;
  pendingSyncDocIds?: string[];
  onRetryCloudSync?: () => Promise<void>;
  isSyncingCloud?: boolean;
}

export const DocumentListView: React.FC<DocumentListViewProps> = ({
  documents,
  currentUser,
  onSelectDocumentForStamping,
  onCreateDocument,
  onDeleteDocument,
  isCloudSynced = true,
  pendingSyncDocIds = [],
  onRetryCloudSync,
  isSyncingCloud = false,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | DocumentItem['status']>('all');
  const [fileTypeFilter, setFileTypeFilter] = useState<'all' | DocumentFileType>('all');
  const [showCreateModal, setShowCreateModal] = useState(false);

  // New doc form state
  const [newTitle, setNewTitle] = useState('');
  const [newCategory, setNewCategory] = useState('Word/PDF业务合同');
  const [newContent, setNewContent] = useState('');
  const [selectedFileType, setSelectedFileType] = useState<DocumentFileType>('pdf');
  const [uploadedFileName, setUploadedFileName] = useState<string>('');
  const [rawBase64, setRawBase64] = useState<string>('');
  const [parsedPageCount, setParsedPageCount] = useState<number>(1);
  const [isParsing, setIsParsing] = useState(false);
  const [parseError, setParseError] = useState('');
  const [downloadingDocId, setDownloadingDocId] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string>('');

  // Method 1: Pre-upload PDF / Native Word COM / WPS / Microsoft Graph engine state
  const [engineHealth, setEngineHealth] = useState<EngineHealthPayload | null>(null);
  const [lockWordAsPdfOnUpload, setLockWordAsPdfOnUpload] = useState<boolean>(true);
  const [convertedByEngine, setConvertedByEngine] = useState<PdfConversionEngineId | null>(null);
  const [showPdfExportGuide, setShowPdfExportGuide] = useState<boolean>(false);

  useEffect(() => {
    if (!showCreateModal) return;
    let cancelled = false;
    fetch('/api/health')
      .then((r) => (r.ok ? r.json() : null))
      .then((json: EngineHealthPayload | null) => {
        if (!cancelled && json) {
          setEngineHealth(json);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [showCreateModal]);

  const handleQuickDownload = async (doc: DocumentItem) => {
    setDownloadingDocId(doc.id);
    setDownloadError('');
    try {
      let base64 = doc.rawFileBase64;
      if (!base64) {
        base64 = (await hydrateDocumentBinaryFromServer(doc)) || undefined;
      }

      const docStamps = Array.isArray(doc.stamps) ? doc.stamps : [];
      let vectorContext: { pdfBytes: Uint8Array; pageBoxes: Awaited<ReturnType<typeof buildPdfPageBoxesFromBytes>> } | null = null;

      if (base64) {
        let pdfBytes = base64ToUint8Array(base64);
        const isAlreadyPdf = doc.fileType === 'pdf' || isValidPdfBuffer(pdfBytes);
        const docType = inferDocumentFileType(doc.fileType, doc.fileName || doc.title);

        if (!isAlreadyPdf && (docType === 'docx' || docType === 'xlsx')) {
          try {
            const healthResp = await fetch('/api/health').catch(() => null);
            const healthJson = healthResp?.ok
              ? ((await healthResp.json()) as EngineHealthPayload)
              : null;
            const canConvert =
              docType === 'xlsx'
                ? (healthJson?.calcAvailable ?? healthJson?.libreOfficeAvailable) !== false
                : healthJson?.libreOfficeAvailable !== false;

            if (canConvert) {
              const rawBuffer = pdfBytes.buffer.slice(
                pdfBytes.byteOffset,
                pdfBytes.byteOffset + pdfBytes.byteLength
              ) as ArrayBuffer;
              const ext = resolveOfficeExtension({
                fileName: doc.fileName || doc.title,
                explicitExt: docType === 'xlsx' ? 'xlsx' : 'docx',
                buffer: pdfBytes,
              });
              const resp = await fetch('/api/office-to-pdf', {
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
                pdfBytes = new Uint8Array(await resp.arrayBuffer());
              }
            }
          } catch {
            // Let exportStampedDocument re-fetch or report missing original file
          }
        }

        if (isValidPdfBuffer(pdfBytes)) {
          const pageBoxes = await buildPdfPageBoxesFromBytes(pdfBytes);
          vectorContext = { pdfBytes, pageBoxes };
        }
      }

      // Strictly vector-stamp original PDF bytes (auto re-fetches fileUrl if missing; never falls back to html2canvas)
      await exportStampedDocument(
        base64 ? { ...doc, rawFileBase64: base64 } : doc,
        docStamps,
        null,
        'pdf',
        vectorContext
      );
    } catch (err: any) {
      console.error(err);
      setDownloadError(err?.message || '原文件缺失，无法导出');
    } finally {
      setDownloadingDocId(null);
    }
  };

  const safeDocs = Array.isArray(documents) ? documents : [];
  const q = searchQuery.toLowerCase();
  const filteredDocs = safeDocs.filter((doc) => {
    const matchesSearch =
      (doc.title || '').toLowerCase().includes(q) ||
      (doc.docNumber || '').toLowerCase().includes(q) ||
      (doc.category || '').toLowerCase().includes(q);
    const matchesStatus = statusFilter === 'all' || doc.status === statusFilter;
    const docType = inferDocumentFileType(doc.fileType, doc.title || doc.fileName || '');
    const matchesFileType = fileTypeFilter === 'all' || docType === fileTypeFilter;
    return matchesSearch && matchesStatus && matchesFileType;
  });

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsParsing(true);
    setParseError('');
    setConvertedByEngine(null);

    try {
      const ext = file.name.split('.').pop()?.toLowerCase();
      setUploadedFileName(file.name);

      if (ext === 'pdf') {
        setSelectedFileType('pdf');
        const res = await parsePdfFile(file);
        setNewTitle(file.name);
        setNewContent(res.previewHtml);
        setParsedPageCount(res.pageCount || 1);
        setRawBase64(res.rawBase64);
      } else if (ext === 'docx' || ext === 'doc' || ext === 'xlsx' || ext === 'xls') {
        const isExcel = ext === 'xlsx' || ext === 'xls';
        const res = isExcel ? await parseExcelFile(file) : await parseDocxFile(file);
        setNewTitle(file.name);
        setNewContent(res.html);

        const canUseServerConverter =
          lockWordAsPdfOnUpload &&
          (isExcel
            ? engineHealth
              ? (engineHealth.calcAvailable ?? engineHealth.libreOfficeAvailable)
              : true
            : engineHealth
              ? engineHealth.libreOfficeAvailable
              : true);

        if (canUseServerConverter && res.rawBase64) {
          try {
            const officeBytes = base64ToUint8Array(res.rawBase64);
            const rawBuffer = officeBytes.buffer.slice(
              officeBytes.byteOffset,
              officeBytes.byteOffset + officeBytes.byteLength
            ) as ArrayBuffer;

            const resp = await fetch('/api/office-to-pdf', {
              method: 'POST',
              credentials: 'same-origin',
              headers: {
                'Content-Type': 'application/octet-stream',
                'X-Office-Ext': ext,
                'X-Source-Filename': encodeURIComponent(file.name),
              },
              body: rawBuffer,
            });

            if (resp.ok) {
              const pdfBuffer = await resp.arrayBuffer();
              const pdfBytes = new Uint8Array(pdfBuffer);
              if (isValidPdfBuffer(pdfBytes)) {
                const engineUsed = (resp.headers.get('X-Conversion-Engine') ||
                  engineHealth?.primaryEngine ||
                  'libreoffice') as PdfConversionEngineId;
                const pdfDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
                setSelectedFileType('pdf');
                setParsedPageCount(pdfDoc.getPageCount() || res.pageCount || 1);
                setRawBase64(arrayBufferToBase64(pdfBuffer));
                setConvertedByEngine(engineUsed);
                return;
              }
            }
          } catch (convErr) {
            console.warn(`Upload-time ${ext.toUpperCase()}->PDF conversion failed, preserving source:`, convErr);
          }
        }

        setSelectedFileType(isExcel ? 'xlsx' : 'docx');
        setParsedPageCount(res.pageCount || 1);
        if (res.rawBase64) {
          setRawBase64(res.rawBase64);
        }
      } else {
        setParseError('请上传 PDF (.pdf)、Word (.docx/.doc) 或 Excel (.xlsx/.xls) 文件');
      }
    } catch (err: any) {
      console.error(err);
      setParseError(`文件解析失败: ${err.message || '未知错误'}`);
    } finally {
      setIsParsing(false);
    }
  };

  const handleCreateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;

    let finalHtml = newContent.trim();
    if (!finalHtml) {
      finalHtml = `
        <div class="word-docx-document-container docx-document-content">
          <div class="word-docx-rendered-body docx-body">
            <p class="word-contract-title"><strong>${newTitle}</strong></p>
            <p class="word-contract-subtitle">编号：HC-DOC-${Date.now().toString().slice(-6)}    签署类型：${newCategory}</p>

            <p class="word-no-indent"><strong>甲方：北京华创数字科技有限公司</strong></p>
            <p class="word-empty-line">&nbsp;</p>

            <h2 class="word-heading"><strong>第一条 合作原则与主要约定</strong></h2>
            <p>双方本着诚实信用与互惠共赢原则，经友好协商订立本协议。本协议电子签署流程符合《中华人民共和国电子签名法》要求，具有完整法律效力。</p>

            <p class="word-empty-line">&nbsp;</p>
            <p class="word-no-indent text-center text-xs text-gray-500 font-mono">（以下无正文，为协议双方盖章签署栏）</p>
            <p class="word-empty-line">&nbsp;</p>

            <p class="word-signature-line">甲方（盖章）：北京华创数字科技有限公司                  乙方（盖章）：________________________</p>
            <p class="word-signature-line">法定代表人或授权代表（签字）：_______________             法定代表人或授权代表（签字）：_______________</p>
            <p class="word-signature-line">签订日期：2026 年 11 月 09 日                             签订日期：      年    月    日</p>
          </div>
        </div>
      `;
    }

    onCreateDocument({
      title: newTitle.trim(),
      fileName: uploadedFileName || newTitle.trim(),
      fileType: selectedFileType,
      docNumber: `HC-${Date.now().toString().slice(-6)}`,
      category: newCategory,
      content: finalHtml,
      rawFileBase64: rawBase64,
      pageCount: parsedPageCount || 1,
      status: 'pending',
      createdBy: currentUser.id,
    });

    setNewTitle('');
    setNewContent('');
    setUploadedFileName('');
    setRawBase64('');
    setParsedPageCount(1);
    setConvertedByEngine(null);
    setShowCreateModal(false);
  };

  const getFileTypeBadge = (type?: DocumentFileType) => {
    switch (type) {
      case 'docx':
        return (
          <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-blue-100 text-blue-700 border border-blue-200">
            Word (.docx)
          </span>
        );
      case 'xlsx':
        return (
          <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-100 text-emerald-700 border border-emerald-200">
            Excel (.xlsx)
          </span>
        );
      case 'pdf':
        return (
          <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-red-100 text-red-700 border border-red-200">
            PDF (.pdf)
          </span>
        );
      default:
        return (
          <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-blue-100 text-blue-700 border border-blue-200">
            Word (.docx)
          </span>
        );
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & New Document */}
      <div className="bg-white rounded-2xl border border-gray-200 p-5 shadow-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-bold text-gray-900">Word / Excel / PDF 待盖章文档中枢</h1>
            <span className="text-xs px-2.5 py-0.5 rounded-full bg-red-100 text-red-700 font-bold">
              共 {documents.length} 份文档
            </span>
          </div>
          <p className="text-xs text-gray-500 mt-1">
            支持直接上传 PDF (.pdf)、Word (.docx/.doc) 及 Excel (.xlsx/.xls) 文件，精准任意拖拽移动印章位置并导出存证。
          </p>
        </div>

        <button
          onClick={() => setShowCreateModal(true)}
          className="flex items-center gap-1.5 px-4 py-2 bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-bold shadow-xs transition-colors shrink-0"
        >
          <Upload className="w-4 h-4" />
          <span>上传盖章文档</span>
        </button>
      </div>

      {downloadError && (
        <div
          role="alert"
          className="bg-red-50 border border-red-200 text-red-700 rounded-xl px-4 py-3 text-xs flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 text-red-600" />
            <span>导出失败：{downloadError}</span>
          </div>
          <button
            type="button"
            onClick={() => setDownloadError('')}
            aria-label="关闭导出错误提示"
            className="text-red-500 hover:text-red-700"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Filter & Search Bar */}
      <div className="flex flex-col sm:flex-row items-center justify-between gap-3 bg-white p-3 rounded-2xl border border-gray-200 shadow-xs">
        <div className="relative w-full sm:w-80">
          <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="搜索文档标题、编号或类型..."
            className="w-full pl-9 pr-3 py-1.5 border rounded-xl text-xs focus:ring-2 focus:ring-red-500"
          />
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto overflow-x-auto">
          {/* Format filter */}
          <div className="flex items-center bg-gray-100 p-1 rounded-xl text-xs">
            <button
              onClick={() => setFileTypeFilter('all')}
              className={`px-2.5 py-1 rounded-lg font-medium transition-colors whitespace-nowrap ${
                fileTypeFilter === 'all' ? 'bg-white text-gray-900 shadow-xs font-bold' : 'text-gray-500'
              }`}
            >
              全部格式
            </button>
            <button
              onClick={() => setFileTypeFilter('docx')}
              className={`px-2.5 py-1 rounded-lg font-medium transition-colors whitespace-nowrap ${
                fileTypeFilter === 'docx' ? 'bg-blue-600 text-white shadow-xs font-bold' : 'text-gray-500'
              }`}
            >
              Word (.docx)
            </button>
            <button
              onClick={() => setFileTypeFilter('xlsx')}
              className={`px-2.5 py-1 rounded-lg font-medium transition-colors whitespace-nowrap ${
                fileTypeFilter === 'xlsx' ? 'bg-emerald-600 text-white shadow-xs font-bold' : 'text-gray-500'
              }`}
            >
              Excel (.xlsx/.xls)
            </button>
            <button
              onClick={() => setFileTypeFilter('pdf')}
              className={`px-2.5 py-1 rounded-lg font-medium transition-colors whitespace-nowrap ${
                fileTypeFilter === 'pdf' ? 'bg-red-600 text-white shadow-xs font-bold' : 'text-gray-500'
              }`}
            >
              PDF (.pdf)
            </button>
          </div>

          {/* Status tabs */}
          <div className="flex items-center gap-1">
            {[
              { id: 'all', label: '全部状态' },
              { id: 'pending', label: '待加盖印章' },
              { id: 'signed', label: '已完成签署' },
            ].map((tab) => (
              <button
                key={tab.id}
                onClick={() => setStatusFilter(tab.id as any)}
                className={`px-3 py-1.5 rounded-xl text-xs font-medium whitespace-nowrap transition-colors ${
                  statusFilter === tab.id
                    ? 'bg-red-50 text-red-700 font-bold border border-red-200'
                    : 'text-gray-600 hover:bg-gray-100'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Sync Pending / Server Reconnect Banner */}
      <CloudSyncBanner
        entityLabel="合同"
        pendingCount={pendingSyncDocIds.length}
        isCloudSynced={isCloudSynced}
        isSyncingCloud={isSyncingCloud}
        onRetryCloudSync={onRetryCloudSync}
        pendingTitle={`当前有 ${pendingSyncDocIds.length} 份合同文档变更尚未写入 SQLite 服务端`}
        pendingDescription="未同步的合同原件与印章位置已暂存在本地缓存与 IndexedDB 中；连接恢复后可点击右侧按钮立即写入服务端文件夹。"
        retryButtonLabel="立即写入服务端"
        syncingButtonLabel="正在写入合同..."
      />

      {/* Documents Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {filteredDocs.map((doc) => {
          const isSigned = doc.status === 'signed';
          const isPendingCloudSync = pendingSyncDocIds.includes(doc.id);
          const docStamps = Array.isArray(doc.stamps) ? doc.stamps : [];

          return (
            <div
              key={doc.id}
              className="bg-white rounded-2xl border border-gray-200 hover:border-gray-300 p-5 shadow-xs hover:shadow-md transition-all flex flex-col justify-between"
            >
              <div>
                <div className="flex items-start justify-between gap-2 mb-2">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {getFileTypeBadge(doc.fileType)}
                    <span className="text-[10px] font-mono text-gray-500">
                      {doc.docNumber}
                    </span>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {isPendingCloudSync && (
                      <span className="text-[10px] px-2 py-0.5 rounded-full font-bold bg-amber-100 text-amber-800 border border-amber-200">
                        待写入服务端
                      </span>
                    )}
                    <span
                      className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${
                        isSigned
                          ? 'bg-green-100 text-green-700'
                          : 'bg-amber-100 text-amber-700'
                      }`}
                    >
                      {isSigned ? '已完成盖章存证' : '待加盖印章'}
                    </span>
                  </div>
                </div>

                <h3 className="font-bold text-sm text-gray-900 line-clamp-2 mt-1">
                  {doc.title || '未命名合同文档'}
                </h3>
                <p className="text-xs text-gray-500 mt-1">{doc.category || '业务合同'}</p>

                <div className="mt-4 pt-3 border-t border-gray-100 flex items-center justify-between text-xs text-gray-500">
                  <span>已加盖印章：</span>
                  <span className="font-bold text-red-600">
                    {docStamps.length > 0 ? `${docStamps.length} 枚印章/签名` : '尚未盖章'}
                  </span>
                </div>

                {/* Stamped Seals preview tags */}
                {docStamps.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1">
                    {docStamps.map((st, stIdx) => (
                      <span
                        key={st.id || `st-${stIdx}`}
                        className="text-[10px] bg-red-50 text-red-700 px-2 py-0.5 rounded-full border border-red-100 flex items-center gap-1 font-medium"
                      >
                        <Stamp className="w-2.5 h-2.5" />
                        <span className="truncate max-w-[120px]">{st.sealName || '电子印章'}</span>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* Action Buttons */}
              <div className="mt-5 pt-3 border-t border-gray-100 flex items-center justify-between gap-2">
                <button
                  onClick={() => onSelectDocumentForStamping(doc.id)}
                  className="flex-1 py-2 px-3 bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-bold shadow-xs transition-colors flex items-center justify-center gap-1.5"
                >
                  <Stamp className="w-3.5 h-3.5" />
                  <span>{isSigned ? '查看/移动印章' : '进入盖章并移动位置'}</span>
                </button>

                {(isSigned || docStamps.length > 0) && (
                  <button
                    onClick={() => handleQuickDownload(doc)}
                    disabled={downloadingDocId === doc.id}
                    title="立即下载已盖章合同 (PDF)"
                    className="py-2 px-3 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold shadow-xs transition-colors flex items-center justify-center gap-1 shrink-0 disabled:opacity-50"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>{downloadingDocId === doc.id ? '生成中...' : '下载合同'}</span>
                  </button>
                )}

                {documents.length > 1 && (
                  <button
                    onClick={() => onDeleteDocument(doc.id)}
                    title="删除文档"
                    className="p-2 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-xl transition-colors border border-gray-200"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Upload & Create Document Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="bg-white rounded-2xl shadow-2xl max-w-lg w-full overflow-hidden animate-in fade-in zoom-in-95 duration-150 max-h-[90vh] flex flex-col">
            <div className="px-5 py-4 border-b border-gray-200 flex items-center justify-between bg-gray-50">
              <h2 className="text-base font-bold text-gray-900 flex items-center gap-2">
                <Upload className="w-4 h-4 text-red-600" />
                <span>上传盖章文件（1:1 原版版式）</span>
              </h2>
              <button
                onClick={() => setShowCreateModal(false)}
                className="text-gray-400 hover:text-gray-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateSubmit} className="p-5 space-y-4 overflow-y-auto flex-1">
              {parseError && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
                  {parseError}
                </div>
              )}

              {/* Method 1: Pre-upload PDF / Native Word Engine Guidance */}
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 text-xs space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2">
                    <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-bold text-emerald-950">
                        1:1 零跑版建议：优先上传本地 Office / WPS 导出的 PDF
                      </p>
                      <p className="text-[11px] text-emerald-800 mt-0.5 leading-relaxed">
                        {engineHealth?.nativeEngineAvailable
                          ? `当前服务端已启用【${getEngineDisplayMeta(engineHealth.primaryEngine).label}】，上传 Word / Excel 也会自动调用原生引擎锁定为 1:1 PDF。`
                          : '本地 Word / Excel / WPS 导出的 PDF 自带原装字体与分页坐标，盖章及下载 100% 与原稿一致。'}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowPdfExportGuide((v) => !v)}
                    className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white border border-emerald-200 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100/60"
                  >
                    <HelpCircle className="w-3 h-3" />
                    <span>导出教程</span>
                    {showPdfExportGuide ? (
                      <ChevronUp className="w-3 h-3" />
                    ) : (
                      <ChevronDown className="w-3 h-3" />
                    )}
                  </button>
                </div>

                {showPdfExportGuide && (
                  <div className="pt-2 border-t border-emerald-200/80 text-[11px] text-emerald-900 space-y-1">
                    <p>• <strong>Microsoft Word / Excel</strong>：点击「文件」→「另存为 / 导出」→ 文件类型选择 <strong>PDF (*.pdf)</strong>（Excel 可在页面设置中选「将所有列调整为一页」）。</p>
                    <p>• <strong>WPS Office</strong>：点击左上角「文件」→「输出为 PDF」或工具栏「转为 PDF」。</p>
                    <p>• <strong>通用快捷键</strong>：按 <kbd className="px-1 py-0.5 bg-white border border-emerald-300 rounded font-mono text-[10px]">Ctrl + P</kbd>（Mac 为 ⌘+P）选择「另存为 PDF」。</p>
                  </div>
                )}
              </div>

              {/* File Dropzone */}
              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1.5">
                  选择本地 PDF、Word 或 Excel 文件 (.pdf, .docx, .doc, .xlsx, .xls)
                </label>
                <label className="border-2 border-dashed border-gray-300 hover:border-red-500 hover:bg-red-50/20 rounded-xl p-5 flex flex-col items-center justify-center cursor-pointer transition-all text-center">
                  <div className="w-12 h-12 rounded-full bg-red-50 flex items-center justify-center text-red-600 mb-2">
                    <FileUp className="w-6 h-6" />
                  </div>
                  {isParsing ? (
                    <div className="flex items-center gap-2 text-xs text-red-600 font-semibold">
                      <div className="w-4 h-4 border-2 border-red-600 border-t-transparent rounded-full animate-spin"></div>
                      <span>正在锁定文档 1:1 版式并解析页面...</span>
                    </div>
                  ) : uploadedFileName ? (
                    <div className="flex flex-col items-center">
                      <span className="text-xs font-bold text-gray-900 flex items-center gap-1.5">
                        <FileCheck2 className="w-4 h-4 text-green-600" />
                        已导入: {uploadedFileName}
                      </span>
                      <span className="text-[11px] text-green-700 mt-1">
                        {convertedByEngine
                          ? `已通过【${getEngineDisplayMeta(convertedByEngine).label}】锁定为 ${parsedPageCount} 页 1:1 PDF`
                          : selectedFileType === 'pdf'
                            ? `PDF 原件已就绪（共 ${parsedPageCount} 页 · 1:1 原生矢量版式）`
                            : selectedFileType === 'xlsx'
                              ? 'Excel 表格解析就绪，点击下方按钮立即开始盖章'
                              : 'Word 格式解析就绪，点击下方按钮立即开始盖章'}
                      </span>
                    </div>
                  ) : (
                    <div>
                      <span className="text-xs font-bold text-gray-800">点击选取或拖拽本地文件</span>
                      <p className="text-[11px] text-gray-400 mt-1">
                        支持 .pdf 原件，以及 .docx / .doc / .xlsx / .xls 自动锁版转 PDF
                      </p>
                    </div>
                  )}
                  <input
                    type="file"
                    accept=".pdf,.docx,.doc,.xlsx,.xls"
                    className="hidden"
                    onChange={handleFileUpload}
                  />
                </label>
              </div>

              {/* Lock Office -> PDF toggle */}
              <label className="flex items-start gap-2.5 p-2.5 rounded-xl bg-gray-50 border border-gray-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={lockWordAsPdfOnUpload}
                  onChange={(e) => setLockWordAsPdfOnUpload(e.target.checked)}
                  className="mt-0.5 rounded border-gray-300 text-red-600 focus:ring-red-500"
                />
                <div className="text-[11px] text-gray-700 leading-relaxed">
                  <span className="font-bold text-gray-900">上传 Word / Excel 时自动调用服务端引擎锁定为 PDF</span>
                  <span className="block text-gray-500">
                    {engineHealth
                      ? `当前优先引擎：${getEngineDisplayMeta(engineHealth.primaryEngine).label}`
                      : '支持 Windows Office COM / WPS SDK / Microsoft Graph / LibreOffice'}
                  </span>
                </div>
              </label>

              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1">文件标题 *</label>
                <input
                  type="text"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="例如：2026年采购报价审批单.xlsx 或 采购合同.pdf"
                  className="w-full px-3 py-2 border rounded-lg text-xs focus:ring-2 focus:ring-red-500"
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1">文件类型</label>
                  <select
                    value={selectedFileType}
                    onChange={(e) => setSelectedFileType(e.target.value as DocumentFileType)}
                    className="w-full px-3 py-2 border rounded-lg text-xs focus:ring-2 focus:ring-red-500"
                  >
                    <option value="pdf">PDF 文档 (.pdf · 1:1 推荐)</option>
                    <option value="docx">Word 文档 (.docx)</option>
                    <option value="xlsx">Excel 表格 (.xlsx/.xls)</option>
                    <option value="template">富文本合同模板</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1">合同业务分类</label>
                  <select
                    value={newCategory}
                    onChange={(e) => setNewCategory(e.target.value)}
                    className="w-full px-3 py-2 border rounded-lg text-xs focus:ring-2 focus:ring-red-500"
                  >
                    <option value="商务采购合同">商务采购合同</option>
                    <option value="技术服务与运维协议">技术服务与运维协议</option>
                    <option value="劳动保密协议">劳动保密协议</option>
                    <option value="法定授权委托书">法定授权委托书</option>
                  </select>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="px-4 py-2 text-xs text-gray-600 hover:bg-gray-100 rounded-lg"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={!newTitle.trim() || isParsing}
                  className="px-5 py-2 text-xs font-bold text-white bg-red-600 hover:bg-red-700 disabled:opacity-50 rounded-lg shadow-sm flex items-center gap-1.5"
                >
                  <Stamp className="w-4 h-4" />
                  <span>载入并前往移动盖章</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

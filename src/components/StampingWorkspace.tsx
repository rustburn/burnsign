import React, { Suspense, useState, useRef, useEffect } from 'react';
import {
  DocumentItem,
  Seal,
  PlacedStamp,
  User,
  AuditRecord,
  PagingSealEdge,
} from '../types/index.ts';
import {
  Stamp,
  PenTool,
  Download,
  ShieldCheck,
  RotateCw,
  Trash2,
  Lock,
  CheckCircle,
  FileText,
  ZoomIn,
  ZoomOut,
  Move,
  ArrowUp,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  Crosshair,
  FileCode,
  GripHorizontal,
  ChevronDown,
  ChevronUp,
  ChevronLeft,
  ChevronRight,
  PanelRightClose,
  PanelRightOpen,
  PanelLeftOpen,
  X,
} from './Icons.tsx';
import { canUserUseSeal, getUserAvailableSeals } from '../utils/sealPermissions.ts';
import { generateVerificationCode, computeDocumentFingerprint } from '../utils/auditVerification.ts';
import { base64ToUint8Array, formatWordDocumentHtml } from '../utils/binaryUtils.ts';
import { PdfPagesViewer, warmPdfWorker } from './PdfPagesViewer.tsx';
import {
  findBestPdfAnchor,
  type PdfTextAnchor,
  type RenderedPageBox,
} from '../utils/pdfStamperCore.ts';
import {
  buildVirtualPageFrames,
  generatePagingSealSlices,
  getPagingSliceMetrics,
  normalizeMultiPageFrames,
  realignPagingSealGroup,
  removePagingSealGroup,
  type PageFrame,
} from '../utils/pagingSealCore.ts';
import { SEAL_MIN_PX, SEAL_MAX_PX } from '../utils/sealSizeCore.ts';
import {
  computeStampPlacementOnPage,
  detectActivePageFrame,
  resolvePageNumberForStamp,
} from '../utils/stampPlacementCore.ts';
import {
  loadConvertedPdfFromIndexedDB,
  saveConvertedPdfToIndexedDB,
} from '../utils/idbCache.ts';
import {
  getEngineDisplayMeta,
  inferDocumentFileType,
  resolveOfficeExtension,
  type EngineHealthPayload,
  type PdfConversionEngineId,
} from '../utils/nativePdfEngine.ts';

import { lazyWithRetry } from '../utils/lazyWithRetry.ts';
import { ErrorBoundary } from './ErrorBoundary.tsx';

const SignaturePadModal = lazyWithRetry(
  () => import('./SignaturePadModal.tsx').then((m) => ({ default: m.SignaturePadModal })),
  '手写签名板'
);
const AuditCertificateModal = lazyWithRetry(
  () => import('./AuditCertificateModal.tsx').then((m) => ({ default: m.AuditCertificateModal })),
  '防伪存证报告'
);

let cachedEngineHealthPromise: Promise<EngineHealthPayload | null> | null = null;
let lastResolvedEngineHealth: EngineHealthPayload | null = null;

function setLruCache<K, V>(map: Map<K, V>, key: K, value: V, maxEntries: number): void {
  if (map.has(key)) {
    map.delete(key);
  } else if (map.size >= maxEntries) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, value);
}

const memoryPdfBytesCache = new Map<
  string,
  { bytes: Uint8Array; engine: PdfConversionEngineId | 'native-pdf' }
>();
const memorySampleDocxCache = new Map<string, ArrayBuffer>();
const memoryProcessedDocxCache = new Map<string, ArrayBuffer>();

export function clearStampingWorkspaceMemoryCaches(): void {
  memoryPdfBytesCache.clear();
  memorySampleDocxCache.clear();
  memoryProcessedDocxCache.clear();
}

function isHostPdfEngineUnavailableSync(): boolean {
  const winFlag = (
    window as unknown as { __SIGNCRAFT_NO_PDF_ENGINE__?: boolean }
  ).__SIGNCRAFT_NO_PDF_ENGINE__;
  if (winFlag === true) return true;
  if (lastResolvedEngineHealth && lastResolvedEngineHealth.libreOfficeAvailable === false) {
    return true;
  }
  return false;
}

function getCachedEngineHealth(): Promise<EngineHealthPayload | null> {
  if (!cachedEngineHealthPromise) {
    const winHealth = (
      window as unknown as { __preloadedHealthPromise?: Promise<EngineHealthPayload | null> }
    ).__preloadedHealthPromise;

    const basePromise = winHealth
      ? winHealth
      : fetch('/api/health')
          .then((r) => (r.ok ? (r.json() as Promise<EngineHealthPayload>) : null))
          .catch(() => null);

    cachedEngineHealthPromise = basePromise.then((h) => {
      if (h) {
        lastResolvedEngineHealth = h;
        if (h.libreOfficeAvailable === false) {
          (
            window as unknown as { __SIGNCRAFT_NO_PDF_ENGINE__?: boolean }
          ).__SIGNCRAFT_NO_PDF_ENGINE__ = true;
        }
      }
      return h;
    });
  }
  return cachedEngineHealthPromise;
}

interface StampingWorkspaceProps {
  documents: DocumentItem[];
  currentDocId: string;
  onSelectDoc: (id: string) => void;
  currentUser: User;
  allSeals: Seal[];
  onUpdateDocumentStamps: (docId: string, stamps: PlacedStamp[], status: DocumentItem['status'], auditHash: string) => void;
  onAddAuditRecord: (record: Omit<AuditRecord, 'id' | 'timestamp'>) => void;
  onSwitchToSealsTab: () => void;
  onHydrateDocumentBinary?: (docId: string) => Promise<string | null>;
  isMobilePreview?: boolean;
}

export const StampingWorkspace: React.FC<StampingWorkspaceProps> = ({
  documents,
  currentDocId,
  onSelectDoc,
  currentUser,
  allSeals,
  onUpdateDocumentStamps,
  onAddAuditRecord,
  onSwitchToSealsTab,
  onHydrateDocumentBinary,
  isMobilePreview = false,
}) => {
  const [isCompactViewport, setIsCompactViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 768 : false
  );
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(max-width: 767px)');
    const onChange = () => setIsCompactViewport(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  const isMobileMode = Boolean(isMobilePreview || isCompactViewport);

  const safeDocuments = Array.isArray(documents) ? documents : [];
  const safeAllSeals = Array.isArray(allSeals) ? allSeals : [];
  const currentDoc = safeDocuments.find((d) => d.id === currentDocId) || safeDocuments[0];
  const [stamps, setStamps] = useState<PlacedStamp[]>(
    currentDoc && Array.isArray(currentDoc.stamps) ? currentDoc.stamps : []
  );
  const stampsRef = useRef<PlacedStamp[]>(stamps);
  stampsRef.current = stamps;
  const [selectedStampId, setSelectedStampId] = useState<string | null>(null);
  const [zoomLevel, setZoomLevel] = useState<number>(100);
  const [isSignatureModalOpen, setIsSignatureModalOpen] = useState(false);
  const [isCertificateModalOpen, setIsCertificateModalOpen] = useState(false);
  const [showMobileSealDrawer, setShowMobileSealDrawer] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [isExportingWord, setIsExportingWord] = useState(false);
  const [notification, setNotification] = useState<string | null>(null);
  const [moveStep, setMoveStep] = useState<number>(5); // 1px, 5px, 15px
  const [isRightSidebarOpen, setIsRightSidebarOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 768 : true
  );
  const [isLeftSidebarOpen, setIsLeftSidebarOpen] = useState<boolean>(true);
  const [isDpadExpanded, setIsDpadExpanded] = useState<boolean>(true);
  const [isPresetExpanded, setIsPresetExpanded] = useState<boolean>(true);

  useEffect(() => {
    if (isMobileMode) {
      setShowMobileSealDrawer(false);
      setIsRightSidebarOpen(false);
    } else {
      setShowMobileSealDrawer(false);
    }
    const raf = requestAnimationFrame(() => {
      const firstSheet = docPaperRef.current?.querySelector('section.docx, .pdf-page-sheet') as HTMLElement | null;
      const pageW = firstSheet?.offsetWidth || 794;
      const containerW = paperContainerRef.current?.clientWidth || (isMobilePreview ? 380 : window.innerWidth);
      const availW = Math.max(280, containerW - (isMobileMode ? 24 : 64));
      if (pageW > availW) {
        const minZoom = isMobileMode ? 42 : 65;
        const fitZoom = Math.max(minZoom, Math.min(100, Math.floor((availW / pageW) * 20) * 5));
        setZoomLevel(fitZoom);
      } else if (pageW <= availW) {
        setZoomLevel(100);
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [isMobileMode, isMobilePreview, isLeftSidebarOpen, Boolean(selectedStampId && isRightSidebarOpen)]);
  const [pagingEdge, setPagingEdge] = useState<PagingSealEdge>('right');
  const [pagingYRatio, setPagingYRatio] = useState<number>(0.48);
  const [selectedPagingSealId, setSelectedPagingSealId] = useState<string>('');
  const [detectedPageCount, setDetectedPageCount] = useState<number>(() =>
    Math.max(1, currentDoc?.pageCount || 1)
  );
  const [currentPageNumber, setCurrentPageNumber] = useState<number>(1);
  const [paperUnscaledHeight, setPaperUnscaledHeight] = useState<number>(0);
  const prevZoomRef = useRef<number>(100);
  const lastUnscaledScrollTopRef = useRef<number>(0);

  // Native PDF / LibreOffice Option B state + docx-preview fallback ref
  const docxContainerRef = useRef<HTMLDivElement | null>(null);
  const renderedDocKeyRef = useRef<string>('');
  const prevDocIdRef = useRef<string>('');
  const [isNativeDocxRendered, setIsNativeDocxRendered] = useState<boolean>(false);
  const [activePdfBytes, setActivePdfBytes] = useState<Uint8Array | null>(null);
  const [pdfPageBoxes, setPdfPageBoxes] = useState<RenderedPageBox[]>([]);
  const [pdfTextAnchors, setPdfTextAnchors] = useState<PdfTextAnchor[]>([]);
  const [isPdfConverting, setIsPdfConverting] = useState<boolean>(false);
  const [activeConversionEngine, setActiveConversionEngine] = useState<PdfConversionEngineId | 'native-pdf' | null>(null);
  const isPdfViewerActive = Boolean(activePdfBytes && activePdfBytes.length > 0);
  const isPaginatedDocx =
    isPdfViewerActive ||
    isNativeDocxRendered ||
    Boolean(currentDoc?.content?.includes('docx-wrapper'));

  const docPaperRef = useRef<HTMLDivElement | null>(null);
  const paperContainerRef = useRef<HTMLElement | null>(null);
  const autoFitDocIdRef = useRef<string>('');
  const [isDragging, setIsDragging] = useState(false);
  const activeDragRef = useRef<{
    stampId: string;
    startClientX: number;
    startClientY: number;
    initialX: number;
    initialY: number;
    hasMoved: boolean;
  } | null>(null);
  const justFinishedDraggingRef = useRef(false);

  // Proactively pre-warm either PDFWorker or docx-preview bundle based on server PDF capability
  useEffect(() => {
    if (isHostPdfEngineUnavailableSync()) {
      void import('docx-preview');
      void import('../utils/docxPaginator.ts');
      return;
    }
    getCachedEngineHealth()
      .then((h) => {
        if (h && h.libreOfficeAvailable === false) {
          void import('docx-preview');
          void import('../utils/docxPaginator.ts');
        } else {
          warmPdfWorker();
        }
      })
      .catch(() => undefined);
  }, []);

  // Document 1:1 Fidelity Renderer: Native PDF / Server Converter (pdfjs-dist) with fast docx-preview fallback
  useEffect(() => {
    let isCancelled = false;
    if (!currentDoc) return;

    // Immediately clear stale previous document views when switching documents
    if (prevDocIdRef.current !== currentDoc.id) {
      prevDocIdRef.current = currentDoc.id;
      renderedDocKeyRef.current = '';
      autoFitDocIdRef.current = '';
      setZoomLevel(100);
      prevZoomRef.current = 100;
      lastUnscaledScrollTopRef.current = 0;
      setCurrentPageNumber(1);
      if (paperContainerRef.current) {
        paperContainerRef.current.scrollTop = 0;
        paperContainerRef.current.scrollLeft = 0;
      }
      setActivePdfBytes(null);
      setPdfPageBoxes([]);
      setPdfTextAnchors([]);
      setIsNativeDocxRendered(false);
      if (docxContainerRef.current) {
        docxContainerRef.current.innerHTML = '';
      }
    }

    const renderDocument = async () => {
      try {
      const resolvedType = inferDocumentFileType(
        currentDoc.fileType,
        currentDoc.fileName || currentDoc.title
      );
      const isPdf = resolvedType === 'pdf';
      const isExcel = resolvedType === 'xlsx';
      const isDocx = resolvedType === 'docx';

      if (!isPdf && !isDocx && !isExcel) {
        renderedDocKeyRef.current = '';
        setActivePdfBytes(null);
        setPdfPageBoxes([]);
        setPdfTextAnchors([]);
        setIsNativeDocxRendered(false);
        setIsPdfConverting(false);
        return;
      }

      const isBuiltInSampleDocx =
        isDocx &&
        !currentDoc.rawFileBase64 &&
        (currentDoc.id === 'doc-benyun' ||
          currentDoc.id === 'doc-1794308633541' ||
          currentDoc.id === 'doc-001');
      const sampleId = currentDoc.id === 'doc-001' ? 'doc-001' : 'doc-benyun';
      const docContentKey = isBuiltInSampleDocx
        ? `sample:${sampleId}`
        : `${currentDoc.id}:${resolvedType}:${
            currentDoc.rawFileBase64
              ? `${currentDoc.rawFileBase64.length}:${currentDoc.rawFileBase64.slice(0, 24)}`
              : 'nobin'
          }`;

      // Guard against redundant re-renders when Firestore metadata snapshots refresh unchanged doc state
      if (
        renderedDocKeyRef.current === docContentKey &&
        (activePdfBytes || docxContainerRef.current?.querySelector('section.docx'))
      ) {
        setIsPdfConverting(false);
        return;
      }

      // 0. Fast in-memory PDF cache hit (zero network, zero IDB wait, zero spinner)
      const memPdfKey = isBuiltInSampleDocx ? `sample-pdf:${sampleId}` : docContentKey;
      const memPdfHit = memoryPdfBytesCache.get(memPdfKey);
      if (memPdfHit && memPdfHit.bytes.length > 0) {
        warmPdfWorker();
        renderedDocKeyRef.current = docContentKey;
        setIsNativeDocxRendered(false);
        setIsPdfConverting(false);
        setPdfPageBoxes([]);
        setPdfTextAnchors([]);
        setActiveConversionEngine(memPdfHit.engine);
        setActivePdfBytes(memPdfHit.bytes);
        return;
      }

      const renderDocxViaPreview = async (rawBuffer: ArrayBuffer, procCacheKey: string) => {
        if (isCancelled || !docxContainerRef.current) return;
        const [
          docxPreview,
          {
            preprocessDocxBufferForRender,
            applyRenderedDocxPageNumbersSync,
            waitForDocxImages,
          },
        ] = await Promise.all([
          import('docx-preview'),
          import('../utils/docxPaginator.ts'),
        ]);
        if (isCancelled || !docxContainerRef.current) return;

        let processedBuffer = memoryProcessedDocxCache.get(procCacheKey);
        if (!processedBuffer) {
          processedBuffer = await preprocessDocxBufferForRender(rawBuffer);
          setLruCache(memoryProcessedDocxCache, procCacheKey, processedBuffer, 8);
        }
        if (isCancelled || !docxContainerRef.current) return;

        docxContainerRef.current.innerHTML = '';
        await docxPreview.renderAsync(processedBuffer, docxContainerRef.current, undefined, {
          inWrapper: true,
          ignoreWidth: false,
          ignoreHeight: false,
          ignoreFonts: false,
          breakPages: true,
          ignoreLastRenderedPageBreak: false,
          experimental: true,
          className: 'docx',
          renderHeaders: true,
          renderFooters: true,
          renderFootnotes: true,
          renderEndnotes: true,
          useBase64URL: true,
        });

        if (isCancelled || !docxContainerRef.current) return;

        applyRenderedDocxPageNumbersSync(docxContainerRef.current);
        renderedDocKeyRef.current = docContentKey;
        setIsNativeDocxRendered(true);
        setIsPdfConverting(false);
        if (autoFitDocIdRef.current !== currentDoc.id) {
          const firstSection = docxContainerRef.current.querySelector('section.docx') as HTMLElement | null;
          const pageW = firstSection?.offsetWidth || 794;
          const availW = Math.max(280, (paperContainerRef.current?.clientWidth || window.innerWidth) - 24);
          if (pageW > availW) {
            autoFitDocIdRef.current = currentDoc.id;
            const fitZoom = Math.max(42, Math.min(100, Math.floor((availW / pageW) * 20) * 5));
            setZoomLevel(fitZoom);
          }
        }
        window.dispatchEvent(new Event('signcraft:first-page-rendered'));

        // Decode embedded images without blocking initial Page 1 visibility
        void waitForDocxImages(docxContainerRef.current);
      };

      // 1. Built-in sample contract fast path (avoids duplicate fetches & waterfalls)
      if (isBuiltInSampleDocx) {
        const idbSampleKey = `sample-pdf:${sampleId}`;
        const winTyped = window as unknown as {
          __SIGNCRAFT_NO_PDF_ENGINE__?: boolean;
          __preloadedSamplePdf?: {
            docId: string;
            promise: Promise<{ bytes: Uint8Array; engine: string } | null>;
          };
          __preloadedSampleDocx?: {
            docId: string;
            promise: Promise<ArrayBuffer | null>;
          };
        };

        if (!isHostPdfEngineUnavailableSync()) {
          setIsPdfConverting(true);
          warmPdfWorker();

          const preloaded = winTyped.__preloadedSamplePdf;
          const hadMatchingPreload = Boolean(preloaded && preloaded.docId === sampleId);
          if (preloaded && preloaded.docId === sampleId) {
            try {
              const sampleResult = await preloaded.promise;
              if (isCancelled) return;
              if (sampleResult && sampleResult.bytes.length > 0) {
                const eng = sampleResult.engine as PdfConversionEngineId;
                setLruCache(memoryPdfBytesCache, idbSampleKey, { bytes: sampleResult.bytes, engine: eng }, 10);
                void saveConvertedPdfToIndexedDB(idbSampleKey, sampleResult.bytes);
                renderedDocKeyRef.current = docContentKey;
                setIsNativeDocxRendered(false);
                setIsPdfConverting(false);
                setPdfPageBoxes([]);
                setPdfTextAnchors([]);
                setActiveConversionEngine(eng);
                setActivePdfBytes(sampleResult.bytes);
                return;
              }
            } catch {
              // Fall through to IDB / fallback check
            }
          }

          if (!isHostPdfEngineUnavailableSync()) {
            const cachedSamplePdf = await loadConvertedPdfFromIndexedDB(idbSampleKey);
            if (isCancelled) return;
            if (cachedSamplePdf && cachedSamplePdf.length > 0) {
              setLruCache(
                memoryPdfBytesCache,
                idbSampleKey,
                { bytes: cachedSamplePdf, engine: 'libreoffice' },
                10
              );
              renderedDocKeyRef.current = docContentKey;
              setIsNativeDocxRendered(false);
              setIsPdfConverting(false);
              setPdfPageBoxes([]);
              setPdfTextAnchors([]);
              setActiveConversionEngine('libreoffice');
              setActivePdfBytes(cachedSamplePdf);
              getCachedEngineHealth()
                .then((h) => {
                  if (!isCancelled && h?.primaryEngine) {
                    setActiveConversionEngine(h.primaryEngine);
                  }
                })
                .catch(() => undefined);
              return;
            }

            if (!hadMatchingPreload) {
              try {
                const resp = await fetch(`/api/sample-pdf/${sampleId}`, {
                  credentials: 'same-origin',
                });
                if (resp.status === 204 || resp.headers.get('X-Pdf-Engine-Available') === 'false') {
                  winTyped.__SIGNCRAFT_NO_PDF_ENGINE__ = true;
                } else if (resp.ok) {
                  const engine = (resp.headers.get('X-Conversion-Engine') ||
                    'libreoffice') as PdfConversionEngineId;
                  const buf = await resp.arrayBuffer();
                  if (isCancelled) return;
                  const convertedBytes = new Uint8Array(buf);
                  if (convertedBytes.length > 0) {
                    setLruCache(
                      memoryPdfBytesCache,
                      idbSampleKey,
                      { bytes: convertedBytes, engine },
                      10
                    );
                    void saveConvertedPdfToIndexedDB(idbSampleKey, convertedBytes);
                    renderedDocKeyRef.current = docContentKey;
                    setIsNativeDocxRendered(false);
                    setIsPdfConverting(false);
                    setPdfPageBoxes([]);
                    setPdfTextAnchors([]);
                    setActiveConversionEngine(engine);
                    setActivePdfBytes(convertedBytes);
                    return;
                  }
                }
              } catch {
                // Fall through to local docx-preview fallback
              }
            }
          }
        }

        if (isCancelled) return;
        setIsPdfConverting(false);

        // Fast parallel docx-preview path for sample documents (loads deps & sample docx concurrently)
        try {
          const loadSampleBuffer = async (): Promise<ArrayBuffer> => {
            const memHit = memorySampleDocxCache.get(sampleId);
            if (memHit) return memHit;

            if (winTyped.__preloadedSampleDocx && winTyped.__preloadedSampleDocx.docId === sampleId) {
              const preBuf = await winTyped.__preloadedSampleDocx.promise.catch(() => null);
              if (preBuf && preBuf.byteLength > 0) {
                setLruCache(memorySampleDocxCache, sampleId, preBuf, 4);
                return preBuf;
              }
            }

            try {
              const resp = await fetch(`/api/sample-docx/${sampleId}`, {
                credentials: 'same-origin',
              });
              if (resp.ok) {
                const ab = await resp.arrayBuffer();
                if (ab.byteLength > 0) {
                  setLruCache(memorySampleDocxCache, sampleId, ab, 4);
                  return ab;
                }
              }
            } catch {
              // Fall back to client builder if route unavailable
            }

            const builderMod = await import('../utils/sampleDocxBuilder.ts');
            const builtB64 =
              sampleId === 'doc-001'
                ? await builderMod.buildStandardCloudContractDocx()
                : await builderMod.buildBenyunComputeAgreementDocx();
            const builtU8 = base64ToUint8Array(builtB64);
            const ab = builtU8.buffer.slice(
              builtU8.byteOffset,
              builtU8.byteOffset + builtU8.byteLength
            ) as ArrayBuffer;
            setLruCache(memorySampleDocxCache, sampleId, ab, 4);
            return ab;
          };

          const [sampleBuf] = await Promise.all([
            loadSampleBuffer(),
            import('docx-preview'),
            import('../utils/docxPaginator.ts'),
          ]);
          if (isCancelled) return;
          await renderDocxViaPreview(sampleBuf, `sample-docx:${sampleId}`);
          return;
        } catch (err) {
          console.warn('Sample docx-preview rendering error, using HTML:', err);
          if (!isCancelled) {
            renderedDocKeyRef.current = '';
            setIsNativeDocxRendered(false);
            setIsPdfConverting(false);
          }
          return;
        }
      }

      // 2. Uploaded / Hydrated Documents
      let base64 = currentDoc.rawFileBase64;
      if (!base64 && onHydrateDocumentBinary) {
        base64 = (await onHydrateDocumentBinary(currentDoc.id)) || undefined;
      }
      if (isCancelled) return;

      if (!base64) {
        renderedDocKeyRef.current = '';
        setActivePdfBytes(null);
        setPdfPageBoxes([]);
        setPdfTextAnchors([]);
        setIsNativeDocxRendered(false);
        setIsPdfConverting(false);
        return;
      }

      const renderKey = `${currentDoc.id}:${base64.length}:${base64.slice(0, 24)}`;
      const uint8 = base64ToUint8Array(base64);

      // Uploaded PDF files render directly through PdfPagesViewer
      if (isPdf) {
        warmPdfWorker();
        setLruCache(memoryPdfBytesCache, docContentKey, { bytes: uint8, engine: 'native-pdf' }, 10);
        renderedDocKeyRef.current = docContentKey;
        setIsNativeDocxRendered(false);
        setIsPdfConverting(false);
        setPdfPageBoxes([]);
        setPdfTextAnchors([]);
        setActiveConversionEngine('native-pdf');
        setActivePdfBytes(uint8);
        return;
      }

      // Office files (Word / Excel)
      const idbCacheKey = isExcel ? `${renderKey}:xls-v2` : renderKey;
      const healthPromise = getCachedEngineHealth();

      // Check IDB PDF cache (fast local store) & resolved server health in parallel
      const [cachedPdf, healthJson] = await Promise.all([
        loadConvertedPdfFromIndexedDB(idbCacheKey),
        isHostPdfEngineUnavailableSync() ? Promise.resolve(lastResolvedEngineHealth) : healthPromise,
      ]);
      if (isCancelled) return;

      if (cachedPdf && cachedPdf.length > 0) {
        warmPdfWorker();
        const engine = healthJson?.primaryEngine || 'libreoffice';
        setLruCache(memoryPdfBytesCache, docContentKey, { bytes: cachedPdf, engine }, 10);
        renderedDocKeyRef.current = docContentKey;
        setIsNativeDocxRendered(false);
        setIsPdfConverting(false);
        setPdfPageBoxes([]);
        setPdfTextAnchors([]);
        setActiveConversionEngine(engine);
        setActivePdfBytes(cachedPdf);
        return;
      }

      let canConvertServerSide = !isHostPdfEngineUnavailableSync();
      let serverPrimaryEngine: PdfConversionEngineId = 'libreoffice';
      if (healthJson) {
        canConvertServerSide = isExcel
          ? (healthJson.calcAvailable ?? healthJson.libreOfficeAvailable) !== false
          : healthJson.libreOfficeAvailable !== false;
        if (healthJson.primaryEngine) {
          serverPrimaryEngine = healthJson.primaryEngine;
        }
      }

      if (canConvertServerSide) {
        warmPdfWorker();
        setIsPdfConverting(true);
        setActivePdfBytes(null);
        setPdfPageBoxes([]);
        setPdfTextAnchors([]);
        setActiveConversionEngine(null);

        try {
          const rawBuffer = uint8.buffer.slice(
            uint8.byteOffset,
            uint8.byteOffset + uint8.byteLength
          ) as ArrayBuffer;
          const officeExt = resolveOfficeExtension({
            fileName: currentDoc.fileName || currentDoc.title,
            explicitExt: isExcel ? 'xlsx' : 'docx',
            buffer: uint8,
          });

          const resp = await fetch('/api/office-to-pdf', {
            method: 'POST',
            credentials: 'same-origin',
            headers: {
              'Content-Type': 'application/octet-stream',
              'X-Office-Ext': officeExt,
              'X-Source-Filename': encodeURIComponent(currentDoc.fileName || currentDoc.title || ''),
            },
            body: rawBuffer,
          });

          if (isCancelled) return;

          if (resp.ok) {
            const usedEngine = (resp.headers.get('X-Conversion-Engine') ||
              serverPrimaryEngine) as PdfConversionEngineId;
            const pdfArrayBuf = await resp.arrayBuffer();
            if (isCancelled) return;
            const convertedBytes = new Uint8Array(pdfArrayBuf);
            if (convertedBytes.length > 0) {
              setLruCache(
                memoryPdfBytesCache,
                docContentKey,
                { bytes: convertedBytes, engine: usedEngine },
                10
              );
              void saveConvertedPdfToIndexedDB(idbCacheKey, convertedBytes);
              renderedDocKeyRef.current = docContentKey;
              setIsNativeDocxRendered(false);
              setIsPdfConverting(false);
              setActiveConversionEngine(usedEngine);
              setActivePdfBytes(convertedBytes);
              return;
            }
          }
        } catch (err) {
          console.warn('Server Office->PDF conversion unavailable, using local fallback:', err);
        }
      }

      if (isCancelled) return;
      setIsPdfConverting(false);

      // Excel files without server PDF conversion render via the extracted HTML sheet table fallback
      if (isExcel) {
        renderedDocKeyRef.current = docContentKey;
        setIsNativeDocxRendered(false);
        window.dispatchEvent(new Event('signcraft:first-page-rendered'));
        return;
      }

      // Graceful fallback to docx-preview when PDF service is unavailable
      if (!docxContainerRef.current) return;
      try {
        const rawBuffer = uint8.buffer.slice(
          uint8.byteOffset,
          uint8.byteOffset + uint8.byteLength
        ) as ArrayBuffer;
        await renderDocxViaPreview(rawBuffer, renderKey);
      } catch (err) {
        console.warn('Fallback docx-preview rendering error, using HTML:', err);
        if (!isCancelled) {
          renderedDocKeyRef.current = '';
          setIsNativeDocxRendered(false);
          setIsPdfConverting(false);
        }
      }
      } catch (outerErr) {
        console.warn('Document rendering fell back to safe HTML mode:', outerErr);
        if (!isCancelled) {
          renderedDocKeyRef.current = '';
          setActivePdfBytes(null);
          setPdfPageBoxes([]);
          setPdfTextAnchors([]);
          setIsNativeDocxRendered(false);
          setIsPdfConverting(false);
        }
      }
    };

    renderDocument();

    return () => {
      isCancelled = true;
    };
  }, [currentDoc?.id, currentDoc?.rawFileBase64, currentDoc?.title]);

  const resolveStampImageUrl = (stamp: PlacedStamp): string =>
    stamp.imageUrl || safeAllSeals.find((sl) => sl.id === stamp.sealId)?.imageUrl || '';

  // Sync stamps whenever active document ID changes
  useEffect(() => {
    if (currentDoc) {
      setStamps(
        (currentDoc.stamps || []).map((s) => ({
          ...s,
          imageUrl: resolveStampImageUrl(s),
        }))
      );
      setSelectedStampId(null);
    }
  }, [currentDocId]);

  // Sync incoming cloud/rehydrated stamps when idle (not dragging)
  useEffect(() => {
    if (!currentDoc || activeDragRef.current) return;
    const nextDocStamps = (currentDoc.stamps || []).map((s) => ({
      ...s,
      imageUrl: resolveStampImageUrl(s),
    }));
    setStamps(nextDocStamps);
  }, [currentDoc?.stamps, allSeals]);

  const showToast = (msg: string) => {
    setNotification(msg);
    setTimeout(() => setNotification(null), 3000);
  };

  // Keyboard arrow keys for micro-adjusting stamp position
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!selectedStampId) return;
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
        e.preventDefault();
        const step = e.shiftKey ? 15 : 3;
        setStamps((prev) =>
          prev.map((s) => {
            if (s.id !== selectedStampId) return s;
            let nx = s.x;
            let ny = s.y;
            if (e.key === 'ArrowUp') ny -= step;
            if (e.key === 'ArrowDown') ny += step;
            if (e.key === 'ArrowLeft') nx -= step;
            if (e.key === 'ArrowRight') nx += step;
            return { ...s, x: Math.round(nx), y: Math.round(ny) };
          })
        );
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedStampId]);

  // Get seals available to this user based on permissions
  const availableSeals = getUserAvailableSeals(currentUser, safeAllSeals);

  const defaultPagingSeal =
    availableSeals.find((s) => s.id === selectedPagingSealId) ||
    availableSeals.find((s) => s.type === 'company') ||
    availableSeals.find((s) => s.type === 'contract') ||
    availableSeals[0] ||
    null;

  // Resolve exact page bounding frames relative to docPaperRef for automatic 骑缝章 slicing
  const getDocumentPageFrames = (): PageFrame[] => {
    if (isPdfViewerActive && pdfPageBoxes.length > 0) {
      return pdfPageBoxes.map((b) => ({
        pageIndex: b.pageIndex,
        left: b.left,
        top: b.top,
        width: b.width,
        height: b.height,
      }));
    }

    const paper = docPaperRef.current;
    if (paper) {
      const sheetEls = Array.from(
        paper.querySelectorAll('section.docx, .pdf-page-sheet')
      ) as HTMLElement[];
      if (sheetEls.length > 0) {
        const paperRect = paper.getBoundingClientRect();
        const scale = zoomLevel / 100 || 1;
        const domFrames = sheetEls.map((el, idx) => {
          let cur: HTMLElement | null = el;
          let offLeft = 0;
          let offTop = 0;
          while (cur && cur !== paper) {
            offLeft += cur.offsetLeft;
            offTop += cur.offsetTop;
            cur = cur.offsetParent as HTMLElement | null;
          }
          if (cur === paper && el.offsetWidth > 0 && el.offsetHeight > 0) {
            return {
              pageIndex: idx,
              left: Math.round(offLeft),
              top: Math.round(offTop),
              width: Math.round(el.offsetWidth),
              height: Math.round(el.offsetHeight),
            };
          }
          const r = el.getBoundingClientRect();
          return {
            pageIndex: idx,
            left: Math.round((r.left - paperRect.left) / scale),
            top: Math.round((r.top - paperRect.top) / scale),
            width: Math.round(r.width / scale) || el.offsetWidth || 794,
            height: Math.round(r.height / scale) || el.offsetHeight || 1123,
          };
        });
        return normalizeMultiPageFrames(domFrames, currentDoc?.pageCount);
      }

      const paperW = paper.offsetWidth || 794;
      const paperH = paper.offsetHeight || 1123;
      return normalizeMultiPageFrames(buildVirtualPageFrames(paperW, paperH, 1123), currentDoc?.pageCount);
    }

    return buildVirtualPageFrames(794, Math.max(1123, (currentDoc?.pageCount || 1) * 1123), 1123, 24);
  };

  // Refresh displayed page count whenever document content / rendered PDF pages change
  useEffect(() => {
    if (isPdfViewerActive && pdfPageBoxes.length > 0) {
      setDetectedPageCount(pdfPageBoxes.length);
      return;
    }
    const timer = window.setTimeout(() => {
      const frames = getDocumentPageFrames();
      setDetectedPageCount(Math.max(1, frames.length));
    }, 120);
    return () => window.clearTimeout(timer);
  }, [currentDoc?.id, isPdfViewerActive, pdfPageBoxes.length, isNativeDocxRendered, currentDoc?.content?.length]);

  // Compute current visible viewport bounds [visTop, visBottom] in unscaled docPaperRef CSS coordinates
  const getViewportBoundsInPaper = (): { visTop: number; visBottom: number } => {
    const container = paperContainerRef.current;
    const paper = docPaperRef.current;
    const scale = zoomLevel / 100 || 1;
    if (!container || !paper) {
      return { visTop: 0, visBottom: 900 };
    }
    const cRect = container.getBoundingClientRect();
    const pRect = paper.getBoundingClientRect();
    const visTop = (cRect.top - pRect.top) / scale;
    const visBottom = (cRect.bottom - pRect.top) / scale;
    return {
      visTop,
      visBottom: visBottom > visTop ? visBottom : visTop + container.clientHeight / scale,
    };
  };

  // Resolve the page frame currently occupying the majority of the user's scroll viewport
  const getActiveVisiblePageFrame = (): {
    pages: PageFrame[];
    targetPage: PageFrame;
    visTop: number;
    visBottom: number;
  } => {
    const pages = getDocumentPageFrames();
    const { visTop, visBottom } = getViewportBoundsInPaper();
    const targetPage = detectActivePageFrame(pages, visTop, visBottom);
    return { pages, targetPage, visTop, visBottom };
  };

  const syncCurrentPageFromViewport = () => {
    const container = paperContainerRef.current;
    if (container && zoomLevel === prevZoomRef.current) {
      lastUnscaledScrollTopRef.current = container.scrollTop / (zoomLevel / 100 || 1);
    }
    const { targetPage } = getActiveVisiblePageFrame();
    const nextNum = targetPage.pageIndex + 1;
    setCurrentPageNumber((prev) => (prev === nextNum ? prev : nextNum));
  };

  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      syncCurrentPageFromViewport();
    });
    return () => cancelAnimationFrame(raf);
  }, [currentDoc?.id, detectedPageCount, zoomLevel, isPdfViewerActive, isNativeDocxRendered]);

  const scrollToPage = (targetPageNum: number) => {
    const pages = getDocumentPageFrames();
    const maxPage = Math.max(1, pages.length);
    const clampedPage = Math.max(1, Math.min(maxPage, targetPageNum));
    const frame = pages[clampedPage - 1];
    const container = paperContainerRef.current;
    const paper = docPaperRef.current;
    if (frame && container && paper) {
      const scale = zoomLevel / 100 || 1;
      const cRect = container.getBoundingClientRect();
      const pRect = paper.getBoundingClientRect();
      const paperScrollOffsetTop = pRect.top - cRect.top + container.scrollTop;
      const targetScrollTop = Math.max(0, Math.round(paperScrollOffsetTop + frame.top * scale - 16));
      lastUnscaledScrollTopRef.current = targetScrollTop / scale;
      container.scrollTo({ top: targetScrollTop, behavior: 'smooth' });
    }
    setCurrentPageNumber(clampedPage);
  };

  // Track unscaled paper height so CSS transform scaling collapses layout height cleanly without empty ghost void
  useEffect(() => {
    const paper = docPaperRef.current;
    if (!paper) return;
    const updateH = () => {
      const h = paper.offsetHeight;
      if (h > 0) setPaperUnscaledHeight(h);
    };
    updateH();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(updateH);
    ro.observe(paper);
    return () => ro.disconnect();
  }, [currentDoc?.id, isPdfViewerActive, pdfPageBoxes.length, isNativeDocxRendered]);

  // Preserve viewport scroll anchor when zoom level changes (e.g. auto-fit when right inspector opens)
  useEffect(() => {
    const prevZoom = prevZoomRef.current;
    if (prevZoom === zoomLevel) return;
    prevZoomRef.current = zoomLevel;
    const container = paperContainerRef.current;
    if (!container || prevZoom <= 0) return;
    const targetScrollTop = Math.max(0, Math.round(lastUnscaledScrollTopRef.current * (zoomLevel / 100)));
    requestAnimationFrame(() => {
      if (paperContainerRef.current && targetScrollTop > 0) {
        paperContainerRef.current.scrollTop = targetScrollTop;
      }
      syncCurrentPageFromViewport();
    });
  }, [zoomLevel]);

  // 1-Click Automatic Cross-Page Paging Seal (全自动骑缝章)
  const handleAutoPagingSeal = (
    sealOverride?: Seal,
    edgeOverride?: PagingSealEdge,
    yRatioOverride?: number
  ) => {
    const targetSeal = sealOverride || defaultPagingSeal;
    if (!targetSeal) {
      showToast('❌ 当前暂无可用印章，请联系管理员分配授权');
      return;
    }

    if (!canUserUseSeal(currentUser, targetSeal)) {
      showToast('❌ 您没有权限使用此印章，请联系管理员分配授权');
      return;
    }

    if (currentDoc.status === 'signed' || currentDoc.status === 'archived') {
      showToast('⚠️ 当前合同已签署归档，不可修改印章');
      return;
    }

    const pages = getDocumentPageFrames();
    setDetectedPageCount(Math.max(1, pages.length));
    const effectiveEdge = edgeOverride || pagingEdge;
    const effectiveY = typeof yRatioOverride === 'number' ? yRatioOverride : pagingYRatio;

    const activeSameSealStamp =
      selectedStampId
        ? stampsRef.current.find(
            (s) => s.id === selectedStampId && !s.pagingGroupId && s.sealId === targetSeal.id
          )
        : undefined;

    const result = generatePagingSealSlices({
      seal: targetSeal,
      pages,
      edge: effectiveEdge,
      yRatio: effectiveY,
      widthOverride: activeSameSealStamp?.width,
      heightOverride: activeSameSealStamp?.height,
      placedByUserId: currentUser.id,
      placedByUserName: currentUser.name,
      verificationCodeFactory: (idx) =>
        generateVerificationCode(currentDoc.id, targetSeal.id, Date.now() + idx * 17),
    });

    if (!result.ok) {
      showToast(`⚠️ ${result.reason || '当前文档仅 1 页，骑缝章至少需要 2 页文档'}`);
      return;
    }

    // Avoid accidental duplicate stacking of the same seal on the same edge
    const keptStamps = stamps.filter(
      (s) => !(s.pagingGroupId && s.sealId === targetSeal.id && s.pagingEdge === effectiveEdge)
    );
    const nextStamps = [...keptStamps, ...result.slices];

    setStamps(nextStamps);
    setSelectedStampId(result.slices[0].id);
    setShowMobileSealDrawer(false);
    if (isMobileMode) {
      setIsRightSidebarOpen(false);
    }
    onUpdateDocumentStamps(currentDoc.id, nextStamps, currentDoc.status, currentDoc.auditHash || '');

    showToast(
      `✓ 已全自动在 1~${result.totalPages} 页${effectiveEdge === 'right' ? '右侧' : '左侧'}边缘加盖【${targetSeal.name}】骑缝章（共 ${result.totalPages} 片无缝拼接）`
    );
  };

  // Place a seal onto the currently viewed page of the document
  const handlePlaceSeal = (seal: Seal) => {
    if (!canUserUseSeal(currentUser, seal)) {
      showToast('❌ 您没有权限使用此印章，请联系管理员分配授权');
      return;
    }

    if (currentDoc.status === 'signed' || currentDoc.status === 'archived') {
      showToast('⚠️ 当前合同已签署归档，不可修改印章');
      return;
    }

    const paper = docPaperRef.current;
    const { targetPage, visTop, visBottom } = getActiveVisiblePageFrame();
    let currentPageAnchor: { x: number; y: number } | null = null;

    if (isPdfViewerActive && pdfPageBoxes.length > 0) {
      const anchor = findBestPdfAnchor(pdfTextAnchors, 'partyB', targetPage.pageIndex);
      if (anchor) {
        currentPageAnchor = {
          x: Math.round(anchor.x + 12),
          y: Math.round(anchor.y - 18),
        };
      }
    } else if (paper) {
      const paperRect = paper.getBoundingClientRect();
      const scale = zoomLevel / 100 || 1;
      const isInsideTargetPage = (el: HTMLElement): boolean => {
        const r = el.getBoundingClientRect();
        const elCenterY = (r.top - paperRect.top) / scale + (r.height / scale) / 2;
        return elCenterY >= targetPage.top && elCenterY <= targetPage.top + targetPage.height;
      };

      // Search only leaf-level table cells / paragraphs / spans inside the active page
      const leafElements = (Array.from(paper.querySelectorAll('td, p, span')) as HTMLElement[]).filter(
        (el) =>
          !el.querySelector('table, section') &&
          (el.textContent || '').trim().length <= 120 &&
          isInsideTargetPage(el)
      );

      const bTarget =
        leafElements.find((el) => {
          const text = (el.textContent || '').trim();
          return (
            (text.includes('乙方（盖章）') ||
              text.includes('乙方盖章') ||
              text.includes('乙方（待盖章') ||
              text.includes('公章：') ||
              text.includes('公章:')) &&
            !text.includes('甲方')
          );
        }) ||
        leafElements.find((el) => {
          const text = (el.textContent || '').trim();
          return text.includes('盖章处') && !text.includes('甲方');
        });

      if (bTarget) {
        const dropRect = bTarget.getBoundingClientRect();
        currentPageAnchor = {
          x: Math.round((dropRect.left - paperRect.left) / scale + 20),
          y: Math.round((dropRect.top - paperRect.top) / scale + 12),
        };
      } else {
        const dropzones = Array.from(
          paper.querySelectorAll('#sign-dropzone, #sign-dropzone-party-b, [data-sign-zone="party-b"]')
        ) as HTMLElement[];
        const dropzoneB = dropzones.find(isInsideTargetPage) || null;
        if (dropzoneB) {
          const dropRect = dropzoneB.getBoundingClientRect();
          currentPageAnchor = {
            x: Math.round(
              (dropRect.left - paperRect.left) / scale + ((dropRect.width / scale) - seal.defaultWidth) / 2
            ),
            y: Math.round(
              (dropRect.top - paperRect.top) / scale + ((dropRect.height / scale) - seal.defaultHeight) / 2 + 10
            ),
          };
        }
      }
    }

    const samePageExistingStamps = stampsRef.current
      .filter((s) => !s.pagingGroupId && s.pageNumber === targetPage.pageIndex + 1)
      .map((s) => ({ x: s.x, y: s.y }));

    const placement = computeStampPlacementOnPage({
      targetPage,
      viewportTopPx: visTop,
      viewportBottomPx: visBottom,
      stampWidth: seal.defaultWidth,
      stampHeight: seal.defaultHeight,
      anchor: currentPageAnchor,
      existingStamps: samePageExistingStamps,
      defaultXRatio: 0.58,
      defaultYRatio: 0.68,
    });

    const newStamp: PlacedStamp = {
      id: `stamp-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`,
      sealId: seal.id,
      sealName: seal.name,
      sealType: seal.type,
      imageUrl: seal.imageUrl,
      x: placement.x,
      y: placement.y,
      width: seal.defaultWidth,
      height: seal.defaultHeight,
      rotation: Math.round((Math.random() - 0.5) * 6), // subtle organic -3° to +3° tilt
      opacity: 0.95,
      pageNumber: placement.pageNumber,
      placedByUserId: currentUser.id,
      placedByUserName: currentUser.name,
      placedAt: new Date().toLocaleString(),
      verificationCode: generateVerificationCode(currentDoc.id, seal.id, Date.now()),
      includeDateStamp: false,
      dateStampText: new Date().toLocaleDateString('zh-CN', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }),
      isSignature: false,
    };

    const nextStamps = [...stampsRef.current, newStamp];
    stampsRef.current = nextStamps;
    setStamps(nextStamps);
    setSelectedStampId(newStamp.id);
    setCurrentPageNumber(placement.pageNumber);
    setShowMobileSealDrawer(false);
    if (isMobileMode) {
      setIsRightSidebarOpen(false);
    }
    onUpdateDocumentStamps(currentDoc.id, nextStamps, currentDoc.status, currentDoc.auditHash || '');

    showToast(
      `✓ 已在第 ${placement.pageNumber} 页盖入【${seal.name}】，${
        isMobileMode ? '手指可直接拖动调整位置' : '可任意拖动微调位置'
      }`
    );
  };

  // Place handwritten signature onto the currently viewed page
  const handlePlaceSignature = (signatureDataUrl: string) => {
    if (currentDoc.status === 'signed' || currentDoc.status === 'archived') {
      showToast('⚠️ 当前合同已签署归档，不可修改印章');
      return;
    }

    const { targetPage, visTop, visBottom } = getActiveVisiblePageFrame();
    const sigWidth = 140;
    const sigHeight = 70;
    const samePageExisting = stampsRef.current
      .filter((s) => !s.pagingGroupId && s.pageNumber === targetPage.pageIndex + 1)
      .map((s) => ({ x: s.x, y: s.y }));

    const placement = computeStampPlacementOnPage({
      targetPage,
      viewportTopPx: visTop,
      viewportBottomPx: visBottom,
      stampWidth: sigWidth,
      stampHeight: sigHeight,
      anchor: null,
      existingStamps: samePageExisting,
      defaultXRatio: 0.62,
      defaultYRatio: 0.74,
    });

    const newSignature: PlacedStamp = {
      id: `sig-${Date.now()}`,
      sealId: `sig-custom-${currentUser.id}`,
      sealName: `${currentUser.name} 手写签名`,
      sealType: 'personal',
      imageUrl: signatureDataUrl,
      x: placement.x,
      y: placement.y,
      width: sigWidth,
      height: sigHeight,
      rotation: 0,
      opacity: 0.98,
      pageNumber: placement.pageNumber,
      placedByUserId: currentUser.id,
      placedByUserName: currentUser.name,
      placedAt: new Date().toLocaleString(),
      verificationCode: generateVerificationCode(currentDoc.id, 'signature', Date.now()),
      includeDateStamp: false,
      isSignature: true,
    };

    const nextStamps = [...stampsRef.current, newSignature];
    stampsRef.current = nextStamps;
    setStamps(nextStamps);
    setSelectedStampId(newSignature.id);
    setCurrentPageNumber(placement.pageNumber);
    onUpdateDocumentStamps(currentDoc.id, nextStamps, currentDoc.status, currentDoc.auditHash || '');
    showToast(`✓ 已在第 ${placement.pageNumber} 页添加签署人【${currentUser.name}】手写签名，可拖拽调整位置`);
  };

  // Dragging logic for placed stamps (both mouse and touch events with window tracking)
  const handlePointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    stampId: string
  ) => {
    // Only accept primary button (left mouse button or single touch)
    if (e.button !== 0 && e.pointerType === 'mouse') return;

    e.stopPropagation();
    e.preventDefault();

    setSelectedStampId(stampId);

    const stamp = stamps.find((s) => s.id === stampId);
    if (!stamp) return;

    activeDragRef.current = {
      stampId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      initialX: stamp.x,
      initialY: stamp.y,
      hasMoved: false,
    };

    // Temporarily apply global cursor style to body during drag
    document.body.style.cursor = 'grabbing';
    document.body.style.userSelect = 'none';

    const handleWindowPointerMove = (moveEv: PointerEvent) => {
      if (!activeDragRef.current) return;
      const {
        stampId: sId,
        startClientX,
        startClientY,
        initialX,
        initialY,
      } = activeDragRef.current;

      const deltaScreenX = moveEv.clientX - startClientX;
      const deltaScreenY = moveEv.clientY - startClientY;

      if (!activeDragRef.current.hasMoved) {
        if (Math.abs(deltaScreenX) > 2 || Math.abs(deltaScreenY) > 2) {
          activeDragRef.current.hasMoved = true;
          setIsDragging(true);
        }
      }

      if (!activeDragRef.current.hasMoved) return;

      const scale = zoomLevel / 100 || 1;
      const deltaDocX = deltaScreenX / scale;
      const deltaDocY = deltaScreenY / scale;

      const paper = docPaperRef.current;
      const paperWidth = paper ? paper.offsetWidth : 760;
      const paperHeight = paper ? paper.offsetHeight : 1040;

      const newTargetX = initialX + deltaDocX;
      const newTargetY = initialY + deltaDocY;

      const prev = stampsRef.current;
      const dragged = prev.find((s) => s.id === sId);
      let nextMoved: PlacedStamp[];
      if (dragged?.pagingGroupId) {
        const pages = getDocumentPageFrames();
        const pageIdx = dragged.pagingSliceIndex ?? Math.max(0, (dragged.pageNumber || 1) - 1);
        const page = pages[pageIdx] || pages[0];
        const usableY = page ? Math.max(1, page.height - dragged.height) : 800;
        const nextYRatio = page ? (newTargetY - page.top) / usableY : 0.48;
        nextMoved = realignPagingSealGroup(prev, dragged.pagingGroupId, pages, {
          yRatio: nextYRatio,
        });
      } else {
        nextMoved = prev.map((s) => {
          if (s.id !== sId) return s;
          // Clamp bounds inside paper allowing standard overlap margins
          const clampedX = Math.round(
            Math.max(-s.width * 0.4, Math.min(newTargetX, paperWidth - s.width * 0.6))
          );
          const clampedY = Math.round(
            Math.max(-s.height * 0.4, Math.min(newTargetY, paperHeight - s.height * 0.6))
          );
          return {
            ...s,
            x: clampedX,
            y: clampedY,
          };
        });
      }
      stampsRef.current = nextMoved;
      setStamps(nextMoved);
    };

    const handleWindowPointerUp = () => {
      window.removeEventListener('pointermove', handleWindowPointerMove);
      window.removeEventListener('pointerup', handleWindowPointerUp);
      window.removeEventListener('pointercancel', handleWindowPointerUp);

      document.body.style.cursor = '';
      document.body.style.userSelect = '';

      if (activeDragRef.current?.hasMoved) {
        justFinishedDraggingRef.current = true;
        setTimeout(() => {
          justFinishedDraggingRef.current = false;
        }, 150);
        const pages = getDocumentPageFrames();
        const synced = stampsRef.current.map((s) =>
          s.id === activeDragRef.current?.stampId && !s.pagingGroupId
            ? { ...s, pageNumber: resolvePageNumberForStamp(s, pages) }
            : s
        );
        stampsRef.current = synced;
        setStamps(synced);
        // Persist newly dragged stamp coordinates outside React updater
        onUpdateDocumentStamps(currentDoc.id, synced, currentDoc.status, currentDoc.auditHash || '');
      }

      activeDragRef.current = null;
      setIsDragging(false);
    };

    window.addEventListener('pointermove', handleWindowPointerMove, { passive: false });
    window.addEventListener('pointerup', handleWindowPointerUp);
    window.addEventListener('pointercancel', handleWindowPointerUp);
  };

  // Click on paper: deselect if clicking blank area and not dragging
  const handlePaperClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (justFinishedDraggingRef.current || isDragging) {
      e.stopPropagation();
      return;
    }
    // Deselect stamp when clicking blank paper
    if (selectedStampId) {
      setSelectedStampId(null);
    }
  };

  // Directional D-pad step move (moves whole paging seal group vertically when a slice is selected)
  const handleStepMove = (dx: number, dy: number) => {
    if (!selectedStampId) return;
    const prev = stampsRef.current;
    const target = prev.find((s) => s.id === selectedStampId);
    const pages = getDocumentPageFrames();
    let nextStamps: PlacedStamp[];
    if (target?.pagingGroupId) {
      const metrics = getPagingSliceMetrics(target, pages);
      const avgPageH = pages[0]?.height || 1123;
      const deltaRatio = dy / Math.max(100, avgPageH - metrics.fullHeight);
      nextStamps = realignPagingSealGroup(prev, target.pagingGroupId, pages, {
        yRatio: metrics.yRatio + deltaRatio,
      });
    } else {
      nextStamps = prev.map((s) => {
        if (s.id !== selectedStampId) return s;
        const moved = {
          ...s,
          x: Math.round(s.x + dx),
          y: Math.round(s.y + dy),
        };
        return {
          ...moved,
          pageNumber: resolvePageNumberForStamp(moved, pages),
        };
      });
    }
    stampsRef.current = nextStamps;
    setStamps(nextStamps);
    onUpdateDocumentStamps(currentDoc.id, nextStamps, currentDoc.status, currentDoc.auditHash || '');
  };

  // Quick preset positioning (page-aware for center/bottomRight, and smart scroll when jumping to global Party A/B zones)
  const handleQuickPreset = (preset: 'partyB' | 'partyA' | 'center' | 'crossPage' | 'bottomRight') => {
    if (!selectedStampId) return;
    const prev = stampsRef.current;
    const pages = getDocumentPageFrames();

    if (preset === 'crossPage') {
      const active = prev.find((s) => s.id === selectedStampId);
      const sealObj = active ? availableSeals.find((sl) => sl.id === active.sealId) || defaultPagingSeal : defaultPagingSeal;
      if (sealObj) {
        const res = generatePagingSealSlices({
          seal: sealObj,
          pages,
          edge: pagingEdge,
          yRatio: pagingYRatio,
          widthOverride: active && !active.pagingGroupId ? active.width : undefined,
          heightOverride: active && !active.pagingGroupId ? active.height : undefined,
          placedByUserId: currentUser.id,
          placedByUserName: currentUser.name,
          verificationCodeFactory: (idx) =>
            generateVerificationCode(currentDoc.id, sealObj.id, Date.now() + idx * 17),
        });
        if (res.ok) {
          const withoutSingle = prev.filter(
            (s) =>
              s.id !== selectedStampId &&
              !(s.pagingGroupId && s.sealId === sealObj.id && s.pagingEdge === pagingEdge)
          );
          const nextStamps = [...withoutSingle, ...res.slices];
          stampsRef.current = nextStamps;
          setStamps(nextStamps);
          setSelectedStampId(res.slices[0].id);
          onUpdateDocumentStamps(currentDoc.id, nextStamps, currentDoc.status, currentDoc.auditHash || '');
          showToast(`✓ 已转为全自动跨 ${res.totalPages} 页骑缝章`);
          return;
        }
      }
    }

    const paper = docPaperRef.current;
    const paperRect = paper?.getBoundingClientRect();
    const scale = zoomLevel / 100 || 1;
    let movedTargetPageNumber: number | null = null;

    const nextStamps = prev.map((s) => {
      if (s.id !== selectedStampId) return s;
      const stampPageIdx = Math.max(
        0,
        Math.min(pages.length - 1, (resolvePageNumberForStamp(s, pages) || 1) - 1)
      );
      const stampPage = pages[stampPageIdx] || { pageIndex: 0, left: 0, top: 0, width: 794, height: 1123 };
      let nx = s.x;
      let ny = s.y;

      if (isPdfViewerActive && pdfPageBoxes.length > 0) {
        if (preset === 'partyB') {
          const anchor =
            findBestPdfAnchor(pdfTextAnchors, 'partyB', stampPage.pageIndex) ||
            findBestPdfAnchor(pdfTextAnchors, 'partyB');
          if (anchor) {
            nx = Math.max(20, Math.round(anchor.x + 12));
            ny = Math.max(20, Math.round(anchor.y - 18));
          } else {
            nx = Math.round(stampPage.left + stampPage.width * 0.58);
            ny = Math.round(stampPage.top + stampPage.height * 0.72);
          }
        } else if (preset === 'partyA') {
          const anchor =
            findBestPdfAnchor(pdfTextAnchors, 'partyA', stampPage.pageIndex) ||
            findBestPdfAnchor(pdfTextAnchors, 'partyA');
          if (anchor) {
            nx = Math.max(20, Math.round(anchor.x + 12));
            ny = Math.max(20, Math.round(anchor.y - 18));
          } else {
            nx = Math.round(stampPage.left + stampPage.width * 0.16);
            ny = Math.round(stampPage.top + stampPage.height * 0.72);
          }
        } else if (preset === 'center') {
          nx = Math.round(stampPage.left + (stampPage.width - s.width) / 2);
          ny = Math.round(stampPage.top + (stampPage.height - s.height) / 2);
        } else if (preset === 'crossPage') {
          nx = Math.round(stampPage.left + stampPage.width - s.width * 0.55);
          ny = Math.round(stampPage.top + stampPage.height * 0.48);
        } else if (preset === 'bottomRight') {
          nx = Math.round(stampPage.left + stampPage.width - s.width - 40);
          ny = Math.round(stampPage.top + stampPage.height - s.height - 40);
        }
      } else {
        const elements = paper
          ? (Array.from(paper.querySelectorAll('td, p, span')) as HTMLElement[]).filter(
              (el) => !el.querySelector('table, section') && (el.textContent || '').trim().length <= 120
            )
          : [];

        if (preset === 'partyB') {
          const bTarget = elements.find((el) => {
            const text = el.textContent || '';
            return (
              (text.includes('乙方（盖章') ||
                text.includes('乙方盖章') ||
                text.includes('公章：') ||
                text.includes('公章:')) &&
              !text.includes('甲方')
            );
          });

          if (paper && paperRect && bTarget) {
            const dropRect = bTarget.getBoundingClientRect();
            nx = Math.max(20, Math.round((dropRect.left - paperRect.left) / scale + 20));
            ny = Math.max(20, Math.round((dropRect.top - paperRect.top) / scale + 12));
          } else {
            const dropzoneB = paper?.querySelector('#sign-dropzone, #sign-dropzone-party-b, [data-sign-zone="party-b"]') as HTMLElement | null;
            if (paper && paperRect && dropzoneB) {
              const dropRect = dropzoneB.getBoundingClientRect();
              nx = Math.round((dropRect.left - paperRect.left) / scale + ((dropRect.width / scale) - s.width) / 2);
              ny = Math.round((dropRect.top - paperRect.top) / scale + ((dropRect.height / scale) - s.height) / 2 + 10);
            } else {
              nx = Math.round(stampPage.left + stampPage.width * 0.58);
              ny = Math.round(stampPage.top + stampPage.height * 0.74);
            }
          }
        } else if (preset === 'partyA') {
          const aTarget = elements.find((el) => {
            const text = el.textContent || '';
            return (text.includes('甲方（盖章') || text.includes('甲方盖章')) && !text.includes('乙方');
          });

          if (paper && paperRect && aTarget) {
            const dropRect = aTarget.getBoundingClientRect();
            nx = Math.max(20, Math.round((dropRect.left - paperRect.left) / scale + 20));
            ny = Math.max(20, Math.round((dropRect.top - paperRect.top) / scale + 12));
          } else {
            const dropzoneA = paper?.querySelector('#sign-dropzone-party-a, [data-sign-zone="party-a"]') as HTMLElement | null;
            if (paper && paperRect && dropzoneA) {
              const dropRect = dropzoneA.getBoundingClientRect();
              nx = Math.round((dropRect.left - paperRect.left) / scale + ((dropRect.width / scale) - s.width) / 2);
              ny = Math.round((dropRect.top - paperRect.top) / scale + ((dropRect.height / scale) - s.height) / 2 + 10);
            } else {
              nx = Math.round(stampPage.left + stampPage.width * 0.16);
              ny = Math.round(stampPage.top + stampPage.height * 0.74);
            }
          }
        } else if (preset === 'center') {
          nx = Math.round(stampPage.left + (stampPage.width - s.width) / 2);
          ny = Math.round(stampPage.top + (stampPage.height - s.height) / 2);
        } else if (preset === 'crossPage') {
          nx = Math.round(stampPage.left + stampPage.width - s.width * 0.55);
          ny = Math.round(stampPage.top + stampPage.height * 0.48);
        } else if (preset === 'bottomRight') {
          nx = Math.round(stampPage.left + stampPage.width - s.width - 40);
          ny = Math.round(stampPage.top + stampPage.height - s.height - 40);
        }
      }

      const nextPageNum = resolvePageNumberForStamp({ x: nx, y: ny, width: s.width, height: s.height }, pages);
      if (nextPageNum !== s.pageNumber) {
        movedTargetPageNumber = nextPageNum;
      }
      return { ...s, x: nx, y: ny, pageNumber: nextPageNum };
    });

    stampsRef.current = nextStamps;
    setStamps(nextStamps);
    onUpdateDocumentStamps(currentDoc.id, nextStamps, currentDoc.status, currentDoc.auditHash || '');
    if (movedTargetPageNumber !== null) {
      scrollToPage(movedTargetPageNumber);
    }
  };

  // Transform controls for selected stamp
  const selectedStamp = stamps.find((s) => s.id === selectedStampId);

  const updateSelectedStamp = (updates: Partial<PlacedStamp>) => {
    if (!selectedStampId) return;
    const next = stampsRef.current.map((s) => (s.id === selectedStampId ? { ...s, ...updates } : s));
    stampsRef.current = next;
    setStamps(next);
    onUpdateDocumentStamps(currentDoc.id, next, currentDoc.status, currentDoc.auditHash || '');
  };

  const handleUpdatePagingGroup = (updates: {
    edge?: PagingSealEdge;
    yRatio?: number;
    fullWidth?: number;
    fullHeight?: number;
    opacity?: number;
  }) => {
    if (!selectedStamp?.pagingGroupId) return;
    const pages = getDocumentPageFrames();
    const nextStamps = realignPagingSealGroup(stampsRef.current, selectedStamp.pagingGroupId, pages, updates);
    stampsRef.current = nextStamps;
    setStamps(nextStamps);
    onUpdateDocumentStamps(currentDoc.id, nextStamps, currentDoc.status, currentDoc.auditHash || '');
  };

  const handleDeleteStamp = (stampId: string) => {
    const current = stampsRef.current;
    const target = current.find((s) => s.id === stampId);
    if (target?.pagingGroupId) {
      const total = target.pagingSliceTotal || 1;
      const nextStamps = removePagingSealGroup(current, target.pagingGroupId);
      stampsRef.current = nextStamps;
      setStamps(nextStamps);
      onUpdateDocumentStamps(currentDoc.id, nextStamps, currentDoc.status, currentDoc.auditHash || '');
      if (selectedStampId && current.some((s) => s.id === selectedStampId && s.pagingGroupId === target.pagingGroupId)) {
        setSelectedStampId(null);
      }
      showToast(`已移除整组跨页骑缝章（共 ${total} 页切片）`);
      return;
    }

    const nextStamps = current.filter((s) => s.id !== stampId);
    stampsRef.current = nextStamps;
    setStamps(nextStamps);
    onUpdateDocumentStamps(currentDoc.id, nextStamps, currentDoc.status, currentDoc.auditHash || '');
    if (selectedStampId === stampId) {
      setSelectedStampId(null);
    }
    showToast('已移除该印章');
  };

  // Save & Lock Document
  const handleFinalizeSigning = () => {
    if (stamps.length === 0) {
      showToast('⚠️ 文档上尚未加盖任何印章或签名，请先落印');
      return;
    }

    const fingerprint = computeDocumentFingerprint(currentDoc.id, stamps, currentUser.id);
    onUpdateDocumentStamps(currentDoc.id, stamps, 'signed', fingerprint);

    onAddAuditRecord({
      docId: currentDoc.id,
      docTitle: currentDoc.title,
      action: 'stamp_document',
      operatorId: currentUser.id,
      operatorName: currentUser.name,
      details: `完成了合同加盖与数字签署，加盖了 ${stamps.length} 枚印章/签名`,
      ipAddress: '124.64.18.23',
      deviceInfo: navigator.userAgent.includes('Mobile') ? '移动端 / Touch Browser' : '桌面端 / Web Browser',
      hash: fingerprint,
    });

    showToast('🎉 合同签署完成并已生成防篡改数字存证指纹！');
    setIsCertificateModalOpen(true);
  };

  // Export stamped document to genuine PDF or PNG
  const handleExportDocument = async (format: 'pdf' | 'png' = 'pdf') => {
    if (isPdfConverting) {
      showToast('⏳ 正在加载高精度文档排版，请稍候片刻再导出');
      return;
    }
    const paper = docPaperRef.current;
    if (format === 'png' && !paper) {
      showToast('⚠️ 未能找到合同页面内容');
      return;
    }

    const previousSelected = selectedStampId;
    // Deselect stamp so there is no red bounding box in the exported document
    setSelectedStampId(null);
    setIsExporting(true);
    showToast(format === 'pdf' ? '⏳ 正在合成并生成带防伪印章的完整 PDF 合同原件...' : '⏳ 正在按页生成已盖章高清图...');

    try {
      // Small pause to allow React re-render without selection ring
      await new Promise((r) => setTimeout(r, 60));
      let effectiveBoxes = pdfPageBoxes;
      if (format === 'pdf' && paper && effectiveBoxes.length === 0) {
        const sheetEls = Array.from(paper.querySelectorAll('.pdf-page-sheet')) as HTMLElement[];
        effectiveBoxes = sheetEls.map((el, idx) => ({
          pageIndex: Number(el.getAttribute('data-page-index') ?? idx),
          left: el.offsetLeft,
          top: el.offsetTop,
          width: el.offsetWidth || 794,
          height: el.offsetHeight || 1123,
          pdfWidthPt: Number(el.getAttribute('data-pdf-width-pt')) || 595.28,
          pdfHeightPt: Number(el.getAttribute('data-pdf-height-pt')) || 841.89,
        }));
      }
      const vectorContext =
        format === 'pdf' && activePdfBytes && activePdfBytes.length > 0
          ? { pdfBytes: activePdfBytes, pageBoxes: effectiveBoxes }
          : null;
      const resolvedStampsForExport = stamps.map((s) => ({
        ...s,
        imageUrl: resolveStampImageUrl(s),
      }));
      const { exportStampedDocument } = await import('../utils/documentExporter.ts');
      const res = await exportStampedDocument(currentDoc, resolvedStampsForExport, paper, format, vectorContext);
      if (res.success) {
        onAddAuditRecord({
          docId: currentDoc.id,
          docTitle: currentDoc.title,
          action: 'export_document',
          operatorId: currentUser.id,
          operatorName: currentUser.name,
          details: `导出了已加盖印章的合同留底文件【${res.filename}】`,
          ipAddress: '124.64.18.23',
          deviceInfo: 'Web Browser',
          hash: currentDoc.auditHash || '9f8b2c4e1a0d7f6e',
        });

        showToast(`🎉 成功下载合同文件: ${res.filename}`);
      }
    } catch (err: any) {
      console.error(err);
      showToast(`导出失败: ${err?.message || '请重试'}`);
    } finally {
      setIsExporting(false);
      setSelectedStampId(previousSelected);
    }
  };

  // Export genuine Word (.docx) document
  const handleExportWord = async () => {
    let rawBase64 = currentDoc.rawFileBase64;
    if (!rawBase64 && (currentDoc.id === 'doc-benyun' || currentDoc.id === 'doc-1794308633541' || currentDoc.id === 'doc-001')) {
      const { buildBenyunComputeAgreementDocx, buildStandardCloudContractDocx } = await import('../utils/sampleDocxBuilder.ts');
      rawBase64 =
        currentDoc.id === 'doc-001'
          ? await buildStandardCloudContractDocx()
          : await buildBenyunComputeAgreementDocx();
    } else if (!rawBase64 && onHydrateDocumentBinary) {
      rawBase64 = (await onHydrateDocumentBinary(currentDoc.id)) || undefined;
    }
    if (!rawBase64) {
      showToast('⚠️ 当前文档暂无原始 Word (.docx) 文件流，请下载 PDF');
      return;
    }
    setIsExportingWord(true);
    showToast('⏳ 正在打包导出高保真 Word (.docx) 合同文件...');
    try {
      const { exportStampedWordDocx } = await import('../utils/documentExporter.ts');
      const res = await exportStampedWordDocx({ ...currentDoc, rawFileBase64: rawBase64 });
      if (res.success) {
        onAddAuditRecord({
          docId: currentDoc.id,
          docTitle: currentDoc.title,
          action: 'export_document',
          operatorId: currentUser.id,
          operatorName: currentUser.name,
          details: `导出了原始 Word 规范格式合同【${res.filename}】`,
          ipAddress: '124.64.18.23',
          deviceInfo: 'Web Browser',
          hash: currentDoc.auditHash || '9f8b2c4e1a0d7f6e',
        });
        showToast(`🎉 成功下载 Word 文件: ${res.filename}`);
      }
    } catch (err: any) {
      console.error(err);
      showToast(`导出 Word 失败: ${err?.message || '请重试'}`);
    } finally {
      setIsExportingWord(false);
    }
  };

  const getFormatBadge = (fileType?: DocumentItem['fileType']) => {
    const ft = inferDocumentFileType(fileType, currentDoc?.fileName || currentDoc?.title);
    switch (ft) {
      case 'docx':
        return <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-blue-100 text-blue-700 border border-blue-200 shrink-0 whitespace-nowrap">Word (.docx)</span>;
      case 'xlsx':
        return <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-100 text-emerald-700 border border-emerald-200 shrink-0 whitespace-nowrap">Excel (.xlsx)</span>;
      case 'pdf':
        return <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-red-100 text-red-700 border border-red-200 shrink-0 whitespace-nowrap">PDF (.pdf)</span>;
      default:
        return <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-gray-100 text-gray-700 border border-gray-200 shrink-0 whitespace-nowrap">标准合同模板</span>;
    }
  };

  if (!currentDoc) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] bg-white rounded-2xl border border-gray-200 p-8 text-center shadow-xs">
        <div className="w-12 h-12 rounded-2xl bg-red-50 text-red-600 flex items-center justify-center mb-3">
          <FileText className="w-6 h-6" />
        </div>
        <h2 className="text-base font-bold text-gray-900">暂无可盖章的合同文档</h2>
        <p className="text-xs text-gray-500 mt-1 max-w-md">
          当前文档列表为空或文档正在从云端同步，请前往「合同文档」中心上传或新建合同文件。
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-[calc(100vh-4.5rem)] relative overflow-hidden bg-gray-100">
      {/* Toast Notification (placed cleanly above mobile floating bar / at bottom on desktop) */}
      {notification && (
        <div
          className={`fixed ${
            isMobileMode ? 'bottom-36' : 'bottom-6'
          } left-1/2 transform -translate-x-1/2 z-50 bg-gray-900/92 text-white text-xs px-4 py-2.5 rounded-xl shadow-lg backdrop-blur-md animate-in fade-in slide-in-from-bottom-4 duration-200 flex items-center gap-2 max-w-[90vw] text-center pointer-events-none`}
        >
          <span>{notification}</span>
        </div>
      )}

      {/* Top Workspace Header Bar */}
      <div
        className={`bg-white border-b border-gray-200 px-3 sm:px-4 py-2.5 flex justify-between gap-2.5 shrink-0 z-20 shadow-xs ${
          isMobileMode ? 'flex-col items-stretch' : 'items-center'
        }`}
      >
        {/* Left: Document Title, Selector, and Format Badge */}
        <div className="flex items-center gap-2.5 min-w-0 flex-1 overflow-hidden">
          <div className="w-8 h-8 rounded-lg bg-red-50 text-red-600 flex items-center justify-center shrink-0">
            <FileText className="w-4 h-4" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 min-w-0 flex-wrap sm:flex-nowrap">
              <select
                value={currentDoc.id}
                onChange={(e) => onSelectDoc(e.target.value)}
                className="font-bold text-xs sm:text-sm text-gray-900 bg-transparent hover:bg-gray-50 border-0 focus:ring-1 focus:ring-red-500 rounded px-1 py-0.5 min-w-0 flex-1 sm:flex-initial max-w-full sm:max-w-[230px] xl:max-w-[300px] truncate cursor-pointer"
              >
                {safeDocuments.map((d) => {
                  const ft = inferDocumentFileType(d.fileType, d.fileName || d.title || '').toUpperCase();
                  return (
                    <option key={d.id} value={d.id}>
                      {d.title || '未命名文档'} ({ft})
                    </option>
                  );
                })}
              </select>
              {getFormatBadge(currentDoc?.fileType)}
              <span
                className={`text-[10px] px-2 py-0.5 rounded-full font-bold shrink-0 whitespace-nowrap ${
                  currentDoc.status === 'signed'
                    ? 'bg-green-100 text-green-700'
                    : 'bg-amber-100 text-amber-700'
                }`}
              >
                {currentDoc.status === 'signed' ? '已完成盖章存证' : '待加盖印章'}
              </span>
              {activeConversionEngine && !isMobileMode && (
                <span
                  className={`hidden xl:inline-flex items-center text-[10px] px-2 py-0.5 rounded-full font-semibold shrink-0 whitespace-nowrap border ${
                    activeConversionEngine === 'native-pdf' ||
                    getEngineDisplayMeta(activeConversionEngine).isNativeWordOrWps
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : 'bg-slate-50 text-slate-600 border-slate-200'
                  }`}
                >
                  {activeConversionEngine === 'native-pdf'
                    ? 'PDF 原件 · 1:1 锁定版式'
                    : getEngineDisplayMeta(activeConversionEngine).label}
                </span>
              )}
            </div>
            <p className="text-[11px] text-gray-400 font-mono hidden sm:block truncate">
              编号：{currentDoc.docNumber} · 经办人：{currentUser.name} ({currentUser.department}) · 支持鼠标/触控拖曳印章
            </p>
          </div>
        </div>

        {/* Right Action Buttons */}
        <div
          className={`flex items-center gap-1.5 sm:gap-2 ${
            isMobileMode ? 'flex-wrap justify-between w-full pt-1 border-t border-gray-100' : 'shrink-0'
          }`}
        >
          {/* Mobile Prominent Primary Stamping Trigger Button (always first & visible on mobile) */}
          {isMobileMode && (
            <button
              type="button"
              data-testid="mobile-stamp-trigger"
              onClick={() => setShowMobileSealDrawer(!showMobileSealDrawer)}
              className="flex items-center gap-1 px-3 py-1.5 bg-red-600 hover:bg-red-700 text-white text-xs font-bold rounded-lg shadow-xs active:scale-95 transition-all shrink-0"
            >
              <Stamp className="w-3.5 h-3.5" />
              <span>选章/盖章</span>
            </button>
          )}

          {/* Current Page Indicator & Quick Navigation */}
          <div
            data-testid="workspace-page-indicator"
            className="flex items-center gap-0.5 bg-gray-100 p-1 rounded-lg text-xs shrink-0"
            title="当前所在文档页（落印将自动加盖在此页）"
          >
            <button
              type="button"
              onClick={() => scrollToPage(currentPageNumber - 1)}
              disabled={currentPageNumber <= 1}
              className="p-1 text-gray-600 hover:text-gray-900 disabled:opacity-35 disabled:cursor-not-allowed"
              title="上一页"
              aria-label="上一页"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <span className="font-mono text-[11px] px-1 text-gray-700 whitespace-nowrap">
              {currentPageNumber}/{detectedPageCount}页
            </span>
            <button
              type="button"
              onClick={() => scrollToPage(currentPageNumber + 1)}
              disabled={currentPageNumber >= detectedPageCount}
              className="p-1 text-gray-600 hover:text-gray-900 disabled:opacity-35 disabled:cursor-not-allowed"
              title="下一页"
              aria-label="下一页"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Zoom controls for canvas */}
          <div className={`${isMobileMode ? 'flex' : 'hidden lg:flex'} items-center gap-0.5 sm:gap-1 bg-gray-100 p-1 rounded-lg text-xs shrink-0`}>
            <button
              type="button"
              onClick={() => setZoomLevel((z) => Math.max(40, z - 10))}
              className="p-1 text-gray-600 hover:text-gray-900"
              title="缩小"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <span className="font-mono text-[11px] px-1 text-gray-700">{zoomLevel}%</span>
            <button
              type="button"
              onClick={() => setZoomLevel((z) => Math.min(140, z + 10))}
              className="p-1 text-gray-600 hover:text-gray-900"
              title="放大"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Toggle Right Panel when stamp is selected */}
          {selectedStamp && (
            <button
              type="button"
              onClick={() => setIsRightSidebarOpen(!isRightSidebarOpen)}
              className={`flex items-center gap-1 px-2.5 py-1.5 border text-xs font-semibold rounded-lg transition-colors shrink-0 ${
                isRightSidebarOpen
                  ? 'bg-red-50 border-red-200 text-red-700 hover:bg-red-100'
                  : 'bg-white hover:bg-gray-100 border-gray-300 text-gray-700 shadow-xs'
              }`}
              title={isRightSidebarOpen ? "隐藏印章微调面板" : "展开印章微调面板"}
            >
              {isRightSidebarOpen ? (
                <PanelRightClose className="w-3.5 h-3.5 text-red-600" />
              ) : (
                <PanelRightOpen className="w-3.5 h-3.5 text-gray-600" />
              )}
              <span className={isMobileMode ? 'inline' : 'hidden sm:inline'}>
                {isRightSidebarOpen ? '收起微调' : '微调'}
              </span>
            </button>
          )}

          {/* Certificate button */}
          <button
            type="button"
            onClick={() => setIsCertificateModalOpen(true)}
            className="flex items-center gap-1 px-2.5 sm:px-3 py-1.5 bg-gray-50 hover:bg-gray-100 border border-gray-200 text-gray-700 text-xs font-semibold rounded-lg transition-colors shrink-0"
          >
            <ShieldCheck className="w-3.5 h-3.5 text-red-600" />
            <span>{isMobileMode ? '验签' : '防伪存证报告'}</span>
          </button>

          {/* Download Word (.docx) Button when original binary is Word or built-in sample Word */}
          {(currentDoc.rawFileBase64 ||
            currentDoc.id === 'doc-benyun' ||
            currentDoc.id === 'doc-1794308633541' ||
            currentDoc.id === 'doc-001') &&
            inferDocumentFileType(currentDoc.fileType, currentDoc.fileName || currentDoc.title) === 'docx' && (
            <button
              type="button"
              onClick={handleExportWord}
              disabled={isExportingWord}
              className="flex items-center gap-1 px-2.5 sm:px-3 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 text-xs font-bold rounded-lg transition-colors shadow-xs disabled:opacity-50 shrink-0"
              title="下载原始规范排版的 Word (.docx) 文件"
            >
              <FileCode className="w-3.5 h-3.5 text-blue-600" />
              <span>{isExportingWord ? '打包中...' : isMobileMode ? 'Word' : '下载 Word (.docx)'}</span>
            </button>
          )}

          {/* Prominent Export / Download Document Button */}
          <div className="relative inline-flex rounded-lg shadow-sm shrink-0">
            <button
              type="button"
              onClick={() => handleExportDocument('pdf')}
              disabled={isExporting}
              className="flex items-center gap-1 px-2.5 sm:px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-l-lg transition-colors shadow-xs disabled:opacity-50"
              title="下载包含印章的完整多页 A4 PDF 合同文档"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{isExporting ? '生成中...' : isMobileMode ? '导出PDF' : '下载盖章合同 (PDF)'}</span>
            </button>
            <button
              type="button"
              onClick={() => handleExportDocument('png')}
              disabled={isExporting}
              className="px-2 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold rounded-r-lg border-l border-emerald-500 transition-colors disabled:opacity-50"
              title="下载高清盖章合同图片 (PNG)"
            >
              PNG
            </button>
          </div>

          {/* Finalize Button */}
          {currentDoc.status !== 'signed' && (
            <button
              type="button"
              onClick={handleFinalizeSigning}
              className="flex items-center gap-1 px-3 py-1.5 bg-red-600 hover:bg-red-700 text-white text-xs font-bold rounded-lg shadow-sm transition-colors shrink-0"
            >
              <CheckCircle className="w-3.5 h-3.5" />
              <span>{isMobileMode ? '确认签署' : '确认落印并签署'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Signed Contract Prompt Banner */}
      {currentDoc.status === 'signed' && (
        <div className="bg-emerald-50 border-b border-emerald-200 px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-xs z-10 animate-in fade-in duration-200 shrink-0">
          <div className="flex items-center gap-2 text-emerald-900">
            <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
            <span className="font-semibold">
              当前合同已加盖印章并完成存证，数字防伪指纹已锁定！
            </span>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {currentDoc.rawFileBase64 &&
              inferDocumentFileType(currentDoc.fileType, currentDoc.fileName || currentDoc.title) === 'docx' && (
              <button
                onClick={handleExportWord}
                disabled={isExportingWord}
                className="flex items-center gap-1 px-3 py-1 bg-white hover:bg-blue-50 text-blue-700 border border-blue-300 font-bold rounded-lg shadow-xs transition-colors"
              >
                <FileCode className="w-3.5 h-3.5 text-blue-600" />
                <span>下载 Word (.docx)</span>
              </button>
            )}
            <button
              onClick={() => handleExportDocument('pdf')}
              disabled={isExporting}
              className="flex items-center gap-1 px-3 py-1 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-lg shadow-xs transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              <span>立即下载已盖章 PDF</span>
            </button>
            <button
              onClick={() => {
                onUpdateDocumentStamps(currentDoc.id, stamps, 'pending', currentDoc.auditHash || '');
                showToast('已进入编辑模式，可继续拖动微调印章或增删印章');
              }}
              className="flex items-center gap-1 px-2.5 py-1 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-300 font-semibold rounded-lg"
              title="解除锁定重新调整印章位置"
            >
              <RotateCw className="w-3.5 h-3.5 text-amber-700" />
              <span>重新微调印章</span>
            </button>
            <button
              onClick={() => setIsCertificateModalOpen(true)}
              className="flex items-center gap-1 px-2.5 py-1 bg-white hover:bg-emerald-100 text-emerald-700 border border-emerald-300 font-semibold rounded-lg"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
              <span>查看存证证书</span>
            </button>
          </div>
        </div>
      )}

      {/* Main Workspace Body */}
      <div className="flex-1 flex overflow-hidden relative">
        {/* Mobile Seal Drawer Scrim */}
        {isMobileMode && showMobileSealDrawer && (
          <div
            onClick={() => setShowMobileSealDrawer(false)}
            className={`${isMobilePreview ? 'absolute' : 'fixed'} inset-0 bg-black/40 z-40 backdrop-blur-[1px]`}
          />
        )}

        {/* Left Drawer / Sidebar: Authorized Seals for this user */}
        <aside
          className={`${
            showMobileSealDrawer
              ? `${isMobilePreview ? 'absolute' : 'fixed'} inset-y-0 left-0 w-72 max-w-[85vw] shadow-2xl z-50 flex`
              : isMobileMode
              ? 'hidden'
              : isLeftSidebarOpen
              ? 'w-64 lg:w-72 flex'
              : 'w-0 border-none hidden'
          } bg-white border-r border-gray-200 flex-col shrink-0 transition-all duration-200 overflow-hidden`}
        >
          <div className="p-3.5 border-b border-gray-100 flex items-center justify-between bg-gray-50/50 shrink-0">
            <div>
              <h3 className="font-bold text-xs text-gray-900 uppercase tracking-wider flex items-center gap-1.5">
                <Stamp className="w-4 h-4 text-red-600" />
                <span>我的授权印章库</span>
              </h3>
              <p className="text-[10px] text-gray-500 mt-0.5">
                {currentUser.name} · {availableSeals.length} 枚可用
              </p>
            </div>
            <div className="flex items-center gap-1">
              {!isMobileMode && (
                <button
                  type="button"
                  onClick={() => setIsLeftSidebarOpen(false)}
                  className="flex items-center text-gray-400 hover:text-gray-600 p-1 rounded hover:bg-gray-100"
                  title="收起印章库以放大文档视窗"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
              )}
              {showMobileSealDrawer && (
                <button
                  type="button"
                  onClick={() => setShowMobileSealDrawer(false)}
                  className="flex items-center gap-1 text-xs font-semibold text-gray-600 hover:text-red-600 px-2 py-1 rounded-lg bg-gray-100"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>关闭</span>
                </button>
              )}
            </div>
          </div>

          {/* Authorized Seals List */}
          <div className="flex-1 overflow-y-auto p-3 space-y-3">
            {/* 1. 企业印章 */}
            <div data-testid="enterprise-seals-section">
              <div className="flex items-center justify-between text-xs text-gray-500 px-1 mb-2">
                <span className="font-bold">企业印章 (点击落印并移动)：</span>
                <span className="text-[10px]">共 {availableSeals.length} 枚</span>
              </div>

              {availableSeals.length === 0 ? (
                <div className="p-6 text-center border rounded-xl bg-gray-50 text-gray-400 text-xs">
                  <Lock className="w-8 h-8 text-gray-300 mx-auto mb-2" />
                  <p className="font-semibold text-gray-600">暂无分配印章权限</p>
                  <p className="text-[11px] text-gray-400 mt-1">请联系管理员分配印章权限，或退出后使用已授权账号登录</p>
                  <button
                    onClick={onSwitchToSealsTab}
                    className="mt-3 text-red-600 font-bold hover:underline"
                  >
                    前往印章管理查看 &rarr;
                  </button>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {availableSeals.map((seal) => (
                    <div
                      key={seal.id}
                      className="rounded-xl border border-gray-200 hover:border-red-400 hover:shadow-md bg-white transition-all overflow-hidden"
                    >
                      <button
                        type="button"
                        onClick={() => handlePlaceSeal(seal)}
                        className="w-full text-left p-2.5 group relative flex items-center gap-3"
                      >
                        <div className="w-12 h-12 rounded-lg bg-gray-50 border border-gray-100 flex items-center justify-center p-1 overflow-hidden shrink-0 group-hover:scale-105 transition-transform">
                          {seal.imageUrl ? (
                            <img
                              src={seal.imageUrl}
                              alt={seal.name}
                              className="max-h-full max-w-full object-contain"
                              style={seal.isTransparent ? undefined : { mixBlendMode: 'multiply' }}
                            />
                          ) : null}
                        </div>
                        <div className="truncate flex-1">
                          <p className="text-xs font-bold text-gray-900 group-hover:text-red-600 truncate">
                            {seal.name}
                          </p>
                          <p className="text-[10px] text-gray-400 font-mono mt-0.5 truncate">
                            备案码: {seal.securityCode}
                          </p>
                          <div className="flex items-center gap-1 mt-0.5 text-[10px] text-green-700">
                            <CheckCircle className="w-3 h-3 text-green-600" />
                            <span>点击加盖正文印章</span>
                          </div>
                        </div>
                      </button>
                      <div className="px-2.5 pb-2 pt-0 flex justify-end border-t border-gray-50">
                        <button
                          type="button"
                          onClick={() => handleAutoPagingSeal(seal)}
                          className="mt-1.5 text-[10px] font-bold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 px-2 py-0.5 rounded-md transition-colors"
                          title={`使用【${seal.name}】全自动加盖跨页骑缝章`}
                        >
                          用此章盖全自动骑缝章
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* 2. 全自动跨页骑缝章 (Auto Cross-Page Paging Seal Card) */}
            <div
              data-testid="auto-paging-seal-panel"
              className="p-3 rounded-xl border border-amber-300/80 bg-gradient-to-br from-amber-50/90 to-red-50/50 space-y-2.5"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-amber-950 flex items-center gap-1.5">
                  <Stamp className="w-3.5 h-3.5 text-red-600" />
                  <span>全自动跨页骑缝章</span>
                </span>
                <span
                  data-testid="detected-page-count-badge"
                  className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-white text-amber-800 border border-amber-200"
                >
                  {detectedPageCount} 页合同
                </span>
              </div>

              <p className="text-[11px] text-amber-900/80 leading-relaxed">
                自动按页数将印章等分为 {detectedPageCount} 片并精准对齐各页边缘，合并后可无缝拼接为一整枚公章。
              </p>

              {availableSeals.length > 0 && (
                <>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => setPagingEdge('right')}
                      className={`py-1 px-2 rounded-lg text-[11px] font-semibold border transition-colors ${
                        pagingEdge === 'right'
                          ? 'bg-red-600 text-white border-red-600'
                          : 'bg-white text-gray-700 border-gray-200 hover:bg-gray-50'
                      }`}
                    >
                      右侧边缘 (标准)
                    </button>
                    <button
                      type="button"
                      onClick={() => setPagingEdge('left')}
                      className={`py-1 px-2 rounded-lg text-[11px] font-semibold border transition-colors ${
                        pagingEdge === 'left'
                          ? 'bg-red-600 text-white border-red-600'
                          : 'bg-white text-gray-700 border-gray-200 hover:bg-gray-50'
                      }`}
                    >
                      左侧边缘
                    </button>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <label htmlFor="paging-seal-select" className="sr-only">
                      选择骑缝章印章
                    </label>
                    <select
                      id="paging-seal-select"
                      value={defaultPagingSeal?.id || ''}
                      onChange={(e) => setSelectedPagingSealId(e.target.value)}
                      className="flex-1 min-w-0 text-[11px] px-2 py-1.5 rounded-lg border border-amber-200 bg-white text-gray-800 font-medium truncate"
                    >
                      {availableSeals.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <button
                    type="button"
                    data-testid="auto-paging-seal-btn"
                    onClick={() => handleAutoPagingSeal()}
                    className="w-full py-2 bg-red-600 hover:bg-red-700 text-white rounded-lg text-xs font-bold shadow-xs active:scale-[0.99] transition-all flex items-center justify-center gap-1.5"
                  >
                    <Stamp className="w-3.5 h-3.5" />
                    <span>一键加盖全自动骑缝章</span>
                  </button>
                </>
              )}
            </div>

            {/* 3. 手写原笔迹签名 (Hand-drawn Signature Card) */}
            <div
              data-testid="handwritten-signature-panel"
              className="p-3 rounded-xl border border-dashed border-red-200 bg-red-50/30 hover:bg-red-50/60 transition-colors"
            >
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-bold text-red-900 flex items-center gap-1.5">
                  <PenTool className="w-3.5 h-3.5 text-red-600" />
                  手写原笔迹签名
                </span>
                <span className="text-[10px] bg-red-100 text-red-700 px-1.5 py-0.5 rounded font-semibold">
                  触屏/鼠标
                </span>
              </div>
              <p className="text-[11px] text-gray-500 mb-3">
                支持手机触控屏或手写板亲笔签署，自动透明消底
              </p>
              <button
                type="button"
                onClick={() => {
                  setIsSignatureModalOpen(true);
                  setShowMobileSealDrawer(false);
                }}
                className="w-full py-2 bg-white hover:bg-red-50 border border-red-300 text-red-700 rounded-lg text-xs font-bold shadow-xs transition-colors flex items-center justify-center gap-1.5"
              >
                <PenTool className="w-3.5 h-3.5" />
                <span>立即手写签名</span>
              </button>
            </div>
          </div>

          {/* Quick Helper Notice */}
          <div className="p-3 bg-amber-50/70 border-t border-amber-100 text-[11px] text-amber-900 flex items-start gap-2">
            <Move className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <p className="leading-tight font-bold">
                移动印章提示：
              </p>
              <p className="leading-tight text-amber-800 text-[10px]">
                手指按住印章或顶部拖曳把手即可自由移动位置；亦可使用微调面板或方向键【↑ ↓ ← →】微调。
              </p>
            </div>
          </div>
        </aside>

        {/* Center: Interactive Document Canvas Area */}
        <main
          ref={paperContainerRef}
          onScroll={syncCurrentPageFromViewport}
          className={`flex-1 overflow-auto p-3 sm:p-4 md:p-8 flex flex-col items-start relative select-none min-w-0 bg-slate-100/70 ${
            isMobileMode ? 'pb-24' : ''
          }`}
          onClick={handlePaperClick}
        >
          {/* Floating Button to Re-expand Left Seals Drawer (desktop) */}
          {!isLeftSidebarOpen && !isMobileMode && (
            <button
              type="button"
              onClick={() => setIsLeftSidebarOpen(true)}
              className="absolute left-4 top-4 z-20 flex items-center gap-1.5 px-3 py-1.5 bg-white/95 hover:bg-white text-gray-700 hover:text-red-600 shadow-md border border-gray-200 rounded-lg text-xs font-bold transition-all hover:scale-105"
              title="展开我的授权印章库"
            >
              <PanelLeftOpen className="w-4 h-4 text-red-600" />
              <span>印章库</span>
            </button>
          )}

          {/* Outer scaled container ensures landscape Excel / wide PDF / scaled mobile sheets fit cleanly without clipping or ghost void */}
          <div
            className="my-2 mx-auto shrink-0"
            style={
              zoomLevel !== 100
                ? {
                    width: `${Math.round(
                      (isPdfViewerActive && pdfPageBoxes.length > 0
                        ? Math.max(...pdfPageBoxes.map((b) => b.width))
                        : docPaperRef.current?.offsetWidth || 794) *
                        (zoomLevel / 100)
                    )}px`,
                    height:
                      paperUnscaledHeight > 0
                        ? `${Math.round(paperUnscaledHeight * (zoomLevel / 100))}px`
                        : undefined,
                  }
                : undefined
            }
          >
          {/* Virtual A4 / Native Word Paper Document Container */}
          <div
            ref={docPaperRef}
            className={`relative select-none origin-top shrink-0 ${
              isPaginatedDocx
                ? 'bg-transparent'
                : 'w-[794px] min-h-[1123px] bg-white shadow-xl rounded-xs border border-gray-300'
            }`}
            style={{
              width: isPdfViewerActive || isNativeDocxRendered ? 'fit-content' : '794px',
              minWidth: isPdfViewerActive || isNativeDocxRendered ? 'auto' : '794px',
              minHeight: isPaginatedDocx ? 'auto' : '1123px',
              transform: `scale(${zoomLevel / 100})`,
              transformOrigin: zoomLevel < 100 ? 'top left' : 'top center',
            }}
          >
            {/* Option B Conversion Progress Banner */}
            {isPdfConverting && (
              <div className="w-[794px] min-h-[1123px] bg-white shadow-md border border-gray-200 flex flex-col items-center justify-center gap-3 text-gray-600">
                <div className="w-8 h-8 border-2 border-red-600 border-t-transparent rounded-full animate-spin" />
                <p className="text-sm font-medium">
                  正在使用高精度排版引擎渲染{' '}
                  {inferDocumentFileType(currentDoc?.fileType, currentDoc?.fileName || currentDoc?.title) === 'xlsx'
                    ? 'Excel 表格'
                    : 'Word 文档'}
                  原件...
                </p>
              </div>
            )}

            {/* Option B: Authentic LibreOffice / Native PDF HiDPI Page Renderer */}
            {isPdfViewerActive && activePdfBytes && (
              <PdfPagesViewer
                docId={currentDoc.id}
                pdfBytes={activePdfBytes}
                onPageBoxesInitialized={(boxes) => {
                  setPdfPageBoxes((prev) => (prev.length === boxes.length ? prev : boxes));
                }}
                onPagesRendered={(boxes, anchors) => {
                  setPdfPageBoxes(boxes);
                  setPdfTextAnchors(anchors);
                  if (boxes.length > 0 && autoFitDocIdRef.current !== currentDoc.id) {
                    autoFitDocIdRef.current = currentDoc.id;
                    const maxPageW = boxes.reduce((m, b) => Math.max(m, b.width), 0);
                    const availW = Math.max(
                      280,
                      (paperContainerRef.current?.clientWidth || (isMobileMode ? 380 : 880)) - (isMobileMode ? 24 : 64)
                    );
                    if (maxPageW > availW) {
                      const fitZoom = Math.max(
                        42,
                        Math.min(100, Math.floor((availW / maxPageW) * 20) * 5)
                      );
                      setZoomLevel(fitZoom);
                    }
                  }
                }}
                onRenderError={(err) => {
                  console.warn('PdfPagesViewer failed, falling back:', err);
                  setActivePdfBytes(null);
                }}
              />
            )}

            {/* Fallback 1:1 docx-preview Container (only active if server converter unavailable) */}
            <div
              ref={docxContainerRef}
              className="word-docx-document-container word-docx-rendered-body p-0 docx-preview-wrapper"
              style={{ display: !isPdfViewerActive && isNativeDocxRendered ? 'block' : 'none' }}
            />

            {/* Fallback HTML Container when neither PDF nor docx-preview is active */}
            {!isPdfViewerActive && !isNativeDocxRendered && !isPdfConverting && (
              <div
                className={`word-docx-document-container word-docx-rendered-body ${
                  isPaginatedDocx ? 'p-0' : 'px-16 py-14'
                } ${
                  currentDoc?.fileType === 'pdf' ? 'pdf-document-mode' : 'docx-document-mode'
                }`}
                dangerouslySetInnerHTML={{ __html: formatWordDocumentHtml(currentDoc.content || '') }}
              />
            )}

            {/* Placed Stamps & Signatures Layer */}
            {stamps.map((stamp) => {
              const isSelected = selectedStampId === stamp.id;
              const isThisStampDragging = isDragging && isSelected;
              const isPagingSlice =
                typeof stamp.pagingSliceStartRatio === 'number' &&
                typeof stamp.pagingSliceEndRatio === 'number' &&
                stamp.pagingSliceEndRatio > stamp.pagingSliceStartRatio;
              const sliceSpan = isPagingSlice
                ? Math.max(0.01, stamp.pagingSliceEndRatio! - stamp.pagingSliceStartRatio!)
                : 1;
              const reconstructedFullW = isPagingSlice
                ? typeof stamp.pagingFullWidth === 'number' && stamp.pagingFullWidth > 0
                  ? stamp.pagingFullWidth
                  : Number((stamp.width / sliceSpan).toFixed(2))
                : stamp.width;
              const reconstructedFullH = isPagingSlice
                ? typeof stamp.pagingFullHeight === 'number' && stamp.pagingFullHeight > 0
                  ? stamp.pagingFullHeight
                  : stamp.height
                : stamp.height;
              const sliceOffsetX = isPagingSlice
                ? -Number((stamp.pagingSliceStartRatio! * reconstructedFullW).toFixed(2))
                : 0;

              return (
                <div
                  key={stamp.id}
                  data-testid={isPagingSlice ? 'paging-seal-slice' : 'placed-stamp'}
                  data-paging-group={stamp.pagingGroupId || undefined}
                  data-paging-page={isPagingSlice ? stamp.pageNumber : undefined}
                  style={{
                    position: 'absolute',
                    left: `${stamp.x}px`,
                    top: `${stamp.y}px`,
                    width: `${stamp.width}px`,
                    height: `${stamp.height}px`,
                    transform: `rotate(${stamp.rotation}deg)`,
                    opacity: stamp.opacity,
                    cursor: isThisStampDragging ? 'grabbing' : isPagingSlice ? 'ns-resize' : 'grab',
                    touchAction: 'none',
                    zIndex: isSelected ? 30 : 10,
                    userSelect: 'none',
                  }}
                  onPointerDown={(e) => handlePointerDown(e, stamp.id)}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (!justFinishedDraggingRef.current) {
                      setSelectedStampId(stamp.id);
                    }
                  }}
                  className={`group select-none transition-shadow ${
                    isSelected
                      ? isThisStampDragging
                        ? 'ring-2 ring-red-600 ring-offset-2 rounded-xs shadow-2xl scale-[1.01]'
                        : 'ring-2 ring-red-500 ring-offset-2 rounded-xs shadow-xl'
                      : 'hover:ring-2 hover:ring-red-400 hover:ring-dashed rounded-xs'
                  }`}
                >
                  {/* Visual Drag Handle Pill for Mouse users */}
                  {isSelected && (
                    <div
                      data-export-ignore="true"
                      className={`drag-handle-pill absolute -top-7 ${
                        isPagingSlice && stamp.pagingEdge === 'right'
                          ? 'right-0'
                          : isPagingSlice && stamp.pagingEdge === 'left'
                          ? 'left-0'
                          : 'left-1/2 -translate-x-1/2'
                      } flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold shadow-md cursor-grab active:cursor-grabbing pointer-events-auto whitespace-nowrap z-50 select-none transition-all ${
                        isThisStampDragging
                          ? 'bg-red-700 text-white scale-105 ring-2 ring-white shadow-lg'
                          : 'bg-red-600 text-white hover:bg-red-700 hover:scale-105'
                      }`}
                      onPointerDown={(e) => handlePointerDown(e, stamp.id)}
                      title={isPagingSlice ? '上下拖动同步调整全部骑缝章' : '按住鼠标拖动印章'}
                    >
                      <GripHorizontal className="w-3.5 h-3.5" />
                      <span>
                        {isPagingSlice
                          ? `骑缝 ${(stamp.pagingSliceIndex ?? 0) + 1}/${stamp.pagingSliceTotal}`
                          : isThisStampDragging
                          ? '拖拽中...'
                          : '鼠标拖拽'}
                      </span>
                    </div>
                  )}

                  {(() => {
                    const resolvedSrc = resolveStampImageUrl(stamp);
                    if (!resolvedSrc) return null;
                    return isPagingSlice ? (
                      <div className="w-full h-full overflow-hidden relative pointer-events-none select-none">
                        <img
                          src={resolvedSrc}
                          alt={`${stamp.sealName} 骑缝章第${stamp.pageNumber}页`}
                          draggable={false}
                          className="max-w-none max-h-none object-contain pointer-events-none select-none absolute top-0"
                          style={{
                            left: `${sliceOffsetX}px`,
                            width: `${reconstructedFullW}px`,
                            height: `${reconstructedFullH}px`,
                            mixBlendMode: 'multiply',
                          }}
                        />
                      </div>
                    ) : (
                      <img
                        src={resolvedSrc}
                        alt={stamp.sealName}
                        draggable={false}
                        className="w-full h-full object-contain pointer-events-none select-none"
                        style={{ mixBlendMode: 'multiply' }}
                      />
                    );
                  })()}

                  {/* Optional Date Stamp under the seal */}
                  {stamp.includeDateStamp && stamp.dateStampText && (
                    <div className="text-center font-sans font-bold text-[10px] text-red-700 tracking-wider pointer-events-none mt-0.5 select-none">
                      {stamp.dateStampText}
                    </div>
                  )}

                  {/* Position Coordinates Tooltip on Selected */}
                  {isSelected && (
                    <div
                      data-export-ignore="true"
                      className={`absolute -bottom-6 ${
                        isPagingSlice && stamp.pagingEdge === 'right'
                          ? 'right-0'
                          : isPagingSlice && stamp.pagingEdge === 'left'
                          ? 'left-0'
                          : 'left-1/2 -translate-x-1/2'
                      } text-white font-mono text-[9px] px-2 py-0.5 rounded-md shadow-md pointer-events-none whitespace-nowrap flex items-center gap-1 z-40 ${
                        isThisStampDragging ? 'bg-red-900 border border-red-500' : 'bg-gray-900/90'
                      }`}
                    >
                      <Move className="w-2.5 h-2.5 text-red-400" />
                      <span>
                        {isPagingSlice
                          ? `第${stamp.pageNumber}/${stamp.pagingSliceTotal}页 · Y:${stamp.y}px`
                          : `X: ${stamp.x}px · Y: ${stamp.y}px`}
                      </span>
                    </div>
                  )}

                  {/* Active Stamp Overlay Controls (Quick delete & rotate) */}
                  {isSelected && !isThisStampDragging && (
                    <div
                      data-export-ignore="true"
                      className={`absolute -top-7 ${
                        isPagingSlice && stamp.pagingEdge === 'right' ? 'right-24' : '-right-7'
                      } flex items-center gap-1 bg-white shadow-md border border-gray-200 rounded-lg p-1 z-40`}
                    >
                      {!isPagingSlice && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            updateSelectedStamp({ rotation: (stamp.rotation + 15) % 360 });
                          }}
                          className="p-1 text-gray-600 hover:text-red-600 rounded hover:bg-gray-100"
                          title="顺时针旋转15度"
                        >
                          <RotateCw className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDeleteStamp(stamp.id);
                        }}
                        className="p-1 text-red-600 hover:bg-red-50 rounded"
                        title={isPagingSlice ? '删除整组骑缝章' : '删除该印章'}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          </div>
        </main>

        {/* Right Inspector: Docked on Desktop (keeps right-edge 骑缝章 unobstructed), Bottom-Sheet on Mobile */}
        {selectedStamp && isRightSidebarOpen && (
          <aside
            data-testid="right-inspector-panel"
            className={`${
              isMobileMode
                ? `${isMobilePreview ? 'absolute inset-x-3 bottom-16 max-h-[58%]' : 'fixed inset-x-3 bottom-20 max-h-[52vh]'} rounded-2xl bg-white/95 backdrop-blur-md border border-gray-200/90 z-40 shadow-2xl`
                : 'w-72 xl:w-80 bg-white border-l border-gray-200 z-20 shadow-lg'
            } p-4 shrink-0 flex flex-col justify-between animate-in slide-in-from-right-4 duration-150 overflow-y-auto`}
          >
            <div className="space-y-4">
              <div className="flex items-center justify-between border-b pb-2">
                <span className="text-xs font-bold text-gray-900 flex items-center gap-1.5">
                  <Move className="w-4 h-4 text-red-600" />
                  <span>印章移动与位置微调</span>
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() => {
                      setIsRightSidebarOpen(false);
                      showToast('已收起印章调整面板，可随时从下方或顶部按钮重新展开');
                    }}
                    className="flex items-center gap-1 text-[11px] text-gray-600 hover:text-red-600 bg-gray-100 hover:bg-red-50 px-2 py-0.5 rounded transition-colors"
                    title="收起调整面板"
                  >
                    <PanelRightClose className="w-3.5 h-3.5" />
                    <span>收起面板</span>
                  </button>
                  <button
                    onClick={() => setSelectedStampId(null)}
                    className="text-gray-400 hover:text-gray-600 p-0.5 rounded hover:bg-gray-100 transition-colors"
                    title="取消选中印章"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between gap-2">
                  <p className="font-bold text-xs text-gray-800 truncate">{selectedStamp.sealName}</p>
                  {selectedStamp.pagingGroupId && (
                    <span
                      data-testid="inspector-paging-badge"
                      className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-200 shrink-0"
                    >
                      跨页骑缝章 · 第 {(selectedStamp.pagingSliceIndex ?? 0) + 1}/{selectedStamp.pagingSliceTotal} 页
                    </span>
                  )}
                </div>
                <div className="flex items-center justify-between text-[10px] text-gray-400 font-mono mt-0.5">
                  <span>第 {selectedStamp.pageNumber} 页 · 坐标 ({selectedStamp.x}, {selectedStamp.y})</span>
                  <span>加盖人：{selectedStamp.placedByUserName}</span>
                </div>
              </div>

              {selectedStamp.pagingGroupId ? (
                /* Coordinated Controls for Whole Paging Seal Group */
                <div className="space-y-4">
                  <div className="p-3 rounded-xl bg-amber-50/80 border border-amber-200 space-y-2.5">
                    <p className="text-[11px] font-bold text-amber-950">
                      整组骑缝章同步设置（共 {selectedStamp.pagingSliceTotal} 页）
                    </p>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleUpdatePagingGroup({ edge: 'right' })}
                        className={`py-1.5 px-2 rounded-lg text-[11px] font-bold border transition-colors ${
                          selectedStamp.pagingEdge !== 'left'
                            ? 'bg-red-600 text-white border-red-600'
                            : 'bg-white text-gray-700 border-gray-200 hover:bg-gray-50'
                        }`}
                      >
                        右侧骑缝章
                      </button>
                      <button
                        type="button"
                        onClick={() => handleUpdatePagingGroup({ edge: 'left' })}
                        className={`py-1.5 px-2 rounded-lg text-[11px] font-bold border transition-colors ${
                          selectedStamp.pagingEdge === 'left'
                            ? 'bg-red-600 text-white border-red-600'
                            : 'bg-white text-gray-700 border-gray-200 hover:bg-gray-50'
                        }`}
                      >
                        左侧骑缝章
                      </button>
                    </div>

                    {(() => {
                      const frames = getDocumentPageFrames();
                      const metrics = getPagingSliceMetrics(selectedStamp, frames);
                      const ratio = metrics.fullHeight / Math.max(1, metrics.fullWidth);
                      return (
                        <>
                          <div>
                            <div className="flex justify-between text-xs text-gray-700 mb-1">
                              <span>垂直落印高度位置</span>
                              <span className="font-mono">{Math.round(metrics.yRatio * 100)}%</span>
                            </div>
                            <input
                              type="range"
                              min="8"
                              max="88"
                              value={Math.round(metrics.yRatio * 100)}
                              onChange={(e) =>
                                handleUpdatePagingGroup({ yRatio: Number(e.target.value) / 100 })
                              }
                              className="w-full accent-red-600"
                            />
                          </div>

                          <div>
                            <div className="flex justify-between text-xs text-gray-700 mb-1">
                              <span>骑缝章总缩放尺寸</span>
                              <span className="font-mono">{metrics.fullWidth}px</span>
                            </div>
                            <input
                              type="range"
                              min={SEAL_MIN_PX}
                              max={SEAL_MAX_PX}
                              value={Math.max(SEAL_MIN_PX, Math.min(SEAL_MAX_PX, metrics.fullWidth))}
                              onChange={(e) => {
                                const w = Number(e.target.value);
                                handleUpdatePagingGroup({
                                  fullWidth: w,
                                  fullHeight: Math.round(w * ratio),
                                });
                              }}
                              className="w-full accent-red-600"
                            />
                          </div>

                          <div>
                            <div className="flex justify-between text-xs text-gray-700 mb-1">
                              <span>朱砂印泥浓淡度</span>
                              <span className="font-mono">{Math.round(selectedStamp.opacity * 100)}%</span>
                            </div>
                            <input
                              type="range"
                              min="60"
                              max="100"
                              value={Math.round(selectedStamp.opacity * 100)}
                              onChange={(e) =>
                                handleUpdatePagingGroup({ opacity: Number(e.target.value) / 100 })
                              }
                              className="w-full accent-red-600"
                            />
                          </div>
                        </>
                      );
                    })()}
                  </div>

                  <button
                    type="button"
                    data-testid="remove-paging-group-btn"
                    onClick={() => handleDeleteStamp(selectedStamp.id)}
                    className="w-full py-2 bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 rounded-lg text-xs font-bold transition-colors flex items-center justify-center gap-1.5"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>移除整组骑缝章 ({selectedStamp.pagingSliceTotal} 页)</span>
                  </button>
                </div>
              ) : (
                <>
                  {/* D-Pad Directional Controller for Precision Pixel Movement */}
                  <div className="bg-gray-50 p-3 rounded-xl border border-gray-200 space-y-2">
                    <div className="flex items-center justify-between">
                      <button
                        type="button"
                        onClick={() => setIsDpadExpanded(!isDpadExpanded)}
                        className="text-xs font-bold text-gray-700 flex items-center gap-1 hover:text-red-600 transition-colors cursor-pointer"
                        title={isDpadExpanded ? "折叠隐藏微调控制器" : "展开微调控制器"}
                      >
                        <Crosshair className="w-3.5 h-3.5 text-red-600" />
                        <span>方向微调控制器</span>
                        {isDpadExpanded ? (
                          <ChevronUp className="w-3.5 h-3.5 text-gray-400" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5 text-gray-400" />
                        )}
                      </button>

                      <div className="flex items-center gap-1">
                        {isDpadExpanded ? (
                          <>
                            {[1, 5, 15].map((st) => (
                              <button
                                key={st}
                                onClick={() => setMoveStep(st)}
                                className={`px-1.5 py-0.5 rounded text-[10px] font-mono border ${
                                  moveStep === st ? 'bg-red-600 text-white border-red-600 font-bold' : 'bg-white text-gray-600'
                                }`}
                              >
                                {st}px
                              </button>
                            ))}
                            <button
                              type="button"
                              onClick={() => setIsDpadExpanded(false)}
                              className="text-[10px] text-gray-400 hover:text-red-600 ml-1"
                              title="折叠隐藏微调按键"
                            >
                              收起
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setIsDpadExpanded(true)}
                            className="text-[10px] text-red-600 hover:text-red-700 bg-red-50 hover:bg-red-100 px-2 py-0.5 rounded font-medium border border-red-200"
                          >
                            展开微调
                          </button>
                        )}
                      </div>
                    </div>

                    {isDpadExpanded ? (
                      <>
                        <div className="flex flex-col items-center gap-1 py-1">
                          <button
                            onClick={() => handleStepMove(0, -moveStep)}
                            className="p-1.5 rounded-lg bg-white hover:bg-red-50 border border-gray-300 hover:border-red-400 text-gray-700 hover:text-red-600 shadow-xs active:scale-95 transition-all"
                            title={`向上移动 ${moveStep} 像素`}
                          >
                            <ArrowUp className="w-4 h-4" />
                          </button>

                          <div className="flex items-center gap-4">
                            <button
                              onClick={() => handleStepMove(-moveStep, 0)}
                              className="p-1.5 rounded-lg bg-white hover:bg-red-50 border border-gray-300 hover:border-red-400 text-gray-700 hover:text-red-600 shadow-xs active:scale-95 transition-all"
                              title={`向左移动 ${moveStep} 像素`}
                            >
                              <ArrowLeft className="w-4 h-4" />
                            </button>
                            <span className="text-[10px] font-mono text-gray-400 w-10 text-center">移动</span>
                            <button
                              onClick={() => handleStepMove(moveStep, 0)}
                              className="p-1.5 rounded-lg bg-white hover:bg-red-50 border border-gray-300 hover:border-red-400 text-gray-700 hover:text-red-600 shadow-xs active:scale-95 transition-all"
                              title={`向右移动 ${moveStep} 像素`}
                            >
                              <ArrowRight className="w-4 h-4" />
                            </button>
                          </div>

                          <button
                            onClick={() => handleStepMove(0, moveStep)}
                            className="p-1.5 rounded-lg bg-white hover:bg-red-50 border border-gray-300 hover:border-red-400 text-gray-700 hover:text-red-600 shadow-xs active:scale-95 transition-all"
                            title={`向下移动 ${moveStep} 像素`}
                          >
                            <ArrowDown className="w-4 h-4" />
                          </button>
                        </div>
                        <p className="text-[10px] text-gray-400 text-center">支持手指或鼠标直接拖动印章，不需要时可折叠隐藏</p>
                      </>
                    ) : (
                      <div className="text-[10px] text-gray-400 py-1 text-center bg-white/70 rounded border border-dashed border-gray-200">
                        微调控制器已折叠（支持直接拖动印章）
                      </div>
                    )}
                  </div>

                  {/* Quick Preset Alignments */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <button
                        type="button"
                        onClick={() => setIsPresetExpanded(!isPresetExpanded)}
                        className="text-xs font-bold text-gray-700 flex items-center gap-1 hover:text-red-600 transition-colors cursor-pointer"
                      >
                        <span>常用盖章对齐快捷键</span>
                        {isPresetExpanded ? (
                          <ChevronUp className="w-3.5 h-3.5 text-gray-400" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5 text-gray-400" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => setIsPresetExpanded(!isPresetExpanded)}
                        className="text-[10px] text-gray-400 hover:text-gray-700"
                      >
                        {isPresetExpanded ? '折叠' : '展开'}
                      </button>
                    </div>

                    {isPresetExpanded && (
                      <div className="grid grid-cols-2 gap-1.5 animate-in fade-in duration-150">
                        <button
                          type="button"
                          onClick={() => handleQuickPreset('partyB')}
                          className="p-2 bg-red-50 hover:bg-red-100 text-red-800 border border-red-200 rounded-lg text-[11px] font-bold text-left transition-colors"
                        >
                          📍 乙方盖章签名区
                        </button>
                        <button
                          type="button"
                          onClick={() => handleQuickPreset('partyA')}
                          className="p-2 bg-gray-50 hover:bg-gray-100 text-gray-700 border border-gray-200 rounded-lg text-[11px] font-medium text-left transition-colors"
                        >
                          📍 甲方盖章栏
                        </button>
                        <button
                          type="button"
                          onClick={() => handleQuickPreset('center')}
                          className="p-2 bg-gray-50 hover:bg-gray-100 text-gray-700 border border-gray-200 rounded-lg text-[11px] font-medium text-left transition-colors"
                        >
                          🎯 页面居中
                        </button>
                        <button
                          type="button"
                          onClick={() => handleQuickPreset('crossPage')}
                          className="p-2 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 rounded-lg text-[11px] font-bold text-left transition-colors"
                        >
                          📑 转为全自动骑缝章
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Size Slider */}
                  <div>
                    <div className="flex justify-between text-xs text-gray-600 mb-1">
                      <span>印章缩放尺寸 (Size)</span>
                      <span className="font-mono">{selectedStamp.width}px</span>
                    </div>
                    <input
                      type="range"
                      min={SEAL_MIN_PX}
                      max={SEAL_MAX_PX}
                      value={Math.max(SEAL_MIN_PX, Math.min(SEAL_MAX_PX, selectedStamp.width))}
                      onChange={(e) => {
                        const w = Number(e.target.value);
                        const ratio = selectedStamp.height / selectedStamp.width;
                        updateSelectedStamp({ width: w, height: Math.round(w * ratio) });
                      }}
                      className="w-full accent-red-600"
                    />
                  </div>

                  {/* Rotation Slider */}
                  <div>
                    <div className="flex justify-between text-xs text-gray-600 mb-1">
                      <span>旋转微倾角度 (Rotation)</span>
                      <span className="font-mono">{selectedStamp.rotation}°</span>
                    </div>
                    <input
                      type="range"
                      min="-45"
                      max="45"
                      value={selectedStamp.rotation}
                      onChange={(e) => updateSelectedStamp({ rotation: Number(e.target.value) })}
                      className="w-full accent-red-600"
                    />
                    <div className="flex justify-between text-[10px] text-gray-400 mt-1">
                      <button
                        onClick={() => updateSelectedStamp({ rotation: 0 })}
                        className="hover:text-red-600"
                      >
                        水平 0°
                      </button>
                      <button
                        onClick={() => updateSelectedStamp({ rotation: -8 })}
                        className="hover:text-red-600"
                      >
                        微倾 -8°
                      </button>
                    </div>
                  </div>

                  {/* Opacity Slider */}
                  <div>
                    <div className="flex justify-between text-xs text-gray-600 mb-1">
                      <span>朱砂印泥浓淡度 (Ink)</span>
                      <span className="font-mono">{Math.round(selectedStamp.opacity * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min="60"
                      max="100"
                      value={Math.round(selectedStamp.opacity * 100)}
                      onChange={(e) => updateSelectedStamp({ opacity: Number(e.target.value) / 100 })}
                      className="w-full accent-red-600"
                    />
                  </div>

                  {/* Date Stamp Toggle */}
                  <div className="pt-2 border-t border-gray-100">
                    <label className="flex items-center gap-2 cursor-pointer text-xs font-semibold text-gray-700">
                      <input
                        type="checkbox"
                        checked={!!selectedStamp.includeDateStamp}
                        onChange={(e) => updateSelectedStamp({ includeDateStamp: e.target.checked })}
                        className="rounded text-red-600"
                      />
                      <span>附加盖印日期戳记</span>
                    </label>
                  </div>

                  {/* Delete Button */}
                  <button
                    type="button"
                    onClick={() => handleDeleteStamp(selectedStamp.id)}
                    className="w-full py-2 bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 rounded-lg text-xs font-bold transition-colors flex items-center justify-center gap-1.5"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>移除此印章</span>
                  </button>
                </>
              )}
            </div>
          </aside>
        )}

        {/* Prominent Floating Mobile Stamping Action Bar (visible on phones & simulated mobile view) */}
        {isMobileMode && !showMobileSealDrawer && (
          <div
            data-testid="mobile-stamping-bar"
            className={`${
              isMobilePreview ? 'absolute bottom-3' : 'fixed bottom-[4.25rem]'
            } left-1/2 -translate-x-1/2 z-30 flex items-center gap-1 px-2 py-1.5 bg-white/95 backdrop-blur-md border border-gray-200 rounded-full shadow-2xl max-w-[96vw] overflow-x-auto whitespace-nowrap`}
          >
            <button
              type="button"
              data-testid="mobile-fab-stamp"
              onClick={() => setShowMobileSealDrawer(true)}
              className="flex items-center gap-1 px-2.5 py-1.5 bg-red-600 hover:bg-red-700 text-white text-[11px] font-bold rounded-full shadow-sm active:scale-95 transition-all shrink-0"
            >
              <Stamp className="w-3 h-3" />
              <span>盖章</span>
            </button>

            <button
              type="button"
              data-testid="mobile-fab-paging"
              onClick={() => handleAutoPagingSeal()}
              className="flex items-center gap-1 px-2.5 py-1.5 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-300 text-[11px] font-bold rounded-full active:scale-95 transition-all shrink-0"
            >
              <span>骑缝章</span>
            </button>

            <button
              type="button"
              data-testid="mobile-fab-signature"
              onClick={() => setIsSignatureModalOpen(true)}
              className="flex items-center gap-1 px-2 py-1.5 bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 text-[11px] font-bold rounded-full active:scale-95 transition-all shrink-0"
            >
              <PenTool className="w-3 h-3" />
              <span>签名</span>
            </button>

            {selectedStamp && (
              <button
                type="button"
                data-testid="mobile-fab-adjust"
                onClick={() => setIsRightSidebarOpen(!isRightSidebarOpen)}
                className="flex items-center gap-1 px-2 py-1.5 bg-gray-100 hover:bg-gray-200 text-gray-800 text-[11px] font-bold rounded-full active:scale-95 transition-all shrink-0"
              >
                <Move className="w-3 h-3 text-red-600" />
                <span>{isRightSidebarOpen ? '收起' : '微调'}</span>
              </button>
            )}

            {stamps.length > 0 && currentDoc.status !== 'signed' && (
              <button
                type="button"
                data-testid="mobile-fab-finalize"
                onClick={handleFinalizeSigning}
                className="flex items-center gap-1 px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold rounded-full shadow-sm active:scale-95 transition-all shrink-0"
              >
                <CheckCircle className="w-3 h-3" />
                <span>签署({stamps.length})</span>
              </button>
            )}
          </div>
        )}

        {/* Floating Button to Re-expand Right Sidebar when hidden (desktop) */}
        {!isMobileMode && selectedStamp && !isRightSidebarOpen && (
          <button
            type="button"
            onClick={() => setIsRightSidebarOpen(true)}
            className="fixed right-4 bottom-8 z-30 flex items-center gap-1.5 px-3.5 py-2 bg-white/95 hover:bg-white text-gray-800 border border-red-200 shadow-xl rounded-full text-xs font-bold hover:text-red-600 transition-all hover:scale-105 active:scale-95 animate-in slide-in-from-right-3 duration-150"
            title="展开印章微调与设置面板"
          >
            <PanelRightOpen className="w-4 h-4 text-red-600" />
            <span>展开印章设置面板</span>
          </button>
        )}
      </div>

      {/* Signature Pad Modal (lazy loaded when opened) */}
      {isSignatureModalOpen && (
        <ErrorBoundary
          scopeLabel="手写签名板"
          onResetToSafe={() => setIsSignatureModalOpen(false)}
          safeActionLabel="关闭弹窗"
        >
          <Suspense fallback={null}>
            <SignaturePadModal
              isOpen={isSignatureModalOpen}
              onClose={() => setIsSignatureModalOpen(false)}
              onSaveSignature={handlePlaceSignature}
              userName={currentUser.name}
            />
          </Suspense>
        </ErrorBoundary>
      )}

      {/* Audit Certificate Modal (lazy loaded when opened) */}
      {isCertificateModalOpen && (
        <ErrorBoundary
          scopeLabel="防伪存证报告"
          onResetToSafe={() => setIsCertificateModalOpen(false)}
          safeActionLabel="关闭弹窗"
        >
          <Suspense fallback={null}>
            <AuditCertificateModal
              isOpen={isCertificateModalOpen}
              onClose={() => setIsCertificateModalOpen(false)}
              document={currentDoc}
              currentUser={currentUser}
              onDownloadDocument={() => handleExportDocument('pdf')}
            />
          </Suspense>
        </ErrorBoundary>
      )}
    </div>
  );
};

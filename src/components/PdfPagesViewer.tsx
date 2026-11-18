import React, { useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import type { PdfTextAnchor, RenderedPageBox } from '../utils/pdfStamperCore.ts';

pdfjsLib.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';

let sharedPdfWorker: pdfjsLib.PDFWorker | null = null;

/**
 * Eagerly spawns and compiles `/pdf.worker.min.mjs` on a persistent Web Worker
 * so Page 1 PDF rendering does not pay cold worker initialization latency.
 */
export function warmPdfWorker(): pdfjsLib.PDFWorker {
  if (!sharedPdfWorker || sharedPdfWorker.destroyed) {
    sharedPdfWorker = pdfjsLib.PDFWorker.create({ name: 'signcraft-pdf-worker' });
  }
  return sharedPdfWorker;
}

interface PdfPagesViewerProps {
  docId?: string;
  pdfBytes: Uint8Array;
  onPageBoxesInitialized?: (pageBoxes: RenderedPageBox[]) => void;
  onPagesRendered?: (pageBoxes: RenderedPageBox[], textAnchors: PdfTextAnchor[]) => void;
  onRenderError?: (err: Error) => void;
}

interface PageMeta {
  pageNumber: number;
  cssWidth: number;
  cssHeight: number;
  pdfWidthPt: number;
  pdfHeightPt: number;
}

const CSS_DPI_SCALE = 96 / 72; // 1pt = 1.3333 CSS px (A4 595.28pt = 794px)
const HI_DPI_BACKING_SCALE = 2; // 2x backing resolution for crisp text & hairlines

function waitNextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

function buildPageMeta(page: pdfjsLib.PDFPageProxy, pageNumber: number): PageMeta {
  const ptViewport = page.getViewport({ scale: 1 });
  const cssViewport = page.getViewport({ scale: CSS_DPI_SCALE });
  return {
    pageNumber,
    cssWidth: Math.round(cssViewport.width),
    cssHeight: Math.round(cssViewport.height),
    pdfWidthPt: ptViewport.width,
    pdfHeightPt: ptViewport.height,
  };
}

function extractLineAnchors(
  page: pdfjsLib.PDFPageProxy,
  pageIndex: number,
  sheetLeft: number,
  sheetTop: number,
  textContent: Awaited<ReturnType<pdfjsLib.PDFPageProxy['getTextContent']>> | null
): PdfTextAnchor[] {
  if (!textContent) return [];
  const cssViewport = page.getViewport({ scale: CSS_DPI_SCALE });
  // Group adjacent text items on the same baseline (~4px) so phrases like "乙方（盖章）：" stay intact
  const lines: Array<{ y: number; x: number; text: string }> = [];
  for (const item of textContent.items) {
    if (!('str' in item) || !item.str || !item.str.trim()) continue;
    const tx = pdfjsLib.Util.transform(cssViewport.transform, item.transform);
    const itemX = tx[4];
    const itemY = tx[5];
    const existingLine = lines.find((l) => Math.abs(l.y - itemY) <= 4);
    if (existingLine) {
      existingLine.text += item.str;
      existingLine.x = Math.min(existingLine.x, itemX);
    } else {
      lines.push({ y: itemY, x: itemX, text: item.str });
    }
  }
  return lines.map((line) => ({
    pageIndex,
    text: line.text.trim(),
    x: Math.round(sheetLeft + line.x),
    y: Math.round(sheetTop + line.y),
  }));
}

export const PdfPagesViewer: React.FC<PdfPagesViewerProps> = ({
  docId,
  pdfBytes,
  onPageBoxesInitialized,
  onPagesRendered,
  onRenderError,
}) => {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const canvasRefs = useRef<Map<number, HTMLCanvasElement>>(new Map());
  const [pagesMeta, setPagesMeta] = useState<PageMeta[]>([]);
  const [isRendering, setIsRendering] = useState<boolean>(false);
  const [pagesReady, setPagesReady] = useState<boolean>(false);

  const onPageBoxesInitializedRef = useRef(onPageBoxesInitialized);
  onPageBoxesInitializedRef.current = onPageBoxesInitialized;
  const onPagesRenderedRef = useRef(onPagesRendered);
  onPagesRenderedRef.current = onPagesRendered;
  const onRenderErrorRef = useRef(onRenderError);
  onRenderErrorRef.current = onRenderError;

  useEffect(() => {
    let cancelled = false;
    let loadingTask: pdfjsLib.PDFDocumentLoadingTask | null = null;
    let pdfDocument: pdfjsLib.PDFDocumentProxy | null = null;

    const renderPdf = async () => {
      if (!pdfBytes || pdfBytes.length === 0) {
        setPagesMeta([]);
        setPagesReady(false);
        onPagesRenderedRef.current?.([], []);
        return;
      }

      setIsRendering(true);
      setPagesReady(false);
      try {
        const worker = warmPdfWorker();
        // Pass a fresh copy so pdf.js worker never detaches the caller's Uint8Array buffer
        const dataCopy = new Uint8Array(pdfBytes.byteLength);
        dataCopy.set(pdfBytes);

        loadingTask = pdfjsLib.getDocument({ data: dataCopy, worker });
        pdfDocument = await loadingTask.promise;
        if (cancelled) return;

        const numPages = pdfDocument.numPages;
        // 1. Fetch Page 1 immediately without blocking on Pages 2..N
        const page1 = await pdfDocument.getPage(1);
        if (cancelled) return;

        const restPageNums = Array.from({ length: Math.max(0, numPages - 1) }, (_, idx) => idx + 2);
        const restPagesPromise =
          restPageNums.length > 0
            ? Promise.all(restPageNums.map((pageNum) => pdfDocument!.getPage(pageNum)))
            : Promise.resolve([] as pdfjsLib.PDFPageProxy[]);

        const p1Meta = buildPageMeta(page1, 1);
        const initialMeta: PageMeta[] = Array.from({ length: numPages }, (_, idx) =>
          idx === 0
            ? p1Meta
            : {
                pageNumber: idx + 1,
                cssWidth: p1Meta.cssWidth,
                cssHeight: p1Meta.cssHeight,
                pdfWidthPt: p1Meta.pdfWidthPt,
                pdfHeightPt: p1Meta.pdfHeightPt,
              }
        );

        setPagesMeta(initialMeta);

        // Wait one animation frame so all Page 1..N sheets mount into wrapperRef
        await waitNextFrame();
        if (cancelled) return;

        // Publish preliminary bounding boxes for all pages immediately so 骑缝章 covers 1..N pages without waiting for 2x HiDPI renders
        const preliminaryBoxes: RenderedPageBox[] = initialMeta.map((meta, idx) => {
          const sheetEl = canvasRefs.current.get(meta.pageNumber)?.parentElement;
          return {
            pageIndex: idx,
            left: sheetEl ? sheetEl.offsetLeft : 0,
            top: sheetEl ? sheetEl.offsetTop : idx * (meta.cssHeight + 24),
            width: sheetEl ? sheetEl.offsetWidth || meta.cssWidth : meta.cssWidth,
            height: sheetEl ? sheetEl.offsetHeight || meta.cssHeight : meta.cssHeight,
            pdfWidthPt: meta.pdfWidthPt,
            pdfHeightPt: meta.pdfHeightPt,
          };
        });
        onPageBoxesInitializedRef.current?.(preliminaryBoxes);

        const collectedAnchors: PdfTextAnchor[] = [];
        const boxes: RenderedPageBox[] = [];

        // 2. Progressive Pass 1 on Page 1: render at fast 1x CSS resolution (4x fewer pixels) for instant first paint
        const canvas1 = canvasRefs.current.get(1);
        const sheet1 = canvas1?.parentElement;
        if (canvas1) {
          const fastViewport = page1.getViewport({ scale: CSS_DPI_SCALE });
          canvas1.width = Math.max(1, Math.round(fastViewport.width));
          canvas1.height = Math.max(1, Math.round(fastViewport.height));
          const ctx1 = canvas1.getContext('2d');
          if (ctx1) {
            ctx1.fillStyle = '#ffffff';
            ctx1.fillRect(0, 0, canvas1.width, canvas1.height);
            await page1.render({
              canvas: canvas1,
              canvasContext: ctx1,
              viewport: fastViewport,
            }).promise;
          }
        }
        if (cancelled) return;

        // Paint Page 1 to screen immediately & trigger deferred background work
        window.dispatchEvent(new Event('signcraft:first-page-rendered'));
        await waitNextFrame();
        if (cancelled) return;

        const p1TextPromise = page1.getTextContent().catch(() => null);

        // 3. Pass 2 on Page 1: upgrade to crisp 2x HiDPI via offscreen canvas (atomic swap, zero flicker)
        if (canvas1) {
          const hiViewport = page1.getViewport({ scale: CSS_DPI_SCALE * HI_DPI_BACKING_SCALE });
          const hiW = Math.max(1, Math.round(hiViewport.width));
          const hiH = Math.max(1, Math.round(hiViewport.height));
          const offscreen = document.createElement('canvas');
          offscreen.width = hiW;
          offscreen.height = hiH;
          const offCtx = offscreen.getContext('2d');
          if (offCtx) {
            offCtx.fillStyle = '#ffffff';
            offCtx.fillRect(0, 0, hiW, hiH);
            await page1.render({
              canvas: offscreen,
              canvasContext: offCtx,
              viewport: hiViewport,
            }).promise;
            if (!cancelled && canvasRefs.current.get(1) === canvas1) {
              canvas1.width = hiW;
              canvas1.height = hiH;
              const liveCtx = canvas1.getContext('2d');
              liveCtx?.drawImage(offscreen, 0, 0);
            }
          }
        }
        if (cancelled) return;

        const s1Left = sheet1 ? sheet1.offsetLeft : 0;
        const s1Top = sheet1 ? sheet1.offsetTop : 0;
        const s1Width = sheet1 ? sheet1.offsetWidth || p1Meta.cssWidth : p1Meta.cssWidth;
        const s1Height = sheet1 ? sheet1.offsetHeight || p1Meta.cssHeight : p1Meta.cssHeight;
        boxes.push({
          pageIndex: 0,
          left: s1Left,
          top: s1Top,
          width: s1Width,
          height: s1Height,
          pdfWidthPt: p1Meta.pdfWidthPt,
          pdfHeightPt: p1Meta.pdfHeightPt,
        });
        collectedAnchors.push(
          ...extractLineAnchors(page1, 0, s1Left, s1Top, await p1TextPromise)
        );

        // 4. Resolve Pages 2..N and render each cleanly at 2x HiDPI
        const restPages = await restPagesPromise;
        if (cancelled) return;

        const finalMeta: PageMeta[] = [
          p1Meta,
          ...restPages.map((p, idx) => buildPageMeta(p, idx + 2)),
        ];
        const hasDifferentDimensions = finalMeta.some(
          (m, idx) =>
            idx > 0 &&
            (m.cssWidth !== initialMeta[idx].cssWidth || m.cssHeight !== initialMeta[idx].cssHeight)
        );
        if (hasDifferentDimensions) {
          setPagesMeta(finalMeta);
          await waitNextFrame();
          if (cancelled) return;
        }

        for (let i = 1; i < finalMeta.length; i++) {
          if (cancelled) return;
          const meta = finalMeta[i];
          const page = restPages[i - 1];
          const canvas = canvasRefs.current.get(meta.pageNumber);
          const sheetEl = canvas?.parentElement;
          const textPromise = page.getTextContent().catch(() => null);

          if (canvas) {
            const renderViewport = page.getViewport({
              scale: CSS_DPI_SCALE * HI_DPI_BACKING_SCALE,
            });
            canvas.width = Math.max(1, Math.round(renderViewport.width));
            canvas.height = Math.max(1, Math.round(renderViewport.height));
            const ctx = canvas.getContext('2d');
            if (ctx) {
              ctx.fillStyle = '#ffffff';
              ctx.fillRect(0, 0, canvas.width, canvas.height);
              await page.render({
                canvas,
                canvasContext: ctx,
                viewport: renderViewport,
              }).promise;
            }
          }

          if (cancelled) return;

          const sheetLeft = sheetEl ? sheetEl.offsetLeft : 0;
          const sheetTop = sheetEl ? sheetEl.offsetTop : i * (meta.cssHeight + 24);
          const sheetWidth = sheetEl ? sheetEl.offsetWidth || meta.cssWidth : meta.cssWidth;
          const sheetHeight = sheetEl ? sheetEl.offsetHeight || meta.cssHeight : meta.cssHeight;

          boxes.push({
            pageIndex: i,
            left: sheetLeft,
            top: sheetTop,
            width: sheetWidth,
            height: sheetHeight,
            pdfWidthPt: meta.pdfWidthPt,
            pdfHeightPt: meta.pdfHeightPt,
          });

          collectedAnchors.push(
            ...extractLineAnchors(page, i, sheetLeft, sheetTop, await textPromise)
          );
        }

        if (!cancelled) {
          onPagesRenderedRef.current?.(boxes, collectedAnchors);
          setPagesReady(true);
        }
      } catch (err) {
        if (!cancelled) {
          onRenderErrorRef.current?.(err instanceof Error ? err : new Error(String(err)));
        }
      } finally {
        if (!cancelled) {
          setIsRendering(false);
        }
      }
    };

    renderPdf();

    return () => {
      cancelled = true;
      if (pdfDocument) {
        pdfDocument.cleanup().catch(() => undefined);
      }
      if (loadingTask) {
        loadingTask.destroy().catch(() => undefined);
      }
    };
  }, [pdfBytes]);

  return (
    <div
      ref={wrapperRef}
      data-testid="pdf-pages-wrapper"
      data-doc-id={docId || ''}
      data-pdf-ready={pagesReady ? 'true' : 'false'}
      className="pdf-pages-wrapper relative flex flex-col items-center gap-6"
    >
      {pagesMeta.map((meta) => (
        <div
          key={meta.pageNumber}
          data-testid={`pdf-page-sheet-${meta.pageNumber}`}
          data-page-index={meta.pageNumber - 1}
          data-pdf-width-pt={meta.pdfWidthPt}
          data-pdf-height-pt={meta.pdfHeightPt}
          className="pdf-page-sheet relative bg-white"
          style={{
            width: `${meta.cssWidth}px`,
            height: `${meta.cssHeight}px`,
          }}
        >
          <canvas
            ref={(el) => {
              if (el) {
                canvasRefs.current.set(meta.pageNumber, el);
              } else {
                canvasRefs.current.delete(meta.pageNumber);
              }
            }}
            style={{
              width: `${meta.cssWidth}px`,
              height: `${meta.cssHeight}px`,
              display: 'block',
            }}
          />
        </div>
      ))}
      {isRendering && pagesMeta.length === 0 && (
        <div className="w-[794px] min-h-[1123px] bg-white shadow-sm border border-gray-200 flex items-center justify-center text-sm text-gray-500">
          正在渲染高精度文档页面...
        </div>
      )}
    </div>
  );
};

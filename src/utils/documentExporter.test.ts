import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, rgb } from 'pdf-lib';
import { base64ToUint8Array } from './documentParser.ts';
import {
  buildPdfPageBoxesFromBytes,
  computeSafeCanvasScale,
  exportStampedDocument,
  MAX_SINGLE_PAGE_CANVAS_SIDE,
  MISSING_ORIGINAL_FILE_ERROR,
  resolveOriginalPdfBytesForExport,
} from './documentExporter.ts';
import type { DocumentItem } from '../types/index.ts';

async function createSampleMultiPagePdf(): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const p1 = pdfDoc.addPage([595.28, 841.89]); // A4 portrait
  p1.drawRectangle({ x: 40, y: 720, width: 200, height: 30, color: rgb(0.1, 0.2, 0.5) });
  const p2 = pdfDoc.addPage([841.89, 595.28]); // A4 landscape
  p2.drawRectangle({ x: 50, y: 400, width: 300, height: 40, color: rgb(0.2, 0.5, 0.2) });
  return await pdfDoc.save();
}

test('PDFDocument can create and manipulate pages for contract stamping', async () => {
  const pdfDoc = await PDFDocument.create();
  const page = pdfDoc.addPage([595.28, 841.89]); // A4
  assert.strictEqual(page.getWidth(), 595.28);
  assert.strictEqual(page.getHeight(), 841.89);

  const savedBytes = await pdfDoc.save();
  assert.ok(savedBytes.length > 0, 'PDF bytes should be generated');

  const reloaded = await PDFDocument.load(savedBytes);
  assert.strictEqual(reloaded.getPageCount(), 1);
});

test('base64ToUint8Array properly decodes binary strings', () => {
  const sample = 'SGVsbG8gV29ybGQ='; // "Hello World" in base64
  const decoded = base64ToUint8Array(sample);
  const text = new TextDecoder().decode(decoded);
  assert.strictEqual(text, 'Hello World');
});

test('computeSafeCanvasScale never exceeds 4096px canvas side limit', () => {
  const normalScale = computeSafeCanvasScale(794, 1123, 2);
  assert.equal(normalScale, 2);

  const hugeHeightScale = computeSafeCanvasScale(794, 5200, 2);
  assert.ok(5200 * hugeHeightScale <= MAX_SINGLE_PAGE_CANVAS_SIDE + 1e-6);
  assert.ok(hugeHeightScale < 1);

  const hugeWidthScale = computeSafeCanvasScale(6000, 1200, 2);
  assert.ok(6000 * hugeWidthScale <= MAX_SINGLE_PAGE_CANVAS_SIDE + 1e-6);
});

test('buildPdfPageBoxesFromBytes preserves heterogeneous page dimensions', async () => {
  const pdfBytes = await createSampleMultiPagePdf();
  const boxes = await buildPdfPageBoxesFromBytes(pdfBytes);
  assert.equal(boxes.length, 2);
  assert.ok(boxes[0].height > boxes[0].width, 'Page 1 should be portrait');
  assert.ok(boxes[1].width > boxes[1].height, 'Page 2 should be landscape');
  assert.ok(boxes[1].top > boxes[0].height, 'Page 2 top offset should follow page 1');
});

test('resolveOriginalPdfBytesForExport re-fetches from fileUrl when memory bytes and rawFileBase64 are absent', async () => {
  const samplePdf = await createSampleMultiPagePdf();
  let requestedUrl = '';
  let requestedCredentials: RequestCredentials | undefined;

  const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    requestedUrl = String(input);
    requestedCredentials = init?.credentials;
    return new Response(samplePdf.slice(), {
      status: 200,
      headers: { 'Content-Type': 'application/pdf' },
    });
  }) as typeof fetch;

  const doc: DocumentItem = {
    id: 'doc-refetch-1',
    title: '服务器合同.pdf',
    fileName: '服务器合同.pdf',
    fileType: 'pdf',
    docNumber: 'HT-REFETCH-1',
    category: '业务合同',
    fileUrl: '/api/files/documents/doc-refetch-1.pdf',
    storedFileName: 'doc-refetch-1.pdf',
    hasExternalBinary: true,
    content: '',
    pageCount: 2,
    status: 'pending',
    stamps: [],
    createdBy: 'user-admin',
    createdAt: '2026-11-20',
    updatedAt: '2026-11-20',
  };

  const resolved = await resolveOriginalPdfBytesForExport(doc, null, mockFetch);
  assert.ok(resolved, 'Should fetch original PDF bytes from server');
  assert.equal(requestedUrl, '/api/files/documents/doc-refetch-1.pdf');
  assert.equal(requestedCredentials, 'same-origin');
  const reloaded = await PDFDocument.load(resolved!);
  assert.equal(reloaded.getPageCount(), 2);
});

test('resolveOriginalPdfBytesForExport returns null and exportStampedDocument throws explicit missing-file error instead of blank PDF', async () => {
  const mockFetch404 = (async () => new Response('Not Found', { status: 404 })) as typeof fetch;

  const docMissing: DocumentItem = {
    id: 'doc-missing-1',
    title: '缺失原件合同.pdf',
    fileName: '缺失原件合同.pdf',
    fileType: 'pdf',
    docNumber: 'HT-MISSING-1',
    category: '业务合同',
    fileUrl: '/api/files/documents/doc-missing-1.pdf',
    content: '<div>fallback html should NEVER be rasterized into blank PDF</div>',
    pageCount: 1,
    status: 'pending',
    stamps: [],
    createdBy: 'user-admin',
    createdAt: '2026-11-20',
    updatedAt: '2026-11-20',
  };

  const bytes = await resolveOriginalPdfBytesForExport(docMissing, null, mockFetch404);
  assert.equal(bytes, null);

  const originalFetch = globalThis.fetch;
  globalThis.fetch = mockFetch404;
  try {
    await assert.rejects(
      async () => {
        await exportStampedDocument(docMissing, [], null, 'pdf', null);
      },
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.equal(err.message, MISSING_ORIGINAL_FILE_ERROR);
        return true;
      }
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('resolveOriginalPdfBytesForExport decodes rawFileBase64 when present', async () => {
  const samplePdf = await createSampleMultiPagePdf();
  const doc: DocumentItem = {
    id: 'doc-b64-1',
    title: '本地内存合同.pdf',
    fileName: '本地内存合同.pdf',
    fileType: 'pdf',
    docNumber: 'HT-B64-1',
    category: '业务合同',
    rawFileBase64: Buffer.from(samplePdf).toString('base64'),
    content: '',
    pageCount: 2,
    status: 'pending',
    stamps: [],
    createdBy: 'user-admin',
    createdAt: '2026-11-20',
    updatedAt: '2026-11-20',
  };

  const resolved = await resolveOriginalPdfBytesForExport(doc, null);
  assert.ok(resolved);
  const reloaded = await PDFDocument.load(resolved!);
  assert.equal(reloaded.getPageCount(), 2);
});

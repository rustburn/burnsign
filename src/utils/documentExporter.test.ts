import test from 'node:test';
import assert from 'node:assert';
import { PDFDocument } from 'pdf-lib';
import { base64ToUint8Array } from './documentParser.ts';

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

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  findBestPdfAnchor,
  mapStampToPdfPages,
  type PdfTextAnchor,
  type RenderedPageBox,
} from './pdfStamperCore';

const a4Pages: RenderedPageBox[] = [
  { pageIndex: 0, left: 0, top: 0, width: 794, height: 1123, pdfWidthPt: 595.28, pdfHeightPt: 841.89 },
  { pageIndex: 1, left: 0, top: 1147, width: 794, height: 1123, pdfWidthPt: 595.28, pdfHeightPt: 841.89 },
];

test('mapStampToPdfPages converts unrotated CSS coordinates accurately to PDF bottom-left points', () => {
  const placements = mapStampToPdfPages(
    { x: 397, y: 561.5, width: 160, height: 160, rotation: 0, opacity: 0.95 },
    a4Pages
  );

  assert.equal(placements.length, 1);
  const p = placements[0];
  assert.equal(p.pageIndex, 0);
  // x: 397 / 794 * 595.28 = 297.64
  assert.ok(Math.abs(p.x - 297.64) < 0.05);
  // top = 561.5, bottom = 721.5 -> pdfY = 841.89 - (721.5 / 1123 * 841.89) = 300.96
  assert.ok(Math.abs(p.y - 300.96) < 0.1);
  assert.ok(Math.abs(p.width - 119.96) < 0.05);
  assert.equal(p.rotationDegrees, 0);
  assert.equal(p.opacity, 0.95);
});

test('mapStampToPdfPages preserves visual center under arbitrary CSS rotation', () => {
  const stamp = { x: 200, y: 1200, width: 150, height: 150, rotation: 15, opacity: 0.9 };
  const placements = mapStampToPdfPages(stamp, a4Pages);

  assert.equal(placements.length, 1);
  const p = placements[0];
  assert.equal(p.pageIndex, 1);
  assert.equal(p.rotationDegrees, -15);

  // Compute resulting center after pdf-lib rotates around (p.x, p.y) by p.rotationDegrees
  const theta = (p.rotationDegrees * Math.PI) / 180;
  const cxActual = p.x + (p.width / 2) * Math.cos(theta) - (p.height / 2) * Math.sin(theta);
  const cyActual = p.y + (p.width / 2) * Math.sin(theta) + (p.height / 2) * Math.cos(theta);

  const scaleX = 595.28 / 794;
  const scaleY = 841.89 / 1123;
  const expectedCx = (200 + 75) * scaleX;
  const expectedCy = 841.89 - (1200 - 1147 + 75) * scaleY;

  assert.ok(Math.abs(cxActual - expectedCx) < 0.05);
  assert.ok(Math.abs(cyActual - expectedCy) < 0.05);
});

test('mapStampToPdfPages maps cross-page stamps onto both overlapping pages', () => {
  const crossPageStamp = { x: 650, y: 1080, width: 140, height: 140, rotation: 0, opacity: 1 };
  const placements = mapStampToPdfPages(crossPageStamp, a4Pages);

  assert.equal(placements.length, 2);
  assert.equal(placements[0].pageIndex, 0);
  assert.equal(placements[1].pageIndex, 1);
});

test('findBestPdfAnchor locates Party B official seal and Party A signature anchors', () => {
  const anchors: PdfTextAnchor[] = [
    { pageIndex: 0, text: '数据中心供应商信息调研表 V3.0', x: 240, y: 90 },
    { pageIndex: 1, text: '甲方（盖章）：世纪互联', x: 100, y: 1850 },
    { pageIndex: 1, text: '公章：', x: 110, y: 1920 },
  ];

  const bAnchor = findBestPdfAnchor(anchors, 'partyB');
  assert.ok(bAnchor);
  assert.equal(bAnchor?.text, '公章：');

  const aAnchor = findBestPdfAnchor(anchors, 'partyA');
  assert.ok(aAnchor);
  assert.equal(aAnchor?.text, '甲方（盖章）：世纪互联');

  // When scoped to pageIndex 0, page 1's anchors should not match
  assert.equal(findBestPdfAnchor(anchors, 'partyB', 0), null);
  assert.equal(findBestPdfAnchor(anchors, 'partyB', 1)?.text, '公章：');
});

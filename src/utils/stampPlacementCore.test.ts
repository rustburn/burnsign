import test from 'node:test';
import assert from 'node:assert/strict';
import type { PageFrame } from './pagingSealCore.ts';
import {
  computeStampPlacementOnPage,
  detectActivePageFrame,
  resolvePageNumberForStamp,
} from './stampPlacementCore.ts';

const threePages: PageFrame[] = [
  { pageIndex: 0, left: 0, top: 0, width: 794, height: 1123 },
  { pageIndex: 1, left: 0, top: 1143, width: 794, height: 1123 },
  { pageIndex: 2, left: 0, top: 2286, width: 794, height: 1123 },
];

test('detectActivePageFrame picks the page occupying the largest visible viewport area', () => {
  const p1 = detectActivePageFrame(threePages, 0, 720);
  assert.equal(p1.pageIndex, 0);

  const p2 = detectActivePageFrame(threePages, 1050, 1850);
  assert.equal(p2.pageIndex, 1);

  const p3 = detectActivePageFrame(threePages, 2250, 3100);
  assert.equal(p3.pageIndex, 2);
});

test('computeStampPlacementOnPage places seal inside page 3 visible region instead of page 1', () => {
  const page3 = threePages[2];
  const placement = computeStampPlacementOnPage({
    targetPage: page3,
    viewportTopPx: 2300,
    viewportBottomPx: 3000,
    stampWidth: 150,
    stampHeight: 150,
    anchor: null,
  });

  assert.equal(placement.pageNumber, 3);
  assert.ok(placement.y >= page3.top && placement.y + 150 <= page3.top + page3.height);
  assert.ok(placement.y >= 2300 && placement.y + 150 <= 3000);
});

test('computeStampPlacementOnPage uses current-page anchor when provided and cascades colliding stamps', () => {
  const page2 = threePages[1];
  const first = computeStampPlacementOnPage({
    targetPage: page2,
    viewportTopPx: 1200,
    viewportBottomPx: 2000,
    stampWidth: 150,
    stampHeight: 150,
    anchor: { x: 460, y: 1620 },
  });
  assert.equal(first.pageNumber, 2);
  assert.equal(first.x, 460);
  assert.equal(first.y, 1620);

  const second = computeStampPlacementOnPage({
    targetPage: page2,
    viewportTopPx: 1200,
    viewportBottomPx: 2000,
    stampWidth: 150,
    stampHeight: 150,
    anchor: { x: 460, y: 1620 },
    existingStamps: [first],
  });
  assert.equal(second.pageNumber, 2);
  assert.equal(second.x, 480);
  assert.equal(second.y, 1640);
});

test('resolvePageNumberForStamp maps stamp center Y back to 1-indexed page number', () => {
  assert.equal(resolvePageNumberForStamp({ x: 300, y: 400, width: 150, height: 150 }, threePages), 1);
  assert.equal(resolvePageNumberForStamp({ x: 300, y: 1450, width: 150, height: 150 }, threePages), 2);
  assert.equal(resolvePageNumberForStamp({ x: 300, y: 2600, width: 150, height: 150 }, threePages), 3);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import type { Seal } from '../types/index.ts';
import {
  buildVirtualPageFrames,
  generatePagingSealSlices,
  getPagingSliceMetrics,
  normalizeMultiPageFrames,
  realignPagingSealGroup,
  removePagingSealGroup,
  type PageFrame,
} from './pagingSealCore.ts';
import { mapStampToPdfPages, type RenderedPageBox } from './pdfStamperCore.ts';

const MOCK_SEAL: Seal = {
  id: 'seal-company',
  name: '企业官方公章',
  type: 'company',
  imageUrl: 'data:image/png;base64,AAAA',
  securityCode: '1101080088921',
  ownerOrg: '测试企业',
  isTransparent: true,
  defaultWidth: 155,
  defaultHeight: 155,
  authorizedUserIds: ['user-admin'],
  createdBy: 'user-admin',
  createdAt: '2026-01-01',
  usageCount: 0,
  status: 'active',
};

const FOUR_A4_PAGES: PageFrame[] = [0, 1, 2, 3].map((idx) => ({
  pageIndex: idx,
  left: 0,
  top: idx * (1123 + 24),
  width: 794,
  height: 1123,
}));

test('generatePagingSealSlices rejects single-page document cleanly', () => {
  const res = generatePagingSealSlices({
    seal: MOCK_SEAL,
    pages: [FOUR_A4_PAGES[0]],
    placedByUserId: 'user-admin',
    placedByUserName: '张建国',
  });
  assert.equal(res.ok, false);
  assert.equal(res.slices.length, 0);
  assert.ok(res.reason && res.reason.includes('2 页'));
});

test('generatePagingSealSlices partitions 4 pages seamlessly along right edge without undefined Firestore fields', () => {
  const res = generatePagingSealSlices({
    seal: MOCK_SEAL,
    pages: FOUR_A4_PAGES,
    edge: 'right',
    yRatio: 0.5,
    placedByUserId: 'user-admin',
    placedByUserName: '张建国',
  });

  assert.equal(res.ok, true);
  assert.equal(res.totalPages, 4);
  assert.equal(res.slices.length, 4);

  // Sum of slice widths matches seal width & ratios partition [0, 1] contiguously
  const totalSliceWidth = res.slices.reduce((acc, s) => acc + s.width, 0);
  assert.equal(totalSliceWidth, MOCK_SEAL.defaultWidth);

  for (let i = 0; i < 4; i++) {
    const slice = res.slices[i];
    const page = FOUR_A4_PAGES[i];
    // Flush against right edge of its own page
    assert.equal(slice.x + slice.width, page.left + page.width);
    assert.ok(slice.y >= page.top && slice.y + slice.height <= page.top + page.height);
    assert.equal(slice.pagingSliceIndex, i);
    assert.equal(slice.pagingSliceTotal, 4);
    assert.equal(slice.pagingEdge, 'right');
    assert.equal(slice.includeDateStamp, false);
    assert.equal(slice.rotation, 0);

    // Ensure no undefined values (Firestore setDoc requirement)
    for (const [k, v] of Object.entries(slice)) {
      assert.notEqual(v, undefined, `Slice field ${k} must not be undefined`);
    }

    if (i > 0) {
      assert.equal(slice.pagingSliceStartRatio, res.slices[i - 1].pagingSliceEndRatio);
    }
  }
  assert.equal(res.slices[0].pagingSliceStartRatio, 0);
  assert.equal(res.slices[3].pagingSliceEndRatio, 1);
});

test('generatePagingSealSlices maps each slice onto strictly its own single PDF page in mapStampToPdfPages', () => {
  const pdfBoxes: RenderedPageBox[] = FOUR_A4_PAGES.map((p) => ({
    ...p,
    pdfWidthPt: 595.28,
    pdfHeightPt: 841.89,
  }));

  const res = generatePagingSealSlices({
    seal: MOCK_SEAL,
    pages: FOUR_A4_PAGES,
    edge: 'right',
    yRatio: 0.45,
    placedByUserId: 'user-admin',
    placedByUserName: '张建国',
  });

  res.slices.forEach((slice, idx) => {
    const placements = mapStampToPdfPages(
      {
        x: slice.x,
        y: slice.y,
        width: slice.width,
        height: slice.height,
        rotation: slice.rotation,
        opacity: slice.opacity,
      },
      pdfBoxes
    );
    assert.equal(placements.length, 1, `Slice ${idx} must land on strictly 1 PDF page`);
    assert.equal(placements[0].pageIndex, idx);
    // Flush right in PDF points
    assert.ok(Math.abs(placements[0].x + placements[0].width - 595.28) < 1.2);
  });
});

test('realignPagingSealGroup and removePagingSealGroup synchronize & delete the whole group atomically', () => {
  const res = generatePagingSealSlices({
    seal: MOCK_SEAL,
    pages: FOUR_A4_PAGES,
    edge: 'right',
    yRatio: 0.48,
    placedByUserId: 'user-admin',
    placedByUserName: '张建国',
  });

  const regularStamp = {
    ...res.slices[0],
    id: 'regular-stamp-1',
    pagingGroupId: undefined,
    x: 200,
    y: 400,
    width: 155,
    height: 155,
  };

  const combined = [regularStamp, ...res.slices];

  // Switch entire group to left edge & move down to yRatio = 0.75
  const updated = realignPagingSealGroup(combined, res.groupId, FOUR_A4_PAGES, {
    edge: 'left',
    yRatio: 0.75,
    fullWidth: 180,
    fullHeight: 180,
  });

  const groupSlices = updated.filter((s) => s.pagingGroupId === res.groupId);
  assert.equal(groupSlices.length, 4);
  groupSlices.forEach((s, i) => {
    assert.equal(s.x, FOUR_A4_PAGES[i].left);
    assert.equal(s.pagingEdge, 'left');
    assert.equal(s.height, 180);
  });
  // Total slice width sums to new fullWidth = 180
  assert.equal(
    groupSlices.reduce((acc, s) => acc + s.width, 0),
    180
  );

  // Regular stamp untouched
  const keptRegular = updated.find((s) => s.id === 'regular-stamp-1');
  assert.equal(keptRegular?.x, 200);

  // Remove group atomically
  const afterRemove = removePagingSealGroup(updated, res.groupId);
  assert.equal(afterRemove.length, 1);
  assert.equal(afterRemove[0].id, 'regular-stamp-1');
});

test('buildVirtualPageFrames splits continuous HTML height into multiple virtual A4 frames', () => {
  const frames = buildVirtualPageFrames(794, 3369, 1123);
  assert.equal(frames.length, 3);
  assert.equal(frames[0].top, 0);
  assert.equal(frames[1].top, 1123);
  assert.equal(frames[2].top, 2246);
});

test('72px small seal across 13 pages honors exact 72px size and covers all 13 PDF pages completely', () => {
  const smallSeal: Seal = {
    ...MOCK_SEAL,
    id: 'seal-72px',
    defaultWidth: 72,
    defaultHeight: 72,
  };
  const thirteenPages: PageFrame[] = Array.from({ length: 13 }, (_, idx) => ({
    pageIndex: idx,
    left: 0,
    top: idx * (1123 + 24),
    width: 794,
    height: 1123,
  }));
  const pdfBoxes: RenderedPageBox[] = thirteenPages.map((p) => ({
    ...p,
    pdfWidthPt: 595.28,
    pdfHeightPt: 841.89,
  }));

  const res = generatePagingSealSlices({
    seal: smallSeal,
    pages: thirteenPages,
    edge: 'right',
    yRatio: 0.5,
    placedByUserId: 'user-admin',
    placedByUserName: '黄微',
  });

  assert.equal(res.ok, true);
  assert.equal(res.totalPages, 13);
  assert.equal(res.slices.length, 13);

  const totalSliceWidth = res.slices.reduce((acc, s) => acc + s.width, 0);
  assert.ok(
    Math.abs(totalSliceWidth - 72) < 0.25,
    `Expected 13 slice widths to sum to ~72px, got ${totalSliceWidth}`
  );

  res.slices.forEach((slice, idx) => {
    assert.equal(slice.pagingFullWidth, 72);
    assert.equal(slice.pagingFullHeight, 72);
    assert.equal(slice.height, 72);
    assert.equal(slice.pageNumber, idx + 1);
    assert.ok(Math.abs((slice.x + slice.width) - (thirteenPages[idx].left + thirteenPages[idx].width)) < 0.05);

    const metrics = getPagingSliceMetrics(slice, thirteenPages);
    assert.equal(metrics.fullWidth, 72);
    assert.equal(metrics.fullHeight, 72);

    const placements = mapStampToPdfPages(
      {
        x: slice.x,
        y: slice.y,
        width: slice.width,
        height: slice.height,
        rotation: slice.rotation,
        opacity: slice.opacity,
      },
      pdfBoxes
    );
    assert.equal(placements.length, 1, `Slice ${idx + 1} must land on page ${idx + 1}`);
    assert.equal(placements[0].pageIndex, idx);
    assert.ok(Math.abs(placements[0].x + placements[0].width - 595.28) < 1.2);
  });

  // Also test widthOverride: 72 on a standard 155px seal and realigning to 72px
  const overrideRes = generatePagingSealSlices({
    seal: MOCK_SEAL,
    pages: thirteenPages,
    widthOverride: 72,
    heightOverride: 72,
    placedByUserId: 'user-admin',
    placedByUserName: '黄微',
  });
  assert.equal(overrideRes.slices[0].pagingFullWidth, 72);
  const realignedTo52 = realignPagingSealGroup(overrideRes.slices, overrideRes.groupId, thirteenPages, {
    fullWidth: 52,
    fullHeight: 52,
  });
  assert.equal(realignedTo52[0].pagingFullWidth, 52);
  assert.equal(realignedTo52[0].height, 52);
});

test('normalizeMultiPageFrames expands a tall single section or expected 13-page document into 13 frames', () => {
  const singleTallSection: PageFrame[] = [
    { pageIndex: 0, left: 0, top: 0, width: 794, height: 1123 * 13 },
  ];
  const expanded = normalizeMultiPageFrames(singleTallSection, 13);
  assert.equal(expanded.length, 13);
  assert.equal(expanded[0].pageIndex, 0);
  assert.equal(expanded[12].pageIndex, 12);

  // Also verify compact single-frame DOM fallback uses expectedPageCount=13 cleanly
  const compactSingleSection: PageFrame[] = [
    { pageIndex: 0, left: 0, top: 0, width: 794, height: 1123 },
  ];
  const expectedFrames = normalizeMultiPageFrames(compactSingleSection, 13);
  assert.equal(expectedFrames.length, 13);
});

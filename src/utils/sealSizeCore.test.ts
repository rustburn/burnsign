import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampSealDimension,
  pxToMm,
  mmToPx,
  getRecommendedSealSize,
  resizeSealDimensions,
  SEAL_MIN_PX,
  SEAL_MAX_PX,
} from './sealSizeCore';

test('pxToMm and mmToPx round-trip standard physical seal dimensions accurately', () => {
  // 42mm company seal ~= 159px @ 96DPI
  const px42 = mmToPx(42);
  assert.equal(px42, 159);
  assert.ok(Math.abs(pxToMm(px42) - 42) <= 0.2);

  // 22mm legal square seal ~= 83px
  assert.equal(mmToPx(22), 83);
  assert.equal(clampSealDimension(10), SEAL_MIN_PX);
  assert.equal(clampSealDimension(999), SEAL_MAX_PX);
});

test('getRecommendedSealSize respects uploaded image aspect ratio and seal type defaults', () => {
  const oval = getRecommendedSealSize('company', 400, 300);
  assert.equal(oval.width, 155);
  assert.equal(oval.height, 116);

  const personal = getRecommendedSealSize('legal');
  assert.deepEqual(personal, { width: 83, height: 83 });

  const contract = getRecommendedSealSize('contract');
  assert.deepEqual(contract, { width: 151, height: 113 });
});

test('resizeSealDimensions preserves aspect ratio when locked and edits single axis when unlocked', () => {
  const locked = resizeSealDimensions({
    value: 200,
    axis: 'width',
    currentWidth: 150,
    currentHeight: 100,
    aspectRatio: 100 / 150,
    lockAspectRatio: true,
  });
  assert.deepEqual(locked, { width: 200, height: 133 });

  const lockedFromHeight = resizeSealDimensions({
    value: 90,
    axis: 'height',
    currentWidth: 150,
    currentHeight: 100,
    aspectRatio: 100 / 150,
    lockAspectRatio: true,
  });
  assert.deepEqual(lockedFromHeight, { width: 135, height: 90 });

  const unlocked = resizeSealDimensions({
    value: 180,
    axis: 'width',
    currentWidth: 150,
    currentHeight: 100,
    aspectRatio: 100 / 150,
    lockAspectRatio: false,
  });
  assert.deepEqual(unlocked, { width: 180, height: 100 });
});

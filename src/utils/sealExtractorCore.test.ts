import test from 'node:test';
import assert from 'node:assert/strict';
import { extractTransparentSealRgba } from './sealExtractorCore.ts';

function createBuffer(w: number, h: number, r: number, g: number, b: number, a = 255): Uint8ClampedArray {
  const buf = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < buf.length; i += 4) {
    buf[i] = r;
    buf[i + 1] = g;
    buf[i + 2] = b;
    buf[i + 3] = a;
  }
  return buf;
}

function setPixel(buf: Uint8ClampedArray, w: number, x: number, y: number, r: number, g: number, b: number, a = 255) {
  const idx = (y * w + x) * 4;
  buf[idx] = r;
  buf[idx + 1] = g;
  buf[idx + 2] = b;
  buf[idx + 3] = a;
}

test('extractTransparentSealRgba removes A4 white paper & dark contract text and tightly auto-crops red stamp', () => {
  const w = 240;
  const h = 320;
  // Simulate slightly warm/shaded A4 white paper (rgb 246, 243, 238)
  const buf = createBuffer(w, h, 246, 243, 238, 255);

  // Add dark gray/black printed text elsewhere on the A4 sheet
  for (let x = 20; x < 90; x++) {
    for (let y = 30; y < 38; y++) {
      setPixel(buf, w, x, y, 25, 25, 25, 255);
    }
  }

  // Add an isolated 1px corner dust speck that should NOT expand the crop bounding box
  setPixel(buf, w, 5, 5, 210, 40, 40, 255);

  // Draw a 40x40 red official seal cluster around (120..160, 180..220)
  for (let y = 180; y < 220; y++) {
    for (let x = 120; x < 160; x++) {
      setPixel(buf, w, x, y, 205, 28, 32, 255);
    }
  }

  const res = extractTransparentSealRgba(buf, w, h, {
    mode: 'red-ink',
    tolerance: 45,
    boostRed: true,
    autoCrop: true,
    cropPaddingPx: 4,
  });

  // Should crop down tightly from 240x320 to ~48x48 around the seal
  assert.ok(res.width < 60 && res.height < 60, `Expected tight crop, got ${res.width}x${res.height}`);
  assert.ok(res.cropBox.x >= 114 && res.cropBox.y >= 174);

  // Corner of cropped buffer (paper background) must be 100% transparent
  assert.equal(res.data[3], 0);

  // Center of cropped buffer (seal stroke) must be opaque red
  const cx = Math.floor(res.width / 2);
  const cy = Math.floor(res.height / 2);
  const cIdx = (cy * res.width + cx) * 4;
  assert.equal(res.data[cIdx + 3], 255);
  assert.ok(res.data[cIdx] > 190 && res.data[cIdx + 1] < 40);
});

test('extractTransparentSealRgba supports neutral-bg mode for blue/black stamps on white paper', () => {
  const w = 100;
  const h = 100;
  const buf = createBuffer(w, h, 250, 250, 250, 255);

  // Draw a 30x30 blue seal
  for (let y = 35; y < 65; y++) {
    for (let x = 35; x < 65; x++) {
      setPixel(buf, w, x, y, 20, 65, 195, 255);
    }
  }

  const res = extractTransparentSealRgba(buf, w, h, {
    mode: 'neutral-bg',
    tolerance: 45,
    autoCrop: true,
    cropPaddingPx: 2,
  });

  assert.ok(res.width <= 40 && res.height <= 40);
  // Corner is transparent
  assert.equal(res.data[3], 0);
  // Center retains blue ink cleanly
  const cx = Math.floor(res.width / 2);
  const cy = Math.floor(res.height / 2);
  const cIdx = (cy * res.width + cx) * 4;
  assert.equal(res.data[cIdx + 3], 255);
  assert.ok(res.data[cIdx + 2] > 180);
});

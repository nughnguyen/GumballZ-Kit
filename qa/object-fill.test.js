import test from 'node:test';
import assert from 'node:assert/strict';
import { fillMask } from '../src/engines/object-fill.js';

function scene(width, height, background, painted) {
  const data = new Uint8ClampedArray(width * height * 4);
  const mask = new Uint8ClampedArray(data.length);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 4;
      data.set(background(x, y), p);
      if (painted(x, y)) mask[p + 3] = 255;
    }
  const clean = data.slice();
  for (let p = 0; p < data.length; p += 4) if (mask[p + 3]) data.set([183, 32, 14, 255], p);
  const before = data.slice();
  fillMask({ width, height, data }, mask);
  for (let p = 0; p < data.length; p++) {
    if (!mask[(p & ~3) + 3] && data[p] !== before[p]) assert.fail('Changed unpainted byte ' + p);
  }
  return { data, mask, clean };
}

for (const diameter of [7, 70, 90, 150, 500]) {
  test('restores a sloped desk under a ' + diameter + ' px brush without altering adjacent objects', () => {
    const r = diameter / 2,
      mid = r + 65,
      size = diameter + 130;
    const { data, mask, clean } = scene(
      size,
      size,
      (x, y) => {
        if (x < 18 || y < 18 || x >= size - 18 || y >= size - 18) return [14, 22, 93, 255];
        return [170 + x * 0.1, 180 + y * 0.08, 210 + (x - y) * 0.06, 255];
      },
      (x, y) => Math.hypot(x - mid, y - mid) <= r,
    );
    let worst = 0;
    for (let i = 0; i < data.length; i += 4)
      if (mask[i + 3]) {
        for (let c = 0; c < 4; c++) worst = Math.max(worst, Math.abs(data[i + c] - clean[i + c]));
      }
    assert.ok(worst <= 1, 'gradient error ' + worst);
  });
}

test('a shadow touching a rectangular mask cannot propagate a dark stripe', () => {
  const { data } = scene(
    300,
    300,
    (x, y) => (x === 74 && y >= 110 && y < 160 ? [42, 23, 10, 255] : [239, 238, 235, 255]),
    (x, y) => x >= 75 && x < 225 && y >= 75 && y < 225,
  );
  for (let y = 90; y < 210; y++) for (let x = 90; x < 210; x++) assert.ok(data[4 * (y * 300 + x)] >= 238);
});

test('grain retains local variation in both axes without repeating edge pixels across the center', () => {
  const { data } = scene(
    420,
    300,
    (x, y) => {
      const grain = 8 * Math.sin(0.53 * x - 1.13 * y);
      return [125 + grain, 96 + grain, 72 + grain, 255];
    },
    (x, y) => Math.abs(x - 210) < 45 && Math.abs(y - 150) < 45,
  );
  for (const step of [1, 420]) {
    let contrast = 0;
    for (let y = 120; y < 180; y++)
      for (let x = 180; x < 240; x++) {
        const i = 420 * y + x;
        contrast += Math.abs(data[i * 4] - data[(i + step) * 4]);
      }
    assert.ok(contrast / 3600 > 1);
  }
});

test('disconnected edge masks sample their own backgrounds, including alpha', () => {
  const { data, clean } = scene(
    140,
    90,
    (x) => (x < 70 ? [32, 64, 96, 123] : [221, 143, 17, 255]),
    (x, y) => (x < 28 && y < 25) || (x > 109 && y > 65),
  );
  assert.deepEqual(data, clean);
});
test('rejects empty and fully painted masks', () => {
  for (const alpha of [0, 255])
    assert.throws(
      () =>
        fillMask({ width: 4, height: 4, data: new Uint8ClampedArray(64) }, new Uint8ClampedArray(64).fill(alpha)),
      /uncovered/,
    );
});

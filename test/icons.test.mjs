import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import zlib from 'node:zlib';
import { icons, icoOf, pngOf } from '../web/icons.mjs';

const mark = fs.readFileSync(new URL('../web/src/logo.svg', import.meta.url), 'utf8');
/** The colour at a point of a PNG written by pngOf: one IDAT, no row filters. */
const pixel = (png, x, y) => {
  const size = png.readUInt32BE(16);
  const raw = zlib.inflateSync(png.subarray(41, 41 + png.readUInt32BE(33)));
  return [...raw.subarray(y * (size * 4 + 1) + 1 + x * 4).subarray(0, 4)];
};

test('icons: every one is drawn from the one mark', () => {
  const files = icons(mark);
  assert.deepEqual(Object.keys(files), ['icon.svg', 'favicon.ico', 'apple-touch-icon.png']);
  assert.equal(files['icon.svg'], mark);
  const ico = files['favicon.ico'];
  assert.deepEqual([ico.readUInt16LE(2), ico.readUInt16LE(4), ico[6], ico[22]], [1, 2, 16, 32]);
  const at = ico.readUInt32LE(6 + 16 + 12);
  assert.equal(ico.subarray(at + 1, at + 4).toString(), 'PNG');
  assert.equal(ico.length, at + ico.readUInt32LE(6 + 16 + 8));
  assert.equal(files['apple-touch-icon.png'].readUInt32BE(16), 180);
});

test('icons: circles, rings and what lies behind them', () => {
  const svg =
    '<svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="20" fill="none" stroke="#ff0000" stroke-width="8"/></svg>';
  const png = pngOf(svg, 64);
  assert.deepEqual(pixel(png, 12, 32), [255, 0, 0, 255]);
  assert.equal(pixel(png, 32, 32)[3], 0);
  assert.deepEqual(pixel(pngOf(svg, 64, { back: '#0000ff' }), 0, 0), [0, 0, 255, 255]);
  assert.equal(icoOf([png]).readUInt16LE(4), 1);
});

test('icons: a shape they cannot draw stops the build instead of going missing', () => {
  assert.throws(() => pngOf('<svg viewBox="0 0 64 64"><path d="M0 0"/></svg>', 16), /<path>/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { encodePng } from '../src/png.js';

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) {
      crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function adler32(bytes) {
  let a = 1;
  let b = 0;
  for (const byte of bytes) {
    a = (a + byte) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

function u32(bytes, offset) {
  return ((bytes[offset] << 24) | (bytes[offset + 1] << 16) |
    (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0;
}

function parseChunks(png) {
  assert.deepEqual([...png.subarray(0, 8)], SIGNATURE);
  const chunks = [];
  let pos = 8;
  while (pos < png.length) {
    const length = u32(png, pos);
    const type = String.fromCharCode(...png.subarray(pos + 4, pos + 8));
    const data = png.subarray(pos + 8, pos + 8 + length);
    const crc = u32(png, pos + 8 + length);
    assert.equal(crc, crc32(png.subarray(pos + 4, pos + 8 + length)), `${type} CRC`);
    chunks.push({ type, data });
    pos += 12 + length;
  }
  assert.equal(pos, png.length, 'exact chunk coverage');
  return chunks;
}

function decodeZlib(data) {
  assert.equal(data[0], 0x78);
  assert.equal(data[1], 0x01);
  let pos = 2;
  const parts = [];
  for (;;) {
    const header = data[pos++];
    assert.equal(header & 0x06, 0, 'stored block');
    const len = data[pos] | (data[pos + 1] << 8);
    const nlen = data[pos + 2] | (data[pos + 3] << 8);
    pos += 4;
    assert.equal(nlen, (~len) & 0xffff, 'NLEN');
    parts.push(data.subarray(pos, pos + len));
    pos += len;
    if (header & 1) break;
  }
  assert.equal(pos + 4, data.length);
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  assert.equal(u32(data, pos), adler32(out), 'Adler32');
  return out;
}

function decodePng(width, height, png) {
  const chunks = parseChunks(png);
  assert.deepEqual(chunks.map((c) => c.type), ['IHDR', 'IDAT', 'IEND']);
  const ihdr = chunks[0].data;
  assert.equal(ihdr.length, 13);
  assert.equal(u32(ihdr, 0), width);
  assert.equal(u32(ihdr, 4), height);
  assert.deepEqual([...ihdr.subarray(8)], [8, 6, 0, 0, 0]);
  assert.equal(chunks[2].data.length, 0);

  const raw = decodeZlib(chunks[1].data);
  assert.equal(raw.length, height * (width * 4 + 1));
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    assert.equal(raw[y * (width * 4 + 1)], 0, `filter byte row ${y}`);
    rgba.set(raw.subarray(y * (width * 4 + 1) + 1, (y + 1) * (width * 4 + 1)), y * width * 4);
  }
  return rgba;
}

test('encodes PNG signature and chunk structure', () => {
  const png = encodePng(1, 1, new Uint8Array([1, 2, 3, 4]));
  const chunks = parseChunks(png);
  assert.deepEqual(chunks.map((c) => c.type), ['IHDR', 'IDAT', 'IEND']);
  assert.equal(chunks[0].data.length, 13);
});

test('round-trips 1x1', () => {
  const rgba = new Uint8Array([10, 20, 30, 40]);
  assert.deepEqual(decodePng(1, 1, encodePng(1, 1, rgba)), rgba);
});

test('round-trips 3x2 pattern', () => {
  const rgba = new Uint8Array(3 * 2 * 4);
  for (let i = 0; i < rgba.length; i++) rgba[i] = (i * 37 + 11) & 0xff;
  assert.deepEqual(decodePng(3, 2, encodePng(3, 2, rgba)), rgba);
});

test('round-trips 200x200 across multiple stored deflate blocks', () => {
  const width = 200;
  const height = 200;
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < rgba.length; i++) rgba[i] = (i * 131 + 7) & 0xff;
  const png = encodePng(width, height, rgba);
  const chunks = parseChunks(png);
  assert.equal(chunks.filter((c) => c.type === 'IDAT').length, 1);
  assert.ok(chunks[1].data.length > 65535 * 2);
  assert.deepEqual(decodePng(width, height, png), rgba);
});

test('accepts Uint8ClampedArray', () => {
  const rgba = new Uint8ClampedArray([255, 0, 128, 255, 1, 2, 3, 4]);
  assert.deepEqual(decodePng(2, 1, encodePng(2, 1, rgba)), new Uint8Array(rgba));
});

test('validates dimensions and rgba length', () => {
  assert.throws(() => encodePng(0, 1, new Uint8Array(0)), RangeError);
  assert.throws(() => encodePng(1, -1, new Uint8Array(0)), RangeError);
  assert.throws(() => encodePng(1.5, 1, new Uint8Array(8)), TypeError);
  assert.throws(() => encodePng('2', 1, new Uint8Array(8)), TypeError);
  assert.throws(() => encodePng(NaN, 1, new Uint8Array(4)), TypeError);
  assert.throws(() => encodePng(1, 1, [1, 2, 3, 4]), TypeError);
  assert.throws(() => encodePng(2, 2, new Uint8Array(15)), RangeError);
  assert.throws(() => encodePng(1, 1, new Uint8Array(5)), RangeError);
});

test('is deterministic', () => {
  const rgba = new Uint8Array(16 * 16 * 4);
  for (let i = 0; i < rgba.length; i++) rgba[i] = i & 0xff;
  assert.deepEqual(encodePng(16, 16, rgba), encodePng(16, 16, rgba));
});

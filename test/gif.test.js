import assert from "node:assert/strict";
import test from "node:test";

import { encodeGif } from "../src/gif.js";

function lzwDecode(minCodeSize, data, pixelCount) {
  const clear = 1 << minCodeSize;
  const eoi = clear + 1;
  let codeSize;
  let dict;
  const reset = () => {
    dict = [];
    for (let i = 0; i < clear; i++) dict.push([i]);
    dict.push(null, null);
    codeSize = minCodeSize + 1;
  };
  reset();

  let bitPos = 0;
  const readCode = () => {
    let code = 0;
    for (let i = 0; i < codeSize; i++) {
      const byte = data[bitPos >> 3];
      if (byte === undefined) throw new Error("unexpected end of LZW data");
      code |= ((byte >> (bitPos & 7)) & 1) << i;
      bitPos++;
    }
    return code;
  };

  const out = [];
  let prev = null;
  let clearCount = 0;
  let maxCodeSize = codeSize;
  let sawEoi = false;
  while (true) {
    const code = readCode();
    if (code === clear) {
      clearCount++;
      reset();
      prev = null;
      continue;
    }
    if (code === eoi) {
      sawEoi = true;
      break;
    }
    let entry;
    if (code < dict.length && dict[code]) entry = dict[code];
    else if (code === dict.length && prev) entry = prev.concat(prev[0]);
    else throw new Error(`invalid LZW code ${code}`);
    for (const v of entry) out.push(v);
    if (prev && dict.length < 4096) {
      dict.push(prev.concat(entry[0]));
      if (dict.length === (1 << codeSize) && codeSize < 12) {
        codeSize++;
        if (codeSize > maxCodeSize) maxCodeSize = codeSize;
      }
    }
    prev = entry;
  }
  assert.ok(sawEoi, "LZW stream must end with EOI");
  assert.equal(out.length, pixelCount);
  return { pixels: Uint8Array.from(out), clearCount, maxCodeSize };
}

function readSubBlocks(bytes, pos) {
  const chunks = [];
  while (true) {
    const len = bytes[pos++];
    if (len === 0) break;
    assert.ok(len <= 255);
    chunks.push(bytes.subarray(pos, pos + len));
    pos += len;
  }
  return { data: Uint8Array.from(chunks.flatMap((c) => [...c])), pos };
}

function parseGif(bytes) {
  const u16 = (p) => bytes[p] | (bytes[p + 1] << 8);
  const ascii = (p, n) => String.fromCharCode(...bytes.subarray(p, p + n));
  assert.equal(ascii(0, 6), "GIF89a");
  const width = u16(6);
  const height = u16(8);
  const packed = bytes[10];
  assert.equal(packed & 0x80, 0x80);
  assert.equal(packed & 0x07, 7);
  assert.equal(bytes[11], 0);
  assert.equal(bytes[12], 0);

  const palette = [];
  for (let i = 0; i < 256; i++) {
    const p = 13 + i * 3;
    palette.push([bytes[p], bytes[p + 1], bytes[p + 2]]);
  }
  let pos = 13 + 256 * 3;
  const frames = [];
  let loop = null;
  let gce = null;

  while (true) {
    const marker = bytes[pos++];
    if (marker === 0x3b) break;
    if (marker === 0x21) {
      const label = bytes[pos++];
      if (label === 0xff) {
        const size = bytes[pos++];
        const id = ascii(pos, size);
        pos += size;
        const { data, pos: next } = readSubBlocks(bytes, pos);
        pos = next;
        if (id === "NETSCAPE2.0") {
          assert.equal(data[0], 1);
          loop = data[1] | (data[2] << 8);
        }
      } else if (label === 0xf9) {
        assert.equal(bytes[pos++], 4);
        const gcePacked = bytes[pos++];
        gce = {
          disposal: (gcePacked >> 2) & 7,
          transparent: (gcePacked & 1) === 1,
          delay: u16(pos),
        };
        pos += 2;
        assert.equal(bytes[pos++], 0); // transparent index
        assert.equal(bytes[pos++], 0); // block terminator
      } else {
        throw new Error(`unexpected extension ${label}`);
      }
    } else if (marker === 0x2c) {
      assert.equal(u16(pos), 0);
      assert.equal(u16(pos + 2), 0);
      assert.equal(u16(pos + 4), width);
      assert.equal(u16(pos + 6), height);
      assert.equal(bytes[pos + 8], 0); // no local table, not interlaced
      pos += 9;
      const minCodeSize = bytes[pos++];
      const { data, pos: next } = readSubBlocks(bytes, pos);
      pos = next;
      const decoded = lzwDecode(minCodeSize, data, width * height);
      frames.push({ ...gce, ...decoded, minCodeSize });
      gce = null;
    } else {
      throw new Error(`unexpected marker 0x${marker.toString(16)} at ${pos - 1}`);
    }
  }
  assert.equal(pos, bytes.length, "trailing bytes after trailer");
  return { width, height, palette, frames, loop };
}

function makePrng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) & 0xff;
  };
}

test("single-pixel single-frame round-trips", () => {
  const palette = [[10, 20, 30]];
  const bytes = encodeGif({
    width: 1,
    height: 1,
    palette,
    frames: [Uint8Array.from([0])],
    delayMs: 100,
    loop: 3,
  });
  const gif = parseGif(bytes);
  assert.equal(gif.width, 1);
  assert.equal(gif.height, 1);
  assert.equal(gif.loop, 3);
  assert.deepEqual(gif.palette[0], [10, 20, 30]);
  assert.deepEqual(gif.palette[1], [0, 0, 0]);
  assert.equal(gif.palette.length, 256);
  assert.equal(gif.frames.length, 1);
  assert.equal(gif.frames[0].delay, 10);
  assert.equal(gif.frames[0].disposal, 1);
  assert.equal(gif.frames[0].transparent, false);
  assert.deepEqual([...gif.frames[0].pixels], [0]);
  assert.equal(bytes.at(-1), 0x3b);
});

test("multi-frame round-trips with palette, delays and loop=0", () => {
  const palette = Array.from({ length: 16 }, (_, i) => [i * 16, 255 - i * 16, i]);
  const width = 5;
  const height = 3;
  const frames = [
    Uint8Array.from({ length: 15 }, (_, i) => i % 16),
    Uint8Array.from({ length: 15 }, (_, i) => (15 - i) % 16),
  ];
  const bytes = encodeGif({ width, height, palette, frames, delayMs: 75 });
  const gif = parseGif(bytes);
  assert.equal(gif.loop, 0);
  assert.equal(gif.frames.length, 2);
  for (let i = 0; i < 2; i++) {
    assert.equal(gif.frames[i].delay, 8);
    assert.equal(gif.frames[i].disposal, 1);
    assert.deepEqual([...gif.frames[i].pixels], [...frames[i]]);
  }
  for (let i = 0; i < palette.length; i++) {
    assert.deepEqual(gif.palette[i], palette[i]);
  }
  assert.deepEqual(gif.palette[16], [0, 0, 0]);
});

test("64x64 pseudorandom frame round-trips and grows code width", () => {
  const palette = Array.from({ length: 256 }, (_, i) => [i, (i * 3) & 0xff, 255 - i]);
  const next = makePrng(12345);
  const frame = Uint8Array.from({ length: 64 * 64 }, () => next());
  const bytes = encodeGif({ width: 64, height: 64, palette, frames: [frame], delayMs: 40 });
  const gif = parseGif(bytes);
  assert.equal(gif.width, 64);
  assert.equal(gif.height, 64);
  assert.deepEqual([...gif.frames[0].pixels], [...frame]);
  assert.equal(gif.frames[0].minCodeSize, 8);
  assert.ok(gif.frames[0].maxCodeSize > 9, "expected LZW code width to grow");
});

test("large 128x128 pseudorandom frame triggers LZW dictionary reset", () => {
  const palette = Array.from({ length: 256 }, (_, i) => [i, i, i]);
  const next = makePrng(0xdecafbad);
  const frame = Uint8Array.from({ length: 128 * 128 }, () => next());
  const bytes = encodeGif({ width: 128, height: 128, palette, frames: [frame], delayMs: 100 });
  const gif = parseGif(bytes);
  assert.deepEqual([...gif.frames[0].pixels], [...frame]);
  assert.ok(gif.frames[0].clearCount >= 2, `expected dictionary reset, got ${gif.frames[0].clearCount} clears`);
});

test("output is deterministic", () => {
  const palette = [[0, 0, 0], [255, 255, 255]];
  const frames = [Uint8Array.from({ length: 16 }, (_, i) => i & 1)];
  const args = { width: 4, height: 4, palette, frames, delayMs: 50, loop: 2 };
  assert.deepEqual(encodeGif(args), encodeGif(args));
});

test("validates inputs", () => {
  const base = {
    width: 2,
    height: 1,
    palette: [[0, 0, 0], [255, 255, 255]],
    frames: [Uint8Array.from([0, 1])],
    delayMs: 100,
  };
  assert.throws(() => encodeGif({ ...base, width: 0 }));
  assert.throws(() => encodeGif({ ...base, width: 1.5 }));
  assert.throws(() => encodeGif({ ...base, height: -1 }));
  assert.throws(() => encodeGif({ ...base, frames: [] }));
  assert.throws(() => encodeGif({ ...base, frames: [Uint8Array.from([0])] }));
  assert.throws(() => encodeGif({ ...base, frames: [Uint8Array.from([0, 2])] }));
  assert.throws(() => encodeGif({ ...base, palette: [] }));
  assert.throws(() =>
    encodeGif({ ...base, palette: Array.from({ length: 257 }, () => [0, 0, 0]) })
  );
  assert.throws(() => encodeGif({ ...base, palette: [[0, 0]] }));
  assert.throws(() => encodeGif({ ...base, palette: [[256, 0, 0]] }));
  assert.throws(() => encodeGif({ ...base, palette: [[-1, 0, 0]] }));
  assert.throws(() => encodeGif({ ...base, palette: [[1.5, 0, 0]] }));
  assert.throws(() => encodeGif({ ...base, frames: [[0, 1]] }));
  assert.throws(() => encodeGif({ ...base, delayMs: -1 }));
  assert.throws(() => encodeGif({ ...base, delayMs: NaN }));
  assert.throws(() => encodeGif({ ...base, loop: -1 }));
});

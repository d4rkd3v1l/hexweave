import assert from "node:assert/strict";
import test from "node:test";

import { decodeGif } from "../src/gif-decode.js";
import { encodeGif } from "../src/gif.js";

function lzwEncode(pixels, minCodeSize) {
  const clear = 1 << minCodeSize;
  const eoi = clear + 1;
  const out = [];
  let bits = 0;
  let bitCount = 0;
  let codeSize = minCodeSize + 1;
  let nextCode = eoi + 1;
  let dict = new Map();

  const emit = (code) => {
    bits |= code << bitCount;
    bitCount += codeSize;
    while (bitCount >= 8) {
      out.push(bits & 0xff);
      bits >>>= 8;
      bitCount -= 8;
    }
  };

  emit(clear);
  let prefix = pixels[0];
  for (let i = 1; i < pixels.length; i++) {
    const k = pixels[i];
    const key = prefix * 256 + k;
    const found = dict.get(key);
    if (found !== undefined) {
      prefix = found;
      continue;
    }
    emit(prefix);
    if (nextCode < 4096) {
      dict.set(key, nextCode++);
      // Same one-code lag as the encoder in src/gif.js.
      if (nextCode > (1 << codeSize) && codeSize < 12) codeSize++;
    } else {
      emit(clear);
      dict = new Map();
      nextCode = eoi + 1;
      codeSize = minCodeSize + 1;
    }
    prefix = k;
  }
  emit(prefix);
  emit(eoi);
  if (bitCount > 0) out.push(bits & 0xff);
  return out;
}

function randomBytes(length, seed) {
  let state = seed >>> 0;
  return Uint8Array.from({ length }, () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state & 0xff;
  });
}

function interlaceOrder(pixels, width, height) {
  const out = new Uint8Array(width * height);
  let at = 0;
  for (const [start, step] of [[0, 8], [4, 8], [2, 4], [1, 2]]) {
    for (let y = start; y < height; y += step) {
      for (let x = 0; x < width; x++) out[at++] = pixels[y * width + x];
    }
  }
  return out;
}

function makeGif({ width, height, gct, images = [], loop, version = "GIF89a", comment }) {
  const bytes = [];
  const u16 = (value) => bytes.push(value & 0xff, (value >> 8) & 0xff);
  const tableBits = (table) => {
    const bits = Math.log2(table.length) - 1;
    assert.ok(Number.isInteger(bits) && bits >= 0 && bits <= 7, "table size must be a power of two");
    return bits;
  };

  for (const ch of version) bytes.push(ch.charCodeAt(0));
  u16(width);
  u16(height);
  if (gct) {
    bytes.push(0x80 | 0x70 | tableBits(gct), 0, 0);
    for (const [r, g, b] of gct) bytes.push(r, g, b);
  } else {
    bytes.push(0, 0, 0);
  }

  if (comment) {
    bytes.push(0x21, 0xfe);
    const chars = [...comment].map((ch) => ch.charCodeAt(0));
    for (let i = 0; i < chars.length; i += 255) {
      const chunk = chars.slice(i, i + 255);
      bytes.push(chunk.length, ...chunk);
    }
    bytes.push(0);
  }

  if (loop !== undefined) {
    bytes.push(0x21, 0xff, 0x0b);
    for (const ch of "NETSCAPE2.0") bytes.push(ch.charCodeAt(0));
    bytes.push(0x03, 0x01);
    u16(loop);
    bytes.push(0);
  }

  for (const image of images) {
    if (image.gce) {
      const { disposal = 0, delayCs = 0, transparentIndex } = image.gce;
      const packed =
        ((disposal & 0x07) << 2) | (transparentIndex === undefined ? 0 : 1);
      bytes.push(0x21, 0xf9, 0x04, packed);
      u16(delayCs);
      bytes.push(transparentIndex ?? 0, 0);
    }
    bytes.push(0x2c);
    u16(image.left ?? 0);
    u16(image.top ?? 0);
    u16(image.width);
    u16(image.height);
    let packed = 0;
    if (image.lct) packed |= 0x80 | tableBits(image.lct);
    if (image.interlace) packed |= 0x40;
    bytes.push(packed);
    if (image.lct) {
      for (const [r, g, b] of image.lct) bytes.push(r, g, b);
    }

    const minCodeSize = image.minCodeSize ?? 2;
    bytes.push(minCodeSize);
    const source = image.interlace
      ? interlaceOrder(image.pixels, image.width, image.height)
      : image.pixels;
    const data = image.data ?? lzwEncode(source, minCodeSize);
    for (let i = 0; i < data.length; i += 255) {
      const end = Math.min(i + 255, data.length);
      bytes.push(end - i, ...data.slice(i, end));
    }
    bytes.push(0);
  }

  bytes.push(0x3b);
  return Uint8Array.from(bytes);
}

test("single frame round-trips from encodeGif", () => {
  const palette = [
    [10, 20, 30],
    [40, 50, 60],
    [70, 80, 90],
    [100, 110, 120],
  ];
  const pixels = Uint8Array.from([0, 1, 2, 3, 3, 2]);
  const bytes = encodeGif({
    width: 3,
    height: 2,
    palette,
    frames: [pixels],
    delayMs: 50,
    loop: 2,
  });

  const gif = decodeGif(bytes);
  assert.equal(gif.width, 3);
  assert.equal(gif.height, 2);
  assert.equal(gif.loop, 2);
  assert.equal(gif.frames.length, 1);
  assert.equal(gif.frames[0].delayMs, 50);
  assert.ok(gif.frames[0].rgba instanceof Uint8ClampedArray);
  assert.equal(gif.frames[0].rgba.length, 3 * 2 * 4);
  assert.deepEqual([...gif.frames[0].rgba], [
    10, 20, 30, 255,
    40, 50, 60, 255,
    70, 80, 90, 255,
    100, 110, 120, 255,
    100, 110, 120, 255,
    70, 80, 90, 255,
  ]);

  // Array and ArrayBuffer inputs are accepted too.
  assert.deepEqual(decodeGif(Array.from(bytes)).frames[0].rgba, gif.frames[0].rgba);
  assert.deepEqual(decodeGif(bytes.buffer).frames[0].rgba, gif.frames[0].rgba);
});

test("multi-frame animation round-trips with loop and delays", () => {
  const palette = Array.from({ length: 8 }, (_, i) => [i * 30, 255 - i * 30, i * 10]);
  const width = 4;
  const height = 2;
  const frames = [
    Uint8Array.from({ length: 8 }, (_, i) => i % 8),
    Uint8Array.from({ length: 8 }, (_, i) => (7 - i) % 8),
    Uint8Array.from({ length: 8 }, () => 3),
  ];
  const bytes = encodeGif({ width, height, palette, frames, delayMs: 120, loop: 0 });

  const gif = decodeGif(bytes);
  assert.equal(gif.width, width);
  assert.equal(gif.height, height);
  assert.equal(gif.loop, 0);
  assert.equal(gif.frames.length, frames.length);
  for (let f = 0; f < frames.length; f++) {
    assert.equal(gif.frames[f].delayMs, 120);
    const expected = [];
    for (const index of frames[f]) expected.push(...palette[index], 255);
    assert.deepEqual([...gif.frames[f].rgba], expected);
  }
});

test("decodes a large frame through LZW code growth and dictionary resets", () => {
  const palette = Array.from({ length: 256 }, (_, i) => [i, (i * 3) & 0xff, 255 - i]);
  const width = 128;
  const height = 128;
  const pixels = randomBytes(width * height, 0xdecafbad);
  const bytes = encodeGif({ width, height, palette, frames: [pixels], delayMs: 40 });

  const out = decodeGif(bytes);
  const expected = new Uint8ClampedArray(pixels.length * 4);
  for (let i = 0; i < pixels.length; i++) {
    const color = palette[pixels[i]];
    expected[i * 4] = color[0];
    expected[i * 4 + 1] = color[1];
    expected[i * 4 + 2] = color[2];
    expected[i * 4 + 3] = 255;
  }
  assert.deepEqual(out.frames[0].rgba, expected);
});

test("decodes a 2-bit image through LZW code growth", () => {
  const gct = [
    [0, 0, 0],
    [255, 0, 0],
    [0, 255, 0],
    [0, 0, 255],
  ];
  const width = 32;
  const height = 32;
  const pixels = Uint8Array.from(randomBytes(width * height, 12345), (v) => v & 3);
  const gif = makeGif({
    width,
    height,
    gct,
    images: [{ width, height, pixels, minCodeSize: 2 }],
  });

  const out = decodeGif(gif);
  const expected = new Uint8ClampedArray(pixels.length * 4);
  for (let i = 0; i < pixels.length; i++) {
    const color = gct[pixels[i]];
    expected[i * 4] = color[0];
    expected[i * 4 + 1] = color[1];
    expected[i * 4 + 2] = color[2];
    expected[i * 4 + 3] = 255;
  }
  assert.deepEqual(out.frames[0].rgba, expected);
});

test("transparency leaves underlying pixels untouched", () => {
  const gct = [
    [255, 0, 0],
    [0, 255, 0],
    [0, 0, 255],
    [0, 0, 0],
  ];
  const gif = makeGif({
    width: 2,
    height: 1,
    gct,
    images: [
      {
        width: 2,
        height: 1,
        pixels: Uint8Array.from([1, 1]),
        gce: { disposal: 1, delayCs: 10 },
      },
      {
        width: 2,
        height: 1,
        pixels: Uint8Array.from([0, 2]),
        gce: { disposal: 1, delayCs: 0, transparentIndex: 0 },
      },
    ],
  });

  const out = decodeGif(gif);
  assert.equal(out.frames.length, 2);
  assert.equal(out.frames[0].delayMs, 100);
  assert.equal(out.frames[1].delayMs, 0);
  assert.deepEqual([...out.frames[0].rgba], [
    0, 255, 0, 255,
    0, 255, 0, 255,
  ]);
  // Index 0 is transparent, so x=0 keeps the green from the previous frame.
  assert.deepEqual([...out.frames[1].rgba], [
    0, 255, 0, 255,
    0, 0, 255, 255,
  ]);
});

test("disposal 2 clears the previous frame rectangle", () => {
  const gct = [
    [255, 0, 0],
    [0, 255, 0],
    [0, 0, 255],
    [255, 255, 255],
  ];
  const gif = makeGif({
    width: 3,
    height: 1,
    gct,
    comment: "ignored comment",
    images: [
      {
        width: 3,
        height: 1,
        pixels: Uint8Array.from([1, 1, 1]),
        gce: { disposal: 2, delayCs: 5 },
      },
      {
        width: 1,
        height: 1,
        left: 1,
        pixels: Uint8Array.from([2]),
        gce: { disposal: 1, delayCs: 0 },
      },
    ],
  });

  const out = decodeGif(gif);
  assert.deepEqual([...out.frames[0].rgba], [
    0, 255, 0, 255,
    0, 255, 0, 255,
    0, 255, 0, 255,
  ]);
  // The whole previous rectangle is cleared, then blue is drawn at x=1.
  assert.deepEqual([...out.frames[1].rgba], [
    0, 0, 0, 0,
    0, 0, 255, 255,
    0, 0, 0, 0,
  ]);
  assert.equal(out.frames[0].delayMs, 50);
  assert.equal(out.frames[1].delayMs, 0);
});

test("disposal 3 restores the previous canvas", () => {
  const gct = [
    [255, 0, 0],
    [0, 255, 0],
    [0, 0, 255],
    [255, 255, 255],
  ];
  const gif = makeGif({
    width: 2,
    height: 1,
    gct,
    images: [
      {
        width: 2,
        height: 1,
        pixels: Uint8Array.from([1, 1]),
        gce: { disposal: 1, delayCs: 0 },
      },
      {
        width: 1,
        height: 1,
        left: 0,
        pixels: Uint8Array.from([2]),
        gce: { disposal: 3, delayCs: 0 },
      },
      {
        width: 1,
        height: 1,
        left: 1,
        pixels: Uint8Array.from([0]),
        gce: { disposal: 1, delayCs: 0 },
      },
    ],
  });

  const out = decodeGif(gif);
  assert.equal(out.frames.length, 3);
  assert.deepEqual([...out.frames[1].rgba], [
    0, 0, 255, 255,
    0, 255, 0, 255,
  ]);
  // Frame 2 is disposed by restoring the green/green canvas, then red is drawn.
  assert.deepEqual([...out.frames[2].rgba], [
    0, 255, 0, 255,
    255, 0, 0, 255,
  ]);
});

test("decodes interlaced images in pass order", () => {
  const gct = [
    [0, 0, 0],
    [255, 0, 0],
    [0, 255, 0],
    [0, 0, 255],
  ];
  const width = 3;
  const height = 5;
  const pixels = Uint8Array.from({ length: width * height }, (_, i) => i % 4);
  const gif = makeGif({
    width,
    height,
    gct,
    images: [
      {
        width,
        height,
        pixels,
        interlace: true,
        gce: { disposal: 1, delayCs: 7 },
      },
    ],
  });

  const out = decodeGif(gif);
  const expected = [];
  for (const index of pixels) expected.push(...gct[index], 255);
  assert.deepEqual([...out.frames[0].rgba], expected);
  assert.equal(out.frames[0].delayMs, 70);
});

test("supports GIF87a, local color tables and missing extensions", () => {
  const gct = [
    [9, 9, 9],
    [8, 8, 8],
    [7, 7, 7],
    [6, 6, 6],
  ];
  const lct = [
    [255, 0, 0],
    [0, 255, 0],
    [0, 0, 255],
    [255, 255, 255],
  ];
  const gif = makeGif({
    width: 2,
    height: 2,
    gct,
    version: "GIF87a",
    images: [
      {
        width: 2,
        height: 2,
        pixels: Uint8Array.from([0, 1, 2, 3]),
        lct,
      },
    ],
  });

  const out = decodeGif(gif);
  assert.equal(out.loop, -1);
  assert.equal(out.frames.length, 1);
  assert.equal(out.frames[0].delayMs, 0);
  assert.deepEqual([...out.frames[0].rgba], [
    255, 0, 0, 255,
    0, 255, 0, 255,
    0, 0, 255, 255,
    255, 255, 255, 255,
  ]);
});

test("rejects invalid, truncated and malformed input", () => {
  const palette = [
    [0, 0, 0],
    [255, 255, 255],
  ];
  const good = encodeGif({
    width: 2,
    height: 2,
    palette,
    frames: [Uint8Array.from([0, 1, 1, 0])],
    delayMs: 50,
  });

  assert.throws(() => decodeGif(new Uint8Array(0)), /GIF/);
  assert.throws(() => decodeGif("GIF89a"), TypeError);
  assert.throws(() => decodeGif([0, 256]), TypeError);

  const badSignature = good.slice();
  badSignature[0] = 0x42;
  assert.throws(() => decodeGif(badSignature), /GIF87a/);

  assert.throws(() => decodeGif(good.subarray(0, 10)), /end of GIF data/);
  assert.throws(
    () => decodeGif(good.subarray(0, good.length - 5)),
    /end of GIF data|truncated LZW/,
  );

  assert.throws(
    () => decodeGif(makeGif({ width: 1, height: 1, gct: palette })),
    /no frames/,
  );

  const badLzw = makeGif({
    width: 1,
    height: 1,
    gct: palette,
    images: [
      {
        width: 1,
        height: 1,
        pixels: Uint8Array.from([0]),
        data: [0x7c, 0x01],
      },
    ],
  });
  assert.throws(() => decodeGif(badLzw), /LZW/);

  const huge = makeGif({ width: 65535, height: 65535, gct: palette });
  assert.throws(() => decodeGif(huge), /8M/);
  const tooBig = makeGif({ width: 3000, height: 3000, gct: palette });
  assert.throws(() => decodeGif(tooBig), /8M/);
});

test("enforces the frame limit while decoding", () => {
  const palette = [[0, 0, 0], [255, 255, 255]];
  const bytes = encodeGif({
    width: 1,
    height: 1,
    palette,
    frames: [Uint8Array.of(0), Uint8Array.of(1)],
    delayMs: 100,
  });
  assert.equal(decodeGif(bytes, { maxFrames: 2 }).frames.length, 2);
  assert.throws(() => decodeGif(bytes, { maxFrames: 1 }), /more than 1 frames/);
});

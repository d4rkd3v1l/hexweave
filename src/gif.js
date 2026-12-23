/**
 * Self-contained animated GIF89a encoder (256-color global palette, no dithering).
 */

function u16(bytes, value) {
  bytes.push(value & 0xff, (value >> 8) & 0xff);
}

function lzwEncode(pixels) {
  const CLEAR = 256;
  const EOI = 257;
  const out = [];
  let bits = 0;
  let bitCount = 0;

  const emit = (code, size) => {
    bits |= code << bitCount;
    bitCount += size;
    while (bitCount >= 8) {
      out.push(bits & 0xff);
      bits >>>= 8;
      bitCount -= 8;
    }
  };

  let dict = new Map();
  let nextCode = 258;
  let codeSize = 9;
  emit(CLEAR, codeSize);

  let prefix = pixels[0];
  for (let i = 1; i < pixels.length; i++) {
    const k = pixels[i];
    const key = prefix * 256 + k;
    const found = dict.get(key);
    if (found !== undefined) {
      prefix = found;
      continue;
    }
    emit(prefix, codeSize);
    if (nextCode < 4096) {
      dict.set(key, nextCode++);
      // The decoder's table lags the encoder by one code, so bump after crossing the boundary.
      if (nextCode > 1 << codeSize && codeSize < 12) codeSize++;
    } else {
      emit(CLEAR, codeSize);
      dict = new Map();
      nextCode = 258;
      codeSize = 9;
    }
    prefix = k;
  }
  emit(prefix, codeSize);
  emit(EOI, codeSize);
  if (bitCount > 0) out.push(bits & 0xff);
  return out;
}

export function encodeGif({ width, height, palette, frames, delayMs, loop = 0 }) {
  if (!Number.isInteger(width) || width <= 0 || width > 65535) {
    throw new RangeError("width must be a positive integer <= 65535");
  }
  if (!Number.isInteger(height) || height <= 0 || height > 65535) {
    throw new RangeError("height must be a positive integer <= 65535");
  }
  if (!Array.isArray(palette) || palette.length < 1 || palette.length > 256) {
    throw new RangeError("palette must have 1..256 entries");
  }
  palette.forEach((entry, i) => {
    if (
      !Array.isArray(entry) ||
      entry.length !== 3 ||
      entry.some((v) => !Number.isInteger(v) || v < 0 || v > 255)
    ) {
      throw new RangeError(`palette[${i}] must be [r, g, b] with 0..255 integers`);
    }
  });
  if (!Array.isArray(frames) || frames.length === 0) {
    throw new RangeError("frames must be a non-empty array");
  }
  const pixelCount = width * height;
  frames.forEach((frame, i) => {
    if (!(frame instanceof Uint8Array)) {
      throw new TypeError(`frames[${i}] must be a Uint8Array`);
    }
    if (frame.length !== pixelCount) {
      throw new RangeError(`frames[${i}] must have ${pixelCount} pixels`);
    }
    for (let p = 0; p < pixelCount; p++) {
      const v = frame[p];
      if (!Number.isInteger(v) || v < 0 || v >= palette.length) {
        throw new RangeError(`frames[${i}][${p}] is outside palette range`);
      }
    }
  });
  if (!Number.isFinite(delayMs) || delayMs < 0) {
    throw new RangeError("delayMs must be a non-negative finite number");
  }
  const centiseconds = Math.max(1, Math.round(delayMs / 10));
  if (centiseconds > 65535) throw new RangeError("delayMs is too large");
  if (!Number.isInteger(loop) || loop < 0 || loop > 65535) {
    throw new RangeError("loop must be an integer in 0..65535");
  }

  const bytes = [];
  // Header
  for (const ch of "GIF89a") bytes.push(ch.charCodeAt(0));
  // Logical screen descriptor: global color table, 8-bit color resolution, 256 entries
  u16(bytes, width);
  u16(bytes, height);
  bytes.push(0xf7, 0, 0);
  // Global color table, zero-padded to 256 entries
  for (let i = 0; i < 256; i++) {
    const entry = palette[i];
    if (entry) bytes.push(entry[0], entry[1], entry[2]);
    else bytes.push(0, 0, 0);
  }
  // NETSCAPE2.0 looping extension
  bytes.push(0x21, 0xff, 0x0b);
  for (const ch of "NETSCAPE2.0") bytes.push(ch.charCodeAt(0));
  bytes.push(0x03, 0x01);
  u16(bytes, loop);
  bytes.push(0);

  for (const frame of frames) {
    // Graphic control extension: disposal 1, no transparency
    bytes.push(0x21, 0xf9, 0x04, 0x04);
    u16(bytes, centiseconds);
    bytes.push(0x00, 0x00);
    // Image descriptor: full frame, no local color table, not interlaced
    bytes.push(0x2c);
    u16(bytes, 0);
    u16(bytes, 0);
    u16(bytes, width);
    u16(bytes, height);
    bytes.push(0x00);
    // Image data
    bytes.push(8);
    const data = lzwEncode(frame);
    for (let i = 0; i < data.length; i += 255) {
      const end = Math.min(i + 255, data.length);
      bytes.push(end - i);
      for (let j = i; j < end; j++) bytes.push(data[j]);
    }
    bytes.push(0);
  }
  bytes.push(0x3b);
  return Uint8Array.from(bytes);
}

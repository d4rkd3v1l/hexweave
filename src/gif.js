/**
 * Self-contained animated GIF89a encoder (256-color global palette, no dithering).
 */

function createByteWriter(initialCapacity = 4096) {
  let bytes = new Uint8Array(initialCapacity);
  let length = 0;
  const ensure = (count) => {
    if (length + count <= bytes.length) return;
    let size = bytes.length;
    while (size < length + count) size *= 2;
    const next = new Uint8Array(size);
    next.set(bytes.subarray(0, length));
    bytes = next;
  };
  return {
    byte(value) {
      ensure(1);
      bytes[length++] = value & 0xff;
    },
    u16(value) {
      ensure(2);
      bytes[length++] = value & 0xff;
      bytes[length++] = (value >> 8) & 0xff;
    },
    write(source) {
      ensure(source.length);
      bytes.set(source, length);
      length += source.length;
    },
    done() {
      return bytes.slice(0, length);
    },
  };
}

function lzwEncode(pixels) {
  const CLEAR = 256;
  const EOI = 257;
  const out = createByteWriter(Math.max(1024, pixels.length));
  let bits = 0;
  let bitCount = 0;

  const emit = (code, size) => {
    bits |= code << bitCount;
    bitCount += size;
    while (bitCount >= 8) {
      out.byte(bits & 0xff);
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
  if (bitCount > 0) out.byte(bits & 0xff);
  return out.done();
}

function validateFrame(frame, pixelCount, paletteLength, index) {
  if (!(frame instanceof Uint8Array)) {
    throw new TypeError(`frames[${index}] must be a Uint8Array`);
  }
  if (frame.length !== pixelCount) {
    throw new RangeError(`frames[${index}] must have ${pixelCount} pixels`);
  }
  for (let p = 0; p < pixelCount; p++) {
    const v = frame[p];
    if (!Number.isInteger(v) || v < 0 || v >= paletteLength) {
      throw new RangeError(`frames[${index}][${p}] is outside palette range`);
    }
  }
}

function writeHeader(out, width, height, palette, loop) {
  for (const ch of "GIF89a") out.byte(ch.charCodeAt(0));
  // Logical screen descriptor: global color table, 8-bit color resolution, 256 entries
  out.u16(width);
  out.u16(height);
  out.byte(0xf7);
  out.byte(0);
  out.byte(0);
  // Global color table, zero-padded to 256 entries
  for (let i = 0; i < 256; i++) {
    const entry = palette[i];
    if (entry) out.write(Uint8Array.of(entry[0], entry[1], entry[2]));
    else out.write(Uint8Array.of(0, 0, 0));
  }
  // NETSCAPE2.0 looping extension
  out.write(Uint8Array.of(0x21, 0xff, 0x0b));
  for (const ch of "NETSCAPE2.0") out.byte(ch.charCodeAt(0));
  out.write(Uint8Array.of(0x03, 0x01));
  out.u16(loop);
  out.byte(0);
}

function writeFrame(out, frame, width, height, centiseconds) {
  // Graphic control extension: disposal 1, no transparency
  out.write(Uint8Array.of(0x21, 0xf9, 0x04, 0x04));
  out.u16(centiseconds);
  out.write(Uint8Array.of(0x00, 0x00));
  // Image descriptor: full frame, no local color table, not interlaced
  out.byte(0x2c);
  out.u16(0);
  out.u16(0);
  out.u16(width);
  out.u16(height);
  out.byte(0);
  // Image data
  out.byte(8);
  const data = lzwEncode(frame);
  for (let i = 0; i < data.length; i += 255) {
    const end = Math.min(i + 255, data.length);
    out.byte(end - i);
    out.write(data.subarray(i, end));
  }
  out.byte(0);
}

export function encodeGif({
  width,
  height,
  palette,
  frames,
  frameCount,
  getFrame,
  delayMs,
  loop = 0,
}) {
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
  const lazy = typeof getFrame === "function";
  const count = lazy ? frameCount : frames?.length;
  if (!Number.isInteger(count) || count <= 0) {
    throw new RangeError("frames must be a non-empty array");
  }
  if (!lazy && !Array.isArray(frames)) {
    throw new RangeError("frames must be a non-empty array");
  }
  if (!Number.isFinite(delayMs) || delayMs < 0) {
    throw new RangeError("delayMs must be a non-negative finite number");
  }
  const centiseconds = Math.max(1, Math.round(delayMs / 10));
  if (centiseconds > 65535) throw new RangeError("delayMs is too large");
  if (!Number.isInteger(loop) || loop < 0 || loop > 65535) {
    throw new RangeError("loop must be an integer in 0..65535");
  }
  const pixelCount = width * height;
  const out = createByteWriter(4096);
  writeHeader(out, width, height, palette, loop);
  for (let i = 0; i < count; i++) {
    const frame = lazy ? getFrame(i) : frames[i];
    validateFrame(frame, pixelCount, palette.length, i);
    writeFrame(out, frame, width, height, centiseconds);
  }
  out.byte(0x3b);
  return out.done();
}

/**
 * Small, dependency-free GIF87a/GIF89a decoder.
 *
 * Frames are composited onto a transparent canvas and returned as full-size
 * RGBA buffers, so callers can sample them without tracking frame rectangles.
 * Disposal 2 clears the previous frame's rectangle to transparent black;
 * disposal 3 restores the canvas from before the previous frame was drawn.
 */

const MAX_PIXELS = 8_000_000;
const INTERLACE_PASSES = [
  [0, 8],
  [4, 8],
  [2, 4],
  [1, 2],
];

function toBytes(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (Array.isArray(input)) {
    const out = new Uint8Array(input.length);
    for (let i = 0; i < input.length; i++) {
      const value = input[i];
      if (!Number.isInteger(value) || value < 0 || value > 255) {
        throw new TypeError("input array must contain integers in 0..255");
      }
      out[i] = value;
    }
    return out;
  }
  throw new TypeError("input must be a Uint8Array, ArrayBuffer, or byte array");
}

function createReader(bytes) {
  let pos = 0;
  const need = (count) => {
    if (pos + count > bytes.length) throw new Error("unexpected end of GIF data");
  };
  return {
    byte() {
      need(1);
      return bytes[pos++];
    },
    u16() {
      need(2);
      const value = bytes[pos] | (bytes[pos + 1] << 8);
      pos += 2;
      return value;
    },
    bytes(count) {
      need(count);
      const value = bytes.subarray(pos, pos + count);
      pos += count;
      return value;
    },
    skip(count) {
      need(count);
      pos += count;
    },
    subBlocks() {
      const chunks = [];
      let total = 0;
      while (true) {
        need(1);
        const length = bytes[pos++];
        if (length === 0) break;
        need(length);
        chunks.push(bytes.subarray(pos, pos + length));
        total += length;
        pos += length;
      }
      if (chunks.length === 1) return chunks[0];
      const out = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        out.set(chunk, offset);
        offset += chunk.length;
      }
      return out;
    },
  };
}

function clearRect(canvas, width, height, rect) {
  const x0 = Math.max(0, rect.left);
  const x1 = Math.min(width, rect.left + rect.width);
  const y0 = Math.max(0, rect.top);
  const y1 = Math.min(height, rect.top + rect.height);
  if (x0 >= x1 || y0 >= y1) return;
  for (let y = y0; y < y1; y++) {
    const start = (y * width + x0) * 4;
    canvas.fill(0, start, start + (x1 - x0) * 4);
  }
}

function decodeLzw(minCodeSize, data, pixelCount) {
  const clear = 1 << minCodeSize;
  const eoi = clear + 1;
  const prefix = new Int32Array(4096);
  const suffix = new Uint8Array(4096);
  const stack = new Uint8Array(4096);
  const pixels = new Uint8Array(pixelCount);

  let codeSize;
  let nextCode;
  const reset = () => {
    for (let i = 0; i < clear; i++) {
      prefix[i] = -1;
      suffix[i] = i;
    }
    codeSize = minCodeSize + 1;
    nextCode = eoi + 1;
  };
  reset();

  let bitBuffer = 0;
  let bitCount = 0;
  let dataPos = 0;
  const readCode = () => {
    while (bitCount < codeSize) {
      if (dataPos >= data.length) throw new Error("truncated LZW data");
      bitBuffer |= data[dataPos++] << bitCount;
      bitCount += 8;
    }
    const code = bitBuffer & ((1 << codeSize) - 1);
    bitBuffer >>>= codeSize;
    bitCount -= codeSize;
    return code;
  };

  let previous = -1;
  let first = 0;
  let outPos = 0;

  while (true) {
    let code = readCode();
    if (code === clear) {
      reset();
      previous = -1;
      continue;
    }
    if (code === eoi) break;

    const inCode = code;
    let sp = 0;
    if (code >= nextCode) {
      // The only legal forward reference is "previous entry + its first byte".
      if (code > nextCode || previous < 0) throw new Error("invalid LZW code");
      stack[sp++] = first;
      code = previous;
    }
    while (code >= clear) {
      if (code >= nextCode || sp >= stack.length) {
        throw new Error("invalid LZW dictionary reference");
      }
      stack[sp++] = suffix[code];
      code = prefix[code];
    }
    if (sp >= stack.length) throw new Error("invalid LZW sequence");
    first = code;
    stack[sp++] = first;
    for (let i = sp - 1; i >= 0; i--) {
      if (outPos >= pixelCount) throw new Error("too much LZW image data");
      pixels[outPos++] = stack[i];
    }
    if (previous >= 0 && nextCode < 4096) {
      prefix[nextCode] = previous;
      suffix[nextCode] = first;
      nextCode++;
      // The decoder's table lags the encoder by one entry.
      if (nextCode === (1 << codeSize) && codeSize < 12) codeSize++;
    }
    previous = inCode;
  }

  if (outPos !== pixelCount) {
    throw new Error(`LZW data produced ${outPos} of ${pixelCount} pixels`);
  }
  return pixels;
}

/**
 * Decode an animated GIF into composited RGBA frames.
 *
 * @param {Uint8Array|ArrayBuffer|Array<number>} input
 * @returns {{ width: number, height: number, loop: number, frames: Array<{ rgba: Uint8ClampedArray, delayMs: number }> }}
 *   `width`/`height` are the logical screen size. `loop` is the NETSCAPE2.0
 *   loop count (0 = forever); GIFs without that extension return -1 (play
 *   once). Each `rgba` is a full `width * height * 4` composite. `delayMs` is
 *   the delay in milliseconds (centiseconds * 10); missing delays are 0.
 */
export function decodeGif(input, { maxFrames = 600 } = {}) {
  if (!Number.isInteger(maxFrames) || maxFrames <= 0) {
    throw new Error("GIF frame limit must be a positive integer");
  }
  const bytes = toBytes(input);
  const r = createReader(bytes);

  const signature = String.fromCharCode(...r.bytes(6));
  if (signature !== "GIF87a" && signature !== "GIF89a") {
    throw new Error("not a GIF87a/GIF89a file");
  }

  const width = r.u16();
  const height = r.u16();
  if (width === 0 || height === 0) {
    throw new Error("GIF has zero logical screen dimensions");
  }
  if (width * height > MAX_PIXELS) {
    throw new Error("GIF dimensions exceed the 8M pixel limit");
  }

  const packed = r.byte();
  r.byte(); // background color index
  r.byte(); // pixel aspect ratio

  const gctEntries = packed & 0x80 ? 1 << ((packed & 0x07) + 1) : 0;
  const gct = gctEntries ? r.bytes(gctEntries * 3) : null;

  const canvas = new Uint8ClampedArray(width * height * 4);
  const frames = [];
  let workPixels = 0;
  let loop = -1;
  let gce = null;
  let disposal = 0;
  let disposalRect = null;
  let restore = null;

  while (true) {
    const marker = r.byte();
    if (marker === 0x3b) break;

    if (marker === 0x21) {
      const label = r.byte();
      if (label === 0xf9) {
        const size = r.byte();
        if (size !== 4) throw new Error("malformed graphic control extension");
        const flags = r.byte();
        const delayCs = r.u16();
        const transparentIndex = r.byte();
        if (r.byte() !== 0) throw new Error("malformed graphic control extension");
        gce = {
          disposal: (flags >> 2) & 0x07,
          transparentIndex: flags & 0x01 ? transparentIndex : -1,
          delayMs: delayCs * 10,
        };
      } else if (label === 0xff) {
        const size = r.byte();
        const id = String.fromCharCode(...r.bytes(size));
        const data = r.subBlocks();
        if (
          (id === "NETSCAPE2.0" || id === "ANIMEXTS1.0") &&
          loop < 0 &&
          data.length >= 3 &&
          data[0] === 1
        ) {
          loop = data[1] | (data[2] << 8);
        }
      } else if (label === 0x01) {
        // Plain text: a fixed 12-byte header followed by sub-blocks.
        const size = r.byte();
        r.skip(size);
        r.subBlocks();
      } else {
        // Comment and unknown extensions are sub-block sequences.
        r.subBlocks();
      }
      continue;
    }

    if (marker !== 0x2c) {
      throw new Error(`unexpected GIF block 0x${marker.toString(16)}`);
    }

    const left = r.u16();
    const top = r.u16();
    const imageWidth = r.u16();
    const imageHeight = r.u16();
    if (imageWidth === 0 || imageHeight === 0) {
      throw new Error("GIF image has zero dimensions");
    }
    const imagePixels = imageWidth * imageHeight;
    if (imagePixels > MAX_PIXELS) {
      throw new Error("GIF image exceeds the 8M pixel limit");
    }
    if (frames.length >= maxFrames) {
      throw new Error(`GIF has more than ${maxFrames} frames`);
    }
    if (workPixels + imagePixels > MAX_PIXELS) {
      throw new Error("GIF animation exceeds the 8M pixel frame budget");
    }
    workPixels += imagePixels;

    const imagePacked = r.byte();
    const lctEntries = imagePacked & 0x80 ? 1 << ((imagePacked & 0x07) + 1) : 0;
    const lct = lctEntries ? r.bytes(lctEntries * 3) : null;
    const table = lct || gct;
    if (!table) throw new Error("GIF image has no color table");

    const minCodeSize = r.byte();
    if (minCodeSize < 2 || minCodeSize > 8) {
      throw new Error("invalid LZW minimum code size");
    }
    const indices = decodeLzw(minCodeSize, r.subBlocks(), imagePixels);

    // Apply the previous frame's disposal before drawing this frame.
    if (disposal === 2 && disposalRect) {
      clearRect(canvas, width, height, disposalRect);
    } else if (disposal === 3 && restore) {
      canvas.set(restore);
      restore = null;
    }
    if (gce && gce.disposal === 3) restore = canvas.slice();

    const transparent = gce ? gce.transparentIndex : -1;
    const interlaced = (imagePacked & 0x40) !== 0;
    let source = 0;
    const drawRow = (y) => {
      const canvasY = top + y;
      if (canvasY >= height) {
        source += imageWidth;
        return;
      }
      for (let x = 0; x < imageWidth; x++, source++) {
        const canvasX = left + x;
        if (canvasX >= width) continue;
        const index = indices[source];
        if (index === transparent) continue;
        if (index * 3 + 2 >= table.length) {
          throw new Error("color index outside the color table");
        }
        const to = (canvasY * width + canvasX) * 4;
        const from = index * 3;
        canvas[to] = table[from];
        canvas[to + 1] = table[from + 1];
        canvas[to + 2] = table[from + 2];
        canvas[to + 3] = 255;
      }
    };
    if (interlaced) {
      for (const [start, step] of INTERLACE_PASSES) {
        for (let y = start; y < imageHeight; y += step) drawRow(y);
      }
    } else {
      for (let y = 0; y < imageHeight; y++) drawRow(y);
    }

    if ((frames.length + 1) * width * height > MAX_PIXELS) {
      throw new Error("GIF animation exceeds the 8M pixel frame budget");
    }
    frames.push({ rgba: canvas.slice(), delayMs: gce ? gce.delayMs : 0 });
    disposal = gce ? gce.disposal : 0;
    disposalRect = { left, top, width: imageWidth, height: imageHeight };
    gce = null;
  }

  if (frames.length === 0) throw new Error("GIF contains no frames");
  return { width, height, loop, frames };
}

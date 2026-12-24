import assert from "node:assert/strict";
import test from "node:test";

import { getLed } from "../src/frame.js";
import { sampleImageToFrame } from "../src/sampling.js";

function led(index, x, y) {
  return { index, string: null, positionInString: null, x, y };
}

function pixelImage(width, height, pixel) {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b, a = 255] = pixel(x, y);
      data.set([r, g, b, a], (y * width + x) * 4);
    }
  }
  return { width, height, data };
}

// 2x2 corners with deliberately shuffled hardware indices and array order.
const QUADRANTS = [led(2, 0, 0), led(0, 10, 0), led(3, 0, 10), led(1, 10, 10)];

// Two columns by three rows; top and bottom rows sit outside a fit letterbox.
const BAND = [led(4, 0, 0), led(1, 10, 0), led(5, 0, 5), led(0, 10, 5), led(3, 0, 10), led(2, 10, 10)];

test("stretch maps a 2x2 colour quadrant image onto corner LEDs by hardware index", () => {
  const image = pixelImage(2, 2, (x, y) => {
    if (x === 0 && y === 0) return [255, 0, 0];
    if (x === 1 && y === 0) return [0, 255, 0];
    if (x === 0 && y === 1) return [0, 0, 255];
    return [255, 255, 255];
  });

  const frame = sampleImageToFrame(QUADRANTS, image, { fit: "stretch" });

  assert.equal(frame.length, 12);
  assert.deepEqual(getLed(frame, 2), [255, 0, 0]);
  assert.deepEqual(getLed(frame, 0), [0, 255, 0]);
  assert.deepEqual(getLed(frame, 3), [0, 0, 255]);
  assert.deepEqual(getLed(frame, 1), [255, 255, 255]);
});

test("fit letterboxes a wide image and keeps its aspect ratio", () => {
  const image = pixelImage(4, 2, (x) => (x < 2 ? [255, 0, 0] : [0, 255, 0]));

  const frame = sampleImageToFrame(BAND, image, { fit: "fit", background: [1, 2, 3] });

  // A 2:1 image in a square bounds draws a centred 10x5 band, so the top and
  // bottom LED rows fall outside the image.
  assert.deepEqual(getLed(frame, 4), [1, 2, 3]);
  assert.deepEqual(getLed(frame, 1), [1, 2, 3]);
  assert.deepEqual(getLed(frame, 3), [1, 2, 3]);
  assert.deepEqual(getLed(frame, 2), [1, 2, 3]);
  // The centre row is inside the band and keeps the left/right image colours.
  assert.deepEqual(getLed(frame, 5), [255, 0, 0]);
  assert.deepEqual(getLed(frame, 0), [0, 255, 0]);
});

test("fill covers the full height and crops a wide image's sides", () => {
  // Outer columns are black; fill crops them away and blends the inner colours.
  const image = pixelImage(4, 2, (x) => {
    if (x === 1) return [255, 0, 0];
    if (x === 2) return [0, 255, 0];
    return [0, 0, 0];
  });

  const frame = sampleImageToFrame(BAND, image, { fit: "fill", background: [1, 2, 3] });

  // Every row is coloured, including top and bottom (no letterbox).
  for (const index of [4, 1, 5, 0, 3, 2]) {
    assert.notDeepEqual(getLed(frame, index), [1, 2, 3]);
  }
  // Visible source columns are the inner red and green ones, not the black edges.
  for (const index of [4, 5, 3]) assert.deepEqual(getLed(frame, index), [128, 0, 0]);
  for (const index of [1, 0, 2]) assert.deepEqual(getLed(frame, index), [0, 128, 0]);
});

test("downscaled rasters keep the source aspect ratio for placement", () => {
  const rows = [0, 4, 5, 6, 10];
  const leds = rows.flatMap((y, row) => [led(row * 2, 0, y), led(row * 2 + 1, 10, y)]);
  const raster = pixelImage(2, 1, () => [255, 255, 255]);
  const frame = sampleImageToFrame(leds, raster, {
    fit: "fit",
    sample: "nearest",
    background: [0, 0, 0],
    sourceWidth: 20,
    sourceHeight: 1,
  });

  // The 20:1 source is a half-unit-tall band centred at y=5, so only that row is lit.
  for (let row = 0; row < rows.length; row++) {
    const expected = rows[row] === 5 ? [255, 255, 255] : [0, 0, 0];
    assert.deepEqual(getLed(frame, row * 2), expected);
    assert.deepEqual(getLed(frame, row * 2 + 1), expected);
  }
});

test("nearest and bilinear differ across a two-pixel split", () => {
  const leds = [led(0, 0, 0), led(1, 10, 0), led(2, 0, 10), led(3, 10, 10), led(4, 5, 5)];
  const image = pixelImage(2, 1, (x) => (x === 0 ? [0, 0, 0] : [255, 0, 0]));

  const nearest = sampleImageToFrame(leds, image, { fit: "stretch", sample: "nearest" });
  const bilinear = sampleImageToFrame(leds, image, { fit: "stretch", sample: "bilinear" });

  assert.deepEqual(getLed(nearest, 4), [255, 0, 0]);
  assert.deepEqual(getLed(bilinear, 4), [128, 0, 0]);
  assert.deepEqual(getLed(nearest, 0), [0, 0, 0]);
  assert.deepEqual(getLed(bilinear, 3), [255, 0, 0]);
});

test("sampled alpha composites over the background", () => {
  const image = pixelImage(1, 1, () => [100, 50, 0, 128]);
  const frame = sampleImageToFrame([led(0, 0, 0)], image, { background: [10, 20, 30] });
  assert.deepEqual(getLed(frame, 0), [55, 35, 15]);

  const transparent = pixelImage(1, 1, () => [100, 50, 0, 0]);
  const clear = sampleImageToFrame([led(0, 0, 0)], transparent, { background: [10, 20, 30] });
  assert.deepEqual(getLed(clear, 0), [10, 20, 30]);
});

test("bilinear sampling composites transparency before interpolating", () => {
  const leds = [led(0, 0, 0), led(1, 10, 0), led(2, 5, 0)];
  const image = pixelImage(2, 1, (x) =>
    x === 0 ? [255, 255, 255, 255] : [0, 0, 0, 0],
  );
  const frame = sampleImageToFrame(leds, image, {
    fit: "stretch",
    sample: "bilinear",
    background: [0, 0, 0],
  });
  // Halfway between opaque white and transparent black is 50% white, not 25%.
  assert.deepEqual(getLed(frame, 2), [128, 128, 128]);
});

test("degenerate geometry samples the image centre without NaN", () => {
  const single = sampleImageToFrame(
    [led(0, 3, 7)],
    pixelImage(1, 1, () => [12, 34, 56]),
  );
  assert.deepEqual(getLed(single, 0), [12, 34, 56]);

  const line = [led(0, 0, 0), led(1, 5, 0), led(2, 10, 0)];
  const image = pixelImage(2, 1, (x) => (x === 0 ? [0, 0, 0] : [255, 0, 0]));
  const frame = sampleImageToFrame(line, image, { fit: "stretch" });

  assert.deepEqual(getLed(frame, 0), [0, 0, 0]);
  assert.deepEqual(getLed(frame, 1), [128, 0, 0]);
  assert.deepEqual(getLed(frame, 2), [255, 0, 0]);
  for (const value of frame) {
    assert.ok(Number.isFinite(value) && value >= 0 && value <= 255);
  }
});

test("invalid image, options and LEDs throw concise errors", () => {
  const image = pixelImage(1, 1, () => [0, 0, 0]);

  assert.throws(
    () => sampleImageToFrame([led(0, 0, 0)], { width: 0, height: 1, data: new Uint8Array(0) }),
    /width and height/,
  );
  assert.throws(
    () => sampleImageToFrame([led(0, 0, 0)], { width: 1.5, height: 1, data: new Uint8Array(6) }),
    /width and height/,
  );
  assert.throws(
    () => sampleImageToFrame([led(0, 0, 0)], { width: 2, height: 2, data: new Uint8Array(3) }),
    /image\.data length/,
  );
  assert.throws(() => sampleImageToFrame([led(0, 0, 0)], image, { fit: "bogus" }), /Invalid fit/);
  assert.throws(
    () => sampleImageToFrame([led(0, 0, 0)], image, { sample: "bogus" }),
    /Invalid sample/,
  );
  assert.throws(
    () => sampleImageToFrame([led(0, 0, 0)], image, { background: [0, 0] }),
    /background/,
  );
  assert.throws(
    () => sampleImageToFrame([led(0, 0, 0)], image, { sourceWidth: 0 }),
    /sourceWidth/,
  );
  assert.throws(() => sampleImageToFrame([led(9, 0, 0)], image), /Invalid LED hardware index/);
});

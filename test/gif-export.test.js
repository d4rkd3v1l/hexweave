import assert from "node:assert/strict";
import test from "node:test";

import { createFrame, setLed } from "../src/frame.js";
import { matrix480Geometry } from "../src/geometry.js";
import {
  GIF_PALETTE,
  encodeAnimationGif,
  paletteIndex,
  renderGifPixels,
} from "../src/gif-export.js";

test("fixed palette is a 6x6x6 color cube", () => {
  assert.equal(GIF_PALETTE.length, 216);
  assert.deepEqual(GIF_PALETTE[0], [0, 0, 0]);
  assert.equal(paletteIndex(0, 0, 0), 0);
  assert.equal(paletteIndex(255, 255, 255), 215);
  assert.deepEqual(GIF_PALETTE[paletteIndex(123, 45, 200)], [102, 51, 204]);
});

test("GIF raster fills each pixel with its nearest LED color", () => {
  const geometry = {
    name: "two-leds",
    leds: [
      { index: 0, string: null, positionInString: null, x: 0, y: 0 },
      { index: 1, string: null, positionInString: null, x: 10, y: 0 },
    ],
  };
  const frame = createFrame(2);
  setLed(frame, 0, [255, 0, 0]);
  setLed(frame, 1, [0, 0, 255]);

  const { width, height, pixels } = renderGifPixels(geometry, [frame], { maxSize: 2 });
  assert.equal(width, 2);
  assert.equal(height, 2);
  assert.deepEqual([...pixels[0]], [180, 5, 180, 5]);
});

test("animation GIF is a GIF89a with the rendered dimensions", () => {
  const geometry = matrix480Geometry();
  const first = createFrame(480);
  const second = createFrame(480);
  setLed(first, 0, [255, 0, 0]);
  setLed(second, 479, [0, 255, 0]);

  const { bytes, width, height, frameCount } = encodeAnimationGif(
    [first, second],
    geometry,
    { fps: 10, maxSize: 48 },
  );
  assert.equal(frameCount, 2);
  assert.deepEqual([...bytes.slice(0, 6)], [...Buffer.from("GIF89a")]);
  assert.equal(bytes[6] | (bytes[7] << 8), width);
  assert.equal(bytes[8] | (bytes[9] << 8), height);
  assert.ok(bytes.length > 800);
});

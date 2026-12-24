import assert from "node:assert/strict";
import test from "node:test";

import { createFrame, setLed } from "../src/frame.js";
import { matrix480Geometry } from "../src/geometry.js";
import { frameToPng } from "../src/png-export.js";
import { buildCellMap, fitRasterSize, rasterizeFrame } from "../src/raster.js";

test("raster size follows the geometry aspect ratio", () => {
  const geometry = matrix480Geometry();
  const { width, height } = fitRasterSize(geometry.leds, 240);
  assert.equal(width, 240);
  assert.equal(height, 240);
});

test("cell map and raster assign each pixel to its nearest LED", () => {
  const geometry = {
    name: "two-leds",
    leds: [
      { index: 0, string: null, positionInString: null, x: 0, y: 0 },
      { index: 1, string: null, positionInString: null, x: 10, y: 0 },
    ],
  };
  const cellMap = buildCellMap(geometry.leds, 2, 2);
  assert.deepEqual([...cellMap], [0, 1, 0, 1]);
  assert.equal(buildCellMap(geometry.leds, 2, 2), cellMap);
  assert.notEqual(buildCellMap(geometry.leds, 2, 1), cellMap);

  const frame = createFrame(2);
  setLed(frame, 0, [255, 0, 0]);
  setLed(frame, 1, [0, 0, 255]);
  const { width, height, rgba } = rasterizeFrame(geometry, frame, { maxSize: 2 });
  assert.equal(width, 2);
  assert.equal(height, 2);
  assert.deepEqual([...rgba.slice(0, 4)], [255, 0, 0, 255]);
  assert.deepEqual([...rgba.slice(4, 8)], [0, 0, 255, 255]);
});

test("PNG export has the PNG signature and raster dimensions", () => {
  const geometry = matrix480Geometry();
  const frame = createFrame(480);
  setLed(frame, 0, [255, 0, 0]);
  const { bytes, width, height } = frameToPng(frame, geometry, { maxSize: 48 });
  assert.deepEqual([...bytes.slice(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  assert.equal(view.getUint32(16), width);
  assert.equal(view.getUint32(20), height);
  assert.equal(width, 48);
  assert.equal(height, 48);
});

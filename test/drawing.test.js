import assert from "node:assert/strict";
import test from "node:test";

import {
  DEFAULT_PALETTE,
  MAX_PALETTE_COLORS,
  addPaletteColor,
  fillConnectedRegion,
  ledsAlongLine,
  ledsInBox,
  removePaletteColor,
  sanitizePalette,
} from "../src/drawing.js";
import { createFrame, getLed, setLed } from "../src/frame.js";
import { matrix480Geometry } from "../src/geometry.js";
import { computeView } from "../src/render.js";

const geometry = matrix480Geometry();
const view = computeView(geometry.leds, 900, 900);

test("vertical line along one string selects only that string's LEDs", () => {
  // String 0: indices 0..19, same x.
  assert.deepEqual(ledsAlongLine(geometry, view, 0, 1), [0, 1]);
  assert.deepEqual(ledsAlongLine(geometry, view, 3, 4), [3, 4]);
});

test("horizontal line across staggered columns includes the equidistant middle LEDs", () => {
  // Index 0 (x=55, y≈112.05) to 40 (x=45, y≈112.05): column x=50 sits half a pitch away.
  assert.deepEqual(ledsAlongLine(geometry, view, 0, 40), [0, 38, 39, 40]);
});

test("line endpoints can be reversed or identical and invalid indices throw", () => {
  assert.deepEqual(ledsAlongLine(geometry, view, 40, 0), [0, 38, 39, 40]);
  assert.deepEqual(ledsAlongLine(geometry, view, 7, 7), [7]);
  assert.throws(() => ledsAlongLine(geometry, view, 0, 999), /endpoints/);
  assert.throws(() => ledsAlongLine(geometry, view, -1, 0), /endpoints/);
});

test("box selects every LED inside the two corner positions", () => {
  // LED 0 is at x=55, y≈112.05; LED 42 is at x=45, y≈100.26.
  assert.deepEqual(ledsInBox(geometry, 0, 42), [0, 1, 2, 37, 38, 40, 41, 42]);
  assert.deepEqual(ledsInBox(geometry, 42, 0), [0, 1, 2, 37, 38, 40, 41, 42]);
  assert.deepEqual(ledsInBox(geometry, 7, 7), [7]);
  assert.throws(() => ledsInBox(geometry, 0, 999), /corners/);
  assert.throws(() => ledsInBox(geometry, -1, 0), /corners/);
});

test("fill floods a connected same-color region and stops at another color", () => {
  const frame = createFrame(geometry.leds.length);
  const red = [255, 0, 0];
  const blue = [0, 0, 255];
  for (const index of [0, 1, 38]) setLed(frame, index, red);
  setLed(frame, 39, blue);

  const filled = fillConnectedRegion(frame, geometry.leds, 0, [0, 255, 0]);
  assert.deepEqual(filled, [0, 1, 38]);
  assert.deepEqual(getLed(frame, 0), [0, 255, 0]);
  assert.deepEqual(getLed(frame, 1), [0, 255, 0]);
  assert.deepEqual(getLed(frame, 38), [0, 255, 0]);
  assert.deepEqual(getLed(frame, 39), blue);

  // The remaining unlit background is one connected region.
  const background = fillConnectedRegion(frame, geometry.leds, 100, [9, 9, 9]);
  assert.equal(background.length, 476);
  assert.equal(background.includes(39), false);
  assert.deepEqual(getLed(frame, 100), [9, 9, 9]);
});

test("fill uses physical 4-neighbor adjacency on a square grid and rejects bad starts", () => {
  const leds = [];
  for (let y = 0; y < 3; y++) {
    for (let x = 0; x < 3; x++) leds.push({ index: y * 3 + x, x, y });
  }
  const frame = createFrame(9);
  for (let index = 0; index < 9; index++) setLed(frame, index, [0, 0, 200]);
  setLed(frame, 0, [200, 0, 0]);
  setLed(frame, 4, [200, 0, 0]); // diagonal from 0: not adjacent
  setLed(frame, 8, [200, 0, 0]); // separate island
  const filled = fillConnectedRegion(frame, leds, 0, [0, 200, 0]);
  assert.deepEqual(filled, [0]);
  assert.deepEqual(getLed(frame, 4), [200, 0, 0]);
  assert.deepEqual(getLed(frame, 8), [200, 0, 0]);
  assert.throws(() => fillConnectedRegion(frame, leds, 99, [1, 2, 3]), /Fill start/);
});

test("palette sanitizing, adding and removing keep colors valid and unique", () => {
  assert.deepEqual(sanitizePalette(null), DEFAULT_PALETTE);
  assert.deepEqual(sanitizePalette("nope"), DEFAULT_PALETTE);
  assert.deepEqual(sanitizePalette([]), []);
  assert.deepEqual(
    sanitizePalette(["#FF0000", "#ff0000", "red", "#00ff00", 7, "#12345"]),
    ["#ff0000", "#00ff00"],
  );

  const added = addPaletteColor(["#ff0000"], "#00FF00");
  assert.deepEqual(added, ["#ff0000", "#00ff00"]);
  assert.deepEqual(addPaletteColor(added, "#00ff00"), added);
  assert.throws(() => addPaletteColor(added, "green"), /Invalid palette color/);

  assert.deepEqual(removePaletteColor(added, "#FF0000"), ["#00ff00"]);
  assert.deepEqual(removePaletteColor(added, "#123456"), added);

  const full = Array.from({ length: MAX_PALETTE_COLORS }, (_, i) => {
    const value = i.toString(16).padStart(2, "0");
    return `#${value}${value}${value}`;
  });
  assert.equal(addPaletteColor(full, "#ff00ff").length, MAX_PALETTE_COLORS);
});

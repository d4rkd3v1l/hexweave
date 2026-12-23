import assert from "node:assert/strict";
import test from "node:test";

import { createFrame, getLed, litCount } from "../src/frame.js";
import { matrix480Geometry } from "../src/geometry.js";
import {
  drawTextOnFrame,
  generateTextScrollFrames,
  textScrollOffsets,
} from "../src/text-draw.js";

const geometry = matrix480Geometry();
const color = [10, 20, 30];
const xColumns = [...new Set(geometry.leds.map((led) => led.x))].sort((a, b) => a - b);
const yLevels = [...new Set(geometry.leds.map((led) => led.y))].sort((a, b) => a - b);
const rowHeight = (yLevels[1] - yLevels[0]) * 2;
function gridIndex(col, row) {
  const led = geometry.leds.find(
    (candidate) =>
      Math.abs(candidate.x - xColumns[col]) < 1e-9 &&
      Math.floor(candidate.y / rowHeight + 1e-9) === row,
  );
  assert.ok(led, `missing LED at column ${col}, row ${row}`);
  return led.index;
}
const topLeft = gridIndex(0, 0);

test("text stamp maps bitmap cells onto Matrix 480 strings and positions", () => {
  const frame = createFrame(480);
  const painted = drawTextOnFrame(frame, geometry, "A", { color, startIndex: topLeft });
  assert.equal(painted, 18);
  // 'A' row 0 is ".###." -> physical columns 1, 2, 3 on row 0.
  assert.deepEqual(getLed(frame, gridIndex(1, 0)), color);
  assert.deepEqual(getLed(frame, gridIndex(2, 0)), color);
  assert.deepEqual(getLed(frame, gridIndex(3, 0)), color);
  assert.deepEqual(getLed(frame, gridIndex(0, 0)), [0, 0, 0]);
  // Row 1 is "#...#" -> physical columns 0 and 4 on row 1 are lit.
  assert.deepEqual(getLed(frame, gridIndex(0, 1)), color);
  assert.deepEqual(getLed(frame, gridIndex(4, 1)), color);
  assert.deepEqual(getLed(frame, gridIndex(1, 1)), [0, 0, 0]);
});

test("text stamp starts at the clicked LED and clips at the panel edge", () => {
  const frame = createFrame(480);
  const start = gridIndex(2, 2);
  const painted = drawTextOnFrame(frame, geometry, "A", { color, startIndex: start });
  assert.equal(painted, 18);
  // Start is physical column 2, row 2: row 0 col 1 -> physical column 3, row 2.
  assert.deepEqual(getLed(frame, gridIndex(3, 2)), color);
  // Row 2 col 0 '#' -> physical column 2, row 4.
  assert.deepEqual(getLed(frame, gridIndex(2, 4)), color);

  const edge = createFrame(480);
  const edgeStart = gridIndex(23, 1);
  const clipped = drawTextOnFrame(edge, geometry, "A", { color, startIndex: edgeStart });
  assert.equal(clipped, 6);
  // Last physical column, starting at row 1: A's first column is lit on rows 2..7.
  for (let row = 2; row <= 7; row++) {
    assert.deepEqual(getLed(edge, gridIndex(23, row)), color);
  }
  assert.deepEqual(getLed(edge, edgeStart), [0, 0, 0]);
});

test("text stamp handles custom geometry and rejects bad input", () => {
  const square = {
    name: "2x2",
    leds: [
      { index: 0, x: 0, y: 0, string: null, positionInString: null },
      { index: 1, x: 1, y: 0, string: null, positionInString: null },
      { index: 2, x: 0, y: 1, string: null, positionInString: null },
      { index: 3, x: 1, y: 1, string: null, positionInString: null },
    ],
  };
  const frame = createFrame(4);
  // Only the first two columns and first two rows of 'A' fit in the 2x2 panel.
  const painted = drawTextOnFrame(frame, square, "A", { color, startIndex: 0 });
  assert.equal(painted, 2);
  assert.deepEqual(getLed(frame, 1), color); // row 0, col 1
  assert.deepEqual(getLed(frame, 2), color); // row 1, col 0

  assert.throws(() => drawTextOnFrame(frame, square, "", { startIndex: 0 }), /empty/);
  assert.throws(() => drawTextOnFrame(frame, square, "A", { startIndex: 9 }), /LED index/);
  assert.throws(
    () => drawTextOnFrame(frame, square, "A", { startIndex: 0, color: [1, 2] }),
    /RGB triple/,
  );
});

test("scroll offsets step cleanly across the panel in both directions", () => {
  assert.deepEqual(textScrollOffsets(24, 5, { direction: "left", speed: 2 }), [
    23, 21, 19, 17, 15, 13, 11, 9, 7, 5, 3, 1, -1, -3, -5,
  ]);
  assert.deepEqual(textScrollOffsets(24, 5, { direction: "right", speed: 2 }), [
    -4, -2, 0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24,
  ]);
  const slow = textScrollOffsets(24, 5, { direction: "left", speed: 1 });
  const fast = textScrollOffsets(24, 5, { direction: "left", speed: 4 });
  assert.equal(slow[0], 23);
  assert.equal(slow.at(-1), -5);
  assert.equal(fast[0], 23);
  assert.equal(fast.at(-1), -5);
  assert.ok(slow.length > fast.length);

  assert.throws(() => textScrollOffsets(0, 5), /panelCols/);
  assert.throws(() => textScrollOffsets(24, 0), /bitmapWidth/);
  assert.throws(() => textScrollOffsets(24, 5, { direction: "up" }), /direction/);
  assert.throws(() => textScrollOffsets(24, 5, { speed: 0 }), /speed/);
  assert.throws(() => textScrollOffsets(24, 5, { speed: 1.5 }), /speed/);
});

test("scrolling text generates clipped entry, travel and blank exit frames", () => {
  const frames = generateTextScrollFrames(geometry, "A", {
    color,
    direction: "left",
    speed: 2,
  });
  assert.equal(frames.length, 15);
  // First frame: bitmap column 0 sits on string 23, vertically centered rows 6..12.
  assert.equal(litCount(frames[0]), 6);
  for (const row of [7, 8, 9, 10, 11, 12]) {
    assert.deepEqual(getLed(frames[0], 23 * 20 + row), color);
  }
  // Final frame is fully off panel.
  assert.equal(litCount(frames.at(-1)), 0);

  const rightward = generateTextScrollFrames(geometry, "A", {
    color,
    direction: "right",
    speed: 2,
  });
  assert.equal(rightward.length, 15);
  assert.equal(litCount(rightward[0]), 6);
  assert.equal(litCount(rightward.at(-1)), 0);

  const faster = generateTextScrollFrames(geometry, "HELLO", {
    color,
    direction: "left",
    speed: 4,
  });
  const slower = generateTextScrollFrames(geometry, "HELLO", {
    color,
    direction: "left",
    speed: 1,
  });
  assert.ok(faster.length < slower.length);
  assert.ok(slower.some((frame) => litCount(frame) > litCount(faster[0])));

  assert.throws(() => generateTextScrollFrames(geometry, "  "), /empty/);
  assert.throws(
    () => generateTextScrollFrames(geometry, "A", { direction: "diagonal" }),
    /direction/,
  );
  assert.throws(() => generateTextScrollFrames(geometry, "A", { speed: 0 }), /speed/);
});

test("text scroll checks maxFrames before building frames", () => {
  assert.throws(
    () => generateTextScrollFrames(geometry, "A", { direction: "left", speed: 2, maxFrames: 14 }),
    /needs 15 frames, only 14 remain/,
  );
  assert.equal(
    generateTextScrollFrames(geometry, "A", { direction: "left", speed: 2, maxFrames: 15 }).length,
    15,
  );
  assert.throws(() => generateTextScrollFrames(geometry, "A", { maxFrames: -1 }), /maxFrames/);
});

test("text drawing forwards height and bold options", () => {
  const frame = createFrame(480);
  const paintedMini = drawTextOnFrame(frame, geometry, "A", {
    color,
    startIndex: topLeft,
    height: 5,
  });
  assert.equal(paintedMini, 10);
  // Mini 'A' row 2 is "###" -> physical columns 0, 1, 2 on row 2.
  assert.deepEqual(getLed(frame, gridIndex(0, 2)), color);
  assert.deepEqual(getLed(frame, gridIndex(1, 2)), color);
  assert.deepEqual(getLed(frame, gridIndex(2, 2)), color);
  // Mini row 0 is ".#." -> physical column 1 row 0 lit, column 0 row 0 dark.
  assert.deepEqual(getLed(frame, gridIndex(1, 0)), color);
  assert.deepEqual(getLed(frame, gridIndex(0, 0)), [0, 0, 0]);

  const boldBig = createFrame(480);
  const paintedBig = drawTextOnFrame(boldBig, geometry, "A", {
    color,
    startIndex: topLeft,
    bold: true,
    height: 14,
  });
  assert.equal(paintedBig, 120);
  assert.equal(litCount(boldBig), 120);
  // Scaled row 0-1: bold 'A' top row covers scaled cols 2..9 -> physical column 2 lit.
  assert.deepEqual(getLed(boldBig, gridIndex(2, 0)), color);
  assert.deepEqual(getLed(boldBig, gridIndex(0, 0)), [0, 0, 0]);
  // Scaled row 2-3 starts with the bold left stem on physical column 0, row 2.
  assert.deepEqual(getLed(boldBig, gridIndex(0, 2)), color);

  assert.throws(
    () => drawTextOnFrame(createFrame(480), geometry, "A", { height: 4 }),
    /height must be an integer/,
  );
});

test("scrolling text forwards height and bold options", () => {
  const frames = generateTextScrollFrames(geometry, "A", {
    color,
    direction: "left",
    speed: 4,
    height: 14,
    bold: true,
  });
  // Bold 'A' at height 14 is 12 wide; offsets 23,19,...,-9 then -12 -> 10 frames.
  assert.equal(frames.length, 10);
  assert.equal(litCount(frames[0]), 12);
  assert.equal(litCount(frames.at(-1)), 0);
});

test("text drawing and scrolling forward an explicit font choice", () => {
  const blockFrame = createFrame(480);
  const painted = drawTextOnFrame(blockFrame, geometry, "A", {
    color,
    startIndex: topLeft,
    font: "block",
    height: 9,
  });
  assert.equal(painted, 39);
  // Block 'A' row 0 "..###.." -> physical columns 2, 3, 4 row 0 lit.
  assert.deepEqual(getLed(blockFrame, gridIndex(2, 0)), color);
  assert.deepEqual(getLed(blockFrame, gridIndex(3, 0)), color);
  assert.deepEqual(getLed(blockFrame, gridIndex(0, 0)), [0, 0, 0]);

  const frames = generateTextScrollFrames(geometry, "A", {
    color,
    direction: "left",
    speed: 5,
    font: "block",
    height: 9,
  });
  // Block 'A' is 7 wide; offsets 23,18,13,8,3,-2 then -7 -> 7 frames.
  assert.equal(frames.length, 7);
  const full = createFrame(480);
  const miniFrame = createFrame(480);
  assert.equal(
    drawTextOnFrame(miniFrame, geometry, "A", {
      color,
      startIndex: topLeft,
      font: "mini",
      height: 5,
    }),
    10,
  );
  assert.equal(
    drawTextOnFrame(full, geometry, "A", {
      color,
      startIndex: topLeft,
      font: "mini",
      height: 10,
    }),
    40,
  );
});

/**
 * Geometry-aware text drawing and scrolling text frame generation.
 * Bitmap cells are mapped onto the physical LED lattice using per-axis column
 * and row spacing, so it works for the staggered square Matrix 480 layout and
 * imported coordinate layouts without assuming a rectangular hardware grid.
 */

import { createFrame, setLed } from "./frame.js";
import { geometryBounds, nearestLedPitch } from "./geometry.js";
import { textToBitmap } from "./text.js";

const TEXT_SCROLL_DIRECTIONS = ["left", "right"];

function assertColor(color) {
  if (
    !Array.isArray(color) ||
    color.length !== 3 ||
    !color.every((value) => Number.isFinite(value))
  ) {
    throw new Error("Text color must be an RGB triple.");
  }
}

function assertText(text) {
  if (typeof text !== "string" || text.trim() === "") {
    throw new Error("Text must not be empty.");
  }
}

function medianGap(values) {
  const gaps = values.filter((gap) => gap > 1e-9).sort((a, b) => a - b);
  if (!gaps.length) return null;
  return gaps[Math.floor(gaps.length / 2)];
}

function estimateStep(leds, axis) {
  const gaps = [];
  if (axis === "x") {
    // Columns are the distinct x positions (staggering shifts y, not x).
    const xs = [...new Set(leds.map((led) => led.x))].sort((a, b) => a - b);
    for (let index = 1; index < xs.length; index++) gaps.push(xs[index] - xs[index - 1]);
  } else {
    // Rows are the y positions within each column; stagger offsets columns vertically.
    const columns = new Map();
    for (const led of leds) {
      if (!columns.has(led.x)) columns.set(led.x, []);
      columns.get(led.x).push(led.y);
    }
    for (const ys of columns.values()) {
      const sorted = [...new Set(ys)].sort((a, b) => a - b);
      for (let index = 1; index < sorted.length; index++) {
        gaps.push(sorted[index] - sorted[index - 1]);
      }
    }
  }
  return medianGap(gaps);
}

function buildTextGrid(leds) {
  const bounds = geometryBounds(leds);
  const fallback = nearestLedPitch(leds);
  // Matrix 480 is slightly taller per row than per column (square panel bounds),
  // so estimate the two lattice steps independently.
  const xStep = estimateStep(leds, "x") ?? fallback;
  const yStep = estimateStep(leds, "y") ?? fallback;
  const cells = new Map();
  let maxCol = 0;
  let maxRow = 0;
  for (const led of leds) {
    const col = Math.floor((led.x - bounds.minX) / xStep + 1e-9);
    const row = Math.floor((led.y - bounds.minY) / yStep + 1e-9);
    cells.set(led.index, { col, row });
    maxCol = Math.max(maxCol, col);
    maxRow = Math.max(maxRow, row);
  }
  return { xStep, yStep, cols: maxCol + 1, rows: maxRow + 1, cells };
}

/** Stamp text onto a frame with its top-left bitmap cell at the start LED. */
export function drawTextOnFrame(
  frame,
  geometry,
  text,
  {
    color = [255, 255, 255],
    startIndex = 0,
    height = 7,
    bold = false,
    font = "auto",
  } = {},
) {
  assertText(text);
  assertColor(color);
  const leds = geometry?.leds;
  if (!Array.isArray(leds) || !leds.length) throw new Error("Geometry has no LEDs.");
  const grid = buildTextGrid(leds);
  const start = grid.cells.get(startIndex);
  if (!start) throw new Error("Text start must be a LED index.");
  const bitmap = textToBitmap(text, { height, bold, font });
  let painted = 0;
  for (const led of leds) {
    const cell = grid.cells.get(led.index);
    const col = cell.col - start.col;
    const row = cell.row - start.row;
    if (
      col >= 0 &&
      col < bitmap.width &&
      row >= 0 &&
      row < bitmap.height &&
      bitmap.data[row * bitmap.width + col]
    ) {
      setLed(frame, led.index, color);
      painted += 1;
    }
  }
  return painted;
}

/**
 * Horizontal offsets (in LED cells) for a text band crossing a panel of
 * `panelCols` columns. Each offset is the panel column of bitmap column 0.
 * The sequence starts with the text at the leading edge and ends fully off
 * panel, so playing the generated frames in a loop repeats cleanly.
 */
export function textScrollOffsets(
  panelCols,
  bitmapWidth,
  { direction = "left", speed = 1 } = {},
) {
  if (!Number.isInteger(panelCols) || panelCols <= 0) {
    throw new Error("panelCols must be a positive integer.");
  }
  if (!Number.isInteger(bitmapWidth) || bitmapWidth <= 0) {
    throw new Error("bitmapWidth must be a positive integer.");
  }
  if (!TEXT_SCROLL_DIRECTIONS.includes(direction)) {
    throw new Error(`Unknown text direction: ${direction}`);
  }
  if (!Number.isInteger(speed) || speed <= 0) {
    throw new Error("Text speed must be a positive integer.");
  }
  const offsets = [];
  if (direction === "left") {
    for (let offset = panelCols - 1; offset > -bitmapWidth; offset -= speed) {
      offsets.push(offset);
    }
    offsets.push(-bitmapWidth);
  } else {
    for (let offset = -bitmapWidth + 1; offset < panelCols; offset += speed) {
      offsets.push(offset);
    }
    offsets.push(panelCols);
  }
  return offsets;
}

/** Generate normal black-background frames with the text scrolling across. */
export function generateTextScrollFrames(
  geometry,
  text,
  {
    color = [255, 255, 255],
    direction = "left",
    speed = 1,
    height = 7,
    bold = false,
    font = "auto",
    maxFrames,
  } = {},
) {
  assertText(text);
  assertColor(color);
  if (maxFrames !== undefined && (!Number.isInteger(maxFrames) || maxFrames < 0)) {
    throw new Error("maxFrames must be a non-negative integer.");
  }
  const leds = geometry?.leds;
  if (!Array.isArray(leds) || !leds.length) throw new Error("Geometry has no LEDs.");
  const grid = buildTextGrid(leds);
  const bitmap = textToBitmap(text, { height, bold, font });
  const offsets = textScrollOffsets(grid.cols, bitmap.width, { direction, speed });
  if (maxFrames !== undefined && offsets.length > maxFrames) {
    throw new Error(`Scrolling text needs ${offsets.length} frames, only ${maxFrames} remain.`);
  }
  const textRow = Math.floor((grid.rows - bitmap.height) / 2);
  const frames = [];
  for (const offset of offsets) {
    const frame = createFrame(leds.length);
    for (const led of leds) {
      const cell = grid.cells.get(led.index);
      const col = cell.col - offset;
      const row = cell.row - textRow;
      if (
        col >= 0 &&
        col < bitmap.width &&
        row >= 0 &&
        row < bitmap.height &&
        bitmap.data[row * bitmap.width + col]
      ) {
        setLed(frame, led.index, color);
      }
    }
    frames.push(frame);
  }
  return frames;
}

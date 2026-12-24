/**
 * Pure drawing helpers working on physical LED positions and frames.
 */

import { geometryBounds } from "./geometry.js";
import { getLed, setLed } from "./frame.js";

export const MAX_PALETTE_COLORS = 24;

export const DEFAULT_PALETTE = [
  "#ffffff",
  "#ffd6a5",
  "#ff3b30",
  "#ff9500",
  "#ffcc00",
  "#34c759",
  "#32ade6",
  "#007aff",
  "#af52de",
  "#ff2d92",
];

function normalizeHex(value) {
  if (typeof value !== "string") return null;
  const hex = value.trim().toLowerCase();
  return /^#[0-9a-f]{6}$/.test(hex) ? hex : null;
}

/** Keep a saved palette usable: valid 6-digit hex colors, unique, capped. */
export function sanitizePalette(raw) {
  if (!Array.isArray(raw)) return [...DEFAULT_PALETTE];
  const colors = [];
  for (const value of raw) {
    const hex = normalizeHex(value);
    if (hex && !colors.includes(hex) && colors.length < MAX_PALETTE_COLORS) {
      colors.push(hex);
    }
  }
  return colors;
}

export function addPaletteColor(palette, color) {
  const hex = normalizeHex(color);
  if (!hex) throw new Error(`Invalid palette color: ${color}`);
  const next = sanitizePalette(palette);
  if (!next.includes(hex) && next.length < MAX_PALETTE_COLORS) next.push(hex);
  return next;
}

export function removePaletteColor(palette, color) {
  const hex = normalizeHex(color);
  return sanitizePalette(palette).filter((entry) => entry !== hex);
}

function project(led, view) {
  return {
    x: led.x * view.scale + view.offsetX,
    y: led.y * view.scale + view.offsetY,
  };
}

function distanceToSegmentSquared(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSquared = dx * dx + dy * dy;
  const t =
    lengthSquared === 0
      ? 0
      : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lengthSquared));
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  return (px - cx) ** 2 + (py - cy) ** 2;
}

/**
 * LEDs whose projected centers fall in a brush-sized strip along the segment
 * between two hardware indices. Includes both endpoints.
 */
export function ledsAlongLine(geometry, view, startIndex, endIndex) {
  const byIndex = new Map(geometry.leds.map((led) => [led.index, led]));
  const start = byIndex.get(startIndex);
  const end = byIndex.get(endIndex);
  if (!start || !end) throw new Error("Line endpoints must be LED indices.");

  const a = project(start, view);
  const b = project(end, view);
  const bounds = geometryBounds(geometry.leds);
  const pitch =
    Math.max(bounds.width, bounds.height) / Math.sqrt(geometry.leds.length) || 1;
  const tolerance = Math.max(view.ledRadius + 2, pitch * view.scale * 0.68);
  const toleranceSquared = tolerance * tolerance;

  const selected = new Set([startIndex, endIndex]);
  for (const led of geometry.leds) {
    const point = project(led, view);
    if (distanceToSegmentSquared(point.x, point.y, a.x, a.y, b.x, b.y) <= toleranceSquared) {
      selected.add(led.index);
    }
  }
  return [...selected].sort((left, right) => left - right);
}

/** LEDs whose physical positions lie inside the box spanned by two corners. */
export function ledsInBox(geometry, startIndex, endIndex) {
  const byIndex = new Map(geometry.leds.map((led) => [led.index, led]));
  const start = byIndex.get(startIndex);
  const end = byIndex.get(endIndex);
  if (!start || !end) throw new Error("Box corners must be LED indices.");

  const minX = Math.min(start.x, end.x);
  const maxX = Math.max(start.x, end.x);
  const minY = Math.min(start.y, end.y);
  const maxY = Math.max(start.y, end.y);
  const epsilon = 1e-9;
  return geometry.leds
    .filter(
      (led) =>
        led.x >= minX - epsilon &&
        led.x <= maxX + epsilon &&
        led.y >= minY - epsilon &&
        led.y <= maxY + epsilon,
    )
    .map((led) => led.index)
    .sort((left, right) => left - right);
}

/** Neighbors are LEDs within 1.2x the median nearest-neighbor distance. */
const adjacencyCache = new WeakMap();
function buildAdjacency(leds) {
  const cached = adjacencyCache.get(leds);
  if (cached) return cached;
  const count = leds.length;
  const adjacency = Array.from({ length: count }, () => []);
  if (count < 2) {
    adjacencyCache.set(leds, adjacency);
    return adjacency;
  }

  const nearest = [];
  for (let i = 0; i < count; i++) {
    let best = Infinity;
    for (let j = 0; j < count; j++) {
      if (i === j) continue;
      const dx = leds[i].x - leds[j].x;
      const dy = leds[i].y - leds[j].y;
      const distance = Math.hypot(dx, dy);
      if (distance > 0 && distance < best) best = distance;
    }
    if (Number.isFinite(best)) nearest.push(best);
  }
  if (!nearest.length) {
    adjacencyCache.set(leds, adjacency);
    return adjacency;
  }

  nearest.sort((a, b) => a - b);
  const median = nearest[Math.floor(nearest.length / 2)];
  const threshold = median * 1.2 + 1e-9;
  for (let i = 0; i < count; i++) {
    for (let j = i + 1; j < count; j++) {
      if (Math.hypot(leds[i].x - leds[j].x, leds[i].y - leds[j].y) <= threshold) {
        adjacency[leds[i].index].push(leds[j].index);
        adjacency[leds[j].index].push(leds[i].index);
      }
    }
  }
  adjacencyCache.set(leds, adjacency);
  return adjacency;
}

/**
 * Flood-fill the physically connected region of LEDs that share the start
 * LED's color. Returns the sorted list of changed hardware indices.
 */
export function fillConnectedRegion(frame, leds, startIndex, color, tolerance = 0) {
  if (!leds.some((led) => led.index === startIndex)) {
    throw new Error("Fill start must be a LED index.");
  }
  const adjacency = buildAdjacency(leds);
  const target = getLed(frame, startIndex);
  const matches = (index) => {
    const current = getLed(frame, index);
    return (
      Math.abs(current[0] - target[0]) <= tolerance &&
      Math.abs(current[1] - target[1]) <= tolerance &&
      Math.abs(current[2] - target[2]) <= tolerance
    );
  };

  const stack = [startIndex];
  const seen = new Set([startIndex]);
  const filled = [];
  while (stack.length > 0) {
    const index = stack.pop();
    filled.push(index);
    setLed(frame, index, color);
    for (const neighbor of adjacency[index]) {
      if (!seen.has(neighbor) && matches(neighbor)) {
        seen.add(neighbor);
        stack.push(neighbor);
      }
    }
  }
  return filled.sort((left, right) => left - right);
}

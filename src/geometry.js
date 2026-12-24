/**
 * Geometry engine: hardware index -> physical position.
 *
 * Coordinates are in centimetres, origin at the top-left LED, y grows down.
 * The built-in Matrix 480 layout follows the standard Twinkly Matrix 480
 * wiring (24 strings, serpentine wiring, center-out string order); a
 * controller's /xled/v1/led/layout/full response remains authoritative.
 */

const MATRIX_480_COLUMNS = 24;
const MATRIX_480_ROWS = 20;
const MATRIX_480_SPACING_CM = 5;
const MATRIX_480_BRANCH_STRINGS = MATRIX_480_COLUMNS / 2;
// Even/odd physical columns sit on alternating half-pitch Y levels.
const MATRIX_480_HALF_LEVELS = MATRIX_480_ROWS * 2 - 1;

const pitchCache = new WeakMap();

export function nearestLedPitch(leds) {
  const cached = pitchCache.get(leds);
  if (cached !== undefined) return cached;
  if (leds.length < 2) return 1;
  const nearest = [];
  for (let i = 0; i < leds.length; i++) {
    let best = Infinity;
    for (let j = 0; j < leds.length; j++) {
      if (i === j) continue;
      const distance = Math.hypot(leds[i].x - leds[j].x, leds[i].y - leds[j].y);
      if (distance > 0 && distance < best) best = distance;
    }
    if (Number.isFinite(best)) nearest.push(best);
  }
  if (!nearest.length) return 1;
  nearest.sort((a, b) => a - b);
  const pitch = nearest[Math.floor(nearest.length / 2)] || 1;
  pitchCache.set(leds, pitch);
  return pitch;
}

export function geometryBounds(leds) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const led of leds) {
    minX = Math.min(minX, led.x);
    maxX = Math.max(maxX, led.x);
    minY = Math.min(minY, led.y);
    maxY = Math.max(maxY, led.y);
  }
  return { minX, maxX, minY, maxY, width: maxX - minX, height: maxY - minY };
}

export function matrix480Geometry({ spacingCm = MATRIX_480_SPACING_CM, ySpacingCm } = {}) {
  const width = (MATRIX_480_COLUMNS - 1) * spacingCm;
  const height = ySpacingCm === undefined ? width : ySpacingCm * (MATRIX_480_ROWS - 0.5);
  const halfStep = height / MATRIX_480_HALF_LEVELS;
  const leds = [];
  for (let string = 0; string < MATRIX_480_COLUMNS; string++) {
    // Strings 0..11 are the left cable branch running center -> left;
    // strings 12..23 are the right branch running center -> right.
    const physicalColumn =
      string < MATRIX_480_BRANCH_STRINGS ? MATRIX_480_BRANCH_STRINGS - 1 - string : string;
    for (let positionInString = 0; positionInString < MATRIX_480_ROWS; positionInString++) {
      // Even strings run bottom -> top; odd strings run top -> bottom.
      // The first left-branch and right-branch strings swap stagger phase.
      let level;
      if (string < MATRIX_480_BRANCH_STRINGS) {
        level =
          string % 2 === 0
            ? MATRIX_480_HALF_LEVELS - 1 - positionInString * 2
            : 1 + positionInString * 2;
      } else {
        level =
          string % 2 === 0
            ? MATRIX_480_HALF_LEVELS - positionInString * 2
            : positionInString * 2;
      }
      leds.push({
        index: string * MATRIX_480_ROWS + positionInString,
        string,
        positionInString,
        x: physicalColumn * spacingCm,
        y: level * halfStep,
      });
    }
  }
  return { name: "twinkly-matrix-480", source: "built-in", leds };
}

/**
 * Compare two geometries by hardware index and physical position. Names do not
 * matter; tolerances absorb sub-0.1 mm controller normalization differences.
 */
export function geometriesEquivalent(left, right, tolerance = 0.01) {
  const leftLeds = left?.leds;
  const rightLeds = right?.leds;
  if (!Array.isArray(leftLeds) || !Array.isArray(rightLeds) || leftLeds.length !== rightLeds.length) {
    return false;
  }
  const rightByIndex = new Map(rightLeds.map((led) => [led.index, led]));
  if (rightByIndex.size !== rightLeds.length) return false;
  return leftLeds.every((led) => {
    const other = rightByIndex.get(led.index);
    return (
      other &&
      Number.isFinite(led.x) &&
      Number.isFinite(led.y) &&
      Number.isFinite(other.x) &&
      Number.isFinite(other.y) &&
      Math.abs(led.x - other.x) <= tolerance &&
      Math.abs(led.y - other.y) <= tolerance
    );
  });
}

/**
 * Decide whether an incoming geometry replaces the active one after asking the
 * user. Equivalent geometry keeps the active source; a cancelled replacement
 * with a different LED count cancels the import.
 */
export function resolveGeometryReplacement(current, incoming, confirmed) {
  if (geometriesEquivalent(current, incoming)) {
    return { geometry: current, prompt: false, canceled: false, useIncoming: false };
  }
  if (confirmed) {
    return { geometry: incoming, prompt: true, canceled: false, useIncoming: true };
  }
  if (current.leds.length === incoming.leds.length) {
    return { geometry: current, prompt: true, canceled: false, useIncoming: false };
  }
  return { geometry: null, prompt: true, canceled: true, useIncoming: false };
}

/**
 * Accepts either the native geometry shape ({ name, leds }) or a Twinkly
 * /xled/v1/led/layout/full response ({ coordinates: [{x,y,z}] }).
 */
export function parseGeometry(payload) {
  if (Array.isArray(payload?.coordinates)) {
    return fromTwinklyLayout(payload);
  }
  if (Array.isArray(payload?.leds)) {
    return validateGeometry(payload);
  }
  throw new Error("Unrecognised geometry JSON: expected 'leds' or 'coordinates'.");
}

export function fromTwinklyLayout(payload, name = "twinkly-layout") {
  const coordinates = payload.coordinates;
  if (coordinates.length === 0) {
    throw new Error("Layout contains no coordinates.");
  }
  // Twinkly normalizes x to -1..1 across the width and y to 0..1 upward;
  // screen coordinates are (x + 1) / 2 and 1 - y, both spanning 0..1.
  const size = (MATRIX_480_COLUMNS - 1) * MATRIX_480_SPACING_CM;
  return validateGeometry({
    name,
    leds: coordinates.map((coordinate, index) => ({
      index,
      string: null,
      positionInString: null,
      x: ((Number(coordinate.x) + 1) / 2) * size,
      y: (1 - Number(coordinate.y)) * size,
    })),
  });
}

export function validateGeometry(geometry) {
  if (!geometry || !Array.isArray(geometry.leds) || geometry.leds.length === 0) {
    throw new Error("Geometry has no LEDs.");
  }
  const seen = new Set();
  for (const led of geometry.leds) {
    if (!Number.isInteger(led.index) || led.index < 0) {
      throw new Error(`Invalid hardware index: ${led.index}`);
    }
    if (seen.has(led.index)) {
      throw new Error(`Duplicate hardware index: ${led.index}`);
    }
    if (!Number.isFinite(led.x) || !Number.isFinite(led.y)) {
      throw new Error(`LED ${led.index} has non-finite coordinates.`);
    }
    seen.add(led.index);
  }
  // Frames are indexed by hardware index, so indices must be 0..n-1.
  for (let index = 0; index < geometry.leds.length; index++) {
    if (!seen.has(index)) {
      throw new Error(`Missing hardware index: ${index}`);
    }
  }
  return geometry;
}

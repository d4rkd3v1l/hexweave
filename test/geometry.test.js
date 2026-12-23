import assert from "node:assert/strict";
import test from "node:test";

import {
  fromTwinklyLayout,
  geometriesEquivalent,
  geometryBounds,
  matrix480Geometry,
  parseGeometry,
  resolveGeometryReplacement,
  validateGeometry,
} from "../src/geometry.js";

test("Matrix 480 has exactly 480 LEDs with unique hardware indices", () => {
  const geometry = validateGeometry(matrix480Geometry());
  assert.equal(geometry.leds.length, 480);
  assert.equal(new Set(geometry.leds.map((led) => led.index)).size, 480);
  assert.equal(Math.min(...geometry.leds.map((led) => led.index)), 0);
  assert.equal(Math.max(...geometry.leds.map((led) => led.index)), 479);
});

test("Matrix 480 is 24 strings of 20 LEDs, string-major", () => {
  const geometry = matrix480Geometry();
  assert.equal(new Set(geometry.leds.map((led) => led.string)).size, 24);
  for (const led of geometry.leds) {
    assert.equal(led.index, led.string * 20 + led.positionInString);
    assert.ok(led.positionInString >= 0 && led.positionInString < 20);
  }
});

test("Matrix 480 default wiring matches the Twinkly Matrix 480 layout", () => {
  const geometry = matrix480Geometry();
  const at = (index) => geometry.leds.find((led) => led.index === index);
  const yUnit = 115 / 39;

  assert.deepEqual(at(0), {
    index: 0,
    string: 0,
    positionInString: 0,
    x: 55,
    y: 38 * yUnit,
  });
  assert.equal(at(19).x, 55);
  assert.ok(Math.abs(at(19).y) < 1e-9);
  assert.equal(at(20).x, 50);
  assert.ok(Math.abs(at(20).y - yUnit) < 1e-9);
  assert.equal(at(39).x, 50);
  assert.ok(Math.abs(at(39).y - 115) < 1e-9);
  // Left branch runs center -> left; right branch runs center -> right.
  assert.equal(at(220).x, 0);
  assert.equal(at(239).x, 0);
  assert.equal(at(240).x, 60);
  assert.equal(at(479).x, 115);
  // Even strings run bottom -> top; odd strings run top -> bottom.
  assert.ok(at(0).y > at(19).y);
  assert.ok(at(20).y < at(39).y);
  assert.ok(at(240).y > at(259).y);
});

test("Matrix 480 bounds are square with half-step column stagger", () => {
  const geometry = matrix480Geometry();
  const bounds = geometryBounds(geometry.leds);
  assert.ok(Math.abs(bounds.width - 115) < 1e-9, `width ${bounds.width}`);
  assert.ok(Math.abs(bounds.height - 115) < 1e-9, `height ${bounds.height}`);
  assert.equal(new Set(geometry.leds.map((led) => led.x)).size, 24);
  assert.equal(new Set(geometry.leds.map((led) => led.y)).size, 40);
  const positions = new Set(geometry.leds.map((led) => `${led.x},${led.y}`));
  assert.equal(positions.size, 480);

  const expectedPitch = (2 * 115) / 39;
  const first = geometry.leds.find((led) => led.index === 0);
  const nextOnString = geometry.leds.find((led) => led.index === 1);
  assert.ok(Math.abs(Math.abs(nextOnString.y - first.y) - expectedPitch) < 1e-9);

  // An explicit vertical pitch still overrides the square default.
  const custom = matrix480Geometry({ ySpacingCm: 5 });
  const customBounds = geometryBounds(custom.leds);
  assert.ok(Math.abs(customBounds.height - 97.5) < 1e-9);
});

test("Twinkly layout coordinates normalize to the square panel and keep index order", () => {
  const geometry = fromTwinklyLayout({
    coordinates: [
      { x: -1, y: 0, z: 0 },
      { x: 0, y: 0.5, z: 0 },
      { x: 1, y: 1, z: 0 },
    ],
  });
  assert.deepEqual(geometry.leds[0], {
    index: 0,
    string: null,
    positionInString: null,
    x: 0,
    y: 115,
  });
  assert.equal(geometry.leds[1].x, 57.5);
  assert.equal(geometry.leds[1].y, 57.5);
  assert.equal(geometry.leds[2].x, 115);
  assert.equal(geometry.leds[2].y, 0);

  // Round-trip the built-in Matrix 480 layout through normalized device coords.
  const native = matrix480Geometry();
  const device = {
    coordinates: native.leds.map((led) => ({
      x: (led.x / 115) * 2 - 1,
      y: 1 - led.y / 115,
      z: 0,
    })),
  };
  const imported = fromTwinklyLayout(device);
  for (let index = 0; index < native.leds.length; index++) {
    assert.ok(Math.abs(imported.leds[index].x - native.leds[index].x) < 1e-9);
    assert.ok(Math.abs(imported.leds[index].y - native.leds[index].y) < 1e-9);
  }
});

test("geometriesEquivalent compares coordinates by index and ignores names", () => {
  const native = matrix480Geometry();
  assert.equal(geometriesEquivalent(native, { name: "renamed", leds: native.leds }), true);

  const tinyShift = {
    name: "controller",
    leds: native.leds.map((led) => ({ ...led, x: led.x + 0.005 })),
  };
  assert.equal(geometriesEquivalent(native, tinyShift), true);

  const shifted = {
    name: native.name,
    leds: native.leds.map((led, index) => (index === 0 ? { ...led, x: led.x + 1 } : led)),
  };
  assert.equal(geometriesEquivalent(native, shifted), false);
  assert.equal(geometriesEquivalent(native, { name: "short", leds: native.leds.slice(1) }), false);
});

test("resolveGeometryReplacement handles equivalent, confirmed and cancelled changes", () => {
  const current = matrix480Geometry();
  const incomingSame = { name: "same", leds: current.leds };
  const incomingOther = {
    name: "moved",
    leds: current.leds.map((led) => ({ ...led, x: led.x + 10 })),
  };
  const incomingFewer = { name: "small", leds: current.leds.slice(1) };

  const same = resolveGeometryReplacement(current, incomingSame, false);
  assert.equal(same.geometry, current);
  assert.equal(same.prompt, false);
  assert.equal(same.useIncoming, false);

  const confirmed = resolveGeometryReplacement(current, incomingOther, true);
  assert.equal(confirmed.geometry, incomingOther);
  assert.equal(confirmed.useIncoming, true);

  const kept = resolveGeometryReplacement(current, incomingOther, false);
  assert.equal(kept.geometry, current);
  assert.equal(kept.canceled, false);

  const cancelled = resolveGeometryReplacement(current, incomingFewer, false);
  assert.equal(cancelled.geometry, null);
  assert.equal(cancelled.canceled, true);

  const accepted = resolveGeometryReplacement(current, incomingFewer, true);
  assert.equal(accepted.geometry, incomingFewer);
  assert.equal(accepted.canceled, false);
});

test("parseGeometry accepts native and device layout shapes", () => {
  const native = matrix480Geometry();
  assert.equal(parseGeometry(native).leds.length, 480);

  const device = { coordinates: [{ x: 0, y: 0, z: 1 }, { x: 1, y: 1, z: 1 }] };
  assert.equal(parseGeometry(device).leds.length, 2);
});

test("validateGeometry rejects duplicate and missing indices", () => {
  const duplicate = matrix480Geometry();
  duplicate.leds[1].index = 0;
  assert.throws(() => validateGeometry(duplicate), /Duplicate hardware index/);

  const missing = matrix480Geometry();
  missing.leds.splice(100, 1);
  assert.throws(() => validateGeometry(missing), /Missing hardware index: 100/);
});

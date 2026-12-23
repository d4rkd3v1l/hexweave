import assert from "node:assert/strict";
import test from "node:test";

import { getLed, setLed } from "../src/frame.js";
import { matrix480Geometry } from "../src/geometry.js";
import { createFrame } from "../src/frame.js";
import { decodeLiveSnapshot, encodeLiveSnapshot } from "../src/live-codec.js";

test("live snapshots round-trip geometry, fps, frames and metadata", () => {
  const geometry = matrix480Geometry();
  const first = createFrame(480);
  const second = createFrame(480);
  setLed(first, 0, [255, 0, 0]);
  setLed(second, 479, [12, 34, 56]);
  const snapshot = encodeLiveSnapshot({
    geometry,
    fps: 8,
    frames: [first, second],
    savedPath: "/tmp/out.json",
    tool: "draw_frame",
  });
  assert.equal(snapshot.frameCount, 2);
  assert.equal(snapshot.frameBytes, 1440);
  assert.equal(snapshot.frames[0].length, 1920);
  assert.equal(snapshot.savedPath, "/tmp/out.json");
  assert.equal(snapshot.tool, "draw_frame");
  // Encoded snapshot is JSON-friendly.
  const decoded = decodeLiveSnapshot(JSON.parse(JSON.stringify(snapshot)));
  assert.equal(decoded.fps, 8);
  assert.equal(decoded.geometry.leds.length, 480);
  assert.equal(decoded.frames.length, 2);
  assert.ok(decoded.frames[0] instanceof Uint8ClampedArray);
  assert.deepEqual(getLed(decoded.frames[0], 0), [255, 0, 0]);
  assert.deepEqual(getLed(decoded.frames[1], 479), [12, 34, 56]);
  assert.deepEqual(getLed(decoded.frames[0], 100), [0, 0, 0]);
  assert.equal(decoded.savedPath, "/tmp/out.json");
  assert.equal(decoded.tool, "draw_frame");
});

test("live snapshot encoding and decoding reject malformed data", () => {
  const geometry = matrix480Geometry();
  const frame = createFrame(480);
  const good = encodeLiveSnapshot({ geometry, fps: 10, frames: [frame] });

  assert.throws(() => encodeLiveSnapshot({ geometry: null, fps: 10, frames: [frame] }), /geometry/);
  assert.throws(() => encodeLiveSnapshot({ geometry, fps: 0, frames: [frame] }), /fps/);
  assert.throws(() => encodeLiveSnapshot({ geometry, fps: 10, frames: [] }), /one frame/);
  assert.throws(
    () => encodeLiveSnapshot({ geometry, fps: 10, frames: [new Uint8ClampedArray(3)] }),
    /1440 bytes/,
  );

  assert.throws(() => decodeLiveSnapshot({ ...good, geometry: { leds: [] } }), /geometry/);
  assert.throws(() => decodeLiveSnapshot({ ...good, geometry: { leds: [{ index: "x" }] } }), /geometry/);
  assert.throws(() => decodeLiveSnapshot({ ...good, fps: -1 }), /fps/);
  assert.throws(() => decodeLiveSnapshot({ ...good, frames: [] }), /no frames/);
  assert.throws(() => decodeLiveSnapshot({ ...good, frameCount: 2 }), /frameCount/);
  assert.throws(() => decodeLiveSnapshot({ ...good, frames: [123] }), /base64 text/);
  assert.throws(
    () => decodeLiveSnapshot({ ...good, frames: [btoa("short")] }),
    /1440 bytes/,
  );
});

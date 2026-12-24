import assert from "node:assert/strict";
import test from "node:test";

import { chooseRecordingMimeType, videoFrameTimes } from "../src/video.js";

test("videoFrameTimes spaces samples at the requested fps", () => {
  const { fps, times } = videoFrameTimes(2, 10);
  assert.equal(fps, 10);
  assert.equal(times.length, 20);
  assert.equal(times[0], 0);
  assert.ok(Math.abs(times[1] - 0.1) < 1e-9);
  assert.ok(Math.abs(times[19] - 1.9) < 1e-9);
});

test("videoFrameTimes caps the frame count by lowering fps", () => {
  const { fps, times } = videoFrameTimes(20, 10, { maxFrames: 120 });
  assert.ok(Math.abs(fps - 6) < 1e-9);
  assert.equal(times.length, 120);
  assert.ok(times[119] < 20);
});

test("videoFrameTimes always yields one frame for very short videos", () => {
  assert.deepEqual(videoFrameTimes(0.05, 10).times, [0]);
});

test("videoFrameTimes rejects videos that cannot keep the 0.5 fps minimum", () => {
  const { fps, times } = videoFrameTimes(1200, 10, { maxFrames: 600 });
  assert.equal(fps, 0.5);
  assert.equal(times.length, 600);
  assert.throws(() => videoFrameTimes(1201, 10, { maxFrames: 600 }), /too long/);
});

test("videoFrameTimes validates its inputs", () => {
  assert.throws(() => videoFrameTimes(0, 10), /duration/);
  assert.throws(() => videoFrameTimes(1, 0), /fps/);
  assert.equal(videoFrameTimes(10, 0.5).fps, 0.5);
  assert.throws(() => videoFrameTimes(10, 0.49), /at least 0\.5/);
  assert.throws(() => videoFrameTimes(1, 10, { maxFrames: 0 }), /maxFrames/);
  assert.throws(() => videoFrameTimes(1, 10, { maxFrames: 1.5 }), /maxFrames/);
});

test("recording mime type prefers webm and falls back to mp4", () => {
  assert.equal(
    chooseRecordingMimeType(() => true),
    "video/webm;codecs=vp9",
  );
  assert.equal(
    chooseRecordingMimeType((type) => type === "video/mp4"),
    "video/mp4",
  );
  assert.equal(chooseRecordingMimeType(() => false), "");
});

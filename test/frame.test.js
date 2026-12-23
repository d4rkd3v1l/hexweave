import assert from "node:assert/strict";
import test from "node:test";

import { matrix480Geometry } from "../src/geometry.js";
import {
  createFrame,
  frameToBytes,
  framesToBytes,
  getLed,
  litCount,
  movieManifest,
  setLed,
  twinklyMovieBytes,
} from "../src/frame.js";
import {
  animationToJSON,
  parseAnimationJSON,
} from "../src/project.js";
import {
  CUSTOM_PROFILE_ID,
  DEFAULT_MANUAL_PROFILE,
  MANUAL_PROFILE_LIMITS,
  parseManualProfile,
  sanitizeManualProfile,
} from "../src/twinkly-color.js";

test("frame holds exactly one RGB triple per LED", () => {
  const frame = createFrame(480);
  assert.equal(frame.length, 480 * 3);
  assert.ok(frame.every((value) => value === 0));
});

test("setting one LED leaves every other LED untouched", () => {
  const frame = createFrame(480);
  setLed(frame, 123, [255, 0, 0]);
  assert.deepEqual(getLed(frame, 123), [255, 0, 0]);
  assert.equal(litCount(frame), 1);
  assert.deepEqual(getLed(frame, 122), [0, 0, 0]);
  assert.deepEqual(getLed(frame, 124), [0, 0, 0]);
});

test("native JSON export preserves geometry, timing and 480 ordered values per frame", () => {
  const geometry = matrix480Geometry();
  const first = createFrame(480);
  const second = createFrame(480);
  setLed(first, 0, [255, 0, 0]);
  setLed(first, 479, [0, 0, 255]);
  setLed(second, 0, [0, 255, 0]);

  const exported = animationToJSON([first, second], geometry, { fps: 10 });
  assert.equal(exported.format, "hexweave");
  assert.equal(exported.geometry.leds.length, 480);
  assert.equal(exported.animation.fps, 10);
  assert.equal(exported.animation.frameCount, 2);
  assert.equal(exported.animation.frames.length, 2);

  const ledList = exported.animation.frames[0].leds;
  assert.equal(ledList.length, 480);
  assert.deepEqual(ledList[0], { index: 0, rgb: [255, 0, 0] });
  assert.deepEqual(ledList[479], { index: 479, rgb: [0, 0, 255] });
  assert.deepEqual(ledList[1], { index: 1, rgb: [0, 0, 0] });
  assert.deepEqual(exported.animation.frames[1].leds[0], {
    index: 0,
    rgb: [0, 255, 0],
  });
});

test("raw export is RGB bytes per LED in index order", () => {
  const frame = createFrame(480);
  setLed(frame, 0, [1, 2, 3]);
  setLed(frame, 479, [4, 5, 6]);

  const bytes = frameToBytes(frame);
  assert.equal(bytes.length, 1440);
  assert.deepEqual([...bytes.slice(0, 3)], [1, 2, 3]);
  assert.deepEqual([...bytes.slice(1437)], [4, 5, 6]);
});

test("multi-frame raw export concatenates frames in order", () => {
  const first = createFrame(2);
  const second = createFrame(2);
  setLed(first, 0, [1, 2, 3]);
  setLed(first, 1, [4, 5, 6]);
  setLed(second, 0, [7, 8, 9]);
  setLed(second, 1, [10, 11, 12]);

  const bytes = framesToBytes([first, second]);
  assert.equal(bytes.length, 12);
  assert.deepEqual([...bytes], [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
});

test("native animation JSON round-trips through export and import", () => {
  const geometry = matrix480Geometry();
  const first = createFrame(480);
  const second = createFrame(480);
  setLed(first, 0, [255, 0, 0]);
  setLed(first, 479, [0, 0, 255]);
  setLed(second, 200, [12, 34, 56]);

  const exported = JSON.parse(
    JSON.stringify(animationToJSON([first, second], geometry, { fps: 12 })),
  );
  const imported = parseAnimationJSON(exported);
  assert.equal(imported.fps, 12);
  assert.equal(imported.frames.length, 2);
  assert.equal(imported.geometry.leds.length, 480);
  assert.deepEqual(imported.geometry.leds[0], geometry.leds[0]);
  assert.deepEqual(getLed(imported.frames[0], 0), [255, 0, 0]);
  assert.deepEqual(getLed(imported.frames[0], 479), [0, 0, 255]);
  assert.deepEqual(getLed(imported.frames[1], 200), [12, 34, 56]);
});

test("parseAnimationJSON rejects malformed files", () => {
  const geometry = matrix480Geometry();
  const frame = createFrame(480);
  const valid = animationToJSON([frame], geometry, { fps: 10 });

  assert.throws(() => parseAnimationJSON({}), /Unsupported animation/);
  assert.throws(
    () => parseAnimationJSON({ ...valid, animation: { ...valid.animation, fps: 0 } }),
    /invalid fps/,
  );
  assert.throws(
    () => parseAnimationJSON({ ...valid, animation: { fps: 10, frameCount: 1, frames: [] } }),
    /no frames/,
  );

  const shortFrame = JSON.parse(JSON.stringify(valid));
  shortFrame.animation.frames[0].leds.pop();
  assert.throws(() => parseAnimationJSON(shortFrame), /must contain 480 LEDs/);


  const badColor = JSON.parse(JSON.stringify(valid));
  badColor.animation.frames[0].leds[5].rgb = [0, 300, 0];
  assert.throws(() => parseAnimationJSON(badColor), /invalid RGB/);

  const badIndex = JSON.parse(JSON.stringify(valid));
  badIndex.animation.frames[0].leds[5].index = 480;
  assert.throws(() => parseAnimationJSON(badIndex), /invalid LED index/);

  const duplicate = JSON.parse(JSON.stringify(valid));
  duplicate.animation.frames[0].leds[6].index = 5;
  assert.throws(() => parseAnimationJSON(duplicate), /duplicate LED index/);
});

test("Twinkly movie bytes apply the app's 1.5 gamma with truncation", () => {
  const first = createFrame(2);
  setLed(first, 0, [0, 64, 96]);
  setLed(first, 1, [128, 160, 255]);
  const bytes = twinklyMovieBytes([first]);
  assert.deepEqual([...bytes], [0, 32, 58, 90, 126, 255]);
  assert.throws(() => twinklyMovieBytes([first], { gamma: 0 }), /Gamma/);
});

test("removed color presets and unknown names fall back to Off", () => {
  const frame = createFrame(3);
  setLed(frame, 0, [107, 109, 0]);
  setLed(frame, 1, [128, 64, 128]);
  setLed(frame, 2, [255, 255, 255]);
  const off = twinklyMovieBytes([frame]);
  for (const colorProfile of ["twinkly-matrix-480", "unknown"]) {
    assert.deepEqual([...twinklyMovieBytes([frame], { colorProfile })], [...off]);
    assert.equal(movieManifest([frame], 10, { colorProfile }).colorProfile, "off");
  }
});

test("custom manual defaults to Off values and applies supplied tuning parameters", () => {
  const frame = createFrame(5);
  setLed(frame, 0, [107, 109, 0]);
  setLed(frame, 1, [255, 255, 255]);
  setLed(frame, 2, [0, 0, 0]);
  setLed(frame, 3, [128, 64, 128]);
  setLed(frame, 4, [128, 128, 128]);
  const off = twinklyMovieBytes([frame]);
  const customDefault = twinklyMovieBytes([frame], {
    colorProfile: CUSTOM_PROFILE_ID,
    manualProfile: DEFAULT_MANUAL_PROFILE,
  });
  assert.deepEqual([...customDefault], [...off]);
  const manifest = movieManifest([frame], 10, {
    colorProfile: CUSTOM_PROFILE_ID,
    manualProfile: DEFAULT_MANUAL_PROFILE,
  });
  assert.equal(manifest.colorProfile, "custom");
  assert.deepEqual(manifest.colorProfileParams, {
    channelGamma: [1.5, 1.5, 1.5],
    channelGain: [1, 1, 1],
    saturationWeighted: false,
  });
  const tuned = sanitizeManualProfile({
    channelGamma: [1.22, 1.82, 1.5],
    channelGain: [1, 0.94, 1],
    saturationWeighted: true,
  });
  const tunedBytes = twinklyMovieBytes([frame], {
    colorProfile: CUSTOM_PROFILE_ID,
    manualProfile: tuned,
  });
  assert.deepEqual([...tunedBytes.slice(0, 3)], [88, 51, 0]);
  assert.deepEqual([...tunedBytes.slice(3, 6)], [255, 255, 255]);
  assert.deepEqual([...tunedBytes.slice(6, 9)], [0, 0, 0]);
  assert.deepEqual([...tunedBytes.slice(9, 12)], [100, 26, 90]);
  assert.deepEqual([...tunedBytes.slice(12, 15)], [90, 90, 90]);
  assert.throws(
    () => twinklyMovieBytes([frame], { colorProfile: CUSTOM_PROFILE_ID }),
    /Manual color profile/,
  );
  assert.deepEqual(
    sanitizeManualProfile({ channelGamma: [10, 0, 2], channelGain: [2, 0, 0.5] }).channelGamma,
    [MANUAL_PROFILE_LIMITS.gammaMax, MANUAL_PROFILE_LIMITS.gammaMin, 2],
  );
  assert.deepEqual(
    sanitizeManualProfile({ channelGamma: [1, 2, 3], channelGain: [2, 0, 0.5] }).channelGain,
    [MANUAL_PROFILE_LIMITS.gainMax, MANUAL_PROFILE_LIMITS.gainMin, 0.5],
  );
  assert.ok(parseManualProfile(DEFAULT_MANUAL_PROFILE));
  assert.equal(parseManualProfile({ channelGamma: [1, 2], channelGain: [1, 1, 1] }), null);
});

test("Twinkly movie manifest matches frame count, LED count and delay", () => {
  const frames = [createFrame(480), createFrame(480), createFrame(480)];
  assert.deepEqual(movieManifest(frames, 25), {
    format: "twinkly-movie",
    version: 1,
    profile: "RGB",
    ledCount: 480,
    frames: 3,
    frameDelayMs: 40,
    gamma: 1.5,
    colorProfile: "off",
  });
});

import assert from "node:assert/strict";
import test from "node:test";

import { createFrame, getLed, setLed } from "../src/frame.js";
import { matrix480Geometry } from "../src/geometry.js";
import { animationToJSON, parseAnimationJSON } from "../src/project.js";

const geometry = matrix480Geometry();

test("full animation JSON round-trips flat frames and fps", () => {
  const frames = [createFrame(480), createFrame(480)];
  setLed(frames[0], 0, [11, 22, 33]);
  setLed(frames[1], 7, [9, 8, 7]);

  const payload = JSON.parse(
    JSON.stringify(animationToJSON(frames, geometry, { fps: 12 })),
  );
  assert.equal(payload.format, "hexweave");
  assert.equal(payload.version, 1);
  assert.equal(payload.animation.layers, undefined);
  assert.equal(payload.animation.frames.length, 2);

  const parsed = parseAnimationJSON(payload);
  assert.equal(parsed.fps, 12);
  assert.equal(parsed.frames.length, 2);
  assert.equal(parsed.geometry.leds.length, 480);
  assert.deepEqual(getLed(parsed.frames[0], 0), [11, 22, 33]);
  assert.deepEqual(getLed(parsed.frames[1], 7), [9, 8, 7]);
});

test("legacy layered animation JSON loads from its composited frames", () => {
  const frame = createFrame(480);
  setLed(frame, 10, [1, 2, 3]);
  const payload = animationToJSON([frame], geometry, { fps: 5 });
  // Old files carried extra layer data; the frame list is authoritative now.
  payload.animation.layers = [
    {
      id: "effect-1",
      name: "Old",
      type: "effect",
      effect: "solid",
      color: [0, 0, 0],
      palette: "neon",
      text: "OLD",
      keyframes: [],
    },
  ];
  const parsed = parseAnimationJSON(JSON.parse(JSON.stringify(payload)));
  assert.equal(parsed.fps, 5);
  assert.equal(parsed.frames.length, 1);
  assert.deepEqual(getLed(parsed.frames[0], 10), [1, 2, 3]);
  assert.equal("layers" in parsed, false);
});

test("parseAnimationJSON rejects malformed animation files", () => {
  const frame = createFrame(480);
  const valid = animationToJSON([frame], geometry, { fps: 10 });

  assert.throws(() => parseAnimationJSON({}), /Unsupported animation/);
  assert.throws(
    () => parseAnimationJSON({ ...valid, version: 2 }),
    /Unsupported animation/,
  );
  assert.throws(
    () => parseAnimationJSON({ ...valid, animation: { ...valid.animation, fps: 0 } }),
    /invalid fps/,
  );
  assert.throws(
    () => parseAnimationJSON({ ...valid, animation: { ...valid.animation, fps: 1e400 } }),
    /invalid fps/,
  );
  assert.throws(
    () => parseAnimationJSON({ ...valid, animation: { ...valid.animation, fps: 1e9 } }),
    /invalid fps/,
  );
  assert.throws(
    () =>
      parseAnimationJSON({
        ...valid,
        animation: {
          ...valid.animation,
          frameCount: 601,
          frames: Array.from({ length: 601 }, () => valid.animation.frames[0]),
        },
      }),
    /more than 600 frames/,
  );
  assert.throws(
    () => parseAnimationJSON({ ...valid, animation: { fps: 10, frameCount: 1, frames: [] } }),
    /no frames/,
  );
  assert.throws(
    () =>
      parseAnimationJSON({
        ...valid,
        animation: { ...valid.animation, frameCount: 2 },
      }),
    /frameCount does not match/,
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

test("animationToJSON rejects an empty frame list and more than 600 frames", () => {
  assert.throws(() => animationToJSON([], geometry, { fps: 10 }), /at least one frame/);
  const tiny = {
    name: "one",
    leds: [{ index: 0, string: null, positionInString: null, x: 0, y: 0 }],
  };
  const frames = Array.from({ length: 601 }, () => createFrame(1));
  assert.throws(() => animationToJSON(frames, tiny, { fps: 10 }), /more than 600 frames/);
  assert.doesNotThrow(() => animationToJSON(frames.slice(0, 600), tiny, { fps: 10 }));
});

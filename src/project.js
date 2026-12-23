/**
 * Native HexWeave project model: a flat ordered list of RGB frames + fps.
 * animation.frames is the single source of truth; legacy v1 files that still
 * carry animation.layers load through their composited frames.
 */

import {
  createFrame,
  getLed,
  setLed,
} from "./frame.js";
import { validateGeometry } from "./geometry.js";

export const MAX_FRAMES = 600;

function assertFps(fps, label = "Animation") {
  if (typeof fps !== "number" || !Number.isFinite(fps) || fps < 0.5 || fps > 30) {
    throw new Error(`${label} has invalid fps: expected a finite number from 0.5 to 30.`);
  }
}

function isColor(value) {
  return (
    Array.isArray(value) &&
    value.length === 3 &&
    value.every((channel) => Number.isInteger(channel) && channel >= 0 && channel <= 255)
  );
}

function serializeFrame(frame) {
  const leds = [];
  for (let index = 0; index < frame.length / 3; index++) {
    leds.push({ index, rgb: getLed(frame, index) });
  }
  return { leds };
}

function parseFrame(frameJSON, ledCount, label) {
  if (!Array.isArray(frameJSON?.leds) || frameJSON.leds.length !== ledCount) {
    throw new Error(`${label} must contain ${ledCount} LEDs.`);
  }
  const frame = createFrame(ledCount);
  const seen = new Set();
  for (const entry of frameJSON.leds) {
    const { index, rgb } = entry ?? {};
    if (!Number.isInteger(index) || index < 0 || index >= ledCount) {
      throw new Error(`${label} has invalid LED index: ${index}`);
    }
    if (seen.has(index)) {
      throw new Error(`${label} has duplicate LED index: ${index}`);
    }
    if (!isColor(rgb)) {
      throw new Error(`${label} LED ${index} has invalid RGB.`);
    }
    seen.add(index);
    setLed(frame, index, rgb);
  }
  return frame;
}

export function animationToJSON(frames, geometry, { fps } = {}) {
  if (!Array.isArray(frames) || frames.length === 0) {
    throw new Error("Animation needs at least one frame.");
  }
  if (frames.length > MAX_FRAMES) {
    throw new Error(`Animation has more than ${MAX_FRAMES} frames.`);
  }
  assertFps(fps);
  return {
    format: "hexweave",
    version: 1,
    geometry: { name: geometry.name, leds: geometry.leds },
    animation: {
      fps,
      frameCount: frames.length,
      frames: frames.map(serializeFrame),
    },
  };
}

export function parseAnimationJSON(payload) {
  if (!payload || payload.format !== "hexweave" || payload.version !== 1) {
    throw new Error("Unsupported animation file: expected hexweave format v1.");
  }
  const geometry = validateGeometry(payload.geometry);
  const { animation } = payload;
  if (!animation || !Array.isArray(animation.frames) || animation.frames.length === 0) {
    throw new Error("Animation file has no frames.");
  }
  assertFps(animation.fps, "Animation file");
  if (animation.frames.length > MAX_FRAMES) {
    throw new Error(`Animation file has more than ${MAX_FRAMES} frames.`);
  }
  const ledCount = geometry.leds.length;
  if (animation.frameCount !== undefined && animation.frameCount !== animation.frames.length) {
    throw new Error("Animation frameCount does not match its frames.");
  }
  const frames = animation.frames.map((frameJSON, frameIndex) =>
    parseFrame(frameJSON, ledCount, `Frame ${frameIndex}`),
  );

  return {
    geometry: { name: payload.geometry.name ?? "imported", leds: geometry.leds },
    fps: animation.fps,
    frames,
  };
}

/**
 * A frame is exactly one RGB triple per LED, stored in hardware index order.
 * Frames are the single source of truth for preview and export.
 */

import {
  CUSTOM_PROFILE_ID,
  DEFAULT_TWINKLY_COLOR_PROFILE,
  normalizeTwinklyColorProfile,
  parseManualProfile,
  twinklyColorProfile,
} from "./twinkly-color.js";

export function createFrame(ledCount) {
  return new Uint8ClampedArray(ledCount * 3);
}

export function setLed(frame, index, [r, g, b]) {
  const offset = index * 3;
  frame[offset] = r;
  frame[offset + 1] = g;
  frame[offset + 2] = b;
}

export function getLed(frame, index) {
  const offset = index * 3;
  return [frame[offset], frame[offset + 1], frame[offset + 2]];
}

export function litCount(frame) {
  let count = 0;
  for (let offset = 0; offset < frame.length; offset += 3) {
    if (frame[offset] + frame[offset + 1] + frame[offset + 2] > 0) count++;
  }
  return count;
}

/** Raw device-style payload: RGB bytes per LED, no headers. */
export function frameToBytes(frame) {
  return Uint8Array.from(frame);
}

/** Raw movie payload: frames concatenated with no separators. */
export function framesToBytes(frames) {
  if (frames.length === 0) throw new Error("No frames to export.");
  const frameSize = frames[0].length;
  const bytes = new Uint8Array(frameSize * frames.length);
  frames.forEach((frame, index) => {
    if (frame.length !== frameSize) {
      throw new Error(`Frame ${index} has a different size.`);
    }
    bytes.set(frame, index * frameSize);
  });
  return bytes;
}

/**
 * Twinkly movie playback applies 1.5 gamma to its channels before building
 * its movie buffer. Match that byte-array conversion (truncation) here so
 * direct movie pushes look like the editor preview.
 */
export const TWINKLY_MOVIE_GAMMA = 1.5;

/** Twinkly movie payload: frames gamma-corrected, color-balanced and concatenated. */
export function twinklyMovieBytes(
  frames,
  {
    gamma = TWINKLY_MOVIE_GAMMA,
    colorProfile = DEFAULT_TWINKLY_COLOR_PROFILE,
    manualProfile = null,
  } = {},
) {
  if (!Number.isFinite(gamma) || gamma <= 0) {
    throw new Error("Gamma must be a positive finite number.");
  }
  if (frames.length === 0) throw new Error("No frames to export.");
  const raw = framesToBytes(frames);
  const bytes = new Uint8Array(raw.length);
  let profile;
  if (colorProfile === CUSTOM_PROFILE_ID) {
    profile = parseManualProfile(manualProfile);
    if (!profile) {
      throw new Error("Manual color profile is missing or invalid.");
    }
  } else {
    profile = twinklyColorProfile(colorProfile);
  }
  const channelGamma = profile.channelGamma ?? [gamma, gamma, gamma];
  const channelGain = profile.channelGain ?? [1, 1, 1];
  const channelValue = (value, exponent, gain = 1) =>
    value === 0
      ? 0
      : Math.min(255, Math.floor(255 * (value / 255) ** exponent * gain));
  for (let offset = 0; offset < raw.length; offset += 3) {
    const r = raw[offset];
    const g = raw[offset + 1];
    const b = raw[offset + 2];
    if (!profile.saturationWeighted) {
      bytes[offset] = channelValue(r, channelGamma[0], channelGain[0]);
      bytes[offset + 1] = channelValue(g, channelGamma[1], channelGain[1]);
      bytes[offset + 2] = channelValue(b, channelGamma[2], channelGain[2]);
      continue;
    }
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const weight = max === 0 ? 0 : (max - min) / max;
    const blend = (value, channel) => {
      const base = channelValue(value, gamma);
      if (weight === 0) return base;
      const corrected = channelValue(
        value,
        channelGamma[channel],
        channelGain[channel],
      );
      return Math.round(base + (corrected - base) * weight);
    };
    bytes[offset] = blend(r, 0);
    bytes[offset + 1] = blend(g, 1);
    bytes[offset + 2] = blend(b, 2);
  }
  return bytes;
}

/** Companion metadata for the Twinkly movie upload pair (frames.rgb + manifest). */
export function movieManifest(
  frames,
  fps,
  {
    colorProfile = DEFAULT_TWINKLY_COLOR_PROFILE,
    manualProfile = null,
  } = {},
) {
  if (frames.length === 0) throw new Error("No frames to export.");
  const manual =
    colorProfile === CUSTOM_PROFILE_ID ? parseManualProfile(manualProfile) : null;
  const manifest = {
    format: "twinkly-movie",
    version: 1,
    profile: "RGB",
    ledCount: frames[0].length / 3,
    frames: frames.length,
    frameDelayMs: Math.max(1, Math.round(1000 / fps)),
    gamma: TWINKLY_MOVIE_GAMMA,
    colorProfile: normalizeTwinklyColorProfile(colorProfile, {
      custom: Boolean(manual),
    }),
  };
  if (manual) {
    manifest.colorProfileParams = {
      channelGamma: [...manual.channelGamma],
      channelGain: [...manual.channelGain],
      saturationWeighted: manual.saturationWeighted,
    };
  }
  return manifest;
}

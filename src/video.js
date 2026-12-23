/**
 * Video helpers. Frame sampling is browser-only, but timing/mime selection
 * stays pure so it can be tested under node --test.
 */

/** Choose evenly spaced frame times, lowering fps to respect maxFrames. */
export function videoFrameTimes(duration, fps, { maxFrames = 120 } = {}) {
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new Error("Video duration must be positive.");
  }
  if (!Number.isFinite(fps) || fps <= 0) {
    throw new Error("Video fps must be positive.");
  }
  if (!Number.isInteger(maxFrames) || maxFrames <= 0) {
    throw new Error("maxFrames must be a positive integer.");
  }
  const effectiveFps = Math.min(fps, maxFrames / duration);
  const times = [];
  for (let index = 0; index < maxFrames; index++) {
    const time = index / effectiveFps;
    if (time >= duration) break;
    times.push(time);
  }
  if (times.length === 0) {
    times.push(0);
    return { fps: effectiveFps, times };
  }
  return { fps: effectiveFps, times };
}

const RECORDING_TYPES = [
  "video/webm;codecs=vp9",
  "video/webm;codecs=vp8",
  "video/webm",
  "video/mp4",
];

export function chooseRecordingMimeType(isTypeSupported) {
  return RECORDING_TYPES.find((type) => isTypeSupported(type)) ?? "";
}

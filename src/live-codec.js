/**
 * Compact live-preview snapshot encoding shared by the MCP server (Node) and
 * the read-only live page (browser). Frames are carried as base64 raw RGB
 * bytes (one string per frame), geometry and fps stay plain JSON.
 */

function bytesToBase64(bytes) {
  let binary = "";
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(text) {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

export function encodeLiveSnapshot({ geometry, fps, frames, savedPath = null, tool = null }) {
  if (!geometry || !Array.isArray(geometry.leds) || geometry.leds.length === 0) {
    throw new Error("Live snapshot needs geometry with LEDs.");
  }
  if (typeof fps !== "number" || !Number.isFinite(fps) || fps < 0.5 || fps > 30) {
    throw new Error("Live snapshot needs an fps from 0.5 to 30.");
  }
  if (!Array.isArray(frames) || frames.length === 0) {
    throw new Error("Live snapshot needs at least one frame.");
  }
  const frameSize = geometry.leds.length * 3;
  for (const frame of frames) {
    if (!frame || frame.length !== frameSize) {
      throw new Error(`Live snapshot frame must contain ${frameSize} bytes.`);
    }
  }
  return {
    geometry: { name: geometry.name ?? "geometry", leds: geometry.leds },
    fps,
    frameCount: frames.length,
    frameBytes: frameSize,
    frames: frames.map((frame) => bytesToBase64(frame)),
    ...(savedPath ? { savedPath } : {}),
    ...(tool ? { tool } : {}),
  };
}

export function decodeLiveSnapshot(snapshot) {
  const geometry = snapshot?.geometry;
  if (
    !geometry ||
    !Array.isArray(geometry.leds) ||
    geometry.leds.length === 0 ||
    geometry.leds.some((led) => !led || !Number.isInteger(led.index))
  ) {
    throw new Error("Live snapshot has invalid geometry.");
  }
  const fps = snapshot.fps;
  if (typeof fps !== "number" || !Number.isFinite(fps) || fps < 0.5 || fps > 30) {
    throw new Error("Live snapshot has invalid fps.");
  }
  if (!Array.isArray(snapshot.frames) || snapshot.frames.length === 0) {
    throw new Error("Live snapshot has no frames.");
  }
  if (
    snapshot.frameCount !== undefined &&
    snapshot.frameCount !== snapshot.frames.length
  ) {
    throw new Error("Live snapshot frameCount does not match frames.");
  }
  const frameSize = geometry.leds.length * 3;
  const frames = snapshot.frames.map((encoded, index) => {
    if (typeof encoded !== "string") {
      throw new Error(`Live snapshot frame ${index} is not base64 text.`);
    }
    const bytes = base64ToBytes(encoded);
    if (bytes.length !== frameSize) {
      throw new Error(`Live snapshot frame ${index} must contain ${frameSize} bytes.`);
    }
    return Uint8ClampedArray.from(bytes);
  });
  return {
    geometry: { name: geometry.name ?? "live", leds: geometry.leds },
    fps,
    frames,
    savedPath: typeof snapshot.savedPath === "string" ? snapshot.savedPath : null,
    tool: typeof snapshot.tool === "string" ? snapshot.tool : null,
  };
}

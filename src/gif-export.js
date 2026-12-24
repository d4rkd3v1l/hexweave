/**
 * GIF export for the Twinkly app's FX-Wizard importer. Renders each LED's
 * color into its nearest-LED cell on a panel-aspect rectangle (no sparse dots),
 * then encodes a GIF89a with a fixed 6x6x6 color cube.
 */

import { buildCellMap, fitRasterSize } from "./raster.js";
import { encodeGif } from "./gif.js";

export const GIF_PALETTE = [];
for (let r = 0; r < 6; r++) {
  for (let g = 0; g < 6; g++) {
    for (let b = 0; b < 6; b++) {
      GIF_PALETTE.push([r * 51, g * 51, b * 51]);
    }
  }
}

export function paletteIndex(r, g, b) {
  const level = (value) => Math.round(value / 51);
  return level(r) * 36 + level(g) * 6 + level(b);
}

function renderGifFrame(geometry, cellMap, width, height, frame) {
  const colorByLed = new Uint8Array(geometry.leds.length);
  for (const led of geometry.leds) {
    const offset = led.index * 3;
    colorByLed[led.index] = paletteIndex(
      frame[offset],
      frame[offset + 1],
      frame[offset + 2],
    );
  }
  const image = new Uint8Array(width * height);
  for (let pixel = 0; pixel < image.length; pixel++) {
    image[pixel] = colorByLed[cellMap[pixel]];
  }
  return image;
}

export function renderGifPixels(geometry, frames, { maxSize = 240 } = {}) {
  const { width, height } = fitRasterSize(geometry.leds, maxSize);
  const cellMap = buildCellMap(geometry.leds, width, height);
  const pixels = frames.map((frame) =>
    renderGifFrame(geometry, cellMap, width, height, frame),
  );
  return { width, height, palette: GIF_PALETTE, pixels };
}

export function encodeAnimationGif(frames, geometry, { fps, maxSize = 240 }) {
  if (frames.length === 0) throw new Error("No frames to export.");
  const { width, height } = fitRasterSize(geometry.leds, maxSize);
  const cellMap = buildCellMap(geometry.leds, width, height);
  const bytes = encodeGif({
    width,
    height,
    palette: GIF_PALETTE,
    frameCount: frames.length,
    getFrame: (index) => renderGifFrame(geometry, cellMap, width, height, frames[index]),
    delayMs: 1000 / fps,
    loop: 0,
  });
  return { bytes, width, height, frameCount: frames.length };
}

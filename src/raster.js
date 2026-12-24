/**
 * Truecolor raster helpers: fit the LED bounds into a bitmap and assign each
 * pixel to its nearest LED. Shared by PNG and GIF export.
 */

import { geometryBounds } from "./geometry.js";

export function fitRasterSize(leds, maxSize) {
  const bounds = geometryBounds(leds);
  const aspect =
    bounds.width > 0 && bounds.height > 0 ? bounds.width / bounds.height : 1;
  const width = aspect >= 1 ? maxSize : Math.max(1, Math.round(maxSize * aspect));
  const height = aspect >= 1 ? Math.max(1, Math.round(maxSize / aspect)) : maxSize;
  return { width, height };
}

const cellMapCache = new WeakMap();

export function buildCellMap(leds, width, height) {
  let cachedBySize = cellMapCache.get(leds);
  if (!cachedBySize) {
    cachedBySize = new Map();
    cellMapCache.set(leds, cachedBySize);
  }
  const cacheKey = `${width}x${height}`;
  const cached = cachedBySize.get(cacheKey);
  if (cached) return cached;
  const bounds = geometryBounds(leds);
  const cellMap = new Int32Array(width * height);
  for (let py = 0; py < height; py++) {
    const gy = bounds.minY + ((py + 0.5) / height) * bounds.height;
    for (let px = 0; px < width; px++) {
      const gx = bounds.minX + ((px + 0.5) / width) * bounds.width;
      let nearest = leds[0];
      let nearestDistance = Infinity;
      for (const led of leds) {
        const distance = (led.x - gx) ** 2 + (led.y - gy) ** 2;
        if (distance < nearestDistance) {
          nearestDistance = distance;
          nearest = led;
        }
      }
      cellMap[py * width + px] = nearest.index;
    }
  }
  cachedBySize.set(cacheKey, cellMap);
  return cellMap;
}

export function rasterizeFrame(geometry, frame, { maxSize = 480 } = {}) {
  const { width, height } = fitRasterSize(geometry.leds, maxSize);
  const cellMap = buildCellMap(geometry.leds, width, height);
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let pixel = 0; pixel < cellMap.length; pixel++) {
    const offset = cellMap[pixel] * 3;
    rgba[pixel * 4] = frame[offset];
    rgba[pixel * 4 + 1] = frame[offset + 1];
    rgba[pixel * 4 + 2] = frame[offset + 2];
    rgba[pixel * 4 + 3] = 255;
  }
  return { width, height, rgba };
}

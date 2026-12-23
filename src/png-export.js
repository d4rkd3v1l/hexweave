/** Static PNG export of a single frame using the shared nearest-LED raster. */

import { encodePng } from "./png.js";
import { rasterizeFrame } from "./raster.js";

export function frameToPng(frame, geometry, { maxSize = 480 } = {}) {
  const { width, height, rgba } = rasterizeFrame(geometry, frame, { maxSize });
  return { bytes: encodePng(width, height, rgba), width, height };
}

/**
 * Geometry-aware image sampling: physical LED positions -> source pixels.
 * Pure JS, no DOM, so it runs in the browser and under node --test.
 */

import { createFrame, setLed } from "./frame.js";
import { geometryBounds } from "./geometry.js";

const FIT_MODES = new Set(["fit", "fill", "stretch"]);
const SAMPLE_MODES = new Set(["nearest", "bilinear"]);
const EPSILON = 1e-9;

/**
 * Sample a source RGBA image at every LED's physical position into one RGB frame.
 * @param {Array} leds geometry.leds
 * @param {{width:number, height:number, data:Uint8Array|Uint8ClampedArray}} image RGBA pixels, row-major, length width*height*4
 * @param {object} [options]
 * @param {"fit"|"fill"|"stretch"} [options.fit="fit"] how the image is placed in the LED bounds
 * @param {"nearest"|"bilinear"} [options.sample="bilinear"] pixel interpolation
 * @param {[number,number,number]} [options.background=[0,0,0]] color outside the image (fit letterbox) and behind transparency
 * @param {number} [options.sourceWidth] original image width when `image` is a downscaled raster
 * @param {number} [options.sourceHeight] original image height when `image` is a downscaled raster
 * @returns {Uint8ClampedArray} frame indexed by hardware index (leds.length*3)
 */
export function sampleImageToFrame(leds, image, options = {}) {
  if (!Array.isArray(leds)) {
    throw new Error("leds must be an array.");
  }
  const {
    fit = "fit",
    sample = "bilinear",
    background = [0, 0, 0],
    sourceWidth,
    sourceHeight,
  } = options ?? {};
  if (!FIT_MODES.has(fit)) {
    throw new Error(`Invalid fit mode: ${fit}`);
  }
  if (!SAMPLE_MODES.has(sample)) {
    throw new Error(`Invalid sample mode: ${sample}`);
  }
  if (
    !Array.isArray(background) ||
    background.length !== 3 ||
    !background.every((value) => Number.isFinite(value))
  ) {
    throw new Error("background must be an [r, g, b] array.");
  }

  const { width, height, data } = image ?? {};
  if (!Number.isInteger(width) || width <= 0 || !Number.isInteger(height) || height <= 0) {
    throw new Error("image width and height must be positive integers.");
  }
  if (!data || data.length !== width * height * 4) {
    throw new Error("image.data length must equal width * height * 4.");
  }

  const layoutWidth = sourceWidth === undefined ? width : sourceWidth;
  const layoutHeight = sourceHeight === undefined ? height : sourceHeight;
  if (
    !Number.isInteger(layoutWidth) ||
    layoutWidth <= 0 ||
    !Number.isInteger(layoutHeight) ||
    layoutHeight <= 0
  ) {
    throw new Error("sourceWidth and sourceHeight must be positive integers.");
  }

  const frame = createFrame(leds.length);
  if (leds.length === 0) return frame;

  const { minX, minY, width: boundsWidth, height: boundsHeight } = geometryBounds(leds);

  // Place the image rectangle in the bounds rectangle.
  let drawnWidth;
  let drawnHeight;
  if (fit === "stretch") {
    drawnWidth = boundsWidth;
    drawnHeight = boundsHeight;
  } else {
    // A zero-sized bounds axis does not constrain the aspect ratio.
    const widthRatio = boundsWidth > 0 ? boundsWidth / layoutWidth : null;
    const heightRatio = boundsHeight > 0 ? boundsHeight / layoutHeight : null;
    let scale;
    if (fit === "fit") {
      scale = Math.min(widthRatio ?? Infinity, heightRatio ?? Infinity);
    } else {
      scale = Math.max(widthRatio ?? -Infinity, heightRatio ?? -Infinity);
    }
    if (!Number.isFinite(scale)) scale = 0;
    drawnWidth = layoutWidth * scale;
    drawnHeight = layoutHeight * scale;
  }
  const left = minX + (boundsWidth - drawnWidth) / 2;
  const top = minY + (boundsHeight - drawnHeight) / 2;

  for (const led of leds) {
    if (!Number.isInteger(led.index) || led.index < 0 || led.index >= leds.length) {
      throw new Error(`Invalid LED hardware index: ${led.index}`);
    }
    if (!Number.isFinite(led.x) || !Number.isFinite(led.y)) {
      throw new Error(`LED ${led.index} has non-finite coordinates.`);
    }

    // Degenerate bounds (a single LED or a straight line) sample the image centre
    // on the collapsed axis instead of dividing by zero.
    let u = drawnWidth > 0 ? (led.x - left) / drawnWidth : 0.5;
    let v = drawnHeight > 0 ? (led.y - top) / drawnHeight : 0.5;

    let rgb;
    if (
      fit === "fit" &&
      (u < -EPSILON || u > 1 + EPSILON || v < -EPSILON || v > 1 + EPSILON)
    ) {
      rgb = background;
    } else {
      u = Math.min(1, Math.max(0, u));
      v = Math.min(1, Math.max(0, v));
      rgb = samplePixel(data, width, height, u, v, sample, background);
    }
    setLed(frame, led.index, rgb.map(toByte));
  }

  return frame;
}

function samplePixel(data, width, height, u, v, mode, background) {
  // Pixel centres sit at 0.5, 1.5, ...; clamping keeps edge samples on the image.
  const x = u * width - 0.5;
  const y = v * height - 0.5;

  if (mode === "nearest") {
    const ix = clamp(Math.round(x), 0, width - 1);
    const iy = clamp(Math.round(y), 0, height - 1);
    const offset = (iy * width + ix) * 4;
    return composite(
      data[offset],
      data[offset + 1],
      data[offset + 2],
      data[offset + 3],
      background,
    );
  }

  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const tx = x - x0;
  const ty = y - y0;
  const cx0 = clamp(x0, 0, width - 1);
  const cx1 = clamp(x0 + 1, 0, width - 1);
  const cy0 = clamp(y0, 0, height - 1);
  const cy1 = clamp(y0 + 1, 0, height - 1);

  // Composite each source pixel over the background first, then interpolate;
  // interpolating straight RGBA and compositing once would dim edges by alpha twice.
  const top = mixRgb(
    compositeAt(data, width, cx0, cy0, background),
    compositeAt(data, width, cx1, cy0, background),
    tx,
  );
  const bottom = mixRgb(
    compositeAt(data, width, cx0, cy1, background),
    compositeAt(data, width, cx1, cy1, background),
    tx,
  );
  return mixRgb(top, bottom, ty);
}

function compositeAt(data, width, x, y, background) {
  const offset = (y * width + x) * 4;
  return composite(
    data[offset],
    data[offset + 1],
    data[offset + 2],
    data[offset + 3],
    background,
  );
}

function mixRgb(a, b, t) {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
}

function composite(r, g, b, alpha, background) {
  const a = alpha / 255;
  return [
    r * a + background[0] * (1 - a),
    g * a + background[1] * (1 - a),
    b * a + background[2] * (1 - a),
  ];
}

function toByte(value) {
  return Math.min(255, Math.max(0, Math.round(value)));
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

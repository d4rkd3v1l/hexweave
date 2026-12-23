/** Canvas preview: draws the physical geometry, never a rectangular grid. */

import { geometryBounds } from "./geometry.js";

function radiusForScale(scale, ledScale) {
  const baseRadius = Math.max(4, Math.min(14, scale * 1.2));
  return Math.max(1.5, baseRadius * ledScale);
}

export function computeView(leds, width, height, padding = 56, ledScale = 1) {
  const bounds = geometryBounds(leds);
  const minX = bounds.minX;
  const minY = bounds.minY;
  const spanX = Math.max(bounds.width, 1e-6);
  const spanY = Math.max(bounds.height, 1e-6);
  const scale = Math.min((width - 2 * padding) / spanX, (height - 2 * padding) / spanY);
  return {
    scale,
    offsetX: (width - spanX * scale) / 2 - minX * scale,
    offsetY: (height - spanY * scale) / 2 - minY * scale,
    ledRadius: radiusForScale(scale, ledScale),
    ledScale,
  };
}

/** Change LED dot size without moving the fit view. */
export function setLedScale(view, ledScale) {
  return { ...view, ledScale, ledRadius: radiusForScale(view.scale, ledScale) };
}

function project(led, view) {
  return {
    x: led.x * view.scale + view.offsetX,
    y: led.y * view.scale + view.offsetY,
  };
}

export function drawScene(
  ctx,
  geometry,
  frame,
  selectedIndex,
  view,
  { brightness = 1, glow = false, hoverIndex = null } = {},
) {
  const { width, height } = ctx.canvas;
  ctx.fillStyle = "#06080b";
  ctx.fillRect(0, 0, width, height);

  const channel = (value) => Math.max(0, Math.min(255, Math.round(value * brightness)));
  for (const led of geometry.leds) {
    const point = project(led, view);
    const offset = led.index * 3;
    const r = channel(frame[offset]);
    const g = channel(frame[offset + 1]);
    const b = channel(frame[offset + 2]);
    const lit = r + g + b > 0;

    ctx.beginPath();
    ctx.arc(point.x, point.y, view.ledRadius, 0, Math.PI * 2);
    ctx.fillStyle = lit ? `rgb(${r} ${g} ${b})` : "#161b22";
    if (glow && lit) {
      ctx.shadowColor = `rgba(${r}, ${g}, ${b}, 0.85)`;
      ctx.shadowBlur = view.ledRadius * 1.5;
    }
    ctx.fill();
    if (glow) ctx.shadowBlur = 0;
  }

  if (hoverIndex !== null && hoverIndex !== selectedIndex) {
    const led = geometry.leds.find((candidate) => candidate.index === hoverIndex);
    if (led) {
      const point = project(led, view);
      ctx.beginPath();
      ctx.arc(point.x, point.y, view.ledRadius + 3, 0, Math.PI * 2);
      ctx.strokeStyle = "#57d6ff";
      ctx.lineWidth = 1.75;
      ctx.stroke();
    }
  }

  if (selectedIndex !== null) {
    const led = geometry.leds.find((candidate) => candidate.index === selectedIndex);
    if (led) {
      const point = project(led, view);
      ctx.beginPath();
      ctx.arc(point.x, point.y, view.ledRadius + 4, 0, Math.PI * 2);
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }
  }
}

export function hitTest(geometry, view, x, y) {
  let nearest = null;
  let nearestDistance = (view.ledRadius + 8) ** 2;
  for (const led of geometry.leds) {
    const point = project(led, view);
    const distance = (point.x - x) ** 2 + (point.y - y) ** 2;
    if (distance <= nearestDistance) {
      nearest = led;
      nearestDistance = distance;
    }
  }
  return nearest ? nearest.index : null;
}

import assert from "node:assert/strict";
import test from "node:test";

import { createFrame, setLed } from "../src/frame.js";
import { matrix480Geometry } from "../src/geometry.js";
import { computeView, drawScene, hitTest, setLedScale } from "../src/render.js";

function strokeRecorder() {
  const strokes = [];
  const ctx = {
    canvas: { width: 32, height: 32 },
    fillRect() {},
    beginPath() {},
    arc() {},
    fill() {},
    stroke() {
      strokes.push({ strokeStyle: this.strokeStyle, lineWidth: this.lineWidth });
    },
  };
  return { ctx, strokes };
}

test("view fits all LEDs inside the padded canvas and centers them", () => {
  const geometry = matrix480Geometry();
  const view = computeView(geometry.leds, 900, 900, 56);
  for (const led of geometry.leds) {
    const x = led.x * view.scale + view.offsetX;
    const y = led.y * view.scale + view.offsetY;
    assert.ok(x >= 56 - 1e-6 && x <= 844 + 1e-6);
    assert.ok(y >= 56 - 1e-6 && y <= 844 + 1e-6);
  }
});

test("LED size scales the preview radius", () => {
  const geometry = matrix480Geometry();
  const normal = computeView(geometry.leds, 900, 900);
  const large = computeView(geometry.leds, 900, 900, 56, 2);
  assert.ok(Math.abs(large.ledRadius - normal.ledRadius * 2) < 1e-9);
});

test("preview brightness scales drawn LED colors without touching the frame", () => {
  const geometry = matrix480Geometry();
  const frame = createFrame(480);
  setLed(frame, 0, [200, 100, 40]);
  const fills = [];
  const ctx = {
    canvas: { width: 32, height: 32 },
    fillRect() {},
    beginPath() {},
    arc() {},
    fill() {
      fills.push(this.fillStyle);
    },
  };
  drawScene(ctx, geometry, frame, null, computeView(geometry.leds, 32, 32), {
    brightness: 0.5,
    glow: true,
  });
  assert.ok(fills.includes("rgb(100 50 20)"));
  assert.deepEqual([...frame.slice(0, 3)], [200, 100, 40]);
});

test("LED scale changes radius only without moving the fit view", () => {
  const geometry = matrix480Geometry();
  const view = computeView(geometry.leds, 900, 900);
  const resized = setLedScale(view, 2);
  assert.equal(resized.scale, view.scale);
  assert.equal(resized.offsetX, view.offsetX);
  assert.equal(resized.offsetY, view.offsetY);
  assert.ok(Math.abs(resized.ledRadius - view.ledRadius * 2) < 1e-9);
});

test("hit test selects the LED under the pointer and ignores empty space", () => {
  const geometry = matrix480Geometry();
  const view = computeView(geometry.leds, 900, 900);
  const target = geometry.leds[123];
  const px = target.x * view.scale + view.offsetX;
  const py = target.y * view.scale + view.offsetY;

  assert.equal(hitTest(geometry, view, px + 2, py - 2), 123);
  assert.equal(hitTest(geometry, view, 1, 1), null);
});

test("hovered LED gets an accent ring; selection keeps the white ring", () => {
  const geometry = matrix480Geometry();
  const frame = createFrame(480);
  const view = computeView(geometry.leds, 900, 900);

  const hovered = strokeRecorder();
  drawScene(hovered.ctx, geometry, frame, null, view, { hoverIndex: 5 });
  assert.deepEqual(hovered.strokes, [{ strokeStyle: "#57d6ff", lineWidth: 1.75 }]);

  const both = strokeRecorder();
  drawScene(both.ctx, geometry, frame, 5, view, { hoverIndex: 5 });
  assert.deepEqual(both.strokes, [{ strokeStyle: "#ffffff", lineWidth: 2.5 }]);

  const none = strokeRecorder();
  drawScene(none.ctx, geometry, frame, null, view, { hoverIndex: null });
  assert.equal(none.strokes.length, 0);
});

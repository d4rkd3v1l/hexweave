import assert from "node:assert/strict";
import test from "node:test";

import { installFakeDom } from "../test-support/fake-dom.js";
import { createFrame, setLed } from "../src/frame.js";
import { matrix480Geometry } from "../src/geometry.js";
import { encodeLiveSnapshot } from "../src/live-codec.js";

const dom = installFakeDom();
class FakeEventSource {
  static instances = [];
  constructor(url) {
    this.url = url;
    FakeEventSource.instances.push(this);
  }
}
globalThis.EventSource = FakeEventSource;
let fetchCount = 0;
globalThis.fetch = async (url) => {
  fetchCount += 1;
  if (url === "/api/state") {
    return { ok: true, json: async () => ({ preview: null, activity: null }) };
  }
  throw new Error(`Unexpected fetch ${url}`);
};
await import("../src/live.js");

test("live page does not poll while SSE is connected and falls back on error", async () => {
  const source = FakeEventSource.instances[0];
  assert.ok(source);
  assert.equal(fetchCount, 0);
  source.onopen?.();
  assert.equal(fetchCount, 0);
  source.onerror?.();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.ok(fetchCount >= 1);
  source.onopen?.();
});

test("live page renders an SSE preview and its frame strip", () => {
  const source = FakeEventSource.instances[0];
  const geometry = matrix480Geometry();
  const frame = createFrame(480);
  setLed(frame, 0, [255, 0, 0]);
  const snapshot = encodeLiveSnapshot({
    geometry,
    fps: 10,
    frames: [frame, createFrame(480)],
    tool: "render_animation",
  });
  source.onmessage?.({ data: JSON.stringify({ type: "preview", hubId: "hub", seq: 1, ...snapshot }) });
  assert.equal(dom.getElement("live-frame-label").textContent.startsWith("Frame 1 / 2"), true);
  const strip = dom.getElement("live-strip");
  assert.equal(strip.children.length, 2);
  const firstButton = strip.children[0];
  assert.equal(firstButton.children[0].width, 160);

  const changed = createFrame(480);
  setLed(changed, 1, [0, 0, 255]);
  const second = encodeLiveSnapshot({
    geometry,
    fps: 10,
    frames: [changed, createFrame(480)],
    tool: "render_animation",
  });
  source.onmessage?.({ data: JSON.stringify({ type: "preview", hubId: "hub", seq: 2, ...second }) });
  assert.equal(strip.children[0], firstButton);
  assert.equal(strip.children[0].children[0].width, 160);
});

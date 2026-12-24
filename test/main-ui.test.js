import assert from "node:assert/strict";
import test from "node:test";

import { installFakeDom } from "../test-support/fake-dom.js";
import { createFrame } from "../src/frame.js";
import { matrix480Geometry } from "../src/geometry.js";
import { animationToJSON } from "../src/project.js";
import { computeView } from "../src/render.js";

const dom = installFakeDom({
  widgets: ["preview", "animation", "drawing", "export", "twinkly", "import", "geometry"],
  savedLayout: {
    columnItems: [["preview"], ["animation"], ["drawing", "export", "twinkly", "import", "geometry"]],
    sizes: { preview: { height: 400 } },
  },
});
await import("../src/main.js");

test("editor boot keeps saved widget heights", () => {
  assert.equal(dom.cards.get("preview").style.height, "400px");
});

test("editor FPS changes are undoable and restored by undo", () => {
  const fps = dom.getElement("fps");
  fps.value = "24";
  fps.dispatch("change");
  assert.equal(fps.value, "24");
  const undo = dom.getElement("undo");
  assert.equal(undo.disabled, false);
  undo.dispatch("click");
  assert.equal(fps.value, "10");
});

test("manual profile reset persists default values", () => {
  const profile = dom.getElement("twinkly-color-profile");
  profile.value = "custom";
  profile.dispatch("change");
  const gammaR = dom.getElement("manual-gamma-r");
  gammaR.value = "2.2";
  gammaR.dispatch("input");
  let stored = JSON.parse(dom.storage.getItem("hexweave-twinkly-custom-profile"));
  assert.equal(stored.channelGamma[0], 2.2);
  dom.getElement("manual-reset").dispatch("click");
  stored = JSON.parse(dom.storage.getItem("hexweave-twinkly-custom-profile"));
  assert.equal(stored.channelGamma[0], 1.5);
  assert.equal(stored.channelGain[0], 1);
});

test("frame strip stays in sync when duplicating and deleting frames", () => {
  const strip = dom.getElement("frame-strip");
  const duplicate = dom.getElement("duplicate-frame");
  const add = dom.getElement("add-frame");
  const remove = dom.getElement("delete-frame");
  add.dispatch("click");
  assert.equal(strip.children.length, 2);
  assert.equal(dom.getElement("frame-label").textContent.startsWith("Frame 2 / 2"), true);
  duplicate.dispatch("click");
  assert.equal(strip.children.length, 3);
  assert.equal(dom.getElement("frame-label").textContent.startsWith("Frame 3 / 3"), true);
  remove.dispatch("click");
  assert.equal(strip.children.length, 2);
  assert.equal(dom.getElement("frame-label").textContent.startsWith("Frame 2 / 2"), true);
  assert.deepEqual(
    strip.children.map((button) => button.dataset.frameIndex),
    ["0", "1"],
  );
  assert.equal(strip.children.filter((button) => button.classList.contains("active")).length, 1);
  assert.equal(strip.children[1].classList.contains("active"), true);
});

test("loading a layout asks before replacing unsaved work", async () => {
  let prompts = 0;
  dom.window.confirm = () => {
    prompts += 1;
    return false;
  };
  const layoutInput = dom.getElement("layout-file");
  layoutInput.files = [
    {
      name: "layout.json",
      text: async () =>
        JSON.stringify({
          name: "one",
          leds: [{ index: 0, string: null, positionInString: null, x: 0, y: 0 }],
        }),
    },
  ];
  layoutInput.dispatch("change");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(prompts, 1);
  assert.match(dom.getElement("status").textContent, /Layout load cancelled/);
  dom.window.confirm = () => true;
});

test("opening an animation asks before replacing unsaved work", async () => {
  let prompts = 0;
  dom.window.confirm = () => {
    prompts += 1;
    return false;
  };
  const payload = animationToJSON([createFrame(480)], matrix480Geometry(), { fps: 10 });
  const input = dom.getElement("animation-file");
  input.files = [{ name: "next.json", text: async () => JSON.stringify(payload) }];
  input.dispatch("change");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(prompts, 1);
  assert.match(dom.getElement("status").textContent, /cancelled; current project kept/);
});

test("undo restores a frame after in-place drawing", () => {
  const lit = dom.getElement("lit");
  assert.equal(lit.textContent, "0");
  dom.getElement("fill-all").dispatch("click");
  assert.equal(lit.textContent, "480");
  dom.getElement("undo").dispatch("click");
  assert.equal(lit.textContent, "0");
  dom.getElement("redo").dispatch("click");
  assert.equal(lit.textContent, "480");
  dom.getElement("undo").dispatch("click");
  assert.equal(lit.textContent, "0");
});

test("painting while playback advances frames stays undoable", () => {
  const strip = dom.getElement("frame-strip");
  const add = dom.getElement("add-frame");
  while (strip.children.length < 2) add.dispatch("click");

  const color = dom.getElement("color");
  color.value = "#ffffff";
  color.dispatch("input");
  const fill = dom.getElement("fill-all");
  strip.children[0].dispatch("click");
  fill.dispatch("click");
  strip.children[1].dispatch("click");
  fill.dispatch("click");
  strip.children[0].dispatch("click");

  const tools = globalThis.document.querySelectorAll("[data-tool]");
  tools.find((button) => button.dataset.tool === "erase").dispatch("click");

  const originalRaf = globalThis.requestAnimationFrame;
  const originalCancel = globalThis.cancelAnimationFrame;
  const queue = [];
  globalThis.requestAnimationFrame = (callback) => {
    queue.push(callback);
    return queue.length;
  };
  globalThis.cancelAnimationFrame = () => {};
  try {
    dom.getElement("play").dispatch("click");
    const canvas = dom.getElement("preview");
    const geometry = matrix480Geometry();
    const view = computeView(geometry.leds, canvas.width, canvas.height, 56, 1);
    const at = (index) => {
      const led = geometry.leds.find((candidate) => candidate.index === index);
      return {
        clientX: led.x * view.scale + view.offsetX,
        clientY: led.y * view.scale + view.offsetY,
      };
    };

    canvas.dispatch("pointerdown", { button: 0, pointerId: 1, ...at(0) });
    queue.shift()(1000);
    queue.shift()(1100);
    canvas.dispatch("pointermove", { button: 0, pointerId: 1, ...at(1) });
    canvas.dispatch("pointerup", { button: 0, pointerId: 1, ...at(1) });
    dom.getElement("play").dispatch("click");
  } finally {
    globalThis.requestAnimationFrame = originalRaf;
    globalThis.cancelAnimationFrame = originalCancel;
  }

  dom.getElement("undo").dispatch("click");
  strip.children[1].dispatch("click");
  assert.equal(dom.getElement("lit").textContent, "480");
  tools.find((button) => button.dataset.tool === "paint").dispatch("click");
});

test("a layout import that finishes after an edit is cancelled", async () => {
  dom.window.confirm = () => true;
  const strip = dom.getElement("frame-strip");
  const add = dom.getElement("add-frame");
  while (strip.children.length < 2) add.dispatch("click");
  dom.getElement("fill-all").dispatch("click");
  assert.equal(dom.getElement("lit").textContent, "480");

  let resolveText;
  const layoutInput = dom.getElement("layout-file");
  layoutInput.files = [
    {
      name: "late.json",
      text: () =>
        new Promise((resolve) => {
          resolveText = resolve;
        }),
    },
  ];
  layoutInput.dispatch("change");
  dom.getElement("clear-frame").dispatch("click");
  assert.equal(dom.getElement("lit").textContent, "0");
  resolveText(
    JSON.stringify({
      name: "one",
      leds: [{ index: 0, string: null, positionInString: null, x: 0, y: 0 }],
    }),
  );
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.match(dom.getElement("status").textContent, /project changed/);
  assert.equal(strip.children.length, 2);
  assert.equal(dom.getElement("lit").textContent, "0");
});

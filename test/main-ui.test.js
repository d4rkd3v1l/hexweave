import assert from "node:assert/strict";
import test from "node:test";

import { installFakeDom } from "../test-support/fake-dom.js";
import { createFrame } from "../src/frame.js";
import { matrix480Geometry } from "../src/geometry.js";
import { animationToJSON } from "../src/project.js";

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

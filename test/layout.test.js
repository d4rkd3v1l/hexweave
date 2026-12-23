import assert from "node:assert/strict";
import test from "node:test";

import {
  LAYOUT_COLUMNS,
  clampHeight,
  findWidget,
  moveWidgetBy,
  moveWidgetTo,
  sanitizeLayout,
} from "../src/layout.js";

const IDS = ["preview", "animation", "drawing", "export", "twinkly", "import", "geometry"];

test("height clamp keeps widgets usable and the layout stays at three columns", () => {
  assert.equal(clampHeight(0), null);
  assert.equal(clampHeight(Number.NaN), null);
  assert.equal(clampHeight(80), 160);
  assert.equal(clampHeight(420.6), 421);
  assert.equal(LAYOUT_COLUMNS, 3);
});

test("moveWidgetTo inserts at a chosen slot instead of swapping", () => {
  const original = [
    ["a", "b", "c"],
    ["d"],
    [],
  ];
  assert.deepEqual(moveWidgetTo(original, "a", 0, 2), [
    ["b", "c", "a"],
    ["d"],
    [],
  ]);
  assert.deepEqual(moveWidgetTo(original, "c", 0, 0), [
    ["c", "a", "b"],
    ["d"],
    [],
  ]);
  assert.deepEqual(moveWidgetTo(original, "b", 2, 0), [
    ["a", "c"],
    ["d"],
    ["b"],
  ]);
  assert.deepEqual(moveWidgetTo(original, "b", 1, 99), [
    ["a", "c"],
    ["d", "b"],
    [],
  ]);
  assert.deepEqual(moveWidgetTo(original, "missing", 0, 0), original);
  assert.deepEqual(original, [
    ["a", "b", "c"],
    ["d"],
    [],
  ]);
});

test("moveWidgetBy reorders in-column and moves across neighbouring columns", () => {
  const original = [
    ["a", "b", "c"],
    ["d"],
    [],
  ];
  assert.deepEqual(moveWidgetBy(original, "a", 0, 1), [
    ["b", "a", "c"],
    ["d"],
    [],
  ]);
  assert.deepEqual(moveWidgetBy(original, "c", 0, -1), [
    ["a", "c", "b"],
    ["d"],
    [],
  ]);
  assert.deepEqual(moveWidgetBy(original, "b", 1, 0), [
    ["a", "c"],
    ["d", "b"],
    [],
  ]);
  assert.deepEqual(moveWidgetBy(original, "a", -1, 0), original);
  assert.deepEqual(moveWidgetBy(original, "a", 0, -1), original);
});

test("sanitizeLayout folds saved columns beyond three into the last column", () => {
  const folded = sanitizeLayout(
    {
      columns: 4,
      columnItems: [["a"], ["b"], ["c"], ["d", "e"]],
    },
    ["a", "b", "c", "d", "e"],
  );
  assert.deepEqual(folded.columnItems, [["a"], ["b"], ["c", "d", "e"]]);
});

test("sanitizeLayout repairs saved column stacks and keeps heights", () => {
  const layout = sanitizeLayout(
    {
      columns: 2,
      columnItems: [["geometry", "unknown", "geometry", "preview"], ["export"]],
      sizes: {
        preview: { height: 50 },
        geometry: { height: 400 },
      },
    },
    IDS,
  );
  assert.equal("columns" in layout, false);
  assert.equal(layout.columnItems.length, 3);
  assert.deepEqual(layout.columnItems, [
    ["geometry", "preview"],
    ["export"],
    ["animation", "drawing", "twinkly", "import"],
  ]);
  assert.deepEqual(layout.sizes.preview, { height: 160 });
  assert.deepEqual(layout.sizes.geometry, { height: 400 });
  assert.equal(layout.sizes.animation.height, null);
  assert.equal("unknown" in layout.sizes, false);
  assert.deepEqual(findWidget(layout.columnItems, "twinkly"), { col: 2, index: 2 });
  assert.equal(findWidget(layout.columnItems, "nope"), null);
});

test("sanitizeLayout tolerates empty data and migrates the old flat order", () => {
  const empty = sanitizeLayout(null, IDS);
  assert.equal("columns" in empty, false);
  assert.equal(empty.columnItems.length, 3);
  assert.deepEqual(empty.columnItems.flat().sort(), [...IDS].sort());
  assert.equal(empty.columnItems.flat().length, IDS.length);

  const oldOrder = ["geometry", "unknown", "preview", "geometry", "export"];
  const migrated = sanitizeLayout({ order: oldOrder, sizes: {} }, ["geometry", "preview", "export", "import"]);
  assert.equal(migrated.columnItems.length, 3);
  assert.deepEqual(migrated.columnItems, [
    ["geometry"],
    ["preview"],
    ["export", "import"],
  ]);
});

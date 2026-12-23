import assert from "node:assert/strict";
import test from "node:test";

import { createHistory } from "../src/history.js";

test("empty history ignores undo and redo", () => {
  const history = createHistory();
  assert.equal(history.canUndo, false);
  assert.equal(history.canRedo, false);
  assert.equal(history.undo("a"), null);
  assert.equal(history.redo("a"), null);
});

test("push, undo and redo walk snapshots in order", () => {
  const history = createHistory();
  history.push("A");
  history.push("B");
  assert.equal(history.canUndo, true);
  assert.equal(history.canRedo, false);

  assert.equal(history.undo("C"), "B");
  assert.equal(history.canRedo, true);
  assert.equal(history.undo("B"), "A");

  assert.equal(history.redo("A"), "B");
  assert.equal(history.redo("B"), "C");
  assert.equal(history.canRedo, false);
});

test("a new push after undo clears the redo stack", () => {
  const history = createHistory();
  history.push("A");
  assert.equal(history.undo("B"), "A");
  assert.equal(history.canRedo, true);
  history.push("A2");
  assert.equal(history.canRedo, false);
  assert.equal(history.undo("C"), "A2");
});

test("history limit drops the oldest snapshots and clear empties both stacks", () => {
  const history = createHistory(2);
  history.push("A");
  history.push("B");
  history.push("C");
  assert.equal(history.undoDepth, 2);
  assert.equal(history.undo("D"), "C");
  assert.equal(history.undo("C"), "B");
  assert.equal(history.canUndo, false);

  history.clear();
  assert.equal(history.canUndo, false);
  assert.equal(history.canRedo, false);
});

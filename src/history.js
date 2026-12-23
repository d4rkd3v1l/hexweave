/**
 * Small undo/redo stack of opaque snapshots. The caller supplies the current
 * state on undo/redo so redo can restore it.
 */
export function createHistory(limit = 50) {
  const max = Number.isInteger(limit) && limit > 0 ? limit : 50;
  let past = [];
  let future = [];

  return {
    get canUndo() {
      return past.length > 0;
    },
    get canRedo() {
      return future.length > 0;
    },
    get undoDepth() {
      return past.length;
    },
    get redoDepth() {
      return future.length;
    },
    push(snapshot) {
      past.push(snapshot);
      if (past.length > max) past.shift();
      future = [];
    },
    undo(current) {
      if (!past.length) return null;
      future.push(current);
      return past.pop();
    },
    redo(current) {
      if (!future.length) return null;
      past.push(current);
      if (past.length > max) past.shift();
      return future.pop();
    },
    clear() {
      past = [];
      future = [];
    },
  };
}

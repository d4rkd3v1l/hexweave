/** Pure layout state for explicit, stable per-column widget stacks. */

export const LAYOUT_COLUMNS = 3;
const MIN_WIDGET_HEIGHT = 160;

export function clampHeight(value) {
  if (!Number.isFinite(value) || value <= 0) return null;
  return Math.max(MIN_WIDGET_HEIGHT, Math.round(value));
}

export function findWidget(columnItems, id) {
  for (let col = 0; col < columnItems.length; col++) {
    const index = columnItems[col].indexOf(id);
    if (index >= 0) return { col, index };
  }
  return null;
}

/**
 * Move one widget to a column/insertion index. Index is measured after
 * removing the dragged widget (0 = top, length = after last card).
 */
export function moveWidgetTo(columnItems, id, targetColumn, targetIndex) {
  const next = columnItems.map((items) => [...items]);
  const source = findWidget(next, id);
  if (!source) return next;
  next[source.col].splice(source.index, 1);
  const targetCol = Math.max(0, Math.min(next.length - 1, Math.round(targetColumn)));
  const index = Number.isFinite(targetIndex)
    ? Math.max(0, Math.min(next[targetCol].length, Math.round(targetIndex)))
    : next[targetCol].length;
  next[targetCol].splice(index, 0, id);
  return next;
}

/** Move a widget by keyboard within its column or into a neighbouring column. */
export function moveWidgetBy(columnItems, id, columnDelta = 0, indexDelta = 0) {
  const source = findWidget(columnItems, id);
  if (!source) return columnItems.map((items) => [...items]);
  if (columnDelta !== 0) {
    const targetCol = Math.max(
      0,
      Math.min(columnItems.length - 1, source.col + columnDelta),
    );
    if (targetCol === source.col) return columnItems.map((items) => [...items]);
    const targetIndex = Math.min(source.index, columnItems[targetCol].length);
    return moveWidgetTo(columnItems, id, targetCol, targetIndex);
  }
  const targetIndex = Math.max(
    0,
    Math.min(columnItems[source.col].length - 1, source.index + indexDelta),
  );
  if (targetIndex === source.index) return columnItems.map((items) => [...items]);
  return moveWidgetTo(columnItems, id, source.col, targetIndex);
}

/**
 * Validate saved layout data. Supports the old flat order/span format by
 * assigning its order round-robin into stable column stacks once.
 */
export function sanitizeLayout(raw, knownIds = []) {
  const ids = Array.isArray(knownIds) ? [...knownIds] : Object.keys(knownIds ?? {});
  const known = new Set(ids);
  let columnItems;
  if (Array.isArray(raw?.columnItems)) {
    columnItems = Array.from({ length: LAYOUT_COLUMNS }, () => []);
    const seen = new Set();
    raw.columnItems.forEach((list, index) => {
      if (!Array.isArray(list)) return;
      const target = Math.min(index, LAYOUT_COLUMNS - 1);
      for (const id of list) {
        if (!known.has(id) || seen.has(id)) continue;
        seen.add(id);
        columnItems[target].push(id);
      }
    });
    for (const id of ids) {
      if (!seen.has(id)) columnItems[LAYOUT_COLUMNS - 1].push(id);
    }
  } else {
    columnItems = Array.from({ length: LAYOUT_COLUMNS }, () => []);
    const seen = new Set();
    const legacyOrder = Array.isArray(raw?.order)
      ? raw.order.filter((id) => known.has(id) && !seen.has(id) && seen.add(id))
      : [];
    legacyOrder.forEach((id, index) => {
      columnItems[index % LAYOUT_COLUMNS].push(id);
    });
    for (const id of ids) {
      if (!seen.has(id)) columnItems[LAYOUT_COLUMNS - 1].push(id);
    }
  }
  const sizes = {};
  for (const id of ids) {
    sizes[id] = { height: clampHeight(raw?.sizes?.[id]?.height) };
  }
  return { columnItems, sizes };
}

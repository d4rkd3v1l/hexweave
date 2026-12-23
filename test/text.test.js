import assert from "node:assert/strict";
import test from "node:test";

import { FONTS, GLYPH_HEIGHT, GLYPH_WIDTH, textToBitmap } from "../src/text.js";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
const PUNCTUATION = [
  ".",
  ",",
  "!",
  "?",
  ":",
  ";",
  "-",
  "+",
  "/",
  "(",
  ")",
  "'",
  '"',
  "&",
  "#",
  "@",
  "*",
  "=",
  "_",
  "%",
  "$",
];

function rowsOf({ width, height, data }) {
  const rows = [];
  for (let row = 0; row < height; row++) {
    let line = "";
    for (let col = 0; col < width; col++) {
      line += data[row * width + col] ? "#" : ".";
    }
    rows.push(line);
  }
  return rows;
}

test("exports glyph dimensions", () => {
  assert.equal(GLYPH_WIDTH, 5);
  assert.equal(GLYPH_HEIGHT, 7);
});

test("empty string is a single blank column", () => {
  const bitmap = textToBitmap("");
  assert.equal(bitmap.width, 1);
  assert.equal(bitmap.height, 7);
  assert.equal(bitmap.data.length, 7);
  assert.ok(bitmap.data.every((value) => value === 0));
});

test("single glyph has width 5", () => {
  const bitmap = textToBitmap("A");
  assert.equal(bitmap.width, 5);
  assert.equal(bitmap.height, 7);
  assert.equal(bitmap.data.length, 35);
});

test("multiple glyphs add default 1-column spacing", () => {
  const bitmap = textToBitmap("AB");
  assert.equal(bitmap.width, 11);
  assert.equal(bitmap.height, 7);
  assert.equal(bitmap.data.length, 77);

  const three = textToBitmap("ABC");
  assert.equal(three.width, 17);
});

test("letterSpacing 0 joins glyphs directly and positive values widen gaps", () => {
  assert.equal(textToBitmap("AB", { letterSpacing: 0 }).width, 10);
  assert.equal(textToBitmap("AB", { letterSpacing: 2 }).width, 12);
  assert.equal(textToBitmap("AB", { letterSpacing: 3 }).width, 13);
  assert.equal(textToBitmap("AB", {}).width, 11);
});

test("glyph data is row-major with recognizable shapes", () => {
  const a = textToBitmap("A");
  assert.deepEqual(rowsOf(a), [
    ".###.",
    "#...#",
    "#...#",
    "#####",
    "#...#",
    "#...#",
    "#...#",
  ]);

  const zero = textToBitmap("0");
  assert.deepEqual(rowsOf(zero), [
    ".###.",
    "#...#",
    "#..##",
    "#.#.#",
    "##..#",
    "#...#",
    ".###.",
  ]);

  const space = textToBitmap(" ");
  assert.equal(space.width, 5);
  assert.ok(space.data.every((value) => value === 0));

  const bang = textToBitmap("!");
  assert.deepEqual(rowsOf(bang), [
    "..#..",
    "..#..",
    "..#..",
    "..#..",
    "..#..",
    ".....",
    "..#..",
  ]);

  // 'L' has a lit top-left pixel at row 0 and full bottom row at row 6.
  const l = textToBitmap("L");
  assert.equal(l.data[0 * 5 + 0], 1);
  assert.equal(l.data[0 * 5 + 1], 0);
  assert.deepEqual(Array.from(l.data.slice(30, 35)), [1, 1, 1, 1, 1]);
});

test("lowercase letters render identically to uppercase", () => {
  assert.deepEqual(textToBitmap("hello"), textToBitmap("HELLO"));
  assert.deepEqual(textToBitmap("AbC123"), textToBitmap("aBc123"));
});

test("unsupported characters consistently render as '?'", () => {
  const unsupported = "\u0001";
  assert.deepEqual(textToBitmap(unsupported), textToBitmap("?"));
  assert.equal(textToBitmap(unsupported).width, 5);

  const mixed = textToBitmap("A\u0001B");
  assert.equal(mixed.width, 17);
  assert.deepEqual(mixed, textToBitmap("A?B"));

  // Astral emoji is treated as one unsupported glyph, not two.
  const emoji = textToBitmap("\u{1F600}");
  assert.equal(emoji.width, 5);
  assert.deepEqual(emoji, textToBitmap("?"));
});

test("every alphanumeric glyph is lit and uses only 0/1 bytes", () => {
  for (const char of ALPHABET) {
    const bitmap = textToBitmap(char);
    assert.equal(bitmap.width, 5, `width for ${char}`);
    assert.equal(bitmap.height, 7, `height for ${char}`);
    assert.equal(bitmap.data.length, 35, `length for ${char}`);
    assert.ok(
      bitmap.data.some((value) => value === 1),
      `${char} should have at least one lit pixel`,
    );
    assert.ok(
      bitmap.data.every((value) => value === 0 || value === 1),
      `${char} should contain only 0/1`,
    );
  }
});

test("all supported punctuation renders at the correct size", () => {
  for (const char of PUNCTUATION) {
    const bitmap = textToBitmap(char);
    assert.equal(bitmap.width, 5, `width for ${JSON.stringify(char)}`);
    assert.equal(bitmap.data.length, 35, `length for ${JSON.stringify(char)}`);
    assert.ok(
      bitmap.data.some((value) => value === 1),
      `${JSON.stringify(char)} should have at least one lit pixel`,
    );
  }
});

test("height 5 uses the mini 3x5 base font", () => {
  const a = textToBitmap("A", { height: 5 });
  assert.equal(a.width, 3);
  assert.equal(a.height, 5);
  assert.deepEqual(rowsOf(a), [".#.", "#.#", "###", "#.#", "#.#"]);

  assert.equal(textToBitmap("AB", { height: 5 }).width, 7);
  assert.deepEqual(
    textToBitmap("hello", { height: 5 }),
    textToBitmap("HELLO", { height: 5 }),
  );
  assert.deepEqual(
    textToBitmap("\u0001", { height: 5 }),
    textToBitmap("?", { height: 5 }),
  );

  for (const char of ALPHABET) {
    const bitmap = textToBitmap(char, { height: 5 });
    assert.equal(bitmap.width, 3, `mini width for ${char}`);
    assert.equal(bitmap.height, 5, `mini height for ${char}`);
    assert.ok(bitmap.data.some((value) => value === 1), `mini ${char} should be lit`);
  }
});

test("bold widens each glyph and its advance without touching neighbours", () => {
  const boldA = textToBitmap("A", { bold: true });
  assert.equal(boldA.width, 6);
  assert.equal(boldA.height, 7);
  assert.deepEqual(rowsOf(boldA), [
    ".####.",
    "##..##",
    "##..##",
    "######",
    "##..##",
    "##..##",
    "##..##",
  ]);
  assert.equal(textToBitmap("AB", { bold: true }).width, 13);
  assert.equal(textToBitmap("AB", { bold: true, letterSpacing: 0 }).width, 12);
});

test("font metadata lists classic, mini and block fonts", () => {
  assert.deepEqual(FONTS, {
    classic: { label: "Classic 5×7", width: 5, height: 7 },
    mini: { label: "Mini 3×5", width: 3, height: 5 },
    block: { label: "Block 7×9", width: 7, height: 9 },
  });
});

test("block font is a 7x9 thick display face with the same characters", () => {
  const a = textToBitmap("A", { font: "block", height: 9 });
  assert.equal(a.width, 7);
  assert.equal(a.height, 9);
  assert.deepEqual(rowsOf(a), [
    "..###..",
    ".#####.",
    "##...##",
    "##...##",
    "##...##",
    "#######",
    "##...##",
    "##...##",
    "##...##",
  ]);
  assert.deepEqual(
    textToBitmap("hello", { font: "block", height: 9 }),
    textToBitmap("HELLO", { font: "block", height: 9 }),
  );
  assert.deepEqual(
    textToBitmap("\u0001", { font: "block", height: 9 }),
    textToBitmap("?", { font: "block", height: 9 }),
  );

  for (const char of [...ALPHABET, ...PUNCTUATION, "#", "@", "*", "=", "_", "%", "$"]) {
    const bitmap = textToBitmap(char, { font: "block", height: 9 });
    assert.equal(bitmap.width, 7, `block width for ${JSON.stringify(char)}`);
    assert.equal(bitmap.height, 9, `block height for ${JSON.stringify(char)}`);
    assert.ok(
      bitmap.data.some((value) => value === 1),
      `block ${JSON.stringify(char)} should be lit`,
    );
  }
});

test("an explicit font overrides the height-based auto choice", () => {
  const miniAt10 = textToBitmap("A", { font: "mini", height: 10 });
  assert.equal(miniAt10.width, 6);
  assert.equal(miniAt10.height, 10);
  assert.equal(miniAt10.data.reduce((sum, value) => sum + value, 0), 40);
  assert.equal(textToBitmap("A", { font: "auto", height: 10 }).width, 7);

  const classicAt5 = textToBitmap("A", { font: "classic", height: 5 });
  assert.equal(classicAt5.width, 4);
  assert.equal(classicAt5.height, 5);
  assert.notEqual(classicAt5.width, textToBitmap("A", { height: 5 }).width);
});

test("height scales the bitmap proportionally with nearest-neighbor rows", () => {
  const doubleA = textToBitmap("A", { height: 14 });
  assert.equal(doubleA.width, 10);
  assert.equal(doubleA.height, 14);
  assert.equal(doubleA.data.length, 140);
  const rows = rowsOf(doubleA);
  assert.equal(rows[0], "..######..");
  assert.equal(rows[1], "..######..");
  assert.equal(rows[2], "##......##");
  assert.equal(rows[3], "##......##");

  const midA = textToBitmap("A", { height: 10 });
  assert.equal(midA.width, 7);
  assert.equal(midA.height, 10);
  assert.equal(midA.data.length, 70);

  // Height 6 scales the mini 3x5 base: duplicated top row and widened columns.
  const sixA = textToBitmap("A", { height: 6 });
  assert.equal(sixA.width, 4);
  assert.equal(sixA.height, 6);
  assert.deepEqual(rowsOf(sixA), [
    "..#.",
    "..#.",
    "##.#",
    "####",
    "##.#",
    "##.#",
  ]);

  // Bold + height 14 doubles the bold 6x7 base into a 12x14 bitmap.
  const boldDouble = textToBitmap("A", { bold: true, height: 14 });
  assert.equal(boldDouble.width, 12);
  assert.equal(boldDouble.height, 14);
  assert.equal(boldDouble.data.reduce((sum, value) => sum + value, 0), 120);

  const miniH6Bold = textToBitmap("A", { height: 6, bold: true });
  assert.equal(miniH6Bold.width, 5);
  assert.equal(miniH6Bold.height, 6);
});

test("output is deterministic and independent per call", () => {
  const first = textToBitmap("HexWeave 5x7");
  const second = textToBitmap("HexWeave 5x7");
  assert.deepEqual(first, second);
  assert.notEqual(first.data, second.data);

  first.data.fill(0);
  assert.deepEqual(second, textToBitmap("HexWeave 5x7"));
});

test("invalid inputs throw", () => {
  for (const bad of [null, undefined, 42, {}, ["A"], true]) {
    assert.throws(() => textToBitmap(bad), TypeError);
  }

  for (const badSpacing of [-1, 1.5, NaN, Infinity, "1", null]) {
    assert.throws(
      () => textToBitmap("A", { letterSpacing: badSpacing }),
      RangeError,
    );
  }

  assert.throws(() => textToBitmap("A", null), TypeError);
  assert.throws(() => textToBitmap("A", { bold: "yes" }), /bold must be a boolean/);
  assert.throws(() => textToBitmap("A", { font: "missing" }), /Unknown font/);
  for (const badHeight of [0, -1, 4, 1.5, NaN, Infinity, "7"]) {
    assert.throws(
      () => textToBitmap("A", { height: badHeight }),
      /height must be an integer of at least 5/,
    );
  }
});

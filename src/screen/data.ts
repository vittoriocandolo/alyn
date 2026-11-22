// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// The game's numbers (data/), typed for the screen.
import display from "../../data/display.json" with { type: "json" };
import glyphs from "../../data/glyphs.json" with { type: "json" };
import palette from "../../data/palette.json" with { type: "json" };

export type RGB = readonly [number, number, number];
const rgb = (v: readonly number[]): RGB => {
  const [r = 0, g = 0, b = 0] = v;
  return [r, g, b];
};

/** The field, in cells. */
export const W = display.field.width;
export const H = display.field.height;
/** Display lines across a game cell, and line-cells down it. */
export const COLS = display.lines;
export const ROWS = display.lineCells;
/** up, down, left, right */
export const DIRS = [
  [0, -1],
  [0, 1],
  [-1, 0],
  [1, 0],
] as const;

/** The lights' colours, linear. */
export const C = {
  red: rgb(palette.red.rgb),
  blue: rgb(palette.blue.rgb),
  hot: rgb(palette.hot.rgb),
  trace: rgb(palette.trace.rgb),
  white: rgb(palette.white.rgb),
  taken: rgb(palette.taken.rgb),
  takenUnder: rgb(palette.takenUnder.rgb),
  gate: rgb(palette.gate.rgb),
  out: rgb(palette.out.rgb),
  net: rgb(palette.net.rgb),
  trail: rgb(palette.trail.rgb),
  edge: rgb(palette.edge.rgb),
};

/** One dab of a glyph, in cell units from the cell's centre: x, y, angle in degrees, length, width. */
export type Dab = readonly [number, number, number, number, number];
/** The five glyphs. */
export const MARKS: readonly (readonly Dab[])[] = glyphs.map((glyph) =>
  glyph.dabs.map((dab): Dab => {
    const [x = 0, y = 0, deg = 0, len = 0, wid = 0] = dab;
    return [x, y, deg, len, wid];
  }),
);

/** How long each light's pulse is, in seconds: the same slow cycle its note swells on. */
export const PULSE: readonly number[] = glyphs.map((glyph) => glyph.pulse);

export { display };

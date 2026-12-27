// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// docs/tech.md §6.2: light put on the display's lines. (What it draws is held to the reference images, bit for bit, by
// tests/reference.test.ts.)
import { expect, test } from "vite-plus/test";
import { Lines, streak } from "../../src/screen/light.ts";

const lit = (lines: Lines): number => lines.data.filter((v) => v > 0).length;

test("light on a line adds a little to light already there, and light set replaces it", () => {
  const lines = new Lines(48, 24, 0, 0, 12);
  lines.put(3, 5, [1, 0.5, 0.25]);
  lines.put(3, 5, [0.5, 1, 0]);
  const at = (5 * lines.nc + 3 - lines.cmin) * 3;
  expect(lines.data.slice(at, at + 3)).toEqual(Float32Array.of(1.11, 1.11, 0.25));
  lines.set(3, 5, [0.25, 0.5, 1], 2);
  expect(lines.data.slice(at, at + 3)).toEqual(Float32Array.of(0.5, 1, 2));
});

test("light off the screen, on any side, is not drawn", () => {
  const lines = new Lines(48, 24, 0, 0, 12);
  for (const [ci, y] of [
    [3, -1],
    [3, 24],
    [lines.cmin - 1, 5],
    [lines.cmin + lines.nc, 5],
  ] as const) {
    lines.put(ci, y, [1, 1, 1]);
    lines.set(ci, y, [1, 1, 1]);
  }
  expect(lit(lines)).toBe(0);
});

test("a streak of no length is no light", () => {
  const lines = new Lines(48, 24, 0, 0, 12);
  streak(lines, 20, 12, 20.5, 12, 3, [1, 1, 1], 1, 1, 7);
  expect(lit(lines)).toBe(0);
  streak(lines, 20, 12, 30, 12, 3, [1, 1, 1], 1, 1, 7);
  expect(lit(lines)).toBeGreaterThan(0);
});

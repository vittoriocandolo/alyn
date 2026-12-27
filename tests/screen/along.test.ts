// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// The view along the record: where it goes when the player looks back, and what moves it.
import { expect, test } from "vite-plus/test";
import { Along } from "../../src/screen/along.ts";
import type { Earlier } from "../../src/screen/along.ts";
import { record } from "../../src/screen/layout.ts";

const W = 1440,
  H = 900;
const runs = (n: number): Earlier[] => Array.from({ length: n }, () => ({ frames: [], whole: false }));

/** The view of a record of three earlier runs, at the field. */
function atField(): Along {
  const along = new Along();
  along.size(W, H);
  along.setRuns(runs(3), false);
  along.rest(along.fieldX);
  return along;
}

test("the view goes by pixels, by runs, to the title and to the field, and never past either end", () => {
  const along = atField();
  const { field, frame } = record(W, H, 3);
  const goes = (to: Parameters<Along["look"]>[0]): number => {
    along.look(to, 0);
    return along.view.to;
  };
  expect(goes(-100)).toBe(field - 100);
  expect(along.short).toBe(true);
  expect(goes({ runs: -1 })).toBe(field - 100 - (frame.run + frame.w));
  expect(goes("title")).toBe(0);
  expect(goes(-50)).toBe(0);
  expect(goes("field")).toBe(field);
  expect(goes({ runs: 1 })).toBe(field);
  expect(along.short).toBe(false);
});

test("the view glides to where the player looks, and settles there", () => {
  const along = atField();
  const from = along.view.x;
  along.look(-300, 0);
  along.glide(0.05, 0.05);
  expect(along.view.x).toBeLessThan(from);
  expect(along.view.x).toBeGreaterThan(from - 300);
  for (let t = 0; t < 2; t += 0.05) along.glide(t, 0.05);
  expect(along.view.x).toBe(from - 300);
});

test("the pass glides from the title to the field in its time; with reduced motion the view is there at once", () => {
  const along = atField();
  along.passing = 2;
  along.begin(10, false);
  const at = [10, 11, 12].map((t) => {
    along.glide(t, 0.05);
    return along.view.x;
  });
  expect(at).toEqual([0, along.fieldX / 2, along.fieldX]);
  along.passing = 2;
  along.begin(20, true);
  expect(along.view.x).toBe(along.fieldX);
});

test("a run joining the record moves the field, and a view at the field with it; one looking back stays", () => {
  const along = atField();
  along.setRuns(runs(4), true);
  expect(along.view.x).toBe(record(W, H, 4).field);
  along.look("title", 0);
  along.rest(0);
  along.setRuns(runs(5), true);
  expect(along.view.x).toBe(0);
});

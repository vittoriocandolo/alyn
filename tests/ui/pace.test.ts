// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// docs/tech.md §9: fewer pixels when the frames are slow, a step at a time.
import { expect, test } from "vite-plus/test";
import { BUDGETS, HOLD, Pace, SETTLE, UP_AFTER, WINDOW } from "../../src/pace.ts";
import { pace, paced } from "../../src/store.ts";
import type { Shelf } from "../../src/store.ts";
import { buffer } from "../../src/screen/layout.ts";

const run = (pace: Pace, from: number, gap: number, frames: number): { at: number; steps: number } => {
  let at = from,
    steps = 0;
  for (let i = 0; i < frames; i++) {
    at += gap;
    if (pace.frame(at)) steps++;
  }
  return { at, steps };
};

test("frames at 60 a second never step down", () => {
  const p = new Pace();
  expect(run(p, 0, 1 / 60, 10 * WINDOW).steps).toBe(0);
  expect(p.budget).toBe(BUDGETS[0]);
});

test("frames at 30 a second step down once a window, then wait while the screen settles", () => {
  const p = new Pace();
  const first = run(p, 0, 1 / 30, WINDOW + 1);
  expect(first.steps).toBe(1);
  expect(p.step).toBe(1);
  // within SETTLE nothing is counted
  expect(run(p, first.at, 1 / 30, Math.floor(SETTLE * 30) - 1).steps).toBe(0);
});

test("the pace never goes below the last budget, and starts at a remembered step", () => {
  const p = new Pace(1);
  expect(p.budget).toBe(BUDGETS[1]);
  run(p, 0, 1 / 20, 40 * WINDOW);
  expect(p.step).toBe(BUDGETS.length - 1);
  expect(new Pace(99).step).toBe(BUDGETS.length - 1);
});

test("a hidden page's long gap is not a slow frame", () => {
  const p = new Pace();
  let at = 0;
  for (let i = 0; i < 3 * WINDOW; i++) {
    at += i % 2 === 0 ? 1 / 60 : 5; // every other gap is a pause
    expect(p.frame(at)).toBe(false);
  }
});

test("a phone at 3× (390 × 844) is drawn at most at each budget, keeping its shape", () => {
  for (const most of BUDGETS) {
    const b = buffer(390, 844, 3, most);
    expect(b.w * b.h).toBeLessThanOrEqual(most * 1.001);
    expect(b.h / b.w).toBeCloseTo(844 / 390, 2);
  }
});

test("held back to 30 a second, the pace steps down; given room again, it climbs back up", () => {
  const p = new Pace();
  let at = run(p, 0, 1 / 30, 8 * WINDOW).at; // a browser on battery: the lowest budget
  expect(p.step).toBe(BUDGETS.length - 1);
  // the cap lifted: 60 a second, long enough to pass the hold of each step it had found too slow
  at = run(p, at, 1 / 60, 30 * 60 * 3).at;
  expect(p.step).toBe(0);
  expect(at).toBeGreaterThan(HOLD);
});

test("a step found too slow is not tried again for a minute: no going up and down for ever", () => {
  const p = new Pace(1);
  let at = run(p, 0, 1 / 30, WINDOW + 1).at; // step 1 too slow: down to 2
  expect(p.step).toBe(2);
  at = run(p, at + SETTLE, 1 / 60, (UP_AFTER + 1) * WINDOW).at; // fast at step 2, but step 1 is held
  expect(p.step).toBe(2);
  run(p, at + HOLD, 1 / 60, (UP_AFTER + 1) * WINDOW); // a minute on, it is tried again (and the one above it)
  expect(p.step).toBeLessThan(2);
});

test("a remembered step is forgotten after a week, and one kept in the old way is forgotten now", () => {
  const items = new Map<string, string>();
  const shelf: Shelf = {
    getItem: (k) => items.get(k) ?? null,
    setItem: (k, v) => void items.set(k, v),
    removeItem: (k) => void items.delete(k),
  };
  pace(2, shelf, 1000);
  expect(paced(shelf, 1000 + 6 * 24 * 3600 * 1000)).toBe(2);
  expect(paced(shelf, 1000 + 8 * 24 * 3600 * 1000)).toBe(0);
  items.set("alyn.pace.v2", "3");
  expect(paced(shelf, 1000)).toBe(0);
});

test("after a resize the pace starts its count again once the screen has settled", () => {
  const p = new Pace();
  const { at } = run(p, 0, 1 / 30, WINDOW - 1); // slow, and one frame short of a step down
  p.quiet(at);
  const settling = run(p, at, 1 / 30, Math.ceil(SETTLE * 30));
  expect(settling.steps).toBe(0);
  expect(run(p, settling.at, 1 / 30, WINDOW - 1).steps).toBe(0); // the frames before it are forgotten
  expect(p.step).toBe(0);
});

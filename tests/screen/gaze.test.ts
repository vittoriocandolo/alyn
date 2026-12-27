// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// With no pointer, the focus drifts on a slow circle and the lamp follows it round, the short way, at its own pace:
// never a whole turn backwards in a moment, however long the field is left untouched.
import { expect, test } from "vite-plus/test";
import { Gaze } from "../../src/screen/gaze.ts";
import { layout } from "../../src/screen/layout.ts";

test("left untouched for five minutes, the lamp never spins round: it stays in range, and moves smoothly", () => {
  const gaze = new Gaze(),
    at = layout(1440, 900);
  gaze.centre(1440, 900);
  let worst = 0,
    was = gaze.lamp;
  for (let t = 0; t < 300; t += 1 / 60) {
    gaze.follow(t, at, false);
    const step = Math.abs(((gaze.lamp - was + 540) % 360) - 180);
    worst = Math.max(worst, step);
    expect(gaze.lamp).toBeGreaterThanOrEqual(0);
    expect(gaze.lamp).toBeLessThan(360);
    was = gaze.lamp;
  }
  // catching up from rest moves it at most about 17 degrees in a frame; the backward spin moved it about 43
  expect(worst).toBeLessThan(25);
});

test("the focus follows the pointer, and drifts again once it has been still for three seconds, or has gone", () => {
  const at = layout(1440, 900);
  const point = { x: 1300, y: 100 };
  const off = (gaze: Gaze): number => Math.hypot(gaze.focus.x - point.x, gaze.focus.y - point.y);
  const follow = (gaze: Gaze, from: number, to: number): void => {
    for (let t = from; t < to; t += 1 / 60) gaze.follow(t, at, false);
  };
  const gaze = new Gaze();
  gaze.aim(point);
  follow(gaze, 0, 2.9);
  expect(off(gaze)).toBeLessThan(1);
  follow(gaze, 2.9, 6);
  expect(off(gaze)).toBeGreaterThan(100);
  gaze.aim(point);
  follow(gaze, 6, 8);
  expect(off(gaze)).toBeLessThan(1);
  gaze.aim(null);
  follow(gaze, 8, 10);
  expect(off(gaze)).toBeGreaterThan(100);
});

// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// As the wall closes a finished field, its picture moves from it to its place in the column. Drawn at chosen moments
// with the flicker frozen, and measured where the picture should, and should not, be.
import { expect, test } from "vite-plus/test";
import night1 from "../../reference/fixtures/night-1.json" with { type: "json" };
import night2 from "../../reference/fixtures/night-2.json" with { type: "json" };
import { TIME } from "../../src/director/director.ts";
import { columnSlot } from "../../src/screen/layout.ts";
import type { Rect } from "../../src/screen/layout.ts";
import { Screen } from "../../src/screen/screen.ts";
import { asNight } from "../../src/core/shape.ts";

const W = 1440,
  H = 900;
const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** The mean brightness of a box of the last frame, 0–255. */
function brightness(screen: Screen, [x0, y0, x1, y1]: Rect): number {
  const px = screen.pixels();
  let sum = 0,
    n = 0;
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      const i = (y * W + x) * 4;
      sum += ((px[i] ?? 0) + (px[i + 1] ?? 0) + (px[i + 2] ?? 0)) / 3;
      n++;
    }
  return sum / n;
}

// A dozen frames and a picture, drawn in software: about 25 s here; Firefox on CI's GPU-less runners took 239 s and
// 595 s in two identical runs, hence the long limit.
test("a finished night's picture moves from the field to its frame", async () => {
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const gl = canvas.getContext("webgl2", { alpha: false, antialias: false });
  if (gl === null || gl.getExtension("EXT_color_buffer_float") === null)
    throw new Error("this browser cannot draw the screen");
  const screen = new Screen(gl, { still: true });
  await screen.resize(W, H);
  const night = asNight(night2);
  await screen.show({
    kind: "night",
    night,
    seed: 4242,
    frames: [{ night: asNight(night1), seed: 9000 }],
  });
  // the field is closed from t = 10; its strokes and its picture come back from the worker
  let shut: number | null = null;
  void screen.close(10).then((t) => {
    shut = t;
  });
  for (let k = 0; k < 500 && (shut === null || screen.waiting); k++) {
    await pause(20);
    screen.frame(10);
  }
  expect(shut).not.toBeNull();

  const slot = columnSlot(W, H, 1);
  // half way, the flying frame's left edge is at x = 175: just inside it, between two lights resting outside the left
  // gate, the screen is dark at rest
  const between: Rect = [180, 360, 200, 440];
  screen.frame(9.99);
  const before = { slot: brightness(screen, slot), between: brightness(screen, between) };
  screen.frame(10 + TIME.shrink / 2);
  const flying = brightness(screen, between);
  screen.frame(10 + TIME.shrink + 0.1);
  const after = { slot: brightness(screen, slot), between: brightness(screen, between) };

  expect(flying).toBeGreaterThan(before.between + 5);
  expect(after.between).toBeLessThan(flying - 5);
  expect(after.slot).toBeGreaterThan(before.slot + 4);
  screen.release();
}, 1_200_000);

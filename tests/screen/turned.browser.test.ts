// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// docs/tech.md §9: on an upright screen the picture is the same wide picture, turned a quarter clockwise, its left at
// the top. Only the lens's level effects (the colour fringe, the streak) stay level with the device, so the two differ
// by those alone: a little, and never in where anything is.
import { expect, test } from "vite-plus/test";
import night1 from "../../reference/fixtures/night-1.json" with { type: "json" };
import night3 from "../../reference/fixtures/night-3-in-progress.json" with { type: "json" };
import { Screen } from "../../src/screen/screen.ts";
import type { Scene } from "../../src/screen/screen.ts";
import { asNight } from "../../src/core/shape.ts";

const W = 960,
  H = 600;

async function drawn(scene: Scene, turned: boolean): Promise<{ w: number; h: number; px: Uint8Array }> {
  const canvas = document.createElement("canvas");
  canvas.width = turned ? H : W;
  canvas.height = turned ? W : H;
  const gl = canvas.getContext("webgl2", { alpha: false, antialias: false });
  if (gl === null || gl.getExtension("EXT_color_buffer_float") === null)
    throw new Error("this browser cannot draw the screen");
  const screen = new Screen(gl, { still: true });
  await screen.resize(W, H, turned);
  await screen.show(scene);
  for (let k = 0; k < 500 && screen.waiting; k++) {
    await new Promise((resolve) => setTimeout(resolve, 20));
    screen.frame(0);
  }
  screen.frame(0);
  const out = { ...screen.output, px: screen.pixels() };
  screen.release();
  return out;
}

/** Brightness of the wide picture's pixel (x, y), read from either drawing. */
const level = (d: { w: number; px: Uint8Array }, x: number, y: number, turned: boolean): number => {
  // turned clockwise: the picture's (x, y) is the device's (H - 1 - y, x)
  const i = turned ? (x * d.w + (H - 1 - y)) * 4 : (y * d.w + x) * 4;
  return ((d.px[i] ?? 0) + (d.px[i + 1] ?? 0) + (d.px[i + 2] ?? 0)) / 3;
};

test("the upright picture is the wide one turned clockwise", { timeout: 60_000 }, async () => {
  const scene: Scene = {
    kind: "night",
    night: asNight(night3),
    seed: 4242,
    frames: [{ night: asNight(night1), seed: 9000 }], // and a finished night in the column
  };
  const wide = await drawn(scene, false),
    upright = await drawn(scene, true);
  expect([upright.w, upright.h]).toEqual([H, W]);
  // compared in blocks of 8, where the fringe's few pixels and the streak's spread average out
  const B = 8;
  let sum = 0,
    n = 0,
    lit = 0;
  for (let by = 0; by < H / B; by++)
    for (let bx = 0; bx < W / B; bx++) {
      let a = 0,
        b = 0;
      for (let y = by * B; y < (by + 1) * B; y++)
        for (let x = bx * B; x < (bx + 1) * B; x++) {
          a += level(wide, x, y, false);
          b += level(upright, x, y, true);
        }
      sum += Math.abs(a - b) / (B * B);
      n++;
      if (a / (B * B) > 40) lit++;
    }
  expect(lit).toBeGreaterThan(200); // the field is there to compare
  expect(sum / n).toBeLessThan(3);
});

// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// The record can always be looked back along, to the title at its left end: after the pass, after the screen has
// changed size, and on a screen made anew after a lost graphics context.
import { expect, test } from "vite-plus/test";
import night3 from "../../reference/fixtures/night-3-in-progress.json" with { type: "json" };
import { asNight } from "../../src/core/shape.ts";
import { Screen } from "../../src/screen/screen.ts";
import type { Scene } from "../../src/screen/screen.ts";

const W = 480,
  H = 300;
const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const night: Scene = { kind: "night", night: asNight(night3), seed: 4242, frames: [] };

function made(): Screen {
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const gl = canvas.getContext("webgl2", { alpha: false, antialias: false });
  if (gl === null || gl.getExtension("EXT_color_buffer_float") === null)
    throw new Error("this browser cannot draw the screen");
  return new Screen(gl, { still: true });
}

/** Frames from `from` to `to`, giving the worker time to answer, and how bright the last one is (0–255). */
async function run(screen: Screen, from: number, to: number): Promise<number> {
  for (let t = from; t <= to; t += 0.1) {
    screen.frame(t);
    await pause(15);
  }
  const px = screen.pixels();
  let sum = 0;
  for (let i = 0; i < px.length; i += 4) sum += ((px[i] ?? 0) + (px[i + 1] ?? 0) + (px[i + 2] ?? 0)) / 3;
  return sum / (px.length / 4);
}

test("after the pass and a resize, looking back to the title shows the title", async () => {
  const screen = made();
  await screen.resize(W, H);
  await screen.show({ kind: "title" });
  await screen.prepare(night);
  screen.pass(1);
  screen.bring(0.1);
  await run(screen, 0, 2);
  await screen.resize(W, H); // the parked title is made again, at this size
  screen.look("title", 2);
  const title = await run(screen, 2, 6);
  expect(title).toBeGreaterThan(8); // the title's lines, not black
  screen.release();
}, 120_000);

test("a screen made anew, with the title parked, can be looked back along", async () => {
  const screen = made();
  await screen.resize(W, H);
  await screen.show(night);
  screen.park(); // the title is made once the field is ready: it is
  await run(screen, 0, 1);
  expect(screen.away).toBe(false);
  screen.look("title", 1);
  expect(screen.away).toBe(true);
  const title = await run(screen, 1, 5);
  expect(title).toBeGreaterThan(8);
  screen.release();
}, 120_000);

test("a screen made anew that changes size before its field is back has the title parked all the same", async () => {
  const screen = made();
  await screen.resize(W, H);
  void screen.show(night);
  screen.park();
  await screen.resize(W, H);
  await run(screen, 0, 1);
  screen.look("title", 1);
  expect(screen.away).toBe(true);
  screen.release();
}, 120_000);

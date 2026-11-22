// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// docs/tech.md §11.4: with flicker frozen, the build's frames match the reference renderer's. The golden images are the
// reference images, and one more written by `node tools/reference/render.ts golden`.
import { expect, test } from "vite-plus/test";
import night1 from "../../reference/fixtures/night-1.json" with { type: "json" };
import night2 from "../../reference/fixtures/night-2.json" with { type: "json" };
import night3 from "../../reference/fixtures/night-3-in-progress.json" with { type: "json" };
import night3whole from "../../reference/fixtures/night-3.json" with { type: "json" };
import night4 from "../../reference/fixtures/night-4.json" with { type: "json" };
import night5 from "../../reference/fixtures/night-5.json" with { type: "json" };
import { Screen } from "../../src/screen/screen.ts";
import type { Scene } from "../../src/screen/screen.ts";
import { asNight } from "../../src/core/shape.ts";

const W = 1440,
  H = 900,
  BY = 8; // both pictures are reduced eightfold before they are compared

/** A picture reduced: the mean of each BY × BY block, three channels. */
function reduce(rgba: Uint8Array | Uint8ClampedArray): Float32Array {
  const w = W / BY,
    h = Math.floor(H / BY);
  const out = new Float32Array(w * h * 3);
  for (let y = 0; y < h * BY; y++)
    for (let x = 0; x < W; x++) {
      const from = (y * W + x) * 4,
        to = (Math.floor(y / BY) * w + Math.floor(x / BY)) * 3;
      for (let c = 0; c < 3; c++) out[to + c] = (out[to + c] ?? 0) + (rgba[from + c] ?? 0) / (BY * BY);
    }
  return out;
}

/**
 * The pictures each frame is compared with. Two are the reference images themselves (drawn by `node
 * tools/reference/render.ts`); the third has no reference image of its own and is drawn with `... golden`.
 */
// (each address written out whole, so that Vite can see it and serve the file)
const GOLDEN: Record<string, URL> = {
  title: new URL("../../reference/images/00-title.png", import.meta.url),
  "night-3-in-progress": new URL("../../reference/images/01-night-3-in-progress.png", import.meta.url),
  "night-5": new URL("./golden/night-5.png", import.meta.url),
};

async function golden(name: string): Promise<Float32Array> {
  const url = GOLDEN[name];
  if (url === undefined) throw new Error(`no golden frame for ${name}`);
  const file = await fetch(url);
  const bitmap = await createImageBitmap(await file.blob(), {
    colorSpaceConversion: "none",
    premultiplyAlpha: "none",
  });
  const context = new OffscreenCanvas(W, H).getContext("2d");
  if (context === null) throw new Error("no 2D canvas");
  context.drawImage(bitmap, 0, 0);
  return reduce(context.getImageData(0, 0, W, H).data);
}

async function drawn(scene: Scene): Promise<Float32Array> {
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const gl = canvas.getContext("webgl2", { alpha: false, antialias: false });
  if (gl === null || gl.getExtension("EXT_color_buffer_float") === null)
    throw new Error("this browser cannot draw the screen");
  const screen = new Screen(gl, { still: true });
  await screen.resize(W, H);
  await screen.show(scene);
  // the column's pictures are drawn once their paint and light come back from the worker
  for (let k = 0; k < 500 && screen.waiting; k++) {
    await new Promise((resolve) => setTimeout(resolve, 20));
    screen.frame(0);
  }
  screen.frame(0);
  const picture = reduce(screen.pixels());
  screen.release(); // its paint worker stops
  return picture;
}

/** The mean difference of two reduced pictures, in levels of 255: over all of them, or over a box of blocks. */
function difference(
  a: Float32Array,
  b: Float32Array,
  [x0, y0, x1, y1]: readonly [number, number, number, number] = [0, 0, W / BY, Math.floor(H / BY)],
): number {
  let sum = 0,
    n = 0;
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++)
      for (let c = 0; c < 3; c++) {
        const i = (y * (W / BY) + x) * 3 + c;
        sum += Math.abs((a[i] ?? 0) - (b[i] ?? 0));
        n++;
      }
  return sum / n;
}
/** The column of this run's frames at 1440 × 900, in reduced blocks. */
const COLUMN = [2, 15, 21, 97] as const;

// Every browser must be able to draw the screen at all (docs/tech.md §9).
test("the screen draws here", async () => {
  const picture = await drawn({ kind: "title" });
  const mean = picture.reduce((sum, v) => sum + v, 0) / picture.length;
  expect(mean).toBeGreaterThan(5); // not black
  expect(mean).toBeLessThan(120); // and mostly dark
}, 60_000); // drawn in software in the browsers here, beside other tests

// The golden frames are checked in all three engines, to the same tolerance (docs/tech.md §11.4).

// the reference draws the column's frames with these seeds (tools/reference/render.ts)
const earlier = [night1, night2, night3whole, night4].map((night, k) => ({
  night: asNight(night),
  seed: 9000 + k * 77,
}));
const scenes: [string, Scene][] = [
  ["title", { kind: "title" }],
  [
    "night-3-in-progress",
    {
      kind: "night",
      night: asNight(night3),
      seed: 4242,
      frames: earlier.slice(0, 2),
    },
  ],
  ["night-5", { kind: "night", night: asNight(night5), seed: 4242, frames: earlier }],
];

/**
 * How far each frame may be from its reference, as a mean over 8 × 8 blocks, in levels of 255: about half again what
 * was measured on 21 November 2026, in all three engines alike (the whole frame; the column alone). Not zero: the GPU's
 * blurs are Gaussians matched to the reference's box blurs, and the two lenses work at different precision.
 * Measured: title 0.98; night 3, 0.35 and 0.66; night 5, 0.49 and 1.10.
 */
const LIMIT: Record<string, { whole: number; column: number }> = {
  title: { whole: 1.5, column: 0 },
  "night-3-in-progress": { whole: 0.55, column: 1 },
  "night-5": { whole: 0.75, column: 1.65 },
};

test.each(scenes)(
  "the build draws %s as the reference does",
  async (name, scene) => {
    const [build, reference] = [await drawn(scene), await golden(name)];
    const limit = LIMIT[name] ?? { whole: 0, column: 0 };
    expect(difference(build, reference)).toBeLessThanOrEqual(limit.whole);
    // and the column alone, whose finished nights are drawn by another path: once, small, and kept
    if (scene.kind === "night") expect(difference(build, reference, COLUMN)).toBeLessThanOrEqual(limit.column);
  },
  60_000,
);

// The title laid stroke by stroke, row by row and cut by cut, ends as the title at rest.
test("the title laid stroke by stroke ends as the reference's title", async () => {
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const gl = canvas.getContext("webgl2", { alpha: false, antialias: false });
  if (gl === null || gl.getExtension("EXT_color_buffer_float") === null)
    throw new Error("this browser cannot draw the screen");
  const screen = new Screen(gl, { still: true });
  await screen.resize(W, H);
  await screen.show({ kind: "title", entrance: true });
  // the first frame starts it; once the worker has painted every part, a frame a second lays them on time
  screen.frame(0);
  for (let k = 0; k < 600 && !screen.titlePainted; k++) await new Promise((resolve) => setTimeout(resolve, 50));
  let t = 0;
  for (let k = 0; k < 20 && screen.laying; k++) screen.frame((t += 1));
  expect(screen.laying).toBe(false);
  screen.frame(t + 2); // its fresh paint dulled
  expect(difference(reduce(screen.pixels()), await golden("title"))).toBeLessThanOrEqual(LIMIT["title"]?.whole ?? 0);
  screen.release();
}, 120_000);

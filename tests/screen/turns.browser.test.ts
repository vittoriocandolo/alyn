// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// docs/tech.md §5, §6.2: a night played turn by turn ends, at every rest, as the same night shown at rest. The ground
// light of each moment of a turn is kept under a key; a key that did not change from turn to turn once showed the
// ground of an earlier turn from the second move of every night. One difference is known and allowed: a stroke laid
// live keeps the relief of fresh paint, while the same stroke painted whole is painted as old (docs/tech.md §6.3), so
// the glint on the wall's strokes can differ. So: off the wall, nothing differs; on it, little.
import { expect, test } from "vite-plus/test";
import { BOTS } from "../../sim/bots.ts";
import { Stream } from "../../src/core/rng.ts";
import { newRun, step } from "../../src/core/step.ts";
import type { Run } from "../../src/core/types.ts";
import { ends, schedule } from "../../src/director/director.ts";
import { W as COLS9, H as ROWS6 } from "../../src/core/field.ts";
import { layout } from "../../src/screen/layout.ts";
import { Screen } from "../../src/screen/screen.ts";

const W = 480,
  H = 300;
const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function screen(): Screen {
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const gl = canvas.getContext("webgl2", { alpha: false, antialias: false });
  if (gl === null || gl.getExtension("EXT_color_buffer_float") === null)
    throw new Error("this browser cannot draw the screen");
  return new Screen(gl, { still: true });
}

/** Frames at `time` until the worker has answered everything it was asked, then one more. */
async function settle(s: Screen, time: number): Promise<Uint8Array> {
  for (let k = 0; k < 40; k++) {
    s.frame(time);
    await pause(25);
  }
  s.frame(time);
  return s.pixels();
}

/**
 * How many pixels differ by more than a trace off the wall: a quarter of a cell's margin round every wall cell is the
 * wall's, for the bloom of its glint.
 */
function offWall(a: Uint8Array, b: Uint8Array, wall: string): number {
  const { ox, oy, cell } = layout(W, H);
  const m = cell / 4;
  const isWall = (x: number, y: number): boolean => {
    const cx = Math.floor((x - ox) / cell),
      cy = Math.floor((y - oy) / cell);
    return cx >= 0 && cy >= 0 && cx < COLS9 && cy < ROWS6 && wall[cy * COLS9 + cx] === "1";
  };
  let n = 0;
  for (let i = 0; i < a.length; i += 4) {
    const d = Math.max(...[0, 1, 2].map((c) => Math.abs((a[i + c] ?? 0) - (b[i + c] ?? 0))));
    if (d <= 8) continue;
    const x = (i / 4) % W,
      y = Math.floor(i / 4 / W);
    const near = [-m, 0, m].some((dx) => [-m, 0, m].some((dy) => isWall(x + dx, y + dy)));
    if (!near) n++;
  }
  return n;
}

const mean = (a: Uint8Array, b: Uint8Array): number => {
  let sum = 0;
  for (let i = 0; i < a.length; i += 4) for (let c = 0; c < 3; c++) sum += Math.abs((a[i + c] ?? 0) - (b[i + c] ?? 0));
  return sum / ((a.length / 4) * 3);
};

// A whole night drawn in software: about 220 s in Firefox on CI's GPU-less runners, hence the long limit.
test("a night played turn by turn ends, at every rest, as the same night shown at rest", async () => {
  let { run } = newRun("turns");
  const seed = 4242,
    plan = BOTS["plan1"];
  if (plan === undefined) throw new Error("sim/bots.ts has no plan1");
  const played = screen();
  await played.resize(W, H);
  await played.show({ kind: "night", night: run.night, seed, frames: [] });
  const r = new Stream(3);
  let time = 0;
  for (let turn = 0; turn < 4 && run.phase === "night"; turn++) {
    const before: Run = run;
    const next = step(run, plan(run.night, r));
    run = next.run;
    const cues = schedule(next.events, time + 0.1);
    played.play(before.night, next.events, run.night, cues);
    // the turn as it is drawn, frame by frame, as far as its end and the paint's closing after it
    const end = ends(cues) + 1;
    for (; time < end; time += 0.2) {
      played.frame(time);
      await pause(20);
    }
    const atRest = await settle(played, end);
    const fresh = screen();
    await fresh.resize(W, H);
    await fresh.show({ kind: "night", night: run.night, seed, frames: [] });
    const shown = await settle(fresh, end);
    fresh.release();
    expect(offWall(atRest, shown, run.night.wall), `off the wall, after turn ${turn + 1}`).toBe(0);
    expect(mean(atRest, shown), `in all, after turn ${turn + 1}`).toBeLessThan(0.25);
  }
  played.release();
}, 1_200_000);

// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// Measures how readable the wall's paint is, as far as the paint alone can show it, over many real states
// played by the two-move planner through the game's own rules.   node tools/reference/check.ts [states]
// Each state's paint is measured twice: painted whole (as on a resize or a resume), and laid stroke by stroke as the
// game lays it while it is played.
import { BOTS } from "../../sim/bots.ts";
import { H, W } from "../../src/core/field.ts";
import { Stream } from "../../src/core/rng.ts";
import { newRun, step } from "../../src/core/step.ts";
import type { Night } from "../../src/core/types.ts";
import { Paint, THIN, WallLayer, fresh, paintWall } from "../../src/screen/paint.ts";

/** A night stopped part-way: night k + 1 of run i, after `moves` moves (or where it ended). */
function state(i: number, k: number, moves: number): Night {
  let { run } = newRun(`check-${i}`);
  const r = new Stream(i);
  for (let guard = 0; guard < 400 && run.phase !== "over"; guard++) {
    if (run.night.n === k + 1 && (run.phase !== "night" || moves-- <= 0)) return run.night;
    const plan = BOTS["plan2"];
    if (plan === undefined) throw new Error("sim/bots.ts has no plan2");
    run = step(run, run.phase === "between" ? { t: "next" } : plan(run.night, r)).run;
  }
  return run.night;
}

const N = Number(process.argv[2] ?? 50),
  cell = 108;
// The rules: every wall cell is at least 60% paint, and 97 in 100 are at least 70%; no open cell is more than 3% paint.
// A cell where someone lies under the wall is left out: the paint is thin there on purpose.
type How = "whole" | "laid";
const wall: number[] = [],
  open: number[] = [];
const by: Record<How, { wall: number[]; open: number[] }> = {
  whole: { wall: [], open: [] },
  laid: { wall: [], open: [] },
};
for (let i = 0; i < N; i++) {
  const night = state(i, i % 5, 6 + (i % 7));
  const whole = new Paint(W * cell, H * cell),
    laid = new Paint(W * cell, H * cell);
  paintWall(whole, night, 0, 0, cell, 100 + i);
  const layer = new WallLayer(laid, 0, 0, cell, 100 + i);
  for (const e of night.events) layer.lay(e);
  const turn = night.events.filter((e) => e.t === "segment").length;
  measure(night, whole.through, "whole");
  measure(night, shown(laid, turn), "laid");
}

/** What gets through the paint at this turn, as the shader computes it (docs/tech.md §6.3). */
function shown(paint: Paint, turn: number): Float32Array {
  const out = new Float32Array(paint.w * paint.h);
  for (let i = 0; i < out.length; i++) {
    const [under = 0, cover = 0, thin = 0, laidOn = 0] = [0, 1, 2, 3].map((j) => paint.top[i * 4 + j]);
    const young = fresh(Math.max(0, turn - laidOn));
    out[i] = Math.max(
      paint.relief[i * 4 + 3] ?? 0,
      (under / 255) * (1 - (cover / 255) * (1 - THIN * young * (thin / 255))),
    );
  }
  return out;
}

function measure(night: Night, through: Float32Array, how: How): void {
  const under = new Set(night.events.flatMap((e) => (e.t === "taken" && e.how === "walled" ? [e.cell] : [])));
  for (let c = 0; c < W * H; c++) {
    if (under.has(c)) continue;
    let cover = 0;
    const x0 = (c % W) * cell,
      y0 = ((c / W) | 0) * cell;
    for (let y = y0; y < y0 + cell; y++)
      for (let x = x0; x < x0 + cell; x++) cover += 1 - (through[y * W * cell + x] ?? 0);
    (night.wall[c] === "1" ? wall : open).push(cover / (cell * cell));
    (night.wall[c] === "1" ? by[how].wall : by[how].open).push(cover / (cell * cell));
  }
}

const pct = (x: number): string => `${(100 * x).toFixed(1)}%`;
const share = (a: number[], f: (c: number) => boolean): number => a.filter(f).length / a.length;
const least = Math.min(...wall),
  most = Math.max(...open),
  at80 = share(wall, (c) => c >= 0.8);
console.log(`${N} states, each painted whole and laid stroke by stroke; cell ${cell} px`);
console.log(
  `wall cells: ${wall.length} · least covered ${pct(least)} · at least 80% covered: ${pct(at80)} · at least 70%: ${pct(share(wall, (c) => c >= 0.7))}`,
);
console.log(`open cells: ${open.length} · most covered ${pct(most)}`);
for (const [how, b] of Object.entries(by))
  console.log(
    `  ${how}: least ${pct(Math.min(...b.wall))} · ≥70% ${pct(share(b.wall, (c) => c >= 0.7))} · open at most ${pct(Math.max(...b.open))}`,
  );
const ok = least >= 0.6 && share(wall, (c) => c >= 0.7) >= 0.97 && most <= 0.03;
console.log(ok ? "pass" : "FAIL");
process.exit(ok ? 0 : 1);

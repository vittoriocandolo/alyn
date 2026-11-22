// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// The first run's seed (docs/tech.md §3.5): the first of first-0, first-1, … whose night 1 has a light that can go out
// in one flick and no light under the second trace, and on which the two-move planner takes all five out.
//   node tools/first-seed.ts
import { BOTS } from "../sim/bots.ts";
import { flicks } from "../src/core/field.ts";
import { Stream } from "../src/core/rng.ts";
import { newRun, step } from "../src/core/step.ts";

const plan2 = BOTS["plan2"];
if (!plan2) throw new Error("plan2");
for (let i = 0; i < 10_000; i++) {
  const seed = `first-${i}`;
  let { run } = newRun(seed);
  const night = run.night;
  if (!flicks(night).some((f) => f.out)) continue;
  const after = night.traces[1]?.cells ?? [];
  if (night.lights.some((l) => l.at !== null && after.includes(l.at))) continue;
  const r = new Stream(1);
  while (run.phase === "night") run = step(run, plan2(run.night, r)).run;
  if (run.night.lights.every((l) => l.fate === "out")) {
    console.log(seed);
    break;
  }
}

// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// Runs played by the two-move planner, for pictures of a run in progress and of a run's end (tools/look.ts).
//   node tools/runs.ts      prints the seeds it would use and what became of each
import { BOTS } from "../sim/bots.ts";
import { Stream } from "../src/core/rng.ts";
import { newRun, step } from "../src/core/step.ts";
import type { Run } from "../src/core/types.ts";

const bot = BOTS["plan2"];

/** Plays `seed` with the two-move planner until `until` holds or the run is over. */
export function playTo(seed: string, until: (run: Run) => boolean = () => false): Run {
  let { run } = newRun(seed);
  const random = new Stream(7);
  while (!until(run) && run.phase !== "over" && bot) {
    const action = run.phase === "between" ? { t: "next" as const } : bot(run.night, random);
    run = step(run, action).run;
  }
  return run;
}

/** A run in its third night, someone already taken, eight moves in; and a finished run with survivors. */
export function pictured(): { middle: Run; end: Run } {
  let middle: Run | null = null,
    end: Run | null = null;
  for (let k = 0; k < 400 && (middle === null || end === null); k++) {
    const seed = `look-${k}`;
    const done = playTo(seed);
    const survivors = done.night.lights.filter((l) => l.fate === "out").length;
    const lost = (r: Run): boolean => [...r.finished, r.night].some((n) => n.lights.some((l) => l.fate === "taken"));
    if (end === null && done.night.n === 5 && survivors >= 2 && survivors <= 3) end = done;
    if (middle === null && done.night.n >= 4) {
      const third = playTo(seed, (r) => r.night.n === 3 && r.night.events.filter((e) => e.t === "slide").length === 8);
      if (third.night.n === 3 && third.phase === "night" && lost(third)) middle = third;
    }
  }
  if (middle === null || end === null) throw new Error("no run found to picture");
  return { middle, end };
}

if (import.meta.main) {
  const { middle, end } = pictured();
  console.log(`in progress: ${middle.seed}, night ${middle.night.n}`);
  console.log(`finished: ${end.seed}, ${end.night.lights.filter((l) => l.fate === "out").length} came through`);
}

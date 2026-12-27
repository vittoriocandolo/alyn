// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// Five bots playing the game's own rules through step() (docs/tech.md §11.3). Prints what each brings out of one night
// played alone, and of whole runs.
//   node sim/run-sim.ts [runs] [bots]          e.g.  node sim/run-sim.ts 200 plan2
import { Stream, fnv, streams } from "../src/core/rng.ts";
import { newRun, setUp, step } from "../src/core/step.ts";
import type { Light, Night, Run } from "../src/core/types.ts";
import { BOTS } from "./bots.ts";
import type { Bot } from "./bots.ts";

export type Tally = {
  runs: number;
  survivors: number;
  ends: number[]; // runs ending with 0..5
  moves: number;
  walled: number;
  cut: number;
  waits: number;
  /** Runs in which, before some move, the next segment lay on two lights or more. */
  doubled: number;
  /** Lights out of those who started, by night; and how many runs reached that night. */
  outByNight: number[];
  startedByNight: number[];
};

/** Plays whole runs with one bot. Seeds are "sim-0", "sim-1", … */
export function simulate(bot: Bot, runs: number): Tally {
  const t: Tally = {
    runs,
    survivors: 0,
    ends: [0, 0, 0, 0, 0, 0],
    moves: 0,
    walled: 0,
    cut: 0,
    waits: 0,
    doubled: 0,
    outByNight: [0, 0, 0, 0, 0],
    startedByNight: [0, 0, 0, 0, 0],
  };
  for (let i = 0; i < runs; i++) {
    const seed = `sim-${i}`;
    const r = new Stream(fnv(`${seed}/player`));
    let { run } = newRun(seed);
    let doubled = false;
    for (let guard = 0; run.phase !== "over" && guard < 1000; guard++) {
      if (run.phase === "between") {
        tallyNight(t, run);
        run = step(run, { t: "next" }).run;
        continue;
      }
      doubled ||= threatensTwo(run.night);
      const action = bot(run.night, r);
      const done = step(run, action);
      if (done.events.length === 0) throw new Error(`${seed}: the bot chose a refused action`);
      t.moves++;
      if (action.t === "wait") t.waits++;
      for (const e of done.events) if (e.t === "taken") t[e.how === "walled" ? "walled" : "cut"]++;
      run = done.run;
    }
    tallyNight(t, run);
    if (doubled) t.doubled++;
    const survivors = run.night.lights.filter((l) => l.fate === "out").length;
    t.survivors += survivors;
    t.ends[survivors] = (t.ends[survivors] ?? 0) + 1;
  }
  return t;
}

/** Whether the next segment lies on two lights on the field or more. */
export function threatensTwo(night: Night): boolean {
  const next = new Set(night.traces[0]?.cells ?? []);
  return night.lights.filter((l) => l.fate === "field" && l.at !== null && next.has(l.at)).length >= 2;
}

function tallyNight(t: Tally, run: Run): void {
  const k = run.night.n - 1;
  t.outByNight[k] = (t.outByNight[k] ?? 0) + run.night.lights.filter((l) => l.fate === "out").length;
  t.startedByNight[k] = (t.startedByNight[k] ?? 0) + run.night.lights.length;
}

export type Alone = { out: number; all: number; moves: number; wall: number };

/** One night played alone, with five lights and nobody yet taken. */
export function alone(bot: Bot, n: number, runs: number): Alone {
  const t: Alone = { out: 0, all: 0, moves: 0, wall: 0 };
  const five: Light[] = [0, 1, 2, 3, 4].map((id) => ({
    id,
    fate: "field",
    at: null,
    ticks: n - 1,
  }));
  for (let i = 0; i < runs; i++) {
    const seed = `alone-${n}-${i}`;
    const rng = streams(seed, n);
    const board = new Stream(rng.board),
      wall = new Stream(rng.wall);
    const { night } = setUp(n, five, { board, wall });
    let run: Run = {
      version: 1,
      seed,
      rng: { board: board.state, wall: wall.state },
      phase: "night",
      night,
      finished: [],
    };
    const r = new Stream(fnv(`${seed}/player`));
    while (run.phase === "night") {
      run = step(run, bot(run.night, r)).run;
      t.moves++;
    }
    const out = run.night.lights.filter((l) => l.fate === "out").length;
    t.out += out;
    t.all += out === 5 ? 1 : 0;
    t.wall += (run.night.wall.split("1").length - 1) / run.night.wall.length;
  }
  return t;
}

function main(): void {
  const runs = Number(process.argv[2] ?? 200);
  const which = (process.argv[3] ?? "random,reacts,plan1,plan2,plan3").split(",");
  const f = (x: number, d = 1): string => x.toFixed(d);
  console.log(`Each night alone, five lights, ${runs} fields: lights out | all five out | moves | wall at the end`);
  for (let n = 1; n <= 5; n++) {
    const row = which.map((name) => {
      const bot = BOTS[name];
      if (!bot) throw new Error(`no bot is called ${name}`);
      const t = alone(bot, n, runs);
      return `${name} ${f(t.out / runs, 2)} | ${f((100 * t.all) / runs, 0)}% | ${f(t.moves / runs)} | ${f((100 * t.wall) / runs, 0)}%`;
    });
    console.log(`night ${n}:  ${row.join("   ")}`);
  }
  console.log("");
  console.log(
    `Whole runs (${runs}): mean survivors | runs ending with 0..5 | moves | walled : cut | waits | share out by night | runs with a double threat`,
  );
  for (const name of which) {
    const bot = BOTS[name];
    if (!bot) throw new Error(`no bot is called ${name}`);
    const t = simulate(bot, runs);
    const nights = t.outByNight.map((o, k) => f(o / Math.max(1, t.startedByNight[k] ?? 0), 2)).join(" ");
    console.log(
      `${name}: ${f(t.survivors / runs, 2)} | ${t.ends.map((e) => f((100 * e) / runs, 0) + "%").join(" ")} | ${f(t.moves / runs)} | ${f(t.walled / runs, 2)} : ${f(t.cut / runs, 2)} | ${f(t.waits / runs)} | ${nights} | ${f((100 * t.doubled) / runs, 0)}%`,
    );
  }
}
if (import.meta.url === `file://${process.argv[1] ?? ""}`) main();

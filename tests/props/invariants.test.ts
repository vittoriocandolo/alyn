// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// docs/tech.md §11.2: what holds for any seed and any sequence of legal actions.
import * as fc from "fast-check";
import { expect, test } from "vite-plus/test";
import { flicks } from "../../src/core/field.ts";
import { encode, movesOf, newRun, replay, step } from "../../src/core/step.ts";
import type { Action, Run } from "../../src/core/types.ts";

/** Plays a run by a list of choices: each picks one legal action (a wait, or one of the flicks). */
function play(seed: string, choices: number[], check: (before: Run, after: Run) => void): { run: Run; moves: string } {
  let { run } = newRun(seed);
  let moves = "";
  for (const choice of choices) {
    if (run.phase === "over") break;
    const options: Action[] =
      run.phase === "between"
        ? [{ t: "next" }]
        : [{ t: "wait" }, ...flicks(run.night).map((f): Action => ({ t: "flick", light: f.light, dir: f.dir }))];
    const action = options[choice % options.length] ?? { t: "wait" };
    const done = step(run, action);
    expect(done.events.length).toBeGreaterThan(0);
    check(run, done.run);
    moves += encode(action);
    run = done.run;
  }
  return { run, moves };
}

const seeds = fc.string({ minLength: 1, maxLength: 8 });
const choices = fc.array(fc.nat(40), { minLength: 1, maxLength: 160 });

test("five lights, one fate each; none on wall, none sharing a cell; the wall never shrinks; no one returns", async () => {
  await fc.assert(
    fc.property(seeds, choices, (seed, picks) => {
      const takenEver = new Set<number>();
      play(seed, picks, (before, after) => {
        const night = after.night;
        const field = night.lights.filter((l) => l.fate === "field");
        for (const l of field) expect(night.wall[l.at ?? 0]).toBe("0");
        expect(new Set(field.map((l) => l.at)).size).toBe(field.length);
        // every one of the five is somewhere: on this night, or taken in an earlier one
        const here = new Set(night.lights.map((l) => l.id));
        const earlier = [...after.finished, before.night].flatMap((n) =>
          n.lights.filter((l) => l.fate === "taken").map((l) => l.id),
        );
        for (const id of [0, 1, 2, 3, 4]) expect(here.has(id) || earlier.includes(id)).toBe(true);
        if (before.night.n === night.n)
          for (let c = 0; c < 54; c++) if (before.night.wall[c] === "1") expect(night.wall[c]).toBe("1");
        for (const l of night.lights) {
          if (l.fate === "taken") takenEver.add(l.id);
          else expect(takenEver.has(l.id)).toBe(false);
        }
      });
    }),
    { numRuns: 150 },
  );
});

test("while a light is on the field, something can be flicked: at a night's start and after every move", async () => {
  const free = (run: Run): void => {
    if (run.phase === "night") expect(flicks(run.night).length).toBeGreaterThan(0);
  };
  await fc.assert(
    fc.property(seeds, choices, (seed, picks) => {
      free(newRun(seed).run);
      play(seed, picks, (_, after) => {
        free(after);
      });
    }),
    { numRuns: 150 },
  );
});

test("every night ends within 56 turns", async () => {
  await fc.assert(
    fc.property(seeds, (seed) => {
      // waiting only: the slowest a night can go
      let { run } = newRun(seed);
      let turns = 0;
      while (run.phase === "night") {
        run = step(run, { t: "wait" }).run;
        turns++;
        expect(turns).toBeLessThanOrEqual(56);
      }
    }),
    { numRuns: 100 },
  );
});

test("save, load and continue equals continue", async () => {
  await fc.assert(
    fc.property(seeds, choices, choices, (seed, first, rest) => {
      const { run } = play(seed, first, () => {});
      const loaded = JSON.parse(JSON.stringify(run)) as Run;
      let a = run,
        b = loaded;
      for (const pick of rest) {
        if (a.phase === "over") break;
        const options: Action[] =
          a.phase === "between"
            ? [{ t: "next" }]
            : [{ t: "wait" }, ...flicks(a.night).map((f): Action => ({ t: "flick", light: f.light, dir: f.dir }))];
        const action = options[pick % options.length] ?? { t: "wait" };
        a = step(a, action).run;
        b = step(b, action).run;
      }
      expect(b).toEqual(a);
    }),
    { numRuns: 60 },
  );
});

test("a record entry replays to the run that was played", async () => {
  await fc.assert(
    fc.property(seeds, choices, (seed, picks) => {
      const { run, moves } = play(seed, picks, () => {});
      expect(replay(seed, moves)).toEqual(run);
    }),
    { numRuns: 80 },
  );
});

test("a run's moves can be read back from its events", async () => {
  await fc.assert(
    fc.property(seeds, choices, (seed, picks) => {
      const { run, moves } = play(seed, picks, () => {});
      expect(movesOf(run)).toBe(moves);
    }),
    { numRuns: 80 },
  );
});

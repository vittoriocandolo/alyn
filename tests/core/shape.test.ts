// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// docs/tech.md §3.1: a night read from outside is checked against its type, not cast to it.
import { readFileSync, readdirSync } from "node:fs";
import { expect, test } from "vite-plus/test";
import { flicks } from "../../src/core/field.ts";
import { ShapeError, asNight } from "../../src/core/shape.ts";
import { newRun, step } from "../../src/core/step.ts";

const fixtures = readdirSync("reference/fixtures").filter((f) => /^night-.*\.json$/.test(f));
const read = (name: string): unknown => JSON.parse(readFileSync(`reference/fixtures/${name}`, "utf8"));

test.each(fixtures)("the fixture %s is a night, and parsing keeps it whole", (name) => {
  const raw = read(name);
  expect(asNight(raw)).toEqual(raw);
});

test("a damaged night says where it is wrong", () => {
  const night = read("night-1.json") as { lights: { fate: string }[]; wall: string };
  const bad = structuredClone(night);
  const first = bad.lights[0];
  if (first) first.fate = "gone";
  expect(() => asNight(bad)).toThrow(new ShapeError("night.lights[0].fate: not one of field, out, taken"));
  expect(() => asNight({ ...night, wall: "01" })).toThrow(ShapeError);
  expect(() => asNight({ ...night, lights: [] })).toThrow(/one to five lights/);
  expect(() => asNight({ ...night, lights: [...night.lights].reverse() })).toThrow(/in id order/);
  expect(() => asNight(null)).toThrow(/not an object/);
  const out = structuredClone(night);
  const second = out.lights[1];
  if (second) Object.assign(second, { fate: "out", at: 3 });
  expect(() => asNight(out)).toThrow(/out, yet somewhere/);
});

test.each([
  ["a list that is not one", { gates: {} }, "night.gates: not an array"],
  ["a night beyond the fifth", { n: 6 }, "night.n: not a whole number from 1 to 5"],
  ["a night before the first", { n: 0 }, "night.n: not a whole number from 1 to 5"],
  ["half a night", { n: 1.5 }, "night.n: not a whole number from 1 to 5"],
  ["three traces", { traces: [{}, {}, {}] }, "night.traces: more than two"],
  [
    "a light on the field that stands nowhere",
    { lights: [{ id: 0, fate: "field", at: null, ticks: 0 }] },
    "night.lights[0].at: field, yet nowhere",
  ],
  [
    "a slide out that is neither true nor false",
    { events: [{ t: "slide", light: 0, from: 0, to: 1, dir: 3, out: 1 }] },
    "night.events[0].out: not true or false",
  ],
])("a night with %s is refused, saying where", (_, change, message) => {
  expect(() => asNight({ ...(read("night-1.json") as object), ...change })).toThrow(new ShapeError(message));
});

test("every night the rules play is a night, whatever happened in it, and parsing keeps it whole", () => {
  const kinds = new Set<string>();
  for (let i = 0; i < 40; i++) {
    let { run } = newRun(`shape-${i}`);
    for (let k = 0; run.phase !== "over"; k++) {
      const all = flicks(run.night);
      const f = k % 4 === 3 ? undefined : (all.find((x) => x.out) ?? all[k % all.length]);
      const move = f === undefined ? ({ t: "wait" } as const) : ({ t: "flick", light: f.light, dir: f.dir } as const);
      run = step(run, run.phase === "between" ? { t: "next" } : move).run;
    }
    for (const night of [...run.finished, run.night]) {
      expect(asNight(JSON.parse(JSON.stringify(night)))).toEqual(night);
      for (const e of night.events) kinds.add(e.t);
    }
  }
  const every = ["arrive", "closed", "night-end", "run-end", "seed", "segment", "slide", "taken", "trace", "wait"];
  expect([...kinds].sort()).toEqual(every);
});

// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// A night read from outside the program (the fixtures in reference/fixtures), checked against its type (docs/tech.md
// §3.1) rather than cast to it: a fixture that has drifted from the type says where, instead of drawing something
// wrong.
import type { Cell, Dir, Event, Gate, Light, Night, Segment } from "./types.ts";

/** A value that is not what it should be, and where it is. */
export class ShapeError extends Error {
  override name = "ShapeError";
}

type Obj = Record<string, unknown>;

function obj(v: unknown, at: string): Obj {
  if (typeof v !== "object" || v === null || Array.isArray(v)) throw new ShapeError(`${at}: not an object`);
  return v as Obj;
}
function arr(v: unknown, at: string): unknown[] {
  if (!Array.isArray(v)) throw new ShapeError(`${at}: not an array`);
  return v;
}
function int(v: unknown, at: string, lo: number, hi: number): number {
  if (!Number.isInteger(v) || (v as number) < lo || (v as number) > hi)
    throw new ShapeError(`${at}: not a whole number from ${lo} to ${hi}`);
  return v as number;
}
function bool(v: unknown, at: string): boolean {
  if (typeof v !== "boolean") throw new ShapeError(`${at}: not true or false`);
  return v;
}
function oneOf<T extends string>(v: unknown, at: string, of: readonly T[]): T {
  if (!of.includes(v as T)) throw new ShapeError(`${at}: not one of ${of.join(", ")}`);
  return v as T;
}

const cell = (v: unknown, at: string): Cell => int(v, at, 0, 53);
const dir = (v: unknown, at: string): Dir => int(v, at, 0, 3) as Dir;
const light = (v: unknown, at: string): number => int(v, at, 0, 4);
const lights = (v: unknown, at: string): number[] => arr(v, at).map((l, i) => light(l, `${at}[${i}]`));

function segment(v: unknown, at: string): Segment {
  const o = obj(v, at);
  return {
    cells: arr(o["cells"], `${at}.cells`).map((c, i) => cell(c, `${at}.cells[${i}]`)),
    dir: dir(o["dir"], `${at}.dir`),
  };
}
function gate(v: unknown, at: string): Gate {
  const o = obj(v, at);
  return { side: dir(o["side"], `${at}.side`), cell: cell(o["cell"], `${at}.cell`) };
}
function aLight(v: unknown, at: string): Light {
  const o = obj(v, at);
  const fate = oneOf(o["fate"], `${at}.fate`, ["field", "out", "taken"] as const);
  // one that is out stands nowhere; one on the field, or taken, stands (or was taken) somewhere
  const where = o["at"] === null ? null : cell(o["at"], `${at}.at`);
  if ((where === null) !== (fate === "out"))
    throw new ShapeError(`${at}.at: ${fate === "out" ? "out, yet somewhere" : `${fate}, yet nowhere`}`);
  return {
    id: light(o["id"], `${at}.id`),
    fate,
    at: where,
    ticks: int(o["ticks"], `${at}.ticks`, 0, 5),
  };
}

function event(v: unknown, at: string): Event {
  const o = obj(v, at);
  const t = oneOf(o["t"], `${at}.t`, [
    "arrive",
    "seed",
    "trace",
    "slide",
    "wait",
    "pass",
    "segment",
    "taken",
    "closed",
    "night-end",
    "run-end",
  ] as const);
  switch (t) {
    case "arrive":
      return { t, light: light(o["light"], `${at}.light`), cell: cell(o["cell"], `${at}.cell`) };
    case "seed":
      return { t, cell: cell(o["cell"], `${at}.cell`) };
    case "trace":
    case "segment":
      return { t, segment: segment(o["segment"], `${at}.segment`) };
    case "slide": {
      const slide: Event = {
        t,
        light: light(o["light"], `${at}.light`),
        from: cell(o["from"], `${at}.from`),
        to: cell(o["to"], `${at}.to`),
        dir: dir(o["dir"], `${at}.dir`),
        out: bool(o["out"], `${at}.out`),
      };
      // written by the rules since the fixtures were made: present in a saved run, absent in a fixture
      if (o["stop"] !== undefined)
        slide.stop = oneOf(o["stop"], `${at}.stop`, ["edge", "wall", "light", "gate"] as const);
      if (o["against"] !== undefined) slide.against = light(o["against"], `${at}.against`);
      return slide;
    }
    case "wait":
    case "pass":
      return { t };
    case "taken":
      return {
        t,
        light: light(o["light"], `${at}.light`),
        cell: cell(o["cell"], `${at}.cell`),
        how: oneOf(o["how"], `${at}.how`, ["walled", "cut"] as const),
      };
    case "closed":
      return { t, gate: gate(o["gate"], `${at}.gate`) };
    case "night-end":
      return { t, out: lights(o["out"], `${at}.out`) };
    case "run-end":
      return { t, survivors: lights(o["survivors"], `${at}.survivors`) };
  }
}

/** `value` as a night, if it is one; otherwise a ShapeError naming the first thing that is wrong. */
export function asNight(value: unknown, at = "night"): Night {
  const o = obj(value, at);
  const wall = o["wall"];
  if (typeof wall !== "string" || !/^[01]{54}$/.test(wall))
    throw new ShapeError(`${at}.wall: not 54 characters of 0 and 1`);
  const traces = arr(o["traces"], `${at}.traces`);
  if (traces.length > 2) throw new ShapeError(`${at}.traces: more than two`);
  const ls = arr(o["lights"], `${at}.lights`).map((l, i) => aLight(l, `${at}.lights[${i}]`));
  // the lights that started this night, in id order (docs/tech.md §3.7): five on the first, fewer once some are lost
  if (ls.length === 0 || ls.some((l, i) => i > 0 && l.id <= (ls[i - 1]?.id ?? -1)))
    throw new ShapeError(`${at}.lights: not one to five lights, in id order`);
  return {
    n: int(o["n"], `${at}.n`, 1, 5),
    wall,
    gates: arr(o["gates"], `${at}.gates`).map((g, i) => gate(g, `${at}.gates[${i}]`)),
    traces: traces.map((s, i) => segment(s, `${at}.traces[${i}]`)),
    lights: ls,
    events: arr(o["events"], `${at}.events`).map((e, i) => event(e, `${at}.events[${i}]`)),
  };
}

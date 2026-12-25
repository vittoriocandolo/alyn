// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// A night as the picture shows it at one moment of a turn (docs/tech.md §5): the night before the turn, and those of
// the turn's events the director has let into the picture so far. Built from events alone, as the record will be.
import type { Event, Light, Night, Segment } from "../core/types.ts";

/** The night before, with these of the turn's events added. `after` is the night as the turn leaves it. */
export function viewOf(before: Night, events: readonly Event[], shown: ReadonlySet<number>, after: Night): Night {
  const added = events.filter((_, i) => shown.has(i));
  if (added.length === 0) return before;
  const all = [...before.events, ...added];
  const wall = Array.from(before.wall);
  const lights = new Map<number, Light>(before.lights.map((l) => [l.id, { ...l }]));
  let traces: Segment[] = before.traces.map((t) => ({ cells: t.cells, dir: t.dir }));
  const ended = added.some((e) => e.t === "night-end");
  const ticksAfter = (id: number): number => (after.lights.find((l) => l.id === id) as Light).ticks;
  for (const e of added)
    switch (e.t) {
      case "arrive":
        lights.set(e.light, { id: e.light, fate: "field", at: e.cell, ticks: ticksAfter(e.light) });
        break;
      case "seed":
        wall[e.cell] = "1";
        break;
      case "trace":
        traces.push(e.segment);
        break;
      case "segment":
        for (const c of e.segment.cells) wall[c] = "1";
        traces = traces.slice(1);
        break;
      case "slide": {
        const l = lights.get(e.light) as Light;
        [l.fate, l.at] = e.out ? ["out", null] : ["field", e.to];
        break;
      }
      case "taken": {
        const l = lights.get(e.light) as Light;
        [l.fate, l.at] = ["taken", e.cell];
        break;
      }
      case "night-end":
      case "run-end":
      case "closed":
      case "wait":
        break;
    }
  return {
    n: after.n,
    wall: wall.join(""),
    gates: after.gates,
    traces,
    // ticks are gained as the night ends
    lights: [...lights.values()]
      .sort((a, b) => a.id - b.id)
      .map((l) => ({ ...l, ticks: ended ? ticksAfter(l.id) : l.ticks })),
    events: all,
  };
}

/** The empty field a night is set up on: its gates, and nothing else yet. */
export const emptyOf = (night: Night): Night => ({
  n: night.n,
  wall: "0".repeat(night.wall.length),
  gates: night.gates,
  traces: [],
  lights: [],
  events: [],
});

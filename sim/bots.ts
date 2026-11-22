// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// The sim's five players, playing through the game's own rules.
import { boardOf, legal, slide } from "../src/core/field.ts";
import type { Board } from "../src/core/field.ts";
import type { Stream } from "../src/core/rng.ts";
import { wallMove } from "../src/core/step.ts";
import type { Action, Flick, Night } from "../src/core/types.ts";

export type Bot = (night: Night, random: Stream) => Action;

const WAIT: Action = { t: "wait" };
const act = (f: Flick | undefined): Action => (f ? { t: "flick", light: f.light, dir: f.dir } : WAIT);

const clone = (board: Board): Board => ({
  n: board.n,
  wall: board.wall.slice(),
  gates: board.gates,
  traces: board.traces.map((t) => ({ cells: t.cells, dir: t.dir })),
  lights: board.lights.map((l) => ({ ...l })),
});

function apply(board: Board, f: Flick | null): void {
  if (f === null) return;
  const l = board.lights.find((x) => x.id === f.light);
  if (!l) return;
  if (f.out) [l.fate, l.at] = ["out", null];
  else l.at = f.to;
}

/** How many flicks this light needs to get out, looking no further than `max`. */
function exitDistance(board: Board, id: number, max: number): number {
  const l = board.lights.find((x) => x.id === id);
  if (!l || l.at === null) return max + 1;
  const home = l.at;
  const seen = new Set([home]);
  let frontier = [home];
  for (let d = 1; d <= max; d++) {
    const next: number[] = [];
    for (const at of frontier) {
      l.at = at;
      for (const dir of [0, 1, 2, 3] as const) {
        const s = slide(board, l, dir);
        if (s.out) {
          l.at = home;
          return d;
        }
        if (!seen.has(s.to)) {
          seen.add(s.to);
          next.push(s.to);
        }
      }
    }
    frontier = next;
  }
  l.at = home;
  return max + 1;
}

function value(board: Board): number {
  let v = 0;
  for (const l of board.lights) {
    if (l.fate === "out") v += 100;
    if (l.fate !== "field" || l.at === null) continue;
    v += 30;
    const at = l.at;
    board.traces.forEach((t, k) => {
      if (t.cells.includes(at)) v -= k === 0 ? 25 : 8;
    });
    v += (5 - exitDistance(board, l.id, 4)) * 6;
  }
  return v;
}

function search(board: Board, depth: number): { v: number; f: Flick | null } {
  if (depth === 0 || !board.lights.some((l) => l.fate === "field")) return { v: value(board), f: null };
  let best: { v: number; f: Flick | null } = { v: -Infinity, f: null };
  for (const f of [null, ...legal(board)]) {
    const c = clone(board);
    apply(c, f);
    wallMove(c, null); // the planner knows only the two traces
    const v = search(c, depth - 1).v - (f ? 0 : 0.5);
    if (v > best.v) best = { v, f };
  }
  return best;
}

const planner =
  (depth: number): Bot =>
  (night) => {
    const f = search(boardOf(night), depth).f;
    return f ? act(f) : WAIT;
  };

export const BOTS: Record<string, Bot> = {
  random: (night, r) => {
    const m = legal(boardOf(night));
    return m.length ? act(m[r.int(m.length)]) : WAIT;
  },
  reacts: (night, r) => {
    const board = boardOf(night);
    const m = legal(board);
    if (!m.length) return WAIT;
    const exit = m.find((f) => f.out);
    if (exit) return act(exit);
    const next = board.traces[0]?.cells ?? [];
    const at = (id: number): number => board.lights.find((l) => l.id === id)?.at ?? -1;
    const under = m.filter((f) => next.includes(at(f.light)) && !next.includes(f.to));
    if (under.length) return act(under[r.int(under.length)]);
    const safe = m.filter((f) => !next.includes(f.to));
    const pool = safe.length ? safe : m;
    return act(pool[r.int(pool.length)]);
  },
  plan1: planner(1),
  plan2: planner(2),
  plan3: planner(3),
};

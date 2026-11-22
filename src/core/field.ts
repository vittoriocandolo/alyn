// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// The field and its rules (docs/tech.md §3.4–3.6): the flick, the wall's traces, cut off. Everything here works on a
// Board, a working copy of a Night that the rules may change in place.
import display from "../../data/display.json" with { type: "json" };
import type { Stream } from "./rng.ts";
import type { Cell, Dir, Flick, Gate, Light, Night, Segment, Stop } from "./types.ts";

export const W = display.field.width;
export const H = display.field.height;

/** up, down, left, right */
export const STEP: readonly [
  readonly [number, number],
  readonly [number, number],
  readonly [number, number],
  readonly [number, number],
] = [
  [0, -1],
  [0, 1],
  [-1, 0],
  [1, 0],
];
export const DIRS: readonly Dir[] = [0, 1, 2, 3];

export const xy = (c: Cell): [number, number] => [c % W, Math.floor(c / W)];
export const cell = (x: number, y: number): Cell => y * W + x;
export const inside = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < W && y < H;
/** Cells apart, counted along the grid. */
export const apart = (a: Cell, b: Cell): number => {
  const [ax, ay] = xy(a),
    [bx, by] = xy(b);
  return Math.abs(ax - bx) + Math.abs(ay - by);
};

/** A Night being changed by the rules. `wall` is one byte a cell. */
export type Board = {
  n: number;
  wall: Uint8Array;
  gates: Gate[];
  traces: Segment[];
  lights: Light[];
};

export function boardOf(night: Night): Board {
  return {
    n: night.n,
    wall: Uint8Array.from(night.wall, (c) => (c === "1" ? 1 : 0)),
    gates: night.gates.map((g) => ({ ...g })),
    traces: night.traces.map((s) => ({ cells: [...s.cells], dir: s.dir })),
    lights: night.lights.map((l) => ({ ...l })),
  };
}

export const wallText = (wall: Uint8Array): string => Array.from(wall, (c) => (c === 1 ? "1" : "0")).join("");

const standing = (board: Board, c: Cell): Light | undefined =>
  board.lights.find((l) => l.fate === "field" && l.at === c);

/** Where a light on the field stands. A light on the field always stands somewhere: if one ever does not, say so. */
export function standsAt(light: Light): Cell {
  if (light.at === null) throw new Error(`Light ${light.id} is on the field and stands nowhere`);
  return light.at;
}

/** Where a flick would take a light, and what would stop it (docs/tech.md §3.4). */
export function slide(board: Board, light: Light, dir: Dir): { to: Cell; out: boolean; stop: Stop; against?: number } {
  const [dx, dy] = STEP[dir];
  let [x, y] = xy(standsAt(light));
  for (;;) {
    const nx = x + dx,
      ny = y + dy;
    if (!inside(nx, ny)) {
      const here = cell(x, y);
      if (board.gates.some((g) => g.side === dir && g.cell === here)) return { to: here, out: true, stop: "gate" };
      return { to: here, out: false, stop: "edge" };
    }
    const next = cell(nx, ny);
    if (board.wall[next] === 1) return { to: cell(x, y), out: false, stop: "wall" };
    const other = standing(board, next);
    if (other !== undefined) return { to: cell(x, y), out: false, stop: "light", against: other.id };
    x = nx;
    y = ny;
  }
}

/** Every flick that would move something (docs/tech.md §3.2): what the ghost is made from. */
export function flicks(night: Night): Flick[] {
  return legal(boardOf(night));
}

export function legal(board: Board): Flick[] {
  const out: Flick[] = [];
  for (const l of board.lights)
    if (l.fate === "field")
      for (const dir of DIRS) {
        const s = slide(board, l, dir);
        if (s.out || s.to !== l.at) out.push({ light: l.id, dir, to: s.to, out: s.out });
      }
  return out;
}

/** No path of open ground joins this cell to an open gate. Other lights do not block the path. */
export function cutOff(board: Board, from: Cell): boolean {
  const open = new Set(board.gates.filter((g) => board.wall[g.cell] !== 1).map((g) => g.cell));
  const seen = new Uint8Array(W * H);
  const stack = [from];
  seen[from] = 1;
  for (let c = stack.pop(); c !== undefined; c = stack.pop()) {
    if (open.has(c)) return false;
    const [x, y] = xy(c);
    for (const [dx, dy] of STEP) {
      const nx = x + dx,
        ny = y + dy;
      if (!inside(nx, ny)) continue;
      const j = cell(nx, ny);
      if (seen[j] === 1 || board.wall[j] === 1) continue;
      seen[j] = 1;
      stack.push(j);
    }
  }
  return true;
}

/** How many lights the run has lost so far: those who did not start this night, and those taken in it. */
export const takenInRun = (board: Board): number =>
  5 - board.lights.length + board.lights.filter((l) => l.fate === "taken").length;

/** The wall's reach this turn: the night's, and one more for every light it holds. */
export const reach = (board: Board, nightReach: number): number => nightReach + takenInRun(board);

/**
 * A new trace (docs/tech.md §3.5), or null when there is nowhere left to put one.
 * `spareLights`: candidates that lie on a light are left out (only the first trace of a night).
 */
export function makeTrace(
  board: Board,
  length: number,
  draws: number,
  wall: Stream,
  spareLights: boolean,
): Segment | null {
  const taken = new Uint8Array(board.wall);
  for (const s of board.traces) for (const c of s.cells) taken[c] = 1;
  const field = board.lights.filter((l) => l.fate === "field" && l.at !== null);
  const candidates: Segment[] = [];
  for (let c = 0; c < W * H; c++) {
    if (taken[c] === 1) continue;
    const [x, y] = xy(c);
    const touches = STEP.some(([dx, dy]) => {
      const nx = x + dx,
        ny = y + dy;
      return inside(nx, ny) && taken[cell(nx, ny)] === 1;
    });
    if (!touches) continue;
    for (const dir of DIRS) {
      const [dx, dy] = STEP[dir] ?? [0, 0];
      const cells: Cell[] = [];
      for (let cx = x, cy = y; cells.length < length && inside(cx, cy) && taken[cell(cx, cy)] !== 1; cx += dx, cy += dy)
        cells.push(cell(cx, cy));
      if (spareLights && cells.some((k) => field.some((l) => l.at === k))) continue;
      candidates.push({ cells, dir });
    }
  }
  if (candidates.length === 0) return null;
  let best: Segment | null = null,
    bestScore = Infinity;
  for (let k = 0; k < draws; k++) {
    const candidate = candidates[wall.int(candidates.length)];
    if (candidate === undefined) continue;
    let near = 99;
    for (const l of field) for (const c of candidate.cells) near = Math.min(near, apart(c, standsAt(l)));
    const score = near - 0.25 * candidate.cells.length;
    if (score < bestScore) {
      bestScore = score;
      best = candidate;
    }
  }
  return best === null ? null : { cells: [...best.cells], dir: best.dir };
}

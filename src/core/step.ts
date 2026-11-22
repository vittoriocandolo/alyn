// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// Every change to a run goes through `step` (docs/tech.md §3.2–3.3), which returns the new run and what happened. An
// action that is not allowed returns the same run and no events.
import nights from "../../data/nights.json" with { type: "json" };
import { H, W, apart, boardOf, cell, cutOff, legal, makeTrace, reach, slide, wallText } from "./field.ts";
import type { Board } from "./field.ts";
import { Stream, streams } from "./rng.ts";
import type { Action, Cell, Event, Gate, Light, Night, Run } from "./types.ts";

type NightRule = (typeof nights)[number];
const rule = (n: number): NightRule => {
  const found = nights[n - 1];
  if (found === undefined) throw new Error(`There is no night ${n}`);
  return found;
};

/** A night's random draws give up after this many tries at one step of setting it up (docs/tech.md §3.7). */
const TRIES = 400;
/** A turn that passes by itself can never repeat more than the field has cells. */
const MOST_PASSES = W * H;

/** How many times setup goes back to step 1 before the night's table is held to be one that cannot be placed. */
const ATTEMPTS = 1000;

/** Sets a night up (docs/tech.md §3.7) with these lights. Draws from both streams. */
export function setUp(
  n: number,
  starters: readonly Light[],
  rng: { board: Stream; wall: Stream },
): { night: Night; events: Event[] } {
  const r = rule(n),
    s = rng.board;
  // each step draws until it is placed or gives up; one that gives up sends setup back to step 1, the seeds, drawing on
  // from the same stream, never from its start: so a seed always sets up the same night
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const seeds = placeSeeds(r, s);
    if (seeds === null) continue;
    const gates = placeGates(r, s, seeds);
    if (gates === null) continue;
    const lights = placeLights(s, starters, seeds, gates);
    if (lights === null) continue;
    return withTraces(n, r, rng.wall, seeds, gates, lights);
  }
  throw new Error(`Night ${n} cannot be set up: after ${ATTEMPTS} tries its table (data/nights.json) leaves no room`);
}

/** 1. The seeds, far enough apart; or null if they would not all fit. */
function placeSeeds(r: NightRule, s: Stream): Cell[] | null {
  const seeds: Cell[] = [];
  for (let k = 0; k < TRIES && seeds.length < r.seeds; k++) {
    let x: number, y: number;
    // centre: the middle column, one of the two middle rows
    if (r.at === "centre") [x, y] = [(W - 1) / 2, H / 2 - 1 + s.int(2)];
    else if (r.at === "inside") [x, y] = [1 + s.int(W - 2), 1 + s.int(H - 2)];
    else {
      const side = s.int(4);
      if (side === 0) [x, y] = [s.int(W), 0];
      else if (side === 1) [x, y] = [s.int(W), H - 1];
      else if (side === 2) [x, y] = [0, s.int(H)];
      else [x, y] = [W - 1, s.int(H)];
    }
    const c = cell(x, y),
      far = r.at === "edge" ? 4 : 3;
    if (seeds.some((seed) => apart(seed, c) < far)) continue;
    seeds.push(c);
  }
  return seeds.length < r.seeds ? null : seeds;
}

/** A gate on the top or the bottom edge, which runs across the field; the others run down it. */
const across = (side: Gate["side"]): boolean => side < 2;

/** 2. The gates: never in a corner row or column, never two on one line, never on or beside a seed. */
function placeGates(r: NightRule, s: Stream, seeds: readonly Cell[]): Gate[] | null {
  const gates: (Gate & { i: number })[] = [];
  for (let k = 0; k < TRIES && gates.length < r.gates; k++) {
    const side = s.int(4) as Gate["side"];
    const i = 1 + s.int(side < 2 ? W - 2 : H - 2);
    const c = side === 0 ? cell(i, 0) : side === 1 ? cell(i, H - 1) : side === 2 ? cell(0, i) : cell(W - 1, i);
    if (gates.some((g) => across(g.side) === across(side) && g.i === i)) continue;
    if (seeds.some((seed) => apart(seed, c) <= 1)) continue;
    gates.push({ side, cell: c, i });
  }
  return gates.length < r.gates ? null : gates.map((g) => ({ side: g.side, cell: g.cell }));
}

/** 3. The lights, in id order: never on a seed, a gate or another light, never touching a seed. */
function placeLights(
  s: Stream,
  starters: readonly Light[],
  seeds: readonly Cell[],
  gates: readonly Gate[],
): { light: Light; at: Cell }[] | null {
  const placed: { light: Light; at: Cell }[] = [];
  const ids = starters.map((l) => l.id).sort((a, b) => a - b);
  for (let k = 0; k < TRIES && placed.length < ids.length; k++) {
    const x = s.int(W),
      y = s.int(H),
      c = cell(x, y);
    if (gates.some((g) => g.cell === c) || placed.some((p) => p.at === c)) continue;
    const touches = (seed: Cell): boolean => Math.abs((seed % W) - x) <= 1 && Math.abs(Math.floor(seed / W) - y) <= 1;
    if (seeds.some(touches)) continue;
    const id = ids[placed.length];
    if (id === undefined) throw new Error("a light was placed beyond those that start the night");
    const ticks = starters.find((l) => l.id === id)?.ticks ?? 0;
    placed.push({ light: { id, fate: "field", at: c, ticks }, at: c });
  }
  return placed.length < ids.length ? null : placed;
}

/** 4. Two traces; the first may not lie on a light. The night, and the events that set it up. */
function withTraces(
  n: number,
  r: NightRule,
  wallRng: Stream,
  seeds: readonly Cell[],
  gates: Gate[],
  placed: readonly { light: Light; at: Cell }[],
): { night: Night; events: Event[] } {
  const wall = new Uint8Array(W * H);
  for (const c of seeds) wall[c] = 1;
  const board: Board = { n, wall, gates, traces: [], lights: placed.map((p) => p.light) };
  const events: Event[] = [
    ...placed.map((p): Event => ({ t: "arrive", light: p.light.id, cell: p.at })),
    ...seeds.map((c): Event => ({ t: "seed", cell: c })),
  ];
  for (const spare of [true, false]) {
    const made = makeTrace(board, r.length, reach(board, r.reach), wallRng, spare);
    if (made === null) continue;
    board.traces.push(made);
    events.push({ t: "trace", segment: made });
  }
  return { night: freeze(board, events), events };
}

const freeze = (board: Board, events: Event[]): Night => ({
  n: board.n,
  wall: wallText(board.wall),
  gates: board.gates,
  traces: board.traces,
  lights: board.lights,
  events,
});

/** The wall's move (docs/tech.md §3.3, step 2): raise the first trace, take who it takes, announce the next. */
export function wallMove(board: Board, wall: Stream | null): Event[] {
  const events: Event[] = [];
  const r = rule(board.n);
  const raised = board.traces.shift();
  if (raised !== undefined) {
    events.push({ t: "segment", segment: raised });
    for (const c of raised.cells) board.wall[c] = 1;
    for (const l of board.lights)
      if (l.fate === "field" && l.at !== null && raised.cells.includes(l.at)) {
        l.fate = "taken";
        events.push({ t: "taken", light: l.id, cell: l.at, how: "walled" });
      }
    for (const g of board.gates) if (raised.cells.includes(g.cell)) events.push({ t: "closed", gate: { ...g } });
  }
  for (const l of board.lights)
    if (l.fate === "field" && l.at !== null && cutOff(board, l.at)) {
      l.fate = "taken";
      events.push({ t: "taken", light: l.id, cell: l.at, how: "cut" });
    }
  if (wall !== null) {
    const made = makeTrace(board, r.length, reach(board, r.reach), wall, false);
    if (made !== null) {
      board.traces.push(made);
      events.push({ t: "trace", segment: made });
    }
  }
  return events;
}

/** Lights that got out gain a tick, and the run moves on (docs/tech.md §3.3, step 3). */
function endNight(board: Board): { events: Event[]; phase: Run["phase"] } {
  const out = board.lights.filter((l) => l.fate === "out");
  for (const l of out) l.ticks++;
  const ids = out.map((l) => l.id);
  const events: Event[] = [{ t: "night-end", out: ids }];
  if (board.n === 5 || ids.length === 0) {
    events.push({ t: "run-end", survivors: ids });
    return { events, phase: "over" };
  }
  return { events, phase: "between" };
}

const onField = (board: Board): boolean => board.lights.some((l) => l.fate === "field");

/** The wall moves; the night ends if nobody is left on the field; a turn in which nothing can move passes by itself. */
function afterMove(board: Board, wall: Stream): { events: Event[]; phase: Run["phase"] } {
  const events = wallMove(board, wall);
  for (let k = 0; ; k++) {
    if (!onField(board)) {
      const end = endNight(board);
      return { events: [...events, ...end.events], phase: end.phase };
    }
    if (legal(board).length > 0 || k >= MOST_PASSES) return { events, phase: "night" };
    events.push({ t: "pass" }, ...wallMove(board, wall));
  }
}

/**
 * Night `n` of the run with this seed, set up with these lights (docs/tech.md §3.7), and its first passes if nothing
 * can move at its start (rule 4, once): the night, its streams as they stand, and the events that made it.
 */
function openNight(
  seed: string,
  n: number,
  starters: readonly Light[],
): { night: Night; rng: Run["rng"]; events: Event[] } {
  const rng = streams(seed, n);
  const boardRng = new Stream(rng.board),
    wall = new Stream(rng.wall);
  const set = setUp(n, starters, { board: boardRng, wall });
  const board = boardOf(set.night);
  const events = [...set.events];
  for (let k = 0; legal(board).length === 0 && onField(board) && k < MOST_PASSES; k++)
    events.push({ t: "pass" }, ...wallMove(board, wall));
  return { night: freeze(board, events), rng: { board: boardRng.state, wall: wall.state }, events };
}

export function newRun(seed: string): { run: Run; events: Event[] } {
  const five: Light[] = [0, 1, 2, 3, 4].map((id) => ({ id, fate: "field", at: null, ticks: 0 }));
  const { night, rng, events } = openNight(seed, 1, five);
  return { run: { version: 1, seed, rng, phase: "night", night, finished: [] }, events };
}

const refused = (run: Run): { run: Run; events: Event[] } => ({ run, events: [] });

export function step(run: Run, action: Action): { run: Run; events: Event[] } {
  switch (action.t) {
    case "flick":
    case "wait":
      return move(run, action);
    case "next": {
      if (run.phase !== "between") return refused(run);
      const starters = run.night.lights.filter((l) => l.fate === "out");
      const { night, rng, events } = openNight(run.seed, run.night.n + 1, starters);
      return {
        run: { ...run, rng, phase: "night", night, finished: [...run.finished, run.night] },
        events,
      };
    }
  }
}

/** One character an action (docs/tech.md §3.8): a flick is "a" plus light × 4 + dir, a wait "w", a next ".". */
export function encode(action: Action): string {
  switch (action.t) {
    case "flick":
      return String.fromCharCode(97 + action.light * 4 + action.dir);
    case "wait":
      return "w";
    case "next":
      return ".";
  }
}

/** The action a letter of a run's moves stands for; null for anything that is not exactly one such letter. */
export function decode(ch: string): Action | null {
  if (ch.length !== 1) return null;
  if (ch === "w") return { t: "wait" };
  if (ch === ".") return { t: "next" };
  const k = ch.charCodeAt(0) - 97;
  if (k < 0 || k >= 20) return null;
  return { t: "flick", light: Math.floor(k / 4), dir: (k % 4) as 0 | 1 | 2 | 3 };
}

/** True if every letter of `moves` stands for an action. */
export const readable = (moves: string): boolean => /^[a-tw.]*$/.test(moves); // encode's letters

/** The lights that are out of this run's night, by id: at the end of a run, those who came through. */
export const survivorsOf = (run: Run): number[] => run.night.lights.filter((l) => l.fate === "out").map((l) => l.id);

/** A whole run again, from its record entry. */
export function replay(seed: string, moves: string): Run {
  let { run } = newRun(seed);
  for (const ch of moves) {
    const action = decode(ch);
    if (action !== null) run = step(run, action).run;
  }
  return run;
}

/**
 * A run's moves, read back from its own events (docs/tech.md §3.8): every slide was a flick, every wait a wait, and
 * every night after the first was reached by a `next`. So a run saved as it stands can always be written into the
 * record.
 */
export function movesOf(run: Run): string {
  let moves = "";
  for (const night of [...run.finished, run.night]) {
    if (night.n > 1) moves += ".";
    for (const e of night.events)
      if (e.t === "slide") moves += encode({ t: "flick", light: e.light, dir: e.dir });
      else if (e.t === "wait") moves += "w";
  }
  return moves;
}

/** A flick (if the light can move that way) or a wait, and then the wall's move (docs/tech.md §3.3). */
function move(run: Run, action: Extract<Action, { t: "flick" | "wait" }>): { run: Run; events: Event[] } {
  if (run.phase !== "night") return refused(run);
  const board = boardOf(run.night);
  const events: Event[] = [];
  if (action.t === "flick") {
    const light = board.lights.find((l) => l.id === action.light && l.fate === "field");
    if (light === undefined || light.at === null) return refused(run);
    const to = slide(board, light, action.dir);
    if (!to.out && to.to === light.at) return refused(run);
    events.push({
      t: "slide",
      light: light.id,
      from: light.at,
      to: to.to,
      dir: action.dir,
      out: to.out,
      stop: to.stop,
      ...(to.against === undefined ? {} : { against: to.against }),
    });
    if (to.out) {
      light.fate = "out";
      light.at = null;
    } else light.at = to.to;
  } else events.push({ t: "wait" });
  const wall = new Stream(run.rng.wall);
  const after = afterMove(board, wall);
  events.push(...after.events);
  return {
    run: {
      ...run,
      rng: { board: run.rng.board, wall: wall.state },
      phase: after.phase,
      night: freeze(board, [...run.night.events, ...events]),
    },
    events,
  };
}

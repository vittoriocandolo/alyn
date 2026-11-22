// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// The shapes of the game's state (docs/tech.md §3.1). Plain data: saved as it is, compared as it is.

export type Cell = number; // 0..53, y × 9 + x
export type Dir = 0 | 1 | 2 | 3; // up, down, left, right
export type Segment = { cells: Cell[]; dir: Dir };
export type Gate = { side: Dir; cell: Cell };

export type Light = {
  id: number; // 0..4
  fate: "field" | "out" | "taken";
  at: Cell | null; // where it stands, or where it was taken; null when out
  ticks: number; // nights survived
};

/** What stopped a slide. */
export type Stop = "edge" | "wall" | "light" | "gate";

export type Event =
  | { t: "arrive"; light: number; cell: Cell }
  | { t: "seed"; cell: Cell }
  | { t: "trace"; segment: Segment }
  | {
      t: "slide";
      light: number;
      from: Cell;
      to: Cell;
      dir: Dir;
      out: boolean;
      /** Not in the fixtures, which were written before it existed. */
      stop?: Stop;
      against?: number;
    }
  | { t: "wait" }
  | { t: "pass" }
  | { t: "segment"; segment: Segment }
  | { t: "taken"; light: number; cell: Cell; how: "walled" | "cut" }
  | { t: "closed"; gate: Gate }
  | { t: "night-end"; out: number[] }
  | { t: "run-end"; survivors: number[] };

export type Night = {
  n: number; // 1..5
  wall: string; // 54 characters, "0" open or "1" wall
  gates: Gate[];
  traces: Segment[]; // 0, 1 or 2; the first is next
  lights: Light[];
  events: Event[];
};

export type Run = {
  version: 1;
  seed: string;
  /** This night's two random streams, as they stand. */
  rng: { board: number; wall: number };
  phase: "night" | "between" | "over";
  night: Night;
  /** Earlier nights of this run. */
  finished: Night[];
};

export type Action = { t: "flick"; light: number; dir: Dir } | { t: "wait" } | { t: "next" }; // leave a finished night

/** A flick that would move something: what the ghost shows. */
export type Flick = { light: number; dir: Dir; to: Cell; out: boolean };

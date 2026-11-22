// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// The director (docs/tech.md §5): turns what `step` returned into cues, things that happen at a time for a length of
// time, which the picture and the sound read together. A pure function: no clock of its own.
import { apart } from "../core/field.ts";
import type { Cell, Dir, Event, Segment, Stop } from "../core/types.ts";

/** Every length here is in seconds. */
export const TIME = {
  cell: 0.06, // a slide, a cell
  slide: 0.14, // and at least this
  stop: 0.08,
  pause: 0.04, // after the stop, before the wall
  flare: 0.12,
  brush: 0.28, // for two cells
  brushCell: 0.07, // and this for each cell beyond
  flash: 0.2,
  show: 0.8,
  drain: 0.9,
  trace: 0.24,
  unlock: 0.12, // after the brush ends
  pass: 1.2,
  hold: 2,
  arrive: 0.3,
  seed: 0.3,
  // from one night to the next: the finished field is closed row by row, a short pause on black, then the new field's
  // lines come on one by one
  sealRow: 0.38,
  sealGap: 0.11,
  dark: 0.3,
  swap: 0.7,
  // the finished field's picture leaves it for the column as the field is closed; at the end of a run, the five frames
  // grow into their row
  shrink: 0.7,
  grow: 1.2,
  // the pass: from the title, along every earlier run, to the field; then a short pause before the night is set up
  travel: 1.8,
  arrival: 0.2,
  // a night's seed is laid this long after the last light arrives
  seedGap: 0.1,
} as const;

/** How long closing a finished field takes: six rows, each starting a little after the one before. */
export const SEALING = 5 * TIME.sealGap + TIME.sealRow;

export type CueKind =
  | {
      kind: "slide";
      e: number;
      light: number;
      from: Cell;
      to: Cell;
      dir: Dir;
      out: boolean;
      cells: number;
    }
  | { kind: "stop"; e: number; light: number; dir: Dir; stop: Stop; against?: number }
  | { kind: "flare"; e: number; segment: Segment }
  | { kind: "brush"; e: number; segment: Segment; seed: boolean }
  | { kind: "walled"; e: number; light: number; cell: Cell }
  | { kind: "cut"; e: number; light: number; cell: Cell }
  | { kind: "trace"; e: number; segment: Segment }
  | { kind: "pass"; e: number }
  | { kind: "arrive"; e: number; light: number; cell: Cell }
  | { kind: "hold"; e: number }
  /** From `at`, these of the step's events are part of the picture. */
  | { kind: "commit"; events: number[] }
  /** Input is refused until this cue ends. */
  | { kind: "lock" };

export type Cue = { at: number; dur: number; lock: boolean } & CueKind;

const brushLength = (cells: number): number => TIME.brush + TIME.brushCell * Math.max(0, cells - 2);

/** The cues for one step's events, starting at `now`. */
export function schedule(events: readonly Event[], now: number): Cue[] {
  const timeline = new Timeline(now);
  events.forEach((e, i) => {
    timeline.add(e, i);
  });
  return timeline.cues();
}

/** The cues of a turn, laid down event by event. */
class Timeline {
  private readonly now: number;
  private readonly list: Cue[] = [];
  /** Where the next thing happens. */
  private t: number;
  /** When the current wall move's brush ends; what happens "after the segment" happens then. */
  private after: number;
  /** Until when the player is kept waiting. */
  private lockUntil: number;
  private brush: { at: number; dur: number; segment: Segment } | null = null;
  /** How many have arrived on the field so far, while a night is set up. */
  private arrived = 0;

  constructor(now: number) {
    this.now = this.t = this.after = this.lockUntil = now;
  }

  /** Every cue, in order, with the lock over the whole of them. */
  cues(): Cue[] {
    const now = this.now;
    this.list.push({ at: now, dur: Math.max(0, this.lockUntil - now), lock: true, kind: "lock" });
    return this.list.sort((a, b) => a.at - b.at);
  }

  add(e: Event, i: number): void {
    switch (e.t) {
      case "arrive":
        return this.arrive(e, i);
      case "seed":
        return this.seed(e, i);
      case "trace":
        return this.trace(e, i);
      case "slide":
        return this.slide(e, i);
      case "wait":
        return this.commit(this.t, i);
      case "pass":
        return this.pass(i);
      case "segment":
        return this.segment(e, i);
      case "taken":
        return this.taken(e, i);
      case "closed":
      case "run-end":
        return this.commit(this.after, i);
      case "night-end":
        return this.nightEnd(i);
    }
  }

  /** Event `i` is in the picture from `at`. */
  private commit(at: number, ...events: number[]): void {
    this.list.push({ at, dur: 0, lock: false, kind: "commit", events });
  }

  private arrive(e: Extract<Event, { t: "arrive" }>, i: number): void {
    const at = this.t + this.arrived++ * TIME.arrive;
    this.list.push({
      at,
      dur: 2 * TIME.arrive,
      lock: true,
      kind: "arrive",
      e: i,
      light: e.light,
      cell: e.cell,
    });
    this.commit(at + 2 * TIME.arrive, i);
    this.lockUntil = Math.max(this.lockUntil, at + 2 * TIME.arrive);
  }

  private seed(e: Extract<Event, { t: "seed" }>, i: number): void {
    const at = Math.max(this.t, this.lockUntil) + (this.arrived > 0 ? TIME.seedGap : 0);
    const segment: Segment = { cells: [e.cell], dir: 3 };
    this.commit(at, i);
    this.list.push({ at, dur: TIME.seed, lock: true, kind: "brush", e: i, segment, seed: true });
    this.t = this.after = this.lockUntil = at + TIME.seed;
    this.arrived = 0;
  }

  /**
   * A trace made when a night is set up flickers in after the one before it; one made by the wall's move appears as its
   * brush ends, while the old second fills in to become the first.
   */
  private trace(e: Extract<Event, { t: "trace" }>, i: number): void {
    const setUp = this.brush === null;
    const at = setUp ? this.t : this.after;
    this.commit(at, i);
    this.list.push({ at, dur: TIME.trace, lock: true, kind: "trace", e: i, segment: e.segment });
    if (setUp) this.t += TIME.trace;
    this.lockUntil = Math.max(this.lockUntil, at + (setUp ? TIME.trace : TIME.unlock));
  }

  private slide(e: Extract<Event, { t: "slide" }>, i: number): void {
    const t = this.t;
    const cells = apart(e.from, e.to) + (e.out ? 1 : 0);
    const dur = Math.max(TIME.slide, TIME.cell * cells);
    this.list.push({
      at: t,
      dur,
      lock: true,
      kind: "slide",
      e: i,
      light: e.light,
      from: e.from,
      to: e.to,
      dir: e.dir,
      out: e.out,
      cells,
    });
    this.list.push({
      at: t + dur,
      dur: TIME.stop,
      lock: true,
      kind: "stop",
      e: i,
      light: e.light,
      dir: e.dir,
      stop: e.stop ?? "edge",
      ...(e.against === undefined ? {} : { against: e.against }),
    });
    this.commit(t + dur + TIME.stop, i);
    this.t += dur + TIME.stop + TIME.pause;
    this.lockUntil = this.after = this.t;
  }

  private pass(i: number): void {
    this.list.push({ at: this.t, dur: TIME.pass, lock: true, kind: "pass", e: i });
    this.commit(this.t, i);
    this.t += TIME.pass;
    this.lockUntil = this.after = this.t;
  }

  /** The wall's move: the lines flare, then the brush lays the segment. */
  private segment(e: Extract<Event, { t: "segment" }>, i: number): void {
    const t = this.t;
    const dur = brushLength(e.segment.cells.length);
    this.list.push({ at: t, dur: TIME.flare, lock: true, kind: "flare", e: i, segment: e.segment });
    this.commit(t, i);
    const brush = { at: t + TIME.flare, dur, segment: e.segment };
    this.brush = brush;
    this.list.push({
      at: brush.at,
      dur,
      lock: true,
      kind: "brush",
      e: i,
      segment: e.segment,
      seed: false,
    });
    this.t = this.after = brush.at + dur;
    this.lockUntil = this.after + TIME.unlock;
  }

  /** Walled in as the brush's front reaches the light; or cut off, draining once the move is over. */
  private taken(e: Extract<Event, { t: "taken" }>, i: number): void {
    const brush = this.brush;
    if (e.how === "walled" && brush !== null) {
      const k = Math.max(0, brush.segment.cells.indexOf(e.cell));
      const at = brush.at + (brush.dur * (k + 0.5)) / brush.segment.cells.length;
      this.list.push({
        at,
        dur: TIME.flash + TIME.show,
        lock: false,
        kind: "walled",
        e: i,
        light: e.light,
        cell: e.cell,
      });
      this.commit(this.after, i);
    } else {
      this.list.push({
        at: this.after,
        dur: TIME.drain,
        lock: false,
        kind: "cut",
        e: i,
        light: e.light,
        cell: e.cell,
      });
      this.commit(this.after + TIME.drain, i);
    }
  }

  private nightEnd(i: number): void {
    this.commit(this.after, i);
    this.list.push({ at: this.after, dur: TIME.hold, lock: true, kind: "hold", e: i });
    this.lockUntil = Math.max(this.lockUntil, this.after + TIME.hold);
  }
}

/** Input is refused while any cue that locks it is running (a press then is dropped, not queued). */
export const locked = (cues: readonly Cue[], now: number): boolean =>
  cues.some((c) => c.kind === "lock" && now < c.at + c.dur);

/** How far through a cue `now` is, 0..1, or null if it is not running. */
export function progress(cue: Cue, now: number): number | null {
  if (now < cue.at) return null;
  if (cue.dur === 0) return 1;
  const p = (now - cue.at) / cue.dur;
  return p > 1 ? null : p;
}

/** The last moment any of these cues is running. */
export const ends = (cues: readonly Cue[]): number => cues.reduce((m, c) => Math.max(m, c.at + c.dur), 0);

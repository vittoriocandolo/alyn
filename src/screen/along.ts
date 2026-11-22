// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// The view along the record: one long row seen through the screen, the title at its left end, every earlier run, and
// this run's screen at the right. The view glides along it on the pass, and follows the player when they look back.
import { record } from "./layout.ts";
import type { Kept } from "./stage.ts";

/** An earlier run, as the record shows it: its finished nights, and whether all five came through. */
export type Earlier = { frames: readonly Kept[]; whole: boolean };

export class Along {
  /**
   * The point of view, in pixels from the record's left end: gliding from `from` to `to` between `at` and `at + dur`
   * (the pass), or following `to` (the player looking back).
   */
  view = { x: 0, from: 0, to: 0, at: 0, dur: 0 };
  /** The earlier runs, oldest first. */
  runs: readonly Earlier[] = [];
  /** The next scene comes on by the pass, over this many seconds, rather than by a change in place. */
  passing = 0;
  private w = 1;
  private h = 1;

  size(w: number, h: number): void {
    this.w = w;
    this.h = h;
  }

  /** The record laid out on this screen. */
  get layout(): ReturnType<typeof record> {
    return record(this.w, this.h, this.runs.length);
  }

  /** Where this run's screen stands along the record. */
  get fieldX(): number {
    return this.layout.field;
  }

  /** The view is short of the field. */
  get short(): boolean {
    return this.view.to < this.fieldX - 0.5;
  }

  /** The earlier runs; a view that was at the field stays at it, wherever the field now stands. */
  setRuns(runs: readonly Earlier[], parked: boolean): void {
    const atField = this.view.to >= this.fieldX - 0.5;
    this.runs = runs;
    if (atField && parked) this.view = { ...this.view, x: this.fieldX, to: this.fieldX, dur: 0 };
  }

  /** The view at `x`, at rest. */
  rest(x: number): void {
    this.view = { x, from: x, to: x, at: 0, dur: 0 };
  }

  /** The pass begins at `time`: from the title to the field over `passing` seconds; at once with reduced motion. */
  begin(time: number, reduced: boolean): void {
    const end = this.fieldX;
    this.view = { x: 0, from: 0, to: end, at: time, dur: this.passing };
    this.passing = 0;
    if (reduced) this.view = { x: end, from: end, to: end, at: time, dur: 0 };
  }

  /** By some pixels, or some runs, towards the field (negative: back), or to the title or the field. */
  look(to: number | { runs: number } | "title" | "field", time: number): void {
    const R = this.layout;
    const end = R.field;
    const target =
      to === "title"
        ? 0
        : to === "field"
          ? end
          : typeof to === "number"
            ? this.view.to + to
            : this.view.to + to.runs * (R.frame.run + R.frame.w);
    this.view = {
      x: this.view.x,
      from: this.view.x,
      to: Math.max(0, Math.min(end, target)),
      at: time,
      dur: 0,
    };
  }

  /** Where the view is now: gliding along the pass, or following the player. */
  glide(time: number, dt: number): void {
    const v = this.view;
    if (v.dur > 0) {
      const p = Math.min(1, Math.max(0, (time - v.at) / v.dur));
      v.x = v.from + (v.to - v.from) * (p < 0.5 ? 4 * p ** 3 : 1 - (-2 * p + 2) ** 3 / 2);
      if (p >= 1) v.dur = 0;
    } else v.x += (v.to - v.x) * (1 - Math.exp(-dt / 0.12));
    if (Math.abs(v.to - v.x) < 0.5 && v.dur === 0) v.x = v.to;
  }
}

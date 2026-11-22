// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// Keeping up (docs/tech.md §9): a frame is about 25 passes over every pixel, which a desktop draws easily and a modest
// phone may not. The page watches how long its frames take, and if they are slow it draws fewer pixels and lets the
// screen scale them up. The look is unchanged; only its sharpness is given up, a step at a time, and remembered.

/** The most pixels the drawing buffer may have, at each step down. The first is docs/tech.md §6.1's 2560 × 1600. */
export const BUDGETS = [2560 * 1600, 1920 * 1200, 1440 * 900, 1024 * 640] as const;

/** A frame slower than this, on the median, is too slow: below about 45 frames a second. */
export const SLOW = 1 / 45;
/** A frame faster than this, on the median, leaves room: above about 55 frames a second. */
export const FAST = 1 / 55;
/** How many frames the median is taken over: about two seconds. */
export const WINDOW = 120;
/** After a step, frames are not counted for this long: the screen draws its pictures again at the new size. */
export const SETTLE = 1.5;
/** A step down is tried again (a step back up) after this many windows of fast frames in a row. */
export const UP_AFTER = 2;
/** A step that proved too slow is not tried again for this long, in seconds: no going up and down for ever. */
export const HOLD = 60;

/**
 * The pace measures how often frames come, which cannot tell a device too slow to draw them from a browser that holds
 * them back (to 30 a second, on battery or in a low-power mode). So it goes both ways: down when frames are slow, back
 * up when they have room again; and what it remembers is forgotten after a week (`store.ts`).
 */
export class Pace {
  /** Steps down from full resolution, 0 to BUDGETS.length - 1. */
  step: number;
  private gaps: number[] = [];
  private last: number | null = null;
  private quietUntil = 0;
  /** Windows of fast frames in a row. */
  private fastWindows = 0;
  /** Until when each step, found too slow, is not tried again. */
  private heldUntil = new Map<number, number>();

  constructor(step = 0) {
    this.step = Math.min(BUDGETS.length - 1, Math.max(0, step));
  }

  /** The pixel budget for the drawing buffer now. */
  get budget(): number {
    return BUDGETS[this.step] ?? BUDGETS[0];
  }

  /**
   * A frame was drawn at `now` (seconds). Returns true when a whole window of frames has been slow and a step down has
   * been taken, or fast for long enough that a step back up is taken: the page then sizes its buffer again. A gap of
   * more than a quarter of a second (a hidden page, a pause) is not a frame's cost and is not counted.
   */
  frame(now: number): boolean {
    const last = this.last;
    this.last = now;
    if (last === null || now < this.quietUntil) return false;
    const gap = now - last;
    if (gap <= 0 || gap > 0.25) return false;
    this.gaps.push(gap);
    if (this.gaps.length < WINDOW) return false;
    const sorted = [...this.gaps].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
    this.gaps = [];
    if (median > SLOW) {
      this.fastWindows = 0;
      if (this.step >= BUDGETS.length - 1) return false;
      this.heldUntil.set(this.step, now + HOLD); // this step was too slow: not tried again for a while
      return this.move(this.step + 1, now);
    }
    if (median < FAST && this.step > 0) {
      this.fastWindows++;
      const up = this.step - 1;
      if (this.fastWindows >= UP_AFTER && now >= (this.heldUntil.get(up) ?? 0)) {
        this.fastWindows = 0;
        return this.move(up, now);
      }
      return false;
    }
    this.fastWindows = 0;
    return false;
  }

  private move(step: number, now: number): boolean {
    this.step = step;
    this.quietUntil = now + SETTLE;
    return true;
  }
  /**
   * Something other than drawing will take time now (a resize, a scene being made): the next frames are not counted.
   */
  quiet(now: number, seconds = SETTLE): void {
    this.quietUntil = Math.max(this.quietUntil, now + seconds);
    this.gaps = [];
  }
}

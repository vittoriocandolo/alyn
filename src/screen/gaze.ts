// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// Where the player is looking: the focus follows the pointer, and a faint lamp moves to the pointer's side of the
// field, so that the paint's ridges catch it. With no pointer they drift on a slow circle.
import { H, W } from "./data.ts";
import type { Layout } from "./layout.ts";

/** Degrees: from the upper left. */
export const LAMP_REST = 225;

/** An angle in degrees, brought into [0, 360). (JavaScript's `%` keeps the sign of what it divides.) */
const wrap = (deg: number): number => ((deg % 360) + 360) % 360;

export class Gaze {
  /** Where the pointer is, in the picture's pixels, or null if it has gone; and when it last moved. */
  private pointer: { x: number; y: number } | null = null;
  private moved = 0;
  private last = 0;
  /** Where the focus and the lamp have got to. */
  focus = { x: 0, y: 0 };
  lamp = LAMP_REST;

  /** The pointer is here; or it has gone. */
  aim(point: { x: number; y: number } | null): void {
    this.pointer = point;
    this.moved = this.last;
  }

  /** At rest in the middle of a picture this size. */
  centre(w: number, h: number): void {
    this.focus = { x: w / 2, y: h / 2 };
  }

  /**
   * The focus goes to the pointer, and the lamp to its side of the field, each taking 0.4 s to catch up. Returns the
   * seconds since the last frame (at most a tenth), for what else moves with the frames. `still`: nothing moves.
   */
  follow(time: number, at: Layout, still: boolean): number {
    const dt = Math.min(0.1, Math.max(0, time - this.last));
    this.last = time;
    if (still) return dt;
    const cx = at.ox + (W * at.cell) / 2,
      cy = at.oy + (H * at.cell) / 2;
    let goal = this.pointer;
    // with no pointer, or a pointer three seconds still, both drift on a 40-second circle
    if (goal === null || time - this.moved > 3) {
      const turn = (time / 40) * 2 * Math.PI;
      goal = {
        x: cx + Math.cos(turn) * 3 * at.cell,
        y: cy + Math.sin(turn) * 2 * at.cell,
      };
    }
    const ease = 1 - Math.exp(-dt / 0.13);
    this.focus.x += (goal.x - this.focus.x) * ease;
    this.focus.y += (goal.y - this.focus.y) * ease;
    if (Math.hypot(this.focus.x - cx, this.focus.y - cy) > at.cell * 0.25) {
      const want = (Math.atan2(this.focus.y - cy, this.focus.x - cx) * 180) / Math.PI;
      // the short way round, whatever the angles are: a turn in [−180, 180), and the lamp kept in [0, 360)
      const turn = wrap(want - this.lamp + 180) - 180;
      this.lamp = wrap(this.lamp + turn * ease);
    }
    return dt;
  }
}

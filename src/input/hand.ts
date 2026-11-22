// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// The player's hand: pointer and keys become a lifted light, an aim and its ghost, a flick, or a wait. No DOM here: the
// app feeds it presses in cells and keys by name, so it can be tested without a browser.
import { H, W, flicks } from "../core/field.ts";
import type { Action, Cell, Dir, Flick, Night } from "../core/types.ts";
import type { Hand } from "../screen/marks.ts";
import { NO_HAND } from "../screen/marks.ts";

/** A hold on the first trace becomes a wait after this long, in seconds. */
export const HOLD = 0.35;

/** A point on the field, in cells: x 0..W and y 0..H inside it. */
export type Point = { x: number; y: number };

type State =
  | { t: "idle" }
  | { t: "lifted"; light: number; from: Point | null; dir: Dir | null; ghost: Flick | null }
  | { t: "holding"; since: number; by: "pointer" | "key" };

const cellOf = (p: Point): Cell | null =>
  p.x >= 0 && p.y >= 0 && p.x < W && p.y < H ? Math.floor(p.y) * W + Math.floor(p.x) : null;

/**
 * The light on the field nearest to `at`, if its cell is within `reach` cells of it (by the larger of the two ways).
 */
function near(night: Night, at: Point, reach: number): Night["lights"][number] | undefined {
  if (reach <= 0) return undefined;
  let best: Night["lights"][number] | undefined,
    least = 0.5 + reach;
  for (const l of night.lights) {
    if (l.fate !== "field" || l.at === null) continue;
    const d = Math.max(Math.abs(at.x - ((l.at % W) + 0.5)), Math.abs(at.y - (Math.floor(l.at / W) + 0.5)));
    if (d <= least) {
      best = l;
      least = d;
    }
  }
  return best;
}

export class Hands {
  private state: State = { t: "idle" };
  private jolt: Hand["jolt"] = null;
  private night: Night | null = null;
  /** Only one pointer at a time is listened to. */
  private pointer: number | null = null;

  /** An action for `step`. */
  private readonly act: (action: Action) => void;
  /** What the screen should draw of the hand. */
  private readonly show: (hand: Hand) => void;

  constructor(act: (action: Action) => void, show: (hand: Hand) => void) {
    this.act = act;
    this.show = show;
  }

  /** The night the hand acts on, or null when there is none to act on (during the wall's move, between nights). */
  set(night: Night | null): void {
    this.night = night;
    if (night === null) this.drop();
  }

  /** Puts down whatever is held, and acts on nothing. */
  drop(): void {
    this.state = { t: "idle" };
    this.pointer = null;
    this.publish(0);
  }

  get holding(): boolean {
    return this.state.t !== "idle";
  }

  // ---------- the pointer ----------

  /**
   * A press at `at`. It lifts the light in that cell, or holds the first trace if it is on it; failing both, the
   * nearest light whose cell is no further than `reach` cells from the press (a fingertip's slack). Never a light
   * across the field's edge.
   */
  press(id: number, at: Point, now: number, reach = 0): boolean {
    const night = this.night;
    if (night === null || this.pointer !== null) return false;
    const c = cellOf(at);
    if (c === null) return false;
    const light =
      night.lights.find((l) => l.fate === "field" && l.at === c) ??
      (night.traces[0]?.cells.includes(c) === true ? undefined : near(night, at, reach));
    if (light) {
      this.pointer = id;
      this.state = { t: "lifted", light: light.id, from: at, dir: null, ghost: null };
      this.publish(now);
      return true;
    }
    if (night.traces[0]?.cells.includes(c) === true) {
      this.pointer = id;
      this.state = { t: "holding", since: now, by: "pointer" };
      this.publish(now);
      return true;
    }
    return false; // a press on anything else does nothing at all
  }

  move(id: number, at: Point, now: number): void {
    if (id !== this.pointer) return;
    const s = this.state;
    if (s.t === "lifted" && s.from !== null) {
      const dx = at.x - s.from.x,
        dy = at.y - s.from.y;
      const dir: Dir | null =
        Math.max(Math.abs(dx), Math.abs(dy)) < 0.25
          ? null
          : Math.abs(dx) > Math.abs(dy)
            ? dx < 0
              ? 2
              : 3
            : dy < 0
              ? 0
              : 1;
      this.aim(s.light, dir, now);
    }
    if (s.t === "holding") {
      const c = cellOf(at);
      if (c === null || this.night?.traces[0]?.cells.includes(c) !== true) this.drop();
    }
  }

  release(id: number, now: number): void {
    if (id !== this.pointer) return;
    this.pointer = null;
    this.letGo(now);
  }

  /** The pointer is lost: it left, the touch was cancelled, the window lost focus. Nothing is flicked. */
  lose(id: number): void {
    if (id === this.pointer) this.drop();
  }

  // ---------- the keys ----------

  key(name: string, now: number): boolean {
    const night = this.night;
    if (night === null) return false;
    const s = this.state;
    const field = night.lights.filter((l) => l.fate === "field");
    if (/^[1-5]$/.test(name)) {
      const light = field.find((l) => l.id === Number(name) - 1);
      if (light) this.lift(light.id, now);
      return light !== undefined;
    }
    if (name === "Tab") {
      if (field.length === 0) return false;
      const k = s.t === "lifted" ? field.findIndex((l) => l.id === s.light) : -1;
      this.lift((field[(k + 1) % field.length] ?? field[0])?.id ?? 0, now);
      return true;
    }
    if (s.t === "lifted") {
      const dir = ({ ArrowUp: 0, ArrowDown: 1, ArrowLeft: 2, ArrowRight: 3 } as const)[name as "ArrowUp"];
      if (dir !== undefined) {
        this.aim(s.light, dir, now);
        return true;
      }
      if (name === "Enter") {
        if (s.dir !== null) this.letGo(now);
        return true;
      }
    }
    if (name === "Escape") {
      this.drop();
      return true;
    }
    if (name === " " && s.t === "idle") {
      this.state = { t: "holding", since: now, by: "key" };
      this.publish(now);
      return true;
    }
    return false;
  }

  keyUp(name: string): void {
    if (name === " " && this.state.t === "holding" && this.state.by === "key") this.drop();
  }

  /** Called every frame: a hold that has lasted long enough becomes a wait. */
  tick(now: number): void {
    const s = this.state;
    if (s.t !== "holding") return;
    if (now - s.since >= HOLD) {
      this.state = { t: "idle" };
      this.pointer = null;
      this.publish(now);
      this.act({ t: "wait" });
    } else this.publish(now);
  }

  // ---------- inside ----------

  private lift(light: number, now: number): void {
    this.state = { t: "lifted", light, from: null, dir: null, ghost: null };
    this.publish(now);
  }

  private aim(light: number, dir: Dir | null, now: number): void {
    const night = this.night;
    if (night === null || this.state.t !== "lifted") return;
    const ghost = dir === null ? null : (flicks(night).find((f) => f.light === light && f.dir === dir) ?? null);
    this.state = { ...this.state, dir, ghost };
    this.publish(now);
  }

  private letGo(now: number): void {
    const s = this.state;
    this.state = { t: "idle" };
    if (s.t === "lifted" && s.dir !== null) {
      if (s.ghost !== null) this.act({ t: "flick", light: s.light, dir: s.dir });
      else this.jolt = { light: s.light, dir: s.dir, at: now }; // no legal move that way
    }
    // a hold released too soon: the brightening reverses and nothing happens
    this.publish(now);
  }

  private publish(now: number): void {
    const s = this.state;
    this.show({
      ...NO_HAND,
      lifted: s.t === "lifted" ? s.light : null,
      ghost: s.t === "lifted" ? s.ghost : null,
      hold: s.t === "holding" ? Math.min(1, (now - s.since) / HOLD) : 0,
      jolt: this.jolt,
    });
  }
}

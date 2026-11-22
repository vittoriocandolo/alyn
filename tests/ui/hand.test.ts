// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// docs/tech.md §11.5: the aim's state machine, by synthetic presses and keys.
import { describe, expect, test } from "vite-plus/test";
import { HOLD, Hands } from "../../src/input/hand.ts";
import type { Action, Night } from "../../src/core/types.ts";
import type { Hand } from "../../src/screen/marks.ts";

// light 0 at (2, 2); a gate on the left at row 2; the first trace at (6, 4)
const night: Night = {
  n: 1,
  wall: "0".repeat(54),
  gates: [{ side: 2, cell: 18 }],
  traces: [{ cells: [42], dir: 3 }],
  lights: [{ id: 0, fate: "field", at: 20, ticks: 0 }],
  events: [],
};

function hands(): { h: Hands; acts: Action[]; shown: Hand[] } {
  const acts: Action[] = [],
    shown: Hand[] = [];
  const h = new Hands(
    (a) => acts.push(a),
    (s) => shown.push(s),
  );
  h.set(night);
  return { h, acts, shown };
}
const centre = { x: 2.5, y: 2.5 };

describe("the pointer", () => {
  test("press, drag a quarter of a cell, release: a flick, with its ghost while aimed", () => {
    const { h, acts, shown } = hands();
    expect(h.press(1, centre, 0)).toBe(true);
    expect(shown.at(-1)?.lifted).toBe(0);
    h.move(1, { x: 2.1, y: 2.5 }, 0.05);
    expect(shown.at(-1)?.ghost).toEqual({ light: 0, dir: 2, to: 18, out: true });
    h.release(1, 0.1);
    expect(acts).toEqual([{ t: "flick", light: 0, dir: 2 }]);
  });

  test("a fingertip just outside a light's cell still lifts it; a mouse does not; a trace is never passed over", () => {
    expect(hands().h.press(1, { x: 3.2, y: 2.5 }, 0)).toBe(false); // a mouse: its own cell only
    const { h, shown } = hands();
    expect(h.press(1, { x: 3.2, y: 1.85 }, 0, 0.3)).toBe(true); // 0.7 right and above: within reach
    expect(shown.at(-1)?.lifted).toBe(0);
    expect(hands().h.press(1, { x: 3.4, y: 2.5 }, 0, 0.3)).toBe(false); // 0.9 away: beyond it
    // the first trace's own cell holds the trace, even with a light in reach
    const near: Night = { ...night, lights: [{ id: 0, fate: "field", at: 41, ticks: 0 }] };
    const t = hands();
    t.h.set(near);
    t.h.press(1, { x: 6.2, y: 4.5 }, 0, 0.3);
    expect(t.shown.at(-1)?.lifted).toBeNull();
    expect(t.shown.at(-1)?.hold).toBeGreaterThanOrEqual(0);
  });

  test("release within a quarter of a cell cancels", () => {
    const { h, acts } = hands();
    h.press(1, centre, 0);
    h.move(1, { x: 2.6, y: 2.55 }, 0.05);
    h.release(1, 0.1);
    expect(acts).toEqual([]);
  });

  test("dragging back under a quarter of a cell takes the aim away", () => {
    const { h, shown } = hands();
    h.press(1, centre, 0);
    h.move(1, { x: 3.2, y: 2.5 }, 0.05);
    expect(shown.at(-1)?.ghost).not.toBeNull();
    h.move(1, { x: 2.6, y: 2.5 }, 0.1);
    expect(shown.at(-1)?.ghost).toBeNull();
  });

  test("a press on anything else does nothing; a second pointer is ignored while a light is lifted", () => {
    const { h, acts } = hands();
    expect(h.press(1, { x: 7.5, y: 0.5 }, 0)).toBe(false);
    h.press(1, centre, 0);
    expect(h.press(2, centre, 0)).toBe(false);
    h.move(2, { x: 0, y: 2.5 }, 0.05);
    h.release(2, 0.1);
    expect(acts).toEqual([]);
  });

  test("losing the pointer puts the light down: nothing is flicked", () => {
    const { h, acts, shown } = hands();
    h.press(1, centre, 0);
    h.move(1, { x: 1.5, y: 2.5 }, 0.05);
    h.lose(1);
    h.release(1, 0.1);
    expect(acts).toEqual([]);
    expect(shown.at(-1)?.lifted).toBeNull();
  });

  test("a hold on the first trace for 350 ms is a wait; released sooner, nothing happens", () => {
    const { h, acts } = hands();
    h.press(1, { x: 6.5, y: 4.5 }, 0);
    h.tick(HOLD / 2);
    h.release(1, HOLD / 2);
    h.tick(HOLD * 2);
    expect(acts).toEqual([]);
    h.press(1, { x: 6.5, y: 4.5 }, 1);
    h.tick(1 + HOLD);
    expect(acts).toEqual([{ t: "wait" }]);
  });

  test("leaving the trace's cells during a hold stops it", () => {
    const { h, acts } = hands();
    h.press(1, { x: 6.5, y: 4.5 }, 0);
    h.move(1, { x: 6.5, y: 3.5 }, 0.1);
    h.tick(1);
    expect(acts).toEqual([]);
  });

  test("a release aimed where the light cannot go jolts it, and no turn passes", () => {
    const blocked: Night = { ...night, wall: "0".repeat(19) + "1" + "0".repeat(34) }; // wall at (1, 2)
    const acts: Action[] = [],
      shown: Hand[] = [];
    const h = new Hands(
      (a) => acts.push(a),
      (s) => shown.push(s),
    );
    h.set(blocked);
    h.press(1, centre, 0);
    h.move(1, { x: 1.9, y: 2.5 }, 0.05);
    h.release(1, 0.1);
    expect(acts).toEqual([]);
    expect(shown.at(-1)?.jolt).toEqual({ light: 0, dir: 2, at: 0.1 });
  });

  test("with no night to act on (the wall is moving), nothing is taken and nothing is queued", () => {
    const { h, acts } = hands();
    h.set(null);
    expect(h.press(1, centre, 0)).toBe(false);
    h.release(1, 0.1);
    h.set(night);
    h.tick(1);
    expect(acts).toEqual([]);
  });
});

describe("the keys", () => {
  test("a number lifts, an arrow aims, Enter flicks", () => {
    const { h, acts } = hands();
    expect(h.key("1", 0)).toBe(true);
    h.key("ArrowLeft", 0);
    h.key("Enter", 0);
    expect(acts).toEqual([{ t: "flick", light: 0, dir: 2 }]);
  });
  test("Esc cancels; Tab lifts the next light", () => {
    const { h, acts, shown } = hands();
    h.key("Tab", 0);
    expect(shown.at(-1)?.lifted).toBe(0);
    h.key("ArrowLeft", 0);
    h.key("Escape", 0);
    h.key("Enter", 0);
    expect(acts).toEqual([]);
  });
  test("holding Space for 350 ms is a wait; let go sooner, nothing", () => {
    const { h, acts } = hands();
    h.key(" ", 0);
    h.keyUp(" ");
    h.tick(1);
    expect(acts).toEqual([]);
    h.key(" ", 2);
    h.tick(2 + HOLD);
    expect(acts).toEqual([{ t: "wait" }]);
  });
});

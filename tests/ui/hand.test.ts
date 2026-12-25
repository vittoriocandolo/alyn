// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// docs/tech.md §11.5: the aim's state machine, by synthetic presses and keys.
import { expect, test } from "vite-plus/test";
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

test("a press off the field does nothing, and neither does one near a light that is taken", () => {
  expect(hands().h.press(1, { x: -0.1, y: 2.5 }, 0)).toBe(false);
  const { h } = hands();
  h.set({ ...night, lights: [{ id: 0, fate: "taken", at: 20, ticks: 0 }] });
  expect(h.press(1, { x: 3.2, y: 2.5 }, 0, 0.3)).toBe(false);
});

test.each([
  ["up", { x: 2.5, y: 2.1 }, 0],
  ["down", { x: 2.5, y: 2.9 }, 1],
  ["left", { x: 2.1, y: 2.5 }, 2],
  ["right", { x: 2.9, y: 2.5 }, 3],
] as const)("dragged %s, the light goes that way", (_, to, dir) => {
  const { h, acts } = hands();
  h.press(1, centre, 0);
  h.move(1, to, 0.05);
  h.release(1, 0.1);
  expect(acts).toEqual([{ t: "flick", light: 0, dir }]);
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
  h.lose(2); // another pointer, never listened to
  expect(shown.at(-1)?.lifted).toBe(0);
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

test("a hold moved about within the trace's cells goes on; leaving them, or the field, stops it", () => {
  const { h, acts } = hands();
  for (const outside of [
    { x: 6.5, y: 3.5 },
    { x: 6.5, y: 6.5 },
  ]) {
    h.press(1, { x: 6.5, y: 4.5 }, 0);
    h.move(1, outside, 0.1);
    h.tick(1);
    expect(acts).toEqual([]);
  }
  h.press(1, { x: 6.5, y: 4.5 }, 0);
  h.move(1, { x: 6.8, y: 4.2 }, 0.1);
  h.tick(1);
  expect(acts).toEqual([{ t: "wait" }]);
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
  expect(h.key("1", 0)).toBe(false);
  h.release(1, 0.1);
  h.set(night);
  h.tick(1);
  expect(acts).toEqual([]);
});

test("a number lifts, an arrow aims, Enter flicks", () => {
  const { h, acts } = hands();
  expect(h.key("1", 0)).toBe(true);
  h.key("ArrowLeft", 0);
  h.key("Enter", 0);
  expect(acts).toEqual([{ t: "flick", light: 0, dir: 2 }]);
});
test("the number of a light that is not on the field, and a key the game does not know, are not taken", () => {
  const { h, shown } = hands();
  expect([h.key("2", 0), h.key("x", 0), h.key("ArrowLeft", 0)]).toEqual([false, false, false]);
  h.set({ ...night, lights: [] });
  expect(h.key("Tab", 0)).toBe(false);
  expect(shown).toEqual([]);
});
test("Tab lifts each light on the field in turn, and the first again after the last", () => {
  const { h, shown } = hands();
  const at = [20, 5, 30];
  const lights = at.map((c, id) => ({ id, fate: id === 1 ? ("taken" as const) : ("field" as const), at: c, ticks: 0 }));
  h.set({ ...night, lights });
  const lifted = Array.from({ length: 3 }, () => {
    expect(h.key("Tab", 0)).toBe(true);
    return shown.at(-1)?.lifted;
  });
  expect(lifted).toEqual([0, 2, 0]);
});
test("Enter with nothing aimed keeps the light in the hand", () => {
  const { h, acts, shown } = hands();
  h.key("1", 0);
  expect(h.key("Enter", 0)).toBe(true);
  expect(acts).toEqual([]);
  expect(shown.at(-1)?.lifted).toBe(0);
});
test("Esc cancels", () => {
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
  h.keyUp("x"); // another key let go is not Space
  h.tick(HOLD / 2);
  h.keyUp(" ");
  h.tick(1);
  expect(acts).toEqual([]);
  h.key(" ", 2);
  h.tick(2 + HOLD);
  expect(acts).toEqual([{ t: "wait" }]);
});

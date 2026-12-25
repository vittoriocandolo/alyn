// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// docs/tech.md §5, §6.2: the marks as they move. The light of one moment is drawn into an array, and read where the
// lights should be, and should not.
import { expect, test } from "vite-plus/test";
import type { Event, Light, Night } from "../../src/core/types.ts";
import { TIME, ends, schedule } from "../../src/director/director.ts";
import type { Cue } from "../../src/director/director.ts";
import { Lines, resting } from "../../src/screen/light.ts";
import { NO_HAND, drawLive } from "../../src/screen/marks.ts";
import type { Hand, Living, Origins } from "../../src/screen/marks.ts";
import { viewOf } from "../../src/screen/view.ts";

/** The field, 9 × 6 cells of 48 pixels, 72 from the picture's edges. */
const CELL = 48,
  M = 72;
const X = (c: number): number => M + ((c % 9) + 0.5) * CELL;
const Y = (c: number): number => M + (Math.floor(c / 9) + 0.5) * CELL;

const light = (id: number, at: number | null, fate: Light["fate"] = "field"): Light => ({ id, fate, at, ticks: 1 });
const night = (o: Partial<Night>): Night => ({
  n: 1,
  wall: "0".repeat(54),
  gates: [],
  traces: [],
  lights: [],
  events: [],
  ...o,
});

type Drawn = { lines: Lines; living: Living[] };
/** The marks at one moment, steady. */
function drawn(
  view: Night,
  cues: readonly Cue[],
  now: number,
  o: { hand?: Partial<Hand>; origins?: Origins } = {},
): Drawn {
  const lines = new Lines(9 * CELL + 2 * M, 6 * CELL + 2 * M, M, M, CELL);
  const living = drawLive(lines, view, 1, cues, now, { ...NO_HAND, ...o.hand }, o.origins, true);
  return { lines, living };
}

/** How much light there is within half a cell of a point. */
function glow({ lines }: Drawn, x: number, y: number, r = CELL / 2): number {
  let sum = 0;
  for (let ci = Math.ceil((x - r - M) / lines.p); ci < (x + r - M) / lines.p; ci++)
    for (let py = Math.ceil(y - r); py < y + r; py++)
      for (let c = 0; c < 3; c++) sum += lines.data[(py * lines.nc + ci - lines.cmin) * 3 + c] as number;
  return sum;
}
const place = (d: Drawn, id: number): Living | undefined => d.living.find((l) => l.light === id);

/** A turn's marks at one moment: what is in the picture then, as the screen works it out. */
function turn(before: Night, events: Event[], after: Night): { cues: Cue[]; at: (time: number) => Drawn } {
  const cues = schedule(events, 0);
  return {
    cues,
    at: (time) => {
      const shown = new Set(cues.flatMap((c) => (c.kind === "commit" && c.at <= time ? c.events : [])));
      return drawn(viewOf(before, events, shown, after), cues, time);
    },
  };
}

test("a light lifted is brighter than one at rest", () => {
  const view = night({ lights: [light(0, 20), light(1, 40)] });
  const rest = drawn(view, [], 0),
    lifted = drawn(view, [], 0, { hand: { lifted: 0 } });
  expect(glow(lifted, X(20), Y(20))).toBeGreaterThan(1.1 * glow(rest, X(20), Y(20)));
  expect(glow(lifted, X(40), Y(40))).toBe(glow(rest, X(40), Y(40)));
});

test("a light refused is pushed the way it could not go, and is back at once", () => {
  const view = night({ lights: [light(0, 20), light(1, 40)] });
  const x = (now: number, id: number): number | undefined =>
    place(drawn(view, [], now, { hand: { jolt: { light: 0, dir: 2, at: 1 } } }), id)?.x;
  expect(x(1.06, 0)).toBeLessThan(X(20) - 1);
  expect(x(1.06, 1)).toBe(X(40));
  expect(x(1.13, 0)).toBe(X(20));
});

test("the ghost stands where the light would stop: in its cell, or a cell beyond the gate it would leave by", () => {
  const view = night({ lights: [light(0, 20)] });
  const none = drawn(view, [], 0);
  const inside = drawn(view, [], 0, { hand: { ghost: { light: 0, dir: 3, to: 26, out: false } } });
  expect(glow(inside, X(26), Y(26))).toBeGreaterThan(glow(none, X(26), Y(26)) + 1);
  const out = drawn(view, [], 0, { hand: { ghost: { light: 0, dir: 2, to: 18, out: true } } });
  expect(glow(out, X(18) - CELL, Y(18))).toBeGreaterThan(glow(none, X(18) - CELL, Y(18)) + 1);
});

test("the hint's light slides out through its gate, faint, then fades", () => {
  const view = night({ gates: [{ side: 0, cell: 2 }], lights: [light(0, 20)] });
  const at = (p: number): Drawn =>
    drawn(view, [], 0, { hand: { hint: { flick: { light: 0, dir: 0, to: 2, out: true }, p } } });
  const beyond = (p: number): number => glow(at(p), X(2), Y(2) - CELL);
  const bare = beyond(0);
  expect(beyond(0.4)).toBeGreaterThan(bare + 1);
  expect(beyond(0.7)).toBeLessThan(beyond(0.4));
  expect(beyond(1)).toBeCloseTo(bare, 0);
  expect(at(0.4).living).toEqual(at(0).living); // it is no light of the night's
});

test.each([
  ["out already", [light(0, null, "out")]],
  ["not on this night", []],
])("nothing is drawn of a ghost or a hint whose light is %s", (_, lights) => {
  const view = night({ lights });
  const flick = { light: 0, dir: 0, to: 2, out: true } as const;
  expect(drawn(view, [], 0, { hand: { ghost: flick, hint: { flick, p: 0.3 } } }).lines.data).toEqual(
    drawn(view, [], 0).lines.data,
  );
});

test("a light slides to its cell, goes a line into what stopped it, and is back; its afterimage then fades", () => {
  const before = night({ lights: [light(0, 18)] });
  const slide: Event = { t: "slide", light: 0, from: 18, to: 22, dir: 3, out: false };
  const { at } = turn(before, [slide], night({ lights: [light(0, 22)], events: [slide] }));
  const end = 4 * TIME.cell;
  const x = [0, end / 2, end, end + TIME.stop / 2, end + TIME.stop + 0.01].map((t) => place(at(t), 0)?.x as number);
  expect(x[0]).toBe(X(18));
  expect(x[1]).toBeGreaterThan(X(18));
  expect(x[1]).toBeLessThan(X(22));
  expect(x[2]).toBe(X(22));
  expect(x[3]).toBeCloseTo(X(22) + CELL / 12, 5); // one display line
  expect(x[4]).toBe(X(22));
  const path = (t: number): number => glow(at(t), X(20), Y(20));
  expect(path(end)).toBeGreaterThan(path(end + TIME.stop + 0.1));
  expect(path(end + TIME.stop + 0.1)).toBeGreaterThan(path(2));
  expect(path(2)).toBe(0);
});

test("a light going out comes to rest beside its gate, as the frame draws it from then on", () => {
  const gates = [{ side: 2 as const, cell: 18 }];
  const slide: Event = { t: "slide", light: 0, from: 20, to: 18, dir: 2, out: true };
  const after = night({ gates, lights: [light(0, null, "out")], events: [slide] });
  const { at } = turn(night({ gates, lights: [light(0, 20)] }), [slide], after);
  const end = 3 * TIME.cell;
  const [rest] = resting(after, M, M, CELL);
  expect(place(at(end / 2), 0)?.x).toBeGreaterThan(rest?.x as number);
  expect(place(at(end), 0)?.x).toBeCloseTo(rest?.x as number, 9);
  expect(place(at(end + 1), 0)).toEqual(rest);
  // the light at its last moment as a slide and its first at rest are one picture, but for what is left of its path
  expect(glow(at(end), X(18) - 1.5 * CELL, Y(18), CELL / 3)).toBeCloseTo(
    glow(at(end + 1), X(18) - 1.5 * CELL, Y(18), CELL / 3),
    3,
  );
});

test("one walled in flares as the brush reaches it, then shows under the paint, and is a light no more", () => {
  const segment = { cells: [20, 21], dir: 3 as const };
  const events: Event[] = [{ t: "wait" }, { t: "segment", segment }, { t: "taken", light: 0, cell: 21, how: "walled" }];
  const { cues, at } = turn(
    night({ lights: [light(0, 21)] }),
    events,
    night({ lights: [light(0, 21, "taken")], events }),
  );
  const reached = cues.find((c) => c.kind === "walled") as Cue;
  const here = (t: number): number => glow(at(t), X(21), Y(21));
  expect(place(at(reached.at - 0.01), 0)).toBeDefined();
  expect(place(at(reached.at + 0.01), 0)).toBeUndefined();
  const flash = here(reached.at + 0.1 * reached.dur);
  expect(flash).toBeGreaterThan(here(0));
  // drawn on its own until the brush has passed; from then on it is part of the ground, which is drawn elsewhere
  const slow = { ...reached, at: 0, dur: 1 };
  const under = drawn(night({ lights: [light(0, 21)] }), [slow], 0.5);
  expect(glow(under, X(21), Y(21))).toBeGreaterThan(0);
  expect(glow(under, X(21), Y(21))).toBeLessThan(flash);
  expect(here(ends(cues) - 0.1)).toBe(0);
});

test("one cut off turns, and drains upwards", () => {
  const events: Event[] = [
    { t: "wait" },
    { t: "segment", segment: { cells: [30], dir: 3 } },
    { t: "taken", light: 0, cell: 20, how: "cut" },
  ];
  const { cues, at } = turn(
    night({ lights: [light(0, 20)] }),
    events,
    night({ lights: [light(0, 20, "taken")], events }),
  );
  const cut = cues.find((c) => c.kind === "cut") as Cue;
  const above = (p: number): number => glow(at(cut.at + p * cut.dur), X(20), Y(20) - 0.8 * CELL, CELL / 4);
  expect(above(0.05)).toBe(0);
  expect(above(0.95)).toBeGreaterThan(0);
  expect(place(at(cut.at + 0.1), 0)).toBeUndefined();
});

test("a night's first two traces flicker in, one after the other, as it is set up", () => {
  const first = { cells: [20], dir: 3 as const },
    second = { cells: [40], dir: 3 as const };
  const events: Event[] = [
    { t: "trace", segment: first },
    { t: "trace", segment: second },
  ];
  const { at } = turn(night({}), events, night({ traces: [first, second], events }));
  const glows = (t: number): number[] => [glow(at(t), X(20), Y(20)), glow(at(t), X(40), Y(40))];
  const [a, b, c] = [0.1, 0.9, 2].map((k) => glows(k * TIME.trace)) as [number[], number[], number[]];
  expect(a[0]).toBeLessThan(b[0] as number);
  expect([a[1], b[1]]).toEqual([0, 0]);
  expect(c[1]).toBeGreaterThan(0);
});

test("while the wall moves its next two traces stay as they were, and then the second fills in to be the first", () => {
  const segment = { cells: [2], dir: 3 as const },
    first = { cells: [20], dir: 3 as const },
    second = { cells: [40], dir: 3 as const };
  const events: Event[] = [{ t: "wait" }, { t: "segment", segment }, { t: "trace", segment: second }];
  const { cues, at } = turn(night({ traces: [segment, first] }), events, night({ traces: [first, second], events }));
  const came = cues.find((c) => c.kind === "trace") as Cue;
  const dotted = (cell: number, t: number): number => glow(at(t), X(cell), Y(cell));
  expect(dotted(20, 0.05)).toBe(dotted(20, came.at - 0.01));
  expect(dotted(20, came.at + 0.9 * TIME.trace)).toBeGreaterThan(dotted(20, came.at - 0.01));
  expect(dotted(40, came.at - 0.01)).toBe(0);
  expect(dotted(40, came.at + 0.9 * TIME.trace)).toBeGreaterThan(0);
});

test("a hold on the first trace brightens it, all the way as it becomes a wait", () => {
  const view = night({ traces: [{ cells: [20], dir: 3 }] });
  const at = (hold: number): number => glow(drawn(view, [], 0, { hand: { hold } }), X(20), Y(20));
  expect(at(0.5)).toBeGreaterThan(at(0));
  expect(at(1)).toBeGreaterThan(at(0.5));
});

test.each([
  ["above the field", { x: X(3), y: Y(3) - CELL }, "x"],
  ["below the field", { x: X(48), y: Y(48) + CELL }, "x"],
  ["left of the field", { x: X(27) - CELL, y: Y(27) }, "y"],
  ["right of the field", { x: X(17) + CELL, y: Y(17) }, "y"],
] as const)("a light that waited %s goes along its edge, then straight in to its place", (_, from, first) => {
  const cue: Cue = { at: 1, dur: 1, lock: true, kind: "arrive", e: 0, light: 0, cell: 31 };
  const origins: Origins = new Map([[0, { ...from, ticks: 2 }]]);
  const at = (now: number): Living | undefined => place(drawn(night({}), [cue], now, { origins }), 0);
  expect(at(0.5)).toEqual({ light: 0, ...from });
  expect(at(2)).toEqual({ light: 0, x: X(31), y: Y(31) });
  const path = Array.from({ length: 21 }, (_, k) => at(1 + k / 20) as Living);
  const second = first === "x" ? "y" : "x";
  const goal = { x: X(31), y: Y(31) };
  // one way at a time: it does not move in until it is level with its place
  for (const p of path) expect(p[second] === from[second] || Math.abs(p[first] - goal[first]) < 1e-9).toBe(true);
  expect(place(drawn(night({}), [cue], 2.1, { origins }), 0)).toBeUndefined(); // the night draws it now
});

test("a light that waited level with its place goes straight in", () => {
  const cue: Cue = { at: 0, dur: 1, lock: true, kind: "arrive", e: 0, light: 0, cell: 31 };
  const from = { x: X(31), y: Y(4) - CELL, ticks: 1 };
  const xs = [0, 0.3, 0.8, 1].map(
    (now) => place(drawn(night({}), [cue], now, { origins: new Map([[0, from]]) }), 0)?.x,
  );
  expect(xs).toEqual([X(31), X(31), X(31), X(31)]);
});

test("at rest the first trace is solid and the second, after it, dotted and faint", () => {
  const first = { cells: [20], dir: 3 as const },
    second = { cells: [40], dir: 3 as const };
  const at = drawn(night({ traces: [first, second] }), [], 0);
  expect(glow(at, X(40), Y(40))).toBeGreaterThan(0);
  expect(glow(at, X(20), Y(20))).toBeGreaterThan(2 * glow(at, X(40), Y(40)));
});

test("a light arriving comes up from black in its cell, and stands there once it has", () => {
  const arrive: Event = { t: "arrive", light: 0, cell: 20 };
  const after = night({ lights: [light(0, 20)], events: [arrive] });
  const { cues, at } = turn(night({}), [arrive], after);
  const cue = cues.find((c) => c.kind === "arrive") as Cue;
  const glowing = (p: number): number => glow(at(cue.at + p * cue.dur), X(20), Y(20));
  expect(glowing(0.1)).toBeLessThan(glowing(0.6));
  const standing = at(cue.at + cue.dur + 0.01);
  expect(standing.living).toHaveLength(1); // drawn once: by the night, no longer by its arrival
  expect(place(standing, 0)).toMatchObject({ x: X(20), y: Y(20) });
});

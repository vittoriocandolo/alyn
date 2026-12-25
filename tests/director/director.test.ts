// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// docs/tech.md §5: the schedule, without a browser.
import { expect, test } from "vite-plus/test";
import { TIME, locked, progress, schedule } from "../../src/director/director.ts";
import type { Cue } from "../../src/director/director.ts";
import type { Event } from "../../src/core/types.ts";

const seg = (cells: number[]): Event => ({ t: "segment", segment: { cells, dir: 3 } });
const unlockOf = (events: Event[]): number => {
  const lock = schedule(events, 0).find((c) => c.kind === "lock");
  return lock ? lock.at + lock.dur : 0;
};

const turn: Event[] = [
  { t: "slide", light: 0, from: 0, to: 3, dir: 3, out: false, stop: "edge" },
  seg([20, 21]),
  { t: "trace", segment: { cells: [30], dir: 1 } },
];

test("from release to the next possible press is 0.7 to 0.9 seconds", () => {
  const u = unlockOf(turn);
  expect(u).toBeGreaterThanOrEqual(0.7);
  expect(u).toBeLessThanOrEqual(0.9);
  // the longest slide across the field still keeps it under a second and a half
  expect(unlockOf([{ ...turn[0], to: 8 } as Event, seg([20, 21, 22, 23]), turn[2] as Event])).toBeLessThan(1.5);
});

test("the slide, the stop and a pause come before the flare, and the brush after it", () => {
  const cues = schedule(turn, 10);
  const at = (k: string): number => cues.find((c) => c.kind === k)?.at ?? -1;
  expect(at("slide")).toBe(10);
  expect(at("stop")).toBeCloseTo(10 + 3 * TIME.cell);
  expect(at("flare")).toBeCloseTo(10 + 3 * TIME.cell + TIME.stop + TIME.pause);
  expect(at("brush")).toBeCloseTo(at("flare") + TIME.flare);
  expect(at("trace")).toBeCloseTo(at("brush") + TIME.brush);
});

test("a press during the lock is refused, and after it is not", () => {
  const cues = schedule(turn, 0);
  expect(locked(cues, 0.5)).toBe(true);
  expect(locked(cues, unlockOf(turn) + 0.001)).toBe(false);
});

test("a wait begins at the flare", () => {
  const cues = schedule([{ t: "wait" }, seg([4, 5])], 0);
  expect(cues.find((c) => c.kind === "flare")?.at).toBe(0);
});

test("the walled-in flash starts as the brush reaches the light, the cut-off drain as it ends; neither locks", () => {
  const cues = schedule(
    [
      { t: "wait" },
      seg([10, 11, 12, 13]),
      { t: "taken", light: 1, cell: 12, how: "walled" },
      { t: "taken", light: 2, cell: 40, how: "cut" },
    ],
    0,
  );
  const brush = cues.find((c) => c.kind === "brush");
  const walled = cues.find((c) => c.kind === "walled");
  const cut = cues.find((c) => c.kind === "cut");
  if (!brush || !walled || !cut) throw new Error("missing cues");
  expect(walled.at).toBeCloseTo(brush.at + brush.dur * (2.5 / 4));
  expect(cut.at).toBeCloseTo(brush.at + brush.dur);
  expect(walled.lock || cut.lock).toBe(false);
  expect(unlockOf([{ t: "wait" }, seg([10, 11, 12, 13])])).toBeCloseTo(brush.at + brush.dur + TIME.unlock);
});

test("the end of a night holds for two seconds", () => {
  const u = unlockOf([
    { t: "slide", light: 0, from: 1, to: 0, dir: 2, out: true, stop: "gate" },
    seg([4, 5]),
    { t: "night-end", out: [0] },
  ]);
  const cues = schedule([{ t: "wait" }, seg([4, 5]), { t: "night-end", out: [] }], 0);
  expect(cues.find((c) => c.kind === "hold")?.dur).toBe(TIME.hold);
  expect(u).toBeGreaterThan(TIME.hold);
});

test("a gate closed, and the end of the run, are in the picture once the brush has passed", () => {
  const events: Event[] = [
    { t: "wait" },
    seg([4, 5]),
    { t: "closed", gate: { side: 0, cell: 4 } },
    { t: "run-end", survivors: [] },
  ];
  const cues = schedule(events, 0);
  const shownAt = (i: number): number => cues.find((c) => c.kind === "commit" && c.events.includes(i))?.at ?? -1;
  expect([shownAt(2), shownAt(3)]).toEqual([TIME.flare + TIME.brush, TIME.flare + TIME.brush]);
});

test("how far through a cue a moment is: null before and after it, and all of one that takes no time", () => {
  const cue: Cue = { at: 2, dur: 4, lock: false, kind: "commit", events: [] };
  expect([1, 2, 3, 6, 7].map((t) => progress(cue, t))).toEqual([null, 0, 0.25, 1, null]);
  expect(progress({ ...cue, dur: 0 }, 2)).toBe(1);
});

test("a seed laid with no light arriving is laid at once, and after arrivals once a short gap has passed", () => {
  const seedAt = (events: Event[]): number => schedule(events, 0).find((c) => c.kind === "brush")?.at ?? -1;
  expect(seedAt([{ t: "seed", cell: 4 }])).toBe(0);
  const arrive: Event = { t: "arrive", light: 0, cell: 1 };
  expect(seedAt([arrive, { t: "seed", cell: 4 }])).toBeCloseTo(2 * TIME.arrive + TIME.seedGap);
});

// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// docs/tech.md §6.3: the paint worker keeps a night's paint for the strokes still to come. A title painted after the
// field (a screen made anew parks its title once the field is back) leaves the field's paint kept, and a stroke asked
// for on paint that was never kept is an error, not silence.
import { afterAll, beforeAll, expect, test, vi } from "vite-plus/test";
import night3 from "../../reference/fixtures/night-3-in-progress.json" with { type: "json" };
import { asNight } from "../../src/core/shape.ts";
import { NET, SMALL_NET } from "../../src/screen/light.ts";
import type { Event } from "../../src/core/types.ts";
import { SEALED } from "../../src/screen/paint.ts";
import type { Box } from "../../src/screen/paint.ts";
import type { PaintDone, PaintJob } from "../../src/screen/paint.worker.ts";

const answers: PaintDone[] = [];
let handle: (job: PaintJob) => void = () => {};

beforeAll(async () => {
  // the worker's globals, as a worker has them: it listens for jobs and posts its answers
  vi.stubGlobal("addEventListener", (_: string, listener: (event: { data: PaintJob }) => void) => {
    handle = (job) => {
      listener({ data: job });
    };
  });
  vi.stubGlobal("postMessage", (done: PaintDone) => answers.push(done));
  await import("../../src/screen/paint.worker.ts");
});
afterAll(() => {
  vi.unstubAllGlobals();
});

const place = { w: 240, h: 150, ox: 39, oy: 39, cell: 12 };
const night = asNight(night3);
const segment = night.events.find((e) => e.t === "segment");

test("a title painted after the field leaves the field's paint kept for its strokes", () => {
  if (segment === undefined) throw new Error("the fixture has no segment");
  handle({ id: 1, kind: "night", night, seed: 3, layer: 0, ...place });
  handle({ id: 2, kind: "title", ...place });
  handle({ id: 3, kind: "lay", events: [segment], layer: 0 });
  expect(answers.filter((a) => a.id === 3).map((a) => a.kind)).toEqual(["lay"]);
});

test("strokes asked for on paint never kept are an error", () => {
  if (segment === undefined) throw new Error("the fixture has no segment");
  expect(() => {
    handle({ id: 4, kind: "lay", events: [segment], layer: 1 });
  }).toThrow("no night's paint is kept as layer 1");
  expect(() => {
    handle({ id: 5, kind: "seal", layer: 1 });
  }).toThrow("no night's paint is kept as layer 1");
  expect(() => {
    handle({ id: 6, kind: "lay", events: [], layer: 0 });
  }).toThrow("nothing in them to lay");
});

test("the box a turn's strokes change is one cell round them all; what lays no paint does not widen it", () => {
  if (segment === undefined) throw new Error("the fixture has no segment");
  handle({ id: 7, kind: "night", night, seed: 3, layer: 0, ...place });
  const box = (id: number, events: Event[]): Box | undefined => {
    handle({ id, kind: "lay", events, layer: 0 });
    return answers.flatMap((a) => (a.id === id && a.kind === "lay" ? [a.box] : []))[0];
  };
  const { ox, oy, cell } = place;
  expect(box(8, [{ t: "seed", cell: 20 }])).toEqual([ox + cell, oy + cell, ox + 4 * cell, oy + 4 * cell]);
  const walled: Event = { t: "taken", light: 0, cell: 22, how: "walled" };
  const cut: Event = { t: "taken", light: 1, cell: 53, how: "cut" };
  const both = [ox + cell, oy + cell, ox + 6 * cell, oy + 4 * cell];
  expect(box(9, [{ t: "segment", segment: { cells: [20, 21], dir: 3 } }, walled, cut])).toEqual(both);
});

test("a field is closed whole: a stroke to each of its rows, and nothing beyond it", () => {
  const [ox, oy, cell] = [60, 60, 48];
  handle({ id: 10, kind: "night", night, seed: 3, layer: 0, w: 552, h: 408, ox, oy, cell });
  handle({ id: 11, kind: "seal", layer: 0 });
  const sealed = answers.find((a) => a.id === 11);
  if (sealed?.kind !== "lay") throw new Error("the field was not closed");
  expect(sealed.box).toEqual([ox, oy, ox + 9 * cell, oy + 6 * cell]);
  // a texel's last number is the turn its paint was laid on: here, one for each row
  const turns = Array.from({ length: 54 }, (_, c) => {
    const x = Math.floor(((c % 9) + 0.5) * cell),
      y = Math.floor((Math.floor(c / 9) + 0.5) * cell);
    return sealed.after.top[(y * 9 * cell + x) * 4 + 3];
  });
  expect(turns).toEqual(Array.from({ length: 54 }, (_, c) => SEALED + Math.floor(c / 9)));
});

test("a night painted without being kept leaves the paint kept before it", () => {
  handle({ id: 12, kind: "night", night, seed: 3, layer: 0, ...place });
  handle({ id: 13, kind: "night", night, seed: 4, layer: null, ...place, w: 108, h: 72, ox: 0, oy: 0 });
  handle({ id: 14, kind: "lay", events: [{ t: "seed", cell: 0 }], layer: 0 });
  const laid = answers.find((a) => a.id === 14);
  expect(laid?.kind === "lay" && laid.box[0]).toBe(place.ox); // where the field stands, not the small picture
});

test("the ground of a picture has its marks in it, and the field's has not", () => {
  const ground = (id: number, marks: boolean, net: number): Float32Array => {
    handle({ id, kind: "ground", key: "k", night, seed: 3, flare: false, net, marks, ...place });
    const done = answers.find((a) => a.id === id);
    if (done?.kind !== "ground") throw new Error("no ground");
    return done.light;
  };
  const sum = (light: Float32Array): number => light.reduce((n, v) => n + v, 0);
  const field = ground(15, false, NET);
  expect(sum(ground(16, true, NET))).toBeGreaterThan(sum(field));
  expect(sum(ground(17, false, SMALL_NET))).toBeLessThan(sum(field));
});

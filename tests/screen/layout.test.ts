// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// Where things are on the screen.
import { describe, expect, test } from "vite-plus/test";
import {
  REF,
  atReference,
  buffer,
  columnSlot,
  edgeLine,
  layout,
  record,
  rowSlot,
  survivorPlaces,
  titleLayout,
} from "../../src/screen/layout.ts";

describe("layout", () => {
  test("at 1440 × 900 a cell is 108 and the field 972 × 648", () => {
    const l = layout(1440, 900);
    expect(l.cell).toBe(108);
    expect([9 * l.cell, 6 * l.cell]).toEqual([972, 648]);
  });

  test("at 1024 × 640 a cell is 72 and the field 648 × 432", () => {
    const l = layout(1024, 640);
    expect(l.cell).toBe(72);
    expect([9 * l.cell, 6 * l.cell]).toEqual([648, 432]);
  });

  test("a phone held upright (its picture 2532 × 1170 on its side): a cell of 132, 44 points at 3×", () => {
    const l = layout(2532, 1170);
    expect(l.cell).toBe(132);
    expect(l.cell / 3).toBeGreaterThanOrEqual(44); // the smallest target a finger is given
    expect(l.oy).toBeGreaterThanOrEqual(1.1 * l.cell - 1); // room above and below for the lights that got out
    expect(l.left).toBeGreaterThanOrEqual(0);
  });

  test("a display line is always a whole number of pixels", () => {
    for (const [w, h] of [
      [1024, 640],
      [1280, 720],
      [1366, 768],
      [1920, 1080],
      [2560, 1600],
      [800, 1200],
    ] as const)
      expect(layout(w, h).cell % 12).toBe(0);
  });

  test("the column, the room for lights that are out and the field fit on the screen", () => {
    for (const [w, h] of [
      [1024, 640],
      [1440, 900],
      [1920, 1080],
      [2560, 1080],
    ] as const) {
      const l = layout(w, h);
      expect(l.left).toBeGreaterThanOrEqual(0);
      expect(l.ox - l.left).toBe(Math.round(2.7 * l.cell)); // the column, a gap, room for the lights that are out
      expect(l.ox + (9 + 1.1) * l.cell).toBeLessThanOrEqual(w + 1);
      expect(l.oy).toBeGreaterThanOrEqual(1.1 * l.cell - 1);
      expect(l.oy + (6 + 1.1) * l.cell).toBeLessThanOrEqual(h + 1);
    }
  });

  test("the title's field is in the middle", () => {
    const l = titleLayout(1440, 900);
    expect([l.ox, l.oy]).toEqual([234, 126]);
  });

  test("the reference scale is where a cell is 108, whatever the screen", () => {
    expect(REF).toBe(108);
    expect(atReference(layout(1440, 900))).toEqual(layout(1440, 900));
    const small = atReference(layout(1024, 640));
    expect([small.cell, small.w, small.h]).toEqual([108, 1536, 960]);
  });

  test("the drawing buffer never holds more than 2560 × 1600 pixels", () => {
    expect(buffer(1440, 900, 1)).toEqual({ w: 1440, h: 900 });
    const big = buffer(1440, 900, 2);
    expect(big.w * big.h).toBeLessThanOrEqual(2560 * 1600 + 2560);
    expect(Math.abs(big.w / big.h - 1.6)).toBeLessThan(0.01);
  });
});

test("this run's frames stand where the reference draws them, at 1440 × 900", () => {
  // tools/reference/render.ts: a column frame is 119 × 79, 38 apart, centred on the field; the row's are 240 × 160
  expect(columnSlot(1440, 900, 0)).toEqual([29, 177, 148, 256]);
  expect(columnSlot(1440, 900, 4)[1]).toBe(177 + 4 * (79 + 38));
  expect(rowSlot(1440, 900, 0)).toEqual([62, 250, 302, 410]);
  expect(rowSlot(1440, 900, 4)[2]).toBe(1440 - 62);
  // the survivors rest beneath the row, centred, at two thirds of a field cell
  const two = survivorPlaces(1440, 900, 2);
  expect(two.map((p) => p.y)).toEqual([518, 518]);
  expect((two[0]?.x ?? 0) + (two[1]?.x ?? 0)).toBe(1440);
  expect(edgeLine(1440, 900)).toBe(1);
  expect(edgeLine(2880, 1800)).toBe(2);
});

test("the row and the column fit on any screen", () => {
  for (const [w, h] of [
    [1024, 640],
    [1280, 1024],
    [2560, 1080],
    [800, 1200],
  ] as const) {
    expect(rowSlot(w, h, 0)[0]).toBeGreaterThanOrEqual(0);
    expect(rowSlot(w, h, 4)[2]).toBeLessThanOrEqual(w);
    expect(columnSlot(w, h, 0)[0]).toBeGreaterThanOrEqual(0);
    expect(columnSlot(w, h, 4)[3]).toBeLessThanOrEqual(h);
  }
});

test("the record: the title, then every earlier run, then this run's screen", () => {
  // with no earlier run, this run's screen stands right after the title's
  expect(record(1440, 900, 0).field).toBe(1440);
  const r = record(1440, 900, 3);
  // frames at 60% of the end of a run's (240 × 160), level with that row, a frame's width apart
  expect([r.frame.w, r.frame.h]).toEqual([144, 96]);
  expect(r.y + r.frame.h / 2).toBe((rowSlot(1440, 900, 0)[1] + rowSlot(1440, 900, 0)[3]) / 2);
  expect((r.runs[1] ?? 0) - (r.runs[0] ?? 0)).toBe(r.frame.run + r.frame.w);
  // the newest run stands a frame's width left of this run's column
  const newest = (r.runs[2] ?? 0) + r.frame.run;
  expect(r.field + layout(1440, 900).left - newest).toBe(r.frame.w);
});

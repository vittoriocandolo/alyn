// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// docs/tech.md §3.1: a night read from outside is checked against its type, not cast to it.
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, test } from "vite-plus/test";
import { ShapeError, asNight } from "../../src/core/shape.ts";

const fixtures = readdirSync("reference/fixtures").filter((f) => /^night-.*\.json$/.test(f));
const read = (name: string): unknown => JSON.parse(readFileSync(`reference/fixtures/${name}`, "utf8"));

describe("a night's shape", () => {
  test.each(fixtures)("the fixture %s is a night, and parsing keeps it whole", (name) => {
    const raw = read(name);
    expect(asNight(raw)).toEqual(raw);
  });

  test("a damaged night says where it is wrong", () => {
    const night = read("night-1.json") as { lights: { fate: string }[]; wall: string };
    const bad = structuredClone(night);
    const first = bad.lights[0];
    if (first) first.fate = "gone";
    expect(() => asNight(bad)).toThrow(new ShapeError("night.lights[0].fate: not one of field, out, taken"));
    expect(() => asNight({ ...night, wall: "01" })).toThrow(ShapeError);
    expect(() => asNight({ ...night, lights: [] })).toThrow(/one to five lights/);
    expect(() => asNight({ ...night, lights: [...night.lights].reverse() })).toThrow(/in id order/);
    expect(() => asNight(null)).toThrow(/not an object/);
    const out = structuredClone(night);
    const second = out.lights[1];
    if (second) Object.assign(second, { fate: "out", at: 3 });
    expect(() => asNight(out)).toThrow(/out, yet somewhere/);
  });
});

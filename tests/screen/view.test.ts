// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// docs/tech.md §5: the night the picture shows at any moment is built from events alone. Shown all of a turn's events,
// it is the night the rules arrive at; shown none, the night before; and a whole night built up from an empty field is
// that night (which is how an old night is watched again).
import { describe, expect, test } from "vite-plus/test";
import { BOTS } from "../../sim/bots.ts";
import { Stream } from "../../src/core/rng.ts";
import { newRun, step } from "../../src/core/step.ts";
import type { Night } from "../../src/core/types.ts";
import { emptyOf, viewOf } from "../../src/screen/view.ts";

const all = (n: number): Set<number> => new Set(Array.from({ length: n }, (_, i) => i));

describe("the night the picture shows", () => {
  test("every turn of 40 runs: all its events give the night after; none, the night before", () => {
    const plan = BOTS["plan1"];
    if (plan === undefined) throw new Error("sim/bots.ts has no plan1");
    let turns = 0;
    const finished: Night[] = [];
    for (let i = 0; i < 40; i++) {
      let { run } = newRun(`view-${i}`);
      const r = new Stream(i);
      for (let guard = 0; guard < 400 && run.phase !== "over"; guard++) {
        const before = run.night;
        const next = step(run, run.phase === "between" ? { t: "next" } : plan(run.night, r));
        if (run.phase === "night") {
          const after = next.run.night;
          expect(viewOf(before, next.events, all(next.events.length), after)).toEqual(after);
          expect(viewOf(before, next.events, new Set(), after)).toBe(before);
          turns++;
        } else finished.push(before);
        run = next.run;
      }
      finished.push(run.night);
    }
    expect(turns).toBeGreaterThan(1000);
    for (const night of finished)
      expect(viewOf(emptyOf(night), night.events, all(night.events.length), night)).toEqual(night);
  });
});

describe("reduced motion", () => {
  test("a light arriving does not flicker when the screen is steady", async () => {
    const { Lines } = await import("../../src/screen/light.ts");
    const { drawLive } = await import("../../src/screen/marks.ts");
    const { NO_HAND } = await import("../../src/screen/marks.ts");
    const { schedule } = await import("../../src/director/director.ts");
    const { run, events } = newRun("steady");
    const cues = schedule(events, 0);
    const empty = emptyOf(run.night);
    const drawn = (t: number, steady: boolean): Float32Array => {
      const lines = new Lines(960, 640, 60, 60, 96);
      drawLive(lines, empty, 1, cues, t, NO_HAND, new Map(), steady);
      return lines.data;
    };
    // frame by frame while the lights fade in: steady, the light only grows; flickering, it does not
    const total = (steady: boolean): number[] =>
      Array.from({ length: 12 }, (_, k) => drawn(0.02 + k / 30, steady).reduce((n, v) => n + v, 0));
    const grows = (xs: number[]): boolean => xs.every((x, k) => k === 0 || x >= (xs[k - 1] ?? 0) - 1e-6);
    expect(grows(total(true))).toBe(true);
    expect(grows(total(false))).toBe(false);
  });
});

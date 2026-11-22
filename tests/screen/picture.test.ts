// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// docs/tech.md §6.5: a finished night's picture is kept under a key, and two different nights never share one. The look
// seed has 9,000 values; nights of different runs that meet there, with as many events, once shared a picture.
import { expect, test } from "vite-plus/test";
import { BOTS } from "../../sim/bots.ts";
import { Stream } from "../../src/core/rng.ts";
import { newRun, step } from "../../src/core/step.ts";
import type { Night } from "../../src/core/types.ts";
import { nightKey } from "../../src/screen/stage.ts";

/** The third night of a run, as it finished. */
function third(seed: string): Night {
  let { run } = newRun(seed);
  const r = new Stream(1),
    plan = BOTS["plan1"];
  if (plan === undefined) throw new Error("sim/bots.ts has no plan1");
  for (let guard = 0; guard < 400 && run.finished.length < 3 && run.phase !== "over"; guard++)
    run = step(run, run.phase === "between" ? { t: "next" } : plan(run.night, r)).run;
  const night = run.finished[2] ?? run.night;
  return night;
}

test("nights of two runs, at the same look seed and with as many events, have different keys", () => {
  const nights = Array.from({ length: 30 }, (_, i) => third(`key-${i}`));
  const keys = new Set(nights.map((night) => nightKey({ night, seed: 1234 })));
  expect(keys.size).toBe(nights.length);
  // and a night is always the same picture, whichever copy of it is asked for
  const [night] = nights;
  if (night === undefined) throw new Error("no night");
  expect(nightKey({ night: structuredClone(night), seed: 1234 })).toBe(nightKey({ night, seed: 1234 }));
  expect(nightKey({ night, seed: 1235 })).not.toBe(nightKey({ night, seed: 1234 }));
});

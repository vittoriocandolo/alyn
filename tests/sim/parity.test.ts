// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// docs/tech.md §11.3: the sim's bots, playing the game as built, bring out as many lights as they were measured to.
import { expect, test } from "vite-plus/test";
import { BOTS } from "../../sim/bots.ts";
import { simulate } from "../../sim/run-sim.ts";

// Whole runs: the mean number of lights each bot brings through, as measured.
const SPEC = { reacts: 0.3, plan1: 1.4, plan2: 2.4 } as const;

test.each(Object.entries(SPEC))(
  "%s ends a run with %d lights, within a quarter of one",
  (name, mean) => {
    const bot = BOTS[name];
    if (!bot) throw new Error(name);
    const t = simulate(bot, 200);
    expect(Math.abs(t.survivors / t.runs - mean)).toBeLessThanOrEqual(0.25);
  },
  60_000,
);

test("a run is about 58 moves, and more lights are cut off than walled in", () => {
  const plan2 = BOTS["plan2"];
  if (!plan2) throw new Error("plan2");
  const t = simulate(plan2, 200);
  expect(Math.abs(t.moves / t.runs - 58)).toBeLessThanOrEqual(4);
  expect(t.cut).toBeGreaterThan(t.walled);
}, 60_000);

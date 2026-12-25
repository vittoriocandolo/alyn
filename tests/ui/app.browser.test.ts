// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// docs/tech.md §4, §10: the app on a real screen, small, in real time: a run left halfway comes back from the title,
// wherever it was left, and is played on.
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { App } from "../../src/app.ts";
import { flicks } from "../../src/core/field.ts";
import { newRun, step } from "../../src/core/step.ts";
import type { Run } from "../../src/core/types.ts";
import { layout, overLayout } from "../../src/screen/layout.ts";
import type { Layout } from "../../src/screen/layout.ts";
import { Screen } from "../../src/screen/screen.ts";
import { Sound } from "../../src/sound/sound.ts";
import { firstTime, flicked, saveRun, savedRun } from "../../src/store.ts";

const W = 320,
  H = 200;

beforeEach(() => {
  localStorage.clear();
});
afterEach(() => {
  localStorage.clear();
});

/** A run played for this many actions, or to its end, always by the first move there is. */
function played(actions: number): Run {
  let { run } = newRun("left");
  for (let k = 0; k < actions && run.phase !== "over"; k++) {
    const flick = flicks(run.night)[0];
    run = step(run, run.phase === "between" ? { t: "next" } : flick ? { t: "flick", ...flick } : { t: "wait" }).run;
  }
  return run;
}

/** A press at the title, with this run saved, and frames until the scene drawn at `place` is on the screen. */
async function resumed(run: Run, place: Layout): Promise<{ app: App; screen: Screen }> {
  saveRun(run);
  flicked();
  expect(firstTime()).toBe(false);
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const gl = canvas.getContext("webgl2", { alpha: false, antialias: false });
  if (gl === null || gl.getExtension("EXT_color_buffer_float") === null)
    throw new Error("this browser cannot draw the screen");
  const screen = new Screen(gl);
  const app = new App(screen, new Sound(true, () => {}));
  app.resize(W, H);
  await app.begin();
  expect(app.press(1, { x: 0, y: 0 })).toBe(true);
  await until(app, screen, () => {
    expect(screen.place).toEqual(place);
  });
  return { app, screen };
}

/** Frames until `seen` holds. */
const until = (app: App, screen: Screen, seen: () => void): Promise<void> =>
  vi.waitFor(
    () => {
      app.tick();
      screen.frame(performance.now() / 1000);
      seen();
    },
    { timeout: 60_000, interval: 30 },
  );

test("a run left in mid-night comes back from the title, and is played on", { timeout: 180_000 }, async () => {
  const run = played(2);
  const { app, screen } = await resumed(run, layout(W, H));
  const flick = flicks(run.night)[0];
  if (!flick) throw new Error("no move to make");
  await until(app, screen, () => {
    app.key(String(flick.light + 1));
    app.key(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"][flick.dir] ?? "");
    app.key("Enter");
    expect(savedRun()).not.toEqual(run);
  });
  screen.release();
});

test("a run left at its end comes back from the title in its frames", { timeout: 180_000 }, async () => {
  const { screen } = await resumed(played(400), overLayout(W, H));
  screen.release();
});

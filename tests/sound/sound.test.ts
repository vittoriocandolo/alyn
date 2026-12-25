// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// Sound is never needed to play. A browser that cannot make it (Web Audio turned off, no output for a context) plays on
// in silence; the first press, and M, do not stop the game.
import { expect, test } from "vite-plus/test";
import { newRun } from "../../src/core/step.ts";
import { schedule } from "../../src/director/director.ts";
import { Sound } from "../../src/sound/sound.ts";

test("a browser that cannot make sound plays on in silence, and is not asked again", () => {
  let tries = 0;
  const sound = new Sound(
    false,
    () => {},
    () => {
      tries++;
      throw new ReferenceError("AudioContext is not defined");
    },
  );
  expect(() => {
    sound.press();
  }).not.toThrow();
  expect(() => {
    sound.press();
    sound.toggle(); // off
    sound.toggle(); // and on again
    const { run, events } = newRun("silent");
    sound.begin(run, true);
    sound.cues(schedule(events, 0), 0);
    sound.frame({ cover: 0.5 });
    sound.hidden(true);
    sound.aside(true);
    sound.close(1);
    sound.open(2);
    sound.over([0], 0);
  }).not.toThrow();
  expect(tries).toBe(1);
});

test("sound switched off the last time stays off until M, and what M does is remembered", () => {
  const remembered: boolean[] = [];
  let tries = 0;
  const sound = new Sound(
    true,
    (off) => remembered.push(off),
    () => {
      tries++;
      throw new Error("no output");
    },
  );
  sound.press();
  expect(tries).toBe(0);
  sound.toggle();
  expect(tries).toBe(1);
  sound.toggle();
  expect(remembered).toEqual([false, true]);
});

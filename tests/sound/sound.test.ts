// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// Sound is never needed to play. A browser that cannot make it (Web Audio turned off, no output for a context) plays on
// in silence; the first press, and M, do not stop the game.
import { expect, test } from "vite-plus/test";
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
    sound.frame({ cover: 0.5 });
    sound.hidden(true);
  }).not.toThrow();
  expect(tries).toBe(1);
});

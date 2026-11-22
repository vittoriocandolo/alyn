// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// docs/tech.md §6.4: while the graphics context is lost, nothing is drawn and nothing the page asks of the screen
// throws: a resize, a rotation, a tap on a frame. When it comes back, a new screen is made from the state of the game.
import { expect, test } from "vite-plus/test";
import night1 from "../../reference/fixtures/night-1.json" with { type: "json" };
import night3 from "../../reference/fixtures/night-3-in-progress.json" with { type: "json" };
import { asNight } from "../../src/core/shape.ts";
import { columnSlot } from "../../src/screen/layout.ts";
import { Screen } from "../../src/screen/screen.ts";

test("with the context lost, a resize, a turn of the screen and a tap on a frame do not throw", async () => {
  const canvas = document.createElement("canvas");
  canvas.width = 480;
  canvas.height = 300;
  const gl = canvas.getContext("webgl2", { alpha: false, antialias: false });
  if (gl === null || gl.getExtension("EXT_color_buffer_float") === null)
    throw new Error("this browser cannot draw the screen");
  const screen = new Screen(gl, { still: true });
  await screen.resize(480, 300);
  await screen.show({
    kind: "night",
    night: asNight(night3),
    seed: 4242,
    frames: [{ night: asNight(night1), seed: 9000 }],
  });
  const lose = gl.getExtension("WEBGL_lose_context");
  if (lose === null) return; // a browser that cannot be made to lose it
  lose.loseContext();
  expect(gl.isContextLost()).toBe(true);
  await expect(screen.resize(600, 400)).resolves.toBeUndefined();
  await expect(screen.resize(400, 600, true)).resolves.toBeUndefined();
  const [x0, y0, x1, y1] = columnSlot(400, 600, 0);
  expect(() => {
    const frame = screen.frameAt((x0 + x1) / 2, (y0 + y1) / 2);
    screen.watch(frame ?? { key: "column/x", kept: { night: asNight(night1), seed: 9000 } }, 1);
  }).not.toThrow();
  screen.release();
}, 60_000);

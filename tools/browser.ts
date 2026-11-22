// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// What the browser tools (e2e.ts, look.ts, crossing.ts, phone.ts) share: how a browser is opened to draw the game, how
// its canvas is kept readable, and where a light is on the page and how a flick is drawn there with the pointer.
import type { BrowserContext, BrowserType, LaunchOptions, Page } from "playwright";
import { STEP, W } from "../src/core/field.ts";
import type { Dir, Night } from "../src/core/types.ts";
import { layout } from "../src/screen/layout.ts";

/** Chromium draws WebGL in software here and in CI, if it is told it may; Firefox and WebKit need nothing. */
export const launchOptions = (engine: BrowserType): LaunchOptions =>
  engine.name() === "chromium"
    ? { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] }
    : {};

/** Every canvas in the context keeps its drawing buffer, so that what was shown can be read back. */
export async function keepCanvas(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    const proto = HTMLCanvasElement.prototype;
    const get = Object.getOwnPropertyDescriptor(proto, "getContext")?.value as (...a: unknown[]) => unknown;
    proto.getContext = function (this: HTMLCanvasElement, kind: string, options?: object) {
      return Reflect.apply(get, this, [kind, { ...options, preserveDrawingBuffer: true }]) as never;
    } as typeof proto.getContext;
  });
}

/** Where a light of this night is drawn on a page `w` × `h`, by the game's own layout; and the cell's size. */
export function lightAt(night: Night, light: number, w: number, h: number): { x: number; y: number; cell: number } {
  const { ox, oy, cell } = layout(w, h);
  const at = night.lights.find((l) => l.id === light)?.at;
  if (at === null || at === undefined) throw new Error(`Light ${light} is not on the field`);
  return { x: ox + ((at % W) + 0.5) * cell, y: oy + (Math.floor(at / W) + 0.5) * cell, cell };
}

/**
 * A flick with the pointer: press on the light at `from`, drag the way it goes in `steps` steps of `by` pixels (with
 * `pause` ms between them), let go.
 */
export async function flick(
  page: Page,
  from: { x: number; y: number },
  dir: Dir,
  by: number,
  steps: number,
  pause = 0,
): Promise<void> {
  const [dx, dy] = STEP[dir];
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let k = 1; k <= steps; k++) {
    await page.mouse.move(from.x + dx * by * k, from.y + dy * by * k);
    if (pause > 0) await new Promise((resolve) => setTimeout(resolve, pause));
  }
  await page.mouse.up();
}

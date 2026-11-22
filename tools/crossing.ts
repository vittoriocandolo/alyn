// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// The end of a night, frame by frame: the last move of a night is played with the pointer, and the page keeps every
// frame it draws for the next seconds, so that the motion can be looked at slowly. The window is small, because the
// browser here draws in software; the clock is the real one, because the worker answers on it.
//   pnpm exec vp build && node tools/crossing.ts <out-dir>
import fs from "node:fs";
import { chromium } from "playwright";
import { decode, movesOf, replay } from "../src/core/step.ts";
import { pictured, playTo } from "./runs.ts";
import { flick, keepCanvas, launchOptions, lightAt } from "./browser.ts";
import { serve } from "./serve.ts";

const dir = process.argv[2] ?? "reference/images/compare/crossing";
fs.mkdirSync(dir, { recursive: true });
const served = await serve();
const address = served.address;

// the night's last move, and the run as it stood before it
const { end } = pictured();
const after = playTo(end.seed, (r) => r.night.n === 2 && r.phase === "between");
const moves = movesOf(after);
const last = decode(moves.at(-1) ?? "");
if (last?.t !== "flick") throw new Error("the night did not end on a flick");
const before = replay(end.seed, moves.slice(0, -1));

const browser = await chromium.launch(launchOptions(chromium));
const [VW, VH] = [720, 450];
const context = await browser.newContext({ viewport: { width: VW, height: VH } });
await context.addInitScript(
  ([text]) => {
    localStorage.setItem("alyn.run.v2", text ?? "");
    localStorage.setItem("alyn.first.v1", "1");
  },
  [JSON.stringify(before)],
);
// the canvas is read after the frame is shown, so its buffer must be kept
await keepCanvas(context);
const page = await context.newPage();
page.on("pageerror", (error) => console.log("page error:", String(error)));
await page.goto(address);
await page.waitForTimeout(3000);
await page.mouse.click(VW / 2, VH / 2);
await page.waitForTimeout(6000);

// a flick with the pointer: press on the light, drag the way it goes, let go (where the game's layout puts it)
await flick(page, lightAt(before.night, last.light, VW, VH), last.dir, 8, 6);
// from the hold's end, every frame the page draws for the next 2.5 seconds
await page.waitForTimeout(1800);
const shots = await page.evaluate(
  () =>
    new Promise<[number, string][]>((resolve) => {
      const canvas = document.querySelector<HTMLCanvasElement>("#screen");
      if (canvas === null) throw new Error("no screen");
      const out: [number, string][] = [];
      const t0 = performance.now();
      const grab = (): void => {
        const t = performance.now() - t0;
        out.push([Math.round(t), canvas.toDataURL("image/png")]);
        if (t < 2500) requestAnimationFrame(grab);
        else resolve(out);
      };
      requestAnimationFrame(grab);
    }),
);
for (const [t, url] of shots)
  fs.writeFileSync(`${dir}/${String(t).padStart(5, "0")}.png`, Buffer.from(url.split(",")[1] ?? "", "base64"));
await browser.close();
served.close();
console.log(`${dir}: ${shots.length} frames over ${shots.at(-1)?.[0]} ms; the last move was light ${last.light}`);

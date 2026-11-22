// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// Captures the live build with the pointer in fixed places, for a before-and-after of a change to the look.
//   pnpm exec vp build && node tools/look.ts <name>
// writes reference/images/compare/<name>-title.png and -night.png (a new run's first night); then, from runs left in
// storage (tools/runs.ts), -column.png (a run resumed in its third night) and -end.png (a finished run). The browser
// here draws in software, so this shows the picture, not the speed.
import fs from "node:fs";
import { chromium } from "playwright";
import { pictured } from "./runs.ts";
import { launchOptions } from "./browser.ts";
import { serve } from "./serve.ts";
import type { Run } from "../src/core/types.ts";

const name = process.argv[2] ?? "look";
const out = "reference/images/compare";
const served = await serve();
const address = served.address;

const browser = await chromium.launch(launchOptions(chromium));
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.on("pageerror", (error) => console.log("page error:", String(error)));
fs.mkdirSync(out, { recursive: true });

await page.goto(address);
await page.waitForTimeout(2500);
await page.mouse.move(420, 330, { steps: 6 });
await page.waitForTimeout(2500);
await page.screenshot({ path: `${out}/${name}-title.png` });
await page.mouse.click(420, 330); // a run starts: its first night is set up
await page.waitForTimeout(8000);
await page.mouse.move(1180, 400, { steps: 6 });
await page.waitForTimeout(2500);
await page.screenshot({ path: `${out}/${name}-night.png` });
// each page draws in software here; the next would wait for this one's frames
await page.close();

// a run left in storage, resumed from the title
const { middle, end } = pictured();
const resumed = async (run: Run, shot: string, wait = 5000): Promise<void> => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addInitScript(
    ([text]) => {
      if (sessionStorage.getItem("seeded") === null) {
        localStorage.setItem("alyn.run.v2", text ?? "");
        localStorage.setItem("alyn.first.v1", "1");
        sessionStorage.setItem("seeded", "1");
      }
    },
    [JSON.stringify(run)],
  );
  const tab = await context.newPage();
  tab.on("pageerror", (error) => console.log("page error:", String(error)));
  await tab.goto(address);
  await tab.waitForTimeout(2500);
  await tab.mouse.click(720, 450);
  await tab.waitForTimeout(wait);
  await tab.mouse.move(1180, 400, { steps: 6 });
  await tab.waitForTimeout(1500);
  await tab.screenshot({ path: `${out}/${name}-${shot}.png` });
  await context.close();
};
await resumed(middle, "column");
await resumed(end, "end", 6000);
await browser.close();
served.close();
console.log(`${out}/${name}-{title,night,column,end}.png`);

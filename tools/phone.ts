// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// Captures the live build as a phone held upright shows it, by touch: the title, then a new run's first night.
//   pnpm exec vp build && node tools/phone.ts [name] [width height ratio]
// writes reference/images/compare/<name>-phone-title.png and -phone-night.png. Software drawing: the picture, not the
// speed.
import fs from "node:fs";
import { chromium } from "playwright";
import { launchOptions } from "./browser.ts";
import { serve } from "./serve.ts";

const [name = "look", w = "390", h = "844", ratio = "3"] = process.argv.slice(2);
const out = "reference/images/compare";
const served = await serve();
const address = served.address;

const browser = await chromium.launch(launchOptions(chromium));
const page = await browser.newPage({
  viewport: { width: Number(w), height: Number(h) },
  deviceScaleFactor: Number(ratio),
  isMobile: true,
  hasTouch: true,
});
page.on("pageerror", (error) => console.log("page error:", String(error)));
fs.mkdirSync(out, { recursive: true });

await page.goto(address);
await page.waitForTimeout(9000);
await page.screenshot({ path: `${out}/${name}-phone-title.png` });
await page.touchscreen.tap(Number(w) / 2, Number(h) / 2); // a run starts: its first night is set up
await page.waitForTimeout(20000);
await page.screenshot({ path: `${out}/${name}-phone-night.png` });
await browser.close();
served.close();

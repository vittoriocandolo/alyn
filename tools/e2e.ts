// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// The browser tests of docs/tech.md §11.5, against the built game: a whole run by keyboard, a whole run by pointer, a
// reload in mid-night that resumes, the pass and the record, a resize in mid-night, and a lost and restored WebGL
// context.
//   vp build && node tools/e2e.ts [chromium|firefox|webkit ...]      (chromium if none is named)
// Not part of `pnpm run verify`: the browsers here draw in software, about a frame a second, so a whole run takes
// minutes. Each test reads the run the game saves after every step (`alyn.run.v2`) to choose a legal move, and plays it
// as a player would: keys, or a press, a drag and a release on the light.
import { chromium, firefox, webkit } from "playwright";
import type { Browser, Page } from "playwright";
import { flicks } from "../src/core/field.ts";
import { movesOf } from "../src/core/step.ts";
import type { Flick, Run } from "../src/core/types.ts";
import { pictured } from "./runs.ts";
import { flick, keepCanvas, launchOptions, lightAt } from "./browser.ts";
import { serve } from "./serve.ts";

const engines = { chromium, firefox, webkit };
const named = process.argv.slice(2);
const wanted = named.filter((a): a is keyof typeof engines => a in engines);
if (wanted.length < named.length)
  throw new Error(`no browser is called ${named.filter((a) => !(a in engines)).join(" or ")}`);

const VIEW = { width: 768, height: 480 }; // small, so that software drawing keeps up
const served = await serve();
const address = served.address;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const saved = async (page: Page): Promise<Run | null> =>
  JSON.parse((await page.evaluate(() => localStorage.getItem("alyn.run.v2"))) ?? "null") as Run | null;
const moves = (run: Run | null): number =>
  run === null ? 0 : [...run.finished, run.night].reduce((n, night) => n + night.events.length, 0);

/** A move worth making: a light that can get out, or one that does not stop on the next trace, or any. */
function choose(run: Run): Flick | null {
  const all = flicks(run.night);
  const next = run.night.traces[0]?.cells ?? [];
  return all.find((f) => f.out) ?? all.find((f) => !next.includes(f.to)) ?? all[0] ?? null;
}

/** One move, by keys or by the pointer; then waits until the game has saved it. */
async function play(page: Page, by: "keys" | "pointer"): Promise<void> {
  const run = await saved(page);
  if (run === null || run.phase !== "night") return;
  const before = moves(run);
  const f = choose(run);
  if (f === null) {
    // nothing can move: hold to wait
    await page.keyboard.down(" ");
    await sleep(900);
    await page.keyboard.up(" ");
  } else if (by === "keys") {
    await page.keyboard.press(String(f.light + 1));
    await sleep(150);
    await page.keyboard.press(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"][f.dir] ?? "ArrowUp");
    await sleep(150);
    await page.keyboard.press("Enter");
  } else {
    const at = lightAt(run.night, f.light, VIEW.width, VIEW.height);
    await flick(page, at, f.dir, at.cell / 6, 4, 40);
  }
  // the move is saved within a moment; if it was refused (a press during the wall's move), the next try comes
  for (let k = 0; k < 24 && moves(await saved(page)) === before; k++) await sleep(250);
}

/** Plays from the title until the run is over, then presses for a new one. */
async function wholeRun(page: Page, by: "keys" | "pointer"): Promise<string> {
  await page.mouse.click(VIEW.width / 2, VIEW.height / 2);
  let night = 0;
  for (let k = 0; k < 400; k++) {
    const run = await saved(page);
    if (run?.phase === "over") break;
    if (run && run.night.n !== night) {
      night = run.night.n;
      console.log(`    night ${night}: ${run.night.lights.filter((l) => l.fate !== "taken").length} left`);
    }
    if (run?.phase === "night") await play(page, by);
    else await sleep(500);
  }
  const run = await saved(page);
  if (run?.phase !== "over") throw new Error(`the run did not end (${run?.phase} on night ${run?.night.n})`);
  const out = run.night.lights.filter((l) => l.fate === "out").length;
  // the end of the run holds until a press; then it joins the record and a new one begins (a press while it is still
  // coming on is ignored, and in software drawing it can take longer than that: so the press is made again every two
  // seconds, for up to forty)
  await sleep(6000);
  for (let k = 0; k < 20 && (await saved(page))?.seed === run.seed; k++) {
    await page.keyboard.press("Enter");
    for (let j = 0; j < 8 && (await saved(page))?.seed === run.seed; j++) await sleep(250);
  }
  const record = JSON.parse((await page.evaluate(() => localStorage.getItem("alyn.record.v2"))) ?? "[]") as unknown[];
  if (record.length !== 1) throw new Error(`the record holds ${record.length} runs, not 1`);
  return `${out} of 5 came through, over ${run.night.n} nights`;
}

/** The canvas is drawn, not black: read through a 2D copy. */
async function lit(page: Page): Promise<number> {
  return page.evaluate(() => {
    const c = document.querySelector("canvas");
    if (c === null) return 0;
    const x = document.createElement("canvas");
    x.width = 96;
    x.height = 60;
    const g = x.getContext("2d");
    if (g === null) return 0;
    g.drawImage(c, 0, 0, 96, 60);
    const d = g.getImageData(0, 0, 96, 60).data;
    let s = 0;
    for (let i = 0; i < d.length; i += 4) s += (d[i] ?? 0) + (d[i + 1] ?? 0) + (d[i + 2] ?? 0);
    return s / (d.length / 4);
  });
}

type Test = (page: Page) => Promise<string>;
const tests: [string, Test][] = [
  ["a whole run by keyboard", (page) => wholeRun(page, "keys")],
  ["a whole run by pointer", (page) => wholeRun(page, "pointer")],
  [
    "a reload in mid-night resumes",
    async (page) => {
      await page.mouse.click(VIEW.width / 2, VIEW.height / 2);
      for (let k = 0; k < 3; k++) await play(page, "keys");
      const before = await saved(page);
      await page.reload();
      await sleep(2500);
      await page.mouse.click(VIEW.width / 2, VIEW.height / 2);
      await sleep(4000);
      const after = await saved(page);
      if (JSON.stringify(after) !== JSON.stringify(before)) throw new Error("the run changed across the reload");
      // the field comes back by the pass, and takes no move until it is on; in software drawing that can take longer
      // than the wait above (Firefox, here), so a move refused is tried again, up to five times
      for (let k = 0; k < 5 && moves(await saved(page)) <= moves(after); k++) {
        await play(page, "keys");
        if (moves(await saved(page)) <= moves(after)) await sleep(3000);
      }
      if (moves(await saved(page)) <= moves(after)) throw new Error("no move could be made after resuming");
      return `resumed on night ${after?.night.n}, and played on`;
    },
  ],
  [
    "the pass and the record",
    async (page) => {
      // one finished run in the record, as the record keeps it, and a run in progress
      const { end, middle } = pictured();
      const entry = { seed: end.seed, moves: movesOf(end) };
      await page.evaluate(
        ([a, b]) => {
          localStorage.setItem("alyn.record.v2", a ?? "[]");
          localStorage.setItem("alyn.run.v2", b ?? "");
          localStorage.setItem("alyn.first.v1", "1");
        },
        [JSON.stringify([entry]), JSON.stringify(middle)],
      );
      await page.reload();
      await sleep(2500);
      await page.mouse.click(VIEW.width / 2, VIEW.height / 2);
      await sleep(5000);
      const atField = await lit(page);
      await page.keyboard.press("Home");
      await sleep(4000);
      const atTitle = await lit(page);
      await page.keyboard.press("End");
      await sleep(4000);
      const before = moves(await saved(page));
      await play(page, "keys");
      if (moves(await saved(page)) <= before) throw new Error("no move could be made after the pass back");
      if (atField < 3 || atTitle < 3) throw new Error(`the screen was black (${atField}, ${atTitle})`);
      return `the record holds 1 earlier run; looked back to the title and returned to play`;
    },
  ],
  [
    "a resize in mid-night",
    async (page) => {
      await page.mouse.click(VIEW.width / 2, VIEW.height / 2);
      await play(page, "keys");
      await page.setViewportSize({ width: 640, height: 400 });
      await sleep(3000);
      await page.setViewportSize(VIEW);
      await sleep(3000);
      const before = moves(await saved(page));
      await play(page, "keys");
      if (moves(await saved(page)) <= before) throw new Error("no move could be made after the resize");
      return "played on after two resizes";
    },
  ],
  [
    "an error stops the game in sight, and a reload goes on",
    async (page) => {
      await page.mouse.click(VIEW.width / 2, VIEW.height / 2);
      await play(page, "keys");
      const before = await saved(page);
      // as an exception no handler caught would: the page says so in its one plain line, where the screen was
      await page.evaluate(() => {
        dispatchEvent(new ErrorEvent("error", { message: "a test" }));
      });
      const line = await page.evaluate(() => document.querySelector(".plain")?.textContent ?? null);
      if (line?.includes("Reload") !== true) throw new Error(`no plain line after an error: ${line}`);
      if ((await page.$("canvas")) !== null) throw new Error("the screen is still there");
      await page.reload();
      await sleep(2500);
      if ((await page.$("canvas")) === null) throw new Error("the screen did not come back");
      if (JSON.stringify(await saved(page)) !== JSON.stringify(before)) throw new Error("the run was not kept");
      return "the plain line, then the run where it was";
    },
  ],
  [
    "a lost and restored WebGL context",
    async (page) => {
      await page.mouse.click(VIEW.width / 2, VIEW.height / 2);
      await play(page, "keys");
      await page.evaluate(async () => {
        const c = document.querySelector("canvas");
        const lose = c?.getContext("webgl2")?.getExtension("WEBGL_lose_context");
        lose?.loseContext();
        await new Promise((r) => setTimeout(r, 1500));
        lose?.restoreContext();
      });
      await sleep(4000);
      const before = moves(await saved(page));
      await play(page, "keys");
      if (moves(await saved(page)) <= before) throw new Error("no move could be made after the context came back");
      if ((await lit(page)) < 3) throw new Error("the screen is black after the context came back");
      return "drawn again, and played on";
    },
  ],
];

// tests by part of their names: ONLY=keyboard,resize node tools/e2e.ts
const only = process.env["ONLY"];
let failed = 0;
for (const name of wanted.length ? wanted : (["chromium"] as const)) {
  const browser: Browser = await engines[name].launch(launchOptions(engines[name]));
  for (const [title, test] of tests) {
    if (only && !only.split(",").some((part) => title.includes(part))) continue;
    const context = await browser.newContext({ viewport: VIEW });
    // the canvas is read after it is shown, so its buffer is kept
    await keepCanvas(context);
    const page = await context.newPage();
    // a reload first waits for the old page's software drawing to end: 15 s on two cores, over 30 s on a slow runner
    page.setDefaultNavigationTimeout(120_000);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.goto(address);
    await sleep(2500);
    const started = Date.now();
    try {
      const said = await test(page);
      if (errors.length) throw new Error(`page errors: ${errors.join(" | ")}`);
      console.log(`✓ ${name} · ${title}: ${said} (${Math.round((Date.now() - started) / 1000)} s)`);
    } catch (error) {
      failed++;
      console.log(`✗ ${name} · ${title}: ${String(error)}`);
    }
    await context.close();
  }
  await browser.close();
}
served.close();
process.exit(failed ? 1 : 0);

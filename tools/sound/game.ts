// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// The study's night, played by the game's own sound engine (offline, in Chromium), written next to the study and
// compared with it second by second, to check that the engine matches the study.
//   node tools/sound/game.ts      needs `vp dev` running on port 5199 (vp dev --port 5199)
import fs from "node:fs";
import { chromium } from "playwright";
import { PRE, curvesOf, timeline, wav } from "./study.ts";

const { all, end, night4 } = timeline();
const { coverAt, arrive4 } = curvesOf(all, end, night4);
const length = night4 + 22;
const night = {
  length,
  groups: all.map((g) => g.cues),
  close: Math.round((end + 2) * 20) / 20,
  open: Math.round(night4 * 20) / 20,
  // those who got out arrive on the new field: as the director cues them
  arrive4: [...arrive4.entries()].map(([light, at]) => ({
    at,
    dur: 0.6,
    lock: true,
    kind: "arrive",
    e: 0,
    light,
    cell: 0,
  })),
  cover: Array.from({ length: Math.ceil(length * 20) + 1 }, (_, i) => coverAt(i / 20)),
  run: {
    version: 1,
    seed: "study",
    rng: { board: 1, wall: 1 },
    phase: "night",
    night: {
      n: 3,
      wall: "0".repeat(54),
      gates: [],
      traces: [],
      events: [],
      lights: [0, 1, 2, 3, 4].map((id) => ({ id, fate: "field", at: null, ticks: 2 })),
    },
    finished: [],
  },
};

const browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] });
const page = await browser.newPage();
page.on("pageerror", (e) => console.log("page error:", String(e)));
await page.addInitScript((n) => {
  (window as unknown as { night: unknown }).night = n;
}, night);
await page.goto("http://localhost:5199/tools/sound/game.html");
await page.waitForFunction(() => (window as unknown as { done?: boolean }).done === true, null, {
  timeout: 600_000,
  polling: 1000,
});
const [left, right] = await page.evaluate(() => {
  const w = window as unknown as { left: number[]; right: number[] };
  return [w.left, w.right];
});
await browser.close();
const L = Float32Array.from(left),
  R = Float32Array.from(right);
// the study was scaled after rendering; the game is heard as it comes: both compared as they are heard
wav("reference/sound/game-1.wav", L, R);
const study = fs.readFileSync("reference/sound/study-1.wav");
const rms = (get: (i: number) => number, from: number, to: number): number => {
  let s = 0;
  for (let i = from; i < to; i++) s += get(i) ** 2;
  return 10 * Math.log10(s / Math.max(1, to - from) + 1e-12);
};
// the study is 24-bit stereo, six bytes a frame: its mid, (L + R) / 2, as the game's side is measured
const fromStudy = (i: number): number =>
  (study.readIntLE(44 + i * 6, 3) + study.readIntLE(44 + i * 6 + 3, 3)) / 2 / 8388607;
const lines: string[] = [];
let worst = 0;
for (let s = PRE; s < length - 6; s += 2) {
  const a = Math.floor(s * 48000),
    b = Math.floor((s + 2) * 48000);
  const g = rms((i) => ((L[i] ?? 0) + (R[i] ?? 0)) / 2, a, b),
    st = rms(fromStudy, a, b);
  worst = Math.max(worst, Math.abs(g - st));
  lines.push(
    `${String(s).padStart(3)}s  game ${g.toFixed(1).padStart(6)}  study ${st.toFixed(1).padStart(6)}  ${(g - st).toFixed(1).padStart(5)}`,
  );
}
console.log(lines.join("\n"));
console.log(
  `reference/sound/game-1.wav · largest difference from the study, two seconds at a time: ${worst.toFixed(1)} dB`,
);

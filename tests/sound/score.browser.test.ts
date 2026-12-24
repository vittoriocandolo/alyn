// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// docs/tech.md §11.5: the score, rendered offline in three browsers. Each part at the level the study gives it
// (measured once through the engine, held within 1.5 dB); a taken voice's silence; a stroke's dropout; and a whole
// fixture night through the engine, under −1 dB.
import { expect, test } from "vite-plus/test";
import night5 from "../../reference/fixtures/night-5.json" with { type: "json" };
import type { Run } from "../../src/core/types.ts";
import { ends, schedule } from "../../src/director/director.ts";
import type { Cue } from "../../src/director/director.ts";
import { S, decibels, gain } from "../../src/sound/data.ts";
import { fall, glint, pressure } from "../../src/sound/events.ts";
import type { Kit } from "../../src/sound/events.ts";
import { noises } from "../../src/sound/noise.ts";
import { Sound } from "../../src/sound/sound.ts";
import { Voice } from "../../src/sound/voice.ts";
import { asNight } from "../../src/core/shape.ts";

const RATE = 48000;

/** Renders `seconds`; returns the peak in dB, when it was last above −60 dB, and the rendering. */
async function render(
  seconds: number,
  make: (ctx: OfflineAudioContext, k: Kit) => void,
): Promise<{ peak: number; until: number; out: AudioBuffer }> {
  const ctx = new OfflineAudioContext(2, Math.ceil(RATE * seconds), RATE);
  make(ctx, { ctx, noises: noises(ctx), dry: ctx.destination, hall: ctx.destination });
  const out = await ctx.startRendering();
  let peak = 0,
    until = 0;
  for (let c = 0; c < 2; c++)
    out.getChannelData(c).forEach((v, i) => {
      const a = Math.abs(v);
      if (a > peak) peak = a;
      if (a > 0.001) until = Math.max(until, i / RATE);
    });
  return { peak: decibels(peak), until, out };
}
/** The loudness of a stretch of a rendering, in dB. */
function loudness(out: AudioBuffer, from: number, to: number): number {
  let s = 0,
    n = 0;
  for (let c = 0; c < 2; c++) {
    const d = out.getChannelData(c);
    for (let i = Math.floor(from * RATE); i < Math.floor(to * RATE); i++) {
      s += (d[i] ?? 0) ** 2;
      n++;
    }
  }
  return 10 * Math.log10(s / n + 1e-12);
}

test("a glint, a stroke's pressure and the fall of a light walled in: their levels and lengths", async () => {
  const g = await render(2, (_, k) => glint(k, 0.1, S.root * 20, 0.5, gain(S.glints.level), 0));
  expect(Math.abs(g.peak - S.glints.level)).toBeLessThanOrEqual(0.5);
  expect(g.until).toBeLessThanOrEqual(0.62);
  const p = await render(4, (_, k) => pressure(k, 0.1, 0.4));
  expect(Math.abs(p.peak - -20.5), `pressure ${p.peak.toFixed(1)} dB`).toBeLessThanOrEqual(1.5);
  expect(p.until).toBeLessThanOrEqual(0.1 + 0.4 * S.tape.pressure.rise + 6 * S.tape.pressure.tail);
  const f = await render(6, (_, k) => fall(k, 0.1));
  expect(Math.abs(f.peak - -13.5), `fall ${f.peak.toFixed(1)} dB`).toBeLessThanOrEqual(1.5);
  expect(f.until).toBeLessThanOrEqual(0.1 + S.events.fall.length + 0.01);
}, 60_000);

// each voice at the top of its swell, through a whole cycle: as the study's voices come out
const VOICES = [-11.2, -9, -9, -8.2, -8.2];
test.each([0, 1, 2, 3, 4])(
  "voice %i: its level",
  async (id) => {
    const { peak } = await render(25, (ctx, k) => new Voice(ctx, k.noises, k.dry, k.hall, id, 0).enter(0, "field"));
    expect(Math.abs(peak - (VOICES[id] ?? 0)), `${peak.toFixed(1)} dB`).toBeLessThanOrEqual(1.5);
  },
  60_000,
);

// A light that is taken is silent from then on, walled in or cut off
test.each(["walled", "cut"] as const)(
  "a light %s goes silent, and stays so",
  async (how) => {
    const { out } = await render(6, (ctx, k) => {
      const v = new Voice(ctx, k.noises, k.dry, k.hall, 2, 0);
      v.enter(0, "field");
      if (how === "walled") v.walled(1.5);
      else v.cut(1.5);
    });
    expect(loudness(out, 0.5, 1.5)).toBeGreaterThan(-30);
    expect(loudness(out, 5.5, 6)).toBeLessThan(-60);
  },
  60_000,
);

/** The engine, offline, its mix taken before its limit; `away`: started while the view is along the record. */
function engine(ctx: OfflineAudioContext, away = false): Sound {
  const sound = new Sound(
    false,
    () => {},
    () => ctx,
    (master) => master.connect(ctx.destination),
    () => ctx.currentTime,
  );
  if (away) sound.aside(true);
  sound.press();
  return sound;
}
const night = asNight(night5);
const run = (standing: boolean): Run => ({
  version: 1,
  seed: "score",
  rng: { board: 1, wall: 1 },
  phase: "night",
  night: {
    ...night,
    lights: [0, 1, 2, 3, 4].map((id) => ({
      id,
      fate: "field",
      at: standing ? id : null,
      ticks: 0,
    })),
  },
  finished: [],
});

test("a stroke goes over the music: it drops out as the brush passes, and comes back", async () => {
  const brush: Cue = {
    at: 8,
    dur: 0.6,
    lock: true,
    kind: "brush",
    e: 0,
    seed: false,
    segment: { cells: [0, 1, 2], dir: 3 },
  };
  const ctx = new OfflineAudioContext(2, RATE * 12, RATE);
  const sound = engine(ctx);
  sound.begin(run(true), true);
  sound.cues([brush], 0);
  const out = await ctx.startRendering();
  // the dropout falls somewhere in the brush's middle: the quietest 50 ms there, against the music before it
  let quietest = 0;
  for (let t = 8.15; t < 8.6; t += 0.01)
    quietest = Math.min(quietest, loudness(out, t, t + 0.05) - loudness(out, 6, 8));
  expect(quietest, `${quietest.toFixed(1)} dB`).toBeLessThan(-8);
  expect(Math.abs(loudness(out, 10, 12) - loudness(out, 6, 8))).toBeLessThan(4);
}, 60_000);

test("sound switched on while the view is along the record starts as quiet as it is there", async () => {
  const [field = 0, along = 0] = await Promise.all(
    [false, true].map(async (away) => {
      const ctx = new OfflineAudioContext(2, RATE * 6, RATE);
      engine(ctx, away).begin(run(true), true);
      return loudness(await ctx.startRendering(), 3, 6);
    }),
  );
  expect(along - field).toBeCloseTo(-S.events.aside, 1);
}, 60_000);

test("a whole night never goes above −1 dB before the limit", async () => {
  const cues = schedule(night.events, 2);
  const ctx = new OfflineAudioContext(2, Math.ceil(RATE * (ends(cues) + 4)), RATE);
  const sound = engine(ctx);
  sound.begin(run(false), false);
  sound.cues(cues, 0);
  const out = await ctx.startRendering();
  let peak = 0;
  for (let c = 0; c < 2; c++) for (const v of out.getChannelData(c)) peak = Math.max(peak, Math.abs(v));
  expect(decibels(peak), `${decibels(peak).toFixed(1)} dB`).toBeLessThanOrEqual(S.master.ceiling);
  expect(decibels(peak)).toBeGreaterThan(-12); // and it is heard
}, 120_000);

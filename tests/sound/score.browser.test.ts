// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// docs/tech.md §11.5: the score, rendered offline in three browsers. Each part at the level the study gives it
// (measured once through the engine, held within 1.5 dB); a taken voice's silence; a stroke's dropout; and a whole
// fixture night through the engine, under −1 dB.
import { afterEach, expect, test, vi } from "vite-plus/test";
import night5 from "../../reference/fixtures/night-5.json" with { type: "json" };
import type { Run } from "../../src/core/types.ts";
import { ends, schedule } from "../../src/director/director.ts";
import type { Cue } from "../../src/director/director.ts";
import { NOTES, S, decibels, gain } from "../../src/sound/data.ts";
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

/** The strength of one frequency in a stretch of a rendering, both ears together, in dB. */
function strength(out: AudioBuffer, hz: number, from: number, to: number): number {
  let sum = 0;
  for (let c = 0; c < 2; c++) {
    const d = out.getChannelData(c).subarray(Math.floor(from * RATE), Math.floor(to * RATE));
    let re = 0,
      im = 0;
    d.forEach((v, i) => {
      const turn = (2 * Math.PI * hz * i) / RATE,
        window = Math.sin((Math.PI * i) / d.length) ** 2;
      re += v * window * Math.cos(turn);
      im += v * window * Math.sin(turn);
    });
    sum += (re * re + im * im) / d.length ** 2;
  }
  return 10 * Math.log10(sum + 1e-15);
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("a glint, a stroke's pressure and the fall of a light walled in: their levels and lengths", async () => {
  const g = await render(2, (_, k) => glint(k, 0.1, S.root * 20, 0.5, gain(S.glints.level), 0));
  expect(Math.abs(g.peak - S.glints.level)).toBeLessThanOrEqual(0.5);
  expect(g.until).toBeLessThanOrEqual(0.62);
  const right = await render(1, (_, k) => glint(k, 0.1, S.root * 20, 0.5, gain(S.glints.level), 0.9));
  const ear = (c: number): number => right.out.getChannelData(c).reduce((most, v) => Math.max(most, Math.abs(v)), 0);
  expect(ear(1)).toBeGreaterThan(5 * ear(0)); // panned to the right, it is heard there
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

/** Voice 2, through a story: what it is told at the start, and a rendering of what comes of it. */
const told = async (seconds: number, story: (v: Voice) => void): Promise<AudioBuffer> =>
  (await render(seconds, (ctx, k) => story(new Voice(ctx, k.noises, k.dry, k.hall, 2, 0)))).out;
const NOTE = NOTES[2]?.hz ?? 0;

test("a light that is out sounds an octave up, and softer; back on a field, it glides to its note again", async () => {
  const [field, out, back] = await Promise.all([
    told(5, (v) => v.enter(0, "field")),
    told(5, (v) => v.enter(0, "out")),
    told(9, (v) => {
      v.enter(0, "out");
      v.arrive(2);
    }),
  ]);
  const higher = (b: AudioBuffer, at: number): number =>
    strength(b, 2 * NOTE, at, at + 1) - strength(b, NOTE, at, at + 1);
  expect(higher(field, 4)).toBeLessThan(-6);
  expect(higher(out, 4)).toBeGreaterThan(6);
  expect(loudness(out, 4, 5)).toBeLessThan(loudness(field, 4, 5) - 2);
  expect(higher(back, 1)).toBeGreaterThan(6);
  expect(higher(back, 8)).toBeLessThan(-6);
}, 60_000);

test("as the night closes every voice fades nearly to silence, on the field or out; one taken stays silent", async () => {
  const closing = (state: "field" | "out"): Promise<AudioBuffer> =>
    told(5, (v) => {
      v.enter(0, state);
      v.close(2);
    });
  const [field, out, taken] = await Promise.all([
    closing("field"),
    closing("out"),
    told(7, (v) => {
      v.enter(0, "field");
      v.walled(1);
      v.close(4);
      v.swell(5, false);
      v.cover(5, 0);
    }),
  ]);
  for (const b of [field, out]) expect(loudness(b, 4, 5)).toBeLessThan(loudness(b, 1.5, 2) - 20);
  expect(loudness(taken, 5.5, 7)).toBeLessThan(-60);
}, 60_000);

test("at the end of a run a survivor swells, and settles; when all five came through, back on its note", async () => {
  const ended = (state: "field" | "out", whole: boolean): Promise<AudioBuffer> =>
    told(24, (v) => {
      v.enter(0, state);
      v.swell(3, whole);
    });
  const [some, all] = await Promise.all([ended("out", false), ended("out", true)]);
  // read at the same place in its swell of 7 to 9 s, before and during
  expect(strength(some, 2 * NOTE, 6, 8)).toBeGreaterThan(strength(some, 2 * NOTE, 1, 3) + 2);
  const higher = (b: AudioBuffer): number => strength(b, 2 * NOTE, 22, 24) - strength(b, NOTE, 22, 24);
  expect(higher(some)).toBeGreaterThan(6);
  expect(higher(all)).toBeLessThan(-6);
}, 60_000);

test("a voice dulls as the field is painted over, and is gone a second after it is stopped", async () => {
  const at = (cover: number): Promise<AudioBuffer> =>
    told(6, (v) => {
      v.enter(0, "field");
      v.cover(0.5, cover);
      v.stop(4);
    });
  const [open, painted] = await Promise.all([at(0), at(1)]);
  // its air at its octave, read just beside the tones' own overtone there
  expect(strength(painted, 2 * NOTE + 8, 2.5, 4)).toBeLessThan(strength(open, 2 * NOTE + 8, 2.5, 4) - 4);
  expect(loudness(open, 5.1, 6)).toBeLessThan(-100);
}, 60_000);

test("there is no sixth voice", async () => {
  await expect(render(0.1, (ctx, k) => new Voice(ctx, k.noises, k.dry, k.hall, 5, 0))).rejects.toThrow(
    "there is no light 5",
  );
});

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

/** A stroke's brush, from `at`. */
const brush = (at: number): Cue => ({
  at,
  dur: 0.6,
  lock: true,
  kind: "brush",
  e: 0,
  seed: false,
  segment: { cells: [0, 1, 2], dir: 3 },
});

test("a stroke goes over the music: it drops out as the brush passes, and comes back", async () => {
  const ctx = new OfflineAudioContext(2, RATE * 12, RATE);
  const sound = engine(ctx);
  sound.begin(run(true), true);
  sound.cues([brush(8)], 0);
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

/** What an engine told a story plays, for this many seconds. Its clock is the page's, and stands at 0. */
async function played(seconds: number, story: (sound: Sound) => void): Promise<AudioBuffer> {
  const ctx = new OfflineAudioContext(2, RATE * seconds, RATE);
  story(engine(ctx));
  return ctx.startRendering();
}

test("a field closed goes nearly silent, and the next one comes on with its lights", async () => {
  const out = await played(14, (sound) => {
    sound.begin(run(true), true);
    sound.close(5);
    sound.open(9);
    sound.cues(
      [0, 1, 2, 3, 4].map((light) => ({ at: 9, dur: 0.6, lock: true, kind: "arrive", e: light, light, cell: light })),
      0,
    );
  });
  const before = loudness(out, 3, 5);
  expect(loudness(out, 8, 9)).toBeLessThan(before - 8); // the hall's tail is still dying away
  expect(loudness(out, 12.5, 14)).toBeGreaterThan(before - 4);
}, 60_000);

test("a light walled in ducks the whole score under its fall", async () => {
  const walled: Cue = { at: 4, dur: 1, lock: false, kind: "walled", e: 0, light: 4, cell: 0 };
  const story = (cues: Cue[]) => (sound: Sound) => {
    sound.begin(run(true), true);
    sound.cues(cues, 0);
  };
  const [plain, ducked] = await Promise.all([played(6, story([])), played(6, story([walled]))]);
  const note = NOTES[1]?.hz ?? 0;
  expect(strength(ducked, note, 4, 4.4)).toBeLessThan(strength(plain, note, 4, 4.4) - 3);
  expect(strength(ducked, note, 2, 3)).toBeCloseTo(strength(plain, note, 2, 3), 1);
}, 60_000);

test("the display glints less as the wall covers the field", async () => {
  const at = (cover: number) => (sound: Sound) => {
    sound.begin(run(true), true);
    sound.frame({ cover });
    sound.frame({ cover }); // nothing has changed: nothing is set again
    sound.frame({ cover: cover + 0.01 });
  };
  const [open, painted] = await Promise.all([played(3, at(0)), played(3, at(0.9))]);
  // the highest glints, above every voice's overtones
  const glints = (b: AudioBuffer): number =>
    Math.max(...S.glints.harmonics.slice(-3).map((h) => strength(b, h * S.root, 0.4, 2.4)));
  expect(glints(painted)).toBeLessThan(glints(open) - 6);
}, 60_000);

test("frames that did not come are not made up for: the bass and the glints go on from now", () => {
  const start = vi.spyOn(OscillatorNode.prototype, "start");
  let now = 0;
  const ctx = new OfflineAudioContext(2, RATE, RATE);
  Object.defineProperty(ctx, "currentTime", { get: () => now });
  const sound = engine(ctx);
  sound.begin(run(true), true);
  now = 100;
  start.mockClear();
  sound.frame({ cover: 0 });
  const at = start.mock.calls.map(([t]) => t ?? 0);
  expect(at.length).toBeGreaterThan(0);
  expect(at.length).toBeLessThan(12); // a second's worth
  expect(Math.min(...at)).toBeGreaterThanOrEqual(100);
});

test("at the end of a run the bass glides home and moves no more", async () => {
  const hz = S.bass.hz[0] ?? 0;
  const out = await played(16, (sound) => {
    sound.begin(run(true), true);
    sound.over([0, 1, 2, 3, 4], 1);
    sound.frame({ cover: 0 });
  });
  expect(strength(out, hz, 12, 16)).toBeGreaterThan(strength(out, S.bass.hz[1] ?? 0, 12, 16) + 6);
}, 60_000);

test("a run already under way is heard as it stands when sound comes on, without those it has lost", async () => {
  const lost = run(true);
  const lights = lost.night.lights.map((l) => (l.id < 2 ? l : { ...l, fate: "taken" as const }));
  const ctx = new OfflineAudioContext(2, RATE * 5, RATE);
  const sound = new Sound(
    false,
    () => {},
    () => ctx,
    (master) => master.connect(ctx.destination),
    () => 0,
  );
  sound.begin({ ...lost, night: { ...lost.night, lights } }, true); // no sound yet: a browser waits for a press
  sound.press();
  const out = await ctx.startRendering();
  const heard = [0, 1, 2, 3, 4].map((id) => strength(out, NOTES[id]?.hz ?? 0, 3, 5));
  for (const id of [2, 3, 4]) expect(heard[id]).toBeLessThan((heard[1] ?? 0) - 10);
}, 60_000);

test("what is heard never goes beyond full scale, however hard the score is driven", async () => {
  const ctx = new OfflineAudioContext(2, RATE * 5, RATE);
  const sound = new Sound(
    false,
    () => {},
    () => ctx,
  );
  sound.press();
  sound.begin(run(true), true);
  sound.cues(
    Array.from({ length: 400 }, () => brush(3)),
    0,
  );
  const out = await ctx.startRendering();
  let peak = 0;
  for (let c = 0; c < 2; c++) for (const v of out.getChannelData(c)) peak = Math.max(peak, Math.abs(v));
  expect(peak).toBeLessThanOrEqual(1);
  expect(peak).toBeGreaterThan(0.8); // it did reach the limit
}, 60_000);

/** A live sound, as the page makes it, and every context it made; waking one is refused until `gesture`. */
function live(): { sound: Sound; made: AudioContext[]; calls: string[]; gesture: () => void } {
  const made: AudioContext[] = [],
    calls: string[] = [];
  let allowed = false;
  const Real = AudioContext;
  vi.stubGlobal(
    "AudioContext",
    class extends Real {
      constructor(options?: AudioContextOptions) {
        super(options);
        made.push(this);
      }
      override resume(): Promise<void> {
        calls.push("resume");
        return allowed ? Promise.resolve() : Promise.reject(new Error("no gesture yet"));
      }
      override suspend(): Promise<void> {
        calls.push("suspend");
        return allowed ? Promise.resolve() : Promise.reject(new Error("no gesture yet"));
      }
    },
  );
  const sound = new Sound(false, () => {});
  return { sound, made, calls, gesture: () => (allowed = true) };
}

test("the first press starts the sound; the next wake it, if the browser had put it to sleep", async () => {
  const { sound, made, calls } = live();
  sound.press();
  expect([made.length, calls]).toEqual([1, []]);
  sound.press();
  await Promise.resolve();
  expect([made.length, calls]).toEqual([1, ["resume"]]);
  sound.toggle();
});

test("sound switched off is let go of, and on again it is made anew", async () => {
  const { sound, made } = live();
  sound.press();
  sound.toggle();
  await vi.waitFor(() => {
    expect(made[0]?.state).toBe("closed");
  }, 3000);
  sound.toggle();
  expect(made).toHaveLength(2);
  // a context another already closed refuses to close again: nothing comes of it
  await made[1]?.close();
  sound.toggle();
  await new Promise((resolve) => setTimeout(resolve, (S.master.mute + 0.3) * 1000));
  expect(made).toHaveLength(2);
}, 10_000);

test("a hidden tab goes to sleep once it is silent, and wakes when it is shown", async () => {
  const { sound, calls, gesture } = live();
  const hidden = vi.spyOn(document, "hidden", "get");
  const settled = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, S.master.hidden * 1000 + 150));
  sound.press();
  const hide = async (is: boolean): Promise<string[]> => {
    calls.length = 0;
    hidden.mockReturnValue(is);
    sound.hidden(is);
    await settled();
    return [...calls];
  };
  expect(await hide(true)).toEqual(["suspend"]); // refused, and nothing comes of it
  expect(await hide(false)).toEqual(["resume"]);
  gesture();
  expect(await hide(true)).toEqual(["suspend"]);
  expect(await hide(false)).toEqual(["resume"]);
  // shown again before it was silent: it never slept
  calls.length = 0;
  sound.hidden(true);
  await settled();
  expect(calls).toEqual([]);
  sound.toggle();
}, 10_000);

test("the score is quieter while the view is away along the record, and as it was when it is back", async () => {
  const story = (away: boolean[]) => (sound: Sound) => {
    sound.begin(run(true), true);
    sound.begin(run(true), true); // shown again: its voices take the place of those there were
    for (const is of away) sound.aside(is);
  };
  const [plain, away, back] = await Promise.all([
    played(5, story([])),
    played(5, story([true])),
    played(5, story([true, false])),
  ]);
  expect(loudness(away, 3, 5)).toBeCloseTo(loudness(plain, 3, 5) - S.events.aside, 0);
  expect(loudness(back, 3, 5)).toBeCloseTo(loudness(plain, 3, 5), 0);
}, 60_000);

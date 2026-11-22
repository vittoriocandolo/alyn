// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// A sound study: the score of one night of the reference run, rendered offline to a WAV file. It is the reference the
// game's own sound engine is compared with (tools/sound/game.ts).
//   node tools/sound/study.ts            writes reference/sound/study-1.wav and its cue sheet
// No browser, no dependencies: every sample is computed here, from the game's own director and fixtures.
import fs from "node:fs";
import { schedule } from "../../src/director/director.ts";
import type { Cue } from "../../src/director/director.ts";
import type { Event, Night } from "../../src/core/types.ts";
import { asNight } from "../../src/core/shape.ts";

const RATE = 48000;
const OUT = "reference/sound";

// ---------- the night, in time ----------

const load = (n: number): Night => asNight(JSON.parse(fs.readFileSync(`reference/fixtures/night-${n}.json`, "utf8")));
const night = load(3);

/** The pause before each move: three to four seconds, from a fixed sequence that never repeats a value. */
const think = (k: number): number => 3 + ((2 * (((Math.sin(k * 12.9898) * 43758.5453) % 1) + 1)) % 1);

type Timed = { cues: Cue[]; events: Event[] };
export const PRE = 3; // seconds of silence before the night begins
export function timeline(): { all: Timed[]; end: number; night4: number } {
  const all: Timed[] = [];
  const ev = night.events;
  // the night is set up, then each move and the wall's answer to it, with a pause before each move
  let i = ev.findIndex((e) => e.t === "slide");
  const setup = ev.slice(0, i);
  let t = PRE;
  const first = schedule(setup, t);
  all.push({ cues: first, events: setup });
  t = Math.max(...first.map((c) => c.at + c.dur)) + 2.5;
  let k = 0;
  while (i < ev.length) {
    let j = i + 1;
    while (j < ev.length && ev[j]?.t !== "slide") j++;
    const move = ev.slice(i, j);
    const cues = schedule(move, t);
    all.push({ cues, events: move });
    t = Math.max(...cues.map((c) => c.at + c.dur)) + think(k++);
    i = j;
  }
  // the night's hold, its closing, a short pause on black, and the next night comes on with those who got out
  const end = t - 1.5;
  const night4 = end + 2 + 0.93 + 0.3 + 0.7;
  return { all, end, night4 };
}

// ---------- the music's material ----------

const D2 = 73.416;
/** The five lights: one chord in pure tuning on D, a minor ninth with the harmonic seventh. Light 0 is the floor. */
const RATIO = [1, 3 / 2, 12 / 5, 7 / 2, 9 / 2];
/** Each voice's own swell, in seconds: their pulses (glyphs.json) slowed, so that they never line up. */
const SWELL = [13.7, 11.3, 9.1, 8.3, 10.9].map((s) => s * 1.7);
const PAN = [-0.2, 0.5, -0.62, 0.72, -0.8];
/** The bass under it, in pure tuning: D, B♭, G, and the moments it moves. */
const BASS = [36.708, (36.708 * 8) / 5, (36.708 * 4) / 3];

let seed = 22222;
const rand = (): number => {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return ((seed >>> 0) % 1_000_000) / 1_000_000;
};
const clamp = (v: number, a = 0, b = 1): number => Math.min(b, Math.max(a, v));
const smooth = (v: number): number => {
  const x = clamp(v);
  return x * x * (3 - 2 * x);
};
const db = (d: number): number => 10 ** (d / 20);

/** A band-pass, as a biquad: for the air noise around each voice. */
class Band {
  private b0 = 0;
  private b2 = 0;
  private a1 = 0;
  private a2 = 0;
  private x1 = 0;
  private x2 = 0;
  private y1 = 0;
  private y2 = 0;
  set(f: number, q: number): void {
    const w = (2 * Math.PI * f) / RATE,
      alpha = Math.sin(w) / (2 * q),
      a0 = 1 + alpha;
    this.b0 = alpha / a0;
    this.b2 = -alpha / a0;
    this.a1 = (-2 * Math.cos(w)) / a0;
    this.a2 = (1 - alpha) / a0;
  }
  run(x: number): number {
    const y = this.b0 * x + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1;
    this.x1 = x;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }
}
/** A one-pole low-pass. */
class Low {
  y = 0;
  run(x: number, f: number): number {
    this.y += (1 - Math.exp((-2 * Math.PI * f) / RATE)) * (x - this.y);
    return this.y;
  }
}

/**
 * A light's voice: three detuned tones on its note with their overtones, and noise band-passed at the note and octave.
 */
type VoiceShape = {
  /**
   * Over time: its level (0..1), its pitch (as a multiple), its brightness (0..1), and `hall`: its hall send and width
   * (0..1).
   */
  level: (t: number) => number;
  pitch: (t: number) => number;
  /** How far the voice has moved to its octave (0..1): a light that got out. */
  octave: (t: number) => number;
  bright: (t: number) => number;
  hall: (t: number) => number;
};

// ---------- the night's events, as curves over time ----------

export function curvesOf(all: Timed[], end: number, night4: number) {
  const arrive = new Map<number, number>();
  const out = new Map<number, number>();
  const walled = new Map<number, number>();
  const cut = new Map<number, number>();
  const strokes: { at: number; dur: number }[] = [];
  const cover: { at: number; share: number }[] = [{ at: 0, share: 0 }];
  let covered = 0;
  for (const { cues } of all)
    for (const c of cues) {
      if (c.kind === "arrive") arrive.set(c.light, c.at);
      if (c.kind === "slide" && c.out) out.set(c.light, c.at + c.dur);
      if (c.kind === "walled") walled.set(c.light, c.at);
      if (c.kind === "cut") cut.set(c.light, c.at);
      if (c.kind === "brush") {
        strokes.push({ at: c.at, dur: c.dur });
        covered += c.segment.cells.length;
        cover.push({ at: c.at + c.dur, share: Math.min(1, covered / 54) });
      }
    }
  // night 4: those who got out arrive, 300 ms apart, lowest first
  const crossing = [...out.keys()].sort((a, b) => a - b);
  const arrive4 = new Map(crossing.map((l, k) => [l, night4 + 1.4 + k * 0.6]));
  const coverAt = (t: number): number => {
    // a new field: its lines come on, and the music opens again over its coming on
    if (t >= night4) return 1 - 0.94 * smooth((t - night4) / 1.2);
    let s = 0;
    for (const c of cover) if (c.at <= t) s = c.share;
    // the closing of the night covers it all
    if (t > end + 2) s = s + (1 - s) * smooth((t - end - 2) / 0.93);
    return s;
  };
  const shapes: VoiceShape[] = [0, 1, 2, 3, 4].map((id) => {
    const a = arrive.get(id) ?? PRE;
    const o = out.get(id);
    const w = walled.get(id);
    const c = cut.get(id);
    const a4 = arrive4.get(id);
    return {
      level: (t) => {
        let v = smooth((t - a) / 1.8);
        if (w !== undefined && t >= w) v *= Math.exp(-(t - w) / 0.35);
        if (c !== undefined && t >= c) v *= 1 - smooth((t - c) / 3.2);
        if (o !== undefined && t >= o) v *= 1 - 0.45 * smooth((t - o) / 2.5);
        // the night closes: every voice falls by 97%; those who got out return on the new field
        if (t > end + 2) v *= 1 - 0.97 * smooth((t - end - 2) / 1.2);
        if (a4 !== undefined && t > a4 - 0.2) v = Math.max(v, smooth((t - a4) / 2.2));
        if (a4 === undefined && t > night4) v = 0;
        return v;
      },
      octave: (t) => {
        // out: the voice moves to its octave over 3 s; on the new field it moves back over 2.4 s
        if (a4 !== undefined && t >= a4) return 1 - smooth((t - a4) / 2.4);
        return o !== undefined && t >= o ? smooth((t - o) / 3) : 0;
      },
      pitch: (t) => {
        let p = 1;
        // cut off: its pitch falls by 45 cents as it fades
        if (c !== undefined && t >= c) p *= 2 ** ((-45 / 1200) * smooth((t - c) / 3.2));
        return p;
      },
      bright: (t) => {
        let b = 0.75 * (1 - 0.6 * coverAt(t));
        if (c !== undefined && t >= c) b *= 1 - smooth((t - c) / 1.6);
        if (o !== undefined && t >= o && (a4 === undefined || t < a4)) b *= 0.2;
        return b;
      },
      hall: (t) => {
        if (o !== undefined && t >= o && (a4 === undefined || t < a4)) return smooth((t - o) / 2);
        if (w !== undefined && t >= w) return 1;
        return 0.15;
      },
    };
  });
  return { shapes, strokes, coverAt, walled, cut, out, arrive4 };
}

// ---------- rendering ----------

/** The study's mix as it is built: its length, and the dry and the hall's sends, two channels each. */
type Mix = {
  n: number;
  length: number;
  dryL: Float32Array;
  dryR: Float32Array;
  wetL: Float32Array;
  wetR: Float32Array;
  /** One sample into the mix at `pan` (−1 to 1), `send` of it to the hall. */
  put: (i: number, v: number, pan: number, send: number) => void;
};
type Curves = ReturnType<typeof curvesOf>;

/**
 * The study, rendered: each part into the mix in turn (the random stream is drawn in this order), then the room, the
 * tape and the master; and its cue sheet.
 */
function render(): { left: Float32Array; right: Float32Array; sheet: string[] } {
  const { all, end, night4 } = timeline();
  const length = night4 + 22;
  const n = Math.ceil(length * RATE);
  const curves = curvesOf(all, end, night4);
  const dryL = new Float32Array(n),
    dryR = new Float32Array(n),
    wetL = new Float32Array(n),
    wetR = new Float32Array(n);
  const put = (i: number, v: number, pan: number, send: number): void => {
    const l = Math.cos(((pan + 1) * Math.PI) / 4),
      r = Math.sin(((pan + 1) * Math.PI) / 4);
    dryL[i] = (dryL[i] ?? 0) + v * l * (1 - send);
    dryR[i] = (dryR[i] ?? 0) + v * r * (1 - send);
    wetL[i] = (wetL[i] ?? 0) + v * l * send;
    wetR[i] = (wetR[i] ?? 0) + v * r * send;
  };
  const mix: Mix = { n, length, dryL, dryR, wetL, wetR, put };
  addVoices(mix, curves);
  addBass(mix, curves, end, night4);
  addGlints(mix, curves);
  addPressure(mix, curves);
  const duck = addFalls(mix, curves);
  // ---------- the room: a 6.5 s reverb, darkened as it decays ----------
  const [revL, revR] = reverb(wetL, wetR, 6.5);
  const [mixL, mixR] = throughTape(mix, curves, revL, revR, duck);
  toMaster(mix, night4, mixL, mixR);
  return { left: mixL, right: mixR, sheet: cueSheet(curves, end, night4) };
}

/** The five voices. */
function addVoices({ n, put }: Mix, { shapes }: Curves): void {
  shapes.forEach((shape, id) => {
    const f0 = D2 * (RATIO[id] ?? 1);
    const detune = [-4.5, 0.3, 5.2].map((c) => 2 ** (c / 1200));
    const phase = [0, 0, 0, 0, 0, 0];
    const air = [new Band(), new Band()];
    const tone = new Low();
    let drift = 0;
    for (let i = 0; i < n; i++) {
      const t = i / RATE;
      const level = shape.level(t);
      if (level < 1e-4) continue;
      const p = shape.pitch(t),
        bright = shape.bright(t),
        hall = shape.hall(t),
        oct = shape.octave(t);
      // its own swell: a slow sine on its own period, out of step with the others'
      const swell = 0.42 + 0.58 * Math.sin((Math.PI * t) / (SWELL[id] ?? 10) + id * 1.7) ** 2;
      drift = 0.9995 * drift + 0.0005 * (rand() - 0.5);
      const f = f0 * p * (1 + 0.0015 * Math.sin(2 * Math.PI * t * 0.11 + id) + 0.02 * drift);
      let v = 0;
      for (let k = 0; k < 3; k++) {
        phase[k] = ((phase[k] ?? 0) + (f * (detune[k] ?? 1)) / RATE) % 1;
        const ph = 2 * Math.PI * (phase[k] ?? 0);
        // the note and its second to fourth harmonics, their level set by the brightness
        v +=
          (1 - oct) * (Math.sin(ph) + bright * (0.33 * Math.sin(2 * ph) + 0.14 * Math.sin(3 * ph))) +
          bright * 0.06 * Math.sin(4 * ph) +
          oct * 0.8 * Math.sin(2 * ph);
      }
      v = tone.run(v / 3, 900 + 5000 * bright);
      // noise band-passed at the note and its octave
      if (i % 64 === 0) {
        air[0]?.set(f, 40);
        air[1]?.set(2 * f, 30);
      }
      const noise = rand() * 2 - 1;
      v += (air[0]?.run(noise) ?? 0) * 0.9 + (air[1]?.run(noise) ?? 0) * 0.5 * bright;
      const gain = db(-15) * level * swell * (id === 0 ? 1.15 : 1);
      const pan = (PAN[id] ?? 0) * (1 + 0.25 * hall) + 0.15 * Math.sin((2 * Math.PI * t) / (31 + 7 * id) + id);
      put(i, v * gain, Math.max(-1, Math.min(1, pan)), 0.35 + 0.55 * hall);
    }
  });
}

/** The bass: under the chord, moving D, B♭, G, and back to D, each over four seconds. */
function addBass({ n, put }: Mix, { coverAt }: Curves, end: number, night4: number): void {
  const changes = [0, 26, 44, 60, 80].map((s) => s + PRE);
  const order = [0, 1, 2, 0, 1];
  let ph = 0;
  const low = new Low();
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    let k = 0;
    for (let j = 0; j < changes.length; j++) if (t >= (changes[j] ?? 0)) k = j;
    const from = BASS[order[Math.max(0, k - 1)] ?? 0] ?? 36.7,
      to = BASS[order[k] ?? 0] ?? 36.7;
    const f = k === 0 ? to : from * (to / from) ** smooth((t - (changes[k] ?? 0)) / 4);
    ph = (ph + f / RATE) % 1;
    const x = 2 * Math.PI * ph;
    let v = Math.sin(x) + 0.45 * Math.sin(2 * x) + 0.12 * Math.sin(3 * x);
    v = low.run(v, 260);
    const level =
      smooth((t - PRE + 1) / 6) *
      (t > end + 2 && t < night4 + 1.5 ? 1 - 0.95 * smooth((t - end - 2) / 1) * (1 - smooth((t - night4) / 1.5)) : 1);
    put(i, v * db(-17) * level * (1 - 0.25 * coverAt(t)), 0, 0.2);
  }
}

/** Faint high sines on overtones of D, at random moments and places; fewer as the field is painted over. */
function addGlints({ n, length, put }: Mix, { coverAt }: Curves): void {
  const high = [16, 18, 20, 21, 24, 27, 28].map((h) => D2 * h);
  let t = 0.5;
  while (t < length - 1) {
    const dur = 0.15 + 0.6 * rand();
    const f = high[Math.floor(rand() * high.length)] ?? 1174;
    const pan = rand() * 1.8 - 0.9;
    const lit = 1 - coverAt(t);
    if (rand() < 0.35 + 0.6 * lit) {
      const a = db(-34) * (0.4 + 0.6 * rand()) * (0.3 + 0.7 * lit);
      const i0 = Math.floor(t * RATE),
        i1 = Math.min(n, i0 + Math.floor(dur * RATE));
      for (let i = i0; i < i1; i++) {
        const u = (i - i0) / (i1 - i0);
        put(i, Math.sin((2 * Math.PI * f * (i - i0)) / RATE) * a * Math.sin(Math.PI * u) ** 2, pan, 0.75);
      }
    }
    t += 0.12 + 0.5 * rand();
  }
}

/** The wall's pressure: each stroke a low swell of noise. */
function addPressure({ n, put }: Mix, { strokes }: Curves): void {
  for (const s of strokes) {
    const i0 = Math.floor(s.at * RATE),
      i1 = Math.min(n, i0 + Math.floor((s.dur + 1.6) * RATE));
    const lp = new Low(),
      lp2 = new Low();
    for (let i = i0; i < i1; i++) {
      const u = (i - i0) / RATE;
      const env = smooth(u / (s.dur * 0.6)) * Math.exp(-Math.max(0, u - s.dur * 0.6) / 0.55);
      const v = lp2.run(lp.run(rand() * 2 - 1, 140), 140) * 9;
      put(i, v * env * db(-20), 0, 0.3);
    }
  }
}

/** Walled in: a falling sine; and how far the music is ducked around each, sample by sample. */
function addFalls({ n, put }: Mix, { walled }: Curves): Float32Array {
  const duck = new Float32Array(n).fill(1);
  for (const at of walled.values()) {
    const i0 = Math.floor(at * RATE);
    let ph = 0;
    const lp = new Low();
    for (let i = i0; i < Math.min(n, i0 + 4 * RATE); i++) {
      const u = (i - i0) / RATE;
      ph += (58 * 2 ** (-u / 0.9)) / RATE;
      // a sine falling from 58 Hz and a little low noise: below the level where the tape saturates, so it is not
      // distorted
      const v = Math.sin(2 * Math.PI * ph) * Math.exp(-u / 1.1) + lp.run(rand() * 2 - 1, 70) * 2.5 * Math.exp(-u / 0.5);
      put(i, v * db(-15) * smooth(u / 0.02), 0, 0.45);
      duck[i] = Math.min(duck[i] ?? 1, 1 - 0.6 * Math.exp(-u / 1.4) * smooth(u / 0.08));
    }
  }

  return duck;
}

/** The tape effect: its wear follows the share of the field under paint. */
function throughTape(
  { n, dryL, dryR }: Mix,
  { strokes, coverAt }: Curves,
  revL: Float32Array,
  revR: Float32Array,
  duck: Float32Array,
): [Float32Array, Float32Array] {
  const mixL = new Float32Array(n),
    mixR = new Float32Array(n);
  const wowBuf = 4096;
  const bufL = new Float32Array(wowBuf),
    bufR = new Float32Array(wowBuf);
  const toneL = new Low(),
    toneR = new Low();
  const hissL = new Low(),
    hissR = new Low();
  let dropout = 1;
  const dropouts = strokes.map((s) => ({
    at: s.at + s.dur * (0.3 + 0.4 * rand()),
    len: 0.07 + 0.16 * rand(),
  }));
  let di = 0;
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    const c = coverAt(t);
    const xl = ((dryL[i] ?? 0) + (revL[i] ?? 0)) * (duck[i] ?? 1),
      xr = ((dryR[i] ?? 0) + (revR[i] ?? 0)) * (duck[i] ?? 1);
    bufL[i % wowBuf] = xl;
    bufR[i % wowBuf] = xr;
    // wow and flutter, deeper as the field is painted over
    const d =
      (6 + (0.6 + 2.6 * c) * Math.sin(2 * Math.PI * 0.37 * t) + (0.04 + 0.12 * c) * Math.sin(2 * Math.PI * 6.1 * t)) *
      (RATE / 1000);
    const read = (b: Float32Array): number => {
      const p = i - d,
        p0 = Math.floor(p),
        fr = p - p0;
      return (
        (b[((p0 % wowBuf) + wowBuf) % wowBuf] ?? 0) * (1 - fr) + (b[(((p0 + 1) % wowBuf) + wowBuf) % wowBuf] ?? 0) * fr
      );
    };
    // a stroke of the wall: the music drops out for an instant
    while (di < dropouts.length && t > (dropouts[di]?.at ?? 0) + (dropouts[di]?.len ?? 0)) di++;
    const dp = dropouts[di];
    const inDrop = dp !== undefined && t >= dp.at && t < dp.at + dp.len;
    const want = inDrop ? 0.12 + 0.2 * (1 - c) : 1;
    // in over about 15 ms and out over about 70, so the dropout makes no click
    dropout += (want - dropout) * (inDrop ? 0.0014 : 0.0003);
    const cutoff = 1200 + 14000 * (1 - c) ** 1.6;
    let l = toneL.run(read(bufL), cutoff) * dropout,
      r = toneR.run(read(bufR), cutoff) * dropout;
    // the tape's own hiss, and its saturation
    l += hissL.run(rand() * 2 - 1, 5000) * db(-58);
    r += hissR.run(rand() * 2 - 1, 5000) * db(-58);
    mixL[i] = Math.tanh(1.3 * l) / 1.3;
    mixR[i] = Math.tanh(1.3 * r) / 1.3;
  }

  return [mixL, mixR];
}

/** In from silence, out to silence, 4 dB quieter after the losses; then scaled to peak at −1.5 dB. */
function toMaster({ n, length }: Mix, night4: number, mixL: Float32Array, mixR: Float32Array): void {
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    const g = smooth(t / 2.5) * smooth((length - t) / 6) * (1 - (1 - db(-4)) * smooth((t - night4) / 2));
    mixL[i] = (mixL[i] ?? 0) * g;
    mixR[i] = (mixR[i] ?? 0) * g;
  }
  let peak = 0;
  for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(mixL[i] ?? 0), Math.abs(mixR[i] ?? 0));
  const k = db(-1.5) / peak;
  console.log(`scaled by ${(20 * Math.log10(k)).toFixed(2)} dB to peak at -1.5`);
  for (let i = 0; i < n; i++) {
    mixL[i] = (mixL[i] ?? 0) * k;
    mixR[i] = (mixR[i] ?? 0) * k;
  }
}

/** The cue sheet: what happens when. */
function cueSheet({ out, walled, cut, arrive4 }: Curves, end: number, night4: number): string[] {
  const fmt = (t: number): string => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, "0")}`;
  const sheet = [
    `${fmt(PRE)}  night 3: the five lights arrive, lowest first`,
    ...[...out.entries()].map(
      ([l, at]) => `${fmt(at)}  light ${l} gets out: its voice moves to its octave, further into the hall`,
    ),
    ...[...walled.entries()].map(([l, at]) => `${fmt(at)}  light ${l} (E) is walled in`),
    ...[...cut.entries()].map(
      ([l, at]) => `${fmt(at)}  light ${l} (the harmonic seventh, C) is cut off: its pitch falls as it fades`,
    ),
    `${fmt(end)}  the night ends; ${fmt(end + 2)} the wall closes the field`,
    ...[...arrive4.entries()].map(([l, at]) => `${fmt(at)}  night 4: light ${l} arrives`),
    `${fmt(night4 + 4)}  three are left: D, A, F, a minor chord`,
  ].sort();
  return sheet;
}

/** A feedback delay network: eight lines, mixed by a Householder matrix, darkened as they decay. */
export function reverb(inL: Float32Array, inR: Float32Array, seconds: number): [Float32Array, Float32Array] {
  const n = inL.length;
  const lengths = [1601, 1867, 2207, 2437, 2777, 3089, 3371, 3733].map((v) => Math.round(v * 1.45));
  const lines = lengths.map((l) => new Float32Array(l));
  const pos = lengths.map(() => 0);
  const gains = lengths.map((l) => 10 ** ((-3 * l) / (seconds * RATE)));
  const damp = lengths.map(() => new Low());
  const outL = new Float32Array(n),
    outR = new Float32Array(n);
  const pre = Math.round(0.035 * RATE);
  const y = Array.from({ length: 8 }, () => 0);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let k = 0; k < 8; k++) {
      const line = lines[k] ?? new Float32Array(1);
      y[k] = line[pos[k] ?? 0] ?? 0;
      sum += y[k] ?? 0;
    }
    const h = (2 / 8) * sum;
    const xl = i >= pre ? (inL[i - pre] ?? 0) : 0,
      xr = i >= pre ? (inR[i - pre] ?? 0) : 0;
    let l = 0,
      r = 0;
    for (let k = 0; k < 8; k++) {
      const line = lines[k] ?? new Float32Array(1);
      const v = ((y[k] ?? 0) - h) * (gains[k] ?? 0);
      const d = damp[k]?.run(v, 6500) ?? v;
      line[pos[k] ?? 0] = d + (k % 2 === 0 ? xl : xr) * 0.35;
      pos[k] = ((pos[k] ?? 0) + 1) % line.length;
      if (k % 2 === 0) l += y[k] ?? 0;
      else r += y[k] ?? 0;
    }
    outL[i] = l * 0.5;
    outR[i] = r * 0.5;
  }
  return [outL, outR];
}

export function wav(path: string, left: Float32Array, right: Float32Array): void {
  const n = left.length;
  const data = Buffer.alloc(n * 6);
  for (let i = 0; i < n; i++)
    for (const [c, ch] of [left, right].entries()) {
      const v = Math.round(Math.max(-1, Math.min(1, ch[i] ?? 0)) * 8388607);
      data.writeIntLE(v, (i * 2 + c) * 3, 3);
    }
  const head = Buffer.alloc(44);
  head.write("RIFF", 0);
  head.writeUInt32LE(36 + data.length, 4);
  head.write("WAVEfmt ", 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(2, 22);
  head.writeUInt32LE(RATE, 24);
  head.writeUInt32LE(RATE * 6, 28);
  head.writeUInt16LE(6, 32);
  head.writeUInt16LE(24, 34);
  head.write("data", 36);
  head.writeUInt32LE(data.length, 40);
  fs.writeFileSync(path, Buffer.concat([head, data]));
}

if (import.meta.main && process.argv[2] === "hall") {
  // the energy the study's hall gives back for one impulse in one ear: the game's hall is made to give the same
  const n = 8 * RATE;
  const one = new Float32Array(n);
  one[0] = 1;
  const [l, r] = reverb(one, new Float32Array(n), 6.5);
  let e = 0;
  for (let i = 0; i < n; i++) e += (l[i] ?? 0) ** 2 + (r[i] ?? 0) ** 2;
  console.log(`hall energy ${e.toFixed(4)}`);
  process.exit(0);
}
if (import.meta.main && process.argv[2] !== "hall") {
  const started = Date.now();
  const { left, right, sheet } = render();
  fs.mkdirSync(OUT, { recursive: true });
  wav(`${OUT}/study-1.wav`, left, right);
  fs.writeFileSync(`${OUT}/study-1.txt`, `${sheet.join("\n")}\n`);
  console.log(
    `${OUT}/study-1.wav: ${(left.length / RATE).toFixed(1)} s, rendered in ${((Date.now() - started) / 1000).toFixed(1)} s`,
  );
  console.log(sheet.join("\n"));
}

// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// The score (docs/tech.md §7): five voices of one chord, a bass under them and the display's glints, all through a tape
// effect that wears as the wall covers the field. Driven only by the director's cues and by how much of the field is
// paint; nothing the player does makes a sound. Until the first press, and while sound is off, no context exists and
// every call here does nothing.
import type { Run } from "../core/types.ts";
import type { Cue } from "../director/director.ts";
import { Dice, NOTES, S, gain, onePole, tc } from "./data.ts";
import type { Note } from "./data.ts";
import { fall, glint, pressure } from "./events.ts";
import type { Kit } from "./events.ts";
import { noises } from "./noise.ts";
import { Voice } from "./voice.ts";

/** What the picture knows each frame that the score follows. */
export type Heard = {
  /** The share of the field under paint, 0 to 1. */
  cover: number;
};

const T = S.tape;

type Engine = {
  ctx: BaseAudioContext;
  kit: Kit;
  master: GainNode;
  /** The tape. */
  low: BiquadFilterNode;
  wow: GainNode;
  flutter: GainNode;
  dropout: GainNode;
  /** A light walled in ducks the whole score; a night with fewer voices is quieter. */
  duck: GainNode;
  fewer: GainNode;
  /** Quieter while the view is away from the field. */
  aside: GainNode;
  bass: { osc: OscillatorNode; close: GainNode; dim: GainNode };
};

export class Sound {
  #engine: Engine | null = null;
  /** This browser could not make sound: the game plays on in silence. */
  #unavailable = false;
  #voices = new Map<number, Voice>();
  #off: boolean;
  #run: Run | null = null;
  readonly #dice = new Dice();
  #cover = 0;
  #closed = false;
  /** The view is away from the field, along the record. */
  #away = false;
  /** Where the bass and the glints have been scheduled to, on the audio clock. */
  #glintAt = 0;
  #bassAt = 0;
  #bassStep = 0;
  #bassHome = false;
  readonly #remember: (off: boolean) => void;
  readonly #make: () => BaseAudioContext;
  readonly #tap: ((master: GainNode) => void) | null;
  readonly #clock: () => number;

  /**
   * `off`: sound was switched off the last time, and is remembered so. `make`, `tap` and `clock` are for
   * tests: an offline context, the mix taken before its limit, and the page's clock (for the voices' phase).
   */
  constructor(
    off: boolean,
    remember: (off: boolean) => void,
    make: () => BaseAudioContext = () => new AudioContext({ latencyHint: "playback" }),
    tap: ((master: GainNode) => void) | null = null,
    clock: () => number = () => performance.now() / 1000,
  ) {
    this.#off = off;
    this.#remember = remember;
    this.#make = make;
    this.#tap = tap;
    this.#clock = clock;
  }

  /** The context, if it is one that can be woken, put to sleep and closed: a live one. */
  static #live(ctx: BaseAudioContext): AudioContext | null {
    return ctx instanceof AudioContext ? ctx : null;
  }

  /** A press: the first may start the score (a browser allows no sound before a gesture). */
  press(): void {
    if (this.#off) return;
    if (this.#engine === null) this.#start();
    else
      void Sound.#live(this.#engine.ctx)
        ?.resume()
        .catch(() => undefined); // refused until a press: the next one
  }

  /** M: sound off, or on again, over 150 ms, and remembered. Sound that is off costs nothing. */
  toggle(): void {
    this.#off = !this.#off;
    this.#remember(this.#off);
    const e = this.#engine;
    if (this.#off && e) {
      e.master.gain.setTargetAtTime(0, e.ctx.currentTime, tc(S.master.mute));
      this.#engine = null;
      this.#voices.clear();
      setTimeout(
        () =>
          void Sound.#live(e.ctx)
            ?.close()
            .catch(() => undefined),
        (S.master.mute + 0.2) * 1000,
      );
    } else if (!this.#off) this.#start();
  }

  /** The tab hidden or shown again. */
  hidden(hidden: boolean): void {
    const e = this.#engine;
    if (e === null) return;
    const g = e.master.gain;
    if (hidden) {
      g.setTargetAtTime(0, e.ctx.currentTime, tc(S.master.hidden));
      setTimeout(
        () => {
          if (this.#engine === e && document.hidden)
            void Sound.#live(e.ctx)
              ?.suspend()
              .catch(() => undefined);
        },
        S.master.hidden * 1000 + 50,
      );
    } else
      void Sound.#live(e.ctx)
        ?.resume()
        .then(() => {
          g.setTargetAtTime(gain(S.master.level), e.ctx.currentTime, tc(S.master.back));
        })
        .catch(() => undefined); // refused until a press: `press` asks again
  }

  /**
   * The score starts, if this browser can make sound at all. One that cannot (Web Audio turned off, no output to make a
   * context for) plays on in silence: the sound is never needed to play, and is never tried again.
   */
  #start(): void {
    if (this.#unavailable) return;
    try {
      this.#build();
    } catch {
      this.#unavailable = true;
      this.#engine = null;
      this.#voices.clear();
    }
  }

  /** The engine: the master, the tape, the hall and the bass; and the voices of a run already under way. */
  #build(): void {
    const ctx = this.#make();
    const n = noises(ctx);
    const now = ctx.currentTime;
    const master = masterOf(ctx, now, this.#tap);
    const fewer = ctx.createGain(),
      duck = ctx.createGain(),
      aside = ctx.createGain();
    aside.gain.value = this.#level();
    duck.connect(fewer).connect(aside).connect(master);
    const tape = tapeOf(ctx, n, now, duck);
    const hallIn = hallOf(ctx, n, tape.input);
    const kit: Kit = { ctx, noises: n, dry: tape.input, hall: hallIn };
    const bass = bassOf(ctx, now, tape.input, hallIn);
    const engine: Engine = {
      ctx,
      kit,
      master,
      low: tape.low,
      wow: tape.wow,
      flutter: tape.flutter,
      dropout: tape.dropout,
      duck,
      fewer,
      aside,
      bass,
    };
    this.#engine = engine;
    this.#glintAt = now + 0.5;
    this.#bassAt = now + (S.bass.hold[0] as number);
    this.#bassStep = 0;
    this.#bassHome = false;
    this.#closed = false;
    this.#cover = -1;
    // a run already under way is heard as it stands
    if (this.#run) this.#voice(engine, this.#run, true);
  }

  /** A run begins, or is shown again: its voices, in their states. A new run's voices come in as its lights arrive. */
  begin(run: Run, standing: boolean): void {
    this.#run = run;
    const e = this.#engine;
    if (e === null) return;
    this.#voice(e, run, standing);
    const now = e.ctx.currentTime;
    // a new run has lost no one, and its bass is free to move again
    if (!standing) e.fewer.gain.setTargetAtTime(1, now, tc(2));
    this.#bassHome = false;
    this.#closed = false;
    this.#cover = -1;
    e.bass.close.gain.setTargetAtTime(1, now, tc(1.2));
  }

  /** The voices of a run's night, in place of those there were: as they stand, or silent until their lights arrive. */
  #voice(e: Engine, run: Run, standing: boolean): void {
    const now = e.ctx.currentTime;
    for (const v of this.#voices.values()) v.stop(now);
    this.#voices.clear();
    const page = this.#clock();
    for (const l of run.night.lights) {
      if (l.fate === "taken") continue;
      // where its glyph is in its pulse now (the picture's pulse: sin 2π(t / swell + 0.2 × light))
      const { swell } = NOTES[l.id] as Note;
      const phase = (page / swell + 0.2 * l.id) % 1;
      const v = new Voice(e.ctx, e.kit.noises, e.kit.dry, e.kit.hall, l.id, phase);
      this.#voices.set(l.id, v);
      if (standing && (l.fate === "out" || l.at !== null)) v.enter(now, l.fate);
    }
    if (standing) e.fewer.gain.setTargetAtTime(gain(S.events.fewer * this.#taken()), now, tc(2));
  }

  /** How many of the five the run has lost: those with no voice, or a voice that has gone silent for good. */
  #taken(): number {
    return 5 - [...this.#voices.values()].filter((v) => v.state !== "taken").length;
  }

  /** The director's cues, in the page's clock (seconds): each change is heard when it is seen. */
  cues(cues: readonly Cue[], now: number): void {
    const e = this.#engine;
    if (e === null) return;
    const { ctx } = e;
    const at = (t: number): number => Math.max(ctx.currentTime + 0.005, t - now + ctx.currentTime);
    for (const cue of cues) {
      const t = at(cue.at);
      switch (cue.kind) {
        case "arrive":
          this.#voices.get(cue.light)?.arrive(t);
          break;
        case "slide":
          if (cue.out) this.#voices.get(cue.light)?.out(t + cue.dur);
          break;
        case "walled": {
          this.#voices.get(cue.light)?.walled(t);
          fall(e.kit, t);
          // the whole score ducks under it
          const d = S.events.duck;
          e.duck.gain.setTargetAtTime(1 - d.depth, t, 0.02);
          e.duck.gain.setTargetAtTime(1, t + 0.08, d.release);
          break;
        }
        case "cut":
          this.#voices.get(cue.light)?.cut(t);
          break;
        case "brush": {
          // a stroke: its pressure noise, and a short dropout of the music while its brush crosses the screen
          pressure(e.kit, t, cue.dur);
          const d = T.dropout;
          const from = t + cue.dur * (0.3 + 0.4 * this.#dice.next());
          const len = this.#dice.between(d.length);
          const open = 1 - Math.max(0, this.#cover); // (−1: no frame yet, so an open field)
          e.dropout.gain.setTargetAtTime(d.floor + d.open * open, from, tc(d.in));
          e.dropout.gain.setTargetAtTime(1, from + len, tc(d.out));
          break;
        }
        default:
          break;
      }
    }
  }

  /** The night on the field is closed by the wall, from `at` on the page's clock. */
  close(at: number): void {
    const e = this.#engine;
    if (e === null) return;
    const t = Math.max(e.ctx.currentTime, at - this.#clock() + e.ctx.currentTime);
    this.#closed = true;
    for (const v of this.#voices.values()) v.close(t);
    const c = S.events.close;
    e.bass.close.gain.setTargetAtTime(1 - c.bass, t, tc(c.length));
    this.#wear(e, t, 1, 0.93);
  }

  /** A new field comes on, from `at` on the page's clock: the tape opens, the bass returns, and fewer are quieter. */
  open(at: number): void {
    const e = this.#engine;
    if (e === null) return;
    const t = Math.max(e.ctx.currentTime, at - this.#clock() + e.ctx.currentTime);
    this.#closed = false;
    e.bass.close.gain.setTargetAtTime(1, t, tc(S.events.open));
    e.fewer.gain.setTargetAtTime(gain(S.events.fewer * this.#taken()), t, tc(2));
    this.#cover = -1; // the next frame sets the tape for the new field, over its coming on
  }

  /** The view is away from the field, along the record, or back at it: the score is 6 dB quieter while it is away. */
  aside(away: boolean): void {
    this.#away = away;
    const e = this.#engine;
    if (e === null) return;
    e.aside.gain.setTargetAtTime(this.#level(), e.ctx.currentTime, tc(0.6));
  }

  /** The score's level for where the view is. */
  #level(): number {
    return this.#away ? gain(-S.events.aside) : 1;
  }

  /** The end of a run, `after` seconds from now: the survivors swell together and the bass glides back to D. */
  over(survivors: readonly number[], after: number): void {
    const e = this.#engine;
    if (e === null) return;
    const t = e.ctx.currentTime + Math.max(0.05, after);
    for (const id of survivors) this.#voices.get(id)?.swell(t, survivors.length === 5);
    this.#bassHome = true;
    const f = e.bass.osc.frequency;
    f.cancelScheduledValues(t);
    f.setTargetAtTime(S.bass.hz[0] as number, t, tc(S.bass.glide));
    e.bass.close.gain.setTargetAtTime(1, t, tc(2));
  }

  /** Every frame: the tape follows the wall; the bass and the glints are scheduled a little ahead. */
  frame(h: Heard): void {
    const e = this.#engine;
    if (e === null) return;
    const now = e.ctx.currentTime;
    if (!this.#closed && Math.abs(h.cover - this.#cover) > 0.005) {
      const opening = this.#cover < 0;
      this.#cover = h.cover;
      this.#wear(e, now, h.cover, opening ? S.events.open : 0.6);
    }
    const lit = 1 - Math.max(0, this.#cover);

    // after frames that did not come (a long setting up, a slow phone), what was due is not played all at once: the
    // bass takes its next step now, and the glints go on from now
    if (this.#bassAt < now) this.#bassAt = now;
    if (this.#glintAt < now) this.#glintAt = now;

    // the bass moves on: D, B♭, G, D, each held, gliding between
    const B = S.bass;
    while (!this.#bassHome && this.#bassAt < now + 2) {
      const step = (this.#bassStep + 1) % B.order.length;
      const to = B.hz[B.order[step] as number] as number;
      e.bass.osc.frequency.setTargetAtTime(to, this.#bassAt, tc(B.glide));
      this.#bassStep = step;
      this.#bassAt += B.hold[step] as number;
    }

    // the display's glints, a second ahead, fewer as the wall closes
    const G = S.glints;
    while (this.#glintAt < now + 1) {
      const t = this.#glintAt;
      const [chance, more] = G.chance as [number, number];
      if (this.#dice.next() < chance + more * lit) {
        const harmonic = G.harmonics[Math.floor(this.#dice.next() * G.harmonics.length)] as number;
        const level = gain(G.level) * (0.4 + 0.6 * this.#dice.next()) * (0.3 + 0.7 * lit);
        const length = this.#dice.between(G.length);
        glint(e.kit, t, S.root * harmonic, length, level, this.#dice.next() * 1.8 - 0.9);
      }
      this.#glintAt += this.#dice.between(G.gap);
    }
  }

  /** The tape as worn as the field is painted: darker, wavering more; the voices duller; the bass dimmer. */
  #wear(e: Engine, at: number, cover: number, seconds: number): void {
    const s = tc(seconds);
    const L = T.lowpass;
    e.low.frequency.setTargetAtTime(L.closed + L.open * (1 - cover) ** L.curve, at, s);
    e.wow.gain.setTargetAtTime((T.wow.from + T.wow.by * cover) / 1000, at, s);
    e.flutter.gain.setTargetAtTime((T.flutter.from + T.flutter.by * cover) / 1000, at, s);
    e.bass.dim.gain.setTargetAtTime(1 - S.bass.dim * cover, at, s);
    for (const v of this.#voices.values()) v.cover(at, cover);
  }
}

/** The master: the level the study was heard at, then a soft limit; or, for tests, the tap. */
function masterOf(ctx: BaseAudioContext, now: number, tap: ((master: GainNode) => void) | null): GainNode {
  const master = ctx.createGain();
  master.gain.setValueAtTime(0, now);
  master.gain.linearRampToValueAtTime(gain(S.master.level), now + S.master.fadeIn);
  if (tap) tap(master);
  else {
    const limit = ctx.createWaveShaper();
    // unity up to 80% of full scale, then rounding towards it
    limit.curve = Float32Array.from({ length: 4097 }, (_, i) => {
      const x = i / 2048 - 1,
        k = 0.8;
      return Math.abs(x) <= k ? x : Math.sign(x) * (k + (1 - k) * Math.tanh((Math.abs(x) - k) / (1 - k)));
    });
    master.connect(limit).connect(ctx.destination);
  }
  return master;
}

/** The tape: delayed with wow and flutter, darkened, dropped out by the strokes, saturated, with its hiss. */
function tapeOf(
  ctx: BaseAudioContext,
  n: Kit["noises"],
  now: number,
  out: AudioNode,
): { input: GainNode; low: BiquadFilterNode; wow: GainNode; flutter: GainNode; dropout: GainNode } {
  const input = ctx.createGain();
  const delay = ctx.createDelay(0.05);
  delay.delayTime.value = T.delay / 1000;
  const lfo = (hz: number, depth: number): GainNode => {
    const o = ctx.createOscillator();
    o.frequency.value = hz;
    const g = ctx.createGain();
    g.gain.value = depth;
    o.connect(g).connect(delay.delayTime);
    o.start(now);
    return g;
  };
  const wow = lfo(T.wow.hz, T.wow.from / 1000),
    flutter = lfo(T.flutter.hz, T.flutter.from / 1000);
  const low = ctx.createBiquadFilter();
  low.type = "lowpass";
  low.Q.value = 0.5;
  low.frequency.value = T.lowpass.closed + T.lowpass.open;
  const dropout = ctx.createGain();
  const saturate = ctx.createWaveShaper();
  saturate.curve = Float32Array.from({ length: 4097 }, (_, i) => Math.tanh(T.drive * (i / 2048 - 1)) / T.drive);
  input.connect(delay).connect(low).connect(dropout).connect(saturate).connect(out);
  // the tape's own hiss, under the dropouts
  const hiss = ctx.createBufferSource();
  hiss.buffer = n.white;
  hiss.loop = true;
  const hissLevel = ctx.createGain();
  hissLevel.gain.value = gain(T.hiss);
  hiss.connect(onePole(ctx, 5000)).connect(hissLevel).connect(saturate);
  hiss.start(now);
  return { input, low, wow, flutter, dropout };
}

/**
 * The hall: 6.5 s of noise dying away, darkened, after 35 ms, each ear fed from both sides (a four-channel, "true
 * stereo" impulse), and as loud as the study's hall: the same energy back for an impulse in one ear. Its input.
 */
function hallOf(ctx: BaseAudioContext, n: Kit["noises"], out: AudioNode): GainNode {
  const h = S.hall;
  const length = Math.round(ctx.sampleRate * (h.seconds + h.predelay));
  const impulse = ctx.createBuffer(4, length, ctx.sampleRate);
  const k = 1 - Math.exp((-2 * Math.PI * h.damp) / ctx.sampleRate);
  for (let c = 0; c < 4; c++) {
    const d = impulse.getChannelData(c),
      w = n.white.getChannelData(c % 2);
    let y = 0,
      power = 0;
    for (let i = Math.round(ctx.sampleRate * h.predelay); i < length; i++) {
      const t = i / ctx.sampleRate - h.predelay;
      y += k * ((w[(i * 7 + c * 977) % w.length] as number) - y);
      const v = y * 10 ** ((-3 * t) / h.seconds);
      d[i] = v;
      power += v * v;
    }
    const scale = Math.sqrt(h.energy / 2 / power);
    for (let i = 0; i < length; i++) d[i] = (d[i] as number) * scale;
  }
  const hallIn = ctx.createGain();
  const hall = ctx.createConvolver();
  hall.normalize = false;
  hall.buffer = impulse;
  hallIn.connect(hall).connect(out);
  return hallIn;
}

/** The bass: coming in slowly, under the voices' arrival, into the tape and the hall. */
function bassOf(
  ctx: BaseAudioContext,
  now: number,
  dry: AudioNode,
  hall: AudioNode,
): { osc: OscillatorNode; close: GainNode; dim: GainNode } {
  const B = S.bass;
  const [b1 = 0, b2 = 0] = B.overtones;
  const osc = ctx.createOscillator();
  osc.setPeriodicWave(
    ctx.createPeriodicWave(new Float32Array(4), Float32Array.from([0, 1, b1, b2]), {
      disableNormalization: true,
    }),
  );
  osc.frequency.value = B.hz[0] as number;
  const level = ctx.createGain();
  level.gain.setValueCurveAtTime(
    Float32Array.from({ length: 33 }, (_, i) => gain(B.level) * (i / 32) ** 2 * (3 - (2 * i) / 32)),
    now,
    6,
  );
  const dim = ctx.createGain(),
    close = ctx.createGain();
  osc.connect(onePole(ctx, B.lowpass)).connect(level).connect(dim).connect(close);
  const bassDry = ctx.createGain(),
    bassWet = ctx.createGain();
  bassDry.gain.value = 1 - B.send;
  bassWet.gain.value = B.send;
  close.connect(bassDry).connect(dry);
  close.connect(bassWet).connect(hall);
  osc.start(now);
  return { osc, close, dim };
}

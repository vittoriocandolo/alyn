// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// A light's voice: three tones on its note, each with its own overtones, and noise band-passed at the note and its
// octave; an octave above, silent until its light gets out. Its level swells on the light's own cycle; it is panned
// wide, drifting slowly. Built once for a run; every change of state is a glide from wherever it is.
import { NOTES, S, gain, tc } from "./data.ts";
import type { Noises } from "./noise.ts";

export type VoiceState = "silent" | "field" | "out" | "taken";

const V = S.voice;

export class Voice {
  readonly light: number;
  readonly hz: number;
  state: VoiceState = "silent";
  private readonly sources: AudioScheduledSourceNode[] = [];
  private readonly tones: OscillatorNode[];
  private readonly octave: OscillatorNode;
  private readonly noteGain: GainNode;
  private readonly octaveGain: GainNode;
  private readonly airOctave: GainNode;
  private readonly lowpass: BiquadFilterNode;
  private readonly level: GainNode;
  private readonly dry: GainNode;
  private readonly wet: GainNode;

  /**
   * Silent until it arrives or enters. `phase`: where the light's glyph is in its pulse at the context's current time,
   * in cycles, so that the swell and the pulse are in phase.
   */
  constructor(ctx: BaseAudioContext, noises: Noises, dry: AudioNode, hall: AudioNode, light: number, phase: number) {
    this.light = light;
    const note = NOTES[light];
    if (note === undefined) throw new Error(`There is no light ${light}: glyphs.json has five`);
    this.hz = note.hz;
    const now = ctx.currentTime;
    const tone = toneOf(ctx, this.hz);
    this.noteGain = tone.noteGain;
    this.tones = tone.tones;
    const octave = octaveOf(ctx, this.hz);
    this.octave = octave.octave;
    this.octaveGain = octave.octaveGain;
    const air = airOf(ctx, noises, this.hz);
    this.airOctave = air.octave;

    this.lowpass = ctx.createBiquadFilter();
    this.lowpass.type = "lowpass";
    this.lowpass.Q.value = 0.5;
    this.lowpass.frequency.value = V.lowpass.from + V.lowpass.bright * V.bright;
    for (const n of [this.noteGain, this.octaveGain, air.note, this.airOctave]) n.connect(this.lowpass);

    const swell = swellOf(ctx, phase, note.swell);
    this.level = ctx.createGain();
    this.level.gain.value = 0;
    const place = placeOf(ctx, light);
    this.dry = ctx.createGain();
    this.wet = ctx.createGain();
    this.dry.gain.value = 1 - V.send;
    this.wet.gain.value = V.send;
    this.lowpass.connect(swell.gain).connect(this.level).connect(place.pan);
    place.pan.connect(this.dry).connect(dry);
    place.pan.connect(this.wet).connect(hall);

    for (const s of [...this.tones, this.octave, swell.lfo, place.drift]) s.start(now);
    air.source.start(now, (light * 0.37) % 1.9);
    this.sources.push(...this.tones, this.octave, swell.lfo, place.drift, air.source);
  }

  /** The level at the top of the voice's swell: −15 dB, and the floor a little more. */
  private get peak(): number {
    return gain(V.level + (this.light === 0 ? V.floor : 0));
  }

  private toHall(at: number, high: boolean, seconds: number): void {
    const share = high ? V.sendHigh : V.send;
    this.dry.gain.setTargetAtTime(1 - share, at, tc(seconds));
    this.wet.gain.setTargetAtTime(share, at, tc(seconds));
  }

  private brighten(at: number, bright: number, seconds: number): void {
    this.lowpass.frequency.setTargetAtTime(V.lowpass.from + V.lowpass.bright * bright, at, tc(seconds));
    this.airOctave.gain.setTargetAtTime(V.air.octave * bright, at, tc(seconds));
  }

  /** Comes in, in the state given, as it stands: a run shown again. */
  enter(at: number, state: "field" | "out"): void {
    this.state = state;
    const out = state === "out";
    this.octaveGain.gain.setTargetAtTime(out ? 0.8 : 0, at, 0.01);
    this.noteGain.gain.setTargetAtTime(out ? 0 : 1 / 3, at, 0.01);
    this.toHall(at, out, 0.05);
    this.brighten(at, out ? V.bright * V.out.bright : V.bright, 0.05);
    this.level.gain.setTargetAtTime(this.peak * (out ? V.out.level : 1), at, tc(V.arrive));
  }

  /** Its light arrives on a field: it fades in from silence, or, back from out, glides from its octave to its note. */
  arrive(at: number): void {
    const back = this.state === "out";
    const silent = this.state === "silent";
    this.state = "field";
    const t = back ? V.back : V.arrive;
    this.octaveGain.gain.setTargetAtTime(0, at, tc(t));
    this.noteGain.gain.setTargetAtTime(1 / 3, at, tc(t));
    this.toHall(at, false, t);
    this.brighten(at, V.bright, t);
    if (silent) {
      // from silence it eases in, as the study's voices do: slowly at first
      const steps = 32;
      const curve = Float32Array.from({ length: steps + 1 }, (_, i) => {
        const x = i / steps;
        return this.peak * x * x * (3 - 2 * x);
      });
      this.level.gain.setValueCurveAtTime(curve, at, t);
    } else this.level.gain.setTargetAtTime(this.peak, at, tc(t));
  }

  /** Out: its octave takes over from its note, its send to the hall rises, and its level falls. */
  out(at: number): void {
    const o = V.out;
    this.state = "out";
    this.octaveGain.gain.setTargetAtTime(0.8, at, tc(o.toOctave));
    this.noteGain.gain.setTargetAtTime(0, at, tc(o.toOctave));
    this.toHall(at, true, 2);
    this.brighten(at, V.bright * o.bright, o.toOctave);
    this.level.gain.setTargetAtTime(this.peak * o.level, at, tc(o.fade));
  }

  /** Walled in: silent almost at once. */
  walled(at: number): void {
    this.state = "taken";
    this.toHall(at, true, 0.3);
    this.level.gain.setTargetAtTime(0, at, V.walled);
  }

  /** Cut off: its brightness closes to nothing and every tone bends down in pitch as it fades. */
  cut(at: number): void {
    const c = V.cut;
    this.state = "taken";
    this.brighten(at, 0, c.bright);
    for (const o of [...this.tones, this.octave]) {
      const cents = o === this.octave ? 0 : (V.detune[this.tones.indexOf(o)] ?? 0);
      o.detune.setTargetAtTime(cents + c.bend, at, tc(c.fade));
    }
    this.level.gain.setTargetAtTime(0, at, tc(c.fade));
  }

  /** The night closes: every voice fades nearly to silence. */
  close(at: number): void {
    if (this.state !== "field" && this.state !== "out") return;
    const base = this.peak * (this.state === "out" ? V.out.level : 1);
    this.level.gain.setTargetAtTime(base * (1 - S.events.close.voices), at, tc(S.events.close.length));
  }

  /**
   * The end of a run: the survivors swell together, then settle; if all five came through, each glides back to its
   * note.
   */
  swell(at: number, whole: boolean): void {
    if (this.state !== "out" && this.state !== "field") return;
    const e = S.events.end;
    const base = this.peak * (this.state === "out" && !whole ? V.out.level : 1);
    this.level.gain.setTargetAtTime(base * gain(e.swell), at, tc(1.5));
    this.level.gain.setTargetAtTime(base, at + e.length, tc(e.length));
    if (whole) {
      this.state = "field";
      this.octaveGain.gain.setTargetAtTime(0, at, tc(e.length));
      this.noteGain.gain.setTargetAtTime(1 / 3, at, tc(e.length));
      this.toHall(at, false, e.length);
    }
  }

  /** As the field is painted over, the voice loses brightness: 60% of it at a field all paint. */
  cover(at: number, cover: number): void {
    if (this.state !== "field") return;
    this.brighten(at, V.bright * (1 - 0.6 * cover), 1);
  }

  /** Gone: faded, then stopped. */
  stop(at: number): void {
    this.level.gain.setTargetAtTime(0, at, 0.15);
    for (const s of this.sources) s.stop(at + 1);
  }
}

/** The tone: three on the note, each with its own overtones, at the study's levels (not normalized). */
function toneOf(ctx: BaseAudioContext, hz: number): { noteGain: GainNode; tones: OscillatorNode[] } {
  const [o1 = 0, o2 = 0, o3 = 0] = V.overtones;
  const wave = ctx.createPeriodicWave(new Float32Array(5), Float32Array.from([0, 1, o1, o2, o3]), {
    disableNormalization: true,
  });
  const noteGain = ctx.createGain();
  noteGain.gain.value = 1 / 3;
  const tones = V.detune.map((cents) => {
    const o = ctx.createOscillator();
    o.setPeriodicWave(wave);
    o.frequency.value = hz;
    o.detune.value = cents;
    o.connect(noteGain);
    return o;
  });
  return { noteGain, tones };
}

/** Its octave, into which it blooms when its light gets out: silent until then. */
function octaveOf(ctx: BaseAudioContext, hz: number): { octave: OscillatorNode; octaveGain: GainNode } {
  const octave = ctx.createOscillator();
  octave.frequency.value = 2 * hz;
  const octaveGain = ctx.createGain();
  octaveGain.gain.value = 0;
  octave.connect(octaveGain);
  return { octave, octaveGain };
}

/**
 * The bow's air: noise through narrow band-passes at the note and its octave (each peaking at 1, as the study's do),
 * from the voice's own place in it.
 */
function airOf(
  ctx: BaseAudioContext,
  noises: Noises,
  hz: number,
): { source: AudioBufferSourceNode; note: GainNode; octave: GainNode } {
  const source = ctx.createBufferSource();
  source.buffer = noises.white;
  source.loop = true;
  const band = (f: number, q: number, g: number): GainNode => {
    const b = ctx.createBiquadFilter();
    b.type = "bandpass";
    b.frequency.value = f;
    b.Q.value = q;
    const a = ctx.createGain();
    a.gain.value = g;
    source.connect(b).connect(a);
    return a;
  };
  return {
    source,
    note: band(hz, V.air.q, V.air.level),
    octave: band(2 * hz, V.air.octaveQ, V.air.octave * V.bright),
  };
}

/** Its swell, between 42% and 100% on its own cycle of `period` seconds, in phase with its glyph's pulse. */
function swellOf(ctx: BaseAudioContext, offset: number, period: number): { gain: GainNode; lfo: OscillatorNode } {
  const gain = ctx.createGain();
  gain.gain.value = (1 + V.swellLow) / 2;
  const lfo = ctx.createOscillator();
  const phase = 2 * Math.PI * offset;
  lfo.setPeriodicWave(
    ctx.createPeriodicWave(Float32Array.from([0, Math.sin(phase)]), Float32Array.from([0, Math.cos(phase)]), {
      disableNormalization: true,
    }),
  );
  lfo.frequency.value = 1 / period;
  const depth = ctx.createGain();
  depth.gain.value = (1 - V.swellLow) / 2;
  lfo.connect(depth).connect(gain.gain);
  return { gain, lfo };
}

/** Its pan: wide and fixed, drifting slowly. */
function placeOf(ctx: BaseAudioContext, light: number): { pan: StereoPannerNode; drift: OscillatorNode } {
  const pan = ctx.createStereoPanner();
  pan.pan.value = V.pan[light] ?? 0;
  const drift = ctx.createOscillator();
  drift.frequency.value = 1 / (31 + 7 * light);
  const depth = ctx.createGain();
  depth.gain.value = V.drift;
  drift.connect(depth).connect(pan.pan);
  return { pan, drift };
}

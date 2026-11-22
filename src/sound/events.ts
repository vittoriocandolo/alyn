// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// The few sounds that are made at a moment rather than held: a glint of the display, the pressure of a stroke, and the
// fall of a light walled in. Each makes its few nodes, schedules them from `at` (audio seconds) and stops them when
// done. They are built on any BaseAudioContext, so that tests/sound can render them.
import { S, gain, onePole } from "./data.ts";
import type { Noises } from "./noise.ts";

/** Where a sound is made, and where it goes: the music, and the hall. */
export type Kit = { ctx: BaseAudioContext; noises: Noises; dry: AudioNode; hall: AudioNode };

/** A level and a share of it sent to the hall, from `node`, panned. */
function send(kit: Kit, node: AudioNode, share: number, pan = 0): void {
  let from = node;
  if (pan !== 0) {
    const p = kit.ctx.createStereoPanner();
    p.pan.value = pan;
    from = node.connect(p);
  }
  const dry = kit.ctx.createGain(),
    wet = kit.ctx.createGain();
  dry.gain.value = 1 - share;
  wet.gain.value = share;
  from.connect(dry).connect(kit.dry);
  from.connect(wet).connect(kit.hall);
}

/** A glint of the display: a high sine on one of D's overtones, with a short swell and decay. */
export function glint(kit: Kit, at: number, hz: number, length: number, level: number, pan: number): number {
  const { ctx } = kit;
  const osc = ctx.createOscillator();
  osc.frequency.value = hz;
  const env = ctx.createGain();
  const steps = 64;
  const curve = Float32Array.from({ length: steps + 1 }, (_, i) => level * Math.sin((Math.PI * i) / steps) ** 2);
  env.gain.setValueAtTime(0, at);
  env.gain.setValueCurveAtTime(curve, at, length);
  osc.connect(env);
  send(kit, env, S.glints.send, pan);
  osc.start(at);
  osc.stop(at + length + 0.02);
  return at + length;
}

/**
 * The pressure of a stroke: low noise, swelling over most of the brush and dying away after it. The noise goes through
 * two one-pole low-passes, as the study's does, and is raised by the same nine.
 */
export function pressure(kit: Kit, at: number, brush: number): number {
  const { ctx } = kit;
  const p = S.tape.pressure;
  const src = ctx.createBufferSource();
  src.buffer = kit.noises.white;
  src.loop = true;
  const env = ctx.createGain();
  const rise = brush * p.rise;
  const peak = gain(p.level) * 9;
  env.gain.setValueAtTime(0, at);
  env.gain.linearRampToValueAtTime(peak, at + rise);
  env.gain.setTargetAtTime(0, at + rise, p.tail);
  src.connect(onePole(ctx, p.lowpass)).connect(onePole(ctx, p.lowpass)).connect(env);
  send(kit, env, p.send);
  const end = at + rise + 6 * p.tail;
  src.start(at, (at * 7.31) % 1.9);
  src.stop(end);
  return end;
}

/**
 * A light walled in: a sine falling from 58 Hz, halving in pitch every 0.9 s, and a little low noise, both below the
 * level where the tape saturates.
 */
export function fall(kit: Kit, at: number): number {
  const { ctx } = kit;
  const f = S.events.fall;
  const peak = gain(f.level);
  const osc = ctx.createOscillator();
  osc.frequency.setValueAtTime(f.from, at);
  osc.frequency.exponentialRampToValueAtTime(f.from * 2 ** (-f.length / f.half), at + f.length);
  const tone = ctx.createGain();
  tone.gain.setValueAtTime(0, at);
  tone.gain.linearRampToValueAtTime(peak, at + 0.02);
  tone.gain.setTargetAtTime(0, at + 0.02, 1.1);
  osc.connect(tone);
  const src = ctx.createBufferSource();
  src.buffer = kit.noises.white;
  src.loop = true;
  const air = ctx.createGain();
  air.gain.setValueAtTime(0, at);
  air.gain.linearRampToValueAtTime(peak * 2.5, at + 0.02);
  air.gain.setTargetAtTime(0, at + 0.02, 0.5);
  src.connect(onePole(ctx, f.air)).connect(air);
  const sum = ctx.createGain();
  tone.connect(sum);
  air.connect(sum);
  send(kit, sum, f.send);
  osc.start(at);
  src.start(at);
  osc.stop(at + f.length);
  src.stop(at + f.length);
  return at + f.length;
}

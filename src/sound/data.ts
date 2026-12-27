// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// The score's numbers (data/sound.json), typed, and the arithmetic of levels.
import glyphs from "../../data/glyphs.json" with { type: "json" };
import sound from "../../data/sound.json" with { type: "json" };

export const S = sound;
/** A light's note, and how long its swell is in seconds: its glyph pulses on the same cycle. */
export type Note = { hz: number; swell: number };
export const NOTES: readonly Note[] = glyphs.map((g) => ({
  hz: g.hz,
  swell: g.pulse,
}));

/** A level in dB as a gain. */
export const gain = (db: number): number => 10 ** (db / 20);
/** A gain as a level in dB. */
export const decibels = (g: number): number => 20 * Math.log10(Math.max(1e-9, g));

/** A glide's time constant for `setTargetAtTime`: a quarter of the glide's length, and never under 5 ms. */
export const tc = (seconds: number): number => Math.max(0.005, seconds / 4);

/** A one-pole low-pass, as the study's: y += k (x − y). As an IIR filter, so that it is the same filter. */
export function onePole(ctx: BaseAudioContext, hz: number): IIRFilterNode {
  const k = 1 - Math.exp((-2 * Math.PI * hz) / ctx.sampleRate);
  return ctx.createIIRFilter([k], [1, -(1 - k)]);
}

/** The score's own randomness: the same every time, so that what is measured is what is heard. */
export class Dice {
  #s = 22222;
  next(): number {
    this.#s ^= this.#s << 13;
    this.#s ^= this.#s >>> 17;
    this.#s ^= this.#s << 5;
    return ((this.#s >>> 0) % 1_000_000) / 1_000_000;
  }
  between(range: readonly number[]): number {
    const [a, b] = range as [number, number];
    return a + (b - a) * this.next();
  }
}

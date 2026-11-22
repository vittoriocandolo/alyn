// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// Seeded randomness (docs/tech.md §3.5): two mulberry32 streams a night, each seeded from the run's seed. A stream's
// whole state is one number, so it is saved with the run and a resumed run goes on exactly.

/** FNV-1a: any text to a 32-bit unsigned integer. */
export function fnv(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** A night's two streams: `board` sets the night up, `wall` chooses its segments. */
export function streams(seed: string, night: number): { board: number; wall: number } {
  return { board: fnv(`${seed}/${night}/board`), wall: fnv(`${seed}/${night}/wall`) };
}

/** One stream, advanced in place. `state` is what is saved. */
export class Stream {
  state: number;
  constructor(state: number) {
    this.state = state >>> 0;
  }
  /** mulberry32: a float in [0, 1). */
  random(): number {
    const a = (this.state = (this.state + 0x6d2b79f5) >>> 0);
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  /** An integer in [0, n). */
  int(n: number): number {
    return Math.floor(this.random() * n);
  }
}

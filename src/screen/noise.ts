// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// Seeded noise and small helpers. Everything the screen draws at random comes from here, so the same state always gives
// the same picture.

/** An integer hash of three integers, as a number in [0, 1). */
export function hash(x: number, y: number, s: number): number {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(s | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const ss = (t: number): number => t * t * (3 - 2 * t);

export const clamp = (v: number, a = 0, b = 1): number => (v < a ? a : v > b ? b : v);
export const smoothstep = (a: number, b: number, v: number): number => ss(clamp((v - a) / (b - a)));
export const mix = (a: number, b: number, t: number): number => a + (b - a) * t;

/** Smooth value noise in [0, 1). */
export function vnoise(x: number, y: number, s: number): number {
  const xi = Math.floor(x),
    yi = Math.floor(y),
    fx = ss(x - xi),
    fy = ss(y - yi);
  const a = hash(xi, yi, s),
    b = hash(xi + 1, yi, s),
    c = hash(xi, yi + 1, s),
    d = hash(xi + 1, yi + 1, s);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

/** A few octaves of it. */
export function fbm(x: number, y: number, s: number, o = 4): number {
  let v = 0,
    a = 0.5,
    n = 0;
  for (let i = 0; i < o; i++) {
    v += a * vnoise(x, y, s + i * 31);
    n += a;
    a *= 0.5;
    x *= 2.03;
    y *= 2.03;
  }
  return v / n;
}

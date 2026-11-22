// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// The lens: paint over light, then fringes, bloom, falloff and grain.
// The same arithmetic as the GPU's (src/screen/shaders.ts): the golden frames hold the two together.
import { display } from "../../src/screen/data.ts";
import { LAMP_REST } from "../../src/screen/gaze.ts";
import type { Lines } from "../../src/screen/light.ts";
import { clamp, hash, smoothstep } from "../../src/screen/noise.ts";
import { DRY } from "../../src/screen/paint.ts";
import type { Paint } from "../../src/screen/paint.ts";

/** Pictures here are linear light, three floats to a pixel, from the top-left. */
type Picture = Float32Array;

/** A box blur of radius `r`, three times each way: near enough a Gaussian. */
export function blur(src: Picture, w: number, h: number, r: number): Picture {
  const a = Float32Array.from(src),
    b = new Float32Array(src.length);
  const pass = (from: Picture, to: Picture, horiz: boolean): void => {
    const n = horiz ? w : h,
      m = horiz ? h : w,
      step = horiz ? 3 : w * 3,
      line = horiz ? w * 3 : 3;
    for (let j = 0; j < m; j++)
      for (let c = 0; c < 3; c++) {
        const base = j * line + c;
        let sum = 0;
        for (let k = -r; k <= r; k++) sum += from[base + clamp(k, 0, n - 1) * step] ?? 0;
        for (let k = 0; k < n; k++) {
          to[base + k * step] = sum / (2 * r + 1);
          sum +=
            (from[base + clamp(k + r + 1, 0, n - 1) * step] ?? 0) - (from[base + clamp(k - r, 0, n - 1) * step] ?? 0);
        }
      }
  };
  for (let it = 0; it < 3; it++) {
    pass(a, b, true);
    pass(b, a, false);
  }
  return a;
}

// ---------- the display ----------
// light per column -> an image seen through the phosphor lines
export function compose(lines: Lines): Picture {
  const { w, h, ox, p, lh, cmin, nc, data: E } = lines;
  const out = new Float32Array(w * h * 3);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const u = (x + 0.5 - ox) / p,
        ci = Math.floor(u),
        fx = u - ci;
      const lit = (at: number): number => Math.exp(-(((fx - at) / display.lineSigma) ** 2));
      const fy = (y / lh + (ci & 1) * 0.5) % 1;
      const cellv = 0.74 + 0.26 * smoothstep(0, 0.14, fy) * smoothstep(1, 0.86, fy);
      const m = cellv * (0.75 + 0.5 * hash(ci, 7, 5));
      const i = (y * nc + ci - cmin) * 3,
        o = (y * w + x) * 3;
      out[o] = (E[i] ?? 0) * m * lit(0.5 - display.lineSplit);
      out[o + 1] = (E[i + 1] ?? 0) * m * lit(0.5);
      out[o + 2] = (E[i + 2] ?? 0) * m * lit(0.5 + display.lineSplit);
    }
  return out;
}

// Rows of light torn sideways, inside one frame only. Tears move the light, never the paint or the edge.
export function tear(
  img: Picture,
  w: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  seed: number,
  count = 4,
): void {
  for (let k = 0; k < count; k++) {
    const ya = y0 + Math.floor(hash(k, 1, seed) * (y1 - y0)),
      hh = 1 + Math.floor(hash(k, 2, seed) * 5),
      sh = Math.round((hash(k, 3, seed) - 0.5) * 44);
    for (let y = ya; y < Math.min(y1, ya + hh); y++) {
      const row = img.slice((y * w + x0) * 3, (y * w + x1) * 3);
      for (let x = x0; x < x1; x++) {
        const sx = clamp(x - sh, x0, x1 - 1) - x0;
        for (let c = 0; c < 3; c++) img[(y * w + x) * 3 + c] = (row[sx * 3 + c] ?? 0) * 1.25;
      }
    }
  }
}

// ---------- screen under, paint over ----------
// lamp: a faint cool light from the pointer's side, for the sheen on the ridges
// turn: how many segments have come. A stroke laid on that turn is still wet; a title has no wet paint.
export function fuse(emit: Picture, paint: Paint, az = LAMP_REST, turn = DRY): Picture {
  const { w, h, through, relief, top } = paint;
  const el = (30 * Math.PI) / 180,
    a = (az * Math.PI) / 180;
  const Lx = Math.cos(el) * Math.cos(a),
    Ly = Math.cos(el) * Math.sin(a),
    Lz = Math.sin(el);
  const hl = Math.hypot(Lx, Ly, Lz + 1),
    Hx = Lx / hl,
    Hy = Ly / hl,
    Hz = (Lz + 1) / hl;
  // the light that escapes, spread a little: it is what lights the paint beside it
  const seen = new Float32Array(emit.length);
  const cover = (x: number, y: number): number => 1 - (through[clamp(y, 0, h - 1) * w + clamp(x, 0, w - 1)] ?? 0);
  const o1 = [Math.round(Math.cos(a) * 2.8284271), Math.round(Math.sin(a) * 2.8284271)] as const,
    o2 = [Math.round(Math.cos(a) * 5.6568542), Math.round(Math.sin(a) * 5.6568542)] as const;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x,
        passes = through[i] ?? 0;
      // paint that lies towards the lamp shades the light beside it
      const over = Math.max(cover(x + o1[0], y + o1[1]), 0.7 * cover(x + o2[0], y + o2[1]));
      const shade = 1 - display.shadow * clamp(over - (1 - passes));
      for (let c = 0; c < 3; c++) seen[i * 3 + c] = (emit[i * 3 + c] ?? 0) * passes * shade;
    }
  const near = blur(seen, w, h, 5),
    far = blur(seen, w, h, 22);
  const out = new Float32Array(emit.length);
  const height = (x: number, y: number): number => relief[(clamp(y, 0, h - 1) * w + clamp(x, 0, w - 1)) * 4] ?? 0;
  const at = (p: Picture, i: number): number => p[i] ?? 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x,
        cover = 1 - at(through, i);
      let r = at(seen, i * 3),
        g = at(seen, i * 3 + 1),
        b = at(seen, i * 3 + 2);
      if (cover > 0.01) {
        let nx = -(height(x + 1, y) - height(x - 1, y)) * 0.5,
          ny = -(height(x, y + 1) - height(x, y - 1)) * 0.5;
        const nl = Math.hypot(nx, ny, 1);
        nx /= nl;
        ny /= nl;
        const tilt = Math.hypot(nx, ny),
          gl = at(relief, i * 4 + 1);
        const ndh = Math.max(0, nx * Hx + ny * Hy + (1 / nl) * Hz);
        // 1 on the stroke just laid, gone in a few turns
        const wet = Math.exp(-Math.max(0, turn - (top[i * 4 + 3] ?? 0)) / 2);
        const lamp =
          // the sheen on the ridges that face the lamp, a little more on wet paint
          gl * gl * ((0.08 * ndh ** 24 + 0.7 * ndh ** 70) * (1 + 0.3 * wet) + 0.25 * wet * ndh ** 180) * 1.15;
        const k = gl * (0.01 + 1.7 * tilt * tilt) * cover; // only the flanks of the ridges catch the light beside them
        r += cover * lamp * 0.6 + k * (1.8 * at(near, i * 3) + 0.5 * at(far, i * 3));
        g += cover * lamp * 0.62 + k * (1.8 * at(near, i * 3 + 1) + 0.5 * at(far, i * 3 + 1));
        b += cover * lamp * 0.82 + k * (1.8 * at(near, i * 3 + 2) + 0.5 * at(far, i * 3 + 2));
      }
      out[i * 3] = r;
      out[i * 3 + 1] = g;
      out[i * 3 + 2] = b;
    }
  return out;
}

// The lens streaks what is nearly white sideways: a long thin smear across each light.
function smear(src: Picture, w: number, h: number): Picture {
  const cut = display.streak.cut;
  let a = new Float32Array(src.length),
    b = new Float32Array(src.length);
  for (let i = 0; i < w * h; i++) {
    const k = smoothstep(
      cut * 0.8,
      cut * 1.8,
      Math.min(src[i * 3] ?? 0, (src[i * 3 + 1] ?? 0) * 1.2, src[i * 3 + 2] ?? 0),
    );
    for (let c = 0; c < 3; c++) a[i * 3 + c] = (src[i * 3 + c] ?? 0) * k;
  }
  const r = 20;
  for (let it = 0; it < 3; it++) {
    for (let y = 0; y < h; y++)
      for (let c = 0; c < 3; c++) {
        const base = y * w * 3 + c;
        let sum = 0;
        for (let k = -r; k <= r; k++) sum += a[base + clamp(k, 0, w - 1) * 3] ?? 0;
        for (let x = 0; x < w; x++) {
          b[base + x * 3] = sum / (2 * r + 1);
          sum += (a[base + clamp(x + r + 1, 0, w - 1) * 3] ?? 0) - (a[base + clamp(x - r, 0, w - 1) * 3] ?? 0);
        }
      }
    [a, b] = [b, a];
  }
  // and a little up and down, so that it has no edge of its own
  const v = 2;
  for (let it = 0; it < 3; it++) {
    for (let x = 0; x < w; x++)
      for (let c = 0; c < 3; c++) {
        const base = x * 3 + c;
        let sum = 0;
        for (let k = -v; k <= v; k++) sum += a[base + clamp(k, 0, h - 1) * w * 3] ?? 0;
        for (let y = 0; y < h; y++) {
          b[base + y * w * 3] = sum / (2 * v + 1);
          sum += (a[base + clamp(y + v + 1, 0, h - 1) * w * 3] ?? 0) - (a[base + clamp(y - v, 0, h - 1) * w * 3] ?? 0);
        }
      }
    [a, b] = [b, a];
  }
  return a;
}

export function develop(img: Picture, w: number, h: number, seed: number, title = false): Picture {
  // red and blue part company towards the edges
  const ab = new Float32Array(img.length);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const a =
        Math.round(display.fringe.atFocus + (display.fringe.perHalfScreen * Math.abs(x - w / 2)) / (w / 2)) *
        (x < w / 2 ? -1 : 1);
      const o = (y * w + x) * 3;
      ab[o] = img[(y * w + clamp(x - a, 0, w - 1)) * 3] ?? 0;
      ab[o + 1] = img[o + 1] ?? 0;
      ab[o + 2] = img[(y * w + clamp(x + a, 0, w - 1)) * 3 + 2] ?? 0;
    }
  const [B1, B2, B3] = display.bloom;
  if (!B1 || !B2 || !B3) throw new Error("display.json gives three blooms");
  const b1 = blur(ab, w, h, B1.radius),
    b2 = blur(ab, w, h, B2.radius),
    b3 = blur(ab, w, h, B3.radius);
  const streak = smear(ab, w, h);
  const out = new Float32Array(img.length);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 3;
      const vx = (x - w / 2) / (w / 2),
        vy = (y - h / 2) / (h / 2);
      const vig = title
        ? 1 - 0.85 * clamp(vx * vx * 0.35 + vy * vy * 1.0) ** 1.2
        : 1 - 0.5 * clamp(vx * vx * 0.55 + vy * vy * 0.85) ** 1.4;
      for (let c = 0; c < 3; c++) {
        let v =
          0.9 * (ab[o + c] ?? 0) +
          B1.weight * (b1[o + c] ?? 0) +
          B2.weight * (b2[o + c] ?? 0) +
          B3.weight * (b3[o + c] ?? 0) * (c === 1 ? 0.8 : 1) +
          display.streak.weight * (streak[o + c] ?? 0);
        v *= vig;
        v += ((hash(x, y, seed + c) - 0.5) * 0.01 + (hash(x, y, seed + 9) - 0.5) * 0.014) * (0.6 + 2 * v);
        const r = 1 - Math.exp(-display.rollOff * Math.max(0, v));
        out[o + c] = ((r * r) / (r + display.toe)) * (1 + display.toe); // a toe: the dark stays dark
      }
    }
  return out;
}

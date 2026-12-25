// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// The paint: the wall as black laid over the screen.
// Paint has no colour. What it records is how much light gets through it, how thick it lies, and how it shines. The
// build and the reference renderer (tools/reference) both run this file.
import type { Cell, Dir, Event, Night, Segment } from "../core/types.ts";
import { COLS, DIRS, H, MARKS, W } from "./data.ts";
import type { Dab } from "./data.ts";
import { cellCentre } from "./layout.ts";
import { clamp, fbm, hash, mix, smoothstep, vnoise } from "./noise.ts";

/**
 * How fresh a stroke is, by how many segments have come since it (docs/tech.md §6.3): FRESH.most, falling by e every
 * FRESH.turns segments. The shader reads the same numbers.
 */
export const FRESH = { most: 0.35, turns: 1.1 } as const;
export const fresh = (age: number): number => FRESH.most * Math.exp(-age / FRESH.turns);
/** The turn the strokes that close a finished night are laid on: the first row's; the others follow. */
export const SEALED = 200;
/** A turn long after any stroke a night can have: paint shown at it is dry. */
export const DRY = 99;
/** How much of the light under it a fresh stroke's thin streaks let through, at most. */
export const THIN = 0.88;

const byte = (v: number): number => Math.round(clamp(v) * 255);

/** A box of the paint, in pixels: left, top, right, bottom. */
export type Box = [number, number, number, number];

export class Paint {
  readonly w: number;
  readonly h: number;
  /** How much light gets through, now: 1 is open screen, 0 is covered. */
  readonly through: Float32Array;
  /**
   * The same thing taken apart, so that the shader can let old paint close without its being redrawn. Four bytes a
   * texel, about the topmost stroke there: the light let through by everything beneath it;
   * its cover, as if it were old; where it is thin when fresh; the turn it was laid.
   */
  readonly top: Uint8Array;
  /**
   * Four floats a texel: thickness in u; gloss; how far along its stroke the texel is; a floor of light that gets
   * through whatever the paint says.
   */
  readonly relief: Float32Array;
  /** Nothing is painted outside this box: left, top, right, bottom. */
  clip: readonly [number, number, number, number];

  constructor(w: number, h: number) {
    this.w = w;
    this.h = h;
    this.through = new Float32Array(w * h).fill(1);
    this.top = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i++) this.top[i * 4] = 255;
    this.relief = new Float32Array(w * h * 4);
    this.clip = [0, 0, w, h];
  }

  box(x0: number, y0: number, x1: number, y1: number): Box {
    const c = this.clip;
    return [
      Math.max(c[0], Math.floor(x0)),
      Math.max(c[1], Math.floor(y0)),
      Math.min(c[2], Math.ceil(x1)),
      Math.min(c[3], Math.ceil(y1)),
    ];
  }
}

/** One stroke of the brush. Lengths are in pixels. */
export type Stroke = {
  /** Where it starts, its direction and its length. */
  x: number;
  y: number;
  d: Dir;
  L: number;
  /** Half its width. */
  hw: number;
  seed: number;
  /** It ends in open ground, and this much of its end breaks up. */
  dryEnd: boolean;
  tail: number;
  /** 0..1: how fresh it is. Fresh paint is thin. */
  young?: number;
  /** The turn it is laid on, for the shader. */
  turn?: number;
  /** Laid without wander: the night's seed. */
  straight?: boolean;
  /** 0..1: how far a stroke still being laid has come. */
  front?: number;
};

/** One bristle is this many u wide. */
const BRISTLE = 2.3;

/** One bristle of a stroke: its random draws, where it starts and gives out, and over what length it breaks up. */
type Bristle = { r1: number; r4: number; start: number; end: number; dry: number };

/** The brush: one stroke of black. */
export function band(paint: Paint, stroke: Stroke): void {
  const [dx, dy] = DIRS[stroke.d];
  const [bx0, by0, bx1, by1] = reachOf(paint, stroke, dx, dy);
  for (let py = by0; py < by1; py++)
    for (let px = bx0; px < bx1; px++) {
      const s = dx ? (px + 0.5 - stroke.x) * dx : (py + 0.5 - stroke.y) * dy; // along the stroke
      const t = dx ? py + 0.5 - stroke.y : px + 0.5 - stroke.x; // across it
      const edge = edgeAt(stroke, s, t < 0 ? 0 : 1);
      const at = Math.abs(t);
      if (at > edge + 3 || s < -6 || s > stroke.L + 6) continue;
      const tt = (t + stroke.hw + 20) / BRISTLE;
      const b = bristle(stroke, Math.floor(tt));
      if (s < b.start || s > b.end) continue;
      // a stroke still being laid: its front is ragged
      if (stroke.front !== undefined && s > stroke.front * stroke.L - 16 * b.r4) continue;
      const old = coverage(stroke, b, edge, at, s, t, tt);
      // fresh paint is thin: light comes through between the bristles
      const streaks = stroke.young ? smoothstep(0.58, 0.7, vnoise(tt * 0.5, s / 260, stroke.seed + 80)) : 0;
      let cov = old;
      if (stroke.young) cov *= 1 - THIN * stroke.young * streaks;
      if (cov <= 0.003) continue;
      deposit(paint, py * paint.w + px, stroke, b, {
        s,
        t,
        tt,
        inside: edge - at,
        cov,
        old,
        streaks,
      });
    }
}

/** The box a stroke can touch, with room for its ragged edges. */
function reachOf(paint: Paint, stroke: Stroke, dx: number, dy: number): Box {
  const pad = 16;
  const ex = stroke.x + dx * stroke.L,
    ey = stroke.y + dy * stroke.L;
  return paint.box(
    Math.min(stroke.x, ex) - (dx ? pad : stroke.hw + pad),
    Math.min(stroke.y, ey) - (dy ? pad : stroke.hw + pad),
    Math.max(stroke.x, ex) + (dx ? pad : stroke.hw + pad),
    Math.max(stroke.y, ey) + (dy ? pad : stroke.hw + pad),
  );
}

/** How far from the stroke's middle its edge is, `s` along it, on one side: it narrows towards its end, and wanders. */
function edgeAt(stroke: Stroke, s: number, side: number): number {
  const sd = stroke.seed;
  const wander = stroke.straight ? 0.15 : 1;
  return (
    stroke.hw * (1 - (stroke.straight ? 0 : 0.04) * smoothstep(0.3 * stroke.L, stroke.L, s)) +
    wander * 15 * (fbm(s / 120, side * 9.7, sd + 3, 3) - 0.5) +
    2.6 * (vnoise(s / 6, side * 3.3, sd + 4) - 0.5) +
    wander * (side ? 1 : -1) * 7 * (vnoise(s / 260, 0.5, sd + 2) - 0.5)
  );
}

/** Bristle number `b` of a stroke. */
function bristle(stroke: Stroke, b: number): Bristle {
  const sd = stroke.seed;
  const r1 = hash(b, 1, sd),
    r2 = hash(b, 2, sd),
    r3 = hash(b, 3, sd),
    r4 = hash(b, 4, sd);
  const start = 9 * r2 * r2 - 3;
  // how far short of its end this bristle gives out
  const tail = stroke.dryEnd ? stroke.tail * 0.5 * r3 ** 1.4 : 5 * r3;
  const end = stroke.L - tail + (stroke.dryEnd ? 0 : 4);
  const dry = stroke.dryEnd ? stroke.tail * (0.5 + 0.5 * r4) : 3; // and over what length it breaks up before that
  return { r1, r4, start, end, dry };
}

/**
 * How much of the screen a bristle covers here, before fresh paint thins: its soft edge (`edge`, and `at` how far
 * across the stroke this is), its dry end breaking into blocks, the places the brush missed, and the hairline
 * fractures.
 */
function coverage(stroke: Stroke, b: Bristle, edge: number, at: number, s: number, t: number, tt: number): number {
  const sd = stroke.seed;
  let cov = smoothstep(0, 1.8, edge + (b.r1 - 0.5) * 3.5 - at) * smoothstep(b.start, b.start + 2, s);
  const q = (s - (b.end - b.dry)) / b.dry; // 0..1 through the dry zone
  if (q > 0) {
    // an end in open ground breaks into blocks: each clump of bristles gives out in pieces
    const cb = Math.floor(tt * 0.22),
      bl = 7 + 16 * hash(cb, 41, sd);
    const kb = Math.floor((s + 30 * hash(cb, 42, sd)) / bl);
    cov *= hash(cb, kb, sd + 43) > q * 1.15 - 0.12 ? 1 : 0;
  }
  const skip = vnoise(tt * 0.45, s / 42, sd + 6); // places the brush missed
  if (skip < 0.1) cov *= mix(0.2, 1, skip / 0.1);
  return fractured(stroke, cov, s, t);
}

/** Hairline fractures across the stroke: each takes a thin line of `cov` away. */
function fractured(stroke: Stroke, cov: number, s: number, t: number): number {
  const sd = stroke.seed;
  const nC = Math.max(1, Math.round(stroke.L / 125));
  for (let j = 0; j < nC; j++) {
    if (hash(j, 76, sd) < 0.3) continue;
    const tc = (hash(j, 71, sd) - 0.5) * 1.4 * stroke.hw,
      hs = stroke.hw * (0.3 + 0.95 * hash(j, 72, sd));
    if (Math.abs(t - tc) > hs) continue;
    const sj =
      (j + 0.05 + 0.9 * hash(j, 70, sd)) * (stroke.L / nC) +
      11 * (fbm(t / 20, j * 3.7, sd + 73, 3) - 0.5) * 2 +
      t * (hash(j, 75, sd) - 0.5) * 0.5;
    const wj = (0.35 + 0.75 * hash(j, 74, sd)) * smoothstep(hs, hs * 0.6, Math.abs(t - tc));
    cov *= mix(0.06, 1, smoothstep(wj, wj + 0.9, Math.abs(s - sj)));
  }
  return cov;
}

/**
 * The paint goes on at texel `i`: what it covers is kept beneath it, and its thickness, gloss and place along the
 * stroke are added to the relief. Its ridges follow the bristles, smoothed where the paint flowed; it is thicker at its
 * start and thinner towards its end, with a rim at its edge and a lip where it starts and stops.
 */
function deposit(
  paint: Paint,
  i: number,
  stroke: Stroke,
  b: Bristle,
  p: {
    s: number;
    t: number;
    tt: number;
    inside: number;
    cov: number;
    old: number;
    streaks: number;
  },
): void {
  const { through, top, relief } = paint;
  const { s, t, tt, cov } = p;
  const sd = stroke.seed;
  const flood = smoothstep(0.42, 0.7, fbm(s / 150, t / 60, sd + 12, 3)); // patches where the paint flowed smooth
  const ridge =
    mix(
      0.7 * vnoise(tt * 0.3, s / 380, sd + 7) +
        0.2 * vnoise(tt * 0.8, s / 200, sd + 8) +
        0.1 * vnoise(tt * 2.2, s / 90, sd + 9),
      0.5,
      0.8 * flood,
    ) *
    (0.7 + 0.6 * vnoise(s / 70, tt * 0.05, sd + 13));
  const along =
    1 + 0.4 * Math.exp(-Math.max(0, s) / (stroke.L * 0.18 + 12)) - 0.3 * smoothstep(0.55 * stroke.L, stroke.L, s);
  const th = cov * (0.55 + 0.45 * b.r1) * along;
  const rim = 1.5 * Math.exp(-((p.inside / 3.2) ** 2));
  const lip =
    0.7 * Math.exp(-(((s - b.start) / 5) ** 2)) + (stroke.dryEnd ? 0 : 2.0 * Math.exp(-(((b.end - s) / 4) ** 2)));
  const ph = (3.4 * th * (0.25 + 1.1 * ridge) + rim + lip) * cov;
  const under = through[i] as number;
  through[i] = mix(under, 0, cov);
  const j = i * 4;
  top[j] = byte(under);
  top[j + 1] = byte(p.old);
  top[j + 2] = byte(p.streaks);
  top[j + 3] = stroke.turn ?? 0;
  relief[j] = (relief[j] as number) * (1 - 0.62 * cov) + ph;
  relief[j + 1] = mix(relief[j + 1] as number, mix(0.7, 1, flood), cov * clamp(th * 1.5));
  relief[j + 2] = clamp(s / stroke.L);
  relief[j + 3] = 0;
}

/** The knife drawn through wet black, down to the light under it (the title's letters). */
export function scrape(paint: Paint, ax: number, ay: number, bx: number, by: number, wd: number, seed: number): void {
  const { through, top, relief } = paint;
  const len = Math.hypot(bx - ax, by - ay),
    ux = (bx - ax) / len,
    uy = (by - ay) / len;
  const [x0, y0, x1, y1] = paint.box(
    Math.min(ax, bx) - wd,
    Math.min(ay, by) - wd,
    Math.max(ax, bx) + wd,
    Math.max(ay, by) + wd,
  );
  for (let py = y0; py < y1; py++)
    for (let px = x0; px < x1; px++) {
      const rx = px + 0.5 - ax,
        ry = py + 0.5 - ay;
      const s = rx * ux + ry * uy,
        t = -rx * uy + ry * ux;
      const hw = (wd / 2) * (0.88 + 0.24 * vnoise(s / 46, 1.5, seed));
      const e0 = -5 + 11 * vnoise(t / 2.6, 2.5, seed),
        e1 = len + 5 - 11 * vnoise(t / 2.6, 3.5, seed);
      if (s < e0 - 6 || s > e1 + 6 || Math.abs(t) > hw + 7) continue;
      const i = py * paint.w + px,
        j = i * 4;
      const along = smoothstep(e0, e0 + 2, s) * smoothstep(e1, e1 - 2, s);
      const inside = smoothstep(0, 1.4, hw - Math.abs(t)) * along;
      if (inside > 0) {
        const streak = vnoise((t + 60) / 1.7, s / 90, seed + 4);
        const residue = smoothstep(0.6, 0.78, vnoise((t + 60) / 2.8, s / 55, seed + 5));
        const open = (0.6 + 0.55 * streak) * 0.95; // the knife never clears the paint completely
        const passes = mix(through[i] as number, mix(open, 0, 0.8 * residue), inside);
        through[i] = passes;
        top[j] = byte(passes);
        top[j + 1] = 0;
        top[j + 2] = 0;
        relief[j] = mix(relief[j] as number, 0.5 + 0.8 * streak + 1.8 * residue, inside);
        relief[j + 1] = mix(relief[j + 1] as number, 0.18 + 0.7 * residue, inside);
        relief[j + 3] = 0;
      }
      // the burr the knife throws up
      relief[j] = (relief[j] as number) + 2.4 * Math.exp(-(((Math.abs(t) - hw - 1.6) / 2) ** 2)) * along;
    }
}

/**
 * A night's wall: every stroke of the night, in order. The field's top-left is at (ox, oy).
 * front: 0..1 if the night's last stroke is still being laid.
 */
export function paintWall(
  paint: Paint,
  night: Night,
  ox: number,
  oy: number,
  cell: number,
  seed: number,
  front?: number,
): WallLayer {
  const layer = new WallLayer(paint, ox, oy, cell, seed);
  const segments = night.events.filter((e) => e.t === "segment").length;
  for (const e of night.events) layer.lay(e, segments, front);
  return layer;
}

/**
 * The wall's paint, laid one event at a time: the whole of a night at once (paintWall), or a turn's stroke as its
 * segment comes (docs/tech.md §6.3). Laid as it comes, a stroke is as fresh as the newest stroke of a whole night.
 */
export class WallLayer {
  readonly paint: Paint;
  readonly #ox: number;
  readonly #oy: number;
  readonly #cell: number;
  readonly #seed: number;
  /** The cells that are wall so far, and how many segments have been laid. */
  readonly #wall = new Uint8Array(W * H);
  #k = 0;

  constructor(paint: Paint, ox: number, oy: number, cell: number, seed: number) {
    this.paint = paint;
    this.#ox = ox;
    this.#oy = oy;
    this.#cell = cell;
    this.#seed = seed;
  }

  /** The field, in pixels: left, top, right, bottom. */
  get field(): Box {
    const ox = this.#ox,
      oy = this.#oy,
      cell = this.#cell;
    return [Math.round(ox), Math.round(oy), Math.round(ox + W * cell), Math.round(oy + H * cell)];
  }

  /**
   * The night is over and the wall closes it: one level stroke a row, edge to edge, each row the other way, as the
   * title's wall is laid. The stroke of row r is laid on turn SEALED + r, so the shader can lay them one after another.
   */
  seal(): void {
    const paint = this.paint,
      ox = this.#ox,
      oy = this.#oy,
      cell = this.#cell,
      seed = this.#seed;
    paint.clip = [ox, oy, ox + W * cell, oy + H * cell];
    for (let r = 0; r < H; r++) {
      const flip = r % 2 === 1,
        sd = seed + 6200 + r * 53;
      band(paint, {
        x: flip ? ox + W * cell + 14 : ox - 14,
        y: oy + (r + 0.5) * cell + (hash(r, 1, sd) - 0.5) * 6,
        d: flip ? 2 : 3,
        L: W * cell + 28,
        hw: cell * (0.5 + 0.02 * hash(r, 2, sd)),
        seed: sd,
        dryEnd: false,
        tail: 0,
        turn: SEALED + r,
      });
    }
    paint.clip = [0, 0, paint.w, paint.h];
  }

  /**
   * The box, in pixels, that laying these events can change: their cells and one cell around them, inside the field.
   * Null if they lay nothing.
   */
  reach(events: readonly Event[]): Box | null {
    const cells = events.flatMap((e) => {
      if (e.t === "segment") return e.segment.cells;
      return e.t === "seed" || (e.t === "taken" && e.how === "walled") ? [e.cell] : [];
    });
    if (cells.length === 0) return null;
    const xs = cells.map((c) => c % W),
      ys = cells.map((c) => (c / W) | 0);
    const ox = this.#ox,
      oy = this.#oy,
      cell = this.#cell;
    return [
      Math.round(ox + Math.max(0, Math.min(...xs) - 1) * cell),
      Math.round(oy + Math.max(0, Math.min(...ys) - 1) * cell),
      Math.round(ox + Math.min(W, Math.max(...xs) + 2) * cell),
      Math.round(oy + Math.min(H, Math.max(...ys) + 2) * cell),
    ];
  }

  /**
   * Lays one event's paint. `segments`: how many segments the night has in all, which sets how fresh this stroke is;
   * left out, the stroke is the newest. `front`: 0..1 if the last segment is still being laid.
   */
  lay(e: Event, segments?: number, front?: number): void {
    const paint = this.paint;
    paint.clip = [this.#ox, this.#oy, this.#ox + W * this.#cell, this.#oy + H * this.#cell];
    if (e.t === "seed") this.#laySeed(e.cell);
    if (e.t === "segment") this.#laySegment(e.segment, segments, front);
    if (e.t === "taken" && e.how === "walled") this.#thinOver(e.light, e.cell);
    paint.clip = [0, 0, paint.w, paint.h];
  }

  /** The middle of a cell, in pixels. */
  #X(c: number): number {
    return cellCentre(c, this.#ox, this.#oy, this.#cell).x;
  }
  #Y(c: number): number {
    return cellCentre(c, this.#ox, this.#oy, this.#cell).y;
  }

  /** A seed: one short stroke over its cell. */
  #laySeed(at: Cell): void {
    const paint = this.paint,
      cell = this.#cell,
      seed = this.#seed,
      wall = this.#wall;
    const sd = seed + 50 + at,
      d: Dir = hash(at, 1, sd) < 0.5 ? 3 : 1,
      [bx, by] = DIRS[d];
    band(paint, {
      x: this.#X(at) - bx * cell * 0.47,
      y: this.#Y(at) - by * cell * 0.47,
      d,
      L: cell * 0.94,
      hw: cell * 0.45,
      seed: sd,
      dryEnd: false,
      tail: 0,
      straight: true,
    });
    wall[at] = 1;
  }

  /** A segment: one stroke along its cells, and fresher the later it comes in the night. */
  #laySegment(segment: Segment, segments?: number, front?: number): void {
    const paint = this.paint,
      cell = this.#cell,
      seed = this.#seed,
      wall = this.#wall;
    const cells = segment.cells;
    const k = this.#k++,
      total = segments ?? k + 1,
      age = total - 1 - k,
      sd = seed + 1000 + k * 37;
    const [dx, dy] = DIRS[segment.dir];
    const first = cells[0] as Cell,
      last = cells.at(-1) as Cell;
    const nx = (last % W) + dx,
      ny = ((last / W) | 0) + dy;
    const open = nx >= 0 && ny >= 0 && nx < W && ny < H && !wall[ny * W + nx];
    // a stroke begins back inside the paint it grew from, but only if there is paint behind it
    const px0 = (first % W) - dx,
      py0 = ((first / W) | 0) - dy;
    const backed = px0 >= 0 && py0 >= 0 && px0 < W && py0 < H && wall[py0 * W + px0];
    const lead = cell * (backed ? 0.7 + 0.12 * hash(k, 1, sd) : 0.5);
    const stroke: Stroke = {
      x: this.#X(first) - dx * lead,
      y: this.#Y(first) - dy * lead,
      d: segment.dir,
      hw: cell * (0.5 - 0.045 - 0.03 * hash(k, 2, sd)),
      seed: sd,
      dryEnd: open,
      tail: cell * 0.18,
      young: fresh(age),
      turn: k + 1,
      // to the far edge of its last cell; into the paint beyond it if there is any, and no further if there is none
      L: lead + cell * (cells.length - 0.5) + (open ? cell * 0.03 * hash(k, 3, sd) : cell * 0.5),
    };
    if (dx) stroke.y += (hash(k, 4, sd) - 0.5) * cell * 0.04;
    else stroke.x += (hash(k, 4, sd) - 0.5) * cell * 0.04;
    if (front !== undefined && k === total - 1) stroke.front = front;
    band(paint, stroke);
    for (const c of cells) wall[c] = 1;
  }

  /** Where someone lies under the wall the paint is thin, and their light shows through it. */
  #thinOver(light: number, at: Cell): void {
    const paint = this.paint,
      ox = this.#ox,
      cell = this.#cell,
      seed = this.#seed;
    const cx = this.#X(at),
      cy = this.#Y(at);
    for (const [mx, my, deg, len, wid] of MARKS[light] as readonly Dab[]) {
      const a = (deg * Math.PI) / 180,
        ca = Math.cos(a),
        sa = Math.sin(a),
        r = (Math.hypot(len, wid) / 2) * cell + 6;
      const hx = ((Math.abs(ca) * len + Math.abs(sa) * wid) * cell) / 2,
        hy = ((Math.abs(sa) * len + Math.abs(ca) * wid) * cell) / 2;
      const [x0, y0, x1, y1] = paint.box(
        cx + mx * cell - r,
        cy + my * cell - r - cell * 0.5,
        cx + mx * cell + r,
        cy + my * cell + r + cell * 0.5,
      );
      for (let py = y0; py < y1; py++)
        for (let px = x0; px < x1; px++) {
          const rx = px + 0.5 - cx - mx * cell,
            ry = py + 0.5 - cy - my * cell;
          const u = Math.abs(rx * ca + ry * sa) - (len * cell) / 2,
            v = Math.abs(-rx * sa + ry * ca) - (wid * cell) / 2;
          const d = Math.max(u, v);
          let thin = smoothstep(5, -2, d) * (0.35 + 0.5 * vnoise(px / 2.2, py / 14, seed + light));
          if (Math.abs(rx) <= hx && Math.abs(ry) > hy) {
            // beyond the glyph, the paint thins in streaks along the screen's lines
            const li = Math.floor((px - ox) / (cell / COLS)),
              reach = cell * (0.08 + 0.4 * hash(li, 61, seed + light));
            thin = Math.max(thin, 0.5 * hash(li, 62, seed + light) * Math.exp(-(((Math.abs(ry) - hy) / reach) ** 2)));
          }
          const i = py * paint.w + px;
          paint.through[i] = Math.max(paint.through[i] as number, thin);
          paint.relief[i * 4 + 3] = Math.max(paint.relief[i * 4 + 3] as number, thin);
        }
    }
  }
}

/** A copy of one box of the paint: four bytes and four floats a texel, as the textures hold them. */
export function cut(paint: Paint, [x0, y0, x1, y1]: Readonly<Box>): { top: Uint8Array; relief: Float32Array } {
  const w = x1 - x0,
    h = y1 - y0;
  const top = new Uint8Array(w * h * 4),
    relief = new Float32Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const from = ((y0 + y) * paint.w + x0) * 4;
    top.set(paint.top.subarray(from, from + w * 4), y * w * 4);
    relief.set(paint.relief.subarray(from, from + w * 4), y * w * 4);
  }
  return { top, relief };
}

/**
 * One part of the title's wall: a level stroke across the whole screen, or one cut of the knife. The title is laid part
 * by part on the screen, so each part says what it changes and how to lay it.
 */
export type TitlePart =
  | { kind: "row"; row: number; y: number; flip: boolean; box: Box; lay: (paint: Paint) => void }
  | {
      kind: "cut";
      a: readonly [number, number];
      b: readonly [number, number];
      width: number;
      box: Box;
      lay: (paint: Paint) => void;
    };
/** The title's wall: level strokes from edge to edge, and the name cut through them, in order. */
export function titleParts(paint: Paint, ox: number, oy: number, cell: number): TitlePart[] {
  return [...titleRows(paint, oy, cell), ...titleCuts(paint, ox, oy, cell)];
}

/** The title's rows: the whole screen brushed over, a row of cells at a time, each the other way from the last. */
function titleRows(paint: Paint, oy: number, cell: number): TitlePart[] {
  const parts: TitlePart[] = [];
  const first = Math.floor(-oy / cell),
    last = Math.ceil((paint.h - oy) / cell) - 1;
  for (let r = first; r <= last; r++) {
    const flip = ((r % 2) + 2) % 2,
      sd = 6200 + r * 53;
    const stroke: Stroke = {
      x: flip ? paint.w + 14 : -14,
      y: oy + (r + 0.5) * cell + (hash(r, 1, sd) - 0.5) * 6,
      d: flip ? 2 : 3,
      L: paint.w + 28,
      hw: cell * (0.5 + 0.02 * hash(r, 2, sd)),
      seed: sd,
      dryEnd: false,
      tail: 0,
    };
    // the stroke's edges wander up to about 25 px beyond its half-width; its box allows for that and its pad
    const reach = stroke.hw + 48;
    parts.push({
      kind: "row",
      row: r,
      y: stroke.y,
      flip: flip === 1,
      box: paint.box(0, stroke.y - reach, paint.w, stroke.y + reach),
      lay: (to) => {
        band(to, stroke);
      },
    });
  }
  return parts;
}

/** The knife's cuts through the rows: the letters A, L, Y, N, each 1.5 cells wide, one straight cut at a time. */
function titleCuts(paint: Paint, ox: number, oy: number, cell: number): TitlePart[] {
  const parts: TitlePart[] = [];
  const X = (x: number): number => ox + x * cell,
    Y = (y: number): number => oy + y * cell;
  const y0 = 1.5,
    y1 = 4.5,
    ym = 3.1;
  // each letter is 1.5 cells wide: a, its middle c, and b
  const cuts: [number, number, number, number][] = [];
  let a = 0.75,
    c = a + 0.75,
    b = a + 1.5;
  cuts.push([a, y1, c, y0], [c, y0, b, y1], [a + 0.38, ym + 0.42, b - 0.38, ym + 0.42]); // A
  a = 2.75;
  b = a + 1.5;
  cuts.push([a + 0.2, y0, a + 0.2, y1], [a + 0.2, y1, b - 0.1, y1]); // L
  a = 4.75;
  c = a + 0.75;
  b = a + 1.5;
  cuts.push([a, y0, c, ym], [b, y0, c, ym], [c, ym, c, y1]); // Y
  a = 6.75;
  b = a + 1.5;
  cuts.push([a + 0.1, y1, a + 0.1, y0], [a + 0.1, y0, b - 0.1, y1], [b - 0.1, y1, b - 0.1, y0]); // N
  const width = cell * 0.27;
  cuts.forEach(([p, q, r, t], k) => {
    const ax = X(p),
      ay = Y(q),
      bx = X(r),
      by = Y(t);
    const pad = width + 14; // the cut, its ragged ends and the burr beside it
    parts.push({
      kind: "cut",
      a: [ax, ay],
      b: [bx, by],
      width,
      box: paint.box(Math.min(ax, bx) - pad, Math.min(ay, by) - pad, Math.max(ax, bx) + pad, Math.max(ay, by) + pad),
      lay: (to) => {
        scrape(to, ax, ay, bx, by, width, 6400 + k * 19);
      },
    });
  });
  return parts;
}

/** The whole title at once, as the reference draws it. */
export function titlePaint(paint: Paint, ox: number, oy: number, cell: number): void {
  for (const part of titleParts(paint, ox, oy, cell)) part.lay(paint);
}

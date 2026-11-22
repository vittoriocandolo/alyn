// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// The light: the network as brightness per display line.
// The build and the reference renderer (tools/reference) both run this file, so the look cannot drift.
import type { Event, Gate, Night, Segment } from "../core/types.ts";
import { C, COLS, DIRS, H, MARKS, ROWS, W } from "./data.ts";
import type { RGB } from "./data.ts";
import { cellCentre } from "./layout.ts";
import { fbm, hash, smoothstep, vnoise } from "./noise.ts";

/** Light per display line: one value across for each line, one down for each pixel. */
export class Lines {
  readonly w: number;
  readonly h: number;
  /** The field's top-left corner, in pixels. */
  readonly ox: number;
  readonly oy: number;
  /** One game cell, one display line and one line-cell, in pixels. */
  readonly cell: number;
  readonly p: number;
  readonly lh: number;
  /** The index of the leftmost line on the screen (the field's first line is 0), and how many there are. */
  readonly cmin: number;
  readonly nc: number;
  readonly data: Float32Array;

  constructor(w: number, h: number, ox: number, oy: number, cell: number) {
    this.w = w;
    this.h = h;
    this.ox = ox;
    this.oy = oy;
    this.cell = cell;
    this.p = cell / COLS;
    this.lh = cell / ROWS;
    this.cmin = Math.floor(-ox / this.p) - 1;
    this.nc = Math.ceil((w - ox) / this.p) + 1 - this.cmin;
    this.data = new Float32Array(this.nc * h * 3);
  }

  /** The centre of a line, in pixels. */
  xc(ci: number): number {
    return this.ox + (ci + 0.5) * this.p;
  }

  /** Light never simply replaces light: the brighter wins and the other adds a little. */
  put(ci: number, y: number, c: RGB, k = 1): void {
    if (y < 0 || y >= this.h || ci < this.cmin || ci >= this.cmin + this.nc) return;
    const d = this.data,
      i = (y * this.nc + ci - this.cmin) * 3;
    c.forEach((v, j) => {
      const a = d[i + j] as number,
        b = v * k;
      d[i + j] = Math.max(a, b) + 0.22 * Math.min(a, b);
    });
  }

  set(ci: number, y: number, c: RGB, k = 1): void {
    if (y < 0 || y >= this.h || ci < this.cmin || ci >= this.cmin + this.nc) return;
    const d = this.data,
      i = (y * this.nc + ci - this.cmin) * 3;
    d[i] = c[0] * k;
    d[i + 1] = c[1] * k;
    d[i + 2] = c[2] * k;
  }
}

export type NightLight = {
  /** The wall's light is drawn as it is under paint: whole, to the ends of its cells. */
  under?: boolean | undefined;
  /** The lift given to open ground (1.5 on the field; half that in a small frame). */
  net?: number | undefined;
  /** The last segment's lines are still burning at full, before the brush. */
  flare?: boolean | undefined;
};

type SegmentEvent = Extract<Event, { t: "segment" }>;

/** A night's light: open ground, the wall's own lines, burn-in, the taken, the traces, the lights. */
export function drawNight(lines: Lines, night: Night, seed: number, opts: NightLight = {}): void {
  drawGround(lines, night, seed, opts);
  drawMarks(lines, night, seed);
}

/**
 * The ground: everything in a night's light that changes only when the wall moves (docs/tech.md §6.2).
 * Open ground, the wall's own lines, the burn-in of slides, the taken.
 */
export function drawGround(lines: Lines, night: Night, seed: number, opts: NightLight = {}): void {
  openGround(lines, seed, opts);
  const segments = night.events.filter((e): e is SegmentEvent => e.t === "segment");
  const wall = new Uint8Array(W * H);
  const ticks = (id: number): number => night.lights.find((l) => l.id === id)?.ticks ?? 0;
  let slides = 0;
  for (const e of night.events) {
    if (e.t === "seed") {
      wall[e.cell] = 1;
      seedLight(lines, e.cell, seed, opts);
    }
    if (e.t === "slide") burnIn(lines, e, seed + 400 + slides++);
    if (e.t === "segment") {
      const k = segments.indexOf(e);
      segmentLight(lines, e.segment, k, segments.length, wall, seed, opts);
      for (const c of e.segment.cells) wall[c] = 1;
    }
    if (e.t === "taken") takenLight(lines, e, ticks(e.light), seed);
  }
}

/** The middle of a cell, in pixels. */
const centre = (lines: Lines, c: number): { x: number; y: number } => cellCentre(c, lines.ox, lines.oy, lines.cell);

/** Open ground: the network, barely lit. Its lines are not alike: each has its own strength, and one in six is cold. */
function openGround(lines: Lines, seed: number, opts: NightLight): void {
  const y0c = Math.round(lines.oy),
    y1c = Math.round(lines.oy + H * lines.cell);
  for (let ci = 0; ci < W * COLS; ci++) {
    const cold = hash(ci, 17, seed) < 0.17,
      lift = (0.5 + 1.3 * hash(ci, 18, seed) ** 2) * (opts.net ?? 1);
    for (let y = y0c; y < y1c; y++) {
      const n = 0.35 + 1.4 * fbm(ci / 10, y / 150, seed + 1, 3);
      if (cold) lines.set(ci, y, C.blue, 0.04 * n * lift);
      else
        lines.set(ci, y, [
          C.net[0] * n * lift,
          C.net[1] * lift,
          (C.net[2] + 0.008 * fbm(ci / 23, y / 60, seed + 2, 2)) * lift,
        ]);
    }
  }
}

/** The seed: drawn as ordinary wall light, no brighter than the rest. */
function seedLight(lines: Lines, at: number, seed: number, opts: NightLight): void {
  const { oy, cell } = lines;
  const sd = seed + 50 + at,
    top = Math.round(oy + ((at / W) | 0) * cell);
  for (let ci = (at % W) * COLS; ci < ((at % W) + 1) * COLS; ci++) {
    if (hash(ci, 11, sd) < 0.05) continue;
    const blue = hash(ci, 12, sd) < 0.17,
      gain = 0.55 + 0.9 * hash(ci, 13, sd),
      base = blue ? C.blue : C.red;
    for (let y = top; y < top + cell; y++) {
      const v = 0.7 * (opts.under ? 1.15 : 1) * gain * (0.55 + 0.9 * vnoise(ci * 3.3 + sd, y / 150, sd + 5));
      lines.put(ci, y, [base[0] * v * (blue ? 0.75 : 1), base[1] * v, base[2] * v * (blue ? 0.75 : 1)]);
    }
  }
}

/** A slide's burn-in: the afterimage a moving light leaves along its path. */
function burnIn(lines: Lines, e: Extract<Event, { t: "slide" }>, sd: number): void {
  const cell = lines.cell;
  const [dx, dy] = DIRS[e.dir];
  const from = centre(lines, e.from),
    to = centre(lines, e.to);
  let bx = to.x,
    by = to.y;
  if (e.out) {
    bx += dx * cell * 0.5;
    by += dy * cell * 0.5;
  }
  streak(lines, from.x, from.y, bx, by, cell * 0.16, C.trail, 0.016, 0.03, sd);
}

/**
 * A segment's lines, the `k`th of `count` in the night: they burn at 137% while it flares; once the paint is on they
 * settle near the wall's ordinary light. Where it ends in open ground the wall thins.
 */
function segmentLight(
  lines: Lines,
  segment: Segment,
  k: number,
  count: number,
  wall: Uint8Array,
  seed: number,
  opts: NightLight,
): void {
  const { oy, cell, lh } = lines;
  const cells = segment.cells;
  const age = count - 1 - k,
    sd = seed + 1000 + k * 37;
  const [dx, dy] = DIRS[segment.dir];
  const xs = cells.map((c) => c % W),
    ys = cells.map((c) => (c / W) | 0);
  const cx0 = Math.min(...xs),
    cx1 = Math.max(...xs),
    cy0 = Math.min(...ys),
    cy1 = Math.max(...ys);
  const last = cells.at(-1) ?? 0,
    nx = (last % W) + dx,
    ny = ((last / W) | 0) + dy;
  const open = nx >= 0 && ny >= 0 && nx < W && ny < H && !wall[ny * W + nx];
  const flare = opts.flare === true && k === count - 1;
  const heat = (0.62 + (flare ? 0.75 : 0.3 * Math.exp(-age / 2.2))) * (opts.under ? 1.15 : 1),
    young = Math.exp(-age / 1.4);
  // one row of the segment, a pixel or three high, burns brighter
  const tear = {
    y: oy + (cy0 + hash(0, 1, sd) * (cy1 - cy0 + 1)) * cell,
    h: 1 + 2 * hash(0, 2, sd),
    on: hash(0, 3, sd) < 0.55,
  };
  for (let ci = cx0 * COLS; ci < (cx1 + 1) * COLS; ci++) {
    // how far along the stroke this line is, 0..1
    const along = dx ? ((dx > 0 ? ci - cx0 * COLS : (cx1 + 1) * COLS - 1 - ci) + 0.5) / ((cx1 - cx0 + 1) * COLS) : 0.5;
    const endZone = dx && open && !opts.under ? smoothstep(1 - 0.3 / (cx1 - cx0 + 1), 1, along) : 0;
    if (hash(ci, 11, sd) < 0.05 + 0.75 * endZone) continue; // dark lines; the wall thins where it stops
    const blue = hash(ci, 12, sd) < 0.17;
    const gain = 0.55 + 0.9 * hash(ci, 13, sd);
    let top = oy + cy0 * cell - (hash(ci, 14, sd) ** 2.2 - 0.25) * 0.13 * cell,
      bot = oy + (cy1 + 1) * cell + (hash(ci, 15, sd) ** 2.2 - 0.25) * 0.13 * cell;
    if (dy && open && !opts.under) {
      const cut = hash(ci, 16, sd) ** 2 * 0.22 * cell;
      if (dy > 0) bot -= cut;
      else top += cut;
    }
    for (let y = Math.round(top); y < bot; y++) {
      const row = Math.floor(y / lh);
      let v = heat * gain * (0.55 + 0.9 * vnoise(ci * 3.3 + sd, y / 150, sd + 5));
      if (hash(ci, row, sd + 6) < 0.03) v *= 0.15;
      if (tear.on && Math.abs(y - tear.y) < tear.h) v *= 1.9;
      const base = blue ? C.blue : C.red,
        hot = flare ? Math.max(0, v - 1.0) + 0.75 * v : 0.5 * Math.max(0, v - 1.0) + 0.12 * young * v;
      lines.put(ci, y, [
        base[0] * v * (blue ? 0.75 : 1) + C.hot[0] * hot,
        base[1] * v + C.hot[1] * hot,
        base[2] * v * (blue ? 0.75 : 1) + C.hot[2] * hot,
      ]);
    }
  }
}

/**
 * The taken: one walled in shows under the paint, its light running up and down the lines it stood on, each line its
 * own length; one cut off drains where it stood.
 */
function takenLight(lines: Lines, e: Extract<Event, { t: "taken" }>, ticks: number, seed: number): void {
  const { oy, cell } = lines;
  const y0c = Math.round(oy),
    y1c = Math.round(oy + H * cell);
  const { x: cx, y: cy } = centre(lines, e.cell);
  if (e.how === "walled") {
    for (let ci = (e.cell % W) * COLS; ci < ((e.cell % W) + 1) * COLS; ci++) {
      const reach = cell * (0.22 + 0.55 * hash(ci, 51, seed + e.light)),
        k = 0.95 * (0.35 + 0.8 * hash(ci, 52, seed + e.light));
      for (let y = Math.max(y0c, Math.round(cy - cell)); y < Math.min(y1c, cy + cell); y++)
        lines.put(ci, y, C.taken, k * Math.exp(-(((y - cy) / reach) ** 2)));
    }
    drawGlyph(lines, cx, cy, e.light, C.takenUnder, 1.25, seed + 300 + e.light, { ticks });
  } else
    drawGlyph(lines, cx, cy, e.light, C.taken, 1.35, seed + 300 + e.light, {
      ticks,
      drain: 0.7,
      top: y0c,
    });
}

/** The marks: what is drawn over the ground, and may move every frame. The traces, then the lights on the field. */
export function drawMarks(lines: Lines, night: Night, seed: number): void {
  const { ox, oy, cell } = lines;
  // the wall's next two segments: a dim copy, then a sparse dotted one
  const [next, after] = night.traces;
  trace(lines, next, 1, 0.42, false, seed + 7000);
  trace(lines, after, 0.36, 0.5, true, seed + 8000);
  // lights on the field
  for (const l of night.lights)
    if (l.fate === "field" && l.at !== null) {
      const { x, y } = cellCentre(l.at, ox, oy, cell);
      drawGlyph(lines, x, y, l.id, C.white, 1.5, seed + 300 + l.id, { ticks: l.ticks });
    }
}

/** A faint run of light along a path: brighter towards its end. */
export function streak(
  lines: Lines,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  hw: number,
  colour: RGB,
  k0: number,
  k1: number,
  sd: number,
): void {
  const { ox, p } = lines;
  const horiz = Math.abs(bx - ax) > Math.abs(by - ay);
  const len = Math.hypot(bx - ax, by - ay);
  if (len < 1) return;
  const c0 = Math.floor((Math.min(ax, bx) - (horiz ? 0 : hw) - ox) / p),
    c1 = Math.ceil((Math.max(ax, bx) + (horiz ? 0 : hw) - ox) / p);
  for (let ci = c0; ci <= c1; ci++)
    for (let y = Math.floor(Math.min(ay, by) - (horiz ? hw : 0)); y <= Math.max(ay, by) + (horiz ? hw : 0); y++) {
      const t = horiz ? (lines.xc(ci) - ax) / (bx - ax) : (y - ay) / (by - ay);
      if (t < 0 || t > 1) continue;
      lines.put(ci, y, colour, (k0 + (k1 - k0) * t * t) * (0.5 + hash(ci, 4, sd)));
    }
}

/** A trace: the lines of a segment's cells, all of them and even (the next) or few and dotted (the one after). */
export function trace(
  lines: Lines,
  st: Segment | undefined,
  density: number,
  k: number,
  dotted: boolean,
  sd: number,
): void {
  if (!st) return;
  const { oy, cell, lh } = lines;
  const xs = st.cells.map((c) => c % W),
    ys = st.cells.map((c) => (c / W) | 0);
  for (let ci = Math.min(...xs) * COLS; ci < (Math.max(...xs) + 1) * COLS; ci++) {
    if (hash(ci, 21, sd) >= density) continue;
    for (let y = Math.round(oy + Math.min(...ys) * cell); y < oy + (Math.max(...ys) + 1) * cell; y++) {
      const row = Math.floor(y / lh + (ci & 1) * 0.5);
      if (dotted && (row + ci) % 3 !== 0) continue;
      lines.put(ci, y, C.trace, k * (dotted ? 0.6 + 0.7 * hash(ci, 22, sd) : 0.88 + 0.24 * hash(ci, 22, sd)));
    }
  }
}

/** The seed of the frame's own random details, and of the glyphs of the lights resting outside it. */
export const FRAME_SEED = 77;

/** Where a second, third… light through the same gate rests, in cells to one side of the first. */
const BESIDE = [0, 0.66, -0.66, 1.32, -1.32];

/** The edge of the field, the gates through it, and the lights that got out. */
export function drawFrame(lines: Lines, night: Night, seed = FRAME_SEED): void {
  const { ox, oy, cell, p } = lines;
  const y1 = oy + H * cell;
  const along = (g: Gate): number => (g.side < 2 ? g.cell % W : (g.cell / W) | 0); // a gate's place along its side
  const isGate = (side: number, i: number): boolean => night.gates.some((g) => g.side === side && along(g) === i);
  for (let ci = -1; ci <= W * COLS; ci++) {
    const gx = Math.floor(ci / COLS);
    for (let q = 0; q < 2; q++) {
      if (ci >= 0 && ci < W * COLS && !isGate(0, gx)) lines.put(ci, Math.round(oy) - 3 - q, C.edge);
      if (ci >= 0 && ci < W * COLS && !isGate(1, gx)) lines.put(ci, Math.round(y1) + 2 + q, C.edge);
    }
  }
  for (let y = Math.round(oy) - 4; y < y1 + 4; y++) {
    const gy = Math.floor((y - oy) / cell);
    if (!isGate(2, gy)) lines.put(-1, y, C.edge, 1.2);
    if (!isGate(3, gy)) lines.put(W * COLS, y, C.edge, 1.2);
  }
  // a gate: cold light running out of the field
  for (const g of night.gates) {
    const [dx, dy] = DIRS[g.side],
      gi = along(g);
    const depth = 0.6 * cell;
    if (dy)
      for (let ci = gi * COLS; ci < (gi + 1) * COLS; ci++) {
        if (hash(ci, 31, seed) < 0.25) continue;
        const len = depth * (0.45 + 0.75 * hash(ci, 32, seed));
        for (let q = 0; q < len; q++)
          lines.put(ci, Math.round(dy < 0 ? oy - 1 - q : y1 + q), C.gate, 1.1 * (1 - q / len) ** 1.3);
      }
    else
      for (let q = 0; q < depth / p; q++) {
        const ci = dx < 0 ? -1 - q : W * COLS + q;
        for (let y = Math.round(oy + gi * cell); y < oy + (gi + 1) * cell; y++) {
          if (hash(Math.floor(y / 3), 33, seed + q) < 0.3) continue;
          lines.put(
            ci,
            y,
            C.gate,
            1.1 * (1 - q / (depth / p)) ** 1.3 * (0.5 + hash(ci, Math.floor(y / lines.lh), seed)),
          );
        }
      }
  }
  for (const r of resting(night, ox, oy, cell))
    drawGlyph(lines, r.x, r.y, r.light, C.out, 1.0, seed + r.light, {
      ticks: night.lights.find((l) => l.id === r.light)?.ticks ?? 0,
    });
}

/** Where the lights that got out rest: beside the gate they left by. */
export function resting(night: Night, ox: number, oy: number, cell: number): { light: number; x: number; y: number }[] {
  const count = new Map<number, number>();
  const places: { light: number; x: number; y: number }[] = [];
  for (const e of night.events)
    if (e.t === "slide" && e.out) {
      const [dx, dy] = DIRS[e.dir];
      const k = count.get(e.to) ?? 0;
      count.set(e.to, k + 1);
      const edge = cellCentre(e.to, ox, oy, cell);
      const ex = edge.x + dx * cell * 0.5,
        ey = edge.y + dy * cell * 0.5;
      const rest = cell * 0.66,
        lat = (BESIDE[k] ?? 0) * cell;
      places.push({ light: e.light, x: ex + dx * rest - dy * lat, y: ey + dy * rest + dx * lat });
    }
  return places;
}

export type GlyphExtras = {
  /** One short line under the glyph for each night survived. */
  ticks?: number;
  /** How far, in cells, a taken light bleeds up its lines, and the row where that stops. */
  drain?: number;
  top?: number;
};

/** A glyph, drawn per display line: a line is either in it or not. */
export function drawGlyph(
  lines: Lines,
  cx: number,
  cy: number,
  type: number,
  colour: RGB,
  k: number,
  sd: number,
  o: GlyphExtras = {},
): void {
  const { ox, cell, p, lh } = lines;
  let foot = cy;
  for (const [dx, dy, deg, len, wid] of MARKS[type] ?? []) {
    const a = (deg * Math.PI) / 180,
      ca = Math.cos(a),
      sa = Math.sin(a),
      mx = cx + dx * cell,
      my = cy + dy * cell,
      L = len * cell,
      Wd = wid * cell;
    const r = Math.hypot(L, Wd) / 2 + 2;
    foot = Math.max(foot, my + (Math.abs(sa) * L + Math.abs(ca) * Wd) / 2);
    for (let ci = Math.floor((mx - r - ox) / p); ci <= Math.ceil((mx + r - ox) / p); ci++) {
      const rx = lines.xc(ci) - mx;
      let top: number | null = null;
      for (let y = Math.floor(my - r); y <= Math.ceil(my + r); y++) {
        const ry = y - my,
          u = rx * ca + ry * sa,
          v = -rx * sa + ry * ca;
        if (Math.abs(u) > L / 2 || Math.abs(v) > Wd / 2 + p * 0.35) continue;
        top ??= y;
        lines.put(ci, y, colour, k * (0.85 + 0.3 * hash(ci, Math.floor(y / lh), sd)));
      }
      if (o.drain && top !== null)
        for (let q = 1; q < o.drain * cell && top - q >= (o.top ?? 0); q++)
          lines.put(ci, top - q, colour, k * 0.55 * Math.exp(-q / (o.drain * cell * 0.35)) * (0.4 + hash(ci, 3, sd)));
    }
  }
  const n = o.ticks ?? 0,
    c0 = Math.round((cx - ox) / p - 0.5) - (n - 1);
  for (let j = 0; j < n; j++)
    for (let y = Math.round(foot + 0.06 * cell); y < foot + 0.13 * cell; y++) lines.put(c0 + 2 * j, y, colour, k * 0.8);
}

/** The title's light: the whole screen lit behind the wall, turning from red to magenta across it. */
export function titleLight(lines: Lines): void {
  const { ox, cell } = lines;
  for (let ci = lines.cmin; ci < lines.cmin + lines.nc; ci++) {
    if (hash(ci, 11, 3) < 0.05) continue;
    const blue = hash(ci, 12, 3) < 0.2,
      gain = 0.6 + 0.9 * hash(ci, 13, 3);
    const gx = (lines.xc(ci) - ox) / cell;
    // the light turns from red to magenta across the wall, in the lines themselves
    const tk = blue ? 0 : smoothstep(5.2, 8.6, gx);
    const base: RGB = blue
      ? C.blue
      : [
          C.red[0] + (C.taken[0] - C.red[0]) * tk,
          C.red[1] + (C.taken[1] - C.red[1]) * tk,
          C.red[2] + (C.taken[2] - C.red[2]) * tk,
        ];
    for (let y = 0; y < lines.h; y++) {
      const depth = (0.5 + 1.5 * fbm(ci / 16, y / 300, 5, 4) ** 1.4) * (0.8 + 0.6 * smoothstep(-1, 9, gx));
      let v = 1.9 * gain * depth * (0.5 + 0.9 * vnoise(ci * 3.3, y / 80, 6));
      if (hash(ci, Math.floor(y / lines.lh), 8) < 0.05) v *= 0.1;
      const hot = Math.max(0, v - 1.1) * 0.7;
      lines.put(ci, y, [
        base[0] * v * (blue ? 0.7 : 1) + C.hot[0] * hot,
        base[1] * v + C.hot[1] * hot,
        base[2] * v * (blue ? 0.7 : 1) + C.hot[2] * hot,
      ]);
    }
  }
}

// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// Reference renderer for ALYN: draws the fixtures in reference/fixtures with the game's own light and paint, through a
// lens on the CPU, and writes reference/images/*.png. No browser, no dependencies.
//   node tools/reference/render.ts            draw every reference image
//   node tools/reference/render.ts <name>     draw the reference images with this in their names
//   node tools/reference/render.ts golden     draw the one golden frame that is not a reference image (night 5)
// The golden test compares the build with reference/images/00-title.png and 01-night-3-in-progress.png directly.
import fs from "node:fs";
import { H, W } from "../../src/core/field.ts";
import { asNight } from "../../src/core/shape.ts";
import type { Night } from "../../src/core/types.ts";
import { C, COLS } from "../../src/screen/data.ts";
import { Lines, NET, SMALL_NET, drawFrame, drawGlyph, drawNight, titleLight } from "../../src/screen/light.ts";
import { Paint, paintWall, titlePaint } from "../../src/screen/paint.ts";
import { save } from "../png.ts";
import { compose, develop, fuse, tear } from "./lens.ts";

// ---------- fixtures ----------
// reference/fixtures holds one whole run as game states: the reference run, played once by the two-move planner. They
// are frozen: the reference images and the golden frames are drawn from them, so they never change unless the look is
// meant to.
const FIX = "reference/fixtures";
const load = (name: string): Night => asNight(JSON.parse(fs.readFileSync(`${FIX}/${name}.json`, "utf8")), name);

// ---------- one field: light, torn a little, with the paint over it ----------
type FieldOptions = {
  /** Draw the edge, the gates and the lights that are out (the default). */
  frame?: boolean;
  /** Lay this night's paint instead: a stroke not yet laid. */
  paint?: Night;
  /** How far the last stroke has come, 0..1. */
  front?: number;
  /** The last segment's lines are still burning at full. */
  flare?: boolean;
  /** The lift given to open ground: `NET` by default. */
  net?: number;
};
function field(
  w: number,
  h: number,
  ox: number,
  oy: number,
  cell: number,
  night: Night,
  seed: number,
  o: FieldOptions = {},
): Float32Array {
  const lines = new Lines(w, h, ox, oy, cell);
  drawNight(lines, night, seed, { net: o.net ?? NET, flare: o.flare === true });
  if (o.frame !== false) drawFrame(lines, night);
  const light = compose(lines);
  tear(light, w, Math.round(ox), Math.round(oy), Math.round(ox + W * cell), Math.round(oy + H * cell), seed + 9);
  const paint = new Paint(w, h);
  paintWall(paint, o.paint ?? night, ox, oy, cell, seed, o.front);
  return fuse(light, paint, 225, night.events.filter((e) => e.t === "segment").length);
}
// a finished night in small, for the column and for the end of a run
function small(
  img: Float32Array,
  SW: number,
  night: Night | null | undefined,
  seed: number,
  x0: number,
  y0: number,
  tw: number,
  th: number,
  lit = true,
): void {
  if (night) {
    const pc = 96,
      src = field(W * pc, H * pc, 0, 0, pc, night, seed, { frame: false, net: SMALL_NET }),
      f = (W * pc) / tw; // open ground at half strength, so the paint still reads at this size
    for (let y = 0; y < th; y++)
      for (let x = 0; x < tw; x++)
        for (let c = 0; c < 3; c++) {
          let v = 0,
            n = 0;
          for (let yy = Math.floor(y * f); yy < Math.floor((y + 1) * f); yy++)
            for (let xx = Math.floor(x * f); xx < Math.floor((x + 1) * f); xx++) {
              v += src[(yy * W * pc + xx) * 3 + c] ?? 0;
              n++;
            }
          img[((y0 + y) * SW + x0 + x) * 3 + c] = v / n;
        }
  }
  const k = night && lit ? 0.8 : 0.4;
  for (let x = -2; x < tw + 2; x++)
    for (const y of [-2, th + 1])
      for (let c = 0; c < 3; c++) img[((y0 + y) * SW + x0 + x) * 3 + c] = (C.edge[c] ?? 0) * k;
  for (let y = -2; y < th + 2; y++)
    for (const x of [-2, tw + 1])
      for (let c = 0; c < 3; c++) img[((y0 + y) * SW + x0 + x) * 3 + c] = (C.edge[c] ?? 0) * k;
}

// ---------- the screens ----------
// a night as the player sees it: the field, and this run's frames in a column to its left
function nightScreen(night: Night, earlier: readonly (Night | null)[]): Drawn {
  const SW = 1440,
    SH = 900,
    cell = Math.floor(Math.min(SH / 8.2, SW / 12.8) / COLS) * COLS;
  const left = Math.round((SW - 12.8 * cell) / 2),
    ox = left + Math.round(2.7 * cell),
    oy = Math.round((SH - H * cell) / 2);
  const img = field(SW, SH, ox, oy, cell, night, 4242);
  const tw = Math.round(1.1 * cell),
    th = Math.round((tw * 2) / 3),
    gapY = Math.round(0.35 * cell),
    ty0 = Math.round(oy + (H * cell - (5 * th + 4 * gapY)) / 2);
  for (let k = 0; k < 5; k++) small(img, SW, earlier[k], 9000 + k * 77, left, ty0 + k * (th + gapY), tw, th);
  return { w: SW, h: SH, lit: develop(img, SW, SH, 11) };
}
// one finished field, alone
function plate(night: Night): Drawn {
  const cell = 120,
    m = 60,
    w = W * cell + 2 * m,
    h = H * cell + 2 * m;
  return { w, h, lit: develop(field(w, h, m, m, cell, night, 5151), w, h, 12) };
}
// the end of a run: its five frames in a row, the survivors beneath
function runEnd(nights: readonly Night[], survivors: readonly number[]): Drawn {
  const SW = 1440,
    SH = 900,
    tw = 240,
    th = 160,
    gap = Math.round(0.12 * tw),
    x0 = Math.round((SW - 5 * tw - 4 * gap) / 2),
    y0 = 250,
    cell = 72;
  const lines = new Lines(SW, SH, 0, 0, cell);
  const gx0 = SW / 2 - ((survivors.length - 1) * cell * 1.3) / 2;
  survivors.forEach((id, k) =>
    drawGlyph(lines, gx0 + k * cell * 1.3, y0 + th + cell * 1.5, id, C.out, 1.0, 300 + id, {
      ticks: 5,
    }),
  );
  const img = compose(lines);
  for (let k = 0; k < 5; k++) small(img, SW, nights[k] ?? null, 9000 + k * 77, x0 + k * (tw + gap), y0, tw, th);
  return { w: SW, h: SH, lit: develop(img, SW, SH, 14) };
}
// a segment comes: announced, the lines flare, the brush half-way, laid
function segmentComes(night: Night): Drawn {
  const cell = 96,
    m = 24,
    w = W * cell + 2 * m,
    h = H * cell + 2 * m,
    pw = 5 * cell,
    ph = Math.round(3.4 * cell),
    gap = 12;
  const last = night.events.at(-1),
    before = night.events.slice(0, -1),
    next = night.traces[0];
  if (last?.t !== "segment" || next === undefined)
    throw new Error("the fixture must end on a segment, with a trace to come");
  const announced: Night = { ...night, events: before, traces: [last.segment, next] };
  const flaring: Night = { ...night, traces: [next] };
  const stages = [
    field(w, h, m, m, cell, announced, 5151),
    field(w, h, m, m, cell, flaring, 5151, { paint: announced, flare: true }),
    field(w, h, m, m, cell, flaring, 5151, { front: 0.55, flare: true }),
    field(w, h, m, m, cell, night, 5151),
  ].map((img) => develop(img, w, h, 12));
  const xs = last.segment.cells.map((c) => c % W),
    ys = last.segment.cells.map((c) => (c / W) | 0);
  const cx = m + ((Math.min(...xs) + Math.max(...xs) + 1) / 2) * cell,
    cy = m + ((Math.min(...ys) + Math.max(...ys) + 1) / 2) * cell;
  const sx = Math.round(Math.max(0, Math.min(w - pw, cx - pw / 2))),
    sy = Math.round(Math.max(0, Math.min(h - ph, cy - ph / 2)));
  const OW = 4 * pw + 3 * gap,
    out = new Float32Array(OW * ph * 3);
  stages.forEach((img, k) => {
    for (let y = 0; y < ph; y++)
      for (let x = 0; x < pw; x++)
        for (let c = 0; c < 3; c++)
          out[(y * OW + k * (pw + gap) + x) * 3 + c] = img[((sy + y) * w + sx + x) * 3 + c] ?? 0;
  });
  return { w: OW, h: ph, lit: out };
}

// the title: the whole screen is wall, and the name is cut through it to the light behind
function title(): Drawn {
  const SW = 1440,
    SH = 900,
    cell = Math.floor(Math.min(SH / 8.2, SW / 12.8) / COLS) * COLS;
  const ox = Math.round((SW - W * cell) / 2),
    oy = Math.round((SH - H * cell) / 2);
  const lines = new Lines(SW, SH, ox, oy, cell);
  titleLight(lines);
  const paint = new Paint(SW, SH);
  titlePaint(paint, ox, oy, cell);
  return { w: SW, h: SH, lit: develop(fuse(compose(lines), paint), SW, SH, 13, true) };
}
/** A picture drawn: its size, and its linear light, three floats to a pixel. */
export type Drawn = { w: number; h: number; lit: Float32Array };

/**
 * Every reference image, by its name in reference/images, and the one golden frame that is not one: each drawn on
 * asking, from the frozen fixtures. The test in tests/reference.test.ts draws them too and compares.
 */
export const PICTURES: Record<string, () => Drawn> = {
  "00-title": title,
  "01-night-3-in-progress": () => {
    const [n1, n2] = nights();
    return nightScreen(load("night-3-in-progress"), [n1, n2, null, null, null]);
  },
  "02-night-1-finished": () => plate(nights()[0]),
  "03-night-4-finished": () => plate(nights()[3]),
  "04-night-5-finished": () => plate(nights()[4]),
  "05-end-of-run": () => {
    const { survivors } = JSON.parse(fs.readFileSync(`${FIX}/run.json`, "utf8")) as {
      survivors: number[];
    };
    return runEnd(nights(), survivors);
  },
  "06-a-segment-comes": () => segmentComes(load("night-3-in-progress")),
};
export const GOLDEN: Record<string, () => Drawn> = {
  "night-5": () => {
    const [n1, n2, n3, n4, n5] = nights();
    return nightScreen(n5, [n1, n2, n3, n4, null]);
  },
};

/** The five finished nights of the reference run. */
function nights(): [Night, Night, Night, Night, Night] {
  const [n1, n2, n3, n4, n5] = [1, 2, 3, 4, 5].map((n) => load(`night-${n}`));
  if (!n1 || !n2 || !n3 || !n4 || !n5) throw new Error("five nights");
  return [n1, n2, n3, n4, n5];
}

if (import.meta.main) {
  const what = process.argv[2] ?? "all";
  const draw = (name: string, picture: () => Drawn, dir: string): void => {
    const { w, h, lit } = picture();
    save(name, w, h, lit, dir);
  };
  if (what === "golden")
    for (const [name, picture] of Object.entries(GOLDEN)) draw(name, picture, "tests/screen/golden");
  else {
    const wanted = Object.entries(PICTURES).filter(([name]) => what === "all" || name.includes(what));
    if (wanted.length === 0) throw new Error(`no reference image is called ${what}`);
    for (const [name, picture] of wanted) draw(name, picture, "reference/images");
  }
}

// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// Where things are on the screen.
import { COLS, H, W, display } from "./data.ts";

/** Everything the CPU draws is drawn as if a cell were this many pixels, and scaled to the screen by the GPU. */
export const REF = display.referenceCell;

export type Layout = {
  /** The drawing buffer, in device pixels. */
  w: number;
  h: number;
  /** One game cell: a multiple of 12, so that a display line is a whole number of pixels. */
  cell: number;
  /** The left edge of this run's column of frames. */
  left: number;
  /** The field's top-left corner. */
  ox: number;
  oy: number;
};

const cellFor = (w: number, h: number): number => Math.max(COLS, Math.floor(Math.min(h / 8.2, w / 12.8) / COLS) * COLS);

/** A night: the column, a gap, room for lights that are out, the field, room again. */
export function layout(w: number, h: number): Layout {
  const cell = cellFor(w, h);
  const left = Math.round((w - 12.8 * cell) / 2);
  return {
    w,
    h,
    cell,
    left,
    ox: left + Math.round(2.7 * cell),
    oy: Math.round((h - H * cell) / 2),
  };
}

/** The title: the field in the middle of the screen. */
export function titleLayout(w: number, h: number): Layout {
  const cell = cellFor(w, h);
  const ox = Math.round((w - W * cell) / 2);
  return { w, h, cell, left: ox, ox, oy: Math.round((h - H * cell) / 2) };
}

/** The end of a run: the survivors' glyphs are drawn at two thirds of a field cell. */
export function overLayout(w: number, h: number): Layout {
  const cell = Math.max(COLS, Math.round((cellFor(w, h) * 2) / 3 / COLS) * COLS);
  const ox = Math.round((w - W * cell) / 2);
  return { w, h, cell, left: ox, ox, oy: Math.round((h - H * cell) / 2) };
}

/** A finished night drawn alone, to be kept in small: the field and nothing round it, at the field's own size. */
export function smallLayout(w: number, h: number): Layout {
  const cell = cellFor(w, h);
  return { w: W * cell, h: H * cell, cell, left: 0, ox: 0, oy: 0 };
}

/** The middle of field cell `c`, in pixels, for a field whose top-left corner is (ox, oy). */
export function cellCentre(c: number, ox: number, oy: number, cell: number): { x: number; y: number } {
  return { x: ox + ((c % W) + 0.5) * cell, y: oy + (((c / W) | 0) + 0.5) * cell };
}

/** A box on the screen, in pixels from the top-left: left, top, right, bottom. */
export type Rect = readonly [number, number, number, number];

/** This run's frame for night `i` (0–4) in the column to the left of the field. */
export function columnSlot(w: number, h: number, i: number): Rect {
  const l = layout(w, h);
  const tw = Math.round(1.1 * l.cell),
    th = Math.round((tw * 2) / 3),
    gap = Math.round(0.35 * l.cell);
  const y = l.oy + Math.round((H * l.cell - (5 * th + 4 * gap)) / 2) + i * (th + gap);
  return [l.left, y, l.left + tw, y + th];
}

/**
 * The same frame in the row that ends a run: five frames 0.12 of a frame apart, centred, their tops at five eighteenths
 * of the screen so that the survivors can rest beneath. At 1440 × 900 a frame is 240 × 160.
 */
export function rowSlot(w: number, h: number, i: number): Rect {
  const cell = cellFor(w, h);
  const tw = Math.round((20 * cell) / 9),
    th = Math.round((tw * 2) / 3),
    gap = Math.round(0.12 * tw);
  const x = Math.round((w - 5 * tw - 4 * gap) / 2) + i * (tw + gap),
    y = Math.round((h * 5) / 18); // 250 of 900, as the reference has it
  return [x, y, x + tw, y + th];
}

/**
 * The record: one long row seen through the screen. The title is at its left end, from
 * 0 to the screen's width; then every earlier run, oldest first, its five frames at 60% of the end of a run's, level
 * with that row, a frame's width apart; then this run's screen, its field and column, so that the newest earlier run
 * stands a frame's width left of this run's column. Positions are in screen pixels along the row.
 */
export type Record = {
  /** One earlier run's frames: their width, height, the gap between them, and the width of the five. */
  frame: { w: number; h: number; gap: number; run: number };
  /** The top of the record's frames on the screen. */
  y: number;
  /** Where each earlier run begins along the row, oldest first. */
  runs: number[];
  /** Where this run's screen begins along the row. */
  field: number;
};

export function record(w: number, h: number, runs: number): Record {
  const [rx, ry, rx1, ry1] = rowSlot(w, h, 0);
  const fw = Math.round((rx1 - rx) * 0.6),
    fh = Math.round((fw * 2) / 3),
    gap = Math.round(0.12 * fw),
    run = 5 * fw + 4 * gap;
  const start = w + fw;
  const at = Array.from({ length: runs }, (_, k) => start + k * (run + fw));
  const end = runs === 0 ? w : (at[runs - 1] ?? start) + run + fw;
  const left = layout(w, h).left;
  return {
    frame: { w: fw, h: fh, gap, run },
    y: Math.round((ry + ry1) / 2 - fh / 2),
    runs: at,
    field: Math.max(w, end - left),
  };
}

/** Where the survivors' glyphs rest beneath the row, centred, in screen pixels. */
export function survivorPlaces(w: number, h: number, count: number): { x: number; y: number }[] {
  const at = overLayout(w, h),
    [, , , bottom] = rowSlot(w, h, 0);
  return Array.from({ length: count }, (_, k) => ({
    x: w / 2 + (k - (count - 1) / 2) * 1.3 * at.cell,
    y: bottom + 1.5 * at.cell,
  }));
}

/** The width of a frame's edge line, and of the dark between it and the picture: one pixel at 1440 × 900. */
export const edgeLine = (w: number, h: number): number => Math.max(1, Math.round(cellFor(w, h) / REF));

/** The same layout at the reference scale, where the CPU draws (or at another, for a picture seen small). */
export function atReference(l: Layout, scale = REF): Layout {
  const k = scale / l.cell;
  return {
    w: Math.round(l.w * k),
    h: Math.round(l.h * k),
    cell: scale,
    left: Math.round(l.left * k),
    ox: Math.round(l.ox * k),
    oy: Math.round(l.oy * k),
  };
}

/**
 * The drawing buffer for a window: device pixels, but never more than `most` of them: 2560 × 1600 (docs/tech.md §6.1),
 * or fewer on a device that cannot keep up (src/pace.ts).
 */
export function buffer(cssW: number, cssH: number, ratio: number, most = 2560 * 1600): { w: number; h: number } {
  const w = cssW * ratio,
    h = cssH * ratio;
  const k = Math.min(1, Math.sqrt(most / Math.max(1, w * h)));
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
}

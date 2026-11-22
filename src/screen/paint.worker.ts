// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// The paint and the ground light are drawn off the main thread, so neither ever costs a frame (docs/tech.md §6.2–6.3).
// The worker keeps the night's paint, and lays each new stroke onto it as its segment comes.
import type { Event, Night } from "../core/types.ts";
import { Lines, drawGround, drawMarks } from "./light.ts";
import { Paint, cut, paintWall, titleParts } from "./paint.ts";
import type { Box, WallLayer } from "./paint.ts";

/** The paint's size and the field's place in it, at the reference scale. */
export type Place = { w: number; h: number; ox: number; oy: number; cell: number };

export type PaintJob = { id: number } & (
  | ({ kind: "title" } & Place)
  /**
   * A night's paint, kept as `layer` for the strokes to come (0: the field; 1: an old night being watched again).
   * `keep: false` paints it without keeping it: a finished night, in small.
   */
  | ({ kind: "night"; night: Night; seed: number; keep?: boolean; layer?: number } & Place)
  /** Lay these events (a segment or a seed, and those it walls in) onto the night kept as `layer`. */
  | { kind: "lay"; events: Event[]; layer?: number }
  /** The night is over: close the whole field over the night kept as `layer`. */
  | { kind: "seal"; layer?: number }
  /**
   * The ground light of this view of a night. A finished night drawn in small has its marks in it too, and its open
   * ground at `net` (half strength, so that the paint still reads at that size).
   */
  | ({
      kind: "ground";
      key: string;
      night: Night;
      seed: number;
      flare: boolean;
      net?: number;
      marks?: boolean;
    } & Place)
);

export type PaintDone = { id: number } & (
  | { kind: "paint"; w: number; h: number; top: Uint8Array; relief: Float32Array }
  | {
      kind: "lay";
      box: Box;
      before: { top: Uint8Array; relief: Float32Array };
      after: { top: Uint8Array; relief: Float32Array };
    }
  | { kind: "ground"; key: string; light: Float32Array }
  /**
   * One part of the title, just laid: a row of the wall or a cut of the knife, the box it changed, and that box before
   * and after. The title's bare paint comes first, as a "paint" answer; then its parts, in order.
   */
  | {
      kind: "part";
      index: number;
      count: number;
      part:
        | { kind: "row"; row: number; flip: boolean }
        | {
            kind: "cut";
            a: readonly [number, number];
            b: readonly [number, number];
            width: number;
          };
      box: Box;
      before: { top: Uint8Array; relief: Float32Array };
      after: { top: Uint8Array; relief: Float32Array };
    }
);

/** Each field's paint, kept for the strokes still to be laid on it: the field's, and an old night's being watched. */
const kept = new Map<number, WallLayer>();

/**
 * The paint kept as `layer`. A stage asks to lay strokes only on a night it asked to be kept first, and the worker
 * answers in order: a layer that was not kept is an error, and the screen stops on it (Screen's `failed`).
 */
function keptAs(layer = 0): WallLayer {
  const found = kept.get(layer);
  if (found === undefined) throw new Error(`no night's paint is kept as layer ${layer}`);
  return found;
}

const union = (a: Box | null, b: Box | null): Box | null =>
  a === null
    ? b
    : b === null
      ? a
      : [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];

addEventListener("message", (event: MessageEvent<PaintJob>) => {
  const job = event.data;
  switch (job.kind) {
    case "title":
      return paintTitle(job);
    case "night":
      return paintNight(job);
    case "lay":
      return layStrokes(job);
    case "seal":
      return sealField(job);
    case "ground":
      return drawLight(job);
  }
});

type Job<K extends PaintJob["kind"]> = Extract<PaintJob, { kind: K }>;

/** Sends an answer, handing over its buffers rather than copying them. */
function send(done: PaintDone, buffers: ArrayBufferLike[]): void {
  postMessage(done, { transfer: buffers as ArrayBuffer[] });
}

/** The paint of a box, before and after something is laid in it. */
function changed(id: number, paint: Paint, box: Box, lay: () => void): void {
  const before = cut(paint, box);
  lay();
  const after = cut(paint, box);
  send({ id, kind: "lay", box, before, after }, [
    before.top.buffer,
    before.relief.buffer,
    after.top.buffer,
    after.relief.buffer,
  ]);
}

/**
 * The title: the bare screen at once, so that the title can be laid on the screen as it is painted here;
 * then each part, its row or its cut, with the paint before and after it.
 */
function paintTitle(job: Job<"title">): void {
  const paint = new Paint(job.w, job.h);
  // (the nights kept are left alone: a field made before its title, as a screen made anew parks it, still lays on its
  // own)
  const top = paint.top.slice(),
    relief = paint.relief.slice();
  send({ id: job.id, kind: "paint", w: job.w, h: job.h, top, relief }, [top.buffer, relief.buffer]);
  const parts = titleParts(paint, job.ox, job.oy, job.cell);
  parts.forEach((p, index) => {
    const before = cut(paint, p.box);
    p.lay(paint);
    const after = cut(paint, p.box);
    const part =
      p.kind === "row"
        ? { kind: "row" as const, row: p.row, flip: p.flip }
        : { kind: "cut" as const, a: p.a, b: p.b, width: p.width };
    send({ id: job.id, kind: "part", index, count: parts.length, part, box: p.box, before, after }, [
      before.top.buffer,
      before.relief.buffer,
      after.top.buffer,
      after.relief.buffer,
    ]);
  });
}

/** A night's whole wall, kept (if asked) for the strokes still to come. */
function paintNight(job: Job<"night">): void {
  const paint = new Paint(job.w, job.h);
  const layer = paintWall(paint, job.night, job.ox, job.oy, job.cell, job.seed);
  if (job.keep !== false) kept.set(job.layer ?? 0, layer);
  const top = paint.top.slice(),
    relief = paint.relief.slice();
  send({ id: job.id, kind: "paint", w: job.w, h: job.h, top, relief }, [top.buffer, relief.buffer]);
}

/** A turn's strokes, laid on the kept wall: the box they change, before and after. */
function layStrokes(job: Job<"lay">): void {
  const layer = keptAs(job.layer);
  const box = job.events.map((e) => layer.reach(e)).reduce(union, null);
  if (box === null) throw new Error("strokes asked for with nothing in them to lay");
  changed(job.id, layer.paint, box, () => {
    for (const e of job.events) layer.lay(e);
  });
}

/** The strokes that close a finished field, laid on the kept wall. */
function sealField(job: Job<"seal">): void {
  const layer = keptAs(job.layer);
  changed(job.id, layer.paint, layer.field, () => {
    layer.seal();
  });
}

/** A night's ground light at one moment of a turn (and, for a picture, its marks). */
function drawLight(job: Job<"ground">): void {
  const lines = new Lines(job.w, job.h, job.ox, job.oy, job.cell);
  drawGround(lines, job.night, job.seed, { under: true, net: job.net ?? 1.5, flare: job.flare });
  if (job.marks === true) drawMarks(lines, job.night, job.seed);
  send({ id: job.id, kind: "ground", key: job.key, light: lines.data }, [lines.data.buffer]);
}

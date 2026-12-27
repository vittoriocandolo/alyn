// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// A stage: everything on the screen for one scene (docs/tech.md §6). Its light and paint on the GPU, the worker's
// answers as they come, the strokes laid as their brushes start, and, for a night, the turn being played. The field in
// play is a stage; so is a finished night drawn small, and an old night being watched again.
import type { Event, Night } from "../core/types.ts";
import type { Cue } from "../director/director.ts";
import { SEALING, progress } from "../director/director.ts";
import { PULSE, C, H, W } from "./data.ts";
import { drop, texture, update } from "./gl.ts";
import type { GL, Target, Texture } from "./gl.ts";
import { REF, atReference, layout, overLayout, smallLayout, survivorPlaces, titleLayout } from "./layout.ts";
import type { Layout } from "./layout.ts";
import { Lines, drawGlyph, titleLight } from "./light.ts";
import { NO_HAND, drawLive } from "./marks.ts";
import type { Hand, Living, Origins } from "./marks.ts";
import { hash } from "./noise.ts";
import { DRY } from "./paint.ts";
import type { Box } from "./paint.ts";
import type { PaintDone, PaintJob, Place } from "./paint.worker.ts";
import { viewOf } from "./view.ts";

/** A finished night of this run, to be shown in small: the night as it ended, and its picture's seed. */
export type Kept = { night: Night; seed: number };

/** Each night's key, made once: it is asked for every frame the record shows the night. */
const keys = new WeakMap<Night, string>();

/**
 * What makes a finished night's picture the one it is: the night itself (its wall and every event, hashed) and the seed
 * of its look. Two different nights never share a picture, even where their look seeds meet (there are 9,000).
 */
export function nightKey(kept: Kept): string {
  let key = keys.get(kept.night);
  if (key === undefined) {
    let h = 2166136261;
    const text = kept.night.wall + JSON.stringify(kept.night.events);
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
    key = `${kept.night.n}/${(h >>> 0).toString(36)}`;
    keys.set(kept.night, key);
  }
  return `${key}/${kept.seed}`;
}

/**
 * What the screen can show. `seed` is the picture's seed: it settles every random detail of the look. `frames` are this
 * run's finished nights: a column beside the field, or the row that ends a run, with the lights that came through
 * beneath it.
 */
export type Scene =
  /** `entrance`: the wall is laid on the screen, row by row, and the name cut through it. */
  | { kind: "title"; entrance?: boolean }
  | { kind: "night"; night: Night; seed: number; frames: readonly Kept[] }
  | { kind: "over"; frames: readonly Kept[]; survivors: readonly { id: number; ticks: number }[] };

const NO_TEARS = Array.from({ length: 16 }, () => 0);
/** A record picture's cell on the GPU, and the scale its light and paint are drawn at (a multiple of 12). */
export const RECORD_CELL = 60;
export const RECORD_REF = 48;
/**
 * The title being laid: a short pause on black; the rows brushed on, one after another, alternating, the light coming
 * on behind each; then the knife, one cut at a time. Seconds.
 */
export const ENTRANCE = {
  dark: 0.25,
  rowGap: 0.13,
  row: 0.55,
  cutGap: 0.035,
  cut: 0.05, // and this for each cell of the cut's length
  cutCell: 0.022,
} as const;

type TitlePart = PaintDone & { kind: "part" };

/** A title stage's paint, as it comes from the worker part by part, and how far it has been laid. */
type Title = {
  entrance: boolean;
  parts: TitlePart[];
  /** The first frame each part was there to be laid. */
  seen: number[];
  next: number;
  count: number | null;
  /** When each row's brush set off, by row. */
  rows: Map<number, number>;
  first: number | null;
  t0: number | null;
  last: number;
  knife: {
    a: readonly [number, number];
    b: readonly [number, number];
    width: number;
    at: number;
    dur: number;
  } | null;
};

/** Open ground in a small frame is lit at half the field's strength, so that its paint still reads. */
const SMALL_NET = 0.75;

const NO_PULSE = Array.from({ length: 20 }, () => 0);
/** Old paint closes over this long after each segment comes. */
const CLOSING = 0.6;
/** No brush: the shader's front is beyond the end of every stroke. */
const NO_BRUSH = [2, 0, 0, 1] as const;

/** A night being played: how it was, what the turn did, how it is now, and when each thing shows. */
type Field = {
  before: Night;
  events: Event[];
  after: Night;
  cues: Cue[];
  seed: number;
  /** For each event that lays paint (a seed or a segment), the turn its stroke is laid on. */
  laidOn: Map<number, number>;
};

type Laid = { box: Box; before: PaintDone & { kind: "lay" }; applied: boolean };

/**
 * A finished night in small (docs/tech.md §6.5). It is drawn once, through the same passes as the field, by a stage of
 * its own; the stage is let go as soon as the picture is made, and the picture kept, with its smaller sizes, until no
 * scene shows it.
 */
export type Picture = { key: string; kept: Kept; stage: Stage | null; image: Target | null };
/** A picture for this run's column (drawn at the field's size), or for the record (smaller, and cheaper to paint). */
export type Small = false | "column" | "record" | "replay";
/** The paint the worker keeps for a stage's strokes: the field's, or an old night's being watched again. */
const layerOf = (small: Small): number => (small === "replay" ? 1 : 0);
type Brush = readonly [number, number, number, number];

/** A stage's paint on the GPU. Null until the worker has painted it. */
export type StagePaint = {
  top: Texture | null;
  relief: Texture | null;
  /** The paint as it was, in the box (`oldBox`) that the stroke being laid changes: what is ahead of its brush. */
  oldTop: Texture | null;
  oldRelief: Texture | null;
  oldBox: Box;
  brush: Brush;
};

/** The turn the paint is shown at (`now`): moving from `from` to `to`, from the time `at`, over CLOSING seconds. */
export type Age = { now: number; from: number; to: number; at: number };

/** A stage's ground lights, by key (`state`), for the turn being played. */
export type Lit = {
  grounds: Map<string, Float32Array>;
  asked: Set<string>;
  /** The key of the ground on the screen now. */
  shown: string | null;
};

/** A turn's strokes: each one's paint, by its turn and event (`${turn}:${event}`), and the job that asked for it. */
export type Strokes = { laid: Map<string, Laid>; byJob: Map<number, string> };

/**
 * Everything on the screen for one scene: its light and paint on the GPU, and, for a night, the turn being played. Two
 * stages are alive at once only while one field gives way to the next.
 */
export type Stage = {
  scene: Scene;
  at: Layout;
  ref: Layout;
  light: Texture;
  cmin: number;
  /**
   * The paint on the GPU (docs/tech.md §6.3): as it is, as it was in the box a stroke being laid changes, and the
   * brush.
   */
  paint: StagePaint;
  tears: number[];
  pulse: number[];
  field: Field | null;
  live: Lines | null;
  /** The ground light of each moment of the turn (docs/tech.md §6.2): kept, asked for, and the one shown. */
  lit: Lit;
  /** The turn's strokes: each one's paint once the worker has laid it, and which job asked for which. */
  strokes: Strokes;
  turns: number;
  /** The turn the paint is shown at: it moves from one segment to the next over CLOSING seconds. */
  age: Age;
  redraw: boolean;
  /** The worker's answers that belong to this stage. */
  jobs: Set<number>;
  /** Settles when its paint and its light are on the screen, or when it is let go of before that (`abandon`). */
  ready: Promise<void>;
  settle: () => void;
  abandon: () => void;
  /** Those who cross into this field from the last one. */
  origins: Origins;
  /** The pictures of this run's finished nights, in order; and, for the night on the field, its own once it is over. */
  frames: Picture[];
  leaving: Picture | null;
  /** When this stage came on the screen. */
  onAt: number;
  /** A finished night drawn alone, to be kept in small. */
  small: Small;
  /** For the title: its paint coming part by part. */
  title: Title | null;
  /** The strokes that close this field once its night is over: asked for when it ends, laid when they are wanted. */
  seal: {
    job: number;
    laid: Laid | null;
    from: number | null;
    started: number | null;
    done: ((end: number) => void)[];
  } | null;
};

/** What a stage needs of the screen it is on: its context, whether motion is reduced, the worker, and the pictures. */
export type Studio = {
  readonly gl: GL;
  readonly reduced: boolean;
  /** Sends a job to the paint worker for this stage; its number. */
  post(stage: Stage, job: PaintJob): number;
  /** The picture of a finished night: the one already kept, or a new one, asked for now. */
  picture(kept: Kept, small?: Exclude<Small, false>): Picture;
};

/** A stage for a scene; `small`: a finished night alone, drawn once to be kept as a picture. */
export function makeStage(studio: Studio, scene: Scene, small: Small, w: number, h: number): Stage {
  const { at, ref } = placeOf(scene, small, w, h);
  const lines = firstLight(scene, at, ref, w, h);
  const stage = freshStage(studio, scene, small, at, ref, lines);
  if (scene.kind === "title" && scene.entrance === true && !studio.reduced) bareScreen(studio.gl, stage);
  if (scene.kind === "over") nothingPainted(studio.gl, stage);
  else askPaint(studio, stage, scene, small);
  return stage;
}

/** Where a stage is drawn on the screen, and at the reference scale its light and paint are made at. */
function placeOf(scene: Scene, small: Small, w: number, h: number): { at: Layout; ref: Layout } {
  const recordSize = small === "record" || small === "replay";
  const at = recordSize
    ? { w: W * RECORD_CELL, h: H * RECORD_CELL, cell: RECORD_CELL, left: 0, ox: 0, oy: 0 }
    : small
      ? smallLayout(w, h)
      : scene.kind === "title"
        ? titleLayout(w, h)
        : scene.kind === "over"
          ? overLayout(w, h)
          : layout(w, h);
  // a record picture is painted at less than the reference scale: it is seen a third as large as a column's
  return { at, ref: atReference(at, recordSize ? RECORD_REF : REF) };
}

/** The light: the title's and the end of a run's are drawn here, once; a night's ground comes from the worker. */
function firstLight(scene: Scene, at: Layout, ref: Layout, w: number, h: number): Lines {
  const lines = new Lines(ref.w, ref.h, ref.ox, ref.oy, ref.cell);
  if (scene.kind === "title") titleLight(lines);
  if (scene.kind === "over") {
    // the lights that came through, in cold white, each with its ticks
    const k = ref.cell / at.cell;
    survivorPlaces(w, h, scene.survivors.length).forEach((p, i) => {
      const l = scene.survivors[i];
      if (l) drawGlyph(lines, p.x * k, p.y * k, l.id, C.out, 1.0, 300 + l.id, { ticks: l.ticks });
    });
  }
  return lines;
}

/**
 * When a stage is ready: a night once its paint and its ground have come, the title once its paint has, the end of a
 * run at once. `settle` is called as each comes.
 */
function readiness(scene: Scene): Pick<Stage, "ready" | "settle" | "abandon"> {
  const { promise, resolve } = Promise.withResolvers<void>();
  let pending = scene.kind === "night" ? 2 : 1;
  return {
    ready: promise,
    settle: () => {
      if (--pending === 0) resolve();
    },
    abandon: resolve,
  };
}

/** A stage as it starts: its light on the GPU, no paint yet, nothing played. */
function freshStage(studio: Studio, scene: Scene, small: Small, at: Layout, ref: Layout, lines: Lines): Stage {
  // a title has no wet paint
  const turn = scene.kind === "night" ? scene.night.events.filter((e) => e.t === "segment").length : DRY;
  return {
    scene,
    at,
    ref,
    light: texture(studio.gl, lines.nc, lines.h, "rgb16f", lines.data, false),
    cmin: lines.cmin,
    paint: {
      top: null,
      relief: null,
      oldTop: null,
      oldRelief: null,
      oldBox: [0, 0, 0, 0],
      brush: NO_BRUSH,
    },
    tears: scene.kind === "night" && !studio.reduced ? tears(ref, scene.seed + 9) : NO_TEARS,
    pulse: NO_PULSE,
    field: fieldOf(scene),
    live: scene.kind === "night" ? lines : null,
    lit: { grounds: new Map(), asked: new Set(), shown: null },
    strokes: { laid: new Map(), byJob: new Map() },
    turns: 0,
    age: { now: turn, from: turn, to: turn, at: 0 },
    redraw: true,
    jobs: new Set(),
    ...readiness(scene),
    origins: new Map(),
    frames: scene.kind === "title" ? [] : scene.frames.map((kept) => studio.picture(kept)),
    leaving: null,
    onAt: Infinity,
    seal: null,
    small,
    title: scene.kind === "title" ? titleOf(scene.entrance === true && !studio.reduced) : null,
  };
}

/** A night's field at rest: nothing played on it yet. */
function fieldOf(scene: Scene): Field | null {
  if (scene.kind !== "night") return null;
  return {
    before: scene.night,
    events: [],
    after: scene.night,
    cues: [],
    seed: scene.seed,
    laidOn: new Map(),
  };
}

/** A title's paint, before any of it has come. */
function titleOf(entrance: boolean): Title {
  return {
    entrance,
    parts: [],
    seen: [],
    next: 0,
    count: null,
    rows: new Map(),
    first: null,
    t0: null,
    last: 0,
    knife: null,
  };
}

/**
 * A title laid on the screen starts on bare screen, made here so that drawing starts at once, with fresh paint, which
 * dulls once it is all laid.
 */
function bareScreen(gl: GL, stage: Stage): void {
  const { ref } = stage;
  stage.age.now = stage.age.from = stage.age.to = 0;
  const bare = new Uint8Array(ref.w * ref.h * 4);
  for (let i = 0; i < bare.length; i += 4) bare[i] = 255;
  stage.paint.top = texture(gl, ref.w, ref.h, "rgba8", bare, true);
  stage.paint.relief = texture(gl, ref.w, ref.h, "rgba16f", new Float32Array(ref.w * ref.h * 4), true);
  stage.settle();
}

/** Nothing is painted at the end of a run: one texel of bare screen stands for all of it. */
function nothingPainted(gl: GL, stage: Stage): void {
  stage.paint.top = texture(gl, 1, 1, "rgba8", new Uint8Array([255, 0, 0, 0]), false);
  stage.paint.relief = texture(gl, 1, 1, "rgba16f", new Float32Array(4), false);
  stage.settle();
}

/** The paint, asked of the worker, and the night's ground light; and a finished night's picture, if it is wanted. */
function askPaint(studio: Studio, stage: Stage, scene: Scene, small: Small): void {
  const { ref } = stage;
  const place: Place = { w: ref.w, h: ref.h, ox: ref.ox, oy: ref.oy, cell: ref.cell };
  studio.post(
    stage,
    scene.kind === "night"
      ? {
          id: 0,
          kind: "night",
          night: scene.night,
          seed: scene.seed,
          keep: !small || small === "replay",
          layer: layerOf(small),
          ...place,
        }
      : { id: 0, kind: "title", ...place },
  );
  if (scene.kind !== "night") return;
  ask(studio, stage, scene.night, state(stage, 0).key, false);
  // a night shown once it is over (a run resumed between nights) will be closed soon: its picture is wanted then
  if (!small && scene.night.events.some((e) => e.t === "night-end"))
    stage.leaving = studio.picture({ night: scene.night, seed: scene.seed });
}

export function askSeal(studio: Studio, stage: Stage): NonNullable<Stage["seal"]> {
  return {
    job: studio.post(stage, { id: 0, kind: "seal", layer: layerOf(stage.small) }),
    laid: null,
    from: null,
    started: null,
    done: [],
  };
}

export function ask(studio: Studio, stage: Stage, night: Night, key: string, flare: boolean): void {
  const field = stage.field;
  if (field === null) return;
  stage.lit.asked.add(key);
  const ref = stage.ref;
  studio.post(stage, {
    id: 0,
    kind: "ground",
    key,
    night,
    seed: field.seed,
    flare,
    // a picture's marks are part of its ground; an old night watched again draws its own, moving
    ...(stage.small ? { net: SMALL_NET, marks: stage.small !== "replay" } : {}),
    w: ref.w,
    h: ref.h,
    ox: ref.ox,
    oy: ref.oy,
    cell: ref.cell,
  });
}

/** A box of a stage's paint replaced from the CPU. */
export function patch(gl: GL, stage: Stage, box: Box, paint: { top: Uint8Array; relief: Float32Array }): void {
  if (stage.paint.top === null || stage.paint.relief === null) return;
  const [x0, y0, x1, y1] = box;
  update(gl, stage.paint.top, x0, y0, x1 - x0, y1 - y0, paint.top);
  update(gl, stage.paint.relief, x0, y0, x1 - x0, y1 - y0, paint.relief);
}

/**
 * The title, laid on the screen: each part goes on when its moment has come and the worker has painted it, whichever is
 * later. A row's paint goes on whole, and the light behind it is let through as its brush passes;
 * a cut's paint goes on whole too, with the paint as it was kept for what is still ahead of the knife.
 */
export function layTitle(gl: GL, stage: Stage, time: number): void {
  const t = stage.title;
  if (t === null || !t.entrance || stage.paint.top === null) return;
  t.t0 ??= time;
  t.parts.forEach((_, i) => {
    t.seen[i] ??= time;
  });
  for (;;) {
    const part = t.parts[t.next];
    if (part === undefined) break;
    const p = part.part;
    const due =
      p.kind === "row"
        ? t.next === 0
          ? t.t0 + ENTRANCE.dark
          : t.last + ENTRANCE.rowGap
        : (t.knife ? t.knife.at + t.knife.dur : t.last + ENTRANCE.row) + ENTRANCE.cutGap;
    if (time < due) break;
    // a part sets off when it is due, or, if the worker was late with it, when it came: a slow frame never delays it
    const at = Math.max(due, t.seen[t.next] ?? time);
    if (p.kind === "row") {
      patch(gl, stage, part.box, part.after);
      t.rows.set(p.row, at);
      t.first ??= p.row;
    } else {
      const [x0, y0, x1, y1] = part.box;
      drop(gl, stage.paint.oldTop, stage.paint.oldRelief);
      stage.paint.oldTop = texture(gl, x1 - x0, y1 - y0, "rgba8", part.before.top, true);
      stage.paint.oldRelief = texture(gl, x1 - x0, y1 - y0, "rgba16f", part.before.relief, true);
      stage.paint.oldBox = part.box;
      patch(gl, stage, part.box, part.after);
      const cells = Math.hypot(p.b[0] - p.a[0], p.b[1] - p.a[1]) / stage.ref.cell;
      t.knife = {
        a: p.a,
        b: p.b,
        width: p.width,
        at,
        dur: ENTRANCE.cut + ENTRANCE.cutCell * cells,
      };
    }
    t.last = at;
    t.next++;
  }
  // all of it laid and the last cut made: the title is at rest, and its paint dulls as fresh paint does
  const knifeDone = t.knife === null || time >= t.knife.at + t.knife.dur;
  if (t.count !== null && t.next === t.count && knifeDone) {
    t.entrance = false;
    t.knife = null;
    stage.age.from = stage.age.now;
    stage.age.to = DRY;
    stage.age.at = time;
  }
}

/** A stroke's paint goes on the screen as its brush starts; what it covers is kept, for the brush to reveal. */
export function lay(studio: Studio, stage: Stage, time: number): void {
  layTitle(studio.gl, stage, time);
  const field = stage.field;
  if (field === null) return;
  stage.paint.brush = NO_BRUSH;
  for (const cue of field.cues) {
    if (cue.kind !== "brush" || time < cue.at) continue;
    const laid = stage.strokes.laid.get(`${stage.turns}:${cue.e}`);
    if (laid === undefined || !apply(studio.gl, stage, laid)) continue;
    const p = progress(cue, time);
    if (p === null) continue;
    const across = cue.segment.dir >= 2 ? 1 : 0;
    if (studio.reduced) continue; // a stroke appears whole
    stage.paint.brush = [p, field.laidOn.get(cue.e) ?? 0, across, (cue.segment.cells.length + 0.7) * REF];
  }
  // the field being closed: its strokes go on when wanted, or as soon as they come if they come late
  const seal = stage.seal;
  if (
    seal?.laid &&
    seal.from !== null &&
    seal.started === null &&
    time >= seal.from &&
    apply(studio.gl, stage, seal.laid)
  ) {
    seal.started = time;
    for (const done of seal.done) done(time + SEALING);
    seal.done = [];
  }
}

/** Puts a stroke's paint into the textures, keeping what was there before it. False if there is no paint yet. */
export function apply(gl: GL, stage: Stage, laid: Laid): boolean {
  if (stage.paint.top === null || stage.paint.relief === null) return false;
  if (laid.applied) return true;
  laid.applied = true;
  const [x0, y0, x1, y1] = laid.box;
  const { before, after } = laid.before;
  drop(gl, stage.paint.oldTop, stage.paint.oldRelief);
  stage.paint.oldTop = texture(gl, x1 - x0, y1 - y0, "rgba8", before.top, true);
  stage.paint.oldRelief = texture(gl, x1 - x0, y1 - y0, "rgba16f", before.relief, true);
  update(gl, stage.paint.top, x0, y0, x1 - x0, y1 - y0, after.top);
  update(gl, stage.paint.relief, x0, y0, x1 - x0, y1 - y0, after.relief);
  stage.paint.oldBox = laid.box;
  return true;
}

/**
 * The light, now: the ground the turn has reached, and the marks over it. `held`: what the player's hand is doing,
 * drawn only on the field in play (`onField`); a jolt keeps it being drawn.
 */
export function draw(gl: GL, stage: Stage, time: number, held: Hand, onField: boolean, steady = false): void {
  const field = stage.field,
    live = stage.live;
  if (field === null || live === null) return;
  const { key, shown } = state(stage, time);
  const ground = stage.lit.grounds.has(key) ? key : stage.lit.shown;
  const moving = field.cues.some((c) => c.kind !== "lock" && time < c.at + c.dur + 0.5);
  if (ground === null || (!moving && !stage.redraw && ground === stage.lit.shown)) return;
  const data = stage.lit.grounds.get(ground);
  if (data === undefined) return;
  // the ground given way to is let go once it is of a turn that is over: it will never be shown again
  const was = stage.lit.shown;
  if (was !== null && was !== ground && turnOf(was) < stage.turns) stage.lit.grounds.delete(was);
  stage.lit.shown = ground;
  stage.redraw = held.jolt !== null && time - held.jolt.at < 0.2;
  live.data.set(data);
  const view = viewOf(field.before, field.events, shown, field.after);
  const hand = onField ? held : NO_HAND;
  const living = drawLive(live, view, field.seed, field.cues, time, hand, stage.origins, steady);
  update(gl, stage.light, 0, 0, live.nc, live.h, live.data);
  stage.pulse = pulses(living);
  // old paint closes a little after each segment
  const segments = view.events.filter((e) => e.t === "segment").length;
  if (segments !== stage.age.to) {
    stage.age.from = stage.age.now;
    stage.age.to = segments;
    stage.age.at = time;
  }
}

/**
 * Plays a turn: the night as it was (which is on the screen), the events `step` returned, the night they leave, and the
 * director's cues for them.
 */
export function playOn(studio: Studio, stage: Stage, before: Night, events: Event[], after: Night, cues: Cue[]): void {
  const now = stage.field;
  if (now === null) return;
  // a stroke of an earlier turn that never met its brush goes on now, as it is
  for (const laid of stage.strokes.laid.values()) apply(studio.gl, stage, laid);
  stage.strokes.laid.clear();
  const turn = ++stage.turns;
  forget(stage);
  const laidOn = new Map<number, number>();
  let segments = before.events.filter((e) => e.t === "segment").length;
  events.forEach((e, i) => {
    if (e.t === "segment") laidOn.set(i, ++segments);
    if (e.t === "seed") laidOn.set(i, 0);
  });
  stage.field = { before, events, after, cues, seed: now.seed, laidOn };
  stage.redraw = true;

  // every ground the turn will show, asked for in the order it is needed
  const times = [...new Set(cues.flatMap((c) => [c.at, c.at + c.dur]))].sort((a, b) => a - b);
  for (const t of times) {
    const { key, shown, flare } = state(stage, t + 1e-4);
    if (!stage.lit.asked.has(key)) ask(studio, stage, viewOf(before, events, shown, after), key, flare);
  }
  // and the paint of each stroke: a seed, or a segment with those it walls in
  events.forEach((e, i) => {
    if (e.t !== "seed" && e.t !== "segment") return;
    const walledWith: Event[] = [e];
    for (let j = i + 1; j < events.length; j++) {
      const next = events[j];
      if (next?.t !== "taken") break;
      if (next.how === "walled") walledWith.push(next);
    }
    const layer = layerOf(stage.small);
    stage.strokes.byJob.set(studio.post(stage, { id: 0, kind: "lay", events: walledWith, layer }), `${turn}:${i}`);
  });
  // once the night is over, the strokes that will close it are laid straight away, so they are ready when wanted and so
  // is its picture in small, which leaves the field for the column as the field is closed (not for an old night watched
  // again in its frame, or a picture: nothing shows their closing)
  if (stage.small === false && events.some((e) => e.t === "night-end")) {
    stage.seal ??= askSeal(studio, stage);
    stage.leaving ??= studio.picture({ night: after, seed: now.seed });
  }
}

/** A worker's answer for this stage: paint, a title's part, a ground of light, or a stroke laid. */
export function receive(gl: GL, stage: Stage, done: PaintDone): void {
  switch (done.kind) {
    case "paint":
      if (stage.title?.entrance === true && stage.paint.top !== null) break; // its bare screen was made here
      stage.paint.top = texture(gl, done.w, done.h, "rgba8", done.top, true);
      stage.paint.relief = texture(gl, done.w, done.h, "rgba16f", done.relief, true);
      // a title is ready when it can start to be laid, or, shown at rest, once all of it has come
      if (stage.title?.entrance !== false) stage.settle();
      break;
    case "part": {
      const title = stage.title;
      if (title === null) break;
      title.parts[done.index] = done;
      title.count = done.count;
      if (title.entrance) break; // laid when its moment comes (layTitle)
      patch(gl, stage, done.box, done.after);
      if (title.parts.filter(Boolean).length === done.count) stage.settle();
      break;
    }
    case "ground": {
      const first = stage.lit.grounds.size === 0;
      // a ground of a turn already over comes too late to be shown, unless there is nothing else to show yet
      if (!first && turnOf(done.key) < stage.turns) break;
      stage.lit.grounds.set(done.key, done.light);
      stage.redraw = true;
      if (first) stage.settle();
      break;
    }
    case "lay": {
      const laid: Laid = { box: done.box, before: done, applied: false };
      if (stage.seal?.job === done.id) stage.seal.laid = laid;
      const key = stage.strokes.byJob.get(done.id);
      if (key === undefined) break;
      // a stroke of a turn already over goes on now, as it comes: the worker answers in the order it was asked, so this
      // is before any stroke of the turns since (kept for a later turn, it would go on over theirs)
      if (turnOf(key) < stage.turns && apply(gl, stage, laid)) break;
      stage.strokes.laid.set(key, laid);
      break;
    }
  }
}

/** The turn the paint is shown at, now: it closes over CLOSING seconds after each segment comes. */
export function age(stage: Stage, time: number): void {
  const closing = Math.min(1, Math.max(0, (time - stage.age.at) / CLOSING));
  stage.age.now = stage.age.from + (stage.age.to - stage.age.from) * (1 - (1 - closing) ** 2);
}

/** A stage let go of: its textures, any answer still to come for it, and whatever waited for it to be ready. */
export function dispose(gl: GL, stage: Stage): void {
  drop(gl, stage.light, stage.paint.top, stage.paint.relief, stage.paint.oldTop, stage.paint.oldRelief);
  stage.jobs.clear();
  stage.abandon();
}

/** Where each living light is, at the reference scale, and how long its pulse: x, y, seconds, 1 if it is there. */
function pulses(living: Living[]): number[] {
  const out = [...NO_PULSE];
  for (const l of living) out.splice(l.light * 4, 4, Math.round(l.x), Math.round(l.y), PULSE[l.light] ?? 10, 1);
  return out;
}

/** The four torn rows of a still field, as the reference tears them: top, height, shift, gain. */
function tears(ref: Layout, seed: number): number[] {
  const y0 = ref.oy,
    y1 = ref.oy + H * ref.cell;
  const out: number[] = [];
  for (let k = 0; k < 4; k++) {
    const top = y0 + Math.floor(hash(k, 1, seed) * (y1 - y0)),
      height = Math.min(1 + Math.floor(hash(k, 2, seed) * 5), y1 - top),
      shift = Math.round((hash(k, 3, seed) - 0.5) * 44);
    out.push(top, height, shift, 1.25);
  }
  return out;
}

/** Which of the turn's events are in the picture at `time`, and so which ground is shown. */
export function state(stage: Stage, time: number): { key: string; shown: Set<number>; flare: boolean } {
  const shown = new Set<number>();
  const cues = stage.field?.cues ?? [];
  for (const c of cues) if (c.kind === "commit" && c.at <= time) for (const e of c.events) shown.add(e);
  // the lines of a segment burn at full from its flare until its brush has passed
  const flare = cues.some(
    (c) =>
      (c.kind === "flare" || (c.kind === "brush" && !c.seed)) && shown.has(c.e) && time >= c.at && time < c.at + c.dur,
  );
  // the turn is part of the key: the events' indices start again at 0 every turn, and the grounds are kept per turn
  const events = [...shown].sort((a, b) => a - b).join(",");
  return { key: `${stage.turns}:${events}|${flare ? 1 : 0}`, shown, flare };
}

/** The turn a ground's key belongs to. */
const turnOf = (key: string): number => Number(key.slice(0, key.indexOf(":")));

/**
 * A new turn has begun: the grounds of the turns before it are let go (each about 1.6 MB at the reference scale, and a
 * night asks for some 85), all but the one on the screen, which stays until the new turn's first ground replaces it.
 */
function forget(stage: Stage): void {
  for (const key of stage.lit.grounds.keys())
    if (key !== stage.lit.shown && turnOf(key) < stage.turns) stage.lit.grounds.delete(key);
  for (const key of stage.lit.asked) if (turnOf(key) < stage.turns) stage.lit.asked.delete(key);
}

// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// The screen: light and paint drawn on the CPU, and the lens on the GPU (docs/tech.md §6).
// It keeps the order of a frame. What a stage is and how it is laid is `stage.ts`; how a stage's light and paint become
// a picture, `see.ts`; the lens, `lens.ts`; where the player looks, `gaze.ts`; the view along the record, `along.ts`.
import type { Event, Night } from "../core/types.ts";
import type { Cue } from "../director/director.ts";
import { TIME, ends, schedule } from "../director/director.ts";
import { C, H, W } from "./data.ts";
import type { RGB } from "./data.ts";
import { drop, pass, program, target, update } from "./gl.ts";
import type { GL, Program, Target } from "./gl.ts";
import { REF, columnSlot, edgeLine, layout, rowSlot, titleLayout } from "./layout.ts";
import type { Layout, Rect } from "./layout.ts";
import { Along } from "./along.ts";
import type { Earlier } from "./along.ts";
import { Gaze, LAMP_REST } from "./gaze.ts";
import { Lens, dropTargets, targets } from "./lens.ts";
import type { Targets } from "./lens.ts";
import { resting } from "./light.ts";
import { NO_HAND } from "./marks.ts";
import { smoothstep } from "./noise.ts";
import type { Hand } from "./marks.ts";
import type { PaintDone, PaintJob } from "./paint.worker.ts";
import { Seer } from "./see.ts";
import { FRAME } from "./shaders.ts";
import { age, askSeal, dispose, draw, lay, makeStage, nightKey, playOn, receive } from "./stage.ts";
import type { Kept, Picture, Scene, Small, Stage, Studio } from "./stage.ts";
import { emptyOf } from "./view.ts";

export type { Kept, Scene } from "./stage.ts";
export type { Earlier } from "./along.ts";

export type ScreenOptions = {
  /** A still picture: no flicker, the lamp and the focus at rest. This is how the golden frames are drawn. */
  still?: boolean;
  /**
   * Reduced motion: no flicker, no torn rows, still grain, no drift; strokes appear whole, and the pass
   * and the change between nights are quick fades through black.
   */
  reduced?: boolean;
  /** The paint worker has failed: the screen cannot go on (a stage would wait for it for ever). */
  failed?: () => void;
};

/** With reduced motion, the pass and the change between nights are fades through black this long. */
const REDUCED_FADE = 0.2;
/** An old night watched again lasts about this long, in seconds. */
const WATCH = 6;
/** At most this many record pictures are being made at once; the rest wait as dark frames. */
const RECORD_AT_ONCE = 3;
/** A frame's edge: as bright as the reference's for a finished night, half that for a night not reached. */
const EDGE_LIT = 0.8;
const EDGE_DARK = 0.4;

/** What one frame needs to know, worked out before anything is drawn. */
type Moment = {
  time: number;
  /** The field giving way, if one is, and how far the new one has come on (above 1: none is). */
  was: Stage | undefined;
  swap: number;
  /** Where this run's screen stands from the view; whether the field and the title are in sight. */
  shift: number;
  onTitle: boolean;
  showField: boolean;
  showTitle: boolean;
  /** 1 on the title, 0 on a field, between while one gives way to the other. */
  titleness: number;
};

/** How a stage is looked at this frame: moving or still, where the focus is, where the lamp is. */
type Looking = { live: number; focus: { x: number; y: number }; lamp: number };

export class Screen implements Studio {
  readonly gl: GL;
  readonly reduced: boolean;
  private readonly still: boolean;
  /** Reduced motion: when the screen last faded in from black, after a change that would otherwise move. */
  private fadeAt = -Infinity;
  private readonly lens: Lens;
  private readonly seer: Seer;
  private readonly framer: Program;
  private readonly worker: Worker;
  private readonly gaze = new Gaze();
  private readonly along = new Along();

  private w = 1;
  private h = 1;
  /** The wide picture is shown on its side, on an upright screen (see `resize`). */
  private turned = false;
  private targets: Targets | null = null;
  /** One more full-size picture: a scene kept while another is drawn beside it along the record. */
  private keep: Target | null = null;
  /** The targets a finished night's picture is drawn through, kept by size and used again. */
  private scratch = new Map<string, Targets>();
  /** Every finished night's picture any scene on the screen shows, by its key. */
  private pictures = new Map<string, Picture>();

  /** The title, kept at the left end of the record once the view has left it for the field. */
  private parked: Stage | null = null;
  /** An old night being watched again in its frame: which frame, its stage, until when. */
  private watching: { key: string; stage: Stage; t: Targets; until: number } | null = null;
  /** Record pictures the view is near: kept; and the last time unwanted pictures were let go. */
  private near = new Set<string>();
  private tidied = 0;

  /** What is on the screen; what is coming on, and from when; what is giving way, and since when. */
  private stage: Stage | null = null;
  private next: { stage: Stage; at: number } | null = null;
  private prev: { stage: Stage; since: number } | null = null;
  private hand: Hand = NO_HAND;
  private job = 0;

  constructor(gl: GL, options: ScreenOptions = {}) {
    this.gl = gl;
    this.reduced = options.reduced === true;
    this.still = options.still === true || this.reduced;
    this.lens = new Lens(gl);
    this.seer = new Seer(gl, this.lens, this.reduced);
    this.framer = program(gl, FRAME);
    this.worker = new Worker(new URL("./paint.worker.ts", import.meta.url), { type: "module" });
    this.worker.addEventListener("message", (event: MessageEvent<PaintDone>) => {
      this.painted(event.data);
    });
    const failed = options.failed ?? ((): void => {});
    this.worker.addEventListener("error", failed);
    this.worker.addEventListener("messageerror", failed);
  }

  /** The drawing buffer, in device pixels: the picture's size, or its size on its side. */
  get output(): { w: number; h: number } {
    return this.turned ? { w: this.h, h: this.w } : { w: this.w, h: this.h };
  }

  /** The screen is let go of: its worker stops. (After a lost context, a new screen is made.) */
  release(): void {
    this.worker.terminate();
  }

  /**
   * The drawing buffer has this many pixels now. A change under way is cut short: the field it leads to is shown.
   * `turned`: the screen is upright (a phone held in the hand), and the picture is the same wide picture, `w` × `h`,
   * shown on its side: the drawing buffer is `h` × `w` (docs/tech.md §9).
   */
  resize(w: number, h: number, turned = false): Promise<void> {
    const gl = this.gl;
    this.turned = turned;
    this.watch(null, 0); // an old night being watched is let go: it was drawn for the old size
    // where the view was, measured at the old size: at the field, or some way along the record from the title
    const atField = !this.away,
      along = this.along.view.to / Math.max(1, this.along.fieldX);
    this.w = w;
    this.h = h;
    this.along.size(w, h);
    if (this.targets) dropTargets(gl, this.targets);
    this.targets = targets(gl, w, h);
    drop(gl, this.keep);
    this.keep = target(gl, w, h);
    this.gaze.centre(w, h);
    // every picture was drawn for the old size: each is drawn again for the scene that shows it
    for (const picture of this.pictures.values()) this.unpicture(picture);
    this.pictures.clear();
    for (const t of this.scratch.values()) dropTargets(gl, t);
    this.scratch.clear();
    // the title at the left end of the record, again at this size; the view where it was, at the field or the title
    if (this.parked) {
      dispose(gl, this.parked);
      this.parked = this.make({ kind: "title" });
      const fieldX = this.along.fieldX;
      this.along.rest(atField ? fieldX : along * fieldX);
    }
    const showing = this.next?.stage ?? this.stage;
    if (showing === null) return Promise.resolve();
    const field = showing.field,
      scene = showing.scene;
    // a title being laid is shown laid: its entrance is played once, when the game opens
    return this.show(
      scene.kind === "title"
        ? { kind: "title" }
        : field === null || scene.kind !== "night"
          ? scene
          : { kind: "night", night: field.after, seed: field.seed, frames: scene.frames },
    );
  }

  /**
   * Shows a scene at once, at rest. The promise settles when its paint and its light are on the screen. Whatever was
   * waiting on a change under way is told it is over, so that nothing waits for ever.
   */
  show(scene: Scene): Promise<void> {
    for (const stage of [this.stage, this.next?.stage, this.prev?.stage]) {
      if (!stage) continue;
      for (const done of stage.seal?.done ?? []) done(0);
      dispose(this.gl, stage);
    }
    this.next = this.prev = null;
    this.hand = NO_HAND;
    this.stage = this.make(scene);
    this.stage.onAt = -Infinity;
    this.tidy();
    return this.stage.ready;
  }

  /**
   * Gets a scene ready to come on, without showing it. Then `enter` brings it on; until then, what is on the screen
   * stays. The promise settles when it could come on.
   */
  prepare(scene: Scene): Promise<void> {
    if (this.next) dispose(this.gl, this.next.stage);
    const stage = this.make(scene);
    this.next = { stage, at: Infinity };
    return stage.ready;
  }

  /**
   * The night on the field is over: from `at`, the wall closes it, row by row. The promise settles with the time the
   * field will be closed, once that is known (the strokes are laid in the worker as soon as the night ends).
   */
  close(at: number): Promise<number> {
    const stage = this.stage;
    if (stage === null || stage.field === null) return Promise.resolve(at);
    stage.seal ??= askSeal(this, stage);
    stage.leaving ??= this.picture({ night: stage.field.after, seed: stage.field.seed });
    const seal = stage.seal;
    seal.from = at;
    return new Promise((resolve) => {
      seal.done.push(resolve);
    });
  }

  // ---------- the record, and the view along it ----------

  /** The earlier runs, oldest first: each its finished nights, and whether all five came through. */
  record(runs: readonly Earlier[]): void {
    this.along.setRuns(runs, this.parked !== null);
  }

  /**
   * The title at the record's left end, and the view at the field: as the pass leaves them. For a screen made anew
   * (after a lost context) where the player had already passed along the record. The title is the costliest paint there
   * is, and the worker paints in order: it is asked for only once the scene on the screen is ready, so that the field
   * comes back first.
   */
  park(): void {
    this.along.rest(this.along.fieldX);
    const showing = this.next?.stage ?? this.stage;
    const make = (): void => {
      if (this.parked) dispose(this.gl, this.parked);
      this.parked = this.make({ kind: "title" });
      this.along.rest(this.along.fieldX);
    };
    if (showing === null) make();
    else void showing.ready.then(make);
  }

  /** The scene being prepared comes on by the pass: the view glides from the title along the record to it. */
  pass(seconds: number): void {
    this.along.passing = seconds;
  }

  /**
   * The player looks along the record: by some pixels, or some runs, towards the field (negative: back), or to its
   * title or its field.
   */
  look(to: number | { runs: number } | "title" | "field", time: number): void {
    if (this.parked === null) return; // there is nothing to look along before the first pass
    this.along.look(to, time);
  }

  /**
   * The frame under a point on the screen, in pixels: an earlier run's along the record, or one of this run's finished
   * nights in its column. Null if there is none, or it has no night in it.
   */
  frameAt(x: number, y: number): { key: string; kept: Kept } | null {
    const stage = this.stage;
    if (stage === null) return null;
    const { w, h } = this;
    const inside = (r: Rect): boolean => x >= r[0] && x < r[2] && y >= r[1] && y < r[3];
    const R = this.along.layout,
      runs = this.along.runs,
      view = this.along.view.x;
    for (let r = 0; r < runs.length; r++) {
      // a run's frames are looked at (and so replayed) only if the point is within its five
      const start = (R.runs[r] ?? 0) - view;
      if (x < start || x >= start + R.frame.run) continue;
      for (let i = 0; i < 5; i++) {
        const kept = runs[r]?.frames[i];
        const x0 = start + i * (R.frame.w + R.frame.gap);
        if (kept && inside([x0, R.y, x0 + R.frame.w, R.y + R.frame.h])) return { key: recordKey(kept), kept };
      }
    }
    if (stage.scene.kind === "night") {
      const shift = this.parked === null ? 0 : this.along.fieldX - view;
      for (let i = 0; i < stage.frames.length; i++) {
        const p = stage.frames[i];
        const [x0, y0, x1, y1] = columnSlot(w, h, i);
        if (p && inside([x0 + shift, y0, x1 + shift, y1])) return { key: p.key, kept: p.kept };
      }
    }
    return null;
  }

  /**
   * Plays an old night again in its frame: its lights' slides and the wall's strokes, in order, in about six seconds.
   * Nothing can be changed. `null`, or the same frame again, stops it.
   */
  watch(which: { key: string; kept: Kept } | null, time: number): void {
    const was = this.watching;
    if (was) {
      dispose(this.gl, was.stage);
      dropTargets(this.gl, was.t);
      this.watching = null;
    }
    if (which === null || which.key === was?.key) return;
    const { night, seed } = which.kept;
    const empty = emptyOf(night);
    const stage = this.make({ kind: "night", night: empty, seed, frames: [] }, "replay");
    // the night's own timing, pressed into about six seconds
    const start = time + 0.2;
    const cues = schedule(night.events, start);
    const k = Math.min(1, WATCH / Math.max(0.1, ends(cues) - start));
    const fast = cues.map((c) => ({ ...c, at: start + (c.at - start) * k, dur: c.dur * k }));
    this.play(empty, night.events, night, fast, stage);
    const t = targets(this.gl, stage.at.w, stage.at.h);
    const [, image] = t.full;
    this.gl.bindTexture(this.gl.TEXTURE_2D, image.texture);
    this.gl.texParameteri(this.gl.TEXTURE_2D, this.gl.TEXTURE_MIN_FILTER, this.gl.LINEAR_MIPMAP_LINEAR);
    this.watching = { key: which.key, stage, t, until: ends(fast) + 1.2 };
  }

  /** An old night is being watched again. */
  get watched(): boolean {
    return this.watching !== null;
  }

  /** The view is somewhere along the record, not at the field. */
  get away(): boolean {
    return this.parked !== null && this.along.short;
  }

  /**
   * The prepared scene comes on at `at` as it is, with nothing to play: the end of a run, or a night left and come back
   * to. Its lines switch on one by one.
   */
  bring(at: number): void {
    if (this.next) this.next.at = at;
  }

  /**
   * The prepared scene comes on at `at`: its lines switch on one by one over TIME.swap, and then its turn plays.
   * `before`, `events`, `after` and `cues` are as for `play`; those who got out of the night on the screen now cross.
   */
  enter(before: Night, events: Event[], after: Night, cues: Cue[], at: number, cross: boolean): void {
    const next = this.next;
    if (next === null) return;
    next.at = at;
    const leaving = this.stage?.field;
    if (cross && leaving && this.stage) {
      const ref = this.stage.ref;
      const out = leaving.after.lights.filter((l) => l.fate === "out");
      next.stage.origins = new Map(
        resting(leaving.after, ref.ox, ref.oy, ref.cell).map((r) => [
          r.light,
          { x: r.x, y: r.y, ticks: out.find((l) => l.id === r.light)?.ticks ?? 0 },
        ]),
      );
    }
    this.play(before, events, after, cues, next.stage);
  }

  /**
   * Plays a turn: the night as it was (which is on the screen), the events `step` returned, the night they leave, and
   * the director's cues for them.
   */
  play(before: Night, events: Event[], after: Night, cues: Cue[], stage = this.stage): void {
    if (stage !== null) playOn(this, stage, before, events, after, cues);
  }

  /** What the player's hand is doing: the lifted light, the ghost, a hold, a jolt. */
  held(hand: Hand): void {
    this.hand = hand;
    if (this.stage) this.stage.redraw = true;
  }

  /** True once every part of the title has come back from the worker: for tests. */
  get titlePainted(): boolean {
    const t = this.stage?.title;
    return t !== null && t !== undefined && t.count !== null && t.parts.filter(Boolean).length === t.count;
  }

  /** True while the title is still being laid on the screen: for tests. */
  get laying(): boolean {
    return this.stage?.title?.entrance === true;
  }

  /** True while a finished night's picture is still being made: for tests. */
  get waiting(): boolean {
    return [...this.pictures.values()].some((p) => p.image === null);
  }

  /** Where the field is on the screen, in device pixels. */
  get place(): Layout {
    return this.stage?.at ?? titleLayout(this.w, this.h);
  }

  /** The pointer is here, in screen pixels; or it has gone. */
  aim(point: { x: number; y: number } | null): void {
    this.gaze.aim(point);
  }

  // ---------- stages, pictures, the worker (the Studio a stage is made in) ----------

  private make(scene: Scene, small: Small = false): Stage {
    return makeStage(this, scene, small, this.w, this.h);
  }

  /** The picture of a finished night: the one already kept, or a new one, asked for now. */
  picture(kept: Kept, small: Exclude<Small, false> = "column"): Picture {
    const key = `${small}/${nightKey(kept)}`;
    const known = this.pictures.get(key);
    if (known) return known;
    const made: Picture = {
      key,
      kept,
      stage: this.make({ kind: "night", night: kept.night, seed: kept.seed, frames: [] }, small),
      image: null,
    };
    this.pictures.set(key, made);
    return made;
  }

  /** Sends a job to the paint worker for this stage; its number. */
  post(stage: Stage, job: PaintJob): number {
    const id = ++this.job;
    stage.jobs.add(id);
    this.worker.postMessage({ ...job, id });
    return id;
  }

  private unpicture(picture: Picture): void {
    if (picture.stage) dispose(this.gl, picture.stage);
    drop(this.gl, picture.image);
    picture.stage = null;
    picture.image = null;
  }

  /** Lets go of every picture no scene on the screen, or about to come on, still shows. */
  private tidy(): void {
    const wanted = new Set<string>();
    for (const stage of [this.stage, this.next?.stage, this.prev?.stage])
      for (const p of [...(stage?.frames ?? []), stage?.leaving ?? null]) if (p) wanted.add(p.key);
    for (const key of this.near) wanted.add(key);
    for (const [key, picture] of this.pictures)
      if (!wanted.has(key)) {
        this.unpicture(picture);
        this.pictures.delete(key);
      }
  }

  /** A worker's answer, given to the stage that asked for it, if it is still on the screen. */
  private painted(done: PaintDone): void {
    const stage = [
      this.stage,
      this.next?.stage,
      this.prev?.stage,
      this.parked,
      this.watching?.stage,
      ...[...this.pictures.values()].map((p) => p.stage),
    ].find((s) => s?.jobs.has(done.id));
    if (stage) receive(this.gl, stage, done); // otherwise an answer to a question no longer asked
  }

  /** The prepared field comes on when its time comes and it is ready; the one it replaces is let go when it has. */
  private change(time: number): void {
    const next = this.next;
    if (
      next &&
      time >= next.at &&
      next.stage.paint.top !== null &&
      (next.stage.field === null || next.stage.lit.grounds.size > 0) &&
      this.stage
    ) {
      if (this.along.passing > 0 && this.stage.scene.kind === "title") {
        // the pass: the title stays where it is, at the left end of the record, and the view glides to the new field
        if (this.parked) dispose(this.gl, this.parked);
        this.parked = this.stage;
        this.stage = next.stage;
        this.along.begin(time, this.reduced);
        if (this.reduced) this.fadeAt = time;
      } else if (this.reduced) {
        // no lines switching one by one: the new field after a short pause on black
        dispose(this.gl, this.stage);
        this.stage = next.stage;
        this.fadeAt = time;
      } else {
        if (this.prev) dispose(this.gl, this.prev.stage);
        this.prev = { stage: this.stage, since: time };
        this.stage = next.stage;
      }
      this.stage.onAt = time;
      this.next = null;
    } else if (next && time >= next.at && this.stage === null) {
      this.stage = next.stage;
      this.stage.onAt = time;
      this.next = null;
    }
    if (this.prev && time - this.prev.since > TIME.swap) {
      dispose(this.gl, this.prev.stage);
      this.prev = null;
      this.tidy();
    }
  }

  // ---------- a frame ----------

  /** Draws one frame. `time` is in seconds. Until the paint is laid, the screen stays as it was. */
  frame(time: number): void {
    this.change(time);
    this.keepPictures(time);
    const stage = this.stage,
      t = this.targets;
    if (stage === null || t === null || stage.paint.top === null || stage.paint.relief === null) return;
    // what moves with the frames: the view along the record, the focus and the lamp, the strokes, the light
    const dt = this.gaze.follow(time, this.place, this.still);
    this.along.glide(time, dt);
    lay(this, stage, time);
    draw(this.gl, stage, time, this.hand, true, this.still);
    age(stage, time);
    const moment = this.moment(stage, time);
    // A to C: the light through the paint, and the paint's own light; then the frames, into the same picture
    this.compose(stage, t, moment);
    // D to F: the lens, to the screen
    const cell = layout(this.w, this.h).cell;
    this.lens.develop(t, this.output, {
      // the lens is the same for every scene: its widths are set by the field's cell, whatever the scene's own
      k: REF / cell,
      turned: this.turned,
      focus: this.gaze.focus,
      reach: 1.5 * cell,
      live: this.still ? 0 : 1,
      // the grain changes twelve times a second; a still frame keeps the reference's
      seed: (moment.titleness > 0.5 ? 13 : 11) + (this.still ? 0 : 100 * Math.floor(time * 12)),
      title: moment.titleness,
      fade: Math.min(1, Math.max(0, (time - this.fadeAt) / REDUCED_FADE)),
    });
  }

  /** Where everything stands this frame: the change under way, and the view along the record. */
  private moment(stage: Stage, time: number): Moment {
    const prev = this.prev;
    const swap = prev ? Math.min(1, (time - prev.since) / TIME.swap) : 2;
    const was = prev?.stage;
    const title = (s: Stage | undefined): number => (s?.scene.kind === "title" ? 1 : 0);
    // where each scene stands along the record, seen from the view: the field's screen, and the title at the left end
    const parked = this.parked,
      view = this.along.view.x,
      w = this.w;
    const onTitle = stage.scene.kind === "title";
    // with no title parked (a scene shown at once, with no pass), the view is at the field
    const shift = onTitle || parked === null ? 0 : this.along.fieldX - view;
    const showTitle = !onTitle && parked !== null && view < w;
    const titleness = showTitle
      ? Math.max(0, 1 - view / w)
      : was
        ? title(was) + (title(stage) - title(was)) * Math.min(1, swap)
        : title(stage);
    return { time, was, swap, shift, onTitle, showField: shift < w, showTitle, titleness };
  }

  /** A to C, and the frames: the picture before the lens, in `t.full[1]`. */
  private compose(stage: Stage, t: Targets, m: Moment): void {
    const gl = this.gl,
      [, b] = t.full,
      { time, was, swap, shift } = m;
    const looking: Looking = {
      live: this.still ? 0 : 1,
      focus: this.gaze.focus,
      lamp: this.gaze.lamp,
    };
    if (m.showField) this.seer.see(stage, t, time, { ...looking, was, swap, shift });
    else {
      gl.bindFramebuffer(gl.FRAMEBUFFER, b.frame);
      gl.viewport(0, 0, this.w, this.h);
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
    this.replay(time, looking);
    const parked = this.parked;
    if (m.showTitle && parked) {
      // the title beside the field: the field is kept, the title drawn, and the field put back over its own part
      const keep = this.keep;
      if (m.showField && keep) this.lens.copy(b, keep);
      const view = this.along.view.x;
      this.seer.see(parked, t, time, { ...looking, was: undefined, swap: 2, shift: -view });
      if (m.showField && keep) this.lens.copy(keep, b, Math.max(0, Math.round(shift)));
    }
    this.frames(b, time, swap, was, m.onTitle ? null : shift);
  }

  /** An old night being watched again, drawn small, into its own picture, which its frame then shows. */
  private replay(time: number, looking: Looking): void {
    const gl = this.gl,
      watching = this.watching;
    if (watching && time > watching.until) this.watch(null, time);
    else if (watching && watching.stage.paint.top !== null && watching.stage.lit.grounds.size > 0) {
      const ws = watching.stage;
      lay(this, ws, time);
      draw(gl, ws, time, this.hand, false, this.still);
      // its paint ages as the field's does: old strokes close as new ones come
      age(ws, time);
      this.seer.see(ws, watching.t, time, {
        ...looking,
        was: undefined,
        swap: 2,
        focus: { x: ws.at.w / 2, y: ws.at.h / 2 },
      });
      const [, image] = watching.t.full;
      gl.bindTexture(gl.TEXTURE_2D, image.texture);
      gl.generateMipmap(gl.TEXTURE_2D);
    }
  }

  /**
   * Each finished night whose paint and light have come back is drawn once, at rest, through the same passes as the
   * field, and kept with its smaller sizes, so that it reads cleanly at any size from the field's to the column's.
   */
  private keepPictures(time: number): void {
    const gl = this.gl;
    for (const picture of this.pictures.values()) {
      const stage = picture.stage;
      const ground = stage?.lit.grounds.values().next().value;
      if (stage === null || stage.paint.top === null || ground === undefined || stage.live === null) continue;
      // its ground was drawn with its marks, and nothing moves in it: it is the whole of its light
      update(gl, stage.light, 0, 0, stage.live.nc, stage.live.h, ground);
      // drawn through the scratch targets of its size; only the picture is kept, and a new one takes its place there
      const { w, h } = stage.at,
        size = `${w}x${h}`;
      const t = this.scratch.get(size) ?? targets(gl, w, h);
      this.seer.see(stage, t, time, {
        was: undefined,
        swap: 2,
        live: 0,
        focus: { x: w / 2, y: h / 2 },
        lamp: LAMP_REST,
      });
      const [a, image, c] = t.full;
      gl.bindTexture(gl.TEXTURE_2D, image.texture);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      this.scratch.set(size, { full: [a, target(gl, w, h), c], levels: t.levels });
      dispose(gl, stage);
      picture.stage = null;
      picture.image = image;
    }
  }

  // ---------- the frames ----------

  /**
   * The frames, into the picture before the lens: this run's, and the night just finished leaving the field; and the
   * earlier runs along the record. `shift`: where this run's screen stands from the view (null on the title, before any
   * pass).
   */
  private frames(into: Target, time: number, swap: number, was: Stage | undefined, shift: number | null): void {
    const stage = this.stage;
    if (stage === null || shift === null) return;
    const at = (r: Rect): Rect => [r[0] + shift, r[1], r[2] + shift, r[3]];
    // a scene's frames come on with it, unless the scene before showed the same column
    const fade = !was || swap > 1 ? 1 : was.scene.kind === "night" && stage.scene.kind !== "title" ? 1 : swap;
    this.runFrames(into, stage, fade, time, at);
    if (was && swap <= 1 && was.scene.kind === "over") this.runFrames(into, was, 1 - swap, time, at);
    this.leavingFrame(into, stage, time, at);
    this.recordFrames(into, time);
  }

  /** This run's five frames: in the column beside a night, or in the row at the end of a run, grown from the column. */
  private runFrames(into: Target, s: Stage, alpha: number, time: number, at: (r: Rect) => Rect): void {
    if (s.scene.kind === "title" || alpha <= 0) return;
    const { w, h } = this;
    const scene = s.scene;
    const over = scene.kind === "over";
    const whole = over && scene.survivors.length === 5;
    const grown = over ? ease((time - s.onAt) / TIME.grow) : 0;
    for (let i = 0; i < 5; i++) {
      const picture = s.frames[i] ?? null;
      const rect = at(mix(columnSlot(w, h, i), rowSlot(w, h, i), grown));
      const image = picture ? (this.watchedImage(picture.key) ?? picture.image) : null;
      const edge = whole ? C.out : C.edge;
      this.showFrame(into, image, rect, alpha, edge, picture ? EDGE_LIT : EDGE_DARK);
    }
  }

  /** The night just finished leaves the field for its place in the column as the wall closes the field. */
  private leavingFrame(into: Target, stage: Stage, time: number, at: (r: Rect) => Rect): void {
    const leaving = stage.leaving,
      started = stage.seal?.started ?? null;
    if (!leaving?.image || started === null || !stage.field || stage.scene.kind !== "night") return;
    const l = layout(this.w, this.h);
    const field: Rect = [l.ox, l.oy, l.ox + W * l.cell, l.oy + H * l.cell];
    const p = (time - started) / TIME.shrink;
    const slot = columnSlot(this.w, this.h, stage.field.after.n - 1);
    const rect = at(mix(field, slot, ease(p)));
    this.showFrame(into, leaving.image, rect, Math.min(1, p / 0.3), C.edge, EDGE_LIT);
  }

  /**
   * The earlier runs, along the record: each picture asked for as the view nears it, a few at a time, nearest first.
   */
  private recordFrames(into: Target, time: number): void {
    const w = this.w;
    const R = this.along.layout,
      runs = this.along.runs,
      view = this.along.view.x;
    const { w: fw, h: fh, gap } = R.frame;
    const near = new Set<string>();
    let making = [...this.pictures.values()].filter((p) => p.stage !== null && p.key.startsWith("record")).length;
    for (let r = runs.length - 1; r >= 0; r--) {
      const run = runs[r];
      const x0 = (R.runs[r] ?? 0) - view;
      if (run === undefined || x0 > 2 * w || x0 + R.frame.run < -w) continue;
      for (let i = 0; i < 5; i++) {
        const kept = run.frames[i];
        let picture: Picture | null = null;
        if (kept) {
          picture = this.pictures.get(recordKey(kept)) ?? null;
          if (picture === null && making < RECORD_AT_ONCE) {
            picture = this.picture(kept, "record");
            making++;
          }
          if (picture) near.add(picture.key);
        }
        const x = x0 + i * (fw + gap);
        if (x > w || x + fw < 0) continue;
        const watched = kept ? this.watchedImage(recordKey(kept)) : null;
        this.showFrame(
          into,
          watched ?? picture?.image ?? null,
          [x, R.y, x + fw, R.y + fh],
          1,
          run.whole ? C.out : C.edge,
          kept ? EDGE_LIT : EDGE_DARK,
        );
      }
    }
    this.near = near;
    if (time - this.tidied > 1) {
      this.tidied = time;
      this.tidy();
    }
  }

  /** The picture of the old night being watched again in the frame with this key, once it has begun. */
  private watchedImage(key: string): Target | null {
    const w = this.watching;
    return w !== null && w.key === key && w.stage.lit.shown !== null ? (w.t.full[1] ?? null) : null;
  }

  /** One frame: its picture (or none) inside its edge, at `alpha`. */
  private showFrame(into: Target, image: Target | null, rect: Rect, alpha: number, edge: RGB, bright: number): void {
    const gl = this.gl,
      stage = this.stage;
    if (stage === null || alpha <= 0) return;
    const line = edgeLine(this.w, this.h);
    const x0 = Math.round(rect[0]),
      y0 = Math.round(rect[1]),
      x1 = Math.round(rect[2]),
      y1 = Math.round(rect[3]);
    const m = 2 * line;
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(x0 - m, into.h - y1 - m, x1 - x0 + 2 * m, y1 - y0 + 2 * m);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    pass(gl, into, this.framer, { uPicture: image ?? stage.light }, (at) => {
      gl.uniform2f(at("uSize"), into.w, into.h);
      gl.uniform4f(at("uRect"), x0, y0, x1, y1);
      gl.uniform1f(at("uLine"), line);
      gl.uniform3f(at("uEdge"), edge[0] * bright, edge[1] * bright, edge[2] * bright);
      gl.uniform2f(at("uShow"), image ? 1 : 0, Math.min(1, alpha));
    });
    gl.disable(gl.BLEND);
    gl.disable(gl.SCISSOR_TEST);
  }

  /** The frame that was just drawn, as bytes from the top-left of the drawing buffer (`output`): for tests. */
  pixels(): Uint8Array {
    const gl = this.gl,
      { w, h } = this.output;
    const raw = new Uint8Array(w * h * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, raw);
    const out = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) out.set(raw.subarray((h - 1 - y) * w * 4, (h - y) * w * 4), y * w * 4);
    return out;
  }
}

/** A record picture's key. */
const recordKey = (kept: Kept): string => `record/${nightKey(kept)}`;

const ease = (v: number): number => smoothstep(0, 1, v);
const mix = (a: Rect, b: Rect, t: number): Rect => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
  a[3] + (b[3] - a[3]) * t,
];

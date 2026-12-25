// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// docs/tech.md §6: the screen through a whole session, small, on the test's own clock, moving as it does for a player:
// the title laid and passed from, a night set up and played, the field closed and crossed into the next, the end of a
// run, and the record looked back along and watched again. What each step should leave on the screen is read from its
// pixels.
import { afterEach, expect, test, vi } from "vite-plus/test";
import { movesOf, newRun, replay, step } from "../../src/core/step.ts";
import type { Event, Night, Run } from "../../src/core/types.ts";
import { TIME, ends, schedule } from "../../src/director/director.ts";
import type { Cue } from "../../src/director/director.ts";
import { columnSlot, layout, overLayout, record, rowSlot, titleLayout } from "../../src/screen/layout.ts";
import type { Rect } from "../../src/screen/layout.ts";
import { NO_HAND } from "../../src/screen/marks.ts";
import { Screen } from "../../src/screen/screen.ts";
import type { Earlier, Kept, Scene, ScreenOptions } from "../../src/screen/screen.ts";
import { emptyOf } from "../../src/screen/view.ts";

// Hundreds of frames each, drawn in software: up to 15 s here; Firefox on CI's GPU-less runners has taken over twenty
// times as long over the crossing (crossing.browser.test.ts), hence the long limit.
vi.setConfig({ testTimeout: 1_200_000 });

const W = 320,
  H = 200;
const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** A run that brought all five through: its seed and its moves, a night in each stretch between the dots. */
const WHOLE = { seed: "w19", moves: "ideqmfohemge.oaigegjijiwslj.cgnkowwwwsrswlik.hpcatjlilwrqrst.chjqlilono" };
const whole = replay(WHOLE.seed, WHOLE.moves);
const nights = [...whole.finished, whole.night];
/** And the first night of another, which lost lights both ways: walled in, and cut off. */
const LOST = { seed: "l403", moves: "aefefeis" };
const lost: Kept = { night: replay(LOST.seed, LOST.moves).night, seed: 4009 };
const kept: Kept[] = nights.map((night) => ({ night, seed: 4000 + night.n }));
const over: Scene = {
  kind: "over",
  frames: kept,
  survivors: whole.night.lights.map(({ id, ticks }) => ({ id, ticks })),
};
const nightScene = (n: number, night = nights[n - 1] as Night): Extract<Scene, { kind: "night" }> => ({
  kind: "night",
  night,
  seed: 4000 + n,
  frames: kept.slice(0, n - 1),
});

/** A screen, the time on it, and its frames, ten to a second of its own clock. */
class Session {
  time = 0;
  readonly screen: Screen;
  constructor(options: ScreenOptions = {}) {
    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const gl = canvas.getContext("webgl2", { alpha: false, antialias: false });
    if (gl === null || gl.getExtension("EXT_color_buffer_float") === null)
      throw new Error("this browser cannot draw the screen");
    this.screen = new Screen(gl, options);
    void this.screen.resize(W, H);
  }

  /**
   * One frame, with the pointer kept at the upper left, and so the lamp: left to wander, as it does with no pointer,
   * its glint on the paint would come and go between two measurements.
   */
  frame(): void {
    const { ox, oy, cell } = this.screen.place;
    this.screen.aim({ x: ox, y: oy - 1.5 * cell });
    this.screen.frame(this.time);
  }

  /** Frames as far as `time`, a little apart, so that the worker's answers come among them. */
  async until(time: number): Promise<void> {
    for (; this.time < time; this.time += 0.1) {
      this.frame();
      await pause(4);
    }
  }

  /** Frames at this one moment until `done`: whatever the worker was asked has come. */
  async wait(done: () => boolean): Promise<void> {
    await vi.waitFor(
      () => {
        this.frame();
        expect(done()).toBe(true);
      },
      { timeout: 600_000, interval: 10 },
    );
  }

  /** The picture now: drawn and read at once, as the browser clears the canvas once it has shown it. */
  pixels(): Uint8Array {
    this.frame();
    return this.screen.pixels();
  }

  /**
   * The picture once everything asked for has come and the fresh paint has closed. The worker answers in the order it
   * was asked, so when a night asked for now is ready, all that was asked before it has come.
   */
  async settled(): Promise<Uint8Array> {
    await this.screen.prepare(nightScene(1));
    await this.until(this.time + 2);
    return this.pixels();
  }

  /** The mean over a box of the picture now of what `of` reads in a pixel's three channels, 0–255. */
  #mean([x0, y0, x1, y1]: Rect, of: (r: number, g: number, b: number) => number): number {
    const px = this.pixels();
    let sum = 0,
      n = 0;
    for (let y = Math.max(0, Math.round(y0)); y < Math.min(H, y1); y++)
      for (let x = Math.max(0, Math.round(x0)); x < Math.min(W, x1); x++, n++) {
        const i = (y * W + x) * 4;
        sum += of(...([px[i], px[i + 1], px[i + 2]] as [number, number, number]));
      }
    return sum / n;
  }
  bright(box: Rect): number {
    return this.#mean(box, (r, g, b) => (r + g + b) / 3);
  }
  /** How much colour there is: the display's lines are red and blue, where the lamp's glint on the paint is white. */
  colour(box: Rect): number {
    return this.#mean(box, (r, g, b) => Math.max(r, g, b) - Math.min(r, g, b));
  }
}

const sessions: Session[] = [];
const session = (options: ScreenOptions = {}): Session => {
  const s = new Session(options);
  sessions.push(s);
  return s;
};
afterEach(() => {
  for (const s of sessions.splice(0)) s.screen.release();
});

const SCREEN: Rect = [0, 0, W, H];
/** The field, inside its edge: the edge's lines are never painted over. */
const FIELD: Rect = ((): Rect => {
  const { ox, oy, cell } = layout(W, H);
  return [ox + cell / 2, oy + cell / 2, ox + 8.5 * cell, oy + 5.5 * cell];
})();
const middle = ([x0, y0, x1, y1]: Rect): [number, number] => [(x0 + x1) / 2, (y0 + y1) / 2];

test("before anything is shown, nothing is drawn, and nothing asked of the screen fails", async () => {
  const { screen } = session();
  screen.look("title", 0);
  expect(screen.away).toBe(false);
  screen.held(NO_HAND);
  screen.aim({ x: 1, y: 1 });
  screen.bring(0);
  const night = nights[0] as Night;
  screen.play(night, [], night, []);
  screen.enter(night, [], night, [], 0, false);
  screen.frame(0);
  expect(screen.pixels().every((v, i) => v === (i % 4 === 3 ? 255 : 0))).toBe(true);
  expect(screen.frameAt(1, 1)).toBeNull();
  expect([screen.titlePainted, screen.laying, screen.waiting]).toEqual([false, false, false]);
  expect(screen.place).toEqual(titleLayout(W, H));
  await expect(screen.close(3)).resolves.toBe(3);
  screen.park(); // there is no scene to wait for
  await screen.prepare(over);
  screen.bring(1);
  screen.frame(1); // with nothing to give way to it, it is simply there
  expect(screen.place).toEqual(overLayout(W, H));
});

test("the title is laid row by row, then cut, and the light comes with it", async () => {
  const s = session();
  void s.screen.show({ kind: "title", entrance: true });
  s.screen.frame(0);
  expect(s.screen.laying).toBe(true);
  await s.wait(() => s.screen.titlePainted);
  const start = s.bright(SCREEN);
  await s.until(1);
  const rows = s.bright(SCREEN);
  expect(rows).toBeGreaterThan(start);
  for (let guard = 0; guard < 100 && s.screen.laying; guard++) await s.until(s.time + 0.2);
  expect(s.screen.laying).toBe(false);
  await s.until(s.time + 1);
  expect(s.bright(SCREEN)).toBeGreaterThan(rows);
  // sized again, it is shown laid
  await s.screen.resize(W, H);
  expect(s.screen.laying).toBe(false);
  await s.wait(() => s.screen.titlePainted);
});

/** A night set up from the title, by the pass: the run, and the session with its field open. */
async function begun(options: ScreenOptions = {}): Promise<{ s: Session; run: Run }> {
  const s = session(options);
  await s.screen.show({ kind: "title" });
  const { run, events } = newRun(WHOLE.seed);
  const empty = emptyOf(run.night);
  await s.screen.prepare(nightScene(1, empty));
  const start = s.time + 0.2 + TIME.travel;
  const cues = schedule(events, start);
  s.screen.pass(TIME.travel);
  s.screen.enter(empty, events, run.night, cues, s.time + 0.2, false);
  await s.until(ends(cues) + 0.5);
  return { s, run };
}

/** One move of a run, played on the screen to its end. */
async function moved(s: Session, run: Run, letter: string): Promise<{ run: Run; events: Event[] }> {
  const next = replay(WHOLE.seed, movesOf(run) + letter);
  const events = next.night.events.slice(run.night.events.length);
  const cues = schedule(events, s.time);
  s.screen.play(run.night, events, next.night, cues);
  await s.until(ends(cues) + 0.7);
  return { run: next, events };
}

test("a run from the title: a night played, closed, and crossed from into the next", async () => {
  const { s, run: first } = await begun();
  const { screen } = s;
  expect(screen.place).toEqual(layout(W, H));
  expect(screen.away).toBe(false);
  let run = first;
  // what the hand does is drawn at once: a light lifted is brighter
  const dim = s.bright(FIELD);
  screen.held({ ...NO_HAND, lifted: 0 });
  expect(s.bright(FIELD)).toBeGreaterThan(dim);
  screen.held({ ...NO_HAND, jolt: { light: 0, dir: 0, at: s.time } });
  await s.until(s.time + 0.5);
  screen.held(NO_HAND);
  const happened = new Set<string>();
  for (const letter of WHOLE.moves.slice(0, WHOLE.moves.indexOf("."))) {
    const done = await moved(s, run, letter);
    run = done.run;
    for (const e of done.events) happened.add(e.t === "taken" ? e.how : e.t);
  }
  expect(run.phase).toBe("between");
  expect([...happened]).toEqual(expect.arrayContaining(["slide", "segment", "night-end"]));

  // the wall closes the field: it is dark, and its picture is in the column
  const slot = columnSlot(W, H, 0);
  const before = { field: s.colour(FIELD), slot: s.bright(slot) };
  let shut = 0;
  void screen.close(s.time).then((t) => (shut = t));
  await s.wait(() => shut > 0 && !screen.waiting);
  await s.until(Math.max(shut, s.time + TIME.shrink) + 0.2);
  expect(s.colour(FIELD)).toBeLessThan(before.field / 2);
  expect(s.bright(slot)).toBeGreaterThan(before.slot);

  // the next night comes on, and those who got out cross into it
  const next = step(run, { t: "next" });
  const empty = emptyOf(next.run.night);
  await screen.prepare(nightScene(2, empty));
  const swap = s.time;
  const cues = schedule(next.events, swap + TIME.swap);
  screen.enter(empty, next.events, next.run.night, cues, swap, true);
  const arrive = cues.find((c) => c.kind === "arrive") as Cue;
  await s.until(arrive.at + arrive.dur / 2);
  await s.until(ends(cues) + 0.5);
  expect(s.colour(FIELD)).toBeGreaterThan(before.field / 2);
  expect(s.bright(slot)).toBeGreaterThan(before.slot);

  // a resize shows the night as it stands
  await screen.resize(W, H);
  await s.wait(() => !screen.waiting);
  expect(s.colour(FIELD)).toBeGreaterThan(before.field / 2);
  // and a frame of this run is where it looks to be
  expect(screen.frameAt(...middle(slot))?.kept).toBe(kept[0]);
  expect(screen.frameAt(...middle(columnSlot(W, H, 1)))).toBeNull();
});

test("the end of a run: its frames grow from the column into a row, and give way to a new run's field", async () => {
  const s = session();
  const { screen } = s;
  await screen.show(nightScene(5));
  await s.wait(() => !screen.waiting);
  const row = rowSlot(W, H, 2);
  let shut = 0;
  void screen.close(s.time).then((t) => (shut = t));
  await s.wait(() => shut > 0);
  await s.until(shut);
  await screen.prepare(over);
  const dark = s.bright(row);
  screen.bring(s.time);
  await s.until(s.time + TIME.swap + TIME.grow);
  await s.wait(() => !screen.waiting);
  expect(s.bright(row)).toBeGreaterThan(dark + 2);
  expect(screen.frameAt(...middle(row))).toBeNull(); // the row's frames are not watched: the record's are
  await expect(screen.close(s.time)).resolves.toBe(s.time); // there is no field to close
  expect(() => screen.play(whole.night, [], whole.night, [])).toThrow("not on the over scene");

  // a new run's field, and another at once, before the row has gone
  for (const n of [1, 2]) {
    await screen.prepare(nightScene(n));
    screen.bring(s.time);
    await s.until(s.time + 0.3);
  }
  await s.until(s.time + TIME.swap + 0.2);
  expect(screen.place).toEqual(layout(W, H));
  expect(s.bright(FIELD)).toBeGreaterThan(5);
  // a scene got ready and never brought on is let go of for another, or when something else is shown
  void screen.prepare(nightScene(3));
  void screen.prepare(nightScene(4));
  let told = -1;
  void screen.close(s.time).then((t) => (told = t));
  await screen.show(over);
  expect(told).toBe(0); // and whoever waited for the field to close is told it will not
  await screen.resize(W, H);
  expect(screen.place).toEqual(overLayout(W, H));
});

test("a turn played before its night has come on is played on it, not on the scene still there", async () => {
  const [first, second] = [replay(LOST.seed, "").night, replay(LOST.seed, LOST.moves.slice(0, 1)).night];
  const events = second.events.slice(first.events.length);
  const played = async (waits: boolean): Promise<Session> => {
    const s = session({ still: true });
    await s.screen.show(over);
    await s.screen.prepare({ kind: "night", night: first, seed: lost.seed, frames: [] });
    s.screen.bring(s.time);
    if (waits) await s.until(s.time + TIME.swap + 0.5);
    const cues = schedule(events, s.time);
    s.screen.play(first, events, second, cues);
    await s.until(ends(cues) + 1);
    return s;
  };
  const after = await (await played(true)).settled();
  const early = await (await played(false)).settled();
  expect(early.every((v, i) => v === after[i])).toBe(true);
});

test("turns that come faster than the paint can be laid end as turns that wait for it do, to the pixel", async () => {
  const played = async (waits: boolean): Promise<Session> => {
    const s = session({ still: true });
    let { run } = newRun(LOST.seed);
    await s.screen.show({ kind: "night", night: run.night, seed: lost.seed, frames: [] });
    let last = 0;
    for (let k = 1; k <= LOST.moves.length; k++) {
      const next = replay(LOST.seed, LOST.moves.slice(0, k));
      const events = next.night.events.slice(run.night.events.length);
      const cues = schedule(events, s.time);
      s.screen.play(run.night, events, next.night, cues);
      run = next;
      last = ends(cues) + 1;
      await s.until(waits ? last : s.time + 0.1);
    }
    await s.until(last);
    return s;
  };
  const slow = await (await played(true)).settled();
  const fast = await (await played(false)).settled();
  expect(fast.every((v, i) => v === slow[i])).toBe(true);
});

test("the record: looked back along, an old night watched in its frame, and left", async () => {
  const s = session();
  const { screen } = s;
  // enough runs that some are far out of sight, one of them left on its second night
  const runs: Earlier[] = [{ frames: kept.slice(0, 2), whole: false }];
  for (let k = 0; k < 4; k++) runs.push({ frames: kept, whole: true });
  runs.push({ frames: [lost], whole: false });
  screen.record(runs);
  await screen.show(nightScene(1));
  screen.park();
  await s.until(0.5);
  expect(screen.away).toBe(false);
  screen.look({ runs: -1 }, s.time);
  await s.until(s.time + 1.5);
  expect(screen.away).toBe(true);
  await s.wait(() => !screen.waiting);
  await s.until(s.time + 0.3);
  // along the row, some frame in sight is a night's
  const { frame, y } = record(W, H, runs.length);
  const found = Array.from({ length: W / 4 }, (_, k) => screen.frameAt(k * 4, y + frame.h / 2)).find((f) => f !== null);
  if (!found) throw new Error("no frame of the record is in sight");
  expect(found.kept).toBe(lost);
  // watched: its strokes come again, in about six seconds, and it is over by itself
  screen.watch(found, s.time);
  expect(screen.watched).toBe(true);
  await s.until(s.time + 3);
  const shots = [s.pixels()];
  await s.until(s.time + 1.5);
  shots.push(s.pixels());
  expect(shots[0]).not.toEqual(shots[1]);
  await s.until(s.time + 6);
  expect(screen.watched).toBe(false);
  screen.watch(found, s.time);
  screen.watch(found, s.time); // the same again stops it
  expect(screen.watched).toBe(false);

  // to the title, past every run; the pictures no longer near are let go of
  screen.look("title", s.time);
  await s.until(s.time + 2);
  expect(s.bright(SCREEN)).toBeGreaterThan(5);
  await screen.resize(W, H); // the view stays where it was
  await s.until(s.time + 0.5);
  expect(screen.away).toBe(true);
  // nearly at the field, both are in sight
  screen.look("field", s.time);
  await s.until(s.time + 2);
  screen.look(-W / 2, s.time);
  await s.until(s.time + 1);
  screen.look("field", s.time);
  await s.until(s.time + 1);
  expect(screen.away).toBe(false);
});

test("with no record the title is beside the field, and both are drawn as the view goes between them", async () => {
  const s = session({ still: true });
  await s.screen.show(nightScene(1));
  s.screen.park();
  await Promise.resolve(); // the title is parked once what waited for the field has been told
  s.screen.look(-W / 2, s.time);
  // these frames follow at once, so that no answer of the worker comes between them
  for (; s.time < 3; s.time += 0.1) s.frame();
  // half and half: the field on the right, and on the left nothing until the title has been painted, then its lines
  expect(s.bright([(3 * W) / 4, 0, W, H])).toBeGreaterThan(4);
  expect(s.bright([0, 0, W / 4, H])).toBeLessThan(2);
  await s.wait(() => s.bright([0, 0, W / 4, H]) > 20);
});

test("with reduced motion, strokes are whole at once, and a change of scene is a fade from black", async () => {
  const { s, run } = await begun({ reduced: true });
  const { screen } = s;
  expect(screen.away).toBe(false);
  const moving = await moved(s, run, WHOLE.moves.slice(0, 1));
  expect(moving.events.length).toBeGreaterThan(0);
  const open = s.colour(FIELD);
  let shut = 0;
  void screen.close(s.time).then((t) => (shut = t));
  await s.wait(() => shut > 0);
  expect(s.colour(FIELD)).toBeLessThan(open / 2); // closed at once, not row by row
  await screen.prepare(nightScene(2));
  screen.bring(s.time);
  screen.frame(s.time);
  expect(s.bright(SCREEN)).toBeLessThan(1);
  await s.until(s.time + 0.5);
  expect(s.colour(FIELD)).toBeGreaterThan(open / 2);
});

// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// Where the player is (docs/tech.md §4): the title, then a run, night by night, then the run's frames in a row. Every
// launch passes from the title along the record of earlier runs to the run in progress, or to a new one.
import { fnv } from "./core/rng.ts";
import { newRun, replay, step, survivorsOf } from "./core/step.ts";
import type { Action, Event, Night, Run } from "./core/types.ts";
import { TIME, locked, schedule } from "./director/director.ts";
import type { Cue } from "./director/director.ts";
import { flicks } from "./core/field.ts";
import { Hands } from "./input/hand.ts";
import type { Point } from "./input/hand.ts";
import { NO_HAND } from "./screen/marks.ts";
import type { Hand } from "./screen/marks.ts";
import type { Earlier, Kept, Scene, Screen } from "./screen/screen.ts";
import type { Sound } from "./sound/sound.ts";
import { emptyOf } from "./screen/view.ts";
import { firstTime, flicked, keep, record, saveRun, savedRun } from "./store.ts";

/** The first run anyone plays is this one: on its first night a light can go out in one flick (docs/tech.md §3.5). */
const FIRST_SEED = "first-0";
/** The hint: after this long untouched, every this long, shown for this long. */
const HINT_AFTER = 8.8,
  HINT_EVERY = 3,
  HINT_SHOWN = 1.4;

/** `setting`: a change of scene is under way, and input is refused until it is done. */
type Where = "entrance" | "setting" | "night" | "over";

/** Eight characters from the browser's randomness: a run's seed. */
function freshSeed(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(bytes, (b) => "abcdefghijklmnopqrstuvwxyz234567"[b & 31]).join("");
}

export class App {
  private screen: Screen;
  private readonly sound: Sound;
  private readonly hands: Hands;
  private where: Where = "entrance";
  private run: Run | null = null;
  private cues: Cue[] = [];
  /** The hand acts on the night only when nothing is moving. */
  private open = false;
  /** The hand as the player last left it, and when the player last did anything: for the first run's hint. */
  private hand: Hand = NO_HAND;
  private touched = 0;
  /** A light has been flicked here, ever: the hint is never shown again. */
  private taught = !firstTime();
  /** Counts the resizes: a change of scene that finds the count moved on has been overtaken, and stops. */
  private generation = 0;

  constructor(screen: Screen, sound: Sound) {
    this.screen = screen;
    this.sound = sound;
    this.hands = new Hands(
      (action) => {
        this.act(action);
      },
      (hand) => {
        this.hand = hand;
        this.screen.held(hand);
      },
    );
  }

  /** The picture and the sound are given the same cues, so that each thing is heard when it is seen. */
  private cue(cues: Cue[]): void {
    this.cues = cues;
    this.sound.cues(cues, App.now());
  }

  /** The time every cue is on, in seconds. */
  private static now(): number {
    return performance.now() / 1000;
  }

  /** The game opens: its title is drawn stroke by stroke, and the record is set out beyond it. */
  begin(): Promise<void> {
    const shown = this.screen.show({ kind: "title", entrance: true });
    this.screen.record(earlier());
    return shown;
  }

  /**
   * The player looks along the record: by some pixels towards the field, or to the title or the field. While the view
   * is away from the field, the field takes no input and the score is quieter.
   */
  look(to: number | { runs: number } | "title" | "field"): void {
    if (this.where === "entrance") return;
    this.screen.look(to, App.now());
    this.hands.drop();
    this.sound.aside(this.screen.away);
  }
  /**
   * A press, in screen pixels, before anything else takes it: a press on a finished night's frame plays it again; a
   * press while one plays stops it. True if it was taken.
   */
  touch(x: number, y: number): boolean {
    if (this.where === "entrance") return false;
    const now = App.now();
    if (this.screen.watched) {
      this.screen.watch(null, now);
      return true;
    }
    const frame = this.screen.frameAt(x, y);
    if (frame === null) return false;
    this.screen.watch(frame, now);
    return true;
  }

  /**
   * The screen's graphics context was lost and is back (docs/tech.md §6.4): a new screen, and on it everything as it
   * stands, rebuilt from the run's own state. The run itself never left the CPU.
   */
  restore(screen: Screen): void {
    this.screen = screen;
    this.generation++;
    screen.record(earlier());
    const run = this.run;
    if (this.where === "entrance" || run === null) {
      this.cues = [];
      void screen.show({ kind: "title" });
      return;
    }
    this.atRest(run, this.where === "setting");
    // the record was within reach before the context was lost: it is again, once the field is back
    screen.park();
  }

  /**
   * The run shown at rest, as it stands: its night, or its end. `cutShort`: a change of scene was under way and will
   * not finish, so its sound is brought to rest as well (the voices of a new night come in only on its arrivals, which
   * will now never be played).
   */
  private atRest(run: Run, cutShort: boolean): void {
    this.cues = [];
    if (run.phase === "over") {
      void this.screen.show(overScene(run));
      this.where = "over";
      if (cutShort) {
        this.sound.begin(run, true);
        this.sound.over(survivorsOf(run));
      }
    } else {
      void this.screen.show(nightScene(run, run.night));
      this.where = "night";
      if (cutShort) this.sound.begin(run, true);
    }
  }

  /** The view is somewhere along the record. */
  get away(): boolean {
    return this.screen.away;
  }

  // ---------- what the page tells it ----------

  /**
   * A press, in cells on the field. Returns true if the game took it. `reach`: how far beyond a light's own cell a
   * press still lifts it, in cells; a fingertip is wider than a pointer's tip.
   */
  press(id: number, at: Point, reach = 0): boolean {
    const now = App.now();
    this.touched = now;
    this.sound.press(); // the first press is the one a browser lets start the sound
    if (this.where === "entrance") {
      this.enter();
      return true;
    }
    if (this.screen.away) {
      this.look("field");
      return true;
    }
    if (this.where === "over" && this.run !== null && !locked(this.cues, now)) {
      this.again(this.run);
      return true;
    }
    if (this.where !== "night" || this.run === null || locked(this.cues, now)) return false;
    if (this.run.phase !== "night") {
      this.onward();
      return true;
    }
    return this.hands.press(id, at, now, reach);
  }
  move(id: number, at: Point): void {
    this.hands.move(id, at, App.now());
  }
  release(id: number): void {
    this.hands.release(id, App.now());
  }
  lose(id: number): void {
    this.hands.lose(id);
  }
  /** A key, by its name. Returns true if the game used it. The function keys are the browser's, never the game's. */
  key(name: string): boolean {
    if (/^F\d{1,2}$/.test(name)) return false;
    const now = App.now();
    this.touched = now;
    if (this.where === "entrance") return this.press(-1, { x: -1, y: -1 });
    // along the record: Home and End always; ← and → whenever no light is lifted to aim
    const along = (): boolean => {
      if (name === "Home") this.look("title");
      else if (name === "End") this.look("field");
      else if (name === "ArrowLeft") this.look({ runs: -1 });
      else if (name === "ArrowRight") this.look({ runs: 1 });
      else return false;
      return true;
    };
    if (this.screen.away) return along() || this.press(-1, { x: -1, y: -1 });
    // a finished run takes any other key, as it takes any press (docs/tech.md §4)
    if (this.where === "over") return along() || this.press(-1, { x: -1, y: -1 });
    if (this.where !== "night" || this.run === null) return along();
    if (locked(this.cues, now)) return along();
    if (this.run.phase !== "night") {
      if (name === "Enter" || name === " ") this.onward();
      return along() || true;
    }
    return this.hands.key(name, now) || along();
  }
  keyUp(name: string): void {
    this.hands.keyUp(name);
  }
  /** The window lost focus: whatever is held is put down. */
  putDown(): void {
    this.hands.drop();
  }

  /**
   * The drawing buffer has a new size: whatever is held is put down and the screen is drawn again from the state of the
   * run. A change of scene under way is cut short, and its end shown at rest.
   */
  resize(w: number, h: number, turned = false): void {
    this.hands.drop();
    this.generation++;
    void this.screen.resize(w, h, turned);
    const run = this.run;
    if (this.where !== "setting" || run === null) return;
    this.atRest(run, true);
  }

  /** Every frame. */
  tick(): void {
    const now = App.now();
    const run = this.run;
    const open =
      this.where === "night" && run !== null && run.phase === "night" && !locked(this.cues, now) && !this.screen.away;
    if (open !== this.open) {
      this.open = open;
      this.hands.set(open && run !== null ? run.night : null);
      if (open) this.touched = Math.max(this.touched, now);
    }
    this.hint(now, open);
    if (open) this.hands.tick(now);
    // the score's tape wear follows the wall: the share of the field under paint
    const wall = run?.night.wall ?? "";
    this.sound.frame({ cover: wall.length ? (wall.split("1").length - 1) / wall.length : 0 });
    // a finished night stays for its hold, and then the next comes by itself; after the last, the run's frames come
    // together
    if (this.where === "night" && run !== null && !locked(this.cues, now)) {
      if (run.phase === "between") this.onward();
      else if (run.phase === "over") void this.finish(run, true);
    }
  }

  /**
   * The first run's hint: left untouched for 8.8 s with the field open, a faint afterimage shows a light sliding out
   * through a gate, and fades; every three seconds, until a light has once been flicked.
   */
  private hint(now: number, open: boolean): void {
    const idle = now - this.touched - HINT_AFTER;
    const run = this.run;
    const show =
      open && run !== null && idle >= 0 && this.hand.lifted === null && this.hand.ghost === null && !this.taught;
    const p = show ? (idle % HINT_EVERY) / HINT_SHOWN : 2;
    const flick = show && run !== null && p <= 1 ? flicks(run.night).find((f) => f.out) : undefined;
    const was = this.hand.hint ?? null;
    if (flick === undefined) {
      if (was !== null) this.screen.held((this.hand = { ...this.hand, hint: null }));
      return;
    }
    this.screen.held((this.hand = { ...this.hand, hint: { flick, p } }));
  }

  // ---------- the run ----------

  /** From the title: the run in progress, exactly as it was left, or a new one. */
  private enter(): void {
    const run = savedRun();
    if (run === null) void this.start(firstTime() ? FIRST_SEED : freshSeed(), false);
    else if (run.phase === "over") void this.finish(run, false);
    else void this.resume(run);
  }

  /** A new run: from the title, its field simply comes on; after another run, that run's frames give way to it. */
  private async start(seed: string, after: boolean): Promise<void> {
    const { run, events } = newRun(seed);
    saveRun(run);
    this.sound.begin(run, false);
    await this.advance(run, events, { close: after, cross: false, pass: !after });
  }

  /** The run that was left, at rest: its field comes on line by line, down to the traces. */
  private async resume(run: Run): Promise<void> {
    const generation = this.generation;
    this.where = "setting";
    this.run = run;
    this.sound.begin(run, true);
    await this.screen.prepare(nightScene(run, run.night));
    if (generation !== this.generation) return;
    const swap = App.now();
    this.cue([{ at: swap, dur: TIME.travel, lock: true, kind: "lock" }]);
    this.screen.pass(TIME.travel);
    this.screen.enter(run.night, [], run.night, [], swap, false);
    this.where = "night";
  }

  /**
   * The end of a run: the last field is closed, its picture going to the column as it is, and the five frames grow into
   * their row with the lights that came through beneath. It holds until a press.
   */
  private async finish(run: Run, close: boolean): Promise<void> {
    const generation = this.generation;
    this.where = "setting";
    this.run = run;
    const now = App.now();
    if (!close) this.sound.begin(run, true);
    if (close) this.sound.close(now);
    const closed = close ? this.screen.close(now) : Promise.resolve(now);
    const [shut] = await Promise.all([closed, this.screen.prepare(overScene(run))]);
    if (generation !== this.generation) return;
    const swap = Math.max(App.now(), close ? shut + TIME.dark : now);
    if (!close) this.screen.pass(TIME.travel);
    this.screen.bring(swap);
    const on = close ? TIME.swap : TIME.travel;
    this.cue([{ at: now, dur: swap + on + TIME.grow - now, lock: true, kind: "lock" }]);
    // the survivors' notes, upward, as their frames come together
    this.sound.over(survivorsOf(run), swap - App.now());
    this.where = "over";
  }

  /** A press on a finished run: it joins the record, and a new one begins with five again. */
  private again(run: Run): void {
    keep(run);
    this.screen.record(earlier());
    void this.start(freshSeed(), true);
  }

  /**
   * A night being set up. The field on the screen is closed by the wall, row by row; after a short pause on black the
   * new field's lines come on one by one; those who got out of the last night cross into it;
   * then its seed is laid and its traces appear. Input is refused while it happens.
   */
  private async advance(
    run: Run,
    events: Event[],
    how: { close: boolean; cross: boolean; pass?: boolean },
  ): Promise<void> {
    const generation = this.generation;
    this.where = "setting";
    this.run = run;
    const now = App.now();
    const closed = how.close ? this.screen.close(now) : Promise.resolve(now);
    if (how.close) this.sound.close(now);
    const scene = nightScene(run, emptyOf(run.night));
    const [shut] = await Promise.all([closed, this.screen.prepare(scene)]);
    if (generation !== this.generation) return;
    const swap = Math.max(App.now(), how.close ? shut + TIME.dark : now);
    // from the title the field is reached by the pass, and its night is set up once the view arrives
    if (how.pass === true) this.screen.pass(TIME.travel);
    // with no lights crossing from the last field, the new one is set up after part of its coming on
    const start = swap + (how.pass === true ? TIME.travel + TIME.arrival : TIME.swap * (how.cross ? 1 : 0.6));
    this.sound.open(swap);
    this.cue([{ at: now, dur: start - now, lock: true, kind: "lock" }, ...schedule(events, start)]);
    this.screen.enter(scene.night, events, run.night, this.cues, swap, how.cross);
    this.where = "night";
  }

  private act(action: Action): void {
    const run = this.run;
    const now = App.now();
    if (run === null || locked(this.cues, now)) return; // a press during the wall's move is dropped, not queued
    const done = step(run, action);
    if (done.events.length === 0) return;
    if (action.t === "flick") {
      flicked();
      this.taught = true;
    }
    saveRun(done.run);
    this.run = done.run;
    this.cue(schedule(done.events, now));
    this.screen.play(run.night, done.events, done.run.night, this.cues);
    this.open = false;
    this.hands.set(null);
  }

  /** On from a finished night: the next one, by itself. A press on a finished night is taken and does nothing more. */
  private onward(): void {
    const run = this.run;
    if (run?.phase !== "between" || this.where !== "night") return;
    const done = step(run, { t: "next" });
    saveRun(done.run);
    void this.advance(done.run, done.events, { close: true, cross: true });
  }
}

/** The picture's seed for a night: every random detail of its look comes from the run. */
const look = (seed: string, n: number): number => (fnv(`${seed}/${n}/look`) % 9000) + 1000;

/** Each earlier run as the screen shows it, once replayed: by its seed and moves. */
const replayed = new Map<string, Earlier>();

/**
 * Every earlier run, from the record, as the screen shows it (docs/tech.md §6.5). A run is replayed from its moves only
 * when its frames are first looked at, and once: a long record costs nothing until the view goes back along it.
 */
function earlier(): Earlier[] {
  return record().map((entry) => {
    const key = `${entry.seed}/${entry.moves}`;
    const shown = (): Earlier => {
      let known = replayed.get(key);
      if (known === undefined) {
        const run = replay(entry.seed, entry.moves);
        known = {
          frames: framesOf(run, [...run.finished, run.night]),
          whole: survivorsOf(run).length === 5,
        };
        replayed.set(key, known);
      }
      return known;
    };
    return {
      get frames() {
        return shown().frames;
      },
      get whole() {
        return shown().whole;
      },
    };
  });
}

/** This run's finished nights, as the screen shows them. */
const framesOf = (run: Run, nights: readonly Night[] = run.finished): Kept[] =>
  nights.map((night) => ({ night, seed: look(run.seed, night.n) }));

/** A night of this run on the field (as it stands, or as it is about to be set up), with the column beside it. */
const nightScene = (run: Run, night: Night): Extract<Scene, { kind: "night" }> => ({
  kind: "night",
  night,
  seed: look(run.seed, run.night.n),
  frames: framesOf(run),
});

/** A finished run: its five frames, with the lights that came through. */
const overScene = (run: Run): Scene => ({
  kind: "over",
  frames: framesOf(run, [...run.finished, run.night]),
  survivors: run.night.lights.filter((l) => l.fate === "out").map((l) => ({ id: l.id, ticks: l.ticks })),
});

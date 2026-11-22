// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// docs/tech.md §4: the app's states, with a screen and a sound that only record what they are told, a clock the test
// turns, and storage of its own. From the title to a new run; a flick played and saved; a run left and resumed; a
// resize and a lost context in the middle of a change; the end of a run and the next; the first run's hint.
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { App } from "../../src/app.ts";
import { flicks } from "../../src/core/field.ts";
import { movesOf, newRun, replay, step } from "../../src/core/step.ts";
import type { Run } from "../../src/core/types.ts";
import type { Hand } from "../../src/screen/marks.ts";
import type { Scene, Screen } from "../../src/screen/screen.ts";
import type { Sound } from "../../src/sound/sound.ts";

/** A screen that keeps what it is told, and answers at once. */
class FakeScreen {
  calls: string[] = [];
  shown: Scene[] = [];
  prepared: Scene[] = [];
  hands: Hand[] = [];
  away = false;
  watched = false;
  show(scene: Scene): Promise<void> {
    this.calls.push(`show ${scene.kind}`);
    this.shown.push(scene);
    return Promise.resolve();
  }
  prepare(scene: Scene): Promise<void> {
    this.calls.push(`prepare ${scene.kind}`);
    this.prepared.push(scene);
    return Promise.resolve();
  }
  close(at: number): Promise<number> {
    this.calls.push("close");
    return Promise.resolve(at + 1);
  }
  resize(): Promise<void> {
    this.calls.push("resize");
    return Promise.resolve();
  }
  record(): void {
    this.calls.push("record");
  }
  pass(): void {
    this.calls.push("pass");
  }
  bring(): void {
    this.calls.push("bring");
  }
  enter(): void {
    this.calls.push("enter");
  }
  play(): void {
    this.calls.push("play");
  }
  held(hand: Hand): void {
    this.hands.push(hand);
  }
  look(): void {
    this.calls.push("look");
  }
  frameAt(): null {
    return null;
  }
  watch(): void {
    this.calls.push("watch");
  }
  park(): void {
    this.calls.push("park");
  }
}

/** A sound that keeps what it is told. */
class FakeSound {
  calls: string[] = [];
  press(): void {
    this.calls.push("press");
  }
  begin(): void {
    this.calls.push("begin");
  }
  cues(): void {}
  frame(): void {}
  open(): void {}
  close(): void {
    this.calls.push("close");
  }
  over(): void {
    this.calls.push("over");
  }
  aside(): void {}
}

let clock = 0;
const items = new Map<string, string>();
beforeEach(() => {
  clock = 1000;
  items.clear();
  vi.spyOn(performance, "now").mockImplementation(() => clock * 1000);
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => void items.set(k, v),
    removeItem: (k: string) => void items.delete(k),
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** Lets the app's promises run, then moves the clock on by `seconds`, a tick at a time. */
async function later(app: App, seconds: number): Promise<void> {
  for (let k = 0; k < 4; k++) await Promise.resolve();
  for (let t = 0; t < seconds; t += 0.1) {
    clock += 0.1;
    app.tick();
    await Promise.resolve();
  }
}

function made(): { app: App; screen: FakeScreen; sound: FakeSound } {
  const screen = new FakeScreen(),
    sound = new FakeSound();
  return { app: new App(screen as unknown as Screen, sound as unknown as Sound), screen, sound };
}

const saved = (): Run | null => {
  const text = items.get("alyn.run.v2");
  return text === undefined ? null : (JSON.parse(text) as Run);
};

/** The key that lifts light `light`, and the arrow that flicks it `dir`. */
const keysFor = (light: number, dir: number): [string, string] => [
  String(light + 1),
  ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"][dir] ?? "ArrowUp",
];

describe("the app", () => {
  test("the title, then the first run: always the same first night, reached by the pass", async () => {
    const { app, screen, sound } = made();
    await app.begin();
    expect(screen.calls.slice(0, 2)).toEqual(["show title", "record"]);
    expect(app.press(1, { x: 0, y: 0 })).toBe(true);
    await later(app, 0.1);
    expect(sound.calls).toContain("begin");
    expect(screen.calls).toEqual(expect.arrayContaining(["prepare night", "pass", "enter"]));
    expect(saved()?.seed).toBe("first-0");
  });

  test("a flick, once the night is open, is played and saved, and the hint is never shown again", async () => {
    const { app, screen } = made();
    await app.begin();
    app.press(1, { x: 0, y: 0 });
    await later(app, 12);
    const run = saved();
    const flick = run && flicks(run.night)[0];
    if (!run || !flick) throw new Error("no night to play");
    const [lift, aim] = keysFor(flick.light, flick.dir);
    app.key(lift);
    app.key(aim);
    expect(app.key("Enter")).toBe(true);
    expect(screen.calls).toContain("play");
    expect(movesOf(saved() ?? run).length).toBe(movesOf(run).length + 1);
    expect(items.get("alyn.first.v1")).toBe("1");
  });

  test("the first run's hint: shown after 8.8 s untouched with the field open, a light sliding out", async () => {
    const { app, screen } = made();
    await app.begin();
    app.press(1, { x: 0, y: 0 });
    await later(app, 14);
    expect(screen.hands.some((h) => h.hint?.flick.out === true)).toBe(true);
  });

  test("a run left is resumed from the title exactly as it was", async () => {
    let { run } = newRun("left");
    const flick = flicks(run.night)[0];
    if (!flick) throw new Error("no move");
    run = step(run, { t: "flick", light: flick.light, dir: flick.dir }).run;
    items.set("alyn.run.v2", JSON.stringify(run));
    items.set("alyn.first.v1", "1");
    const { app, screen } = made();
    await app.begin();
    app.press(1, { x: 0, y: 0 });
    await later(app, 0.1);
    expect(screen.calls).toEqual(expect.arrayContaining(["prepare night", "pass", "enter"]));
    expect(saved()).toEqual(run);
  });

  test("a resize, or a lost context, in the middle of a change shows the run where it stands, at rest", async () => {
    const { app, screen, sound } = made();
    await app.begin();
    app.press(1, { x: 0, y: 0 });
    app.resize(800, 500);
    await later(app, 0.1);
    expect(screen.calls).toContain("resize");
    // the change was cut short: its voices, which would have come in on its arrivals, are brought in standing
    expect(sound.calls.filter((c) => c === "begin").length).toBe(2);
    const other = new FakeScreen();
    app.restore(other as unknown as Screen);
    expect(other.calls).toEqual(["record", "show night", "park"]);
  });

  test("a finished run: its frames, then, at a press, it joins the record and a new run begins", async () => {
    // a whole run, played to its end by always taking the first move
    let { run } = newRun("ended");
    for (let guard = 0; guard < 400 && run.phase !== "over"; guard++) {
      const flick = flicks(run.night)[0];
      run = step(run, run.phase === "between" ? { t: "next" } : flick ? { t: "flick", ...flick } : { t: "wait" }).run;
    }
    expect(run.phase).toBe("over");
    expect(replay("ended", movesOf(run))).toEqual(run);
    items.set("alyn.run.v2", JSON.stringify(run));
    items.set("alyn.first.v1", "1");
    const { app, screen, sound } = made();
    await app.begin();
    app.press(1, { x: 0, y: 0 });
    await later(app, 0.1);
    expect(screen.calls).toEqual(expect.arrayContaining(["prepare over", "bring"]));
    expect(sound.calls).toContain("over");
    await later(app, 10);
    expect(app.key("F5")).toBe(false); // the browser's keys stay the browser's: a reload, not a new run
    expect(app.key("F12")).toBe(false);
    expect(app.press(1, { x: 0, y: 0 })).toBe(true);
    await later(app, 0.1);
    const record = JSON.parse(items.get("alyn.record.v2") ?? "[]") as { seed: string }[];
    expect(record.map((e) => e.seed)).toEqual(["ended"]);
    expect(saved()?.seed).not.toBe("ended");
  });
});

// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// docs/tech.md §4: the app's states, with a screen and a sound that only record what they are told, a clock the test
// turns, and storage of its own. From the title to a new run; a flick played and saved; a run left and resumed; a
// resize and a lost context in the middle of a change; the end of a run and the next; the first run's hint.
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { App } from "../../src/app.ts";
import { STEP, flicks } from "../../src/core/field.ts";
import { decode, movesOf, newRun, replay, step } from "../../src/core/step.ts";
import type { Run } from "../../src/core/types.ts";
import type { Hand } from "../../src/screen/marks.ts";
import type { Earlier, Kept, Scene, Screen } from "../../src/screen/screen.ts";
import type { Sound } from "../../src/sound/sound.ts";

/** A screen that keeps what it is told, and answers at once. */
class FakeScreen {
  calls: string[] = [];
  shown: Scene[] = [];
  prepared: Scene[] = [];
  hands: Hand[] = [];
  away = false;
  watched = false;
  /** The frame under every point, if there is one; and the record, as it was last given. */
  frame: { key: string; kept: Kept } | null = null;
  runs: readonly Earlier[] = [];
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
  record(runs: readonly Earlier[]): void {
    this.calls.push("record");
    this.runs = runs;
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
  look(to: number | { runs: number } | "title" | "field"): void {
    this.calls.push(`look ${JSON.stringify(to)}`);
  }
  frameAt(): { key: string; kept: Kept } | null {
    return this.frame;
  }
  watch(which: { key: string } | null): void {
    this.calls.push(`watch ${which?.key ?? "nothing"}`);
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
  aside(away: boolean): void {
    this.calls.push(away ? "aside" : "back");
  }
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

/** A run played as far as `phase`, always by the first move there is. */
function playedTo(seed: string, phase: Run["phase"]): Run {
  let { run } = newRun(seed);
  for (let guard = 0; guard < 400 && run.phase !== phase; guard++) {
    const flick = flicks(run.night)[0];
    run = step(run, run.phase === "between" ? { t: "next" } : flick ? { t: "flick", ...flick } : { t: "wait" }).run;
  }
  expect(run.phase).toBe(phase);
  return run;
}

/** The app, opened, with this run left where it stands, or with none by someone who has played before. */
async function opened(run: Run | null): Promise<ReturnType<typeof made>> {
  if (run) items.set("alyn.run.v2", JSON.stringify(run));
  items.set("alyn.first.v1", "1");
  const it = made();
  await it.app.begin();
  return it;
}

/** Any press, or any key, at the title. */
const NOWHERE = { x: -1, y: -1 };

/** The key that lifts light `light`, and the arrow that flicks it `dir`. */
const keysFor = (light: number, dir: number): [string, string] => [
  String(light + 1),
  ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"][dir] ?? "ArrowUp",
];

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
  expect(screen.calls).toEqual(expect.arrayContaining(["prepare night", "pass", "bring"]));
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
  const run = playedTo("ended", "over");
  expect(replay("ended", movesOf(run))).toEqual(run);
  const { app, screen, sound } = await opened(run);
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

test("at the title nothing is looked at or watched, and any key but the browser's begins", async () => {
  const { app, screen } = await opened(null);
  app.look("title");
  expect(app.touch(0, 0)).toBe(false);
  expect(screen.calls).toEqual(["show title", "record"]);
  app.tick();
  expect(app.key("F1")).toBe(false);
  expect(app.key("x")).toBe(true);
  await later(app, 0.1);
  expect(screen.calls).toContain("enter");
  expect(saved()?.seed).toMatch(/^[a-z2-7]{8}$/); // the first run is only for someone's first
});

test("a light flicked with the pointer is played; one lost, or put down, stays where it is", async () => {
  const { app, screen } = await opened(null);
  app.press(1, NOWHERE);
  await later(app, 12);
  const run = saved();
  const flick = run && flicks(run.night)[0];
  const from = run?.night.lights.find((l) => l.id === flick?.light)?.at;
  if (!flick || from === null || from === undefined) throw new Error("no move to make");
  const at = { x: (from % 9) + 0.5, y: Math.floor(from / 9) + 0.5 };
  const [dx, dy] = STEP[flick.dir];
  const lift = (): void => {
    expect(app.press(1, at)).toBe(true);
    app.move(1, { x: at.x + dx, y: at.y + dy });
    expect(screen.hands.at(-1)?.ghost).toEqual(flick);
  };
  lift();
  app.lose(1);
  lift();
  app.putDown();
  app.release(1);
  expect(app.key(" ")).toBe(true);
  app.keyUp(" "); // a wait let go too soon
  expect(screen.calls).not.toContain("play");
  lift();
  app.release(1);
  expect(screen.calls).toContain("play");
  // while the wall moves, nothing is taken; the keys that look along the record always are
  expect(app.press(1, at)).toBe(false);
  expect([app.key("1"), app.key("ArrowLeft")]).toEqual([false, true]);
});

test("a wait held long enough is the wall's move, and the hint is still shown after it", async () => {
  items.set("alyn.run.v2", JSON.stringify(newRun("first-0").run));
  const { app, screen } = made();
  await app.begin();
  app.press(1, NOWHERE);
  await later(app, 4);
  app.key(" ");
  await later(app, 2);
  expect(screen.calls).toContain("play");
  expect(movesOf(saved() as Run)).toBe("w");
  await later(app, 14);
  expect(screen.hands.some((h) => h.hint !== null)).toBe(true);
  const hints = screen.hands.length;
  app.look("title"); // and it goes when the view does
  screen.away = true;
  app.tick();
  expect(screen.hands.length).toBeGreaterThan(hints);
  expect(screen.hands.at(-1)?.hint).toBeNull();
});

test("along the record: the keys that look, the score aside, and back to the field at any other press or key", async () => {
  const { app, screen, sound } = await opened(newRun("left").run);
  app.press(1, NOWHERE);
  await later(app, 6);
  const looks = (act: () => unknown): string[] => {
    screen.calls.length = 0;
    act();
    return screen.calls;
  };
  expect(looks(() => app.key("Home"))).toEqual(['look "title"']);
  screen.away = true;
  expect(app.away).toBe(true);
  expect(looks(() => app.look(-40))).toEqual(["look -40"]);
  expect(sound.calls.at(-1)).toBe("aside");
  expect(looks(() => app.key("ArrowLeft"))).toEqual(['look {"runs":-1}']);
  expect(looks(() => app.key("ArrowRight"))).toEqual(['look {"runs":1}']);
  expect(looks(() => app.key("End"))).toEqual(['look "field"']);
  expect(looks(() => app.key("1"))).toEqual(['look "field"']);
  expect(looks(() => app.press(1, NOWHERE))).toEqual(['look "field"']);
  screen.away = false;
  app.look("field");
  expect(sound.calls.at(-1)).toBe("back");
});

test("a press on a finished night's frame plays it again, and a press while it plays stops it", async () => {
  const { app, screen } = await opened(newRun("left").run);
  app.press(1, NOWHERE);
  await later(app, 0.1);
  expect(app.touch(5, 5)).toBe(false);
  screen.frame = { key: "column/1", kept: { night: newRun("left").run.night, seed: 1 } };
  expect(app.touch(5, 5)).toBe(true);
  screen.watched = true;
  expect(app.touch(5, 5)).toBe(true);
  expect(screen.calls.slice(-2)).toEqual(["watch column/1", "watch nothing"]);
});

test("a finished night gives way to the next by itself, or at a press or a key", async () => {
  const run = playedTo("onward", "between");
  for (const go of [
    undefined,
    (app: App) => app.press(1, NOWHERE),
    (app: App) => app.key("Enter"),
    (app: App) => app.key(" "),
  ]) {
    const { app, screen, sound } = await opened(run);
    app.press(1, NOWHERE);
    for (let k = 0; k < 6; k++) await Promise.resolve();
    clock += 60; // long past the hold, before any frame
    expect(app.key("x")).toBe(true); // taken, and nothing comes of it
    expect(app.key("ArrowLeft")).toBe(true);
    expect(screen.calls).not.toContain("close");
    if (go) expect(go(app)).toBe(true);
    await later(app, 0.1);
    expect(screen.calls).toContain("close");
    expect(sound.calls).toContain("close");
    expect(saved()?.night.n).toBe(run.night.n + 1);
  }
});

test("the last night of a run ends in its frames, as it is played", async () => {
  // a run one action from its end
  const moves = movesOf(playedTo("ended", "over"));
  const run = replay("ended", moves.slice(0, -1));
  const { app, screen, sound } = await opened(run);
  app.press(1, NOWHERE);
  await later(app, 6);
  const last = decode(moves.slice(-1));
  if (last?.t !== "flick") throw new Error("the run does not end in a flick");
  for (const key of [...keysFor(last.light, last.dir), "Enter"]) app.key(key);
  expect(saved()?.phase).toBe("over");
  clock += 60; // the run is over, and no frame has come since: a press is taken, and nothing comes of it
  expect(app.press(1, NOWHERE)).toBe(true);
  expect(screen.calls).not.toContain("prepare over");
  await later(app, 0.3);
  expect(screen.calls).toEqual(expect.arrayContaining(["close", "prepare over", "bring"]));
  expect(screen.calls.filter((c) => c === "pass")).toHaveLength(1); // the one from the title
  expect(sound.calls).toEqual(expect.arrayContaining(["close", "over"]));
  // its frames are still coming together: a press waits for them; the record can be looked along
  expect(app.press(1, NOWHERE)).toBe(false);
  expect(app.key("ArrowLeft")).toBe(true);
  await later(app, 10);
  expect(app.key("x")).toBe(true);
  await later(app, 0.1);
  expect(saved()?.seed).not.toBe("ended");
});

test("the record: a run is replayed when its frames are looked at, and once", async () => {
  const run = playedTo("ended", "over");
  items.set("alyn.record.v2", JSON.stringify([{ seed: run.seed, moves: movesOf(run) }]));
  const { screen } = await opened(null);
  const [first] = screen.runs;
  expect(first?.frames.map((f) => f.night)).toEqual([...run.finished, run.night]);
  expect(first?.whole).toBe(run.night.lights.every((l) => l.fate === "out"));
  const again = await opened(null);
  expect(again.screen.runs[0]?.frames).toBe(first?.frames);
});

test("a change of scene overtaken by a resize stops, whichever it was", async () => {
  for (const [run, shows] of [
    [newRun("left").run, "show night"],
    [playedTo("ended", "over"), "show over"],
  ] as const) {
    const { app, screen, sound } = await opened(run);
    app.press(1, NOWHERE);
    expect(app.key("x")).toBe(false); // it is under way
    app.resize(800, 500, true);
    await later(app, 0.1);
    expect(screen.calls).toContain(shows);
    expect(screen.calls).not.toContain("bring");
    expect(sound.calls.filter((c) => c === "begin")).toHaveLength(2);
    expect(sound.calls.includes("over")).toBe(run.phase === "over");
  }
});

test("a context lost at the title, or with everything at rest, comes back as it stood, and the sound goes on", async () => {
  const { app, sound } = await opened(newRun("left").run);
  const title = new FakeScreen();
  app.restore(title as unknown as Screen);
  expect(title.calls).toEqual(["record", "show title"]);
  app.press(1, NOWHERE);
  await later(app, 6);
  const heard = sound.calls.length;
  const night = new FakeScreen();
  app.restore(night as unknown as Screen);
  expect(night.calls).toEqual(["record", "show night", "park"]);
  app.resize(800, 500);
  expect(night.calls.at(-1)).toBe("resize");
  expect(sound.calls).toHaveLength(heard);
  const ended = await opened(playedTo("ended", "over"));
  ended.app.press(1, NOWHERE);
  await later(ended.app, 10);
  const over = new FakeScreen();
  const before = ended.sound.calls.length;
  ended.app.restore(over as unknown as Screen);
  expect(over.calls).toEqual(["record", "show over", "park"]);
  expect(ended.sound.calls).toHaveLength(before);
});

test("the end of a run is shown with the lights that came through, each with its ticks", async () => {
  const run = replay("w19", "ideqmfohemge.oaigegjijiwslj.cgnkowwwwsrswlik.hpcatjlilwrqrst.chjqlilono");
  const { app, screen } = await opened(run);
  app.press(1, NOWHERE);
  await later(app, 0.1);
  const scene = screen.prepared.at(-1);
  if (scene?.kind !== "over") throw new Error("the end is not shown");
  expect(scene.survivors).toEqual(run.night.lights.map(({ id, ticks }) => ({ id, ticks })));
  expect(scene.survivors).toHaveLength(5);
  expect(scene.frames).toHaveLength(5);
});

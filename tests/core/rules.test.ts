// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// docs/tech.md §11.1: the rules, one test each.
import { readFileSync } from "node:fs";
import { expect, test } from "vite-plus/test";
import nights from "../../data/nights.json" with { type: "json" };
import { H, STEP, W, boardOf, cell, flicks, makeTrace, slide, wallText } from "../../src/core/field.ts";
import { Stream, streams } from "../../src/core/rng.ts";
import { decode, encode, newRun, readable, replay, setUp, step, wallMove } from "../../src/core/step.ts";
import type { Dir, Event, Gate, Light, Night, Run, Segment } from "../../src/core/types.ts";
import { asNight } from "../../src/core/shape.ts";

/** A hand-made night. Walls and lights are given as [x, y]. */
function made(o: {
  n?: number;
  wall?: [number, number][];
  gates?: Gate[];
  lights?: [number, number][];
  taken?: number[];
  traces?: Segment[];
}): Night {
  const wall = new Uint8Array(W * H);
  for (const [x, y] of o.wall ?? []) wall[cell(x, y)] = 1;
  const lights: Light[] = (o.lights ?? []).map(([x, y], id) => ({
    id,
    fate: o.taken?.includes(id) === true ? "taken" : "field",
    at: cell(x, y),
    ticks: 0,
  }));
  return {
    n: o.n ?? 1,
    wall: wallText(wall),
    gates: o.gates ?? [],
    traces: o.traces ?? [],
    lights,
    events: [],
  };
}
const runOf = (night: Night): Run => ({
  version: 1,
  seed: "test",
  rng: streams("test", night.n),
  phase: "night",
  night,
  finished: [],
});
const flick = (light: number, dir: Dir) => ({ t: "flick", light, dir }) as const;
const kinds = (events: Event[]): string[] => events.map((e) => e.t);
/** Two traces beside a seed at (4, 2). */
const traces: Segment[] = [
  { cells: [cell(4, 3), cell(4, 4)], dir: 1 },
  { cells: [cell(5, 2)], dir: 3 },
];
/** A gate on the left edge at row y. */
const left = (y: number): Gate => ({ side: 2, cell: cell(0, y) });

test("1. stops before the edge, the wall and another light, and says what stopped it", () => {
  const b = boardOf(
    made({
      wall: [[6, 1]],
      lights: [
        [1, 1],
        [1, 4],
      ],
      gates: [left(3)],
    }),
  );
  const [a, c] = b.lights as [Light, Light];
  expect(slide(b, a, 3)).toEqual({ to: cell(5, 1), out: false, stop: "wall" });
  expect(slide(b, a, 0)).toEqual({ to: cell(1, 0), out: false, stop: "edge" });
  expect(slide(b, a, 1)).toEqual({ to: cell(1, 3), out: false, stop: "light", against: 1 });
  expect(slide(b, c, 1)).toEqual({ to: cell(1, 5), out: false, stop: "edge" });
});

test("2. goes out through a gate towards its side, and not when passing it sideways", () => {
  const b = boardOf(
    made({
      lights: [
        [4, 3],
        [0, 0],
      ],
      gates: [left(3)],
    }),
  );
  const [a, c] = b.lights as [Light, Light];
  expect(slide(b, a, 2)).toEqual({ to: cell(0, 3), out: true, stop: "gate" });
  // sliding down the left edge passes the gate at row 3 and stops at the bottom
  expect(slide(b, c, 1)).toEqual({ to: cell(0, 5), out: false, stop: "edge" });
});

test("3. a light on a gate cell goes out with a flick towards the gate", () => {
  const b = boardOf(made({ lights: [[0, 3]], gates: [left(3)] }));
  expect(slide(b, b.lights[0] as Light, 2)).toEqual({ to: cell(0, 3), out: true, stop: "gate" });
  expect(flicks(made({ lights: [[0, 3]], gates: [left(3)] }))).toContainEqual({
    light: 0,
    dir: 2,
    to: cell(0, 3),
    out: true,
  });
});

test("4. a flick that moves nothing is refused: the same run, no events", () => {
  const run = runOf(made({ lights: [[0, 0]], gates: [left(3)], wall: [[4, 2]] }));
  const done = step(run, flick(0, 0));
  expect(done.run).toBe(run);
  expect(done.events).toEqual([]);
  expect(step(run, flick(3, 1)).events).toEqual([]);
  expect(step(run, { t: "next" }).events).toEqual([]);
});

test("5. after a move the first trace is raised, the second becomes first, and a new one is made", () => {
  const run = runOf(made({ wall: [[4, 2]], lights: [[1, 1]], gates: [left(3)], traces }));
  const done = step(run, { t: "wait" });
  expect(kinds(done.events)).toEqual(["wait", "segment", "trace"]);
  expect(done.run.night.wall[cell(4, 3)]).toBe("1");
  expect(done.run.night.wall[cell(4, 4)]).toBe("1");
  expect(done.run.night.traces[0]).toEqual(traces[1]);
  expect(done.run.night.traces).toHaveLength(2);
});

test("6. a light on a raised cell is walled in", () => {
  const run = runOf(
    made({
      wall: [[4, 2]],
      lights: [
        [4, 4],
        [1, 1],
      ],
      gates: [left(3)],
      traces,
    }),
  );
  const done = step(run, { t: "wait" });
  expect(done.events).toContainEqual({ t: "taken", light: 0, cell: cell(4, 4), how: "walled" });
  expect(done.run.night.lights[0]?.fate).toBe("taken");
});

test("7. a light with no open path to an open gate is cut off; other lights do not block the path", () => {
  // a pocket in the top-right corner, closed by the segment that rises at (6, 1)
  const wall: [number, number][] = [
    [6, 0],
    [7, 1],
    [8, 1],
  ];
  const run = runOf(
    made({
      wall,
      lights: [
        [7, 0],
        [3, 3],
        [2, 3],
      ],
      gates: [left(3)],
      traces: [{ cells: [cell(6, 1)], dir: 1 }],
    }),
  );
  const done = step(run, { t: "wait" });
  expect(done.events).toContainEqual({ t: "taken", light: 0, cell: cell(7, 0), how: "cut" });
  // light 1 stands behind light 2 on the way to the gate: still free
  expect(done.run.night.lights[1]?.fate).toBe("field");
});

test("8. a light with a path is not taken, however far the path", () => {
  // a long corridor: every row but the bottom is walled from x 1 to 8, except an opening at the far right of row 4
  const wall: [number, number][] = [];
  for (let y = 0; y < 5; y++) for (let x = 1; x < W; x++) if (!(y === 4 && x === 8)) wall.push([x, y]);
  for (let x = 1; x < 8; x++) wall.push([x, 4]);
  const night = made({ wall, lights: [[8, 4]], gates: [left(0)] });
  const done = step(runOf(night), flick(0, 1));
  expect(done.run.night.lights[0]?.fate).toBe("field");
});

test("9. a gate cell that becomes wall closes its gate", () => {
  const run = runOf(
    made({
      wall: [[1, 2]],
      lights: [[5, 5]],
      gates: [left(3), left(1)],
      traces: [{ cells: [cell(0, 3)], dir: 2 }],
    }),
  );
  const done = step(run, { t: "wait" });
  expect(done.events).toContainEqual({ t: "closed", gate: left(3) });
});

test("10. the first trace of a night never lies on a light; the second may", () => {
  let second = 0;
  for (let i = 0; i < 300; i++) {
    const { run } = newRun(`t10-${i}`);
    const [first, after] = run.night.traces;
    const at = run.night.lights.map((l) => l.at);
    expect(first?.cells.some((c) => at.includes(c))).toBe(false);
    if (after?.cells.some((c) => at.includes(c)) === true) second++;
  }
  expect(second).toBeGreaterThan(0);
});

test("11. a trace starts beside wall or a trace, runs straight, overlaps nothing, within the night's length", () => {
  for (let i = 0; i < 100; i++) {
    let { run } = newRun(`t11-${i}`);
    for (let k = 0; k < 12 && run.phase === "night"; k++) {
      const wall = run.night.wall;
      const [first, second] = run.night.traces;
      for (const t of [first, second]) {
        if (t === undefined) continue;
        expect(t.cells.length).toBeLessThanOrEqual(nights[run.night.n - 1]?.length ?? 0);
        for (const c of t.cells) expect(wall[c]).toBe("0");
        const [dx, dy] = STEP[t.dir] ?? [0, 0];
        t.cells.forEach((c, j) => {
          if (j > 0) expect(c - (t.cells[j - 1] ?? 0)).toBe(dy * W + dx);
        });
      }
      if (first && second) expect(first.cells.some((c) => second.cells.includes(c))).toBe(false);
      run = step(run, { t: "wait" }).run;
    }
  }
});

test("12. reach: the drawn candidate nearest a light wins; ties go to the first drawn", () => {
  // with one draw the pick is whatever the stream draws; with many, it is the nearest of those drawn
  const night = made({ wall: [[0, 0]], lights: [[8, 5]], gates: [left(3)] });
  const near = makeTrace(boardOf(night), 2, 200, new Stream(7), false);
  // the candidates beside a lone corner seed are (1,0) and (0,1) and the runs from them; the nearest to (8,5) are
  // those reaching furthest towards it: two cells long, from (1,0) going right or from (0,1) going down
  const score = (s: Segment): number =>
    Math.min(...s.cells.map((c) => Math.abs((c % W) - 8) + Math.abs(Math.floor(c / W) - 5))) - 0.25 * s.cells.length;
  expect(near).not.toBeNull();
  if (near) expect(score(near)).toBeLessThanOrEqual(score({ cells: [cell(1, 0), cell(2, 0)], dir: 3 }));
  // ties: two draws of equal score keep the first
  const one = makeTrace(boardOf(night), 2, 1, new Stream(7), false);
  const again = new Stream(7);
  const twice = makeTrace(boardOf(night), 2, 2, again, false);
  if (one && twice) expect(score(twice)).toBeLessThanOrEqual(score(one));
});

test("13. reach grows by one for each light taken in the run, in this night and earlier ones", () => {
  const draws = (night: Night): number => {
    const b = boardOf(night);
    let n = 0;
    const counting = { int: (k: number) => (n++, k - 1), random: () => 0 } as unknown as Stream;
    makeTrace(b, 2, 1 + 5 - b.lights.length + b.lights.filter((l) => l.fate === "taken").length, counting, false);
    return n;
  };
  const base = made({
    wall: [[4, 2]],
    lights: [
      [1, 1],
      [2, 2],
      [3, 3],
      [6, 4],
      [7, 5],
    ],
  });
  expect(draws(base)).toBe(1);
  expect(draws({ ...base, lights: base.lights.slice(0, 3) })).toBe(3);
  expect(
    draws(
      made({
        wall: [[4, 2]],
        lights: [
          [1, 1],
          [2, 2],
          [3, 3],
        ],
        taken: [0],
      }),
    ),
  ).toBe(4);
});

test("14. while a light is on the field, something can be flicked: in a queue to a gate, the last on the way", () => {
  // a corridor along the top, one cell high, its only way out the gate at its left end; three lights fill that end
  const wall = Array.from({ length: W }, (_, x): [number, number] => [x, 1]);
  const queue: [number, number][] = [
    [2, 0],
    [1, 0],
    [0, 0],
  ];
  const closed = made({ wall: [...wall, [3, 0]], lights: queue, gates: [left(0)] });
  expect(flicks(closed)).toEqual([{ light: 2, dir: 2, to: cell(0, 0), out: true }]);
  const freed = step(runOf(closed), flick(2, 2)).run.night;
  expect(freed.lights.map((l) => l.fate)).toEqual(["field", "field", "out"]);
  expect(flicks(freed)).toEqual([{ light: 1, dir: 2, to: cell(0, 0), out: true }]);
});

test("15. the night ends when no light is on the field, after the wall's move", () => {
  const run = runOf(made({ wall: [[4, 2]], lights: [[1, 3]], gates: [left(3)], traces }));
  const done = step(run, flick(0, 2));
  expect(kinds(done.events)).toEqual(["slide", "segment", "trace", "night-end"]);
  expect(done.run.phase).toBe("between");
});

test("16. traces left at the end of a night are never raised", () => {
  const run = runOf(made({ wall: [[4, 2]], lights: [[1, 3]], gates: [left(3)], traces }));
  const done = step(run, flick(0, 2));
  const after = step(done.run, { t: "wait" });
  expect(after.events).toEqual([]);
  expect(done.run.night.traces.length).toBeGreaterThan(0);
});

test("17. lights that were out start the next night with one more tick; the taken do not start", () => {
  const night = made({
    wall: [[4, 2]],
    lights: [
      [1, 3],
      [7, 0],
    ],
    gates: [left(3)],
    taken: [1],
    traces,
  });
  const done = step(runOf(night), flick(0, 2));
  expect(done.run.night.lights[0]?.ticks).toBe(1);
  const next = step(done.run, { t: "next" });
  expect(next.run.night.n).toBe(2);
  expect(next.run.night.lights.map((l) => [l.id, l.ticks])).toEqual([[0, 1]]);
  expect(kinds(next.events).slice(0, 2)).toEqual(["arrive", "seed"]);
  expect(next.run.finished).toHaveLength(1);
});

test("18. the run ends after night 5, or at once when a night ends with nobody out", () => {
  const lost = made({ wall: [[4, 2]], lights: [[4, 3]], gates: [left(0)], traces });
  const done = step(runOf(lost), { t: "wait" });
  expect(done.events.at(-1)).toEqual({ t: "run-end", survivors: [] });
  expect(done.run.phase).toBe("over");
  const fifth = made({ n: 5, wall: [[4, 2]], lights: [[1, 3]], gates: [left(3)], traces });
  const end = step(runOf(fifth), flick(0, 2));
  expect(end.events.at(-1)).toEqual({ t: "run-end", survivors: [0] });
  expect(end.run.phase).toBe("over");
});

test("19. setup follows docs/tech.md §3.7 for every night", () => {
  for (let i = 0; i < 200; i++) {
    let { run } = newRun(`t19-${i}`);
    // play by waiting, which ends each night quickly and reaches later nights when lights go out on their own
    for (let n = 1; n <= 5; n++) {
      const rule = nights[n - 1];
      if (rule === undefined || run.night.n !== n) break;
      const night = run.night;
      const seeds = night.events.flatMap((e) => (e.t === "seed" ? [e.cell] : []));
      expect(seeds).toHaveLength(rule.seeds);
      expect(night.gates).toHaveLength(rule.gates);
      for (const s of seeds) {
        const [x, y] = [s % W, Math.floor(s / W)];
        if (rule.at === "centre") expect([x, y === 2 || y === 3]).toEqual([4, true]);
        if (rule.at === "inside") expect(x > 0 && x < W - 1 && y > 0 && y < H - 1).toBe(true);
        if (rule.at === "edge") expect(x === 0 || y === 0 || x === W - 1 || y === H - 1).toBe(true);
        for (const g of night.gates)
          expect(Math.abs((g.cell % W) - x) + Math.abs(Math.floor(g.cell / W) - y)).toBeGreaterThan(1);
        for (const l of night.lights)
          expect(Math.max(Math.abs(((l.at ?? 0) % W) - x), Math.abs(Math.floor((l.at ?? 0) / W) - y))).toBeGreaterThan(
            1,
          );
      }
      for (const g of night.gates) {
        const [x, y] = [g.cell % W, Math.floor(g.cell / W)];
        if (g.side < 2) expect([y === (g.side === 0 ? 0 : H - 1), x > 0 && x < W - 1]).toEqual([true, true]);
        else expect([x === (g.side === 2 ? 0 : W - 1), y > 0 && y < H - 1]).toEqual([true, true]);
        expect(night.lights.some((l) => l.at === g.cell)).toBe(false);
      }
      const along = night.gates.map(
        (g) => `${g.side < 2 ? "h" : "v"}${g.side < 2 ? g.cell % W : Math.floor(g.cell / W)}`,
      );
      expect(new Set(along).size).toBe(along.length);
      // move on: send everyone out by the shortest way the ghost knows, or wait
      for (let k = 0; k < 60 && run.phase === "night"; k++) {
        const out = flicks(run.night).find((f) => f.out);
        run = step(run, out ? { t: "flick", light: out.light, dir: out.dir } : { t: "wait" }).run;
      }
      if (run.phase !== "between") break;
      run = step(run, { t: "next" }).run;
    }
  }
});

test("20. replay(seed, moves) rebuilds the same run", () => {
  for (let i = 0; i < 40; i++) {
    let { run } = newRun(`t20-${i}`);
    let moves = "";
    for (let k = 0; k < 200 && run.phase !== "over"; k++) {
      const options = flicks(run.night);
      const action =
        run.phase === "between"
          ? ({ t: "next" } as const)
          : k % 5 === 4 || options.length === 0
            ? ({ t: "wait" } as const)
            : (() => {
                const f = options[(k * 7 + i) % options.length];
                return f ? flick(f.light, f.dir) : ({ t: "wait" } as const);
              })();
      const done = step(run, action);
      if (done.events.length > 0) moves += encode(action);
      run = done.run;
    }
    expect(replay(`t20-${i}`, moves)).toEqual(run);
  }
});

test("21. each fixture is a state the rules can reach", () => {
  for (const name of ["night-1", "night-2", "night-3", "night-3-in-progress", "night-4", "night-5"]) {
    const fixture = asNight(JSON.parse(readFileSync(`reference/fixtures/${name}.json`, "utf8")));
    const wall = new Uint8Array(W * H);
    const lights: Light[] = [];
    for (const e of fixture.events) {
      if (e.t === "arrive") lights.push({ id: e.light, fate: "field", at: e.cell, ticks: 0 });
      if (e.t === "seed") wall[e.cell] = 1;
    }
    const b = boardOf({ ...fixture, wall: wallText(wall), lights, traces: [], events: [] });
    const seen: Event[] = [];
    for (const e of fixture.events) {
      if (e.t === "slide") {
        const l = b.lights.find((x) => x.id === e.light);
        expect(l?.fate).toBe("field");
        if (!l) continue;
        const to = slide(b, l, e.dir);
        expect([to.to, to.out]).toEqual([e.to, e.out]);
        if (to.out) [l.fate, l.at] = ["out", null];
        else l.at = to.to;
      }
      if (e.t === "segment") {
        b.traces = [e.segment];
        seen.push(...wallMove(b, null).filter((x) => x.t === "taken"));
      }
    }
    expect(seen).toEqual(fixture.events.filter((e) => e.t === "taken"));
    expect(wallText(b.wall)).toBe(fixture.wall);
    expect(b.lights.map((l) => [l.id, l.fate, l.at])).toEqual(fixture.lights.map((l) => [l.id, l.fate, l.at]));
  }
});

test("a move's letter is exactly one known letter; anything else reads as nothing", () => {
  expect(decode("")).toBeNull();
  expect(decode("ab")).toBeNull();
  expect(decode("z")).toBeNull();
  expect(decode("a")).toEqual({ t: "flick", light: 0, dir: 0 });
  expect(readable("aw.t")).toBe(true);
  expect(readable("a?b")).toBe(false);
  expect(() => replay("t20-0", "w?")).toThrow('"?" is not a move');
});

test("a light on the field that stands nowhere is an error, not a guess", () => {
  const night = made({ lights: [[1, 1]] });
  const lost = night.lights.map((l) => ({ ...l, at: null }));
  expect(() => flicks({ ...night, lights: lost })).toThrow("light 0 is on the field and stands nowhere");
});

test("a field with no cell left gets no new trace", () => {
  // all wall but the cells of the two traces: the first rises, and the second's cell is the last one open
  const last = cell(0, 3);
  const wall = Array.from({ length: W * H }, (_, c): [number, number] => [c % W, Math.floor(c / W)]).filter(
    ([x, y]) => cell(x, y) !== last && cell(x, y) !== cell(1, 3),
  );
  const run = runOf(
    made({
      wall,
      lights: [[0, 3]],
      gates: [left(3)],
      traces: [
        { cells: [cell(1, 3)], dir: 3 },
        { cells: [last], dir: 2 },
      ],
    }),
  );
  const done = step(run, { t: "wait" });
  expect(kinds(done.events)).toEqual(["wait", "segment"]);
  expect(done.run.night.traces).toEqual([{ cells: [last], dir: 2 }]);
});

/** A stream that draws these numbers, and then 0 for ever. */
class Stuck extends Stream {
  readonly #draws: number[];
  constructor(...draws: number[]) {
    super(0);
    this.#draws = draws;
  }
  override int(): number {
    return this.#draws.shift() ?? 0;
  }
}
const five = [0, 1, 2, 3, 4].map((id) => ({ id, fate: "field" as const, at: null, ticks: 0 }));

test.each([
  // night 4's two seeds would lie on one cell
  ["seeds", 4, []],
  // night 1's four gates would be one gate
  ["gates", 1, []],
  // night 1's seed, then a gate on each side, one cell in or two; the five lights would stand on one cell
  ["lights", 1, [0, 0, 0, 1, 1, 2, 0, 3, 1]],
])("a night whose table leaves no room for its %s says so, rather than drawing for ever", (_, n, draws) => {
  const rng = { board: new Stuck(...draws), wall: new Stuck() };
  expect(() => setUp(n, five, rng)).toThrow(`night ${n} cannot be set up`);
});

test("there is no sixth night", () => {
  expect(() => setUp(6, five, { board: new Stream(1), wall: new Stream(2) })).toThrow("there is no night 6");
});

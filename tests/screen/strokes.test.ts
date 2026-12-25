// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// docs/tech.md §6.3: a stroke's paint goes on in the order the strokes were laid, even when the worker is slow. The
// worker answers in the order it was asked, so a stroke whose turn is already over goes on as soon as it comes; kept
// for a later turn, it would go on over the strokes laid since, and take their paint away where their boxes overlap.
import { expect, test } from "vite-plus/test";
import { flicks } from "../../src/core/field.ts";
import { newRun, step } from "../../src/core/step.ts";
import type { Run } from "../../src/core/types.ts";
import { schedule } from "../../src/director/director.ts";
import type { GL } from "../../src/screen/gl.ts";
import type { PaintDone, PaintJob } from "../../src/screen/paint.worker.ts";
import { makeStage, playOn, receive } from "../../src/screen/stage.ts";
import type { Picture, Stage, Studio } from "../../src/screen/stage.ts";

/** A WebGL that accepts everything and draws nothing: enough for a stage's bookkeeping. */
const gl = new Proxy({} as GL, {
  get: (_, name) => (typeof name === "string" && /^[A-Z_0-9]+$/.test(name) ? 0 : () => ({})),
});

/** A stage of the first night of a run, painted, that keeps what it asks the worker for; and a move played on it. */
function playing(): { stage: Stage; posted: (PaintJob & { id: number })[]; turn: () => (PaintJob & { id: number })[] } {
  const posted: (PaintJob & { id: number })[] = [];
  const studio: Studio = {
    gl,
    reduced: false,
    post: (stage, job) => {
      const id = posted.length + 1;
      posted.push({ ...job, id });
      stage.jobs.add(id);
      return id;
    },
    picture: (kept) => ({ key: "x", kept, stage: null, image: null }) as Picture,
  };
  let { run } = newRun("strokes");
  const stage = makeStage(studio, { kind: "night", night: run.night, seed: 1, frames: [] }, false, 480, 300);
  const w = stage.ref.w,
    h = stage.ref.h;
  receive(gl, stage, {
    id: 1,
    kind: "paint",
    w,
    h,
    top: new Uint8Array(w * h * 4),
    relief: new Float32Array(w * h * 4),
  });
  /** One move by the rules, played on the stage; the jobs it asked for. */
  const turn = (): (PaintJob & { id: number })[] => {
    const f = flicks(run.night)[0];
    if (f === undefined) throw new Error("no move");
    const before: Run = run;
    const done = step(run, { t: "flick", light: f.light, dir: f.dir });
    run = done.run;
    const from = posted.length;
    playOn(studio, stage, before.night, done.events, run.night, schedule(done.events, 0));
    return posted.slice(from);
  };
  return { stage, posted, turn };
}

test("a stroke whose answer comes after its turn is over goes on at once, not over the next", () => {
  const { stage, turn } = playing();
  const first = turn().find((j) => j.kind === "lay")?.id;
  if (first === undefined) throw new Error("the first move laid no stroke");
  turn(); // the next turn begins before the first stroke's answer has come
  const late: PaintDone = {
    id: first,
    kind: "lay",
    box: [10, 20, 30, 40],
    before: { top: new Uint8Array(20 * 20 * 4), relief: new Float32Array(20 * 20 * 4) },
    after: { top: new Uint8Array(20 * 20 * 4), relief: new Float32Array(20 * 20 * 4) },
  };
  receive(gl, stage, late);
  // it went on as it came: nothing of the first turn is left to go on later, over the second turn's strokes
  expect([...stage.strokes.laid.keys()].filter((k) => k.startsWith("1:"))).toEqual([]);
  expect(stage.paint.oldBox).toEqual([10, 20, 30, 40]);
});

test("a ground whose answer comes after its turn is over is let go, unless there is none yet to show", () => {
  const { stage, posted, turn } = playing();
  const answer = (job: PaintJob & { id: number }): void => {
    if (job.kind === "ground")
      receive(gl, stage, { id: job.id, kind: "ground", key: job.key, light: new Float32Array(3) });
  };
  const [first, second] = [turn(), turn()].map((jobs) => jobs.filter((j) => j.kind === "ground"));
  if (!first?.[0] || !second?.[0]) throw new Error("a move asked for no ground");
  const setUp = posted.find((j) => j.kind === "ground");
  if (setUp === undefined) throw new Error("the night asked for no ground");
  answer(setUp); // the night as it was before both turns: there is nothing else to show
  expect(stage.lit.grounds.size).toBe(1);
  answer(first[0]);
  expect(stage.lit.grounds.size).toBe(1);
  answer(second[0]);
  expect(stage.lit.grounds.size).toBe(2);
});

test("a turn can be played on a night alone", () => {
  const { stage } = playing();
  const night = stage.field?.after;
  if (night === undefined) throw new Error("the stage has no night");
  const studio = { gl, reduced: false, post: () => 0, picture: () => ({}) as Picture };
  const over = makeStage(studio, { kind: "over", frames: [], survivors: [] }, false, 480, 300);
  expect(() => {
    playOn(studio, over, night, [], night, []);
  }).toThrow("a turn can be played on a night, not on the over scene");
});

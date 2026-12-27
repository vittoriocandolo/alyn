// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// docs/tech.md §10: saving, resuming and the record, with storage that works, that is broken, and that holds rubbish.
import { expect, test } from "vite-plus/test";
import { flicks } from "../../src/core/field.ts";
import { movesOf, newRun, replay, step, survivorsOf } from "../../src/core/step.ts";
import type { Run } from "../../src/core/types.ts";
import { firstTime, flicked, keep, mute, muted, paced, record, saveRun, savedRun } from "../../src/store.ts";
import type { Shelf } from "../../src/store.ts";

const shelf = (): Shelf & { items: Map<string, string> } => {
  const items = new Map<string, string>();
  return {
    items,
    getItem: (k) => items.get(k) ?? null,
    setItem: (k, v) => {
      items.set(k, v);
    },
    removeItem: (k) => {
      items.delete(k);
    },
  };
};
const broken: Shelf = {
  getItem: () => {
    throw new Error("blocked");
  },
  setItem: () => {
    throw new Error("full");
  },
  removeItem: () => {
    throw new Error("blocked");
  },
};

/**
 * A run played by always getting a light out if one can go, or else taking the first flick there is, until `until`
 * holds or the run is over.
 */
function played(seed: string, until: (run: Run) => boolean): Run {
  let { run } = newRun(seed);
  while (!until(run) && run.phase !== "over") {
    const all = flicks(run.night);
    const f = all.find((x) => x.out) ?? all[0];
    run = step(
      run,
      run.phase === "between" ? { t: "next" } : f ? { t: "flick", light: f.light, dir: f.dir } : { t: "wait" },
    ).run;
  }
  return run;
}

test("a run saved after any step comes back exactly", () => {
  const s = shelf();
  const run = played("resume", (r) => r.night.n === 2 && r.night.events.length > 12);
  expect(run.night.n).toBe(2);
  saveRun(run, s);
  expect(savedRun(s)).toEqual(run);
});

test("a saved run that these rules would not have played is ignored and left alone", () => {
  const s = shelf();
  const run = played("resume", (r) => r.night.n === 2);
  saveRun({ ...run, night: { ...run.night, wall: "1".repeat(54) } }, s);
  expect(savedRun(s)).toBeNull();
  s.items.set("alyn.run.v2", "{ not json");
  expect(savedRun(s)).toBeNull();
  s.items.set("alyn.run.v2", JSON.stringify({ ...run, version: 2 }));
  expect(savedRun(s)).toBeNull();
  expect(s.items.get("alyn.run.v2")).toContain('"version":2');
});

test("a finished run joins the record and is no longer the run in progress", () => {
  const s = shelf();
  const run = played("record", (r) => r.phase === "over");
  saveRun(run, s);
  keep(run, s);
  expect(savedRun(s)).toBeNull();
  const [entry] = record(s);
  expect(entry?.seed).toBe("record");
  expect(entry).toEqual({ seed: "record", moves: movesOf(run) });
  // who came through is not kept: the replay gives it
  expect(survivorsOf(replay("record", entry?.moves ?? ""))).toEqual(survivorsOf(run));
});

test("the first record is read, its survivors dropped, and kept on in the new one", () => {
  const s = shelf();
  const first = played("first", (r) => r.phase === "over");
  s.items.set(
    "alyn.record.v1",
    JSON.stringify([{ seed: "first", moves: movesOf(first), survivors: [0, 1] }, { seed: 7 }]),
  );
  expect(record(s)).toEqual([{ seed: "first", moves: movesOf(first) }]);
  const run = played("next", (r) => r.phase === "over");
  keep(run, s);
  expect(record(s).map((e) => e.seed)).toEqual(["first", "next"]);
  expect(s.items.get("alyn.record.v1")).toContain('"survivors"'); // left as it was
});

test("a record that cannot be read is set aside as it was, and a new one begins with the run", () => {
  const s = shelf();
  s.items.set("alyn.record.v2", "rubbish");
  expect(record(s)).toEqual([]);
  const run = played("record", (r) => r.phase === "over");
  saveRun(run, s);
  keep(run, s);
  expect(s.items.get("alyn.record.unread")).toBe("rubbish");
  expect(record(s)).toEqual([{ seed: "record", moves: movesOf(run) }]);
  expect(savedRun(s)).toBeNull(); // it joined the record: it is no longer the run in progress
  // and the next run joins it too
  const next = played("next", (r) => r.phase === "over");
  keep(next, s);
  expect(record(s).map((e) => e.seed)).toEqual(["record", "next"]);
  expect(s.items.get("alyn.record.unread")).toBe("rubbish");
});

test("a first record that cannot be read is set aside too, and what is not a list is not a record", () => {
  const s = shelf();
  s.items.set("alyn.record.v1", '{"seed":"first"}');
  const run = played("next", (r) => r.phase === "over");
  keep(run, s);
  expect(s.items.get("alyn.record.unread")).toBe('{"seed":"first"}');
  expect(record(s).map((e) => e.seed)).toEqual(["next"]);
});

test("every record that cannot be read is kept, each once, beside the ones set aside before it", () => {
  const s = shelf();
  const ended = (seed: string): Run => played(seed, (r) => r.phase === "over");
  s.items.set("alyn.record.v2", "rubbish");
  keep(ended("one"), s);
  s.items.set("alyn.record.v2", "more rubbish");
  keep(ended("two"), s);
  s.items.set("alyn.record.v2", "rubbish"); // the same damage again: already kept as it is
  keep(ended("three"), s);
  s.items.set("alyn.record.v2", "{");
  keep(ended("four"), s);
  expect(s.items.get("alyn.record.unread")).toBe("rubbish");
  expect(s.items.get("alyn.record.unread.2")).toBe("more rubbish");
  expect(s.items.get("alyn.record.unread.3")).toBe("{");
  expect(s.items.has("alyn.record.unread.4")).toBe(false);
  expect(record(s).map((e) => e.seed)).toEqual(["four"]);
});

test("with storage blocked the game plays and forgets", () => {
  const run = played("blocked", (r) => r.phase === "over");
  expect(() => {
    saveRun(run, broken);
    keep(run, broken);
    flicked(broken);
  }).not.toThrow();
  expect(savedRun(broken)).toBeNull();
  expect(record(broken)).toEqual([]);
  expect(firstTime(broken)).toBe(false);
  expect(firstTime(null)).toBe(false);
});

test("a storage that cannot even be looked at is a blocked one", () => {
  const usual = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    get: () => {
      throw new Error("not allowed");
    },
  });
  try {
    mute(true);
    expect([savedRun(), record(), firstTime(), muted(), paced()]).toEqual([null, [], false, false, 0]);
  } finally {
    if (usual) Object.defineProperty(globalThis, "localStorage", usual);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
});

test("sound switched off stays off, and on again stays on", () => {
  const s = shelf();
  expect(muted(s)).toBe(false);
  mute(true, s);
  expect(muted(s)).toBe(true);
  mute(false, s);
  expect(muted(s)).toBe(false);
});

test("the first run is the first only once", () => {
  const s = shelf();
  expect(firstTime(s)).toBe(true);
  flicked(s);
  expect(firstTime(s)).toBe(false);
});

test("a record entry whose moves do not all read is passed over, not replayed as some other run", () => {
  const s = shelf();
  const run = played("kept", (r) => r.phase === "over");
  s.items.set(
    "alyn.record.v2",
    JSON.stringify([{ seed: "kept", moves: movesOf(run) }, { seed: "torn", moves: "ab?c" }, null, 7]),
  );
  expect(record(s).map((e) => e.seed)).toEqual(["kept"]);
});

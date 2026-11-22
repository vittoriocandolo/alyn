// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// What the game keeps between visits (docs/tech.md §10). Every access is wrapped: with storage blocked or full the game
// plays and forgets, and says nothing about it. A value that does not parse, or is of another version, is ignored and
// left alone.
import { movesOf, readable, replay } from "./core/step.ts";
import type { Run } from "./core/types.ts";

/**
 * A finished run, as the record keeps it (docs/tech.md §3.8): its seed and its moves, and nothing that replaying them
 * gives back. Who came through is read from the replay (`survivorsOf`).
 */
export type Entry = { seed: string; moves: string };

/** The part of `Storage` the game uses, so that tests can hand it their own. */
export type Shelf = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const RUN = "alyn.run.v2";
const RECORD = "alyn.record.v2";
/** The record as it was first kept, with each run's survivors beside its moves: read, never written. */
const RECORD_V1 = "alyn.record.v1";
/**
 * Records that could not be read, set aside as they were, never read or overwritten by the game: the first under
 * `alyn.record.unread`, each later one under `alyn.record.unread.2`, `.3`, and so on.
 */
const RECORD_UNREAD = "alyn.record.unread";
const FIRST = "alyn.first.v1";
const MUTE = "alyn.mute.v1";
const PACE = "alyn.pace.v2";

/** The browser's storage, or nothing if it cannot even be looked at. */
function browser(): Shelf | null {
  try {
    return globalThis.localStorage;
  } catch {
    return null;
  }
}

/** The value kept under `key`, or null if there is none; `failed` if storage cannot be read at all. */
function read(shelf: Shelf | null, key: string, failed: string | null = null): string | null {
  try {
    return shelf === null ? failed : shelf.getItem(key);
  } catch {
    return failed;
  }
}
function write(shelf: Shelf | null, key: string, value: string): void {
  try {
    shelf?.setItem(key, value);
  } catch {
    // blocked or full: the game plays and forgets
  }
}
function remove(shelf: Shelf | null, key: string): void {
  try {
    shelf?.removeItem(key);
  } catch {
    // as above
  }
}

/**
 * The run in progress, if one was saved and it is a run these rules would have played: it is replayed from its own
 * moves, and kept only if that gives it back exactly. So a run saved by other rules, or damaged, is never resumed.
 */
export function savedRun(shelf: Shelf | null = browser()): Run | null {
  const text = read(shelf, RUN);
  if (text === null) return null;
  try {
    const run = JSON.parse(text) as Run;
    if (run.version !== 1 || typeof run.seed !== "string") return null;
    return JSON.stringify(replay(run.seed, movesOf(run))) === JSON.stringify(run) ? run : null;
  } catch {
    return null;
  }
}

/** After every step. */
export function saveRun(run: Run, shelf: Shelf | null = browser()): void {
  write(shelf, RUN, JSON.stringify(run));
}

/** Every finished run, oldest first. Entries that are not entries are passed over. */
export function record(shelf: Shelf | null = browser()): Entry[] {
  return kept(shelf) ?? [];
}

/** The record: the current one, or the first one if none has been kept since; null if what is there cannot be read. */
function kept(shelf: Shelf | null): Entry[] | null {
  const now = read(shelf, RECORD);
  if (now !== null) return parseRecord(now);
  const first = read(shelf, RECORD_V1);
  return first === null ? [] : parseRecord(first);
}

/**
 * A run has ended and the player has moved on: it joins the record and is no longer the run in progress. A record that
 * cannot be read is not lost: it is set aside, as it was (`setAside`), and a new record begins with this run, so that
 * one damaged value never stops the record for good.
 */
export function keep(run: Run, shelf: Shelf | null = browser()): void {
  let all = kept(shelf);
  if (all === null) {
    const text = read(shelf, RECORD) ?? read(shelf, RECORD_V1);
    if (text !== null) setAside(text, shelf);
    all = [];
  }
  all.push({ seed: run.seed, moves: movesOf(run) });
  write(shelf, RECORD, JSON.stringify(all));
  remove(shelf, RUN);
}

/**
 * An unreadable record, kept beside every one set aside before it, under the first free key: `alyn.record.unread`, then
 * `alyn.record.unread.2`, `.3`, and so on. One already set aside as it is is not kept twice.
 */
function setAside(text: string, shelf: Shelf | null): void {
  for (let n = 1; ; n++) {
    const key = n === 1 ? RECORD_UNREAD : `${RECORD_UNREAD}.${n}`;
    const there = read(shelf, key);
    if (there === text) return;
    if (there === null) {
      write(shelf, key, text);
      return;
    }
  }
}

/** No light has ever been flicked here: the next run is the first run, with its fixed seed. */
export function firstTime(shelf: Shelf | null = browser()): boolean {
  // storage that cannot be read counts as a visit before: a fresh run, like any other
  return read(shelf, FIRST, "1") === null;
}
export function flicked(shelf: Shelf | null = browser()): void {
  write(shelf, FIRST, "1");
}

/** Sound was switched off with M, and stays off. */
export function muted(shelf: Shelf | null = browser()): boolean {
  return read(shelf, MUTE) === "1";
}
export function mute(off: boolean, shelf: Shelf | null = browser()): void {
  write(shelf, MUTE, off ? "1" : "0");
}

/**
 * A kept record, read: null if it is not a list at all; otherwise its entries, each its seed and moves, and anything
 * that is not an entry passed over. (The first record's survivors are dropped: the replay gives them.)
 */
function parseRecord(text: string): Entry[] | null {
  let all: unknown;
  try {
    all = JSON.parse(text);
  } catch {
    return null;
  }
  if (!Array.isArray(all)) return null;
  return all.flatMap((e: unknown): Entry[] => {
    if (typeof e !== "object" || e === null) return [];
    const { seed, moves } = e as Record<string, unknown>;
    // a run whose moves do not all read would be replayed as some other run: it is passed over
    return typeof seed === "string" && typeof moves === "string" && readable(moves) ? [{ seed, moves }] : [];
  });
}

/** How long a step down is remembered: after a week it is measured afresh. */
const PACE_KEPT = 7 * 24 * 3600 * 1000;

/** How many steps down from full resolution this device was found to need (`src/pace.ts`); 0 if never measured. */
export function paced(shelf: Shelf | null = browser(), now = Date.now()): number {
  const [step = NaN, at = NaN] = (read(shelf, PACE) ?? "").split("@").map(Number);
  // a step kept without its time was kept before steps were forgotten: it is forgotten now
  if (!Number.isInteger(step) || step <= 0 || !Number.isFinite(at) || now - at > PACE_KEPT) return 0;
  return step;
}
export function pace(step: number, shelf: Shelf | null = browser(), now = Date.now()): void {
  write(shelf, PACE, `${step}@${now}`);
}

// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// The marks in time: the traces, the lights and the frame of a night as they are at one moment of a turn, drawn over
// the ground every frame something moves. At rest this draws exactly what drawMarks and drawFrame draw, so a settled
// field is the reference's picture.
import type { Cell, Dir, Flick, Night } from "../core/types.ts";
import type { Cue } from "../director/director.ts";
import { progress } from "../director/director.ts";
import { C, DIRS, H } from "./data.ts";
import type { RGB } from "./data.ts";
import { FRAME_SEED, Lines, drawFrame, drawGlyph, resting, streak, trace } from "./light.ts";
import { cellCentre } from "./layout.ts";
import { hash } from "./noise.ts";

/** What the player's hand is doing, as the picture needs it. */
export type Hand = {
  /** The light lifted, if any. */
  lifted: number | null;
  /** The flick the aim would make: the ghost. */
  ghost: Flick | null;
  /** 0..1: how far a hold on the first trace has come. */
  hold: number;
  /** A refused flick: this light jolts this way, from this time. */
  jolt: { light: number; dir: Dir; at: number } | null;
  /**
   * The first run's hint: a faint afterimage of this flick, slid as far as `p` (0..1, out by 0.4, then fading). Only
   * ever a light getting out.
   */
  hint?: { flick: Flick; p: number } | null;
};

export const NO_HAND: Hand = { lifted: null, ghost: null, hold: 0, jolt: null, hint: null };

/** Where each living light is, at the reference scale: for its pulse. */
export type Living = { light: number; x: number; y: number };

/**
 * Lights that got out of the night before, where they rest beside its gates, and their ticks: they cross to this one.
 */
export type Origins = ReadonlyMap<number, { x: number; y: number; ticks: number }>;

const easeInOut = (p: number): number => (p < 0.5 ? 2 * p * p : 1 - 2 * (1 - p) * (1 - p));

const easeOut = (p: number): number => 1 - (1 - p) * (1 - p);
const mixRGB = (a: RGB, b: RGB, t: number): RGB => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];
/** How long a slide's afterimage takes to fade once the light has stopped, in seconds. */
const AFTERIMAGE = 0.35;
const JOLT = 0.12;

/** One moment of the field, as `drawLive` draws it: what every part reads. */
type Moment = {
  lines: Lines;
  view: Night;
  seed: number;
  cues: readonly Cue[];
  now: number;
  hand: Hand;
  origins: Origins;
  living: Living[];
  /** The middle of a cell, in pixels. */
  X: (c: Cell) => number;
  Y: (c: Cell) => number;
  /** The cues of a kind that are under way now, with how far each has come. */
  running: (kind: Cue["kind"]) => { cue: Cue; p: number }[];
  /** An unsteady brightness, thirty times a second. */
  flicker: (k: number) => number;
  /** How many nights a light has come through. */
  ticks: (id: number) => number;
};

/**
 * The live marks over the ground (docs/tech.md §6.2): the traces, the lights, the frame and those who got out, and what
 * the turn's cues are doing now (a slide, an arrival, the walled in, the cut off), the first run's hint and the ghost.
 * Returns where each living light is drawn, for its pulse. `steady`: nothing flickers.
 */
export function drawLive(
  lines: Lines,
  view: Night,
  seed: number,
  cues: readonly Cue[],
  now: number,
  hand: Hand,
  origins: Origins = new Map(),
  /** No flicker: a still picture, or reduced motion. */
  steady = false,
): Living[] {
  const { ox, oy, cell } = lines;
  const at: Moment = {
    lines,
    view,
    seed,
    cues,
    now,
    hand,
    origins,
    living: [],
    X: (c) => cellCentre(c, ox, oy, cell).x,
    Y: (c) => cellCentre(c, ox, oy, cell).y,
    running: (kind) =>
      cues.flatMap((cue) => {
        if (cue.kind !== kind) return [];
        const p = progress(cue, now);
        return p === null ? [] : [{ cue, p }];
      }),
    flicker: (k) => (steady ? 1 : 0.75 + 0.5 * hash(k, Math.floor(now * 30), seed)),
    ticks: (id) => view.lights.find((l) => l.id === id)?.ticks ?? 0,
  };
  drawTraces(at);
  drawField(at, whoIsHidden(at));
  drawOut(at);
  drawSlides(at);
  drawArrivals(at);
  drawWalledIn(at);
  drawCutOff(at);
  drawHint(at);
  drawGhost(at);
  return at.living;
}

/**
 * The traces: the next segment, and the one after it. While the wall is moving, what was the second is still drawn
 * as the second; when its brush ends it fills in to become the first, and the new second flickers in.
 */
function drawTraces(at: Moment): void {
  const { lines, view, seed, cues, now, hand, running, flicker } = at;
  const [first, second] = view.traces;
  const moving = cues.some((c) => (c.kind === "flare" || (c.kind === "brush" && !c.seed)) && progress(c, now) !== null);
  const coming = new Map<string, number>();
  for (const { cue, p } of running("trace")) if (cue.kind === "trace") coming.set(cue.segment.cells.join(","), p);
  const key = (s: { cells: Cell[] } | undefined): string => s?.cells.join(",") ?? "";
  const firstNew = coming.get(key(first));
  const secondNew = coming.get(key(second));
  const held = Math.max(hand.hold, ...running("pass").map(({ p }) => Math.min(1, p * 1.6)));
  if (first) {
    // drawn as it was drawn while it was the second: the same lines, from the same seed
    if (moving) trace(lines, first, 0.36, 0.5, true, seed + 8000);
    else if (firstNew !== undefined) trace(lines, first, firstNew, 0.42 * flicker(1), false, seed + 7000);
    else if (secondNew !== undefined) {
      // the old second fills in to become the first
      trace(lines, first, 0.36 * (1 - secondNew), 0.5, true, seed + 8000);
      trace(lines, first, secondNew, 0.42, false, seed + 7000);
    } else trace(lines, first, 1, 0.42 + 0.58 * held, false, seed + 7000);
  }
  if (second) {
    if (secondNew !== undefined) trace(lines, second, 0.36 * secondNew, 0.5 * flicker(2), true, seed + 8000);
    else trace(lines, second, 0.36, 0.5, true, seed + 8000);
  }
}

/** Those drawn by a cue rather than where the night says they stand. */
function whoIsHidden(at: Moment): Set<number> {
  const { view, cues, now, running } = at;
  const hidden = new Set<number>();
  for (const kind of ["slide", "stop", "cut"] as const)
    for (const { cue } of running(kind)) if ("light" in cue) hidden.add(cue.light);
  for (const cue of cues)
    if (cue.kind === "walled" && now >= cue.at && view.lights.some((l) => l.id === cue.light && l.fate === "field"))
      hidden.add(cue.light);
  return hidden;
}

/** The lights on the field, a jolted one pushed, a lifted one brighter. */
function drawField(at: Moment, hidden: ReadonlySet<number>): void {
  const { lines, view, seed, now, hand, living, X, Y } = at;
  const { cell } = at.lines;
  for (const l of view.lights) {
    if (l.fate !== "field" || l.at === null || hidden.has(l.id)) continue;
    let x = X(l.at),
      y = Y(l.at);
    const j = hand.jolt;
    if (j !== null && j.light === l.id && now - j.at < JOLT) {
      const [dx, dy] = DIRS[j.dir];
      const push = 4 * Math.sin((Math.PI * (now - j.at)) / JOLT) * (cell / 108);
      x += dx * push;
      y += dy * push;
    }
    drawGlyph(lines, x, y, l.id, C.white, hand.lifted === l.id ? 1.8 : 1.5, seed + 300 + l.id, {
      ticks: l.ticks,
    });
    living.push({ light: l.id, x, y });
  }
}

/** The frame: the edge, the gates, and those who got out. */
function drawOut(at: Moment): void {
  const { lines, view, living } = at;
  const { ox, oy, cell } = at.lines;
  drawFrame(lines, view);
  for (const r of resting(view, ox, oy, cell)) living.push({ light: r.light, x: r.x, y: r.y });
}

/** A slide: the glyph moving, its afterimage following; then the stop, one line into what stopped it and back. */
function drawSlides(at: Moment): void {
  const { lines, view, seed, cues, now, living, X, Y, ticks } = at;
  const { ox, oy, cell, p: line } = at.lines;
  for (const cue of cues) {
    if (cue.kind !== "slide") continue;
    const end = cue.at + cue.dur;
    const stop = cues.find((c) => c.kind === "stop" && c.e === cue.e);
    const settled = stop ? stop.at + stop.dur : end;
    if (now < cue.at || now > settled + AFTERIMAGE) continue;
    const ax = X(cue.from),
      ay = Y(cue.from);
    let bx = X(cue.to),
      by = Y(cue.to);
    if (cue.out) {
      const rest = resting(
        {
          ...view,
          events: [
            ...view.events,
            { t: "slide", light: cue.light, from: cue.from, to: cue.to, dir: cue.dir, out: true },
          ],
        },
        ox,
        oy,
        cell,
      ).find((r) => r.light === cue.light);
      if (rest) [bx, by] = [rest.x, rest.y];
    }
    const p = Math.min(1, (now - cue.at) / cue.dur);
    let x = ax + (bx - ax) * easeOut(p),
      y = ay + (by - ay) * easeOut(p);
    // the afterimage: bright behind the glyph while it moves, then fading into the burn-in
    const fade = now <= end ? 1 : Math.max(0, 1 - (now - end) / (settled - end + AFTERIMAGE));
    streak(lines, ax, ay, x, y, cell * 0.16, C.trail, 0.02 * fade, 0.3 * fade, seed + 400 + cue.e);
    if (now > settled) continue; // committed: the night draws it now
    if (now > end && !cue.out && stop) {
      const [dx, dy] = DIRS[cue.dir];
      const over = line * Math.sin(Math.PI * Math.min(1, (now - stop.at) / stop.dur));
      x += dx * over;
      y += dy * over;
    }
    const colour = cue.out ? mixRGB(C.white, C.out, Math.max(0, (p - 0.5) / 0.5)) : C.white;
    const k = cue.out ? 1.5 - 0.5 * Math.max(0, (p - 0.5) / 0.5) : 1.5;
    // at rest outside, it is drawn as the frame draws those who got out
    const sd = cue.out && p >= 1 ? FRAME_SEED + cue.light : seed + 300 + cue.light;
    drawGlyph(lines, x, y, cue.light, colour, k, sd, {
      ticks: ticks(cue.light),
    });
    living.push({ light: cue.light, x, y });
  }
}

/**
 * Lights arriving as a night is set up. One that got out of the night before crosses from where it rested beside that
 * night's gate, turning from the cold white of the way out back to white; the first night's fade in from black,
 * flickering.
 */
function drawArrivals(at: Moment): void {
  const { lines, view, seed, cues, now, origins, living, X, Y, flicker, ticks } = at;
  const { oy, cell } = at.lines;
  for (const cue of cues) {
    if (cue.kind !== "arrive" || view.lights.some((l) => l.id === cue.light)) continue;
    const from = origins.get(cue.light);
    const p = progress(cue, now);
    if (from === undefined) {
      if (p === null) continue;
      const k = 1.5 * Math.min(1, p * 2) * (p < 0.5 ? flicker(10 + cue.light) : 1);
      drawGlyph(lines, X(cue.cell), Y(cue.cell), cue.light, C.white, k, seed + 300 + cue.light, {
        ticks: ticks(cue.light),
      });
      living.push({ light: cue.light, x: X(cue.cell), y: Y(cue.cell) });
      continue;
    }
    if (now > cue.at + cue.dur) continue;
    const q = p === null ? 0 : easeInOut(p);
    // a light only ever moves straight: it slides along outside the edge it waited beside until it is level with its
    // place, then straight in, its afterimage following each leg
    const tx = X(cue.cell),
      ty = Y(cue.cell);
    const across = from.y < oy || from.y > oy + H * cell; // it waited above or below the field
    const cx = across ? tx : from.x,
      cy = across ? from.y : ty;
    const first = Math.abs(cx - from.x) + Math.abs(cy - from.y),
      second = Math.abs(tx - cx) + Math.abs(ty - cy);
    const gone = q * (first + second);
    const k = 0.22 * (1 - q * q);
    let x: number, y: number;
    if (gone <= first) {
      const f = first > 0 ? gone / first : 1;
      x = from.x + (cx - from.x) * f;
      y = from.y + (cy - from.y) * f;
      if (gone > 0) streak(lines, from.x, from.y, x, y, cell * 0.16, C.trail, 0.02, k, seed + 500 + cue.light);
    } else {
      const f = second > 0 ? (gone - first) / second : 1;
      x = cx + (tx - cx) * f;
      y = cy + (ty - cy) * f;
      if (first > 0) streak(lines, from.x, from.y, cx, cy, cell * 0.16, C.trail, 0.02, k * 0.6, seed + 500 + cue.light);
      streak(lines, cx, cy, x, y, cell * 0.16, C.trail, 0.02, k, seed + 520 + cue.light);
    }
    // waiting, it is drawn exactly as the frame draws those who got out, so nothing changes as the field changes
    drawGlyph(
      lines,
      x,
      y,
      cue.light,
      mixRGB(C.out, C.white, q),
      1 + 0.5 * q,
      q < 0.5 ? FRAME_SEED + cue.light : seed + 300 + cue.light,
      {
        ticks: from.ticks,
      },
    );
    living.push({ light: cue.light, x, y });
  }
}

/** The walled in: as the brush reaches one, its glyph flares white, then is left to show through the paint. */
function drawWalledIn(at: Moment): void {
  const { lines, view, seed, X, Y, running, ticks } = at;
  for (const { cue, p } of running("walled")) {
    if (cue.kind !== "walled") continue;
    if (p < 0.2) {
      const q = p / 0.2;
      drawGlyph(
        lines,
        X(cue.cell),
        Y(cue.cell),
        cue.light,
        mixRGB(C.white, C.hot, q),
        1.5 + 2.5 * Math.sin(Math.PI * q),
        seed + 300 + cue.light,
        {
          ticks: ticks(cue.light),
        },
      );
    } else if (view.lights.some((l) => l.id === cue.light && l.fate === "field")) {
      // the brush has not reached them yet: they are already under the paint
      drawGlyph(lines, X(cue.cell), Y(cue.cell), cue.light, C.takenUnder, 1.25, seed + 300 + cue.light, {
        ticks: ticks(cue.light),
      });
    }
  }
}

/** The cut off: each glyph turns magenta where it stands and drains upward. */
function drawCutOff(at: Moment): void {
  const { lines, seed, X, Y, running, ticks } = at;
  const { oy } = at.lines;
  for (const { cue, p } of running("cut")) {
    if (cue.kind !== "cut") continue;
    const x = X(cue.cell),
      y = Y(cue.cell);
    drawGlyph(lines, x, y, cue.light, C.taken, 1.35 * Math.min(1, p * 1.5), seed + 300 + cue.light, {
      ticks: ticks(cue.light),
      drain: 0.7 * easeOut(p),
      top: Math.round(oy),
    });
    if (p < 0.6)
      drawGlyph(lines, x, y, cue.light, C.white, 1.5 * (1 - p / 0.6) ** 2, seed + 300 + cue.light, {
        ticks: ticks(cue.light),
      });
  }
}

/** The first run's hint: an afterimage of a light sliding out through a gate, faint, and fading. */
function drawHint(at: Moment): void {
  const { lines, view, seed, hand, X, Y, ticks } = at;
  const { cell } = at.lines;
  const hint = hand.hint;
  if (!hint) return;
  const f = hint.flick;
  const from = view.lights.find((l) => l.id === f.light)?.at;
  if (from === null || from === undefined) return;
  const [dx, dy] = DIRS[f.dir];
  const ex = X(f.to) + (f.out ? dx * cell : 0),
    ey = Y(f.to) + (f.out ? dy * cell : 0);
  const along = easeInOut(Math.min(1, hint.p / 0.4));
  const fade = hint.p < 0.4 ? 1 : (1 - (hint.p - 0.4) / 0.6) ** 2;
  const x = X(from) + (ex - X(from)) * along,
    y = Y(from) + (ey - Y(from)) * along;
  streak(lines, X(from), Y(from), x, y, cell * 0.12, C.trail, 0.02 * fade, 0.12 * fade, seed + 78);
  drawGlyph(lines, x, y, f.light, C.out, 0.45 * fade, seed + 300 + f.light, {
    ticks: ticks(f.light),
  });
}

/** The ghost of an aimed flick: where the light would stop. */
function drawGhost(at: Moment): void {
  const { lines, view, seed, hand, X, Y, ticks } = at;
  const { cell } = at.lines;
  const g = hand.ghost;
  if (g === null) return;
  const from = view.lights.find((l) => l.id === g.light)?.at;
  if (from === null || from === undefined) return;
  const [dx, dy] = DIRS[g.dir];
  const ex = X(g.to) + (g.out ? dx * cell : 0),
    ey = Y(g.to) + (g.out ? dy * cell : 0);
  streak(lines, X(from), Y(from), ex, ey, cell * 0.12, C.trail, 0.03, 0.16, seed + 77);
  drawGlyph(lines, ex, ey, g.light, g.out ? C.out : C.white, 0.5, seed + 300 + g.light, {
    ticks: ticks(g.light),
  });
}

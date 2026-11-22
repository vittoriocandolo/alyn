// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// The lens (docs/tech.md §6.4): what happens to the picture after the light and the paint are in it. Red and blue part
// company, the light blooms at three widths, what is nearly white streaks, and the result is developed to the screen:
// falloff, grain, roll-off, a toe. Also the blurs and halvings the stages draw with, and the pictures every pass draws
// through.
import { display } from "./data.ts";
import { drop, pass, program, target } from "./gl.ts";
import type { GL, Program, Target, Texture } from "./gl.ts";
import { BLUR, CUT, DEVELOP, FRINGE, HALVE } from "./shaders.ts";

/** The full-size targets a picture is drawn through, and three at each of four halvings. */
export type Targets = {
  full: readonly [Target, Target, Target];
  levels: readonly (readonly [Target, Target, Target])[];
};

/** The full-size targets for a picture of this size, and three at each of four halvings. */
export function targets(gl: GL, w: number, h: number): Targets {
  const three = (tw: number, th: number): [Target, Target, Target] => [
    target(gl, tw, th),
    target(gl, tw, th),
    target(gl, tw, th),
  ];
  return {
    full: three(w, h),
    levels: [1, 2, 3, 4].map((level) =>
      three(Math.max(1, Math.round(w / 2 ** level)), Math.max(1, Math.round(h / 2 ** level))),
    ),
  };
}
export function dropTargets(gl: GL, t: Targets): void {
  drop(gl, ...t.full, ...t.levels.flat());
}

// The reference blurs a picture three times with a box of radius r. A Gaussian of this width, in reference pixels, does
// the same; what the halvings and the stretching back add is taken off first.
export const boxes = (r: number): number => (3 * ((2 * r + 1) ** 2 - 1)) / 12;
export const width = (variance: number, level: number): number => {
  const step = 2 ** level;
  const added = level === 0 ? 0 : (step * step - 1) / 12 + (step * step) / 6;
  return Math.sqrt(Math.max(0.01, variance - added)) / step;
};
type Bloom = { radius: number; weight: number };
/** The three widths of bloom (data/display.json), refused if there are not three. */
function threeBlooms(widths: readonly Bloom[]): readonly [Bloom, Bloom, Bloom] {
  const [near, mid, far] = widths;
  if (widths.length !== 3 || !near || !mid || !far)
    throw new Error(`display.json: bloom needs three widths, found ${widths.length}`);
  return [near, mid, far];
}
const [BLOOM1, BLOOM2, BLOOM3] = threeBlooms(display.bloom);

/** How one frame is developed. */
export type Exposure = {
  /** Reference pixels to a screen pixel, at the field's cell: the lens is the same for every scene. */
  k: number;
  /** The picture is shown on its side, on an upright device (Screen.resize). */
  turned: boolean;
  /** Where the player looks, in the picture's pixels; how far the sharpness reaches; 1 if it moves, 0 if still. */
  focus: { x: number; y: number };
  reach: number;
  live: number;
  /** The grain's seed for this frame. */
  seed: number;
  /** 1 on the title (darker edges), 0 on a field, between while one gives way to the other. */
  title: number;
  /** 1; rising from 0 after a change made with reduced motion. */
  fade: number;
};

export class Lens {
  private readonly gl: GL;
  private readonly halving: Program;
  private readonly blurring: Program;
  private readonly cutting: Program;
  private readonly fringing: Program;
  private readonly developing: Program;

  constructor(gl: GL) {
    this.gl = gl;
    this.halving = program(gl, HALVE);
    this.blurring = program(gl, BLUR);
    this.cutting = program(gl, CUT);
    this.fringing = program(gl, FRINGE);
    this.developing = program(gl, DEVELOP);
  }

  /**
   * D to F: the picture in `t.full[1]` (`b`), through the lens, to the screen's `out` pixels. Every target of `t` is
   * drawn over on the way.
   */
  develop(t: Targets, out: { w: number; h: number }, e: Exposure): void {
    const gl = this.gl;
    const [a, b, c] = t.full;
    const { w, h } = b;
    const [halves, quarters, eighths, sixteenths] = t.levels;
    if (!halves || !quarters || !eighths || !sixteenths) return;
    const [h0, h1, h2] = halves,
      [q0, q1, q2] = quarters,
      [e0] = eighths,
      [x0, x1, x2] = sixteenths;
    const { k, turned } = e;

    // D: red and blue part company
    // the lens is level with the device, not with the picture: on its side, what is level is the picture's up and down
    pass(gl, c, this.fringing, { uSrc: b }, (at) => {
      gl.uniform2f(at("uSize"), w, h);
      gl.uniform1i(at("uAxis"), turned ? 1 : 0);
      gl.uniform1f(at("uFocusX"), turned ? e.focus.y : e.focus.x);
      gl.uniform2f(at("uFringe"), display.fringe.atFocus / k, display.fringe.perHalfScreen / k);
    });

    // E: bloom, at three widths
    this.spread(c, a, b, width(boxes(BLOOM1.radius), 0) / k);
    this.down(c, h0);
    this.down(h0, q0);
    this.down(q0, e0);
    this.down(e0, x0);
    this.spread(q0, q1, q2, width(boxes(BLOOM2.radius), 2) / k);
    this.spread(x0, x1, x2, width(boxes(BLOOM3.radius), 4) / k);

    // the lens streaks what is nearly white sideways
    pass(gl, h1, this.cutting, { uSrc: h0 }, (at) => {
      gl.uniform2f(at("uSize"), h1.w, h1.h);
      gl.uniform1f(at("uCut"), display.streak.cut);
    });
    this.sideways(h1, h2, Math.min(7.9, 7.5 / k), turned);
    this.sideways(h2, h1, Math.min(7.9, 7.5 / k), turned);
    this.sideways(h1, h2, 1.1 / k, !turned); // and a little up and down, so that it has no edge of its own

    // F: develop, to the screen
    pass(gl, out, this.developing, { uSrc: c, uBloom1: b, uBloom2: q2, uBloom3: x2, uStreak: h2 }, (at) => {
      gl.uniform2f(at("uSize"), w, h);
      gl.uniform1i(at("uTurn"), turned ? 1 : 0);
      gl.uniform1f(at("uK"), k);
      gl.uniform3f(at("uWeights"), BLOOM1.weight, BLOOM2.weight, BLOOM3.weight);
      gl.uniform1f(at("uRoll"), display.rollOff);
      gl.uniform1f(at("uStreakWeight"), display.streak.weight);
      gl.uniform1f(at("uToe"), display.toe);
      gl.uniform1i(at("uSeed"), e.seed);
      gl.uniform1f(at("uTitle"), e.title);
      gl.uniform1f(at("uFade"), e.fade);
      gl.uniform4f(at("uFocus"), e.focus.x, e.focus.y, e.reach, e.live);
    });
  }

  /** One full-size picture into another; from `left` across, if given, and nothing to its left. */
  copy(from: Target, to: Target, left = 0): void {
    const gl = this.gl;
    if (left > 0) {
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(left, 0, to.w - left, to.h);
    }
    pass(gl, to, this.halving, { uSrc: from }, (at) => {
      gl.uniform2f(at("uSize"), to.w, to.h);
    });
    gl.disable(gl.SCISSOR_TEST);
  }

  /** A picture into a smaller one. */
  down(from: Texture, to: Target): void {
    const gl = this.gl;
    pass(gl, to, this.halving, { uSrc: from }, (at) => {
      gl.uniform2f(at("uSize"), to.w, to.h);
    });
  }

  /** Blurs `from` into `to`, one way only: sideways, or up and down. */
  sideways(from: Texture, to: Target, sigma: number, upright = false): void {
    const gl = this.gl;
    pass(gl, to, this.blurring, { uSrc: from }, (at) => {
      gl.uniform2f(at("uSize"), to.w, to.h);
      gl.uniform2f(at("uStep"), upright ? 0 : 1 / to.w, upright ? 1 / to.h : 0);
      gl.uniform1f(at("uSigma"), sigma);
    });
  }

  /** Blurs `from` into `to`, by way of `by`. */
  spread(from: Texture, by: Target, to: Target, sigma: number): void {
    const gl = this.gl;
    pass(gl, by, this.blurring, { uSrc: from }, (at) => {
      gl.uniform2f(at("uSize"), by.w, by.h);
      gl.uniform2f(at("uStep"), 1 / by.w, 0);
      gl.uniform1f(at("uSigma"), sigma);
    });
    pass(gl, to, this.blurring, { uSrc: by }, (at) => {
      gl.uniform2f(at("uSize"), to.w, to.h);
      gl.uniform2f(at("uStep"), 0, 1 / to.h);
      gl.uniform1f(at("uSigma"), sigma);
    });
  }
}

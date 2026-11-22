// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// A to C for one stage (docs/tech.md §6.3): the light of each display line times what the paint lets through, spread
// near and far, and the paint's own light over it, lit by a faint lamp. Before the lens.
import { TIME } from "../director/director.ts";
import { COLS, H, ROWS, W, display } from "./data.ts";
import { pass, program } from "./gl.ts";
import type { GL, Program, Texture } from "./gl.ts";
import { REF } from "./layout.ts";
import { boxes, width } from "./lens.ts";
import type { Lens, Targets } from "./lens.ts";
import { LIT, VISIBLE } from "./shaders.ts";
import { ENTRANCE } from "./stage.ts";
import type { Stage } from "./stage.ts";

const NEAR = boxes(5),
  FAR = boxes(22);
const LAMP_HEIGHT = 30;
/** Seconds since the field began to be closed, long after the last row: with reduced motion it closes at once. */
const CLOSED_LONG_AGO = 99;

/** How a stage is seen this frame. */
export type View = {
  /** The stage giving way to this one, if one is, and how far this one has come on (above 1: none is). */
  was: Stage | undefined;
  swap: number;
  /** 1 if the screen moves (flicker, drift), 0 if it is still. */
  live: number;
  /** Where the player looks, in screen pixels; and the lamp's direction, in degrees. */
  focus: { x: number; y: number };
  lamp: number;
  /** How far right of the screen's left edge the stage stands, along the record. */
  shift?: number;
};

/** The uniforms A and C both set: the paint, the brush, the seal, the change under way, the title being laid. */
type Uniforms = (at: (name: string) => WebGLUniformLocation | null) => void;

/** The paint as both passes read it: now, before the stroke being laid, and the stage giving way's. */
type PaintTextures = Record<string, Texture>;

export class Seer {
  private readonly gl: GL;
  private readonly lens: Lens;
  private readonly reduced: boolean;
  private readonly visible: Program;
  private readonly lit: Program;

  constructor(gl: GL, lens: Lens, reduced: boolean) {
    this.gl = gl;
    this.lens = lens;
    this.reduced = reduced;
    this.visible = program(gl, VISIBLE);
    this.lit = program(gl, LIT);
  }

  /**
   * A to C for one stage, into `t`. The result is in `t.full[1]`, before the lens. The field on the screen is drawn
   * this way every frame, and a finished night once, to keep.
   */
  see(stage: Stage, t: Targets, time: number, view: View): void {
    const { top, relief } = stage.paint;
    if (top === null || relief === null) return;
    const paint: PaintTextures = {
      uTop: top,
      uRelief: relief,
      uOldTop: stage.paint.oldTop ?? top,
      uOldRelief: stage.paint.oldRelief ?? relief,
      uPrevTop: view.was?.paint.top ?? top,
      uPrevRelief: view.was?.paint.relief ?? relief,
    };
    const shared = this.shared(stage, time, view);
    this.throughPaint(stage, t, time, view, paint, shared);
    this.spreadLight(stage, t);
    this.paintsOwnLight(stage, t, view, paint, shared);
  }

  /** The uniforms both passes share. */
  private shared(stage: Stage, time: number, view: View): Uniforms {
    const gl = this.gl,
      { ref } = stage,
      { was, swap } = view;
    const seal = stage.seal?.started ?? null;
    return (at) => {
      gl.uniform4f(at("uOldBox"), ...stage.paint.oldBox);
      gl.uniform4f(at("uBrush"), ...stage.paint.brush);
      gl.uniform4f(
        at("uSeal"),
        seal === null ? -1 : this.reduced ? CLOSED_LONG_AGO : time - seal,
        TIME.sealGap,
        TIME.sealRow,
        W * ref.cell + 28,
      );
      gl.uniform4f(at("uSwap"), swap, was?.age.now ?? 0, was?.ref.ox ?? 0, was?.cmin ?? 0);
      gl.uniform1f(at("uOx"), ref.ox);
      gl.uniform1f(at("uLine"), ref.cell / COLS);
      gl.uniform1f(at("uTurn"), stage.age.now);
      gl.uniform1f(at("uShift"), view.shift ?? 0);
      // the title being laid: how far each row's brush has come, and the knife
      const title = stage.title;
      const laying = title?.entrance === true;
      gl.uniform4f(at("uReveal"), laying ? 1 : 0, ref.oy, ref.cell, ref.w);
      const first = title?.first ?? 0;
      gl.uniform1f(at("uRowFirst"), first);
      gl.uniform1fv(
        at("uRows"),
        Array.from({ length: 16 }, (_, k) => {
          const start = title?.rows.get(first + k);
          return start === undefined ? 0 : Math.min(1, (time - start) / ENTRANCE.row);
        }),
      );
      const knife = laying ? (title?.knife ?? null) : null;
      gl.uniform4f(at("uKnife"), knife?.a[0] ?? 0, knife?.a[1] ?? 0, knife?.b[0] ?? 0, knife?.b[1] ?? 0);
      gl.uniform2f(
        at("uKnifeAt"),
        knife?.width ?? 0,
        knife === null ? 2 : Math.min(1, Math.max(0, (time - knife.at) / knife.dur)),
      );
    };
  }

  /** A: the light through the lines, times what the paint lets through, into `t.full[0]`. */
  private throughPaint(
    stage: Stage,
    t: Targets,
    time: number,
    view: View,
    paint: PaintTextures,
    shared: Uniforms,
  ): void {
    const gl = this.gl,
      { ref, light } = stage,
      [a] = t.full,
      { w, h } = a;
    const k = ref.cell / stage.at.cell; // reference pixels to a screen pixel
    const focus = { x: view.focus.x - (view.shift ?? 0), y: view.focus.y };
    const reach = 1.5 * stage.at.cell;
    const lamp = (view.lamp * Math.PI) / 180;
    const prevLight = view.was?.light ?? light;
    pass(gl, a, this.visible, { uLight: light, uPrevLight: prevLight, ...paint }, (at) => {
      shared(at);
      gl.uniform2f(at("uSize"), w, h);
      gl.uniform1f(at("uK"), k);
      gl.uniform1f(at("uLineCell"), ref.cell / ROWS);
      gl.uniform1f(at("uSigma"), display.lineSigma);
      gl.uniform1f(at("uSplit"), display.lineSplit);
      gl.uniform2f(at("uToLamp"), Math.cos(lamp), Math.sin(lamp));
      gl.uniform1f(at("uShadow"), display.shadow);
      gl.uniform1i(at("uCmin"), stage.cmin);
      gl.uniform1f(at("uTime"), time);
      gl.uniform1f(at("uLive"), view.live);
      gl.uniform4f(at("uField"), ref.ox, ref.oy, ref.ox + W * ref.cell, ref.oy + H * ref.cell);
      gl.uniform4fv(at("uTears"), stage.tears);
      gl.uniform4f(at("uFocus"), focus.x * k, focus.y * k, reach * k, view.live);
      gl.uniform1f(at("uCell"), ref.cell);
      gl.uniform4fv(at("uPulse"), stage.pulse);
    });
  }

  /** B: that light, spread near (into the halves) and far (into the eighths). */
  private spreadLight(stage: Stage, t: Targets): void {
    const [a] = t.full;
    const [halves, quarters, eighths] = t.levels;
    if (!halves || !quarters || !eighths) return;
    const [h0, h1, h2] = halves,
      [q0] = quarters,
      [e0, e1, e2] = eighths;
    const k = stage.ref.cell / stage.at.cell;
    this.lens.down(a, h0);
    this.lens.down(h0, q0);
    this.lens.down(q0, e0);
    // the reference's blurs are in its pixels; a picture drawn at a smaller scale blurs as far, in proportion
    const s2 = (stage.ref.cell / REF) ** 2;
    this.lens.spread(h0, h1, h2, width(NEAR * s2, 1) / k);
    this.lens.spread(e0, e1, e2, width(FAR * s2, 3) / k);
  }

  /** C: the paint's own light, lit by the lamp and by the light beside it, into `t.full[1]`. */
  private paintsOwnLight(stage: Stage, t: Targets, view: View, paint: PaintTextures, shared: Uniforms): void {
    const gl = this.gl,
      [a, b] = t.full,
      { w, h } = a;
    const [halves, , eighths] = t.levels;
    const near = halves?.[2],
      far = eighths?.[2];
    if (!near || !far) return;
    const k = stage.ref.cell / stage.at.cell;
    const lamp = (view.lamp * Math.PI) / 180,
      up = (LAMP_HEIGHT * Math.PI) / 180;
    const lx = Math.cos(up) * Math.cos(lamp),
      ly = Math.cos(up) * Math.sin(lamp),
      lz = Math.sin(up) + 1;
    const ll = Math.hypot(lx, ly, lz);
    pass(gl, b, this.lit, { uSeen: a, ...paint, uNear: near, uFar: far }, (at) => {
      shared(at);
      gl.uniform2f(at("uSize"), w, h);
      gl.uniform1f(at("uK"), k);
      gl.uniform3f(at("uHalf"), lx / ll, ly / ll, lz / ll);
    });
  }
}

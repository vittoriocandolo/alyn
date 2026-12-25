// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// The two noises every noisy sound is cut from: two seconds of white and of pink, made once per context. They are the
// same every time, so a sound made of them always peaks where its level says.
import { hash } from "../screen/noise.ts";

export type Noises = { white: AudioBuffer; pink: AudioBuffer };

export function noises(ctx: BaseAudioContext): Noises {
  const n = Math.round(ctx.sampleRate * 2);
  const white = ctx.createBuffer(2, n, ctx.sampleRate),
    pink = ctx.createBuffer(2, n, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const w = white.getChannelData(c),
      p = pink.getChannelData(c);
    // pink by Paul Kellet's filter over the same white
    let b0 = 0,
      b1 = 0,
      b2 = 0,
      b3 = 0,
      b4 = 0,
      b5 = 0,
      b6 = 0;
    let most = 0;
    for (let i = 0; i < n; i++) {
      const x = hash(i, c, 7907) * 2 - 1;
      w[i] = x;
      b0 = 0.99886 * b0 + x * 0.0555179;
      b1 = 0.99332 * b1 + x * 0.0750759;
      b2 = 0.969 * b2 + x * 0.153852;
      b3 = 0.8665 * b3 + x * 0.3104856;
      b4 = 0.55 * b4 + x * 0.5329522;
      b5 = -0.7616 * b5 - x * 0.016898;
      const v = b0 + b1 + b2 + b3 + b4 + b5 + b6 + x * 0.5362;
      b6 = x * 0.115926;
      p[i] = v;
      most = Math.max(most, Math.abs(v));
    }
    for (let i = 0; i < n; i++) p[i] = (p[i] as number) / most;
  }
  return { white, pink };
}

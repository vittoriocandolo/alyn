// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// Looks at a study: its loudness over time, its clicks, and a spectrogram to see it by.
//   node tools/sound/look.ts reference/sound/study-1.wav
import fs from "node:fs";
import { save } from "../png.ts";

const path = process.argv[2] ?? "reference/sound/study-1.wav";
const buf = fs.readFileSync(path);
const RATE = buf.readUInt32LE(24);
const n = (buf.length - 44) / 6;
const L = new Float32Array(n),
  R = new Float32Array(n);
for (let i = 0; i < n; i++) {
  L[i] = buf.readIntLE(44 + i * 6, 3) / 8388607;
  R[i] = buf.readIntLE(44 + i * 6 + 3, 3) / 8388607;
}
const db = (v: number): number => 20 * Math.log10(Math.max(1e-9, v));
// loudness, every two seconds
const rows: string[] = [];
for (let s = 0; s < n / RATE; s += 2) {
  let sum = 0,
    side = 0,
    k = 0;
  for (let i = Math.floor(s * RATE); i < Math.min(n, (s + 2) * RATE); i++) {
    const m = ((L[i] ?? 0) + (R[i] ?? 0)) / 2,
      d = ((L[i] ?? 0) - (R[i] ?? 0)) / 2;
    sum += m * m;
    side += d * d;
    k++;
  }
  rows.push(
    `${String(s).padStart(3)}s ${db(Math.sqrt(sum / k))
      .toFixed(1)
      .padStart(6)} dB rms  width ${Math.sqrt(side / Math.max(1e-12, sum)).toFixed(2)}`,
  );
}
console.log(rows.join("\n"));
// clicks: a jump between samples far beyond what the music around it does
let clicks = 0;
for (let i = 2; i < n; i++) {
  const a = Math.abs((L[i] ?? 0) - 2 * (L[i - 1] ?? 0) + (L[i - 2] ?? 0));
  if (a > 0.05) clicks++;
}
console.log(`second differences above 0.05: ${clicks}`);
// a spectrogram: time across, frequency up on a log scale from 25 Hz to 16 kHz
const W = 1200,
  H = 420,
  N = 4096;
const img = new Float32Array(W * H * 3);
const re = new Float64Array(N),
  im = new Float64Array(N);
function fft(): void {
  for (let i = 1, j = 0; i < N; i++) {
    let bit = N >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j] ?? 0, re[i] ?? 0];
      [im[i], im[j]] = [im[j] ?? 0, im[i] ?? 0];
    }
  }
  for (let len = 2; len <= N; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    for (let i = 0; i < N; i += len)
      for (let k = 0; k < len / 2; k++) {
        const wr = Math.cos(ang * k),
          wi = Math.sin(ang * k);
        const a = i + k,
          b = i + k + len / 2;
        const xr = (re[b] ?? 0) * wr - (im[b] ?? 0) * wi,
          xi = (re[b] ?? 0) * wi + (im[b] ?? 0) * wr;
        re[b] = (re[a] ?? 0) - xr;
        im[b] = (im[a] ?? 0) - xi;
        re[a] = (re[a] ?? 0) + xr;
        im[a] = (im[a] ?? 0) + xi;
      }
  }
}
for (let x = 0; x < W; x++) {
  const c = Math.floor((x / W) * (n - N));
  for (let i = 0; i < N; i++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
    re[i] = (((L[c + i] ?? 0) + (R[c + i] ?? 0)) / 2) * w;
    im[i] = 0;
  }
  fft();
  for (let y = 0; y < H; y++) {
    const f = 25 * (16000 / 25) ** (1 - y / H);
    const bin = Math.min(N / 2 - 1, Math.round((f / RATE) * N));
    const mag = Math.hypot(re[bin] ?? 0, im[bin] ?? 0);
    const v = Math.max(0, Math.min(1, (db(mag) + 20) / 90));
    const o = (y * W + x) * 3;
    img[o] = v ** 1.2;
    img[o + 1] = v ** 2.2;
    img[o + 2] = v ** 0.8 * 0.6;
  }
}
save(
  path
    .replace(/\.wav$/, "-spectrogram")
    .split("/")
    .pop() ?? "spectrogram",
  W,
  H,
  img,
  "reference/sound",
);
console.log(
  "reference/sound/" +
    path
      .replace(/\.wav$/, "-spectrogram.png")
      .split("/")
      .pop(),
);

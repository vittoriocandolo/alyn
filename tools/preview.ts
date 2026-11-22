// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// The picture a shared link shows (Open Graph, 1200 × 630), drawn by the reference renderer from the reference run:
// night 3 in progress, its column beside it, as the reference image is, cropped to the link's shape and made smaller in
// linear light. It is fetched only by what shows a link, never by the game or its offline worker.
//   node tools/preview.ts   writes public/preview.png
import fs from "node:fs";
import { encode } from "./png.ts";
import { PICTURES } from "./reference/render.ts";

const W = 1200,
  H = 630;
const draw = PICTURES["01-night-3-in-progress"];
if (draw === undefined) throw new Error("no reference picture of night 3");
const { w, h, lit } = draw();
// the widest band of the picture with the link's shape, in the middle
const side = { w, h: Math.round((w * H) / W) };
const y0 = Math.round((h - side.h) / 2),
  k = side.w / W;
const out = new Float32Array(W * H * 3);
for (let y = 0; y < H; y++)
  for (let x = 0; x < W; x++) {
    const sx0 = Math.floor(x * k),
      sx1 = Math.max(sx0 + 1, Math.floor((x + 1) * k)),
      sy0 = Math.floor(y * k),
      sy1 = Math.max(sy0 + 1, Math.floor((y + 1) * k));
    for (let c = 0; c < 3; c++) {
      let sum = 0;
      for (let sy = sy0; sy < sy1; sy++)
        for (let sx = sx0; sx < sx1; sx++) sum += lit[((y0 + sy) * w + sx) * 3 + c] ?? 0;
      out[(y * W + x) * 3 + c] = sum / ((sx1 - sx0) * (sy1 - sy0));
    }
  }
fs.writeFileSync("public/preview.png", encode(W, H, out));
console.log(`public/preview.png: ${(fs.statSync("public/preview.png").size / 1024).toFixed(0)} KB`);

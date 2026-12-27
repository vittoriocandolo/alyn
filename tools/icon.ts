// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// The icons, drawn by the reference renderer from the reference run (docs/tech.md §9): no picture made by hand. Night
// 3's field at a large cell; a square round the light in its far corner, the black laid beside it and the ways out
// below; made smaller in linear light, as the lens would.
//   node tools/icon.ts   writes reference/icon/icon-1024.png (the master, not shipped) and public/icons/:
//                        icon-512, icon-192 and icon-180 (any shape), and maskable-512
// A maskable icon may be cut to any shape inside the middle 80% of it (a circle, on most Android phones): it is the
// same picture seen from a little further back, so that its middle 80% is exactly the plain icon.
import fs from "node:fs";
import { H, W } from "../src/core/field.ts";
import { asNight } from "../src/core/shape.ts";
import { Lines, NET, drawFrame, drawNight } from "../src/screen/light.ts";
import { Paint, paintWall } from "../src/screen/paint.ts";
import { encode } from "./png.ts";
import { compose, develop, fuse, tear } from "./reference/lens.ts";

const cell = 384, // a multiple of 12, as every cell is; 2.7 cells across the icon
  m = cell,
  w = W * cell + 2 * m,
  h = H * cell + 2 * m,
  seed = 4242;
const night = asNight(JSON.parse(fs.readFileSync("reference/fixtures/night-3-in-progress.json", "utf8")));
const lines = new Lines(w, h, m, m, cell);
drawNight(lines, night, seed, { net: NET, flare: false });
drawFrame(lines, night);
const light = compose(lines);
tear(light, w, m, m, m + W * cell, m + H * cell, seed + 9);
const paint = new Paint(w, h);
paintWall(paint, night, m, m, cell, seed);
const turn = night.events.filter((e) => e.t === "segment").length;
const lit = develop(fuse(light, paint, 225, turn), w, h, 12);

// the square: light 1 in cell 53, the far corner, right of the square's middle, its gate below
const centre = { x: m + 7.75 * cell, y: m + 5.05 * cell };

/** The square, `size` pixels across and `side` source pixels, each the mean of the source pixels it covers. */
function square(size: number, side = 1024): Float32Array {
  const x0 = Math.round(centre.x - side / 2),
    y0 = Math.round(centre.y - side / 2);
  const out = new Float32Array(size * size * 3),
    k = side / size;
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const sx0 = Math.floor(x * k),
        sx1 = Math.max(sx0 + 1, Math.floor((x + 1) * k)),
        sy0 = Math.floor(y * k),
        sy1 = Math.max(sy0 + 1, Math.floor((y + 1) * k));
      for (let c = 0; c < 3; c++) {
        let sum = 0;
        for (let sy = sy0; sy < sy1; sy++)
          for (let sx = sx0; sx < sx1; sx++) sum += lit[((y0 + sy) * w + x0 + sx) * 3 + c] ?? 0;
        out[(y * size + x) * 3 + c] = sum / ((sx1 - sx0) * (sy1 - sy0));
      }
    }
  return out;
}

function write(file: string, size: number, picture: Float32Array): void {
  fs.mkdirSync(file.slice(0, file.lastIndexOf("/")), { recursive: true });
  fs.writeFileSync(file, encode(size, size, picture));
  console.log(`${file}: ${(fs.statSync(file).size / 1024).toFixed(0)} KB`);
}

write("reference/icon/icon-1024.png", 1024, square(1024));
for (const size of [512, 192, 180]) write(`public/icons/icon-${size}.png`, size, square(size));
write("public/icons/maskable-512.png", 512, square(512, 1024 / 0.8));

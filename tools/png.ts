// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// PNG, written and read with nothing but zlib: the reference images, the golden frames, the icons, the spectrograms.
// Lossless. Each row is filtered the way that leaves it smallest (the usual heuristic: the least sum of absolute
// differences), which is what makes grain-covered pictures a third smaller than unfiltered ones, without a pixel
// changed.
import fs from "node:fs";
import zlib from "node:zlib";
import { clamp } from "../src/screen/noise.ts";

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const BPP = 3; // 8-bit RGB

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(zlib.crc32(body) >>> 0);
  return Buffer.concat([len, body, crc]);
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c,
    pa = Math.abs(p - a),
    pb = Math.abs(p - b),
    pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/** The predictor of filter `type` for byte `i` of a row, given the row so far and the one above. */
function predict(type: number, row: Uint8Array, above: Uint8Array | null, i: number): number {
  const a = i >= BPP ? (row[i - BPP] ?? 0) : 0,
    b = above?.[i] ?? 0,
    c = above && i >= BPP ? (above[i - BPP] ?? 0) : 0;
  switch (type) {
    case 1:
      return a;
    case 2:
      return b;
    case 3:
      return (a + b) >> 1;
    case 4:
      return paeth(a, b, c);
    default:
      return 0;
  }
}

/** Bytes, three to a pixel, from the top-left, into a PNG. */
export function encodeBytes(w: number, h: number, rgb: Uint8Array): Buffer {
  const stride = w * BPP;
  const out = Buffer.alloc((stride + 1) * h);
  const trial = new Uint8Array(stride);
  for (let y = 0; y < h; y++) {
    const row = rgb.subarray(y * stride, (y + 1) * stride),
      above = y > 0 ? rgb.subarray((y - 1) * stride, y * stride) : null;
    let best = 0,
      least = Infinity;
    for (let type = 0; type <= 4; type++) {
      let sum = 0;
      for (let i = 0; i < stride; i++) {
        const d = ((row[i] ?? 0) - predict(type, row, above, i)) & 255;
        sum += d < 128 ? d : 256 - d;
      }
      if (sum < least) {
        least = sum;
        best = type;
      }
    }
    const at = y * (stride + 1);
    out[at] = best;
    for (let i = 0; i < stride; i++) trial[i] = ((row[i] ?? 0) - predict(best, row, above, i)) & 255;
    out.set(trial, at + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bits a channel
  ihdr[9] = 2; // RGB
  return Buffer.concat([
    SIGNATURE,
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(out, { level: 9, memLevel: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** Linear light, three floats to a pixel, 0..1, into an sRGB PNG. */
export function encode(w: number, h: number, lit: Float32Array): Buffer {
  const bytes = new Uint8Array(w * h * BPP);
  for (let i = 0; i < bytes.length; i++) {
    const v = clamp(lit[i] ?? 0);
    const s = v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;
    bytes[i] = clamp(Math.round(s * 255), 0, 255);
  }
  return encodeBytes(w, h, bytes);
}

/** A PNG this module wrote (8-bit RGB, not interlaced), back to its bytes. */
export function decode(png: Buffer): { w: number; h: number; rgb: Uint8Array } {
  if (!png.subarray(0, 8).equals(SIGNATURE)) throw new Error("not a PNG");
  let at = 8,
    w = 0,
    h = 0;
  const idat: Buffer[] = [];
  while (at < png.length) {
    const len = png.readUInt32BE(at),
      type = png.toString("ascii", at + 4, at + 8),
      data = png.subarray(at + 8, at + 8 + len);
    if (type === "IHDR") {
      w = data.readUInt32BE(0);
      h = data.readUInt32BE(4);
      if (data[8] !== 8 || data[9] !== 2 || data[12] !== 0) throw new Error("only 8-bit RGB, not interlaced");
    } else if (type === "IDAT") idat.push(data);
    at += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat)),
    stride = w * BPP,
    rgb = new Uint8Array(stride * h);
  for (let y = 0; y < h; y++) {
    const type = raw[y * (stride + 1)] ?? 0,
      row = rgb.subarray(y * stride, (y + 1) * stride),
      above = y > 0 ? rgb.subarray((y - 1) * stride, y * stride) : null;
    for (let i = 0; i < stride; i++)
      row[i] = ((raw[y * (stride + 1) + 1 + i] ?? 0) + predict(type, row, above, i)) & 255;
  }
  return { w, h, rgb };
}

/** Writes `<dir>/<name>.png` from linear light (what the lens's `develop` returns), and says so. */
export function save(name: string, w: number, h: number, lit: Float32Array, dir = "reference/images"): void {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(`${dir}/${name}.png`, encode(w, h, lit));
  console.log(`${dir}/${name}.png`);
}

// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// Checks the production build against the size budget of docs/tech.md §9: `node tools/size.ts` after `vp build`.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

const JS_GZIP_LIMIT = 50 * 1024;
/**
 * Everything a first visit downloads, as sent (the icons are already compressed; the rest counted gzipped): the offline
 * worker fetches all of it at once. The icons are most of it.
 */
const FIRST_VISIT_LIMIT = 1100 * 1024;
// no images, no fonts, no audio files: only the page and its code, and what lets it be installed and played offline
// (its manifest, its icons, drawn by tools/icon.ts, and the offline worker the build writes)
const ALLOWED = /(\.(html|js)|manifest\.webmanifest|[\\/]icons[\\/][\w-]+\.png|[\\/]preview\.png)$/;

const files = readdirSync("dist", { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => join(entry.parentPath, entry.name));

const strangers = files.filter((file) => !ALLOWED.test(file));
const jsGzip = files
  .filter((file) => file.endsWith(".js"))
  .reduce((sum, file) => sum + gzipSync(readFileSync(file)).length, 0);

// (the picture a shared link shows is not part of a visit: the offline worker leaves it)
const firstVisit = files
  .filter((file) => !file.endsWith("preview.png"))
  .reduce(
    (sum, file) => sum + (file.endsWith(".png") ? readFileSync(file).length : gzipSync(readFileSync(file)).length),
    0,
  );

const kb = (bytes: number): string => `${(bytes / 1024).toFixed(1)} KB`;
console.log(`JavaScript, gzipped: ${kb(jsGzip)} of ${kb(JS_GZIP_LIMIT)}`);
console.log(`A first visit, in all: ${kb(firstVisit)} of ${kb(FIRST_VISIT_LIMIT)}`);

if (strangers.length > 0) {
  console.error(`The build holds files that are neither HTML nor JavaScript: ${strangers.join(", ")}`);
  process.exitCode = 1;
}
if (jsGzip > JS_GZIP_LIMIT || firstVisit > FIRST_VISIT_LIMIT) {
  console.error("Over the size budget of docs/tech.md §9.");
  process.exitCode = 1;
}

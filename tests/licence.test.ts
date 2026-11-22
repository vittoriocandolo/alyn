// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// LICENSE, README: every source file says whose it is and under what licence, in its first lines.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vite-plus/test";

const ROOTS = ["src", "tests", "tools", "sim"];
const SOURCE = /\.(ts|mjs|sh)$/;

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return e.name === "node_modules" ? [] : sources(path);
    return SOURCE.test(e.name) ? [path] : [];
  });
}

const files = [...ROOTS.flatMap(sources), ...readdirSync(".").filter((f) => SOURCE.test(f))];

test("there are source files to check", () => {
  expect(files.length).toBeGreaterThan(50);
});

test.each(files)("%s carries the copyright and the licence", (file) => {
  const lines = readFileSync(file, "utf8").split("\n");
  const [copyright = "", licence = ""] = lines[0]?.startsWith("#!") ? lines.slice(1) : lines;
  const mark = copyright.startsWith("#") ? "#" : "//";
  // the notice alone on its line, and the licence alone on the next
  expect(copyright).toMatch(/^(\/\/|#) Copyright \(C\) \d{4}(–\d{4})? [^\s].*$/);
  expect(copyright).not.toContain("SPDX");
  expect(licence).toBe(`${mark} SPDX-License-Identifier: GPL-3.0-or-later`);
});

// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// The tools refuse a name they do not know, rather than do something else, or nothing, and end well.
import { spawnSync } from "node:child_process";
import { expect, test } from "vite-plus/test";

test.each([
  ["tools/e2e.ts", "no browser is called netscape"],
  ["tools/reference/render.ts", "no reference image is called netscape"],
])("%s refuses a name it does not know", (tool, reason) => {
  const run = spawnSync(process.execPath, [tool, "netscape"], { encoding: "utf8" });
  expect(run.status).toBe(1);
  expect(run.stderr).toContain(reason);
});

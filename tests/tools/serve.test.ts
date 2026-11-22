// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// tools/serve.ts: the browser tools' file server serves its directory and nothing outside it, and a malformed request
// is refused without stopping it.
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vite-plus/test";
import { serve } from "../../tools/serve.ts";

test("a malformed or climbing request is refused, and the server goes on", async () => {
  const dir = mkdtempSync(join(tmpdir(), "serve-"));
  writeFileSync(join(dir, "index.html"), "<p>here</p>");
  const served = await serve(dir);
  const status = async (path: string): Promise<number> => (await fetch(served.address + path)).status;
  expect(await status("%")).toBe(400);
  expect(await status("%E0%A4%A")).toBe(400);
  expect(await status("%00")).toBe(404);
  expect(await status("..%2Fetc%2Fpasswd")).toBe(404);
  expect(await status("")).toBe(200); // and it is still serving
  served.close();
});

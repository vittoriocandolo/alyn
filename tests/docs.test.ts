// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// docs/tech.md shows the core's types and interface as the code has them: §3.1 is src/core/types.ts, and every
// signature of §3.2 is one the core exports.
import { readFileSync } from "node:fs";
import { expect, test } from "vite-plus/test";

const tech = readFileSync("docs/tech.md", "utf8");

/** The first TypeScript block after a heading of docs/tech.md. */
function block(heading: string): string {
  const at = tech.indexOf(heading);
  const start = tech.indexOf("```ts\n", at) + "```ts\n".length;
  return tech.slice(start, tech.indexOf("```", start));
}

test("§3.1 is src/core/types.ts, without its exports", () => {
  const types = readFileSync("src/core/types.ts", "utf8");
  const shown = types.slice(types.indexOf("export type Cell")).replaceAll("export type", "type");
  expect(block("### 3.1 Types")).toBe(shown);
});

test("every signature of §3.2 is one the core exports", () => {
  const core = ["src/core/step.ts", "src/core/field.ts"].map((f) => readFileSync(f, "utf8")).join("\n");
  const signatures = block("### 3.2 The interface")
    .split("\n")
    .map((line) => line.split("//")[0]?.trim() ?? "")
    .filter((line) => line !== "");
  expect(signatures.length).toBe(4);
  for (const signature of signatures) expect(core).toContain(`export function ${signature} {`);
});

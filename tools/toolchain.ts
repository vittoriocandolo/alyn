// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// Moves the toolchain as one: `pnpm run toolchain`. vite-plus pins its Vite core and its Vitest exactly, so they move
// with it: vite-plus to its newest release at least a week old, as Dependabot waits, and the catalogue's Vite, `vitest`
// and every `@vitest/*` to what that release pins. Dependabot leaves them all alone.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const COOLDOWN_DAYS = 7;

type Registry = { time: Record<string, string>; versions: Record<string, { dependencies?: Record<string, string> }> };

const registry = (await (await fetch("https://registry.npmjs.org/vite-plus")).json()) as Registry;
const before = Date.now() - COOLDOWN_DAYS * 86_400_000;
const newest = Object.keys(registry.versions)
  .filter((v) => /^\d+\.\d+\.\d+$/.test(v) && Date.parse(registry.time[v] as string) <= before)
  .toSorted((a, b) => a.localeCompare(b, "en", { numeric: true })) // 1.10 after 1.9
  .at(-1);
if (newest === undefined) throw new Error("no vite-plus release is a week old");
const pins = registry.versions[newest]?.dependencies ?? {};
const [vite, vitest] = [pins["vite"], pins["vitest"]];
if (vite === undefined || vitest === undefined) throw new Error(`vite-plus ${newest} pins no Vite or no Vitest`);

/** The file with each pattern's match replaced: every pattern must match, or nothing is written. */
function edit(file: string, changes: [RegExp, string][]): void {
  let text = readFileSync(file, "utf8");
  for (const [pattern, replacement] of changes) {
    if (!pattern.test(text)) throw new Error(`${file}: nothing matches ${pattern}`);
    text = text.replace(pattern, replacement);
  }
  writeFileSync(file, text);
}

edit("pnpm-workspace.yaml", [
  [/^( {2}vite: ).*$/m, `$1${vite}`],
  [/^( {2}vite-plus: ).*$/m, `$1${newest}`],
]);
edit("package.json", [
  [/("vitest": )"[^"]*"/, `$1"${vitest}"`],
  [/("@vitest\/[\w-]+": )"[^"]*"/g, `$1"${vitest}"`],
]);
execFileSync("pnpm", ["install"], { stdio: "inherit" });
console.log(`vite-plus ${newest}: Vite ${vite.replace(/^npm:/, "")}, Vitest ${vitest}`);

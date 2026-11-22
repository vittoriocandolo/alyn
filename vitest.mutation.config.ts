// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// The tests mutation testing runs (stryker.config.json): those of the rules, the director and what the game keeps, in
// Node. Not part of `pnpm run verify`: run by hand, `pnpm run mutate`, or weekly in CI. stryker.config.json points
// `tsconfigFile` at no file on purpose: TypeScript 7 has no JavaScript API for Stryker to rewrite it with, and the
// tests run the .ts files directly, so nothing needs it. The runner is named in `plugins`: pnpm's layout hides it
// otherwise.
import { defineConfig } from "vite-plus";

// oxlint-disable-next-line import/no-default-export -- Vitest reads its config as the default export
export default defineConfig({
  test: {
    include: [
      "tests/core/**/*.test.ts",
      "tests/props/**/*.test.ts",
      "tests/director/**/*.test.ts",
      "tests/store/**/*.test.ts",
    ],
    environment: "node",
  },
});

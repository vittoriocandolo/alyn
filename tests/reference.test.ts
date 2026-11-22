// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// docs/tech.md §11.4: the reference images are what the game's own code draws now, to the last bit. They are drawn here
// from the frozen fixtures, through the game's light and paint and the reference lens, and compared with the files in
// reference/images (and the one golden frame that is not a reference image). A change to the look that was not drawn
// again, or a refactor that changed a pixel, fails here.
import fs from "node:fs";
import { describe, expect, test } from "vite-plus/test";
import { decode, encode } from "../tools/png.ts";
import { GOLDEN, PICTURES } from "../tools/reference/render.ts";
import type { Drawn } from "../tools/reference/render.ts";

const same = (picture: () => Drawn, file: string): void => {
  const { w, h, lit } = picture();
  const drawn = decode(encode(w, h, lit)),
    kept = decode(fs.readFileSync(file));
  expect([drawn.w, drawn.h]).toEqual([kept.w, kept.h]);
  // compared whole, without printing two million bytes if they differ
  expect(Buffer.from(drawn.rgb).equals(Buffer.from(kept.rgb))).toBe(true);
};

describe("the reference images are what the code draws", () => {
  test.each(Object.entries(PICTURES))(
    "%s",
    (name, picture) => {
      same(picture, `reference/images/${name}.png`);
    },
    60_000,
  );
  test.each(Object.entries(GOLDEN))(
    "the golden frame %s",
    (name, picture) => {
      same(picture, `tests/screen/golden/${name}.png`);
    },
    60_000,
  );
});

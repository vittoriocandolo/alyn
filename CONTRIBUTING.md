# Contributing to ALYN

Thank you for helping with ALYN.

Report a bug or propose an idea in the [issues](https://github.com/vittoriocandolo/alyn/issues/new/choose), where a form
asks for what is needed, and ask a question in the [discussions](https://github.com/vittoriocandolo/alyn/discussions).
Report a vulnerability privately, as [SECURITY.md](SECURITY.md) explains.

## Before every commit

```
pnpm install
pnpm exec playwright install
pnpm run verify
```

`verify` runs the format and lint and type checks, the Markdown's format (mdformat, wrapped at 120 as the code is; it
runs through [uv](https://docs.astral.sh/uv/), which needs to be installed), every test (some in Chromium, Firefox and
WebKit), the build, the size budget and the readability of the paint, and holds the tests' coverage at what it was (it
may rise, never fall: raise the thresholds in `vite.config.ts` when it does). A change is ready when it passes. The
browser tests that play whole runs are slower and run in CI: `pnpm exec vp build && node tools/e2e.ts chromium` runs
them by hand. `pnpm exec vp check --fix` formats the code, and `pnpm run markdown` the Markdown.

CI also checks the spelling of code and documentation with [typos](https://github.com/crate-ci/typos), in British
English with -ize (Oxford spelling: the -ize words in use are listed in `_typos.toml`); `typos` checks it here, if it is
installed.

`pnpm run mutate` runs the mutation tests (StrykerJS) over the rules, the director and the store: about ten minutes. CI
runs them weekly, and they fail if the score falls below the break threshold in `stryker.config.json`.

`pnpm run toolchain` moves vite-plus and the Vite and Vitest it pins, which Dependabot leaves alone.

## Where the numbers live

`data/` holds the numbers of the nights, the glyphs, the palette, the display and the sound. The game, the tools and the
tests read them from there, and a change to one of them is made there and nowhere else.

## The pictures the tests compare with

The golden frames are the reference images in `reference/images/` and one more in `tests/screen/golden/`. They are drawn
by the reference renderer, never by hand:

```
node tools/reference/render.ts          # every reference image
node tools/reference/render.ts golden   # the golden frame that is not a reference image
```

Draw them again only when the look is meant to change, and say so: a refactor must leave them byte for byte as they
were. `tests/reference.test.ts` draws every one of them and fails if a single bit differs. If a change to the screen's
shaders makes the golden test fail, change the reference lens (`tools/reference/lens.ts`) to match, or the other way
round: the two lenses must agree.

## Every source file

Each begins with its copyright and its licence:

```
// Copyright (C) 2026 Your Name
// SPDX-License-Identifier: GPL-3.0-or-later
```

A test checks it. You keep the copyright of what you write; by contributing it you license it under the same terms as
the rest (GPL-3.0-or-later).

## Not here, and never committed

- Nothing that names or pictures another work's world, its characters or its places.

## The name

The licence covers the work, not the name. A changed version you publish yourself is published under a name of its own.

# Contributing

Thank you for helping with ALYN.

Report a bug or propose an idea in the [issues](https://github.com/vittoriocandolo/alyn/issues/new/choose), where a form
asks for what is needed, and ask a question in the [discussions](https://github.com/vittoriocandolo/alyn/discussions).
Report a vulnerability privately, as [SECURITY.md](SECURITY.md) explains.

## Set up

ALYN uses [pnpm](https://pnpm.io/), and [uv](https://docs.astral.sh/uv/) for the Markdown and spelling checks:

```
pnpm install
pnpm exec playwright install
```

## Check a change

```
pnpm run verify
```

`verify` runs the format and lint and type checks, the Markdown's format (mdformat, wrapped at 120 as the code is), the
spelling of code and documentation (typos, in British English with -ize (Oxford spelling): the -ize words in use are
listed in `_typos.toml`), every test (some in Chromium, Firefox and WebKit), the build, the size budget and the
readability of the paint, and holds the tests' coverage at what it was (it may rise, never fall: raise the thresholds in
`vite.config.ts` when it does). A change is ready when it passes. The browser tests that play whole runs are slower and
run in CI: `pnpm exec vp build && node tools/e2e.ts chromium` runs them by hand.

`pnpm exec vp check --fix` formats the code, `pnpm run markdown` the Markdown, and `pnpm run spelling` checks the
spelling alone.

`pnpm run mutate` runs the mutation tests (StrykerJS) over the rules, the director and the store: about ten minutes. CI
runs them weekly, and they fail if the score falls below the break threshold in `stryker.config.json`.

`pnpm run toolchain` moves vite-plus and the Vite and Vitest it pins, which Dependabot leaves alone.

## Rules

- **The numbers live in `data/`:** those of the nights, the glyphs, the palette, the display and the sound. The game,
  the tools and the tests read them from there, and a change to one of them is made there and nowhere else.

- **Nothing names or pictures another work's** world, its characters or its places.

- **Every source file begins with its copyright and its licence,** which a test checks:

  ```
  // Copyright (C) 2026 Your Name
  // SPDX-License-Identifier: GPL-3.0-or-later
  ```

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

## Commits and pull requests

Write commit subjects in the imperative, such as "Draw a light walled in", with a body that explains why. Keep a pull
request to one change, with its tests and documentation.

## Licence

ALYN is licensed under the GNU GPL version 3 or later. You keep the copyright of what you write; by contributing, you
agree to license your contribution under the same terms. The licence covers the work, not the name: a changed version
you publish yourself is published under a name of its own.

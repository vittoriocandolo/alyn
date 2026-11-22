# ALYN

**Play it at [velse.xyz/alyn](https://velse.xyz/alyn/).**

A small wordless game for one player: five lights on a screen that is being painted black. It runs in a browser, on a
desktop or on a phone held upright, and plays offline once visited. A run is played by pointer or keyboard; a run in
progress is saved after every move and resumed on the next visit, and every finished run joins a record that can be
looked back along and watched again. Its picture is drawn with WebGL2 and its sound is synthesized with Web Audio: it
has no runtime dependencies, and everything it shows and plays is made by its code.

![The third night of a run, in progress](reference/images/01-night-3-in-progress.png)

## The repository

|  |  |
| -- | -- |
| [`docs/tech.md`](docs/tech.md) | How it is built: architecture, algorithms, rendering, sound, storage, tests |
| `src/` | The game: the rules (`core/`), the app, the director, the screen, the sound, the input, the storage |
| `data/` | The numbers the game, the tools and the tests all read |
| `reference/fixtures/` | One whole run as game states |
| `reference/images/` | The reference images, drawn from those fixtures by the game's own code |
| `sim/`, `tools/`, `tests/` | Bots that play the rules, the tools below, and the tests |

## Running it

Node 26 and pnpm (the version in `package.json` is fetched by itself):

```
pnpm install
pnpm exec vp dev
```

and open the address it prints. `pnpm exec vp build` makes the site in `dist/`; every address in it is relative, so it
plays wherever it is put.

`pnpm run verify` runs every check: the format, lint and type checks, the Markdown's format, the tests (among them the
build's frames against the reference's, in Chromium, Firefox and WebKit: `pnpm exec playwright install` first), the
build, the size budget and the readability of the paint. It measures the tests' coverage of `src/` too, and fails if it
falls below what was last measured (`vite.config.ts`).

## Playing

A press on the title starts a run, or goes back to the one that was left. On a phone held upright the picture is turned
on its side. Press a light and drag a quarter of a cell to aim it (its ghost shows where it would stop), and release to
flick it. Press and hold the next trace (or Space) to let the wall move without moving a light. Keys: 1–5 or Tab lift a
light, the arrows aim it, Enter flicks, Esc puts it down, F is full screen, M turns the sound off or on (remembered).
When a night ends, its picture goes to the column beside the field and the next night comes on by itself; after the last
night of a run, the five frames come together in a row with the lights that came through beneath, and a press starts a
new run. Drag outside the field, or use the wheel, ← → (with no light lifted), Home and End, to look back along the
record; press a finished night's frame to watch it again. Add `?still` to the address to freeze the flicker.

The very first run is always the same one (`first-0`, found by `tools/first-seed.ts`, docs/tech.md §3.5); after a light
has been flicked once, every run has a new seed.

## The tools

Run from this directory, after `pnpm install`.

| Command | Does |
| -- | -- |
| `node sim/run-sim.ts` | Plays the game's own rules with five bots and prints what each brings out of a night and of a run (about four minutes) |
| `node tools/first-seed.ts` | Finds the first run's seed (docs/tech.md §3.5) |
| `node tools/reference/render.ts` | Redraws every image in `reference/images/` from the fixtures (about fifteen seconds) |
| `node tools/reference/render.ts golden` | Rewrites the frames the build is compared with, in `tests/screen/golden/` |
| `node tools/reference/check.ts` | Measures how readable the wall's paint is (docs/tech.md §11.4), painted whole and laid stroke by stroke |
| `pnpm exec vp build && node tools/look.ts <name>` | Captures the live build into `reference/images/compare/`, for a before-and-after: the title, a first night, a run resumed in its third night (the column) and a run's end |
| `pnpm exec vp build && node tools/crossing.ts [dir]` | Plays the last move of a night and keeps every frame the page draws through its end: the night's picture leaving for the column. Needs a real GPU to see the motion (the software renderer here draws about one frame in 1.5 s) |
| `node tools/runs.ts` | The runs those two picture (played by the two-move planner) |
| `node tools/sound/study.ts` | Renders the sound study, night 3 of the reference run, to `reference/sound/study-1.wav` with its cue sheet |
| `node tools/sound/game.ts` | Plays the same night through the game's own engine (needs `pnpm exec vp dev --port 5199`), writes `reference/sound/game-1.wav` and compares it with the study |
| `pnpm exec vp build && node tools/e2e.ts [chromium firefox webkit]` | The browser tests: whole runs by keyboard and by pointer, a reload, the record, a resize, a lost graphics context (minutes per browser here) |
| `pnpm exec vp build && node tools/phone.ts <name> [w h ratio]` | Captures the build as a phone held upright shows it, by touch: the title and a first night |
| `node tools/icon.ts` | Draws the icons from the reference run |
| `node tools/preview.ts` | Draws the picture a shared link shows (`public/preview.png`, 1200 × 630) from the reference run |
| `node tools/sound/look.ts <wav>` | Loudness over time, clicks, and a spectrogram of a rendering |

## Contributing

Contributions are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) explains how to report a bug, set up, test and propose a
change.

## Licence

ALYN is free software: you can share it and change it under the terms of the GNU General Public License, version 3 or
(at your option) any later version. See [`LICENSE`](LICENSE). Everything in this repository is covered, the pictures
among them.

The name is not part of the licence: a changed version is published under a name of its own.

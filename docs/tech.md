# ALYN — How It Is Built

How ALYN is built: its architecture, algorithms, rendering, sound, storage and tests.

|  |  |
| -- | -- |
| **Stack** | TypeScript 7 · Vite+ 1 (Vite 8, Vitest 5, Oxlint, Oxfmt) · Node 26 · pnpm 12 · WebGL2 · Web Audio |
| **Runtime dependencies** | None |
| **Assets** | No image, font or audio file in the game: it draws and synthesizes everything; its icons and link preview are drawn by the reference renderer (`tools/icon.ts`, `tools/preview.ts`) |

______________________________________________________________________

## 1. Principles

1. **Data, not classes.** State is plain JSON, saved as it is. Rules are pure functions.
2. **One entry point.** `step(run, action)` is the only way state changes. It returns the new run and the events. An
   illegal action returns the run unchanged with no events.
3. **Closed vocabularies.** Actions, events and cues are discriminated unions handled by exhaustive `switch`es. A
   missing case is a compile error.
4. **Determinism.** The core never touches `Math.random`, `Date` or the DOM. The same seed and the same moves give the
   same run, on any machine.
5. **The picture and the sound are functions of the events and the clock.** Neither holds game truth. So resume, resize,
   the record and the replay need no state of their own.
6. **One source for every number.** The build, the tools and the tests read the same files in `data/`.
7. **The look has one implementation.** `src/screen/light.ts` and `src/screen/paint.ts` are run by the build and by the
   reference renderer alike. The reference images are drawn by the game's own code, so the look in those images is the
   look that ships. Only the lens exists twice, once on the CPU for the reference and once on the GPU for the build, and
   the golden frames hold the two together (§11.4).
8. **Nothing else runs.** No analytics, no settings, no error reporting, and no fallbacks for browsers outside §9.

______________________________________________________________________

## 2. The repository

```
alyn/
├─ README.md
├─ docs/tech.md            # this file
├─ data/                   # nights.json · glyphs.json · palette.json · display.json · sound.json
├─ reference/
│  ├─ fixtures/            # the reference run as game states
│  ├─ images/              # the reference images
│  ├─ sound/               # the sound study: its cue sheet and spectrograms
│  └─ icon/                # the icon, drawn large
├─ tools/
│  └─ reference/           # the reference renderer: the build's own light and paint, without a browser
├─ index.html
├─ src/
│  ├─ core/                # the rules: pure, deterministic                         (§3)
│  ├─ app.ts               # where the player is: entrance, pass, night, …          (§4)
│  ├─ director/            # events → cues in time, for picture and sound together  (§5)
│  ├─ screen/              # the picture                                            (§6)
│  ├─ sound/               # the sound                                              (§7)
│  ├─ input/               # pointer, keys, the aim                                 (§8)
│  ├─ store.ts             # localStorage                                           (§10)
│  └─ main.ts
├─ sim/                    # five bots playing through step()                       (§11.3)
└─ tests/                  # core/ · props/ · screen/ · sound/ · ui/ · sim/ · …    (§11)
```

`src/` may import from `data/` and from nowhere else outside itself. Dependencies between its folders run one way:
`core` knows nothing; `director` knows `core`; `screen`, `sound` and `input` know `core` and `director`'s cue types;
`app` knows all of them.

______________________________________________________________________

## 3. The core

### 3.1 Types

```ts
type Cell = number; // 0..53, y × 9 + x
type Dir = 0 | 1 | 2 | 3; // up, down, left, right
type Segment = { cells: Cell[]; dir: Dir };
type Gate = { side: Dir; cell: Cell };

type Light = {
  id: number; // 0..4
  fate: "field" | "out" | "taken";
  at: Cell | null; // where it stands, or where it was taken; null when out
  ticks: number; // nights survived
};

/** What stopped a slide. */
type Stop = "edge" | "wall" | "light" | "gate";

type Event =
  | { t: "arrive"; light: number; cell: Cell }
  | { t: "seed"; cell: Cell }
  | { t: "trace"; segment: Segment }
  | {
      t: "slide";
      light: number;
      from: Cell;
      to: Cell;
      dir: Dir;
      out: boolean;
      /** Not in the fixtures, which were written before it existed. */
      stop?: Stop;
      against?: number;
    }
  | { t: "wait" }
  | { t: "segment"; segment: Segment }
  | { t: "taken"; light: number; cell: Cell; how: "walled" | "cut" }
  | { t: "closed"; gate: Gate }
  | { t: "night-end"; out: number[] }
  | { t: "run-end"; survivors: number[] };

type Night = {
  n: number; // 1..5
  wall: string; // 54 characters, "0" open or "1" wall
  gates: Gate[];
  traces: Segment[]; // 0, 1 or 2; the first is next
  lights: Light[];
  events: Event[];
};

type Run = {
  version: 1;
  seed: string;
  /** This night's two random streams, as they stand. */
  rng: { board: number; wall: number };
  phase: "night" | "between" | "over";
  night: Night;
  /** Earlier nights of this run. */
  finished: Night[];
};

type Action = { t: "flick"; light: number; dir: Dir } | { t: "wait" } | { t: "next" }; // leave a finished night

/** A flick that would move something: what the ghost shows. */
type Flick = { light: number; dir: Dir; to: Cell; out: boolean };
```

The files in `reference/fixtures/` are `Night` values in exactly this shape.

### 3.2 The interface

```ts
newRun(seed: string): { run: Run; events: Event[] }
step(run: Run, action: Action): { run: Run; events: Event[] }
flicks(night: Night): Flick[]                                                 // every legal flick: for the ghost
replay(seed: string, moves: string): Run                                      // a whole run from its record entry
```

### 3.3 `step`, exactly

```
flick or wait, in phase "night":
  1  flick: move the light (§3.4); refuse the action if it moves nowhere and not out.  → slide
     wait: nothing.                                                                    → wait
  2  the wall's move:
       raise the first trace: its cells become wall.                                   → segment
       every light on those cells is taken, how "walled".                              → taken
       every gate whose cell is now wall is closed.                                    → closed
       every light on the field that is cut off (§3.6) is taken, how "cut".            → taken
       the second trace becomes the first; make a new second trace (§3.5).             → trace
  3  if no light is on the field: the night ends.                                      → night-end
       lights that are out gain a tick. phase becomes "between",
       or "over" if this was night 5 or nobody is out.                                 → run-end

next, in phase "between": set up the next night (§3.7) with the lights that are out.   → arrive, seed, trace, trace
next, in phase "over":    the caller records the run and calls newRun.
anything else:            refused.
```

`newRun` sets up night 1.

While a light is on the field, something can always be flicked. No light there is cut off: a night's one or two seeds
stand too far apart to close anything in, and the wall's move takes whoever it cuts off. So each has an open path to an
open gate, and the last light on that path can take its next step, or go out if it stands on the gate.

### 3.4 The flick

```
slide(night, light, dir):
  (x, y) ← the light's cell;  (dx, dy) ← the direction
  loop:
    (nx, ny) ← (x + dx, y + dy)
    if (nx, ny) is off the field:
      if a gate has this cell and this side: return out, stop "gate"
      return (x, y), stop "edge"
    if (nx, ny) is wall:           return (x, y), stop "wall"
    if (nx, ny) holds a light L:   return (x, y), stop "light", against L
    (x, y) ← (nx, ny)
```

A flick that returns the light's own cell and not `out` is refused.

### 3.5 Traces and randomness

- **Streams.** `mulberry32`, seeded by FNV-1a of `"{seed}/{night}/board"` and `"{seed}/{night}/wall"`. `int(n)` is
  `floor(random() × n)`.
- **Run seed.** Eight characters from `crypto.getRandomValues`, made in `app.ts` (`freshSeed`).
- **The first run's seed** is fixed. `tools/first-seed.ts` finds it once: the first of `first-0`, `first-1`, … whose
  night 1 has a light that can go out in one flick, has no light under the second trace, and on which the two-move
  planner takes all five out. It is written into `src/app.ts` as the constant `FIRST_SEED`, which `tests/ui/app.test.ts`
  also expects.

```
makeTrace(night, reach, spareLights):
  candidates ← []
  for each cell c in order 0..53, neither wall nor traced, touching (up, down, left, right) a wall or traced cell:
    for each dir in order up, down, left, right:
      run ← cells from c in that direction that are on the field and neither wall nor traced, at most the night's length
      if spareLights and a light stands on any cell of run: skip
      add { cells: run, dir }
  if candidates is empty: return none
  best ← none
  repeat reach times:
    k ← int(candidates.length) from the wall stream
    score ← (smallest grid distance from any cell of k to any light on the field) − 0.25 × (k's length)
    if best is none or score < best's score: best ← k
  return best
```

- `reach` is the night's reach plus the number of lights taken so far in the run.
- `spareLights` is true only for the first trace made when a night is set up.

### 3.6 Cut off

A light is cut off when a flood fill from its cell, stepping up, down, left and right through cells that are not wall
(other lights do not block), reaches no gate cell that is not wall.

### 3.7 Setting a night up

All draws are from the night's `board` stream, in this order. The numbers come from `data/nights.json`.

```
1  seeds, until the night has its number:
     "centre": (4, 2 + int(2))
     "inside": (1 + int(7), 1 + int(4))
     "edge":   s ← int(4);  top (int(9), 0) · bottom (int(9), 5) · left (0, int(6)) · right (8, int(6))
     reject if closer than 3 cells (4 for "edge"), counted along the grid, to an earlier seed
2  gates, until the night has its number:
     side ← int(4);  i ← 1 + int(7) for top and bottom, 1 + int(4) for left and right
     reject if an earlier gate of the same orientation has the same i, or the gate cell is on or beside a seed
3  lights, one for each light that starts the night, in id order:
     (int(9), int(6))
     reject a seed, a gate cell, a cell holding a light, and any cell touching a seed, diagonals included
4  traces: makeTrace(spareLights), then makeTrace()
```

If any step makes 400 draws without finishing, setup starts again from step 1, drawing on from the same stream: never
from its start, so a seed always sets up the same night.

### 3.8 The record entry

A finished run is kept as `{ seed, moves }`; who came through is read from its replay. `moves` is one character per
action: a flick is `"a"` plus `light × 4 + dir` (`a` to `t`), a wait is `w`, a `next` is `.` (`n` would be light 3
flicked down).

______________________________________________________________________

## 4. The app

Where the player is: one small state machine in `app.ts`.

| State | Shows | Leaves on |
| -- | -- | -- |
| `entrance` | The title | Any press: the sound may start, and the run in progress, a new run or a finished run's end comes on (`setting`) |
| `setting` | A change of scene: the pass from the title (1.8 s), a night being set up, a run's end coming together | Its end, by itself: `night`, or `over` for a finished run |
| `night` | The field | The run's phase: `between`, once the night's hold has run, sets the next night up by itself (`setting`); `over` brings on the run's end (`setting`) |
| `over` | The run's five frames | A press: the run joins the record and a new one begins (`setting`) |

Looking back along the record is not a state: in `night` and `over` the view can leave the field (`Screen.away`). While
it is away the field takes no input, and a press brings the view back.

While a cue that locks input is running (§5), and throughout `setting`, no input is taken.

______________________________________________________________________

## 5. The director

Turns the events `step` returned into **cues**: things that happen at a time, for a length of time, to the picture and
to the sound together.

```ts
type Cue = { at: number; dur: number; lock: boolean } & CueKind; // CueKind: slide, flare, brush, taken, trace, …
schedule(events: Event[], now: number): Cue[]
```

- Times are in seconds on the page's clock (`performance.now()`). Picture and sound read the same list; the sound
  converts each time to its own clock, at least 5 ms ahead.
- Each frame the screen asks the director for every cue that is running and how far through it is.

**The schedule.** Lengths are in milliseconds.

| Events | Cues, in order |
| -- | -- |
| `slide` | slide (60 ms a cell, at least 140) · stop (80) · a gap of 40 |
| `wait` | (the hold has already been shown) |
| `segment` | flare (120) · brush (280 + 70 for each cell beyond two) |
| `taken`, walled | starts when the brush's front reaches the cell: flash (200) · show through (800) |
| `taken`, cut | starts when the brush ends: drain (900) |
| `closed` | nothing of its own: the gate's light is covered by the brush |
| `trace` (after a segment) | starts when the brush ends: the old second trace fills in (240) · the new one flickers in (240), together |
|  | **input unlocks 120 ms after the brush ends** |
| `night-end` | hold (2000); then, between nights, the next night comes by itself; after the last, the field is closed and the run's frames come together by themselves, and only then does the state wait for a press |
| `arrive` … (a night being set up) | field shrinks into the column (700) · lights arrive 300 apart, each over 600 · a gap of 100 · seed (300) · traces (240 each) |
| `run-end` | the field closed (930), its picture to the column (700, over the closing) · a pause on black (300) · the survivors' lines come on (700) and the frames grow into their row (1200) · survivors' notes |

Everything up to the unlock has `lock: true`. Nothing after it does: a taken light's last second plays under the
player's next move.

Two cues carry no picture or sound of their own. **`commit`** says from when an event is part of the night the picture
shows: a slide when its stop ends, a segment as its flare starts, what the segment did (who it took, the new trace, the
end of the night) as its brush ends, someone cut off when their drain ends. **`lock`** runs from the step to the unlock.
`src/screen/view.ts` builds the night at any moment from the night before and the committed events.

A press during a lock is dropped, not queued.

______________________________________________________________________

## 6. The screen

Two things are drawn on the CPU, by the same code the reference renderer runs, and everything else on the GPU.

**The reference scale.** Everything the CPU draws is drawn as if a cell were 108 pixels (`display.json`), whatever the
screen, and the GPU scales it. So the brush's bristles, the fractures and the light's drift look the same on every
screen, a stroke costs the same on every screen, and at 1440 × 900 the build and the reference are the same picture
pixel for pixel.

### 6.1 Layout

`layout(width, height)` gives the cell size `c` and the place of the column, the field and the room for lights that are
out. `c` is a multiple of 12 device pixels, so a display line is a whole number of pixels.

The drawing buffer is the CSS size times the device pixel ratio, scaled down if needed so that it holds at most 2560 ×
1600 pixels.

### 6.2 The light (CPU)

`src/screen/light.ts`. It writes brightness per display line into a `Float32Array`: one texel per line across the screen
(about 160), one per reference pixel down, three channels.

It is drawn in two layers, so that a frame costs little.

| Layer | Holds | Redrawn |
| -- | -- | -- |
| **Ground** | Open ground, and the light under the wall | When a segment comes, and on resize. A whole field takes about 30 ms; one segment's cells, about 3. |
| **Marks** | Traces, glyphs, afterimages, gates, the edge, lights that are out | Every frame in which a cue is running |

The two are combined (the brighter wins and the other adds 22%) and uploaded as one `RGB16F` texture, **L**. Line
flicker is not drawn here: it is a multiplier in the shader.

`drawNight` is `drawGround` then `drawMarks`, so the reference draws a night in one call. The ground is drawn in the
worker, for each moment of a turn at which the night the picture shows changes (the director's `commit` cues, §5), and
is asked for as soon as the turn is known; the marks are drawn on the main thread by `src/screen/marks.ts`, which at
rest draws exactly what `drawMarks` and `drawFrame` draw.

### 6.3 The paint (CPU, in a worker)

`src/screen/paint.ts`, run in `paint.worker.ts`. The title is the costliest paint in the game (about 1.5 s for a whole
screen), so it is never waited for: `titleParts` splits it into its rows and its cuts, the worker sends each as it is
laid (the box it changed, before and after), and the screen lays them on the title's own schedule, each when its moment
has come and it has been painted, whichever is later. The bare screen it starts from is made on the main thread, so
drawing begins on the first frame. A title shown at rest (a resize, the golden frame) is shown once all its parts have
come. A stroke is drawn once, when its segment comes, during the 120 ms of the flare.

- **Size.** Paint is drawn at the reference scale and sampled with linear filtering. A stroke costs about 25 ms
  (measured: 24 ms) on any screen. A whole night, on resize or resume, is about 0.3 s.
- **What is stored**, in two textures, `RGBA8` and `RGBA16F`:

| Texture | R | G | B | A |
| -- | -- | -- | -- | -- |
| **P0** | Light let through by everything beneath the top stroke | The top stroke's cover, as if it were old | Where the top stroke is thin when fresh (the streaks between bristles) | The turn the top stroke was laid |
| **P1** | Height, in u | Gloss | How far along its stroke this texel is (0 at its start, 1 at its end) | A floor: light that gets through whatever the paint says (someone taken lies here) |

- **What gets through**, computed in the shader each frame:

  `through = max(P1.A, P0.R × (1 − P0.G × (1 − 0.88 × fresh × P0.B)))`, with `fresh = 0.35 × e^(−(turn − P0.A) / 1.1)`.

  At any one turn this is exactly the reference's `through`. Because `fresh` depends on the turn, old paint closes
  without being redrawn.

- **A stroke being laid.** The textures as they were before it are kept as **P0′** and **P1′**. While the brush cue
  runs, a texel of the new stroke whose `P1.B` is beyond the brush's front shows the old textures. When the cue ends,
  the old ones are dropped.

  The worker keeps the night's paint (`WallLayer` in `paint.ts`) and lays each stroke onto it as its turn is played,
  with those it walls in. It sends back only the box the stroke can change (its cells and one cell around them), before
  and after; P0′ and P1′ are that box alone, and the new paint replaces that box of P0 and P1. A texel belongs to the
  new stroke when its `P0.A` is the stroke's turn. The front is ragged as the reference's brush is: each bristle (2.3 px
  across the stroke) gives out up to 16 px early. A stroke laid as it comes is laid as the newest stroke of a whole
  night is; when the night is later painted whole (a resize), the older strokes' relief differs by the thinness they had
  when fresh, which is too slight to see and is measured by `check.ts` both ways.

### 6.4 The passes (GPU)

| # | Pass | Reads | Writes | Does |
| -- | -- | -- | -- | -- |
| A | **Visible** | L, P0, P1 (and P0′, P1′) | V, full size, `RGBA16F` | For each pixel: its display line and line-cell; the light of that line, times the line's flicker, shifted sideways if the row is torn; times `through`. |
| B | **Spread** | V | halvings of V, blurred | *Near* (the reference's blur of radius 5) at half size, *far* (radius 22) at an eighth. |
| C | **Lit** | V, P1, near, far | T, full size | V, plus the paint's own light: the lamp's glint on ridges, and the colour of nearby light on their flanks (`fuse` in the reference). |
| D | **Fringe** | T | F, full size | Red and blue sampled apart. |
| E | **Bloom** | F | F blurred three ways, and a streak | The reference's three blurs (2, 9 and 34 px): at full size, a quarter and a sixteenth; and what is nearly white, streaked sideways. |
| F | **Develop** | F, bloom | the screen | The three blooms added, falloff, grain, roll-off, sRGB. |

A blur here is a Gaussian as wide as the reference's three passes of a box, less what the halving and the stretching
back already add. Three full-size targets are enough for all of it.

- Noise in the shaders (flicker, tears, grain) is the reference's integer hash, so a frame with flicker frozen can be
  compared with a reference image.
- When no cue is running and the display is still (reduced motion), nothing is drawn until something changes.
- **Context loss.** On `webglcontextlost` the frame loop stops. On restore, every texture is rebuilt from the events.
  Nothing else is kept on the GPU.

### 6.5 The record

The screen is `screen.ts`, which keeps the order of a frame, and five parts with small interfaces: `stage.ts` (what a
stage is, how it is made, how the worker's paint goes on, how a turn plays on it), `see.ts` (A to C for one stage),
`lens.ts` (D to F), `gaze.ts` (the focus and the lamp) and `along.ts` (the view along the record). The record is one row
along which the view moves (`layout.ts`, `record()`): the title at its left end, every earlier run's five frames at 60%
of the end of a run's, then this run's screen. `App` replays each record entry (`replay`) and gives the screen their
nights (`Screen.record`). The pass (`Screen.pass`) leaves the title parked at the left end and glides the view to the
field; while the title and the field are both in view, both are drawn, each shifted to its place (`uShift`), and joined
before the lens. Record pictures are drawn at a smaller paint scale (cell 48) and kept as small textures, at most three
being made at once, nearest first; those far from the view are let go. Watching an old night (`Screen.watch`) plays it
as a small live stage of its own, with its own paint in the worker (paint layer 1), its timing pressed into six seconds.

- A frame of a finished night is drawn once, at the size it is shown, through the same passes, and kept as a texture
  while a scene on the screen shows it or the view is near it; the rest are let go, and drawn again when needed.
- Earlier runs are rebuilt from their record entries with `replay`, a run at a time, as the view approaches them.
- A replay of an old night feeds that night's events to the director again and draws the result into its frame.

______________________________________________________________________

## 7. The sound

`src/sound/` is the score, played all the time, and changed by the night. `data.ts` (the numbers, from
`data/sound.json`), `noise.ts`, `voice.ts` (a light's voice), `events.ts` (a glint, a stroke's pressure, the fall of a
light walled in), `sound.ts` (the engine: voices, bass, glints, the tape, the hall). It can be absent: with sound off,
no audio context exists.

- **Driven by cues and by the wall.** `App.cue` gives each list of cues to the screen and the sound together; only
  `arrive`, `slide` (out), `walled`, `cut` and `brush` are heard. Each frame `Sound.frame` is told the share of the
  field under paint, which wears the tape. `App` tells it when a field is closed (`close`) and when a new one comes on
  (`open`). Nothing the hand does reaches it.
- **One pulse.** A voice's swell is started in phase with its glyph's pulse on the screen (the page's clock at the
  moment the voice is made).
- **The reference.** `tools/sound/study.ts` renders the study from a fixture night; `tools/sound/game.ts` (with
  `pnpm exec vp dev --port 5199`) plays the same night through the engine, offline in Chromium, writes
  `reference/sound/game-1.wav`, and compares the two renders two seconds at a time. Within about 2 dB after the first
  seconds; the swells' phases differ, because they follow the picture.

______________________________________________________________________

## 8. Input

`src/input/hand.ts` turns presses and keys into an **aim** for the screen to draw and an **action** for `step`: a small
state machine, with no DOM in it. Looking along the record (a drag outside the field, the wheel, ← →, Home and End) is
read by `main.ts` and passed to `App.look`.

- Pointer events only (`pointerdown`, `pointermove`, `pointerup`, `pointercancel`), with pointer capture while a light
  is lifted.
- Positions are converted to cells by `layout`. The ghost is `flicks(night)` filtered by the lifted light and the aimed
  direction.
- `keydown` with `repeat` true is ignored, and so are the function keys, which stay the browser's. The canvas takes
  focus on load and has `tabindex="0"`.
- `touch-action: none` and `user-select: none` on the canvas; `contextmenu` is prevented there.

______________________________________________________________________

## 9. Platform and budgets

|  |  |
| -- | -- |
| **Browsers** | Current Chromium, Firefox and WebKit. WebGL2 with `EXT_color_buffer_float` (or `…_half_float`) is required. Without it the page shows one line of plain text. |
| **Frame** | 60 a second at 1440 × 900 on integrated graphics. Budget for a frame: 2 ms of script, 6 ms of GPU. |
| **A stroke** | Drawn in a worker in under 40 ms, inside the 120 ms flare, so the brush never starts late. |
| **A resize or resume** | The field is whole again within 0.5 s. |
| **Memory** | Under 150 MB of textures at the largest buffer. |
| **Size** | At most 50 KB of JavaScript, gzipped, shaders included. `tools/size.ts` enforces it. |
| **Start** | The title is on screen within one second of the page loading, from a local build. |
| **Keyboard** | The whole game can be played from the keyboard. |
| **Reduced motion** | Honoured: no flicker, torn rows or drift, still grain, strokes that appear whole, and fades through black in place of the pass and the change between nights. |
| **Smallest screen** | 1024 × 640: a cell of 72 px, so a light's target is at least 72 × 72. Smaller windows still lay out and play, smaller. |
| **Screen readers** | Not supported. The page says so in one sentence that only they receive. |

**On a phone.** The game is played upright on a phone and landscape on desktops and tablets.

|  | Problem | What is done |
| -- | -- | -- |
| **Upright** | The layout is 12.8 × 8.2 cells wide. On a 390 × 844 phone a cell would be 24 px and the field 216 px: unplayable | The screen is a monitor on its side: the same wide picture, drawn whole, turned a quarter clockwise in the last pass of the lens, its left at the top. The field stands 6 wide × 9 tall, the column of nights is a row above it, the record runs down the phone, the display lines lie level. The rules, seeds, fixtures and goldens are untouched. The camera stays upright: the colour fringe and the streak run level with the device. Test: `tests/screen/turned.browser.test.ts` |
| **The thumb** | Aiming is a quarter-cell drag from the light; the thumb covers the light and the cells round it | A finger's press lifts the nearest light within 0.3 of a cell past its own cell (a target 1.6 cells, about 70 points, wide); never across a trace's cell. The ghost lies ahead of the drag, so the finger does not hide it |
| **Edges** | Dragging to look back along the record could meet the system's edge gestures | Upright, the record runs along the phone's length and is dragged up and down, away from the side edges' back gesture |
| **The page** | Pinch and double tap zoom, a long press calls up a menu, the page scrolls past its end, browser bars come and go | `index.html`: no zoom, no callout, no tap flash, no overscroll, `100dvh`, drawn under the notch (`viewport-fit=cover`) |
| **Sound** | iOS mutes Web Audio with the silent switch; audio must start on a touch | The first press starts the score, and every press wakes it after an interruption. The silent switch is respected |
| **Background** | A hidden page | The browser stops drawing it; the score fades and is suspended |
| **Battery and heat** | Every frame is about 25 GPU passes, two blurs at full size | `src/pace.ts`: if the median frame over two seconds is slower than 45 a second, the buffer steps down (2560 × 1600 → 1920 × 1200 → 1440 × 900 → 1024 × 640 pixels), remembered for that device for a week, and stepped back up when frames have room again. Off in a browser driven by tests unless the address has `?pace` |
| **What is kept** | Safari may clear a site's storage after seven days without a visit, and with it the record | The page asks for its storage to be kept (`navigator.storage.persist`); a game added to the home screen is kept regardless |
| **Offline, installed** | — | A web manifest, the icons, and an offline worker the build writes with exactly that build's files (`vite.config.ts`). Every address is relative: the game plays at a domain's root or under any path |
| **Safe areas** | Notches, rounded corners, the home bar | Upright, they fall in the 140-point margins at the picture's ends, where nothing is drawn |

The icons are drawn by the reference renderer (`tools/icon.ts`): a light in the corner of night 3, the black beside it
and its gate below.

______________________________________________________________________

## 10. Storage

| Key | Holds | Written |
| -- | -- | -- |
| `alyn.run.v2` | The run in progress: its `Run` | After every `step` |
| `alyn.record.v2` | Every finished run: `{ seed, moves }[]`; who came through is read from the replay | On the press after a run ends |
| `alyn.record.v1` | The record as it was first kept, with each run's survivors: read while there is no v2, never written | Never |
| `alyn.record.unread`, `alyn.record.unread.2`, … | Each record that could not be read, set aside as it was (once each) | On the press after a run ends, if the record cannot be read |
| `alyn.mute.v1` | Sound off or on | On M |
| `alyn.first.v1` | Set once a light has been flicked | Once |
| `alyn.pace.v2` | How many steps down this device needs, and when it was measured: `step@time`, forgotten after a week | When the pace steps down, or back up |

- Every access is wrapped. With storage blocked or full, the game plays and forgets.
- A value that does not parse, or has another `version`, is ignored and left alone.
- The record is never trimmed. A thousand runs are under 100 KB.
- A saved run is kept only if `replay(seed, movesOf(run))` gives it back exactly. `movesOf` reads the moves from the
  run's own events.
- A finished run is written to the record, and the run in progress removed, on the press that starts the next run; until
  then a reload shows its end again.

______________________________________________________________________

## 11. Tests

### 11.1 Rules (`tests/core`, one test each)

01. A flicked light stops before the edge, before the wall, and before another light, and the event names what stopped
    it.
02. A light slides out through a gate when moving towards the gate's side, and not when passing it sideways.
03. A light on a gate cell goes out with a flick towards the gate.
04. A flick that moves nothing is refused: same run, no events.
05. After a flick or a wait the first trace is raised, the second becomes the first and a new one is made.
06. A light on a raised cell is taken as *walled*.
07. A light with no open path to an open gate is taken as *cut*; other lights do not block the path.
08. A light with such a path is not taken, however far the path.
09. A gate cell that becomes wall closes its gate.
10. The first trace of a night never lies on a light; the second may.
11. A trace starts beside wall or a trace, runs straight, never overlaps wall or a trace, and is no longer than the
    night's length.
12. Reach: the drawn candidate nearest a light wins; ties go to the first drawn.
13. Reach grows by one for each light taken in the run, in this night and in earlier ones.
14. While a light is on the field, something can be flicked: at the start of a night and after every move.
15. The night ends when no light is on the field, after the wall's move.
16. Traces left at the end of a night are never raised.
17. Lights that were out start the next night with one more tick; taken lights do not start.
18. The run ends after night 5, or at once when a night ends with nobody out.
19. Setup follows §3.7 for every night.
20. `replay(seed, moves)` rebuilds the same run that was played.
21. Each fixture in `reference/fixtures/` is a state `step` can reach: replaying its events from its setup gives its
    wall, traces and lights.

### 11.2 Invariants (`tests/props`, fast-check, any seed and any sequence of legal actions)

- there are always five lights, each in exactly one fate;
- no light stands on wall, and no two lights share a cell;
- the wall never shrinks, and a taken light never returns;
- while a light is on the field, something can be flicked;
- every night ends within 56 turns;
- save, load and continue equals continue;
- a record entry replays to the events that were played.

### 11.3 Sim parity (`sim/run-sim.ts`)

`node sim/run-sim.ts` plays five bots through `step` and prints what each brings out. `tests/sim/parity.test.ts` holds
the game to them within 0.25 survivors a run (200 runs each for the reacting bot and the one- and two-move planners).
The fixtures are frozen, and the reference renderer reads them only.

### 11.4 The look (`tests/screen`, in Chromium, Firefox and WebKit)

- **One implementation.** The reference renderer imports `src/screen/light.ts` and `paint.ts`; there is nothing to keep
  in step.
- **Golden frames.** The title and `night-3-in-progress` are the reference images themselves
  (`reference/images/00-title.png`, `01-night-3-in-progress.png`); `night-5`, which has no reference image, is written
  to `tests/screen/golden/` by `node tools/reference/render.ts golden`. Each is a whole screen at 1440 × 900. With
  flicker frozen, the build draws the same three, in Chromium, Firefox and WebKit. Each pair is reduced eightfold and
  compared, the whole frame and, for the two nights, this run's column alone (its finished nights are drawn by another
  path: once, small, and kept). Each comparison has its own limit, about half again what was measured (`LIMIT` in
  `tests/screen/golden.browser.test.ts`), in levels of 255: not zero, because the GPU's blurs are Gaussians matched to
  the reference's box blurs. Measured: the title 0.98; night 3, 0.35 and its column 0.66; night 5, 0.49 and its column
  1.10.
- **The crossing** (`crossing.browser.test.ts`). With flicker frozen, a finished field is closed from a known moment,
  and the screen drawn before, half way through and after the picture's move to the column: it must be lit between the
  column and the field half way, and gone from there, and in its frame, after.
- **A session** (`session.browser.test.ts`). The screen at 320 × 200 through all it does, each step read from its
  pixels: the title laid, the pass, a night played, closed and crossed from, the end of a run, the record looked along
  and a night of it watched again, and the same with reduced motion.
- **Readability.** `tools/reference/check.ts`, on 200 states: every wall cell at least 60% paint and 97 in 100 at least
  70%; no open cell more than 3% paint.

### 11.5 Sound, input, browsers

- **Sound** (`tests/sound`, three browsers): each voice, a glint, a stroke's pressure and the fall, at the levels the
  study gives them (within 1.5 dB); a taken voice's silence; a stroke's dropout; a whole fixture night through the
  engine under −1 dB; what each change of the score does to it, from a light getting out to a tab hidden.
- **Input** (`tests/ui`): the aim's state machine, by synthetic pointer and key events, including a lost pointer and a
  press during a lock.
- **The app** (`tests/ui`): every state and what leaves it, on a screen and a sound that record what they are told; and
  on a real screen, in three browsers, a run left in mid-night, or at its end, that comes back from the title and is
  played on.
- **The page** (`tests/main.browser.test.ts`, three browsers): what `main.ts` tells the app of pointers, keys and sizes,
  a context lost and given back, and each way it stops with its one plain line.
- **Browsers** (`tools/e2e.ts`, against the build, in any of Chromium, Firefox and WebKit): a whole run by pointer; a
  whole run by keyboard; a reload in mid-night that resumes; the pass and the record; a resize in mid-night; a lost and
  restored WebGL context; an error that stops the game in sight. Not part of `pnpm run verify` (in software drawing a
  whole run takes minutes): CI runs them in Chromium on every pull request, and by hand
  `pnpm exec vp build && node tools/e2e.ts chromium firefox webkit` runs them in all three.

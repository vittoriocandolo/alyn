// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// ALYN. How it is built is in docs/tech.md.
import { App } from "./app.ts";
import { buffer } from "./screen/layout.ts";
import { Screen } from "./screen/screen.ts";
import { Sound } from "./sound/sound.ts";
import { Pace } from "./pace.ts";
import { mute, muted, pace as remember, paced } from "./store.ts";

const canvas = document.querySelector<HTMLCanvasElement>("#screen");
if (canvas === null) throw new Error("index.html has no #screen canvas");

const gl = canvas.getContext("webgl2", { alpha: false, antialias: false });
const floats =
  gl !== null && (gl.getExtension("EXT_color_buffer_float") ?? gl.getExtension("EXT_color_buffer_half_float")) !== null;

/**
 * The game stops, and says so in one plain line where the screen was (docs/tech.md §9): the only words it ever shows.
 * It stops once; the run was saved after its last move, so a reload goes on from there.
 */
let stopped = false;
function stop(line: string): void {
  if (stopped) return;
  stopped = true;
  const p = document.createElement("p");
  p.className = "plain";
  p.textContent = line;
  canvas?.replaceWith(p);
}
const BROKEN = "ALYN has stopped. Reload the page: your run is kept.";

if (gl === null || !floats) stop("ALYN needs a browser with WebGL2.");
else {
  // anything not caught where it happened stops the game in sight, rather than leaving a dark page that no longer
  // answers (the expected refusals, of sound or of full screen, are caught where they are asked for)
  addEventListener("error", () => {
    stop(BROKEN);
  });
  addEventListener("unhandledrejection", () => {
    stop(BROKEN);
  });
  play(canvas, gl);
}

function play(canvas: HTMLCanvasElement, gl: WebGL2RenderingContext): void {
  // what the game keeps is asked to be kept: a browser may otherwise clear a site's storage when it is not visited for
  // a while (Safari, after seven days), and with it the record of every run
  void navigator.storage?.persist?.().catch(() => false);
  // once built, the page is kept for playing offline
  if (import.meta.env.PROD && "serviceWorker" in navigator)
    void navigator.serviceWorker.register("sw.js").catch(() => undefined);
  const still = new URLSearchParams(location.search).has("still");
  // reduced motion, if the system asks for it; read once, as the game opens
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const failed = (): void => {
    stop(BROKEN);
  };
  /**
   * A screen; or, if this device cannot compile its shaders or draw into its targets, the plain line, and the error
   * thrown on, for the browser's console.
   */
  const made = (): Screen => {
    try {
      return new Screen(gl, { still, reduced, failed });
    } catch (error) {
      stop("ALYN cannot draw on this device.");
      throw error;
    }
  };
  let screen = made();
  const sound = new Sound(muted(), mute);
  const app = new App(screen, sound);

  // An upright screen shows the wide picture on its side, its left at the top (docs/tech.md §9): the picture is always
  // wide, and only the last pass of the lens, and the page's reading of pointers and arrows, know otherwise.
  let turned = false;
  // fewer pixels on a device whose frames are slow (src/pace.ts); where it was found to be, it starts (not in a browser
  // driven by tests, which draws in software and is compared at full size; `?pace` turns it on)
  const watched = navigator.webdriver && !new URLSearchParams(location.search).has("pace");
  const pace = new Pace(watched ? 0 : paced());
  const fit = (): void => {
    const { w, h } = buffer(canvas.clientWidth, canvas.clientHeight, devicePixelRatio, pace.budget);
    pace.quiet(performance.now() / 1000);
    if (canvas.width === w && canvas.height === h) return;
    canvas.width = w;
    canvas.height = h;
    turned = h > w;
    if (turned) app.resize(h, w, true);
    else app.resize(w, h);
  };
  const scale = (): number => canvas.width / Math.max(1, canvas.clientWidth);
  /** A pointer's place in the picture, in its pixels. */
  const inPicture = (event: PointerEvent | WheelEvent): { x: number; y: number } => {
    const x = event.offsetX * scale(),
      y = event.offsetY * scale();
    return turned ? { x: y, y: canvas.width - x } : { x, y };
  };
  /** A pointer's place, in cells on the field. */
  const onField = (event: PointerEvent): { x: number; y: number } => {
    const p = screen.place,
      at = inPicture(event);
    return { x: (at.x - p.ox) / p.cell, y: (at.y - p.oy) / p.cell };
  };
  /** How far past a light's cell a press still lifts it: a finger is less exact than a mouse. */
  const reach = (event: PointerEvent): number => (event.pointerType === "mouse" ? 0 : 0.3);
  /** The arrows as the player sees them, turned with the picture. */
  const arrow = (key: string): string =>
    turned
      ? ({
          ArrowUp: "ArrowLeft",
          ArrowRight: "ArrowUp",
          ArrowDown: "ArrowRight",
          ArrowLeft: "ArrowDown",
        }[key] ?? key)
      : key;

  // the screen's size first, so that the title is painted once, for the screen it is shown on
  fit();
  void app.begin();
  // a window being dragged to a new size asks many times; answer once it has settled
  let settling = 0;
  addEventListener("resize", () => {
    window.clearTimeout(settling);
    settling = window.setTimeout(fit, 120);
  });
  // a press the game does not take (outside the field, or on nothing) can drag the view along the record
  let dragging: { id: number; x: number } | null = null;
  canvas.addEventListener("pointerdown", (event) => {
    if (!event.isPrimary || event.button > 0) return;
    const at = inPicture(event);
    if (app.touch(at.x, at.y)) return;
    if (app.press(event.pointerId, onField(event), reach(event))) canvas.setPointerCapture(event.pointerId);
    else {
      dragging = { id: event.pointerId, x: at.x };
      canvas.setPointerCapture(event.pointerId);
    }
  });
  canvas.addEventListener("pointermove", (event) => {
    const at = inPicture(event);
    screen.aim(at);
    if (dragging?.id === event.pointerId) {
      const x = at.x;
      app.look(dragging.x - x);
      dragging.x = x;
      return;
    }
    app.move(event.pointerId, onField(event));
  });
  canvas.addEventListener("pointerup", (event) => {
    if (dragging?.id === event.pointerId) dragging = null;
    app.release(event.pointerId);
  });
  canvas.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      const d = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
      app.look(d * (event.deltaMode === 1 ? 16 : 1) * scale()); // a wheel may count in lines
    },
    { passive: false },
  );
  // a pointer lost without a release (cancelled, its capture lost, the window left) ends a drag along the record too
  const lose = (event: PointerEvent): void => {
    if (dragging?.id === event.pointerId) dragging = null;
    app.lose(event.pointerId);
  };
  canvas.addEventListener("pointercancel", lose);
  canvas.addEventListener("lostpointercapture", lose);
  canvas.addEventListener("pointerleave", () => {
    screen.aim(null);
  });
  // a hidden tab is silent, and comes back over 300 ms
  document.addEventListener("visibilitychange", () => {
    sound.hidden(document.hidden);
  });
  addEventListener("blur", () => {
    dragging = null;
    app.putDown();
  });
  canvas.addEventListener("contextmenu", (event) => {
    event.preventDefault();
  });
  addEventListener("keydown", (event) => {
    if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === "m" || event.key === "M") {
      sound.toggle();
      return;
    }
    if (event.key === "f" || event.key === "F") {
      // not every browser has full screen for a page (an iPhone's has not), and any may refuse it
      if (!document.fullscreenEnabled) return;
      const change =
        document.fullscreenElement === null ? document.documentElement.requestFullscreen() : document.exitFullscreen();
      change.catch(() => undefined);
      return;
    }
    if (app.key(arrow(event.key))) event.preventDefault();
  });
  addEventListener("keyup", (event) => {
    app.keyUp(arrow(event.key));
  });
  canvas.focus();

  // the graphics context lost (docs/tech.md §6.4): nothing is drawn until it is back; then a new screen, rebuilt from
  // the state of the game, which never left the CPU
  let lost = false;
  canvas.addEventListener("webglcontextlost", (event) => {
    event.preventDefault();
    lost = true;
  });
  canvas.addEventListener("webglcontextrestored", () => {
    // a restored context has none of its extensions: drawing into float textures is asked for again
    void (gl.getExtension("EXT_color_buffer_float") ?? gl.getExtension("EXT_color_buffer_half_float"));
    screen.release();
    screen = made();
    if (turned) void screen.resize(canvas.height, canvas.width, true);
    else void screen.resize(canvas.width, canvas.height);
    app.restore(screen);
    lost = false;
  });

  // one clock for everything: the director's cues are on performance.now(), so the frames are too (a frame that throws
  // stops the game in sight: once is enough to leave its state unknown; the error is thrown on, for the browser's
  // console)
  const frame = (): void => {
    if (stopped) return;
    try {
      if (!lost) {
        const now = performance.now() / 1000;
        app.tick();
        screen.frame(now);
        if (!watched && pace.frame(now)) {
          remember(pace.step);
          fit();
        }
      }
    } catch (error) {
      stop(BROKEN);
      throw error;
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// docs/tech.md §6.4, §9: the page itself, `main.ts`, on a canvas like index.html's: what it tells the game of pointers,
// keys and sizes, what it does when the browser takes something away, and the one plain line when it cannot go on. The
// frames are the test's to ask for, and what the page tells the app and the screen is read as it is told.
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { App } from "../src/app.ts";
import { Pace } from "../src/pace.ts";
import { titleLayout } from "../src/screen/layout.ts";
import { Screen } from "../src/screen/screen.ts";
import { Sound } from "../src/sound/sound.ts";

// each test opens the page, its shaders compiled and its title painted: seconds, where that is done in software
vi.setConfig({ testTimeout: 600_000 });

const W = 320,
  H = 200;
const BROKEN = "ALYN has stopped. Reload the page: your run is kept.";

/** What the page listens for on the window, as it asked: called by `tell`, and taken away after each test. */
let listening: { type: string; listener: (event: Event) => void }[] = [];
let nextFrame: FrameRequestCallback | null = null;
let opened = 0;
const home = location.href;

beforeEach(() => {
  localStorage.clear();
  const listen = window.addEventListener.bind(window);
  vi.spyOn(window, "addEventListener").mockImplementation((type: string, listener: unknown) => {
    listening.push({ type, listener: listener as (event: Event) => void });
    // the errors a test makes are told to the page alone: the test's own runner listens for them too
    if (type !== "error" && type !== "unhandledrejection") listen(type, listener as EventListener);
  });
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    nextFrame = callback;
    return 1;
  });
  vi.spyOn(HTMLCanvasElement.prototype, "setPointerCapture").mockReturnValue();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  for (const { type, listener } of listening) window.removeEventListener(type, listener);
  listening = [];
  nextFrame = null;
  document.querySelector("#screen, .plain")?.remove();
  history.replaceState(null, "", home);
  localStorage.clear();
});

const tell = (type: string, event = new Event(type)): void => {
  for (const l of listening) if (l.type === type) l.listener(event);
};
/** The next frame, drawn; true if another was asked for after it. */
const frame = (): boolean => {
  const draw = nextFrame;
  nextFrame = null;
  draw?.(performance.now());
  return nextFrame !== null;
};
const line = (): string | null | undefined => document.querySelector(".plain")?.textContent;

/** The page's canvas, this large, and the page run on it, as if opened afresh. */
async function open(w = W, h = H): Promise<HTMLCanvasElement> {
  const canvas = document.createElement("canvas");
  canvas.id = "screen";
  canvas.tabIndex = 0;
  canvas.style.cssText = `position: fixed; left: 0; top: 0; width: ${w}px; height: ${h}px`;
  document.body.append(canvas);
  await run();
  return canvas;
}
/** `main.ts`, run again: under another address, or the browser would not. */
const run = (): Promise<unknown> => {
  const again = `../src/main.ts?opened=${++opened}`;
  return import(/* @vite-ignore */ again);
};

const pointer = (canvas: HTMLCanvasElement, type: string, x: number, y: number, more: PointerEventInit = {}): void => {
  canvas.dispatchEvent(
    new PointerEvent(type, {
      clientX: x,
      clientY: y,
      pointerId: 7,
      isPrimary: true,
      button: 0,
      pointerType: "mouse",
      ...more,
    }),
  );
};
const key = (name: string, more: KeyboardEventInit = {}): KeyboardEvent => {
  const event = new KeyboardEvent("keydown", { key: name, cancelable: true, ...more });
  window.dispatchEvent(event);
  return event;
};

test("the page opens on the title, at the canvas's size, and asks that what it keeps be kept", async () => {
  vi.stubEnv("PROD", true);
  const persist = vi.spyOn(navigator.storage, "persist").mockRejectedValue(new Error("refused"));
  const register = vi.spyOn(navigator.serviceWorker, "register").mockRejectedValue(new Error("refused"));
  const begin = vi.spyOn(App.prototype, "begin");
  const canvas = await open();
  expect([canvas.width, canvas.height]).toEqual([W, H]);
  expect(document.activeElement).toBe(canvas);
  expect(begin).toHaveBeenCalledTimes(1);
  expect(persist).toHaveBeenCalledTimes(1);
  expect(register).toHaveBeenCalledWith("sw.js");
  expect(frame()).toBe(true);
  expect(line()).toBeUndefined();
});

test("a press is the game's first, then the record's: untaken, it drags the view", async () => {
  const canvas = await open();
  const touch = vi.spyOn(App.prototype, "touch").mockReturnValue(true);
  const press = vi.spyOn(App.prototype, "press").mockReturnValue(true);
  const [move, release, lose, look, aim] = [
    vi.spyOn(App.prototype, "move").mockReturnValue(),
    vi.spyOn(App.prototype, "release").mockReturnValue(),
    vi.spyOn(App.prototype, "lose").mockReturnValue(),
    vi.spyOn(App.prototype, "look").mockReturnValue(),
    vi.spyOn(Screen.prototype, "aim"),
  ];
  // a second finger, and any button but the first, are nothing
  pointer(canvas, "pointerdown", 100, 50, { isPrimary: false });
  pointer(canvas, "pointerdown", 100, 50, { button: 2 });
  expect(touch).not.toHaveBeenCalled();
  // on a frame of the record
  pointer(canvas, "pointerdown", 100, 50);
  expect(touch).toHaveBeenCalledWith(100, 50);
  expect(press).not.toHaveBeenCalled();
  // on the field, in its cells; a finger reaches further than a mouse
  touch.mockReturnValue(false);
  const { ox, oy, cell } = titleLayout(W, H);
  const at = { x: (100 - ox) / cell, y: (50 - oy) / cell };
  pointer(canvas, "pointerdown", 100, 50);
  expect(press).toHaveBeenLastCalledWith(7, at, 0);
  pointer(canvas, "pointerdown", 100, 50, { pointerType: "touch" });
  expect(press).toHaveBeenLastCalledWith(7, at, 0.3);
  pointer(canvas, "pointermove", 100, 50);
  expect(aim).toHaveBeenLastCalledWith({ x: 100, y: 50 });
  expect(move).toHaveBeenLastCalledWith(7, at);
  pointer(canvas, "pointerup", 100, 50);
  expect(release).toHaveBeenLastCalledWith(7);
  pointer(canvas, "pointerleave", 0, 0);
  expect(aim).toHaveBeenLastCalledWith(null);
  // on nothing: the view follows the pointer until it is let go, or lost, or the window left
  press.mockReturnValue(false);
  move.mockClear();
  for (const end of [
    () => pointer(canvas, "pointerup", 90, 50),
    () => pointer(canvas, "pointercancel", 90, 50),
    () => window.dispatchEvent(new Event("blur")),
  ]) {
    look.mockClear();
    pointer(canvas, "pointerdown", 100, 50);
    pointer(canvas, "pointermove", 90, 50);
    pointer(canvas, "pointermove", 95, 50);
    expect(look.mock.calls).toEqual([[10], [-5]]);
    end();
    pointer(canvas, "pointermove", 60, 50);
    expect(look).toHaveBeenCalledTimes(2);
  }
  expect(move).toHaveBeenCalledTimes(3);
  // a pointer lost while it holds a light puts it down
  pointer(canvas, "lostpointercapture", 0, 0);
  expect(lose).toHaveBeenLastCalledWith(7);
  // the wheel goes along the record, whichever way it turns, in pixels or in lines
  look.mockClear();
  for (const turned of [{ deltaX: 30 }, { deltaY: -20 }, { deltaY: 2, deltaMode: 1 }])
    canvas.dispatchEvent(new WheelEvent("wheel", { cancelable: true, ...turned }));
  expect(look.mock.calls).toEqual([[30], [-20], [32]]);
  // and a long press opens no menu
  const menu = new Event("contextmenu", { cancelable: true });
  canvas.dispatchEvent(menu);
  expect(menu.defaultPrevented).toBe(true);
});

test("the keys: the game's, the sound's, the full screen's, and the browser's own", async () => {
  await open();
  const used = vi.spyOn(App.prototype, "key").mockImplementation((name) => name === "1");
  const up = vi.spyOn(App.prototype, "keyUp");
  expect(key("1").defaultPrevented).toBe(true);
  expect(key("x").defaultPrevented).toBe(false);
  window.dispatchEvent(new KeyboardEvent("keyup", { key: " " }));
  expect(up).toHaveBeenLastCalledWith(" ");
  used.mockClear();
  for (const held of [{ repeat: true }, { ctrlKey: true }, { metaKey: true }, { altKey: true }]) key("1", held);
  expect(used).not.toHaveBeenCalled();

  const toggle = vi.spyOn(Sound.prototype, "toggle").mockReturnValue();
  key("m");
  key("M");
  expect(toggle).toHaveBeenCalledTimes(2);

  const fullscreen = {
    enabled: vi.spyOn(document, "fullscreenEnabled", "get").mockReturnValue(false),
    element: vi.spyOn(document, "fullscreenElement", "get").mockReturnValue(null),
    enter: vi.spyOn(Element.prototype, "requestFullscreen").mockRejectedValue(new Error("refused")),
    leave: vi.spyOn(document, "exitFullscreen").mockResolvedValue(),
  };
  key("f"); // a browser with no full screen for a page
  expect(fullscreen.enter).not.toHaveBeenCalled();
  fullscreen.enabled.mockReturnValue(true);
  key("F"); // refused: nothing comes of it
  expect(fullscreen.enter).toHaveBeenCalledTimes(1);
  fullscreen.element.mockReturnValue(document.documentElement);
  key("f");
  expect(fullscreen.leave).toHaveBeenCalledTimes(1);
  expect(used).not.toHaveBeenCalled();
});

test("a window changing size is answered once, when it has settled", async () => {
  const canvas = await open();
  const resize = vi.spyOn(App.prototype, "resize");
  for (const w of [340, 360, 400]) {
    canvas.style.width = `${w}px`;
    window.dispatchEvent(new Event("resize"));
  }
  expect(resize).not.toHaveBeenCalled();
  await vi.waitFor(
    () => {
      expect(resize.mock.calls).toEqual([[400, H]]);
    },
    { timeout: 60_000 },
  );
  window.dispatchEvent(new Event("resize")); // the same size again is no change
  await new Promise((resolve) => setTimeout(resolve, 200));
  expect(resize).toHaveBeenCalledTimes(1);
});

test("an upright screen: the picture on its side, and the pointer and the arrows turned with it", async () => {
  const resize = vi.spyOn(App.prototype, "resize");
  const canvas = await open(H, W);
  expect(resize).toHaveBeenCalledWith(W, H, true);
  const aim = vi.spyOn(Screen.prototype, "aim");
  pointer(canvas, "pointermove", 20, 300); // near the lower left as it is held: the picture's lower right
  expect(aim).toHaveBeenLastCalledWith({ x: 300, y: H - 20 });
  const used = vi.spyOn(App.prototype, "key").mockReturnValue(true);
  for (const name of ["ArrowUp", "ArrowRight", "ArrowDown", "ArrowLeft", "Tab"]) key(name);
  expect(used.mock.calls.map(([name]) => name)).toEqual(["ArrowLeft", "ArrowUp", "ArrowRight", "ArrowDown", "Tab"]);
  // and the same on a screen made anew
  const again = vi.spyOn(Screen.prototype, "resize");
  canvas.dispatchEvent(new Event("webglcontextrestored"));
  expect(again).toHaveBeenLastCalledWith(W, H, true);
});

test("a device too slow for its pixels is given fewer, and remembers it", async () => {
  history.replaceState(null, "", "?pace");
  await open();
  const quiet = vi.spyOn(Pace.prototype, "quiet");
  vi.spyOn(Pace.prototype, "frame").mockReturnValueOnce(false).mockReturnValue(true);
  frame();
  expect(quiet).not.toHaveBeenCalled();
  frame();
  expect(quiet).toHaveBeenCalledTimes(1); // sized again
  expect(localStorage.getItem("alyn.pace.v2")).not.toBeNull();
});

test("a hidden tab is silent", async () => {
  await open();
  const hidden = vi.spyOn(Sound.prototype, "hidden");
  document.dispatchEvent(new Event("visibilitychange"));
  expect(hidden).toHaveBeenLastCalledWith(document.hidden);
});

test("the graphics context lost: nothing is drawn until it is back, then all of it on a new screen", async () => {
  const canvas = await open();
  const drawn = vi.spyOn(Screen.prototype, "frame");
  const lost = new Event("webglcontextlost", { cancelable: true });
  canvas.dispatchEvent(lost);
  expect(lost.defaultPrevented).toBe(true); // or the browser would never give it back
  expect(frame()).toBe(true);
  expect(drawn).not.toHaveBeenCalled();
  const release = vi.spyOn(Screen.prototype, "release"),
    restore = vi.spyOn(App.prototype, "restore"),
    resize = vi.spyOn(Screen.prototype, "resize");
  // the extension it draws with is the context's to give again: one browser's, or the other's
  const asked = vi.spyOn(WebGL2RenderingContext.prototype, "getExtension").mockReturnValueOnce(null);
  canvas.dispatchEvent(new Event("webglcontextrestored"));
  expect(asked.mock.calls).toEqual([["EXT_color_buffer_float"], ["EXT_color_buffer_half_float"]]);
  expect(release).toHaveBeenCalledTimes(1);
  expect(resize).toHaveBeenLastCalledWith(W, H);
  expect(restore).toHaveBeenCalledTimes(1);
  frame();
  expect(drawn).toHaveBeenCalledTimes(1);
});

test("a frame that fails stops the game in sight, and is reported once", async () => {
  await open();
  const failing = vi.spyOn(Screen.prototype, "frame").mockImplementation(() => {
    throw new Error("a test");
  });
  const draw = nextFrame;
  expect(frame).toThrow("a test");
  expect(line()).toBe(BROKEN);
  expect(document.querySelector("canvas")).toBeNull();
  tell("error"); // the same, reaching the window: the line is there already
  expect(document.querySelectorAll(".plain")).toHaveLength(1);
  draw?.(0);
  expect(failing).toHaveBeenCalledTimes(1);
});

test.each(["error", "unhandledrejection"])("anything else not caught (%s) stops it too", async (type) => {
  await open();
  expect(line()).toBeUndefined();
  tell(type);
  expect(line()).toBe(BROKEN);
});

test("a paint worker that fails stops the game: the screen would wait for it for ever", async () => {
  const workers: Worker[] = [];
  const Real = Worker;
  vi.stubGlobal(
    "Worker",
    class extends Real {
      constructor(url: URL, options?: WorkerOptions) {
        super(url, options);
        workers.push(this);
      }
    },
  );
  await open();
  workers[0]?.dispatchEvent(new Event("messageerror"));
  expect(line()).toBe(BROKEN);
});

test("a browser without WebGL2, or without float textures to draw into, is told so", async () => {
  const get = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  await open();
  expect(line()).toBe("ALYN needs a browser with WebGL2.");
  document.querySelector(".plain")?.remove();
  get.mockRestore();
  vi.spyOn(WebGL2RenderingContext.prototype, "getExtension").mockReturnValue(null);
  await open();
  expect(line()).toBe("ALYN needs a browser with WebGL2.");
  expect(nextFrame).toBeNull();
});

test("a device that cannot compile the shaders is told so, and the console why", async () => {
  vi.spyOn(WebGL2RenderingContext.prototype, "linkProgram").mockReturnValue();
  await expect(open()).rejects.toThrow("did not link");
  expect(line()).toBe("ALYN cannot draw on this device.");
});

test("a page without its canvas is an error", async () => {
  await expect(run()).rejects.toThrow("index.html has no #screen canvas");
});

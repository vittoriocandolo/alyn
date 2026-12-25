// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
import { expect, test } from "vite-plus/test";
import { program, target } from "../../src/screen/gl.ts";
import type { GL } from "../../src/screen/gl.ts";

/** A WebGL whose shaders compile, or not, and whose programs link, or not, each with the log given. */
function failing(compiles: boolean, links: boolean, log: string | null): GL {
  const answers: Record<string, unknown> = {
    getShaderParameter: () => compiles,
    getProgramParameter: () => links,
    getShaderInfoLog: () => log,
    getProgramInfoLog: () => log,
  };
  return new Proxy({} as GL, {
    get: (_, name) =>
      typeof name !== "string" ? undefined : /^[A-Z_0-9]+$/.test(name) ? 0 : (answers[name] ?? (() => ({}))),
  });
}

test("a shader that does not compile says why, or that it did not compile when its log is empty", () => {
  expect(() => program(failing(false, true, "ERROR: 0:1: 'x' : undeclared"), "")).toThrow(
    "ERROR: 0:1: 'x' : undeclared",
  );
  expect(() => program(failing(false, true, ""), "")).toThrow("a shader did not compile");
  expect(() => program(failing(false, true, null), "")).toThrow("a shader did not compile");
});

test("a shader that cannot be made at all is an error", () => {
  const gl = new Proxy(failing(true, true, ""), {
    get: (of, name) => (name === "createShader" ? () => null : (Reflect.get(of, name) as unknown)),
  });
  expect(() => program(gl, "")).toThrow("WebGL could not make a shader");
});

test("a target that cannot be drawn into is an error, unless the context is lost and nothing is", () => {
  const gl = (lost: boolean): GL =>
    new Proxy(failing(true, true, ""), {
      get: (of, name) =>
        name === "isContextLost"
          ? () => lost
          : name === "checkFramebufferStatus"
            ? () => 1
            : (Reflect.get(of, name) as unknown),
    });
  expect(() => target(gl(false), 8, 8)).toThrow("WebGL cannot draw into a float texture here");
  expect(target(gl(true), 8, 4)).toMatchObject({ w: 8, h: 4 });
});

test("a program that does not link says why, or that it did not link when its log is empty", () => {
  expect(() => program(failing(true, false, "link failed"), "")).toThrow("link failed");
  expect(() => program(failing(true, false, ""), "")).toThrow("a program did not link");
});

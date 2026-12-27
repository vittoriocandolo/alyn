// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// The little of WebGL2 the screen needs: programs, textures, targets, one triangle.

export type GL = WebGL2RenderingContext;

const VERTEX = `#version 300 es
void main() {
  // one triangle that covers the screen
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

export type Program = { program: WebGLProgram; at: (name: string) => WebGLUniformLocation | null };

export function program(gl: GL, fragment: string): Program {
  const compile = (type: number, source: string): WebGLShader => {
    const shader = gl.createShader(type);
    if (shader === null) throw new Error("WebGL could not make a shader");
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (gl.getShaderParameter(shader, gl.COMPILE_STATUS) !== true)
      throw new Error(gl.getShaderInfoLog(shader) || "a shader did not compile"); // an empty log says nothing
    return shader;
  };
  const made = gl.createProgram();
  gl.attachShader(made, compile(gl.VERTEX_SHADER, VERTEX));
  gl.attachShader(made, compile(gl.FRAGMENT_SHADER, fragment));
  gl.linkProgram(made);
  if (gl.getProgramParameter(made, gl.LINK_STATUS) !== true)
    throw new Error(gl.getProgramInfoLog(made) || "a program did not link"); // as above
  const found = new Map<string, WebGLUniformLocation | null>();
  return {
    program: made,
    at: (name) => {
      let where = found.get(name);
      if (where === undefined) {
        where = gl.getUniformLocation(made, name);
        found.set(name, where);
      }
      return where;
    },
  };
}

export type Texture = { texture: WebGLTexture; w: number; h: number };

/** A texture filled from the CPU. */
export function texture(
  gl: GL,
  w: number,
  h: number,
  kind: "rgb16f" | "rgba16f" | "rgba8",
  data: Float32Array | Uint8Array,
  smooth: boolean,
): Texture {
  const made = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, made);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  if (kind === "rgba8") gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
  else if (kind === "rgb16f") gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB16F, w, h, 0, gl.RGB, gl.FLOAT, data);
  else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.FLOAT, data);
  filter(gl, smooth);
  return { texture: made, w, h };
}

/** A texture the GPU draws into. */
export type Target = Texture & { frame: WebGLFramebuffer };

export function target(gl: GL, w: number, h: number): Target {
  const made = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, made);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
  filter(gl, true);
  const frame = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, made, 0);
  // a lost context answers that nothing is complete: what is made then is thrown away when it comes back (docs/tech.md
  // §6.4)
  if (!gl.isContextLost() && gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
    throw new Error("WebGL cannot draw into a float texture here");
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return { texture: made, w, h, frame };
}

function filter(gl: GL, smooth: boolean): void {
  const how = smooth ? gl.LINEAR : gl.NEAREST;
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, how);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, how);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
}

export function drop(gl: GL, ...things: (Texture | Target | null)[]): void {
  for (const thing of things) {
    if (thing === null) continue;
    gl.deleteTexture(thing.texture);
    if ("frame" in thing) gl.deleteFramebuffer(thing.frame);
  }
}

/** Runs a program over a target (or the screen), with these textures bound to these names. */
export function pass(
  gl: GL,
  to: Target | { w: number; h: number },
  using: Program,
  textures: Record<string, Texture>,
  uniforms: (at: Program["at"]) => void,
): void {
  gl.bindFramebuffer(gl.FRAMEBUFFER, "frame" in to ? to.frame : null);
  gl.viewport(0, 0, to.w, to.h);
  gl.useProgram(using.program);
  let unit = 0;
  for (const [name, tex] of Object.entries(textures)) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex.texture);
    gl.uniform1i(using.at(name), unit++);
  }
  uniforms(using.at);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}

/** Replaces a box of a texture made by `texture`, from the CPU. */
export function update(
  gl: GL,
  tex: Texture,
  x: number,
  y: number,
  w: number,
  h: number,
  data: Float32Array | Uint8Array,
): void {
  gl.bindTexture(gl.TEXTURE_2D, tex.texture);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  const format = data instanceof Uint8Array ? gl.RGBA : data.length === w * h * 3 ? gl.RGB : gl.RGBA;
  gl.texSubImage2D(
    gl.TEXTURE_2D,
    0,
    x,
    y,
    w,
    h,
    format,
    data instanceof Uint8Array ? gl.UNSIGNED_BYTE : gl.FLOAT,
    data,
  );
}

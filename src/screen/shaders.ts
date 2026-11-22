// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// The lens, on the GPU (docs/tech.md §6.4).
import { FRESH, SEALED, THIN } from "./paint.ts";
// Each of these is the same arithmetic as tools/reference/lens.ts, which is what the golden frames check.

/** A number as GLSL reads a float: with a decimal point, even when it is whole. */
const float = (x: number): string => (Number.isInteger(x) ? `${x}.0` : `${x}`);

const HEAD = `#version 300 es
precision highp float;
precision highp int;
out vec4 o;

// The reference's integer hash (src/screen/noise.ts), bit for bit.
float hash(int x, int y, int s) {
  uint h = (uint(x) * 374761393u) ^ (uint(y) * 668265263u) ^ (uint(s) * 1274126177u);
  h = (h ^ (h >> 13)) * 1103515245u;
  return float(h ^ (h >> 16)) / 4294967296.0;
}
// A smooth step that also runs backwards, as the reference's does.
float ss(float a, float b, float v) {
  float t = clamp((v - a) / (b - a), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}
`;

/**
 * The paint as the shaders read it. While a stroke is being laid, what is still ahead of the brush is the old paint.
 * While one field gives way to the next, each display line shows the old field until its moment comes.
 */
const PAINT = `
uniform sampler2D uTop;      // the paint: beneath, cover, thin, laid on
uniform sampler2D uRelief;   // the paint: height, gloss, along, floor
uniform sampler2D uOldTop;   // the paint as it was, in the box a stroke being laid will change
uniform sampler2D uOldRelief;
uniform vec4 uOldBox;        // that box, in reference pixels: left, top, right, bottom
uniform vec4 uBrush;         // the brush's progress (above 1: none), its stroke's turn, 1 if it runs across, its length
uniform vec4 uSeal;          // seconds since closing began (below 0: not closing), row gap, row time, row length
uniform sampler2D uPrevTop;  // the field giving way
uniform sampler2D uPrevRelief;
uniform vec4 uSwap;          // the new field's progress (above 1: none), the old one's turn, its left edge, first line
uniform float uOx;           // the field's left edge, in reference pixels
uniform float uLine;         // one display line
uniform float uTurn;         // how many segments have come
uniform float uShift;        // how far right of the screen's left edge this scene stands along the record, in pixels
uniform vec4 uReveal;        // the title being laid: 1 if it is; row 0's top, a row's height, the width (reference px)
uniform float uRows[16];     // how far each row's brush has come, 0..1, from the first row on the screen down
uniform float uRowFirst;     // the index of that first row
uniform vec4 uKnife;         // the cut being made: where it starts and where it ends (reference px)
uniform vec2 uKnifeAt;       // its width; how far the knife has come along it (above 1: no knife)

// While the title is laid, the screen is lit only where a row's brush has passed: the light comes on behind the paint.
// The front is ragged, bristle by bristle, as a stroke's is.
float revealed(vec2 p) {
  if (uReveal.x < 0.5) return 1.0;
  float r = floor((p.y - uReveal.y) / uReveal.z);
  int k = int(r - uRowFirst);
  if (k < 0 || k > 15) return 0.0;
  float front = uRows[k];
  if (front <= 0.0) return 0.0;
  bool back = mod(r, 2.0) > 0.5; // odd rows are laid from the right, as the strokes are
  float s = (back ? uReveal.w - p.x : p.x) / uReveal.w;
  float rag = 16.0 * hash(int(floor(p.y / 2.3)), 4, 0) / uReveal.w;
  return step(s, front * (1.0 + rag) - rag);
}

// Where the knife is: how far along its cut a texel is, and how far across, in reference px.
vec2 onKnife(vec2 p) {
  vec2 d = uKnife.zw - uKnife.xy;
  vec2 u = d / max(1.0, length(d));
  vec2 r = p - uKnife.xy;
  return vec2(dot(r, u), r.y * u.x - r.x * u.y);
}

// while a field gives way, each line switches to the new one at its own moment
int lineAt(float x) { return int(floor((x - uOx) / uLine)); }
float switchAt(int ci) { return 0.85 * hash(ci, 95, 0); }
bool was(vec2 uv) {
  return uSwap.x <= 1.0 && uSwap.x < switchAt(lineAt(uv.x * float(textureSize(uTop, 0).x)));
}

// this texel belongs to a stroke being laid, and the brush has not reached it yet
bool ahead(vec2 uv) {
  vec2 p = uv * vec2(textureSize(uTop, 0));
  if (p.x < uOldBox.x || p.y < uOldBox.y || p.x >= uOldBox.z || p.y >= uOldBox.w) return false;
  ivec2 at = ivec2(p);
  float laidOn = texelFetch(uTop, at, 0).a * 255.0;
  float front, length, across;
  if (uSeal.x >= 0.0 && laidOn > ${float(SEALED - 0.5)}) {
    // the strokes that close a field: one a row, each starting a little after the one above
    front = clamp((uSeal.x - (laidOn - ${float(SEALED)}) * uSeal.y) / uSeal.z, 0.0, 1.0);
    length = uSeal.w;
    across = 1.0;
  } else if (uBrush.x <= 1.0 && abs(laidOn - uBrush.y) < 0.5) {
    front = uBrush.x;
    length = uBrush.w;
    across = uBrush.z;
  } else if (uKnifeAt.y <= 1.0) {
    // a cut of the title's knife: what is still ahead of its tip is the paint as it was (with its ragged ends)
    float len = distance(uKnife.xy, uKnife.zw); // (\`length\` is a variable here)
    return onKnife(p).x > uKnifeAt.y * (len + 14.0) - 7.0;
  } else return false;
  // the front is ragged: each bristle gives out at its own place, as the reference's brush does
  float rag = 16.0 * hash(int(floor((across > 0.5 ? p.y : p.x) / 2.3)), 4, 0) / length;
  return texelFetch(uRelief, at, 0).b > front * (1.0 + rag) - rag;
}
vec2 inOld(vec2 uv) {
  vec2 p = uv * vec2(textureSize(uTop, 0));
  return (p - uOldBox.xy) / (uOldBox.zw - uOldBox.xy);
}
vec4 topAt(vec2 uv) {
  if (was(uv)) return texture(uPrevTop, uv);
  return ahead(uv) ? texture(uOldTop, inOld(uv)) : texture(uTop, uv);
}
vec4 reliefAt(vec2 uv) {
  if (was(uv)) return texture(uPrevRelief, uv);
  return ahead(uv) ? texture(uOldRelief, inOld(uv)) : texture(uRelief, uv);
}
float turnAt(vec2 uv) { return was(uv) ? uSwap.y : uTurn; }
`;

/** A: the light of each display line, seen through the lines, times what the paint lets through. */
export const VISIBLE = `${HEAD}${PAINT}
uniform sampler2D uLight;   // light per display line, at the reference scale
uniform sampler2D uPrevLight; // the same, for the field giving way
uniform vec2 uSize;         // the screen, in pixels
uniform float uK;           // reference pixels to a screen pixel
uniform float uLineCell;    // one line-cell
uniform float uSigma;       // how wide a line is lit, in lines
uniform float uSplit;       // how far a line's red and blue stand apart, in lines
uniform int uCmin;          // the index of the first line in uLight
uniform float uTime;
uniform float uLive;        // 1: the display flickers
uniform vec4 uField;        // the field, in reference pixels: left, top, right, bottom
uniform vec4 uTears[4];     // torn rows: top, height, shift, gain (0: none)
uniform vec4 uFocus;        // where the player looks, in reference pixels; its reach; its strength
uniform float uCell;        // one game cell, in reference pixels
uniform vec4 uPulse[5];    // the lights: where each is, how long its pulse, and whether it is there
uniform vec2 uToLamp;       // the way to the lamp, across the screen
uniform float uShadow;      // how dark the paint's shadow is

// what the paint lets through; fresh paint is thin, and closes as turns pass
float through(vec2 uv) {
  vec4 top = topAt(uv);
  float fresh = ${float(FRESH.most)} * exp(-max(0.0, turnAt(uv) - top.a * 255.0) / ${float(FRESH.turns)});
  return max(reliefAt(uv).a, top.r * (1.0 - top.g * (1.0 - ${float(THIN)} * fresh * top.b)));
}

void main() {
  // beyond its own screen, along the record, a scene is black
  float own = gl_FragCoord.x - uShift;
  if (own < 0.0 || own >= uSize.x) { o = vec4(0.0, 0.0, 0.0, 1.0); return; }
  vec2 px = vec2(own, uSize.y - gl_FragCoord.y) * uK; // from the top-left
  float xi = floor(px.x), yi = floor(px.y);
  // the title, seen sliding away along the record, has no straight edge: each row of line-cells ends at its own place
  if (uShift < 0.0) {
    float rag = (0.15 + 0.85 * hash(int(floor(yi / uLineCell)), 97, 3)) * uCell * 0.9;
    if (uSize.x * uK - px.x < rag) { o = vec4(0.0, 0.0, 0.0, 1.0); return; }
  }

  // a torn row shows the light of a pixel a little to one side
  float sx = xi, m = 1.0;
  for (int k = 0; k < 4; k++) {
    vec4 t = uTears[k];
    if (t.w > 0.0 && yi >= t.x && yi < t.x + t.y && xi >= uField.x && xi < uField.z) {
      sx = clamp(xi - t.z, uField.x, uField.z - 1.0);
      m = t.w;
    }
  }

  // which field this pixel shows: while one gives way to the next, the old one, line by line
  vec2 size = vec2(textureSize(uTop, 0));
  bool prior = was(px / size);

  // which line, and where across it and down it
  float u = (sx + 0.5 - (prior ? uSwap.z : uOx)) / uLine;
  int ci = int(floor(u));
  float fx = u - floor(u);
  // a line is red on one side and blue on the other, as a display's lines are
  vec3 d = (fx - vec3(0.5 - uSplit, 0.5, 0.5 + uSplit)) / uSigma;
  vec3 line = exp(-d * d);
  float fy = fract(yi / uLineCell + float(ci & 1) * 0.5);
  m *= (0.74 + 0.26 * ss(0.0, 0.14, fy) * ss(1.0, 0.86, fy)) * (0.75 + 0.5 * hash(ci, 7, 5));

  vec3 light = prior
    ? texelFetch(uPrevLight, clamp(ivec2(ci - int(uSwap.w), int(yi)), ivec2(0), textureSize(uPrevLight, 0) - 1), 0).rgb
    : texelFetch(uLight, clamp(ivec2(ci - uCmin, int(yi)), ivec2(0), textureSize(uLight, 0) - 1), 0).rgb;
  // a line of the new field comes on with a flash, as a trace's lines do
  if (!prior && uSwap.x <= 1.0) m *= 1.0 + 1.6 * exp(-max(0.0, uSwap.x - switchAt(lineAt(px.x))) / 0.05);
  float white = step(0.7, min(light.r, min(light.g, light.b)));

  // the display is never perfectly still:
  // each line's strength wanders a little;
  float period = 2.0 + 3.0 * hash(ci, 91, 0);
  m *= 1.0 + uLive * 0.06 * sin(6.2831853 * (uTime / period + hash(ci, 92, 0)));
  // slow bands of brightness drift down through everything but the lights;
  float band = hash(int(floor(float(ci) / 9.0)), 93, 0);
  m *= 1.0 + uLive * 0.14 * (1.0 - white) * sin(6.2831853 * (yi / (4.0 * uCell) - uTime / 11.0 + 3.0 * band));
  // a faint horizontal bar rolls down it;
  float bar = fract(uTime / 9.0) * (uSize.y * uK + 4.0 * uCell) - 2.0 * uCell;
  float off = (yi - bar) / (0.6 * uCell);
  m *= 1.0 + uLive * 0.08 * exp(-off * off);
  // and each light pulses with its note's swell: only what is white in its cell rises and falls
  for (int k = 0; k < 5; k++) {
    vec4 b = uPulse[k];
    if (b.w > 0.0 && abs(xi - b.x) < uCell * 0.5 && abs(yi - b.y) < uCell * 0.5)
      m *= 1.0 + uLive * 0.07 * white * sin(6.2831853 * (uTime / b.z + 0.2 * float(k)));
  }

  // the lines are a little brighter where the player is looking
  vec2 away = (vec2(xi, yi) - uFocus.xy) / uFocus.z;
  m *= 1.0 + 0.15 * uFocus.w * exp(-dot(away, away));

  // the paint lies on the screen: what is towards the lamp shades the light beside it
  vec2 uv = px / size;
  float t = through(uv);
  float over = max(
    1.0 - through(uv + uToLamp * 2.8284271 / size),
    0.7 * (1.0 - through(uv + uToLamp * 5.6568542 / size))
  );
  float shade = 1.0 - uShadow * clamp(over - (1.0 - t), 0.0, 1.0);

  // the knife's cut is brighter just behind its tip
  if (uKnifeAt.y <= 1.0) {
    vec2 k = onKnife(px);
    float len = length(uKnife.zw - uKnife.xy), tip = uKnifeAt.y * len;
    if (abs(k.y) < uKnifeAt.x * 0.6 && k.x < tip && k.x > -6.0) m *= 1.0 + 2.2 * exp(-(tip - k.x) / (0.35 * len));
  }

  o = vec4(light * line * m * t * shade * revealed(px), t);
}`;

/** Halves a picture. */
export const HALVE = `${HEAD}
uniform sampler2D uSrc;
uniform vec2 uSize;
void main() {
  o = texture(uSrc, gl_FragCoord.xy / uSize);
}`;

/**
 * One direction of a blur: a Gaussian cut at 3σ + 1 texels and renormalized, read at most 24 texels each side, so for σ
 * above about 7.7 texels it is cut at 24. The streak's widest, 7.9, is cut at 3.0σ; the blooms and spreads stay under 5
 * texels even at the largest drawing buffer.
 */
export const BLUR = `${HEAD}
uniform sampler2D uSrc;
uniform vec2 uSize;
uniform vec2 uStep;   // one texel in the blur's direction
uniform float uSigma; // in texels
void main() {
  vec2 uv = gl_FragCoord.xy / uSize;
  vec4 sum = vec4(0.0);
  float total = 0.0;
  for (int i = -24; i <= 24; i++) {
    float f = float(i);
    if (abs(f) > 3.0 * uSigma + 1.0) continue;
    float w = exp(-f * f / (2.0 * uSigma * uSigma));
    sum += w * texture(uSrc, uv + f * uStep);
    total += w;
  }
  o = sum / total;
}`;

/** What is nearly white, kept; everything else, dropped: the start of the lens's streak. */
export const CUT = `${HEAD}
uniform sampler2D uSrc;
uniform vec2 uSize;
uniform float uCut;
void main() {
  vec3 v = texture(uSrc, gl_FragCoord.xy / uSize).rgb;
  o = vec4(v * ss(uCut * 0.8, uCut * 1.8, min(v.r, min(v.g * 1.2, v.b))), 1.0);
}`;

/**
 * C: the paint's own light. The lamp glints on its ridges, and their flanks take the colour of the light beside them.
 */
export const LIT = `${HEAD}${PAINT}
uniform sampler2D uSeen;
uniform sampler2D uNear;
uniform sampler2D uFar;
uniform vec2 uSize;
uniform float uK;
uniform vec3 uHalf; // halfway between the lamp and straight out of the screen
void main() {
  vec2 g = gl_FragCoord.xy / uSize;
  vec4 seen = texture(uSeen, g);
  vec3 c = seen.rgb;
  float cover = 1.0 - seen.a;
  if (cover > 0.01) {
    vec2 size = vec2(textureSize(uRelief, 0));
    vec2 uv = vec2(gl_FragCoord.x - uShift, uSize.y - gl_FragCoord.y) * uK / size;
    vec2 e = 1.0 / size;
    float nx = -(reliefAt(uv + vec2(e.x, 0.0)).r - reliefAt(uv - vec2(e.x, 0.0)).r) * 0.5;
    float ny = -(reliefAt(uv + vec2(0.0, e.y)).r - reliefAt(uv - vec2(0.0, e.y)).r) * 0.5;
    float nl = sqrt(nx * nx + ny * ny + 1.0);
    nx /= nl;
    ny /= nl;
    float tilt = sqrt(nx * nx + ny * ny);
    float gloss = reliefAt(uv).g;
    float ndh = max(0.0, nx * uHalf.x + ny * uHalf.y + uHalf.z / nl);
    // a stroke just laid is still wet: it shines a little more, with a tighter glint, and dulls in a few turns
    float wet = exp(-max(0.0, turnAt(uv) - topAt(uv).a * 255.0) / 2.0);
    float lamp = gloss * gloss
      * ((0.08 * pow(ndh, 24.0) + 0.7 * pow(ndh, 70.0)) * (1.0 + 0.3 * wet) + 0.25 * wet * pow(ndh, 180.0))
      * 1.15;
    float k = gloss * (0.01 + 1.7 * tilt * tilt) * cover;
    c += cover * lamp * vec3(0.6, 0.62, 0.82) + k * (1.8 * texture(uNear, g).rgb + 0.5 * texture(uFar, g).rgb);
  }
  // nothing of a title not yet laid shows, not even the lamp on its paint
  o = vec4(c * revealed(vec2(gl_FragCoord.x - uShift, uSize.y - gl_FragCoord.y) * uK), 1.0);
}`;

/** D: red and blue part company, more the further from where the player looks. */
export const FRINGE = `${HEAD}
uniform sampler2D uSrc;
uniform vec2 uSize;
uniform float uFocusX; // in screen pixels, along the axis, from the left (or the top)
uniform vec2 uFringe;  // pixels apart at the focus, and how many more half a screen away
uniform int uAxis;     // 0: they part sideways; 1: up and down (the picture on its side, so level on the device)
void main() {
  if (uAxis == 0) {
    float x = floor(gl_FragCoord.x);
    float a = floor(uFringe.x + uFringe.y * abs(x - uFocusX) / (uSize.x * 0.5) + 0.5) * (x < uFocusX ? -1.0 : 1.0);
    float y = gl_FragCoord.y / uSize.y;
    o = vec4(
      texture(uSrc, vec2((clamp(x - a, 0.0, uSize.x - 1.0) + 0.5) / uSize.x, y)).r,
      texture(uSrc, vec2((x + 0.5) / uSize.x, y)).g,
      texture(uSrc, vec2((clamp(x + a, 0.0, uSize.x - 1.0) + 0.5) / uSize.x, y)).b,
      1.0);
    return;
  }
  // the same, counted from the top, which is the device's left
  float y = uSize.y - 1.0 - floor(gl_FragCoord.y);
  float a = floor(uFringe.x + uFringe.y * abs(y - uFocusX) / (uSize.y * 0.5) + 0.5) * (y < uFocusX ? -1.0 : 1.0);
  float x = gl_FragCoord.x / uSize.x;
  o = vec4(
    texture(uSrc, vec2(x, (uSize.y - 1.0 - clamp(y - a, 0.0, uSize.y - 1.0) + 0.5) / uSize.y)).r,
    texture(uSrc, vec2(x, (uSize.y - 1.0 - y + 0.5) / uSize.y)).g,
    texture(uSrc, vec2(x, (uSize.y - 1.0 - clamp(y + a, 0.0, uSize.y - 1.0) + 0.5) / uSize.y)).b,
    1.0);
}`;

/** F: the blooms added, falloff, grain, roll-off. */
export const DEVELOP = `${HEAD}
uniform sampler2D uSrc;
uniform sampler2D uBloom1;
uniform sampler2D uBloom2;
uniform sampler2D uBloom3;
uniform sampler2D uStreak;
uniform float uStreakWeight;
uniform float uToe;
uniform vec2 uSize;
uniform float uK;
uniform vec3 uWeights;
uniform float uRoll;
uniform int uSeed;
uniform float uTitle; // 1: the title's darker edges; between, on the way from the title to a field
uniform float uFade;  // 1; with reduced motion, rising from 0 after a change that would otherwise move
uniform vec4 uFocus;  // in screen pixels; its reach; its strength
uniform int uTurn;    // 1: the picture (uSize) is shown on its side on an upright device, its left at the top
void main() {
  // where this pixel of the device is in the picture
  vec2 fc = uTurn == 1 ? vec2(uSize.x - gl_FragCoord.y, gl_FragCoord.x) : gl_FragCoord.xy;
  vec2 g = fc / uSize;
  float x = floor(fc.x), y = floor(uSize.y - fc.y);
  vec3 src = texture(uSrc, g).rgb;
  vec3 b1 = texture(uBloom1, g).rgb, b2 = texture(uBloom2, g).rgb, b3 = texture(uBloom3, g).rgb;

  // the picture is sharp where the player is looking and a little soft away from it, and the widest bloom is held back
  // there
  vec2 away = (vec2(x, y) - uFocus.xy) / uFocus.z;
  float near = exp(-dot(away, away) / 5.0);
  src = mix(src, b1, uFocus.w * 0.5 * (1.0 - near));
  b3 *= vec3(1.0, 0.8, 1.0) * (1.0 - 0.3 * uFocus.w * exp(-dot(away, away)));

  vec3 v = 0.9 * src + uWeights.x * b1 + uWeights.y * b2 + uWeights.z * b3 + uStreakWeight * texture(uStreak, g).rgb;

  float vx = (x - uSize.x * 0.5) / (uSize.x * 0.5), vy = (y - uSize.y * 0.5) / (uSize.y * 0.5);
  v *= mix(
    1.0 - 0.5 * pow(clamp(vx * vx * 0.55 + vy * vy * 0.85, 0.0, 1.0), 1.4),
    1.0 - 0.85 * pow(clamp(vx * vx * 0.35 + vy * vy, 0.0, 1.0), 1.2),
    uTitle);

  // grain, stronger in the lights than in the dark; its size is the reference's
  int gx = int(floor(x * uK)), gy = int(floor(y * uK));
  float shared = (hash(gx, gy, uSeed + 9) - 0.5) * 0.014;
  v += (vec3(hash(gx, gy, uSeed), hash(gx, gy, uSeed + 1), hash(gx, gy, uSeed + 2)) - 0.5) * 0.01 * (0.6 + 2.0 * v)
     + shared * (0.6 + 2.0 * v);

  v = 1.0 - exp(-uRoll * max(v, 0.0));
  v = v * v / (v + uToe) * (1.0 + uToe); // a toe: the dark stays dark
  v *= uFade;
  o = vec4(mix(v * 12.92, 1.055 * pow(v, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, v)), 1.0);
}`;

/**
 * A frame of the column or of the row: a finished night's picture, or the dark of a night not reached, inside its
 * violet line. Drawn into the picture before the lens, so that it blooms and is developed with everything else, as the
 * reference draws it (tools/reference/render.ts, `small`).
 */
export const FRAME = `${HEAD}
uniform sampler2D uPicture;
uniform vec2 uSize;
uniform vec4 uRect;  // the picture, in pixels from the top-left: left, top, right, bottom
uniform float uLine; // the edge's width, and the dark between it and the picture
uniform vec3 uEdge;  // the edge's colour
uniform vec2 uShow;  // how much of the picture shows (0: a dark frame); how much of the whole frame
void main() {
  vec2 p = vec2(gl_FragCoord.x, uSize.y - gl_FragCoord.y);
  vec2 q = (p - uRect.xy) / (uRect.zw - uRect.xy);
  if (q.x >= 0.0 && q.y >= 0.0 && q.x < 1.0 && q.y < 1.0) {
    // the picture was drawn bottom-up, as everything the GPU draws is
    o = vec4(texture(uPicture, vec2(q.x, 1.0 - q.y)).rgb * step(0.001, uShow.x), uShow.y);
    return;
  }
  float out_ = max(max(uRect.x - p.x, p.x - uRect.z), max(uRect.y - p.y, p.y - uRect.w));
  if (out_ <= uLine || out_ > 2.0 * uLine) discard;
  o = vec4(uEdge, uShow.y);
}`;

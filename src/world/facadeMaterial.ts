import * as THREE from 'three';
import { Assets } from '../render/Assets';
import { NOISE_GLSL } from '../render/shaderPatches';
import { buildSignAtlas } from './signAtlas';

/** Depth of house shells below the pavement (kept in step with tubeHouses.ts) */
const SKIRT = 1.5;

/** Shared night/lighting state for every facade */
export const facadeUniforms = { uNight: { value: 0 } };

/**
 * Physically based building facade evaluated per pixel instead of from a tiled bitmap:
 * recessed windows with real parallax, reflective glass, ray-traced room interiors with curtains and
 * lights, coastal resort balcony recesses, French-colonial heritage trim/pilasters, shopfronts, signage,
 * plaster weathering and rain streaks.
 *
 * Vertex attributes: uv = metres along wall / metres above the foot of this wall part,
 * aB = (style, seed, wall length, height). Instanced house shells (tubeHouses.ts) derive the same values from
 * their matrix and iB = (seed, parapet height, front style).
 *
 * Styles: 4 industrial, 5 civic, 6 religious,
 *   10 shop front, 14 house front, 11 party wall, 12 rear wall, 13 roof deck, 15 plain masonry,
 *   20 curtain wall, 21 balcony floors, 22 finned glass, 23 punched windows, 24 loggia grid, 25 blank gable with a
 *   window strip, 26 podium / lobby floor.
 *
 * Glass handling (dark mirror plus emitted room, uneven occupancy between buildings, lamps that fall off inside the
 * pane) follows jeantimex/tokyo src/world/materials.js (MIT).
 *
 * `far` compiles without room interiors and normal maps, for blocks where those are below a pixel anyway.
 */
export function createFacadeMaterial(far = false): THREE.MeshStandardMaterial {
  const S = Assets.surfaces;
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0 });
  if (far) mat.defines = { ...mat.defines, DN_FAR: 1 };
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, facadeUniforms, { tPl: { value: S.plaster.diff }, tPlN: { value: S.plaster.nor }, tCor: { value: S.corrugated.diff }, tSign: { value: buildSignAtlas() } });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\n#ifdef USE_INSTANCING\nattribute vec4 iB; attribute vec2 aFace;\n#else\nattribute vec4 aB;\n#endif\nflat varying vec4 vB; varying vec2 vF; varying vec3 vFW; varying vec3 vFN;')
      .replace('#include <begin_vertex>', /* glsl */ `#include <begin_vertex>
#ifdef USE_INSTANCING
  vec3 iS = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
  transformed.y -= aFace.y * iB.y / iS.y;
  float iK = aFace.x, iL = iK > 0.5 && iK < 2.5 && iK != 1.0 ? iS.z : iS.x;
  vB = vec4(iK < 0.5 ? iB.z : iK < 1.5 ? 12.0 : iK < 2.5 ? 11.0 : iK < 3.5 ? 13.0 : 15.0, iB.x, iL, iS.y - ${SKIRT.toFixed(2)});
  vF = iK > 2.5 && iK < 3.5 ? uv * iS.xz : vec2(uv.x * iL, transformed.y * iS.y - ${SKIRT.toFixed(2)});
  vFW = (instanceMatrix * vec4(transformed, 1.0)).xyz; vFN = normalize(mat3(instanceMatrix) * (normal / (iS * iS)));
#else
  vB = aB; vF = uv; vFW = position; vFN = normal;
#endif`);
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
flat varying vec4 vB; varying vec2 vF; varying vec3 vFW; varying vec3 vFN;
uniform sampler2D tPl, tPlN, tCor, tSign; uniform float uNight;
${NOISE_GLSL}
float gRo, gMe, gAO; vec3 gN, gEm;
float bx(vec2 p, vec2 a, vec2 b, vec2 aa) { vec2 s = smoothstep(a - aa, a + aa, p) * (1.0 - smoothstep(b - aa, b + aa, p)); return s.x * s.y; }
vec3 pal(float h) { return h < 0.2 ? vec3(0.55, 0.045, 0.035) : h < 0.38 ? vec3(0.03, 0.17, 0.42) : h < 0.52 ? vec3(0.74, 0.42, 0.05) : h < 0.68 ? vec3(0.03, 0.30, 0.17) : h < 0.84 ? vec3(0.62, 0.61, 0.58) : vec3(0.10, 0.10, 0.12); }
`
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `
{
  float style = floor(vB.x + 0.5), seed = vB.y, W = vB.z, H = vB.w;
  vec3 N = normalize(vFN), T = abs(N.y) > 0.5 ? vec3(1.0, 0.0, 0.0) : normalize(vec3(N.z, 0.0, -N.x));
  float mir = dot(dFdx(vFW), T) * dFdx(vF.x) + dot(dFdy(vFW), T) * dFdy(vF.x) < 0.0 ? -1.0 : 1.0; T *= mir; // signage must read left to right
  vec3 V = normalize(vFW - cameraPosition);
  vec3 vt = vec3(dot(V, T), V.y, max(-dot(V, N), 0.06)); // tangent-space ray, z into the wall
  float dist = length(vFW - cameraPosition);
  vec2 aa = max(fwidth(vF), vec2(1e-4)) * 0.75; float px = max(aa.x, aa.y);
  float lod = smoothstep(0.35, 1.3, px); // facade detail collapses to its average far away

  bool front = style == 10.0 || style == 14.0, party = style == 11.0, rear = style == 12.0, deck = style == 13.0, plain = style == 15.0;
  bool tower = style > 19.5, tube = style > 9.5 && !tower;
  bool colonial = style == 5.0 || style == 6.0;
  float rb = fract(seed * 91.7), rt = fract(seed * 37.3 + 0.17), rq = fract(seed * 53.1);
  float kind = front ? floor(fract(seed * 61.7) * 6.0) : -1.0; // 0 modern, 1 arched, 2 tiled, 3 shuttered, 4 breeze block, 5 wide glazing

  if (deck) { // roof terrace: cement screed or clay tiles with puddle stains
    float g = dot(texture2D(tPl, vFW.xz / 4.5).rgb, vec3(1.29)), st = dot(texture2D(tPl, vFW.zx / 23.0 + seed * 5.0).rgb, vec3(1.29));
    diffuseColor.rgb = mix(vec3(0.46, 0.45, 0.42), rq > 0.8 ? vec3(0.46, 0.24, 0.16) : vec3(0.63, 0.615, 0.57), 0.3 + 0.6 * rt) * mix(1.0, g, 0.6) * mix(0.72, 1.08, smoothstep(0.75, 1.15, st));
    gRo = 0.9; gMe = 0.0; gAO = 1.0; gN = gEm = vec3(0.0);
  } else {
  // ---- wall base: photographed plaster, tinted, with rain streaks and grime
  vec3 paint = vColor.rgb;
  vec3 pl = texture2D(tPl, vF / 2.7 + seed * 7.0).rgb; vec3 pl2 = texture2D(tPl, vF.yx / 9.0 + seed * 3.0).rgb;
  float pv = dot(pl, vec3(0.33)) / 0.255, pv2 = dot(pl2, vec3(0.33)) / 0.255;
  float clean = tower ? 0.35 : 1.0;
  if ((party || rear) && rq > 0.58) paint = mix(vec3(0.46, 0.445, 0.41), vec3(0.62, 0.60, 0.555), rt); // bare cement render on neighbours' sides
  vec3 wall = paint * mix(1.0, pv, 0.5 * clean) * mix(1.0, pv2, 0.42 * clean);
#ifdef DN_FAR
  gN = vec3(0.0);
#else
  vec2 nuv = vF / 2.7 + seed * 7.0, ndx = dFdx(nuv), ndy = dFdy(nuv);
  gN = dist < 70.0 ? vec3(textureGrad(tPlN, nuv, ndx, ndy).xy * 2.0 - 1.0, 0.0) * (1.0 - smoothstep(12.0, 70.0, dist)) * 0.7 * clean : vec3(0.0);
#endif
  if ((party || rear) && rq > 0.9) { // unrendered brick
    vec2 br = vec2(vF.x / 0.22, vF.y / 0.08); br.x += 0.5 * mod(floor(br.y), 2.0); vec2 bf = fract(br);
    float mort = 1.0 - bx(bf, vec2(0.05, 0.12), vec2(0.95, 0.88), vec2(fwidth(br.x), fwidth(vF.y) / 0.08));
    wall = mix(mix(vec3(0.42, 0.17, 0.10), vec3(0.54, 0.25, 0.15), dnHash(floor(br))), vec3(0.42, 0.40, 0.36), mix(mort, 0.25, smoothstep(0.05, 0.15, px))) * mix(1.0, pv2, 0.4);
  }
  if (kind == 2.0 && vF.y > 3.7) { // ceramic tile cladding
    vec2 tl = fract(vF / vec2(0.3, 0.3)); float jt = 1.0 - bx(tl, vec2(0.03), vec2(0.97), fwidth(vF) / 0.3);
    wall = paint * (0.92 + 0.14 * dnHash(floor(vF / 0.3) + seed * 90.0)) * (1.0 - 0.3 * jt * (1.0 - smoothstep(0.05, 0.16, px)));
  }
  float drip = dot(texture2D(tPl, vec2(vF.x * 0.31 + seed * 5.0, vF.y * 0.018 + seed)).rgb, vec3(1.29)), streak = smoothstep(0.80, 1.22, 2.0 - drip); // plaster texture stretched into run-off marks
  float grime = streak * 0.34 + (1.0 - smoothstep(0.0, 1.4, vF.y)) * 0.28 + (1.0 - smoothstep(0.0, 1.6, H - vF.y)) * 0.34 * streak;
  wall *= mix(vec3(1.0), vec3(0.42, 0.40, 0.35), clamp(grime * (tower ? 0.16 : party || rear ? 1.25 : 0.5 + 0.5 * rt), 0.0, 0.8));
  vec3 col = wall; gRo = kind == 2.0 && vF.y > 3.7 ? 0.35 : 0.86; gMe = 0.0; gEm = vec3(0.0); gAO = 1.0;

  // ---- architectural grid
  float gH = front || rear || party ? 3.7 : style == 26.0 ? 5.0 : colonial ? 4.4 : 0.0;
  float fh = tube ? 3.35 : tower ? 3.4 : style == 4.0 ? 5.2 : 4.2;
  if (!tube && !tower && H < 7.0) gH = min(gH, 3.4);
  float bw = kind == 1.0 || kind == 3.0 ? 2.3 : front ? 4.6 : rear ? 2.7 : party ? 5.6
    : style == 20.0 ? 1.5 : style == 21.0 ? 3.9 : style == 22.0 ? 1.5 : style == 23.0 ? 3.3 : style == 24.0 ? 3.3 : style == 25.0 ? W / 3.0 : style == 26.0 ? 3.8 : style == 4.0 ? 5.0 : 3.4;
  bw = W / max(1.0, floor(W / bw + 0.5)); // whole bays per wall
  bool ground = vF.y < gH; float y = ground ? vF.y : vF.y - gH;
  float topF = max(tube ? 0.0 : 1.0, floor((H - gH) / fh + (tube ? 0.1 : 0.25))); if (!ground && !tube && !tower) fh = max(2.6, (H - gH - 0.4) / topF);
  vec2 id = vec2(floor(vF.x / bw), ground ? -1.0 : floor(y / fh)); vec2 c = vec2(fract(vF.x / bw) * bw, ground ? vF.y : fract(y / fh) * fh);
  float r1 = dnHash(id + seed * 113.0), r2 = dnHash(id * 1.7 + seed * 71.0 + 5.0), r3 = dnHash(vec2(id.x, seed * 37.0));
  bool mechFloor = tower && style < 23.5 && H > 60.0 && id.y == floor(topF * 0.5);
  bool blank = W < 1.3 || plain || deck || (tube && !ground && y > topF * fh - 0.05) || (tower && !ground && y > topF * fh)
    || (party && (ground || r1 > 0.24)) || (rear && (r1 > 0.75)) || (style == 25.0 && id.x != 1.0);

  vec2 a, b; float depth = 0.16; bool glassWall = false; float frame = 0.055, panes = 2.0; float arch = 0.0, lattice = 0.0;
  if (front) {
    if (kind == 0.0) { a = vec2(0.32, 0.06); b = vec2(bw - 0.32, 2.85); depth = 0.35; panes = 4.0; frame = 0.05; }
    else if (kind == 1.0) { a = vec2(bw * 0.26, 0.12); b = vec2(bw * 0.74, 2.65); depth = 0.25; arch = 1.0; }
    else if (kind == 2.0) { a = vec2(0.4, 0.1); b = vec2(bw * 0.66, 2.55); if (rb > 0.5) { a.x = bw * 0.34; b.x = bw - 0.4; } depth = 0.22; panes = 3.0; }
    else if (kind == 3.0) { a = vec2(bw * 0.27, 0.75); b = vec2(bw * 0.73, 2.4); }
    else if (kind == 4.0) { a = vec2(0.35, 0.25); b = vec2(bw - 0.35, 2.95); depth = 0.4; lattice = 1.0; }
    else { a = vec2(0.22, 0.05); b = vec2(bw - 0.22, 2.8); depth = 1.1; panes = 4.0; }
  }
  else if (rear) { a = vec2(bw * 0.3, 1.0); b = vec2(bw * 0.7, 2.2); }
  else if (party) { a = vec2(bw * 0.5 - 0.45, 1.3); b = vec2(bw * 0.5 + 0.45, 2.1); }
  else if (style == 20.0) { a = vec2(0.03, 0.62); b = vec2(bw - 0.03, fh - 0.03); depth = 0.03; glassWall = true; frame = 0.022; }
  else if (style == 21.0) { a = vec2(0.12, 0.1); b = vec2(bw - 0.12, fh - 0.42); depth = 0.18; panes = 4.0; frame = 0.045; }
  else if (style == 22.0) { a = vec2(0.02, 0.4); b = vec2(bw - 0.02, fh); depth = 0.05; glassWall = true; frame = 0.03; }
  else if (style == 23.0) { a = vec2(bw * 0.18, 0.75); b = vec2(bw * 0.82, fh - 0.55); depth = 0.28; panes = rb > 0.5 ? 2.0 : 3.0; }
  else if (style == 24.0) { a = vec2(0.24, 0.12); b = vec2(bw - 0.24, fh - 0.3); depth = 1.25; panes = 3.0; }
  else if (style == 25.0) { a = vec2(bw * 0.5 - 1.1, 0.5); b = vec2(bw * 0.5 + 1.1, fh - 0.1); depth = 0.1; glassWall = true; frame = 0.05; }
  else if (style == 26.0) { a = vec2(0.12, 0.12); b = vec2(bw - 0.12, fh - 0.5); depth = 0.12; glassWall = true; frame = 0.05; }
  else if (style == 4.0) { a = vec2(0.6, 2.8); b = vec2(bw - 0.6, 4.3); depth = 0.08; }
  else { a = vec2(bw * 0.27, 0.82); b = vec2(bw * 0.73, fh - 0.72); depth = 0.36; }

  if (style == 4.0) { vec3 co = texture2D(tCor, vF / 2.4).rgb / 0.1; col = wall * mix(1.0, dot(co, vec3(0.33)), 0.6); gRo = 0.5; gMe = 0.35; }

  // French-colonial subtle architectural pilaster & stringcourse trim
  if (colonial && !blank) {
    float pil = bx(c, vec2(0.0, 0.0), vec2(0.16, fh + 1.0), aa) + bx(c, vec2(bw - 0.16, 0.0), vec2(bw, fh + 1.0), aa);
    float corn = ground ? bx(c, vec2(-0.5, gH - 0.38), vec2(bw + 0.5, gH), aa) : bx(c, vec2(-0.5, 0.0), vec2(bw + 0.5, 0.18), aa);
    vec3 trimCol = mix(wall * 1.18, vec3(0.86, 0.82, 0.72), 0.45);
    col = mix(col, trimCol, clamp(pil * 0.65 + corn * 0.85, 0.0, 0.92));
    if (ground && c.y < 0.7) col *= 0.80; // stone plinth base
  }

  bool shop = ground && (front || style == 26.0) && !blank;
  bool gate = shop && style == 14.0; // private house: folding steel gate instead of a shop
  float sh = style == 26.0 ? 1.0 : gate ? step(0.72, rq) : step(0.34, dnHash(vec2(seed * 57.0, 3.0))); // open / shuttered
  if (shop) { a = vec2(0.16, 0.02); b = vec2(bw - 0.16, gH - (style == 26.0 ? 0.6 : gate ? 0.85 : 1.0)); depth = 0.38; panes = style == 26.0 ? 2.0 : 1.0; }

  // Mechanical louver band replaces windows cleanly
  if (mechFloor && !blank) {
    float slat = 0.45 + 0.55 * abs(sin(c.y * 28.0));
    vec3 mcol = mix(vec3(0.14, 0.16, 0.18), wall * 0.45, 0.35) * mix(slat, 0.65, smoothstep(0.02, 0.07, px));
    float band = bx(c, vec2(0.08, 0.25), vec2(bw - 0.08, fh - 0.25), aa);
    col = mix(col, mcol, band);
    gRo = mix(gRo, 0.52, band);
    gMe = mix(gMe, 0.45, band);
    gEm = vec3(0.0);
  } else if (!blank) {
    // parallax into the window recess
    vec2 hit = c + vt.xy / vt.z * depth * (1.0 - lod);
    float open = bx(c, a, b, aa);
    if (arch > 0.5 && !ground) { float ar = (b.x - a.x) * 0.5; vec2 ac = c - vec2(a.x + ar, b.y - ar); if (ac.y > 0.0) open *= 1.0 - smoothstep(ar - px, ar + px, length(ac)); }
    vec2 ha = a, hb = b; float ins = bx(hit, ha, hb, aa); // 1 = sees the glass plane, 0 = sees the reveal
    vec3 reveal = wall * 0.62;
    // Diverse architectural glass tints (sea-green, deep sapphire, warm bronze, cool charcoal)
    vec3 tint = glassWall
      ? (rb > 0.55 ? vec3(0.10, 0.27, 0.42) : rb > 0.32 ? vec3(0.13, 0.33, 0.37) : rb > 0.14 ? vec3(0.20, 0.27, 0.32) : vec3(0.30, 0.25, 0.19))
      : tower ? vec3(0.09, 0.15, 0.20) : vec3(0.05, 0.06, 0.065);

    // --- room behind the glass (clustered lit rooms rather than uniform checkerboards)
    vec3 room = vec3(0.0); float curtain = 0.0;
    float cluster = uNight > 0.01 ? dnNoise(id * 0.45 + seed * 19.0) : 0.5;
    float busy = fract(seed * 11.7); // one building asleep, the next one full
    float litProb = tower ? mix(0.06, 0.5, busy) * (0.5 + cluster) : 0.32 + 0.4 * busy;
    if (style == 20.0 || style == 22.0) litProb = mix(litProb, 0.03 + 0.8 * step(0.78, dnHash(vec2(id.y * 3.0, seed * 91.0))), 0.6); // offices light whole storeys
    float lit = step(1.0 - litProb, r1);
    if (shop) lit = sh * step(0.16, r2);
#ifdef DN_FAR
    float lodR = 1.0;
#else
    float lodR = smoothstep(0.07, 0.15, px); // rooms are a dozen pixels wide by then
    if (lodR < 0.99) {
      float rd = shop ? 6.0 : 4.2; float rw = bw, rh = ground ? gH : fh;
      vec2 cell = vec2(hit.x, hit.y); vec3 d = vec3(vt.xy, vt.z);
      vec3 inv = 1.0 / (abs(d) + 1e-3);
      float tx = (d.x > 0.0 ? rw - cell.x : cell.x) * inv.x, ty = (d.y > 0.0 ? rh - cell.y : cell.y) * inv.y, tz = rd * inv.z;
      float t = min(tx, min(ty, tz)); vec3 q = vec3(cell, 0.0) + d * t;
      vec3 wc = mix(vec3(0.64, 0.56, 0.46), vec3(0.46, 0.54, 0.56), r2);
      if (t == ty) wc = d.y > 0.0 ? vec3(0.74) : mix(vec3(0.24, 0.15, 0.09), vec3(0.42, 0.40, 0.37), r1);
      else if (t == tz) { wc *= 0.85; wc = mix(wc, pal(r3) * 1.2, bx(q.xy, vec2(rw * 0.3, 1.2), vec2(rw * 0.7, 2.0), vec2(0.02)) * 0.8); }
      // furniture / shelving silhouettes
      if (shop && t != ty && q.y < 2.2 && rt > 0.45 && dnHash(vec2(floor((t == tz ? q.x : q.z) / 1.5), seed * 77.0)) > 0.35) {
        vec2 sq = vec2((t == tz ? q.x : q.z) / 0.23, q.y / 0.42); vec2 si = floor(sq); float g1 = dnHash(si + r1 * 91.0), g2 = dnHash(si * 1.3 + r2 * 37.0);
        float item = bx(fract(sq), vec2(0.06, 0.10), vec2(0.94, 0.45 + 0.42 * g2), max(fwidth(sq), vec2(0.01))); vec3 goods = mix(pal(g1), vec3(0.55, 0.50, 0.42) * (0.4 + g2), 0.55);
        float shAA = smoothstep(0.35, 0.9, max(fwidth(sq.x), fwidth(sq.y))); wc = mix(mix(vec3(0.10, 0.085, 0.07), goods, item), vec3(0.24, 0.21, 0.18), shAA);
      } else if (shop) {
        // eateries and salons: painted dado, counter and posters
        if (t != ty) { wc = mix(mix(vec3(0.62, 0.60, 0.54), pal(rb), 0.3), vec3(0.30, 0.34, 0.32), step(q.y, 1.1)); vec2 pq = vec2((t == tz ? q.x : q.z) / 1.1, (q.y - 1.35) / 0.8); wc = mix(wc, pal(dnHash(floor(pq) + seed * 9.0)) * 1.3, bx(fract(pq), vec2(0.15, 0.1), vec2(0.85, 0.9), vec2(0.03)) * step(0.0, pq.y) * step(pq.y, 1.0) * step(0.4, dnHash(floor(pq) + seed * 31.0))); }
      } else if (t != ty || d.y < 0.0) {
        float fz = dnNoise(vec2(q.x * 2.2 + q.z * 1.7 + r1 * 40.0, q.y * 0.8));
        wc = mix(wc, mix(vec3(0.16, 0.10, 0.07), pal(fract(r2 + floor(q.y * 2.2) * 0.37 + floor(q.x * 2.0) * 0.21)), 0.25), smoothstep(0.5, 0.62, fz) * step(q.y, 1.1));
      }
      float fall = 1.0 / (1.0 + q.z * 0.32);
      vec3 lampC = r2 > 0.78 ? vec3(0.75, 0.90, 1.0) : r2 > 0.32 ? vec3(1.0, 0.74, 0.44) : vec3(1.0, 0.58, 0.28);
      vec3 li = lampC * (0.55 + 0.9 * q.y / rh) * fall;
      room = wc * (shop ? 0.6 : 1.0) * (vec3(0.16, 0.18, 0.2) * fall * (1.0 - uNight));
      gEm = wc * li * lit * mix(shop ? 0.12 : 0.02, shop ? 0.5 : 0.55 * (0.4 + r2), uNight);
      if (t == ty && d.y > 0.0) gEm += lampC * lit * bx(q.xz, vec2(rw * 0.38, 1.0), vec2(rw * 0.62, 1.7), vec2(0.05)) * mix(0.25, 1.7, uNight);
      if (!shop && !glassWall) {
        float cw = r2 * 0.34 * (b.x - a.x); curtain = max(step(hit.x, a.x + cw), step(b.x - cw * step(0.35, r1), hit.x));
        if (r1 * 0.7 + fract(r2 * 7.0) * 0.5 > 0.98) curtain = 1.0;
        float fold = 0.72 + 0.28 * sin(hit.x * 34.0 + r1 * 9.0) * (1.0 - smoothstep(0.02, 0.06, px));
        vec3 cc = mix(vec3(0.68, 0.62, 0.52), pal(r1), 0.22) * fold; room = mix(room, cc * 0.20 * (1.0 - uNight * 0.9), curtain); gEm = mix(gEm, cc * lampC * lit * 0.28 * uNight, curtain);
      } else if (glassWall) {
        float bl = step(b.y - r2 * r2 * 1.8, hit.y);
        room = mix(room, vec3(0.42) * (0.75 + 0.25 * sin(hit.y * 90.0) * (1.0 - smoothstep(0.008, 0.025, px))) * (1.0 - uNight), bl * 0.8);
        gEm *= 1.0 - bl * 0.68;
      }
    }
#endif
    vec3 farEm = (r2 > 0.64 ? vec3(0.76, 0.86, 1.0) : vec3(1.0, 0.70, 0.40)) * lit * mix(0.30, 0.15, lod) * (shop ? 1.6 : 1.0) * uNight; gEm = mix(gEm, farEm, lodR); room = mix(room, vec3(0.035, 0.036, 0.036) * (1.0 - uNight), lodR);
    if (glassWall && !shop) { // dark mirror: the sky does most of the work, each pane a shade apart
      room *= 0.35; tint *= 0.85 + 0.3 * r1;
    }
    vec3 glass = tint * (glassWall ? 1.0 : 0.42) + room; float ro = 0.055, me = glassWall && !shop ? 0.82 : tower ? 0.25 : 0.0;
    // frames and mullions
    vec2 fa = a + frame, fb = b - frame; float mull = 1.0 - bx(hit, fa, fb, aa);
    if (panes > 1.5 && !(glassWall && !shop)) {
      float pwid = (b.x - a.x) / panes, pf = abs(fract((hit.x - a.x) / pwid + 0.5) - 0.5) * pwid;
      mull = max(mull, (1.0 - smoothstep(frame * 0.45, frame * 0.45 + aa.x, pf)) * (1.0 - lod));
      if (kind == 1.0 || kind == 3.0 || rear || colonial || kind == 0.0) mull = max(mull, 1.0 - smoothstep(0.025, 0.025 + aa.y, abs(hit.y - (b.y - 0.6))));
    }
    vec3 fc = tower ? (rt > 0.5 ? vec3(0.62, 0.63, 0.63) : vec3(0.13, 0.14, 0.15))
      : kind == 0.0 || kind == 5.0 ? vec3(0.05, 0.05, 0.055)
      : (rb > 0.62 ? vec3(0.20, 0.10, 0.05) : rb > 0.32 ? vec3(0.62) : rb > 0.16 ? vec3(0.05, 0.16, 0.12) : vec3(0.10, 0.22, 0.36));
    if (shop && sh < 0.5) {
      float hs2 = fract(seed * 17.9);
      if (gate) { // folding lattice gate
        vec2 dg = vec2(c.x + c.y * 0.5, c.x - c.y * 0.5) / 0.16; vec2 df = abs(fract(dg) - 0.5);
        float bar = max(smoothstep(0.36, 0.42, max(df.x, df.y)), smoothstep(0.42, 0.46, abs(fract(c.x / 0.4) - 0.5)));
        vec3 gc = hs2 > 0.7 ? vec3(0.22, 0.10, 0.05) : hs2 > 0.45 ? vec3(0.06, 0.20, 0.36) : hs2 > 0.25 ? vec3(0.05, 0.22, 0.15) : vec3(0.45, 0.46, 0.46);
        glass = mix(gc * 0.35, gc, mix(bar, 0.6, smoothstep(0.02, 0.06, px)));
        glass = mix(glass, gc * 1.15, bx(c, vec2(a.x, a.y), vec2(b.x, 0.75), aa));
        ro = 0.5; me = 0.15;
      } else { // roller shutter
        float sl = 0.5 + 0.5 * sin(c.y * 62.0);
        vec3 sc = hs2 > 0.62 ? vec3(0.50, 0.52, 0.53) : hs2 > 0.44 ? vec3(0.10, 0.27, 0.46) : hs2 > 0.3 ? vec3(0.10, 0.34, 0.26) : hs2 > 0.16 ? vec3(0.56, 0.50, 0.38) : vec3(0.40, 0.13, 0.09);
        glass = sc * mix(0.6 + 0.4 * sl, 0.8, smoothstep(0.02, 0.07, px)); ro = 0.45; me = 0.3;
      }
      mull = 0.0; gEm = vec3(0.0);
    }
    vec3 win = mix(glass, fc, mull); float wr = mix(ro, 0.48, mull);
    if ((kind == 1.0 || kind == 3.0 || colonial) && !shop && arch * step(0.5, rt) < 0.5) { // painted Vietnamese wooden louvre shutters
      float s0 = bx(c, vec2(a.x - 0.42, a.y), vec2(a.x - 0.03, b.y), aa) + bx(c, vec2(b.x + 0.03, a.y), vec2(b.x + 0.42, b.y), aa);
      vec3 shutterCol = rb < 0.35 ? vec3(0.035, 0.17, 0.12) : rb < 0.6 ? vec3(0.22, 0.11, 0.05) : rb < 0.8 ? vec3(0.06, 0.20, 0.34) : vec3(0.55, 0.53, 0.48);
      col = mix(col, shutterCol * (0.65 + 0.35 * sin(c.y * 70.0) * (1.0 - smoothstep(0.02, 0.06, px))), clamp(s0, 0.0, 1.0));
    }
    // sill, lintel and slab edges with contact shading
    if (!glassWall && !shop) {
      float sill = bx(c, vec2(a.x - 0.10, a.y - 0.11), vec2(b.x + 0.10, a.y), aa);
      col = mix(col, paint * 0.94, sill * 0.8);
      col *= 1.0 - 0.40 * bx(c, vec2(a.x - 0.08, a.y - 0.32), vec2(b.x + 0.08, a.y - 0.11), aa + 0.06);
      if (colonial || kind == 1.0) { // ornate projecting lintel + keystone band
        float lintel = bx(c, vec2(a.x - 0.16, b.y), vec2(b.x + 0.16, b.y + 0.22), aa);
        col = mix(col, vec3(0.88, 0.85, 0.77), lintel * 0.75);
      }
    }
    float vis = open;
    vec3 inner = mix(reveal, win, ins);
    float topSh = smoothstep(0.0, depth * 1.5 + 0.12, b.y - hit.y);
    col = mix(col, inner * mix(0.42, 1.0, topSh), vis);
    if (lattice > 0.5 && !ground) { // breeze-block screen in front of the room
      vec2 lc = abs(fract(c / 0.32) - 0.5); float hole = 1.0 - smoothstep(0.30 - px * 2.0, 0.30 + px * 2.0, abs(lc.x) + abs(lc.y) * (rb > 0.5 ? 1.0 : 0.35));
      float solid = mix(1.0 - hole, 0.55, smoothstep(0.05, 0.16, px)) * open;
      col = mix(col, mix(vec3(0.72, 0.70, 0.65), paint, 0.35) * mix(1.0, pv, 0.4), solid); vis *= 1.0 - solid;
    }
    // Loggias glow softly at the ceiling when someone is in
    if ((style == 24.0 || kind == 5.0) && !ground && lit > 0.5) gEm += vec3(1.0, 0.76, 0.42) * (1.0 - ins) * smoothstep(b.y - 0.55, b.y, hit.y) * 0.3 * uNight;
    gEm *= vis * (1.0 - mull * ins);
    gRo = mix(gRo, mix(0.85, wr, ins), vis);
    gMe = mix(gMe, me, vis * ins);
    gN *= 1.0 - vis;
    gAO *= mix(1.0, mix(0.42, 1.0, topSh), vis * (1.0 - ins * 0.5));
    gN += vec3(r1 - 0.5, r2 - 0.5, 0.0) * 0.032 * vis * ins;

    if (style == 24.0) { // glazed balustrade across the loggia
      float g = bx(c, vec2(a.x, a.y), vec2(b.x, 1.05), aa), rl = bx(c, vec2(a.x, 1.05), vec2(b.x, 1.11), aa);
      col = mix(col, mix(col * 0.6 + vec3(0.03, 0.06, 0.07), vec3(0.75), rl), max(g * 0.75, rl)); gRo = mix(gRo, 0.08, g * 0.8); gEm *= 1.0 - 0.3 * g;
    }
    // Storey bands: white slab edges, coloured spandrels on punched towers
    if (!ground && !glassWall) {
      float sl = bx(c, vec2(-1.0, 0.0), vec2(bw + 1.0, tower ? 0.2 : 0.12), aa);
      col = mix(col, tower ? mix(paint, vec3(0.82, 0.81, 0.78), 0.6) : paint * 1.02, sl * 0.88); gRo = mix(gRo, 0.82, sl); gEm *= 1.0 - sl;
      if (style == 23.0 && rt > 0.55) col = mix(col, mix(col, rq > 0.5 ? vec3(0.30, 0.24, 0.18) : vec3(0.16, 0.24, 0.30), 0.75), bx(c, vec2(a.x, 0.2), vec2(b.x, a.y - 0.1), aa));
    }

    // Warm golden lobby illumination wash on tall hotel / commercial ground floors at night
    if (shop && style == 26.0) {
      gEm += vec3(1.0, 0.78, 0.46) * vis * ins * 0.24 * uNight;
    }

    if (shop && style == 10.0) { // fascia signboards above shopfronts
      float gw = bw * max(1.0, floor(4.6 / bw + 0.5)); float grp = floor(vF.x / gw); vec2 tq = vec2(vF.x - grp * gw, c.y - gH + 1.05); float hs = dnHash(vec2(grp, floor(seed * 971.0)));
      float s = bx(tq, vec2(0.06, 0.0), vec2(min(gw, W - grp * gw) - 0.06, 0.88), aa); vec2 su = clamp(vec2(tq.x / gw, tq.y / 0.88), 0.004, 0.996); if (mir < 0.0) su.x = 1.0 - su.x;
      float sid = floor(hs * 28.0); vec2 at = vec2(mod(sid, 2.0) + su.x, 14.0 - 1.0 - floor(sid / 2.0) + su.y) / vec2(2.0, 14.0);
      vec3 sg = textureGrad(tSign, at, dFdx(vF) * vec2(1.0 / (gw * 2.0), 0.0) + vec2(0.0, dFdx(vF.y) / (0.88 * 14.0)), dFdy(vF) * vec2(1.0 / (gw * 2.0), 0.0) + vec2(0.0, dFdy(vF.y) / (0.88 * 14.0))).rgb * 0.85;
      col = mix(col, sg, s); gRo = mix(gRo, 0.36, s); gN *= 1.0 - s; gEm = mix(gEm, sg * step(0.28, fract(hs * 7.0)) * 0.95 * uNight, s); col *= 1.0 - 0.35 * bx(tq, vec2(0.0, -0.22), vec2(gw, 0.0), vec2(0.04, 0.09));
    }
  }
  if (!tower || gH > 0.0) {
  // ambient occlusion grounding each block, darker in dense alleys
  if (!deck) gAO *= mix(0.55, 1.0, smoothstep(0.0, 5.0, vF.y)) * mix(0.8, 1.0, smoothstep(0.0, 0.5, H - vF.y + 0.2));
  if (!deck && !plain) col *= mix(0.8, 1.0, smoothstep(0.0, 1.0, vF.y));
  }
  gN = T * gN.x + vec3(0.0, 1.0, 0.0) * gN.y;
  diffuseColor.rgb = max(col, vec3(0.0));
  }
}`
      )
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(gRo, 0.04, 1.0);')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = gMe;')
      .replace('#include <normal_fragment_maps>', 'normal = normalize(normal + (viewMatrix * vec4(gN, 0.0)).xyz);')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += gEm;')
      .replace('#include <aomap_fragment>', 'reflectedLight.indirectDiffuse *= gAO; reflectedLight.indirectSpecular *= mix(gAO, 1.0, 0.5);');
  };
  return mat;
}

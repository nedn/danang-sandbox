import * as THREE from 'three';
import { Assets } from '../render/Assets';
import { NOISE_GLSL } from '../render/shaderPatches';
import { buildSignAtlas } from './signAtlas';

/** Shared night/lighting state for every facade */
export const facadeUniforms = { uNight: { value: 0 } };

/**
 * Physically based building facade evaluated per pixel instead of from a tiled bitmap:
 * recessed windows with real parallax, reflective glass, ray-traced room interiors with curtains and
 * lights, balconies, shopfronts, signage, plaster weathering and rain streaks.
 *
 * Vertex attributes: uv = metres along wall / metres above ground,
 * aB = (style, seed, wall length, height). Styles: 0 shophouse 1 residential 2 hotel 3 office 4 industrial 5 civic 6 religious
 */
export function createFacadeMaterial(): THREE.MeshStandardMaterial {
  const S = Assets.surfaces;
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0 });
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, facadeUniforms, { tPl: { value: S.plaster.diff }, tPlN: { value: S.plaster.nor }, tCor: { value: S.corrugated.diff }, tSign: { value: buildSignAtlas() } });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aB; flat varying vec4 vB; varying vec2 vF; varying vec3 vFW; varying vec3 vFN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvB = aB; vF = uv; vFW = position; vFN = normal;');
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
  vec3 N = normalize(vFN), T = normalize(vec3(N.z, 0.0, -N.x));
  float mir = dot(dFdx(vFW), T) * dFdx(vF.x) + dot(dFdy(vFW), T) * dFdy(vF.x) < 0.0 ? -1.0 : 1.0; T *= mir; // signage must read left to right
  vec3 V = normalize(vFW - cameraPosition);
  vec3 vt = vec3(dot(V, T), V.y, max(-dot(V, N), 0.06)); // tangent-space ray, z into the wall
  float dist = length(vFW - cameraPosition);
  vec2 aa = max(fwidth(vF), vec2(1e-4)) * 0.75; float px = max(aa.x, aa.y);
  float lod = smoothstep(0.35, 1.3, px); // facade detail collapses to its average far away

  // ---- wall base: photographed plaster, tinted, with rain streaks and grime
  vec3 paint = vColor.rgb;
  vec3 pl = texture2D(tPl, vF / 2.7 + seed * 7.0).rgb; vec3 pl2 = texture2D(tPl, vF.yx / 9.0 + seed * 3.0).rgb;
  float pv = dot(pl, vec3(0.33)) / 0.255, pv2 = dot(pl2, vec3(0.33)) / 0.255;
  vec3 wall = paint * mix(1.0, pv, 0.55) * mix(1.0, pv2, 0.45);
  float streak = dnNoise(vec2(vF.x * 2.6 + seed * 50.0, vF.y * 0.13)) * dnNoise(vec2(vF.x * 0.6, vF.y * 0.05 + seed * 9.0));
  float grime = smoothstep(0.18, 0.62, streak) * 0.42 + (1.0 - smoothstep(0.0, 1.4, vF.y)) * 0.28 + (1.0 - smoothstep(0.0, 1.6, H - vF.y)) * 0.30 * dnNoise(vec2(vF.x * 3.0, 1.0));
  wall *= mix(vec3(1.0), vec3(0.50, 0.47, 0.41), clamp(grime * (style == 2.0 || style == 3.0 ? 0.45 : 1.0), 0.0, 0.8));
  vec3 col = wall; gRo = 0.88; gMe = 0.0; gEm = vec3(0.0); gAO = 1.0;
  gN = vec3(texture2D(tPlN, vF / 2.7 + seed * 7.0).xy * 2.0 - 1.0, 0.0) * (1.0 - smoothstep(12.0, 70.0, dist)) * 0.7;

  // ---- architectural grid
  float gH = style < 1.5 ? 3.9 : style == 2.0 || style == 3.0 ? 4.8 : 0.0; if (H < 7.0) gH = min(gH, 3.4);
  float fh = style == 3.0 ? 3.6 : style == 2.0 ? 3.3 : style == 4.0 ? 5.2 : style > 4.5 ? 4.2 : 3.4;
  float bw = style == 0.0 ? 2.15 : style == 1.0 ? 3.1 : style == 2.0 ? 3.7 : style == 3.0 ? 1.55 : style == 4.0 ? 5.0 : 3.4;
  bw = W / max(1.0, floor(W / bw + 0.5)); // whole bays per wall
  bool ground = vF.y < gH; float y = ground ? vF.y : vF.y - gH;
  float topF = max(1.0, floor((H - gH) / fh + 0.25)); if (!ground) fh = max(2.6, (H - gH - 0.4) / topF);
  vec2 id = vec2(floor(vF.x / bw), ground ? -1.0 : floor(y / fh)); vec2 c = vec2(fract(vF.x / bw) * bw, ground ? vF.y : fract(y / fh) * fh);
  float r1 = dnHash(id + seed * 113.0), r2 = dnHash(id * 1.7 + seed * 71.0 + 5.0), r3 = dnHash(vec2(id.x, seed * 37.0)), rb = fract(seed * 91.7);
  bool blank = W < 1.3 || (!ground && vF.y > H - 0.75) || (style < 1.5 && W > 9.0 && fract(seed * 13.0 + floor(W)) > 0.45 && !ground && r3 > 0.35);
  vec2 a, b; float depth = 0.16; bool glassWall = false; float frame = 0.055;
  if (style == 0.0) { a = vec2(bw * 0.17, 0.75); b = vec2(bw * 0.83, 2.65); if (rb > 0.55) { a = vec2(bw * 0.12, 0.12); b.y = 2.55; } }
  else if (style == 1.0) { a = vec2(bw * 0.24, 0.95); b = vec2(bw * 0.76, 2.45); }
  else if (style == 2.0) { a = vec2(0.22, 0.10); b = vec2(bw - 0.22, fh - 0.55); depth = rb > 0.4 ? 1.15 : 0.22; }
  else if (style == 3.0) { a = vec2(0.035, rb > 0.5 ? 0.75 : 0.05); b = vec2(bw - 0.035, fh - 0.05); depth = 0.05; glassWall = true; frame = 0.03; }
  else if (style == 4.0) { a = vec2(0.6, 2.8); b = vec2(bw - 0.6, 4.3); depth = 0.08; }
  else { a = vec2(bw * 0.27, 0.9); b = vec2(bw * 0.73, fh - 0.7); depth = 0.32; }
  if (style == 4.0) { vec3 co = texture2D(tCor, vF / 2.4).rgb / 0.1; col = wall * mix(1.0, dot(co, vec3(0.33)), 0.6); gRo = 0.5; gMe = 0.35; }

  bool shop = ground && style < 3.5 && !blank;
  float sh = style < 1.5 ? step(0.32, r1) : 1.0; // open shop / closed shutter
  if (shop) { a = vec2(0.14, 0.02); b = vec2(bw - 0.14, gH - 1.15); depth = 0.35; }

  if (!blank) {
    // parallax into the window recess
    vec2 hit = c + vt.xy / vt.z * depth * (1.0 - lod);
    float open = bx(c, a, b, aa);
    vec2 ha = a, hb = b; float ins = bx(hit, ha, hb, aa); // 1 = sees the glass plane, 0 = sees the reveal
    vec3 reveal = wall * 0.62;
    vec3 tint = style == 3.0 ? mix(vec3(0.10, 0.17, 0.20), vec3(0.05, 0.08, 0.11), rb) : vec3(0.05, 0.06, 0.065);
    // --- room behind the glass
    vec3 room = vec3(0.0); float curtain = 0.0; float lit = step(1.0 - (style == 2.0 ? 0.42 : style == 3.0 ? 0.30 : 0.36), r1) ;
    if (shop) lit = sh * step(0.18, r2);
    if (lod < 0.98) {
      float rd = shop ? 6.0 : 4.2; float rw = bw, rh = ground ? gH : fh;
      vec2 cell = vec2(hit.x, hit.y); vec3 d = vec3(vt.xy, vt.z);
      vec3 inv = 1.0 / (abs(d) + 1e-3);
      float tx = (d.x > 0.0 ? rw - cell.x : cell.x) * inv.x, ty = (d.y > 0.0 ? rh - cell.y : cell.y) * inv.y, tz = rd * inv.z;
      float t = min(tx, min(ty, tz)); vec3 q = vec3(cell, 0.0) + d * t;
      vec3 wc = mix(vec3(0.62, 0.56, 0.46), vec3(0.46, 0.54, 0.56), r2);
      if (t == ty) wc = d.y > 0.0 ? vec3(0.72) : mix(vec3(0.24, 0.15, 0.09), vec3(0.42, 0.40, 0.37), r1);
      else if (t == tz) { wc *= 0.85; wc = mix(wc, pal(r3) * 1.2, bx(q.xy, vec2(rw * 0.3, 1.2), vec2(rw * 0.7, 2.0), vec2(0.02)) * 0.8); }
      // furniture / shelving silhouettes
      if (shop && t != ty && q.y < 2.5) { // stocked shelves
        vec2 sq = vec2((t == tz ? q.x : q.z) / 0.23, q.y / 0.42); vec2 si = floor(sq); float g1 = dnHash(si + r1 * 91.0), g2 = dnHash(si * 1.3 + r2 * 37.0);
        float item = bx(fract(sq), vec2(0.06, 0.10), vec2(0.94, 0.45 + 0.42 * g2), max(fwidth(sq), vec2(0.01))); vec3 goods = mix(pal(g1), vec3(0.55, 0.50, 0.42) * (0.4 + g2), 0.55);
        float shAA = smoothstep(0.35, 0.9, max(fwidth(sq.x), fwidth(sq.y))); wc = mix(mix(vec3(0.10, 0.085, 0.07), goods, item), vec3(0.24, 0.21, 0.18), shAA);
      } else if (!shop && (t != ty || d.y < 0.0)) { float fz = dnNoise(vec2(q.x * 2.2 + q.z * 1.7 + r1 * 40.0, q.y * (shop ? 2.8 : 0.8))); wc = mix(wc, mix(vec3(0.16, 0.10, 0.07), pal(fract(r2 + floor(q.y * 2.2) * 0.37 + floor(q.x * 2.0) * 0.21)), shop ? 0.75 : 0.25), smoothstep(0.5, 0.62, fz) * step(q.y, shop ? 2.4 : 1.1)); }
      float fall = 1.0 / (1.0 + q.z * 0.32);
      vec3 lampC = r2 > 0.74 ? vec3(0.75, 0.90, 1.0) : r2 > 0.3 ? vec3(1.0, 0.72, 0.42) : vec3(1.0, 0.58, 0.28);
      vec3 li = lampC * (0.55 + 0.9 * q.y / rh) * fall;
      room = wc * (vec3(0.16, 0.18, 0.2) * fall * (1.0 - uNight));
      gEm = wc * li * lit * mix(shop ? 0.10 : 0.018, shop ? 0.55 : 0.40 * (0.4 + r2), uNight);
      // bright ceiling fixture
      if (t == ty && d.y > 0.0) gEm += lampC * lit * bx(q.xz, vec2(rw * 0.38, 1.0), vec2(rw * 0.62, 1.7), vec2(0.05)) * mix(0.25, 1.6, uNight);
      if (!shop && !(style == 3.0)) {
        float cw = r2 * 0.34 * (b.x - a.x); curtain = max(step(hit.x, a.x + cw), step(b.x - cw * step(0.35, r1), hit.x));
        if (r1 * 0.7 + fract(r2 * 7.0) * 0.5 > 0.98) curtain = 1.0;
        float fold = 0.72 + 0.28 * sin(hit.x * 34.0 + r1 * 9.0) * (1.0 - smoothstep(0.02, 0.06, px));
        vec3 cc = mix(vec3(0.66, 0.60, 0.50), pal(r1), 0.22) * fold; room = mix(room, cc * 0.20 * (1.0 - uNight * 0.9), curtain); gEm = mix(gEm, cc * lampC * lit * 0.26 * uNight, curtain);
      } else if (style == 3.0) { float bl = step(b.y - r2 * r2 * 1.8, hit.y); room = mix(room, vec3(0.42) * (0.75 + 0.25 * sin(hit.y * 90.0) * (1.0 - smoothstep(0.008, 0.025, px))) * (1.0 - uNight), bl * 0.8); gEm *= 1.0 - bl * 0.7; }
    }
    vec3 farEm = (r2 > 0.6 ? vec3(0.75, 0.85, 1.0) : vec3(1.0, 0.68, 0.38)) * lit * 0.13 * uNight; gEm = mix(gEm, farEm, lod);
    vec3 glass = tint * 0.35 + room; float ro = 0.055, me = 0.0;
    // frames and mullions
    vec2 fa = a + frame, fb = b - frame; float mull = 1.0 - bx(hit, fa, fb, aa);
    float mid = (a.x + b.x) * 0.5; if (!glassWall && !shop) { mull = max(mull, 1.0 - smoothstep(frame * 0.45, frame * 0.45 + aa.x, abs(hit.x - mid))); if (style < 1.5) mull = max(mull, 1.0 - smoothstep(0.025, 0.025 + aa.y, abs(hit.y - (b.y - 0.55)))); }
    vec3 fc = style < 1.5 ? (rb > 0.6 ? vec3(0.17, 0.10, 0.055) : rb > 0.3 ? vec3(0.62) : vec3(0.05, 0.13, 0.10)) : vec3(0.09, 0.095, 0.10);
    if (shop && sh < 0.5) { // rolled steel shutter
      float sl = 0.5 + 0.5 * sin(c.y * 62.0); vec3 sc = mix(vec3(0.42, 0.44, 0.45), pal(r2), 0.35); glass = sc * mix(0.6 + 0.4 * sl, 0.8, smoothstep(0.02, 0.07, px)); ro = 0.45; me = 0.4; mull = 0.0; gEm = vec3(0.0);
    }
    vec3 win = mix(glass, fc, mull); float wr = mix(ro, 0.5, mull);
    if (style < 1.5 && !shop && rb < 0.35) { // painted louvre shutters
      float s0 = bx(c, vec2(a.x - 0.42, a.y), vec2(a.x - 0.03, b.y), aa) + bx(c, vec2(b.x + 0.03, a.y), vec2(b.x + 0.42, b.y), aa);
      col = mix(col, mix(vec3(0.04, 0.13, 0.095), vec3(0.20, 0.11, 0.05), step(0.18, rb)) * (0.65 + 0.35 * sin(c.y * 70.0) * (1.0 - smoothstep(0.02, 0.06, px))), clamp(s0, 0.0, 1.0));
    }
    // sill, lintel and slab edges with contact shading
    if (style != 3.0 && !shop) { float sill = bx(c, vec2(a.x - 0.10, a.y - 0.11), vec2(b.x + 0.10, a.y), aa); col = mix(col, paint * 0.92, sill * 0.8); col *= 1.0 - 0.42 * bx(c, vec2(a.x - 0.08, a.y - 0.32), vec2(b.x + 0.08, a.y - 0.11), aa + 0.06); }
    float vis = open;
    vec3 inner = mix(reveal, win, ins); float topSh = smoothstep(0.0, depth * 1.6 + 0.12, b.y - hit.y);
    col = mix(col, inner * mix(0.45, 1.0, topSh), vis); gEm *= vis * ins * (1.0 - mull); gRo = mix(gRo, mix(0.85, wr, ins), vis); gMe = mix(gMe, me, vis * ins); gN *= 1.0 - vis;
    gAO *= mix(1.0, mix(0.45, 1.0, topSh), vis * (1.0 - ins * 0.5));
    // slightly uneven panes make reflections break up like real glazing
    gN += vec3(r1 - 0.5, r2 - 0.5, 0.0) * 0.035 * vis * ins;

    // balcony parapet in front of the recess
    if ((style == 2.0 && depth > 1.0) || (style == 0.0 && r3 > 0.3 && !ground && rb > 0.55)) {
      float bh = 1.05; bool gb = style == 2.0 && fract(seed * 17.0) > 0.35;
      if (gb) { float g = bx(c, vec2(0.05, 0.05), vec2(bw - 0.05, bh), aa); col = mix(col, col * 0.55 + vec3(0.02, 0.035, 0.035), g * 0.75); gRo = mix(gRo, 0.06, g * 0.8); gEm *= 1.0 - 0.35 * g; }
      else { float bars = 1.0 - smoothstep(0.014, 0.014 + aa.x, abs(fract(c.x / 0.13) - 0.5) * 0.13); bars = mix(bars, 0.22, smoothstep(0.012, 0.04, px)); float g = bars * bx(c, vec2(0.0, 0.05), vec2(bw, bh), aa); col = mix(col, vec3(0.05), g * 0.9); gRo = mix(gRo, 0.45, g); gEm *= 1.0 - g; }
      float rail = bx(c, vec2(0.0, bh), vec2(bw, bh + 0.06), aa); col = mix(col, vec3(0.42), rail); gRo = mix(gRo, 0.3, rail); gEm *= 1.0 - rail;
    }
    if (!ground && style != 3.0) { float sl = bx(c, vec2(-1.0, 0.0), vec2(bw + 1.0, style == 2.0 ? 0.16 : 0.09), aa); col = mix(col, paint * 1.02, sl * 0.85); gRo = mix(gRo, 0.85, sl); gEm *= 1.0 - sl; col *= 1.0 - 0.30 * (1.0 - smoothstep(0.0, 0.42, fh - c.y)) * (1.0 - open); }
    if (shop && style < 2.5) { // signboards above shopfronts
      float gw = bw * max(1.0, floor(4.6 / bw + 0.5)); float grp = floor(vF.x / gw); vec2 tq = vec2(vF.x - grp * gw, c.y - gH + 1.05); float hs = dnHash(vec2(grp, floor(seed * 971.0)));
      float s = bx(tq, vec2(0.06, 0.0), vec2(min(gw, W - grp * gw) - 0.06, 0.88), aa); vec2 su = clamp(vec2(tq.x / gw, tq.y / 0.88), 0.004, 0.996); if (mir < 0.0) su.x = 1.0 - su.x;
      float sid = floor(hs * 28.0); vec2 at = vec2(mod(sid, 2.0) + su.x, 14.0 - 1.0 - floor(sid / 2.0) + su.y) / vec2(2.0, 14.0);
      vec3 sg = textureGrad(tSign, at, dFdx(vF) * vec2(1.0 / (gw * 2.0), 0.0) + vec2(0.0, dFdx(vF.y) / (0.88 * 14.0)), dFdy(vF) * vec2(1.0 / (gw * 2.0), 0.0) + vec2(0.0, dFdy(vF.y) / (0.88 * 14.0))).rgb * 0.8;
      col = mix(col, sg, s); gRo = mix(gRo, 0.4, s); gN *= 1.0 - s; gEm = mix(gEm, sg * step(0.35, fract(hs * 7.0)) * 0.85 * uNight, s); col *= 1.0 - 0.35 * bx(tq, vec2(0.0, -0.22), vec2(gw, 0.0), vec2(0.04, 0.09));
    }
  }
  // ambient occlusion grounding each block, darker in dense alleys
  gAO *= mix(0.55, 1.0, smoothstep(0.0, 5.0, vF.y)) * mix(0.8, 1.0, smoothstep(0.0, 0.5, H - vF.y + 0.2));
  col *= mix(0.8, 1.0, smoothstep(0.0, 1.0, vF.y));
  gN = T * gN.x + vec3(0.0, 1.0, 0.0) * gN.y;
  diffuseColor.rgb = max(col, vec3(0.0));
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

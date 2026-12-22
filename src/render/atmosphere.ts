import * as THREE from 'three';

/** Single-scattering Earth atmosphere (km units), shared between GLSL (sky bake) and CPU (sun/fog colour) */
export const SUN_E = 11;
const RG = 6360;
const RT = 6440;
const BR = [5.802e-3, 13.558e-3, 33.1e-3];
const BM = 5.2e-3;
const BMA = 5.8e-3;
const BO = [0.65e-3, 1.881e-3, 0.085e-3];
const G = 0.78;
const MS = 0.055;

export const ATMOSPHERE_GLSL = /* glsl */ `
const float RG = 6360.0, RT = 6440.0;
const vec3 BR = vec3(5.802e-3, 13.558e-3, 33.1e-3);
const float BM = 5.2e-3, BMA = 5.8e-3;
const vec3 BO = vec3(0.65e-3, 1.881e-3, 0.085e-3);
vec3 dens(float h) { return vec3(exp(-h / 8.0), exp(-h / 1.2), max(0.0, 1.0 - abs(h - 25.0) / 15.0)); }
float exitDist(vec3 p, vec3 d) { float b = dot(p, d); return -b + sqrt(max(b * b - dot(p, p) + RT * RT, 0.0)); }
vec3 sunTrans(vec3 p, vec3 s) {
  float b = dot(p, s), q = b * b - dot(p, p) + RG * RG;
  float shadow = b < 0.0 ? 1.0 - smoothstep(-600.0, 0.0, q) : 1.0;
  float L = exitDist(p, s), dt = L / 7.0; vec3 od = vec3(0.0);
  for (int i = 0; i < 7; i++) od += dens(length(p + s * dt * (float(i) + 0.5)) - RG) * dt;
  return exp(-(BR * od.x + BMA * od.y + BO * od.z)) * shadow;
}
vec3 atmosphere(vec3 rd, vec3 sun, out vec3 trans) {
  vec3 p = vec3(0.0, RG + 0.05, 0.0);
  float L = exitDist(p, rd); float mu = dot(rd, sun);
  float pr = 0.0596831 * (1.0 + mu * mu);
  float g = 0.78; float pm = 0.1193662 * (1.0 - g * g) * (1.0 + mu * mu) / ((2.0 + g * g) * pow(1.0 + g * g - 2.0 * g * mu, 1.5));
  // Multiple scattering is fed from high altitude, where low sunlight is still white: keeps twilight blue and pink
  vec3 hi = sunTrans(vec3(0.0, RG + 24.0, 0.0), sun);
  vec3 od = vec3(0.0), sum = vec3(0.0); float t = 0.0;
  for (int i = 0; i < 20; i++) {
    float f1 = float(i + 1) / 20.0; float t1 = L * f1 * f1; float dt = t1 - t; vec3 q = p + rd * (t + dt * 0.5); t = t1;
    vec3 d = dens(max(length(q) - RG, 0.0)); od += d * dt;
    vec3 T = exp(-(BR * od.x + BMA * od.y + BO * od.z)); vec3 sT = sunTrans(q, sun);
    sum += T * dt * (sT * (BR * d.x * pr + BM * d.y * pm) + (BR * d.x + BM * d.y) * ${MS.toFixed(3)} * (sT * 0.45 + 0.55 * hi));
  }
  trans = exp(-(BR * od.x + BMA * od.y + BO * od.z));
  return sum * ${SUN_E.toFixed(1)};
}
`;

type V3 = [number, number, number];
const dens = (h: number): V3 => [Math.exp(-h / 8), Math.exp(-h / 1.2), Math.max(0, 1 - Math.abs(h - 25) / 15)];
const exitDist = (p: V3, d: V3): number => {
  const b = p[0] * d[0] + p[1] * d[1] + p[2] * d[2];
  return -b + Math.sqrt(Math.max(b * b - (p[0] ** 2 + p[1] ** 2 + p[2] ** 2) + RT * RT, 0));
};
const ext = (od: V3, i: number): number => Math.exp(-(BR[i] * od[0] + BMA * od[1] + BO[i] * od[2]));

function sunTransV(p: V3, s: V3): V3 {
  const b = p[0] * s[0] + p[1] * s[1] + p[2] * s[2];
  const q = b * b - (p[0] ** 2 + p[1] ** 2 + p[2] ** 2) + RG * RG;
  const k = Math.min(1, Math.max(0, -q / 600));
  const shadow = b < 0 ? k * k * (3 - 2 * k) : 1;
  const L = exitDist(p, s);
  const dt = L / 7;
  const od: V3 = [0, 0, 0];
  for (let i = 0; i < 7; i++) {
    const t = dt * (i + 0.5);
    const d = dens(Math.hypot(p[0] + s[0] * t, p[1] + s[1] * t, p[2] + s[2] * t) - RG);
    for (let c = 0; c < 3; c++) od[c] += d[c] * dt;
  }
  return [ext(od, 0) * shadow, ext(od, 1) * shadow, ext(od, 2) * shadow];
}

/** Ground-level direct sun transmittance */
export function sunTransmittance(sun: THREE.Vector3, out: THREE.Color): THREE.Color {
  const t = sunTransV([0, RG + 0.05, 0], [sun.x, sun.y, sun.z]);
  return out.setRGB(t[0], t[1], t[2], THREE.LinearSRGBColorSpace);
}

/** Sky radiance in direction rd (mirrors the GLSL version) */
export function skyRadiance(rd: V3, sunV: THREE.Vector3, out: THREE.Color): THREE.Color {
  const s: V3 = [sunV.x, sunV.y, sunV.z];
  const p: V3 = [0, RG + 0.05, 0];
  const L = exitDist(p, rd);
  const mu = rd[0] * s[0] + rd[1] * s[1] + rd[2] * s[2];
  const pr = 0.0596831 * (1 + mu * mu);
  const pm = (0.1193662 * (1 - G * G) * (1 + mu * mu)) / ((2 + G * G) * Math.pow(Math.max(1e-4, 1 + G * G - 2 * G * mu), 1.5));
  const od: V3 = [0, 0, 0];
  const sum: V3 = [0, 0, 0];
  const hi = sunTransV([0, RG + 24, 0], s);
  let t = 0;
  for (let i = 0; i < 20; i++) {
    const f = (i + 1) / 20;
    const t1 = L * f * f;
    const dt = t1 - t;
    const tm = t + dt * 0.5;
    t = t1;
    const q: V3 = [p[0] + rd[0] * tm, p[1] + rd[1] * tm, p[2] + rd[2] * tm];
    const d = dens(Math.max(Math.hypot(q[0], q[1], q[2]) - RG, 0));
    for (let c = 0; c < 3; c++) od[c] += d[c] * dt;
    const sT = sunTransV(q, s);
    for (let c = 0; c < 3; c++) {
      sum[c] += ext(od, c) * dt * (sT[c] * (BR[c] * d[0] * pr + BM * d[1] * pm) + (BR[c] * d[0] + BM * d[1]) * MS * (sT[c] * 0.45 + 0.55 * hi[c]));
    }
  }
  return out.setRGB(sum[0] * SUN_E, sum[1] * SUN_E, sum[2] * SUN_E, THREE.LinearSRGBColorSpace);
}

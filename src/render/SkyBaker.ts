import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { ATMOSPHERE_GLSL, SUN_E } from './atmosphere';
import { quality } from './quality';

/** Tileable Perlin-Worley (R) + detail Worley (G) volume for cloud density */
function buildCloudNoise(): THREE.Data3DTexture {
  const N = 48;
  const data = new Uint8Array(N * N * N * 2);
  const hash = (x: number, y: number, z: number, s: number): number => {
    let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 2147483647) ^ Math.imul(s, 1274126177);
    h = Math.imul(h ^ (h >>> 13), 1103515245);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const mod = (a: number, n: number) => ((a % n) + n) % n;
  const worleyGrid = (freq: number, seed: number) => {
    const pts = new Float32Array(freq ** 3 * 3);
    for (let i = 0, k = 0; k < freq; k++) for (let j = 0; j < freq; j++) for (let x = 0; x < freq; x++, i += 3) {
      pts[i] = hash(x, j, k, seed);
      pts[i + 1] = hash(x, j, k, seed + 1);
      pts[i + 2] = hash(x, j, k, seed + 2);
    }
    return (x: number, y: number, z: number): number => {
      const px = x * freq, py = y * freq, pz = z * freq;
      const ix = Math.floor(px), iy = Math.floor(py), iz = Math.floor(pz);
      let m = 9;
      for (let c = -1; c <= 1; c++) for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
        const o = (mod(iz + c, freq) * freq * freq + mod(iy + b, freq) * freq + mod(ix + a, freq)) * 3;
        const dx = ix + a + pts[o] - px, dy = iy + b + pts[o + 1] - py, dz = iz + c + pts[o + 2] - pz;
        const d = dx * dx + dy * dy + dz * dz;
        if (d < m) m = d;
      }
      return 1 - Math.min(1, Math.sqrt(m));
    };
  };
  const value = (x: number, y: number, z: number, f: number, s: number): number => {
    const px = x * f, py = y * f, pz = z * f;
    const ix = Math.floor(px), iy = Math.floor(py), iz = Math.floor(pz);
    const sm = (t: number) => t * t * (3 - 2 * t);
    const u = sm(px - ix), v = sm(py - iy), w = sm(pz - iz);
    const h = (a: number, b: number, c: number) => hash(mod(ix + a, f), mod(iy + b, f), mod(iz + c, f), s);
    const l = (a: number, b: number, t: number) => a + (b - a) * t;
    return l(l(l(h(0, 0, 0), h(1, 0, 0), u), l(h(0, 1, 0), h(1, 1, 0), u), v), l(l(h(0, 0, 1), h(1, 0, 1), u), l(h(0, 1, 1), h(1, 1, 1), u), v), w);
  };
  const w1 = worleyGrid(4, 11), w2 = worleyGrid(8, 23), w3 = worleyGrid(14, 37);
  for (let i = 0, z = 0; z < N; z++) for (let y = 0; y < N; y++) for (let x = 0; x < N; x++, i += 2) {
    const a = x / N, b = y / N, c = z / N;
    const perlin = value(a, b, c, 4, 1) * 0.55 + value(a, b, c, 8, 2) * 0.29 + value(a, b, c, 16, 3) * 0.16;
    const A = w1(a, b, c), B = w2(a, b, c), C = w3(a, b, c);
    const wf = A * 0.6 + B * 0.28 + C * 0.12;
    data[i] = Math.round(255 * Math.min(1, Math.max(0, perlin * 0.5 + wf * 0.62)));
    data[i + 1] = Math.round(255 * Math.min(1, B * 0.6 + C * 0.45));
  }
  const t = new THREE.Data3DTexture(data, N, N, N);
  t.format = THREE.RGFormat;
  t.type = THREE.UnsignedByteType;
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping;
  t.unpackAlignment = 1;
  t.needsUpdate = true;
  return t;
}

/** Hemisphere <-> disc mapping: uv radius 0 = zenith, ~0.47 = horizon, slightly past horizon at the rim */
export const SKY_MAP_GLSL = /* glsl */ `
vec2 skyUV(vec3 d) { d.y = max(d.y, -0.06); d = normalize(d + vec3(1e-4, 0.0, 0.0)); d.y = max(d.y, -0.5); return d.xz / (1.0 + d.y) * 0.46 + 0.5; }
vec3 skyDir(vec2 uv) { vec2 q = (uv - 0.5) / 0.46; float r2 = dot(q, q); return normalize(vec3(2.0 * q.x, 1.0 - r2, 2.0 * q.y)); }
`;

const BAKE_FRAG = /* glsl */ `
precision highp sampler3D;
varying vec2 vUv;
uniform sampler3D uNoise;
uniform vec3 uSun, uLightDir, uLightCol, uAmbTop, uAmbBot, uNightSky;
uniform float uTime, uSteps;
${ATMOSPHERE_GLSL}
${SKY_MAP_GLSL}
const float C0 = 1.35, C1 = 3.6;
float density(vec3 p, float h, bool fine) {
  vec3 q = p + vec3(uTime * 0.006, 0.0, uTime * 0.0025);
  // Large weather pattern: clusters of fair-weather cumulus with open blue between them
  float cover = texture(uNoise, vec3(q.xz * 0.013, 0.37)).r * 0.62 + texture(uNoise, vec3(q.zx * 0.031 + 0.4, 0.71)).r * 0.38;
  cover = smoothstep(0.44, 0.74, cover);
  if (cover <= 0.0) return 0.0;
  float n = texture(uNoise, q * vec3(0.115, 0.16, 0.115)).r;
  float prof = smoothstep(0.0, 0.10, h) * (1.0 - smoothstep(0.25 + cover * 0.45, 0.5 + cover * 0.5, h));
  float d = n * prof - (1.0 - cover * 0.62);
  d = d + 0.10 * cover;
  if (d <= -0.12) return 0.0;
  if (fine) d -= (1.0 - texture(uNoise, q * 0.62 + vec3(0.0, uTime * 0.004, 0.0)).g) * 0.20 * (1.0 - h * 0.4) - 0.06;
  return clamp(d * 5.5, 0.0, 1.0);
}
float hg(float mu, float g) { return 0.0795775 * (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * mu, 1.5); }
float shell(vec3 rd, float h) { float r = RG + h, b = RG * rd.y; return -b + sqrt(max(b * b + r * r - RG * RG, 0.0)); }
void main() {
  vec3 rd = skyDir(vUv); vec3 rdc = normalize(vec3(rd.x, max(rd.y, 0.004), rd.z));
  vec3 tr; vec3 sky = atmosphere(rdc, uSun, tr) + uNightSky * (1.0 + 1.6 * pow(1.0 - rdc.y, 6.0));
  float mu = dot(rd, uLightDir);

  // High thin cirrus
  vec2 cp = rd.xz / (max(rd.y, 0.0) + 0.16);
  float ci = texture(uNoise, vec3(cp.x * 0.09 + uTime * 0.0006, cp.y * 0.34, 0.2)).r * 0.6 + texture(uNoise, vec3(cp.x * 0.27, cp.y * 0.9, 0.6)).r * 0.4;
  ci = smoothstep(0.52, 0.86, ci) * 0.34 * smoothstep(0.03, 0.3, rd.y);
  sky = mix(sky, uLightCol * (0.09 + 0.55 * hg(mu, 0.75)) + uAmbTop * 1.3, ci);

  float T = 1.0; vec3 col = vec3(0.0); float meanT = 0.0, wsum = 0.0;
  if (rd.y > 0.012) {
    float t0 = shell(rd, C0), t1 = min(shell(rd, C1), t0 + 22.0);
    float n = uSteps * mix(1.5, 1.0, rd.y), dt = (t1 - t0) / n;
    float j = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    float t = t0 + dt * j; float phase = mix(hg(mu, 0.62), hg(mu, -0.18), 0.42) + 0.22 * hg(mu, 0.93);
    for (int i = 0; i < 80; i++) {
      if (t > t1 || T < 0.015) break;
      vec3 p = rd * t; float alt = length(p + vec3(0.0, RG, 0.0)) - RG; float h = clamp((alt - C0) / (C1 - C0), 0.0, 1.0);
      float d = density(p, h, true);
      if (d > 0.003) {
        float od = 0.0, ls = 0.09;
        for (int k = 0; k < 5; k++) { vec3 lp = p + uLightDir * ls; od += density(lp, clamp((lp.y + dot(lp.xz, lp.xz) / 12720.0 - C0) / (C1 - C0), 0.0, 1.0), k < 2) * ls * 0.62; ls *= 1.75; }
        // Beer-Lambert plus two softer octaves approximating multiple scattering
        float beer = exp(-od * 17.0) + 0.42 * exp(-od * 4.6) + 0.17 * exp(-od * 1.25);
        float powder = 1.0 - 0.55 * exp(-d * 5.0);
        vec3 L = uLightCol * beer * powder * (phase * 2.3 + 0.075) + mix(uAmbBot, uAmbTop, 0.25 + 0.75 * h) * (0.55 + 0.45 * h);
        float a = 1.0 - exp(-d * dt * 13.0);
        col += T * a * L; meanT += T * a * t; wsum += T * a; T *= 1.0 - a;
      }
      t += dt;
    }
  }
  float cov = 1.0 - T;
  if (wsum > 0.0) {
    // Aerial perspective: distant clouds dissolve into the horizon haze
    float f = exp(-(meanT / wsum) * 0.032);
    col = mix(sky * cov, col, f);
  }
  gl_FragColor = vec4(sky * T + col, T * (1.0 - ci));
}
`;

const QUAD_VERT = /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

/**
 * Renders atmosphere + raymarched volumetric clouds into a hemisphere map a few tiles per frame,
 * then cross-fades to it, so movie-style clouds cost almost nothing at runtime.
 */
export class SkyBaker {
  readonly uniforms = {
    uSkyA: { value: null as THREE.Texture | null },
    uSkyB: { value: null as THREE.Texture | null },
    uSkyMix: { value: 0 },
  };
  readonly bake = {
    uNoise: { value: null as THREE.Data3DTexture | null },
    uSun: { value: new THREE.Vector3(0, 1, 0) },
    uLightDir: { value: new THREE.Vector3(0, 1, 0) },
    uLightCol: { value: new THREE.Color() },
    uAmbTop: { value: new THREE.Color() },
    uAmbBot: { value: new THREE.Color() },
    uNightSky: { value: new THREE.Color() },
    uTime: { value: 0 },
    uSteps: { value: quality.cloudSteps },
  };
  /** Fired whenever a freshly baked sky has fully faded in */
  onSwapped?: () => void;

  private readonly targets: THREE.WebGLRenderTarget[];
  private readonly quad: FullScreenQuad;
  private readonly tiles = 8;
  private readonly vp = new THREE.Vector4();
  private front = 0;
  private tile = -1;
  private pending = true;
  private fading = false;
  private idle = 0;

  constructor() {
    this.bake.uNoise.value = buildCloudNoise();
    const s = quality.skySize;
    this.targets = [0, 1].map(
      () => new THREE.WebGLRenderTarget(s, s, { type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter })
    );
    this.quad = new FullScreenQuad(new THREE.ShaderMaterial({ uniforms: this.bake, vertexShader: QUAD_VERT, fragmentShader: BAKE_FRAG, depthTest: false, depthWrite: false }));
    this.uniforms.uSkyA.value = this.targets[0].texture;
    this.uniforms.uSkyB.value = this.targets[1].texture;
  }

  markDirty(): void {
    this.pending = true;
  }

  private renderTile(renderer: THREE.WebGLRenderer, target: THREE.WebGLRenderTarget, i: number): void {
    const n = this.tiles;
    const w = Math.ceil(target.width / n);
    target.scissorTest = true;
    target.scissor.set((i % n) * w, Math.floor(i / n) * w, w, w);
    const prev = renderer.getRenderTarget();
    const auto = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setRenderTarget(target);
    this.quad.render(renderer);
    renderer.setRenderTarget(prev);
    renderer.autoClear = auto;
  }

  /** Synchronously bakes the current front map (startup / WebGL context restore) */
  bakeNow(renderer: THREE.WebGLRenderer): void {
    for (let i = 0; i < this.tiles * this.tiles; i++) this.renderTile(renderer, this.targets[this.front], i);
    this.uniforms.uSkyMix.value = this.front;
    this.pending = false;
    this.fading = false;
    this.tile = -1;
    this.onSwapped?.();
  }

  update(renderer: THREE.WebGLRenderer, dt: number): void {
    this.bake.uTime.value += dt;
    if (this.fading) {
      const m = this.uniforms.uSkyMix;
      const goal = this.front;
      const step = dt * 3.2;
      m.value = goal > m.value ? Math.min(goal, m.value + step) : Math.max(goal, m.value - step);
      if (m.value === goal) {
        this.fading = false;
        this.onSwapped?.();
      }
      return;
    }
    if (this.tile < 0) {
      this.idle += dt;
      // Clouds drift slowly: refresh every few seconds even when the sun is static
      if (!this.pending && (quality.level === 'low' || this.idle < 9)) return;
      this.tile = 0;
      this.idle = 0;
      this.fast = this.pending;
      this.pending = false;
    }
    const total = this.tiles * this.tiles;
    const count = this.fast ? 6 : 1;
    for (let k = 0; k < count && this.tile < total; k++) this.renderTile(renderer, this.targets[1 - this.front], this.tile++);
    if (this.tile >= total) {
      this.tile = -1;
      this.front = 1 - this.front;
      this.fading = true;
    }
  }
  private fast = true;

  dispose(): void {
    this.targets.forEach((t) => t.dispose());
    this.bake.uNoise.value?.dispose();
    (this.quad.material as THREE.Material).dispose();
    this.quad.dispose();
  }
}

export { SUN_E };

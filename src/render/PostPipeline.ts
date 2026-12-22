import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { quality } from './quality';

const VERT = /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const DEPTH_GLSL = /* glsl */ `
uniform sampler2D tDepth; uniform float uNear, uFar;
float linZ(vec2 uv) { float z = texture2D(tDepth, uv).x; return uNear * uFar / (uFar - z * (uFar - uNear)); }
`;

const AO_FRAG = /* glsl */ `
varying vec2 vUv; uniform vec2 uTexel, uProj; ${DEPTH_GLSL}
vec3 vp(vec2 uv) { uv = (floor(uv / uTexel) + 0.5) * uTexel; float z = linZ(uv); return vec3((uv * 2.0 - 1.0) * uProj * z, -z); }
void main() {
  vec2 c0 = (floor(gl_FragCoord.xy) * 2.0 + 0.5) * uTexel; // exact depth-texel centre
  float z = linZ(c0);
  if (z > 420.0) { gl_FragColor = vec4(1.0, z, 0.0, 1.0); return; }
  vec3 p = vp(c0);
  vec3 r = vp(c0 + vec2(uTexel.x, 0.0)) - p, l = p - vp(c0 - vec2(uTexel.x, 0.0));
  vec3 u = vp(c0 + vec2(0.0, uTexel.y)) - p, d = p - vp(c0 - vec2(0.0, uTexel.y));
  vec3 n = normalize(cross(abs(r.z) < abs(l.z) ? r : l, abs(u.z) < abs(d.z) ? u : d));
  float a = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) * 6.2831;
  float occ = 0.0; float R = mix(1.3, 4.0, smoothstep(10.0, 120.0, z)); // metres
  vec2 rad = min(vec2(R / z) / uProj * 0.5, vec2(0.12));
  for (int i = 0; i < 11; i++) {
    float f = (float(i) + 0.5) / 11.0; float th = a + float(i) * 2.39996;
    vec3 v = vp(c0 + vec2(cos(th), sin(th)) * rad * sqrt(f) ) - p;
    float vv = dot(v, v), vn = dot(v, n) - 0.012 * z * 0.12 - 0.02;
    occ += max(0.0, vn / sqrt(vv + 1e-4)) * smoothstep(R * R * 1.6, 0.0, vv + 0.0) ;
  }
  float ao = clamp(1.0 - occ / 11.0 * 2.9, 0.0, 1.0);
  gl_FragColor = vec4(mix(ao, 1.0, smoothstep(220.0, 420.0, z)), z, 0.0, 1.0);
}`.replace('smoothstep(R * R * 1.6, 0.0, vv + 0.0)', '(1.0 - smoothstep(0.0, R * R * 1.6, vv))');

const AO_BLUR_FRAG = /* glsl */ `
varying vec2 vUv; uniform sampler2D tAO; uniform vec2 uDir;
void main() {
  vec2 c = texture2D(tAO, vUv).rg; float s = c.r, w = 1.0;
  for (int i = -3; i <= 3; i++) { if (i == 0) continue; vec2 q = texture2D(tAO, vUv + uDir * float(i)).rg; float k = exp(-abs(q.g - c.g) / (c.g * 0.015 + 0.05)) * (1.0 - abs(float(i)) * 0.18); s += q.r * k; w += k; }
  gl_FragColor = vec4(s / w, c.g, 0.0, 1.0);
}`;

const DOWN_FRAG = /* glsl */ `
varying vec2 vUv; uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uFirst;
vec3 S(vec2 o) { vec3 c = texture2D(tSrc, vUv + o * uTexel).rgb; if (any(isnan(c)) || any(isinf(c))) c = vec3(0.0); return uFirst > 0.5 ? min(c, vec3(60.0)) / (1.0 + 0.06 * max(c.r, max(c.g, c.b))) : c; }
void main() {
  vec3 c = S(vec2(0)) * 0.125 + (S(vec2(-1, -1)) + S(vec2(1, -1)) + S(vec2(-1, 1)) + S(vec2(1, 1))) * 0.125
    + (S(vec2(-2, 0)) + S(vec2(2, 0)) + S(vec2(0, -2)) + S(vec2(0, 2))) * 0.0625 + (S(vec2(-2, -2)) + S(vec2(2, -2)) + S(vec2(-2, 2)) + S(vec2(2, 2))) * 0.03125;
  gl_FragColor = vec4(max(c, vec3(0.0)), 1.0);
}`;

const UP_FRAG = /* glsl */ `
varying vec2 vUv; uniform sampler2D tSrc, tBase; uniform vec2 uTexel; uniform float uRadius;
vec3 S(vec2 o) { return texture2D(tSrc, vUv + o * uTexel).rgb; }
void main() {
  vec3 b = (S(vec2(-1, -1)) + S(vec2(1, -1)) + S(vec2(-1, 1)) + S(vec2(1, 1)) + 2.0 * (S(vec2(0, -1)) + S(vec2(0, 1)) + S(vec2(-1, 0)) + S(vec2(1, 0))) + 4.0 * S(vec2(0))) / 16.0;
  gl_FragColor = vec4(mix(texture2D(tBase, vUv).rgb, b, uRadius), 1.0);
}`;

const RAYS_FRAG = /* glsl */ `
varying vec2 vUv; uniform sampler2D tSrc, tDepth; uniform vec2 uSun; uniform float uAspect;
void main() {
  vec2 d = (uSun - vUv) / 26.0; vec2 uv = vUv + d * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  vec3 s = vec3(0.0); float w = 1.0;
  for (int i = 0; i < 26; i++) {
    vec2 q = clamp(uv, 0.001, 0.999); float sky = step(0.99999, texture2D(tDepth, q).x);
    vec2 e = (uv - uSun) * vec2(uAspect, 1.0); s += min(texture2D(tSrc, q).rgb, vec3(12.0)) * sky * w * exp(-dot(e, e) * 9.0); w *= 0.955; uv += d;
  }
  gl_FragColor = vec4(s / 26.0, 1.0);
}`;

const FINAL_FRAG = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tColor, tAO, tBloom, tRays;
uniform vec2 uTexel; uniform float uExposure, uAOOn, uRays, uTime, uNight, uSharp;
// ACES fitted (Stephen Hill)
const mat3 IN = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777);
const mat3 OUT = mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602);
vec3 aces(vec3 c) { c = IN * c; c = (c * (c + 0.0245786) - 0.000090537) / (c * (0.983729 * c + 0.4329510) + 0.238081); return clamp(OUT * c, 0.0, 1.0); }
float h(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
vec3 tap(vec2 uv) { vec3 c = max(texture2D(tColor, uv).rgb, vec3(0.0)); return c / (1.0 + max(c.r, max(c.g, c.b)) * uExposure); }
void main() {
  vec2 c = vUv - 0.5; float r2 = dot(c, c);
  vec3 col = max(texture2D(tColor, vUv).rgb, vec3(0.0)); if (any(isnan(col))) col = vec3(0.0);
  // Tone-weighted unsharp mask: crisp detail without haloing highlights
  vec3 m = col / (1.0 + max(col.r, max(col.g, col.b)) * uExposure);
  vec3 bl = (tap(vUv + vec2(uTexel.x, 0.0)) + tap(vUv - vec2(uTexel.x, 0.0)) + tap(vUv + vec2(0.0, uTexel.y)) + tap(vUv - vec2(0.0, uTexel.y))) * 0.25;
  vec3 k = clamp((m - bl) * uSharp, -0.05, 0.05); col = max(col + k * (1.0 + max(col.r, max(col.g, col.b)) * uExposure), 0.0);
  if (uAOOn > 0.5) { float ao = texture2D(tAO, vUv).r; float lum = dot(col, vec3(0.3, 0.6, 0.1)) * uExposure; col *= mix(ao, 1.0, smoothstep(0.35, 2.5, lum) * 0.6); }
  col = mix(col, texture2D(tBloom, vUv).rgb, mix(0.055, 0.11, uNight));
  col += texture2D(tRays, vUv).rgb * uRays;
  col *= uExposure * 1.75;
  col = aces(col);
  // Vice-style grade: teal shadows, warm highlights, rich but controlled saturation
  float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(vec3(l), col, 1.1);
  col += mix(vec3(-0.006, 0.004, 0.012), vec3(0.016, 0.004, -0.014), smoothstep(0.08, 0.75, l)) * (1.0 - l);
  col *= 1.0 - r2 * 0.42;
  col = clamp(col, 0.0, 1.0);
  col = mix(col * 12.92, 1.055 * pow(col, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, col));
  col += (h(gl_FragCoord.xy + fract(uTime) * 91.7) - 0.5) * 0.017;
  gl_FragColor = vec4(col, 1.0);
}`;

const rt = (samples = 0, depth = false): THREE.WebGLRenderTarget =>
  new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType, samples, depthBuffer: depth, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });

/** HDR frame: MSAA scene -> ambient occlusion -> multi-scale bloom -> god rays -> filmic grade */
export class PostPipeline {
  readonly sceneRT: THREE.WebGLRenderTarget;
  private readonly ao = [rt(), rt()];
  private readonly mips = Array.from({ length: 6 }, () => rt());
  private readonly ups = Array.from({ length: 5 }, () => rt());
  private readonly rays = rt();
  private readonly quad = new FullScreenQuad();
  private readonly mats: Record<string, THREE.ShaderMaterial> = {};
  private readonly sunNdc = new THREE.Vector3();
  private readonly black = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
  private w = 2;
  private h = 2;

  constructor() {
    this.sceneRT = rt(quality.msaa, true);
    const dt = new THREE.DepthTexture(2, 2, THREE.UnsignedIntType);
    this.sceneRT.depthTexture = dt;
    this.black.needsUpdate = true;
    const mk = (fragmentShader: string, uniforms: Record<string, unknown>) =>
      new THREE.ShaderMaterial({
        vertexShader: VERT,
        fragmentShader,
        uniforms: Object.fromEntries(Object.entries(uniforms).map(([k, value]) => [k, { value }])),
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
      });
    this.mats.ao = mk(AO_FRAG, { tDepth: dt, uNear: 1, uFar: 2, uTexel: new THREE.Vector2(), uProj: new THREE.Vector2() });
    this.mats.aoBlur = mk(AO_BLUR_FRAG, { tAO: null, uDir: new THREE.Vector2() });
    this.mats.down = mk(DOWN_FRAG, { tSrc: null, uTexel: new THREE.Vector2(), uFirst: 0 });
    this.mats.up = mk(UP_FRAG, { tSrc: null, tBase: null, uTexel: new THREE.Vector2(), uRadius: 0.6 });
    this.mats.rays = mk(RAYS_FRAG, { tSrc: null, tDepth: dt, uSun: new THREE.Vector2(), uAspect: 1 });
    this.mats.final = mk(FINAL_FRAG, { tColor: this.sceneRT.texture, tAO: this.ao[0].texture, tBloom: null, tRays: this.black, uTexel: new THREE.Vector2(), uExposure: 1, uAOOn: quality.ao ? 1 : 0, uRays: 0, uTime: 0, uNight: 0, uSharp: 0.55 });
  }

  setSize(w: number, h: number): void {
    this.w = Math.max(2, Math.floor(w));
    this.h = Math.max(2, Math.floor(h));
    this.sceneRT.setSize(this.w, this.h);
    const hw = Math.ceil(this.w / 2), hh = Math.ceil(this.h / 2);
    this.ao.forEach((t) => t.setSize(hw, hh));
    this.rays.setSize(Math.ceil(hw / 2), Math.ceil(hh / 2));
    this.mips.forEach((t, i) => t.setSize(Math.max(2, this.w >> (i + 1)), Math.max(2, this.h >> (i + 1))));
    this.ups.forEach((t, i) => t.setSize(this.mips[i].width, this.mips[i].height));
  }

  private pass(renderer: THREE.WebGLRenderer, mat: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget | null): void {
    this.quad.material = mat;
    renderer.setRenderTarget(target);
    this.quad.render(renderer);
  }

  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, env: { sunDir: THREE.Vector3; exposure: number; night: number; time: number }): void {
    renderer.setRenderTarget(this.sceneRT);
    renderer.render(scene, camera);
    const auto = renderer.shadowMap.autoUpdate;
    const m = this.mats;

    if (quality.ao) {
      const u = m.ao.uniforms;
      u.uNear.value = camera.near;
      u.uFar.value = camera.far;
      const t = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
      u.uProj.value.set(t * camera.aspect, t);
      u.uTexel.value.set(1 / this.w, 1 / this.h);
      this.pass(renderer, m.ao, this.ao[0]);
      const b = m.aoBlur.uniforms;
      b.tAO.value = this.ao[0].texture;
      b.uDir.value.set(1 / this.ao[0].width, 0);
      this.pass(renderer, m.aoBlur, this.ao[1]);
      b.tAO.value = this.ao[1].texture;
      b.uDir.value.set(0, 1 / this.ao[0].height);
      this.pass(renderer, m.aoBlur, this.ao[0]);
    }

    let src: THREE.WebGLRenderTarget = this.sceneRT;
    for (let i = 0; i < this.mips.length; i++) {
      m.down.uniforms.tSrc.value = src.texture;
      m.down.uniforms.uTexel.value.set(1 / src.width, 1 / src.height);
      m.down.uniforms.uFirst.value = i === 0 ? 1 : 0;
      this.pass(renderer, m.down, this.mips[i]);
      src = this.mips[i];
    }
    for (let i = this.ups.length - 1; i >= 0; i--) {
      m.up.uniforms.tSrc.value = src.texture;
      m.up.uniforms.tBase.value = this.mips[i].texture;
      m.up.uniforms.uTexel.value.set(1 / src.width, 1 / src.height);
      this.pass(renderer, m.up, this.ups[i]);
      src = this.ups[i];
    }

    // Crepuscular rays only when the sun is in or near frame
    const s = this.sunNdc.copy(env.sunDir).multiplyScalar(1000).add(camera.position).project(camera);
    const facing = camera.getWorldDirection(new THREE.Vector3()).dot(env.sunDir);
    const edge = Math.max(Math.abs(s.x), Math.abs(s.y));
    const strength = facing > 0.2 && env.sunDir.y > -0.03 && quality.level !== 'low' ? THREE.MathUtils.clamp((1.7 - edge) / 0.7, 0, 1) : 0;
    const f = m.final.uniforms;
    if (strength > 0.01) {
      m.rays.uniforms.tSrc.value = this.mips[0].texture;
      m.rays.uniforms.uSun.value.set(s.x * 0.5 + 0.5, s.y * 0.5 + 0.5);
      m.rays.uniforms.uAspect.value = camera.aspect;
      this.pass(renderer, m.rays, this.rays);
      f.tRays.value = this.rays.texture;
    }
    f.uRays.value = strength * 0.2;
    f.tBloom.value = this.ups[0].texture;
    f.uTexel.value.set(1 / this.w, 1 / this.h);
    f.uExposure.value = env.exposure;
    f.uTime.value = env.time;
    f.uNight.value = env.night;
    this.pass(renderer, m.final, null);
    renderer.shadowMap.autoUpdate = auto;
  }

  dispose(): void {
    [this.sceneRT, ...this.ao, ...this.mips, ...this.ups, this.rays].forEach((t) => t.dispose());
    Object.values(this.mats).forEach((x) => x.dispose());
    this.quad.dispose();
    this.black.dispose();
  }
}

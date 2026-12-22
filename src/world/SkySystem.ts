import * as THREE from 'three';
import { SUN_E, skyRadiance, sunTransmittance } from '../render/atmosphere';
import { FOG_GLSL, sharedUniforms } from '../render/shaderPatches';
import { SKY_MAP_GLSL, SkyBaker } from '../render/SkyBaker';
import { quality } from '../render/quality';

export interface SkyLightingState {
  sunDir: THREE.Vector3;
  /** Direction of the dominant light (sun by day, moon by night) */
  lightDir: THREE.Vector3;
  lightColor: THREE.Color;
  zenithColor: THREE.Color;
  horizonColor: THREE.Color;
  fogColor: THREE.Color;
  sunColor: THREE.Color;
  nightFactor: number;
  timeOfDay: number;
  exposure: number;
}

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/** Sun movement (about half an hour) beyond which the sky is re-baked in one go instead of tile by tile */
const SUN_JUMP = 0.15;

const SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.0);
  gl_Position = p.xyww;
}`;

const SKY_FRAG = /* glsl */ `
varying vec3 vDir;
uniform sampler2D uSkyA, uSkyB;
uniform float uSkyMix, uNight, uTime, uEnv, uCityGlow;
uniform vec3 uSunDir, uMoonDir, uSunDisk, uFogCol, uGround;
${FOG_GLSL}
${SKY_MAP_GLSL}
float h21(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
void main() {
  vec3 d = normalize(vDir);
  vec2 uv = skyUV(d);
  // Small tent filter hides the per-texel march jitter along cloud edges
  vec2 tx = 1.1 / vec2(textureSize(uSkyA, 0)); vec4 s = vec4(0.0);
  for (int i = 0; i < 9; i++) { vec2 o = vec2(float(i % 3) - 1.0, float(i / 3) - 1.0); float w = (2.0 - abs(o.x)) * (2.0 - abs(o.y)) / 16.0; s += mix(texture2D(uSkyA, uv + o * tx), texture2D(uSkyB, uv + o * tx), uSkyMix) * w; }
  vec3 col = s.rgb;
  if (uEnv < 0.5) {
    float c = dot(d, uSunDir);
    float disk = smoothstep(0.999955, 0.999972, c);
    col += uSunDisk * s.a * disk * smoothstep(-0.02, 0.01, d.y);
    if (uNight > 0.02 && d.y > 0.0) {
      // Stars live on a cube-mapped grid so they stay round and evenly sized
      vec3 a = abs(d); vec2 g; float f;
      if (a.x > a.y && a.x > a.z) { g = d.yz / a.x; f = 1.0; } else if (a.y > a.z) { g = d.xz / a.y; f = 2.0; } else { g = d.xy / a.z; f = 3.0; }
      g = g * 150.0 + f * 517.0; vec2 id = floor(g); float r = h21(id);
      vec2 o = vec2(h21(id + 3.1), h21(id + 7.7)) * 0.6 + 0.2;
      float star = smoothstep(0.16, 0.0, length(fract(g) - o)) * step(0.965, r) * pow(h21(id + 1.3), 5.0);
      col += vec3(0.85, 0.92, 1.0) * star * (0.75 + 0.25 * sin(uTime * 3.0 + r * 900.0)) * 0.9 * uNight * s.a * smoothstep(0.02, 0.35, d.y);
      float mc = dot(d, uMoonDir);
      float md = smoothstep(0.99988, 0.99991, mc);
      vec3 mp = d - uMoonDir * mc;
      float maria = 0.72 + 0.28 * smoothstep(-0.4, 0.5, sin(mp.x * 420.0 + 1.0) * sin(mp.y * 380.0) + sin(mp.z * 500.0) * 0.5);
      col += vec3(1.0, 0.96, 0.88) * (md * maria * 2.6 + pow(max(mc, 0.0), 900.0) * 0.05) * s.a * uNight;
    }
  }
  // Sodium/LED light dome over the city
  col += vec3(1.0, 0.62, 0.32) * uCityGlow * exp(-max(d.y, 0.0) * 9.0);
  float hz = 1.0 - smoothstep(-0.005, 0.055, d.y);
  col = mix(col, dnFogColor(d, uFogCol), hz * 0.92);
  if (uEnv > 0.5) col = mix(col, uGround, smoothstep(0.0, -0.12, d.y));
  if (any(isnan(col))) col = uFogCol; // one bad texel would poison every blurred environment level
  gl_FragColor = vec4(clamp(col, 0.0, uEnv > 0.5 ? 60.0 : 4000.0), 1.0);
}`.replace('smoothstep(0.0, -0.12, d.y)', '1.0 - smoothstep(-0.12, 0.0, d.y)').replace('smoothstep(0.16, 0.0, length(fract(g) - o))', '(1.0 - smoothstep(0.0, 0.16, length(fract(g) - o)))');

export class SkySystem {
  readonly skyMesh: THREE.Mesh;
  readonly sunLight: THREE.DirectionalLight;
  readonly fog: THREE.FogExp2;
  readonly baker = new SkyBaker();

  private readonly cascades: THREE.DirectionalLight[] = [];
  private readonly cascadeHalf = [38, 190, 1500];
  private readonly cascadeCenters: THREE.Vector3[] = [];
  private readonly uniforms: Record<string, THREE.IUniform>;
  private readonly scene: THREE.Scene;
  private readonly envScene = new THREE.Scene();
  private readonly envMat: THREE.ShaderMaterial;
  private pmrem: THREE.PMREMGenerator | null = null;
  private envRT: THREE.WebGLRenderTarget | null = null;
  private envDirty = true;
  private jumped = false;
  private cascadesDirty = true;
  private frame = 0;
  private timeOfDay = 16.2;
  private elapsed = 0;
  private bakedSun = new THREE.Vector3(9, 9, 9);

  readonly state: SkyLightingState = {
    sunDir: new THREE.Vector3(0, 1, 0),
    lightDir: new THREE.Vector3(0, 1, 0),
    lightColor: new THREE.Color(),
    zenithColor: new THREE.Color(),
    horizonColor: new THREE.Color(),
    fogColor: new THREE.Color(),
    sunColor: new THREE.Color(),
    nightFactor: 0,
    timeOfDay: 16.2,
    exposure: 1,
  };

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.uniforms = {
      ...this.baker.uniforms,
      ...sharedUniforms,
      uSunDir: { value: this.state.sunDir },
      uMoonDir: { value: new THREE.Vector3() },
      uSunDisk: { value: new THREE.Color() },
      uFogCol: { value: this.state.fogColor },
      uGround: { value: new THREE.Color() },
      uNight: { value: 0 },
      uCityGlow: { value: 0 },
      uTime: { value: 0 },
      uEnv: { value: 0 },
    };
    const mk = (env: number) =>
      new THREE.ShaderMaterial({
        vertexShader: SKY_VERT,
        fragmentShader: SKY_FRAG,
        uniforms: { ...this.uniforms, uEnv: { value: env } },
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
      });
    const geo = new THREE.SphereGeometry(10, 48, 32);
    this.skyMesh = new THREE.Mesh(geo, mk(0));
    this.skyMesh.frustumCulled = false;
    this.skyMesh.name = 'SkyDome';
    // Drawn after opaque geometry so early-z skips hidden sky pixels
    this.skyMesh.renderOrder = 1;
    scene.add(this.skyMesh);
    this.envMat = mk(1);
    this.envMat.depthTest = false;
    const envMesh = new THREE.Mesh(geo, this.envMat);
    envMesh.frustumCulled = false;
    this.envScene.add(envMesh);

    this.fog = new THREE.FogExp2(0xffffff, 0.0001);
    scene.fog = this.fog;

    const sizes = [1, 1, 1];
    for (let i = 0; i < quality.cascades; i++) {
      const l = new THREE.DirectionalLight(0xffffff, i === 0 ? 1 : 0.0001);
      l.castShadow = true;
      l.shadow.mapSize.setScalar(Math.round(quality.shadowSize * sizes[i]));
      const h = this.cascadeHalf[i];
      const cam = l.shadow.camera;
      cam.left = cam.bottom = -h;
      cam.right = cam.top = h;
      cam.near = 1;
      cam.far = i === 2 ? 5200 : 1700;
      l.shadow.bias = i === 0 ? -0.00025 : i === 1 ? -0.0005 : -0.0009;
      l.shadow.normalBias = i === 0 ? 0.035 : i === 1 ? 0.16 : 1.4;
      l.name = `SunCascade${i}`;
      this.cascades.push(l);
      this.cascadeCenters.push(new THREE.Vector3(1e9, 0, 0));
      scene.add(l, l.target);
    }
    this.sunLight = this.cascades[0];
    this.baker.onSwapped = () => (this.envDirty = true);
    this.applyTimeLighting();
  }

  getTimeOfDay(): number {
    return this.timeOfDay;
  }

  setTimeOfDay(hours: number): void {
    this.timeOfDay = ((hours % 24) + 24) % 24;
    this.state.timeOfDay = this.timeOfDay;
    this.applyTimeLighting();
  }

  getNightFactor(): number {
    return this.state.nightFactor;
  }

  private applyTimeLighting(): void {
    const h = this.timeOfDay;
    const st = this.state;
    // 06:00 East (+X), 12:00 overhead (slightly South at 16°N), 18:00 West (-X)
    const a = ((h - 6) / 12) * Math.PI;
    st.sunDir.set(Math.cos(a), Math.sin(a), 0.26).normalize();
    const el = st.sunDir.y;
    const night = 1 - smoothstep(-0.13, 0.07, el);
    st.nightFactor = night;

    const moon = this.uniforms.uMoonDir.value as THREE.Vector3;
    moon.set(-Math.cos(a) * 0.72 + 0.3, Math.max(0.5, -Math.sin(a) * 0.8), 0.42).normalize();

    sunTransmittance(st.sunDir, st.sunColor);
    const sunE = SUN_E * smoothstep(-0.03, 0.03, el);
    const useMoon = el < -0.035;
    st.lightDir.copy(useMoon ? moon : st.sunDir);
    if (useMoon) {
      const m = 0.2 * smoothstep(0.035, 0.16, -el);
      st.lightColor.setRGB(0.62 * m, 0.76 * m, 1.0 * m);
    } else {
      // Low sun keeps a touch of white so golden hour stays filmic rather than pure orange
      const lum = st.sunColor.r * 0.4 + st.sunColor.g * 0.6;
      st.lightColor.setRGB(st.sunColor.r * 0.92 + lum * 0.08, st.sunColor.g * 0.86 + lum * 0.14, st.sunColor.b * 0.8 + lum * 0.2).multiplyScalar(sunE);
    }

    // Haze colour straight from the scattering model: base away from the sun + extra towards it
    const hz = Math.hypot(st.sunDir.x, st.sunDir.z) || 1;
    const sx = st.sunDir.x / hz, sz = st.sunDir.z / hz;
    const e = 0.045;
    const away = new THREE.Color(), side = new THREE.Color(), toward = new THREE.Color();
    skyRadiance([-sx, e, -sz], st.sunDir, away);
    skyRadiance([sz, e, -sx], st.sunDir, side);
    const tw = new THREE.Vector3(sx * 0.94, e + 0.08, sz * 0.94 + 0.33).normalize(); // slightly off the disc; must stay unit length
    skyRadiance([tw.x, tw.y, tw.z], st.sunDir, toward);
    skyRadiance([0, 1, 0], st.sunDir, st.zenithColor);
    const base = away.lerp(side, 0.5).multiplyScalar(0.92);
    const nightHaze = new THREE.Color(0.012, 0.017, 0.032).multiplyScalar(night);
    base.add(nightHaze);
    st.fogColor.copy(base);
    st.horizonColor.copy(base);
    this.fog.color.copy(base);
    const fs = sharedUniforms.uFogSunCol.value;
    const glow = 0.5;
    fs.x = Math.max(0, toward.r - base.r) * glow;
    fs.y = Math.max(0, toward.g - base.g) * glow;
    fs.z = Math.max(0, toward.b - base.b) * glow;
    Object.assign(sharedUniforms.uFogSunDir.value, { x: st.sunDir.x, y: st.sunDir.y, z: st.sunDir.z });
    const golden = Math.exp(-Math.pow((el - 0.12) / 0.2, 2));
    sharedUniforms.uFogParams.value.x = 0.000085 + golden * 0.00007;
    sharedUniforms.uFogParams.value.w = 0.55 * smoothstep(0.1, 0.4, el);
    this.scene.background = null;

    const u = this.uniforms;
    u.uNight.value = night;
    u.uCityGlow.value = 0.022 * night;
    (u.uSunDisk.value as THREE.Color).copy(st.sunColor).multiplyScalar(420);

    // Mean ground bounce for image-based lighting
    const sunUp = Math.max(0, st.lightDir.y);
    (u.uGround.value as THREE.Color).setRGB(
      0.17 * ((st.lightColor.r * sunUp) / Math.PI + st.zenithColor.r) + 0.012 * night,
      0.155 * ((st.lightColor.g * sunUp) / Math.PI + st.zenithColor.g) + 0.009 * night,
      0.13 * ((st.lightColor.b * sunUp) / Math.PI + st.zenithColor.b) + 0.006 * night
    );

    // Filmic eye adaptation: open up at dusk/night while keeping night readable but dark
    st.exposure = THREE.MathUtils.lerp(0.36, 1.12, 1 - smoothstep(0.02, 0.42, el)) * (1 + 2.5 * night);

    this.cascades[0].color.setRGB(st.lightColor.r, st.lightColor.g, st.lightColor.b);
    this.cascades[0].intensity = 1;

    const b = this.baker.bake;
    b.uSun.value.copy(st.sunDir);
    b.uLightDir.value.copy(st.lightDir);
    // Clouds sit above ground haze and catch the sun a little longer than the street does
    b.uLightCol.value.copy(st.lightColor);
    if (!useMoon) b.uLightCol.value.add(new THREE.Color(0.5, 0.2, 0.09).multiplyScalar(2.2 * Math.exp(-Math.pow((el - 0.02) / 0.09, 2))));
    b.uAmbTop.value.copy(st.zenithColor).lerp(base, 0.35).multiplyScalar(0.9).addScalar(0.004 * night);
    b.uAmbBot.value.copy(u.uGround.value as THREE.Color).lerp(base, 0.45).multiplyScalar(0.8);
    b.uAmbBot.value.add(new THREE.Color(0.03, 0.018, 0.009).multiplyScalar(night));
    b.uNightSky.value.setRGB(0.0042, 0.0072, 0.0155).multiplyScalar(night);
    const moved = this.bakedSun.distanceTo(st.sunDir);
    if (moved > 0.002) {
      if (moved > SUN_JUMP) this.jumped = true;
      this.bakedSun.copy(st.sunDir);
      this.baker.markDirty();
      this.cascadesDirty = true;
    }
  }

  /** GPU-side work: sky bake tiles + environment map refresh. Must run outside the main render. */
  prerender(renderer: THREE.WebGLRenderer, dt: number, immediate = false): void {
    // Exposure and lights follow the clock at once, so after a jump the old sky would glare until the tiles caught up
    immediate ||= this.jumped;
    this.jumped = false;
    if (immediate) this.baker.bakeNow(renderer);
    else this.baker.update(renderer, dt);
    if (this.envDirty || immediate) {
      this.envDirty = false;
      this.pmrem ??= new THREE.PMREMGenerator(renderer);
      const next = this.pmrem.fromScene(this.envScene, 0, 0.1, 100);
      this.scene.environment = next.texture;
      this.scene.environmentIntensity = 1.5;
      this.envRT?.dispose();
      this.envRT = next;
    }
  }

  /** WebGL context was restored: every GPU-baked map must be rebuilt */
  handleContextRestored(): void {
    this.pmrem = null;
    this.envRT = null;
    this.envDirty = true;
    this.cascadesDirty = true;
  }

  update(dt: number, cameraPos: THREE.Vector3, viewDir: THREE.Vector3): void {
    this.elapsed += dt;
    this.frame++;
    this.uniforms.uTime.value = this.elapsed;
    sharedUniforms.uFogParams.value.z = this.elapsed;

    const dir = this.state.lightDir;
    for (let i = 0; i < this.cascades.length; i++) {
      const l = this.cascades[i];
      const half = this.cascadeHalf[i];
      const c = this.cascadeCenters[i];
      // Centre each cascade ahead of the camera so resolution is spent on what is visible
      const tx = cameraPos.x + viewDir.x * half * 0.68;
      const ty = Math.max(0, cameraPos.y + viewDir.y * half * 0.68);
      const tz = cameraPos.z + viewDir.z * half * 0.68;
      // Far cascades only re-render when the view has moved noticeably
      const moved = Math.hypot(tx - c.x, tz - c.z);
      const refresh = i === 0 || this.cascadesDirty || moved > half * (i === 1 ? 0.12 : 0.18) || (i === 1 && this.frame % 3 === 0);
      l.shadow.autoUpdate = false;
      l.shadow.needsUpdate = refresh;
      if (!refresh) continue;
      c.set(tx, ty, tz);
      const dist = i === 2 ? 2600 : 850;
      // Snap to shadow texels in light space to stop edges crawling
      const texel = (half * 2) / l.shadow.mapSize.x;
      const right = new THREE.Vector3(0, 1, 0).cross(dir).normalize();
      const up = dir.clone().cross(right).normalize();
      const r = Math.round(c.dot(right) / texel) * texel - c.dot(right);
      const uu = Math.round(c.dot(up) / texel) * texel - c.dot(up);
      const p = c.clone().addScaledVector(right, r).addScaledVector(up, uu);
      l.target.position.copy(p);
      l.position.copy(p).addScaledVector(dir, dist);
      l.target.updateMatrixWorld();
      l.updateMatrixWorld();
    }
    this.cascadesDirty = false;
  }

  dispose(): void {
    this.skyMesh.geometry.dispose();
    (this.skyMesh.material as THREE.Material).dispose();
    this.envMat.dispose();
    this.envRT?.dispose();
    this.pmrem?.dispose();
    this.baker.dispose();
    this.cascades.forEach((l) => l.shadow.dispose());
  }
}

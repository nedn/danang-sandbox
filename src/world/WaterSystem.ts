import * as THREE from 'three';
import type { TerrainMeta, WaterData, WaterPolygon } from '../core/types';
import { pointInRing, type TerrainSystem } from './TerrainSystem';
import type { SkySystem } from './SkySystem';
import { FOG_GLSL, NOISE_GLSL, sharedUniforms } from '../render/shaderPatches';
import { SKY_MAP_GLSL } from '../render/SkyBaker';
import { quality } from '../render/quality';
import { PASS, type SceneCuller } from '../render/SceneCuller';

const WATER_VERT = /* glsl */ `
varying vec3 vW; varying vec4 vRefl;
uniform mat4 uReflMat;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vW = wp.xyz; vRefl = uReflMat * wp;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const WATER_FRAG = /* glsl */ `#define DN_NOISE_TEX
varying vec3 vW; varying vec4 vRefl;
uniform float uTime, uNight, uReflOn; uniform vec3 uLightDir, uLightCol, uFogCol, uAmb; uniform vec4 uBox;
uniform sampler2D uHeightTex, uWaves, uRefl, uSkyA, uSkyB; uniform float uSkyMix;
${FOG_GLSL}
${NOISE_GLSL}
${SKY_MAP_GLSL}
vec2 wv(vec2 p, vec2 d, float s, float v) { return texture2D(uWaves, p / s + d * uTime * v / s).xy * 2.0 - 1.0; }
void main() {
  vec3 toC = cameraPosition - vW; float dist = length(toC); vec3 V = toC / dist;
  vec2 hUV = (vW.xz - uBox.xy) * uBox.zw; float th = -12.0;
  if (hUV.x > 0.0 && hUV.x < 1.0 && hUV.y > 0.0 && hUV.y < 1.0) th = texture2D(uHeightTex, hUV).r * 16.0 - 12.0;
  float depth = max(0.0, -th);
  if (th > 1.2) discard;
  // Open sea swells, sheltered river chop
  float river = smoothstep(1500.0, 1100.0, abs(vW.x - 60.0)) ;
  float rough = mix(1.0, 0.42, river) * mix(0.35, 1.0, smoothstep(0.0, 3.5, depth));
  float gust = 0.55 + 0.9 * dnFbm(vW.xz * 0.004 + uTime * 0.012);
  vec2 p = vW.xz; vec2 n = vec2(0.0);
  float f1 = 1.0 - smoothstep(60.0, 420.0, dist), f2 = 1.0 - smoothstep(300.0, 2200.0, dist), f3 = 1.0 - smoothstep(1500.0, 9000.0, dist);
  n += (wv(p, vec2(0.8, 0.6), 7.3, 1.1) + wv(p.yx, vec2(-0.7, 0.5), 4.1, 0.8)) * 0.055 * f1 * gust;
  n += (wv(p, vec2(-0.6, 0.8), 31.0, 2.2) + wv(p.yx * vec2(1.0, -1.0), vec2(0.9, 0.2), 19.0, 1.7)) * 0.075 * f2 * gust;
  // Rotated and warped so repeats never line up into rows towards the horizon
  vec2 pw = p + vec2(dnNoise(p * 0.0042), dnNoise(p.yx * 0.0037 + 8.0)) * 150.0;
  n += (wv(mat2(0.83, 0.56, -0.56, 0.83) * pw, vec2(1.0, 0.3), 163.0, 4.5) + wv(mat2(0.36, -0.93, 0.93, 0.36) * pw, vec2(0.2, 0.9), 97.0, 3.6)) * 0.065 * f3;
  n *= rough;
  vec3 N = normalize(vec3(-n.x, 1.0, -n.y));
  float nv = max(dot(N, V), 0.02);
  float F = 0.02 + 0.98 * pow(1.0 - nv, 5.0); F = mix(F, F * 0.72, smoothstep(200.0, 4000.0, dist)); // micro-waves reduce grazing reflectance

  vec3 R = reflect(-V, N); R.y = abs(R.y) + 0.015; R = normalize(R);
  vec2 suv = skyUV(R); vec3 sky = mix(texture2D(uSkyA, suv).rgb, texture2D(uSkyB, suv).rgb, uSkyMix);
  sky = mix(sky, dnFogColor(R, uFogCol), (1.0 - smoothstep(0.0, 0.09, R.y)) * 0.8);
  vec3 refl = sky;
  if (uReflOn > 0.0) {
    vec2 off = n * vec2(0.55, 1.1) * mix(1.0, 0.35, smoothstep(50.0, 900.0, dist));
    vec2 ruv = vRefl.xy / vRefl.w + off * 0.22; vec4 rc = vec4(0.0); float wsum = 0.0;
    // Vertical smear mimics how ripples stretch reflections toward the viewer
    float st = 0.004 + 0.016 * rough;
    for (int i = -2; i <= 2; i++) { float w = 1.0 - abs(float(i)) * 0.28; rc += texture2D(uRefl, clamp(ruv + vec2(0.0, float(i) * st), 0.002, 0.998)) * w; wsum += w; }
    rc /= wsum; refl = mix(sky, rc.rgb / max(rc.a, 1e-3), clamp(rc.a, 0.0, 1.0) * uReflOn);
  }

  // Light absorbed through the water column: pale sand -> turquoise -> deep blue; the Han carries green silt
  vec3 absorb = mix(vec3(0.50, 0.115, 0.082), vec3(0.62, 0.30, 0.42), river);
  vec3 bed = vec3(0.50, 0.43, 0.31) * mix(1.0, 0.5, river);
  vec3 scatter = mix(vec3(0.008, 0.062, 0.082), vec3(0.030, 0.062, 0.045), river);
  vec3 irr = uLightCol * max(uLightDir.y, 0.0) / 3.1416 + uAmb;
  float path = depth * (1.0 + 0.7 / max(V.y, 0.25)); vec3 tr = exp(-absorb * path);
  float caust = pow(max(0.0, 1.0 - abs(wv(p, vec2(0.5, 0.4), 5.0, 0.5).x + wv(p.yx, vec2(-0.5, 0.3), 3.7, 0.5).y) * 1.6), 3.0) * exp(-depth * 0.8) * f1;
  vec3 body = irr * (bed * tr * (1.0 + caust * 0.9) + scatter * (1.0 - tr));
  body += uLightCol * vec3(0.0, 0.055, 0.05) * pow(max(dot(V, -vec3(uLightDir.x, 0.0, uLightDir.z)), 0.0), 3.0) * max(n.x + n.y, 0.0) * 2.0; // back-lit crests
  vec3 col = mix(body, refl, F);

  // Sun/moon glitter: GGX with footprint-dependent roughness so it stays stable into the distance
  vec3 Hh = normalize(uLightDir + V); float nh = max(dot(N, Hh), 0.0); float a = mix(0.075, 0.24, smoothstep(20.0, 1800.0, dist)); a *= mix(0.75, 1.0, rough); float a2 = a * a;
  float dn = nh * nh * (a2 - 1.0) + 1.0; float D = a2 / (3.1416 * dn * dn); float fs = 0.02 + 0.98 * pow(1.0 - max(dot(V, Hh), 0.0), 5.0);
  float spark = mix(1.0, 0.35 + 1.9 * smoothstep(0.62, 0.95, dnNoise(p * 1.4 + n * 14.0 + uTime * 0.9)), f1);
  col += uLightCol * min(D, 60.0) * fs * 0.25 / max(nv, 0.12) * smoothstep(0.0, 0.06, uLightDir.y) * spark * dnCloudShadow(vW.xz);

  // Rolling surf: wave sets advance up the beach and leave a lacy residue
  float sea = smoothstep(1500.0, 1900.0, vW.x);
  float fn = dnFbm(p * 0.35 + vec2(uTime * 0.10, 0.0)), fw = dnFbm(p * 0.018); float lace = smoothstep(0.42, 0.66, dnFbm(p * 1.3 + fn * 2.0 - uTime * 0.05));
  float ph = depth * 1.9 + fw * 7.0 + uTime * 0.55; float set = pow(0.5 + 0.5 * sin(ph), 7.0);
  float surf = set * smoothstep(3.6, 1.0, depth) * smoothstep(0.02, 0.5, depth) * sea;
  float edge = smoothstep(0.42, 0.03, depth) * mix(0.35, 1.0, sea);
  float foam = clamp(surf * (0.45 + 0.75 * fn) * (0.55 + 0.6 * lace) + edge * lace * 0.85 + smoothstep(2.4, 0.2, depth) * lace * 0.22 * sea, 0.0, 1.0);
  foam *= 1.0 - smoothstep(2500.0, 7000.0, dist) * 0.6;
  col = mix(col, irr * 0.86 * (0.8 + 0.2 * lace), foam);

  float al = smoothstep(0.0, 0.22, depth + foam * 0.12);
  col = mix(col, dnFogColor(-V, uFogCol), dnFogAmount(-toC));
  gl_FragColor = vec4(col, al);
}
`
  .replace('smoothstep(1500.0, 1100.0, abs(vW.x - 60.0))', '(1.0 - smoothstep(1100.0, 1500.0, abs(vW.x - 60.0)))')
  .replace('smoothstep(3.6, 1.0, depth)', '(1.0 - smoothstep(1.0, 3.6, depth))')
  .replace('smoothstep(0.42, 0.03, depth)', '(1.0 - smoothstep(0.03, 0.42, depth))')
  .replace('smoothstep(2.4, 0.2, depth)', '(1.0 - smoothstep(0.2, 2.4, depth))');

/** Tileable ripple normals synthesised from a wind-aligned spectrum of integer-frequency waves */
function buildWaveNormals(): THREE.DataTexture {
  const N = 256;
  const h = new Float32Array(N * N);
  let seed = 9;
  const rnd = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const tab = new Float32Array(N);
  for (let i = 0; i < N; i++) tab[i] = Math.sin((i / N) * Math.PI * 2);
  for (let k = 0; k < 90; k++) {
    const mag = 1.5 + Math.pow(rnd(), 1.6) * 24;
    const ang = (rnd() - 0.5) * 2.6 + 0.5;
    const fx = Math.round(Math.cos(ang) * mag), fy = Math.round(Math.sin(ang) * mag);
    const m = Math.hypot(fx, fy);
    if (m < 1) continue;
    const amp = Math.pow(m, -1.35);
    const ph = Math.floor(rnd() * N);
    for (let y = 0, i = 0; y < N; y++) for (let x = 0; x < N; x++, i++) {
      const s = tab[(((fx * x + fy * y + ph) % N) + N) % N];
      h[i] += amp * (1 - Math.abs(s) * 1.1); // sharpened crests
    }
  }
  const d = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const gx = h[y * N + ((x + 1) % N)] - h[y * N + ((x + N - 1) % N)];
    const gy = h[((y + 1) % N) * N + x] - h[((y + N - 1) % N) * N + x];
    const o = (y * N + x) * 4;
    d[o] = Math.max(0, Math.min(255, 127.5 + gx * 190));
    d[o + 1] = Math.max(0, Math.min(255, 127.5 + gy * 190));
    d[o + 2] = 255;
    d[o + 3] = 255;
  }
  const t = new THREE.DataTexture(d, N, N);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.anisotropy = quality.anisotropy;
  t.needsUpdate = true;
  return t;
}

interface IndexedPoly {
  poly: WaterPolygon;
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

export class WaterSystem {
  readonly mesh: THREE.Mesh;
  private readonly uniforms: Record<string, THREE.IUniform>;
  private readonly elevatedLakesGroup: THREE.Group;
  private readonly waterPolys: IndexedPoly[];
  private readonly terrain: TerrainSystem;
  private readonly meta: TerrainMeta;
  private readonly reflRT: THREE.WebGLRenderTarget;
  private readonly reflCam = new THREE.PerspectiveCamera();
  private readonly clip = new THREE.Plane();
  private elapsed = 0;

  constructor(
    scene: THREE.Scene,
    terrain: TerrainSystem,
    waterData: WaterData,
    sky: SkySystem
  ) {
    this.terrain = terrain;
    this.meta = terrain.meta;

    // Pre-index water polygons for fast isWater(x, z) checks
    this.waterPolys = waterData.polygons
      .filter((p) => p.outer.length >= 3)
      .map((poly) => {
        let x0 = Infinity;
        let x1 = -Infinity;
        let z0 = Infinity;
        let z1 = -Infinity;
        for (const [px, pz] of poly.outer) {
          if (px < x0) x0 = px;
          if (px > x1) x1 = px;
          if (pz < z0) z0 = pz;
          if (pz > z1) z1 = pz;
        }
        return { poly, x0, x1, z0, z1 };
      });

    const m = this.meta;
    this.reflRT = new THREE.WebGLRenderTarget(16, 16, { type: THREE.HalfFloatType });
    this.uniforms = {
      ...sharedUniforms,
      ...sky.baker.uniforms,
      uTime: { value: 0 },
      uNight: { value: 0 },
      uLightDir: { value: sky.state.lightDir },
      uLightCol: { value: sky.state.lightColor },
      uFogCol: { value: sky.state.fogColor },
      uAmb: { value: new THREE.Color() },
      uBox: { value: new THREE.Vector4(m.minX, m.minZ, 1 / (m.maxX - m.minX), 1 / (m.maxZ - m.minZ)) },
      uHeightTex: { value: terrain.heightTexture },
      uWaves: { value: buildWaveNormals() },
      uRefl: { value: this.reflRT.texture },
      uReflMat: { value: new THREE.Matrix4() },
      uReflOn: { value: 0 },
    };

    const oceanGeo = new THREE.PlaneGeometry(88000, 88000, 1, 1);
    oceanGeo.rotateX(-Math.PI / 2);

    const waterMat = new THREE.ShaderMaterial({
      vertexShader: WATER_VERT,
      fragmentShader: WATER_FRAG,
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: true,
    });

    this.mesh = new THREE.Mesh(oceanGeo, waterMat);
    this.mesh.position.y = 0;
    this.mesh.renderOrder = 2;
    this.mesh.name = 'DaNangWater';
    scene.add(this.mesh);

    // Render any elevated inland lakes/ponds sitting strictly above y = 0.25m
    this.elevatedLakesGroup = new THREE.Group();
    this.elevatedLakesGroup.name = 'ElevatedLakes';
    this.buildElevatedLakes(waterData);
    scene.add(this.elevatedLakesGroup);
  }

  private buildElevatedLakes(waterData: WaterData): void {
    const lakeMat = new THREE.MeshStandardMaterial({
      color: '#12322e',
      roughness: 0.07,
      metalness: 0,
      transparent: true,
      opacity: 0.88,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });

    for (const wp of waterData.polygons) {
      if (wp.kind !== 'lake' && wp.kind !== 'canal' && wp.kind !== 'basin') continue;
      if (wp.outer.length < 3) continue;

      let cx = 0;
      let cz = 0;
      let minH = Infinity;
      for (const [px, pz] of wp.outer) {
        cx += px;
        cz += pz;
        const h = this.terrain.getTerrainHeight(px, pz);
        if (h < minH) minH = h;
      }
      cx /= wp.outer.length;
      cz /= wp.outer.length;
      const ch = this.terrain.getTerrainHeight(cx, cz);

      // Only add explicit raised mesh if inland lake center sits strictly above sea level
      // (carved lakes at <= 0.45m already get filled cleanly by the animated y=0 water shader!)
      if (ch <= 0.45 || minH <= -0.2) continue;
      const lakeY = Math.max(0.25, Math.min(ch, minH + 0.6) + 0.18);

      const shape = new THREE.Shape();
      shape.moveTo(wp.outer[0][0], -wp.outer[0][1]);
      for (let i = 1; i < wp.outer.length; i++) {
        shape.lineTo(wp.outer[i][0], -wp.outer[i][1]);
      }
      shape.closePath();

      if (wp.holes) {
        for (const hole of wp.holes) {
          if (hole.length < 3) continue;
          const hp = new THREE.Path();
          hp.moveTo(hole[0][0], -hole[0][1]);
          for (let i = 1; i < hole.length; i++) {
            hp.lineTo(hole[i][0], -hole[i][1]);
          }
          hp.closePath();
          shape.holes.push(hp);
        }
      }

      const geo = new THREE.ShapeGeometry(shape);
      geo.rotateX(-Math.PI / 2);
      const m = new THREE.Mesh(geo, lakeMat);
      m.position.y = lakeY;
      this.elevatedLakesGroup.add(m);
    }
  }

  isWater(x: number, z: number): boolean {
    const h = this.terrain.getTerrainHeight(x, z);
    if (h <= -0.15) return true;
    // Far outside DEM east/north is East Sea
    if (x > this.meta.maxX || z < this.meta.minZ) return true;
    if (h > 1.8) return false;

    for (const bp of this.waterPolys) {
      if (x < bp.x0 || x > bp.x1 || z < bp.z0 || z > bp.z1) continue;
      if (!pointInRing(x, z, bp.poly.outer)) continue;
      let inHole = false;
      if (bp.poly.holes) {
        for (const hole of bp.poly.holes) {
          if (pointInRing(x, z, hole)) {
            inHole = true;
            break;
          }
        }
      }
      if (!inHole) return true;
    }
    return false;
  }

  update(dt: number, sky: SkySystem): void {
    this.elapsed += dt;
    this.uniforms.uTime.value = this.elapsed;
    this.uniforms.uNight.value = sky.state.nightFactor;
    (this.uniforms.uAmb.value as THREE.Color).copy(sky.state.zenithColor).lerp(sky.state.horizonColor, 0.4);
  }

  /** Mirrors the scene across the waterline into a half-float target (skyline, bridges, boats, neon) */
  renderReflection(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, hide: THREE.Object3D[], w: number, h: number, culler?: SceneCuller): void {
    const u = this.uniforms;
    const near = camera.position.y < 420 && camera.position.y > 0.05 && this.waterNearby(camera);
    if (!quality.reflections || !near || !this.waterVisible(renderer, camera)) {
      u.uReflOn.value = 0;
      this.fade = 0;
      return;
    }
    this.fade = Math.min(1, this.fade + (this.jumped ? 1 : 0.08));
    u.uReflOn.value = this.fade;
    const rw = Math.max(64, Math.round(w * quality.reflectionScale)), rh = Math.max(64, Math.round(h * quality.reflectionScale));
    if (this.reflRT.width !== rw || this.reflRT.height !== rh) this.reflRT.setSize(rw, rh);

    const c = this.reflCam;
    c.fov = camera.fov;
    c.aspect = camera.aspect;
    c.near = camera.near;
    c.far = 9000;
    c.updateProjectionMatrix();
    const dir = camera.getWorldDirection(new THREE.Vector3());
    c.position.set(camera.position.x, -camera.position.y, camera.position.z);
    c.up.set(0, 1, 0);
    c.lookAt(c.position.x + dir.x, c.position.y - dir.y, c.position.z + dir.z);
    c.updateMatrixWorld();
    (u.uReflMat.value as THREE.Matrix4).set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(c.projectionMatrix).multiply(c.matrixWorldInverse);

    // Oblique near plane at y = 0 so submerged geometry never leaks into the mirror
    this.clip.set(new THREE.Vector3(0, 1, 0), 0.05).applyMatrix4(c.matrixWorldInverse);
    const cp = new THREE.Vector4(this.clip.normal.x, this.clip.normal.y, this.clip.normal.z, this.clip.constant);
    const pe = c.projectionMatrix.elements;
    const q = new THREE.Vector4((Math.sign(cp.x) + pe[8]) / pe[0], (Math.sign(cp.y) + pe[9]) / pe[5], -1, (1 + pe[10]) / pe[14]);
    cp.multiplyScalar(2 / cp.dot(q));
    pe[2] = cp.x;
    pe[6] = cp.y;
    pe[10] = cp.z + 1;
    pe[14] = cp.w;

    const vis = hide.map((o) => o.visible);
    hide.forEach((o) => (o.visible = false));
    this.mesh.visible = false;
    const shadowAuto = renderer.shadowMap.autoUpdate;
    renderer.shadowMap.autoUpdate = false;
    const cc = renderer.getClearColor(new THREE.Color()), ca = renderer.getClearAlpha();
    renderer.setClearColor(0x000000, 0);
    culler?.prepare(c, PASS.reflection, rh);
    renderer.setRenderTarget(this.reflRT);
    renderer.clear();
    renderer.render(scene, c);
    renderer.setRenderTarget(null);
    renderer.setClearColor(cc, ca);
    renderer.shadowMap.autoUpdate = shadowAuto;
    this.mesh.visible = true;
    hide.forEach((o, i) => (o.visible = vis[i]));
  }

  /**
   * Asks the GPU whether any water survived the depth test in recent frames, so streets that merely run near
   * the river skip the mirror pass. Results arrive a frame or two late; a jump of the camera assumes "visible".
   */
  private waterVisible(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera): boolean {
    const gl = renderer.getContext() as WebGL2RenderingContext;
    if (this.gl !== gl) {
      this.gl = gl;
      this.mesh.onBeforeRender = (_r, _s, cam) => {
        if (cam === this.reflCam || this.pending || this.counting) return;
        this.query ??= gl.createQuery();
        if (!this.query) return;
        gl.beginQuery(gl.ANY_SAMPLES_PASSED_CONSERVATIVE, this.query);
        this.counting = true;
      };
      this.mesh.onAfterRender = () => {
        if (!this.counting) return;
        gl.endQuery(gl.ANY_SAMPLES_PASSED_CONSERVATIVE);
        this.counting = false;
        this.pending = true;
      };
    }
    camera.getWorldDirection(this.dir);
    this.jumped = camera.position.distanceTo(this.lastPos) > 12 || this.dir.dot(this.lastDir) < 0.94;
    this.lastPos.copy(camera.position);
    this.lastDir.copy(this.dir);
    if (this.pending && this.query && gl.getQueryParameter(this.query, gl.QUERY_RESULT_AVAILABLE)) {
      this.pending = false;
      this.hidden = gl.getQueryParameter(this.query, gl.QUERY_RESULT) ? 0 : this.hidden + 1;
    }
    if (this.jumped) this.hidden = 0;
    return this.hidden < 3;
  }
  /** The old query died with its context */
  handleContextRestored(): void {
    this.query = null;
    this.pending = this.counting = false;
    this.hidden = 0;
  }
  private gl: WebGL2RenderingContext | null = null;
  private query: WebGLQuery | null = null;
  private pending = false;
  private counting = false;
  private hidden = 0;
  private fade = 0;
  private jumped = true;
  private readonly dir = new THREE.Vector3();
  private readonly lastPos = new THREE.Vector3(1e9, 0, 0);
  private readonly lastDir = new THREE.Vector3();

  /** Cheap visibility probe so inland streets never pay for the mirror pass */
  private waterNearby(camera: THREE.PerspectiveCamera): boolean {
    const d = camera.getWorldDirection(new THREE.Vector3());
    const yaw = Math.atan2(d.x, d.z);
    for (const a of [0, -0.5, 0.5]) {
      for (const r of [25, 90, 220, 480]) {
        if (this.terrain.getTerrainHeight(camera.position.x + Math.sin(yaw + a) * r, camera.position.z + Math.cos(yaw + a) * r) < -0.1) return true;
      }
    }
    return false;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.reflRT.dispose();
    if (this.query) this.gl?.deleteQuery(this.query);
    (this.uniforms.uWaves.value as THREE.Texture).dispose();
    this.elevatedLakesGroup.traverse((obj) => {
      if (obj instanceof THREE.Mesh) obj.geometry.dispose();
    });
  }
}

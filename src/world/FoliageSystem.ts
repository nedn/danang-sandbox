import * as THREE from 'three';
import type { LanduseData, RoadsData } from '../core/types';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { latLonToWorld } from '../core/geo';
import { Assets, type TreeAsset } from '../render/Assets';
import { quality } from '../render/quality';
import { sharedUniforms } from '../render/shaderPatches';
import type { BuildingSystem } from './BuildingSystem';
import { pointInRing, type TerrainSystem } from './TerrainSystem';
import type { WaterSystem } from './WaterSystem';
import type { RoadSystem } from './RoadSystem';

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const DEG = Math.PI / 180;
const UP = new THREE.Vector3(0, 1, 0);
const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const smooth01 = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

interface Plant {
  x: number;
  y: number;
  z: number;
  s: number;
  ry: number;
  kind: 'a' | 'b' | 'palm';
}

const sway = {
  uFogSunDir: sharedUniforms.uFogSunDir,
  uWind: { value: 0 },
  uFocus: { value: new THREE.Vector3() },
  uNearA: { value: 0 },
  uNearB: { value: 0 },
  uNearP: { value: 0 },
};

/** Leaves glow when backlit: adds shadow-aware transmission of the sun through foliage */
const TRANSLUCENCY = /* glsl */ `
#include <lights_fragment_end>
#if NUM_DIR_LIGHTS > 0
{
  float bl = pow(saturate(dot(-geometryViewDir, directionalLights[0].direction)), 4.0) * 0.78 + 0.20;
  reflectedLight.directDiffuse += directLight.color * material.diffuseColor * vec3(1.06, 1.0, 0.44) * bl * RECIPROCAL_PI * gLeaf;
}
#endif`;

/** Keeps distant alpha-tested foliage full instead of dissolving as mip levels average alpha away */
const ALPHA_MAP = (tint: string, size: number) => /* glsl */ `
  vec4 tc = texture2D(map, vT); vec2 dd = fwidth(vT) * ${size.toFixed(1)}; float ml = max(0.0, log2(max(dd.x, dd.y)));
  diffuseColor.a = clamp(tc.a * (1.0 + ml * 0.16), 0.0, 1.0);
  gLeaf = smoothstep(0.0, 0.035, tc.g - tc.r * 0.80);
  diffuseColor.rgb = mix(tc.rgb, tc.rgb * ${tint}, gLeaf) * vTone;
  diffuseColor.rgb = mix(vec3(dot(diffuseColor.rgb, vec3(0.3, 0.6, 0.1))), diffuseColor.rgb, 0.82) * 0.88;`;

const TREE_TINT = { a: 'vec3(0.80, 1.0, 0.72)', b: 'vec3(1.08, 0.98, 0.84)' };

/** Seasonal Da Nang Royal Poinciana (phượng vĩ) flame-tree blossom clusters on ~8% of lowland trees */
const POINCIANA_MIX = /* glsl */ `
  {
    float flw = smoothstep(0.32, 0.72, sin(vT.x * 52.0 + vT.y * 37.0) * sin(vT.x * 23.0 - vT.y * 41.0) * 0.5 + 0.5);
    vec3 flame = diffuseColor.rgb * vec3(2.25, 0.24, 0.14) + vec3(0.22, 0.018, 0.008) * vBloomH;
    diffuseColor.rgb = mix(diffuseColor.rgb, flame, vBloom * flw * gLeaf);
  }`;

function depthFor(patchVertex: (s: string) => string, map: THREE.Texture): THREE.MeshDepthMaterial {
  const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map, alphaTest: 0.35, side: THREE.DoubleSide });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, sway);
    sh.vertexShader = patchVertex(sh.vertexShader);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vT; varying vec3 vTone; varying float vBloom; varying float vBloomH;')
      .replace('#include <map_fragment>', 'diffuseColor.a = texture2D(map, vT).a;');
  };
  return m;
}

/** Whole-tree billboard choosing one of four baked azimuths, lit with baked normals */
function impostorMaterials(k: 'a' | 'b', half: number): { mat: THREE.MeshStandardMaterial; depth: THREE.MeshDepthMaterial } {
  const near = k === 'a' ? 'uNearA' : 'uNearB';
  const vtx = (src: string) =>
    src
      .replace('#include <common>', `#include <common>\nvarying vec2 vT; varying vec3 vTone; varying float vBloom; varying float vBloomH; varying vec3 vR; varying vec3 vU; uniform vec3 uFocus; uniform float ${near};`)
      .replace(
        '#include <begin_vertex>',
        `
        vec3 ip = instanceMatrix[3].xyz; float is = length(instanceMatrix[1].xyz); float ang = atan(instanceMatrix[2].x, instanceMatrix[2].z);
        vec3 cr = vec3(viewMatrix[0][0], 0.0, viewMatrix[2][0]); cr /= max(length(cr), 1e-3);
        vec3 cu = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]); vec3 bk = vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);
        vec3 up = normalize(mix(vec3(0.0, 1.0, 0.0), cu, 0.55 * abs(bk.y)));
        float az = atan(cr.z == 0.0 && cr.x == 0.0 ? 0.0 : -cr.z, cr.x) - ang; float tile = mod(floor(az / 1.5707963 + 0.5), 4.0);
        vec3 transformed = cr * position.x * ${half.toFixed(3)} + up * (position.y + 1.0) * ${half.toFixed(3)};
        transformed.x += sin(uTimeW + ip.x * 0.3) * 0.012 * (position.y + 1.0) * ${half.toFixed(2)};
        if (distance(ip.xz, uFocus.xz) < ${near}) transformed *= 0.0;
        vec2 q = vec2(position.x * 0.5 + 0.5, 0.5 - position.y * 0.5) * 0.996 + 0.002;
        vT = vec2(mod(tile, 2.0) * 0.5 + q.x * 0.5, 1.0 - (floor(tile * 0.5) * 0.5 + q.y * 0.5));
        float h = fract(sin(dot(ip.xz, vec2(12.9898, 78.233))) * 43758.5453);
        float hb = fract(sin(dot(ip.xz, vec2(39.346, 11.135))) * 43758.5453);
        // ~8% of lowland park/avenue trees bloom as iconic Da Nang royal poinciana (phượng vĩ)
        vBloom = step(0.92, hb) * (1.0 - smoothstep(14.0, 26.0, ip.y)) * smoothstep(-0.08, 0.65, position.y);
        vBloomH = smoothstep(-0.1, 0.7, position.y);
        vTone = mix(vec3(0.72, 0.78, 0.7), vec3(1.22, 1.12, 0.95), h) * mix(0.62, 1.1, position.y * 0.5 + 0.5);
        vR = cr; vU = up;`.replace(/uTimeW/g, 'uWind')
      )
      .replace('uniform vec3 uFocus;', 'uniform vec3 uFocus; uniform float uWind; uniform vec3 uFogSunDir;')
      .replace('#include <project_vertex>', 'vec4 mvPosition = viewMatrix * vec4(ip + transformed * is, 1.0); gl_Position = projectionMatrix * mvPosition;')
      .replace('#include <worldpos_vertex>', '#if defined( USE_ENVMAP ) || defined( DISTANCE ) || defined ( USE_SHADOWMAP ) || defined ( USE_TRANSMISSION ) || NUM_SPOT_LIGHT_COORDS > 0\nvec4 worldPosition = vec4(ip + transformed * is + uFogSunDir * 3.0, 1.0);\n#endif');
  const map = Assets.tex[`tree_${k}_imp`];
  const mat = new THREE.MeshStandardMaterial({ map, roughness: 0.74, metalness: 0, alphaTest: 0.33, alphaToCoverage: quality.msaa > 0, side: THREE.DoubleSide });
  mat.customProgramCacheKey = () => `tree-impostor-${k}`;
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, sway, { tN: { value: Assets.tex[`tree_${k}_impn`] } });
    sh.vertexShader = vtx(sh.vertexShader);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vT; varying vec3 vTone; varying float vBloom; varying float vBloomH; varying vec3 vR; varying vec3 vU; uniform sampler2D tN; float gLeaf;')
      .replace('#include <map_fragment>', ALPHA_MAP(TREE_TINT[k], 1024) + POINCIANA_MIX)
      .replace(
        '#include <normal_fragment_maps>',
        'vec3 bn = texture2D(tN, vT).xyz * 2.0 - 1.0; vec3 wn = normalize(vR * bn.x + vU * (bn.y + 0.25) + cross(vR, vU) * max(bn.z, 0.1)); normal = normalize((viewMatrix * vec4(wn, 0.0)).xyz);'
      )
      .replace('#include <lights_fragment_end>', TRANSLUCENCY);
  };
  const depth = depthFor(vtx, map);
  depth.customProgramCacheKey = () => `tree-impostor-depth-${k}`;
  return { mat, depth };
}

/** Fuller multi-plane leaf clusters surrounding the simplified scanned branches (+ matching phượng vĩ flame blooms) */
function clusterMaterials(k: 'a' | 'b'): { mat: THREE.MeshStandardMaterial; depth: THREE.MeshDepthMaterial } {
  const vtx = (src: string) =>
    src
      .replace('#include <common>', '#include <common>\nattribute vec3 aC; attribute vec2 aQ; varying vec2 vT; varying vec3 vTone; varying float vBloom; varying float vBloomH; varying vec3 vNw; uniform float uWind; uniform vec3 uFogSunDir;')
      .replace(
        '#include <begin_vertex>',
        `
        vec3 ip = instanceMatrix[3].xyz;
        vec3 cr = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]), cu = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        float is = length(instanceMatrix[1].xyz); vec3 wc = (instanceMatrix * vec4(aC, 1.0)).xyz;
        float ro = aQ.y; vec2 pq = mat2(cos(ro), -sin(ro), sin(ro), cos(ro)) * position.xy;
        wc += vec3(sin(uWind * 1.3 + wc.x * 0.4), sin(uWind * 1.9 + wc.z * 0.5) * 0.4, cos(uWind * 1.1 + wc.z * 0.4)) * 0.045 * is;
        vec3 wp = wc + (cr * pq.x + cu * pq.y) * position.z * is; vec3 transformed = wp;
        float hb = fract(sin(dot(ip.xz, vec2(39.346, 11.135))) * 43758.5453);
        vBloom = step(0.92, hb) * (1.0 - smoothstep(14.0, 26.0, ip.y)) * smoothstep(0.24, 0.72, aQ.x);
        vBloomH = aQ.x;
        vT = uv; vNw = normalize(mat3(instanceMatrix) * normal / is + vec3(0.0, 0.28, 0.0)); vTone = vec3(mix(0.64, 1.14, aQ.x));`
      )
      .replace('#include <project_vertex>', 'vec4 mvPosition = viewMatrix * vec4(wp, 1.0); gl_Position = projectionMatrix * mvPosition;')
      .replace('#include <worldpos_vertex>', '#if defined( USE_ENVMAP ) || defined( DISTANCE ) || defined ( USE_SHADOWMAP ) || defined ( USE_TRANSMISSION ) || NUM_SPOT_LIGHT_COORDS > 0\nvec4 worldPosition = vec4(wp + uFogSunDir * 1.3 * is, 1.0);\n#endif');
  const map = Assets.tex[`tree_${k}_card`];
  const mat = new THREE.MeshStandardMaterial({ map, roughness: 0.62, metalness: 0, alphaTest: 0.34, alphaToCoverage: quality.msaa > 0, side: THREE.DoubleSide });
  mat.customProgramCacheKey = () => `tree-cluster-${k}`;
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, sway);
    sh.vertexShader = vtx(sh.vertexShader);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vT; varying vec3 vTone; varying float vBloom; varying float vBloomH; varying vec3 vNw; float gLeaf;')
      .replace('#include <map_fragment>', ALPHA_MAP(TREE_TINT[k], 1024) + POINCIANA_MIX)
      .replace('#include <normal_fragment_maps>', 'normal = normalize((viewMatrix * vec4(vNw + (diffuseColor.rgb - 0.06) * 1.5, 0.0)).xyz);')
      .replace('#include <lights_fragment_end>', TRANSLUCENCY);
  };
  const depth = depthFor(vtx, map);
  depth.customProgramCacheKey = () => `tree-cluster-depth-${k}`;
  return { mat, depth };
}

/** Multi-plane enhanced canopy cluster geometry: adds a cross-offset filler card for lush volume from street level */
function clusterGeometry(t: TreeAsset): THREE.BufferGeometry {
  const pos: number[] = [], nrm: number[] = [], uv: number[] = [], c: number[] = [], q: number[] = [], idx: number[] = [];
  const mean = new THREE.Vector3();
  t.clusters.forEach((k) => mean.add(new THREE.Vector3(k[0], k[1], k[2])));
  mean.divideScalar(t.clusters.length);
  let top = 0;
  t.clusters.forEach((k) => (top = Math.max(top, k[1])));

  const pushCard = (kx: number, ky: number, kz: number, size: number, tile: number, roll: number, shade: number, n: THREE.Vector3) => {
    const v = pos.length / 3;
    for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      pos.push(x, y, size);
      nrm.push(n.x, n.y, n.z);
      uv.push((tile % 2) * 0.5 + (x * 0.498 + 0.5) * 0.5, 1 - (Math.floor(tile / 2) * 0.5 + (0.5 - y * 0.498) * 0.5));
      c.push(kx, ky, kz);
      q.push(shade, roll);
    }
    idx.push(v, v + 1, v + 2, v, v + 2, v + 3);
  };

  t.clusters.forEach((k, i) => {
    const n = new THREE.Vector3(k[0], k[1], k[2]).sub(mean).normalize();
    const size = t.card * (0.86 + 0.45 * Math.sqrt(k[3]));
    const shade = Math.min(1, Math.max(0, (k[1] / top - 0.28) * 1.32));
    pushCard(k[0], k[1], k[2], size, i % 4, i * 2.4, shade, n);
    // Secondary offset sub-card on 1 in 4 clusters adds side depth while staying lean on triangle budget
    if (i % 4 === 0) {
      const off = size * 0.22;
      pushCard(
        k[0] + n.z * off,
        k[1] + 0.14 * off,
        k[2] - n.x * off,
        size * 0.78,
        (i + 1) % 4,
        i * 2.4 + 1.18,
        Math.min(1, shade * 1.08),
        n
      );
    }
  });

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('aC', new THREE.Float32BufferAttribute(c, 3));
  g.setAttribute('aQ', new THREE.Float32BufferAttribute(q, 2));
  g.setIndex(idx);
  return g;
}

function woodGeometry(t: TreeAsset): THREE.BufferGeometry {
  return mergeGeometries(
    t.wood.map((w) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(w.P, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(w.N, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(w.U, 2));
      g.setIndex(w.I);
      return g;
    })
  )!;
}

/**
 * Dual-zone pinnate coconut frond atlas (512 x 1024):
 *  - left half u [0, 0.5]: vibrant coastal coconut green live frond w/ pale yellow-green midrib & tapered leaflets
 *  - right half u [0.5, 1.0]: warm dry amber-brown dead-skirt frond hanging beneath the crown
 */
function frondAtlasTexture(): THREE.CanvasTexture {
  const W = 512, H = 1024;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const x = c.getContext('2d')!;
  const rnd = seededRand(77);

  const drawHalf = (cx: number, dead: boolean) => {
    x.fillStyle = dead ? 'rgba(92,68,36,0.004)' : 'rgba(58,86,28,0.004)';
    x.fillRect(cx - 128, 0, 256, H);
    const count = dead ? 120 : 165;
    for (let i = 0; i < count; i++) {
      const t = i / count;
      if (dead && rnd() < 0.22) continue; // dead skirt sheds some leaflets
      const y = 1012 - t * 988;
      const baseLen = (dead ? 108 : 124) * Math.pow(Math.sin(Math.min(1, t * 0.94 + 0.08) * Math.PI), 0.52);
      const len = baseLen * (0.85 + rnd() * 0.18);
      for (const sd of [-1, 1]) {
        if (rnd() < (dead ? 0.12 : 0.04)) continue;
        const sweep = 32 + t * 62 + rnd() * 14;
        const v = rnd();
        const g = x.createLinearGradient(cx, y, cx + sd * len, y - sweep);
        if (dead) {
          g.addColorStop(0, `rgb(${118 + v * 26},${86 + v * 22},${42 + v * 12})`);
          g.addColorStop(0.7, `rgb(${102 + v * 28},${72 + v * 22},${34 + v * 12})`);
          g.addColorStop(1, `rgb(${132 + v * 24},${96 + v * 20},48)`);
        } else {
          g.addColorStop(0, `rgb(${78 + v * 22},${116 + v * 26},${34 + v * 12})`);
          g.addColorStop(0.68, `rgb(${64 + v * 28},${102 + v * 32},${28 + v * 12})`);
          g.addColorStop(1, `rgb(${134 + v * 28},${138 + v * 24},58)`);
        }
        x.fillStyle = g;
        x.beginPath();
        x.moveTo(cx, y + 4.8);
        x.quadraticCurveTo(cx + sd * len * 0.5, y - sweep * 0.28 + 3.6, cx + sd * len, y - sweep);
        x.quadraticCurveTo(cx + sd * len * 0.45, y - sweep * 0.42 - 3.2, cx, y - 3.4);
        x.fill();
        // Faint central leaflet rib highlight for close-up crispness
        if (!dead && i % 2 === 0) {
          x.strokeStyle = `rgba(176,188,92,0.28)`;
          x.lineWidth = 1.1;
          x.beginPath();
          x.moveTo(cx, y);
          x.quadraticCurveTo(cx + sd * len * 0.5, y - sweep * 0.34, cx + sd * len * 0.92, y - sweep * 0.92);
          x.stroke();
        }
      }
    }
    // Tapered pale rachis midrib
    x.strokeStyle = dead ? '#8b6f44' : '#b7ad5c';
    x.lineWidth = 6;
    x.beginPath();
    x.moveTo(cx, 1024);
    x.lineTo(cx, 32);
    x.stroke();
  };

  drawHalf(128, false);
  drawHalf(384, true);

  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = quality.anisotropy;
  return t;
}

interface PalmGeometries {
  trunk: THREE.BufferGeometry;
  crown: THREE.BufferGeometry;
  coconuts: THREE.BufferGeometry | null;
}

/**
 * Coconut palm adapted from SkyeShark/SeedThree `src/core/frond-builder.js` (MIT):
 * - Leaning ringed trunk w/ basal flare + trimmed diamond frond-base boots below the crown
 * - Curved elliptical rachis tubes w/ dome-bent normals (no dark spine lines from below)
 * - Multi-plane V-folded pinnate leaflet blades w/ rank spread & gravity droop
 * - Hanging dead-frond skirt (normals pointing outward from trunk axis)
 * - Hanging green & golden-brown coconut clusters on arching peduncles under the crown
 */
function palmGeometry(near: boolean): PalmGeometries {
  const segs = near ? 6 : 2;
  const fronds = near ? 20 : 10;
  const deadFronds = near ? 5 : 3;
  const radial = near ? 7 : 4;
  const rings = near ? 12 : 4;
  const H = 9.5;
  const lean = (t: number) => new THREE.Vector3(1.8 * t * t, H * t, 0.36 * Math.sin(t * 2.4));
  const leanTan = (t: number) => new THREE.Vector3(3.6 * t, H, 0.864 * Math.cos(t * 2.4)).normalize();

  const tPos: number[] = [], tNrm: number[] = [], tUv: number[] = [], tIdx: number[] = [];
  for (let i = 0; i <= rings; i++) {
    const t = i / rings;
    const c = lean(t);
    // Swollen root base + leaf-scar ring corrugations + slight crownshaft swell
    const r = 0.13 + 0.055 * (1 - t) + 0.19 * Math.pow(1 - t, 8) + (i % 2 ? 0.011 : -0.004) + (t > 0.94 ? 0.055 : 0);
    for (let k = 0; k <= radial; k++) {
      const a = (k / radial) * Math.PI * 2;
      tPos.push(c.x + Math.cos(a) * r, c.y, c.z + Math.sin(a) * r);
      tNrm.push(Math.cos(a), 0, Math.sin(a));
      tUv.push(k / radial, t * 7.5);
      if (i < rings && k < radial) {
        const v = i * (radial + 1) + k;
        tIdx.push(v, v + radial + 1, v + 1, v + 1, v + radial + 1, v + radial + 2);
      }
    }
  }

  const top = lean(1);
  const topDir = leanTan(1);
  // Crown axis leans halfway between trunk tip tangent and vertical (SeedThree layoutCrown)
  const axis = topDir.clone().add(UP).normalize();
  const ref = Math.abs(axis.y) < 0.95 ? UP : new THREE.Vector3(1, 0, 0);
  const e1 = new THREE.Vector3().crossVectors(axis, ref).normalize();
  const e2 = new THREE.Vector3().crossVectors(axis, e1).normalize();
  const hAt = (theta: number) => e1.clone().multiplyScalar(Math.cos(theta)).addScaledVector(e2, Math.sin(theta)).normalize();
  const domeOrigin = top.clone().addScaledVector(UP, -2.6);
  const rnd = seededRand(4242);

  // Add trimmed frond-base boots spiraling below the live crown on near LOD (SeedThree boot logic)
  const pushBox = (
    pArr: number[], nArr: number[], uArr: number[], iArr: number[],
    base: THREE.Vector3, dir: THREE.Vector3, side: THREE.Vector3, up: THREE.Vector3,
    L: number, hw: number, hh: number
  ) => {
    const v0 = pArr.length / 3;
    const pts = [
      base.clone().addScaledVector(side, -hw).addScaledVector(up, -hh),
      base.clone().addScaledVector(side, hw).addScaledVector(up, -hh),
      base.clone().addScaledVector(side, hw).addScaledVector(up, hh),
      base.clone().addScaledVector(side, -hw).addScaledVector(up, hh),
      base.clone().addScaledVector(dir, L).addScaledVector(side, -hw * 0.72).addScaledVector(up, -hh * 0.55),
      base.clone().addScaledVector(dir, L).addScaledVector(side, hw * 0.72).addScaledVector(up, -hh * 0.55),
      base.clone().addScaledVector(dir, L).addScaledVector(side, hw * 0.72).addScaledVector(up, hh * 0.55),
      base.clone().addScaledVector(dir, L).addScaledVector(side, -hw * 0.72).addScaledVector(up, hh * 0.55),
    ];
    for (const q of pts) {
      pArr.push(q.x, q.y, q.z);
      const nn = q.clone().sub(base).normalize();
      nArr.push(nn.x, nn.y, nn.z);
      uArr.push(0.5, 0.5);
    }
    const faces = [
      [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7], [4, 5, 6, 7],
    ];
    for (const [a, b, c, d] of faces) {
      iArr.push(v0 + a, v0 + b, v0 + c, v0 + a, v0 + c, v0 + d);
    }
  };

  if (near) {
    for (let bi = 0; bi < 14; bi++) {
      const k = bi / 13;
      const tPosFrac = 0.96 - k * 0.12;
      const seat = lean(tPosFrac);
      const h = hAt(bi * GOLDEN_ANGLE);
      const side = new THREE.Vector3().crossVectors(UP, h).normalize();
      const up = new THREE.Vector3().crossVectors(h, side).normalize();
      const dir = h.clone().multiplyScalar(0.85).addScaledVector(UP, 0.52).normalize();
      pushBox(tPos, tNrm, tUv, tIdx, seat.addScaledVector(h, 0.13), dir, side, up, 0.24 - k * 0.10, 0.085, 0.036);
    }
  }

  // Build curved elliptical rachis (into trunk/bark geometry w/ dome-bent normals) + V-folded pinnate blade (into crown geometry)
  const P: number[] = [], N: number[] = [], U: number[] = [], I: number[] = [];
  const dome = new THREE.Vector3();
  const bendNormal = (baseN: THREE.Vector3, px: number, py: number, pz: number, dead: boolean, weight: number): THREE.Vector3 => {
    if (dead) {
      // SeedThree dead skirt rule: point horizontally outward from trunk axis so skirt never turns black below dome
      dome.set(px - domeOrigin.x, 0, pz - domeOrigin.z).normalize();
    } else {
      dome.set(px - domeOrigin.x, py - domeOrigin.y, pz - domeOrigin.z).normalize();
    }
    dome.y += 0.45;
    dome.normalize();
    return baseN.clone().multiplyScalar(1 - weight).addScaledVector(dome, weight).normalize();
  };

  const emitFrond = (
    base: THREE.Vector3,
    frAxis: THREE.Vector3,
    h: THREE.Vector3,
    elev: number,
    droop: number,
    droopPow: number,
    length: number,
    roll: number,
    dead: boolean,
    age: number
  ) => {
    const L = new THREE.Vector3().crossVectors(frAxis, h).normalize();
    const d0 = frAxis.clone().multiplyScalar(Math.cos(elev)).addScaledVector(h, Math.sin(elev)).normalize();
    if (roll) L.applyAxisAngle(d0, roll);

    const p = base.clone();
    const rSegs = near ? segs : 0; // add elliptical rachis tube on near LOD!
    const rSides = 3;
    const rachisStart = tPos.length / 3;
    const v0 = P.length / 3;
    const uMin = dead ? 0.505 : 0.005;
    const uMax = dead ? 0.995 : 0.495;
    const uMid = (uMin + uMax) * 0.5;
    const rankLift = dead ? 0 : (age % 2 === 0 ? 0.06 : -0.05); // alternating multi-plane rank spread (SeedThree)

    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const tan = d0.clone().applyAxisAngle(L, droop * Math.pow(t, droopPow)).normalize();
      if (i > 0) {
        const tm = d0.clone().applyAxisAngle(L, droop * Math.pow((i - 0.5) / segs, droopPow)).normalize();
        p.addScaledVector(tm, length / segs);
      }
      const norm = new THREE.Vector3().crossVectors(tan, L).normalize();
      if (!dead && norm.y < 0) norm.negate();

      // Elliptical tapering rachis tube (SeedThree emitRachis with 0.55 dome-bent normal!)
      if (rSegs > 0) {
        const rw = (dead ? 0.024 : 0.036) * Math.pow(1 - t, 0.85) + 0.006;
        const rd = rw * 0.62;
        for (let j = 0; j <= rSides; j++) {
          const a = (j / rSides) * Math.PI * 2;
          const ca = Math.cos(a), sa = Math.sin(a);
          const qx = p.x + L.x * ca * rw + norm.x * sa * rd;
          const qy = p.y + L.y * ca * rw + norm.y * sa * rd;
          const qz = p.z + L.z * ca * rw + norm.z * sa * rd;
          tPos.push(qx, qy, qz);
          const rn = L.clone().multiplyScalar(ca / rw).addScaledVector(norm, sa / rd).normalize();
          const bn = bendNormal(rn, qx, qy, qz, dead, 0.55);
          tNrm.push(bn.x, bn.y, bn.z);
          tUv.push(j / rSides, t * 2);
        }
      }

      // V-folded pinnate frond blade (lift + multi-plane rank + gravity sag toward tip)
      const bladeW = (dead ? 0.54 : 0.78) * (1 - 0.14 * t);
      const fold = (dead ? 0.34 : 0.22) + (0.28 + rankLift) * t;
      for (const k of [-1, 0, 1]) {
        const q = p.clone()
          .addScaledVector(L, k * bladeW)
          .addScaledVector(norm, -Math.abs(k) * fold)
          .addScaledVector(UP, -Math.abs(k) * (dead ? 0.24 : 0.10) * t * t);
        P.push(q.x, q.y, q.z);
        const faceN = norm.clone().addScaledVector(L, k * 0.42).normalize();
        const bn = bendNormal(faceN, q.x, q.y, q.z, dead, 0.82); // SeedThree dome-bent normal!
        N.push(bn.x, bn.y, bn.z);
        U.push(k === -1 ? uMin : k === 1 ? uMax : uMid, t);
      }

      if (i < segs) {
        const v = v0 + i * 3;
        I.push(v, v + 3, v + 1, v + 1, v + 3, v + 4, v + 1, v + 4, v + 2, v + 2, v + 4, v + 5);
        if (rSegs > 0) {
          const rl = rSides + 1;
          for (let j = 0; j < rSides; j++) {
            const a0 = rachisStart + i * rl + j, a1 = a0 + 1, b0 = a0 + rl, b1 = b0 + 1;
            tIdx.push(a0, a1, b0, a1, b1, b0);
          }
        }
      }
    }
  };

  const phase = rnd() * Math.PI * 2;
  // Live crown fronds (elevCurve = 0.78 front-loads mid-aged fronds past horizontal for a full spherical coconut canopy!)
  for (let f = 0; f < fronds; f++) {
    const a = fronds > 1 ? f / (fronds - 1) : 0.5;
    const theta = phase + f * GOLDEN_ANGLE + (rnd() - 0.5) * 0.18;
    const h = hAt(theta);
    const base = top.clone()
      .addScaledVector(axis, -a * 0.55 + 0.08)
      .addScaledVector(h, 0.12 + 0.1 * a);
    const elev = (12 + 92 * Math.pow(a, 0.78) + (rnd() - 0.5) * 8) * DEG;
    const droop = (24 + 68 * Math.pow(a, 1.25) + (rnd() - 0.5) * 10) * DEG;
    const length = (3.85 + rnd() * 0.85) * (0.76 + 0.24 * smooth01(0, 0.3, a)) * (1 - 0.06 * a);
    const roll = (rnd() - 0.5) * 16 * DEG;
    emitFrond(base, axis, h, elev, droop, 1.75, length, roll, false, f);
  }

  // Hanging dead-frond skirt beneath the live crown (warm golden-brown drooping fronds)
  for (let j = 0; j < deadFronds; j++) {
    const k = deadFronds > 1 ? j / (deadFronds - 1) : 0;
    const theta = phase + (fronds + j) * GOLDEN_ANGLE + (rnd() - 0.5) * 0.25;
    const h = hAt(theta);
    const base = lean(0.95 - k * 0.06).addScaledVector(h, 0.14);
    const elev = (96 + k * 28 + (rnd() - 0.5) * 6) * DEG;
    const droop = (48 + k * 22 + (rnd() - 0.5) * 8) * DEG;
    const length = 2.65 + rnd() * 0.85;
    emitFrond(base, axis, h, elev, droop, 1.25, length, (rnd() - 0.5) * 18 * DEG, true, j);
  }

  // Hanging green & golden-brown coconut clusters under the crown (near LOD)
  let coconuts: THREE.BufferGeometry | null = null;
  if (near) {
    const nutParts: THREE.BufferGeometry[] = [];
    const nutPalette = [
      new THREE.Color('#4c7a26'), // fresh green coconut
      new THREE.Color('#5a862b'),
      new THREE.Color('#8e6e24'), // golden coconut
      new THREE.Color('#6b4822'), // mature brown coconut
    ];
    for (let bi = 0; bi < 4; bi++) {
      const ang = phase + bi * (Math.PI * 0.5) + 0.35;
      const h = hAt(ang);
      const bunchCenter = top.clone().addScaledVector(axis, -0.45).addScaledVector(h, 0.34);
      // Short arching stalk
      const stalk = new THREE.CylinderGeometry(0.02, 0.032, 0.42, 5).rotateZ(0.4);
      stalk.rotateY(-ang);
      stalk.translate(bunchCenter.x - h.x * 0.12, bunchCenter.y + 0.18, bunchCenter.z - h.z * 0.12);
      const sCols = new Float32Array(stalk.attributes.position.count * 3);
      for (let i = 0; i < stalk.attributes.position.count; i++) {
        sCols[i * 3] = 0.62; sCols[i * 3 + 1] = 0.48; sCols[i * 3 + 2] = 0.14;
      }
      stalk.setAttribute('color', new THREE.BufferAttribute(sCols, 3));
      nutParts.push(stalk);

      // 5 rounded coconuts clustered on each bunch
      for (let ni = 0; ni < 5; ni++) {
        const na = (ni / 5) * Math.PI * 2 + bi * 0.4;
        const r = 0.14 + (ni % 2) * 0.05;
        const nut = new THREE.SphereGeometry(0.115 + (ni % 3) * 0.012, 6, 4);
        nut.scale(1, 1.15, 1);
        nut.translate(
          bunchCenter.x + Math.cos(na) * r,
          bunchCenter.y - 0.06 - (ni % 2) * 0.11,
          bunchCenter.z + Math.sin(na) * r
        );
        const col = nutPalette[(bi + ni) % nutPalette.length];
        const cols = new Float32Array(nut.attributes.position.count * 3);
        for (let i = 0; i < nut.attributes.position.count; i++) {
          cols[i * 3] = col.r; cols[i * 3 + 1] = col.g; cols[i * 3 + 2] = col.b;
        }
        nut.setAttribute('color', new THREE.BufferAttribute(cols, 3));
        nutParts.push(nut);
      }
    }
    coconuts = mergeGeometries(nutParts, false)!;
  }

  const mk = (p: number[], n: number[], u: number[], ix: number[]) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(u, 2));
    g.setIndex(ix);
    return g;
  };
  return { trunk: mk(tPos, tNrm, tUv, tIdx), crown: mk(P, N, U, I), coconuts };
}

function palmMaterials(near: boolean): {
  trunk: THREE.MeshStandardMaterial;
  crown: THREE.MeshStandardMaterial;
  coconut: THREE.MeshStandardMaterial;
  crownDepth: THREE.MeshDepthMaterial;
  trunkDepth: THREE.MeshDepthMaterial;
} {
  const cull = near ? '' : 'if (distance(instanceMatrix[3].xz, uFocus.xz) < uNearP) transformed *= 0.0;';
  const vtx = (src: string) =>
    src
      .replace('#include <common>', '#include <common>\nvarying vec2 vT; varying vec3 vTone; varying float vBloom; varying float vBloomH; uniform float uWind, uNearP; uniform vec3 uFocus;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        { vec2 ip = instanceMatrix[3].xz; float ht = max(0.0, position.y - 2.0) * 0.012; float out1 = length(position.xz - vec2(1.8, 0.0));
        transformed.x += sin(uWind * 1.1 + ip.x * 0.2) * ht; transformed.y += sin(uWind * 2.3 + position.x * 1.7 + position.z * 2.1 + ip.y) * 0.038 * out1 * step(7.0, position.y);
        ${cull}
        vT = uv; vBloom = 0.0; vBloomH = 0.0;
        float h = fract(sin(dot(ip, vec2(12.9898, 78.233))) * 43758.5453);
        vTone = mix(vec3(0.86, 0.92, 0.85), vec3(1.16, 1.10, 0.94), h) * mix(0.80, 1.06, uv.y); }`
      );
  const lodTag = near ? 'near' : 'far';
  const map = frondShared ?? (frondShared = frondAtlasTexture());
  const crown = new THREE.MeshStandardMaterial({ map, roughness: 0.48, alphaTest: 0.33, alphaToCoverage: quality.msaa > 0, side: THREE.DoubleSide });
  crown.customProgramCacheKey = () => `palm-crown-${lodTag}`;
  crown.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, sway);
    sh.vertexShader = vtx(sh.vertexShader);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vT; varying vec3 vTone; float gLeaf;')
      .replace('#include <map_fragment>', ALPHA_MAP('vec3(1.0)', 1024) + ' gLeaf = 1.0;')
      .replace('#include <lights_fragment_end>', TRANSLUCENCY);
  };
  const S = Assets.surfaces.palmbark;
  const trunk = new THREE.MeshStandardMaterial({ map: S.diff, normalMap: S.nor, color: '#bfb09c', roughness: 0.88 });
  trunk.customProgramCacheKey = () => `palm-trunk-${lodTag}`;
  trunk.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, sway);
    sh.vertexShader = vtx(sh.vertexShader);
  };
  const coconut = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.52, metalness: 0.04 });
  coconut.customProgramCacheKey = () => `palm-coconut-${lodTag}`;
  coconut.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, sway);
    sh.vertexShader = vtx(sh.vertexShader);
  };
  const crownDepth = depthFor(vtx, map);
  crownDepth.customProgramCacheKey = () => `palm-crown-depth-${lodTag}`;
  const trunkDepth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  trunkDepth.customProgramCacheKey = () => `palm-trunk-depth-${lodTag}`;
  trunkDepth.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, sway);
    sh.vertexShader = vtx(sh.vertexShader);
  };
  return {
    trunk,
    crown,
    coconut,
    crownDepth,
    trunkDepth,
  };
}
let frondShared: THREE.CanvasTexture | null = null;
let grassShared: THREE.CanvasTexture | null = null;
function getGrassTexture(): THREE.CanvasTexture {
  return grassShared ?? (grassShared = grassTexture());
}

function grassTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const x = c.getContext('2d')!;
  const rnd = seededRand(31);
  x.fillStyle = 'rgba(80,98,36,0.004)';
  x.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 95; i++) {
    const bx = 18 + rnd() * 220, h = 70 + rnd() * 170, ln = (rnd() - 0.5) * 90, w = 2.2 + rnd() * 2.6, v = rnd();
    const g = x.createLinearGradient(0, 256, 0, 256 - h);
    g.addColorStop(0, `rgb(${52 + v * 20},${66 + v * 20},24)`);
    g.addColorStop(1, `rgb(${104 + v * 60},${128 + v * 34},${48 + v * 20})`);
    x.fillStyle = g;
    x.beginPath();
    x.moveTo(bx - w, 256);
    x.quadraticCurveTo(bx - w * 0.5, 256 - h * 0.6, bx + ln, 256 - h);
    x.quadraticCurveTo(bx + w, 256 - h * 0.55, bx + w, 256);
    x.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function distToSegment(px: number, pz: number, x1: number, z1: number, x2: number, z2: number): number {
  const dx = x2 - x1;
  const dz = z2 - z1;
  const l2 = dx * dx + dz * dz;
  const t = l2 > 0.001 ? Math.max(0, Math.min(1, ((px - x1) * dx + (pz - z1) * dz) / l2)) : 0;
  return Math.hypot(px - (x1 + t * dx), pz - (z1 + t * dz));
}

export class FoliageSystem {
  readonly group: THREE.Group;
  private treeCount = 0;
  private palmCount = 0;
  private streetPropCount = 0;
  private readonly plants: Record<'a' | 'b' | 'palm', Plant[]> = { a: [], b: [], palm: [] };
  private readonly nearMeshes: Record<'a' | 'b' | 'palm', THREE.InstancedMesh[]> = { a: [], b: [], palm: [] };
  private grass!: THREE.InstancedMesh;
  private readonly lastFocus = new THREE.Vector3(1e9, 0, 0);
  private readonly lastGrass = new THREE.Vector3(1e9, 0, 0);

  constructor(
    scene: THREE.Scene,
    private readonly terrain: TerrainSystem,
    water: WaterSystem,
    private readonly roads: RoadSystem,
    landuse: LanduseData,
    private readonly buildings: BuildingSystem,
    roadsData?: RoadsData
  ) {
    this.group = new THREE.Group();
    this.group.name = 'DaNangFoliage';

    const rand = seededRand(202607);
    const palms: { x: number; y: number; z: number; s: number; ry: number }[] = [];
    const trees: { x: number; y: number; z: number; s: number; ry: number }[] = [];

    // Precompute airport polygons & runway segments to keep Da Nang Int'l Airport strictly clear of trees!
    const airportPolys = landuse.areas.filter((a) => a.kind === 'airport' && a.polygon.length >= 3);
    const runwaySegs: [number, number, number, number][] = [];
    if (roadsData) {
      for (const r of roadsData.roads) {
        if (r.cls === 'runway' && r.points.length >= 2) {
          for (let i = 1; i < r.points.length; i++) {
            runwaySegs.push([r.points[i - 1][0], r.points[i - 1][1], r.points[i][0], r.points[i][1]]);
          }
        }
      }
    }
    const [buddhaX, buddhaZ] = latLonToWorld(16.1003, 108.2778);

    const isRestricted = (x: number, z: number): boolean => {
      if (Math.hypot(x - buddhaX, z - buddhaZ) < 110) return true;
      for (const [x1, z1, x2, z2] of runwaySegs) {
        if (distToSegment(x, z, x1, z1, x2, z2) < 170) return true;
      }
      if (x > -3650 && x < -2280 && z > -240 && z < 3850) return true;
      for (const ap of airportPolys) {
        if (pointInRing(x, z, ap.polygon)) return true;
      }
      return false;
    };

    // 1. Dense lush coconut palm groves along My Khe Beach, Pham Van Dong & eastern shoreline
    const beachAreas = landuse.areas.filter((a) => a.kind === 'beach');
    for (const b of beachAreas) {
      if (b.polygon.length < 3) continue;
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (const [px, pz] of b.polygon) {
        if (px < x0) x0 = px; if (px > x1) x1 = px;
        if (pz < z0) z0 = pz; if (pz > z1) z1 = pz;
      }
      const attempts = Math.min(340, Math.round(((x1 - x0) * (z1 - z0)) / 900));
      for (let i = 0; i < attempts && palms.length < 950; i++) {
        const px = x0 + rand() * (x1 - x0);
        const pz = z0 + rand() * (z1 - z0);
        if (!pointInRing(px, pz, b.polygon)) continue;
        const h = terrain.getTerrainHeight(px, pz);
        if (h < 0.7 || h > 11.5 || water.isWater(px, pz) || roads.isOnRoad(px, pz, 4) || isRestricted(px, pz)) continue;
        palms.push({ x: px, y: h - 0.3, z: pz, s: 1.05 + rand() * 0.65, ry: rand() * Math.PI * 2 });
      }
    }

    // Lush My Khe / Võ Nguyên Giáp beachfront palm line clusters
    for (let z = -2400; z <= 3200 && palms.length < 1550; z += 22) {
      for (let x = 2850; x >= 1500; x -= 20) {
        if (!water.isWater(x, z)) {
          const clusterCount = 2 + (rand() < 0.4 ? 1 : 0);
          for (let c = 0; c < clusterCount; c++) {
            const px = x - 14 - rand() * 52;
            const pz = z + (rand() - 0.5) * 16;
            const h = terrain.getTerrainHeight(px, pz);
            if (h > 0.6 && h < 12.5 && !roads.isOnRoad(px, pz, 3.5) && !isRestricted(px, pz)) {
              palms.push({ x: px, y: h - 0.25, z: pz, s: 1.15 + rand() * 0.62, ry: rand() * Math.PI * 2 });
            }
          }
          break;
        }
      }
    }

    // Bạch Đằng Han River waterfront palms
    for (let z = -1500; z <= 1300 && palms.length < 1700; z += 55) {
      for (let x = -50; x >= -520; x -= 15) {
        if (!water.isWater(x, z)) {
          const px = x - 9;
          const h = terrain.getTerrainHeight(px, z);
          if (h > 0.5 && h < 12 && !roads.isOnRoad(px, z, 2.5) && !isRestricted(px, z)) {
            palms.push({ x: px, y: h - 0.25, z, s: 0.95 + rand() * 0.4, ry: rand() * Math.PI * 2 });
          }
          break;
        }
      }
    }

    // 2. Tropical broadleaf trees inside OSM parks, grass & forests
    const greenAreas = landuse.areas.filter((a) => a.kind === 'park' || a.kind === 'forest' || a.kind === 'grass');
    for (const area of greenAreas) {
      if (area.polygon.length < 3 || trees.length >= 5200) continue;
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (const [px, pz] of area.polygon) {
        if (px < x0) x0 = px; if (px > x1) x1 = px;
        if (pz < z0) z0 = pz; if (pz > z1) z1 = pz;
      }
      const densityDiv = area.kind === 'park' ? 420 : 900;
      const attempts = Math.min(420, Math.max(8, Math.round(((x1 - x0) * (z1 - z0)) / densityDiv)));
      for (let i = 0; i < attempts && trees.length < 5200; i++) {
        const px = x0 + rand() * (x1 - x0);
        const pz = z0 + rand() * (z1 - z0);
        if (!pointInRing(px, pz, area.polygon) || isRestricted(px, pz)) continue;
        const h = terrain.getTerrainHeight(px, pz);
        if (h < 0.8 || water.isWater(px, pz) || roads.isOnRoad(px, pz, 4) || this.buildings.getRoofHeight(px, pz) > 0) continue;
        trees.push({ x: px, y: h - 0.2, z: pz, s: 0.55 + rand() * 0.45, ry: rand() * Math.PI * 2 });
      }
    }

    // 3. Rich lush emerald jungle canopy across Son Tra Peninsula hills & Marble Mountains
    const { minX, maxX, minZ, maxZ } = terrain.meta;
    const parkTrees = trees.length;
    const forestCap = quality.level === 'high' ? 30000 : quality.level === 'medium' ? 20000 : 11000;
    for (let i = 0; i < forestCap * 5 && trees.length < forestCap; i++) {
      const px = Math.max(minX + 100, 1200) + rand() * Math.max(100, maxX - 1300);
      const pz = minZ + 200 + rand() * (maxZ - minZ - 400);
      const h = terrain.getTerrainHeight(px, pz);
      if (h < 17 || h > 690 || isRestricted(px, pz) || roads.isOnRoad(px, pz, 6)) continue;
      trees.push({ x: px, y: h - 1.4, z: pz, s: 0.75 + rand() * 0.6, ry: rand() * Math.PI * 2 });
    }

    // Street trees along city avenues
    for (const r of roadsData?.roads ?? []) {
      if (!['primary', 'secondary', 'tertiary', 'trunk'].includes(r.cls) || r.bridge) continue;
      const half = (r.width || 10) / 2 + 2.6;
      for (let i = 1; i < r.points.length; i++) {
        const [ax, az] = r.points[i - 1], [bx, bz] = r.points[i];
        const L = Math.hypot(bx - ax, bz - az);
        for (let d = 9; d < L - 6; d += 15 + rand() * 6) {
          for (const sd of [-1, 1]) {
            if (rand() < 0.3) continue;
            const x = ax + ((bx - ax) * d) / L - ((bz - az) / L) * sd * half;
            const z = az + ((bz - az) * d) / L + ((bx - ax) / L) * sd * half;
            const h = terrain.getTerrainHeight(x, z);
            if (h < 0.9 || h > 17 || roads.isOnRoad(x, z, 1.2) || isRestricted(x, z) || this.buildings.getRoofHeight(x, z) > 0) continue;
            this.plants.b.push({ x, y: h - 0.05, z, s: 1.35 + rand() * 0.75, ry: rand() * 6.283, kind: 'b' });
          }
        }
      }
    }

    trees.forEach((t, i) => {
      const wild = i >= parkTrees;
      const k = (wild ? i % 3 === 0 : i % 5 !== 0) ? 'b' : 'a';
      this.plants[k].push({ ...t, s: k === 'b' ? t.s * (wild ? 3.1 : 2.3) : t.s * (wild ? 0.82 : 0.5), kind: k });
    });
    for (const p of palms) this.plants.palm.push({ ...p, s: p.s * 0.92, kind: 'palm' });
    this.treeCount = this.plants.a.length + this.plants.b.length;
    this.palmCount = palms.length;

    const quad = new THREE.PlaneGeometry(2, 2);
    const nearCap = quality.nearTrees;
    for (const k of ['a', 'b'] as const) {
      const t = Assets.trees[k];
      const imp = impostorMaterials(k, t.half);
      this.addFar(quad, imp.mat, imp.depth, this.plants[k], t.half * 2.2, `TreeImpostors_${k}`);
      const cl = clusterMaterials(k);
      const S = Assets.surfaces.palmbark;
      const wood = new THREE.InstancedMesh(woodGeometry(t), new THREE.MeshStandardMaterial({ map: S.diff, normalMap: S.nor, color: '#7d6a55', roughness: 0.92, side: THREE.DoubleSide }), nearCap);
      const leaves = new THREE.InstancedMesh(clusterGeometry(t), cl.mat, nearCap);
      leaves.customDepthMaterial = cl.depth;
      this.addNear(k, [wood, leaves]);
    }

    const farPalm = palmGeometry(false);
    const nearPalm = palmGeometry(true);
    const fm = palmMaterials(false);
    const nm = palmMaterials(true);
    this.addFar(farPalm.trunk, fm.trunk, fm.trunkDepth, this.plants.palm, 14, 'PalmTrunks');
    this.addFar(farPalm.crown, fm.crown, fm.crownDepth, this.plants.palm, 14, 'PalmCrowns');
    const nt = new THREE.InstancedMesh(nearPalm.trunk, nm.trunk, nearCap);
    const nc = new THREE.InstancedMesh(nearPalm.crown, nm.crown, nearCap);
    nc.customDepthMaterial = nm.crownDepth;
    const nearList = [nt, nc];
    if (nearPalm.coconuts) {
      const nCoco = new THREE.InstancedMesh(nearPalm.coconuts, nm.coconut, nearCap);
      nearList.push(nCoco);
    }
    this.addNear('palm', nearList);

    // 4. Instanced Da Nang sidewalk life props (low plastic cà phê tables/stools, umbrellas, riverside bollards & planters)
    this.buildStreetscapeProps(roadsData, water, isRestricted, rand);

    this.buildGrass();
    scene.add(this.group);
  }

  /**
   * Adds authentic Da Nang sidewalk life in only 7 batched InstancedMeshes:
   * - Low Vietnamese plastic cà phê tables & bright red/blue stools under colorful café umbrellas
   * - Riverside concrete promenade bollards & hexagonal planters with tropical shrub tufts
   */
  private buildStreetscapeProps(
    roadsData: RoadsData | undefined,
    water: WaterSystem,
    isRestricted: (x: number, z: number) => boolean,
    rand: () => number
  ): void {
    if (!roadsData) return;

    const tableMats: THREE.Matrix4[] = [];
    const stoolMats: { m: THREE.Matrix4; c: THREE.Color }[] = [];
    const umbMats: { m: THREE.Matrix4; c: THREE.Color }[] = [];
    const bollardMats: THREE.Matrix4[] = [];
    const planterMats: THREE.Matrix4[] = [];
    const d = new THREE.Object3D();

    const stoolPalette = [
      new THREE.Color('#c82822'), // classic Vietnamese red plastic stool
      new THREE.Color('#1958a8'), // royal blue plastic stool
      new THREE.Color('#1a7a52'), // emerald green
      new THREE.Color('#d16b24'), // burnt orange
    ];
    const umbrellaPalette = [
      new THREE.Color('#c9392b'), // terracotta crimson
      new THREE.Color('#116b52'), // coastal emerald
      new THREE.Color('#1c4e8a'), // deep navy-cobalt
      new THREE.Color('#d99c26'), // warm mustard gold
      new THREE.Color('#e6dfd0'), // resort cream
      new THREE.Color('#287a8c'), // ocean teal
    ];

    const tableCap = quality.level === 'high' ? 220 : quality.level === 'medium' ? 140 : 60;
    const bollardCap = quality.level === 'high' ? 320 : quality.level === 'medium' ? 200 : 80;
    const planterCap = quality.level === 'high' ? 180 : quality.level === 'medium' ? 110 : 50;

    const clearSpot = (x: number, z: number, roadPad = 1.2): number | null => {
      if (Math.hypot(x, z) > 2200) return null;
      if (isRestricted(x, z) || water.isWater(x, z)) return null;
      if (this.roads.isOnRoad(x, z, roadPad)) return null;
      if (this.buildings.getRoofHeight(x, z) > 0) return null;
      const h = this.terrain.getTerrainHeight(x, z);
      return h > 0.65 && h < 16 ? h : null;
    };

    for (const r of roadsData.roads) {
      if (r.bridge || !['primary', 'secondary', 'tertiary'].includes(r.cls)) continue;
      const name = r.name || '';
      const isWaterfront = name.includes('Bạch Đằng') || name.includes('Võ Nguyên Giáp') || name.includes('Trần Hưng Đạo');
      const isCafeStreet = isWaterfront || name.includes('Trần Phú') || name.includes('Nguyễn Văn Linh') || name.includes('Lê Duẩn') || rand() < 0.35;
      const half = (r.width || 10) * 0.5;

      for (let i = 1; i < r.points.length; i++) {
        const [ax, az] = r.points[i - 1];
        const [bx, bz] = r.points[i];
        const L = Math.hypot(bx - ax, bz - az);
        if (L < 14) continue;
        const tx = (bx - ax) / L, tz = (bz - az) / L;
        const ry = Math.atan2(tx, tz);

        // Sidewalk cà phê tables, stools & colorful umbrellas
        if (isCafeStreet && tableMats.length < tableCap) {
          for (let s = 10; s < L - 8 && tableMats.length < tableCap; s += isWaterfront ? 22 + rand() * 14 : 34 + rand() * 20) {
            for (const sd of [-1, 1]) {
              if (rand() < (isWaterfront ? 0.38 : 0.66)) continue;
              const off = half + 2.1 + rand() * 0.7;
              const px = ax + tx * s - tz * sd * off;
              const pz = az + tz * s + tx * sd * off;
              const y = clearSpot(px, pz, 1.35);
              if (y === null) continue;

              d.position.set(px, y, pz);
              d.rotation.set(0, ry + (rand() - 0.5) * 0.4, 0);
              d.scale.setScalar(1);
              d.updateMatrix();
              tableMats.push(d.matrix.clone());

              // 3–4 tiny plastic stools around table
              const stools = 3 + (rand() < 0.45 ? 1 : 0);
              const sCol = stoolPalette[Math.floor(rand() * stoolPalette.length)];
              for (let k = 0; k < stools; k++) {
                const a = (k / stools) * Math.PI * 2 + rand() * 0.5;
                d.position.set(px + Math.cos(a) * 0.58, y, pz + Math.sin(a) * 0.58);
                d.rotation.set(0, a, 0);
                d.scale.setScalar(1);
                d.updateMatrix();
                stoolMats.push({ m: d.matrix.clone(), c: sCol });
              }

              // Colorful café umbrella over ~70% of sidewalk tables
              if (rand() < 0.7) {
                d.position.set(px + (rand() - 0.5) * 0.15, y, pz + (rand() - 0.5) * 0.15);
                d.rotation.set((rand() - 0.5) * 0.05, rand() * Math.PI * 2, (rand() - 0.5) * 0.05);
                d.scale.setScalar(0.92 + rand() * 0.22);
                d.updateMatrix();
                umbMats.push({ m: d.matrix.clone(), c: umbrellaPalette[Math.floor(rand() * umbrellaPalette.length)] });
              }
            }
          }
        }

        // Waterfront concrete bollards & hexagonal street planters
        if (isWaterfront) {
          for (let s = 4; s < L - 4; s += 8.5) {
            for (const sd of [-1, 1]) {
              const off = half + 1.05;
              const px = ax + tx * s - tz * sd * off;
              const pz = az + tz * s + tx * sd * off;
              const y = clearSpot(px, pz, 0.75);
              if (y === null) continue;
              if (rand() < 0.26 && planterMats.length < planterCap) {
                d.position.set(px - tz * sd * 0.6, y, pz + tx * sd * 0.6);
                d.rotation.set(0, rand() * Math.PI * 2, 0);
                d.scale.setScalar(0.9 + rand() * 0.24);
                d.updateMatrix();
                planterMats.push(d.matrix.clone());
              } else if (bollardMats.length < bollardCap) {
                d.position.set(px, y, pz);
                d.rotation.set(0, 0, 0);
                d.scale.setScalar(1);
                d.updateMatrix();
                bollardMats.push(d.matrix.clone());
              }
            }
          }
        }
      }
    }

    const addInst = (name: string, geo: THREE.BufferGeometry, mat: THREE.Material, mats: THREE.Matrix4[], colors?: THREE.Color[], cast = true) => {
      if (!mats.length) return;
      const m = new THREE.InstancedMesh(geo, mat, mats.length);
      for (let i = 0; i < mats.length; i++) {
        m.setMatrixAt(i, mats[i]);
        if (colors) m.setColorAt(i, colors[i]);
      }
      m.instanceMatrix.needsUpdate = true;
      if (colors && m.instanceColor) m.instanceColor.needsUpdate = true;
      m.castShadow = cast;
      m.receiveShadow = true;
      m.computeBoundingSphere();
      m.name = name;
      this.group.add(m);
      this.streetPropCount += mats.length;
    };

    // Low stainless/plastic Vietnamese coffee table
    if (tableMats.length) {
      const top = new THREE.BoxGeometry(0.62, 0.04, 0.62).translate(0, 0.45, 0);
      const legs = [
        new THREE.BoxGeometry(0.035, 0.45, 0.035).translate(-0.26, 0.225, -0.26),
        new THREE.BoxGeometry(0.035, 0.45, 0.035).translate(0.26, 0.225, -0.26),
        new THREE.BoxGeometry(0.035, 0.45, 0.035).translate(-0.26, 0.225, 0.26),
        new THREE.BoxGeometry(0.035, 0.45, 0.035).translate(0.26, 0.225, 0.26),
      ];
      addInst('SidewalkTables', mergeGeometries([top, ...legs], false)!, new THREE.MeshStandardMaterial({ color: '#c4c9cf', metalness: 0.62, roughness: 0.34 }), tableMats, undefined, false);
    }

    // Classic low plastic stools (red/blue/green/orange via instanceColor)
    if (stoolMats.length) {
      const seat = new THREE.BoxGeometry(0.28, 0.035, 0.28).translate(0, 0.26, 0);
      const legs = [
        new THREE.BoxGeometry(0.03, 0.26, 0.03).translate(-0.11, 0.13, -0.11),
        new THREE.BoxGeometry(0.03, 0.26, 0.03).translate(0.11, 0.13, -0.11),
        new THREE.BoxGeometry(0.03, 0.26, 0.03).translate(-0.11, 0.13, 0.11),
        new THREE.BoxGeometry(0.03, 0.26, 0.03).translate(0.11, 0.13, 0.11),
      ];
      addInst(
        'SidewalkStools',
        mergeGeometries([seat, ...legs], false)!,
        new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.42, metalness: 0.05 }),
        stoolMats.map((s) => s.m),
        stoolMats.map((s) => s.c),
        false
      );
    }

    // Sidewalk café umbrellas (curved multi-rib canopy + valance skirt + pole)
    if (umbMats.length) {
      const pole = new THREE.CylinderGeometry(0.025, 0.032, 2.38, 6).translate(0, 1.19, 0);
      const base = new THREE.CylinderGeometry(0.24, 0.28, 0.08, 8).translate(0, 0.04, 0);
      addInst('SidewalkUmbrellaPoles', mergeGeometries([pole, base], false)!, new THREE.MeshStandardMaterial({ color: '#383d42', metalness: 0.65, roughness: 0.38 }), umbMats.map((u) => u.m));

      // Curved scalloped canopy profile via LatheGeometry
      const pts = [
        new THREE.Vector2(0.02, 2.48),
        new THREE.Vector2(0.45, 2.39),
        new THREE.Vector2(0.95, 2.22),
        new THREE.Vector2(1.24, 2.02),
        new THREE.Vector2(1.26, 1.88), // vertical valance skirt
      ];
      const canopy = new THREE.LatheGeometry(pts, 8);
      addInst(
        'SidewalkUmbrellas',
        canopy,
        new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.72, side: THREE.DoubleSide }),
        umbMats.map((u) => u.m),
        umbMats.map((u) => u.c)
      );
    }

    // Riverside concrete promenade bollards
    if (bollardMats.length) {
      const shaft = new THREE.CylinderGeometry(0.11, 0.14, 0.78, 8).translate(0, 0.39, 0);
      const cap = new THREE.SphereGeometry(0.11, 8, 5, 0, Math.PI * 2, 0, Math.PI * 0.5).translate(0, 0.78, 0);
      addInst('PromenadeBollards', mergeGeometries([shaft, cap], false)!, new THREE.MeshStandardMaterial({ color: '#aba69c', roughness: 0.86 }), bollardMats);
    }

    // Hexagonal concrete street planters + miniature tropical shrub foliage tufts
    if (planterMats.length) {
      const pot = new THREE.CylinderGeometry(0.56, 0.44, 0.54, 6).translate(0, 0.27, 0);
      const rim = new THREE.CylinderGeometry(0.61, 0.57, 0.08, 6).translate(0, 0.52, 0);
      addInst('SidewalkPlanters', mergeGeometries([pot, rim], false)!, new THREE.MeshStandardMaterial({ color: '#9c968b', roughness: 0.88 }), planterMats);

      const tuftParts = [0, Math.PI / 3, (2 * Math.PI) / 3].map((a) =>
        new THREE.PlaneGeometry(0.95, 0.65).translate(0, 0.80, 0).rotateY(a)
      );
      addInst(
        'PlanterShrubs',
        mergeGeometries(tuftParts, false)!,
        new THREE.MeshStandardMaterial({ map: getGrassTexture(), alphaTest: 0.3, side: THREE.DoubleSide, roughness: 0.78, color: '#588234' }),
        planterMats,
        undefined,
        false
      );
    }
  }

  private addFar(geo: THREE.BufferGeometry, mat: THREE.Material, depth: THREE.Material, list: Plant[], radius: number, name: string): void {
    const cells = new Map<string, Plant[]>();
    for (const p of list) {
      const k = `${Math.floor(p.x / 900)},${Math.floor(p.z / 900)}`;
      const l = cells.get(k);
      if (l) l.push(p);
      else cells.set(k, [p]);
    }
    const d = new THREE.Object3D();
    for (const l of cells.values()) {
      const m = new THREE.InstancedMesh(geo, mat, l.length);
      const box = new THREE.Box3();
      l.forEach((p, i) => {
        d.position.set(p.x, p.y, p.z);
        d.rotation.set(0, p.ry, 0);
        d.scale.setScalar(p.s);
        d.updateMatrix();
        m.setMatrixAt(i, d.matrix);
        box.expandByPoint(d.position);
      });
      m.boundingSphere = box.expandByScalar(radius * 1.6).getBoundingSphere(new THREE.Sphere());
      m.customDepthMaterial = depth;
      m.castShadow = true;
      m.receiveShadow = true;
      m.name = name;
      this.group.add(m);
    }
  }

  private addNear(k: 'a' | 'b' | 'palm', meshes: THREE.InstancedMesh[]): void {
    meshes.forEach((m, idx) => {
      m.count = 0;
      m.castShadow = !(k === 'palm' && idx === 2);
      m.receiveShadow = true;
      m.frustumCulled = false;
      m.name = `Near_${k}`;
      this.group.add(m);
      this.nearMeshes[k].push(m);
    });
  }

  private buildGrass(): void {
    const n = quality.level === 'high' ? 7000 : quality.level === 'medium' ? 5000 : 0;
    const card = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
    const geo = mergeGeometries([card, card.clone().rotateY(Math.PI / 3), card.clone().rotateY(-Math.PI / 3)])!;
    const nrm = geo.attributes.normal;
    for (let i = 0; i < nrm.count; i++) nrm.setXYZ(i, 0, 1, 0);
    const mat = new THREE.MeshStandardMaterial({ map: getGrassTexture(), alphaTest: 0.3, alphaToCoverage: quality.msaa > 0, side: THREE.DoubleSide, roughness: 0.8 });
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, sway);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float uWind; varying float vB;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvB = position.y; transformed.x += sin(uWind * 1.8 + instanceMatrix[3].x * 0.7 + instanceMatrix[3].z * 0.4) * 0.12 * position.y * position.y;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vB; float gLeaf = 0.7;')
        .replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.rgb = mix(vec3(0.13, 0.165, 0.055), diffuseColor.rgb, 0.45) * mix(0.7, 1.15, vB);')
        .replace('#include <normal_fragment_maps>', 'normal = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);')
        .replace('#include <lights_fragment_end>', TRANSLUCENCY);
    };
    this.grass = new THREE.InstancedMesh(geo, mat, Math.max(1, n));
    this.grass.count = 0;
    this.grass.receiveShadow = true;
    this.grass.frustumCulled = false;
    this.grass.name = 'Grass';
    this.group.add(this.grass);
  }

  /** Promotes plants near the camera to full geometry and scatters grass around the viewer */
  update(elapsed: number, camera: THREE.Vector3): void {
    sway.uWind.value = elapsed;
    if (Math.hypot(camera.x - this.lastFocus.x, camera.z - this.lastFocus.z) > 9) {
      this.lastFocus.copy(camera);
      sway.uFocus.value.copy(camera);
      const d = new THREE.Object3D();
      for (const k of ['a', 'b', 'palm'] as const) {
        const reach = k === 'palm' ? 78 : k === 'a' ? 62 : 46;
        const near: { p: Plant; q: number }[] = [];
        for (const p of this.plants[k]) {
          const dx = p.x - camera.x, dz = p.z - camera.z;
          if (dx > reach || dx < -reach || dz > reach || dz < -reach) continue;
          const q = Math.hypot(dx, dz);
          if (q < reach) near.push({ p, q });
        }
        near.sort((a, b) => a.q - b.q);
        const cap = quality.nearTrees;
        const u = k === 'a' ? sway.uNearA : k === 'b' ? sway.uNearB : sway.uNearP;
        u.value = near.length > cap ? near[cap].q - 0.001 : reach;
        const count = Math.min(cap, near.length);
        for (const m of this.nearMeshes[k]) {
          m.count = count;
          for (let i = 0; i < count; i++) {
            const p = near[i].p;
            d.position.set(p.x, p.y, p.z);
            d.rotation.set(0, p.ry, 0);
            d.scale.setScalar(p.s);
            d.updateMatrix();
            m.setMatrixAt(i, d.matrix);
          }
          m.instanceMatrix.needsUpdate = true;
        }
      }
    }

    const cap = this.grass.instanceMatrix.count;
    if (cap > 1 && Math.hypot(camera.x - this.lastGrass.x, camera.z - this.lastGrass.z) > 7) {
      this.lastGrass.copy(camera);
      let n = 0;
      if (camera.y - this.terrain.getTerrainHeight(camera.x, camera.z) < 45) {
        const d = new THREE.Object3D();
        const R = 34, step = 0.72;
        const gx = Math.floor(camera.x / step), gz = Math.floor(camera.z / step), k = Math.ceil(R / step);
        for (let i = -k; i <= k && n < cap; i++) {
          for (let j = -k; j <= k && n < cap; j++) {
            const X = gx + i, Z = gz + j;
            const h1 = Math.abs(Math.sin(X * 127.1 + Z * 311.7) * 43758.5453) % 1;
            const h2 = Math.abs(Math.sin(X * 269.5 + Z * 183.3) * 43758.5453) % 1;
            const x = (X + h1) * step, z = (Z + h2) * step;
            const r = Math.hypot(x - camera.x, z - camera.z);
            if (r > R || h1 < (r / R) * 0.6) continue;
            if (this.terrain.getGrass(x, z) < 0.5) continue;
            const y = this.terrain.getTerrainHeight(x, z);
            if (y < 0.6 || this.roads.isOnRoad(x, z, 2.2) || this.buildings.getRoofHeight(x, z) > 0) continue;
            d.position.set(x, y - 0.04, z);
            d.rotation.set(0, h1 * 6.28, 0);
            const s = (0.2 + h2 * 0.22) * (1 - (r / R) ** 3 * 0.8);
            d.scale.set(s * 1.7, s, s * 1.7);
            d.updateMatrix();
            this.grass.setMatrixAt(n++, d.matrix);
          }
        }
      }
      this.grass.count = n;
      this.grass.instanceMatrix.needsUpdate = true;
    }
  }

  getStats(): { palms: number; trees: number; streetProps: number } {
    return { palms: this.palmCount, trees: this.treeCount, streetProps: this.streetPropCount };
  }

  dispose(): void {
    this.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        if (obj.material instanceof THREE.Material) {
          obj.material.dispose();
        }
      }
    });
  }
}

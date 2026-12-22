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
  uWind: { value: 0 }, uFocus: { value: new THREE.Vector3() }, uNearA: { value: 0 }, uNearB: { value: 0 }, uNearP: { value: 0 } };

/** Leaves glow when backlit: adds shadow-aware transmission of the sun through foliage */
const TRANSLUCENCY = /* glsl */ `
#include <lights_fragment_end>
#if NUM_DIR_LIGHTS > 0
{
  float bl = pow(saturate(dot(-geometryViewDir, directionalLights[0].direction)), 4.0) * 0.75 + 0.16;
  reflectedLight.directDiffuse += directLight.color * material.diffuseColor * vec3(1.05, 1.0, 0.40) * bl * RECIPROCAL_PI * 1.0 * gLeaf;
}
#endif`;

/** Keeps distant alpha-tested foliage full instead of dissolving as mip levels average alpha away */
const ALPHA_MAP = (tint: string, size: number) => /* glsl */ `
  vec4 tc = texture2D(map, vT); vec2 dd = fwidth(vT) * ${size.toFixed(1)}; float ml = max(0.0, log2(max(dd.x, dd.y)));
  diffuseColor.a = clamp(tc.a * (1.0 + ml * 0.15), 0.0, 1.0);
  gLeaf = smoothstep(0.0, 0.035, tc.g - tc.r * 0.80);
  diffuseColor.rgb = mix(tc.rgb, tc.rgb * ${tint}, gLeaf) * vTone;
  diffuseColor.rgb = mix(vec3(dot(diffuseColor.rgb, vec3(0.3, 0.6, 0.1))), diffuseColor.rgb, 0.80) * 0.86;`;

const TREE_TINT = { a: 'vec3(0.80, 1.0, 0.72)', b: 'vec3(1.08, 0.98, 0.84)' };

function depthFor(patchVertex: (s: string) => string, map: THREE.Texture): THREE.MeshDepthMaterial {
  const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map, alphaTest: 0.35, side: THREE.DoubleSide });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, sway);
    sh.vertexShader = patchVertex(sh.vertexShader);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vT; varying vec3 vTone;').replace('#include <map_fragment>', 'diffuseColor.a = texture2D(map, vT).a;');
  };
  return m;
}

/** Whole-tree billboard choosing one of four baked azimuths, lit with baked normals */
function impostorMaterials(k: 'a' | 'b', half: number): { mat: THREE.MeshStandardMaterial; depth: THREE.MeshDepthMaterial } {
  const near = k === 'a' ? 'uNearA' : 'uNearB';
  const vtx = (src: string) =>
    src
      .replace('#include <common>', `#include <common>\nvarying vec2 vT; varying vec3 vTone; varying vec3 vR; varying vec3 vU; uniform vec3 uFocus; uniform float ${near};`)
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
        float h = fract(sin(dot(ip.xz, vec2(12.9898, 78.233))) * 43758.5453); vTone = mix(vec3(0.72, 0.78, 0.7), vec3(1.22, 1.12, 0.95), h) * mix(0.62, 1.1, position.y * 0.5 + 0.5);
        vR = cr; vU = up;`.replace(/uTimeW/g, 'uWind')
      )
      .replace('uniform vec3 uFocus;', 'uniform vec3 uFocus; uniform float uWind; uniform vec3 uFogSunDir;')
      // instanceMatrix rotation must not spin the billboard: apply translation + uniform scale only
      .replace('#include <project_vertex>', 'vec4 mvPosition = viewMatrix * vec4(ip + transformed * is, 1.0); gl_Position = projectionMatrix * mvPosition;')
      .replace('#include <worldpos_vertex>', '#if defined( USE_ENVMAP ) || defined( DISTANCE ) || defined ( USE_SHADOWMAP ) || defined ( USE_TRANSMISSION ) || NUM_SPOT_LIGHT_COORDS > 0\nvec4 worldPosition = vec4(ip + transformed * is + uFogSunDir * 3.0, 1.0);\n#endif');
  const map = Assets.tex[`tree_${k}_imp`];
  const mat = new THREE.MeshStandardMaterial({ map, roughness: 0.75, metalness: 0, alphaTest: 0.33, alphaToCoverage: quality.msaa > 0, side: THREE.DoubleSide });
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, sway, { tN: { value: Assets.tex[`tree_${k}_impn`] } });
    sh.vertexShader = vtx(sh.vertexShader);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vT; varying vec3 vTone; varying vec3 vR; varying vec3 vU; uniform sampler2D tN; float gLeaf;')
      .replace('#include <map_fragment>', ALPHA_MAP(TREE_TINT[k], 1024))
      .replace(
        '#include <normal_fragment_maps>',
        'vec3 bn = texture2D(tN, vT).xyz * 2.0 - 1.0; vec3 wn = normalize(vR * bn.x + vU * (bn.y + 0.25) + cross(vR, vU) * max(bn.z, 0.1)); normal = normalize((viewMatrix * vec4(wn, 0.0)).xyz);'
      )
      .replace('#include <lights_fragment_end>', TRANSLUCENCY);
  };
  return { mat, depth: depthFor(vtx, map) };
}

/** Camera-facing photographic leaf clusters surrounding the simplified scanned branches */
function clusterMaterials(k: 'a' | 'b'): { mat: THREE.MeshStandardMaterial; depth: THREE.MeshDepthMaterial } {
  const vtx = (src: string) =>
    src
      .replace('#include <common>', '#include <common>\nattribute vec3 aC; attribute vec2 aQ; varying vec2 vT; varying vec3 vTone; varying vec3 vNw; uniform float uWind; uniform vec3 uFogSunDir;')
      .replace(
        '#include <begin_vertex>',
        `
        vec3 cr = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]), cu = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        float is = length(instanceMatrix[1].xyz); vec3 wc = (instanceMatrix * vec4(aC, 1.0)).xyz;
        float ro = aQ.y; vec2 pq = mat2(cos(ro), -sin(ro), sin(ro), cos(ro)) * position.xy;
        wc += vec3(sin(uWind * 1.3 + wc.x * 0.4), sin(uWind * 1.9 + wc.z * 0.5) * 0.4, cos(uWind * 1.1 + wc.z * 0.4)) * 0.045 * is;
        vec3 wp = wc + (cr * pq.x + cu * pq.y) * position.z * is; vec3 transformed = wp;
        vT = uv; vNw = normalize(mat3(instanceMatrix) * normal / is + vec3(0.0, 0.25, 0.0)); vTone = vec3(mix(0.62, 1.12, aQ.x));`
      )
      .replace('#include <project_vertex>', 'vec4 mvPosition = viewMatrix * vec4(wp, 1.0); gl_Position = projectionMatrix * mvPosition;')
      .replace('#include <worldpos_vertex>', '#if defined( USE_ENVMAP ) || defined( DISTANCE ) || defined ( USE_SHADOWMAP ) || defined ( USE_TRANSMISSION ) || NUM_SPOT_LIGHT_COORDS > 0\nvec4 worldPosition = vec4(wp + uFogSunDir * 1.3 * is, 1.0);\n#endif');
  const map = Assets.tex[`tree_${k}_card`];
  const mat = new THREE.MeshStandardMaterial({ map, roughness: 0.62, metalness: 0, alphaTest: 0.35, alphaToCoverage: quality.msaa > 0, side: THREE.DoubleSide });
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, sway);
    sh.vertexShader = vtx(sh.vertexShader);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vT; varying vec3 vTone; varying vec3 vNw; float gLeaf;')
      .replace('#include <map_fragment>', ALPHA_MAP(TREE_TINT[k], 1024))
      .replace('#include <normal_fragment_maps>', 'normal = normalize((viewMatrix * vec4(vNw + (diffuseColor.rgb - 0.06) * 1.5, 0.0)).xyz);')
      .replace('#include <lights_fragment_end>', TRANSLUCENCY);
  };
  return { mat, depth: depthFor(vtx, map) };
}

function clusterGeometry(t: TreeAsset): THREE.BufferGeometry {
  const pos: number[] = [], nrm: number[] = [], uv: number[] = [], c: number[] = [], q: number[] = [], idx: number[] = [];
  const mean = new THREE.Vector3();
  t.clusters.forEach((k) => mean.add(new THREE.Vector3(k[0], k[1], k[2])));
  mean.divideScalar(t.clusters.length);
  let top = 0;
  t.clusters.forEach((k) => (top = Math.max(top, k[1])));
  t.clusters.forEach((k, i) => {
    const n = new THREE.Vector3(k[0], k[1], k[2]).sub(mean).normalize();
    const size = t.card * (0.8 + 0.45 * Math.sqrt(k[3]));
    const tile = i % 4;
    const v = pos.length / 3;
    for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      pos.push(x, y, size);
      nrm.push(n.x, n.y, n.z);
      uv.push((tile % 2) * 0.5 + (x * 0.498 + 0.5) * 0.5, 1 - (Math.floor(tile / 2) * 0.5 + (0.5 - y * 0.498) * 0.5));
      c.push(k[0], k[1], k[2]);
      q.push(Math.min(1, Math.max(0, (k[1] / top - 0.3) * 1.3)), i * 2.4);
    }
    idx.push(v, v + 1, v + 2, v, v + 2, v + 3);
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

/** Pinnate coconut frond: midrib with individually drooping leaflets */
function frondTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 1024;
  const x = c.getContext('2d')!;
  x.fillStyle = 'rgba(58,84,28,0.004)';
  x.fillRect(0, 0, 256, 1024);
  const rnd = seededRand(77);
  for (let i = 0; i < 150; i++) {
    const t = i / 150;
    const y = 1010 - t * 985;
    const len = 122 * Math.pow(Math.sin(Math.min(1, t * 0.93 + 0.1) * Math.PI), 0.55) * (0.86 + rnd() * 0.16);
    for (const sd of [-1, 1]) {
      if (rnd() < 0.05) continue;
      const sweep = 34 + t * 58 + rnd() * 14;
      const v = rnd();
      const g = x.createLinearGradient(128, y, 128 + sd * len, y - sweep);
      g.addColorStop(0, `rgb(${70 + v * 22},${100 + v * 26},${30 + v * 10})`);
      g.addColorStop(0.75, `rgb(${62 + v * 30},${92 + v * 32},${26 + v * 12})`);
      g.addColorStop(1, `rgb(${128 + v * 30},${122 + v * 20},58)`);
      x.fillStyle = g;
      x.beginPath();
      x.moveTo(128, y + 4.4);
      x.quadraticCurveTo(128 + sd * len * 0.5, y - sweep * 0.28 + 3.5, 128 + sd * len, y - sweep);
      x.quadraticCurveTo(128 + sd * len * 0.45, y - sweep * 0.42 - 3, 128, y - 3.4);
      x.fill();
    }
  }
  x.strokeStyle = '#a79a55';
  x.lineWidth = 5;
  x.beginPath();
  x.moveTo(128, 1024);
  x.lineTo(128, 30);
  x.stroke();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = quality.anisotropy;
  return t;
}

/** Leaning coconut palm; `segs` controls frond tessellation for LOD */
function palmGeometry(segs: number, fronds: number, radial: number): { trunk: THREE.BufferGeometry; crown: THREE.BufferGeometry } {
  const H = 9.4;
  const lean = (t: number) => new THREE.Vector3(1.75 * t * t, H * t, 0.35 * Math.sin(t * 2.4));
  const rings = radial > 5 ? 14 : 4;
  const pos: number[] = [], nrm: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let i = 0; i <= rings; i++) {
    const t = i / rings;
    const c = lean(t);
    const r = 0.125 + 0.05 * (1 - t) + 0.17 * Math.pow(1 - t, 9) + (i % 2 ? 0.006 : 0) + (t > 0.95 ? 0.05 : 0);
    for (let k = 0; k <= radial; k++) {
      const a = (k / radial) * Math.PI * 2;
      pos.push(c.x + Math.cos(a) * r, c.y, c.z + Math.sin(a) * r);
      nrm.push(Math.cos(a), 0, Math.sin(a));
      uv.push(k / radial, t * 7);
      if (i < rings && k < radial) {
        const v = i * (radial + 1) + k;
        idx.push(v, v + radial + 1, v + 1, v + 1, v + radial + 1, v + radial + 2);
      }
    }
  }
  const mk = (p: number[], n: number[], u: number[], ix: number[]) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(u, 2));
    g.setIndex(ix);
    return g;
  };
  const trunk = mk(pos, nrm, uv, idx);

  const P: number[] = [], N: number[] = [], U: number[] = [], I: number[] = [];
  const top = lean(1);
  const rnd = seededRand(4242);
  for (let f = 0; f < fronds; f++) {
    const tier = f / fronds; // 0 = young upright, 1 = old hanging
    const az = f * 2.39996 + rnd() * 0.3;
    const L = 3.7 + rnd() * 0.9 - Math.abs(tier - 0.5) * 0.7;
    const up0 = 1.18 - tier * 1.55;
    const droop = 1.25 + tier * 0.75 + rnd() * 0.25;
    const dir = new THREE.Vector3(Math.cos(az), 0, Math.sin(az));
    const side = new THREE.Vector3(-Math.sin(az), 0, Math.cos(az));
    const twist = (rnd() - 0.5) * 0.7;
    const p = top.clone();
    const v0 = P.length / 3;
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const ang = up0 - droop * t * (0.35 + 0.65 * t) * 1.35;
      const fwd = dir.clone().multiplyScalar(Math.cos(ang)).add(new THREE.Vector3(0, Math.sin(ang), 0));
      if (i) p.addScaledVector(fwd, L / segs);
      const sd = side.clone().applyAxisAngle(fwd, twist * t);
      const nm = new THREE.Vector3().crossVectors(sd, fwd).normalize();
      if (nm.y < 0) nm.negate();
      const w = 0.72;
      const fold = 0.20 + 0.32 * t; // leaflets hang in a shallow V
      for (const k of [-1, 0, 1]) {
        const q = p.clone().addScaledVector(sd, k * w).addScaledVector(nm, -Math.abs(k) * fold);
        P.push(q.x, q.y, q.z);
        const n = nm.clone().addScaledVector(sd, k * 0.45).addScaledVector(dir, 0.15).normalize();
        N.push(n.x, n.y, n.z);
        U.push(k * 0.5 + 0.5, t);
      }
      if (i < segs) {
        const v = v0 + i * 3;
        I.push(v, v + 3, v + 1, v + 1, v + 3, v + 4, v + 1, v + 4, v + 2, v + 2, v + 4, v + 5);
      }
    }
  }
  return { trunk, crown: mk(P, N, U, I) };
}

function palmMaterials(near: boolean): { trunk: THREE.MeshStandardMaterial; crown: THREE.MeshStandardMaterial; crownDepth: THREE.MeshDepthMaterial; trunkDepth: THREE.MeshDepthMaterial } {
  const cull = near ? '' : 'if (distance(instanceMatrix[3].xz, uFocus.xz) < uNearP) transformed *= 0.0;';
  const vtx = (src: string) =>
    src
      .replace('#include <common>', '#include <common>\nvarying vec2 vT; varying vec3 vTone; uniform float uWind, uNearP; uniform vec3 uFocus;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        { vec2 ip = instanceMatrix[3].xz; float ht = max(0.0, position.y - 2.0) * 0.012; float out1 = length(position.xz - vec2(1.75, 0.0));
        transformed.x += sin(uWind * 1.1 + ip.x * 0.2) * ht; transformed.y += sin(uWind * 2.3 + position.x * 1.7 + position.z * 2.1 + ip.y) * 0.035 * out1 * step(7.0, position.y);
        ${cull}
        vT = uv; float h = fract(sin(dot(ip, vec2(12.9898, 78.233))) * 43758.5453); vTone = mix(vec3(0.85, 0.9, 0.85), vec3(1.15, 1.08, 0.95), h) * mix(0.75, 1.05, uv.y); }`
      );
  const map = frondShared ?? (frondShared = frondTexture());
  const crown = new THREE.MeshStandardMaterial({ map, roughness: 0.5, alphaTest: 0.33, alphaToCoverage: quality.msaa > 0, side: THREE.DoubleSide });
  crown.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, sway);
    sh.vertexShader = vtx(sh.vertexShader);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vT; varying vec3 vTone; float gLeaf;')
      .replace('#include <map_fragment>', ALPHA_MAP('vec3(1.0)', 512) + ' gLeaf = 1.0;')
      .replace('#include <lights_fragment_end>', TRANSLUCENCY);
  };
  const S = Assets.surfaces.palmbark;
  const trunk = new THREE.MeshStandardMaterial({ map: S.diff, normalMap: S.nor, color: '#b8ab99', roughness: 0.9 });
  trunk.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, sway);
    sh.vertexShader = vtx(sh.vertexShader);
  };
  return { trunk, crown, crownDepth: depthFor(vtx, map), trunkDepth: (() => {
    const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, sway);
      sh.vertexShader = vtx(sh.vertexShader);
    };
    return m;
  })() };
}
let frondShared: THREE.CanvasTexture | null = null;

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
    // Lady Buddha plaza clearance
    const [buddhaX, buddhaZ] = latLonToWorld(16.1003, 108.2778);

    const isRestricted = (x: number, z: number): boolean => {
      // Clear Lady Buddha courtyard
      if (Math.hypot(x - buddhaX, z - buddhaZ) < 110) return true;
      // Clear runway safety corridors (±165m)
      for (const [x1, z1, x2, z2] of runwaySegs) {
        if (distToSegment(x, z, x1, z1, x2, z2) < 165) return true;
      }
      // Clear fallback airport apron box even if landuse lacks polygons
      if (x > -3600 && x < -2380 && z > -150 && z < 3700) return true;
      // Clear any OSM airport landuse polygon
      for (const ap of airportPolys) {
        if (pointInRing(x, z, ap.polygon)) return true;
      }
      return false;
    };

    // 1. Dense lush coconut palm groves along My Khe Beach, Pham Van Dong & eastern shoreline
    const beachAreas = landuse.areas.filter((a) => a.kind === 'beach');
    for (const b of beachAreas) {
      if (b.polygon.length < 3) continue;
      let x0 = Infinity;
      let x1 = -Infinity;
      let z0 = Infinity;
      let z1 = -Infinity;
      for (const [px, pz] of b.polygon) {
        if (px < x0) x0 = px;
        if (px > x1) x1 = px;
        if (pz < z0) z0 = pz;
        if (pz > z1) z1 = pz;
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

    // Lush My Khe / Võ Nguyên Giáp beachfront palm line clusters every ~20m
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

    // 2. Tropical broadleaf trees inside OSM parks, grass & forests (strictly outside airport!)
    const greenAreas = landuse.areas.filter(
      (a) => a.kind === 'park' || a.kind === 'forest' || a.kind === 'grass'
    );
    for (const area of greenAreas) {
      if (area.polygon.length < 3 || trees.length >= 5200) continue;
      let x0 = Infinity;
      let x1 = -Infinity;
      let z0 = Infinity;
      let z1 = -Infinity;
      for (const [px, pz] of area.polygon) {
        if (px < x0) x0 = px;
        if (px > x1) x1 = px;
        if (pz < z0) z0 = pz;
        if (pz > z1) z1 = pz;
      }
      const densityDiv = area.kind === 'park' ? 420 : 900;
      const attempts = Math.min(420, Math.max(8, Math.round(((x1 - x0) * (z1 - z0)) / densityDiv)));
      for (let i = 0; i < attempts && trees.length < 5200; i++) {
        const px = x0 + rand() * (x1 - x0);
        const pz = z0 + rand() * (z1 - z0);
        if (!pointInRing(px, pz, area.polygon)) continue;
        if (isRestricted(px, pz)) continue;
        const h = terrain.getTerrainHeight(px, pz);
        if (h < 0.8 || water.isWater(px, pz) || roads.isOnRoad(px, pz, 4) || this.buildings.getRoofHeight(px, pz) > 0) continue;
        trees.push({
          x: px,
          y: h - 0.2,
          z: pz,
          s: 0.55 + rand() * 0.45,
          ry: rand() * Math.PI * 2,
        });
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
    const far = palmGeometry(3, 13, 4), nr = palmGeometry(9, 24, 9);
    const fm = palmMaterials(false), nm = palmMaterials(true);
    this.addFar(far.trunk, fm.trunk, fm.trunkDepth, this.plants.palm, 14, 'PalmTrunks');
    this.addFar(far.crown, fm.crown, fm.crownDepth, this.plants.palm, 14, 'PalmCrowns');
    const nt = new THREE.InstancedMesh(nr.trunk, nm.trunk, nearCap);
    const nc = new THREE.InstancedMesh(nr.crown, nm.crown, nearCap);
    nc.customDepthMaterial = nm.crownDepth;
    this.addNear('palm', [nt, nc]);

    this.buildGrass();
    scene.add(this.group);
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
    for (const m of meshes) {
      m.count = 0;
      m.castShadow = m.receiveShadow = true;
      m.frustumCulled = false;
      m.name = `Near_${k}`;
      this.group.add(m);
      this.nearMeshes[k].push(m);
    }
  }

  private buildGrass(): void {
    const n = quality.level === 'high' ? 7000 : quality.level === 'medium' ? 5000 : 0;
    const card = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
    const geo = mergeGeometries([card, card.clone().rotateY(Math.PI / 3), card.clone().rotateY(-Math.PI / 3)])!;
    const nrm = geo.attributes.normal;
    for (let i = 0; i < nrm.count; i++) nrm.setXYZ(i, 0, 1, 0);
    const mat = new THREE.MeshStandardMaterial({ map: grassTexture(), alphaTest: 0.3, alphaToCoverage: quality.msaa > 0, side: THREE.DoubleSide, roughness: 0.8 });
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
        const reach = k === 'palm' ? 70 : k === 'a' ? 60 : 45;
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

  getStats(): { palms: number; trees: number } {
    return { palms: this.palmCount, trees: this.treeCount };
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

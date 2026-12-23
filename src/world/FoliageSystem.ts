import { fadeBeforePlayer } from '../render/chaseFade';
import * as THREE from 'three';
import type { LanduseData, RoadsData } from '../core/types';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { HERO_DECKS, LANDMARKS, latLonToWorld } from '../core/geo';
import { Assets } from '../render/Assets';
import { quality } from '../render/quality';
import type { BuildingSystem } from './BuildingSystem';
import { pointInRing, type TerrainSystem } from './TerrainSystem';
import type { WaterSystem } from './WaterSystem';
import { PAVEMENT, type RoadSystem } from './RoadSystem';
import { StreetProps } from './streetProps';
import { LEAF_GLOSS, SPECIES, TRANSLUCENCY, impostorMaterials, speciesGeometry, treeMaterial, vegUniforms, type SpeciesName } from './streetTrees';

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
}

const sway = { ...vegUniforms, uNearP: { value: 0 } };

/** Keeps distant alpha-tested foliage full instead of dissolving as mip levels average alpha away */
const ALPHA_MAP = (tint: string, size: number) => /* glsl */ `
  vec4 tc = texture2D(map, vT); vec2 dd = fwidth(vT) * ${size.toFixed(1)}; float ml = max(0.0, log2(max(dd.x, dd.y)));
  diffuseColor.a = clamp(tc.a * (1.0 + ml * 0.16), 0.0, 1.0);
  gLeaf = smoothstep(0.0, 0.035, tc.g - tc.r * 0.80);
  diffuseColor.rgb = mix(tc.rgb, tc.rgb * ${tint}, gLeaf) * vTone;
  diffuseColor.rgb = mix(vec3(dot(diffuseColor.rgb, vec3(0.3, 0.6, 0.1))), diffuseColor.rgb, 0.82) * 0.88;`;

/**
 * Dual-zone pinnate coconut frond atlas (512 x 1024):
 *  - left half u [0, 0.5]: vibrant coastal coconut green live frond w/ pale yellow-green midrib & tapered leaflets
 *  - right half u [0.5, 1.0]: warm dry amber-brown dead-skirt frond hanging beneath the crown
 */
export function frondAtlasTexture(): THREE.CanvasTexture {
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
export function palmGeometry(near: boolean): PalmGeometries {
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

/** Near coconut palms; like every tree they cast their shadow through the impostor */
function palmMaterials(): { trunk: THREE.MeshStandardMaterial; crown: THREE.MeshStandardMaterial; coconut: THREE.MeshStandardMaterial } {
  const vtx = (src: string) =>
    src
      .replace('#include <common>', '#include <common>\nvarying vec2 vT; varying vec3 vTone; uniform float uWind; uniform vec3 uFogSunDir;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        { vec2 ip = instanceMatrix[3].xz; float ht = max(0.0, position.y - 2.0) * 0.012; float out1 = length(position.xz - vec2(1.8, 0.0));
        transformed.x += sin(uWind * 1.1 + ip.x * 0.2) * ht; transformed.y += sin(uWind * 2.3 + position.x * 1.7 + position.z * 2.1 + ip.y) * 0.038 * out1 * step(7.0, position.y);
        vT = uv;
        float h = fract(sin(dot(ip, vec2(12.9898, 78.233))) * 43758.5453);
        vTone = mix(vec3(0.86, 0.92, 0.85), vec3(1.16, 1.10, 0.94), h) * mix(0.80, 1.06, uv.y); }`
      )
      .replace('#include <worldpos_vertex>', '#if defined( USE_ENVMAP ) || defined ( USE_SHADOWMAP ) || NUM_SPOT_LIGHT_COORDS > 0\nvec4 worldPosition = instanceMatrix * vec4(transformed, 1.0); worldPosition.xyz += uFogSunDir * 4.0;\n#endif');
  const patch = (m: THREE.MeshStandardMaterial, key: string, frag?: (s: string) => string) => {
    m.customProgramCacheKey = () => key;
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, sway);
      sh.vertexShader = vtx(sh.vertexShader);
      if (frag) sh.fragmentShader = frag(sh.fragmentShader);
      fadeBeforePlayer(sh);
    };
    return m;
  };
  const S = Assets.surfaces.palmbark, map = frondShared ?? (frondShared = frondAtlasTexture());
  return {
    crown: patch(new THREE.MeshStandardMaterial({ map, roughness: 0.48, alphaTest: 0.33, alphaToCoverage: quality.msaa > 0, side: THREE.DoubleSide }), 'palm-crown', (f) =>
      f
        .replace('#include <common>', '#include <common>\nvarying vec2 vT; varying vec3 vTone; float gLeaf;')
        .replace('#include <map_fragment>', ALPHA_MAP('vec3(1.0)', 1024) + ' gLeaf = 1.0;')
        .replace('#include <lights_physical_fragment>', LEAF_GLOSS)
        .replace('#include <lights_fragment_end>', TRANSLUCENCY)
    ),
    trunk: patch(new THREE.MeshStandardMaterial({ map: S.diff, normalMap: S.nor, color: '#bfb09c', roughness: 0.88 }), 'palm-trunk'),
    coconut: patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.52, metalness: 0.04 }), 'palm-coconut'),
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

const REACH: Record<SpeciesName, number> = { bang: 52, phuong: 58, banglang: 46, xacu: 56, jungle: 60, banana: 34, coconut: 66, royal: 60 };
const NEAR_BIN = 64;

function hashText(t: string): number {
  let h = 5;
  for (let i = 0; i < t.length; i++) h = (Math.imul(h, 33) ^ t.charCodeAt(i)) >>> 0;
  return h;
}

/** Which tree a street is planted with: Da Nang plants whole streets with one species */
function streetSpecies(name: string, seed: number): [SpeciesName, SpeciesName] {
  if (/Võ Nguyên Giáp|Hoàng Sa|Trường Sa/.test(name)) return ['coconut', 'royal'];
  if (/Nguyễn Văn Linh|Lê Duẩn|Điện Biên Phủ/.test(name)) return ['royal', 'bang'];
  if (/Bạch Đằng|Trần Hưng Đạo/.test(name)) return ['bang', 'phuong'];
  if (/Trần Phú|2 Tháng 9|Quang Trung|Hùng Vương/i.test(name)) return ['xacu', 'phuong'];
  return ([['banglang', 'bang'], ['bang', 'banglang'], ['phuong', 'xacu'], ['xacu', 'bang'], ['banglang', 'phuong']] as [SpeciesName, SpeciesName][])[seed % 5];
}
const STREET_SCALE: Record<SpeciesName, number> = { bang: 0.8, phuong: 0.8, banglang: 0.92, xacu: 0.76, jungle: 0.6, banana: 0.9, coconut: 0.85, royal: 0.86 };

export class FoliageSystem {
  readonly group: THREE.Group;
  private treeCount = 0;
  private readonly plants = Object.fromEntries(SPECIES.map((s) => [s, [] as Plant[]])) as Record<SpeciesName, Plant[]>;
  private readonly bins = {} as Record<SpeciesName, Map<number, Plant[]>>;
  private readonly nearMeshes = {} as Record<SpeciesName, THREE.InstancedMesh[]>;
  private readonly props: StreetProps;
  private grass!: THREE.InstancedMesh;
  private readonly lastFocus = new THREE.Vector3(1e9, 0, 0);
  private readonly lastGrass = new THREE.Vector3(1e9, 0, 0);

  constructor(
    scene: THREE.Scene,
    private readonly terrain: TerrainSystem,
    private readonly water: WaterSystem,
    private readonly roads: RoadSystem,
    landuse: LanduseData,
    private readonly buildings: BuildingSystem,
    roadsData?: RoadsData
  ) {
    this.group = new THREE.Group();
    this.group.name = 'DaNangFoliage';
    this.props = new StreetProps(this.group);

    const rand = seededRand(202607);
    const put = (k: SpeciesName, x: number, y: number, z: number, s: number) => this.plants[k].push({ x, y, z, s, ry: rand() * Math.PI * 2 });
    const palms = { length: 0, push: (p: Plant) => (palms.length++, put('coconut', p.x, p.y, p.z, p.s * 0.92)) };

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

    const apBox = airportPolys.map((ap) => {
      const xs = ap.polygon.map((p) => p[0]), zs = ap.polygon.map((p) => p[1]);
      return [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
    });
    // Nothing may grow up through a bridge deck, or between an arriving player and the landmark they came to see
    const clearways: [number, number, number, number, number][] = HERO_DECKS.map(([x1, z1, x2, z2, w]) => [x1, z1, x2, z2, w / 2 + 4]);
    for (const l of LANDMARKS) {
      if (l.defaultMode === 'plane' || l.defaultMode === 'boat') continue;
      const [sx, sz] = latLonToWorld(l.spawnLat, l.spawnLon), fx = Math.sin(l.heading), fz = -Math.cos(l.heading);
      clearways.push([sx - fx * 14, sz - fz * 14, sx + fx * 12, sz + fz * 12, 12], [sx, sz, sx + fx * 60, sz + fz * 60, 7]);
    }
    const isRestricted = (x: number, z: number): boolean => {
      for (const [x1, z1, x2, z2, r] of clearways) if (distToSegment(x, z, x1, z1, x2, z2) < r) return true;
      if (Math.hypot(x - buddhaX, z - buddhaZ) < 110 || Math.hypot(x - buddhaX + 86, z - buddhaZ - 32) < 52) return true; // statue, pagoda courtyard
      for (const [x1, z1, x2, z2] of runwaySegs) {
        if (distToSegment(x, z, x1, z1, x2, z2) < 170) return true;
      }
      if (x > -3650 && x < -2280 && z > -240 && z < 3850) return true;
      for (let i = 0; i < airportPolys.length; i++) {
        const b = apBox[i];
        if (x >= b[0] && x <= b[1] && z >= b[2] && z <= b[3] && pointInRing(x, z, airportPolys[i].polygon)) return true;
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
        if (pz > -1480 && pz < 1710 && [10, 20, 30, 40].some((d) => water.isWater(px + d, pz))) continue; // umbrella rows
        palms.push({ x: px, y: h - 0.3, z: pz, s: 1.05 + rand() * 0.65, ry: rand() * Math.PI * 2 });
      }
    }

    // Lush My Khe / Võ Nguyên Giáp beachfront palm line clusters
    for (let z = -2400; z <= 3200 && palms.length < 1550; z += 22) {
      for (let x = 2850; x >= 1500; x -= 20) {
        if (!water.isWater(x, z)) {
          const clusterCount = 2 + (rand() < 0.4 ? 1 : 0);
          for (let c = 0; c < clusterCount; c++) {
            // Along the resort strip the palms stand behind the rows of umbrellas
            const px = x - (z > -1480 && z < 1710 ? 44 : 14) - rand() * (z > -1480 && z < 1710 ? 34 : 52);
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

    // 2. Parks and greens: mixed specimen trees with flowering shrubs beneath
    const greenAreas = landuse.areas.filter((a) => a.kind === 'park' || a.kind === 'forest' || a.kind === 'grass');
    const parkMix: SpeciesName[] = ['xacu', 'bang', 'phuong', 'xacu', 'banglang', 'royal', 'coconut', 'bang'];
    let parkTrees = 0;
    for (const area of greenAreas) {
      if (area.polygon.length < 3 || parkTrees >= 5200) continue;
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (const [px, pz] of area.polygon) {
        if (px < x0) x0 = px; if (px > x1) x1 = px;
        if (pz < z0) z0 = pz; if (pz > z1) z1 = pz;
      }
      const attempts = Math.min(420, Math.max(8, Math.round(((x1 - x0) * (z1 - z0)) / (area.kind === 'park' ? 260 : 700))));
      for (let i = 0; i < attempts && parkTrees < 5200; i++) {
        const px = x0 + rand() * (x1 - x0), pz = z0 + rand() * (z1 - z0);
        if (!pointInRing(px, pz, area.polygon) || isRestricted(px, pz)) continue;
        const h = terrain.getTerrainHeight(px, pz);
        if (h < 0.8 || water.isWater(px, pz) || roads.isOnRoad(px, pz, 4) || this.built(px, pz, 3)) continue;
        parkTrees++;
        if (area.kind !== 'forest' && rand() < 0.4) this.props.add(rand() < 0.5 ? 'bougain' : 'shrub', { x: px + 2.5, y: terrain.getTerrainHeight(px + 2.5, pz), z: pz, ry: rand() * 6.28, s: 0.8 + rand() * 0.7 });
        put(area.kind === 'forest' ? 'jungle' : parkMix[Math.floor(rand() * parkMix.length)], px, h - 0.05, pz, 0.7 + rand() * 0.35);
      }
    }

    // 3. Closed canopy across Son Tra Peninsula & Marble Mountains
    const { minX, maxX, minZ, maxZ } = terrain.meta;
    const forestCap = quality.level === 'high' ? 38000 : quality.level === 'medium' ? 24000 : 13000;
    for (let i = 0, n = 0; i < forestCap * 5 && n < forestCap; i++) {
      const px = Math.max(minX + 100, 1200) + rand() * Math.max(100, maxX - 1300);
      const pz = minZ + 200 + rand() * (maxZ - minZ - 400);
      const h = terrain.getTerrainHeight(px, pz);
      if (h < 17 || h > 690 || isRestricted(px, pz) || roads.isOnRoad(px, pz, 6)) continue;
      put(rand() < 0.86 ? 'jungle' : 'xacu', px, h - 1.4, pz, 0.85 + rand() * 0.65);
      n++;
    }

    if (roadsData) {
      this.plantStreets(roadsData, put, isRestricted, rand);
      this.furnishJunctions();
    }
    this.furnishQuay(put, rand);
    for (const l of roads.lamps) this.props.add('lamp', { x: l.x, y: l.y, z: l.z, ry: l.rotY });
    roads.poles.forEach((p, i) => {
      this.props.add('pole', { x: p.x, y: p.y, z: p.z, ry: p.rotY });
      if (i % 9 === 4) this.props.add('transformer', { x: p.x, y: p.y, z: p.z, ry: p.rotY });
    });
    this.props.build();

    for (const k of SPECIES) {
      const m = new Map<number, Plant[]>();
      for (const p of this.plants[k]) {
        const key = Math.floor(p.x / NEAR_BIN) * 4096 + Math.floor(p.z / NEAR_BIN), l = m.get(key);
        if (l) l.push(p);
        else m.set(key, [p]);
      }
      this.bins[k] = m;
      if (k !== 'coconut') this.treeCount += this.plants[k].length;
    }
    this.buildImpostors();
    const tree = treeMaterial(3.6), low = treeMaterial(1.6);
    for (const k of SPECIES) {
      if (k === 'coconut') continue;
      this.addNear(k, [new THREE.InstancedMesh(speciesGeometry(k), k === 'banana' ? low : tree, quality.nearTrees)]);
    }
    const palm = palmGeometry(true), pm = palmMaterials();
    this.addNear('coconut', [
      new THREE.InstancedMesh(palm.trunk, pm.trunk, quality.nearTrees),
      new THREE.InstancedMesh(palm.crown, pm.crown, quality.nearTrees),
      new THREE.InstancedMesh(palm.coconuts!, pm.coconut, quality.nearTrees),
    ]);

    this.buildGrass();
    scene.add(this.group);
  }

  /** Any building within `r` of the point? */
  private built(x: number, z: number, r: number): boolean {
    for (const [dx, dz] of [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]]) if (this.buildings.getRoofHeight(x + dx, z + dz) > 0) return true;
    return false;
  }

  /** Kerbside trees, pavement trade and the gardens behind the street fronts */
  private plantStreets(data: RoadsData, put: (k: SpeciesName, x: number, y: number, z: number, s: number) => void, isRestricted: (x: number, z: number) => boolean, rand: () => number): void {
    const { roads, terrain, water, props } = this;
    const taken = new Set<number>();
    const slot = (x: number, z: number) => Math.floor(x / 3) * 16384 + Math.floor(z / 3);
    for (const p of [...roads.lamps, ...roads.poles]) taken.add(slot(p.x, p.z));
    const awn = [0xc9392b, 0x116b52, 0x1c4e8a, 0xd99c26, 0xe6dfd0, 0x287a8c], stool = [0xc82822, 0xc82822, 0x1958a8, 0x1a7a52, 0xd16b24];
    const pick = (a: number[]) => a[Math.floor(rand() * a.length)];
    let gardens = 0;
    for (const r of data.roads) {
      const walk = PAVEMENT[r.cls];
      if (!walk || r.bridge) continue;
      const name = r.name ?? '', seed = hashText(name || r.id), [first, second] = streetSpecies(name, seed), major = r.cls !== 'residential';
      const half = (r.width || 7) / 2, core = Math.hypot(r.points[0][0] - 300, r.points[0][1]) < 5200;
      const busy = /Bạch Đằng|Trần Phú|Nguyễn Văn Linh|Lê Duẩn|Võ Nguyên Giáp|Hùng Vương|Phan Châu Trinh|An Thượng/.test(name) ? 1 : major ? 0.55 : 0.28;
      let toStop = 120 + (seed % 300);
      for (let i = 1; i < r.points.length; i++) {
        const [ax, az] = r.points[i - 1], [bx, bz] = r.points[i], L = Math.hypot(bx - ax, bz - az);
        if (L < 6) continue;
        const tx = (bx - ax) / L, tz = (bz - az) / L;
        for (const sd of [-1, 1]) {
          const nx = -tz * sd, nz = tx * sd, face = Math.atan2(-nx, -nz);
          /** Ground level at a kerb offset, or null where something else already claims the spot */
          const site = (s: number, off: number, pad: number): [number, number, number] | null => {
            const x = ax + tx * s + nx * off, z = az + tz * s + nz * off, k = slot(x, z);
            if (taken.has(k)) return null;
            const g = terrain.getTerrainHeight(x, z);
            if (g < 0.8 || g > 17 || roads.onAsphalt(x, z, pad) || this.buildings.getRoofHeight(x, z) > 0 || isRestricted(x, z)) return null; // water is carved below 0.8 m
            taken.add(k);
            const top = roads.getRoadHeight(x, z, g);
            return [x, Math.max(g, top), z];
          };
          const gap = major ? 13 : 21;
          for (let s = 5 + rand() * gap * 0.7; s < L - 4; s += gap * (0.8 + rand() * 0.45)) {
            if (rand() < (major ? 0.14 : core ? 0.3 : 0.6)) continue;
            const p = site(s, half + 0.85, 0.6);
            if (!p) continue;
            const k = rand() < 0.78 ? first : second;
            put(k, p[0], p[1] - 0.02, p[2], STREET_SCALE[k] * (major ? 1 : 0.8) * (0.85 + rand() * 0.32));
            if (core) props.add('pit', { x: p[0], y: p[1], z: p[2], ry: face });
          }
          if (core) for (let s = 7 + rand() * 20; s < L - 6; s += 13 + rand() * 24) {
            if (rand() > busy) continue;
            const p = site(s, half + 1.75, 1.3);
            if (!p) continue;
            const t = rand(), at = { x: p[0], y: p[1], z: p[2] };
            if (t < 0.42) {
              props.add('cafe', { ...at, ry: rand() * 6.28, tint: pick(stool) });
              const q = site(s + 3.1, half + 1.7, 1.3);
              if (q) props.add('cafe', { x: q[0], y: q[1], z: q[2], ry: rand() * 6.28, tint: pick(stool) });
              if (rand() < 0.6) props.add('parasol', { ...at, ry: rand(), tint: pick(awn), s: 0.95 + rand() * 0.15 });
            } else if (t < 0.62) {
              props.add('cart', { ...at, ry: face + (rand() - 0.5) * 0.2, tint: pick(awn) });
              const q = site(s + 3.4, half + 1.8, 1.3);
              if (q) props.add('cafe', { x: q[0], y: q[1], z: q[2], ry: rand() * 6.28, tint: pick(stool) });
            } else if (t < 0.7) props.add('baskets', { ...at, ry: face });
            else if (t < 0.78) props.add('bin', { ...at, ry: face });
            else if (t < 0.92) {
              props.add('planter', { ...at, ry: 0 });
              props.add(rand() < 0.6 ? 'bougain' : 'shrub', { ...at, y: p[1] + 0.45, ry: rand() * 6.28, s: 0.85 });
            } else if (major) props.add('bench', { ...at, ry: face });
          }
          if (core && major) for (let s = 11; s < L - 8; s += 48) {
            const p = site(s, half + 0.35, 0.1);
            if (p) props.add('flag', { x: p[0], y: p[1], z: p[2], ry: face });
          }
          if (core && major && (toStop -= L / 2) < 0 && L > 24) {
            const p = site(L / 2, half + 1.55, 1);
            if (p && !this.built(p[0], p[2], 1.2)) {
              props.add('shelter', { x: p[0], y: p[1], z: p[2], ry: face, tint: pick(awn) });
              toStop = 420;
            }
          }
          // Back gardens: bananas, almonds and shade trees wherever no house stands
          if (gardens < 14000) for (let s = 4 + rand() * 12; s < L; s += 9 + rand() * 13) {
            const off = half + walk + 7 + rand() * 24, x = ax + tx * s + nx * off, z = az + tz * s + nz * off, g = terrain.getTerrainHeight(x, z);
            if (g < 1 || g > 17 || roads.isOnRoad(x, z, 3.5) || water.isWater(x, z) || isRestricted(x, z) || this.built(x, z, 2.6)) continue;
            const t = rand();
            put(t < 0.34 ? 'banana' : t < 0.56 ? 'xacu' : t < 0.74 ? 'bang' : t < 0.84 ? 'coconut' : t < 0.93 ? 'banglang' : 'phuong', x, g - 0.05, z, t < 0.34 ? 0.8 + rand() * 0.5 : 0.45 + rand() * 0.3);
            gardens++;
          }
        }
      }
    }
  }

  /** Mast signals on every approach of the main crossings, enamel name plates on the rest */
  private furnishJunctions(): void {
    const done: { x: number; z: number }[] = [], rank = { trunk: 4, primary: 3, secondary: 2, tertiary: 1 } as Record<string, number>;
    const ground = (x: number, z: number) => {
      const g = this.terrain.getTerrainHeight(x, z);
      return Math.max(g, this.roads.getRoadHeight(x, z, g));
    };
    for (const j of this.roads.junctions) {
      if (Math.hypot(j.x - 300, j.z) > 5200) continue;
      const wide = Math.max(...j.arms.map((a) => a.half)), ranks = j.arms.map((a) => rank[a.cls] ?? 0), streets = new Set(j.arms.map((a) => a.name).filter(Boolean));
      const lit = ranks.filter((k) => k >= 2).length >= 2 && ranks.filter((k) => k >= 1).length >= 3 && !done.some((d) => Math.hypot(d.x - j.x, d.z - j.z) < 45);
      if (lit) {
        done.push(j);
        for (const a of j.arms) {
          if (!a.inbound || !rank[a.cls]) continue;
          const d = wide + 4, x = j.x + a.dx * d + a.dz * (a.half + 0.55), z = j.z + a.dz * d - a.dx * (a.half + 0.55);
          if (this.roads.onAsphalt(x, z, 0.1)) continue;
          const s = { x, y: ground(x, z), z, ry: Math.atan2(a.dx, a.dz) };
          this.props.add('signal', s);
          this.props.add('lens', s);
        }
      }
      if (streets.size < 2) continue;
      const seen = new Set<string>();
      for (const a of j.arms) {
        if (!a.name || seen.has(a.name) || seen.size > 1) continue;
        const slot = this.props.nameSlot(a.name), x = j.x + a.dx * (wide + 1.3) + a.dz * (a.half + 0.7), z = j.z + a.dz * (wide + 1.3) - a.dx * (a.half + 0.7);
        if (slot < 0 || this.roads.onAsphalt(x, z, 0.1) || this.buildings.getRoofHeight(x, z) > 0) continue;
        seen.add(a.name);
        const s = { x, y: ground(x, z), z, ry: Math.atan2(-a.dz, a.dx), name: slot };
        this.props.add('nameplate', s);
        this.props.add('plate', s);
      }
    }
  }

  /** Railings, lanterns, benches, hedges and shade along the Han River esplanade */
  private furnishQuay(put: (k: SpeciesName, x: number, y: number, z: number, s: number) => void, rand: () => number): void {
    this.roads.quay.forEach((q, i) => {
      const nx = -Math.sin(q.rotY), nz = -Math.cos(q.rotY), at = (d: number, along = 0) => ({ x: q.x + nx * d + nz * along, y: q.y, z: q.z + nz * d - nx * along, ry: q.rotY });
      if (this.buildings.getRoofHeight(q.x + nx, q.z + nz) > 0) return;
      this.props.add('rail', at(0.25, 0));
      if (q.width < 5) return;
      if (i % 7 === 0) this.props.add('lantern', { ...at(1.1), ry: q.rotY + Math.PI / 2 });
      if (i % 11 === 4) this.props.add('bench', at(2.3));
      if (i % 22 === 9) this.props.add('bin', at(1));
      const inner = q.width - 0.7;
      if (i % 5 < 3) {
        this.props.add('hedgeKerb', at(inner));
        this.props.add(i % 25 < 5 ? 'bougain' : 'hedge', { ...at(inner), y: q.y + 0.1, s: 1 });
      }
      if (i % 4 === 1) {
        const p = at(q.width - 2.2);
        put((['bang', 'coconut', 'coconut', 'phuong', 'royal'] as const)[Math.floor(i / 4) % 5], p.x, p.y - 0.05, p.z, 0.72 + rand() * 0.25);
        this.props.add('pit', p);
      }
    });
  }

  private buildImpostors(): void {
    const { mat, depth } = impostorMaterials(), quad = new THREE.PlaneGeometry(2, 2), d = new THREE.Object3D();
    const cells = new Map<string, { p: Plant; k: number }[]>();
    SPECIES.forEach((s, k) => {
      for (const p of this.plants[s]) {
        const key = `${Math.floor(p.x / 700)},${Math.floor(p.z / 700)}`, l = cells.get(key);
        if (l) l.push({ p, k });
        else cells.set(key, [{ p, k }]);
      }
    });
    for (const l of cells.values()) {
      const geo = quad.clone(), kinds = new Float32Array(l.length), m = new THREE.InstancedMesh(geo, mat, l.length), box = new THREE.Box3();
      l.forEach(({ p, k }, i) => {
        d.position.set(p.x, p.y, p.z);
        d.rotation.set(0, p.ry, 0);
        d.scale.setScalar(p.s);
        d.updateMatrix();
        m.setMatrixAt(i, d.matrix);
        kinds[i] = k;
        box.expandByPoint(d.position);
      });
      geo.setAttribute('aS', new THREE.InstancedBufferAttribute(kinds, 1));
      m.boundingSphere = box.expandByScalar(18).getBoundingSphere(new THREE.Sphere());
      m.customDepthMaterial = depth;
      m.castShadow = true;
      m.receiveShadow = true;
      m.name = 'TreeImpostors';
      m.renderOrder = 0.4; this.group.add(m);
    }
  }

  private addNear(k: SpeciesName, meshes: THREE.InstancedMesh[]): void {
    for (const m of meshes) {
      m.count = 0;
      m.receiveShadow = true;
      m.frustumCulled = false;
      m.name = `Near_${k}`;
      m.renderOrder = 0.3; // after buildings, before the ground
      this.group.add(m);
    }
    this.nearMeshes[k] = meshes;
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
    this.grass.renderOrder = 0.35;
    this.group.add(this.grass);
  }

  /** Promotes plants near the camera to full geometry and scatters grass around the viewer */
  update(elapsed: number, camera: THREE.Vector3): void {
    sway.uWind.value = elapsed;
    this.props.update(camera);
    if (Math.hypot(camera.x - this.lastFocus.x, camera.z - this.lastFocus.z) > 9) {
      this.lastFocus.copy(camera);
      this.roads.setViewer(camera.x, camera.z);
      sway.uFocus.value.copy(camera);
      const d = new THREE.Object3D(), all: { p: Plant; q: number; k: number }[] = [];
      const high = camera.y - this.terrain.getTerrainHeight(camera.x, camera.z);
      SPECIES.forEach((s, k) => {
        const R = REACH[s], n = Math.ceil(R / NEAR_BIN), gx = Math.floor(camera.x / NEAR_BIN), gz = Math.floor(camera.z / NEAR_BIN);
        vegUniforms.uNear.value[k] = R;
        if (high < 70) for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) {
          for (const p of this.bins[s].get((gx + i) * 4096 + gz + j) ?? []) {
            const q = Math.hypot(p.x - camera.x, p.z - camera.z);
            if (q < R) all.push({ p, q, k });
          }
        }
        else vegUniforms.uNear.value[k] = 0;
      });
      // One shared budget: the closest trees of any species get real geometry
      all.sort((a, b) => a.q - b.q);
      const cap = quality.nearTrees;
      if (all.length > cap) for (let k = 0; k < SPECIES.length; k++) vegUniforms.uNear.value[k] = Math.min(vegUniforms.uNear.value[k], all[cap].q - 0.001);
      const counts = SPECIES.map(() => 0);
      for (const { p, k } of all.slice(0, cap)) {
        d.position.set(p.x, p.y, p.z);
        d.rotation.set(0, p.ry, 0);
        d.scale.setScalar(p.s);
        d.updateMatrix();
        for (const m of this.nearMeshes[SPECIES[k]]) m.setMatrixAt(counts[k], d.matrix);
        counts[k]++;
      }
      SPECIES.forEach((s, k) => {
        for (const m of this.nearMeshes[s]) {
          m.count = counts[k];
          m.visible = counts[k] > 0;
          m.instanceMatrix.needsUpdate = true;
        }
      });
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
    return { palms: this.plants.coconut.length + this.plants.royal.length, trees: this.treeCount, streetProps: this.props.count };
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

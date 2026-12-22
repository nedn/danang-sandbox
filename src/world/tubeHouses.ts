import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Assets } from '../render/Assets';
import { quality } from '../render/quality';
import { facadeUniforms } from './facadeMaterial';
import { BLADE_COLS, BLADE_ROWS, SIGN_COLS, SIGN_ROWS, buildBladeSignAtlas, buildGrilleAtlas, buildSignAtlas } from './signAtlas';

/**
 * Vietnamese tube houses (nhà ống) assembled the way achrefelouafi/ProceduralBuildingsThreeJS (MIT) builds its
 * apartment block: a plain shell plus a kit of small instanced facade modules picked by a seeded grammar
 * (slabs, balconies, grilles, window cages, AC units, laundry, awnings, signs, rooftop tanks).
 *
 * The shells are instanced per map chunk and always drawn; the kit is streamed around the camera.
 */

/** Ground floor height, upper floor height and parapet height shared with the facade shader */
export const GROUND_H = 3.7;
export const FLOOR_H = 3.35;
export const PARAPET = 0.95;
/** How far shells reach below the pavement, so sloping lots never show a gap */
export const SKIRT = 1.5;

/** Roof sheets are a few triangles each, so they batch into bigger tiles than the walls */
const ROOF_CHUNK = 1100;

export type RoofKind = 0 | 1 | 2 | 3; // flat terrace, tile gable, metal gable, metal canopy on posts over a terrace

export interface House {
  /** Centre of the footprint */
  x: number;
  z: number;
  y: number;
  /** Unit normal of the street front */
  nx: number;
  nz: number;
  w: number;
  d: number;
  floors: number;
  seed: number;
  shop: boolean;
  roof: RoofKind;
  /** Top floor set back behind a front terrace (metres, 0 = none) */
  setback: number;
  color: number;
}

const WALLS = [
  '#fbf8f0', '#f6f1e4', '#f8efd6', '#f4e3b4', '#f6d98c', '#efc56a', // whites, creams, yellows
  '#bfe5d4', '#8fd3bd', '#6dbfae', '#a9d9e6', '#86bfdc', '#cfe3ee', // mint, aqua, sky
  '#f6cdb6', '#efb29a', '#f3c4c6', '#e6d3bd', '#dfe3df', '#c9d6b4', // peach, pink, sand, pistachio
  '#ffffff', '#f4f4f0', '#eceae4', '#b8b4aa',
];
export const wallColor = (seed: number): number => new THREE.Color(WALLS[Math.floor(hash(seed, 1) * WALLS.length)]).multiplyScalar(0.74 + hash(seed, 2) * 0.16).getHex();

/** Repeatable random number for a house (seed in 0..1) */
export function hash(seed: number, k: number): number {
  const v = Math.sin(seed * 9173.13 + k * 78.233) * 43758.5453;
  return v - Math.floor(v);
}
export const houseTop = (h: House): number => h.y + GROUND_H + (h.floors - 1) * FLOOR_H;

// ------------------------------------------------------------------ shells

function quadGeo(quads: { p: number[][]; n: number[]; uv: number[][]; face: number; sink?: boolean[] }[]): THREE.BufferGeometry {
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], face: number[] = [], idx: number[] = [];
  for (const q of quads) {
    const v = pos.length / 3;
    q.p.forEach((p, i) => {
      pos.push(...p);
      nor.push(...q.n);
      uv.push(...q.uv[i]);
      face.push(q.face, q.sink?.[i] ? 1 : 0);
    });
    idx.push(v, v + 1, v + 2, v, v + 2, v + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('aFace', new THREE.Float32BufferAttribute(face, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(pos.length).fill(1), 3));
  g.setIndex(idx);
  return g;
}

/** Unit house shell. aFace.x: 0 street front, 1 back, 2 party wall, 3 roof deck, 4 parapet; aFace.y: vertex drops to roof level */
function shellGeometry(parapet: boolean): THREE.BufferGeometry {
  const c = [[-0.5, 0.5], [0.5, 0.5], [0.5, -0.5], [-0.5, -0.5]];
  const n = [[0, 0, 1], [1, 0, 0], [0, 0, -1], [-1, 0, 0]];
  const kind = [0, 2, 1, 2];
  const quads: Parameters<typeof quadGeo>[0] = [];
  for (let i = 0; i < 4; i++) {
    const p = c[i], q = c[(i + 1) % 4];
    quads.push({ p: [[p[0], 0, p[1]], [q[0], 0, q[1]], [q[0], 1, q[1]], [p[0], 1, p[1]]], n: n[i], uv: [[0, 0], [1, 0], [1, 1], [0, 1]], face: kind[i] });
  }
  const s = [0.955, 0.98];
  const k = parapet ? c.map(([x, z]) => [x * s[0], z * s[1]]) : c;
  if (parapet) {
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      quads.push({ p: [[k[j][0], 1, k[j][1]], [k[i][0], 1, k[i][1]], [k[i][0], 1, k[i][1]], [k[j][0], 1, k[j][1]]], n: n[i].map((v) => -v), uv: [[0, 0], [1, 0], [1, 1], [0, 1]], face: 4, sink: [true, true, false, false] });
      quads.push({ p: [[c[i][0], 1, c[i][1]], [c[j][0], 1, c[j][1]], [k[j][0], 1, k[j][1]], [k[i][0], 1, k[i][1]]], n: [0, 1, 0], uv: [[0, 0], [1, 0], [1, 1], [0, 1]], face: 4 });
    }
  }
  quads.push({ p: k.map(([x, z]) => [x, 1, z]), n: [0, 1, 0], uv: k.map(([x, z]) => [x + 0.5, z + 0.5]), face: 3, sink: [true, true, true, true] });
  return quadGeo(quads);
}

/** Unit gable: ridge along local z, eaves at y=0, ridge at y=1, with closed gable ends */
function gableGeometry(tile: boolean): THREE.BufferGeometry {
  const pos: number[] = [], uv: number[] = [], col: number[] = [], idx: number[] = [];
  // Gable ends cancel the texture tint so they read as rendered masonry
  const end = tile ? [1.0, 1.75, 2.9] : [1, 1, 1];
  const add = (p: number[][], u: number[][], c: number[]) => {
    const v = pos.length / 3;
    p.forEach((q, i) => { pos.push(...q); uv.push(...u[i]); col.push(...c); });
    idx.push(v, v + 1, v + 2);
    if (p.length === 4) idx.push(v, v + 2, v + 3);
  };
  const w = [1, 1, 1];
  add([[0.5, 0, 0.5], [0.5, 0, -0.5], [0, 1, -0.5], [0, 1, 0.5]], [[0, 0], [1, 0], [1, 0.5], [0, 0.5]], w);
  add([[-0.5, 0, -0.5], [-0.5, 0, 0.5], [0, 1, 0.5], [0, 1, -0.5]], [[0, 0], [1, 0], [1, 0.5], [0, 0.5]], w);
  add([[-0.47, 0, 0.46], [0.47, 0, 0.46], [0, 0.96, 0.46]], [[0, 0], [0.02, 0], [0.01, 0.02]], end);
  add([[0.47, 0, -0.46], [-0.47, 0, -0.46], [0, 0.96, -0.46]], [[0, 0], [0.02, 0], [0.01, 0.02]], end);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Texture repeats follow the instance size (local x/z scale), in tiles of `size` metres */
function scaleUv(mat: THREE.MeshStandardMaterial, size: number): THREE.MeshStandardMaterial {
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace(
      '#include <uv_vertex>',
      `#include <uv_vertex>
#ifdef USE_INSTANCING
  vec2 dnS = vec2(length(instanceMatrix[2].xyz), length(instanceMatrix[0].xyz)) / ${size.toFixed(2)};
  vMapUv *= dnS; vNormalMapUv *= dnS; vRoughnessMapUv *= dnS;
#endif`
    );
  };
  mat.customProgramCacheKey = () => `dn-roof-${size}`;
  return mat;
}

const M = new THREE.Matrix4();
/** Matrix with local x along the street, y up and z along the outward normal */
function basis(out: THREE.Matrix4, nx: number, nz: number, sx: number, sy: number, sz: number, x: number, y: number, z: number): THREE.Matrix4 {
  return out.set(nz * sx, 0, nx * sz, x, 0, sy, 0, y, -nx * sx, 0, nz * sz, z, 0, 0, 0, 1);
}

const METALS: [number, number, number][] = [
  [1.0, 1.9, 3.0], [3.0, 1.0, 0.8], [2.5, 2.6, 2.7], [1.3, 2.4, 1.7], [2.9, 2.8, 2.5], [2.1, 2.1, 2.1], [2.7, 2.7, 2.75], [1.6, 1.2, 0.95],
];

interface ShellChunk {
  bodies: { m: number[]; c: number[]; b: number[] };
  tile: { m: number[]; c: number[] };
  metal: { m: number[]; c: number[] };
}

// ------------------------------------------------------------------ detail kit

type KitName = 'box' | 'rail' | 'leaf' | 'tank' | 'drum' | 'ac' | 'awning' | 'sign' | 'blade' | 'stool' | 'cloth';
const KIT: KitName[] = ['box', 'rail', 'leaf', 'tank', 'drum', 'ac', 'awning', 'sign', 'blade', 'stool', 'cloth'];
/** Most instances of each module on screen at the high tier */
const CAP: Record<KitName, number> = { box: 34000, rail: 9000, leaf: 5000, tank: 3000, drum: 1500, ac: 3500, awning: 2600, sign: 2600, blade: 1200, stool: 1500, cloth: 1500 };

const tinted = (g: THREE.BufferGeometry, r: number, gr: number, b: number): THREE.BufferGeometry => {
  const n = g.attributes.position.count, c = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) c.set([r, gr, b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g;
};
const box = (w: number, h: number, d: number, x: number, y: number, z: number, c: [number, number, number]) => tinted(new THREE.BoxGeometry(w, h, d).translate(x, y, z), ...c);

function kitGeometry(name: KitName): THREE.BufferGeometry {
  switch (name) {
    case 'box':
    {
      // The face against the wall is never seen
      const g = tinted(new THREE.BoxGeometry(1, 1, 1), 1, 1, 1);
      g.setIndex([...g.index!.array].slice(0, 30));
      return g;
    }
    case 'rail': {
      // Open-backed cage: front and two returns, z from the wall (0) to the front (1)
      const f = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 1);
      const side = new THREE.PlaneGeometry(1, 1).rotateY(Math.PI / 2);
      const uv = side.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * 0.25);
      return mergeGeometries([f, side.clone().translate(0.5, 0.5, 0.5), side.translate(-0.5, 0.5, 0.5)])!;
    }
    case 'leaf': {
      const p = new THREE.PlaneGeometry(1, 1).translate(0, 0.42, 0);
      return mergeGeometries([p, p.clone().rotateY(Math.PI / 3), p.clone().rotateY(-Math.PI / 3)])!;
    }
    case 'tank': {
      const st: [number, number, number] = [0.8, 0.82, 0.84];
      return mergeGeometries([
        tinted(new THREE.CylinderGeometry(0.55, 0.55, 1.7, 12).rotateZ(Math.PI / 2).translate(0, 1.55, 0), ...st),
        tinted(new THREE.CylinderGeometry(0.57, 0.57, 0.06, 12).rotateZ(Math.PI / 2).translate(-0.4, 1.55, 0), 0.55, 0.57, 0.6),
        tinted(new THREE.CylinderGeometry(0.57, 0.57, 0.06, 12).rotateZ(Math.PI / 2).translate(0.4, 1.55, 0), 0.55, 0.57, 0.6),
        tinted(new THREE.CylinderGeometry(0.16, 0.16, 0.14, 8).translate(0, 2.14, 0), 0.6, 0.62, 0.65),
        box(0.06, 1.1, 0.9, -0.6, 0.55, 0, [0.35, 0.36, 0.38]),
        box(0.06, 1.1, 0.9, 0.6, 0.55, 0, [0.35, 0.36, 0.38]),
      ])!;
    }
    case 'drum':
      return mergeGeometries([
        tinted(new THREE.CylinderGeometry(0.5, 0.5, 1.3, 12).translate(0, 0.75, 0), 1, 1, 1),
        tinted(new THREE.ConeGeometry(0.5, 0.22, 12).translate(0, 1.51, 0), 0.85, 0.85, 0.85),
        box(1.1, 0.1, 1.1, 0, 0.05, 0, [0.9, 0.7, 0.6]),
      ])!;
    case 'ac':
      return mergeGeometries([
        box(0.8, 0.56, 0.3, 0, 0, 0.22, [0.82, 0.82, 0.79]),
        tinted(new THREE.CircleGeometry(0.21, 12).translate(-0.1, 0, 0.375), 0.13, 0.14, 0.15),
        box(0.16, 0.4, 0.02, 0.28, 0, 0.375, [0.6, 0.6, 0.58]),
        box(0.7, 0.04, 0.34, 0, -0.3, 0.17, [0.3, 0.3, 0.32]),
      ])!;
    case 'awning': {
      // Sloping sheet from the wall (z=0, y=0) to its lip (z=1, y=-0.32) with a valance
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0.5, -0.32, 1, -0.5, -0.32, 1, -0.5, -0.5, 1, 0.5, -0.5, 1, 0.5, -0.32, 1, -0.5, -0.32, 1], 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0.3, 0, 1, 0.3, 0, 1, 0.3, 0, 1, 0.3, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 0.5, 0, 0.5, 0, 0.6, 1, 0.6, 1, 0.5, 0, 0.5], 2));
      g.setIndex([0, 3, 2, 0, 2, 1, 4, 5, 6, 4, 6, 7]);
      return g;
    }
    case 'sign':
    case 'blade': {
      const g = new THREE.BoxGeometry(1, 1, 1).translate(0, 0, 0.5);
      const uv = g.attributes.uv, n = g.attributes.normal;
      // Lettering on the readable faces, a plain corner of the tile on the edges
      for (let i = 0; i < uv.count; i++) {
        const face = name === 'sign' ? n.getZ(i) > 0.5 : Math.abs(n.getX(i)) > 0.5;
        if (!face) uv.setXY(i, 0.02, 0.5);
      }
      return g;
    }
    case 'stool': {
      // A low table with four plastic stools
      const parts = [box(0.62, 0.04, 0.62, 0, 0.5, 0, [0.78, 0.8, 0.82]), box(0.06, 0.5, 0.06, 0, 0.25, 0, [0.5, 0.5, 0.52]), box(0.4, 0.03, 0.4, 0, 0.02, 0, [0.5, 0.5, 0.52])];
      for (const [x, z] of [[-0.62, 0.1], [0.62, -0.1], [0.12, 0.6]]) parts.push(tinted(new THREE.CylinderGeometry(0.13, 0.18, 0.3, 6).translate(x, 0.15, z), 1, 1, 1));
      return mergeGeometries(parts)!;
    }
    case 'cloth': {
      const cols: [number, number, number][] = [[0.75, 0.16, 0.14], [0.9, 0.9, 0.88], [0.15, 0.32, 0.6], [0.92, 0.75, 0.3], [0.3, 0.55, 0.45]];
      const parts = cols.map((c, i) => tinted(new THREE.PlaneGeometry(0.17, 0.62 - (i % 3) * 0.12).translate(-0.42 + i * 0.21, -0.3 + (i % 3) * 0.06, 0), ...c));
      parts.push(tinted(new THREE.PlaneGeometry(1.1, 0.02).translate(0, 0.02, 0), 0.4, 0.4, 0.4));
      return mergeGeometries(parts)!;
    }
  }
}

/** Adds a per-instance texture window: xy = offset, zw = scale */
function instUv(mat: THREE.MeshStandardMaterial, key: string, glow = 0): THREE.MeshStandardMaterial {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uNight = facadeUniforms.uNight;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 iUv; varying float vGlow;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvMapUv = vMapUv * iUv.zw + iUv.xy; vGlow = fract(iUv.x * 7.13 + instanceMatrix[3].x * 0.37);');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uNight; varying float vGlow;')
      .replace('#include <emissivemap_fragment>', glow ? `totalEmissiveRadiance += diffuseColor.rgb * step(0.22, vGlow) * uNight * ${glow.toFixed(2)};` : '');
  };
  mat.customProgramCacheKey = () => `dn-kit-${key}`;
  return mat;
}

/** Modules of one map cell while they are being placed, and packed for copying into the instance buffers */
type CellKit = Record<KitName, { m: number[]; c: number[]; u: number[] }>;
type PackedKit = Partial<Record<KitName, { m: Float32Array; c: Float32Array; u: Float32Array | null }>>;
const HAS_UV = new Set<KitName>(['rail', 'sign', 'blade']);
const emptyKit = (): CellKit => Object.fromEntries(KIT.map((k) => [k, { m: [], c: [], u: [] }])) as unknown as CellKit;
const pack = (kit: CellKit): PackedKit => {
  const out: PackedKit = {};
  for (const k of KIT) if (kit[k].m.length) out[k] = { m: new Float32Array(kit[k].m), c: new Float32Array(kit[k].c), u: HAS_UV.has(k) ? new Float32Array(kit[k].u) : null };
  return out;
};

const CELL = 80;
/** Kit shadows and mirror images stop here; the shells carry on */
const SHADOW_REACH = 70;
const UV0: [number, number, number, number] = [0, 0, 1, 1];
const lin = (hex: string, k = 1): [number, number, number] => {
  const c = new THREE.Color(hex);
  return [c.r * k, c.g * k, c.b * k];
};
const STEEL = lin('#3a3d40'), WHITE = lin('#efece4', 0.9), CEMENT = lin('#a5a198', 0.8);
const TRIMS = [WHITE, WHITE, WHITE, WHITE, lin('#b9674a', 0.7), lin('#5b8799', 0.8), lin('#7a4a2c', 0.8), lin('#e8c45c', 0.8), CEMENT];
const GRILLES: [number, number, number][] = [lin('#22262a'), lin('#e8e8e4'), lin('#1f4f3a'), lin('#5a2f1c'), lin('#9aa0a4'), lin('#2b4a78')];
const AWNINGS: [number, number, number][] = [[0.6, 2.2, 1.5], [3.4, 0.7, 0.6], [0.6, 1.5, 3.2], [4.0, 2.8, 0.7], [3.6, 3.5, 3.2], [2.2, 2.3, 2.4], [2.4, 1.1, 0.5]];
const STOOLS: [number, number, number][] = [[0.62, 0.05, 0.04], [0.04, 0.14, 0.5], [0.75, 0.42, 0.04], [0.05, 0.36, 0.2]];
const LEAVES: [number, number, number][] = [[0.9, 1.1, 0.7], [1.0, 1.25, 0.6], [0.7, 0.95, 0.65], [2.6, 0.55, 1.3], [2.8, 1.2, 0.5]];

export class TubeHouses {
  readonly group = new THREE.Group();
  readonly houses: House[] = [];
  private readonly cells = new Map<number, number[]>();
  private readonly cache = new Map<number, { near: PackedKit; far: PackedKit }>();
  private readonly shells: { mesh: THREE.InstancedMesh; depth: THREE.InstancedMesh; full: THREE.BufferGeometry; lite: THREE.BufferGeometry; x: number; z: number; r: number }[] = [];
  private readonly kit = {} as Record<KitName, THREE.InstancedMesh>;
  private readonly materials: THREE.Material[] = [];
  private readonly textures: THREE.Texture[] = [];
  private facades: THREE.MeshStandardMaterial[] = [];
  private readonly last = new THREE.Vector3(Infinity, 0, 0);
  private readonly lastDir = new THREE.Vector2();
  private readonly dir = new THREE.Vector3();
  private readonly fill = Object.fromEntries(KIT.map((k) => [k, 0])) as Record<KitName, number>;
  /** How many of each module lie within SHADOW_REACH */
  private readonly close = { ...this.fill };
  private readonly nearR = quality.level === 'high' ? 150 : quality.level === 'medium' ? 110 : 70;
  private readonly farR = quality.level === 'high' ? 380 : quality.level === 'medium' ? 260 : 140;

  constructor(private readonly chunkSize: number) {
    this.group.name = 'TubeHouses';
  }

  add(h: House): void {
    const id = this.houses.push(h) - 1;
    const key = this.cellKey(h.x, h.z);
    const list = this.cells.get(key);
    if (list) list.push(id);
    else this.cells.set(key, [id]);
  }

  private cellKey(x: number, z: number): number {
    return (Math.floor(x / CELL) + 500) * 1000 + Math.floor(z / CELL) + 500;
  }

  /** Builds the always-visible shells, one instanced mesh per chunk and material */
  build(facade: THREE.MeshStandardMaterial, facadeFar: THREE.MeshStandardMaterial): void {
    this.facades = [facade, facadeFar];
    const chunks = new Map<string, ShellChunk>();
    const col = new THREE.Color();
    for (const h of this.houses) {
      const key = `${Math.floor(h.x / this.chunkSize)},${Math.floor(h.z / this.chunkSize)}`;
      const rk = `r${Math.floor(h.x / ROOF_CHUNK)},${Math.floor(h.z / ROOF_CHUNK)}`;
      let c = chunks.get(key), roofs = chunks.get(rk);
      if (!roofs) chunks.set(rk, (roofs = { bodies: { m: [], c: [], b: [] }, tile: { m: [], c: [] }, metal: { m: [], c: [] } }));
      if (!c) chunks.set(key, (c = { bodies: { m: [], c: [], b: [] }, tile: { m: [], c: [] }, metal: { m: [], c: [] } }));
      const body = (off: number, w: number, d: number, top: number, par: number, side = 0) => {
        const H = top - h.y + par + SKIRT;
        basis(M, h.nx, h.nz, w, H, d, h.x + h.nx * off + h.nz * side, h.y - SKIRT, h.z + h.nz * off - h.nx * side);
        c!.bodies.m.push(...M.elements);
        c!.bodies.c.push(col.r, col.g, col.b);
        c!.bodies.b.push(h.seed, par, h.shop ? 10 : 14, 0);
      };
      col.setHex(h.color);
      const top = houseTop(h);
      const flat = h.roof === 0 || h.roof === 3;
      if (h.setback > 0 && h.floors > 1) {
        body(0, h.w, h.d, top - FLOOR_H, PARAPET);
        body(-h.setback / 2, h.w, h.d - h.setback, top, flat ? 0.35 : 0);
      } else {
        body(0, h.w, h.d, top, flat ? PARAPET : 0);
        // Stair house opening onto the roof terrace
        if (h.roof === 0 && h.d > 9 && hash(h.seed, 20) < 0.45) body(-h.d * 0.22, h.w * 0.55, 3.4, top + 2.6, 0.2, h.w * 0.2 * (hash(h.seed, 21) < 0.5 ? 1 : -1));
      }
      if (!flat || h.roof === 3) {
        const d = h.d - h.setback, off = -h.setback / 2;
        const r = h.roof === 1 ? roofs.tile : roofs.metal;
        const lift = h.roof === 3 ? 2.35 : 0;
        const len = h.roof === 3 ? d * (0.45 + hash(h.seed, 22) * 0.5) : d;
        const back = h.roof === 3 ? off - (d - len) / 2 : off;
        if (h.roof === 1) {
          // Tile: ridge parallel to the street
          basis(M, h.nz, -h.nx, d + 1.0, Math.min(3.4, d * 0.24), h.w + 0.1, h.x + h.nx * back, top - 0.02, h.z + h.nz * back);
          const k = 0.75 + hash(h.seed, 23) * 0.4;
          r.c.push(k, k * 0.86, k * 0.78);
        } else {
          basis(M, h.nx, h.nz, h.w + 0.15, h.w * (0.12 + hash(h.seed, 24) * 0.12), len + 0.9, h.x + h.nx * back, top + lift, h.z + h.nz * back);
          const m = METALS[Math.floor(hash(h.seed, 25) * METALS.length)], k = 0.8 + hash(h.seed, 26) * 0.35;
          r.c.push(m[0] * k, m[1] * k, m[2] * k);
        }
        r.m.push(...M.elements);
      }
    }

    const S = Assets.surfaces;
    const roofMat = (s: 'rooftile' | 'corrugated', o: THREE.MeshStandardMaterialParameters) =>
      scaleUv(new THREE.MeshStandardMaterial({ map: S[s].diff, normalMap: S[s].nor, roughnessMap: S[s].arm, vertexColors: true, side: THREE.DoubleSide, ...o }), 2.6);
    const tileMat = roofMat('rooftile', { roughness: 1 }), metalMat = roofMat('corrugated', { roughness: 1.05, metalness: 0.2 });
    this.materials.push(tileMat, metalMat);
    const depthMat = new THREE.MeshBasicMaterial({ colorWrite: false, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1, fog: false });
    depthMat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec4 iB; attribute vec2 aFace;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed.y -= aFace.y * iB.y / length(instanceMatrix[1].xyz);');
    };
    this.materials.push(depthMat);
    const full = shellGeometry(true), lite = shellGeometry(false);
    const gables = { tile: gableGeometry(true), metal: gableGeometry(false) };

    const inst = (g: THREE.BufferGeometry, mat: THREE.Material, m: number[], c: number[], name: string) => {
      const mesh = new THREE.InstancedMesh(g, mat, 0);
      mesh.instanceMatrix = new THREE.InstancedBufferAttribute(new Float32Array(m), 16);
      mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(c), 3);
      mesh.count = m.length / 16;
      mesh.castShadow = name === 'Houses_shell'; // the box under a roof already throws its shadow
      mesh.receiveShadow = true;
      if (name === 'Houses_shell') mesh.renderOrder = -0.5; // before the ground, which it mostly hides
      mesh.matrixAutoUpdate = false;
      mesh.name = name;
      mesh.computeBoundingSphere();
      // The water mirror only needs the waterfront blocks
      const total = mesh.count, bs = mesh.boundingSphere!, reach = name === 'Houses_shell' ? 700 : 250;
      mesh.onBeforeRender = (_r, _s, cam) => {
        mesh.count = cam.position.y < 0 && Math.hypot(bs.center.x - cam.position.x, bs.center.z - cam.position.z) - bs.radius > reach ? 0 : total;
      };
      mesh.onAfterRender = () => void (mesh.count = total);
      this.group.add(mesh);
      return mesh;
    };
    for (const c of chunks.values()) {
      for (const k of ['tile', 'metal'] as const) if (c[k].m.length) inst(gables[k], k === 'tile' ? tileMat : metalMat, c[k].m, c[k].c, `Houses_${k}`);
      if (!c.bodies.m.length) continue;
      const iB = new THREE.InstancedBufferAttribute(new Float32Array(c.bodies.b), 4);
      const [f, l] = [full, lite].map((g) => {
        const s = new THREE.BufferGeometry();
        for (const k of ['position', 'normal', 'uv', 'aFace', 'color']) s.setAttribute(k, g.attributes[k]);
        s.setIndex(g.index);
        s.setAttribute('iB', iB);
        return s;
      });
      const mesh = inst(f, facade, c.bodies.m, c.bodies.c, 'Houses_shell');
      const bs = mesh.boundingSphere!;
      // Rows of houses hide each other: laying depth first means the facade shader runs once per pixel
      const depth = new THREE.InstancedMesh(f, depthMat, 0);
      depth.instanceMatrix = mesh.instanceMatrix;
      depth.count = mesh.count;
      depth.boundingSphere = bs;
      depth.matrixAutoUpdate = false;
      depth.renderOrder = -1;
      depth.name = 'Houses_depth';
      const total = mesh.count;
      depth.onBeforeRender = (_r, _s, cam) => void (depth.count = cam.position.y < 0 ? 0 : total); // not worth it in the water mirror
      this.group.add(depth);
      this.shells.push({ mesh, depth, full: f, lite: l, x: bs.center.x, z: bs.center.z, r: bs.radius });
    }
    this.buildKit();
  }

  private buildKit(): void {
    const S = Assets.surfaces;
    const std = (o: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial(o);
    const blade = buildBladeSignAtlas(), sign = buildSignAtlas(), grille = buildGrilleAtlas();
    this.textures.push(blade.map, blade.emissiveMap, sign, grille);
    const paint = std({ vertexColors: true, roughness: 0.78 });
    const metal = std({ vertexColors: true, roughness: 0.32, metalness: 0.65 });
    const mats: Record<KitName, THREE.MeshStandardMaterial> = {
      box: paint, ac: paint, drum: paint, stool: paint, tank: metal,
      cloth: std({ vertexColors: true, roughness: 0.95, side: THREE.DoubleSide }),
      rail: instUv(std({ map: grille, alphaTest: 0.4, roughness: 0.5, metalness: 0.3, side: THREE.DoubleSide }), 'rail'),
      leaf: std({ map: Assets.tex.tree_a_card, alphaTest: 0.4, roughness: 0.8, side: THREE.DoubleSide }),
      awning: scaleUv(std({ map: S.corrugated.diff, normalMap: S.corrugated.nor, roughnessMap: S.corrugated.arm, roughness: 1, metalness: 0.1, side: THREE.DoubleSide }), 2.2),
      sign: instUv(std({ map: sign, roughness: 0.4 }), 'sign', 0.55),
      blade: instUv(std({ map: blade.map, roughness: 0.4 }), 'sign', 0.55),
    };
    this.materials.push(...new Set(Object.values(mats)));
    const k = quality.level === 'high' ? 1 : quality.level === 'medium' ? 0.6 : 0.3;
    for (const name of KIT) {
      const n = Math.ceil(CAP[name] * k);
      const g = kitGeometry(name);
      if (name === 'rail' || name === 'sign' || name === 'blade') {
        const a = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4);
        a.setUsage(THREE.DynamicDrawUsage);
        g.setAttribute('iUv', a);
      }
      const mesh = new THREE.InstancedMesh(g, mats[name], n);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3).fill(1), 3);
      mesh.count = 0;
      mesh.frustumCulled = false;
      mesh.matrixAutoUpdate = false;
      mesh.castShadow = quality.level !== 'low' && (name === 'box' || name === 'awning' || name === 'tank' || name === 'sign');
      mesh.receiveShadow = true;
      mesh.onBeforeShadow = (_r, _o, _c, light) => {
        const cam = light as THREE.OrthographicCamera, half = (cam.right - cam.left) / 2;
        mesh.count = half < 60 ? this.close[name] : 0;
      };
      mesh.onAfterShadow = () => void (mesh.count = this.fill[name]);
      mesh.onBeforeRender = (_r, _s, cam) => {
        if (cam.position.y < 0) mesh.count = Math.min(mesh.count, this.close[name]);
      };
      mesh.onAfterRender = () => void (mesh.count = this.fill[name]);
      mesh.name = `Houses_kit_${name}`;
      this.group.add(mesh);
      this.kit[name] = mesh;
    }
  }

  /** The module grammar: what one household has bolted onto its shell */
  private furnish(h: House, near: CellKit, far: CellKit): void {
    const s = h.seed, r = (k: number) => hash(s, k);
    const fx = h.x + h.nx * h.d * 0.5, fz = h.z + h.nz * h.d * 0.5; // middle of the front wall
    const put = (kit: CellKit, name: KitName, u: number, y: number, v: number, sx: number, sy: number, sz: number, c: readonly number[], uv = UV0) => {
      basis(M, h.nx, h.nz, sx, sy, sz, fx + h.nz * u + h.nx * v, y, fz - h.nx * u + h.nz * v);
      const k = kit[name];
      k.m.push(...M.elements);
      k.c.push(c[0], c[1], c[2]);
      if (HAS_UV.has(name)) k.u.push(uv[0], uv[1], uv[2], uv[3]);
    };
    const kind = Math.floor(((s * 61.7) % 1) * 6);
    const trim = TRIMS[Math.floor(r(30) * TRIMS.length)];
    const wall = new THREE.Color(h.color).toArray();
    const top = houseTop(h);
    const F = h.floors, W = h.w;
    const grille = GRILLES[Math.floor(r(31) * GRILLES.length)];
    const pattern = Math.floor(r(32) * 4);
    const recessed = h.setback > 0 && F > 1;

    for (let fl = 1; fl < F; fl++) {
      const y = h.y + GROUND_H + (fl - 1) * FLOOR_H;
      const terrace = recessed && fl === F - 1;
      const v0 = terrace ? -h.setback : 0;
      if (terrace) continue;
      const balcony = kind !== 4 && (r(33) < 0.68 || fl === 1) && r(34) < 0.9;
      if (balcony) {
        const dep = kind === 0 ? 1.25 : 0.8 + r(35) * 0.4, bw = W * (kind === 2 ? 0.7 : 0.97), u = kind === 2 ? W * 0.12 * (r(36) < 0.5 ? 1 : -1) : 0;
        put(far, 'box', u, y - 0.02, v0 + dep / 2, bw, 0.18, dep, trim);
        if (kind === 0 || (kind === 5 && r(37) < 0.6)) {
          // Rendered parapet with a slim steel handrail
          put(far, 'box', u, y + 0.38, v0 + dep - 0.06, bw, 0.68, 0.12, r(38) < 0.5 ? wall : trim);
          for (const e of [-1, 1]) put(far, 'box', u + (e * (bw - 0.1)) / 2, y + 0.38, v0 + dep / 2, 0.1, 0.68, dep, wall);
          put(near, 'box', u, y + 0.98, v0 + dep - 0.06, bw, 0.05, 0.05, STEEL);
        } else {
          put(far, 'rail', u, y + 0.07, v0, bw - 0.04, 0.98, dep - 0.05, grille, [0, pattern / 4 + 0.004, Math.max(1, Math.round(bw / 1.2)), 0.242]);
        }
        if (r(40 + fl) < 0.55) {
          const n = 1 + Math.floor(r(50 + fl) * 3);
          for (let i = 0; i < n; i++) {
            const pu = u + (r(60 + fl * 5 + i) - 0.5) * (bw - 0.8), sc = 0.6 + r(70 + fl * 5 + i) * 0.7;
            put(near, 'box', pu, y + 0.2, v0 + dep - 0.3, 0.32, 0.28, 0.32, lin('#b5623c', 0.8));
            put(near, 'leaf', pu, y + 0.28, v0 + dep - 0.3, sc, sc, sc, LEAVES[Math.floor(r(80 + fl * 5 + i) * LEAVES.length)]);
          }
        }
        if (r(90 + fl) < 0.2) put(near, 'cloth', u, y + 1.95, v0 + dep - 0.25, Math.min(1.8, bw * 0.5), 1, 1, [1, 1, 1]);
      } else {
        put(far, 'box', 0, y - 0.02, v0 + 0.1, W, 0.16, 0.2, trim);
        if (kind === 3 && r(38) < 0.6) put(near, 'rail', 0, y + 0.75, v0, W * 0.62, 1.75, 0.42, grille, [0, pattern / 4 + 0.004, 2, 0.242]);
      }
      if (r(100 + fl) < 0.42) put(near, 'ac', W * 0.34 * (r(110 + fl) < 0.5 ? 1 : -1), y + (balcony ? 2.45 : 0.6), v0, 1, 1, 1, [1, 1, 1]);
      // Rain hood over the upper openings
      if (r(120) < 0.28) put(far, 'awning', 0, y + 2.95, v0, W * 0.8, 1, 0.8, AWNINGS[Math.floor(r(121) * AWNINGS.length)]);
    }

    // Party-wall fins frame modern fronts
    if (kind === 0 && F > 1) {
      const y0 = h.y + GROUND_H - 0.2, hh = (F - 1 - (recessed ? 1 : 0)) * FLOOR_H + 0.9;
      if (hh > 1.5) for (const e of [-1, 1]) put(far, 'box', e * (W / 2 - 0.08), y0 + hh / 2, 0.62, 0.16, hh, 1.24, trim);
    }
    // Cornice / stepped pediment on older masonry fronts
    const roofY = recessed ? top - FLOOR_H : top;
    if (h.roof === 0 || h.roof === 3 || recessed) {
      put(far, 'box', 0, roofY + PARAPET, 0.02, W, 0.14, 0.4, trim);
      if (kind === 1 || kind === 3) {
        put(far, 'box', 0, roofY - 0.05, 0.12, W, 0.2, 0.3, trim);
        put(far, 'box', 0, roofY + PARAPET + 0.32, -0.1, W * 0.5, 0.55, 0.18, wall);
        put(far, 'box', 0, roofY + PARAPET + 0.64, -0.08, W * 0.56, 0.1, 0.28, trim);
      }
    }
    if (recessed) {
      const y = roofY + PARAPET;
      if (r(130) < 0.7) put(far, 'rail', 0, y, -0.5, W - 0.1, 0.5, 0.45, grille, [0, pattern / 4 + 0.004, 4, 0.242]);
      for (let i = 0; i < 3; i++) if (r(131 + i) < 0.7) {
        const sc = 0.9 + r(134 + i) * 0.9;
        put(near, 'leaf', (i - 1) * W * 0.3, roofY + 0.15, -0.9, sc, sc, sc, LEAVES[Math.floor(r(137 + i) * LEAVES.length)]);
      }
      if (r(140) < 0.35) put(far, 'awning', 0, top - 0.5, -h.setback, W * 0.95, 1.4, h.setback * 0.8, AWNINGS[Math.floor(r(141) * AWNINGS.length)]);
    }

    // Rooftop
    if (h.roof === 0) {
      const v = -h.d * (0.45 + r(150) * 0.35);
      const u = (r(151) - 0.5) * (W - 2.4);
      if (r(152) < 0.62) put(far, 'tank', u, top, v, 1, 1, 1, [1, 1, 1]);
      else if (r(152) < 0.8) put(far, 'drum', u, top, v, 1, 1, 1, r(153) < 0.6 ? lin('#2a6fb5') : lin('#d9d9d2'));
      if (r(154) < 0.18) {
        for (let i = 0; i < 2; i++) put(far, 'box', (i - 0.5) * 2.1, top + 0.75, -h.d * 0.3, 1.9, 0.06, 1.7, [0.02, 0.035, 0.08]);
        put(near, 'box', 0, top + 0.35, -h.d * 0.3, 3.2, 0.7, 0.08, STEEL);
      }
      if (r(155) < 0.3) { // rooftop altar
        put(near, 'box', -W * 0.3, top + 0.55, -h.d + 1, 0.12, 1.1, 0.12, CEMENT);
        put(near, 'box', -W * 0.3, top + 1.35, -h.d + 1, 0.6, 0.5, 0.5, lin('#b3271c', 0.9));
        put(near, 'box', -W * 0.3, top + 1.68, -h.d + 1, 0.8, 0.12, 0.7, lin('#d8a02c', 0.9));
      }
      if (r(156) < 0.4) for (let i = 0; i < 3; i++) put(near, 'leaf', (r(157 + i) - 0.5) * (W - 1), top, -0.9 - r(160 + i) * 1.5, 1.2, 1.3, 1.2, LEAVES[i % 3]);
      if (r(163) < 0.35) put(near, 'cloth', 0, top + 1.9, -h.d * 0.4, W * 0.6, 1.2, 1, [1, 1, 1]);
    } else if (h.roof === 3) {
      const d = h.d - h.setback, len = d * (0.45 + r(22) * 0.5);
      const v1 = -h.d + 0.3, v0 = Math.min(-0.3, -h.d + len);
      for (const e of [-1, 1]) for (const v of [v0, v1]) put(far, 'box', e * (W / 2 - 0.15), top + 1.2, v, 0.09, 2.5, 0.09, STEEL);
      if (r(152) < 0.5 && len < d - 3) put(far, 'tank', 0, top, -h.setback - 1.6, 1, 1, 1, [1, 1, 1]);
    }

    // Shopfront
    if (h.shop) {
      const ay = h.y + 2.75;
      if (r(170) < 0.62) {
        const dep = 1.3 + r(171) * 0.9;
        put(far, 'awning', 0, ay, 0, W * 0.98, 1.3, dep, AWNINGS[Math.floor(r(172) * AWNINGS.length)]);
        if (dep > 1.8) for (const e of [-1, 1]) put(near, 'box', e * (W / 2 - 0.12), h.y + 1.12, dep - 0.1, 0.05, 2.3, 0.05, STEEL);
      }
      if (r(173) < 0.8) {
        const sid = Math.floor(r(174) * SIGN_COLS * SIGN_ROWS), sh = 0.85 + r(175) * 0.6;
        const cx = sid % SIGN_COLS, ry = Math.floor(sid / SIGN_COLS);
        put(far, 'sign', 0, h.y + 2.95 + sh / 2, 0.02, W * (0.8 + r(176) * 0.18), sh, 0.2, [0.85, 0.85, 0.85], [cx / SIGN_COLS + 0.002, 1 - (ry + 1) / SIGN_ROWS + 0.001, 1 / SIGN_COLS - 0.004, 1 / SIGN_ROWS - 0.002]);
      }
      if (F > 2 && r(177) < 0.3) {
        const id = Math.floor(r(178) * BLADE_COLS * BLADE_ROWS), cx = id % BLADE_COLS, ry = Math.floor(id / BLADE_COLS), bh = 2.2 + r(179) * 1.2;
        put(far, 'blade', (W / 2 - 0.25) * (r(180) < 0.5 ? 1 : -1), h.y + GROUND_H + 1.6 + r(181), kind === 0 ? 1.25 : 0.9, 0.14, bh, 0.75, [0.9, 0.9, 0.9], [cx / BLADE_COLS + 0.002, 1 - (ry + 1) / BLADE_ROWS + 0.001, 1 / BLADE_COLS - 0.004, 1 / BLADE_ROWS - 0.002]);
      }
      if (r(182) < 0.3) put(near, 'stool', (r(183) - 0.5) * (W - 1.8), h.y + 0.02, 0.75, 0.8, 0.8, 0.8, STOOLS[Math.floor(r(184) * STOOLS.length)]);
    } else {
      // House front: small porch roof, potted plants at the door
      if (r(170) < 0.5) put(far, 'awning', 0, h.y + 3.1, 0, W * 0.9, 1, 1.2, AWNINGS[Math.floor(r(172) * AWNINGS.length)]);
      for (let i = 0; i < 2; i++) if (r(185 + i) < 0.6) {
        const u = (i ? 1 : -1) * (W / 2 - 0.4), sc = 0.8 + r(187 + i) * 0.8;
        put(near, 'box', u, h.y + 0.2, 0.35, 0.4, 0.4, 0.4, lin('#b5623c', 0.8));
        put(near, 'leaf', u, h.y + 0.35, 0.35, sc, sc, sc, LEAVES[Math.floor(r(189 + i) * LEAVES.length)]);
      }
    }
  }

  private kitFor(key: number): { near: PackedKit; far: PackedKit } {
    let k = this.cache.get(key);
    if (!k) {
      const near = emptyKit(), far = emptyKit();
      for (const id of this.cells.get(key)!) this.furnish(this.houses[id], near, far);
      this.cache.set(key, (k = { near: pack(near), far: pack(far) }));
    }
    return k;
  }

  /**
   * Streams the module kit around the viewer. Buffers are filled nearest cell first and skip what is behind the
   * viewer, so a draw can be cut short: the small shadow cascade and the water mirror only take the first few cells.
   */
  update(camera: THREE.Camera): void {
    const cam = camera.position;
    camera.getWorldDirection(this.dir);
    const flat = Math.hypot(this.dir.x, this.dir.z) || 1, dx = this.dir.x / flat, dz = this.dir.z / flat;
    if (cam.distanceToSquared(this.last) < 15 * 15 && dx * this.lastDir.x + dz * this.lastDir.y > 0.94) return;
    this.last.copy(cam);
    this.lastDir.set(dx, dz);
    for (const s of this.shells) {
      s.depth.visible = Math.hypot(s.x - cam.x, s.z - cam.z) - s.r < 800;
      const g = Math.hypot(s.x - cam.x, s.z - cam.z) - s.r < 260 && cam.y < 400 ? s.full : s.lite;
      if (s.mesh.geometry !== g) {
        s.mesh.geometry = s.depth.geometry = g;
        s.mesh.material = this.facades[g === s.full ? 0 : 1];
      }
    }

    // Height above the roofs eats into the reach: from the air only the closest blocks keep their fittings
    const up = Math.max(0, cam.y - 40);
    const farR = Math.sqrt(Math.max(0, this.farR ** 2 - up * up)), nearR = Math.sqrt(Math.max(0, this.nearR ** 2 - up * up));
    const found: [number, number][] = [];
    const n = Math.ceil(farR / CELL) + 1;
    for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) {
      const cx = (Math.floor(cam.x / CELL) + i + 0.5) * CELL, cz = (Math.floor(cam.z / CELL) + j + 0.5) * CELL;
      const ox = cx - cam.x, oz = cz - cam.z, c = Math.hypot(ox, oz), d = c - CELL * 0.5, key = this.cellKey(cx, cz);
      if (d > farR || !this.cells.has(key)) continue;
      // Half-angle of ~62 degrees plus the turn allowed before the next refill; cells close by always stay for their shadows
      const along = ox * dx + oz * dz, across = Math.abs(ox * dz - oz * dx);
      if (c > CELL * 1.2 && along * 2.1 + CELL * 1.6 < across) continue;
      if (c > CELL * 1.2 && along < -CELL * 0.8) continue;
      found.push([d, key]);
    }
    found.sort((a, b) => a[0] - b[0]);
    const fill = this.fill;
    for (const name of KIT) {
      fill[name] = 0;
      this.close[name] = 0;
    }
    for (const [d, key] of found) {
      const k = this.kitFor(key);
      for (const src of d < nearR ? [k.near, k.far] : [k.far]) for (const name of KIT) {
        const a = src[name];
        if (!a) continue;
        const mesh = this.kit[name], at = fill[name], count = Math.min(a.m.length / 16, mesh.instanceMatrix.count - at);
        if (count <= 0) continue;
        mesh.instanceMatrix.array.set(count * 16 < a.m.length ? a.m.subarray(0, count * 16) : a.m, at * 16);
        mesh.instanceColor!.array.set(count * 3 < a.c.length ? a.c.subarray(0, count * 3) : a.c, at * 3);
        if (a.u) (mesh.geometry.attributes.iUv as THREE.InstancedBufferAttribute).array.set(count * 4 < a.u.length ? a.u.subarray(0, count * 4) : a.u, at * 4);
        fill[name] += count;
      }
      if (d < SHADOW_REACH) for (const name of KIT) this.close[name] = fill[name];
    }
    for (const name of KIT) {
      const mesh = this.kit[name];
      mesh.count = fill[name];
      mesh.visible = mesh.count > 0;
      for (const at of [mesh.instanceMatrix, mesh.instanceColor!, mesh.geometry.attributes.iUv as THREE.InstancedBufferAttribute | undefined]) {
        if (!at) continue;
        at.clearUpdateRanges();
        at.addUpdateRange(0, mesh.count * at.itemSize);
        at.needsUpdate = true;
      }
    }
    if (this.cache.size > 260) {
      const keep = new Set(found.map((f) => f[1]));
      for (const key of this.cache.keys()) if (!keep.has(key)) this.cache.delete(key);
    }
  }

  dispose(): void {
    this.group.traverse((o) => {
      if (o instanceof THREE.InstancedMesh) {
        o.geometry.dispose();
        o.dispose();
      }
    });
    for (const s of this.shells) for (const g of [s.full, s.lite]) g.dispose();
    this.materials.forEach((m) => m.dispose());
    this.textures.forEach((t) => t.dispose());
  }
}

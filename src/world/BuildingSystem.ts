import * as THREE from 'three';
import type { BuildingsData, BuildingStyle, LanduseData, RoadsData } from '../core/types';
import { latLonToWorld } from '../core/geo';
import { Assets } from '../render/Assets';
import { quality } from '../render/quality';
import { createFacadeMaterial, facadeUniforms } from './facadeMaterial';
import { pointIn, type Collision } from './Collision';
import type { TerrainSystem } from './TerrainSystem';

/** Tests whether a real street runs through a footprint (a few mapped buildings overlap one); those must stay drivable */
function roadCutter(roads: RoadsData): (ring: Pt[]) => boolean {
  const cells = new Map<string, Pt[]>();
  for (const r of roads.roads) {
    if (r.bridge || r.cls === 'service' || r.cls === 'footway') continue;
    for (let i = 1; i < r.points.length; i++) {
      const [ax, az] = r.points[i - 1], [bx, bz] = r.points[i];
      const n = Math.ceil(Math.hypot(bx - ax, bz - az) / 2) || 1;
      for (let k = 0; k <= n; k++) {
        const p: Pt = [ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n];
        const id = `${Math.floor(p[0] / 40)},${Math.floor(p[1] / 40)}`;
        const list = cells.get(id);
        if (list) list.push(p);
        else cells.set(id, [p]);
      }
    }
  }
  return (ring) => {
    const xs = ring.map((p) => p[0]), zs = ring.map((p) => p[1]);
    for (let gx = Math.floor(Math.min(...xs) / 40); gx <= Math.floor(Math.max(...xs) / 40); gx++) {
      for (let gz = Math.floor(Math.min(...zs) / 40); gz <= Math.floor(Math.max(...zs) / 40); gz++) {
        if (cells.get(`${gx},${gz}`)?.some(([x, z]) => pointIn(x, z, ring))) return true;
      }
    }
    return false;
  };
}

interface ExclusionZone {
  x: number;
  z: number;
  r: number;
}

function makeExclusion(lat: number, lon: number, r: number): ExclusionZone {
  const [x, z] = latLonToWorld(lat, lon);
  return { x, z, r };
}

// Exclusions for handcrafted hero landmarks & bridge abutments so there is zero double geometry or clipping
const HERO_EXCLUSIONS: ExclusionZone[] = [
  makeExclusion(16.0772, 108.2223, 56), // Da Nang Admin Center
  makeExclusion(16.0666, 108.2233, 44), // Pink Cathedral
  makeExclusion(16.0631, 108.2305, 26), // Love Lock Bridge / Carp-Dragon
  makeExclusion(16.0405, 108.2268, 64), // Sun Wheel
  makeExclusion(16.1003, 108.2778, 56), // Lady Buddha
  makeExclusion(16.0545, 108.2066, 72), // Handcrafted Airport Terminal
  makeExclusion(16.0578, 108.2062, 24), // Airport ATC Tower
  makeExclusion(16.0540, 108.2020, 48), // Keep runways clear
  { x: 641, z: 1126, r: 62 }, // Tran Thi Ly Bridge east abutment & cables
  { x: -108, z: 1231, r: 44 }, // Tran Thi Ly Bridge west abutment
  { x: 340, z: -24, r: 45 }, // Dragon Bridge east abutment
];

const STYLE_WALL_PALETTES: Record<BuildingStyle, string[]> = {
  shophouse: ['#f7e8c4', '#f2cf9e', '#eed4b8', '#d7e6de', '#dce8f2', '#f3c6b6', '#e8ead6', '#f4f0e4'],
  residential: ['#f2eadc', '#ecdab8', '#d9e3dc', '#dde5ee', '#ecd1c2', '#e9e6df', '#f4e0b8'],
  hotel: ['#f7f9fb', '#eef4f7', '#f0ebe2', '#dcecf2', '#e4ecf2', '#e5f0ee', '#f2e8dc'],
  commercial: ['#dce8f0', '#cfe0ec', '#eaf0f4', '#cedee6', '#eef4f6', '#e0eaee'],
  industrial: ['#c6cdd2', '#aeb8bf', '#d2d4d2', '#9fb0ba'],
  civic: ['#f2f0ea', '#eae4d4', '#dfe6e8', '#f5efe2'],
  religious: ['#f5e8cf', '#e8b9a8', '#f2dcb8', '#f7ede0'],
};

function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function signedAreaXZ(pts: [number, number][]): number {
  let area = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    area += pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1];
  }
  return area * 0.5;
}

function cleanRing(raw: [number, number][]): [number, number][] {
  const pts: [number, number][] = [];
  for (const [x, z] of raw) {
    if (pts.length > 0) {
      const prev = pts[pts.length - 1];
      if (Math.hypot(x - prev[0], z - prev[1]) < 0.25) continue;
    }
    pts.push([x, z]);
  }
  if (pts.length > 2) {
    const first = pts[0];
    const last = pts[pts.length - 1];
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) < 0.25) {
      pts.pop();
    }
  }
  return pts;
}

const STYLE_ID: Record<BuildingStyle, number> = { shophouse: 0, residential: 1, hotel: 2, commercial: 3, industrial: 4, civic: 5, religious: 6 };

interface Bucket {
  pos: number[];
  norm: number[];
  uv: number[];
  col: number[];
  b: number[];
  idx: number[];
}
const newBucket = (): Bucket => ({ pos: [], norm: [], uv: [], col: [], b: [], idx: [] });

type LayerName = 'wall' | 'flat' | 'tile' | 'metal' | 'prop';
type Chunk = Record<LayerName, Bucket>;

type Pt = [number, number];

/** Coarse occupancy raster used to place infill houses without touching roads, water, parks or real footprints */
class Occupancy {
  readonly cell = 3;
  readonly w: number;
  readonly h: number;
  readonly data: Uint8Array;
  constructor(readonly x0: number, readonly z0: number, x1: number, z1: number) {
    this.w = Math.ceil((x1 - x0) / this.cell);
    this.h = Math.ceil((z1 - z0) / this.cell);
    this.data = new Uint8Array(this.w * this.h);
  }
  get(x: number, z: number): number {
    const c = Math.floor((x - this.x0) / this.cell);
    const r = Math.floor((z - this.z0) / this.cell);
    return c < 0 || r < 0 || c >= this.w || r >= this.h ? 1 : this.data[r * this.w + c];
  }
  fill(ring: Pt[]): void {
    let lo = Infinity, hi = -Infinity;
    for (const [, z] of ring) {
      lo = Math.min(lo, z);
      hi = Math.max(hi, z);
    }
    const r0 = Math.max(0, Math.floor((lo - this.z0) / this.cell));
    const r1 = Math.min(this.h - 1, Math.floor((hi - this.z0) / this.cell));
    for (let r = r0; r <= r1; r++) {
      const z = this.z0 + (r + 0.5) * this.cell;
      const xs: number[] = [];
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [xa, za] = ring[i];
        const [xb, zb] = ring[j];
        if (za > z !== zb > z) xs.push(xa + ((xb - xa) * (z - za)) / (zb - za));
      }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const c0 = Math.max(0, Math.floor((xs[k] - this.x0) / this.cell));
        const c1 = Math.min(this.w - 1, Math.floor((xs[k + 1] - this.x0) / this.cell));
        for (let c = c0; c <= c1; c++) this.data[r * this.w + c] = 1;
      }
    }
  }
  line(a: Pt, b: Pt, half: number): void {
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const l = Math.hypot(dx, dz) || 1;
    const nx = (-dz / l) * half, nz = (dx / l) * half;
    const ex = (dx / l) * half * 0.5, ez = (dz / l) * half * 0.5;
    this.fill([[a[0] - ex + nx, a[1] - ez + nz], [b[0] + ex + nx, b[1] + ez + nz], [b[0] + ex - nx, b[1] + ez - nz], [a[0] - ex - nx, a[1] - ez - nz]]);
  }
}

interface Lot {
  ring: Pt[];
  height: number;
  style: BuildingStyle;
  seed: number;
}

export class BuildingSystem {
  readonly group = new THREE.Group();
  private readonly chunks = new Map<string, Chunk>();
  private readonly chunkSize = 640;
  private readonly beaconMat = new THREE.PointsMaterial({ color: new THREE.Color(5, 0.25, 0.12), size: 3.2, sizeAttenuation: true, transparent: true, depthWrite: false });
  private readonly materials: THREE.Material[] = [];
  private buildingCount = 0;
  private infillCount = 0;

  constructor(scene: THREE.Scene, buildingsData: BuildingsData, terrain: TerrainSystem, landuse: LanduseData, roads: RoadsData, private readonly collision: Collision) {
    this.group.name = 'DaNangBuildings';
    const beacons: number[] = [];
    const tint = new THREE.Color();
    const realRings: Pt[][] = [];
    const onRoad = roadCutter(roads);

    for (const b of buildingsData.buildings) {
      if (!b.footprint || b.footprint.length < 3) continue;
      const ring = cleanRing(b.footprint);
      if (ring.length < 3 || Math.abs(signedAreaXZ(ring)) < 10) continue;
      realRings.push(ring);
      const seed = hashStr(b.id || `${ring[0][0].toFixed(1)},${ring[0][1].toFixed(1)}`);
      const style: BuildingStyle = b.style in STYLE_ID ? b.style : 'shophouse';
      const useOsm = b.color && /^#[0-9a-fA-F]{6}$/.test(b.color);
      if (useOsm) tint.set(b.color!).lerp(new THREE.Color('#ebe8e0'), 0.3);
      const top = this.addBuilding(terrain, { ring, height: Math.max(3.2, b.height || 8), style, seed }, useOsm ? tint : null, onRoad(ring));
      if (top !== null && b.height > 55) beacons.push(ring[0][0], top + 2, ring[0][1]);
    }

    for (const lot of this.planInfill(terrain, realRings, landuse, roads)) {
      if (this.addBuilding(terrain, lot, null) !== null) this.infillCount++;
    }
    this.flush();

    if (beacons.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(beacons, 3));
      const pts = new THREE.Points(g, this.beaconMat);
      pts.name = 'AviationBeacons';
      this.group.add(pts);
    }
    scene.add(this.group);
  }

  /** OSM covers only part of Da Nang's housing; fill empty street frontage with tube houses so districts read as a real city */
  private planInfill(terrain: TerrainSystem, real: Pt[][], landuse: LanduseData, roads: RoadsData): Lot[] {
    const occ = new Occupancy(-5200, -5200, 2700, 6000);
    for (const r of real) occ.fill(r);
    for (const a of landuse.areas) {
      if (['park', 'beach', 'forest', 'grass', 'airport', 'plaza', 'pier'].includes(a.kind) && a.polygon.length >= 3) occ.fill(a.polygon);
    }
    for (const r of roads.roads) {
      const half = (r.width || 7) / 2 + (r.cls === 'runway' ? 170 : r.cls === 'service' || r.cls === 'footway' ? 0.8 : 2.2);
      for (let i = 1; i < r.points.length; i++) occ.line(r.points[i - 1], r.points[i], half);
    }
    for (const e of HERO_EXCLUSIONS) {
      const n = 12;
      occ.fill(Array.from({ length: n }, (_, i): Pt => [e.x + Math.cos((i / n) * 6.283) * (e.r + 22), e.z + Math.sin((i / n) * 6.283) * (e.r + 22)]));
    }
    occ.fill([[-3600, -150], [-2380, -150], [-2380, 3700], [-3600, 3700]]); // airport apron

    const cap = quality.level === 'high' ? 15000 : quality.level === 'medium' ? 10000 : 5500;
    const lots: Lot[] = [];
    const usable = roads.roads
      .filter((r) => !r.bridge && ['residential', 'tertiary', 'secondary', 'primary'].includes(r.cls) && r.points.length >= 2)
      .map((r) => ({ r, d: Math.hypot(r.points[0][0] - 200, r.points[0][1]) }))
      .sort((a, b) => a.d - b.d);
    let n = 7;
    const rnd = () => {
      n = (Math.imul(n, 1664525) + 1013904223) >>> 0;
      return n / 4294967296;
    };
    for (const { r } of usable) {
      if (lots.length >= cap) break;
      const major = r.cls !== 'residential';
      const half = (r.width || 7) / 2;
      for (let i = 1; i < r.points.length; i++) {
        const [ax, az] = r.points[i - 1];
        const [bx, bz] = r.points[i];
        const L = Math.hypot(bx - ax, bz - az);
        if (L < 9) continue;
        const tx = (bx - ax) / L, tz = (bz - az) / L;
        for (const side of [-1, 1]) {
          const nx = -tz * side, nz = tx * side;
          let s = 3 + rnd() * 3;
          while (s < L - 4) {
            const f = (major ? 5 : 4.3) + rnd() * 2.8;
            const depth = 11 + rnd() * 8;
            const set = half + 2.5 + rnd() * 0.5;
            if (s + f > L - 1) break;
            const x0 = ax + tx * s + nx * set, z0 = az + tz * s + nz * set;
            let free = true;
            for (let u = 0; free && u <= 2; u++) {
              for (let v = 0; v <= 5; v++) {
                const px = x0 + tx * f * (u * 0.46 + 0.04) + nx * depth * (v / 5) * 0.98;
                const pz = z0 + tz * f * (u * 0.46 + 0.04) + nz * depth * (v / 5) * 0.98;
                if (occ.get(px, pz)) {
                  free = false;
                  break;
                }
              }
            }
            if (free) {
              const h = terrain.getTerrainHeight(x0, z0);
              const h2 = terrain.getTerrainHeight(x0 + nx * depth, z0 + nz * depth);
              free = h > 1.0 && h < 16 && h2 > 1.0 && Math.abs(h - h2) < 3 && rnd() > 0.07;
            }
            if (free) {
              const ring: Pt[] = [[x0, z0], [x0 + tx * f, z0 + tz * f], [x0 + tx * f + nx * depth, z0 + tz * f + nz * depth], [x0 + nx * depth, z0 + nz * depth]];
              occ.fill([[x0 + nx, z0 + nz], [x0 + tx * f * 0.98 + nx, z0 + tz * f * 0.98 + nz], ring[2], ring[3]]);
              const floors = major ? 2 + Math.floor(rnd() * 4.5) : 1 + Math.floor(rnd() * 3.6);
              lots.push({ ring, height: 3.9 + (floors - 1) * 3.4 + 0.5, style: rnd() < (major ? 0.85 : 0.55) ? 'shophouse' : 'residential', seed: Math.floor(rnd() * 4294967295) });
              if (lots.length >= cap) return lots;
            }
            s += free ? f + (rnd() < 0.12 ? 1.5 : 0.02) : 3;
          }
        }
      }
    }
    return lots;
  }

  private chunkFor(x: number, z: number): Chunk {
    const key = `${Math.floor(x / this.chunkSize)},${Math.floor(z / this.chunkSize)}`;
    let c = this.chunks.get(key);
    if (!c) {
      c = { wall: newBucket(), flat: newBucket(), tile: newBucket(), metal: newBucket(), prop: newBucket() };
      this.chunks.set(key, c);
    }
    return c;
  }

  private quad(b: Bucket, p: number[], n: [number, number, number], uv: number[], c: THREE.Color, extra?: [number, number, number, number]): void {
    const v = b.pos.length / 3;
    b.pos.push(...p);
    for (let i = 0; i < 4; i++) {
      b.norm.push(n[0], n[1], n[2]);
      b.col.push(c.r, c.g, c.b);
      if (extra) b.b.push(extra[0], extra[1], extra[2], extra[3]);
    }
    b.uv.push(...uv);
    b.idx.push(v, v + 1, v + 2, v, v + 2, v + 3);
  }

  /** Oriented box; walls carry facade attributes when `extra` is given */
  private box(b: Bucket, cx: number, y: number, cz: number, sx: number, sy: number, sz: number, ax: number, az: number, c: THREE.Color, seed?: number): void {
    const bxx = -az, bxz = ax;
    const P = (u: number, v: number): Pt => [cx + ax * u * sx * 0.5 + bxx * v * sz * 0.5, cz + az * u * sx * 0.5 + bxz * v * sz * 0.5];
    const r = [P(-1, 1), P(1, 1), P(1, -1), P(-1, -1)];
    for (let i = 0; i < 4; i++) {
      const p = r[i], q = r[(i + 1) % 4];
      const dx = q[0] - p[0], dz = q[1] - p[1];
      const l = Math.hypot(dx, dz);
      this.quad(b, [p[0], y, p[1], q[0], y, q[1], q[0], y + sy, q[1], p[0], y + sy, p[1]], [-dz / l, 0, dx / l], [0, 0, l, 0, l, sy, 0, sy], c, seed === undefined ? undefined : [0, seed, 1.0, 50]);
    }
    this.quad(b, [r[0][0], y + sy, r[0][1], r[1][0], y + sy, r[1][1], r[2][0], y + sy, r[2][1], r[3][0], y + sy, r[3][1]], [0, 1, 0], [0, 0, sx, 0, sx, sz, 0, sz], c, seed === undefined ? undefined : [0, seed, 1.0, 50]);
  }

  private tank(b: Bucket, x: number, y: number, z: number, ax: number, az: number, steel: THREE.Color): void {
    // Horizontal stainless water tank on a stand: the signature of every Vietnamese rooftop
    const R = 0.62, L = 1.9, n = 10;
    const bx = -az, bz = ax;
    for (let i = 0; i < n; i++) {
      const a0 = (i / n) * Math.PI * 2, a1 = ((i + 1) / n) * Math.PI * 2;
      const v = b.pos.length / 3;
      for (const [a, s] of [[a0, -1], [a0, 1], [a1, 1], [a1, -1]] as Pt[]) {
        const u = Math.cos(a) * R, w = Math.sin(a) * R;
        b.pos.push(x + bx * u + ax * s * L * 0.5, y + 1.35 + w, z + bz * u + az * s * L * 0.5);
        b.norm.push(bx * Math.cos(a), Math.sin(a), bz * Math.cos(a));
        b.uv.push(0, 0);
        b.col.push(steel.r, steel.g, steel.b);
      }
      b.idx.push(v, v + 2, v + 1, v, v + 3, v + 2);
      for (const s of [-1, 1]) {
        const e = b.pos.length / 3;
        for (const [r, a] of [[0, 0], [R, a0], [R, a1]] as Pt[]) {
          b.pos.push(x + bx * Math.cos(a) * r + ax * s * (L * 0.5 + (r ? 0 : 0.16)), y + 1.35 + Math.sin(a) * r, z + bz * Math.cos(a) * r + az * s * (L * 0.5 + (r ? 0 : 0.16)));
          b.norm.push(ax * s, 0, az * s);
          b.uv.push(0, 0);
          b.col.push(steel.r * 0.9, steel.g * 0.9, steel.b * 0.9);
        }
        if (s > 0) b.idx.push(e, e + 2, e + 1);
        else b.idx.push(e, e + 1, e + 2);
      }
    }
    this.box(b, x, y, z, 1.5, 0.75, 0.9, ax, az, new THREE.Color(0.1, 0.1, 0.1));
  }

  private addBuilding(terrain: TerrainSystem, lot: Lot, override: THREE.Color | null, passable = false): number | null {
    let { ring } = lot;
    const { style, seed, height } = lot;
    let cx = 0, cz = 0, minH = Infinity;
    for (const [x, z] of ring) {
      cx += x / ring.length;
      cz += z / ring.length;
      minH = Math.min(minH, terrain.getTerrainHeight(x, z));
    }
    if (this.isExcluded(cx, cz)) return null;
    const groundC = terrain.getTerrainHeight(cx, cz);
    if (groundC < -0.5) return null;
    const area = signedAreaXZ(ring);
    if (area > 0) ring = [...ring].reverse(); // consistent outward winding

    const chunk = this.chunkFor(cx, cz);
    const wallPal = STYLE_WALL_PALETTES[style];
    const wall = override ? override.clone() : new THREE.Color(wallPal[seed % wallPal.length]);
    // Sun-bleached paint: pull storybook pastels toward believable masonry reflectance
    const lum = wall.r * 0.3 + wall.g * 0.6 + wall.b * 0.1;
    const fade = 0.72 + ((seed >>> 9) % 100) / 420;
    wall.setRGB((wall.r * 0.82 + lum * 0.18) * fade * 0.82, (wall.g * 0.82 + lum * 0.18) * fade * 0.82, (wall.b * 0.82 + lum * 0.18) * fade * 0.82);

    const base = Math.max(0.4, Math.min(groundC, minH + 1.2));
    const foot = Math.min(minH, groundC) - 2;
    const topY = Math.max(0.4, groundC) + height;
    const A = Math.abs(area);
    const s01 = (seed % 9973) / 9973;
    const pitched = ring.length === 4 && A < 420 && height < 16 && (style === 'religious' || style === 'industrial' || ((seed >>> 7) % 100) < (style === 'residential' ? 58 : 34));
    const parapet = pitched ? 0 : style === 'hotel' || style === 'commercial' ? 1.3 : 0.95;
    const H = topY + parapet - base;
    const sid = STYLE_ID[style];

    for (let i = 0; i < ring.length; i++) {
      const p = ring[i], q = ring[(i + 1) % ring.length];
      const dx = q[0] - p[0], dz = q[1] - p[1];
      const l = Math.hypot(dx, dz);
      if (l < 0.2) continue;
      const n: [number, number, number] = [-dz / l, 0, dx / l];
      const yt = topY + parapet;
      this.quad(chunk.wall, [p[0], foot, p[1], q[0], foot, q[1], q[0], yt, q[1], p[0], yt, p[1]], n, [0, foot - base, l, foot - base, l, H, 0, H], wall, [sid, s01, l, H]);
    }

    if (pitched) this.pitchedRoof(chunk, ring, topY, style, seed, wall, s01);
    else {
      const roofPal = new THREE.Color().setScalar(0.9 + s01 * 0.9);
      roofPal.multiply(new THREE.Color(1.05, 1.0, 0.94));
      const tris = THREE.ShapeUtils.triangulateShape(ring.map(([x, z]) => new THREE.Vector2(x, -z)), []);
      const f = chunk.flat;
      const v = f.pos.length / 3;
      for (const [x, z] of ring) {
        f.pos.push(x, topY, z);
        f.norm.push(0, 1, 0);
        f.uv.push(x / 4, z / 4);
        f.col.push(roofPal.r, roofPal.g, roofPal.b);
      }
      for (const [a, b, c] of tris) {
        const ny = (ring[b][1] - ring[a][1]) * (ring[c][0] - ring[a][0]) - (ring[b][0] - ring[a][0]) * (ring[c][1] - ring[a][1]);
        if (ny >= 0) f.idx.push(v + a, v + b, v + c);
        else f.idx.push(v + a, v + c, v + b);
      }
      // Parapet: inner face and coping
      const t = 0.24;
      const inner: Pt[] = ring.map((p, i) => {
        const a = ring[(i + ring.length - 1) % ring.length], b = ring[(i + 1) % ring.length];
        const l1 = Math.hypot(p[0] - a[0], p[1] - a[1]) || 1, l2 = Math.hypot(b[0] - p[0], b[1] - p[1]) || 1;
        const n1x = -(p[1] - a[1]) / l1, n1z = (p[0] - a[0]) / l1, n2x = -(b[1] - p[1]) / l2, n2z = (b[0] - p[0]) / l2;
        const k = t / Math.max(0.35, 1 + n1x * n2x + n1z * n2z);
        return [p[0] - (n1x + n2x) * k, p[1] - (n1z + n2z) * k];
      });
      const cop = wall.clone().multiplyScalar(0.9);
      for (let i = 0; i < ring.length; i++) {
        const j = (i + 1) % ring.length;
        const p = inner[i], q = inner[j], P = ring[i], Q = ring[j];
        const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
        if (l < 0.3) continue;
        const yt = topY + parapet;
        const nx = (q[1] - p[1]) / l, nz = -(q[0] - p[0]) / l;
        this.quad(chunk.wall, [q[0], topY, q[1], p[0], topY, p[1], p[0], yt, p[1], q[0], yt, q[1]], [nx, 0, nz], [0, 2, l, 2, l, 2 + parapet, 0, 2 + parapet], cop, [0, s01, 1, 50]);
        this.quad(chunk.wall, [P[0], yt, P[1], Q[0], yt, Q[1], q[0], yt, q[1], p[0], yt, p[1]], [0, 1, 0], [0, 6, l, 6, l, 6.2, 0, 6.2], cop, [0, s01, 1, 50]);
      }
      this.roofProps(chunk, ring, cx, cz, topY, A, height, style, seed, s01, wall);
    }

    this.collision.add({ ring, base: -Infinity, top: topY + parapet, passable });
    this.buildingCount++;
    return topY + parapet;
  }

  private pitchedRoof(chunk: Chunk, ring: Pt[], y: number, style: BuildingStyle, seed: number, wall: THREE.Color, s01: number): void {
    // Orient so edge 0-1 is the long side; ridge runs parallel to it
    const len = (i: number) => Math.hypot(ring[(i + 1) % 4][0] - ring[i][0], ring[(i + 1) % 4][1] - ring[i][1]);
    const r = len(0) + len(2) >= len(1) + len(3) ? ring : [ring[1], ring[2], ring[3], ring[0]];
    const span = (Math.hypot(r[2][0] - r[1][0], r[2][1] - r[1][1]) + Math.hypot(r[3][0] - r[0][0], r[3][1] - r[0][1])) / 2;
    const isMetal = style === 'industrial' || (style !== 'religious' && (seed >>> 13) % 100 < 58);
    const rise = span * (isMetal ? 0.16 : style === 'religious' ? 0.5 : 0.3);
    const mid = (a: Pt, b: Pt): Pt => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const m1 = mid(r[1], r[2]), m0 = mid(r[3], r[0]);
    const o = 0.45; // eaves overhang
    const b = isMetal ? chunk.metal : chunk.tile;
    const metals = [[0.8, 1.6, 2.6], [2.9, 0.9, 0.7], [1.9, 1.95, 1.95], [1.1, 1.9, 1.4], [2.5, 2.4, 2.2]];
    const mc = metals[(seed >>> 17) % metals.length];
    const col = isMetal ? new THREE.Color(mc[0], mc[1], mc[2]) : new THREE.Color().setScalar(0.7 + s01 * 0.55);
    const slope = (a: Pt, c: Pt, d: Pt, e: Pt) => {
      // a-c: eave edge, d-e: ridge edge
      const L = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1;
      const ux = (c[0] - a[0]) / L, uz = (c[1] - a[1]) / L;
      const nx = -uz, nz = ux; // outward
      const drop = (o * rise) / (span / 2);
      const n = new THREE.Vector3(nx * rise, span / 2, nz * rise).normalize();
      const sl = Math.hypot(span / 2 + o, rise);
      this.quad(
        b,
        [a[0] + nx * o - ux * 0.3, y - drop, a[1] + nz * o - uz * 0.3, c[0] + nx * o + ux * 0.3, y - drop, c[1] + nz * o + uz * 0.3, d[0] + ux * 0.3, y + rise, d[1] + uz * 0.3, e[0] - ux * 0.3, y + rise, e[1] - uz * 0.3],
        [n.x, n.y, n.z],
        [0, 0, L / 2.6, 0, L / 2.6, sl / 2.6, 0, sl / 2.6],
        col
      );
    };
    slope(r[0], r[1], m1, m0);
    slope(r[2], r[3], m0, m1);
    for (const [p, q, m] of [[r[1], r[2], m1], [r[3], r[0], m0]] as [Pt, Pt, Pt][]) {
      const dx = q[0] - p[0], dz = q[1] - p[1];
      const l = Math.hypot(dx, dz) || 1;
      this.quad(chunk.wall, [p[0], y, p[1], q[0], y, q[1], m[0], y + rise, m[1], m[0], y + rise, m[1]], [-dz / l, 0, dx / l], [0, 6, l, 6, l / 2, 6 + rise, l / 2, 6 + rise], wall, [0, s01, 1, 50]);
    }
  }

  private roofProps(chunk: Chunk, ring: Pt[], cx: number, cz: number, y: number, area: number, height: number, style: BuildingStyle, seed: number, s01: number, wall: THREE.Color): void {
    const l0 = Math.hypot(ring[1][0] - ring[0][0], ring[1][1] - ring[0][1]) || 1;
    const ax = (ring[1][0] - ring[0][0]) / l0, az = (ring[1][1] - ring[0][1]) / l0;
    const bx = -az, bz = ax;
    const R = Math.sqrt(area);
    const at = (u: number, v: number): Pt => [cx + ax * u * R + bx * v * R, cz + az * u * R + bz * v * R];
    const rnd = (k: number) => (((seed >>> (k % 17)) ^ (seed * (k + 3))) >>> 0) % 1000 / 1000;
    const steel = new THREE.Color(0.62, 0.63, 0.64);
    const inside = ([x, z]: Pt) => pointIn(x, z, ring);
    if (style === 'hotel' || style === 'commercial') {
      if (area > 90) {
        const hh = height > 28 ? 4.2 : 2.8;
        this.box(chunk.wall, cx, y, cz, R * 0.42, hh, R * 0.3, ax, az, wall.clone().multiplyScalar(0.85), s01);
        if (height > 28) this.box(chunk.wall, cx + ax * R * 0.06, y + hh, cz + az * R * 0.06, R * 0.18, 2.4, R * 0.16, ax, az, wall.clone().multiplyScalar(0.7), s01);
      }
      const units = Math.min(7, Math.floor(area / 80));
      for (let i = 0; i < units; i++) {
        const p = at((rnd(i) - 0.5) * 0.75, i % 2 ? 0.3 : -0.3);
        if (inside(p)) this.box(chunk.prop, p[0], y + 0.25, p[1], 1.9, 1.5, 1.2, ax, az, new THREE.Color(0.42, 0.43, 0.43));
      }
      return;
    }
    if (area > 26 && rnd(1) < 0.7) {
      const p = at(0.0, rnd(2) < 0.5 ? 0.28 : -0.28);
      if (inside(p)) this.box(chunk.wall, p[0], y, p[1], Math.min(3.2, R * 0.42), 2.5, Math.min(3.6, R * 0.4), ax, az, wall, s01);
    }
    if (rnd(3) < 0.72) {
      const p = at((rnd(4) - 0.5) * 0.2, (rnd(5) - 0.5) * 0.35);
      if (inside(p)) this.tank(chunk.prop, p[0], y, p[1], ax, az, steel);
    }
    if (rnd(6) < 0.4) {
      const p = at(0.12, (rnd(7) - 0.5) * 0.6);
      if (inside(p)) this.box(chunk.prop, p[0], y + 0.1, p[1], 0.9, 0.7, 0.35, ax, az, new THREE.Color(0.6, 0.6, 0.58));
    }
  }

  private flush(): void {
    const S = Assets.surfaces;
    const surf = (name: 'concrete' | 'rooftile' | 'corrugated', o: THREE.MeshStandardMaterialParameters) =>
      new THREE.MeshStandardMaterial({ map: S[name].diff, normalMap: S[name].nor, roughnessMap: S[name].arm, vertexColors: true, ...o });
    const mats: Record<LayerName, THREE.MeshStandardMaterial> = {
      wall: createFacadeMaterial(),
      flat: surf('concrete', { roughness: 1.4, color: new THREE.Color(1.6, 1.6, 1.6) }),
      tile: surf('rooftile', { roughness: 1 }),
      metal: surf('corrugated', { roughness: 1.1, metalness: 0.25, side: THREE.DoubleSide }),
      prop: new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.72, roughness: 0.34 }),
    };
    this.materials.push(...Object.values(mats));
    for (const c of this.chunks.values()) {
      for (const k of Object.keys(c) as LayerName[]) {
        const b = c[k];
        if (!b.idx.length) continue;
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
        g.setAttribute('normal', new THREE.Float32BufferAttribute(b.norm, 3));
        g.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
        g.setAttribute('color', new THREE.Float32BufferAttribute(b.col, 3));
        if (b.b.length) g.setAttribute('aB', new THREE.Float32BufferAttribute(b.b, 4));
        g.setIndex(b.idx);
        g.computeBoundingSphere();
        const m = new THREE.Mesh(g, mats[k]);
        m.castShadow = k !== 'flat';
        m.receiveShadow = true;
        m.matrixAutoUpdate = false;
        m.name = `Buildings_${k}`;
        this.group.add(m);
      }
    }
    this.chunks.clear();
  }

  private isExcluded(x: number, z: number): boolean {
    return HERO_EXCLUSIONS.some((e) => Math.hypot(x - e.x, z - e.z) <= e.r);
  }

  /** Roof elevation at a point, or -Infinity in the open. Used to keep the camera out of walls. */
  getRoofHeight(x: number, z: number): number {
    return this.collision.roofAt(x, z);
  }

  update(nightFactor: number): void {
    facadeUniforms.uNight.value = nightFactor;
    this.beaconMat.opacity = nightFactor;
  }

  getStats(): { buildings: number; infill: number } {
    return { buildings: this.buildingCount - this.infillCount, infill: this.infillCount };
  }

  dispose(): void {
    this.group.traverse((o) => {
      if (o instanceof THREE.Mesh || o instanceof THREE.Points) o.geometry.dispose();
    });
    this.materials.forEach((m) => m.dispose());
    this.beaconMat.dispose();
  }
}

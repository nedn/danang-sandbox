import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { BuildingsData, BuildingStyle, LanduseData, RoadsData, WaterData } from '../core/types';
import { latLonToWorld } from '../core/geo';
import { Assets } from '../render/Assets';
import { quality } from '../render/quality';
import { createFacadeMaterial, facadeUniforms } from './facadeMaterial';
import { BLADE_COLS, BLADE_ROWS, buildBladeSignAtlas, buildNamedSignAtlas } from './signAtlas';
import { pointIn, type Collision } from './Collision';
import type { TerrainSystem } from './TerrainSystem';

type Pt = [number, number];

function distToSeg(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax, dz = bz - az;
  const l2 = dx * dx + dz * dz;
  const t = l2 > 1e-4 ? Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l2)) : 0;
  return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
}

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

interface ObbExclusion {
  cx: number;
  cz: number;
  /** Half-extents in local axes */
  hx: number;
  hz: number;
  /** Unit local X axis (cos, sin) */
  ax: number;
  az: number;
}

function makeExclusion(lat: number, lon: number, r: number): ExclusionZone {
  const [x, z] = latLonToWorld(lat, lon);
  return { x, z, r };
}

function inObb(x: number, z: number, o: ObbExclusion, pad = 0): boolean {
  const dx = x - o.cx, dz = z - o.cz;
  const u = dx * o.ax + dz * o.az;
  const v = -dx * o.az + dz * o.ax;
  return Math.abs(u) <= o.hx + pad && Math.abs(v) <= o.hz + pad;
}

function obbCorners(o: ObbExclusion, pad = 0): Pt[] {
  const hx = o.hx + pad, hz = o.hz + pad;
  const bx = -o.az, bz = o.ax;
  return [
    [o.cx - o.ax * hx - bx * hz, o.cz - o.az * hx - bz * hz],
    [o.cx + o.ax * hx - bx * hz, o.cz + o.az * hx - bz * hz],
    [o.cx + o.ax * hx + bx * hz, o.cz + o.az * hx + bz * hz],
    [o.cx - o.ax * hx + bx * hz, o.cz - o.az * hx + bz * hz],
  ];
}

// Exclusions for handcrafted hero landmarks & bridge abutments so there is zero double geometry or clipping
const HERO_EXCLUSIONS: ExclusionZone[] = [
  makeExclusion(16.0772, 108.2223, 56), // Da Nang Admin Center
  makeExclusion(16.0666, 108.2233, 44), // Pink Cathedral
  makeExclusion(16.0631, 108.2305, 34), // Love Lock Bridge / Carp-Dragon nominal bank
  makeExclusion(16.0405, 108.2268, 64), // Sun Wheel
  makeExclusion(16.1003, 108.2778, 56), // Lady Buddha
  makeExclusion(16.0578, 108.2062, 46), // Airport ATC Tower (generous clearance)
  { x: 641, z: 1126, r: 62 }, // Tran Thi Ly Bridge east abutment & cables
  { x: -108, z: 1231, r: 44 }, // Tran Thi Ly Bridge west abutment
  { x: 340, z: -24, r: 45 }, // Dragon Bridge east abutment
];

// Terminal T1/T2 + seagull roof + jet bridges + parked airliners + concrete apron + curbside + ATC connecting ramp
// Plus Love Lock Bridge & Carp-Dragon riverfront promenade (shore-snapped west of 16.0631, 108.2305)
const [APT_TERM_X, APT_TERM_Z] = latLonToWorld(16.0545, 108.2066);
const [LL_NOM_X, LL_NOM_Z] = latLonToWorld(16.0631, 108.2305);
const HERO_OBBS: ObbExclusion[] = [
  // Full Da Nang Airport Terminal + Apron + Jet Bridges + Parked Airliners + North/South Clearances + ATC zone
  { cx: APT_TERM_X - 45, cz: APT_TERM_Z - 95, hx: 145, hz: 325, ax: 1, az: 0 },
  // Western airfield apron & taxiway clear box
  { cx: -3010, cz: 1800, hx: 690, hz: 2100, ax: 1, az: 0 },
  // Love Lock Bridge pier + Carp-Dragon pedestal + east riverbank plaza (keeps dry-land hotels east of promenade intact)
  { cx: LL_NOM_X - 66, cz: LL_NOM_Z - 18, hx: 52, hz: 68, ax: 1, az: 0 },
];

// Warm Da Nang coastal resort & urban masonry palettes (breaks up repetitive grey/white grid towers)
const STYLE_WALL_PALETTES: Record<BuildingStyle, string[]> = {
  shophouse: ['#f7e8c4', '#f2cf9e', '#eed4b8', '#d7e6de', '#dce8f2', '#f3c6b6', '#e8ead6', '#f4f0e4', '#ecdcb9', '#d9c4b0'],
  residential: ['#f2eadc', '#ecdab8', '#d9e3dc', '#dde5ee', '#ecd1c2', '#e9e6df', '#f4e0b8', '#e3d5c3'],
  hotel: ['#f0e9dd', '#e7dac5', '#efe6d8', '#d8e5e6', '#e2d7c7', '#e9d8cb', '#cddae2', '#f3efe6', '#d9d3c7', '#c9d7de'],
  commercial: ['#d4e0e6', '#bfd1dc', '#d8d4ca', '#c5d3d4', '#dedad0', '#cad8e0', '#b7c6ce'],
  industrial: ['#c6cdd2', '#aeb8bf', '#d2d4d2', '#9fb0ba'],
  civic: ['#f2e6c8', '#eae0c4', '#e4ddd0', '#f5efe2'], // warm French-colonial ochre/cream
  religious: ['#f5e8cf', '#e8b9a8', '#f2dcb8', '#f7ede0'],
};

const AWNING_PALETTE: [number, number, number][] = [
  [0.08, 0.34, 0.24], // deep emerald
  [0.52, 0.11, 0.09], // Vietnamese burgundy red
  [0.08, 0.24, 0.46], // cobalt blue
  [0.68, 0.46, 0.10], // mustard gold
  [0.62, 0.26, 0.14], // terracotta
  [0.14, 0.38, 0.42], // coastal teal
  [0.72, 0.70, 0.64], // sun-bleached cream
  [0.44, 0.47, 0.48], // weathered zinc
];

const CROWN_LED_COLORS: [number, number, number][] = [
  [1.0, 0.80, 0.42], // warm gold
  [0.95, 0.92, 0.82], // champagne white
  [0.32, 0.82, 0.96], // Han River cyan
  [1.0, 0.56, 0.34], // sunset coral
];

function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function signedAreaXZ(pts: Pt[]): number {
  let area = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    area += pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1];
  }
  return area * 0.5;
}

function cleanRing(raw: Pt[]): Pt[] {
  const pts: Pt[] = [];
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
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) < 0.25) pts.pop();
  }
  return pts;
}

interface MinRect {
  cx: number;
  cz: number;
  ax: number;
  az: number;
  /** Half-length along ax, az (>= b) */
  a: number;
  /** Half-width along -az, ax */
  b: number;
}

/** Minimum-area oriented bounding rectangle for arbitrary building footprints (adapted from jeantimex/tokyo meshing.js) */
function minAreaRect(ring: Pt[]): MinRect | null {
  if (ring.length < 3) return null;
  let bestArea = Infinity;
  let best: MinRect | null = null;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i], q = ring[(i + 1) % ring.length];
    const dx = q[0] - p[0], dz = q[1] - p[1];
    const l = Math.hypot(dx, dz);
    if (l < 0.3) continue;
    const ux = dx / l, uz = dz / l;
    const vx = -uz, vz = ux;
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const [x, z] of ring) {
      const u = x * ux + z * uz;
      const v = x * vx + z * vz;
      if (u < u0) u0 = u;
      if (u > u1) u1 = u;
      if (v < v0) v0 = v;
      if (v > v1) v1 = v;
    }
    const w = u1 - u0, h = v1 - v0;
    const area = w * h;
    if (area < bestArea) {
      bestArea = area;
      const cu = (u0 + u1) * 0.5, cv = (v0 + v1) * 0.5;
      const cx = cu * ux + cv * vx, cz = cu * uz + cv * vz;
      if (w >= h) best = { cx, cz, ax: ux, az: uz, a: w * 0.5, b: h * 0.5 };
      else best = { cx, cz, ax: vx, az: vz, a: h * 0.5, b: w * 0.5 };
    }
  }
  return best;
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

type LayerName = 'wall' | 'flat' | 'tile' | 'metal' | 'prop' | 'trim' | 'glass' | 'rail' | 'blade';
type Chunk = Record<LayerName, Bucket>;

/** Crisp Vietnamese balcony steel grille alpha-cutout texture (replaces 8+ box balusters per balcony -> 18x fewer tris!) */
function buildBalconyGrilleTexture(): THREE.CanvasTexture {
  const W = 128, H = 64;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const x = c.getContext('2d')!;
  x.clearRect(0, 0, W, H);
  // Top handrail + bottom bar + mid tie bar
  x.fillStyle = '#25282c';
  x.fillRect(0, 0, W, 6);
  x.fillRect(0, H - 5, W, 5);
  x.fillRect(0, Math.floor(H * 0.72), W, 3);
  // Crisp vertical Vietnamese steel safety bars
  for (let i = 0; i < 8; i++) {
    x.fillRect(i * 16 + 6, 4, 4, H - 8);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.ClampToEdgeWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = quality.anisotropy;
  return t;
}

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
  name?: string;
}

interface IndexedWaterPoly {
  outer: Pt[];
  holes?: Pt[][];
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

/** Composite vertex-colored wall-mounted outdoor AC condenser unit (+X outward normal, local origin on wall) */
function buildAcUnitGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const addBox = (w: number, h: number, d: number, x: number, y: number, z: number, r: number, g: number, b: number) => {
    const geo = new THREE.BoxGeometry(w, h, d).translate(x, y, z);
    const cols = new Float32Array(geo.attributes.position.count * 3);
    for (let i = 0; i < geo.attributes.position.count; i++) {
      cols[i * 3] = r; cols[i * 3 + 1] = g; cols[i * 3 + 2] = b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    parts.push(geo);
  };
  // Outer cabinet (sun-bleached cream-grey)
  addBox(0.32, 0.56, 0.78, 0.22, 0.0, 0.0, 0.74, 0.73, 0.70);
  // Dark recessed fan grille disc on front face (+X)
  const fan = new THREE.CylinderGeometry(0.21, 0.21, 0.03, 8).rotateZ(Math.PI / 2).translate(0.385, 0.0, -0.10);
  const fcols = new Float32Array(fan.attributes.position.count * 3);
  for (let i = 0; i < fan.attributes.position.count; i++) {
    fcols[i * 3] = 0.12; fcols[i * 3 + 1] = 0.13; fcols[i * 3 + 2] = 0.14;
  }
  fan.setAttribute('color', new THREE.BufferAttribute(fcols, 3));
  parts.push(fan);
  // Service grille louvers strip on right side of front
  addBox(0.025, 0.36, 0.18, 0.385, 0.02, 0.25, 0.55, 0.56, 0.54);
  // Two dark steel L-brackets anchoring to facade
  addBox(0.34, 0.04, 0.04, 0.17, -0.30, -0.26, 0.25, 0.26, 0.27);
  addBox(0.34, 0.04, 0.04, 0.17, -0.30, 0.26, 0.25, 0.26, 0.27);
  return mergeGeometries(parts, false)!;
}

export class BuildingSystem {
  readonly group = new THREE.Group();
  private readonly chunks = new Map<string, Chunk>();
  private readonly namedBucket = newBucket();
  private readonly crownLedBucket = newBucket();
  private readonly acMatrices: THREE.Matrix4[] = [];
  private readonly maxAcUnits = quality.level === 'high' ? 2200 : quality.level === 'medium' ? 1200 : 500;
  private readonly tmpObj = new THREE.Object3D();
  private readonly chunkSize = 760;
  private readonly beaconMat = new THREE.PointsMaterial({ color: new THREE.Color(5, 0.25, 0.12), size: 3.2, sizeAttenuation: true, transparent: true, depthWrite: false });
  private bladeMat!: THREE.MeshStandardMaterial;
  private namedMat: THREE.MeshStandardMaterial | null = null;
  private crownLedMat!: THREE.MeshStandardMaterial;
  private readonly materials: THREE.Material[] = [];
  private readonly runwaySegs: [number, number, number, number][] = [];
  private readonly waterPolys: IndexedWaterPoly[] = [];
  private readonly namedAtlas: ReturnType<typeof buildNamedSignAtlas>;
  private buildingCount = 0;
  private infillCount = 0;
  private balconyCount = 0;
  private awningCount = 0;
  private bladeCount = 0;

  constructor(
    scene: THREE.Scene,
    buildingsData: BuildingsData,
    terrain: TerrainSystem,
    landuse: LanduseData,
    roads: RoadsData,
    private readonly collision: Collision,
    water?: WaterData
  ) {
    this.group.name = 'DaNangBuildings';

    // Precompute actual tilted runway segments so ZERO buildings clip runways or clearways
    for (const r of roads.roads) {
      if (r.cls === 'runway' && r.points.length >= 2) {
        for (let i = 1; i < r.points.length; i++) {
          this.runwaySegs.push([r.points[i - 1][0], r.points[i - 1][1], r.points[i][0], r.points[i][1]]);
        }
      }
    }

    // Index river/ocean/canal/basin polygons when supplied (also backed by carved DEM height check below)
    if (water?.polygons?.length) {
      for (const wp of water.polygons) {
        if (wp.outer.length < 3) continue;
        if (wp.kind !== 'river' && wp.kind !== 'ocean' && wp.kind !== 'canal' && wp.kind !== 'basin') continue;
        let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
        for (const [px, pz] of wp.outer) {
          if (px < x0) x0 = px;
          if (px > x1) x1 = px;
          if (pz < z0) z0 = pz;
          if (pz > z1) z1 = pz;
        }
        this.waterPolys.push({ outer: wp.outer, holes: wp.holes, x0, x1, z0, z1 });
      }
    }

    // Pack real short OSM building names into a dynamic sign atlas (inspired by jeantimex/tokyo signs.js)
    const realNames: string[] = [];
    for (const b of buildingsData.buildings) {
      if (b.name && (b.style === 'shophouse' || b.style === 'hotel' || b.style === 'commercial' || b.style === 'civic')) {
        realNames.push(b.name);
      }
    }
    this.namedAtlas = buildNamedSignAtlas(realNames);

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
      const top = this.addBuilding(
        terrain,
        { ring, height: Math.max(3.2, b.height || 8), style, seed, name: b.name },
        useOsm ? tint : null,
        onRoad(ring)
      );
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
      const half = (r.width || 7) / 2 + (r.cls === 'runway' ? 185 : r.cls === 'service' || r.cls === 'footway' ? 0.8 : 2.2);
      for (let i = 1; i < r.points.length; i++) occ.line(r.points[i - 1], r.points[i], half);
    }
    for (const e of HERO_EXCLUSIONS) {
      const n = 12;
      occ.fill(Array.from({ length: n }, (_, i): Pt => [e.x + Math.cos((i / n) * 6.283) * (e.r + 22), e.z + Math.sin((i / n) * 6.283) * (e.r + 22)]));
    }
    for (const o of HERO_OBBS) {
      occ.fill(obbCorners(o, 18));
    }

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
              const h0 = terrain.getTerrainHeight(x0, z0);
              const h1 = terrain.getTerrainHeight(x0 + tx * f, z0 + tz * f);
              const h2 = terrain.getTerrainHeight(x0 + nx * depth, z0 + nz * depth);
              const h3 = terrain.getTerrainHeight(x0 + tx * f + nx * depth, z0 + tz * f + nz * depth);
              const mn = Math.min(h0, h1, h2, h3), mx = Math.max(h0, h1, h2, h3);
              free = mn > 1.0 && mx < 16 && mx - mn < 3 && rnd() > 0.07;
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
      c = {
        wall: newBucket(),
        flat: newBucket(),
        tile: newBucket(),
        metal: newBucket(),
        prop: newBucket(),
        trim: newBucket(),
        glass: newBucket(),
        rail: newBucket(),
        blade: newBucket(),
      };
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

  private tri(b: Bucket, p0: number[], p1: number[], p2: number[], n: [number, number, number], c: THREE.Color, uv = [0, 0, 1, 0, 0.5, 1]): void {
    const v = b.pos.length / 3;
    b.pos.push(...p0, ...p1, ...p2);
    for (let i = 0; i < 3; i++) {
      b.norm.push(n[0], n[1], n[2]);
      b.col.push(c.r, c.g, c.b);
    }
    b.uv.push(...uv);
    b.idx.push(v, v + 1, v + 2);
  }

  /** Oriented box; walls carry facade attributes when `seed` is given */
  private box(b: Bucket, cx: number, y: number, cz: number, sx: number, sy: number, sz: number, ax: number, az: number, c: THREE.Color, seed?: number): void {
    const bxx = -az, bxz = ax;
    const P = (u: number, v: number): Pt => [cx + ax * u * sx * 0.5 + bxx * v * sz * 0.5, cz + az * u * sx * 0.5 + bxz * v * sz * 0.5];
    const r = [P(-1, 1), P(1, 1), P(1, -1), P(-1, -1)];
    for (let i = 0; i < 4; i++) {
      const p = r[i], q = r[(i + 1) % 4];
      const dx = q[0] - p[0], dz = q[1] - p[1];
      const l = Math.hypot(dx, dz) || 1;
      this.quad(b, [p[0], y, p[1], q[0], y, q[1], q[0], y + sy, q[1], p[0], y + sy, p[1]], [-dz / l, 0, dx / l], [0, 0, l, 0, l, sy, 0, sy], c, seed === undefined ? undefined : [0, seed, 1.0, 50]);
    }
    this.quad(b, [r[0][0], y + sy, r[0][1], r[1][0], y + sy, r[1][1], r[2][0], y + sy, r[2][1], r[3][0], y + sy, r[3][1]], [0, 1, 0], [0, 0, sx, 0, sx, sz, 0, sz], c, seed === undefined ? undefined : [0, seed, 1.0, 50]);
  }

  /** Detailed Sơn Hà / Inox Vietnamese rooftop stainless-steel horizontal water tank on compact steel cradle */
  private tank(b: Bucket, x: number, y: number, z: number, ax: number, az: number, steel: THREE.Color): void {
    const R = 0.62, L = 1.92, n = 8;
    const bx = -az, bz = ax;
    const standH = 0.88;
    const cy = y + standH + R;
    const ribDark = steel.clone().multiplyScalar(0.84);
    for (let i = 0; i < n; i++) {
      const a0 = (i / n) * Math.PI * 2, a1 = ((i + 1) / n) * Math.PI * 2;
      const v = b.pos.length / 3;
      for (const [a, s] of [[a0, -1], [a0, 1], [a1, 1], [a1, -1]] as Pt[]) {
        const u = Math.cos(a) * R, w = Math.sin(a) * R;
        b.pos.push(x + bx * u + ax * s * L * 0.5, cy + w, z + bz * u + az * s * L * 0.5);
        b.norm.push(bx * Math.cos(a), Math.sin(a), bz * Math.cos(a));
        b.uv.push(0, 0);
        b.col.push(steel.r, steel.g, steel.b);
      }
      b.idx.push(v, v + 2, v + 1, v, v + 3, v + 2);
      for (const s of [-1, 1]) {
        const e = b.pos.length / 3;
        for (const [r, a] of [[0, 0], [R, a0], [R, a1]] as Pt[]) {
          b.pos.push(
            x + bx * Math.cos(a) * r + ax * s * (L * 0.5 + (r ? 0 : 0.22)),
            cy + Math.sin(a) * r,
            z + bz * Math.cos(a) * r + az * s * (L * 0.5 + (r ? 0 : 0.22))
          );
          b.norm.push(ax * s, 0, az * s);
          b.uv.push(0, 0);
          b.col.push(ribDark.r, ribDark.g, ribDark.b);
        }
        if (s > 0) b.idx.push(e, e + 2, e + 1);
        else b.idx.push(e, e + 1, e + 2);
      }
    }
    // Lightweight 4-legged stainless steel cradle (8-sided tank + 4 legs = ~65 tris instead of ~170!)
    const legCol = new THREE.Color(0.45, 0.46, 0.48);
    for (const sl of [-0.70, 0.70]) {
      for (const sw of [-0.40, 0.40]) {
        this.box(b, x + ax * sl + bx * sw, y, z + az * sl + bz * sw, 0.08, standH + 0.14, 0.08, ax, az, legCol);
      }
    }
  }

  private inWaterPolygon(x: number, z: number): boolean {
    for (let i = 0; i < this.waterPolys.length; i++) {
      const wp = this.waterPolys[i];
      if (x < wp.x0 || x > wp.x1 || z < wp.z0 || z > wp.z1) continue;
      if (!pointIn(x, z, wp.outer)) continue;
      let inHole = false;
      if (wp.holes) {
        for (const hl of wp.holes) {
          if (pointIn(x, z, hl)) { inHole = true; break; }
        }
      }
      if (!inHole) return true;
    }
    return false;
  }

  private isExcluded(x: number, z: number): boolean {
    for (let i = 0; i < HERO_EXCLUSIONS.length; i++) {
      const e = HERO_EXCLUSIONS[i];
      if (Math.hypot(x - e.x, z - e.z) <= e.r) return true;
    }
    for (let i = 0; i < HERO_OBBS.length; i++) {
      if (inObb(x, z, HERO_OBBS[i])) return true;
    }
    for (let i = 0; i < this.runwaySegs.length; i++) {
      const [x1, z1, x2, z2] = this.runwaySegs[i];
      if (distToSeg(x, z, x1, z1, x2, z2) < 180) return true;
    }
    return false;
  }

  private addBuilding(terrain: TerrainSystem, lot: Lot, override: THREE.Color | null, passable = false): number | null {
    let { ring } = lot;
    const { style, seed, height, name } = lot;
    let cx = 0, cz = 0, minH = Infinity;
    for (let i = 0; i < ring.length; i++) {
      const [x, z] = ring[i];
      const [nx, nz] = ring[(i + 1) % ring.length];
      cx += x / ring.length;
      cz += z / ring.length;
      const hv = terrain.getTerrainHeight(x, z);
      const hm = terrain.getTerrainHeight((x + nx) * 0.5, (z + nz) * 0.5);
      minH = Math.min(minH, hv, hm);
      // Reject if ANY corner or edge midpoint sits inside excluded airport/landmark/runway zone or water polygon
      if (this.waterPolys.length && (this.inWaterPolygon(x, z) || this.inWaterPolygon((x + nx) * 0.5, (z + nz) * 0.5))) {
        return null;
      }
      if (this.isExcluded(x, z)) return null;
    }
    if (this.isExcluded(cx, cz)) return null;
    if (this.waterPolys.length && this.inWaterPolygon(cx, cz)) return null;

    const groundC = terrain.getTerrainHeight(cx, cz);
    // Strict submerged riverfront exclusion: eliminates DHC Marina & every other half-submerged Han River building
    if (groundC < 0.25 || minH < 0.10) return null;

    const area = signedAreaXZ(ring);
    if (area > 0) ring = [...ring].reverse(); // consistent outward winding

    const chunk = this.chunkFor(cx, cz);
    const wallPal = STYLE_WALL_PALETTES[style];
    const wall = override ? override.clone() : new THREE.Color(wallPal[seed % wallPal.length]);
    // Sun-bleached paint: pull storybook pastels toward believable masonry reflectance
    const lum = wall.r * 0.3 + wall.g * 0.6 + wall.b * 0.1;
    const fade = 0.74 + ((seed >>> 9) % 100) / 420;
    wall.setRGB(
      (wall.r * 0.84 + lum * 0.16) * fade * 0.84,
      (wall.g * 0.84 + lum * 0.16) * fade * 0.84,
      (wall.b * 0.84 + lum * 0.16) * fade * 0.84
    );

    const base = Math.max(0.4, Math.min(groundC, minH + 1.2));
    const foot = Math.min(minH, groundC) - 2;
    const topY = Math.max(0.4, groundC) + height;
    const A = Math.abs(area);
    const s01 = (seed % 9973) / 9973;

    // Fit minimum-area oriented bounding rect for ALL footprints (enables hipped/gabled roofs on 4, 5, 6, 8+ vertex lots!)
    const rect = minAreaRect(ring);
    const rectFill = rect ? A / Math.max(1, 4 * rect.a * rect.b) : 0;
    const pitchChance = style === 'religious' || style === 'industrial' ? 100 : style === 'residential' ? 66 : style === 'shophouse' ? 38 : style === 'civic' ? 36 : 0;
    const pitched = !!rect && rectFill >= 0.72 && A < 520 && height < 18 && rect.b >= 1.7 && ((seed >>> 7) % 100) < pitchChance;

    const parapet = pitched ? 0 : style === 'hotel' || style === 'commercial' ? 1.35 : 0.95;
    const H = topY + parapet - base;
    const sid = STYLE_ID[style];
    const distFromCenter = Math.hypot(cx, cz);
    const inCore = distFromCenter < 1750;

    for (let i = 0; i < ring.length; i++) {
      const p = ring[i], q = ring[(i + 1) % ring.length];
      const dx = q[0] - p[0], dz = q[1] - p[1];
      const l = Math.hypot(dx, dz);
      if (l < 0.2) continue;
      const n: [number, number, number] = [-dz / l, 0, dx / l];
      const yt = topY + parapet;
      this.quad(chunk.wall, [p[0], foot, p[1], q[0], foot, q[1], q[0], yt, q[1], p[0], yt, p[1]], n, [0, foot - base, l, foot - base, l, H, 0, H], wall, [sid, s01, l, H]);
    }

    if (pitched && rect) {
      this.pitchedRoof(chunk, rect, topY, style, seed, wall, s01);
    } else {
      const roofPal = new THREE.Color().setScalar(0.9 + s01 * 0.9).multiply(new THREE.Color(1.05, 1.0, 0.94));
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
      const cop = wall.clone().multiplyScalar(0.92);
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
      this.roofProps(chunk, ring, rect, cx, cz, topY, A, height, style, seed, s01, wall);
    }

    // ---- REAL 3D ARCHITECTURAL SILHOUETTE DETAILS (balconies, awnings, blade signs, cornices, AC condensers) ----
    if (!passable) {
      this.addFacadeDetails(chunk, ring, base, topY, parapet, height, style, seed, s01, wall, inCore, name);
    }

    this.collision.add({ ring, base: -Infinity, top: topY + parapet, passable });
    this.buildingCount++;
    return topY + parapet;
  }

  /** Hipped & gabled roofs fitted via minAreaRect (handles arbitrary 4+ vertex footprints, adapted from jeantimex/tokyo) */
  private pitchedRoof(chunk: Chunk, rect: MinRect, y: number, style: BuildingStyle, seed: number, wall: THREE.Color, s01: number): void {
    const { cx, cz, ax, az, a, b: hb } = rect;
    const sx = -az, sz = ax;
    const isMetal = style === 'industrial' || (style !== 'religious' && style !== 'civic' && (seed >>> 13) % 100 < 52);
    const rise = Math.min(5.2, hb * 2 * (isMetal ? 0.16 : style === 'religious' ? 0.46 : 0.31));
    const over = 0.48; // deep tropical eaves overhang to shed monsoon rain
    const eaveY = y - (over * rise) / Math.max(0.5, hb);
    const hip = !isMetal && a - hb > 0.45 && (seed >>> 15) % 100 < 58;
    const reach = hip ? a - hb : a + over;

    const b = isMetal ? chunk.metal : chunk.tile;
    const metals = [
      [0.75, 1.55, 2.55], // classic Vietnamese zinc blue
      [2.65, 0.85, 0.65], // oxide terracotta red
      [1.85, 1.90, 1.92], // weathered silver
      [1.05, 1.80, 1.32], // sage zinc green
      [2.35, 2.25, 2.08], // cream zinc
    ];
    const mc = metals[(seed >>> 17) % metals.length];
    const col = isMetal
      ? new THREE.Color(mc[0], mc[1], mc[2])
      : new THREE.Color().setRGB(0.86 + s01 * 0.28, 0.72 + s01 * 0.24, 0.64 + s01 * 0.2);

    const C = (sa: number, sb: number): [number, number, number] => [
      cx + ax * sa * (a + over) + sx * sb * (hb + over),
      eaveY,
      cz + az * sa * (a + over) + sz * sb * (hb + over),
    ];
    const r0: [number, number, number] = [cx - ax * reach, y + rise, cz - az * reach];
    const r1: [number, number, number] = [cx + ax * reach, y + rise, cz + az * reach];
    const slopeLen = Math.hypot(hb + over, rise);
    const nPos = new THREE.Vector3(sx * rise, hb + over, sz * rise).normalize();
    const nNeg = new THREE.Vector3(-sx * rise, hb + over, -sz * rise).normalize();
    const uLen = (a + over) * 2 / 2.6;

    // Two long pitched faces
    this.quad(b, [...C(-1, 1), ...C(1, 1), ...r1, ...r0], [nPos.x, nPos.y, nPos.z], [0, 0, uLen, 0, uLen, slopeLen / 2.6, 0, slopeLen / 2.6], col);
    this.quad(b, [...C(1, -1), ...C(-1, -1), ...r0, ...r1], [nNeg.x, nNeg.y, nNeg.z], [0, 0, uLen, 0, uLen, slopeLen / 2.6, 0, slopeLen / 2.6], col);

    if (hip) {
      const nEnd1 = new THREE.Vector3(ax * rise, hb + over, az * rise).normalize();
      const nEnd0 = new THREE.Vector3(-ax * rise, hb + over, -az * rise).normalize();
      this.tri(b, C(1, 1), C(1, -1), r1, [nEnd1.x, nEnd1.y, nEnd1.z], col, [0, 0, (hb * 2) / 2.6, 0, hb / 2.6, slopeLen / 2.6]);
      this.tri(b, C(-1, -1), C(-1, 1), r0, [nEnd0.x, nEnd0.y, nEnd0.z], col, [0, 0, (hb * 2) / 2.6, 0, hb / 2.6, slopeLen / 2.6]);
    } else {
      for (const s of [-1, 1]) {
        const g = (sb: number): [number, number, number] => [cx + ax * s * a + sx * sb * hb, y, cz + az * s * a + sz * sb * hb];
        const top: [number, number, number] = [cx + ax * s * a, y + rise, cz + az * s * a];
        if (s > 0) this.tri(chunk.trim, g(1), g(-1), top, [ax, 0, az], wall);
        else this.tri(chunk.trim, g(-1), g(1), top, [-ax, 0, -az], wall);
      }
    }

    // Raised terracotta ridge cap beam running down the spine
    if (!isMetal && reach > 0.3) {
      const capCol = col.clone().multiplyScalar(0.8);
      this.box(chunk.trim, cx, y + rise - 0.04, cz, reach * 2 + 0.16, 0.22, 0.26, ax, az, capCol);
    }
  }

  /** Real 3D balconies, steel safety grilles, frosted glass rails, shopfront awnings, blade signs, cornices & wall AC units */
  private addFacadeDetails(
    chunk: Chunk,
    ring: Pt[],
    base: number,
    topY: number,
    parapet: number,
    height: number,
    style: BuildingStyle,
    seed: number,
    s01: number,
    wall: THREE.Color,
    inCore: boolean,
    name?: string
  ): void {
    // Identify primary street-facing / longest candidate edges
    interface Edge {
      p: Pt;
      q: Pt;
      len: number;
      dx: number;
      dz: number;
      nx: number;
      nz: number;
      score: number;
    }
    const edges: Edge[] = [];
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i], q = ring[(i + 1) % ring.length];
      const dx = q[0] - p[0], dz = q[1] - p[1];
      const len = Math.hypot(dx, dz);
      if (len < 2.6) continue;
      const ux = dx / len, uz = dz / len;
      const nx = -uz, nz = ux;
      // Favor long sunny / riverfront edges slightly
      edges.push({ p, q, len, dx: ux, dz: uz, nx, nz, score: len * (0.72 + 0.28 * Math.abs(nx)) });
    }
    if (!edges.length) return;
    edges.sort((a, b) => b.score - a.score);

    const gH = style === 'hotel' ? 4.8 : style === 'commercial' ? 5.2 : style === 'civic' ? 4.4 : 3.9;
    const fH = style === 'hotel' ? 3.35 : style === 'commercial' ? 3.6 : 3.4;
    const floors = Math.floor((topY - base - gH) / fH) + 1;

    const slabCol = style === 'hotel'
      ? wall.clone().lerp(new THREE.Color(0.92, 0.90, 0.85), 0.45)
      : wall.clone().lerp(new THREE.Color(0.76, 0.74, 0.70), 0.25);
    const slabDark = slabCol.clone().multiplyScalar(0.72);
    const steelCol = new THREE.Color(0.11, 0.12, 0.13);
    const alumCol = new THREE.Color(0.68, 0.70, 0.72);
    const glassCol = new THREE.Color(0.32, 0.58, 0.62);

    // 1. Projecting French-colonial heritage cornice ledges & subtle corner pilasters (civic, religious & heritage shophouses)
    const isColonial = style === 'civic' || style === 'religious' || (style === 'shophouse' && (seed % 11) === 0 && height < 18);
    if (isColonial && inCore) {
      const trimCol = new THREE.Color(0.86, 0.82, 0.72);
      const maxCorniceEdges = Math.min(edges.length, 4);
      for (let ei = 0; ei < maxCorniceEdges; ei++) {
        const e = edges[ei];
        const mx = (e.p[0] + e.q[0]) * 0.5 + e.nx * 0.18;
        const mz = (e.p[1] + e.q[1]) * 0.5 + e.nz * 0.18;
        this.box(chunk.trim, mx, topY + parapet - 0.35, mz, e.len + 0.36, 0.28, 0.36, e.dx, e.dz, trimCol);
        if (height > 6.5) {
          this.box(chunk.trim, mx, base + gH - 0.25, mz, e.len + 0.24, 0.22, 0.26, e.dx, e.dz, trimCol);
        }
      }
    }

    // 2. Real 3D projecting balconies (floors 2+) on primary street-facing faces
    const wantBalcony =
      (style === 'hotel' && floors >= 2 && (seed % 3 !== 1 || height < 24)) ||
      (style === 'residential' && inCore && floors >= 2 && (seed % 10) < 7) ||
      (style === 'shophouse' && inCore && floors >= 2 && (seed % 10) < 6);

    if (wantBalcony) {
      const maxEdges = style === 'hotel' ? Math.min(2, edges.length) : 1;
      const depth = style === 'hotel' ? 1.08 : style === 'residential' ? 0.90 : 0.78;
      const useGlass = style === 'hotel' || (style === 'residential' && (seed % 5) === 0);
      const maxFl = style === 'hotel' ? Math.min(floors, 18) : Math.min(floors, 7);
      const flStep = floors > 18 ? 2 : 1; // keep ultra-tall towers breezy & readable

      for (let ei = 0; ei < maxEdges; ei++) {
        const e = edges[ei];
        const inset = style === 'hotel' ? 1.2 : 0.32;
        if (e.len < inset * 2 + 2.2) continue;
        const ax = e.p[0] + e.dx * inset, az = e.p[1] + e.dz * inset;
        const bx = e.q[0] - e.dx * inset, bz = e.q[1] - e.dz * inset;
        const span = e.len - inset * 2;
        const ox = e.nx * depth, oz = e.nz * depth;

        for (let fl = 1; fl < maxFl; fl += flStep) {
          const y0 = base + gH + (fl - 1) * fH - 0.14;
          if (y0 + 1.25 > topY - 0.35) break;
          const y1 = y0 + 0.15; // concrete slab top
          const yR = y1 + (useGlass ? 0.96 : 0.92); // rail height

          // Concrete projecting slab (top, underside, front fascia, sides)
          this.quad(chunk.trim, [ax, y0, az, bx, y0, bz, bx + ox, y0, bz + oz, ax + ox, y0, az + oz], [0, -1, 0], [0, 0, 1, 0, 1, 1, 0, 1], slabDark);
          this.quad(chunk.trim, [ax, y1, az, ax + ox, y1, az + oz, bx + ox, y1, bz + oz, bx, y1, bz], [0, 1, 0], [0, 0, 1, 0, 1, 1, 0, 1], slabCol);
          this.quad(chunk.trim, [ax + ox, y0, az + oz, bx + ox, y0, bz + oz, bx + ox, y1, bz + oz, ax + ox, y1, az + oz], [e.nx, 0, e.nz], [0, 0, span, 0, span, 0.15, 0, 0.15], slabCol);
          this.quad(chunk.trim, [ax, y0, az, ax + ox, y0, az + oz, ax + ox, y1, az + oz, ax, y1, az], [-e.dx, 0, -e.dz], [0, 0, 1, 0, 1, 1, 0, 1], slabDark);
          this.quad(chunk.trim, [bx + ox, y0, bz + oz, bx, y0, bz, bx, y1, bz, bx + ox, y1, bz + oz], [e.dx, 0, e.dz], [0, 0, 1, 0, 1, 1, 0, 1], slabDark);

          // Railing parapet: frosted aqua glass for coastal hotels vs crisp alpha-cutout steel grille for nhà ống (6 tris vs 100!)
          const fcx = (ax + bx) * 0.5 + ox, fcz = (az + bz) * 0.5 + oz;
          if (useGlass) {
            this.quad(
              chunk.glass,
              [ax + ox, y1, az + oz, bx + ox, y1, bz + oz, bx + ox, yR, bz + oz, ax + ox, yR, az + oz],
              [e.nx, 0, e.nz],
              [0, 0, 1, 0, 1, 1, 0, 1],
              glassCol
            );
            this.quad(
              chunk.glass,
              [ax, y1, az, ax + ox, y1, az + oz, ax + ox, yR, az + oz, ax, yR, az],
              [-e.dx, 0, -e.dz],
              [0, 0, 1, 0, 1, 1, 0, 1],
              glassCol
            );
            this.quad(
              chunk.glass,
              [bx + ox, y1, bz + oz, bx, y1, bz, bx, yR, bz, bx + ox, yR, bz + oz],
              [e.dx, 0, e.dz],
              [0, 0, 1, 0, 1, 1, 0, 1],
              glassCol
            );
            // Slim brushed aluminum handrail cap
            this.quad(
              chunk.prop,
              [ax + ox, yR, az + oz, bx + ox, yR, bz + oz, bx + ox - e.nx * 0.08, yR, bz + oz - e.nz * 0.08, ax + ox - e.nx * 0.08, yR, az + oz - e.nz * 0.08],
              [0, 1, 0],
              [0, 0, 1, 0, 1, 1, 0, 1],
              alumCol
            );
            void fcx; void fcz;
          } else {
            const repF = Math.max(1, span / 1.15);
            const repS = Math.max(0.5, depth / 1.15);
            this.quad(
              chunk.rail,
              [ax + ox, y1, az + oz, bx + ox, y1, bz + oz, bx + ox, yR, bz + oz, ax + ox, yR, az + oz],
              [e.nx, 0, e.nz],
              [0, 0, repF, 0, repF, 1, 0, 1],
              steelCol
            );
            this.quad(
              chunk.rail,
              [ax, y1, az, ax + ox, y1, az + oz, ax + ox, yR, az + oz, ax, yR, az],
              [-e.dx, 0, -e.dz],
              [0, 0, repS, 0, repS, 1, 0, 1],
              steelCol
            );
            this.quad(
              chunk.rail,
              [bx + ox, y1, bz + oz, bx, y1, bz, bx, yR, bz, bx + ox, yR, bz + oz],
              [e.dx, 0, e.dz],
              [0, 0, repS, 0, repS, 1, 0, 1],
              steelCol
            );
          }
          this.balconyCount++;
        }
      }
    }

    // 3. Real 3D sloped corrugated ground-floor shopfront awnings (over downtown shophouses & ground-floor shops)
    if (inCore && (style === 'shophouse' || (style === 'commercial' && height < 28) || (style === 'hotel' && (seed % 3) === 0))) {
      const e = edges[0];
      if (e.len >= 3.2 && ((seed >>> 4) % 100) < (style === 'shophouse' ? 76 : 48)) {
        const inset = 0.25;
        const w = Math.min(e.len - inset * 2, style === 'shophouse' ? 10 : 7.5);
        const startT = (e.len - w) * 0.5;
        const ax = e.p[0] + e.dx * startT, az = e.p[1] + e.dz * startT;
        const bx = ax + e.dx * w, bz = az + e.dz * w;
        const proj = 1.45 + (s01 * 0.55);
        const yWall = base + (style === 'shophouse' ? 3.05 : 3.55);
        const yTip = yWall - proj * 0.28;
        const ox = e.nx * proj, oz = e.nz * proj;
        const [ar, ag, ab] = AWNING_PALETTE[(seed >>> 11) % AWNING_PALETTE.length];
        const awnCol = new THREE.Color(ar * 1.9, ag * 1.9, ab * 1.9);
        const nrm = new THREE.Vector3(e.nx * 0.28, 1, e.nz * 0.28).normalize();
        const sl = Math.hypot(proj, yWall - yTip);

        this.quad(
          chunk.metal,
          [ax, yWall, az, bx, yWall, bz, bx + ox, yTip, bz + oz, ax + ox, yTip, az + oz],
          [nrm.x, nrm.y, nrm.z],
          [0, 0, w / 2.2, 0, w / 2.2, sl / 2.2, 0, sl / 2.2],
          awnCol
        );
        // Front valance flap
        this.quad(
          chunk.metal,
          [ax + ox, yTip - 0.22, az + oz, bx + ox, yTip - 0.22, bz + oz, bx + ox, yTip, bz + oz, ax + ox, yTip, az + oz],
          [e.nx, 0, e.nz],
          [0, 0, w / 2.2, 0, w / 2.2, 0.1, 0, 0.1],
          awnCol.clone().multiplyScalar(0.85)
        );
        // Two thin steel bracket struts anchoring awning edges
        for (const [px, pz] of [[ax, az], [bx, bz]]) {
          this.box(chunk.prop, px + ox * 0.45, yTip + 0.02, pz + oz * 0.45, 0.05, 0.05, proj * 0.9, e.nx, e.nz, steelCol);
        }
        this.awningCount++;
      }
    }

    // 4. Projecting glowing vertical Vietnamese blade signs (signature Da Nang streetscape day & night!)
    const wantsBlade = inCore && (style === 'shophouse' || style === 'hotel' || style === 'commercial') && height >= 6.8;
    if (wantsBlade && ((seed >>> 6) % 100) < (style === 'shophouse' ? 42 : 55)) {
      const e = edges[0];
      if (e.len >= 3.4) {
        const atEnd = (seed & 1) === 0;
        const along = atEnd ? 0.65 : e.len - 0.65;
        const sx0 = e.p[0] + e.dx * along;
        const sz0 = e.p[1] + e.dz * along;
        const bw = style === 'hotel' ? 1.05 : 0.72;
        const bh = style === 'hotel' ? Math.min(4.6, Math.max(2.6, height * 0.22)) : 2.35 + ((seed >>> 14) % 10) * 0.09;
        const yBot = base + (style === 'hotel' ? Math.min(height - bh - 1.5, 5.2 + (seed % 4) * 1.4) : 3.7 + (height > 10.5 ? ((seed >>> 3) % 3) * 1.0 : 0));
        if (yBot + bh < topY) {
          const gap = 0.24;
          const p0x = sx0 + e.nx * gap, p0z = sz0 + e.nz * gap;
          const p1x = sx0 + e.nx * (gap + bw), p1z = sz0 + e.nz * (gap + bw);
          const tile = (seed >>> 5) % (BLADE_COLS * BLADE_ROWS);
          const colIdx = tile % BLADE_COLS;
          const rowIdx = Math.floor(tile / BLADE_COLS);
          const u0 = (colIdx + 0.015) / BLADE_COLS;
          const u1 = (colIdx + 0.985) / BLADE_COLS;
          const v1 = 1 - (rowIdx + 0.008) / BLADE_ROWS;
          const v0 = 1 - (rowIdx + 0.992) / BLADE_ROWS;
          const white = new THREE.Color(1, 1, 1);

          // Double-sided blade face (exact CCW + left-to-right reading orientation from both street directions)
          this.quad(chunk.blade, [p1x, yBot, p1z, p0x, yBot, p0z, p0x, yBot + bh, p0z, p1x, yBot + bh, p1z], [e.dx, 0, e.dz], [u0, v0, u1, v0, u1, v1, u0, v1], white);
          this.quad(chunk.blade, [p0x, yBot, p0z, p1x, yBot, p1z, p1x, yBot + bh, p1z, p0x, yBot + bh, p0z], [-e.dx, 0, -e.dz], [u0, v0, u1, v0, u1, v1, u0, v1], white);
          // Wall mounting brackets
          this.box(chunk.prop, sx0 + e.nx * (gap * 0.5), yBot + 0.35, sz0 + e.nz * (gap * 0.5), gap + 0.06, 0.06, 0.06, e.nx, e.nz, steelCol);
          this.box(chunk.prop, sx0 + e.nx * (gap * 0.5), yBot + bh - 0.35, sz0 + e.nz * (gap * 0.5), gap + 0.06, 0.06, 0.06, e.nx, e.nz, steelCol);
          this.bladeCount++;
        }
      }
    }

    // 5. Real OSM named building fascia signboards (using dynamic canvas atlas)
    if (name && inCore) {
      const slot = this.namedAtlas.index.get(name.trim().replace(/\s+/g, ' '));
      if (slot !== undefined) {
        const e = edges[0];
        if (e.len >= 4.0) {
          const sw = Math.min(e.len * 0.72, 6.2);
          const sh = sw * 0.23;
          const mx = (e.p[0] + e.q[0]) * 0.5 + e.nx * 0.16;
          const mz = (e.p[1] + e.q[1]) * 0.5 + e.nz * 0.16;
          const y0 = base + Math.min(topY - base - sh - 0.5, style === 'hotel' && height > 14 ? topY - base - sh - 1.2 : gH - 0.95);
          const ci = slot % this.namedAtlas.cols;
          const ri = Math.floor(slot / this.namedAtlas.cols);
          const u0 = (ci + 0.008) / this.namedAtlas.cols;
          const u1 = (ci + 0.992) / this.namedAtlas.cols;
          const v1 = 1 - (ri + 0.03) / this.namedAtlas.rows;
          const v0 = 1 - (ri + 0.97) / this.namedAtlas.rows;
          const ax = mx - e.dx * sw * 0.5, az = mz - e.dz * sw * 0.5;
          const bx = mx + e.dx * sw * 0.5, bz = mz + e.dz * sw * 0.5;
          this.quad(
            this.namedBucket,
            [ax, y0, az, bx, y0, bz, bx, y0 + sh, bz, ax, y0 + sh, az],
            [e.nx, 0, e.nz],
            [u0, v0, u1, v0, u1, v1, u0, v1],
            new THREE.Color(1, 1, 1)
          );
        }
      }
    }

    // 6. Instanced wall-mounted AC condenser units beside upper-floor windows (1 city-wide draw call!)
    if (this.acMatrices.length < this.maxAcUnits && Math.hypot(edges[0].p[0], edges[0].p[1]) < 1550 && (style === 'shophouse' || style === 'residential') && floors >= 2) {
      const e = edges[0];
      if (e.len >= 3.2 && ((seed >>> 2) % 100) < 62) {
        const count = Math.min(2, floors - 1, this.maxAcUnits - this.acMatrices.length);
        for (let i = 0; i < count; i++) {
          const fl = 1 + i + ((seed >>> (i + 3)) % Math.max(1, floors - 1 - i));
          const uy = base + gH + (fl - 1) * fH + 1.05;
          if (uy > topY - 1.2) continue;
          const t = 0.16 + ((seed + i * 37) % 100) / 145;
          this.tmpObj.position.set(e.p[0] + e.dx * e.len * t, uy, e.p[1] + e.dz * e.len * t);
          this.tmpObj.rotation.set(0, Math.atan2(-e.nz, e.nx), 0);
          this.tmpObj.scale.setScalar(0.95 + ((seed + i * 11) % 20) * 0.01);
          this.tmpObj.updateMatrix();
          this.acMatrices.push(this.tmpObj.matrix.clone());
        }
      }
    }
  }

  /** Upgraded rooftops: Sơn Hà water tanks, multi-unit AC condenser banks, stair penthouses & coastal hotel sky-bar crowns */
  private roofProps(
    chunk: Chunk,
    ring: Pt[],
    rect: MinRect | null,
    cx: number,
    cz: number,
    y: number,
    area: number,
    height: number,
    style: BuildingStyle,
    seed: number,
    s01: number,
    wall: THREE.Color
  ): void {
    const l0 = Math.hypot(ring[1][0] - ring[0][0], ring[1][1] - ring[0][1]) || 1;
    const ax = rect ? rect.ax : (ring[1][0] - ring[0][0]) / l0;
    const az = rect ? rect.az : (ring[1][1] - ring[0][1]) / l0;
    const bx = -az, bz = ax;
    const R = Math.sqrt(area);
    const at = (u: number, v: number): Pt => [cx + ax * u * R + bx * v * R, cz + az * u * R + bz * v * R];
    const rnd = (k: number) => ((((seed >>> (k % 17)) ^ (seed * (k + 3))) >>> 0) % 1000) / 1000;
    const steel = new THREE.Color(0.72, 0.74, 0.76);
    const acCol = new THREE.Color(0.54, 0.56, 0.57);
    const darkFan = new THREE.Color(0.14, 0.15, 0.16);
    const inside = ([x, z]: Pt) => pointIn(x, z, ring);

    if (style === 'hotel' || style === 'commercial') {
      if (area > 85) {
        const hh = height > 28 ? 4.4 : 3.0;
        const cw = Math.min(R * 0.46, rect ? rect.a * 1.25 : R * 0.46);
        const cd = Math.min(R * 0.34, rect ? rect.b * 1.15 : R * 0.34);
        const crownWall = wall.clone().multiplyScalar(0.84);
        this.box(chunk.wall, cx, y, cz, cw, hh, cd, ax, az, crownWall, s01);
        // Overhanging flat sun-brow slab lip
        this.box(chunk.trim, cx, y + hh, cz, cw + 0.9, 0.28, cd + 0.9, ax, az, crownWall.clone().multiplyScalar(1.08));

        // Coastal hotel & high-rise architectural crown pergola + subtle warm/cyan night LED crown band!
        if (height >= 24) {
          const [lr, lg, lb] = CROWN_LED_COLORS[(seed >>> 10) % CROWN_LED_COLORS.length];
          const ledCol = new THREE.Color(lr, lg, lb);
          // Second stepped penthouse tier
          this.box(chunk.wall, cx + ax * R * 0.05, y + hh + 0.28, cz + az * R * 0.05, cw * 0.52, 2.5, cd * 0.58, ax, az, wall.clone().multiplyScalar(0.74), s01);
          // Rooftop architectural pergola fins spanning crown deck
          if (style === 'hotel' && (seed % 2) === 0 && rect) {
            const pLen = Math.min(rect.a * 1.5, cw + 4.0);
            const pWid = Math.min(rect.b * 1.4, cd + 3.2);
            this.box(chunk.trim, cx, y + 3.2, cz - bz * pWid * 0.44, pLen, 0.34, 0.34, ax, az, wall.clone().multiplyScalar(1.05));
            this.box(chunk.trim, cx, y + 3.2, cz + bz * pWid * 0.44, pLen, 0.34, 0.34, ax, az, wall.clone().multiplyScalar(1.05));
            for (let fi = -2; fi <= 2; fi++) {
              const ox = ax * (fi / 4) * pLen;
              const oz = az * (fi / 4) * pLen;
              this.box(chunk.trim, cx + ox, y + 3.2, cz + oz, 0.28, 0.32, pWid, ax, az, wall.clone().multiplyScalar(1.0));
            }
          }
          // Glowing crown accent strip wrapping upper parapet
          this.box(this.crownLedBucket, cx, y + hh - 0.12, cz, cw + 0.96, 0.24, cd + 0.96, ax, az, ledCol);
        }
      }
      // Multi-unit rooftop AC condenser chiller banks (concrete plinth + fan caps)
      const banks = Math.min(6, Math.max(1, Math.floor(area / 95)));
      for (let i = 0; i < banks; i++) {
        const p = at((rnd(i) - 0.5) * 0.72, i % 2 ? 0.29 : -0.29);
        if (!inside(p)) continue;
        this.box(chunk.prop, p[0], y, p[1], 2.2, 0.22, 1.35, ax, az, new THREE.Color(0.35, 0.35, 0.34));
        this.box(chunk.prop, p[0], y + 0.22, p[1], 1.85, 1.25, 1.1, ax, az, acCol);
        this.box(chunk.prop, p[0], y + 1.47, p[1], 1.35, 0.08, 0.85, ax, az, darkFan);
      }
      return;
    }

    // Stair/elevator penthouse with overhanging sun-brow lip
    if (area > 26 && rnd(1) < 0.72) {
      const p = at(0.0, rnd(2) < 0.5 ? 0.28 : -0.28);
      if (inside(p)) {
        const pw = Math.min(3.2, R * 0.42), pd = Math.min(3.6, R * 0.40);
        this.box(chunk.wall, p[0], y, p[1], pw, 2.55, pd, ax, az, wall, s01);
        this.box(chunk.trim, p[0], y + 2.55, p[1], pw + 0.45, 0.2, pd + 0.45, ax, az, wall.clone().multiplyScalar(0.88));
      }
    }
    // Signature stainless-steel Sơn Hà rooftop water tank on 4-leg stand
    if (rnd(3) < 0.75) {
      const p = at((rnd(4) - 0.5) * 0.2, (rnd(5) - 0.5) * 0.34);
      if (inside(p)) this.tank(chunk.prop, p[0], y, p[1], ax, az, steel);
    }
    // Twin small rooftop AC condenser units
    if (rnd(6) < 0.55) {
      const p = at(0.14, (rnd(7) - 0.5) * 0.56);
      if (inside(p)) {
        this.box(chunk.prop, p[0], y, p[1], 0.9, 0.65, 0.38, ax, az, acCol);
        this.box(chunk.prop, p[0] + ax * 1.05, y, p[1] + az * 1.05, 0.9, 0.65, 0.38, ax, az, acCol);
      }
    }
  }

  private toGeo(b: Bucket): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(b.norm, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(b.col, 3));
    if (b.b.length) g.setAttribute('aB', new THREE.Float32BufferAttribute(b.b, 4));
    g.setIndex(b.idx);
    g.computeBoundingSphere();
    return g;
  }

  private flush(): void {
    const S = Assets.surfaces;
    const surf = (name: 'concrete' | 'rooftile' | 'corrugated', o: THREE.MeshStandardMaterialParameters) =>
      new THREE.MeshStandardMaterial({ map: S[name].diff, normalMap: S[name].nor, roughnessMap: S[name].arm, vertexColors: true, ...o });

    const bladeAtlas = buildBladeSignAtlas();
    this.bladeMat = new THREE.MeshStandardMaterial({
      map: bladeAtlas.map,
      emissiveMap: bladeAtlas.emissiveMap,
      emissive: new THREE.Color(1, 1, 1),
      emissiveIntensity: 0.08,
      roughness: 0.42,
      metalness: 0.08,
    });

    this.crownLedMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      emissive: new THREE.Color(1, 1, 1),
      emissiveIntensity: 0.0,
      roughness: 0.25,
      metalness: 0.2,
    });
    this.crownLedMat.onBeforeCompile = (sh) => {
      sh.uniforms.uNight = facadeUniforms.uNight;
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uNight;')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * uNight * 1.45;');
    };

    const mats: Record<LayerName, THREE.MeshStandardMaterial> = {
      wall: createFacadeMaterial(),
      flat: surf('concrete', { roughness: 1.4, color: new THREE.Color(1.6, 1.6, 1.6) }),
      tile: surf('rooftile', { roughness: 1 }),
      metal: surf('corrugated', { roughness: 1.05, metalness: 0.28, side: THREE.DoubleSide }),
      prop: new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.72, roughness: 0.34 }),
      trim: new THREE.MeshStandardMaterial({ map: S.plaster.diff, vertexColors: true, roughness: 0.84, metalness: 0.02 }),
      glass: new THREE.MeshStandardMaterial({ vertexColors: true, transparent: true, opacity: 0.56, roughness: 0.08, metalness: 0.22, side: THREE.DoubleSide, depthWrite: false }),
      rail: new THREE.MeshStandardMaterial({ map: buildBalconyGrilleTexture(), alphaTest: 0.45, roughness: 0.42, metalness: 0.55, side: THREE.DoubleSide }),
      blade: this.bladeMat,
    };
    this.materials.push(...Object.values(mats), this.crownLedMat);

    for (const c of this.chunks.values()) {
      for (const k of Object.keys(c) as LayerName[]) {
        const b = c[k];
        if (!b.idx.length) continue;
        const m = new THREE.Mesh(this.toGeo(b), mats[k]);
        // Thin decorative layers (prop, rail, glass, blade) skip 3-cascade shadow maps to stay silky fast!
        m.castShadow = k === 'wall' || k === 'tile' || k === 'metal' || k === 'trim';
        m.receiveShadow = k !== 'blade';
        m.matrixAutoUpdate = false;
        m.name = `Buildings_${k}`;
        this.group.add(m);
      }
    }
    this.chunks.clear();

    // Single city-wide mesh for real OSM building name signboards (1 draw call)
    if (this.namedBucket.idx.length) {
      this.namedMat = new THREE.MeshStandardMaterial({
        map: this.namedAtlas.tex,
        emissiveMap: this.namedAtlas.tex,
        emissive: new THREE.Color(1, 1, 1),
        emissiveIntensity: 0.08,
        roughness: 0.42,
        metalness: 0.05,
        polygonOffset: true,
        polygonOffsetFactor: -1,
      });
      this.materials.push(this.namedMat);
      const nm = new THREE.Mesh(this.toGeo(this.namedBucket), this.namedMat);
      nm.name = 'Buildings_namedSigns';
      nm.matrixAutoUpdate = false;
      this.group.add(nm);
    }

    // Single city-wide mesh for coastal hotel skyline LED crown bands (1 draw call)
    if (this.crownLedBucket.idx.length) {
      const lm = new THREE.Mesh(this.toGeo(this.crownLedBucket), this.crownLedMat);
      lm.name = 'Buildings_crownLed';
      lm.matrixAutoUpdate = false;
      this.group.add(lm);
    }

    // Single city-wide InstancedMesh for wall-mounted outdoor AC condenser units (1 draw call!)
    if (this.acMatrices.length) {
      const acMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.48, metalness: 0.35 });
      this.materials.push(acMat);
      const acInst = new THREE.InstancedMesh(buildAcUnitGeometry(), acMat, this.acMatrices.length);
      for (let i = 0; i < this.acMatrices.length; i++) {
        acInst.setMatrixAt(i, this.acMatrices[i]);
      }
      acInst.instanceMatrix.needsUpdate = true;
      acInst.computeBoundingSphere();
      acInst.castShadow = false;
      acInst.receiveShadow = true;
      acInst.name = 'Buildings_acUnits';
      this.group.add(acInst);
    }
  }

  /** Roof elevation at a point, or -Infinity in the open. Used to keep the camera out of walls. */
  getRoofHeight(x: number, z: number): number {
    return this.collision.roofAt(x, z);
  }

  update(nightFactor: number): void {
    facadeUniforms.uNight.value = nightFactor;
    this.beaconMat.opacity = nightFactor;
    const signGlow = 0.08 + nightFactor * 1.45;
    if (this.bladeMat) this.bladeMat.emissiveIntensity = signGlow;
    if (this.namedMat) this.namedMat.emissiveIntensity = signGlow * 0.9;
  }

  getStats(): { buildings: number; infill: number; balconies: number; awnings: number; bladeSigns: number; acUnits: number } {
    return {
      buildings: this.buildingCount - this.infillCount,
      infill: this.infillCount,
      balconies: this.balconyCount,
      awnings: this.awningCount,
      bladeSigns: this.bladeCount,
      acUnits: this.acMatrices.length,
    };
  }

  dispose(): void {
    this.group.traverse((o) => {
      if (o instanceof THREE.Mesh || o instanceof THREE.Points) o.geometry.dispose();
    });
    this.materials.forEach((m) => m.dispose());
    this.beaconMat.dispose();
    this.namedAtlas.tex.dispose();
  }
}

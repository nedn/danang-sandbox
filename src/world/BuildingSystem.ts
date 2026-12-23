import { APT, aptToWorld } from './airportSite';
import * as THREE from 'three';
import type { BuildingsData, BuildingStyle, LanduseData, RoadsData, WaterData } from '../core/types';
import { LANDMARKS, HERO_DECKS, latLonToWorld } from '../core/geo';
import { Assets } from '../render/Assets';
import { quality } from '../render/quality';
import { createFacadeMaterial, facadeUniforms } from './facadeMaterial';
import { buildNamedSignAtlas } from './signAtlas';
import { FLOOR_H, GROUND_H, PARAPET, TubeHouses, hash, houseTop, wallColor, type RoofKind } from './tubeHouses';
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
const [APT_CX, APT_CZ] = aptToWorld(-25, 340);
const [LL_NOM_X, LL_NOM_Z] = latLonToWorld(16.0631, 108.2305);
const HERO_OBBS: ObbExclusion[] = [
  // Real T1/T2 footprints + aprons + forecourt roads (handcrafted in AirportTerminal.ts)
  { cx: APT_CX, cz: APT_CZ, hx: 155, hz: 385, ax: Math.cos(APT.yaw), az: -Math.sin(APT.yaw) },
  // Western airfield apron & taxiway clear box
  { cx: -3010, cz: 1800, hx: 690, hz: 2100, ax: 1, az: 0 },
  // Love Lock Bridge pier + Carp-Dragon pedestal + east riverbank plaza (keeps dry-land hotels east of promenade intact)
  { cx: LL_NOM_X - 66, cz: LL_NOM_Z - 18, hx: 52, hz: 68, ax: 1, az: 0 },
];

const STYLE_WALL_PALETTES: Partial<Record<BuildingStyle, string[]>> = {
  industrial: ['#c6cdd2', '#aeb8bf', '#d2d4d2', '#9fb0ba', '#8fb0c8'],
  civic: ['#f6dc9c', '#f0d08a', '#f5ead0', '#f7efdc'], // French-colonial ochre and cream
  religious: ['#f5e8cf', '#e8c08a', '#f2dcb8', '#f0c878'],
};
const TOWER_WALLS = ['#fbfaf6', '#f8f6ef', '#f4efe2', '#ffffff', '#efe4cf', '#ecd8b4', '#e3e8ea', '#f3ead8', '#d9dcdc', '#e6cfae'];
const TOWER_ACCENTS = ['#5b4636', '#2d5573', '#8d98a0', '#c79a5b', '#b3906c', '#7e9196', '#6f7f8a'];

/** Shows after dark: Da Nang outlines its riverfront and beach towers in coloured LEDs */
const LED_COLORS: [number, number, number][] = [
  [1.0, 0.72, 0.30], [0.95, 0.90, 0.78], [0.20, 0.66, 1.0], [1.0, 0.20, 0.12], [0.80, 0.22, 0.95], [0.20, 0.95, 0.55],
];

/** Facade archetypes: ids are the style codes of facadeMaterial.ts */
const GLASS = 20, BALCONY = 21, FINS = 22, PUNCHED = 23, LOGGIA = 24, GABLE = 25, PODIUM = 26, PLAIN = 15;
const TOWER_FLOOR = 3.4, LOBBY_H = 5;

interface TowerLook {
  arch: number;
  wall?: string;
  /** Corner radius in metres */
  round?: number;
  height?: number;
  led?: number;
  crown?: number;
}
/** Well-known towers get their real massing and cladding instead of a random draw */
const KNOWN: [RegExp, TowerLook][] = [
  [/^novotel$/i, { arch: LOGGIA, wall: '#e9e7e1', height: 146, led: 3, crown: 1 }],
  [/azura/i, { arch: BALCONY, wall: '#ffffff', round: 4, led: 2 }],
  [/la carte/i, { arch: BALCONY, wall: '#ffffff', crown: 2, led: 1 }],
  [/soleil/i, { arch: GLASS, wall: '#dfe8ee', round: 6, led: 2 }],
  [/nobu/i, { arch: GLASS, wall: '#cfd8dc', round: 7, led: 0 }],
  [/mường thanh/i, { arch: PUNCHED, wall: '#f2e3c3', led: 0 }],
  [/vinpearl/i, { arch: PUNCHED, wall: '#ead9bd', crown: 3, led: 0 }],
  [/four points/i, { arch: BALCONY, wall: '#fbfaf6', crown: 2, led: 2 }],
  [/hilton/i, { arch: FINS, wall: '#f4f2ec', led: 1 }],
  [/courtyard/i, { arch: FINS, wall: '#f7f4ec', crown: 3, led: 2 }],
  [/vietinbank|shb/i, { arch: GLASS, wall: '#9fb3c0', crown: 1, led: 2 }],
  [/times square|futa/i, { arch: BALCONY, wall: '#f7f3ea', led: 1 }],
  [/crowne|zen diamond/i, { arch: GLASS, wall: '#e9ecec', crown: 3, led: 4 }],
  [/hoàng anh/i, { arch: LOGGIA, wall: '#efd9a8' }],
];
/** Fillers for hotels OSM knows only as outlines */
const HOTEL_NAMES = ['OCEAN HOTEL', 'BIỂN XANH HOTEL', 'SAO BIỂN HOTEL', 'HẢI ÂU HOTEL', 'SUNNY SEA', 'MÂY BIỂN HOTEL', 'BLUE WAVE', 'CÁT VÀNG HOTEL', 'SÓNG BIỂN', 'PEARL SEA HOTEL', 'BÌNH MINH HOTEL', 'GOLDEN SAND'];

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

type LayerName = 'wall' | 'flat' | 'tile' | 'metal' | 'trim' | 'glass';
type Chunk = Record<LayerName, Bucket>;

/** Raster of taken ground (1 built or reserved, 2 street) used to place infill houses and find street fronts */
class Occupancy {
  readonly cell = 2;
  readonly w: number;
  readonly h: number;
  readonly data: Uint8Array;
  constructor(readonly x0: number, readonly z0: number, x1: number, z1: number) {
    this.w = Math.ceil((x1 - x0) / this.cell);
    this.h = Math.ceil((z1 - z0) / this.cell);
    this.data = new Uint8Array(this.w * this.h);
  }
  get(x: number, z: number): number {
    const c = Math.floor((x - this.x0) / this.cell), r = Math.floor((z - this.z0) / this.cell);
    return c < 0 || r < 0 || c >= this.w || r >= this.h ? 1 : this.data[r * this.w + c];
  }
  /** Marks every cell whose centre is inside the ring; `grow` widens the spans by that many metres */
  fill(ring: Pt[], value = 1, grow = 0): void {
    let lo = Infinity, hi = -Infinity;
    for (const [, z] of ring) {
      lo = Math.min(lo, z);
      hi = Math.max(hi, z);
    }
    const r0 = Math.max(0, Math.floor((lo - this.z0) / this.cell)), r1 = Math.min(this.h - 1, Math.floor((hi - this.z0) / this.cell));
    if (r1 < r0) return;
    // Each edge only visits the rows it spans: coastline rings have thousands of edges and rows
    const rows: number[][] = Array.from({ length: r1 - r0 + 1 }, () => []);
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xa, za] = ring[i], [xb, zb] = ring[j];
      const e0 = Math.max(r0, Math.floor((Math.min(za, zb) - this.z0) / this.cell) - 1), e1 = Math.min(r1, Math.floor((Math.max(za, zb) - this.z0) / this.cell) + 1);
      for (let r = e0; r <= e1; r++) {
        const z = this.z0 + (r + 0.5) * this.cell;
        if (za > z !== zb > z) rows[r - r0].push(xa + ((xb - xa) * (z - za)) / (zb - za));
      }
    }
    for (let r = r0; r <= r1; r++) {
      const xs = rows[r - r0];
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const c0 = Math.max(0, Math.ceil((xs[k] - grow - this.x0) / this.cell - 0.5)), c1 = Math.min(this.w - 1, Math.floor((xs[k + 1] + grow - this.x0) / this.cell - 0.5));
        if (c1 >= c0) this.data.fill(value, r * this.w + c0, r * this.w + c1 + 1);
      }
    }
  }
  disc(x: number, z: number, r: number): void {
    this.fill(Array.from({ length: 14 }, (_, i): Pt => [x + Math.cos((i / 14) * 6.283) * r, z + Math.sin((i / 14) * 6.283) * r]));
  }
  line(a: Pt, b: Pt, half: number, value: number): void {
    const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1;
    const nx = (-dz / l) * half, nz = (dx / l) * half, ex = (dx / l) * half * 0.5, ez = (dz / l) * half * 0.5;
    this.fill([[a[0] - ex + nx, a[1] - ez + nz], [b[0] + ex + nx, b[1] + ez + nz], [b[0] + ex - nx, b[1] + ez - nz], [a[0] - ex - nx, a[1] - ez - nz]], value);
  }
  /** Distance to the first street cell from a point in a direction, or Infinity */
  street(x: number, z: number, dx: number, dz: number, reach = 26): number {
    for (let t = 1.5; t <= reach; t += 1.5) if (this.get(x + dx * t, z + dz * t) === 2) return t;
    return Infinity;
  }
}

interface IndexedWaterPoly {
  outer: Pt[];
  holes?: Pt[][];
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

/** Moves every wall inward by t metres (outward if negative), mitring the corners. Rings wind so that (-dz, dx) points out. */
function inset(ring: Pt[], t: number): Pt[] {
  return ring.map((p, i) => {
    const a = ring[(i + ring.length - 1) % ring.length], b = ring[(i + 1) % ring.length];
    const l1 = Math.hypot(p[0] - a[0], p[1] - a[1]) || 1, l2 = Math.hypot(b[0] - p[0], b[1] - p[1]) || 1;
    const n1x = -(p[1] - a[1]) / l1, n1z = (p[0] - a[0]) / l1, n2x = -(b[1] - p[1]) / l2, n2z = (b[0] - p[0]) / l2;
    const k = t / Math.max(0.35, 1 + n1x * n2x + n1z * n2z);
    return [p[0] - (n1x + n2x) * k, p[1] - (n1z + n2z) * k];
  });
}

/** Insets only when the result is still a sane, similarly wound polygon */
function safeInset(ring: Pt[], t: number): Pt[] | null {
  const r = inset(ring, t), a0 = signedAreaXZ(ring), a1 = signedAreaXZ(r);
  if (a0 * a1 <= 0 || Math.abs(a1) < Math.abs(a0) * 0.4) return null;
  for (let i = 0; i < r.length; i++) {
    const j = (i + 1) % r.length;
    if ((r[j][0] - r[i][0]) * (ring[j][0] - ring[i][0]) + (r[j][1] - r[i][1]) * (ring[j][1] - ring[i][1]) <= 0) return null;
  }
  return r;
}

/** Rounds convex right-angle-ish corners into short arcs */
function roundCorners(ring: Pt[], radius: number): Pt[] {
  const out: Pt[] = [];
  ring.forEach((p, i) => {
    const a = ring[(i + ring.length - 1) % ring.length], b = ring[(i + 1) % ring.length];
    const l1 = Math.hypot(a[0] - p[0], a[1] - p[1]), l2 = Math.hypot(b[0] - p[0], b[1] - p[1]);
    const u: Pt = [(a[0] - p[0]) / l1, (a[1] - p[1]) / l1], v: Pt = [(b[0] - p[0]) / l2, (b[1] - p[1]) / l2];
    const turn = u[0] * v[1] - u[1] * v[0], dot = u[0] * v[0] + u[1] * v[1];
    const r = Math.min(radius, l1 * 0.3, l2 * 0.3);
    if (r < 1.5 || Math.abs(dot) > 0.5 || turn < 0) return void out.push(p);
    for (let k = 0; k <= 5; k++) {
      const t = k / 5, s = 1 - t;
      out.push([p[0] + u[0] * r * s * s + v[0] * r * t * t, p[1] + u[1] * r * s * s + v[1] * r * t * t]);
    }
  });
  return out;
}

const CHUNK = 760;
const HOUSE_CHUNK = 640;
/** Glass balustrades are too fine to see past this distance */
const GLASS_RANGE = 700;

export class BuildingSystem {
  readonly group = new THREE.Group();
  private readonly houses = new TubeHouses(HOUSE_CHUNK);
  private readonly chunks = new Map<string, Chunk>();
  private readonly namedBucket = newBucket();
  private readonly ledBucket = newBucket();
  private readonly beaconMat = new THREE.PointsMaterial({ color: new THREE.Color(5, 0.25, 0.12), size: 3.2, sizeAttenuation: true, transparent: true, depthWrite: false });
  private readonly beacons: number[] = [];
  private namedMat: THREE.MeshStandardMaterial | null = null;
  private readonly materials: THREE.Material[] = [];
  private readonly glassMeshes: THREE.Mesh[] = [];
  private readonly runwaySegs: [number, number, number, number][] = [];
  private readonly waterPolys: IndexedWaterPoly[] = [];
  private readonly namedAtlas: ReturnType<typeof buildNamedSignAtlas>;
  private occ: Occupancy = new Occupancy(-5200, -5200, 2700, 6000);
  private buildingCount = 0;
  private infillCount = 0;
  private towerCount = 0;

  constructor(
    scene: THREE.Scene,
    buildingsData: BuildingsData,
    private readonly terrain: TerrainSystem,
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

    // Real names go on the tallest buildings first
    const named = buildingsData.buildings.filter((b) => b.name && (b.style === 'hotel' || b.style === 'commercial' || b.style === 'civic')).sort((a, b) => b.height - a.height);
    this.namedAtlas = buildNamedSignAtlas([...HOTEL_NAMES, ...named.map((b) => b.name!)]);

    this.markStreets(roads);
    const onRoad = roadCutter(roads);
    const reserved: Pt[][] = [];
    for (const b of buildingsData.buildings) {
      if (!b.footprint || b.footprint.length < 3) continue;
      const ring = cleanRing(b.footprint);
      if (ring.length < 3 || Math.abs(signedAreaXZ(ring)) < 10) continue;
      reserved.push(ring);
      if (this.blocked(ring)) continue;
      const seed = (hashStr(b.id || `${ring[0][0].toFixed(1)},${ring[0][1].toFixed(1)}`) % 4096) / 4096;
      this.addReal(signedAreaXZ(ring) > 0 ? ring.reverse() : ring, Math.max(3.2, b.height || 8), b.style, seed, b.name, onRoad(ring));
    }
    this.fillBlocks(reserved, landuse, roads);

    const facade = createFacadeMaterial();
    const facadeFar = createFacadeMaterial(true);
    this.materials.push(facade, facadeFar);
    this.houses.build(facade, facadeFar);
    this.group.add(this.houses.group);
    this.flush(facade);
    this.occ = new Occupancy(0, 0, 2, 2); // the full raster is only needed while planning
    scene.add(this.group);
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

  /** True when any part of a footprint sits in water, a hero landmark's grounds or a runway clearway */
  private blocked(ring: Pt[]): boolean {
    let cx = 0, cz = 0;
    // Nor may one stand on a bridge deck: the modelled decks run straighter than the mapped ones
    for (const [x1, z1, x2, z2, w] of HERO_DECKS) {
      const near = (x: number, z: number) => distToSeg(x, z, x1, z1, x2, z2) < w / 2 + 1;
      for (let i = 0; i < ring.length; i++) {
        const [x, z] = ring[i], [nx, nz] = ring[(i + 1) % ring.length], n = Math.ceil(Math.hypot(nx - x, nz - z) / 8);
        for (let k = 0; k < n; k++) if (near(x + ((nx - x) * k) / n, z + ((nz - z) * k) / n)) return true;
      }
    }
    for (let i = 0; i < ring.length; i++) {
      const [x, z] = ring[i], [nx, nz] = ring[(i + 1) % ring.length];
      cx += x / ring.length;
      cz += z / ring.length;
      const mx = (x + nx) / 2, mz = (z + nz) / 2;
      if (this.isExcluded(x, z) || this.inWaterPolygon(x, z) || this.inWaterPolygon(mx, mz)) return true;
      if (Math.min(this.terrain.getTerrainHeight(x, z), this.terrain.getTerrainHeight(mx, mz)) < 0.1) return true;
    }
    return this.isExcluded(cx, cz) || this.inWaterPolygon(cx, cz) || this.terrain.getTerrainHeight(cx, cz) < 0.25;
  }

  // ---------------------------------------------------------------- planning

  private static walk(cls: string): number {
    return cls === 'service' || cls === 'footway' ? 0.8 : cls === 'residential' ? 1.7 : cls === 'tertiary' ? 2.4 : 3.4;
  }

  private markStreets(roads: RoadsData): void {
    for (const r of roads.roads) {
      const half = r.cls === 'runway' ? 185 : (r.width || 7) / 2 + BuildingSystem.walk(r.cls) - 0.3;
      for (let i = 1; i < r.points.length; i++) this.occ.line(r.points[i - 1], r.points[i], half, r.cls === 'runway' ? 1 : 2);
    }
  }

  /**
   * OSM maps only part of Da Nang's housing. Rows of tube houses are laid along every street, then row behind row
   * (reached by alleys, "kiệt") until each block is full, nearest the centre first.
   */
  private fillBlocks(real: Pt[][], landuse: LanduseData, roads: RoadsData): void {
    const occ = this.occ;
    for (const r of real) occ.fill(r, 1, 1);
    for (const a of landuse.areas) if (a.kind !== 'residential' && a.kind !== 'commercial' && a.polygon.length >= 3) occ.fill(a.polygon);
    for (const w of this.waterPolys) occ.fill(w.outer, 1, 3);
    for (const [x1, z1, x2, z2, w] of HERO_DECKS) occ.line([x1, z1], [x2, z2], w / 2 + 1, 1);
    for (const e of HERO_EXCLUSIONS) occ.disc(e.x, e.z, e.r + 22);
    for (const o of HERO_OBBS) occ.fill(obbCorners(o, 18));
    for (const l of LANDMARKS) {
      const [x, z] = latLonToWorld(l.spawnLat, l.spawnLon);
      occ.disc(x, z, 16);
    }

    const cap = quality.level === 'high' ? 52000 : quality.level === 'medium' ? 28000 : 16000;
    let n = 7;
    const rnd = () => (n = (Math.imul(n, 1664525) + 1013904223) >>> 0) / 4294967296;
    // Fill outwards from the places people visit
    const hubs = LANDMARKS.filter((l) => l.id !== 'lady-buddha' && l.id !== 'airport').map((l) => latLonToWorld(l.lat, l.lon));
    const lines = roads.roads
      .filter((r) => !r.bridge && r.cls !== 'runway' && r.cls !== 'footway' && r.cls !== 'motorway' && r.points.length >= 2)
      .map((r) => {
        const m = r.points[r.points.length >> 1], at = [0];
        for (let i = 1; i < r.points.length; i++) at.push(at[i - 1] + Math.hypot(r.points[i][0] - r.points[i - 1][0], r.points[i][1] - r.points[i - 1][1]));
        return { r, at, len: at[at.length - 1], d: Math.min(...hubs.map(([x, z]) => Math.hypot(m[0] - x, m[1] - z))) + (r.cls === 'service' ? 250 : 0) };
      })
      .sort((a, b) => a.d - b.d);

    const T = this.terrain;
    const row = (l: (typeof lines)[number], k: number) => {
      const { r, at, len } = l;
      const major = r.cls !== 'residential' && r.cls !== 'service';
      const set = (r.width || 7) / 2 + BuildingSystem.walk(r.cls) + 0.15 + k * 15.6;
      const point = (s: number): Pt => {
        let i = 1;
        while (i < at.length - 1 && at[i] < s) i++;
        const t = (s - at[i - 1]) / (at[i] - at[i - 1] || 1), a = r.points[i - 1], b = r.points[i];
        return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      };
      for (const side of [-1, 1]) {
        let s = 1;
        // Neighbours share a building line and a rough height, so rows read as terraces
        let depth0 = 12 + rnd() * 3;
        while (s < len - 4) {
          const wide = major && k === 0 && rnd() < 0.05;
          const w = wide ? 9 + rnd() * 5 : k ? 4.6 + rnd() * 3.2 : 4 + rnd() * 1.8;
          const p = point(s), q = point(Math.min(len, s + w));
          const L = Math.hypot(q[0] - p[0], q[1] - p[1]);
          if (L < w * 0.85) {
            s += 2;
            continue;
          }
          const tx = (q[0] - p[0]) / L, tz = (q[1] - p[1]) / L, ox = -tz * side, oz = tx * side;
          const ax = p[0] + ox * set, az = p[1] + oz * set;
          let depth = 0;
          for (const d of wide ? [18, 14] : [depth0, 9.5, 7]) {
            let free = true;
            for (let v = 0.9; free && v < d; v += 1.7) for (let u = 0.5; u < w; u += Math.max(1.4, (w - 1) / 3)) if (occ.get(ax + tx * u + ox * v, az + tz * u + oz * v)) {
              free = false;
              break;
            }
            if (free) {
              depth = d;
              break;
            }
          }
          if (!depth) {
            s += 1.5;
            continue;
          }
          s += w;
          if (rnd() < 0.035) continue; // the odd vacant lot
          const cx = ax + tx * w * 0.5 + ox * depth * 0.5, cz = az + tz * w * 0.5 + oz * depth * 0.5;
          const ring: Pt[] = [[ax, az], [ax + tx * w, az + tz * w], [ax + tx * w + ox * depth, az + tz * w + oz * depth], [ax + ox * depth, az + oz * depth]];
          let mn = Infinity, mx = -Infinity;
          for (const [x, z] of ring) {
            const h = T.getTerrainHeight(x, z);
            mn = Math.min(mn, h);
            mx = Math.max(mx, h);
          }
          if (mn < 1 || mx > 18 || mx - mn > 2.4) continue;
          occ.fill(ring);
          const seed = Math.floor(rnd() * 4096) / 4096;
          if (wide) {
            if (signedAreaXZ(ring) > 0) ring.reverse();
            this.addTower(ring, LOBBY_H + TOWER_FLOOR * (4 + Math.floor(rnd() * 7)), 'hotel', seed, undefined, [-ox, -oz], false);
          } else {
            const f = k ? (rnd() < 0.42 ? 1 : 1 + Math.floor(rnd() * 3)) : major ? 2 + Math.floor(rnd() * rnd() * 5.2) : 1 + Math.floor(rnd() * 3.7);
            this.addHouse(cx, cz, -ox, -oz, w, depth, f, seed, k === 0 && rnd() < (major ? 0.92 : r.cls === 'residential' ? 0.5 : 0.2), false);
          }
          this.infillCount++;
          if (rnd() < 0.05) depth0 = 11.5 + rnd() * 3.5;
          if (this.infillCount >= cap) return;
        }
      }
    };
    // The avenues that lead in from the airport come first, or arriving players find bare land
    const [gx, gz] = aptToWorld(500, 340);
    const arrival = lines.filter((l) => l.r.points.some(([x, z]) => Math.hypot(x - gx, z - gz) < 1000));
    for (let k = 0; k < (quality.level === 'high' ? 3 : 1); k++) for (const l of arrival) if (this.infillCount < cap && (k === 0 || l.r.cls !== 'service')) row(l, k);
    // Street fronts of a district first, then its interiors, working outwards
    for (let band = 0; band < 9000 && this.infillCount < cap; band += 500) {
      const near = lines.filter((l) => l.d >= band && l.d < band + 500);
      for (let k = 0; k < 6; k++) for (const l of near) if (this.infillCount < cap && (k === 0 || l.r.cls !== 'service' || k < 3)) row(l, k);
    }
  }

  // ---------------------------------------------------------------- small buildings

  private addHouse(x: number, z: number, nx: number, nz: number, w: number, d: number, floors: number, seed: number, shop: boolean, passable: boolean): void {
    const T = this.terrain, hx = (nz * w) / 2, hz = (-nx * w) / 2, fx = (nx * d) / 2, fz = (nz * d) / 2;
    const ring: Pt[] = [[x + fx - hx, z + fz - hz], [x + fx + hx, z + fz + hz], [x - fx + hx, z - fz + hz], [x - fx - hx, z - fz - hz]];
    let low = Infinity;
    for (const p of ring) low = Math.min(low, T.getTerrainHeight(p[0], p[1]));
    const y = Math.max(0.4, Math.min(T.getTerrainHeight(x + fx, z + fz) + 0.06, low + 1.4));
    const r = (k: number) => hash(seed, 200 + k);
    let roof: RoofKind = 0;
    const p = r(1);
    if (floors === 1) roof = p < 0.3 ? 1 : p < 0.86 ? 2 : 0;
    else if (floors === 2) roof = p < 0.24 ? 1 : p < 0.5 ? 2 : p < 0.7 ? 3 : 0;
    else roof = p < 0.1 ? 1 : p < 0.2 ? 2 : p < 0.5 ? 3 : 0;
    const setback = floors > 2 && d > 9 && r(2) < 0.5 ? 2.2 + r(3) * 1.6 : 0;
    const h = { x, z, y, nx, nz, w, d, floors, seed, shop, roof, setback, color: wallColor(seed) };
    this.houses.add(h);
    this.collision.add({ ring, base: -Infinity, top: houseTop(h) + (roof === 0 || roof === 3 ? PARAPET : 0), passable });
    this.buildingCount++;
  }

  /** Distance to the street a wall looks onto; next to hero sites the side facing the site wins */
  private frontScore(x: number, z: number, nx: number, nz: number): number {
    for (const e of HERO_EXCLUSIONS) {
      const d = Math.hypot(x + nx * 20 - e.x, z + nz * 20 - e.z);
      if (d < e.r + 22) return d - 1000; // the side reaching closest to it wins
    }
    return this.occ.street(x, z, nx, nz);
  }

  /** A mapped building: long residential blocks are split into the row of tube houses they really are */
  private addReal(ring: Pt[], height: number, rawStyle: BuildingStyle, seed: number, name: string | undefined, passable: boolean): void {
    const style: BuildingStyle = rawStyle in STYLE_ID ? rawStyle : 'shophouse';
    const area = Math.abs(signedAreaXZ(ring)), rect = minAreaRect(ring);
    const homes = style === 'shophouse' || style === 'residential';
    if (rect && homes && height <= 26 && area < 5000 && area / (4 * rect.a * rect.b) > 0.86 && rect.b > 1.4 && !(area > 520 && height > 15 && rect.b > 9)) {
      const { cx, cz, ax, az, a, b } = rect;
      // Which of the four sides looks onto a street?
      const sides = [[-az, ax, a, b], [az, -ax, a, b], [ax, az, b, a], [-ax, -az, b, a]] as const; // normal, half frontage, half depth
      const d = sides.map(([nx, nz, , hd]) => this.frontScore(cx + nx * hd, cz + nz * hd, nx, nz));
      let best = 0;
      for (let i = 1; i < 4; i++) if (d[i] < d[best] - 1.5 || (d[best] === Infinity && i === 2 && a / b > 1.6 && a < 14)) best = i;
      const [nx, nz, hf, hd] = sides[best];
      const back = hd > 9.5 && hf > 3 ? 2 : 1; // back-to-back rows
      const n = Math.max(1, Math.round((2 * hf) / 4.7)), w = (2 * hf) / n, dep = (2 * hd) / back;
      const F = Math.max(1, Math.round((height - GROUND_H) / FLOOR_H) + 1);
      for (let j = 0; j < back; j++) {
        const s = j ? -1 : 1;
        for (let i = 0; i < n; i++) {
          const sd = Math.floor(hash(seed, 300 + i * 2 + j) * 4096) / 4096, u = (i + 0.5) * w - hf, v = back === 2 ? (s * dep) / 2 : 0;
          const f = Math.max(1, n > 1 ? Math.round(F + (hash(sd, 9) - 0.6) * 2.4) : F);
          this.addHouse(cx + nz * u + nx * v, cz - nx * u + nz * v, nx * s, nz * s, w, dep, f, sd, style === 'shophouse' ? hash(sd, 10) < 0.85 : hash(sd, 10) < 0.3, passable);
        }
      }
      return;
    }
    if (style === 'hotel' || style === 'commercial' || (homes && (height > 15 || area > 500))) this.addTower(ring, height, style, seed, name, null, passable);
    else this.addPlain(ring, rect, height, style, seed, passable);
    this.buildingCount++;
  }

  /** Odd-shaped houses, civic, industrial and religious buildings: footprint walls under a pitched or flat roof */
  private addPlain(ring: Pt[], rect: MinRect | null, height: number, style: BuildingStyle, seed: number, passable: boolean): void {
    const homes = style === 'shophouse' || style === 'residential';
    const { base, foot, cx, cz } = this.ground(ring);
    const c = this.chunkFor(cx, cz), area = Math.abs(signedAreaXZ(ring));
    const pal = STYLE_WALL_PALETTES[style];
    const wall = pal ? new THREE.Color(pal[Math.floor(seed * pal.length)]).multiplyScalar(0.8) : new THREE.Color(wallColor(seed));
    const topY = base + height;
    const chance = style === 'religious' || style === 'industrial' ? 1 : style === 'civic' ? 0.6 : 0.5;
    const pitched = !!rect && area / Math.max(1, 4 * rect.a * rect.b) >= 0.72 && area < (style === 'industrial' ? 6000 : 900) && height < 18 && rect.b >= 1.7 && hash(seed, 1) < chance;
    const par = pitched ? 0 : 0.95, H = height + par;
    const facing = (p: Pt, q: Pt): boolean => {
      const l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
      return l > 2.4 && this.occ.street((p[0] + q[0]) / 2, (p[1] + q[1]) / 2, -(q[1] - p[1]) / l, (q[0] - p[0]) / l) < 16;
    };
    // Set well back from any street: the longest wall is the front
    const anyFront = homes && ring.some((p, i) => facing(p, ring[(i + 1) % ring.length]));
    const longest = Math.max(...ring.map((p, i) => Math.hypot(ring[(i + 1) % ring.length][0] - p[0], ring[(i + 1) % ring.length][1] - p[1])));
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i], q = ring[(i + 1) % ring.length], l = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (l < 0.2) continue;
      const street = homes && (anyFront ? facing(p, q) : l > longest * 0.7);
      this.wall(c.wall, p, q, base, topY + par, foot, homes ? (street ? (style === 'shophouse' ? 10 : 14) : 12) : STYLE_ID[style], seed, wall, H);
    }
    if (pitched) this.pitchedRoof(c, rect!, topY, style, Math.floor(seed * 4294967295), wall, seed);
    else {
      this.deck(c, ring, topY, seed);
      this.parapet(c, ring, topY, par, wall, seed);
    }
    if (style === 'civic' || style === 'religious') {
      const trim = new THREE.Color(0.86, 0.83, 0.74);
      this.band(c.trim, ring, topY + par - 0.3, 0.3, 0.32, trim);
      if (height > 7) this.band(c.trim, ring, base + 4.2, 0.22, 0.2, trim);
    }
    this.collision.add({ ring, base: -Infinity, top: topY + par, passable });
  }

  // ---------------------------------------------------------------- towers

  /**
   * Hotels, offices and apartment blocks, composed top-down like a split grammar: podium / shaft / setback / crown,
   * then each shaft wall into glass, balcony or masonry strips, then storeys.
   */
  private addTower(ring: Pt[], height: number, style: BuildingStyle, seed: number, name: string | undefined, street: Pt | null, passable: boolean): void {
    const r = (k: number) => hash(seed, k);
    const known = name ? KNOWN.find(([re]) => re.test(name))?.[1] : undefined;
    if (known?.height) height = known.height;
    const { base, foot, cx, cz } = this.ground(ring);
    const c = this.chunkFor(cx, cz), area = Math.abs(signedAreaXZ(ring));
    const seaside = cx > 1500;
    const pick = r(1);
    const arch = known?.arch ?? (style === 'commercial' ? (pick < 0.6 ? GLASS : pick < 0.8 ? FINS : PUNCHED)
      : style !== 'hotel' ? (pick < 0.45 ? PUNCHED : pick < 0.75 ? BALCONY : LOGGIA)
      : seaside ? (pick < 0.36 ? BALCONY : pick < 0.54 ? PUNCHED : pick < 0.70 ? LOGGIA : pick < 0.86 ? GLASS : FINS)
      : pick < 0.22 ? BALCONY : pick < 0.5 ? PUNCHED : pick < 0.62 ? LOGGIA : pick < 0.86 ? GLASS : FINS);
    const wall = new THREE.Color(known?.wall ?? (arch === GLASS ? ['#dfe6ea', '#c3ccd2', '#f4f4f2', '#a9b6be'][Math.floor(r(2) * 4)] : TOWER_WALLS[Math.floor(r(2) * TOWER_WALLS.length)])).multiplyScalar(0.84);
    const accent = r(3) < 0.55 ? wall : new THREE.Color(TOWER_ACCENTS[Math.floor(r(4) * TOWER_ACCENTS.length)]);
    const trim = wall.clone().lerp(new THREE.Color(0.86, 0.85, 0.82), 0.6);
    const floors = Math.max(0, Math.round((height - LOBBY_H) / TOWER_FLOOR));

    // Podium keeps the mapped footprint; the shaft steps in from it
    let shaft = ring, podFloors = 0;
    if (!street && floors > 9 && area > 650) {
      const s = safeInset(ring, 2.2 + r(5) * 2.4);
      if (s) {
        shaft = s;
        podFloors = 1 + Math.floor(r(6) * 3);
      }
    }
    const round = known?.round ?? (area > 450 && floors > 7 && r(7) < 0.3 ? 3 + r(8) * 4 : 0);
    if (round && shaft.length < 9) shaft = roundCorners(shaft, round);

    const podTop = base + LOBBY_H + podFloors * TOWER_FLOOR;
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i], q = ring[(i + 1) % ring.length], l = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (l < 0.2) continue;
      const lobby = !street || (-(q[1] - p[1]) * street[0] + (q[0] - p[0]) * street[1]) / l > 0.7;
      this.wall(c.wall, p, q, base, podTop + (podFloors ? 1 : 0), foot, lobby ? PODIUM : PLAIN, seed, podFloors ? accent : wall, podTop - base);
    }
    if (podFloors) {
      this.deck(c, ring, podTop, seed);
      this.parapet(c, ring, podTop, 1, wall, seed);
      this.band(c.trim, ring, base + LOBBY_H - 0.35, 0.35, 0.55, trim);
    } else if (floors) this.band(c.trim, ring, base + LOBBY_H - 0.2, 0.3, 0.7, trim);

    // Shaft, sometimes with a slimmer top section
    const up = Math.max(0, floors - podFloors);
    let y = podTop;
    const tiers: [Pt[], number][] = [];
    const slim = up > 16 && r(9) < 0.4 ? safeInset(shaft, 2.6) : null;
    if (slim) {
      const t = Math.floor(up * (0.12 + r(10) * 0.2));
      tiers.push([shaft, up - t], [slim, t]);
    } else if (up) tiers.push([shaft, up]);
    for (const [outline, n] of tiers) {
      const top = y + n * TOWER_FLOOR;
      this.shaft(c, outline, y, n, arch, seed, wall, accent, trim, street);
      this.deck(c, outline, top, seed);
      for (let i = 0; i < outline.length; i++) this.wall(c.wall, outline[i], outline[(i + 1) % outline.length], top, top + 1.3, top, PLAIN, seed, arch === GLASS ? accent : wall, 1.3);
      this.parapet(c, outline, top, 1.3, wall, seed);
      y = top;
    }
    const last = tiers.length ? tiers[tiers.length - 1][0] : ring;
    this.crown(c, last, y, height, style, seed, wall, trim, name, known, street);
    this.collision.add({ ring, base: -Infinity, top: tiers.length && shaft !== ring ? podTop + 1 : y + 1.3, passable });
    if (tiers.length && shaft !== ring) this.collision.add({ ring: shaft, base: -Infinity, top: y + 1.3, passable });

    if (height > 38) {
      const led = known?.led ?? (r(11) < (seaside ? 0.4 : 0.5) ? Math.floor(r(12) * LED_COLORS.length) : -1);
      if (led >= 0) {
        const col = new THREE.Color(...LED_COLORS[led]);
        const y0 = podTop + 1, h = y - y0 + 1.3;
        for (let i = 0; i < shaft.length; i++) {
          const p = shaft[i], q = shaft[(i + 1) % shaft.length], l = Math.hypot(q[0] - p[0], q[1] - p[1]);
          if (l < 7) continue;
          const nx = -(q[1] - p[1]) / l, nz = (q[0] - p[0]) / l;
          for (const e of [p, q]) this.quadBox(this.ledBucket, [e[0] + nx * 0.12, e[1] + nz * 0.12], nx, nz, 0.2, y0, slim ? tiers[0][1] * TOWER_FLOOR : h, 0.2, col);
        }
        this.band(this.ledBucket, last, y + 1.05, 0.22, 0.1, col);
      }
    }
    if (height > 55) this.beacons.push(last[0][0], y + 3, last[0][1]);
    this.towerCount++;
  }

  /** One storey-stacked section: splits every wall into strips and adds the relief its archetype calls for */
  private shaft(c: Chunk, ring: Pt[], y0: number, floors: number, arch: number, seed: number, wall: THREE.Color, accent: THREE.Color, trim: THREE.Color, street: Pt | null): void {
    const r = (k: number) => hash(seed, k), H = floors * TOWER_FLOOR;
    const edges = ring.map((p, i) => {
      const q = ring[(i + 1) % ring.length], l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
      return { p, l, tx: (q[0] - p[0]) / l, tz: (q[1] - p[1]) / l };
    });
    const longest = Math.max(...edges.map((e) => e.l));
    const pattern = arch === GLASS || arch === FINS ? 0 : Math.floor(r(20) * 4); // 1 glass corners, 2 glass spine, 3 plain ends
    const gables = r(21) < 0.55 && arch !== GLASS;
    // Rooms go where the view is: the sea, the river or the street, never a blank gable
    const view = (e: (typeof edges)[number]) => (e.p[0] > 1500 && -e.tz > 0.55) || this.occ.street(e.p[0] + e.tx * e.l * 0.5, e.p[1] + e.tz * e.l * 0.5, -e.tz, e.tx) < 14;
    for (const e of edges) {
      const nx = -e.tz, nz = e.tx;
      const strips: [number, number][] = [];
      if (street) strips.push([nx * street[0] + nz * street[1] > 0.7 ? arch : nx * street[0] + nz * street[1] < -0.7 ? PUNCHED : e.l > 9 ? GABLE : PLAIN, e.l]);
      else if (e.l < 6.5) strips.push([arch === PUNCHED || arch === LOGGIA ? (pattern === 1 ? GLASS : PLAIN) : arch === BALCONY ? GLASS : arch, e.l]);
      else if (gables && !view(e) && e.l < longest * 0.72 && e.l > 9 && ring.length < 14) strips.push([GABLE, e.l]);
      else if (pattern === 1 && e.l > 15) strips.push([GLASS, 4.5], [arch, e.l - 9], [GLASS, 4.5]);
      else if (pattern === 2 && e.l > 19) strips.push([arch, (e.l - 6) / 2], [GLASS, 6], [arch, (e.l - 6) / 2]);
      else if (pattern === 3 && e.l > 12) strips.push([PLAIN, 1.6], [arch, e.l - 3.2], [PLAIN, 1.6]);
      else strips.push([arch, e.l]);
      let s = 0;
      for (const [code, len] of strips) {
        const at = (u: number): Pt => [e.p[0] + e.tx * (s + u), e.p[1] + e.tz * (s + u)];
        this.wall(c.wall, at(0), at(len), y0, y0 + H, y0, code, seed, code === PLAIN || code === GABLE ? accent : wall, H);
        const slab = (y: number, h: number, d: number) => this.slab(c.trim, at(0), at(len), nx, nz, y, h, d, trim);
        if (code === BALCONY && len > 4) {
          const d = 1.15 + r(22) * 0.5;
          const wavy = r(23) < 0.35; // alternate storeys push out further
          for (let f = 0; f < floors; f++) {
            const dd = wavy && f % 2 ? d * 0.6 : d, y = y0 + f * TOWER_FLOOR;
            slab(y - 0.1, r(24) < 0.4 ? 0.5 : 0.2, dd);
            const a = at(0), b = at(len), ox = nx * (dd - 0.05), oz = nz * (dd - 0.05);
            this.quad(c.glass, [a[0] + ox, y + 0.1, a[1] + oz, b[0] + ox, y + 0.1, b[1] + oz, b[0] + ox, y + 1.12, b[1] + oz, a[0] + ox, y + 1.12, a[1] + oz], [nx, 0, nz], [0, 0, 1, 0, 1, 1, 0, 1], this.glassTint);
          }
          const n = Math.max(1, Math.round(len / 7.8));
          for (let i = 0; i <= n; i++) this.quadBox(c.trim, at(0.1 + (len - 0.2) * (i / n)), nx, nz, 0.2, y0, H, d * (wavy ? 0.6 : 1), trim);
        } else if (code === FINS) {
          const n = Math.max(1, Math.round(len / 3));
          for (let i = 0; i <= n; i++) this.quadBox(c.trim, at((len * i) / n), nx, nz, 0.18, y0, H, 0.55, trim);
        } else if (code === LOGGIA) {
          const n = Math.max(1, Math.round(len / 3.3));
          for (let i = 0; i <= n; i++) this.quadBox(c.trim, at((len * i) / n), nx, nz, 0.34, y0, H, 0.35, trim);
          for (let f = 0; f <= floors; f++) slab(y0 + f * TOWER_FLOOR - 0.12, 0.3, 0.35);
        } else if (code === PUNCHED && r(25) < 0.5) {
          for (let f = 0; f <= floors; f += 1) slab(y0 + f * TOWER_FLOOR - 0.05, 0.22, 0.3);
        }
        s += len;
      }
    }
  }
  private readonly glassTint = new THREE.Color(0.32, 0.55, 0.62);

  /** Rooftop: plant room, frame or screen, pool deck, and the hotel's name in lights */
  private crown(c: Chunk, ring: Pt[], y: number, height: number, style: BuildingStyle, seed: number, wall: THREE.Color, trim: THREE.Color, name: string | undefined, known: TowerLook | undefined, street: Pt | null): void {
    const rect = minAreaRect(ring);
    if (!rect || rect.b < 3) return;
    const r = (k: number) => hash(seed, 40 + k);
    const { cx, cz, ax, az, a, b } = rect;
    const at = (u: number, v: number): Pt => [cx + ax * u - az * v, cz + az * u + ax * v];
    const kind = known?.crown ?? (height < 20 ? 0 : Math.floor(r(0) * 4)); // 0 plain, 1 open frame, 2 pool deck, 3 raised screen
    const dir = r(1) < 0.5 ? 1 : -1;
    const hh = height > 28 ? 4.2 : 2.8, cw = a * (0.5 + r(2) * 0.4), cd = b * 0.8;
    const pc = at(kind === 2 ? -dir * a * 0.45 : 0, 0);
    const grey = wall.clone().multiplyScalar(0.92);
    this.box(c.wall, pc[0], y, pc[1], cw, hh, cd, ax, az, grey, seed);
    this.box(c.trim, pc[0], y + hh, pc[1], cw + 1, 0.3, cd + 1, ax, az, trim);
    if (height > 45) this.box(c.wall, pc[0], y + hh + 0.3, pc[1], cw * 0.5, 2.6, cd * 0.55, ax, az, grey, seed);
    for (let i = 0; i < Math.min(5, Math.floor((a * b) / 40)); i++) {
      const p = at((r(3 + i) - 0.5) * a * 1.4, (i % 2 ? 1 : -1) * b * 0.68);
      if (pointIn(p[0], p[1], ring)) this.box(c.trim, p[0], y, p[1], 1.9, 1.4, 1.1, ax, az, new THREE.Color(0.5, 0.52, 0.53));
    }
    const inner = inset(ring, 0.5);
    if (kind === 1 && ring.length < 12) {
      const hf = 4.5 + r(10) * 2;
      for (let i = 0; i < inner.length; i++) {
        const p = inner[i], q = inner[(i + 1) % inner.length], l = Math.hypot(q[0] - p[0], q[1] - p[1]);
        if (l < 2) continue;
        const tx = (q[0] - p[0]) / l, tz = (q[1] - p[1]) / l, n = Math.max(1, Math.round(l / 6));
        for (let k = 0; k < n; k++) this.box(c.trim, p[0] + (tx * l * k) / n, y, p[1] + (tz * l * k) / n, 0.45, hf, 0.45, tx, tz, trim);
        this.box(c.trim, (p[0] + q[0]) / 2, y + hf, (p[1] + q[1]) / 2, l + 0.45, 0.6, 0.5, tx, tz, trim);
      }
    } else if (kind === 2 && b > 5) {
      const pw = Math.min(a * 0.75, 16), pd = Math.min(b * 0.9, 7), p = at(dir * a * 0.45, b * 0.3);
      this.box(c.trim, p[0], y, p[1], pw + 2.4, 1.0, pd + 2.4, ax, az, new THREE.Color(0.55, 0.40, 0.27));
      this.box(this.ledBucket, p[0], y + 0.9, p[1], pw, 0.16, pd, ax, az, new THREE.Color(0.10, 0.52, 0.66));
      for (let i = 0; i < 4; i++) {
        const q = at(dir * a * 0.45 + (i - 1.5) * (pw / 4), b * 0.3 - pd / 2 - 0.9);
        this.box(c.trim, q[0], y + 1, q[1], 0.07, 2.1, 0.07, ax, az, trim);
        this.box(c.trim, q[0], y + 3.1, q[1], 2, 0.12, 2, ax, az, i % 2 ? trim : new THREE.Color(0.8, 0.45, 0.2));
      }
    } else if (kind === 3) {
      // A tall screen wall stepping up along one long side
      for (let i = 0; i < 3; i++) {
        const p = at(dir * a * (-0.6 + i * 0.6), b - 0.45);
        this.box(c.wall, p[0], y, p[1], a * 0.62, 3.5 + i * (1.6 + height * 0.015), 0.5, ax, az, wall, seed);
      }
    }

    // Name board on the long sides
    if (style !== 'hotel' && !(name && style === 'commercial')) return;
    const label = (name ?? (r(11) < 0.5 ? HOTEL_NAMES[Math.floor(r(12) * HOTEL_NAMES.length)] : '')).trim().replace(/\s+/g, ' ');
    const slot = this.namedAtlas.index.get(label);
    if (slot === undefined) return;
    const { cols, rows } = this.namedAtlas, ci = slot % cols, ri = Math.floor(slot / cols);
    const uv = [(ci + 0.01) / cols, 1 - (ri + 0.96) / rows, (ci + 0.99) / cols, 1 - (ri + 0.04) / rows];
    const faces: [number, number, number, number][] = street ? [[street[0], street[1], Math.min(a, b), 0]] : [[-az, ax, a, b], [az, -ax, a, b]];
    for (const [nx, nz, half, off] of faces) {
      const o = street ? (Math.abs(nx * ax + nz * az) > 0.7 ? a : b) : off;
      const sw = Math.min(half * 1.5, 7 + height * 0.09), sh = sw * 0.25, y0 = y + 0.2 + (kind === 1 ? 3 : 0);
      const mx = cx + nx * (o + 0.25), mz = cz + nz * (o + 0.25), tx = nz, tz = -nx;
      const p = [mx - (tx * sw) / 2, mz - (tz * sw) / 2], q = [mx + (tx * sw) / 2, mz + (tz * sw) / 2];
      this.quad(this.namedBucket, [p[0], y0, p[1], q[0], y0, q[1], q[0], y0 + sh, q[1], p[0], y0 + sh, p[1]], [nx, 0, nz], [uv[0], uv[1], uv[2], uv[1], uv[2], uv[3], uv[0], uv[3]], this.white);
    }
  }
  private readonly white = new THREE.Color(1, 1, 1);

  // ---------------------------------------------------------------- primitives

  private ground(ring: Pt[]): { base: number; foot: number; cx: number; cz: number } {
    let cx = 0, cz = 0, low = Infinity;
    for (const [x, z] of ring) {
      cx += x / ring.length;
      cz += z / ring.length;
      low = Math.min(low, this.terrain.getTerrainHeight(x, z));
    }
    const mid = this.terrain.getTerrainHeight(cx, cz);
    return { base: Math.max(0.4, Math.min(mid, low + 1.2)), foot: Math.min(low, mid) - 2, cx, cz };
  }

  private chunkFor(x: number, z: number): Chunk {
    const key = `${Math.floor(x / CHUNK)},${Math.floor(z / CHUNK)}`;
    let c = this.chunks.get(key);
    if (!c) this.chunks.set(key, (c = { wall: newBucket(), flat: newBucket(), tile: newBucket(), metal: newBucket(), trim: newBucket(), glass: newBucket() }));
    return c;
  }

  /** Facade quad from p to q; uv measured in metres from `base`, H is the height the shader divides into storeys */
  private wall(b: Bucket, p: Pt, q: Pt, base: number, top: number, foot: number, style: number, seed: number, c: THREE.Color, H: number): void {
    const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (l < 0.1) return;
    this.quad(b, [p[0], foot, p[1], q[0], foot, q[1], q[0], top, q[1], p[0], top, p[1]], [-(q[1] - p[1]) / l, 0, (q[0] - p[0]) / l], [0, foot - base, l, foot - base, l, top - base, 0, top - base], c, [style, seed, l, H]);
  }

  /** Projecting ledge along p-q: top, underside, face and ends */
  private slab(b: Bucket, p: Pt, q: Pt, nx: number, nz: number, y: number, h: number, d: number, c: THREE.Color): void {
    const ox = nx * d, oz = nz * d, l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1, tx = (q[0] - p[0]) / l, tz = (q[1] - p[1]) / l;
    const P = [p[0] + ox, p[1] + oz], Q = [q[0] + ox, q[1] + oz], y1 = y + h;
    this.quad(b, [P[0], y, P[1], Q[0], y, Q[1], Q[0], y1, Q[1], P[0], y1, P[1]], [nx, 0, nz], [0, 0, l / 3, 0, l / 3, 0.1, 0, 0.1], c);
    this.quad(b, [P[0], y1, P[1], Q[0], y1, Q[1], q[0], y1, q[1], p[0], y1, p[1]], [0, 1, 0], [0, 0, l / 3, 0, l / 3, 0.4, 0, 0.4], c);
    this.quad(b, [p[0], y, p[1], q[0], y, q[1], Q[0], y, Q[1], P[0], y, P[1]], [0, -1, 0], [0, 0, l / 3, 0, l / 3, 0.4, 0, 0.4], c);
    if (d < 0.6) return;
    this.quad(b, [Q[0], y, Q[1], q[0], y, q[1], q[0], y1, q[1], Q[0], y1, Q[1]], [tx, 0, tz], [0, 0, 0.4, 0, 0.4, 0.1, 0, 0.1], c);
    this.quad(b, [p[0], y, p[1], P[0], y, P[1], P[0], y1, P[1], p[0], y1, p[1]], [-tx, 0, -tz], [0, 0, 0.4, 0, 0.4, 0.1, 0, 0.1], c);
  }

  /** Vertical blade standing proud of a wall at point p */
  private quadBox(b: Bucket, p: Pt, nx: number, nz: number, w: number, y: number, h: number, d: number, c: THREE.Color): void {
    const tx = nz, tz = -nx, hw = w / 2, ox = nx * d, oz = nz * d, v = h / 3;
    const A = [p[0] - tx * hw, p[1] - tz * hw], B = [p[0] + tx * hw, p[1] + tz * hw];
    this.quad(b, [A[0] + ox, y, A[1] + oz, B[0] + ox, y, B[1] + oz, B[0] + ox, y + h, B[1] + oz, A[0] + ox, y + h, A[1] + oz], [nx, 0, nz], [0, 0, 0.1, 0, 0.1, v, 0, v], c);
    this.quad(b, [B[0] + ox, y, B[1] + oz, B[0], y, B[1], B[0], y + h, B[1], B[0] + ox, y + h, B[1] + oz], [tx, 0, tz], [0, 0, 0.2, 0, 0.2, v, 0, v], c);
    this.quad(b, [A[0], y, A[1], A[0] + ox, y, A[1] + oz, A[0] + ox, y + h, A[1] + oz, A[0], y + h, A[1]], [-tx, 0, -tz], [0, 0, 0.2, 0, 0.2, v, 0, v], c);
  }

  /** Continuous ledge around a whole outline */
  private band(b: Bucket, ring: Pt[], y: number, h: number, d: number, c: THREE.Color): void {
    const out = inset(ring, -d), y1 = y + h;
    for (let i = 0; i < ring.length; i++) {
      const j = (i + 1) % ring.length, p = ring[i], q = ring[j], P = out[i], Q = out[j], l = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (l < 0.2) continue;
      const nx = -(q[1] - p[1]) / l, nz = (q[0] - p[0]) / l;
      this.quad(b, [P[0], y, P[1], Q[0], y, Q[1], Q[0], y1, Q[1], P[0], y1, P[1]], [nx, 0, nz], [0, 0, l / 3, 0, l / 3, 0.1, 0, 0.1], c);
      this.quad(b, [P[0], y1, P[1], Q[0], y1, Q[1], q[0], y1, q[1], p[0], y1, p[1]], [0, 1, 0], [0, 0, l / 3, 0, l / 3, 0.2, 0, 0.2], c);
      this.quad(b, [p[0], y, p[1], q[0], y, q[1], Q[0], y, Q[1], P[0], y, P[1]], [0, -1, 0], [0, 0, l / 3, 0, l / 3, 0.2, 0, 0.2], c);
    }
  }

  private deck(c: Chunk, ring: Pt[], y: number, seed: number): void {
    const f = c.flat, v = f.pos.length / 3, k = 0.95 + seed * 0.7;
    for (const [x, z] of ring) {
      f.pos.push(x, y, z);
      f.norm.push(0, 1, 0);
      f.uv.push(x / 4, z / 4);
      f.col.push(k * 1.04, k, k * 0.95);
    }
    for (const [a, b, d] of THREE.ShapeUtils.triangulateShape(ring.map(([x, z]) => new THREE.Vector2(x, -z)), [])) {
      const ny = (ring[b][1] - ring[a][1]) * (ring[d][0] - ring[a][0]) - (ring[b][0] - ring[a][0]) * (ring[d][1] - ring[a][1]);
      if (ny >= 0) f.idx.push(v + a, v + b, v + d);
      else f.idx.push(v + a, v + d, v + b);
    }
  }

  /** Inner face and coping of a roof parapet whose outer face is already part of the wall */
  private parapet(c: Chunk, ring: Pt[], y: number, h: number, col: THREE.Color, seed: number): void {
    const inner = inset(ring, 0.24), yt = y + h;
    for (let i = 0; i < ring.length; i++) {
      const j = (i + 1) % ring.length, p = inner[i], q = inner[j], P = ring[i], Q = ring[j], l = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (l < 0.3) continue;
      this.quad(c.wall, [q[0], y, q[1], p[0], y, p[1], p[0], yt, p[1], q[0], yt, q[1]], [(q[1] - p[1]) / l, 0, -(q[0] - p[0]) / l], [0, 2, l, 2, l, 2 + h, 0, 2 + h], col, [PLAIN, seed, l, 50]);
      this.quad(c.wall, [P[0], yt, P[1], Q[0], yt, Q[1], q[0], yt, q[1], p[0], yt, p[1]], [0, 1, 0], [0, 6, l, 6, l, 6.2, 0, 6.2], col, [PLAIN, seed, l, 50]);
    }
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
      this.quad(b, [p[0], y, p[1], q[0], y, q[1], q[0], y + sy, q[1], p[0], y + sy, p[1]], [-dz / l, 0, dx / l], [0, 0, l, 0, l, sy, 0, sy], c, seed === undefined ? undefined : [PLAIN, seed, 9, 50]);
    }
    this.quad(b, [r[0][0], y + sy, r[0][1], r[1][0], y + sy, r[1][1], r[2][0], y + sy, r[2][1], r[3][0], y + sy, r[3][1]], [0, 1, 0], [0, 0, sx, 0, sx, sz, 0, sz], c, seed === undefined ? undefined : [PLAIN, seed, 9, 50]);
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

  private flush(facade: THREE.MeshStandardMaterial): void {
    const S = Assets.surfaces;
    const surf = (name: 'concrete' | 'rooftile' | 'corrugated', o: THREE.MeshStandardMaterialParameters) =>
      new THREE.MeshStandardMaterial({ map: S[name].diff, normalMap: S[name].nor, roughnessMap: S[name].arm, vertexColors: true, ...o });
    const mats: Record<LayerName, THREE.MeshStandardMaterial> = {
      wall: facade,
      flat: surf('concrete', { roughness: 1.4, color: new THREE.Color(1.6, 1.6, 1.6) }),
      tile: surf('rooftile', { roughness: 1 }),
      metal: surf('corrugated', { roughness: 1.05, metalness: 0.28, side: THREE.DoubleSide }),
      trim: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }),
      glass: new THREE.MeshStandardMaterial({ vertexColors: true, transparent: true, opacity: 0.5, roughness: 0.08, metalness: 0.3, side: THREE.DoubleSide, depthWrite: false }),
    };
    this.materials.push(...Object.values(mats).slice(1));
    const add = (b: Bucket, mat: THREE.Material, name: string, cast: boolean, receive = true) => {
      const m = new THREE.Mesh(this.toGeo(b), mat);
      m.castShadow = cast;
      m.receiveShadow = receive;
      m.matrixAutoUpdate = false;
      m.name = name;
      this.group.add(m);
      return m;
    };
    for (const c of this.chunks.values()) {
      for (const k of Object.keys(c) as LayerName[]) {
        if (!c[k].idx.length) continue;
        // Ledges and glass shade too little to be worth three more passes; walls carry the silhouette
        const m = add(c[k], mats[k], `Buildings_${k}`, k === 'wall' || k === 'tile' || k === 'metal');
        if (k === 'wall') m.renderOrder = -0.5;
        if (k === 'glass') {
          m.userData.keepSeparate = true; // switched off by distance, chunk by chunk
          this.glassMeshes.push(m);
        }
        if (k === 'glass' || k === 'trim') {
          m.userData.noMirror = true; // ledges are lost in the ripples
        }
      }
    }
    this.chunks.clear();

    if (this.namedBucket.idx.length) {
      this.namedMat = new THREE.MeshStandardMaterial({ map: this.namedAtlas.tex, emissiveMap: this.namedAtlas.tex, emissive: new THREE.Color(1, 1, 1), emissiveIntensity: 0.08, roughness: 0.42, side: THREE.DoubleSide });
      this.materials.push(this.namedMat);
      add(this.namedBucket, this.namedMat, 'Buildings_namedSigns', false);
    }
    if (this.ledBucket.idx.length) {
      const led = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.2 });
      led.onBeforeCompile = (sh) => {
        sh.uniforms.uNight = facadeUniforms.uNight;
        sh.fragmentShader = sh.fragmentShader
          .replace('#include <common>', '#include <common>\nuniform float uNight;')
          .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += diffuseColor.rgb * uNight * 1.7;');
      };
      this.materials.push(led);
      add(this.ledBucket, led, 'Buildings_led', false);
    }
    if (this.beacons.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(this.beacons, 3));
      const pts = new THREE.Points(g, this.beaconMat);
      pts.name = 'AviationBeacons';
      this.group.add(pts);
    }
  }

  /** Roof elevation at a point, or -Infinity in the open. Used to keep the camera out of walls. */
  getRoofHeight(x: number, z: number): number {
    return this.collision.roofAt(x, z);
  }

  update(nightFactor: number, camera?: THREE.Camera): void {
    facadeUniforms.uNight.value = nightFactor;
    this.beaconMat.opacity = nightFactor;
    if (this.namedMat) this.namedMat.emissiveIntensity = 0.08 + nightFactor * 1.3;
    if (!camera) return;
    this.houses.update(camera);
    for (const m of this.glassMeshes) {
      const s = m.geometry.boundingSphere!;
      m.visible = s.center.distanceTo(camera.position) - s.radius < GLASS_RANGE;
    }
  }

  getStats(): { buildings: number; infill: number; towers: number } {
    return { buildings: this.buildingCount - this.infillCount, infill: this.infillCount, towers: this.towerCount };
  }

  dispose(): void {
    this.houses.dispose();
    this.group.traverse((o) => {
      if (o instanceof THREE.Mesh || o instanceof THREE.Points) o.geometry.dispose();
    });
    this.materials.forEach((m) => m.dispose());
    this.beaconMat.dispose();
    this.namedAtlas.tex.dispose();
  }
}

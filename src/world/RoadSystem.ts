import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { RoadClass, RoadFeature, RoadsData, WaterData } from '../core/types';
import { HERO_DECKS, latLonToWorld } from '../core/geo';
import { Assets } from '../render/Assets';
import { NOISE_GLSL } from '../render/shaderPatches';
import { pointInRing, type TerrainSystem } from './TerrainSystem';

interface RoadSeg {
  x1: number;
  z1: number;
  x2: number;
  z2: number;
  y1: number;
  y2: number;
  halfWidth: number;
  walkWidth: number;
  yOff: number;
  isBridge: boolean;
  isHeroBridge: boolean;
  name: string;
  cls: RoadClass;
  road: RoadFeature;
}

export interface Placement {
  x: number;
  y: number;
  z: number;
  /** Local +Z faces this bearing */
  rotY: number;
}

export interface JunctionArm {
  /** Unit vector pointing away from the junction along the street */
  dx: number;
  dz: number;
  half: number;
  walk: number;
  cls: RoadClass;
  name: string;
  /** Traffic may arrive along this arm */
  inbound: boolean;
}

export interface Junction {
  x: number;
  z: number;
  arms: JunctionArm[];
}

/** Paving styles, continued from CLASS_ID in the road shader */
const TERRAZZO = 8, GRANITE = 9, CLAY = 10, CONCRETE = 11;
const KERB = 0.13;
const GRANITE_STREETS = /Bạch Đằng|Võ Nguyên Giáp|Trần Hưng Đạo|Nguyễn Văn Linh|Trần Phú|Như Nguyệt|Hoàng Sa|Trường Sa|2 Tháng 9|2 tháng 9|Lê Duẩn/;

const ROAD_Y_OFFSET: Record<RoadClass, number> = {
  footway: 0.12,
  service: 0.14,
  residential: 0.16,
  tertiary: 0.19,
  secondary: 0.22,
  runway: 0.36,
  primary: 0.25,
  trunk: 0.28,
  motorway: 0.32,
};

const ROAD_DEFAULT_WIDTH: Record<RoadClass, number> = {
  footway: 3.5,
  service: 4.5,
  residential: 6.5,
  tertiary: 8.5,
  secondary: 11.5,
  primary: 15.0,
  trunk: 19.0,
  motorway: 22.0,
  runway: 45.0,
};

const CLASS_ID: Record<RoadClass, number> = { footway: 0, service: 1, residential: 2, tertiary: 3, secondary: 4, primary: 5, trunk: 6, motorway: 6, runway: 7 };

interface RoadBucket {
  pos: number[];
  norm: number[];
  uv: number[];
  road: number[];
  idx: number[];
}

// Hero bridge exclusion zones (owned & handcrafted by @landmarks so we don't double-render decks!)
export const PAVEMENT: Partial<Record<RoadClass, number>> = { residential: 2.5, tertiary: 2.8, secondary: 3.4, primary: 3.4, trunk: 3.4 };

const HERO_BRIDGE_CENTERS: { nameKeys: string[]; x: number; z: number; rx: number; rz: number }[] = [
  { nameKeys: ['rồng', 'rong', 'dragon'], ...toXZ(16.06105, 108.2275), rx: 320, rz: 45 },
  { nameKeys: ['sông hàn', 'song han', 'han river'], ...toXZ(16.0721, 108.2271), rx: 270, rz: 40 },
  { nameKeys: ['trần thị lý', 'tran thi ly'], ...toXZ(16.0501, 108.229), rx: 370, rz: 45 },
  { nameKeys: ['thuận phước', 'thuan phuoc'], ...toXZ(16.0948, 108.2209), rx: 680, rz: 60 },
];

function toXZ(lat: number, lon: number): { x: number; z: number } {
  const [x, z] = latLonToWorld(lat, lon);
  return { x, z };
}

function isHeroBridgeRoad(road: RoadFeature): boolean {
  if (!road.bridge) return false;
  const lowName = (road.name || '').toLowerCase();

  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  let cx = 0;
  let cz = 0;
  for (const [px, pz] of road.points) {
    if (px < minX) minX = px;
    if (px > maxX) maxX = px;
    if (pz < minZ) minZ = pz;
    if (pz > maxZ) maxZ = pz;
    cx += px;
    cz += pz;
  }
  cx /= road.points.length;
  cz /= road.points.length;

  for (const hb of HERO_BRIDGE_CENTERS) {
    const insideBox = Math.abs(cx - hb.x) <= hb.rx && Math.abs(cz - hb.z) <= hb.rz;
    if (insideBox) return true;
    if (lowName && hb.nameKeys.some((k) => lowName.includes(k))) {
      // Confirm it is actually near the bridge center (not a distant approach avenue)
      if (Math.hypot(cx - hb.x, cz - hb.z) < hb.rx + 260) {
        return true;
      }
    }
  }
  return false;
}

/** The parts of a bridge road that lie beyond the ends of its modelled deck, as ordinary streets */
function approaches(road: RoadFeature): RoadFeature[] {
  const [mx, mz] = road.points[road.points.length >> 1];
  let deck = HERO_DECKS[0], best = Infinity;
  for (const d of HERO_DECKS) {
    const dist = Math.hypot(mx - (d[0] + d[2]) / 2, mz - (d[1] + d[3]) / 2);
    if (dist < best) [deck, best] = [d, dist];
  }
  const [x1, z1, x2, z2] = deck, len = Math.hypot(x2 - x1, z2 - z1);
  const along = (p: [number, number]) => ((p[0] - x1) * (x2 - x1) + (p[1] - z1) * (z2 - z1)) / len;
  const out: RoadFeature[] = [];
  // Reaches a little way under the deck so no seam of bare ground shows
  for (const [edge, sign] of [[4, -1], [len - 4, 1]]) {
    const pts: [number, number][] = [];
    road.points.forEach((p, i) => {
      const s = (along(p) - edge) * sign;
      if (i) {
        const q = road.points[i - 1], t = (along(q) - edge) * sign;
        if (s > 0 !== t > 0) pts.push([q[0] + ((p[0] - q[0]) * t) / (t - s), q[1] + ((p[1] - q[1]) * t) / (t - s)]);
      }
      if (s > 0) pts.push(p);
    });
    if (pts.length > 1 && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) > 6) out.push({ ...road, id: `${road.id}-end${sign}`, points: pts, bridge: false });
  }
  return out;
}

/** Subdivide polyline so long segments smoothly follow hills & bridge arches */
function samplePolyline(
  pts: [number, number][],
  maxStep: number
): { x: number; z: number; s: number; t: number }[] {
  const out: { x: number; z: number; s: number; t: number }[] = [];
  if (pts.length < 2) return out;
  let total = 0;
  out.push({ x: pts[0][0], z: pts[0][1], s: 0, t: 0 });
  for (let i = 1; i < pts.length; i++) {
    const [x0, z0] = pts[i - 1];
    const [x1, z1] = pts[i];
    const segLen = Math.hypot(x1 - x0, z1 - z0);
    if (segLen < 0.25) continue;
    const steps = Math.max(1, Math.ceil(segLen / maxStep));
    for (let k = 1; k <= steps; k++) {
      const f = k / steps;
      out.push({
        x: x0 + (x1 - x0) * f,
        z: z0 + (z1 - z0) * f,
        s: total + segLen * f,
        t: 0,
      });
    }
    total += segLen;
  }
  if (total > 0.001) {
    for (const p of out) p.t = p.s / total;
  }
  return out;
}

/** Asphalt, lane paint, zebra crossings, tyre wear and paving, resolved per pixel in metres */
function createRoadMaterial(): THREE.MeshStandardMaterial {
  const S = Assets.surfaces;
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { tAs: { value: S.asphalt.diff }, tAsN: { value: S.asphalt.nor }, tPv: { value: S.paving.diff }, tPvN: { value: S.paving.nor }, tCc: { value: S.concrete.diff } });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aR; varying vec3 vR; varying vec2 vU; varying vec3 vW;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvR = aR; vU = uv; vW = position;');
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vR; varying vec2 vU; varying vec3 vW; uniform sampler2D tAs, tAsN, tPv, tPvN, tCc; vec3 gN; float gRo;
        ${NOISE_GLSL}
        float ln(float x, float w) { float a = fwidth(x) * 0.8; return 1.0 - smoothstep(w * 0.5 - a * 0.2, w * 0.5 + a, abs(x)); }`
      )
      .replace(
        '#include <map_fragment>',
        `
        float hw = vR.x, jn = vR.y, cls = floor(vR.z + 0.5); vec2 p = vW.xz; float x = vU.x, s = vU.y;
        float dist = length(cameraPosition - vW), far = smoothstep(30.0, 260.0, dist);
        float mac = dnFbm(p * 0.035), mes = dnFbm(p * 0.4);
        vec3 as = mix(texture2D(tAs, p / 4.0).rgb, texture2D(tAs, p.yx / 23.0).rgb, 0.3 + 0.5 * far) / 0.061;
        vec3 alb = vec3(0.088, 0.088, 0.091) * as * mix(0.74, 1.22, mac) * (cls < 3.5 ? 1.18 : 1.0);
        gRo = mix(0.80, 0.92, mes); gN = vec3((texture2D(tAsN, p / 4.0).xy * 2.0 - 1.0) * (1.0 - far), 0.0);
        if (cls > 10.5) { // kerb stones, quay walls and slab edges
          vec2 q = vec2(s, vW.y); alb = vec3(0.40, 0.39, 0.37) * texture2D(tCc, q / 1.7).rgb / 0.085 * mix(0.7, 1.1, mes);
          float jt = ln(fract(s / 1.0) - 0.5, 0.018) * (1.0 - far); alb *= 1.0 - 0.6 * jt; alb *= mix(vec3(0.45, 0.47, 0.40), vec3(1.0), smoothstep(-0.2, 1.1, vW.y)); gN = vec3(0.0); gRo = 0.85;
        } else if (cls > 7.5 || cls < 0.5) { // sidewalks & footpaths, laid square to the kerb
          float aa = max(fwidth(x), fwidth(s)), fine = 1.0 - smoothstep(0.05, 0.3, aa), e = abs(x) - (hw - jn);
          vec3 pv = mix(texture2D(tCc, p / 2.2).rgb, vec3(0.085), 0.4 + 0.5 * far) / 0.085; vec2 t; vec3 tone;
          if (cls > 9.5) { // interlocking red and yellow clay blocks
            t = vec2(x / 0.22 + 0.25 * sin(s * 28.5) * fine, s / 0.11); t.x += 0.5 * mod(floor(t.y), 2.0);
            tone = mix(vec3(0.30, 0.115, 0.072), vec3(0.37, 0.235, 0.085), step(0.5, fract(s / 3.3)) * step(0.45, dnHash(floor(vec2(t.x, t.y * 0.5)))) * 0.8) * mix(1.0, mix(0.78, 1.15, dnHash(floor(t))), fine);
          } else if (cls > 8.5 || cls < 0.5) { // sawn granite, dark border course
            t = vec2(x / 0.4, s / 0.8); t.y += 0.5 * mod(floor(t.x), 2.0); float g = dnHash(floor(t));
            tone = mix(vec3(0.33, 0.315, 0.29), mix(vec3(0.27, 0.262, 0.25), vec3(0.385, 0.36, 0.325), g), fine); tone = mix(tone, vec3(0.13, 0.13, 0.135), (step(0.4, e) * step(e, 0.8) + step(0.92, fract(s / 9.6))) * step(cls, 9.4) * step(0.5, cls) * 0.85);
          } else { // terrazzo squares with terracotta bands
            t = vec2(x, s) / 0.4; vec2 c = floor(t); float b = max(step(mod(c.y, 9.0), 0.5), step(abs(e - 0.6), 0.2));
            tone = mix(vec3(0.355, 0.335, 0.295), vec3(0.285, 0.105, 0.07), b) * mix(1.0, mix(0.86, 1.1, dnHash(c)), fine);
          }
          vec2 gf = abs(fract(t) - 0.5); float gr = smoothstep(0.455, 0.49, max(gf.x, gf.y)) * fine; alb = tone * pv * mix(0.74, 1.1, mes) * (1.0 - 0.45 * gr); gRo = cls > 8.5 && cls < 9.5 ? 0.62 : 0.8; gN = vec3(0.0);
          if (cls > 7.5) { // tactile strip and granite kerb
            float tac = smoothstep(1.02, 1.04, e) * (1.0 - smoothstep(1.32, 1.34, e)) * step(2.6, jn) * step(cls, 9.5); float dots = 1.0 - smoothstep(0.3, 0.5, length(fract(vec2(x, s) / 0.06) - 0.5) * 1.6) * fine;
            alb = mix(alb, vec3(0.44, 0.29, 0.055) * (0.8 + 0.25 * dots), tac * 0.9);
            float kerb = 1.0 - smoothstep(0.20, 0.22, e); alb = mix(alb, vec3(0.44, 0.43, 0.405) * mix(0.78, 1.08, mes) * (1.0 - 0.6 * ln(fract(s) - 0.5, 0.018) * fine), kerb); }
        } else if (cls > 6.5) { // runway
          alb *= 1.5; float w = ln(x, 0.9) * step(fract(s / 50.0), 0.6) + ln(abs(x) - hw + 1.5, 0.9);
          alb = mix(alb, vec3(0.03), smoothstep(12.0, 2.0, abs(x)) * 0.4 * mes); alb = mix(alb, vec3(0.75), clamp(w, 0.0, 1.0) * mix(0.55, 0.95, mes));
        } else if (cls > 0.5) {
          // polished wheel tracks, oil line, resurfacing patches and sealed cracks
          float lanes = max(1.0, floor(hw / 3.2 + 0.3)), lw = hw / lanes; float lx = abs(fract(abs(x) / lw) - 0.5) * lw;
          float track = smoothstep(0.42, 0.0, abs(lx - 0.8)); alb *= 1.0 - 0.17 * track * (0.6 + mes * 0.6); gRo -= 0.14 * track;
          alb *= 1.0 - 0.25 * smoothstep(0.35, 0.0, lx) * mes;
          vec2 pc = floor(vec2(x / 2.7, s / 7.3)); float ph = dnHash(pc + hw); if (ph > 0.90) { vec2 f = fract(vec2(x / 2.7, s / 7.3)); float in1 = step(0.06, f.x) * step(f.x, 0.94) * step(0.04, f.y) * step(f.y, 0.94 - ph * 0.3); alb *= mix(1.0, 0.70, in1 * (1.0 - far * 0.6)); }
          float cr = abs(dnFbm(p * 0.33) - 0.5); alb *= 1.0 - 0.3 * smoothstep(0.0035, 0.0, cr) * (1.0 - far) * step(0.46, mac);
          alb = mix(alb, vec3(0.17, 0.155, 0.13), smoothstep(hw - 0.9, hw, abs(x)) * 0.45 * mes); // dusty gutters
          // paint
          float worn = smoothstep(0.20, 0.55, mes + 0.22), open = smoothstep(9.0, 11.0, jn); float wht = 0.0, yel = 0.0;
          if (cls > 2.5) {
            float dash = smoothstep(0.0, 0.04, fract(s / 9.0)) * (1.0 - smoothstep(0.42, 0.46, fract(s / 9.0)));
            if (cls > 3.5) { yel = max(ln(x - 0.14, 0.11), ln(x + 0.14, 0.11)) * open; } else wht = ln(x, 0.12) * dash * open;
            for (float i = 1.0; i < 4.0; i++) { if (i >= lanes) break; wht = max(wht, ln(abs(x) - lw * i, 0.13) * dash * open); }
            wht = max(wht, ln(abs(x) - hw + 0.35, 0.13) * open);
            float zone = smoothstep(4.6, 4.75, jn) * (1.0 - smoothstep(7.9, 8.05, jn)); float a = fwidth(x) ;
            float bar = smoothstep(0.0, 0.05 + a, 0.25 - abs(fract(x / 1.0) - 0.5)); wht = max(wht, zone * bar * step(abs(x), hw - 0.4) * step(3.5, cls));
            wht = max(wht, ln(jn - 9.3, 0.35) * step(3.5, cls));
          }
          alb = mix(alb, vec3(0.60, 0.60, 0.57), clamp(wht, 0.0, 1.0) * worn * 0.9); alb = mix(alb, vec3(0.62, 0.38, 0.05), clamp(yel, 0.0, 1.0) * worn * 0.9); gRo = mix(gRo, 0.55, max(wht, yel));
        } 
        diffuseColor.rgb = alb;`
          .replace('smoothstep(12.0, 2.0, abs(x))', '(1.0 - smoothstep(2.0, 12.0, abs(x)))')
          .replace('smoothstep(0.42, 0.0, abs(lx - 0.8))', '(1.0 - smoothstep(0.0, 0.42, abs(lx - 0.8)))')
          .replace('smoothstep(0.35, 0.0, lx)', '(1.0 - smoothstep(0.0, 0.35, lx))')
          .replace('smoothstep(0.0035, 0.0, cr)', '(1.0 - smoothstep(0.0, 0.0035, cr))')
      )
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = gRo;')
      .replace('#include <normal_fragment_maps>', 'normal = normalize(normal + (viewMatrix * vec4(gN.x, 0.0, -gN.y, 0.0)).xyz * 0.8);');
  };
  return mat;
}

export class RoadSystem {
  readonly group = new THREE.Group();
  private readonly spatialGrid = new Map<string, RoadSeg[]>();
  private readonly gridSize = 150;
  /** Fine 24 m grid of drivable carriageways, for trimming pavements and siting kerbside objects */
  private readonly asphalt = new Map<number, RoadSeg[]>();
  private readonly nearby: { mesh: THREE.Object3D; x: number; z: number; r: number }[] = [];
  private readonly decks = new Map<string, { x: number; z: number; r: number; y: number }[]>();
  /** Kerbside furniture sites, drawn by StreetProps */
  readonly lamps: Placement[] = [];
  readonly poles: Placement[] = [];
  readonly junctions: Junction[] = [];
  /** Han River esplanade edge, every 3 m, facing the water */
  readonly quay: (Placement & { width: number; s: number })[] = [];
  private readonly roadMat = createRoadMaterial();
  private readonly bulbMat = new THREE.MeshStandardMaterial({ color: '#dfe3e6', emissive: '#ffc27a', emissiveIntensity: 0, roughness: 0.3 });
  private readonly poolMat: THREE.MeshBasicMaterial;
  private poolMesh: THREE.InstancedMesh | null = null;
  private roadCount = 0;
  private lampCount = 0;

  constructor(scene: THREE.Scene, allRoads: RoadsData, private readonly terrain: TerrainSystem, water?: WaterData) {
    this.group.name = 'DaNangRoads';
    const roadsData: RoadsData = { ...allRoads, roads: [...allRoads.roads, ...allRoads.roads.filter(isHeroBridgeRoad).flatMap(approaches)] };
    const chunks = new Map<string, RoadBucket>();
    const parapet = { pos: [] as number[], norm: [] as number[], idx: [] as number[] };
    const lamps: (Placement & { reach: number })[] = [];
    const poles = this.poles;
    const spans: [Placement, Placement, number, number][] = [];

    // Node degree -> where streets actually meet, for crossings and stop lines
    const deg = new Map<string, number>();
    const key = (p: [number, number]) => `${Math.round(p[0] * 2)},${Math.round(p[1] * 2)}`;
    for (const r of roadsData.roads) {
      if (r.cls === 'footway' || r.cls === 'service' || r.cls === 'runway') continue;
      r.points.forEach((p, i) => deg.set(key(p), (deg.get(key(p)) ?? 0) + (i === 0 || i === r.points.length - 1 ? 1 : 2)));
    }
    this.findJunctions(roadsData, deg, key);
    const river = water?.polygons.find((p) => p.name === 'Sông Hàn');
    terrain.setStreets(roadsData, river?.outer ?? []);

    // Kerbs, wires and other fine detail live in small chunks that are switched off with distance
    const kerbs = new Map<string, RoadBucket>();
    const kerbFor = (x: number, z: number): RoadBucket => {
      const k = `${Math.floor(x / 260)},${Math.floor(z / 260)}`;
      let b = kerbs.get(k);
      if (!b) kerbs.set(k, (b = { pos: [], norm: [], uv: [], road: [], idx: [] }));
      return b;
    };
    const pavements: (() => void)[] = [];

    const bucketFor = (x: number, z: number): RoadBucket => {
      const k = `${Math.floor(x / 900)},${Math.floor(z / 900)}`;
      let b = chunks.get(k);
      if (!b) {
        b = { pos: [], norm: [], uv: [], road: [], idx: [] };
        chunks.set(k, b);
      }
      return b;
    };

    // Low classes first so major roads draw on top where they overlap
    const ordered = [...roadsData.roads].sort((a, b) => ROAD_Y_OFFSET[a.cls] - ROAD_Y_OFFSET[b.cls]);
    for (const road of ordered) {
      if (!road.points || road.points.length < 2) continue;
      const isHero = isHeroBridgeRoad(road);
      const cls = road.cls;
      const width = Math.max(2.4, road.width || ROAD_DEFAULT_WIDTH[cls] || 6.5);
      const halfW = width * 0.5;
      const yOff = ROAD_Y_OFFSET[cls] ?? 0.2;
      const isBridge = Boolean(road.bridge);
      const peak = isBridge ? Math.max(2.5, road.bridgeHeight || 5) : 0;
      const hill = terrain.getTerrainHeight(road.points[0][0], road.points[0][1]) > 18;
      const urban = !isBridge && !hill && (cls === 'residential' || cls === 'tertiary' || cls === 'secondary' || cls === 'primary' || cls === 'trunk');
      const walk = PAVEMENT[cls] ?? 0;
      const walkWidth = urban ? walk : 0;

      this.roadCount++;
      if (isHero) {
        this.indexRoad(road, terrain, yOff, 0, isBridge, true, peak);
        continue;
      }

      const pts = samplePolyline(road.points, isBridge ? 12 : hill ? 7 : cls === 'runway' ? 35 : 12);
      if (pts.length < 2) {
        this.indexRoad(road, terrain, yOff, walkWidth, isBridge, false, peak);
        continue;
      }

      const junctions: number[] = [];
      let acc = 0;
      road.points.forEach((p, i) => {
        if (i) acc += Math.hypot(p[0] - road.points[i - 1][0], p[1] - road.points[i - 1][1]);
        if ((deg.get(key(p)) ?? 0) >= 3) junctions.push(acc);
      });

      const ys = pts.map((pt) => {
        const th = terrain.getTerrainHeight(pt.x, pt.z);
        if (isBridge) return Math.max(th + yOff, Math.sin(pt.t * Math.PI) * peak + 0.5);
        return Math.max(0.2, th) + yOff + (th > 18 ? 0.42 : 0);
      });
      this.indexSampledRoad(road, pts, ys, halfW, yOff, walkWidth, isBridge, false);
      const b = bucketFor(pts[0].x, pts[0].z);
      const ribbon = (half: number, dy: number, id: number, second: ((s: number) => number) | number) => {
        const v0 = b.pos.length / 3;
        for (let i = 0; i < pts.length; i++) {
          const pr = pts[Math.max(0, i - 1)], nx = pts[Math.min(pts.length - 1, i + 1)];
          const l = Math.hypot(nx.x - pr.x, nx.z - pr.z) || 1;
          const px = -(nx.z - pr.z) / l, pz = (nx.x - pr.x) / l;
          const g = typeof second === 'number' ? second : second(pts[i].s);
          for (const sd of [-1, 1]) {
            const X = pts[i].x + px * sd * half, Z = pts[i].z + pz * sd * half;
            // Bank with the ground so wide ribbons never sink into cross slopes
            const Y = isBridge ? ys[i] + dy : Math.max(ys[i] + dy, Math.max(0.2, terrain.getTerrainHeight(X, Z)) + yOff + dy);
            b.pos.push(X, Y, Z);
            b.norm.push(0, 1, 0);
            b.uv.push(sd * half, pts[i].s);
            b.road.push(half, g, id);
          }
          if (i < pts.length - 1) {
            const a = v0 + i * 2;
            b.idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
          }
        }
      };
      if (urban) {
        const style = GRANITE_STREETS.test(road.name ?? '') ? GRANITE : hashName(road.name || road.id) % 3 === 0 ? CLAY : TERRAZZO;
        pavements.push(() => this.pave(b, kerbFor, road, pts, ys, halfW, walk, yOff, style));
      }
      ribbon(halfW, 0, CLASS_ID[cls], (s) => junctions.reduce((m, j) => Math.min(m, Math.abs(s - j)), 99));

      if (isBridge) {
        for (let i = 0; i < pts.length - 1; i++) {
          const p = pts[i], q = pts[i + 1];
          const l = Math.hypot(q.x - p.x, q.z - p.z) || 1;
          const nx = -(q.z - p.z) / l, nz = (q.x - p.x) / l;
          for (const sd of [-1, 1]) {
            for (const [o, dir] of [[halfW, 1], [halfW - 0.25, -1]]) {
              const v = parapet.pos.length / 3;
              parapet.pos.push(p.x + nx * sd * o, ys[i] - 0.8, p.z + nz * sd * o, q.x + nx * sd * o, ys[i + 1] - 0.8, q.z + nz * sd * o, p.x + nx * sd * o, ys[i] + 0.95, p.z + nz * sd * o, q.x + nx * sd * o, ys[i + 1] + 0.95, q.z + nz * sd * o);
              for (let k = 0; k < 4; k++) parapet.norm.push(nx * sd * dir, 0, nz * sd * dir);
              parapet.idx.push(v, v + 1, v + 2, v + 2, v + 1, v + 3);
            }
          }
        }
      }

      // Boulevard lamps / neighbourhood power poles
      if (isBridge || hill || cls === 'runway' || cls === 'footway' || cls === 'service') continue;
      const boulevard = cls === 'trunk' || cls === 'primary' || cls === 'secondary';
      const spacing = boulevard ? 38 : 34;
      const nearCore = Math.hypot(pts[0].x - 300, pts[0].z) < 4200;
      if (!nearCore) continue;
      let next = 14, count = 0;
      let last: Placement | null = null;
      for (let i = 1; i < pts.length; i++) {
        const p0 = pts[i - 1], p1 = pts[i];
        while (next <= p1.s) {
          const f = (next - p0.s) / Math.max(0.01, p1.s - p0.s);
          const l = Math.hypot(p1.x - p0.x, p1.z - p0.z) || 1;
          const nx = -(p1.z - p0.z) / l, nz = (p1.x - p0.x) / l;
          const sd = boulevard ? (count % 2 ? 1 : -1) : 1;
          const off = halfW + 0.5;
          const x = p0.x + (p1.x - p0.x) * f + nx * sd * off, z = p0.z + (p1.z - p0.z) * f + nz * sd * off;
          const g = terrain.getTerrainHeight(x, z);
          if (g > 0.3) {
            const rotY = Math.atan2(-nx * sd, -nz * sd);
            if (boulevard) {
              if (lamps.length < 2600 && !this.onAsphalt(x, z, 0.3, road)) lamps.push({ x, y: Math.max(0.2, g) + yOff, z, rotY, reach: 1 });
            } else if (poles.length < 2600) {
              const y = Math.max(0.2, g);
              if (this.onAsphalt(x, z, 0.2, road)) {
                last = null;
                count++;
                next += spacing;
                continue;
              }
              const here = { x, y: y + yOff + KERB, z, rotY };
              poles.push(here);
              if (count % 2 === 0 && lamps.length < 2600) lamps.push({ x, y: y - 1.4, z, rotY, reach: 0.72 });
              if (last && Math.hypot(last.x - x, last.z - z) < 60) spans.push([last, here, nx * sd, nz * sd]);
              last = here;
            }
          } else last = null;
          count++;
          next += spacing;
        }
      }
    }

    for (const f of pavements) f();
    if (river) this.buildQuay(river.outer, bucketFor, kerbFor);

    const toGeometry = (b: RoadBucket): THREE.BufferGeometry => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(b.norm, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
      g.setAttribute('aR', new THREE.Float32BufferAttribute(b.road, 3));
      g.setIndex(b.idx);
      return g;
    };
    for (const [k, b] of kerbs) {
      const m = new THREE.Mesh(toGeometry(b), this.roadMat), [cx, cz] = k.split(',').map(Number);
      m.receiveShadow = true;
      m.name = 'Kerbs';
      m.userData.keepSeparate = true;
      this.nearby.push({ mesh: m, x: (cx + 0.5) * 260, z: (cz + 0.5) * 260, r: 420 });
      m.renderOrder = 0.6; this.group.add(m);
    }
    for (const b of chunks.values()) {
      const m = new THREE.Mesh(toGeometry(b), this.roadMat);
      m.receiveShadow = true;
      m.name = 'Roads';
      m.renderOrder = 0.6; this.group.add(m);
    }

    if (parapet.idx.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(parapet.pos, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(parapet.norm, 3));
      g.setIndex(parapet.idx);
      const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: '#a7a49c', roughness: 0.9, side: THREE.DoubleSide }));
      m.castShadow = m.receiveShadow = true;
      m.name = 'BridgeParapets';
      this.group.add(m);
    }

    this.poolMat = new THREE.MeshBasicMaterial({ map: lightPoolTexture(), color: 0x000000, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -8, polygonOffsetUnits: -8, fog: false });
    this.buildLamps(lamps);
    this.buildWires(spans);
    scene.add(this.group);
  }

  private findJunctions(data: RoadsData, deg: Map<string, number>, key: (p: [number, number]) => string): void {
    const at = new Map<string, Junction>();
    for (const r of data.roads) {
      const walk = PAVEMENT[r.cls];
      if (!walk || r.bridge) continue;
      r.points.forEach((p, i) => {
        const k = key(p);
        if ((deg.get(k) ?? 0) < 3) return;
        let j = at.get(k);
        if (!j) at.set(k, (j = { x: p[0], z: p[1], arms: [] }));
        for (const o of [-1, 1]) {
          const q = r.points[i + o];
          if (!q) continue;
          const L = Math.hypot(q[0] - p[0], q[1] - p[1]);
          if (L > 1) j.arms.push({ dx: (q[0] - p[0]) / L, dz: (q[1] - p[1]) / L, half: (r.width || 7) / 2, walk, cls: r.cls, name: r.name?.trim() ?? '', inbound: !r.oneway || o < 0 });
        }
      });
    }
    this.junctions.push(...[...at.values()].filter((j) => j.arms.length > 2));
  }

  /** Is the point on (or within `margin` of) any carriageway other than `except`? */
  onAsphalt(x: number, z: number, margin = 0, except?: RoadFeature): boolean {
    const l = this.asphalt.get(Math.floor(x / 24) * 4096 + Math.floor(z / 24));
    if (!l) return false;
    for (const g of l) {
      if (g.road === except) continue;
      const dx = g.x2 - g.x1, dz = g.z2 - g.z1, l2 = dx * dx + dz * dz;
      const t = l2 > 0.001 ? Math.max(0, Math.min(1, ((x - g.x1) * dx + (z - g.z1) * dz) / l2)) : 0;
      const w = g.halfWidth + margin, ex = x - g.x1 - t * dx, ez = z - g.z1 - t * dz;
      if (ex * ex + ez * ez < w * w) return true;
    }
    return false;
  }

  /** Orients a quad so it faces `n`, whatever order its corners come in */
  private static quad(b: RoadBucket, c: number[][], n: number[], uv: number[][], road: [number, number, number]): void {
    const v = b.pos.length / 3, [p, q, r] = c;
    const ux = q[0] - p[0], uy = q[1] - p[1], uz = q[2] - p[2], wx = r[0] - p[0], wy = r[1] - p[1], wz = r[2] - p[2];
    const face = (uy * wz - uz * wy) * n[0] + (uz * wx - ux * wz) * n[1] + (ux * wy - uy * wx) * n[2];
    c.forEach((k, i) => {
      b.pos.push(k[0], k[1], k[2]);
      b.norm.push(n[0], n[1], n[2]);
      b.uv.push(uv[i][0], uv[i][1]);
      b.road.push(...road);
    });
    if (face > 0) b.idx.push(v, v + 1, v + 2, v, v + 2, v + 3);
    else b.idx.push(v, v + 2, v + 1, v, v + 3, v + 2);
  }

  /** Raised pavements, trimmed (at the true skew) wherever another carriageway crosses, with kerb faces and returns */
  private pave(b: RoadBucket, kerbFor: (x: number, z: number) => RoadBucket, road: RoadFeature, pts: { x: number; z: number; s: number }[], ys: number[], half: number, walk: number, yOff: number, style: number): void {
    const n = pts.length, total = pts[n - 1].s, id: [number, number, number] = [half + walk, walk, style], kid: [number, number, number] = [half, walk, CONCRETE];
    const nx: number[] = [], nz: number[] = [];
    for (let i = 0; i < n; i++) {
      const p = pts[Math.max(0, i - 1)], q = pts[Math.min(n - 1, i + 1)], l = Math.hypot(q.x - p.x, q.z - p.z) || 1;
      nx.push(-(q.z - p.z) / l);
      nz.push((q.x - p.x) / l);
    }
    let seg = 0;
    const at = (s: number, off: number): [number, number, number] => {
      while (seg < n - 2 && pts[seg + 1].s < s) seg++;
      while (seg > 0 && pts[seg].s > s) seg--;
      const f = THREE.MathUtils.clamp((s - pts[seg].s) / Math.max(0.01, pts[seg + 1].s - pts[seg].s), 0, 1);
      const x = pts[seg].x + (pts[seg + 1].x - pts[seg].x) * f + (nx[seg] + (nx[seg + 1] - nx[seg]) * f) * off;
      const z = pts[seg].z + (pts[seg + 1].z - pts[seg].z) * f + (nz[seg] + (nz[seg + 1] - nz[seg]) * f) * off;
      return [x, ys[seg] + (ys[seg + 1] - ys[seg]) * f, z];
    };
    const blocked = (s: number, off: number) => {
      const p = at(s, off);
      return this.onAsphalt(p[0], p[2], 0, road);
    };
    /** Kerb line of the crossing street between a clear and a blocked chainage */
    const trim = (clear: number, hit: number, off: number) => {
      for (let i = 0; i < 6; i++) {
        const m = (clear + hit) / 2;
        if (blocked(m, off)) hit = m;
        else clear = m;
      }
      return clear;
    };
    for (const sd of [-1, 1]) {
      const inn = sd * half, out = sd * (half + walk), mid = sd * (half + walk / 2), step = 3;
      let from = -1, prev = 0;
      const emit = (s0: number, s1: number, cut0: boolean, cut1: boolean) => {
        if (s1 - s0 < 0.8) return;
        const skew = (s: number, dir: number, off: number, cut: boolean) => {
          if (!cut) return s;
          const a = THREE.MathUtils.clamp(s - dir * walk * 1.2, s0, s1), c = THREE.MathUtils.clamp(s + dir * walk * 1.2, 0, total);
          return blocked(a, off) ? a : blocked(c, off) ? trim(a, c, off) : c;
        };
        const rows: [number, number][] = [[skew(s0, -1, inn, cut0), skew(s0, -1, out, cut0)]];
        for (const p of pts) if (p.s > s0 + walk * 1.3 && p.s < s1 - walk * 1.3) rows.push([p.s, p.s]);
        rows.push([skew(s1, 1, inn, cut1), skew(s1, 1, out, cut1)]);
        const lift = (p: [number, number, number]) => {
          p[1] = Math.max(p[1], Math.max(0.2, this.terrain.getTerrainHeight(p[0], p[2])) + yOff) + KERB;
          return p;
        };
        const I = rows.map((r) => lift(at(r[0], inn))), O = rows.map((r) => lift(at(r[1], out)));
        for (let i = 0; i < rows.length; i++) {
          const down = (p: number[], d: number) => [p[0], p[1] - d, p[2]];
          if (i) {
            RoadSystem.quad(b, [I[i - 1], O[i - 1], O[i], I[i]], [0, 1, 0], [[inn, rows[i - 1][0]], [out, rows[i - 1][1]], [out, rows[i][1]], [inn, rows[i][0]]], id);
            const k = kerbFor(I[i][0], I[i][2]), l = Math.hypot(I[i][0] - I[i - 1][0], I[i][2] - I[i - 1][2]) || 1;
            const fx = (I[i][2] - I[i - 1][2]) / l * sd, fz = -(I[i][0] - I[i - 1][0]) / l * sd;
            const u0 = rows[i - 1][0], u1 = rows[i][0];
            RoadSystem.quad(k, [I[i - 1], I[i], down(I[i], KERB + 0.06), down(I[i - 1], KERB + 0.06)], [fx, 0, fz], [[0, u0], [0, u1], [0, u1], [0, u0]], kid);
            RoadSystem.quad(k, [O[i - 1], O[i], down(O[i], 0.7), down(O[i - 1], 0.7)], [-fx, 0, -fz], [[0, u0], [0, u1], [0, u1], [0, u0]], kid);
          }
          if ((i === 0 && cut0) || (i === rows.length - 1 && cut1)) {
            const l = Math.hypot(O[i][0] - I[i][0], O[i][2] - I[i][2]) || 1, e = i === 0 ? -sd : sd;
            RoadSystem.quad(kerbFor(I[i][0], I[i][2]), [I[i], O[i], down(O[i], KERB + 0.06), down(I[i], KERB + 0.06)], [((O[i][2] - I[i][2]) / l) * e, 0, (-(O[i][0] - I[i][0]) / l) * e], [[0, 0], [0, walk], [0, walk], [0, 0]], kid);
          }
        }
      };
      let cut = false;
      for (let s = 0; ; s = Math.min(total, s + step)) {
        const hit = blocked(s, mid);
        if (hit && from >= 0) {
          emit(from, trim(prev, s, mid), cut, true);
          from = -1;
        } else if (!hit && from < 0) {
          cut = s > 0;
          from = cut ? trim(s, prev, mid) : 0;
        }
        prev = s;
        if (s >= total) break;
      }
      if (from >= 0) emit(from, total, cut, false);
    }
  }

  /** Granite Han River esplanade: a level deck on a quay wall following the mapped bank */
  private buildQuay(ring: [number, number][], bucketFor: (x: number, z: number) => RoadBucket, kerbFor: (x: number, z: number) => RoadBucket): void {
    const inside = (x: number, z: number) => pointInRing(x, z, ring);
    let area = 0;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) area += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
    const turn = area > 0 ? 1 : -1;
    const line: { x: number; z: number }[] = [];
    let carry = 0;
    for (let i = 0; i < ring.length; i++) {
      const [ax, az] = ring[i], [bx, bz] = ring[(i + 1) % ring.length], L = Math.hypot(bx - ax, bz - az);
      for (; carry < L; carry += 3) line.push({ x: ax + ((bx - ax) * carry) / L, z: az + ((bz - az) * carry) / L });
      carry -= L;
    }
    const n = line.length, smooth = line.map((_, i) => {
      let x = 0, z = 0;
      for (let k = -4; k <= 4; k++) {
        const p = line[(i + k + n) % n];
        x += p.x / 9;
        z += p.z / 9;
      }
      return { x, z };
    });
    interface Row { x: number; z: number; nx: number; nz: number; w: number; y: number }
    const rows: (Row | null)[] = smooth.map((p, i) => {
      if (p.x < -760 || p.x > 1150 || p.z < -3250 || p.z > 2650) return null;
      const a = smooth[(i + n - 2) % n], c = smooth[(i + 2) % n], l = Math.hypot(c.x - a.x, c.z - a.z);
      if (l < 6) return null;
      const nx = (-(c.z - a.z) / l) * -turn, nz = ((c.x - a.x) / l) * -turn;
      if (inside(p.x + nx * 6, p.z + nz * 6)) return null;
      let w = 0;
      for (const t of [2.5, 4, 5.5, 7, 8.5]) {
        const x = p.x + nx * t, z = p.z + nz * t;
        if (this.isOnRoad(x, z, 0.4) || inside(x, z)) break;
        w = t;
      }
      if (w < 4) return null;
      let y = 1.7;
      for (let t = 0; t <= w + 1; t += 2) y = Math.max(y, this.terrain.getTerrainHeight(p.x + nx * t, p.z + nz * t) + 0.18);
      return y > 6 ? null : { x: p.x, z: p.z, nx, nz, w, y };
    });
    // Level the deck with gentle ramps and open/close its width gradually
    for (let k = 0; k < 14; k++) for (let i = 0; i < n; i++) {
      const r = rows[i], a = rows[(i + n - 1) % n], c = rows[(i + 1) % n];
      if (r && a && c) {
        r.y = Math.max(r.y, (a.y + c.y) / 2);
        r.w = Math.min(r.w, (a.w + c.w) / 2 + 0.4);
      }
    }
    // Drop stubs too short to read as a promenade
    for (let i = 0; i < n; i++) {
      if (!rows[i] || rows[(i + n - 1) % n]) continue;
      let len = 0;
      while (len < n && rows[(i + len) % n]) len++;
      if (len < 36) for (let k = 0; k < len; k++) rows[(i + k) % n] = null;
    }
    const down = (p: number[], y: number) => [p[0], y, p[2]];
    for (let i = 0; i < n; i++) {
      const r = rows[i], q = rows[(i + 1) % n];
      if (!r || !q) continue;
      const s = i * 3, b = bucketFor(r.x, r.z), k = kerbFor(r.x, r.z);
      const A = [r.x, r.y, r.z], B = [q.x, q.y, q.z], C = [q.x + q.nx * q.w, q.y, q.z + q.nz * q.w], D = [r.x + r.nx * r.w, r.y, r.z + r.nz * r.w];
      RoadSystem.quad(b, [A, B, C, D], [0, 1, 0], [[0, s], [0, s + 3], [q.w, s + 3], [r.w, s]], [0, 0, GRANITE]);
      RoadSystem.quad(b, [A, B, down(B, -2), down(A, -2)], [-r.nx, 0, -r.nz], [[0, s], [0, s + 3], [0, s + 3], [0, s]], [0, 0, CONCRETE]);
      RoadSystem.quad(k, [D, C, down(C, C[1] - 1.6), down(D, D[1] - 1.6)], [r.nx, 0, r.nz], [[0, s], [0, s + 3], [0, s + 3], [0, s]], [0, 0, CONCRETE]);
      this.quay.push({ x: r.x, y: r.y, z: r.z, rotY: Math.atan2(-r.nx, -r.nz), width: r.w, s });
      const cx = r.x + (r.nx * r.w) / 2, cz = r.z + (r.nz * r.w) / 2, key = `${Math.floor(cx / 30)},${Math.floor(cz / 30)}`, l = this.decks.get(key);
      const d = { x: cx, z: cz, r: r.w / 2 + 0.4, y: r.y };
      if (l) l.push(d);
      else this.decks.set(key, [d]);
    }
  }

  private readonly deckNear = new Set<string>();
  private readonly deckArea = new Set<number>();

  private deckHeightAt(x: number, z: number): number {
    let y = -Infinity;
    const gx = Math.floor(x / 30), gz = Math.floor(z / 30);
    // Called hundreds of times a frame, nearly always nowhere near a deck
    if (this.deckNear.size !== this.decks.size) {
      this.deckNear.clear();
      this.deckArea.clear();
      for (const k of this.decks.keys()) {
        const [a, b] = k.split(',').map(Number);
        this.deckNear.add(k);
        for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) this.deckArea.add((a + i) * 65536 + b + j);
      }
    }
    if (!this.deckArea.has(gx * 65536 + gz)) return y;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      const l = this.decks.get(`${gx + i},${gz + j}`);
      if (l) for (const d of l) if ((x - d.x) ** 2 + (z - d.z) ** 2 < d.r * d.r) y = Math.max(y, d.y);
    }
    return y;
  }

  /** Switches off kerbs, wires and other sub-pixel detail beyond its useful range */
  setViewer(x: number, z: number): void {
    for (const c of this.nearby) c.mesh.visible = Math.hypot(c.x - x, c.z - z) < c.r;
  }

  /** Thick sagging telecom bundles as crossed ribbons, thin power lines as line segments */
  private buildWires(spans: [Placement, Placement, number, number][]): void {
    const cells = new Map<string, { line: number[]; pos: number[]; idx: number[] }>();
    const thick = [[6.95, 0.12, 0.8, 0.055], [6.7, 0.2, 1.15, 0.04], [6.45, 0.05, 1.45, 0.028]];
    const thin = [[8.75, -0.85, 0.5], [8.75, 0, 0.55], [8.75, 0.85, 0.45], [7.2, 0.3, 0.7], [6.2, 0.25, 1.7]];
    for (const [a, b, nx, nz] of spans) {
      const k = `${Math.floor(a.x / 220)},${Math.floor(a.z / 220)}`;
      let c = cells.get(k);
      if (!c) cells.set(k, (c = { line: [], pos: [], idx: [] }));
      const pt = (t: number, h: number, o: number, sag: number) => [a.x + (b.x - a.x) * t + nx * o, a.y + (b.y - a.y) * t + h - sag * 4 * t * (1 - t), a.z + (b.z - a.z) * t + nz * o];
      for (const [h, o, sag] of thin) for (let i = 0; i < 6; i++) c.line.push(...pt(i / 6, h, o, sag), ...pt((i + 1) / 6, h, o, sag));
      for (const [h, o, sag, w] of thick) for (const flat of [0, 1]) for (let i = 0; i <= 6; i++) {
        const p = pt(i / 6, h, o, sag), v = c.pos.length / 3;
        for (const e of [-w, w]) c.pos.push(p[0] + (flat ? nx * e : 0), p[1] + (flat ? 0 : e), p[2] + (flat ? nz * e : 0));
        if (i) c.idx.push(v - 2, v - 1, v, v - 1, v + 1, v);
      }
    }
    const lm = new THREE.LineBasicMaterial({ color: 0x0b0b0c, transparent: true, opacity: 0.8, depthWrite: false });
    // A 1 px line is far too thick for a distant cable: fade by coverage instead
    lm.onBeforeCompile = (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace('#include <fog_fragment>', '#include <fog_fragment>\ngl_FragColor.a *= clamp(16.0 / length(vFogWorld), 0.0, 1.0) * (1.0 - smoothstep(90.0, 170.0, length(vFogWorld)));');
    };
    const cm = new THREE.MeshBasicMaterial({ color: 0x0d0d0e, side: THREE.DoubleSide });
    for (const [k, c] of cells) {
      const [cx, cz] = k.split(',').map(Number), g = new THREE.BufferGeometry(), t = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(c.line, 3));
      t.setAttribute('position', new THREE.Float32BufferAttribute(c.pos, 3));
      t.setIndex(c.idx);
      for (const m of [new THREE.LineSegments(g, lm), new THREE.Mesh(t, cm)]) {
        m.name = 'PowerLines';
        m.userData.keepSeparate = true;
        this.nearby.push({ mesh: m, x: (cx + 0.5) * 220, z: (cz + 0.5) * 220, r: 320 });
        this.group.add(m);
      }
    }
  }

  private instances(geo: THREE.BufferGeometry, mat: THREE.Material, items: { x: number; y: number; z: number; rotY: number; reach?: number }[], shadow: boolean, name: string): void {
    const cells = new Map<string, typeof items>();
    for (const it of items) {
      const k = `${Math.floor(it.x / 1100)},${Math.floor(it.z / 1100)}`;
      const l = cells.get(k);
      if (l) l.push(it);
      else cells.set(k, [it]);
    }
    const d = new THREE.Object3D();
    for (const l of cells.values()) {
      const m = new THREE.InstancedMesh(geo, mat, l.length);
      l.forEach((t, i) => {
        d.position.set(t.x, t.y, t.z);
        d.rotation.set(0, t.rotY, 0);
        d.updateMatrix();
        m.setMatrixAt(i, d.matrix);
      });
      m.castShadow = shadow;
      m.computeBoundingSphere();
      m.name = name;
      this.group.add(m);
    }
  }

  private buildLamps(lamps: { x: number; y: number; z: number; rotY: number; reach: number }[]): void {
    if (!lamps.length) return;
    this.lampCount = lamps.length;
    this.lamps.push(...lamps.filter((l) => l.reach === 1));
    const bulb = new THREE.PlaneGeometry(0.24, 0.72).rotateX(Math.PI / 2 - 0.12).translate(0, 8.86, 2.6);
    this.instances(bulb, this.bulbMat, lamps, false, 'LampBulbs');
    // Esplanade lanterns: same spacing as FoliageSystem.furnishQuay
    const lanterns = this.quay.filter((q, i) => i % 7 === 0 && q.width >= 5).map((q) => ({ x: q.x - Math.sin(q.rotY) * 1.1, y: q.y, z: q.z - Math.cos(q.rotY) * 1.1, rotY: q.rotY + Math.PI / 2 }));
    const globes = mergeGeometries([-0.55, 0.55].map((x) => new THREE.SphereGeometry(0.21, 8, 5).translate(x, 4.2, 0)))!;
    if (lanterns.length) this.instances(globes, this.bulbMat, lanterns, false, 'LanternGlobes');

    const pool = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this.poolMesh = new THREE.InstancedMesh(pool, this.poolMat, lamps.length + lanterns.length);
    const d = new THREE.Object3D();
    lamps.forEach((l, i) => {
      const y = l.reach === 1 ? l.y : l.y + 1.4;
      d.position.set(l.x + Math.sin(l.rotY) * 3, y + 0.62, l.z + Math.cos(l.rotY) * 3);
      d.scale.setScalar(27 * l.reach);
      d.updateMatrix();
      this.poolMesh!.setMatrixAt(i, d.matrix);
    });
    lanterns.forEach((l, i) => {
      // Centred inland of the railing so the light stays on the paving
      d.position.set(l.x + Math.cos(l.rotY) * 2.5, l.y + 0.25, l.z - Math.sin(l.rotY) * 2.5);
      d.scale.setScalar(12);
      d.updateMatrix();
      this.poolMesh!.setMatrixAt(lamps.length + i, d.matrix);
    });
    this.poolMesh.frustumCulled = false;
    this.poolMesh.visible = false;
    this.poolMesh.renderOrder = 3;
    this.group.add(this.poolMesh);
  }

  private pushSeg(seg: RoadSeg): void {
    if (!seg.isBridge && PAVEMENT[seg.cls]) {
      const w = seg.halfWidth + 1;
      for (let gx = Math.floor((Math.min(seg.x1, seg.x2) - w) / 24); gx <= Math.floor((Math.max(seg.x1, seg.x2) + w) / 24); gx++)
        for (let gz = Math.floor((Math.min(seg.z1, seg.z2) - w) / 24); gz <= Math.floor((Math.max(seg.z1, seg.z2) + w) / 24); gz++) {
          const l = this.asphalt.get(gx * 4096 + gz);
          if (l) l.push(seg);
          else this.asphalt.set(gx * 4096 + gz, [seg]);
        }
    }
    const gx0 = Math.floor(Math.min(seg.x1, seg.x2) / this.gridSize);
    const gx1 = Math.floor(Math.max(seg.x1, seg.x2) / this.gridSize);
    const gz0 = Math.floor(Math.min(seg.z1, seg.z2) / this.gridSize);
    const gz1 = Math.floor(Math.max(seg.z1, seg.z2) / this.gridSize);
    for (let gx = gx0; gx <= gx1; gx++) {
      for (let gz = gz0; gz <= gz1; gz++) {
        const key = `${gx},${gz}`;
        let list = this.spatialGrid.get(key);
        if (!list) {
          list = [];
          this.spatialGrid.set(key, list);
        }
        list.push(seg);
      }
    }
  }

  private indexRoad(
    road: RoadFeature,
    terrain: TerrainSystem,
    yOff: number,
    walkWidth: number,
    isBridge: boolean,
    isHeroBridge: boolean,
    peak: number
  ): void {
    const name = road.name?.trim() || '';
    const halfWidth = Math.max(1.2, (road.width || ROAD_DEFAULT_WIDTH[road.cls] || 6.5) * 0.5);
    const n = road.points.length;
    for (let i = 1; i < n; i++) {
      const [x1, z1] = road.points[i - 1];
      const [x2, z2] = road.points[i];
      const th1 = terrain.getTerrainHeight(x1, z1);
      const th2 = terrain.getTerrainHeight(x2, z2);
      const y1 = isBridge
        ? Math.max(th1 + yOff, Math.sin(((i - 1) / (n - 1)) * Math.PI) * peak + 0.5)
        : Math.max(0.2, th1) + yOff + (th1 > 18 ? 0.42 : 0);
      const y2 = isBridge
        ? Math.max(th2 + yOff, Math.sin((i / (n - 1)) * Math.PI) * peak + 0.5)
        : Math.max(0.2, th2) + yOff + (th2 > 18 ? 0.42 : 0);
      this.pushSeg({ x1, z1, x2, z2, y1, y2, halfWidth, walkWidth, yOff, isBridge, isHeroBridge, name, cls: road.cls, road });
    }
  }

  private indexSampledRoad(
    road: RoadFeature,
    pts: { x: number; z: number }[],
    ys: number[],
    halfWidth: number,
    yOff: number,
    walkWidth: number,
    isBridge: boolean,
    isHeroBridge: boolean
  ): void {
    const name = road.name?.trim() || '';
    for (let i = 1; i < pts.length; i++) {
      this.pushSeg({
        x1: pts[i - 1].x,
        z1: pts[i - 1].z,
        x2: pts[i].x,
        z2: pts[i].z,
        y1: ys[i - 1],
        y2: ys[i],
        halfWidth,
        walkWidth,
        yOff,
        isBridge,
        isHeroBridge,
        name,
        cls: road.cls,
        road,
      });
    }
  }

  /**
   * Returns the rendered top-of-asphalt or top-of-sidewalk height at (x, z), or -Infinity if not
   * on a non-hero road. O(1) cell lookup against the existing 150m spatial grid.
   */
  getRoadHeight(x: number, z: number, baseTerrainY: number, fromY = Infinity): number {
    const gx = Math.floor(x / this.gridSize);
    const gz = Math.floor(z / this.gridSize);
    const list = this.spatialGrid.get(`${gx},${gz}`);
    let best = this.deckHeightAt(x, z);
    if (!list) return best;
    let walkTop = -Infinity, capTop = -Infinity, onSpan = false;
    const terrainClamp = Math.max(0.2, baseTerrainY);
    const hillBoost = baseTerrainY > 18 ? 0.42 : 0;

    for (let i = 0; i < list.length; i++) {
      const seg = list[i];
      if (seg.isHeroBridge) continue;
      const dx = seg.x2 - seg.x1;
      const dz = seg.z2 - seg.z1;
      const l2 = dx * dx + dz * dz;
      const along = l2 > 0.001 ? ((x - seg.x1) * dx + (z - seg.z1) * dz) / l2 : 0;
      const t = Math.max(0, Math.min(1, along));
      const px = seg.x1 + t * dx;
      const pz = seg.z1 + t * dz;
      const d = Math.sqrt((x - px) ** 2 + (z - pz) ** 2);
      if (d > seg.halfWidth + seg.walkWidth) continue;

      const centerY = seg.y1 + (seg.y2 - seg.y1) * t;
      const roadTop = seg.isBridge
        ? centerY
        : Math.max(centerY, terrainClamp + seg.yOff + hillBoost);

      if (seg.isBridge && fromY < roadTop - 2.5) continue;

      if (d <= seg.halfWidth) {
        // Beyond a segment's end its height is only a guess for the outside of bends: on a slope it would make steps
        if (along !== t) capTop = Math.max(capTop, roadTop);
        else {
          onSpan = true;
          if (roadTop > best) best = roadTop;
        }
      } else if (roadTop + KERB > best) walkTop = Math.max(walkTop, roadTop + KERB);
    }
    if (!onSpan && capTop > best) best = capTop;
    // Pavements stop at the kerb of whatever carriageway crosses them
    if (walkTop > best && !this.onAsphalt(x, z)) best = walkTop;
    return best;
  }

  /** Returns true if point (x, z) lies inside or within `margin` of a drivable road */
  isOnRoad(x: number, z: number, margin = 2.5): boolean {
    const gx = Math.floor(x / this.gridSize);
    const gz = Math.floor(z / this.gridSize);
    const list = this.spatialGrid.get(`${gx},${gz}`);
    if (!list) return false;
    for (const seg of list) {
      const dx = seg.x2 - seg.x1;
      const dz = seg.z2 - seg.z1;
      const l2 = dx * dx + dz * dz;
      const t = l2 > 0.001 ? Math.max(0, Math.min(1, ((x - seg.x1) * dx + (z - seg.z1) * dz) / l2)) : 0;
      const px = seg.x1 + t * dx;
      const pz = seg.z1 + t * dz;
      if (Math.hypot(x - px, z - pz) <= seg.halfWidth + margin) {
        return true;
      }
    }
    return false;
  }

  getNearestRoadName(x: number, z: number): string {
    const gx = Math.floor(x / this.gridSize);
    const gz = Math.floor(z / this.gridSize);
    let bestNamed = '';
    let bestDist = Infinity;

    for (let ox = -1; ox <= 1; ox++) {
      for (let oz = -1; oz <= 1; oz++) {
        const list = this.spatialGrid.get(`${gx + ox},${gz + oz}`);
        if (!list) continue;
        for (const seg of list) {
          if (!seg.name) continue;
          const dx = seg.x2 - seg.x1;
          const dz = seg.z2 - seg.z1;
          const l2 = dx * dx + dz * dz;
          const t = l2 > 0.001 ? Math.max(0, Math.min(1, ((x - seg.x1) * dx + (z - seg.z1) * dz) / l2)) : 0;
          const dist = Math.hypot(x - (seg.x1 + t * dx), z - (seg.z1 + t * dz));
          if (dist < bestDist) {
            bestDist = dist;
            bestNamed = seg.name;
          }
        }
      }
    }

    if (bestNamed && bestDist < 220) return bestNamed;
    if (x > 2500) return 'East Sea (Biển Đông)';
    if (x > 1600 && z < -2800) return 'Son Tra Peninsula (Bán đảo Sơn Trà)';
    if (x > 1700 && z > -2800 && z < 3500) return 'My Khe Beach (Bãi biển Mỹ Khê)';
    return 'Da Nang City';
  }

  update(nightFactor: number): void {
    const on = Math.max(0, Math.min(1, (nightFactor - 0.25) / 0.4));
    this.bulbMat.emissiveIntensity = on * 14;
    this.poolMat.color.setRGB(0.40 * on, 0.27 * on, 0.13 * on);
    if (this.poolMesh) this.poolMesh.visible = on > 0.01;
  }

  getStats(): { roads: number; lamps: number } {
    return { roads: this.roadCount, lamps: this.lampCount };
  }

  dispose(): void {
    this.group.traverse((o) => {
      if (o instanceof THREE.Mesh || o instanceof THREE.LineSegments) {
        o.geometry.dispose();
        (o.material as THREE.Material).dispose();
      }
    });
    this.poolMat.map?.dispose();
  }
}

function lightPoolTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const x = c.getContext('2d')!;
  const g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  for (let i = 0; i <= 10; i++) {
    const r = i / 10;
    const v = Math.round(255 * Math.pow(1 / (1 + 9 * r * r), 1.4) * Math.pow(1 - r, 0.7));
    g.addColorStop(r, `rgb(${v},${v},${v})`);
  }
  x.fillStyle = g;
  x.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

function hashName(s: string): number {
  let h = 7;
  for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) >>> 0;
  return h;
}

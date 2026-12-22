import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { RoadClass, RoadFeature, RoadsData } from '../core/types';
import { latLonToWorld } from '../core/geo';
import { Assets } from '../render/Assets';
import { NOISE_GLSL } from '../render/shaderPatches';
import type { TerrainSystem } from './TerrainSystem';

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
}

const ROAD_Y_OFFSET: Record<RoadClass, number> = {
  footway: 0.18,
  service: 0.2,
  residential: 0.24,
  tertiary: 0.28,
  secondary: 0.32,
  runway: 0.36,
  primary: 0.38,
  trunk: 0.42,
  motorway: 0.46,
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
        if (cls > 7.5 || cls < 0.5) { // sidewalks & footpaths
          vec3 pv = mix(texture2D(tPv, p / 2.4).rgb, texture2D(tPv, p / 17.0).rgb, 0.55 * far) / 0.135;
          vec3 tone = dnNoise(p * 0.006) > 0.5 ? vec3(0.27, 0.20, 0.165) : vec3(0.25, 0.24, 0.225);
          alb = tone * pv * mix(0.72, 1.12, mes); gRo = 0.84; gN.xy = (texture2D(tPvN, p / 2.4).xy * 2.0 - 1.0) * (1.0 - far);
          if (cls > 7.5) { float e = abs(x) - (hw - vR.y); // vR.y = sidewalk width
            float kerb = smoothstep(-0.02, 0.03, e) * (1.0 - smoothstep(0.24, 0.28, e)); alb = mix(alb, vec3(0.42, 0.41, 0.39) * mix(0.8, 1.1, mes), kerb); alb *= 1.0 - 0.55 * smoothstep(0.03, -0.0, abs(e + 0.02) - 0.03); gN *= 1.0 - kerb; }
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
          .replace('smoothstep(0.03, -0.0, abs(e + 0.02) - 0.03)', '(1.0 - smoothstep(0.0, 0.03, abs(e + 0.02) - 0.03))')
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
  private readonly roadMat = createRoadMaterial();
  private readonly bulbMat = new THREE.MeshStandardMaterial({ color: '#dfe3e6', emissive: '#ffc27a', emissiveIntensity: 0, roughness: 0.3 });
  private readonly poolMat: THREE.MeshBasicMaterial;
  private poolMesh: THREE.InstancedMesh | null = null;
  private roadCount = 0;
  private lampCount = 0;

  constructor(scene: THREE.Scene, roadsData: RoadsData, terrain: TerrainSystem) {
    this.group.name = 'DaNangRoads';
    const chunks = new Map<string, RoadBucket>();
    const parapet = { pos: [] as number[], norm: [] as number[], idx: [] as number[] };
    const lamps: { x: number; y: number; z: number; rotY: number; reach: number }[] = [];
    const poles: { x: number; y: number; z: number; rotY: number }[] = [];
    const wires: number[] = [];

    // Node degree -> where streets actually meet, for crossings and stop lines
    const deg = new Map<string, number>();
    const key = (p: [number, number]) => `${Math.round(p[0] * 2)},${Math.round(p[1] * 2)}`;
    for (const r of roadsData.roads) {
      if (r.cls === 'footway' || r.cls === 'service' || r.cls === 'runway') continue;
      r.points.forEach((p, i) => deg.set(key(p), (deg.get(key(p)) ?? 0) + (i === 0 || i === r.points.length - 1 ? 1 : 2)));
    }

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
      const walk = cls === 'residential' ? 1.7 : cls === 'tertiary' ? 2.4 : 3.4;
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
      if (urban) ribbon(halfW + walk, -0.13, 8, walk);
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
      let last: { x: number; y: number; z: number } | null = null;
      for (let i = 1; i < pts.length; i++) {
        const p0 = pts[i - 1], p1 = pts[i];
        while (next <= p1.s) {
          const f = (next - p0.s) / Math.max(0.01, p1.s - p0.s);
          const l = Math.hypot(p1.x - p0.x, p1.z - p0.z) || 1;
          const nx = -(p1.z - p0.z) / l, nz = (p1.x - p0.x) / l;
          const sd = boulevard ? (count % 2 ? 1 : -1) : 1;
          const off = halfW + (boulevard ? 0.9 : 0.75);
          const x = p0.x + (p1.x - p0.x) * f + nx * sd * off, z = p0.z + (p1.z - p0.z) * f + nz * sd * off;
          const g = terrain.getTerrainHeight(x, z);
          if (g > 0.3) {
            const rotY = Math.atan2(-nx * sd, -nz * sd);
            if (boulevard) {
              if (lamps.length < 2600) lamps.push({ x, y: Math.max(0.2, g), z, rotY, reach: 1 });
            } else if (poles.length < 2600) {
              const y = Math.max(0.2, g);
              poles.push({ x, y, z, rotY });
              if (count % 2 === 0 && lamps.length < 2600) lamps.push({ x, y: y - 1.4, z, rotY, reach: 0.72 });
              if (last && Math.hypot(last.x - x, last.z - z) < 60) this.addWires(wires, last, { x, y, z }, nx * sd, nz * sd);
              last = { x, y, z };
            }
          } else last = null;
          count++;
          next += spacing;
        }
      }
    }

    for (const b of chunks.values()) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(b.norm, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
      g.setAttribute('aR', new THREE.Float32BufferAttribute(b.road, 3));
      g.setIndex(b.idx);
      const m = new THREE.Mesh(g, this.roadMat);
      m.receiveShadow = true;
      m.name = 'Roads';
      this.group.add(m);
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
    this.buildPoles(poles, wires);
    scene.add(this.group);
  }

  private addWires(out: number[], a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }, nx: number, nz: number): void {
    // Bundles of sagging telecom and power lines
    const lines = [[8.6, -0.8, 0.5], [8.6, 0, 0.55], [8.6, 0.8, 0.45], [6.9, 0.1, 1.0], [6.75, 0.16, 1.25], [6.6, 0.08, 0.85]];
    for (const [h, o, sag] of lines) {
      let px = 0, py = 0, pz = 0;
      for (let i = 0; i <= 6; i++) {
        const t = i / 6;
        const x = a.x + (b.x - a.x) * t + nx * o;
        const y = a.y + (b.y - a.y) * t + h - sag * 4 * t * (1 - t);
        const z = a.z + (b.z - a.z) * t + nz * o;
        if (i) out.push(px, py, pz, x, y, z);
        px = x;
        py = y;
        pz = z;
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
    const steel = new THREE.MeshStandardMaterial({ color: '#5b6166', roughness: 0.5, metalness: 0.7 });
    const pole = new THREE.CylinderGeometry(0.075, 0.13, 8.6, 8).translate(0, 4.3, 0);
    const arm = new THREE.CylinderGeometry(0.045, 0.07, 2.5, 6).rotateX(Math.PI / 2 - 0.16).translate(0, 8.75, 1.2);
    const head = new THREE.BoxGeometry(0.3, 0.1, 0.85).rotateX(-0.12).translate(0, 8.93, 2.6);
    const base = new THREE.CylinderGeometry(0.2, 0.24, 0.5, 8).translate(0, 0.25, 0);
    this.instances(mergeGeometries([pole, arm, head, base])!, steel, lamps.filter((l) => l.reach === 1), true, 'StreetLamps');
    const bulb = new THREE.PlaneGeometry(0.24, 0.72).rotateX(Math.PI / 2 - 0.12).translate(0, 8.86, 2.6);
    this.instances(bulb, this.bulbMat, lamps, false, 'LampBulbs');

    const pool = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this.poolMesh = new THREE.InstancedMesh(pool, this.poolMat, lamps.length);
    const d = new THREE.Object3D();
    lamps.forEach((l, i) => {
      const y = l.reach === 1 ? l.y : l.y + 1.4;
      d.position.set(l.x + Math.sin(l.rotY) * 3, y + 0.62, l.z + Math.cos(l.rotY) * 3);
      d.scale.setScalar(27 * l.reach);
      d.updateMatrix();
      this.poolMesh!.setMatrixAt(i, d.matrix);
    });
    this.poolMesh.frustumCulled = false;
    this.poolMesh.visible = false;
    this.poolMesh.renderOrder = 3;
    this.group.add(this.poolMesh);
  }

  private buildPoles(poles: { x: number; y: number; z: number; rotY: number }[], wires: number[]): void {
    if (!poles.length) return;
    const geo = mergeGeometries([
      new THREE.CylinderGeometry(0.11, 0.18, 9, 7).translate(0, 4.5, 0),
      new THREE.BoxGeometry(0.1, 0.12, 2).translate(0, 8.5, 0),
      new THREE.BoxGeometry(0.42, 0.75, 0.42).translate(0.1, 6.4, 0.25),
      new THREE.BoxGeometry(0.06, 0.06, 2.2).translate(0, 7.45, 1.4),
    ])!;
    this.instances(geo, new THREE.MeshStandardMaterial({ color: '#8d8a83', roughness: 0.92 }), poles, true, 'PowerPoles');
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(wires, 3));
    const lm = new THREE.LineBasicMaterial({ color: 0x0b0b0c, transparent: true, opacity: 0.8, depthWrite: false });
    // A 1 px line is far too thick for a distant cable: fade by coverage instead
    lm.onBeforeCompile = (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace('#include <fog_fragment>', '#include <fog_fragment>\ngl_FragColor.a *= clamp(16.0 / length(vFogWorld), 0.0, 1.0) * (1.0 - smoothstep(90.0, 170.0, length(vFogWorld)));');
    };
    const l = new THREE.LineSegments(g, lm);
    l.name = 'PowerLines';
    this.group.add(l);
  }

  private pushSeg(seg: RoadSeg): void {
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
      this.pushSeg({ x1, z1, x2, z2, y1, y2, halfWidth, walkWidth, yOff, isBridge, isHeroBridge, name });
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
    if (!list) return -Infinity;

    let best = -Infinity;
    const terrainClamp = Math.max(0.2, baseTerrainY);
    const hillBoost = baseTerrainY > 18 ? 0.42 : 0;

    for (let i = 0; i < list.length; i++) {
      const seg = list[i];
      if (seg.isHeroBridge) continue;
      const dx = seg.x2 - seg.x1;
      const dz = seg.z2 - seg.z1;
      const l2 = dx * dx + dz * dz;
      const t = l2 > 0.001 ? Math.max(0, Math.min(1, ((x - seg.x1) * dx + (z - seg.z1) * dz) / l2)) : 0;
      const px = seg.x1 + t * dx;
      const pz = seg.z1 + t * dz;
      const d = Math.hypot(x - px, z - pz);
      if (d > seg.halfWidth + seg.walkWidth) continue;

      const centerY = seg.y1 + (seg.y2 - seg.y1) * t;
      const roadTop = seg.isBridge
        ? centerY
        : Math.max(centerY, terrainClamp + seg.yOff + hillBoost);

      if (seg.isBridge && fromY < roadTop - 2.5) continue;

      const surfY = d <= seg.halfWidth ? roadTop : roadTop - 0.13;
      if (surfY > best) best = surfY;
    }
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

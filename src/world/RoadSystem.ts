import * as THREE from 'three';
import type { RoadClass, RoadFeature, RoadsData } from '../core/types';
import { latLonToWorld } from '../core/geo';
import type { ProceduralTextureBank } from './ProceduralTextures';
import type { TerrainSystem } from './TerrainSystem';

interface RoadSeg {
  x1: number;
  z1: number;
  x2: number;
  z2: number;
  halfWidth: number;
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

// Paired with neutral bright asphalt base (#c8cdd4) for natural sunlit weathered slate-gray roads
const ROAD_TINT: Record<RoadClass, string> = {
  footway: '#c4beb2',
  service: '#9ba2ab',
  residential: '#8b939e',
  tertiary: '#7e8692',
  secondary: '#727a86',
  primary: '#666e7a',
  trunk: '#5c6470',
  motorway: '#545c68',
  runway: '#7b838e',
};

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

export class RoadSystem {
  readonly group: THREE.Group;
  readonly lampPoleMesh: THREE.InstancedMesh | null = null;
  readonly lampBulbMesh: THREE.InstancedMesh | null = null;
  private readonly lampBulbMat: THREE.MeshStandardMaterial;
  private readonly spatialGrid = new Map<string, RoadSeg[]>();
  private readonly gridSize = 150;
  private roadCount = 0;
  private lampCount = 0;

  constructor(
    scene: THREE.Scene,
    roadsData: RoadsData,
    terrain: TerrainSystem,
    textures: ProceduralTextureBank
  ) {
    this.group = new THREE.Group();
    this.group.name = 'DaNangRoads';

    const byClass = new Map<RoadClass, { pos: number[]; norm: number[]; uv: number[]; idx: number[] }>();
    const lampTransforms: { x: number; y: number; z: number; rotY: number }[] = [];

    const getBucket = (cls: RoadClass) => {
      let b = byClass.get(cls);
      if (!b) {
        b = { pos: [], norm: [], uv: [], idx: [] };
        byClass.set(cls, b);
      }
      return b;
    };

    const parapetBucket = { pos: [] as number[], norm: [] as number[], uv: [] as number[], idx: [] as number[] };
    const lampCandidateNames = ['bạch đằng', 'bach dang', 'võ nguyên giáp', 'vo nguyen giap', 'nguyễn văn linh', 'nguyen van linh', 'lê duẩn', 'le duan', 'trần phú', 'tran phu', 'phạm văn đồng', 'pham van dong'];

    for (const road of roadsData.roads) {
      if (!road.points || road.points.length < 2) continue;

      // Index road segments for nearest-road queries (even bridges for street names!)
      this.indexRoad(road);
      this.roadCount++;

      // Skip overlapping handcrafted hero bridges
      if (isHeroBridgeRoad(road)) continue;

      const cls = road.cls;
      const width = Math.max(2.4, road.width || ROAD_DEFAULT_WIDTH[cls] || 6.5);
      const halfW = width * 0.5;
      const yOff = ROAD_Y_OFFSET[cls] ?? 0.2;
      const isBridge = Boolean(road.bridge);
      const bridgePeak = isBridge ? Math.max(2.5, road.bridgeHeight || 5.0) : 0;

      const firstH = terrain.getTerrainHeight(road.points[0][0], road.points[0][1]);
      const isHillRoad = firstH > 18;
      const sampled = samplePolyline(road.points, isBridge ? 12 : isHillRoad ? 10 : cls === 'runway' ? 35 : 22);
      if (sampled.length < 2) continue;

      const bucket = getBucket(cls);
      const baseV = bucket.pos.length / 3;
      const uvRepeatLen = cls === 'runway' ? 95 : 18;

      const ys: number[] = [];
      for (let i = 0; i < sampled.length; i++) {
        const pt = sampled[i];
        const th = terrain.getTerrainHeight(pt.x, pt.z);
        if (isBridge) {
          const arch = Math.sin(pt.t * Math.PI) * bridgePeak;
          ys.push(Math.max(th + yOff, arch + 0.5));
        } else {
          // Slightly lift sloped hillside roads (Son Tra) so mesh triangles never clip into steep ridges
          const slopeLift = th > 18 ? 0.42 : 0;
          ys.push(Math.max(0.2, th) + yOff + slopeLift);
        }
      }

      // Compute ribbon vertices with clean mitered lateral normals
      for (let i = 0; i < sampled.length; i++) {
        const prev = sampled[Math.max(0, i - 1)];
        const next = sampled[Math.min(sampled.length - 1, i + 1)];
        let dx = next.x - prev.x;
        let dz = next.z - prev.z;
        const len = Math.hypot(dx, dz) || 1;
        dx /= len;
        dz /= len;
        // Right-hand perpendicular in XZ
        const nx = -dz;
        const nz = dx;

        const pt = sampled[i];
        const py = ys[i];
        const vCoord = pt.s / uvRepeatLen;

        bucket.pos.push(pt.x - nx * halfW, py, pt.z - nz * halfW);
        bucket.pos.push(pt.x + nx * halfW, py, pt.z + nz * halfW);
        bucket.norm.push(0, 1, 0, 0, 1, 0);
        bucket.uv.push(0, vCoord, 1, vCoord);

        if (i < sampled.length - 1) {
          const i0 = baseV + i * 2;
          const i1 = i0 + 1;
          const i2 = i0 + 2;
          const i3 = i0 + 3;
          // CCW winding facing +Y (FrontSide visible from above)
          bucket.idx.push(i0, i1, i2, i1, i3, i2);
        }

        // Add subtle concrete bridge parapets on non-hero bridges
        if (isBridge && i < sampled.length - 1) {
          const nextPt = sampled[i + 1];
          const nextY = ys[i + 1];
          const ph = 1.05;
          for (const side of [-1, 1]) {
            const pBase = parapetBucket.pos.length / 3;
            const ox0 = pt.x + nx * side * halfW;
            const oz0 = pt.z + nz * side * halfW;
            const ox1 = nextPt.x + nx * side * halfW;
            const oz1 = nextPt.z + nz * side * halfW;
            parapetBucket.pos.push(ox0, py - 0.6, oz0, ox1, nextY - 0.6, oz1, ox0, py + ph, oz0, ox1, nextY + ph, oz1);
            parapetBucket.norm.push(nx * side, 0.2, nz * side, nx * side, 0.2, nz * side, nx * side, 0.2, nz * side, nx * side, 0.2, nz * side);
            parapetBucket.uv.push(0, 0, 1, 0, 0, 1, 1, 1);
            parapetBucket.idx.push(pBase, pBase + 1, pBase + 2, pBase + 2, pBase + 1, pBase + 3);
            parapetBucket.idx.push(pBase, pBase + 2, pBase + 1, pBase + 2, pBase + 3, pBase + 1);
          }
        }
      }

      // Place sleek streetlamps along major boulevards
      const lowName = (road.name || '').toLowerCase();
      const isBoulevard =
        cls === 'trunk' ||
        cls === 'primary' ||
        lampCandidateNames.some((n) => lowName.includes(n));
      if (isBoulevard && !isBridge && lampTransforms.length < 950) {
        let nextLampDist = 18;
        const spacing = cls === 'trunk' || lowName.includes('vào') || lowName.includes('giáp') ? 46 : 58;
        for (let i = 1; i < sampled.length; i++) {
          const p0 = sampled[i - 1];
          const p1 = sampled[i];
          if (p1.s >= nextLampDist) {
            const dx = p1.x - p0.x;
            const dz = p1.z - p0.z;
            const len = Math.hypot(dx, dz) || 1;
            const nx = -dz / len;
            const nz = dx / len;
            const side = Math.floor(p1.s / spacing) % 2 === 0 ? 1 : -1;
            const lx = p1.x + nx * side * (halfW + 1.35);
            const lz = p1.z + nz * side * (halfW + 1.35);
            const ly = Math.max(0.2, terrain.getTerrainHeight(lx, lz));
            // Keep lamps out of deep water
            if (terrain.getTerrainHeight(lx, lz) > 0.05) {
              lampTransforms.push({
                x: lx,
                y: ly,
                z: lz,
                rotY: Math.atan2(-nx * side, -nz * side),
              });
            }
            nextLampDist = p1.s + spacing;
            if (lampTransforms.length >= 950) break;
          }
        }
      }
    }

    // Create 1 batched mesh per road class
    for (const [cls, b] of byClass.entries()) {
      if (b.idx.length === 0) continue;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(b.norm, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
      geo.setIndex(b.idx);

      const useRunwayTex = cls === 'runway';
      const mat = new THREE.MeshStandardMaterial({
        map: useRunwayTex ? textures.runway : cls === 'footway' ? textures.concrete : textures.asphalt,
        color: ROAD_TINT[cls],
        roughness: 0.88,
        metalness: 0.04,
        polygonOffset: true,
        polygonOffsetFactor: -Math.round((ROAD_Y_OFFSET[cls] || 0.2) * 10),
        polygonOffsetUnits: -2,
      });

      const mesh = new THREE.Mesh(geo, mat);
      mesh.receiveShadow = true;
      mesh.name = `Roads_${cls}`;
      this.group.add(mesh);
    }

    if (parapetBucket.idx.length > 0) {
      const pGeo = new THREE.BufferGeometry();
      pGeo.setAttribute('position', new THREE.Float32BufferAttribute(parapetBucket.pos, 3));
      pGeo.setAttribute('normal', new THREE.Float32BufferAttribute(parapetBucket.norm, 3));
      pGeo.setAttribute('uv', new THREE.Float32BufferAttribute(parapetBucket.uv, 2));
      pGeo.setIndex(parapetBucket.idx);
      const pMat = new THREE.MeshStandardMaterial({
        color: '#d4d0c8',
        roughness: 0.85,
        metalness: 0.05,
      });
      const pMesh = new THREE.Mesh(pGeo, pMat);
      pMesh.name = 'BridgeParapets';
      this.group.add(pMesh);
    }

    // Build instanced streetlamps
    this.lampBulbMat = new THREE.MeshStandardMaterial({
      color: '#fff2cc',
      emissive: '#ffbe5c',
      emissiveIntensity: 0.2,
      roughness: 0.25,
    });

    if (lampTransforms.length > 0) {
      this.lampCount = lampTransforms.length;
      const poleGeo = new THREE.CylinderGeometry(0.11, 0.16, 7.6, 5);
      poleGeo.translate(0, 3.8, 0);
      const poleMat = new THREE.MeshStandardMaterial({
        color: '#3f4750',
        roughness: 0.5,
        metalness: 0.65,
      });
      this.lampPoleMesh = new THREE.InstancedMesh(poleGeo, poleMat, lampTransforms.length);
      this.lampPoleMesh.name = 'StreetLampPoles';

      const bulbGeo = new THREE.SphereGeometry(0.42, 6, 5);
      bulbGeo.translate(0, 7.8, 0.7);
      this.lampBulbMesh = new THREE.InstancedMesh(bulbGeo, this.lampBulbMat, lampTransforms.length);
      this.lampBulbMesh.name = 'StreetLampBulbs';

      const dummy = new THREE.Object3D();
      for (let i = 0; i < lampTransforms.length; i++) {
        const t = lampTransforms[i];
        dummy.position.set(t.x, t.y, t.z);
        dummy.rotation.set(0, t.rotY, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        this.lampPoleMesh.setMatrixAt(i, dummy.matrix);
        this.lampBulbMesh.setMatrixAt(i, dummy.matrix);
      }
      this.lampPoleMesh.instanceMatrix.needsUpdate = true;
      this.lampBulbMesh.instanceMatrix.needsUpdate = true;
      this.group.add(this.lampPoleMesh);
      this.group.add(this.lampBulbMesh);
    }

    scene.add(this.group);
  }

  private indexRoad(road: RoadFeature): void {
    const name = road.name?.trim() || '';
    const halfWidth = (road.width || ROAD_DEFAULT_WIDTH[road.cls] || 6.5) * 0.5;
    for (let i = 1; i < road.points.length; i++) {
      const [x1, z1] = road.points[i - 1];
      const [x2, z2] = road.points[i];
      const seg: RoadSeg = { x1, z1, x2, z2, halfWidth, name };

      const gx0 = Math.floor(Math.min(x1, x2) / this.gridSize);
      const gx1 = Math.floor(Math.max(x1, x2) / this.gridSize);
      const gz0 = Math.floor(Math.min(z1, z2) / this.gridSize);
      const gz1 = Math.floor(Math.max(z1, z2) / this.gridSize);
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
    this.lampBulbMat.emissiveIntensity = THREE.MathUtils.lerp(0.15, 2.6, nightFactor);
    this.lampBulbMat.color.set(nightFactor > 0.35 ? '#fff6dc' : '#dce0e2');
  }

  getStats(): { roads: number; lamps: number } {
    return { roads: this.roadCount, lamps: this.lampCount };
  }

  dispose(): void {
    this.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        if (obj.material !== this.lampBulbMat) {
          (obj.material as THREE.Material).dispose();
        }
      }
    });
    this.lampBulbMat.dispose();
  }
}

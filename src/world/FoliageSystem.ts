import * as THREE from 'three';
import type { LanduseData, RoadsData } from '../core/types';
import { latLonToWorld } from '../core/geo';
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

function mergeGeometriesSimple(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let totalVerts = 0;
  let totalIdx = 0;
  for (const g of geos) {
    totalVerts += g.attributes.position.count;
    totalIdx += g.index ? g.index.count : g.attributes.position.count;
  }

  const pos = new Float32Array(totalVerts * 3);
  const norm = new Float32Array(totalVerts * 3);
  const idx = new Uint32Array(totalIdx);

  let vOff = 0;
  let iOff = 0;
  for (const g of geos) {
    const p = g.attributes.position;
    const n = g.attributes.normal;
    pos.set(p.array as Float32Array, vOff * 3);
    norm.set(n.array as Float32Array, vOff * 3);

    if (g.index) {
      const src = g.index.array;
      for (let k = 0; k < src.length; k++) {
        idx[iOff + k] = src[k] + vOff;
      }
      iOff += src.length;
    } else {
      for (let k = 0; k < p.count; k++) {
        idx[iOff + k] = vOff + k;
      }
      iOff += p.count;
    }
    vOff += p.count;
    g.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  merged.setIndex(new THREE.BufferAttribute(idx, 1));
  merged.computeBoundingSphere();
  return merged;
}

/** Lush fuller sculpted tropical coconut palm tree (curved trunk + 9 full arched fronds) */
function createPalmPrototypes(): { trunkGeo: THREE.BufferGeometry; frondGeo: THREE.BufferGeometry } {
  const trunkParts: THREE.BufferGeometry[] = [];
  const segs = 5;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < segs; i++) {
    const h = 2.0;
    const rBot = 0.28 - i * 0.025;
    const rTop = 0.24 - i * 0.025;
    const seg = new THREE.CylinderGeometry(rTop, rBot, h, 5);
    const lean = i * 0.055;
    seg.rotateZ(-lean);
    cx += Math.sin(lean) * h * 0.52;
    cy += Math.cos(lean) * h * 0.5;
    seg.translate(cx, cy, 0);
    cy += Math.cos(lean) * h * 0.45;
    trunkParts.push(seg);
  }
  const trunkGeo = mergeGeometriesSimple(trunkParts);

  const frondParts: THREE.BufferGeometry[] = [];
  const frondCount = 9;
  for (let i = 0; i < frondCount; i++) {
    const ang = (i / frondCount) * Math.PI * 2 + (i % 2) * 0.18;
    const frond = new THREE.BoxGeometry(0.92, 0.14, 4.6);
    frond.translate(0, 0, 2.3);
    const fp = frond.attributes.position;
    for (let k = 0; k < fp.count; k++) {
      const z = fp.getZ(k);
      const t = z / 4.6;
      fp.setX(k, fp.getX(k) * Math.sin(t * Math.PI * 0.9 + 0.18));
      fp.setY(k, fp.getY(k) + Math.sin(t * Math.PI) * 0.92 - t * t * 1.85);
    }
    frond.computeVertexNormals();
    frond.rotateY(ang);
    frond.rotateX(i % 3 === 0 ? -0.26 : 0.06);
    frond.translate(cx, cy, 0);
    frondParts.push(frond);
  }
  const frondGeo = mergeGeometriesSimple(frondParts);

  return { trunkGeo, frondGeo };
}

function createBroadleafPrototypes(): { trunkGeo: THREE.BufferGeometry; canopyGeo: THREE.BufferGeometry } {
  const trunkGeo = new THREE.CylinderGeometry(0.32, 0.46, 4.4, 5);
  trunkGeo.translate(0, 2.2, 0);

  const puffs: THREE.BufferGeometry[] = [];
  const specs = [
    [0, 5.8, 0, 3.3],
    [1.75, 4.9, 1.0, 2.35],
    [-1.65, 4.8, -0.95, 2.45],
    [0.55, 4.6, -1.85, 2.2],
    [-0.9, 5.1, 1.65, 2.2],
  ];
  for (const [x, y, z, r] of specs) {
    const sph = new THREE.IcosahedronGeometry(r, 0);
    sph.scale(1.15, 0.85, 1.15);
    sph.translate(x, y, z);
    puffs.push(sph);
  }
  const canopyGeo = mergeGeometriesSimple(puffs);
  return { trunkGeo, canopyGeo };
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

  constructor(
    scene: THREE.Scene,
    terrain: TerrainSystem,
    water: WaterSystem,
    roads: RoadSystem,
    landuse: LanduseData,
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
      if (area.polygon.length < 3 || trees.length >= 1650) continue;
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
      const densityDiv = area.kind === 'park' ? 950 : 2800;
      const attempts = Math.min(180, Math.max(8, Math.round(((x1 - x0) * (z1 - z0)) / densityDiv)));
      for (let i = 0; i < attempts && trees.length < 1650; i++) {
        const px = x0 + rand() * (x1 - x0);
        const pz = z0 + rand() * (z1 - z0);
        if (!pointInRing(px, pz, area.polygon)) continue;
        if (isRestricted(px, pz)) continue;
        const h = terrain.getTerrainHeight(px, pz);
        if (h < 0.8 || water.isWater(px, pz) || roads.isOnRoad(px, pz, 4)) continue;
        trees.push({
          x: px,
          y: h - 0.45,
          z: pz,
          s: 1.0 + rand() * (area.kind === 'forest' ? 1.55 : 0.75),
          ry: rand() * Math.PI * 2,
        });
      }
    }

    // 3. Rich lush emerald jungle canopy across Son Tra Peninsula hills & Marble Mountains
    const { minX, maxX, minZ, maxZ } = terrain.meta;
    for (let i = 0; i < 12000 && trees.length < 3850; i++) {
      const px = Math.max(minX + 100, 1200) + rand() * Math.max(100, maxX - 1300);
      const pz = minZ + 200 + rand() * (maxZ - minZ - 400);
      if (isRestricted(px, pz)) continue;
      const h = terrain.getTerrainHeight(px, pz);
      if (h < 26 || h > 620 || roads.isOnRoad(px, pz, 7)) continue;
      trees.push({ x: px, y: h - 0.75, z: pz, s: 2.0 + rand() * 2.3, ry: rand() * Math.PI * 2 });
    }

    const dummy = new THREE.Object3D();

    if (palms.length > 0) {
      this.palmCount = palms.length;
      const { trunkGeo, frondGeo } = createPalmPrototypes();
      const trunkMat = new THREE.MeshStandardMaterial({ color: '#785e42', roughness: 0.92 });
      const frondMat = new THREE.MeshStandardMaterial({
        color: '#2e7534',
        roughness: 0.72,
        metalness: 0.02,
      });
      const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, palms.length);
      const frondInst = new THREE.InstancedMesh(frondGeo, frondMat, palms.length);
      trunkInst.castShadow = true;
      frondInst.castShadow = true;
      trunkInst.name = 'PalmTrunks';
      frondInst.name = 'PalmFronds';

      for (let i = 0; i < palms.length; i++) {
        const p = palms[i];
        dummy.position.set(p.x, p.y, p.z);
        dummy.rotation.set(0, p.ry, 0);
        dummy.scale.setScalar(p.s);
        dummy.updateMatrix();
        trunkInst.setMatrixAt(i, dummy.matrix);
        frondInst.setMatrixAt(i, dummy.matrix);
      }
      trunkInst.instanceMatrix.needsUpdate = true;
      frondInst.instanceMatrix.needsUpdate = true;
      this.group.add(trunkInst, frondInst);
    }

    if (trees.length > 0) {
      this.treeCount = trees.length;
      const { trunkGeo, canopyGeo } = createBroadleafPrototypes();
      const trunkMat = new THREE.MeshStandardMaterial({ color: '#584635', roughness: 0.95 });
      const canopyMat = new THREE.MeshStandardMaterial({
        color: '#ffffff',
        roughness: 0.84,
      });
      const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, trees.length);
      const canopyInst = new THREE.InstancedMesh(canopyGeo, canopyMat, trees.length);
      trunkInst.name = 'TreeTrunks';
      canopyInst.name = 'TreeCanopies';

      const greens = ['#2b6630', '#367837', '#25592a', '#42803a', '#2e6c3f'];
      const col = new THREE.Color();

      for (let i = 0; i < trees.length; i++) {
        const t = trees[i];
        dummy.position.set(t.x, t.y, t.z);
        dummy.rotation.set(0, t.ry, 0);
        dummy.scale.setScalar(t.s);
        dummy.updateMatrix();
        trunkInst.setMatrixAt(i, dummy.matrix);
        canopyInst.setMatrixAt(i, dummy.matrix);
        col.set(greens[i % greens.length]);
        canopyInst.setColorAt(i, col);
      }
      trunkInst.instanceMatrix.needsUpdate = true;
      canopyInst.instanceMatrix.needsUpdate = true;
      if (canopyInst.instanceColor) canopyInst.instanceColor.needsUpdate = true;
      this.group.add(trunkInst, canopyInst);
    }

    scene.add(this.group);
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

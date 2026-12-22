import * as THREE from 'three';
import type { BuildingFeature, BuildingsData, BuildingStyle } from '../core/types';
import { latLonToWorld } from '../core/geo';
import type { ProceduralTextureBank } from './ProceduralTextures';
import type { TerrainSystem } from './TerrainSystem';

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

const STYLE_ROOF_PALETTES: Record<BuildingStyle, string[]> = {
  shophouse: ['#b24e3c', '#3c6e8c', '#8c8f92', '#4c7a5f', '#a65e3e', '#6f777d'],
  residential: ['#a84a38', '#3c6b86', '#8a8c8f', '#b85a3a', '#4d7c60'],
  hotel: ['#6e757d', '#868d94', '#5c646c', '#98a0a6'],
  commercial: ['#636a72', '#7a8086', '#545b63', '#8c949c'],
  industrial: ['#486f8c', '#7d878f', '#4e6b58', '#8a4e42'],
  civic: ['#8e4838', '#757d84', '#526878'],
  religious: ['#9c3f2c', '#b55633', '#c88c38'],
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

interface GeomBucket {
  pos: number[];
  norm: number[];
  uv: number[];
  col: number[];
  idx: number[];
}

function createBucket(): GeomBucket {
  return { pos: [], norm: [], uv: [], col: [], idx: [] };
}

export class BuildingSystem {
  readonly group: THREE.Group;
  private readonly wallMaterials: Map<BuildingStyle, THREE.MeshStandardMaterial> = new Map();
  private buildingCount = 0;

  constructor(
    scene: THREE.Scene,
    buildingsData: BuildingsData,
    terrain: TerrainSystem,
    textures: ProceduralTextureBank
  ) {
    this.group = new THREE.Group();
    this.group.name = 'DaNangBuildings';

    const wallBuckets = new Map<BuildingStyle, GeomBucket>();
    const roofBucket = createBucket();
    const rooftopBoxes: { x: number; y: number; z: number; sx: number; sy: number; sz: number; rotY: number }[] = [];
    const tmpColor = new THREE.Color();
    const tmpRoof = new THREE.Color();

    for (const b of buildingsData.buildings) {
      if (!b.footprint || b.footprint.length < 3) continue;
      let ring = cleanRing(b.footprint);
      if (ring.length < 3) continue;

      const area = signedAreaXZ(ring);
      if (Math.abs(area) < 10) continue;

      // Centroid & terrain ground check
      let cx = 0;
      let cz = 0;
      let minH = Infinity;
      for (const [px, pz] of ring) {
        cx += px;
        cz += pz;
        const h = terrain.getTerrainHeight(px, pz);
        if (h < minH) minH = h;
      }
      cx /= ring.length;
      cz /= ring.length;

      // Exclude footprints overlapping handcrafted landmarks
      if (this.isExcluded(cx, cz)) continue;

      // Skip buildings sitting strictly in deep water
      const groundC = terrain.getTerrainHeight(cx, cz);
      if (groundC < -0.5) continue;

      // Ensure consistent winding in XZ so outward wall normals face out cleanly
      // With (+X, +Z) coords, if signedAreaXZ < 0, reversing gives consistent orientation
      if (area > 0) {
        ring = ring.reverse();
      }

      const seed = hashStr(b.id || `${cx.toFixed(1)},${cz.toFixed(1)}`);
      const style: BuildingStyle = b.style in textures.facades ? b.style : 'shophouse';
      const texSet = textures.facades[style];
      let bucket = wallBuckets.get(style);
      if (!bucket) {
        bucket = createBucket();
        wallBuckets.set(style, bucket);
      }

      // Base skirt goes 2m below lowest corner so zero buildings ever float on hillsides!
      const baseY = Math.min(minH, groundC) - 2.0;
      const topY = Math.max(0.4, groundC) + Math.max(3.2, b.height || 8);
      const wallH = topY - baseY;

      // Pick authentic Da Nang wall & roof tint
      if (b.color && /^#[0-9a-fA-F]{6}$/.test(b.color)) {
        tmpColor.set(b.color);
        // Slightly desaturate bright OSM colors so textures stay natural
        tmpColor.lerp(new THREE.Color('#ebe8e0'), 0.3);
      } else {
        const pal = STYLE_WALL_PALETTES[style];
        tmpColor.set(pal[seed % pal.length]);
      }

      const roofPal = STYLE_ROOF_PALETTES[style];
      tmpRoof.set(roofPal[(seed >>> 5) % roofPal.length]);

      // Build side walls with world-scale UVs
      for (let i = 0; i < ring.length; i++) {
        const p0 = ring[i];
        const p1 = ring[(i + 1) % ring.length];
        const dx = p1[0] - p0[0];
        const dz = p1[1] - p0[1];
        const edgeLen = Math.hypot(dx, dz);
        if (edgeLen < 0.2) continue;

        // With signedAreaXZ < 0 (CCW viewed from +Y), outward normal is (-dz, 0, +dx)
        const nx = -dz / edgeLen;
        const nz = dx / edgeLen;
        const uMax = edgeLen / texSet.tileWidth;
        const vMax = wallH / texSet.tileHeight;

        const vBase = bucket.pos.length / 3;
        bucket.pos.push(
          p0[0], baseY, p0[1],
          p1[0], baseY, p1[1],
          p1[0], topY, p1[1],
          p0[0], topY, p0[1]
        );
        bucket.norm.push(
          nx, 0, nz,
          nx, 0, nz,
          nx, 0, nz,
          nx, 0, nz
        );
        bucket.uv.push(
          0, 0,
          uMax, 0,
          uMax, vMax,
          0, vMax
        );
        bucket.col.push(
          tmpColor.r, tmpColor.g, tmpColor.b,
          tmpColor.r, tmpColor.g, tmpColor.b,
          tmpColor.r, tmpColor.g, tmpColor.b,
          tmpColor.r, tmpColor.g, tmpColor.b
        );
        // Outward-facing CCW triangle order: (v0, v1, v2) and (v0, v2, v3)
        // Cross(p1-p0, (0,H,0)) = (-dz*H, 0, dx*H), matching outward normal (-dz, 0, dx)!
        bucket.idx.push(vBase, vBase + 1, vBase + 2, vBase, vBase + 2, vBase + 3);
      }

      // Triangulate roof cleanly using ShapeUtils
      const contour = ring.map(([x, z]) => new THREE.Vector2(x, -z));
      const tris = THREE.ShapeUtils.triangulateShape(contour, []);
      if (tris.length > 0) {
        const rBase = roofBucket.pos.length / 3;
        for (const [x, z] of ring) {
          roofBucket.pos.push(x, topY, z);
          roofBucket.norm.push(0, 1, 0);
          roofBucket.uv.push(x * 0.08, z * 0.08);
          roofBucket.col.push(tmpRoof.r, tmpRoof.g, tmpRoof.b);
        }
        for (const [a, bIdx, c] of tris) {
          const ax = ring[a][0];
          const az = ring[a][1];
          const bx = ring[bIdx][0];
          const bz = ring[bIdx][1];
          const cxT = ring[c][0];
          const czT = ring[c][1];
          // Ensure normal points +Y: (b-a) x (c-a) has y = (bz-az)*(cx-ax) - (bx-ax)*(cz-az)
          const ny = (bz - az) * (cxT - ax) - (bx - ax) * (czT - az);
          if (ny >= 0) {
            roofBucket.idx.push(rBase + a, rBase + bIdx, rBase + c);
          } else {
            roofBucket.idx.push(rBase + a, rBase + c, rBase + bIdx);
          }
        }
      }

      // Add subtle rooftop detail boxes (penthouses, AC units, water tanks) on larger/taller buildings
      if (rooftopBoxes.length < 2200 && Math.abs(area) > 65 && (b.height >= 12 || (seed & 7) === 0)) {
        const rotY = Math.atan2(ring[1][1] - ring[0][1], ring[1][0] - ring[0][0]);
        const isTall = b.height >= 28;
        rooftopBoxes.push({
          x: cx,
          y: topY,
          z: cz,
          sx: isTall ? Math.min(10, Math.sqrt(Math.abs(area)) * 0.36) : 1.9,
          sy: isTall ? 3.2 : 1.5,
          sz: isTall ? Math.min(10, Math.sqrt(Math.abs(area)) * 0.36) : 1.9,
          rotY,
        });
      }

      this.buildingCount++;
    }

    // Create 1 batched mesh per BuildingStyle (<=7 draw calls!)
    for (const [style, b] of wallBuckets.entries()) {
      if (b.idx.length === 0) continue;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(b.norm, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(b.col, 3));
      geo.setIndex(b.idx);
      geo.computeBoundingSphere();

      const texSet = textures.facades[style];
      const isGlass = style === 'hotel' || style === 'commercial';
      const mat = new THREE.MeshStandardMaterial({
        map: texSet.map,
        emissiveMap: texSet.emissiveMap,
        emissive: isGlass ? new THREE.Color('#ffdca2') : new THREE.Color('#ffb962'),
        emissiveIntensity: 0.05,
        roughnessMap: texSet.roughnessMap,
        roughness: isGlass ? 0.42 : 0.86,
        metalness: isGlass ? 0.35 : 0.05,
        vertexColors: true,
        side: THREE.FrontSide,
      });

      this.wallMaterials.set(style, mat);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.name = `Buildings_${style}`;
      this.group.add(mesh);
    }

    // Single batched roof mesh
    if (roofBucket.idx.length > 0) {
      const rGeo = new THREE.BufferGeometry();
      rGeo.setAttribute('position', new THREE.Float32BufferAttribute(roofBucket.pos, 3));
      rGeo.setAttribute('normal', new THREE.Float32BufferAttribute(roofBucket.norm, 3));
      rGeo.setAttribute('uv', new THREE.Float32BufferAttribute(roofBucket.uv, 2));
      rGeo.setAttribute('color', new THREE.Float32BufferAttribute(roofBucket.col, 3));
      rGeo.setIndex(roofBucket.idx);
      rGeo.computeBoundingSphere();

      const rMat = new THREE.MeshStandardMaterial({
        map: textures.roofTile,
        roughness: 0.84,
        metalness: 0.12,
        vertexColors: true,
        side: THREE.FrontSide,
      });
      const rMesh = new THREE.Mesh(rGeo, rMat);
      rMesh.castShadow = false;
      rMesh.receiveShadow = true;
      rMesh.name = 'BuildingRoofs';
      this.group.add(rMesh);
    }

    // Instanced rooftop penthouses / water tanks
    if (rooftopBoxes.length > 0) {
      const boxGeo = new THREE.BoxGeometry(1, 1, 1);
      boxGeo.translate(0, 0.5, 0);
      const boxMat = new THREE.MeshStandardMaterial({
        color: '#b8bec2',
        roughness: 0.55,
        metalness: 0.38,
      });
      const inst = new THREE.InstancedMesh(boxGeo, boxMat, rooftopBoxes.length);
      inst.name = 'RooftopDetails';
      const dummy = new THREE.Object3D();
      for (let i = 0; i < rooftopBoxes.length; i++) {
        const d = rooftopBoxes[i];
        dummy.position.set(d.x, d.y, d.z);
        dummy.rotation.set(0, d.rotY, 0);
        dummy.scale.set(d.sx, d.sy, d.sz);
        dummy.updateMatrix();
        inst.setMatrixAt(i, dummy.matrix);
      }
      inst.instanceMatrix.needsUpdate = true;
      this.group.add(inst);
    }

    scene.add(this.group);
  }

  private isExcluded(x: number, z: number): boolean {
    for (const ex of HERO_EXCLUSIONS) {
      if (Math.hypot(x - ex.x, z - ex.z) <= ex.r) return true;
    }
    return false;
  }

  update(nightFactor: number): void {
    // Smoothly ignite lit apartment, shophouse & hotel windows at dusk/night (soft natural intensities)
    const glow = Math.pow(nightFactor, 0.85);
    for (const [style, mat] of this.wallMaterials.entries()) {
      const maxGlow = style === 'hotel' ? 0.92 : style === 'commercial' ? 0.86 : 0.78;
      mat.emissiveIntensity = THREE.MathUtils.lerp(0.02, maxGlow, glow);
    }
  }

  getStats(): { buildings: number } {
    return { buildings: this.buildingCount };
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

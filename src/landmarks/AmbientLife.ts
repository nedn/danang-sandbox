import * as THREE from 'three';
import { latLonToWorld } from '../core/geo';
import type { RoadsData, WorldQuery } from '../core/types';
import { quality } from '../render/quality';
import * as M from '../render/models';
import { LodInstances } from '../render/LodInstances';
import { instantiateModel, MODEL_MANIFEST } from '../render/gltfAssets';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { styleWalkerMaterial } from '../gameplay/Vehicles';

/**
 * Workaround for KHR_mesh_quantization Int16Array clamping in gltfAssets.extractInstancedMeshes():
 * converts position/normal/uv/color attributes to Float32Array BEFORE applying world matrices
 * and merging per material bucket.
 */
function extractFloatInstancedMeshes(
  group: THREE.Object3D
): { geometry: THREE.BufferGeometry; material: THREE.Material }[] {
  group.updateMatrixWorld(true);
  const invRoot = new THREE.Matrix4().copy(group.matrixWorld).invert();
  const relMat = new THREE.Matrix4();

  const buckets = new Map<string, { material: THREE.Material; geos: THREE.BufferGeometry[] }>();

  const toFloatAttr = (attr: THREE.BufferAttribute): THREE.Float32BufferAttribute => {
    const arr = new Float32Array(attr.count * attr.itemSize);
    for (let i = 0; i < attr.count; i++) {
      for (let k = 0; k < attr.itemSize; k++) {
        arr[i * attr.itemSize + k] = attr.getComponent(i, k);
      }
    }
    return new THREE.Float32BufferAttribute(arr, attr.itemSize);
  };

  group.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.visible || Array.isArray(mesh.material)) return;
    const mat = mesh.material as THREE.MeshStandardMaterial;
    relMat.multiplyMatrices(invRoot, mesh.matrixWorld);

    const src = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry;
    const posSrc = src.attributes.position as THREE.BufferAttribute | undefined;
    if (!posSrc) return;
    const count = posSrc.count;

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', toFloatAttr(posSrc));
    if (src.attributes.normal) {
      g.setAttribute('normal', toFloatAttr(src.attributes.normal as THREE.BufferAttribute));
    } else {
      g.computeVertexNormals();
    }
    if (src.attributes.uv) {
      g.setAttribute('uv', toFloatAttr(src.attributes.uv as THREE.BufferAttribute));
    } else {
      g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(count * 2), 2));
    }
    if (mat.vertexColors) {
      if (src.attributes.color) {
        g.setAttribute('color', toFloatAttr(src.attributes.color as THREE.BufferAttribute));
      } else {
        g.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(count * 3).fill(1), 3));
      }
    }
    if (mesh.geometry.index) src.dispose();

    g.applyMatrix4(relMat);
    if (relMat.determinant() < 0) {
      for (const attr of Object.values(g.attributes) as THREE.BufferAttribute[]) {
        for (let i = 0; i < count; i += 3) {
          for (let k = 0; k < attr.itemSize; k++) {
            const tmp = attr.getComponent(i, k);
            attr.setComponent(i, k, attr.getComponent(i + 1, k));
            attr.setComponent(i + 1, k, tmp);
          }
        }
      }
    }

    const key = mat.uuid;
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { material: mat, geos: [] };
      buckets.set(key, bucket);
    }
    bucket.geos.push(g);
  });

  const out: { geometry: THREE.BufferGeometry; material: THREE.Material }[] = [];
  for (const { material, geos } of buckets.values()) {
    const merged = geos.length === 1 ? geos[0] : mergeGeometries(geos, false);
    if (merged) {
      if (geos.length > 1) geos.forEach((g) => g.dispose());
      merged.computeBoundingSphere();
      merged.computeBoundingBox();
      out.push({ geometry: merged, material });
    } else {
      for (const g of geos) {
        g.computeBoundingSphere();
        g.computeBoundingBox();
        out.push({ geometry: g, material });
      }
    }
  }
  return out;
}

interface PathSample {
  points: [number, number][];
  cumLen: number[];
  totalLen: number;
  width: number;
}

interface TrafficAgent {
  pathIdx: number;
  dist: number;
  dir: 1 | -1;
  speed: number;
  laneOffset: number;
  kind: 'motorbike' | 'car';
  variant: number; // 0..4 for cars, 0 for vespa
  colorIdx: number;
  typeIdx: number;
}

interface BoatAgent {
  group: THREE.Group;
  xCenter: number;
  zStart: number;
  zEnd: number;
  t: number;
  dir: 1 | -1;
  speed: number;
  phase: number;
  isCruise: boolean;
  isBasket?: boolean;
  cabinMats: THREE.MeshStandardMaterial[];
  trimMats: THREE.MeshStandardMaterial[];
  flagCloth?: THREE.Mesh;
}

interface SeabirdAgent {
  cx: number;
  cz: number;
  alt: number;
  radius: number;
  angle: number;
  angularSpeed: number;
  flapPhase: number;
  flapSpeed: number;
  scale: number;
}

interface InstancedFleetBucket {
  mesh: THREE.InstancedMesh;
  isPaint: boolean;
}

interface InstancedFleet {
  buckets: InstancedFleetBucket[];
  emissiveMats: THREE.MeshStandardMaterial[];
  cap: number;
  count: number;
}

interface NearPedRig {
  group: THREE.Group;
  kind: 'ual' | 'modular';
  mixer?: THREE.AnimationMixer;
  walkAction?: THREE.AnimationAction;
  bones?: {
    hips?: THREE.Object3D;
    torso?: THREE.Object3D;
    uLegL?: THREE.Object3D;
    lLegL?: THREE.Object3D;
    uLegR?: THREE.Object3D;
    lLegR?: THREE.Object3D;
    uArmL?: THREE.Object3D;
    lArmL?: THREE.Object3D;
    uArmR?: THREE.Object3D;
    lArmR?: THREE.Object3D;
  };
  basePosY?: number;
  baseQuats?: Map<string, THREE.Quaternion>;
  phase: number;
}

const BIKE_COLORS = [
  0xa31621, // Vietnamese crimson
  0x181c22, // Obsidian black
  0xc8cdd2, // Metallic silver
  0x1f4f46, // Emerald teal
  0xeae7df, // Pearl cream
  0x1b3a63, // Coastal navy
  0xb8562b, // Terracotta
];

const CAR_COLORS = [
  0x008b45, // Mai Linh emerald green
  0xf2f4f7, // Vinasun crisp white
  0xc5ccd2, // Grab silver
  0x008b45, // Mai Linh emerald green (extra weight for Da Nang!)
  0xf2f4f7, // Vinasun white
  0x191d22, // Obsidian black
  0x8b1a21, // Deep crimson
  0x1d3b62, // Slate blue
  0xdca315, // Taxi gold
];

const RIDER_JACKETS = [0x2c4257, 0xd9d6cc, 0x6b2a26, 0x3e5a45, 0xb7a98d, 0x1f2329, 0x8aa0b0];
const SHIRTS = [0xd8d6cf, 0x31485f, 0x8c2f2a, 0x4d6b52, 0xb99a5b, 0x20242b, 0x7c93a8, 0xc9b7a6];

const CAR_FLEET_KEYS = ['hondaCity', 'toyotaCamry', 'hondaCivic', 'hyundaiTucson', 'suzukiCarry'] as const;
const FAR_CAR_KEYS = ['kenneySedan', 'kenneyTaxi', 'kenneySuv'] as const;

/**
 * Ambient Da Nang City Life powered by open-license GitHub GLBs & batched InstancedMeshes:
 *  - Real Da Nang cars (Honda City, Toyota Camry, Civic, Tucson, Suzuki Carry) in Mai Linh / Vinasun / Grab colors
 *  - Detailed Vespa xe máy scooters (moving & parked) with baked Quaternius riders & helmets
 *  - Far-LOD Kenney vehicles for crisp low-draw-call distant traffic
 *  - Real Han River cruise ships, fast ferries, Vietnamese coastal fishing boats & thuyền thúng basket boats
 *  - Real animated GLB near pedestrians (with nón lá) + upgraded knee-bend GPU-animated distant crowd
 *  - 28 Soaring Coastal Seabirds over My Khe Beach & Son Tra
 */
export class AmbientLife {
  readonly group = new THREE.Group();

  private readonly world: WorldQuery;
  private readonly paths: PathSample[] = [];
  private readonly traffic: TrafficAgent[] = [];
  private readonly boats: BoatAgent[] = [];
  private readonly birds: SeabirdAgent[] = [];
  private disposed = false;

  readonly trafficGroup = new THREE.Group();
  private readonly boatsGroup = new THREE.Group();

  // Real GLB instanced fleets (shared between moving + parked vehicles!)
  private carFleets: (InstancedFleet | null)[] = [null, null, null, null, null];
  private farCarFleets: (InstancedFleet | null)[] = [null, null, null];
  private vespaFleet: InstancedFleet | null = null;
  private riderMeshes: THREE.InstancedMesh[] = []; // baked Driving_Loop walker + half-helmet (2-3 draw calls)

  // Lightweight fallback LodInstances (used during async GLB load & far scooter silhouettes)
  private farBikes!: LodInstances;
  private fallbackBikes!: LodInstances;
  private fallbackBikeRiders!: LodInstances;
  private fallbackCars!: LodInstances;
  private fallbackParkedBikes!: LodInstances;
  private fallbackParkedCars!: LodInstances;
  private bikeU!: M.ModelUniforms;
  private carU!: M.ModelUniforms;
  private trafficGlbsReady = false;
  private farCarsReady = false;
  private vespaReady = false;

  // Pedestrians: near real cloned GLB rigs + distant upgraded GPU-animated crowd
  private readonly nearPedsGroup = new THREE.Group();
  private nearPeds: NearPedRig[] = [];
  private walkers!: THREE.InstancedMesh;
  private walkerU!: M.ModelUniforms;

  private readonly spots: { x: number; z: number; yaw: number; car: boolean; variant: number; tint: number }[] = [];
  private readonly walkPaths: { ax: number; az: number; bx: number; bz: number; len: number; seed: number }[] = [];
  private nearWalk: number[] = [];
  private nearSpots: typeof this.spots = [];
  private readonly viewer = new THREE.Vector3(1e9, 0, 0);
  private readonly lastParked = new THREE.Vector3(1e9, 0, 0);
  private readonly frustum = new THREE.Frustum();

  // Instanced flapping seabirds (2 draw calls total)
  private birdLeftWings!: THREE.InstancedMesh;
  private birdRightWings!: THREE.InstancedMesh;

  private readonly dummy = new THREE.Object3D();
  private readonly dummy2 = new THREE.Object3D();
  private readonly tmpColor = new THREE.Color();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly xAxis = new THREE.Vector3(1, 0, 0);
  private readonly yAxis = new THREE.Vector3(0, 1, 0);
  private readonly zAxis = new THREE.Vector3(0, 0, 1);

  private readonly countMotorbikes = quality.level === 'low' ? 60 : 130;
  private readonly countCars = quality.level === 'low' ? 28 : 64;
  private readonly nearCarDist = quality.level === 'low' ? 68 : 95;
  private readonly nearBikeDist = quality.level === 'low' ? 56 : 75;
  private readonly nearPedCount = quality.level === 'low' ? 8 : 16;

  constructor(world: WorldQuery, roadsData?: RoadsData) {
    this.world = world;
    this.group.name = 'AmbientLife';
    this.group.add(this.trafficGroup, this.boatsGroup, this.nearPedsGroup);

    this.extractRoadPaths(roadsData);
    this.buildTrafficDataAndFallbacks();
    this.buildStreetLife(roadsData);
    this.buildBasketBoats();
    this.buildSeabirds();

    // Load all real GLBs asynchronously in parallel
    void this.loadBoatsGLB();
    void this.loadTrafficGLBs();
    void this.loadNearPedestriansGLB();
  }

  get trafficCount(): number {
    return this.traffic.length;
  }

  get boatCount(): number {
    return this.boats.length;
  }

  get birdCount(): number {
    return this.birds.length;
  }

  private addPath(points: [number, number][], width: number): void {
    if (points.length < 2) return;
    const cumLen = [0];
    let total = 0;
    for (let i = 1; i < points.length; i++) {
      const dx = points[i][0] - points[i - 1][0];
      const dz = points[i][1] - points[i - 1][1];
      total += Math.hypot(dx, dz);
      cumLen.push(total);
    }
    if (total < 140) return;
    this.paths.push({ points, cumLen, totalLen: total, width });
  }

  private extractRoadPaths(roadsData?: RoadsData): void {
    this.addPath([[-337, -1], [340, -24]], 37.5);
    this.addPath([[-337, -1], [340, -24]], 37.5);
    this.addPath([[-284, -1200], [236, -1270]], 19.5);
    this.addPath([[-108, 1231], [641, 1126]], 34.5);
    this.addPath([[-1337, -3170], [83, -4206]], 22.0);

    if (roadsData?.roads?.length) {
      const candidates = roadsData.roads
        .filter(
          (r) =>
            (r.cls === 'primary' || r.cls === 'secondary' || r.cls === 'trunk') &&
            !r.bridge &&
            r.points.length >= 3
        )
        .map((r) => {
          let len = 0;
          for (let i = 1; i < r.points.length; i++) {
            len += Math.hypot(r.points[i][0] - r.points[i - 1][0], r.points[i][1] - r.points[i - 1][1]);
          }
          return { road: r, len };
        })
        .filter((c) => c.len >= 220)
        .sort((a, b) => b.len - a.len)
        .slice(0, 70);

      for (const c of candidates) {
        this.addPath(c.road.points, Math.max(8, c.road.width || 12));
      }
    }

    if (this.paths.length < 6) {
      const [vng1x, vng1z] = latLonToWorld(16.046, 108.2465);
      const [vng2x, vng2z] = latLonToWorld(16.075, 108.2455);
      this.addPath([[vng1x, vng1z], [vng2x, vng2z]], 20);
      const [bd1x, bd1z] = latLonToWorld(16.048, 108.2248);
      const [bd2x, bd2z] = latLonToWorld(16.082, 108.2232);
      this.addPath([[bd1x, bd1z], [bd2x, bd2z]], 14);
    }
  }

  private samplePath(path: PathSample, dist: number): { x: number; z: number; tx: number; tz: number } {
    const d = Math.max(0, Math.min(path.totalLen, dist));
    const cum = path.cumLen;
    let i = 0;
    while (i < cum.length - 2 && cum[i + 1] < d) i++;
    const segLen = Math.max(0.001, cum[i + 1] - cum[i]);
    const f = (d - cum[i]) / segLen;
    const a = path.points[i];
    const b = path.points[i + 1];
    return {
      x: a[0] + (b[0] - a[0]) * f,
      z: a[1] + (b[1] - a[1]) * f,
      tx: (b[0] - a[0]) / segLen,
      tz: (b[1] - a[1]) / segLen,
    };
  }

  private buildTrafficDataAndFallbacks(): void {
    this.trafficGroup.name = 'Traffic';
    const sc = M.scooter();
    const bikeMat = M.createModelMaterial();
    this.bikeU = bikeMat.uniforms;
    const bikeFull = M.merge([
      sc.body,
      sc.fork.clone().translate(...M.SCOOTER_FORK),
      sc.wheel.clone().translate(...M.SCOOTER_FORK),
      sc.wheel.clone().translate(...M.SCOOTER_REAR),
    ]);
    // Far low-poly silhouette for scooters past nearBikeDist (1 draw call!)
    this.farBikes = new LodInstances(
      this.trafficGroup,
      'FarBikes',
      bikeMat.mat,
      [{ geo: bikeFull, max: 540, shadow: false }],
      this.countMotorbikes + 90
    );
    this.fallbackBikes = new LodInstances(
      this.trafficGroup,
      'FallbackBikes',
      bikeMat.mat,
      [{ geo: bikeFull, max: 540, shadow: true }],
      this.countMotorbikes
    );
    this.fallbackBikeRiders = new LodInstances(
      this.trafficGroup,
      'FallbackRiders',
      M.createModelMaterial().mat,
      [{ geo: M.rider({ hat: 'helmet' }), max: 540, shadow: false }],
      this.countMotorbikes
    );

    const carMat = M.createModelMaterial({ car: true });
    this.carU = carMat.uniforms;
    const wheelGeo = M.wheel(0.335, 0.225, 10);
    const carFull = M.merge([M.carBody(), ...M.CAR_WHEELS.map((w) => wheelGeo.clone().translate(...w))]);
    this.fallbackCars = new LodInstances(
      this.trafficGroup,
      'FallbackCars',
      carMat.mat,
      [{ geo: carFull, max: 650, shadow: true }],
      this.countCars
    );
    this.fallbackParkedBikes = new LodInstances(
      this.trafficGroup,
      'FallbackParkedBikes',
      bikeMat.mat,
      [{ geo: bikeFull, max: 140, shadow: false }],
      quality.level === 'low' ? 24 : 70
    );
    this.fallbackParkedCars = new LodInstances(
      this.trafficGroup,
      'FallbackParkedCars',
      carMat.mat,
      [{ geo: carFull, max: 140, shadow: false }],
      quality.level === 'low' ? 6 : 20
    );

    // Distant GPU-animated pedestrians (upgraded anatomical knee-bend + elbow-bend shader!)
    const wm = M.createModelMaterial({ walk: true });
    this.walkerU = wm.uniforms;
    const nw = quality.level === 'low' ? 14 : 44;
    this.walkers = new THREE.InstancedMesh(M.human({ hat: 'none', pants: 0x2a3140 }).crowd, wm.mat, nw);
    this.walkers.frustumCulled = false;
    this.walkers.castShadow = this.walkers.receiveShadow = true;
    this.walkers.name = 'Pedestrians';
    this.trafficGroup.add(this.walkers);
    for (let i = 0; i < nw; i++) this.walkers.setColorAt(i, this.tmpColor.setHex(SHIRTS[i % SHIRTS.length]));
    this.walkers.count = 0;

    for (let i = 0; i < this.countMotorbikes; i++) {
      const pathIdx = i < 12 ? i % Math.min(4, this.paths.length) : i % this.paths.length;
      const path = this.paths[pathIdx];
      const dir: 1 | -1 = i % 2 === 0 ? 1 : -1;
      const laneOffset = path.width > 28 ? 5.5 + (i % 3) * 3.0 : Math.min(path.width * 0.28, 3.2);
      this.traffic.push({
        pathIdx,
        dist: Math.random() * path.totalLen,
        dir,
        speed: 10 + Math.random() * 8.5,
        laneOffset,
        kind: 'motorbike',
        variant: 0,
        colorIdx: i % BIKE_COLORS.length,
        typeIdx: i,
      });
    }

    for (let i = 0; i < this.countCars; i++) {
      const pathIdx = i < 8 ? i % Math.min(4, this.paths.length) : (i * 3) % this.paths.length;
      const path = this.paths[pathIdx];
      const dir: 1 | -1 = i % 2 === 0 ? 1 : -1;
      const laneOffset = path.width > 28 ? 7.2 + (i % 2) * 3.8 : Math.min(path.width * 0.25, 2.8);
      // Mix: Honda City, Toyota Camry, Honda Civic, Hyundai Tucson, Suzuki Carry
      const r = i % 10;
      const variant = r < 3 ? 0 : r < 5 ? 1 : r < 7 ? 2 : r < 9 ? 3 : 4;
      this.traffic.push({
        pathIdx,
        dist: Math.random() * path.totalLen,
        dir,
        speed: 12 + Math.random() * 9.5,
        laneOffset,
        kind: 'car',
        variant,
        colorIdx: i % CAR_COLORS.length,
        typeIdx: i,
      });
    }
  }

  private buildStreetLife(roads?: RoadsData): void {
    const drivableCls = new Set([
      'motorway', 'motorway_link', 'trunk', 'trunk_link',
      'primary', 'primary_link', 'secondary', 'secondary_link',
      'tertiary', 'tertiary_link', 'residential', 'unclassified',
      'service', 'living_street',
    ]);
    interface RoadSeg { ax: number; az: number; bx: number; bz: number; half: number; roadIdx: number }
    const cellSize = 28;
    const grid = new Map<string, RoadSeg[]>();
    const allRoads = roads?.roads ?? [];
    for (let rIdx = 0; rIdx < allRoads.length; rIdx++) {
      const r = allRoads[rIdx];
      if (r.bridge || !drivableCls.has(r.cls)) continue;
      const half = (r.width || 7) / 2;
      for (let i = 1; i < r.points.length; i++) {
        const [ax, az] = r.points[i - 1], [bx, bz] = r.points[i];
        const seg: RoadSeg = { ax, az, bx, bz, half, roadIdx: rIdx };
        const pad = half + 3.0;
        const minX = Math.floor((Math.min(ax, bx) - pad) / cellSize);
        const maxX = Math.floor((Math.max(ax, bx) + pad) / cellSize);
        const minZ = Math.floor((Math.min(az, bz) - pad) / cellSize);
        const maxZ = Math.floor((Math.max(az, bz) + pad) / cellSize);
        for (let cx = minX; cx <= maxX; cx++) {
          for (let cz = minZ; cz <= maxZ; cz++) {
            const k = `${cx},${cz}`;
            let list = grid.get(k);
            if (!list) { list = []; grid.set(k, list); }
            list.push(seg);
          }
        }
      }
    }
    const hitsOtherRoad = (x: number, z: number, roadIdx: number, margin: number): boolean => {
      const cx = Math.floor(x / cellSize), cz = Math.floor(z / cellSize);
      const list = grid.get(`${cx},${cz}`);
      if (!list) return false;
      for (let i = 0; i < list.length; i++) {
        const s = list[i];
        if (s.roadIdx === roadIdx) continue;
        const dx = s.bx - s.ax, dz = s.bz - s.az;
        const lenSq = dx * dx + dz * dz;
        const t = lenSq > 1e-4 ? Math.max(0, Math.min(1, ((x - s.ax) * dx + (z - s.az) * dz) / lenSq)) : 0;
        const px = s.ax + dx * t, pz = s.az + dz * t;
        const lim = s.half + margin;
        if ((x - px) * (x - px) + (z - pz) * (z - pz) < lim * lim) return true;
      }
      return false;
    };

    let n = 5;
    const rnd = () => {
      n = (Math.imul(n, 1664525) + 1013904223) >>> 0;
      return n / 4294967296;
    };
    for (let rIdx = 0; rIdx < allRoads.length; rIdx++) {
      const r = allRoads[rIdx];
      if (r.bridge || !['residential', 'tertiary', 'secondary', 'primary'].includes(r.cls)) continue;
      const half = (r.width || 7) / 2;
      for (let i = 1; i < r.points.length; i++) {
        const [ax, az] = r.points[i - 1], [bx, bz] = r.points[i];
        const L = Math.hypot(bx - ax, bz - az);
        if (L < 14) continue;
        const tx = (bx - ax) / L, tz = (bz - az) / L;
        for (const sd of [-1, 1]) {
          const nx = -tz * sd, nz = tx * sd;
          const w = half + 1.0;
          const wax = ax + nx * w + tx * 5, waz = az + nz * w + tz * 5;
          const wbx = bx + nx * w - tx * 5, wbz = bz + nz * w - tz * 5;
          const wmx = (wax + wbx) * 0.5, wmz = (waz + wbz) * 0.5;
          if (!hitsOtherRoad(wmx, wmz, rIdx, 0.35)) {
            this.walkPaths.push({ ax: wax, az: waz, bx: wbx, bz: wbz, len: L - 10, seed: rnd() });
          }
          for (let s = 8 + rnd() * 14; s < L - 8; s += 12 + rnd() * 34) {
            if (rnd() < 0.2 && r.cls !== 'residential') {
              const o = half - 1.15;
              const sx = ax + tx * s + nx * o, sz = az + tz * s + nz * o;
              if (!hitsOtherRoad(sx, sz, rIdx, 1.0)) {
                this.spots.push({
                  x: sx,
                  z: sz,
                  yaw: Math.atan2(-tx * -sd, -tz * -sd),
                  car: true,
                  variant: Math.floor(rnd() * 5),
                  tint: rnd(),
                });
              }
            } else {
              const c = 2 + Math.floor(rnd() * 5);
              for (let k = 0; k < c && s + k * 0.72 < L - 6; k++) {
                const o = half + 1.25 + rnd() * 0.12;
                const sx = ax + tx * (s + k * 0.72) + nx * o;
                const sz = az + tz * (s + k * 0.72) + nz * o;
                if (hitsOtherRoad(sx, sz, rIdx, 0.65)) continue;
                this.spots.push({
                  x: sx,
                  z: sz,
                  yaw: Math.atan2(-nx, -nz) + (rnd() - 0.5) * 0.25,
                  car: false,
                  variant: 0,
                  tint: rnd(),
                });
              }
            }
          }
        }
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Async Real GLB Asset Loading
  // ---------------------------------------------------------------------------

  private async buildFleet(
    key: keyof typeof MODEL_MANIFEST,
    cap: number,
    options: { castShadow: boolean; tintBody: boolean }
  ): Promise<InstancedFleet | null> {
    const entry = MODEL_MANIFEST[key] as {
      url: string;
      rotateY: number;
      targetLength?: number;
      paintMaterials?: string[];
      clearcoatMaterials?: string[];
      emissiveMaterials?: string[];
    };
    const repaint: Record<string, THREE.ColorRepresentation> = {};
    if (options.tintBody && entry.paintMaterials?.length) {
      for (const pn of entry.paintMaterials) repaint[pn] = '#ffffff';
    }
    const inst = await instantiateModel(entry.url, {
      rotateY: entry.rotateY,
      targetLength: entry.targetLength,
      groundY: 0,
      repaintMaterials: Object.keys(repaint).length ? repaint : undefined,
      clearcoatMaterials: entry.clearcoatMaterials,
      emissiveMaterials: entry.emissiveMaterials,
    });
    if (this.disposed) return null;

    // Hide parked vespa centre stand so moving/parked scooters sit cleanly on tires
    if (key === 'vespa') {
      inst.group.traverse((obj) => {
        if (obj.name.includes('centre-stand') || obj.name.includes('stand-shoe')) obj.visible = false;
      });
    }
    // Strip floating detached Turkish license plate ('34 YN 01') exported outside Suzuki Carry chassis
    if (key === 'suzukiCarry') {
      const box = new THREE.Box3();
      const ctr = new THREE.Vector3();
      const sz = new THREE.Vector3();
      inst.group.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (!mesh.isMesh) return;
        box.setFromObject(mesh, true);
        if (box.isEmpty()) return;
        box.getCenter(ctr);
        box.getSize(sz);
        if ((mesh.material as THREE.Material)?.name === 'Zemin' || (Math.hypot(ctr.x, ctr.z) > 1.8 && sz.y < 0.5)) {
          mesh.visible = false;
        }
      });
    }

    const paintSet = new Set(options.tintBody ? entry.paintMaterials ?? [] : []);
    const extracted = extractFloatInstancedMeshes(inst.group);
    const buckets: InstancedFleetBucket[] = [];

    for (const { geometry, material } of extracted) {
      const std = material as THREE.MeshStandardMaterial;
      const isPaint = paintSet.has(std.name);
      const im = new THREE.InstancedMesh(geometry, std, cap);
      im.frustumCulled = false;
      im.castShadow = options.castShadow;
      im.receiveShadow = true;
      im.count = 0;
      im.visible = false;
      im.name = `${String(key)}_${std.name || 'part'}`;
      if (isPaint) {
        im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3).fill(1), 3);
      }
      this.trafficGroup.add(im);
      buckets.push({ mesh: im, isPaint });
    }

    return {
      buckets,
      emissiveMats: inst.emissiveMats,
      cap,
      count: 0,
    };
  }

  private async loadTrafficGLBs(): Promise<void> {
    // Load near detailed cars, far Kenney cars, Vespa, and baked Driving_Loop rider in parallel
    const carPromises = CAR_FLEET_KEYS.map((k) =>
      this.buildFleet(k, 40, { castShadow: true, tintBody: true }).catch(() => null)
    );
    const farCarPromises = FAR_CAR_KEYS.map((k) =>
      this.buildFleet(k, this.countCars + 20, { castShadow: false, tintBody: false }).catch(() => null)
    );
    const vespaPromise = this.buildFleet('vespa', this.countMotorbikes + 90, { castShadow: true, tintBody: true }).catch(() => null);
    const riderPromise = this.buildBakedRiderMeshes().catch(() => null);

    const [cars, farCars, vespa, riders] = await Promise.all([
      Promise.all(carPromises),
      Promise.all(farCarPromises),
      vespaPromise,
      riderPromise,
    ]);
    if (this.disposed) return;

    this.carFleets = cars;
    this.trafficGlbsReady = cars.some(Boolean);
    if (this.trafficGlbsReady) {
      this.fallbackCars.meshes.forEach((m) => (m.visible = false));
      this.fallbackParkedCars.meshes.forEach((m) => (m.visible = false));
    }

    this.farCarFleets = farCars;
    this.farCarsReady = farCars.some(Boolean);

    if (vespa) {
      this.vespaFleet = vespa;
      this.vespaReady = true;
      this.fallbackBikes.meshes.forEach((m) => (m.visible = false));
      this.fallbackParkedBikes.meshes.forEach((m) => (m.visible = false));
    }

    if (riders && riders.length) {
      this.riderMeshes = riders;
      this.fallbackBikeRiders.meshes.forEach((m) => (m.visible = false));
    }
  }

  /**
   * Bakes the real Quaternius `walker_animated.glb` `Driving_Loop` skeletal pose once into
   * 3 lightweight InstancedMeshes (jacket body tinted per instance, dark jeans/joints, glossy half-helmet).
   */
  private async buildBakedRiderMeshes(): Promise<THREE.InstancedMesh[]> {
    const inst = await instantiateModel(MODEL_MANIFEST.walkerAnimated.url, {
      rotateY: Math.PI,
      targetHeight: 1.68,
      groundY: 0,
      skinned: true,
    });
    const mixer = new THREE.AnimationMixer(inst.group);
    const clip = inst.animations.find((c) => c.name === 'Driving_Loop') ?? inst.animations.find((c) => c.name === 'Sitting_Idle_Loop');
    if (clip) {
      mixer.clipAction(clip).play();
      mixer.update(0.15);
    }
    inst.group.position.set(0, 0.18, 0.02);
    inst.group.rotation.x = -0.08;
    inst.group.updateMatrixWorld(true);

    const out: THREE.InstancedMesh[] = [];
    const cap = this.countMotorbikes;
    const v = new THREE.Vector3();
    const nrm = new THREE.Vector3();

    inst.group.traverse((obj) => {
      const sk = obj as THREE.SkinnedMesh;
      if (!sk.isSkinnedMesh) return;
      sk.skeleton.update();
      const src = sk.geometry.index ? sk.geometry.toNonIndexed() : sk.geometry.clone();
      const count = src.attributes.position.count;
      const posArr = new Float32Array(count * 3);
      const nrmArr = new Float32Array(count * 3);
      // Sample posed positions via Three.js built-in SkinnedMesh.applyBoneTransform
      const posAttr = src.attributes.position as THREE.BufferAttribute;
      const nrmAttr = src.attributes.normal as THREE.BufferAttribute | undefined;
      const skinIdx = src.attributes.skinIndex as THREE.BufferAttribute | undefined;
      const skinWt = src.attributes.skinWeight as THREE.BufferAttribute | undefined;
      const tmpSk = new THREE.SkinnedMesh(src, sk.material);
      tmpSk.bind(sk.skeleton, sk.bindMatrix);
      tmpSk.matrixWorld.copy(sk.matrixWorld);
      const normalMat = new THREE.Matrix3().getNormalMatrix(sk.matrixWorld);
      for (let i = 0; i < count; i++) {
        v.fromBufferAttribute(posAttr, i);
        if (skinIdx && skinWt) tmpSk.applyBoneTransform(i, v);
        v.applyMatrix4(sk.matrixWorld);
        posArr[i * 3] = v.x;
        posArr[i * 3 + 1] = v.y;
        posArr[i * 3 + 2] = v.z;
        if (nrmAttr) {
          nrm.fromBufferAttribute(nrmAttr, i).applyMatrix3(normalMat).normalize();
          nrmArr[i * 3] = nrm.x;
          nrmArr[i * 3 + 1] = nrm.y;
          nrmArr[i * 3 + 2] = nrm.z;
        }
      }
      const baked = new THREE.BufferGeometry();
      baked.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
      if (nrmAttr) baked.setAttribute('normal', new THREE.BufferAttribute(nrmArr, 3));
      else baked.computeVertexNormals();
      baked.computeBoundingSphere();

      const origMat = Array.isArray(sk.material) ? sk.material[0] : sk.material;
      const isMain = (origMat.name || '') === 'M_Main';
      const mat = new THREE.MeshStandardMaterial({
        color: isMain ? 0xffffff : 0x1e242b,
        roughness: isMain ? 0.72 : 0.78,
        metalness: 0.0,
      });
      const im = new THREE.InstancedMesh(baked, mat, cap);
      im.frustumCulled = false;
      im.castShadow = true;
      im.receiveShadow = true;
      im.count = 0;
      im.visible = false;
      if (isMain) {
        im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3).fill(1), 3);
      }
      im.name = `BakedRider_${origMat.name || 'part'}`;
      this.trafficGroup.add(im);
      out.push(im);
    });

    // Add single glossy half-helmet instanced mesh sitting on posed head bone!
    const headBone = inst.group.getObjectByName('Head');
    if (headBone) {
      const hp = new THREE.Vector3();
      headBone.getWorldPosition(hp);
      const hGeo = new THREE.SphereGeometry(0.132, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.58);
      hGeo.scale(0.95, 1.02, 1.1);
      hGeo.translate(hp.x, hp.y + 0.125, hp.z - 0.008);
      const hMat = new THREE.MeshPhysicalMaterial({
        color: 0xffffff,
        roughness: 0.22,
        clearcoat: 1.0,
        clearcoatRoughness: 0.08,
      });
      const hIm = new THREE.InstancedMesh(hGeo, hMat, cap);
      hIm.frustumCulled = false;
      hIm.castShadow = true;
      hIm.count = 0;
      hIm.visible = false;
      hIm.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3).fill(1), 3);
      hIm.name = 'BakedRider_Helmet';
      this.trafficGroup.add(hIm);
      out.push(hIm);
    }

    return out;
  }

  /**
   * Re-tones boat vertex colors cleanly into authentic Da Nang wooden fishing boat palettes
   * while keeping shaded wood/deck/cabin luminance contrast crisp.
   */
  private retoneFishingBoatVertices(group: THREE.Object3D, hullHex: number, trimHex: number): void {
    const hullCol = new THREE.Color(hullHex);
    const trimCol = new THREE.Color(trimHex);
    const creamCol = new THREE.Color(0xefeadd);
    group.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      const geo = mesh.geometry.clone();
      mesh.geometry = geo;
      const pos = geo.attributes.position as THREE.BufferAttribute;
      const col = geo.attributes.color as THREE.BufferAttribute | undefined;
      if (!col) return;
      const arr = new Float32Array(col.count * 3);
      const c = new THREE.Color();
      for (let i = 0; i < col.count; i++) {
        const y = pos.getY(i);
        const r = col.getX(i), g = col.getY(i), b = col.getZ(i);
        const lum = Math.max(0.28, Math.min(1.0, (r * 0.3 + g * 0.59 + b * 0.11) * 1.65));
        if (y < 0.0) {
          c.copy(hullCol).multiplyScalar(lum * 1.15);
        } else if (r > g * 1.35 && r > b * 1.35) {
          c.copy(trimCol).multiplyScalar(lum * 1.1);
        } else if (lum > 0.62) {
          c.copy(creamCol).multiplyScalar(lum);
        } else {
          c.copy(hullCol).lerp(creamCol, 0.35).multiplyScalar(lum * 1.12);
        }
        arr[i * 3] = Math.min(1, c.r);
        arr[i * 3 + 1] = Math.min(1, c.g);
        arr[i * 3 + 2] = Math.min(1, c.b);
      }
      geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
      const std = mesh.material as THREE.MeshStandardMaterial;
      std.color.setHex(0xffffff);
      std.roughness = 0.58;
      std.metalness = 0.05;
      std.vertexColors = true;
    });
  }

  private async loadBoatsGLB(): Promise<void> {
    const [, zSouth] = latLonToWorld(16.0518, 108.2278);
    const [, zNorth] = latLonToWorld(16.087, 108.2255);
    const riverX = -50;
    const neonColors = [0xff2e63, 0x08d9d6, 0xffc837, 0xa855f7, 0x10b981];
    const [seaX, seaMidZ] = latLonToWorld(16.063, 108.258);
    const fishPalettes: [number, number][] = [
      [0x195c98, 0xc82d2d],
      [0x1b7768, 0xd4382c],
      [0x24568a, 0xd99b26],
      [0x1f6e8c, 0xc93131],
      [0x1c6958, 0xe0a82e],
      [0x2a5482, 0xc93a2b],
    ];

    const cruiseTasks = Array.from({ length: 10 }, (_, i) => {
      const useShip = i % 5 !== 2 && i % 5 !== 4; // 6 large cruise ships + 4 sleek fast ferries
      const key = useShip ? 'cruiseShip' : 'fastFerry';
      const entry = MODEL_MANIFEST[key];
      const len = useShip ? 29.0 + (i % 3) * 2.2 : 16.5 + (i % 2) * 1.8;
      return instantiateModel(entry.url, {
        rotateY: entry.rotateY,
        targetLength: len,
        groundY: useShip ? -0.9 : -0.75,
      }).then((inst) => ({ i, useShip, inst }));
    });

    const fishTasks = Array.from({ length: 6 }, (_, i) =>
      instantiateModel(MODEL_MANIFEST.fishingBoat.url, {
        rotateY: MODEL_MANIFEST.fishingBoat.rotateY,
        targetLength: 13.8 + (i % 2) * 2.0,
        groundY: -0.82,
      }).then((inst) => ({ i, inst }))
    );

    const [cruises, fishers] = await Promise.all([
      Promise.allSettled(cruiseTasks),
      Promise.allSettled(fishTasks),
    ]);
    if (this.disposed) return;

    // 10 Han River Cruise Boats & Express Ferries
    for (const res of cruises) {
      if (res.status !== 'fulfilled') continue;
      const { i, useShip, inst } = res.value;
      const bg = new THREE.Group();
      const neon = neonColors[i % neonColors.length];

      // Widen cruise ships slightly so ocean-liner mesh reads as lush Han River multi-deck dinner boat
      if (useShip) {
        inst.group.scale.set(1.42, 0.85, 1.0);
        inst.size.x *= 1.42;
        inst.size.y *= 0.85;
      }

      // Crisp clean marine finish (preserve vertex colors!)
      inst.group.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (!mesh.isMesh) return;
        const std = mesh.material as THREE.MeshStandardMaterial;
        std.color.setHex(0xffffff);
        std.roughness = 0.42;
        std.metalness = 0.14;
      });
      bg.add(inst.group);

      const trimMat = new THREE.MeshStandardMaterial({
        color: neon,
        emissive: neon,
        emissiveIntensity: 0.55,
        roughness: 0.2,
      });
      const cabinMat = new THREE.MeshStandardMaterial({
        color: 0xffe4aa,
        emissive: 0xffaa33,
        emissiveIntensity: 0.4,
        roughness: 0.25,
      });

      // Glowing Da Nang night neon LED ribbons along lower & upper decks (snug to hull flanks!)
      const deckW = inst.size.x * 0.505;
      const len = inst.size.z * 0.72;
      for (const s of [-1, 1]) {
        const stripLo = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.2, len), trimMat);
        stripLo.position.set(s * deckW, useShip ? 1.55 : 0.85, 0.2);
        bg.add(stripLo);

        const stripHi = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.18, len * 0.76), trimMat);
        stripHi.position.set(s * (deckW * 0.88), useShip ? 3.5 : 2.05, 0.3);
        bg.add(stripHi);

        const winBand = new THREE.Mesh(new THREE.BoxGeometry(0.12, useShip ? 0.65 : 0.42, len * 0.68), cabinMat);
        winBand.position.set(s * (deckW * 0.92), useShip ? 2.55 : 1.45, 0.0);
        bg.add(winBand);
      }

      // Stern Vietnamese red-star flag fluttering astern
      const flag = M.createVietnamFlagMesh(useShip ? 2.1 : 1.5, useShip ? 1.38 : 1.0, useShip ? 3.4 : 2.5);
      flag.group.position.set(0, useShip ? 1.8 : 1.0, inst.size.z * 0.45);
      bg.add(flag.group);

      const laneOffset = (i % 2 === 0 ? -1 : 1) * (28 + (i % 3) * 16);
      this.boatsGroup.add(bg);
      this.boats.push({
        group: bg,
        xCenter: riverX + laneOffset,
        zStart: zSouth,
        zEnd: zNorth,
        t: i / 10,
        dir: i % 2 === 0 ? 1 : -1,
        speed: 0.008 + Math.random() * 0.005,
        phase: i * 1.4,
        isCruise: true,
        cabinMats: [cabinMat],
        trimMats: [trimMat],
        flagCloth: flag.cloth,
      });
    }

    // 6 Traditional Colorful Da Nang Coastal Fishing Vessels
    for (const res of fishers) {
      if (res.status !== 'fulfilled') continue;
      const { i, inst } = res.value;
      const fg = new THREE.Group();
      const [hullHex, trimHex] = fishPalettes[i % fishPalettes.length];
      this.retoneFishingBoatVertices(inst.group, hullHex, trimHex);
      fg.add(inst.group);

      // Warm wheelhouse cabin lantern glow at night
      const lampMat = new THREE.MeshStandardMaterial({
        color: 0xffe8b0,
        emissive: 0xffb347,
        emissiveIntensity: 0.3,
        roughness: 0.3,
      });
      const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.24, 10, 8), lampMat);
      lamp.position.set(0, inst.size.y * 0.56, inst.size.z * 0.14);
      fg.add(lamp);

      // Stern Vietnamese red-star flag
      const flag = M.createVietnamFlagMesh(1.65, 1.08, 2.8);
      flag.group.position.set(0, 1.0, inst.size.z * 0.44);
      fg.add(flag.group);

      const bx = seaX + i * 165;
      const zRange = 1400;
      this.boatsGroup.add(fg);
      this.boats.push({
        group: fg,
        xCenter: bx,
        zStart: seaMidZ + zRange,
        zEnd: seaMidZ - zRange,
        t: (i * 0.17) % 1,
        dir: i % 2 === 0 ? 1 : -1,
        speed: 0.005 + Math.random() * 0.004,
        phase: i * 2.1,
        isCruise: false,
        cabinMats: [lampMat],
        trimMats: [],
        flagCloth: flag.cloth,
      });
    }
  }

  /** Adds 5 traditional Vietnamese round bamboo basket boats (thuyền thúng) bobbing near My Khe Beach. */
  private buildBasketBoats(): void {
    const coords: [number, number][] = [
      [16.0604, 108.2496],
      [16.0616, 108.2504],
      [16.0632, 108.2499],
      [16.0585, 108.2502],
      [16.0660, 108.2494],
    ];
    coords.forEach(([lat, lon], i) => {
      const [x, z] = latLonToWorld(lat, lon);
      const b = M.createBasketBoatGroup(1.12 + (i % 2) * 0.18);
      b.position.set(x, -0.14, z);
      b.rotation.y = i * 1.1;
      this.boatsGroup.add(b);
      this.boats.push({
        group: b,
        xCenter: x,
        zStart: z,
        zEnd: z,
        t: 0.5,
        dir: 1,
        speed: 0,
        phase: i * 1.7,
        isCruise: false,
        isBasket: true,
        cabinMats: [],
        trimMats: [],
      });
    });
  }

  /** Loads nearest real animated GLB pedestrians (varied outfits + optional nón lá). */
  private async loadNearPedestriansGLB(): Promise<void> {
    const sources: { key: keyof typeof MODEL_MANIFEST; kind: 'ual' | 'modular'; nonLa: boolean }[] = [
      { key: 'walkerAnimated', kind: 'ual', nonLa: true },
      { key: 'menBeach', kind: 'modular', nonLa: false },
      { key: 'menCasual', kind: 'modular', nonLa: false },
      { key: 'womenCasual', kind: 'modular', nonLa: true },
    ];
    const ualOutfits = [
      { shirt: 0xe6e0d2, collar: 0x1e6b78, shorts: 0x26384d, key: 'ped-1' },
      { shirt: 0xc24941, collar: 0xe8e2d5, shorts: 0x2c3038, key: 'ped-2' },
      { shirt: 0x3b6e58, collar: 0xd8d3c4, shorts: 0x453e35, key: 'ped-3' },
      { shirt: 0x32527b, collar: 0xdedad0, shorts: 0x252b34, key: 'ped-4' },
    ];

    const tasks = Array.from({ length: this.nearPedCount }, (_, i) => {
      const src = sources[i % sources.length];
      const entry = MODEL_MANIFEST[src.key];
      return instantiateModel(entry.url, {
        rotateY: Math.PI, // raw Quaternius characters face +Z -> rotate to -Z forward
        targetHeight: 1.66 + (i % 3) * 0.06,
        groundY: 0,
        skinned: true,
      }).then((inst) => ({ i, src, inst }));
    });

    const results = await Promise.allSettled(tasks);
    if (this.disposed) return;

    for (const r of results) {
      if (r.status !== 'fulfilled') continue;
      const { i, src, inst } = r.value;
      inst.group.visible = false;
      this.nearPedsGroup.add(inst.group);

      // Optional woven Vietnamese nón lá conical straw hat on Head bone (~40% of near crowd).
      // Divide by Head bone world scale because Quaternius Modular rigs carry CharacterArmature scale=100!
      if (src.nonLa || i % 5 === 0) {
        const headBone = inst.group.getObjectByName('Head');
        if (headBone) {
          inst.group.updateMatrixWorld(true);
          const ws = new THREE.Vector3();
          headBone.getWorldScale(ws);
          const inv = ws.y > 1e-4 ? 1 / ws.y : 1;
          const hat = M.createNonLaMesh(0.92);
          hat.scale.setScalar(inv);
          hat.position.set(0, 0.14 * inv, 0.005 * inv);
          headBone.add(hat);
        }
      }

      if (src.kind === 'ual') {
        const pal = ualOutfits[Math.floor(i / sources.length) % ualOutfits.length];
        styleWalkerMaterial(inst.group, {
          ...pal,
          skin: 0xc8926e,
          shoes: 0xe6e4de,
          hair: 0x171412,
        });
        const mixer = new THREE.AnimationMixer(inst.group);
        const clip = inst.animations.find((c) => c.name === 'Walk_Loop') ?? inst.animations[0];
        let walkAction: THREE.AnimationAction | undefined;
        if (clip) {
          walkAction = mixer.clipAction(clip);
          walkAction.play();
          mixer.update((i * 0.27) % clip.duration);
        }
        this.nearPeds.push({
          group: inst.group,
          kind: 'ual',
          mixer,
          walkAction,
          phase: i * 1.13,
        });
      } else {
        // Quaternius modular characters (GLTFLoader strips '.' -> UpperArmL, UpperLegL, etc.)
        const bones: NearPedRig['bones'] = {};
        const baseQuats = new Map<string, THREE.Quaternion>();
        inst.group.traverse((obj) => {
          if (!obj.name) return;
          if (obj.name === 'Hips') bones.hips = obj;
          else if (obj.name === 'Torso') bones.torso = obj;
          else if (obj.name === 'UpperLegL') bones.uLegL = obj;
          else if (obj.name === 'LowerLegL') bones.lLegL = obj;
          else if (obj.name === 'UpperLegR') bones.uLegR = obj;
          else if (obj.name === 'LowerLegR') bones.lLegR = obj;
          else if (obj.name === 'UpperArmL') bones.uArmL = obj;
          else if (obj.name === 'LowerArmL') bones.lArmL = obj;
          else if (obj.name === 'UpperArmR') bones.uArmR = obj;
          else if (obj.name === 'LowerArmR') bones.lArmR = obj;
          if (Object.values(bones).includes(obj)) baseQuats.set(obj.name, obj.quaternion.clone());
        });
        this.nearPeds.push({
          group: inst.group,
          kind: 'modular',
          bones,
          basePosY: bones.hips?.position.y ?? 0,
          baseQuats,
          phase: i * 1.37,
        });
      }
    }
  }

  private buildSeabirds(): void {
    const count = 28;
    const wingGeo = new THREE.BoxGeometry(1.1, 0.08, 0.38);
    wingGeo.translate(0.55, 0, 0);
    const birdMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.7 });

    this.birdLeftWings = new THREE.InstancedMesh(wingGeo, birdMat, count);
    this.birdRightWings = new THREE.InstancedMesh(wingGeo, birdMat, count);
    this.birdLeftWings.frustumCulled = false;
    this.birdRightWings.frustumCulled = false;

    const [beachX, beachZ] = latLonToWorld(16.06, 108.25);
    const [buddhaX, buddhaZ] = latLonToWorld(16.1003, 108.2778);
    const [riverX, riverZ] = latLonToWorld(16.064, 108.2275);

    for (let i = 0; i < count; i++) {
      let cx = beachX;
      let cz = beachZ;
      let alt = 42;
      if (i >= 14 && i < 22) {
        cx = buddhaX - 60;
        cz = buddhaZ + 40;
        alt = Math.max(120, this.world.getTerrainHeight(cx, cz) + 45);
      } else if (i >= 22) {
        cx = riverX;
        cz = riverZ;
        alt = 56;
      }
      this.birds.push({
        cx: cx + (Math.random() - 0.5) * 260,
        cz: cz + (Math.random() - 0.5) * 360,
        alt: alt + Math.random() * 48,
        radius: 55 + Math.random() * 95,
        angle: Math.random() * Math.PI * 2,
        angularSpeed: (0.14 + Math.random() * 0.14) * (i % 2 === 0 ? 1 : -1),
        flapPhase: Math.random() * Math.PI * 2,
        flapSpeed: 5.5 + Math.random() * 2.5,
        scale: 0.9 + Math.random() * 0.7,
      });
    }

    this.group.add(this.birdLeftWings, this.birdRightWings);
  }

  // ---------------------------------------------------------------------------
  // Per-frame Simulation & Instanced Fleet Helpers
  // ---------------------------------------------------------------------------

  private beginFleet(f: InstancedFleet | null): void {
    if (!f) return;
    f.count = 0;
    for (const b of f.buckets) b.mesh.count = 0;
  }

  private addFleet(f: InstancedFleet | null, matrix: THREE.Matrix4, color: THREE.Color | null): boolean {
    if (!f || f.count >= f.cap) return false;
    const idx = f.count++;
    for (const b of f.buckets) {
      b.mesh.setMatrixAt(idx, matrix);
      if (b.isPaint && color) b.mesh.setColorAt(idx, color);
      b.mesh.count = f.count;
    }
    return true;
  }

  private endFleet(f: InstancedFleet | null): void {
    if (!f) return;
    for (const b of f.buckets) {
      b.mesh.visible = f.count > 0;
      b.mesh.instanceMatrix.needsUpdate = true;
      if (b.isPaint && b.mesh.instanceColor) b.mesh.instanceColor.needsUpdate = true;
    }
  }

  private isVisible(x: number, y: number, z: number, d: number, r = 3.5): boolean {
    if (d <= 45) return true;
    const s = new THREE.Sphere(new THREE.Vector3(x, y + 1.0, z), r);
    return this.frustum.intersectsSphere(s);
  }

  setViewer(camera: THREE.PerspectiveCamera): void {
    camera.updateMatrixWorld();
    this.viewer.copy(camera.position);
    this.frustum.setFromProjectionMatrix(
      this.dummy.matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    );
  }

  private updateStreetSpots(): void {
    const v = this.viewer;
    const reach = 120;
    if (Math.hypot(v.x - this.lastParked.x, v.z - this.lastParked.z) > 10) {
      this.lastParked.copy(v);
      this.nearSpots = this.spots
        .filter((s) => Math.abs(s.x - v.x) < reach && Math.abs(s.z - v.z) < reach)
        .sort((a, b) => Math.hypot(a.x - v.x, a.z - v.z) - Math.hypot(b.x - v.x, b.z - v.z));
      this.nearWalk = this.walkPaths
        .map((p, i) => ({
          i,
          d: Math.hypot((p.ax + p.bx) / 2 - v.x, (p.az + p.bz) / 2 - v.z),
          len: p.len,
        }))
        .filter((p) => p.d < reach && p.len > 12)
        .sort((a, b) => a.d - b.d)
        .slice(0, this.walkers.instanceMatrix.count)
        .map((p) => p.i);
    }

    // Add parked cars & scooters grounded EXACTLY on RoadSystem/sidewalk surface (NO +0.32/+0.16 hacks!)
    for (const s of this.nearSpots) {
      const y = this.world.getSurfaceHeight(s.x, s.z);
      if (y < 0.25 || this.world.getRoofHeight(s.x, s.z) > 0) continue;
      const d = Math.hypot(s.x - v.x, y - v.y, s.z - v.z);
      if (!this.isVisible(s.x, y, s.z, d, 2.5)) continue;

      this.dummy.position.set(s.x, y, s.z);
      this.dummy.rotation.set(0, s.yaw, s.car ? 0 : 0.08);
      this.dummy.scale.setScalar(1);
      this.dummy.updateMatrix();

      if (s.car) {
        const col = this.tmpColor.setHex(CAR_COLORS[Math.floor(s.tint * CAR_COLORS.length)]);
        if (this.trafficGlbsReady) {
          const fleet = d < this.nearCarDist
            ? this.carFleets[s.variant % this.carFleets.length] ?? this.farCarFleets[s.variant % 3]
            : this.farCarFleets[s.variant % 3] ?? this.carFleets[s.variant % this.carFleets.length];
          this.addFleet(fleet, this.dummy.matrix, col);
        } else {
          this.fallbackParkedCars.add(this.dummy.matrix, col, v, null);
        }
      } else {
        const col = this.tmpColor.setHex(BIKE_COLORS[Math.floor(s.tint * BIKE_COLORS.length)]);
        if (this.vespaReady && d < this.nearBikeDist) {
          this.addFleet(this.vespaFleet, this.dummy.matrix, col);
        } else if (this.vespaReady) {
          this.farBikes.add(this.dummy.matrix, col, v, null);
        } else {
          this.fallbackParkedBikes.add(this.dummy.matrix, col, v, null);
        }
      }
    }
  }

  private updatePedestrians(dt: number, elapsed: number): void {
    const candidates: { x: number; y: number; z: number; yaw: number; d: number; scale: number; seed: number }[] = [];
    const cap = this.walkers.instanceMatrix.count + this.nearPeds.length;
    const per = this.nearWalk.length ? Math.max(1, Math.floor(cap / this.nearWalk.length)) : 0;

    for (const i of this.nearWalk) {
      const p = this.walkPaths[i];
      for (let q = 0; q < Math.min(per, 4) && candidates.length < cap; q++) {
        const dir = (Math.floor(p.seed * 97) + q) % 2 ? 1 : -1;
        const u = (((p.seed * 7.3 + q * 0.37) * p.len + elapsed * 1.32 * dir) % p.len + p.len) % p.len;
        const x = p.ax + ((p.bx - p.ax) * u) / p.len;
        const z = p.az + ((p.bz - p.az) * u) / p.len;
        const y = this.world.getSurfaceHeight(x, z);
        if (y < 0.25 || this.world.getRoofHeight(x, z) > 0) continue;
        const dx = ((p.bx - p.ax) / p.len) * dir;
        const dz = ((p.bz - p.az) / p.len) * dir;
        const fade = Math.min(1, u * 1.5, (p.len - u) * 1.5);
        const scale = Math.max(0.0001, fade * (0.94 + ((p.seed * 31 + q * 0.3) % 1) * 0.1));
        const d = Math.hypot(x - this.viewer.x, y - this.viewer.y, z - this.viewer.z);
        candidates.push({ x, y, z, yaw: Math.atan2(-dx, -dz), d, scale, seed: p.seed * 17 + q });
      }
    }

    candidates.sort((a, b) => a.d - b.d);

    let rigIdx = 0;
    let instIdx = 0;
    const instCap = this.walkers.instanceMatrix.count;

    for (const c of candidates) {
      // Nearest pedestrians within 58m use real cloned GLB rigs!
      if (rigIdx < this.nearPeds.length && c.d < 58 && c.scale > 0.25) {
        const rig = this.nearPeds[rigIdx++];
        rig.group.visible = true;
        rig.group.position.set(c.x, c.y, c.z);
        rig.group.rotation.set(0, c.yaw, 0);
        rig.group.scale.setScalar(c.scale);
        if (rig.kind === 'ual') {
          rig.mixer?.update(dt);
        } else if (rig.bones && rig.baseQuats) {
          const ph = elapsed * 5.6 + rig.phase;
          const b = rig.bones;
          const bq = rig.baseQuats;
          const setRot = (obj: THREE.Object3D | undefined, axis: THREE.Vector3, ang: number) => {
            if (!obj) return;
            const base = bq.get(obj.name);
            if (!base) return;
            this.tmpQuat.setFromAxisAngle(axis, ang);
            obj.quaternion.copy(base).multiply(this.tmpQuat);
          };
          const sL = Math.sin(ph);
          const sR = Math.sin(ph + Math.PI);
          // Legs: hip swing + backward knee bend during forward swing
          setRot(b.uLegL, this.xAxis, sL * 0.42);
          setRot(b.lLegL, this.xAxis, -(0.06 + Math.pow(Math.max(0, Math.cos(ph)), 1.2) * 0.72));
          setRot(b.uLegR, this.xAxis, sR * 0.42);
          setRot(b.lLegR, this.xAxis, -(0.06 + Math.pow(Math.max(0, Math.cos(ph + Math.PI)), 1.2) * 0.72));
          // Arms: drop down from T-pose around local X axis (-X -> relaxed down along sides!) + opposite swing around Z
          if (b.uArmL && bq.get('UpperArmL')) {
            b.uArmL.quaternion.copy(bq.get('UpperArmL')!);
            b.uArmL.rotateOnAxis(this.xAxis, -1.28);
            b.uArmL.rotateOnAxis(this.zAxis, sR * 0.32);
          }
          if (b.uArmR && bq.get('UpperArmR')) {
            b.uArmR.quaternion.copy(bq.get('UpperArmR')!);
            b.uArmR.rotateOnAxis(this.xAxis, -1.28);
            b.uArmR.rotateOnAxis(this.zAxis, -sL * 0.32);
          }
          setRot(b.lArmL, this.xAxis, 0.22 + Math.max(0, sR) * 0.2);
          setRot(b.lArmR, this.xAxis, 0.22 + Math.max(0, sL) * 0.2);
          setRot(b.torso, this.yAxis, sL * 0.06);
          if (b.hips && rig.basePosY !== undefined) {
            b.hips.position.y = rig.basePosY + Math.abs(Math.sin(ph)) * 0.025;
          }
        }
      } else if (instIdx < instCap) {
        this.dummy.position.set(c.x, c.y, c.z);
        this.dummy.rotation.set(0, c.yaw, 0);
        this.dummy.scale.setScalar(c.scale);
        this.dummy.updateMatrix();
        this.walkers.setMatrixAt(instIdx++, this.dummy.matrix);
      }
    }

    for (let i = rigIdx; i < this.nearPeds.length; i++) {
      this.nearPeds[i].group.visible = false;
    }
    this.walkers.count = instIdx;
    this.walkers.instanceMatrix.needsUpdate = true;
    this.walkerU.uTime.value = elapsed;
  }

  update(dt: number, elapsed: number, nightFactor: number): void {
    // 1) Update emissive headlight / taillight / night glow uniforms
    this.bikeU.uHead.value = 0.8 + nightFactor * 16;
    this.bikeU.uTail.value = 0.3 + nightFactor * 4;
    this.carU.uHead.value = 0.3 + nightFactor * 14;
    this.carU.uTail.value = 0.25 + nightFactor * 4;
    for (const f of this.carFleets) {
      if (!f) continue;
      for (const em of f.emissiveMats) em.emissiveIntensity = nightFactor * 2.8;
    }
    if (this.vespaFleet) {
      for (const em of this.vespaFleet.emissiveMats) em.emissiveIntensity = nightFactor * 2.6;
    }

    // 2) Reset all instanced fleet counters
    this.carFleets.forEach((f) => this.beginFleet(f));
    this.farCarFleets.forEach((f) => this.beginFleet(f));
    this.beginFleet(this.vespaFleet);
    this.farBikes.begin();
    this.fallbackBikes.begin();
    this.fallbackBikeRiders.begin();
    this.fallbackCars.begin();
    this.fallbackParkedBikes.begin();
    this.fallbackParkedCars.begin();

    let riderCount = 0;

    // 3) Update moving road traffic grounded cleanly on RoadSystem / Bridge decks (NO +0.34 hack!)
    for (const a of this.traffic) {
      const path = this.paths[a.pathIdx];
      a.dist += a.dir * a.speed * dt;
      if (a.dist >= path.totalLen) {
        a.dist = path.totalLen;
        a.dir = -1;
      } else if (a.dist <= 0) {
        a.dist = 0;
        a.dir = 1;
      }

      const s = this.samplePath(path, a.dist);
      const fx = s.tx * a.dir;
      const fz = s.tz * a.dir;
      const rx = -fz;
      const rz = fx;
      const wx = s.x + rx * a.laneOffset;
      const wz = s.z + rz * a.laneOffset;
      const wy = Math.max(0.25, this.world.getSurfaceHeight(wx, wz));
      const d = Math.hypot(wx - this.viewer.x, wy - this.viewer.y, wz - this.viewer.z);
      if (!this.isVisible(wx, wy, wz, d, 3.5)) continue;

      const yaw = Math.atan2(-fx, -fz);
      this.dummy.position.set(wx, wy, wz);
      this.dummy.rotation.set(0, yaw, 0);
      this.dummy.scale.set(1, 1, 1);
      this.dummy.updateMatrix();

      if (a.kind === 'motorbike') {
        const col = this.tmpColor.setHex(BIKE_COLORS[a.colorIdx]);
        if (this.vespaReady && d < this.nearBikeDist) {
          this.addFleet(this.vespaFleet, this.dummy.matrix, col);
          if (this.riderMeshes.length && riderCount < this.countMotorbikes) {
            const jCol = this.tmpColor.setHex(RIDER_JACKETS[a.typeIdx % RIDER_JACKETS.length]);
            for (const rm of this.riderMeshes) {
              rm.setMatrixAt(riderCount, this.dummy.matrix);
              if (rm.instanceColor) rm.setColorAt(riderCount, jCol);
            }
            riderCount++;
          }
        } else if (this.vespaReady && d < 520) {
          this.farBikes.add(this.dummy.matrix, col, this.viewer, null);
        } else if (!this.vespaReady) {
          this.fallbackBikes.add(this.dummy.matrix, col, this.viewer, null);
          this.fallbackBikeRiders.add(
            this.dummy.matrix,
            this.tmpColor.setHex(RIDER_JACKETS[a.typeIdx % RIDER_JACKETS.length]),
            this.viewer,
            null
          );
        }
      } else {
        const col = this.tmpColor.setHex(CAR_COLORS[a.colorIdx]);
        if (this.trafficGlbsReady) {
          const fleet = d < this.nearCarDist
            ? this.carFleets[a.variant] ?? this.farCarFleets[a.variant % 3]
            : this.farCarFleets[a.variant % 3] ?? this.carFleets[a.variant];
          this.addFleet(fleet, this.dummy.matrix, col);
        } else {
          this.fallbackCars.add(this.dummy.matrix, col, this.viewer, null);
        }
      }
    }

    // 4) Parked scooters/cars & pedestrians
    this.updateStreetSpots();
    this.updatePedestrians(dt, elapsed);

    // 5) Commit instanced matrices & counts
    this.carFleets.forEach((f) => this.endFleet(f));
    this.farCarFleets.forEach((f) => this.endFleet(f));
    this.endFleet(this.vespaFleet);
    this.farBikes.end();
    this.fallbackBikes.end();
    this.fallbackBikeRiders.end();
    this.fallbackCars.end();
    this.fallbackParkedBikes.end();
    this.fallbackParkedCars.end();

    for (const rm of this.riderMeshes) {
      rm.count = riderCount;
      rm.visible = riderCount > 0;
      rm.instanceMatrix.needsUpdate = true;
      if (rm.instanceColor) rm.instanceColor.needsUpdate = true;
    }

    // 6) Update Han River cruise ships, ferries, fishing vessels & basket boats
    for (const b of this.boats) {
      if (b.isBasket) {
        b.group.position.y = -0.14 + Math.sin(elapsed * 2.1 + b.phase) * 0.08;
        b.group.rotation.z = Math.sin(elapsed * 1.4 + b.phase) * 0.06;
        b.group.rotation.x = Math.cos(elapsed * 1.6 + b.phase) * 0.05;
        continue;
      }

      b.t += b.dir * b.speed * dt;
      if (b.t >= 1) {
        b.t = 1;
        b.dir = -1;
      } else if (b.t <= 0) {
        b.t = 0;
        b.dir = 1;
      }
      const z = THREE.MathUtils.lerp(b.zStart, b.zEnd, b.t);
      const swayX = Math.sin(elapsed * 0.22 + b.phase) * 6;
      const curveX = b.isCruise ? (z > 0 ? z * 0.16 : z < -1400 ? (z + 1400) * 0.15 : 0) : 0;
      b.group.position.set(b.xCenter + curveX + swayX, Math.sin(elapsed * 1.4 + b.phase) * 0.14, z);
      // GLB bows face -Z: moving North (zStart -> zEnd, -Z) => rotation.y = 0
      b.group.rotation.y = b.dir === 1 ? 0 : Math.PI;
      b.group.rotation.z = Math.sin(elapsed * 1.1 + b.phase) * 0.035;
      b.group.rotation.x = Math.cos(elapsed * 1.3 + b.phase) * 0.022;

      for (const cm of b.cabinMats) {
        cm.emissiveIntensity = b.isCruise ? 0.3 + nightFactor * 2.1 : 0.15 + nightFactor * 1.6;
      }
      for (const tm of b.trimMats) {
        tm.emissiveIntensity = 0.35 + nightFactor * 2.6;
      }
      if (b.flagCloth) M.animateVietnamFlag(b.flagCloth, elapsed, b.phase, 0.1);
    }

    // 7) Update soaring coastal seabirds
    for (let i = 0; i < this.birds.length; i++) {
      const bird = this.birds[i];
      bird.angle += bird.angularSpeed * dt;
      const bx = bird.cx + Math.cos(bird.angle) * bird.radius;
      const bz = bird.cz + Math.sin(bird.angle) * bird.radius;
      const by = bird.alt + Math.sin(elapsed * 0.7 + bird.flapPhase) * 4.5;
      const heading = -bird.angle + (bird.angularSpeed > 0 ? Math.PI / 2 : -Math.PI / 2);
      const flap = Math.sin(elapsed * bird.flapSpeed + bird.flapPhase) * 0.55;

      this.dummy.position.set(bx, by, bz);
      this.dummy.rotation.set(0, heading, flap);
      this.dummy.scale.setScalar(bird.scale);
      this.dummy.updateMatrix();
      this.birdRightWings.setMatrixAt(i, this.dummy.matrix);

      this.dummy2.position.set(bx, by, bz);
      this.dummy2.rotation.set(0, heading + Math.PI, flap);
      this.dummy2.scale.setScalar(bird.scale);
      this.dummy2.updateMatrix();
      this.birdLeftWings.setMatrixAt(i, this.dummy2.matrix);
    }
    this.birdLeftWings.instanceMatrix.needsUpdate = true;
    this.birdRightWings.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.disposed = true;
    for (const p of this.nearPeds) p.mixer?.stopAllAction();
    this.group.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
    });
  }
}

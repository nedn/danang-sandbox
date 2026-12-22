import * as THREE from 'three';
import { latLonToWorld } from '../core/geo';
import type { RoadsData, WorldQuery } from '../core/types';
import { quality } from '../render/quality';
import * as M from '../render/models';
import { mergeStaticMeshes } from '../render/mergeStatic';
import { decimate, LodInstances } from '../render/LodInstances';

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
  typeIdx: number; // index within its instanced mesh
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
  cabinMat: THREE.MeshStandardMaterial;
  trimMat?: THREE.MeshStandardMaterial;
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

const BIKE_COLORS = [0x7a0c0c, 0x101113, 0xb9bcc0, 0x14304f, 0xe4e4e0, 0x1d3a2e, 0x5c1016];
const CAR_COLORS = [0xdedfdf, 0x0a0b0c, 0x8b9095, 0xe9e9e6, 0x3a0a0c, 0x12263d, 0x0e4a2a, 0xc8a413];
const BIKE_AXLES = [M.SCOOTER_FORK, M.SCOOTER_REAR];

/**
 * Ambient Da Nang City Life with minimal draw calls:
 *  - Dense Vietnamese motorbike & car traffic cruising real OSM roads + bridges
 *  - 16 Illuminated Han River Dragon Cruise Boats & Coastal Fishing Boats
 *  - 28 Soaring Coastal Seabirds over My Khe Beach & Son Tra
 */
export class AmbientLife {
  readonly group = new THREE.Group();

  private readonly world: WorldQuery;
  private readonly paths: PathSample[] = [];
  private readonly traffic: TrafficAgent[] = [];
  private readonly boats: BoatAgent[] = [];
  private readonly birds: SeabirdAgent[] = [];

  // Each vehicle type is a single merged model, so traffic stays at a handful of draw calls
  readonly trafficGroup = new THREE.Group();
  private bikes!: LodInstances;
  private bikeRiders!: LodInstances;
  private bikeWheels!: LodInstances;
  private cars!: LodInstances;
  private carWheels!: LodInstances;
  private readonly tints = new Map<string, THREE.Color>();
  private readonly frustum = new THREE.Frustum();
  private bikeU!: M.ModelUniforms;
  private carU!: M.ModelUniforms;
  private parkedBikes!: LodInstances;
  private parkedCars!: LodInstances;
  private walkers!: THREE.InstancedMesh;
  private walkerU!: M.ModelUniforms;
  private readonly spots: { x: number; z: number; yaw: number; car: boolean; tint: number }[] = [];
  private readonly walkPaths: { ax: number; az: number; bx: number; bz: number; len: number; seed: number }[] = [];
  private nearWalk: number[] = [];
  private readonly viewer = new THREE.Vector3(1e9, 0, 0);
  private readonly lastParked = new THREE.Vector3(1e9, 0, 0);

  // Instanced flapping seabirds (2 draw calls total!)
  private birdLeftWings!: THREE.InstancedMesh;
  private birdRightWings!: THREE.InstancedMesh;

  private readonly dummy = new THREE.Object3D();
  private readonly dummy2 = new THREE.Object3D();
  private readonly countMotorbikes = quality.level === 'low' ? 60 : 130;
  private readonly countCars = quality.level === 'low' ? 28 : 64;

  constructor(world: WorldQuery, roadsData?: RoadsData) {
    this.world = world;
    this.group.name = 'AmbientLife';

    this.extractRoadPaths(roadsData);
    this.buildTraffic();
    this.buildStreetLife(roadsData);
    this.buildBoats();
    for (const b of this.boats) mergeStaticMeshes(b.group, [b.group], () => undefined); // still at the origin here
    this.buildSeabirds();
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
    // Always include signature iconic bridge corridors aligned to exact OSM endpoints!
    this.addPath([[-337, -1], [340, -24]], 37.5);
    this.addPath([[-337, -1], [340, -24]], 37.5);
    this.addPath([[-284, -1200], [236, -1270]], 19.5);
    this.addPath([[-108, 1231], [641, 1126]], 34.5);
    this.addPath([[-1337, -3170], [83, -4206]], 22.0);

    if (roadsData?.roads?.length) {
      // Pick longest primary/trunk/secondary road segments inside core city
      const candidates = roadsData.roads
        .filter(
          (r) =>
            (r.cls === 'primary' || r.cls === 'secondary' || r.cls === 'trunk') &&
            !r.bridge &&
            r.points.length >= 3,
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

    // Fallback coastal promenade & waterfront if OSM roads weren't loaded
    if (this.paths.length < 6) {
      const [vng1x, vng1z] = latLonToWorld(16.046, 108.2465);
      const [vng2x, vng2z] = latLonToWorld(16.075, 108.2455);
      this.addPath([[vng1x, vng1z], [vng2x, vng2z]], 20);
      const [bd1x, bd1z] = latLonToWorld(16.048, 108.2248);
      const [bd2x, bd2z] = latLonToWorld(16.082, 108.2232);
      this.addPath([[bd1x, bd1z], [bd2x, bd2z]], 14);
    }
  }

  private samplePath(
    path: PathSample,
    dist: number,
  ): { x: number; z: number; tx: number; tz: number } {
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

  private buildTraffic(): void {
    this.trafficGroup.name = 'Traffic';
    this.group.add(this.trafficGroup);
    const lod = (name: string, mat: THREE.Material, n: number, full: THREE.BufferGeometry, simple = full) =>
      new LodInstances(this.trafficGroup, name, mat, [
        { geo: decimate(full, 0.011), max: 28, shadow: true },
        { geo: decimate(simple, 0.05), max: 85, shadow: true },
        { geo: decimate(simple, 0.13), max: 700, shadow: false },
      ], n);
    const sc = M.scooter();
    const bikeMat = M.createModelMaterial();
    this.bikeU = bikeMat.uniforms;
    const bikeGeo = M.merge([sc.body, sc.fork.clone().translate(...M.SCOOTER_FORK)]);
    const bikeFull = M.merge([bikeGeo, sc.wheel.clone().translate(...M.SCOOTER_FORK), sc.wheel.clone().translate(...M.SCOOTER_REAR)]);
    this.bikes = lod('Bikes', bikeMat.mat, this.countMotorbikes, bikeGeo, bikeFull);
    this.bikeRiders = lod('Riders', M.createModelMaterial().mat, this.countMotorbikes, M.rider({ hat: 'helmet' }));
    const wheelMat = M.createModelMaterial().mat;
    this.bikeWheels = new LodInstances(this.trafficGroup, 'BikeWheels', wheelMat, [{ geo: decimate(sc.wheel, 0.008), max: 32, shadow: true }], 40);

    const carMat = M.createModelMaterial({ car: true });
    this.carU = carMat.uniforms;
    const carGeo = M.carBody();
    const wheelGeo = M.wheel(0.335, 0.225, 10);
    const carFull = M.merge([carGeo, ...M.CAR_WHEELS.map((w) => wheelGeo.clone().translate(...w))]);
    this.cars = lod('Cars', carMat.mat, this.countCars, carGeo, carFull);
    this.carWheels = new LodInstances(this.trafficGroup, 'CarWheels', wheelMat, [{ geo: decimate(wheelGeo, 0.008), max: 32, shadow: true }], 60);

    this.parkedBikes = lod('ParkedBikes', M.createModelMaterial().mat, quality.level === 'low' ? 24 : 70, bikeFull);
    this.parkedCars = lod('ParkedCars', M.createModelMaterial({ car: true }).mat, quality.level === 'low' ? 6 : 18, carFull);

    const wm = M.createModelMaterial({ walk: true });
    this.walkerU = wm.uniforms;
    const pc = new THREE.Color();
    const nw = quality.level === 'low' ? 14 : 44;
    this.walkers = new THREE.InstancedMesh(decimate(M.human({ hat: 'none', pants: 0x2a3140 }).crowd, 0.024), wm.mat, nw);
    this.walkers.frustumCulled = false;
    this.walkers.castShadow = this.walkers.receiveShadow = true;
    this.walkers.name = 'Pedestrians';
    this.trafficGroup.add(this.walkers);
    const shirts = [0xd8d6cf, 0x31485f, 0x8c2f2a, 0x4d6b52, 0xb99a5b, 0x20242b, 0x7c93a8, 0xc9b7a6];
    for (let i = 0; i < nw; i++) this.walkers.setColorAt(i, pc.setHex(shirts[i % shirts.length]));
    this.walkers.count = 0;

    for (let i = 0; i < this.countMotorbikes; i++) {
      // Bias ~25% of bikes onto the first 4 iconic bridge paths so bridges look bustling!
      const pathIdx = i < 12 ? i % Math.min(4, this.paths.length) : i % this.paths.length;
      const path = this.paths[pathIdx];
      const dir: 1 | -1 = i % 2 === 0 ? 1 : -1;
      // Right-hand lane offset, staying clear of Dragon Bridge central spine on wide bridges
      const laneOffset = path.width > 28 ? 5.5 + (i % 3) * 3.0 : Math.min(path.width * 0.28, 3.2);
      this.traffic.push({
        pathIdx,
        dist: Math.random() * path.totalLen,
        dir,
        speed: 10 + Math.random() * 8.5,
        laneOffset,
        kind: 'motorbike',
        typeIdx: i,
      });
      this.tints.set(`b${i}`, new THREE.Color(BIKE_COLORS[i % BIKE_COLORS.length]));
      this.tints.set(`r${i}`, new THREE.Color([0x2c4257, 0xd9d6cc, 0x6b2a26, 0x3e5a45, 0xb7a98d, 0x1f2329, 0x8aa0b0][i % 7]));
    }

    for (let i = 0; i < this.countCars; i++) {
      const pathIdx = i < 8 ? i % Math.min(4, this.paths.length) : (i * 3) % this.paths.length;
      const path = this.paths[pathIdx];
      const dir: 1 | -1 = i % 2 === 0 ? 1 : -1;
      const laneOffset = path.width > 28 ? 7.2 + (i % 2) * 3.8 : Math.min(path.width * 0.25, 2.8);
      this.traffic.push({
        pathIdx,
        dist: Math.random() * path.totalLen,
        dir,
        speed: 12 + Math.random() * 9.5,
        laneOffset,
        kind: 'car',
        typeIdx: i,
      });
      this.tints.set(`c${i}`, new THREE.Color(CAR_COLORS[i % CAR_COLORS.length]));
    }

  }

  /** Kerbside parking and pavements to stroll, sampled from the real street network */
  private buildStreetLife(roads?: RoadsData): void {
    let n = 5;
    const rnd = () => {
      n = (Math.imul(n, 1664525) + 1013904223) >>> 0;
      return n / 4294967296;
    };
    for (const r of roads?.roads ?? []) {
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
          this.walkPaths.push({ ax: ax + nx * w + tx * 5, az: az + nz * w + tz * 5, bx: bx + nx * w - tx * 5, bz: bz + nz * w - tz * 5, len: L - 10, seed: rnd() });
          for (let s = 8 + rnd() * 14; s < L - 8; s += 12 + rnd() * 34) {
            if (rnd() < 0.2 && r.cls !== 'residential') {
              const o = half - 1.15;
              this.spots.push({ x: ax + tx * s + nx * o, z: az + tz * s + nz * o, yaw: Math.atan2(-tx * -sd, -tz * -sd), car: true, tint: rnd() });
            } else {
              // Rows of scooters nosed in toward shopfronts
              const c = 2 + Math.floor(rnd() * 5);
              for (let k = 0; k < c && s + k * 0.72 < L - 6; k++) {
                const o = half + 1.25 + rnd() * 0.12;
                this.spots.push({ x: ax + tx * (s + k * 0.72) + nx * o, z: az + tz * (s + k * 0.72) + nz * o, yaw: Math.atan2(-nx, -nz) + (rnd() - 0.5) * 0.25, car: false, tint: rnd() });
              }
            }
          }
        }
      }
    }
  }

  setViewer(camera: THREE.PerspectiveCamera): void {
    camera.updateMatrixWorld();
    this.viewer.copy(camera.position);
    this.frustum.setFromProjectionMatrix(this.dummy.matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  }

  private updateStreetLife(elapsed: number): void {
    const v = this.viewer;
    const reach = 120;
    if (Math.hypot(v.x - this.lastParked.x, v.z - this.lastParked.z) > 10) {
      this.lastParked.copy(v);
      const near = this.spots
        .filter((s) => Math.abs(s.x - v.x) < reach && Math.abs(s.z - v.z) < reach)
        .sort((a, b) => Math.hypot(a.x - v.x, a.z - v.z) - Math.hypot(b.x - v.x, b.z - v.z));
      const tint = new THREE.Color();
      this.parkedBikes.begin();
      this.parkedCars.begin();
      for (const s of near) {
        const y = this.world.getSurfaceHeight(s.x, s.z);
        if (y < 0.4 || this.world.getRoofHeight(s.x, s.z) > 0) continue;
        this.dummy.position.set(s.x, Math.max(0.2, y) + (s.car ? 0.32 : 0.16), s.z);
        this.dummy.rotation.set(0, s.yaw, s.car ? 0 : 0.13);
        this.dummy.scale.setScalar(1);
        this.dummy.updateMatrix();
        const pal = s.car ? CAR_COLORS : BIKE_COLORS;
        (s.car ? this.parkedCars : this.parkedBikes).add(this.dummy.matrix, tint.setHex(pal[Math.floor(s.tint * pal.length)]), v, null);
      }
      this.parkedBikes.end();
      this.parkedCars.end();
      this.nearWalk = this.walkPaths
        .map((p, i) => ({ i, d: Math.hypot((p.ax + p.bx) / 2 - v.x, (p.az + p.bz) / 2 - v.z), len: p.len }))
        .filter((p) => p.d < reach && p.len > 12)
        .sort((a, b) => a.d - b.d)
        .slice(0, this.walkers.instanceMatrix.count)
        .map((p) => p.i);
    }
    let k = 0;
    const cap = this.walkers.instanceMatrix.count;
    const per = this.nearWalk.length ? Math.max(1, Math.floor(cap / this.nearWalk.length)) : 0;
    for (const i of this.nearWalk) {
      const p = this.walkPaths[i];
      for (let q = 0; q < Math.min(per, 4) && k < cap; q++) {
        const dir = (Math.floor(p.seed * 97) + q) % 2 ? 1 : -1;
        const u = (((p.seed * 7.3 + q * 0.37) * p.len + elapsed * 1.32 * dir) % p.len + p.len) % p.len;
        const x = p.ax + ((p.bx - p.ax) * u) / p.len, z = p.az + ((p.bz - p.az) * u) / p.len;
        const y = this.world.getSurfaceHeight(x, z);
        const dx = ((p.bx - p.ax) / p.len) * dir, dz = ((p.bz - p.az) / p.len) * dir;
        this.dummy.position.set(x, Math.max(0.2, y) + 0.16, z);
        this.dummy.rotation.set(0, Math.atan2(-dx, -dz), 0);
        // Shrink in/out at path ends and where walls intrude
        const vis = this.world.getRoofHeight(x, z) > 0 || y < 0.4 ? 0 : Math.min(1, u * 1.5, (p.len - u) * 1.5);
        this.dummy.scale.setScalar(Math.max(0.0001, vis * (0.93 + ((p.seed * 31 + q * 0.3) % 1) * 0.12)));
        this.dummy.updateMatrix();
        this.walkers.setMatrixAt(k++, this.dummy.matrix);
      }
    }
    this.walkers.count = k;
    this.walkers.instanceMatrix.needsUpdate = true;
    this.walkerU.uTime.value = elapsed;
  }

  private buildBoats(): void {
    const [, zSouth] = latLonToWorld(16.0518, 108.2278);
    const [, zNorth] = latLonToWorld(16.0870, 108.2255);
    const riverX = -50;
    const neonColors = [0xff2e63, 0x08d9d6, 0xffc837, 0xa855f7, 0x10b981];

    // 10 Illuminated Han River Dragon Cruise Boats patrolling between Tran Thi Ly & Thuan Phuoc
    const hullStripePalette = [0x0c4a6e, 0x0f766e, 0x9f1239, 0x1e3a8a, 0x4c1d95];
    const windowGlassMat = new THREE.MeshStandardMaterial({
      color: 0x1a2a3e,
      metalness: 0.78,
      roughness: 0.14,
      emissive: 0xffb85c,
      emissiveIntensity: 0.2,
    });
    for (let i = 0; i < 10; i++) {
      const bg = new THREE.Group();
      const neon = neonColors[i % neonColors.length];
      const hullMat = new THREE.MeshStandardMaterial({ color: 0xf4f7fa, roughness: 0.34, metalness: 0.18 });
      const stripeMat = new THREE.MeshStandardMaterial({
        color: hullStripePalette[i % hullStripePalette.length],
        roughness: 0.38,
        metalness: 0.22,
      });
      const cabinMat = new THREE.MeshStandardMaterial({
        color: 0xffe4aa,
        emissive: 0xffaa33,
        emissiveIntensity: 0.25,
        roughness: 0.25,
      });
      const trimMat = new THREE.MeshStandardMaterial({
        color: neon,
        emissive: neon,
        emissiveIntensity: 0.45,
        roughness: 0.2,
      });
      const railMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.4, metalness: 0.45 });

      // Sleek tapered yacht hull via ExtrudeGeometry (pointed bow, curved flanks, flat transom)
      const hullShape = new THREE.Shape();
      hullShape.moveTo(-3.4, -12.5);
      hullShape.lineTo(3.4, -12.5);
      hullShape.quadraticCurveTo(4.0, 2.0, 3.1, 8.2);
      hullShape.quadraticCurveTo(1.8, 12.8, 0, 15.2);
      hullShape.quadraticCurveTo(-1.8, 12.8, -3.1, 8.2);
      hullShape.quadraticCurveTo(-4.0, 2.0, -3.4, -12.5);
      const hullGeo = new THREE.ExtrudeGeometry(hullShape, { depth: 2.1, bevelEnabled: false });
      hullGeo.rotateX(Math.PI / 2); // now lies in XZ with bow pointing +Z!
      hullGeo.translate(0, 2.1, 0);
      const hull = new THREE.Mesh(hullGeo, hullMat);
      hull.castShadow = true;
      bg.add(hull);

      // Contrasting navy/teal/crimson lower hull waterline accent stripe
      const stripeGeo = new THREE.ExtrudeGeometry(hullShape, { depth: 0.72, bevelEnabled: false });
      stripeGeo.rotateX(Math.PI / 2);
      stripeGeo.scale(1.015, 1, 1.015);
      stripeGeo.translate(0, 0.9, 0);
      bg.add(new THREE.Mesh(stripeGeo, stripeMat));

      // Main white saloon structure + recessed panoramic wrap-around dark glass windows!
      const saloon = new THREE.Mesh(new THREE.BoxGeometry(5.8, 2.3, 16.5), hullMat);
      saloon.position.set(0, 3.25, -1.2);
      saloon.castShadow = true;
      bg.add(saloon);

      const glassBand = new THREE.Mesh(new THREE.BoxGeometry(5.96, 1.25, 14.8), i % 2 === 0 ? cabinMat : windowGlassMat);
      glassBand.position.set(0, 3.45, -1.0);
      bg.add(glassBand);

      // Crisp white vertical window mullions along both flanks
      for (let m = -3; m <= 3; m++) {
        const mull = new THREE.Mesh(new THREE.BoxGeometry(6.04, 1.32, 0.24), hullMat);
        mull.position.set(0, 3.45, -1.0 + m * 2.3);
        bg.add(mull);
      }

      // Upper open-air deck slab, white safety railing, & curved observation canopy roof
      const midDeck = new THREE.Mesh(new THREE.BoxGeometry(6.3, 0.35, 18.8), hullMat);
      midDeck.position.set(0, 4.5, -1.2);
      bg.add(midDeck);

      for (const s of [-1, 1]) {
        const railTop = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.16, 18.2), railMat);
        railTop.position.set(s * 3.05, 5.4, -1.2);
        bg.add(railTop);
        const hullRail = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 16.0), railMat);
        hullRail.position.set(s * 3.45, 2.75, 0.5);
        bg.add(hullRail);
      }

      // Wheelhouse / upper bridge + sleek arched sun canopy
      const bridgeCab = new THREE.Mesh(new THREE.BoxGeometry(4.4, 1.9, 5.8), hullMat);
      bridgeCab.position.set(0, 5.5, 3.6);
      bg.add(bridgeCab);
      const bridgeWin = new THREE.Mesh(new THREE.BoxGeometry(4.52, 0.85, 4.8), windowGlassMat);
      bridgeWin.position.set(0, 5.75, 3.9);
      bg.add(bridgeWin);

      const canopy = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.28, 11.2), stripeMat);
      canopy.position.set(0, 6.75, -3.5);
      bg.add(canopy);
      for (const cx of [-2.5, 2.5]) {
        for (const cz of [-8.2, 1.2]) {
          const post = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 2.2, 5), railMat);
          post.position.set(cx, 5.6, cz);
          bg.add(post);
        }
      }

      // Crisp glowing neon LED trim ribbons outlining decks
      const neonStrip1 = new THREE.Mesh(new THREE.BoxGeometry(6.48, 0.22, 19.0), trimMat);
      neonStrip1.position.set(0, 4.42, -1.2);
      bg.add(neonStrip1);
      const neonStrip2 = new THREE.Mesh(new THREE.BoxGeometry(5.8, 0.2, 11.4), trimMat);
      neonStrip2.position.set(0, 6.9, -3.5);
      bg.add(neonStrip2);

      // Ornate golden dragon-head prow figurehead
      const fig = new THREE.Mesh(
        new THREE.ConeGeometry(0.68, 2.8, 5),
        new THREE.MeshStandardMaterial({ color: 0xf4c430, metalness: 0.78, roughness: 0.26 }),
      );
      fig.position.set(0, 2.85, 14.5);
      fig.rotation.x = 0.55;
      bg.add(fig);

      const laneOffset = (i % 2 === 0 ? -1 : 1) * (28 + (i % 3) * 16);
      this.group.add(bg);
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
        cabinMat: i % 2 === 0 ? cabinMat : windowGlassMat,
        trimMat,
      });
    }

    // 6 Traditional Colorful Vietnamese Coastal Fishing Boats off My Khe & Son Tra
    const [seaX, seaMidZ] = latLonToWorld(16.063, 108.258);
    for (let i = 0; i < 6; i++) {
      const fg = new THREE.Group();
      const hullColor = i % 2 === 0 ? 0x1d6fa5 : 0x267365;
      const hullMat = new THREE.MeshStandardMaterial({ color: hullColor, roughness: 0.65 });
      const redTrim = new THREE.MeshStandardMaterial({ color: 0xd62828, roughness: 0.6 });
      const cabinMat = new THREE.MeshStandardMaterial({ color: 0xf4f1de, emissive: 0xffb347, emissiveIntensity: 0.15 });

      const hull = new THREE.Mesh(new THREE.BoxGeometry(3.8, 1.4, 13), hullMat);
      hull.position.y = 0.55;
      fg.add(hull);
      const bow = new THREE.Mesh(new THREE.ConeGeometry(2.1, 4.2, 4), redTrim);
      bow.rotation.x = Math.PI / 2;
      bow.rotation.y = Math.PI / 4;
      bow.scale.set(1.2, 1, 0.45);
      bow.position.set(0, 0.85, 8.2);
      fg.add(bow);
      const cabin = new THREE.Mesh(new THREE.BoxGeometry(2.8, 2.2, 4.2), cabinMat);
      cabin.position.set(0, 2.2, -1.8);
      fg.add(cabin);
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.16, 6.2, 6), hullMat);
      mast.position.set(0, 4.2, 1.5);
      fg.add(mast);

      const bx = seaX + i * 165;
      const zRange = 1400;
      this.group.add(fg);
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
        cabinMat,
      });
    }
  }

  private buildSeabirds(): void {
    const count = 28;
    const wingGeo = new THREE.BoxGeometry(1.1, 0.08, 0.38);
    wingGeo.translate(0.55, 0, 0); // pivot at bird shoulder!
    const birdMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.7 });

    this.birdLeftWings = new THREE.InstancedMesh(wingGeo, birdMat, count);
    this.birdRightWings = new THREE.InstancedMesh(wingGeo, birdMat, count);
    this.birdLeftWings.frustumCulled = false;
    this.birdRightWings.frustumCulled = false;

    const [beachX, beachZ] = latLonToWorld(16.060, 108.250);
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

  update(dt: number, elapsed: number, nightFactor: number): void {
    // 1) Headlights/taillights ramp up dramatically at dusk/night
    this.bikeU.uHead.value = 0.8 + nightFactor * 16;
    this.bikeU.uTail.value = 0.3 + nightFactor * 4;
    this.carU.uHead.value = 0.3 + nightFactor * 14;
    this.carU.uTail.value = 0.25 + nightFactor * 4;
    this.updateStreetLife(elapsed);

    // 2) Update traffic cruising along real OSM roads + bridges
    const sets = [this.bikes, this.bikeRiders, this.bikeWheels, this.cars, this.carWheels];
    sets.forEach((x) => x.begin());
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
      // Right-hand perpendicular vector in XZ plane: (fx, fz) -> (-fz, fx)
      const rx = -fz;
      const rz = fx;
      const wx = s.x + rx * a.laneOffset;
      const wz = s.z + rz * a.laneOffset;
      const wy = Math.max(0.3, this.world.getSurfaceHeight(wx, wz)) + (path.width > 19 && a.pathIdx < 5 ? 0.02 : 0.34);
      const yaw = Math.atan2(-fx, -fz);
      const spin = -a.dist * a.dir;

      const i = a.typeIdx;
      const d = this.dummy;
      d.position.set(wx, wy, wz);
      d.rotation.set(0, yaw, 0);
      d.scale.set(1, 1, 1);
      d.updateMatrix();
      const isBike = a.kind === 'motorbike';
      const lvl = (isBike ? this.bikes : this.cars).add(d.matrix, this.tints.get(`${isBike ? 'b' : 'c'}${i}`)!, this.viewer, this.frustum);
      if (isBike) this.bikeRiders.add(d.matrix, this.tints.get(`r${i}`)!, this.viewer, this.frustum);
      if (lvl !== 0) continue; // distant levels carry their wheels in the body mesh
      for (const w of isBike ? BIKE_AXLES : M.CAR_WHEELS) {
        this.dummy2.position.set(w[0], w[1], w[2]);
        this.dummy2.rotation.set(spin / w[1], 0, 0);
        this.dummy2.scale.set(1, 1, 1);
        this.dummy2.updateMatrix();
        (isBike ? this.bikeWheels : this.carWheels).add(this.dummy2.matrix.premultiply(d.matrix), null, this.viewer, null);
      }
    }
    sets.forEach((x) => x.end());

    // 3) Update illuminated Han River cruise boats & fishing boats
    for (const b of this.boats) {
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
      // Follow natural Han River centerline curve (shifts east south of Dragon Bridge, west near estuary)
      const curveX = b.isCruise ? (z > 0 ? z * 0.16 : z < -1400 ? (z + 1400) * 0.15 : 0) : 0;
      const bx = b.xCenter + curveX + swayX;
      b.group.position.set(bx, Math.sin(elapsed * 1.4 + b.phase) * 0.16, z);
      b.group.rotation.y = b.dir === 1 ? Math.PI : 0;
      b.group.rotation.z = Math.sin(elapsed * 1.1 + b.phase) * 0.04;
      b.group.rotation.x = Math.cos(elapsed * 1.3 + b.phase) * 0.025;

      b.cabinMat.emissiveIntensity = b.isCruise ? 0.25 + nightFactor * 1.9 : 0.08 + nightFactor * 1.4;
      if (b.trimMat) {
        b.trimMat.emissiveIntensity = 0.25 + nightFactor * 2.4;
      }
    }

    // 4) Update soaring coastal seabirds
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
    this.group.traverse((obj) => {
      if ((obj as THREE.Mesh).geometry) (obj as THREE.Mesh).geometry.dispose();
    });
  }
}

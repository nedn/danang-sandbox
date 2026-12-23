import * as THREE from 'three';
import { latLonToWorld } from '../core/geo';
import type { RoadsData, TravelMode, WorldQuery } from '../core/types';
import { quality } from '../render/quality';
import * as M from '../render/models';
import { createFleetMaterial, loadFleetParts, LodFleet, type FleetUniforms } from '../render/fleet';
import { addAlloys, buildBasketBoat, buildBus, buildCyclo, buildDragonCruise, buildFishingBoat, buildTaxiSign, CYCLO_SEAT } from '../render/daNangFleet';
import { bakeSeated, CrowdType, type Headwear, type PersonName, type SeatPose } from '../render/people';

interface PathSample {
  points: [number, number][];
  cumLen: number[];
  totalLen: number;
  width: number;
  oneway: boolean;
  /** height of the drawn carriageway above ground; undefined on the hero bridges (their decks are queried) */
  lift?: number;
}

interface TrafficAgent {
  pathIdx: number;
  dist: number;
  dir: 1 | -1;
  speed: number;
  laneOffset: number;
  bike: boolean;
  /** index into RIDERS or CARS */
  variant: number;
  color: number;
  typeIdx: number;
  yaw: number;
  /** current speed (eases towards `speed`, slows behind the vehicle ahead) */
  cur: number;
  length: number;
  /** sideways slip left over from changing road, fades out */
  ox: number;
  oz: number;
  x: number;
  y: number;
  z: number;
  want: number;
  /** lane being steered to */
  lane: number;
  fx: number;
  fz: number;
  /** seconds spent standing still */
  stuck: number;
}

interface BoatAgent {
  fleet: number;
  color: THREE.Color;
  xCenter: number;
  zStart: number;
  zEnd: number;
  t: number;
  dir: 1 | -1;
  speed: number;
  phase: number;
  kind: 'cruise' | 'fishing' | 'anchored' | 'basket';
  scale: number;
  yaw: number;
  flag?: { group: THREE.Group; cloth: THREE.Mesh };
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

/** Mirrors ROAD_Y_OFFSET in RoadSystem */
const ROAD_LIFT: Record<string, number> = { residential: 0.24, tertiary: 0.28, secondary: 0.32, primary: 0.38, trunk: 0.42 };

const lin = (h: number): THREE.Color => new THREE.Color(h);

const BIKE_COLORS = [0x9c1620, 0x15181c, 0xb9bec4, 0x16407a, 0xe9e6de, 0x1d2126, 0x6d1218, 0x3e4a52, 0xe4e6e8, 0x0f5e63].map(lin);
const SHIRTS = [0xd9d6cc, 0x2c4257, 0x8c2f2a, 0x3e5a45, 0xb7a98d, 0x24282e, 0x8aa0b0, 0xcfa7a0, 0x5c7ea6, 0xe8e4da, 0xa8543a, 0x6c6a86].map(lin);
const AO_DAI = [0xf4f2ee, 0xe9b7c4, 0xf4f2ee, 0x9ec7dc, 0xb5202c, 0xf0dc9a].map(lin);

const MAI_LINH = 0x00843f, VINASUN = 0xf1f3f4, XANH_SM = 0x12b5b2;
/** [paint, roof sign colour or 0 for private cars] */
const LIVERY: [THREE.Color, THREE.Color | null][] = (
  [[MAI_LINH, 0x39d17c], [0xf0f1f2, 0], [VINASUN, 0xffffff], [0x15181c, 0], [XANH_SM, 0x66fff2], [0xb4bac0, 0], [MAI_LINH, 0x39d17c], [0x7c161c, 0], [VINASUN, 0xff5a48], [0x20395c, 0], [0xe7e4da, 0], [0x4c5258, 0]] as [number, number][]
).map(([a, b]) => [lin(a), b ? lin(b) : null]);
const BUS_COLORS = [0xf0b91e, 0x2f8f4e, 0xe8e9e6, 0x2468a8].map(lin);

/** Half widths and heights by CARS index */
const CAR_HALF_W = [0.92, 1.0, 0.92, 1.0, 0.95, 1.02, 1.25, 0.5];
const CAR_H = [1.6, 1.6, 1.45, 1.65, 1.9, 2.3, 3.15, 1.9];
const PLAYER_BOX: Record<TravelMode, [halfWidth: number, halfLength: number]> = { walk: [0.4, 0.4], motorbike: [0.45, 1], car: [0.95, 2.3], boat: [1.5, 4.5], plane: [5.4, 4.3] };

const V = './models/vehicles/';
const CARS = ['city', 'camry', 'civic', 'tucson', 'carry', 'sprinter', 'bus', 'cyclo'] as const;
const BUS = 6, CYCLO = 7;
/** Traffic mix, repeated */
const CAR_MIX = [0, 1, 3, 0, 5, 2, 7, 0, 1, 6, 3, 1, 4, 0, 2, 3];

const SCOOTER_POSE: SeatPose = { hip: [0.9, 0.2], lean: 0.1, hand: [0.335, 1.075, -0.215], foot: [0.12, 0.455, -0.1], kneeOut: 0.18, grip: true };
const DREAM_POSE: SeatPose = { hip: [0.92, 0.24], lean: 0.12, hand: [0.31, 1.06, -0.19], foot: [0.2, 0.41, 0.04], kneeOut: 0.2, grip: true };
const PILLION_POSE: SeatPose = { hip: [0.965, 0.56], lean: 0.08, hand: [0.17, 1.06, 0.33], foot: [0.21, 0.42, 0.36], kneeOut: 0.32 };
/** Rider fleets; `dream` = Honda Dream style underbone, otherwise automatic scooter */
const RIDERS: { who: PersonName; dream: boolean }[] = [
  { who: 'm_track', dream: false },
  { who: 'f_hoodie', dream: false },
  { who: 'm_tee', dream: true },
  { who: 'f_jacket', dream: false },
  { who: 'm_office', dream: true },
];
const CROWD: { who: PersonName; hat: 'none' | 'nonla'; pants?: number }[] = [
  { who: 'm_tee', hat: 'nonla' },
  { who: 'f_top', hat: 'nonla' },
  { who: 'm_office', hat: 'none' },
  { who: 'f_aodai', hat: 'nonla', pants: 0xf4f2ee },
  { who: 'm_track', hat: 'none' },
  { who: 'f_hoodie', hat: 'none' },
  { who: 'f_jacket', hat: 'none' },
];

/**
 * Ambient Da Nang life. Everything is instanced with real detail levels and one material per model:
 * scooter / underbone swarms with seated helmeted riders and pillions, Mai Linh / Vinasun / Xanh SM taxis, private cars,
 * vans, city buses and cyclos; dragon-prowed Han River cruise boats, blue wooden fishing boats, basket boats;
 * motion-captured pedestrians animated on the GPU; seabirds.
 */
export class AmbientLife {
  readonly group = new THREE.Group();
  readonly trafficGroup = new THREE.Group();

  private readonly world: WorldQuery;
  private readonly paths: PathSample[] = [];
  private readonly traffic: TrafficAgent[] = [];
  private readonly boats: BoatAgent[] = [];
  private readonly birds: SeabirdAgent[] = [];
  private disposed = false;
  private readonly boatsGroup = new THREE.Group();

  private readonly low = quality.level === 'low';
  private readonly countMotorbikes = this.low ? 60 : 130;
  private readonly countCars = this.low ? 28 : 64;
  private readonly nearDist = this.low ? 24 : 36;
  private readonly crowdNear = this.low ? 16 : 30;
  private readonly crowdMax = this.low ? 24 : 64;

  private readonly fleetMat = createFleetMaterial();
  private readonly boatMat = createFleetMaterial();
  /** scooter, underbone (procedural stand-ins until the models arrive) */
  private bikes: LodFleet[] = [];
  private cars: LodFleet[] = [];
  private riders: (LodFleet | null)[] = [];
  private pillion: LodFleet | null = null;
  private cycloCrew: LodFleet[] = [];
  private signs: LodFleet | null = null;
  private readonly signPos: THREE.Vector3[] = [];
  private boatFleets: LodFleet[] = [];
  private crowd: CrowdType[] = [];
  private fallbackU!: M.ModelUniforms;

  private readonly spots: { x: number; z: number; yaw: number; car: boolean; variant: number; tint: number; y?: number }[] = [];
  private readonly walkPaths: { ax: number; az: number; bx: number; bz: number; len: number; seed: number }[] = [];
  private nearWalk: number[] = [];
  private nearSpots: typeof this.spots = [];
  private readonly viewer = new THREE.Vector3(1e9, 0, 0);
  private readonly lastParked = new THREE.Vector3(1e9, 0, 0);
  private readonly spawnPts: { path: number; dist: number; x: number; z: number }[] = [];
  private nearPts: typeof this.spawnPts = [];
  /** onward roads per path end: [path * 2] = end of the polyline, [path * 2 + 1] = start */
  private readonly links: { path: number; dir: 1 | -1 }[][] = [];
  private readonly lastSpawn = new THREE.Vector3(1e9, 0, 0);
  private readonly player = new THREE.Vector3(1e9, 0, 0);
  private readonly playerDir = new THREE.Vector2(0, -1);
  private playerBox = PLAYER_BOX.walk;
  private playerSpeed = 0;
  private playerJumped = false;
  private zoneLen = 0;
  private zoneX = 0;
  private zoneZ = 0;
  private spawnR = 0;
  private frame = 0;
  private readonly frustum = new THREE.Frustum();
  private readonly sphere = new THREE.Sphere();

  private birdLeftWings!: THREE.InstancedMesh;
  private birdRightWings!: THREE.InstancedMesh;

  private readonly dummy = new THREE.Object3D();
  private readonly dummy2 = new THREE.Object3D();
  private readonly mat4 = new THREE.Matrix4();
  private readonly white = new THREE.Color(0xffffff);

  constructor(world: WorldQuery, roadsData?: RoadsData) {
    this.world = world;
    this.group.name = 'AmbientLife';
    this.trafficGroup.name = 'Traffic';
    this.group.add(this.trafficGroup, this.boatsGroup);

    this.extractRoadPaths(roadsData);
    this.buildTraffic();
    this.buildStreetLife(roadsData);
    this.buildBoats();
    this.buildSeabirds();

    void this.loadTraffic();
    void this.loadBoats();
    void this.loadCrowd();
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

  private addPath(points: [number, number][], width: number, oneway = false, lift?: number): void {
    if (points.length < 2) return;
    const cumLen = [0];
    let total = 0;
    for (let i = 1; i < points.length; i++) {
      const dx = points[i][0] - points[i - 1][0];
      const dz = points[i][1] - points[i - 1][1];
      total += Math.hypot(dx, dz);
      cumLen.push(total);
    }
    if (total < 60) return;
    this.paths.push({ points, cumLen, totalLen: total, width, oneway, lift });
  }

  private extractRoadPaths(roadsData?: RoadsData): void {
    this.addPath([[-337, -1], [340, -24]], 37.5);
    this.addPath([[-284, -1200], [236, -1270]], 19.5);
    this.addPath([[-108, 1231], [641, 1126]], 34.5);
    this.addPath([[-1337, -3170], [83, -4206]], 22.0);

    if (roadsData?.roads?.length) {
      const candidates = roadsData.roads
        .filter(
          (r) =>
            (r.cls === 'primary' || r.cls === 'secondary' || r.cls === 'trunk' || r.cls === 'tertiary') &&
            !r.bridge &&
            r.points.length >= 2
        )
        .map((r) => {
          let len = 0;
          for (let i = 1; i < r.points.length; i++) {
            len += Math.hypot(r.points[i][0] - r.points[i - 1][0], r.points[i][1] - r.points[i - 1][1]);
          }
          return { road: r, len };
        })
        .filter((c) => c.len >= 60)
        .sort((a, b) => b.len - a.len);

      for (const c of candidates) {
        this.addPath(c.road.points, Math.max(7, c.road.width || 12), c.road.oneway === true, ROAD_LIFT[c.road.cls]);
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

  private buildTraffic(): void {
    // Stand-ins used only while the models load (or if they fail to)
    const sc = M.scooter();
    const { mat, uniforms } = M.createModelMaterial({ car: true });
    this.fallbackU = uniforms;
    const bike = M.merge([sc.body, sc.fork.clone().translate(...M.SCOOTER_FORK), sc.wheel.clone().translate(...M.SCOOTER_FORK), sc.wheel.clone().translate(...M.SCOOTER_REAR)]);
    const wheel = M.wheel(0.335, 0.225, 10);
    const car = M.merge([M.carBody(), ...M.CAR_WHEELS.map((w) => wheel.clone().translate(...w))]);
    const fb = new LodFleet(this.trafficGroup, 'FallbackBikes', mat, [{ geo: bike, max: 300, cap: this.countMotorbikes + 90, shadow: false }]);
    const fc = new LodFleet(this.trafficGroup, 'FallbackCars', mat, [{ geo: car, max: 400, cap: this.countCars + 20, shadow: false }]);
    this.bikes = [fb, fb];
    this.cars = CARS.map(() => fc);

    const add = (bike: boolean, variant: number, color: number, speed: number, length: number, typeIdx: number): void => {
      this.traffic.push({ pathIdx: typeIdx % this.paths.length, dist: 0, dir: 1, speed, laneOffset: 0, bike, variant, color, typeIdx, yaw: NaN, cur: speed, length, ox: 0, oz: 0, x: 1e9, y: 0, z: 1e9, want: speed, lane: 0, fx: 0, fz: -1, stuck: 0 });
    };
    for (let i = 0; i < this.countMotorbikes; i++) add(true, i % RIDERS.length, (i * 7) % BIKE_COLORS.length, 7.5 + Math.random() * 5.5, 2, i);
    for (let i = 0; i < this.countCars; i++) {
      const variant = CAR_MIX[i % CAR_MIX.length];
      add(false, variant, i + Math.floor(i / 16) * 5, variant === CYCLO ? 2.6 + Math.random() : 8 + Math.random() * 4.5, variant === BUS ? 10.6 : variant === CYCLO ? 2.6 : 4.7, i);
    }

    // Spawn points every ~24 m and road-to-road links, so traffic lives around the viewer and flows through junctions
    this.paths.forEach((p, i) => {
      for (let d = 10; d < p.totalLen - 8; d += p.lift === undefined ? 12 : 24) {
        const q = this.samplePath(p, d);
        this.spawnPts.push({ path: i, dist: d, x: q.x, z: q.z });
      }
    });
    const ends = this.paths.flatMap((p, i) => {
      const n = p.points.length;
      const mk = (at: number, to: number, dir: 1 | -1) => {
        const [x, z] = p.points[at], dx = p.points[to][0] - x, dz = p.points[to][1] - z, l = Math.hypot(dx, dz) || 1;
        return { path: i, dir, x, z, dx: dx / l, dz: dz / l };
      };
      return p.oneway ? [mk(0, 1, 1)] : [mk(0, 1, 1), mk(n - 1, n - 2, -1)];
    });
    this.paths.forEach((p, i) => {
      const n = p.points.length;
      for (const dir of [1, -1] as const) {
        const [x, z] = p.points[dir === 1 ? n - 1 : 0], [px, pz] = p.points[dir === 1 ? n - 2 : 1], l = Math.hypot(x - px, z - pz) || 1;
        this.links[i * 2 + (dir === 1 ? 0 : 1)] = ends
          .filter((e) => e.path !== i && Math.hypot(e.x - x, e.z - z) < (p.lift === undefined ? 34 : 16) && (e.dx * (x - px) + e.dz * (z - pz)) / l > -0.4)
          .map((e) => ({ path: e.path, dir: e.dir }));
      }
    });
  }

  /** Lateral position on the carriageway: cars keep the inner lanes, scooters and cyclos the kerb side */
  private laneFor(a: TrafficAgent): number {
    const p = this.paths[a.pathIdx], half = p.width / 2, u = Math.random();
    if (p.width > 28 && !p.oneway) return a.variant === CYCLO && !a.bike ? 13.5 : a.bike ? 5.5 + u * 6.5 : u < 0.5 ? 7.2 : 11;
    const kerb = half - (p.width >= 11 ? 2.7 : 1.1);
    if (!a.bike && a.variant === CYCLO) return kerb;
    if (p.oneway) return a.bike ? THREE.MathUtils.lerp(-half * 0.2, kerb, u) : THREE.MathUtils.lerp(-half + 1.7, half * 0.15, u < 0.5 ? 0 : 1);
    return a.bike ? THREE.MathUtils.lerp(half * 0.32, kerb, u) : Math.min(half * 0.42, 3.4);
  }

  /** Moves vehicles that fell out of range to roads near the viewer (never into plain sight unless the viewer itself jumped) */
  private repopulate(): void {
    const v = this.viewer;
    const R = THREE.MathUtils.clamp(300 + v.y * 1.2, 330, 800);
    const moved = Math.hypot(v.x - this.lastSpawn.x, v.z - this.lastSpawn.z);
    const jumped = moved > 160 || this.playerJumped;
    this.playerJumped = false;
    if (moved > 45 || Math.abs(R - this.spawnR) > 80) {
      this.lastSpawn.copy(v);
      this.spawnR = R;
      this.nearPts = this.spawnPts.filter((p) => Math.abs(p.x - v.x) < R && Math.abs(p.z - v.z) < R);
    }
    if (!this.nearPts.length) return;
    let budget = jumped ? 1e9 : 6;
    for (const a of this.traffic) {
      if (budget <= 0) break;
      if (!jumped && Math.hypot(a.x - v.x, a.z - v.z) < this.spawnR * 1.45) continue;
      budget--;
      let placed = false;
      for (let t = 0; t < 8; t++) {
        const p = this.nearPts[Math.floor(Math.random() * this.nearPts.length)];
        const d = Math.hypot(p.x - v.x, p.z - v.z);
        if (jumped ? Math.random() > 1.15 - d / this.spawnR : d < this.spawnR * 0.6 && this.isVisible(p.x, 6, p.z, d + 45, 8)) continue;
        if (this.zoneDistance(p.x, p.z) < this.clearRadius(a)) continue;
        const dir: 1 | -1 = this.paths[p.path].oneway || Math.random() < 0.5 ? 1 : -1;
        const dist = p.dist + Math.random() * 12;
        a.pathIdx = p.path;
        const lane = this.laneFor(a);
        if (this.traffic.some((o) => o !== a && o.pathIdx === p.path && o.dir === dir && Math.abs(o.dist - dist) < (o.length + a.length) / 2 + 2 && Math.abs(o.laneOffset - lane) < 1.5)) continue;
        Object.assign(a, { dist, dir, laneOffset: lane, lane, yaw: NaN, cur: a.speed, want: a.speed, ox: 0, oz: 0, x: p.x, z: p.z, stuck: 0 });
        placed = true;
        break;
      }
      if (!placed) a.x = 1e9; // waits off stage for a free spot
    }
  }

  /** Player state for this frame; traffic keeps clear of the player and of the view line from the chase camera */
  setPlayer(p: { position: THREE.Vector3; heading: number; speed: number; mode: TravelMode }): void {
    this.playerJumped ||= Math.hypot(p.position.x - this.player.x, p.position.z - this.player.z) > 25;
    this.player.copy(p.position);
    this.playerDir.set(Math.sin(p.heading), -Math.cos(p.heading));
    this.playerSpeed = p.speed;
    this.playerBox = PLAYER_BOX[p.mode];
  }

  private halfW(a: TrafficAgent): number {
    return a.bike ? 0.42 : CAR_HALF_W[a.variant];
  }

  private clearRadius(a: TrafficAgent): number {
    return a.bike ? 22 : a.variant === BUS || a.variant === 5 ? 75 : 32;
  }

  /** The camera only counts while it follows the player */
  private updateZone(): void {
    const p = this.player, v = this.viewer, d = Math.hypot(v.x - p.x, v.z - p.z);
    this.zoneLen = d < 32 ? d : 0;
    this.zoneX = d > 0.01 ? (v.x - p.x) / d : 0;
    this.zoneZ = d > 0.01 ? (v.z - p.z) / d : 0;
  }

  /** Ground distance to the player-camera line */
  private zoneDistance(x: number, z: number): number {
    const dx = x - this.player.x, dz = z - this.player.z;
    const t = THREE.MathUtils.clamp(dx * this.zoneX + dz * this.zoneZ, 0, this.zoneLen);
    return Math.hypot(dx - this.zoneX * t, dz - this.zoneZ * t);
  }

  /**
   * Highest speed that still lets a vehicle stop short of the player and the camera behind them; steers it to a free
   * lane when the player is in its way or closing in from behind.
   */
  private yieldToPlayer(a: TrafficAgent, x: number, z: number): number {
    if (Math.abs(a.y - this.player.y) > 6) return Infinity;
    const dx = this.player.x - x, dz = this.player.z - z;
    if (dx * dx + dz * dz > 90 * 90) return Infinity;
    const hw = this.halfW(a), [pw, pl] = this.playerBox;
    // player velocity along the vehicle
    const heading = this.playerDir.x * a.fx + this.playerDir.y * a.fz;
    const vp = this.playerSpeed * heading;
    const c = Math.abs(heading), reachL = pl * c + pw * (1 - c), reachW = pw * c + pl * (1 - c);
    let limit = Infinity, blocked = false, beside = 0, lo = Infinity, hi = -Infinity;
    const n = this.zoneLen > 0 ? 6 : 0;
    for (let i = 0; i <= n; i++) {
      const t = n ? (i / n) * (this.zoneLen + 1.5) : 0;
      const px = dx + this.zoneX * t, pz = dz + this.zoneZ * t;
      const along = px * a.fx + pz * a.fz, lat = pz * a.fx - px * a.fz;
      // room to pass grows towards the camera, and with the size of the vehicle
      const w = (i ? 0.8 + i / n : reachW + 0.35) + (a.variant === BUS && !a.bike ? 0.9 : 0);
      lo = Math.min(lo, lat - w);
      hi = Math.max(hi, lat + w);
      if (Math.abs(lat) > hw + w) continue;
      const gap = along - a.length / 2 - (i ? 1.2 : reachL + 1.6);
      if (gap < 0 && along > -reachL - a.length / 2) beside = lat;
      // already alongside with a clear gap: carry on
      if (gap < 0 && Math.abs(lat) > hw + (i ? 0.3 : reachW + 0.1)) continue;
      if (along > 0) limit = Math.min(limit, Math.max(0, vp) + Math.sqrt(Math.max(0, 7 * gap)));
      if (along > 0 ? gap < 45 && vp < a.speed - 1.5 : along > -40 && vp > a.cur + 1) blocked = true;
    }
    if (blocked && (a.typeIdx + this.frame) % 5 === 0) {
      // nearest lane that passes the player with room to spare
      const [l0, l1] = this.laneRange(a);
      let best = NaN;
      for (const off of [a.laneOffset + lo - hw - 0.5, a.laneOffset + hi + hw + 0.5]) {
        if (beside && off < a.laneOffset !== beside > 0) continue; // never across the player
        if (off < l0 || off > l1 || (best === best && Math.abs(off - a.laneOffset) > Math.abs(best - a.laneOffset))) continue;
        if (this.traffic.some((o) => o !== a && o.pathIdx === a.pathIdx && o.dir === a.dir && Math.abs(o.dist - a.dist) < (o.length + a.length) / 2 + 3 && Math.abs(o.laneOffset - off) < this.halfW(o) + hw + 0.3)) continue;
        best = off;
      }
      if (best === best) a.lane = best;
    }
    return limit;
  }

  /** Would this vehicle touch the player, or stand in or right in front of the chase camera? */
  private inZone(x: number, y: number, z: number, fx: number, fz: number, hl: number, hw: number, h: number): boolean {
    const v = this.viewer, dx = v.x - x, dz = v.z - z;
    const cx = Math.max(0, Math.abs(dx * fx + dz * fz) - hl), cz = Math.max(0, Math.abs(dz * fx - dx * fz) - hw), cy = Math.max(0, v.y - y - h);
    if (v.y > y - 1 && cx * cx + cz * cz + cy * cy < 1.7 * 1.7) return true;
    if (Math.abs(y - this.player.y) > 6) return false;
    for (let i = 0; i <= 8; i++) {
      const t = (i / 8) * this.zoneLen, px = this.player.x + this.zoneX * t - x, pz = this.player.z + this.zoneZ * t - z;
      const py = this.player.y + 0.8 + (this.zoneLen ? (v.y - this.player.y - 0.8) * (i / 8) : 0);
      const pad = i ? 0.25 : Math.min(...this.playerBox) * 0.8;
      if (py < y + h + 0.2 && Math.abs(px * fx + pz * fz) < hl + pad && Math.abs(pz * fx - px * fz) < hw + pad) return true;
      if (!this.zoneLen) break;
    }
    return false;
  }

  /** Usable lateral positions on this vehicle's side of the road */
  private laneRange(a: TrafficAgent): [number, number] {
    const p = this.paths[a.pathIdx], half = p.width / 2, w = this.halfW(a);
    if (p.width > 28 && !p.oneway) return [4.6 + w, 13.6];
    const kerb = half - (p.width >= 11 ? 1.9 : 0.35) - w;
    return [p.oneway ? -half + 0.5 + w : Math.min(kerb, w + 0.2), kerb];
  }

  /** Follow the vehicle ahead instead of driving through it (each agent looks up every 6th frame) */
  private target(a: TrafficAgent): number {
    let want = a.speed;
    for (const o of this.traffic) {
      if (o === a || o.x > 1e8) continue;
      let ds: number, lat: number;
      if (o.pathIdx === a.pathIdx) {
        if (o.dir !== a.dir) continue;
        ds = (o.dist - a.dist) * a.dir;
        lat = o.laneOffset - a.laneOffset;
      } else {
        // the next road of a junction
        const dx = o.x - a.x, dz = o.z - a.z;
        if (Math.abs(dx) > 16 || Math.abs(dz) > 16 || o.fx * a.fx + o.fz * a.fz < 0.4) continue;
        ds = dx * a.fx + dz * a.fz;
        lat = dz * a.fx - dx * a.fz;
        // each ahead of the other where two roads merge: one of them goes first
        if (-dx * o.fx - dz * o.fz > 0 && a.typeIdx < o.typeIdx) continue;
      }
      if (ds <= 0 || ds > 35 || Math.abs(lat) > (o.bike && a.bike ? 0.75 : 1.7)) continue;
      want = Math.min(want, o.cur + (ds - (o.length + a.length) / 2 - 1.6) * 0.7);
    }
    return Math.max(0, want);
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
      if (!drivableCls.has(r.cls)) continue;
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
    // the hero bridge decks reach further onto the banks than the mapped bridge ways
    for (const p of this.paths) {
      if (p.lift !== undefined) continue;
      const [[ax, az], [bx, bz]] = p.points, n = Math.ceil(Math.hypot(bx - ax, bz - az) / 20);
      for (let i = 0; i < n; i++) {
        const q = (k: number): [number, number] => [ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n];
        const [sx, sz] = q(i), [ex, ez] = q(i + 1), half = p.width / 2;
        const seg: RoadSeg = { ax: sx, az: sz, bx: ex, bz: ez, half, roadIdx: -1 };
        for (let cx = Math.floor((Math.min(sx, ex) - half - 3) / cellSize); cx <= Math.floor((Math.max(sx, ex) + half + 3) / cellSize); cx++)
          for (let cz = Math.floor((Math.min(sz, ez) - half - 3) / cellSize); cz <= Math.floor((Math.max(sz, ez) + half + 3) / cellSize); cz++) {
            const k = `${cx},${cz}`;
            grid.get(k)?.push(seg) ?? grid.set(k, [seg]);
          }
      }
    }
    /** `ownMargin` also tests the road's own carriageway (inside of bends) */
    const hitsOtherRoad = (x: number, z: number, roadIdx: number, margin: number, ownMargin?: number): boolean => {
      const cx = Math.floor(x / cellSize), cz = Math.floor(z / cellSize);
      const list = grid.get(`${cx},${cz}`);
      if (!list) return false;
      for (let i = 0; i < list.length; i++) {
        const s = list[i];
        if (s.roadIdx === roadIdx && ownMargin === undefined) continue;
        const dx = s.bx - s.ax, dz = s.bz - s.az;
        const lenSq = dx * dx + dz * dz;
        const t = lenSq > 1e-4 ? Math.max(0, Math.min(1, ((x - s.ax) * dx + (z - s.az) * dz) / lenSq)) : 0;
        const px = s.ax + dx * t, pz = s.az + dz * t;
        const lim = s.half + (s.roadIdx === roadIdx ? ownMargin! : margin);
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
          // strollers keep to the longest stretch of pavement that no carriageway crosses
          const wl = Math.hypot(wbx - wax, wbz - waz), steps = Math.ceil(wl / 2);
          let from = -1, b0 = 0, b1 = -1;
          for (let k = 0; k <= steps + 1; k++) {
            const ok = k <= steps && !hitsOtherRoad(wax + ((wbx - wax) * k) / steps, waz + ((wbz - waz) * k) / steps, rIdx, 0.5, 0.4);
            if (ok && from < 0) from = k;
            if (!ok && from >= 0) {
              if (k - 1 - from > b1 - b0) [b0, b1] = [from, k - 1];
              from = -1;
            }
          }
          const seed = rnd();
          if (((b1 - b0) / steps) * wl > 12) {
            const at = (k: number): [number, number] => [wax + ((wbx - wax) * k) / steps, waz + ((wbz - waz) * k) / steps];
            const [p0, p1] = [at(b0), at(b1)];
            this.walkPaths.push({ ax: p0[0], az: p0[1], bx: p1[0], bz: p1[1], len: Math.hypot(p1[0] - p0[0], p1[1] - p0[1]), seed });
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
                  y: this.roadHeight(ax + tx * s, az + tz * s, nx, nz, half, o, ROAD_LIFT[r.cls] ?? 0.3),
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
                if (hitsOtherRoad(sx, sz, rIdx, 0.95, 0.6)) continue;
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
  // Loading
  // ---------------------------------------------------------------------------

  /** Near detail, simplified, and the same simplified mesh without shadows beyond `mid` */
  private fleet(name: string, mat: THREE.Material, geos: THREE.BufferGeometry[], o: { near: number; mid: number; far: number; caps: [number, number]; parent?: THREE.Object3D }): LodFleet {
    return new LodFleet(o.parent ?? this.trafficGroup, name, mat, [
      { geo: geos[0], max: o.near, cap: o.caps[0], shadow: true },
      { geo: geos[1], max: o.mid, cap: o.caps[1], shadow: true },
      { geo: geos[1], max: o.far, cap: o.caps[1], shadow: false },
    ]);
  }

  private async loadTraffic(): Promise<void> {
    const mat = this.fleetMat.mat;
    const lods = async (url: string): Promise<THREE.BufferGeometry[]> => {
      const p = await loadFleetParts(url);
      return [p.get('LOD0')!, p.get('LOD1')!];
    };
    const near = this.nearDist, mid = this.low ? 50 : 85;
    const swap = (list: LodFleet[], i: number, f: LodFleet): void => {
      const old = list[i];
      list[i] = f;
      if (!list.includes(old)) old.dispose();
    };
    const bikeCaps: [number, number] = [this.low ? 24 : 60, this.countMotorbikes + 90];
    const jobs: Promise<void>[] = [
      ...[V + 'scooter_lod.glb', V + 'dream.glb'].map(async (u, i) => {
        const g = await lods(u);
        if (!this.disposed) swap(this.bikes, i, this.fleet(i ? 'Dream' : 'Scooter', mat, g, { near, mid, far: 480, caps: bikeCaps }));
      }),
      ...CARS.map(async (k, i) => {
        const g = k === 'bus' ? buildBus() : k === 'cyclo' ? buildCyclo() : await lods(`${V}${k}.glb`);
        if (this.disposed) return;
        if (k === 'city') g.forEach((q, l) => (g[l] = addAlloys(q, 0.3, l === 0)));
        const p = g[0].attributes.position, top = new THREE.Vector3(0, 0, 0.05);
        for (let n = 0; n < p.count; n++) if (Math.abs(p.getX(n)) < 0.25 && Math.abs(p.getZ(n) - 0.05) < 0.4) top.y = Math.max(top.y, p.getY(n));
        this.signPos[i] = top.setY(top.y - 0.012);
        swap(this.cars, i, this.fleet(`Car_${k}`, mat, g, { near: near * 1.2, mid: mid * 1.1, far: 620, caps: [16, 40] }));
      }),
      ...RIDERS.map(async (r, i) => {
        const b = await bakeSeated(r.who, r.dream ? DREAM_POSE : SCOOTER_POSE, 'helmet', r.who[0] === 'm' ? 'm_idle' : 'f_idle');
        if (!this.disposed) this.riders[i] = this.fleet(`Rider_${r.who}`, b.mat, b.geos, { near, mid, far: 480, caps: [this.low ? 10 : 26, this.countMotorbikes] });
      }),
      bakeSeated('f_top', PILLION_POSE, 'helmet', 'f_idle').then((b) => {
        if (!this.disposed) this.pillion = this.fleet('Pillion', b.mat, b.geos, { near, mid, far: 480, caps: [this.low ? 8 : 20, this.countMotorbikes] });
      }),
      ...(
        [
          ['m_tee', { ...CYCLO_SEAT, kneeOut: 0.15, grip: true } as unknown as SeatPose, 'nonla', 'm_idle'],
          ['f_top', { hip: [0.7, -0.24], lean: -0.12, hand: [0.12, 0.78, -0.56], foot: [0.1, 0.38, -0.92] } as SeatPose, 'nonla', 'f_idle'],
        ] as [PersonName, SeatPose, Headwear, string][]
      ).map(async ([who, pose, hat, clip], i) => {
        const b = await bakeSeated(who, pose, hat, clip);
        if (!this.disposed) this.cycloCrew[i] = this.fleet(`Cyclo_${who}`, b.mat, b.geos, { near: near * 1.2, mid: mid * 1.1, far: 620, caps: [8, 12] });
      }),
    ];
    this.signs = new LodFleet(this.trafficGroup, 'TaxiSigns', mat, [{ geo: buildTaxiSign(), max: 260, cap: 60, shadow: false }]);
    await Promise.allSettled(jobs);
  }

  private async loadBoats(): Promise<void> {
    const mat = this.boatMat.mat, parent = this.boatsGroup;
    const [d0, d1, d2, fish] = await Promise.all([buildDragonCruise(0), buildDragonCruise(1), buildDragonCruise(2), buildFishingBoat()]);
    if (this.disposed) return;
    const near = this.low ? 70 : 130;
    this.boatFleets = [d0, d1, d2].map((g, i) => this.fleet(`Cruise_${i}`, mat, g, { near, mid: 260, far: 2600, caps: [4, 4], parent }));
    this.boatFleets.push(
      this.fleet('Fishing', mat, fish, { near: near * 0.7, mid: 160, far: 2200, caps: [8, 12], parent }),
      this.fleet('Basket', mat, buildBasketBoat(), { near: 45, mid: 90, far: 500, caps: [8, 8], parent })
    );
  }

  private async loadCrowd(): Promise<void> {
    // one type at a time: pose baking runs on the CPU, so leave frames in between
    for (const c of CROWD) {
      try {
        const t = await CrowdType.load(c.who, c.hat, c.pants, this.trafficGroup, this.low ? [3, 12] : [8, 24], true);
        if (this.disposed) return t.dispose();
        this.crowd.push(t);
      } catch {
        // a missing avatar only thins the crowd
      }
      await new Promise((r) => setTimeout(r, 30));
    }
  }

  private buildBoats(): void {
    const [seaX, seaZ] = latLonToWorld(16.063, 108.258);
    const neon = [0xff2e63, 0x08d9d6, 0xffc837, 0xa855f7, 0x10b981].map(lin);
    const add = (b: Partial<BoatAgent> & Pick<BoatAgent, 'fleet' | 'kind' | 'xCenter' | 'zStart' | 'zEnd'>, flag?: [number, number, number, number, number]): void => {
      const a: BoatAgent = { color: this.white, t: 0.5, dir: 1, speed: 0, phase: this.boats.length * 1.4, scale: 1, yaw: 0, ...b };
      if (flag) {
        const f = M.createVietnamFlagMesh(flag[0], flag[1], flag[2]);
        f.group.visible = false;
        f.group.userData.at = new THREE.Vector3(0, flag[3], flag[4]);
        this.boatsGroup.add(f.group);
        a.flag = f;
      }
      this.boats.push(a);
    };
    for (let i = 0; i < 10; i++)
      add(
        { fleet: i % 3, kind: 'cruise', color: neon[i % neon.length], xCenter: -50 + (i % 2 === 0 ? -1 : 1) * (28 + (i % 3) * 16), zStart: 480, zEnd: -1130, t: ((i * 3) % 10) / 10 + 0.05, dir: i % 2 === 0 ? 1 : -1, speed: 0.0024 + Math.random() * 0.001, scale: 0.94 + (i % 4) * 0.05 },
        [1.7, 1.15, 2.6, 1.9, 11.4]
      );
    for (let i = 0; i < 6; i++)
      add({ fleet: 3, kind: 'fishing', xCenter: seaX + i * 165, zStart: seaZ + 1400, zEnd: seaZ - 1400, t: (i * 0.17) % 1, dir: i % 2 === 0 ? 1 : -1, speed: 0.0016 + Math.random() * 0.001, phase: i * 2.1, scale: 1.05 + (i % 3) * 0.12 }, [1.3, 0.86, 2.3, 1.3, 5.2]);
    // boats riding at anchor off My Khe
    for (let i = 0; i < 4; i++) add({ fleet: 3, kind: 'anchored', xCenter: 2500 + (i % 2) * 38, zStart: 60 + i * 52, zEnd: 60 + i * 52, scale: 0.92 + (i % 2) * 0.14, yaw: 0.9 + (i % 3) * 0.12 });
    const baskets: [number, number][] = [[16.0604, 108.2496], [16.0616, 108.2504], [16.0632, 108.2499], [16.0585, 108.2502], [16.066, 108.2494]];
    baskets.forEach(([lat, lon], i) => {
      const [x, z] = latLonToWorld(lat, lon);
      add({ fleet: 4, kind: 'basket', xCenter: x, zStart: z, zEnd: z, phase: i * 1.7, scale: 1.05 + (i % 2) * 0.12, yaw: i * 1.1 });
    });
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
  // Per-frame simulation
  // ---------------------------------------------------------------------------

  private isVisible(x: number, y: number, z: number, d: number, r = 3.5): boolean {
    if (d <= 45) return true;
    this.sphere.center.set(x, y + 1, z);
    this.sphere.radius = r;
    return this.frustum.intersectsSphere(this.sphere);
  }

  setViewer(camera: THREE.PerspectiveCamera): void {
    camera.updateMatrixWorld();
    this.viewer.copy(camera.position);
    this.frustum.setFromProjectionMatrix(this.mat4.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  }

  private *fleets(): Iterable<LodFleet> {
    yield* new Set([...this.bikes, ...this.cars]);
    for (const f of [...this.riders, this.pillion, this.signs, ...this.cycloCrew]) if (f) yield f;
    yield* this.boatFleets;
  }

  /**
   * Height of the drawn road ribbon: flat to the kerb, or banked up where the ground rises towards it. getSurfaceHeight()
   * would return the overlapping pavement of side streets near junctions and leave traffic hovering.
   */
  private roadHeight(cx: number, cz: number, nx: number, nz: number, half: number, off: number, lift: number): number {
    const t = this.world.getTerrainHeight(cx, cz);
    const mid = Math.max(0.2, t) + lift + (t > 18 ? 0.42 : 0);
    const edge = Math.max(mid, Math.max(0.2, this.world.getTerrainHeight(cx + nx * half, cz + nz * half)) + lift);
    return mid + (edge - mid) * Math.min(1, off / half);
  }

  private addCar(variant: number, colorIdx: number, m: THREE.Matrix4, d: number): void {
    const [paint, sign] = LIVERY[colorIdx % LIVERY.length];
    const taxi = sign && variant < 2;
    // taxi liveries only on saloons; vans and trucks stay plain
    const color = variant === BUS ? BUS_COLORS[colorIdx % BUS_COLORS.length] : sign && !taxi ? LIVERY[(colorIdx + 1) % LIVERY.length][0] : paint;
    this.cars[variant].add(m, color, d);
    if (taxi && this.signs && this.signPos[variant]) this.signs.add(this.mat4.copy(m).multiply(this.dummy2.matrix.makeTranslation(this.signPos[variant])), sign, d);
    if (variant === CYCLO) this.cycloCrew.forEach((c, i) => c?.add(m, SHIRTS[(colorIdx * 3 + i * 5) % SHIRTS.length], d));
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
        .map((p, i) => ({ i, d: Math.hypot((p.ax + p.bx) / 2 - v.x, (p.az + p.bz) / 2 - v.z), len: p.len }))
        .filter((p) => p.d < reach && p.len > 12)
        .sort((a, b) => a.d - b.d)
        .slice(0, this.crowdMax)
        .map((p) => p.i);
    }
    for (const s of this.nearSpots) {
      const y = s.y ?? this.world.getSurfaceHeight(s.x, s.z);
      if (y < 0.25 || this.world.getRoofHeight(s.x, s.z) > 0) continue;
      const d = Math.hypot(s.x - v.x, y - v.y, s.z - v.z);
      if (!this.isVisible(s.x, y, s.z, d, 2.5)) continue;
      if (d < 30 && this.inZone(s.x, y, s.z, -Math.sin(s.yaw), -Math.cos(s.yaw), s.car ? 2.3 : 0.9, s.car ? 0.95 : 0.4, s.car ? 1.7 : 1.1)) continue;
      this.dummy.position.set(s.x, y, s.z);
      this.dummy.rotation.set(0, s.yaw, s.car ? 0 : 0.08);
      this.dummy.scale.setScalar(1);
      this.dummy.updateMatrix();
      if (s.car) this.addCar(s.variant, Math.floor(s.tint * LIVERY.length), this.dummy.matrix, d);
      else this.bikes[s.tint * 10 % 1 < 0.35 ? 1 : 0].add(this.dummy.matrix, BIKE_COLORS[Math.floor(s.tint * BIKE_COLORS.length)], d);
    }
  }

  private updatePedestrians(elapsed: number): void {
    if (!this.crowd.length) return;
    for (const c of this.crowd) c.begin();
    const per = this.nearWalk.length ? THREE.MathUtils.clamp(Math.ceil(this.crowdMax / this.nearWalk.length), 1, 4) : 0;
    let n = 0;
    for (const i of this.nearWalk) {
      const p = this.walkPaths[i];
      const ux = (p.bx - p.ax) / p.len, uz = (p.bz - p.az) / p.len;
      for (let q = 0; q < per && n < this.crowdMax; q++) {
        const h = (p.seed * 9301 + q * 0.6180339) % 1, k = Math.floor(h * 4096);
        const type = this.crowd[k % this.crowd.length], spec = CROWD[k % this.crowd.length];
        const female = spec.who[0] === 'f';
        const v = female ? 1.24 : 1.36;
        const dir = (k >> 3) % 2 ? 1 : -1;
        const still = (k >> 5) % 5 === 0;
        const travel = still ? 0 : elapsed * v;
        const u = (((p.seed * 7.3 + q * 0.37) * p.len + travel * dir) % p.len + p.len) % p.len;
        // walkers keep to their own line on the pavement
        const side = (((k >> 7) % 5) - 2) * 0.16;
        const x = p.ax + ux * u - uz * side, z = p.az + uz * u + ux * side;
        const y = this.world.getSurfaceHeight(x, z);
        if (y < 0.25 || this.world.getRoofHeight(x, z) > 0) continue;
        const d = Math.hypot(x - this.viewer.x, y - this.viewer.y, z - this.viewer.z);
        if (d > 170 || !this.isVisible(x, y, z, d, 1.4)) continue;
        if (d < 30 && this.inZone(x, y, z, ux, uz, 0.25, 0.25, 1.75)) continue;
        const fade = still ? 1 : Math.min(1, u * 1.5, (p.len - u) * 1.5);
        this.dummy.position.set(x, y, z);
        this.dummy.rotation.set(0, still ? h * 40 : Math.atan2(-ux * dir, -uz * dir), 0);
        this.dummy.scale.setScalar(Math.max(0.0001, fade * (0.92 + ((k >> 4) % 10) * 0.008)));
        this.dummy.updateMatrix();
        const clip = still ? 1 + ((k >> 9) % 2) : 0;
        const c = type.clips[Math.min(clip, type.clips.length - 1)];
        const phase = h * 13 + (still ? elapsed / c.dur : travel / ((female ? 1.29 : 1.41) * c.dur));
        const shirts = spec.who === 'f_aodai' ? AO_DAI : SHIRTS;
        if (type.add(d < this.crowdNear ? 0 : 1, this.dummy.matrix, shirts[k % shirts.length], clip, phase, spec.hat !== 'none' && (k >> 6) % 5 < 2)) n++;
      }
    }
    for (const c of this.crowd) c.end();
  }

  private updateBoats(dt: number, elapsed: number): void {
    for (const b of this.boats) {
      const o = this.dummy;
      if (b.kind === 'basket' || b.kind === 'anchored') {
        const big = b.kind === 'anchored' ? 0.45 : 1;
        o.position.set(b.xCenter, Math.sin(elapsed * 2.1 * big + b.phase) * 0.08, b.zStart);
        o.rotation.set(Math.cos(elapsed * 1.6 * big + b.phase) * 0.05 * big, b.yaw + Math.sin(elapsed * 0.11 + b.phase) * 0.12, Math.sin(elapsed * 1.4 * big + b.phase) * 0.06);
      } else {
        b.t += b.dir * b.speed * dt;
        if (b.t >= 1) {
          b.t = 1;
          b.dir = -1;
        } else if (b.t <= 0) {
          b.t = 0;
          b.dir = 1;
        }
        const z = THREE.MathUtils.lerp(b.zStart, b.zEnd, b.t);
        const curveX = b.kind === 'cruise' ? (z > 0 ? z * 0.16 : z < -1400 ? (z + 1400) * 0.15 : 0) : 0;
        o.position.set(b.xCenter + curveX + Math.sin(elapsed * 0.22 + b.phase) * 6, Math.sin(elapsed * 1.1 + b.phase) * 0.09, z);
        // bows face -Z: moving north (zStart -> zEnd) means no rotation
        o.rotation.set(Math.cos(elapsed * 0.9 + b.phase) * 0.012, b.dir === 1 ? 0 : Math.PI, Math.sin(elapsed * 0.8 + b.phase) * 0.018);
      }
      const d = o.position.distanceTo(this.viewer);
      const show = this.isVisible(o.position.x, 3, o.position.z, d, 17);
      if (b.flag) b.flag.group.visible = show && d < 240 && this.boatFleets.length > 0;
      if (!show) continue;
      o.scale.setScalar(b.scale);
      o.updateMatrix();
      this.boatFleets[b.fleet]?.add(o.matrix, b.color, d);
      if (b.flag?.group.visible) {
        const g = b.flag.group;
        g.position.copy(g.userData.at as THREE.Vector3).applyMatrix4(o.matrix);
        g.quaternion.copy(o.quaternion);
        M.animateVietnamFlag(b.flag.cloth, elapsed, b.phase, 0.1);
      }
    }
  }

  update(dt: number, elapsed: number, nightFactor: number): void {
    const u: FleetUniforms = this.fleetMat.uniforms, bu = this.boatMat.uniforms;
    u.uHead.value = 0.12 + nightFactor * 7;
    u.uTail.value = 0.05 + nightFactor * 1.2;
    u.uNeon.value = 0.12 + nightFactor * 2.2;
    bu.uNeon.value = 0.1 + nightFactor * 2.6;
    this.fallbackU.uHead.value = 0.3 + nightFactor * 14;
    this.fallbackU.uTail.value = 0.25 + nightFactor * 4;

    for (const f of this.fleets()) f.begin();

    this.updateZone();
    this.repopulate();
    this.frame++;
    for (const a of this.traffic) {
      if ((this.frame + a.typeIdx) % 6 === 0) a.want = this.target(a);
      a.cur += (a.want - a.cur) * Math.min(1, dt * (a.want < a.cur ? 6 : 1.6));
      if (a.x < 1e8) {
        a.cur = Math.min(a.cur, this.yieldToPlayer(a, a.x, a.z));
        // turning at a junction: the lane being slid into has to be free as well
        if (Math.abs(a.ox) + Math.abs(a.oz) > 0.3) a.cur = Math.min(a.cur, this.yieldToPlayer(a, a.x - a.ox, a.z - a.oz));
      }
      a.laneOffset += THREE.MathUtils.clamp(a.lane - a.laneOffset, -1, 1) * Math.min(1, dt * THREE.MathUtils.clamp(a.cur * 0.35, 0.7, 2.4));
      a.stuck = a.cur < 0.3 ? a.stuck + dt : 0;
      a.dist += a.dir * a.cur * dt;
      let path = this.paths[a.pathIdx];
      if (a.dist > path.totalLen || a.dist < 0) {
        const on = this.links[a.pathIdx * 2 + (a.dir === 1 ? 0 : 1)];
        if (on.length) {
          const n = on[Math.floor(Math.random() * on.length)];
          a.pathIdx = n.path;
          a.dir = n.dir;
          path = this.paths[n.path];
          a.dist = n.dir === 1 ? 0 : path.totalLen;
          // keep the line through the junction: carry the position over and pick the closest lane
          const e = this.samplePath(path, a.dist);
          const dx = a.x - e.x, dz = a.z - e.z;
          a.dist = THREE.MathUtils.clamp(a.dist + THREE.MathUtils.clamp(dx * e.tx + dz * e.tz, -8, 8), 0, path.totalLen);
          a.lane = this.laneFor(a);
          a.laneOffset = THREE.MathUtils.clamp((dz * e.tx - dx * e.tz) * a.dir, ...this.laneRange(a));
          const s = this.samplePath(path, a.dist);
          a.ox = a.x - (s.x - s.tz * a.dir * a.laneOffset);
          a.oz = a.z - (s.z + s.tx * a.dir * a.laneOffset);
        } else if (path.oneway || Math.hypot(a.x - this.viewer.x, a.z - this.viewer.z) > 60) {
          a.dist = 0;
          a.x = 1e9; // re-enters somewhere near the viewer
          continue;
        } else {
          a.dir = a.dir === 1 ? -1 : 1;
          a.dist = THREE.MathUtils.clamp(a.dist, 0, path.totalLen);
        }
      }
      if (a.x > 1e8) continue;
      const s = this.samplePath(path, a.dist);
      const fx = (a.fx = s.tx * a.dir), fz = (a.fz = s.tz * a.dir);
      const slip = Math.exp(-dt * Math.min(2.4, a.cur * 0.6));
      a.ox *= slip;
      a.oz *= slip;
      const wx = (a.x = s.x - fz * a.laneOffset + a.ox), wz = (a.z = s.z + fx * a.laneOffset + a.oz);
      const dx = wx - this.viewer.x, dz = wz - this.viewer.z;
      if (dx * dx + dz * dz > 640 * 640) {
        a.yaw = NaN;
        continue;
      }
      const wy = path.lift === undefined ? Math.max(0.25, this.world.getSurfaceHeight(wx, wz)) : this.roadHeight(s.x, s.z, -s.tz * a.dir * Math.sign(a.laneOffset), s.tx * a.dir * Math.sign(a.laneOffset), path.width / 2, Math.hypot(wx - s.x, wz - s.z), path.lift);
      a.y = wy;
      const d = Math.hypot(dx, wy - this.viewer.y, dz);
      // a queue behind a parked player dissolves once nobody is looking
      if (a.stuck > 9 && d > 14 && !this.frustum.intersectsSphere(this.sphere.set(this.dummy.position.set(wx, wy + 1, wz), a.length))) {
        a.x = 1e9;
        continue;
      }
      // ease into bends instead of snapping at road vertices
      const yaw = Math.atan2(-fx, -fz);
      let turn = Number.isNaN(a.yaw) ? 0 : yaw - a.yaw;
      turn = Math.atan2(Math.sin(turn), Math.cos(turn));
      if (Number.isNaN(a.yaw) || Math.abs(turn) > 2) a.yaw = yaw;
      else a.yaw += turn * Math.min(1, dt * 5);
      if (!this.isVisible(wx, wy, wz, d, a.variant === BUS ? 6.5 : 3.5)) continue;
      if (d < 45 && this.inZone(wx, wy, wz, fx, fz, a.length / 2, this.halfW(a), a.bike ? 1.8 : CAR_H[a.variant])) {
        if (a.stuck > 2) a.x = 1e9;
        continue;
      }

      this.dummy.position.set(wx, wy, wz);
      this.dummy.rotation.set(0, a.yaw, a.bike ? THREE.MathUtils.clamp(turn * 0.6, -0.3, 0.3) : 0);
      this.dummy.scale.setScalar(1);
      this.dummy.updateMatrix();
      const m = this.dummy.matrix;
      if (a.bike) {
        const r = RIDERS[a.variant];
        this.bikes[r.dream ? 1 : 0].add(m, BIKE_COLORS[a.color], d);
        this.riders[a.variant]?.add(m, SHIRTS[(a.typeIdx * 5) % SHIRTS.length], d);
        if (a.typeIdx % 4 === 1) this.pillion?.add(m, SHIRTS[(a.typeIdx * 5 + 3) % SHIRTS.length], d);
      } else {
        this.addCar(a.variant, a.color, m, d);
      }
    }

    this.updateStreetSpots();
    this.updatePedestrians(elapsed);
    this.updateBoats(dt, elapsed);
    for (const f of this.fleets()) f.end();

    // Update soaring coastal seabirds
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
    for (const c of this.crowd) c.dispose();
    for (const f of this.fleets()) f.dispose();
    this.group.traverse((obj) => (obj as THREE.Mesh).geometry?.dispose());
  }
}

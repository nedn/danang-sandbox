import * as THREE from 'three';
import { latLonToWorld } from '../core/geo';
import type { RoadsData, WorldQuery } from '../core/types';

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

/**
 * Ambient Da Nang City Life with minimal draw calls:
 *  - 78 AI Vietnamese Motorbikes & Cars cruising real OSM roads + bridges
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

  // Instanced traffic meshes
  private bikeBodies!: THREE.InstancedMesh;
  private bikeRiders!: THREE.InstancedMesh;
  private bikeHeadlights!: THREE.InstancedMesh;
  private bikeTaillights!: THREE.InstancedMesh;
  private bikeHeadMat!: THREE.MeshStandardMaterial;
  private bikeTailMat!: THREE.MeshStandardMaterial;

  private carBodies!: THREE.InstancedMesh;
  private carCabins!: THREE.InstancedMesh;
  private carHeadlights!: THREE.InstancedMesh;
  private carTaillights!: THREE.InstancedMesh;
  private carHeadMat!: THREE.MeshStandardMaterial;
  private carTailMat!: THREE.MeshStandardMaterial;

  // Instanced flapping seabirds (2 draw calls total!)
  private birdLeftWings!: THREE.InstancedMesh;
  private birdRightWings!: THREE.InstancedMesh;

  private readonly dummy = new THREE.Object3D();
  private readonly dummy2 = new THREE.Object3D();
  private readonly countMotorbikes = 52;
  private readonly countCars = 26;

  constructor(world: WorldQuery, roadsData?: RoadsData) {
    this.world = world;
    this.group.name = 'AmbientLife';

    this.extractRoadPaths(roadsData);
    this.buildTraffic();
    this.buildBoats();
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
        .slice(0, 32);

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
    // Vietnamese Motorbikes (Xe Máy)
    const bikeColors = [0xd62828, 0xf77f00, 0x0077b6, 0x2a9d8f, 0xf4f1de, 0x264653, 0xe9c46a];
    const bikeBodyGeo = new THREE.BoxGeometry(0.62, 0.72, 1.85);
    const bikeRiderGeo = new THREE.CylinderGeometry(0.24, 0.3, 1.15, 6);
    const bikeLightGeo = new THREE.BoxGeometry(0.28, 0.16, 0.12);

    this.bikeBodies = new THREE.InstancedMesh(
      bikeBodyGeo,
      new THREE.MeshStandardMaterial({ roughness: 0.4, metalness: 0.35 }),
      this.countMotorbikes,
    );
    this.bikeRiders = new THREE.InstancedMesh(
      bikeRiderGeo,
      new THREE.MeshStandardMaterial({ roughness: 0.78 }),
      this.countMotorbikes,
    );
    this.bikeHeadMat = new THREE.MeshStandardMaterial({ color: 0xfff8dc, emissive: 0xffe99a, emissiveIntensity: 0.25 });
    this.bikeTailMat = new THREE.MeshStandardMaterial({ color: 0xff2233, emissive: 0xff1122, emissiveIntensity: 0.25 });
    this.bikeHeadlights = new THREE.InstancedMesh(bikeLightGeo, this.bikeHeadMat, this.countMotorbikes);
    this.bikeTaillights = new THREE.InstancedMesh(bikeLightGeo, this.bikeTailMat, this.countMotorbikes);

    // Cars / Da Nang Taxis
    const carColors = [0xf2f4f7, 0x16a34a, 0xeab308, 0x1e293b, 0x2563eb, 0xdc2626, 0x94a3b8];
    const carBodyGeo = new THREE.BoxGeometry(1.9, 0.86, 4.35);
    const carCabinGeo = new THREE.BoxGeometry(1.62, 0.72, 2.35);
    const carLightGeo = new THREE.BoxGeometry(1.5, 0.2, 0.14);

    this.carBodies = new THREE.InstancedMesh(
      carBodyGeo,
      new THREE.MeshStandardMaterial({ roughness: 0.32, metalness: 0.5 }),
      this.countCars,
    );
    this.carCabins = new THREE.InstancedMesh(
      carCabinGeo,
      new THREE.MeshStandardMaterial({ color: 0x1c2836, roughness: 0.18, metalness: 0.72 }),
      this.countCars,
    );
    this.carHeadMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff2c2, emissiveIntensity: 0.25 });
    this.carTailMat = new THREE.MeshStandardMaterial({ color: 0xff2233, emissive: 0xff1122, emissiveIntensity: 0.25 });
    this.carHeadlights = new THREE.InstancedMesh(carLightGeo, this.carHeadMat, this.countCars);
    this.carTaillights = new THREE.InstancedMesh(carLightGeo, this.carTailMat, this.countCars);

    const col = new THREE.Color();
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
      col.setHex(bikeColors[i % bikeColors.length]);
      this.bikeBodies.setColorAt(i, col);
      col.setHex([0x3b82f6, 0xef4444, 0xf59e0b, 0x10b981, 0xfef3c7, 0x6366f1][i % 6]);
      this.bikeRiders.setColorAt(i, col);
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
      col.setHex(carColors[i % carColors.length]);
      this.carBodies.setColorAt(i, col);
    }

    if (this.bikeBodies.instanceColor) this.bikeBodies.instanceColor.needsUpdate = true;
    if (this.bikeRiders.instanceColor) this.bikeRiders.instanceColor.needsUpdate = true;
    if (this.carBodies.instanceColor) this.carBodies.instanceColor.needsUpdate = true;

    this.bikeBodies.frustumCulled = false;
    this.bikeRiders.frustumCulled = false;
    this.bikeHeadlights.frustumCulled = false;
    this.bikeTaillights.frustumCulled = false;
    this.carBodies.frustumCulled = false;
    this.carCabins.frustumCulled = false;
    this.carHeadlights.frustumCulled = false;
    this.carTaillights.frustumCulled = false;

    this.group.add(
      this.bikeBodies,
      this.bikeRiders,
      this.bikeHeadlights,
      this.bikeTaillights,
      this.carBodies,
      this.carCabins,
      this.carHeadlights,
      this.carTaillights,
    );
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
    const hlIntensity = 0.15 + nightFactor * 2.8;
    const tlIntensity = 0.2 + nightFactor * 2.4;
    this.bikeHeadMat.emissiveIntensity = hlIntensity;
    this.bikeTailMat.emissiveIntensity = tlIntensity;
    this.carHeadMat.emissiveIntensity = hlIntensity;
    this.carTailMat.emissiveIntensity = tlIntensity;

    // 2) Update traffic cruising along real OSM roads + bridges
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
      const wy = Math.max(0.3, this.world.getSurfaceHeight(wx, wz));
      const yaw = Math.atan2(fx, fz);

      if (a.kind === 'motorbike') {
        const i = a.typeIdx;
        this.dummy.position.set(wx, wy + 0.42, wz);
        this.dummy.rotation.set(0, yaw, 0);
        this.dummy.scale.set(1, 1, 1);
        this.dummy.updateMatrix();
        this.bikeBodies.setMatrixAt(i, this.dummy.matrix);

        this.dummy.position.set(wx - fx * 0.15, wy + 1.15, wz - fz * 0.15);
        this.dummy.updateMatrix();
        this.bikeRiders.setMatrixAt(i, this.dummy.matrix);

        this.dummy.position.set(wx + fx * 0.92, wy + 0.62, wz + fz * 0.92);
        this.dummy.updateMatrix();
        this.bikeHeadlights.setMatrixAt(i, this.dummy.matrix);

        this.dummy.position.set(wx - fx * 0.94, wy + 0.56, wz - fz * 0.94);
        this.dummy.updateMatrix();
        this.bikeTaillights.setMatrixAt(i, this.dummy.matrix);
      } else {
        const i = a.typeIdx;
        this.dummy.position.set(wx, wy + 0.56, wz);
        this.dummy.rotation.set(0, yaw, 0);
        this.dummy.scale.set(1, 1, 1);
        this.dummy.updateMatrix();
        this.carBodies.setMatrixAt(i, this.dummy.matrix);

        this.dummy.position.set(wx - fx * 0.2, wy + 1.28, wz - fz * 0.2);
        this.dummy.updateMatrix();
        this.carCabins.setMatrixAt(i, this.dummy.matrix);

        this.dummy.position.set(wx + fx * 2.18, wy + 0.55, wz + fz * 2.18);
        this.dummy.updateMatrix();
        this.carHeadlights.setMatrixAt(i, this.dummy.matrix);

        this.dummy.position.set(wx - fx * 2.18, wy + 0.58, wz - fz * 2.18);
        this.dummy.updateMatrix();
        this.carTaillights.setMatrixAt(i, this.dummy.matrix);
      }
    }
    this.bikeBodies.instanceMatrix.needsUpdate = true;
    this.bikeRiders.instanceMatrix.needsUpdate = true;
    this.bikeHeadlights.instanceMatrix.needsUpdate = true;
    this.bikeTaillights.instanceMatrix.needsUpdate = true;
    this.carBodies.instanceMatrix.needsUpdate = true;
    this.carCabins.instanceMatrix.needsUpdate = true;
    this.carHeadlights.instanceMatrix.needsUpdate = true;
    this.carTaillights.instanceMatrix.needsUpdate = true;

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

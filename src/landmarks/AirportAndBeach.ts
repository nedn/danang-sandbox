import * as THREE from 'three';
import { solidBox, solidRound } from './solids';
import { latLonToWorld } from '../core/geo';
import type { RoadsData, WorldQuery } from '../core/types';
import { getTowerGlassTextures } from './landmarkUtils';

interface BuoyItem {
  mesh: THREE.Mesh;
  baseY: number;
  phase: number;
}

/**
 * Handcrafted Da Nang International Airport (terminal, ATC tower w/ rotating radar,
 * runway threshold & animated sequential approach lights, parked airliners)
 * AND My Khe Beach coastal furnishings (colorful instanced umbrellas, lounge chairs,
 * lifeguard towers, wooden boardwalk entries, floating swim buoys).
 */
export class AirportAndBeach {
  readonly group = new THREE.Group();

  private radarDish!: THREE.Group;
  private atcBeaconMat!: THREE.MeshStandardMaterial;
  private terminalGlassMat!: THREE.MeshStandardMaterial;
  private runwayEdgeMat!: THREE.MeshStandardMaterial;
  private rabbitLights: THREE.MeshStandardMaterial[] = [];
  private buoys: BuoyItem[] = [];

  constructor(world: WorldQuery, roadsData?: RoadsData) {
    this.group.name = 'AirportAndBeach';
    this.buildAirport(world, roadsData);
    this.buildMyKheBeach(world);
  }

  /** Da Nang International Airport (16.0439..16.0600, ~108.2020) */
  private buildAirport(world: WorldQuery, roadsData?: RoadsData): void {
    const g = new THREE.Group();
    g.name = 'DaNangAirport';

    // Runways run North-South near lon 108.2020 (35L/17R & 35R/17L)
    const [rwX, rwNorthZ] = latLonToWorld(16.0620, 108.2020);
    const [, rwSouthZ] = latLonToWorld(16.0430, 108.2020);
    const rwBaseY = Math.max(2.0, world.getTerrainHeight(rwX, (rwNorthZ + rwSouthZ) * 0.5));

    // --- Modern Curved Airport Terminal T1/T2 east of apron (lon ~108.2066) ---
    const [termX, termZ] = latLonToWorld(16.0545, 108.2066);
    const termY = Math.max(2.0, world.getTerrainHeight(termX, termZ));
    const termGroup = new THREE.Group();
    termGroup.position.set(termX, termY, termZ);
    solidBox(world, termGroup, 0, 0, 58, 290, -4, 15);

    const concreteMat = new THREE.MeshStandardMaterial({ color: 0xdfe4ea, roughness: 0.72 });
    const silverMat = new THREE.MeshStandardMaterial({ color: 0xcbd4de, metalness: 0.72, roughness: 0.28 });
    const { map, emissiveMap } = getTowerGlassTextures();
    const gMap = map.clone();
    gMap.repeat.set(5, 1);
    gMap.needsUpdate = true;
    const gEm = emissiveMap.clone();
    gEm.repeat.set(5, 1);
    gEm.needsUpdate = true;
    this.terminalGlassMat = new THREE.MeshStandardMaterial({
      map: gMap,
      emissiveMap: gEm,
      emissive: 0xffe4b2,
      emissiveIntensity: 0.1,
      metalness: 0.65,
      roughness: 0.2,
    });

    // Main terminal hall slab + glass curtain facade
    const hall = new THREE.Mesh(new THREE.BoxGeometry(58, 15, 290), this.terminalGlassMat);
    hall.position.y = 7.5;
    hall.castShadow = true;
    hall.receiveShadow = true;
    termGroup.add(hall);

    // Sweeping seagull-wing curved silver roof overhanging apron & curbside
    const roofShape = new THREE.Shape();
    roofShape.moveTo(-42, 0);
    roofShape.quadraticCurveTo(0, 12.5, 42, 0);
    roofShape.lineTo(42, 2.2);
    roofShape.quadraticCurveTo(0, 15.0, -42, 2.2);
    roofShape.closePath();
    const roofGeo = new THREE.ExtrudeGeometry(roofShape, { depth: 315, bevelEnabled: false });
    roofGeo.translate(0, 0, -157.5);
    const roofMesh = new THREE.Mesh(roofGeo, silverMat);
    roofMesh.position.y = 14.5;
    roofMesh.castShadow = true;
    termGroup.add(roofMesh);

    // 5 telescoping jet bridges extending onto the west apron + parked stylized airliners
    const bridgeMat = new THREE.MeshStandardMaterial({ color: 0xeaf0f6, roughness: 0.45 });
    for (let i = -2; i <= 2; i++) {
      const bz = i * 54;
      const jb = new THREE.Mesh(new THREE.BoxGeometry(28, 3.6, 4.2), bridgeMat);
      jb.position.set(-42, 5.2, bz);
      termGroup.add(jb);

      if (i % 2 === 0 || i === 1) {
        const plane = this.createAirlinerMesh(i === 0 ? 0x1064a3 : i === 1 ? 0xd9382e : 0x0f8a8c);
        plane.position.set(-72, 2.8, bz);
        plane.rotation.y = Math.PI / 2;
        termGroup.add(plane);
      }
    }

    // Apron concrete foundation skirt
    const apronBase = new THREE.Mesh(new THREE.BoxGeometry(110, 4, 340), concreteMat);
    apronBase.position.set(-18, -1.9, 0);
    apronBase.receiveShadow = true;
    termGroup.add(apronBase);
    g.add(termGroup);

    // --- Air Traffic Control Tower (~56m tall) ---
    const [atcX, atcZ] = latLonToWorld(16.0578, 108.2062);
    const atcY = Math.max(2.0, world.getTerrainHeight(atcX, atcZ));
    const atc = new THREE.Group();
    atc.position.set(atcX, atcY, atcZ);
    solidRound(world, atc, 0, 0, 5, -4, 56);

    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 5.2, 42, 12), concreteMat);
    shaft.position.y = 21;
    shaft.castShadow = true;
    atc.add(shaft);

    const neck = new THREE.Mesh(new THREE.CylinderGeometry(6.8, 3.4, 5.5, 8), concreteMat);
    neck.position.y = 43.5;
    atc.add(neck);

    const cab = new THREE.Mesh(
      new THREE.CylinderGeometry(7.8, 6.4, 5.6, 8),
      new THREE.MeshStandardMaterial({ color: 0x1c3a4f, emissive: 0x62e0c4, emissiveIntensity: 0.28, metalness: 0.7, roughness: 0.16 }),
    );
    cab.position.y = 48.8;
    atc.add(cab);

    const cabRoof = new THREE.Mesh(new THREE.ConeGeometry(8.8, 2.8, 8), silverMat);
    cabRoof.position.y = 53.0;
    atc.add(cabRoof);

    // Rotating radar dish
    this.radarDish = new THREE.Group();
    this.radarDish.position.y = 55.6;
    const dish = new THREE.Mesh(new THREE.BoxGeometry(8.2, 1.3, 0.9), new THREE.MeshStandardMaterial({ color: 0xf4f6f8, roughness: 0.3 }));
    this.radarDish.add(dish);
    atc.add(this.radarDish);

    this.atcBeaconMat = new THREE.MeshStandardMaterial({ color: 0xff2244, emissive: 0xff1133, emissiveIntensity: 2.0 });
    const atcBeacon = new THREE.Mesh(new THREE.SphereGeometry(0.75, 8, 8), this.atcBeaconMat);
    atcBeacon.position.y = 57.6;
    atc.add(atcBeacon);
    g.add(atc);

    // --- Runway Threshold Lights, Edge Lights & Sequential Approach "Rabbit" Lights ---
    // Read actual tilted OSM runways from roads.json so lights hug pavement pixel-accurately!
    const runwaySegs: Array<{ p0: [number, number]; p1: [number, number]; halfW: number }> = [];
    if (roadsData?.roads?.length) {
      for (const r of roadsData.roads) {
        if (r.cls === 'runway' && r.points.length >= 2) {
          const a = r.points[0];
          const b = r.points[r.points.length - 1];
          // Ensure p0 is north end (smaller Z), p1 is south end (larger Z)
          if (a[1] <= b[1]) {
            runwaySegs.push({ p0: a, p1: b, halfW: (r.width || 45) * 0.5 + 1.5 });
          } else {
            runwaySegs.push({ p0: b, p1: a, halfW: (r.width || 45) * 0.5 + 1.5 });
          }
        }
      }
    }
    if (runwaySegs.length === 0) {
      runwaySegs.push({ p0: [rwX, rwNorthZ], p1: [rwX, rwSouthZ], halfW: 24 });
    }

    const rwEdgePositions: THREE.Vector3[] = [];
    const rwThreshPositions: THREE.Vector3[] = [];
    const rwEndPositions: THREE.Vector3[] = [];

    for (const seg of runwaySegs) {
      const dx = seg.p1[0] - seg.p0[0];
      const dz = seg.p1[1] - seg.p0[1];
      const len = Math.max(1, Math.hypot(dx, dz));
      const ux = dx / len;
      const uz = dz / len;
      const px = -uz; // perpendicular right-hand normal
      const pz = ux;

      const edgeLenSteps = 26;
      for (let i = 0; i <= edgeLenSteps; i++) {
        const f = i / edgeLenSteps;
        const cx = seg.p0[0] + dx * f;
        const cz = seg.p0[1] + dz * f;
        for (const s of [-1, 1]) {
          const ex = cx + px * seg.halfW * s;
          const ez = cz + pz * seg.halfW * s;
          const ey = Math.max(rwBaseY, world.getTerrainHeight(ex, ez)) + 0.55;
          rwEdgePositions.push(new THREE.Vector3(ex, ey, ez));
        }
      }
      // Green threshold bar (south landing end p1) & Red end bar (north end p0)
      for (let k = -4; k <= 4; k++) {
        const offset = (k / 4) * (seg.halfW * 0.88);
        const sx = seg.p1[0] + px * offset;
        const sz = seg.p1[1] + pz * offset;
        rwThreshPositions.push(new THREE.Vector3(sx, Math.max(rwBaseY, world.getTerrainHeight(sx, sz)) + 0.65, sz));
        const nx = seg.p0[0] + px * offset;
        const nz = seg.p0[1] + pz * offset;
        rwEndPositions.push(new THREE.Vector3(nx, Math.max(rwBaseY, world.getTerrainHeight(nx, nz)) + 0.65, nz));
      }
    }

    const addInstancedLights = (pts: THREE.Vector3[], mat: THREE.Material, radius = 0.72) => {
      const mesh = new THREE.InstancedMesh(new THREE.SphereGeometry(radius, 6, 5), mat, pts.length);
      const d = new THREE.Object3D();
      pts.forEach((p, idx) => {
        d.position.copy(p);
        d.updateMatrix();
        mesh.setMatrixAt(idx, d.matrix);
      });
      mesh.instanceMatrix.needsUpdate = true;
      g.add(mesh);
    };

    this.runwayEdgeMat = new THREE.MeshStandardMaterial({ color: 0xfff5dc, emissive: 0xffe49e, emissiveIntensity: 0.9 });
    addInstancedLights(rwEdgePositions, this.runwayEdgeMat, 0.72);
    addInstancedLights(rwThreshPositions, new THREE.MeshStandardMaterial({ color: 0x22ff88, emissive: 0x00ee66, emissiveIntensity: 1.8 }), 0.85);
    addInstancedLights(rwEndPositions, new THREE.MeshStandardMaterial({ color: 0xff3344, emissive: 0xff1122, emissiveIntensity: 1.8 }), 0.85);

    // Animated sequential rabbit-chase approach lights extending south of primary Runway 35R/35L
    const prim = runwaySegs[0];
    const pdx = prim.p1[0] - prim.p0[0];
    const pdz = prim.p1[1] - prim.p0[1];
    const plen = Math.max(1, Math.hypot(pdx, pdz));
    const pux = pdx / plen;
    const puz = pdz / plen;
    for (let i = 0; i < 10; i++) {
      const dist = 32 + i * 34;
      const lx = prim.p1[0] + pux * dist;
      const lz = prim.p1[1] + puz * dist;
      const ly = Math.max(1.5, world.getTerrainHeight(lx, lz)) + 1.4;
      const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xdff6ff, emissiveIntensity: 0.5 });
      this.rabbitLights.push(mat);
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(1.15, 7, 6), mat);
      bulb.position.set(lx, ly, lz);
      g.add(bulb);
    }

    this.group.add(g);
  }

  private createAirlinerMesh(liveryColor: number): THREE.Group {
    const p = new THREE.Group();
    const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf4f7fa, roughness: 0.25, metalness: 0.25 });
    const tailMat = new THREE.MeshStandardMaterial({ color: liveryColor, roughness: 0.3, metalness: 0.25 });

    const body = new THREE.Mesh(new THREE.CylinderGeometry(2.1, 2.1, 30, 12), whiteMat);
    body.rotation.x = Math.PI / 2;
    body.castShadow = true;
    p.add(body);

    const nose = new THREE.Mesh(new THREE.SphereGeometry(2.1, 10, 8), whiteMat);
    nose.scale.set(1, 0.9, 1.8);
    nose.position.z = 15;
    p.add(nose);

    const wing = new THREE.Mesh(new THREE.BoxGeometry(34, 0.45, 5.2), whiteMat);
    wing.position.set(0, -0.4, 2);
    p.add(wing);

    for (const s of [-1, 1]) {
      const eng = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.9, 4.2, 8), tailMat);
      eng.rotation.x = Math.PI / 2;
      eng.position.set(s * 6.5, -1.2, 3.8);
      p.add(eng);
    }

    const tailFin = new THREE.Mesh(new THREE.BoxGeometry(0.45, 6.8, 5.2), tailMat);
    tailFin.position.set(0, 3.8, -13.5);
    p.add(tailFin);

    const hStab = new THREE.Mesh(new THREE.BoxGeometry(11.5, 0.3, 2.8), whiteMat);
    hStab.position.set(0, 0.8, -13.8);
    p.add(hStab);
    return p;
  }

  /** My Khe Beach (16.050..16.072, ~108.2485) — colorful umbrellas, loungers, lifeguards, boardwalks, buoys */
  private buildMyKheBeach(world: WorldQuery): void {
    const g = new THREE.Group();
    g.name = 'MyKheBeach';

    const umbrellaColors = [0xff5a5f, 0x00b4d8, 0xffbe0b, 0xf8f9fa, 0xfb8500, 0x2ec4b6];
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x6f4e37, roughness: 0.85 });
    const woodMat = new THREE.MeshStandardMaterial({ color: 0xc29563, roughness: 0.82 });
    const whiteTowerMat = new THREE.MeshStandardMaterial({ color: 0xf4f6f8, roughness: 0.6 });
    const redRoofMat = new THREE.MeshStandardMaterial({ color: 0xd62828, roughness: 0.5 });
    const thatchMat = new THREE.MeshStandardMaterial({ color: 0xc8a464, roughness: 0.92 });

    const umbrellaPositions: Array<{ x: number; y: number; z: number; yaw: number; colorIdx: number }> = [];
    const chairTransforms: Array<{ x: number; y: number; z: number; yaw: number }> = [];
    const towerSpots: Array<{ x: number; y: number; z: number }> = [];
    const cabanaSpots: Array<{ x: number; y: number; z: number }> = [];
    const boardwalkSpots: Array<{ x: number; y: number; z: number }> = [];
    const buoySpots: Array<{ x: number; z: number }> = [];

    // Sample densely north-south along My Khe Beach (16.046..16.074 -> ~3.1km!) finding exact shoreline sand strip
    const samples = 110;
    for (let i = 0; i < samples; i++) {
      const lat = THREE.MathUtils.lerp(16.046, 16.074, i / (samples - 1));
      const [, z] = latLonToWorld(lat, 108.2485);

      // Scan west->east to find exact East Sea shoreline transition (!isWater -> isWater)
      let shoreX = Number.NaN;
      for (let dLon = 0; dLon <= 0.0085; dLon += 0.00014) {
        const [sx] = latLonToWorld(lat, 108.2448 + dLon);
        if (world.isWater(sx, z)) {
          shoreX = sx;
          break;
        }
      }
      if (Number.isNaN(shoreX)) continue;

      const dryEndX = shoreX - 11;

      // Dense resort rows of colorful umbrellas & lounge chairs strictly on dry My Khe sand (~240+ umbrellas!)
      const rowOffsets = [19, 34, 49];
      for (let r = 0; r < rowOffsets.length; r++) {
        if ((i + r) % 3 === 1 && r === 2) continue; // subtle organic resort gaps
        const ux = shoreX - rowOffsets[r] + (Math.random() - 0.5) * 4.5;
        const uz = z + (Math.random() - 0.5) * 6.0;
        if (!world.isWater(ux, uz) && ux < dryEndX) {
          const uy = Math.max(0.35, world.getTerrainHeight(ux, uz));
          const colorIdx = (i + r * 2) % umbrellaColors.length;
          umbrellaPositions.push({ x: ux, y: uy, z: uz, yaw: Math.random() * Math.PI, colorIdx });
          chairTransforms.push({ x: ux + 0.3, y: uy, z: uz - 1.5, yaw: 0.08 });
          chairTransforms.push({ x: ux + 0.3, y: uy, z: uz + 1.5, yaw: -0.08 });
        }
      }

      // Wooden thatched beach cabanas / refreshment huts along upper beach edge
      if (i % 10 === 5) {
        const cx = shoreX - 62;
        if (!world.isWater(cx, z)) {
          cabanaSpots.push({ x: cx, y: Math.max(0.45, world.getTerrainHeight(cx, z)), z });
        }
      }

      // Lifeguard towers spaced visibly along the active swim strip
      if (i % 14 === 7) {
        const tx = shoreX - 24;
        if (!world.isWater(tx, z)) {
          towerSpots.push({ x: tx, y: Math.max(0.35, world.getTerrainHeight(tx, z)), z });
        }
      }

      // Wooden boardwalk beach entry paths leading from Võ Nguyên Giáp down onto the sand
      if (i % 9 === 2) {
        const bx = shoreX - 68;
        if (!world.isWater(bx, z)) {
          boardwalkSpots.push({ x: bx, y: Math.max(0.5, world.getTerrainHeight(bx, z)), z });
        }
      }

      // Floating coastal swim-zone buoys offshore in turquoise surf
      if (i % 4 === 0) {
        buoySpots.push({ x: shoreX + 42, z });
      }
    }

    // Build instanced thatched beach cabanas along western sand strip
    for (const c of cabanaSpots) {
      const hut = new THREE.Group();
      hut.position.set(c.x, c.y, c.z);
      for (const sx of [-2.4, 2.4]) {
        for (const sz of [-2.4, 2.4]) {
          const post = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 3.2, 6), poleMat);
          post.position.set(sx, 1.6, sz);
          hut.add(post);
        }
      }
      const deck = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.35, 5.6), woodMat);
      deck.position.y = 0.25;
      hut.add(deck);
      const roof = new THREE.Mesh(new THREE.ConeGeometry(4.4, 2.2, 4), thatchMat);
      roof.position.y = 4.1;
      roof.rotation.y = Math.PI / 4;
      roof.castShadow = true;
      hut.add(roof);
      g.add(hut);
    }

    // Build instanced umbrellas (1 draw call for poles + 1 draw call for colored canopies!)
    if (umbrellaPositions.length > 0) {
      const canopyGeo = new THREE.ConeGeometry(2.65, 1.05, 8);
      const canopyMat = new THREE.MeshStandardMaterial({ roughness: 0.65 });
      const canopies = new THREE.InstancedMesh(canopyGeo, canopyMat, umbrellaPositions.length);
      const poles = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.11, 0.13, 3.0, 5), poleMat, umbrellaPositions.length);
      const d = new THREE.Object3D();
      const col = new THREE.Color();

      umbrellaPositions.forEach((u, i) => {
        d.position.set(u.x, u.y + 1.5, u.z);
        d.rotation.set(0.06, u.yaw, 0.04);
        d.scale.set(1, 1, 1);
        d.updateMatrix();
        poles.setMatrixAt(i, d.matrix);

        d.position.set(u.x, u.y + 2.95, u.z);
        d.updateMatrix();
        canopies.setMatrixAt(i, d.matrix);
        col.setHex(umbrellaColors[u.colorIdx]);
        canopies.setColorAt(i, col);
      });
      poles.instanceMatrix.needsUpdate = true;
      canopies.instanceMatrix.needsUpdate = true;
      if (canopies.instanceColor) canopies.instanceColor.needsUpdate = true;
      g.add(poles, canopies);
    }

    // Instanced lounge chairs
    if (chairTransforms.length > 0) {
      const chairGeo = new THREE.BoxGeometry(2.1, 0.42, 0.85);
      const chairs = new THREE.InstancedMesh(chairGeo, woodMat, chairTransforms.length);
      const d = new THREE.Object3D();
      chairTransforms.forEach((c, i) => {
        d.position.set(c.x, c.y + 0.35, c.z);
        d.rotation.set(0, c.yaw, 0);
        d.scale.set(1, 1, 1);
        d.updateMatrix();
        chairs.setMatrixAt(i, d.matrix);
      });
      chairs.instanceMatrix.needsUpdate = true;
      g.add(chairs);
    }

    // Wooden coastal lifeguard towers
    for (const s of towerSpots) {
      const t = new THREE.Group();
      t.position.set(s.x, s.y, s.z);
      for (const sx of [-1.2, 1.2]) {
        for (const sz of [-1.2, 1.2]) {
          const leg = new THREE.Mesh(new THREE.BoxGeometry(0.28, 3.6, 0.28), woodMat);
          leg.position.set(sx, 1.8, sz);
          t.add(leg);
        }
      }
      const platform = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.35, 3.2), woodMat);
      platform.position.y = 3.6;
      t.add(platform);
      const cabin = new THREE.Mesh(new THREE.BoxGeometry(2.6, 2.2, 2.6), whiteTowerMat);
      cabin.position.y = 4.9;
      t.add(cabin);
      const roof = new THREE.Mesh(new THREE.ConeGeometry(2.5, 1.1, 4), redRoofMat);
      roof.position.y = 6.5;
      roof.rotation.y = Math.PI / 4;
      t.add(roof);
      g.add(t);
    }

    // Wooden boardwalk beach entries
    for (const b of boardwalkSpots) {
      const bw = new THREE.Mesh(new THREE.BoxGeometry(22, 0.32, 3.8), woodMat);
      bw.position.set(b.x, b.y + 0.2, b.z);
      bw.receiveShadow = true;
      g.add(bw);
    }

    // Floating coastal orange/red buoys bobbing gently in East Sea surf
    const buoyGeo = new THREE.SphereGeometry(0.95, 8, 6);
    const buoyMat = new THREE.MeshStandardMaterial({ color: 0xff5400, emissive: 0xff3b00, emissiveIntensity: 0.25, roughness: 0.35 });
    buoySpots.forEach((b, i) => {
      const mesh = new THREE.Mesh(buoyGeo, buoyMat);
      mesh.scale.set(1, 1.35, 1);
      mesh.position.set(b.x, 0.25, b.z);
      g.add(mesh);
      this.buoys.push({ mesh, baseY: 0.25, phase: i * 1.1 });
    });

    this.group.add(g);
  }

  update(dt: number, elapsed: number, nightFactor: number): void {
    // Rotating ATC radar dish & aviation beacon
    this.radarDish.rotation.y += dt * 1.4;
    this.atcBeaconMat.emissiveIntensity = Math.sin(elapsed * 4.2) > 0.2 ? 2.8 : 0.25;
    this.terminalGlassMat.emissiveIntensity = 0.08 + nightFactor * 1.1;

    // Runway lighting brightness
    this.runwayEdgeMat.emissiveIntensity = 0.65 + nightFactor * 2.1;

    // Sequential rabbit-chase approach lights
    const activeIdx = Math.floor(elapsed * 12) % this.rabbitLights.length;
    for (let i = 0; i < this.rabbitLights.length; i++) {
      const dist = (activeIdx - i + this.rabbitLights.length) % this.rabbitLights.length;
      this.rabbitLights[i].emissiveIntensity = dist === 0 ? 3.8 : 0.4 + nightFactor * 0.9;
    }

    // Bobbing ocean buoys
    for (const b of this.buoys) {
      b.mesh.position.y = b.baseY + Math.sin(elapsed * 2.1 + b.phase) * 0.28;
      b.mesh.rotation.z = Math.sin(elapsed * 1.6 + b.phase) * 0.14;
    }
  }

  dispose(): void {
    this.group.traverse((obj) => {
      if ((obj as THREE.Mesh).geometry) (obj as THREE.Mesh).geometry.dispose();
    });
  }
}

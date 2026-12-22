import * as THREE from 'three';
import { latLonToWorld } from '../core/geo';
import { solidBox, solidRound } from './solids';
import type { WorldQuery } from '../core/types';
import { getGlowSpriteTexture, getTowerGlassTextures, sampleColorPalette } from './landmarkUtils';

const SUNWHEEL_PALETTE = [
  new THREE.Color(0xff3864),
  new THREE.Color(0xffcc29),
  new THREE.Color(0x00e5a0),
  new THREE.Color(0x3a86ff),
  new THREE.Color(0xb544ff),
];

interface WaterJetParticle {
  t: number;
  speed: number;
  jitterX: number;
  jitterZ: number;
}

/**
 * Handcrafted iconic Da Nang buildings & monuments snapped to real DEM terrain:
 *  1. Da Nang Administrative Center ("The Corn Cob") — 166m tapered glass tower
 *  2. Da Nang Cathedral (Pink Church / Nhà thờ Con Gà) — Gothic pink church + golden rooster
 *  3. Love Lock Bridge (Cầu Tình Yêu) & Cá Chép Hóa Rồng (Carp Turning into Dragon)
 *  4. Sun Wheel (Vòng Quay Mặt Trời) — 115m rotating Ferris wheel w/ neon spokes
 *  5. Lady Buddha (Tượng Phật Bà Quan Âm — Linh Ứng Pagoda) — 67m alabaster statue on Son Tra
 */
export class CityLandmarks {
  readonly group = new THREE.Group();

  // Animated handles
  private adminGlassMat!: THREE.MeshStandardMaterial;
  private adminCrownMat!: THREE.MeshStandardMaterial;
  private adminBeaconMat!: THREE.MeshStandardMaterial;

  private cathedralWindowMat!: THREE.MeshStandardMaterial;
  private loveHeartMat!: THREE.MeshStandardMaterial;
  private loveLampMats: THREE.MeshStandardMaterial[] = [];

  // Carp-Dragon fountain spray
  private carpSprayGeo!: THREE.BufferGeometry;
  private carpSprayArr!: Float32Array;
  private carpSprayParticles: WaterJetParticle[] = [];
  private carpMouthWorld = new THREE.Vector3();

  // Sun Wheel rotation & neon LEDs
  private sunWheelRotor!: THREE.Group;
  private sunWheelGondolas: THREE.Group[] = [];
  private sunWheelRimMats: THREE.MeshStandardMaterial[] = [];
  private sunWheelSpokeMats: THREE.MeshStandardMaterial[] = [];

  // Lady Buddha uplighting
  private buddhaLight!: THREE.PointLight;
  private buddhaMarbleMat!: THREE.MeshStandardMaterial;
  private pagodaLanternMat!: THREE.MeshStandardMaterial;

  private readonly tmpColor = new THREE.Color();

  constructor(world: WorldQuery) {
    this.group.name = 'CityLandmarks';
    this.buildAdminCenter(world);
    this.buildPinkCathedral(world);
    this.buildLoveLockAndCarp(world);
    this.buildSunWheel(world);
    this.buildLadyBuddha(world);
  }

  /** Helper: ground Y for buildings/monuments (never sink below 0.6m in riverfront zones) */
  private getGroundY(world: WorldQuery, x: number, z: number): number {
    return Math.max(0.5, world.getTerrainHeight(x, z));
  }

  /** 1. Da Nang Administrative Center ("The Corn Cob") at 16.0772, 108.2223 (~166m tall) */
  private buildAdminCenter(world: WorldQuery): void {
    const [x, z] = latLonToWorld(16.0772, 108.2223);
    const baseY = this.getGroundY(world, x, z);

    const g = new THREE.Group();
    g.position.set(x, baseY, z);
    g.name = 'AdminCenter';
    solidRound(world, g, 0, 0, 37, -8, 2);
    // Tower tapers in at the lobby and again toward the crown
    solidRound(world, g, 0, 0, 26, 0, 9);
    solidRound(world, g, 0, 0, 21.5, 0, 114);
    solidRound(world, g, 0, 0, 14, 0, 146);

    // Stepped circular waterfront plaza podium (with skirt below terrain)
    const plazaMat = new THREE.MeshStandardMaterial({ color: 0xd9dde2, roughness: 0.78 });
    const podium = new THREE.Mesh(new THREE.CylinderGeometry(36, 39, 10, 28), plazaMat);
    podium.position.y = -3.0;
    podium.receiveShadow = true;
    g.add(podium);

    // Flared sculptural glass atrium lobby base (up to ~18m)
    const { map, emissiveMap } = getTowerGlassTextures();
    const tMap = map.clone();
    tMap.repeat.set(3, 2);
    tMap.needsUpdate = true;
    const tEm = emissiveMap.clone();
    tEm.repeat.set(3, 2);
    tEm.needsUpdate = true;

    this.adminGlassMat = new THREE.MeshStandardMaterial({
      map: tMap,
      emissiveMap: tEm,
      emissive: new THREE.Color(0xffe1a8),
      emissiveIntensity: 0.08,
      metalness: 0.68,
      roughness: 0.18,
    });

    // Iconic tapered lighthouse / "Corn Cob" LatheGeometry fuselage (height 0..146m)
    const profile: THREE.Vector2[] = [
      new THREE.Vector2(28, 0),
      new THREE.Vector2(24, 9),
      new THREE.Vector2(18.5, 19),
      new THREE.Vector2(20.5, 42),
      new THREE.Vector2(21.4, 68),
      new THREE.Vector2(20.2, 92),
      new THREE.Vector2(17.5, 114),
      new THREE.Vector2(13.8, 132),
      new THREE.Vector2(10.6, 144),
      new THREE.Vector2(0.01, 146),
    ];
    const towerGeo = new THREE.LatheGeometry(profile, 36);
    const tower = new THREE.Mesh(towerGeo, this.adminGlassMat);
    tower.castShadow = true;
    tower.receiveShadow = true;
    g.add(tower);

    // Signature crisp white horizontal banded louver ribs wrapping the curved glass body
    const ribMat = new THREE.MeshStandardMaterial({
      color: 0xf4f7fa,
      roughness: 0.35,
      metalness: 0.2,
    });
    const evalRadius = (h: number): number => {
      for (let i = 0; i < profile.length - 2; i++) {
        const a = profile[i];
        const b = profile[i + 1];
        if (h >= a.y && h <= b.y) {
          const f = (h - a.y) / (b.y - a.y);
          return a.x + (b.x - a.x) * f;
        }
      }
      return 12;
    };
    const ribCount = 30;
    for (let i = 1; i < ribCount; i++) {
      const h = (i / ribCount) * 141 + 2;
      const r = evalRadius(h) + 0.55;
      const rib = new THREE.Mesh(new THREE.TorusGeometry(r, i % 5 === 0 ? 0.62 : 0.36, 6, 32), ribMat);
      rib.rotation.x = Math.PI / 2;
      rib.position.y = h;
      g.add(rib);
    }

    // Subtle vertical exterior fins catching sunlight & framing the "sail/corn" texture
    for (let f = 0; f < 8; f++) {
      const ang = (f / 8) * Math.PI * 2;
      const pts: THREE.Vector3[] = [];
      for (let s = 0; s <= 12; s++) {
        const h = 10 + (s / 12) * 133;
        const r = evalRadius(h) + 0.7;
        pts.push(new THREE.Vector3(Math.cos(ang) * r, h, Math.sin(ang) * r));
      }
      const fin = new THREE.Mesh(
        new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 16, 0.38, 5, false),
        ribMat,
      );
      g.add(fin);
    }

    // Glowing illuminated crown ring & tapered spire reaching 166m
    this.adminCrownMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0x55d0ff,
      emissiveIntensity: 0.4,
      roughness: 0.2,
    });
    const crownRing = new THREE.Mesh(new THREE.TorusGeometry(11.6, 0.9, 8, 28), this.adminCrownMat);
    crownRing.rotation.x = Math.PI / 2 + 0.14;
    crownRing.position.y = 143;
    g.add(crownRing);

    const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 1.45, 22, 10), ribMat);
    spire.position.y = 155;
    spire.castShadow = true;
    g.add(spire);

    this.adminBeaconMat = new THREE.MeshStandardMaterial({
      color: 0xff2244,
      emissive: 0xff1133,
      emissiveIntensity: 2.0,
    });
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.95, 8, 8), this.adminBeaconMat);
    beacon.position.y = 166.5;
    g.add(beacon);

    this.group.add(g);
  }

  /** 2. Da Nang Cathedral (Pink Church / Nhà thờ Con Gà) at 16.0666, 108.2233 */
  private buildPinkCathedral(world: WorldQuery): void {
    const [x, z] = latLonToWorld(16.0666, 108.2233);
    const baseY = this.getGroundY(world, x, z);

    const g = new THREE.Group();
    g.position.set(x, baseY, z);
    // Cathedral faces East toward Trần Phú St & Han River
    g.rotation.y = Math.PI / 2;
    g.name = 'PinkCathedral';

    const pinkMat = new THREE.MeshStandardMaterial({ color: 0xe79fb0, roughness: 0.78, metalness: 0.04 });
    const trimMat = new THREE.MeshStandardMaterial({ color: 0xf9f1eb, roughness: 0.65 });
    const roofMat = new THREE.MeshStandardMaterial({ color: 0x454f5e, roughness: 0.72, metalness: 0.18 });
    const goldMat = new THREE.MeshStandardMaterial({ color: 0xffcc33, metalness: 0.88, roughness: 0.22 });
    this.cathedralWindowMat = new THREE.MeshStandardMaterial({
      color: 0x263248,
      emissive: 0xffb347,
      emissiveIntensity: 0.12,
      roughness: 0.25,
    });

    // Paved courtyard terrace with skirt down below slope
    const court = new THREE.Mesh(new THREE.BoxGeometry(36, 4, 62), new THREE.MeshStandardMaterial({ color: 0xd8cfc8, roughness: 0.85 }));
    court.position.y = -1.75;
    court.receiveShadow = true;
    g.add(court);

    // Main nave body
    const nave = new THREE.Mesh(new THREE.BoxGeometry(15.5, 16.5, 44), pinkMat);
    nave.position.set(0, 8.25, -4);
    nave.castShadow = true;
    nave.receiveShadow = true;
    g.add(nave);

    // Steep pitched dark-slate Gothic nave roof
    const roofShape = new THREE.Shape();
    roofShape.moveTo(-8.8, 0);
    roofShape.lineTo(0, 9.2);
    roofShape.lineTo(8.8, 0);
    roofShape.closePath();
    const naveRoof = new THREE.Mesh(
      new THREE.ExtrudeGeometry(roofShape, { depth: 45, bevelEnabled: false }),
      roofMat,
    );
    naveRoof.position.set(0, 16.5, -26.5);
    naveRoof.castShadow = true;
    g.add(naveRoof);

    // Side aisles & buttress pilasters
    for (const side of [-1, 1]) {
      const aisle = new THREE.Mesh(new THREE.BoxGeometry(4.2, 10.0, 38), pinkMat);
      aisle.position.set(side * 9.8, 5.0, -4);
      aisle.castShadow = true;
      g.add(aisle);

      const aisleRoof = new THREE.Mesh(new THREE.BoxGeometry(4.8, 0.9, 38.4), roofMat);
      aisleRoof.position.set(side * 9.9, 10.2, -4);
      aisleRoof.rotation.z = side * -0.35;
      g.add(aisleRoof);

      // Gothic buttress columns + pointed lancet stained-glass windows along nave
      for (let b = -3; b <= 3; b++) {
        const pz = -4 + b * 6.0;
        const buttress = new THREE.Mesh(new THREE.BoxGeometry(1.5, 14.5, 1.4), trimMat);
        buttress.position.set(side * 11.6, 7.25, pz);
        g.add(buttress);
        const cap = new THREE.Mesh(new THREE.ConeGeometry(0.95, 2.8, 4), trimMat);
        cap.position.set(side * 11.6, 15.9, pz);
        cap.rotation.y = Math.PI / 4;
        g.add(cap);

        if (b < 3) {
          const winZ = pz + 3.0;
          const winFrame = new THREE.Mesh(new THREE.BoxGeometry(0.55, 6.8, 2.3), trimMat);
          winFrame.position.set(side * 11.95, 6.0, winZ);
          g.add(winFrame);
          const winGlass = new THREE.Mesh(new THREE.BoxGeometry(0.65, 5.9, 1.65), this.cathedralWindowMat);
          winGlass.position.set(side * 12.0, 5.9, winZ);
          g.add(winGlass);
          // Upper clerestory lancet window
          const clere = new THREE.Mesh(new THREE.BoxGeometry(0.6, 3.6, 1.4), this.cathedralWindowMat);
          clere.position.set(side * 7.85, 13.5, winZ);
          g.add(clere);
        }
      }
    }

    // Transept wings
    const transept = new THREE.Mesh(new THREE.BoxGeometry(31, 15.8, 12), pinkMat);
    transept.position.set(0, 7.9, -11);
    transept.castShadow = true;
    g.add(transept);
    const transRoofShape = new THREE.Shape();
    transRoofShape.moveTo(-6.8, 0);
    transRoofShape.lineTo(0, 6.8);
    transRoofShape.lineTo(6.8, 0);
    transRoofShape.closePath();
    const tRoof = new THREE.Mesh(new THREE.ExtrudeGeometry(transRoofShape, { depth: 32, bevelEnabled: false }), roofMat);
    tRoof.rotation.y = Math.PI / 2;
    tRoof.position.set(-16, 15.8, -11);
    g.add(tRoof);

    // Polygonal apse rear sanctuary
    const apse = new THREE.Mesh(new THREE.CylinderGeometry(7.2, 7.2, 15.5, 6), pinkMat);
    apse.position.set(0, 7.75, -27);
    g.add(apse);
    const apseRoof = new THREE.Mesh(new THREE.ConeGeometry(7.8, 7.5, 6), roofMat);
    apseRoof.position.set(0, 19.2, -27);
    g.add(apseRoof);

    // Iconic front west/east entrance porch, pointed portal arches, & circular Rose Window
    const frontZ = 18.5;
    solidBox(world, g, 0, -4, 24, 44, -4, 17); // nave, aisles and buttresses
    solidBox(world, g, 0, -11, 31, 12, -4, 16);
    solidRound(world, g, 0, -27, 7.2, -4, 16);
    solidBox(world, g, 0, frontZ, 20.5, 3.6, -4, 18.5);
    solidBox(world, g, 0, frontZ - 0.6, 10.6, 10.6, 0, 60); // bell tower
    const facade = new THREE.Mesh(new THREE.BoxGeometry(20.5, 18.5, 2.2), pinkMat);
    facade.position.set(0, 9.25, frontZ);
    facade.castShadow = true;
    g.add(facade);

    for (const px of [-5.8, 0, 5.8]) {
      const porchArch = new THREE.Mesh(new THREE.BoxGeometry(px === 0 ? 4.4 : 3.0, px === 0 ? 7.6 : 5.8, 1.4), trimMat);
      porchArch.position.set(px, px === 0 ? 3.8 : 2.9, frontZ + 1.15);
      g.add(porchArch);
      const door = new THREE.Mesh(new THREE.BoxGeometry(px === 0 ? 3.2 : 2.1, px === 0 ? 6.2 : 4.6, 1.6), roofMat);
      door.position.set(px, px === 0 ? 3.1 : 2.3, frontZ + 1.2);
      g.add(door);
    }

    // Glowing ornate Rose Window centered above main portal
    const roseRim = new THREE.Mesh(new THREE.TorusGeometry(2.6, 0.36, 8, 20), trimMat);
    roseRim.position.set(0, 13.8, frontZ + 1.25);
    g.add(roseRim);
    const roseGlass = new THREE.Mesh(new THREE.CircleGeometry(2.45, 20), this.cathedralWindowMat);
    roseGlass.position.set(0, 13.8, frontZ + 1.2);
    g.add(roseGlass);

    // Tall central Gothic Bell Tower rising to ~70m total!
    const towerBase = new THREE.Mesh(new THREE.BoxGeometry(9.6, 26, 9.6), pinkMat);
    towerBase.position.set(0, 29, frontZ - 0.6);
    towerBase.castShadow = true;
    g.add(towerBase);

    // Cream corner pilasters + upper belfry openings
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const pil = new THREE.Mesh(new THREE.BoxGeometry(1.1, 27, 1.1), trimMat);
        pil.position.set(sx * 4.5, 29, frontZ - 0.6 + sz * 4.5);
        g.add(pil);
        const pinnacle = new THREE.Mesh(new THREE.ConeGeometry(0.95, 5.2, 4), trimMat);
        pinnacle.position.set(sx * 4.5, 44.5, frontZ - 0.6 + sz * 4.5);
        pinnacle.rotation.y = Math.PI / 4;
        g.add(pinnacle);
      }
      const belfry = new THREE.Mesh(new THREE.BoxGeometry(0.8, 7.2, 3.6), this.cathedralWindowMat);
      belfry.position.set(sx * 4.7, 34, frontZ - 0.6);
      g.add(belfry);
      const belfryZ = new THREE.Mesh(new THREE.BoxGeometry(3.6, 7.2, 0.8), this.cathedralWindowMat);
      belfryZ.position.set(0, 34, frontZ - 0.6 + sx * 4.7);
      g.add(belfryZ);
    }

    // White cornice band + steep octagonal Gothic spire (reaching ~68m)
    const cornice = new THREE.Mesh(new THREE.BoxGeometry(10.6, 1.2, 10.6), trimMat);
    cornice.position.set(0, 42.2, frontZ - 0.6);
    g.add(cornice);

    const spire = new THREE.Mesh(new THREE.ConeGeometry(4.4, 24, 8), roofMat);
    spire.position.set(0, 54.5, frontZ - 0.6);
    spire.castShadow = true;
    g.add(spire);

    // Finial cross + iconic Golden Rooster weathervane ("Nhà thờ Con Gà") at ~70m!
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.22, 4.5, 6), goldMat);
    mast.position.set(0, 68.2, frontZ - 0.6);
    g.add(mast);

    const crossBar = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.2, 0.2), goldMat);
    crossBar.position.set(0, 68.4, frontZ - 0.6);
    g.add(crossBar);

    // Rooster silhouette (body, chest, tail plume, crest)
    const rooster = new THREE.Group();
    rooster.position.set(0, 70.6, frontZ - 0.6);
    const rBody = new THREE.Mesh(new THREE.SphereGeometry(0.58, 8, 6), goldMat);
    rBody.scale.set(1.35, 0.9, 0.65);
    rooster.add(rBody);
    const rHead = new THREE.Mesh(new THREE.ConeGeometry(0.32, 0.95, 5), goldMat);
    rHead.position.set(0.62, 0.42, 0);
    rHead.rotation.z = -0.3;
    rooster.add(rHead);
    const rTail = new THREE.Mesh(new THREE.ConeGeometry(0.38, 1.15, 5), goldMat);
    rTail.position.set(-0.75, 0.45, 0);
    rTail.rotation.z = 0.85;
    rooster.add(rTail);
    g.add(rooster);

    this.group.add(g);
  }

  /** 3. Love Lock Bridge (Cầu Tình Yêu) & Cá Chép Hóa Rồng snapped directly to the east riverbank */
  private buildLoveLockAndCarp(world: WorldQuery): void {
    const [nomX, z] = latLonToWorld(16.0631, 108.2305);
    // Scan west from nominal lon to locate the exact carved Han River shoreline edge
    let shoreX = nomX - 66;
    for (let sx = nomX + 20; sx >= nomX - 180; sx -= 4) {
      if (world.isWater(sx, z) || world.getTerrainHeight(sx, z) <= 0.1) {
        shoreX = sx + 4;
        break;
      }
    }
    const x = shoreX;
    const bankY = Math.max(2.0, world.getTerrainHeight(x + 16, z));

    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.name = 'LoveLockAndCarp';

    const woodMat = new THREE.MeshStandardMaterial({ color: 0x8b5a36, roughness: 0.78 });
    const whiteMarble = new THREE.MeshStandardMaterial({ color: 0xf4f2ee, roughness: 0.34, metalness: 0.06 });
    const redPostMat = new THREE.MeshStandardMaterial({ color: 0xb91c2c, roughness: 0.4, metalness: 0.25 });
    this.loveHeartMat = new THREE.MeshStandardMaterial({
      color: 0xff2950,
      emissive: 0xff1e45,
      emissiveIntensity: 0.85,
      roughness: 0.2,
    });

    // Curved bow-shaped pier extending gracefully west over the Han River
    const pierPts: THREE.Vector3[] = [];
    const pierSegs = 20;
    for (let i = 0; i <= pierSegs; i++) {
      const t = i / pierSegs;
      const pz = -36 + t * 72;
      const px = 4 - Math.sin(t * Math.PI) * 26; // bows outward into Han River (-X)
      pierPts.push(new THREE.Vector3(px, 2.4, pz));
    }
    const pierCurve = new THREE.CatmullRomCurve3(pierPts);

    // Timber walkway deck + white stone support piers
    for (let i = 0; i < pierSegs; i++) {
      const t0 = i / pierSegs;
      const t1 = (i + 1) / pierSegs;
      const p0 = pierCurve.getPointAt(t0);
      const p1 = pierCurve.getPointAt(t1);
      const mid = p0.clone().add(p1).multiplyScalar(0.5);
      const segLen = p0.distanceTo(p1) + 0.6;
      const ang = Math.atan2(p1.x - p0.x, p1.z - p0.z);

      const plank = new THREE.Mesh(new THREE.BoxGeometry(6.8, 0.55, segLen), woodMat);
      plank.position.copy(mid);
      plank.rotation.y = ang;
      plank.receiveShadow = true;
      g.add(plank);

      if (i % 3 === 0) {
        const pile = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.72, 9.5, 8), whiteMarble);
        pile.position.set(mid.x, -2.5, mid.z);
        g.add(pile);
      }
    }

    // Extruded heart geometry for glowing red heart-shaped lantern posts!
    const hShape = new THREE.Shape();
    hShape.moveTo(0, -0.7);
    hShape.bezierCurveTo(0.85, -0.1, 1.05, 0.85, 0.45, 1.15);
    hShape.bezierCurveTo(0.1, 1.3, 0, 0.85, 0, 0.85);
    hShape.bezierCurveTo(0, 0.85, -0.1, 1.3, -0.45, 1.15);
    hShape.bezierCurveTo(-1.05, 0.85, -0.85, -0.1, 0, -0.7);
    const heartGeo = new THREE.ExtrudeGeometry(hShape, { depth: 0.25, bevelEnabled: true, bevelSize: 0.08, bevelThickness: 0.08 });
    heartGeo.center();

    // 7 tall red lantern posts along the outer arc of the pier
    for (let i = 0; i < 7; i++) {
      const t = 0.12 + (i / 6) * 0.76;
      const p = pierCurve.getPointAt(t);
      const tan = pierCurve.getTangentAt(t);
      const normal = new THREE.Vector3(-tan.z, 0, tan.x).normalize();

      const poleBase = p.clone().addScaledVector(normal, -2.6);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.22, 6.2, 8), redPostMat);
      pole.position.set(poleBase.x, 2.4 + 3.1, poleBase.z);
      g.add(pole);

      // Cluster of 5 glowing red heart lanterns branching from each post
      const lampMat = this.loveHeartMat.clone();
      this.loveLampMats.push(lampMat);
      for (let h = 0; h < 5; h++) {
        const ang = (h / 5) * Math.PI * 2;
        const hx = poleBase.x + Math.cos(ang) * 0.85;
        const hz = poleBase.z + Math.sin(ang) * 0.85;
        const hy = 2.4 + 5.2 + (h % 2) * 0.9;
        const heart = new THREE.Mesh(heartGeo, lampMat);
        heart.position.set(hx, hy, hz);
        heart.scale.setScalar(0.55);
        heart.rotation.y = ang + Math.PI / 2;
        g.add(heart);
      }
    }

    // --- Cá Chép Hóa Rồng (White Marble Carp Turning into Dragon Statue) ---
    const statueBase = new THREE.Group();
    statueBase.position.set(-10, 0, -48); // right north of the pier overlooking the river
    const pedestal = new THREE.Mesh(new THREE.CylinderGeometry(5.6, 6.8, 10.5, 8), whiteMarble);
    pedestal.position.y = Math.max(0.2, bankY * 0.2 - 1.5);
    pedestal.castShadow = true;
    pedestal.receiveShadow = true;
    statueBase.add(pedestal);

    // Sculpted curving marble carp-dragon body rising ~8m above pedestal
    const bodyCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.8, 4.0, 0),
      new THREE.Vector3(2.2, 6.5, 0.3),
      new THREE.Vector3(0.2, 9.6, 0),
      new THREE.Vector3(-2.4, 11.4, 0),
    ]);
    const bodyMesh = new THREE.Mesh(new THREE.TubeGeometry(bodyCurve, 22, 1.55, 10, false), whiteMarble);
    bodyMesh.castShadow = true;
    statueBase.add(bodyMesh);

    // Dramatic upturned fanned carp tail
    const tail = new THREE.Mesh(new THREE.ConeGeometry(2.6, 4.2, 5), whiteMarble);
    tail.position.set(1.6, 5.4, 0.2);
    tail.rotation.z = -0.7;
    tail.scale.set(1, 1, 0.35);
    statueBase.add(tail);

    // Sculpted roaring dragon-carp head facing West over the Han River
    const head = new THREE.Mesh(new THREE.BoxGeometry(3.4, 2.2, 2.3), whiteMarble);
    head.position.set(-3.2, 11.8, 0);
    head.rotation.z = -0.35;
    statueBase.add(head);
    for (const s of [-1, 1]) {
      const horn = new THREE.Mesh(new THREE.ConeGeometry(0.26, 2.0, 5), whiteMarble);
      horn.position.set(-1.9, 13.0, s * 0.85);
      horn.rotation.z = -0.7;
      statueBase.add(horn);
    }

    // Store mouth world position for animated shimmering water arc!
    this.carpMouthWorld.set(x - 10 - 4.7, 11.5, z - 48);
    g.add(statueBase);
    solidRound(world, statueBase, 0, 0, 6.2, -6, 13);

    // Animated water arc particles spraying west from Carp-Dragon mouth into Han River
    const count = 80;
    this.carpSprayArr = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      this.carpSprayParticles.push({
        t: i / count,
        speed: 0.48 + Math.random() * 0.2,
        jitterX: (Math.random() - 0.5) * 0.5,
        jitterZ: (Math.random() - 0.5) * 0.5,
      });
    }
    this.carpSprayGeo = new THREE.BufferGeometry();
    this.carpSprayGeo.setAttribute('position', new THREE.BufferAttribute(this.carpSprayArr, 3));
    const sprayPoints = new THREE.Points(
      this.carpSprayGeo,
      new THREE.PointsMaterial({
        size: 1.6,
        map: getGlowSpriteTexture(),
        color: 0xb8f0ff,
        transparent: true,
        opacity: 0.82,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    sprayPoints.frustumCulled = false;
    this.group.add(sprayPoints);

    this.group.add(g);
  }

  /** 4. Sun Wheel (Vòng Quay Mặt Trời) at 16.0405, 108.2268 — 115m rotating Ferris Wheel! */
  private buildSunWheel(world: WorldQuery): void {
    const [x, z] = latLonToWorld(16.0405, 108.2268);
    const baseY = this.getGroundY(world, x, z);

    const g = new THREE.Group();
    g.position.set(x, baseY, z);
    g.rotation.y = 0.28; // framed facing Han River & Dragon Bridge
    g.name = 'SunWheel';
    for (const sx of [-28, 28]) for (const sz of [-19, 19]) solidRound(world, g, sx, sz, 2.2, -4, 9, true);
    solidBox(world, g, 0, 0, 98, 5, 14, 112, true); // the wheel itself, clear overhead for people on the plaza

    // Illuminated concrete circular plaza pedestal (with skirt going below slope)
    const plazaMat = new THREE.MeshStandardMaterial({ color: 0xd0d6de, roughness: 0.78 });
    const plaza = new THREE.Mesh(new THREE.CylinderGeometry(42, 46, 10, 28), plazaMat);
    plaza.position.y = -3.8;
    plaza.receiveShadow = true;
    g.add(plaza);

    const hubY = 65; // hub at 65m, wheel radius 50m -> soaring 115m peak!
    const radius = 50;
    const legMat = new THREE.MeshStandardMaterial({ color: 0xe8edf2, roughness: 0.38, metalness: 0.45 });
    const redAccentMat = new THREE.MeshStandardMaterial({ color: 0xd62839, roughness: 0.35, metalness: 0.3 });

    // Massive splayed A-frame steel support legs (4 legs straddling wheel thickness)
    const up = new THREE.Vector3(0, 1, 0);
    const addStrut = (p0: THREE.Vector3, p1: THREE.Vector3, r: number, mat: THREE.Material) => {
      const dir = new THREE.Vector3().subVectors(p1, p0);
      const len = dir.length();
      const cyl = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.85, r, len, 10), mat);
      cyl.position.copy(p0).add(p1).multiplyScalar(0.5);
      cyl.quaternion.setFromUnitVectors(up, dir.normalize());
      cyl.castShadow = true;
      g.add(cyl);
    };

    for (const side of [-1, 1]) {
      const hubPt = new THREE.Vector3(0, hubY, side * 5.8);
      const footL = new THREE.Vector3(-28, 0, side * 19);
      const footR = new THREE.Vector3(28, 0, side * 19);
      addStrut(footL, hubPt, 1.55, legMat);
      addStrut(footR, hubPt, 1.55, legMat);
      // Horizontal mid brace
      addStrut(new THREE.Vector3(-16, 29, side * 13.5), new THREE.Vector3(16, 29, side * 13.5), 0.72, redAccentMat);
    }

    // Rotating Wheel Rotor
    this.sunWheelRotor = new THREE.Group();
    this.sunWheelRotor.position.set(0, hubY, 0);

    // Double outer steel rim rings + inner accent ring with animated neon glow
    for (const rz of [-3.4, 3.4]) {
      const rimMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        emissive: 0xff3864,
        emissiveIntensity: 0.4,
        roughness: 0.25,
        metalness: 0.4,
      });
      this.sunWheelRimMats.push(rimMat);
      const outerRim = new THREE.Mesh(new THREE.TorusGeometry(radius, 0.85, 8, 56), rimMat);
      outerRim.position.z = rz;
      this.sunWheelRotor.add(outerRim);

      const innerRim = new THREE.Mesh(new THREE.TorusGeometry(radius * 0.62, 0.55, 6, 48), rimMat);
      innerRim.position.z = rz;
      this.sunWheelRotor.add(innerRim);
    }

    // Glowing central hub disc
    const hub = new THREE.Mesh(
      new THREE.CylinderGeometry(5.6, 5.6, 12.6, 20),
      new THREE.MeshStandardMaterial({ color: 0xffe49e, emissive: 0xff8c1a, emissiveIntensity: 0.65, roughness: 0.25 }),
    );
    hub.rotation.x = Math.PI / 2;
    this.sunWheelRotor.add(hub);

    // 32 neon spokes (8 color groups for vibrant rotating rainbow wheel wave!)
    const spokeCount = 32;
    const spokeGeo = new THREE.CylinderGeometry(0.24, 0.24, radius * 2, 5);
    for (let i = 0; i < 8; i++) {
      this.sunWheelSpokeMats.push(
        new THREE.MeshStandardMaterial({
          color: 0xffffff,
          emissive: SUNWHEEL_PALETTE[i % SUNWHEEL_PALETTE.length].clone(),
          emissiveIntensity: 0.45,
          roughness: 0.2,
        }),
      );
    }
    for (let i = 0; i < spokeCount / 2; i++) {
      const ang = (i / (spokeCount / 2)) * Math.PI;
      const spokeMat = this.sunWheelSpokeMats[i % this.sunWheelSpokeMats.length];
      for (const rz of [-2.4, 2.4]) {
        const spoke = new THREE.Mesh(spokeGeo, spokeMat);
        spoke.rotation.z = ang;
        spoke.position.z = rz;
        this.sunWheelRotor.add(spoke);
      }
    }

    // 32 colorful upright passenger gondolas (counter-rotated each frame!)
    const cabinGeo = new THREE.BoxGeometry(2.8, 3.0, 2.8);
    const cabinColors = [0xff476f, 0xffd166, 0x06d6a0, 0x3b82f6];
    const cabinMats = cabinColors.map(
      (c) => new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 0.16, roughness: 0.3 }),
    );
    const gondolaCount = 32;
    for (let i = 0; i < gondolaCount; i++) {
      const ang = (i / gondolaCount) * Math.PI * 2;
      const pivot = new THREE.Group();
      pivot.position.set(Math.cos(ang) * radius, Math.sin(ang) * radius, 0);
      const cabin = new THREE.Mesh(cabinGeo, cabinMats[i % cabinMats.length]);
      cabin.position.y = -2.1;
      pivot.add(cabin);
      this.sunWheelRotor.add(pivot);
      this.sunWheelGondolas.push(pivot);
    }

    g.add(this.sunWheelRotor);
    this.group.add(g);
  }

  /** 5. Lady Buddha (Tượng Phật Bà Quan Âm — Linh Ứng Pagoda) at 16.1003, 108.2778 */
  private buildLadyBuddha(world: WorldQuery): void {
    const [x, z] = latLonToWorld(16.1003, 108.2778);
    const baseY = this.getGroundY(world, x, z);

    const g = new THREE.Group();
    g.position.set(x, baseY, z);
    // Orient Lady Buddha facing Southwest toward My Khe Beach & Dragon Bridge across Da Nang Bay
    g.rotation.y = -Math.PI * 0.36;
    g.name = 'LadyBuddha';
    solidRound(world, g, 0, 0, 18.5, -20, 10.5);
    solidRound(world, g, 0, 0, 11, 0, 78);
    solidBox(world, g, 28, -10, 30, 20, -20, 20);

    const stoneMat = new THREE.MeshStandardMaterial({ color: 0xd9d2c5, roughness: 0.82 });
    const petalPinkMat = new THREE.MeshStandardMaterial({ color: 0xf6ecee, roughness: 0.42, metalness: 0.04 });
    const goldMat = new THREE.MeshStandardMaterial({ color: 0xeeb82d, metalness: 0.82, roughness: 0.25 });
    this.buddhaMarbleMat = new THREE.MeshStandardMaterial({
      color: 0xfafbf8,
      emissive: 0xfff0d4,
      emissiveIntensity: 0.04,
      roughness: 0.34,
      metalness: 0.05,
    });
    this.pagodaLanternMat = new THREE.MeshStandardMaterial({
      color: 0xffd28a,
      emissive: 0xff8b24,
      emissiveIntensity: 0.35,
      roughness: 0.25,
    });

    // Broad octagonal stone temple courtyard terrace with low carved balustrade & retaining skirt (-32m)
    const terrace = new THREE.Mesh(new THREE.CylinderGeometry(48, 54, 34, 16), stoneMat);
    terrace.position.y = -16.0;
    terrace.receiveShadow = true;
    g.add(terrace);

    const railRing = new THREE.Mesh(new THREE.TorusGeometry(46, 0.9, 6, 24), stoneMat);
    railRing.rotation.x = Math.PI / 2;
    railRing.position.y = 2.0;
    g.add(railRing);

    // Tiered octagonal carved plinth + flared double-ring pink-tipped lotus pedestal (~16m tall)
    const plinth = new THREE.Mesh(new THREE.CylinderGeometry(16.0, 19.5, 9.5, 12), stoneMat);
    plinth.position.y = 4.75;
    plinth.castShadow = true;
    g.add(plinth);
    const upperPlinth = new THREE.Mesh(new THREE.CylinderGeometry(13.8, 15.6, 3.2, 12), petalPinkMat);
    upperPlinth.position.y = 10.6;
    g.add(upperPlinth);

    const petalGeo = new THREE.SphereGeometry(3.4, 8, 6);
    petalGeo.scale(0.95, 1.45, 0.45);
    for (let ring = 0; ring < 2; ring++) {
      const pCount = ring === 0 ? 20 : 16;
      const pRad = ring === 0 ? 12.6 : 10.8;
      const pY = ring === 0 ? 13.0 : 15.5;
      for (let i = 0; i < pCount; i++) {
        const ang = (i / pCount) * Math.PI * 2 + ring * 0.2;
        const petal = new THREE.Mesh(petalGeo, petalPinkMat);
        petal.position.set(Math.cos(ang) * pRad, pY, Math.sin(ang) * pRad);
        petal.rotation.y = -ang + Math.PI / 2;
        petal.rotation.x = ring === 0 ? -0.62 : -0.36;
        g.add(petal);
      }
    }

    // --- Gleaming White 67m Serene Guan Yin Statue (wide flowing layered robe, distinct shoulders, veil & nectar vase) ---
    const robeProfile: THREE.Vector2[] = [
      new THREE.Vector2(13.4, 0),    // wide graceful flaring skirt hem over lotus
      new THREE.Vector2(11.8, 6),
      new THREE.Vector2(9.2, 18),
      new THREE.Vector2(7.6, 29),    // waist taper
      new THREE.Vector2(8.6, 37),    // draped torso / folded mantle
      new THREE.Vector2(10.2, 43.5), // sculpted serene shoulders
      new THREE.Vector2(7.8, 46.8),  // collar slope
      new THREE.Vector2(3.2, 49.0),  // graceful neck base
      new THREE.Vector2(0.01, 49.5),
    ];
    const robe = new THREE.Mesh(new THREE.LatheGeometry(robeProfile, 30), this.buddhaMarbleMat);
    robe.scale.set(1.06, 1, 0.82); // realistic human front-to-side proportion (not a round candle!)
    robe.position.y = 16.5;
    robe.castShadow = true;
    robe.receiveShadow = true;
    g.add(robe);

    // Sweeping outer cloak folds cascading down the flanks from shoulders to hem
    for (const s of [-1, 1]) {
      const drapePts = [
        new THREE.Vector3(s * 9.5, 59, 0.8),
        new THREE.Vector3(s * 10.6, 48, 2.2),
        new THREE.Vector3(s * 9.8, 34, 1.8),
        new THREE.Vector3(s * 11.8, 19, 0.4),
      ];
      const drape = new THREE.Mesh(
        new THREE.TubeGeometry(new THREE.CatmullRomCurve3(drapePts), 16, 2.5, 8, false),
        this.buddhaMarbleMat,
      );
      drape.castShadow = true;
      g.add(drape);
    }

    // Flowing waist sash crossing gently across the lower robe
    const sash = new THREE.Mesh(new THREE.TorusGeometry(7.9, 1.0, 7, 20), this.buddhaMarbleMat);
    sash.rotation.x = Math.PI / 2 + 0.14;
    sash.scale.set(1.08, 0.85, 1);
    sash.position.set(0, 45.5, 0.4);
    g.add(sash);

    // Left arm & billowing sleeve holding the sacred white elixir vase (bình cam lồ) in front!
    const leftArm = new THREE.Mesh(
      new THREE.TubeGeometry(
        new THREE.CatmullRomCurve3([
          new THREE.Vector3(-9.2, 58, 0.6),
          new THREE.Vector3(-8.4, 49, 4.4),
          new THREE.Vector3(-3.6, 49.5, 7.6),
        ]),
        12,
        2.3,
        8,
        false,
      ),
      this.buddhaMarbleMat,
    );
    g.add(leftArm);

    const vase = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 1.55, 4.4, 10), this.buddhaMarbleMat);
    vase.position.set(-2.4, 51.6, 8.2);
    vase.rotation.z = -0.18;
    vase.rotation.x = 0.2;
    g.add(vase);

    // Right arm bent gracefully across chest in blessing mudra
    const rightArm = new THREE.Mesh(
      new THREE.TubeGeometry(
        new THREE.CatmullRomCurve3([
          new THREE.Vector3(9.2, 58, 0.6),
          new THREE.Vector3(9.0, 50, 4.2),
          new THREE.Vector3(3.2, 54.5, 6.2),
        ]),
        12,
        2.2,
        8,
        false,
      ),
      this.buddhaMarbleMat,
    );
    g.add(rightArm);

    // Graceful neck + serene oval head tilted slightly down toward Da Nang Bay
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(2.3, 2.8, 5.2, 12), this.buddhaMarbleMat);
    neck.position.set(0, 66.8, 0.3);
    g.add(neck);

    const head = new THREE.Mesh(new THREE.SphereGeometry(4.0, 18, 14), this.buddhaMarbleMat);
    head.scale.set(0.88, 1.12, 0.96);
    head.position.set(0, 71.8, 0.9);
    head.rotation.x = 0.14;
    head.castShadow = true;
    g.add(head);

    // Draped white hood veil cascading behind head onto both shoulders (classic Quan Âm silhouette!)
    const hood = new THREE.Mesh(new THREE.SphereGeometry(4.6, 14, 12, 0, Math.PI * 2, 0, Math.PI * 0.62), this.buddhaMarbleMat);
    hood.position.set(0, 72.2, -0.4);
    hood.rotation.x = -0.42;
    hood.scale.set(1.12, 1.2, 1.05);
    g.add(hood);

    const veilBack = new THREE.Mesh(new THREE.BoxGeometry(10.8, 11.5, 2.8), this.buddhaMarbleMat);
    veilBack.position.set(0, 66.2, -2.5);
    veilBack.rotation.x = 0.12;
    g.add(veilBack);

    // Compact rounded traditional topknot bun + small ornate golden lotus tiara (NOT a giant flame!)
    const hairBun = new THREE.Mesh(new THREE.SphereGeometry(2.35, 12, 10), this.buddhaMarbleMat);
    hairBun.position.set(0, 76.8, 0.2);
    g.add(hairBun);
    const tiara = new THREE.Mesh(new THREE.TorusGeometry(3.2, 0.42, 6, 18, Math.PI * 1.15), goldMat);
    tiara.position.set(0, 75.0, 1.2);
    tiara.rotation.x = Math.PI * 0.36;
    tiara.rotation.z = -0.25;
    g.add(tiara);

    const halo = new THREE.Mesh(new THREE.TorusGeometry(7.8, 0.38, 8, 30), goldMat);
    halo.position.set(0, 72.8, -3.6);
    g.add(halo);

    // --- Prominent Ornate Red-and-Gold Linh Ứng Pagoda Pavilion flanking the terrace (clearly visible from bay!) ---
    const pagoda = new THREE.Group();
    pagoda.position.set(28, 0, -10);
    pagoda.rotation.y = 0.22;
    const hallRed = new THREE.MeshStandardMaterial({ color: 0x9e1f26, roughness: 0.52 });
    const tileGreen = new THREE.MeshStandardMaterial({ color: 0x1d6c5d, roughness: 0.44, metalness: 0.16 });

    const hallBase = new THREE.Mesh(new THREE.BoxGeometry(30, 3.6, 20), stoneMat);
    hallBase.position.y = 1.8;
    pagoda.add(hallBase);
    const hallBody = new THREE.Mesh(new THREE.BoxGeometry(25, 10.5, 15), hallRed);
    hallBody.position.y = 8.8;
    hallBody.castShadow = true;
    pagoda.add(hallBody);

    // Golden entrance pillars across pagoda porch
    for (const px of [-9.5, -3.2, 3.2, 9.5]) {
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.62, 10.2, 8), goldMat);
      col.position.set(px, 8.6, 8.2);
      pagoda.add(col);
    }

    // Grand double-tier sweeping Vietnamese jade-green roofs with golden ridge crest
    const roof1 = new THREE.Mesh(new THREE.ConeGeometry(23.5, 6.2, 4), tileGreen);
    roof1.scale.set(1.14, 1, 0.82);
    roof1.rotation.y = Math.PI / 4;
    roof1.position.y = 16.5;
    roof1.castShadow = true;
    pagoda.add(roof1);

    const roof2 = new THREE.Mesh(new THREE.ConeGeometry(15.2, 5.2, 4), tileGreen);
    roof2.scale.set(1.18, 1, 0.82);
    roof2.rotation.y = Math.PI / 4;
    roof2.position.y = 22.0;
    pagoda.add(roof2);

    const ridgeGold = new THREE.Mesh(new THREE.BoxGeometry(11.5, 0.9, 0.9), goldMat);
    ridgeGold.position.y = 24.6;
    pagoda.add(ridgeGold);

    // Glowing hanging lanterns under pagoda eaves
    for (const lx of [-10.5, -5.0, 0, 5.0, 10.5]) {
      const lant = new THREE.Mesh(new THREE.SphereGeometry(0.82, 8, 6), this.pagodaLanternMat);
      lant.position.set(lx, 12.8, 8.8);
      pagoda.add(lant);
    }
    g.add(pagoda);

    // Soft warm uplighting point light bathing Lady Buddha at night over the East Sea
    this.buddhaLight = new THREE.PointLight(0xffe7b8, 0, 140, 1.3);
    this.buddhaLight.position.set(0, 26, 18);
    g.add(this.buddhaLight);

    this.group.add(g);
  }

  update(dt: number, elapsed: number, nightFactor: number): void {
    // 1) Admin Center night windows, crown glow & pulsing aviation beacon
    this.adminGlassMat.emissiveIntensity = 0.05 + nightFactor * 1.15;
    sampleColorPalette(SUNWHEEL_PALETTE, elapsed * 0.05, this.tmpColor);
    this.adminCrownMat.emissive.copy(this.tmpColor);
    this.adminCrownMat.emissiveIntensity = 0.2 + nightFactor * 2.2;
    this.adminBeaconMat.emissiveIntensity = Math.sin(elapsed * 3.8) > 0.25 ? 2.6 : 0.2;

    // 2) Pink Cathedral warm stained-glass glow at dusk/night
    this.cathedralWindowMat.emissiveIntensity = 0.06 + nightFactor * 1.45;

    // 3) Love Lock Bridge pulsing red hearts
    for (let i = 0; i < this.loveLampMats.length; i++) {
      const pulse = 0.8 + 0.25 * Math.sin(elapsed * 2.2 + i * 0.9);
      this.loveLampMats[i].emissiveIntensity = (0.35 + nightFactor * 2.1) * pulse;
    }

    // 4) Carp-Dragon animated parabolic water jet into the Han River
    for (let i = 0; i < this.carpSprayParticles.length; i++) {
      const p = this.carpSprayParticles[i];
      p.t = (p.t + dt * p.speed) % 1.0;
      const arcDist = p.t * 28;
      const arcY = this.carpMouthWorld.y + p.t * 9.5 - p.t * p.t * 22.0;
      this.carpSprayArr[i * 3] = this.carpMouthWorld.x - arcDist + p.jitterX * p.t;
      this.carpSprayArr[i * 3 + 1] = Math.max(0.1, arcY);
      this.carpSprayArr[i * 3 + 2] = this.carpMouthWorld.z + p.jitterZ * p.t;
    }
    this.carpSprayGeo.attributes.position.needsUpdate = true;

    // 5) Sun Wheel smooth rotation + upright gondolas + neon rainbow wave!
    const spinSpeed = 0.095;
    this.sunWheelRotor.rotation.z += dt * spinSpeed;
    for (const pivot of this.sunWheelGondolas) {
      pivot.rotation.z = -this.sunWheelRotor.rotation.z;
    }
    for (let i = 0; i < this.sunWheelRimMats.length; i++) {
      sampleColorPalette(SUNWHEEL_PALETTE, elapsed * 0.14 + i * 0.35, this.tmpColor);
      this.sunWheelRimMats[i].emissive.copy(this.tmpColor);
      this.sunWheelRimMats[i].emissiveIntensity = 0.25 + nightFactor * 2.3;
    }
    for (let i = 0; i < this.sunWheelSpokeMats.length; i++) {
      sampleColorPalette(SUNWHEEL_PALETTE, elapsed * 0.22 + i / this.sunWheelSpokeMats.length, this.tmpColor);
      this.sunWheelSpokeMats[i].emissive.copy(this.tmpColor);
      this.sunWheelSpokeMats[i].emissiveIntensity = 0.15 + nightFactor * 2.1;
    }

    // 6) Lady Buddha serene warm night uplight
    this.buddhaMarbleMat.emissiveIntensity = 0.02 + nightFactor * 0.28;
    this.buddhaLight.intensity = nightFactor * 145;
    this.pagodaLanternMat.emissiveIntensity = 0.15 + nightFactor * 2.2;
  }

  dispose(): void {
    this.group.traverse((obj) => {
      if ((obj as THREE.Mesh).geometry) (obj as THREE.Mesh).geometry.dispose();
    });
  }
}

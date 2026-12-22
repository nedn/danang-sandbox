import * as THREE from 'three';
import { Assets } from '../render/Assets';
import type { WorldQuery } from '../core/types';
import { solidBox, solidRound } from './solids';
import { buildBridgeDeck, sampleColorPalette } from './landmarkUtils';

const TRAN_THI_LY_PALETTE = [
  new THREE.Color(0xffca48),
  new THREE.Color(0x28e6b8),
  new THREE.Color(0x4b8bff),
  new THREE.Color(0xff4da6),
];

const THUAN_PHUOC_PALETTE = [
  new THREE.Color(0x38d2ff),
  new THREE.Color(0xffe066),
  new THREE.Color(0xff5e7e),
  new THREE.Color(0x70ffbf),
];

/**
 * Generates a smooth lofted tapered architectural blade/airfoil concrete cross-section
 * along a 3D spine curve — replaces stepped cylinders on leaning bridge pylons.
 */
function buildTaperedBladeLoft(
  stations: Array<{ pos: THREE.Vector3; rx: number; rz: number; bevel?: number }>,
  radialSegs = 16,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const curve = new THREE.CatmullRomCurve3(stations.map((s) => s.pos));
  const upRef = new THREE.Vector3(0, 0, 1);

  for (let i = 0; i < stations.length; i++) {
    const st = stations[i];
    const t = i / Math.max(1, stations.length - 1);
    const tangent = curve.getTangent(t).normalize();
    const sideZ = upRef.clone().sub(tangent.clone().multiplyScalar(upRef.dot(tangent)));
    if (sideZ.lengthSq() < 1e-4) sideZ.set(0, 0, 1);
    sideZ.normalize();
    const sideX = new THREE.Vector3().crossVectors(tangent, sideZ).normalize();
    const bev = st.bevel ?? 0.35; // 0 = diamond airfoil, 0.5 = superellipse, 1 = ellipse

    for (let j = 0; j <= radialSegs; j++) {
      const a = (j / radialSegs) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      // Smooth superellipse blade profile: sharp-ish leading/trailing edges along X
      const pwr = 0.65 + bev * 0.55;
      const px = Math.sign(ca) * Math.pow(Math.abs(ca), pwr) * st.rx;
      const pz = Math.sign(sa) * Math.pow(Math.abs(sa), 0.92) * st.rz;
      const v = st.pos.clone().addScaledVector(sideX, px).addScaledVector(sideZ, pz);
      positions.push(v.x, v.y, v.z);
      uvs.push(j / radialSegs, t * 6);
    }
  }

  const stride = radialSegs + 1;
  for (let i = 0; i < stations.length - 1; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = i * stride + j;
      const b = a + 1;
      const c = (i + 1) * stride + j;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Pointed diamond-prow river pier cutwater fender geometry slicing river currents */
function makeCutwaterGeometry(lenX: number, widthZ: number, height: number): THREE.BufferGeometry {
  const s = new THREE.Shape();
  const hx = lenX * 0.5;
  const hz = widthZ * 0.5;
  s.moveTo(-hx, 0);
  s.quadraticCurveTo(-hx * 0.55, hz, -hx * 0.2, hz);
  s.lineTo(hx * 0.2, hz);
  s.quadraticCurveTo(hx * 0.55, hz, hx, 0);
  s.quadraticCurveTo(hx * 0.55, -hz, hx * 0.2, -hz);
  s.lineTo(-hx * 0.2, -hz);
  s.quadraticCurveTo(-hx * 0.55, -hz, -hx, 0);
  s.closePath();

  const geo = new THREE.ExtrudeGeometry(s, {
    depth: height,
    bevelEnabled: true,
    bevelSize: 0.35,
    bevelThickness: 0.35,
    bevelSegments: 2,
  });
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, -height * 0.5, 0);
  return geo;
}

/**
 * The other 3 iconic Han River bridges in Da Nang, all registered as drivable decks:
 *  1. Han River Swing Bridge (Cầu Sông Hàn) — detailed rotary turntable & cutwaters
 *  2. Tran Thi Ly Bridge (Cầu Trần Thị Lý) — smooth lofted 145m leaning inverted-Y blade pylon
 *  3. Thuan Phuoc Bridge (Cầu Thuận Phước) — sculpted suspension towers, saddles & anchor blocks
 */
export class HanRiverBridges {
  readonly group = new THREE.Group();

  private readonly hanCableMat: THREE.MeshStandardMaterial;
  private readonly hanAccentMat: THREE.MeshStandardMaterial;
  private readonly hanRailGlow: THREE.Mesh[] = [];

  private readonly ttlCableMat: THREE.MeshStandardMaterial;
  private readonly ttlPylonAccentMat: THREE.MeshStandardMaterial;
  private readonly ttlRailGlow: THREE.Mesh[] = [];

  private readonly tpCableMat: THREE.MeshStandardMaterial;
  private readonly tpTowerAccentMat: THREE.MeshStandardMaterial;
  private readonly tpRailGlow: THREE.Mesh[] = [];

  private readonly concreteMat: THREE.MeshStandardMaterial;
  private readonly steelCollarMat: THREE.MeshStandardMaterial;
  private readonly tmpColor = new THREE.Color();

  constructor(world: WorldQuery) {
    this.group.name = 'HanRiverBridges';

    const conc = Assets.surfaces.concrete;
    const cDiff = conc.diff.clone();
    cDiff.repeat.set(2, 4);
    cDiff.needsUpdate = true;
    const cNor = conc.nor.clone();
    cNor.repeat.set(2, 4);
    cNor.needsUpdate = true;

    this.concreteMat = new THREE.MeshStandardMaterial({
      color: 0xf2f5f8,
      normalMap: cNor,
      normalScale: new THREE.Vector2(0.35, 0.35),
      roughness: 0.58,
      metalness: 0.08,
    });
    this.steelCollarMat = new THREE.MeshStandardMaterial({
      color: 0xc8d2dc,
      roughness: 0.28,
      metalness: 0.78,
    });

    this.hanCableMat = new THREE.MeshStandardMaterial({
      color: 0xeaf4ff,
      emissive: 0x3ea6ff,
      emissiveIntensity: 0.15,
      roughness: 0.3,
      metalness: 0.65,
    });
    this.hanAccentMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0x55ccff,
      emissiveIntensity: 0.3,
      roughness: 0.25,
    });

    this.ttlCableMat = new THREE.MeshStandardMaterial({
      color: 0xfef4dc,
      emissive: 0xffd066,
      emissiveIntensity: 0.12,
      roughness: 0.35,
      metalness: 0.55,
    });
    this.ttlPylonAccentMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xffc144,
      emissiveIntensity: 0.18,
      roughness: 0.25,
    });

    this.tpCableMat = new THREE.MeshStandardMaterial({
      color: 0xf2f6fa,
      emissive: 0x48c6ff,
      emissiveIntensity: 0.12,
      roughness: 0.32,
      metalness: 0.65,
    });
    this.tpTowerAccentMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0x48c6ff,
      emissiveIntensity: 0.22,
      roughness: 0.25,
    });

    this.buildHanRiverSwingBridge(world);
    this.buildTranThiLyBridge(world);
    this.buildThuanPhuocBridge(world);
  }

  private makeCableBundle(
    pairs: Array<[THREE.Vector3, THREE.Vector3]>,
    radius: number,
    mat: THREE.Material,
  ): THREE.InstancedMesh {
    const geo = new THREE.CylinderGeometry(radius, radius, 1, 5);
    const mesh = new THREE.InstancedMesh(geo, mat, pairs.length);
    const dummy = new THREE.Object3D();
    const up = new THREE.Vector3(0, 1, 0);
    const dir = new THREE.Vector3();
    for (let i = 0; i < pairs.length; i++) {
      const [a, b] = pairs[i];
      dir.subVectors(b, a);
      const len = dir.length();
      dummy.position.copy(a).add(b).multiplyScalar(0.5);
      dummy.quaternion.setFromUnitVectors(up, dir.normalize());
      dummy.scale.set(1, len, 1);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
    return mesh;
  }

  /** 1. Cầu Sông Hàn (Han River Swing Bridge) — aligned to real OSM endpoints */
  private buildHanRiverSwingBridge(world: WorldQuery): void {
    const x1 = -284;
    const z1 = -1200;
    const x2 = 236;
    const z2 = -1270;
    const cx = (x1 + x2) * 0.5;
    const cz = (z1 + z2) * 0.5;
    const dx = x2 - x1;
    const dz = z2 - z1;
    const length = Math.hypot(dx, dz);
    const width = 19.5;

    const g = new THREE.Group();
    g.position.set(cx, 0, cz);
    g.rotation.y = Math.atan2(-dz, dx);
    g.name = 'HanRiverSwingBridge';

    const startY = Math.max(1.8, world.getTerrainHeight(x1, z1));
    const endY = Math.max(1.8, world.getTerrainHeight(x2, z2));
    const peakY = Math.max(15.5, Math.max(startY, endY) + 5.0);

    const rails = world.registerBridgeDeck({
      id: 'han-river-bridge',
      name: 'Cầu Sông Hàn (Han River Swing Bridge)',
      x1,
      z1,
      x2,
      z2,
      width,
      deckHeight: peakY,
    });

    const deck = buildBridgeDeck({
      rails,
      length,
      width,
      startY,
      endY,
      peakY,
      segments: 44,
      lanes: 4,
      girderDepth: 2.2,
      pierPositions: [0.16, 0.34, 0.5, 0.66, 0.84],
      pierWidthFactor: 0.9,
      concreteColor: 0xe3e7eb,
      railingColor: 0xd0d8e0,
    });
    g.add(deck.group);
    this.hanRailGlow.push(...deck.railingGlowMeshes);

    const whiteSteel = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.32, metalness: 0.42 });
    const navRed = new THREE.MeshStandardMaterial({ color: 0xff3b3b, emissive: 0xff2222, emissiveIntensity: 1.6 });

    // Sculpted central rotary swing pier: stepped drum + steel ring gear lip + diamond cutwater fenders
    const deckCenterY = deck.heightAt(0.5);
    const cutwater = new THREE.Mesh(makeCutwaterGeometry(18, 36, 4.2), this.concreteMat);
    cutwater.position.set(0, 0.6, 0);
    cutwater.castShadow = true;
    cutwater.receiveShadow = true;
    g.add(cutwater);

    const drumLower = new THREE.Mesh(new THREE.CylinderGeometry(8.8, 9.6, 7.2, 24), this.concreteMat);
    drumLower.position.set(0, 2.2, 0);
    drumLower.castShadow = true;
    drumLower.receiveShadow = true;
    g.add(drumLower);

    const ringGear = new THREE.Mesh(new THREE.TorusGeometry(9.0, 0.55, 10, 32), this.steelCollarMat);
    ringGear.rotation.x = Math.PI / 2;
    ringGear.position.set(0, deckCenterY - 2.35, 0);
    g.add(ringGear);

    const drumUpper = new THREE.Mesh(new THREE.CylinderGeometry(8.2, 8.6, 2.4, 24), whiteSteel);
    drumUpper.position.set(0, deckCenterY - 1.5, 0);
    g.add(drumUpper);

    // Marine navigation beacons flanking the swing turntable fenders
    for (const sz of [-16.8, 16.8]) {
      const bollard = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.55, 2.6, 8), this.steelCollarMat);
      bollard.position.set(0, 3.6, sz);
      g.add(bollard);
      const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.45, 8, 6), navRed);
      lamp.position.set(0, 5.1, sz);
      g.add(lamp);
    }

    // Central cable-stayed swing pylon (~38m tall above deck) with smooth tapered legs & cable anchor saddles
    const pylonH = 38;
    const towerGroup = new THREE.Group();
    towerGroup.position.set(0, deckCenterY, 0);

    for (const s of [-1, 1]) {
      const legGeo = buildTaperedBladeLoft([
        { pos: new THREE.Vector3(0, -1.5, s * 5.2), rx: 1.5, rz: 1.65, bevel: 0.4 },
        { pos: new THREE.Vector3(0, 14, s * 3.8), rx: 1.25, rz: 1.35, bevel: 0.4 },
        { pos: new THREE.Vector3(0, 28, s * 2.5), rx: 1.05, rz: 1.1, bevel: 0.4 },
        { pos: new THREE.Vector3(0, pylonH, s * 1.6), rx: 0.85, rz: 0.9, bevel: 0.45 },
      ], 14);
      const leg = new THREE.Mesh(legGeo, whiteSteel);
      leg.castShadow = true;
      towerGroup.add(leg);

      // Anchor plinth collar at deck
      const baseCollar = new THREE.Mesh(new THREE.BoxGeometry(3.8, 1.8, 3.8), this.steelCollarMat);
      baseCollar.position.set(0, 0.2, s * 5.2);
      towerGroup.add(baseCollar);
    }
    g.add(towerGroup);
    for (const s of [-1, 1]) solidRound(world, towerGroup, 0, s * 5.0, 1.6, -1, pylonH, true);

    // Cross-beams + steel anchor collars + glowing cyan LED bands
    for (const hy of [14, 26, 33.5]) {
      const wSpan = 8.4 - (hy / pylonH) * 4.4;
      const beam = new THREE.Mesh(new THREE.BoxGeometry(2.0, 1.45, wSpan + 1.2), whiteSteel);
      beam.position.set(0, hy, 0);
      towerGroup.add(beam);

      const ledBand = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.42, wSpan + 1.5), this.hanAccentMat);
      ledBand.position.set(0, hy + 0.85, 0);
      towerGroup.add(ledBand);
    }

    // Symmetrical white/blue stay cables + steel socket collars
    const pairs: Array<[THREE.Vector3, THREE.Vector3]> = [];
    const collarGeo = new THREE.CylinderGeometry(0.32, 0.32, 0.9, 8);
    const collars = new THREE.InstancedMesh(collarGeo, this.steelCollarMat, 9 * 4);
    const cd = new THREE.Object3D();
    let ci = 0;

    for (let i = 0; i < 9; i++) {
      const anchorY = 17 + i * 2.1;
      const anchorZ = 3.2 - i * 0.14;
      const spanX = 18 + i * 11.5;
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const deckAnchor = new THREE.Vector3(
            sx * spanX,
            deck.heightAt(0.5 + (sx * spanX) / length) - deckCenterY + 0.6,
            sz * (width / 2 - 0.9),
          );
          pairs.push([new THREE.Vector3(0, anchorY, sz * anchorZ), deckAnchor]);
          cd.position.copy(deckAnchor);
          cd.rotation.set(0, 0, sx * -0.45);
          cd.updateMatrix();
          collars.setMatrixAt(ci++, cd.matrix);
        }
      }
    }
    collars.instanceMatrix.needsUpdate = true;
    towerGroup.add(collars);
    towerGroup.add(this.makeCableBundle(pairs, 0.14, this.hanCableMat));
    this.group.add(g);
  }

  /** 2. Cầu Trần Thị Lý (Tran Thi Ly Bridge) — smooth lofted 145m leaning inverted-Y blade pylon! */
  private buildTranThiLyBridge(world: WorldQuery): void {
    const x1 = -108;
    const z1 = 1231;
    const x2 = 641;
    const z2 = 1126;
    const cx = (x1 + x2) * 0.5;
    const cz = (z1 + z2) * 0.5;
    const dx = x2 - x1;
    const dz = z2 - z1;
    const length = Math.hypot(dx, dz);
    const width = 34.5;

    const g = new THREE.Group();
    g.position.set(cx, 0, cz);
    g.rotation.y = Math.atan2(-dz, dx);
    g.name = 'TranThiLyBridge';

    const startY = Math.max(1.8, world.getTerrainHeight(x1, z1));
    const endY = Math.max(1.8, world.getTerrainHeight(x2, z2));
    const peakY = Math.max(16.5, Math.max(startY, endY) + 5.5);

    const rails = world.registerBridgeDeck({
      id: 'tran-thi-ly-bridge',
      name: 'Cầu Trần Thị Lý (Tran Thi Ly Bridge)',
      x1,
      z1,
      x2,
      z2,
      width,
      deckHeight: peakY,
    });

    const deck = buildBridgeDeck({
      rails,
      length,
      width,
      startY,
      endY,
      peakY,
      segments: 56,
      lanes: 6,
      girderDepth: 2.8,
      pierPositions: [0.16, 0.34, 0.56, 0.78],
      pierWidthFactor: 0.72,
      concreteColor: 0xecf0f4,
      railingColor: 0xe2e8f0,
    });
    g.add(deck.group);
    this.ttlRailGlow.push(...deck.railingGlowMeshes);

    const pylonMat = this.concreteMat.clone();
    pylonMat.color.setHex(0xf7f9fc);
    pylonMat.roughness = 0.38;

    const pylonBaseX = -105;
    const apexX = pylonBaseX - 31;
    const apexY = 145;
    const legSplitZ = 18.5;

    // Massive west concrete support abutment with pointed river cutwater prow fenders
    const abutment = new THREE.Mesh(makeCutwaterGeometry(30, legSplitZ * 2.75, 11.5), this.concreteMat);
    abutment.position.set(pylonBaseX + 2, 1.5, 0);
    abutment.castShadow = true;
    abutment.receiveShadow = true;
    g.add(abutment);
    solidBox(world, g, pylonBaseX + 2, 0, 22, legSplitZ * 2.4, -5, 8, true);

    const capPad = new THREE.Mesh(new THREE.BoxGeometry(21, 3.0, legSplitZ * 2.35), pylonMat);
    capPad.position.set(pylonBaseX + 1.5, 7.6, 0);
    capPad.castShadow = true;
    g.add(capPad);

    // Smoothly lofted inverted-Y concrete airfoil/blade pylon legs curving seamlessly into the apex spire
    const joinPoint = new THREE.Vector3(pylonBaseX - 18, 86, 0);
    const apexPoint = new THREE.Vector3(apexX, apexY, 0);

    for (const s of [-1, 1]) {
      const legGeo = buildTaperedBladeLoft([
        { pos: new THREE.Vector3(pylonBaseX + 1, 2, s * legSplitZ), rx: 6.4, rz: 4.1, bevel: 0.25 },
        { pos: new THREE.Vector3(pylonBaseX - 3.5, 22, s * 15.2), rx: 5.5, rz: 3.5, bevel: 0.25 },
        { pos: new THREE.Vector3(pylonBaseX - 9.0, 44, s * 10.6), rx: 4.7, rz: 3.0, bevel: 0.3 },
        { pos: new THREE.Vector3(pylonBaseX - 14.0, 66, s * 5.2), rx: 4.3, rz: 2.8, bevel: 0.32 },
        { pos: joinPoint.clone(), rx: 4.6, rz: 2.9, bevel: 0.35 },
      ], 20);
      const legMesh = new THREE.Mesh(legGeo, pylonMat);
      legMesh.castShadow = true;
      legMesh.receiveShadow = true;
      g.add(legMesh);

      // Steel collar boot seating each leg into the concrete abutment
      const boot = new THREE.Mesh(new THREE.CylinderGeometry(4.8, 5.4, 2.8, 12), this.steelCollarMat);
      boot.scale.set(1.25, 1, 0.85);
      boot.position.set(pylonBaseX + 0.5, 9.2, s * legSplitZ);
      g.add(boot);
    }

    // Unified soaring upper sail-blade mast rising from Y junction to 145m apex
    const mastGeo = buildTaperedBladeLoft([
      { pos: new THREE.Vector3(joinPoint.x + 1.4, joinPoint.y - 8, 0), rx: 5.7, rz: 3.4, bevel: 0.22 },
      { pos: new THREE.Vector3(joinPoint.x - 3.0, 102, 0), rx: 4.7, rz: 2.8, bevel: 0.2 },
      { pos: new THREE.Vector3(joinPoint.x - 7.5, 120, 0), rx: 3.9, rz: 2.3, bevel: 0.18 },
      { pos: new THREE.Vector3(joinPoint.x - 11.2, 136, 0), rx: 2.9, rz: 1.75, bevel: 0.18 },
      { pos: apexPoint.clone(), rx: 1.8, rz: 1.15, bevel: 0.25 },
    ], 20);
    const mastMesh = new THREE.Mesh(mastGeo, pylonMat);
    mastMesh.castShadow = true;
    g.add(mastMesh);

    // Finial steel cap / aviation beacon spire at 145m tip
    const apexCap = new THREE.Mesh(new THREE.ConeGeometry(1.4, 4.5, 8), this.steelCollarMat);
    apexCap.position.set(apexX - 0.5, apexY + 2.0, 0);
    apexCap.rotation.z = 0.21;
    g.add(apexCap);

    // Steel cable anchor collar bands wrapping the upper spine where harp stay cables terminate
    const collarSteps = 10;
    for (let i = 0; i < collarSteps; i++) {
      const f = i / (collarSteps - 1);
      const cy = THREE.MathUtils.lerp(joinPoint.y - 2, apexPoint.y - 4, f);
      const cxP = THREE.MathUtils.lerp(joinPoint.x, apexPoint.x, f);
      const rx = THREE.MathUtils.lerp(4.9, 2.3, f);
      const rz = THREE.MathUtils.lerp(3.1, 1.5, f);
      const band = new THREE.Mesh(new THREE.TorusGeometry(1, 0.12, 6, 16), this.steelCollarMat);
      band.position.set(cxP, cy, 0);
      band.rotation.x = Math.PI / 2;
      band.rotation.y = 0.21;
      band.scale.set(rx, rz, 1);
      g.add(band);
    }

    // Glowing vertical LED edge spines illuminating the tilted white sail pylon
    for (const s of [-1, 1]) {
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(pylonBaseX + 1, 9, s * legSplitZ),
        new THREE.Vector3(pylonBaseX - 9, 44, s * 10.6),
        joinPoint,
        apexPoint,
      ]);
      const strip = new THREE.Mesh(new THREE.TubeGeometry(curve, 28, 0.42, 6, false), this.ttlPylonAccentMat);
      g.add(strip);
    }

    // Harp stay cables (east center sail + west splayed double backstays) + deck anchor sockets
    const pairs: Array<[THREE.Vector3, THREE.Vector3]> = [];
    const anchorSockets: THREE.Vector3[] = [];
    const eastCount = 22;
    for (let i = 0; i < eastCount; i++) {
      const f = i / (eastCount - 1);
      const mastPt = new THREE.Vector3(
        THREE.MathUtils.lerp(joinPoint.x, apexPoint.x, f * 0.94 + 0.04),
        THREE.MathUtils.lerp(joinPoint.y - 8, apexPoint.y - 3, f * 0.94 + 0.04),
        0,
      );
      const deckX = pylonBaseX + 36 + f * 295;
      const deckY = deck.heightAt((deckX + length / 2) / length) + 0.8;
      const dPt = new THREE.Vector3(deckX, deckY, 0);
      pairs.push([mastPt, dPt]);
      anchorSockets.push(dPt);
    }

    const westCount = 12;
    for (let i = 0; i < westCount; i++) {
      const f = i / (westCount - 1);
      const mastPt = new THREE.Vector3(
        THREE.MathUtils.lerp(joinPoint.x, apexPoint.x, f * 0.92 + 0.05),
        THREE.MathUtils.lerp(joinPoint.y - 4, apexPoint.y - 3, f * 0.92 + 0.05),
        0,
      );
      const deckX = pylonBaseX - 48 - f * 185;
      const deckY = deck.heightAt((deckX + length / 2) / length) + 0.8;
      for (const s of [-1, 1]) {
        const dPt = new THREE.Vector3(deckX, deckY, s * (width * 0.44));
        pairs.push([mastPt, dPt]);
        anchorSockets.push(dPt);
      }
    }

    const sockMesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.45, 0.62, 1.8, 8), this.steelCollarMat, anchorSockets.length);
    const sd = new THREE.Object3D();
    anchorSockets.forEach((p, idx) => {
      sd.position.copy(p);
      sd.rotation.set(0, 0, p.x > pylonBaseX ? 0.4 : -0.4);
      sd.updateMatrix();
      sockMesh.setMatrixAt(idx, sd.matrix);
    });
    sockMesh.instanceMatrix.needsUpdate = true;
    g.add(sockMesh);

    g.add(this.makeCableBundle(pairs, 0.2, this.ttlCableMat));
    this.group.add(g);
  }

  /** 3. Cầu Thuận Phước (Thuan Phuoc Suspension Bridge) — sculpted towers, saddles & anchorages! */
  private buildThuanPhuocBridge(world: WorldQuery): void {
    const x1 = -1337;
    const z1 = -3170;
    const x2 = 83;
    const z2 = -4206;
    const cx = (x1 + x2) * 0.5;
    const cz = (z1 + z2) * 0.5;
    const dx = x2 - x1;
    const dz = z2 - z1;
    const length = Math.hypot(dx, dz);
    const width = 22;

    const g = new THREE.Group();
    g.position.set(cx, 0, cz);
    g.rotation.y = Math.atan2(-dz, dx);
    g.name = 'ThuanPhuocBridge';

    const startY = Math.max(1.8, world.getTerrainHeight(x1, z1));
    const endY = Math.max(1.8, world.getTerrainHeight(x2, z2));
    const peakY = Math.max(26.0, Math.max(startY, endY) + 12.0);

    const rails = world.registerBridgeDeck({
      id: 'thuan-phuoc-bridge',
      name: 'Cầu Thuận Phước (Thuan Phuoc Bridge)',
      x1,
      z1,
      x2,
      z2,
      width,
      deckHeight: peakY,
    });

    const deck = buildBridgeDeck({
      rails,
      length,
      width,
      startY,
      endY,
      peakY,
      segments: 76,
      lanes: 4,
      girderDepth: 3.0,
      pierPositions: [0.1, 0.2, 0.58, 0.72, 0.86],
      pierWidthFactor: 0.82,
      concreteColor: 0xe6eaf0,
      railingColor: 0xeff3f7,
    });
    g.add(deck.group);
    this.tpRailGlow.push(...deck.railingGlowMeshes);

    const towerMat = this.concreteMat.clone();
    towerMat.color.setHex(0xf3f6fa);
    towerMat.roughness = 0.42;

    const pylonWestX = -460;
    const pylonEastX = 115;
    const anchorWestX = -715;
    const anchorEastX = 370;
    const towerTopY = 98;
    const halfSpanZ = width * 0.56;

    // Twin towering H-frame suspension pylons with cutwaters, stepped legs, cast-steel saddles & anchorages
    for (const [tx, ax] of [[pylonWestX, anchorWestX], [pylonEastX, anchorEastX]] as const) {
      const cutBase = new THREE.Mesh(makeCutwaterGeometry(18, halfSpanZ * 2.8, 9.0), this.concreteMat);
      cutBase.position.set(tx, 1.0, 0);
      cutBase.castShadow = true;
      cutBase.receiveShadow = true;
      g.add(cutBase);

      for (const sz of [-1, 1]) {
        const legGeo = buildTaperedBladeLoft([
          { pos: new THREE.Vector3(tx, 0, sz * halfSpanZ), rx: 3.5, rz: 2.8, bevel: 0.15 },
          { pos: new THREE.Vector3(tx, 36, sz * halfSpanZ), rx: 3.0, rz: 2.4, bevel: 0.15 },
          { pos: new THREE.Vector3(tx, 68, sz * halfSpanZ), rx: 2.6, rz: 2.1, bevel: 0.18 },
          { pos: new THREE.Vector3(tx, towerTopY, sz * halfSpanZ), rx: 2.25, rz: 1.85, bevel: 0.2 },
        ], 12);
        const leg = new THREE.Mesh(legGeo, towerMat);
        leg.castShadow = true;
        g.add(leg);
        solidBox(world, g, tx, sz * halfSpanZ, 5.8, 4.6, 0, towerTopY, true);

        const strip = new THREE.Mesh(new THREE.BoxGeometry(5.2, towerTopY - 6, 0.7), this.tpTowerAccentMat);
        strip.position.set(tx, towerTopY / 2, sz * (halfSpanZ + 2.3));
        g.add(strip);

        // Cast-steel suspension cable saddle atop each tower leg
        const saddle = new THREE.Mesh(new THREE.BoxGeometry(6.8, 3.2, 3.4), this.steelCollarMat);
        saddle.position.set(tx, towerTopY + 1.0, sz * halfSpanZ);
        g.add(saddle);
        const saddleLip = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.4, 5.8, 12), this.steelCollarMat);
        saddleLip.rotation.z = Math.PI / 2;
        saddleLip.position.set(tx, towerTopY + 0.6, sz * halfSpanZ);
        g.add(saddleLip);
      }

      // Cross-beams forming classic portal arch silhouette
      for (const hy of [38, 66, 92]) {
        const beam = new THREE.Mesh(new THREE.BoxGeometry(4.6, hy === 92 ? 4.8 : 3.6, halfSpanZ * 2.12), towerMat);
        beam.position.set(tx, hy, 0);
        beam.castShadow = true;
        g.add(beam);

        // Decorative knee-haunch gussets beneath upper beams
        for (const sz of [-1, 1]) {
          const haunch = new THREE.Mesh(new THREE.BoxGeometry(3.8, 3.2, 3.4), towerMat);
          haunch.position.set(tx, hy - 2.6, sz * (halfSpanZ - 2.4));
          haunch.rotation.x = sz * 0.55;
          g.add(haunch);
        }

        const glow = new THREE.Mesh(new THREE.BoxGeometry(5.0, 0.65, halfSpanZ * 2.18), this.tpTowerAccentMat);
        glow.position.set(tx, hy + (hy === 92 ? 2.6 : 2.0), 0);
        g.add(glow);
      }

      // Sculpted stepped concrete cable anchorage block with chamfered top & splay chambers
      const anchorDir = ax < tx ? -1 : 1;
      const anchorGroup = new THREE.Group();
      anchorGroup.position.set(ax, 0, 0);
      const aBase = new THREE.Mesh(new THREE.BoxGeometry(30, 12, width * 1.42), this.concreteMat);
      aBase.position.y = 1.5;
      aBase.castShadow = true;
      aBase.receiveShadow = true;
      anchorGroup.add(aBase);

      const aUpper = new THREE.Mesh(new THREE.BoxGeometry(22, 10, width * 1.26), towerMat);
      aUpper.position.set(anchorDir * 2.5, 9.5, 0);
      aUpper.castShadow = true;
      anchorGroup.add(aUpper);

      for (const sz of [-1, 1]) {
        const splay = new THREE.Mesh(new THREE.CylinderGeometry(1.3, 1.8, 5.2, 10), this.steelCollarMat);
        splay.position.set(-anchorDir * 8.5, 11.5, sz * halfSpanZ);
        splay.rotation.z = anchorDir * 0.85;
        anchorGroup.add(splay);
      }
      g.add(anchorGroup);
    }

    // Sweeping parabolic main suspension cables + vertical suspender hangers
    const hangerPairs: Array<[THREE.Vector3, THREE.Vector3]> = [];
    for (const sz of [-1, 1]) {
      const z = sz * halfSpanZ;
      const westPts: THREE.Vector3[] = [];
      const mainPts: THREE.Vector3[] = [];
      const eastPts: THREE.Vector3[] = [];
      const deckAt = (lx: number) => deck.heightAt((lx + length / 2) / length);

      for (let i = 0; i <= 14; i++) {
        const f = i / 14;
        const x = THREE.MathUtils.lerp(anchorWestX, pylonWestX, f);
        const y = THREE.MathUtils.lerp(deckAt(anchorWestX) + 2, towerTopY - 0.5, f * f);
        westPts.push(new THREE.Vector3(x, y, z));
        if (i > 1 && i < 14 && i % 2 === 0) {
          hangerPairs.push([new THREE.Vector3(x, y, z), new THREE.Vector3(x, deckAt(x), z * 0.94)]);
        }
      }
      const midX = (pylonWestX + pylonEastX) * 0.5;
      const sagLow = deckAt(midX) + 5.5;
      for (let i = 0; i <= 28; i++) {
        const f = i / 28;
        const x = THREE.MathUtils.lerp(pylonWestX, pylonEastX, f);
        const d = (f - 0.5) * 2;
        const y = sagLow + (towerTopY - 0.5 - sagLow) * d * d;
        mainPts.push(new THREE.Vector3(x, y, z));
        if (i > 0 && i < 28 && i % 2 === 0) {
          hangerPairs.push([new THREE.Vector3(x, y, z), new THREE.Vector3(x, deckAt(x), z * 0.94)]);
        }
      }
      for (let i = 0; i <= 14; i++) {
        const f = i / 14;
        const x = THREE.MathUtils.lerp(pylonEastX, anchorEastX, f);
        const y = THREE.MathUtils.lerp(towerTopY - 0.5, deckAt(anchorEastX) + 2, 1 - (1 - f) * (1 - f));
        eastPts.push(new THREE.Vector3(x, y, z));
        if (i > 0 && i < 13 && i % 2 === 0) {
          hangerPairs.push([new THREE.Vector3(x, y, z), new THREE.Vector3(x, deckAt(x), z * 0.94)]);
        }
      }

      for (const pts of [westPts, mainPts, eastPts]) {
        const curve = new THREE.CatmullRomCurve3(pts);
        const cable = new THREE.Mesh(new THREE.TubeGeometry(curve, pts.length * 2, 0.58, 8, false), this.tpCableMat);
        g.add(cable);
      }
    }

    g.add(this.makeCableBundle(hangerPairs, 0.16, this.tpCableMat));
    this.group.add(g);
  }

  update(_dt: number, elapsed: number, nightFactor: number): void {
    const hanPulse = 0.85 + 0.15 * Math.sin(elapsed * 1.1);
    this.hanCableMat.emissiveIntensity = nightFactor * 1.45 * hanPulse;
    this.hanAccentMat.emissiveIntensity = 0.1 + nightFactor * 2.2 * hanPulse;
    for (const m of this.hanRailGlow) {
      const mat = m.material as THREE.MeshStandardMaterial;
      mat.emissive.setHex(0x45bcff);
      mat.emissiveIntensity = nightFactor * 1.65;
    }

    sampleColorPalette(TRAN_THI_LY_PALETTE, elapsed * 0.06, this.tmpColor);
    this.ttlCableMat.emissive.copy(this.tmpColor);
    this.ttlCableMat.emissiveIntensity = nightFactor * 1.5;
    this.ttlPylonAccentMat.emissive.copy(this.tmpColor);
    this.ttlPylonAccentMat.emissiveIntensity = 0.1 + nightFactor * 2.4;
    for (const m of this.ttlRailGlow) {
      const mat = m.material as THREE.MeshStandardMaterial;
      mat.emissive.copy(this.tmpColor);
      mat.emissiveIntensity = nightFactor * 1.5;
    }

    sampleColorPalette(THUAN_PHUOC_PALETTE, elapsed * 0.055 + 0.35, this.tmpColor);
    this.tpCableMat.emissive.copy(this.tmpColor);
    this.tpCableMat.emissiveIntensity = nightFactor * 1.85;
    this.tpTowerAccentMat.emissive.copy(this.tmpColor);
    this.tpTowerAccentMat.emissiveIntensity = 0.12 + nightFactor * 2.5;
    for (const m of this.tpRailGlow) {
      const mat = m.material as THREE.MeshStandardMaterial;
      mat.emissive.copy(this.tmpColor);
      mat.emissiveIntensity = nightFactor * 1.8;
    }
  }

  dispose(): void {
    this.group.traverse((obj) => {
      if ((obj as THREE.Mesh).geometry) (obj as THREE.Mesh).geometry.dispose();
    });
  }
}

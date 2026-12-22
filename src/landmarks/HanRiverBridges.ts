import * as THREE from 'three';
import { latLonToWorld } from '../core/geo';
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
 * The other 3 iconic Han River bridges in Da Nang, all registered as drivable decks:
 *  1. Han River Swing Bridge (Cầu Sông Hàn)
 *  2. Tran Thi Ly Bridge (Cầu Trần Thị Lý) — 145m inclined white inverted-Y pylon & harp cables
 *  3. Thuan Phuoc Bridge (Cầu Thuận Phước) — soaring suspension bridge across the river mouth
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

  private readonly tmpColor = new THREE.Color();

  constructor(world: WorldQuery) {
    this.group.name = 'HanRiverBridges';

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

  /** Helper to create an instanced bundle of slender cylindrical stay/suspender cables */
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

    const whiteSteel = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.35, metalness: 0.35 });

    // Iconic massive central circular swing pier turntable
    const turntable = new THREE.Mesh(new THREE.CylinderGeometry(8.5, 9.2, 6.2, 18), whiteSteel);
    turntable.position.set(0, 2.8, 0);
    turntable.castShadow = true;
    turntable.receiveShadow = true;
    g.add(turntable);

    // Central cable-stayed swing pylon (~36m tall above deck)
    const pylonH = 38;
    const deckCenterY = deck.heightAt(0.5);
    const towerGroup = new THREE.Group();
    towerGroup.position.set(0, deckCenterY, 0);

    for (const s of [-1, 1]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 1.55, pylonH, 10), whiteSteel);
      leg.position.set(0, pylonH / 2 - 2, s * 4.2);
      leg.rotation.x = s * 0.09; // leans gently inward to sleek top
      leg.castShadow = true;
      towerGroup.add(leg);
    }
    g.add(towerGroup);
    for (const s of [-1, 1]) solidRound(world, towerGroup, 0, s * 4.2, 1.5, -1, pylonH, true);
    // Cross-beams + glowing cyan ring accents
    for (const hy of [14, 26, 33.5]) {
      const wSpan = 8.4 - (hy / pylonH) * 4.2;
      const beam = new THREE.Mesh(new THREE.BoxGeometry(1.8, 1.4, wSpan), whiteSteel);
      beam.position.set(0, hy, 0);
      towerGroup.add(beam);

      const ledBand = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.45, wSpan + 0.5), this.hanAccentMat);
      ledBand.position.set(0, hy + 0.8, 0);
      towerGroup.add(ledBand);
    }

    // Symmetrical white/blue stay cables radiating along both directions of the swing span
    const pairs: Array<[THREE.Vector3, THREE.Vector3]> = [];
    for (let i = 0; i < 9; i++) {
      const anchorY = 17 + i * 2.1;
      const anchorZ = 2.6 - i * 0.14;
      const spanX = 18 + i * 11.5;
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          pairs.push([
            new THREE.Vector3(0, anchorY, sz * anchorZ),
            new THREE.Vector3(sx * spanX, deck.heightAt(0.5 + (sx * spanX) / length) - deckCenterY + 0.6, sz * (width / 2 - 0.9)),
          ]);
        }
      }
    }
    towerGroup.add(this.makeCableBundle(pairs, 0.14, this.hanCableMat));
    this.group.add(g);
  }

  /** 2. Cầu Trần Thị Lý (Tran Thi Ly Bridge) — real OSM alignment, 145m leaning inverted-Y pylon! */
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

    const pylonMat = new THREE.MeshStandardMaterial({
      color: 0xf6f8fb,
      roughness: 0.42,
      metalness: 0.14,
    });

    // Iconic 145m inclined white inverted-Y / sail pylon leaning WEST (~12 deg)
    const pylonBaseX = -105; // slightly west of center so east main span stretches across the river!
    const pylonBaseY = 0;
    const apexX = pylonBaseX - 31; // 145 * sin(12 deg) ≈ 30.1m west lean!
    const apexY = 145;
    const legSplitZ = 18.5;

    // Massive west concrete support abutment under the pylon legs
    const pedestal = new THREE.Mesh(new THREE.BoxGeometry(22, 14, legSplitZ * 2.4), pylonMat);
    pedestal.position.set(pylonBaseX + 2, 2.5, 0);
    solidBox(world, g, pylonBaseX + 2, 0, 22, legSplitZ * 2.4, -5, 8, true);
    pedestal.castShadow = true;
    pedestal.receiveShadow = true;
    g.add(pedestal);

    // Two sweeping curved inverted-Y legs tapering cleanly from wide base up into apex
    const up = new THREE.Vector3(0, 1, 0);
    const addTaperedSegment = (p0: THREE.Vector3, p1: THREE.Vector3, r0: number, r1: number) => {
      const dir = new THREE.Vector3().subVectors(p1, p0);
      const len = dir.length();
      const seg = new THREE.Mesh(new THREE.CylinderGeometry(r1, r0, len, 12), pylonMat);
      seg.position.copy(p0).add(p1).multiplyScalar(0.5);
      seg.quaternion.setFromUnitVectors(up, dir.normalize());
      seg.scale.set(1.35, 1, 0.82); // sail-like flattened blade cross-section
      seg.castShadow = true;
      g.add(seg);
    };

    const joinPoint = new THREE.Vector3(pylonBaseX - 18, 86, 0);
    const apexPoint = new THREE.Vector3(apexX, apexY, 0);
    for (const s of [-1, 1]) {
      const foot = new THREE.Vector3(pylonBaseX, pylonBaseY, s * legSplitZ);
      const mid = new THREE.Vector3(pylonBaseX - 9, 44, s * 10.5);
      addTaperedSegment(foot, mid, 4.2, 3.3);
      addTaperedSegment(mid, joinPoint, 3.3, 2.8);
    }
    // Single slender soaring upper mast above Y junction
    addTaperedSegment(joinPoint, apexPoint, 3.6, 1.8);

    // Glowing vertical LED edge spines illuminating the tilted white sail pylon at night
    for (const s of [-1, 1]) {
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(pylonBaseX, 8, s * legSplitZ),
        new THREE.Vector3(pylonBaseX - 9, 44, s * 10.5),
        joinPoint,
        apexPoint,
      ]);
      const strip = new THREE.Mesh(new THREE.TubeGeometry(curve, 24, 0.42, 6, false), this.ttlPylonAccentMat);
      g.add(strip);
    }

    // Sweeping dramatic harp of stay cables:
    //  - East main sail plane (anchored down the center median across the river)
    //  - West splayed double backstay curtains (defining signature look from Bạch Đằng!)
    const pairs: Array<[THREE.Vector3, THREE.Vector3]> = [];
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
      pairs.push([mastPt, new THREE.Vector3(deckX, deckY, 0)]);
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
        pairs.push([mastPt, new THREE.Vector3(deckX, deckY, s * (width * 0.44))]);
      }
    }

    g.add(this.makeCableBundle(pairs, 0.2, this.ttlCableMat));
    this.group.add(g);
  }

  /** 3. Cầu Thuận Phước (Thuan Phuoc Suspension Bridge) — real OSM diagonal span across Han River mouth! */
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

    const towerMat = new THREE.MeshStandardMaterial({ color: 0xf4f7fb, roughness: 0.38, metalness: 0.18 });
    // Water crossing along real OSM span is t=[0.10..0.65], so place twin pylons flanking main channel!
    const pylonWestX = -460; // t ≈ 0.24
    const pylonEastX = 115;  // t ≈ 0.56
    const anchorWestX = -715;
    const anchorEastX = 370;
    const towerTopY = 98;
    const halfSpanZ = width * 0.56;

    // Twin towering H-frame suspension pylons
    for (const [tx, ax] of [[pylonWestX, anchorWestX], [pylonEastX, anchorEastX]] as const) {
      const base = new THREE.Mesh(new THREE.BoxGeometry(11, 10, halfSpanZ * 2.5), towerMat);
      base.position.set(tx, 1, 0);
      g.add(base);

      for (const sz of [-1, 1]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(5.6, towerTopY, 4.4), towerMat);
        leg.position.set(tx, towerTopY / 2, sz * halfSpanZ);
        solidBox(world, g, tx, sz * halfSpanZ, 5.6, 4.4, 0, towerTopY, true);
        leg.castShadow = true;
        g.add(leg);

        const strip = new THREE.Mesh(new THREE.BoxGeometry(6.0, towerTopY - 4, 0.7), this.tpTowerAccentMat);
        strip.position.set(tx, towerTopY / 2, sz * (halfSpanZ + 2.2));
        g.add(strip);
      }

      // Cross-beams forming classic portal arch silhouette
      for (const hy of [38, 66, 92]) {
        const beam = new THREE.Mesh(new THREE.BoxGeometry(4.6, hy === 92 ? 4.8 : 3.6, halfSpanZ * 2.1), towerMat);
        beam.position.set(tx, hy, 0);
        beam.castShadow = true;
        g.add(beam);

        const glow = new THREE.Mesh(new THREE.BoxGeometry(5.0, 0.65, halfSpanZ * 2.16), this.tpTowerAccentMat);
        glow.position.set(tx, hy + (hy === 92 ? 2.6 : 2.0), 0);
        g.add(glow);
      }

      // Concrete anchorage blocks at outer suspension ends
      const anchorBlock = new THREE.Mesh(new THREE.BoxGeometry(24, 18, width * 1.3), towerMat);
      anchorBlock.position.set(ax, 4, 0);
      anchorBlock.castShadow = true;
      g.add(anchorBlock);
    }

    // Sweeping parabolic main suspension cables + vertical suspender hangers
    const hangerPairs: Array<[THREE.Vector3, THREE.Vector3]> = [];
    for (const sz of [-1, 1]) {
      const z = sz * halfSpanZ;
      const westPts: THREE.Vector3[] = [];
      const mainPts: THREE.Vector3[] = [];
      const eastPts: THREE.Vector3[] = [];

      const deckAt = (lx: number) => deck.heightAt((lx + length / 2) / length);

      // West backstay catenary (anchorWestX -> pylonWestX)
      for (let i = 0; i <= 14; i++) {
        const f = i / 14;
        const x = THREE.MathUtils.lerp(anchorWestX, pylonWestX, f);
        const y = THREE.MathUtils.lerp(deckAt(anchorWestX) + 2, towerTopY - 2, f * f);
        westPts.push(new THREE.Vector3(x, y, z));
        if (i > 1 && i < 14 && i % 2 === 0) {
          hangerPairs.push([new THREE.Vector3(x, y, z), new THREE.Vector3(x, deckAt(x), z * 0.94)]);
        }
      }
      // Main parabolic catenary (pylonWestX -> pylonEastX, sagging near midspan deck + 5.5m)
      const midX = (pylonWestX + pylonEastX) * 0.5;
      const sagLow = deckAt(midX) + 5.5;
      for (let i = 0; i <= 28; i++) {
        const f = i / 28;
        const x = THREE.MathUtils.lerp(pylonWestX, pylonEastX, f);
        const d = (f - 0.5) * 2;
        const y = sagLow + (towerTopY - 2 - sagLow) * d * d;
        mainPts.push(new THREE.Vector3(x, y, z));
        if (i > 0 && i < 28 && i % 2 === 0) {
          hangerPairs.push([new THREE.Vector3(x, y, z), new THREE.Vector3(x, deckAt(x), z * 0.94)]);
        }
      }
      // East backstay catenary (pylonEastX -> anchorEastX)
      for (let i = 0; i <= 14; i++) {
        const f = i / 14;
        const x = THREE.MathUtils.lerp(pylonEastX, anchorEastX, f);
        const y = THREE.MathUtils.lerp(towerTopY - 2, deckAt(anchorEastX) + 2, 1 - (1 - f) * (1 - f));
        eastPts.push(new THREE.Vector3(x, y, z));
        if (i > 0 && i < 13 && i % 2 === 0) {
          hangerPairs.push([new THREE.Vector3(x, y, z), new THREE.Vector3(x, deckAt(x), z * 0.94)]);
        }
      }

      for (const pts of [westPts, mainPts, eastPts]) {
        const curve = new THREE.CatmullRomCurve3(pts);
        const cable = new THREE.Mesh(new THREE.TubeGeometry(curve, pts.length * 2, 0.55, 7, false), this.tpCableMat);
        g.add(cable);
      }
    }

    g.add(this.makeCableBundle(hangerPairs, 0.16, this.tpCableMat));
    this.group.add(g);
  }

  update(_dt: number, elapsed: number, nightFactor: number): void {
    // Han River Swing Bridge: crisp white/cyan cool blue shimmer
    const hanPulse = 0.85 + 0.15 * Math.sin(elapsed * 1.1);
    this.hanCableMat.emissiveIntensity = nightFactor * 1.45 * hanPulse;
    this.hanAccentMat.emissiveIntensity = 0.1 + nightFactor * 2.2 * hanPulse;
    for (const m of this.hanRailGlow) {
      const mat = m.material as THREE.MeshStandardMaterial;
      mat.emissive.setHex(0x45bcff);
      mat.emissiveIntensity = nightFactor * 1.65;
    }

    // Tran Thi Ly Bridge: dramatic warm-to-jewel color cycling on sail pylon & cables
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

    // Thuan Phuoc Bridge: sweeping neon suspension outline cycling at night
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

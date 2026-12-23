import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { loft } from '../render/models';
import type { WorldQuery } from '../core/types';
import { solidBox, solidRound } from './solids';
import { buildBridgeDeck, crease, detailLod, detailPart, floodlit, sampleColorPalette } from './landmarkUtils';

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

type Ring = { c: [number, number, number]; rx: number; ry: number; n?: number };

/** Box-section steel leg between two points, tapering, with chamfered corners */
function strut(a: THREE.Vector3, b: THREE.Vector3, wa: [number, number], wb: [number, number]): THREE.BufferGeometry {
  const len = a.distanceTo(b);
  const g = loft([{ c: [0, 0, 0], rx: wa[0], ry: wa[1], n: 7 }, { c: [0, len, 0], rx: wb[0], ry: wb[1], n: 7 }], 'y', 24);
  const y = b.clone().sub(a).normalize(), x = new THREE.Vector3(1, 0, 0);
  const z = new THREE.Vector3().crossVectors(x, y).normalize();
  return g.applyMatrix4(new THREE.Matrix4().makeBasis(x.crossVectors(y, z), y, z).setPosition(a));
}

/** Keeps thin instanced cables at least about a pixel wide, so distant fans read as lines, not dashes */
function cablePaint(mat: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial {
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
#ifdef USE_INSTANCING
transformed.xz *= max(1.0, distance((modelMatrix * instanceMatrix * vec4(0.0, position.y, 0.0, 1.0)).xyz, cameraPosition) * 0.0007 / length(position.xz));
#endif`);
  };
  return mat;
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
 *  1. Han River Swing Bridge (Cầu Sông Hàn): blue inverted-Y pylon on a turntable pier
 *  2. Tran Thi Ly Bridge (Cầu Trần Thị Lý): single 145 m mast leaning west, white fan and red backstays
 *  3. Thuan Phuoc Bridge (Cầu Thuận Phước): white portal towers, orange suspension cables
 */
export class HanRiverBridges {
  readonly group = new THREE.Group();

  private readonly hanCableMat: THREE.MeshStandardMaterial;
  private readonly hanAccentMat: THREE.MeshStandardMaterial;
  private readonly hanRailGlow: THREE.Mesh[] = [];

  private readonly ttlCableMat: THREE.MeshStandardMaterial;
  private readonly ttlBackstayMat: THREE.MeshStandardMaterial;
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

    this.concreteMat = new THREE.MeshStandardMaterial({ color: 0xd3d3cd, roughness: 0.82, metalness: 0 });
    this.steelCollarMat = new THREE.MeshStandardMaterial({
      color: 0xc8d2dc,
      roughness: 0.28,
      metalness: 0.78,
    });

    this.hanCableMat = cablePaint(new THREE.MeshStandardMaterial({ color: 0xf3e3cf, emissive: 0x3ea6ff, emissiveIntensity: 0, roughness: 0.45 }));
    this.hanAccentMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0x55ccff,
      emissiveIntensity: 0.3,
      roughness: 0.25,
    });

    this.ttlCableMat = cablePaint(new THREE.MeshStandardMaterial({ color: 0xf4efe6, emissive: 0xffd066, emissiveIntensity: 0, roughness: 0.45 }));
    this.ttlBackstayMat = cablePaint(new THREE.MeshStandardMaterial({ color: 0xd8442a, emissive: 0xff2a1a, emissiveIntensity: 0, roughness: 0.45 }));
    this.ttlPylonAccentMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xffc144,
      emissiveIntensity: 0.18,
      roughness: 0.25,
    });

    this.tpCableMat = cablePaint(new THREE.MeshStandardMaterial({ color: 0xd9502a, emissive: 0x48c6ff, emissiveIntensity: 0, roughness: 0.5 }));
    this.tpTowerAccentMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xffa040,
      emissiveIntensity: 0,
      roughness: 0.25,
    });

    this.buildHanRiverSwingBridge(world);
    this.buildTranThiLyBridge(world);
    this.buildThuanPhuocBridge(world);
  }

  /** Straight cables in one draw call; bounded so the whole fan is culled when out of view */
  private makeCableBundle(pairs: Array<[THREE.Vector3, THREE.Vector3]>, radius: number, mat: THREE.Material): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(radius, radius, 1, 6, 1, true), mat, pairs.length);
    const dummy = new THREE.Object3D();
    const up = new THREE.Vector3(0, 1, 0);
    const dir = new THREE.Vector3();
    pairs.forEach(([a, b], i) => {
      dir.subVectors(b, a);
      dummy.position.copy(a).add(b).multiplyScalar(0.5);
      dummy.scale.set(1, dir.length(), 1);
      dummy.quaternion.setFromUnitVectors(up, dir.normalize());
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    });
    return mesh;
  }

  private solidMesh(g: THREE.Group, mat: THREE.Material, ...parts: THREE.BufferGeometry[]): void {
    const mesh = new THREE.Mesh(crease(...parts), mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    g.add(mesh);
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
      girderDepth: 2.5,
      haunch: 0.55,
      pierPositions: [0.1, 0.2, 0.3, 0.7, 0.8, 0.9],
      pierWidthFactor: 0.72,
      concreteColor: 0xdcdad2,
      girderColor: 0xcfcdc5,
      railingColor: 0xd0d8e0,
      postColor: 0xe9ebea,
      floodColor: 0x12ff62,
    });
    g.add(deck.group);
    this.hanRailGlow.push(...deck.railingGlowMeshes);

    const blue = floodlit(new THREE.MeshStandardMaterial({ color: 0x1f62b4, roughness: 0.42, metalness: 0.15 }), 0x9fd0ff, 1.6, 26, 34);
    const drumMat = floodlit(new THREE.MeshStandardMaterial({ color: 0xd3d3cd, roughness: 0.82, metalness: 0 }), 0x12ff62, 0.8, 9, 9);
    const deckY = deck.heightAt(0.5);
    const lathe = (pts: [number, number][]) => new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), 40);

    // Turntable pier: flared drum on a boat-shaped fender, steel race ring under the girder
    this.solidMesh(g, drumMat,
      makeCutwaterGeometry(20, 34, 4.4).translate(0, 0.4, 0),
      lathe([[8.6, 1.5], [7.4, 3.2], [7.2, deckY - 7.4], [8.4, deckY - 5.6], [10.2, deckY - 4.6], [10.2, deckY - 3.6], [0, deckY - 3.6]]));
    this.solidMesh(g, this.steelCollarMat, lathe([[8.6, deckY - 3.6], [8.6, deckY - 3.1], [7.9, deckY - 3.1], [7.9, deckY - 2.3], [0, deckY - 2.3]]));
    const navRed = new THREE.MeshStandardMaterial({ color: 0xff3b3b, emissive: 0xff2222, emissiveIntensity: 1.6 });
    for (const sz of [-15, 15]) {
      this.solidMesh(g, this.steelCollarMat, new THREE.CylinderGeometry(0.3, 0.42, 2.6, 10).translate(0, 3.8, sz));
      const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.42, 10, 8), navRed);
      lamp.position.set(0, 5.4, sz);
      g.add(lamp);
    }

    // Blue steel pylon: two legs straddle the road and join into one column
    const pylonH = 40, joinY = 24, legZ = width / 2 - 0.9;
    const tower = new THREE.Group();
    tower.position.set(0, deckY, 0);
    g.add(tower);
    const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
    const steel: THREE.BufferGeometry[] = [];
    for (const s of [-1, 1]) {
      steel.push(strut(V(0, -1.4, s * legZ), V(0, joinY + 2.2, s * 0.75), [1.35, 0.85], [1.15, 0.72]));
      steel.push(new THREE.BoxGeometry(4.2, 1.0, 2.6).translate(0, 0.3, s * (legZ - 0.05)));
      solidRound(world, tower, 0, s * (legZ - 0.3), 1.6, -1, 8, true);
    }
    steel.push(loft([{ c: [0, joinY - 1.4, 0], rx: 1.25, ry: 1.75, n: 7 }, { c: [0, joinY + 2, 0], rx: 1.35, ry: 1.35, n: 7 }, { c: [0, pylonH, 0], rx: 1.1, ry: 1.1, n: 7 }], 'y', 24));
    steel.push(new THREE.BoxGeometry(1.5, 1.1, 7.4).translate(0, joinY - 7.4, 0));
    for (let i = 0; i < 5; i++) steel.push(new THREE.BoxGeometry(2.9, 0.22, 2.9).translate(0, joinY + 3.2 + i * 2.7, 0));
    this.solidMesh(tower, blue, ...steel);

    // Lit finial: a ring of petals around a globe
    const finial: THREE.BufferGeometry[] = [new THREE.CylinderGeometry(0.22, 0.45, 2.4, 10).translate(0, pylonH + 1.2, 0), new THREE.SphereGeometry(0.85, 16, 12).translate(0, pylonH + 2.9, 0)];
    for (let i = 0; i < 8; i++) finial.push(new THREE.ConeGeometry(0.42, 2.6, 4).scale(1, 1, 0.35).translate(0, 1.3, 0).rotateX(0.95).translate(0, pylonH + 1.6, 0.5).rotateY((i * Math.PI) / 4));
    const crown = new THREE.Mesh(crease(...finial), this.hanAccentMat);
    tower.add(crown);

    const pairs: Array<[THREE.Vector3, THREE.Vector3]> = [];
    const sockets: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 9; i++) for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const x = sx * (13 + i * 7.6);
      const foot = V(x, deck.heightAt(0.5 + x / length) - deckY + 0.35, sz * (width / 2 - 1.0));
      pairs.push([V(sx * 0.7, joinY + 3 + i * 1.45, sz * 0.75), foot]);
      sockets.push(detailPart(new THREE.CylinderGeometry(0.17, 0.24, 1.5, 7).rotateZ(sx * 0.7).translate(foot.x - sx * 0.4, foot.y + 0.35, foot.z), 0x1f62b4, 0.2));
    }
    tower.add(detailLod(mergeGeometries(sockets)!, V(0, 0, 0), 700));
    tower.add(this.makeCableBundle(pairs, 0.1, this.hanCableMat));
    this.group.add(g);
  }

  /** 2. Cầu Trần Thị Lý (Tran Thi Ly Bridge) — one 145 m concrete mast leaning 12° west out of the median */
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
      median: { width: width * 0.133, height: 0.34 },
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
      girderDepth: 3.0,
      haunch: 0.3,
      pierPositions: [0.09, 0.18, 0.27, 0.66, 0.74, 0.82, 0.9],
      pierWidthFactor: 0.52,
      concreteColor: 0xe2e0d9,
      girderColor: 0xc9c7c0,
      railingColor: 0xd4d8da,
      postColor: 0x3c9a5c,
      medianHeight: 0.4,
      floodColor: 0x6a8cff,
    });
    g.add(deck.group);
    this.ttlRailGlow.push(...deck.railingGlowMeshes);

    const pylonMat = floodlit(new THREE.MeshStandardMaterial({ color: 0xe9e7e0, roughness: 0.72, metalness: 0 }), 0xffdfb4, 1.15, 10, 95);
    const baseX = -105, topY = 145, lean = -31 / 130;
    const deckY = deck.heightAt((baseX + length / 2) / length);
    const axis = (y: number) => baseX + (y - deckY) * lean;
    const mastRing = (y: number, rx: number, ry: number): Ring => ({ c: [axis(y), y, 0], rx, ry, n: 7 });
    const half = (y: number) => THREE.MathUtils.lerp(3.5, 1.75, (y - deckY) / (topY - deckY));

    this.solidMesh(g, pylonMat,
      loft([mastRing(deckY - 5, 3.9, 2.25), mastRing(deckY, 3.5, 2.1), mastRing(topY * 0.55, half(topY * 0.55), 1.75), mastRing(topY, 1.75, 1.35)], 'y', 28),
      loft([{ c: [baseX, deckY - 1, 0], rx: 5.2, ry: 2.3, n: 6 }, { c: [baseX, deckY + 1.5, 0], rx: 4.7, ry: 2.25, n: 6 }], 'y', 28),
      new THREE.BoxGeometry(3.0, 0.5, 2.2).translate(axis(topY), topY + 0.2, 0));
    solidBox(world, g, baseX - 1, 0, 10, 4.6, deckY - 1, deckY + 9, true);

    // Bowl-shaped river pier carrying the mast
    this.solidMesh(g, floodlit(new THREE.MeshStandardMaterial({ color: 0xd3d3cd, roughness: 0.82, metalness: 0 }), 0x6a8cff, 1.6, deckY - 3, 12),
      loft([{ c: [baseX, 1, 0], rx: 6.5, ry: 8, n: 3 }, { c: [baseX, deckY - 7.5, 0], rx: 6.8, ry: 8.6, n: 3 }, { c: [baseX, deckY - 4.6, 0], rx: 8.6, ry: 12, n: 3.4 }, { c: [baseX, deckY - 2.8, 0], rx: 10.5, ry: 14.6, n: 4 }], 'y', 40),
      makeCutwaterGeometry(36, 26, 5).translate(baseX, -0.2, 0));
    solidBox(world, g, baseX, 0, 24, 24, -5, 4, true);

    // Recessed anchor slots with stay sockets run up both faces of the mast; LED strips on the edges
    const slots: THREE.BufferGeometry[] = [];
    const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
    for (const sx of [-1, 1]) {
      const y0 = 46, y1 = topY - 2;
      const face = (y: number, off: number) => V(axis(y) + sx * (half(y) + off), y, 0);
      const slot = strut(face(y0, -0.12), face(y1, -0.12), [0.16, 0.62], [0.16, 0.5]);
      slots.push(detailPart(crease(slot), 0x3d4247, 0.1));
      for (let i = 0; i < 48; i++) {
        const p = face(THREE.MathUtils.lerp(y0 + 1, y1 - 1, i / 47), 0.02);
        slots.push(detailPart(new THREE.BoxGeometry(0.22, 1.1, 0.95).translate(p.x, p.y, 0), 0xe4e1d8, 0));
      }
    }
    g.add(detailLod(mergeGeometries(slots.map((s) => s.translate(-baseX, 0, 0)))!, V(baseX, 0, 0), 1200));
    for (const sz of [-1, 1]) {
      const strip = new THREE.Mesh(strut(V(axis(deckY + 3), deckY + 3, sz * 2.12), V(axis(topY - 1), topY - 1, sz * 1.38), [0.14, 0.06], [0.14, 0.06]), this.ttlPylonAccentMat);
      g.add(strip);
    }
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.7, 12, 8), new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xff3a2a, emissiveIntensity: 1.2 }));
    beacon.position.set(axis(topY), topY + 1.2, 0);
    g.add(beacon);

    // River span: a single fan down the median. Land side: twin red curtains splayed to blocks beside the road
    const fan: Array<[THREE.Vector3, THREE.Vector3]> = [];
    const back: Array<[THREE.Vector3, THREE.Vector3]> = [];
    const sockets: THREE.BufferGeometry[] = [];
    const deckAt = (x: number) => deck.heightAt((x + length / 2) / length);
    const N = 28;
    for (let i = 0; i < N; i++) {
      const f = i / (N - 1), y = THREE.MathUtils.lerp(48, topY - 3, f);
      const x = baseX + 26 + f * 232, foot = V(x, deckAt(x) + 0.9, 0);
      for (const z of [-0.28, 0.28]) fan.push([V(axis(y) + half(y), y, z), foot.clone().setZ(z)]);
      sockets.push(detailPart(new THREE.CylinderGeometry(0.2, 0.3, 1.8, 7).rotateZ(0.75).translate(foot.x - baseX, foot.y, 0), 0xb9bec2, 0.5));
    }
    const M = 15, ax0 = -262, ax1 = -318, blockZ = [width / 2 + 5, width / 2 + 15];
    for (const s of [-1, 1]) {
      const at = (f: number) => ({ x: THREE.MathUtils.lerp(ax0, ax1, f), z: s * THREE.MathUtils.lerp(blockZ[0], blockZ[1], f) });
      const w = V(0, 0, 0);
      const ground = Math.max(...[0, 0.5, 1].map((f) => { g.localToWorld(w.set(at(f).x, 0, at(f).z)); return world.getTerrainHeight(w.x, w.z); }), 1);
      const a = at(-0.05), b = at(1.05), top = ground + 2.4;
      const mid = V((a.x + b.x) / 2, 0, (a.z + b.z) / 2), len = Math.hypot(b.x - a.x, b.z - a.z);
      const prof = new THREE.Shape([[-1.9, -7], [-1.9, top - 0.9], [-1.0, top], [1.0, top], [1.9, top - 0.9], [1.9, -7]].map(([px, py]) => new THREE.Vector2(px, py)));
      this.solidMesh(g, this.concreteMat, new THREE.ExtrudeGeometry(prof, { depth: len, bevelEnabled: false }).translate(0, 0, -len / 2).rotateY(Math.atan2(b.x - a.x, b.z - a.z)).translate(mid.x, 0, mid.z));
      solidBox(world, g, mid.x, mid.z, len * 0.98, Math.abs(b.z - a.z) + 1, ground - 2, top, true);
      for (let i = 0; i < M; i++) {
        const f = i / (M - 1), y = THREE.MathUtils.lerp(50, topY - 3, f), p = at(f);
        back.push([V(axis(y) - half(y), y, s * 0.4), V(p.x, top + 0.1, p.z)]);
      }
    }
    g.add(detailLod(mergeGeometries(sockets)!, V(baseX, 0, 0), 800));
    g.add(this.makeCableBundle(fan, 0.11, this.ttlCableMat), this.makeCableBundle(back, 0.125, this.ttlBackstayMat));
    this.group.add(g);
  }

  /** 3. Cầu Thuận Phước (Thuan Phuoc Suspension Bridge) — white portal towers, orange cables, gravity anchorages */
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
      pierPositions: [0.03, 0.055, 0.735, 0.765, 0.795, 0.825, 0.855, 0.885, 0.915, 0.945],
      pierWidthFactor: 0.86,
      concreteColor: 0xdfddd5,
      girderColor: 0x8d959b,
      railingColor: 0xd4d8da,
      postColor: 0xe9ebea,
    });
    g.add(deck.group);
    this.tpRailGlow.push(...deck.railingGlowMeshes);

    const deckAt = (x: number) => deck.heightAt((x + length / 2) / length);
    const westX = -460, eastX = 115;
    const anchorW = -715, anchorE = 370;
    const topY = 98, legZ = width * 0.5 + 2.6;
    const towerMat = floodlit(new THREE.MeshStandardMaterial({ color: 0xeceae3, roughness: 0.74, metalness: 0 }), 0xffb04a, 1.5, 40, 60);

    for (const [tx, ax] of [[westX, anchorW], [eastX, anchorE]]) {
      const concrete: THREE.BufferGeometry[] = [];
      const dy = deckAt(tx);
      for (const s of [-1, 1]) {
        const z = s * legZ;
        concrete.push(loft([
          { c: [tx, -6, z], rx: 3.5, ry: 2.7, n: 9 }, { c: [tx, dy, z], rx: 3.0, ry: 2.3, n: 9 }, { c: [tx, topY - 1, z], rx: 2.5, ry: 1.95, n: 9 },
        ], 'y', 32));
        // Stepped capital housing the cable saddle
        concrete.push(new THREE.BoxGeometry(6.4, 0.9, 5.0).translate(tx, topY - 0.6, z), new THREE.BoxGeometry(5.4, 2.6, 3.9).translate(tx, topY + 1.1, z), new THREE.BoxGeometry(6.0, 0.5, 4.5).translate(tx, topY + 2.6, z));
        solidBox(world, g, tx, z, 6.4, 5, 0, topY, true);
      }
      // Top portal beam with round openings and curved haunches, and the cross-beam under the deck
      for (const [y, h, holes] of [[topY - 6, 6.4, 3], [dy - 6.2, 5.2, 0]]) {
        const w = legZ - 1.2, sh = new THREE.Shape();
        sh.moveTo(-w, h / 2);
        sh.lineTo(w, h / 2);
        sh.lineTo(w, -h / 2 - 5);
        sh.quadraticCurveTo(w - 1.0, -h / 2, w - 6, -h / 2);
        sh.lineTo(-w + 6, -h / 2);
        sh.quadraticCurveTo(-w + 1.0, -h / 2, -w, -h / 2 - 5);
        for (let i = 0; i < holes; i++) {
          const hole = new THREE.Path();
          hole.absarc((i - 1) * 6.2, 0.2, 1.15, 0, Math.PI * 2);
          sh.holes.push(hole);
        }
        concrete.push(new THREE.ExtrudeGeometry(sh, { depth: 3.4, bevelEnabled: false, curveSegments: 10 }).translate(0, 0, -1.7).rotateY(Math.PI / 2).translate(tx, y, 0));
      }
      concrete.push(makeCutwaterGeometry(22, legZ * 2 + 14, 7).translate(tx, 0, 0));

      // Gravity anchorage: sloped block straddling the deck end, cables enter its shoulders
      const away = ax < tx ? -1 : 1, y = deckAt(ax);
      const prof = new THREE.Shape([[-19, -8], [-19, y - 5], [-7, y + 3.4], [9, y + 3.4], [15, y - 2], [15, -8]].map(([px, py]) => new THREE.Vector2(px * away, py)));
      for (const s of [-1, 1]) concrete.push(new THREE.ExtrudeGeometry(prof, { depth: 5.4, bevelEnabled: false }).translate(ax, 0, s * (legZ + 0.4) - 2.7));
      concrete.push(new THREE.BoxGeometry(32, y - 4 + 8, legZ * 2).translate(ax - away, (y - 4 - 8) / 2, 0));
      this.solidMesh(g, towerMat, ...concrete);

      for (const s of [-1, 1]) {
        const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.6, 10, 8), this.tpTowerAccentMat);
        lamp.position.set(tx, topY + 3.6, s * legZ);
        g.add(lamp);
      }
    }

    // Main cables, clamps with lamps, and paired hangers
    const hangers: Array<[THREE.Vector3, THREE.Vector3]> = [];
    const bulbs: THREE.Vector3[] = [];
    const sag = deckAt((westX + eastX) / 2) + 5, crown = topY + 1.6;
    const cableY = (x: number) => {
      if (x >= westX && x <= eastX) return sag + (crown - sag) * Math.pow((x - (westX + eastX) / 2) / ((eastX - westX) / 2), 2);
      const [t, a] = x < westX ? [westX, anchorW] : [eastX, anchorE];
      const f = (x - t) / (a - t);
      return THREE.MathUtils.lerp(crown, deckAt(a) + 2.6, f) - 9 * 4 * f * (1 - f);
    };
    for (const s of [-1, 1]) {
      for (const [a, b, n] of [[anchorW, westX, 14], [westX, eastX, 40], [eastX, anchorE, 14]]) {
        const pts = Array.from({ length: n + 1 }, (_, i) => {
          const x = THREE.MathUtils.lerp(a, b, i / n);
          return new THREE.Vector3(x, cableY(x), s * legZ);
        });
        const cable = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), n * 2, 0.42, 8, false), this.tpCableMat);
        cable.castShadow = true;
        g.add(cable);
        const steps = Math.round(Math.abs(b - a) / 14);
        for (let i = 1; i < steps; i++) {
          const x = THREE.MathUtils.lerp(a, b, i / steps), y = cableY(x), d = deckAt(x);
          bulbs.push(new THREE.Vector3(x, y + 0.75, s * legZ));
          if (y - d < 3) continue;
          for (const o of [-0.35, 0.35]) hangers.push([new THREE.Vector3(x + o, y, s * legZ), new THREE.Vector3(x + o, d - 0.5, s * (width / 2 + 0.5))]);
        }
      }
    }
    g.add(this.makeCableBundle(hangers, 0.085, this.tpCableMat));
    const lamps = new THREE.InstancedMesh(new THREE.SphereGeometry(0.36, 6, 4), this.tpTowerAccentMat, bulbs.length);
    bulbs.forEach((p, i) => lamps.setMatrixAt(i, new THREE.Matrix4().setPosition(p)));
    g.add(lamps);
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
    this.ttlCableMat.emissiveIntensity = nightFactor * 0.8;
    this.ttlBackstayMat.emissiveIntensity = nightFactor * 1.1;
    this.ttlPylonAccentMat.emissive.copy(this.tmpColor);
    this.ttlPylonAccentMat.emissiveIntensity = 0.1 + nightFactor * 2.4;
    for (const m of this.ttlRailGlow) {
      const mat = m.material as THREE.MeshStandardMaterial;
      mat.emissive.copy(this.tmpColor);
      mat.emissiveIntensity = nightFactor * 1.5;
    }

    sampleColorPalette(THUAN_PHUOC_PALETTE, elapsed * 0.055 + 0.35, this.tmpColor);
    this.tpCableMat.emissive.copy(this.tmpColor);
    this.tpCableMat.emissiveIntensity = nightFactor * 0.7;
    this.tpTowerAccentMat.emissiveIntensity = nightFactor * 5;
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

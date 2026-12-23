import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { latLonToWorld } from '../core/geo';
import type { RoadsData, WorldQuery } from '../core/types';
import { Assets } from '../render/Assets';
import { decimate } from '../render/LodInstances';
import { quality } from '../render/quality';
import { createBasketBoatGroup } from '../render/models';
import { bakePerson, type BeachPose, type Person } from './beachPeople';
import { PartKit, canvasTexture, gridSurface, scatterLod, seeded } from './partKit';
import { solidBox, solidRound } from './solids';

const WOOD = 0xa9794c, WOOD_D = 0x6b4a2e, WHITE = 0xf1f1ec, RED = 0xc8281f, YELLOW = 0xf3bd26;

/** Three shaggy tiers of palm thatch; every other rim vertex hangs lower so the eave looks combed, not cut */
function thatch(rx: number, rz: number, h: number, tiers: number, seg: number, square = false): THREE.BufferGeometry {
  const k = new PartKit();
  const rnd = seeded(31);
  for (let t = 0; t < tiers; t++) {
    const r0 = Math.max(0.02, (t / tiers) * 0.92), r1 = (t + 1) / tiers + 0.07;
    const y0 = h * (1 - r0 ** 0.9) + (t ? 0.05 : 0.12), y1 = h * (1 - Math.min(1, r1) ** 0.9) - 0.03;
    const drop = Array.from({ length: seg }, (_, i) => (i % 2 ? 0.1 : 0) + rnd() * 0.09);
    k.add(gridSurface(seg, 2, (u, v) => {
      const a = u * Math.PI * 2, i = Math.round(u * seg) % seg;
      const r = v === 1 ? r1 + 0.03 : v === 0 ? r0 : r1;
      const c = Math.cos(a), s = Math.sin(a), q = square ? 1 / Math.max(Math.abs(c), Math.abs(s)) ** 0.8 : 1;
      const y = v === 0 ? y0 : v === 1 ? y1 - 0.13 - drop[i] : y1;
      return { p: [c * q * r * rx, y, -s * q * r * rz], uv: [u * (square ? 14 : 5), (r0 + (r1 - r0) * v) * 1.6] };
    }), [0xffffff, 0xeadfc8, 0xf6ecd8][t % 3]);
  }
  return k.build();
}

function lounger(hi: boolean, cushion: number): THREE.BufferGeometry {
  // Head end at -Z (inland), feet towards the sea
  const k = new PartKit();
  const a = 0.62;
  if (hi) {
    for (const x of [-0.31, 0.31]) k.box(0.06, 0.09, 1.95, WOOD, [x, 0.33, 0.05]);
    for (const x of [-0.3, 0.3]) for (const z of [-0.7, 0.85]) k.box(0.07, 0.32, 0.07, WOOD_D, [x, 0.16, z]);
    for (let i = 0; i < 9; i++) k.box(0.62, 0.03, 0.1, WOOD, [0, 0.385, -0.12 + i * 0.13]);
    for (const x of [-0.29, 0.29]) k.box(0.05, 0.05, 0.86, WOOD_D, [x, 0.62, -0.56], [a, 0, 0]);
  } else k.box(0.66, 0.1, 1.95, WOOD, [0, 0.33, 0.05]);
  k.box(0.58, 0.07, 1.2, cushion, [0, 0.43, 0.42]).box(0.58, 0.07, 0.86, cushion, [0, 0.67, -0.54], [a, 0, 0]).box(0.42, 0.09, 0.2, WHITE, [0, 0.93, -0.8], [a, 0, 0]);
  return k.build();
}

function pole(hi: boolean): THREE.BufferGeometry {
  const k = new PartKit().cyl(0.045, 0.06, 2.75, WOOD_D, [0, 1.37, 0], [0, 0, 0], hi ? 7 : 4);
  if (hi) {
    for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2; k.bar([0, 2.05, 0], [Math.cos(a) * 1.25, 2.28, Math.sin(a) * 1.25], 0.02, WOOD, 4); }
    k.cyl(0.36, 0.36, 0.04, WOOD, [0, 0.72, 0], [0, 0, 0], 12).cyl(0.05, 0.045, 0.16, 0xd5e9d8, [0.18, 0.82, 0.05], [0, 0, 0], 7).cyl(0.05, 0.05, 0.13, 0xe88a2a, [-0.12, 0.8, -0.12], [0, 0, 0], 7);
  }
  return k.build();
}

function lifeguardTower(): THREE.BufferGeometry {
  const k = new PartKit();
  for (const x of [-1, 1]) for (const z of [-1, 1]) k.bar([x * 1.75, -0.3, z * 1.6], [x * 1.25, 2.9, z * 1.2], 0.11, WOOD_D);
  for (const z of [-1, 1]) { k.bar([-1.65, 0.4, z * 1.5], [1.35, 2.6, z * 1.25], 0.05, WOOD_D); k.bar([1.65, 0.4, z * 1.5], [-1.35, 2.6, z * 1.25], 0.05, WOOD_D); }
  for (let i = 0; i < 12; i++) k.box(3.9, 0.07, 0.27, i % 2 ? WOOD : 0x9c6d42, [0.2, 2.95, -1.6 + i * 0.29]);
  // Cabin: low walls, corner posts, big open windows, red hipped roof
  for (const [w, d, x, z] of [[2.2, 0.07, -0.35, -1.2], [2.2, 0.07, -0.35, 1.2], [0.07, 2.4, 0.75, 0]] as const) k.box(w, 0.95, d, RED, [x, 3.45, z]).box(w + 0.05, 0.09, d + 0.05, WHITE, [x, 3.95, z]);
  k.box(0.07, 0.95, 1.3, RED, [-1.45, 3.45, 0.5]);
  for (const x of [-1.42, 0.74]) for (const z of [-1.18, 1.18]) k.box(0.1, 2.25, 0.1, WHITE, [x, 4.1, z]);
  k.add(new THREE.ConeGeometry(2.35, 0.95, 4, 1).rotateY(Math.PI / 4), RED, [-0.35, 5.62, 0]).box(3.35, 0.09, 3.35, WHITE, [-0.35, 5.13, 0]);
  // Seaward balcony, rails, ring, boards, stairs
  for (const y of [3.45, 3.9]) { k.bar([2.05, y, -1.6], [2.05, y, 1.6], 0.035, WHITE); for (const z of [-1.6, 1.6]) k.bar([-1.6, y, z], [2.05, y, z], 0.035, WHITE); }
  for (const [x, z] of [[2.05, -1.6], [2.05, 0], [2.05, 1.6], [0.2, -1.6], [0.2, 1.6]]) k.bar([x, 2.95, z], [x, 3.95, z], 0.04, WHITE);
  k.add(new THREE.TorusGeometry(0.33, 0.085, 8, 18).rotateY(Math.PI / 2), 0xff5a1c, [2.12, 3.5, 0.75]);
  k.add(new THREE.SphereGeometry(1, 12, 6), YELLOW, [0.3, 3.7, -1.72], [0, 0, 0.06], [1.15, 0.24, 0.05]);
  for (const z of [-0.45, 0.45]) k.bar([-3.5, 0, z - 0.6], [-1.6, 3.0, z - 0.6], 0.06, WOOD_D);
  for (let i = 0; i < 9; i++) k.box(0.26, 0.05, 0.95, WOOD, [-3.38 + i * 0.2, 0.25 + i * 0.325, -0.6]);
  k.bar([-0.35, 6, 0], [-0.35, 8.4, 0], 0.035, WHITE);
  k.add(gridSurface(6, 2, (u, v) => ({ p: [-0.35 - u * 1.15, 8.3 - v * 0.7, Math.sin(u * 5) * 0.09], uv: [u, v] })), RED).add(gridSurface(6, 2, (u, v) => ({ p: [-0.35 - u * 1.15, 7.95 - v * 0.35, Math.sin(u * 5) * 0.09 + 0.006], uv: [u, v] })), YELLOW);
  return k.build();
}

/** Beach bar (without its thatch roof) */
function bar(): THREE.BufferGeometry {
  const k = new PartKit();
  for (let i = 0; i < 16; i++) k.box(0.56, 0.12, 7.4, i % 2 ? WOOD : 0x9c6d42, [-4.4 + i * 0.585, 0.32, 0]);
  k.box(9.4, 0.5, 7.4, WOOD_D, [0, 0.0, 0]).box(0.8, 0.16, 7, WOOD, [5.1, 0.12, 0]);
  for (const x of [-4.1, 0, 4.1]) for (const z of [-3.2, 3.2]) k.cyl(0.11, 0.13, 2.9, WOOD_D, [x, 1.8, z], [0, 0, 0], 8);
  for (const z of [-3.2, 3.2]) k.bar([-4.6, 3.2, z], [4.6, 3.2, z], 0.09, WOOD_D);
  for (const x of [-4.1, 4.1]) k.bar([x, 3.2, -3.6], [x, 3.2, 3.6], 0.09, WOOD_D);
  // Counter with bamboo front, back bar with bottles, menu board
  for (let i = 0; i < 26; i++) k.cyl(0.07, 0.07, 1.0, i % 2 ? 0xc9a566 : 0xb8914f, [0.9, 0.88, -2.3 + i * 0.18], [0, 0, 0], 6);
  k.box(0.75, 0.07, 5.0, 0x7a4f2c, [0.75, 1.42, 0]).box(0.35, 2.0, 4.6, 0x5d4027, [-3.7, 1.4, 0]);
  const bottle = [0x2f6b3a, 0xb8641c, 0xd8d2b0, 0x7a1f28, 0x2c5d8a, 0xe0b02c];
  for (let s = 0; s < 2; s++) for (let i = 0; i < 16; i++) k.cyl(0.035, 0.05, 0.3, bottle[(i * 5 + s) % 6], [-3.45, 1.5 + s * 0.5, -2.0 + i * 0.265], [0, 0, 0], 6);
  k.box(0.34, 0.05, 4.4, WOOD, [-3.5, 1.33, 0]).box(0.34, 0.05, 4.4, WOOD, [-3.5, 1.83, 0]);
  for (let i = 0; i < 5; i++) { const z = -2 + i; k.cyl(0.19, 0.17, 0.08, 0xc33a2c, [1.75, 1.1, z], [0, 0, 0], 10).cyl(0.03, 0.03, 0.72, 0x3a3a3a, [1.75, 0.72, z], [0, 0, 0], 6).cyl(0.17, 0.17, 0.03, 0x3a3a3a, [1.75, 0.4, z], [0, 0, 0], 10); }
  for (const z of [-2.3, 2.3]) {
    k.cyl(0.45, 0.45, 0.05, WOOD, [3.4, 1.08, z], [0, 0, 0], 12).cyl(0.05, 0.05, 0.7, WOOD_D, [3.4, 0.72, z], [0, 0, 0], 6);
    for (const q of [-0.75, 0.75]) k.box(0.42, 0.06, 0.42, 0x2a7f9e, [3.4 + q, 0.82, z]).box(0.06, 0.5, 0.42, 0x2a7f9e, [3.4 + q * 1.28, 1.08, z]).box(0.36, 0.42, 0.36, WOOD_D, [3.4 + q, 0.6, z]);
  }
  return k.build();
}

function surfRack(): THREE.BufferGeometry {
  const k = new PartKit();
  for (const x of [-2.2, 2.2]) k.bar([x, 0, 0], [x, 1.5, 0], 0.06, WOOD_D);
  for (const y of [0.45, 1.35]) k.bar([-2.4, y, 0], [2.4, y, 0], 0.05, WOOD);
  const cols = [0x2fa8c9, 0xf2f0e6, 0xf0803a, 0xf4cf3c, 0xe4ede8, 0xd6403c, 0x54b28a];
  const s = new THREE.Shape();
  s.moveTo(0, -1.15); s.bezierCurveTo(0.24, -1.1, 0.31, -0.3, 0.29, 0.1); s.bezierCurveTo(0.27, 0.6, 0.1, 1.05, 0, 1.2); s.bezierCurveTo(-0.1, 1.05, -0.27, 0.6, -0.29, 0.1); s.bezierCurveTo(-0.31, -0.3, -0.24, -1.1, 0, -1.15);
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.03, bevelEnabled: true, bevelSize: 0.02, bevelThickness: 0.02, bevelSegments: 1, curveSegments: 6 });
  cols.forEach((c, i) => {
    k.add(g, c, [-1.95 + i * 0.65, 1.12, 0.22], [-0.16, 0, 0.03 * (i % 3 - 1)]);
    k.box(0.035, 2.2, 0.01, 0x30353a, [-1.95 + i * 0.65, 1.12, 0.29], [-0.16, 0, 0]);
  });
  return k.build();
}

function kiosk(): THREE.BufferGeometry {
  const k = new PartKit();
  k.box(3.4, 0.2, 2.8, 0x9a9890, [0, 0.1, 0]).box(3.2, 1.05, 2.6, 0x1f8f9c, [0, 0.72, 0]).box(3.26, 0.1, 2.7, WHITE, [0, 1.28, 0]);
  k.box(3.2, 1.3, 0.1, 0x1f8f9c, [0, 1.95, -1.25]).box(2.7, 0.95, 0.12, 0x3b2f26, [0, 1.85, -1.16]);
  for (const x of [-1.55, 1.55]) for (const z of [-1.25, 1.25]) k.box(0.1, 1.45, 0.1, WHITE, [x, 1.95, z]);
  for (let i = 0; i < 12; i++) k.box(0.3, 0.05, 3.5, i % 2 ? WHITE : 0xd9402e, [-1.65 + i * 0.3, 2.86, 0.3], [0.14, 0, 0]);
  k.box(3.4, 0.45, 0.08, 0x14606b, [0, 2.72, 1.32]);
  const goods = [0xf08c1e, 0x5fae3a, 0xd23c2c, 0xf2d23c, 0x3a78b8];
  for (let i = 0; i < 14; i++) k.cyl(0.07, 0.07, 0.2, goods[i % 5], [-1.35 + i * 0.2, 1.43, 0.95], [0, 0, 0], 7);
  for (let i = 0; i < 6; i++) k.add(new THREE.SphereGeometry(0.13, 7, 5), 0x6d9a3a, [-1.0 + (i % 3) * 0.27, 1.45 + Math.floor(i / 3) * 0.17, 0.5]);
  k.soft(0.8, 0.95, 0.6, 0.05, 0xd8262a, [2.15, 0.68, 0.6]);
  return k.build();
}

function volleyPosts(): THREE.BufferGeometry {
  const k = new PartKit();
  for (const z of [-4.6, 4.6]) k.cyl(0.06, 0.06, 2.6, 0x2a5ea8, [0, 1.3, z], [0, 0, 0], 8).cyl(0.13, 0.13, 1.3, YELLOW, [0, 0.8, z], [0, 0, 0], 8).bar([0, 2.4, z], [0, 0.02, z * 1.35], 0.012, 0xdadada, 4);
  k.box(0.02, 0.07, 9.1, YELLOW, [0, 2.4, 0]).box(0.02, 0.06, 9.1, YELLOW, [0, 1.45, 0]);
  for (const x of [-8, 8]) k.box(0.06, 0.02, 8, 0x2a5ea8, [x, 0.03, 0]);
  for (const z of [-4, 4]) k.box(16, 0.02, 0.06, 0x2a5ea8, [0, 0.03, z]);
  k.add(new THREE.SphereGeometry(0.11, 10, 8), 0xf4e23a, [2.6, 0.12, 1.4]);
  return k.build();
}

function bench(): THREE.BufferGeometry {
  const k = new PartKit();
  for (const z of [-0.75, 0.75]) k.box(0.5, 0.42, 0.14, 0xb9b6ad, [0, 0.21, z]);
  for (let i = 0; i < 4; i++) k.box(0.1, 0.05, 1.9, WOOD, [-0.19 + i * 0.125, 0.45, 0]);
  return k.build();
}

interface Floater { x: number; z: number; yaw: number }

interface Shore { z: number; x: number }

/** My Khe beach: thatched umbrella blocks, loungers, bars, lifeguards, courts, basket boats, swimmers and the promenade */
export class BeachScene {
  readonly group = new THREE.Group();
  private readonly mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.68, metalness: 0.02, side: THREE.DoubleSide });
  private readonly bulbs = new THREE.MeshStandardMaterial({ color: 0xffe2a8, emissive: 0xffb050, emissiveIntensity: 0.15 });
  /** Bars glow from their own lanterns after dark */
  private readonly barMat = this.mat.clone();
  private readonly bobbing: { mesh: THREE.InstancedMesh; lod: THREE.LOD; at: Floater[]; y: number; amp: number }[] = [];
  private readonly dummy = new THREE.Object3D();
  private readonly swimmers = new THREE.Group();
  private readonly shore: Shore[] = [];
  private readonly rnd = seeded(2026);
  private disposed = false;

  constructor(private readonly world: WorldQuery, roads?: RoadsData) {
    this.group.name = 'MyKheBeach';
    this.barMat.emissive.set(0x8a4a1a);
    const [, z0] = latLonToWorld(16.074, 108.2485), [, z1] = latLonToWorld(16.046, 108.2485);
    for (let z = z0; z <= z1; z += 6) {
      for (let x = 1860; x < 2700; x += 3) if (world.isWater(x, z)) { this.shore.push({ z, x }); break; }
    }
    if (this.shore.length > 8) {
      this.layout();
      if (roads) this.promenade(roads);
    }
    this.group.add(this.swimmers);
  }

  private shoreAt(z: number): number {
    const s = this.shore, i = Math.max(0, Math.min(s.length - 1, Math.round((z - s[0].z) / 6)));
    const a = s[Math.max(0, i - 2)], b = s[Math.min(s.length - 1, i + 2)];
    return (a.x + s[i].x + b.x) / 3;
  }

  private offRoad(x: number, z: number): boolean {
    for (const dx of [-3, 0, 3]) for (const dz of [-3, 0, 3]) if (this.world.getSurfaceHeight(x + dx, z + dz) > Math.max(0, this.ground(x + dx, z + dz)) + 0.05) return false;
    return true;
  }

  private ground(x: number, z: number): number {
    return this.world.getTerrainHeight(x, z);
  }

  /** Matrix standing on the sand at d metres inland of the waterline; yaw 0 faces the sea (+X) */
  private place(z: number, d: number, yaw: number, scale = 1, dy = 0): THREE.Matrix4 {
    const x = this.shoreAt(z) - d;
    this.dummy.position.set(x, this.ground(x, z) + dy, z);
    this.dummy.rotation.set(0, yaw, 0);
    this.dummy.scale.setScalar(scale);
    this.dummy.updateMatrix();
    return this.dummy.matrix.clone();
  }

  private layout(): void {
    const low = quality.level === 'low';
    const straw = canvasTexture(256, 128, (c) => {
      const r = seeded(3);
      c.fillStyle = '#a98a55'; c.fillRect(0, 0, 256, 128);
      for (let i = 0; i < 1500; i++) {
        const v = r();
        c.strokeStyle = v < 0.35 ? 'rgba(92,68,36,0.55)' : v < 0.75 ? 'rgba(206,178,122,0.6)' : 'rgba(150,118,70,0.6)';
        c.lineWidth = 0.8 + r() * 1.4;
        const x = r() * 256, y = r() * 128;
        c.beginPath(); c.moveTo(x, y); c.lineTo(x + (r() - 0.5) * 7, y + 14 + r() * 26); c.stroke();
      }
    });
    straw.anisotropy = quality.anisotropy;
    const thatchMat = new THREE.MeshStandardMaterial({ map: straw, vertexColors: true, roughness: 0.95, side: THREE.DoubleSide });

    const umb: THREE.Matrix4[] = [], beds: THREE.Matrix4[] = [], beds2: THREE.Matrix4[] = [];
    const towers: THREE.Matrix4[] = [], bars: THREE.Matrix4[] = [], racks: THREE.Matrix4[] = [], boats: THREE.Matrix4[] = [], courts: THREE.Matrix4[] = [];
    const people: Record<string, THREE.Matrix4[]> = {};
    const who = (p: BeachPose, m: THREE.Matrix4) => (people[p] ??= []).push(m);
    const swim: Record<string, Floater[]> = {};
    const buoys: Floater[] = [], floats: Floater[] = [];
    const r = this.rnd, first = this.shore[0].z + 30, last = this.shore[this.shore.length - 1].z - 30;
    const FACE = Math.PI / 2; // characters look along +Z in model space

    let n = 0;
    for (let z = first; z < last - 70; z += 74, n++) {
      // Umbrella block: three neat rows, two loungers under each
      const cols = n % 4 === 2 ? 5 : 7;
      for (let c = 0; c < cols; c++) for (let q = 0; q < 3; q++) {
        const uz = z + c * 5.4, d = 17 + q * 6.6;
        umb.push(this.place(uz, d, r() * 6.28, 0.97 + r() * 0.07, -0.05));
        for (const s of [-1, 1]) (n % 2 ? beds : beds2).push(this.place(uz + s * 1.02, d - 0.35, FACE + s * 0.05 + (r() - 0.5) * 0.08));
        const v = r();
        if (v < 0.2) who('recline', this.place(uz + 1.02, d + 0.1, FACE, 1, 0.42));
        else if (v < 0.27) who('sit', this.place(uz + 2.5, d - 2.2, FACE + (r() - 0.5)));
      }
      const g = z + cols * 5.4 + 3;
      if (n % 3 === 0) { towers.push(this.place(g + 4, 15, 0)); who('stand', this.place(g + 4, 13.9, FACE, 1, 2.98)); }
      if (n % 3 === 1) {
        bars.push(this.place(g + 10, 40, 0));
        racks.push(this.place(g + 1, 33, FACE));
        for (let i = 0; i < 4; i++) who(i % 2 ? 'stand' : 'wave', this.place(g + 5 + i * 2.6 + r(), 31 + r() * 3, r() * 6.28));
      }
      if (n % 3 === 2) {
        courts.push(this.place(g + 12, 27, Math.PI / 2));
        for (const [a, b, p] of [[5, 24, 'wave'], [9, 30, 'stand'], [15.5, 25, 'walk'], [19, 29, 'wave']] as const) who(p, this.place(g + a, b, a < 12 ? 0 : Math.PI));
      }
      // Basket boats hauled up above the swash, some tipped over to dry
      if (n % 3 !== 1) for (let i = 0; i < 5; i++) boats.push(this.place(g + 1 + (i % 3) * 3.1 + r() * 0.5, 7.5 + Math.floor(i / 3) * 3.1 + r() * 0.6, r() * 6.28, 1, 0.02));
      // Strollers at the water's edge
      for (let i = 0; i < 3; i++) who(i === 1 ? 'stand' : 'walk', this.place(z + r() * 70, 3.5 + r() * 5, r() < 0.5 ? 0.1 : Math.PI - 0.1));
      for (let i = 0; i < 6; i++) {
        const sz = z + r() * 60, d = 9 + r() * 20;
        (swim[i % 3 ? 'treadWater' : 'swim'] ??= []).push({ x: this.shoreAt(sz) + d, z: sz, yaw: r() * 6.28 });
      }
    }
    for (let z = first; z < last; z += 5) floats.push({ x: this.shoreAt(z) + 44, z, yaw: 0 });
    for (let z = first; z < last; z += 60) buoys.push({ x: this.shoreAt(z) + 46, z, yaw: 0 });

    // Where the coast road runs close to the water, keep it clear
    for (const l of [umb, beds, beds2, towers, bars, racks, courts, boats, ...Object.values(people)]) {
      const keep = l.filter((m) => this.offRoad(m.elements[12], m.elements[14]));
      l.splice(0, l.length, ...keep);
    }

    const S = low ? 0.55 : 1;
    const seg = low ? 18 : 28;
    const lvl = (geo: THREE.BufferGeometry, mat: THREE.Material = this.mat) => ({ geo, mat });
    const roofHi = mergeGeometries([thatch(1.78, 1.78, 0.95, 3, seg).translate(0, 2.05, 0), pole(true)])!;
    const roofFar = thatch(1.78, 1.78, 0.95, 1, 10).translate(0, 2.05, 0), roofLo = mergeGeometries([roofFar, pole(false)])!;
    scatterLod(this.group, 'ThatchUmbrellas', umb, [
      { parts: [lvl(roofHi, thatchMat)], max: 85 * S, shadow: true },
      { parts: [lvl(roofLo, thatchMat)], max: 190 * S, shadow: true },
      { parts: [lvl(roofFar, thatchMat)], max: 1500 * S },
    ], 74);
    for (const [m, col] of [[beds, 0x2f8fb5], [beds2, 0xe9e4d6]] as const) scatterLod(this.group, 'Loungers', m, [
      { parts: [lvl(lounger(true, col))], max: 70 * S, shadow: true },
      { parts: [lvl(lounger(false, col))], max: 300 * S },
    ], 74);
    scatterLod(this.group, 'LifeguardTowers', towers, [{ parts: [lvl(lifeguardTower())], max: 900 * S, shadow: true }], 200);
    scatterLod(this.group, 'BeachBars', bars, [
      { parts: [lvl(bar(), this.barMat), lvl(thatch(6.0, 4.7, 2.7, 4, 48, true).translate(0, 3.15, 0), thatchMat), lvl(this.stringLights(), this.bulbs)], max: 320 * S, shadow: true },
      { parts: [lvl(thatch(6.0, 4.7, 2.7, 2, 24, true).translate(0, 3.15, 0), thatchMat)], max: 1100 * S },
    ], 200);
    scatterLod(this.group, 'SurfRacks', racks, [{ parts: [lvl(surfRack())], max: 320 * S, shadow: true }], 200);
    const net = new THREE.MeshStandardMaterial({ map: canvasTexture(64, 64, (c) => { c.clearRect(0, 0, 64, 64); c.strokeStyle = '#e8e8e8'; c.lineWidth = 5; c.strokeRect(0, 0, 64, 64); }), alphaTest: 0.35, side: THREE.DoubleSide, roughness: 0.9 });
    const netGeo = new THREE.PlaneGeometry(9.1, 0.95).rotateY(Math.PI / 2).translate(0, 1.92, 0);
    const uv = netGeo.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 60, uv.getY(i) * 7);
    scatterLod(this.group, 'VolleyballCourts', courts, [{ parts: [lvl(volleyPosts()), lvl(netGeo, net)], max: 260 * S, shadow: true }], 200);

    // Basket boats: the shared bamboo model flattened to one mesh per material
    const boat = createBasketBoatGroup(1.05);
    boat.updateMatrixWorld(true);
    const parts: { geo: THREE.BufferGeometry; mat: THREE.Material }[] = [];
    const k = new PartKit();
    boat.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const mm = m.material as THREE.MeshStandardMaterial, g = m.geometry.clone().applyMatrix4(m.matrixWorld);
      if (mm.map) { mm.side = THREE.DoubleSide; parts.push({ geo: g, mat: mm }); }
      else k.add(g, mm.color);
    });
    parts.push({ geo: k.build(), mat: this.mat });
    scatterLod(this.group, 'BeachedBasketBoats', boats, [{ parts, max: 300 * S, shadow: true }], 120);

    const buoy = new PartKit().cyl(0.42, 0.62, 0.5, 0xff5a14, [0, 0.05, 0], [0, 0, 0], 14).cyl(0.2, 0.4, 1.0, 0xff5a14, [0, 0.8, 0], [0, 0, 0], 12).cyl(0.31, 0.36, 0.24, WHITE, [0, 0.72, 0], [0, 0, 0], 12).cyl(0.03, 0.03, 0.8, 0x444444, [0, 1.6, 0], [0, 0, 0], 5).add(new THREE.SphereGeometry(0.11, 8, 6), 0xffd23c, [0, 2.05, 0]).build();
    this.addBobbing('SwimZoneBuoys', [{ geo: buoy, max: 900 * S }], buoys, 0, 0.16, this.group, 10);
    this.addBobbing('SwimLineFloats', [{ geo: new PartKit().add(new THREE.SphereGeometry(0.17, 6, 4), 0xff6a1c, [0, 0, 0], [0, 0, 0], [1, 0.8, 1.7]).build(), max: 280 * S }], floats, 0.05, 0.06, this.group, 24);

    for (const m of towers) { const p = new THREE.Vector3().setFromMatrixPosition(m); this.solidAt(p, 3.2, 3.2, 5); }
    for (const m of bars) { const p = new THREE.Vector3().setFromMatrixPosition(m); this.solidAt(p, 9, 7, 5); }
    void this.crowd(people, swim, S);
  }

  private solidAt(p: THREE.Vector3, w: number, d: number, h: number): void {
    const o = new THREE.Object3D();
    o.position.copy(p);
    solidBox(this.world, o, 0, 0, w, d, -1, h, true);
  }

  private stringLights(): THREE.BufferGeometry {
    const k = new PartKit();
    const b = new THREE.SphereGeometry(0.06, 5, 4);
    for (const z of [-3.5, 3.5]) for (let i = 0; i <= 16; i++) { const u = i / 16; k.add(b, 0xffffff, [-4.6 + u * 9.2, 3.0 - Math.abs(Math.sin(u * Math.PI * 3)) * 0.35, z]); }
    for (let i = 0; i <= 14; i++) { const u = i / 14; k.add(b, 0xffffff, [4.65, 3.0 - Math.abs(Math.sin(u * Math.PI * 3)) * 0.35, -3.5 + u * 7]); }
    for (const z of [-1.6, 0, 1.6]) k.add(new THREE.SphereGeometry(0.2, 10, 8), 0xffffff, [0.8, 2.5, z]);
    return k.build();
  }

  /** Floating things in shore-wise groups with their own detail levels, so only the stretch in view is drawn and moved */
  private addBobbing(name: string, levels: { geo: THREE.BufferGeometry; max: number }[], all: Floater[], y: number, amp: number, parent: THREE.Object3D, chunk: number): void {
    for (let q = 0; q < all.length; q += chunk) {
      const at = all.slice(q, q + chunk), c = at[at.length >> 1];
      const lod = new THREE.LOD();
      lod.name = name;
      lod.position.set(c.x, 0, c.z);
      let from = 0;
      for (const l of levels) {
        const mesh = new THREE.InstancedMesh(l.geo, this.mat, at.length);
        mesh.name = name;
        const b = { mesh, lod, at: at.map((p) => ({ x: p.x - c.x, z: p.z - c.z, yaw: p.yaw })), y, amp };
        this.bob(b, 0);
        mesh.computeBoundingSphere();
        mesh.boundingSphere!.radius += 1;
        this.bobbing.push(b);
        lod.addLevel(mesh, from);
        from = l.max;
      }
      lod.addLevel(new THREE.Object3D(), from);
      parent.add(lod);
    }
  }

  private bob(b: BeachScene['bobbing'][number], t: number): void {
    const d = this.dummy;
    d.scale.setScalar(1);
    b.at.forEach((p, i) => {
      const w = (p.z + b.lod.position.z) * 0.13;
      d.position.set(p.x, b.y + Math.sin(t * 1.5 + w) * b.amp, p.z);
      d.rotation.set(Math.sin(t * 1.2 + w * 2) * b.amp * 0.5, p.yaw, Math.sin(t * 1.35 + w) * b.amp * 0.7);
      d.updateMatrix();
      b.mesh.setMatrixAt(i, d.matrix);
    });
    b.mesh.instanceMatrix.needsUpdate = true;
  }

  /** Bakes a few looks per pose, one per idle slice, so loading never stalls a frame for long */
  private async crowd(people: Record<string, THREE.Matrix4[]>, swim: Record<string, Floater[]>, S: number): Promise<void> {
    const looks: { who: Person; h: number; shirt: number; legs: number }[] = [
      { who: 'menBeach', h: 1.72, shirt: 0x2f7f9e, legs: 0xd8572a }, { who: 'womenCasual', h: 1.6, shirt: 0xf2ede2, legs: 0x3d6f8f },
      { who: 'menBeach', h: 1.68, shirt: 0xe8e2d2, legs: 0x27486b }, { who: 'womenCasual', h: 1.57, shirt: 0xd8566a, legs: 0xe9dcc4 },
    ];
    const base = new THREE.Color();
    const bake = async (pose: BeachPose, i: number) => {
      const l = looks[i];
      await new Promise((r) => setTimeout(r, 30));
      return bakePerson(l.who, pose, l.h, (c, name) => {
        c.getHSL(hsl);
        const s = name.toLowerCase();
        if (/skin/.test(s)) c.set(i % 2 ? 0xd6a37e : 0xb87d58);
        else if (/hair|eyebrow/.test(s)) c.set(0x17120f);
        else if (/red|orange|pants|brown/.test(s)) c.copy(base.set(l.legs));
        else if (/shirt|grey|beige|white|light/.test(s) && l.who === 'womenCasual') c.copy(base.set(l.shirt));
      });
    };
    const hsl = { h: 0, s: 0, l: 0 };
    try {
      const cast: Partial<Record<string, [number, number]>> = { recline: [0, 1], walk: [2, 3], stand: [0, 3] };
      for (const [pose, mats] of Object.entries(people)) for (const [slot, i] of (cast[pose] ?? [2, 1]).entries()) {
        const mine = mats.filter((_, k) => k % 2 === slot);
        if (!mine.length) continue;
        const geo = await bake(pose as BeachPose, i);
        if (this.disposed) return;
        scatterLod(this.group, `Beachgoers_${pose}`, mine, [
          { parts: [{ geo, mat: this.mat }], max: 45 * S, shadow: true },
          { parts: [{ geo: decimate(geo, 0.075), mat: this.mat }], max: 210 * S },
        ], 74);
      }
      for (const [pose, at] of Object.entries(swim)) for (const i of [0, 3]) {
        const full = await bake(pose as BeachPose, i), geo = decimate(full, 0.03), far = decimate(full, 0.1);
        if (this.disposed) return;
        const mine = at.filter((_, k) => k % 2 === (i ? 1 : 0));
        this.addBobbing(`Swimmers_${pose}`, [{ geo, max: 55 * S }, { geo: far, max: 320 * S }], mine, pose === 'swim' ? -0.46 : -1.32, 0.09, this.swimmers, 9);
      }
    } catch (err) {
      console.warn('[BeachScene] Beachgoers unavailable:', err);
    }
  }

  /** Paved seaside walk following the east kerb of Võ Nguyên Giáp */
  private promenade(roads: RoadsData): void {
    const segs: [number, number, number, number, number][] = [];
    for (const r of roads.roads) if (r.name && /Võ Nguyên Giáp|Hoàng Sa/.test(r.name)) for (let i = 1; i < r.points.length; i++) segs.push([...r.points[i - 1], ...r.points[i], r.width / 2]);
    const edge = (z: number) => {
      let m = -Infinity;
      for (const [ax, az, bx, bz, h] of segs) if ((az - z) * (bz - z) <= 0 && az !== bz) m = Math.max(m, ax + ((bx - ax) * (z - az)) / (bz - az) + h);
      return m;
    };
    const z0 = this.shore[0].z, z1 = this.shore[this.shore.length - 1].z, step = 4, W = 6.5;
    const line: Shore[] = [];
    for (let z = z0; z <= z1; z += step) { const x = edge(z); line.push({ z, x: x > 0 && this.shoreAt(z) - x > 34 ? x + 1.6 : NaN }); }
    // Granite setts laid in two-tone rolling waves; one tile covers the full width by 16 m
    const waves = canvasTexture(256, 512, (c) => {
      const rnd = seeded(12), n = 28, m = 70;
      for (let y = 0; y < m; y++) for (let x = 0; x < n; x++) {
        const w = Math.sin(((y + 0.5) / m) * Math.PI * 2) * 1.7;
        const band = Math.floor((x + w + 40) / 2.7) % 2, t = 0.9 + rnd() * 0.14;
        c.fillStyle = `rgb(${(band ? [150, 118, 100] : [178, 170, 156]).map((v) => Math.round(v * t)).join()})`;
        c.fillRect((x * 256) / n + 0.6, (y * 512) / m + 0.6, 256 / n - 1.2, 512 / m - 1.2);
      }
    });
    waves.anisotropy = quality.anisotropy;
    const nor = Assets.surfaces.paving.nor.clone();
    nor.repeat.set(2, 5);
    const mat = new THREE.MeshStandardMaterial({ map: waves, normalMap: nor, normalScale: new THREE.Vector2(0.5, 0.5), roughness: 0.82 });
    const kit = new PartKit();
    const benches: THREE.Matrix4[] = [], kiosks: THREE.Matrix4[] = [], planters: THREE.Matrix4[] = [], bollards: THREE.Matrix4[] = [];
    for (let i = 0; i < line.length - 1; ) {
      if (Number.isNaN(line[i].x)) { i++; continue; }
      let j = i;
      while (j + 1 < line.length && !Number.isNaN(line[j + 1].x) && Math.abs(line[j + 1].x - line[j].x) < 5 && j - i < 60) j++;
      if (j - i < 3) { i = j + 1; continue; }
      const run = line.slice(i, j + 1), nv = run.length - 1, nu = 4;
      const top = (x: number, z: number) => this.ground(x, z) + 0.36;
      const g = gridSurface(nu, nv, (u, v) => { const s = run[Math.round(v * nv)], x = s.x + u * W; return { p: [x, top(x, s.z), s.z], uv: [u, s.z / 16] }; });
      const m = new THREE.Mesh(g, mat);
      m.receiveShadow = true;
      m.renderOrder = -1;
      this.group.add(m);
      // Low seat wall on the sand side, kerb on the road side
      for (const [o, h, w, color] of [[W + 0.2, 0.5, 0.42, 0xcfcabd], [-0.1, 0.03, 0.24, 0xb8b4aa]] as const) {
        const at = (s: Shore, dx: number, y: number) => { const x = s.x + o + dx; return { p: [x, y > 0 ? top(s.x + Math.min(W, Math.max(0, o)), s.z) + h : this.ground(x, s.z) - 0.4, s.z] as [number, number, number], uv: [0, 0] as [number, number] }; };
        const sec: [number, number][] = [[-w / 2, 0], [-w / 2, 1], [w / 2, 1], [w / 2, 0]];
        for (let q = 0; q < 3; q++) kit.add(gridSurface(1, nv, (u, v) => { const e = sec[q + Math.round(u)]; return at(run[Math.round(v * nv)], e[0], e[1]); }), color);
      }
      run.forEach((s, q) => {
        const put = (l: THREE.Matrix4[], dx: number, yaw = 0) => {
          const x = s.x + dx;
          l.push(new THREE.Matrix4().makeRotationY(yaw).setPosition(x, top(x, s.z), s.z));
        };
        const id = i + q;
        if (id % 6 === 2) put(planters, 1.0);
        if (id % 6 === 5) put(benches, 5.3);
        if (id % 5 === 0) put(bollards, 0.35);
        if (id % 34 === 17) put(kiosks, 4.2, -Math.PI / 2);
      });
      i = Math.max(j, i + 1);
    }
    const w = new THREE.Mesh(kit.build(), this.mat);
    w.receiveShadow = true;
    this.group.add(w);
    const planter = new PartKit().soft(1.3, 0.6, 1.3, 0.08, 0xc9c4b7, [0, 0.3, 0]);
    const r = seeded(8);
    for (let i = 0; i < 26; i++) {
      const a = r() * 6.28, h = 0.55 + r() * 0.5;
      planter.add(new THREE.ConeGeometry(0.07, h * 1.5, 3), [0x3f7a35, 0x5a9440, 0x2f6330][i % 3], [Math.cos(a) * 0.32 * r(), 0.55 + h * 0.6, Math.sin(a) * 0.32 * r()], [Math.sin(a) * 0.6, 0, -Math.cos(a) * 0.6]);
    }
    for (let i = 0; i < 7; i++) planter.add(new THREE.IcosahedronGeometry(0.09, 0), 0xe0447c, [(r() - 0.5) * 0.9, 0.85 + r() * 0.5, (r() - 0.5) * 0.9]);
    const S = quality.level === 'low' ? 0.55 : 1;
    const one = (name: string, m: THREE.Matrix4[], geo: THREE.BufferGeometry, max: number, cell = 150) => m.length && scatterLod(this.group, name, m, [{ parts: [{ geo, mat: this.mat }], max: max * S, shadow: true }], cell);
    one('PromenadeBenches', benches, bench(), 150);
    one('PromenadePlanters', planters, planter.build(), 230);
    one('PromenadeBollards', bollards, new PartKit().cyl(0.1, 0.12, 0.8, 0x4a5056, [0, 0.4, 0], [0, 0, 0], 8).cyl(0.105, 0.105, 0.08, 0xf2e6c0, [0, 0.72, 0], [0, 0, 0], 8).build(), 110);
    one('PromenadeKiosks', kiosks, kiosk(), 520);
    for (const m of kiosks) { const p = new THREE.Vector3().setFromMatrixPosition(m); const o = new THREE.Object3D(); o.position.copy(p); solidRound(this.world, o, 0, 0, 1.9, -1, 3, true); }
  }

  update(elapsed: number, night: number): void {
    this.barMat.emissiveIntensity = night * 0.018;
    this.bulbs.emissiveIntensity = 0.15 + night * 5;
    this.swimmers.visible = night < 0.6;
    for (const b of this.bobbing) if (b.mesh.visible && b.lod.parent!.visible) this.bob(b, elapsed);
  }

  dispose(): void {
    this.disposed = true;
  }
}

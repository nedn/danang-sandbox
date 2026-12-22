import * as THREE from 'three';
import { Assets } from '../render/Assets';
import { quality } from '../render/quality';
import { APT, aptToWorld } from '../world/airportSite';
import type { WorldQuery } from '../core/types';
import { solidBox, solidRound } from './solids';
import { A320, A321, B787, LIVERIES, buildAirliner, forwardDoor, type AirlinerSpec } from './AirlinerModel';
import * as GSE from './GroundVehicles';
import { PartKit, canvasTexture, gridSurface, scatterLod, seeded, type P3 } from './partKit';

/**
 * Terminals T2 (international, "seagull wing" roof) and T1 (domestic, wave-vaulted roof) on their real footprints,
 * with elevated drop-off roads, apron, jet bridges, parked airliners and ground equipment.
 */
const DECK_Y = 6.2;
/** Apron sits just above the airside service roads it replaces */
const APRON_Y = 0.24;
const WHITE = 0xe9ecee, SILVER = 0xaeb7be, DARK = 0x2b3138, CONC = 0xb9bab6;

type HeightFn = (x: number, z: number) => number;

interface Roof { x0: number; x1: number; z0: number; z1: number; y: HeightFn }

/** Paired wings meeting in a shallow valley, tips drooping */
const gull = (w: number, amp: number, droop: number) => amp * Math.sin(Math.PI * Math.min(1, Math.abs(w))) - droop * Math.abs(w) ** 3;

const T2_PIER: Roof = {
  x0: -9, x1: 48, z0: -10, z1: 348,
  y: (x, z) => 13.6 + 6.4 * Math.sin(((x + 9) / 57) * Math.PI * 0.62) + gull((z - 169) / 179, 2.8, 1.8),
};
const T2_HALL: Roof = {
  x0: 35, x1: 125, z0: 73, z1: 270,
  y: (x, z) => {
    const a = (x - 35) / 90;
    return 19.6 + 8.2 * Math.sin(Math.PI * Math.min(1, a * 1.12)) + 4.6 * THREE.MathUtils.smoothstep(a, 0.72, 1) + gull((z - 171.5) / 98.5, 3.6, 1.6);
  },
};
const T1_PIER: Roof = {
  x0: -5, x1: 47, z0: 397, z1: 639,
  y: (x, z) => 13.2 + 5.2 * Math.sin(((x + 5) / 52) * Math.PI * 0.7) + 0.9 * Math.cos(((z - 518) / 48.4) * Math.PI * 2),
};
const T1_HALL: Roof = {
  x0: 36, x1: 117, z0: 425, z1: 607,
  y: (x, z) => {
    const a = (x - 36) / 81;
    return 18.6 + 7.4 * Math.sin(Math.PI * Math.pow(a, 0.9)) - 1.4 * a + 1.5 * Math.cos(((z - 516) / 45.5) * Math.PI * 2) * (0.45 + 0.55 * a);
  },
};

interface Stand { x: number; z: number; spec: AirlinerSpec; id: string; livery: keyof typeof LIVERIES; bridge: boolean }
const NOSE = -21;
const stand = (z: number, id: 'A320' | 'A321' | 'B787', livery: keyof typeof LIVERIES, bridge = true, x = NOSE): Stand =>
  ({ x, z, spec: { A320, A321, B787 }[id], id, livery, bridge });
const STANDS: Stand[] = [
  stand(42, 'B787', 'songHan'), stand(104, 'A321', 'myKhe'), stand(147, 'A321', 'songHan'), stand(204, 'B787', 'baNa'),
  stand(261, 'A321', 'myKhe'), stand(306, 'A321', 'sonTra'),
  stand(424, 'A321', 'songHan'), stand(468, 'A321', 'myKhe'), stand(512, 'A321', 'baNa'), stand(566, 'B787', 'songHan'), stand(622, 'A321', 'myKhe'),
  stand(120, 'A321', 'sonTra', false, -124), stand(330, 'A321', 'myKhe', false, -124), stand(500, 'A321', 'songHan', false, -124),
];

/** Curtain-wall photo stand-in: lit interior with floors, columns and people seen through a mullion grid; 48 m by the wall height */
function facadeTextures(): { map: THREE.CanvasTexture; glow: THREE.CanvasTexture } {
  const W = 1024, H = 512, rnd = seeded(11);
  const people = Array.from({ length: 46 }, () => [rnd() * W, rnd(), rnd()]);
  const draw = (lit: boolean) => canvasTexture(W, H, (c) => {
    const g = c.createLinearGradient(0, 0, 0, H);
    if (lit) { g.addColorStop(0, '#8a6a44'); g.addColorStop(0.3, '#e9b876'); g.addColorStop(0.62, '#c08a50'); g.addColorStop(1, '#5a4028'); }
    else { g.addColorStop(0, '#5f8794'); g.addColorStop(0.4, '#2f505c'); g.addColorStop(0.75, '#1c353f'); g.addColorStop(1, '#28424a'); }
    c.fillStyle = g;
    c.fillRect(0, 0, W, H);
    for (let i = 0; i < 22; i++) { // counters, shops, screens
      const x = rnd() * W, w = 30 + rnd() * 90, h = 30 + rnd() * 50;
      c.fillStyle = lit ? ['#fff0c8', '#bfe0ff', '#ffd08a', '#3a2c1e'][i % 4] : ['#3f6470', '#54747c', '#152a33', '#6d7f7c'][i % 4];
      c.globalAlpha = 0.55;
      c.fillRect(x, H * 0.9 - h, w, h);
    }
    c.globalAlpha = 1;
    c.fillStyle = lit ? '#fff3d6' : '#9fb8bb';
    for (let x = 16; x < W; x += 64) for (let r = 0; r < 3; r++) c.fillRect(x, H * (0.07 + r * 0.09), 26, 4);
    c.fillStyle = lit ? '#4a3522' : '#16272e';
    for (const [x, a, b] of people) c.fillRect(x, H * 0.9 - 26 - a * 5, 6 + b * 3, 26 + a * 5);
    c.fillStyle = lit ? '#2a1e14' : '#c9d1d4';
    for (let x = 0; x < W; x += 256) c.fillRect(x, 0, 12, H);
    c.fillStyle = lit ? '#1b1510' : '#aab6bb';
    for (let x = 0; x < W; x += 42.667) c.fillRect(x, 0, 3.4, H);
    for (let y = 0; y < H; y += 73) c.fillRect(0, y, W, 3.6);
  });
  return { map: draw(false), glow: draw(true) };
}

export class AirportTerminal {
  readonly group = new THREE.Group();
  /** Airliners and vehicles: instanced, so kept apart from the merge pass */
  private readonly glass: THREE.MeshStandardMaterial;
  private readonly skylight: THREE.MeshStandardMaterial;
  private readonly soffit: THREE.MeshStandardMaterial;
  private readonly sign: THREE.MeshStandardMaterial;
  private readonly lamp: THREE.MeshStandardMaterial;
  private readonly pool: THREE.MeshBasicMaterial;
  private pools: THREE.Mesh | null = null;
  private readonly kitMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.18 });
  private readonly roofMat: THREE.MeshStandardMaterial;
  private readonly asphalt: THREE.MeshStandardMaterial;
  private readonly paint = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -8, polygonOffsetUnits: -8 });

  constructor(world: WorldQuery) {
    const g = this.group;
    g.name = 'AirportTerminals';
    g.position.set(APT.x, APT.level, APT.z);
    g.rotation.y = APT.yaw;
    g.updateMatrixWorld(true);

    const f = facadeTextures();
    f.map.anisotropy = quality.anisotropy;
    this.glass = new THREE.MeshStandardMaterial({ map: f.map, emissiveMap: f.glow, emissive: 0xffffff, emissiveIntensity: 0.06, metalness: 0.5, roughness: 0.1, side: THREE.DoubleSide });
    this.skylight = new THREE.MeshStandardMaterial({ color: 0x5c8694, emissive: 0xffd9a0, emissiveIntensity: 0, metalness: 0.5, roughness: 0.12 });
    const seams = canvasTexture(64, 8, (c) => {
      c.fillStyle = '#8080ff'; c.fillRect(0, 0, 64, 8);
      c.fillStyle = '#3080e8'; c.fillRect(0, 0, 4, 8);
      c.fillStyle = '#d080e8'; c.fillRect(4, 0, 4, 8);
    }, false);
    seams.anisotropy = quality.anisotropy;
    this.roofMat = new THREE.MeshStandardMaterial({ color: 0xb4bcc2, metalness: 0.62, roughness: 0.38, normalMap: seams, normalScale: new THREE.Vector2(0.7, 0.7) });
    const slats = canvasTexture(64, 64, (c) => {
      c.fillStyle = '#7d5a3a'; c.fillRect(0, 0, 64, 64);
      for (let i = 0; i < 4; i++) { c.fillStyle = ['#8a6644', '#74522f', '#80603f', '#6e4f33'][i]; c.fillRect(i * 16, 0, 13, 64); c.fillStyle = '#2e2116'; c.fillRect(i * 16 + 13, 0, 3, 64); }
    });
    slats.anisotropy = quality.anisotropy;
    this.soffit = new THREE.MeshStandardMaterial({ map: slats, emissiveMap: slats, emissive: 0xffc890, emissiveIntensity: 0.12, roughness: 0.75 });
    this.asphalt = new THREE.MeshStandardMaterial({ color: 0x8b8f94, map: Assets.surfaces.asphalt.diff, normalMap: Assets.surfaces.asphalt.nor, roughness: 0.92 });
    this.lamp = new THREE.MeshStandardMaterial({ color: 0xfff6e0, emissive: 0xfff0d0, emissiveIntensity: 0.1 });
    this.pool = new THREE.MeshBasicMaterial({
      map: canvasTexture(128, 128, (c) => {
        const r = c.createRadialGradient(64, 64, 0, 64, 64, 64);
        r.addColorStop(0, 'rgba(255,236,200,1)'); r.addColorStop(0.45, 'rgba(255,226,180,0.42)'); r.addColorStop(1, 'rgba(255,220,170,0)');
        c.fillStyle = r; c.fillRect(0, 0, 128, 128);
      }),
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0, polygonOffset: true, polygonOffsetFactor: -10, polygonOffsetUnits: -10,
    });
    this.sign = this.signs();

    this.terminal2(world);
    this.terminal1(world);
    this.apron();
    this.aircraft(world);
  }

  private mesh(geo: THREE.BufferGeometry, mat: THREE.Material, cast = true): THREE.Mesh {
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = cast;
    m.receiveShadow = true;
    m.renderOrder = -1; // before the terrain, so the ground these large surfaces hide is never shaded
    this.group.add(m);
    return m;
  }

  /** Thin metal shell with a timber-slat underside, folded edge and glazed ribbons */
  private roof(r: Roof, kit: PartKit, bay: number, nx = 26): void {
    const W = r.x1 - r.x0, D = r.z1 - r.z0, nz = Math.max(24, Math.round(D / 5));
    const top = (x: number, z: number) => r.y(x, z);
    const thick = (u: number, v: number) => 0.28 + 1.1 * Math.min(1, Math.min(u, 1 - u) * 7, Math.min(v, 1 - v) * 12);
    this.mesh(gridSurface(nx, nz, (u, v) => {
      const x = r.x0 + u * W, z = r.z0 + v * D;
      return { p: [x, top(x, z), z], uv: [z / 0.9, x / 8] };
    }), this.roofMat);
    this.mesh(gridSurface(nx, nz, (u, v) => {
      const x = r.x0 + u * W, z = r.z0 + v * D;
      return { p: [x, top(x, z) - thick(u, v), z], uv: [z / 1.6, x / 4] };
    }, true), this.soffit, false);
    // Bright folded edge all round
    const edge: P3[] = [];
    const n = 44;
    for (let i = 0; i < n; i++) edge.push([r.x0, 0, r.z0 + (i / n) * D]);
    for (let i = 0; i < 20; i++) edge.push([r.x0 + (i / 20) * W, 0, r.z1]);
    for (let i = 0; i < n; i++) edge.push([r.x1, 0, r.z1 - (i / n) * D]);
    for (let i = 0; i < 20; i++) edge.push([r.x1 - (i / 20) * W, 0, r.z0]);
    const m = edge.length;
    kit.add(gridSurface(m, 1, (u, v) => {
      const e = edge[Math.round(u * m) % m];
      return { p: [e[0], top(e[0], e[2]) + 0.1 - v * 0.62, e[2]], uv: [0, 0] };
    }), 0xdfe4e7);
    for (let z = r.z0 + bay; z < r.z1 - bay * 0.6; z += bay) {
      const x0 = r.x0 + W * 0.2, x1 = r.x1 - W * 0.24;
      this.mesh(gridSurface(16, 1, (u, v) => {
        const x = x0 + u * (x1 - x0), zz = z - 1.3 + v * 2.6;
        return { p: [x, top(x, zz) + 0.16, zz], uv: [u, v] };
      }), this.skylight, false);
    }
  }

  /** Glazed wall between two plan points, rising to a height function and optionally leaning outwards */
  private wall(a: [number, number], b: [number, number], y0: number, top: HeightFn, lean: [number, number] = [0, 0]): void {
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    this.mesh(gridSurface(Math.max(2, Math.round(l / 6)), 1, (u, v) => {
      const x = a[0] + (b[0] - a[0]) * u, z = a[1] + (b[1] - a[1]) * u;
      const X = x + lean[0] * v, Z = z + lean[1] * v;
      return { p: [X, v ? top(X, Z) - 0.7 : y0, Z], uv: [(u * l) / 48, v] };
    }), this.glass, false);
  }

  private terminal2(world: WorldQuery): void {
    const k = new PartKit();
    this.roof(T2_PIER, k, 22);
    this.roof(T2_HALL, k, 24.6);
    this.airside(k, 0, 0, 338, T2_PIER, true);
    this.wall([0, 0], [39, 0], 0, T2_PIER.y);
    this.wall([0, 338], [39, 338], 0, T2_PIER.y);
    this.wall([39, 0], [39, 338], 0, T2_PIER.y);
    this.hall(k, 39, 104, 84, 259, T2_HALL, 105.5);
    solidBox(world, this.group, 19.5, 169, 39, 338, -4, 14);
    solidBox(world, this.group, 71.5, 171.5, 65, 175, -4, 22);
    this.deck(world, k, 'airport-t2-departures', 112, 12, 262, 12);
    this.columns(world, k, T2_HALL, 119.4, 92, 250, 10);
    this.mesh(k.build(), this.kitMat);
  }

  private terminal1(world: WorldQuery): void {
    const k = new PartKit();
    this.roof(T1_PIER, k, 24.2);
    this.roof(T1_HALL, k, 22.75);
    this.airside(k, 4, 406, 630, T1_PIER, false);
    this.wall([4, 406], [40, 406], 0, T1_PIER.y);
    this.wall([4, 630], [40, 630], 0, T1_PIER.y);
    this.wall([40, 406], [40, 630], 0, T1_PIER.y);
    this.hall(k, 40, 85, 434, 597, T1_HALL, 101.9);
    solidBox(world, this.group, 22, 518, 36, 224, -4, 14);
    solidBox(world, this.group, 62.5, 515.5, 45, 163, -4, 22);
    this.deck(world, k, 'airport-t1-departures', 107.9, 394, 684, 12);
    this.columns(world, k, T1_HALL, 101.2, 440, 592, 9);
    this.mesh(k.build(), this.kitMat);
  }

  /** Apron elevation: service level below, outward-leaning glass above, screened by long sun fins on T2 */
  private airside(k: PartKit, x: number, z0: number, z1: number, roof: Roof, fins: boolean): void {
    const L = z1 - z0, mid = (z0 + z1) / 2, lean = fins ? -4.2 : -2.2;
    k.box(0.6, 4.6, L, CONC, [x + 0.4, 2.3, mid]).box(1.4, 0.5, L + 1, WHITE, [x - 0.2, 4.75, mid]);
    for (let z = z0 + 7; z < z1 - 4; z += 14) {
      k.box(0.2, 3.3, 6.4, DARK, [x + 0.05, 1.75, z]).box(0.24, 0.2, 6.8, 0xf0b51e, [x, 3.5, z]);
      k.box(0.7, 4.6, 0.7, WHITE, [x - 0.1, 2.3, z + 7]);
      k.box(0.18, 2.2, 1.1, 0x4c78a0, [x + 0.04, 1.1, z + 4.7]);
    }
    this.wall([x, z0], [x, z1], 5, roof.y, [lean, 0]);
    if (fins) for (let i = 0; i < 9; i++) {
      const y = 6.0 + i * 0.86, xx = x + (lean * (y - 5)) / 9.2 - 0.55;
      k.box(1.0, 0.09, L, 0xd3dade, [xx, y, mid], [0, 0, 0.16]);
    }
    for (let z = z0; z <= z1 + 0.1; z += L / Math.round(L / 14)) k.bar([x - 0.35, 5, z], [x + lean - 0.35, roof.y(x + lean, z) - 0.6, z], 0.2, WHITE, 6);
  }

  /** Landside hall: tall glazing to the roof, departures level slab, entrance vestibules, arrivals storefront below */
  private hall(k: PartKit, x0: number, x1: number, z0: number, z1: number, roof: Roof, deckEdge: number): void {
    const mid = (z0 + z1) / 2, L = z1 - z0;
    this.wall([x1, z0], [x1, z1], 0, roof.y);
    this.wall([x0, z0], [x1, z0], 0, roof.y);
    this.wall([x0, z1], [x1, z1], 0, roof.y);
    this.wall([x0, z0], [x0, z1], 12, roof.y);
    // Departures forecourt slab bridging hall and drop-off road; stays inside the level part of the deck
    const s0 = z0 + 4, s1 = Math.min(z1 - 4, z0 + 128);
    k.box(deckEdge - x1 + 0.6, 0.7, s1 - s0, CONC, [(x1 + deckEdge) / 2, DECK_Y - 0.35, (s0 + s1) / 2]);
    k.box(0.5, 1.2, L, WHITE, [x1 + 0.2, DECK_Y - 0.5, mid]);
    for (let z = z0 + 14; z < s1 - 6; z += 28) {
      for (const [y, h] of [[0, 3.4], [DECK_Y, 3.6]]) {
        k.box(2.6, h, 7, 0x1c2f38, [x1 + 1.0, y + h / 2, z]).box(3.2, 0.35, 7.8, WHITE, [x1 + 1.1, y + h, z]);
        for (const q of [-3.4, -1.1, 1.1, 3.4]) k.box(2.7, h, 0.14, 0xd9dfe2, [x1 + 1.02, y + h / 2, z + q]);
        k.box(0.12, 0.5, 5, 0x1a5fa8, [x1 + 2.4, y + h - 0.45, z]);
      }
    }
    for (let z = z0; z <= z1 + 0.1; z += L / Math.round(L / 12)) k.bar([x1 + 0.35, 0, z], [x1 + 0.35, roof.y(x1, z) - 0.6, z], 0.24, WHITE, 6);
  }

  /** White branching columns carrying the drop-off canopy */
  private columns(world: WorldQuery, k: PartKit, r: Roof, x: number, z0: number, z1: number, count: number): void {
    for (let i = 0; i < count; i++) {
      const z = z0 + ((z1 - z0) * i) / (count - 1), y = DECK_Y + 5.2;
      k.cyl(0.42, 0.55, y, WHITE, [x, y / 2, z], [0, 0, 0], 12);
      solidRound(world, this.group, x, z, 0.6, -2, y, true);
      for (const [dx, dz] of [[-9, -5.5], [-9, 5.5], [3.6, -5.5], [3.6, 5.5]]) {
        const X = THREE.MathUtils.clamp(x + dx, r.x0 + 1, r.x1 - 1);
        k.bar([x, y - 0.5, z], [X, r.y(X, z + dz) - 0.9, z + dz], 0.2, WHITE, 6);
      }
    }
  }

  /** Elevated departures road; drivable because its profile is registered as a deck */
  private deck(world: WorldQuery, k: PartKit, id: string, x: number, z0: number, z1: number, w: number): void {
    const [ax, az] = aptToWorld(x, z0), [bx, bz] = aptToWorld(x, z1);
    const len = z1 - z0, ramp = 48 / len;
    world.registerBridgeDeck({ id, name: 'Đường lên Ga đi', x1: ax, z1: az, x2: bx, z2: bz, width: w, deckHeight: APT.level + DECK_Y, ramp });
    const y = (z: number) => {
      const t = (z - z0) / len;
      return THREE.MathUtils.smoothstep(Math.min(t, 1 - t), 0, ramp) * (DECK_Y - 0.02) + 0.02;
    };
    const n = 60;
    this.mesh(gridSurface(1, n, (u, v) => { const X = x + (u - 0.5) * w, z = z0 + v * len; return { p: [X, y(z), z], uv: [X / 5, z / 5] }; }), this.asphalt);
    k.add(gridSurface(1, n, (u, v) => { const X = x + (u - 0.5) * (w + 0.6), z = z0 + v * len; return { p: [X, Math.max(-1, y(z) - 1.1), z], uv: [0, 0] }; }, true), 0x8e918f);
    for (const s of [-1, 1]) {
      const X = x + s * (w / 2 + 0.15);
      k.add(gridSurface(1, n, (u, v) => { const z = z0 + v * len; return { p: [X + s * 0.15, u ? y(z) + 0.62 : Math.max(-1, y(z) - 1.1), z], uv: [0, 0] }; }, s > 0), WHITE);
      k.add(gridSurface(1, n, (u, v) => { const z = z0 + v * len; return { p: [X - s * 0.15, u ? y(z) + 0.62 : y(z) - 0.1, z], uv: [0, 0] }; }, s < 0), CONC);
      k.add(gridSurface(1, n, (u, v) => { const z = z0 + v * len; return { p: [X + (u - 0.5) * 0.3, y(z) + 0.62, z], uv: [0, 0] }; }), WHITE);
      for (let i = 0; i < n; i++) k.bar([X, y(z0 + (i / n) * len) + 1.0, z0 + (i / n) * len], [X, y(z0 + ((i + 1) / n) * len) + 1.0, z0 + ((i + 1) / n) * len], 0.05, SILVER, 5);
    }
    for (let z = z0 + 24; z < z1 - 20; z += 18) {
      const h = y(z) - 1;
      if (h < 1.2) continue;
      for (const s of [-1, 1]) { k.cyl(0.55, 0.55, h, CONC, [x + s * (w / 2 - 1.2), h / 2, z], [0, 0, 0], 10); solidRound(world, this.group, x + s * (w / 2 - 1.2), z, 0.6, -2, h, true); }
      k.box(w - 0.6, 0.8, 1.2, CONC, [x, h - 0.1, z]);
    }
    const p = new PartKit();
    const strip = (cx: number, wd: number, a: number, b: number) => p.add(gridSurface(1, Math.max(1, Math.round((b - a) / 5)), (u, v) => {
      const z = a + v * (b - a);
      return { p: [cx + (u - 0.5) * wd, y(z) + 0.035, z], uv: [0, 0] };
    }), 0xd9dad5);
    strip(x - w / 2 + 0.45, 0.14, z0 + 2, z1 - 2);
    strip(x + w / 2 - 0.45, 0.14, z0 + 2, z1 - 2);
    for (let z = z0 + 4; z < z1 - 6; z += 9) { strip(x - w / 6, 0.14, z, z + 4); strip(x + w / 6, 0.14, z, z + 4); }
    for (let i = 0; i < 9; i++) strip(x - w / 2 + 1.2 + i * 1.2, 0.6, (z0 + z1) / 2 - 1.8, (z0 + z1) / 2 + 1.8);
    this.mesh(p.build(), this.paint, false);
  }

  private apron(): void {
    const x0 = -174, x1 = 0, z0 = -42, z1 = 668;
    const slab = canvasTexture(512, 512, (c) => {
      const rnd = seeded(5);
      for (let i = 0; i < 4; i++) {
        const v = 188 + rnd() * 16;
        c.fillStyle = `rgb(${v},${v - 1},${v - 7})`;
        c.fillRect((i % 2) * 256, (i >> 1) * 256, 256, 256);
      }
      for (let i = 0; i < 2600; i++) { c.fillStyle = rnd() > 0.5 ? 'rgba(255,255,255,0.07)' : 'rgba(50,48,44,0.08)'; c.fillRect(rnd() * 512, rnd() * 512, 1 + rnd() * 3, 1 + rnd() * 3); }
      for (let i = 0; i < 9; i++) {
        const x = 60 + rnd() * 390, y = 60 + rnd() * 390, r = 12 + rnd() * 34, g = c.createRadialGradient(x, y, 0, x, y, r);
        g.addColorStop(0, 'rgba(60,56,50,0.20)'); g.addColorStop(1, 'rgba(60,56,50,0)');
        c.fillStyle = g; c.fillRect(x - r, y - r, r * 2, r * 2);
      }
      c.strokeStyle = 'rgba(58,56,52,0.8)'; c.lineWidth = 3;
      for (const q of [0, 256, 512]) { c.beginPath(); c.moveTo(q, 0); c.lineTo(q, 512); c.moveTo(0, q); c.lineTo(512, q); c.stroke(); }
    });
    slab.anisotropy = quality.anisotropy;
    const mat = new THREE.MeshStandardMaterial({ map: slab, vertexColors: true, roughness: 0.88, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 });
    const nu = 24, nv = 96;
    const geo = gridSurface(nu, nv, (u, v) => { const x = x0 + u * (x1 - x0), z = z0 + v * (z1 - z0); return { p: [x, APRON_Y, z], uv: [x / 15, z / 15] }; });
    const col = new Float32Array((nu + 1) * (nv + 1) * 3);
    const rnd = seeded(9);
    for (let i = 0; i < col.length / 3; i++) { const v = 0.74 + rnd() * 0.16; col.set([v, v, v * 0.985], i * 3); }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.mesh(geo, mat, false);
    // Slab edge
    const e = new PartKit();
    e.box(0.4, 1.4, z1 - z0, CONC, [x0, APRON_Y - 0.7, (z0 + z1) / 2]).box(x1 - x0, 1.4, 0.4, CONC, [(x0 + x1) / 2, APRON_Y - 0.7, z0]).box(x1 - x0, 1.4, 0.4, CONC, [(x0 + x1) / 2, APRON_Y - 0.7, z1]);

    const p = new PartKit(), Y = APRON_Y + 0.03, YEL = 0xe8ab12, WHT = 0xe6e6e0, RED = 0xc02a20;
    const flat = (w: number, d: number, color: number, x: number, z: number, rot = 0, y = Y) => p.add(new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2), color, [x, y, z], [0, rot, 0]);
    // Head-of-stand road
    flat(11.4, z1 - z0 - 8, 0x3a3d40, -8.2, (z0 + z1) / 2, 0, APRON_Y + 0.015);
    for (const x of [-2.9, -13.5]) flat(0.16, z1 - z0 - 8, WHT, x, (z0 + z1) / 2);
    for (let z = z0 + 8; z < z1 - 8; z += 9) flat(0.14, 4, WHT, -8.2, z);
    // Taxilane
    const lane = -104;
    flat(0.7, z1 - z0 - 6, 0x22252a, lane, (z0 + z1) / 2, 0, APRON_Y + 0.015);
    flat(0.3, z1 - z0 - 6, YEL, lane, (z0 + z1) / 2);
    for (const s of STANDS) {
      const tail = s.x - s.spec.length, half = s.spec.span / 2 + 3;
      const from = s.x < -100 ? tail - 6 : lane + 14;
      flat(s.x + 4 - from, 0.62, 0x22252a, (s.x + 4 + from) / 2, s.z, 0, APRON_Y + 0.015);
      flat(s.x + 4 - from, 0.26, YEL, (s.x + 4 + from) / 2, s.z);
      if (s.x > -100) for (let i = 0; i < 9; i++) { // turn-in curve from the taxilane
        const a = (i / 9) * Math.PI / 2, b = ((i + 1) / 9) * Math.PI / 2, m = (a + b) / 2;
        flat(0.26, 2.5, YEL, lane + 14 - Math.cos(m) * 14, s.z - 14 + Math.sin(m) * 14, m);
      }
      const noseGear = s.x - s.spec.r * 2.84;
      flat(0.3, 3.2, YEL, noseGear, s.z);
      // Safety envelope
      const xa = tail - 3, xb = s.x + 3;
      for (const q of [-1, 1]) flat(xb - xa, 0.18, RED, (xa + xb) / 2, s.z + q * half);
      flat(0.18, half * 2, RED, xb, s.z);
      // Hatched equipment box
      for (let i = 0; i < 6; i++) flat(0.18, 4.6, RED, s.x - 2 - i * 1.5, s.z + half - 4.6, 0.6);
      flat(10.5, 0.16, WHT, s.x - 5.8, s.z + half - 7.2);
    }
    this.mesh(p.build(), this.paint, false);

    // Floodlight masts, lamp heads and their light on the ground
    const lk = new PartKit(), pk = new PartKit();
    for (const z of [73, 125, 176, 283, 345, 400, 446, 490, 539, 594, 650]) {
      GSE.floodMast(e, [-15.4, 0, z]);
      for (let i = 0; i < 5; i++) { const a = Math.PI * (0.6 + i * 0.2); lk.box(0.62, 0.46, 0.06, 0xffffff, [-15.4 + Math.cos(a) * 1.88, 27.3, z + Math.sin(a) * 1.88], [0, -a + Math.PI / 2, 0]); }
      pk.add(new THREE.PlaneGeometry(96, 92).rotateX(-Math.PI / 2), 0xffffff, [-46, APRON_Y + 0.05, z]);
    }
    // Lamps lining the drop-off roads and hall fronts
    for (const [x, a, b] of [[118.6, 30, 246], [114.5, 420, 660]] as const) for (let z = a; z <= b; z += 27) {
      e.cyl(0.07, 0.1, 6, 0x767f86, [x, DECK_Y + 3, z], [0, 0, 0], 6).box(2.2, 0.1, 0.3, 0x767f86, [x - 1, DECK_Y + 6, z]);
      lk.box(1.0, 0.05, 0.24, 0xffffff, [x - 1.5, DECK_Y + 5.93, z]);
    }
    this.mesh(e.build(), this.kitMat);
    this.mesh(lk.build(), this.lamp, false);
    const pool = new THREE.Mesh(pk.build(), this.pool);
    pool.name = 'ApronLightPools';
    pool.renderOrder = 2;
    this.pools = pool;
    this.group.add(pool);
  }

  /** Channel letters along the eaves, as on the real building */
  private signs(): THREE.MeshStandardMaterial {
    const rows: [string, string][] = [
      ['CẢNG HÀNG KHÔNG QUỐC TẾ ĐÀ NẴNG', '#2f6fae'], ['DA NANG INTERNATIONAL TERMINAL', '#2f6fae'],
      ['GA QUỐC TẾ  •  INTERNATIONAL TERMINAL T2', '#f2f5f7'], ['GA QUỐC NỘI  •  DOMESTIC TERMINAL T1', '#f2f5f7'],
    ];
    const tex = canvasTexture(2048, 512, (c) => {
      c.textBaseline = 'middle'; c.textAlign = 'center';
      rows.forEach(([t, col], i) => {
        c.font = '800 84px "Segoe UI", Arial, sans-serif';
        c.fillStyle = col;
        c.fillText(t, 1024, i * 128 + 68, 2020);
      });
    });
    tex.anisotropy = quality.anisotropy;
    const mat = new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: 0.1, alphaTest: 0.4, roughness: 0.5, side: THREE.DoubleSide });
    const put = (row: number, w: number, h: number, x: number, y: number, z: number, west: boolean) => {
      const g = new THREE.PlaneGeometry(w, h);
      const uv = g.attributes.uv as THREE.BufferAttribute;
      for (let i = 0; i < 4; i++) uv.setY(i, 1 - (row + 1 - uv.getY(i)) / 4);
      const m = this.mesh(g, mat, false);
      m.position.set(x, y, z);
      m.rotation.y = west ? -Math.PI / 2 : Math.PI / 2;
    };
    put(0, 78, 4.4, -8.4, 17.4, 258, true);
    put(1, 74, 4.4, -8.4, 17.4, 80, true);
    put(2, 74, 4.4, 124.6, T2_HALL.y(124, 171) + 2.3, 171.5, false);
    put(3, 70, 4.2, 116.6, T1_HALL.y(116, 516) + 2.0, 516, false);
    put(3, 56, 3.8, -4.4, 17.2, 518, true);
    return mat;
  }

  private jetBridge(world: WorldQuery, k: PartKit, s: Stand, face: number): void {
    const d = forwardDoor(s.spec);
    // Model -Z (nose) points to +x here, model -X (left side) to -z
    const doorX = s.x - s.spec.length / 2 - d.z, doorZ = s.z + d.x, sill = d.y + 0;
    const rx = -17.2, rz = s.z - s.spec.r - (s.id === 'B787' ? 22 : 15), top = 5.1;
    const tube = (a: P3, b: P3, w: number, h: number, col: number, glazed: boolean) => {
      const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], l = Math.hypot(dx, dy, dz);
      const rot: P3 = [0, Math.atan2(dx, dz), 0];
      const g = new THREE.BoxGeometry(w, h, l);
      const pitch = -Math.asin(dy / l);
      const c: P3 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 + h / 2, (a[2] + b[2]) / 2];
      const place = (q: THREE.BufferGeometry, color: number) => k.add(q.rotateX(pitch), color, c, rot);
      place(g, col);
      if (glazed) { place(new THREE.BoxGeometry(w + 0.06, h * 0.4, l * 0.94).translate(0, h * 0.08, 0), 0x18242d); }
      else for (let i = 0; i < l / 0.9; i++) place(new THREE.BoxGeometry(w + 0.1, h + 0.05, 0.09).translate(0, 0, -l / 2 + 0.45 + i * 0.9), SILVER);
      place(new THREE.BoxGeometry(w + 0.16, 0.14, l).translate(0, h / 2 + 0.05, 0), WHITE);
      place(new THREE.BoxGeometry(w + 0.12, 0.22, l).translate(0, -h / 2, 0), 0x6d767d);
    };
    // Fixed link over the head-of-stand road, on slim columns
    tube([face - 1, top, rz], [rx, top, rz], 3.2, 3.0, 0xcfd6da, true);
    for (const x of [-1.8, -14.4]) k.cyl(0.28, 0.28, top, WHITE, [x, top / 2, rz], [0, 0, 0], 10);
    k.cyl(2.3, 2.3, 3.4, WHITE, [rx, top + 1.6, rz], [0, 0, 0], 16).cyl(2.45, 2.45, 0.25, SILVER, [rx, top + 3.4, rz], [0, 0, 0], 16).cyl(0.7, 0.8, top, CONC, [rx, top / 2, rz], [0, 0, 0], 12);
    solidRound(world, this.group, rx, rz, 0.9, -2, top, true);
    // Telescoping tunnel to the cab
    const cab: P3 = [doorX, sill, doorZ - 3.6];
    const at = (f: number): P3 => [rx + (cab[0] - rx) * f, top + (sill - top) * f, rz + (cab[2] - rz) * f];
    tube(at(0.1), at(0.58), 3.1, 2.9, 0xe4e8ea, false);
    tube(at(0.5), at(0.97), 2.75, 2.6, 0xf0f2f3, false);
    // Sponsor-style colour panel
    const mid = at(0.34), yaw = Math.atan2(cab[0] - rx, cab[2] - rz);
    k.box(3.3, 1.3, 5.4, 0x1c6fb5, [mid[0], mid[1] + 1.55, mid[2]], [0, yaw, 0]);
    // Cab with bellows canopy
    k.soft(3.6, 3.1, 3.2, 0.12, WHITE, [cab[0], sill + 1.35, cab[2] + 0.6]).box(3.64, 0.8, 1.9, 0x18242d, [cab[0], sill + 1.8, cab[2] + 0.4]);
    k.box(3.3, 2.7, 1.4, 0x33373c, [doorX, sill + 1.3, doorZ - 0.85]).box(2.8, 0.12, 1.6, 0x55606a, [doorX, sill - 0.08, doorZ - 0.9]);
    // Drive column and wheels
    const dr = at(0.74);
    for (const q of [-1.7, 1.7]) k.box(0.34, dr[1] + 2.6, 0.34, 0x5a646c, [dr[0] + q * Math.cos(yaw), (dr[1] + 2.6) / 2 + 0.5, dr[2] - q * Math.sin(yaw)]);
    k.box(4.0, 0.4, 0.8, 0x5a646c, [dr[0], 0.95, dr[2]], [0, yaw, 0]);
    for (const q of [-1.1, 1.1]) k.cyl(0.55, 0.55, 0.5, 0x17191b, [dr[0] + q * Math.cos(yaw), 0.55 + APRON_Y, dr[2] - q * Math.sin(yaw)], [0, yaw, Math.PI / 2], 14);
    solidBox(world, this.group, dr[0], dr[2], 3, 1.4, -2, dr[1], true);
    // Service stair
    for (let i = 0; i < 10; i++) k.box(0.9, 0.06, 0.32, SILVER, [cab[0] - 2.5, 0.5 + (i * (sill - 0.5)) / 9, cab[2] - 2.6 + i * 0.32]);
    k.bar([cab[0] - 2.9, 1.3, cab[2] - 2.7], [cab[0] - 2.9, sill + 1, cab[2] + 0.4], 0.04, 0xf0b51e);
  }

  private aircraft(world: WorldQuery): void {
    const bk = new PartKit();
    const byType = new Map<string, Stand[]>();
    for (const s of STANDS) {
      if (s.bridge) this.jetBridge(world, bk, s, s.z > 380 ? 4 : 0);
      const key = s.id + s.livery;
      const l = byType.get(key);
      if (l) l.push(s);
      else byType.set(key, [s]);
      const c = s.x - s.spec.length / 2;
      solidBox(world, this.group, c, s.z, s.spec.length * 0.96, s.spec.r * 1.5, -2, s.spec.cy + s.spec.r);
      for (const q of [-1, 1]) solidRound(world, this.group, c + s.spec.length / 2 - s.spec.wingAt - s.spec.engineX * s.spec.sweep, s.z + q * s.spec.engineX, s.spec.engineR, -2, s.spec.engineR * 2.4, true);
    }
    this.mesh(bk.build(), this.kitMat);

    const m4 = (x: number, z: number, yaw: number, y = APRON_Y, sc = 1) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0)), new THREE.Vector3(sc, sc, sc));
    const E = -Math.PI / 2; // facing the terminal
    const far = quality.level === 'low' ? 110 : 165;
    for (const l of byType.values()) {
      const model = buildAirliner(l[0].spec, LIVERIES[l[0].livery]);
      scatterLod(this.group, 'ParkedAirliners', l.map((s) => m4(s.x - s.spec.length / 2, s.z, E)), [
        { parts: model.near, max: far, shadow: true },
        { parts: model.far, max: 6000, shadow: true },
      ], 60);
    }

    const sets: Record<string, THREE.Matrix4[]> = {};
    const put = (k: string, x: number, z: number, yaw: number) => (sets[k] ??= []).push(m4(x, z, yaw));
    const rnd = seeded(77);
    STANDS.forEach((s, i) => {
      const { spec: a } = s, X = (d: number) => s.x - d; // d metres behind the nose
      const wide = s.id === 'B787';
      if (s.bridge) put('tug', s.x + 2.6, s.z, -Math.PI / 2 + Math.PI);
      const hold = [a.wingAt - (wide ? 5 : 3.5), a.wingAt + a.chords[0] + (wide ? 5 : 4)];
      for (const [q, d] of hold.entries()) {
        if (wide || (i + q) % 3 !== 0) put('belt', X(d), s.z + a.r + 3.7, 0);
      }
      // Baggage train curving away from the hold
      const bz = s.z + a.r + 9.5, bx = X(hold[1]) - 3;
      put('tractor', bx + 5, bz + 1.2, E);
      for (let c = 0; c < 3; c++) put(wide ? 'uld' : 'cart', bx + 0.9 - c * (wide ? 4.6 : 3.9), bz + 1.2 + c * 0.25, E - 0.05 * c);
      if (i % 2 === 0) put('fuel', X(a.wingAt + a.chords[0] * 0.2 + a.span * 0.14), s.z + a.span * 0.33, E + 0.2);
      if (i % 3 !== 1) put('catering', X(a.length * 0.76), s.z + a.r + 4.6, 0);
      put('gpu', s.x - 1.5, s.z + 5.2, E + 0.5);
      if (!s.bridge) {
        put('stairs', X(a.r * 2.7), s.z - a.r - 2.9, Math.PI);
        put('bus', X(a.r * 2.7) + 2, s.z - a.r - 12, E);
      }
      const ex = X(a.wingAt + a.engineX * a.sweep - 5);
      for (const q of [-1, 1]) {
        put('cone', ex, s.z + q * a.engineX, 0);
        put('cone', X(a.wingAt + (a.span / 2) * a.sweep + 1), s.z + q * (a.span / 2 + 0.6), 0);
      }
      put('cone', X(a.length + 1.6), s.z, 0);
    });
    // Traffic on the head-of-stand road and parked rows between the terminals
    for (let i = 0; i < 9; i++) { const z = 20 + i * 70 + rnd() * 24; put(['bus', 'tractor', 'bus', 'fuel'][i % 4], i % 2 ? -5.6 : -10.9, z, i % 2 ? 0 : Math.PI); }
    for (let i = 0; i < 7; i++) put('uld', -20 - i * 2.8, 351, 0);
    for (let i = 0; i < 6; i++) put('cart', -42 - i * 2.4, 351, 0);
    for (let i = 0; i < 4; i++) put('stairs', -24 - i * 4.2, 366, 0);
    const models: Record<string, () => THREE.BufferGeometry> = {
      tug: GSE.pushbackTug, tractor: GSE.baggageTractor, cart: GSE.baggageCart, uld: GSE.uldDolly, belt: GSE.beltLoader, fuel: GSE.fuelTruck,
      catering: GSE.cateringTruck, stairs: GSE.passengerStairs, bus: GSE.apronBus, gpu: GSE.groundPower, cone: GSE.safetyCone,
    };
    const reach: Record<string, number> = { cone: 190, gpu: 280, cart: 320, tractor: 320, uld: 380 };
    for (const [k, mats] of Object.entries(sets)) {
      const max = (reach[k] ?? 420) * (quality.level === 'low' ? 0.6 : 1);
      const parts = [{ geo: models[k](), mat: this.kitMat }];
      scatterLod(this.group, `Apron_${k}`, mats, [{ parts, max: Math.min(max, 190), shadow: k !== 'cone' }, { parts, max: Math.max(max, 191) }], 170);
      if (k !== 'cone' && k !== 'cart' && k !== 'uld') for (const m of mats) {
        const p = new THREE.Vector3().setFromMatrixPosition(m);
        solidRound(world, this.group, p.x, p.z, 1.2, -2, 2.4, true);
      }
    }
  }

  update(night: number): void {
    this.glass.emissiveIntensity = 0.05 + night * 0.95;
    this.skylight.emissiveIntensity = night * 0.55;
    this.soffit.emissiveIntensity = 0.12 + night * 0.55;
    this.sign.emissiveIntensity = 0.12 + night * 1.6;
    this.lamp.emissiveIntensity = 0.1 + night * 5;
    this.pool.opacity = night * 0.3;
    if (this.pools) this.pools.visible = night > 0.03;
  }
}

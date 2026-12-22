import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { quality } from '../render/quality';
import { shrubGeometry, treeMaterial } from './streetTrees';

export interface PropSite {
  x: number;
  y: number;
  z: number;
  ry: number;
  s?: number;
  tint?: number;
  /** Index into the street-name atlas */
  name?: number;
}

const TINTED = 0xfe01fe;

/** One coloured part; the TINTED colour takes the per-instance tint */
function part(g: THREE.BufferGeometry, hex: number): THREE.BufferGeometry {
  const n = g.attributes.position.count, c = new THREE.Color(hex === TINTED ? 0xffffff : hex), col = new Float32Array(n * 3), t = new Float32Array(n).fill(hex === TINTED ? 1 : 0);
  for (let i = 0; i < n; i++) c.toArray(col, i * 3);
  const o = g.index ? g.toNonIndexed() : g;
  if (o !== g) {
    const m = o.attributes.position.count, c2 = new Float32Array(m * 3);
    for (let i = 0; i < m; i++) c.toArray(c2, i * 3);
    o.setAttribute('color', new THREE.BufferAttribute(c2, 3));
    o.setAttribute('aT', new THREE.BufferAttribute(new Float32Array(m).fill(hex === TINTED ? 1 : 0), 1));
  } else {
    o.setAttribute('color', new THREE.BufferAttribute(col, 3));
    o.setAttribute('aT', new THREE.BufferAttribute(t, 1));
  }
  o.deleteAttribute('uv');
  return o;
}
const box = (w: number, h: number, d: number, x: number, y: number, z: number, hex: number) => part(new THREE.BoxGeometry(w, h, d).translate(x, y, z), hex);
const cyl = (r0: number, r1: number, h: number, x: number, y: number, z: number, hex: number, n = 6, open = false) => part(new THREE.CylinderGeometry(r0, r1, h, n, 1, open).translate(x, y, z), hex);
/** Round bar between two points */
const bar = (a: number[], b: number[], r: number, hex: number, n = 5) => {
  const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), d = B.clone().sub(A);
  const g = new THREE.CylinderGeometry(r, r, d.length(), n, 1, true).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()));
  return part(g.translate((A.x + B.x) / 2, (A.y + B.y) / 2, (A.z + B.z) / 2), hex);
};
const join = (p: THREE.BufferGeometry[]) => mergeGeometries(p)!;

const STEEL = 0x8b9196, DARK = 0x24282b, STONE = 0x9b968c, WOOD = 0x6b452a;

const MODELS = {
  /** Curved davit lamp with LED head and pennant bracket; arm reaches along +Z */
  lamp: () => {
    const arm = [[0, 7.4, 0], [0, 8.35, 0.25], [0, 8.85, 0.95], [0, 9.0, 1.9]];
    return join([
      cyl(0.075, 0.12, 7.4, 0, 3.7, 0, 0x767d82, 6, true), cyl(0.2, 0.24, 0.55, 0, 0.27, 0, 0x5a6064, 8),
      ...arm.slice(1).map((p, i) => bar(arm[i], p, 0.055, 0x767d82)), box(0.3, 0.09, 0.95, 0, 8.98, 2.3, 0x3f4549),
    ]);
  },
  /** Spun-concrete distribution pole: crossarm, insulators, transformer drum, telecom boxes, cable coil */
  pole: () => join([
    cyl(0.1, 0.18, 9.2, 0, 4.6, 0, 0x8f8b82, 6, true), box(0.1, 0.12, 2.0, 0, 8.6, 0, 0x6e7174),
    ...[-0.85, 0, 0.85].map((z) => cyl(0.035, 0.055, 0.2, 0, 8.75, z, 0x6b2f1f, 5)), bar([0, 7.9, 0], [0, 8.55, 0.7], 0.02, 0x6e7174, 3), bar([0, 7.9, 0], [0, 8.55, -0.7], 0.02, 0x6e7174, 3),
    box(0.34, 0.5, 0.26, 0.05, 5.6, 0.26, 0x8d9396), box(0.26, 0.36, 0.2, 0, 4.7, 0.24, 0xb9b9b2), box(0.2, 0.26, 0.18, 0.18, 6.2, -0.1, DARK),
    part(new THREE.TorusGeometry(0.26, 0.05, 3, 9).rotateY(0.5).translate(0.06, 6.5, 0.24), 0x0e0e0f), bar([0, 7.45, 0], [0, 7.45, 2.4], 0.03, 0x6e7174, 4), box(0.18, 0.08, 0.6, 0, 7.45, 2.6, 0x4d5357),
  ]),
  transformer: () => join([box(1.5, 0.1, 0.9, 0, 3.6, 0, 0x6e7174), cyl(0.36, 0.36, 1.0, -0.2, 4.15, 0, 0x7f8a86, 10), cyl(0.05, 0.05, 0.3, -0.35, 4.8, 0, 0x6b2f1f, 5), cyl(0.05, 0.05, 0.3, -0.05, 4.8, 0, 0x6b2f1f, 5), box(0.4, 0.7, 0.3, 0.45, 2.2, 0, 0xa9adac)]),
  /** Overhead mast signal: arm reaches along +X over the lane, lenses face +Z */
  signal: () => join([
    cyl(0.09, 0.13, 6.1, 0, 3.05, 0, 0x6e7478, 7), cyl(0.2, 0.22, 0.35, 0, 0.17, 0, 0x565b5f, 7), bar([0, 5.9, 0], [-4.6, 6.2, 0], 0.06, 0x6e7478),
    ...[[-4.3, 6.15], [0.02, 3.4]].flatMap(([x, y]) => [box(0.36, 1.02, 0.24, x, y, 0.16, 0x17191b), box(0.52, 1.18, 0.03, x, y, 0.03, 0x1c1f21), box(0.36, 0.34, 0.24, x, y + 0.72, 0.16, 0x17191b)]),
    box(0.62, 0.36, 0.04, -2.4, 6.35, 0.04, 0x1c5bab),
  ]),
  /** Granite slab bench facing +Z */
  bench: () => join([box(1.7, 0.09, 0.48, 0, 0.45, 0, 0xb2aa9d), box(0.22, 0.41, 0.4, -0.6, 0.2, 0, STONE), box(0.22, 0.41, 0.4, 0.6, 0.2, 0, STONE), box(1.7, 0.4, 0.07, 0, 0.72, -0.21, 0xa79f92)]),
  bin: () => join([cyl(0.24, 0.2, 0.8, 0, 0.45, 0, 0x2c6b3d, 8), part(new THREE.SphereGeometry(0.25, 8, 3, 0, 6.29, 0, 1.57).translate(0, 0.85, 0), 0x255a34), box(0.26, 0.1, 0.03, 0, 0.88, 0.22, 0x0e120f)]),
  /** Riverside railing, one 3 m bay along X */
  rail: () => join([
    box(0.12, 1.08, 0.12, -1.5, 0.54, 0, 0xd4d1c8), box(0.17, 0.06, 0.17, -1.5, 1.1, 0, 0xc2beb4), bar([-1.5, 0.98, 0], [1.5, 0.98, 0], 0.04, 0xb9bdc0, 4),
    ...[0.2, 0.42, 0.64, 0.82].map((y) => bar([-1.5, y, 0], [1.5, y, 0], 0.016, 0xb9bdc0, 3)), bar([0, 0.12, 0], [0, 0.98, 0], 0.022, 0xb9bdc0, 4), box(3, 0.13, 0.26, 0, 0.065, 0, STONE),
  ]),
  /** Banh mi / drink cart: steel counter, glass case, painted fascia, fringed parasol */
  cart: () => join([
    box(1.5, 0.62, 0.72, 0, 0.72, 0, 0xb4babd), box(1.52, 0.36, 0.02, 0, 0.72, 0.37, TINTED), box(1.42, 0.03, 0.66, 0, 1.04, 0, 0xd5d9da),
    ...[[-0.72, 0.32], [0.72, 0.32], [-0.72, -0.32], [0.72, -0.32]].map(([x, z]) => box(0.035, 0.62, 0.035, x, 1.35, z, 0xc6cbcd)), box(1.5, 0.04, 0.7, 0, 1.68, 0, 0xc6cbcd), box(1.5, 0.24, 0.03, 0, 1.82, 0.34, TINTED),
    box(1.3, 0.03, 0.5, 0, 1.3, 0, 0x9fb0b5), ...[-0.45, -0.15, 0.15, 0.45].flatMap((x) => [box(0.22, 0.09, 0.3, x, 1.36, 0.05, 0xb87a35), box(0.2, 0.1, 0.24, x, 1.11, 0.05, x > 0 ? 0x4e7a2e : 0xa13b26)]),
    ...[-0.5, 0.5].map((x) => part(new THREE.CylinderGeometry(0.29, 0.29, 0.06, 10).rotateX(Math.PI / 2).translate(x, 0.29, 0.4), DARK)), bar([-0.75, 0.9, -0.2], [-1.2, 1.0, -0.2], 0.02, STEEL, 4),
    cyl(0.02, 0.02, 1.2, 0.2, 2.2, -0.2, STEEL, 4), part(new THREE.ConeGeometry(1.35, 0.42, 8, 1, true).translate(0.2, 2.75, -0.2), TINTED), cyl(1.35, 1.35, 0.14, 0.2, 2.48, -0.2, 0xece6d6, 8, true), cyl(0.13, 0.13, 0.3, -0.95, 0.15, 0.35, 0x2a63b0, 7),
  ]),
  /** Pavement cafe: low steel table and four moulded stools */
  cafe: () => {
    const p = [box(0.62, 0.035, 0.62, 0, 0.47, 0, 0xc4c9cf)];
    for (const [x, z] of [[-0.25, -0.25], [0.25, -0.25], [-0.25, 0.25], [0.25, 0.25]]) p.push(box(0.03, 0.45, 0.03, x, 0.225, z, STEEL));
    for (let i = 0; i < 4; i++) {
      const a = i * 1.5708 + 0.35, x = Math.cos(a) * 0.66, z = Math.sin(a) * 0.66;
      p.push(box(0.3, 0.05, 0.3, x, 0.29, z, TINTED), part(new THREE.CylinderGeometry(0.17, 0.22, 0.27, 4, 1, true).rotateY(0.785).translate(x, 0.135, z), TINTED));
    }
    p.push(cyl(0.035, 0.035, 0.13, 0.1, 0.55, 0.05, 0x5a3015, 5), cyl(0.035, 0.035, 0.13, -0.14, 0.55, -0.1, 0xb8c9c0, 5));
    return join(p);
  },
  parasol: () => join([
    cyl(0.025, 0.03, 2.4, 0, 1.2, 0, 0x3b4146, 5), cyl(0.25, 0.28, 0.09, 0, 0.045, 0, STONE, 8), part(new THREE.LatheGeometry([[0.02, 2.5], [0.62, 2.34], [1.25, 2.02], [1.27, 1.88]].map((q) => new THREE.Vector2(q[0], q[1])), 8), TINTED),
  ]),
  /** Bus stop: glazed shelter with route board, open to +Z */
  shelter: () => join([
    box(4.2, 0.12, 1.7, 0, 2.62, 0, 0x2f7d4f), box(4.0, 0.05, 1.5, 0, 2.53, 0, 0xd9dcdb), ...[-1.95, 0, 1.95].map((x) => box(0.09, 2.55, 0.09, x, 1.28, -0.7, 0x7c8488)), box(3.8, 1.5, 0.03, 0, 1.45, -0.7, 0x8fa9ae),
    box(2.8, 0.06, 0.42, -0.3, 0.48, -0.42, WOOD), box(0.08, 0.45, 0.35, -1.5, 0.23, -0.42, 0x7c8488), box(0.08, 0.45, 0.35, 0.9, 0.23, -0.42, 0x7c8488), box(0.09, 1.9, 1.3, 2.0, 1.35, 0, TINTED), box(4.2, 0.26, 0.05, 0, 2.72, 0.86, 0x1f5f3a),
  ]),
  /** Kerbside flag of the kind lining every avenue on public holidays */
  flag: () => join([
    bar([0, 0, 0], [0, 3.3, 0.55], 0.018, 0xd8d4c8, 4), box(0.012, 0.8, 1.15, 0, 2.6, 1.08, 0xc8171e),
    ...[0, 1, 2, 3, 4].map((i) => part(new THREE.ConeGeometry(0.055, 0.23, 3).scale(0.5, 1, 1).translate(0, 0.1, 0).rotateX((i * Math.PI * 2) / 5).translate(0, 2.6, 1.08), 0xf7d417)),
  ]),
  /** Raised stone tree pit with soil */
  pit: () => join([box(1.3, 0.12, 0.14, 0, 0.05, 0.58, STONE), box(1.3, 0.12, 0.14, 0, 0.05, -0.58, STONE), box(0.14, 0.12, 1.02, 0.58, 0.05, 0, STONE), box(0.14, 0.12, 1.02, -0.58, 0.05, 0, STONE), box(1.04, 0.05, 1.04, 0, 0.035, 0, 0x3a2b1c)]),
  planter: () => join([part(new THREE.LatheGeometry([[0.42, 0], [0.62, 0.3], [0.7, 0.58], [0.6, 0.6], [0.55, 0.5]].map((q) => new THREE.Vector2(q[0], q[1])), 10), 0xb0aa9e), cyl(0.56, 0.56, 0.02, 0, 0.5, 0, 0x33261a, 10)]),
  hedgeKerb: () => join([box(3, 0.22, 0.1, 0, 0.1, 0.45, STONE), box(3, 0.22, 0.1, 0, 0.1, -0.45, STONE), box(3, 0.1, 0.82, 0, 0.1, 0, 0x33261a)]),
  /** Double-armed esplanade lantern */
  lantern: () => join([
    cyl(0.055, 0.085, 4.2, 0, 2.1, 0, 0x23292c, 6), cyl(0.15, 0.2, 0.5, 0, 0.25, 0, 0x23292c, 8), bar([-0.55, 3.95, 0], [0.55, 3.95, 0], 0.03, 0x23292c, 4),
    ...[-0.55, 0.55].flatMap((x) => [part(new THREE.SphereGeometry(0.2, 8, 5).translate(x, 4.2, 0), 0xf6efdf), cyl(0.08, 0.12, 0.1, x, 4.0, 0, 0x23292c, 6)]),
  ]),
  /** Carrying-pole vendor's paired fruit baskets */
  baskets: () => join([-0.6, 0.6].flatMap((x) => [cyl(0.32, 0.2, 0.22, x, 0.11, 0, 0xa07a42, 9), part(new THREE.SphereGeometry(0.28, 7, 4, 0, 6.29, 0, 1.57).scale(1, 0.55, 1).translate(x, 0.2, 0), x < 0 ? 0xd88a1c : 0x7c9a2a), bar([x - 0.28, 0.22, 0], [x, 0.95, 0], 0.012, WOOD, 3), bar([x + 0.28, 0.22, 0], [x, 0.95, 0], 0.012, WOOD, 3)])),
  /** Plate support; the lettering is a separate textured layer */
  nameplate: () => join([cyl(0.035, 0.035, 2.9, 0, 1.45, 0, STEEL, 6), box(1.32, 0.37, 0.025, 0, 2.75, 0.045, 0xe8ecef)]),
};
type SolidProp = keyof typeof MODELS;
type LeafProp = 'hedge' | 'bougain' | 'shrub';
type LayerProp = 'lens' | 'plate';
export type PropName = SolidProp | LeafProp | LayerProp;

/** Draw range (m), instance cap and shadow casting at high quality */
const SPEC: Record<PropName, [number, number, boolean]> = {
  lamp: [420, 130, true], pole: [260, 110, true], transformer: [200, 24, true], signal: [240, 40, true], lens: [240, 40, false], bench: [110, 40, true], bin: [90, 26, false],
  rail: [260, 170, false], cart: [130, 26, true], cafe: [100, 60, false], parasol: [170, 46, true], shelter: [220, 10, true], flag: [150, 60, false], pit: [80, 60, false], planter: [120, 60, false],
  hedgeKerb: [110, 60, false], lantern: [240, 60, true], baskets: [70, 12, false], nameplate: [110, 40, false], plate: [110, 40, false], hedge: [110, 60, false], bougain: [130, 80, false], shrub: [110, 60, false],
};

const CELL = 80;

/**
 * Kerbside furniture for the whole city from a couple of dozen shared instanced meshes: sites are binned once, and as
 * the viewer moves the nearest ones of each kind are streamed into fixed-size buffers.
 */
export class StreetProps {
  private readonly bins = new Map<PropName, Map<number, PropSite[]>>();
  private readonly meshes = new Map<PropName, THREE.InstancedMesh>();
  private readonly last = new THREE.Vector3(1e9, 0, 0);
  private readonly names: string[] = [];
  private readonly nameIndex = new Map<string, number>();
  count = 0;

  constructor(private readonly group: THREE.Group) {}

  add(kind: PropName, s: PropSite): void {
    let b = this.bins.get(kind);
    if (!b) this.bins.set(kind, (b = new Map()));
    const k = Math.floor(s.x / CELL) * 4096 + Math.floor(s.z / CELL), l = b.get(k);
    if (l) l.push(s);
    else b.set(k, [s]);
    this.count++;
  }

  /** Slot in the street-name atlas, or -1 once it is full */
  nameSlot(name: string): number {
    const label = name.replace(/^Đường /, '');
    let i = this.nameIndex.get(label);
    if (i === undefined) {
      if (this.names.length >= 128) return -1;
      i = this.names.push(label) - 1;
      this.nameIndex.set(label, i);
    }
    return i;
  }

  build(): void {
    const k = quality.level === 'high' ? 1 : quality.level === 'medium' ? 0.75 : 0.5;
    const solid = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.68, metalness: 0.08, side: THREE.DoubleSide });
    solid.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aT;').replace('#include <color_vertex>', 'vColor = color;\n#ifdef USE_INSTANCING_COLOR\nvColor *= mix(vec3(1.0), instanceColor, aT);\n#endif');
    };
    const leaf = treeMaterial(0.6);
    for (const kind of this.bins.keys()) {
      const [, cap, shadow] = SPEC[kind];
      let geo: THREE.BufferGeometry, mat: THREE.Material;
      if (kind === 'hedge' || kind === 'bougain' || kind === 'shrub') {
        geo = kind === 'hedge' ? shrubGeometry('hedge', 3, 26, 3, 0.85, 0.8) : kind === 'bougain' ? shrubGeometry('bougain', 5, 12, 1.4, 0.95, 1.4) : shrubGeometry('lang', 8, 12, 1.5, 1.0, 1.5);
        mat = leaf;
      } else if (kind === 'lens') {
        [geo, mat] = lensLayer();
      } else if (kind === 'plate') {
        geo = new THREE.PlaneGeometry(1.26, 0.31).translate(0, 2.75, 0.06);
        mat = this.plateMaterial();
      } else {
        geo = MODELS[kind]();
        mat = solid;
      }
      const m = new THREE.InstancedMesh(geo, mat, Math.ceil(cap * k));
      if (mat === solid) m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(m.instanceMatrix.count * 3).fill(1), 3);
      if (kind === 'plate') geo.setAttribute('aN', new THREE.InstancedBufferAttribute(new Float32Array(m.instanceMatrix.count), 1));
      m.count = 0;
      m.castShadow = shadow && quality.level !== 'low';
      m.receiveShadow = true;
      m.frustumCulled = false;
      m.name = `Street_${kind}`;
      this.group.add(m);
      this.meshes.set(kind, m);
    }
  }

  private plateMaterial(): THREE.Material {
    const c = document.createElement('canvas');
    c.width = 1024;
    c.height = 1024;
    const x = c.getContext('2d')!;
    x.fillStyle = '#12499c';
    x.fillRect(0, 0, 1024, 1024);
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    x.fillStyle = '#fff';
    this.names.forEach((n, i) => {
      const cx = (i % 4) * 256 + 128, cy = Math.floor(i / 4) * 32;
      x.font = '600 10px Arial, sans-serif';
      x.fillText('ĐƯỜNG', cx, cy + 7);
      x.font = '700 18px Arial, sans-serif';
      x.fillText(n.toUpperCase(), cx, cy + 22, 240);
    });
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = quality.anisotropy;
    const m = new THREE.MeshStandardMaterial({ map: t, roughness: 0.45, side: THREE.DoubleSide });
    m.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aN;').replace('#include <uv_vertex>', 'vMapUv = vec2((mod(aN, 4.0) + uv.x) / 4.0, 1.0 - (floor(aN / 4.0) + 1.0 - uv.y) / 32.0);');
    };
    return m;
  }

  update(v: THREE.Vector3): void {
    if (Math.hypot(v.x - this.last.x, v.z - this.last.z) < 12) return;
    this.last.copy(v);
    const d = new THREE.Object3D(), c = new THREE.Color();
    for (const [kind, mesh] of this.meshes) {
      const bins = this.bins.get(kind)!, R = SPEC[kind][0] * (quality.level === 'low' ? 0.7 : 1), n = Math.ceil(R / CELL), gx = Math.floor(v.x / CELL), gz = Math.floor(v.z / CELL);
      const near: { s: PropSite; q: number }[] = [];
      for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) {
        const l = bins.get((gx + i) * 4096 + gz + j);
        if (l) for (const s of l) {
          const q = (s.x - v.x) ** 2 + (s.z - v.z) ** 2;
          if (q < R * R) near.push({ s, q });
        }
      }
      near.sort((a, b) => a.q - b.q);
      const m = Math.min(near.length, mesh.instanceMatrix.count), slot = mesh.geometry.attributes.aN as THREE.InstancedBufferAttribute | undefined;
      for (let i = 0; i < m; i++) {
        const { s } = near[i];
        d.position.set(s.x, s.y, s.z);
        d.rotation.set(0, s.ry, 0);
        d.scale.setScalar(s.s ?? 1);
        d.updateMatrix();
        mesh.setMatrixAt(i, d.matrix);
        if (mesh.instanceColor) mesh.setColorAt(i, c.setHex(s.tint ?? 0xffffff));
        if (slot) slot.setX(i, s.name ?? 0);
      }
      mesh.count = m;
      mesh.visible = m > 0;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      if (slot) slot.needsUpdate = true;
    }
  }
}

/** Lit signal lenses: self-luminous day and night */
function lensLayer(): [THREE.BufferGeometry, THREE.Material] {
  const p: THREE.BufferGeometry[] = [];
  for (const [x, y] of [[-4.3, 6.15], [0.02, 3.4]]) {
    for (const [dy, hex] of [[0.32, 0x2a0503], [0, 0x2a1a02], [-0.32, 0x08ff62]] as const) p.push(part(new THREE.CircleGeometry(0.125, 10).translate(x, y + dy, 0.29), hex));
    p.push(box(0.05, 0.2, 0.005, x - 0.05, y + 0.72, 0.285, 0x08ff62), box(0.05, 0.2, 0.005, x + 0.05, y + 0.72, 0.285, 0x08ff62));
  }
  return [join(p), new THREE.MeshBasicMaterial({ vertexColors: true })];
}

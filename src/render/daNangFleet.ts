import * as THREE from 'three';
import { mergeSurf, surf, SURF, loadFleetParts, type Surf } from './fleet';

/** Da Nang specific vehicles and boats modelled for this project (front / bow = -Z, waterline or road = 0) */

type Geo = THREE.BufferGeometry;
const box = (w: number, h: number, d: number, x: number, y: number, z: number, c: number, r = 0.55, m = 0, k: Surf = SURF.plain): Geo => surf(new THREE.BoxGeometry(w, h, d).translate(x, y, z), c, r, m, k);
const rod = (a: THREE.Vector3Tuple, b: THREE.Vector3Tuple, rad: number, c: number, r = 0.4, m = 0.2, seg = 6): Geo => {
  const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), d = B.clone().sub(A);
  const g = new THREE.CylinderGeometry(rad, rad, d.length(), seg, 1, true);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()));
  return surf(g.translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2), c, r, m);
};

/** Quad strip skin between equal-length rails; `flip` reverses the winding */
function skin(rails: THREE.Vector3[][], flip = false): Geo {
  const p: number[] = [];
  for (let i = 0; i + 1 < rails.length; i++) {
    for (let j = 0; j + 1 < rails[i].length; j++) {
      const [a, b, c, d] = [rails[i][j], rails[i + 1][j], rails[i + 1][j + 1], rails[i][j + 1]];
      for (const v of flip ? [a, c, b, a, d, c] : [a, b, c, a, c, d]) p.push(v.x, v.y, v.z);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.computeVertexNormals();
  return g;
}

interface HullSpec {
  len: number;
  beam: number;
  draft: number;
  free: number;
  bowRise: number;
  sternRise: number;
  /** 0 = pointed stern, 1 = full transom */
  transom: number;
  colors: { bottom: number; side: number; band: number; deck: number };
}

function hull(s: HullSpec): { geos: Geo[]; half: (z: number) => number; sheer: (z: number) => number } {
  const L = s.len / 2;
  const half = (z: number) => {
    const t = (z + L) / s.len; // 0 bow .. 1 stern
    const bow = Math.sin(Math.min(1, t / 0.42) * Math.PI * 0.5) ** 0.8;
    const st = t > 0.75 ? THREE.MathUtils.lerp(1, s.transom, ((t - 0.75) / 0.25) ** 1.6) : 1;
    return (s.beam / 2) * bow * st;
  };
  const sheer = (z: number) => {
    const t = (z + L) / s.len;
    return s.free + s.bowRise * Math.max(0, 1 - t / 0.4) ** 2 + s.sternRise * Math.max(0, (t - 0.65) / 0.35) ** 2;
  };
  const geos: Geo[] = [];
  const N = 22;
  for (const sg of [-1, 1]) {
    const rows: THREE.Vector3[][] = [[], [], [], [], [], []];
    for (let i = 0; i <= N; i++) {
      const t = i / N, z = -L + s.len * t, h = half(z), y = sheer(z);
      const rake = Math.max(0, 1 - t / 0.25) * s.len * 0.055;
      const lv: [number, number][] = [[0, -s.draft], [0.62, -s.draft * 0.8], [0.86, 0.05], [0.95, y * 0.55], [0.985, y - 0.3], [1, y]];
      lv.forEach(([f, yy], k) => rows[k].push(new THREE.Vector3(sg * h * f, yy, z + rake * (1 - (yy + s.draft) / (y + s.draft)))));
    }
    const fl = sg > 0;
    geos.push(surf(skin([rows[0], rows[1], rows[2]], fl), s.colors.bottom, 0.6));
    geos.push(surf(skin([rows[2], rows[3], rows[4]], fl), s.colors.side, 0.42));
    geos.push(surf(skin([rows[4], rows[5]], fl), s.colors.band, 0.4));
    // transom
    const last = rows.map((r) => r[N]);
    geos.push(surf(skin([last, last.map((v) => new THREE.Vector3(0, v.y, v.z))], !fl), s.colors.side, 0.45));
  }
  const l: THREE.Vector3[] = [], r: THREE.Vector3[] = [];
  for (let i = 0; i <= N; i++) {
    const z = -L + (s.len * i) / N;
    l.push(new THREE.Vector3(-half(z) * 0.98, sheer(z) - 0.12, z));
    r.push(new THREE.Vector3(half(z) * 0.98, sheer(z) - 0.12, z));
  }
  geos.push(surf(skin([l, r], true), s.colors.deck, 0.75));
  return { geos, half, sheer };
}

/** Painted boat eyes laid on the bow planking of any geometry */
export function boatEyes(target: Geo, z: number, y: number, size: number): Geo[] {
  const mesh = new THREE.Mesh(target, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  const ray = new THREE.Raycaster(), out: Geo[] = [];
  for (const s of [-1, 1]) {
    ray.set(new THREE.Vector3(s * 20, y, z), new THREE.Vector3(-s, 0, 0));
    const hit = ray.intersectObject(mesh)[0];
    if (!hit) continue;
    const n = hit.face!.normal.clone();
    if (n.x * s < 0) n.negate();
    const m = new THREE.Matrix4().lookAt(n, new THREE.Vector3(), new THREE.Vector3(0, 1, 0)).setPosition(hit.point.addScaledVector(n, 0.02));
    const disc = (rx: number, ry: number, c: number, o: number, dx = 0) => out.push(surf(new THREE.CircleGeometry(1, 18).scale(rx, ry, 1).translate(dx, 0, o).applyMatrix4(m), c, 0.45));
    disc(size * 1.12, size * 0.72, 0x111111, 0);
    disc(size, size * 0.6, 0xf6f4ee, 0.012);
    disc(size * 0.36, size * 0.42, 0x0d0d0d, 0.024, s * size * 0.12);
    disc(size * 0.1, size * 0.1, 0xffffff, 0.034, s * size * 0.02);
  }
  return out;
}

/** Curved tile roof with upswept corners */
function eaveRoof(w: number, d: number, y: number, z: number, rise: number, lift: number, c: number): Geo[] {
  const NX = 10, NZ = 12, rails: THREE.Vector3[][] = [];
  for (let i = 0; i <= NX; i++) {
    const u = (i / NX) * 2 - 1, r: THREE.Vector3[] = [];
    for (let j = 0; j <= NZ; j++) {
      const v = (j / NZ) * 2 - 1;
      r.push(new THREE.Vector3((u * w) / 2, y + rise * (1 - Math.abs(u)) ** 1.35 + lift * Math.abs(u) ** 3 * Math.abs(v) ** 5, z + (v * d) / 2));
    }
    rails.push(r);
  }
  const top = skin(rails, true), under = skin(rails.map((r) => r.map((p) => p.clone().setY(p.y - 0.12))), false);
  const out = [surf(top, c, 0.45), surf(under, 0x7c2b1f, 0.7)];
  out.push(box(0.22, 0.26, d * 0.98, 0, y + rise + 0.08, z, 0xd8a53a, 0.4, 0.4));
  for (const s of [-1, 1]) out.push(box(0.1, 0.14, d * 0.9, (s * w) / 2, y - 0.02, z, 0xffffff, 0.3, 0, SURF.neon));
  return out;
}

/** Han River dinner-cruise boat: two decks, tiled roof, dragon prow and tail, LED outlines, lanterns */
export async function buildDragonCruise(variant: number): Promise<[Geo, Geo]> {
  const head = await loadFleetParts('./models/boats/dragon_head.glb');
  const v = [
    { side: 0xf3f1ea, band: 0xb3261e, roof: 0xb8422c, bottom: 0x7a2320 },
    { side: 0x1f5c4a, band: 0xd9a83a, roof: 0xc98f2c, bottom: 0x5b2420 },
    { side: 0xb3261e, band: 0xe0b040, roof: 0x2d6b4f, bottom: 0x2b2b2e },
  ][variant % 3];
  const L = 25, B = 6.4;
  const h = hull({ len: L, beam: B, draft: 0.9, free: 1.35, bowRise: 1.25, sternRise: 0.7, transom: 0.72, colors: { bottom: v.bottom, side: v.side, band: v.band, deck: 0x8a5a34 } });
  const lo: Geo[] = [...h.geos], hi: Geo[] = [];
  const dz = 1.6, W = B * 0.84, D = 16.5;
  const y0 = 1.25, y1 = 3.55, y2 = 6.05;
  // lower saloon
  lo.push(box(W, 0.75, D, 0, y0 + 0.37, dz, 0xf0ede4, 0.5));
  lo.push(box(W - 0.14, 1.2, D - 0.16, 0, y0 + 1.3, dz, 0x1a2329, 0.08, 0, SURF.lamp));
  lo.push(box(W + 0.7, 0.2, D + 1.5, 0, y1 - 0.1, dz + 0.1, 0xf0ede4, 0.5));
  for (const s of [-1, 1]) {
    lo.push(box(0.09, 0.12, D + 1.5, s * (W / 2 + 0.37), y1 - 0.1, dz + 0.1, 0xffffff, 0.3, 0, SURF.neon));
    for (let i = 0; i <= 9; i++) hi.push(box(0.16, 1.35, 0.16, s * (W / 2 - 0.04), y0 + 1.35, dz - D / 2 + 0.1 + (i * (D - 0.2)) / 9, v.band, 0.5));
  }
  // upper deck: posts, rail, tables, lanterns
  const UD = D - 1.4;
  for (const s of [-1, 1]) {
    for (let i = 0; i <= 6; i++) {
      const z = dz - UD / 2 + (i * UD) / 6;
      lo.push(box(0.16, y2 - y1, 0.16, s * (W / 2 - 0.1), (y1 + y2) / 2, z, v.band, 0.5));
      hi.push(surf(new THREE.SphereGeometry(0.2, 8, 6).scale(1, 1.15, 1).translate(s * (W / 2 - 0.45), y2 - 0.5, z + (i < 6 ? UD / 12 : -0.4)), 0xd8261c, 0.5, 0, SURF.lamp));
    }
    hi.push(box(0.07, 0.07, UD, s * (W / 2 + 0.12), y1 + 1.02, dz, 0xe4c26a, 0.3, 0.6), box(0.04, 0.04, UD, s * (W / 2 + 0.12), y1 + 0.55, dz, 0xe4c26a, 0.3, 0.6));
    for (let i = 0; i <= 20; i++) hi.push(box(0.045, 1.0, 0.045, s * (W / 2 + 0.12), y1 + 0.5, dz - UD / 2 + (i * UD) / 20, 0xf4f1e8, 0.4));
    for (let i = 0; i < 6; i++) {
      const z = dz - UD / 2 + 1.4 + i * 2.4;
      hi.push(box(1.5, 0.06, 0.8, s * 1.35, y1 + 0.74, z, 0xf4f1e8, 0.5), box(0.12, 0.74, 0.12, s * 1.35, y1 + 0.37, z, 0x3a2a20));
      for (const q of [-1, 1]) hi.push(box(1.3, 0.45, 0.4, s * 1.35, y1 + 0.24, z + q * 0.72, 0x9c3a24, 0.7));
    }
  }
  lo.push(...eaveRoof(W + 1.5, UD + 1.8, y2, dz, 1.15, 0.75, v.roof));
  // wheelhouse on the foredeck
  const wz = dz - D / 2 - 1.1;
  lo.push(box(2.6, 1.15, 1.9, 0, 2.0, wz, 0xf0ede4, 0.5), box(2.5, 0.85, 1.8, 0, 2.95, wz, 0x1a2329, 0.07, 0, SURF.glass), box(3.0, 0.14, 2.3, 0, 3.45, wz, v.band, 0.45));
  // dragon prow and tail
  const neck = (g: Geo) => g.clone().rotateX(0.48).scale(1.05, 1.05, 1.05).translate(0, 4.5, -L / 2 + 0.75);
  const stalk = (seg: number) => {
    const c = new THREE.CatmullRomCurve3([new THREE.Vector3(0, 1.6, -L / 2 + 3.2), new THREE.Vector3(0, 2.4, -L / 2 + 1.4), new THREE.Vector3(0, 3.5, -L / 2 + 0.8), new THREE.Vector3(0, 4.45, -L / 2 + 0.3)]);
    return surf(new THREE.TubeGeometry(c, seg, 0.55, seg > 6 ? 10 : 5), 0xdba23a, 0.36, 0.6);
  };
  const tail = (seg: number) => {
    const c = new THREE.CatmullRomCurve3([new THREE.Vector3(0, 1.5, L / 2 - 1.5), new THREE.Vector3(0, 2.6, L / 2 + 0.2), new THREE.Vector3(0, 4.3, L / 2 + 0.5), new THREE.Vector3(0, 5.3, L / 2 - 0.4)]);
    const g = new THREE.TubeGeometry(c, seg, 0.42, seg > 6 ? 8 : 4), p = g.attributes.position as THREE.BufferAttribute;
    const q = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) {
      const t = Math.floor(i / ((seg > 6 ? 8 : 4) + 1)) / seg;
      c.getPoint(t, q);
      const k = 1 - t * 0.82;
      p.setXYZ(i, q.x + (p.getX(i) - q.x) * k, q.y + (p.getY(i) - q.y) * k, q.z + (p.getZ(i) - q.z) * k);
    }
    return surf(g, 0xdba23a, 0.36, 0.6);
  };
  const fins: Geo[] = [];
  for (let i = 0; i < 5; i++) fins.push(surf(new THREE.ConeGeometry(0.2, 0.8, 4).scale(0.35, 1, 1).rotateX(0.7 + i * 0.12).translate(0, 5.2 + i * 0.25 - Math.abs(i - 2) * 0.12, L / 2 - 0.5 - i * 0.12), 0xc8321f, 0.5));
  hi.push(neck(head.get('LOD0')!), stalk(12), tail(14), ...fins);
  const near = mergeSurf([...lo.map((g) => g.clone()), ...hi]);
  return [near, mergeSurf([...lo, neck(head.get('LOD1')!), stalk(4), tail(5)])];
}

/** Blue wooden offshore boat with painted eyes; optional rows of squid lamps */
export async function buildFishingBoat(): Promise<[Geo, Geo]> {
  const p = await loadFleetParts('./models/boats/fishing_trawler.glb');
  const hi = p.get('LOD0')!, lo = p.get('LOD1')!;
  const eyes = boatEyes(hi, -4.15, 1.62, 0.36);
  const lamps: Geo[] = [];
  for (const s of [-1, 1]) for (let i = 0; i < 5; i++) lamps.push(surf(new THREE.SphereGeometry(0.11, 7, 5).translate(s * 1.0, 3.42, -3.0 + i * 0.6), 0xf4f1e4, 0.2, 0, SURF.lamp));
  // the model stands on its keel: sink it to the painted waterline
  return [mergeSurf([hi, ...eyes, ...lamps]), mergeSurf([lo, ...eyes.map((e) => e.clone())])].map((g) => g.translate(0, -0.62, 0)) as [Geo, Geo];
}

/** Woven bamboo coracle (thúng chai): tarred outside, bamboo rim, thwart, paddle */
export function buildBasketBoat(): [Geo, Geo] {
  const mk = (seg: number, detail: boolean): Geo => {
    const lathe = (pts: number[][], c: number, r: number) => surf(new THREE.LatheGeometry(pts.map(([x, y]) => new THREE.Vector2(x, y)), seg), c, r);
    const g = [
      lathe([[0, -0.28], [0.55, -0.24], [0.86, -0.04], [0.99, 0.2]], 0x2a211a, 0.5),
      lathe([[0.99, 0.2], [1.03, 0.42]], 0x1f5fa6, 0.5),
      lathe([[1.0, 0.42], [0.95, 0.2], [0.82, -0.02], [0.5, -0.2], [0, -0.23]], 0xa67b42, 0.85),
      surf(new THREE.TorusGeometry(1.02, 0.045, detail ? 6 : 4, seg).rotateX(Math.PI / 2).translate(0, 0.43, 0), 0xb98a4c, 0.7),
    ];
    if (detail) {
      for (let i = 0; i < 28; i++) {
        const a = (i / 28) * Math.PI * 2;
        g.push(surf(new THREE.BoxGeometry(0.03, 0.1, 0.12).rotateY(-a).translate(Math.cos(a) * 1.03, 0.43, Math.sin(a) * 1.03), 0x5a3d20, 0.8));
      }
      for (let i = 0; i < 7; i++) g.push(box(0.05, 0.02, 1.9 * Math.sqrt(0.3 - ((i - 3) * 0.15) ** 2), (i - 3) * 0.15, -0.165, 0, 0xc79d5c, 0.85));
      g.push(box(1.7, 0.045, 0.26, 0, 0.2, 0.2, 0x8a5e34, 0.75));
      g.push(rod([-0.9, 0.5, -0.3], [0.95, 0.52, -0.05], 0.022, 0xb48a52), box(0.42, 0.03, 0.16, -1.05, 0.5, -0.32, 0x9a7040, 0.7));
      g.push(surf(new THREE.SphereGeometry(0.2, 9, 7).scale(1, 0.75, 1).translate(0.3, -0.02, -0.35), 0x2c7a6b, 0.9));
    }
    return mergeSurf(g);
  };
  // rides high: the woven floor must clear the water plane
  return [mk(28, true).translate(0, 0.3, 0), mk(14, false).translate(0, 0.3, 0)];
}

function wheelGeo(r: number, w: number, x: number, z: number, seg: number, hub = 0xb9bcc0): Geo[] {
  return [
    surf(new THREE.CylinderGeometry(r, r, w, seg).rotateZ(Math.PI / 2).translate(x, r, z), 0x19191a, 0.85),
    surf(new THREE.CylinderGeometry(r * 0.56, r * 0.56, w + 0.03, seg).rotateZ(Math.PI / 2).translate(x, r, z), hub, 0.35, 0.5),
  ];
}

/** 10.5 m city bus: paint = instance colour, dark glazing band, destination lamps */
export function buildBus(): [Geo, Geo] {
  const mk = (hi: boolean): Geo => {
    const L = 10.5, W = 2.46, H = 3.05, g: Geo[] = [];
    const sec = (w: number, y: number, x = 0.12) => [[-w / 2 + x, y], [w / 2 - x, y]];
    void sec;
    const shell = new THREE.Shape();
    const r = 0.22, w = W / 2;
    shell.moveTo(-w, 0.34).lineTo(-w, H - r).quadraticCurveTo(-w, H, -w + r, H).lineTo(w - r, H).quadraticCurveTo(w, H, w, H - r).lineTo(w, 0.34).lineTo(-w, 0.34);
    g.push(surf(new THREE.ExtrudeGeometry(shell, { depth: L - 0.3, bevelEnabled: true, bevelSize: 0.0, bevelThickness: 0.15, bevelSegments: hi ? 3 : 1, curveSegments: hi ? 5 : 2 }).translate(0, 0, -L / 2 + 0.15), 0xffffff, 0.28, 0.1, SURF.paint));
    g.push(box(W + 0.012, 0.5, L - 0.2, 0, 0.62, 0, 0xf4f4f2, 0.35));
    g.push(box(W + 0.02, 1.02, L - 0.9, 0, 1.95, 0.1, 0x11181c, 0.06, 0, SURF.lamp));
    g.push(box(W - 0.2, 1.35, 0.06, 0, 1.92, -L / 2 - 0.0, 0x11181c, 0.05, 0, SURF.glass), box(W - 0.5, 0.8, 0.06, 0, 2.0, L / 2, 0x11181c, 0.06, 0, SURF.glass));
    g.push(box(1.5, 0.22, 0.05, 0, 2.74, -L / 2 - 0.02, 0xffb648, 0.4, 0, SURF.lamp));
    for (const s of [-1, 1]) {
      g.push(box(0.34, 0.2, 0.06, s * 0.92, 0.92, -L / 2 - 0.01, 0xdfe4ea, 0.1, 0.2, SURF.head), box(0.16, 0.42, 0.06, s * 1.08, 1.05, L / 2 + 0.01, 0xa01410, 0.15, 0, SURF.tail));
      if (hi) for (let i = 0; i < 8; i++) g.push(box(0.03, 1.02, 0.07, s * (W / 2 + 0.004), 1.95, -L / 2 + 1.2 + i * 1.16, 0x2a3034, 0.5));
      if (hi) g.push(box(0.12, 0.42, 0.18, s * 1.4, 2.25, -L / 2 - 0.12, 0x17191b, 0.5));
      for (const z of [-L / 2 + 2.1, L / 2 - 2.6]) {
        g.push(surf(new THREE.CylinderGeometry(0.58, 0.58, 0.1, hi ? 18 : 10).rotateZ(Math.PI / 2).translate(s * (W / 2 - 0.035), 0.5, z), 0x101112, 0.9));
        g.push(...wheelGeo(0.49, 0.28, s * (W / 2 - 0.12), z, hi ? 18 : 9));
      }
    }
    if (hi) g.push(box(0.03, 2.1, 1.15, W / 2 + 0.01, 1.42, -L / 2 + 0.85, 0x151c20, 0.08, 0, SURF.glass), box(0.03, 2.1, 1.25, W / 2 + 0.01, 1.42, 0.6, 0x151c20, 0.08, 0, SURF.glass), box(1.7, 0.22, 2.4, 0, H + 0.1, 1.2, 0xe9e9e6, 0.5));
    return mergeSurf(g);
  };
  return [mk(true), mk(false)];
}

/** Xích lô: passenger seat and canopy ahead of the rider, two front wheels, one behind */
export const CYCLO_SEAT = { hip: [0.98, 0.72], lean: 0.12, hand: [0.24, 1.02, 0.2], foot: [0.1, 0.42, 0.42] } as const;
export function buildCyclo(): [Geo, Geo] {
  const mk = (hi: boolean): Geo => {
    const g: Geo[] = [], steel = 0xc8ccd0, seg = hi ? 26 : 10;
    const wheel = (x: number, z: number) => {
      const r = 0.33;
      g.push(surf(new THREE.TorusGeometry(r - 0.02, 0.022, hi ? 6 : 4, seg).rotateY(Math.PI / 2).translate(x, r, z), 0x1b1b1c, 0.85));
      g.push(surf(new THREE.TorusGeometry(r - 0.055, 0.012, 4, seg).rotateY(Math.PI / 2).translate(x, r, z), steel, 0.25, 0.9));
      for (let i = 0; i < (hi ? 9 : 3); i++) {
        const a = (i / (hi ? 9 : 3)) * Math.PI;
        g.push(rod([x, r + Math.sin(a) * 0.27, z + Math.cos(a) * 0.27], [x, r - Math.sin(a) * 0.27, z - Math.cos(a) * 0.27], hi ? 0.004 : 0.008, steel, 0.3, 0.9, 3));
      }
    };
    wheel(-0.46, -0.52);
    wheel(0.46, -0.52);
    wheel(0, 0.98);
    const blue = 0x1d5fa6;
    g.push(rod([-0.46, 0.33, -0.52], [0.46, 0.33, -0.52], 0.02, blue), rod([0, 0.33, 0.98], [0, 0.36, -0.1], 0.024, blue), rod([0, 0.36, 0.3], [0, 0.86, 0.72], 0.024, blue), rod([0, 0.33, 0.98], [0, 0.82, 0.7], 0.018, blue));
    g.push(box(0.26, 0.07, 0.28, 0, 0.9, 0.74, 0x2a1d16, 0.6), rod([-0.3, 1.0, 0.16], [0.3, 1.0, 0.16], 0.016, steel, 0.25, 0.9));
    g.push(surf(new THREE.CylinderGeometry(0.1, 0.1, 0.02, 12).rotateZ(Math.PI / 2).translate(0.05, 0.38, 0.32), steel, 0.3, 0.9));
    // passenger tub
    g.push(box(0.78, 0.1, 0.62, 0, 0.55, -0.42, 0xa8261f, 0.6), box(0.78, 0.62, 0.1, 0, 0.88, -0.08, 0xa8261f, 0.6), box(0.7, 0.04, 0.42, 0, 0.27, -0.95, 0x8d6a42, 0.7));
    for (const s of [-1, 1]) g.push(rod([s * 0.4, 0.55, -0.74], [s * 0.36, 0.28, -1.14], 0.016, steel, 0.25, 0.9), box(0.05, 0.05, 0.62, s * 0.42, 0.83, -0.42, steel, 0.25, 0.8), rod([s * 0.42, 0.55, -0.72], [s * 0.42, 0.83, -0.72], 0.016, steel, 0.25, 0.9));
    // folding canopy
    const rails: THREE.Vector3[][] = [];
    for (const x of [-0.45, 0.45]) {
      const r: THREE.Vector3[] = [];
      for (let i = 0; i <= 8; i++) {
        const a = -0.15 + (i / 8) * 1.9;
        r.push(new THREE.Vector3(x, 0.98 + Math.sin(a) * 0.72, -0.24 + Math.cos(a) * 0.34 - (i / 8) * 0.34));
      }
      rails.push(r);
    }
    g.push(surf(skin(rails), 0x1f5a8f, 0.7), surf(skin(rails, true), 0xb9502f, 0.8));
    return mergeSurf(g);
  };
  return [mk(true), mk(false)];
}

/** Roof light box; tinted per taxi firm */
export function buildTaxiSign(): Geo {
  return mergeSurf([box(0.5, 0.03, 0.17, 0, 0.015, 0, 0x16181a), box(0.46, 0.13, 0.13, 0, 0.095, 0, 0xffffff, 0.3, 0, SURF.neon)]);
}

/** Alloy wheel faces for cars whose simplified tyres are plain; wheel centres are read off the contact patches */
export function addAlloys(g: Geo, r: number, spokes: boolean): Geo {
  const p = g.attributes.position;
  let x = 0;
  const z: [number, number][] = [[0, 0], [0, 0]];
  for (let i = 0; i < p.count; i++) {
    if (p.getY(i) > 0.16) continue;
    x = Math.max(x, Math.abs(p.getX(i)));
    const k = z[p.getZ(i) < 0 ? 0 : 1];
    k[0] += p.getZ(i);
    k[1]++;
  }
  const out: Geo[] = [g];
  for (const [sum, n] of z) {
    if (!n) continue;
    for (const s of [-1, 1]) {
      const put = (q: THREE.BufferGeometry, o: number, c: number, rough: number, m: number) => out.push(surf(q.rotateY((s * Math.PI) / 2).translate(s * (x + o), r, sum / n), c, rough, m));
      put(new THREE.CircleGeometry(r * 0.66, spokes ? 20 : 8), 0.016, 0xb4b8bd, 0.3, 0.6);
      if (spokes) for (let i = 0; i < 5; i++) put(new THREE.CircleGeometry(r * 0.17, 3).scale(1, 1.5, 1).rotateZ(-Math.PI / 6).translate(0, r * 0.4, 0).rotateZ((i / 5) * Math.PI * 2), 0.021, 0x141516, 0.8, 0);
    }
  }
  return mergeSurf(out);
}

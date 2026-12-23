import { fadeBeforePlayer } from '../render/chaseFade';
import * as THREE from 'three';
import { Assets } from '../render/Assets';
import { quality } from '../render/quality';
import { sharedUniforms } from '../render/shaderPatches';

/**
 * Procedural Da Nang trees. The branch growth (sectioned limbs, gnarliness scaled by radius, tropism force,
 * stratified child placement, crossed leaf cards with rounded normals) is a TypeScript port of
 * dgreenheck/ez-tree `src/lib/tree.js` (MIT, (c) Daniel Greenheck), extended with whorled tiers, leaf rosettes,
 * crown-shaped normals/occlusion and per-species habits. One generator feeds both the near geometry and the
 * impostor atlas baked by scripts/bake_vegetation.
 */

export const SPECIES = ['bang', 'phuong', 'banglang', 'xacu', 'jungle', 'banana', 'coconut', 'royal'] as const;
export type SpeciesName = (typeof SPECIES)[number];

/** Half-extent in metres of the square impostor frame, whose bottom edge is the ground */
export const IMPOSTOR_HALF: Record<SpeciesName, number> = {
  bang: 6.0, phuong: 7.2, banglang: 4.4, xacu: 7.2, jungle: 9.4, banana: 2.5, coconut: 7.2, royal: 6.4,
};

/** Leaf atlas tiles [u, v, w, h] in 1/4 units, v measured from the top */
const TILE = {
  bangTop: [0, 0, 1, 1], bangTop2: [1, 0, 1, 1], bangSide: [2, 0, 1, 1],
  phuong: [0, 1, 1, 1], phuong2: [1, 1, 1, 1], flame: [2, 1, 1, 1],
  lang: [0, 2, 1, 1], langFlower: [1, 2, 1, 1], bougain: [2, 2, 1, 1],
  xacu: [0, 3, 1, 1], xacu2: [1, 3, 1, 1], hedge: [2, 3, 1, 1],
  frond: [3, 0, 1, 2], bananaLeaf: [3, 2, 1, 2],
} as const;
export type TileName = keyof typeof TILE;

export function tileUv(t: TileName, u: number, v: number): [number, number] {
  const [x, y, w, h] = TILE[t];
  return [(x + (0.015 + u * 0.97) * w) / 4, 1 - (y + h - (0.012 + v * 0.976) * h) / 4];
}

interface Level {
  len: number;
  /** Radius relative to the parent at the attachment point (metres for the trunk) */
  r: number;
  sections: number;
  segs: number;
  gnarl: number;
  taper: number;
  children: number;
  angle: number;
  start: number;
  force: number;
}

interface Habit {
  seed: number;
  levels: Level[];
  whorls?: { t: number; n: number; len: number }[];
  leaves: { count: number; start: number; size: number; mode: 'spray' | 'rosette'; tiles: TileName[]; droop: number; cross: number };
  flower?: { tile: TileName; chance: number; size: number; above: number };
  crown: { y: number; low: number; flat: number };
}

const HABITS: Record<'bang' | 'phuong' | 'banglang' | 'xacu' | 'jungle', Habit> = {
  // Indian almond: straight trunk with flat pagoda-like tiers of leaf rosettes
  bang: {
    seed: 11,
    levels: [
      { len: 8.4, r: 0.21, sections: 7, segs: 7, gnarl: 0.012, taper: 0.8, children: 0, angle: 0, start: 0, force: 0.003 },
      { len: 4.1, r: 0.5, sections: 3, segs: 4, gnarl: 0.05, taper: 0.7, children: 5, angle: 82, start: 0, force: 0.0012 },
      { len: 1.5, r: 0.6, sections: 1, segs: 3, gnarl: 0.05, taper: 0.8, children: 0, angle: 48, start: 0.25, force: 0.001 },
    ],
    whorls: [{ t: 0.42, n: 6, len: 1 }, { t: 0.55, n: 6, len: 0.92 }, { t: 0.66, n: 5, len: 0.76 }, { t: 0.82, n: 5, len: 0.55 }, { t: 0.97, n: 4, len: 0.32 }],
    leaves: { count: 2, start: 0.35, size: 1.02, mode: 'rosette', tiles: ['bangTop', 'bangTop2', 'bangTop', 'bangSide'], droop: 0, cross: 0.15 },
    crown: { y: 4.4, low: 2.4, flat: 0.6 },
  },
  // Royal poinciana: low fork, wide flat umbrella, scarlet on top
  phuong: {
    seed: 23,
    levels: [
      { len: 3.5, r: 0.28, sections: 3, segs: 8, gnarl: 0.05, taper: 0.25, children: 6, angle: 0, start: 0, force: 0 },
      { len: 4.3, r: 0.6, sections: 4, segs: 5, gnarl: 0.07, taper: 0.62, children: 4, angle: 42, start: 0.76, force: 0 },
      { len: 2.5, r: 0.62, sections: 2, segs: 3, gnarl: 0.09, taper: 0.7, children: 4, angle: 42, start: 0.35, force: 0.0022 },
      { len: 1.2, r: 0.6, sections: 1, segs: 3, gnarl: 0.09, taper: 0.9, children: 0, angle: 46, start: 0.3, force: 0.002 },
    ],
    leaves: { count: 1, start: 0.35, size: 1.6, mode: 'spray', tiles: ['phuong', 'phuong2'], droop: -0.05, cross: 0.1 },
    flower: { tile: 'flame', chance: 0.8, size: 1.25, above: 0.42 },
    crown: { y: 5.2, low: 2.6, flat: 0.42 },
  },
  // Crape myrtle: slender, upright oval crown with purple panicles
  banglang: {
    seed: 37,
    levels: [
      { len: 5.6, r: 0.13, sections: 5, segs: 6, gnarl: 0.03, taper: 0.7, children: 9, angle: 0, start: 0, force: 0.002 },
      { len: 2.7, r: 0.6, sections: 4, segs: 4, gnarl: 0.07, taper: 0.75, children: 4, angle: 48, start: 0.38, force: 0.0011 },
      { len: 1.25, r: 0.62, sections: 2, segs: 3, gnarl: 0.1, taper: 0.85, children: 0, angle: 46, start: 0.25, force: 0.0004 },
    ],
    leaves: { count: 3, start: 0.2, size: 1.2, mode: 'spray', tiles: ['lang', 'lang', 'xacu2'], droop: 0.12, cross: 0.25 },
    flower: { tile: 'langFlower', chance: 0.5, size: 1.15, above: 0.42 },
    crown: { y: 4.4, low: 1.9, flat: 1.05 },
  },
  // Khaya / sao den avenue shade tree: tall clear bole and a dense round head
  xacu: {
    seed: 5,
    levels: [
      { len: 8.6, r: 0.33, sections: 6, segs: 8, gnarl: 0.02, taper: 0.62, children: 9, angle: 0, start: 0, force: 0.004 },
      { len: 4.6, r: 0.55, sections: 4, segs: 5, gnarl: 0.08, taper: 0.7, children: 5, angle: 56, start: 0.42, force: 0.0014 },
      { len: 2.2, r: 0.6, sections: 3, segs: 3, gnarl: 0.12, taper: 0.8, children: 0, angle: 52, start: 0.3, force: 0.0004 },
    ],
    leaves: { count: 5, start: 0.15, size: 1.85, mode: 'spray', tiles: ['xacu', 'xacu2', 'xacu'], droop: 0.1, cross: 0.12 },
    crown: { y: 7.6, low: 3.6, flat: 0.95 },
  },
  // Son Tra broadleaf canopy: massive low dome
  jungle: {
    seed: 71,
    levels: [
      { len: 8.0, r: 0.42, sections: 5, segs: 6, gnarl: 0.04, taper: 0.55, children: 10, angle: 0, start: 0, force: 0.004 },
      { len: 6.2, r: 0.5, sections: 4, segs: 4, gnarl: 0.1, taper: 0.7, children: 5, angle: 66, start: 0.28, force: 0.0014 },
      { len: 2.7, r: 0.6, sections: 1, segs: 3, gnarl: 0.14, taper: 0.8, children: 0, angle: 55, start: 0.3, force: 0.0004 },
    ],
    leaves: { count: 5, start: 0.1, size: 2.5, mode: 'spray', tiles: ['xacu', 'lang', 'xacu2', 'phuong'], droop: 0.08, cross: 0.05 },
    crown: { y: 6.8, low: 4.4, flat: 0.85 },
  },
};

function mulberry(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

class Builder {
  readonly p: number[] = [];
  readonly n: number[] = [];
  readonly u: number[] = [];
  /** x: 0 leaf / 1 bark, y: baked occlusion, z: wind flutter */
  readonly k: number[] = [];
  readonly i: number[] = [];

  vert(p: THREE.Vector3, n: THREE.Vector3, u: number, v: number, bark: number, ao: number, flutter: number): number {
    this.p.push(p.x, p.y, p.z);
    this.n.push(n.x, n.y, n.z);
    this.u.push(u, v);
    this.k.push(bark, ao, flutter);
    return this.p.length / 3 - 1;
  }

  tube(pts: THREE.Vector3[], qs: THREE.Quaternion[], rs: number[], segs: number, ao: (y: number) => number, tint = 1, vScale = 1): void {
    const base = this.p.length / 3, wraps = Math.max(1, Math.round(rs[0] * 5));
    let len = 0;
    pts.forEach((c, i) => {
      if (i) len += c.distanceTo(pts[i - 1]);
      for (let j = 0; j <= segs; j++) {
        const a = (j / segs) * Math.PI * 2;
        const n = new THREE.Vector3(Math.cos(a), 0, Math.sin(a)).applyQuaternion(qs[i]);
        this.vert(c.clone().addScaledVector(n, rs[i]), n, (j / segs) * wraps, len * 0.45 * vScale, tint, ao(c.y), 0);
      }
    });
    for (let i = 0; i < pts.length - 1; i++) for (let j = 0; j < segs; j++) {
      const a = base + i * (segs + 1) + j, b = a + segs + 1;
      this.i.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2));
    g.setAttribute('aK', new THREE.Float32BufferAttribute(this.k, 3));
    g.setIndex(this.i);
    return g;
  }
}

const Y = new THREE.Vector3(0, 1, 0);
const euler = (q: THREE.Quaternion) => new THREE.Vector3(0, 1, 0).applyQuaternion(q);

function growTree(h: Habit): THREE.BufferGeometry {
  const rnd = mulberry(h.seed), sym = (a: number) => (rnd() * 2 - 1) * a;
  const b = new Builder();
  interface Limb { o: THREE.Vector3; q: THREE.Quaternion; len: number; r: number; lv: number; bias: number }
  interface Card { c: THREE.Vector3; ux: THREE.Vector3; vy: THREE.Vector3; n: THREE.Vector3; tile: TileName }
  const cards: Card[] = [];
  const queue: Limb[] = [{ o: new THREE.Vector3(0, -0.25, 0), q: new THREE.Quaternion(), len: h.levels[0].len, r: h.levels[0].r, lv: 0, bias: 1 }];
  const last = h.levels.length - 1;
  let top = 0, wide = 0;

  while (queue.length) {
    const L = queue.shift()!, S = h.levels[L.lv];
    const pts: THREE.Vector3[] = [], qs: THREE.Quaternion[] = [], rs: number[] = [];
    const o = L.o.clone(), q = L.q.clone(), step = (L.len * (0.86 + rnd() * 0.28)) / S.sections;
    for (let i = 0; i <= S.sections; i++) {
      const t = i / S.sections;
      let r = L.r * (1 - S.taper * t);
      if (L.lv === 0) r += L.r * 0.7 * Math.pow(1 - t, 9); // buttressed root flare
      pts.push(o.clone());
      qs.push(q.clone());
      rs.push(Math.max(0.008, r));
      o.addScaledVector(euler(q), step);
      const g = Math.max(1, 1 / Math.sqrt(Math.max(r, 0.02) * 4)) * S.gnarl;
      q.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(sym(g), 0, sym(g))));
      const up = euler(q), axis = new THREE.Vector3().crossVectors(up, Y), sin = axis.length();
      if (sin > 1e-5 && S.force) {
        const full = Math.atan2(sin, up.y), a = THREE.MathUtils.clamp(S.force / Math.max(r, 0.01), -0.4, full);
        q.premultiply(new THREE.Quaternion().setFromAxisAngle(axis.divideScalar(sin), a));
      }
    }
    b.tube(pts, qs, rs, S.segs, (y) => 0.55 + 0.45 * THREE.MathUtils.clamp(1 - (y - h.crown.y * 0.55) / 3, 0, 1));
    const at = (t: number) => {
      const f = Math.min(t, 0.9999) * S.sections, i = Math.floor(f), a = f - i;
      return { p: pts[i].clone().lerp(pts[i + 1], a), q: qs[i].clone().slerp(qs[i + 1], a), r: rs[i] + (rs[i + 1] - rs[i]) * a };
    };

    if (L.lv < last) {
      const C = h.levels[L.lv + 1];
      const spawn = (t: number, ang: number, len: number) => {
        const s = at(t);
        const turn = new THREE.Quaternion().setFromAxisAngle(Y, ang).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), THREE.MathUtils.degToRad(C.angle + sym(7))));
        queue.push({ o: s.p, q: s.q.multiply(turn), len: C.len * len, r: Math.max(0.018, s.r * C.r), lv: L.lv + 1, bias: 1 });
      };
      if (L.lv === 0 && h.whorls) {
        h.whorls.forEach((w, k) => {
          for (let i = 0; i < w.n; i++) spawn(w.t + sym(0.012), ((i + k * 0.45 + sym(0.16)) / w.n) * Math.PI * 2, w.len * (0.88 + rnd() * 0.24));
        });
      } else {
        const off = rnd(), n = S.children, slots = Array.from({ length: n }, (_, i) => i);
        for (let i = n - 1; i > 0; i--) {
          const j = Math.floor(rnd() * (i + 1));
          [slots[i], slots[j]] = [slots[j], slots[i]];
        }
        for (let i = 0; i < n; i++) {
          const t = C.start + ((i + rnd()) / n) * (1 - C.start);
          // Lower limbs reach further: rounds the head
          const reach = L.lv === 0 && !h.flower ? 1.08 - 0.5 * ((t - C.start) / (1 - C.start)) ** 2 : 1;
          spawn(t, (off + (slots[i] + sym(0.4)) / n) * Math.PI * 2, reach);
        }
      }
    }
    if (L.lv === last || (L.lv === last - 1 && !h.whorls)) {
      const F = h.leaves, n = L.lv === last ? F.count : 2;
      for (let i = 0; i <= n; i++) {
        const t = i === n ? 1 : F.start + ((i + rnd()) / n) * (1 - F.start);
        const s = at(t), dir = euler(s.q), size = F.size * (0.82 + rnd() * 0.36);
        const tile = F.tiles[Math.floor(rnd() * F.tiles.length)];
        if (F.mode === 'rosette' && tile !== 'bangSide') {
          const n0 = new THREE.Vector3(sym(0.32), 1, sym(0.32)).addScaledVector(dir, 0.22).normalize();
          const v = new THREE.Vector3(sym(1), 0, sym(1)).cross(n0).normalize();
          cards.push({ c: s.p.clone().addScaledVector(Y, 0.08), ux: new THREE.Vector3().crossVectors(v, n0).multiplyScalar(size), vy: v.multiplyScalar(size), n: n0, tile });
          continue;
        }
        const side = new THREE.Vector3(sym(1), sym(0.5), sym(1));
        const v = dir.clone().addScaledVector(side, 0.65).addScaledVector(Y, -F.droop + sym(0.2)).normalize();
        const flat = new THREE.Vector3(sym(0.9), 1, sym(0.9)).normalize();
        const ux = new THREE.Vector3().crossVectors(v, flat).normalize(), n0 = new THREE.Vector3().crossVectors(ux, v).normalize();
        const c = s.p.clone().addScaledVector(v, size * 0.42);
        cards.push({ c, ux: ux.clone().multiplyScalar(size * 0.55), vy: v.clone().multiplyScalar(size * 0.55), n: n0, tile });
        if (rnd() < F.cross) cards.push({ c, ux: n0.clone().multiplyScalar(size * 0.55), vy: v.clone().multiplyScalar(size * 0.55), n: ux, tile });
      }
    }
  }
  for (const k of cards) {
    top = Math.max(top, k.c.y);
    wide = Math.max(wide, Math.hypot(k.c.x, k.c.z));
  }
  const cy = h.crown.y, lo = cards.reduce((m, k) => Math.min(m, k.c.y), 99);
  if (h.flower) {
    const F = h.flower;
    for (const k of [...cards]) {
      const e = (k.c.y - lo) / (top - lo), rr = Math.hypot(k.c.x, k.c.z) / wide;
      if (e < F.above && rr < 0.8 || rnd() > F.chance) continue;
      const out = new THREE.Vector3(k.c.x, (k.c.y - cy) * 1.4 + wide * 0.45, k.c.z).normalize();
      if (F.tile === 'flame') out.y *= 0.3 + rnd() * 0.7;
      out.normalize();
      const v = F.tile === 'langFlower' ? new THREE.Vector3(out.x * 0.5 + sym(0.3), 1, out.z * 0.5 + sym(0.3)).normalize() : new THREE.Vector3(sym(1), sym(0.3), sym(1)).cross(out).normalize();
      const ux = new THREE.Vector3().crossVectors(v, out).normalize(), s = F.size * (0.8 + rnd() * 0.4) * 0.55;
      cards.push({ c: k.c.clone().addScaledVector(out, 0.3), ux: ux.multiplyScalar(s), vy: v.multiplyScalar(s), n: out, tile: F.tile });
    }
  }
  const dome = new THREE.Vector3(), P = new THREE.Vector3();
  for (const k of cards) {
    const ids: number[] = [];
    for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      P.copy(k.c).addScaledVector(k.ux, x).addScaledVector(k.vy, y);
      dome.set(P.x / wide, (P.y - cy + 1.2) / Math.max(1, top - cy + 1.2), P.z / wide);
      const depth = THREE.MathUtils.clamp(dome.length(), 0, 1);
      const ao = (0.5 + 0.5 * depth * depth) * (0.62 + 0.38 * THREE.MathUtils.clamp((P.y - lo) / (top - lo), 0, 1));
      dome.y *= h.crown.flat < 0.7 ? 1.6 : 1;
      dome.normalize();
      if (k.n.dot(dome) < 0) dome.addScaledVector(k.n, -0.32);
      else dome.addScaledVector(k.n, 0.32);
      dome.y += 0.12;
      const [u, v] = tileUv(k.tile, x * 0.5 + 0.5, y * 0.5 + 0.5);
      ids.push(b.vert(P, dome.normalize(), u, v, 0, ao, 0.5 + 0.5 * (y * 0.5 + 0.5)));
    }
    b.i.push(ids[0], ids[1], ids[2], ids[0], ids[2], ids[3]);
  }
  return b.build();
}

/** Arching strap: palm fronds and banana leaves, folded along the midrib */
function strap(b: Builder, o: THREE.Vector3, yaw: number, elev: number, len: number, w: number, bend: number, tile: TileName, segs: number, fold: number, axisY: number): void {
  const h = new THREE.Vector3(Math.cos(yaw), 0, Math.sin(yaw)), side = new THREE.Vector3(-h.z, 0, h.x);
  const p = o.clone(), rows: number[][] = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs, a = elev - bend * Math.pow(t, 1.35);
    const dir = h.clone().multiplyScalar(Math.cos(a)).addScaledVector(Y, Math.sin(a));
    if (i) p.addScaledVector(dir, len / segs);
    const nrm = new THREE.Vector3().crossVectors(side, dir).normalize();
    if (nrm.y < 0) nrm.negate();
    rows.push([-1, 0, 1].map((k) => {
      const q = p.clone().addScaledVector(side, k * w).addScaledVector(nrm, -Math.abs(k) * w * fold).addScaledVector(Y, -Math.abs(k) * w * 0.25 * t);
      const d = new THREE.Vector3(q.x - o.x, q.y - axisY, q.z - o.z).normalize();
      const [u, v] = tileUv(tile, k * 0.5 + 0.5, t);
      return b.vert(q, nrm.clone().addScaledVector(side, k * 0.35).multiplyScalar(0.5).add(d).normalize(), u, v, 0, 0.62 + 0.38 * Math.min(1, t * 1.8), t);
    }));
  }
  for (let i = 0; i < segs; i++) for (let k = 0; k < 2; k++) {
    const a = rows[i][k], c = rows[i][k + 1], d = rows[i + 1][k], e = rows[i + 1][k + 1];
    b.i.push(a, c, d, c, e, d);
  }
}

/** Royal palm (cau vua): concrete-grey bulging bole, glossy green crownshaft, arching plumes */
function royalPalm(): THREE.BufferGeometry {
  const b = new Builder(), rnd = mulberry(9), I = new THREE.Quaternion(), H = 7.6;
  const prof = [[-0.2, 0.34], [0.15, 0.3], [0.8, 0.21], [2.4, 0.22], [4.2, 0.245], [6, 0.2], [H, 0.15]];
  b.tube(prof.map((q) => new THREE.Vector3(0, q[0], 0)), prof.map(() => I), prof.map((q) => q[1]), 9, () => 1, 2, 0.5);
  const cs = [[H, 0.17], [H + 0.25, 0.185], [H + 1.0, 0.13], [H + 1.35, 0.06]];
  b.tube(cs.map((q) => new THREE.Vector3(0, q[0], 0)), cs.map(() => I), cs.map((q) => q[1]), 8, () => 1, 3);
  for (let i = 0; i < 15; i++) {
    const a = i / 14;
    strap(b, new THREE.Vector3(0, H + 1.28 - a * 0.25, 0), i * 2.39996, 1.32 - a * 1.25 + (rnd() - 0.5) * 0.12, 3.3 + rnd() * 0.5, 0.62, 0.95 + a * 0.55, 'frond', 5, 0.3, H - 0.8);
  }
  strap(b, new THREE.Vector3(0, H + 1.3, 0), 0.4, 1.55, 1.7, 0.1, 0.05, 'frond', 2, 0.2, H);
  return b.build();
}

/** Banana clump: the backyard plant of every Vietnamese alley */
function bananaClump(): THREE.BufferGeometry {
  const b = new Builder(), rnd = mulberry(31), I = new THREE.Quaternion();
  for (const [x, z, h] of [[0, 0, 2.3], [0.75, 0.35, 1.7], [-0.5, 0.6, 1.3], [0.1, -0.7, 1.0]]) {
    b.tube([new THREE.Vector3(x, -0.1, z), new THREE.Vector3(x, h * 0.5, z), new THREE.Vector3(x, h, z)], [I, I, I], [0.14, 0.11, 0.07], 6, () => 0.85, 3);
    const n = h > 1.6 ? 7 : 5;
    for (let i = 0; i < n; i++) strap(b, new THREE.Vector3(x, h - 0.05, z), i * 2.39996 + x, 1.3 - (i / n) * 0.75, 1.25 + h * 0.42 + rnd() * 0.3, 0.3, 1.1 + (i / n) * 0.7, 'bananaLeaf', 4, 0.22, h - 1.2);
  }
  return b.build();
}

export function speciesGeometry(s: Exclude<SpeciesName, 'coconut'>): THREE.BufferGeometry {
  return s === 'royal' ? royalPalm() : s === 'banana' ? bananaClump() : growTree(HABITS[s]);
}

/** Bushy clump of upright leaf cards for hedges, planters and shrub beds (unit size) */
export function shrubGeometry(tile: TileName, seed: number, cards: number, w: number, h: number, d: number): THREE.BufferGeometry {
  const b = new Builder(), rnd = mulberry(seed);
  for (let i = 0; i < cards; i++) {
    const a = i * 2.39996, r = Math.sqrt((i + 0.5) / cards), s = 0.3 + rnd() * 0.12;
    const c = new THREE.Vector3(Math.cos(a) * r * (w / 2 - s * 0.6), h * (0.45 + 0.35 * (1 - r) + rnd() * 0.12), Math.sin(a) * r * (d / 2 - s * 0.4));
    const out = new THREE.Vector3(c.x / w, 0.35, c.z / d).normalize();
    const v = new THREE.Vector3(out.x * 0.7 + rnd() - 0.5, 0.9, out.z * 0.7 + rnd() - 0.5).normalize();
    const ux = new THREE.Vector3().crossVectors(v, out).normalize();
    const ids = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => {
      const p = c.clone().addScaledVector(ux, x * s).addScaledVector(v, y * s);
      if (p.y < 0) p.y = 0;
      const [u, vv] = tileUv(tile, x * 0.5 + 0.5, y * 0.5 + 0.5);
      return b.vert(p, new THREE.Vector3(p.x / w, 0.4 + p.y * 0.3, p.z / d).normalize(), u, vv, 0, 0.45 + 0.55 * Math.min(1, p.y / h), 0.4);
    });
    b.i.push(ids[0], ids[1], ids[2], ids[0], ids[2], ids[3]);
  }
  return b.build();
}

/** aK.x selects the surface: 0 leaf photo, 1 bark, 2 royal-palm concrete bole, 3 green crownshaft / banana stem */
export const VEG_ALBEDO = /* glsl */ `
vec3 vegAlbedo(vec3 leaf, vec3 bark, float k) {
  float l = dot(bark, vec3(0.33)) / 0.14;
  if (k < 0.5) return leaf;
  if (k < 1.5) return bark * vec3(1.05, 0.98, 0.9);
  if (k < 2.5) return vec3(0.36, 0.34, 0.31) * mix(0.75, 1.1, clamp(l, 0.0, 1.4));
  return vec3(0.15, 0.25, 0.06) * mix(0.7, 1.15, clamp(l, 0.0, 1.4));
}`;

export const vegUniforms = {
  uFogSunDir: sharedUniforms.uFogSunDir,
  uWind: { value: 0 },
  uFocus: { value: new THREE.Vector3() },
  /** Per species: inside this range the real tree stands in for its impostor */
  uNear: { value: new Float32Array(SPECIES.length) },
  uHalf: { value: new Float32Array(SPECIES.map((s) => IMPOSTOR_HALF[s])) },
};

/** Leaves glow when backlit: adds shadow-aware transmission of the sun through foliage */
export const TRANSLUCENCY = /* glsl */ `
#include <lights_fragment_end>
#if NUM_DIR_LIGHTS > 0
{
  float bl = pow(saturate(dot(-geometryViewDir, directionalLights[0].direction)), 4.0) * 0.55 + 0.18;
  reflectedLight.directDiffuse += directLight.color * material.diffuseColor * vec3(1.06, 1.0, 0.44) * bl * RECIPROCAL_PI * gLeaf;
  // Skylight filters down through a crown instead of stopping at its surface
  reflectedLight.indirectDiffuse *= 1.0 + 0.7 * gLeaf;
}
#endif`;

/** Waxy leaves scatter their highlights: a smooth-normal crown would otherwise reflect the sky as one pale sheet */
export const LEAF_GLOSS = '#include <lights_physical_fragment>\nmaterial.specularColor *= mix(1.0, 0.22, gLeaf); material.specularF90 = mix(1.0, 0.22, gLeaf); material.diffuseColor = mix(vec3(dot(material.diffuseColor, vec3(0.3, 0.6, 0.1))), material.diffuseColor, 1.0 + 0.18 * gLeaf) * mix(1.0, 0.95, gLeaf);';

const TONE = /* glsl */ `
  float th = fract(sin(dot(ip.xz, vec2(12.9898, 78.233))) * 43758.5453), tk = fract(sin(dot(ip.xz, vec2(39.346, 11.135))) * 43758.5453);
  vTone = mix(vec3(0.80, 0.90, 0.80), vec3(1.22, 1.10, 0.92), th) * mix(0.86, 1.12, tk);`;

/** Full trees: leaf cards and bark in one draw. They cast through their impostor, which costs two triangles. */
export function treeMaterial(shadeOffset: number): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ map: Assets.tex.veg_leaves, roughness: 0.86, alphaTest: 0.36, alphaToCoverage: quality.msaa > 0, side: THREE.DoubleSide });
  mat.customProgramCacheKey = () => `veg-near-${shadeOffset}`;
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, vegUniforms, { tBark: { value: Assets.tex.veg_bark } });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aK; varying vec3 vK, vTone, vNw; varying vec2 vT; uniform float uWind; uniform vec3 uFogSunDir;')
      .replace(
        '#include <begin_vertex>',
        `vec3 ip = instanceMatrix[3].xyz; ${TONE}
        vK = aK; vT = uv; vNw = normalize(mat3(instanceMatrix) * normal);
        vec3 transformed = position; float sw = max(0.0, position.y - 1.0) * 0.006;
        transformed.x += sin(uWind * 1.1 + ip.x * 0.2) * sw; transformed.z += cos(uWind * 0.9 + ip.z * 0.2) * sw * 0.7;
        transformed += vec3(sin(uWind * 2.3 + position.x * 1.7 + ip.z), sin(uWind * 2.9 + position.z * 1.9), cos(uWind * 2.1 + position.y * 1.8)) * 0.035 * aK.z;`
      )
      .replace('#include <worldpos_vertex>', `#if defined( USE_ENVMAP ) || defined ( USE_SHADOWMAP ) || NUM_SPOT_LIGHT_COORDS > 0\nvec4 worldPosition = instanceMatrix * vec4(transformed, 1.0); worldPosition.xyz += uFogSunDir * ${shadeOffset.toFixed(1)} * step(aK.x, 0.5);\n#endif`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vK, vTone, vNw; varying vec2 vT; uniform sampler2D tBark; float gLeaf; ${VEG_ALBEDO}`)
      .replace(
        '#include <map_fragment>',
        `vec4 tc = texture2D(map, vT); vec2 dd = fwidth(vT) * 1024.0; float ml = max(0.0, log2(max(dd.x, dd.y)));
        float bark = step(0.5, vK.x); gLeaf = (1.0 - bark) * mix(0.3, 1.0, step(max(tc.r, tc.b), tc.g * 1.1)); diffuseColor.a = mix(clamp(tc.a * (1.0 + ml * 0.22), 0.0, 1.0), 1.0, bark);
        diffuseColor.rgb = vegAlbedo(tc.rgb, texture2D(tBark, vT).rgb, vK.x) * vK.y * mix(vTone, vec3(1.0), bark);`
      )
      .replace('#include <normal_fragment_maps>', 'normal = normalize((viewMatrix * vec4(vNw + (tc.rgb - 0.1) * gLeaf * 0.9, 0.0)).xyz);')
      .replace('#include <lights_physical_fragment>', LEAF_GLOSS)
      .replace('#include <lights_fragment_end>', TRANSLUCENCY);
    fadeBeforePlayer(sh);
  };
  return mat;
}

/** Billboards for every species from one atlas: two baked azimuths, mirrored to make four */
export function impostorMaterials(): { mat: THREE.MeshStandardMaterial; depth: THREE.MeshDepthMaterial } {
  const vtx = (src: string, cull: boolean) =>
    src
      .replace('#include <common>', '#include <common>\nattribute float aS; varying vec2 vT; varying vec3 vTone, vR, vU; varying float vFlip; uniform float uWind, uNear[8], uHalf[8]; uniform vec3 uFocus, uFogSunDir;')
      .replace(
        '#include <begin_vertex>',
        `vec3 ip = instanceMatrix[3].xyz; float is = length(instanceMatrix[1].xyz), ang = atan(instanceMatrix[2].x, instanceMatrix[2].z);
        int sp = int(aS + 0.5); float hf = uHalf[sp]; ${TONE}
        vec3 cr = vec3(viewMatrix[0][0], 0.0, viewMatrix[2][0]); cr /= max(length(cr), 1e-3);
        vec3 cu = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]), bk = vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);
        vec3 up = normalize(mix(vec3(0.0, 1.0, 0.0), cu, 0.6 * abs(bk.y)));
        float tile = mod(floor((atan(-cr.z, cr.x) - ang) / 1.5707963 + 0.5), 4.0), az = mod(tile, 2.0); vFlip = tile > 1.5 ? -1.0 : 1.0;
        vec3 transformed = (cr * position.x + up * (position.y + 1.0)) * hf;
        transformed.x += sin(uWind + ip.x * 0.3) * 0.010 * (position.y + 1.0) * hf;
        ${cull ? 'if (distance(ip.xz, uFocus.xz) < uNear[sp]) transformed *= 0.0;' : ''}
        vec2 q = vec2(position.x * vFlip, position.y) * 0.496 + 0.5;
        vT = vec2((mod(aS, 2.0) * 2.0 + az + q.x) * 0.25, 1.0 - (floor(aS * 0.5) + 1.0 - q.y) * 0.25);
        vR = cr; vU = up;`
      )
      .replace('#include <project_vertex>', 'vec4 mvPosition = viewMatrix * vec4(ip + transformed * is, 1.0); gl_Position = projectionMatrix * mvPosition;')
      .replace('#include <worldpos_vertex>', '#if defined( USE_ENVMAP ) || defined( DISTANCE ) || defined ( USE_SHADOWMAP ) || defined ( USE_TRANSMISSION ) || NUM_SPOT_LIGHT_COORDS > 0\nvec4 worldPosition = vec4(ip + transformed * is + uFogSunDir * 4.0 * is, 1.0);\n#endif');
  const map = Assets.tex.veg_imp;
  const mat = new THREE.MeshStandardMaterial({ map, roughness: 0.88, alphaTest: 0.36, alphaToCoverage: quality.msaa > 0, side: THREE.DoubleSide });
  mat.customProgramCacheKey = () => 'veg-impostor';
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, vegUniforms, { tN: { value: Assets.tex.veg_impn } });
    sh.vertexShader = vtx(sh.vertexShader, true);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vT; varying vec3 vTone, vR, vU; varying float vFlip; uniform sampler2D tN; float gLeaf;')
      .replace(
        '#include <map_fragment>',
        `vec4 tc = texture2D(map, vT); vec2 dd = fwidth(vT) * 1024.0; float ml = max(0.0, log2(max(dd.x, dd.y)));
        diffuseColor.a = clamp(tc.a * (1.0 + ml * 0.2), 0.0, 1.0); gLeaf = smoothstep(0.0, 0.02, max(tc.g - tc.r * 0.92, (tc.r - tc.g) - 0.25)); diffuseColor.rgb = tc.rgb * mix(vec3(1.0), vTone, gLeaf);`
      )
      .replace('#include <normal_fragment_maps>', 'vec3 bn = texture2D(tN, vT).xyz * 2.0 - 1.0; bn.x *= vFlip; normal = normalize((viewMatrix * vec4(vR * bn.x + vU * (bn.y + 0.15) + cross(vR, vU) * max(bn.z, 0.1), 0.0)).xyz);')
      .replace('#include <lights_physical_fragment>', LEAF_GLOSS)
      .replace('#include <lights_fragment_end>', TRANSLUCENCY);
  };
  const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map, alphaTest: 0.35, side: THREE.DoubleSide });
  depth.customProgramCacheKey = () => 'veg-impostor-depth';
  depth.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, vegUniforms);
    sh.vertexShader = vtx(sh.vertexShader, false);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vT;').replace('#include <map_fragment>', 'diffuseColor.a = texture2D(map, vT).a;');
  };
  return { mat, depth };
}

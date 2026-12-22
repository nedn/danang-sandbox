import * as THREE from 'three';
import { Assets } from '../render/Assets';
import type { WorldQuery } from '../core/types';
import { solidBox, solidRound } from './solids';
import { archHole, archRise, archShape, drapedPaving, extrude, floodlitMaterial, highestGround, Kit, type LandmarkPart, nearOnly, polyLathe, rod, roseTracery, statue } from './gothicKit';

const PINK = new THREE.Color(0xe8b7af);
const TRIM = new THREE.Color(0xf6eee6);
const BLUSH = new THREE.Color(0xcf9a92);
const PLASTER = new THREE.Color(0xe6e3dc);
const GRANITE = new THREE.Color(0x7a4a42);
const DARK = new THREE.Color(0x2b2a30);
const IRON = new THREE.Color(0x5d6468);
const LEAF = new THREE.Color(0x35542a);
const ROCK = new THREE.Color(0x8d857a);
const BLUE = new THREE.Color(0x7fa6d6);

/** Atlas rectangles [u0, v0, u1, v1] */
const LANCET: Rect = [0.01, 0.01, 0.24, 0.99];
const ROSE: Rect = [0.26, 0.51, 0.49, 0.99];
const DOOR_MAIN: Rect = [0.51, 0.01, 0.74, 0.99];
const DOOR_SIDE: Rect = [0.76, 0.01, 0.99, 0.99];
type Rect = [number, number, number, number];

/** Façade plane; the nave runs back from it towards -z */
const F = 12;
const REAR = -32;
const FLOOR = 0.9;

function buildAtlas(): { map: THREE.CanvasTexture; glow: THREE.CanvasTexture } {
  const S = 1024;
  const mk = () => {
    const c = document.createElement('canvas');
    c.width = c.height = S;
    return [c, c.getContext('2d')!] as const;
  };
  const [mc, m] = mk(), [gc, g] = mk();
  g.fillStyle = '#000';
  g.fillRect(0, 0, S, S);
  m.fillStyle = '#20242c';
  m.fillRect(0, 0, S, S);
  const jewel = ['#b3202f', '#1f4fb8', '#e0a21c', '#12806f', '#6b2a9c', '#2f74d0'];
  const both = (f: (t: CanvasRenderingContext2D) => void) => { f(m); f(g); };

  // Lancet: border of coloured quarries around three figured medallions
  both((t) => {
    t.fillStyle = '#10204a';
    t.fillRect(0, 0, 256, S);
    t.lineWidth = 3;
    t.strokeStyle = '#0c0d12';
    for (let y = 0; y < S; y += 32) for (let x = 0; x < 256; x += 32) {
      const edge = x === 0 || x === 224, k = (x / 32) * 3 + (y / 32) * 5;
      t.fillStyle = edge ? jewel[k % 6] : k % 4 ? '#2b5fb4' : '#9cc3ea';
      t.beginPath();
      if (edge) t.rect(x, y, 32, 32);
      else { t.moveTo(x + 16, y); t.lineTo(x + 32, y + 16); t.lineTo(x + 16, y + 32); t.lineTo(x, y + 16); t.closePath(); }
      t.fill();
      t.stroke();
    }
    for (let i = 0; i < 4; i++) {
      const cy = 150 + i * 235;
      t.fillStyle = jewel[(i * 2) % 6];
      t.beginPath(); t.arc(128, cy, 84, 0, 7); t.fill(); t.lineWidth = 7; t.strokeStyle = '#e8bf52'; t.stroke();
      t.fillStyle = '#e9d9b8';
      t.beginPath(); t.arc(128, cy - 34, 15, 0, 7); t.fill();
      t.fillStyle = jewel[(i * 2 + 3) % 6];
      t.beginPath(); t.moveTo(112, cy - 18); t.lineTo(144, cy - 18); t.lineTo(166, cy + 62); t.lineTo(90, cy + 62); t.closePath(); t.fill();
      t.lineWidth = 3; t.strokeStyle = '#0c0d12'; t.stroke();
    }
  });
  // Rose
  both((t) => {
    for (let r = 118; r > 10; r -= 27) for (let i = 0; i < 16; i++) {
      t.beginPath(); t.moveTo(384, 256); t.arc(384, 256, r, (i / 16) * 6.2832, ((i + 1) / 16) * 6.2832); t.closePath();
      t.fillStyle = jewel[(i + Math.round(r / 27) * 2) % 6];
      t.fill(); t.lineWidth = 3; t.strokeStyle = '#0c0d12'; t.stroke();
    }
  });
  // Blue-grey double doors under a monogrammed tympanum, as on Trần Phú
  for (const [x, main] of [[512, true], [768, false]] as const) {
    m.fillStyle = '#66777f';
    m.fillRect(x, 0, 256, S);
    m.strokeStyle = m.fillStyle = '#f2efe8';
    m.lineCap = 'round';
    const cx = x + 128;
    if (main) {
      m.lineWidth = 11;
      m.beginPath(); m.moveTo(cx, 80); m.lineTo(cx, 270); m.moveTo(cx - 34, 135); m.lineTo(cx + 34, 135); m.stroke();
      m.font = 'bold 118px Georgia, serif';
      m.textAlign = 'center';
      m.fillText('IHS', cx, 366, 140);
    } else {
      m.lineWidth = 9;
      m.beginPath();
      m.moveTo(cx - 58, 345); m.lineTo(cx, 150); m.lineTo(cx + 58, 345);
      m.moveTo(cx - 40, 190); m.lineTo(cx, 330); m.lineTo(cx + 40, 190);
      m.moveTo(cx - 62, 345); m.bezierCurveTo(cx - 120, 350, cx - 110, 270, cx - 72, 290);
      m.moveTo(cx + 62, 345); m.bezierCurveTo(cx + 120, 350, cx + 110, 270, cx + 72, 290);
      m.stroke();
    }
    m.fillRect(x, 385, 256, 14);
    for (const s of [0, 1]) for (let r = 0; r < 4; r++) {
      const px = x + 18 + s * 116, py = 425 + r * 148;
      m.fillStyle = '#53636b'; m.fillRect(px, py, 104, 124);
      m.fillStyle = '#74868e'; m.fillRect(px + 9, py + 9, 86, 106);
      if (r === 1) {
        m.fillStyle = '#f2efe8';
        m.beginPath(); m.moveTo(px + 52, py + 36); m.lineTo(px + 82, py + 62); m.lineTo(px + 52, py + 88); m.lineTo(px + 22, py + 62); m.fill();
      }
    }
    m.fillStyle = '#232a2e';
    m.fillRect(cx - 3, 399, 6, S);
  }
  const wrap = (c: HTMLCanvasElement) => {
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  };
  return { map: wrap(mc), glow: wrap(gc) };
}

/** Row of small pointed drops hung under a stringcourse */
function corbels(k: Kit, x0: number, x1: number, y: number, z: number): void {
  const n = Math.max(2, Math.round((x1 - x0) / 0.8)), p = (x1 - x0) / n;
  const s = new THREE.Shape();
  s.moveTo(x0, y);
  for (let i = 0; i < n; i++) {
    const x = x0 + i * p;
    s.lineTo(x, y - 0.75); s.lineTo(x + p * 0.16, y - 0.9); s.lineTo(x + p * 0.3, y - 0.5); s.lineTo(x + p * 0.5, y - 0.24); s.lineTo(x + p * 0.7, y - 0.5); s.lineTo(x + p * 0.84, y - 0.9);
  }
  s.lineTo(x1, y - 0.75); s.lineTo(x1, y);
  k.plate('fine', s, z, 0.13, TRIM);
}

/** Raised pointed moulding around an opening, with slim jamb shafts */
function archivolt(k: Kit, bucket: string, cx: number, y: number, span: number, kk: number, leg: number, z: number, t: number, shafts = true): void {
  const segs = shafts ? 5 : 3;
  for (const [o, d] of shafts ? [[t, 0.22], [t * 0.5, 0.4]] : [[t, 0.24]]) {
    const s = archShape(span + o * 2, kk, leg, segs, cx, y);
    s.holes.push(archHole(span, kk, leg, segs, cx, y));
    k.plate(bucket, s, z, d, TRIM);
  }
  if (shafts) for (const sx of [-1, 1]) {
    const x = cx + sx * (span / 2 + t * 0.5);
    k.add(bucket, new THREE.CylinderGeometry(t * 0.42, t * 0.42, leg, 5, 1, true).translate(x, y + leg / 2, z + 0.42), TRIM);
    k.box(bucket, t * 1.25, t * 0.8, t * 1.25, x, y + leg, z + 0.42, TRIM);
  }
}

/** Blind arcade: a pierced white screen carried on colonnettes */
function arcade(k: Kit, x0: number, x1: number, n: number, y0: number, y1: number, z: number): void {
  const p = (x1 - x0) / n, span = p * 0.76, rise = archRise(span, 1.1), spring = y1 - rise - 0.35;
  const s = new THREE.Shape([new THREE.Vector2(x0, spring), new THREE.Vector2(x1, spring), new THREE.Vector2(x1, y1), new THREE.Vector2(x0, y1)]);
  for (let i = 0; i < n; i++) s.holes.push(archHole(span, 1.1, 0.02, 4, x0 + p * (i + 0.5), spring + 0.01));
  k.plate('fine', s, z, 0.2, TRIM);
  for (let i = 0; i <= n; i++) {
    const x = x0 + p * i;
    k.add('fine', new THREE.CylinderGeometry(0.1, 0.1, spring - y0, 5, 1, true).translate(x, (y0 + spring) / 2, z + 0.12), TRIM);
    k.box('fine', 0.34, 0.2, 0.3, x, spring, z + 0.12, TRIM);
  }
}

/** Quatrefoil outline holding a small flower */
function medallion(k: Kit, x: number, y: number, r: number, z: number, flower = true): void {
  const lobes = (q: number) => Array.from({ length: 20 }, (_, i) => {
    const a = (i / 20) * Math.PI * 2, f = q * (0.78 + 0.26 * Math.abs(Math.cos(a * 2)));
    return new THREE.Vector2(x + Math.cos(a) * f, y + Math.sin(a) * f);
  });
  const s = new THREE.Shape(lobes(r));
  s.holes.push(new THREE.Path(lobes(r * 0.84)));
  k.relief('fine', s, z + 0.1, TRIM);
  if (!flower) return;
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    k.add('fine', new THREE.CircleGeometry(r * 0.2, 6).scale(1.5, 0.7, 1).rotateZ(a).translate(x + Math.cos(a) * r * 0.32, y + Math.sin(a) * r * 0.32, z + 0.06), TRIM);
  }
}

/** Gabled stone pinnacle: pink shaft, white gablets, pink spirelet and cross finial */
function pinnacle(k: Kit, x: number, y: number, z: number, h: number, r: number): void {
  k.at(x, y, z, 0, () => {
    k.add('stone', polyLathe([[r * 1.25, 0], [r * 1.25, h * 0.05], [r, h * 0.07], [r, h * 0.5]]), PINK);
    k.add('stone', polyLathe([[r * 0.92, h * 0.5], [0.05, h * 0.9]]), PINK);
    for (let i = 0; i < 4; i++) k.at(0, 0, 0, (i * Math.PI) / 2, () => {
      const g = new THREE.Shape([new THREE.Vector2(-r * 1.12, h * 0.1), new THREE.Vector2(r * 1.12, h * 0.1), new THREE.Vector2(r * 1.12, h * 0.45), new THREE.Vector2(0, h * 0.66), new THREE.Vector2(-r * 1.12, h * 0.45)]);
      g.holes.push(archHole(r * 1.3, 1.1, h * 0.2, 3, 0, h * 0.13));
      k.relief('fine', g, r + 0.08, TRIM);
    });
    k.add('trim', polyLathe([[0.05, h * 0.86], [r * 0.3, h * 0.9], [0.04, h * 0.93], [0.04, h]]), TRIM);
    k.box('fine', r * 0.7, 0.09, 0.09, 0, h * 0.96, 0, TRIM);
  });
}

/** Stepped square cornice */
const cornice = (k: Kit, x: number, y: number, z: number, r: number, h: number): void =>
  k.add('trim', polyLathe([[r, 0], [r + h * 0.3, h * 0.3], [r + h * 0.3, h * 0.45], [r + h * 0.7, h * 0.65], [r + h * 0.7, h], [r * 0.9, h * 1.15]]).translate(x, y, z), TRIM);

function buildFacade(k: Kit): void {
  // Real bay rhythm of the front: | corner | 3 | pier | 2 | pier | centre
  const P1 = [2.47, 3.54], P2 = [4.4, 5.52], P3 = [9.54, 10.83], P4 = [13.83, 16];
  const right: [number, number][] = [[16, 0], [16, 19.9], [14.2, 19.9], [13.0, 20.3], [12.0, 21.4], [11.2, 23.0], [10.83, 25.3], [9.54, 25.3], [8.6, 25.4], [7.5, 26.0], [6.5, 27.2], [5.8, 28.8], [5.52, 30.6], [4.4, 30.6], [4.4, 31.6], [3.54, 32.4], [3.54, 36.3]];
  const wall = new THREE.Shape([...right, ...right.slice().reverse().map(([x, y]): [number, number] => [-x, y])].map(([x, y]) => new THREE.Vector2(x, y)));
  const doors: [number, number, number, number][] = [[0, 3.7, 1.3, 7.7], [-7.53, 2.6, 1.2, 7.2], [7.53, 2.6, 1.2, 7.2], [-12.33, 2.1, 1.2, 7.2], [12.33, 2.1, 1.2, 7.2]];
  for (const [x, span, kk, leg] of doors) wall.holes.push(archHole(span, kk, leg, 6, x, FLOOR));
  const roseY = 19.4;
  const eye = new THREE.Path();
  eye.absarc(0, roseY, 1.95, 0, Math.PI * 2, true);
  wall.holes.push(eye);
  for (const x of [-1.45, 0, 1.45]) wall.holes.push(archHole(1.15, 1.1, x ? 3.6 : 4.2, 4, x, 26.2));
  k.plate('stone', wall, F - 1.4, 1.4, PINK, 20);

  for (const [x, span, kk, leg] of doors) {
    archivolt(k, 'fine', x, FLOOR, span, kk, leg, F, x ? 0.42 : 0.6);
    if (Math.abs(x) < 10) k.decal('glass', archShape(span, kk, leg, 6, x, FLOOR), F - 0.75, x ? DOOR_SIDE : DOOR_MAIN);
    if (!x) continue;
    // White spandrel panels over the side doors
    const top = 12.9, w = Math.abs(x) > 10 ? 1.25 : 1.75;
    for (const s of [-1, 1]) k.plate('fine', new THREE.Shape([[0.12, 11.9], [w, 10.4], [w, top], [0.12, top]].map(([a, b]) => new THREE.Vector2(x + s * a, b))), F, 0.1, TRIM);
  }
  // Rose window
  k.add('fine', new THREE.TorusGeometry(2.1, 0.24, 5, 24).translate(0, roseY, F + 0.05), TRIM);
  k.add('fine', new THREE.TorusGeometry(2.4, 0.09, 3, 24).translate(0, roseY, F + 0.05), TRIM);
  k.add('fine', extrude(roseTracery(1.95, 16), 0.2, 16).translate(0, roseY, F - 0.55), TRIM);
  const disc = new THREE.Shape();
  disc.absarc(0, roseY, 1.95, 0, Math.PI * 2, false);
  k.decal('glass', disc, F - 0.6, ROSE);
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) k.plate('fine', new THREE.Shape([[2.35, 2.75], [0.7, 2.75], [1.7, 2.1], [2.35, 1.2]].map(([a, b]) => new THREE.Vector2(sx * a, roseY + sy * b))), F, 0.08, TRIM);

  // Statue niche
  k.box('stone', 4.6, 7.2, 0.3, 0, 29.4, F - 1.3, TRIM);
  for (const x of [-1.45, 0, 1.45]) archivolt(k, 'fine', x, 26.2, 1.15, 1.1, x ? 3.6 : 4.2, F, 0.17);
  k.box('fine', 1.3, 0.8, 1.0, 0, 26.6, F + 0.35, TRIM);
  k.at(0, 27.0, F + 0.3, 0, () => k.add('fine', statue(3.6, true), TRIM));
  for (const x of [-1.6, 0, 1.6]) medallion(k, x, 34.7, 0.6, F, false);

  for (const s of [-1, 1]) {
    // Piers, each finished with a cornice and pinnacle
    const pier = (p: number[], top: number, d: number) => k.box('stone', p[1] - p[0], top, d, s * (p[0] + p[1]) / 2, top / 2, F + d / 2 - 0.05, PINK);
    pier(P1, 36.3, 0.85); pier(P2, 30.4, 0.6); pier(P3, 25.2, 0.6); pier(P4, 19.8, 0.45);
    k.box('stone', 2.16, 19.8, 2.6, s * 14.92, 9.9, F - 1.3, PINK);
    for (const [p, y, z, r] of [[P2, 30.4, F - 0.4, 0.75], [P3, 25.2, F - 0.4, 0.78], [P4, 19.8, F - 0.7, 1.12]] as const) {
      const x = (s * (p[0] + p[1])) / 2;
      cornice(k, x, y, z, r, 0.9);
      pinnacle(k, x, y + 0.95, z, 6.6, r * 0.62);
      medallion(k, x, y - 0.9, 0.42, z + r + 0.28, false);
    }
    // Swept gable copings
    for (const [from, to] of [[2, 6], [7, 12]]) for (let i = from; i < to; i++) {
      const a = right[i], b = right[i + 1], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      k.add('stone', new THREE.BoxGeometry(len + 0.14, 0.36, 1.9).rotateZ(Math.atan2(b[1] - a[1], s * (b[0] - a[0]))).translate((s * (a[0] + b[0])) / 2, (a[1] + b[1]) / 2 + 0.1, F - 0.7), TRIM);
    }
    // Stringcourses, corbel tables, arcades and medallions of the side bays
    for (const [a, b, n] of [[P2[1], P3[0], 4], [P3[1], P4[0], 3]] as const) {
      const x0 = Math.min(s * a, s * b), x1 = Math.max(s * a, s * b), w = x1 - x0, c = (x0 + x1) / 2;
      for (const y of [14.1, n === 4 ? 19.2 : 19.7]) k.box('fine', w, 0.36, 0.55, c, y, F + 0.2, TRIM);
      corbels(k, x0, x1, 13.95, F);
      arcade(k, x0 + 0.15, x1 - 0.15, n, 14.4, n === 4 ? 19.0 : 19.5, F);
    }
    const bx0 = s > 0 ? P2[1] : -P3[0];
    k.box('fine', 4.02, 0.4, 0.6, s * 7.53, 25.1, F + 0.15, TRIM);
    corbels(k, bx0, bx0 + 4.02, 24.9, F);
    medallion(k, s * 7.53, 21.9, 1.45, F);
    medallion(k, s * 6.3, 26.1, 0.45, F, false);
    medallion(k, s * 11.6, 20.9, 0.4, F, false);
    for (const [p, y, d] of [[P1, 14.1, 0.85], [P1, 25.1, 0.85], [P2, 14.1, 0.6], [P2, 25.1, 0.6]] as const) k.box('fine', p[1] - p[0] + 0.24, 0.34, 0.3, (s * (p[0] + p[1])) / 2, y, F + d, TRIM);
    k.box('fine', 0.86, 0.34, 0.4, s * 3.97, 14.1, F + 0.15, TRIM);
  }
  for (const y of [14.1, 25.1]) { k.box('fine', 4.94, 0.4, 0.6, 0, y, F + 0.2, TRIM); corbels(k, -2.47, 2.47, y - 0.15, F); }
}

function buildTower(k: Kit): void {
  const cz = F - 3.5;
  k.box('stone', 7.0, 15.3, 7.0, 0, 28.6, cz - 0.05, PINK);
  cornice(k, 0, 36.0, cz, 3.65, 1.3);
  k.box('stone', 5.3, 13.4, 5.3, 0, 43.9, cz, DARK);
  for (let i = 0; i < 4; i++) k.at(0, 0, cz, (i * Math.PI) / 2, () => {
    const Z = 3.3, y = 37.4;
    if (i) { medallion(k, 0, 34, 1.1, 3.45); k.box('fine', 7.2, 0.35, 0.3, 0, 32, 3.45, TRIM); corbels(k, -3.4, 3.4, 31.8, 3.45); }
    // Belfry wall: twin louvred lancets under a quatrefoil, all inside one tall arch
    const w = new THREE.Shape([[-3.3, y], [3.3, y], [3.3, 50.2], [0, 52.6], [-3.3, 50.2]].map(([a, b]) => new THREE.Vector2(a, b)));
    for (const x of [-0.88, 0.88]) w.holes.push(archHole(1.35, 1.1, 5.6, 4, x, y + 0.7));
    k.plate('stone', w, Z - 0.6, 0.6, PINK);
    for (const x of [-0.88, 0.88]) {
      archivolt(k, 'fine', x, y + 0.7, 1.35, 1.1, 5.6, Z, 0.2);
      for (let l = 0; l < 9; l++) k.add('fine', new THREE.PlaneGeometry(1.35, 0.66).rotateX(-0.6).translate(x, y + 1.15 + l * 0.62, Z - 0.35), BLUSH);
    }
    archivolt(k, 'fine', 0, y + 0.7, 3.75, 1.02, 7.2, Z, 0.26);
    k.add('fine', new THREE.TorusGeometry(0.98, 0.13, 4, 20).translate(0, 46.6, Z + 0.08), TRIM);
    medallion(k, 0, 46.6, 0.8, Z);
    for (const s of [-1, 1]) {
      // Fluted corner pilasters
      k.box('stone', 0.95, 12.2, 0.4, s * 2.83, y + 6.1, Z + 0.15, PINK);
      for (const f of [-0.3, 0, 0.3]) k.box('fine', 0.13, 9.4, 0.1, s * 2.83 + f, y + 5.2, Z + 0.38, TRIM);
      k.box('fine', 1.15, 0.8, 0.5, s * 2.83, y + 10.7, Z + 0.2, TRIM);
      k.add('stone', new THREE.BoxGeometry(4.2, 0.42, 0.95).rotateZ(s * -0.63).translate(s * 1.65, 51.7, Z + 0.1), TRIM);
    }
  });
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    cornice(k, sx * 2.75, 49.5, cz + sz * 2.75, 0.75, 1.1);
    pinnacle(k, sx * 2.8, 50.7, cz + sz * 2.8, 5.8, 0.52);
  }
  // Spire with white arrises
  k.add('stone', polyLathe([[3.0, 50.4], [2.72, 51.6], [0.24, 62.5]], 8).translate(0, 0, cz), PINK);
  for (let i = 0; i < 8; i++) {
    const a = Math.PI / 8 + (i / 8) * Math.PI * 2, c = Math.cos(Math.PI / 8);
    k.add('fine', rod(new THREE.Vector3((Math.cos(a) * 2.72) / c, 51.6, cz + (Math.sin(a) * 2.72) / c), new THREE.Vector3((Math.cos(a) * 0.24) / c, 62.5, cz + (Math.sin(a) * 0.24) / c), 0.11, 0.07, 4), TRIM);
  }
  k.add('stone', new THREE.SphereGeometry(0.42, 8, 6).translate(0, 62.8, cz), TRIM);
  k.box('stone', 0.36, 4.0, 0.36, 0, 64.8, cz, TRIM);
  k.box('stone', 2.7, 0.36, 0.36, 0, 65.4, cz, TRIM);
  // Weathervane and the rooster that names the church
  k.add('stone', new THREE.CylinderGeometry(0.06, 0.08, 3.4, 5).translate(0, 68.2, cz), DARK);
  k.box('stone', 1.5, 0.07, 0.07, 0, 67.3, cz, DARK);
  k.box('stone', 0.07, 0.07, 1.5, 0, 67.3, cz, DARK);
  const r = new THREE.Shape();
  r.moveTo(-0.12, 0);
  r.quadraticCurveTo(-0.5, 0.25, -0.62, 0.6);
  r.bezierCurveTo(-0.9, 0.55, -1.25, 0.75, -1.2, 1.35);
  r.bezierCurveTo(-0.95, 1.05, -0.8, 1.1, -0.72, 1.5);
  r.bezierCurveTo(-0.5, 1.15, -0.35, 0.95, 0.05, 0.98);
  r.quadraticCurveTo(0.3, 1.1, 0.38, 1.5);
  r.lineTo(0.42, 1.72); r.lineTo(0.52, 1.6); r.lineTo(0.6, 1.76); r.lineTo(0.68, 1.58);
  r.lineTo(0.95, 1.42); r.lineTo(0.72, 1.36); r.lineTo(0.7, 1.16);
  r.quadraticCurveTo(0.72, 0.5, 0.2, 0.18);
  r.lineTo(0.12, 0);
  k.at(0, 67.9, cz, 0.35, () => k.plate('stone', r, -0.09, 0.18, DARK, 4));
}

function buildBody(k: Kit): void {
  const len = F - 1.4 - REAR, mid = (F - 1.4 + REAR) / 2, bays = 8, pitch = len / bays;
  k.box('stone', 18.6, 21, len, 0, 10.5, mid, PINK);
  k.box('stone', 19.4, 0.7, len, 0, 20.9, mid, TRIM);
  // Granite platform: verandah floor and steps down to the yard on the three open sides
  for (let i = 0; i < 6; i++) k.box('trim', 34 + i * 0.8, 0.32, len + 6 + i * 0.7, 0, FLOOR - 0.16 - i * 0.32, mid + 1.6 + i * 0.35, GRANITE);
  k.box('stone', 34, 5, len + 2, 0, -2.6, mid, GRANITE);

  // Clay-tiled nave roof, lean-to aisles
  const slope = (w: number, d: number, pts: [number, number, number][]) => {
    const g = new THREE.BufferGeometry();
    const [a, b, c, e] = pts;
    g.setAttribute('position', new THREE.Float32BufferAttribute([...a, ...b, ...c, ...a, ...c, ...e], 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, d, 0, d, w, 0, 0, d, w, 0, w], 2));
    g.computeVertexNormals();
    k.add('tile', g, undefined, true);
  };
  const zf = F - 1.3, zr = REAR - 0.5;
  for (const s of [-1, 1]) {
    const e: [number, number, number][] = [[s * 10, 20.7, zf], [s * 10, 20.7, zr], [0, 28.6, zr], [0, 28.6, zf]];
    slope(12.7, len, s > 0 ? [e[0], e[1], e[2], e[3]] : [e[1], e[0], e[3], e[2]]);
    const a: [number, number, number][] = [[s * 15.5, 15.6, zf], [s * 15.5, 15.6, REAR], [s * 9.3, 18.1, REAR], [s * 9.3, 18.1, zf]];
    slope(6.7, len, s > 0 ? [a[0], a[1], a[2], a[3]] : [a[1], a[0], a[3], a[2]]);
  }
  k.box('stone', 0.5, 0.35, len + 0.6, 0, 28.7, mid, BLUSH);

  for (const s of [-1, 1]) k.at(0, 0, mid, (s * Math.PI) / 2, () => {
    // Open verandah arcade along the yard
    const X = 16, span = pitch - 1.5, rise = archRise(span, 0.95), leg = 13.6 - FLOOR - rise;
    const w = new THREE.Shape([[-len / 2, 0], [len / 2, 0], [len / 2, 16], [-len / 2, 16]].map(([a, b]) => new THREE.Vector2(a, b)));
    for (let b = 0; b < bays; b++) w.holes.push(archHole(span, 0.95, leg, 6, -len / 2 + pitch * (b + 0.5), FLOOR));
    k.plate('stone', w, X - 0.8, 0.8, PINK);
    k.box('stone', len, 0.55, 1.4, 0, 15.9, X - 0.3, TRIM);
    k.box('fine', len, 0.25, 0.25, 0, 14.5, X + 0.08, TRIM);
    k.box('stone', len, 11.5, 0.12, 0, 7.4, 9.32, PLASTER);
    k.box('stone', len, 0.15, 6.4, 0, 14.4, 12.4, PLASTER);
    for (let b = 0; b <= bays; b++) {
      const x = -len / 2 + pitch * b;
      if (b && b < bays) {
        k.box('stone', 1.15, 15.6, 0.7, x, 7.8, X + 0.25, PINK);
        k.box('fine', 1.6, 0.4, 1.5, x, FLOOR + leg, X - 0.15, TRIM);
        k.box('fine', 1.4, 0.5, 1.0, x, 1.2, X + 0.25, TRIM);
        k.box('stone', 1.35, 0.35, 1.0, x, 15.3, X + 0.3, TRIM);
        k.add('stone', polyLathe([[0.5, 16.1], [0.5, 16.9], [0.62, 17], [0.62, 17.2], [0.05, 18.9]]).translate(x, 0, X), PINK);
        // Clerestory buttress
        k.box('stone', 0.9, 4.2, 1.1, x, 18.4, 9.7, PINK);
        k.box('fine', 1.1, 0.28, 1.4, x, 20.35, 9.7, TRIM);
      }
      if (b === bays) continue;
      const c = x + pitch / 2;
      const s2 = archShape(span + 0.6, 0.95, leg, 6, c, FLOOR);
      s2.holes.push(archHole(span, 0.95, leg, 6, c, FLOOR));
      k.relief('fine', s2, X + 0.06, TRIM);
      // Stained glass: tall lancets behind the verandah, small pairs in the clerestory
      if (b % 3 === 1) k.decal('glass', archShape(2.2, 1.1, 5.2, 5, c, FLOOR), 9.42, DOOR_SIDE);
      else k.decal('glass', archShape(2.0, 1.1, 5.6, 5, c, 3.2), 9.42, LANCET);
      archivolt(k, 'fine', c, b % 3 === 1 ? FLOOR : 3.2, b % 3 === 1 ? 2.2 : 2.0, 1.1, b % 3 === 1 ? 5.2 : 5.6, 9.38, 0.22, false);
      for (const o of [-0.95, 0.95]) {
        k.decal('glass', archShape(0.95, 1.1, 1.1, 4, c + o, 18.4), 9.36, LANCET);
        archivolt(k, 'fine', c + o, 18.4, 0.95, 1.1, 1.1, 9.3, 0.16, false);
      }
    }
  });

  // East-end elevation: stepped gable, flanking lancets and a five-sided glazed apse
  k.at(0, 0, REAR, Math.PI, () => {
    const pts: [number, number][] = [[16, 0], [16, 17], [10.6, 17.6], [10.6, 22], [9.4, 22], [0, 30.4]];
    const w = new THREE.Shape([...pts, ...pts.slice(0, 5).reverse().map(([x, y]): [number, number] => [-x, y])].map(([x, y]) => new THREE.Vector2(x, y)));
    k.plate('stone', w, -0.5, 1.1, PINK);
    for (const s of [-1, 1]) {
      k.add('stone', new THREE.BoxGeometry(12.7, 0.4, 1.7).rotateZ(-s * Math.atan2(8.4, 9.4)).translate(s * 4.7, 26.3, 0.1), TRIM);
      k.box('stone', 5.6, 0.45, 1.6, s * 13.3, 17.3, 0.1, TRIM);
      for (const [x, top] of [[10, 22], [15.2, 17]]) {
        k.box('stone', 1.5, top, 1.3, s * x, top / 2, 0.8, PINK);
        k.box('fine', 1.75, 0.4, 1.6, s * x, 9.4, 0.8, TRIM);
        cornice(k, s * x, top - 0.1, 0.4, 0.75, 0.8);
        pinnacle(k, s * x, top + 0.8, 0.4, 5.4, 0.5);
      }
      k.decal('glass', archShape(2.0, 1.1, 6.4, 5, s * 12.6, 3), 0.64, LANCET);
      archivolt(k, 'fine', s * 12.6, 3, 2.0, 1.1, 6.4, 0.6, 0.3);
      k.box('fine', 3.7, 0.36, 0.4, s * 12.6, 13.4, 0.75, TRIM);
      corbels(k, s * 12.6 - 1.85, s * 12.6 + 1.85, 13.2, 0.6);
      medallion(k, s * 12.6, 15.2, 0.9, 0.6);
    }
    medallion(k, 0, 25.4, 1.7, 0.6);
    const R = 7.2, H = 16.4, n = 5;
    k.add('stone', new THREE.CylinderGeometry(R, R, H, n, 1, true, -Math.PI / 2, Math.PI).toNonIndexed().translate(0, H / 2, 0.4), PINK);
    const cone = new THREE.CylinderGeometry(0.1, R + 0.7, 6.2, n, 1, true, -Math.PI / 2, Math.PI).toNonIndexed();
    cone.computeVertexNormals();
    k.add('tile', cone.translate(0, H + 3.3, 0.4));
    const ap = R * Math.cos(Math.PI / 10), side = 2 * R * Math.sin(Math.PI / 10);
    for (let i = 0; i <= n; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / n;
      if (i && i < n) k.at(Math.sin(a) * R, 0, 0.4 + Math.cos(a) * R, a, () => {
        k.box('stone', 0.95, 14.6, 1.2, 0, 7.3, 0.3, PINK);
        for (const y of [6.4, 11.4]) k.box('fine', 1.2, 0.32, 1.5, 0, y, 0.32, TRIM);
        cornice(k, 0, 14.5, 0.3, 0.55, 0.6);
        pinnacle(k, 0, 15.2, 0.3, 4.4, 0.4);
      });
      if (i === n) continue;
      const m = a + Math.PI / (2 * n);
      k.at(Math.sin(m) * ap, 0, 0.4 + Math.cos(m) * ap, m, () => {
        k.decal('glass', archShape(1.9, 1.1, 7.6, 5, 0, 3.2), 0.05, LANCET);
        archivolt(k, 'fine', 0, 3.2, 1.9, 1.1, 7.6, 0.01, 0.3);
        k.box('fine', 0.13, 8.8, 0.16, 0, 7.4, 0.1, TRIM);
        k.box('fine', side - 0.9, 0.3, 0.35, 0, 2.7, 0.1, TRIM);
        corbels(k, -side / 2 + 0.4, side / 2 - 0.4, 15.6, 0);
        k.box('stone', side + 0.3, 0.7, 0.8, 0, H, 0.1, TRIM);
      });
    }
  });
}

function buildYard(k: Kit, ground: (x: number, z: number) => number): void {
  const put = (x: number, z: number, ry: number, fn: () => void) => k.at(x, ground(x, z), z, ry, fn);
  // Rockwork grotto of Our Lady of Lourdes
  put(18.6, 21, -Math.PI / 2 - 0.35, () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const rock = (x: number, y: number, z: number, r: number) => {
      const g = new THREE.IcosahedronGeometry(r, 1), p = g.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const f = 0.72 + 0.5 * Math.abs(Math.sin(p.getX(i) * 3.1 + x * 5) * Math.cos(p.getY(i) * 2.7 + p.getZ(i) * 3.3 + y));
        p.setXYZ(i, p.getX(i) * f, p.getY(i) * f, p.getZ(i) * f);
      }
      g.computeVertexNormals();
      k.add('trim', g.rotateY(rnd() * 6).translate(x, y, z), ROCK.clone().multiplyScalar(0.8 + rnd() * 0.35));
    };
    for (let i = 0; i <= 8; i++) { const a = (i / 8) * Math.PI; rock(Math.cos(a) * 3.1, 0.3 + Math.sin(a) * 4.5, 0.3 * Math.sin(i * 2), 1.35 + rnd() * 0.35); }
    for (const [x, y, r] of [[-1.6, 1.6, 1.9], [1.6, 1.6, 1.9], [0, 3.4, 2], [-3.9, 0.3, 1.3], [3.9, 0.3, 1.2]]) rock(x, y, -1.7, r);
    k.box('trim', 3.4, 0.7, 2.2, 0, 0.25, 1.2, ROCK);
    k.at(0, 0.6, 0.9, 0, () => { k.add('trim', statue(2.4), TRIM); k.box('fine', 0.5, 0.9, 0.05, 0, 1.0, 0.42, BLUE); });
    for (const x of [-1.5, -0.9, 0.9, 1.5]) k.add('fine', new THREE.IcosahedronGeometry(0.28, 0).translate(x, 0.8, 1.9), new THREE.Color(x < 0 ? 0xe8547a : 0xf3c742));
  });
  // Marble apostles, clipped trees and five-globe lamp standards flanking the forecourt
  for (const s of [-1, 1]) {
    put(s * 13.5, 18, 0, () => { k.add('trim', polyLathe([[1, -0.6], [1, 0.4], [0.75, 0.55], [0.75, 1.5], [0.9, 1.6]]), TRIM); k.at(0, 1.6, 0, 0, () => k.add('trim', statue(3.2, s > 0), TRIM)); });
    for (const z of [17.2, 26]) put(s * (z < 20 ? 5 : 9), z, 0, () => {
      k.add('trim', polyLathe([[0.5, -0.3], [0.65, 0.6]]), GRANITE);
      for (const [y, r] of [[1.3, 0.95], [2.3, 0.78], [3.15, 0.58], [3.85, 0.36]]) k.add('trim', new THREE.IcosahedronGeometry(r, 1).scale(1, 0.8, 1).translate(0, y, 0), LEAF);
    });
    for (const z of [22, 29]) put(s * 6.6, z, 0, () => {
      k.add('fine', new THREE.CylinderGeometry(0.08, 0.16, 4.8, 6).translate(0, 2.3, 0), IRON);
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * 6.283, x = Math.cos(a) * 0.7, zz = Math.sin(a) * 0.7;
        k.add('fine', rod(new THREE.Vector3(0, 4.2, 0), new THREE.Vector3(x, 4.7, zz), 0.035), IRON);
        k.add('lamp', new THREE.SphereGeometry(0.24, 6, 4).translate(x, 4.95, zz));
      }
    });
    // Railings with pink piers along the street
    for (let i = 0; i < 4; i++) {
      const x = s * (6 + i * 5);
      put(x, 31.5, 0, () => { k.add('trim', polyLathe([[0.42, -1], [0.42, 1.9], [0.58, 2], [0.58, 2.2], [0.05, 2.8]]), i ? PINK : TRIM); });
      if (i < 3) {
        const x1 = x + s * 5, a = ground(x, 31.5), b = ground(x1, 31.5);
        for (const h of [0.35, 1.6]) k.add('fine', rod(new THREE.Vector3(x, a + h, 31.5), new THREE.Vector3(x1, b + h, 31.5), 0.05, 0.05, 4), IRON);
        for (let j = 1; j < 14; j++) { const t = j / 14, y = a + (b - a) * t; k.add('fine', rod(new THREE.Vector3(x + (x1 - x) * t, y + 0.2, 31.5), new THREE.Vector3(x + (x1 - x) * t, y + 1.8, 31.5), 0.03, 0.02, 3), IRON); }
      }
    }
  }
}

/** Da Nang Cathedral (Nhà thờ Con Gà, 1923), modelled bay by bay from photographs of the Trần Phú front */
export function buildCathedral(world: WorldQuery, x: number, z: number): LandmarkPart {
  const g = new THREE.Group();
  g.name = 'PinkCathedral';
  g.position.set(x, 0, z);
  g.rotation.y = Math.PI / 2;
  g.position.y = highestGround(world, g, [-17, REAR - 7, 17, F + 2]);
  g.updateWorldMatrix(true, false);
  const v = new THREE.Vector3();
  const ground = (lx: number, lz: number) => { g.localToWorld(v.set(lx, 0, lz)); return world.getTerrainHeight(v.x, v.z) - g.position.y; };

  const k = new Kit();
  buildFacade(k);
  buildTower(k);
  buildBody(k);
  buildYard(k, ground);

  const uNight = { value: 0 };
  const S = Assets.surfaces;
  const scaled = (t: THREE.Texture, r: number) => { const c = t.clone(); c.repeat.set(r, r); c.needsUpdate = true; return c; };
  const stone = floodlitMaterial({ normalMap: scaled(S.plaster.nor, 0.3), normalScale: new THREE.Vector2(0.4, 0.4), roughness: 0.82 }, uNight, 24, 0.15, 0xffe3c8);
  const fine = floodlitMaterial({ roughness: 0.78 }, uNight, 24, 0.15, 0xffe3c8);
  stone.userData.base.value = fine.userData.base.value = g.position.y;
  const tile = new THREE.MeshStandardMaterial({ map: scaled(S.rooftile.diff, 0.28), normalMap: scaled(S.rooftile.nor, 0.28), color: 0xb9aca2, roughness: 0.8, side: THREE.DoubleSide });
  const atlas = buildAtlas();
  const glass = new THREE.MeshStandardMaterial({ map: atlas.map, emissiveMap: atlas.glow, emissive: 0xffe2b4, roughness: 0.3, metalness: 0.05 });
  const lamp = new THREE.MeshStandardMaterial({ color: 0xf6f2e6, emissive: 0xffdca0, roughness: 0.3 });
  const paving = new THREE.MeshStandardMaterial({ map: scaled(S.concrete.diff, 0.12), normalMap: scaled(S.concrete.nor, 0.12), color: new THREE.Color(1.75, 1.65, 1.55), roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const yard = new THREE.Mesh(drapedPaving(world, g, [-22, F + 1, 22, 32], 3), paving);
  yard.receiveShadow = true;

  g.add(k.build('stone', stone, true), k.build('trim', stone, false), k.build('tile', tile, true), yard);
  g.add(nearOnly(400, [k.build('fine', fine, false), k.build('glass', glass, false), k.build('lamp', lamp, false, false)]));

  solidBox(world, g, 0, (F + REAR) / 2 + 0.5, 34, F - REAR + 3, -5, 19);
  solidBox(world, g, 0, (F + REAR) / 2, 18.6, F - REAR, 0, 25);
  solidBox(world, g, 0, F - 3.5, 7.2, 7.2, 0, 60);
  solidRound(world, g, 0, REAR, 7.6, -5, 17);
  solidRound(world, g, 18.6, 21, 3.4, -5, 6);
  for (const s of [-1, 1]) {
    solidRound(world, g, s * 13.5, 18, 1, -5, 5, true);
    solidBox(world, g, s * 13.5, 31.5, 15, 0.5, -5, 2.5, true);
  }

  return {
    group: g,
    update(_dt, _t, night) {
      uNight.value = night;
      glass.emissiveIntensity = 0.03 + night * 1.5;
      lamp.emissiveIntensity = night * 3;
    },
  };
}

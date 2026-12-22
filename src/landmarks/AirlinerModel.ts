import * as THREE from 'three';
import { quality } from '../render/quality';
import { PartKit, canvasTexture, gridSurface, type P3 } from './partKit';

/**
 * Parametric jet airliner: lofted fuselage with a drooped nose and swept-up tail cone, aerofoil-section wings with
 * sharklets or raked tips, turbofans with real intakes, fan discs and exhaust cones, and full landing gear.
 * Nose points along -Z, wheels rest on y = 0, z = 0 is mid-fuselage.
 */
export interface AirlinerSpec {
  length: number;
  span: number;
  /** Fuselage radius */
  r: number;
  /** Fuselage centreline above the ground */
  cy: number;
  /** Root / kink / tip chords and kink position as a fraction of half span */
  chords: [number, number, number];
  kink: number;
  /** Leading edge at the root, metres behind the nose */
  wingAt: number;
  /** Leading-edge sweep (tangent) */
  sweep: number;
  engineR: number;
  engineL: number;
  engineX: number;
  raked: boolean;
  bogie: 1 | 2;
}

export const A320: AirlinerSpec = { length: 37.6, span: 35.8, r: 2.02, cy: 3.75, chords: [6.9, 4.0, 1.6], kink: 0.37, wingAt: 11.6, sweep: 0.5, engineR: 1.12, engineL: 4.6, engineX: 5.75, raked: false, bogie: 1 };
export const A321: AirlinerSpec = { ...A320, length: 44.5, wingAt: 15.2 };
export const B787: AirlinerSpec = { length: 62.8, span: 60.1, r: 2.92, cy: 4.95, chords: [12.4, 7.2, 2.1], kink: 0.35, wingAt: 20.2, sweep: 0.66, engineR: 1.78, engineL: 6.6, engineX: 9.9, raked: true, bogie: 2 };

/** Invented carriers that echo the colours seen at Da Nang without copying any real airline's marks */
export interface Livery {
  name: string;
  body: string;
  belly: string;
  tail: string;
  accent: string;
  text: string;
  engine: number;
  style: 'lotus' | 'sweep' | 'wave';
}

export const LIVERIES: Record<'songHan' | 'myKhe' | 'baNa' | 'sonTra', Livery> = {
  songHan: { name: 'SÔNG HÀN AIRLINES', body: '#0b5a74', belly: '#eef2f3', tail: '#0b5a74', accent: '#d9a83a', text: '#f0d79a', engine: 0x0b5a74, style: 'lotus' },
  myKhe: { name: 'mykhe jet', body: '#f7f7f5', belly: '#f7f7f5', tail: '#d3202a', accent: '#f6c21c', text: '#d3202a', engine: 0xd3202a, style: 'sweep' },
  baNa: { name: 'BÀ NÀ AIR', body: '#f6f8f7', belly: '#e9eeec', tail: '#1c7a4a', accent: '#1f4f8f', text: '#1f4f8f', engine: 0xf2f4f4, style: 'wave' },
  sonTra: { name: 'SƠN TRÀ PACIFIC', body: '#f8f8f8', belly: '#dfe4e8', tail: '#f08a24', accent: '#5b2a86', text: '#5b2a86', engine: 0x5b2a86, style: 'sweep' },
};

const noseLen = (s: AirlinerSpec) => s.r * 3.05;
const tailLen = (s: AirlinerSpec) => s.length * 0.3;

/** Half-width and centreline offset of the fuselage d metres behind the nose */
function section(s: AirlinerSpec, d: number): { r: number; y: number } {
  const n = noseLen(s), t = tailLen(s);
  if (d < n) {
    const u = 1 - d / n;
    return { r: s.r * Math.max(0.02, Math.pow(1 - Math.pow(u, 2.2), 0.54)), y: -0.25 * s.r * u * u };
  }
  if (d > s.length - t) {
    const u = (d - (s.length - t)) / t;
    const r = s.r * (1 - 0.9 * Math.pow(u, 1.55));
    return { r, y: (s.r - r) * 0.74 };
  }
  return { r: s.r, y: 0 };
}

/** Texture layout: fuselage fills the top 3/4 (x = length, y = angle round the hull from belly to belly), fin the strip below */
const FUS_V = 0.75;

function liveryTexture(s: AirlinerSpec, l: Livery): THREE.CanvasTexture {
  const W = quality.level === 'low' ? 1024 : 2048, H = W / 2;
  const t = canvasTexture(W, H, (c) => {
    const fh = H * FUS_V;
    const px = W / s.length;
    const X = (d: number) => d * px;
    /** Angle in turns from the belly (0..1); 0.25 = left side, 0.5 = crown, 0.75 = right side */
    const Y = (a: number) => a * fh;
    const m = fh / (2 * Math.PI * s.r); // pixels per metre round the hull
    c.fillStyle = l.body;
    c.fillRect(0, 0, W, fh);
    for (const [y0, dir] of [[0, 1], [fh, -1]] as const) {
      c.fillStyle = l.belly;
      c.beginPath();
      c.moveTo(0, y0);
      c.lineTo(0, y0 + dir * fh * 0.17);
      c.lineTo(W * 0.62, y0 + dir * fh * 0.17);
      c.quadraticCurveTo(W * 0.82, y0 + dir * fh * 0.15, W, y0);
      c.fill();
      if (l.style === 'lotus') {
        c.strokeStyle = l.accent;
        c.lineWidth = fh * 0.012;
        c.beginPath();
        c.moveTo(0, y0 + dir * fh * 0.175);
        c.lineTo(W * 0.62, y0 + dir * fh * 0.175);
        c.quadraticCurveTo(W * 0.82, y0 + dir * fh * 0.155, W, y0 + dir * fh * 0.01);
        c.stroke();
      }
    }
    // Tail colour wraps on to the rear fuselage
    if (l.style !== 'lotus') {
      const band = (x0: number, col: string) => {
        c.fillStyle = col;
        c.beginPath();
        c.moveTo(W, 0);
        c.lineTo(W * (x0 + 0.13), 0);
        c.quadraticCurveTo(W * (x0 + 0.05), fh * 0.3, W * x0, fh * 0.5);
        c.quadraticCurveTo(W * (x0 + 0.05), fh * 0.7, W * (x0 + 0.13), fh);
        c.lineTo(W, fh);
        c.fill();
      };
      band(0.735, l.accent);
      band(0.76, l.tail);
    }
    // Panel joints
    c.strokeStyle = 'rgba(40,50,60,0.13)';
    c.lineWidth = 1;
    for (let d = noseLen(s) * 0.9; d < s.length; d += 3.1) { c.beginPath(); c.moveTo(X(d), 0); c.lineTo(X(d), fh); c.stroke(); }

    const wing = s.wingAt + s.chords[0] * 0.5;
    const doors = [noseLen(s) * 0.89, s.length - tailLen(s) * 0.62];
    if (s.length > 40) doors.push(s.wingAt - 1.6);
    if (s.length > 60) doors.push(s.wingAt + s.chords[0] + 3);
    for (const side of [0.25, 0.75]) {
      const up = side < 0.5 ? 1 : -1;
      const row = side + up * (0.42 / (2 * Math.PI * s.r));
      // Cabin windows
      const w = Math.max(2.4, 0.25 * px), h = 0.36 * m;
      for (let d = noseLen(s) * 1.08; d < s.length - tailLen(s) * 0.66; d += 0.53) {
        if (doors.some((q) => Math.abs(q - d) < 0.75)) continue;
        c.fillStyle = 'rgba(225,230,233,0.9)';
        c.fillRect(X(d) - w * 0.72, Y(row) - h * 0.66, w * 1.44, h * 1.32);
        c.fillStyle = '#141c24';
        c.fillRect(X(d) - w / 2, Y(row) - h / 2, w, h);
      }
      for (const d of doors) {
        const low = side - up * (0.62 / (2 * Math.PI * s.r)), dh = 1.86 * m;
        c.strokeStyle = l.style === 'lotus' ? 'rgba(230,238,240,0.75)' : 'rgba(60,70,82,0.8)';
        c.lineWidth = Math.max(1.4, 0.07 * px);
        c.strokeRect(X(d - 0.42), up > 0 ? Y(low) : Y(low) - dh, X(0.84), dh);
        c.fillStyle = '#141c24';
        c.fillRect(X(d) - w * 0.4, Y(row) - h * 0.4, w * 0.8, h * 0.8);
      }
      // Overwing exits
      for (const d of [wing - 0.6, wing + 0.6]) { c.strokeStyle = 'rgba(70,80,92,0.7)'; c.lineWidth = 1.2; c.strokeRect(X(d - 0.28), Y(row) - 0.5 * m, X(0.56), m); }
      // Titles above the windows; right side reads nose-to-tail the other way round
      c.save();
      const size = (l.style === 'lotus' ? 0.92 : 1.25) * m;
      c.translate(X(noseLen(s) * 1.25 + s.length * 0.13), Y(side + up * (((s.r > 2.5 ? 1.0 : 1.34) + size / m / 2) / (2 * Math.PI * s.r))));
      c.scale((px / m) * (side < 0.5 ? 1 : -1), side < 0.5 ? -1 : 1);
      c.fillStyle = l.text;
      c.font = `${l.style === 'sweep' ? 'italic ' : ''}800 ${size}px "Segoe UI", Arial, sans-serif`;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(l.name, 0, 0, s.length * 0.27 * m);
      c.restore();

      // Flight-deck glazing: three panes a side
      const N = noseLen(s);
      const A = (deg: number) => (side < 0.5 ? deg / 360 : 1 - deg / 360);
      const pane = (pts: [number, number][]) => {
        c.fillStyle = '#0c1218';
        c.beginPath();
        pts.forEach(([d, a], i) => (i ? c.lineTo(X(d * N), Y(A(a))) : c.moveTo(X(d * N), Y(A(a)))));
        c.closePath();
        c.fill();
        c.strokeStyle = '#59636c';
        c.lineWidth = 1.2;
        c.stroke();
      };
      pane([[0.235, 128], [0.205, 178], [0.36, 178], [0.375, 134]]);
      pane([[0.245, 122], [0.385, 130], [0.45, 122], [0.42, 110], [0.27, 111]]);
      pane([[0.435, 110], [0.465, 122], [0.545, 119], [0.545, 111]]);
    }
    // Radome joint
    c.strokeStyle = 'rgba(40,50,60,0.3)';
    c.beginPath(); c.moveTo(X(noseLen(s) * 0.16), 0); c.lineTo(X(noseLen(s) * 0.16), fh); c.stroke();

    // Fin artwork
    const y0 = fh, vh = H - fh;
    c.save();
    c.beginPath(); c.rect(0, y0, W, vh); c.clip();
    c.fillStyle = l.tail;
    c.fillRect(0, y0, W, vh);
    const fw = W * 0.25;
    if (l.style === 'lotus') {
      c.fillStyle = l.accent;
      for (let i = -3; i <= 3; i++) {
        c.save();
        c.translate(fw * 0.52, y0 + vh * 0.8);
        c.rotate(i * 0.42);
        c.scale(fw / vh, 1);
        c.beginPath();
        c.moveTo(0, 0);
        c.quadraticCurveTo(vh * 0.13, -vh * 0.3, 0, -vh * (0.62 - Math.abs(i) * 0.07));
        c.quadraticCurveTo(-vh * 0.13, -vh * 0.3, 0, 0);
        c.fill();
        c.strokeStyle = l.tail;
        c.lineWidth = 2.5;
        c.stroke();
        c.restore();
      }
    } else {
      for (let i = 0; i < 3; i++) {
        c.strokeStyle = i === 1 ? '#ffffff' : l.accent;
        c.lineWidth = vh * (l.style === 'wave' ? 0.09 : 0.13);
        c.beginPath();
        c.moveTo(0, y0 + vh * (0.95 - i * 0.24));
        if (l.style === 'wave') c.bezierCurveTo(fw * 0.35, y0 + vh * (0.5 - i * 0.24), fw * 0.6, y0 + vh * (1.2 - i * 0.24), fw, y0 + vh * (0.6 - i * 0.24));
        else c.quadraticCurveTo(fw * 0.6, y0 + vh * (0.85 - i * 0.24), fw, y0 + vh * (0.2 - i * 0.24));
        c.stroke();
      }
    }
    c.restore();
  });
  t.flipY = false;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.anisotropy = quality.anisotropy;
  return t;
}

/** Closed aerofoil outline, x = chord fraction (0 leading edge), y = thickness fraction */
function aerofoil(n: number): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI * 2;
    const x = (1 + Math.cos(a)) / 2;
    const th = 5 * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1036 * x ** 4);
    out.push([x, Math.sin(a) >= 0 ? th * 1.1 : -th * 0.85]);
  }
  return out;
}

interface Station { p: P3; chord: number; t: number; /** Tilt of the section's thickness axis: 0 = up, PI/2 = sideways */ roll: number }

function loftFoil(st: Station[], n: number, side: number): THREE.BufferGeometry {
  const f = aerofoil(n);
  return gridSurface(n, st.length - 1, (u, v) => {
    const s = st[Math.round(v * (st.length - 1))], [x, y] = f[Math.round(u * n)];
    const h = y * s.t * s.chord;
    return { p: [side * (s.p[0] - Math.sin(s.roll) * h), s.p[1] + Math.cos(s.roll) * h, s.p[2] + x * s.chord], uv: [x, v] };
  }, side < 0);
}

const GREY = 0xb9c0c6, METAL = 0xd5dade, DARK = 0x1c1f23;

function fuselage(s: AirlinerSpec, hi: boolean): THREE.BufferGeometry {
  const n = hi ? 32 : 18;
  const ds: number[] = [];
  const N = noseLen(s), T = tailLen(s);
  const a = hi ? 12 : 6, b = hi ? 10 : 4;
  for (let i = 0; i <= a; i++) ds.push(N * Math.pow(i / a, 1.7));
  for (let i = 0; i <= b; i++) ds.push(s.length - T + (T * i) / b);
  const body = gridSurface(ds.length - 1, n, (u, v) => {
    const d = ds[Math.round(u * (ds.length - 1))], q = section(s, d), an = v * Math.PI * 2;
    return { p: [-Math.sin(an) * q.r, s.cy + q.y - Math.cos(an) * q.r, d - s.length / 2], uv: [d / s.length, v * FUS_V] };
  }, true);
  // Fin: swept, tapered aerofoil standing on the tail cone
  const h = s.r * 2.95, root = s.r * 3.0, tip = s.r * 1.12, z0 = s.length / 2 - s.r * 4.15, y0 = s.cy + s.r * 0.72;
  const f = aerofoil(hi ? 14 : 6), m = f.length - 1;
  const fin = gridSurface(m, 1, (u, v) => {
    const [x, y] = f[Math.round(u * m)], ch = root + (tip - root) * v;
    const z = z0 + v * h * 0.82 + x * ch;
    return { p: [y * 0.1 * ch, y0 + v * h, z], uv: [((z - z0) / (h * 0.82 + tip)) * 0.25, FUS_V + 0.008 + (1 - v) * (1 - FUS_V - 0.012)] };
  }, true);
  const k = new PartKit().add(body, 0xffffff).add(fin, 0xffffff);
  return k.build();
}

function airframe(s: AirlinerSpec, l: Livery, hi: boolean): THREE.BufferGeometry {
  const k = new PartKit();
  const nose = -s.length / 2, half = s.span / 2;
  const wy = s.cy - s.r * 0.58, wz = nose + s.wingAt;
  const [c0, c1, c2] = s.chords;
  const xk = half * s.kink, xt = half * (s.raked ? 0.86 : 0.965);
  const n = hi ? 16 : 6;
  for (const side of [-1, 1]) {
    const at = (x: number, c: number, t: number, roll = 0, dy = 0, dz = 0): Station => ({ p: [x, wy + x * 0.095 + (x / half) ** 2 * 0.5 + dy, wz + x * s.sweep + dz], chord: c, t, roll });
    const st: Station[] = [at(0, c0, 0.135), at(xk, c1, 0.115), at((xk + xt) / 2, (c1 + c2) / 2, 0.105), at(xt, c2, 0.1)];
    if (s.raked) st.push(at(half * 0.95, c2 * 0.72, 0.09, 0, 0.25, 0.8), at(half, c2 * 0.22, 0.08, 0, 0.5, 2.6));
    else {
      st.push(at(xt + 0.35, c2 * 0.9, 0.09, 0.5, 0.12, 0.05), at(xt + 0.6, c2 * 0.76, 0.08, 1.15, 0.6, 0.35), at(xt + 0.95, c2 * 0.34, 0.07, 1.4, 2.3, 1.5));
    }
    k.add(loftFoil(st, n, side), GREY);
    if (!s.raked) k.add(loftFoil(st.slice(-2), n, side), l.tail);
    // Tailplane
    const ty = s.cy + s.r * 0.5, tz = s.length / 2 - s.r * 3.1, th = s.span * 0.174;
    k.add(loftFoil([{ p: [0.1, ty, tz], chord: s.r * 2.1, t: 0.1, roll: 0 }, { p: [th, ty + th * 0.1, tz + th * 0.62], chord: s.r * 0.75, t: 0.09, roll: 0 }], n, side), GREY);

    // Turbofan: nacelle skin, polished lip, dark duct, fan, spinner, core cowl and plug
    const ex = s.engineX, R = s.engineR, L = s.engineL;
    const ey = Math.max(R + 0.55, wy + ex * 0.095 - R * 1.12), ez = wz + ex * s.sweep - L * 0.62;
    const seg = hi ? 24 : 10;
    const lathe = (pts: [number, number][]) => new THREE.LatheGeometry(pts.map(([r, z]) => new THREE.Vector2(r, z)), seg).rotateX(Math.PI / 2);
    const e: P3 = [side * ex, ey, ez];
    k.add(lathe([[R * 0.86, L * 0.7], [R * 0.99, L * 0.52], [R * 1.04, L * 0.3], [R * 1.0, L * 0.07]]), l.engine, e);
    k.add(lathe([[R * 1.0, L * 0.07], [R * 0.95, L * 0.015], [R * 0.9, 0], [R * 0.85, L * 0.03], [R * 0.83, L * 0.08]]), METAL, e);
    k.add(lathe([[R * 0.83, L * 0.08], [R * 0.85, L * 0.24], [0.02, L * 0.25]]), 0x23272c, e);
    k.add(lathe([[0.05, L * 0.7], [R * 0.86, L * 0.7]]), DARK, e);
    k.add(lathe([[0.05, L * 1.08], [R * 0.24, L * 0.92], [R * 0.3, L * 0.84]]), 0x6d6a66, e);
    k.add(lathe([[R * 0.42, L * 0.94], [R * 0.6, L * 0.78], [R * 0.64, L * 0.68]]), 0x9a958e, e);
    if (hi) {
      const blade = new THREE.PlaneGeometry(R * 0.16, R * 0.62);
      for (let i = 0; i < 18; i++) {
        const a = (i / 18) * Math.PI * 2;
        const g = blade.clone().rotateY(Math.PI + 0.7).translate(0, R * 0.52, 0).rotateZ(a);
        k.add(g, 0x7b828a, [e[0], e[1], e[2] + L * 0.2]);
      }
      k.add(new THREE.ConeGeometry(R * 0.24, R * 0.5, 14).rotateX(-Math.PI / 2), 0xe8eaec, [e[0], e[1], e[2] + L * 0.17]);
    }
    // Pylon
    k.add(new THREE.BoxGeometry(0.36, R * 0.62, L * 0.86), GREY, [side * ex, ey + R * 1.08, ez + L * 0.72], [0.1, 0, 0]);

    // Flap-track fairings
    if (hi) for (const q of [0.3, 0.52, 0.72]) {
      const x = half * q, ch = x < xk ? c0 + ((c1 - c0) * x) / xk : c1 + ((c2 - c1) * (x - xk)) / (xt - xk);
      k.add(new THREE.SphereGeometry(1, 8, 6), GREY, [side * x, wy + x * 0.095 + 0.02, wz + x * s.sweep + ch * 0.86], [0.06, 0, 0], [0.2, 0.28, ch * 0.3 + 0.6]);
    }

    // Main gear
    const gx = s.r * 1.9, gz = wz + c0 * (s.raked ? 0.78 : 0.76), wr = s.raked ? 0.66 : 0.58;
    k.bar([side * gx, wr, gz], [side * gx * 0.96, wy, gz - 0.2], s.r * 0.075, 0xc9ced2, 8);
    if (hi) k.bar([side * gx, wr * 2.2, gz], [side * gx * 0.35, wy, gz - 0.1], s.r * 0.04, 0xb4babf);
    k.box(0.07, wy - wr * 2.1, 1.1, GREY, [side * (gx + 0.32), (wy + wr * 2.1) / 2, gz]);
    for (let b = 0; b < s.bogie; b++) for (const wx of [-0.42, 0.42]) {
      const z = gz + (s.bogie === 2 ? (b ? 0.76 : -0.76) : 0);
      if (hi) k.wheel(wr, 0.42, side * gx + wx, wr, z);
      else k.cyl(wr, wr, 0.42, DARK, [side * gx + wx, wr, z], [0, 0, Math.PI / 2], 8);
    }
    if (s.bogie === 2) k.box(0.22, 0.22, 1.7, 0xb4babf, [side * gx, wr, gz]);
    // Navigation light
    k.add(new THREE.SphereGeometry(0.12, 6, 4), side < 0 ? 0xff2020 : 0x20ff50, [side * (xt + 0.2), wy + xt * 0.095 + 0.55, wz + xt * s.sweep + 0.1]);
  }
  // Belly fairing, nose gear, aerials, APU outlet
  k.add(new THREE.SphereGeometry(1, hi ? 16 : 8, hi ? 10 : 5), GREY, [0, s.cy - s.r * 0.62, wz + c0 * 0.55], [0, 0, 0], [s.r * 0.94, s.r * 0.5, c0 * 0.8]);
  const nz = nose + noseLen(s) * 0.93;
  k.bar([0, 0.4, nz], [0, s.cy - s.r * 0.9, nz + 0.15], s.r * 0.055, 0xc9ced2, 8);
  for (const x of [-0.24, 0.24]) k.wheel(0.4, 0.24, x, 0.4, nz);
  if (hi) {
    for (const x of [-0.42, 0.42]) k.box(0.05, 0.75, 1.5, l.style === 'lotus' ? 0xeef2f3 : GREY, [x, s.cy - s.r * 1.12, nz + 0.2]);
    for (const [q, up] of [[0.3, 1], [0.52, 1], [0.42, -1]] as const) k.box(0.05, 0.42, 0.42, 0xe4e7e9, [0, s.cy + up * (s.r + 0.16), nose + s.length * q], [0.3 * up, 0, 0]);
    k.cyl(s.r * 0.1, s.r * 0.12, 0.3, DARK, [0, s.cy + s.r * 0.67, s.length / 2], [Math.PI / 2, 0, 0], 10);
  }
  return k.build();
}

export interface AirlinerModel {
  /** Near and far versions, two draw calls each */
  near: { geo: THREE.BufferGeometry; mat: THREE.Material }[];
  far: { geo: THREE.BufferGeometry; mat: THREE.Material }[];
  spec: AirlinerSpec;
}

let frameMat: THREE.MeshStandardMaterial | null = null;

export function buildAirliner(spec: AirlinerSpec, livery: Livery): AirlinerModel {
  frameMat ??= new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.36, metalness: 0.25, side: THREE.DoubleSide });
  const skin = new THREE.MeshStandardMaterial({ map: liveryTexture(spec, livery), roughness: 0.27, metalness: 0.12 });
  const make = (hi: boolean) => [{ geo: fuselage(spec, hi), mat: skin as THREE.Material }, { geo: airframe(spec, livery, hi), mat: frameMat as THREE.Material }];
  return { near: make(true), far: make(false), spec };
}

/** Where the forward left door sits in model space, for jet bridges and stairs */
export function forwardDoor(s: AirlinerSpec): THREE.Vector3 {
  return new THREE.Vector3(-s.r, s.cy - 0.62, -s.length / 2 + noseLen(s) * 0.89);
}

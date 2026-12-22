import * as THREE from 'three';
import { quality } from '../render/quality';

export const SIGN_COLS = 2;
export const SIGN_ROWS = 14;

/** Layout (2 x 14) is mirrored in the facade shader. Generic Vietnamese shop signage, painted once and sampled by the facade shader */
const SIGNS: [string, string, string, string][] = [
  ['CÀ PHÊ SỮA ĐÁ', 'Sáng · Trưa · Tối', '#3b2316', '#f3dcae'], ['MÌ QUẢNG', 'Đặc sản Đà Nẵng', '#b3261e', '#ffe9b0'],
  ['NHÀ THUỐC', 'Tư vấn miễn phí', '#0b6b3a', '#ffffff'], ['BÁNH MÌ', 'Nóng giòn mỗi ngày', '#d99a1c', '#5a1408'],
  ['BÚN BÒ HUẾ', 'Gia truyền', '#7d1410', '#ffe9a8'], ['TẠP HÓA', 'Nước ngọt · Bánh kẹo', '#c23b22', '#fff4d6'],
  ['HẢI SẢN TƯƠI SỐNG', 'Bao chế biến', '#0a5a7a', '#ffe26a'], ['TIỆM VÀNG', 'Mua bán · Trao đổi', '#8c1016', '#f6c945'],
  ['SỬA XE MÁY', 'Rửa xe · Thay nhớt', '#e8e6df', '#b51d1d'], ['PHỞ BÒ', 'Tái · Nạm · Gầu', '#7a1712', '#ffe9b0'],
  ['HỚT TÓC NAM', 'Máy lạnh', '#1d2126', '#e9e9e9'], ['TRÀ SỮA', 'Mua 2 tặng 1', '#e6b9c0', '#6b2a3a'],
  ['ĐIỆN THOẠI', 'Sửa chữa · Phụ kiện', '#e2a90f', '#1a1a1a'], ['KHÁCH SẠN', 'Hotel · 24/7', '#16335c', '#f4d58a'],
  ['CƠM GÀ', 'Cơm trưa văn phòng', '#d8c9a4', '#8a1f12'], ['NHA KHOA', 'Dental clinic', '#eef3f5', '#0f5f8a'],
  ['BÚN CHẢ CÁ', 'Đà Nẵng đặc sản', '#12406e', '#ffffff'], ['BÁNH XÈO', 'Nem lụi · Bò nướng', '#e0d2b4', '#a3320f'],
  ['GIẶT ỦI', 'Lấy liền', '#1c6fae', '#ffffff'], ['VĂN PHÒNG PHẨM', 'Photocopy · In ấn', '#f1efe8', '#17468a'],
  ['BIA HƠI', 'Đồ nhậu bình dân', '#1f5d35', '#ffe26a'], ['TIỆM HOA', 'Hoa tươi mỗi ngày', '#f0e7ea', '#a52a5c'],
  ['ỐC HÚT', 'Ăn vặt vỉa hè', '#262a2d', '#ff9f43'], ['KÍNH MẮT', 'Đo mắt miễn phí', '#dfe5e8', '#1b2b3a'],
  ['CHÈ · KEM BƠ', 'Mát lạnh', '#6d8f3a', '#ffffff'], ['VẬT LIỆU XÂY DỰNG', 'Giao hàng tận nơi', '#20498c', '#ffd84a'],
  ['MASSAGE · SPA', 'Thư giãn', '#4b2f45', '#f0d9b8'], ['NHÀ SÁCH', 'Sách · Quà lưu niệm', '#a81e22', '#ffffff'],
];

/** Projecting vertical Vietnamese blade signs (8 cols x 4 rows = 32 portrait tiles). */
export const BLADE_COLS = 8;
export const BLADE_ROWS = 4;

interface BladeSpec {
  lines: string[];
  bg: string;
  fg: string;
  accent: string;
  /** Emissive brightness multiplier at night (1 = soft backlit lightbox, 1.5 = vibrant neon sign) */
  glow: number;
}

const BLADE_SIGNS: BladeSpec[] = [
  { lines: ['BÚN', 'BÒ', 'HUẾ'], bg: '#8f1712', fg: '#ffe79c', accent: '#ff9f2e', glow: 1.35 },
  { lines: ['CÀ', 'PHÊ', 'SỮA', 'ĐÁ'], bg: '#321c10', fg: '#f6dfb0', accent: '#d9963b', glow: 1.25 },
  { lines: ['MÌ', 'QUẢNG'], bg: '#b8251a', fg: '#fff1b8', accent: '#ffbe33', glow: 1.4 },
  { lines: ['PHỞ', 'BÒ'], bg: '#6e1410', fg: '#ffe9a8', accent: '#e85d22', glow: 1.35 },
  { lines: ['HẢI', 'SẢN'], bg: '#094e6e', fg: '#ffdf5e', accent: '#36c2e8', glow: 1.45 },
  { lines: ['NHÀ', 'THUỐC'], bg: '#0a6d3c', fg: '#ffffff', accent: '#75f0a8', glow: 1.3 },
  { lines: ['KHÁCH', 'SẠN'], bg: '#132b50', fg: '#f5d27b', accent: '#5698f0', glow: 1.25 },
  { lines: ['SPA'], bg: '#472540', fg: '#f7dec0', accent: '#ff96c2', glow: 1.4 },
  { lines: ['TIỆM', 'VÀNG'], bg: '#8a0e14', fg: '#ffd447', accent: '#ff5233', glow: 1.5 },
  { lines: ['BÁNH', 'MÌ'], bg: '#d98c10', fg: '#4f1206', accent: '#fff2cc', glow: 1.15 },
  { lines: ['BÚN', 'CHẢ', 'CÁ'], bg: '#103e6d', fg: '#ffffff', accent: '#ffd34e', glow: 1.3 },
  { lines: ['CƠM', 'GÀ'], bg: '#a32316', fg: '#ffe9b8', accent: '#ffd04d', glow: 1.2 },
  { lines: ['BIA', 'HƠI'], bg: '#155c2e', fg: '#ffe45c', accent: '#53e07b', glow: 1.45 },
  { lines: ['TRÀ', 'SỮA'], bg: '#b84b6e', fg: '#fff7f0', accent: '#ffb5cf', glow: 1.35 },
  { lines: ['BÁNH', 'XÈO'], bg: '#c95c16', fg: '#fff3cf', accent: '#ffd354', glow: 1.25 },
  { lines: ['GIẶT', 'ỦI'], bg: '#1567a8', fg: '#ffffff', accent: '#7de0ff', glow: 1.2 },
  { lines: ['ỐC', 'HÚT'], bg: '#1e2228', fg: '#ff9e36', accent: '#ff4f4f', glow: 1.5 },
  { lines: ['HỚT', 'TÓC', 'NAM'], bg: '#1a1e24', fg: '#f0f0f0', accent: '#48a6ff', glow: 1.25 },
  { lines: ['SỬA', 'XE', 'MÁY'], bg: '#dfd8cc', fg: '#b51818', accent: '#1a428a', glow: 1.0 },
  { lines: ['NHA', 'KHOA'], bg: '#eef4f8', fg: '#0c5c8a', accent: '#27a3d9', glow: 1.2 },
  { lines: ['TẠP', 'HÓA'], bg: '#c2341c', fg: '#fff3cf', accent: '#ffd24c', glow: 1.1 },
  { lines: ['CHÈ', 'KEM', 'BƠ'], bg: '#4e7a28', fg: '#fff8d4', accent: '#b8f06a', glow: 1.25 },
  { lines: ['ĐIỆN', 'THOẠI'], bg: '#e3a508', fg: '#141414', accent: '#ffffff', glow: 1.2 },
  { lines: ['TIỆM', 'HOA'], bg: '#8f254f', fg: '#ffeef4', accent: '#ffa1c6', glow: 1.25 },
  { lines: ['HOTEL'], bg: '#0f2540', fg: '#f6d680', accent: '#5fd4f5', glow: 1.35 },
  { lines: ['COFFEE'], bg: '#27170d', fg: '#f7d89c', accent: '#ffad4a', glow: 1.35 },
  { lines: ['SEA', 'FOOD'], bg: '#093e5e', fg: '#80eeff', accent: '#ffd659', glow: 1.5 },
  { lines: ['PHỞ', 'GÀ'], bg: '#b06412', fg: '#fff8dc', accent: '#ffe169', glow: 1.2 },
  { lines: ['MASS', 'AGE'], bg: '#381e42', fg: '#f2c8ff', accent: '#ff8cc8', glow: 1.4 },
  { lines: ['MINI', 'MART'], bg: '#166b43', fg: '#fff2cc', accent: '#ff7034', glow: 1.3 },
  { lines: ['QUÁN', 'NHẬU'], bg: '#221c18', fg: '#ffc447', accent: '#ff4838', glow: 1.5 },
  { lines: ['KÍNH', 'MẮT'], bg: '#1d3652', fg: '#eef6fc', accent: '#62d1ff', glow: 1.2 },
];

const NAMED_COLS = 4;
const NAMED_ROWS = 32;
const NAMED_PALETTE: [string, string, string][] = [
  ['#132b50', '#f6d680', '#4f8ee0'],
  ['#8f1712', '#ffe9b0', '#ff8c38'],
  ['#0a5f42', '#ffffff', '#63e3a3'],
  ['#331e12', '#f7dfb2', '#d99a3f'],
  ['#0b4d6e', '#ffdf6b', '#44c2f0'],
  ['#4a2440', '#f6d9e8', '#f28bc2'],
  ['#e8e2d5', '#7f1a12', '#b84228'],
  ['#1f242c', '#ffd159', '#ff6438'],
];

function deterministicNoise(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function drawWeathering(x: CanvasRenderingContext2D, ox: number, oy: number, cw: number, ch: number, seed: number, count: number): void {
  const rnd = deterministicNoise(seed);
  for (let k = 0; k < count; k++) {
    x.fillStyle = `rgba(${k % 2 ? '36,30,24' : '232,226,210'},${rnd() * 0.06})`;
    x.fillRect(ox + rnd() * cw, oy + rnd() * ch * 0.45, 2 + rnd() * 7, rnd() * ch * 0.75);
  }
}

let signAtlas: THREE.CanvasTexture | null = null;

/** Shared by the facade shader and the projecting sign boxes */
export function buildSignAtlas(): THREE.CanvasTexture {
  if (signAtlas) return signAtlas;
  const W = 2048, H = 2048;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const x = c.getContext('2d')!;
  const cw = W / SIGN_COLS, ch = H / SIGN_ROWS;
  x.textBaseline = 'middle';
  SIGNS.forEach(([title, sub, bg, fg], i) => {
    const ox = (i % SIGN_COLS) * cw, oy = Math.floor(i / SIGN_COLS) * ch;
    x.fillStyle = bg;
    x.fillRect(ox, oy, cw, ch);
    const g = x.createLinearGradient(0, oy, 0, oy + ch);
    g.addColorStop(0, 'rgba(255,255,255,0.12)');
    g.addColorStop(1, 'rgba(0,0,0,0.24)');
    x.fillStyle = g;
    x.fillRect(ox, oy, cw, ch);
    x.strokeStyle = fg;
    x.globalAlpha = 0.6;
    x.lineWidth = 3;
    x.strokeRect(ox + 9, oy + 9, cw - 18, ch - 18);
    x.globalAlpha = 1;
    x.fillStyle = fg;
    x.textAlign = 'center';
    x.font = `${i % 3 === 1 ? 'italic ' : ''}900 74px ${i % 4 === 2 ? 'Georgia, serif' : 'Arial, "Helvetica Neue", sans-serif'}`;
    x.fillText(title, ox + cw / 2, oy + ch * 0.42, cw * 0.86);
    x.font = '600 27px Arial, sans-serif';
    x.fillText(sub, ox + cw / 2, oy + ch * 0.80, cw * 0.8);
    drawWeathering(x, ox, oy, cw, ch, 1000 + i * 37, 80);
  });
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = quality.anisotropy;
  t.addEventListener('dispose', () => (signAtlas = null));
  signAtlas = t;
  return t;
}

/** Four stacked balcony grille patterns (white on transparent, tinted per instance): bars, scrolls, diamonds, slats */
export function buildGrilleAtlas(): THREE.CanvasTexture {
  const W = 256, R = 192;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = R * 4;
  const x = c.getContext('2d')!;
  x.fillStyle = x.strokeStyle = '#ffffff';
  for (let i = 0; i < 4; i++) {
    const y = (3 - i) * R;
    x.fillRect(0, y + 3, W, 11);
    x.fillRect(0, y + R - 14, W, 9);
    x.save();
    x.beginPath();
    x.rect(0, y + 3, W, R - 8);
    x.clip();
    x.lineWidth = 6;
    if (i === 0) {
      for (let k = 0; k < 10; k++) x.fillRect(k * 25.6 + 10, y, 6, R);
      x.fillRect(0, y + 44, W, 6);
    } else if (i === 1) {
      for (let k = 0; k < 4; k++) {
        const cx = k * 64 + 32;
        x.fillRect(k * 64 - 3, y, 6, R);
        for (const [cy, r] of [[58, 24], [104, 20], [148, 24]]) {
          x.beginPath();
          x.arc(cx, y + cy, r, 0, 6.29);
          x.stroke();
        }
        x.beginPath();
        x.arc(cx, y + 104, 7, 0, 6.29);
        x.fill();
      }
      x.fillRect(W - 3, y, 3, R);
    } else if (i === 2) {
      for (let k = -4; k < 8; k++) {
        x.beginPath();
        x.moveTo(k * 64, y);
        x.lineTo(k * 64 + R, y + R);
        x.moveTo(k * 64 + R, y);
        x.lineTo(k * 64, y + R);
        x.stroke();
      }
    } else {
      for (let k = 0; k < 6; k++) x.fillRect(0, y + 26 + k * 26, W, 9);
      x.fillRect(0, y, 10, R);
      x.fillRect(W / 2, y, 8, R);
    }
    x.restore();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = quality.anisotropy;
  return t;
}

/** Builds a vertical Vietnamese blade sign atlas + matching emissive mask so lightboxes glow cleanly at night. */
export function buildBladeSignAtlas(): { map: THREE.CanvasTexture; emissiveMap: THREE.CanvasTexture } {
  const W = 1024, H = 2048;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const x = c.getContext('2d')!;

  const ec = document.createElement('canvas');
  ec.width = W;
  ec.height = H;
  const ex = ec.getContext('2d')!;
  ex.fillStyle = '#000000';
  ex.fillRect(0, 0, W, H);

  const cw = W / BLADE_COLS, ch = H / BLADE_ROWS; // 128 x 512 per vertical blade
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  ex.textAlign = 'center';
  ex.textBaseline = 'middle';

  BLADE_SIGNS.forEach((s, i) => {
    const ox = (i % BLADE_COLS) * cw;
    const oy = Math.floor(i / BLADE_COLS) * ch;

    // Background + gentle vertical acrylic sheen
    x.fillStyle = s.bg;
    x.fillRect(ox, oy, cw, ch);
    const gr = x.createLinearGradient(ox, oy, ox + cw, oy);
    gr.addColorStop(0, 'rgba(0,0,0,0.22)');
    gr.addColorStop(0.5, 'rgba(255,255,255,0.10)');
    gr.addColorStop(1, 'rgba(0,0,0,0.22)');
    x.fillStyle = gr;
    x.fillRect(ox, oy, cw, ch);

    // Outer frame & top/bottom accent stripes
    x.fillStyle = s.accent;
    x.fillRect(ox + 6, oy + 10, cw - 12, 12);
    x.fillRect(ox + 6, oy + ch - 22, cw - 12, 12);
    x.strokeStyle = s.accent;
    x.lineWidth = 4;
    x.strokeRect(ox + 7, oy + 7, cw - 14, ch - 14);

    // Emissive lightbox face (subtle bright fill + crisp glowing lettering + border)
    const glowScale = Math.min(1, s.glow * 0.65);
    ex.fillStyle = s.bg;
    ex.globalAlpha = 0.42 * glowScale;
    ex.fillRect(ox + 6, oy + 6, cw - 12, ch - 12);
    ex.globalAlpha = Math.min(1, 0.85 * glowScale);
    ex.strokeStyle = s.accent;
    ex.lineWidth = 5;
    ex.strokeRect(ox + 8, oy + 8, cw - 16, ch - 16);
    ex.fillStyle = s.accent;
    ex.fillRect(ox + 8, oy + 12, cw - 16, 10);
    ex.fillRect(ox + 8, oy + ch - 22, cw - 16, 10);
    ex.globalAlpha = 1;

    // Stacked Vietnamese words centered vertically
    const n = s.lines.length;
    const innerTop = oy + 52;
    const innerH = ch - 104;
    const step = innerH / n;
    const fontSize = Math.min(46, Math.max(26, Math.floor(step * 0.64)));

    for (let li = 0; li < n; li++) {
      const ly = innerTop + step * (li + 0.5);
      const word = s.lines[li];
      x.font = `900 ${fontSize}px Arial, "Helvetica Neue", sans-serif`;
      x.fillStyle = 'rgba(0,0,0,0.35)';
      x.fillText(word, ox + cw / 2 + 2, ly + 2, cw - 20);
      x.fillStyle = s.fg;
      x.fillText(word, ox + cw / 2, ly, cw - 20);

      ex.font = `900 ${fontSize}px Arial, "Helvetica Neue", sans-serif`;
      ex.fillStyle = s.fg;
      ex.fillText(word, ox + cw / 2, ly, cw - 20);
    }

    drawWeathering(x, ox, oy, cw, ch, 4000 + i * 29, 36);
  });

  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = quality.anisotropy;
  const emissiveMap = new THREE.CanvasTexture(ec);
  emissiveMap.colorSpace = THREE.SRGBColorSpace;
  emissiveMap.anisotropy = quality.anisotropy;
  return { map, emissiveMap };
}

export interface NamedSignAtlas {
  tex: THREE.CanvasTexture;
  index: Map<string, number>;
  cols: number;
  rows: number;
}

/**
 * Dynamic canvas atlas for real OSM building/shop/hotel names (adapted from jeantimex/tokyo signs.js).
 * Painted once during world build (up to 128 distinct short names) so downtown streets display actual Da Nang venues.
 */
export function buildNamedSignAtlas(names: string[]): NamedSignAtlas {
  const cols = NAMED_COLS;
  const rows = NAMED_ROWS;
  const cap = cols * rows;
  const W = 1024, H = 2048;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const x = c.getContext('2d')!;
  const cw = W / cols, ch = H / rows; // 256 x 64

  const index = new Map<string, number>();
  const unique: string[] = [];
  for (const raw of names) {
    const clean = raw.trim().replace(/\s+/g, ' ');
    if (clean.length < 3 || clean.length > 26 || index.has(clean)) continue;
    index.set(clean, unique.length);
    unique.push(clean);
    if (unique.length >= cap) break;
  }

  x.fillStyle = '#1b2633';
  x.fillRect(0, 0, W, H);
  x.textAlign = 'center';
  x.textBaseline = 'middle';

  unique.forEach((label, i) => {
    const ox = (i % cols) * cw;
    const oy = Math.floor(i / cols) * ch;
    const [bg, fg, accent] = NAMED_PALETTE[i % NAMED_PALETTE.length];
    x.fillStyle = bg;
    x.fillRect(ox, oy, cw, ch);
    x.strokeStyle = accent;
    x.lineWidth = 3;
    x.strokeRect(ox + 4, oy + 4, cw - 8, ch - 8);
    x.fillStyle = fg;
    const fsize = label.length > 18 ? 20 : label.length > 12 ? 24 : 28;
    x.font = `800 ${fsize}px Arial, "Helvetica Neue", sans-serif`;
    x.fillText(label.toUpperCase(), ox + cw / 2, oy + ch / 2 + 1, cw - 20);
  });

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = quality.anisotropy;
  return { tex, index, cols, rows };
}

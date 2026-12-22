import * as THREE from 'three';
import { quality } from '../render/quality';

const SIGN_COLS = 2;
const SIGN_ROWS = 14;

/** Layout (2 x 14) is mirrored in the facade shader. Generic Vietnamese shop signage, painted once and sampled by the facade shader */
const SIGNS: [string, string, string, string][] = [
  ['CÀ PHÊ SỮA ĐÁ', 'Sáng · Trưa · Tối', '#3b2316', '#f3dcae'], ['MÌ QUẢNG', 'Đặc sản Đà Nẵng', '#b3261e', '#ffe9b0'],
  ['NHÀ THUỐC', 'Tư vấn miễn phí', '#0b6b3a', '#ffffff'], ['BÁNH MÌ', 'Nóng giòn mỗi ngày', '#d99a1c', '#5a1408'],
  ['BÚN CHẢ CÁ', 'Gia truyền', '#12406e', '#ffffff'], ['TẠP HÓA', 'Nước ngọt · Bánh kẹo', '#c23b22', '#fff4d6'],
  ['HẢI SẢN TƯƠI SỐNG', 'Bao chế biến', '#0a5a7a', '#ffe26a'], ['TIỆM VÀNG', 'Mua bán · Trao đổi', '#8c1016', '#f6c945'],
  ['SỬA XE MÁY', 'Rửa xe · Thay nhớt', '#e8e6df', '#b51d1d'], ['PHỞ BÒ', 'Tái · Nạm · Gầu', '#7a1712', '#ffe9b0'],
  ['HỚT TÓC NAM', 'Máy lạnh', '#1d2126', '#e9e9e9'], ['TRÀ SỮA', 'Mua 2 tặng 1', '#e6b9c0', '#6b2a3a'],
  ['ĐIỆN THOẠI', 'Sửa chữa · Phụ kiện', '#e2a90f', '#1a1a1a'], ['KHÁCH SẠN', 'Hotel · 24/7', '#16335c', '#f4d58a'],
  ['CƠM GÀ', 'Cơm trưa văn phòng', '#d8c9a4', '#8a1f12'], ['NHA KHOA', 'Dental clinic', '#eef3f5', '#0f5f8a'],
  ['QUẦN ÁO TRẺ EM', 'Giá tốt', '#c5486a', '#ffffff'], ['BÁNH XÈO', 'Nem lụi · Bò nướng', '#e0d2b4', '#a3320f'],
  ['GIẶT ỦI', 'Lấy liền', '#1c6fae', '#ffffff'], ['VĂN PHÒNG PHẨM', 'Photocopy · In ấn', '#f1efe8', '#17468a'],
  ['BIA HƠI', 'Đồ nhậu bình dân', '#1f5d35', '#ffe26a'], ['TIỆM HOA', 'Hoa tươi mỗi ngày', '#f0e7ea', '#a52a5c'],
  ['ỐC HÚT', 'Ăn vặt vỉa hè', '#262a2d', '#ff9f43'], ['KÍNH MẮT', 'Đo mắt miễn phí', '#dfe5e8', '#1b2b3a'],
  ['CHÈ · KEM BƠ', 'Mát lạnh', '#6d8f3a', '#ffffff'], ['VẬT LIỆU XÂY DỰNG', 'Giao hàng tận nơi', '#20498c', '#ffd84a'],
  ['MASSAGE · SPA', 'Thư giãn', '#4b2f45', '#f0d9b8'], ['NHÀ SÁCH', 'Sách · Quà lưu niệm', '#a81e22', '#ffffff'],
];

export function buildSignAtlas(): THREE.CanvasTexture {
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
    g.addColorStop(0, 'rgba(255,255,255,0.10)');
    g.addColorStop(1, 'rgba(0,0,0,0.22)');
    x.fillStyle = g;
    x.fillRect(ox, oy, cw, ch);
    x.strokeStyle = fg;
    x.globalAlpha = 0.55;
    x.lineWidth = 3;
    x.strokeRect(ox + 9, oy + 9, cw - 18, ch - 18);
    x.globalAlpha = 1;
    x.fillStyle = fg;
    x.textAlign = 'center';
    x.font = `${i % 3 === 1 ? 'italic ' : ''}900 74px ${i % 4 === 2 ? 'Georgia, serif' : 'Arial, "Helvetica Neue", sans-serif'}`;
    x.fillText(title, ox + cw / 2, oy + ch * 0.42, cw * 0.86);
    x.font = '600 27px Arial, sans-serif';
    x.fillText(sub, ox + cw / 2, oy + ch * 0.80, cw * 0.8);
    // Sun-bleaching, drips and dust
    for (let k = 0; k < 90; k++) {
      x.fillStyle = `rgba(${k % 2 ? '40,34,26' : '230,225,210'},${Math.random() * 0.07})`;
      x.fillRect(ox + Math.random() * cw, oy + Math.random() * ch * 0.5, 2 + Math.random() * 9, Math.random() * ch);
    }
  });
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = quality.anisotropy;
  return t;
}

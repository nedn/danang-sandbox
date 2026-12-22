import * as THREE from 'three';
import { PartKit, type P3 } from './partKit';

/** Airport ground-support equipment. Every model faces -Z, stands on y = 0 and is one vertex-coloured geometry. */
const GLASS = 0x141d26, WHITE = 0xeef0f1, STEEL = 0x8f979e, DARK = 0x24282c, YELLOW = 0xf2b61c, ORANGE = 0xf06a1c;

const lights = (k: PartKit, w: number, y: number, zf: number, zr: number): void => {
  for (const s of [-1, 1]) {
    k.box(0.28, 0.16, 0.05, 0xfff6dc, [s * w, y, zf]);
    k.box(0.22, 0.16, 0.05, 0xc01818, [s * w, y, zr]);
  }
};

export function pushbackTug(): THREE.BufferGeometry {
  const k = new PartKit();
  k.soft(2.5, 0.72, 5.4, 0.1, YELLOW, [0, 0.82, 0]).box(2.54, 0.16, 5.3, DARK, [0, 0.52, 0]);
  k.soft(1.7, 0.9, 1.5, 0.1, WHITE, [0, 1.6, -1.6]).box(1.74, 0.5, 1.2, GLASS, [0, 1.68, -1.6]).box(1.44, 0.5, 1.56, GLASS, [0, 1.68, -1.6]);
  k.box(1.9, 0.08, 1.7, WHITE, [0, 2.08, -1.6]).cyl(0.09, 0.09, 0.16, ORANGE, [0, 2.2, -1.6]);
  k.box(2.0, 0.22, 2.2, DARK, [0, 1.24, 1.1]);
  for (const x of [-1.05, 1.05]) for (const z of [-1.7, 1.7]) k.wheel(0.52, 0.42, x, 0.52, z);
  k.box(0.18, 0.18, 3.2, STEEL, [0, 0.55, -4.1]);
  lights(k, 0.95, 0.92, -2.72, 2.72);
  return k.build();
}

export function baggageTractor(): THREE.BufferGeometry {
  const k = new PartKit();
  k.soft(1.45, 0.62, 1.3, 0.08, WHITE, [0, 0.78, -0.95]).soft(1.45, 0.45, 1.6, 0.08, WHITE, [0, 0.66, 0.6]);
  k.box(1.2, 0.12, 0.5, DARK, [0, 1.0, 0.35]).box(1.2, 0.6, 0.12, DARK, [0, 1.25, 0.62]);
  for (const x of [-0.66, 0.66]) for (const z of [-0.25, 1.05]) k.bar([x, 0.9, z], [x, 2.0, z], 0.035, DARK);
  k.box(1.5, 0.07, 1.6, WHITE, [0, 2.02, 0.4]);
  k.box(1.3, 0.75, 0.04, GLASS, [0, 1.48, -0.3], [-0.12, 0, 0]);
  for (const x of [-0.62, 0.62]) { k.wheel(0.34, 0.26, x, 0.34, -1.05); k.wheel(0.42, 0.3, x, 0.42, 0.85); }
  lights(k, 0.52, 0.8, -1.62, 1.42);
  return k.build();
}

/** Curtain-sided cart with luggage inside */
export function baggageCart(): THREE.BufferGeometry {
  const k = new PartKit();
  k.box(1.5, 0.12, 2.9, STEEL, [0, 0.5, 0]).box(0.08, 0.08, 1.1, DARK, [0, 0.45, -1.95]);
  for (const x of [-0.7, 0.7]) for (const z of [-1.38, 1.38]) k.bar([x, 0.5, z], [x, 1.95, z], 0.035, STEEL);
  k.box(1.56, 0.08, 3.0, 0x1f6fb2, [0, 1.98, 0]).box(1.5, 1.4, 0.05, 0x1f6fb2, [0, 1.25, -1.4]).box(1.5, 1.4, 0.05, 0x1f6fb2, [0, 1.25, 1.4]);
  const cols = [0x25282d, 0x7a2430, 0x2c4a6e, 0x4b4f55, 0x9a6b2e, 0x1f5a4a];
  for (let i = 0; i < 9; i++) k.soft(0.62, 0.36, 0.72, 0.05, cols[i % 6], [i % 2 ? 0.34 : -0.34, 0.76 + Math.floor(i / 6) * 0.38, -0.9 + (Math.floor(i / 2) % 3) * 0.86], [0, (i % 3) * 0.12, 0]);
  for (const x of [-0.62, 0.62]) for (const z of [-1.0, 1.0]) k.wheel(0.24, 0.16, x, 0.24, z);
  return k.build();
}

/** Dolly carrying a contoured blue air-freight container */
export function uldDolly(): THREE.BufferGeometry {
  const k = new PartKit();
  k.box(1.9, 0.14, 3.3, STEEL, [0, 0.5, 0]).box(0.08, 0.08, 1.2, DARK, [0, 0.45, -2.1]);
  const s = new THREE.Shape();
  s.moveTo(-0.76, 0); s.lineTo(0.76, 0); s.lineTo(1.12, 0.45); s.lineTo(1.12, 1.6); s.lineTo(-0.76, 1.6); s.closePath();
  k.add(new THREE.ExtrudeGeometry(s, { depth: 1.5, bevelEnabled: false }), 0xb9c3cb, [-0.15, 0.6, -1.55]);
  k.add(new THREE.ExtrudeGeometry(s, { depth: 1.5, bevelEnabled: false }), 0x3d86c0, [-0.15, 0.6, 0.05]);
  for (const x of [-0.75, 0.75]) for (const z of [-1.2, 1.2]) k.wheel(0.24, 0.16, x, 0.24, z);
  return k.build();
}

export function beltLoader(): THREE.BufferGeometry {
  const k = new PartKit();
  k.soft(1.7, 0.6, 3.9, 0.08, WHITE, [0, 0.72, 0.4]).box(0.7, 0.75, 0.8, GLASS, [-0.48, 1.35, 1.2]).box(0.76, 0.06, 0.95, WHITE, [-0.48, 1.76, 1.2]);
  const a = 0.27;
  k.box(0.86, 0.2, 8.2, STEEL, [0.35, 1.85, -0.5], [a, 0, 0]).box(0.66, 0.05, 8.1, DARK, [0.35, 1.97, -0.5], [a, 0, 0]);
  for (const x of [-0.08, 0.78]) k.box(0.05, 0.28, 8.1, YELLOW, [x, 2.0, -0.5], [a, 0, 0]);
  k.bar([0.35, 0.9, -1.2], [0.35, 1.95, -1.6], 0.07, STEEL);
  for (const x of [-0.72, 0.72]) for (const z of [-0.95, 1.75]) k.wheel(0.38, 0.28, x, 0.38, z);
  lights(k, 0.6, 0.75, -1.58, 2.38);
  return k.build();
}

const cab = (k: PartKit, w: number, z: number, color: number): void => {
  k.soft(w, 1.55, 1.7, 0.12, color, [0, 1.45, z]);
  k.box(w - 0.24, 0.66, 0.06, GLASS, [0, 1.76, z - 0.84], [-0.06, 0, 0]).box(w + 0.02, 0.56, 0.9, GLASS, [0, 1.78, z - 0.12]);
  k.box(w - 0.3, 0.26, 0.06, DARK, [0, 1.05, z - 0.86]).box(w, 0.2, 0.14, DARK, [0, 0.62, z - 0.84]);
  for (const s of [-1, 1]) k.box(0.14, 0.34, 0.08, DARK, [s * (w / 2 + 0.16), 1.75, z - 0.75]);
};

export function fuelTruck(): THREE.BufferGeometry {
  const k = new PartKit();
  cab(k, 2.4, -3.6, WHITE);
  k.box(1.1, 0.28, 8.2, DARK, [0, 0.72, 0.3]);
  k.add(new THREE.CapsuleGeometry(1.08, 4.4, 4, 16), 0xe9ecee, [0, 2.0, 1.0], [Math.PI / 2, 0, 0], [1.08, 1, 0.9]);
  k.box(2.36, 0.32, 5.0, 0xcf2f28, [0, 1.92, 1.0]).box(0.7, 0.1, 4.2, STEEL, [0, 3.02, 1.0]);
  for (const z of [-0.6, 1, 2.6]) k.cyl(0.24, 0.24, 0.14, STEEL, [0, 3.1, z]);
  k.box(2.3, 0.7, 1.1, 0xcf2f28, [0, 1.05, -1.6]);
  for (const x of [-1.0, 1.0]) for (const z of [-3.4, 1.9, 3.1]) k.wheel(0.5, 0.36, x, 0.5, z);
  lights(k, 0.95, 0.9, -4.46, 4.3);
  return k.build();
}

export function cateringTruck(): THREE.BufferGeometry {
  const k = new PartKit();
  cab(k, 2.3, -3.2, WHITE);
  k.box(1.1, 0.26, 7.4, DARK, [0, 0.72, 0.2]);
  k.soft(2.45, 2.2, 5.2, 0.06, WHITE, [0, 3.65, 0.9]).box(2.49, 0.5, 5.0, 0x1c7a4a, [0, 3.1, 0.9]);
  for (const x of [-0.95, 0.95]) { k.bar([x, 0.9, -1.2], [x, 2.55, 2.8], 0.07, STEEL); k.bar([x, 0.9, 2.8], [x, 2.55, -1.2], 0.07, STEEL); }
  k.box(2.2, 0.12, 1.9, STEEL, [0, 2.6, -2.5]);
  for (const x of [-1.05, 1.05]) for (const y of [3.0, 3.5]) k.bar([x, y, -3.4], [x, y, -1.7], 0.03, YELLOW);
  for (const x of [-0.95, 0.95]) for (const z of [-3.0, 2.3]) k.wheel(0.48, 0.36, x, 0.48, z);
  lights(k, 0.9, 0.9, -4.06, 3.5);
  return k.build();
}

/** Self-propelled passenger stairs; top landing is 3.2 m up at the -Z end */
export function passengerStairs(): THREE.BufferGeometry {
  const k = new PartKit();
  k.soft(2.1, 0.55, 5.2, 0.08, WHITE, [0, 0.72, 0.2]).soft(0.9, 0.9, 1.2, 0.08, WHITE, [-1.0, 1.2, -1.4]).box(0.94, 0.42, 0.9, GLASS, [-1.0, 1.36, -1.4]);
  const top = 3.2, n = 14;
  for (let i = 0; i < n; i++) k.box(1.35, 0.06, 0.34, STEEL, [0.15, 0.55 + ((top - 0.55) * i) / (n - 1), 3.3 - i * 0.33]);
  k.box(1.6, 0.1, 1.5, STEEL, [0.15, top, -1.9]);
  for (const x of [-0.6, 0.9]) {
    k.bar([x, 0.4, 3.4], [x, top - 0.1, -1.1], 0.09, WHITE);
    k.bar([x, 1.45, 3.4], [x, top + 1.0, -1.1], 0.04, STEEL).bar([x, top + 1.0, -1.1], [x, top + 1.0, -2.6], 0.04, STEEL);
    for (let i = 0; i < 5; i++) { const f = i / 4; k.bar([x, 0.5 + (top - 0.5) * f, 3.3 - 4.4 * f], [x, 1.45 + (top - 0.45) * f, 3.3 - 4.4 * f], 0.03, STEEL); }
  }
  k.box(1.5, 0.05, 5.6, 0xdfe5ea, [0.15, top + 1.0, 0.7], [0.56, 0, 0]);
  k.bar([0.15, 0.9, -1.6], [0.15, top, -1.6], 0.1, STEEL);
  for (const x of [-0.9, 0.9]) for (const z of [-1.3, 1.8]) k.wheel(0.4, 0.3, x, 0.4, z);
  return k.build();
}

export function apronBus(): THREE.BufferGeometry {
  const k = new PartKit();
  k.soft(2.9, 2.5, 12.6, 0.16, 0x2f7fc4, [0, 1.68, 0]).box(2.94, 1.1, 11.6, GLASS, [0, 2.12, 0.1]).box(2.5, 1.25, 12.66, GLASS, [0, 2.0, 0]);
  k.box(2.95, 0.22, 11.8, WHITE, [0, 1.2, 0]);
  for (const z of [-3.6, 0, 3.6]) for (const x of [-1.47, 1.47]) k.box(0.05, 2.0, 1.5, 0x223344, [x, 1.6, z]).box(0.07, 2.0, 0.08, WHITE, [x, 1.6, z]);
  k.soft(1.8, 0.3, 3.4, 0.1, WHITE, [0, 3.05, 0]);
  for (const x of [-1.25, 1.25]) for (const z of [-4.4, 4.2]) k.wheel(0.48, 0.34, x, 0.48, z);
  lights(k, 1.15, 0.8, -6.34, 6.34);
  return k.build();
}

export function groundPower(): THREE.BufferGeometry {
  const k = new PartKit();
  k.soft(1.6, 1.2, 2.6, 0.1, YELLOW, [0, 1.1, 0]).box(1.64, 0.5, 1.2, DARK, [0, 1.2, 0.2]).box(0.08, 0.08, 1.4, DARK, [0, 0.5, -1.9]);
  for (const x of [-0.7, 0.7]) for (const z of [-0.8, 0.8]) k.wheel(0.3, 0.2, x, 0.3, z);
  return k.build();
}

export function safetyCone(): THREE.BufferGeometry {
  return new PartKit().box(0.4, 0.04, 0.4, DARK, [0, 0.02, 0]).cyl(0.03, 0.15, 0.7, ORANGE, [0, 0.38, 0], [0, 0, 0], 8).cyl(0.075, 0.1, 0.14, WHITE, [0, 0.46, 0], [0, 0, 0], 8).build();
}

/** 28 m apron floodlight mast with a ring of lamps */
export function floodMast(k: PartKit, at: P3): void {
  const [x, y, z] = at;
  k.cyl(0.18, 0.42, 28, 0xa4acb2, [x, y + 14, z], [0, 0, 0], 8);
  k.cyl(1.5, 1.5, 0.18, 0x868f96, [x, y + 27.6, z], [0, 0, 0], 12);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    k.box(0.7, 0.55, 0.3, 0x3a4046, [x + Math.cos(a) * 1.7, y + 27.4, z + Math.sin(a) * 1.7], [0, -a + Math.PI / 2, 0]);
  }
}

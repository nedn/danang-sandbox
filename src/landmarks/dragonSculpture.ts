import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * Cầu Rồng's steel dragon, modelled the way the real one is fabricated: five round tubes tied by
 * diaphragm plates, folded scale canopies, and a head and tail cut from parallel flat plates.
 * Plate outlines were traced by eye from photographs; units are metres in the bridge's local frame.
 */

const GOLD = 0xf0a80c, GOLD_LIGHT = 0xffbe1c, GOLD_DEEP = 0xda9008, GOLD_DARK = 0x9a6006;
const STEEL = 0x59605f, EYE = 0xe8f6ff, THROAT = 0x3a1006;

/** Tube centres in the section plane: [across the deck, away from the arch centre] */
const TUBES: [number, number][] = [[0, 1.75], [-1.35, 0.85], [1.35, 0.85], [-1.95, -0.85], [1.95, -0.85]];
const TUBE_R = 0.6;

type P2 = [number, number] | [number, number, 1];

export interface DragonSection {
  near: THREE.BufferGeometry;
  far: THREE.BufferGeometry;
  center: THREE.Vector3;
}

export interface DragonModel {
  sections: DragonSection[];
  /** Points where the tubes leave the deck: x and the direction (+1 = rises towards east) */
  feet: { x: number; dir: number }[];
  /** Stay rods between arch and median, as [top, bottom] */
  hangers: [THREE.Vector3, THREE.Vector3][];
  mouth: THREE.Vector3;
}

/** `glow` marks lamps (eyes, throat) for the night shader; it is stored in the colour alpha */
function tint(geo: THREE.BufferGeometry, color: number, glow = 0): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const n = g.attributes.position.count;
  const c = new THREE.Color(color);
  const col = new Uint8Array(n * 4);
  col.set([c.r * 255 + 0.5, c.g * 255 + 0.5, c.b * 255 + 0.5, glow * 255]);
  new Uint32Array(col.buffer).fill(new Uint32Array(col.buffer)[0]);
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', g.attributes.position);
  out.setAttribute('normal', g.attributes.normal);
  out.setAttribute('aGold', new THREE.BufferAttribute(col, 4, true));
  return out;
}

/** Closed outline: points flagged 1 are sharp corners, the rest are joined by smooth curves */
function outline(pts: P2[], per: number): THREE.Vector2[] {
  const first = Math.max(0, pts.findIndex((p) => p[2] === 1));
  const ring = [...pts.slice(first), ...pts.slice(0, first), pts[first]];
  const out: THREE.Vector2[] = [];
  let run: THREE.Vector2[] = [];
  ring.forEach((p, i) => {
    run.push(new THREE.Vector2(p[0], p[1]));
    if (i && (p[2] === 1 || i === ring.length - 1)) {
      const s = run.length > 2 ? new THREE.SplineCurve(run).getPoints((run.length - 1) * per) : run;
      out.push(...s.slice(0, -1));
      run = [run[run.length - 1]];
    }
  });
  return out;
}

const disc = (x: number, y: number, r: number, n = 14): THREE.Vector2[] => Array.from({ length: n }, (_, i) => new THREE.Vector2(x + Math.cos((i / n) * 6.28319) * r, y + Math.sin((i / n) * 6.28319) * r));

/** Extrudes plates from traced picture coordinates into the bridge frame */
class PlateShop {
  readonly parts: THREE.BufferGeometry[] = [];
  constructor(private readonly m: THREE.Matrix3, private readonly per: number) {}

  map(x: number, y: number): THREE.Vector2 {
    return new THREE.Vector2(x, y).applyMatrix3(this.m);
  }

  /** Flat plate whose inner face is at z0 */
  plate(ring: THREE.Vector2[], z0: number, thick: number, color: number, holes: THREE.Vector2[][] = [], glow = 0): void {
    const s = new THREE.Shape(ring.map((p) => this.map(p.x, p.y)));
    for (const h of holes) s.holes.push(new THREE.Path(h.map((p) => this.map(p.x, p.y))));
    const g = new THREE.ExtrudeGeometry(s, { depth: thick, bevelEnabled: false });
    g.translate(0, 0, z0);
    this.parts.push(tint(g, color, glow));
  }

  /** The same plate on both cheeks, `z` metres out from the centreline */
  pair(pts: P2[] | THREE.Vector2[], z: number, thick: number, color: number, holes: THREE.Vector2[][] = [], glow = 0): void {
    const ring = pts[0] instanceof THREE.Vector2 ? (pts as THREE.Vector2[]) : outline(pts as P2[], this.per);
    this.plate(ring, z, thick, color, holes, glow);
    this.plate(ring, -z - thick, thick, color, holes, glow);
  }
}

/** Five tubes following a curve in the bridge's vertical plane, plus flanges, diaphragms and scales */
function body(path: THREE.Vector2[], near: boolean, scaleStep: number, size: number, scaleFrom: number, scaleTo: number): THREE.BufferGeometry[] {
  const curve = new THREE.CatmullRomCurve3(path.map((p) => new THREE.Vector3(p.x, p.y, 0)));
  curve.arcLengthDivisions = 400;
  const len = curve.getLength();
  const segs = Math.max(4, Math.round(len / (near ? 3 : 7)));
  const sides = near ? 12 : 6;
  const parts: THREE.BufferGeometry[] = [];
  const frame = (u: number) => {
    const p = curve.getPointAt(u), t = curve.getTangentAt(u);
    return { p, t, n: new THREE.Vector3(-t.y, t.x, 0) };
  };
  const frames = Array.from({ length: segs + 1 }, (_, i) => frame(i / segs));
  TUBES.forEach(([oz, on], k) => {
    const pos: number[] = [], nor: number[] = [], idx: number[] = [];
    frames.forEach(({ p, n }, i) => {
      for (let j = 0; j <= sides; j++) {
        const a = (j / sides) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
        const h = on + c * TUBE_R;
        pos.push(p.x + n.x * h, p.y + n.y * h, oz + s * TUBE_R);
        nor.push(n.x * c, n.y * c, s);
        if (i < segs && j < sides) {
          const q = i * (sides + 1) + j, r = q + sides + 1;
          idx.push(q, q + 1, r, q + 1, r + 1, r);
        }
      }
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setIndex(idx);
    parts.push(tint(g, k < 3 ? GOLD : 0xe29b08));
  });

  const count = Math.max(1, Math.round((len * (scaleTo - scaleFrom)) / scaleStep));
  const scale = scaleCanopy(size), web = diaphragm(near);
  const m = new THREE.Matrix4(), z = new THREE.Vector3(0, 0, 1);
  for (let i = 0; i <= count; i++) {
    const { p, t, n } = frame(scaleFrom + ((scaleTo - scaleFrom) * i) / count);
    m.makeBasis(t, n, z).setPosition(p);
    parts.push(web.clone().applyMatrix4(m), scale.clone().applyMatrix4(m));
  }
  return parts;
}

/** Folded canopy over the tubes: a crown of points swept back towards the tail. Local x = along, y = up */
function scaleCanopy(size: number): THREE.BufferGeometry {
  const reach = [2.2, 1.0, 3.7, 1.9, 5.6, 1.9, 3.7, 1.0, 2.2];
  const n = reach.length;
  const lip: THREE.Vector3[] = [], base: THREE.Vector3[] = [], tip: THREE.Vector3[] = [], under: THREE.Vector3[] = [];
  for (let i = 0; i < n; i++) {
    const a = ((i / (n - 1)) * 2 - 1) * 1.72;
    const s = Math.sin(a), c = Math.cos(a), l = reach[i] * size;
    const at = (x: number, r: number) => new THREE.Vector3(x, 0.35 + c * (r + 0.12), s * r * 0.94);
    lip.push(at(1.1, 2.12));
    base.push(at(0.3, 2.78));
    tip.push(at(-l, 2.7 + l * 0.32));
    under.push(at(-0.5, 2.3));
  }
  const pos: number[] = [];
  const quad = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3) => {
    for (const v of [a, c, b, b, c, d]) pos.push(v.x, v.y, v.z);
  };
  for (let i = 0; i < n - 1; i++) {
    quad(lip[i], lip[i + 1], base[i], base[i + 1]);
    quad(base[i], base[i + 1], tip[i], tip[i + 1]);
    quad(tip[i], tip[i + 1], under[i], under[i + 1]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  const out = tint(g, GOLD_LIGHT);
  // Undersides are in permanent shade on the real plates
  const col = out.attributes.aGold as THREE.BufferAttribute, d = new THREE.Color(GOLD_DEEP);
  for (let i = 0; i < col.count; i++) if (Math.floor(i / 6) % 3 === 2) col.setXYZ(i, d.r, d.g, d.b);
  return out;
}

function diaphragm(near: boolean): THREE.BufferGeometry {
  const s = new THREE.Shape(([[0, 1.8], [1.4, 0.9], [2.0, -0.9], [0, -0.55], [-2.0, -0.9], [-1.4, 0.9]] as const).map(([z, n]) => new THREE.Vector2(-z, n)));
  const parts = [tint(new THREE.ExtrudeGeometry(s, { depth: 0.35, bevelEnabled: false }).rotateY(Math.PI / 2), GOLD_DEEP)];
  if (near) for (const [oz, on] of TUBES) for (const x of [-0.75, 0.75]) {
    parts.push(tint(new THREE.CylinderGeometry(TUBE_R + 0.11, TUBE_R + 0.11, 0.22, 12, 1).rotateZ(Math.PI / 2).translate(x, on, oz), GOLD));
  }
  return mergeGeometries(parts)!;
}

// --- Head outlines, in photo pixels: muzzle at the left, neck leaving lower right -------------------------------

const HEAD_SKIN: P2[] = [
  [186, 272, 1], [158, 268], [165, 225], [200, 185], [232, 165], [270, 156], [305, 170], [335, 195, 1], [348, 176], [378, 160], [408, 157, 1],
  [440, 138], [467, 123, 1], [470, 150, 1], [480, 152, 1], [495, 110], [530, 78], [580, 66], [625, 72], [650, 92, 1], [700, 88], [760, 72], [800, 57, 1],
  [850, 85], [882, 118, 1], [840, 112], [797, 122, 1], [830, 138, 1], [795, 157, 1], [860, 168], [920, 172], [965, 168, 1], [985, 130], [1030, 110], [1080, 108],
  [1130, 135], [1153, 180], [1140, 230], [1100, 252], [1040, 257], [980, 250], [920, 238], [850, 218], [790, 208], [730, 212, 1], [755, 250, 1],
  [830, 262], [930, 260], [1020, 272], [1087, 300, 1], [1030, 312], [940, 325], [860, 330], [780, 318], [700, 295], [665, 290, 1], [700, 320],
  [760, 340], [860, 342], [950, 345], [1012, 365, 1], [930, 395], [850, 417], [790, 412], [735, 395], [680, 390, 1], [740, 425], [830, 432], [930, 424],
  [1000, 438], [1048, 458, 1], [980, 495], [890, 522], [810, 532], [740, 520], [660, 490], [620, 502, 1], [700, 550], [770, 600], [830, 655],
  [877, 712, 1], [800, 712], [730, 690], [680, 650], [645, 612, 1], [540, 620, 1], [540, 665], [520, 700], [505, 710, 1], [480, 665], [430, 622, 1],
  [370, 610], [310, 580], [285, 545, 1], [250, 558, 1], [232, 520, 1], [205, 565, 1], [172, 525], [158, 450, 1], [125, 505, 1], [92, 490], [88, 440], [100, 400, 1],
  [66, 415, 1], [95, 385, 1], [68, 368, 1], [120, 335], [170, 312, 1], [186, 342, 1], [240, 350], [300, 346], [338, 322, 1], [318, 285], [285, 262], [240, 250], [205, 256],
];
const CHEEK: P2[] = [
  [172, 306, 1], [120, 330], [68, 368, 1], [100, 385, 1], [66, 415, 1], [120, 410, 1], [125, 448, 1], [160, 422, 1], [198, 505, 1], [237, 468, 1], [285, 545, 1],
  [340, 477, 1], [412, 567, 1], [458, 474, 1], [523, 507, 1], [545, 403, 1], [655, 372, 1], [600, 303, 1], [560, 298], [520, 280], [470, 290], [400, 312], [350, 330, 1], [300, 352], [240, 356], [188, 348, 1],
];
const TEMPLE: P2[] = [[552, 285, 1], [575, 245], [620, 210], [680, 198], [725, 215], [755, 250, 1], [700, 275], [640, 300], [590, 306]];
const BROW: P2[] = [[334, 312, 1], [303, 300], [305, 250], [340, 205], [400, 165], [467, 123, 1], [458, 165], [425, 192], [375, 228], [348, 270]];
const HEART: P2[] = [[412, 290, 1], [378, 262], [370, 232], [388, 212], [412, 226, 1], [436, 208], [456, 224], [450, 258]];
const NOSE: P2[] = [[205, 254, 1], [168, 270], [158, 245], [185, 222], [214, 226, 1], [218, 190], [250, 168], [292, 180], [328, 212, 1], [286, 206, 1], [262, 226], [228, 232]];
const FRINGE: P2[] = [[120, 440, 1], [150, 520], [205, 585, 1], [215, 545, 1], [258, 612, 1], [275, 575, 1], [340, 650, 1], [352, 612, 1], [440, 668], [530, 742, 1], [540, 690, 1], [600, 722], [690, 800, 1], [675, 700, 1], [640, 560, 1], [400, 470], [160, 400, 1]];
/** Solid skull between the cheek plates */
const CORE: P2[] = [
  [205, 215, 1], [330, 212], [480, 165], [640, 112], [770, 150], [820, 240], [780, 400], [690, 520], [560, 600], [430, 600], [310, 560], [200, 490], [130, 420], [110, 372, 1],
  [190, 350, 1], [330, 350, 1], [350, 318, 1], [320, 272, 1], [205, 262, 1],
];

/** Lifts the muzzle so the jaws gape: traced points left of the mouth corner move up */
const gape = (x: number, y: number): [number, number] => [x, x < 330 && y < 300 ? y - (330 - x) * 0.3 : y];
const agape = (pts: P2[]): P2[] => pts.map((p) => [...gape(p[0], p[1]), ...p.slice(2)] as P2);

function head(at: THREE.Vector2, s: number, tilt: number, near: boolean): { parts: THREE.BufferGeometry[]; mouth: THREE.Vector3 } {
  // Neck joint in the photo is (790, 440); mirror x so the muzzle faces east
  const c = Math.cos(tilt) * s, k = Math.sin(tilt) * s;
  const m = new THREE.Matrix3().set(-c, k, at.x + 790 * c - 440 * k, -k, -c, at.y + 790 * k + 440 * c, 0, 0, 1);
  const shop = new PlateShop(m, near ? 3 : 1);
  const w = 3.5;
  shop.pair(agape(HEAD_SKIN), w, 0.3, GOLD);
  shop.pair(CHEEK, w + 0.62, 0.26, GOLD_LIGHT, near ? ([[155, 393], [225, 411], [297, 441], [392, 447], [468, 413], [543, 332]] as const).map(([x, y]) => disc(x, y, 17)) : []);
  shop.pair(TEMPLE, w + 0.5, 0.24, GOLD_LIGHT);
  shop.pair(BROW, w + 0.45, 0.4, GOLD_LIGHT);
  shop.pair(agape(NOSE), w + 0.35, 0.4, GOLD_LIGHT);
  shop.pair(disc(413, 247, 56, near ? 24 : 12), w + 0.3, 0.75, GOLD);
  shop.pair(HEART, w + 0.95, 0.16, EYE, [], 1);
  if (near) {
    for (const [x, y] of [[147, 334], [165, 361], [195, 376], [239, 368], [281, 362], [318, 336], [465, 170], [505, 180], [540, 204], [560, 237], [556, 271]]) shop.pair(disc(x, y, 17, 12), w + 0.8, 0.22, GOLD_LIGHT);
    // Cheek plate stands off the skin on dark backing, which also shows through its round holes
    shop.pair(outline([[150, 345, 1], [100, 390, 1], [230, 450, 1], [400, 500, 1], [520, 470, 1], [600, 340, 1], [470, 310, 1]], 1), w + 0.3, 0.3, GOLD_DARK);
  }
  // Parallel inner ribs give the many-layered look from the front
  for (const z of near ? [-2.1, -0.7, 0.7, 2.1] : [-1.5, 1.5]) {
    shop.plate(outline(FRINGE, 1), z - 0.14, 0.28, GOLD_DEEP);
    shop.plate(outline(agape(NOSE), near ? 2 : 1), z - 0.14, 0.28, GOLD);
    shop.plate(outline([[430, 180, 1], [495, 108], [560, 56], [640, 66, 1], [760, 40, 1], [820, 100, 1], [760, 150, 1]], near ? 2 : 1), z - 0.14, 0.28, GOLD);
    shop.plate(outline([[185, 345, 1], [170, 306, 1], [60, 366, 1], [95, 384, 1], [58, 416, 1], [130, 430, 1]], 1), z - 0.14, 0.28, GOLD);
  }
  shop.plate(outline(agape(CORE), near ? 2 : 1), -w + 0.02, 2 * w - 0.04, GOLD_DEEP);
  // Lip rolls across the muzzle, throat glow and the burner nozzle
  shop.plate(disc(196, 242 - 40, 20, 12), -w - 0.2, 2 * w + 0.4, GOLD_LIGHT);
  shop.plate(disc(180, 352, 14, 10), -w - 0.2, 2 * w + 0.4, GOLD_LIGHT);
  shop.plate([[322, 278], [346, 318], [328, 346], [312, 346], [328, 316], [308, 280]].map(([x, y]) => new THREE.Vector2(x, y)), -w + 0.3, 2 * w - 0.6, THROAT, [], 0.5);
  const at3 = (x: number, y: number, z: number) => {
    const v = shop.map(x, y);
    return new THREE.Vector3(v.x, v.y, z);
  };
  shop.parts.push(tint(new THREE.SphereGeometry(0.75, near ? 14 : 8, near ? 10 : 6).translate(...at3(276, 304, 0).toArray()), STEEL));
  // Fangs: long canines at the corners, small teeth between, upper and lower
  for (let i = 0; i <= 6; i++) {
    const z = -3 + i, big = i === 0 || i === 6;
    const up = at3(...gape(208, 262), z), lo = at3(200, 348, z);
    const dir = shop.map(0, 100).sub(shop.map(0, 0)).normalize();
    const ang = Math.atan2(dir.y, dir.x);
    const l = big ? 1.25 : 0.7, r = big ? 0.26 : 0.2;
    shop.parts.push(
      tint(new THREE.ConeGeometry(r, l, 6).translate(0, l / 2, 0).rotateZ(ang - Math.PI / 2).translate(up.x, up.y, up.z), 0xfff0c0),
      tint(new THREE.ConeGeometry(r, l, 6).translate(0, l / 2, 0).rotateZ(ang + Math.PI / 2).translate(lo.x, lo.y, lo.z), 0xfff0c0),
    );
  }
  // Whiskers trailing from the upper lip
  for (const sz of [-1, 1]) {
    const c3 = new THREE.CatmullRomCurve3([at3(190, 215, sz * 3.7), at3(135, 245, sz * 4.4), at3(112, 330, sz * 4.9), at3(122, 430, sz * 5.1), at3(168, 500, sz * 5.3), at3(220, 500, sz * 5.6)]);
    const g = new THREE.TubeGeometry(c3, near ? 24 : 6, 0.19, near ? 7 : 4, false);
    const p = g.attributes.position, uv = g.attributes.uv, q = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) {
      const u = uv.getX(i);
      c3.getPointAt(Math.min(1, u), q);
      const f = 1 - 0.85 * u;
      p.setXYZ(i, q.x + (p.getX(i) - q.x) * f, q.y + (p.getY(i) - q.y) * f, q.z + (p.getZ(i) - q.z) * f);
    }
    shop.parts.push(tint(g, GOLD_LIGHT));
  }
  return { parts: shop.parts, mouth: at3(190, 285, 0) };
}

// --- Tail outlines, in photo pixels: flames at the upper left, tubes leaving lower right -------------------------

const TAIL: P2[] = [
  [165, 478, 1], [205, 550, 1], [292, 612, 1], [288, 634, 1], [235, 620, 1], [183, 568, 1], [205, 640, 1], [250, 680, 1], [330, 705, 1], [312, 745, 1], [375, 780, 1], [440, 793, 1],
  [487, 737, 1], [505, 765, 1], [493, 803, 1], [548, 765, 1], [540, 700, 1], [525, 690, 1], [550, 700, 1], [568, 738, 1], [588, 712, 1], [572, 655, 1], [610, 640, 1], [605, 620, 1], [560, 605, 1],
  [520, 598, 1], [550, 555, 1], [528, 488, 1], [518, 530, 1], [500, 545, 1], [495, 485, 1], [425, 392, 1], [420, 425, 1], [447, 490, 1], [380, 408, 1], [343, 340, 1], [325, 375, 1], [345, 430, 1],
  [305, 358, 1], [290, 395, 1], [270, 372, 1], [243, 327, 1], [232, 370, 1], [240, 405, 1], [213, 345, 1], [200, 375, 1], [205, 410, 1], [155, 375, 1], [142, 410, 1], [150, 445, 1], [215, 480, 1], [265, 520, 1], [262, 540, 1], [200, 505, 1],
];
const LOOP: P2[] = [[253, 457, 1], [330, 478], [400, 525], [422, 570], [397, 606], [352, 616], [314, 585], [295, 525]];
const LOOP_HOLE: P2[] = [[318, 500, 1], [365, 522], [392, 556], [380, 590], [350, 592], [330, 560]];
const LOOP_PETAL: P2[] = [[330, 548, 1], [368, 552], [388, 574], [360, 584], [342, 572]];

function tail(at: THREE.Vector2, s: number, tilt: number, near: boolean): THREE.BufferGeometry[] {
  const c = Math.cos(tilt) * s, k = Math.sin(tilt) * s;
  const m = new THREE.Matrix3().set(c, k, at.x - 560 * c - 690 * k, k, -c, at.y - 560 * k + 690 * c, 0, 0, 1);
  const shop = new PlateShop(m, near ? 3 : 1);
  const petals: P2[][] = [
    [[350, 690, 1], [342, 655], [362, 630], [386, 640, 1], [378, 668]],
    [[415, 690, 1], [440, 662], [468, 668], [480, 700], [470, 730, 1], [440, 712]],
    [[455, 625, 1], [470, 602], [500, 604], [520, 628, 1], [488, 634]],
    [[420, 572, 1], [418, 540], [440, 528], [462, 540, 1], [446, 566]],
  ];
  const holes = near ? [disc(421, 628, 20, 16), ...petals.map((p) => outline(p, 2))] : [];
  const w = 3.5;
  shop.pair(TAIL, w, 0.3, GOLD_LIGHT, holes);
  shop.pair(LOOP, w + 0.7, 0.3, GOLD_DEEP, [outline(LOOP_HOLE, near ? 3 : 1)]);
  shop.pair(LOOP_PETAL, w + 0.75, 0.24, GOLD);
  for (const z of near ? [-1.75, 0, 1.75] : [0]) {
    // Inner combs are offset so the flames interleave behind the outer plates
    const o = 14 + Math.abs(z) * 6;
    shop.plate(TAIL.map(([x, y]) => new THREE.Vector2(395 + (x - 395) * 0.95 - o * 0.5, 600 + (y - 600) * 1.04 - o)), z - 0.14, 0.28, GOLD);
  }
  // Solid heart carrying the plates, and the stacked lens petals that face west
  shop.plate(outline([[330, 560, 1], [420, 510], [520, 560], [590, 650], [540, 740], [430, 740], [345, 690]], near ? 2 : 1), -2.6, 5.2, GOLD_DEEP);
  const lens = (z: number, x: number, y: number, a: number, b: number, col: number) => {
    const g = new THREE.CylinderGeometry(1, 1, 0.22, near ? 20 : 8).scale(a, 1, b).rotateZ(Math.PI / 2 - 0.5);
    const v = shop.map(x, y);
    shop.parts.push(tint(g.translate(v.x, v.y, z), col));
  };
  for (const [i, y] of [500, 590, 680].entries()) {
    lens(0, 258 + i * 14, y, 1.55, 1.25, i === 1 ? GOLD_LIGHT : GOLD);
    for (const sz of [-1, 1]) lens(sz * 2.05, 272 + i * 14, y - 30, 1.9, 1.15, GOLD);
  }
  return shop.parts;
}

export function buildDragon(deckY: (x: number) => number): DragonModel {
  const sections: DragonSection[] = [];
  const feet: DragonModel['feet'] = [];
  const hangers: DragonModel['hangers'] = [];
  const add = (make: (near: boolean) => THREE.BufferGeometry[], center: THREE.Vector3) => {
    const bake = (near: boolean) => mergeGeometries(make(near))!.translate(-center.x, -center.y, -center.z);
    sections.push({ near: bake(true), far: bake(false), center });
  };

  // Three humps over the 128, 200 and 72 m spans; between them the tubes dive into the piers
  for (const [x0, x1, rise, step, size] of [[-232, -106, 27, 7.4, 1], [-78, 100, 41, 7.6, 1.08], [128, 196, 18, 6.6, 0.84]]) {
    const mid = (x0 + x1) / 2, half = (x1 - x0) / 2, y0 = deckY(x0), y1 = deckY(x1);
    const yAt = (x: number) => {
      const u = (x - mid) / half;
      return y0 + ((y1 - y0) * (u + 1)) / 2 + rise * (1 - Math.pow(Math.abs(u), 2.1));
    };
    const over = 1 + 9.5 / half, path: THREE.Vector2[] = [];
    for (let i = 0; i <= 28; i++) {
      const x = mid + half * over * ((i / 28) * 2 - 1);
      path.push(new THREE.Vector2(x, yAt(x)));
    }
    add((near) => body(path, near, step, size, 0.11 + 4 / half / 3, 0.89 - 4 / half / 3), new THREE.Vector3(mid, y0 + rise * 0.5, 0));
    feet.push({ x: x0, dir: 1 }, { x: x1, dir: -1 });
    const n = Math.round((2 * half - 26) / 7.5);
    for (let i = 0; i <= n; i++) {
      const x = mid - half + 13 + ((2 * half - 26) * i) / n;
      const top = yAt(x) - 1.1;
      for (const sx of [-1, 1]) for (const z of [-0.45, 0.45]) hangers.push([new THREE.Vector3(x, top, z), new THREE.Vector3(x + sx * 1.9, deckY(x) + 0.6, z)]);
    }
  }

  // Neck and head at the east end, facing the sea
  const nx = 226, ny = deckY(nx);
  const neckEnd = new THREE.Vector2(nx + 20.5, ny + 16.5);
  const neck = [[-6, -8], [0, 0.2], [5.5, 7], [12.5, 12.8], [20.5, 16.5], [23, 17.4]].map(([x, y]) => new THREE.Vector2(nx + x, ny + y));
  let mouth = new THREE.Vector3();
  add((near) => {
    const h = head(neckEnd, 0.0185, 0.12, near);
    mouth = h.mouth;
    return [...body(neck, near, 6, 0.7, 0.42, 0.58), ...h.parts];
  }, new THREE.Vector3(nx + 18, ny + 16, 0));
  feet.push({ x: nx, dir: 1 });

  // Tail flames at the west end
  const tx = -262, ty = deckY(tx);
  const root = [[-21, 17.2], [-18.5, 16], [-11.5, 11.8], [-5, 6.6], [0, 0.2], [6, -8]].map(([x, y]) => new THREE.Vector2(tx + x, ty + y));
  add((near) => [...body(root, near, 6, 0.7, 0.4, 0.55), ...tail(new THREE.Vector2(tx - 18, ty + 15.8), 0.031, 0.05, near)], new THREE.Vector3(tx - 16, ty + 14, 0));
  feet.push({ x: tx, dir: -1 });

  return { sections, feet, hangers, mouth };
}

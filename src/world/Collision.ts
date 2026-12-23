import type { BridgeDeckSpan, MoveQuery, MoveResult, Solid } from '../core/types';

type Pt = [number, number];

const CELL = 40;
/** Below this much headroom under a deck you are treated as up on it, not passing beneath */
export const DECK_CLEARANCE = 3;
/** The parapet line sits this far inside the deck edge (see buildBridgeDeck) */
const RAIL_INSET = 0.4;
const RAIL_TOP = 2.6;

const key = (gx: number, gz: number) => (gx + 5000) * 10000 + gz + 5000;

/** Solid footprints (houses, landmarks) plus bridge railings, resolved against a moving body made of circles */
export class Collision {
  private readonly grid = new Map<number, Solid[]>();
  private readonly found: Solid[] = [];
  private readonly ignored = new Set<Solid>();
  private readonly push = { x: 0, z: 0, depth: 0 };

  constructor(
    private readonly decks: readonly BridgeDeckSpan[],
    private readonly deckHeight: (span: BridgeDeckSpan, t: number) => number,
  ) {}

  add(s: Solid): void {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const [x, z] of s.ring) {
      x0 = Math.min(x0, x); x1 = Math.max(x1, x);
      z0 = Math.min(z0, z); z1 = Math.max(z1, z);
    }
    for (let gx = Math.floor(x0 / CELL); gx <= Math.floor(x1 / CELL); gx++) {
      for (let gz = Math.floor(z0 / CELL); gz <= Math.floor(z1 / CELL); gz++) {
        const list = this.grid.get(key(gx, gz));
        if (list) list.push(s);
        else this.grid.set(key(gx, gz), [s]);
      }
    }
  }

  /** Every solid once, for surveys of the built-up area */
  footprints(): Set<Solid> {
    const all = new Set<Solid>();
    for (const l of this.grid.values()) for (const s of l) all.add(s);
    return all;
  }

  /** Top of the tallest full-size solid over a point, or -Infinity in the open */
  roofAt(x: number, z: number): number {
    const list = this.grid.get(key(Math.floor(x / CELL), Math.floor(z / CELL)));
    let top = -Infinity;
    if (list) for (const s of list) if (!s.thin && s.top > top && pointIn(x, z, s.ring)) top = s.top;
    return top;
  }

  private near(x: number, z: number, reach: number, y: number): Solid[] {
    const out = this.found;
    out.length = 0;
    for (let gx = Math.floor((x - reach) / CELL); gx <= Math.floor((x + reach) / CELL); gx++) {
      for (let gz = Math.floor((z - reach) / CELL); gz <= Math.floor((z + reach) / CELL); gz++) {
        const list = this.grid.get(key(gx, gz));
        if (!list) continue;
        for (const s of list) {
          if (!s.passable && y < s.top && y + 1.5 > s.base && !this.ignored.has(s) && !out.includes(s)) out.push(s);
        }
      }
    }
    return out;
  }

  /**
   * Moves a body from (x0,z0) to (x1,z1), sliding it along anything solid.
   * The body is one circle per entry in `offsets`, spaced along its heading.
   */
  move(q: MoveQuery): MoveResult {
    const { x0, z0, y, radius: r, offsets } = q;
    const fx = Math.sin(q.heading), fz = -Math.cos(q.heading);
    const reach = r + Math.max(...offsets.map(Math.abs)) + 1;
    const dx = q.x1 - x0, dz = q.z1 - z0;
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / Math.min(0.5, r)));

    // Someone who starts inside a footprint (mode switch, landing) may always walk out of it
    this.ignored.clear();
    for (const s of this.near(x0, z0, reach, y)) if (pointIn(x0, z0, s.ring)) this.ignored.add(s);

    let x = x0, z = z0, nx = 0, nz = 0, hit = false;
    let before = this.overlap(x0, z0, x0, z0, fx, fz, q, reach);
    for (let i = 0; i < steps; i++) {
      const px = x, pz = z;
      x += dx / steps;
      z += dz / steps;
      let left = 0;
      for (let k = 0; k < 6; k++) {
        left = this.overlap(x, z, px, pz, fx, fz, q, reach);
        if (left < 0.001) break;
        hit = true;
        const l = Math.hypot(this.push.x, this.push.z) || 1;
        nx = this.push.x / l;
        nz = this.push.z / l;
        x += this.push.x;
        z += this.push.z;
      }
      if (left >= 0.001) left = this.overlap(x, z, px, pz, fx, fz, q, reach);
      // Wedged between two walls: stay put rather than squeeze through
      if (left > 0.05 && left > before + 0.02) {
        x = px;
        z = pz;
        break;
      }
      before = Math.min(before, left);
    }
    return { x, z, hit, nx, nz };
  }

  /** Deepest overlap of the body at (x,z); leaves the correcting shift in `push`. (rx,rz) is a point known to be outside. */
  private overlap(x: number, z: number, rx: number, rz: number, fx: number, fz: number, q: MoveQuery, reach: number): number {
    const p = this.push;
    p.x = p.z = p.depth = 0;
    const solids = this.near(x, z, reach, q.y);
    for (const o of q.offsets) {
      const cx = x + fx * o, cz = z + fz * o;
      for (const s of solids) {
        const ring = s.ring;
        if (pointIn(cx, cz, ring)) {
          // Leave through the wall that was crossed, never on into the neighbouring house
          let best = -1, bestT = Infinity;
          for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
            const t = crossing(rx, rz, cx, cz, ring[j], ring[i]);
            if (t < bestT) {
              bestT = t;
              best = i;
            }
          }
          if (best < 0) continue;
          this.fromLine(cx, cz, rx, rz, ring[(best + ring.length - 1) % ring.length], ring[best], q.radius);
        } else {
          for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) this.fromSegment(cx, cz, ring[j], ring[i], q.radius);
        }
      }
      if (q.rails) this.fromRails(cx, cz, rx, rz, q.y, q.radius);
    }
    return p.depth;
  }

  private keep(x: number, z: number, depth: number): void {
    if (depth <= this.push.depth) return;
    this.push.x = x * depth;
    this.push.z = z * depth;
    this.push.depth = depth;
  }

  private fromSegment(cx: number, cz: number, a: Pt, b: Pt, r: number): void {
    const ex = b[0] - a[0], ez = b[1] - a[1];
    const t = Math.max(0, Math.min(1, ((cx - a[0]) * ex + (cz - a[1]) * ez) / (ex * ex + ez * ez || 1)));
    const dx = cx - a[0] - ex * t, dz = cz - a[1] - ez * t;
    const d = Math.hypot(dx, dz);
    if (d < r && d > 1e-6) this.keep(dx / d, dz / d, r - d);
  }

  /** The circle's centre is past the wall line: push back to the side (rx,rz) is on */
  private fromLine(cx: number, cz: number, rx: number, rz: number, a: Pt, b: Pt, r: number): void {
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    let nx = (b[1] - a[1]) / l, nz = -(b[0] - a[0]) / l;
    if ((rx - a[0]) * nx + (rz - a[1]) * nz < 0) {
      nx = -nx;
      nz = -nz;
    }
    this.keep(nx, nz, r - ((cx - a[0]) * nx + (cz - a[1]) * nz));
  }

  private fromRails(cx: number, cz: number, rx: number, rz: number, y: number, r: number): void {
    for (const s of this.decks) {
      const dx = s.x2 - s.x1, dz = s.z2 - s.z1;
      const len = Math.hypot(dx, dz);
      const ux = dx / len, uz = dz / len;
      const along = (cx - s.x1) * ux + (cz - s.z1) * uz;
      const [from, to] = s.rails ?? [0, len];
      if (along < from || along > to) continue;
      const side = (cz - s.z1) * ux - (cx - s.x1) * uz;
      const rail = s.width / 2 - RAIL_INSET;
      if (Math.abs(side) > rail + r + 2 || Math.abs(side) < rail - r) continue;
      const deckY = this.deckHeight(s, along / len);
      if (y < deckY - DECK_CLEARANCE || y > deckY + RAIL_TOP) continue;
      const refSide = (rz - s.z1) * ux - (rx - s.x1) * uz;
      const sg = Math.sign(side);
      const wasInside = refSide * sg < rail;
      const depth = wasInside ? Math.abs(side) - (rail - r) : rail + r - Math.abs(side);
      if (depth <= 0) continue;
      const dir = wasInside ? -sg : sg;
      this.keep(-uz * dir, ux * dir, depth);
    }
  }
}

/** Fraction along p→c where it crosses segment ab, or Infinity */
function crossing(px: number, pz: number, cx: number, cz: number, a: Pt, b: Pt): number {
  const dx = cx - px, dz = cz - pz;
  const ex = b[0] - a[0], ez = b[1] - a[1];
  const den = dx * ez - dz * ex;
  if (Math.abs(den) < 1e-9) return Infinity;
  const t = ((a[0] - px) * ez - (a[1] - pz) * ex) / den;
  const u = ((a[0] - px) * dz - (a[1] - pz) * dx) / den;
  return t >= 0 && t <= 1 && u >= -1e-6 && u <= 1 + 1e-6 ? t : Infinity;
}

const BANDS = 256;
interface BandIndex {
  z0: number;
  scale: number;
  edges: number[][];
}
const bandCache = new WeakMap<Pt[], BandIndex>();

/** Edges of a long outline (the river has thousands) sorted into z bands, so a query only visits the few it can cross */
function bandsOf(ring: Pt[]): BandIndex {
  let b = bandCache.get(ring);
  if (b) return b;
  let z0 = Infinity, z1 = -Infinity;
  for (const p of ring) {
    if (p[1] < z0) z0 = p[1];
    if (p[1] > z1) z1 = p[1];
  }
  b = { z0, scale: BANDS / Math.max(1e-6, z1 - z0), edges: Array.from({ length: BANDS + 1 }, () => []) };
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i][1], c = ring[j][1];
    if (a === c) continue;
    const from = Math.floor((Math.min(a, c) - z0) * b.scale), to = Math.floor((Math.max(a, c) - z0) * b.scale);
    for (let k = from; k <= to; k++) b.edges[k].push(i);
  }
  bandCache.set(ring, b);
  return b;
}

export function pointIn(x: number, z: number, ring: Pt[]): boolean {
  let inside = false;
  const cross = (i: number, j: number): void => {
    const a = ring[i], b = ring[j];
    if (a[1] > z !== b[1] > z && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  };
  if (ring.length > 64) {
    const b = bandsOf(ring);
    const l = b.edges[Math.floor((z - b.z0) * b.scale)];
    if (l) for (const i of l) cross(i, i ? i - 1 : ring.length - 1);
    return inside;
  }
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) cross(i, j);
  return inside;
}

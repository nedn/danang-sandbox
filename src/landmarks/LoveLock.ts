import * as THREE from 'three';
import type { WorldQuery } from '../core/types';
import { solidRound } from './solids';
import { bakeFloodlight, canvasTexture, floodlitMarble, instanced, loadSculpt, Parts, place } from './sculpt';

const DECK_Y = 2.72;
const HALF_W = 3.6;
const DROPS = 240;
/** The carp's open mouth in the statue's own space */
const MOUTH = new THREE.Vector3(-6.4, 10.7, 0);

/** Plump heart, point down, about 2 units tall */
function heartGeometry(rings = 4, segs = 18): THREE.BufferGeometry {
  const pos: number[] = [], idx: number[] = [];
  for (const side of [1, -1]) {
    const base = pos.length / 3;
    for (let r = 0; r <= rings; r++) for (let i = 0; i <= segs; i++) {
      const k = Math.sin(((r / rings) * Math.PI) / 2), t = (i / segs) * Math.PI * 2;
      const x = 16 * Math.sin(t) ** 3, y = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);
      pos.push((x / 16) * k, ((y + 2) / 15) * k, side * 0.42 * Math.sqrt(Math.max(0, 1 - k * k)));
    }
    for (let r = 0; r < rings; r++) for (let i = 0; i < segs; i++) {
      const a = base + r * (segs + 1) + i, b = a + 1, c = a + segs + 1, d = c + 1;
      if (side > 0) idx.push(a, c, b, b, c, d);
      else idx.push(a, b, c, b, d, c);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  if (g.attributes.normal.getZ(0) < 0) {
    g.setIndex(idx.map((_, i) => idx[i - (i % 3) + [0, 2, 1][i % 3]]));
    g.computeVertexNormals();
  }
  return g;
}

/** Brass-style padlock with an open shackle loop */
function padlockGeometry(): THREE.BufferGeometry {
  const p = new Parts(), m = new THREE.MeshBasicMaterial();
  p.box(m, 0xffffff, 0.2, 0.17, 0.075, 0, -0.1, 0);
  p.add(m, new THREE.TorusGeometry(0.065, 0.018, 3, 5, Math.PI), 0xdddddd, 0, 0.02, 0);
  const g = new THREE.Group();
  p.build(g);
  return (g.children[0] as THREE.Mesh).geometry;
}

function plankTexture(): THREE.CanvasTexture {
  const t = canvasTexture(256, 256, (ctx) => {
    for (let r = 0; r < 12; r++) {
      const y = (r * 256) / 12, l = 38 + ((r * 37) % 11);
      ctx.fillStyle = `hsl(${24 + ((r * 13) % 6)},34%,${l}%)`;
      ctx.fillRect(0, y, 256, 22);
      for (let g = 0; g < 14; g++) {
        ctx.fillStyle = `rgba(40,22,10,${0.05 + ((g * 7 + r * 3) % 9) * 0.012})`;
        ctx.fillRect(((g * 53 + r * 91) % 256) - 40, y + ((g * 5 + r) % 19), 90 + ((g * 31) % 120), 1);
      }
      ctx.fillStyle = '#241409';
      ctx.fillRect(0, y + 19.5, 256, 2);
      ctx.fillStyle = 'rgba(230,230,230,.5)';
      for (const sx of [10, 126, 242]) ctx.fillRect(sx, y + 9, 2, 2);
    }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

function dropTexture(): THREE.CanvasTexture {
  return canvasTexture(32, 32, (ctx) => {
    const g = ctx.createRadialGradient(16, 16, 1, 16, 16, 16);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.45, 'rgba(240,250,255,.55)');
    g.addColorStop(1, 'rgba(230,245,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 32, 32);
  });
}

/** Cầu Tình Yêu (the bow-shaped lovers' pier with its red heart lamps) and Cá Chép Hóa Rồng, the marble dragon-carp */
export class LoveLock {
  readonly group = new THREE.Group();
  private readonly marble = floodlitMarble(0.36);
  private readonly hearts = [0, 1].map(() => new THREE.MeshStandardMaterial({ color: 0xe8112d, emissive: 0xff1838, emissiveIntensity: 0.4, roughness: 0.22 }));
  private readonly strip = new THREE.MeshStandardMaterial({ color: 0xffc4cf, emissive: 0xff5a7d, emissiveIntensity: 0.2, vertexColors: true });
  private readonly spray: THREE.BufferGeometry;
  private readonly sprayMat: THREE.PointsMaterial;
  private readonly drops = Array.from({ length: DROPS }, (_, i) => ({ t: i / DROPS, a: Math.random() * 6.28, r: Math.random() }));
  private readonly mouth: THREE.Vector3;
  private disposed = false;

  constructor(world: WorldQuery, x: number, z: number) {
    this.group.name = 'LoveLockAndCarp';
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    this.group.add(g);

    const curve = new THREE.CatmullRomCurve3(Array.from({ length: 25 }, (_, i) => {
      const t = i / 24;
      return new THREE.Vector3(4 - Math.sin(t * Math.PI) * 26, DECK_Y, -36 + t * 72);
    }));
    const at = (t: number, off: number, y = 0): THREE.Vector3 => {
      const p = curve.getPointAt(t), q = curve.getTangentAt(t);
      return new THREE.Vector3(p.x - q.z * off, p.y + y, p.z + q.x * off);
    };
    const yawAt = (t: number) => {
      const q = curve.getTangentAt(t);
      return Math.atan2(q.x, q.z);
    };
    const len = curve.getLength();

    const steel = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.38, metalness: 0.55, vertexColors: true });
    const concrete = new THREE.MeshStandardMaterial({ roughness: 0.8, vertexColors: true });
    const wood = new THREE.MeshStandardMaterial({ map: plankTexture(), roughness: 0.72, color: 0xe9d3bb });
    const parts = new Parts();

    // Deck: one smooth ribbon, with a steel edge beam and a line of light under the lip
    const n = 48;
    const ribbon = (profile: [number, number][], uv: boolean): THREE.BufferGeometry => {
      const pos: number[] = [], uvs: number[] = [], idx: number[] = [], w = profile.length;
      for (let i = 0; i <= n; i++) for (let k = 0; k < w; k++) {
        const p = at(i / n, profile[k][0], profile[k][1]);
        pos.push(p.x, p.y, p.z);
        uvs.push(uv ? k * 2 : 0, uv ? ((i / n) * len) / 3 : 0);
        if (i < n && k < w - 1) {
          const a = i * w + k;
          idx.push(a, a + w, a + 1, a + 1, a + w, a + w + 1);
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      geo.setIndex(idx);
      geo.computeVertexNormals();
      return geo;
    };
    const up = ribbon([[HALF_W, 0], [-HALF_W, 0]], true);
    if (up.attributes.normal.getY(0) < 0) {
      up.setIndex(Array.from(up.index!.array, (_, i, ) => up.index!.array[i - (i % 3) + [0, 2, 1][i % 3]]));
      up.computeVertexNormals();
    }
    const deck = new THREE.Mesh(up, wood);
    deck.receiveShadow = true;
    g.add(deck);
    for (const s of [-1, 1]) {
      const beam = ribbon([[s * (HALF_W - 0.02), 0.1], [s * (HALF_W + 0.22), 0.1], [s * (HALF_W + 0.22), -0.62], [s * (HALF_W - 0.5), -0.62], [s * (HALF_W - 0.5), 0]], false);
      if (s > 0) beam.setIndex(Array.from(beam.index!.array, (_, i) => beam.index!.array[i - (i % 3) + [0, 2, 1][i % 3]]));
      beam.computeVertexNormals();
      parts.add(steel, beam, 0xe9ecef);
      const glow = Array.from({ length: n + 1 }, (_, i) => at(i / n, s * (HALF_W + 0.25), -0.28));
      parts.add(this.strip, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(glow), n, 0.06, 4), 0xffffff);
    }
    parts.add(steel, ribbon([[-HALF_W + 0.4, -0.55], [HALF_W - 0.4, -0.55]], false), 0x59606a);
    for (let i = 0; i < 7; i++) for (const s of [-2.3, 2.3]) {
      const p = at((i + 0.5) / 7, s);
      parts.cyl(concrete, 0xcfd2d0, 0.42, 0.5, 9.4, 10, p.x, DECK_Y - 5.4, p.z);
      if (s > 0) {
        const c = at((i + 0.5) / 7, 0);
        parts.box(concrete, 0xc4c7c5, 0.9, 0.7, 6.4, c.x, DECK_Y - 0.95, c.z, 0, yawAt((i + 0.5) / 7) + Math.PI / 2);
      }
    }

    // Railings: posts, a varnished hand rail and wires for the locks
    const bays = 30;
    const locks: THREE.Matrix4[] = [], colors: number[] = [], heartLocks: THREE.Matrix4[] = [];
    const palette = [0xf2b431, 0xd9a441, 0xe23b4b, 0xc9ced4, 0xf07ba0, 0x3f7fd8, 0x35b39b, 0xc78a3a, 0xd8dde2];
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (const s of [-1, 1]) {
      const off = s * (HALF_W - 0.12);
      const rail = (y: number, r: number, seg: number, mat: THREE.Material, col: number) =>
        parts.add(mat, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(Array.from({ length: 33 }, (_, i) => at(i / 32, off, y))), 40, r, seg), col);
      rail(1.2, 0.075, 6, concrete, 0x7a4526);
      rail(1.02, 0.03, 4, steel, 0xf1f3f5);
      for (const y of [0.3, 0.54, 0.78]) rail(y, 0.014, 3, steel, 0xc9cdd1);
      for (let i = 0; i <= bays; i++) {
        const p = at(i / bays, off);
        parts.box(steel, 0xf1f3f5, 0.1, 1.2, 0.14, p.x, DECK_Y + 0.6, p.z, 0, yawAt(i / bays));
        if (i === bays) continue;
        for (let k = 0; k < 9; k++) {
          const t = (i + 0.08 + 0.84 * rnd()) / bays, q = at(t, off + s * (rnd() - 0.5) * 0.05, [0.3, 0.54, 0.78, 0.78][Math.floor(rnd() * 4)] - 0.05);
          const m = place(q.x, q.y, q.z, yawAt(t) + Math.PI / 2 + (rnd() - 0.5) * 0.7, 0.85 + rnd() * 0.5);
          if (k === 0) heartLocks.push(place(q.x, q.y - 0.08, q.z, yawAt(t) + Math.PI / 2, 0.13));
          else {
            locks.push(m);
            colors.push(palette[Math.floor(rnd() * palette.length)]);
          }
        }
      }
    }
    const lockMesh = instanced(padlockGeometry(), new THREE.MeshStandardMaterial({ metalness: 0.65, roughness: 0.34, vertexColors: true }), locks, false);
    colors.forEach((c, i) => lockMesh.setColorAt(i, new THREE.Color(c)));

    // Heart lamps: slim red posts carrying a spray of five hearts, alternately on either side
    const lampHearts: THREE.Matrix4[][] = [[], []];
    const lamps = 10;
    for (let i = 0; i < lamps; i++) {
      const t = 0.07 + (i / (lamps - 1)) * 0.86, s = i % 2 ? 1 : -1;
      const b = at(t, s * (HALF_W - 0.45)), yaw = yawAt(t);
      parts.cyl(steel, 0xc8142b, 0.07, 0.13, 4.8, 8, b.x, DECK_Y + 2.4, b.z).cyl(steel, 0x8f0f20, 0.24, 0.3, 0.35, 10, b.x, DECK_Y + 0.17, b.z);
      for (let h = 0; h < 5; h++) {
        const a = yaw + (h - 2) * 0.62, spread = [0.95, 0.62, 0, 0.62, 0.95][h], y = DECK_Y + [4.5, 5.35, 6.05, 5.35, 4.5][h];
        const side = Math.sign(h - 2), hx = b.x + Math.sin(yaw) * side * spread, hz = b.z + Math.cos(yaw) * side * spread;
        if (h !== 2) parts.add(steel, new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(new THREE.Vector3(b.x, y - 1.3, b.z), new THREE.Vector3(hx, y - 1.2, hz), new THREE.Vector3(hx, y - 0.35, hz)), 6, 0.035, 5), 0xc8142b);
        else parts.cyl(steel, 0xc8142b, 0.04, 0.06, 1.3, 6, b.x, y - 0.95, b.z);
        lampHearts[i % 2].push(place(hx, y, hz, yaw + Math.PI / 2 + (a - yaw) * 0.25, h === 2 ? 0.52 : 0.4));
      }
    }
    // A big open heart frames each way on to the pier
    for (const t of [0.012, 0.988]) {
      const c = at(t, 0), yaw = yawAt(t) , pts: THREE.Vector3[] = [];
      for (let i = 0; i < 48; i++) {
        const a = (i / 48) * Math.PI * 2, hx = (16 * Math.sin(a) ** 3) / 16, hy = (13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a)) / 15;
        pts.push(new THREE.Vector3(c.x + Math.cos(yaw) * hx * 4.5, DECK_Y + 3.9 + hy * 4.1, c.z - Math.sin(yaw) * hx * 4.5));
      }
      const arch = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, true), 72, 0.17, 7, true), this.hearts[0]);
      arch.castShadow = true;
      g.add(arch);
      // Steps down to the promenade
      for (let i = 0; i < 4; i++) parts.box(concrete, i % 2 ? 0xd9d5cc : 0xece8df, 7.2, 0.4, 1.2, c.x + 1.2 + i * 0.75, DECK_Y - 0.22 - i * 0.18, c.z, 0, Math.PI / 2);
    }
    const heart = heartGeometry();
    lampHearts.forEach((m, i) => g.add(instanced(heart, this.hearts[i], m, false)));

    // Locks are thumb-sized: skip them from across the river
    const lod = new THREE.LOD();
    const near = new THREE.Group();
    near.add(lockMesh, instanced(heartGeometry(2, 10), this.hearts[1], heartLocks, false));
    lod.addLevel(near, 0);
    lod.addLevel(new THREE.Object3D(), 140);
    g.add(lod);

    // Carp: tiered octagonal plinth standing at the water's edge
    const statue = new THREE.Group();
    statue.position.set(-10, 0, -48);
    g.add(statue);
    solidRound(world, statue, 0, 0, 6.8, -6, 15);
    const st = new Parts();
    const lathe: [number, number][] = [[7.4, -6], [7.2, 0.6], [7.5, 0.7], [7.5, 1], [6.4, 1.15], [6.2, 1.9], [6.5, 2], [6.5, 2.25], [0.01, 2.4]];
    st.add(concrete, new THREE.LatheGeometry(lathe.map(([r, y]) => new THREE.Vector2(r, y)), 40), 0xe6e2da);
    for (let i = 0; i < 20; i++) st.box(concrete, 0xc9c4ba, 1.5, 0.5, 0.2, Math.sin(i * 0.31416) * 6.25, 1.55, Math.cos(i * 0.31416) * 6.25, 0, i * 0.31416);
    st.build(statue);
    parts.build(g, [this.strip]);
    void this.loadCarp(statue);

    this.mouth = new THREE.Vector3(x - 10 + MOUTH.x, MOUTH.y, z - 48 + MOUTH.z);
    this.spray = new THREE.BufferGeometry();
    this.spray.setAttribute('position', new THREE.BufferAttribute(new Float32Array(DROPS * 3), 3));
    this.spray.boundingSphere = new THREE.Sphere(this.mouth.clone().add(new THREE.Vector3(-9, -5, 0)), 14);
    this.sprayMat = new THREE.PointsMaterial({ size: 0.85, map: dropTexture(), color: 0xf2faff, transparent: true, opacity: 0.55, depthWrite: false });
    this.group.add(new THREE.Points(this.spray, this.sprayMat));
  }

  private async loadCarp(statue: THREE.Group): Promise<void> {
    try {
      const [near, far] = await Promise.all(['near', 'far'].map(async (l) => {
        const { geo } = Object.values(await loadSculpt(`./models/landmarks/dragon_carp_${l}.glb`))[0];
        bakeFloodlight(geo, new THREE.Vector3(-1, -0.2, 0.7), 14);
        return geo;
      }));
      if (this.disposed) return;
      const lod = new THREE.LOD();
      const a = new THREE.Mesh(near, this.marble), b = new THREE.Mesh(far, this.marble);
      a.receiveShadow = b.receiveShadow = b.castShadow = true;
      const proxy = new THREE.Mesh(far, new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }));
      proxy.castShadow = true;
      a.add(proxy);
      lod.addLevel(a, 0);
      lod.addLevel(b, 90);
      statue.add(lod);
      lod.updateMatrixWorld(true);
    } catch (err) {
      console.warn('[LoveLock] carp failed to load', err);
    }
  }

  update(dt: number, elapsed: number, night: number): void {
    this.hearts.forEach((m, i) => (m.emissiveIntensity = (0.22 + night * 1.5) * (0.85 + 0.2 * Math.sin(elapsed * 2.2 + i * 2.4))));
    this.strip.emissiveIntensity = 0.1 + night * 1.6;
    this.marble.emissiveIntensity = night * 0.5;
    this.sprayMat.opacity = 0.55 - night * 0.2;
    const p = this.spray.attributes.position as THREE.BufferAttribute;
    this.drops.forEach((d, i) => {
      d.t = (d.t + dt * 0.62) % 1;
      const s = d.t * 1.9, w = 0.06 + d.t * d.t * 0.95 * d.r;
      p.setXYZ(i, this.mouth.x - 7.2 * s + Math.cos(d.a) * w, Math.max(0.15, this.mouth.y + 2.6 * s - 4.9 * s * s + Math.sin(d.a) * w), this.mouth.z + Math.sin(d.a * 1.7) * w);
    });
    p.needsUpdate = true;
  }

  dispose(): void {
    this.disposed = true;
  }
}

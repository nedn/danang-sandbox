import * as THREE from 'three';
import type { WorldQuery } from '../core/types';
import { Assets } from '../render/Assets';
import { solidBox, solidRing, solidRound } from './solids';
import { addVietRoof, bakeFloodlight, canvasTexture, drapedPaving, floodlitMarble, instanced, loadSculpt, Parts, place } from './sculpt';

/** Faces the sea to the south-south-west, with Son Tra mountain behind */
const YAW = -Math.PI * 0.12;
const PLAZA_R = 41;
/** Top of the lotus the figure stands on, above the plinth floor */
const LOTUS_TOP = 13.6;
/** Linh Ung's main hall and courtyard sit on the level ground west of the statue */
const HALL = { x: -86, z: 2 };
const COURT = { x0: -21, x1: 21, z0: 11, z1: 56 };

/** Paving height above the ground: enough to clear the coarser terrain mesh between samples */
const LIFT = 0.45;

const RED = 0x8e1f1a, DARK_RED = 0x5f1511, CREAM = 0xf3e6c8, STONE = 0xd9d4ca, WHITE = 0xf4f1ea, TEAL = 0x2f8f86;

/** One cupped, pointed lotus petal: root at the origin, tip up and outwards along +z */
function petalGeometry(): THREE.BufferGeometry {
  const nu = 4, nv = 6, pos: number[] = [], col: number[] = [], idx: number[] = [];
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
    const v = j / nv, u = (i / nu) * 2 - 1;
    const half = 0.5 * Math.sin(Math.PI * Math.min(1, 0.28 + v * 0.72)) ** 0.62 * (v > 0.98 ? 0 : 1) + (v > 0.98 ? 0.015 : 0);
    const out = 0.55 * Math.sin(v * 1.9) - 0.16 * v ** 3 + 0.16 * v ** 8;
    pos.push(u * half, v * 1.12, out - 0.3 * u * u * (0.5 + 0.5 * v) + 0.05 * (1 - Math.abs(u)) * (1 - v));
    const s = 0.42 + 0.58 * Math.min(1, v * 1.5) - 0.12 * (Math.abs(u) > 0.8 ? 1 : 0);
    col.push(s, s * 0.985, s * 0.96);
  }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const a = j * (nu + 1) + i, b = a + 1, c = a + nu + 1, d = c + 1;
    idx.push(a, b, c, b, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function signTexture(text: string): THREE.CanvasTexture {
  return canvasTexture(512, 112, (ctx) => {
    ctx.fillStyle = '#6d120e';
    ctx.fillRect(0, 0, 512, 112);
    ctx.strokeStyle = '#e8b84a';
    ctx.lineWidth = 7;
    ctx.strokeRect(8, 8, 496, 96);
    ctx.fillStyle = '#f7cf62';
    ctx.font = 'bold 58px "Times New Roman", Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 256, 60, 460);
  });
}

/** Carved, gilded folding doors with a glowing lattice above */
function doorTextures(): [THREE.CanvasTexture, THREE.CanvasTexture] {
  const draw = (glow: boolean) => canvasTexture(256, 256, (ctx) => {
    ctx.fillStyle = glow ? '#000' : '#5a1d10';
    ctx.fillRect(0, 0, 256, 256);
    for (let k = 0; k < 4; k++) {
      const x = k * 64;
      if (!glow) {
        ctx.fillStyle = '#7d2c17';
        ctx.fillRect(x + 4, 4, 56, 248);
        ctx.strokeStyle = '#c9983c';
        ctx.lineWidth = 3;
        ctx.strokeRect(x + 9, 150, 46, 40);
        ctx.strokeRect(x + 9, 198, 46, 46);
        ctx.fillStyle = '#c9983c';
        ctx.beginPath();
        ctx.arc(x + 32, 221, 11, 0, 7);
        ctx.fill();
      }
      ctx.fillStyle = glow ? '#ffb45a' : '#e9c98d';
      ctx.fillRect(x + 10, 14, 44, 126);
      ctx.strokeStyle = glow ? '#000' : '#6b2413';
      ctx.lineWidth = 3;
      for (let i = -4; i < 14; i++) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(x + 10, 14, 44, 126);
        ctx.clip();
        ctx.beginPath();
        ctx.moveTo(x + 10, 14 + i * 14);
        ctx.lineTo(x + 54, 14 + i * 14 + 44);
        ctx.moveTo(x + 54, 14 + i * 14);
        ctx.lineTo(x + 10, 14 + i * 14 + 44);
        ctx.stroke();
        ctx.restore();
      }
    }
  });
  return [draw(false), draw(true)];
}

/** Tượng Phật Bà Quan Âm (67 m) on her lotus, and Chùa Linh Ứng with its gate, courtyard and row of stone arhats */
export class LadyBuddha {
  readonly group = new THREE.Group();
  private readonly marble = floodlitMarble(0.4, 0xfaf9f5);
  private readonly lotus = new THREE.MeshStandardMaterial({ color: 0xf7f3ee, roughness: 0.42, vertexColors: true, side: THREE.DoubleSide, emissive: 0xffd9b0, emissiveIntensity: 0 });
  private readonly glow = new THREE.MeshStandardMaterial({ color: 0xffd9a0, emissive: 0xff9a35, emissiveIntensity: 0.3, roughness: 0.4, vertexColors: true });
  private readonly doors: THREE.MeshStandardMaterial;
  private readonly stone: THREE.MeshStandardMaterial;
  private readonly paint = new THREE.MeshStandardMaterial({ roughness: 0.62, vertexColors: true });
  private readonly gold = new THREE.MeshStandardMaterial({ color: 0xe9b33a, metalness: 0.75, roughness: 0.32, vertexColors: true });
  private readonly tile = new THREE.MeshStandardMaterial({ roughness: 0.34, metalness: 0.05, vertexColors: true });
  /** Draws nothing itself: used by light stand-ins that cast the shadows of detailed sculptures */
  private readonly shadowOnly = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
  private readonly paving: THREE.MeshStandardMaterial;
  private readonly baseY: number;
  private readonly hallY: number;
  private disposed = false;

  constructor(private readonly world: WorldQuery, private readonly x: number, private readonly z: number) {
    this.group.name = 'LadyBuddha';
    this.stone = new THREE.MeshStandardMaterial({ normalMap: Assets.surfaces.paving.nor, normalScale: new THREE.Vector2(0.25, 0.25), roughness: 0.75, vertexColors: true, emissive: 0xffcf9a, emissiveIntensity: 0 });
    this.paving = new THREE.MeshStandardMaterial({ map: Assets.surfaces.paving.diff, normalMap: Assets.surfaces.paving.nor, roughness: 0.85, vertexColors: true, color: new THREE.Color(1.75, 1.68, 1.55) });
    const [map, em] = doorTextures();
    this.doors = new THREE.MeshStandardMaterial({ map, emissiveMap: em, emissive: 0xffffff, emissiveIntensity: 0.1, roughness: 0.55 });

    const h = (dx: number, dz: number) => world.getTerrainHeight(x + dx, z + dz);
    this.baseY = Math.max(h(0, 0), h(0, -20), h(-20, 0), h(20, 0)) + 0.6;
    let top = -Infinity;
    for (const dx of [-17, 0, 17]) for (const dz of [-12, 0, 12]) top = Math.max(top, h(HALL.x + dx, HALL.z + dz));
    this.hallY = top + 1.3;

    // Solid shapes must exist straight away; the visuals follow without holding up loading
    const s = this.frame(x, this.baseY, z, YAW);
    // Lower terrace, notched where the stair climbs on to it
    const rim: [number, number][] = [[4.9, 21], [4.9, 23.5]];
    for (let i = 1; i < 24; i++) rim.push([Math.sin(0.2 + (i / 24) * 5.88) * 24, Math.cos(0.2 + (i / 24) * 5.88) * 24]);
    solidRing(world, s, [...rim, [-4.9, 23.5], [-4.9, 21]], -20, 1.8);
    const oct = Math.PI / 8, side = 24.1 * Math.cos(oct), half = 24.1 * Math.sin(oct);
    for (let k = 0; k < 8; k++) for (const [a, b] of k ? [[-half, half]] : [[-half, -5.2], [5.2, half]]) {
      const c = Math.cos(k * oct * 2), n = Math.sin(k * oct * 2);
      const at = (t: number, r: number): [number, number] => [n * r + c * t, c * r - n * t];
      solidRing(world, s, [at(a, side - 0.2), at(b, side - 0.2), at(b, side + 0.2), at(a, side + 0.2)], 1.9, 3.3, true);
    }
    for (const q of [-1, 1]) {
      solidBox(world, s, q * 5.5, 29.6, 0.9, 13, -20, 3, true);
      solidBox(world, s, q * 6.16, 37.2, 2.4, 2.4, -20, 3, true);
    }
    solidRound(world, s, 0, 0, 19, 0, 8);
    solidRound(world, s, 0, 0, 9, 8, LOTUS_TOP + 66);
    const p = this.frame(x + HALL.x, this.hallY, z + HALL.z, 0);
    // Platform (open at the front stair), the hall on it, its columns and front balustrade
    solidRing(world, p, [[-17, -11.5], [17, -11.5], [17, 11.5], [6.4, 11.5], [6.4, 10], [-6.4, 10], [-6.4, 11.5], [-17, 11.5]], -20, -0.3);
    solidBox(world, p, 0, -0.6, 27.3, 13.3, -20, 14);
    for (const cz of [9.2, -9.8]) for (const cx of [-15.3, -10.6, -5.6, 5.6, 10.6, 15.3]) solidRound(world, p, cx, cz, 0.7, -0.3, 7, true);
    for (const q of [-1, 1]) {
      solidBox(world, p, q * 12.2, 11.4, 9.6, 0.4, -0.1, 1.4, true);
      solidBox(world, p, q * 6.9, 14.6, 0.8, 6.2, -8, 0.2, true);
    }
    const yard = this.frame(x + HALL.x, 0, z + HALL.z, 0), gy = (dx: number, dz: number) => this.ground(HALL.x + dx, HALL.z + dz);
    for (const q of [-1, 1]) for (const [a, b] of q < 0 ? [[12, 34], [34, 56]] : [[12, 16], [28.5, 56]]) {
      solidBox(world, yard, q * 20.6, (a + b) / 2, 0.6, b - a, Math.min(gy(q * 20.6, a), gy(q * 20.6, b)) - 1, Math.max(gy(q * 20.6, a), gy(q * 20.6, b)) + 1.8, true);
    }
    solidRound(world, yard, 0, 27, 2, gy(0, 27) - 1, gy(0, 27) + 3.4, true);
    this.addFloors();
    for (const gx of [-12.4, -5.2, 5.2, 12.4]) solidBox(world, p, gx, COURT.z1, 1.6, 2.4, -12, 9);
    const bell = this.frame(x - 54, this.world.getTerrainHeight(x - 54, z - 4), z - 4, 0);
    solidBox(world, bell, 0, 0, 8.4, 8.4, -8, 5);
    Promise.resolve().then(() => {
      if (this.disposed) return;
      this.buildPlinth();
      this.buildPagoda();
      this.group.updateMatrixWorld(true);
    });
    void this.loadStatue();
    void this.loadProps();
  }

  /** Paving, terraces and steps to walk on, matching what buildPlinth and buildPagoda draw */
  private addFloors(): void {
    const { x, z, baseY, hallY } = this, c = Math.cos(YAW), s = Math.sin(YAW);
    this.world.addFloor?.({
      x0: x - 66, x1: x + PLAZA_R, z0: z - PLAZA_R, z1: z + PLAZA_R,
      heightAt: (wx, wz) => {
        const dx = wx - x, dz = wz - z, r = Math.hypot(dx, dz);
        let h = r < PLAZA_R ? this.ground(dx, dz) + LIFT : -Infinity;
        if (dx > HALL.x + COURT.x1 - 1 && dx < -30 && dz > 20 && dz < 28) h = Math.max(h, this.ground(dx, dz) + LIFT + 0.25);
        const lx = c * dx - s * dz, lz = s * dx + c * dz;
        if (r < 23.9) h = Math.max(h, baseY + 2);
        if (Math.abs(lx) < 5.1 && lz > 20 && lz < 37) h = Math.max(h, baseY + Math.min(2, 1.85 - (lz - 22.7) * 0.5));
        return h;
      },
    });
    this.world.addFloor?.({
      x0: x + HALL.x + COURT.x0, x1: x + HALL.x + COURT.x1, z0: z + HALL.z - 11.5, z1: z + HALL.z + COURT.z1 + 6,
      heightAt: (wx, wz) => {
        const dx = wx - x - HALL.x, dz = wz - z - HALL.z;
        let h = dz > COURT.z0 ? this.ground(dx + HALL.x, dz + HALL.z) + LIFT : -Infinity;
        if (Math.abs(dx) < 17 && dz < 11.6) h = Math.max(h, hallY);
        if (Math.abs(dx) < 6.5 && dz >= 11.6 && dz < 18) h = Math.max(h, hallY - Math.max(0, (dz - 11.8) * 0.56 + 0.1));
        return h;
      },
    });
  }

  private frame(x: number, y: number, z: number, yaw: number): THREE.Group {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.rotation.y = yaw;
    this.group.add(g);
    g.updateMatrixWorld(true);
    return g;
  }

  private ground(dx: number, dz: number): number {
    return this.world.getTerrainHeight(this.x + dx, this.z + dz);
  }

  private async loadStatue(): Promise<void> {
    const load = async (lod: string) => {
      const { geo } = Object.values(await loadSculpt(`./models/landmarks/lady_buddha_${lod}.glb`))[0];
      bakeFloodlight(geo, new THREE.Vector3(0.45, -0.35, 1), 67);
      return geo;
    };
    try {
      const [near, mid, far] = await Promise.all([load('near'), load('mid'), load('far')]);
      if (this.disposed) return;
      const lod = new THREE.LOD();
      lod.position.set(this.x, this.baseY + LOTUS_TOP, this.z);
      lod.rotation.y = YAW;
      ([[near, 0], [mid, 210], [far, 1100]] as const).forEach(([geo, dist], i) => {
        const m = new THREE.Mesh(geo, this.marble);
        m.receiveShadow = i < 2;
        m.castShadow = i > 0;
        lod.addLevel(m, dist);
        if (i === 0) {
          // The close-up mesh borrows the lighter one for its shadow
          const proxy = new THREE.Mesh(far, this.shadowOnly);
          proxy.castShadow = true;
          proxy.scale.setScalar(0.995);
          m.add(proxy);
        }
      });
      this.group.add(lod);
      lod.updateMatrixWorld(true);
    } catch (err) {
      console.warn('[LadyBuddha] statue failed to load', err);
    }
  }

  private buildPlinth(): void {
    const g = this.frame(this.x, this.baseY, this.z, YAW);
    const parts = new Parts();
    const oct = Math.PI / 8;
    // Two octagonal terraces and a round drum, each with a moulded edge
    parts.cyl(this.stone, STONE, 24, 25.5, 9, 8, 0, -2.9, 0, oct);
    parts.cyl(this.stone, WHITE, 24.7, 24.7, 0.5, 8, 0, 1.75, 0, oct);
    parts.cyl(this.stone, STONE, 19.4, 19.8, 2.6, 8, 0, 3.1, 0, oct);
    parts.cyl(this.stone, WHITE, 20, 19.6, 0.45, 8, 0, 4.5, 0, oct);
    const profile: [number, number][] = [[16.6, 4.6], [16.6, 5.2], [15.9, 5.5], [15.3, 6.1], [15.3, 8.3], [15.9, 8.8], [16.4, 9.1], [16.4, 9.6], [14, 9.7], [11.6, 10.2], [11.2, 12.9], [11.9, 13.3], [11.6, LOTUS_TOP], [0.01, LOTUS_TOP]];
    parts.add(this.stone, new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), 48), WHITE);
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      parts.box(this.stone, 0xc9c2b4, 2.9, 1.7, 0.25, Math.sin(a) * 15.25, 7.2, Math.cos(a) * 15.25, 0, a);
      parts.add(this.gold, new THREE.TorusGeometry(0.5, 0.12, 4, 10), 0xffffff, Math.sin(a) * 15.45, 7.2, Math.cos(a) * 15.45, 0, a);
    }
    // Balustrade round the lower terrace, open at the stair
    const side = 24.1 * Math.cos(oct), len = 2 * 24.1 * Math.sin(oct);
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI) / 4;
      const put = (along: number, w: number, hh: number, dd: number, y: number, col: number) =>
        parts.box(this.stone, col, w, hh, dd, Math.sin(a) * side + Math.cos(a) * along, y, Math.cos(a) * side - Math.sin(a) * along, 0, a);
      const spans: [number, number][] = k === 0 ? [[-len / 2, -5.4], [5.4, len / 2]] : [[-len / 2, len / 2]];
      for (const [a0, a1] of spans) {
        const L = a1 - a0, n = Math.max(2, Math.round(L / 3));
        put((a0 + a1) / 2, L, 0.24, 0.34, 3.12, WHITE);
        put((a0 + a1) / 2, L, 0.62, 0.14, 2.5, 0xe4ded2);
        for (let i = 0; i <= n; i++) {
          put(a0 + (L * i) / n, 0.42, 1.5, 0.42, 2.7, WHITE);
          put(a0 + (L * i) / n, 0.3, 0.3, 0.3, 3.6, WHITE);
        }
      }
    }
    // Ceremonial stair facing the sea
    for (let i = 0; i < 24; i++) parts.box(this.stone, i % 2 ? STONE : WHITE, 10, 0.6, 0.62, 0, 1.55 - i * 0.3, 22.7 + i * 0.6);
    for (const sx of [-5.5, 5.5]) {
      parts.box(this.stone, WHITE, 0.9, 1.5, 16.2, sx, -1.2, 29.4, Math.atan2(0.3, 0.6));
      parts.box(this.stone, STONE, 2.4, 9, 2.4, sx * 1.12, -4.6, 37.2);
    }
    parts.build(g, [this.gold]);

    // Lotus throne: petals turned up to hold the figure, and a skirt turned down over the drum
    const petals: THREE.Matrix4[] = [];
    const ring = (n: number, r: number, y: number, w: number, h: number, tilt: number, off: number) => {
      for (let i = 0; i < n; i++) {
        const a = ((i + off) / n) * Math.PI * 2;
        const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), a).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), tilt));
        petals.push(new THREE.Matrix4().compose(new THREE.Vector3(Math.sin(a) * r, y, Math.cos(a) * r), q, new THREE.Vector3(w, h, h)));
      }
    };
    ring(20, 11.2, 9.9, 4.5, 4.7, 0.42, 0);
    ring(20, 11, 10.4, 4.1, 4.3, 0.16, 0.5);
    ring(18, 10.6, 11, 3.9, 3.6, -0.04, 0);
    ring(24, 14.5, 9.7, 4.2, 2.7, 1.75, 0);
    g.add(instanced(petalGeometry(), this.lotus, petals, false));

    // Paved round terrace that follows the hillside
    const pave = drapedPaving((px, pz) => this.ground(px, pz), [19, 0, PLAZA_R, Math.PI * 60], 2.45,
      (u, v) => [u * Math.cos(v / 30), u * Math.sin(v / 30)], LIFT, 1 / 4.5,
      (r) => (r > PLAZA_R - 2.6 ? 0.66 : Math.abs(r - 31.5) < 1.4 ? 0.72 : 1));
    const out = new Parts().at(this.x, 0, this.z);
    out.add(this.paving, pave, 0xffffff);
    out.add(this.paving, drapedPaving((px, pz) => this.ground(px, pz), [HALL.x + COURT.x1 - 1, 20, -30, 28], 1.6, (u, v) => [u, v], LIFT + 0.25, 1 / 4.5, (_, v) => (v < 21 || v > 27 ? 0.7 : 0.95)), 0xffffff);
    // Low balustrade at the terrace edge
    const n = 64;
    for (let i = 0; i < n; i++) {
      const a0 = (i / n) * Math.PI * 2, a1 = ((i + 1) / n) * Math.PI * 2;
      const facing = (a: number) => Math.cos(a - YAW), am = (a0 + a1) / 2;
      const r = PLAZA_R - 1.2;
      const p0 = [Math.sin(a0) * r, Math.cos(a0) * r], p1 = [Math.sin(a1) * r, Math.cos(a1) * r];
      if (facing(am) > 0.985 || (p0[0] < -30 && p0[1] > 17 && p0[1] < 30)) continue;
      const y0 = this.ground(p0[0], p0[1]), y1 = this.ground(p1[0], p1[1]), L = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
      const yaw = Math.atan2(p1[0] - p0[0], p1[1] - p0[1]), pitch = -Math.atan2(y1 - y0, L);
      const mx = (p0[0] + p1[0]) / 2, mz = (p0[1] + p1[1]) / 2, my = (y0 + y1) / 2;
      const e = new THREE.Euler(pitch, yaw, 0, 'YXZ'), bar = (hh: number, dd: number, y: number, col: number) => {
        const geo = new THREE.BoxGeometry(dd, hh, L);
        geo.applyQuaternion(new THREE.Quaternion().setFromEuler(e));
        out.add(this.stone, geo, col, mx, my + y, mz);
      };
      bar(0.2, 0.32, 1.35, WHITE);
      bar(0.55, 0.14, 0.82, 0xe4ded2);
      out.box(this.stone, WHITE, 0.4, 1.9, 0.4, p0[0], y0 + 0.75, p0[1], 0, yaw);
      out.cyl(this.stone, WHITE, 0.08, 0.26, 0.4, 6, p0[0], y0 + 1.88, p0[1]);
    }
    // Stone lanterns along the path from the courtyard
    for (const lx of [-60, -51, -42]) for (const lz of [18.6, 29.4]) {
      const ly = this.ground(lx, lz) + 0.3;
      out.cyl(this.stone, WHITE, 0.55, 0.65, 0.9, 6, lx, ly, lz).cyl(this.stone, WHITE, 0.2, 0.26, 1.5, 8, lx, ly + 1.1, lz).cyl(this.stone, WHITE, 0.6, 0.35, 0.3, 6, lx, ly + 1.9, lz);
      out.cyl(this.glow, 0xffc98a, 0.34, 0.34, 0.6, 6, lx, ly + 2.3, lz).cyl(this.stone, WHITE, 0.12, 0.8, 0.5, 6, lx, ly + 2.85, lz).cyl(this.stone, WHITE, 0.02, 0.14, 0.35, 6, lx, ly + 3.2, lz);
    }
    // Bell pavilion between the hall and the statue
    const bx = -54, bz = -4, by = Math.max(this.ground(bx - 3, bz - 3), this.ground(bx + 3, bz + 3), this.ground(bx + 3, bz - 3), this.ground(bx - 3, bz + 3)) + 0.5;
    out.at(this.x + bx, by, this.z + bz);
    out.box(this.stone, STONE, 8.4, 4, 8.4, 0, -2, 0).box(this.stone, WHITE, 8.8, 0.3, 8.8, 0, -0.1, 0);
    for (const sx of [-2.9, 2.9]) for (const sz of [-2.9, 2.9]) out.cyl(this.stone, WHITE, 0.42, 0.55, 0.4, 10, sx, 0.2, sz).cyl(this.paint, RED, 0.27, 0.3, 4.4, 10, sx, 2.5, sz);
    for (const s of [-2.9, 2.9]) out.box(this.paint, RED, 6.4, 0.45, 0.35, 0, 4.6, s).box(this.paint, RED, 0.35, 0.45, 6.4, s, 4.6, 0);
    out.box(this.paint, DARK_RED, 6, 0.4, 0.4, 0, 4.5, 0);
    const bell = [[1.05, 0], [0.88, 0.35], [0.8, 0.9], [0.72, 1.7], [0.5, 1.92], [0.12, 2]].map(([r, y]) => new THREE.Vector2(r, y));
    out.add(this.gold, new THREE.LatheGeometry(bell, 18), 0x8a6a3c, 0, 1.9, 0).cyl(this.gold, 0x8a6a3c, 0.09, 0.09, 0.6, 6, 0, 4.1, 0);
    out.at(this.x + bx, by + 4.85, this.z + bz);
    addVietRoof(out, { w: 9.6, d: 9.6, topW: 2.6, topD: 0.6, h: 3, lift: 1.3, tile: this.tile, paint: this.paint, gold: this.gold, tileColor: 0x2a8a6c, pitch: 0.6 });
    out.build(this.group, [this.paving, this.tile, this.gold, this.glow]);
  }

  private buildPagoda(): void {
    const g = this.frame(this.x + HALL.x, this.hallY, this.z + HALL.z, 0);
    const p = new Parts();
    const roof = { tile: this.tile, paint: this.paint, gold: this.gold, tileColor: 0x2a8a6c };
    const { stone, paint, gold } = this;

    // Platform with moulded edges and a wide front stair
    p.box(stone, STONE, 34, 9, 23, 0, -4.5, 0).box(stone, WHITE, 34.8, 0.4, 23.8, 0, -0.2, 0).box(stone, WHITE, 35, 0.4, 24, 0, -1.7, 0);
    for (let i = 0; i < 12; i++) p.box(stone, i % 2 ? STONE : WHITE, 13, 0.5, 0.6, 0, -0.45 - i * 0.28, 12.1 + i * 0.5);
    for (const s of [-1, 1]) p.box(stone, WHITE, 0.8, 1.1, 7, s * 6.9, -1.7, 14.6, Math.atan2(0.28, 0.5));
    // Balustrade
    for (let i = 0; i <= 12; i++) for (const s of [-1, 1]) {
      const bx = s * (7.4 + (i / 12) * 9.6);
      p.box(stone, WHITE, 0.34, 1.3, 0.34, bx, 0.6, 11.4);
      if (i < 12) p.box(stone, WHITE, 0.8, 0.16, 0.24, bx + s * 0.4, 1.12, 11.4).box(stone, 0xe4ded2, 0.8, 0.5, 0.12, bx + s * 0.4, 0.55, 11.4);
    }

    // Ground floor: timber frame, plastered end walls, carved doors
    p.box(paint, CREAM, 27, 7, 13, 0, 3.5, -0.6).box(paint, DARK_RED, 27.3, 0.9, 13.3, 0, 0.45, -0.6);
    const cols = [-15.3, -10.6, -5.6, 5.6, 10.6, 15.3];
    for (const cz of [9.2, -9.8]) for (const cx of cols) {
      p.cyl(stone, WHITE, 0.72, 0.9, 0.6, 12, cx, 0.3, cz).cyl(paint, RED, 0.46, 0.5, 6.6, 12, cx, 3.9, cz).cyl(gold, 0xffffff, 0.56, 0.5, 0.35, 12, cx, 6.5, cz);
      p.box(paint, RED, 0.5, 0.9, 1.9, cx, 6.75, cz - Math.sign(cz) * 0.9).box(paint, TEAL, 1.9, 0.5, 0.42, cx, 6.75, cz);
    }
    for (const cx of [-15.3, 15.3]) for (const cz of [-3.8, 2.8]) p.cyl(stone, WHITE, 0.72, 0.9, 0.6, 12, cx, 0.3, cz).cyl(paint, RED, 0.46, 0.5, 6.6, 12, cx, 3.9, cz);
    for (const bz of [9.2, -9.8]) p.box(paint, RED, 31.4, 0.55, 0.45, 0, 7.05, bz).box(gold, 0xffffff, 31.4, 0.12, 0.5, 0, 6.7, bz);
    for (const bx of [-15.3, 15.3]) p.box(paint, RED, 0.45, 0.55, 19.4, bx, 7.05, -0.3);
    // Coiled dragons on the two centre columns
    for (const s of [-1, 1]) {
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i <= 30; i++) pts.push(new THREE.Vector3(s * 5.6 + Math.cos(i * 0.62 * s) * 0.62, 0.9 + i * 0.17, 9.2 + Math.sin(i * 0.62 * s) * 0.62));
      p.add(gold, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 60, 0.17, 5), 0xffffff);
    }
    const plane = (w: number, h: number, u = 1) => {
      const q = new THREE.PlaneGeometry(w, h);
      const a = q.attributes.uv;
      for (let i = 0; i < a.count; i++) a.setX(i, a.getX(i) * u);
      return q;
    };
    this.doors.map!.wrapS = this.doors.emissiveMap!.wrapS = THREE.RepeatWrapping;
    for (const [dx, dw] of [[0, 9.6], [-8.1, 4.4], [8.1, 4.4], [-12, 2.4], [12, 2.4]]) {
      p.add(this.doors, plane(dw, 5.2, Math.round(dw / 1.2) / 4), 0xffffff, dx, 3.3, 5.96);
      p.box(paint, DARK_RED, dw + 0.5, 0.35, 0.3, dx, 6.05, 5.95);
    }
    p.at(0, 7.3, -0.3);
    addVietRoof(p, { ...roof, w: 37.5, d: 26, topW: 21, topD: 10.5, h: 4.6, lift: 2 });
    p.at(0, 0, 0);

    // Upper floor and main roof
    p.box(paint, CREAM, 20.4, 3.4, 9.8, 0, 12.9, -0.3).box(paint, RED, 21, 0.4, 10.4, 0, 14.1, -0.3);
    for (const cx of [-10, -6, -2, 2, 6, 10]) p.box(paint, RED, 0.45, 3.2, 0.45, cx, 12.9, 4.7);
    for (const cx of [-8, -4, 0, 4, 8]) p.add(this.doors, plane(2.8, 1.7, 0.5), 0xffffff, cx, 12.95, 4.63);
    p.at(0, 14.2, -0.3);
    addVietRoof(p, { ...roof, w: 27, d: 16.5, topW: 15, topD: 0.7, h: 5.6, lift: 2.2 });
    p.at(0, 0, 0);
    p.add(gold, new THREE.SphereGeometry(0.75, 12, 8), 0xffffff, 0, 21.7, -0.3);
    for (let i = 0; i < 8; i++) p.add(gold, new THREE.ConeGeometry(0.2, 0.95, 4), 0xffffff, Math.sin(i * 0.785) * 1.05, 21.7 + Math.cos(i * 0.785) * 1.05, -0.3, 0, 0, -i * 0.785);
    // Lanterns under the eaves
    for (const lx of [-13, -8.1, -2.8, 2.8, 8.1, 13]) p.cyl(gold, 0xffffff, 0.3, 0.3, 1.3, 6, lx, 5.95, 10.4).add(this.glow, new THREE.SphereGeometry(0.55, 10, 7), 0xff5a3a, lx, 5.9, 10.4);

    // Tam quan: triple gate with its own tiled roofs
    const gz = COURT.z1;
    const gy = Math.max(this.ground(HALL.x - 12, HALL.z + gz), this.ground(HALL.x + 12, HALL.z + gz)) - this.hallY;
    for (const s of [-1, 1]) for (const [cx, hh] of [[5.2, 9.2], [12.4, 6.2]]) {
      p.box(stone, WHITE, 2, 4.6, 2.8, s * cx, gy - 1.3, gz).box(paint, CREAM, 1.5, hh, 2.2, s * cx, gy + hh / 2, gz);
      for (const f of [-1, 1]) p.box(paint, RED, 0.9, hh - 2.6, 0.12, s * cx, gy + hh / 2 + 0.5, gz + f * 1.12);
    }
    p.box(paint, RED, 12, 1, 1.5, 0, gy + 7, gz).box(paint, RED, 12, 0.5, 1.5, 0, gy + 9.1, gz);
    for (const s of [-1, 1]) p.box(paint, RED, 7.4, 0.8, 1.4, s * 8.8, gy + 5.5, gz);
    for (const [cx, w, y] of [[0, 14.5, 9.5], [-9.2, 9.4, 6.3], [9.2, 9.4, 6.3]]) {
      p.at(cx, gy + y, gz);
      addVietRoof(p, { ...roof, w, d: 5.4, topW: w * 0.68, topD: 0.6, h: cx ? 1.9 : 2.4, lift: 1.1, pitch: 0.6 });
      p.at(0, 0, 0);
    }
    p.build(g, [this.tile, this.doors, this.glow, this.gold]);

    for (const [text, y, z, w] of [['LINH ỨNG TỰ', gy + 8.05, gz + 0.8, 6.6], ['ĐẠI HÙNG BẢO ĐIỆN', 7.05, 9.5, 7]] as const) {
      const t = signTexture(text);
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, w * 0.2), new THREE.MeshStandardMaterial({ map: t, emissiveMap: t, emissive: 0xffffff, emissiveIntensity: 0.12, roughness: 0.5 }));
      m.position.set(0, y, z);
      g.add(m);
    }

    // Courtyard paving with a processional way, and the low wall around it
    const out = new Parts().at(this.x + HALL.x, 0, this.z + HALL.z);
    const h = (px: number, pz: number) => this.ground(px + HALL.x, pz + HALL.z);
    out.add(this.paving, drapedPaving(h, [COURT.x0, COURT.z0, COURT.x1, COURT.z1 + 6], 2.1, (u, v) => [u, v], LIFT, 1 / 4.5, (u, v) => (Math.abs(u) < 3.4 ? 1.12 : Math.abs(Math.abs(u) - 4.2) < 1 ? 0.62 : v > COURT.z1 + 5 ? 0.65 : 0.86)), 0xffffff);
    for (const s of [-1, 1]) for (let i = 0; i < 11; i++) {
      const wz = COURT.z0 + 3 + i * 4;
      if (s > 0 && wz > 16 && wz < 28) continue; // way through to the statue
      const wy = h(s * 20.6, wz);
      out.box(paint, CREAM, 0.4, 2.6, 4.02, s * 20.6, wy + 0.3, wz).box(this.tile, 0x2a8a6c, 0.95, 0.28, 4.02, s * 20.6, wy + 1.7, wz).box(stone, WHITE, 0.6, 3.2, 0.6, s * 20.6, wy + 0.5, wz - 2);
    }
    // Bronze incense urn in front of the hall
    const uy = h(0, 27);
    const urn = [[0.01, 0.9], [0.9, 1], [1.35, 1.5], [1.3, 2.1], [0.95, 2.35], [1.25, 2.6], [1.25, 2.75], [1.05, 2.75], [1, 2.45]].map(([r, y]) => new THREE.Vector2(r, y));
    out.add(gold, new THREE.LatheGeometry(urn, 20), 0x9a7440, 0, uy + 0.7, 27).cyl(stone, WHITE, 1.7, 2, 1.6, 8, 0, uy + 0.4, 27);
    for (let i = 0; i < 3; i++) out.cyl(gold, 0x9a7440, 0.18, 0.12, 1, 6, Math.sin(i * 2.1) * 0.85, uy + 1.6, 27 + Math.cos(i * 2.1) * 0.85);
    for (const s of [-1, 1]) out.add(gold, new THREE.TorusGeometry(0.4, 0.1, 5, 10), 0x9a7440, s * 1.35, uy + 3.4, 27);
    out.build(this.group, [this.paving, this.tile]);
  }

  /** Stone arhats, guardian lions, ridge dragons and potted bonsai: instanced, and dropped when too far away to see */
  private async loadProps(): Promise<void> {
    try {
      const [st, bon] = await Promise.all([loadSculpt('./models/props/linh_ung_statues.glb'), loadSculpt('./models/props/bonsai.glb')]);
      if (this.disposed) return;
      const small = new THREE.Group();
      const hx = this.x + HALL.x, hz = this.z + HALL.z;
      const y = (dx: number, dz: number) => this.world.getTerrainHeight(hx + dx, hz + dz) + LIFT;
      const names = ['arhat_a', 'arhat_b', 'arhat_c'];
      const sets: Record<string, THREE.Matrix4[]> = { arhat_a: [], arhat_b: [], arhat_c: [] };
      const peds: THREE.Matrix4[] = [], bonsai: THREE.Matrix4[] = [];
      let k = 0;
      for (const s of [-1, 1]) for (let i = 0; i < 9; i++) {
        const dz = 17 + i * 4.3;
        if (s > 0 && dz > 18 && dz < 29) continue;
        const dx = s * 17.4, yy = y(dx, dz);
        peds.push(place(hx + dx, yy + 0.6, hz + dz, 0));
        sets[names[k++ % 3]].push(place(hx + dx, yy + 1.2, hz + dz, -s * Math.PI / 2, 2.7));
        if (i % 2 === 0) bonsai.push(place(hx + s * 11.5, y(s * 11.5, dz), hz + dz, i * 1.7 + s, 3));
      }
      // Up close the full carving is drawn while the light version casts its shadow; further off the light one does both
      const fine = new THREE.Group(), plain = new THREE.Group();
      const carve = (name: string, at: THREE.Matrix4[]) => {
        const lite = st[`${name}_s`].geo;
        for (const geo of [st[name].geo, lite]) bakeFloodlight(geo, new THREE.Vector3(0, 0.2, 1), 2);
        fine.add(instanced(st[name].geo, this.marble, at, false), instanced(lite, this.shadowOnly, at));
        plain.add(instanced(lite, this.marble, at));
      };
      for (const name of names) {
        carve(name, sets[name]);
      }
      const ped = new THREE.BoxGeometry(2.3, 1.2, 2.3).toNonIndexed();
      ped.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(ped.attributes.position.count * 3).fill(0.82), 3));
      small.add(instanced(ped, this.stone, peds));
      small.add(instanced(bon.bonsai_wood.geo, bon.bonsai_wood.mat, bonsai, false), instanced(bon.bonsai_leaf.geo, bon.bonsai_leaf.mat, bonsai, false));
      const blob = new Parts().cyl(this.shadowOnly, 0, 0.36, 0.28, 0.16, 8, 0, 0.1, 0).cyl(this.shadowOnly, 0, 0.05, 0.08, 0.5, 5, 0, 0.4, 0);
      for (const [bx, by, bz, r] of [[-0.18, 0.86, 0.05, 0.2], [0.16, 0.72, -0.06, 0.2], [0.02, 0.92, 0, 0.17]]) blob.add(this.shadowOnly, new THREE.IcosahedronGeometry(r, 0), 0, bx, by, bz);
      const shade = new THREE.Group();
      blob.build(shade);
      small.add(instanced((shade.children[0] as THREE.Mesh).geometry, this.shadowOnly, bonsai));

      const lions: THREE.Matrix4[] = [];
      const g = new THREE.Matrix4().makeRotationY(YAW).setPosition(this.x, this.baseY, this.z);
      for (const s of [-1, 1]) {
        lions.push(place(s * 6.16, -0.1, 37.2, 0, 4.4).premultiply(g));
        lions.push(place(hx + s * 8.6, y(s * 8.6, 60), hz + 60, 0, 3.6), place(hx + s * 8.9, y(s * 8.9, 14.6), hz + 14.6, 0, 3.4));
      }
      carve('lion', lions);

      // Two dragons face the flaming pearl on the hall's ridge; more run along the lower corners and the gate
      const dr: THREE.Matrix4[] = [];
      const ridge = this.hallY + 14.2 + 5.6 + 0.55;
      for (const s of [-1, 1]) {
        dr.push(place(hx + s * 4.7, ridge, hz - 0.3, -s * Math.PI / 2, 6.4));
        for (const f of [-1, 1]) dr.push(place(hx + s * 14.6, this.hallY + 9.1, hz - 0.3 + f * 9, s > 0 ? (f > 0 ? 0.75 : Math.PI - 0.75) : f > 0 ? -0.75 : Math.PI + 0.75, 4));
      }
      small.add(instanced(st.ridge_dragon.geo, this.gold.clone(), dr, false));
      (small.children[small.children.length - 1] as THREE.InstancedMesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>).material.vertexColors = false;

      const lod = new THREE.LOD();
      lod.position.set(hx, this.hallY, hz);
      for (const part of [small, fine, plain]) part.position.copy(lod.position).negate();
      const detail = new THREE.LOD();
      detail.addLevel(fine, 0);
      detail.addLevel(plain, 70);
      const all = new THREE.Group();
      all.add(small, detail);
      lod.addLevel(all, 0);
      lod.addLevel(new THREE.Object3D(), 520);
      this.group.add(lod);
      lod.updateMatrixWorld(true);
    } catch (err) {
      console.warn('[LadyBuddha] courtyard props failed to load', err);
    }
  }

  update(night: number): void {
    this.marble.emissiveIntensity = night * 0.42;
    this.lotus.emissiveIntensity = night * 0.3;
    this.stone.emissiveIntensity = night * 0.05;
    this.glow.emissiveIntensity = 0.25 + night * 2.4;
    this.doors.emissiveIntensity = 0.05 + night * 1.3;
  }

  dispose(): void {
    this.disposed = true;
  }
}

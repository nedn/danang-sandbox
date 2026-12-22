import * as THREE from 'three';
import { latLonToWorld } from '../core/geo';
import type { RoadsData, WorldQuery } from '../core/types';
import { getGlowSpriteTexture } from './landmarkUtils';
import { PartKit, gridSurface, type P3 } from './partKit';
import { solidRound } from './solids';

interface Runway { ax: number; az: number; bx: number; bz: number; len: number; ux: number; uz: number; half: number; west: boolean }

/** Control tower plus runway markings, edge/threshold/approach lights and PAPI for both real runways (17L/35R, 17R/35L) */
export class Airfield {
  readonly group = new THREE.Group();
  private readonly dish = new THREE.Group();
  private readonly beacon = new THREE.MeshStandardMaterial({ color: 0xff2244, emissive: 0xff1133, emissiveIntensity: 2 });
  private readonly cab = new THREE.MeshStandardMaterial({ color: 0x2b5b66, emissive: 0x9fe6cf, emissiveIntensity: 0.1, metalness: 0.7, roughness: 0.08 });
  private readonly glow: THREE.PointsMaterial;
  private readonly rabbit: THREE.InstancedMesh;
  private readonly rabbitCol = new THREE.Color();

  constructor(world: WorldQuery, roads?: RoadsData) {
    this.group.name = 'Airfield';
    this.tower(world);

    const runways: Runway[] = [];
    for (const r of roads?.roads ?? []) {
      if (r.cls !== 'runway' || r.points.length < 2) continue;
      let a = r.points[0], b = r.points[r.points.length - 1];
      if (a[1] > b[1]) [a, b] = [b, a];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      runways.push({ ax: a[0], az: a[1], bx: b[0], bz: b[1], len, ux: (b[0] - a[0]) / len, uz: (b[1] - a[1]) / len, half: (r.width || 45) / 2, west: false });
    }
    if (!runways.length) {
      const [x, z0] = latLonToWorld(16.062, 108.202), [, z1] = latLonToWorld(16.043, 108.202);
      runways.push({ ax: x, az: z0, bx: x, bz: z1, len: z1 - z0, ux: 0, uz: 1, half: 22.5, west: false });
    }
    if (runways.length > 1) runways.sort((p, q) => q.ax - p.ax)[1].west = true;

    const paint = new PartKit(), fix = new PartKit();
    const pts: number[] = [], cols: number[] = [];
    const rabbitAt: THREE.Vector3[] = [];
    const lamp = (p: P3, c: number, s = 1) => { const k = new THREE.Color(c).multiplyScalar(s); pts.push(...p); cols.push(k.r, k.g, k.b); };

    for (const r of runways) {
      /** d metres from the north threshold, o metres to the east of the centreline */
      const at = (d: number, o: number, up = 0): P3 => {
        const x = r.ax + r.ux * d + r.uz * o, z = r.az + r.uz * d - r.ux * o;
        if (Math.abs(o) > r.half + 0.1 || d < 0 || d > r.len) return [x, Math.max(0.4, world.getSurfaceHeight(x, z)) + up, z];
        // The runway ribbon is flat between its two banked edges, so markings follow that chord rather than the ground
        const cx = r.ax + r.ux * d, cz = r.az + r.uz * d, c = world.getSurfaceHeight(cx, cz);
        const e = (s: number) => Math.max(c, world.getTerrainHeight(cx + r.uz * r.half * s, cz - r.ux * r.half * s) + 0.36);
        return [x, THREE.MathUtils.lerp(e(-1), e(1), (o / r.half + 1) / 2) + up, z];
      };
      const quad = (d0: number, d1: number, o0: number, o1: number, color = 0xe8e8e2) => paint.add(
        gridSurface(1, Math.max(1, Math.round((d1 - d0) / 17)), (u, v) => ({ p: at(d0 + (d1 - d0) * v, o0 + (o1 - o0) * u, 0.07), uv: [u, v] })), color);
      for (const end of [0, 1]) {
        const D = (d: number) => (end ? r.len - d : d);
        const q = (d0: number, d1: number, o0: number, o1: number) => quad(Math.min(D(d0), D(d1)), Math.max(D(d0), D(d1)), Math.min(o0, o1), Math.max(o0, o1));
        for (let i = 0; i < 6; i++) for (const s of [-1, 1]) q(8, 38, s * (3 + i * 3.1), s * (4.8 + i * 3.1));
        for (const s of [-1, 1]) {
          q(300, 345, s * 7, s * 13); // aiming point
          for (const [d, n] of [[150, 3], [450, 2], [600, 1]]) for (let i = 0; i < n; i++) q(d, d + 22, s * (8 + i * 3), s * (10 + i * 3));
        }
        // Runway designator, read from the approach
        const txt = (end ? '35' : '17') + ((end ? r.west : !r.west) ? 'L' : 'R');
        this.numeral(txt, at(D(58), 0, 0.14), Math.atan2(end ? r.ux : -r.ux, end ? r.uz : -r.uz));
      }
      for (let d = 0; d <= r.len; d += 60) for (const s of [-1, 1]) {
        const p = at(d, s * (r.half + 1.5));
        fix.cyl(0.13, 0.17, 0.34, 0xe8b820, [p[0], p[1] + 0.17, p[2]], [0, 0, 0], 6);
        lamp([p[0], p[1] + 0.45, p[2]], Math.min(d, r.len - d) < 600 && d > r.len / 2 ? 0xffc04a : 0xfff0cc);
      }
      for (let k = -7; k <= 7; k++) {
        const o = (k / 7) * r.half * 0.94;
        lamp(at(r.len + 3, o, 0.35), 0x18ff70, 1.3);
        lamp(at(-3, o, 0.35), 0xff2a22, 1.3);
      }
      // PAPI: two white, two red = on the glide path
      for (const end of [0, 1]) for (let i = 0; i < 4; i++) {
        const o = (end ? -1 : 1) * (r.half + 9 + i * 7), p = at(end ? r.len - 320 : 320, o);
        fix.box(1.5, 0.5, 1.1, 0xf07a1c, [p[0], p[1] + 0.65, p[2]]).box(0.1, 0.6, 0.1, 0x555b60, [p[0] - 0.5, p[1] + 0.3, p[2]]).box(0.1, 0.6, 0.1, 0x555b60, [p[0] + 0.5, p[1] + 0.3, p[2]]);
        lamp([p[0], p[1] + 0.7, p[2] + (end ? 0.7 : -0.7)], i < 2 ? 0xff2020 : 0xffffff, 2);
      }
      // Approach barrettes south of the thresholds
      for (let i = 0; i < 10; i++) {
        const c = at(r.len + 32 + i * 34, 0), h = 1.2 + i * 0.12;
        for (const o of [-3, -1.5, 0, 1.5, 3]) {
          const x = c[0] + r.uz * o, z = c[2] - r.ux * o;
          lamp([x, c[1] + h, z], 0xffffff, 0.8);
        }
        fix.box(7, 0.12, 0.12, 0xd8641c, [c[0], c[1] + h - 0.12, c[2]]);
        for (const o of [-2.6, 2.6]) fix.cyl(0.05, 0.05, h, 0xd8641c, [c[0] + o, c[1] + h / 2, c[2]], [0, 0, 0], 5);
        if (r === runways[0]) rabbitAt.push(new THREE.Vector3(c[0], c[1] + h + 0.1, c[2]));
      }
      // Illuminated wind cone
      const w = at(r.len - 420, -(r.half + 48));
      fix.cyl(0.06, 0.1, 6.5, 0xe9ecee, [w[0], w[1] + 3.25, w[2]], [0, 0, 0], 6);
      for (let i = 0; i < 5; i++) fix.cyl(0.44 - i * 0.055, 0.5 - i * 0.055, 0.75, i % 2 ? 0xf2f2f0 : 0xf0561c, [w[0] + 0.5 + i * 0.72, w[1] + 6.3 - i * 0.12, w[2]], [0, 0, -Math.PI / 2 - 0.16], 10);
    }

    const pm = new THREE.Mesh(paint.build(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -7, polygonOffsetUnits: -7 }));
    pm.receiveShadow = true;
    this.group.add(pm, new THREE.Mesh(fix.build(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 })));

    const pg = new THREE.BufferGeometry();
    pg.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    pg.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    this.glow = new THREE.PointsMaterial({ map: getGlowSpriteTexture(), vertexColors: true, size: 3, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
    const points = new THREE.Points(pg, this.glow);
    points.name = 'RunwayLights';
    this.group.add(points);

    this.rabbit = new THREE.InstancedMesh(new THREE.SphereGeometry(0.42, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffffff }), rabbitAt.length);
    rabbitAt.forEach((p, i) => { this.rabbit.setMatrixAt(i, new THREE.Matrix4().setPosition(p)); this.rabbit.setColorAt(i, new THREE.Color(1, 1, 1)); });
    this.rabbit.computeBoundingSphere();
    this.group.add(this.rabbit);
  }

  private numeral(text: string, at: P3, yaw: number): void {
    const cv = document.createElement('canvas');
    cv.width = cv.height = 128;
    const c = cv.getContext('2d')!;
    c.fillStyle = '#fff';
    c.font = '800 66px Arial, sans-serif';
    c.textAlign = 'center';
    c.fillText(text.slice(0, 2), 64, 118);
    c.fillText(text.slice(2), 64, 54);
    const t = new THREE.CanvasTexture(cv);
    t.colorSpace = THREE.SRGBColorSpace;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(15, 26).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ map: t, alphaTest: 0.5, color: 0xe8e8e2, roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -7, polygonOffsetUnits: -7 }));
    m.position.set(...at);
    m.rotation.y = yaw;
    this.group.add(m);
  }

  /** Flared concrete shaft, wrap-around gallery and an outward-canted glass cab */
  private tower(world: WorldQuery): void {
    const [x, z] = latLonToWorld(16.0578, 108.2062);
    const g = new THREE.Group();
    g.position.set(x, Math.max(2, world.getTerrainHeight(x, z)), z);
    solidRound(world, g, 0, 0, 5.4, -4, 58);
    const kit = new PartKit(), W = 0xe6e8e8, D = 0x3b444c, S = 0xb7bfc5;
    const prof = [[5.6, -3], [5.5, 1], [4.3, 9], [3.6, 20], [3.35, 32], [3.7, 38], [5.2, 42.5], [7.6, 45.6], [7.8, 46.2]];
    kit.add(new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(r, y)), 28), W);
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      kit.bar([Math.cos(a) * 6.6, -2, Math.sin(a) * 6.6], [Math.cos(a) * 3.7, 38, Math.sin(a) * 3.7], 0.55, S, 8);
      for (let y = 6; y < 36; y += 4) kit.box(0.7, 2.2, 0.3, D, [Math.cos(a + 0.78) * 4.05, y, Math.sin(a + 0.78) * 4.05], [0, -a - 0.78 + Math.PI / 2, 0]);
    }
    kit.cyl(8.5, 8.2, 0.5, S, [0, 46.4, 0], [0, 0, 0], 28);
    for (const y of [47.1, 47.6]) kit.add(new THREE.TorusGeometry(8.35, 0.05, 5, 32).rotateX(Math.PI / 2), 0xe3e6e8, [0, y, 0]);
    for (let i = 0; i < 20; i++) { const a = (i / 20) * Math.PI * 2; kit.cyl(0.04, 0.04, 1.1, 0xe3e6e8, [Math.cos(a) * 8.35, 47.1, Math.sin(a) * 8.35], [0, 0, 0], 5); }
    kit.cyl(6.3, 6.3, 1.2, W, [0, 47.2, 0], [0, 0, 0], 12);
    for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2; kit.bar([Math.sin(a) * 6.45, 47.8, Math.cos(a) * 6.45], [Math.sin(a) * 7.75, 52.2, Math.cos(a) * 7.75], 0.11, W, 6); }
    kit.cyl(8.7, 8.3, 0.7, W, [0, 52.5, 0], [0, 0, 0], 24).cyl(5.2, 7.6, 0.9, S, [0, 53.3, 0], [0, 0, 0], 24).cyl(2.4, 2.6, 1.6, W, [0, 54.4, 0], [0, 0, 0], 16);
    for (const [a, h] of [[0.6, 5], [2.4, 6.2], [4.2, 4.4], [5.4, 3.6]]) kit.bar([Math.cos(a) * 4.4, 53.6, Math.sin(a) * 4.4], [Math.cos(a) * 4.4, 53.6 + h, Math.sin(a) * 4.4], 0.06, 0xd9dde0, 5);
    // Operations building at the foot
    kit.box(20, 5.4, 13, W, [9, 1.7, 0]).box(20.1, 1.4, 13.1, D, [9, 2.6, 0]).box(20.6, 0.5, 13.6, S, [9, 4.6, 0]);
    const body = new THREE.Mesh(kit.build(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.08 }));
    body.castShadow = body.receiveShadow = true;
    const glass = new THREE.Mesh(new THREE.CylinderGeometry(7.7, 6.4, 4.4, 12), this.cab);
    glass.position.y = 50;
    g.add(body, glass);

    this.dish.position.y = 55.6;
    const dk = new PartKit().cyl(0.35, 0.5, 1.2, D, [0, 0, 0]);
    dk.add(gridSurface(12, 4, (u, v) => { const X = (u - 0.5) * 6.4, Y = (v - 0.5) * 1.7; return { p: [X, 1.3 + Y, -1.1 + X * X * 0.1 + Y * Y * 0.16], uv: [u, v] }; }), 0xe06a2a);
    dk.bar([0, 0.6, 0], [0, 1.3, 1.1], 0.06, D);
    const d = new THREE.Mesh(dk.build(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, side: THREE.DoubleSide }));
    this.dish.add(d);
    g.add(this.dish);
    const b = new THREE.Mesh(new THREE.SphereGeometry(0.4, 8, 6), this.beacon);
    b.position.set(Math.cos(2.4) * 4.4, 60, Math.sin(2.4) * 4.4);
    g.add(b);
    this.group.add(g);
  }

  update(dt: number, elapsed: number, night: number): void {
    this.dish.rotation.y += dt * 1.4;
    this.beacon.emissiveIntensity = Math.sin(elapsed * 4.2) > 0.2 ? 4 : 0.25;
    this.cab.emissiveIntensity = 0.03 + night * 0.4;
    this.glow.opacity = 0.35 + night * 0.65;
    this.glow.size = 1.5 + night * 3;
    const n = this.rabbit.count, lit = Math.floor(elapsed * 12) % (n + 8);
    for (let i = 0; i < n; i++) this.rabbit.setColorAt(i, this.rabbitCol.setScalar(n - 1 - i === lit ? 9 : 0.5 + night * 0.6));
    this.rabbit.instanceColor!.needsUpdate = true;
  }
}

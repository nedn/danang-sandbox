import * as THREE from 'three';
import { Assets } from '../render/Assets';
import { quality } from '../render/quality';
import type { WorldQuery } from '../core/types';
import { solidBox, solidRound } from './solids';
import { drapedPaving, floodlitMaterial, highestGround, Kit, type LandmarkPart, nearOnly, polyLathe, rod } from './gothicKit';

const HUB = 60;
const R = 50;
/** Cabins ride outside the rim, as on the real wheel */
const CABIN_R = R + 3;
const CABINS = 64;
const SPOKES = 32;
const WHITE = new THREE.Color(0xf1f3f4);
const WALL = new THREE.Color(0xf0ebe0);
const RED = new THREE.Color(0xa5232a);
const STONE = new THREE.Color(0xcfc8bb);
const GOLD = new THREE.Color(0xd9a93a);
const DARK = new THREE.Color(0x2c3036);
const MAROON = new THREE.Color(0x9c1f2b);

/** Half the distance between the two rim planes; the spokes splay towards the hub */
const halfDepth = (r: number): number => THREE.MathUtils.lerp(5.4, 1.5, r / R);
const polar = (a: number, r: number, z: number): THREE.Vector3 => new THREE.Vector3(Math.cos(a) * r, Math.sin(a) * r, z);

/** White steelwork whose LED tubes play programmes across the wheel at night, all in one draw call */
function ledMaterial(u: { uNight: { value: number }; uTime: { value: number } }): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.15 });
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vWh;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWh = position.xy;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', /* glsl */ `#include <common>
        varying vec2 vWh; uniform float uNight, uTime;
        vec3 ledHue(float h) { return clamp(abs(fract(h + vec3(0.0, 0.667, 0.333)) * 6.0 - 3.0) - 1.0, 0.0, 1.0); }
        vec3 ledShow(float n, float r, float a) {
          float t = uTime;
          if (n < 1.0) return ledHue(a / 6.2832 + t * 0.06) * (0.35 + 0.65 * smoothstep(0.2, 0.8, 0.5 + 0.5 * sin(r * 9.0 - t * 2.2)));
          if (n < 2.0) { float p = smoothstep(0.0, 0.25, 0.62 + 0.36 * cos(a * 8.0 + t * 0.5) - r); return mix(vec3(0.05, 0.18, 0.9), mix(vec3(1.0, 0.72, 0.12), vec3(1.0, 0.1, 0.25), r), p); }
          if (n < 3.0) return mix(vec3(1.0, 0.45, 0.06), vec3(1.0, 0.9, 0.5), 0.5 + 0.5 * cos(a * 16.0)) * (0.3 + 0.7 * step(fract(t * 0.16), 1.0 - r * 0.5) + 0.4 * step(0.8, r));
          return ledHue(floor(r * 5.0) * 0.17 + t * 0.05) * (0.35 + 0.65 * step(0.4, fract(a * 2.546 - t * 0.35 + floor(r * 5.0) * 0.5)));
        }`)
      .replace('#include <emissivemap_fragment>', /* glsl */ `#include <emissivemap_fragment>
        if (uNight > 0.01) {
          float r = length(vWh) / 50.0, a = atan(vWh.y, vWh.x), n = uTime / 9.0;
          vec3 led = mix(ledShow(mod(floor(n), 4.0), r, a), ledShow(mod(floor(n) + 1.0, 4.0), r, a), smoothstep(0.85, 1.0, fract(n)));
          totalEmissiveRadiance += led * uNight * 0.42;
        }`);
  };
  mat.customProgramCacheKey = () => 'sun-wheel-led';
  return mat;
}

function buildRotor(k: Kit): void {
  const low = quality.level === 'low', ringSeg = 64;
  for (const s of [-1, 1]) {
    k.add('steel', new THREE.TorusGeometry(R, 0.3, 5, ringSeg).translate(0, 0, s * 1.5), WHITE);
    for (const f of [0.8, 0.56, 0.32]) k.add('steel', new THREE.TorusGeometry(R * f, 0.17, 4, SPOKES).translate(0, 0, s * halfDepth(R * f)), WHITE);
    for (let i = 0; i < SPOKES; i++) {
      const a = (i / SPOKES) * Math.PI * 2;
      k.add('steel', rod(polar(a, 2.6, s * halfDepth(2.6)), polar(a, R, s * 1.5), 0.2, 0.16, 3), WHITE);
    }
  }
  k.add('steel', new THREE.TorusGeometry(R - 2.4, 0.22, 4, ringSeg), WHITE);
  for (let i = 0; i < ringSeg; i++) {
    const a = (i / ringSeg) * Math.PI * 2, b = ((i + 1) / ringSeg) * Math.PI * 2;
    // Triangular rim truss lacing and the outrigger carrying each cabin
    for (const s of [-1, 1]) {
      k.add('lacing', rod(polar(a, R - 2.4, 0), polar(i % 2 ? b : a, R, s * 1.5), 0.1, 0.1, 3), WHITE);
      k.add('lacing', rod(polar(a, R, s * 1.5), polar(a, CABIN_R, s * 1.35), 0.11, 0.11, 3), WHITE);
    }
    k.add('lacing', rod(polar(a, R, -1.5), polar(b, R, 1.5), 0.09, 0.09, 3), WHITE);
  }
  for (let i = 0; i < SPOKES; i++) {
    const a = (i / SPOKES) * Math.PI * 2, b = ((i + 1) / SPOKES) * Math.PI * 2;
    for (const f of [0.8, 0.56, 0.32]) k.add('lacing', rod(polar(a, R * f, -halfDepth(R * f)), polar(a, R * f, halfDepth(R * f)), 0.1, 0.1, 3), WHITE);
    if (low) continue;
    // Crossed tie rods stiffen the outer bays
    for (const s of [-1, 1]) for (const [p, q] of [[a, b], [b, a]]) k.add('lacing', rod(polar(p, R * 0.8, s * halfDepth(R * 0.8)), polar(q, R - 0.3, s * 1.5), 0.045, 0.045, 3), WHITE);
  }
  k.add('steel', new THREE.CylinderGeometry(2.7, 2.7, 11.6, 20).rotateX(Math.PI / 2), WHITE);
}

/** One cabin, hung from its pivot at the origin */
function cabinGeometry(k: Kit): void {
  const seg = quality.level === 'low' ? 6 : 10;
  const lathe = (p: [number, number][]) => new THREE.LatheGeometry(p.map(([r, y]) => new THREE.Vector2(r, y)), seg);
  k.add('cabin', lathe([[0.05, -1.75], [0.95, -1.6], [1.36, -0.4]]), MAROON);
  k.add('cabin', lathe([[1.38, 0.78], [1.05, 1.3], [0.05, 1.5]]), MAROON);
  k.add('cabin', lathe([[1.4, -0.52], [1.4, -0.3]]), WHITE);
  for (let i = 0; i < 4; i++) { const a = (i / 4) * 6.283 + 0.785; k.add('cabin', rod(new THREE.Vector3(Math.cos(a) * 1.33, -0.4, Math.sin(a) * 1.33), new THREE.Vector3(Math.cos(a) * 1.33, 0.8, Math.sin(a) * 1.33), 0.07, 0.07, 3), WHITE); }
  for (const s of [-1, 1]) k.box('cabin', 0.2, 0.2, 0.3, 0, 0, s * 1.4, WHITE);
  k.add('pane', new THREE.CylinderGeometry(1.32, 1.3, 1.15, seg, 1, true).translate(0, 0.2, 0));
}

/** Hipped tile roof with sagging slopes and corners that kick up */
function tiledRoof(k: Kit, w: number, d: number, h: number, y: number): void {
  const n = 4, m = 6, pos: number[] = [], uv: number[] = [];
  const ridge = Math.max(0, w - d) / 2 + 0.6;
  const pt = (side: number, s: number, t: number): number[] => {
    // side 0/1: long slopes, 2/3: ends. s runs along the eave, t from eave to ridge
    const q = 1 - t, lift = Math.pow(Math.abs(s), 4) * 0.13 * h * q * q, yy = y + h * (0.62 * t * t + 0.38 * t) + lift, f = side % 2 ? -1 : 1;
    const hx = THREE.MathUtils.lerp(w / 2, ridge, t), hz = (d / 2) * q;
    return side < 2 ? [f * s * hx, yy, f * hz] : [f * hx, yy, -f * s * hz];
  };
  for (let side = 0; side < 4; side++) {
    const len = side < 2 ? w : d;
    for (let i = 0; i < m; i++) for (let j = 0; j < n; j++) {
      const s0 = (i / m) * 2 - 1, s1 = ((i + 1) / m) * 2 - 1, t0 = j / n, t1 = (j + 1) / n;
      for (const [s, t] of [[s0, t0], [s1, t0], [s0, t1], [s1, t0], [s1, t1], [s0, t1]]) { pos.push(...pt(side, s, t)); uv.push((s * len) / 2, (t * d) / 2); }
    }
    const crest = Array.from({ length: n + 1 }, (_, j) => new THREE.Vector3(...(pt(side, 1, j / n) as [number, number, number])));
    for (let j = 0; j < n; j++) k.add('stone', rod(crest[j], crest[j + 1], 0.2, 0.2, 4), WALL);
    k.add('stone', new THREE.ConeGeometry(0.22, 1.1, 5).rotateZ(crest[0].x > 0 ? -0.7 : 0.7).translate(crest[0].x, crest[0].y + 0.4, crest[0].z), GOLD);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  k.add('tile', g, undefined, true);
  k.box('stone', ridge * 2 + 0.4, 0.5, 0.5, 0, y + h + 0.1, 0, WALL);
  for (const s of [-1, 1]) k.add('stone', new THREE.ConeGeometry(0.32, 1.3, 5).rotateZ(s * 0.5).translate(s * ridge, y + h + 0.8, 0), GOLD);
}

function buildStation(k: Kit): void {
  // Supports: two splayed tubular legs a side, tied by a braced frame
  for (const s of [-1, 1]) {
    const hub = new THREE.Vector3(0, HUB, s * 6.6), feet = [-1, 1].map((f) => new THREE.Vector3(f * 25, 0, s * 16));
    for (const f of feet) {
      k.add('legs', rod(f.clone().setY(-1.5), hub, 1.45, 0.95, 12), WHITE);
      k.add('stone', polyLathe([[2.9, -4], [2.9, 0.9], [2.2, 1.6]], 8).translate(f.x, 0, f.z), STONE);
    }
    const on = (i: number, t: number) => feet[i].clone().lerp(hub, t);
    for (const t of [0.24, 0.47, 0.7]) k.add('legs', rod(on(0, t), on(1, t), 0.42, 0.42, 7), WHITE);
    for (const [a, b] of [[0.24, 0.47], [0.47, 0.7]]) for (const i of [0, 1]) k.add('stone', rod(on(i, a), on(1 - i, b), 0.22, 0.22, 5), WHITE);
    k.add('stone', new THREE.CylinderGeometry(3.3, 3.3, 1.8, 20).rotateX(Math.PI / 2).translate(0, HUB, s * 6.7), WHITE);
    // Service stair up one leg
    if (s > 0) for (const o of [-0.5, 0.5]) k.add('stone', rod(new THREE.Vector3(26.6, 0, 16 + o), new THREE.Vector3(1.6, HUB, 6.9 + o), 0.07, 0.07, 3), WHITE);
  }
  // Boarding hall
  k.box('stone', 40, 6.2, 13, 0, -0.7, 0, STONE);
  for (let i = 0; i < 5; i++) for (const s of [-1, 1]) k.box('stone', 13, 0.48, 0.9, 0, 2.05 - i * 0.48, s * (6.9 + i * 0.85), STONE);
  for (const s of [-1, 1]) {
    for (const o of [-1, 1]) k.add('stone', rod(new THREE.Vector3(o * 7, 3.4, s * 6.3), new THREE.Vector3(o * 20, 3.4, s * 6.3), 0.07, 0.07, 4), RED);
    k.at(s * 15, 2.4, 0, 0, () => {
      for (const x of [-4, 0, 4]) for (const z of [-4.2, 4.2]) k.add('stone', new THREE.CylinderGeometry(0.26, 0.3, 4.4, 7).translate(x, 2.2, z), RED);
      k.box('stone', 6.4, 4.2, 5.6, 0, 2.1, 0, WALL);
      for (const z of [-2.83, 2.83]) k.add('stone', new THREE.CylinderGeometry(1.1, 1.1, 0.1, 18).rotateX(Math.PI / 2).translate(0, 2.3, z), DARK);
      k.box('stone', 10, 0.5, 10, 0, 4.4, 0, RED);
      tiledRoof(k, 12.4, 11.6, 3.4, 4.6);
      for (const x of [-4, -1.3, 1.3, 4]) for (const z of [-4.6, 4.6]) k.add('lamp', new THREE.SphereGeometry(0.34, 6, 4).scale(1, 1.25, 1).translate(x, 3.5, z));
    });
    // Two-tier ticket pavilions
    k.at(s * 33, 0, 14, 0, () => {
      k.box('stone', 13, 5, 11, 0, -1.6, 0, STONE);
      k.box('stone', 8.6, 5, 6.6, 0, 3.3, 0, WALL);
      k.box('stone', 2.4, 3.2, 6.8, 0, 2.5, 0, DARK);
      for (const x of [-2.9, 2.9]) k.add('stone', new THREE.CylinderGeometry(0.85, 0.85, 6.8, 16).rotateX(Math.PI / 2).translate(x, 3.7, 0), DARK);
      for (const x of [-5.4, -1.9, 1.9, 5.4]) for (const z of [-4.4, 4.4]) k.add('stone', new THREE.CylinderGeometry(0.28, 0.32, 4.9, 7).translate(x, 3.2, z), RED);
      k.box('stone', 11.8, 0.5, 9.8, 0, 5.7, 0, RED);
      tiledRoof(k, 14.4, 12.2, 3.0, 5.9);
      k.box('stone', 6.4, 2.2, 4, 0, 8.6, 0, WALL);
      k.box('stone', 7, 0.4, 4.6, 0, 9.6, 0, RED);
      tiledRoof(k, 9.6, 7.4, 2.8, 9.8);
      for (const x of [-3.6, 0, 3.6]) k.add('lamp', new THREE.SphereGeometry(0.36, 6, 4).scale(1, 1.25, 1).translate(x, 4.6, 4.9));
    });
  }
}

/** Da Nang Downtown (Asia Park) Sun Wheel: 115 m tall, 64 cabins */
export function buildFerrisWheel(world: WorldQuery, x: number, z: number): LandmarkPart {
  const g = new THREE.Group();
  g.name = 'SunWheel';
  g.position.set(x, 0, z);
  g.rotation.y = 0.28;
  g.position.y = highestGround(world, g, [-26, -17, 26, 17]) - 0.6;

  const u = { uNight: { value: 0 }, uTime: { value: 0 } };
  const led = ledMaterial(u);
  const stone = floodlitMaterial({ roughness: 0.6, metalness: 0.05 }, u.uNight, 30, 0.18);
  stone.userData.base.value = g.position.y;
  const S = Assets.surfaces;
  const scaled = (t: THREE.Texture, r: number) => { const c = t.clone(); c.repeat.set(r, r); c.needsUpdate = true; return c; };
  const tile = new THREE.MeshStandardMaterial({ map: scaled(S.rooftile.diff, 0.28), normalMap: scaled(S.rooftile.nor, 0.28), color: 0xb9aca2, roughness: 0.7, side: THREE.DoubleSide });
  const lamp = new THREE.MeshStandardMaterial({ color: 0xc9252c, emissive: 0xff5a30, roughness: 0.5 });
  const cabinMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.28, metalness: 0.1 });
  const paneMat = new THREE.MeshStandardMaterial({ color: 0x5b7684, emissive: 0xffd89b, roughness: 0.08, metalness: 0.6 });

  const k = new Kit();
  buildStation(k);
  g.add(k.build('legs', stone, true), k.build('stone', stone, false), k.build('tile', tile, true), k.build('lamp', lamp, false, false));
  const paving = new THREE.MeshStandardMaterial({ map: scaled(S.concrete.diff, 0.12), normalMap: scaled(S.concrete.nor, 0.12), color: new THREE.Color(1.75, 1.68, 1.58), roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const plaza = new THREE.Mesh(drapedPaving(world, g, [-46, -46, 46, 46], 4, (px, pz) => Math.hypot(px, pz) < 45), paving);
  plaza.receiveShadow = true;
  g.add(plaza);

  const rotor = new THREE.Group();
  rotor.position.y = HUB;
  const w = new Kit();
  buildRotor(w);
  rotor.add(w.build('steel', led, true, false), nearOnly(650, [w.build('lacing', led, false, false)]));
  g.add(rotor);

  cabinGeometry(w);
  const wheelSphere = new THREE.Sphere(new THREE.Vector3(0, HUB, 0), CABIN_R + 3);
  const cabins = (['cabin', 'pane'] as const).map((name) => {
    const src = w.build(name, name === 'cabin' ? cabinMat : paneMat, false);
    const m = new THREE.InstancedMesh(src.geometry, src.material, CABINS);
    m.name = name;
    m.castShadow = false;
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.boundingSphere = wheelSphere;
    g.add(m);
    return m;
  });
  const place = () => {
    // Cabins hang level: only their positions turn with the wheel
    for (let i = 0; i < CABINS; i++) {
      const a = (i / CABINS) * Math.PI * 2 + rotor.rotation.z, px = Math.cos(a) * CABIN_R, py = HUB + Math.sin(a) * CABIN_R;
      for (const m of cabins) {
        const e = m.instanceMatrix.array as Float32Array, o = i * 16;
        e[o] = e[o + 5] = e[o + 10] = e[o + 15] = 1;
        e[o + 12] = px;
        e[o + 13] = py;
      }
    }
    for (const m of cabins) m.instanceMatrix.needsUpdate = true;
  };
  for (const m of cabins) (m.instanceMatrix.array as Float32Array).fill(0);
  place();

  for (const sx of [-25, 25]) for (const sz of [-16, 16]) solidRound(world, g, sx, sz, 2.9, -4, 9, true);
  solidBox(world, g, 0, 0, 40, 13, -4, 9);
  for (const s of [-1, 1]) solidBox(world, g, s * 33, 14, 13, 11, -4, 11);
  solidBox(world, g, 0, 0, 98, 5, 14, 112, true);

  return {
    group: g,
    update(dt, elapsed, night) {
      rotor.rotation.z += dt * 0.095;
      place();
      u.uNight.value = night;
      u.uTime.value = elapsed;
      paneMat.emissiveIntensity = 0.03 + night * 0.4;
      lamp.emissiveIntensity = 0.1 + night * 2.2;
    },
  };
}

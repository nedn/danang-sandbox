import * as THREE from 'three';
import { Assets } from '../render/Assets';
import { quality } from '../render/quality';
import type { WorldQuery } from '../core/types';
import { solidRound } from './solids';
import { drapedPaving, floodlitMaterial, highestGround, Kit, type LandmarkPart, nearOnly, polyLathe, rod } from './gothicKit';

const H = 167;
/** Glass starts above an open colonnaded lobby */
const Y0 = 9;
const FLOOR_H = 4;
const PANES = 72;
const STEEL = new THREE.Color(0xe4e8ea);
const CONCRETE = new THREE.Color(0xc9c8c4);
const BRICK = new THREE.Color(0x54443d);
const LOBBY = new THREE.Color(0x1d2b33);
const GREEN = new THREE.Color(0x4a7532);

// Shaft radius: slim foot, belly near mid-height, long taper to the lantern
const profile = new THREE.CatmullRomCurve3([[17.4, 0], [19.3, 22], [21.4, 52], [21.9, 78], [20.6, 108], [17.9, 136], [14.6, 158], [13.2, H]].map(([r, y]) => new THREE.Vector3(r, y, 0)));
const samples = profile.getPoints(160);
function radius(y: number): number {
  for (let i = 1; i < samples.length; i++) if (samples[i].y >= y) {
    const a = samples[i - 1], b = samples[i];
    return THREE.MathUtils.lerp(a.x, b.x, (y - a.y) / (b.y - a.y || 1));
  }
  return samples[samples.length - 1].x;
}
/** The mullion lines lean around the shaft as they climb */
const twist = (y: number): number => 0.42 * Math.sin((y / H) * Math.PI * 0.62);
/** Point on the elliptical skin, `out` metres proud of the glass; the top is cut on a slant */
function skin(a: number, y: number, out: number, v: THREE.Vector3): THREE.Vector3 {
  const t = a + twist(y), r = radius(y) + out, k = THREE.MathUtils.smoothstep(y, 140, H);
  return v.set(Math.cos(t) * r, y - k * 5 * (0.5 - 0.5 * Math.cos(t - 0.6)), Math.sin(t) * r * 0.88);
}

function shell(): THREE.BufferGeometry {
  const seg = 48, rows = 16;
  const pos: number[] = [], uv: number[] = [], idx: number[] = [], v = new THREE.Vector3();
  for (let j = 0; j <= rows; j++) for (let i = 0; i <= seg; i++) {
    const y = Y0 + ((H - Y0) * j) / rows;
    skin((-i / seg) * Math.PI * 2, y, 0, v);
    pos.push(v.x, v.y, v.z);
    uv.push((i / seg) * PANES, y / FLOOR_H);
  }
  for (let j = 0; j < rows; j++) for (let i = 0; i < seg; i++) {
    const a = j * (seg + 1) + i, c = a + seg + 1;
    idx.push(a, a + 1, c, a + 1, c + 1, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  // Close the shading seam
  const n = g.attributes.normal;
  for (let j = 0; j <= rows; j++) { const a = j * (seg + 1), b = a + seg; const x = n.getX(a) + n.getX(b), y = n.getY(a) + n.getY(b), z = n.getZ(a) + n.getZ(b), l = Math.hypot(x, y, z); n.setXYZ(a, x / l, y / l, z / l); n.setXYZ(b, x / l, y / l, z / l); }
  return g;
}

/**
 * Unitised curtain wall evaluated per pixel: panes with slightly different tilt and coating, spandrels, blinds, louvred
 * plant floors and ray-marched offices behind the glass. The window hash, warm/cool lamp mix and room-box march follow
 * "three-fenestra" (https://github.com/codedgar/three-fenestra), MIT License, Copyright (c) 2026 Edgar Perez.
 */
function curtainWall(night: { value: number }): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.1, metalness: 0.6 });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uNight = night;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vPane; varying vec3 vRay;')
      .replace('#include <begin_vertex>', /* glsl */ `#include <begin_vertex>
        vPane = uv;
        vec3 wN = normalize(mat3(modelMatrix) * normal), wT = normalize(cross(vec3(0.0, 1.0, 0.0), wN));
        vec3 wR = (modelMatrix * vec4(position, 1.0)).xyz - cameraPosition;
        vRay = vec3(dot(wR, wT), wR.y, dot(wR, wN));`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', /* glsl */ `#include <common>
        varying vec2 vPane; varying vec3 vRay; uniform float uNight;
        float cwRough, cwMetal; vec3 cwTilt, cwGlow;
        float imHash(vec3 p, float seed) {
          p = fract(p * 0.3183099 + vec3(0.1, 0.2, 0.3) + seed); p *= 17.0;
          return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
        }`)
      .replace('#include <color_fragment>', /* glsl */ `#include <color_fragment>
        {
          vec2 aa = max(fwidth(vPane), vec2(1e-4));
          vec2 id = floor(vPane), f = fract(vPane);
          float detail = 1.0 - smoothstep(0.3, 0.9, max(aa.x, aa.y));
          float h1 = imHash(vec3(id, 1.0), 3.71), h2 = imHash(vec3(id, 2.0), 9.27);
          // Mullions and the opaque spandrel at each slab
          float mull = (1.0 - smoothstep(0.035, 0.035 + aa.x, min(f.x, 1.0 - f.x))) * detail;
          float span = 1.0 - smoothstep(0.24 - aa.y, 0.24 + aa.y, f.y);
          span = mix(span, 0.24, smoothstep(0.4, 1.0, aa.y));
          float plant = step(35.0, id.y) * step(id.y, 35.0) + step(17.0, id.y) * step(id.y, 17.0);
          // Tan vertical blinds pulled across whole bays
          float bay = imHash(vec3(floor(id.x / 3.0), floor(id.y / 6.0), 5.0), 5.43);
          float blind = step(0.84, bay) * 0.75 + step(0.8, h2) * 0.35 * detail;
          // Office behind the pane: march the view ray to the walls of a three-pane room
          vec3 d = normalize(vRay); d.z = min(d.z, -0.05);
          vec3 room = vec3(5.4, 4.0, 7.0), q = vec3(fract(vPane.x / 3.0) * room.x, f.y * room.y, 0.0);
          vec3 far = vec3(d.x > 0.0 ? room.x : 0.0, d.y > 0.0 ? room.y : 0.0, -room.z);
          vec3 tt = (far - q) / (abs(d) + 1e-4) * sign(d);
          float tHit = min(min(tt.x, tt.y), tt.z);
          vec3 hit = q + d * tHit;
          vec3 rid = vec3(floor(vPane.x / 3.0), id.y, 7.0);
          float zone = imHash(vec3(floor(rid.x / 4.0), floor(id.y / 3.0), 3.0), 1.3);
          float lit = step(imHash(rid, 3.71), 0.12 + 0.6 * zone * zone);
          vec3 lampC = mix(vec3(1.0, 0.78, 0.48), vec3(0.80, 0.92, 1.0), step(0.6, imHash(rid, 9.27)));
          float ceil_ = step(tt.y, min(tt.x, tt.z)) * step(0.0, d.y);
          float strip = ceil_ * step(0.55, fract(hit.x / 1.8)) * step(0.35, fract(-hit.z / 1.8));
          float wall = (0.30 + 0.12 * step(tt.z, min(tt.x, tt.y)) + 0.18 * hit.y / room.y) * (0.75 + 0.5 * imHash(rid, 5.43));
          vec3 office = lampC * mix(0.36, wall + strip * 1.6, detail);
          float glassy = (1.0 - span) * (1.0 - mull) * (1.0 - plant);
          vec3 tint = mix(vec3(0.055, 0.15, 0.235), vec3(0.12, 0.26, 0.36), h1 * detail + 0.5 * (1.0 - detail));
          vec3 col = mix(tint, vec3(0.34, 0.29, 0.22), blind * 0.6);
          col = mix(col, vec3(0.10, 0.17, 0.22), span);
          col = mix(col, vec3(0.50, 0.43, 0.35) * (0.7 + 0.3 * smoothstep(0.2, 0.5, abs(fract(f.y * 7.0) - 0.5)) * detail), plant);
          col = mix(col, vec3(0.36, 0.42, 0.46), mull * 0.7);
          diffuseColor.rgb = col;
          cwRough = mix(0.06 + 0.07 * h2 * detail, 0.38, max(max(span, mull), plant));
          cwMetal = mix(0.62, 0.25, max(max(span * 0.7, mull), max(plant, blind * 0.5)));
          cwTilt = vec3(h1 - 0.5, h2 - 0.5, 0.0) * 0.022 * glassy * detail;
          cwGlow = office * lit * glassy * (1.0 - blind * 0.6) * (0.03 + 0.5 * uNight);
        }`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = cwRough;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = cwMetal;')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = normalize(normal + cwTilt);')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += cwGlow;');
  };
  mat.customProgramCacheKey = () => 'admin-curtain-wall';
  return mat;
}

/** Projecting ribbon following the skin through the given (angle, height) stations */
function ribbon(at: { a: number; y: number }[], w: number, out: number, ring: boolean): THREE.BufferGeometry {
  const pos: number[] = [], p = Array.from({ length: 8 }, () => new THREE.Vector3());
  const ring4 = (s: { a: number; y: number }, o: number) => {
    const da = ring ? 0 : w / 2 / radius(s.y), dy = ring ? w / 2 : 0;
    skin(s.a - da, s.y - dy, -0.1, p[o]); skin(s.a - da, s.y - dy, out, p[o + 1]); skin(s.a + da, s.y + dy, out, p[o + 2]); skin(s.a + da, s.y + dy, -0.1, p[o + 3]);
  };
  for (let i = 1; i < at.length; i++) {
    ring4(at[i - 1], 0); ring4(at[i], 4);
    if (ring) { p[1].lerp(p[2], 0.5); p[5].lerp(p[6], 0.5); p[2].copy(p[3]); p[6].copy(p[7]); }
    for (let e = 0; e < (ring ? 2 : 3); e++) {
      const a = p[e], b = p[e + 1], c = p[e + 4], d = p[e + 5];
      const q = ring ? [a, b, c, b, d, c] : [a, c, b, b, c, d];
      for (const v of q) pos.push(v.x, v.y, v.z);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

/** Sail-shaped podium roof: hugs the shaft, then sweeps out and down to a point */
const SAIL0 = 1.45, SAIL1 = 4.05;
function sailPoint(u: number, v: number, dy: number, o: THREE.Vector3): THREE.Vector3 {
  const a = SAIL0 + (SAIL1 - SAIL0) * u;
  const reach = 27 + 29 * Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(u, 0.85))), 3.2);
  const r = 23.5 + (reach - 23.5) * v;
  return o.set(Math.cos(a) * r, 21 - 8.5 * v * v * ((reach - 27) / 27) - 2.2 * Math.pow(Math.abs(u - 0.5) * 2, 2) + dy, Math.sin(a) * r);
}
function sail(): THREE.BufferGeometry {
  const nu = 36, nv = 5, pos: number[] = [], uv: number[] = [];
  const q = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const quad = (c: [number, number, number][], flip: boolean) => {
    c.forEach(([u, v, y], i) => sailPoint(u, v, y, q[i]));
    for (const i of flip ? [0, 2, 1, 1, 2, 3] : [0, 1, 2, 1, 3, 2]) { pos.push(q[i].x, q[i].y, q[i].z); uv.push(c[i][0] * 30, c[i][1] * 10); }
  };
  for (let i = 0; i < nu; i++) {
    const a = i / nu, b = (i + 1) / nu;
    for (let j = 0; j < nv; j++) {
      const c = j / nv, d = (j + 1) / nv;
      quad([[a, c, 0], [b, c, 0], [a, d, 0], [b, d, 0]], false);
      quad([[a, c, -0.9], [b, c, -0.9], [a, d, -0.9], [b, d, -0.9]], true);
    }
    quad([[a, 1, 0], [b, 1, 0], [a, 1, -0.9], [b, 1, -0.9]], false);
    quad([[a, 0, 0], [b, 0, 0], [a, 0, -0.9], [b, 0, -0.9]], true);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}

function sailTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const x = c.getContext('2d')!;
  x.fillStyle = '#b9bec0'; x.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 8; i++) { x.fillStyle = '#7d8486'; x.fillRect(0, i * 16 + 9, 128, 6); x.fillStyle = '#d3d7d8'; x.fillRect(0, i * 16, 128, 3); }
  x.fillStyle = '#eef0f0'; x.fillRect(0, 0, 9, 128); x.fillRect(0, 0, 128, 8);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = quality.anisotropy;
  return t;
}

/** Da Nang Administrative Centre (166.8 m, 34 storeys, Mooyoung Architects), modelled from photographs */
export function buildAdminTower(world: WorldQuery, x: number, z: number, sampleColor: (t: number, out: THREE.Color) => void): LandmarkPart {
  const g = new THREE.Group();
  g.name = 'AdminCenter';
  g.position.set(x, 0, z);
  g.position.y = highestGround(world, g, [-22, -22, 22, 22]);
  const v = new THREE.Vector3();
  const ground = (lx: number, lz: number) => world.getTerrainHeight(x + lx, z + lz) - g.position.y;
  const k = new Kit();

  // Twelve fins leaning up the shaft, floor blades, slanted crown rim
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    k.add('fins', ribbon(Array.from({ length: 23 }, (_, j) => ({ a, y: Y0 - 4 + ((H + 2.5 - Y0 + 4) * j) / 22 })), 0.6, 0.95, false), STEEL);
  }
  const rings = quality.level === 'low' ? 2 : 1;
  for (let f = 3; f * FLOOR_H < H; f += rings) k.add('blades', ribbon(Array.from({ length: 37 }, (_, j) => ({ a: (j / 36) * Math.PI * 2 - twist(f * FLOOR_H), y: f * FLOOR_H + 0.95 })), 0.16, 0.38, true), STEEL);
  k.add('crown', ribbon(Array.from({ length: 49 }, (_, j) => ({ a: (j / 48) * Math.PI * 2, y: H - 0.2 })), 0.9, 1.05, true));
  k.add('stone', new THREE.CylinderGeometry(15.2, 15.2, 0.6, 40).scale(1, 1, 0.88).translate(0, 153, 0), CONCRETE);
  k.box('stone', 9, 5, 7, 0, 155.8, 0, CONCRETE);
  k.add('stone', new THREE.CylinderGeometry(radius(Y0) + 0.4, radius(Y0) + 0.4, 0.7, 48).scale(1, 1, 0.88).translate(0, Y0, 0), STEEL);

  // Open lobby: glazed drum set back behind round columns
  k.add('stone', new THREE.CylinderGeometry(14.5, 14.5, Y0, 32, 1, true).translate(0, Y0 / 2, 0), LOBBY);
  for (let i = 0; i < 16; i++) { const a = (i / 16) * Math.PI * 2; k.add('stone', new THREE.CylinderGeometry(0.62, 0.62, Y0, 8, 1, true).translate(Math.cos(a) * 17, Y0 / 2, Math.sin(a) * 15), CONCRETE); }
  for (let i = 0; i < 5; i++) k.add('stone', new THREE.CylinderGeometry(22.4 + i * 0.6, 22.4 + i * 0.6, 0.3, 48).translate(0, 0.45 - i * 0.3, 0), CONCRETE);
  k.add('stone', new THREE.CylinderGeometry(22, 22, 6, 32, 1, true).translate(0, -3, 0), CONCRETE);

  // Dark brick council block tucked under the sail, with a glazed clerestory
  const wall = (v1: number, y0: number, y1: number, c: THREE.Color) => {
    const pos: number[] = [], n = 26, a = new THREE.Vector3(), b = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      sailPoint(0.06 + (0.88 * i) / n, v1, 0, a); sailPoint(0.06 + (0.88 * (i + 1)) / n, v1, 0, b);
      const ta = Math.min(y1, a.y - 0.5), tb = Math.min(y1, b.y - 0.5);
      pos.push(a.x, y0, a.z, a.x, ta, a.z, b.x, y0, b.z, b.x, y0, b.z, a.x, ta, a.z, b.x, tb, b.z);
    }
    const w = new THREE.BufferGeometry();
    w.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    w.computeVertexNormals();
    k.add('stone', w, c);
  };
  wall(0.72, -5, 11.5, BRICK);
  wall(0.66, 11.5, 30, LOBBY);
  wall(0.75, 11.2, 12, STEEL);
  wall(0.735, 5.4, 5.9, STEEL);
  for (const u of [0.06, 0.94]) {
    const a = sailPoint(u, 0.02, 0, new THREE.Vector3()), b = sailPoint(u, 0.72, 0, new THREE.Vector3());
    k.at((a.x + b.x) / 2, 5, (a.z + b.z) / 2, -Math.atan2(b.z - a.z, b.x - a.x), () => k.box('stone', a.distanceTo(b), 22, 0.6, 0, 3, 0, BRICK));
  }
  for (let i = 1; i < 9; i++) {
    const top = sailPoint(i / 9, 0.93, -0.8, new THREE.Vector3()), low = sailPoint(i / 9, 0.82, 0, new THREE.Vector3());
    low.y = ground(low.x, low.z) - 0.5;
    k.add('stone', rod(low, top, 0.4, 0.28, 7), STEEL);
  }
  // Entrance canopy, planters and lamps on the river side
  k.at(30, 0, -8, 0.25, () => {
    k.box('stone', 13, 0.7, 15, 0, 12.5, 0, STEEL);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.add('stone', new THREE.CylinderGeometry(0.35, 0.35, 18, 8, 1, true).translate(sx * 5.4, 3.4, sz * 6.2), STEEL);
  });
  for (let i = 0; i < 10; i++) {
    const a = -2.0 + i * 0.33, r = 33 + (i % 2) * 5, px = Math.cos(a) * r, pz = Math.sin(a) * r;
    if (Math.hypot(px - 30, pz + 8) < 11) continue;
    k.at(px, ground(px, pz), pz, 0, () => {
      k.add('stone', polyLathe([[1.9, -0.6], [1.9, 0.55]], 8), CONCRETE);
      k.add('stone', new THREE.IcosahedronGeometry(1.75, 1).scale(1, 0.6, 1).translate(0, 0.9, 0), GREEN);
    });
  }

  const uNight = { value: 0 };
  const stone = floodlitMaterial({ roughness: 0.6, metalness: 0.05 }, uNight, 40, 0.18, 0xfff0dc);
  stone.userData.base.value = g.position.y;
  const fins = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.38, metalness: 0.35, emissive: 0x55d0ff, emissiveIntensity: 0 });
  const blades = new THREE.MeshStandardMaterial({ color: 0x8fa3ad, roughness: 0.45, metalness: 0.3 });
  const crown = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.3, emissive: 0x55d0ff, emissiveIntensity: 0.3 });
  const roof = new THREE.MeshStandardMaterial({ map: sailTexture(), roughness: 0.45, metalness: 0.5 });
  const beacon = new THREE.MeshStandardMaterial({ color: 0xff2244, emissive: 0xff1133 });
  const S = Assets.surfaces;
  const scaled = (t: THREE.Texture) => { const c = t.clone(); c.repeat.set(0.12, 0.12); c.needsUpdate = true; return c; };
  const paving = new THREE.MeshStandardMaterial({ map: scaled(S.concrete.diff), normalMap: scaled(S.concrete.nor), color: new THREE.Color(1.75, 1.7, 1.6), roughness: 0.88, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });

  const tower = new THREE.Mesh(shell(), curtainWall(uNight));
  tower.castShadow = tower.receiveShadow = true;
  const canopy = new THREE.Mesh(sail(), roof);
  canopy.castShadow = canopy.receiveShadow = true;
  const plaza = new THREE.Mesh(drapedPaving(world, g, [-44, -44, 44, 44], 4, (px, pz) => Math.hypot(px, pz) < 43 && Math.hypot(px, pz) > 20 && pz > -36), paving);
  plaza.receiveShadow = true;
  for (const a of [0.6, 0.6 + Math.PI]) k.add('beacon', new THREE.IcosahedronGeometry(0.55, 1).translate(...skin(a, H, 0.2, v).setY(v.y + 1.6).toArray()));
  g.add(tower, canopy, plaza, k.build('stone', stone, false), k.build('fins', fins, false), k.build('crown', crown, false), k.build('beacon', beacon, false, false));
  g.add(nearOnly(420, [k.build('blades', blades, false)], new THREE.Vector3(0, 80, 0)));

  solidRound(world, g, 0, 0, 23, -8, 1);
  solidRound(world, g, 0, 0, 17.8, 0, 40);
  solidRound(world, g, 0, 0, 20, 9, 157);
  // Council block under the sail
  const ring: [number, number][] = [];
  for (let i = 0; i <= 14; i++) { sailPoint(0.06 + (0.88 * i) / 14, 0.75, 0, v); ring.push([v.x + x, v.z + z]); }
  for (let i = 14; i >= 0; i--) { sailPoint(0.06 + (0.88 * i) / 14, 0, 0, v); ring.push([v.x + x, v.z + z]); }
  world.addSolid({ ring, base: g.position.y - 8, top: g.position.y + 17, thin: false });

  return {
    group: g,
    update(_dt, elapsed, night) {
      uNight.value = night;
      sampleColor(elapsed * 0.05, crown.emissive);
      fins.emissive.copy(crown.emissive);
      fins.emissiveIntensity = night * 0.1;
      crown.emissiveIntensity = 0.05 + night * 2.4;
      beacon.emissiveIntensity = Math.sin(elapsed * 3.8) > 0.25 ? 2.6 : 0.2;
    },
  };
}

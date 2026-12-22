import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { WorldQuery } from '../core/types';

/*
 * Procedural masonry kit. The two-centred arch, polygonal lathe and rose tracery maths are TypeScript ports from
 * "gremlin-church" (https://github.com/Token-Gremlin/gremlin-church), MIT License, Copyright (c) 2026 Token Gremlin:
 * "Permission is hereby granted, free of charge, to any person obtaining a copy of this software ... to deal in the
 * Software without restriction ... The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software. THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND."
 */

/** A finished landmark: static group plus its per-frame hook */
export interface LandmarkPart {
  group: THREE.Group;
  update(dt: number, elapsed: number, night: number): void;
}

const TAU = Math.PI * 2;

/** Rise of a two-centred pointed arch; k = radius / span (0.5 = semicircle, 1 = equilateral) */
export function archRise(span: number, k: number): number {
  const r = k * span;
  return Math.sqrt(Math.max(0, r * r - (r - span / 2) ** 2));
}

/** Points from the left springer over the apex to the right springer */
export function archPoints(span: number, k: number, segs = 6): THREE.Vector2[] {
  const r = k * span, cx = r - span / 2;
  const apex = Math.acos(THREE.MathUtils.clamp(-cx / r, -1, 1));
  const left: THREE.Vector2[] = [];
  for (let i = 0; i <= segs; i++) {
    const th = Math.PI + (apex - Math.PI) * (i / segs);
    left.push(new THREE.Vector2(cx + r * Math.cos(th), r * Math.sin(th)));
  }
  left[segs].x = 0;
  return left.concat(left.slice(0, segs).reverse().map((p) => new THREE.Vector2(-p.x, p.y)));
}

function archOutline(span: number, k: number, leg: number, segs: number, cx: number, y: number): THREE.Vector2[] {
  return [
    new THREE.Vector2(cx - span / 2, y),
    ...archPoints(span, k, segs).map((p) => new THREE.Vector2(cx + p.x, y + leg + p.y)),
    new THREE.Vector2(cx + span / 2, y),
  ].filter((p, i, a) => i === 0 || p.distanceTo(a[i - 1]) > 1e-4);
}

/** Closed pointed opening: straight legs from `y`, then the pointed head */
export const archShape = (span: number, k: number, leg: number, segs = 6, cx = 0, y = 0): THREE.Shape => new THREE.Shape(archOutline(span, k, leg, segs, cx, y));
export const archHole = (span: number, k: number, leg: number, segs = 6, cx = 0, y = 0): THREE.Path => new THREE.Path(archOutline(span, k, leg, segs, cx, y));

/** Sharp-edged polygonal lathe; profile is [distance to face, height] from bottom to top */
export function polyLathe(profile: [number, number][], sides = 4): THREE.BufferGeometry {
  const pos: number[] = [];
  const phase = Math.PI / sides, c = Math.cos(Math.PI / sides);
  const at = (j: number, s: number): number[] => {
    const a = phase + (s / sides) * TAU, r = profile[j][0] / c;
    return [Math.cos(a) * r, profile[j][1], Math.sin(a) * r];
  };
  for (let s = 0; s < sides; s++) for (let j = 0; j < profile.length - 1; j++) {
    const a = at(j, s), b = at(j, s + 1), d = at(j + 1, s), e = at(j + 1, s + 1);
    if (profile[j][0] > 1e-3) pos.push(...a, ...d, ...b);
    if (profile[j + 1][0] > 1e-3) pos.push(...b, ...d, ...e);
  }
  const top = profile.length - 1;
  if (profile[top][0] > 1e-3) for (let s = 1; s < sides - 1; s++) pos.push(...at(top, 0), ...at(top, s + 1), ...at(top, s));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

/** Wheel tracery: a stone disc pierced by a hub ring, pointed petals and an outer band of roundels */
export function roseTracery(R: number, petals: number): THREE.Shape {
  const s = new THREE.Shape();
  s.absarc(0, 0, R, 0, TAU, false);
  const poly = (p: [number, number][]) => s.holes.push(new THREE.Path(p.map(([x, y]) => new THREE.Vector2(x, y))));
  for (let i = 0; i < petals; i++) {
    const a = (i / petals) * TAU + Math.PI / 2, half = (Math.PI / petals) * 0.76;
    const pt = (r: number, t: number): [number, number] => [Math.cos(a + t) * r, Math.sin(a + t) * r];
    poly([pt(R * 0.24, -half * 0.7), pt(R * 0.24, half * 0.7), pt(R * 0.64, half), pt(R * 0.75, 0), pt(R * 0.64, -half)]);
    const b = a + Math.PI / petals, q = R * 0.11;
    poly(Array.from({ length: 6 }, (_, j): [number, number] => [Math.cos(b) * R * 0.84 + Math.cos((j / 6) * TAU) * q, Math.sin(b) * R * 0.84 + Math.sin((j / 6) * TAU) * q]));
  }
  return s;
}

export const extrude = (shape: THREE.Shape, depth: number, curveSegments = 10): THREE.BufferGeometry => new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments });

/** Open cylinder between two points */
export function rod(a: THREE.Vector3, b: THREE.Vector3, r0: number, r1 = r0, sides = 5): THREE.BufferGeometry {
  const d = new THREE.Vector3().subVectors(b, a);
  const g = new THREE.CylinderGeometry(r1, r0, d.length(), sides, 1, true);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize()));
  return g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
}

/** Robed marble figure standing on y = 0 */
export function statue(h: number, spread = false): THREE.BufferGeometry {
  const pts = [[0.2, 0], [0.19, 0.12], [0.15, 0.42], [0.155, 0.6], [0.17, 0.74], [0.13, 0.82], [0.05, 0.85]].map(([r, y]) => new THREE.Vector2(r * h, y * h));
  const body = new THREE.LatheGeometry(pts, 14);
  const p = body.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const a = Math.atan2(p.getZ(i), p.getX(i)), f = 1 + 0.09 * Math.sin(a * 7) * (1 - p.getY(i) / h);
    p.setXYZ(i, p.getX(i) * f, p.getY(i), p.getZ(i) * f * 0.8);
  }
  body.computeVertexNormals();
  const parts: THREE.BufferGeometry[] = [body, new THREE.SphereGeometry(0.075 * h, 8, 7).scale(0.9, 1.15, 1).translate(0, 0.91 * h, 0)];
  for (const s of [-1, 1]) {
    const sh = new THREE.Vector3(s * 0.14 * h, 0.76 * h, 0);
    const hand = spread ? new THREE.Vector3(s * 0.3 * h, 0.62 * h, 0.14 * h) : new THREE.Vector3(s * 0.02 * h, 0.66 * h, 0.17 * h);
    parts.push(rod(sh, hand, 0.055 * h, 0.035 * h, 6));
  }
  return mergeGeometries(parts.map((g) => { const n = g.index ? g.toNonIndexed() : g; n.deleteAttribute('uv'); return n; }))!;
}

/** Drops faces that lie against the wall behind them (normal -z) */
function openBack(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo, n = g.attributes.normal;
  const keep: number[] = [];
  for (let i = 0; i < n.count; i += 3) if (n.getZ(i) > -0.99) keep.push(i, i + 1, i + 2);
  const out = new THREE.BufferGeometry();
  for (const name of ['position', 'normal']) {
    const src = g.attributes[name];
    out.setAttribute(name, new THREE.Float32BufferAttribute(keep.flatMap((i) => [src.getX(i), src.getY(i), src.getZ(i)]), 3));
  }
  return out;
}

const WHITE = new THREE.Color(1, 1, 1);

/**
 * Collects geometry into one mesh per bucket. Colours are baked per vertex so a whole building shares one material,
 * and UVs are box-projected in metres so textures keep their real size on every face.
 */
export class Kit {
  private readonly buckets = new Map<string, THREE.BufferGeometry[]>();
  private readonly frame = new THREE.Matrix4();

  /** Places everything added inside `fn` relative to a point, turned `ry` around the vertical */
  at(x: number, y: number, z: number, ry: number, fn: () => void): void {
    const saved = this.frame.clone();
    this.frame.multiply(new THREE.Matrix4().makeRotationY(ry).setPosition(x, y, z));
    fn();
    this.frame.copy(saved);
  }

  add(bucket: string, geo: THREE.BufferGeometry, color: THREE.Color = WHITE, keepUv = false): void {
    const g = geo.index ? geo.toNonIndexed() : geo;
    const n = g.attributes.position.count;
    g.applyMatrix4(this.frame);
    const p = g.attributes.position, nor = g.attributes.normal;
    if (!keepUv || !g.attributes.uv) {
      const uv = new Float32Array(n * 2);
      for (let i = 0; i < n; i += 3) {
        // One projection per triangle, so no triangle straddles two axes
        const ax = Math.abs(nor.getX(i) + nor.getX(i + 1) + nor.getX(i + 2)), ay = Math.abs(nor.getY(i) + nor.getY(i + 1) + nor.getY(i + 2)), az = Math.abs(nor.getZ(i) + nor.getZ(i + 1) + nor.getZ(i + 2));
        for (let k = i; k < i + 3; k++) {
          const top = ay > ax && ay > az;
          uv[k * 2] = ax > az && !top ? p.getZ(k) : p.getX(k);
          uv[k * 2 + 1] = top ? p.getZ(k) : p.getY(k);
        }
      }
      g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    }
    const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) color.toArray(col, i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.clearGroups();
    const list = this.buckets.get(bucket);
    if (list) list.push(g);
    else this.buckets.set(bucket, [g]);
  }

  box(bucket: string, w: number, h: number, d: number, x: number, y: number, z: number, color?: THREE.Color): void {
    const g = new THREE.BoxGeometry(w, h, d).translate(x, y, z);
    this.add(bucket, bucket === 'fine' ? openBack(g) : g, color);
  }

  /** Extruded outline standing in the XY plane, its back at `z` */
  plate(bucket: string, shape: THREE.Shape, z: number, depth: number, color?: THREE.Color, segs = 10): void {
    this.add(bucket, openBack(extrude(shape, depth, segs)).translate(0, 0, z), color);
  }

  /** Paper-thin outline for relief too shallow to need sides */
  relief(bucket: string, shape: THREE.Shape, z: number, color?: THREE.Color, segs = 10): void {
    this.add(bucket, new THREE.ShapeGeometry(shape, segs).translate(0, 0, z), color);
  }

  /** Flat outline mapped onto a rectangle [u0, v0, u1, v1] of an atlas */
  decal(bucket: string, shape: THREE.Shape, z: number, rect: [number, number, number, number], segs = 16): void {
    const g = new THREE.ShapeGeometry(shape, segs).translate(0, 0, z);
    g.computeBoundingBox();
    const b = g.boundingBox!, uv = g.attributes.uv, p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const u = (p.getX(i) - b.min.x) / (b.max.x - b.min.x), v = (p.getY(i) - b.min.y) / (b.max.y - b.min.y);
      uv.setXY(i, rect[0] + (rect[2] - rect[0]) * u, rect[1] + (rect[3] - rect[1]) * v);
    }
    this.add(bucket, g, WHITE, true);
  }

  build(bucket: string, material: THREE.Material, castShadow: boolean, receiveShadow = true): THREE.Mesh {
    // Outer parts first, so the depth test rejects the walls hidden behind them before they are shaded
    const c = new THREE.Vector3();
    const parts = this.buckets.get(bucket)!.map((g) => {
      g.computeBoundingBox();
      g.boundingBox!.getCenter(c);
      return { g, d: Math.max(Math.abs(c.x) * 1.4, Math.abs(c.z)) };
    });
    parts.sort((a, b) => b.d - a.d);
    const geo = mergeGeometries(parts.map((q) => q.g))!;
    this.buckets.delete(bucket);
    geo.computeBoundingSphere();
    const m = new THREE.Mesh(geo, material);
    m.name = bucket;
    m.castShadow = castShadow;
    m.receiveShadow = receiveShadow;
    return m;
  }
}

/** Groups meshes that are too fine to see from far away; the renderer drops them past `distance` */
export function nearOnly(distance: number, meshes: THREE.Object3D[], center = new THREE.Vector3()): THREE.LOD {
  const lod = new THREE.LOD();
  const near = new THREE.Group();
  near.add(...meshes);
  near.position.copy(center).negate();
  lod.position.copy(center);
  lod.addLevel(near, 0);
  lod.addLevel(new THREE.Object3D(), distance, 0.05);
  return lod;
}

/** Paving that follows the terrain, so people and bikes stand on it rather than sinking in. `inside` trims the outline. */
export function drapedPaving(world: WorldQuery, g: THREE.Object3D, rect: [number, number, number, number], step: number, inside: (x: number, z: number) => boolean = () => true, lift = 0.1): THREE.BufferGeometry {
  g.updateWorldMatrix(true, false);
  const [x0, z0, x1, z1] = rect;
  const nx = Math.ceil((x1 - x0) / step), nz = Math.ceil((z1 - z0) / step);
  const v = new THREE.Vector3(), pos: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) {
    const x = x0 + ((x1 - x0) * i) / nx, z = z0 + ((z1 - z0) * j) / nz;
    g.localToWorld(v.set(x, 0, z));
    pos.push(x, world.getTerrainHeight(v.x, v.z) - g.position.y + lift, z);
    uv.push(x, z);
  }
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    if (!inside(x0 + ((x1 - x0) * (i + 0.5)) / nx, z0 + ((z1 - z0) * (j + 0.5)) / nz)) continue;
    const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1;
    idx.push(a, c, b, b, c, c + 1);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

/** Highest ground under a rectangle of the group's local space */
export function highestGround(world: WorldQuery, g: THREE.Object3D, rect: [number, number, number, number]): number {
  g.updateWorldMatrix(true, false);
  const v = new THREE.Vector3();
  let top = 0.5;
  for (let i = 0; i <= 8; i++) for (let j = 0; j <= 8; j++) {
    g.localToWorld(v.set(rect[0] + ((rect[2] - rect[0]) * i) / 8, 0, rect[1] + ((rect[3] - rect[1]) * j) / 8));
    top = Math.max(top, world.getTerrainHeight(v.x, v.z));
  }
  return top;
}

/** Matte vertex-coloured material that floodlights warm the building with after dark */
export function floodlitMaterial(params: THREE.MeshStandardMaterialParameters, night: { value: number }, height: number, strength: number, tint = 0xffd9b0): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, ...params });
  const uTint = { value: new THREE.Color(tint).multiplyScalar(strength) }, uFall = { value: height }, uBase = { value: 0 };
  mat.userData.base = uBase;
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { uNight: night, uTint, uFall, uBase });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vUp; uniform float uBase;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvUp = (modelMatrix * vec4(position, 1.0)).y - uBase;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vUp; uniform float uNight, uFall; uniform vec3 uTint;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * uTint * uNight * (0.3 + 0.7 * exp(-max(vUp, 0.0) / uFall));');
  };
  mat.customProgramCacheKey = () => 'floodlit';
  return mat;
}

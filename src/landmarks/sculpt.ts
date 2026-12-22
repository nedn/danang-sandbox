import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { loadGLTF } from '../render/gltfAssets';

/** Collects small painted parts into one vertex-coloured mesh per material */
export class Parts {
  private readonly lists = new Map<THREE.Material, THREE.BufferGeometry[]>();
  private readonly base = new THREE.Matrix4();
  private readonly c = new THREE.Color();

  /** Everything added afterwards is placed relative to this */
  at(x: number, y: number, z: number, yaw = 0): this {
    this.base.makeRotationY(yaw).setPosition(x, y, z);
    return this;
  }

  add(mat: THREE.Material, geo: THREE.BufferGeometry, color: THREE.ColorRepresentation, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0): this {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    if (!g.attributes.normal) g.computeVertexNormals();
    const n = g.attributes.position.count;
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(n * 2), 2));
    this.c.set(color);
    const old = g.attributes.color as THREE.BufferAttribute | undefined;
    const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      col[i * 3] = this.c.r * (old ? old.getX(i) : 1);
      col[i * 3 + 1] = this.c.g * (old ? old.getY(i) : 1);
      col[i * 3 + 2] = this.c.b * (old ? old.getZ(i) : 1);
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)).setPosition(x, y, z).premultiply(this.base);
    g.applyMatrix4(m);
    const l = this.lists.get(mat);
    if (l) l.push(g);
    else this.lists.set(mat, [g]);
    return this;
  }

  box(mat: THREE.Material, color: THREE.ColorRepresentation, w: number, h: number, d: number, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): this {
    return this.add(mat, new THREE.BoxGeometry(w, h, d), color, x, y, z, rx, ry, rz);
  }

  cyl(mat: THREE.Material, color: THREE.ColorRepresentation, r0: number, r1: number, h: number, seg: number, x: number, y: number, z: number, ry = 0): this {
    return this.add(mat, new THREE.CylinderGeometry(r0, r1, h, seg), color, x, y, z, 0, ry, 0);
  }

  build(parent: THREE.Object3D, noShadow: THREE.Material[] = []): void {
    for (const [mat, list] of this.lists) {
      const geo = mergeGeometries(list);
      list.forEach((g) => g.dispose());
      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = !noShadow.includes(mat);
      mesh.receiveShadow = true;
      parent.add(mesh);
    }
    this.lists.clear();
  }
}

/** Reads the named meshes of a baked sculpture GLB as plain float geometry in model space */
export async function loadSculpt(url: string): Promise<Record<string, { geo: THREE.BufferGeometry; mat: THREE.MeshStandardMaterial }>> {
  const gltf = await loadGLTF(url);
  gltf.scene.updateMatrixWorld(true);
  const out: Record<string, { geo: THREE.BufferGeometry; mat: THREE.MeshStandardMaterial }> = {};
  gltf.scene.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const geo = new THREE.BufferGeometry();
    for (const k of ['position', 'normal', 'color', 'uv']) {
      const a = m.geometry.attributes[k];
      if (!a) continue;
      const size = k === 'uv' ? 2 : 3;
      const arr = new Float32Array(a.count * size);
      for (let i = 0; i < a.count; i++) for (let c = 0; c < size; c++) arr[i * size + c] = a.getComponent(i, c);
      geo.setAttribute(k, new THREE.BufferAttribute(arr, size));
    }
    geo.setIndex(m.geometry.index);
    geo.applyMatrix4(m.matrixWorld);
    out[(m.material as THREE.Material).name || m.name] = { geo, mat: m.material as THREE.MeshStandardMaterial };
  });
  return out;
}

let ramp: THREE.DataTexture | null = null;

/** 1D black-to-white strip: lets a per-vertex value (stored in uv.x) scale the emissive term */
function glowRamp(): THREE.DataTexture {
  if (ramp) return ramp;
  const px = new Uint8Array(256 * 4);
  for (let i = 0; i < 256; i++) px.set([i, i, i, 255], i * 4);
  ramp = new THREE.DataTexture(px, 256, 1);
  ramp.magFilter = ramp.minFilter = THREE.LinearFilter;
  ramp.needsUpdate = true;
  return ramp;
}

/** White carved stone with baked occlusion whose night floodlighting is baked per vertex, so it needs no real lights */
export function floodlitMarble(roughness: number, color: THREE.ColorRepresentation = 0xffffff): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness, vertexColors: true, emissive: 0xffe9c8, emissiveMap: glowRamp(), emissiveIntensity: 0 });
}

/** Bakes light from floodlights at the foot of a statue (towards `dir`) into uv.x */
export function bakeFloodlight(geo: THREE.BufferGeometry, dir: THREE.Vector3, height: number): void {
  const p = geo.attributes.position, n = geo.attributes.normal, c = geo.attributes.color;
  const uv = new Float32Array(p.count * 2);
  const d = dir.clone().normalize();
  for (let i = 0; i < p.count; i++) {
    const lambert = Math.max(0, n.getX(i) * d.x + n.getY(i) * d.y + n.getZ(i) * d.z);
    const side = Math.max(0, -n.getX(i) * 0.75 + n.getZ(i) * 0.35 - n.getY(i) * 0.3);
    const fade = 1 - 0.45 * THREE.MathUtils.clamp(p.getY(i) / height, 0, 1);
    uv[i * 2] = (c ? c.getX(i) ** 1.5 : 1) * (0.1 + 0.68 * lambert + 0.22 * side) * fade;
    uv[i * 2 + 1] = 0.5;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

/**
 * Paving that follows the ground: a grid clipped to `inside`, lifted by `lift`, with a skirt so no gap shows on slopes.
 * `tint` returns a brightness per point for bands and borders.
 */
export function drapedPaving(
  height: (x: number, z: number) => number,
  box: [number, number, number, number],
  cell: number,
  place: (u: number, v: number) => [number, number] | null,
  lift: number,
  uvScale: number,
  tint: (u: number, v: number) => number,
): THREE.BufferGeometry {
  const [u0, v0, u1, v1] = box;
  const nu = Math.max(1, Math.round((u1 - u0) / cell)), nv = Math.max(1, Math.round((v1 - v0) / cell));
  const pos: number[] = [], uv: number[] = [], col: number[] = [], idx: number[] = [];
  const id = new Int32Array((nu + 1) * (nv + 1)).fill(-1);
  const at = (i: number, j: number) => (i < 0 || j < 0 || i > nu || j > nv ? -1 : id[j * (nu + 1) + i]);
  const put = (x: number, y: number, z: number, t: number) => {
    pos.push(x, y, z);
    uv.push(x * uvScale, z * uvScale);
    col.push(t, t, t);
    return pos.length / 3 - 1;
  };
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
    const u = u0 + ((u1 - u0) * i) / nu, v = v0 + ((v1 - v0) * j) / nv;
    const p = place(u, v);
    if (p) id[j * (nu + 1) + i] = put(p[0], height(p[0], p[1]) + lift, p[1], tint(u, v));
  }
  const quad = (i: number, j: number) => at(i, j) >= 0 && at(i + 1, j) >= 0 && at(i, j + 1) >= 0 && at(i + 1, j + 1) >= 0;
  const skirt = (a: number, b: number) => {
    const n = [a, b].map((k) => put(pos[k * 3], pos[k * 3 + 1] - 1.6, pos[k * 3 + 2], 0.6));
    idx.push(a, n[0], b, b, n[0], n[1]);
  };
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    if (!quad(i, j)) continue;
    const a = at(i, j), b = at(i + 1, j), c = at(i, j + 1), d = at(i + 1, j + 1);
    idx.push(a, c, b, b, c, d);
    if (!quad(i, j - 1)) skirt(b, a);
    if (!quad(i, j + 1)) skirt(c, d);
    if (!quad(i - 1, j)) skirt(a, c);
    if (!quad(i + 1, j)) skirt(d, b);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export interface VietRoof {
  /** Eave size */
  w: number;
  d: number;
  /** Ridge (or, for a skirt roof, inner wall) size */
  topW: number;
  topD: number;
  h: number;
  /** How far the corners sweep up */
  lift: number;
  tile: THREE.Material;
  paint: THREE.Material;
  gold: THREE.Material;
  tileColor: THREE.ColorRepresentation;
  pitch?: number;
}

const strip = (pos: number[], col: number[], a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, s0: number, s1: number) => {
  for (const [p, s] of [[a, s0], [b, s1], [c, s0], [c, s0], [b, s1], [d, s1]] as const) {
    pos.push(p.x, p.y, p.z);
    col.push(s, s, s);
  }
};

const soup = (pos: number[], col: number[]) => {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
};

/**
 * Vietnamese temple roof: concave slopes covered in real rows of barrel tiles, eaves that sweep up at the corners,
 * plastered hip ridges ending in cloud scrolls, painted fascia and boarded soffit. Eave line at y = 0.
 */
export function addVietRoof(parts: Parts, o: VietRoof): void {
  const { w, d, topW, topD, h, lift } = o;
  const pitch = o.pitch ?? 0.66;
  const ex = (v: number) => THREE.MathUtils.lerp(topW / 2, w / 2, v), ez = (v: number) => THREE.MathUtils.lerp(topD / 2, d / 2, v);
  // side 0/2: +z/-z, 1/3: +x/-x. `a` is metres along the eave, v runs 0 (top) to 1 (eave)
  const at = (side: number, a: number, v: number, up = 0): THREE.Vector3 => {
    const along = side % 2 ? ez(v) : ex(v), out = side % 2 ? ex(v) : ez(v);
    const c = Math.min(1, Math.abs(a) / Math.max(along, 0.01));
    const flare = c ** 5 * v * v;
    const y = h * (1 - v) ** 1.45 + lift * (0.25 * c * c * v * v + 0.75 * flare) + up;
    const o2 = out + flare * lift * 0.45, a2 = a * (1 + (flare * lift * 0.45) / Math.max(along, 1));
    return side === 0 ? new THREE.Vector3(a2, y, o2) : side === 1 ? new THREE.Vector3(o2, y, -a2) : side === 2 ? new THREE.Vector3(-a2, y, -o2) : new THREE.Vector3(-o2, y, a2);
  };
  const tp: number[] = [], tc: number[] = [], bp: number[] = [], bc: number[] = [], gp: number[] = [], gc: number[] = [];
  for (let side = 0; side < 4; side++) {
    const along = side % 2 ? ez : ex;
    const half = along(1);
    // pan tiles and soffit
    const nu = 14, nv = 5;
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const p = (ii: number, jj: number, up: number) => {
        const v = jj / nv, t = (ii / nu) * 2 - 1;
        return at(side, Math.sin((t * Math.PI) / 2) * along(v), v, up);
      };
      strip(tp, tc, p(i, j, 0), p(i, j + 1, 0), p(i + 1, j, 0), p(i + 1, j + 1, 0), 0.34, 0.42);
      if (j > 0) strip(bp, bc, p(i + 1, j, -0.34), p(i + 1, j + 1, -0.34), p(i, j, -0.34), p(i, j + 1, -0.34), 0.45, 0.6);
      if (j === nv - 1) {
        strip(gp, gc, p(i, nv, 0.06), p(i, nv, -0.4), p(i + 1, nv, 0.06), p(i + 1, nv, -0.4), 1, 0.8);
      }
    }
    // barrel tile rows
    const n = Math.floor((half * 2 - 0.5) / pitch);
    for (let k = 0; k <= n; k++) {
      const a = (k - n / 2) * pitch;
      const start = along(0) >= Math.abs(a) ? 0 : (Math.abs(a) - along(0)) / (along(1) - along(0));
      if (start > 0.94) continue;
      const seg = start > 0.55 ? 2 : 4, r = pitch * 0.3;
      const ring = (v: number) => [-1, -0.45, 0.45, 1].map((q) => {
        const p = at(side, a + q * r, v, Math.abs(q) === 1 ? -0.02 : r * 0.95);
        return p;
      });
      let prev = ring(start);
      for (let s = 1; s <= seg; s++) {
        const cur = ring(start + ((1 - start) * s) / seg);
        const sh = 0.82 + 0.18 * (((k * 7 + s * 13) % 5) / 4);
        for (let q = 0; q < 3; q++) strip(tp, tc, prev[q], cur[q], prev[q + 1], cur[q + 1], q === 1 ? sh : sh * 0.72, q === 1 ? sh : sh * 0.72);
        prev = cur;
      }
      strip(tp, tc, prev[1], prev[0], prev[2], prev[3], 1, 0.9); // round end tile
    }
    // hip ridge with an upswept scroll
    const pts: THREE.Vector3[] = [];
    for (let j = 0; j <= 6; j++) pts.push(at(side, along(j / 6), j / 6, 0.26));
    const e = pts[6].clone(), dir = e.clone().sub(pts[5]);
    dir.y = 0;
    dir.normalize();
    const s = 0.55 + lift * 0.28;
    pts.push(e.clone().addScaledVector(dir, s * 0.8).add(new THREE.Vector3(0, s * 0.7, 0)), e.clone().addScaledVector(dir, s).add(new THREE.Vector3(0, s * 1.55, 0)), e.clone().addScaledVector(dir, s * 0.5).add(new THREE.Vector3(0, s * 1.9, 0)), e.clone().addScaledVector(dir, s * 0.25).add(new THREE.Vector3(0, s * 1.5, 0)));
    parts.add(o.paint, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 14, 0.24, 5), 0xe9dcc0);
    for (const v of [0.62, 0.8]) parts.add(o.gold, new THREE.IcosahedronGeometry(0.34, 0), 0xffffff, ...at(side, along(v), v, 0.62).toArray());
  }
  parts.add(o.tile, soup(tp, tc), o.tileColor);
  parts.add(o.paint, soup(bp, bc), 0x7c1f16);
  parts.add(o.paint, soup(gp, gc), 0xc89a35);
  if (topD < 2.5) {
    // main ridge: a plastered wall whose ends curl up like a boat
    const shape: THREE.Vector2[] = [], half = topW / 2 + 0.5, n = 12;
    for (let i = 0; i <= n; i++) shape.push(new THREE.Vector2(-half + (2 * half * i) / n, h - 0.25));
    for (let i = n; i >= 0; i--) shape.push(new THREE.Vector2((-half + (2 * half * i) / n) * 1.04, h + 0.75 + 1.1 * Math.abs((2 * i) / n - 1) ** 3.5));
    parts.add(o.paint, new THREE.ExtrudeGeometry(new THREE.Shape(shape), { depth: 0.5, bevelEnabled: false }), 0xe9dcc0, 0, 0, -0.25);
    parts.box(o.paint, 0x2f8f86, topW * 0.86, 0.3, 0.56, 0, h + 0.36, 0);
  }
}

export function canvasTexture(w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export function instanced(geo: THREE.BufferGeometry, mat: THREE.Material, places: THREE.Matrix4[], castShadow = true): THREE.InstancedMesh {
  const m = new THREE.InstancedMesh(geo, mat, places.length);
  places.forEach((p, i) => m.setMatrixAt(i, p));
  m.castShadow = castShadow;
  m.receiveShadow = true;
  m.computeBoundingSphere();
  return m;
}

export function place(x: number, y: number, z: number, yaw: number, s: number | [number, number, number] = 1): THREE.Matrix4 {
  const v = Array.isArray(s) ? new THREE.Vector3(...s) : new THREE.Vector3(s, s, s);
  return new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw), v);
}

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export type P3 = [number, number, number];

/**
 * Collects many small parts into one vertex-coloured geometry, so a detailed prop (truck, lounger,
 * lifeguard tower) costs a single draw call and can be instanced.
 */
export class PartKit {
  private readonly parts: THREE.BufferGeometry[] = [];
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler();
  private readonly c = new THREE.Color();

  add(geo: THREE.BufferGeometry, color: THREE.ColorRepresentation, pos: P3 = [0, 0, 0], rot: P3 = [0, 0, 0], scale: P3 = [1, 1, 1]): this {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') g.deleteAttribute(k);
    const n = g.attributes.position.count;
    if (!g.attributes.normal) g.computeVertexNormals();
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(n * 2), 2));
    this.c.set(color);
    const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) col.set([this.c.r, this.c.g, this.c.b], i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.applyMatrix4(this.m.compose(new THREE.Vector3(...pos), this.q.setFromEuler(this.e.set(...rot)), new THREE.Vector3(...scale)));
    g.morphAttributes = {};
    this.parts.push(g);
    return this;
  }

  box(w: number, h: number, d: number, color: THREE.ColorRepresentation, pos: P3, rot: P3 = [0, 0, 0]): this {
    return this.add(new THREE.BoxGeometry(w, h, d), color, pos, rot);
  }

  /** Box with softened long edges (vehicle bodies, cushions): reads as pressed metal instead of a cube */
  soft(w: number, h: number, d: number, r: number, color: THREE.ColorRepresentation, pos: P3, rot: P3 = [0, 0, 0]): this {
    const s = new THREE.Shape();
    const a = w / 2 - r, b = h / 2 - r;
    s.moveTo(-a, -b); s.lineTo(a, -b); s.lineTo(a, b); s.lineTo(-a, b); s.closePath();
    const g = new THREE.ExtrudeGeometry(s, { depth: d - r * 2, bevelEnabled: true, bevelSize: r, bevelThickness: r, bevelSegments: 2, curveSegments: 1 });
    g.translate(0, 0, -(d - r * 2) / 2);
    return this.add(g, color, pos, rot);
  }

  cyl(r0: number, r1: number, h: number, color: THREE.ColorRepresentation, pos: P3, rot: P3 = [0, 0, 0], seg = 10): this {
    return this.add(new THREE.CylinderGeometry(r0, r1, h, seg), color, pos, rot);
  }

  /** Round bar between two points */
  bar(a: P3, b: P3, r: number, color: THREE.ColorRepresentation, seg = 6): this {
    const A = new THREE.Vector3(...a), d = new THREE.Vector3(...b).sub(A);
    const l = d.length();
    const g = new THREE.CylinderGeometry(r, r, l, seg, 1, true);
    g.applyQuaternion(this.q.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()));
    return this.add(g, color, A.addScaledVector(d, l / 2).toArray() as P3);
  }

  /** Road wheel with tyre and lighter hub, axle along X */
  wheel(r: number, w: number, x: number, y: number, z: number): this {
    this.cyl(r, r, w, 0x17191b, [x, y, z], [0, 0, Math.PI / 2], 14);
    return this.cyl(r * 0.52, r * 0.52, w + 0.04, 0xa9afb4, [x, y, z], [0, 0, Math.PI / 2], 10);
  }

  build(): THREE.BufferGeometry {
    const g = mergeGeometries(this.parts, false)!;
    this.parts.forEach((p) => p.dispose());
    this.parts.length = 0;
    g.computeBoundingSphere();
    return g;
  }
}

/** Builds an indexed grid from a point function; u runs along columns, v along rows, uv is supplied by the caller */
export function gridSurface(nu: number, nv: number, at: (u: number, v: number) => { p: P3; uv: [number, number] }, flip = false): THREE.BufferGeometry {
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
    const s = at(i / nu, j / nv);
    pos.push(...s.p);
    uv.push(...s.uv);
  }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const a = j * (nu + 1) + i, b = a + 1, c = a + nu + 1, d = c + 1;
    if (flip) idx.push(a, b, c, b, d, c);
    else idx.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export interface InstanceLevel {
  parts: { geo: THREE.BufferGeometry; mat: THREE.Material }[];
  /** Level is used while the cell centre is nearer than this */
  max: number;
  shadow?: boolean;
}

/**
 * Splits instances into ground cells, each a THREE.LOD of InstancedMeshes. The renderer picks the level and
 * culls whole cells, so long beaches and aprons only pay for what is near.
 */
export function scatterLod(parent: THREE.Object3D, name: string, mats: THREE.Matrix4[], levels: InstanceLevel[], cell = 120, colors?: THREE.Color[]): void {
  const cells = new Map<string, number[]>();
  mats.forEach((m, i) => {
    const k = `${Math.round(m.elements[12] / cell)},${Math.round(m.elements[14] / cell)}`;
    const l = cells.get(k);
    if (l) l.push(i);
    else cells.set(k, [i]);
  });
  const t = new THREE.Matrix4();
  for (const ids of cells.values()) {
    const c = new THREE.Vector3();
    for (const i of ids) c.add(new THREE.Vector3().setFromMatrixPosition(mats[i]));
    c.divideScalar(ids.length);
    const lod = new THREE.LOD();
    lod.name = name;
    lod.position.copy(c);
    t.makeTranslation(-c.x, -c.y, -c.z);
    let from = 0;
    for (const lv of levels) {
      const g = new THREE.Group();
      for (const p of lv.parts) {
        const im = new THREE.InstancedMesh(p.geo, p.mat, ids.length);
        ids.forEach((id, k) => {
          im.setMatrixAt(k, new THREE.Matrix4().multiplyMatrices(t, mats[id]));
          if (colors) im.setColorAt(k, colors[id]);
        });
        im.castShadow = lv.shadow ?? false;
        im.receiveShadow = true;
        im.computeBoundingSphere();
        g.add(im);
      }
      lod.addLevel(g, from);
      from = lv.max;
    }
    lod.addLevel(new THREE.Object3D(), from);
    parent.add(lod);
  }
}

export function canvasTexture(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void, srgb = true): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  draw(cv.getContext('2d')!);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** Small repeatable random source so layouts are the same on every load */
export function seeded(seed: number): () => number {
  let n = seed >>> 0;
  return () => {
    n = (Math.imul(n, 1664525) + 1013904223) >>> 0;
    return n / 4294967296;
  };
}

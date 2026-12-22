import * as THREE from 'three';

/** Vertex-clustering simplifier: snaps vertices to a grid, keeping separate surfaces (material kinds, colours) apart */
export function decimate(src: THREE.BufferGeometry, cell: number): THREE.BufferGeometry {
  const names = Object.keys(src.attributes);
  const at = src.attributes as Record<string, THREE.BufferAttribute>;
  const n = at.position.count;
  const map = new Map<string, number>(), remap = new Uint32Array(n), counts: number[] = [];
  const out: Record<string, number[]> = Object.fromEntries(names.map((k) => [k, []]));
  for (let i = 0; i < n; i++) {
    const p = at.position, nr = at.normal;
    const key = [
      Math.round(p.getX(i) / cell), Math.round(p.getY(i) / cell), Math.round(p.getZ(i) / cell),
      at.aP ? at.aP.getZ(i) : 0, at.color ? Math.round(at.color.getX(i) * 9 + at.color.getZ(i) * 90) : 0,
      nr.getX(i) > 0.35 ? 1 : nr.getX(i) < -0.35 ? -1 : 0, nr.getY(i) > 0.5 ? 1 : 0,
    ].join();
    let v = map.get(key);
    if (v === undefined) {
      v = counts.length;
      map.set(key, v);
      counts.push(0);
      for (const k of names) for (let c = 0; c < at[k].itemSize; c++) out[k].push(0);
    }
    remap[i] = v;
    counts[v]++;
    for (const k of names) for (let c = 0; c < at[k].itemSize; c++) out[k][v * at[k].itemSize + c] += at[k].getComponent(i, c);
  }
  const g = new THREE.BufferGeometry();
  for (const k of names) {
    const s = at[k].itemSize;
    g.setAttribute(k, new THREE.Float32BufferAttribute(out[k].map((x, i) => x / counts[Math.floor(i / s)]), s));
  }
  const idx: number[] = [], seen = new Set<string>();
  const ix = src.index, m = ix ? ix.count : n;
  for (let i = 0; i < m; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => remap[ix ? ix.getX(i + k) : i + k]);
    if (a === b || b === c || a === c) continue;
    const key = [a, b, c].sort((x, y) => x - y).join();
    if (seen.has(key)) continue;
    seen.add(key);
    idx.push(a, b, c);
  }
  g.setIndex(idx);
  g.normalizeNormals();
  return g;
}

export interface LodLevel {
  geo: THREE.BufferGeometry;
  max: number;
  shadow: boolean;
}

/** Instances re-sorted into detail levels each frame, skipping anything outside the view */
export class LodInstances {
  readonly meshes: THREE.InstancedMesh[];
  private static readonly sphere = new THREE.Sphere();

  constructor(parent: THREE.Object3D, name: string, mat: THREE.Material, private readonly levels: LodLevel[], cap: number) {
    this.meshes = levels.map((l, i) => {
      const m = new THREE.InstancedMesh(l.geo, mat, cap);
      m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3).fill(1), 3);
      m.frustumCulled = false;
      m.castShadow = l.shadow;
      m.receiveShadow = true;
      m.count = 0;
      m.name = `${name}_L${i}`;
      parent.add(m);
      return m;
    });
  }

  begin(): void {
    for (const m of this.meshes) m.count = 0;
  }

  /** Returns the chosen level, or -1 when culled */
  add(matrix: THREE.Matrix4, color: THREE.Color | null, viewer: THREE.Vector3, frustum: THREE.Frustum | null): number {
    const e = matrix.elements;
    const d = Math.hypot(e[12] - viewer.x, e[13] - viewer.y, e[14] - viewer.z);
    const s = LodInstances.sphere;
    s.center.set(e[12], e[13] + 0.8, e[14]);
    s.radius = 3;
    if (frustum && d > 45 && !frustum.intersectsSphere(s)) return -1;
    const l = this.levels.findIndex((x) => d < x.max);
    if (l < 0) return -1;
    const m = this.meshes[l];
    if (m.count >= m.instanceMatrix.count) return -1;
    m.setMatrixAt(m.count, matrix);
    if (color) m.setColorAt(m.count, color);
    m.count++;
    return l;
  }

  end(): void {
    for (const m of this.meshes) {
      m.visible = m.count > 0;
      m.instanceMatrix.needsUpdate = true;
      m.instanceColor!.needsUpdate = true;
    }
  }
}

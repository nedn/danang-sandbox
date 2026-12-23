import * as THREE from 'three';

/**
 * Pass-aware visibility for the whole scene, independent of what the content systems build:
 *  - every mesh gets a layer bit per pass, so things too small to matter in a pass are never submitted to it
 *  - big merged meshes are split into index clusters, drawn with one multi-draw of only the visible ranges
 *  - static instanced meshes are compacted to the cells each pass can actually see
 * Layer 0 keeps its default meaning ("in every pass"), so unmanaged objects always render.
 */
export const PASS = { main: 1, reflection: 2, shadow0: 3, shadow1: 4, shadow2: 5 } as const;
export type PassId = (typeof PASS)[keyof typeof PASS];
const bit = (p: PassId): number => 1 << p;
const ALL = bit(1) | bit(2) | bit(3) | bit(4) | bit(5);

/** Smallest projected bounding diameter worth drawing: pixels of the target, or shadow-map texels */
const MIN_PIXELS: Record<PassId, number> = { 1: 1, 2: 4, 3: 1.5, 4: 2, 5: 2 };
/**
 * Light sources stay visible as glints long after their housing has shrunk below a pixel, and
 * thousands of sub-pixel tree cards still add up to a forest: those use this lower limit.
 */
const FAINT_PIXELS = 0.25;

const CLUSTER_CELL = 110;
const CLUSTER_MIN_TRIS = 1200;
/** Clusters are tested in groups first, so city-wide meshes stay cheap to cull */
const GROUP_CELLS = 6;
const INSTANCE_CELL = 72;
/** Component sizes (metres) that split each cluster into detail tiers, coarse first */
const TIERS = [6, 2.5, 1.1, 0.5, 0.2, 0];

interface Clusters {
  n: number;
  /** x, y, z, radius per cluster, object space */
  sphere: Float32Array;
  /** first index of each cluster, then the running index count after each tier */
  start: Uint32Array;
  tierEnd: Uint32Array;
  /** x, y, z, radius per group of neighbouring clusters, and the first cluster of each */
  groupSphere: Float32Array;
  groupStart: Uint32Array;
  bytes: number;
}

interface InstanceCells {
  source: THREE.InstancedMesh;
  version: number;
  count: number;
  rebuilds: number;
  sphere: Float32Array;
  first: Uint32Array;
  matrices: Float32Array;
  colors: Float32Array | null;
  unit: number;
  /** Per-instance attributes that live on the geometry */
  extras: { name: string; size: number; data: Float32Array }[];
  views: CellView[];
}

interface CellView {
  pass: PassId;
  near: boolean;
  mesh: THREE.InstancedMesh;
  key: number;
  capacity: number;
}

/**
 * Optional hints that content systems leave in `userData`:
 *  - noMirror: never drawn into the water reflection
 *  - mirrorRange: instances further than this (metres) are left out of the reflection
 *  - lod: closer than `range`, instances use this geometry/material instead of the mesh's own
 */
export interface CullHints {
  noMirror?: boolean;
  mirrorRange?: number;
  lod?: { geometry: THREE.BufferGeometry; material: THREE.Material; range: number };
}

interface Entry {
  o: THREE.Mesh;
  local: THREE.Sphere;
  /** Bounding radius of one drawn thing (an instance, or the whole mesh) in object space */
  unit: number;
  faint: boolean;
  /** Billboards are resized in their vertex shader, so their true size is unknown: cull by position only */
  card: boolean;
  /** Instances move freely, so only the size of one of them is known */
  loose: boolean;
  cells: InstanceCells | null;
}

/** Everything a pass needs to test against, in world space */
class View {
  readonly planes = new Float32Array(24);
  readonly pv = new THREE.Matrix4();
  readonly eye = new THREE.Vector3();
  /** Smallest visible diameter = slope * distance + base */
  slope = 0;
  base = 0;
  private static readonly frustum = new THREE.Frustum();

  set(camera: THREE.Camera, pass: PassId, pixels: number): void {
    this.pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const f = View.frustum.setFromProjectionMatrix(this.pv);
    f.planes.forEach((p, i) => this.planes.set([p.normal.x, p.normal.y, p.normal.z, p.constant], i * 4));
    this.eye.setFromMatrixPosition(camera.matrixWorld);
    const min = MIN_PIXELS[pass];
    if ((camera as THREE.PerspectiveCamera).isPerspectiveCamera) {
      this.slope = (min * 2) / (camera.projectionMatrix.elements[5] * pixels);
      this.base = 0;
    } else {
      this.slope = 0;
      this.base = (min * 2) / (camera.projectionMatrix.elements[5] * pixels);
    }
  }

  sees(x: number, y: number, z: number, r: number): boolean {
    const p = this.planes;
    for (let i = 0; i < 24; i += 4) if (p[i] * x + p[i + 1] * y + p[i + 2] * z + p[i + 3] < -r) return false;
    return true;
  }

  minSize(x: number, y: number, z: number, r: number): number {
    if (this.slope === 0) return this.base;
    const e = this.eye;
    return this.slope * Math.max(0, Math.hypot(x - e.x, y - e.y, z - e.z) - r);
  }
}

/** Index of the first vertex at each vertex's position (1 cm grid), via an open-addressing hash */
function weldPositions(p: Float32Array, n: number): Uint32Array {
  let size = 1024;
  while (size < n * 2) size *= 2;
  const table = new Int32Array(size).fill(-1), out = new Uint32Array(n), q = new Int32Array(n * 3);
  for (let i = 0; i < n * 3; i++) q[i] = Math.round(p[i] * 100);
  for (let i = 0; i < n; i++) {
    const x = q[i * 3], y = q[i * 3 + 1], z = q[i * 3 + 2];
    let h = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) >>> 0;
    h = (h ^ (h >>> 15)) & (size - 1);
    for (;;) {
      const j = table[h];
      if (j < 0) {
        table[h] = out[i] = i;
        break;
      }
      if (q[j * 3] === x && q[j * 3 + 1] === y && q[j * 3 + 2] === z) {
        out[i] = j;
        break;
      }
      h = (h + 1) & (size - 1);
    }
  }
  return out;
}

/** Nearest first (walls in front reject hidden ones before shading), but glass blends from the back */
const drawOrder = (m: THREE.Material): number => (m.polygonOffset ? 0 : m.transparent ? -1 : 1);

const nextTask = (): Promise<void> => new Promise((r) => setTimeout(r));

export class SceneCuller {
  private readonly entries = new Map<THREE.Object3D, Entry>();
  private readonly clusters = new WeakMap<THREE.BufferGeometry, Clusters | null>();
  private readonly views = new Map<THREE.Camera, View>();
  private readonly multi: { multiDrawElementsWEBGL(mode: number, c: Int32Array, co: number, type: number, o: Int32Array, oo: number, n: number): void } | null;
  /** Set once the world runs: links shaders of streamed-in objects before they are first shown */
  precompile: ((objects: THREE.Object3D[]) => Promise<unknown>) | null = null;
  private frame = 0;
  private known = 0;
  private counts = new Int32Array(4096);
  private offsets = new Int32Array(4096);
  private order: { d: number; c: number; o: number }[] = [];
  private ranges = 0;
  private active = false;
  private readonly v = new THREE.Vector3();
  private readonly m = new THREE.Matrix4();
  private readonly inv = new THREE.Vector3();
  private queue: THREE.Mesh[] = [];
  private working = false;
  private disposed = false;

  constructor(private readonly renderer: THREE.WebGLRenderer, private readonly scene: THREE.Scene) {
    const gl = renderer.getContext() as WebGL2RenderingContext;
    this.multi = gl.getExtension('WEBGL_multi_draw');
    // Three.js has no public multi-draw for plain meshes: swap the ranges in at the last moment
    const draw = gl.drawElements.bind(gl);
    gl.drawElements = (mode, count, type, offset) => {
      if (!this.active) return draw(mode, count, type, offset);
      const n = this.ranges;
      let sum = 0;
      for (let i = 0; i < n; i++) sum += this.counts[i];
      const r = renderer.info.render;
      r.triangles -= (count - sum) / 3;
      if (!n) r.calls--;
      else if (this.multi) this.multi.multiDrawElementsWEBGL(mode, this.counts, 0, type, this.offsets, 0, n);
      else for (let i = 0; i < n; i++) draw(mode, this.counts[i], type, this.offsets[i]);
    };
    // Shadow maps are drawn from inside renderer.render(): give each cascade its own layer
    const shadow = renderer.shadowMap as unknown as { render(l: THREE.Light[], s: THREE.Scene, c: THREE.Camera): void; autoUpdate: boolean };
    const inner = shadow.render.bind(shadow);
    shadow.render = (lights, s, camera) => {
      if (!shadow.autoUpdate) return;
      const mask = camera.layers.mask;
      lights.forEach((l, i) => {
        const sh = l.shadow;
        if (!sh || (!sh.autoUpdate && !sh.needsUpdate)) return;
        const pass = (PASS.shadow0 + Math.min(i, 2)) as PassId;
        if (!sh.map) (sh.camera as THREE.OrthographicCamera).updateProjectionMatrix();
        sh.updateMatrices(l);
        this.prepare(sh.camera, pass, sh.mapSize.y);
        camera.layers.mask = 1 | bit(pass);
        inner([l], s, camera);
      });
      camera.layers.mask = mask;
    };
  }

  /** Once per frame, before any pass: matrices are refreshed here instead of once per render() */
  begin(): void {
    this.scene.matrixWorldAutoUpdate = false;
    this.scene.updateMatrixWorld();
    if (this.frame++ % 20 === 0) this.gather();
  }

  /** Stops the per-frame matrix walk through a finished group whose objects never move */
  static freeze(group: THREE.Object3D): void {
    group.updateMatrixWorld(true);
    group.updateMatrixWorld = () => {};
  }

  /** Assigns the layer bit of `pass` to everything it needs, and points the camera at that layer */
  prepare(camera: THREE.Camera, pass: PassId, pixels: number): void {
    let view = this.views.get(camera);
    if (!view) this.views.set(camera, (view = new View()));
    view.set(camera, pass, pixels);
    const b = bit(pass), shadow = pass >= PASS.shadow0;
    const c = this.v;
    for (const e of this.entries.values()) {
      const o = e.o;
      const hints = o.userData as CullHints;
      let on = (!shadow || o.castShadow) && !(pass === PASS.reflection && hints.noMirror) && !(this.held.size && this.held.has(o));
      if (on && !e.loose) {
        const s = o.matrixWorld.getMaxScaleOnAxis();
        c.copy(e.local.center).applyMatrix4(o.matrixWorld);
        const r = e.local.radius * s;
        on = view.sees(c.x, c.y, c.z, r) && (e.card || 2 * e.unit * s >= view.minSize(c.x, c.y, c.z, r) * (e.faint && !shadow ? FAINT_PIXELS / MIN_PIXELS[pass] : 1));
      } else if (on && pass === PASS.reflection) {
        on = e.unit > 2.5; // people, cars and props milling about the viewer never reach the mirror
      } else if (on && shadow) {
        on = e.card || 2 * e.unit >= view.base;
      }
      if (e.cells) {
        if (on) on = !this.cull(e, e.cells, view, pass);
        else for (const x of e.cells.views) if (x.pass === pass) x.mesh.visible = false;
      }
      if (on) o.layers.mask |= b;
      else o.layers.mask &= ~b;
    }
    if (!shadow) camera.layers.mask = 1 | b;
  }

  private gather(): void {
    let n = 0;
    const fresh: THREE.Object3D[] = [];
    this.scene.traverse((o) => {
      if (!(o as THREE.Mesh).isMesh) return;
      n++;
      if (this.entries.has(o) || o.userData.culledView) return;
      this.add(o as THREE.Mesh);
      if (!this.seenObjects.has(o)) fresh.push(o);
      this.seenObjects.add(o);
    });
    if (this.precompile && fresh.length) this.holdBack(fresh);
    if (n !== this.known) {
      this.known = n;
      for (const o of this.entries.keys()) {
        let p: THREE.Object3D | null = o;
        while (p && p !== this.scene) p = p.parent;
        if (!p) this.remove(o);
      }
    }
    if (this.queue.length && !this.working) void this.work();
  }

  private readonly seenObjects = new WeakSet<THREE.Object3D>();

  /** Hides objects with new materials for the moment it takes the driver to link them, instead of freezing the frame */
  private holdBack(objects: THREE.Object3D[]): void {
    const held = objects.filter((o) => this.entries.has(o));
    held.forEach((o) => this.held.add(o));
    const release = () => held.forEach((o) => this.held.delete(o));
    void Promise.race([this.precompile!(objects), new Promise((r) => setTimeout(r, 1500))]).then(release, release);
  }
  private readonly held = new Set<THREE.Object3D>();

  private remove(o: THREE.Object3D): void {
    const e = this.entries.get(o);
    if (e?.cells) this.dropCells(e);
    this.entries.delete(o);
    o.layers.mask = 1;
  }

  private add(o: THREE.Mesh): void {
    const inst = (o as THREE.InstancedMesh).isInstancedMesh ? (o as THREE.InstancedMesh) : null;
    if ((o as THREE.SkinnedMesh).isSkinnedMesh || (o as THREE.BatchedMesh).isBatchedMesh || o.layers.mask !== 1) return;
    if (!inst && !o.frustumCulled) return;
    const g = o.geometry;
    if (!g.attributes.position || g.morphAttributes.position) return;
    if (!g.boundingSphere) g.computeBoundingSphere();
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    const card = Boolean(inst) && (g.index ? g.index.count : g.attributes.position.count) <= 36;
    const faint = card || mats.some((m) => {
      const s = m as THREE.MeshStandardMaterial;
      return !s.isMeshStandardMaterial || s.transparent || s.emissive.r + s.emissive.g + s.emissive.b > 0;
    });
    const e: Entry = { o, local: g.boundingSphere!, unit: g.boundingSphere!.radius, faint, card, loose: Boolean(inst && !o.frustumCulled), cells: null };
    if (inst && !e.loose) {
      if (!inst.boundingSphere) inst.computeBoundingSphere();
      e.local = inst.boundingSphere!;
      e.unit *= this.maxScale(inst);
    }
    o.layers.mask = ALL;
    this.entries.set(o, e);
    if (inst ? !e.loose : true) this.queue.push(o);
  }

  private maxScale(m: THREE.InstancedMesh): number {
    let s = 0;
    const a = m.instanceMatrix.array;
    for (let i = 0; i < m.count; i++) {
      const k = i * 16;
      for (let c = 0; c < 12; c += 4) s = Math.max(s, a[k + c] ** 2 + a[k + c + 1] ** 2 + a[k + c + 2] ** 2);
    }
    return Math.sqrt(s);
  }

  /** Splits meshes in short slices so that streaming in content never costs a frame */
  private async work(): Promise<void> {
    this.working = true;
    let t = performance.now();
    while (this.queue.length && !this.disposed) {
      const o = this.queue.shift()!;
      const e = this.entries.get(o);
      if (!e) continue;
      if ((o as THREE.InstancedMesh).isInstancedMesh) this.buildCells(e);
      else this.attachClusters(o);
      if (performance.now() - t > 6) {
        await nextTask();
        t = performance.now();
      }
    }
    this.working = false;
  }

  /** Splits everything gathered so far right now (behind the loading screen) */
  flush(): void {
    this.gather();
    for (const o of this.queue.splice(0)) {
      const e = this.entries.get(o);
      if (!e) continue;
      if ((o as THREE.InstancedMesh).isInstancedMesh) this.buildCells(e);
      else this.attachClusters(o);
    }
  }

  // --------------------------------------------------------------------------- merged meshes

  private attachClusters(o: THREE.Mesh): void {
    const g = o.geometry;
    let cl = this.clusters.get(g);
    if (cl === undefined) this.clusters.set(g, (cl = this.buildClusters(g, Boolean((o.material as THREE.Material).polygonOffset))));
    if (!cl || Array.isArray(o.material)) return;
    if (o.onBeforeRender !== THREE.Object3D.prototype.onBeforeRender || o.onBeforeShadow !== THREE.Object3D.prototype.onBeforeShadow) return;
    const c = cl;
    const select = (camera: THREE.Camera, front: number, faint: boolean) => {
      const view = this.views.get(camera);
      if (!view || g.index?.count !== c.tierEnd[c.tierEnd.length - 1]) return;
      this.select(c, o, view, front, faint);
      this.active = true;
    };
    const faint = this.entries.get(o)!.faint;
    o.onBeforeRender = (_r, _s, camera) => select(camera, drawOrder(o.material as THREE.Material), faint);
    o.onBeforeShadow = (_r, _o, _c, shadowCamera) => select(shadowCamera, 0, false);
    o.onAfterRender = o.onAfterShadow = () => {
      this.active = false;
    };
  }

  private select(c: Clusters, o: THREE.Mesh, view: View, order: number, faint: boolean): void {
    const w = o.matrixWorld.elements;
    const s = o.matrixWorld.getMaxScaleOnAxis();
    const list = this.order;
    const T = TIERS.length;
    const k = (faint ? FAINT_PIXELS / MIN_PIXELS[PASS.main] : 1) / s;
    let n = 0;
    const ng = c.groupStart.length - 1;
    for (let j = 0; j < ng; j++) {
      if (ng > 1) {
        const q = c.groupSphere, lx = q[j * 4], ly = q[j * 4 + 1], lz = q[j * 4 + 2];
        if (!view.sees(w[0] * lx + w[4] * ly + w[8] * lz + w[12], w[1] * lx + w[5] * ly + w[9] * lz + w[13], w[2] * lx + w[6] * ly + w[10] * lz + w[14], q[j * 4 + 3] * s)) continue;
      }
      for (let i = c.groupStart[j]; i < c.groupStart[j + 1]; i++) {
      const lx = c.sphere[i * 4], ly = c.sphere[i * 4 + 1], lz = c.sphere[i * 4 + 2], r = c.sphere[i * 4 + 3] * s;
      const x = w[0] * lx + w[4] * ly + w[8] * lz + w[12], y = w[1] * lx + w[5] * ly + w[9] * lz + w[13], z = w[2] * lx + w[6] * ly + w[10] * lz + w[14];
      if (!view.sees(x, y, z, r)) continue;
      const min = view.minSize(x, y, z, r) * k;
      let t = T - 1;
      while (t > 0 && TIERS[t - 1] <= min) t--; // the tier below TIERS[t-1] holds only smaller parts
      const a = c.start[i], b = c.tierEnd[i * T + t];
      if (b === a) continue;
      const e = (list[n] ??= { d: 0, c: 0, o: 0 });
      e.d = order ? order * ((x - view.eye.x) ** 2 + (y - view.eye.y) ** 2 + (z - view.eye.z) ** 2) : 0;
      e.c = b - a;
      e.o = a;
      n++;
    }
    }
    if (order && n > 1) {
      const far = list.splice(n);
      list.sort((p, q) => p.d - q.d);
      for (const e of far) list.push(e);
    }
    if (n > this.counts.length) {
      this.counts = new Int32Array(n * 2);
      this.offsets = new Int32Array(n * 2);
    }
    let m = 0;
    for (let i = 0; i < n; i++) {
      const e = list[i];
      if (m && this.offsets[m - 1] + this.counts[m - 1] * c.bytes === e.o * c.bytes) this.counts[m - 1] += e.c;
      else {
        this.counts[m] = e.c;
        this.offsets[m++] = e.o * c.bytes;
      }
    }
    this.ranges = m;
  }

  /**
   * Reorders the index buffer by map cell, then by size of the connected part each triangle belongs to.
   * `layered` surfaces (road decals) rely on their draw order, so they are only split by cell.
   */
  private buildClusters(g: THREE.BufferGeometry, layered: boolean): Clusters | null {
    const p = g.attributes.position as THREE.BufferAttribute;
    const count = g.index ? g.index.count : p.count;
    if ((count / 3 < CLUSTER_MIN_TRIS && g.boundingSphere!.radius < 700) || g.boundingSphere!.radius < CLUSTER_CELL * 0.6 || g.groups.length > 1) return null;
    if (g.drawRange.start !== 0 || g.drawRange.count !== Infinity || (g as THREE.InstancedBufferGeometry).isInstancedBufferGeometry) return null;
    const nv = p.count, nt = Math.floor(count / 3);
    const px = new Float32Array(nv * 3);
    if ((p as unknown as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute || p.normalized || !(p.array instanceof Float32Array)) for (let i = 0; i < nv; i++) px.set([p.getX(i), p.getY(i), p.getZ(i)], i * 3);
    else px.set(p.array.subarray(0, nv * 3));
    const src = new Uint32Array(count);
    if (g.index) src.set(g.index.array as ArrayLike<number> & Uint32Array);
    else for (let i = 0; i < count; i++) src[i] = i;

    // Connected parts: corners at the same place belong together even when their normals or UVs differ
    const weld = weldPositions(px, nv);
    const root = new Uint32Array(nv);
    for (let i = 0; i < nv; i++) root[i] = i;
    const find = (i: number): number => {
      while (root[i] !== i) i = root[i] = root[root[i]];
      return i;
    };
    for (let i = 0; i < count; i += 3) {
      const a = find(weld[src[i]]);
      root[find(weld[src[i + 1]])] = a;
      root[find(weld[src[i + 2]])] = a;
    }
    const box = new Float32Array(nv * 6);
    for (let i = 0; i < nv; i++) for (let k = 0; k < 3; k++) {
      box[i * 6 + k] = Infinity;
      box[i * 6 + 3 + k] = -Infinity;
    }
    for (let i = 0; i < nv; i++) {
      const r = find(weld[i]) * 6;
      for (let k = 0; k < 3; k++) {
        const v = px[i * 3 + k];
        if (v < box[r + k]) box[r + k] = v;
        if (v > box[r + 3 + k]) box[r + 3 + k] = v;
      }
    }
    const T = TIERS.length;
    const cells = new Map<number, number>();
    const cellOf = new Uint32Array(nt), tierOf = new Uint8Array(nt);
    for (let t = 0; t < nt; t++) {
      const a = src[t * 3], b = src[t * 3 + 1], c = src[t * 3 + 2];
      const r = find(weld[a]) * 6;
      const d = Math.hypot(box[r + 3] - box[r], box[r + 4] - box[r + 1], box[r + 5] - box[r + 2]);
      // Small parts stay whole, long ones (roads, terrain) are cut along the grid
      const small = d < CLUSTER_CELL * 0.5;
      const x = small ? (box[r] + box[r + 3]) / 2 : (px[a * 3] + px[b * 3] + px[c * 3]) / 3;
      const z = small ? (box[r + 2] + box[r + 5]) / 2 : (px[a * 3 + 2] + px[b * 3 + 2] + px[c * 3 + 2]) / 3;
      const key = (Math.floor(x / CLUSTER_CELL) + 5000) * 10000 + Math.floor(z / CLUSTER_CELL) + 5000;
      let i = cells.get(key);
      if (i === undefined) cells.set(key, (i = cells.size));
      cellOf[t] = i;
      let k = 0;
      while (!layered && d < TIERS[k]) k++;
      tierOf[t] = k;
    }
    const n = cells.size;
    if (n < 2) return null;
    const keys = [...cells.keys()].map((key) => {
      const cx = Math.floor(key / 10000), cz = key % 10000;
      return { id: cells.get(key)!, group: Math.floor(cx / GROUP_CELLS) * 10000 + Math.floor(cz / GROUP_CELLS) };
    });
    keys.sort((a, b) => a.group - b.group || a.id - b.id);
    const slot = new Uint32Array(n), groupStart: number[] = [];
    keys.forEach((e, i) => {
      slot[e.id] = i;
      if (!i || keys[i - 1].group !== e.group) groupStart.push(i);
    });
    groupStart.push(n);
    for (let t = 0; t < nt; t++) cellOf[t] = slot[cellOf[t]];
    const tierCount = new Uint32Array(n * T);
    for (let t = 0; t < nt; t++) tierCount[cellOf[t] * T + tierOf[t]] += 3;
    const start = new Uint32Array(n), tierEnd = new Uint32Array(n * T), at = new Uint32Array(n * T);
    for (let i = 0, sum = 0; i < n * T; i++) {
      if (i % T === 0) start[i / T] = sum;
      at[i] = sum;
      sum += tierCount[i];
      tierEnd[i] = sum;
    }
    const out = nv > 65535 ? new Uint32Array(nt * 3) : new Uint16Array(nt * 3);
    const bb = new Float32Array(n * 6);
    for (let i = 0; i < n; i++) bb.set([Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity], i * 6);
    for (let t = 0; t < nt; t++) {
      const i = cellOf[t], w = i * T + tierOf[t];
      for (let k = 0; k < 3; k++) {
        const v = src[t * 3 + k];
        out[at[w]++] = v;
        for (let q = 0; q < 3; q++) {
          const x = px[v * 3 + q];
          if (x < bb[i * 6 + q]) bb[i * 6 + q] = x;
          if (x > bb[i * 6 + 3 + q]) bb[i * 6 + 3 + q] = x;
        }
      }
    }
    const sphere = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      const b = i * 6;
      sphere.set([(bb[b] + bb[b + 3]) / 2, (bb[b + 1] + bb[b + 4]) / 2, (bb[b + 2] + bb[b + 5]) / 2, Math.hypot(bb[b + 3] - bb[b], bb[b + 4] - bb[b + 1], bb[b + 5] - bb[b + 2]) / 2], i * 4);
    }
    const ng = groupStart.length - 1, groupSphere = new Float32Array(ng * 4);
    for (let j = 0; j < ng; j++) {
      const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
      for (let i = groupStart[j]; i < groupStart[j + 1]; i++) for (let q = 0; q < 3; q++) {
        b[q] = Math.min(b[q], bb[i * 6 + q]);
        b[q + 3] = Math.max(b[q + 3], bb[i * 6 + 3 + q]);
      }
      groupSphere.set([(b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2, Math.hypot(b[3] - b[0], b[4] - b[1], b[5] - b[2]) / 2], j * 4);
    }
    const made = { n, sphere, start, tierEnd, groupSphere, groupStart: Uint32Array.from(groupStart) };
    if (g.index && g.index.count === out.length && !g.index.normalized) {
      g.index.array.set(out); // same buffer, so nothing is reallocated on the GPU
      g.index.needsUpdate = true;
      return { ...made, bytes: g.index.array.BYTES_PER_ELEMENT };
    }
    g.setIndex(new THREE.BufferAttribute(out, 1));
    return { ...made, bytes: out.BYTES_PER_ELEMENT };
  }

  // --------------------------------------------------------------------------- static instances

  private buildCells(e: Entry): void {
    const m = e.o as THREE.InstancedMesh;
    const g = m.geometry;
    const tris = (g.index ? g.index.count : g.attributes.position.count) / 3;
    if (m.count < 24 || (tris * m.count < 4000 && !m.userData.lod) || e.local.radius < INSTANCE_CELL * 1.5 || m.morphTexture || m.instanceMatrix.usage !== THREE.StaticDrawUsage) return;
    const own = Object.entries(g.attributes).filter(([, a]) => (a as THREE.InstancedBufferAttribute).isInstancedBufferAttribute) as [string, THREE.InstancedBufferAttribute][];
    if (own.length && !m.userData.lod) return;
    const n = m.count, src = m.instanceMatrix.array;
    const cells = new Map<number, number[]>();
    for (let i = 0; i < n; i++) {
      const key = (Math.floor(src[i * 16 + 12] / INSTANCE_CELL) + 5000) * 10000 + Math.floor(src[i * 16 + 14] / INSTANCE_CELL) + 5000;
      const l = cells.get(key);
      if (l) l.push(i);
      else cells.set(key, [i]);
    }
    const sphere = new Float32Array(cells.size * 4), first = new Uint32Array(cells.size + 1);
    const matrices = new Float32Array(n * 16), colors = m.instanceColor ? new Float32Array(n * 3) : null;
    const extras = own.map(([name, a]) => ({ name, size: a.itemSize, data: new Float32Array(n * a.itemSize) }));
    const c = g.boundingSphere!.center;
    const box = new THREE.Box3(), p = new THREE.Vector3(), mat = new THREE.Matrix4();
    let at = 0, k = 0;
    for (const l of cells.values()) {
      box.makeEmpty();
      first[k] = at;
      for (const i of l) {
        mat.fromArray(src, i * 16).toArray(matrices, at * 16);
        if (colors) colors.set((m.instanceColor!.array as Float32Array).subarray(i * 3, i * 3 + 3), at * 3);
        own.forEach(([, a], x) => {
          const k = a.itemSize;
          for (let q = 0; q < k; q++) extras[x].data[at * k + q] = a.array[i * k + q];
        });
        box.expandByPoint(p.copy(c).applyMatrix4(mat));
        at++;
      }
      box.getCenter(p);
      sphere.set([p.x, p.y, p.z, box.getSize(new THREE.Vector3()).length() / 2 + e.unit + (e.card ? 12 : 0)], k++ * 4);
    }
    first[k] = at;
    const old = e.cells;
    if (old) this.dropCells(e);
    e.cells = { source: m, version: m.instanceMatrix.version, count: n, rebuilds: (old?.rebuilds ?? 0) + 1, sphere, first, matrices, colors, unit: e.unit, extras, views: [] };
  }

  private dropCells(e: Entry): void {
    for (const v of e.cells!.views) {
      v.mesh.removeFromParent();
      this.release(v.mesh, e.cells!);
    }
    e.cells = null;
  }

  private release(mesh: THREE.InstancedMesh, c: InstanceCells): void {
    mesh.dispose();
    if (c.extras.length) mesh.geometry.dispose();
  }

  /** Gives a view room for `count` instances; buffers only ever grow */
  private reserve(v: CellView, c: InstanceCells, count: number): void {
    if (count <= v.capacity) return;
    if (v.capacity) this.release(v.mesh, c);
    v.capacity = Math.min(c.count, Math.max(count, Math.ceil(v.capacity * 1.5), 64));
    const attr = (size: number) => new THREE.InstancedBufferAttribute(new Float32Array(v.capacity * size), size).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedBufferAttribute;
    v.mesh.instanceMatrix = attr(16);
    if (c.colors) v.mesh.instanceColor = attr(3);
    if (!c.extras.length) return;
    const src = v.mesh.geometry, g = new THREE.BufferGeometry();
    for (const [k, a] of Object.entries(src.attributes)) g.setAttribute(k, a);
    for (const x of c.extras) g.setAttribute(x.name, attr(x.size));
    g.setIndex(src.index);
    g.boundingSphere = src.boundingSphere;
    v.mesh.geometry = g;
  }

  /** Fills this pass's private copies with the instances it can see. Returns false when the original must be drawn. */
  private cull(e: Entry, c: InstanceCells, view: View, pass: PassId): boolean {
    const src = c.source, hints = src.userData as CullHints, lod = hints.lod;
    if (src.instanceMatrix.version !== c.version || src.count !== c.count) {
      // Not static after all: rebuild a few times, then leave it alone
      if (c.rebuilds > 3) this.dropCells(e);
      else this.buildCells(e);
      return false;
    }
    const eye = view.eye;
    let whole = pass === PASS.shadow2;
    if (lod && !whole && pass <= PASS.reflection) {
      // Far chunks are drawn as they are: static buffers, nothing to upload while the camera turns
      const b = e.local;
      whole = Math.hypot(b.center.x - eye.x, b.center.y - eye.y, b.center.z - eye.z) - b.radius > lod.range;
    }
    if (whole) {
      for (const v of c.views) if (v.pass === pass) v.mesh.visible = false;
      if (pass !== PASS.reflection || !hints.mirrorRange) return false;
      const b = e.local;
      return Math.hypot(b.center.x - eye.x, b.center.z - eye.z) - b.radius > hints.mirrorRange;
    }
    const w = src.matrixWorld.elements, s = src.matrixWorld.getMaxScaleOnAxis();
    const faint = e.faint && pass < PASS.shadow0 ? FAINT_PIXELS / MIN_PIXELS[pass] : 1;
    const reach = pass === PASS.reflection ? hints.mirrorRange ?? Infinity : Infinity;
    const n = c.first.length - 1;
    const near = this.seenNear, far = this.seenFar;
    near.length = far.length = 0;
    let keyNear = 7, keyFar = 7;
    for (let i = 0; i < n; i++) {
      const lx = c.sphere[i * 4], ly = c.sphere[i * 4 + 1], lz = c.sphere[i * 4 + 2], r = c.sphere[i * 4 + 3] * s;
      const x = w[0] * lx + w[4] * ly + w[8] * lz + w[12], y = w[1] * lx + w[5] * ly + w[9] * lz + w[13], z = w[2] * lx + w[6] * ly + w[10] * lz + w[14];
      if (!view.sees(x, y, z, r) || (!e.card && 2 * c.unit * s < view.minSize(x, y, z, r) * faint)) continue;
      const d = lod || reach < Infinity ? Math.hypot(x - eye.x, y - eye.y, z - eye.z) - r : 0;
      if (d > reach) continue;
      if (lod && (pass === PASS.main ? d < lod.range : pass === PASS.shadow0)) {
        near.push(i);
        keyNear = (Math.imul(keyNear, 31) + i + 1) | 0;
      } else {
        far.push(i);
        keyFar = (Math.imul(keyFar, 31) + i + 1) | 0;
      }
    }
    if (lod) this.fill(c, pass, true, near, keyNear);
    this.fill(c, pass, false, far, keyFar);
    return true;
  }
  private readonly seenNear: number[] = [];
  private readonly seenFar: number[] = [];

  private fill(c: InstanceCells, pass: PassId, near: boolean, seen: number[], key: number): void {
    const src = c.source, lod = near ? (src.userData as CullHints).lod : undefined;
    let v = c.views.find((x) => x.pass === pass && x.near === near);
    if (!v) {
      if (!seen.length) return;
      const mesh = new THREE.InstancedMesh(lod?.geometry ?? src.geometry, src.material, 0);
      mesh.frustumCulled = false;
      mesh.matrixAutoUpdate = false;
      mesh.name = src.name;
      mesh.userData.culledView = true;
      mesh.layers.mask = bit(pass);
      v = { pass, near, mesh, key: -1, capacity: 0 };
      c.views.push(v);
      src.add(mesh);
      mesh.updateMatrixWorld(true);
    }
    const mesh = v.mesh;
    mesh.material = lod?.material ?? src.material;
    mesh.castShadow = src.castShadow;
    mesh.receiveShadow = src.receiveShadow;
    mesh.renderOrder = src.renderOrder;
    mesh.customDepthMaterial = src.customDepthMaterial;
    if (key !== v.key) {
      v.key = key;
      let count = 0;
      for (const i of seen) count += c.first[i + 1] - c.first[i];
      this.reserve(v, c, count);
      const parts: [THREE.InstancedBufferAttribute, Float32Array, number][] = [[mesh.instanceMatrix, c.matrices, 16]];
      if (c.colors) parts.push([mesh.instanceColor!, c.colors, 3]);
      for (const x of c.extras) parts.push([mesh.geometry.attributes[x.name] as THREE.InstancedBufferAttribute, x.data, x.size]);
      for (const [attr, data, size] of parts) {
        let at = 0;
        for (const i of seen) {
          attr.array.set(data.subarray(c.first[i] * size, c.first[i + 1] * size), at);
          at += (c.first[i + 1] - c.first[i]) * size;
        }
        attr.clearUpdateRanges();
        attr.addUpdateRange(0, at);
        attr.needsUpdate = true;
      }
      mesh.count = count;
    }
    mesh.visible = mesh.count > 0;
  }

  getStats(): Record<string, number> {
    let cells = 0, clustered = 0;
    for (const e of this.entries.values()) {
      if (e.cells) cells++;
      else if (this.clusters.get(e.o.geometry)) clustered++;
    }
    return { managed: this.entries.size, instanced: cells, clustered };
  }

  dispose(): void {
    this.disposed = true;
    for (const e of [...this.entries.values()]) this.remove(e.o);
    this.queue = [];
  }
}

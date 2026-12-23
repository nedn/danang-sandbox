import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** SceneCuller cuts merged meshes back into small clusters, so merging city-wide costs no culling */
const CELL = 1e6;

/**
 * Collapses the hundreds of small hand-placed landmark meshes into one mesh per material and area.
 * `exercise` runs the animation code: anything whose transform or visibility changes is left alone.
 */
export function mergeStaticMeshes(root: THREE.Group, sources: THREE.Object3D[], exercise: (step: number) => void): number {
  root.updateMatrixWorld(true);
  const shown = (o: THREE.Object3D | null): boolean => !o || (o.visible && shown(o.parent));
  const cand = new Map<THREE.Mesh, THREE.Matrix4>();
  for (const s of sources) s.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || (m as unknown as THREE.InstancedMesh).isInstancedMesh || Array.isArray(m.material) || m.children.length || !shown(m)) return;
    if (m.material.transparent || m.customDepthMaterial || Object.keys(m.geometry.attributes).some((k) => !['position', 'normal', 'uv', 'color'].includes(k))) return;
    cand.set(m, m.matrixWorld.clone());
  });
  for (let i = 0; i < 24; i++) {
    exercise(i);
    root.updateMatrixWorld(true);
    for (const [m, before] of cand) if (!shown(m) || !m.matrixWorld.equals(before)) cand.delete(m);
  }

  const groups = new Map<string, { list: THREE.BufferGeometry[]; src: THREE.Mesh[] }>();
  const c = new THREE.Vector3();
  for (const [m, mw] of cand) {
    const mat = m.material as THREE.Material;
    const g = m.geometry.index && !m.geometry.attributes.normal ? m.geometry.toNonIndexed() : m.geometry.clone();
    if (!g.attributes.normal) g.computeVertexNormals(); // unindexed, so flat
    const n = g.attributes.position.count;
    if (!g.index) g.setIndex(Array.from({ length: n }, (_, i) => i));
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
    if (mat.vertexColors) {
      if (!g.attributes.color) continue;
    } else g.deleteAttribute('color');
    g.morphAttributes = {};
    g.applyMatrix4(mw);
    if (mw.determinant() < 0) {
      const ix = g.index!;
      for (let i = 0; i < ix.count; i += 3) {
        const t = ix.getX(i);
        ix.setX(i, ix.getX(i + 1));
        ix.setX(i + 1, t);
      }
    }
    g.computeBoundingSphere();
    c.copy(g.boundingSphere!.center);
    const key = [mat.uuid, m.castShadow, m.receiveShadow, m.renderOrder, Math.round(c.x / CELL), Math.round(c.z / CELL)].join('|');
    const e = groups.get(key) ?? { list: [], src: [] };
    e.list.push(g);
    e.src.push(m);
    groups.set(key, e);
  }
  let removed = 0;
  for (const { list, src } of groups.values()) {
    if (list.length < 2) continue;
    const geo = mergeGeometries(list);
    if (!geo) continue;
    const mesh = new THREE.Mesh(geo, src[0].material);
    mesh.castShadow = src[0].castShadow;
    mesh.receiveShadow = src[0].receiveShadow;
    mesh.renderOrder = src[0].renderOrder;
    mesh.name = 'MergedLandmarks';
    mesh.matrixAutoUpdate = false;
    root.add(mesh);
    src.forEach((m) => m.removeFromParent());
    removed += src.length - 1;
  }
  return removed;
}

/** Joins the map chunks of a finished static group into one mesh per material and shadow role */
export function mergeChunks(group: THREE.Group): number {
  group.updateMatrixWorld(true);
  const sets = new Map<string, THREE.Mesh[]>();
  for (const o of group.children) {
    const m = o as THREE.Mesh;
    if (!m.isMesh || (m as unknown as THREE.InstancedMesh).isInstancedMesh || Array.isArray(m.material) || !m.visible || m.children.length || !m.frustumCulled || m.userData.keepSeparate) continue;
    const g = m.geometry;
    m.updateMatrix();
    if (!g.index || g.groups.length || m.customDepthMaterial || Object.keys(g.morphAttributes).length || g.drawRange.count !== Infinity || !m.matrix.equals(IDENTITY)) continue;
    const layout = Object.keys(g.attributes).sort().map((k) => {
      const a = g.attributes[k];
      return `${k}:${a.itemSize}:${a.normalized}:${a.array.constructor.name}`;
    });
    const key = [m.material.uuid, m.castShadow, m.receiveShadow, m.renderOrder, Boolean(m.userData.noMirror), ...layout].join('|');
    const l = sets.get(key);
    if (l) l.push(m);
    else sets.set(key, [m]);
  }
  let removed = 0;
  for (const list of sets.values()) {
    if (list.length < 2) continue;
    const geo = mergeGeometries(list.map((m) => m.geometry));
    if (!geo) continue;
    const mesh = new THREE.Mesh(geo, list[0].material);
    mesh.castShadow = list[0].castShadow;
    mesh.receiveShadow = list[0].receiveShadow;
    mesh.renderOrder = list[0].renderOrder;
    mesh.name = list[0].name;
    Object.assign(mesh.userData, list[0].userData);
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
    for (const m of list) {
      m.removeFromParent();
      m.geometry.dispose();
    }
    removed += list.length - 1;
  }
  return removed;
}
const IDENTITY = new THREE.Matrix4();

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const CELL = 700;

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
    let g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
    if (!g.attributes.normal) g.computeVertexNormals();
    const n = g.attributes.position.count;
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
    if (mat.vertexColors) {
      if (!g.attributes.color) continue;
    } else g.deleteAttribute('color');
    g.morphAttributes = {};
    g.applyMatrix4(mw);
    if (mw.determinant() < 0) {
      for (const a of Object.values(g.attributes) as THREE.BufferAttribute[]) for (let i = 0; i < n; i += 3) for (let k = 0; k < a.itemSize; k++) {
        const t = a.getComponent(i, k);
        a.setComponent(i, k, a.getComponent(i + 1, k));
        a.setComponent(i + 1, k, t);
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

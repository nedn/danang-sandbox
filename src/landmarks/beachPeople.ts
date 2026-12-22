import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { instantiateModel, MODEL_MANIFEST } from '../render/gltfAssets';

/**
 * Turns the existing rigged Quaternius characters into still beachgoers: the skeleton is posed once, the skinned
 * vertices are baked, and material colours become vertex colours, so a whole crowd shares one material.
 */
export type BeachPose = 'stand' | 'wave' | 'recline' | 'sit' | 'treadWater' | 'swim' | 'walk';

type Rot = [bone: string, axis: 'x' | 'y' | 'z', angle: number];

/** World-axis turns applied in order; characters face +Z with arms brought down from the bind pose first */
const POSES: Record<BeachPose, { rots: Rot[]; tilt?: number; roll?: number }> = {
  stand: { rots: [['UpperLegL', 'x', -0.1], ['LowerLegL', 'x', 0.14], ['UpperArmL', 'x', -0.25], ['LowerArmL', 'x', -0.9], ['UpperArmR', 'x', 0.08], ['Head', 'y', 0.35]] },
  wave: { rots: [['UpperArmR', 'z', -2.45], ['LowerArmR', 'z', -0.35], ['UpperArmL', 'x', 0.12], ['UpperLegR', 'x', -0.08], ['Head', 'y', -0.2]] },
  walk: { rots: [['UpperLegL', 'x', -0.48], ['LowerLegL', 'x', 0.18], ['UpperLegR', 'x', 0.36], ['LowerLegR', 'x', 0.42], ['UpperArmL', 'x', 0.42], ['LowerArmL', 'x', -0.3], ['UpperArmR', 'x', -0.45], ['LowerArmR', 'x', -0.4]] },
  recline: { rots: [['UpperLegL', 'x', -0.98], ['UpperLegR', 'x', -1.32], ['LowerLegR', 'x', 0.75], ['UpperArmL', 'x', -0.12], ['LowerArmL', 'x', -0.75], ['UpperArmR', 'x', -0.35], ['LowerArmR', 'x', -1.1], ['Head', 'x', 0.25]], tilt: -0.72 },
  sit: { rots: [['UpperLegL', 'x', -1.75], ['LowerLegL', 'x', 1.25], ['UpperLegR', 'x', -1.62], ['LowerLegR', 'x', 0.95], ['Torso', 'x', 0.18], ['UpperArmL', 'x', -0.75], ['LowerArmL', 'x', -0.5], ['UpperArmR', 'x', 0.42], ['Head', 'y', 0.4]], tilt: -0.1 },
  treadWater: { rots: [['UpperArmL', 'z', 1.2], ['LowerArmL', 'x', -0.8], ['UpperArmR', 'z', -1.2], ['LowerArmR', 'x', -0.8], ['UpperLegL', 'x', -0.7], ['LowerLegL', 'x', 0.9], ['UpperLegR', 'x', 0.1], ['LowerLegR', 'x', 0.6]], tilt: 0.12 },
  swim: { rots: [['UpperArmL', 'x', -2.85], ['UpperArmR', 'x', 0.5], ['LowerArmR', 'x', -0.5], ['UpperLegL', 'x', -0.22], ['UpperLegR', 'x', 0.24], ['LowerLegR', 'x', 0.3], ['Head', 'x', -0.5], ['Head', 'y', 0.5]], tilt: 1.42, roll: 0.25 },
};

const AXES = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) };

function turn(bone: THREE.Object3D, axis: 'x' | 'y' | 'z', angle: number): void {
  const p = bone.parent!.getWorldQuaternion(new THREE.Quaternion());
  const r = new THREE.Quaternion().setFromAxisAngle(AXES[axis], angle);
  bone.quaternion.premultiply(p.clone().invert().multiply(r).multiply(p));
  bone.updateMatrixWorld(true);
}

export type Person = 'menBeach' | 'menCasual' | 'womenCasual';

export async function bakePerson(who: Person, pose: BeachPose, height: number, tint?: (c: THREE.Color, name: string) => void): Promise<THREE.BufferGeometry> {
  const inst = await instantiateModel(MODEL_MANIFEST[who].url, { targetHeight: height, groundY: 0, skinned: true });
  const root = new THREE.Group();
  root.add(inst.group);
  root.updateMatrixWorld(true);
  const p = POSES[pose];
  const rest: Rot[] = [['UpperArmL', 'z', -1.32], ['UpperArmR', 'z', 1.32]];
  for (const [b, a, r] of [...rest, ...p.rots]) {
    const bone = inst.group.getObjectByName(b);
    if (bone) turn(bone, a, r);
  }
  root.rotation.set(p.tilt ?? 0, 0, p.roll ?? 0, 'XZY');
  root.updateMatrixWorld(true);

  const geos: THREE.BufferGeometry[] = [];
  const v = new THREE.Vector3(), col = new THREE.Color();
  root.traverse((o) => {
    const m = o as THREE.SkinnedMesh;
    if (!m.isMesh || !m.visible) return;
    m.skeleton?.update();
    const src = m.geometry, n = src.attributes.position.count;
    const pos = new Float32Array(n * 3), cols = new Float32Array(n * 3);
    const mat = m.material as THREE.MeshStandardMaterial;
    col.copy(mat.color);
    tint?.(col, mat.name);
    for (let i = 0; i < n; i++) {
      m.getVertexPosition(i, v).applyMatrix4(m.matrixWorld);
      v.toArray(pos, i * 3);
      col.toArray(cols, i * 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    if (src.index) g.setIndex(Array.from(src.index.array));
    g.computeVertexNormals();
    geos.push(g.index ? g.toNonIndexed() : g);
  });
  const out = mergeGeometries(geos, false)!;
  // Upright poses keep the feet on the ground; lying ones rest on their lowest point
  out.computeBoundingBox();
  out.translate(0, -out.boundingBox!.min.y, 0);
  out.computeBoundingSphere();
  return out;
}

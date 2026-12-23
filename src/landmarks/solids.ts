import * as THREE from 'three';
import type { WorldQuery } from '../core/types';

const v = new THREE.Vector3();

function add(world: WorldQuery, g: THREE.Object3D, local: [number, number][], y0: number, y1: number, thin: boolean): void {
  g.updateWorldMatrix(true, false);
  const ring = local.map(([x, z]): [number, number] => {
    g.localToWorld(v.set(x, 0, z));
    return [v.x, v.z];
  });
  world.addSolid({ ring, base: g.localToWorld(v.set(0, y0, 0)).y, top: g.localToWorld(v.set(0, y1, 0)).y, thin });
}

/** Makes an outline in the group's local space solid */
export function solidRing(world: WorldQuery, g: THREE.Object3D, ring: [number, number][], y0: number, y1: number, thin = false): void {
  add(world, g, ring, y0, y1, thin);
}

/** Makes a box in the group's local space solid */
export function solidBox(world: WorldQuery, g: THREE.Object3D, cx: number, cz: number, w: number, d: number, y0: number, y1: number, thin = false): void {
  const a = w / 2, b = d / 2;
  add(world, g, [[cx - a, cz - b], [cx + a, cz - b], [cx + a, cz + b], [cx - a, cz + b]], y0, y1, thin);
}

/** Makes an upright cylinder in the group's local space solid */
export function solidRound(world: WorldQuery, g: THREE.Object3D, cx: number, cz: number, r: number, y0: number, y1: number, thin = false): void {
  const n = r > 8 ? 24 : 10;
  add(world, g, Array.from({ length: n }, (_, i): [number, number] => [cx + Math.cos((i / n) * Math.PI * 2) * r, cz + Math.sin((i / n) * Math.PI * 2) * r]), y0, y1, thin);
}

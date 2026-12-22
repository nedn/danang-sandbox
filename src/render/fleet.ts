import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { loadGLTF } from './gltfAssets';

/**
 * One draw call per vehicle: colour, roughness, metalness and surface kind live on the vertices, so a car, scooter or
 * boat needs no material splits. `aCol` is square-root encoded linear colour, `aSurf` = (roughness, metalness, kind / 8, textured).
 */
export const SURF = { plain: 0, paint: 1, head: 2, tail: 3, glass: 4, neon: 5, lamp: 6 } as const;
export type Surf = (typeof SURF)[keyof typeof SURF];

export interface FleetUniforms {
  uHead: { value: number };
  uTail: { value: number };
  uNeon: { value: number };
  uPaint: { value: THREE.Color };
}

export function createFleetMaterial(opts: { map?: THREE.Texture | null; paint?: THREE.ColorRepresentation; clearcoat?: boolean } = {}): {
  mat: THREE.MeshStandardMaterial;
  uniforms: FleetUniforms;
} {
  const uniforms: FleetUniforms = {
    uHead: { value: 0 },
    uTail: { value: 0 },
    uNeon: { value: 0 },
    uPaint: { value: new THREE.Color(opts.paint ?? 0xffffff) },
  };
  const mat = opts.clearcoat
    ? new THREE.MeshPhysicalMaterial({ clearcoat: 1, clearcoatRoughness: 0.05 })
    : new THREE.MeshStandardMaterial();
  if (opts.map) mat.map = opts.map;
  mat.customProgramCacheKey = () => `fleet-${opts.map ? 't' : ''}${opts.clearcoat ? 'c' : ''}`;
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aCol; attribute vec4 aSurf; varying vec3 vCol; varying vec4 vSurf; varying vec3 vTint;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vCol = aCol.rgb * aCol.rgb; vSurf = vec4(aSurf.xy, aSurf.z * 8.0, aSurf.w); vTint = vec3(1.0);
        #ifdef USE_INSTANCING_COLOR
          vTint = instanceColor;
        #endif`
      )
      .replace('#include <color_vertex>', '');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vCol; varying vec4 vSurf; varying vec3 vTint; uniform vec3 uPaint; uniform float uHead, uTail, uNeon;')
      .replace('#include <map_fragment>', '')
      .replace(
        '#include <color_fragment>',
        `float kd = floor(vSurf.z + 0.5); vec3 fE = vec3(0.0); diffuseColor.rgb = vCol;
        #ifdef USE_MAP
          diffuseColor.rgb *= mix(vec3(1.0), texture2D(map, vMapUv).rgb, step(0.5, vSurf.w));
        #endif
        if (kd == 1.0) diffuseColor.rgb *= uPaint * vTint;
        else if (kd == 2.0) fE = vec3(1.0, 0.9, 0.74) * uHead;
        else if (kd == 3.0) fE = vec3(1.0, 0.03, 0.015) * uTail;
        else if (kd == 5.0) { diffuseColor.rgb *= vTint; fE = vTint * uNeon; }
        else if (kd == 6.0) fE = vec3(1.0, 0.66, 0.3) * uNeon * (vCol.r < 0.1 ? 0.2 : 1.0); // dark lamps = lit windows`
      )
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = max(0.04, vSurf.x);')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vSurf.y;')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += fE;');
    if (opts.clearcoat)
      sh.fragmentShader = sh.fragmentShader.replace(
        '#include <lights_physical_fragment>',
        '#include <lights_physical_fragment>\nmaterial.clearcoat *= kd == 1.0 || kd == 4.0 ? 1.0 : 0.0;'
      );
  };
  return { mat, uniforms };
}

/** Float copy of a (possibly quantised / interleaved) attribute */
export function floatAttr(a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): THREE.BufferAttribute {
  const out = new Float32Array(a.count * a.itemSize);
  for (let i = 0; i < a.count; i++) for (let k = 0; k < a.itemSize; k++) out[i * a.itemSize + k] = a.getComponent(i, k);
  return new THREE.BufferAttribute(out, a.itemSize);
}

const parts = new Map<string, Promise<Map<string, THREE.BufferGeometry>>>();

/** Named node geometries of a fleet GLB, baked to metres in the model frame (front = -Z, ground = 0) */
export function loadFleetParts(url: string): Promise<Map<string, THREE.BufferGeometry>> {
  let p = parts.get(url);
  if (!p) {
    p = loadGLTF(url).then((gltf) => {
      gltf.scene.updateMatrixWorld(true);
      const out = new Map<string, THREE.BufferGeometry>();
      gltf.scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        const s = m.geometry, g = new THREE.BufferGeometry();
        g.setAttribute('position', floatAttr(s.attributes.position as THREE.BufferAttribute));
        g.setAttribute('normal', floatAttr(s.attributes.normal as THREE.BufferAttribute));
        if (s.attributes.uv) g.setAttribute('uv', floatAttr(s.attributes.uv as THREE.BufferAttribute));
        g.setAttribute('aCol', (s.attributes.color as THREE.BufferAttribute).clone());
        g.setAttribute('aSurf', (s.attributes._ap as THREE.BufferAttribute).clone());
        g.setIndex(s.index);
        g.applyMatrix4(m.matrixWorld);
        g.computeBoundingSphere();
        out.set(m.name.replace(/_\d+$/, ''), g);
      });
      return out;
    });
    parts.set(url, p);
  }
  return p;
}

/** Tags a plain geometry with fleet attributes */
export function surf(geo: THREE.BufferGeometry, color: THREE.ColorRepresentation, rough = 0.5, metal = 0, kind: Surf = SURF.plain): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
  const n = g.attributes.position.count, c = new THREE.Color(color);
  const col = new Uint8Array(n * 4), sf = new Uint8Array(n * 4);
  const e = [c.r, c.g, c.b].map((x) => Math.round(Math.sqrt(Math.min(1, x)) * 255));
  for (let i = 0; i < n; i++) {
    col.set([e[0], e[1], e[2], 255], i * 4);
    sf.set([rough * 255, metal * 255, (kind / 8) * 255 + 0.5, 0], i * 4);
  }
  g.setAttribute('aCol', new THREE.BufferAttribute(col, 4, true));
  g.setAttribute('aSurf', new THREE.BufferAttribute(sf, 4, true));
  return g;
}

/** Merges fleet geometries (attribute sets are normalised, uv dropped) */
export function mergeSurf(list: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const g = mergeGeometries(
    list.map((x) => {
      const y = x.index ? x.toNonIndexed() : x;
      if (y.attributes.uv) y.deleteAttribute('uv');
      return y;
    })
  )!;
  g.computeBoundingSphere();
  return g;
}

/** Instanced model with detail levels. Instances are re-listed every frame by the caller, which also culls. */
export class LodFleet {
  readonly meshes: THREE.InstancedMesh[] = [];
  private readonly max: number[] = [];

  constructor(parent: THREE.Object3D, name: string, mat: THREE.Material, levels: { geo: THREE.BufferGeometry; max: number; cap: number; shadow: boolean; depth?: THREE.Material }[]) {
    levels.forEach((l, i) => {
      const m = new THREE.InstancedMesh(l.geo, mat, l.cap);
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(l.cap * 3).fill(1), 3);
      m.instanceColor.setUsage(THREE.DynamicDrawUsage);
      m.frustumCulled = false;
      m.castShadow = l.shadow;
      m.receiveShadow = true;
      m.count = 0;
      m.visible = false;
      m.name = `${name}_L${i}`;
      if (l.depth) m.customDepthMaterial = l.depth;
      parent.add(m);
      this.meshes.push(m);
      this.max.push(l.max);
    });
  }

  begin(): void {
    for (const m of this.meshes) m.count = 0;
  }

  /** Returns [level, index] of the slot used, or null when out of range / full */
  add(matrix: THREE.Matrix4, color: THREE.Color, d: number): [number, number] | null {
    for (let l = 0; l < this.meshes.length; l++) {
      if (d >= this.max[l]) continue;
      const m = this.meshes[l];
      if (m.count >= m.instanceMatrix.count) continue;
      m.setMatrixAt(m.count, matrix);
      m.setColorAt(m.count, color);
      return [l, m.count++];
    }
    return null;
  }

  end(): void {
    for (const m of this.meshes) {
      m.visible = m.count > 0;
      if (!m.visible) continue;
      m.instanceMatrix.clearUpdateRanges();
      m.instanceMatrix.addUpdateRange(0, m.count * 16);
      m.instanceMatrix.needsUpdate = true;
      m.instanceColor!.clearUpdateRanges();
      m.instanceColor!.addUpdateRange(0, m.count * 3);
      m.instanceColor!.needsUpdate = true;
    }
  }

  dispose(): void {
    for (const m of this.meshes) {
      m.removeFromParent();
      m.geometry.dispose();
      m.dispose();
    }
  }
}

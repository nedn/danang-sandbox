import * as THREE from 'three';
import { clone as cloneSkeleton } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { loadGLTF } from './gltfAssets';
import { floatAttr } from './fleet';

/**
 * People: Microsoft Rocketbox avatars (MIT) with motion-captured walk/run/idle/sit clips.
 * The player is a real skinned rig; everybody else is instanced from poses baked at load
 * (seated riders) or from a pose texture sampled in the vertex shader (walking / idle crowd).
 */
const DIR = './models/people/';
export type PersonName = 'm_polo' | 'm_track' | 'm_tee' | 'm_office' | 'f_hoodie' | 'f_top' | 'f_jacket' | 'f_aodai';
export type Headwear = 'none' | 'nonla' | 'helmet';

// ------------------------------------------------------------------ headwear (merged into each person; aSurf.y selects it)

function tag(g: THREE.BufferGeometry, kind: number): THREE.BufferGeometry {
  const o = g.index ? g.toNonIndexed() : g;
  const n = o.attributes.position.count, a = new Float32Array(n * 4);
  const ps = o.attributes.position;
  for (let i = 0; i < n; i++) a.set([0, kind, ps.getY(i), Math.atan2(ps.getX(i), ps.getZ(i))], i * 4);
  if (!o.attributes.uv) o.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
  o.setAttribute('aReg', new THREE.BufferAttribute(a, 4));
  return o;
}

let hats: Record<'nonla' | 'helmet', THREE.BufferGeometry[]> | null = null;
/** Offsets are relative to the head bone in a rest pose facing +Z */
function headwear(k: 'nonla' | 'helmet', lod: number): THREE.BufferGeometry {
  if (!hats) {
    const nonla = (seg: number) => {
      const c = new THREE.LatheGeometry([[0.001, 0.178], [0.1, 0.108], [0.222, 0.004], [0.215, -0.002], [0.1, 0.098], [0.001, 0.168]].map(([x, y]) => new THREE.Vector2(x, y)), seg);
      return tag(c.rotateX(-0.06).translate(0, 0.135, 0.022), 1);
    };
    const helmet = (w: number, h: number) => {
      const shell = new THREE.SphereGeometry(0.128, w, h, 0, Math.PI * 2, 0, Math.PI * 0.56).scale(0.93, 1.02, 1.12);
      const peak = new THREE.CylinderGeometry(0.128, 0.165, 0.028, w, 1, true, -0.75, 1.5).scale(0.95, 1, 1.12).translate(0, -0.012, 0.004);
      const parts = [tag(shell, 2), tag(peak, 3)];
      if (w > 8) parts.push(tag(new THREE.TorusGeometry(0.1285, 0.007, 4, w).rotateX(Math.PI / 2).scale(0.93, 1, 1.12).translate(0, -0.024, 0), 3));
      return mergeGeometries(parts)!.rotateX(0.05).translate(0, 0.118, 0.024);
    };
    hats = { nonla: [nonla(28), nonla(9)], helmet: [helmet(18, 9), helmet(7, 4)] };
  }
  return hats[k][lod];
}

// ------------------------------------------------------------------ material

export interface PersonMaterialOptions {
  map: THREE.Texture;
  /** mean cloth luminance of the shirt / trousers in the atlas, so instance colours land where asked */
  lum: [number, number];
  shirt?: THREE.ColorRepresentation;
  pants?: THREE.ColorRepresentation;
  helmet?: THREE.ColorRepresentation;
  instanced?: boolean;
  vat?: CrowdTexture;
}
interface CrowdTexture {
  tex: THREE.DataTexture;
  verts: number;
  width: number;
}

const VAT_PARS = (w: number, v: number) => `
  uniform highp sampler2D uVat; attribute vec4 aAnim; attribute float aVid;
  vec4 vatAt(float f) { int i = int(f + 0.5) * ${v} + int(aVid + 0.5); return texelFetch(uVat, ivec2(i % ${w}, i / ${w}), 0); }
  vec3 vatN(float p) { vec2 e = vec2(floor(p / 4096.0), mod(p, 4096.0)) / 2047.5 - 1.0; vec3 n = vec3(e, 1.0 - abs(e.x) - abs(e.y)); if (n.z < 0.0) n.xy = (1.0 - abs(n.yx)) * vec2(n.x >= 0.0 ? 1.0 : -1.0, n.y >= 0.0 ? 1.0 : -1.0); return normalize(n); }
  vec4 vatA, vatB; float vatF;
  void vatFetch() { float f = fract(aAnim.x) * aAnim.z; float i = floor(f); vatF = f - i; vatA = vatAt(aAnim.y + i); vatB = vatAt(aAnim.y + mod(i + 1.0, aAnim.z)); }`;
const HAT_CUT = '\nif (aReg.y > 0.5 && aAnim.w < 0.5) transformed = vec3(0.0, 1.5, 0.0);';

function patchVat(vs: string, c: CrowdTexture, hat: boolean): string {
  return vs
    .replace('#include <common>', `#include <common>\n${hat ? 'attribute vec4 aReg;' : ''}${VAT_PARS(c.width, c.verts)}`)
    .replace('#include <beginnormal_vertex>', 'vatFetch(); vec3 objectNormal = normalize(mix(vatN(vatA.w), vatN(vatB.w), vatF));')
    .replace('#include <begin_vertex>', `vec3 transformed = mix(vatA.xyz, vatB.xyz, vatF);${hat ? HAT_CUT : ''}`);
}

export function createPersonMaterial(o: PersonMaterialOptions): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ map: o.map, roughness: 0.8, metalness: 0, side: THREE.DoubleSide, alphaTest: 0.4 });
  const un = {
    uLum: { value: new THREE.Vector2(...o.lum) },
    uShirt: { value: new THREE.Color(o.shirt ?? 0xffffff) },
    uPants: { value: new THREE.Color(o.pants ?? 0xffffff) },
    uHelm: { value: new THREE.Color(o.helmet ?? 0xffffff) },
    uTintOn: { value: new THREE.Vector2(o.shirt !== undefined || o.instanced ? 1 : 0, o.pants !== undefined ? 1 : 0) },
    uVat: { value: o.vat?.tex ?? null },
  };
  mat.userData.vat = o.vat?.tex;
  mat.customProgramCacheKey = () => `person-${o.instanced ? 'i' : ''}-${o.vat ? `${o.vat.width}x${o.vat.verts}` : ''}`;
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, un);
    let vs = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec4 vReg; varying vec3 vShirt;' + (o.vat ? '' : '\nattribute vec4 aReg;'));
    if (o.vat) vs = patchVat(vs, o.vat, true);
    sh.vertexShader = vs
      .replace('#include <color_vertex>', '')
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        vReg = aReg; vShirt = vec3(1.0);
        #ifdef USE_INSTANCING_COLOR
          vShirt = instanceColor;
        #endif`
      );
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec4 vReg; varying vec3 vShirt; uniform vec2 uLum, uTintOn; uniform vec3 uShirt, uPants, uHelm; float pR;')
      .replace(
        '#include <map_fragment>',
        `vec4 tx = texture2D(map, vMapUv); pR = 0.8;
        if (vReg.y > 0.5) {
          tx.a = 1.0;
          if (vReg.y < 1.5) { // non la: palm leaf with stitched hoops
            float ring = abs(fract(vReg.z * 78.0) - 0.5) * 2.0; float a = vReg.w;
            tx.rgb = vec3(0.80, 0.63, 0.36) * (0.86 + 0.14 * sin(a * 48.0)) * mix(0.72, 1.0, smoothstep(0.05, 0.35, ring)); pR = 0.75;
          } else if (vReg.y < 2.5) {
            float h = fract(dot(vShirt, vec3(37.7, 91.3, 53.1))); vec3 q = h < 0.25 ? vec3(0.8) : h < 0.45 ? vec3(0.55, 0.03, 0.03) : h < 0.65 ? vec3(0.02, 0.09, 0.25) : h < 0.8 ? vec3(0.02, 0.32, 0.13) : vec3(0.03);
            tx.rgb = q * uHelm; pR = 0.22;
          } else { tx.rgb = vec3(0.02); pR = 0.4; }
        } else if (vReg.x > 0.5) {
          float cloth = smoothstep(0.92, 0.76, tx.a); float l = dot(tx.rgb, vec3(0.2126, 0.7152, 0.0722));
          bool up = vReg.x < 1.5; vec3 t = up ? uShirt * vShirt : uPants; float on = up ? uTintOn.x : uTintOn.y;
          float g = clamp(l / max(up ? uLum.x : uLum.y, 0.004), 0.25, 1.6);
          tx.rgb = mix(tx.rgb, t * mix(0.75, g, 0.6), cloth * on);
          tx.a = 1.0;
        }
        diffuseColor.rgb *= tx.rgb; diffuseColor.a = tx.a;`
      )
      .replace('#include <color_fragment>', '')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = pR;');
  };
  return mat;
}

/** Shadow pass companion of the crowd material */
function createCrowdDepth(c: CrowdTexture): THREE.MeshDepthMaterial {
  const mat = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  mat.customProgramCacheKey = () => `person-depth-${c.width}x${c.verts}`;
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uVat = { value: c.tex };
    sh.vertexShader = patchVat(sh.vertexShader.replace('#include <begin_vertex>', 'vatFetch();\n#include <begin_vertex>'), c, true);
  };
  return mat;
}

// ------------------------------------------------------------------ rigs

export interface Rig {
  /** Faces -Z, soles at y = 0 */
  group: THREE.Group;
  bones: Record<string, THREE.Bone>;
  meshes: Record<string, THREE.SkinnedMesh>;
  lum: [number, number];
  map: THREE.Texture;
}

let clipsP: Promise<Map<string, THREE.AnimationClip>> | null = null;
export function loadClips(): Promise<Map<string, THREE.AnimationClip>> {
  return (clipsP ??= loadGLTF(DIR + 'anims.glb').then((g) => new Map(g.animations.map((c) => [c.name, c]))));
}

export async function loadRig(name: PersonName): Promise<Rig> {
  const gltf = await loadGLTF(`${DIR}${name}.glb`);
  const root = cloneSkeleton(gltf.scene);
  const group = new THREE.Group();
  root.rotation.y = Math.PI;
  group.add(root);
  const bones: Rig['bones'] = {}, meshes: Rig['meshes'] = {};
  root.traverse((o) => {
    if ((o as THREE.Bone).isBone) bones[o.name.replace('Bip01_', '')] = o as THREE.Bone;
    const m = o as THREE.SkinnedMesh;
    if (m.isSkinnedMesh) meshes[m.name.replace(/_\d+$/, '')] = m;
  });
  const src = Object.values(meshes)[0].material as THREE.MeshStandardMaterial;
  return { group, bones, meshes, lum: (src.userData.lum ?? [0.5, 0.5]) as [number, number], map: src.map! };
}

/** Skinned mesh for hero characters. Headwear is parented to the head bone. */
export function dressRig(rig: Rig, lod: string, o: { shirt?: THREE.ColorRepresentation; pants?: THREE.ColorRepresentation; helmet?: THREE.ColorRepresentation; hat?: Headwear }): THREE.Material {
  const mat = createPersonMaterial({ map: rig.map, lum: rig.lum, shirt: o.shirt, pants: o.pants, helmet: o.helmet });
  for (const k in rig.meshes) {
    const m = rig.meshes[k];
    if (k !== lod) {
      m.removeFromParent();
      continue;
    }
    if (!m.geometry.attributes.aReg) {
      const s = floatAttr(m.geometry.attributes._ap as THREE.BufferAttribute);
      for (let i = 0; i < s.count; i++) s.setXYZW(i, Math.round(s.getX(i) * 8), 0, 0, 0);
      m.geometry.setAttribute('aReg', s);
    }
    m.material = mat;
    m.castShadow = m.receiveShadow = true;
    m.frustumCulled = false;
  }
  if (o.hat && o.hat !== 'none') {
    const hat = new THREE.Mesh(headwear(o.hat, 0), mat);
    hat.castShadow = true;
    attachRest(rig, hat);
  }
  return mat;
}

/** Parents an object authored in the rest frame (head joint = origin, face = +Z) to the head bone */
function attachRest(rig: Rig, o: THREE.Object3D): void {
  rig.group.updateMatrixWorld(true);
  const q = rig.bones.Head.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(rig.group.children[0].getWorldQuaternion(new THREE.Quaternion()));
  o.quaternion.copy(q);
  rig.bones.Head.add(o);
}

const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3(), Q = new THREE.Quaternion(), P = new THREE.Quaternion();

/** Rotates `bone` (world space) by the rotation taking direction a to b */
function swing(bone: THREE.Object3D, a: THREE.Vector3, b: THREE.Vector3): void {
  Q.setFromUnitVectors(a.normalize(), b.normalize());
  turn(bone, Q);
}
function turn(bone: THREE.Object3D, q: THREE.Quaternion): void {
  bone.getWorldQuaternion(P);
  const w = q.clone().multiply(P);
  bone.parent!.getWorldQuaternion(P);
  bone.quaternion.copy(P.invert().multiply(w));
  bone.updateMatrixWorld(true);
}

/** Two-bone IK in world space; `pole` is the direction the elbow / knee points to */
export function reach(upper: THREE.Object3D, lower: THREE.Object3D, end: THREE.Object3D, target: THREE.Vector3, pole: THREE.Vector3): void {
  const s = upper.getWorldPosition(new THREE.Vector3()), e = lower.getWorldPosition(new THREE.Vector3()), h = end.getWorldPosition(new THREE.Vector3());
  const l1 = s.distanceTo(e), l2 = e.distanceTo(h);
  const dir = target.clone().sub(s);
  const d = Math.min(dir.length(), (l1 + l2) * 0.998);
  dir.normalize();
  const cos = THREE.MathUtils.clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1);
  const side = pole.clone().addScaledVector(dir, -pole.dot(dir)).normalize();
  const elbow = s.clone().addScaledVector(dir, l1 * cos).addScaledVector(side, l1 * Math.sqrt(1 - cos * cos));
  swing(upper, A.copy(e).sub(s), B.copy(elbow).sub(s));
  lower.getWorldPosition(A);
  end.getWorldPosition(C);
  swing(lower, C.clone().sub(A), B.copy(target).sub(A));
}

export interface SeatPose {
  /** hip joint height and fore-aft position */
  hip: [number, number];
  /** forward lean of the torso, radians */
  lean: number;
  /** wrists (x mirrored for the left) */
  hand: [number, number, number];
  /** ankles */
  foot: [number, number, number];
  kneeOut?: number;
  /** curl fingers round a bar */
  grip?: boolean;
}

/** Seats a rig: pelvis on the saddle, wrists on the bars, soles flat on the board. Group frame, facing -Z. */
export function seatRig(rig: Rig, p: SeatPose): void {
  const b = rig.bones, root = b.Bip01 ?? b.Pelvis;
  const g = rig.group;
  g.updateMatrixWorld(true);
  const at = (x: number, y: number, z: number) => g.localToWorld(new THREE.Vector3(x, y, z));
  const dirW = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z).transformDirection(g.matrixWorld);
  root.parent!.worldToLocal(A.copy(at(0, p.hip[0], p.hip[1])));
  root.position.copy(A);
  root.updateMatrixWorld(true);
  const right = dirW(1, 0, 0);
  const pitch = (bone: THREE.Object3D, a: number) => turn(bone, new THREE.Quaternion().setFromAxisAngle(right, -a));
  pitch(b.Spine, p.lean * 0.45);
  pitch(b.Spine1, p.lean * 0.3);
  pitch(b.Spine2, p.lean * 0.25);
  pitch(b.Neck, -p.lean * 0.5);
  pitch(b.Head, -p.lean * 0.35);
  const ko = p.kneeOut ?? 0.12;
  for (const [s, sg] of [['L', -1], ['R', 1]] as const) {
    reach(b[`${s}_Thigh`], b[`${s}_Calf`], b[`${s}_Foot`], at(sg * p.foot[0], p.foot[1], p.foot[2]), dirW(sg * ko, 0.75, -0.75));
    const f = b[`${s}_Foot`], toe = b[`${s}_Toe0`];
    if (toe) {
      f.getWorldPosition(A);
      toe.getWorldPosition(C);
      swing(f, C.sub(A).clone(), dirW(sg * 0.16, -0.5, -1));
    }
    reach(b[`${s}_UpperArm`], b[`${s}_Forearm`], b[`${s}_Hand`], at(sg * p.hand[0], p.hand[1], p.hand[2]), dirW(sg * 0.75, -0.8, 0.35));
    if (p.grip) {
      const h = b[`${s}_Hand`], mid = b[`${s}_Finger2`] ?? b[`${s}_Finger1`];
      h.getWorldPosition(A);
      mid.getWorldPosition(C);
      swing(h, C.sub(A).clone(), dirW(sg * -0.12, -0.22, -1));
      for (const k in b) if (k.startsWith(`${s}_Finger`) && !k.includes('Finger0')) {
        const fb = b[k], ax = dirW(1, 0, sg * -0.1);
        turn(fb, new THREE.Quaternion().setFromAxisAngle(ax, k.length > 9 ? -1.25 : -0.85));
      }
    }
  }
}

// ------------------------------------------------------------------ pose baking

interface Skin {
  geo: THREE.BufferGeometry;
  pos: Float32Array;
  nor: Float32Array;
  ji: Uint8Array;
  jw: Float32Array;
  mesh: THREE.SkinnedMesh;
  /** headwear vertices follow this bone only */
  body: number;
}

/** Body plus optional headwear as one bind-space geometry */
function prepSkin(rig: Rig, lod: 'LOD0' | 'LOD1', hat: Headwear): Skin {
  const mesh = rig.meshes[lod], s = mesh.geometry;
  const src = new THREE.BufferGeometry();
  src.setAttribute('position', floatAttr(s.attributes.position as THREE.BufferAttribute));
  src.setAttribute('normal', floatAttr(s.attributes.normal as THREE.BufferAttribute));
  src.setAttribute('uv', floatAttr(s.attributes.uv as THREE.BufferAttribute));
  const reg = floatAttr(s.attributes._ap as THREE.BufferAttribute);
  for (let i = 0; i < reg.count; i++) reg.setXYZW(i, Math.round(reg.getX(i) * 8), 0, 0, 0);
  src.setAttribute('aReg', reg);
  src.setIndex(Array.from(s.index!.array));
  const body = src.attributes.position.count;
  const idx = mesh.skeleton.bones.findIndex((b) => b.name === 'Bip01_Head');
  let geo = src;
  if (hat !== 'none') {
    const h = headwear(hat, lod === 'LOD0' ? 0 : 1).clone();
    // into the bind space of the body mesh (vertices may be quantised, so go through the inverse bind matrices)
    const bindHead = mesh.skeleton.boneInverses[idx].clone().invert();
    const o = new THREE.Vector3().setFromMatrixPosition(bindHead);
    const scale = new THREE.Vector3().setFromMatrixScale(bindHead).x;
    h.scale(scale, scale, scale).translate(o.x, o.y, o.z);
    h.setIndex(Array.from({ length: h.attributes.position.count }, (_, i) => i));
    geo = mergeGeometries([src, h])!;
  }
  const n = geo.attributes.position.count, ji = new Uint8Array(n * 4), jw = new Float32Array(n * 4);
  const si = s.attributes.skinIndex, sw = s.attributes.skinWeight;
  for (let i = 0; i < n; i++) {
    if (i >= body) {
      ji[i * 4] = idx;
      jw[i * 4] = 1;
      continue;
    }
    let t = 0;
    for (let k = 0; k < 4; k++) t += sw.getComponent(i, k);
    for (let k = 0; k < 4; k++) {
      ji[i * 4 + k] = si.getComponent(i, k);
      jw[i * 4 + k] = sw.getComponent(i, k) / (t || 1);
    }
  }
  return { geo, pos: geo.attributes.position.array as Float32Array, nor: geo.attributes.normal.array as Float32Array, ji, jw, mesh, body };
}

/** CPU skinning of the current pose into the frame of rig.group */
function skinTo(rig: Rig, s: Skin, out: Float32Array, nor: Float32Array): void {
  rig.group.updateMatrixWorld(true);
  const inv = rig.group.matrixWorld.clone().invert();
  const M = s.mesh.skeleton.bones.map((b, i) => new THREE.Matrix4().multiplyMatrices(inv, b.matrixWorld).multiply(s.mesh.skeleton.boneInverses[i]).elements);
  const n = s.pos.length / 3;
  for (let i = 0; i < n; i++) {
    const x = s.pos[i * 3], y = s.pos[i * 3 + 1], z = s.pos[i * 3 + 2], a = s.nor[i * 3], b = s.nor[i * 3 + 1], c = s.nor[i * 3 + 2];
    let px = 0, py = 0, pz = 0, nx = 0, ny = 0, nz = 0;
    for (let k = 0; k < 4; k++) {
      const w = s.jw[i * 4 + k];
      if (w <= 0) continue;
      const e = M[s.ji[i * 4 + k]];
      px += w * (e[0] * x + e[4] * y + e[8] * z + e[12]);
      py += w * (e[1] * x + e[5] * y + e[9] * z + e[13]);
      pz += w * (e[2] * x + e[6] * y + e[10] * z + e[14]);
      nx += w * (e[0] * a + e[4] * b + e[8] * c);
      ny += w * (e[1] * a + e[5] * b + e[9] * c);
      nz += w * (e[2] * a + e[6] * b + e[10] * c);
    }
    const l = Math.hypot(nx, ny, nz) || 1;
    out[i * 3] = px;
    out[i * 3 + 1] = py;
    out[i * 3 + 2] = pz;
    nor[i * 3] = nx / l;
    nor[i * 3 + 1] = ny / l;
    nor[i * 3 + 2] = nz / l;
  }
}

/** Static posed people for instancing (riders, boat crews) */
export async function bakeSeated(name: PersonName, pose: SeatPose, hat: Headwear, clip?: string): Promise<{ geos: THREE.BufferGeometry[]; mat: THREE.MeshStandardMaterial }> {
  const rig = await loadRig(name);
  if (clip) {
    const c = (await loadClips()).get(clip);
    if (c) applyClip(rig, c, 0.4);
  }
  seatRig(rig, pose);
  const geos = (['LOD0', 'LOD1'] as const).map((l) => {
    const s = prepSkin(rig, l, hat), p = new Float32Array(s.pos.length), n = new Float32Array(s.pos.length);
    const g = s.geo;
    skinTo(rig, s, p, n);
    g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(n, 3));
    g.computeBoundingSphere();
    return g;
  });
  return { geos, mat: createPersonMaterial({ map: rig.map, lum: rig.lum, instanced: true }) };
}

export function applyClip(rig: Rig, clip: THREE.AnimationClip, t: number): void {
  const mx = new THREE.AnimationMixer(rig.group);
  mx.clipAction(clip).play();
  mx.setTime(t);
}

// ------------------------------------------------------------------ crowd

const CLIPS: Record<'m' | 'f', [string, number][]> = {
  m: [['m_walk', 16], ['m_idle', 6], ['m_phone', 6]],
  f: [['f_walk', 16], ['f_idle', 6]],
};

/** One avatar type of the crowd: two detail levels sharing instance data layout, animated from a pose texture */
export class CrowdType {
  readonly meshes: THREE.InstancedMesh[] = [];
  readonly clips: { start: number; frames: number; dur: number }[] = [];
  private readonly anim: THREE.InstancedBufferAttribute[] = [];

  static async load(name: PersonName, hat: 'none' | 'nonla', pants: THREE.ColorRepresentation | undefined, parent: THREE.Object3D, caps: [number, number], shadow: boolean): Promise<CrowdType> {
    const [rig, clips] = await Promise.all([loadRig(name), loadClips()]);
    const t = new CrowdType();
    const list = CLIPS[name[0] as 'm' | 'f'];
    const total = list.reduce((s, c) => s + c[1], 0);
    const skins = (['LOD0', 'LOD1'] as const).map((l) => prepSkin(rig, l, hat));
    const data = skins.map((s) => {
      const n = s.pos.length / 3, w = 1024, h = Math.ceil((n * total) / w);
      return { n, w, h, px: new Float32Array(w * h * 4), p: new Float32Array(n * 3), q: new Float32Array(n * 3) };
    });
    const mx = new THREE.AnimationMixer(rig.group);
    let row = 0;
    for (const [cn, frames] of list) {
      const clip = clips.get(cn)!;
      mx.stopAllAction();
      mx.clipAction(clip).reset().play();
      t.clips.push({ start: row, frames, dur: clip.duration });
      for (let f = 0; f < frames; f++, row++) {
        mx.setTime((f / frames) * clip.duration);
        skins.forEach((s, l) => {
          const d = data[l];
          skinTo(rig, s, d.p, d.q);
          let o = row * d.n * 4;
          for (let i = 0; i < d.n; i++, o += 4) {
            d.px[o] = d.p[i * 3];
            d.px[o + 1] = d.p[i * 3 + 1];
            d.px[o + 2] = d.p[i * 3 + 2];
            let x = d.q[i * 3], y = d.q[i * 3 + 1];
            const z = d.q[i * 3 + 2], k = Math.abs(x) + Math.abs(y) + Math.abs(z) || 1;
            x /= k;
            y /= k;
            if (z < 0) [x, y] = [(1 - Math.abs(y)) * (x >= 0 ? 1 : -1), (1 - Math.abs(x)) * (y >= 0 ? 1 : -1)];
            d.px[o + 3] = Math.round((x * 0.5 + 0.5) * 4095) * 4096 + Math.round((y * 0.5 + 0.5) * 4095);
          }
        });
      }
    }
    skins.forEach((s, l) => {
      const d = data[l];
      const tex = new THREE.DataTexture(d.px, d.w, d.h, THREE.RGBAFormat, THREE.FloatType);
      tex.needsUpdate = true;
      const c: CrowdTexture = { tex, verts: d.n, width: d.w };
      const g = s.geo;
      g.setAttribute('aVid', new THREE.BufferAttribute(Float32Array.from({ length: d.n }, (_, i) => i), 1));
      const anim = new THREE.InstancedBufferAttribute(new Float32Array(caps[l] * 4), 4);
      anim.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute('aAnim', anim);
      const m = new THREE.InstancedMesh(g, createPersonMaterial({ map: rig.map, lum: rig.lum, pants, instanced: true, vat: c }), caps[l]);
      m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(caps[l] * 3).fill(1), 3);
      m.customDepthMaterial = createCrowdDepth(c);
      m.castShadow = shadow && l === 0;
      m.receiveShadow = true;
      m.frustumCulled = false;
      m.visible = false;
      m.count = 0;
      m.name = `Crowd_${name}_L${l}`;
      parent.add(m);
      t.meshes.push(m);
      t.anim.push(anim);
    });
    return t;
  }

  begin(): void {
    for (const m of this.meshes) m.count = 0;
  }

  /** clip: 0 walk, 1 idle, 2 phone; phase in cycles */
  add(level: number, matrix: THREE.Matrix4, shirt: THREE.Color, clip: number, phase: number, hat: boolean): boolean {
    let m = this.meshes[level];
    if (m.count >= m.instanceMatrix.count) {
      if (level === 1) return false;
      m = this.meshes[(level = 1)];
      if (m.count >= m.instanceMatrix.count) return false;
    }
    const c = this.clips[Math.min(clip, this.clips.length - 1)];
    m.setMatrixAt(m.count, matrix);
    m.setColorAt(m.count, shirt);
    this.anim[level].setXYZW(m.count, phase - Math.floor(phase), c.start, c.frames, hat ? 1 : 0);
    m.count++;
    return true;
  }

  end(): void {
    this.meshes.forEach((m, l) => {
      m.visible = m.count > 0;
      if (!m.visible) return;
      for (const a of [m.instanceMatrix, m.instanceColor!, this.anim[l]]) {
        a.clearUpdateRanges();
        a.addUpdateRange(0, m.count * a.itemSize);
        a.needsUpdate = true;
      }
    });
  }

  dispose(): void {
    for (const m of this.meshes) {
      m.removeFromParent();
      m.geometry.dispose();
      ((m.material as THREE.MeshStandardMaterial).userData.vat as THREE.Texture | undefined)?.dispose();
    }
  }
}

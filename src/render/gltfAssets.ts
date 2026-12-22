import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { clone as cloneSkeleton } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { quality } from './quality';

export interface ModelManifestEntry {
  url: string;
  /** Y rotation (radians) that aligns the model's natural front/bow/nose to -Z */
  rotateY: number;
  /** Real-world target horizontal length (meters), or undefined to use targetHeight */
  targetLength?: number;
  /** Real-world target height (meters) */
  targetHeight?: number;
  /** Material names suitable for repainting (from cars.json or GLB inspection) */
  paintMaterials?: string[];
  /** Material names that look great with automotive clearcoat */
  clearcoatMaterials?: string[];
  /** Material names that should emit light / glow at night */
  emissiveMaterials?: string[];
  /** Materials to hide/strip when integrating into our world (e.g. SketchUp flat deck) */
  stripMaterials?: string[];
  /** Named articulated child nodes (wheels, steering, control surfaces, head bone) */
  controlNodes?: string[];
  /** Whether the model contains a skeletal rig requiring SkeletonUtils.clone */
  skinned?: boolean;
  /** Animation clip names bundled in this GLB */
  animations?: string[];
  /** Source license identifier */
  license: string;
  /** Brief usage note */
  notes?: string;
}

/**
 * Verified catalog of all open-license GLBs under public/models/ (total 5.70 MB, self-contained).
 * All URLs use relative `./models/...` to match Vite `base: './'`.
 */
export const MODEL_MANIFEST = {
  // Landmarks
  dragonBridge: {
    url: './models/landmarks/dragon_bridge.glb',
    // Raw GLB head is at -X, lotus tail at +X, with -2.468 deg SketchUp yaw skew.
    // Rotating Math.PI - 0.043 places the dragon head facing East (+X) along Da Nang's axis.
    rotateY: Math.PI - 0.043,
    targetLength: 677,
    paintMaterials: ['_0038_Orange', '_0038_Orange-2', 'dua', 'dua_1'],
    stripMaterials: ['Blacktop_New', 'Fencing_Metal_Straight', 'Polished_Concrete_Old', 'Color_M00', 'material-2', 'material_0-2'],
    license: 'CC0-1.0',
    notes: '3DMR #22/2 simplified 76.3k->41.6k tris, 285->12 draw calls, smooth welded normals. Raw bounds: X[-411.9,430.2] Y[-3.4,78.5] Z[-40.6,42.2]. Head(_0038_Orange-2,dua,dua_1) at X[-345.7,-302.4].',
  },

  // Vehicles (pedrosoandre/carros CC BY 4.0)
  hondaCity: {
    url: './models/vehicles/honda-city.glb',
    rotateY: Math.PI, // frontlamp +Z -> -Z
    targetLength: 4.44,
    paintMaterials: ['Body'],
    clearcoatMaterials: ['Body'],
    emissiveMaterials: ['Lamp_1Material', 'TransLampu'],
    license: 'CC-BY-4.0',
    notes: 'Honda City 2017 by dewa (Sketchfab). Oversized flat ground shadow plane stripped for accurate Box3 sizing.',
  },
  toyotaCamry: {
    url: './models/vehicles/toyota-camry.glb',
    rotateY: Math.PI, // front luz +Z relative to luz2 -> -Z
    targetLength: 4.85,
    paintMaterials: ['CAMRY'],
    clearcoatMaterials: ['CAMRY'],
    emissiveMaterials: ['CAMRY_luz', 'CAMRY_luz2'],
    license: 'CC-BY-4.0',
    notes: 'Toyota Camry 40 by Ford mondeo (Sketchfab). Great for Mai Linh/Vinasun taxis.',
  },
  hondaCivic: {
    url: './models/vehicles/honda-civic.glb',
    rotateY: Math.PI, // lampudepan/frontbumper +Z -> -Z
    targetLength: 4.35,
    paintMaterials: ['Car_Paint'],
    clearcoatMaterials: ['Car_Paint'],
    emissiveMaterials: ['lampu'],
    license: 'CC-BY-4.0',
    notes: '1991 Honda Civic EG6 by rifdanzz (Sketchfab).',
  },
  hyundaiTucson: {
    url: './models/vehicles/hyundai-tucson.glb',
    rotateY: Math.PI, // front_lamps +Z -> -Z
    targetLength: 4.48,
    paintMaterials: ['varnish'],
    clearcoatMaterials: ['varnish'],
    emissiveMaterials: ['front_lamps', 'brakelights_red', 'rearlights_white', 'blinker_lamps', 'back_blinkers'],
    license: 'CC-BY-4.0',
    notes: '2015 Hyundai Tucson by razor24 (Sketchfab). Simplified 33.2k->21.0k tris.',
  },
  suzukiCarry: {
    url: './models/vehicles/suzuki-carry.glb',
    rotateY: (-3 * Math.PI) / 4, // Lights at (-124, +88), Stop at (+86, -128) => 45 deg skew
    targetLength: 3.4,
    paintMaterials: ['S_Boya'],
    clearcoatMaterials: ['S_Boya'],
    emissiveMaterials: ['Lights', 'Signal', 'Stop'],
    license: 'CC-BY-4.0',
    notes: 'Suzuki Carry Minivan by ProPolyModels (Sketchfab). Authentic Da Nang light truck/van.',
  },
  hondaCb750: {
    url: './models/vehicles/honda-cb-750.glb',
    rotateY: Math.PI, // headlights +Z, brakelight -Z
    targetLength: 2.15,
    paintMaterials: ['boby'], // typo preserved from source GLB
    clearcoatMaterials: ['boby'],
    emissiveMaterials: ['headlights', 'brakelight'],
    license: 'CC-BY-4.0',
    notes: 'Honda CB 750 F Super Sport 1970 by Alex.Ka. (Sketchfab). Simplified 27.7k->14.4k tris.',
  },

  // Vehicles (rtmandreyev/construct Apache-2.0)
  vespa: {
    url: './models/vehicles/vespa.glb',
    rotateY: Math.PI, // headlamp/wheel-front +Z, rear light -Z
    targetLength: 1.88,
    paintMaterials: ['silver grey paint'],
    clearcoatMaterials: ['silver grey paint'],
    emissiveMaterials: ['headlamp glass', 'rear light'],
    controlNodes: ['fork-steerer:steering', 'handlebar-casting:steering', 'wheel-front:steering', 'front-mudguard:steering', 'tyre-front:steering'],
    animations: ['open', 'open:steering', 'open:stand-fold', 'open:engine-cowl-off', 'open:spare-cowl-off', 'open:engine-cowl-inspect', 'open:spare-wheel-cowl-inspect'],
    license: 'Apache-2.0',
    notes: 'Exported from rtmandreyev/construct examples/vespa-gs150 with --wire none --merge, simplified 44.7k->14.4k tris.',
  },

  // Vehicles (shorepine/kenney CC0-1.0 — far-LOD traffic)
  kenneySedan: {
    url: './models/vehicles/kenney-sedan.glb',
    rotateY: Math.PI, // wheels front +Z
    targetLength: 4.3,
    controlNodes: ['wheel-front-left', 'wheel-front-right', 'wheel-back-left', 'wheel-back-right'],
    license: 'CC0-1.0',
  },
  kenneyTaxi: {
    url: './models/vehicles/kenney-taxi.glb',
    rotateY: Math.PI,
    targetLength: 4.4,
    controlNodes: ['wheel-front-left', 'wheel-front-right', 'wheel-back-left', 'wheel-back-right'],
    license: 'CC0-1.0',
  },
  kenneySuv: {
    url: './models/vehicles/kenney-suv.glb',
    rotateY: Math.PI,
    targetLength: 4.6,
    controlNodes: ['wheel-front-left', 'wheel-front-right', 'wheel-back-left', 'wheel-back-right'],
    license: 'CC0-1.0',
  },

  // Boats (bilawalsidhu/gods-eye-view MIT + shorepine/kenney CC0-1.0)
  fishingBoat: {
    url: './models/boats/fishing_boat.glb',
    rotateY: -Math.PI / 2, // bow -X -> -Z
    targetLength: 13.2,
    paintMaterials: ['fishing_boat_mat'],
    license: 'MIT',
  },
  cruiseShip: {
    url: './models/boats/cruise_ship.glb',
    rotateY: Math.PI / 2,
    targetLength: 32.0,
    paintMaterials: ['cruise_ship_mat'],
    license: 'MIT',
    notes: 'Raw length is 318m (ocean liner); scale down to 28-40m for Han River tourist cruise boats.',
  },
  fastFerry: {
    url: './models/boats/fast_ferry.glb',
    rotateY: -Math.PI / 2, // bow -X -> -Z
    targetLength: 26.0,
    paintMaterials: ['fast_ferry_mat'],
    license: 'MIT',
  },
  boatSpeed: {
    url: './models/boats/boat-speed.glb',
    rotateY: Math.PI, // bow +Z -> -Z
    targetLength: 6.2,
    license: 'CC0-1.0',
  },

  // Aircraft (swift502/Sketchbook MIT + amvlab/aircraft-models CC BY 4.0 + gods-eye-view MIT)
  airplane: {
    url: './models/aircraft/airplane.glb',
    rotateY: Math.PI, // rotor +Z, rudder -Z
    targetLength: 9.2,
    paintMaterials: ['Airplane'],
    controlNodes: ['aileron.L', 'aileron.R', 'elevator.L', 'elevator.R', 'rudder', 'rotor', 'wheel_fl', 'wheel_fl.001', 'wheel_fl.002'],
    license: 'MIT',
    notes: 'Sketchbook collider helpers stripped; 1,855 clean visual tris.',
  },
  a320: {
    url: './models/aircraft/A320_nologo.glb',
    rotateY: Math.PI / 2, // nose +X, tail -X
    targetLength: 37.6,
    paintMaterials: ['01 - Default'],
    license: 'CC-BY-4.0',
  },
  b737: {
    url: './models/aircraft/B737_nologo.glb',
    rotateY: Math.PI / 2, // nose +X, tail -X
    targetLength: 37.8,
    paintMaterials: ['07 - Default'],
    license: 'CC-BY-4.0',
  },
  at72: {
    url: './models/aircraft/at72.glb',
    rotateY: -Math.PI / 2, // nose -X, tail +X
    targetLength: 27.2,
    paintMaterials: ['at72_mat'],
    license: 'MIT',
    notes: 'ATR-72 Vietnam domestic turboprop.',
  },

  // Characters (Quaternius CC0-1.0 + Sketchbook MIT)
  walkerAnimated: {
    url: './models/characters/walker_animated.glb',
    rotateY: 0,
    targetHeight: 1.75,
    paintMaterials: ['M_Main', 'M_Joints'],
    controlNodes: ['Head', 'neck_01', 'hand_l', 'hand_r', 'foot_l', 'foot_r'],
    skinned: true,
    animations: [
      'Idle_Loop', 'Walk_Loop', 'Walk_Formal_Loop', 'Jog_Fwd_Loop', 'Sprint_Loop',
      'Jump_Start', 'Jump_Loop', 'Jump_Land', 'Driving_Loop', 'Sitting_Idle_Loop',
      'Swim_Idle_Loop', 'Swim_Fwd_Loop', 'Crouch_Idle_Loop', 'Crouch_Fwd_Loop',
      'Idle_Talking_Loop', 'Dance_Loop',
    ],
    license: 'CC0-1.0',
    notes: 'Quaternius Universal Animation Library (Standard) Mannequin with 16 trimmed locomotion/interaction clips. Attach nón lá/helmet to bone "Head".',
  },
  boxman: {
    url: './models/characters/boxman.glb',
    rotateY: 0,
    targetHeight: 1.75,
    controlNodes: ['head', 'body_upper', 'body_lower'],
    skinned: true,
    license: 'MIT',
    notes: 'Sketchbook rigged dummy with 34 clips incl. idle, driving, enter_airplane_left/right, open_door_standing_left/right.',
  },
  menBeach: {
    url: './models/characters/men_beach.glb',
    rotateY: 0,
    targetHeight: 1.75,
    controlNodes: ['Head', 'Beach_Head', 'Beach_Body', 'Beach_Legs', 'Beach_Feet'],
    skinned: true,
    license: 'CC0-1.0',
  },
  menCasual: {
    url: './models/characters/men_casual.glb',
    rotateY: 0,
    targetHeight: 1.75,
    controlNodes: ['Head', 'Casual_Head', 'Casual_Body', 'Casual_Legs', 'Casual_Feet'],
    skinned: true,
    license: 'CC0-1.0',
  },
  womenCasual: {
    url: './models/characters/women_casual.glb',
    rotateY: 0,
    targetHeight: 1.75,
    controlNodes: ['Head', 'Casual_Head', 'Casual_Body', 'Casual_Legs', 'Casual_Feet'],
    skinned: true,
    license: 'CC0-1.0',
  },

  // Props (ToxSam CC0-1.0 + Quaternius CC0-1.0 + Kenney CC0-1.0)
  bellStructure: {
    url: './models/props/BellStructure.glb',
    rotateY: 0,
    targetHeight: 4.5,
    license: 'CC0-1.0',
    notes: 'Lunar Year bell pavilion frame for Linh Ứng Pagoda.',
  },
  lamp01: {
    url: './models/props/Lamp01.glb',
    rotateY: 0,
    targetHeight: 1.85,
    emissiveMaterials: ['AlphaTrim01'],
    license: 'CC0-1.0',
    notes: 'Ornate Lunar Year lantern for pagoda & riverside.',
  },
  streetlightSingle: {
    url: './models/props/Streetlight_Single.glb',
    rotateY: 0,
    targetHeight: 8.5,
    emissiveMaterials: ['Light'],
    license: 'CC0-1.0',
  },
  trafficLight: {
    url: './models/props/TrafficLight.glb',
    rotateY: 0,
    targetHeight: 6.0,
    emissiveMaterials: ['Green.003', 'Yellow.001', 'Red.002'],
    license: 'CC0-1.0',
  },
  loungeChair: {
    url: './models/props/loungeChair.glb',
    rotateY: 0,
    targetLength: 1.9,
    license: 'CC0-1.0',
    notes: 'Raw GLB uses KHR_materials_unlit; instantiateModel auto-converts to MeshStandardMaterial.',
  },
  parasol: {
    url: './models/props/detail-parasol-a.glb',
    rotateY: 0,
    targetHeight: 2.6,
    license: 'CC0-1.0',
  },
  chair: {
    url: './models/props/chair.glb',
    rotateY: 0,
    targetHeight: 0.85,
    license: 'CC0-1.0',
    notes: 'Raw GLB uses KHR_materials_unlit; instantiateModel auto-converts to MeshStandardMaterial.',
  },
} satisfies Record<string, ModelManifestEntry>;

export interface InstantiateModelOptions {
  /** Scale uniformly so max horizontal extent (X/Z) equals this value in meters */
  targetLength?: number;
  /** Scale uniformly so bounding box height (Y) equals this value in meters */
  targetHeight?: number;
  /** Rotate inner root around Y (radians) to align model forward with -Z */
  rotateY?: number;
  /** Shift inner root vertically so world min.y rests at this elevation (default 0) */
  groundY?: number;
  /** Repaint named materials (key = material.name) */
  repaintMaterials?: Record<string, THREE.ColorRepresentation>;
  /** Material names to upgrade to automotive clearcoat MeshPhysicalMaterial */
  clearcoatMaterials?: string[];
  /** Material names whose MeshStandardMaterial should be returned for night glow control */
  emissiveMaterials?: string[];
  /** Hide meshes using these material names (e.g. Dragon Bridge flat SketchUp deck) */
  stripMaterials?: string[];
  castShadow?: boolean;
  receiveShadow?: boolean;
  /** Use SkeletonUtils.clone() for rigged/animated characters */
  skinned?: boolean;
  /** Override max texture anisotropy (defaults to quality.anisotropy) */
  anisotropy?: number;
}

export interface InstantiatedModel {
  group: THREE.Group;
  animations: THREE.AnimationClip[];
  emissiveMats: THREE.MeshStandardMaterial[];
  size: THREE.Vector3;
}

let sharedLoader: GLTFLoader | null = null;
let sharedDraco: DRACOLoader | null = null;
const gltfCache = new Map<string, Promise<GLTF>>();

function getLoader(): GLTFLoader {
  if (sharedLoader) return sharedLoader;
  sharedDraco = new DRACOLoader();
  sharedDraco.setDecoderPath('./draco/');
  sharedLoader = new GLTFLoader();
  sharedLoader.setDRACOLoader(sharedDraco);
  sharedLoader.setMeshoptDecoder(MeshoptDecoder);
  return sharedLoader;
}

/** Deduplicated cached GLB/GLTF loader (Draco + Meshopt enabled). */
export function loadGLTF(url: string): Promise<GLTF> {
  const cached = gltfCache.get(url);
  if (cached) return cached;
  const p = getLoader().loadAsync(url).catch((err) => {
    gltfCache.delete(url);
    throw err;
  });
  gltfCache.set(url, p);
  return p;
}

function toStandardMaterial(src: THREE.Material, anisotropy: number): THREE.MeshStandardMaterial {
  const asStd = src as THREE.MeshStandardMaterial;
  let dst: THREE.MeshStandardMaterial;

  if (asStd.isMeshStandardMaterial) {
    dst = asStd.clone();
  } else {
    // Convert MeshBasicMaterial / KHR_materials_unlit (e.g. Kenney furniture) so SkySystem IBL,
    // shaderPatches 3-cascade shadows, and height fog apply consistently.
    const basic = src as THREE.MeshBasicMaterial;
    dst = new THREE.MeshStandardMaterial({
      name: basic.name,
      color: basic.color ? basic.color.clone() : new THREE.Color(0xffffff),
      map: basic.map ?? null,
      alphaMap: basic.alphaMap ?? null,
      aoMap: basic.aoMap ?? null,
      aoMapIntensity: basic.aoMapIntensity ?? 1,
      roughness: 0.78,
      metalness: 0.0,
      transparent: basic.transparent,
      opacity: basic.opacity,
      alphaTest: basic.alphaTest,
      side: basic.side,
      vertexColors: basic.vertexColors,
      depthWrite: basic.depthWrite,
    });
  }

  for (const tex of [dst.map, dst.normalMap, dst.roughnessMap, dst.metalnessMap, dst.emissiveMap, dst.aoMap]) {
    if (tex) tex.anisotropy = Math.min(anisotropy, Math.max(tex.anisotropy, anisotropy));
  }
  return dst;
}

function upgradeToClearcoat(src: THREE.MeshStandardMaterial): THREE.MeshPhysicalMaterial {
  const phys = new THREE.MeshPhysicalMaterial({
    name: src.name,
    color: src.color.clone(),
    map: src.map,
    normalMap: src.normalMap,
    normalScale: src.normalScale.clone(),
    roughnessMap: src.roughnessMap,
    metalnessMap: src.metalnessMap,
    emissive: src.emissive.clone(),
    emissiveMap: src.emissiveMap,
    emissiveIntensity: src.emissiveIntensity,
    roughness: Math.min(src.roughness, 0.28),
    metalness: Math.max(src.metalness, 0.35),
    clearcoat: 1.0,
    clearcoatRoughness: 0.06,
    transparent: src.transparent,
    opacity: src.opacity,
    alphaTest: src.alphaTest,
    side: src.side,
    vertexColors: src.vertexColors,
  });
  return phys;
}

/**
 * Loads and clones a GLB, normalizes orientation/scale/grounding, upgrades unlit materials to PBR,
 * and applies optional paint/clearcoat/emissive overrides without mutating cached assets.
 */
export async function instantiateModel(url: string, opts: InstantiateModelOptions = {}): Promise<InstantiatedModel> {
  const gltf = await loadGLTF(url);
  const inner = (opts.skinned ? cloneSkeleton(gltf.scene) : gltf.scene.clone(true)) as THREE.Group;

  const castShadow = opts.castShadow ?? true;
  const receiveShadow = opts.receiveShadow ?? true;
  const anisotropy = opts.anisotropy ?? quality.anisotropy;
  const repaint = opts.repaintMaterials;
  const clearcoatSet = opts.clearcoatMaterials ? new Set(opts.clearcoatMaterials) : null;
  const emissiveSet = opts.emissiveMaterials ? new Set(opts.emissiveMaterials) : null;
  const stripSet = opts.stripMaterials ? new Set(opts.stripMaterials) : null;

  const matCache = new Map<THREE.Material, THREE.MeshStandardMaterial>();
  const emissiveMats: THREE.MeshStandardMaterial[] = [];
  const seenEmissive = new Set<string>();

  const convertMat = (m: THREE.Material): THREE.MeshStandardMaterial => {
    const hit = matCache.get(m);
    if (hit) return hit;

    let std = toStandardMaterial(m, anisotropy);
    const matName = std.name || '';
    if (clearcoatSet?.has(matName)) {
      std = upgradeToClearcoat(std);
    }
    if (repaint && Object.prototype.hasOwnProperty.call(repaint, matName)) {
      std.color.set(repaint[matName]);
    }
    if (emissiveSet?.has(matName)) {
      if (std.emissive.r === 0 && std.emissive.g === 0 && std.emissive.b === 0) {
        std.emissive.copy(std.color);
      }
      if (!seenEmissive.has(std.uuid)) {
        seenEmissive.add(std.uuid);
        emissiveMats.push(std);
      }
    }
    matCache.set(m, std);
    return std;
  };

  inner.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;

    if (Array.isArray(mesh.material)) {
      const converted = mesh.material.map((m) => convertMat(m));
      if (stripSet && converted.every((m) => stripSet.has(m.name))) {
        mesh.visible = false;
        return;
      }
      mesh.material = converted;
    } else if (mesh.material) {
      if (stripSet?.has(mesh.material.name)) {
        mesh.visible = false;
        return;
      }
      mesh.material = convertMat(mesh.material);
    }
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
  });

  const group = new THREE.Group();
  group.add(inner);

  if (opts.rotateY) inner.rotation.y = opts.rotateY;
  group.updateMatrixWorld(true);

  const box = new THREE.Box3().setFromObject(inner, true);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);

  let scale = 1;
  if (opts.targetLength && opts.targetLength > 0) {
    const horiz = Math.max(size.x, size.z);
    if (horiz > 1e-5) scale = opts.targetLength / horiz;
  } else if (opts.targetHeight && opts.targetHeight > 0) {
    if (size.y > 1e-5) scale = opts.targetHeight / size.y;
  }

  if (scale !== 1) {
    inner.scale.multiplyScalar(scale);
    group.updateMatrixWorld(true);
    box.setFromObject(inner, true);
  }

  box.getCenter(center);
  box.getSize(size);
  const groundY = opts.groundY ?? 0;
  inner.position.x -= center.x;
  inner.position.z -= center.z;
  inner.position.y += groundY - box.min.y;
  group.updateMatrixWorld(true);

  return {
    group,
    animations: gltf.animations,
    emissiveMats,
    size,
  };
}

/**
 * Bakes child local transforms into BufferGeometries and merges meshes sharing the same material
 * so callers can render large fleets of vehicles/boats/props as batched InstancedMeshes.
 */
export function extractInstancedMeshes(
  group: THREE.Object3D
): { geometry: THREE.BufferGeometry; material: THREE.Material }[] {
  group.updateMatrixWorld(true);
  const invRoot = new THREE.Matrix4().copy(group.matrixWorld).invert();
  const relMat = new THREE.Matrix4();

  const buckets = new Map<string, { material: THREE.Material; geos: THREE.BufferGeometry[] }>();

  group.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.visible || Array.isArray(mesh.material)) return;
    const mat = mesh.material as THREE.Material;
    const stdMat = (mat as THREE.MeshStandardMaterial).isMeshStandardMaterial
      ? mat
      : toStandardMaterial(mat, quality.anisotropy);

    relMat.multiplyMatrices(invRoot, mesh.matrixWorld);
    const g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
    if (!g.attributes.position) {
      g.dispose();
      return;
    }
    // Dequantize KHR_mesh_quantization Int16/Int8/Uint16 attributes to Float32 before baking transforms
    const ensureFloat32 = (name: string) => {
      const attr = g.attributes[name] as THREE.BufferAttribute | THREE.InterleavedBufferAttribute | undefined;
      if (!attr) return;
      if ((attr as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute || !(attr.array instanceof Float32Array)) {
        const itemSize = attr.itemSize;
        const arr = new Float32Array(attr.count * itemSize);
        for (let i = 0; i < attr.count; i++) {
          for (let k = 0; k < itemSize; k++) arr[i * itemSize + k] = attr.getComponent(i, k);
        }
        g.setAttribute(name, new THREE.BufferAttribute(arr, itemSize));
      }
    };
    ensureFloat32('position');
    if (g.attributes.normal) ensureFloat32('normal');
    if (g.attributes.uv) ensureFloat32('uv');
    if (g.attributes.color) ensureFloat32('color');
    if (!g.attributes.normal) g.computeVertexNormals();
    const count = g.attributes.position.count;
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    if (stdMat.vertexColors) {
      if (!g.attributes.color) {
        g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(count * 3).fill(1), 3));
      }
    } else {
      g.deleteAttribute('color');
    }
    // Strip extra attributes (joints, weights, custom) so mergeGeometries never rejects mixed primitives
    for (const key of Object.keys(g.attributes)) {
      if (key !== 'position' && key !== 'normal' && key !== 'uv' && key !== 'color') {
        g.deleteAttribute(key);
      }
    }
    g.morphAttributes = {};
    g.applyMatrix4(relMat);

    // Fix triangle winding if child transform mirrors geometry
    if (relMat.determinant() < 0) {
      for (const attr of Object.values(g.attributes) as THREE.BufferAttribute[]) {
        for (let i = 0; i < count; i += 3) {
          for (let k = 0; k < attr.itemSize; k++) {
            const tmp = attr.getComponent(i, k);
            attr.setComponent(i, k, attr.getComponent(i + 1, k));
            attr.setComponent(i + 1, k, tmp);
          }
        }
      }
    }

    const key = stdMat.uuid;
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { material: stdMat, geos: [] };
      buckets.set(key, bucket);
    }
    bucket.geos.push(g);
  });

  const out: { geometry: THREE.BufferGeometry; material: THREE.Material }[] = [];
  for (const { material, geos } of buckets.values()) {
    const merged = geos.length === 1 ? geos[0] : mergeGeometries(geos, false);
    if (merged) {
      if (geos.length > 1) geos.forEach((g) => g.dispose());
      merged.computeBoundingSphere();
      merged.computeBoundingBox();
      out.push({ geometry: merged, material });
    } else {
      // Fallback: emit individually if attribute layouts somehow diverged
      for (const g of geos) {
        g.computeBoundingSphere();
        g.computeBoundingBox();
        out.push({ geometry: g, material });
      }
    }
  }
  return out;
}

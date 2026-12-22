import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Assets } from '../render/Assets';
import { facadeUniforms } from '../world/facadeMaterial';
import { loft, merge, part, KIND } from '../render/models';

const textureCache = new Map<string, THREE.CanvasTexture>();

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

/** Soft radial glow sprite for fire, sparks, water spray, beacons, lanterns */
export function getGlowSpriteTexture(): THREE.CanvasTexture {
  const key = 'glow-sprite';
  const hit = textureCache.get(key);
  if (hit) return hit;

  const [canvas, ctx] = makeCanvas(128, 128);
  const grad = ctx.createRadialGradient(64, 64, 2, 64, 64, 62);
  grad.addColorStop(0.0, 'rgba(255,255,255,1.0)');
  grad.addColorStop(0.22, 'rgba(255,250,235,0.9)');
  grad.addColorStop(0.5, 'rgba(255,220,170,0.42)');
  grad.addColorStop(0.8, 'rgba(255,180,100,0.12)');
  grad.addColorStop(1.0, 'rgba(255,160,80,0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  textureCache.set(key, tex);
  return tex;
}

/** Brushed golden dragon scale/panel texture */
export function getDragonScaleTexture(): THREE.CanvasTexture {
  const key = 'dragon-scale';
  const hit = textureCache.get(key);
  if (hit) return hit;

  const [canvas, ctx] = makeCanvas(256, 256);
  ctx.fillStyle = '#e5a922';
  ctx.fillRect(0, 0, 256, 256);

  // Subtle overlapping scale diamonds + panel seams
  const step = 32;
  for (let row = -1; row < 9; row++) {
    for (let col = -1; col < 9; col++) {
      const cx = col * step + (row % 2 === 0 ? 0 : step * 0.5);
      const cy = row * step * 0.85;
      const g = ctx.createRadialGradient(cx, cy - 4, 2, cx, cy, 20);
      g.addColorStop(0, '#ffd452');
      g.addColorStop(0.65, '#d99816');
      g.addColorStop(1, '#9c6609');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, cy, 18, 0, Math.PI);
      ctx.fill();
      ctx.strokeStyle = 'rgba(110, 68, 4, 0.45)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(16, 2);
  tex.colorSpace = THREE.SRGBColorSpace;
  textureCache.set(key, tex);
  return tex;
}

/** Multi-lane bridge asphalt deck texture (U = across width, V = along span) */
export function getBridgeAsphaltTexture(lanes: 4 | 6 = 6): THREE.CanvasTexture {
  const key = `bridge-asphalt-${lanes}`;
  const hit = textureCache.get(key);
  if (hit) return hit;

  // Drawn at 2048 px across the deck so lane paint stays ~1.5 cm sharp at rider height
  const [canvas, ctx] = makeCanvas(2048, 1024);
  const W = 2048, H = 1024;
  ctx.fillStyle = '#54565a';
  ctx.fillRect(0, 0, W, H);
  const walk = W * 0.086;
  const midW = lanes === 6 ? W * 0.133 : W * 0.02;
  const inner0 = walk + 10, inner1 = W / 2 - midW / 2;
  const per = lanes === 6 ? 3 : 2;
  const lw = (inner1 - inner0) / per;
  // Polished wheel tracks
  for (const base of [inner0, W / 2 + midW / 2]) {
    for (let l = 0; l < per; l++) {
      for (const f of [0.27, 0.73]) {
        const cx = base + lw * (l + f);
        const g = ctx.createLinearGradient(cx - lw * 0.17, 0, cx + lw * 0.17, 0);
        g.addColorStop(0, 'rgba(30,31,33,0)');
        g.addColorStop(0.5, 'rgba(30,31,33,0.38)');
        g.addColorStop(1, 'rgba(30,31,33,0)');
        ctx.fillStyle = g;
        ctx.fillRect(cx - lw * 0.17, 0, lw * 0.34, H);
      }
    }
  }
  // Red clay pavers in running bond, as on all four real bridges
  const pave = (x0: number, w: number) => {
    ctx.fillStyle = '#6d4438';
    ctx.fillRect(x0, 0, w, H);
    const tw = W * 0.0085, th = tw * 0.62;
    for (let r = 0; r * th < H; r++) for (let c = -1; c * tw < w; c++) {
      const v = Math.random();
      const bx = Math.max(x0, x0 + (c + (r % 2) * 0.5) * tw + 1);
      const bw = Math.min(x0 + w, x0 + (c + 1 + (r % 2) * 0.5) * tw) - bx;
      if (bw <= 0) continue;
      ctx.fillStyle = `rgb(${146 + v * 34},${78 + v * 24},${62 + v * 20})`;
      ctx.fillRect(bx, r * th + 1, bw, th - 1.5);
    }
  };
  pave(0, walk);
  pave(W - walk, walk);
  ctx.fillStyle = '#a9a7a1';
  ctx.fillRect(walk - 8, 0, 14, H);
  ctx.fillRect(W - walk - 6, 0, 14, H);
  if (lanes === 6) pave(W / 2 - midW / 2, midW);
  else {
    ctx.fillStyle = '#6e6d69';
    ctx.fillRect(W / 2 - midW / 2, 0, midW, H);
  }
  ctx.fillStyle = '#d2d0c8';
  const line = Math.max(6, W * 0.0036);
  ctx.fillRect(inner0 + 12, 0, line, H);
  ctx.fillRect(W - inner0 - 12 - line, 0, line, H);
  ctx.fillStyle = '#c0902e';
  for (const x of [inner1 - 14, W - inner1 + 8]) ctx.fillRect(x, 0, line, H);
  if (lanes === 4) {
    ctx.fillRect(W / 2 - line * 1.6, 0, line, H);
    ctx.fillRect(W / 2 + line * 0.6, 0, line, H);
  }
  ctx.fillStyle = '#d2d0c8';
  for (let l = 1; l < per; l++) {
    for (const x of [inner0 + lw * l, W - inner0 - lw * l]) for (const y of [90, 602]) ctx.fillRect(x - line / 2, y, line, 190);
  }
  // Worn paint and grime
  for (let i = 0; i < 26000; i++) {
    const v = 60 + Math.random() * 50;
    ctx.fillStyle = `rgba(${v},${v},${v + 2},${0.05 + Math.random() * 0.2})`;
    ctx.fillRect(Math.random() * W, Math.random() * H, 1 + Math.random() * 3, 1 + Math.random() * 7);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  tex.colorSpace = THREE.SRGBColorSpace;
  textureCache.set(key, tex);
  return tex;
}

/** Curtain wall glass facade + matching emissive night window map */
export function getTowerGlassTextures(): {
  map: THREE.CanvasTexture;
  emissiveMap: THREE.CanvasTexture;
} {
  const key = 'tower-glass';
  const hitMap = textureCache.get(key + '-map');
  const hitEm = textureCache.get(key + '-em');
  if (hitMap && hitEm) return { map: hitMap, emissiveMap: hitEm };

  const [canvas, ctx] = makeCanvas(512, 512);
  const [eCanvas, eCtx] = makeCanvas(512, 512);

  // Daytime blue-teal glass gradient
  const g = ctx.createLinearGradient(0, 0, 0, 512);
  g.addColorStop(0, '#4f8db8');
  g.addColorStop(0.5, '#3b739c');
  g.addColorStop(1, '#285578');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 512, 512);

  eCtx.fillStyle = '#040914';
  eCtx.fillRect(0, 0, 512, 512);

  const cols = 16;
  const rows = 24;
  const cw = 512 / cols;
  const rh = 512 / rows;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const shade = 0.78 + Math.random() * 0.42;
      const b = Math.min(255, Math.round(175 * shade));
      const gr = Math.min(255, Math.round(125 * shade));
      const rd = Math.min(255, Math.round(72 * shade));
      ctx.fillStyle = `rgb(${rd},${gr},${b})`;
      ctx.fillRect(c * cw + 2, r * rh + 2, cw - 4, rh - 5);

      const lit = Math.random();
      if (lit > 0.56) {
        const warm = Math.random() > 0.32;
        eCtx.fillStyle = warm
          ? `rgba(255, ${198 + Math.floor(Math.random() * 45)}, ${120 + Math.floor(Math.random() * 45)}, ${0.55 + Math.random() * 0.45})`
          : `rgba(170, 225, 255, ${0.4 + Math.random() * 0.4})`;
        eCtx.fillRect(c * cw + 3, r * rh + 3, cw - 6, rh - 7);
      }
    }
    // Floor slab horizontal mullion
    ctx.fillStyle = 'rgba(225, 236, 244, 0.85)';
    ctx.fillRect(0, r * rh, 512, 3);
  }
  // Vertical mullions
  ctx.fillStyle = 'rgba(210, 224, 235, 0.35)';
  for (let c = 0; c < cols; c++) {
    ctx.fillRect(c * cw, 0, 2, 512);
  }

  const map = new THREE.CanvasTexture(canvas);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  const emissiveMap = new THREE.CanvasTexture(eCanvas);
  emissiveMap.wrapS = THREE.RepeatWrapping;
  emissiveMap.wrapT = THREE.RepeatWrapping;
  emissiveMap.colorSpace = THREE.SRGBColorSpace;
  textureCache.set(key + '-map', map);
  textureCache.set(key + '-em', emissiveMap);
  return { map, emissiveMap };
}

/** Smooth arch profile from abutment (t=0,1) to bridge peak (t=0.5) */
export function bridgeArchY(t: number, startY: number, endY: number, peakY: number): number {
  const clamped = Math.max(0, Math.min(1, t));
  const base = startY + (endY - startY) * clamped;
  const arch = Math.pow(Math.sin(clamped * Math.PI), 0.82);
  return base + Math.max(0, peakY - base) * arch;
}

export interface BridgeDeckOptions {
  length: number;
  width: number;
  startY: number;
  endY: number;
  peakY: number;
  segments?: number;
  lanes?: 4 | 6;
  girderDepth?: number;
  pierPositions?: number[]; // normalized 0..1 along span
  pierWidthFactor?: number;
  deckColor?: number;
  concreteColor?: number;
  railingColor?: number;
  hasApproachWalls?: boolean;
  /** Stretch with railings, in meters from the start (default: the whole deck) */
  rails?: [number, number];
  /** Optional custom profile callback (overrides bridgeArchY if passed) */
  heightAt?: (t: number) => number;
  /** Extra girder depth over the piers, as a fraction of girderDepth */
  haunch?: number;
  /** Colour of the box girder below the concrete deck slab */
  girderColor?: number;
  /** Railing post colour; handrails are brushed steel in `railingColor` */
  postColor?: number;
  /** Height of the raised, kerbed median (0 = painted only) */
  medianHeight?: number;
  /** Night floodlight colour on piers and girder */
  floodColor?: number;
  /** Da Nang's crescent-and-banner lamp posts */
  lampOrnament?: boolean;
}

/** Night floodlighting: spots along the bridge, strongest near `yBright` and fading over `fade` metres */
export function floodlit<T extends THREE.MeshStandardMaterial>(mat: T, color: number, strength: number, yBright: number, fade: number, spacing = 0): T {
  const c = new THREE.Color(color);
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uNight = facadeUniforms.uNight;
    sh.uniforms.uFlood = { value: c };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vFl;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
vec4 flP = vec4(transformed, 1.0);
#ifdef USE_INSTANCING
flP = instanceMatrix * flP;
#endif
vFl = (modelMatrix * flP).xyz;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vFl; uniform float uNight; uniform vec3 uFlood;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
totalEmissiveRadiance += diffuseColor.rgb * uFlood * uNight * ${strength.toFixed(2)} * exp(-abs(vFl.y - ${yBright.toFixed(1)}) / ${fade.toFixed(1)})${spacing > 0 ? ` * (0.35 + 0.65 * pow(0.5 + 0.5 * cos(vFl.x * ${(6.28318 / spacing).toFixed(4)}), 2.0))` : ''};`);
  };
  mat.customProgramCacheKey = () => `flood|${strength}|${yBright}|${fade}|${spacing}`;
  return mat;
}

/** Sweeps an open cross-section [z, y below deck] along the span with crisp edges */
function sweepSection(length: number, segments: number, heightAt: (t: number) => number, section: (t: number) => [number, number][], from = 0, to = 1): THREE.BufferGeometry {
  const pos: number[] = [];
  const at = (i: number) => {
    const t = from + ((to - from) * i) / segments;
    const y = heightAt(t);
    return section(t).map(([z, dy]) => [(t - 0.5) * length, y + dy, z]);
  };
  let a = at(0);
  for (let i = 0; i < segments; i++) {
    const b = at(i + 1);
    for (let k = 0; k < a.length - 1; k++) pos.push(...a[k], ...a[k + 1], ...b[k], ...b[k], ...a[k + 1], ...b[k + 1]);
    a = b;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

let detailMat: THREE.MeshStandardMaterial | null = null;

/** Tags small bridge parts with colour and metalness so they share one material and one draw call */
export function detailPart(geo: THREE.BufferGeometry, color: number, metal: number): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const n = g.attributes.position.count;
  const c = new THREE.Color(color);
  const col = new Uint8Array(n * 4);
  col.set([c.r * 255 + 0.5, c.g * 255 + 0.5, c.b * 255 + 0.5, metal * 255]);
  new Uint32Array(col.buffer).fill(new Uint32Array(col.buffer)[0]);
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', g.attributes.position);
  out.setAttribute('normal', g.attributes.normal);
  out.setAttribute('aTint', new THREE.BufferAttribute(col, 4, true));
  return out;
}

/** Wraps merged `detailPart` geometry so it is skipped beyond `far` metres */
export function detailLod(geo: THREE.BufferGeometry, at: THREE.Vector3, far: number): THREE.LOD {
  if (!detailMat) {
    detailMat = new THREE.MeshStandardMaterial({ roughness: 0.42, metalness: 1, side: THREE.DoubleSide });
    detailMat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 aTint; varying vec4 vTint;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvTint = aTint;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec4 vTint;')
        .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= vTint.rgb;')
        .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = metalness * vTint.a;');
    };
  }
  const mesh = new THREE.Mesh(geo, detailMat);
  mesh.receiveShadow = true;
  const lod = new THREE.LOD();
  lod.position.copy(at);
  lod.addLevel(mesh, 0);
  lod.addLevel(new THREE.Object3D(), far);
  return lod;
}

/** Slender wall pier that flares into a hammerhead under the girder, standing on a waterline pile cap */
export function flaredPier(topY: number, depth: number, topWidth: number, stemWidth: number, bottomY = -7): THREE.BufferGeometry {
  const h = topY - bottomY, flare = Math.min(h * 0.42, 7);
  const ring = (y: number, rx: number, ry: number, n = 5) => ({ c: [0, y, 0] as [number, number, number], rx, ry, n });
  const rings = [ring(bottomY, depth * 0.62, stemWidth * 0.53), ring(topY - flare, depth * 0.5, stemWidth * 0.5)];
  for (let i = 1; i <= 6; i++) {
    const f = i / 6, e = f * f * (3 - 2 * f) * 0.55 + f * f * 0.45;
    rings.push(ring(topY - flare + flare * f * 0.84, depth * (0.5 + 0.12 * e), THREE.MathUtils.lerp(stemWidth, topWidth, e) / 2));
  }
  rings.push(ring(topY, depth * 0.62, topWidth / 2));
  const stem = loft(rings, 'y', 28);
  const cap = loft([ring(-3, depth * 0.95, stemWidth * 0.66, 3), ring(1.5, depth * 0.95, stemWidth * 0.66, 3), ring(1.9, depth * 0.86, stemWidth * 0.62, 3)], 'y', 28);
  return crease(stem, cap);
}

/** Merges parts, keeping rounded faces smooth and edges sharper than about 40 degrees hard */
export function crease(...parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const flat = parts.map((g) => {
    const n = g.index ? g.toNonIndexed() : g.clone();
    for (const k of Object.keys(n.attributes)) if (k !== 'position') n.deleteAttribute(k);
    return n;
  });
  const g = mergeGeometries(flat)!;
  const pos = g.attributes.position.array, count = pos.length / 3;
  const face = new Float32Array(pos.length), at = new Map<number, number[]>();
  for (let i = 0; i < count; i += 3) {
    const o = i * 3;
    const ax = pos[o + 3] - pos[o], ay = pos[o + 4] - pos[o + 1], az = pos[o + 5] - pos[o + 2];
    const bx = pos[o + 6] - pos[o], by = pos[o + 7] - pos[o + 1], bz = pos[o + 8] - pos[o + 2];
    const x = ay * bz - az * by, y = az * bx - ax * bz, z = ax * by - ay * bx, l = Math.hypot(x, y, z) || 1;
    for (let k = 0; k < 3; k++) {
      face.set([x / l, y / l, z / l], o + k * 3);
      // Centimetre grid packed into one number: +-1300 m along, +-650 m up and across
      const key = Math.round(pos[o + k * 3] * 100 + 131072) * 2 ** 34 + Math.round(pos[o + k * 3 + 1] * 100 + 65536) * 2 ** 17 + Math.round(pos[o + k * 3 + 2] * 100 + 65536);
      const list = at.get(key);
      if (list) list.push(i + k);
      else at.set(key, [i + k]);
    }
  }
  const nor = new Float32Array(pos.length);
  for (const list of at.values()) for (const i of list) {
    let x = 0, y = 0, z = 0;
    for (const j of list) {
      if (face[i * 3] * face[j * 3] + face[i * 3 + 1] * face[j * 3 + 1] + face[i * 3 + 2] * face[j * 3 + 2] < 0.765) continue;
      x += face[j * 3];
      y += face[j * 3 + 1];
      z += face[j * 3 + 2];
    }
    const l = Math.hypot(x, y, z) || 1;
    nor.set([x / l, y / l, z / l], i * 3);
  }
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  return g;
}

/** Repeats a small part at [x, y, z, turned half round?] as one geometry */
function scatter(geo: THREE.BufferGeometry, spots: [number, number, number, boolean][]): THREE.BufferGeometry {
  const src = geo.index ? geo.toNonIndexed() : geo;
  const out = new THREE.BufferGeometry();
  const p = src.attributes.position.array, q = src.attributes.normal.array, n = p.length;
  const pos = new Float32Array(n * spots.length), nor = new Float32Array(n * spots.length);
  spots.forEach(([x, y, z, flip], s) => {
    const f = flip ? -1 : 1;
    for (let i = 0, o = s * n; i < n; i += 3, o += 3) {
      pos[o] = p[i] * f + x;
      pos[o + 1] = p[i + 1] + y;
      pos[o + 2] = p[i + 2] * f + z;
      nor[o] = q[i] * f;
      nor[o + 1] = q[i + 1];
      nor[o + 2] = q[i + 2] * f;
    }
  });
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  return out;
}

/**
 * Builds a complete curved bridge deck along local +X (centered at x=0, z=0),
 * with textured roadway, sidewalks, box girder underside, guardrails, and river piers.
 */
export function buildBridgeDeck(opts: BridgeDeckOptions): {
  group: THREE.Group;
  heightAt: (t: number) => number;
  railingGlowMeshes: THREE.Mesh[];
} {
  const {
    length,
    width,
    startY,
    endY,
    peakY,
    segments = 48,
    lanes = 4,
    girderDepth = 2.4,
    pierPositions = [0.22, 0.36, 0.5, 0.64, 0.78],
    pierWidthFactor = 0.72,
    concreteColor = 0xd8dce0,
    railingColor = 0xe8edf2,
    hasApproachWalls = true,
    haunch = 0,
    girderColor = concreteColor,
    postColor = 0xe4e8ec,
    medianHeight = 0,
    floodColor,
    lampOrnament = false,
  } = opts;

  const heightAt = opts.heightAt ?? ((t: number) => bridgeArchY(t, startY, endY, peakY));
  const group = new THREE.Group();
  const halfL = length / 2;
  const halfW = width / 2;

  // --- Roadway Top Surface (custom curved ribbon with exact UVs) ---
  const topPositions: number[] = [];
  const topUvs: number[] = [];
  const topIndices: number[] = [];
  const mw = (width * 0.133) / 2;
  // [z from, z to, height above the road]; a raised median replaces the strip of road beneath it
  const strips: [number, number, number][] = medianHeight > 0
    ? [[-halfW, -mw, 0], [-mw + 0.4, mw - 0.4, medianHeight - 0.06], [mw, halfW, 0]]
    : [[-halfW, halfW, 0]];
  for (const [z0, z1, dy] of strips) {
    const first = topPositions.length / 3;
    for (let i = 0; i <= segments; i++) {
      const t = i / segments;
      const x = -halfL + t * length;
      const y = heightAt(t) + dy;
      topPositions.push(x, y, z0, x, y, z1);
      const v = (t * length) / 28;
      topUvs.push(z0 / width + 0.5, v, z1 / width + 0.5, v);
      if (i < segments) {
        const a = first + i * 2;
        topIndices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
  }
  const topGeo = new THREE.BufferGeometry();
  topGeo.setAttribute('position', new THREE.Float32BufferAttribute(topPositions, 3));
  topGeo.setAttribute('uv', new THREE.Float32BufferAttribute(topUvs, 2));
  topGeo.setIndex(topIndices);
  topGeo.computeVertexNormals();

  const deckTex = getBridgeAsphaltTexture(lanes).clone();
  deckTex.needsUpdate = true;
  const topMat = new THREE.MeshStandardMaterial({
    map: deckTex,
    normalMap: Assets.surfaces.asphalt.nor,
    normalScale: new THREE.Vector2(0.7, 0.7),
    roughness: 0.82,
    metalness: 0,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  // Photographic asphalt grain in world space on top of the painted lane layout
  topMat.onBeforeCompile = (sh) => {
    sh.uniforms.uNight = facadeUniforms.uNight;
    sh.uniforms.tAs = { value: Assets.surfaces.asphalt.diff };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWd;').replace('#include <fog_vertex>', '#include <fog_vertex>\nvWd = (modelMatrix * vec4(position, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWd; uniform sampler2D tAs; uniform float uNight;')
      .replace('#include <emissivemap_fragment>', `{ float ed = min(vMapUv.x, 1.0 - vMapUv.x) * ${width.toFixed(1)}; float al = (fract(vMapUv.y) - 0.5) * 28.0; float r2 = al * al * 0.55 + (ed - 3.4) * (ed - 3.4); totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.70, 0.40) * uNight * 0.75 / (1.0 + r2 * 0.030) / (1.0 + r2 * 0.012); }`)
      .replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.rgb *= mix(vec3(1.0), texture2D(tAs, vWd.xz / 3.7).rgb * texture2D(tAs, vWd.zx / 19.0).rgb / 0.0037, 0.62);')
      .replace('#include <normal_fragment_maps>', 'vec2 an = texture2D(normalMap, vWd.xz / 3.7).xy * 2.0 - 1.0; normal = normalize(normal + (viewMatrix * vec4(an.x, 0.0, -an.y, 0.0)).xyz * 0.6 * (1.0 - smoothstep(20.0, 150.0, length(vViewPosition))));');
  };
  const topMesh = new THREE.Mesh(topGeo, topMat);
  topMesh.receiveShadow = true;
  topMesh.castShadow = false;
  group.add(topMesh);

  // --- Deck slab with parapet fascia, cantilever brackets and a haunched box girder ---
  const sideW = halfW;
  const slab = 0.95;
  const deepAt = (t: number) => {
    let k = 0;
    for (const p of pierPositions) k = Math.max(k, 1 - Math.min(1, (Math.abs(t - p) * length) / 34));
    return girderDepth * (1 + haunch * k * k);
  };
  const concreteMat = new THREE.MeshStandardMaterial({ color: concreteColor, roughness: 0.78, metalness: 0.02, side: THREE.DoubleSide });
  const girderMat = new THREE.MeshStandardMaterial({ color: girderColor, roughness: 0.62, metalness: 0.12, side: THREE.DoubleSide });
  if (floodColor !== undefined) floodlit(girderMat, floodColor, 1.0, peakY - girderDepth, 9, 24);

  const slabGeo = sweepSection(length, segments, heightAt, () => [
    [halfW - 0.55, 0.0], [halfW - 0.55, 0.26], [halfW, 0.26], [halfW, -slab], [halfW * 0.6, -slab - 0.35],
    [-halfW * 0.6, -slab - 0.35], [-halfW, -slab], [-halfW, 0.26], [-halfW + 0.55, 0.26], [-halfW + 0.55, 0.0],
  ]);
  const slabMesh = new THREE.Mesh(slabGeo, concreteMat);
  slabMesh.castShadow = true;
  slabMesh.receiveShadow = true;
  group.add(slabMesh);

  const boxMesh = new THREE.Mesh(sweepSection(length, segments * 2, heightAt, (t) => {
    const d = deepAt(t);
    return [[halfW * 0.6, -slab - 0.3], [halfW * 0.42, -d], [-halfW * 0.42, -d], [-halfW * 0.6, -slab - 0.3]];
  }), girderMat);
  boxMesh.receiveShadow = true;
  group.add(boxMesh);

  const rib = new THREE.Shape();
  rib.moveTo(halfW * 0.97, -slab);
  rib.lineTo(halfW * 0.56, -slab - 0.2);
  rib.lineTo(halfW * 0.47, -girderDepth * 0.86);
  rib.lineTo(halfW * 0.62, -slab - 0.75);
  rib.lineTo(halfW * 0.97, -slab - 0.25);
  const ribGeo = new THREE.ExtrudeGeometry(rib, { depth: 0.36, bevelEnabled: false }).translate(0, 0, -0.18).rotateY(-Math.PI / 2);
  if (medianHeight > 0) {
    const h = medianHeight;
    const kerb = new THREE.Mesh(sweepSection(length, segments, heightAt, () => [[mw, 0], [mw - 0.06, h], [mw - 0.42, h], [mw - 0.42, h - 0.08]]), concreteMat);
    const kerb2 = new THREE.Mesh(sweepSection(length, segments, heightAt, () => [[-mw + 0.42, h - 0.08], [-mw + 0.42, h], [-mw + 0.06, h], [-mw, 0]]), concreteMat);
    for (const m of [kerb, kerb2]) {
      m.receiveShadow = true;
      group.add(m);
    }
  }

  // --- Side Curbs, Guardrails & Subtle Night Edge LED Strips ---
  const railGlowMeshes: THREE.Mesh[] = [];
  for (const side of [-1, 1]) {
    const ledPts: THREE.Vector3[] = [];
    for (let i = 0; i <= segments; i++) {
      const t = i / segments;
      ledPts.push(new THREE.Vector3(-halfL + t * length, heightAt(t) - 0.62, side * (sideW + 0.05)));
    }
    const ledCurve = new THREE.CatmullRomCurve3(ledPts);
    const ledMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xffd580,
      emissiveIntensity: 0.0,
      roughness: 0.3,
    });
    const ledMesh = new THREE.Mesh(new THREE.TubeGeometry(ledCurve, segments, 0.2, 5, false), ledMat);
    group.add(ledMesh);
    railGlowMeshes.push(ledMesh);

  }

  // Railings and brackets, one draw per 170 m chunk, dropped where they are under a pixel tall
  const [railFrom, railTo] = (opts.rails ?? [0, length]).map((m) => m / length);
  const chunks = Math.max(1, Math.round(length / 170));
  const postGeo = new THREE.BoxGeometry(0.07, 1.12, 0.17).translate(0, 0.56, 0);
  postGeo.applyMatrix4(new THREE.Matrix4().makeShear(0, 0, 0, 0.24, 0, 0));
  for (let c = 0; c < chunks; c++) {
    const parts: THREE.BufferGeometry[] = [];
    const t0 = c / chunks, t1 = (c + 1) / chunks, mid = (t0 + t1) / 2;
    const org = new THREE.Vector3((mid - 0.5) * length, heightAt(mid), 0);
    const spot = (t: number, dy: number, z: number, flip: boolean): [number, number, number, boolean] => [(t - 0.5) * length - org.x, heightAt(t) + dy - org.y, z, flip];
    const ribN = Math.floor(((t1 - t0) * length) / 7);
    const ribAt = Array.from({ length: ribN * 2 }, (_, i) => spot(t0 + ((t1 - t0) * ((i >> 1) + 0.5)) / ribN, 0, 0, i % 2 === 1));
    if (ribN) parts.push(detailPart(scatter(ribGeo, ribAt), girderColor, 0.1));
    const r0 = Math.max(t0, railFrom), r1 = Math.min(t1, railTo);
    if (r1 > r0) for (const side of [-1, 1]) {
      const n = Math.max(2, Math.round((segments / chunks) * ((r1 - r0) / (t1 - t0))));
      for (const [y, out, r, sides] of [[1.36, 0.16, 0.085, 6], [0.98, 0.02, 0.05, 5], [0.62, -0.08, 0.05, 5], [1.17, 0.09, 0.02, 3], [0.8, -0.03, 0.02, 3]] as const) {
        const pts = Array.from({ length: n + 1 }, (_, i) => {
          const t = r0 + ((r1 - r0) * i) / n;
          return new THREE.Vector3((t - 0.5) * length - org.x, heightAt(t) + y - org.y, side * (halfW - 0.3 + out));
        });
        parts.push(detailPart(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), n, r, sides, false), railingColor, 0.8));
      }
      const posts = Math.round(((r1 - r0) * length) / 3);
      const postAt = Array.from({ length: posts }, (_, i) => spot(r0 + ((r1 - r0) * (i + 0.5)) / posts, 0.25, side * (halfW - 0.4), side < 0));
      if (posts) parts.push(detailPart(scatter(postGeo, postAt), postColor, 0.15));
    }
    group.add(detailLod(mergeGeometries(parts)!, org, 650));
  }

  // --- Street lighting: tapered masts with a swept arm and flat LED head, one every 28 m per side ---
  const lampGeo = merge([
    ...(lampOrnament ? lampCrescents() : []),
    part(new THREE.CylinderGeometry(0.075, 0.13, 8.6, 10).translate(0, 4.3, 0), 0x6d747b, 0.4, 0.8),
    part(new THREE.CylinderGeometry(0.2, 0.24, 0.5, 10).translate(0, 0.25, 0), 0x565c62, 0.5, 0.7),
    part(new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(new THREE.Vector3(0, 8.5, 0), new THREE.Vector3(0, 9.5, 0.3), new THREE.Vector3(0, 9.55, 2.3)), 12, 0.055, 8), 0x6d747b, 0.4, 0.8),
    part(loft([{ c: [0, 9.56, 2.1], rx: 0.09, ry: 0.05 }, { c: [0, 9.57, 2.4], rx: 0.19, ry: 0.06, n: 4 }, { c: [0, 9.58, 3.1], rx: 0.17, ry: 0.045, n: 4 }, { c: [0, 9.58, 3.2], rx: 0.1, ry: 0.03 }], 'z', 12), 0x43494f, 0.4, 0.7),
    part(new THREE.BoxGeometry(0.27, 0.02, 0.62).translate(0, 9.51, 2.76), 0xfff0d6, 0.3, 0, KIND.head),
  ]);
  const lampMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.6 });
  lampMat.onBeforeCompile = (sh) => {
    sh.uniforms.uNight = facadeUniforms.uNight;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 aP; varying float vK;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvK = aP.z;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vK; uniform float uNight;').replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += vec3(1.0, 0.72, 0.42) * step(1.5, vK) * uNight * 14.0;');
  };
  // Beyond 190 m a mast is a pixel or two wide: swap to a 40-triangle stand-in that casts no shadow
  const lampFar = merge([
    part(new THREE.CylinderGeometry(0.075, 0.13, 8.7, 3, 1, true).translate(0, 4.35, 0), 0x6d747b, 0.4, 0.8),
    part(new THREE.BoxGeometry(0.1, 0.1, 2.4).rotateX(-0.4).translate(0, 9.1, 1.1), 0x6d747b, 0.4, 0.8),
    part(new THREE.BoxGeometry(0.32, 0.08, 1.0).translate(0, 9.56, 2.6), 0xfff0d6, 0.3, 0, KIND.head),
    ...(lampOrnament ? [part(new THREE.BoxGeometry(0.05, 2.3, 0.85).translate(0, 4.9, -0.55), 0xb8322c, 0.8, 0)] : []),
  ]);
  const lampN = Math.floor(length / 28);
  const lampCells = Math.max(1, Math.round(length / 230));
  const lampM = new THREE.Object3D();
  for (let c = 0; c < lampCells; c++) {
    const i0 = Math.floor((c * lampN) / lampCells), i1 = Math.floor(((c + 1) * lampN) / lampCells);
    const mid = ((i0 + i1) / 2) * 28 / length;
    const lod = new THREE.LOD();
    lod.position.set((mid - 0.5) * length, heightAt(mid), 0);
    [lampGeo, lampFar].forEach((geo, level) => {
      const mesh = new THREE.InstancedMesh(geo, lampMat, (i1 - i0) * 2);
      for (let i = 0; i < mesh.count; i++) {
        const t = (i0 + (i >> 1) + 0.5) * 28 / length, s = i % 2 ? 1 : -1;
        lampM.position.set((t - mid) * length, heightAt(t) - lod.position.y, s * (halfW - 0.75));
        lampM.rotation.set(0, s > 0 ? Math.PI : 0, 0);
        lampM.updateMatrix();
        mesh.setMatrixAt(i, lampM.matrix);
      }
      mesh.castShadow = level === 0;
      lod.addLevel(mesh, level * 190, 0.05);
    });
    group.add(lod);
  }

  // --- River Piers & Pile Caps ---
  const pierMat = new THREE.MeshStandardMaterial({ color: 0xcfd2d2, roughness: 0.82, metalness: 0 });
  if (floodColor !== undefined) floodlit(pierMat, floodColor, 1.0, peakY - girderDepth, 11);
  for (const t of pierPositions) {
    const pier = new THREE.Mesh(flaredPier(heightAt(t) - deepAt(t) + 0.25, 3.6, width * pierWidthFactor, width * pierWidthFactor * 0.6), pierMat);
    pier.position.x = -halfL + t * length;
    pier.receiveShadow = true;
    group.add(pier);
  }

  // --- Solid Approach Abutment Ramps (so ground transition looks anchored) ---
  if (hasApproachWalls) {
    for (const endT of [0.025, 0.975]) {
      const x = -halfL + endT * length;
      const y = heightAt(endT) - girderDepth * 0.5;
      const wall = new THREE.Mesh(new THREE.BoxGeometry(22, Math.max(4, y + 6), width * 0.98), concreteMat);
      wall.position.set(x, (y - 6) * 0.5, 0);
      wall.receiveShadow = true;
      group.add(wall);
    }
  }

  return { group, heightAt, railingGlowMeshes: railGlowMeshes };
}

/** Paired crescents and a street banner, the fittings on the real Dragon Bridge masts */
function lampCrescents(): THREE.BufferGeometry[] {
  const moon = (r: number, w: number, a0: number, a1: number) => {
    const s = new THREE.Shape();
    const n = 12;
    for (let i = 0; i <= n; i++) {
      const a = a0 + ((a1 - a0) * i) / n;
      if (i) s.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      else s.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    for (let i = n; i >= 0; i--) {
      const a = a0 + ((a1 - a0) * i) / n, q = r - w * Math.sin((i / n) * Math.PI);
      s.lineTo(Math.cos(a) * q, Math.sin(a) * q);
    }
    return new THREE.ExtrudeGeometry(s, { depth: 0.05, bevelEnabled: false }).rotateY(-Math.PI / 2);
  };
  return [
    part(moon(1.0, 0.34, -1.5, 1.5).translate(0, 7.4, -0.75), 0x9a8a5a, 0.4, 0.5),
    part(moon(0.62, 0.22, 1.7, 4.4).translate(0, 8.4, 0.75), 0x9a8a5a, 0.4, 0.5),
    part(new THREE.BoxGeometry(0.05, 2.3, 0.85).translate(0, 4.9, -0.55), 0xb8322c, 0.8, 0),
  ];
}

/** Smoothly cycles between a palette of RGB colors */
export function sampleColorPalette(palette: THREE.Color[], phase: number, out: THREE.Color): THREE.Color {
  const n = palette.length;
  const p = ((phase % 1) + 1) % 1;
  const scaled = p * n;
  const i0 = Math.floor(scaled) % n;
  const i1 = (i0 + 1) % n;
  const frac = scaled - Math.floor(scaled);
  const smooth = frac * frac * (3 - 2 * frac);
  return out.copy(palette[i0]).lerp(palette[i1], smooth);
}

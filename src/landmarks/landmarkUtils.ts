import * as THREE from 'three';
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
  // Granite-tiled walkways
  for (const x0 of [0, W - walk]) {
    ctx.fillStyle = '#8f8c86';
    ctx.fillRect(x0, 0, walk, H);
    const t = walk / 5;
    for (let r = 0; r < H / t; r++) for (let c = 0; c < 5; c++) {
      const v = 128 + Math.random() * 26;
      ctx.fillStyle = `rgb(${v + 4},${v},${v - 7})`;
      ctx.fillRect(x0 + c * t + 1.5, r * t + 1.5, t - 3, t - 3);
    }
  }
  ctx.fillStyle = '#a9a7a1';
  ctx.fillRect(walk - 8, 0, 14, H);
  ctx.fillRect(W - walk - 6, 0, 14, H);
  ctx.fillStyle = '#6e6d69';
  ctx.fillRect(W / 2 - midW / 2, 0, midW, H);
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
  } = opts;

  const heightAt = opts.heightAt ?? ((t: number) => bridgeArchY(t, startY, endY, peakY));
  const group = new THREE.Group();
  const halfL = length / 2;
  const halfW = width / 2;

  // --- Roadway Top Surface (custom curved ribbon with exact UVs) ---
  const topPositions: number[] = [];
  const topUvs: number[] = [];
  const topIndices: number[] = [];

  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const x = -halfL + t * length;
    const y = heightAt(t);
    topPositions.push(x, y, -halfW, x, y, halfW);
    const v = (t * length) / 28;
    topUvs.push(0, v, 1, v);
    if (i < segments) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      topIndices.push(a, b, c, b, d, c);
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

  // --- Structural Box Girder / Underside Deck Volume ---
  const boxVerts: number[] = [];
  const boxIdx: number[] = [];
  const sideW = halfW * 0.96;
  const botW = halfW * 0.72;
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const x = -halfL + t * length;
    const y = heightAt(t);
    // 4 vertices per ring: top-N, top-S, bot-S, bot-N
    boxVerts.push(
      x, y - 0.12, -sideW,
      x, y - 0.12, sideW,
      x, y - girderDepth, botW,
      x, y - girderDepth, -botW,
    );
  }
  for (let i = 0; i < segments; i++) {
    const b0 = i * 4;
    const b1 = (i + 1) * 4;
    // South flank (1-2)
    boxIdx.push(b0 + 1, b1 + 1, b0 + 2, b0 + 2, b1 + 1, b1 + 2);
    // Bottom (2-3)
    boxIdx.push(b0 + 2, b1 + 2, b0 + 3, b0 + 3, b1 + 2, b1 + 3);
    // North flank (3-0)
    boxIdx.push(b0 + 3, b1 + 3, b0 + 0, b0 + 0, b1 + 3, b1 + 0);
  }
  const boxGeo = new THREE.BufferGeometry();
  boxGeo.setAttribute('position', new THREE.Float32BufferAttribute(boxVerts, 3));
  boxGeo.setIndex(boxIdx);
  boxGeo.computeVertexNormals();

  const concreteMat = new THREE.MeshStandardMaterial({
    color: concreteColor,
    roughness: 0.72,
    metalness: 0.08,
    side: THREE.DoubleSide,
  });
  const boxMesh = new THREE.Mesh(boxGeo, concreteMat);
  boxMesh.castShadow = true;
  boxMesh.receiveShadow = true;
  group.add(boxMesh);

  // --- Side Curbs, Guardrails & Subtle Night Edge LED Strips ---
  const railMat = new THREE.MeshStandardMaterial({
    color: railingColor,
    roughness: 0.35,
    metalness: 0.6,
  });
  const railGlowMeshes: THREE.Mesh[] = [];
  for (const side of [-1, 1]) {
    const pts: THREE.Vector3[] = [];
    const curbPts: THREE.Vector3[] = [];
    const ledPts: THREE.Vector3[] = [];
    const [railFrom, railTo] = (opts.rails ?? [0, length]).map((m) => m / length);
    for (let i = 0; i <= segments; i++) {
      const rt = railFrom + (railTo - railFrom) * (i / segments);
      pts.push(new THREE.Vector3(-halfL + rt * length, heightAt(rt) + 1.15, side * (halfW - 0.25)));
      curbPts.push(new THREE.Vector3(-halfL + rt * length, heightAt(rt) + 0.22, side * (halfW - 0.25)));
      const t = i / segments;
      const x = -halfL + t * length;
      const y = heightAt(t);
      ledPts.push(new THREE.Vector3(x, y - 0.38, side * (sideW + 0.05)));
    }
    const railCurve = new THREE.CatmullRomCurve3(pts);
    const railMesh = new THREE.Mesh(new THREE.TubeGeometry(railCurve, segments, 0.14, 6, false), railMat);
    group.add(railMesh);

    const curbCurve = new THREE.CatmullRomCurve3(curbPts);
    const curbMesh = new THREE.Mesh(new THREE.TubeGeometry(curbCurve, segments, 0.26, 6, false), concreteMat);
    group.add(curbMesh);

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

    // Instanced vertical railing posts
    const postCount = Math.floor(((railTo - railFrom) * length) / 10) + 1;
    const postGeo = new THREE.BoxGeometry(0.16, 1.2, 0.16);
    const posts = new THREE.InstancedMesh(postGeo, railMat, postCount);
    const dummy = new THREE.Object3D();
    for (let p = 0; p < postCount; p++) {
      const t = railFrom + ((railTo - railFrom) * p) / (postCount - 1);
      const x = -halfL + t * length;
      const y = heightAt(t);
      dummy.position.set(x, y + 0.58, side * (halfW - 0.25));
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      posts.setMatrixAt(p, dummy.matrix);
    }
    posts.instanceMatrix.needsUpdate = true;
    group.add(posts);
  }

  // --- Street lighting: tapered masts with a swept arm and flat LED head, one every 28 m per side ---
  const lampGeo = merge([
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
  const lampN = Math.floor(length / 28);
  const lampPosts = new THREE.InstancedMesh(lampGeo, lampMat, lampN * 2);
  const lampM = new THREE.Object3D();
  for (let i = 0; i < lampN * 2; i++) {
    const t = ((i >> 1) + 0.5) * 28 / length;
    const s = i % 2 ? 1 : -1;
    lampM.position.set(-halfL + t * length, heightAt(t), s * (halfW - 0.75));
    lampM.rotation.set(0, s > 0 ? Math.PI : 0, 0);
    lampM.updateMatrix();
    lampPosts.setMatrixAt(i, lampM.matrix);
  }
  lampPosts.castShadow = true;
  group.add(lampPosts);

  // --- River Piers & Pile Caps ---
  const pierMat = new THREE.MeshStandardMaterial({
    color: 0xc2c7ce,
    roughness: 0.82,
    metalness: 0.05,
  });
  for (const t of pierPositions) {
    const x = -halfL + t * length;
    const topY = heightAt(t) - girderDepth + 0.3;
    const pierBottom = -7;
    const h = Math.max(2, topY - pierBottom);
    const pSpanZ = width * pierWidthFactor;

    // Twin elliptical-ish pier columns connected by cap beam
    const capBeam = new THREE.Mesh(new THREE.BoxGeometry(4.2, 1.8, pSpanZ), concreteMat);
    capBeam.position.set(x, topY - 0.8, 0);
    capBeam.castShadow = true;
    capBeam.receiveShadow = true;
    group.add(capBeam);

    for (const side of [-1, 1]) {
      const col = new THREE.Mesh(
        new THREE.CylinderGeometry(1.75, 2.25, h, 10),
        pierMat,
      );
      col.scale.set(1.3, 1, 0.9);
      col.position.set(x, pierBottom + h / 2, side * (pSpanZ * 0.32));
      col.castShadow = true;
      col.receiveShadow = true;
      group.add(col);
    }

    // Waterline concrete fender pile cap
    const fender = new THREE.Mesh(
      new THREE.CylinderGeometry(pSpanZ * 0.56, pSpanZ * 0.6, 2.4, 12),
      pierMat,
    );
    fender.scale.set(0.38, 1, 1.0);
    fender.position.set(x, 0.25, 0);
    fender.receiveShadow = true;
    group.add(fender);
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

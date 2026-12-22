import * as THREE from 'three';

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

  const [canvas, ctx] = makeCanvas(512, 256);
  // Realistic sunlit weathered slate-gray asphalt (not jet black!)
  ctx.fillStyle = '#4f5661';
  ctx.fillRect(0, 0, 512, 256);

  for (let i = 0; i < 4200; i++) {
    const x = Math.random() * 512;
    const y = Math.random() * 256;
    const s = 68 + Math.floor(Math.random() * 34);
    ctx.fillStyle = `rgb(${s},${s + 3},${s + 8})`;
    ctx.fillRect(x, y, 2, 2);
  }

  // Sidewalk edges (left/right light warm stone)
  ctx.fillStyle = '#c2c8d0';
  ctx.fillRect(0, 0, 44, 256);
  ctx.fillRect(512 - 44, 0, 44, 256);

  // Sidewalk curb lines
  ctx.fillStyle = '#e5e9ee';
  ctx.fillRect(44, 0, 5, 256);
  ctx.fillRect(512 - 49, 0, 5, 256);

  // Central median strip
  const midW = lanes === 6 ? 68 : 24;
  ctx.fillStyle = lanes === 6 ? '#d4b25c' : '#e5e9ee';
  ctx.fillRect(256 - midW / 2, 0, midW, 256);
  ctx.fillStyle = '#444b55';
  if (lanes === 6) {
    ctx.fillRect(256 - midW / 2 + 5, 0, midW - 10, 256);
  }

  // Outer white road edge lines
  ctx.fillStyle = '#eef2f5';
  ctx.fillRect(54, 0, 4, 256);
  ctx.fillRect(512 - 58, 0, 4, 256);

  // Dashed lane dividers per carriageway
  ctx.fillStyle = '#f2f4f7';
  const roadLeftStart = 58;
  const roadLeftEnd = 256 - midW / 2 - 4;
  const roadRightStart = 256 + midW / 2 + 4;
  const roadRightEnd = 512 - 58;
  const perSide = lanes === 6 ? 3 : 2;
  for (let l = 1; l < perSide; l++) {
    const lx = roadLeftStart + ((roadLeftEnd - roadLeftStart) * l) / perSide;
    const rx = roadRightStart + ((roadRightEnd - roadRightStart) * l) / perSide;
    for (let y = 16; y < 256; y += 64) {
      ctx.fillRect(lx - 2, y, 4, 34);
      ctx.fillRect(rx - 2, y, 4, 34);
    }
  }

  // Subtle median double yellow line for 4-lane bridges
  if (lanes === 4) {
    ctx.fillStyle = '#e7b52c';
    ctx.fillRect(251, 0, 3, 256);
    ctx.fillRect(258, 0, 3, 256);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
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
    roughness: 0.78,
    metalness: 0.08,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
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
    for (let i = 0; i <= segments; i++) {
      const t = i / segments;
      const x = -halfL + t * length;
      const y = heightAt(t);
      pts.push(new THREE.Vector3(x, y + 1.15, side * (halfW - 0.25)));
      curbPts.push(new THREE.Vector3(x, y + 0.22, side * (halfW - 0.25)));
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
    const postCount = Math.floor(length / 10) + 1;
    const postGeo = new THREE.BoxGeometry(0.16, 1.2, 0.16);
    const posts = new THREE.InstancedMesh(postGeo, railMat, postCount);
    const dummy = new THREE.Object3D();
    for (let p = 0; p < postCount; p++) {
      const t = p / (postCount - 1);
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

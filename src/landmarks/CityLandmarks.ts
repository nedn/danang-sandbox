import * as THREE from 'three';
import { Assets } from '../render/Assets';
import { latLonToWorld } from '../core/geo';
import { instantiateModel, MODEL_MANIFEST } from '../render/gltfAssets';
import { solidBox, solidRound } from './solids';
import type { WorldQuery } from '../core/types';
import { getGlowSpriteTexture, getTowerGlassTextures, sampleColorPalette } from './landmarkUtils';

const SUNWHEEL_PALETTE = [
  new THREE.Color(0xff3864),
  new THREE.Color(0xffcc29),
  new THREE.Color(0x00e5a0),
  new THREE.Color(0x3a86ff),
  new THREE.Color(0xb544ff),
];

interface WaterJetParticle {
  t: number;
  speed: number;
  jitterX: number;
  jitterZ: number;
}

/** Cached procedural CanvasTextures used exclusively by CityLandmarks */
const localTexCache = new Map<string, THREE.CanvasTexture>();

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

function getStainedGlassTextures(isRose: boolean): { map: THREE.CanvasTexture; em: THREE.CanvasTexture } {
  const key = isRose ? 'rose-glass' : 'lancet-glass';
  const hMap = localTexCache.get(key + '-m');
  const hEm = localTexCache.get(key + '-e');
  if (hMap && hEm) return { map: hMap, em: hEm };

  const size = 256;
  const [c, ctx] = makeCanvas(size, size);
  const [ec, ectx] = makeCanvas(size, size);
  const cx = size / 2;
  const cy = size / 2;
  const jewel = ['#c92a42', '#1d4ed8', '#eab308', '#0d9488', '#7e22ce', '#ea580c'];

  ctx.fillStyle = '#182032';
  ctx.fillRect(0, 0, size, size);
  ectx.fillStyle = '#080c18';
  ectx.fillRect(0, 0, size, size);

  if (isRose) {
    // 12-sector jewel rose mandala
    for (let ring = 3; ring >= 0; ring--) {
      const r = 24 + ring * 26;
      for (let i = 0; i < 12; i++) {
        const a0 = (i / 12) * Math.PI * 2;
        const a1 = ((i + 1) / 12) * Math.PI * 2;
        const col = jewel[(i + ring * 2) % jewel.length];
        for (const t of [ctx, ectx]) {
          t.beginPath();
          t.moveTo(cx, cy);
          t.arc(cx, cy, r, a0, a1);
          t.closePath();
          t.fillStyle = col;
          t.fill();
          t.strokeStyle = '#1a1e28';
          t.lineWidth = 4;
          t.stroke();
        }
      }
    }
    for (const t of [ctx, ectx]) {
      t.beginPath();
      t.arc(cx, cy, 18, 0, Math.PI * 2);
      t.fillStyle = '#fbbf24';
      t.fill();
      t.strokeStyle = '#1a1e28';
      t.lineWidth = 4;
      t.stroke();
    }
  } else {
    // Diamond leaded Gothic lancet stained glass
    const step = 32;
    for (let y = -step; y < size + step; y += step) {
      for (let x = -step; x < size + step; x += step) {
        const col = jewel[(Math.abs(Math.floor(x / step)) * 3 + Math.abs(Math.floor(y / step))) % jewel.length];
        for (const t of [ctx, ectx]) {
          t.beginPath();
          t.moveTo(x + step / 2, y);
          t.lineTo(x + step, y + step / 2);
          t.lineTo(x + step / 2, y + step);
          t.lineTo(x, y + step / 2);
          t.closePath();
          t.fillStyle = (Math.floor(x / step) + Math.floor(y / step)) % 3 === 0 ? col : '#334e8c';
          t.fill();
          t.strokeStyle = '#181c26';
          t.lineWidth = 3;
          t.stroke();
        }
      }
    }
  }

  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  const em = new THREE.CanvasTexture(ec);
  em.colorSpace = THREE.SRGBColorSpace;
  localTexCache.set(key + '-m', map);
  localTexCache.set(key + '-e', em);
  return { map, em };
}

function getTimberPlankTexture(): THREE.CanvasTexture {
  const key = 'pier-planks';
  const hit = localTexCache.get(key);
  if (hit) return hit;

  const [c, ctx] = makeCanvas(256, 256);
  ctx.fillStyle = '#7c5132';
  ctx.fillRect(0, 0, 256, 256);
  const rows = 12;
  const rh = 256 / rows;
  for (let r = 0; r < rows; r++) {
    const shade = 0.85 + Math.random() * 0.3;
    const red = Math.min(255, Math.round(138 * shade));
    const grn = Math.min(255, Math.round(92 * shade));
    const blu = Math.min(255, Math.round(58 * shade));
    ctx.fillStyle = `rgb(${red},${grn},${blu})`;
    ctx.fillRect(0, r * rh + 1.5, 256, rh - 3);
    ctx.fillStyle = '#3b2414';
    ctx.fillRect(0, r * rh, 256, 2);
    for (let g = 0; g < 10; g++) {
      ctx.fillStyle = `rgba(45,25,12,${0.08 + Math.random() * 0.12})`;
      ctx.fillRect(0, r * rh + 3 + Math.random() * (rh - 6), 256, 1);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  localTexCache.set(key, tex);
  return tex;
}

function getMarbleScaleBumpTexture(): THREE.CanvasTexture {
  const key = 'marble-scales';
  const hit = localTexCache.get(key);
  if (hit) return hit;

  const [c, ctx] = makeCanvas(256, 256);
  ctx.fillStyle = '#909090';
  ctx.fillRect(0, 0, 256, 256);
  const step = 32;
  for (let row = -1; row < 10; row++) {
    for (let col = -1; col < 9; col++) {
      const cx = col * step + (row % 2 === 0 ? 0 : step * 0.5);
      const cy = row * step * 0.78;
      const g = ctx.createRadialGradient(cx, cy - 3, 2, cx, cy, 17);
      g.addColorStop(0, '#ffffff');
      g.addColorStop(0.75, '#b8b8b8');
      g.addColorStop(1, '#383838');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, cy, 16, 0, Math.PI);
      ctx.fill();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(8, 3);
  localTexCache.set(key, tex);
  return tex;
}

function getPlazaRadialTexture(): THREE.CanvasTexture {
  const key = 'sunwheel-plaza';
  const hit = localTexCache.get(key);
  if (hit) return hit;

  const [c, ctx] = makeCanvas(512, 512);
  ctx.fillStyle = '#cfd5dc';
  ctx.fillRect(0, 0, 512, 512);
  const cx = 256, cy = 256;
  for (let r = 240; r > 20; r -= 26) {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = (Math.floor(r / 26) % 2 === 0) ? '#d6dce3' : '#b8c1cb';
    ctx.fill();
    ctx.strokeStyle = '#8b95a0';
    ctx.lineWidth = 2;
    ctx.stroke();
  }
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(a) * 255, cy + Math.sin(a) * 255);
    ctx.strokeStyle = '#929ca8';
    ctx.lineWidth = 2;
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  localTexCache.set(key, tex);
  return tex;
}

/** Pointed Gothic arch Shape (centered horizontally, y=0 at sill) */
function makeGothicArchShape(w: number, h: number, archH: number): THREE.Shape {
  const hw = w * 0.5;
  const springY = h - archH;
  const s = new THREE.Shape();
  s.moveTo(-hw, 0);
  s.lineTo(-hw, springY);
  s.quadraticCurveTo(-hw * 0.92, springY + archH * 0.62, 0, h);
  s.quadraticCurveTo(hw * 0.92, springY + archH * 0.62, hw, springY);
  s.lineTo(hw, 0);
  s.closePath();
  return s;
}

/** Hollow Gothic arch molding surround (outer pointed frame minus inner recessed opening) */
function makeGothicFrameGeo(outerW: number, outerH: number, archH: number, thickness: number, depth: number): THREE.ExtrudeGeometry {
  const outer = makeGothicArchShape(outerW, outerH, archH);
  const iw = outerW - thickness * 2;
  const ih = outerH - thickness;
  const ia = Math.max(0.2, archH - thickness * 0.7);
  const hole = new THREE.Path();
  const hhw = iw * 0.5;
  const springY = ih - ia;
  hole.moveTo(-hhw, 0);
  hole.lineTo(-hhw, springY);
  hole.quadraticCurveTo(-hhw * 0.92, springY + ia * 0.62, 0, ih);
  hole.quadraticCurveTo(hhw * 0.92, springY + ia * 0.62, hhw, springY);
  hole.lineTo(hhw, 0);
  hole.closePath();
  outer.holes.push(hole);
  const geo = new THREE.ExtrudeGeometry(outer, { depth, bevelEnabled: true, bevelSize: 0.05, bevelThickness: 0.05, bevelSegments: 1 });
  return geo;
}

/** Smooth tapered elliptical loft along a CatmullRomCurve3 */
function createTaperedLoft(
  stations: Array<{ pos: THREE.Vector3; rx: number; rz: number; scaleFn?: (angle: number) => number }>,
  radialSegs = 20,
  uvRepeatY = 2,
): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(stations.map((s) => s.pos));
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const ref = new THREE.Vector3(0, 0, 1);

  for (let i = 0; i < stations.length; i++) {
    const st = stations[i];
    const t = i / Math.max(1, stations.length - 1);
    const tangent = curve.getTangent(t).normalize();
    let sideZ = ref.clone().sub(tangent.clone().multiplyScalar(ref.dot(tangent)));
    if (sideZ.lengthSq() < 1e-4) sideZ.set(0, 0, 1);
    sideZ.normalize();
    const sideX = new THREE.Vector3().crossVectors(tangent, sideZ).normalize();

    for (let j = 0; j <= radialSegs; j++) {
      const a = (j / radialSegs) * Math.PI * 2;
      const mod = st.scaleFn ? st.scaleFn(a) : 1;
      const v = st.pos
        .clone()
        .addScaledVector(sideX, Math.cos(a) * st.rx * mod)
        .addScaledVector(sideZ, Math.sin(a) * st.rz * mod);
      positions.push(v.x, v.y, v.z);
      uvs.push(j / radialSegs, t * uvRepeatY);
    }
  }
  const stride = radialSegs + 1;
  for (let i = 0; i < stations.length - 1; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = i * stride + j;
      const b = a + 1;
      const c = (i + 1) * stride + j;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Authentic Vietnamese curved upturned pagoda roof (concave sagging slopes flaring skyward at hip corners,
 * upturned corner dragon finials & golden ridge crest). Reusable across Linh Ứng Pagoda & Sun Wheel pavilions.
 */
function buildCurvedPagodaRoof(
  baseW: number,
  baseD: number,
  topW: number,
  height: number,
  cornerFlare: number,
  tileMat: THREE.Material,
  ridgeMat: THREE.Material,
  goldMat: THREE.Material,
): THREE.Group {
  const grp = new THREE.Group();
  const hx = baseW * 0.5;
  const hz = baseD * 0.5;
  const rx = topW * 0.5;
  const uSegs = 28;
  const vSegs = 8;

  const evalCorner = (side: number, t: number, r: number): THREE.Vector3 => {
    // 0: +X/+Z, 1: -X/+Z, 2: -X/-Z, 3: +X/-Z
    const sx = side === 0 || side === 3 ? 1 : -1;
    const sz = side === 0 || side === 1 ? 1 : -1;
    const edgeX = THREE.MathUtils.lerp(rx, hx, r);
    const edgeZ = THREE.MathUtils.lerp(0.28, hz, r);
    // Concave sagging Vietnamese eave curve + dramatic corner sweep flare!
    const sag = Math.pow(1 - r, 1.48) * height;
    const lift = cornerFlare * r * r * Math.pow(Math.max(0, 1 - Math.abs(t - 0.5) * 2), 0.1) * 0; // kept per-vertex below
    void lift;
    return new THREE.Vector3(sx * edgeX, sag, sz * edgeZ);
  };
  void evalCorner;

  // Build 4 curved hip faces (front/back trapezoids + left/right triangles) sharing seamless corners
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const evalRoofPoint = (u: number, r: number): THREE.Vector3 => {
    // Parameterize perimeter u in [0..1] around rectangle (4 sides, smooth corner tip curl)
    const side = u * 4;
    let ex = 0, ez = 0;
    let cornerDist = 0; // 1 right at hip corner, 0 at mid-edge
    if (side < 1) {
      const s = side;
      ex = THREE.MathUtils.lerp(rx, hx, r) * THREE.MathUtils.lerp(-1, 1, s);
      ez = THREE.MathUtils.lerp(0.22, hz, r);
      cornerDist = Math.abs(s * 2 - 1);
    } else if (side < 2) {
      const s = side - 1;
      ex = THREE.MathUtils.lerp(rx, hx, r);
      ez = THREE.MathUtils.lerp(0.22, hz, r) * THREE.MathUtils.lerp(1, -1, s);
      cornerDist = Math.abs(s * 2 - 1);
    } else if (side < 3) {
      const s = side - 2;
      ex = THREE.MathUtils.lerp(rx, hx, r) * THREE.MathUtils.lerp(1, -1, s);
      ez = -THREE.MathUtils.lerp(0.22, hz, r);
      cornerDist = Math.abs(s * 2 - 1);
    } else {
      const s = side - 3;
      ex = -THREE.MathUtils.lerp(rx, hx, r);
      ez = THREE.MathUtils.lerp(0.22, hz, r) * THREE.MathUtils.lerp(-1, 1, s);
      cornerDist = Math.abs(s * 2 - 1);
    }
    const cPow = Math.pow(cornerDist, 2.2);
    const outStretch = 1.0 + cPow * r * r * 0.14;
    const baseSlopeY = Math.pow(1 - r, 1.55) * height;
    const upLift = cPow * r * r * cornerFlare;
    return new THREE.Vector3(ex * outStretch, baseSlopeY + upLift, ez * outStretch);
  };

  for (let v = 0; v <= vSegs; v++) {
    const r = v / vSegs;
    for (let i = 0; i <= uSegs; i++) {
      const pt = evalRoofPoint(i / uSegs, r);
      positions.push(pt.x, pt.y, pt.z);
      uvs.push((i / uSegs) * 8, r * 3);
    }
  }
  const stride = uSegs + 1;
  for (let v = 0; v < vSegs; v++) {
    for (let i = 0; i < uSegs; i++) {
      const a = v * stride + i;
      const b = a + 1;
      const c = (v + 1) * stride + i;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }
  const roofGeo = new THREE.BufferGeometry();
  roofGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  roofGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  roofGeo.setIndex(indices);
  roofGeo.computeVertexNormals();
  const roofMat = (tileMat as THREE.MeshStandardMaterial).clone();
  roofMat.side = THREE.DoubleSide;
  const roofMesh = new THREE.Mesh(roofGeo, roofMat);
  roofMesh.castShadow = true;
  roofMesh.receiveShadow = true;
  grp.add(roofMesh);

  // Main ceramic ridge beam & twin upturned golden finial dragons
  const ridge = new THREE.Mesh(new THREE.BoxGeometry(topW + 0.8, 0.52, 0.62), ridgeMat);
  ridge.position.y = height + 0.24;
  grp.add(ridge);

  for (const s of [-1, 1]) {
    const dCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(s * (rx + 0.1), height + 0.35, 0),
      new THREE.Vector3(s * (rx + 1.0), height + 0.9, 0),
      new THREE.Vector3(s * (rx + 1.35), height + 1.65, 0),
    ]);
    grp.add(new THREE.Mesh(new THREE.TubeGeometry(dCurve, 10, 0.22, 6, false), goldMat));
  }
  // Center flaming pearl finial
  const pearl = new THREE.Mesh(new THREE.SphereGeometry(0.45, 8, 6), goldMat);
  pearl.position.set(0, height + 1.15, 0);
  grp.add(pearl);

  // 4 Sweeping curved hip ridge ribs culminating in upturned dragon-tip corner ornaments!
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const hPts: THREE.Vector3[] = [];
      for (let k = 0; k <= 8; k++) {
        const r = k / 8;
        const stretch = 1.0 + r * r * 0.14;
        const px = sx * THREE.MathUtils.lerp(rx, hx, r) * stretch;
        const pz = sz * THREE.MathUtils.lerp(0.22, hz, r) * stretch;
        const py = Math.pow(1 - r, 1.55) * height + r * r * cornerFlare + 0.12;
        hPts.push(new THREE.Vector3(px, py, pz));
      }
      // Dramatic skyward corner scroll tip
      hPts.push(new THREE.Vector3(sx * (hx * 1.17), cornerFlare + 0.95, sz * (hz * 1.17)));
      const hip = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(hPts), 14, 0.22, 6, false), ridgeMat);
      grp.add(hip);
    }
  }

  return grp;
}

/**
 * Handcrafted iconic Da Nang buildings & monuments snapped to real DEM terrain:
 *  1. Da Nang Administrative Center ("The Corn Cob")
 *  2. Da Nang Cathedral (Pink Church / Nhà thờ Con Gà) — French Gothic masonry, stained glass & rooster
 *  3. Love Lock Bridge (Cầu Tình Yêu) & Cá Chép Hóa Rồng — sculpted marble carp-dragon & padlock clusters
 *  4. Sun Wheel (Vòng Quay Mặt Trời) — boarding station, twin pagodas, cross-braced A-frames & capsule gondolas
 *  5. Lady Buddha (Quan Âm) & Linh Ứng Pagoda — sculpted draped robe, curved eaves + BellStructure/Lamp01 GLBs
 */
export class CityLandmarks {
  readonly group = new THREE.Group();

  private adminGlassMat!: THREE.MeshStandardMaterial;
  private adminCrownMat!: THREE.MeshStandardMaterial;
  private adminBeaconMat!: THREE.MeshStandardMaterial;

  private cathedralWindowMat!: THREE.MeshStandardMaterial;
  private cathedralRoseMat!: THREE.MeshStandardMaterial;
  private loveHeartMat!: THREE.MeshStandardMaterial;
  private loveLampMats: THREE.MeshStandardMaterial[] = [];

  private carpSprayGeo!: THREE.BufferGeometry;
  private carpSprayArr!: Float32Array;
  private carpSprayParticles: WaterJetParticle[] = [];
  private carpMouthWorld = new THREE.Vector3();

  private sunWheelRotor!: THREE.Group;
  private sunWheelGondolas: THREE.Group[] = [];
  private sunWheelRimMats: THREE.MeshStandardMaterial[] = [];
  private sunWheelSpokeMats: THREE.MeshStandardMaterial[] = [];
  private sunWheelPodGlassMats: THREE.MeshStandardMaterial[] = [];

  private buddhaLight!: THREE.PointLight;
  private buddhaMarbleMat!: THREE.MeshPhysicalMaterial;
  private pagodaLanternMat!: THREE.MeshStandardMaterial;

  private readonly glbGroup = new THREE.Group();
  private disposed = false;
  private readonly tmpColor = new THREE.Color();

  constructor(world: WorldQuery) {
    this.group.name = 'CityLandmarks';
    this.glbGroup.name = 'CityLandmarksGLB';
    this.buildAdminCenter(world);
    this.buildPinkCathedral(world);
    this.buildLoveLockAndCarp(world);
    this.buildSunWheel(world);
    this.buildLadyBuddha(world);
    this.group.add(this.glbGroup);
  }

  private getGroundY(world: WorldQuery, x: number, z: number): number {
    return Math.max(0.5, world.getTerrainHeight(x, z));
  }

  /** Helper: mounts an async CC0 GLB prop into glbGroup with optional night glow mats */
  private async mountPropGLB(
    entry: { url: string; rotateY: number; targetHeight?: number; emissiveMaterials?: string[] },
    worldPos: THREE.Vector3,
    yaw: number,
    heightOverride?: number,
    emissiveBoost?: THREE.MeshStandardMaterial[],
  ): Promise<void> {
    try {
      const inst = await instantiateModel(entry.url, {
        rotateY: entry.rotateY,
        targetHeight: heightOverride ?? entry.targetHeight,
        emissiveMaterials: entry.emissiveMaterials,
        groundY: 0,
        castShadow: true,
        receiveShadow: true,
      });
      if (this.disposed) return;
      inst.group.position.copy(worldPos);
      inst.group.rotation.y = yaw;
      if (emissiveBoost) {
        for (const m of inst.emissiveMats) {
          m.emissive.setHex(0xff9b38);
          m.emissiveIntensity = 0.55;
          emissiveBoost.push(m);
        }
      }
      this.glbGroup.add(inst.group);
    } catch (err) {
      console.warn(`[CityLandmarks] Failed to load prop GLB ${entry.url}:`, err);
    }
  }

  /** 1. Da Nang Administrative Center ("The Corn Cob") at 16.0772, 108.2223 (~166m tall) */
  private buildAdminCenter(world: WorldQuery): void {
    const [x, z] = latLonToWorld(16.0772, 108.2223);
    const baseY = this.getGroundY(world, x, z);

    const g = new THREE.Group();
    g.position.set(x, baseY, z);
    g.name = 'AdminCenter';
    solidRound(world, g, 0, 0, 37, -8, 2);
    solidRound(world, g, 0, 0, 26, 0, 9);
    solidRound(world, g, 0, 0, 21.5, 0, 114);
    solidRound(world, g, 0, 0, 14, 0, 146);

    const plazaMat = new THREE.MeshStandardMaterial({ color: 0xd9dde2, roughness: 0.78 });
    const podium = new THREE.Mesh(new THREE.CylinderGeometry(36, 39, 10, 28), plazaMat);
    podium.position.y = -3.0;
    podium.receiveShadow = true;
    g.add(podium);

    const { map, emissiveMap } = getTowerGlassTextures();
    const tMap = map.clone();
    tMap.repeat.set(3, 2);
    tMap.needsUpdate = true;
    const tEm = emissiveMap.clone();
    tEm.repeat.set(3, 2);
    tEm.needsUpdate = true;

    this.adminGlassMat = new THREE.MeshStandardMaterial({
      map: tMap,
      emissiveMap: tEm,
      emissive: new THREE.Color(0xffe1a8),
      emissiveIntensity: 0.08,
      metalness: 0.68,
      roughness: 0.18,
    });

    const profile: THREE.Vector2[] = [
      new THREE.Vector2(28, 0),
      new THREE.Vector2(24, 9),
      new THREE.Vector2(18.5, 19),
      new THREE.Vector2(20.5, 42),
      new THREE.Vector2(21.4, 68),
      new THREE.Vector2(20.2, 92),
      new THREE.Vector2(17.5, 114),
      new THREE.Vector2(13.8, 132),
      new THREE.Vector2(10.6, 144),
      new THREE.Vector2(0.01, 146),
    ];
    const tower = new THREE.Mesh(new THREE.LatheGeometry(profile, 36), this.adminGlassMat);
    tower.castShadow = true;
    tower.receiveShadow = true;
    g.add(tower);

    const ribMat = new THREE.MeshStandardMaterial({ color: 0xf4f7fa, roughness: 0.35, metalness: 0.2 });
    const evalRadius = (h: number): number => {
      for (let i = 0; i < profile.length - 2; i++) {
        const a = profile[i];
        const b = profile[i + 1];
        if (h >= a.y && h <= b.y) {
          const f = (h - a.y) / (b.y - a.y);
          return a.x + (b.x - a.x) * f;
        }
      }
      return 12;
    };
    for (let i = 1; i < 30; i++) {
      const h = (i / 30) * 141 + 2;
      const r = evalRadius(h) + 0.55;
      const rib = new THREE.Mesh(new THREE.TorusGeometry(r, i % 5 === 0 ? 0.62 : 0.36, 6, 32), ribMat);
      rib.rotation.x = Math.PI / 2;
      rib.position.y = h;
      g.add(rib);
    }

    for (let f = 0; f < 8; f++) {
      const ang = (f / 8) * Math.PI * 2;
      const pts: THREE.Vector3[] = [];
      for (let s = 0; s <= 12; s++) {
        const h = 10 + (s / 12) * 133;
        const r = evalRadius(h) + 0.7;
        pts.push(new THREE.Vector3(Math.cos(ang) * r, h, Math.sin(ang) * r));
      }
      g.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 16, 0.38, 5, false), ribMat));
    }

    this.adminCrownMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0x55d0ff, emissiveIntensity: 0.4, roughness: 0.2 });
    const crownRing = new THREE.Mesh(new THREE.TorusGeometry(11.6, 0.9, 8, 28), this.adminCrownMat);
    crownRing.rotation.x = Math.PI / 2 + 0.14;
    crownRing.position.y = 143;
    g.add(crownRing);

    const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 1.45, 22, 10), ribMat);
    spire.position.y = 155;
    spire.castShadow = true;
    g.add(spire);

    this.adminBeaconMat = new THREE.MeshStandardMaterial({ color: 0xff2244, emissive: 0xff1133, emissiveIntensity: 2.0 });
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.95, 8, 8), this.adminBeaconMat);
    beacon.position.y = 166.5;
    g.add(beacon);

    this.group.add(g);
  }

  /** 2. Da Nang Cathedral (Pink Church / Nhà thờ Con Gà) — French Gothic masonry & sculpted bronze rooster */
  private buildPinkCathedral(world: WorldQuery): void {
    const [x, z] = latLonToWorld(16.0666, 108.2233);
    const baseY = this.getGroundY(world, x, z);

    const g = new THREE.Group();
    g.position.set(x, baseY, z);
    g.rotation.y = Math.PI / 2;
    g.name = 'PinkCathedral';

    const plasterDiff = Assets.surfaces.plaster.diff.clone();
    plasterDiff.repeat.set(3, 2);
    plasterDiff.needsUpdate = true;
    const plasterNor = Assets.surfaces.plaster.nor.clone();
    plasterNor.repeat.set(3, 2);
    plasterNor.needsUpdate = true;

    const slateDiff = Assets.surfaces.rooftile.diff.clone();
    slateDiff.repeat.set(4, 3);
    slateDiff.needsUpdate = true;
    const slateNor = Assets.surfaces.rooftile.nor.clone();
    slateNor.repeat.set(4, 3);
    slateNor.needsUpdate = true;

    const pinkMat = new THREE.MeshStandardMaterial({
      color: 0xf1a9ba,
      normalMap: plasterNor,
      normalScale: new THREE.Vector2(0.45, 0.45),
      roughness: 0.82,
      metalness: 0.02,
    });
    const trimMat = new THREE.MeshStandardMaterial({
      color: 0xf8f0e6,
      normalMap: plasterNor,
      normalScale: new THREE.Vector2(0.22, 0.22),
      roughness: 0.72,
    });
    const roofMat = new THREE.MeshStandardMaterial({
      color: 0x445266,
      normalMap: slateNor,
      normalScale: new THREE.Vector2(0.55, 0.55),
      roughness: 0.66,
      metalness: 0.16,
    });
    const woodDoorMat = new THREE.MeshStandardMaterial({ color: 0x4b2c1d, roughness: 0.72 });
    const bronzeMat = new THREE.MeshStandardMaterial({ color: 0xd9a938, metalness: 0.88, roughness: 0.24 });

    const lancetTex = getStainedGlassTextures(false);
    const roseTex = getStainedGlassTextures(true);
    this.cathedralWindowMat = new THREE.MeshStandardMaterial({
      map: lancetTex.map,
      emissiveMap: lancetTex.em,
      emissive: 0xffd28a,
      emissiveIntensity: 0.18,
      roughness: 0.22,
      metalness: 0.15,
    });
    this.cathedralRoseMat = new THREE.MeshStandardMaterial({
      map: roseTex.map,
      emissiveMap: roseTex.em,
      emissive: 0xffdf9a,
      emissiveIntensity: 0.22,
      roughness: 0.2,
      metalness: 0.1,
    });

    // Paved courtyard terrace w/ low coping border
    const courtMat = new THREE.MeshStandardMaterial({
      color: 0xe2dbd0,
      normalMap: Assets.surfaces.paving.nor,
      normalScale: new THREE.Vector2(0.35, 0.35),
      roughness: 0.84,
    });
    const court = new THREE.Mesh(new THREE.BoxGeometry(36, 4, 62), courtMat);
    court.position.y = -1.75;
    court.receiveShadow = true;
    g.add(court);

    // Main nave body + molded base plinth & upper stringcourse cornice
    const nave = new THREE.Mesh(new THREE.BoxGeometry(15.5, 16.5, 44), pinkMat);
    nave.position.set(0, 8.25, -4);
    nave.castShadow = true;
    nave.receiveShadow = true;
    g.add(nave);

    const basePlinth = new THREE.Mesh(new THREE.BoxGeometry(24.6, 1.4, 44.6), trimMat);
    basePlinth.position.set(0, 0.7, -4);
    g.add(basePlinth);
    const naveCornice = new THREE.Mesh(new THREE.BoxGeometry(16.6, 0.75, 44.8), trimMat);
    naveCornice.position.set(0, 16.4, -4);
    g.add(naveCornice);

    // Steep pitched dark-slate Gothic nave roof + ridge cresting + small dormer vents
    const roofShape = new THREE.Shape();
    roofShape.moveTo(-8.9, 0);
    roofShape.lineTo(0, 9.5);
    roofShape.lineTo(8.9, 0);
    roofShape.closePath();
    const naveRoof = new THREE.Mesh(new THREE.ExtrudeGeometry(roofShape, { depth: 45.2, bevelEnabled: false }), roofMat);
    naveRoof.position.set(0, 16.5, -26.6);
    naveRoof.castShadow = true;
    g.add(naveRoof);

    const ridgeCrest = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.65, 45.2), trimMat);
    ridgeCrest.position.set(0, 26.1, -4.0);
    g.add(ridgeCrest);

    // Side aisles, stepped Gothic buttresses, crocketed pinnacles & recessed lancet stained-glass windows
    const lancetFrameGeo = makeGothicFrameGeo(2.8, 6.9, 2.0, 0.35, 0.55);
    const lancetGlassGeo = new THREE.ShapeGeometry(makeGothicArchShape(2.1, 6.3, 1.75));
    const clereFrameGeo = makeGothicFrameGeo(1.9, 4.1, 1.3, 0.24, 0.45);
    const clereGlassGeo = new THREE.ShapeGeometry(makeGothicArchShape(1.42, 3.65, 1.1));

    for (const side of [-1, 1]) {
      const aisle = new THREE.Mesh(new THREE.BoxGeometry(4.2, 10.0, 38), pinkMat);
      aisle.position.set(side * 9.8, 5.0, -4);
      aisle.castShadow = true;
      g.add(aisle);

      const aisleCornice = new THREE.Mesh(new THREE.BoxGeometry(4.6, 0.55, 38.6), trimMat);
      aisleCornice.position.set(side * 9.9, 9.9, -4);
      g.add(aisleCornice);

      const aisleRoof = new THREE.Mesh(new THREE.BoxGeometry(5.0, 0.75, 38.6), roofMat);
      aisleRoof.position.set(side * 9.9, 10.35, -4);
      aisleRoof.rotation.z = side * -0.35;
      g.add(aisleRoof);

      for (let b = -3; b <= 3; b++) {
        const pz = -4 + b * 6.0;
        // Stepped Gothic buttress (2 stages + pitched stone weatherings + crocketed pinnacle)
        const bLow = new THREE.Mesh(new THREE.BoxGeometry(2.1, 7.6, 1.55), pinkMat);
        bLow.position.set(side * 12.1, 3.8, pz);
        bLow.castShadow = true;
        g.add(bLow);
        const bWeather1 = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.45, 1.75), trimMat);
        bWeather1.position.set(side * 12.15, 7.65, pz);
        bWeather1.rotation.z = side * -0.25;
        g.add(bWeather1);
        const bHigh = new THREE.Mesh(new THREE.BoxGeometry(1.45, 6.8, 1.3), trimMat);
        bHigh.position.set(side * 11.7, 11.1, pz);
        g.add(bHigh);
        const cap = new THREE.Mesh(new THREE.ConeGeometry(0.92, 3.2, 4), trimMat);
        cap.position.set(side * 11.7, 16.1, pz);
        cap.rotation.y = Math.PI / 4;
        g.add(cap);
        const finial = new THREE.Mesh(new THREE.SphereGeometry(0.28, 6, 5), bronzeMat);
        finial.position.set(side * 11.7, 17.8, pz);
        g.add(finial);

        if (b < 3) {
          const winZ = pz + 3.0;
          // Recessed pointed lancet stained-glass window with extruded Gothic stone frame
          const lf = new THREE.Mesh(lancetFrameGeo, trimMat);
          lf.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
          lf.position.set(side * 11.82, 2.4, winZ);
          g.add(lf);
          const lg = new THREE.Mesh(lancetGlassGeo, this.cathedralWindowMat);
          lg.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
          lg.position.set(side * 12.02, 2.55, winZ);
          g.add(lg);
          // Central vertical stone mullion
          const mul = new THREE.Mesh(new THREE.BoxGeometry(0.22, 4.9, 0.16), trimMat);
          mul.position.set(side * 12.08, 4.95, winZ);
          g.add(mul);

          // Upper clerestory lancet window
          const cf = new THREE.Mesh(clereFrameGeo, trimMat);
          cf.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
          cf.position.set(side * 7.65, 11.7, winZ);
          g.add(cf);
          const cg = new THREE.Mesh(clereGlassGeo, this.cathedralWindowMat);
          cg.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
          cg.position.set(side * 7.82, 11.85, winZ);
          g.add(cg);

          // Pitched dormer vent along upper nave roof every second bay
          if (b % 2 === 0) {
            const dorm = new THREE.Mesh(new THREE.BoxGeometry(1.4, 1.5, 1.6), roofMat);
            dorm.position.set(side * 4.4, 20.6, winZ);
            g.add(dorm);
            const dormCap = new THREE.Mesh(new THREE.ConeGeometry(1.15, 1.2, 4), trimMat);
            dormCap.position.set(side * 4.4, 21.85, winZ);
            dormCap.rotation.y = Math.PI / 4;
            g.add(dormCap);
          }
        }
      }
    }

    // Transept wings + gable stone trim
    const transept = new THREE.Mesh(new THREE.BoxGeometry(31, 15.8, 12), pinkMat);
    transept.position.set(0, 7.9, -11);
    transept.castShadow = true;
    g.add(transept);
    const transRoofShape = new THREE.Shape();
    transRoofShape.moveTo(-6.8, 0);
    transRoofShape.lineTo(0, 7.0);
    transRoofShape.lineTo(6.8, 0);
    transRoofShape.closePath();
    const tRoof = new THREE.Mesh(new THREE.ExtrudeGeometry(transRoofShape, { depth: 32, bevelEnabled: false }), roofMat);
    tRoof.rotation.y = Math.PI / 2;
    tRoof.position.set(-16, 15.8, -11);
    g.add(tRoof);

    // Polygonal apse rear sanctuary with tall lancet windows
    const apse = new THREE.Mesh(new THREE.CylinderGeometry(7.2, 7.2, 15.5, 6), pinkMat);
    apse.position.set(0, 7.75, -27);
    g.add(apse);
    const apseRoof = new THREE.Mesh(new THREE.ConeGeometry(7.8, 7.5, 6), roofMat);
    apseRoof.position.set(0, 19.2, -27);
    g.add(apseRoof);

    // Iconic front facade, stepped Gothic triple portals & ornate recessed Rose Window
    const frontZ = 18.5;
    solidBox(world, g, 0, -4, 24, 44, -4, 17);
    solidBox(world, g, 0, -11, 31, 12, -4, 16);
    solidRound(world, g, 0, -27, 7.2, -4, 16);
    solidBox(world, g, 0, frontZ, 20.5, 3.6, -4, 18.5);
    solidBox(world, g, 0, frontZ - 0.6, 10.6, 10.6, 0, 60);

    const facade = new THREE.Mesh(new THREE.BoxGeometry(20.5, 18.5, 2.2), pinkMat);
    facade.position.set(0, 9.25, frontZ);
    facade.castShadow = true;
    g.add(facade);

    // Alternating cream corner quoins along main facade corners
    for (const sx of [-1, 1]) {
      for (let q = 0; q < 14; q++) {
        const quoin = new THREE.Mesh(new THREE.BoxGeometry(q % 2 === 0 ? 1.55 : 0.95, 0.9, 2.45), trimMat);
        quoin.position.set(sx * (10.25 - (q % 2 === 0 ? 0.5 : 0.2)), 1.4 + q * 1.25, frontZ);
        g.add(quoin);
      }
    }

    // Horizontal stringcourse molding across facade
    const sc1 = new THREE.Mesh(new THREE.BoxGeometry(21.4, 0.65, 2.75), trimMat);
    sc1.position.set(0, 9.8, frontZ);
    g.add(sc1);

    // Stepped Gothic pointed arch portals w/ recessed mahogany double doors & brass handles
    for (const px of [-5.8, 0, 5.8]) {
      const isMain = px === 0;
      const pw = isMain ? 4.8 : 3.2;
      const ph = isMain ? 8.2 : 6.1;
      const archH = isMain ? 3.2 : 2.2;

      const outerArch = new THREE.Mesh(makeGothicFrameGeo(pw, ph, archH, 0.48, 0.72), trimMat);
      outerArch.position.set(px, 0.1, frontZ + 0.85);
      g.add(outerArch);

      const innerArch = new THREE.Mesh(makeGothicFrameGeo(pw - 0.75, ph - 0.45, archH - 0.35, 0.32, 0.45), trimMat);
      innerArch.position.set(px, 0.1, frontZ + 0.68);
      g.add(innerArch);

      // Recessed carved dark timber door leaf + pointed glowing transom
      const door = new THREE.Mesh(new THREE.BoxGeometry(pw - 1.5, ph - archH + 0.4, 0.35), woodDoorMat);
      door.position.set(px, (ph - archH + 0.4) * 0.5, frontZ + 1.05);
      g.add(door);

      const tymp = new THREE.Mesh(new THREE.ShapeGeometry(makeGothicArchShape(pw - 1.45, archH + 0.1, archH)), this.cathedralWindowMat);
      tymp.position.set(px, ph - archH - 0.15, frontZ + 1.24);
      g.add(tymp);

      // Center meeting stile & brass ring handles
      const stile = new THREE.Mesh(new THREE.BoxGeometry(0.14, ph - archH, 0.42), bronzeMat);
      stile.position.set(px, (ph - archH) * 0.5, frontZ + 1.08);
      g.add(stile);
      for (const ds of [-0.28, 0.28]) {
        const ring = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.035, 6, 12), bronzeMat);
        ring.position.set(px + ds, 1.55, frontZ + 1.28);
        g.add(ring);
      }
    }

    // Ornate Recessed Rose Window w/ 12 radial stone tracery spokes & petal inner ring!
    const roseY = 13.0;
    const roseOuter = new THREE.Mesh(new THREE.TorusGeometry(2.45, 0.36, 10, 28), trimMat);
    roseOuter.position.set(0, roseY, frontZ + 1.28);
    g.add(roseOuter);
    const roseInner = new THREE.Mesh(new THREE.TorusGeometry(1.4, 0.15, 8, 24), trimMat);
    roseInner.position.set(0, roseY, frontZ + 1.36);
    g.add(roseInner);
    const roseHub = new THREE.Mesh(new THREE.TorusGeometry(0.48, 0.11, 8, 16), trimMat);
    roseHub.position.set(0, roseY, frontZ + 1.38);
    g.add(roseHub);
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.13, 2.25, 0.2), trimMat);
      spoke.position.set(Math.cos(a) * 1.2, roseY + Math.sin(a) * 1.2, frontZ + 1.36);
      spoke.rotation.z = a + Math.PI / 2;
      g.add(spoke);
    }
    const roseGlass = new THREE.Mesh(new THREE.CircleGeometry(2.28, 24), this.cathedralRoseMat);
    roseGlass.position.set(0, roseY, frontZ + 1.2);
    g.add(roseGlass);

    // Tall central Gothic Bell Tower rising to ~70m total!
    const towerZ = frontZ - 0.6;
    const towerBase = new THREE.Mesh(new THREE.BoxGeometry(9.6, 26, 9.6), pinkMat);
    towerBase.position.set(0, 29, towerZ);
    towerBase.castShadow = true;
    g.add(towerBase);

    // Cream corner pilasters with alternating stone quoins + crocketed corner pinnacles
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const pil = new THREE.Mesh(new THREE.BoxGeometry(1.15, 27, 1.15), trimMat);
        pil.position.set(sx * 4.5, 29, towerZ + sz * 4.5);
        g.add(pil);
        const pinnacle = new THREE.Mesh(new THREE.ConeGeometry(0.95, 5.4, 4), trimMat);
        pinnacle.position.set(sx * 4.5, 44.6, towerZ + sz * 4.5);
        pinnacle.rotation.y = Math.PI / 4;
        g.add(pinnacle);
        const pFin = new THREE.Mesh(new THREE.SphereGeometry(0.28, 6, 5), bronzeMat);
        pFin.position.set(sx * 4.5, 47.4, towerZ + sz * 4.5);
        g.add(pFin);
      }
    }

    // Pointed Gothic belfry openings on all 4 faces with dark stone louvered slats!
    const belfryFrameGeo = makeGothicFrameGeo(4.2, 8.2, 2.5, 0.45, 0.65);
    const louverMat = new THREE.MeshStandardMaterial({ color: 0x262f3d, roughness: 0.78 });
    for (let f = 0; f < 4; f++) {
      const ang = (f * Math.PI) / 2;
      const fg = new THREE.Group();
      fg.position.set(0, 29.8, towerZ);
      fg.rotation.y = ang;

      const bf = new THREE.Mesh(belfryFrameGeo, trimMat);
      bf.position.set(0, 0, 4.42);
      fg.add(bf);
      const back = new THREE.Mesh(new THREE.ShapeGeometry(makeGothicArchShape(3.3, 7.6, 2.1)), this.cathedralWindowMat);
      back.position.set(0, 0.1, 4.6);
      fg.add(back);
      for (let lv = 0; lv < 7; lv++) {
        const slat = new THREE.Mesh(new THREE.BoxGeometry(3.1, 0.16, 0.48), louverMat);
        slat.position.set(0, 0.9 + lv * 0.72, 4.78);
        slat.rotation.x = 0.55;
        fg.add(slat);
      }
      g.add(fg);
    }

    const cornice = new THREE.Mesh(new THREE.BoxGeometry(10.8, 1.35, 10.8), trimMat);
    cornice.position.set(0, 42.2, towerZ);
    g.add(cornice);

    const spire = new THREE.Mesh(new THREE.ConeGeometry(4.45, 24.2, 8), roofMat);
    spire.position.set(0, 54.6, towerZ);
    spire.castShadow = true;
    g.add(spire);

    // Finial cross, cardinal direction arms & extruded sculpted bronze Rooster (*Con Gà*) at ~70.8m!
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.22, 4.8, 6), bronzeMat);
    mast.position.set(0, 68.4, towerZ);
    g.add(mast);
    const orb = new THREE.Mesh(new THREE.SphereGeometry(0.42, 10, 8), bronzeMat);
    orb.position.set(0, 66.8, towerZ);
    g.add(orb);
    const crossBar = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.22, 0.22), bronzeMat);
    crossBar.position.set(0, 68.8, towerZ);
    g.add(crossBar);
    const crossBarZ = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.18, 1.6), bronzeMat);
    crossBarZ.position.set(0, 67.6, towerZ);
    g.add(crossBarZ);

    // Sculpted extruded bronze rooster silhouette
    const rShape = new THREE.Shape();
    rShape.moveTo(-0.35, 0);
    rShape.lineTo(-0.2, 0.55);
    rShape.quadraticCurveTo(-0.85, 0.72, -1.28, 1.32); // fanned sickle tail curve
    rShape.quadraticCurveTo(-0.98, 1.65, -0.58, 1.25);
    rShape.quadraticCurveTo(-0.92, 1.82, -0.45, 1.62); // second tail plume
    rShape.quadraticCurveTo(-0.18, 1.05, 0.28, 1.15); // proud arched back
    rShape.quadraticCurveTo(0.65, 1.38, 0.72, 1.72); // neck
    rShape.quadraticCurveTo(0.88, 1.98, 0.62, 2.02); // crest comb!
    rShape.lineTo(1.08, 1.68); // sharp beak
    rShape.lineTo(0.8, 1.5); // wattle
    rShape.quadraticCurveTo(0.88, 0.85, 0.28, 0.58); // puffed chest
    rShape.lineTo(0.08, 0);
    rShape.closePath();
    const rGeo = new THREE.ExtrudeGeometry(rShape, { depth: 0.26, bevelEnabled: true, bevelSize: 0.06, bevelThickness: 0.06, bevelSegments: 2 });
    rGeo.translate(0, 0, -0.13);
    const rooster = new THREE.Mesh(rGeo, bronzeMat);
    rooster.position.set(0, 70.6, towerZ);
    rooster.scale.setScalar(1.05);
    g.add(rooster);

    this.group.add(g);
  }

  /** 3. Love Lock Bridge (Cầu Tình Yêu) & Sculpted Marble Cá Chép Hóa Rồng */
  private buildLoveLockAndCarp(world: WorldQuery): void {
    const [nomX, z] = latLonToWorld(16.0631, 108.2305);
    let shoreX = nomX - 66;
    for (let sx = nomX + 20; sx >= nomX - 180; sx -= 4) {
      if (world.isWater(sx, z) || world.getTerrainHeight(sx, z) <= 0.1) {
        shoreX = sx + 4;
        break;
      }
    }
    const x = shoreX;
    const bankY = Math.max(2.0, world.getTerrainHeight(x + 16, z));

    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.name = 'LoveLockAndCarp';

    const plankTex = getTimberPlankTexture();
    const woodMat = new THREE.MeshStandardMaterial({ map: plankTex, color: 0xdfb282, roughness: 0.74 });
    const railWoodMat = new THREE.MeshStandardMaterial({ color: 0x6b442a, roughness: 0.65 });
    const steelMat = new THREE.MeshStandardMaterial({ color: 0xc8d2dc, roughness: 0.3, metalness: 0.8 });
    const whiteMarble = new THREE.MeshPhysicalMaterial({
      color: 0xf6f4ef,
      bumpMap: getMarbleScaleBumpTexture(),
      bumpScale: 0.06,
      roughness: 0.28,
      metalness: 0.04,
      clearcoat: 0.35,
      clearcoatRoughness: 0.24,
    });
    const smoothMarble = new THREE.MeshStandardMaterial({ color: 0xf2efe9, roughness: 0.42, metalness: 0.04 });
    const redPostMat = new THREE.MeshStandardMaterial({ color: 0xb91c2c, roughness: 0.36, metalness: 0.28 });
    this.loveHeartMat = new THREE.MeshStandardMaterial({
      color: 0xff2950,
      emissive: 0xff1e45,
      emissiveIntensity: 0.85,
      roughness: 0.2,
    });

    // Curved bow-shaped pier extending gracefully over the Han River
    const pierPts: THREE.Vector3[] = [];
    const pierSegs = 24;
    for (let i = 0; i <= pierSegs; i++) {
      const t = i / pierSegs;
      const pz = -36 + t * 72;
      const px = 4 - Math.sin(t * Math.PI) * 26;
      pierPts.push(new THREE.Vector3(px, 2.4, pz));
    }
    const pierCurve = new THREE.CatmullRomCurve3(pierPts);

    for (let i = 0; i < pierSegs; i++) {
      const t0 = i / pierSegs;
      const t1 = (i + 1) / pierSegs;
      const p0 = pierCurve.getPointAt(t0);
      const p1 = pierCurve.getPointAt(t1);
      const mid = p0.clone().add(p1).multiplyScalar(0.5);
      const segLen = p0.distanceTo(p1) + 0.5;
      const ang = Math.atan2(p1.x - p0.x, p1.z - p0.z);

      const plank = new THREE.Mesh(new THREE.BoxGeometry(7.2, 0.58, segLen), woodMat);
      plank.position.copy(mid);
      plank.rotation.y = ang;
      plank.receiveShadow = true;
      g.add(plank);

      if (i % 4 === 0) {
        for (const s of [-2.4, 2.4]) {
          const tan = pierCurve.getTangentAt((t0 + t1) * 0.5);
          const norm = new THREE.Vector3(-tan.z, 0, tan.x).normalize();
          const pile = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.55, 9.8, 10), smoothMarble);
          pile.position.set(mid.x + norm.x * s, -2.5, mid.z + norm.z * s);
          g.add(pile);
        }
      }
    }

    // Riverfront stone entry steps connecting promenade cleanly onto pier ends
    for (const endT of [0.0, 1.0]) {
      const ep = pierCurve.getPointAt(endT);
      for (let st = 0; st < 3; st++) {
        const step = new THREE.Mesh(new THREE.BoxGeometry(6.8, 0.35, 1.2), smoothMarble);
        step.position.set(ep.x + 2.5 + st * 0.85, 2.2 - st * 0.12, ep.z);
        g.add(step);
      }
      // Mount CC0 ornate lantern flanking each pier entrance
      void this.mountPropGLB(
        MODEL_MANIFEST.lamp01,
        new THREE.Vector3(x + ep.x + 1.2, 2.65, z + ep.z + (endT === 0 ? -2.8 : 2.8)),
        Math.PI * 0.5,
        3.5,
      );
    }

    // Cable balustrade railings along BOTH sides of the bow pier + dense colorful padlock clusters!
    const padlockTransforms: Array<{ pos: THREE.Vector3; yaw: number; color: number }> = [];
    const lockPalette = [0xffb703, 0xe63946, 0xfb8500, 0xff4d94, 0x3a86ff, 0x2ec4b6, 0xd4af37, 0xc0c6ce];
    for (const side of [-1, 1]) {
      const railPts: THREE.Vector3[] = [];
      for (let i = 0; i <= 28; i++) {
        const t = i / 28;
        const p = pierCurve.getPointAt(t);
        const tan = pierCurve.getTangentAt(t);
        const norm = new THREE.Vector3(-tan.z, 0, tan.x).normalize();
        const rp = p.clone().addScaledVector(norm, side * 3.35);
        railPts.push(new THREE.Vector3(rp.x, 3.65, rp.z));

        if (i % 2 === 0) {
          const post = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 1.35, 6), steelMat);
          post.position.set(rp.x, 3.05, rp.z);
          g.add(post);
        }

        // Cluster 5-7 tiny colorful padlocks along tension cables in every bay
        if (i < 28) {
          const pn = pierCurve.getPointAt((i + 1) / 28);
          const nt = pierCurve.getTangentAt((i + 1) / 28);
          const nn = new THREE.Vector3(-nt.z, 0, nt.x).normalize();
          const rNext = pn.clone().addScaledVector(nn, side * 3.35);
          const segYaw = Math.atan2(rNext.x - rp.x, rNext.z - rp.z);
          for (let k = 0; k < 6; k++) {
            const frac = (k + 0.3) / 6;
            const lx = THREE.MathUtils.lerp(rp.x, rNext.x, frac);
            const lz = THREE.MathUtils.lerp(rp.z, rNext.z, frac);
            const cableY = 2.95 + (k % 3) * 0.24;
            padlockTransforms.push({
              pos: new THREE.Vector3(lx + (Math.random() - 0.5) * 0.08, cableY, lz + (Math.random() - 0.5) * 0.08),
              yaw: segYaw + (Math.random() - 0.5) * 0.3,
              color: lockPalette[(i * 7 + k * 3 + (side > 0 ? 2 : 0)) % lockPalette.length],
            });
          }
        }
      }
      const railCurve = new THREE.CatmullRomCurve3(railPts);
      g.add(new THREE.Mesh(new THREE.TubeGeometry(railCurve, 32, 0.09, 6, false), railWoodMat));
      for (const hOff of [-0.22, -0.46, -0.7]) {
        const cPts = railPts.map((pt) => new THREE.Vector3(pt.x, pt.y + hOff, pt.z));
        g.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(cPts), 28, 0.032, 4, false), steelMat));
      }
    }

    if (padlockTransforms.length > 0) {
      const lockGeo = new THREE.BoxGeometry(0.14, 0.2, 0.08);
      const lockMat = new THREE.MeshStandardMaterial({ metalness: 0.72, roughness: 0.3 });
      const locks = new THREE.InstancedMesh(lockGeo, lockMat, padlockTransforms.length);
      const d = new THREE.Object3D();
      const c = new THREE.Color();
      padlockTransforms.forEach((lk, i) => {
        d.position.copy(lk.pos);
        d.rotation.set(0, lk.yaw, 0.12 * Math.sin(i * 1.9));
        d.scale.setScalar(1);
        d.updateMatrix();
        locks.setMatrixAt(i, d.matrix);
        c.setHex(lk.color);
        locks.setColorAt(i, c);
      });
      locks.instanceMatrix.needsUpdate = true;
      if (locks.instanceColor) locks.instanceColor.needsUpdate = true;
      g.add(locks);
    }

    // Hollow extruded heart frame + glowing inner ruby heart lanterns
    const hShape = new THREE.Shape();
    hShape.moveTo(0, -0.7);
    hShape.bezierCurveTo(0.85, -0.1, 1.05, 0.85, 0.45, 1.15);
    hShape.bezierCurveTo(0.1, 1.3, 0, 0.85, 0, 0.85);
    hShape.bezierCurveTo(0, 0.85, -0.1, 1.3, -0.45, 1.15);
    hShape.bezierCurveTo(-1.05, 0.85, -0.85, -0.1, 0, -0.7);
    const heartGeo = new THREE.ExtrudeGeometry(hShape, { depth: 0.28, bevelEnabled: true, bevelSize: 0.07, bevelThickness: 0.07 });
    heartGeo.center();

    for (let i = 0; i < 7; i++) {
      const t = 0.12 + (i / 6) * 0.76;
      const p = pierCurve.getPointAt(t);
      const tan = pierCurve.getTangentAt(t);
      const normal = new THREE.Vector3(-tan.z, 0, tan.x).normalize();

      const poleBase = p.clone().addScaledVector(normal, -2.9);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.22, 6.2, 8), redPostMat);
      pole.position.set(poleBase.x, 2.4 + 3.1, poleBase.z);
      g.add(pole);

      const postCollar = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.4, 0.45, 8), steelMat);
      postCollar.position.set(poleBase.x, 2.85, poleBase.z);
      g.add(postCollar);

      const lampMat = this.loveHeartMat.clone();
      this.loveLampMats.push(lampMat);
      for (let h = 0; h < 5; h++) {
        const ang = (h / 5) * Math.PI * 2;
        const hx = poleBase.x + Math.cos(ang) * 0.88;
        const hz = poleBase.z + Math.sin(ang) * 0.88;
        const hy = 2.4 + 5.2 + (h % 2) * 0.9;
        // Curved wrought-iron branch stem
        const arm = new THREE.CatmullRomCurve3([
          new THREE.Vector3(poleBase.x, 6.8, poleBase.z),
          new THREE.Vector3(hx * 0.65 + poleBase.x * 0.35, hy - 0.5, hz * 0.65 + poleBase.z * 0.35),
          new THREE.Vector3(hx, hy - 0.2, hz),
        ]);
        g.add(new THREE.Mesh(new THREE.TubeGeometry(arm, 8, 0.045, 5, false), redPostMat));

        const heart = new THREE.Mesh(heartGeo, lampMat);
        heart.position.set(hx, hy, hz);
        heart.scale.setScalar(0.56);
        heart.rotation.y = ang + Math.PI / 2;
        g.add(heart);
      }
    }

    // --- Sculpted Dynamic Arched White Marble Cá Chép Hóa Rồng (Carp Turning Into Dragon) ---
    const statue = new THREE.Group();
    statue.position.set(-10, 0, -48);

    // Carved octagonal granite & lotus-wave pedestal
    const pedBase = new THREE.Mesh(new THREE.CylinderGeometry(6.6, 7.6, 6.5, 8), smoothMarble);
    pedBase.position.y = Math.max(-0.5, bankY * 0.2 - 2.2);
    pedBase.castShadow = true;
    pedBase.receiveShadow = true;
    statue.add(pedBase);

    const waveRim = new THREE.Mesh(new THREE.TorusGeometry(6.1, 0.72, 10, 24), smoothMarble);
    waveRim.rotation.x = Math.PI / 2;
    waveRim.position.y = 3.0;
    statue.add(waveRim);

    // Carved marble lotus petals cradling the rising carp tail
    const pedPetalShape = new THREE.Shape();
    pedPetalShape.moveTo(-1.05, 0);
    pedPetalShape.quadraticCurveTo(-1.2, 1.35, 0, 2.35);
    pedPetalShape.quadraticCurveTo(1.2, 1.35, 1.05, 0);
    pedPetalShape.closePath();
    const pedPetalGeo = new THREE.ExtrudeGeometry(pedPetalShape, { depth: 0.35, bevelEnabled: true, bevelSize: 0.08, bevelThickness: 0.08 });
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const pet = new THREE.Mesh(pedPetalGeo, smoothMarble);
      pet.position.set(Math.cos(a) * 5.0, 2.8, Math.sin(a) * 5.0);
      pet.rotation.y = -a + Math.PI / 2;
      pet.rotation.x = -0.68;
      statue.add(pet);
    }

    // Dynamic sinuous tapered arched body loft with carved scale relief bump map!
    const bodyGeo = createTaperedLoft([
      { pos: new THREE.Vector3(2.8, 3.8, 0), rx: 0.75, rz: 1.05 },
      { pos: new THREE.Vector3(3.1, 5.6, 0.25), rx: 1.15, rz: 1.48 },
      { pos: new THREE.Vector3(2.2, 7.6, 0.4), rx: 1.65, rz: 2.02 },
      { pos: new THREE.Vector3(0.4, 9.6, 0.15), rx: 1.95, rz: 2.35 },
      { pos: new THREE.Vector3(-1.8, 11.2, 0), rx: 1.85, rz: 2.15 },
      { pos: new THREE.Vector3(-3.3, 12.1, 0), rx: 1.48, rz: 1.72 },
    ], 22, 4);
    const bodyMesh = new THREE.Mesh(bodyGeo, whiteMarble);
    bodyMesh.castShadow = true;
    statue.add(bodyMesh);

    // Flared scalloped dorsal crest fin tracing the arched spine
    const dorsalShape = new THREE.Shape();
    dorsalShape.moveTo(2.4, 6.2);
    dorsalShape.quadraticCurveTo(3.9, 8.6, 2.4, 10.2);
    dorsalShape.quadraticCurveTo(2.2, 11.4, 0.8, 12.0);
    dorsalShape.quadraticCurveTo(0.4, 13.0, -1.0, 12.9);
    dorsalShape.quadraticCurveTo(-1.2, 11.8, -0.4, 10.8);
    dorsalShape.quadraticCurveTo(1.2, 9.0, 1.8, 6.8);
    dorsalShape.closePath();
    const dorsalGeo = new THREE.ExtrudeGeometry(dorsalShape, { depth: 0.34, bevelEnabled: true, bevelSize: 0.08, bevelThickness: 0.08 });
    dorsalGeo.translate(0, 0, -0.17);
    const dorsal = new THREE.Mesh(dorsalGeo, smoothMarble);
    dorsal.castShadow = true;
    statue.add(dorsal);

    // Dramatic sweeping fanned multi-lobed carp tail rising out of the lotus waves
    const tailShape = new THREE.Shape();
    tailShape.moveTo(0, 0);
    tailShape.bezierCurveTo(1.4, 1.2, 3.6, 1.4, 4.4, 3.1);
    tailShape.quadraticCurveTo(2.8, 2.4, 2.2, 1.2);
    tailShape.quadraticCurveTo(3.6, 0.3, 4.2, -1.2);
    tailShape.quadraticCurveTo(2.2, -0.9, 0, -0.2);
    tailShape.closePath();
    const tailGeo = new THREE.ExtrudeGeometry(tailShape, { depth: 0.32, bevelEnabled: true, bevelSize: 0.07, bevelThickness: 0.07 });
    tailGeo.translate(0, 0, -0.16);
    const tail = new THREE.Mesh(tailGeo, smoothMarble);
    tail.position.set(2.5, 4.2, 0);
    tail.rotation.z = -0.35;
    tail.castShadow = true;
    statue.add(tail);

    // Twin flared billowing pectoral fins fanning symmetrically from chest
    const pecShape = new THREE.Shape();
    pecShape.moveTo(0, 0);
    pecShape.bezierCurveTo(1.2, 0.6, 2.6, 0.2, 3.2, -1.3);
    pecShape.quadraticCurveTo(1.6, -1.8, 0.2, -0.8);
    pecShape.closePath();
    const pecGeo = new THREE.ExtrudeGeometry(pecShape, { depth: 0.22, bevelEnabled: true, bevelSize: 0.05, bevelThickness: 0.05 });
    for (const s of [-1, 1]) {
      const fin = new THREE.Mesh(pecGeo, smoothMarble);
      fin.position.set(-0.6, 9.6, s * 1.55);
      fin.rotation.y = s * -0.95;
      fin.rotation.x = s * 0.28;
      fin.castShadow = true;
      statue.add(fin);
    }

    // Sculpted fierce dragon-carp head facing West (-X) over Han River!
    const headGrp = new THREE.Group();
    headGrp.position.set(-3.3, 12.2, 0);
    headGrp.rotation.z = -0.14;

    const snoutGeo = createTaperedLoft([
      { pos: new THREE.Vector3(0.4, 0.2, 0), rx: 1.45, rz: 1.55 },
      { pos: new THREE.Vector3(-1.1, 0.55, 0), rx: 1.32, rz: 1.38 },
      { pos: new THREE.Vector3(-2.4, 0.48, 0), rx: 0.96, rz: 1.05 },
      { pos: new THREE.Vector3(-3.0, 0.72, 0), rx: 0.62, rz: 0.72 },
    ], 16);
    headGrp.add(new THREE.Mesh(snoutGeo, whiteMarble));

    // Open lower jaw roaring downward
    const jawGeo = createTaperedLoft([
      { pos: new THREE.Vector3(0.1, -0.65, 0), rx: 0.85, rz: 1.1 },
      { pos: new THREE.Vector3(-1.2, -1.1, 0), rx: 0.7, rz: 0.88 },
      { pos: new THREE.Vector3(-2.35, -1.0, 0), rx: 0.42, rz: 0.55 },
    ], 12);
    headGrp.add(new THREE.Mesh(jawGeo, smoothMarble));

    // Sharp fangs, fierce brows, branching swept-back dragon horns & flowing whiskers
    for (const s of [-1, 1]) {
      const brow = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.42, 0.55), smoothMarble);
      brow.position.set(-0.7, 1.45, s * 0.9);
      brow.rotation.z = 0.28;
      headGrp.add(brow);

      const hornPts = [
        new THREE.Vector3(-0.1, 1.45, s * 0.85),
        new THREE.Vector3(1.1, 2.75, s * 1.35),
        new THREE.Vector3(2.3, 3.25, s * 1.55),
      ];
      headGrp.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(hornPts), 12, 0.22, 6, false), smoothMarble));

      const whiskPts = [
        new THREE.Vector3(-2.4, 0.2, s * 0.92),
        new THREE.Vector3(-1.8, -0.6, s * 2.15),
        new THREE.Vector3(-0.2, -1.2, s * 2.65),
        new THREE.Vector3(1.1, -0.3, s * 2.9),
      ];
      headGrp.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(whiskPts), 14, 0.13, 5, false), smoothMarble));

      const fang = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.55, 5), smoothMarble);
      fang.position.set(-2.25, -0.1, s * 0.55);
      fang.rotation.z = Math.PI;
      headGrp.add(fang);
    }

    statue.add(headGrp);
    this.carpMouthWorld.set(x - 10 - 6.1, 12.1, z - 48);
    g.add(statue);
    solidRound(world, statue, 0, 0, 6.8, -6, 15);

    const count = 90;
    this.carpSprayArr = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      this.carpSprayParticles.push({
        t: i / count,
        speed: 0.48 + Math.random() * 0.2,
        jitterX: (Math.random() - 0.5) * 0.45,
        jitterZ: (Math.random() - 0.5) * 0.45,
      });
    }
    this.carpSprayGeo = new THREE.BufferGeometry();
    this.carpSprayGeo.setAttribute('position', new THREE.BufferAttribute(this.carpSprayArr, 3));
    const sprayPoints = new THREE.Points(
      this.carpSprayGeo,
      new THREE.PointsMaterial({
        size: 1.65,
        map: getGlowSpriteTexture(),
        color: 0xb8f0ff,
        transparent: true,
        opacity: 0.84,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    sprayPoints.frustumCulled = false;
    this.group.add(sprayPoints);

    this.group.add(g);
  }

  /** 4. Sun Wheel (Vòng Quay Mặt Trời) — boarding station podium, twin pagodas, X-braced A-frames & capsule gondolas */
  private buildSunWheel(world: WorldQuery): void {
    const [x, z] = latLonToWorld(16.0405, 108.2268);
    const baseY = this.getGroundY(world, x, z);

    const g = new THREE.Group();
    g.position.set(x, baseY, z);
    g.rotation.y = 0.28;
    g.name = 'SunWheel';
    for (const sx of [-28, 28]) for (const sz of [-19, 19]) solidRound(world, g, sx, sz, 2.4, -4, 9, true);
    solidBox(world, g, 0, 0, 98, 5, 14, 112, true);

    const plazaMat = new THREE.MeshStandardMaterial({ map: getPlazaRadialTexture(), roughness: 0.76 });
    const plaza = new THREE.Mesh(new THREE.CylinderGeometry(44, 48, 10, 32), plazaMat);
    plaza.position.y = -3.8;
    plaza.receiveShadow = true;
    g.add(plaza);

    const stoneMat = new THREE.MeshStandardMaterial({ color: 0xe6dfd4, normalMap: Assets.surfaces.concrete.nor, normalScale: new THREE.Vector2(0.32, 0.32), roughness: 0.76 });
    const redLacquer = new THREE.MeshStandardMaterial({ color: 0xaa1d24, roughness: 0.44, metalness: 0.12 });
    const tileRed = new THREE.MeshStandardMaterial({
      color: 0xc92c22,
      normalMap: Assets.surfaces.rooftile.nor,
      normalScale: new THREE.Vector2(0.5, 0.5),
      roughness: 0.4,
      metalness: 0.16,
    });
    const goldMat = new THREE.MeshStandardMaterial({ color: 0xedb830, metalness: 0.85, roughness: 0.22 });
    const legMat = new THREE.MeshStandardMaterial({ color: 0xeef2f6, roughness: 0.34, metalness: 0.5 });

    // Stone arched boarding station podium directly below the wheel nadir
    const station = new THREE.Group();
    const stBase = new THREE.Mesh(new THREE.BoxGeometry(34, 4.2, 16), stoneMat);
    stBase.position.y = 2.1;
    stBase.castShadow = true;
    stBase.receiveShadow = true;
    station.add(stBase);
    for (const ax of [-9.5, 0, 9.5]) {
      const arch = new THREE.Mesh(makeGothicFrameGeo(6.4, 3.6, 1.3, 0.65, 16.4), stoneMat);
      arch.position.set(ax, 0.2, -8.2);
      station.add(arch);
    }
    // Wide grand front entry staircase
    for (let st = 0; st < 4; st++) {
      const step = new THREE.Mesh(new THREE.BoxGeometry(14, 0.45, 1.1), stoneMat);
      step.position.set(0, 0.45 + st * 0.42, 10.6 - st * 0.85);
      station.add(step);
    }
    g.add(station);

    // Twin double-tier red-roofed Vietnamese pagoda pavilions flanking the boarding station!
    for (const side of [-1, 1]) {
      const pav = new THREE.Group();
      pav.position.set(side * 34, 0.8, 11);
      const pBase = new THREE.Mesh(new THREE.BoxGeometry(12, 1.6, 10), stoneMat);
      pBase.position.y = 0.8;
      pav.add(pBase);
      for (const cx of [-4.2, 0, 4.2]) {
        for (const cz of [-3.4, 3.4]) {
          const col = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.38, 6.2, 8), redLacquer);
          col.position.set(cx, 4.6, cz);
          pav.add(col);
        }
      }
      const pCore = new THREE.Mesh(new THREE.BoxGeometry(8.6, 5.4, 6.4), redLacquer);
      pCore.position.y = 4.4;
      pav.add(pCore);
      const pr1 = buildCurvedPagodaRoof(13.8, 11.4, 5.2, 2.8, 1.3, tileRed, goldMat, goldMat);
      pr1.position.y = 7.1;
      pav.add(pr1);
      const pr2 = buildCurvedPagodaRoof(8.8, 7.2, 2.6, 2.4, 1.1, tileRed, goldMat, goldMat);
      pr2.position.y = 10.2;
      pav.add(pr2);
      g.add(pav);
    }

    const hubY = 65;
    const radius = 50;
    const up = new THREE.Vector3(0, 1, 0);
    const addStrut = (p0: THREE.Vector3, p1: THREE.Vector3, r: number, mat: THREE.Material) => {
      const dir = new THREE.Vector3().subVectors(p1, p0);
      const len = dir.length();
      const cyl = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.88, r, len, 10), mat);
      cyl.position.copy(p0).add(p1).multiplyScalar(0.5);
      cyl.quaternion.setFromUnitVectors(up, dir.normalize());
      cyl.castShadow = true;
      g.add(cyl);
    };

    // Twin splayed A-frame steel legs with bolted concrete footings & X-cross bracing lattice!
    for (const side of [-1, 1]) {
      const hubPt = new THREE.Vector3(0, hubY, side * 5.8);
      const footL = new THREE.Vector3(-28, 0, side * 19);
      const footR = new THREE.Vector3(28, 0, side * 19);
      addStrut(footL, hubPt, 1.55, legMat);
      addStrut(footR, hubPt, 1.55, legMat);

      for (const ft of [footL, footR]) {
        const pier = new THREE.Mesh(new THREE.CylinderGeometry(2.8, 3.3, 4.0, 10), stoneMat);
        pier.position.set(ft.x, 1.6, ft.z);
        g.add(pier);
      }

      // Cross-bracing horizontal tiers + diagonal X trusses
      const levels = [0.22, 0.44, 0.66];
      const lPts = levels.map((t) => new THREE.Vector3().lerpVectors(footL, hubPt, t));
      const rPts = levels.map((t) => new THREE.Vector3().lerpVectors(footR, hubPt, t));
      for (let k = 0; k < levels.length; k++) {
        addStrut(lPts[k], rPts[k], 0.58, k === 1 ? redLacquer : legMat);
        if (k < levels.length - 1) {
          addStrut(lPts[k], rPts[k + 1], 0.34, legMat);
          addStrut(rPts[k], lPts[k + 1], 0.34, legMat);
        }
      }
    }

    // Rotating Wheel Rotor
    this.sunWheelRotor = new THREE.Group();
    this.sunWheelRotor.position.set(0, hubY, 0);

    // Double-chord outer lattice truss rim + cross-diagonals
    for (const rz of [-3.6, 3.6]) {
      const rimMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        emissive: 0xff3864,
        emissiveIntensity: 0.4,
        roughness: 0.25,
        metalness: 0.42,
      });
      this.sunWheelRimMats.push(rimMat);
      const outerRim = new THREE.Mesh(new THREE.TorusGeometry(radius, 0.78, 8, 64), rimMat);
      outerRim.position.z = rz;
      this.sunWheelRotor.add(outerRim);
      const subRim = new THREE.Mesh(new THREE.TorusGeometry(radius - 2.3, 0.42, 6, 64), legMat);
      subRim.position.z = rz;
      this.sunWheelRotor.add(subRim);
      const innerRim = new THREE.Mesh(new THREE.TorusGeometry(radius * 0.62, 0.52, 6, 48), rimMat);
      innerRim.position.z = rz;
      this.sunWheelRotor.add(innerRim);
    }

    // Instanced radial lattice truss lacing between outer rim chords
    const trussCount = 64;
    const lacing = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.14, 0.14, 7.6, 5), legMat, trussCount);
    const ld = new THREE.Object3D();
    for (let i = 0; i < trussCount; i++) {
      const a = (i / trussCount) * Math.PI * 2;
      ld.position.set(Math.cos(a) * radius, Math.sin(a) * radius, 0);
      ld.rotation.set(Math.PI / 2, 0, i % 2 === 0 ? 0.28 : -0.28);
      ld.updateMatrix();
      lacing.setMatrixAt(i, ld.matrix);
    }
    lacing.instanceMatrix.needsUpdate = true;
    this.sunWheelRotor.add(lacing);

    // Glowing hub drum & bearing caps
    const hub = new THREE.Mesh(
      new THREE.CylinderGeometry(5.6, 5.6, 13.4, 24),
      new THREE.MeshStandardMaterial({ color: 0xffe49e, emissive: 0xff8c1a, emissiveIntensity: 0.65, roughness: 0.25 }),
    );
    hub.rotation.x = Math.PI / 2;
    this.sunWheelRotor.add(hub);
    for (const sz of [-6.8, 6.8]) {
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 3.2, 1.4, 16), goldMat);
      cap.rotation.x = Math.PI / 2;
      cap.position.z = sz;
      this.sunWheelRotor.add(cap);
    }

    // 32 neon spokes (8 color groups for vibrant rotating radial wave show!)
    const spokeCount = 32;
    const spokeGeo = new THREE.CylinderGeometry(0.24, 0.24, radius * 2, 6);
    for (let i = 0; i < 8; i++) {
      this.sunWheelSpokeMats.push(
        new THREE.MeshStandardMaterial({
          color: 0xffffff,
          emissive: SUNWHEEL_PALETTE[i % SUNWHEEL_PALETTE.length].clone(),
          emissiveIntensity: 0.45,
          roughness: 0.2,
        }),
      );
    }
    for (let i = 0; i < spokeCount / 2; i++) {
      const ang = (i / (spokeCount / 2)) * Math.PI;
      const spokeMat = this.sunWheelSpokeMats[i % this.sunWheelSpokeMats.length];
      for (const rz of [-2.4, 2.4]) {
        const spoke = new THREE.Mesh(spokeGeo, spokeMat);
        spoke.rotation.z = ang;
        spoke.position.z = rz;
        this.sunWheelRotor.add(spoke);
      }
    }

    // 32 sleek enclosed rounded capsule gondolas w/ tinted panoramic glass & mullions!
    const podProfile = [
      new THREE.Vector2(0.01, -1.7),
      new THREE.Vector2(1.15, -1.65),
      new THREE.Vector2(1.62, -1.05),
      new THREE.Vector2(1.68, -0.45),
      new THREE.Vector2(1.68, 0.55),
      new THREE.Vector2(1.52, 1.25),
      new THREE.Vector2(0.95, 1.68),
      new THREE.Vector2(0.01, 1.75),
    ];
    const podGeo = new THREE.LatheGeometry(podProfile, 16);
    const glassBandGeo = new THREE.CylinderGeometry(1.71, 1.71, 1.15, 16, 1, true);
    const bumperRingGeo = new THREE.TorusGeometry(1.66, 0.14, 6, 16);
    const yokeGeo = new THREE.CylinderGeometry(0.16, 0.18, 2.1, 6);

    const podColors = [0xff476f, 0xffd166, 0x06d6a0, 0x3b82f6];
    const podMats = podColors.map(
      (c) => new THREE.MeshPhysicalMaterial({ color: c, roughness: 0.25, metalness: 0.22, clearcoat: 0.85, clearcoatRoughness: 0.1 }),
    );
    const podGlassMat = new THREE.MeshStandardMaterial({
      color: 0x162838,
      emissive: 0xffd89b,
      emissiveIntensity: 0.18,
      metalness: 0.72,
      roughness: 0.12,
      side: THREE.DoubleSide,
    });
    this.sunWheelPodGlassMats.push(podGlassMat);

    const gondolaCount = 32;
    for (let i = 0; i < gondolaCount; i++) {
      const ang = (i / gondolaCount) * Math.PI * 2;
      const pivot = new THREE.Group();
      pivot.position.set(Math.cos(ang) * radius, Math.sin(ang) * radius, 0);

      const yoke = new THREE.Mesh(yokeGeo, legMat);
      yoke.position.y = -0.95;
      pivot.add(yoke);

      const pod = new THREE.Mesh(podGeo, podMats[i % podMats.length]);
      pod.position.y = -3.15;
      pivot.add(pod);

      const glassBand = new THREE.Mesh(glassBandGeo, podGlassMat);
      glassBand.position.y = -2.95;
      pivot.add(glassBand);

      const bumper = new THREE.Mesh(bumperRingGeo, legMat);
      bumper.rotation.x = Math.PI / 2;
      bumper.position.y = -3.72;
      pivot.add(bumper);

      this.sunWheelRotor.add(pivot);
      this.sunWheelGondolas.push(pivot);
    }

    g.add(this.sunWheelRotor);
    this.group.add(g);
  }

  /** 5. Lady Buddha (Tượng Phật Bà Quan Âm — Linh Ứng Pagoda) — sculpted draped robe, veil, crown & curved pagoda roofs */
  private buildLadyBuddha(world: WorldQuery): void {
    const [x, z] = latLonToWorld(16.1003, 108.2778);
    const baseY = this.getGroundY(world, x, z);

    const g = new THREE.Group();
    g.position.set(x, baseY, z);
    g.rotation.y = -Math.PI * 0.36;
    g.name = 'LadyBuddha';
    solidRound(world, g, 0, 0, 18.5, -20, 10.5);
    solidRound(world, g, 0, 0, 11, 0, 78);
    solidBox(world, g, 28, -10, 30, 20, -20, 20);

    const paveDiff = Assets.surfaces.paving.diff.clone();
    paveDiff.repeat.set(6, 6);
    paveDiff.needsUpdate = true;
    const stoneMat = new THREE.MeshStandardMaterial({
      color: 0xe6dfd4,
      normalMap: Assets.surfaces.paving.nor,
      normalScale: new THREE.Vector2(0.38, 0.38),
      roughness: 0.8,
    });
    const whiteStoneMat = new THREE.MeshStandardMaterial({ color: 0xf0eae0, roughness: 0.62 });
    const petalPinkMat = new THREE.MeshStandardMaterial({ color: 0xeec9d2, roughness: 0.36, metalness: 0.04 });
    const petalSoftMat = new THREE.MeshStandardMaterial({ color: 0xf6e2e6, roughness: 0.34, metalness: 0.04 });
    const petalIvoryMat = new THREE.MeshStandardMaterial({ color: 0xfbf8f3, roughness: 0.32, metalness: 0.04 });
    const goldMat = new THREE.MeshStandardMaterial({ color: 0xf0bc2e, metalness: 0.86, roughness: 0.22 });

    this.buddhaMarbleMat = new THREE.MeshPhysicalMaterial({
      color: 0xfbfcfa,
      emissive: 0xfff0d4,
      emissiveIntensity: 0.04,
      roughness: 0.28,
      metalness: 0.03,
      clearcoat: 0.28,
      clearcoatRoughness: 0.32,
    });
    this.pagodaLanternMat = new THREE.MeshStandardMaterial({
      color: 0xffd28a,
      emissive: 0xff8b24,
      emissiveIntensity: 0.35,
      roughness: 0.25,
    });

    // Broad 3-tier octagonal carved granite terrace w/ balusters & grand ceremonial front staircase
    const terrace = new THREE.Mesh(new THREE.CylinderGeometry(49, 55, 34, 16), stoneMat);
    terrace.position.y = -16.0;
    terrace.receiveShadow = true;
    g.add(terrace);

    const railCoping = new THREE.Mesh(new THREE.TorusGeometry(46.6, 0.28, 8, 48), whiteStoneMat);
    railCoping.rotation.x = Math.PI / 2;
    railCoping.position.y = 2.65;
    g.add(railCoping);
    const railLow = new THREE.Mesh(new THREE.TorusGeometry(46.6, 0.24, 6, 48), whiteStoneMat);
    railLow.rotation.x = Math.PI / 2;
    railLow.position.y = 1.2;
    g.add(railLow);

    // Instanced carved stone balusters + corner lotus posts leaving opening for grand front steps
    const balPts: THREE.Vector3[] = [];
    for (let i = 0; i < 64; i++) {
      const a = (i / 64) * Math.PI * 2;
      if (Math.abs(Math.sin(a) - 1.0) < 0.05) continue; // front stair gap near +Z (ang ≈ pi/2)
      balPts.push(new THREE.Vector3(Math.cos(a) * 46.6, 1.9, Math.sin(a) * 46.6));
    }
    const balMesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.28, 0.36, 1.35, 8), whiteStoneMat, balPts.length);
    const bd = new THREE.Object3D();
    balPts.forEach((p, idx) => {
      bd.position.copy(p);
      bd.rotation.set(0, 0, 0);
      bd.updateMatrix();
      balMesh.setMatrixAt(idx, bd.matrix);
    });
    balMesh.instanceMatrix.needsUpdate = true;
    g.add(balMesh);

    // Grand ceremonial front staircase (+Z) flanked by sloped cheek walls
    for (let st = 0; st < 8; st++) {
      const step = new THREE.Mesh(new THREE.BoxGeometry(11.5, 0.55, 1.6), whiteStoneMat);
      step.position.set(0, 0.85 - st * 0.42, 47.0 + st * 1.15);
      g.add(step);
    }
    for (const sx of [-6.4, 6.4]) {
      const cheek = new THREE.Mesh(new THREE.BoxGeometry(1.1, 3.2, 10.5), whiteStoneMat);
      cheek.position.set(sx, -0.4, 51.0);
      cheek.rotation.x = 0.28;
      g.add(cheek);
    }

    // Tiered octagonal carved plinth + flared triple-ring cupped lotus petals (~16.5m tall)
    const plinth = new THREE.Mesh(new THREE.CylinderGeometry(16.2, 19.6, 9.5, 12), stoneMat);
    plinth.position.y = 4.75;
    plinth.castShadow = true;
    g.add(plinth);
    const beadRing = new THREE.Mesh(new THREE.TorusGeometry(15.2, 0.55, 8, 24), goldMat);
    beadRing.rotation.x = Math.PI / 2;
    beadRing.position.y = 9.6;
    g.add(beadRing);
    const upperPlinth = new THREE.Mesh(new THREE.CylinderGeometry(13.8, 15.6, 3.2, 12), petalPinkMat);
    upperPlinth.position.y = 10.8;
    g.add(upperPlinth);

    // Cupped pointed lotus petals via ExtrudeGeometry (3 staggered graceful tiers!)
    const lPetShape = new THREE.Shape();
    lPetShape.moveTo(-2.1, 0);
    lPetShape.bezierCurveTo(-2.7, 2.2, -1.6, 4.4, 0, 5.4);
    lPetShape.bezierCurveTo(1.6, 4.4, 2.7, 2.2, 2.1, 0);
    lPetShape.closePath();
    const lPetGeo = new THREE.ExtrudeGeometry(lPetShape, { depth: 0.65, bevelEnabled: true, bevelSize: 0.22, bevelThickness: 0.22, bevelSegments: 2 });
    lPetGeo.translate(0, 0, -0.32);

    const tiers = [
      { n: 18, r: 13.6, y: 11.2, tilt: -0.92, scale: 1.08, mat: petalPinkMat },
      { n: 16, r: 12.4, y: 12.8, tilt: -0.66, scale: 0.96, mat: petalSoftMat },
      { n: 14, r: 11.0, y: 14.4, tilt: -0.38, scale: 0.85, mat: petalIvoryMat },
    ];
    for (let ti = 0; ti < tiers.length; ti++) {
      const tr = tiers[ti];
      for (let i = 0; i < tr.n; i++) {
        const ang = (i / tr.n) * Math.PI * 2 + ti * 0.22;
        const pet = new THREE.Mesh(lPetGeo, tr.mat);
        pet.position.set(Math.cos(ang) * tr.r, tr.y, Math.sin(ang) * tr.r);
        pet.rotation.y = -ang + Math.PI / 2;
        pet.rotation.x = tr.tilt;
        pet.scale.setScalar(tr.scale);
        pet.castShadow = true;
        g.add(pet);
      }
    }

    // --- High-Detail Sculpted 67m Quan Âm Statue (harmonic vertical drapery folds + flowing cloth veil!) ---
    const robeStations = [
      { y: 16.0, rx: 13.4, rz: 10.6, foldAmp: 0.58 },
      { y: 21.5, rx: 11.9, rz: 9.2, foldAmp: 0.52 },
      { y: 29.0, rx: 10.2, rz: 7.9, foldAmp: 0.44 },
      { y: 37.5, rx: 8.6, rz: 6.7, foldAmp: 0.34 },
      { y: 45.0, rx: 7.6, rz: 5.8, foldAmp: 0.26 }, // slender waist
      { y: 52.5, rx: 8.5, rz: 6.4, foldAmp: 0.22 }, // draped chest
      { y: 59.5, rx: 10.0, rz: 6.0, foldAmp: 0.16 }, // poised shoulders
      { y: 63.0, rx: 7.4, rz: 4.8, foldAmp: 0.10 }, // collar
      { y: 65.4, rx: 3.1, rz: 2.9, foldAmp: 0.02 }, // neck base
    ].map((st) => ({
      pos: new THREE.Vector3(0, st.y, 0),
      rx: st.rx,
      rz: st.rz,
      scaleFn: (a: number) => {
        const folds = Math.sin(a * 16 + st.y * 0.04) * 0.035 + Math.cos(a * 7 - 0.5) * 0.02;
        return 1.0 + folds * (st.foldAmp / 0.45);
      },
    }));
    const robeMesh = new THREE.Mesh(createTaperedLoft(robeStations, 42, 4), this.buddhaMarbleMat);
    robeMesh.castShadow = true;
    robeMesh.receiveShadow = true;
    g.add(robeMesh);

    // Graceful flowing sculpted cape/veil cloth hugging head/shoulders and billowing smoothly down the back!
    const vU = 22, vV = 18;
    const vPos: number[] = [];
    const vIdx: number[] = [];
    for (let iv = 0; iv <= vV; iv++) {
      const tv = iv / vV; // 0 = crown back, 1 = sweeping lower hem
      const y = THREE.MathUtils.lerp(75.5, 22.0, tv);
      const halfW = tv < 0.22 ? THREE.MathUtils.lerp(3.2, 8.8, tv / 0.22) : THREE.MathUtils.lerp(8.8, 12.6, (tv - 0.22) / 0.78);
      const backZ = tv < 0.25 ? THREE.MathUtils.lerp(-4.0, -6.2, tv / 0.25) : THREE.MathUtils.lerp(-6.2, -11.4, (tv - 0.25) / 0.75);
      for (let iu = 0; iu <= vU; iu++) {
        const tu = iu / vU; // 0..1 left-to-right across back
        const sn = (tu - 0.5) * 2; // -1..1
        const px = sn * halfW;
        // Wrap gently forward along outer shoulders/flanks & flutter with smooth ripples
        const wrapZ = Math.pow(Math.abs(sn), 2.1) * (tv < 0.3 ? 4.8 : 5.4);
        const ripple = Math.sin(sn * Math.PI * 5) * 0.45 * tv + Math.cos(tv * Math.PI * 2) * 0.3;
        vPos.push(px, y, backZ + wrapZ + ripple);
      }
    }
    const vStride = vU + 1;
    for (let iv = 0; iv < vV; iv++) {
      for (let iu = 0; iu < vU; iu++) {
        const a = iv * vStride + iu;
        const b = a + 1;
        const c = (iv + 1) * vStride + iu;
        const d = c + 1;
        vIdx.push(a, c, b, b, c, d);
      }
    }
    const veilGeo = new THREE.BufferGeometry();
    veilGeo.setAttribute('position', new THREE.Float32BufferAttribute(vPos, 3));
    veilGeo.setIndex(vIdx);
    veilGeo.computeVertexNormals();
    const veilMat = this.buddhaMarbleMat.clone();
    veilMat.side = THREE.DoubleSide;
    const veilMesh = new THREE.Mesh(veilGeo, veilMat);
    veilMesh.castShadow = true;
    g.add(veilMesh);

    // Sculpted waist sash sweeping gracefully across abdomen
    const sash = new THREE.Mesh(new THREE.TorusGeometry(7.7, 0.72, 8, 28), this.buddhaMarbleMat);
    sash.rotation.x = Math.PI / 2 + 0.16;
    sash.scale.set(1.06, 0.84, 1);
    sash.position.set(0, 45.2, 0.5);
    g.add(sash);

    // Graceful tapered lofted robe arms with wide hanging sleeves + mudra & nectar vase
    const leftArmGeo = createTaperedLoft([
      { pos: new THREE.Vector3(-9.0, 58.2, 0.6), rx: 2.3, rz: 2.6 },
      { pos: new THREE.Vector3(-8.8, 52.0, 3.2), rx: 2.6, rz: 3.1 },
      { pos: new THREE.Vector3(-5.8, 49.4, 6.2), rx: 1.9, rz: 2.3 },
      { pos: new THREE.Vector3(-3.0, 49.8, 7.8), rx: 1.05, rz: 1.1 },
    ], 16);
    const leftArm = new THREE.Mesh(leftArmGeo, this.buddhaMarbleMat);
    leftArm.castShadow = true;
    g.add(leftArm);

    // Sculpted LatheGeometry bình cam lồ (sacred elixir nectar vase) + delicate willow sprig
    const vaseProfile = [
      new THREE.Vector2(0.01, 0),
      new THREE.Vector2(1.05, 0.2),
      new THREE.Vector2(1.65, 1.5),
      new THREE.Vector2(1.38, 2.7),
      new THREE.Vector2(0.56, 3.4),
      new THREE.Vector2(0.52, 4.4),
      new THREE.Vector2(0.95, 4.9),
      new THREE.Vector2(0.82, 5.05),
    ];
    const vase = new THREE.Mesh(new THREE.LatheGeometry(vaseProfile, 16), this.buddhaMarbleMat);
    vase.position.set(-2.35, 49.6, 8.35);
    vase.rotation.set(0.18, 0, -0.14);
    g.add(vase);

    const rightArmGeo = createTaperedLoft([
      { pos: new THREE.Vector3(9.0, 58.2, 0.6), rx: 2.25, rz: 2.55 },
      { pos: new THREE.Vector3(8.9, 52.2, 3.1), rx: 2.55, rz: 2.95 },
      { pos: new THREE.Vector3(5.6, 52.5, 5.2), rx: 1.85, rz: 2.1 },
      { pos: new THREE.Vector3(2.9, 55.2, 6.2), rx: 0.95, rz: 1.0 },
    ], 16);
    const rightArm = new THREE.Mesh(rightArmGeo, this.buddhaMarbleMat);
    rightArm.castShadow = true;
    g.add(rightArm);

    // Sculpted serene head w/ neck, brow, nose bridge, lips, elongated earlobes, urna & ornate Amitabha crown
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(2.15, 2.75, 5.2, 16), this.buddhaMarbleMat);
    neck.position.set(0, 66.8, 0.35);
    g.add(neck);

    const head = new THREE.Mesh(new THREE.SphereGeometry(3.85, 24, 18), this.buddhaMarbleMat);
    head.scale.set(0.86, 1.14, 0.96);
    head.position.set(0, 71.8, 0.9);
    head.rotation.x = 0.14;
    head.castShadow = true;
    g.add(head);

    // Subtle sculpted facial features (nose bridge, brow arc, gentle lips, urna jewel, elongated ears)
    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.45, 1.65, 6), this.buddhaMarbleMat);
    nose.position.set(0, 71.6, 4.45);
    nose.rotation.x = 0.25;
    g.add(nose);
    const lips = new THREE.Mesh(new THREE.TorusGeometry(0.55, 0.15, 6, 12, Math.PI), this.buddhaMarbleMat);
    lips.position.set(0, 70.1, 4.18);
    lips.rotation.x = Math.PI - 0.15;
    g.add(lips);
    const urna = new THREE.Mesh(new THREE.SphereGeometry(0.24, 8, 6), goldMat);
    urna.position.set(0, 72.85, 4.32);
    g.add(urna);
    for (const s of [-1, 1]) {
      const ear = new THREE.Mesh(new THREE.CapsuleGeometry(0.48, 2.6, 6, 8), this.buddhaMarbleMat);
      ear.position.set(s * 3.15, 70.4, 0.7);
      ear.rotation.z = s * -0.1;
      g.add(ear);
    }

    // Traditional rounded chignon bun + golden lotus tiara + miniature seated Amitabha emblem + filigree halo
    const hairBun = new THREE.Mesh(new THREE.SphereGeometry(2.35, 16, 12), this.buddhaMarbleMat);
    hairBun.position.set(0, 76.6, 0.3);
    g.add(hairBun);
    const tiara = new THREE.Mesh(new THREE.TorusGeometry(3.25, 0.4, 8, 24, Math.PI * 1.15), goldMat);
    tiara.position.set(0, 74.9, 1.25);
    tiara.rotation.x = Math.PI * 0.35;
    tiara.rotation.z = -0.24;
    g.add(tiara);
    const amitabha = new THREE.Mesh(new THREE.SphereGeometry(0.68, 10, 8), goldMat);
    amitabha.scale.set(0.85, 1.25, 0.65);
    amitabha.position.set(0, 76.1, 3.35);
    g.add(amitabha);

    const halo = new THREE.Mesh(new THREE.TorusGeometry(8.2, 0.34, 8, 36), goldMat);
    halo.position.set(0, 72.8, -4.0);
    g.add(halo);
    const innerHalo = new THREE.Mesh(new THREE.TorusGeometry(6.8, 0.16, 6, 32), goldMat);
    innerHalo.position.set(0, 72.8, -4.0);
    g.add(innerHalo);

    // --- Prominent Linh Ứng Pagoda Pavilion w/ AUTHENTIC CURVED UPTURNED VIETNAMESE ROOFS ---
    const pagoda = new THREE.Group();
    pagoda.position.set(28, 0, -10);
    pagoda.rotation.y = 0.22;
    const hallRed = new THREE.MeshStandardMaterial({ color: 0x9b1f25, roughness: 0.48 });
    const tileGreen = new THREE.MeshStandardMaterial({
      color: 0x1b846d,
      normalMap: Assets.surfaces.rooftile.nor,
      normalScale: new THREE.Vector2(0.55, 0.55),
      roughness: 0.36,
      metalness: 0.2,
    });

    const hallBase = new THREE.Mesh(new THREE.BoxGeometry(31, 3.8, 21), stoneMat);
    hallBase.position.y = 1.9;
    hallBase.receiveShadow = true;
    pagoda.add(hallBase);

    for (let st = 0; st < 4; st++) {
      const pStep = new THREE.Mesh(new THREE.BoxGeometry(9.5, 0.65, 1.2), whiteStoneMat);
      pStep.position.set(0, 3.0 - st * 0.62, 11.2 + st * 1.0);
      pagoda.add(pStep);
    }

    const hallBody = new THREE.Mesh(new THREE.BoxGeometry(25, 10.5, 14.5), hallRed);
    hallBody.position.y = 8.9;
    hallBody.castShadow = true;
    pagoda.add(hallBody);

    // Ornate lacquered red colonnade w/ stone drum bases & golden capitals + triple entrance doors
    for (const px of [-9.5, -3.6, 3.6, 9.5]) {
      const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.9, 0.7, 10), whiteStoneMat);
      drum.position.set(px, 4.1, 8.6);
      pagoda.add(drum);
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.54, 0.62, 9.6, 10), hallRed);
      col.position.set(px, 9.1, 8.6);
      col.castShadow = true;
      pagoda.add(col);
      const cap = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.7, 1.45), goldMat);
      cap.position.set(px, 13.8, 8.6);
      pagoda.add(cap);
    }
    for (const dx of [-6.5, 0, 6.5]) {
      const dw = dx === 0 ? 4.4 : 2.8;
      const dh = dx === 0 ? 6.8 : 5.4;
      const doorFrame = new THREE.Mesh(new THREE.BoxGeometry(dw + 0.6, dh + 0.6, 0.45), goldMat);
      doorFrame.position.set(dx, 3.8 + dh * 0.5, 7.3);
      pagoda.add(doorFrame);
      const doorGlow = new THREE.Mesh(new THREE.BoxGeometry(dw, dh, 0.52), this.pagodaLanternMat);
      doorGlow.position.set(dx, 3.8 + dh * 0.5, 7.35);
      pagoda.add(doorGlow);
    }

    // Double-tier sweeping curved upturned Vietnamese jade-green pagoda roofs!
    const roof1 = buildCurvedPagodaRoof(33.5, 23.0, 14.0, 5.2, 2.35, tileGreen, goldMat, goldMat);
    roof1.position.y = 13.9;
    pagoda.add(roof1);

    const upperHall = new THREE.Mesh(new THREE.BoxGeometry(17.5, 4.2, 10.5), hallRed);
    upperHall.position.y = 18.2;
    pagoda.add(upperHall);

    const roof2 = buildCurvedPagodaRoof(23.5, 15.8, 10.8, 4.6, 2.1, tileGreen, goldMat, goldMat);
    roof2.position.y = 19.6;
    pagoda.add(roof2);

    // Hanging glowing lanterns beneath the curved front eave
    for (const lx of [-10.5, -5.0, 0, 5.0, 10.5]) {
      const lant = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 0.65, 1.35, 10), this.pagodaLanternMat);
      lant.position.set(lx, 12.6, 9.6);
      pagoda.add(lant);
    }
    g.add(pagoda);

    // Mount CC0 BellStructure.glb & ornate Lamp01.glb lanterns around the terrace courtyard!
    g.updateMatrixWorld(true);
    const localToWorld = (lx: number, ly: number, lz: number) => new THREE.Vector3(lx, ly, lz).applyMatrix4(g.matrixWorld);
    void this.mountPropGLB(MODEL_MANIFEST.bellStructure, localToWorld(-26, 0.9, 6), g.rotation.y + 0.35, 8.2);
    for (const [lx, lz] of [[-7.2, 43.0], [7.2, 43.0], [16.5, 4.5], [38.5, -1.0], [-20.0, 14.0]] as const) {
      void this.mountPropGLB(MODEL_MANIFEST.lamp01, localToWorld(lx, 0.9, lz), g.rotation.y, 3.6);
    }

    this.buddhaLight = new THREE.PointLight(0xffe7b8, 0, 155, 1.3);
    this.buddhaLight.position.set(0, 26, 18);
    g.add(this.buddhaLight);

    this.group.add(g);
  }

  update(dt: number, elapsed: number, nightFactor: number): void {
    this.adminGlassMat.emissiveIntensity = 0.05 + nightFactor * 1.15;
    sampleColorPalette(SUNWHEEL_PALETTE, elapsed * 0.05, this.tmpColor);
    this.adminCrownMat.emissive.copy(this.tmpColor);
    this.adminCrownMat.emissiveIntensity = 0.2 + nightFactor * 2.2;
    this.adminBeaconMat.emissiveIntensity = Math.sin(elapsed * 3.8) > 0.25 ? 2.6 : 0.2;

    this.cathedralWindowMat.emissiveIntensity = 0.1 + nightFactor * 1.55;
    this.cathedralRoseMat.emissiveIntensity = 0.14 + nightFactor * 1.9;

    for (let i = 0; i < this.loveLampMats.length; i++) {
      const pulse = 0.8 + 0.25 * Math.sin(elapsed * 2.2 + i * 0.9);
      this.loveLampMats[i].emissiveIntensity = (0.35 + nightFactor * 2.1) * pulse;
    }

    for (let i = 0; i < this.carpSprayParticles.length; i++) {
      const p = this.carpSprayParticles[i];
      p.t = (p.t + dt * p.speed) % 1.0;
      const arcDist = p.t * 28;
      const arcY = this.carpMouthWorld.y + p.t * 9.5 - p.t * p.t * 22.0;
      this.carpSprayArr[i * 3] = this.carpMouthWorld.x - arcDist + p.jitterX * p.t;
      this.carpSprayArr[i * 3 + 1] = Math.max(0.1, arcY);
      this.carpSprayArr[i * 3 + 2] = this.carpMouthWorld.z + p.jitterZ * p.t;
    }
    this.carpSprayGeo.attributes.position.needsUpdate = true;

    const spinSpeed = 0.095;
    this.sunWheelRotor.rotation.z += dt * spinSpeed;
    for (const pivot of this.sunWheelGondolas) {
      pivot.rotation.z = -this.sunWheelRotor.rotation.z;
    }
    for (let i = 0; i < this.sunWheelRimMats.length; i++) {
      sampleColorPalette(SUNWHEEL_PALETTE, elapsed * 0.14 + i * 0.35, this.tmpColor);
      this.sunWheelRimMats[i].emissive.copy(this.tmpColor);
      this.sunWheelRimMats[i].emissiveIntensity = 0.25 + nightFactor * 2.4;
    }
    for (let i = 0; i < this.sunWheelSpokeMats.length; i++) {
      sampleColorPalette(SUNWHEEL_PALETTE, elapsed * 0.24 + i / this.sunWheelSpokeMats.length, this.tmpColor);
      this.sunWheelSpokeMats[i].emissive.copy(this.tmpColor);
      this.sunWheelSpokeMats[i].emissiveIntensity = 0.18 + nightFactor * 2.3;
    }
    for (const gm of this.sunWheelPodGlassMats) {
      gm.emissiveIntensity = 0.1 + nightFactor * 1.15;
    }

    this.buddhaMarbleMat.emissiveIntensity = 0.02 + nightFactor * 0.28;
    this.buddhaLight.intensity = nightFactor * 155;
    this.pagodaLanternMat.emissiveIntensity = 0.18 + nightFactor * 2.2;
  }

  dispose(): void {
    this.disposed = true;
    this.group.traverse((obj) => {
      if ((obj as THREE.Mesh).geometry) (obj as THREE.Mesh).geometry.dispose();
    });
  }
}

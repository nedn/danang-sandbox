import * as THREE from 'three';
import { Assets } from '../render/Assets';
import { solidBox, solidRound } from './solids';
import { latLonToWorld } from '../core/geo';
import { instantiateModel, MODEL_MANIFEST } from '../render/gltfAssets';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { RoadsData, WorldQuery } from '../core/types';
import { getTowerGlassTextures } from './landmarkUtils';

/**
 * Workaround for KHR_mesh_quantization Int16Array positions being clamped to [-1, +1] by
 * BufferGeometry.applyMatrix4 in gltfAssets.extractInstancedMeshes(). Converts vertex attributes
 * to Float32Array before baking world transforms so CC0 props keep true real-world proportions.
 */
function extractFloatInstancedMeshes(
  group: THREE.Object3D,
): { geometry: THREE.BufferGeometry; material: THREE.Material }[] {
  group.updateMatrixWorld(true);
  const invRoot = new THREE.Matrix4().copy(group.matrixWorld).invert();
  const relMat = new THREE.Matrix4();
  const buckets = new Map<string, { material: THREE.Material; geos: THREE.BufferGeometry[] }>();

  const toFloatAttr = (attr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): THREE.Float32BufferAttribute => {
    const out = new Float32Array(attr.count * attr.itemSize);
    for (let i = 0; i < attr.count; i++) {
      for (let k = 0; k < attr.itemSize; k++) {
        out[i * attr.itemSize + k] = attr.getComponent(i, k);
      }
    }
    return new THREE.Float32BufferAttribute(out, attr.itemSize);
  };

  group.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.visible || Array.isArray(mesh.material)) return;
    const mat = mesh.material as THREE.Material;
    relMat.multiplyMatrices(invRoot, mesh.matrixWorld);

    const g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
    const pos = g.attributes.position as THREE.BufferAttribute | undefined;
    if (!pos) { g.dispose(); return; }
    g.setAttribute('position', toFloatAttr(pos));
    if (g.attributes.normal) {
      g.setAttribute('normal', toFloatAttr(g.attributes.normal as THREE.BufferAttribute));
    } else {
      g.computeVertexNormals();
    }
    if (g.attributes.uv) {
      g.setAttribute('uv', toFloatAttr(g.attributes.uv as THREE.BufferAttribute));
    } else {
      g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(pos.count * 2), 2));
    }
    for (const key of Object.keys(g.attributes)) {
      if (key !== 'position' && key !== 'normal' && key !== 'uv') {
        g.deleteAttribute(key);
      }
    }
    g.morphAttributes = {};
    g.applyMatrix4(relMat);
    if (relMat.determinant() < 0) {
      for (const attr of Object.values(g.attributes) as THREE.BufferAttribute[]) {
        for (let i = 0; i < pos.count; i += 3) {
          for (let k = 0; k < attr.itemSize; k++) {
            const tmp = attr.getComponent(i, k);
            attr.setComponent(i, k, attr.getComponent(i + 1, k));
            attr.setComponent(i + 1, k, tmp);
          }
        }
      }
    }

    const key = mat.uuid;
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { material: mat, geos: [] };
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
      for (const g of geos) {
        g.computeBoundingSphere();
        g.computeBoundingBox();
        out.push({ geometry: g, material });
      }
    }
  }
  return out;
}

interface BuoyItem {
  group: THREE.Group;
  baseY: number;
  phase: number;
}

type AirlineId = 'vietnam-airlines' | 'vietjet' | 'bamboo';

/** Recolors embedded GLTF airline texture in memory while preserving windows, wings, engines, and flipY=false. */
function recolorAirlineTexture(
  src: THREE.Texture | null,
  model: 'a320' | 'b737',
  airline: AirlineId,
): THREE.Texture | null {
  if (!src || !src.image) return src;
  const img = src.image as HTMLImageElement | ImageBitmap | HTMLCanvasElement;
  const w = (img as HTMLImageElement).width || (img as ImageBitmap).width;
  const h = (img as HTMLImageElement).height || (img as ImageBitmap).height;
  if (!w || !h) return src;

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return src;
  ctx.drawImage(img as CanvasImageSource, 0, 0, w, h);
  const imData = ctx.getImageData(0, 0, w, h);
  const d = imData.data;

  const palette: Record<AirlineId, { main: [number, number, number]; dark: [number, number, number]; gold: [number, number, number] }> = {
    'vietnam-airlines': { main: [0, 108, 134], dark: [0, 74, 98], gold: [232, 184, 42] },
    vietjet: { main: [224, 28, 34], dark: [185, 18, 26], gold: [252, 206, 20] },
    bamboo: { main: [0, 134, 62], dark: [0, 68, 92], gold: [110, 198, 72] },
  };
  const pal = palette[airline];

  for (let i = 0; i < d.length; i += 4) {
    const r = d[i], g = d[i + 1], b = d[i + 2];
    if (model === 'a320') {
      // KLM cyan upper fuselage
      if (b > r + 35 && g > r + 18 && b > 135 && r < 120) {
        const lum = Math.min(1.25, (g * 0.6 + b * 0.4) / 185);
        d[i] = Math.min(255, Math.round(pal.main[0] * lum));
        d[i + 1] = Math.min(255, Math.round(pal.main[1] * lum));
        d[i + 2] = Math.min(255, Math.round(pal.main[2] * lum));
      } else if (b > 55 && b > r * 1.9 && b > g * 1.45 && r < 68 && g < 80) {
        // KLM navy tail & engine nacelles
        const lum = Math.min(1.25, b / 105);
        d[i] = Math.min(255, Math.round(pal.dark[0] * lum));
        d[i + 1] = Math.min(255, Math.round(pal.dark[1] * lum));
        d[i + 2] = Math.min(255, Math.round(pal.dark[2] * lum));
      } else if (r > 195 && g > 130 && g < 215 && b < 110) {
        // Accent patch -> airline gold/yellow
        d[i] = pal.gold[0];
        d[i + 1] = pal.gold[1];
        d[i + 2] = pal.gold[2];
      }
    } else {
      // B737 forest green tail & forward fuselage sweep (preserving cabin windows & grey wings)
      if (g > r + 14 && g > b + 6 && g < 115 && r < 85 && b < 80) {
        const lum = Math.max(0.75, Math.min(1.2, g / 68));
        d[i] = Math.min(255, Math.round(pal.main[0] * lum));
        d[i + 1] = Math.min(255, Math.round(pal.main[1] * lum));
        d[i + 2] = Math.min(255, Math.round(pal.main[2] * lum));
      }
    }
  }
  ctx.putImageData(imData, 0, 0);

  const out = new THREE.CanvasTexture(canvas);
  out.colorSpace = THREE.SRGBColorSpace;
  out.flipY = src.flipY;
  out.wrapS = src.wrapS;
  out.wrapT = src.wrapT;
  out.anisotropy = src.anisotropy;
  out.needsUpdate = true;
  return out;
}

/** Converts Kenney parasol colormap bright fabric swatches to near-white so InstancedMesh.setColorAt renders vivid resort hues. */
function makeTintableParasolMap(src: THREE.Texture | null): THREE.Texture | null {
  if (!src || !src.image) return src;
  const img = src.image as HTMLImageElement | ImageBitmap | HTMLCanvasElement;
  const w = (img as HTMLImageElement).width || (img as ImageBitmap).width;
  const h = (img as HTMLImageElement).height || (img as ImageBitmap).height;
  if (!w || !h) return src;

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return src;
  ctx.drawImage(img as CanvasImageSource, 0, 0, w, h);
  const imData = ctx.getImageData(0, 0, w, h);
  const d = imData.data;

  // Row 0 of Kenney colormap holds the bright canopy fabric swatches; keep wood/pole browns in lower rows untouched.
  const fabricRowEnd = Math.floor(h * 0.5);
  for (let y = 0; y < fabricRowEnd; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const r = d[i], g = d[i + 1], b = d[i + 2];
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      if (maxC - minC > 30 && maxC > 110) {
        const lum = Math.min(255, Math.round(215 + ((r + g + b) / 3 - 110) * 0.35));
        d[i] = lum;
        d[i + 1] = lum;
        d[i + 2] = lum;
      }
    }
  }
  ctx.putImageData(imData, 0, 0);

  const out = new THREE.CanvasTexture(canvas);
  out.colorSpace = THREE.SRGBColorSpace;
  out.flipY = src.flipY;
  out.wrapS = src.wrapS;
  out.wrapT = src.wrapT;
  out.needsUpdate = true;
  return out;
}

/** Concave curved hipped thatch cabana roof with overhanging eaves */
function buildCurvedThatchRoof(radiusX: number, radiusZ: number, height: number, mat: THREE.Material): THREE.Mesh {
  const segs = 20;
  const rings = 6;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let r = 0; r <= rings; r++) {
    const t = r / rings; // 0 = peak, 1 = flared eave
    const radScale = Math.pow(t, 0.88);
    // Concave sagging thatch sweep
    const y = height * Math.pow(1 - t, 1.38);
    for (let s = 0; s <= segs; s++) {
      const a = (s / segs) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      // Rounded square footprint (superellipse)
      const px = Math.sign(ca) * Math.pow(Math.abs(ca), 0.58) * radiusX * radScale;
      const pz = Math.sign(sa) * Math.pow(Math.abs(sa), 0.58) * radiusZ * radScale;
      const cornerLift = Math.pow(Math.abs(ca * sa) * 2, 1.6) * 0.16 * t;
      positions.push(px, y + cornerLift, pz);
      uvs.push((s / segs) * 4, t * 2);
    }
  }
  const stride = segs + 1;
  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < segs; s++) {
      const a = r * stride + s;
      const b = a + 1;
      const c = (r + 1) * stride + s;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * Handcrafted Da Nang International Airport (terminal w/ exposed roof trusses,
 * articulated jet bridges, real GLB A320/B737/ATR-72 airliners in Vietnamese liveries,
 * detailed ATC tower, animated sequential approach lights)
 * AND My Khe Beach (instanced CC0 GLB parasols, lounge chairs & cafe chairs,
 * curved thatch cabanas, timber lifeguard watchtowers, boardwalks, moored buoys).
 */
export class AirportAndBeach {
  readonly group = new THREE.Group();

  private radarDish!: THREE.Group;
  private atcBeaconMat!: THREE.MeshStandardMaterial;
  private terminalGlassMat!: THREE.MeshStandardMaterial;
  private runwayEdgeMat!: THREE.MeshStandardMaterial;
  private rabbitLights: THREE.MeshStandardMaterial[] = [];
  private buoys: BuoyItem[] = [];
  private readonly glbGroup = new THREE.Group();
  private disposed = false;

  constructor(world: WorldQuery, roadsData?: RoadsData) {
    this.group.name = 'AirportAndBeach';
    this.glbGroup.name = 'AirportAndBeachGLB';
    this.buildAirport(world, roadsData);
    this.buildMyKheBeach(world);
    this.group.add(this.glbGroup);
  }

  /** Da Nang International Airport (16.0439..16.0600, ~108.2020) */
  private buildAirport(world: WorldQuery, roadsData?: RoadsData): void {
    const g = new THREE.Group();
    g.name = 'DaNangAirport';

    const [rwX, rwNorthZ] = latLonToWorld(16.0620, 108.2020);
    const [, rwSouthZ] = latLonToWorld(16.0430, 108.2020);
    const rwBaseY = Math.max(2.0, world.getTerrainHeight(rwX, (rwNorthZ + rwSouthZ) * 0.5));

    // --- Modern Curved Airport Terminal T1/T2 east of apron (lon ~108.2066) ---
    const [termX, termZ] = latLonToWorld(16.0545, 108.2066);
    const termY = Math.max(2.0, world.getTerrainHeight(termX, termZ));
    const termGroup = new THREE.Group();
    termGroup.position.set(termX, termY, termZ);
    solidBox(world, termGroup, 0, 0, 58, 290, -4, 15);

    const conc = Assets.surfaces.concrete;
    const cDiff = conc.diff.clone();
    cDiff.repeat.set(6, 12);
    cDiff.needsUpdate = true;
    const concreteMat = new THREE.MeshStandardMaterial({ color: 0xe6eaef, normalMap: conc.nor, normalScale: new THREE.Vector2(0.28, 0.28), roughness: 0.74 });
    const silverMat = new THREE.MeshStandardMaterial({ color: 0xd0d8e2, metalness: 0.74, roughness: 0.28 });
    const darkSteelMat = new THREE.MeshStandardMaterial({ color: 0x45505e, metalness: 0.65, roughness: 0.36 });
    const { map, emissiveMap } = getTowerGlassTextures();
    const gMap = map.clone();
    gMap.repeat.set(6, 1);
    gMap.needsUpdate = true;
    const gEm = emissiveMap.clone();
    gEm.repeat.set(6, 1);
    gEm.needsUpdate = true;
    this.terminalGlassMat = new THREE.MeshStandardMaterial({
      map: gMap,
      emissiveMap: gEm,
      emissive: 0xffe4b2,
      emissiveIntensity: 0.1,
      metalness: 0.68,
      roughness: 0.18,
    });

    // Main terminal hall slab + glazed curtain facade
    const hall = new THREE.Mesh(new THREE.BoxGeometry(58, 15, 290), this.terminalGlassMat);
    hall.position.y = 7.5;
    hall.castShadow = true;
    hall.receiveShadow = true;
    termGroup.add(hall);

    // Lower concrete base band & horizontal mid-concourse mullion beam
    const baseBand = new THREE.Mesh(new THREE.BoxGeometry(59.2, 2.2, 291), concreteMat);
    baseBand.position.y = 1.1;
    termGroup.add(baseBand);
    const midBeam = new THREE.Mesh(new THREE.BoxGeometry(59.4, 0.85, 291.5), silverMat);
    midBeam.position.y = 7.6;
    termGroup.add(midBeam);

    // Exposed vertical curtain-wall structural mullions (InstancedMesh)
    const mulCount = 34;
    const mullions = new THREE.InstancedMesh(new THREE.BoxGeometry(0.65, 15.2, 0.55), darkSteelMat, mulCount * 2);
    const md = new THREE.Object3D();
    let mi = 0;
    for (let i = 0; i < mulCount; i++) {
      const mz = -142 + (i / (mulCount - 1)) * 284;
      for (const sx of [-29.3, 29.3]) {
        md.position.set(sx, 7.6, mz);
        md.rotation.set(0, 0, 0);
        md.updateMatrix();
        mullions.setMatrixAt(mi++, md.matrix);
      }
    }
    mullions.instanceMatrix.needsUpdate = true;
    termGroup.add(mullions);

    // Sweeping seagull-wing curved silver roof overhanging apron & curbside
    const roofShape = new THREE.Shape();
    roofShape.moveTo(-44, -0.5);
    roofShape.quadraticCurveTo(-20, 8.2, 0, 12.6);
    roofShape.quadraticCurveTo(20, 8.2, 44, -0.5);
    roofShape.lineTo(44, 1.9);
    roofShape.quadraticCurveTo(20, 10.6, 0, 15.2);
    roofShape.quadraticCurveTo(-20, 10.6, -44, 1.9);
    roofShape.closePath();
    const roofGeo = new THREE.ExtrudeGeometry(roofShape, { depth: 318, bevelEnabled: false });
    roofGeo.translate(0, 0, -159);
    const roofMesh = new THREE.Mesh(roofGeo, silverMat);
    roofMesh.position.y = 14.4;
    roofMesh.castShadow = true;
    termGroup.add(roofMesh);

    // Exposed transverse arch rib trusses & angled support V-columns under overhanging roof eaves
    const ribShape = new THREE.Shape();
    ribShape.moveTo(-43, -1.2);
    ribShape.quadraticCurveTo(0, 11.4, 43, -1.2);
    ribShape.lineTo(43, 0.2);
    ribShape.quadraticCurveTo(0, 12.8, -43, 0.2);
    ribShape.closePath();
    const ribGeo = new THREE.ExtrudeGeometry(ribShape, { depth: 0.9, bevelEnabled: false });
    ribGeo.translate(0, 0, -0.45);
    const ribCount = 13;
    const ribs = new THREE.InstancedMesh(ribGeo, darkSteelMat, ribCount);
    const strutGeo = new THREE.CylinderGeometry(0.32, 0.38, 15.5, 6);
    const struts = new THREE.InstancedMesh(strutGeo, silverMat, ribCount * 2);
    let si = 0;
    for (let i = 0; i < ribCount; i++) {
      const rz = -148 + (i / (ribCount - 1)) * 296;
      md.position.set(0, 14.2, rz);
      md.rotation.set(0, 0, 0);
      md.updateMatrix();
      ribs.setMatrixAt(i, md.matrix);

      for (const sx of [-1, 1]) {
        md.position.set(sx * 33.5, 7.6, rz);
        md.rotation.set(0, 0, sx * -0.18);
        md.updateMatrix();
        struts.setMatrixAt(si++, md.matrix);
      }
    }
    ribs.instanceMatrix.needsUpdate = true;
    struts.instanceMatrix.needsUpdate = true;
    termGroup.add(ribs, struts);

    // Curbside drop-off canopy along east side of terminal
    const canopy = new THREE.Mesh(new THREE.BoxGeometry(11.5, 0.75, 250), silverMat);
    canopy.position.set(34.5, 5.8, 0);
    canopy.castShadow = true;
    termGroup.add(canopy);

    // 5 Articulated telescoping jet bridges extending onto the west apron
    const bridgeMat = new THREE.MeshStandardMaterial({ color: 0xecf1f6, roughness: 0.42 });
    const bootMat = new THREE.MeshStandardMaterial({ color: 0x262d36, roughness: 0.85 });
    const aircraftSpecs: Array<{ bz: number; kind: 'a320' | 'b737' | 'at72'; airline: AirlineId; dockX: number }> = [
      { bz: -108, kind: 'a320', airline: 'vietnam-airlines', dockX: -76 },
      { bz: -54, kind: 'b737', airline: 'vietjet', dockX: -76 },
      { bz: 0, kind: 'a320', airline: 'vietnam-airlines', dockX: -76 },
      { bz: 54, kind: 'b737', airline: 'bamboo', dockX: -76 },
      { bz: 108, kind: 'at72', airline: 'vietnam-airlines', dockX: -74 },
    ];

    for (const sp of aircraftSpecs) {
      const jb = new THREE.Group();
      jb.position.set(-29, 0, sp.bz);

      // Fixed terminal rotunda pier
      const rotunda = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 2.8, 7.2, 12), bridgeMat);
      rotunda.position.set(-1.5, 3.6, 0);
      jb.add(rotunda);

      // Telescoping accordioned corridor segments
      const segA = new THREE.Mesh(new THREE.BoxGeometry(14, 3.3, 3.5), bridgeMat);
      segA.position.set(-9.5, 5.0, 0);
      segA.castShadow = true;
      jb.add(segA);

      const segB = new THREE.Mesh(new THREE.BoxGeometry(12.5, 2.95, 3.05), bridgeMat);
      segB.position.set(-21.2, 4.7, 0);
      segB.castShadow = true;
      jb.add(segB);

      // Glazed upper window band & rubber docking canopy boot
      const winBand = new THREE.Mesh(new THREE.BoxGeometry(24, 1.1, 3.65), this.terminalGlassMat);
      winBand.position.set(-14.5, 5.4, 0);
      jb.add(winBand);

      const boot = new THREE.Mesh(new THREE.BoxGeometry(1.6, 3.2, 3.4), bootMat);
      boot.position.set(-27.8, 4.65, 0);
      jb.add(boot);

      // Hydraulic lift column + twin bogie wheels grounded cleanly onto apron
      const lift = new THREE.Mesh(new THREE.BoxGeometry(1.1, 4.2, 2.9), darkSteelMat);
      lift.position.set(-25.2, 2.3, 0);
      jb.add(lift);
      for (const wz of [-1.25, 1.25]) {
        const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.45, 10), bootMat);
        wheel.rotation.x = Math.PI / 2;
        wheel.position.set(-25.2, 0.55, wz);
        jb.add(wheel);
      }

      termGroup.add(jb);
    }

    // Apron concrete foundation skirt
    const apronBase = new THREE.Mesh(new THREE.BoxGeometry(120, 4, 340), concreteMat);
    apronBase.position.set(-24, -1.9, 0);
    apronBase.receiveShadow = true;
    termGroup.add(apronBase);
    g.add(termGroup);

    // Load real GLB airliners asynchronously (mounted into glbGroup with terminal world transform)
    const termWorldPos = new THREE.Vector3(termX, termY + 0.12, termZ);
    void this.loadAirliners(termWorldPos, aircraftSpecs);

    // --- Air Traffic Control Tower (~58m tall, refined cab & buttresses) ---
    const [atcX, atcZ] = latLonToWorld(16.0578, 108.2062);
    const atcY = Math.max(2.0, world.getTerrainHeight(atcX, atcZ));
    const atc = new THREE.Group();
    atc.position.set(atcX, atcY, atcZ);
    solidRound(world, atc, 0, 0, 5.4, -4, 58);

    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 5.4, 42, 16), concreteMat);
    shaft.position.y = 21;
    shaft.castShadow = true;
    atc.add(shaft);

    // 4 subtle vertical concrete architectural ribs climbing the ATC tower shaft
    for (let i = 0; i < 4; i++) {
      const ang = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const fin = new THREE.Mesh(new THREE.BoxGeometry(1.1, 41, 1.5), silverMat);
      fin.position.set(Math.cos(ang) * 4.2, 20.5, Math.sin(ang) * 4.2);
      fin.rotation.y = -ang;
      fin.rotation.z = 0.04;
      atc.add(fin);
    }

    // Flared collar + exterior catwalk deck & guardrail
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(7.2, 3.4, 5.5, 12), concreteMat);
    neck.position.y = 43.5;
    atc.add(neck);

    const catwalk = new THREE.Mesh(new THREE.CylinderGeometry(8.6, 7.6, 0.7, 12), silverMat);
    catwalk.position.y = 46.2;
    atc.add(catwalk);
    const catRail = new THREE.Mesh(new THREE.TorusGeometry(8.45, 0.14, 6, 24), darkSteelMat);
    catRail.rotation.x = Math.PI / 2;
    catRail.position.y = 47.4;
    atc.add(catRail);

    // Canted octagonal tinted-glass ATC cab with dark mullion frames
    const cab = new THREE.Mesh(
      new THREE.CylinderGeometry(8.1, 6.5, 5.8, 8),
      new THREE.MeshStandardMaterial({
        color: 0x1a384c,
        emissive: 0x62e0c4,
        emissiveIntensity: 0.3,
        metalness: 0.78,
        roughness: 0.14,
      }),
    );
    cab.position.y = 49.4;
    atc.add(cab);

    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2;
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.26, 6.0, 0.35), darkSteelMat);
      m.position.set(Math.cos(ang) * 7.25, 49.4, Math.sin(ang) * 7.25);
      m.rotation.y = -ang;
      m.rotation.z = -0.26;
      atc.add(m);
    }

    const cabRoof = new THREE.Mesh(new THREE.ConeGeometry(9.2, 2.8, 8), silverMat);
    cabRoof.position.y = 53.6;
    atc.add(cabRoof);

    // Rotating curved parabolic radar dish
    this.radarDish = new THREE.Group();
    this.radarDish.position.y = 56.2;
    const pedestal = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.9, 1.5, 8), darkSteelMat);
    this.radarDish.add(pedestal);
    const dishShape = new THREE.CylinderGeometry(4.4, 4.4, 1.4, 16, 1, true, -0.5, 1.0);
    dishShape.rotateZ(Math.PI / 2);
    const dishMat = new THREE.MeshStandardMaterial({ color: 0xf4f7fa, roughness: 0.3, side: THREE.DoubleSide });
    const dish = new THREE.Mesh(dishShape, dishMat);
    dish.rotation.set(0, Math.PI / 2, Math.PI / 2);
    dish.position.set(0, 1.25, -3.6);
    this.radarDish.add(dish);
    atc.add(this.radarDish);

    this.atcBeaconMat = new THREE.MeshStandardMaterial({ color: 0xff2244, emissive: 0xff1133, emissiveIntensity: 2.0 });
    const atcBeacon = new THREE.Mesh(new THREE.SphereGeometry(0.75, 8, 8), this.atcBeaconMat);
    atcBeacon.position.y = 58.6;
    atc.add(atcBeacon);
    g.add(atc);

    // --- Runway Threshold Lights, Edge Lights & Sequential Approach "Rabbit" Lights ---
    const runwaySegs: Array<{ p0: [number, number]; p1: [number, number]; halfW: number }> = [];
    if (roadsData?.roads?.length) {
      for (const r of roadsData.roads) {
        if (r.cls === 'runway' && r.points.length >= 2) {
          const a = r.points[0];
          const b = r.points[r.points.length - 1];
          if (a[1] <= b[1]) {
            runwaySegs.push({ p0: a, p1: b, halfW: (r.width || 45) * 0.5 + 1.5 });
          } else {
            runwaySegs.push({ p0: b, p1: a, halfW: (r.width || 45) * 0.5 + 1.5 });
          }
        }
      }
    }
    if (runwaySegs.length === 0) {
      runwaySegs.push({ p0: [rwX, rwNorthZ], p1: [rwX, rwSouthZ], halfW: 24 });
    }

    const rwEdgePositions: THREE.Vector3[] = [];
    const rwThreshPositions: THREE.Vector3[] = [];
    const rwEndPositions: THREE.Vector3[] = [];

    for (const seg of runwaySegs) {
      const dx = seg.p1[0] - seg.p0[0];
      const dz = seg.p1[1] - seg.p0[1];
      const len = Math.max(1, Math.hypot(dx, dz));
      const ux = dx / len;
      const uz = dz / len;
      const px = -uz;
      const pz = ux;

      const edgeLenSteps = 26;
      for (let i = 0; i <= edgeLenSteps; i++) {
        const f = i / edgeLenSteps;
        const cx = seg.p0[0] + dx * f;
        const cz = seg.p0[1] + dz * f;
        for (const s of [-1, 1]) {
          const ex = cx + px * seg.halfW * s;
          const ez = cz + pz * seg.halfW * s;
          const ey = Math.max(rwBaseY, world.getTerrainHeight(ex, ez)) + 0.55;
          rwEdgePositions.push(new THREE.Vector3(ex, ey, ez));
        }
      }
      for (let k = -4; k <= 4; k++) {
        const offset = (k / 4) * (seg.halfW * 0.88);
        const sx = seg.p1[0] + px * offset;
        const sz = seg.p1[1] + pz * offset;
        rwThreshPositions.push(new THREE.Vector3(sx, Math.max(rwBaseY, world.getTerrainHeight(sx, sz)) + 0.65, sz));
        const nx = seg.p0[0] + px * offset;
        const nz = seg.p0[1] + pz * offset;
        rwEndPositions.push(new THREE.Vector3(nx, Math.max(rwBaseY, world.getTerrainHeight(nx, nz)) + 0.65, nz));
      }
    }

    const addInstancedLights = (pts: THREE.Vector3[], mat: THREE.Material, radius = 0.72) => {
      const mesh = new THREE.InstancedMesh(new THREE.SphereGeometry(radius, 6, 5), mat, pts.length);
      const d = new THREE.Object3D();
      pts.forEach((p, idx) => {
        d.position.copy(p);
        d.updateMatrix();
        mesh.setMatrixAt(idx, d.matrix);
      });
      mesh.instanceMatrix.needsUpdate = true;
      g.add(mesh);
    };

    this.runwayEdgeMat = new THREE.MeshStandardMaterial({ color: 0xfff5dc, emissive: 0xffe49e, emissiveIntensity: 0.9 });
    addInstancedLights(rwEdgePositions, this.runwayEdgeMat, 0.72);
    addInstancedLights(rwThreshPositions, new THREE.MeshStandardMaterial({ color: 0x22ff88, emissive: 0x00ee66, emissiveIntensity: 1.8 }), 0.85);
    addInstancedLights(rwEndPositions, new THREE.MeshStandardMaterial({ color: 0xff3344, emissive: 0xff1122, emissiveIntensity: 1.8 }), 0.85);

    const prim = runwaySegs[0];
    const pdx = prim.p1[0] - prim.p0[0];
    const pdz = prim.p1[1] - prim.p0[1];
    const plen = Math.max(1, Math.hypot(pdx, pdz));
    const pux = pdx / plen;
    const puz = pdz / plen;
    for (let i = 0; i < 10; i++) {
      const dist = 32 + i * 34;
      const lx = prim.p1[0] + pux * dist;
      const lz = prim.p1[1] + puz * dist;
      const ly = Math.max(1.5, world.getTerrainHeight(lx, lz)) + 1.4;
      const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xdff6ff, emissiveIntensity: 0.5 });
      this.rabbitLights.push(mat);
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(1.15, 7, 6), mat);
      bulb.position.set(lx, ly, lz);
      g.add(bulb);
    }

    this.group.add(g);
  }

  private async loadAirliners(
    termWorldPos: THREE.Vector3,
    specs: Array<{ bz: number; kind: 'a320' | 'b737' | 'at72'; airline: AirlineId; dockX: number }>,
  ): Promise<void> {
    await Promise.all(
      specs.map(async (sp) => {
        try {
          const entry =
            sp.kind === 'a320'
              ? MODEL_MANIFEST.a320
              : sp.kind === 'b737'
                ? MODEL_MANIFEST.b737
                : MODEL_MANIFEST.at72;

          const inst = await instantiateModel(entry.url, {
            rotateY: entry.rotateY,
            targetLength: entry.targetLength,
            groundY: 0,
            castShadow: true,
            receiveShadow: true,
          });
          if (this.disposed) return;

          // Repaint fuselage/tail textures in authentic Vietnamese airline liveries
          inst.group.traverse((obj) => {
            const mesh = obj as THREE.Mesh;
            if (!mesh.isMesh) return;
            const mat = mesh.material as THREE.MeshStandardMaterial;
            if (sp.kind === 'at72') {
              mat.color.setHex(0xf3f7fa);
              mat.roughness = 0.28;
              mat.metalness = 0.25;
            } else {
              const repainted = recolorAirlineTexture(mat.map, sp.kind, sp.airline);
              if (repainted) {
                mat.map = repainted;
                mat.color.setHex(0xffffff);
                mat.roughness = 0.26;
                mat.metalness = 0.22;
                mat.needsUpdate = true;
              }
            }
          });

          // Add Vietnam Airlines teal/gold tail cap accent on untextured ATR-72 turboprop
          if (sp.kind === 'at72') {
            const teal = new THREE.MeshStandardMaterial({ color: 0x006885, roughness: 0.26, metalness: 0.25 });
            const gold = new THREE.MeshStandardMaterial({ color: 0xe8b82e, roughness: 0.24, metalness: 0.72 });
            // Model forward nose is -Z after rotateY
            const fin = new THREE.Mesh(new THREE.BoxGeometry(0.32, 3.3, 2.8), teal);
            fin.position.set(0, 4.4, 11.4);
            fin.rotation.x = -0.3;
            inst.group.add(fin);
            const stripe = new THREE.Mesh(new THREE.BoxGeometry(2.15, 0.26, 11.8), gold);
            stripe.position.set(0, 2.05, 0.6);
            inst.group.add(stripe);
          }

          // Orient nose toward terminal jet bridge (+X in terminal space)
          inst.group.rotation.y = -Math.PI / 2;
          inst.group.position.set(termWorldPos.x + sp.dockX, termWorldPos.y, termWorldPos.z + sp.bz);
          this.glbGroup.add(inst.group);
        } catch (err) {
          console.warn(`[AirportAndBeach] Failed to load ${sp.kind} GLB:`, err);
        }
      }),
    );
  }

  /** My Khe Beach (16.046..16.074, ~108.2485) — CC0 GLB parasols, loungers, chairs + cabanas & watchtowers */
  private buildMyKheBeach(world: WorldQuery): void {
    const g = new THREE.Group();
    g.name = 'MyKheBeach';

    const umbrellaColors = [0xff5a5f, 0x00b4d8, 0xffbe0b, 0xf8f9fa, 0xfb8500, 0x2ec4b6];
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x6f4e37, roughness: 0.85 });
    const woodMat = new THREE.MeshStandardMaterial({ color: 0xb98c5c, roughness: 0.8 });
    const whiteTowerMat = new THREE.MeshStandardMaterial({ color: 0xf4f6f8, roughness: 0.55 });
    const linenMat = new THREE.MeshStandardMaterial({ color: 0xf8f5ec, roughness: 0.88, side: THREE.DoubleSide });
    const redRoofMat = new THREE.MeshStandardMaterial({
      color: 0xd62828,
      map: Assets.surfaces.corrugated.diff,
      normalMap: Assets.surfaces.corrugated.nor,
      normalScale: new THREE.Vector2(0.5, 0.5),
      roughness: 0.48,
      metalness: 0.25,
    });
    const thatchMat = new THREE.MeshStandardMaterial({ color: 0xc9a362, roughness: 0.94 });

    const umbrellaPositions: Array<{ x: number; y: number; z: number; yaw: number; colorIdx: number }> = [];
    const chairTransforms: Array<{ x: number; y: number; z: number; yaw: number }> = [];
    const cafeChairTransforms: Array<{ x: number; y: number; z: number; yaw: number }> = [];
    const towerSpots: Array<{ x: number; y: number; z: number }> = [];
    const cabanaSpots: Array<{ x: number; y: number; z: number }> = [];
    const boardwalkSpots: Array<{ x: number; y: number; z: number }> = [];
    const buoySpots: Array<{ x: number; z: number }> = [];

    const samples = 110;
    for (let i = 0; i < samples; i++) {
      const lat = THREE.MathUtils.lerp(16.046, 16.074, i / (samples - 1));
      const [, z] = latLonToWorld(lat, 108.2485);

      let shoreX = Number.NaN;
      for (let dLon = 0; dLon <= 0.0085; dLon += 0.00014) {
        const [sx] = latLonToWorld(lat, 108.2448 + dLon);
        if (world.isWater(sx, z)) {
          shoreX = sx;
          break;
        }
      }
      if (Number.isNaN(shoreX)) continue;

      const dryEndX = shoreX - 11;

      const rowOffsets = [19, 34, 49];
      for (let r = 0; r < rowOffsets.length; r++) {
        if ((i + r) % 3 === 1 && r === 2) continue;
        const ux = shoreX - rowOffsets[r] + (Math.random() - 0.5) * 4.5;
        const uz = z + (Math.random() - 0.5) * 6.0;
        if (!world.isWater(ux, uz) && ux < dryEndX) {
          const uy = Math.max(0.35, world.getTerrainHeight(ux, uz));
          const colorIdx = (i + r * 2) % umbrellaColors.length;
          umbrellaPositions.push({ x: ux, y: uy, z: uz, yaw: Math.random() * Math.PI * 2, colorIdx });
          chairTransforms.push({ x: ux + 0.5, y: uy, z: uz - 2.25, yaw: -Math.PI / 2 + 0.08 });
          chairTransforms.push({ x: ux + 0.5, y: uy, z: uz + 2.25, yaw: -Math.PI / 2 - 0.08 });
        }
      }

      if (i % 10 === 5) {
        const cx = shoreX - 62;
        if (!world.isWater(cx, z)) {
          const cy = Math.max(0.45, world.getTerrainHeight(cx, z));
          cabanaSpots.push({ x: cx, y: cy, z });
          // Cluster of 4 coastal beach chairs around each cabana
          for (const [ox, oz, oy] of [[3.8, -1.6, -1.2], [3.8, 1.6, -1.9], [4.6, -0.6, -1.5], [4.6, 0.8, -1.6]] as const) {
            cafeChairTransforms.push({ x: cx + ox, y: cy, z: z + oz, yaw: oy });
          }
        }
      }

      if (i % 14 === 7) {
        const tx = shoreX - 24;
        if (!world.isWater(tx, z)) {
          towerSpots.push({ x: tx, y: Math.max(0.35, world.getTerrainHeight(tx, z)), z });
        }
      }

      if (i % 9 === 2) {
        const bx = shoreX - 68;
        if (!world.isWater(bx, z)) {
          boardwalkSpots.push({ x: bx, y: Math.max(0.5, world.getTerrainHeight(bx, z)), z });
        }
      }

      if (i % 4 === 0) {
        buoySpots.push({ x: shoreX + 42, z });
      }
    }

    // Timber-framed curved thatch beach cabanas w/ corner knee braces, white linen drapes & bar counter
    for (const c of cabanaSpots) {
      const hut = new THREE.Group();
      hut.position.set(c.x, c.y, c.z);

      const deck = new THREE.Mesh(new THREE.BoxGeometry(5.8, 0.38, 5.8), woodMat);
      deck.position.y = 0.2;
      deck.receiveShadow = true;
      hut.add(deck);
      const step = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.22, 2.8), woodMat);
      step.position.set(3.2, 0.1, 0);
      hut.add(step);

      for (const sx of [-2.4, 2.4]) {
        for (const sz of [-2.4, 2.4]) {
          const post = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.17, 3.3, 8), poleMat);
          post.position.set(sx, 1.85, sz);
          post.castShadow = true;
          hut.add(post);

          // Angled knee braces tying top beam into corner posts
          const brace = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.95, 0.12), poleMat);
          brace.position.set(sx * 0.85, 2.95, sz);
          brace.rotation.z = sx > 0 ? 0.72 : -0.72;
          hut.add(brace);

          // Tied-back cream linen resort corner drape
          const drape = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.34, 2.8, 6, 1, true), linenMat);
          drape.position.set(sx * 0.94, 1.75, sz * 0.94);
          hut.add(drape);
        }
      }

      // Perimeter eave lintel beams & service bar counter
      for (const sz of [-2.4, 2.4]) {
        const beam = new THREE.Mesh(new THREE.BoxGeometry(5.2, 0.22, 0.22), poleMat);
        beam.position.set(0, 3.35, sz);
        hut.add(beam);
      }
      const counter = new THREE.Mesh(new THREE.BoxGeometry(0.95, 1.05, 3.4), woodMat);
      counter.position.set(-1.1, 0.9, 0);
      hut.add(counter);

      const roof = buildCurvedThatchRoof(4.35, 4.35, 2.45, thatchMat);
      roof.position.y = 3.25;
      hut.add(roof);
      g.add(hut);
    }

    // Proper wooden lifeguard watchtowers w/ splayed stilts, X-bracing, railings, climbing ladder, shutters & flag
    const flagMat = new THREE.MeshStandardMaterial({ color: 0xffbe0b, roughness: 0.7, side: THREE.DoubleSide });
    const ringMat = new THREE.MeshStandardMaterial({ color: 0xff4500, roughness: 0.45 });
    for (const s of towerSpots) {
      const t = new THREE.Group();
      t.position.set(s.x, s.y, s.z);

      // 4 battered splayed timber corner legs + X-cross bracing
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const leg = new THREE.Mesh(new THREE.BoxGeometry(0.26, 3.9, 0.26), woodMat);
          leg.position.set(sx * 1.45, 1.85, sz * 1.45);
          leg.rotation.set(sz * -0.09, 0, sx * 0.09);
          leg.castShadow = true;
          t.add(leg);
        }
      }
      for (const side of [-1, 1]) {
        for (const diag of [-1, 1]) {
          const brace = new THREE.Mesh(new THREE.BoxGeometry(0.11, 3.9, 0.14), poleMat);
          brace.position.set(0, 1.8, side * 1.48);
          brace.rotation.z = diag * 0.68;
          t.add(brace);
        }
      }

      // Slatted raised platform & full perimeter railing
      const platform = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.34, 3.8), woodMat);
      platform.position.y = 3.65;
      platform.castShadow = true;
      t.add(platform);

      for (const side of [-1, 1]) {
        const railX = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.12, 0.12), whiteTowerMat);
        railX.position.set(0, 4.7, side * 1.82);
        t.add(railX);
        if (side > 0) {
          const railZ = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 3.8), whiteTowerMat);
          railZ.position.set(side * 1.82, 4.7, 0);
          t.add(railZ);
        }
      }
      for (const sx of [-1.8, 0, 1.8]) {
        for (const sz of [-1.8, 1.8]) {
          const rp = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.05, 0.12), whiteTowerMat);
          rp.position.set(sx, 4.2, sz);
          t.add(rp);
        }
      }

      // Slanted timber climbing ladder descending west side (-X)
      const ladGroup = new THREE.Group();
      ladGroup.position.set(-2.35, 1.85, 0);
      ladGroup.rotation.z = -0.34;
      for (const lz of [-0.42, 0.42]) {
        const rail = new THREE.Mesh(new THREE.BoxGeometry(0.12, 4.1, 0.12), poleMat);
        rail.position.set(0, 0, lz);
        ladGroup.add(rail);
      }
      for (let r = 0; r < 9; r++) {
        const rung = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.08, 0.88), woodMat);
        rung.position.set(0, -1.6 + r * 0.42, 0);
        ladGroup.add(rung);
      }
      t.add(ladGroup);

      // Angled observation cabin w/ open viewing window bays & awning shutter facing ocean (+X)
      const cabin = new THREE.Mesh(new THREE.BoxGeometry(2.3, 1.25, 2.3), whiteTowerMat);
      cabin.position.y = 4.4;
      cabin.castShadow = true;
      t.add(cabin);
      for (const sx of [-1.05, 1.05]) {
        for (const sz of [-1.05, 1.05]) {
          const cp = new THREE.Mesh(new THREE.BoxGeometry(0.18, 1.3, 0.18), whiteTowerMat);
          cp.position.set(sx, 5.65, sz);
          t.add(cp);
        }
      }
      const shutter = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.08, 2.2), whiteTowerMat);
      shutter.position.set(1.55, 6.0, 0);
      shutter.rotation.z = -0.45;
      t.add(shutter);

      const roof = new THREE.Mesh(new THREE.ConeGeometry(2.6, 1.2, 4), redRoofMat);
      roof.position.y = 6.7;
      roof.rotation.y = Math.PI / 4;
      roof.castShadow = true;
      t.add(roof);

      // Rescue ring buoy mounted on ocean-facing railing + safety flag
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.38, 0.11, 8, 14), ringMat);
      ring.position.set(1.9, 4.35, 0.65);
      ring.rotation.y = Math.PI / 2;
      t.add(ring);

      const flagPole = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 2.6, 6), whiteTowerMat);
      flagPole.position.set(0, 8.2, 0);
      t.add(flagPole);
      const flag = new THREE.Mesh(new THREE.PlaneGeometry(1.15, 0.65), flagMat);
      flag.position.set(-0.6, 8.95, 0);
      t.add(flag);

      g.add(t);
    }

    // Wooden boardwalk beach entries
    for (const b of boardwalkSpots) {
      const bw = new THREE.Mesh(new THREE.BoxGeometry(22, 0.34, 3.8), woodMat);
      bw.position.set(b.x, b.y + 0.2, b.z);
      bw.receiveShadow = true;
      g.add(bw);
      // Low edge kerbs
      for (const sz of [-1.85, 1.85]) {
        const curb = new THREE.Mesh(new THREE.BoxGeometry(22, 0.18, 0.22), poleMat);
        curb.position.set(b.x, b.y + 0.42, b.z + sz);
        g.add(curb);
      }
    }

    // Proper tapered floating coastal swim-zone buoys w/ reflective stripe & top fin
    const buoyOrangeMat = new THREE.MeshStandardMaterial({ color: 0xff5400, emissive: 0xff3b00, emissiveIntensity: 0.25, roughness: 0.35 });
    const buoyWhiteMat = new THREE.MeshStandardMaterial({ color: 0xf8f9fa, roughness: 0.4 });
    const buoyBodyGeo = new THREE.CylinderGeometry(0.68, 0.85, 1.45, 10);
    const buoyStripeGeo = new THREE.CylinderGeometry(0.76, 0.78, 0.34, 10);
    const buoyFinGeo = new THREE.ConeGeometry(0.38, 0.9, 6);
    buoySpots.forEach((b, i) => {
      const bg = new THREE.Group();
      bg.position.set(b.x, 0.3, b.z);
      bg.add(new THREE.Mesh(buoyBodyGeo, buoyOrangeMat));
      const stripe = new THREE.Mesh(buoyStripeGeo, buoyWhiteMat);
      stripe.position.set(0, 0.25, 0);
      bg.add(stripe);
      const fin = new THREE.Mesh(buoyFinGeo, buoyOrangeMat);
      fin.position.set(0, 1.1, 0);
      bg.add(fin);
      g.add(bg);
      this.buoys.push({ group: bg, baseY: 0.3, phase: i * 1.1 });
    });

    this.group.add(g);

    // Load instanced CC0 GLB beach furniture asynchronously
    void this.loadBeachGLBs(umbrellaPositions, chairTransforms, cafeChairTransforms, umbrellaColors);
  }

  private async loadBeachGLBs(
    umbrellaPositions: Array<{ x: number; y: number; z: number; yaw: number; colorIdx: number }>,
    chairTransforms: Array<{ x: number; y: number; z: number; yaw: number }>,
    cafeChairTransforms: Array<{ x: number; y: number; z: number; yaw: number }>,
    umbrellaColors: number[],
  ): Promise<void> {
    const dummy = new THREE.Object3D();
    const col = new THREE.Color();

    // 1. CC0 Parasols (detail-parasol-a.glb)
    if (umbrellaPositions.length > 0) {
      try {
        const inst = await instantiateModel(MODEL_MANIFEST.parasol.url, {
          targetHeight: 3.15,
          groundY: 0,
        });
        if (this.disposed) return;
        const parts = extractFloatInstancedMeshes(inst.group);
        for (const p of parts) {
          const mat = p.material as THREE.MeshStandardMaterial;
          const tintMap = makeTintableParasolMap(mat.map);
          if (tintMap) mat.map = tintMap;
          mat.roughness = 0.65;
          mat.metalness = 0.0;
          mat.side = THREE.DoubleSide;
          const mesh = new THREE.InstancedMesh(p.geometry, mat, umbrellaPositions.length);
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          umbrellaPositions.forEach((u, i) => {
            dummy.position.set(u.x, u.y, u.z);
            dummy.rotation.set(0.03, u.yaw, 0.02);
            dummy.scale.set(1.25, 1.0, 1.25);
            dummy.updateMatrix();
            mesh.setMatrixAt(i, dummy.matrix);
            col.setHex(umbrellaColors[u.colorIdx]);
            mesh.setColorAt(i, col);
          });
          mesh.instanceMatrix.needsUpdate = true;
          if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
          this.glbGroup.add(mesh);
        }
      } catch (err) {
        console.warn('[AirportAndBeach] Failed to load parasol GLB:', err);
      }
    }

    // 2. CC0 Lounge Chairs (loungeChair.glb — reshaped to sleek low-profile coastal sun loungers!)
    if (chairTransforms.length > 0) {
      try {
        const inst = await instantiateModel(MODEL_MANIFEST.loungeChair.url, {
          targetHeight: 0.78,
          groundY: 0,
        });
        if (this.disposed) return;
        const parts = extractFloatInstancedMeshes(inst.group);
        for (const p of parts) {
          const mat = p.material as THREE.MeshStandardMaterial;
          const isCushion = mat.name.toLowerCase().includes('carpet');
          if (isCushion) mat.color.setHex(0xffffff);
          const mesh = new THREE.InstancedMesh(p.geometry, mat, chairTransforms.length);
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          chairTransforms.forEach((c, i) => {
            dummy.position.set(c.x, c.y, c.z);
            dummy.rotation.set(0, c.yaw, 0);
            dummy.scale.set(1.0, 0.78, 1.9);
            dummy.updateMatrix();
            mesh.setMatrixAt(i, dummy.matrix);
            if (isCushion) {
              col.setHex(i % 4 === 0 ? 0x2ec4b6 : i % 4 === 2 ? 0xff7f50 : 0xf4f1ea);
              mesh.setColorAt(i, col);
            }
          });
          mesh.instanceMatrix.needsUpdate = true;
          if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
          this.glbGroup.add(mesh);
        }
      } catch (err) {
        console.warn('[AirportAndBeach] Failed to load loungeChair GLB:', err);
      }
    }

    // 3. CC0 Beachside Cafe Chairs (chair.glb)
    if (cafeChairTransforms.length > 0) {
      try {
        const inst = await instantiateModel(MODEL_MANIFEST.chair.url, {
          targetHeight: 0.9,
          groundY: 0,
        });
        if (this.disposed) return;
        const parts = extractFloatInstancedMeshes(inst.group);
        for (const p of parts) {
          const mesh = new THREE.InstancedMesh(p.geometry, p.material, cafeChairTransforms.length);
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          cafeChairTransforms.forEach((c, i) => {
            dummy.position.set(c.x, c.y, c.z);
            dummy.rotation.set(0, c.yaw, 0);
            dummy.scale.set(1, 1, 1);
            dummy.updateMatrix();
            mesh.setMatrixAt(i, dummy.matrix);
          });
          mesh.instanceMatrix.needsUpdate = true;
          this.glbGroup.add(mesh);
        }
      } catch (err) {
        console.warn('[AirportAndBeach] Failed to load chair GLB:', err);
      }
    }
  }

  update(dt: number, elapsed: number, nightFactor: number): void {
    this.radarDish.rotation.y += dt * 1.4;
    this.atcBeaconMat.emissiveIntensity = Math.sin(elapsed * 4.2) > 0.2 ? 2.8 : 0.25;
    this.terminalGlassMat.emissiveIntensity = 0.08 + nightFactor * 1.1;

    this.runwayEdgeMat.emissiveIntensity = 0.65 + nightFactor * 2.1;

    const activeIdx = Math.floor(elapsed * 12) % this.rabbitLights.length;
    for (let i = 0; i < this.rabbitLights.length; i++) {
      const dist = (activeIdx - i + this.rabbitLights.length) % this.rabbitLights.length;
      this.rabbitLights[i].emissiveIntensity = dist === 0 ? 3.8 : 0.4 + nightFactor * 0.9;
    }

    for (const b of this.buoys) {
      b.group.position.y = b.baseY + Math.sin(elapsed * 2.1 + b.phase) * 0.26;
      b.group.rotation.z = Math.sin(elapsed * 1.6 + b.phase) * 0.14;
    }
  }

  dispose(): void {
    this.disposed = true;
    this.group.traverse((obj) => {
      if ((obj as THREE.Mesh).geometry) (obj as THREE.Mesh).geometry.dispose();
    });
  }
}

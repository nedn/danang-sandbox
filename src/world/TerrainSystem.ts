import * as THREE from 'three';
import { Assets } from '../render/Assets';
import { NOISE_GLSL } from '../render/shaderPatches';
import type { LanduseData, TerrainMeta, WaterData } from '../core/types';

export function pointInRing(x: number, z: number, ring: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const zi = ring[i][1];
    const xj = ring[j][0];
    const zj = ring[j][1];
    const intersect = zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export class TerrainSystem {
  readonly mesh: THREE.Group;
  readonly meta: TerrainMeta;
  readonly heights: Float32Array;
  readonly heightTexture: THREE.DataTexture;
  private readonly splatTex: THREE.CanvasTexture;
  private readonly material: THREE.MeshStandardMaterial;
  private splatPixels: Uint8ClampedArray | null = null;
  private splatSize = 0;

  constructor(
    scene: THREE.Scene,
    meta: TerrainMeta,
    rawHeights: Float32Array,
    water: WaterData,
    landuse: LanduseData
  ) {
    this.meta = meta;
    // Clone so minor coastal/river carving avoids mutating raw caller buffers
    this.heights = new Float32Array(rawHeights);

    this.carveWaterPolygons(water);
    this.smoothShoreline();
    this.gradeAirfield();
    this.heightTexture = this.buildHeightDataTexture();
    this.splatTex = this.buildSplatTexture(landuse);
    this.material = this.buildMaterial();
    this.mesh = this.buildTerrainTiles();
    this.mesh.name = 'DaNangTerrain';
    scene.add(this.mesh);
  }

  /** Relaxes the stair-stepped 30 m DEM shoreline into natural beach slopes and river banks */
  private smoothShoreline(): void {
    const { width: w, height: h } = this.meta;
    for (let pass = 0; pass < 2; pass++) {
      const src = new Float32Array(this.heights);
      for (let r = 1; r < h - 1; r++) {
        for (let c = 1; c < w - 1; c++) {
          const i = r * w + c;
          if (src[i] > 7) continue;
          let lo = Infinity;
          let hi = -Infinity;
          for (const o of [-w - 1, -w, -w + 1, -1, 1, w - 1, w, w + 1]) {
            lo = Math.min(lo, src[i + o]);
            hi = Math.max(hi, src[i + o]);
          }
          if (lo > 0 || hi < -0.2) continue;
          this.heights[i] =
            src[i] * 0.3 + (src[i - 1] + src[i + 1] + src[i - w] + src[i + w]) * 0.115 + (src[i - w - 1] + src[i - w + 1] + src[i + w - 1] + src[i + w + 1]) * 0.06;
        }
      }
    }
  }

  /** The satellite DEM sees hangars and aircraft as lumps; grade the airfield flat like the real one */
  private gradeAirfield(): void {
    const { width: w, height: h, minX, maxX, minZ, maxZ } = this.meta;
    const cx = (maxX - minX) / (w - 1), cz = (maxZ - minZ) / (h - 1);
    for (let pass = 0; pass < 70; pass++) {
      const src = new Float32Array(this.heights);
      for (let r = 1; r < h - 1; r++) {
        const z = minZ + r * cz;
        if (z < -350 || z > 3900) continue;
        for (let c = 1; c < w - 1; c++) {
          const x = minX + c * cx;
          if (x < -3750 || x > -2250) continue;
          const i = r * w + c;
          if (src[i] < 0.8) continue;
          const e = THREE.MathUtils.clamp(Math.min(x + 3750, -2250 - x, z + 350, 3900 - z) / 220, 0, 1);
          this.heights[i] = src[i] + ((src[i - 1] + src[i + 1] + src[i - w] + src[i + w]) / 4 - src[i]) * e;
        }
      }
    }
  }

  /**
   * Lightly ensures DEM cells strictly inside river/ocean polygons sit below sea level
   * so y=0 water never z-fights against noisy DEM bridge/river pixels.
   */
  private carveWaterPolygons(water: WaterData): void {
    const { width, height, minX, maxX, minZ, maxZ } = this.meta;
    const riverOcean = water.polygons.filter(
      (p) => p.kind === 'river' || p.kind === 'ocean' || p.kind === 'canal' || p.kind === 'basin'
    );
    if (riverOcean.length === 0) return;

    // Precompute bounding boxes for speed
    const boxes = riverOcean.map((p) => {
      let x0 = Infinity;
      let x1 = -Infinity;
      let z0 = Infinity;
      let z1 = -Infinity;
      for (const [px, pz] of p.outer) {
        if (px < x0) x0 = px;
        if (px > x1) x1 = px;
        if (pz < z0) z0 = pz;
        if (pz > z1) z1 = pz;
      }
      return { poly: p, x0, x1, z0, z1 };
    });

    for (let r = 0; r < height; r++) {
      const z = minZ + (r / (height - 1)) * (maxZ - minZ);
      for (let c = 0; c < width; c++) {
        const idx = r * width + c;
        const h = this.heights[idx];
        // Only touch low pixels near sea level to never carve high banks/bridges erroneously
        if (h <= -0.8 || h > 4.2) continue;
        const x = minX + (c / (width - 1)) * (maxX - minX);
        for (const b of boxes) {
          if (x < b.x0 || x > b.x1 || z < b.z0 || z > b.z1) continue;
          if (!pointInRing(x, z, b.poly.outer)) continue;
          let inHole = false;
          if (b.poly.holes) {
            for (const hole of b.poly.holes) {
              if (pointInRing(x, z, hole)) {
                inHole = true;
                break;
              }
            }
          }
          if (!inHole) {
            this.heights[idx] = Math.min(h, -1.2);
            break;
          }
        }
      }
    }
  }

  /**
   * Compact float-free 512x512 depth texture encoding elevation [-12m..+4m] -> [0..1]
   * so WaterSystem's GLSL shader works identically across WebGL1/2 & SwiftShader.
   */
  private buildHeightDataTexture(): THREE.DataTexture {
    const texSize = 512;
    const data = new Uint8Array(texSize * texSize * 4);
    const { minX, maxX, minZ, maxZ } = this.meta;

    for (let r = 0; r < texSize; r++) {
      const z = minZ + (r / (texSize - 1)) * (maxZ - minZ);
      for (let c = 0; c < texSize; c++) {
        const x = minX + (c / (texSize - 1)) * (maxX - minX);
        const h = this.getTerrainHeight(x, z);
        // Pack [-12m .. +4m] into 0..255: 6 cm steps around the waterline
        const n = Math.max(0, Math.min(1, (h + 12) / 16));
        const byte = Math.round(n * 255);
        const o = (r * texSize + c) * 4;
        data[o] = byte;
        data[o + 1] = byte;
        data[o + 2] = byte;
        data[o + 3] = 255;
      }
    }

    const tex = new THREE.DataTexture(data, texSize, texSize, THREE.RGBAFormat);
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.flipY = false;
    tex.needsUpdate = true;
    return tex;
  }

  /** Surface weights painted from OSM landuse: R = sand, G = grass, B = forest, black = urban ground */
  private buildSplatTexture(landuse: LanduseData): THREE.CanvasTexture {
    const size = 2048;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    const { minX, maxX, minZ, maxZ } = this.meta;

    // Elevation-driven base at half resolution, smoothly upscaled
    const bs = 512;
    const base = document.createElement('canvas');
    base.width = base.height = bs;
    const bctx = base.getContext('2d')!;
    const img = bctx.createImageData(bs, bs);
    const sm = (a: number, b: number, v: number) => {
      const t = Math.max(0, Math.min(1, (v - a) / (b - a)));
      return t * t * (3 - 2 * t);
    };
    for (let r = 0; r < bs; r++) {
      const z = minZ + (r / (bs - 1)) * (maxZ - minZ);
      for (let c = 0; c < bs; c++) {
        const x = minX + (c / (bs - 1)) * (maxX - minX);
        const h = this.getTerrainHeight(x, z);
        const forest = sm(12, 28, h);
        const outside = Math.max(1 - sm(-4000, -2600, x), sm(2800, 4300, z), 1 - sm(-5400, -4200, z));
        const sand = Math.max(1 - sm(0.2, 1.6, h), sm(1920, 2060, x) * (1 - sm(5, 7.5, h)));
        const o = (r * bs + c) * 4;
        img.data[o] = 255 * sand * (1 - forest);
        img.data[o + 1] = 255 * outside * (1 - forest) * (1 - sand) * 0.9;
        img.data[o + 2] = 255 * forest;
        img.data[o + 3] = 255;
      }
    }
    bctx.putImageData(img, 0, 0);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(base, 0, 0, size, size);

    const paint = (kind: string, fill: string, alpha: number) => {
      ctx.fillStyle = fill;
      ctx.globalAlpha = alpha;
      for (const area of landuse.areas) {
        if (area.kind !== kind || area.polygon.length < 3) continue;
        ctx.beginPath();
        area.polygon.forEach(([x, z], i) => {
          const px = ((x - minX) / (maxX - minX)) * size;
          const pz = ((z - minZ) / (maxZ - minZ)) * size;
          if (i) ctx.lineTo(px, pz);
          else ctx.moveTo(px, pz);
        });
        ctx.closePath();
        ctx.fill();
      }
    };
    paint('airport', '#00d800', 0.9);
    paint('forest', '#0010ff', 0.85);
    paint('grass', '#00f000', 0.85);
    paint('park', '#00ff10', 0.92);
    paint('plaza', '#000000', 1);
    paint('pier', '#000000', 1);
    paint('beach', '#ff0000', 1);
    ctx.globalAlpha = 1;

    this.splatPixels = ctx.getImageData(0, 0, size, size).data;
    this.splatSize = size;
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.NoColorSpace;
    tex.flipY = false;
    tex.anisotropy = 4;
    return tex;
  }

  private buildMaterial(): THREE.MeshStandardMaterial {
    const S = Assets.surfaces;
    const { minX, maxX, minZ, maxZ } = this.meta;
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0 });
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, {
        tSplat: { value: this.splatTex },
        tSand: { value: S.sand.diff }, tSandN: { value: S.sand.nor },
        tGrass: { value: S.grass.diff }, tGrassN: { value: S.grass.nor },
        tRock: { value: S.rock.diff }, tRockN: { value: S.rock.nor },
        tCity: { value: S.concrete.diff }, tSoil: { value: S.soil.diff },
        uBox: { value: new THREE.Vector4(minX, minZ, 1 / (maxX - minX), 1 / (maxZ - minZ)) },
      });
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vW; varying vec3 vWN;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvW = position; vWN = normal;');
      sh.fragmentShader = sh.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec3 vW; varying vec3 vWN;
          uniform sampler2D tSplat, tSand, tSandN, tGrass, tGrassN, tRock, tRockN, tCity, tSoil; uniform vec4 uBox;
          vec3 gNrm; float gRough;
          ${NOISE_GLSL}
          // Two rotated scales of each photo texture hide tiling from street level up to the air
          vec3 tex2(sampler2D t, vec2 p, float far) { vec3 a = texture2D(t, p).rgb; vec3 b = texture2D(t, mat2(0.8, -0.6, 0.6, 0.8) * p * 0.137 + 0.31).rgb; return mix(a, b, 0.35 + 0.45 * far); }`
        )
        .replace(
          '#include <map_fragment>',
          `
          vec2 p = vW.xz; float camD = length(cameraPosition - vW); float far = smoothstep(40.0, 500.0, camD);
          vec2 wob = vec2(dnFbm(p * 0.05), dnFbm(p * 0.05 + 40.0)) - 0.5;
          vec3 sp = texture2D(tSplat, (p + wob * 16.0 - uBox.xy) * uBox.zw).rgb;
          float macro = dnFbm(p * 0.011), meso = dnFbm(p * 0.09 + 9.0);
          float slope = 1.0 - normalize(vWN).y;
          vec3 gr = tex2(tGrass, p / 3.2, far); float gl0 = dot(gr, vec3(0.33));
          vec3 grass = mix(vec3(0.105, 0.150, 0.045), vec3(0.175, 0.190, 0.072), macro) * (0.35 + gl0 * 2.3) * mix(0.78, 1.15, meso);
          vec3 sand = tex2(tSand, p / 3.6, far) * vec3(1.80, 2.00, 2.45) * mix(0.9, 1.07, meso);
          vec3 rock = tex2(tRock, vec2(p.x + p.y, vW.y * 1.4) / 9.0, far) * vec3(1.15, 1.45, 2.90);
          vec3 forest = mix(vec3(0.040, 0.072, 0.018), vec3(0.085, 0.118, 0.034), meso) * (0.55 + gl0 * 1.6);
          vec3 cityC = tex2(tCity, p / 5.0, far) * vec3(2.0, 1.93, 1.80) * mix(0.72, 1.12, meso);
          vec3 soil = tex2(tSoil, p / 3.0, far) * vec3(1.25, 1.28, 1.35);
          // Urban lots mix paving slabs, bare earth and scrub
          float lot = dnFbm(p * 0.021 + wob * 0.8 + 70.0);
          vec3 city = mix(cityC, soil, smoothstep(0.58, 0.72, meso * 0.45 + lot * 0.6) * 0.8);
          city = mix(city, grass, smoothstep(0.57, 0.65, meso * 0.35 + (1.0 - lot) * 0.65));
          vec3 w = smoothstep(0.12, 0.72, sp + (meso - 0.5) * 0.4);
          vec3 alb = mix(city, grass, w.g); alb = mix(alb, forest, w.b); alb = mix(alb, sand, w.r);
          float rk = smoothstep(0.24, 0.42, slope + (meso - 0.5) * 0.18) * (1.0 - w.r); alb = mix(alb, rock, rk);
          // Swash zone: wet sand is darker and mirror-smooth
          float wet = 1.0 - smoothstep(0.12, 0.75, vW.y + (meso - 0.5) * 0.35);
          alb *= mix(1.0, 0.5, wet);
          alb *= mix(vec3(1.0), vec3(0.42, 0.62, 0.62), smoothstep(0.0, -3.0, vW.y) );
          diffuseColor.rgb = alb;
          gRough = mix(mix(0.93, 0.26, wet), 0.9, w.g);
          float nk = 1.0 - smoothstep(30.0, 220.0, camD); gNrm = vec3(0.0, 0.0, 1.0);
          if (nk > 0.0) {
            vec3 nS = texture2D(tSandN, p / 3.6).xyz * 2.0 - 1.0, nG = texture2D(tGrassN, p / 3.2).xyz * 2.0 - 1.0, nR = texture2D(tRockN, vec2(p.x + p.y, vW.y * 1.4) / 9.0).xyz * 2.0 - 1.0;
            vec3 n = mix(vec3(0.0, 0.0, 1.0), nG, max(w.g, w.b)); n = mix(n, nS, w.r); n = mix(n, nR, rk);
            gNrm = normalize(mix(vec3(0.0, 0.0, 1.0), n, nk * (1.0 - wet * 0.8)));
          }`.replace('smoothstep(0.0, -3.0, vW.y)', '1.0 - smoothstep(-3.0, 0.0, vW.y)')
        )
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = gRough;')
        .replace(
          '#include <normal_fragment_maps>',
          'normal = normalize((viewMatrix * vec4(normalize(normalize(vWN) + vec3(gNrm.x, 0.0, -gNrm.y) * 1.15), 0.0)).xyz);'
        );
    };
    return mat;
  }

  /** Full-resolution DEM split into frustum-cullable tiles with seamless shared normals */
  private buildTerrainTiles(): THREE.Group {
    const { minX, maxX, minZ, maxZ, width: W, height: H } = this.meta;
    const dx = (maxX - minX) / (W - 1);
    const dz = (maxZ - minZ) / (H - 1);
    const group = new THREE.Group();
    const T = 64;
    for (let tr = 0; tr < H - 1; tr += T) {
      for (let tc = 0; tc < W - 1; tc += T) {
        const nr = Math.min(T, H - 1 - tr);
        const nc = Math.min(T, W - 1 - tc);
        const pos = new Float32Array((nr + 1) * (nc + 1) * 3);
        const nrm = new Float32Array(pos.length);
        let deep = true;
        for (let r = 0, k = 0; r <= nr; r++) {
          for (let c = 0; c <= nc; c++, k += 3) {
            const R = tr + r;
            const C = tc + c;
            const h = this.heights[R * W + C];
            if (h > -6) deep = false;
            pos[k] = minX + C * dx;
            pos[k + 1] = h;
            pos[k + 2] = minZ + R * dz;
            const gx = (this.heights[R * W + Math.min(W - 1, C + 1)] - this.heights[R * W + Math.max(0, C - 1)]) / (2 * dx);
            const gz = (this.heights[Math.min(H - 1, R + 1) * W + C] - this.heights[Math.max(0, R - 1) * W + C]) / (2 * dz);
            const l = Math.hypot(gx, 1, gz);
            nrm[k] = -gx / l;
            nrm[k + 1] = 1 / l;
            nrm[k + 2] = -gz / l;
          }
        }
        if (deep) continue; // invisible below opaque deep water
        const idx: number[] = [];
        for (let r = 0; r < nr; r++) {
          for (let c = 0; c < nc; c++) {
            const a = r * (nc + 1) + c;
            const b = a + nc + 1;
            idx.push(a, b, a + 1, a + 1, b, b + 1);
          }
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
        geo.setIndex(idx);
        const m = new THREE.Mesh(geo, this.material);
        m.receiveShadow = true;
        group.add(m);
      }
    }
    return group;
  }

  /** Grass weight 0..1 painted at a world position */
  getGrass(x: number, z: number): number {
    if (!this.splatPixels) return 0;
    const { minX, maxX, minZ, maxZ } = this.meta;
    const c = Math.floor(((x - minX) / (maxX - minX)) * this.splatSize);
    const r = Math.floor(((z - minZ) / (maxZ - minZ)) * this.splatSize);
    if (c < 0 || r < 0 || c >= this.splatSize || r >= this.splatSize) return 0;
    const o = (r * this.splatSize + c) * 4;
    return this.splatPixels[o] > 60 ? 0 : this.splatPixels[o + 1] / 255;
  }

  /** Fast bilinear elevation query directly against the full-resolution DEM grid */
  getTerrainHeight(x: number, z: number): number {
    const { width, height, minX, maxX, minZ, maxZ } = this.meta;
    if (x < minX || x > maxX || z < minZ || z > maxZ) {
      // Offshore East Sea beyond DEM bounds
      return -12.0;
    }

    const u = ((x - minX) / (maxX - minX)) * (width - 1);
    const v = ((z - minZ) / (maxZ - minZ)) * (height - 1);

    const c0 = Math.floor(u);
    const r0 = Math.floor(v);
    const c1 = Math.min(width - 1, c0 + 1);
    const r1 = Math.min(height - 1, r0 + 1);
    const fu = u - c0;
    const fv = v - r0;

    const h00 = this.heights[r0 * width + c0];
    const h10 = this.heights[r0 * width + c1];
    const h01 = this.heights[r1 * width + c0];
    const h11 = this.heights[r1 * width + c1];

    const h0 = h00 + (h10 - h00) * fu;
    const h1 = h01 + (h11 - h01) * fu;
    return h0 + (h1 - h0) * fv;
  }

  dispose(): void {
    this.mesh.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
    this.material.dispose();
    this.splatTex.dispose();
    this.heightTexture.dispose();
  }
}

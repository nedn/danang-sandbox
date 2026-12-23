import { APT, aptPlateau } from './airportSite';
import * as THREE from 'three';
import { Assets } from '../render/Assets';
import { NOISE_GLSL } from '../render/shaderPatches';
import type { LanduseData, RoadsData, TerrainMeta, WaterData } from '../core/types';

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

/** Where a ring crosses the line at z; `oddRight` on the result equals pointInRing for every x of that row */
function crossings(z: number, ring: [number, number][]): number[] {
  const out: number[] = [];
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i], [xj, zj] = ring[j];
    if (zi > z !== zj > z) out.push(((xj - xi) * (z - zi)) / (zj - zi + 1e-12) + xi);
  }
  return out;
}

function oddRight(x: number, xs: number[]): boolean {
  let odd = false;
  for (let i = 0; i < xs.length; i++) if (x < xs[i]) odd = !odd;
  return odd;
}

/** Stretch of the Han lined with quay walls rather than beach */
const inQuayZone = (x: number, z: number) => x > -760 && x < 1150 && z > -3300 && z < 2700;

export class TerrainSystem {
  readonly mesh: THREE.Group;
  readonly meta: TerrainMeta;
  readonly heights: Float32Array;
  readonly heightTexture: THREE.DataTexture;
  private readonly splatTex: THREE.CanvasTexture;
  private readonly material: THREE.MeshStandardMaterial;
  private splatPixels: Uint8ClampedArray | null = null;
  private splatSize = 0;
  /** River cells dredged so water reaches the foot of the quay wall */
  private readonly quayBed: number[] = [];
  private readonly street = { value: null as THREE.DataTexture | null };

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
    for (const i of this.quayBed) this.heights[i] = Math.min(this.heights[i], -3.2);
    this.gradeAirfield();
    this.levelTerminalSite();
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

  /** Terminals, apron and forecourt stand on one level platform, as built */
  private levelTerminalSite(): void {
    const { width: w, height: h, minX, maxX, minZ, maxZ } = this.meta;
    for (let r = 0; r < h; r++) {
      const z = minZ + (r / (h - 1)) * (maxZ - minZ);
      if (z < 100 || z > 1300) continue;
      for (let c = 0; c < w; c++) {
        const x = minX + (c / (w - 1)) * (maxX - minX);
        if (x < -3100 || x > -2350) continue;
        const k = aptPlateau(x, z);
        if (k > 0) this.heights[r * w + c] += (APT.level - this.heights[r * w + c]) * k;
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
      const row = boxes.filter((b) => z >= b.z0 && z <= b.z1).map((b) => ({ x0: b.x0, x1: b.x1, outer: crossings(z, b.poly.outer), holes: (b.poly.holes ?? []).map((h) => crossings(z, h)) }));
      if (!row.length) continue;
      for (let c = 0; c < width; c++) {
        const idx = r * width + c;
        const h = this.heights[idx];
        // Only touch low pixels near sea level to never carve high banks/bridges erroneously
        if (h <= -0.8 || h > 4.2) continue;
        const x = minX + (c / (width - 1)) * (maxX - minX);
        for (const b of row) {
          if (x < b.x0 || x > b.x1 || !oddRight(x, b.outer)) continue;
          const inHole = b.holes.some((l) => oddRight(x, l));
          if (!inHole) {
            this.heights[idx] = Math.min(h, -1.2);
            if (inQuayZone(x, z)) this.quayBed.push(idx);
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

  /**
   * Bakes the street grid so plots line up with the frontage they belong to: R = nearest street bearing (mod 90 deg),
   * G = distance to its kerb, B = riverside promenade zone
   */
  setStreets(roads: RoadsData, river: [number, number][]): void {
    const n = 2048, { minX, maxX, minZ, maxZ } = this.meta;
    const kx = n / (maxX - minX), kz = n / (maxZ - minZ), R = 46;
    const data = new Uint8Array(n * n * 4), best = new Float32Array(n * n).fill(R);
    const stamp = (ax: number, az: number, bx: number, bz: number, half: number, reach: number, put: (i: number, d: number) => void) => {
      const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1, m = reach + half;
      const c0 = Math.max(0, Math.floor((Math.min(ax, bx) - m - minX) * kx)), c1 = Math.min(n - 1, Math.ceil((Math.max(ax, bx) + m - minX) * kx));
      const r0 = Math.max(0, Math.floor((Math.min(az, bz) - m - minZ) * kz)), r1 = Math.min(n - 1, Math.ceil((Math.max(az, bz) + m - minZ) * kz));
      for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
        const x = minX + (c + 0.5) / kx, z = minZ + (r + 0.5) / kz;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2));
        const d = Math.hypot(x - ax - dx * t, z - az - dz * t) - half;
        if (d < reach) put(r * n + c, d);
      }
    };
    for (let i = 0; i < n * n; i++) data[i * 4 + 1] = 255;
    for (const r of roads.roads) {
      if (r.cls === 'runway' || r.cls === 'footway' || r.bridge) continue;
      for (let i = 1; i < r.points.length; i++) {
        const [ax, az] = r.points[i - 1], [bx, bz] = r.points[i];
        const q = ((Math.atan2(bz - az, bx - ax) / (Math.PI / 2)) % 1 + 1) % 1;
        stamp(ax, az, bx, bz, (r.width || 7) / 2, R, (k, d) => {
          if (d >= best[k]) return;
          best[k] = d;
          data[k * 4] = Math.round(q * 255);
          data[k * 4 + 1] = Math.max(0, Math.min(255, Math.round(d * 5)));
        });
      }
    }
    for (let i = 1; i < river.length; i++) {
      const [ax, az] = river[i - 1], [bx, bz] = river[i];
      if (!inQuayZone(ax, az) || !inQuayZone(bx, bz)) continue;
      stamp(ax, az, bx, bz, 0, 60, (k, d) => (data[k * 4 + 2] = Math.max(data[k * 4 + 2], Math.round(255 * Math.min(1, (60 - d) / 20)))));
    }
    const t = new THREE.DataTexture(data, n, n, THREE.RGBAFormat);
    t.minFilter = t.magFilter = THREE.LinearFilter;
    t.needsUpdate = true;
    this.street.value = t;
  }

  /** Marks where buildings stand (alpha of the street map), so yards and alleys are only painted on real city blocks */
  setBuiltUp(solids: Iterable<{ ring: [number, number][] }>): void {
    const t = this.street.value;
    if (!t) return;
    const n = t.image.width, data = t.image.data as Uint8Array, { minX, maxX, minZ, maxZ } = this.meta;
    let a = new Float32Array(n * n), b = new Float32Array(n * n);
    for (const { ring } of solids) for (const [x, z] of ring) {
      const c = Math.floor(((x - minX) / (maxX - minX)) * n), r = Math.floor(((z - minZ) / (maxZ - minZ)) * n);
      if (c >= 0 && r >= 0 && c < n && r < n) a[r * n + c] = 1;
    }
    // Two running box blurs along each axis: share of touched cells within about 30 m
    const R = 3;
    for (const step of [1, n, 1, n]) {
      const line = step === 1 ? n : 1;
      for (let l = 0; l < n; l++) {
        let sum = 0;
        for (let i = -R; i < n; i++) {
          if (i + R < n) sum += a[l * line + (i + R) * step];
          if (i - R - 1 >= 0) sum -= a[l * line + (i - R - 1) * step];
          if (i >= 0) b[l * line + i * step] = sum / (2 * R + 1);
        }
      }
      [a, b] = [b, a];
    }
    for (let i = 0; i < n * n; i++) data[i * 4 + 3] = Math.min(255, a[i] * 1200);
    t.needsUpdate = true;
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
        tCity: { value: S.concrete.diff }, tSoil: { value: S.soil.diff }, tPave: { value: S.paving.diff }, tStreet: this.street,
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
          uniform sampler2D tSplat, tSand, tSandN, tGrass, tGrassN, tRock, tRockN, tCity, tSoil, tPave, tStreet; uniform vec4 uBox;
          vec3 gNrm; float gRough;
          ${NOISE_GLSL}
          // Two rotated scales of each photo texture hide tiling from street level up to the air
          // (explicit gradients, safe inside the per-surface branches below)
          vec3 tex2g(sampler2D t, vec2 p, float far, vec2 gx, vec2 gy) { const mat2 R = mat2(0.8, -0.6, 0.6, 0.8); vec3 a = textureGrad(t, p, gx, gy).rgb; vec3 b = textureGrad(t, R * p * 0.137 + 0.31, R * gx * 0.137, R * gy * 0.137).rgb; return mix(a, b, 0.35 + 0.45 * far); }`
        )
        .replace(
          '#include <map_fragment>',
          `
          vec2 p = vW.xz; float camD = length(cameraPosition - vW); float far = smoothstep(40.0, 500.0, camD);
          vec2 wob = vec2(dnFbm(p * 0.05), dnFbm(p * 0.05 + 40.0)) - 0.5;
          vec3 sp = texture2D(tSplat, (p + wob * 16.0 - uBox.xy) * uBox.zw).rgb;
          float macro = dnFbm(p * 0.011), meso = dnFbm(p * 0.09 + 9.0);
          float slope = 1.0 - normalize(vWN).y;
          vec2 suv = (p - uBox.xy) * uBox.zw; vec4 st = texture2D(tStreet, suv);
          float kerbD = st.g * 51.0, prom = st.b;
          sp.r *= 1.0 - smoothstep(0.1, 0.5, prom);
          vec3 w = smoothstep(0.12, 0.72, sp + (meso - 0.5) * 0.4);
          float rk = smoothstep(0.24, 0.42, slope + (meso - 0.5) * 0.18) * (1.0 - w.r);
          vec2 gx = dFdx(p), gy = dFdy(p), rp = vec2(p.x + p.y, vW.y * 1.4) / 9.0, rgx = dFdx(rp), rgy = dFdy(rp);
          float aa = max(fwidth(p.x), fwidth(p.y));
          // Each surface is only evaluated where it shows; distant closed jungle paints over the grass entirely
          float gl0 = 0.217; if (w.b * (1.0 - rk) < 0.996 || camD < 160.0) gl0 = dot(tex2g(tGrass, p / 3.2, far, gx / 3.2, gy / 3.2), vec3(0.33));
          vec3 grass = mix(vec3(0.105, 0.150, 0.045), vec3(0.175, 0.190, 0.072), macro) * (0.35 + gl0 * 2.3) * mix(0.78, 1.15, meso);
          vec3 forest = mix(vec3(0.040, 0.072, 0.018), vec3(0.085, 0.118, 0.034), meso) * (0.55 + gl0 * 1.6);
          vec3 city = grass;
          if ((1.0 - w.r) * (1.0 - w.g) * (1.0 - w.b) * (1.0 - rk) > 0.004) {
          vec3 cityC = tex2g(tCity, p / 5.0, far, gx / 5.0, gy / 5.0) * vec3(2.0, 1.93, 1.80) * mix(0.72, 1.12, meso);
          vec3 soil = tex2g(tSoil, p / 3.0, far, gx / 3.0, gy / 3.0) * vec3(1.25, 1.28, 1.35);
          // City blocks: back-to-back plots squared to their street, each its own courtyard, slab, garden or alley
          float bear = texelFetch(tStreet, ivec2(clamp(suv, 0.0, 0.9999) * 2048.0), 0).r * 1.5707963;
          vec2 q = vec2(cos(bear) * p.x + sin(bear) * p.y, -sin(bear) * p.x + cos(bear) * p.y);
          float row = floor(q.y / 15.0), wd = 7.0 + 5.0 * dnHash(vec2(row, bear * 9.0)); q.x += dnHash(vec2(row, 3.7)) * 11.0;
          vec2 cell = vec2(floor(q.x / wd), row), cf = vec2(fract(q.x / wd) * wd, fract(q.y / 15.0) * 15.0);
          float h0 = dnHash(cell + bear * 31.0), h1 = dnHash(cell * 1.7 + 11.3);
          float fine = 1.0 - smoothstep(0.05, 0.35, aa), mid = 1.0 - smoothstep(0.35, 2.4, aa);
          float edge = min(min(cf.x, wd - cf.x), min(cf.y, 15.0 - cf.y));
          // Cement slab with casting joints and damp, mossy edges
          vec2 js = abs(fract(q / 2.6) - 0.5) * 2.6; float jt = smoothstep(1.27, 1.295, max(js.x, js.y)) * fine;
          vec3 yard = cityC * mix(vec3(0.85, 0.84, 0.81), vec3(1.28, 1.23, 1.14), h1) * (1.0 - 0.45 * jt);
          yard = mix(yard, yard * vec3(0.52, 0.60, 0.44), (1.0 - smoothstep(0.1, 1.7, edge + meso * 1.6)) * 0.8);
          // Terracotta or patterned cement tile
          vec2 tq = q / 0.4, tf = abs(fract(tq) - 0.5); float gt = smoothstep(0.46, 0.49, max(tf.x, tf.y)) * fine;
          float chk = mod(floor(tq.x) + floor(tq.y), 2.0);
          vec3 tcol = h1 < 0.5 ? mix(vec3(0.235, 0.098, 0.060), vec3(0.29, 0.135, 0.085), dnHash(floor(tq))) : mix(vec3(0.33, 0.31, 0.27), mix(vec3(0.33, 0.31, 0.27), vec3(0.155, 0.175, 0.175), chk), fine);
          vec3 tiled = tcol * mix(0.75, 1.12, meso) * (1.0 - 0.4 * gt);
          // Kitchen garden: planted beds between trodden earth
          float bed = smoothstep(0.35, 0.65, abs(fract(q.x / 1.5) - 0.5) * 2.0 + (meso - 0.5) * 0.5);
          vec3 garden = mix(mix(soil, soil * 0.8 + grass * 0.4, 0.5), mix(forest * 1.5, grass, h1), mix(0.62, bed, mid));
          garden = mix(garden, grass * 0.95, step(0.55, h1));
          vec3 earth = mix(soil * vec3(1.0, 0.95, 0.86), grass, smoothstep(0.50, 0.66, meso * 0.6 + macro * 0.45));
          vec3 plot = h0 < 0.36 ? yard : h0 < 0.52 ? tiled : h0 < 0.83 ? garden : earth;
          // Boundary walls and the contact shade they throw
          float wall = (1.0 - smoothstep(0.10, 0.10 + max(aa, 0.03), edge)) * mid;
          plot *= mix(1.0, 0.62, (1.0 - smoothstep(0.1, 0.8, edge)) * mid); plot = mix(plot, cityC * 1.65, wall * 0.75);
          // Every third row backs on to a cement alley (kiet)
          float al = (1.0 - smoothstep(1.15, 1.15 + max(aa, 0.05), min(cf.y, 15.0 - cf.y))) * step(0.62, dnHash(vec2(floor((row + step(7.5, cf.y)) + 0.5), 8.1)));
          plot = mix(plot, cityC * 1.15 * (1.0 - 0.35 * jt), al);
          // Hard-paved frontage, then open scrub once no street serves the land
          plot = mix(cityC * 1.1 * (1.0 - 0.35 * jt), plot, smoothstep(1.5, 5.0, kerbD + (meso - 0.5) * 3.0));
          float open = max(smoothstep(37.0, 45.0, kerbD + (macro - 0.5) * 10.0), max(1.0 - smoothstep(0.25, 0.6, st.a + (meso - 0.5) * 0.3), smoothstep(19.0, 25.0, vW.y)));
          city = mix(plot, mix(earth, grass, 0.65), open);
          // Riverside esplanade: granite setts with lawn panels
          if (prom > 0.35) {
          vec3 pv = mix(textureGrad(tPave, q / 2.4, gx / 2.4, gy / 2.4).rgb, vec3(0.135), 0.35 + 0.5 * far) / 0.135;
          vec2 lp = abs(fract(q / vec2(19.0, 14.0)) - 0.5); float lawn = 1.0 - smoothstep(0.33, 0.335 + aa * 0.06, max(lp.x, lp.y));
          city = mix(city, mix(vec3(0.255, 0.235, 0.205) * pv * mix(0.85, 1.08, meso), grass * 1.05, lawn), smoothstep(0.35, 0.6, prom)); }
          }
          vec3 alb = mix(city, grass, w.g); alb = mix(alb, forest, w.b); 
          if (w.r > 0.004) alb = mix(alb, tex2g(tSand, p / 3.6, far, gx / 3.6, gy / 3.6) * vec3(1.80, 2.00, 2.45) * mix(0.9, 1.07, meso), w.r);
          if (rk > 0.004) alb = mix(alb, tex2g(tRock, rp, far, rgx, rgy) * vec3(1.15, 1.45, 2.90), rk);
          if (prom > 0.5 && vW.y < 1.1) alb = mix(alb, vec3(dot(tex2g(tSoil, p / 4.0, far, gx / 4.0, gy / 4.0), vec3(0.4))) * vec3(1.5, 1.5, 1.35), smoothstep(0.5, 0.9, prom) * (1.0 - smoothstep(0.5, 1.1, vW.y)));
          // Swash zone: wet sand is darker and mirror-smooth
          float wet = 1.0 - smoothstep(0.12, 0.75, vW.y + (meso - 0.5) * 0.35);
          // Closed jungle canopy seen from afar: crown-sized domes with shaded gaps
          vec2 cq = p / 11.0 + wob * 1.5, ci = floor(cq); float cd = 9.0, cv = 0.0; vec2 cg = ci;
          if (w.b > 0.02 && aa < 11.0) { for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) { vec2 g = ci + vec2(i, j); vec2 o = vec2(dnHash(g), dnHash(g + 57.0)); float d = length(cq - g - o); if (d < cd * 1.25) { d /= 0.75 + 0.5 * dnHash(g + 9.0); if (d < cd) { cd = d; cg = g; } } } cv = dnHash(cg + 21.0);
            float cf2 = 1.0 - smoothstep(4.0, 11.0, aa); vec3 cr = mix(vec3(0.030, 0.062, 0.014), vec3(0.105, 0.135, 0.036), cv * 0.75 + macro * 0.25) * mix(1.25, 0.30, smoothstep(0.1, 0.85, cd));
            alb = mix(alb, mix(vec3(0.050, 0.078, 0.021), cr, cf2), w.b * (1.0 - rk) * mix(0.55, 1.0, smoothstep(30.0, 160.0, camD))); }
          else alb = mix(alb, vec3(0.050, 0.078, 0.021), w.b * (1.0 - rk));
          alb *= mix(1.0, 0.5, wet);
          alb *= mix(vec3(1.0), vec3(0.42, 0.62, 0.62), smoothstep(0.0, -3.0, vW.y) );
          diffuseColor.rgb = alb;
          gRough = mix(mix(0.93, 0.26, wet), 0.9, w.g);
          float nk = 1.0 - smoothstep(30.0, 220.0, camD); gNrm = vec3(0.0, 0.0, 1.0);
          if (nk > 0.0) {
            vec3 n = vec3(0.0, 0.0, 1.0); float wg = max(w.g, w.b);
            if (wg > 0.004) n = mix(n, textureGrad(tGrassN, p / 3.2, gx / 3.2, gy / 3.2).xyz * 2.0 - 1.0, wg);
            if (w.r > 0.004) n = mix(n, textureGrad(tSandN, p / 3.6, gx / 3.6, gy / 3.6).xyz * 2.0 - 1.0, w.r);
            if (rk > 0.004) n = mix(n, textureGrad(tRockN, rp, rgx, rgy).xyz * 2.0 - 1.0, rk);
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
        m.renderOrder = 0.8; // last of the opaque pass: early-Z then skips all ground behind buildings and trees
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

    // Same diagonal as buildTerrainTiles, so kerbs and props sit exactly on the rendered triangles
    return fu + fv < 1 ? h00 + (h10 - h00) * fu + (h01 - h00) * fv : h11 + (h01 - h11) * (1 - fu) + (h10 - h11) * (1 - fv);
  }

  dispose(): void {
    this.mesh.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
    this.material.dispose();
    this.splatTex.dispose();
    this.heightTexture.dispose();
    this.street.value?.dispose();
  }
}

import * as THREE from 'three';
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
  readonly mesh: THREE.Mesh;
  readonly meta: TerrainMeta;
  readonly heights: Float32Array;
  readonly heightTexture: THREE.DataTexture;
  private readonly albedoTex: THREE.CanvasTexture;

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
    this.heightTexture = this.buildHeightDataTexture();
    this.albedoTex = this.buildAlbedoCanvasTexture(water, landuse);

    const meshGeo = this.buildTerrainGeometry();
    const mat = new THREE.MeshStandardMaterial({
      map: this.albedoTex,
      roughness: 0.94,
      metalness: 0.02,
      side: THREE.FrontSide,
    });

    this.mesh = new THREE.Mesh(meshGeo, mat);
    this.mesh.receiveShadow = true;
    this.mesh.castShadow = false;
    this.mesh.name = 'DaNangTerrain';
    scene.add(this.mesh);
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
   * Compact RGBA/Float-free 256x256 depth texture encoding elevation [-30m..+30m] -> [0..1]
   * so WaterSystem's GLSL shader works identically across WebGL1/2 & SwiftShader.
   */
  private buildHeightDataTexture(): THREE.DataTexture {
    const texSize = 256;
    const data = new Uint8Array(texSize * texSize * 4);
    const { minX, maxX, minZ, maxZ } = this.meta;

    for (let r = 0; r < texSize; r++) {
      const z = minZ + (r / (texSize - 1)) * (maxZ - minZ);
      for (let c = 0; c < texSize; c++) {
        const x = minX + (c / (texSize - 1)) * (maxX - minX);
        const h = this.getTerrainHeight(x, z);
        // Pack [-30m .. +30m] into 0..255 in R channel (0.5 = 0m sea level)
        const n = Math.max(0, Math.min(1, (h + 30) / 60));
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

  /**
   * Bakes a crisp 1024x1024 world-space albedo map blending:
   * - DEM elevation & steep cliff slopes (Son Tra Peninsula, Marble Mountains)
   * - Real OSM landuse polygons (My Khe golden sand beaches, parks, forests, airport, urban grid)
   * - Submerged bright coastal seabed tints under East Sea & Han River
   * - Procedural stipple noise so hills, sand, and ground feel rich close-up!
   */
  private buildAlbedoCanvasTexture(water: WaterData, landuse: LanduseData): THREE.CanvasTexture {
    const size = 1024;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const img = ctx.createImageData(size, size);
    const px = img.data;

    const { minX, maxX, minZ, maxZ } = this.meta;
    const dxStep = (maxX - minX) / size;
    const dzStep = (maxZ - minZ) / size;

    const hash = (x: number, y: number) => {
      const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
      return n - Math.floor(n);
    };

    for (let r = 0; r < size; r++) {
      const z = minZ + (r / (size - 1)) * (maxZ - minZ);
      for (let c = 0; c < size; c++) {
        const x = minX + (c / (size - 1)) * (maxX - minX);
        const h = this.getTerrainHeight(x, z);
        const hx = this.getTerrainHeight(x + dxStep * 1.5, z);
        const hz = this.getTerrainHeight(x, z + dzStep * 1.5);
        const slope = Math.hypot((hx - h) / (dxStep * 1.5), (hz - h) / (dzStep * 1.5));
        const noise = (hash(c * 0.45, r * 0.45) - 0.5) * 0.08 + (hash(c * 1.3, r * 1.3) - 0.5) * 0.04;

        let rr = 148;
        let gg = 144;
        let bb = 135;

        if (h < -0.1) {
          // Seabed / river bed gradient (shallow bright sand -> deep navy)
          const t = Math.min(1, -h / 18);
          rr = 145 * (1 - t) + 18 * t;
          gg = 175 * (1 - t) + 46 * t;
          bb = 152 * (1 - t) + 78 * t;
        } else if (h < 6.8 && x > 1920) {
          // Natural eastern My Khe / Pham Van Dong sandy shoreline band
          const t = Math.min(1, h / 6.8);
          rr = 232 * (1 - t * 0.08) + noise * 26;
          gg = 211 * (1 - t * 0.08) + noise * 24;
          bb = 160 * (1 - t * 0.12) + noise * 20;
        } else if (h > 26 || (h > 14 && z < -2800 && x > 1600)) {
          // Son Tra Peninsula & Marble Mountains lush tropical rainforest
          const altT = Math.min(1, (h - 20) / 420);
          const forestR = 44 + (1 - altT) * 20 + noise * 28;
          const forestG = 92 + (1 - altT) * 28 + noise * 36;
          const forestB = 46 + (1 - altT) * 14 + noise * 22;

          // Granite cliffs on steep slopes
          const cliffT = Math.max(0, Math.min(1, (slope - 0.42) / 0.42));
          rr = forestR * (1 - cliffT) + (128 + noise * 35) * cliffT;
          gg = forestG * (1 - cliffT) + (124 + noise * 35) * cliffT;
          bb = forestB * (1 - cliffT) + (116 + noise * 30) * cliffT;
        } else if (h > 10) {
          // Lush foothills transitioning into city
          const t = Math.min(1, (h - 10) / 18);
          const cityR = 166 + noise * 24;
          const cityG = 160 + noise * 22;
          const cityB = 148 + noise * 20;
          rr = cityR * (1 - t) + (68 + noise * 24) * t;
          gg = cityG * (1 - t) + (116 + noise * 26) * t;
          bb = cityB * (1 - t) + (62 + noise * 18) * t;
        } else {
          // Smoothly blend dense urban core concrete -> lush suburban meadows/fields west & south
          const cityDistW = Math.max(0, Math.min(1, (-2600 - x) / 1400));
          const cityDistS = Math.max(0, Math.min(1, (z - 2800) / 1500));
          const cityDistN = Math.max(0, Math.min(1, (-4200 - z) / 1200));
          const outsideCity = Math.max(cityDistW, Math.max(cityDistS, cityDistN));

          const patch = (hash(Math.floor(c / 14), Math.floor(r / 14)) - 0.5) * 18;
          const coastBoost = Math.max(0, Math.min(1, (x - 1650) / 700));
          const urbanR = 148 + coastBoost * 28 + patch * 0.45 + noise * 22;
          const urbanG = 147 + coastBoost * 20 + patch * 0.45 + noise * 20;
          const urbanB = 136 + coastBoost * 4 + patch * 0.4 + noise * 18;

          // Tropical meadow / paddy patchwork outside city core
          const meadowR = 78 + patch * 0.9 + noise * 26;
          const meadowG = 118 + patch * 1.1 + noise * 32;
          const meadowB = 64 + patch * 0.5 + noise * 18;

          rr = urbanR * (1 - outsideCity) + meadowR * outsideCity;
          gg = urbanG * (1 - outsideCity) + meadowG * outsideCity;
          bb = urbanB * (1 - outsideCity) + meadowB * outsideCity;
        }

        const o = (r * size + c) * 4;
        px[o] = Math.max(0, Math.min(255, rr));
        px[o + 1] = Math.max(0, Math.min(255, gg));
        px[o + 2] = Math.max(0, Math.min(255, bb));
        px[o + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);

    // Helper mapping world (x, z) -> canvas pixels
    const toPx = (wx: number, wz: number): [number, number] => [
      ((wx - minX) / (maxX - minX)) * size,
      ((wz - minZ) / (maxZ - minZ)) * size,
    ];

    const fillPoly = (ring: [number, number][], fill: string, alpha = 1) => {
      if (ring.length < 3) return;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = fill;
      ctx.beginPath();
      const [sx, sy] = toPx(ring[0][0], ring[0][1]);
      ctx.moveTo(sx, sy);
      for (let i = 1; i < ring.length; i++) {
        const [x, y] = toPx(ring[i][0], ring[i][1]);
        ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    };

    // Paint OSM landuse layers cleanly from broad to fine
    const layerOrder: Record<string, { color: string; alpha: number }> = {
      residential: { color: '#b4afa4', alpha: 0.35 },
      commercial: { color: '#c4beb2', alpha: 0.45 },
      airport: { color: '#97a886', alpha: 0.72 },
      forest: { color: '#2f6334', alpha: 0.78 },
      grass: { color: '#588c4b', alpha: 0.68 },
      park: { color: '#4c8e45', alpha: 0.85 },
      plaza: { color: '#d0cac0', alpha: 0.88 },
      pier: { color: '#c8c3ba', alpha: 0.9 },
      beach: { color: '#ebd49d', alpha: 0.95 },
    };

    for (const kind of Object.keys(layerOrder)) {
      const style = layerOrder[kind];
      for (const area of landuse.areas) {
        if (area.kind === kind) {
          fillPoly(area.polygon, style.color, style.alpha);
        }
      }
    }

    // Subtle dark riverbed reinforcement beneath water polygons
    for (const wp of water.polygons) {
      if (wp.outer.length < 3) continue;
      ctx.save();
      ctx.fillStyle = wp.kind === 'ocean' ? '#173859' : '#1b5066';
      ctx.globalAlpha = 0.55;
      ctx.beginPath();
      const [sx, sy] = toPx(wp.outer[0][0], wp.outer[0][1]);
      ctx.moveTo(sx, sy);
      for (let i = 1; i < wp.outer.length; i++) {
        const [x, y] = toPx(wp.outer[i][0], wp.outer[i][1]);
        ctx.lineTo(x, y);
      }
      ctx.closePath();
      if (wp.holes) {
        for (const hole of wp.holes) {
          if (hole.length < 3) continue;
          const [hx, hy] = toPx(hole[0][0], hole[0][1]);
          ctx.moveTo(hx, hy);
          for (let i = 1; i < hole.length; i++) {
            const [x, y] = toPx(hole[i][0], hole[i][1]);
            ctx.lineTo(x, y);
          }
          ctx.closePath();
        }
      }
      ctx.fill('evenodd');
      ctx.restore();
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.flipY = true;
    tex.anisotropy = 4;
    tex.needsUpdate = true;
    return tex;
  }

  private buildTerrainGeometry(): THREE.BufferGeometry {
    const { minX, maxX, minZ, maxZ } = this.meta;
    const widthX = maxX - minX;
    const depthZ = maxZ - minZ;

    // Cap render mesh segments for buttery FPS even in software WebGL (full DEM used in height queries!)
    const segX = Math.min(256, Math.max(64, this.meta.width - 1));
    const segZ = Math.min(256, Math.max(64, this.meta.height - 1));

    const geo = new THREE.PlaneGeometry(widthX, depthZ, segX, segZ);
    geo.rotateX(-Math.PI / 2);

    const pos = geo.attributes.position as THREE.BufferAttribute;
    const centerX = (minX + maxX) * 0.5;
    const centerZ = (minZ + maxZ) * 0.5;

    for (let i = 0; i < pos.count; i++) {
      const wx = pos.getX(i) + centerX;
      const wz = pos.getZ(i) + centerZ;
      const h = this.getTerrainHeight(wx, wz);
      pos.setXYZ(i, wx, h, wz);
    }

    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    return geo;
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
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.albedoTex.dispose();
    this.heightTexture.dispose();
  }
}

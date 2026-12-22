import type {
  BuildingsData,
  LanduseData,
  PoisData,
  RoadsData,
  TerrainMeta,
  WaterData,
  WorldDataBundle,
} from '../core/types';
import { TERRAIN_BOUNDS, latLonToWorld } from '../core/geo';

export interface LoadProgress {
  loaded: number;
  total: number;
  percent: number;
  stage: string;
}

export type ProgressCallback = (progress: LoadProgress) => void;

const DATA_BASE = './data';

async function fetchJsonWithFallback<T>(url: string, fallback: T): Promise<T> {
  try {
    const res = await fetch(url);
    if (!res.ok) {
      console.warn(`[WorldLoader] Failed to fetch ${url} (${res.status}), using fallback.`);
      return fallback;
    }
    return (await res.json()) as T;
  } catch (err) {
    console.warn(`[WorldLoader] Network error fetching ${url}, using fallback.`, err);
    return fallback;
  }
}

async function fetchBinaryWithFallback(
  url: string,
  expectedLength: number,
  fallbackFn: () => Float32Array
): Promise<Float32Array> {
  try {
    const res = await fetch(url);
    if (!res.ok) {
      console.warn(`[WorldLoader] Failed to fetch ${url} (${res.status}), using fallback terrain.`);
      return fallbackFn();
    }
    const buf = await res.arrayBuffer();
    const arr = new Float32Array(buf);
    if (expectedLength > 0 && arr.length !== expectedLength) {
      console.warn(
        `[WorldLoader] terrain.bin length mismatch (got ${arr.length}, expected ${expectedLength}).`
      );
      if (arr.length < expectedLength) {
        return fallbackFn();
      }
      return arr.subarray(0, expectedLength);
    }
    return arr;
  } catch (err) {
    console.warn(`[WorldLoader] Network error fetching ${url}, using fallback terrain.`, err);
    return fallbackFn();
  }
}

function createFallbackTerrainMeta(): TerrainMeta {
  const [minX, maxZ] = latLonToWorld(TERRAIN_BOUNDS.south, TERRAIN_BOUNDS.west);
  const [maxX, minZ] = latLonToWorld(TERRAIN_BOUNDS.north, TERRAIN_BOUNDS.east);
  return {
    width: 128,
    height: 128,
    minX,
    maxX,
    minZ,
    maxZ,
    minElev: -20,
    maxElev: 600,
    bounds: { ...TERRAIN_BOUNDS },
    source: 'fallback-synthetic',
  };
}

function createFallbackHeights(meta: TerrainMeta): Float32Array {
  const { width, height, minX, maxX, minZ, maxZ } = meta;
  const out = new Float32Array(width * height);
  for (let r = 0; r < height; r++) {
    const tz = r / (height - 1);
    const z = minZ + tz * (maxZ - minZ);
    for (let c = 0; c < width; c++) {
      const tx = c / (width - 1);
      const x = minX + tx * (maxX - minX);
      // Simple Han River + East Sea + Son Tra mound fallback
      const riverDist = Math.abs(x - Math.sin(z * 0.0005) * 200);
      if (x > 2400) {
        out[r * width + c] = -Math.min(20, (x - 2400) * 0.01 + 1.0);
      } else if (riverDist < 220) {
        out[r * width + c] = -3.0;
      } else {
        const dx = x - 4800;
        const dz = z + 4600;
        const sonTra = Math.max(0, 580 - Math.hypot(dx, dz) * 0.14);
        out[r * width + c] = Math.max(2.0, sonTra);
      }
    }
  }
  return out;
}

export class WorldLoader {
  async loadAll(onProgress?: ProgressCallback): Promise<WorldDataBundle> {
    const total = 7;
    let loaded = 0;

    const emit = (stage: string) => {
      onProgress?.({
        loaded,
        total,
        percent: Math.round((loaded / total) * 100),
        stage,
      });
    };

    emit('Loading Da Nang elevation metadata...');
    const fallbackMeta = createFallbackTerrainMeta();
    const terrainMeta = await fetchJsonWithFallback<TerrainMeta>(
      `${DATA_BASE}/terrain.json`,
      fallbackMeta
    );
    loaded++;
    emit('Loading DEM terrain grid...');

    const expectedLen = terrainMeta.width * terrainMeta.height;
    const terrainHeights = await fetchBinaryWithFallback(
      `${DATA_BASE}/terrain.bin`,
      expectedLen,
      () => createFallbackHeights(terrainMeta)
    );
    loaded++;
    emit('Loading Han River & coastline...');

    const [water, roads, buildings, landuse, pois] = await Promise.all([
      fetchJsonWithFallback<WaterData>(`${DATA_BASE}/water.json`, {
        polygons: [],
        coastlines: [],
      }).then((d) => {
        loaded++;
        emit('Loading Han River & water polygons...');
        return d;
      }),
      fetchJsonWithFallback<RoadsData>(`${DATA_BASE}/roads.json`, { roads: [] }).then((d) => {
        loaded++;
        emit('Loading road network & airport runways...');
        return d;
      }),
      fetchJsonWithFallback<BuildingsData>(`${DATA_BASE}/buildings.json`, {
        buildings: [],
      }).then((d) => {
        loaded++;
        emit('Loading Da Nang buildings...');
        return d;
      }),
      fetchJsonWithFallback<LanduseData>(`${DATA_BASE}/landuse.json`, { areas: [] }).then((d) => {
        loaded++;
        emit('Loading beaches, parks & forests...');
        return d;
      }),
      fetchJsonWithFallback<PoisData>(`${DATA_BASE}/pois.json`, { pois: [] }).then((d) => {
        loaded++;
        emit('Loading points of interest...');
        return d;
      }),
    ]);

    emit('Building 3D Da Nang world...');
    return {
      terrainMeta,
      terrainHeights,
      water,
      roads,
      buildings,
      landuse,
      pois,
    };
  }
}

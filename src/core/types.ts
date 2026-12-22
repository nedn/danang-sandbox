export type TravelMode = 'walk' | 'motorbike' | 'car' | 'boat' | 'plane';

export interface LandmarkPreset {
  id: string;
  name: string;
  viName: string;
  lat: number;
  lon: number;
  spawnLat: number;
  spawnLon: number;
  yOffset: number;
  defaultMode: TravelMode;
  heading: number;
  description: string;
}

/** Metadata for public/data/terrain.bin (Float32Array row-major, north-to-south, west-to-east) */
export interface TerrainMeta {
  width: number;
  height: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  minElev: number;
  maxElev: number;
  bounds: { south: number; north: number; west: number; east: number };
  source: string;
}

export interface WaterPolygon {
  id: string;
  kind: 'river' | 'ocean' | 'lake' | 'canal' | 'basin';
  name?: string;
  /** Outer ring in local world [x, z] meters */
  outer: [number, number][];
  /** Optional inner holes (islands) in local world [x, z] meters */
  holes?: [number, number][][];
}

export interface WaterData {
  polygons: WaterPolygon[];
  /** Coastline polylines in local world [x, z] meters (land on left, sea on right per OSM convention) */
  coastlines: [number, number][][];
}

export type RoadClass =
  | 'motorway'
  | 'trunk'
  | 'primary'
  | 'secondary'
  | 'tertiary'
  | 'residential'
  | 'service'
  | 'footway'
  | 'runway';

export interface RoadFeature {
  id: string;
  name?: string;
  cls: RoadClass;
  width: number;
  bridge?: boolean;
  bridgeHeight?: number;
  oneway?: boolean;
  /** Polyline vertices in local world [x, z] meters */
  points: [number, number][];
}

export interface RoadsData {
  roads: RoadFeature[];
}

export type BuildingStyle =
  | 'shophouse'
  | 'residential'
  | 'hotel'
  | 'commercial'
  | 'industrial'
  | 'civic'
  | 'religious';

export interface BuildingFeature {
  id: string;
  name?: string;
  style: BuildingStyle;
  /** Height in meters (from OSM height, building:levels, or realistic Da Nang inference) */
  height: number;
  /** Footprint ring in local world [x, z] meters (CCW or CW closed/open) */
  footprint: [number, number][];
  /** Optional hex color hint from OSM building:colour */
  color?: string;
}

export interface BuildingsData {
  buildings: BuildingFeature[];
}

export type LanduseKind =
  | 'beach'
  | 'park'
  | 'forest'
  | 'grass'
  | 'airport'
  | 'commercial'
  | 'residential'
  | 'pier'
  | 'plaza';

export interface LanduseFeature {
  id: string;
  kind: LanduseKind;
  name?: string;
  polygon: [number, number][];
}

export interface LanduseData {
  areas: LanduseFeature[];
}

export interface PoiFeature {
  id: string;
  name: string;
  kind: string;
  x: number;
  z: number;
  lat: number;
  lon: number;
}

export interface PoisData {
  pois: PoiFeature[];
}

export interface BridgeDeckSpan {
  id: string;
  name: string;
  /** Start [x, z] and End [x, z] of bridge centerline */
  x1: number;
  z1: number;
  x2: number;
  z2: number;
  width: number;
  /** Peak deck height above water (meters) */
  deckHeight: number;
}

/** Shared runtime interface exposed by the world builder to gameplay & landmarks */
export interface WorldQuery {
  getTerrainHeight(x: number, z: number): number;
  /** Returns max(terrainHeight, bridgeDeckHeight) for walking/driving on bridges */
  getSurfaceHeight(x: number, z: number): number;
  isWater(x: number, z: number): boolean;
  /** Building roof elevation at a point, or -Infinity outside any footprint */
  getRoofHeight(x: number, z: number): number;
  getNearestRoadName(x: number, z: number): string;
  registerBridgeDeck(span: BridgeDeckSpan): void;
  getTimeOfDay(): number;
  setTimeOfDay(hours: number): void;
  /** 0 = day, 1 = full night */
  getNightFactor(): number;
  triggerDragonShow?(): void;
}

export interface WorldDataBundle {
  terrainMeta: TerrainMeta;
  terrainHeights: Float32Array;
  water: WaterData;
  roads: RoadsData;
  buildings: BuildingsData;
  landuse: LanduseData;
  pois: PoisData;
}

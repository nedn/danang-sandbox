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
  /** Chase camera pitch on arrival, lower than the default to bring tall landmarks into frame */
  camPitch?: number;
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
  /** Raised, kerbed strip down the middle: full width and height above the road */
  median?: { width: number; height: number };
  /** Fraction of the length used by each ramp; the rest is level at deckHeight (default: one continuous arch) */
  ramp?: number;
  /** Railings run between these distances from the start, in meters; set by registerBridgeDeck */
  rails?: [number, number];
}

/** Paving, terraces and steps laid over the terrain inside a bounding box */
export interface Floor {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  /** Height of the walking surface, or -Infinity where there is none */
  heightAt(x: number, z: number): number;
}

/** Something you cannot move through, as a footprint between two elevations */
export interface Solid {
  ring: [number, number][];
  base: number;
  top: number;
  /** Too slim to matter to the camera or crowds (struts, posts) */
  thin?: boolean;
  /** Known to roof queries but does not block movement (real roads run through it) */
  passable?: boolean;
}

export interface MoveQuery {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  y: number;
  heading: number;
  radius: number;
  /** Circle centres along the heading that make up the body */
  offsets: readonly number[];
  /** Whether bridge railings apply */
  rails: boolean;
}

export interface MoveResult {
  x: number;
  z: number;
  hit: boolean;
  /** Direction of the last push away from what was hit */
  nx: number;
  nz: number;
}

/** Shared runtime interface exposed by the world builder to gameplay & landmarks */
export interface WorldQuery {
  getTerrainHeight(x: number, z: number): number;
  /** Returns max(terrainHeight, bridgeDeckHeight) for walking/driving on bridges; pass `fromY` to ignore decks well overhead */
  getSurfaceHeight(x: number, z: number, fromY?: number): number;
  isWater(x: number, z: number): boolean;
  /** Building roof elevation at a point, or -Infinity outside any footprint */
  getRoofHeight(x: number, z: number): number;
  /** Registers something solid that is not one of the generated buildings */
  addSolid(solid: Solid): void;
  /** Registers something to stand on above the terrain */
  addFloor?(floor: Floor): void;
  /** Moves a body, sliding it along walls and bridge railings */
  resolveMove(q: MoveQuery): MoveResult;
  getNearestRoadName(x: number, z: number): string;
  /** Returns the stretch (meters from the start) that has railings; street junctions at the ends are left open */
  registerBridgeDeck(span: BridgeDeckSpan): [number, number];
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

import type { LandmarkPreset } from './types';

/**
 * Local tangent-plane projection centered on Dragon Bridge (Cầu Rồng), Da Nang.
 * Coordinate convention (Three.js right-handed):
 *   +X = East (meters)
 *   +Y = Up (meters above mean sea level; Han River / East Sea = 0)
 *   -Z = North (meters), +Z = South (meters)
 */
export const ORIGIN_LAT = 16.06105;
export const ORIGIN_LON = 108.22750;

export const METERS_PER_DEG_LAT = 110660;
export const METERS_PER_DEG_LON = 111320 * Math.cos((ORIGIN_LAT * Math.PI) / 180);

export interface GeoBounds {
  south: number;
  north: number;
  west: number;
  east: number;
}

/** Full DEM terrain extent: Son Tra Peninsula, Da Nang Bay, Marble Mountains, Airport, East Sea */
export const TERRAIN_BOUNDS: GeoBounds = {
  south: 16.000,
  north: 16.135,
  west: 108.175,
  east: 108.320,
};

/** Dense urban OSM extent (buildings, full street network, parks, POIs) */
export const CITY_BOUNDS: GeoBounds = {
  south: 16.038,
  north: 16.098,
  west: 108.198,
  east: 108.262,
};

/** Wide OSM extent (coastline, Han River, Son Tra roads, major arterials, airport) */
export const WIDE_BOUNDS: GeoBounds = {
  south: 16.005,
  north: 16.130,
  west: 108.180,
  east: 108.315,
};

export function latLonToWorld(lat: number, lon: number): [number, number] {
  const x = (lon - ORIGIN_LON) * METERS_PER_DEG_LON;
  const z = -(lat - ORIGIN_LAT) * METERS_PER_DEG_LAT;
  return [x, z];
}

export function worldToLatLon(x: number, z: number): [number, number] {
  const lon = ORIGIN_LON + x / METERS_PER_DEG_LON;
  const lat = ORIGIN_LAT - z / METERS_PER_DEG_LAT;
  return [lat, lon];
}

/** Canonical real-world coordinates of Da Nang's iconic landmarks */
export const LANDMARKS: LandmarkPreset[] = [
  {
    id: 'dragon-bridge',
    name: 'Dragon Bridge',
    viName: 'Cầu Rồng',
    lat: 16.06105,
    lon: 108.22750,
    spawnLat: 16.06105,
    spawnLon: 108.2248,
    yOffset: 10,
    defaultMode: 'motorbike',
    heading: Math.PI / 2, // facing East across Dragon Bridge
    description: 'Iconic golden dragon-shaped steel arch bridge spanning the Han River, breathing fire & water.',
  },
  {
    id: 'my-khe-beach',
    name: 'My Khe Beach',
    viName: 'Bãi biển Mỹ Khê',
    lat: 16.0598,
    lon: 108.2485,
    spawnLat: 16.0598,
    spawnLon: 108.2468,
    yOffset: 1.5,
    defaultMode: 'walk',
    heading: Math.PI / 2,
    description: 'Sweeping golden sands, palm-lined Võ Nguyên Giáp boulevard, and turquoise East Sea surf.',
  },
  {
    id: 'han-river-marina',
    name: 'Han River Marina',
    viName: 'Bến du thuyền Sông Hàn',
    lat: 16.0631,
    lon: 108.2288,
    spawnLat: 16.0645,
    spawnLon: 108.2275,
    yOffset: 0.5,
    defaultMode: 'boat',
    heading: 0,
    description: 'Cruise the Han River past Love Lock Bridge, Dragon Bridge, and Han River Swing Bridge.',
  },
  {
    id: 'lady-buddha',
    name: 'Lady Buddha (Son Tra)',
    viName: 'Chùa Linh Ứng - Bán đảo Sơn Trà',
    lat: 16.1003,
    lon: 108.2778,
    spawnLat: 16.0960,
    spawnLon: 108.2700,
    yOffset: 140,
    defaultMode: 'plane',
    heading: 0.8,
    description: '67m gleaming white Guan Yin statue perched on Son Tra Peninsula overlooking Da Nang Bay.',
  },
  {
    id: 'airport',
    name: 'Da Nang Int\'l Airport',
    viName: 'Sân bay Quốc tế Đà Nẵng',
    lat: 16.0535,
    lon: 108.2022,
    spawnLat: 16.0465,
    spawnLon: 108.2020,
    yOffset: 2.0,
    defaultMode: 'plane',
    heading: 0, // facing North down Runway 35L
    description: 'Dual runways right in the heart of Da Nang — throttle up and take off over the city!',
  },
  {
    id: 'han-bridge',
    name: 'Han River Swing Bridge',
    viName: 'Cầu Sông Hàn',
    lat: 16.0721,
    lon: 108.2271,
    spawnLat: 16.0721,
    spawnLon: 108.2242,
    yOffset: 9.0,
    defaultMode: 'car',
    heading: Math.PI / 2,
    description: 'Vietnam\'s first swing bridge, connecting Hai Chau downtown with Son Tra.',
  },
  {
    id: 'pink-cathedral',
    name: 'Da Nang Cathedral',
    viName: 'Nhà thờ Con Gà',
    lat: 16.0666,
    lon: 108.2233,
    spawnLat: 16.0666,
    spawnLon: 108.2239,
    yOffset: 1.0,
    defaultMode: 'walk',
    heading: -Math.PI / 2,
    description: 'Pastel pink Gothic church on Trần Phú Street topped with a rooster weathervane.',
  },
  {
    id: 'tran-thi-ly',
    name: 'Tran Thi Ly Bridge & Sun Wheel',
    viName: 'Cầu Trần Thị Lý & Vòng quay Mặt Trời',
    lat: 16.0501,
    lon: 108.2290,
    spawnLat: 16.0501,
    spawnLon: 108.2255,
    yOffset: 11.0,
    defaultMode: 'motorbike',
    heading: Math.PI / 2,
    description: 'Soaring 145m slanted sail pylon spanning the Han River right beside the Sun Wheel.',
  },
  {
    id: 'admin-center',
    name: 'Da Nang Admin Center',
    viName: 'Trung tâm Hành chính Đà Nẵng',
    lat: 16.0772,
    lon: 108.2223,
    spawnLat: 16.0772,
    spawnLon: 108.2245,
    yOffset: 1.5,
    defaultMode: 'walk',
    heading: -Math.PI / 2,
    description: 'Iconic 34-story lighthouse/corn-cob glass tower on the Bạch Đằng waterfront.',
  },
];

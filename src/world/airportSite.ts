/**
 * Da Nang airport terminal site, fitted to the real OSM footprints of T2 (way/685141051) and T1 (way/295394150).
 * Local frame: origin at T2's north-west (apron side) corner, +z runs south along both terminals parallel to the
 * runways, +x runs east towards the city.
 */
export const APT = {
  x: -2764.3,
  z: 369.3,
  /** Rotation about Y that maps local axes on to the world */
  yaw: 0.1419,
  /** Finished level of the apron and forecourt */
  level: 4.5,
  /** Level plateau in local coordinates */
  x0: -178, x1: 128, z0: -45, z1: 725,
};
const S = Math.sin(APT.yaw), C = Math.cos(APT.yaw);

export function aptToWorld(x: number, z: number): [number, number] {
  return [APT.x + C * x + S * z, APT.z - S * x + C * z];
}

export function aptToLocal(wx: number, wz: number): [number, number] {
  const dx = wx - APT.x, dz = wz - APT.z;
  return [C * dx - S * dz, S * dx + C * dz];
}

/** 1 on the plateau, easing to 0 over the surrounding 75 m */
export function aptPlateau(wx: number, wz: number): number {
  const [x, z] = aptToLocal(wx, wz);
  const d = Math.max(APT.x0 - x, x - APT.x1, APT.z0 - z, z - APT.z1, 0) / 75;
  if (d >= 1) return 0;
  return 1 - d * d * (3 - 2 * d);
}

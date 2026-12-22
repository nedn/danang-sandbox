import * as THREE from 'three';
import type { BridgeDeckSpan, WorldDataBundle, WorldQuery } from '../core/types';
import { SkySystem } from './SkySystem';
import { TerrainSystem } from './TerrainSystem';
import { WaterSystem } from './WaterSystem';
import { RoadSystem } from './RoadSystem';
import { BuildingSystem } from './BuildingSystem';
import { FoliageSystem } from './FoliageSystem';

export interface WorldStats {
  terrainWidth: number;
  terrainHeight: number;
  buildings: number;
  infillBuildings: number;
  roads: number;
  streetLamps: number;
  palms: number;
  trees: number;
  waterPolygons: number;
  bridgeDecks: number;
  pois: number;
  timeOfDay: number;
  nightFactor: number;
}

export class WorldManager implements WorldQuery {
  readonly sky: SkySystem;
  readonly terrain: TerrainSystem;
  readonly water: WaterSystem;
  readonly roads: RoadSystem;
  readonly buildings: BuildingSystem;
  readonly foliage: FoliageSystem;
  readonly data: WorldDataBundle;

  private elapsed = 0;
  private readonly viewDir = new THREE.Vector3();
  private readonly bridgeDecks: BridgeDeckSpan[] = [];
  private timeSpeed = 0; // hours per real second (0 = manual/preset lighting)
  private dragonShowHandler?: () => void;

  constructor(scene: THREE.Scene, data: WorldDataBundle) {
    this.data = data;
    this.sky = new SkySystem(scene);
    this.terrain = new TerrainSystem(scene, data.terrainMeta, data.terrainHeights, data.water, data.landuse);
    this.water = new WaterSystem(scene, this.terrain, data.water, this.sky);
    this.roads = new RoadSystem(scene, data.roads, this.terrain);
    this.buildings = new BuildingSystem(scene, data.buildings, this.terrain, data.landuse, data.roads);
    this.foliage = new FoliageSystem(scene, this.terrain, this.water, this.roads, data.landuse, this.buildings, data.roads);

    // Sync initial emissive intensities to default opening time
    const nf = this.sky.getNightFactor();
    this.roads.update(nf);
    this.buildings.update(nf);
  }

  getTerrainHeight(x: number, z: number): number {
    return this.terrain.getTerrainHeight(x, z);
  }

  getSurfaceHeight(x: number, z: number): number {
    let h = this.terrain.getTerrainHeight(x, z);

    for (let i = 0; i < this.bridgeDecks.length; i++) {
      const span = this.bridgeDecks[i];
      const dx = span.x2 - span.x1;
      const dz = span.z2 - span.z1;
      const lenSq = dx * dx + dz * dz;
      if (lenSq < 1) continue;

      const t = ((x - span.x1) * dx + (z - span.z1) * dz) / lenSq;
      if (t < -0.02 || t > 1.02) continue;

      const ct = Math.max(0, Math.min(1, t));
      const px = span.x1 + dx * ct;
      const pz = span.z1 + dz * ct;
      const perpDist = Math.hypot(x - px, z - pz);
      if (perpDist <= span.width * 0.56) {
        // Matches @landmarks bridgeArchY(t, startY, endY, peakY) profile cleanly
        const startY = Math.max(1.8, this.terrain.getTerrainHeight(span.x1, span.z1));
        const endY = Math.max(1.8, this.terrain.getTerrainHeight(span.x2, span.z2));
        const base = startY + (endY - startY) * ct;
        const arch = Math.pow(Math.max(0, Math.sin(ct * Math.PI)), 0.82);
        const deckY = base + Math.max(0, span.deckHeight - base) * arch;
        if (deckY > h) h = deckY;
      }
    }

    return h;
  }

  isWater(x: number, z: number): boolean {
    return this.water.isWater(x, z);
  }

  getNearestRoadName(x: number, z: number): string {
    return this.roads.getNearestRoadName(x, z);
  }

  registerBridgeDeck(span: BridgeDeckSpan): void {
    const existing = this.bridgeDecks.findIndex((b) => b.id === span.id);
    if (existing >= 0) {
      this.bridgeDecks[existing] = span;
    } else {
      this.bridgeDecks.push(span);
    }
  }

  getTimeOfDay(): number {
    return this.sky.getTimeOfDay();
  }

  setTimeOfDay(hours: number): void {
    this.sky.setTimeOfDay(hours);
    const nf = this.sky.getNightFactor();
    this.roads.update(nf);
    this.buildings.update(nf);
  }

  setTimeSpeed(hoursPerSecond: number): void {
    this.timeSpeed = hoursPerSecond;
  }

  getNightFactor(): number {
    return this.sky.getNightFactor();
  }

  setDragonShowHandler(handler: () => void): void {
    this.dragonShowHandler = handler;
  }

  triggerDragonShow(): void {
    this.dragonShowHandler?.();
  }

  /** Building roof elevation at a point, or -Infinity outside any footprint */
  getRoofHeight(x: number, z: number): number {
    return this.buildings.getRoofHeight(x, z);
  }

  update(dt: number, camera: THREE.PerspectiveCamera): void {
    const clampedDt = Math.min(0.1, Math.max(0, dt));
    if (this.timeSpeed !== 0) {
      this.sky.setTimeOfDay(this.sky.getTimeOfDay() + this.timeSpeed * clampedDt);
    }

    this.elapsed += clampedDt;
    this.sky.update(clampedDt, camera.position, camera.getWorldDirection(this.viewDir));
    this.foliage.update(this.elapsed, camera.position);
    const nf = this.sky.getNightFactor();
    this.water.update(clampedDt, this.sky);
    this.roads.update(nf);
    this.buildings.update(nf);
  }

  getStats(): WorldStats {
    const rStats = this.roads.getStats();
    const bStats = this.buildings.getStats();
    const fStats = this.foliage.getStats();
    return {
      terrainWidth: this.data.terrainMeta.width,
      terrainHeight: this.data.terrainMeta.height,
      buildings: bStats.buildings,
      infillBuildings: bStats.infill,
      roads: rStats.roads,
      streetLamps: rStats.lamps,
      palms: fStats.palms,
      trees: fStats.trees,
      waterPolygons: this.data.water.polygons.length,
      bridgeDecks: this.bridgeDecks.length,
      pois: this.data.pois.pois.length,
      timeOfDay: this.getTimeOfDay(),
      nightFactor: this.getNightFactor(),
    };
  }

  dispose(): void {
    this.sky.dispose();
    this.terrain.dispose();
    this.water.dispose();
    this.roads.dispose();
    this.buildings.dispose();
    this.foliage.dispose();
  }
}

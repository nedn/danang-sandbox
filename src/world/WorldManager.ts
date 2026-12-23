import * as THREE from 'three';
import type { BridgeDeckSpan, Floor, MoveQuery, MoveResult, Solid, WorldDataBundle, WorldQuery } from '../core/types';
import { SkySystem } from './SkySystem';
import { TerrainSystem } from './TerrainSystem';
import { WaterSystem } from './WaterSystem';
import { RoadSystem } from './RoadSystem';
import { BuildingSystem } from './BuildingSystem';
import { Collision, DECK_CLEARANCE } from './Collision';
import { FoliageSystem } from './FoliageSystem';
import { mergeChunks } from '../render/mergeStatic';
import { SceneCuller } from '../render/SceneCuller';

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
  private readonly collision: Collision;

  private elapsed = 0;
  private readonly viewDir = new THREE.Vector3();
  private readonly bridgeDecks: BridgeDeckSpan[] = [];
  private readonly floors: Floor[] = [];
  private timeSpeed = 0; // hours per real second (0 = manual/preset lighting)
  private dragonShowHandler?: () => void;

  constructor(scene: THREE.Scene, data: WorldDataBundle) {
    this.data = data;
    this.collision = new Collision(this.bridgeDecks, this.deckHeight);
    this.sky = new SkySystem(scene);
    this.terrain = new TerrainSystem(scene, data.terrainMeta, data.terrainHeights, data.water, data.landuse);
    // The ground has the costliest shader and is mostly hidden behind the city: draw it after every other opaque surface
    this.terrain.mesh.traverse((o) => (o.renderOrder = 0.5));
    this.water = new WaterSystem(scene, this.terrain, data.water, this.sky);
    this.roads = new RoadSystem(scene, data.roads, this.terrain, data.water);
    this.buildings = new BuildingSystem(scene, data.buildings, this.terrain, data.landuse, data.roads, this.collision, data.water);
    this.foliage = new FoliageSystem(scene, this.terrain, this.water, this.roads, data.landuse, this.buildings, data.roads);

    this.terrain.setBuiltUp(this.collision.footprints());
    mergeChunks(this.roads.group);
    mergeChunks(this.buildings.group);
    for (const g of [this.terrain.mesh, this.roads.group, this.buildings.group, this.foliage.group]) SceneCuller.freeze(g);

    // Sync initial emissive intensities to default opening time
    const nf = this.sky.getNightFactor();
    this.roads.update(nf);
    this.buildings.update(nf);
  }

  getTerrainHeight(x: number, z: number): number {
    return this.terrain.getTerrainHeight(x, z);
  }

  getSurfaceHeight(x: number, z: number, fromY = Infinity): number {
    const terrainY = this.terrain.getTerrainHeight(x, z);
    let h = terrainY;

    const roadH = this.roads.getRoadHeight(x, z, terrainY, fromY);
    if (roadH > h) h = roadH;

    for (const f of this.floors) {
      if (x < f.x0 || x > f.x1 || z < f.z0 || z > f.z1) continue;
      const y = f.heightAt(x, z);
      if (y > h && fromY >= y - DECK_CLEARANCE) h = y;
    }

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
        let deckY = this.deckHeight(span, ct);
        if (span.median && perpDist < span.median.width / 2) deckY += span.median.height;
        if (deckY > h && fromY >= deckY - DECK_CLEARANCE) h = deckY;
      }
    }

    return h;
  }

  /** Matches the bridgeArchY(t, startY, endY, peakY) profile the decks are built with */
  private readonly deckHeight = (span: BridgeDeckSpan, t: number): number => {
    const startY = Math.max(1.8, this.terrain.getTerrainHeight(span.x1, span.z1));
    const endY = Math.max(1.8, this.terrain.getTerrainHeight(span.x2, span.z2));
    const base = startY + (endY - startY) * t;
    const arch = span.ramp ? THREE.MathUtils.smoothstep(Math.min(t, 1 - t), 0, span.ramp) : Math.pow(Math.max(0, Math.sin(t * Math.PI)), 0.82);
    return base + Math.max(0, span.deckHeight - base) * arch;
  };

  isWater(x: number, z: number): boolean {
    return this.water.isWater(x, z);
  }

  getNearestRoadName(x: number, z: number): string {
    return this.roads.getNearestRoadName(x, z);
  }

  registerBridgeDeck(span: BridgeDeckSpan): [number, number] {
    span.rails = this.railExtent(span);
    const existing = this.bridgeDecks.findIndex((b) => b.id === span.id);
    if (existing >= 0) {
      this.bridgeDecks[existing] = span;
    } else {
      this.bridgeDecks.push(span);
    }
    return span.rails;
  }

  /** Streets that meet the deck at grade near its ends need a gap in the railing */
  private railExtent(s: BridgeDeckSpan): [number, number] {
    const len = Math.hypot(s.x2 - s.x1, s.z2 - s.z1);
    const ux = (s.x2 - s.x1) / len, uz = (s.z2 - s.z1) / len;
    const local = ([x, z]: [number, number]) => [(x - s.x1) * ux + (z - s.z1) * uz, (z - s.z1) * ux - (x - s.x1) * uz];
    let from = 0, to = len;
    for (const r of this.data.roads.roads) {
      if (r.cls === 'footway' || r.cls === 'runway') continue;
      for (let i = 1; i < r.points.length; i++) {
        const a = local(r.points[i - 1]), b = local(r.points[i]);
        for (const edge of [-s.width / 2, s.width / 2]) {
          if (a[1] < edge === b[1] < edge) continue;
          const along = a[0] + ((b[0] - a[0]) * (edge - a[1])) / (b[1] - a[1]);
          if (along < 0 || along > len || Math.min(along, len - along) > 60) continue;
          const out = edge + Math.sign(edge) * 3;
          const ground = this.terrain.getTerrainHeight(s.x1 + ux * along - uz * out, s.z1 + uz * along + ux * out);
          if (ground < this.deckHeight(s, along / len) - DECK_CLEARANCE) continue; // passes underneath
          const gap = (r.width || 7) / 2 + 3;
          if (along < len / 2) from = Math.max(from, along + gap);
          else to = Math.min(to, along - gap);
        }
      }
    }
    return [from, to];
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
    return this.collision.roofAt(x, z);
  }

  addSolid(solid: Solid): void {
    this.collision.add(solid);
  }

  addFloor(floor: Floor): void {
    this.floors.push(floor);
  }

  resolveMove(q: MoveQuery): MoveResult {
    return this.collision.move(q);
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
    this.buildings.update(nf, camera);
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

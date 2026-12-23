import * as THREE from 'three';
import type { RoadsData, WorldQuery } from '../core/types';
import { AirportAndBeach } from './AirportAndBeach';
import { AmbientLife } from './AmbientLife';
import { CityLandmarks } from './CityLandmarks';
import { DragonBridge } from './DragonBridge';
import { HanRiverBridges } from './HanRiverBridges';
import { SceneCuller } from '../render/SceneCuller';
import { mergeStaticMeshes } from '../render/mergeStatic';

export interface LandmarksStats {
  landmarks: number;
  bridges: number;
  traffic: number;
  boats: number;
  birds: number;
}

/**
 * Unified manager for all handcrafted Da Nang landmarks, 4 drivable Han River bridges,
 * airport/beach props, and ambient city life (traffic, river cruise boats, seabirds).
 */
export class LandmarksManager {
  readonly group = new THREE.Group();
  readonly dragonBridge: DragonBridge;
  readonly hanRiverBridges: HanRiverBridges;
  readonly cityLandmarks: CityLandmarks;
  readonly airportAndBeach: AirportAndBeach;
  readonly ambientLife: AmbientLife;

  constructor(scene: THREE.Scene, world: WorldQuery, roadsData?: RoadsData) {
    this.group.name = 'DaNangLandmarks';

    this.dragonBridge = new DragonBridge(world);
    this.hanRiverBridges = new HanRiverBridges(world);
    this.cityLandmarks = new CityLandmarks(world);
    this.airportAndBeach = new AirportAndBeach(world, roadsData);
    this.ambientLife = new AmbientLife(world, roadsData);

    this.group.add(
      this.dragonBridge.group,
      this.hanRiverBridges.group,
      this.cityLandmarks.group,
      this.airportAndBeach.group,
      this.ambientLife.group,
    );

    // Merge only static synchronous geometry (DragonBridge keeps its GLB & dynamic fallback untouched)
    const fixed = [this.dragonBridge, this.hanRiverBridges, this.cityLandmarks, this.airportAndBeach];
    const mergeSources = [
      this.dragonBridge.staticMergeRoot,
      this.hanRiverBridges.group,
      this.cityLandmarks.group,
      this.airportAndBeach.group,
    ];
    mergeStaticMeshes(this.group, mergeSources, (i) => fixed.forEach((f) => f.update(0.02, i * 1.37, (i % 5) / 4)));

    scene.add(this.group);
    this.group.updateMatrixWorld(true);
    this.airportAndBeach.still.forEach((g) => SceneCuller.freeze(g));

    // Wire on-demand Dragon Bridge fire & water show directly onto WorldQuery
    world.triggerDragonShow = () => this.triggerDragonShow();
  }

  /** Triggers Cầu Rồng's animated fire-breathing & water-spraying show immediately */
  triggerDragonShow(): void {
    this.dragonBridge.triggerDragonShow();
  }

  update(dt: number, elapsed: number, nightFactor: number, camera: THREE.PerspectiveCamera): void {
    this.ambientLife.setViewer(camera);
    const safeDt = Math.min(dt, 0.05);
    this.dragonBridge.update(safeDt, elapsed, nightFactor);
    this.hanRiverBridges.update(safeDt, elapsed, nightFactor);
    this.cityLandmarks.update(safeDt, elapsed, nightFactor);
    this.airportAndBeach.update(safeDt, elapsed, nightFactor);
    this.ambientLife.update(safeDt, elapsed, nightFactor);
  }

  getStats(): LandmarksStats {
    return {
      landmarks: 9, // Admin Center, Pink Church, Love Lock, Carp-Dragon, Sun Wheel, Lady Buddha, Pagoda, Airport, My Khe
      bridges: 4,   // Dragon Bridge, Han River Swing, Tran Thi Ly, Thuan Phuoc
      traffic: this.ambientLife.trafficCount,
      boats: this.ambientLife.boatCount,
      birds: this.ambientLife.birdCount,
    };
  }

  dispose(): void {
    this.dragonBridge.dispose();
    this.hanRiverBridges.dispose();
    this.cityLandmarks.dispose();
    this.airportAndBeach.dispose();
    this.ambientLife.dispose();
    this.group.removeFromParent();
  }
}

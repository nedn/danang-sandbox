import * as THREE from 'three';
import { latLonToWorld } from '../core/geo';
import type { WorldQuery } from '../core/types';
import { buildAdminTower } from './AdminCenter';
import type { LandmarkPart } from './gothicKit';
import { LadyBuddha } from './LadyBuddha';
import { sampleColorPalette } from './landmarkUtils';
import { LoveLock } from './LoveLock';
import { buildCathedral } from './PinkCathedral';
import { buildFerrisWheel } from './SunWheel';

const SUNWHEEL_PALETTE = [
  new THREE.Color(0xff3864),
  new THREE.Color(0xffcc29),
  new THREE.Color(0x00e5a0),
  new THREE.Color(0x3a86ff),
  new THREE.Color(0xb544ff),
];

/** City landmarks; each one is modelled in its own file */
export class CityLandmarks {
  readonly group = new THREE.Group();

  private readonly civic: LandmarkPart[];
  private loveLock!: LoveLock;
  private ladyBuddha!: LadyBuddha;

  constructor(world: WorldQuery) {
    this.group.name = 'CityLandmarks';
    this.civic = [
      buildAdminTower(world, ...latLonToWorld(16.0772, 108.2223), (t, out) => sampleColorPalette(SUNWHEEL_PALETTE, t, out)),
      buildCathedral(world, ...latLonToWorld(16.0666, 108.2233)),
      buildFerrisWheel(world, ...latLonToWorld(16.0405, 108.2268)),
    ];
    this.group.add(...this.civic.map((c) => c.group));
    this.buildLoveLockAndCarp(world);
    this.buildLadyBuddha(world);
  }

  private buildLoveLockAndCarp(world: WorldQuery): void {
    const [nomX, z] = latLonToWorld(16.0631, 108.2305);
    let shoreX = nomX - 66;
    for (let sx = nomX + 20; sx >= nomX - 180; sx -= 4) {
      if (world.isWater(sx, z) || world.getTerrainHeight(sx, z) <= 0.1) {
        shoreX = sx + 4;
        break;
      }
    }
    const x = shoreX;
    this.loveLock = new LoveLock(world, x, z);
    this.group.add(this.loveLock.group);
  }

  private buildLadyBuddha(world: WorldQuery): void {
    const [x, z] = latLonToWorld(16.1003, 108.2778);
    this.ladyBuddha = new LadyBuddha(world, x, z);
    this.group.add(this.ladyBuddha.group);
  }

  update(dt: number, elapsed: number, nightFactor: number): void {
    for (const c of this.civic) c.update(dt, elapsed, nightFactor);
    this.loveLock.update(dt, elapsed, nightFactor);
    this.ladyBuddha.update(nightFactor);
  }

  dispose(): void {
    this.ladyBuddha.dispose();
    this.loveLock.dispose();
    this.group.traverse((obj) => {
      if ((obj as THREE.Mesh).geometry) (obj as THREE.Mesh).geometry.dispose();
    });
  }
}

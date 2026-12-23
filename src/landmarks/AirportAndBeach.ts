import * as THREE from 'three';
import type { RoadsData, WorldQuery } from '../core/types';
import { Airfield } from './Airfield';
import { AirportTerminal } from './AirportTerminal';
import { BeachScene } from './BeachScene';

/**
 * Da Nang International Airport (terminals T1/T2 on their real footprints, apron, airfield lighting, control tower)
 * and My Khe Beach. The parts live in their own modules; this class ties them to the landmarks lifecycle.
 */
export class AirportAndBeach {
  readonly group = new THREE.Group();
  /** Nothing below these ever moves (bobbing floats only rewrite their instance buffers) */
  readonly still: THREE.Object3D[];
  private readonly terminal: AirportTerminal;
  private readonly airfield: Airfield;
  private readonly beach: BeachScene;

  constructor(world: WorldQuery, roadsData?: RoadsData) {
    this.group.name = 'AirportAndBeach';
    this.terminal = new AirportTerminal(world);
    this.airfield = new Airfield(world, roadsData);
    this.beach = new BeachScene(world, roadsData);
    this.still = [this.terminal.group, this.beach.group];
    this.group.add(this.terminal.group, this.airfield.group, this.beach.group);
  }

  update(dt: number, elapsed: number, nightFactor: number): void {
    this.terminal.update(nightFactor);
    this.airfield.update(dt, elapsed, nightFactor);
    this.beach.update(elapsed, nightFactor);
  }

  dispose(): void {
    this.beach.dispose();
    this.group.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (!m.geometry) return;
      m.geometry.dispose();
      for (const mat of Array.isArray(m.material) ? m.material : [m.material]) {
        const s = mat as THREE.MeshStandardMaterial;
        if (s.map instanceof THREE.CanvasTexture) s.map.dispose();
        mat.dispose();
      }
    });
  }
}

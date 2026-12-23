import * as THREE from 'three';
import { latLonToWorld } from '../core/geo';
import type { TravelMode, WorldQuery } from '../core/types';
import type { AudioEngine } from './AudioEngine';
import type { PlayerController } from './PlayerController';

export type MinigameId = 'banh-mi' | 'han-regatta' | 'son-tra-sky';

export interface MinigameDef {
  id: MinigameId;
  title: string;
  subtitle: string;
  icon: string;
  mode: TravelMode;
  timeLimit: number;
  checkpointRadius: number;
  description: string;
  startLat: number;
  startLon: number;
  startAlt?: number;
  startHeading: number;
  startSpeed?: number;
  waypoints: {
    label: string;
    lat: number;
    lon: number;
    alt?: number;
  }[];
}

export interface MinigameHudState {
  activeId: MinigameId | null;
  title: string;
  icon: string;
  currentIndex: number;
  total: number;
  nextLabel: string;
  distanceMeters: number;
  timeRemaining: number;
  score: number;
  status: 'idle' | 'playing' | 'won' | 'timeout';
  activeWaypointWorld?: { x: number; y: number; z: number };
  allWaypointsWorld?: { x: number; z: number; passed: boolean }[];
}

export const MINIGAME_DEFS: MinigameDef[] = [
  {
    id: 'banh-mi',
    title: 'Bánh Mì Express',
    subtitle: 'Motorbike Delivery',
    icon: '🥖',
    mode: 'motorbike',
    timeLimit: 360, // 6.1 km in a straight line, at 21-26 m/s
    checkpointRadius: 22,
    description: 'Deliver hot bánh mì & cà phê sữa đá across 5 iconic Da Nang stops!',
    startLat: 16.0666,
    startLon: 108.2239,
    startHeading: Math.PI / 2,
    waypoints: [
      { label: 'Han Market Waterfront', lat: 16.0680, lon: 108.2248 },
      { label: 'Love Lock Bridge', lat: 16.0631, lon: 108.2302 },
      { label: 'My Khe Beach', lat: 16.0598, lon: 108.2468 },
      { label: 'Han River Swing Bridge', lat: 16.0721, lon: 108.2242 },
      { label: 'Da Nang Admin Center', lat: 16.0772, lon: 108.2245 },
    ],
  },
  {
    id: 'han-regatta',
    title: 'Han River Regatta',
    subtitle: 'Boat Slalom',
    icon: '🚤',
    mode: 'boat',
    timeLimit: 280, // 4.5 km at 18-24 m/s
    checkpointRadius: 28,
    description: 'Weave through 8 golden buoys underneath Da Nang’s iconic river bridges!',
    startLat: 16.0472,
    startLon: 108.2295, // lined up with the open channel east of the Tran Thi Ly pylon
    startHeading: 0,
    waypoints: [
      { label: 'Tran Thi Ly Approach', lat: 16.0502, lon: 108.2295 },
      { label: 'East Channel Buoy', lat: 16.0545, lon: 108.2288 },
      { label: 'West Channel Buoy', lat: 16.0578, lon: 108.2271 },
      { label: 'Under Dragon Bridge', lat: 16.06105, lon: 108.2276 },
      { label: 'Marina Slalom', lat: 16.0652, lon: 108.2282 },
      { label: 'Under Han Swing Bridge', lat: 16.0721, lon: 108.2271 },
      { label: 'Waterfront Gate', lat: 16.0790, lon: 108.2260 },
      { label: 'Thuan Phuoc Finish', lat: 16.0880, lon: 108.2236 },
    ],
  },
  {
    id: 'son-tra-sky',
    title: 'Son Tra Sky Rings',
    subtitle: 'Flight Challenge',
    icon: '✈️',
    mode: 'plane',
    timeLimit: 200,
    checkpointRadius: 38,
    description: 'Soar from the Airport over Dragon Bridge & My Khe up around Lady Buddha!',
    startLat: 16.0468,
    startLon: 108.2020,
    startAlt: 72,
    startHeading: 0.16,
    startSpeed: 54,
    waypoints: [
      { label: 'Airport Departure', lat: 16.0558, lon: 108.2045, alt: 86 },
      { label: 'City Approach', lat: 16.0608, lon: 108.2165, alt: 86 },
      { label: 'Over Dragon Bridge', lat: 16.06105, lon: 108.2275, alt: 82 },
      { label: 'An Hai Boulevard', lat: 16.0605, lon: 108.2395, alt: 92 },
      { label: 'My Khe Surf', lat: 16.0622, lon: 108.2525, alt: 95 },
      { label: 'East Sea Climb', lat: 16.0715, lon: 108.2550, alt: 118 },
      { label: 'Son Tra Bay', lat: 16.0825, lon: 108.2595, alt: 148 },
      { label: 'Linh Ung Ridge', lat: 16.0935, lon: 108.2685, alt: 172 },
      { label: 'Lady Buddha Pass', lat: 16.1003, lon: 108.2735, alt: 192 },
      { label: 'Bay Victory Gate', lat: 16.0920, lon: 108.2520, alt: 156 },
    ],
  },
];

interface BurstParticle {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  age: number;
  maxAge: number;
}

/**
 * In-world 3D Minigames with glowing rings/buoys/columns, directional beacon arrow,
 * combo scoring, timer, and celebratory particle bursts.
 */
export class Minigames {
  private readonly scene: THREE.Scene;
  private readonly world: WorldQuery;
  private readonly player: PlayerController;
  private readonly audio: AudioEngine;

  private readonly group = new THREE.Group();
  private readonly markerMeshes: THREE.Group[] = [];
  private readonly arrowPivot = new THREE.Group();
  private readonly bursts: BurstParticle[] = [];

  private activeDef: MinigameDef | null = null;
  private waypointCoords: { x: number; y: number; z: number; label: string }[] = [];
  private currentIndex = 0;
  private timeRemaining = 0;
  private score = 0;
  private status: 'idle' | 'playing' | 'won' | 'timeout' = 'idle';
  private statusClearTimer = 0;

  public onEvent?: (title: string, message: string, kind: 'info' | 'success' | 'warn') => void;

  constructor(scene: THREE.Scene, world: WorldQuery, player: PlayerController, audio: AudioEngine) {
    this.scene = scene;
    this.world = world;
    this.player = player;
    this.audio = audio;

    this.scene.add(this.group);

    // Floating golden directional arrow hovering above the player
    const arrowMat = new THREE.MeshStandardMaterial({
      color: 0xffd166,
      emissive: 0xff9f1c,
      emissiveIntensity: 0.9,
      roughness: 0.25,
      metalness: 0.5,
    });
    const shaft = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.26, 2.1), arrowMat);
    shaft.position.set(0, 0, 0.45);
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.72, 1.45, 4), arrowMat);
    tip.rotation.x = -Math.PI / 2;
    tip.rotation.y = Math.PI / 4;
    tip.position.set(0, 0, -1.25);
    this.arrowPivot.add(shaft, tip);
    this.arrowPivot.visible = false;
    this.scene.add(this.arrowPivot);
  }

  public start(id: MinigameId): void {
    const def = MINIGAME_DEFS.find((d) => d.id === id);
    if (!def) return;

    this.stop(true);
    this.activeDef = def;
    this.currentIndex = 0;
    this.timeRemaining = def.timeLimit;
    this.score = 0;
    this.status = 'playing';

    // Compute world coordinates for each waypoint (snapping water buoys onto valid water)
    this.waypointCoords = def.waypoints.map((wp) => {
      let [x, z] = latLonToWorld(wp.lat, wp.lon);
      let y = 0;
      if (def.mode === 'boat') {
        const snapped = this.snapToWater(x, z);
        x = snapped.x;
        z = snapped.z;
        y = 1.0;
      } else if (def.mode === 'plane') {
        const ground = Math.max(0, this.world.getTerrainHeight(x, z));
        y = Math.max(ground + 26, wp.alt ?? 90);
      } else {
        [x, z] = this.player.clearOfBuildings(x, z);
        y = Math.max(0.2, this.world.getSurfaceHeight(x, z));
      }
      return { x, y, z, label: wp.label };
    });

    // Teleport player to start
    let [sx, sz] = latLonToWorld(def.startLat, def.startLon);
    if (def.mode !== 'boat' && def.mode !== 'plane') [sx, sz] = this.player.clearOfBuildings(sx, sz);
    let sy = Math.max(0.2, this.world.getSurfaceHeight(sx, sz));
    if (def.mode === 'boat') {
      const snapped = this.snapToWater(sx, sz);
      this.player.teleportToCoords(snapped.x, 0.25, snapped.z, def.startHeading, 'boat', 0);
    } else if (def.mode === 'plane') {
      sy = Math.max(sy + 40, def.startAlt ?? 72);
      this.player.teleportToCoords(sx, sy, sz, def.startHeading, 'plane', def.startSpeed ?? 52);
    } else {
      this.player.teleportToCoords(sx, sy, sz, def.startHeading, def.mode, 0);
    }

    this.buildMarkers(def);
    this.arrowPivot.visible = true;
    this.audio.playModeSwitch();
    this.onEvent?.(`${def.icon} ${def.title}`, `First stop: ${this.waypointCoords[0].label}`, 'info');
  }

  public stop(silent = false): void {
    this.activeDef = null;
    this.status = 'idle';
    this.waypointCoords = [];
    this.arrowPivot.visible = false;
    while (this.group.children.length > 0) {
      this.group.remove(this.group.children[0]);
    }
    this.markerMeshes.length = 0;
    if (!silent) {
      this.onEvent?.('Minigame ended', 'Back to free roam across Da Nang', 'info');
    }
  }

  public getHudState(): MinigameHudState {
    if (!this.activeDef) {
      return {
        activeId: null,
        title: '',
        icon: '',
        currentIndex: 0,
        total: 0,
        nextLabel: '',
        distanceMeters: 0,
        timeRemaining: 0,
        score: 0,
        status: this.status,
      };
    }

    const wp = this.waypointCoords[Math.min(this.currentIndex, this.waypointCoords.length - 1)];
    const pp = this.player.getPosition();
    const dist = wp ? Math.hypot(wp.x - pp.x, wp.z - pp.z) : 0;

    return {
      activeId: this.activeDef.id,
      title: this.activeDef.title,
      icon: this.activeDef.icon,
      currentIndex: this.currentIndex,
      total: this.waypointCoords.length,
      nextLabel: wp ? wp.label : '',
      distanceMeters: Math.round(dist),
      timeRemaining: Math.max(0, this.timeRemaining),
      score: this.score,
      status: this.status,
      activeWaypointWorld: wp ? { x: wp.x, y: wp.y, z: wp.z } : undefined,
      allWaypointsWorld: this.waypointCoords.map((c, idx) => ({
        x: c.x,
        z: c.z,
        passed: idx < this.currentIndex,
      })),
    };
  }

  public update(dt: number, elapsed: number): void {
    this.updateBursts(dt);

    if (!this.activeDef) return;

    if (this.status === 'won' || this.status === 'timeout') {
      this.statusClearTimer -= dt;
      if (this.statusClearTimer <= 0) {
        this.stop(true);
      }
      return;
    }

    this.timeRemaining -= dt;
    if (this.timeRemaining <= 0) {
      this.timeRemaining = 0;
      this.status = 'timeout';
      this.statusClearTimer = 5.0;
      this.arrowPivot.visible = false;
      this.onEvent?.('⏱ Time Up!', `You reached ${this.currentIndex}/${this.waypointCoords.length} checkpoints`, 'warn');
      return;
    }

    const playerPos = this.player.getPosition();
    const target = this.waypointCoords[this.currentIndex];
    if (!target) return;

    // Animate checkpoints
    for (let i = 0; i < this.markerMeshes.length; i++) {
      const m = this.markerMeshes[i];
      if (i < this.currentIndex) {
        m.visible = false;
        continue;
      }
      const isActive = i === this.currentIndex;
      m.visible = true;
      const pulse = isActive ? 1 + Math.sin(elapsed * 5.0) * 0.08 : 0.72;
      m.scale.setScalar(pulse);
      if (this.activeDef.mode === 'plane') {
        m.rotation.z = elapsed * (isActive ? 0.9 : 0.3);
      } else {
        m.rotation.y = elapsed * (isActive ? 1.4 : 0.45);
      }
      if (this.activeDef.mode === 'boat') {
        m.position.y = this.waypointCoords[i].y + Math.sin(elapsed * 2.5 + i) * 0.25;
      }
    }

    // Update golden directional arrow above player
    const arrowHeight = this.player.getMode() === 'plane' ? 9.5 : this.player.getMode() === 'boat' ? 5.8 : 4.4;
    this.arrowPivot.position.set(playerPos.x, playerPos.y + arrowHeight + Math.sin(elapsed * 4) * 0.18, playerPos.z);
    const arrowScale = this.player.getMode() === 'plane' ? 2.2 : 1.1;
    this.arrowPivot.scale.setScalar(arrowScale);
    const dirAngle = Math.atan2(target.x - playerPos.x, -(target.z - playerPos.z));
    this.arrowPivot.rotation.y = -dirAngle;

    // Check checkpoint capture
    const dist =
      this.activeDef.mode === 'plane'
        ? Math.hypot(target.x - playerPos.x, target.y - playerPos.y, target.z - playerPos.z)
        : Math.hypot(target.x - playerPos.x, target.z - playerPos.z);

    if (dist <= this.activeDef.checkpointRadius) {
      this.spawnBurst(target.x, target.y + (this.activeDef.mode === 'plane' ? 0 : 4), target.z);
      this.audio.playCheckpoint(this.currentIndex);
      this.score += 250 + Math.round(this.timeRemaining * 2);
      this.currentIndex++;

      if (this.currentIndex >= this.waypointCoords.length) {
        this.status = 'won';
        this.statusClearTimer = 7.0;
        this.arrowPivot.visible = false;
        this.score += Math.round(this.timeRemaining * 15);
        this.audio.playVictoryFanfare();
        this.spawnBurst(playerPos.x, playerPos.y + 6, playerPos.z, 36);
        this.onEvent?.(
          `🏆 ${this.activeDef.title} Complete!`,
          `Final score: ${this.score.toLocaleString()} pts (${Math.round(this.timeRemaining)}s left)`,
          'success'
        );
      } else {
        const next = this.waypointCoords[this.currentIndex];
        this.onEvent?.(
          `Checkpoint ${this.currentIndex}/${this.waypointCoords.length}!`,
          `Next: ${next.label}`,
          'success'
        );
      }
    }
  }

  private buildMarkers(def: MinigameDef): void {
    const goldMat = new THREE.MeshBasicMaterial({
      color: 0xffc83b,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
    });
    const beamMat = new THREE.MeshBasicMaterial({
      color: def.id === 'han-regatta' ? 0x22d3ee : def.id === 'son-tra-sky' ? 0xfbbf24 : 0xff6b35,
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const ringMat = new THREE.MeshStandardMaterial({
      color: def.id === 'han-regatta' ? 0x06b6d4 : 0xffb703,
      emissive: def.id === 'han-regatta' ? 0x00b4d8 : 0xff8800,
      emissiveIntensity: 1.35,
      roughness: 0.2,
    });

    for (let i = 0; i < this.waypointCoords.length; i++) {
      const wp = this.waypointCoords[i];
      const container = new THREE.Group();
      container.position.set(wp.x, wp.y, wp.z);

      if (def.mode === 'plane') {
        const torus = new THREE.Mesh(new THREE.TorusGeometry(28, 1.8, 10, 32), ringMat);
        // Orient ring toward previous waypoint or North
        if (i > 0) {
          const prev = this.waypointCoords[i - 1];
          container.lookAt(prev.x, prev.y, prev.z);
        }
        const innerGlow = new THREE.Mesh(new THREE.TorusGeometry(24, 0.55, 8, 28), goldMat);
        container.add(torus, innerGlow);
      } else if (def.mode === 'boat') {
        const buoy = new THREE.Mesh(new THREE.OctahedronGeometry(3.2, 0), ringMat);
        buoy.position.y = 3.0;
        const ring = new THREE.Mesh(new THREE.TorusGeometry(8.5, 0.55, 8, 24), ringMat);
        ring.rotation.x = Math.PI / 2;
        ring.position.y = 0.5;
        const beam = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 3.6, 48, 12, 1, true), beamMat);
        beam.position.y = 24;
        container.add(buoy, ring, beam);
      } else {
        const baseRing = new THREE.Mesh(new THREE.TorusGeometry(8.0, 0.5, 8, 24), ringMat);
        baseRing.rotation.x = Math.PI / 2;
        baseRing.position.y = 0.8;
        const beam = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 5.5, 58, 14, 1, true), beamMat);
        beam.position.y = 29;
        const diamond = new THREE.Mesh(new THREE.OctahedronGeometry(2.6, 0), goldMat);
        diamond.position.y = 9.0;
        container.add(baseRing, beam, diamond);
      }

      this.group.add(container);
      this.markerMeshes.push(container);
    }
  }

  private spawnBurst(x: number, y: number, z: number, count = 18): void {
    const colors = [0xffd166, 0xff6b35, 0x22d3ee, 0xffffff];
    const geo = new THREE.OctahedronGeometry(0.9, 0);
    for (let i = 0; i < count; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: colors[i % colors.length],
        transparent: true,
        opacity: 1,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(x, y, z);
      const ang = Math.random() * Math.PI * 2;
      const spd = 8 + Math.random() * 18;
      const vel = new THREE.Vector3(Math.cos(ang) * spd, 8 + Math.random() * 16, Math.sin(ang) * spd);
      this.scene.add(mesh);
      this.bursts.push({ mesh, vel, age: 0, maxAge: 0.9 + Math.random() * 0.5 });
    }
  }

  private updateBursts(dt: number): void {
    for (let i = this.bursts.length - 1; i >= 0; i--) {
      const b = this.bursts[i];
      b.age += dt;
      if (b.age >= b.maxAge) {
        this.scene.remove(b.mesh);
        (b.mesh.material as THREE.Material).dispose();
        this.bursts.splice(i, 1);
        continue;
      }
      b.vel.y -= 24 * dt;
      b.mesh.position.addScaledVector(b.vel, dt);
      b.mesh.rotation.x += dt * 6;
      b.mesh.rotation.y += dt * 4;
      const t = 1 - b.age / b.maxAge;
      b.mesh.scale.setScalar(Math.max(0.01, t));
      (b.mesh.material as THREE.MeshBasicMaterial).opacity = t;
    }
  }

  private snapToWater(x: number, z: number): { x: number; z: number } {
    if (this.world.isWater(x, z) || this.world.getTerrainHeight(x, z) <= -0.1) {
      return { x, z };
    }
    // Search East/West first across the Han River channel
    for (let dx = 20; dx <= 240; dx += 20) {
      if (this.world.isWater(x + dx, z) || this.world.getTerrainHeight(x + dx, z) <= -0.1) return { x: x + dx, z };
      if (this.world.isWater(x - dx, z) || this.world.getTerrainHeight(x - dx, z) <= -0.1) return { x: x - dx, z };
    }
    return { x, z };
  }

  public dispose(): void {
    this.stop(true);
    this.group.removeFromParent();
    this.arrowPivot.removeFromParent();
    for (const b of this.bursts) {
      this.scene.remove(b.mesh);
    }
    this.bursts.length = 0;
  }
}

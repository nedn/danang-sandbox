import * as THREE from 'three';
import { LANDMARKS, latLonToWorld } from '../core/geo';
import { MODE_SPEEDS, speedFor, type SpeedLevel } from '../core/speeds';
import type { LandmarkPreset, TravelMode, WorldQuery } from '../core/types';
import { Vehicles } from './Vehicles';
import type { AudioEngine } from './AudioEngine';
import type { CameraRig } from './CameraRig';

export interface PlayerState {
  position: THREE.Vector3;
  heading: number; // radians: 0=North(-Z), PI/2=East(+X)
  speed: number; // m/s signed
  speedKmh: number;
  altitude: number; // meters above mean sea level
  elevationAboveGround: number;
  mode: TravelMode;
  grounded: boolean;
  inWater: boolean;
}

/** Collision shape: circles of `r` spaced along the heading */
const BODY: Record<TravelMode, { r: number; offsets: number[] }> = {
  walk: { r: 0.45, offsets: [0] },
  motorbike: { r: 0.5, offsets: [0.55, -0.55] },
  car: { r: 1.05, offsets: [1.25, -1.25] },
  boat: { r: 1.3, offsets: [2, 0, -2] },
  plane: { r: 5, offsets: [0] },
};

const WORLD_MIN_X = -5200;
const WORLD_MAX_X = 9200;
const WORLD_MIN_Z = -7600;
const WORLD_MAX_Z = 6200;

/** Known safe water anchors across Han River & East Sea for instant Boat teleport from land */
const WATER_ANCHORS_LATLON: [number, number][] = [
  [16.0460, 108.2292],
  [16.0530, 108.2286],
  [16.0600, 108.2275],
  [16.0645, 108.2275],
  [16.0715, 108.2271],
  [16.0785, 108.2262],
  [16.0865, 108.2240],
  [16.0598, 108.2520], // My Khe Beach East Sea
  [16.0700, 108.2525],
];

export class PlayerController {
  public readonly vehicles: Vehicles;
  private readonly world: WorldQuery;
  private readonly audio: AudioEngine;
  private readonly cameraRig: CameraRig;

  private mode: TravelMode = 'motorbike';
  private readonly pos = new THREE.Vector3(0, 10, 0);
  private readonly vel = new THREE.Vector3();
  private heading = Math.PI / 2;
  private speed = 0; // signed forward speed m/s
  private verticalSpeed = 0;
  private grounded = true;
  private inWater = false;
  private leanAngle = 0;
  private pitchAngle = 0;
  private steerSmoothed = 0;
  private throttle = 0.65; // plane throttle 0..1

  private readonly keys = new Set<string>();

  // Touch devices: always moving, steered by gesture, at a speed picked from the menu
  private autoRun = false;
  private speedLevel: SpeedLevel = 'full';
  private touchSteer = 0;
  private touchClimb = 0;

  public onModeChange?: (mode: TravelMode, message?: string) => void;
  public onTeleport?: (landmark: LandmarkPreset) => void;

  constructor(
    scene: THREE.Scene,
    world: WorldQuery,
    audio: AudioEngine,
    cameraRig: CameraRig
  ) {
    this.world = world;
    this.audio = audio;
    this.cameraRig = cameraRig;
    this.vehicles = new Vehicles(scene);

    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
  }

  public getPosition(): THREE.Vector3 {
    return this.pos;
  }

  public getHeading(): number {
    return this.heading;
  }

  public getSpeed(): number {
    return this.speed;
  }

  public getMode(): TravelMode {
    return this.mode;
  }

  public setAutoRun(on: boolean): void {
    this.autoRun = on;
  }

  public setSpeedLevel(level: SpeedLevel): void {
    this.speedLevel = level;
  }

  /** steer: -1 left .. 1 right, climb: -1 down .. 1 up */
  public setTouchInput(steer: number, climb: number): void {
    this.touchSteer = steer;
    this.touchClimb = climb;
  }

  public getState(): PlayerState {
    const surfaceY = this.world.getSurfaceHeight(this.pos.x, this.pos.z, this.pos.y);
    return {
      position: this.pos,
      heading: this.heading,
      speed: this.speed,
      speedKmh: Math.abs(this.speed) * 3.6,
      altitude: this.pos.y,
      elevationAboveGround: Math.max(0, this.pos.y - surfaceY),
      mode: this.mode,
      grounded: this.grounded,
      inWater: this.inWater,
    };
  }

  public setMode(newMode: TravelMode, options?: { silent?: boolean; keepAltitude?: boolean }): void {
    const prevMode = this.mode;
    this.mode = newMode;
    this.vehicles.setMode(newMode);
    this.verticalSpeed = 0;
    this.leanAngle = 0;
    this.pitchAngle = 0;

    let toastMsg: string | undefined;

    if (newMode === 'boat') {
      if (!this.isWaterSafe(this.pos.x, this.pos.z)) {
        const nearest = this.findNearestWater(this.pos.x, this.pos.z);
        this.pos.x = nearest.x;
        this.pos.z = nearest.z;
        toastMsg = 'Launched boat onto nearest Han River / East Sea water';
      }
      this.pos.y = 0.25;
      this.speed = Math.min(this.speed, 6);
      this.grounded = true;
      this.inWater = true;
    } else if (newMode === 'plane') {
      const surfaceY = Math.max(0, this.world.getSurfaceHeight(this.pos.x, this.pos.z));
      if (!options?.keepAltitude && this.pos.y < surfaceY + 25) {
        // Gentle instant airborne launch unless player is right on the runway
        const onRunway = this.isNearAirportRunway(this.pos.x, this.pos.z);
        if (onRunway && prevMode === 'plane') {
          this.pos.y = surfaceY + 0.1;
          this.grounded = true;
        } else if (onRunway) {
          this.pos.y = surfaceY + 0.2;
          this.speed = 12;
          this.throttle = 0.85;
          this.grounded = true;
          toastMsg = 'Cleared for takeoff! Hold W / Space to climb';
        } else {
          this.pos.y = surfaceY + 65;
          this.speed = 46;
          this.throttle = 0.72;
          this.grounded = false;
          toastMsg = 'Airborne! A/D bank · Space climb · C descend';
        }
      }
      this.inWater = false;
    } else {
      // walk / motorbike / car
      if (this.world.getRoofHeight(this.pos.x, this.pos.z) > this.pos.y - 25) [this.pos.x, this.pos.z] = this.clearOfBuildings(this.pos.x, this.pos.z);
      // Under a bridge you stay under it, unless stepping off a boat
      const surfaceY = this.world.getSurfaceHeight(this.pos.x, this.pos.z, prevMode === 'boat' ? undefined : this.pos.y);
      if (this.pos.y > surfaceY + 6 && prevMode === 'plane') {
        this.pos.y = Math.max(surfaceY, 0.2);
      } else {
        this.pos.y = Math.max(surfaceY, 0.15);
      }
      this.speed = Math.min(Math.abs(this.speed), newMode === 'walk' ? 6 : 14) * Math.sign(this.speed || 1);
      if (Math.abs(this.speed) < 0.2) this.speed = 0;
      this.grounded = true;
    }

    this.vehicles.setTransform(this.pos.x, this.pos.y, this.pos.z, this.heading);
    if (!options?.silent) {
      this.audio.playModeSwitch();
      this.onModeChange?.(newMode, toastMsg);
    }
  }

  /** Nudges a spawn point to the nearest spot with open ground around it */
  public clearOfBuildings(x: number, z: number): [number, number] {
    const open = (px: number, pz: number, r: number) => {
      for (let a = 0; a < 8; a++) if (this.world.getRoofHeight(px + Math.cos(a * 0.785) * r, pz + Math.sin(a * 0.785) * r) > 0) return false;
      return this.world.getRoofHeight(px, pz) <= 0;
    };
    for (let r = 0; r <= 60; r += 3) {
      for (let a = 0; a < (r ? 16 : 1); a++) {
        const px = x + Math.cos(a * 0.3927) * r, pz = z + Math.sin(a * 0.3927) * r;
        if (open(px, pz, 4.5) && (r === 0 || !this.world.isWater(px, pz))) return [px, pz];
      }
    }
    return [x, z];
  }

  /** Closest direction to `heading` with a clear run ahead, so auto-run does not start off into a wall */
  private openHeading(x: number, z: number, heading: number): number {
    for (let k = 0; k <= 16; k++) {
      const h = heading + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * (Math.PI / 8);
      let clear = true;
      for (let d = 3; clear && d <= 45; d += 3) clear = this.world.getRoofHeight(x + Math.sin(h) * d, z - Math.cos(h) * d) <= 0;
      if (clear) return h;
    }
    return heading;
  }

  public teleportTo(landmark: LandmarkPreset, modeOverride?: TravelMode): void {
    let [x, z] = latLonToWorld(landmark.spawnLat, landmark.spawnLon);
    this.heading = landmark.heading;

    // On Dragon Bridge, spawn cleanly in the open right-hand eastbound lane
    // instead of the center median underneath the golden dragon belly arch.
    if (landmark.id === 'dragon-bridge') {
      x = Math.max(x, -268);
      const t = THREE.MathUtils.clamp((x - -337) / (340 - -337), 0, 1);
      const bridgeCenterZ = -1 + t * (-24 - -1);
      z = bridgeCenterZ + 10.5;
      this.heading = Math.PI / 2 - 0.034; // aligned with bridge centerline East
    }

    this.speed = 0;
    this.verticalSpeed = 0;
    this.vel.set(0, 0, 0);

    const targetMode = modeOverride ?? landmark.defaultMode;
    if (targetMode !== 'plane' && targetMode !== 'boat') {
      [x, z] = this.clearOfBuildings(x, z);
      this.heading = this.openHeading(x, z, this.heading);
    }
    this.pos.x = x;
    this.pos.z = z;

    const surfaceY = this.world.getSurfaceHeight(x, z);
    if (targetMode === 'plane') {
      if (landmark.id === 'airport') {
        this.pos.y = Math.max(surfaceY, 1.5);
        this.speed = 0;
        this.throttle = 0.2;
        this.grounded = true;
      } else {
        this.pos.y = Math.max(surfaceY + 45, landmark.yOffset);
        this.speed = 46;
        this.throttle = 0.72;
        this.grounded = false;
      }
    } else if (targetMode === 'boat') {
      const waterPt = this.isWaterSafe(x, z) ? { x, z } : this.findNearestWater(x, z);
      this.pos.set(waterPt.x, 0.25, waterPt.z);
      this.grounded = true;
      this.inWater = true;
    } else {
      this.pos.y = Math.max(surfaceY, landmark.yOffset - 0.5, 0.2);
      this.grounded = true;
    }

    this.setMode(targetMode, { silent: true, keepAltitude: true });
    this.vehicles.setTransform(this.pos.x, this.pos.y, this.pos.z, this.heading);
    this.cameraRig.snapBehind(this.heading, this.pos, this.mode, landmark.camPitch);
    this.onModeChange?.(this.mode);
    this.onTeleport?.(landmark);
  }

  public teleportToCoords(x: number, y: number, z: number, heading: number, mode?: TravelMode, speed = 0): void {
    this.pos.set(x, y, z);
    this.heading = heading;
    this.speed = speed;
    this.verticalSpeed = 0;
    this.vel.set(0, 0, 0);
    if (mode) {
      if (mode === 'plane') {
        this.grounded = false;
        this.throttle = 0.75;
      }
      this.setMode(mode, { silent: true, keepAltitude: true });
    }
    this.speed = speed;
    this.vehicles.setTransform(this.pos.x, this.pos.y, this.pos.z, this.heading);
    this.cameraRig.snapBehind(this.heading, this.pos, this.mode);
  }

  public teleportToLandmarkId(id: string): boolean {
    const lm = LANDMARKS.find((l) => l.id === id);
    if (!lm) return false;
    this.teleportTo(lm);
    return true;
  }

  public update(dt: number, elapsed: number): void {
    const nightFactor = this.world.getNightFactor();

    const forward = (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0) -
                    (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0);
    const keyTurn = (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0) -
                    (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0);
    const turn = keyTurn || this.touchSteer;
    // A keyboard attached to a tablet can still take over
    const cruise = this.autoRun && forward === 0 ? speedFor(this.mode, this.speedLevel) : null;
    const shift = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
    const space = this.keys.has('Space');
    const climbKey = space || this.keys.has('KeyE');
    const descendKey = this.keys.has('KeyC') || this.keys.has('KeyQ') || this.keys.has('ControlLeft');

    this.steerSmoothed += (turn - this.steerSmoothed) * Math.min(1, dt * 10);

    switch (this.mode) {
      case 'walk':
        this.updateWalk(dt, forward, turn, shift, space, cruise);
        break;
      case 'motorbike':
        this.updateMotorbike(dt, forward, turn, shift, space, cruise);
        break;
      case 'car':
        this.updateCar(dt, forward, turn, shift, space, cruise);
        break;
      case 'boat':
        this.updateBoat(dt, elapsed, forward, turn, shift, cruise);
        break;
      case 'plane':
        this.updatePlane(dt, forward, turn, climbKey ? 1 : descendKey ? -1 : this.touchClimb, shift, cruise);
        break;
    }

    // Clamp inside real DEM world boundaries
    if (this.pos.x < WORLD_MIN_X || this.pos.x > WORLD_MAX_X) {
      this.pos.x = THREE.MathUtils.clamp(this.pos.x, WORLD_MIN_X, WORLD_MAX_X);
      if (this.mode === 'plane') this.heading += Math.PI * 0.25;
      else this.speed *= -0.3;
    }
    if (this.pos.z < WORLD_MIN_Z || this.pos.z > WORLD_MAX_Z) {
      this.pos.z = THREE.MathUtils.clamp(this.pos.z, WORLD_MIN_Z, WORLD_MAX_Z);
      if (this.mode === 'plane') this.heading += Math.PI * 0.25;
      else this.speed *= -0.3;
    }

    this.vehicles.setTransform(this.pos.x, this.pos.y, this.pos.z, this.heading);
    this.vehicles.update({
      dt,
      elapsed,
      speed: this.speed,
      steerInput: this.steerSmoothed,
      leanAngle: this.leanAngle,
      pitchAngle: this.pitchAngle,
      nightFactor,
      grounded: this.grounded,
      braking: (this.mode === 'motorbike' || this.mode === 'car') && (space || (forward < 0 && this.speed > 1.5)),
      worldPos: this.pos,
      heading: this.heading,
    });

    this.audio.update(elapsed, this.mode, this.speed, this.pos.x, this.pos.z);
  }

  /** Moves over the ground, sliding along walls and railings. `steered` bodies are also turned to run along what they graze. */
  private moveTo(x: number, z: number, dt: number, steered: boolean): void {
    const body = BODY[this.mode];
    const plane = this.mode === 'plane';
    const hit = this.world.resolveMove({
      x0: this.pos.x, z0: this.pos.z, x1: x, z1: z, y: this.pos.y,
      heading: this.heading, radius: body.r, offsets: body.offsets, rails: !plane,
    });
    const mx = x - this.pos.x, mz = z - this.pos.z;
    const len = Math.hypot(mx, mz);
    this.pos.x = hit.x;
    this.pos.z = hit.z;
    if (!hit.hit || len < 1e-5) return;

    const into = -(mx * hit.nx + mz * hit.nz) / len; // 1 = head-on, 0 = scraping along
    if (into <= 0) return;
    const headOn = into > 0.85;
    if (!plane) this.speed *= Math.exp(-dt * (headOn ? 30 : into * into * 6));
    if (!steered || this.speed < 0 || (headOn && !plane)) return;

    let tx = -hit.nz, tz = hit.nx;
    const along = mx * tx + mz * tz;
    if (Math.abs(along) > len * 0.05 ? along < 0 : this.steerSmoothed < 0) {
      tx = -tx;
      tz = -tz;
    }
    this.heading = lerpAngle(this.heading, Math.atan2(tx, -tz), Math.min(1, dt * (plane ? 5 : 4)));
  }

  /** Eases toward the chosen auto-run speed; also recovers from being knocked backwards by a shoreline */
  private approachCruise(cruise: number, accel: number, dt: number): void {
    const d = cruise - this.speed;
    this.speed += Math.sign(d) * Math.min(Math.abs(d), (d > 0 ? accel : 16) * dt);
  }

  private updateWalk(dt: number, forward: number, turn: number, shift: boolean, space: boolean, cruise: number | null): void {
    const camYaw = this.cameraRig.getCameraYaw();
    const moveX = Math.sin(camYaw) * forward + Math.cos(camYaw) * turn;
    const moveZ = -Math.cos(camYaw) * forward + Math.sin(camYaw) * turn;
    const moveLen = Math.hypot(moveX, moveZ);

    const maxSpeed = shift ? MODE_SPEEDS.walk.boost : MODE_SPEEDS.walk.top;
    if (cruise !== null) {
      this.heading += turn * 2.4 * dt;
      this.approachCruise(cruise, 14, dt);
      this.moveTo(this.pos.x + Math.sin(this.heading) * this.speed * dt, this.pos.z - Math.cos(this.heading) * this.speed * dt, dt, true);
    } else if (moveLen > 0.01) {
      const nx = moveX / moveLen;
      const nz = moveZ / moveLen;
      const targetHeading = Math.atan2(nx, -nz);
      this.heading = lerpAngle(this.heading, targetHeading, Math.min(1, dt * 12));
      this.speed += (maxSpeed - this.speed) * Math.min(1, dt * 10);
      this.moveTo(this.pos.x + nx * this.speed * dt, this.pos.z + nz * this.speed * dt, dt, false);
    } else {
      this.speed *= Math.exp(-dt * 12);
    }

    const surfaceY = this.world.getSurfaceHeight(this.pos.x, this.pos.z, this.pos.y);
    const overWater = this.world.isWater(this.pos.x, this.pos.z) && surfaceY < 0.25;
    this.inWater = overWater;

    const floorY = overWater ? -0.35 : surfaceY;
    if (this.grounded) {
      this.pos.y = floorY;
      this.verticalSpeed = 0;
      if (space && !overWater) {
        this.verticalSpeed = 7.4;
        this.grounded = false;
      }
    } else {
      this.verticalSpeed -= 19.6 * dt;
      this.pos.y += this.verticalSpeed * dt;
      if (this.pos.y <= floorY) {
        this.pos.y = floorY;
        this.verticalSpeed = 0;
        this.grounded = true;
      }
    }

    this.leanAngle = 0;
    this.pitchAngle = 0;
  }

  private updateMotorbike(dt: number, forward: number, turn: number, shift: boolean, space: boolean, cruise: number | null): void {
    const topSpeed = shift ? MODE_SPEEDS.motorbike.boost : MODE_SPEEDS.motorbike.top; // ~75–95 km/h
    const accel = forward > 0 ? 15.5 : forward < 0 ? 18.0 : 0;

    if (cruise !== null) {
      this.approachCruise(cruise, 15.5, dt);
    } else if (forward > 0) {
      this.speed = Math.min(topSpeed, this.speed + accel * dt);
    } else if (forward < 0) {
      if (this.speed > 0.5) {
        this.speed = Math.max(0, this.speed - 28 * dt);
      } else {
        this.speed = Math.max(-6.5, this.speed - 9 * dt);
      }
    } else {
      this.speed *= Math.exp(-dt * 1.9);
      if (Math.abs(this.speed) < 0.05) this.speed = 0;
    }

    if (space && this.grounded) {
      // Handbrake or zippy little scooter hop!
      if (Math.abs(this.speed) > 10 && shift) {
        this.verticalSpeed = 6.2;
        this.grounded = false;
      } else {
        this.speed *= Math.exp(-dt * 5.2);
      }
    }

    const speedFactor = THREE.MathUtils.clamp(Math.abs(this.speed) / 4.5, cruise ? 0.65 : 0.25, 1.0);
    const reverseSign = this.speed < -0.2 ? -1 : 1;
    const turnRate = 2.15 * speedFactor;
    if (Math.abs(this.speed) > 0.1 || Math.abs(turn) > 0) {
      this.heading += turn * turnRate * reverseSign * dt;
    }

    const fx = Math.sin(this.heading);
    const fz = -Math.cos(this.heading);
    const nextX = this.pos.x + fx * this.speed * dt;
    const nextZ = this.pos.z + fz * this.speed * dt;
    const nextSurf = this.world.getSurfaceHeight(nextX, nextZ, this.pos.y);

    // Gentle nudge against deep water unless driving across a registered bridge deck
    const deepWater = this.world.isWater(nextX, nextZ) && nextSurf < -0.05;
    if (deepWater) {
      this.speed *= 0.65;
    } else {
      this.moveTo(nextX, nextZ, dt, true);
    }

    const surfaceY = Math.max(0.05, this.world.getSurfaceHeight(this.pos.x, this.pos.z, this.pos.y));
    if (this.grounded) {
      const slope = (surfaceY - this.pos.y) / Math.max(0.5, Math.abs(this.speed) * dt + 0.5);
      this.pos.y += (surfaceY - this.pos.y) * Math.min(1, dt * 18);
      this.pitchAngle = THREE.MathUtils.clamp(slope * 0.25, -0.18, 0.18);
    } else {
      this.verticalSpeed -= 19.6 * dt;
      this.pos.y += this.verticalSpeed * dt;
      if (this.pos.y <= surfaceY) {
        this.pos.y = surfaceY;
        this.verticalSpeed = 0;
        this.grounded = true;
      }
      this.pitchAngle = THREE.MathUtils.clamp(this.verticalSpeed * 0.035, -0.2, 0.2);
    }

    this.inWater = false;
    // Right turn (turn > 0) leans right => negative Z rotation
    this.leanAngle = -this.steerSmoothed * Math.min(1, Math.abs(this.speed) / 8) * 0.42;
  }

  private updateCar(dt: number, forward: number, turn: number, shift: boolean, space: boolean, cruise: number | null): void {
    const topSpeed = shift ? MODE_SPEEDS.car.boost : MODE_SPEEDS.car.top; // ~120–147 km/h
    if (cruise !== null) {
      this.approachCruise(cruise, 16.5, dt);
    } else if (forward > 0) {
      this.speed = Math.min(topSpeed, this.speed + 16.5 * dt);
    } else if (forward < 0) {
      if (this.speed > 0.5) {
        this.speed = Math.max(0, this.speed - 32 * dt);
      } else {
        this.speed = Math.max(-10, this.speed - 11 * dt);
      }
    } else {
      this.speed *= Math.exp(-dt * 1.4);
      if (Math.abs(this.speed) < 0.05) this.speed = 0;
    }

    let driftFactor = 1.0;
    if (space) {
      this.speed *= Math.exp(-dt * 3.6);
      driftFactor = 1.45;
    }

    const speedNorm = THREE.MathUtils.clamp(Math.abs(this.speed) / 6.5, cruise ? 0.65 : 0, 1); // auto-run must be able to turn away from the shore
    const reverseSign = this.speed < -0.2 && cruise === null ? -1 : 1;
    this.heading += turn * 1.55 * driftFactor * speedNorm * reverseSign * dt;

    const fx = Math.sin(this.heading);
    const fz = -Math.cos(this.heading);
    const nextX = this.pos.x + fx * this.speed * dt;
    const nextZ = this.pos.z + fz * this.speed * dt;
    const nextSurf = this.world.getSurfaceHeight(nextX, nextZ, this.pos.y);

    if (this.world.isWater(nextX, nextZ) && nextSurf < -0.05) {
      this.speed *= -0.25;
    } else {
      this.moveTo(nextX, nextZ, dt, true);
    }

    const surfaceY = Math.max(0.05, this.world.getSurfaceHeight(this.pos.x, this.pos.z, this.pos.y));
    const prevY = this.pos.y;
    this.pos.y += (surfaceY - this.pos.y) * Math.min(1, dt * 16);
    this.grounded = true;
    this.inWater = false;

    const accelPitch = forward > 0 ? 0.025 : forward < 0 || space ? -0.035 : 0;
    this.pitchAngle = THREE.MathUtils.clamp((this.pos.y - prevY) * 0.4 + accelPitch, -0.14, 0.14);
    this.leanAngle = this.steerSmoothed * Math.min(1, Math.abs(this.speed) / 14) * 0.07; // subtle outer body roll
  }

  private updateBoat(dt: number, elapsed: number, forward: number, turn: number, shift: boolean, cruise: number | null): void {
    const topSpeed = shift ? MODE_SPEEDS.boat.boost : MODE_SPEEDS.boat.top; // zippy speedboat ~65–86 km/h
    if (cruise !== null) {
      this.approachCruise(cruise, 11, dt);
    } else if (forward > 0) {
      this.speed = Math.min(topSpeed, this.speed + 11.0 * dt);
    } else if (forward < 0) {
      this.speed = Math.max(-7.5, this.speed - 11.0 * dt);
    } else {
      this.speed *= Math.exp(-dt * 1.3);
      if (Math.abs(this.speed) < 0.05) this.speed = 0;
    }

    const turnRate = 1.35 * THREE.MathUtils.clamp(0.45 + Math.abs(this.speed) / 14, 0.45, 1.15);
    const reverseSign = this.speed < -0.2 ? -1 : 1;
    this.heading += turn * turnRate * reverseSign * dt;

    const fx = Math.sin(this.heading);
    const fz = -Math.cos(this.heading);
    const nextX = this.pos.x + fx * this.speed * dt;
    const nextZ = this.pos.z + fz * this.speed * dt;

    // Allow boating on river/sea or very shallow shoreline; block beaching onto land/cliffs
    const nextTerrain = this.world.getTerrainHeight(nextX, nextZ);
    const canSail = this.world.isWater(nextX, nextZ) || nextTerrain <= 0.35;
    if (canSail) {
      this.moveTo(nextX, nextZ, dt, true);
    } else {
      // Slide cleanly along the riverbank/shoreline
      const canX = this.world.isWater(nextX, this.pos.z) || this.world.getTerrainHeight(nextX, this.pos.z) <= 0.35;
      const canZ = this.world.isWater(this.pos.x, nextZ) || this.world.getTerrainHeight(this.pos.x, nextZ) <= 0.35;
      this.moveTo(canX ? nextX : this.pos.x, canZ ? nextZ : this.pos.z, dt, false);
      this.speed *= 0.8;
    }

    // Buoyancy & ocean wave pitch/roll
    const offshore = Math.max(0, Math.min(1, (this.pos.x - 1900) / 1200));
    const waveAmp = 0.14 + offshore * 0.25;
    this.pos.y = 0.22 + Math.sin(elapsed * 2.1 + this.pos.x * 0.04) * waveAmp;
    this.grounded = true;
    this.inWater = true;

    const bowRise = Math.max(0, this.speed) * 0.008;
    this.pitchAngle = bowRise + Math.sin(elapsed * 2.3) * (0.025 + offshore * 0.03);
    this.leanAngle = -this.steerSmoothed * Math.min(1, Math.abs(this.speed) / 10) * 0.22 +
      Math.cos(elapsed * 1.7) * (0.025 + offshore * 0.035);
  }

  private updatePlane(
    dt: number,
    forward: number,
    turn: number,
    climbCmd: number,
    shift: boolean,
    cruise: number | null
  ): void {
    // Arcade-friendly seaplane flight: fun, responsive, impossible to stall-crash
    if (forward > 0) this.throttle = Math.min(1, this.throttle + 0.55 * dt);
    else if (forward < 0) this.throttle = Math.max(this.grounded ? 0 : 0.35, this.throttle - 0.55 * dt);
    else if (shift) this.throttle = Math.min(1, this.throttle + 0.65 * dt);

    const minAirSpeed = MODE_SPEEDS.plane.min;
    const maxAirSpeed = shift ? MODE_SPEEDS.plane.boost : MODE_SPEEDS.plane.top; // ~250–330 km/h
    const targetSpeed = cruise !== null
      ? cruise
      : this.grounded
      ? this.throttle * maxAirSpeed
      : THREE.MathUtils.lerp(minAirSpeed, maxAirSpeed, this.throttle);

    this.speed += (targetSpeed - this.speed) * Math.min(1, dt * 1.8);

    const turnRate = this.grounded ? 1.1 : 1.05;
    this.heading += turn * turnRate * dt;

    // Takeoff roll on airport runway
    const terrainY = Math.max(0, this.world.getSurfaceHeight(this.pos.x, this.pos.z));
    if (this.grounded) {
      if ((this.speed > 26 && climbCmd > 0.2) || this.speed > 42) {
        this.grounded = false;
        this.verticalSpeed = 12;
      } else {
        this.pos.y = terrainY + 0.12;
        this.verticalSpeed = 0;
      }
    }

    if (!this.grounded) {
      const targetVs = climbCmd * 26;
      this.verticalSpeed += (targetVs - this.verticalSpeed) * Math.min(1, dt * 3.8);
      this.pos.y += this.verticalSpeed * dt;

      // Gentle auto-recovery above mountains, bridges, and East Sea
      const roofY = this.world.getRoofHeight(this.pos.x, this.pos.z);
      const overRoof = roofY > terrainY && this.pos.y > roofY - 8;
      const safeFloor = Math.max(overRoof ? roofY + 3 : terrainY + 5.5, 4.5);
      if (this.pos.y < safeFloor) {
        this.pos.y += (safeFloor - this.pos.y) * Math.min(1, dt * 8);
        if (this.verticalSpeed < 2) this.verticalSpeed = 4;
      }
      if (this.pos.y > 950) {
        this.pos.y = 950;
        this.verticalSpeed = Math.min(0, this.verticalSpeed);
      }
    }

    const fx = Math.sin(this.heading);
    const fz = -Math.cos(this.heading);
    this.moveTo(this.pos.x + fx * this.speed * dt, this.pos.z + fz * this.speed * dt, dt, true);

    this.inWater = false;
    this.leanAngle = this.grounded ? 0 : -this.steerSmoothed * 0.52;
    this.pitchAngle = this.grounded
      ? Math.max(0, (this.speed - 22) * 0.008)
      : THREE.MathUtils.clamp(this.verticalSpeed * 0.015, -0.32, 0.34);
  }

  private isWaterSafe(x: number, z: number): boolean {
    const t = this.world.getTerrainHeight(x, z);
    return this.world.isWater(x, z) || t <= -0.1;
  }

  private isNearAirportRunway(x: number, z: number): boolean {
    // Covers both real Da Nang runways (way/142271750 & way/142271751)
    return x >= -3550 && x <= -2450 && z >= -100 && z <= 3700;
  }

  private findNearestWater(x: number, z: number): { x: number; z: number } {
    let bestX = 0;
    let bestZ = -350;
    let bestDist = Infinity;

    for (const [lat, lon] of WATER_ANCHORS_LATLON) {
      const [wx, wz] = latLonToWorld(lat, lon);
      if (this.isWaterSafe(wx, wz)) {
        const d = Math.hypot(wx - x, wz - z);
        if (d < bestDist) {
          bestDist = d;
          bestX = wx;
          bestZ = wz;
        }
      }
    }

    // Fallback spiral check close to player
    for (let r = 40; r <= 400; r += 40) {
      for (let i = 0; i < 12; i++) {
        const ang = (i / 12) * Math.PI * 2;
        const cx = x + Math.cos(ang) * r;
        const cz = z + Math.sin(ang) * r;
        if (this.isWaterSafe(cx, cz)) {
          const d = r;
          if (d < bestDist) {
            return { x: cx, z: cz };
          }
        }
      }
    }

    return { x: bestX, z: bestZ };
  }

  private readonly handleKeyDown = (e: KeyboardEvent): void => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    this.audio.unlock();
    this.keys.add(e.code);

    if (e.code === 'Space' || e.code.startsWith('Arrow')) {
      e.preventDefault();
    }

    if (e.repeat) return;
    switch (e.code) {
      case 'Digit1':
        this.setMode('walk');
        break;
      case 'Digit2':
        this.setMode('motorbike');
        break;
      case 'Digit3':
        this.setMode('car');
        break;
      case 'Digit4':
        this.setMode('boat');
        break;
      case 'Digit5':
        this.setMode('plane');
        break;
    }
  };

  private readonly handleKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private readonly handleBlur = (): void => {
    this.keys.clear();
  };

  public dispose(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
    this.vehicles.dispose();
  }
}

function lerpAngle(a: number, b: number, t: number): number {
  let diff = b - a;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

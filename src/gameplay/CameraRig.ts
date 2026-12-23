import * as THREE from 'three';
import { isMobile } from '../core/device';
import { chaseReach } from '../render/chaseFade';
import type { TravelMode, WorldQuery } from '../core/types';

export type CameraMode = 'chase' | 'cinematic' | 'orbit';

interface ModeCameraPreset {
  distance: number;
  heightOffset: number;
  lookHeight: number;
  pitch: number;
  fov: number;
}

const MODE_PRESETS: Record<TravelMode, ModeCameraPreset> = {
  walk: { distance: 7.5, heightOffset: 2.2, lookHeight: 1.5, pitch: 0.24, fov: 60 },
  motorbike: { distance: 8.8, heightOffset: 2.6, lookHeight: 1.4, pitch: 0.22, fov: 62 },
  car: { distance: 12.5, heightOffset: 3.4, lookHeight: 1.4, pitch: 0.24, fov: 62 },
  boat: { distance: 16.5, heightOffset: 4.5, lookHeight: 1.2, pitch: 0.26, fov: 62 },
  plane: { distance: 24.0, heightOffset: 5.5, lookHeight: 1.6, pitch: 0.2, fov: 66 },
};

/**
 * Smooth damped 3rd-person follow camera with drag orbit, scroll zoom,
 * automatic vehicle alignment, V-key camera mode cycling, and deterministic override.
 */
export class CameraRig {
  private readonly camera: THREE.PerspectiveCamera;
  private readonly world: WorldQuery;
  private readonly domElement: HTMLElement;

  private mode: CameraMode = 'chase';
  private yaw = 0; // heading convention: 0 = looking North (-Z), PI/2 = East (+X)
  private pitch = 0.22;
  private zoomScale = 1.0;

  private isDragging = false;
  private lastMouseX = 0;
  private lastMouseY = 0;
  private timeSinceDrag = 10;

  private readonly currentPos = new THREE.Vector3();
  private readonly currentLook = new THREE.Vector3();
  private initialized = false;

  // Manual deterministic override (for debug hooks / screenshots)
  private manualActive = false;
  private readonly manualPos = new THREE.Vector3();
  private readonly manualLook = new THREE.Vector3();

  public onCameraModeChange?: (mode: CameraMode) => void;

  constructor(camera: THREE.PerspectiveCamera, world: WorldQuery, domElement: HTMLElement) {
    this.camera = camera;
    this.world = world;
    this.domElement = domElement;

    this.domElement.addEventListener('pointerdown', this.handlePointerDown);
    window.addEventListener('pointermove', this.handlePointerMove);
    window.addEventListener('pointerup', this.handlePointerUp);
    this.domElement.addEventListener('wheel', this.handleWheel, { passive: false });
    window.addEventListener('keydown', this.handleKeyDown);
  }

  public getCameraYaw(): number {
    return this.yaw;
  }

  public getCameraMode(): CameraMode {
    return this.mode;
  }

  public setCameraMode(mode: CameraMode): void {
    this.mode = mode;
    this.manualActive = false;
    this.onCameraModeChange?.(mode);
  }

  public cycleCameraMode(): CameraMode {
    const order: CameraMode[] = ['chase', 'cinematic', 'orbit'];
    const idx = order.indexOf(this.mode);
    const next = order[(idx + 1) % order.length];
    this.setCameraMode(next);
    return next;
  }

  public snapBehind(heading: number, targetPos: THREE.Vector3, travelMode: TravelMode, pitch?: number): void {
    const preset = MODE_PRESETS[travelMode];
    this.manualActive = false;
    this.yaw = heading;
    this.pitch = pitch ?? preset.pitch;
    this.timeSinceDrag = 10;
    const dist = preset.distance * this.zoomScale;
    this.currentPos.set(
      targetPos.x - Math.sin(this.yaw) * Math.cos(this.pitch) * dist,
      targetPos.y + preset.heightOffset + Math.sin(this.pitch) * dist,
      targetPos.z + Math.cos(this.yaw) * Math.cos(this.pitch) * dist
    );
    this.pullInsideStreet(targetPos, preset.lookHeight, this.currentPos);
    this.currentLook.set(targetPos.x, targetPos.y + preset.lookHeight, targetPos.z);
    this.camera.position.copy(this.currentPos);
    this.camera.lookAt(this.currentLook);
    this.initialized = true;
  }

  public setManualCamera(x: number, y: number, z: number, tx: number, ty: number, tz: number): void {
    this.manualActive = true;
    this.manualPos.set(x, y, z);
    this.manualLook.set(tx, ty, tz);
    this.camera.position.copy(this.manualPos);
    this.camera.lookAt(this.manualLook);
  }

  public clearManualCamera(): void {
    this.manualActive = false;
  }

  public update(
    dt: number,
    elapsed: number,
    targetPos: THREE.Vector3,
    heading: number,
    speed: number,
    travelMode: TravelMode
  ): void {
    chaseReach.value = this.manualActive || travelMode === 'plane' ? 0 : this.currentPos.distanceTo(targetPos);
    if (this.manualActive) {
      this.camera.position.copy(this.manualPos);
      this.camera.lookAt(this.manualLook);
      return;
    }

    if (!this.initialized) {
      this.snapBehind(heading, targetPos, travelMode);
    }

    this.timeSinceDrag += dt;
    const preset = MODE_PRESETS[travelMode];
    const absSpeed = Math.abs(speed);

    // Dynamic FOV boost at high speed
    const speedFov = Math.min(10, absSpeed * 0.14);
    const targetFov = preset.fov + speedFov + (this.mode === 'cinematic' ? 4 : 0);
    if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, dt * 4);
      this.camera.updateProjectionMatrix();
    }

    // Auto-align camera behind moving vehicle in chase/cinematic mode
    if (this.mode !== 'orbit' && !this.isDragging && this.timeSinceDrag > 1.4 && (travelMode !== 'walk' || absSpeed > 1.5)) {
      const diff = normalizeAngle(heading - this.yaw);
      const alignRate = travelMode === 'walk' && !isMobile ? 0.9 : 2.8;
      this.yaw += diff * Math.min(1, dt * alignRate);
    }

    let desiredYaw = this.yaw;
    let desiredPitch = this.pitch;
    let dist = preset.distance * this.zoomScale;
    let lookAhead = Math.min(4.5, absSpeed * 0.08);
    let heightOffset = preset.heightOffset;

    if (this.mode === 'cinematic') {
      desiredYaw = heading + Math.sin(elapsed * 0.25) * 0.42;
      desiredPitch = 0.28 + Math.sin(elapsed * 0.18) * 0.06;
      dist *= 1.55;
      heightOffset += 2.6;
      lookAhead += 2.5;
    }

    const desiredPos = new THREE.Vector3(
      targetPos.x - Math.sin(desiredYaw) * Math.cos(desiredPitch) * dist,
      targetPos.y + heightOffset + Math.sin(desiredPitch) * dist,
      targetPos.z + Math.cos(desiredYaw) * Math.cos(desiredPitch) * dist
    );

    // Keep camera smoothly above terrain/bridge/water
    const surfaceUnderCam = Math.max(0.5, this.world.getSurfaceHeight(desiredPos.x, desiredPos.z));
    if (desiredPos.y < surfaceUnderCam + 1.8) {
      desiredPos.y = surfaceUnderCam + 1.8;
    }

    this.pullInsideStreet(targetPos, preset.lookHeight, desiredPos);

    const desiredLook = new THREE.Vector3(
      targetPos.x + Math.sin(heading) * lookAhead,
      targetPos.y + preset.lookHeight,
      targetPos.z - Math.cos(heading) * lookAhead
    );

    const posLerp = 1 - Math.exp(-dt * (this.mode === 'cinematic' ? 3.0 : 8.5));
    const lookLerp = 1 - Math.exp(-dt * 11.0);
    this.currentPos.lerp(desiredPos, posLerp);
    this.currentLook.lerp(desiredLook, lookLerp);

    this.camera.position.copy(this.currentPos);
    this.camera.lookAt(this.currentLook);
  }

  /** Slides the camera toward the player until no building stands between them */
  private pullInsideStreet(target: THREE.Vector3, lookHeight: number, pos: THREE.Vector3): void {
    const ox = target.x, oy = target.y + lookHeight, oz = target.z;
    if (this.world.getRoofHeight(ox, oz) > oy) return; // player is inside a footprint: nothing sensible to do
    const steps = 14;
    for (let i = 2; i <= steps; i++) {
      const t = i / steps;
      const x = ox + (pos.x - ox) * t, y = oy + (pos.y - oy) * t, z = oz + (pos.z - oz) * t;
      if (this.world.getRoofHeight(x, z) > y - 0.4) {
        const k = Math.max(0.16, (i - 1.6) / steps);
        pos.set(ox + (pos.x - ox) * k, oy + (pos.y - oy) * k + 0.25, oz + (pos.z - oz) * k);
        return;
      }
    }
  }

  private readonly handlePointerDown = (e: PointerEvent): void => {
    if (e.target !== this.domElement) return;
    if (e.button !== 0 && e.button !== 2) return;
    if (isMobile && e.pointerType !== 'mouse') return; // TouchControls owns touch gestures
    this.manualActive = false;
    this.isDragging = true;
    this.lastMouseX = e.clientX;
    this.lastMouseY = e.clientY;
    this.timeSinceDrag = 0;
  };

  public orbitBy(dx: number, dy: number): void {
    this.timeSinceDrag = 0;
    this.yaw += dx * 0.0055;
    this.pitch = THREE.MathUtils.clamp(this.pitch + dy * 0.0045, -0.08, 1.18);
  }

  public zoomBy(factor: number): void {
    this.zoomScale = THREE.MathUtils.clamp(this.zoomScale * factor, 0.55, 3.2);
  }

  private readonly handlePointerMove = (e: PointerEvent): void => {
    if (!this.isDragging) return;
    const dx = e.clientX - this.lastMouseX;
    const dy = e.clientY - this.lastMouseY;
    this.lastMouseX = e.clientX;
    this.lastMouseY = e.clientY;
    this.orbitBy(dx, dy);
  };

  private readonly handlePointerUp = (): void => {
    this.isDragging = false;
  };

  private readonly handleWheel = (e: WheelEvent): void => {
    e.preventDefault();
    this.zoomBy(e.deltaY > 0 ? 1.1 : 0.91);
  };

  private readonly handleKeyDown = (e: KeyboardEvent): void => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    if (e.code === 'KeyV') {
      this.cycleCameraMode();
    }
  };

  public dispose(): void {
    this.domElement.removeEventListener('pointerdown', this.handlePointerDown);
    window.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('pointerup', this.handlePointerUp);
    this.domElement.removeEventListener('wheel', this.handleWheel);
    window.removeEventListener('keydown', this.handleKeyDown);
  }
}

function normalizeAngle(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

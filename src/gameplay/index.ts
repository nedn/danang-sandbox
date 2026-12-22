import type * as THREE from 'three';
import type { LandmarkPreset, TravelMode, WorldDataBundle, WorldQuery } from '../core/types';
import { AudioEngine } from './AudioEngine';
import { CameraRig, type CameraMode } from './CameraRig';
import { Minigames, MINIGAME_DEFS, type MinigameId, type MinigameHudState } from './Minigames';
import { PlayerController, type PlayerState } from './PlayerController';
import { Vehicles } from './Vehicles';
import { HudController } from '../ui/Hud';

export { AudioEngine, CameraRig, Minigames, MINIGAME_DEFS, PlayerController, Vehicles, HudController };
export type { CameraMode, MinigameId, MinigameHudState, PlayerState };

/**
 * Convenience orchestrator wiring Vehicles, PlayerController, CameraRig,
 * Minigames, AudioEngine, and HudController into a single cohesive controller.
 */
export class GameplayController {
  public readonly audio: AudioEngine;
  public readonly cameraRig: CameraRig;
  public readonly player: PlayerController;
  public readonly minigames: Minigames;
  public readonly hud: HudController;

  private readonly world: WorldQuery;

  constructor(
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    domElement: HTMLElement,
    world: WorldQuery
  ) {
    this.world = world;
    this.audio = new AudioEngine();
    this.cameraRig = new CameraRig(camera, world, domElement);
    this.player = new PlayerController(scene, world, this.audio, this.cameraRig);
    this.minigames = new Minigames(scene, world, this.player, this.audio);

    this.hud = new HudController({
      onModeSelect: (mode) => this.player.setMode(mode),
      onTeleport: (landmark) => this.player.teleportTo(landmark),
      onStartMinigame: (id) => this.minigames.start(id),
      onStopMinigame: () => this.minigames.stop(),
      onSetTime: (hours) => this.world.setTimeOfDay(hours),
      onToggleAudio: () => this.audio.toggleMute(),
      onTriggerDragonShow: () => {
        this.audio.playDragonRoar();
        this.world.triggerDragonShow?.();
      },
      onCycleCamera: () => this.cameraRig.cycleCameraMode(),
    });

    this.player.onModeChange = (mode, message) => {
      this.hud.syncMode(mode);
      if (message) this.hud.showToast(message, 'info');
    };

    this.cameraRig.onCameraModeChange = (mode) => {
      this.hud.syncCameraMode(mode);
    };

    this.minigames.onEvent = (title, message, kind) => {
      this.hud.showToast(`${title} — ${message}`, kind);
    };

    this.hud.syncMode(this.player.getMode());
    this.hud.syncCameraMode(this.cameraRig.getCameraMode());
    this.hud.syncTimeDisplay(this.world.getTimeOfDay());
  }

  public setMapData(data: WorldDataBundle): void {
    this.hud.setMapData(data, this.world);
  }

  public setLoadingProgress(progress01: number, statusText: string): void {
    this.hud.setLoadingProgress(progress01, statusText);
  }

  public hideLoadingScreen(): void {
    this.hud.hideLoadingScreen();
  }

  public teleportTo(landmark: LandmarkPreset, modeOverride?: TravelMode): void {
    this.player.teleportTo(landmark, modeOverride);
  }

  public teleportToLandmarkId(id: string): boolean {
    return this.player.teleportToLandmarkId(id);
  }

  public setMode(mode: TravelMode): void {
    this.player.setMode(mode);
  }

  public setManualCamera(x: number, y: number, z: number, tx: number, ty: number, tz: number): void {
    this.cameraRig.setManualCamera(x, y, z, tx, ty, tz);
  }

  public clearManualCamera(): void {
    this.cameraRig.clearManualCamera();
  }

  public update(dt: number, elapsed: number, nowMs: number): void {
    this.player.update(dt, elapsed);
    this.minigames.update(dt, elapsed);

    const state = this.player.getState();
    this.cameraRig.update(dt, elapsed, state.position, state.heading, state.speed, state.mode);
    this.hud.update(nowMs, state, this.world, this.minigames.getHudState());
  }

  public dispose(): void {
    this.minigames.dispose();
    this.player.dispose();
    this.cameraRig.dispose();
    this.hud.dispose();
  }
}

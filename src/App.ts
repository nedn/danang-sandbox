import * as THREE from 'three';
import { LANDMARKS, latLonToWorld } from './core/geo';
import type { BridgeDeckSpan, TravelMode, WorldQuery } from './core/types';
import { WorldLoader } from './world/WorldLoader';
import { WorldManager } from './world/WorldManager';
import { LandmarksManager } from './landmarks/LandmarksManager';
import { GameplayController, type MinigameId } from './gameplay';

export interface DaNangDebugAPI {
  isReady(): boolean;
  teleport(id: string): boolean;
  setTime(hours: number): void;
  getTime(): number;
  setMode(mode: TravelMode): void;
  triggerDragonShow(): void;
  setCamera(x: number, y: number, z: number, tx: number, ty: number, tz: number): void;
  clearCamera(): void;
  startMinigame(id: MinigameId): void;
  stopMinigame(): void;
  step(dtSeconds: number): void;
  renderNow(): void;
  getLandmarks(): { id: string; name: string; viName: string; x: number; z: number; lat: number; lon: number }[];
  latLonToWorld(lat: number, lon: number): [number, number];
  getSurfaceHeight(x: number, z: number): number;
  getTerrainHeight(x: number, z: number): number;
  isWater(x: number, z: number): boolean;
  getPlayerPosition(): { x: number; y: number; z: number; heading: number; mode: TravelMode; speed: number };
  getStats(): Record<string, unknown>;
}

declare global {
  interface Window {
    __DANANG__?: DaNangDebugAPI;
  }
}

/**
 * Lightweight WorldQuery proxy allowing GameplayController & its loading screen
 * to mount immediately at 0% progress before WorldManager finishes loading data.
 */
class WorldQueryProxy implements WorldQuery {
  private target: WorldManager | null = null;
  private pendingDecks: BridgeDeckSpan[] = [];
  private initialTime = 16.3;
  public triggerDragonShow?: () => void;

  public attach(world: WorldManager): void {
    this.target = world;
    for (const span of this.pendingDecks) {
      world.registerBridgeDeck(span);
    }
    this.pendingDecks = [];
    world.setTimeOfDay(this.initialTime);
  }

  public getTerrainHeight(x: number, z: number): number {
    return this.target ? this.target.getTerrainHeight(x, z) : 0;
  }

  public getSurfaceHeight(x: number, z: number): number {
    return this.target ? this.target.getSurfaceHeight(x, z) : 0;
  }

  public isWater(x: number, z: number): boolean {
    return this.target ? this.target.isWater(x, z) : false;
  }

  public getNearestRoadName(x: number, z: number): string {
    return this.target ? this.target.getNearestRoadName(x, z) : 'Đà Nẵng';
  }

  public registerBridgeDeck(span: BridgeDeckSpan): void {
    if (this.target) this.target.registerBridgeDeck(span);
    else this.pendingDecks.push(span);
  }

  public getTimeOfDay(): number {
    return this.target ? this.target.getTimeOfDay() : this.initialTime;
  }

  public setTimeOfDay(hours: number): void {
    this.initialTime = hours;
    if (this.target) this.target.setTimeOfDay(hours);
  }

  public getNightFactor(): number {
    return this.target ? this.target.getNightFactor() : 0;
  }
}

export class DaNangApp {
  private readonly container: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly worldProxy = new WorldQueryProxy();
  private readonly gameplay: GameplayController;

  private world: WorldManager | null = null;
  private landmarks: LandmarksManager | null = null;
  private rafId: number | null = null;
  private lastTimeMs = 0;
  private elapsed = 0;
  private ready = false;
  private disposed = false;

  constructor(container: HTMLElement) {
    this.container = container;

    const width = Math.max(1, container.clientWidth || window.innerWidth);
    const height = Math.max(1, container.clientHeight || window.innerHeight);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#8ec5eb');

    // Sky dome radius in SkySystem is 48000, so far plane must clear it comfortably
    this.camera = new THREE.PerspectiveCamera(58, width / height, 0.5, 62000);
    this.camera.position.set(-280, 26, 0);

    this.gameplay = new GameplayController(this.scene, this.camera, this.renderer.domElement, this.worldProxy);

    window.addEventListener('resize', this.handleResize);
    this.installDebugHook();
    this.startLoop();
  }

  public async init(): Promise<void> {
    try {
      this.gameplay.setLoadingProgress(0.03, 'Connecting to Da Nang geospatial datasets…');

      const loader = new WorldLoader();
      const data = await loader.loadAll((progress) => {
        if (this.disposed) return;
        // Reserve 0..78% for data download, 78..100% for 3D scene construction
        const mapped = Math.min(0.78, Math.max(0.04, (progress.percent / 100) * 0.78));
        this.gameplay.setLoadingProgress(mapped, progress.stage || `Loading layer ${progress.loaded}/${progress.total}…`);
      });
      if (this.disposed) return;

      this.gameplay.setLoadingProgress(0.82, 'Sculpting Son Tra terrain, Han River & city skyline…');
      await this.yieldFrame();

      this.world = new WorldManager(this.scene, data);
      this.worldProxy.attach(this.world);

      this.gameplay.setLoadingProgress(0.90, 'Raising Dragon Bridge, Lady Buddha & coastal landmarks…');
      await this.yieldFrame();

      this.landmarks = new LandmarksManager(this.scene, this.world, data.roads);
      const triggerShow = () => this.landmarks?.triggerDragonShow();
      this.world.setDragonShowHandler(triggerShow);
      this.worldProxy.triggerDragonShow = triggerShow;

      this.gameplay.setLoadingProgress(0.96, 'Baking live OpenStreetMap minimap & spawning Xe Máy…');
      await this.yieldFrame();

      this.gameplay.setMapData(data);

      // Golden late-afternoon light from WSW illuminates the golden Dragon Bridge looking East toward My Khe Beach
      this.world.setTimeOfDay(16.3);
      this.world.setTimeSpeed(0);
      this.gameplay.hud.syncTimeDisplay(16.3);

      // Opening hero spawn: west approach of Dragon Bridge facing East across the Han River
      this.gameplay.teleportToLandmarkId('dragon-bridge');

      // Warm up one simulation & render tick so shadows, sky, water & traffic are in place
      this.advance(0.016);
      this.renderFrame();

      this.gameplay.setLoadingProgress(1.0, 'Welcome to Đà Nẵng!');
      this.ready = true;
      this.gameplay.hideLoadingScreen();
    } catch (err) {
      console.error('[DaNangApp] Failed to initialize world:', err);
      this.gameplay.setLoadingProgress(1.0, `Error loading world: ${String(err)}`);
    }
  }

  private yieldFrame(): Promise<void> {
    return new Promise((resolve) => requestAnimationFrame(() => resolve()));
  }

  private startLoop(): void {
    this.lastTimeMs = performance.now();
    const tick = (now: number) => {
      if (this.disposed) return;
      this.rafId = requestAnimationFrame(tick);
      const dt = Math.min(0.05, Math.max(0.001, (now - this.lastTimeMs) / 1000));
      this.lastTimeMs = now;
      if (this.ready) {
        this.advance(dt, now);
      }
      this.renderFrame();
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private advance(dt: number, nowMs: number = performance.now()): void {
    this.elapsed += dt;
    this.gameplay.update(dt, this.elapsed, nowMs);
    if (this.world) {
      this.world.update(dt, this.camera.position);
      this.landmarks?.update(dt, this.elapsed, this.world.getNightFactor());
    }
  }

  private renderFrame(): void {
    this.renderer.render(this.scene, this.camera);
  }

  private readonly handleResize = (): void => {
    const width = Math.max(1, this.container.clientWidth || window.innerWidth);
    const height = Math.max(1, this.container.clientHeight || window.innerHeight);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
  };

  private installDebugHook(): void {
    window.__DANANG__ = {
      isReady: () => this.ready,
      teleport: (id: string) => {
        const ok = this.gameplay.teleportToLandmarkId(id);
        this.advance(0.016);
        this.renderFrame();
        return ok;
      },
      setTime: (hours: number) => {
        if (!this.world) return;
        this.world.setTimeOfDay(hours);
        this.gameplay.hud.syncTimeDisplay(this.world.getTimeOfDay());
        this.advance(0.016);
        this.renderFrame();
      },
      getTime: () => this.worldProxy.getTimeOfDay(),
      setMode: (mode: TravelMode) => {
        this.gameplay.setMode(mode);
        this.advance(0.016);
        this.renderFrame();
      },
      triggerDragonShow: () => {
        this.gameplay.audio.playDragonRoar();
        this.landmarks?.triggerDragonShow();
      },
      setCamera: (x: number, y: number, z: number, tx: number, ty: number, tz: number) => {
        this.gameplay.setManualCamera(x, y, z, tx, ty, tz);
        this.camera.position.set(x, y, z);
        this.camera.lookAt(tx, ty, tz);
        this.world?.update(0.001, this.camera.position);
        this.renderFrame();
      },
      clearCamera: () => {
        this.gameplay.clearManualCamera();
      },
      startMinigame: (id: MinigameId) => {
        this.gameplay.minigames.start(id);
      },
      stopMinigame: () => {
        this.gameplay.minigames.stop();
      },
      step: (dtSeconds: number) => {
        const steps = Math.max(1, Math.ceil(dtSeconds / 0.05));
        const subDt = dtSeconds / steps;
        for (let i = 0; i < steps; i++) {
          this.advance(subDt);
        }
        this.renderFrame();
      },
      renderNow: () => {
        this.renderFrame();
      },
      getLandmarks: () =>
        LANDMARKS.map((lm) => {
          const [x, z] = latLonToWorld(lm.lat, lm.lon);
          return { id: lm.id, name: lm.name, viName: lm.viName, x, z, lat: lm.lat, lon: lm.lon };
        }),
      latLonToWorld: (lat: number, lon: number) => latLonToWorld(lat, lon),
      getSurfaceHeight: (x: number, z: number) => this.worldProxy.getSurfaceHeight(x, z),
      getTerrainHeight: (x: number, z: number) => this.worldProxy.getTerrainHeight(x, z),
      isWater: (x: number, z: number) => this.worldProxy.isWater(x, z),
      getPlayerPosition: () => {
        const s = this.gameplay.player.getState();
        return {
          x: s.position.x,
          y: s.position.y,
          z: s.position.z,
          heading: s.heading,
          mode: s.mode,
          speed: s.speedKmh,
        };
      },
      getStats: () => ({
        ready: this.ready,
        world: this.world?.getStats() ?? null,
        landmarks: this.landmarks?.getStats() ?? null,
        render: {
          calls: this.renderer.info.render.calls,
          triangles: this.renderer.info.render.triangles,
          geometries: this.renderer.info.memory.geometries,
          textures: this.renderer.info.memory.textures,
        },
        camera: {
          x: Math.round(this.camera.position.x * 10) / 10,
          y: Math.round(this.camera.position.y * 10) / 10,
          z: Math.round(this.camera.position.z * 10) / 10,
        },
      }),
    };
  }

  public dispose(): void {
    this.disposed = true;
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.handleResize);
    this.gameplay.dispose();
    this.landmarks?.dispose();
    this.world?.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    delete window.__DANANG__;
  }
}

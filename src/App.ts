import * as THREE from 'three';
import { LANDMARKS, latLonToWorld } from './core/geo';
import type { BridgeDeckSpan, MoveQuery, MoveResult, Solid, TravelMode, WorldQuery } from './core/types';
import { Assets } from './render/Assets';
import { PostPipeline } from './render/PostPipeline';
import { quality } from './render/quality';
import { PASS, SceneCuller } from './render/SceneCuller';
import { enableNoiseTexture, installShaderPatches } from './render/shaderPatches';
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

  public getSurfaceHeight(x: number, z: number, fromY?: number): number {
    return this.target ? this.target.getSurfaceHeight(x, z, fromY) : 0;
  }

  public addSolid(solid: Solid): void {
    this.target?.addSolid(solid);
  }

  public resolveMove(q: MoveQuery): MoveResult {
    return this.target ? this.target.resolveMove(q) : { x: q.x1, z: q.z1, hit: false, nx: 0, nz: 0 };
  }

  public isWater(x: number, z: number): boolean {
    return this.target ? this.target.isWater(x, z) : false;
  }

  public getRoofHeight(x: number, z: number): number {
    return this.target ? this.target.getRoofHeight(x, z) : -Infinity;
  }

  public getNearestRoadName(x: number, z: number): string {
    return this.target ? this.target.getNearestRoadName(x, z) : 'Đà Nẵng';
  }

  public registerBridgeDeck(span: BridgeDeckSpan): [number, number] {
    if (this.target) return this.target.registerBridgeDeck(span);
    this.pendingDecks.push(span);
    return [0, Math.hypot(span.x2 - span.x1, span.z2 - span.z1)];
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

  private readonly post: PostPipeline;
  private readonly culler: SceneCuller;
  private pixelRatio = 1;
  private needsSkyBake = true;
  private frameDt = 0.016;
  private slowFrames = 0;
  private fastFrames = 0;
  private avgMs = 16;
  private world: WorldManager | null = null;
  private landmarks: LandmarksManager | null = null;
  private rafId: number | null = null;
  private lastTimeMs = 0;
  private elapsed = 0;
  private ready = false;
  private disposed = false;

  constructor(container: HTMLElement) {
    installShaderPatches();
    this.container = container;

    const width = Math.max(1, container.clientWidth || window.innerWidth);
    const height = Math.max(1, container.clientHeight || window.innerHeight);

    this.renderer = new THREE.WebGLRenderer({
      antialias: false, // MSAA happens in the HDR scene target
      powerPreference: 'high-performance',
    });
    enableNoiseTexture(this.renderer);
    this.pixelRatio = Math.min(window.devicePixelRatio || 1, quality.pixelRatioCap);
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(width, height);
    this.renderer.toneMapping = THREE.NoToneMapping; // graded in PostPipeline
    this.renderer.info.autoReset = false;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(this.renderer.domElement);
    this.post = new PostPipeline();
    this.post.setSize(width * this.pixelRatio, height * this.pixelRatio);
    this.renderer.domElement.addEventListener('webglcontextrestored', () => {
      this.world?.sky.handleContextRestored();
      this.world?.water.handleContextRestored();
      this.needsSkyBake = true;
    });

    this.scene = new THREE.Scene();

    this.culler = new SceneCuller(this.renderer, this.scene);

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
      let dataPct = 0;
      let texPct = 0;
      const show = (label?: string) => {
        if (!this.disposed) this.gameplay.setLoadingProgress(Math.max(0.04, dataPct * 0.42 + texPct * 0.36), label ?? 'Streaming photographic materials…');
      };
      const texturesReady = Assets.load((f) => {
        texPct = f;
        show();
      });
      const data = await loader.loadAll((progress) => {
        if (this.disposed) return;
        dataPct = Math.min(1, progress.percent / 100);
        show(progress.stage);
      });
      await texturesReady;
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

      this.culler.flush();
      await this.precompile();
      if (this.disposed) return;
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

  /** Links every shader in parallel off the main thread, against the final lights, environment and render target */
  private async precompile(): Promise<void> {
    this.world!.sky.prerender(this.renderer, 0, true);
    this.needsSkyBake = false;
    this.camera.updateMatrixWorld();
    this.culler.begin();
    this.culler.prepare(this.camera, PASS.main, this.renderer.domElement.height); // creates the close-up variants too
    this.renderer.setRenderTarget(this.post.sceneRT);
    const linked = this.renderer.compileAsync(this.scene, this.camera);
    this.renderer.setRenderTarget(null);
    await Promise.race([linked, new Promise((r) => setTimeout(r, 6000))]);
    this.culler.precompile = (roots) => {
      const list = { traverse: (f: (o: THREE.Object3D) => void) => roots.forEach(f), traverseVisible: () => {} } as unknown as THREE.Object3D;
      const target = this.renderer.getRenderTarget();
      this.renderer.setRenderTarget(this.post.sceneRT);
      const done = this.renderer.compileAsync(list, this.camera, this.scene);
      this.renderer.setRenderTarget(target);
      return done;
    };
  }

  private yieldFrame(): Promise<void> {
    return new Promise((resolve) => requestAnimationFrame(() => resolve()));
  }

  private startLoop(): void {
    this.lastTimeMs = performance.now();
    const tick = (now: number) => {
      if (this.disposed) return;
      this.rafId = requestAnimationFrame(tick);
      const rawMs = now - this.lastTimeMs;
      const dt = Math.min(0.05, Math.max(0.001, rawMs / 1000));
      if (this.ready) this.adaptResolution(rawMs);
      this.lastTimeMs = now;
      if (this.ready) {
        this.advance(dt, now);
        this.renderFrame();
      }
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private advance(dt: number, nowMs: number = performance.now()): void {
    this.elapsed += dt;
    this.gameplay.update(dt, this.elapsed, nowMs);
    if (this.world) {
      this.frameDt = dt;
      this.updateNearPlane();
      this.world.update(dt, this.camera);
      this.landmarks?.ambientLife.setPlayer(this.gameplay.player.getState());
      this.landmarks?.update(dt, this.elapsed, this.world.getNightFactor(), this.camera);
    }
  }

  private renderFrame(): void {
    this.renderer.info.reset();
    if (!this.world) {
      this.renderer.setRenderTarget(null);
      this.renderer.clear();
      return;
    }
    const { sky, water } = this.world;
    this.camera.updateMatrixWorld();
    this.culler.begin();
    sky.prerender(this.renderer, this.frameDt, this.needsSkyBake);
    this.needsSkyBake = false;
    const w = this.renderer.domElement.width, h = this.renderer.domElement.height;
    water.renderReflection(this.renderer, this.scene, this.camera, [sky.skyMesh, this.world.terrain.mesh, this.world.roads.group, ...(this.landmarks ? [this.landmarks.ambientLife.trafficGroup] : [])], w, h, this.culler);
    this.culler.prepare(this.camera, PASS.main, h);
    this.post.render(this.renderer, this.scene, this.camera, {
      sunDir: sky.state.sunDir,
      exposure: sky.state.exposure,
      night: sky.state.nightFactor,
      time: this.elapsed,
    });
  }

  /** Pushing the near plane out with altitude keeps depth precision high over the whole bay */
  private updateNearPlane(): void {
    const p = this.camera.position;
    const clear = p.y - Math.max(0, this.worldProxy.getSurfaceHeight(p.x, p.z));
    const near = THREE.MathUtils.clamp(clear * 0.06, 0.35, 4);
    if (Math.abs(near - this.camera.near) > this.camera.near * 0.1) {
      this.camera.near = near;
      this.camera.updateProjectionMatrix();
    }
  }

  /** Dynamic resolution: trades pixels for frame rate on weaker GPUs, and climbs back when there is headroom */
  private adaptResolution(ms: number): void {
    if (ms > 250 || document.hidden) return; // tab switch or one-off hitch
    this.avgMs += (ms - this.avgMs) * 0.06;
    this.slowFrames = this.avgMs > 27 ? this.slowFrames + 1 : 0;
    this.fastFrames = this.avgMs < 18 ? this.fastFrames + 1 : 0;
    const cap = Math.min(window.devicePixelRatio || 1, quality.pixelRatioCap);
    let next = this.pixelRatio;
    if (this.slowFrames > 45) next = Math.max(Math.min(0.6, cap), this.pixelRatio * 0.85);
    else if (this.fastFrames > 420 * (1 + this.downshifts) && this.pixelRatio < cap && this.downshifts < 3) next = Math.min(cap, this.pixelRatio * 1.12);
    if (next === this.pixelRatio) return;
    if (next < this.pixelRatio) this.downshifts++; // a passing slow spell may recover, repeated ones settle
    this.pixelRatio = next;
    this.slowFrames = this.fastFrames = 0;
    this.renderer.setPixelRatio(next);
    this.handleResize();
  }
  private downshifts = 0;

  private readonly handleResize = (): void => {
    const width = Math.max(1, this.container.clientWidth || window.innerWidth);
    const height = Math.max(1, this.container.clientHeight || window.innerHeight);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
    this.post.setSize(width * this.pixelRatio, height * this.pixelRatio);
  };

  private installDebugHook(): void {
    if (import.meta.env.DEV) (window as unknown as { __app: DaNangApp }).__app = this;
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
        this.updateNearPlane();
        this.world?.update(0.001, this.camera);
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
        culler: this.culler.getStats(),
        quality: quality.level,
        pixelRatio: this.pixelRatio,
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
    this.culler.dispose();
    this.gameplay.dispose();
    this.landmarks?.dispose();
    this.world?.dispose();
    this.post.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    delete window.__DANANG__;
  }
}

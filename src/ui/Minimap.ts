import { LANDMARKS, latLonToWorld } from '../core/geo';
import type { WorldDataBundle, WorldQuery } from '../core/types';
import type { MinigameHudState } from '../gameplay/Minigames';

const MAP_MIN_X = -4600;
const MAP_MAX_X = 6800;
const MAP_MIN_Z = -6800;
const MAP_MAX_Z = 4200;
const BASE_RES = 1024;

/**
 * High-DPI Canvas minimap backed by a pre-rendered offscreen OSM map layer
 * (water mask + real beaches/parks/forest/airport + full OSM roads & bridges).
 */
export class Minimap {
  public readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly baseCanvas: HTMLCanvasElement;
  private readonly baseCtx: CanvasRenderingContext2D;
  private wideMode = false;
  private hasData = false;
  private readonly dpr = Math.min(window.devicePixelRatio || 1, 2);
  private readonly cssSize = 176;

  private readonly landmarkPoints: { id: string; name: string; x: number; z: number }[];
  public onToggleZoom?: (wide: boolean) => void;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.canvas.width = this.cssSize * this.dpr;
    this.canvas.height = this.cssSize * this.dpr;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D context unavailable for minimap');
    this.ctx = ctx;

    this.baseCanvas = document.createElement('canvas');
    this.baseCanvas.width = BASE_RES;
    this.baseCanvas.height = BASE_RES;
    const bCtx = this.baseCanvas.getContext('2d');
    if (!bCtx) throw new Error('2D context unavailable for offscreen minimap');
    this.baseCtx = bCtx;

    this.landmarkPoints = LANDMARKS.map((lm) => {
      const [x, z] = latLonToWorld(lm.lat, lm.lon);
      return { id: lm.id, name: lm.name, x, z };
    });

    this.drawPlaceholderBase();
    this.canvas.addEventListener('click', this.handleClick);
  }

  public isWideMode(): boolean {
    return this.wideMode;
  }

  private readonly handleClick = (): void => {
    this.wideMode = !this.wideMode;
    this.onToggleZoom?.(this.wideMode);
  };

  private wxToBase(x: number): number {
    return ((x - MAP_MIN_X) / (MAP_MAX_X - MAP_MIN_X)) * BASE_RES;
  }

  private wzToBase(z: number): number {
    return ((z - MAP_MIN_Z) / (MAP_MAX_Z - MAP_MIN_Z)) * BASE_RES;
  }

  private drawPlaceholderBase(): void {
    this.baseCtx.fillStyle = '#152436';
    this.baseCtx.fillRect(0, 0, BASE_RES, BASE_RES);
  }

  public setMapData(data: WorldDataBundle, world?: WorldQuery): void {
    const c = this.baseCtx;
    c.fillStyle = '#1a2736'; // urban land mass
    c.fillRect(0, 0, BASE_RES, BASE_RES);

    // 1. Sample exact water/sea silhouette via WorldQuery (handles East Sea + Da Nang Bay + Han River seamlessly)
    if (world) {
      const gridN = 200;
      const cell = BASE_RES / gridN;
      c.fillStyle = '#0d4f6e';
      for (let gz = 0; gz < gridN; gz++) {
        const wz = MAP_MIN_Z + ((gz + 0.5) / gridN) * (MAP_MAX_Z - MAP_MIN_Z);
        for (let gx = 0; gx < gridN; gx++) {
          const wx = MAP_MIN_X + ((gx + 0.5) / gridN) * (MAP_MAX_X - MAP_MIN_X);
          if (world.isWater(wx, wz)) {
            c.fillRect(gx * cell, gz * cell, cell + 0.6, cell + 0.6);
          }
        }
      }
    }

    // 2. Render OSM Landuse areas (forest, parks, beaches, airport)
    const landusePalette: Record<string, string> = {
      forest: '#1b4a36',
      park: '#215d41',
      grass: '#23523c',
      beach: '#d9be8c',
      airport: '#334155',
      plaza: '#384659',
      pier: '#64748b',
      commercial: '#253244',
      residential: '#1e2c3d',
    };
    for (const area of data.landuse.areas) {
      if (area.polygon.length < 3) continue;
      const fill = landusePalette[area.kind];
      if (!fill) continue;
      c.beginPath();
      for (let i = 0; i < area.polygon.length; i++) {
        const px = this.wxToBase(area.polygon[i][0]);
        const py = this.wzToBase(area.polygon[i][1]);
        if (i === 0) c.moveTo(px, py);
        else c.lineTo(px, py);
      }
      c.closePath();
      c.fillStyle = fill;
      c.fill();
    }

    // 3. Render OSM Water polygons cleanly on top (sharpens Han River & lakes)
    c.fillStyle = '#116386';
    for (const poly of data.water.polygons) {
      if (poly.outer.length < 3) continue;
      c.beginPath();
      for (let i = 0; i < poly.outer.length; i++) {
        const px = this.wxToBase(poly.outer[i][0]);
        const py = this.wzToBase(poly.outer[i][1]);
        if (i === 0) c.moveTo(px, py);
        else c.lineTo(px, py);
      }
      c.closePath();
      if (poly.holes) {
        for (const hole of poly.holes) {
          for (let i = 0; i < hole.length; i++) {
            const px = this.wxToBase(hole[i][0]);
            const py = this.wzToBase(hole[i][1]);
            if (i === 0) c.moveTo(px, py);
            else c.lineTo(px, py);
          }
          c.closePath();
        }
      }
      c.fill('evenodd');
    }

    // 4. Render OSM Roads (thin streets -> major boulevards -> runways -> golden bridges)
    const drawRoads = (filter: (cls: string, bridge?: boolean) => boolean, color: string, width: number) => {
      c.strokeStyle = color;
      c.lineWidth = width;
      c.lineCap = 'round';
      c.lineJoin = 'round';
      c.beginPath();
      for (const r of data.roads.roads) {
        if (!filter(r.cls, r.bridge) || r.points.length < 2) continue;
        for (let i = 0; i < r.points.length; i++) {
          const px = this.wxToBase(r.points[i][0]);
          const py = this.wzToBase(r.points[i][1]);
          if (i === 0) c.moveTo(px, py);
          else c.lineTo(px, py);
        }
      }
      c.stroke();
    };

    drawRoads((cls, b) => !b && (cls === 'residential' || cls === 'service'), 'rgba(148, 163, 184, 0.34)', 0.9);
    drawRoads((cls, b) => !b && (cls === 'tertiary' || cls === 'secondary'), 'rgba(203, 213, 225, 0.62)', 1.5);
    drawRoads((cls, b) => !b && (cls === 'primary' || cls === 'trunk' || cls === 'motorway'), 'rgba(241, 245, 249, 0.82)', 2.4);
    drawRoads((cls) => cls === 'runway', '#94a3b8', 4.6);
    drawRoads((_cls, b) => Boolean(b), '#fbbf24', 3.4);

    this.hasData = true;
  }

  public update(playerX: number, playerZ: number, heading: number, minigame?: MinigameHudState): void {
    const ctx = this.ctx;
    const size = this.canvas.width;
    ctx.save();
    ctx.clearRect(0, 0, size, size);

    // View radius in meters (City ~2.4km radius vs Wide ~5.2km radius)
    const viewRadius = this.wideMode ? 5200 : 2400;
    const viewSpan = viewRadius * 2;

    const srcX = this.wxToBase(playerX - viewRadius);
    const srcZ = this.wzToBase(playerZ - viewRadius);
    const srcW = (viewSpan / (MAP_MAX_X - MAP_MIN_X)) * BASE_RES;
    const srcH = (viewSpan / (MAP_MAX_Z - MAP_MIN_Z)) * BASE_RES;

    // Background ocean fill in case viewport extends beyond baked map bounds
    ctx.fillStyle = '#0a3a52';
    ctx.fillRect(0, 0, size, size);

    if (this.hasData) {
      ctx.drawImage(this.baseCanvas, srcX, srcZ, srcW, srcH, 0, 0, size, size);
    }

    const toScreen = (wx: number, wz: number): [number, number] => [
      ((wx - (playerX - viewRadius)) / viewSpan) * size,
      ((wz - (playerZ - viewRadius)) / viewSpan) * size,
    ];

    // Subtle distance rings
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1 * this.dpr;
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size * 0.25, 0, Math.PI * 2);
    ctx.stroke();

    // Draw landmark pins
    for (const lm of this.landmarkPoints) {
      const [sx, sy] = toScreen(lm.x, lm.z);
      if (sx < -6 || sx > size + 6 || sy < -6 || sy > size + 6) continue;
      ctx.fillStyle = 'rgba(45, 212, 191, 0.9)';
      ctx.beginPath();
      ctx.arc(sx, sy, 3.0 * this.dpr, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.65)';
      ctx.lineWidth = 1 * this.dpr;
      ctx.stroke();
    }

    // Draw active minigame route & checkpoints
    if (minigame && minigame.activeId && minigame.allWaypointsWorld && minigame.allWaypointsWorld.length > 0) {
      ctx.strokeStyle = 'rgba(251, 191, 36, 0.7)';
      ctx.lineWidth = 1.8 * this.dpr;
      ctx.setLineDash([4 * this.dpr, 3 * this.dpr]);
      ctx.beginPath();
      const [px, py] = toScreen(playerX, playerZ);
      ctx.moveTo(px, py);
      for (const wp of minigame.allWaypointsWorld) {
        if (wp.passed) continue;
        const [wx, wy] = toScreen(wp.x, wp.z);
        ctx.lineTo(wx, wy);
      }
      ctx.stroke();
      ctx.setLineDash([]);

      for (const wp of minigame.allWaypointsWorld) {
        if (wp.passed) continue;
        const [wx, wy] = toScreen(wp.x, wp.z);
        ctx.fillStyle = '#fbbf24';
        ctx.beginPath();
        ctx.arc(wx, wy, 3.5 * this.dpr, 0, Math.PI * 2);
        ctx.fill();
      }

      if (minigame.activeWaypointWorld) {
        const [tx, ty] = toScreen(minigame.activeWaypointWorld.x, minigame.activeWaypointWorld.z);
        ctx.strokeStyle = '#ff6b35';
        ctx.lineWidth = 2.2 * this.dpr;
        ctx.beginPath();
        ctx.arc(tx, ty, 6.2 * this.dpr, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    // Draw player directional arrow centered on minimap
    ctx.save();
    ctx.translate(size / 2, size / 2);
    ctx.rotate(heading); // heading=0 points straight up (North = -Y on screen)
    const r = 7.2 * this.dpr;
    ctx.fillStyle = '#fbbf24';
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 1.6 * this.dpr;
    ctx.beginPath();
    ctx.moveTo(0, -r);
    ctx.lineTo(r * 0.72, r * 0.78);
    ctx.lineTo(0, r * 0.35);
    ctx.lineTo(-r * 0.72, r * 0.78);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    ctx.restore();
  }

  public dispose(): void {
    this.canvas.removeEventListener('click', this.handleClick);
  }
}

import * as THREE from 'three';
import type { BuildingStyle } from '../core/types';

export interface FacadeTextureSet {
  map: THREE.CanvasTexture;
  emissiveMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  tileWidth: number;
  tileHeight: number;
}

export interface ProceduralTextureBank {
  facades: Record<BuildingStyle, FacadeTextureSet>;
  asphalt: THREE.CanvasTexture;
  runway: THREE.CanvasTexture;
  roofTile: THREE.CanvasTexture;
  concrete: THREE.CanvasTexture;
  dispose: () => void;
}

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

function configureTexture(
  canvas: HTMLCanvasElement,
  repeat = true,
  isColor = true
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.anisotropy = 4;
  if (isColor) {
    tex.colorSpace = THREE.SRGBColorSpace;
  }
  tex.needsUpdate = true;
  return tex;
}

function addNoise(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  alpha: number,
  rand: () => number
): void {
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (rand() - 0.5) * 255 * alpha;
    d[i] = Math.max(0, Math.min(255, d[i] + n));
    d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + n));
    d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + n));
  }
  ctx.putImageData(img, 0, 0);
}

/**
 * Vietnamese tube-house / shophouse ("nhà ống") & residential facade texture.
 * Finer architectural scale (8 bays × 6 floors per tile) with soft realistic night window glow.
 */
function createShophouseFacade(seed: number, denseShopfront: boolean): FacadeTextureSet {
  const w = 512;
  const h = 512;
  const rand = seededRand(seed);
  const [albedoC, ctx] = makeCanvas(w, h);
  const [emisC, ectx] = makeCanvas(w, h);
  const [roughC, rctx] = makeCanvas(w, h);

  ctx.fillStyle = '#ece8e0';
  ctx.fillRect(0, 0, w, h);
  ectx.fillStyle = '#000000';
  ectx.fillRect(0, 0, w, h);
  rctx.fillStyle = '#dedede';
  rctx.fillRect(0, 0, w, h);

  const cols = 8;
  const rows = 6;
  const cellW = w / cols;
  const cellH = h / rows;

  for (let c = 0; c < cols; c++) {
    const x = c * cellW;
    ctx.fillStyle = 'rgba(0,0,0,0.07)';
    ctx.fillRect(x, 0, 2, h);
    ctx.fillStyle = `rgba(${rand() > 0.5 ? 255 : 190},${rand() > 0.5 ? 248 : 185},${rand() > 0.5 ? 232 : 175},0.11)`;
    ctx.fillRect(x, 0, cellW, h);
  }

  for (let r = 0; r < rows; r++) {
    const y = r * cellH;
    const isGround = r === rows - 1;

    ctx.fillStyle = 'rgba(255,255,255,0.42)';
    ctx.fillRect(0, y, w, 3);
    ctx.fillStyle = 'rgba(40,35,30,0.16)';
    ctx.fillRect(0, y + 3, w, 2);

    for (let c = 0; c < cols; c++) {
      const cx = c * cellW;
      if (isGround && denseShopfront) {
        const shutterY = y + 20;
        const shutterH = cellH - 22;
        ctx.fillStyle = rand() > 0.45 ? '#35484f' : '#3a3430';
        ctx.fillRect(cx + 6, shutterY, cellW - 12, shutterH);

        if (rand() < 0.48) {
          const glow = ectx.createLinearGradient(0, shutterY, 0, shutterY + shutterH);
          glow.addColorStop(0, '#ffcb7a');
          glow.addColorStop(1, '#7a4b1f');
          ectx.fillStyle = glow;
          ectx.fillRect(cx + 10, shutterY + 6, cellW - 20, shutterH - 10);
          ctx.fillStyle = '#5e4b34';
          ctx.fillRect(cx + 10, shutterY + 6, cellW - 20, shutterH - 10);
        } else {
          ctx.fillStyle = '#8b959a';
          ctx.fillRect(cx + 8, shutterY, cellW - 16, shutterH);
          ctx.fillStyle = 'rgba(0,0,0,0.18)';
          for (let sy = shutterY; sy < shutterY + shutterH; sy += 5) {
            ctx.fillRect(cx + 8, sy, cellW - 16, 1.5);
          }
        }

        const awningColors = ['#b84333', '#23756c', '#1e5c8e', '#c97e24', '#8f3051'];
        ctx.fillStyle = awningColors[Math.floor(rand() * awningColors.length)];
        ctx.fillRect(cx + 3, y + 10, cellW - 6, 12);
        ctx.fillStyle = 'rgba(255,255,255,0.28)';
        for (let sx = cx + 3; sx < cx + cellW - 6; sx += 10) {
          ctx.fillRect(sx, y + 10, 3, 12);
        }
        rctx.fillStyle = '#888888';
        rctx.fillRect(cx + 8, shutterY, cellW - 16, shutterH);
      } else {
        const winW = cellW * 0.48;
        const winH = cellH * 0.5;
        const wx = cx + (cellW - winW) * 0.5;
        const wy = y + 15;

        ctx.fillStyle = '#d4cdc2';
        ctx.fillRect(wx - 2, wy - 2, winW + 4, winH + 4);

        const lit = rand() < (denseShopfront ? 0.30 : 0.25);
        ctx.fillStyle = lit ? '#465f6e' : '#263947';
        ctx.fillRect(wx, wy, winW, winH);
        rctx.fillStyle = '#2d2d2d';
        rctx.fillRect(wx, wy, winW, winH);

        // Mullions
        ctx.fillStyle = '#d8d2c8';
        ctx.fillRect(wx + winW * 0.5 - 1, wy, 2, winH);
        ctx.fillRect(wx, wy + winH * 0.5 - 1, winW, 1.5);

        if (rand() < 0.5) {
          ctx.fillStyle = rand() < 0.65 ? '#2e5d4c' : '#6f4e37';
          ctx.fillRect(wx - 6, wy, 5, winH);
          ctx.fillRect(wx + winW + 1, wy, 5, winH);
        }

        if (rand() < 0.72) {
          const ry = wy + winH - 9;
          ctx.fillStyle = '#efeae2';
          ctx.fillRect(cx + 5, ry, cellW - 10, 2);
          ctx.fillStyle = '#474c52';
          for (let bx = cx + 7; bx < cx + cellW - 7; bx += 6) {
            ctx.fillRect(bx, ry + 2, 1.5, 9);
          }
        }

        if (lit) {
          const warm = rand() < 0.82;
          const intensity = 0.5 + rand() * 0.45;
          const rCol = warm ? Math.round((235 + rand() * 20) * intensity) : Math.round(170 * intensity);
          const gCol = warm ? Math.round((165 + rand() * 42) * intensity) : Math.round(215 * intensity);
          const bCol = warm ? Math.round((85 + rand() * 35) * intensity) : Math.round(245 * intensity);
          ectx.fillStyle = `rgb(${rCol},${gCol},${bCol})`;
          const splitX = wx + winW * 0.5;
          ectx.fillRect(wx + 2, wy + 2, winW * 0.5 - 3, winH * 0.5 - 3);
          if (rand() < 0.78) ectx.fillRect(splitX + 1, wy + 2, winW * 0.5 - 3, winH * 0.5 - 3);
          if (rand() < 0.65) ectx.fillRect(wx + 2, wy + winH * 0.5 + 1, winW - 4, winH * 0.5 - 3);
        }
      }
    }
  }

  addNoise(ctx, w, h, 0.04, rand);

  return {
    map: configureTexture(albedoC, true, true),
    emissiveMap: configureTexture(emisC, true, true),
    roughnessMap: configureTexture(roughC, true, false),
    tileWidth: 26,
    tileHeight: 19.2,
  };
}

/**
 * Refined modern coastal Da Nang hotel / high-rise glass curtain wall facade.
 * Fine architectural grid (12×10 hotels, 14×10 commercial) eliminates blocky checkerboard look at night!
 */
function createGlassFacade(seed: number, isHotel: boolean): FacadeTextureSet {
  const w = 512;
  const h = 512;
  const rand = seededRand(seed);
  const [albedoC, ctx] = makeCanvas(w, h);
  const [emisC, ectx] = makeCanvas(w, h);
  const [roughC, rctx] = makeCanvas(w, h);

  ctx.fillStyle = isHotel ? '#dce6ec' : '#c0cfda';
  ctx.fillRect(0, 0, w, h);
  ectx.fillStyle = '#000000';
  ectx.fillRect(0, 0, w, h);
  rctx.fillStyle = isHotel ? '#585858' : '#353535';
  rctx.fillRect(0, 0, w, h);

  const cols = isHotel ? 12 : 14;
  const rows = isHotel ? 10 : 10;
  const cw = w / cols;
  const ch = h / rows;

  for (let r = 0; r < rows; r++) {
    const y = r * ch;
    const spandrelH = isHotel ? ch * 0.34 : ch * 0.24;
    // Architectural white/silver balcony slabs
    ctx.fillStyle = isHotel ? '#f0f4f7' : '#7a8e9e';
    ctx.fillRect(0, y, w, spandrelH);
    ctx.fillStyle = 'rgba(0,0,0,0.12)';
    ctx.fillRect(0, y + spandrelH - 2, w, 2);
    rctx.fillStyle = isHotel ? '#bcbcbc' : '#686868';
    rctx.fillRect(0, y, w, spandrelH);

    // Occasional horizontal floor accent light band on high-rise offices
    const floorStrip = !isHotel && r % 5 === 0 && rand() < 0.35;

    for (let c = 0; c < cols; c++) {
      const x = c * cw;
      const winY = y + spandrelH;
      const winH = ch - spandrelH;
      const winX = x + 2;
      const winW = cw - 4;

      const skyMix = rand();
      const grad = ctx.createLinearGradient(0, winY, 0, winY + winH);
      if (isHotel) {
        grad.addColorStop(0, skyMix > 0.5 ? '#6d9cb5' : '#53819c');
        grad.addColorStop(1, '#2d4b61');
      } else {
        grad.addColorStop(0, skyMix > 0.5 ? '#75a3bd' : '#4e7590');
        grad.addColorStop(1, '#263e52');
      }
      ctx.fillStyle = grad;
      ctx.fillRect(winX, winY, winW, winH);
      rctx.fillStyle = '#181818';
      rctx.fillRect(winX, winY, winW, winH);

      // Glass diagonal sheen
      ctx.fillStyle = 'rgba(225,246,255,0.15)';
      ctx.fillRect(winX + 1, winY + 1, winW * 0.32, winH - 2);

      // Subtle hotel balcony glass rail + slim vertical mullion
      if (isHotel) {
        ctx.fillStyle = 'rgba(225,240,248,0.48)';
        ctx.fillRect(winX, winY + winH - 6, winW, 1.5);
      }
      ctx.fillStyle = isHotel ? '#dce6eb' : '#546878';
      ctx.fillRect(x, y, 2, ch);

      // Realistic partial-lit room windows (28% hotel, 32% office) with blinds/gradients
      const litChance = floorStrip ? 0.55 : isHotel ? 0.27 : 0.31;
      if (rand() < litChance) {
        const bright = 0.42 + rand() * 0.52;
        const warm = rand() < (isHotel ? 0.78 : 0.48);
        const topC = warm
          ? `rgb(${Math.round(245 * bright)},${Math.round(188 * bright)},${Math.round(108 * bright)})`
          : `rgb(${Math.round(175 * bright)},${Math.round(220 * bright)},${Math.round(248 * bright)})`;
        const botC = warm
          ? `rgb(${Math.round(155 * bright)},${Math.round(102 * bright)},${Math.round(48 * bright)})`
          : `rgb(${Math.round(95 * bright)},${Math.round(145 * bright)},${Math.round(190 * bright)})`;

        const eg = ectx.createLinearGradient(0, winY, 0, winY + winH);
        eg.addColorStop(0, topC);
        eg.addColorStop(1, botC);
        ectx.fillStyle = eg;

        // Slightly inset glass pane so dark mullions stay crisp!
        const curtainW = rand() < 0.35 ? (winW - 4) * (0.45 + rand() * 0.35) : winW - 4;
        const offsetX = rand() < 0.5 ? 2 : winW - 2 - curtainW;
        ectx.fillRect(winX + offsetX, winY + 2, curtainW, winH - 5);
      }
    }
  }

  return {
    map: configureTexture(albedoC, true, true),
    emissiveMap: configureTexture(emisC, true, true),
    roughnessMap: configureTexture(roughC, true, false),
    tileWidth: isHotel ? 34 : 38,
    tileHeight: isHotel ? 31 : 34,
  };
}

function createIndustrialFacade(seed: number): FacadeTextureSet {
  const w = 256;
  const h = 256;
  const rand = seededRand(seed);
  const [albedoC, ctx] = makeCanvas(w, h);
  const [emisC, ectx] = makeCanvas(w, h);
  const [roughC, rctx] = makeCanvas(w, h);

  ctx.fillStyle = '#d0d6db';
  ctx.fillRect(0, 0, w, h);
  ectx.fillStyle = '#000000';
  ectx.fillRect(0, 0, w, h);
  rctx.fillStyle = '#b0b0b0';
  rctx.fillRect(0, 0, w, h);

  for (let x = 0; x < w; x += 6) {
    ctx.fillStyle = x % 12 === 0 ? 'rgba(255,255,255,0.14)' : 'rgba(0,0,0,0.08)';
    ctx.fillRect(x, 0, 3, h);
  }
  ctx.fillStyle = '#9aa1a6';
  ctx.fillRect(0, h * 0.65, w, h * 0.35);

  for (let c = 0; c < 4; c++) {
    const wx = c * 64 + 8;
    ctx.fillStyle = '#384c59';
    ctx.fillRect(wx, 34, 48, 26);
    if (rand() < 0.28) {
      ectx.fillStyle = '#c89b55';
      ectx.fillRect(wx + 3, 37, 42, 20);
    }
  }

  ctx.fillStyle = '#6c767d';
  ctx.fillRect(28, h - 78, 72, 78);
  addNoise(ctx, w, h, 0.04, rand);

  return {
    map: configureTexture(albedoC, true, true),
    emissiveMap: configureTexture(emisC, true, true),
    roughnessMap: configureTexture(roughC, true, false),
    tileWidth: 22,
    tileHeight: 11,
  };
}

function createCivicFacade(seed: number, religious: boolean): FacadeTextureSet {
  const w = 256;
  const h = 256;
  const rand = seededRand(seed);
  const [albedoC, ctx] = makeCanvas(w, h);
  const [emisC, ectx] = makeCanvas(w, h);
  const [roughC, rctx] = makeCanvas(w, h);

  ctx.fillStyle = religious ? '#f2e6d0' : '#eaeced';
  ctx.fillRect(0, 0, w, h);
  ectx.fillStyle = '#000000';
  ectx.fillRect(0, 0, w, h);
  rctx.fillStyle = '#d4d4d4';
  rctx.fillRect(0, 0, w, h);

  ctx.fillStyle = 'rgba(0,0,0,0.08)';
  for (let y = 0; y < h; y += 64) {
    ctx.fillRect(0, y, w, 3);
  }

  const cols = 4;
  const rows = 2;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const cx = c * (w / cols) + w / (cols * 2);
      const wy = r * (h / rows) + 28;
      const winW = 22;
      const winH = 54;
      ctx.fillStyle = religious ? '#5a3a28' : '#324a5e';
      ctx.beginPath();
      ctx.roundRect(cx - winW / 2, wy, winW, winH, [religious ? 11 : 3, religious ? 11 : 3, 0, 0]);
      ctx.fill();
      if (rand() < 0.38) {
        ectx.fillStyle = religious ? '#c89242' : '#d8c08b';
        ectx.beginPath();
        ectx.roundRect(cx - winW / 2 + 2, wy + 2, winW - 4, winH - 4, [
          religious ? 9 : 2,
          religious ? 9 : 2,
          0,
          0,
        ]);
        ectx.fill();
      }
      rctx.fillStyle = '#404040';
      rctx.fillRect(cx - winW / 2, wy, winW, winH);
    }
  }

  addNoise(ctx, w, h, 0.035, rand);

  return {
    map: configureTexture(albedoC, true, true),
    emissiveMap: configureTexture(emisC, true, true),
    roughnessMap: configureTexture(roughC, true, false),
    tileWidth: 18,
    tileHeight: 11,
  };
}

/**
 * Neutral bright sunlit weathered asphalt (multiplied by ROAD_TINT in RoadSystem
 * so roads render as natural slate-gray concrete/asphalt rather than black ink lines!).
 */
function createAsphaltTexture(): THREE.CanvasTexture {
  const w = 256;
  const h = 256;
  const rand = seededRand(4242);
  const [canvas, ctx] = makeCanvas(w, h);

  ctx.fillStyle = '#c8cdd4';
  ctx.fillRect(0, 0, w, h);

  // Subtle tire wear lanes
  ctx.fillStyle = 'rgba(70,76,84,0.16)';
  ctx.fillRect(w * 0.19, 0, w * 0.15, h);
  ctx.fillRect(w * 0.66, 0, w * 0.15, h);

  // Crisp light edge lines
  ctx.fillStyle = 'rgba(255,255,252,0.78)';
  ctx.fillRect(6, 0, 5, h);
  ctx.fillRect(w - 11, 0, 5, h);

  // Subtle dashed center divider
  ctx.fillStyle = 'rgba(255,244,195,0.85)';
  ctx.fillRect(w / 2 - 3, 24, 6, 78);
  ctx.fillRect(w / 2 - 3, 152, 6, 78);

  addNoise(ctx, w, h, 0.075, rand);
  return configureTexture(canvas, true, true);
}

/**
 * Sunlit Da Nang International Airport concrete/asphalt runway texture with bold white markings.
 */
function createRunwayTexture(): THREE.CanvasTexture {
  const w = 256;
  const h = 512;
  const rand = seededRand(8888);
  const [canvas, ctx] = makeCanvas(w, h);

  ctx.fillStyle = '#cfd4da';
  ctx.fillRect(0, 0, w, h);

  // Subtle centerline rubber touchdown wear
  ctx.fillStyle = 'rgba(55,60,68,0.22)';
  ctx.fillRect(w * 0.36, 0, w * 0.28, h);

  // Crisp bright white side stripe lines
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(10, 0, 7, h);
  ctx.fillRect(w - 17, 0, 7, h);

  // Bold white centerline dashes
  for (let y = 26; y < h; y += 128) {
    ctx.fillRect(w / 2 - 7, y, 14, 72);
  }

  // Touchdown bars / piano-key marks
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  for (const bx of [0.14, 0.21, 0.28, 0.67, 0.74, 0.81]) {
    ctx.fillRect(w * bx, 38, 10, 56);
    ctx.fillRect(w * bx, h - 94, 10, 56);
  }

  addNoise(ctx, w, h, 0.055, rand);
  return configureTexture(canvas, true, true);
}

function createRoofTexture(): THREE.CanvasTexture {
  const w = 256;
  const h = 256;
  const rand = seededRand(9001);
  const [canvas, ctx] = makeCanvas(w, h);

  ctx.fillStyle = '#dadada';
  ctx.fillRect(0, 0, w, h);

  for (let x = 0; x < w; x += 8) {
    ctx.fillStyle = x % 16 === 0 ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.08)';
    ctx.fillRect(x, 0, 4, h);
  }

  addNoise(ctx, w, h, 0.055, rand);
  return configureTexture(canvas, true, true);
}

function createConcreteTexture(): THREE.CanvasTexture {
  const w = 256;
  const h = 256;
  const rand = seededRand(31415);
  const [canvas, ctx] = makeCanvas(w, h);
  ctx.fillStyle = '#d4d1ca';
  ctx.fillRect(0, 0, w, h);
  addNoise(ctx, w, h, 0.055, rand);
  return configureTexture(canvas, true, true);
}

export function createProceduralTextureBank(): ProceduralTextureBank {
  const facades: Record<BuildingStyle, FacadeTextureSet> = {
    shophouse: createShophouseFacade(101, true),
    residential: createShophouseFacade(202, false),
    hotel: createGlassFacade(303, true),
    commercial: createGlassFacade(404, false),
    industrial: createIndustrialFacade(505),
    civic: createCivicFacade(606, false),
    religious: createCivicFacade(707, true),
  };

  const asphalt = createAsphaltTexture();
  const runway = createRunwayTexture();
  const roofTile = createRoofTexture();
  const concrete = createConcreteTexture();

  return {
    facades,
    asphalt,
    runway,
    roofTile,
    concrete,
    dispose() {
      Object.values(facades).forEach((f) => {
        f.map.dispose();
        f.emissiveMap.dispose();
        f.roughnessMap.dispose();
      });
      asphalt.dispose();
      runway.dispose();
      roofTile.dispose();
      concrete.dispose();
    },
  };
}

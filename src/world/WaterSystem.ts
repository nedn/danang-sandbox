import * as THREE from 'three';
import type { TerrainMeta, WaterData, WaterPolygon } from '../core/types';
import { pointInRing, type TerrainSystem } from './TerrainSystem';
import type { SkyLightingState } from './SkySystem';

const WATER_VERT = /* glsl */ `
varying vec3 vWorldPos;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const WATER_FRAG = /* glsl */ `
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uSkyZenith;
uniform vec3 uSkyHorizon;
uniform vec3 uFogColor;
uniform float uFogDensity;
uniform float uNightFactor;

uniform sampler2D uHeightTex;
uniform float uMinX;
uniform float uMaxX;
uniform float uMinZ;
uniform float uMaxZ;

varying vec3 vWorldPos;

float hash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

vec3 waveNormal(vec2 p, float t) {
  // Multi-directional rotated ripple layers to eliminate tiling artifacts
  float e = 0.35;
  vec2 p1 = mat2(0.86, -0.50, 0.50, 0.86) * (p * 0.085) + vec2(t * 0.32, -t * 0.14);
  vec2 p2 = mat2(-0.62, -0.78, 0.78, -0.62) * (p * 0.19) + vec2(-t * 0.24, t * 0.29);
  vec2 p3 = p * 0.41 + vec2(t * 0.18, t * 0.34);

  float h0 = vnoise(p1) * 0.52 + vnoise(p2) * 0.30 + vnoise(p3) * 0.18;
  float hx = vnoise(p1 + vec2(e * 0.1, 0.0)) * 0.52 + vnoise(p2 + vec2(e * 0.15, 0.0)) * 0.30 + vnoise(p3 + vec2(e * 0.25, 0.0)) * 0.18;
  float hz = vnoise(p1 + vec2(0.0, e * 0.1)) * 0.52 + vnoise(p2 + vec2(0.0, e * 0.15)) * 0.30 + vnoise(p3 + vec2(0.0, e * 0.25)) * 0.18;

  vec3 n = vec3((h0 - hx) * 1.45, 1.0, (h0 - hz) * 1.45);
  return normalize(n);
}

void main() {
  vec3 viewVec = cameraPosition - vWorldPos;
  float dist = length(viewVec);
  vec3 V = viewVec / max(dist, 0.001);

  // Sample terrain depth from DataTexture (R in 0..1 maps [-30m..+30m])
  vec2 hUV = vec2(
    (vWorldPos.x - uMinX) / max(uMaxX - uMinX, 1.0),
    (vWorldPos.z - uMinZ) / max(uMaxZ - uMinZ, 1.0)
  );
  float terrainH = -16.0;
  if (hUV.x >= 0.0 && hUV.x <= 1.0 && hUV.y >= 0.0 && hUV.y <= 1.0) {
    terrainH = texture2D(uHeightTex, hUV).r * 60.0 - 30.0;
  }
  float depth = max(0.0, -terrainH);

  // Distance fade on high-frequency ripples to avoid shimmer near horizon
  float detailFade = clamp(1.0 - dist / 4800.0, 0.22, 1.0);
  vec3 N = mix(vec3(0.0, 1.0, 0.0), waveNormal(vWorldPos.xz, uTime), detailFade * 0.58);
  N = normalize(N);

  // Fresnel sky reflection
  float ndotv = clamp(dot(N, V), 0.0, 1.0);
  float fresnel = 0.04 + 0.96 * pow(1.0 - ndotv, 4.0);
  fresnel = clamp(fresnel * 0.86, 0.04, 0.90);

  vec3 R = reflect(-V, N);
  float reflGrad = clamp(R.y * 2.2, 0.0, 1.0);
  vec3 skyRefl = mix(uSkyHorizon, uSkyZenith, reflGrad);

  // Tropical East Sea & Han River color transition (shallow aqua -> deep sapphire)
  float shallowT = smoothstep(0.0, 8.5, depth);
  vec3 shallowCol = mix(vec3(0.11, 0.59, 0.62), vec3(0.04, 0.14, 0.21), uNightFactor);
  vec3 deepCol = mix(vec3(0.02, 0.18, 0.36), vec3(0.015, 0.04, 0.11), uNightFactor);
  vec3 waterBody = mix(shallowCol, deepCol, shallowT);

  // Slight jade-teal river tint in the Han River downtown corridor
  float inRiver = smoothstep(1400.0, 450.0, abs(vWorldPos.x - 100.0));
  waterBody = mix(waterBody, mix(vec3(0.04, 0.30, 0.38), vec3(0.02, 0.08, 0.14), uNightFactor), inRiver * 0.45);

  vec3 col = mix(waterBody, skyRefl, fresnel);

  // Sun or Moon specular glint path
  vec3 lightDir = uNightFactor < 0.7 ? normalize(uSunDir) : normalize(vec3(-uSunDir.x, max(0.35, -uSunDir.y), -uSunDir.z));
  vec3 H = normalize(lightDir + V);
  float specTight = pow(max(dot(N, H), 0.0), 220.0) * 1.4;
  float specBroad = pow(max(dot(N, H), 0.0), 26.0) * 0.22;
  vec3 glintCol = uNightFactor < 0.7 ? uSunColor : vec3(0.75, 0.85, 1.0);
  col += glintCol * (specTight + specBroad) * mix(1.0, 0.48, uNightFactor);

  // Subtle shimmering downtown & bridge LED reflection bands on Han River at night
  if (uNightFactor > 0.08 && inRiver > 0.05) {
    float n1 = vnoise(vWorldPos.xz * vec2(0.05, 0.22) + vec2(0.0, uTime * 1.1));
    float rippleShimmer = pow(sin(vWorldPos.z * 0.34 + uTime * 2.4 + n1 * 7.5) * 0.5 + 0.5, 2.4);
    float bridgeGlow1 = exp(-pow(vWorldPos.z / 30.0, 2.0)); // Dragon Bridge crisp ribbon
    float bridgeGlow2 = exp(-pow((vWorldPos.z + 1225.0) / 28.0, 2.0)); // Han Bridge cyan
    float bridgeGlow3 = exp(-pow((vWorldPos.z - 1200.0) / 30.0, 2.0)); // Tran Thi Ly gold
    float bankGlow = smoothstep(80.0, 310.0, abs(vWorldPos.x)) * exp(-pow(vWorldPos.z / 2600.0, 2.0)) * 0.12;
    vec3 cityRefl = vec3(1.0, 0.56, 0.18) * bridgeGlow1 * 0.30
      + vec3(0.22, 0.78, 1.0) * bridgeGlow2 * 0.26
      + vec3(1.0, 0.74, 0.30) * bridgeGlow3 * 0.24
      + vec3(1.0, 0.72, 0.42) * bankGlow;
    col += cityRefl * (0.25 + 0.85 * rippleShimmer) * uNightFactor * inRiver;
  }

  // Animated shoreline breaking surf foam near My Khe Beach & riverbanks
  if (terrainH > -2.4 && terrainH < 0.45) {
    float foamNoise = vnoise(vWorldPos.xz * 0.16 + vec2(uTime * 0.45, -uTime * 0.3));
    float wavePulse = sin(terrainH * 5.2 - uTime * 2.6 + foamNoise * 3.8) * 0.5 + 0.5;
    float shoreBand = smoothstep(-2.4, -0.15, terrainH) * (1.0 - smoothstep(0.05, 0.42, terrainH));
    float edgeLine = smoothstep(-0.55, 0.0, terrainH);
    float foam = clamp((edgeLine * 0.85 + shoreBand * wavePulse * 0.68) * (0.55 + 0.45 * foamNoise), 0.0, 0.92);
    vec3 foamCol = mix(vec3(0.95, 0.98, 1.0), vec3(0.24, 0.34, 0.48), uNightFactor);
    col = mix(col, foamCol, foam * 0.78);
  }

  // Exponential atmospheric horizon fog + smooth edge fade so ocean never shows a square seam
  float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * dist * dist);
  float horizonFade = smoothstep(11000.0, 22000.0, dist);
  col = mix(col, uFogColor, clamp(max(fogFactor, horizonFade), 0.0, 1.0));

  gl_FragColor = vec4(col, 0.95);
}
`;

interface IndexedPoly {
  poly: WaterPolygon;
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

export class WaterSystem {
  readonly mesh: THREE.Mesh;
  private readonly uniforms: Record<string, THREE.IUniform>;
  private readonly elevatedLakesGroup: THREE.Group;
  private readonly waterPolys: IndexedPoly[];
  private readonly terrain: TerrainSystem;
  private readonly meta: TerrainMeta;
  private elapsed = 0;

  constructor(
    scene: THREE.Scene,
    terrain: TerrainSystem,
    waterData: WaterData,
    skyState: SkyLightingState
  ) {
    this.terrain = terrain;
    this.meta = terrain.meta;

    // Pre-index water polygons for fast isWater(x, z) checks
    this.waterPolys = waterData.polygons
      .filter((p) => p.outer.length >= 3)
      .map((poly) => {
        let x0 = Infinity;
        let x1 = -Infinity;
        let z0 = Infinity;
        let z1 = -Infinity;
        for (const [px, pz] of poly.outer) {
          if (px < x0) x0 = px;
          if (px > x1) x1 = px;
          if (pz < z0) z0 = pz;
          if (pz > z1) z1 = pz;
        }
        return { poly, x0, x1, z0, z1 };
      });

    this.uniforms = {
      uTime: { value: 0 },
      uSunDir: { value: skyState.sunDir.clone() },
      uSunColor: { value: skyState.sunColor.clone() },
      uSkyZenith: { value: skyState.zenithColor.clone() },
      uSkyHorizon: { value: skyState.horizonColor.clone() },
      uFogColor: { value: skyState.fogColor.clone() },
      uFogDensity: { value: 0.00014 },
      uNightFactor: { value: skyState.nightFactor },
      uHeightTex: { value: terrain.heightTexture },
      uMinX: { value: this.meta.minX },
      uMaxX: { value: this.meta.maxX },
      uMinZ: { value: this.meta.minZ },
      uMaxZ: { value: this.meta.maxZ },
    };

    const oceanGeo = new THREE.PlaneGeometry(88000, 88000, 1, 1);
    oceanGeo.rotateX(-Math.PI / 2);

    const waterMat = new THREE.ShaderMaterial({
      vertexShader: WATER_VERT,
      fragmentShader: WATER_FRAG,
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
    });

    this.mesh = new THREE.Mesh(oceanGeo, waterMat);
    this.mesh.position.y = 0;
    this.mesh.renderOrder = 2;
    this.mesh.name = 'DaNangWater';
    scene.add(this.mesh);

    // Render any elevated inland lakes/ponds sitting strictly above y = 0.25m
    this.elevatedLakesGroup = new THREE.Group();
    this.elevatedLakesGroup.name = 'ElevatedLakes';
    this.buildElevatedLakes(waterData);
    scene.add(this.elevatedLakesGroup);
  }

  private buildElevatedLakes(waterData: WaterData): void {
    const lakeMat = new THREE.MeshStandardMaterial({
      color: '#1b6d7c',
      roughness: 0.16,
      metalness: 0.22,
      transparent: true,
      opacity: 0.88,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });

    for (const wp of waterData.polygons) {
      if (wp.kind !== 'lake' && wp.kind !== 'canal' && wp.kind !== 'basin') continue;
      if (wp.outer.length < 3) continue;

      let cx = 0;
      let cz = 0;
      let minH = Infinity;
      for (const [px, pz] of wp.outer) {
        cx += px;
        cz += pz;
        const h = this.terrain.getTerrainHeight(px, pz);
        if (h < minH) minH = h;
      }
      cx /= wp.outer.length;
      cz /= wp.outer.length;
      const ch = this.terrain.getTerrainHeight(cx, cz);

      // Only add explicit raised mesh if inland lake center sits strictly above sea level
      // (carved lakes at <= 0.45m already get filled cleanly by the animated y=0 water shader!)
      if (ch <= 0.45 || minH <= -0.2) continue;
      const lakeY = Math.max(0.25, Math.min(ch, minH + 0.6) + 0.18);

      const shape = new THREE.Shape();
      shape.moveTo(wp.outer[0][0], -wp.outer[0][1]);
      for (let i = 1; i < wp.outer.length; i++) {
        shape.lineTo(wp.outer[i][0], -wp.outer[i][1]);
      }
      shape.closePath();

      if (wp.holes) {
        for (const hole of wp.holes) {
          if (hole.length < 3) continue;
          const hp = new THREE.Path();
          hp.moveTo(hole[0][0], -hole[0][1]);
          for (let i = 1; i < hole.length; i++) {
            hp.lineTo(hole[i][0], -hole[i][1]);
          }
          hp.closePath();
          shape.holes.push(hp);
        }
      }

      const geo = new THREE.ShapeGeometry(shape);
      geo.rotateX(-Math.PI / 2);
      const m = new THREE.Mesh(geo, lakeMat);
      m.position.y = lakeY;
      this.elevatedLakesGroup.add(m);
    }
  }

  isWater(x: number, z: number): boolean {
    const h = this.terrain.getTerrainHeight(x, z);
    if (h <= -0.15) return true;
    // Far outside DEM east/north is East Sea
    if (x > this.meta.maxX || z < this.meta.minZ) return true;

    for (const bp of this.waterPolys) {
      if (x < bp.x0 || x > bp.x1 || z < bp.z0 || z > bp.z1) continue;
      if (!pointInRing(x, z, bp.poly.outer)) continue;
      let inHole = false;
      if (bp.poly.holes) {
        for (const hole of bp.poly.holes) {
          if (pointInRing(x, z, hole)) {
            inHole = true;
            break;
          }
        }
      }
      if (!inHole && h <= 1.8) {
        return true;
      }
    }
    return false;
  }

  update(dt: number, skyState: SkyLightingState, fogDensity: number): void {
    this.elapsed += dt;
    this.uniforms.uTime.value = this.elapsed;
    this.uniforms.uSunDir.value.copy(skyState.sunDir);
    this.uniforms.uSunColor.value.copy(skyState.sunColor);
    this.uniforms.uSkyZenith.value.copy(skyState.zenithColor);
    this.uniforms.uSkyHorizon.value.copy(skyState.horizonColor);
    this.uniforms.uFogColor.value.copy(skyState.fogColor);
    this.uniforms.uFogDensity.value = fogDensity;
    this.uniforms.uNightFactor.value = skyState.nightFactor;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.elevatedLakesGroup.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
      }
    });
  }
}

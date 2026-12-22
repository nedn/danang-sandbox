import * as THREE from 'three';

/**
 * Global shader upgrades applied to every built-in Three.js material:
 *  - exponential height fog with forward sun scattering (replaces flat FogExp2)
 *  - 3-cascade sun shadows blended inside a single directional light evaluation
 *  - slow drifting cloud shadows over the whole landscape
 *
 * Plain objects are shared *by reference* through UniformsUtils.clone(), so mutating the
 * values below updates every compiled material without touching them one by one.
 */
export const sharedUniforms = {
  uFogSunDir: { value: { x: 0, y: 1, z: 0 } },
  uFogSunCol: { value: { x: 0, y: 0, z: 0 } },
  /** x: density per metre, y: inverse scale height, z: time, w: cloud shadow strength */
  uFogParams: { value: { x: 0.00012, y: 0.0016, z: 0, w: 0.5 } },
  /** Lattice values for dnNoise(): one filtered fetch replaces four hashes */
  uNoiseTex: { value: buildNoiseLattice() },
};

function buildNoiseLattice(): THREE.DataTexture {
  const N = 256;
  const d = new Uint8Array(N * N);
  const fract = (v: number) => v - Math.floor(v);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    let a = fract(x * 0.1031), b = fract(y * 0.1031), c = a;
    const k = a * (b + 33.33) + b * (c + 33.33) + c * (a + 33.33);
    a += k;
    b += k;
    c += k;
    d[y * N + x] = Math.round(fract((a + b) * c) * 255);
  }
  const t = new THREE.DataTexture(d, N, N, THREE.RedFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.unpackAlignment = 1;
  t.needsUpdate = true;
  return t;
}

/** The terrain already sits near the 16 samplers WebGL guarantees, so only roomier GPUs take the textured path */
export function enableNoiseTexture(renderer: THREE.WebGLRenderer): void {
  if (renderer.capabilities.maxTextures <= 16) return;
  const C = THREE.ShaderChunk as unknown as Record<string, string>;
  if (!C.common.includes(NOISE_DEFINE)) C.common = `${NOISE_DEFINE}\n${C.common}`;
}
const NOISE_DEFINE = '#define DN_NOISE_TEX';

export const FOG_GLSL = /* glsl */ `
  uniform vec3 uFogSunDir;
  uniform vec3 uFogSunCol;
  uniform vec4 uFogParams;
  float dnFogAmount(vec3 d) {
    float L = length(d);
    float k = d.y / max(L, 1e-3) * uFogParams.y;
    float kl = k * L;
    float path = abs(kl) < 1e-3 ? L : (1.0 - exp(-kl)) / k;
    float od = uFogParams.x * exp(-max(cameraPosition.y, 0.0) * uFogParams.y) * path;
    return 1.0 - exp(-max(od, 0.0));
  }
  vec3 dnFogColor(vec3 rd, vec3 base) {
    float c = max(dot(rd, uFogSunDir), 0.0);
    return base + uFogSunCol * (pow(c, 5.0) * 0.55 + pow(c, 48.0) * 0.9);
  }
  float dnCloudShadow(vec2 p) {
    p = p * 0.00085 + uFogParams.z * vec2(0.0045, 0.0021);
    float n = sin(p.x * 1.7 + sin(p.y * 2.3)) + sin(p.y * 1.9 + sin(p.x * 1.3 + 2.0)) * 0.9
            + sin((p.x + p.y) * 4.1 + 1.3) * 0.45 + sin(p.x * 7.3 - p.y * 5.9) * 0.28;
    return 1.0 - uFogParams.w * smoothstep(0.35, 1.7, n);
  }
`;

let installed = false;

/**
 * One transmissive material anywhere in view makes Three.js draw every opaque object a second time into a
 * refraction buffer (a scooter headlamp lens used to double the whole frame). Such glass is alpha-blended instead.
 */
function disableTransmissionPass(): void {
  Object.defineProperty(THREE.MeshPhysicalMaterial.prototype, 'transmission', {
    configurable: true,
    get: () => 0,
    set(this: THREE.MeshPhysicalMaterial, v: number) {
      if (!(v > 0)) return;
      queueMicrotask(() => {
        if (this.transparent) return;
        this.transparent = true;
        this.opacity = Math.min(this.opacity, 1 - 0.75 * v);
        this.needsUpdate = true;
      });
    },
  });
}

export function installShaderPatches(): void {
  if (installed) return;
  installed = true;
  disableTransmissionPass();

  const libs = THREE.ShaderLib as unknown as Record<string, { uniforms: Record<string, THREE.IUniform> }>;
  for (const key of Object.keys(libs)) Object.assign(libs[key].uniforms, sharedUniforms);

  const C = THREE.ShaderChunk as unknown as Record<string, string>;

  C.fog_pars_vertex = /* glsl */ `
#ifdef USE_FOG
  varying vec3 vFogWorld;
#endif`;
  // mvPosition is camera-relative; rotating it back by the view matrix gives the world-space offset
  C.fog_vertex = /* glsl */ `
#ifdef USE_FOG
  vFogWorld = transpose(mat3(viewMatrix)) * mvPosition.xyz;
#endif`;
  C.fog_pars_fragment = /* glsl */ `
#ifdef USE_FOG
  uniform vec3 fogColor;
  varying vec3 vFogWorld;
  ${FOG_GLSL}
#endif`;
  C.fog_fragment = /* glsl */ `
#ifdef USE_FOG
  gl_FragColor.rgb = mix(gl_FragColor.rgb, dnFogColor(normalize(vFogWorld), fogColor), dnFogAmount(vFogWorld));
#endif`;

  C.shadowmap_pars_fragment += /* glsl */ `
#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
  float dnEdge(vec4 c) {
    vec2 e = abs(c.xy / c.w - 0.5) * 2.0;
    return 1.0 - smoothstep(0.86, 0.98, max(e.x, e.y));
  }
  #define DN_CASCADE(i) getShadow(directionalShadowMap[i], directionalLightShadows[i].shadowMapSize, directionalLightShadows[i].shadowIntensity, directionalLightShadows[i].shadowBias, directionalLightShadows[i].shadowRadius, vDirectionalShadowCoord[i])
  float dnSunShadow() {
    float w0 = dnEdge(vDirectionalShadowCoord[0]);
    float s = 1.0;
    #if NUM_DIR_LIGHT_SHADOWS > 2
      if (w0 < 1.0) {
        float w1 = dnEdge(vDirectionalShadowCoord[1]);
        if (w1 < 1.0) {
          float w2 = dnEdge(vDirectionalShadowCoord[2]);
          s = w2 > 0.0 ? mix(1.0, DN_CASCADE(2), w2) : 1.0;
        }
        if (w1 > 0.0) s = mix(s, DN_CASCADE(1), w1);
      }
    #elif NUM_DIR_LIGHT_SHADOWS > 1
      if (w0 < 1.0) {
        float w1 = dnEdge(vDirectionalShadowCoord[1]);
        if (w1 > 0.0) s = mix(s, DN_CASCADE(1), w1);
      }
    #endif
    if (w0 > 0.0) s = mix(s, DN_CASCADE(0), w0);
    return s;
  }
#endif`;

  // Light 0 is the sun; the remaining directional lights exist purely to own cascade shadow maps.
  const src = C.lights_fragment_begin;
  const start = src.indexOf('#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )');
  const end = src.indexOf('#if ( NUM_RECT_AREA_LIGHTS > 0 )');
  if (start < 0 || end < 0) throw new Error('Unexpected Three.js lights_fragment_begin layout');
  C.lights_fragment_begin =
    src.slice(0, start) +
    /* glsl */ `
#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )
  getDirectionalLightInfo( directionalLights[ 0 ], directLight );
  #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
    directLight.color *= receiveShadow ? dnSunShadow() : 1.0;
  #endif
  #ifdef USE_FOG
    directLight.color *= dnCloudShadow(vFogWorld.xz + cameraPosition.xz);
  #endif
  RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
#endif
` +
    src.slice(end);
}

/** GLSL value noise helpers shared by surface shaders (stable hash, no trig banding) */
export const NOISE_GLSL = /* glsl */ `
float dnHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
#ifdef DN_NOISE_TEX
uniform sampler2D uNoiseTex;
float dnNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  return textureLod(uNoiseTex, (i + f * f * (3.0 - 2.0 * f) + 0.5) / 256.0, 0.0).r;
}
#else
float dnNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(dnHash(i), dnHash(i + vec2(1, 0)), f.x), mix(dnHash(i + vec2(0, 1)), dnHash(i + vec2(1, 1)), f.x), f.y);
}
#endif
float dnFbm(vec2 p) {
  return dnNoise(p) * 0.5 + dnNoise(p * 2.03 + 17.1) * 0.27 + dnNoise(p * 4.1 + 5.3) * 0.15 + dnNoise(p * 8.3) * 0.08;
}
`;

import * as THREE from 'three';

export interface SkyLightingState {
  sunDir: THREE.Vector3;
  zenithColor: THREE.Color;
  horizonColor: THREE.Color;
  fogColor: THREE.Color;
  sunColor: THREE.Color;
  nightFactor: number;
  timeOfDay: number;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function mixColor(out: THREE.Color, a: THREE.Color, b: THREE.Color, t: number): THREE.Color {
  return out.copy(a).lerp(b, clamp01(t));
}

const SKY_VERT = /* glsl */ `
varying vec3 vWorldDir;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldDir = normalize(position);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const SKY_FRAG = /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uZenithColor;
uniform vec3 uHorizonColor;
uniform vec3 uGroundColor;
uniform vec3 uSunColor;
uniform float uNightFactor;
uniform float uTime;

varying vec3 vWorldDir;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * noise2(p);
    p *= 2.04;
    a *= 0.5;
  }
  return v;
}

void main() {
  vec3 dir = normalize(vWorldDir);
  float elev = clamp(dir.y, -1.0, 1.0);

  // Sky gradient with coastal atmospheric scattering near horizon
  float horizonT = pow(1.0 - max(elev, 0.0), 3.1);
  vec3 col = mix(uZenithColor, uHorizonColor, horizonT);

  // Subtle below-horizon blend
  if (elev < 0.0) {
    col = mix(uHorizonColor, uGroundColor, clamp(-elev * 5.0, 0.0, 1.0));
  }

  // Sun disk & warm Mie forward scatter glow
  float sunCos = max(dot(dir, normalize(uSunDir)), 0.0);
  float dayVis = smoothstep(-0.12, 0.10, uSunDir.y);
  float mieGlow = pow(sunCos, 9.0) * 0.42 * dayVis;
  float sunCore = smoothstep(0.9990, 0.99965, sunCos) * 2.4 * dayVis;
  float sunHalo = pow(sunCos, 160.0) * 0.9 * dayVis;
  col += uSunColor * (mieGlow + sunHalo + sunCore);

  // Subtle Moon disk at night
  vec3 moonDir = -normalize(uSunDir);
  float moonCos = max(dot(dir, moonDir), 0.0);
  float moonVis = smoothstep(-0.05, 0.18, moonDir.y) * uNightFactor;
  float moonDisc = smoothstep(0.9992, 0.9995, moonCos) * 1.15 * moonVis;
  float moonGlow = pow(moonCos, 38.0) * 0.22 * moonVis;
  col += vec3(0.76, 0.85, 1.0) * (moonDisc + moonGlow);

  // Procedural drifting tropical clouds
  if (elev > 0.03) {
    vec2 cloudUV = dir.xz / (elev + 0.22) * 1.55 + vec2(uTime * 0.008, uTime * 0.003);
    float c1 = fbm(cloudUV);
    float c2 = fbm(cloudUV * 2.2 - vec2(uTime * 0.004, 0.0));
    float cloudMask = smoothstep(0.49, 0.78, c1 * 0.72 + c2 * 0.35);
    cloudMask *= smoothstep(0.03, 0.19, elev);

    vec3 cloudDay = mix(vec3(0.92, 0.95, 0.99), uSunColor, pow(sunCos, 3.0) * 0.45);
    vec3 cloudNight = vec3(0.10, 0.14, 0.23);
    vec3 cloudCol = mix(cloudDay, cloudNight, uNightFactor);
    col = mix(col, cloudCol, cloudMask * mix(0.62, 0.28, uNightFactor));
  }

  // Refined twinkling starfield at night (subtle clear tropical sky, not snowy)
  if (uNightFactor > 0.05 && elev > 0.03) {
    vec2 starUV = floor((dir.xz / (elev + 0.18)) * 185.0);
    float s = hash21(starUV);
    if (s > 0.9972) {
      float twinkle = 0.65 + 0.35 * sin(uTime * 2.2 + s * 220.0);
      float bright = smoothstep(0.9972, 0.9999, s) * twinkle * uNightFactor * smoothstep(0.03, 0.25, elev);
      col += vec3(0.84, 0.91, 1.0) * bright * 0.95;
    }
  }

  gl_FragColor = vec4(col, 1.0);
}
`;

// Color keyframe anchors
const COL_DAY_ZENITH = new THREE.Color('#2572c4');
const COL_DAY_HORIZON = new THREE.Color('#a8d6f0');
const COL_DAY_SUN = new THREE.Color('#fff5e0');
const COL_DAY_FOG = new THREE.Color('#b6daf0');

const COL_GOLDEN_ZENITH = new THREE.Color('#385788');
const COL_GOLDEN_HORIZON = new THREE.Color('#f7a467');
const COL_GOLDEN_SUN = new THREE.Color('#ffb566');
const COL_GOLDEN_FOG = new THREE.Color('#e6aa82');

const COL_TWILIGHT_ZENITH = new THREE.Color('#1d2754');
const COL_TWILIGHT_HORIZON = new THREE.Color('#b65b6c');
const COL_TWILIGHT_FOG = new THREE.Color('#5a4668');

const COL_NIGHT_ZENITH = new THREE.Color('#0c1a3d');
const COL_NIGHT_HORIZON = new THREE.Color('#1c305e');
const COL_NIGHT_SUN = new THREE.Color('#9cb8f0');
const COL_NIGHT_FOG = new THREE.Color('#122246');

export class SkySystem {
  readonly skyMesh: THREE.Mesh;
  readonly sunLight: THREE.DirectionalLight;
  readonly hemiLight: THREE.HemisphereLight;
  readonly ambientLight: THREE.AmbientLight;
  readonly fog: THREE.FogExp2;

  private readonly uniforms: Record<string, THREE.IUniform>;
  private readonly scene: THREE.Scene;
  private timeOfDay = 16.2; // crisp warm golden afternoon opening light
  private elapsed = 0;

  readonly state: SkyLightingState = {
    sunDir: new THREE.Vector3(0.6, 0.5, 0.2).normalize(),
    zenithColor: COL_DAY_ZENITH.clone(),
    horizonColor: COL_DAY_HORIZON.clone(),
    fogColor: COL_DAY_FOG.clone(),
    sunColor: COL_DAY_SUN.clone(),
    nightFactor: 0,
    timeOfDay: 16.2,
  };

  private readonly tmpA = new THREE.Color();
  private readonly tmpB = new THREE.Color();

  constructor(scene: THREE.Scene) {
    this.scene = scene;

    this.uniforms = {
      uSunDir: { value: this.state.sunDir.clone() },
      uZenithColor: { value: this.state.zenithColor.clone() },
      uHorizonColor: { value: this.state.horizonColor.clone() },
      uGroundColor: { value: new THREE.Color('#0b2c4a') },
      uSunColor: { value: this.state.sunColor.clone() },
      uNightFactor: { value: 0 },
      uTime: { value: 0 },
    };

    const skyGeo = new THREE.SphereGeometry(48000, 32, 20);
    const skyMat = new THREE.ShaderMaterial({
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      uniforms: this.uniforms,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    this.skyMesh = new THREE.Mesh(skyGeo, skyMat);
    this.skyMesh.frustumCulled = false;
    this.skyMesh.renderOrder = -100;
    scene.add(this.skyMesh);

    this.fog = new THREE.FogExp2(COL_DAY_FOG.getHex(), 0.00014);
    scene.fog = this.fog;

    // Main Sun/Moon shadow-casting light
    this.sunLight = new THREE.DirectionalLight('#fff5e0', 2.4);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 10;
    this.sunLight.shadow.camera.far = 1600;
    const d = 320;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0006;
    this.sunLight.shadow.normalBias = 0.04;
    scene.add(this.sunLight);
    scene.add(this.sunLight.target);

    this.hemiLight = new THREE.HemisphereLight('#90c8f5', '#615d4d', 0.9);
    scene.add(this.hemiLight);

    this.ambientLight = new THREE.AmbientLight('#b5cde0', 0.25);
    scene.add(this.ambientLight);

    this.applyTimeLighting();
  }

  getTimeOfDay(): number {
    return this.timeOfDay;
  }

  setTimeOfDay(hours: number): void {
    this.timeOfDay = ((hours % 24) + 24) % 24;
    this.state.timeOfDay = this.timeOfDay;
    this.applyTimeLighting();
  }

  getNightFactor(): number {
    return this.state.nightFactor;
  }

  private applyTimeLighting(): void {
    const h = this.timeOfDay;

    // Solar angle: 06:00 East (+X), 12:00 Overhead (slightly South at 16°N), 18:00 West (-X)
    const sunAngle = ((h - 6) / 12) * Math.PI;
    const sx = Math.cos(sunAngle); // +1 morning (east), -1 evening (west)
    const sy = Math.sin(sunAngle); // +1 noon, -1 midnight
    const sz = 0.26; // tropical slight south tilt
    this.state.sunDir.set(sx, sy, sz).normalize();

    // Smooth night factor: 0 daytime (06:45..17:15), 1 full night (19:00..05:00)
    const dusk = smoothstep(17.1, 19.0, h);
    const dawn = 1.0 - smoothstep(5.0, 6.8, h);
    const night = h >= 12 ? dusk : dawn;
    this.state.nightFactor = night;

    // Golden hour warmth near sunrise/sunset
    const goldenMorning = Math.exp(-Math.pow((h - 6.1) / 1.15, 2));
    const goldenEvening = Math.exp(-Math.pow((h - 17.5) / 1.15, 2));
    const golden = clamp01(goldenMorning + goldenEvening);

    const twilightMorning = Math.exp(-Math.pow((h - 5.3) / 0.8, 2));
    const twilightEvening = Math.exp(-Math.pow((h - 18.45) / 0.8, 2));
    const twilight = clamp01(twilightMorning + twilightEvening);

    // Blend zenith
    mixColor(this.tmpA, COL_DAY_ZENITH, COL_GOLDEN_ZENITH, golden);
    mixColor(this.tmpB, this.tmpA, COL_TWILIGHT_ZENITH, twilight);
    mixColor(this.state.zenithColor, this.tmpB, COL_NIGHT_ZENITH, night * 0.96);

    // Blend horizon
    mixColor(this.tmpA, COL_DAY_HORIZON, COL_GOLDEN_HORIZON, golden);
    mixColor(this.tmpB, this.tmpA, COL_TWILIGHT_HORIZON, twilight * 0.85);
    mixColor(this.state.horizonColor, this.tmpB, COL_NIGHT_HORIZON, night);

    // Blend fog
    mixColor(this.tmpA, COL_DAY_FOG, COL_GOLDEN_FOG, golden * 0.85);
    mixColor(this.tmpB, this.tmpA, COL_TWILIGHT_FOG, twilight * 0.75);
    mixColor(this.state.fogColor, this.tmpB, COL_NIGHT_FOG, night);

    // Sun color
    mixColor(this.tmpA, COL_DAY_SUN, COL_GOLDEN_SUN, golden);
    mixColor(this.state.sunColor, this.tmpA, COL_NIGHT_SUN, night);

    this.fog.color.copy(this.state.fogColor);
    this.fog.density = THREE.MathUtils.lerp(0.000145, 0.000185, golden) * (1 - night) + 0.000175 * night;
    this.scene.background = this.state.fogColor;

    // Update sky uniforms
    this.uniforms.uSunDir.value.copy(this.state.sunDir);
    this.uniforms.uZenithColor.value.copy(this.state.zenithColor);
    this.uniforms.uHorizonColor.value.copy(this.state.horizonColor);
    this.uniforms.uSunColor.value.copy(this.state.sunColor);
    this.uniforms.uNightFactor.value = night;
    this.uniforms.uGroundColor.value.set(night > 0.5 ? '#070f21' : '#0f3654');

    // Sun / moon directional light intensity
    const sunElev = Math.max(0, sy);
    if (night < 0.7) {
      this.sunLight.color.copy(this.state.sunColor);
      this.sunLight.intensity = THREE.MathUtils.lerp(0.35, 2.55, Math.pow(sunElev, 0.55)) * (1 - night * 0.75);
    } else {
      // Soft cool indigo moonlight from opposite direction
      this.sunLight.color.set('#96b6f2');
      this.sunLight.intensity = 0.72 * night;
    }

    this.hemiLight.color.copy(this.state.horizonColor).lerp(new THREE.Color('#c8e4ff'), 0.35 * (1 - night)).lerp(new THREE.Color('#4a6da8'), night * 0.45);
    this.hemiLight.groundColor.set(night > 0.5 ? '#202b46' : '#5e5b4e');
    this.hemiLight.intensity = THREE.MathUtils.lerp(0.95, 0.58, night);
    this.ambientLight.intensity = THREE.MathUtils.lerp(0.28, 0.32, night);
  }

  update(dt: number, cameraPos: THREE.Vector3): void {
    this.elapsed += dt;
    this.uniforms.uTime.value = this.elapsed;

    // Keep sky dome centered on camera
    this.skyMesh.position.set(cameraPos.x, 0, cameraPos.z);

    // Position directional shadow camera snapped near cameraPos to avoid shimmering
    const snap = 16;
    const tx = Math.round(cameraPos.x / snap) * snap;
    const tz = Math.round(cameraPos.z / snap) * snap;
    const lightDir =
      this.state.nightFactor < 0.7
        ? this.state.sunDir
        : new THREE.Vector3(-this.state.sunDir.x, Math.max(0.42, -this.state.sunDir.y), -this.state.sunDir.z).normalize();

    this.sunLight.target.position.set(tx, 0, tz);
    this.sunLight.position.set(
      tx + lightDir.x * 650,
      Math.max(110, lightDir.y * 650),
      tz + lightDir.z * 650
    );
    this.sunLight.target.updateMatrixWorld();
  }

  dispose(): void {
    this.skyMesh.geometry.dispose();
    (this.skyMesh.material as THREE.Material).dispose();
  }
}

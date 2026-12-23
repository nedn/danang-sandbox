import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { WorldQuery } from '../core/types';
import { buildDragon } from './dragonSculpture';
import { solidBox } from './solids';
import {
  buildBridgeDeck,
  crease,
  detailLod,
  detailPart,
  floodlit,
  getGlowSpriteTexture,
  sampleColorPalette,
} from './landmarkUtils';

const BRIDGE_X1 = -337;
const BRIDGE_Z1 = -1;
const BRIDGE_X2 = 340;
const BRIDGE_Z2 = -24;
const BRIDGE_DX = BRIDGE_X2 - BRIDGE_X1;
const BRIDGE_DZ = BRIDGE_Z2 - BRIDGE_Z1;
const BRIDGE_LENGTH = Math.hypot(BRIDGE_DX, BRIDGE_DZ);
const BRIDGE_WIDTH = 37.5;
const PEAK_DECK_Y = 15.0;

// Iconic Cầu Rồng night LED palette: gold -> crimson -> turquoise -> sapphire -> gold
const LED_PALETTE = [
  new THREE.Color(0xffbf2e),
  new THREE.Color(0xff3048),
  new THREE.Color(0x1ce8c8),
  new THREE.Color(0x2d78ff),
];

interface Particle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
  size: number;
  grow: number;
  kind: 'fire' | 'smoke' | 'water';
}

interface DragonGoldUniforms {
  uDragonTime: { value: number };
  uDragonNight: { value: number };
  uDragonLedA: { value: THREE.Color };
  uDragonLedB: { value: THREE.Color };
  uDragonFire: { value: number };
}

/**
 * Cầu Rồng (Dragon Bridge): six-lane deck with the golden steel dragon rising through its median,
 * LED floodlighting that travels along the body at night, and the fire and water show at the mouth.
 */
export class DragonBridge {
  readonly group = new THREE.Group();
  readonly centerX: number;
  readonly centerZ: number;
  /** Only the static deck & piers should be considered by mergeStaticMeshes */
  readonly staticMergeRoot: THREE.Group;

  private readonly railingGlowMeshes: THREE.Mesh[];
  private readonly dragonUniforms: DragonGoldUniforms = {
    uDragonTime: { value: 0 },
    uDragonNight: { value: 0 },
    uDragonLedA: { value: new THREE.Color(0xffbf2e) },
    uDragonLedB: { value: new THREE.Color(0x1ce8c8) },
    uDragonFire: { value: 0 },
  };
  private readonly goldMat: THREE.MeshStandardMaterial;

  // Fire & Water Show state 
  private readonly mouthLocalPos = new THREE.Vector3(314, 44.0, 0);
  private readonly mouthLight: THREE.PointLight;
  private showActive = false;
  private showElapsed = 0;
  private autoShowCooldown = 14;
  private readonly showDuration = 22;

  private readonly maxFire = 280;
  private readonly maxWater = 340;
  private readonly fireParticles: Particle[] = [];
  private readonly waterParticles: Particle[] = [];

  private readonly firePosArr: Float32Array;
  private readonly fireColArr: Float32Array;
  private readonly fireGeo: THREE.BufferGeometry;
  private readonly firePoints: THREE.Points;

  private readonly waterPosArr: Float32Array;
  private readonly waterColArr: Float32Array;
  private readonly waterGeo: THREE.BufferGeometry;
  private readonly waterPoints: THREE.Points;

  private readonly tmpColor = new THREE.Color();
  private readonly tmpColor2 = new THREE.Color();

  constructor(world: WorldQuery) {
    const cx = (BRIDGE_X1 + BRIDGE_X2) * 0.5;
    const cz = (BRIDGE_Z1 + BRIDGE_Z2) * 0.5;
    this.centerX = cx;
    this.centerZ = cz;
    this.group.position.set(cx, 0, cz);
    this.group.rotation.y = Math.atan2(-BRIDGE_DZ, BRIDGE_DX);
    this.group.name = 'DragonBridge';

    const startY = Math.max(1.8, world.getTerrainHeight(BRIDGE_X1, BRIDGE_Z1));
    const endY = Math.max(1.8, world.getTerrainHeight(BRIDGE_X2, BRIDGE_Z2));
    const peakY = Math.max(PEAK_DECK_Y, Math.max(startY, endY) + 4.5);

    // Register drivable 6-lane bridge deck aligned to real OSM Cầu Rồng endpoints
    const rails = world.registerBridgeDeck({
      id: 'dragon-bridge',
      name: 'Cầu Rồng (Dragon Bridge)',
      x1: BRIDGE_X1,
      z1: BRIDGE_Z1,
      x2: BRIDGE_X2,
      z2: BRIDGE_Z2,
      width: BRIDGE_WIDTH,
      deckHeight: peakY,
      median: { width: BRIDGE_WIDTH * 0.133, height: 0.34 },
    });

    const deck = buildBridgeDeck({
      rails,
      length: BRIDGE_LENGTH,
      width: BRIDGE_WIDTH,
      startY,
      endY,
      peakY,
      segments: 60,
      lanes: 6,
      girderDepth: 3.0,
      pierPositions: [],
      concreteColor: 0xd9d8d2,
      girderColor: 0x6b7178,
      railingColor: 0xd4d8da,
      postColor: 0x1f8a45,
      medianHeight: 0.4,
      floodColor: 0x2038ff,
      lampOrnament: true,
    });
    this.staticMergeRoot = deck.group;
    this.group.add(deck.group);
    this.railingGlowMeshes = deck.railingGlowMeshes;

    const deckHeightAtX = (lx: number) => deck.heightAt((lx + BRIDGE_LENGTH / 2) / BRIDGE_LENGTH);

    const dragon = buildDragon(deckHeightAtX);
    this.goldMat = this.makeGoldMaterial();
    for (const s of dragon.sections) {
      const lod = new THREE.LOD();
      lod.position.copy(s.center);
      [s.near, s.far].forEach((geo, i) => {
        const mesh = new THREE.Mesh(geo, this.goldMat);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        lod.addLevel(mesh, i * 240, 0.05);
      });
      this.group.add(lod);
    }
    this.mouthLocalPos.copy(dragon.mouth);
    this.buildFootings(world, dragon.feet, deckHeightAtX);
    this.buildHangers(dragon.hangers, deckHeightAtX);

    // Dynamic Mouth Light for Fire & Water Show
    this.mouthLight = new THREE.PointLight(0xff7a1a, 0, 175, 1.75);
    this.mouthLight.position.set(this.mouthLocalPos.x + 12, this.mouthLocalPos.y + 4, 0);
    this.group.add(this.mouthLight);

    // Particle Systems for Fireballs/Embers & Water Spray
    const glowTex = getGlowSpriteTexture();

    this.firePosArr = new Float32Array(this.maxFire * 3);
    this.fireColArr = new Float32Array(this.maxFire * 3);
    this.fireGeo = new THREE.BufferGeometry();
    this.fireGeo.setAttribute('position', new THREE.BufferAttribute(this.firePosArr, 3));
    this.fireGeo.setAttribute('color', new THREE.BufferAttribute(this.fireColArr, 3));
    this.fireGeo.setDrawRange(0, 0);
    const fireMat = new THREE.PointsMaterial({
      size: 16.5,
      map: glowTex,
      vertexColors: true,
      transparent: true,
      opacity: 0.94,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      sizeAttenuation: true,
    });
    fireMat.color.setScalar(5);
    this.firePoints = new THREE.Points(this.fireGeo, fireMat);
    this.firePoints.frustumCulled = false;
    this.group.add(this.firePoints);

    this.waterPosArr = new Float32Array(this.maxWater * 3);
    this.waterColArr = new Float32Array(this.maxWater * 3);
    this.waterGeo = new THREE.BufferGeometry();
    this.waterGeo.setAttribute('position', new THREE.BufferAttribute(this.waterPosArr, 3));
    this.waterGeo.setAttribute('color', new THREE.BufferAttribute(this.waterColArr, 3));
    this.waterGeo.setDrawRange(0, 0);
    const waterMat = new THREE.PointsMaterial({
      size: 9,
      map: glowTex,
      vertexColors: true,
      transparent: true,
      opacity: 0.74,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      sizeAttenuation: true,
    });
    waterMat.color.setScalar(1.6);
    this.waterPoints = new THREE.Points(this.waterGeo, waterMat);
    this.waterPoints.frustumCulled = false;
    this.group.add(this.waterPoints);

  }

  /** White concrete plinths where the tubes meet the median, and the river piers they dive into */
  private buildFootings(world: WorldQuery, feet: { x: number; dir: number }[], deckY: (x: number) => number): void {
    const plinths: THREE.BufferGeometry[] = [];
    const extrude = (pts: [number, number][], depth: number, x: number, y: number, z: number, dir: number) => {
      const s = new THREE.Shape(pts.map(([px, py]) => new THREE.Vector2(px * dir, py)));
      plinths.push(new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false }).translate(x, y, z - depth / 2));
    };
    for (const { x, dir } of feet) {
      const y = deckY(x);
      extrude([[-5.2, -0.6], [-3.4, 1.7], [1.2, 1.9], [5.2, 1.0], [6.4, -0.6]], 4.7, x, y, 0, dir);
      // Saw-tooth cheek walls
      for (const z of [-2.5, 2.5]) extrude([[-5.8, -0.6], [-4.2, 2.6], [-2.6, 1.7], [-0.8, 3.1], [0.8, 1.9], [2.6, 3.0], [4.2, 1.6], [7.2, -0.6]], 0.42, x, y, z, dir);
      solidBox(world, this.group, x + dir * 1.5, 0, 14, 5.4, y - 1, y + 6, true);
    }
    const white = new THREE.MeshStandardMaterial({ color: 0xe6e4dd, roughness: 0.8, metalness: 0 });
    const plinth = new THREE.Mesh(mergeGeometries(plinths)!, white);
    plinth.castShadow = true;
    plinth.receiveShadow = true;
    this.group.add(plinth);

    const parts: THREE.BufferGeometry[] = [];
    for (const x of [-247, -92, 114, 211]) {
      const top = deckY(x) - 2.85, len = x === -247 || x === 211 ? 13 : 20;
      // Twin walls leave a slot down the middle, where the golden tubes run into the base
      const wall = new THREE.Shape();
      wall.moveTo(-len / 2, -7);
      wall.lineTo(-len / 2 - 1.2, top);
      wall.lineTo(len / 2 + 1.2, top);
      wall.lineTo(len / 2, -7);
      for (const z of [-7.6, 3.1]) parts.push(new THREE.ExtrudeGeometry(wall, { depth: 4.5, bevelEnabled: true, bevelSize: 0.5, bevelThickness: 0.5, bevelSegments: 2 }).translate(x, 0, z));
      const cap = new THREE.Shape();
      cap.absellipse(0, 0, len * 0.5 + 5, 10.5, 0, Math.PI * 2);
      parts.push(new THREE.ExtrudeGeometry(cap, { depth: 8.5, bevelEnabled: true, bevelSize: 0.4, bevelThickness: 0.4, bevelSegments: 2, curveSegments: 20 }).rotateX(-Math.PI / 2).translate(x, -7, 0));
    }
    const pierMat = floodlit(new THREE.MeshStandardMaterial({ color: 0xc9c9c4, roughness: 0.85, metalness: 0 }), 0x2a3cff, 1.1, 9, 10);
    const piers = new THREE.Mesh(crease(...parts), pierMat);
    piers.receiveShadow = true;
    this.group.add(piers);
  }

  /** V-shaped steel stay rods between the arches and the median */
  private buildHangers(hangers: [THREE.Vector3, THREE.Vector3][], deckY: (x: number) => number): void {
    const up = new THREE.Vector3(0, 1, 0);
    const byArch = new Map<number, THREE.BufferGeometry[]>();
    for (const [a, b] of hangers) {
      const key = a.x < -90 ? -169 : a.x < 114 ? 11 : 162;
      const d = a.clone().sub(b), len = d.length();
      const m = new THREE.Matrix4().compose(a.clone().add(b).multiplyScalar(0.5), new THREE.Quaternion().setFromUnitVectors(up, d.normalize()), new THREE.Vector3(1, len, 1));
      const org = new THREE.Vector3(key, deckY(key), 0);
      const list = byArch.get(key) ?? [];
      list.push(detailPart(new THREE.CylinderGeometry(0.075, 0.075, 1, 5, 1, true).applyMatrix4(m).translate(-org.x, -org.y, 0), 0x9aa2a6, 0.6));
      if (a.z > 0) list.push(detailPart(new THREE.BoxGeometry(0.5, 0.9, 1.3).translate(b.x - org.x, b.y - org.y - 0.1, 0), 0x59636a, 0.4));
      byArch.set(key, list);
    }
    for (const [key, parts] of byArch) this.group.add(detailLod(mergeGeometries(parts)!, new THREE.Vector3(key, deckY(key), 0), 1100));
  }

  /** Satin golden-yellow paint; vertex alpha marks lamps. At night LED colour washes up the tubes from each scale */
  private makeGoldMaterial(): THREE.MeshStandardMaterial {
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.38, metalness: 0.12 });
    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.dragonUniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec4 aGold; varying vec4 vGold; varying vec3 vDragP; varying vec3 vDragN;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGold = aGold; vDragP = (modelMatrix * vec4(transformed, 1.0)).xyz; vDragN = mat3(modelMatrix) * objectNormal;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
varying vec4 vGold; varying vec3 vDragP; varying vec3 vDragN;
uniform float uDragonTime, uDragonNight, uDragonFire;
uniform vec3 uDragonLedA, uDragonLedB;`)
        .replace('#include <color_fragment>', `#include <color_fragment>
diffuseColor.rgb *= vGold.rgb * (0.965 + 0.05 * sin(vDragP.x * 0.9 + vDragP.y * 1.7) * sin(vDragP.z * 1.3 + vDragP.y * 0.6));`)
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
vec3 dN = normalize(vDragN);
float wave = 0.5 + 0.5 * sin(vDragP.x * 0.012 - uDragonTime * 0.55);
vec3 led = mix(uDragonLedA, uDragonLedB, wave);
led = max(led - 0.75 * min(led.r, min(led.g, led.b)), 0.0);
float lum = dot(vGold.rgb, vec3(0.3, 0.6, 0.1));
float wash = 0.35 + 0.65 * pow(0.5 + 0.5 * cos(vDragP.x * 0.8378), 2.0);
float form = 0.45 + 0.35 * abs(dN.z) - 0.25 * dN.y;
totalEmissiveRadiance += led * uDragonNight * (0.12 + lum) * wash * form * 0.85 * step(vGold.a, 0.1);
totalEmissiveRadiance += vGold.a > 0.9 ? vec3(0.75, 0.92, 1.0) * uDragonNight * 2.0 : vGold.a > 0.1 ? vec3(1.0, 0.26, 0.04) * uDragonFire : vec3(0.0);`);
    };
    return mat;
  }

  triggerDragonShow(): void {
    this.showActive = true;
    this.showElapsed = 0;
  }

  update(dt: number, elapsed: number, nightFactor: number): void {
    const cyclePhase = elapsed * 0.085;
    sampleColorPalette(LED_PALETTE, cyclePhase, this.tmpColor);
    sampleColorPalette(LED_PALETTE, cyclePhase + 0.25, this.tmpColor2);

    this.dragonUniforms.uDragonTime.value = elapsed;
    this.dragonUniforms.uDragonNight.value = nightFactor;
    this.dragonUniforms.uDragonLedA.value.copy(this.tmpColor);
    this.dragonUniforms.uDragonLedB.value.copy(this.tmpColor2);

    this.dragonUniforms.uDragonFire.value = this.showActive && this.showElapsed < 11 ? 4 : 0.05 + nightFactor * 0.9;

    for (const mesh of this.railingGlowMeshes) {
      const mat = mesh.material as THREE.MeshStandardMaterial;
      mat.emissive.copy(this.tmpColor2);
      mat.emissiveIntensity = nightFactor * 0.95;
    }

    if (nightFactor > 0.5 && !this.showActive) {
      this.autoShowCooldown -= dt;
      if (this.autoShowCooldown <= 0) {
        this.triggerDragonShow();
        this.autoShowCooldown = 36;
      }
    }

    let isFiring = false;
    let isSpraying = false;
    if (this.showActive) {
      this.showElapsed += dt;
      if (this.showElapsed < 11) {
        const pulse = this.showElapsed % 3.6;
        isFiring = pulse < 2.2;
      } else if (this.showElapsed < this.showDuration) {
        isSpraying = true;
      } else {
        this.showActive = false;
        this.showElapsed = 0;
      }
    }

    this.stepFireParticles(dt, isFiring, elapsed);
    this.stepWaterParticles(dt, isSpraying);
  }

  private stepFireParticles(dt: number, emitting: boolean, elapsed: number): void {
    if (emitting) {
      const spawnCount = Math.min(20, this.maxFire - this.fireParticles.length);
      for (let i = 0; i < spawnCount; i++) {
        const isSmoke = Math.random() < 0.16;
        this.fireParticles.push({
          x: this.mouthLocalPos.x + Math.random() * 2.5,
          y: this.mouthLocalPos.y + (Math.random() - 0.5) * 1.8,
          z: this.mouthLocalPos.z + (Math.random() - 0.5) * 2.4,
          vx: 40 + Math.random() * 30,
          vy: 12 + Math.random() * 14,
          vz: (Math.random() - 0.5) * 9,
          age: 0,
          life: isSmoke ? 1.5 + Math.random() * 0.7 : 0.75 + Math.random() * 0.55,
          size: isSmoke ? 10 : 7,
          grow: isSmoke ? 12 : 8,
          kind: isSmoke ? 'smoke' : 'fire',
        });
      }
      const flicker = 0.8 + 0.35 * Math.sin(elapsed * 42) + 0.2 * Math.cos(elapsed * 67);
      this.mouthLight.color.setHex(0xff7718);
      this.mouthLight.intensity = 125 * flicker;
    } else if (!this.showActive || this.showElapsed >= 11) {
      this.mouthLight.intensity = THREE.MathUtils.lerp(this.mouthLight.intensity, 0, Math.min(1, dt * 5));
    }

    let w = 0;
    for (let i = this.fireParticles.length - 1; i >= 0; i--) {
      const p = this.fireParticles[i];
      p.age += dt;
      if (p.age >= p.life) {
        this.fireParticles.splice(i, 1);
        continue;
      }
      const t = p.age / p.life;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.vx *= 1 - dt * 1.15;
      p.vy += (p.kind === 'smoke' ? 8 : 16) * dt;

      this.firePosArr[w * 3] = p.x;
      this.firePosArr[w * 3 + 1] = p.y;
      this.firePosArr[w * 3 + 2] = p.z;

      if (p.kind === 'smoke') {
        const fade = (1 - t) * 0.25;
        this.fireColArr[w * 3] = fade * 0.65;
        this.fireColArr[w * 3 + 1] = fade * 0.55;
        this.fireColArr[w * 3 + 2] = fade * 0.45;
      } else {
        const fade = 1 - t * t;
        this.fireColArr[w * 3] = 1.0 * fade;
        this.fireColArr[w * 3 + 1] = Math.max(0.05, 0.95 - t * 1.15) * fade;
        this.fireColArr[w * 3 + 2] = Math.max(0.0, 0.65 - t * 1.8) * fade;
      }
      w++;
    }
    this.fireGeo.setDrawRange(0, w);
    this.fireGeo.attributes.position.needsUpdate = true;
    this.fireGeo.attributes.color.needsUpdate = true;
  }

  private stepWaterParticles(dt: number, emitting: boolean): void {
    if (emitting) {
      const spawnCount = Math.min(22, this.maxWater - this.waterParticles.length);
      for (let i = 0; i < spawnCount; i++) {
        this.waterParticles.push({
          x: this.mouthLocalPos.x + Math.random() * 1.5,
          y: this.mouthLocalPos.y + (Math.random() - 0.5) * 1.4,
          z: this.mouthLocalPos.z + (Math.random() - 0.5) * 1.8,
          vx: 48 + Math.random() * 16,
          vy: 14 + Math.random() * 8,
          vz: (Math.random() - 0.5) * 6,
          age: 0,
          life: 1.9 + Math.random() * 0.65,
          size: 5,
          grow: 4,
          kind: 'water',
        });
      }
      this.mouthLight.color.setHex(0x6ad6ff);
      this.mouthLight.intensity = 95;
    }

    let w = 0;
    for (let i = this.waterParticles.length - 1; i >= 0; i--) {
      const p = this.waterParticles[i];
      p.age += dt;
      if (p.age >= p.life || p.y < 0.2) {
        this.waterParticles.splice(i, 1);
        continue;
      }
      const t = p.age / p.life;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.vy -= 18 * dt;

      this.waterPosArr[w * 3] = p.x;
      this.waterPosArr[w * 3 + 1] = p.y;
      this.waterPosArr[w * 3 + 2] = p.z;

      const fade = 1 - t * 0.78;
      this.waterColArr[w * 3] = 0.58 * fade;
      this.waterColArr[w * 3 + 1] = 0.88 * fade;
      this.waterColArr[w * 3 + 2] = 1.0 * fade;
      w++;
    }
    this.waterGeo.setDrawRange(0, w);
    this.waterGeo.attributes.position.needsUpdate = true;
    this.waterGeo.attributes.color.needsUpdate = true;
  }

  dispose(): void {
    this.group.traverse((obj) => {
      if ((obj as THREE.Mesh).geometry) (obj as THREE.Mesh).geometry.dispose();
    });
  }
}

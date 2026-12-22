import * as THREE from 'three';
import type { WorldQuery } from '../core/types';
import { loadGLTF, MODEL_MANIFEST } from '../render/gltfAssets';
import { solidRound } from './solids';
import {
  buildBridgeDeck,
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
}

/**
 * Cầu Rồng (Dragon Bridge) — real CC0 3DMR Cầu Rồng GLB mounted seamlessly onto
 * our 6-lane Han River roadway deck, with brushed-gold clearcoat PBR + procedural
 * triplanar scale relief, traveling night LED wave, and aligned fire/water show.
 */
export class DragonBridge {
  readonly group = new THREE.Group();
  readonly centerX: number;
  readonly centerZ: number;
  /** Only the static deck & piers should be considered by mergeStaticMeshes */
  readonly staticMergeRoot: THREE.Group;

  private readonly glbRoot = new THREE.Group();
  private readonly fallbackGroup = new THREE.Group();
  private readonly railingGlowMeshes: THREE.Mesh[];
  private readonly dragonUniforms: DragonGoldUniforms = {
    uDragonTime: { value: 0 },
    uDragonNight: { value: 0 },
    uDragonLedA: { value: new THREE.Color(0xffbf2e) },
    uDragonLedB: { value: new THREE.Color(0x1ce8c8) },
  };
  private readonly goldMats: THREE.MeshPhysicalMaterial[] = [];
  private throatMat: THREE.MeshStandardMaterial | null = null;
  private disposed = false;

  // Fire & Water Show state (updated automatically once dragon_bridge.glb aligns)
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
      girderDepth: 2.8,
      pierPositions: [0.16, 0.31, 0.5, 0.69, 0.84],
      pierWidthFactor: 0.78,
      concreteColor: 0xdfe3e8,
      railingColor: 0xf0c755,
    });
    this.staticMergeRoot = deck.group;
    this.group.add(deck.group);
    this.railingGlowMeshes = deck.railingGlowMeshes;

    const deckHeightAtX = (lx: number) => deck.heightAt((lx + BRIDGE_LENGTH / 2) / BRIDGE_LENGTH);

    // Register median pier anchor collisions matching Cầu Rồng arch legs
    const supportUs = [0.04, 0.2, 0.37, 0.63, 0.8, 0.96];
    for (const u of supportUs) {
      const lx = -282 + 564 * u;
      const ly = deckHeightAtX(lx);
      for (const s of [-1, 1]) {
        solidRound(world, this.group, lx, s * 2.2, 1.35, ly - 1, ly + 6, true);
      }
    }

    // Minimal temporary golden arch silhouette while 216 KB GLB finishes decoding
    this.fallbackGroup.name = 'DragonBridgeFallback';
    this.buildFallbackArches(deckHeightAtX);
    this.group.add(this.fallbackGroup);

    this.glbRoot.name = 'DragonBridgeGLB';
    this.group.add(this.glbRoot);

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

    void this.loadDragonGLB(deckHeightAtX, peakY);
  }

  private spineHeightOffset(u: number): number {
    const humpEnvelopes = [
      { c: 0.1, w: 0.085, h: 12 },
      { c: 0.28, w: 0.095, h: 19 },
      { c: 0.5, w: 0.125, h: 31 },
      { c: 0.73, w: 0.095, h: 21 },
      { c: 0.91, w: 0.08, h: 14 },
    ];
    let h = 5.2;
    for (const e of humpEnvelopes) {
      const d = (u - e.c) / e.w;
      if (Math.abs(d) < 1) {
        const bell = Math.cos(d * Math.PI * 0.5);
        h = Math.max(h, 5.2 + e.h * bell * bell);
      }
    }
    return h;
  }

  private buildFallbackArches(deckHeightAtX: (x: number) => number): void {
    const gold = this.makeDragonGoldMaterial(0xf7b924, 0.26, 0.88, 0.7);
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 72; i++) {
      const u = i / 72;
      const x = -282 + u * 564;
      pts.push(new THREE.Vector3(x, deckHeightAtX(x) + this.spineHeightOffset(u), 0));
    }
    const mesh = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 84, 1.35, 8, false), gold);
    mesh.castShadow = true;
    this.fallbackGroup.add(mesh);
  }

  private makeDragonGoldMaterial(hex: number, roughness: number, metalness: number, clearcoat: number): THREE.MeshPhysicalMaterial {
    const mat = new THREE.MeshPhysicalMaterial({
      color: hex,
      roughness,
      metalness,
      clearcoat,
      clearcoatRoughness: 0.16,
      emissive: 0xffa800,
      emissiveIntensity: 0.05,
    });
    const uniforms = this.dragonUniforms;
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uDragonTime = uniforms.uDragonTime;
      shader.uniforms.uDragonNight = uniforms.uDragonNight;
      shader.uniforms.uDragonLedA = uniforms.uDragonLedA;
      shader.uniforms.uDragonLedB = uniforms.uDragonLedB;
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          '#include <common>\nvarying vec3 vDragObjPos;\nvarying vec3 vDragWorldN;',
        )
        .replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\nvDragObjPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvDragWorldN = normalize(mat3(modelMatrix) * objectNormal);',
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
varying vec3 vDragObjPos;
varying vec3 vDragWorldN;
uniform float uDragonTime;
uniform float uDragonNight;
uniform vec3 uDragonLedA;
uniform vec3 uDragonLedB;`,
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
// Triplanar brushed metallic gold scale micro-variation (dragon_bridge.glb has no UVs)
float sx = sin(vDragObjPos.x * 1.45 + vDragObjPos.y * 0.45);
float sy = sin(vDragObjPos.y * 2.15 + vDragObjPos.z * 1.25);
float panel = smoothstep(-0.35, 0.85, sx * sy);
float brush = 0.94 + 0.08 * sin(vDragObjPos.x * 7.0 + vDragObjPos.z * 5.0);
diffuseColor.rgb *= mix(0.88, 1.08, panel) * brush;`,
        )
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
// Traveling night LED wave sweeping cleanly East-West across the golden steel arches
float wave = 0.5 + 0.5 * sin(vDragObjPos.x * 0.022 - uDragonTime * 1.45 + vDragObjPos.y * 0.06);
float underGlow = clamp(0.35 - vDragWorldN.y * 0.55, 0.15, 1.0);
vec3 ledCol = mix(uDragonLedA, uDragonLedB, wave);
totalEmissiveRadiance += ledCol * uDragonNight * (0.16 + 0.36 * pow(wave, 2.2)) * (0.6 + 0.5 * underGlow);`,
        );
    };
    this.goldMats.push(mat);
    return mat;
  }

  private async loadDragonGLB(deckHeightAtX: (x: number) => number, peakY: number): Promise<void> {
    try {
      const gltf = await loadGLTF(MODEL_MANIFEST.dragonBridge.url);
      if (this.disposed) return;

      const scene = gltf.scene.clone(true);
      const stripSet = new Set([
        ...MODEL_MANIFEST.dragonBridge.stripMaterials,
        'material_0',
        'material',
      ]);
      const goldMain = this.makeDragonGoldMaterial(0xf7ba26, 0.25, 0.9, 0.72);
      const goldHead = this.makeDragonGoldMaterial(0xffca3a, 0.22, 0.9, 0.82);
      const goldAccent = this.makeDragonGoldMaterial(0xffe066, 0.18, 0.94, 0.9);

      const dragonMeshes: THREE.Mesh[] = [];
      const headMeshes: THREE.Mesh[] = [];
      const deckRefMeshes: THREE.Mesh[] = [];

      scene.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (!mesh.isMesh) return;
        const m = mesh.material as THREE.Material;
        const mName = m?.name ?? '';

        if (mName === 'Blacktop_New') {
          deckRefMeshes.push(mesh);
        }
        if (stripSet.has(mName)) {
          mesh.visible = false;
          return;
        }
        if (mName === '_0038_Orange') {
          mesh.material = goldMain;
          dragonMeshes.push(mesh);
        } else if (mName === '_0038_Orange-2' || mName === 'dua') {
          mesh.material = goldHead;
          dragonMeshes.push(mesh);
          headMeshes.push(mesh);
        } else if (mName === 'dua_1') {
          mesh.material = goldAccent;
          dragonMeshes.push(mesh);
          headMeshes.push(mesh);
        } else {
          mesh.visible = false;
          return;
        }
        mesh.castShadow = true;
        mesh.receiveShadow = true;
      });

      // Step 1: Rotate so dragon head faces East (+X) and cancel SketchUp yaw skew via regression
      scene.rotation.y = MODEL_MANIFEST.dragonBridge.rotateY;
      scene.updateMatrixWorld(true);

      const p = new THREE.Vector3();
      // Refine exact yaw skew using the long arch spine vertices (_0038_Orange)
      let sx = 0, sz = 0, sxx = 0, sxz = 0, nPts = 0;
      for (const mesh of dragonMeshes) {
        if ((mesh.material as THREE.Material) !== goldMain) continue;
        const pos = mesh.geometry.attributes.position;
        if (!pos) continue;
        const step = Math.max(1, Math.floor(pos.count / 1200));
        for (let i = 0; i < pos.count; i += step) {
          p.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
          sx += p.x; sz += p.z; sxx += p.x * p.x; sxz += p.x * p.z;
          nPts++;
        }
      }
      if (nPts > 20) {
        const denom = nPts * sxx - sx * sx;
        if (Math.abs(denom) > 1e-3) {
          const slope = (nPts * sxz - sx * sz) / denom;
          // rotateY(+delta) transforms (x, z) -> (x*cos + z*sin, -x*sin + z*cos), so +atan(slope) cancels slope
          const corr = Math.atan(slope);
          scene.rotation.y += corr;
          scene.updateMatrixWorld(true);
        }
      }

      // Step 2: Measure dragon sculpture bounds (NOT the stripped 842m SketchUp deck!)
      const dragonBox = new THREE.Box3();
      for (const mesh of dragonMeshes) {
        dragonBox.expandByObject(mesh, true);
      }
      if (dragonBox.isEmpty()) throw new Error('dragon_bridge.glb missing dragon sculpture bounds');

      const rawLenX = dragonBox.max.x - dragonBox.min.x;
      const targetDragonSpan = BRIDGE_LENGTH * 0.96; // 650m dragon across 677m deck approaches
      const scale = targetDragonSpan / rawLenX;
      scene.scale.multiplyScalar(scale);
      scene.updateMatrixWorld(true);

      // Recompute scaled bounds for dragon body + deck reference
      const scaledDragon = new THREE.Box3();
      let zSum = 0, zCount = 0;
      for (const mesh of dragonMeshes) {
        scaledDragon.expandByObject(mesh, true);
        if ((mesh.material as THREE.Material) === goldMain) {
          const pos = mesh.geometry.attributes.position;
          const step = Math.max(1, Math.floor(pos.count / 600));
          for (let i = 0; i < pos.count; i += step) {
            p.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
            zSum += p.z;
            zCount++;
          }
        }
      }
      const centerX = (scaledDragon.min.x + scaledDragon.max.x) * 0.5;
      const medianZ = zCount > 0 ? zSum / zCount : (scaledDragon.min.z + scaledDragon.max.z) * 0.5;

      // Measure SketchUp deck peak height (Blacktop_New) to align arch feet right onto our roadway deck
      let deckRefTopY = scaledDragon.min.y + 18.0;
      if (deckRefMeshes.length > 0) {
        const refBox = new THREE.Box3();
        for (const rm of deckRefMeshes) {
          rm.visible = true;
          refBox.expandByObject(rm, true);
          rm.visible = false;
        }
        if (!refBox.isEmpty()) {
          deckRefTopY = refBox.max.y;
        }
      }

      scene.position.x -= centerX;
      scene.position.z -= medianZ;
      // Seat dragon arch feet cleanly onto bridge piers without protruding below girder into the river
      scene.position.y += (peakY - 0.5) - deckRefTopY;
      scene.updateMatrixWorld(true);

      const headBox = new THREE.Box3();
      for (const hm of headMeshes) headBox.expandByObject(hm, true);

      if (!headBox.isEmpty()) {
        const jawX = headBox.max.x - 4.0;
        const jawY = THREE.MathUtils.lerp(headBox.min.y, headBox.max.y, 0.36);
        const jawZ = (headBox.min.z + headBox.max.z) * 0.5;
        this.mouthLocalPos.set(jawX, jawY, jawZ);
        this.mouthLight.position.set(jawX + 12, jawY + 4, jawZ);
        void deckHeightAtX;
      }

      // Mount finished GLB dragon and clear temporary fallback
      this.glbRoot.add(scene);
      this.fallbackGroup.visible = false;
      this.fallbackGroup.traverse((o) => {
        if ((o as THREE.Mesh).geometry) (o as THREE.Mesh).geometry.dispose();
      });
      this.fallbackGroup.clear();
    } catch (err) {
      console.warn('[DragonBridge] Failed to load dragon_bridge.glb, keeping fallback arches:', err);
    }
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

    for (const gm of this.goldMats) {
      gm.emissive.copy(this.tmpColor);
      gm.emissiveIntensity = nightFactor * 0.14;
    }

    if (this.throatMat) {
      const fireBoost = this.showActive && this.showElapsed < 11 ? 3.8 : 0.35 + nightFactor * 0.85;
      this.throatMat.emissive.setHex(0xff4a08);
      this.throatMat.emissiveIntensity = fireBoost;
    }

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
    this.disposed = true;
    this.group.traverse((obj) => {
      if ((obj as THREE.Mesh).geometry) (obj as THREE.Mesh).geometry.dispose();
    });
  }
}

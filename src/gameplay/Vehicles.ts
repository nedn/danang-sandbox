import * as THREE from 'three';
import type { TravelMode } from '../core/types';
import * as M from '../render/models';
import { instantiateModel, MODEL_MANIFEST } from '../render/gltfAssets';

export interface VehicleUpdateParams {
  dt: number;
  elapsed: number;
  speed: number; // signed forward speed m/s
  steerInput: number; // -1 left, +1 right
  leanAngle: number; // target roll radians
  pitchAngle: number; // target pitch radians
  nightFactor: number; // 0 day .. 1 night
  grounded: boolean;
  braking: boolean;
  worldPos: THREE.Vector3;
  heading: number;
}

interface Particle {
  active: boolean;
  age: number;
  maxAge: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  startScale: number;
  endScale: number;
}

interface SteerPart {
  node: THREE.Object3D;
  baseQuat: THREE.Quaternion;
}

/**
 * Applies a realistic dressed-human bind-pose shader palette (shirt, shorts/jeans, skin, sneakers, hair)
 * to Quaternius UAL1 `walker_animated.glb` (`M_Main` / `M_Joints`) while keeping full skeletal animation.
 */
export function styleWalkerMaterial(
  root: THREE.Object3D,
  palette: {
    shirt: number;
    collar: number;
    shorts: number;
    skin: number;
    shoes: number;
    hair: number;
    longPants?: boolean;
    key?: string;
  }
): void {
  const shirt = new THREE.Color(palette.shirt);
  const collar = new THREE.Color(palette.collar);
  const shorts = new THREE.Color(palette.shorts);
  const skin = new THREE.Color(palette.skin);
  const shoes = new THREE.Color(palette.shoes);
  const hair = new THREE.Color(palette.hair);
  const longPants = palette.longPants ? 1.0 : 0.0;
  const cacheKey = `walker-outfit-${palette.key ?? 'default'}-${longPants}`;

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const next = mats.map((m) => {
      const std = (m as THREE.MeshStandardMaterial).clone();
      std.color.setHex(0xffffff);
      std.roughness = 0.72;
      std.metalness = 0.0;
      const isJoint = std.name === 'M_Joints';
      std.customProgramCacheKey = () => `${cacheKey}-${isJoint ? 'j' : 'm'}`;
      std.onBeforeCompile = (sh) => {
        Object.assign(sh.uniforms, {
          uShirt: { value: shirt },
          uCollar: { value: collar },
          uShorts: { value: shorts },
          uSkin: { value: skin },
          uShoes: { value: shoes },
          uHair: { value: hair },
          uLongPants: { value: longPants },
          uIsJoint: { value: isJoint ? 1.0 : 0.0 },
        });
        sh.vertexShader = sh.vertexShader
          .replace('#include <common>', '#include <common>\nvarying vec3 vBindP;')
          .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBindP = position;');
        sh.fragmentShader = sh.fragmentShader
          .replace(
            '#include <common>',
            `#include <common>
            varying vec3 vBindP;
            uniform vec3 uShirt, uCollar, uShorts, uSkin, uShoes, uHair;
            uniform float uLongPants, uIsJoint;`
          )
          .replace(
            '#include <color_fragment>',
            `#include <color_fragment>
            // Quaternius UAL1 raw bind-pose vertices are quantized in [-1, 1] (~ -0.94 soles .. +0.94 crown), facing +Z
            float by = vBindP.y;
            float ax = abs(vBindP.x);
            vec3 outC = uSkin;
            float rOut = 0.58;
            if (by < -0.89) {
              // Sneaker rubber sole rim
              outC = vec3(0.58, 0.54, 0.48); rOut = 0.84;
            } else if (by < -0.76) {
              // Sneakers / shoes
              outC = uShoes; rOut = 0.62;
            } else if (by < -0.38) {
              // Calves (skin for shorts, trousers for riders)
              outC = mix(uSkin, uShorts, uLongPants);
              rOut = mix(0.58, 0.82, uLongPants);
            } else if (by < 0.08 && ax < 0.25) {
              // Shorts / jeans / hips
              outC = uShorts; rOut = 0.80;
            } else if (by < 0.655 && !(by > 0.57 && ax < 0.14)) {
              // Torso shirt/jacket & sleeves covering full deltoids/shoulders cleanly while keeping neck skin-toned
              if (uLongPants > 0.5) {
                outC = ax > 0.64 ? uSkin : uShirt;
                rOut = ax > 0.64 ? 0.58 : 0.68;
              } else {
                outC = ax > 0.44 ? uSkin : uShirt;
                rOut = ax > 0.44 ? 0.58 : 0.84;
              }
              if (by > 0.57 && ax < 0.105 && vBindP.z > -0.04) outC = uCollar;
            } else if (by > 0.81 || (by > 0.69 && vBindP.z < -0.025)) {
              // Hair cap on crown and back of head (raw UAL1 faces +Z)
              outC = uHair; rOut = 0.68;
            } else {
              // Neck, face, ears
              outC = uSkin; rOut = 0.56;
            }
            if (uIsJoint > 0.5) {
              outC *= 0.88;
            }
            diffuseColor.rgb = outC;`
          )
          .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = roughness;');
      };
      return std;
    });
    mesh.material = Array.isArray(mesh.material) ? next : next[0];
  });
}

/**
 * Real open-license GLB player avatar & vehicles for all 5 Da Nang travel modes,
 * customized for Da Nang (nón lá, crimson Vespa, Mai Linh emerald Honda City,
 * Han River fast ferry with VN flag, and twin-float seaplane).
 * Local mesh forward convention: -Z = forward, +X = right, +Y = up.
 */
export class Vehicles {
  public readonly root = new THREE.Group();
  public readonly modelContainer = new THREE.Group();
  public readonly effectsGroup = new THREE.Group();

  private readonly models: Record<TravelMode, THREE.Group>;
  private activeMode: TravelMode = 'motorbike';
  private disposed = false;

  // Walk mode (walker_animated.glb + AnimationMixer + nón lá)
  private walkMixer: THREE.AnimationMixer | null = null;
  private walkActions: Record<string, THREE.AnimationAction> = {};
  private activeWalkClip = '';

  // Motorbike mode (vespa.glb + crimson clearcoat + steering + seated rider)
  private bikeSpotLight!: THREE.SpotLight;
  private bikeSteerParts: SteerPart[] = [];
  private bikeSteerAxis = new THREE.Vector3(0, 0.934, -0.356).normalize();
  private bikeWheelNodes: THREE.Object3D[] = [];
  private bikeHeadMats: THREE.MeshStandardMaterial[] = [];
  private bikeTailMats: THREE.MeshStandardMaterial[] = [];
  private bikeRiderMixer: THREE.AnimationMixer | null = null;
  private bikeLoaded = false;

  // Car mode (honda-city.glb + Mai Linh emerald clearcoat + roof sign)
  private carSpotLight!: THREE.SpotLight;
  private carHeadMats: THREE.MeshStandardMaterial[] = [];
  private carTailMats: THREE.MeshStandardMaterial[] = [];
  private carSignGlowMat: THREE.MeshStandardMaterial | null = null;
  private carLoaded = false;

  // Boat mode (fast_ferry.glb + VN stern flag + seated pilot)
  private boatHullGroup!: THREE.Group;
  private boatFlagCloth: THREE.Mesh | null = null;
  private boatRudder: THREE.Object3D | null = null;
  private boatProp: THREE.Object3D | null = null;
  private boatGlowMats: THREE.MeshStandardMaterial[] = [];
  private boatPilotMixer: THREE.AnimationMixer | null = null;
  private boatLoaded = false;

  // Plane mode (airplane.glb + kitbashed twin floats + spinning rotor + control surfaces)
  private planeRotor: THREE.Object3D | null = null;
  private planePropDisc: THREE.Mesh | null = null;
  private planeAileronL: { node: THREE.Object3D; base: THREE.Quaternion } | null = null;
  private planeAileronR: { node: THREE.Object3D; base: THREE.Quaternion } | null = null;
  private planeElevatorL: { node: THREE.Object3D; base: THREE.Quaternion } | null = null;
  private planeElevatorR: { node: THREE.Object3D; base: THREE.Quaternion } | null = null;
  private planeRudder: { node: THREE.Object3D; base: THREE.Quaternion } | null = null;
  private planeRedStrobe!: THREE.MeshBasicMaterial;
  private planeGreenStrobe!: THREE.MeshBasicMaterial;
  private planeTailStrobe!: THREE.MeshBasicMaterial;
  private planeLoaded = false;

  // Fallback animation refs (used only during async GLB load window)
  private fallbackWalk: {
    body: THREE.Group;
    lLeg: THREE.Group;
    rLeg: THREE.Group;
    lKnee: THREE.Group;
    rKnee: THREE.Group;
    lArm: THREE.Group;
    rArm: THREE.Group;
    cycle: number;
  } | null = null;
  private fallbackBike: { fork: THREE.Group; wheels: THREE.Object3D[]; uniforms: M.ModelUniforms } | null = null;
  private fallbackCar: { frontWheels: THREE.Group[]; wheels: THREE.Object3D[]; uniforms: M.ModelUniforms } | null = null;
  private fallbackBoatLight: THREE.MeshStandardMaterial | null = null;

  // Pooled particle effects (wake foam & contrails)
  private readonly wakeParticles: Particle[] = [];
  private readonly wakeMesh: THREE.InstancedMesh;
  private wakeSpawnTimer = 0;

  private readonly contrailParticles: Particle[] = [];
  private readonly contrailMesh: THREE.InstancedMesh;
  private contrailSpawnTimer = 0;

  private readonly dummy = new THREE.Object3D();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly xAxis = new THREE.Vector3(1, 0, 0);
  private readonly yAxis = new THREE.Vector3(0, 1, 0);
  private readonly zAxis = new THREE.Vector3(0, 0, 1);

  constructor(scene: THREE.Scene) {
    this.root.add(this.modelContainer);
    scene.add(this.root);
    scene.add(this.effectsGroup);

    // Lightweight immediate placeholders shown only until GLBs finish loading asynchronously
    this.models = {
      walk: this.buildWalkFallback(),
      motorbike: this.buildMotorbikeFallback(),
      car: this.buildCarFallback(),
      boat: this.buildBoatFallback(),
      plane: this.buildPlaneFallback(),
    };

    for (const mode of Object.keys(this.models) as TravelMode[]) {
      const m = this.models[mode];
      m.visible = mode === this.activeMode;
      this.modelContainer.add(m);
    }

    // Shared real spotlights attached to motorbike & car mode roots
    this.bikeSpotLight = new THREE.SpotLight(0xffe2b0, 0, 70, Math.PI / 6.5, 0.8, 1.2);
    this.bikeSpotLight.position.set(0, 0.96, -0.58);
    this.bikeSpotLight.target.position.set(0, -0.6, -16);
    this.models.motorbike.add(this.bikeSpotLight, this.bikeSpotLight.target);

    this.carSpotLight = new THREE.SpotLight(0xfff0d8, 0, 110, Math.PI / 5.5, 0.75, 1.15);
    this.carSpotLight.position.set(0, 0.72, -2.2);
    this.carSpotLight.target.position.set(0, -0.6, -24);
    this.models.car.add(this.carSpotLight, this.carSpotLight.target);

    // Instanced boat wake foam
    const wakeGeo = new THREE.CircleGeometry(0.9, 8);
    wakeGeo.rotateX(-Math.PI / 2);
    const wakeMat = new THREE.MeshBasicMaterial({
      color: 0xeefaff,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
    });
    const wakeCount = 48;
    this.wakeMesh = new THREE.InstancedMesh(wakeGeo, wakeMat, wakeCount);
    this.wakeMesh.frustumCulled = false;
    this.wakeMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < wakeCount; i++) {
      this.wakeParticles.push({
        active: false,
        age: 0,
        maxAge: 1.5,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        startScale: 0.4,
        endScale: 3.0,
      });
      this.dummy.scale.set(0, 0, 0);
      this.dummy.updateMatrix();
      this.wakeMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.effectsGroup.add(this.wakeMesh);

    // Instanced plane contrails
    const contrailGeo = new THREE.IcosahedronGeometry(0.55, 0);
    const contrailMat = new THREE.MeshBasicMaterial({
      color: 0xf8fbff,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    const contrailCount = 64;
    this.contrailMesh = new THREE.InstancedMesh(contrailGeo, contrailMat, contrailCount);
    this.contrailMesh.frustumCulled = false;
    this.contrailMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < contrailCount; i++) {
      this.contrailParticles.push({
        active: false,
        age: 0,
        maxAge: 2.2,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        startScale: 0.45,
        endScale: 2.6,
      });
      this.dummy.scale.set(0, 0, 0);
      this.dummy.updateMatrix();
      this.contrailMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.effectsGroup.add(this.contrailMesh);

    // Kick off async GLB loading in parallel immediately
    void this.loadAllModels();
  }

  public setMode(mode: TravelMode): void {
    this.activeMode = mode;
    for (const key of Object.keys(this.models) as TravelMode[]) {
      this.models[key].visible = key === mode;
    }
    this.modelContainer.rotation.set(0, 0, 0);
    this.modelContainer.position.set(0, 0, 0);
  }

  public getMode(): TravelMode {
    return this.activeMode;
  }

  public setTransform(x: number, y: number, z: number, heading: number): void {
    this.root.position.set(x, y, z);
    // heading=0 -> North (-Z), heading=+PI/2 -> East (+X) => rotY = -heading
    this.root.rotation.y = -heading;
  }

  public update(params: VehicleUpdateParams): void {
    const { dt, elapsed, speed, steerInput, leanAngle, pitchAngle, nightFactor, grounded, braking, worldPos, heading } = params;
    const absSpeed = Math.abs(speed);

    // Subtle smoothing on modelContainer tilt
    const k = Math.min(1, dt * 10);
    this.modelContainer.rotation.z += (leanAngle - this.modelContainer.rotation.z) * k;
    this.modelContainer.rotation.x += (pitchAngle - this.modelContainer.rotation.x) * k;

    if (this.activeMode === 'walk') {
      if (this.walkMixer) {
        let nextClip = 'Idle_Loop';
        let rate = 1.0;
        if (!grounded) {
          nextClip = 'Jump_Loop';
        } else if (absSpeed > 7.2) {
          nextClip = 'Sprint_Loop';
          rate = THREE.MathUtils.clamp(absSpeed / 9.2, 0.75, 1.35);
        } else if (absSpeed > 3.6) {
          nextClip = 'Jog_Fwd_Loop';
          rate = THREE.MathUtils.clamp(absSpeed / 5.2, 0.75, 1.35);
        } else if (absSpeed > 0.25) {
          nextClip = 'Walk_Loop';
          rate = THREE.MathUtils.clamp(absSpeed / 1.9, 0.65, 1.65);
        }
        if (nextClip !== this.activeWalkClip && this.walkActions[nextClip]) {
          const prev = this.walkActions[this.activeWalkClip];
          const cur = this.walkActions[nextClip];
          cur.reset().setEffectiveWeight(1).fadeIn(0.22).play();
          if (prev) prev.fadeOut(0.22);
          this.activeWalkClip = nextClip;
        }
        const curAction = this.walkActions[this.activeWalkClip];
        if (curAction) curAction.timeScale = rate;
        this.walkMixer.update(dt);
      } else if (this.fallbackWalk) {
        const fw = this.fallbackWalk;
        const moveFactor = Math.min(1, absSpeed / 4.5);
        if (moveFactor > 0.05 && grounded) {
          fw.cycle += dt * (4.5 + absSpeed * 1.45);
          const swing = Math.sin(fw.cycle) * 0.65 * moveFactor;
          fw.lLeg.rotation.x = swing + 0.08;
          fw.rLeg.rotation.x = -swing + 0.08;
          const c = Math.cos(fw.cycle);
          fw.lKnee.rotation.x = -(0.12 + Math.max(0, c) * 1.0) * moveFactor;
          fw.rKnee.rotation.x = -(0.12 + Math.max(0, -c) * 1.0) * moveFactor;
          fw.lArm.rotation.x = -swing * 0.85;
          fw.rArm.rotation.x = swing * 0.85;
          fw.body.position.y = Math.abs(Math.sin(fw.cycle)) * 0.07 * moveFactor;
        } else if (!grounded) {
          fw.lLeg.rotation.x = -0.35;
          fw.rLeg.rotation.x = 0.28;
          fw.lArm.rotation.x = -0.6;
          fw.rArm.rotation.x = -0.6;
          fw.body.position.y = 0;
        } else {
          fw.lKnee.rotation.x *= 0.85;
          fw.rKnee.rotation.x *= 0.85;
          fw.lLeg.rotation.x *= 0.85;
          fw.rLeg.rotation.x *= 0.85;
          fw.lArm.rotation.x *= 0.85;
          fw.rArm.rotation.x *= 0.85;
          fw.body.position.y = Math.sin(elapsed * 2.0) * 0.004;
        }
      }
    }

    if (this.activeMode === 'motorbike') {
      if (this.bikeLoaded) {
        const steerAngle = -steerInput * 0.34;
        this.tmpQuat.setFromAxisAngle(this.bikeSteerAxis, steerAngle);
        for (const sp of this.bikeSteerParts) {
          sp.node.quaternion.copy(sp.baseQuat).multiply(this.tmpQuat);
        }
        const wheelSpin = (speed * dt) / 0.21;
        for (const wn of this.bikeWheelNodes) wn.rotation.x -= wheelSpin;

        const headI = nightFactor * 3.8 + 0.15;
        const tailI = (braking ? 6.5 : 0.12) + nightFactor * 2.6;
        for (const m of this.bikeHeadMats) m.emissiveIntensity = headI;
        for (const m of this.bikeTailMats) m.emissiveIntensity = tailI;
        this.bikeRiderMixer?.update(dt * (0.35 + Math.min(0.65, absSpeed * 0.05)));
      } else if (this.fallbackBike) {
        const wheelSpin = (speed * dt) / 0.28;
        for (const w of this.fallbackBike.wheels) w.rotation.x -= wheelSpin;
        this.fallbackBike.fork.rotation.y = -steerInput * 0.34;
        this.fallbackBike.uniforms.uHead.value = (0.35 + nightFactor * 2.6) * 5;
        this.fallbackBike.uniforms.uTail.value = (braking ? 9 : 0.6) + nightFactor * 2.5;
      }
      this.bikeSpotLight.intensity = nightFactor * 28;
    }

    if (this.activeMode === 'car') {
      if (this.carLoaded) {
        const headI = nightFactor * 4.2;
        const tailI = (braking ? 7.5 : 0.0) + nightFactor * 2.8;
        for (const m of this.carHeadMats) m.emissiveIntensity = headI;
        for (const m of this.carTailMats) m.emissiveIntensity = tailI;
        if (this.carSignGlowMat) this.carSignGlowMat.emissiveIntensity = 0.25 + nightFactor * 2.8;
      } else if (this.fallbackCar) {
        const wheelSpin = (speed * dt) / 0.34;
        for (const w of this.fallbackCar.wheels) w.rotation.x -= wheelSpin;
        for (const fw of this.fallbackCar.frontWheels) fw.rotation.y = -steerInput * 0.42;
        this.fallbackCar.uniforms.uHead.value = 0.6 + nightFactor * 12;
        this.fallbackCar.uniforms.uTail.value = (braking ? 11 : 0.3) + nightFactor * 2.6;
      }
      this.carSpotLight.intensity = nightFactor * 46;
    }

    if (this.activeMode === 'boat') {
      if (this.boatRudder) this.boatRudder.rotation.y = steerInput * 0.52;
      if (this.boatProp) this.boatProp.rotation.z += dt * (4 + absSpeed * 3.2);
      this.boatHullGroup.position.y = Math.sin(elapsed * 2.4) * 0.07;
      if (this.boatFlagCloth) M.animateVietnamFlag(this.boatFlagCloth, elapsed, 0, 0.08 + Math.min(0.06, absSpeed * 0.004));
      for (const gm of this.boatGlowMats) gm.emissiveIntensity = 0.45 + nightFactor * 2.2;
      if (this.fallbackBoatLight) this.fallbackBoatLight.emissiveIntensity = 0.8 + nightFactor * 2.4;
      this.boatPilotMixer?.update(dt * 0.65);

      if (absSpeed > 1.2) {
        this.wakeSpawnTimer += dt;
        const interval = Math.max(0.03, 0.11 - absSpeed * 0.003);
        if (this.wakeSpawnTimer >= interval) {
          this.wakeSpawnTimer = 0;
          const fx = Math.sin(heading);
          const fz = -Math.cos(heading);
          const rx = Math.cos(heading);
          const rz = Math.sin(heading);
          const sternX = worldPos.x - fx * 3.1;
          const sternZ = worldPos.z - fz * 3.1;
          const side = Math.random() < 0.5 ? -1 : 1;
          this.spawnWake(
            sternX + rx * side * 0.85,
            0.14,
            sternZ + rz * side * 0.85,
            rx * side * (1.2 + absSpeed * 0.08) - fx * 0.8,
            rz * side * (1.2 + absSpeed * 0.08) - fz * 0.8,
            0.65,
            3.0 + absSpeed * 0.1
          );
        }
      }
    }

    if (this.activeMode === 'plane') {
      if (this.planeRotor) {
        // Spin propeller around local Z axis (we verify in Chrome that rotor_parent Z is forward thrust axis)
        this.planeRotor.rotateOnAxis(this.zAxis, dt * (28 + absSpeed * 1.15));
      }
      if (this.planePropDisc) {
        (this.planePropDisc.material as THREE.MeshBasicMaterial).opacity = THREE.MathUtils.clamp(0.1 + absSpeed * 0.006, 0.08, 0.3);
      }
      if (this.planeAileronL) {
        this.tmpQuat.setFromAxisAngle(this.yAxis, steerInput * 0.36);
        this.planeAileronL.node.quaternion.copy(this.planeAileronL.base).multiply(this.tmpQuat);
      }
      if (this.planeAileronR) {
        this.tmpQuat.setFromAxisAngle(this.yAxis, -steerInput * 0.36);
        this.planeAileronR.node.quaternion.copy(this.planeAileronR.base).multiply(this.tmpQuat);
      }
      if (this.planeElevatorL) {
        this.tmpQuat.setFromAxisAngle(this.yAxis, -pitchAngle * 0.75);
        this.planeElevatorL.node.quaternion.copy(this.planeElevatorL.base).multiply(this.tmpQuat);
      }
      if (this.planeElevatorR) {
        this.tmpQuat.setFromAxisAngle(this.yAxis, -pitchAngle * 0.75);
        this.planeElevatorR.node.quaternion.copy(this.planeElevatorR.base).multiply(this.tmpQuat);
      }
      if (this.planeRudder) {
        this.tmpQuat.setFromAxisAngle(this.xAxis, steerInput * 0.34);
        this.planeRudder.node.quaternion.copy(this.planeRudder.base).multiply(this.tmpQuat);
      }

      const strobeOn = Math.sin(elapsed * 9.0) > 0.72;
      const tailOn = Math.sin(elapsed * 6.0 + 1.2) > 0.78;
      this.planeRedStrobe.color.setHex(strobeOn ? 0xff3b30 : 0x8a1c17);
      this.planeGreenStrobe.color.setHex(strobeOn ? 0x34f57a : 0x166e37);
      this.planeTailStrobe.color.setHex(tailOn ? 0xffffff : 0x99aabb);

      if (absSpeed > 14 && !grounded) {
        this.contrailSpawnTimer += dt;
        if (this.contrailSpawnTimer >= 0.05) {
          this.contrailSpawnTimer = 0;
          const rx = Math.cos(heading);
          const rz = Math.sin(heading);
          for (const side of [-1, 1]) {
            this.spawnContrail(
              worldPos.x + rx * side * 5.2,
              worldPos.y + 1.9,
              worldPos.z + rz * side * 5.2
            );
          }
        }
      }
    }

    this.updateParticles(dt, this.wakeParticles, this.wakeMesh, true);
    this.updateParticles(dt, this.contrailParticles, this.contrailMesh, false);
  }

  private async loadAllModels(): Promise<void> {
    await Promise.allSettled([
      this.loadWalkerGLB(),
      this.loadMotorbikeGLB(),
      this.loadCarGLB(),
      this.loadBoatGLB(),
      this.loadPlaneGLB(),
    ]);
  }

  private replaceModeContents(mode: TravelMode, keepObjects: THREE.Object3D[], addObj: THREE.Object3D): void {
    const root = this.models[mode];
    const keepSet = new Set(keepObjects);
    for (let i = root.children.length - 1; i >= 0; i--) {
      const ch = root.children[i];
      if (!keepSet.has(ch)) {
        ch.traverse((o) => {
          const m = o as THREE.Mesh;
          if (m.isMesh) m.geometry?.dispose();
        });
        root.remove(ch);
      }
    }
    root.add(addObj);
  }

  // ---------------------------------------------------------------------------
  // Real GLB Loaders & Da Nang Customizations
  // ---------------------------------------------------------------------------

  private async loadWalkerGLB(): Promise<void> {
    const m = MODEL_MANIFEST.walkerAnimated;
    const inst = await instantiateModel(m.url, {
      rotateY: Math.PI, // raw Quaternius UAL1 faces +Z -> rotate to -Z forward
      targetHeight: m.targetHeight,
      groundY: 0,
      skinned: true,
    });
    if (this.disposed) return;

    styleWalkerMaterial(inst.group, {
      shirt: 0xe6e0d2, // breathable Da Nang cream linen
      collar: 0x1e6b78, // coastal teal trim
      shorts: 0x26384d, // navy chino shorts
      skin: 0xc8926e,
      shoes: 0xededeb,
      hair: 0x171412,
      key: 'player-walk',
    });

    // Attach woven Vietnamese nón lá conical straw hat cleanly to Head bone
    const headBone = inst.group.getObjectByName('Head');
    if (headBone) {
      const nonLa = M.createNonLaMesh(0.95);
      // Local Y points up along head axis on Quaternius UAL1 Head bone
      nonLa.position.set(0, 0.145, 0.005);
      nonLa.rotation.x = -0.05;
      headBone.add(nonLa);
    }

    const mixer = new THREE.AnimationMixer(inst.group);
    const actions: Record<string, THREE.AnimationAction> = {};
    for (const clip of inst.animations) {
      actions[clip.name] = mixer.clipAction(clip);
    }
    const idle = actions['Idle_Loop'];
    if (idle) {
      idle.play();
      this.activeWalkClip = 'Idle_Loop';
    }
    mixer.update(0.016);

    this.walkMixer = mixer;
    this.walkActions = actions;
    this.fallbackWalk = null;
    this.replaceModeContents('walk', [], inst.group);
  }

  private async loadMotorbikeGLB(): Promise<void> {
    const m = MODEL_MANIFEST.vespa;
    const [bike, riderInst] = await Promise.all([
      instantiateModel(m.url, {
        rotateY: m.rotateY,
        targetLength: m.targetLength,
        groundY: 0,
        repaintMaterials: {
          'silver grey paint': '#b81d24', // iconic Vietnamese crimson
          'white vinyl': '#7a4a2b', // classic cognac saddle leather
        },
        clearcoatMaterials: ['silver grey paint'],
        emissiveMaterials: ['headlamp glass', 'rear light'],
      }),
      instantiateModel(MODEL_MANIFEST.walkerAnimated.url, {
        rotateY: Math.PI,
        targetHeight: 1.72,
        groundY: 0,
        skinned: true,
      }),
    ]);
    if (this.disposed) return;

    const headMats: THREE.MeshStandardMaterial[] = [];
    const tailMats: THREE.MeshStandardMaterial[] = [];
    for (const em of bike.emissiveMats) {
      if (em.name === 'headlamp glass') {
        em.emissive.setHex(0xffebc2);
        em.opacity = 0.85;
        em.emissiveIntensity = 0.8;
        headMats.push(em);
      } else if (em.name === 'rear light') {
        em.emissive.setHex(0xff1a1a);
        em.opacity = 0.92;
        em.emissiveIntensity = 0.7;
        tailMats.push(em);
      }
    }

    // Collect steering nodes & fold up centre stand (GLTFLoader strips ':' from node names!)
    const steerParts: SteerPart[] = [];
    const wheelNodes: THREE.Object3D[] = [];
    bike.group.traverse((obj) => {
      if (obj.name.endsWith('steering')) {
        steerParts.push({ node: obj, baseQuat: obj.quaternion.clone() });
      }
      // Hide parked centre-stand while riding so nothing scrapes asphalt
      if (obj.name.includes('centre-stand') || obj.name.includes('stand-shoe')) {
        obj.visible = false;
      }
      if (/^(tyre-rearmesh|wheel-rearmesh)$/i.test(obj.name)) {
        wheelNodes.push(obj);
      }
    });

    // Style & seat the real Quaternius rigged rider on the Vespa saddle
    styleWalkerMaterial(riderInst.group, {
      shirt: 0x203a4f,
      collar: 0xb81d24,
      shorts: 0x1e2228,
      skin: 0xc8926e,
      shoes: 0xe6e4de,
      hair: 0x171412,
      longPants: true,
      key: 'bike-rider',
    });

    const riderHead = riderInst.group.getObjectByName('Head');
    if (riderHead) {
      const helmet = M.createHalfHelmetMesh(0x1e293b);
      helmet.position.set(0, 0.125, -0.008);
      helmet.rotation.x = 0.04;
      riderHead.add(helmet);
    }

    const riderMixer = new THREE.AnimationMixer(riderInst.group);
    const driveClip = riderInst.animations.find((c) => c.name === 'Driving_Loop')
      ?? riderInst.animations.find((c) => c.name === 'Sitting_Idle_Loop');
    if (driveClip) {
      riderMixer.clipAction(driveClip).play();
      riderMixer.update(0.15);
    }

    // Position rider cleanly ON TOP of Vespa cognac saddle with hands gripping handlebars
    riderInst.group.position.set(0, 0.18, 0.02);
    riderInst.group.rotation.x = -0.08;

    const wrap = new THREE.Group();
    wrap.add(bike.group, riderInst.group);

    this.bikeSteerParts = steerParts;
    this.bikeWheelNodes = wheelNodes;
    this.bikeHeadMats = headMats;
    this.bikeTailMats = tailMats;
    this.bikeRiderMixer = riderMixer;
    this.bikeLoaded = true;
    this.fallbackBike = null;
    this.replaceModeContents('motorbike', [this.bikeSpotLight, this.bikeSpotLight.target], wrap);
  }

  private async loadCarGLB(): Promise<void> {
    const m = MODEL_MANIFEST.hondaCity;
    const car = await instantiateModel(m.url, {
      rotateY: m.rotateY,
      targetLength: m.targetLength,
      groundY: 0,
      repaintMaterials: {
        Body: '#008B45', // iconic Da Nang Mai Linh emerald green!
      },
      clearcoatMaterials: ['Body'],
      emissiveMaterials: ['Lamp_1Material', 'TransLampu'],
    });
    if (this.disposed) return;

    const headMats: THREE.MeshStandardMaterial[] = [];
    const tailMats: THREE.MeshStandardMaterial[] = [];
    for (const em of car.emissiveMats) {
      if (em.name === 'Lamp_1Material') {
        em.emissive.setHex(0xfff0d0);
        em.emissiveIntensity = 0; // off in bright daylight so grille/plate decals stay crisp!
        headMats.push(em);
      } else {
        em.emissive.setHex(0xfff0d0);
        em.emissiveIntensity = 0;
        headMats.push(em);
      }
    }

    // Flush-fitted ruby red rear taillight LED overlays tucked inside tail lamp housings
    const brakeMat = new THREE.MeshStandardMaterial({
      color: 0x8f1111,
      emissive: 0xff1e1e,
      emissiveIntensity: 0,
      roughness: 0.18,
    });
    tailMats.push(brakeMat);
    for (const side of [-1, 1]) {
      const strip = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.045, 0.018), brakeMat);
      strip.position.set(side * 0.56, 0.87, 1.98);
      strip.rotation.y = side * -0.22;
      car.group.add(strip);
    }

    // Crisp illuminated Mai Linh emerald rooftop taxi sign
    const sign = M.createMaiLinhSignMesh();
    sign.group.position.set(0, car.size.y - 0.025, 0.04);
    car.group.add(sign.group);

    this.carHeadMats = headMats;
    this.carTailMats = tailMats;
    this.carSignGlowMat = sign.glowMat;
    this.carLoaded = true;
    this.fallbackCar = null;
    this.replaceModeContents('car', [this.carSpotLight, this.carSpotLight.target], car.group);
  }

  private async loadBoatGLB(): Promise<void> {
    const m = MODEL_MANIFEST.fastFerry;
    const [boat, pilotInst] = await Promise.all([
      instantiateModel(m.url, {
        rotateY: m.rotateY,
        targetLength: 7.4,
        groundY: -0.52, // sit keel solidly below waterline when root.y = 0.25
      }),
      instantiateModel(MODEL_MANIFEST.walkerAnimated.url, {
        rotateY: Math.PI,
        targetHeight: 1.66,
        groundY: 0,
        skinned: true,
      }),
    ]);
    if (this.disposed) return;

    // Subtle crisp satin marine finish
    boat.group.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      const ms = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const mat of ms) {
        const std = mat as THREE.MeshStandardMaterial;
        std.roughness = 0.36;
        std.metalness = 0.14;
      }
    });

    const hull = new THREE.Group();
    hull.add(boat.group);

    // Coastal turquoise night accent LED strip cleanly along upper cabin roof rail (zero hull z-fighting!)
    const glowMats: THREE.MeshStandardMaterial[] = [];
    const stripMat = new THREE.MeshStandardMaterial({
      color: 0x08d9d6,
      emissive: 0x08d9d6,
      emissiveIntensity: 0.65,
      roughness: 0.2,
    });
    glowMats.push(stripMat);
    for (const s of [-1, 1]) {
      const strip = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.05, 4.9), stripMat);
      strip.position.set(s * 0.86, 0.72, 0.55);
      hull.add(strip);
    }

    // Navigation lights flush on wheelhouse roof corners + masthead light on short stainless mast
    const nav = (hex: number, x: number, y: number, z: number) => {
      const nm = new THREE.MeshStandardMaterial({ color: hex, emissive: hex, emissiveIntensity: 1.1, roughness: 0.2 });
      glowMats.push(nm);
      const b = new THREE.Mesh(new THREE.SphereGeometry(0.042, 10, 8), nm);
      b.position.set(x, y, z);
      hull.add(b);
    };
    const mastMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, metalness: 0.85, roughness: 0.25 });
    const navMast = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.48, 8), mastMat);
    navMast.position.set(0, 1.32, -0.58);
    hull.add(navMast);
    nav(0xff2e2e, -0.46, 1.13, -0.55);
    nav(0x28f070, 0.46, 1.13, -0.55);
    nav(0xfff4d4, 0, 1.58, -0.58);

    // Stern Vietnamese red-star flag on stainless mast mounted flush to rear deck
    const flag = M.createVietnamFlagMesh(0.95, 0.62, 1.45);
    flag.group.position.set(0, 0.84, boat.size.z * 0.45);
    hull.add(flag.group);

    // Aft open helm bench & steering console so pilot sits cleanly behind controls with zero floating!
    const helmGroup = new THREE.Group();
    helmGroup.position.set(0, 0.84, 1.72);
    const consoleMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.42, metalness: 0.1 });
    const cushionMat = new THREE.MeshStandardMaterial({ color: 0x1e3a5f, roughness: 0.72 });
    const seatBase = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.38, 0.52), consoleMat);
    seatBase.position.set(0, 0.19, 0.16);
    const seatCush = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.08, 0.50), cushionMat);
    seatCush.position.set(0, 0.42, 0.16);
    const seatBack = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.36, 0.08), cushionMat);
    seatBack.position.set(0, 0.59, 0.38);
    const helmPed = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.56, 0.28), consoleMat);
    helmPed.position.set(0, 0.28, -0.44);
    const wheelRing = new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.018, 8, 18), mastMat);
    wheelRing.position.set(0, 0.60, -0.26);
    wheelRing.rotation.x = -0.55;
    helmGroup.add(seatBase, seatCush, seatBack, helmPed, wheelRing);
    hull.add(helmGroup);

    // Stern rudder & spinning bronze/steel prop cleanly below waterline behind transom
    const rudderGroup = new THREE.Group();
    rudderGroup.position.set(0, -0.25, boat.size.z * 0.48);
    const blade = new THREE.Mesh(
      new THREE.BoxGeometry(0.05, 0.42, 0.32),
      new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.7, roughness: 0.35 })
    );
    blade.position.z = 0.16;
    rudderGroup.add(blade);
    const prop = new THREE.Mesh(
      new THREE.BoxGeometry(0.42, 0.08, 0.04),
      new THREE.MeshStandardMaterial({ color: 0xd4a438, metalness: 0.9, roughness: 0.22 })
    );
    prop.position.set(0, 0.02, -0.05);
    rudderGroup.add(prop);
    hull.add(rudderGroup);

    // Seated pilot cleanly on the cushioned helm seat
    styleWalkerMaterial(pilotInst.group, {
      shirt: 0xf4f5f2,
      collar: 0x164e63,
      shorts: 0x1e3a5f,
      skin: 0xc8926e,
      shoes: 0x1e2228,
      hair: 0x171412,
      key: 'boat-pilot',
    });
    const pilotMixer = new THREE.AnimationMixer(pilotInst.group);
    const sitClip = pilotInst.animations.find((c) => c.name === 'Driving_Loop') ?? pilotInst.animations.find((c) => c.name === 'Sitting_Idle_Loop');
    if (sitClip) {
      pilotMixer.clipAction(sitClip).play();
      pilotMixer.update(0.1);
    }
    pilotInst.group.scale.setScalar(0.84);
    pilotInst.group.position.set(0, 0.90, 1.88);
    hull.add(pilotInst.group);

    this.boatHullGroup = hull;
    this.boatFlagCloth = flag.cloth;
    this.boatRudder = rudderGroup;
    this.boatProp = prop;
    this.boatGlowMats = glowMats;
    this.boatPilotMixer = pilotMixer;
    this.boatLoaded = true;
    this.fallbackBoatLight = null;
    this.replaceModeContents('boat', [], hull);
  }

  private async loadPlaneGLB(): Promise<void> {
    const m = MODEL_MANIFEST.airplane;
    const plane = await instantiateModel(m.url, {
      rotateY: m.rotateY,
      targetLength: 10.6, // matches 11m wingspan & contrail tips ±5.2m
      groundY: 0.62, // elevates belly cleanly above twin seaplane floats resting at y=0
    });
    if (this.disposed) return;

    // Hide wheeled landing gear & capture animated control surfaces (GLTFLoader strips '.' from names!)
    // Upgrade Sketchbook airplane.glb finish with glossy pearl-white clearcoat, charcoal propeller,
    // and Da Nang coastal blue trim accents matching the twin seaplane floats.
    const hullCoat = new THREE.MeshPhysicalMaterial({
      color: 0xf4f7fa,
      roughness: 0.28,
      metalness: 0.18,
      clearcoat: 0.85,
      clearcoatRoughness: 0.12,
    });
    const trimBlue = new THREE.MeshPhysicalMaterial({
      color: 0x0b5ea8,
      roughness: 0.26,
      metalness: 0.26,
      clearcoat: 0.9,
      clearcoatRoughness: 0.1,
    });
    const propMat = new THREE.MeshStandardMaterial({
      color: 0x262d36,
      roughness: 0.36,
      metalness: 0.58,
    });
    plane.group.traverse((obj) => {
      if (/^wheel_fl/i.test(obj.name)) {
        obj.visible = false;
        return;
      }
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      const pname = mesh.parent?.name ?? '';
      if (/^rotor/i.test(mesh.name) || /^rotor/i.test(pname)) {
        mesh.material = propMat;
      } else if (/^(rudder|aileron|elevator)/i.test(mesh.name) || /^(rudder|aileron|elevator)/i.test(pname)) {
        mesh.material = trimBlue;
      } else {
        mesh.material = hullCoat;
      }
    });

    const rotorNode = plane.group.getObjectByName('rotor_parent') ?? plane.group.getObjectByName('rotor') ?? null;
    const aileronL = plane.group.getObjectByName('aileron_parentL') ?? plane.group.getObjectByName('aileronL');
    const aileronR = plane.group.getObjectByName('aileron_parentR') ?? plane.group.getObjectByName('aileronR');
    const elevatorL = plane.group.getObjectByName('elevator_parentL') ?? plane.group.getObjectByName('elevatorL');
    const elevatorR = plane.group.getObjectByName('elevator_parentR') ?? plane.group.getObjectByName('elevatorR');
    const rudder = plane.group.getObjectByName('rudder_parent') ?? plane.group.getObjectByName('rudder');

    // Subtle radial-gradient blurred spinning prop disc
    let propDisc: THREE.Mesh | null = null;
    if (rotorNode) {
      const wp = new THREE.Vector3();
      rotorNode.getWorldPosition(wp);
      const discCanvas = document.createElement('canvas');
      discCanvas.width = discCanvas.height = 128;
      const dctx = discCanvas.getContext('2d')!;
      const grad = dctx.createRadialGradient(64, 64, 8, 64, 64, 64);
      grad.addColorStop(0, 'rgba(30,36,44,0.0)');
      grad.addColorStop(0.65, 'rgba(40,48,58,0.22)');
      grad.addColorStop(0.95, 'rgba(220,230,240,0.28)');
      grad.addColorStop(1, 'rgba(30,36,44,0.0)');
      dctx.fillStyle = grad;
      dctx.fillRect(0, 0, 128, 128);
      const dtex = new THREE.CanvasTexture(discCanvas);
      propDisc = new THREE.Mesh(
        new THREE.CircleGeometry(1.52, 36),
        new THREE.MeshBasicMaterial({
          map: dtex,
          transparent: true,
          opacity: 0.35,
          side: THREE.DoubleSide,
          depthWrite: false,
        })
      );
      propDisc.position.set(wp.x, wp.y, wp.z - 0.05);
      plane.group.add(propDisc);
    }

    // Kitbash twin sculpted aerodynamic seaplane pontoons/floats + struts cleanly beneath fuselage
    const floats = this.buildSeaplaneFloats();
    plane.group.add(floats);

    // Wingtip & tail aviation nav strobes seated accurately on scaled wing/fin tips
    this.planeRedStrobe = new THREE.MeshBasicMaterial({ color: 0xff3b30 });
    this.planeGreenStrobe = new THREE.MeshBasicMaterial({ color: 0x34f57a });
    this.planeTailStrobe = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const bulb = (mat: THREE.Material, x: number, y: number, z: number) => {
      const b = new THREE.Mesh(new THREE.SphereGeometry(0.062, 10, 8), mat);
      b.position.set(x, y, z);
      plane.group.add(b);
    };
    bulb(this.planeRedStrobe, -5.24, 2.20, -0.34);
    bulb(this.planeGreenStrobe, 5.24, 2.20, -0.34);
    bulb(this.planeTailStrobe, 0, 5.18, 3.38);

    this.planeRotor = rotorNode;
    this.planePropDisc = propDisc;
    this.planeAileronL = aileronL ? { node: aileronL, base: aileronL.quaternion.clone() } : null;
    this.planeAileronR = aileronR ? { node: aileronR, base: aileronR.quaternion.clone() } : null;
    this.planeElevatorL = elevatorL ? { node: elevatorL, base: elevatorL.quaternion.clone() } : null;
    this.planeElevatorR = elevatorR ? { node: elevatorR, base: elevatorR.quaternion.clone() } : null;
    this.planeRudder = rudder ? { node: rudder, base: rudder.quaternion.clone() } : null;
    this.planeLoaded = true;
    this.replaceModeContents('plane', [], plane.group);
  }

  /** Sculpted twin Da Nang coastal seaplane floats/pontoons resting at y=0, mounted via airfoil struts. */
  private buildSeaplaneFloats(): THREE.Group {
    const g = new THREE.Group();
    const hullMat = new THREE.MeshPhysicalMaterial({
      color: 0xeef2f5,
      roughness: 0.28,
      metalness: 0.22,
      clearcoat: 0.85,
      clearcoatRoughness: 0.12,
    });
    const stripeMat = new THREE.MeshPhysicalMaterial({
      color: 0x0b5ea8,
      roughness: 0.26,
      metalness: 0.28,
      clearcoat: 0.9,
    });
    const deckPadMat = new THREE.MeshStandardMaterial({ color: 0x22262b, roughness: 0.88 });
    const strutMat = new THREE.MeshStandardMaterial({ color: 0x9aa4b0, metalness: 0.72, roughness: 0.3 });

    const floatGeo = M.loft(
      [
        { c: [0, 0.34, -2.95], rx: 0.03, ry: 0.03 },
        { c: [0, 0.29, -2.6], rx: 0.17, ry: 0.16, n: 2.3 },
        { c: [0, 0.25, -1.6], rx: 0.28, ry: 0.25, n: 2.8 },
        { c: [0, 0.24, 0.25], rx: 0.28, ry: 0.24, n: 2.8 },
        { c: [0, 0.29, 0.45], rx: 0.26, ry: 0.19, n: 2.6 }, // hydroplaning step
        { c: [0, 0.36, 2.35], rx: 0.10, ry: 0.11 },
        { c: [0, 0.38, 2.65], rx: 0.03, ry: 0.04 },
      ],
      'z',
      20
    );

    const makeStrut = (a: THREE.Vector3, b: THREE.Vector3, r: number) => {
      const len = a.distanceTo(b);
      const s = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 8), strutMat);
      s.position.copy(a).addScaledVector(b.clone().sub(a), 0.5);
      s.quaternion.setFromUnitVectors(this.yAxis, b.clone().sub(a).normalize());
      s.castShadow = true;
      return s;
    };

    for (const side of [-1, 1]) {
      const fx = side * 1.15;
      const pontoon = new THREE.Mesh(floatGeo, hullMat);
      pontoon.position.x = fx;
      pontoon.castShadow = true;
      pontoon.receiveShadow = true;
      g.add(pontoon);

      // Coastal blue waterline accent stripe along outer flank
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.075, 4.4), stripeMat);
      stripe.position.set(fx + side * 0.275, 0.29, -0.2);
      g.add(stripe);

      // Black rubber bow bumper & non-slip top walkway pad
      const bumper = new THREE.Mesh(new THREE.SphereGeometry(0.08, 10, 8), deckPadMat);
      bumper.position.set(fx, 0.33, -2.92);
      g.add(bumper);

      const pad = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.025, 2.1), deckPadMat);
      pad.position.set(fx, 0.49, -0.5);
      g.add(pad);

      // Streamlined struts terminating cleanly inside fuselage belly & nose/main gear brackets
      g.add(makeStrut(new THREE.Vector3(fx, 0.44, -1.95), new THREE.Vector3(side * 0.12, 0.98, -2.18), 0.03));
      g.add(makeStrut(new THREE.Vector3(fx, 0.44, 0.06), new THREE.Vector3(side * 0.7, 0.98, 0.06), 0.036));
      g.add(makeStrut(new THREE.Vector3(fx, 0.44, -1.25), new THREE.Vector3(side * 0.7, 0.98, 0.06), 0.024));
      g.add(makeStrut(new THREE.Vector3(fx, 0.44, -1.25), new THREE.Vector3(side * 0.12, 0.98, -2.18), 0.022));
    }

    // Horizontal aluminum spreader bars joining twin floats at nose & main gear stations
    g.add(makeStrut(new THREE.Vector3(-1.15, 0.42, -1.95), new THREE.Vector3(1.15, 0.42, -1.95), 0.03));
    g.add(makeStrut(new THREE.Vector3(-1.15, 0.42, 0.06), new THREE.Vector3(1.15, 0.42, 0.06), 0.032));
    return g;
  }

  // ---------------------------------------------------------------------------
  // Lightweight Procedural Fallbacks (replaced asynchronously on load)
  // ---------------------------------------------------------------------------

  private static mesh(geo: THREE.BufferGeometry, mat: THREE.Material): THREE.Mesh {
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = m.receiveShadow = true;
    return m;
  }

  private buildWalkFallback(): THREE.Group {
    const g = new THREE.Group();
    const body = new THREE.Group();
    g.add(body);
    const { mat } = M.createModelMaterial({ paint: new THREE.Color('#c9c4b6') });
    const h = M.human({ hat: 'nonla', pack: false });
    body.add(Vehicles.mesh(h.torso, mat));
    const leg = (x: number): [THREE.Group, THREE.Group] => {
      const hip = new THREE.Group();
      hip.position.set(x, 0.9, 0);
      hip.add(Vehicles.mesh(h.thigh, mat));
      const knee = new THREE.Group();
      knee.position.set(0, -0.42, -0.012);
      knee.add(Vehicles.mesh(h.shin, mat));
      hip.add(knee);
      body.add(hip);
      return [hip, knee];
    };
    const [lLeg, lKnee] = leg(-0.088);
    const [rLeg, rKnee] = leg(0.088);
    const arm = (x: number): THREE.Group => {
      const p = new THREE.Group();
      p.position.set(x, 1.385, 0);
      p.rotation.z = Math.sign(x) * 0.1;
      p.add(Vehicles.mesh(h.arm, mat));
      body.add(p);
      return p;
    };
    this.fallbackWalk = { body, lLeg, rLeg, lKnee, rKnee, lArm: arm(-0.192), rArm: arm(0.192), cycle: 0 };
    return g;
  }

  private buildMotorbikeFallback(): THREE.Group {
    const g = new THREE.Group();
    const { mat, uniforms } = M.createModelMaterial({ paint: new THREE.Color('#b81d24') });
    const s = M.scooter();
    g.add(Vehicles.mesh(s.body, mat));
    const fork = new THREE.Group();
    fork.position.set(...M.SCOOTER_FORK);
    fork.add(Vehicles.mesh(s.fork, mat));
    const front = Vehicles.mesh(s.wheel, mat);
    fork.add(front);
    const rear = Vehicles.mesh(s.wheel, mat);
    rear.position.set(...M.SCOOTER_REAR);
    g.add(fork, rear);
    this.fallbackBike = { fork, wheels: [front, rear], uniforms };
    return g;
  }

  private buildCarFallback(): THREE.Group {
    const g = new THREE.Group();
    const { mat, uniforms } = M.createModelMaterial({ car: true, paint: new THREE.Color('#008B45') });
    g.add(Vehicles.mesh(M.carBody(), mat));
    const wm = M.createModelMaterial().mat;
    const wg = M.wheel(0.335, 0.225, 10);
    const wheels: THREE.Object3D[] = [];
    const frontWheels: THREE.Group[] = [];
    M.CAR_WHEELS.forEach((p, i) => {
      const pivot = new THREE.Group();
      pivot.position.set(...p);
      const w = Vehicles.mesh(wg, wm);
      pivot.add(w);
      g.add(pivot);
      wheels.push(w);
      if (i < 2) frontWheels.push(pivot);
    });
    this.fallbackCar = { frontWheels, wheels, uniforms };
    return g;
  }

  private buildBoatFallback(): THREE.Group {
    const g = new THREE.Group();
    this.boatHullGroup = new THREE.Group();
    g.add(this.boatHullGroup);
    const { mat } = M.createModelMaterial({ paint: new THREE.Color('#e9eaea') });
    const hull = Vehicles.mesh(M.speedboat(), mat);
    hull.position.y = -0.12;
    this.boatHullGroup.add(hull);
    this.fallbackBoatLight = new THREE.MeshStandardMaterial({ color: 0xfff0d0, emissive: 0xffd9a0, emissiveIntensity: 0.5 });
    return g;
  }

  private buildPlaneFallback(): THREE.Group {
    const g = new THREE.Group();
    const { mat } = M.createModelMaterial({ paint: new THREE.Color('#e8e9e8') });
    g.add(Vehicles.mesh(M.seaplane(), mat));
    this.planeRedStrobe = new THREE.MeshBasicMaterial({ color: 0xff3b30 });
    this.planeGreenStrobe = new THREE.MeshBasicMaterial({ color: 0x34f57a });
    this.planeTailStrobe = new THREE.MeshBasicMaterial({ color: 0xffffff });
    return g;
  }

  // ---------------------------------------------------------------------------
  // Particle helpers
  // ---------------------------------------------------------------------------

  private spawnWake(x: number, y: number, z: number, vx: number, vz: number, startScale: number, endScale: number): void {
    const p = this.wakeParticles.find((item) => !item.active);
    if (!p) return;
    p.active = true;
    p.age = 0;
    p.maxAge = 1.35 + Math.random() * 0.4;
    p.pos.set(x, y, z);
    p.vel.set(vx, 0, vz);
    p.startScale = startScale;
    p.endScale = endScale;
  }

  private spawnContrail(x: number, y: number, z: number): void {
    const p = this.contrailParticles.find((item) => !item.active);
    if (!p) return;
    p.active = true;
    p.age = 0;
    p.maxAge = 1.9 + Math.random() * 0.4;
    p.pos.set(x, y, z);
    p.vel.set((Math.random() - 0.5) * 0.6, (Math.random() - 0.5) * 0.3, (Math.random() - 0.5) * 0.6);
    p.startScale = 0.35;
    p.endScale = 2.0;
  }

  private updateParticles(dt: number, list: Particle[], mesh: THREE.InstancedMesh, flat: boolean): void {
    let dirty = false;
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      if (!p.active) continue;
      dirty = true;
      p.age += dt;
      if (p.age >= p.maxAge) {
        p.active = false;
        this.dummy.scale.set(0, 0, 0);
        this.dummy.updateMatrix();
        mesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }
      const t = p.age / p.maxAge;
      p.pos.addScaledVector(p.vel, dt);
      const easeOut = 1 - Math.pow(1 - t, 2);
      const fade = 1 - t;
      const s = THREE.MathUtils.lerp(p.startScale, p.endScale, easeOut) * Math.min(1, fade * 2.2);
      this.dummy.position.copy(p.pos);
      this.dummy.rotation.set(0, 0, 0);
      if (flat) this.dummy.scale.set(s, 1, s);
      else this.dummy.scale.setScalar(s);
      this.dummy.updateMatrix();
      mesh.setMatrixAt(i, this.dummy.matrix);
    }
    if (dirty) mesh.instanceMatrix.needsUpdate = true;
  }

  public dispose(): void {
    this.disposed = true;
    this.walkMixer?.stopAllAction();
    this.bikeRiderMixer?.stopAllAction();
    this.boatPilotMixer?.stopAllAction();
    this.root.removeFromParent();
    this.effectsGroup.removeFromParent();
  }
}

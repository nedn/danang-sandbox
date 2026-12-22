import * as THREE from 'three';
import type { TravelMode } from '../core/types';
import * as M from '../render/models';
import { instantiateModel, loadGLTF, MODEL_MANIFEST } from '../render/gltfAssets';
import { createFleetMaterial, loadFleetParts, mergeSurf, surf, type FleetUniforms } from '../render/fleet';
import { buildFishingBoat } from '../render/daNangFleet';
import { applyClip, dressRig, loadClips, loadRig, reach, seatRig, type Rig } from '../render/people';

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

/**
 * Player avatar & vehicles for all 5 Da Nang travel modes: motion-captured pedestrian in a nón lá, step-through
 * scooter with a posed rider, Mai Linh Honda City taxi, blue wooden fishing boat with painted eyes, floatplane.
 * Local mesh forward convention: -Z = forward, +X = right, +Y = up.
 */
export class Vehicles {
  public readonly root = new THREE.Group();
  public readonly modelContainer = new THREE.Group();
  public readonly effectsGroup = new THREE.Group();

  private readonly models: Record<TravelMode, THREE.Group>;
  private activeMode: TravelMode = 'motorbike';
  private disposed = false;

  // Walk mode
  private walkMixer: THREE.AnimationMixer | null = null;
  private walkActions: Record<string, THREE.AnimationAction> = {};
  private activeWalkClip = '';

  // Motorbike mode
  private bikeSpotLight!: THREE.SpotLight;
  private bike: {
    steer: THREE.Group;
    wheels: THREE.Object3D[];
    uniforms: FleetUniforms;
    rig: Rig;
    arms: { bone: THREE.Bone; base: THREE.Quaternion }[];
    angle: number;
  } | null = null;

  // Car mode (honda-city.glb + Mai Linh livery)
  private carSpotLight!: THREE.SpotLight;
  private carHeadMats: THREE.MeshStandardMaterial[] = [];
  private carTailMats: THREE.MeshStandardMaterial[] = [];
  private carSignGlowMat: THREE.MeshStandardMaterial | null = null;
  private carLoaded = false;

  // Boat mode
  private boatHullGroup!: THREE.Group;
  private boatFlagCloth: THREE.Mesh | null = null;
  private boatRudder: THREE.Object3D | null = null;
  private boatUniforms: FleetUniforms | null = null;
  private boatMixer: THREE.AnimationMixer | null = null;

  // Plane mode
  private planeRotor: THREE.Object3D | null = null;
  private planePropDisc: THREE.Mesh | null = null;
  private planeRedStrobe!: THREE.MeshBasicMaterial;
  private planeGreenStrobe!: THREE.MeshBasicMaterial;
  private planeTailStrobe!: THREE.MeshBasicMaterial;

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
    const contrailGeo = new THREE.IcosahedronGeometry(0.6, 2);
    const contrailMat = new THREE.MeshBasicMaterial({
      color: 0xf8fbff,
      transparent: true,
      opacity: 0.3,
      depthWrite: false,
    });
    // vapour puffs: fade towards the silhouette instead of showing hard discs
    contrailMat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vPN; varying vec3 vPV;')
        .replace('#include <project_vertex>', '#include <project_vertex>\nvPN = normalize(mat3(modelViewMatrix) * mat3(instanceMatrix) * position); vPV = mvPosition.xyz;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vPN; varying vec3 vPV;')
        .replace('#include <color_fragment>', '#include <color_fragment>\nfloat pf = max(0.0, dot(normalize(vPN), -normalize(vPV))); diffuseColor.a *= pf * pf * pf;');
    };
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
        // rates follow each clip's captured ground speed so feet do not skate
        let nextClip = 'm_idle';
        let rate = 1.0;
        if (!grounded) {
          nextClip = 'm_sprint';
          rate = 0.12;
        } else if (absSpeed > 5.2) {
          nextClip = 'm_sprint';
          rate = THREE.MathUtils.clamp(absSpeed / 4.6, 0.8, 1.7);
        } else if (absSpeed > 2.3) {
          nextClip = 'm_run';
          rate = THREE.MathUtils.clamp(absSpeed / 2.6, 0.8, 1.7);
        } else if (absSpeed > 0.2) {
          nextClip = 'm_walk';
          rate = THREE.MathUtils.clamp(absSpeed / 1.41, 0.5, 1.6);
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
      if (this.bike) {
        const bk = this.bike;
        for (const w of bk.wheels) w.rotation.x -= (speed * dt) / 0.212;
        const angle = -steerInput * 0.34;
        if (Math.abs(angle - bk.angle) > 0.004) this.steerBike(angle);
        bk.uniforms.uHead.value = nightFactor * 5 + 0.25;
        bk.uniforms.uTail.value = (braking ? 3 : 0.05) + nightFactor * 1.1;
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
      this.boatHullGroup.position.y = Math.sin(elapsed * 2.4) * 0.07;
      if (this.boatFlagCloth) M.animateVietnamFlag(this.boatFlagCloth, elapsed, 0, 0.08 + Math.min(0.06, absSpeed * 0.004));
      if (this.boatUniforms) this.boatUniforms.uNeon.value = nightFactor * 3.2;
      if (this.fallbackBoatLight) this.fallbackBoatLight.emissiveIntensity = 0.8 + nightFactor * 2.4;
      this.boatMixer?.update(dt);

      if (absSpeed > 1.2) {
        this.wakeSpawnTimer += dt;
        const interval = Math.max(0.03, 0.11 - absSpeed * 0.003);
        if (this.wakeSpawnTimer >= interval) {
          this.wakeSpawnTimer = 0;
          const fx = Math.sin(heading);
          const fz = -Math.cos(heading);
          const rx = Math.cos(heading);
          const rz = Math.sin(heading);
          const sternX = worldPos.x - fx * 4.3;
          const sternZ = worldPos.z - fz * 4.3;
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
        this.planeRotor.rotation.z -= dt * (28 + absSpeed * 1.15);
      }
      if (this.planePropDisc) {
        (this.planePropDisc.material as THREE.MeshBasicMaterial).opacity = THREE.MathUtils.clamp(0.1 + absSpeed * 0.006, 0.08, 0.3);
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
    const [rig, clips] = await Promise.all([loadRig('m_polo'), loadClips()]);
    if (this.disposed) return;
    dressRig(rig, 'LOD0', { hat: 'nonla' });
    const mixer = new THREE.AnimationMixer(rig.group);
    for (const name of ['m_idle', 'm_walk', 'm_run', 'm_sprint']) {
      const clip = clips.get(name);
      if (clip) this.walkActions[name] = mixer.clipAction(clip);
    }
    this.walkActions.m_idle?.play();
    this.activeWalkClip = 'm_idle';
    mixer.update(0.016);
    this.walkMixer = mixer;
    this.fallbackWalk = null;
    this.replaceModeContents('walk', [], rig.group);
  }

  private static readonly BIKE_PIVOT = new THREE.Vector3(0, 0.96, -0.3);
  private static readonly BIKE_AXIS = new THREE.Vector3(0, Math.cos(0.47), Math.sin(0.47));
  private static readonly BIKE_WRIST = new THREE.Vector3(0.335, 1.075, -0.215);

  private async loadMotorbikeGLB(): Promise<void> {
    const [parts, rig, clips] = await Promise.all([loadFleetParts('./models/vehicles/scooter.glb'), loadRig('m_polo'), loadClips()]);
    if (this.disposed) return;
    const { mat, uniforms } = createFleetMaterial({ paint: '#a3141b', clearcoat: true });
    const at = (name: string, pivot: THREE.Vector3): THREE.Mesh => Vehicles.mesh(parts.get(name)!.clone().translate(-pivot.x, -pivot.y, -pivot.z), mat);
    const wrap = new THREE.Group();
    const pivot = Vehicles.BIKE_PIVOT, front = new THREE.Vector3(0, 0.2228, -0.7168), rear = new THREE.Vector3(0, 0.2228, 0.5612);
    const steer = new THREE.Group();
    steer.position.copy(pivot);
    const wheelF = at('wheelF', front), wheelR = at('wheelR', rear);
    wheelF.position.copy(front).sub(pivot);
    wheelR.position.copy(rear);
    steer.add(at('steer', pivot), wheelF);
    wrap.add(at('body', new THREE.Vector3()), wheelR, steer, this.buildPlate());

    // Rider: seated by IK, hands follow the bars
    dressRig(rig, 'LOD0', { hat: 'helmet', helmet: 0xffffff });
    const sit = clips.get('m_idle');
    if (sit) applyClip(rig, sit, 0.4);
    const w = Vehicles.BIKE_WRIST;
    seatRig(rig, { hip: [0.9, 0.2], lean: 0.1, hand: [w.x, w.y, w.z], foot: [0.12, 0.455, -0.1], kneeOut: 0.18, grip: true });
    wrap.add(rig.group);
    const arms = ['L_UpperArm', 'L_Forearm', 'L_Hand', 'R_UpperArm', 'R_Forearm', 'R_Hand'].map((n) => ({ bone: rig.bones[n], base: rig.bones[n].quaternion.clone() }));

    this.bike = { steer, wheels: [wheelF, wheelR], uniforms, rig, arms, angle: 0 };
    this.fallbackBike = null;
    this.replaceModeContents('motorbike', [this.bikeSpotLight, this.bikeSpotLight.target], wrap);
  }

  /** Turns the bars and keeps both hands on the grips */
  private steerBike(angle: number): void {
    const b = this.bike!;
    b.angle = angle;
    b.steer.quaternion.setFromAxisAngle(Vehicles.BIKE_AXIS, angle);
    for (const a of b.arms) a.bone.quaternion.copy(a.base);
    const g = b.rig.group;
    g.updateWorldMatrix(true, true);
    for (const [s, sg] of [['L', -1], ['R', 1]] as const) {
      const t = Vehicles.BIKE_WRIST.clone();
      t.x *= sg;
      t.sub(Vehicles.BIKE_PIVOT).applyQuaternion(b.steer.quaternion).add(Vehicles.BIKE_PIVOT);
      reach(b.rig.bones[`${s}_UpperArm`], b.rig.bones[`${s}_Forearm`], b.rig.bones[`${s}_Hand`], g.localToWorld(t), new THREE.Vector3(sg * 0.75, -0.8, 0.35).transformDirection(g.matrixWorld));
    }
  }

  /** Two-line Da Nang registration plate (43 = Da Nang) */
  private buildPlate(): THREE.Mesh {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 96;
    const x = c.getContext('2d')!;
    x.fillStyle = '#f4f4f0';
    x.fillRect(0, 0, 128, 96);
    x.strokeStyle = x.fillStyle = '#15171a';
    x.lineWidth = 4;
    x.strokeRect(4, 4, 120, 88);
    x.textAlign = 'center';
    x.font = 'bold 36px sans-serif';
    x.fillText('43-C1', 64, 42);
    x.fillText('268.95', 64, 80);
    const map = new THREE.CanvasTexture(c);
    map.colorSpace = THREE.SRGBColorSpace;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(0.19, 0.14), new THREE.MeshStandardMaterial({ map, roughness: 0.45 }));
    m.position.set(0, 0.56, 0.93);
    m.rotation.x = -0.25;
    return m;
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

    this.addTaxiLivery(car.group);

    this.carHeadMats = headMats;
    this.carTailMats = tailMats;
    this.carSignGlowMat = sign.glowMat;
    this.carLoaded = true;
    this.fallbackCar = null;
    this.replaceModeContents('car', [this.carSpotLight, this.carSpotLight.target], car.group);
  }

  /** Door lettering projected onto the body sides so it follows the panel curvature */
  private addTaxiLivery(car: THREE.Group): void {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 128;
    const x = c.getContext('2d')!;
    x.fillStyle = '#ffffff';
    x.textAlign = 'center';
    x.font = 'bold 74px sans-serif';
    x.fillText('MAI LINH', 256, 70);
    x.fillStyle = '#ffd84a';
    x.font = 'bold 38px sans-serif';
    x.fillText('TAXI  0236 3 56 56 56', 256, 116);
    const map = new THREE.CanvasTexture(c);
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = 8;
    const mat = new THREE.MeshStandardMaterial({ map, transparent: true, roughness: 0.3, polygonOffset: true, polygonOffsetFactor: -2, depthWrite: false });
    car.updateMatrixWorld(true);
    const inv = car.matrixWorld.clone().invert();
    const ray = new THREE.Raycaster(), o = new THREE.Vector3(), d = new THREE.Vector3();
    const W = 1.5, H = 0.375, NX = 12, NY = 4;
    for (const s of [-1, 1]) {
      const g = new THREE.PlaneGeometry(W, H, NX, NY), p = g.attributes.position;
      let last = 0.86;
      for (let i = 0; i < p.count; i++) {
        // text runs front-to-back on the left, back-to-front on the right
        const z = 0.12 - s * p.getX(i), y = 0.7 + p.getY(i);
        ray.set(o.set(s * 3, y, z).applyMatrix4(car.matrixWorld), d.set(-s, 0, 0).transformDirection(car.matrixWorld));
        const hit = ray.intersectObject(car, true)[0];
        const hx = hit ? Math.abs(hit.point.applyMatrix4(inv).x) : last;
        if (hx > 0.6) last = hx;
        p.setXYZ(i, s * (last + 0.006), y, z);
      }
      g.computeVertexNormals();
      car.add(new THREE.Mesh(g, mat));
    }
  }

  private async loadBoatGLB(): Promise<void> {
    const [[near], rig, clips] = await Promise.all([buildFishingBoat(), loadRig('m_track'), loadClips()]);
    if (this.disposed) return;
    const { mat, uniforms } = createFleetMaterial();
    const S = 0.76;
    const hull = new THREE.Group();
    const boat = Vehicles.mesh(near, mat);
    boat.scale.setScalar(S);
    boat.position.y = -0.25;
    hull.add(boat);

    // Tiller and rudder at the stern
    const rudder = new THREE.Group();
    rudder.position.set(0, -0.27, 4.3);
    rudder.add(
      Vehicles.mesh(
        mergeSurf([
          surf(new THREE.BoxGeometry(0.06, 1.1, 0.42).translate(0, -0.35, 0.14), 0x7a2320, 0.6),
          surf(new THREE.CylinderGeometry(0.035, 0.035, 1.2, 8).translate(0, 0.55, 0), 0x6b4a2c, 0.7),
          surf(new THREE.CylinderGeometry(0.028, 0.035, 1.15, 8).rotateX(Math.PI / 2 - 0.12).translate(0, 1.15, -0.52), 0x8a6238, 0.65),
        ]),
        mat
      )
    );
    hull.add(rudder);

    const flag = M.createVietnamFlagMesh(0.95, 0.62, 1.45);
    flag.group.position.set(0.55, 0.48, 4.0);
    hull.add(flag.group);

    dressRig(rig, 'LOD0', { hat: 'nonla', shirt: 0x2f5f7c });
    const mixer = new THREE.AnimationMixer(rig.group);
    const idle = clips.get('m_idle');
    if (idle) mixer.clipAction(idle).play();
    mixer.update(0.1);
    rig.group.position.set(0.28, 0.15, 3.1);
    hull.add(rig.group);

    this.boatHullGroup = hull;
    this.boatFlagCloth = flag.cloth;
    this.boatRudder = rudder;
    this.boatUniforms = uniforms;
    this.boatMixer = mixer;
    this.fallbackBoatLight = null;
    this.replaceModeContents('boat', [], hull);
  }

  private async loadPlaneGLB(): Promise<void> {
    const url = './models/aircraft/seaplane.glb';
    const [parts, gltf] = await Promise.all([loadFleetParts(url), loadGLTF(url)]);
    if (this.disposed) return;
    let map: THREE.Texture | null = null;
    gltf.scene.traverse((o) => (map ??= ((o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined)?.map ?? null));
    const { mat } = createFleetMaterial({ map });
    const plane = new THREE.Group();
    const hub = new THREE.Vector3(0, 2.0509, -3.5588);
    const rotor = Vehicles.mesh(parts.get('rotor')!.clone().translate(-hub.x, -hub.y, -hub.z), mat);
    rotor.position.copy(hub);
    plane.add(Vehicles.mesh(parts.get('body')!, mat), rotor);

    // Blurred propeller disc
    const cv = document.createElement('canvas');
    cv.width = cv.height = 128;
    const x = cv.getContext('2d')!;
    const grad = x.createRadialGradient(64, 64, 8, 64, 64, 64);
    grad.addColorStop(0, 'rgba(30,36,44,0.0)');
    grad.addColorStop(0.65, 'rgba(40,48,58,0.22)');
    grad.addColorStop(0.93, 'rgba(230,220,190,0.3)');
    grad.addColorStop(1, 'rgba(30,36,44,0.0)');
    x.fillStyle = grad;
    x.fillRect(0, 0, 128, 128);
    const disc = new THREE.Mesh(
      new THREE.CircleGeometry(1.14, 36),
      new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(cv), transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false })
    );
    disc.position.copy(hub);
    plane.add(disc);

    // Wingtip & tail strobes
    const bulb = (m: THREE.Material, px: number, py: number, pz: number): void => {
      const b = new THREE.Mesh(new THREE.SphereGeometry(0.055, 10, 8), m);
      b.position.set(px, py, pz);
      plane.add(b);
    };
    const body = parts.get('body')!;
    const tip = (pick: (v: THREE.Vector3) => number): THREE.Vector3 => {
      const p = body.attributes.position, v = new THREE.Vector3(), best = new THREE.Vector3();
      let m = -Infinity;
      for (let i = 0; i < p.count; i++) if (pick(v.fromBufferAttribute(p, i)) > m) { m = pick(v); best.copy(v); }
      return best;
    };
    const l = tip((v) => -v.x), r = tip((v) => v.x), t = tip((v) => v.y + v.z);
    bulb(this.planeRedStrobe, l.x, l.y, l.z);
    bulb(this.planeGreenStrobe, r.x, r.y, r.z);
    bulb(this.planeTailStrobe, t.x, t.y, t.z);

    this.planeRotor = rotor;
    this.planePropDisc = disc;
    this.replaceModeContents('plane', [], plane);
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
    this.boatMixer?.stopAllAction();
    this.root.removeFromParent();
    this.effectsGroup.removeFromParent();
  }
}

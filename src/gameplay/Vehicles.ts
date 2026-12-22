import * as THREE from 'three';
import type { TravelMode } from '../core/types';
import * as M from '../render/models';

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
 * Lofted PBR player avatar & vehicles for all 5 Da Nang travel modes.
 * Local mesh forward convention: -Z = forward, +X = right, +Y = up.
 */
export class Vehicles {
  public readonly root = new THREE.Group();
  public readonly modelContainer = new THREE.Group();
  public readonly effectsGroup = new THREE.Group();

  private readonly models: Record<TravelMode, THREE.Group>;
  private activeMode: TravelMode = 'motorbike';

  // Walk animation parts
  private walkLeftLeg!: THREE.Group;
  private walkRightLeg!: THREE.Group;
  private walkLeftArm!: THREE.Group;
  private walkRightArm!: THREE.Group;
  private walkBody!: THREE.Group;
  private walkCycle = 0;

  // Motorbike parts
  private bikeWheels: THREE.Object3D[] = [];
  private bikeFrontFork!: THREE.Group;
  private bikeSpotLight!: THREE.SpotLight;

  // Car parts
  private carWheels: THREE.Object3D[] = [];
  private carFrontWheels: THREE.Group[] = [];
  private carSpotLight!: THREE.SpotLight;

  // Boat parts
  private boatRudder!: THREE.Object3D;
  private boatProp!: THREE.Object3D;
  private boatHullGroup!: THREE.Group;
  private boatLightMat!: THREE.MeshStandardMaterial;

  // Plane parts
  private planeProp!: THREE.Object3D;
  private planeRedStrobe!: THREE.MeshBasicMaterial;
  private planeGreenStrobe!: THREE.MeshBasicMaterial;
  private planeTailStrobe!: THREE.MeshBasicMaterial;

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

    this.models = {
      walk: this.buildWalker(),
      motorbike: this.buildMotorbike(),
      car: this.buildCar(),
      boat: this.buildBoat(),
      plane: this.buildPlane(),
    };

    for (const mode of Object.keys(this.models) as TravelMode[]) {
      const m = this.models[mode];
      m.visible = mode === this.activeMode;
      this.modelContainer.add(m);
    }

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
      const moveFactor = Math.min(1, absSpeed / 4.5);
      if (moveFactor > 0.05 && grounded) {
        this.walkCycle += dt * (4.5 + absSpeed * 1.45);
        const swing = Math.sin(this.walkCycle) * 0.65 * moveFactor;
        this.walkLeftLeg.rotation.x = swing + 0.08;
        this.walkRightLeg.rotation.x = -swing + 0.08;
        const c = Math.cos(this.walkCycle);
        this.walkLeftKnee.rotation.x = -(0.12 + Math.max(0, c) * 1.0) * moveFactor;
        this.walkRightKnee.rotation.x = -(0.12 + Math.max(0, -c) * 1.0) * moveFactor;
        this.walkLeftArm.rotation.x = -swing * 0.85;
        this.walkRightArm.rotation.x = swing * 0.85;
        this.walkBody.position.y = Math.abs(Math.sin(this.walkCycle)) * 0.07 * moveFactor;
      } else if (!grounded) {
        this.walkLeftLeg.rotation.x = -0.35;
        this.walkRightLeg.rotation.x = 0.28;
        this.walkLeftArm.rotation.x = -0.6;
        this.walkRightArm.rotation.x = -0.6;
        this.walkBody.position.y = 0;
      } else {
        this.walkLeftKnee.rotation.x *= 0.85;
        this.walkRightKnee.rotation.x *= 0.85;
        this.walkLeftLeg.rotation.x *= 0.85;
        this.walkRightLeg.rotation.x *= 0.85;
        this.walkLeftArm.rotation.x *= 0.85;
        this.walkRightArm.rotation.x *= 0.85;
        this.walkBody.position.y = Math.sin(elapsed * 2.0) * 0.004;
      }
    }

    if (this.activeMode === 'motorbike') {
      const wheelSpin = (speed * dt) / 0.28;
      for (const w of this.bikeWheels) w.rotation.x -= wheelSpin;
      this.bikeFrontFork.rotation.y = -steerInput * 0.34;
      const headIntensity = 0.35 + nightFactor * 2.6;
      this.lights.bike!.uHead.value = headIntensity * 5;
      this.lights.bike!.uTail.value = (braking ? 9 : 0.6) + nightFactor * 2.5;
      this.bikeSpotLight.intensity = nightFactor * 26;
    }

    if (this.activeMode === 'car') {
      const wheelSpin = (speed * dt) / 0.34;
      for (const w of this.carWheels) w.rotation.x -= wheelSpin;
      for (const fw of this.carFrontWheels) fw.rotation.y = -steerInput * 0.42;
      this.lights.car!.uHead.value = 0.6 + nightFactor * 12;
      this.lights.car!.uTail.value = (braking ? 11 : 0.3) + nightFactor * 2.6;
      this.carSpotLight.intensity = nightFactor * 44;
    }

    if (this.activeMode === 'boat') {
      this.boatRudder.rotation.y = steerInput * 0.55;
      this.boatProp.rotation.z += dt * (4 + absSpeed * 3.2);
      this.boatHullGroup.position.y = Math.sin(elapsed * 2.4) * 0.09;
      this.boatLightMat.emissiveIntensity = 0.8 + nightFactor * 2.4;

      if (absSpeed > 1.2) {
        this.wakeSpawnTimer += dt;
        const interval = Math.max(0.03, 0.11 - absSpeed * 0.003);
        if (this.wakeSpawnTimer >= interval) {
          this.wakeSpawnTimer = 0;
          const fx = Math.sin(heading);
          const fz = -Math.cos(heading);
          const rx = Math.cos(heading);
          const rz = Math.sin(heading);
          const sternX = worldPos.x - fx * 2.4;
          const sternZ = worldPos.z - fz * 2.4;
          const side = Math.random() < 0.5 ? -1 : 1;
          this.spawnWake(
            sternX + rx * side * 0.7,
            0.14,
            sternZ + rz * side * 0.7,
            rx * side * (1.2 + absSpeed * 0.08) - fx * 0.8,
            rz * side * (1.2 + absSpeed * 0.08) - fz * 0.8,
            0.55,
            2.6 + absSpeed * 0.09
          );
        }
      }
    }

    if (this.activeMode === 'plane') {
      this.planeProp.rotation.z += dt * (28 + absSpeed * 1.15);
      // Strobe aviation navigation lights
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
              worldPos.y + 0.35,
              worldPos.z + rz * side * 5.2
            );
          }
        }
      }
    }

    this.updateParticles(dt, this.wakeParticles, this.wakeMesh, true);
    this.updateParticles(dt, this.contrailParticles, this.contrailMesh, false);
  }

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
      if (flat) {
        this.dummy.scale.set(s, 1, s);
      } else {
        this.dummy.scale.setScalar(s);
      }
      this.dummy.updateMatrix();
      mesh.setMatrixAt(i, this.dummy.matrix);
    }
    if (dirty) {
      mesh.instanceMatrix.needsUpdate = true;
    }
  }

  public dispose(): void {
    this.root.removeFromParent();
    this.effectsGroup.removeFromParent();
  }

  // ---------------------------------------------------------------------------
  // Stylized Low-Poly Model Builders
  // ---------------------------------------------------------------------------

  private readonly lights = {
    bike: null as M.ModelUniforms | null,
    car: null as M.ModelUniforms | null,
    boat: null as M.ModelUniforms | null,
  };
  private walkLeftKnee!: THREE.Group;
  private walkRightKnee!: THREE.Group;

  private static mesh(geo: THREE.BufferGeometry, mat: THREE.Material): THREE.Mesh {
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = m.receiveShadow = true;
    return m;
  }

  private buildWalker(): THREE.Group {
    const g = new THREE.Group();
    this.walkBody = new THREE.Group();
    g.add(this.walkBody);
    const { mat } = M.createModelMaterial({ paint: new THREE.Color('#c9c4b6') }); // sun-faded linen shirt
    const h = M.human({ hat: 'nonla', pack: true });
    this.walkBody.add(Vehicles.mesh(h.torso, mat));
    const leg = (x: number): [THREE.Group, THREE.Group] => {
      const hip = new THREE.Group();
      hip.position.set(x, 0.9, 0);
      hip.add(Vehicles.mesh(h.thigh, mat));
      const knee = new THREE.Group();
      knee.position.set(0, -0.42, -0.012);
      knee.add(Vehicles.mesh(h.shin, mat));
      hip.add(knee);
      this.walkBody.add(hip);
      return [hip, knee];
    };
    [this.walkLeftLeg, this.walkLeftKnee] = leg(-0.088);
    [this.walkRightLeg, this.walkRightKnee] = leg(0.088);
    const arm = (x: number): THREE.Group => {
      const p = new THREE.Group();
      p.position.set(x, 1.385, 0);
      p.rotation.z = Math.sign(x) * 0.1;
      p.add(Vehicles.mesh(h.arm, mat));
      this.walkBody.add(p);
      return p;
    };
    this.walkLeftArm = arm(-0.192);
    this.walkRightArm = arm(0.192);
    return g;
  }

  private buildMotorbike(): THREE.Group {
    const g = new THREE.Group();
    const { mat, uniforms } = M.createModelMaterial({ paint: new THREE.Color('#8f0d0f') });
    this.lights.bike = uniforms;
    const s = M.scooter();
    g.add(Vehicles.mesh(s.body, mat));
    this.bikeFrontFork = new THREE.Group();
    this.bikeFrontFork.position.set(...M.SCOOTER_FORK);
    this.bikeFrontFork.add(Vehicles.mesh(s.fork, mat));
    const front = Vehicles.mesh(s.wheel, mat);
    this.bikeFrontFork.add(front);
    const rear = Vehicles.mesh(s.wheel, mat);
    rear.position.set(...M.SCOOTER_REAR);
    g.add(this.bikeFrontFork, rear);
    this.bikeWheels.push(front, rear);
    const jacket = M.createModelMaterial({ paint: new THREE.Color('#2f4a52') });
    g.add(Vehicles.mesh(M.rider({ hat: 'helmet', pants: 0x232a35 }), jacket.mat));

    this.bikeSpotLight = new THREE.SpotLight(0xffe2b0, 0, 70, Math.PI / 6.5, 0.8, 1.2);
    this.bikeSpotLight.position.set(0, 1.0, -0.75);
    this.bikeSpotLight.target.position.set(0, -0.6, -16);
    g.add(this.bikeSpotLight, this.bikeSpotLight.target);
    return g;
  }

  private buildCar(): THREE.Group {
    const g = new THREE.Group();
    const { mat, uniforms } = M.createModelMaterial({ car: true, paint: new THREE.Color('#6e0b10') }); // deep metallic red
    this.lights.car = uniforms;
    g.add(Vehicles.mesh(M.carBody(), mat));
    const wm = M.createModelMaterial().mat;
    const wg = M.wheel(0.335, 0.225, 10);
    M.CAR_WHEELS.forEach((p, i) => {
      const pivot = new THREE.Group();
      pivot.position.set(...p);
      const w = Vehicles.mesh(wg, wm);
      pivot.add(w);
      g.add(pivot);
      this.carWheels.push(w);
      if (i < 2) this.carFrontWheels.push(pivot);
    });
    this.carSpotLight = new THREE.SpotLight(0xfff0d8, 0, 110, Math.PI / 5.5, 0.75, 1.15);
    this.carSpotLight.position.set(0, 0.72, -2.2);
    this.carSpotLight.target.position.set(0, -0.6, -24);
    g.add(this.carSpotLight, this.carSpotLight.target);
    return g;
  }

  private buildBoat(): THREE.Group {
    const g = new THREE.Group();
    this.boatHullGroup = new THREE.Group();
    g.add(this.boatHullGroup);
    const { mat } = M.createModelMaterial({ paint: new THREE.Color('#e9eaea') });
    const hull = Vehicles.mesh(M.speedboat(), mat);
    hull.position.y = -0.12;
    this.boatHullGroup.add(hull);
    const pilot = Vehicles.mesh(M.rider({ hat: 'none', pants: 0x9c8f78 }), M.createModelMaterial({ paint: new THREE.Color('#d9dcd8') }).mat);
    pilot.position.set(0.4, 0.26, 0.18);
    this.boatHullGroup.add(pilot);
    this.boatLightMat = new THREE.MeshStandardMaterial({ color: 0xfff0d0, emissive: 0xffd9a0, emissiveIntensity: 0.5 });
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.05, 12, 10), this.boatLightMat);
    lamp.position.set(0, 1.62, 2.35);
    this.boatHullGroup.add(lamp);
    const steel = new THREE.MeshStandardMaterial({ color: 0xc9ced3, metalness: 1, roughness: 0.25 });
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.7, 8), steel);
    mast.position.set(0, 1.25, 2.35);
    this.boatHullGroup.add(mast);
    this.boatRudder = new THREE.Group();
    this.boatRudder.position.set(0, 0.0, 2.95);
    this.boatProp = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.09, 0.03), steel);
    this.boatRudder.add(this.boatProp);
    this.boatHullGroup.add(this.boatRudder);
    return g;
  }

  private buildPlane(): THREE.Group {
    const g = new THREE.Group();
    const { mat } = M.createModelMaterial({ paint: new THREE.Color('#e8e9e8') });
    g.add(Vehicles.mesh(M.seaplane(), mat));
    this.planeProp = new THREE.Group();
    this.planeProp.position.set(0, 1.08, -2.98);
    this.planeProp.add(Vehicles.mesh(M.propeller(), mat));
    const disc = new THREE.Mesh(new THREE.CircleGeometry(1.08, 40), new THREE.MeshBasicMaterial({ color: 0x222222, transparent: true, opacity: 0.12, side: THREE.DoubleSide, depthWrite: false }));
    this.planeProp.add(disc);
    g.add(this.planeProp);
    this.planeRedStrobe = new THREE.MeshBasicMaterial({ color: 0xff3b30 });
    this.planeGreenStrobe = new THREE.MeshBasicMaterial({ color: 0x34f57a });
    this.planeTailStrobe = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const bulb = (m: THREE.Material, x: number, y: number, z: number) => {
      const b = new THREE.Mesh(new THREE.SphereGeometry(0.055, 10, 8), m);
      b.position.set(x, y, z);
      g.add(b);
    };
    bulb(this.planeRedStrobe, -5.55, 2.07, -0.3);
    bulb(this.planeGreenStrobe, 5.55, 2.07, -0.3);
    bulb(this.planeTailStrobe, 0, 3.17, 5.0);
    return g;
  }
}

import * as THREE from 'three';
import type { TravelMode } from '../core/types';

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
 * Low-poly stylized 3D player avatar & vehicles for all 5 Da Nang travel modes.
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
  private bikeHeadlightMat!: THREE.MeshStandardMaterial;
  private bikeTaillightMat!: THREE.MeshStandardMaterial;
  private bikeSpotLight!: THREE.SpotLight;

  // Car parts
  private carWheels: THREE.Object3D[] = [];
  private carFrontWheels: THREE.Group[] = [];
  private carHeadlightMat!: THREE.MeshStandardMaterial;
  private carTaillightMat!: THREE.MeshStandardMaterial;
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
        this.walkLeftLeg.rotation.x = swing;
        this.walkRightLeg.rotation.x = -swing;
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
        this.walkLeftLeg.rotation.x *= 0.85;
        this.walkRightLeg.rotation.x *= 0.85;
        this.walkLeftArm.rotation.x *= 0.85;
        this.walkRightArm.rotation.x *= 0.85;
        this.walkBody.position.y = Math.sin(elapsed * 2.5) * 0.025;
      }
    }

    if (this.activeMode === 'motorbike') {
      const wheelSpin = (speed * dt) / 0.28;
      for (const w of this.bikeWheels) w.rotation.x -= wheelSpin;
      this.bikeFrontFork.rotation.y = -steerInput * 0.34;
      const headIntensity = 0.35 + nightFactor * 2.6;
      this.bikeHeadlightMat.emissiveIntensity = headIntensity;
      this.bikeTaillightMat.emissiveIntensity = (braking ? 3.2 : 0.7) + nightFactor * 1.4;
      this.bikeSpotLight.intensity = nightFactor * 22;
    }

    if (this.activeMode === 'car') {
      const wheelSpin = (speed * dt) / 0.34;
      for (const w of this.carWheels) w.rotation.x -= wheelSpin;
      for (const fw of this.carFrontWheels) fw.rotation.y = -steerInput * 0.42;
      this.carHeadlightMat.emissiveIntensity = 0.4 + nightFactor * 2.8;
      this.carTaillightMat.emissiveIntensity = (braking ? 3.8 : 0.75) + nightFactor * 1.6;
      this.carSpotLight.intensity = nightFactor * 36;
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

  private buildWalker(): THREE.Group {
    const g = new THREE.Group();
    this.walkBody = new THREE.Group();
    g.add(this.walkBody);

    const skinMat = new THREE.MeshStandardMaterial({ color: 0xf1c7a5, roughness: 0.7 });
    const shirtMat = new THREE.MeshStandardMaterial({ color: 0x0ea5a4, roughness: 0.65 }); // coastal teal shirt
    const pantsMat = new THREE.MeshStandardMaterial({ color: 0x263242, roughness: 0.8 });
    const shoeMat = new THREE.MeshStandardMaterial({ color: 0xf5f5f5, roughness: 0.5 });
    const packMat = new THREE.MeshStandardMaterial({ color: 0xe67e22, roughness: 0.7 });
    const nonLaMat = new THREE.MeshStandardMaterial({ color: 0xe8c98e, roughness: 0.85, side: THREE.DoubleSide });

    // Torso
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.56, 0.26), shirtMat);
    torso.position.y = 1.12;
    torso.castShadow = true;
    this.walkBody.add(torso);

    // Backpack
    const pack = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.42, 0.16), packMat);
    pack.position.set(0, 1.14, 0.2);
    pack.castShadow = true;
    this.walkBody.add(pack);

    // Head
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.18, 12, 10), skinMat);
    head.position.y = 1.56;
    head.castShadow = true;
    this.walkBody.add(head);

    // Iconic Vietnamese Nón Lá (conical hat)
    const hat = new THREE.Mesh(new THREE.ConeGeometry(0.44, 0.22, 18, 1, true), nonLaMat);
    hat.position.y = 1.72;
    hat.castShadow = true;
    this.walkBody.add(hat);
    const hatBand = new THREE.Mesh(new THREE.TorusGeometry(0.19, 0.018, 6, 16), packMat);
    hatBand.rotation.x = Math.PI / 2;
    hatBand.position.y = 1.63;
    this.walkBody.add(hatBand);

    // Legs
    const makeLeg = (x: number): THREE.Group => {
      const pivot = new THREE.Group();
      pivot.position.set(x, 0.84, 0);
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.72, 0.18), pantsMat);
      leg.position.y = -0.36;
      leg.castShadow = true;
      pivot.add(leg);
      const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.11, 0.26), shoeMat);
      shoe.position.set(0, -0.78, -0.04);
      shoe.castShadow = true;
      pivot.add(shoe);
      return pivot;
    };
    this.walkLeftLeg = makeLeg(-0.13);
    this.walkRightLeg = makeLeg(0.13);
    this.walkBody.add(this.walkLeftLeg, this.walkRightLeg);

    // Arms
    const makeArm = (x: number): THREE.Group => {
      const pivot = new THREE.Group();
      pivot.position.set(x, 1.34, 0);
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.52, 0.14), shirtMat);
      arm.position.y = -0.24;
      arm.castShadow = true;
      pivot.add(arm);
      const hand = new THREE.Mesh(new THREE.SphereGeometry(0.065, 8, 8), skinMat);
      hand.position.y = -0.52;
      pivot.add(hand);
      return pivot;
    };
    this.walkLeftArm = makeArm(-0.31);
    this.walkRightArm = makeArm(0.31);
    this.walkBody.add(this.walkLeftArm, this.walkRightArm);

    return g;
  }

  private buildMotorbike(): THREE.Group {
    const g = new THREE.Group();

    const bodyMat = new THREE.MeshStandardMaterial({ color: 0xe53935, roughness: 0.28, metalness: 0.35 }); // sporty Saigon/Da Nang red scooter
    const creamMat = new THREE.MeshStandardMaterial({ color: 0xf7efe1, roughness: 0.45 });
    const chromeMat = new THREE.MeshStandardMaterial({ color: 0xd9e1e8, roughness: 0.22, metalness: 0.85 });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x1e242b, roughness: 0.85 });
    const seatMat = new THREE.MeshStandardMaterial({ color: 0x5c3a21, roughness: 0.8 });
    this.bikeHeadlightMat = new THREE.MeshStandardMaterial({
      color: 0xfff8dc,
      emissive: 0xffe4a0,
      emissiveIntensity: 0.6,
    });
    this.bikeTaillightMat = new THREE.MeshStandardMaterial({
      color: 0xff2b2b,
      emissive: 0xff1e1e,
      emissiveIntensity: 0.8,
    });

    // Main scooter chassis / rear deck
    const rearBody = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.38, 1.05), bodyMat);
    rearBody.position.set(0, 0.56, 0.32);
    rearBody.castShadow = true;
    g.add(rearBody);

    // Rounded Vespa-style side panels
    for (const side of [-1, 1]) {
      const panel = new THREE.Mesh(new THREE.SphereGeometry(0.28, 10, 8), bodyMat);
      panel.scale.set(0.55, 0.72, 1.5);
      panel.position.set(side * 0.21, 0.54, 0.38);
      panel.castShadow = true;
      g.add(panel);
    }

    // Floorboard
    const floor = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.1, 0.68), darkMat);
    floor.position.set(0, 0.36, -0.15);
    g.add(floor);

    // Brown leather seat
    const seat = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.13, 0.78), seatMat);
    seat.position.set(0, 0.81, 0.25);
    seat.castShadow = true;
    g.add(seat);

    // Exhaust pipe
    const exhaust = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.055, 0.78, 8), chromeMat);
    exhaust.rotation.x = Math.PI / 2 - 0.1;
    exhaust.position.set(0.28, 0.36, 0.52);
    g.add(exhaust);

    // Taillight
    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.09, 0.08), this.bikeTaillightMat);
    tail.position.set(0, 0.68, 0.86);
    g.add(tail);

    // Rear wheel
    const wheelGeo = new THREE.TorusGeometry(0.23, 0.075, 8, 16);
    wheelGeo.rotateY(Math.PI / 2);
    const rimGeo = new THREE.CylinderGeometry(0.15, 0.15, 0.09, 10);
    rimGeo.rotateZ(Math.PI / 2);
    const makeWheel = (): THREE.Group => {
      const wg = new THREE.Group();
      const tire = new THREE.Mesh(wheelGeo, darkMat);
      tire.castShadow = true;
      const rim = new THREE.Mesh(rimGeo, chromeMat);
      wg.add(tire, rim);
      return wg;
    };
    const rearWheel = makeWheel();
    rearWheel.position.set(0, 0.28, 0.66);
    g.add(rearWheel);
    this.bikeWheels.push(rearWheel);

    // Steerable front fork + shield + headlight + handlebars
    this.bikeFrontFork = new THREE.Group();
    this.bikeFrontFork.position.set(0, 0.32, -0.58);
    g.add(this.bikeFrontFork);

    const frontWheel = makeWheel();
    frontWheel.position.set(0, -0.04, -0.06);
    this.bikeFrontFork.add(frontWheel);
    this.bikeWheels.push(frontWheel);

    const shield = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.66, 0.18), creamMat);
    shield.position.set(0, 0.42, 0.1);
    shield.rotation.x = 0.22;
    shield.castShadow = true;
    this.bikeFrontFork.add(shield);

    const fender = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.14, 0.4), bodyMat);
    fender.position.set(0, 0.24, -0.06);
    this.bikeFrontFork.add(fender);

    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.72, 8), chromeMat);
    bar.rotation.z = Math.PI / 2;
    bar.position.set(0, 0.84, 0.14);
    this.bikeFrontFork.add(bar);

    const headPod = new THREE.Mesh(new THREE.SphereGeometry(0.11, 10, 8), bodyMat);
    headPod.position.set(0, 0.84, 0.04);
    this.bikeFrontFork.add(headPod);

    const headlight = new THREE.Mesh(new THREE.CircleGeometry(0.085, 12), this.bikeHeadlightMat);
    headlight.position.set(0, 0.84, -0.075);
    headlight.rotation.y = Math.PI;
    this.bikeFrontFork.add(headlight);

    // Side mirrors
    for (const side of [-1, 1]) {
      const mirror = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.07, 0.03), chromeMat);
      mirror.position.set(side * 0.34, 1.0, 0.12);
      this.bikeFrontFork.add(mirror);
    }

    // Rider with teal jacket & golden helmet
    const riderShirt = new THREE.MeshStandardMaterial({ color: 0x0ea5a4, roughness: 0.65 });
    const riderPants = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.8 });
    const helmetMat = new THREE.MeshStandardMaterial({ color: 0xf5b700, roughness: 0.25, metalness: 0.2 });

    const rTorso = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.52, 0.24), riderShirt);
    rTorso.position.set(0, 1.15, 0.22);
    rTorso.rotation.x = -0.18;
    rTorso.castShadow = true;
    g.add(rTorso);

    const rHead = new THREE.Mesh(new THREE.SphereGeometry(0.175, 12, 10), helmetMat);
    rHead.position.set(0, 1.56, 0.14);
    rHead.castShadow = true;
    g.add(rHead);

    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.08, 0.1), darkMat);
    visor.position.set(0, 1.55, -0.01);
    g.add(visor);

    for (const side of [-1, 1]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.44, 0.14), riderPants);
      leg.position.set(side * 0.2, 0.64, 0.02);
      leg.rotation.x = 0.55;
      g.add(leg);
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.48, 0.11), riderShirt);
      arm.position.set(side * 0.24, 1.18, -0.08);
      arm.rotation.x = 1.15;
      g.add(arm);
    }

    // Night headlight spot
    this.bikeSpotLight = new THREE.SpotLight(0xffe9b0, 0, 55, Math.PI / 5, 0.55, 1.3);
    this.bikeSpotLight.position.set(0, 1.15, -0.7);
    this.bikeSpotLight.target.position.set(0, 0.0, -16);
    g.add(this.bikeSpotLight, this.bikeSpotLight.target);

    return g;
  }

  private buildCar(): THREE.Group {
    const g = new THREE.Group();

    const bodyMat = new THREE.MeshStandardMaterial({ color: 0xf7b801, roughness: 0.25, metalness: 0.45 }); // vibrant Da Nang taxi gold-yellow
    const cabinMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.12, metalness: 0.75 });
    const trimMat = new THREE.MeshStandardMaterial({ color: 0x1f2933, roughness: 0.8 });
    const chromeMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.2, metalness: 0.9 });
    this.carHeadlightMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xffe9b5,
      emissiveIntensity: 0.6,
    });
    this.carTaillightMat = new THREE.MeshStandardMaterial({
      color: 0xff2b2b,
      emissive: 0xff1111,
      emissiveIntensity: 0.8,
    });

    // Lower body
    const base = new THREE.Mesh(new THREE.BoxGeometry(1.86, 0.62, 4.15), bodyMat);
    base.position.set(0, 0.62, 0);
    base.castShadow = true;
    base.receiveShadow = true;
    g.add(base);

    // Front hood slope
    const hood = new THREE.Mesh(new THREE.BoxGeometry(1.82, 0.16, 1.1), bodyMat);
    hood.position.set(0, 0.94, -1.32);
    hood.rotation.x = 0.08;
    g.add(hood);

    // Cabin / greenhouse
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.62, 0.58, 2.2), cabinMat);
    cabin.position.set(0, 1.2, 0.18);
    cabin.castShadow = true;
    g.add(cabin);

    // Roof cap
    const roof = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.1, 1.85), bodyMat);
    roof.position.set(0, 1.5, 0.22);
    roof.castShadow = true;
    g.add(roof);

    // Taxi / sporty roof sign
    const sign = new THREE.Mesh(
      new THREE.BoxGeometry(0.62, 0.14, 0.22),
      new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffd166, emissiveIntensity: 0.5 })
    );
    sign.position.set(0, 1.61, 0.05);
    g.add(sign);

    // Bumpers
    const frontBumper = new THREE.Mesh(new THREE.BoxGeometry(1.92, 0.22, 0.18), trimMat);
    frontBumper.position.set(0, 0.4, -2.06);
    const rearBumper = new THREE.Mesh(new THREE.BoxGeometry(1.92, 0.22, 0.18), trimMat);
    rearBumper.position.set(0, 0.4, 2.06);
    g.add(frontBumper, rearBumper);

    // Headlights & Taillights
    for (const side of [-1, 1]) {
      const hl = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.15, 0.08), this.carHeadlightMat);
      hl.position.set(side * 0.64, 0.72, -2.06);
      const tl = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.15, 0.08), this.carTaillightMat);
      tl.position.set(side * 0.62, 0.74, 2.06);
      g.add(hl, tl);
    }

    // 4 wheels
    const tireGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.24, 14);
    tireGeo.rotateZ(Math.PI / 2);
    const rimGeo = new THREE.CylinderGeometry(0.2, 0.2, 0.26, 8);
    rimGeo.rotateZ(Math.PI / 2);

    const wheelCoords: [number, number, boolean][] = [
      [-0.92, -1.32, true],
      [0.92, -1.32, true],
      [-0.92, 1.32, false],
      [0.92, 1.32, false],
    ];
    for (const [wx, wz, isFront] of wheelCoords) {
      const pivot = new THREE.Group();
      pivot.position.set(wx, 0.34, wz);
      const wheel = new THREE.Group();
      const tire = new THREE.Mesh(tireGeo, trimMat);
      tire.castShadow = true;
      const rim = new THREE.Mesh(rimGeo, chromeMat);
      wheel.add(tire, rim);
      pivot.add(wheel);
      g.add(pivot);
      this.carWheels.push(wheel);
      if (isFront) this.carFrontWheels.push(pivot);
    }

    // Dual headlights beam
    this.carSpotLight = new THREE.SpotLight(0xfff0cc, 0, 80, Math.PI / 4.5, 0.55, 1.2);
    this.carSpotLight.position.set(0, 0.85, -2.1);
    this.carSpotLight.target.position.set(0, 0.0, -24);
    g.add(this.carSpotLight, this.carSpotLight.target);

    return g;
  }

  private buildBoat(): THREE.Group {
    const g = new THREE.Group();
    this.boatHullGroup = new THREE.Group();
    g.add(this.boatHullGroup);

    const hullMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.28, metalness: 0.15 });
    const trimMat = new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.35, metalness: 0.5 }); // golden dragon trim
    const deckMat = new THREE.MeshStandardMaterial({ color: 0x0f766e, roughness: 0.55 });
    const glassMat = new THREE.MeshStandardMaterial({ color: 0x0ea5e9, roughness: 0.1, metalness: 0.75, transparent: true, opacity: 0.78 });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.75 });
    this.boatLightMat = new THREE.MeshStandardMaterial({
      color: 0xffdf7e,
      emissive: 0xffb703,
      emissiveIntensity: 0.9,
    });

    // Main hull
    const hull = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.68, 4.4), hullMat);
    hull.position.set(0, 0.34, 0.3);
    hull.castShadow = true;
    this.boatHullGroup.add(hull);

    // Pointed bow
    const bow = new THREE.Mesh(new THREE.ConeGeometry(1.55, 2.1, 4), hullMat);
    bow.rotation.x = -Math.PI / 2;
    bow.rotation.y = Math.PI / 4;
    bow.scale.set(1.0, 1.0, 0.44);
    bow.position.set(0, 0.34, -2.9);
    bow.castShadow = true;
    this.boatHullGroup.add(bow);

    // Golden dragon bow ornament / trim strip
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.12, 4.45), trimMat);
    stripe.position.set(0, 0.56, 0.3);
    this.boatHullGroup.add(stripe);

    const dragonHead = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.85, 6), trimMat);
    dragonHead.rotation.x = -Math.PI / 2 + 0.5;
    dragonHead.position.set(0, 0.9, -3.75);
    this.boatHullGroup.add(dragonHead);

    // Teal deck & cockpit
    const deck = new THREE.Mesh(new THREE.BoxGeometry(1.88, 0.12, 3.8), deckMat);
    deck.position.set(0, 0.7, 0.25);
    this.boatHullGroup.add(deck);

    const windshield = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.52, 0.72), glassMat);
    windshield.position.set(0, 0.98, -0.55);
    windshield.rotation.x = -0.35;
    this.boatHullGroup.add(windshield);

    const cabinRoof = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.12, 1.5), hullMat);
    cabinRoof.position.set(0, 1.48, 0.25);
    this.boatHullGroup.add(cabinRoof);

    // Lantern / running light on roof
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 8), this.boatLightMat);
    beacon.position.set(0, 1.62, 0.25);
    this.boatHullGroup.add(beacon);

    // Rear outboard motor + steering rudder
    const motor = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.85, 0.52), darkMat);
    motor.position.set(0, 0.62, 2.68);
    this.boatHullGroup.add(motor);

    this.boatRudder = new THREE.Group();
    this.boatRudder.position.set(0, 0.08, 2.8);
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.55, 0.42), trimMat);
    blade.position.y = -0.1;
    this.boatRudder.add(blade);

    this.boatProp = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.1, 0.06), trimMat);
    this.boatProp.position.set(0, -0.15, 0.26);
    this.boatRudder.add(this.boatProp);
    this.boatHullGroup.add(this.boatRudder);

    return g;
  }

  private buildPlane(): THREE.Group {
    const g = new THREE.Group();

    const bodyMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.25, metalness: 0.25 });
    const accentMat = new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.35, metalness: 0.35 }); // East Sea sky blue
    const goldMat = new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.3, metalness: 0.6 });
    const glassMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.12, metalness: 0.85 });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.7 });

    // Fuselage
    const fuselage = new THREE.Mesh(new THREE.BoxGeometry(1.15, 1.15, 4.4), bodyMat);
    fuselage.position.set(0, 1.05, 0.0);
    fuselage.castShadow = true;
    g.add(fuselage);

    // Tapered tail cone
    const tailCone = new THREE.Mesh(new THREE.ConeGeometry(0.68, 2.8, 4), bodyMat);
    tailCone.rotation.x = Math.PI / 2;
    tailCone.rotation.y = Math.PI / 4;
    tailCone.position.set(0, 1.12, 3.6);
    tailCone.castShadow = true;
    g.add(tailCone);

    // Side stripe
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.2, 4.5), accentMat);
    stripe.position.set(0, 0.96, 0.1);
    g.add(stripe);

    // Nose cowling
    const nose = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.56, 1.0, 10), goldMat);
    nose.rotation.x = Math.PI / 2;
    nose.position.set(0, 1.05, -2.55);
    g.add(nose);

    // Cockpit windshield
    const cockpit = new THREE.Mesh(new THREE.BoxGeometry(1.06, 0.52, 1.15), glassMat);
    cockpit.position.set(0, 1.44, -0.78);
    cockpit.rotation.x = 0.28;
    g.add(cockpit);

    // High Cessna-style wing
    const wing = new THREE.Mesh(new THREE.BoxGeometry(10.6, 0.18, 1.55), bodyMat);
    wing.position.set(0, 1.72, -0.2);
    wing.castShadow = true;
    g.add(wing);

    const wingAccent = new THREE.Mesh(new THREE.BoxGeometry(10.65, 0.06, 0.38), accentMat);
    wingAccent.position.set(0, 1.82, 0.25);
    g.add(wingAccent);

    // Wing struts
    for (const side of [-1, 1]) {
      const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 1.9, 6), darkMat);
      strut.position.set(side * 1.45, 1.18, -0.2);
      strut.rotation.z = side * -1.05;
      g.add(strut);
    }

    // Horizontal & vertical tail stabilizers
    const hStab = new THREE.Mesh(new THREE.BoxGeometry(3.5, 0.12, 0.95), bodyMat);
    hStab.position.set(0, 1.28, 4.45);
    g.add(hStab);

    const vStab = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.55, 1.15), accentMat);
    vStab.position.set(0, 1.92, 4.38);
    vStab.rotation.x = -0.22;
    g.add(vStab);

    // Seaplane twin pontoons / floats
    for (const side of [-1, 1]) {
      const pontoon = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.34, 4.2), accentMat);
      pontoon.position.set(side * 1.05, 0.22, -0.35);
      pontoon.castShadow = true;
      g.add(pontoon);

      const pTip = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.85, 6), goldMat);
      pTip.rotation.x = -Math.PI / 2;
      pTip.position.set(side * 1.05, 0.22, -2.85);
      g.add(pTip);

      const pStrut = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.65, 6), darkMat);
      pStrut.position.set(side * 0.72, 0.52, -0.4);
      pStrut.rotation.z = side * 0.55;
      g.add(pStrut);
    }

    // Spinning propeller
    this.planeProp = new THREE.Group();
    this.planeProp.position.set(0, 1.05, -3.12);
    const hub = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.35, 8), darkMat);
    hub.rotation.x = -Math.PI / 2;
    const blade1 = new THREE.Mesh(new THREE.BoxGeometry(2.15, 0.16, 0.05), darkMat);
    const blade2 = new THREE.Mesh(new THREE.BoxGeometry(0.16, 2.15, 0.05), darkMat);
    const tipMat = new THREE.MeshBasicMaterial({ color: 0xf59e0b });
    const tipL = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.17, 0.06), tipMat);
    tipL.position.x = -1.0;
    const tipR = tipL.clone();
    tipR.position.x = 1.0;
    this.planeProp.add(hub, blade1, blade2, tipL, tipR);
    g.add(this.planeProp);

    // Aviation navigation strobes (red port / green starboard / white tail)
    this.planeRedStrobe = new THREE.MeshBasicMaterial({ color: 0xff3b30 });
    this.planeGreenStrobe = new THREE.MeshBasicMaterial({ color: 0x34f57a });
    this.planeTailStrobe = new THREE.MeshBasicMaterial({ color: 0xffffff });

    const redBulb = new THREE.Mesh(new THREE.SphereGeometry(0.14, 8, 8), this.planeRedStrobe);
    redBulb.position.set(-5.32, 1.74, -0.2);
    const greenBulb = new THREE.Mesh(new THREE.SphereGeometry(0.14, 8, 8), this.planeGreenStrobe);
    greenBulb.position.set(5.32, 1.74, -0.2);
    const tailBulb = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 8), this.planeTailStrobe);
    tailBulb.position.set(0, 2.7, 4.78);
    g.add(redBulb, greenBulb, tailBulb);

    return g;
  }
}

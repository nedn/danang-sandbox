import * as THREE from 'three';
import { latLonToWorld } from '../core/geo';
import type { WorldQuery } from '../core/types';
import {
  buildBridgeDeck,
  getDragonScaleTexture,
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

/**
 * Cầu Rồng (Dragon Bridge) — iconic 666m West-East golden steel arch bridge
 * spanning the Han River with sculpted Dragon Head facing East toward My Khe Beach,
 * night LED color cycling, and animated fire-breathing & water-spraying show.
 */
export class DragonBridge {
  readonly group = new THREE.Group();
  readonly centerX: number;
  readonly centerZ: number;

  private readonly goldMat: THREE.MeshStandardMaterial;
  private readonly trimGoldMat: THREE.MeshStandardMaterial;
  private readonly eyeMat: THREE.MeshStandardMaterial;
  private readonly accentLedMats: THREE.MeshStandardMaterial[] = [];
  private readonly railingGlowMeshes: THREE.Mesh[];
  private readonly lampBulbs: THREE.MeshStandardMaterial;

  // Fire & Water Show state
  private readonly mouthLocalPos = new THREE.Vector3(312, 24.5, 0);
  private readonly mouthLight: THREE.PointLight;
  private showActive = false;
  private showElapsed = 0;
  private autoShowCooldown = 14; // first auto-show shortly after entering night
  private readonly showDuration = 22; // 11s fire bursts, 11s water spray arcs

  private readonly maxFire = 260;
  private readonly maxWater = 320;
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
    world.registerBridgeDeck({
      id: 'dragon-bridge',
      name: 'Cầu Rồng (Dragon Bridge)',
      x1: BRIDGE_X1,
      z1: BRIDGE_Z1,
      x2: BRIDGE_X2,
      z2: BRIDGE_Z2,
      width: BRIDGE_WIDTH,
      deckHeight: peakY,
    });

    // --- Base 6-lane roadway deck, piers, curbs, guardrails ---
    const deck = buildBridgeDeck({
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
    this.group.add(deck.group);
    this.railingGlowMeshes = deck.railingGlowMeshes;

    const deckHeightAtX = (lx: number) => deck.heightAt((lx + BRIDGE_LENGTH / 2) / BRIDGE_LENGTH);

    // --- Materials for Golden Steel Dragon ---
    const scaleTex = getDragonScaleTexture();
    this.goldMat = new THREE.MeshStandardMaterial({
      color: 0xf7b924,
      map: scaleTex,
      metalness: 0.82,
      roughness: 0.28,
      emissive: 0xffa800,
      emissiveIntensity: 0.08,
    });
    this.trimGoldMat = new THREE.MeshStandardMaterial({
      color: 0xffd54f,
      metalness: 0.9,
      roughness: 0.2,
      emissive: 0xffb300,
      emissiveIntensity: 0.14,
    });
    this.eyeMat = new THREE.MeshStandardMaterial({
      color: 0xff5a1a,
      emissive: 0xff4500,
      emissiveIntensity: 1.5,
      roughness: 0.15,
    });
    this.lampBulbs = new THREE.MeshStandardMaterial({
      color: 0xfff3d0,
      emissive: 0xffcc66,
      emissiveIntensity: 0.15,
      roughness: 0.2,
    });

    // --- 5 Iconic Sinusoidal Golden Steel Dragon Arches ---
    this.buildDragonBodyAndTail(deckHeightAtX);

    // --- Expressive Sculpted Dragon Head facing East (+X) ---
    this.buildDragonHead(deckHeightAtX(282));

    // --- Stylized Deck Lamp Posts along both outer edges ---
    this.buildLampPosts(deckHeightAtX);

    // --- Dynamic Mouth Light for Fire & Water Show (softened falloff so river reflection glows naturally) ---
    this.mouthLight = new THREE.PointLight(0xff7a1a, 0, 165, 1.85);
    this.mouthLight.position.set(this.mouthLocalPos.x + 12, this.mouthLocalPos.y + 4, 0);
    this.group.add(this.mouthLight);

    // --- Particle Systems for Fireballs/Embers & Water Spray ---
    const glowTex = getGlowSpriteTexture();

    this.firePosArr = new Float32Array(this.maxFire * 3);
    this.fireColArr = new Float32Array(this.maxFire * 3);
    this.fireGeo = new THREE.BufferGeometry();
    this.fireGeo.setAttribute('position', new THREE.BufferAttribute(this.firePosArr, 3));
    this.fireGeo.setAttribute('color', new THREE.BufferAttribute(this.fireColArr, 3));
    this.fireGeo.setDrawRange(0, 0);
    const fireMat = new THREE.PointsMaterial({
      size: 16,
      map: glowTex,
      vertexColors: true,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      sizeAttenuation: true,
    });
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
      size: 8.5,
      map: glowTex,
      vertexColors: true,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      sizeAttenuation: true,
    });
    this.waterPoints = new THREE.Points(this.waterGeo, waterMat);
    this.waterPoints.frustumCulled = false;
    this.group.add(this.waterPoints);
  }

  /**
   * Computes the dragon spine elevation above deck — 5 unmistakable arches
   * matching Cầu Rồng's profile (tall central arch soaring ~32m above deck,
   * dips gracefully elevated at >=4.8m above centerline for clear vehicle view).
   */
  private spineHeightOffset(u: number): number {
    // 5 humps from tail (u=0) to neck (u=1)
    const humpEnvelopes = [
      { c: 0.10, w: 0.085, h: 12 },
      { c: 0.28, w: 0.095, h: 19 },
      { c: 0.50, w: 0.125, h: 31 },
      { c: 0.73, w: 0.095, h: 21 },
      { c: 0.91, w: 0.080, h: 14 },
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

  private buildDragonBodyAndTail(deckHeightAtX: (x: number) => number): void {
    const startX = -282;
    const endX = 282;
    const samples = 110;

    // Subtle sinusoidal lateral S-curve inside the central median width (±1.2m)
    const spinePts: THREE.Vector3[] = [];
    const upperPts: THREE.Vector3[] = [];
    const leftChordPts: THREE.Vector3[] = [];
    const rightChordPts: THREE.Vector3[] = [];
    const bellyPts: THREE.Vector3[] = [];

    for (let i = 0; i <= samples; i++) {
      const u = i / samples;
      const x = startX + (endX - startX) * u;
      const baseY = deckHeightAtX(x) + this.spineHeightOffset(u);
      const swayZ = Math.sin(u * Math.PI * 5) * 1.1;
      // Taper thicker in middle and neck, slender at tail
      const spread = 1.65 + 1.35 * Math.sin(Math.min(1, u * 1.08) * Math.PI * 0.88);
      spinePts.push(new THREE.Vector3(x, baseY, swayZ));
      upperPts.push(new THREE.Vector3(x, baseY + spread * 0.92, swayZ));
      leftChordPts.push(new THREE.Vector3(x, baseY - spread * 0.35, swayZ - spread));
      rightChordPts.push(new THREE.Vector3(x, baseY - spread * 0.35, swayZ + spread));
      bellyPts.push(new THREE.Vector3(x, baseY - spread * 1.05, swayZ));
    }

    // Main tubular steel dragon chords (5 parallel golden tubes forming a hollow truss just like the real bridge!)
    const upperCurve = new THREE.CatmullRomCurve3(upperPts);
    const leftCurve = new THREE.CatmullRomCurve3(leftChordPts);
    const rightCurve = new THREE.CatmullRomCurve3(rightChordPts);
    const bellyCurve = new THREE.CatmullRomCurve3(bellyPts);

    const upperTube = new THREE.Mesh(new THREE.TubeGeometry(upperCurve, 120, 0.72, 10, false), this.goldMat);
    const leftTube = new THREE.Mesh(new THREE.TubeGeometry(leftCurve, 120, 0.58, 8, false), this.goldMat);
    const rightTube = new THREE.Mesh(new THREE.TubeGeometry(rightCurve, 120, 0.58, 8, false), this.goldMat);
    const bellyTube = new THREE.Mesh(new THREE.TubeGeometry(bellyCurve, 120, 0.45, 8, false), this.trimGoldMat);
    upperTube.castShadow = leftTube.castShadow = rightTube.castShadow = true;
    this.group.add(upperTube, leftTube, rightTube, bellyTube);

    // Core glowing golden inner LED ribbon nestled along the dragon belly
    const ledMat = new THREE.MeshStandardMaterial({
      color: 0xffd25a,
      emissive: 0xffaa00,
      emissiveIntensity: 0.35,
      roughness: 0.25,
    });
    this.accentLedMats.push(ledMat);
    const spineLed = new THREE.Mesh(
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3(spinePts), 110, 0.52, 6, false),
      ledMat,
    );
    this.group.add(spineLed);

    // Instanced golden structural ribs/rings wrapping the 5-tube dragon truss + dorsal crest fins!
    const ribCount = 86;
    const ribGeo = new THREE.TorusGeometry(2.3, 0.22, 6, 12);
    const ribs = new THREE.InstancedMesh(ribGeo, this.trimGoldMat, ribCount);

    const finShape = new THREE.Shape();
    finShape.moveTo(-1.8, 0);
    finShape.quadraticCurveTo(0, 3.6, 2.2, 2.8);
    finShape.quadraticCurveTo(0.8, 1.0, 1.8, 0);
    finShape.closePath();
    const finGeo = new THREE.ExtrudeGeometry(finShape, { depth: 0.28, bevelEnabled: false });
    finGeo.translate(0, 0, -0.14);
    const fins = new THREE.InstancedMesh(finGeo, this.goldMat, ribCount);

    const dummy = new THREE.Object3D();
    const tangent = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);
    const q = new THREE.Quaternion();
    const xAxis = new THREE.Vector3(1, 0, 0);

    for (let i = 0; i < ribCount; i++) {
      const u = i / (ribCount - 1);
      const pt = upperCurve.getPointAt(u);
      const center = spinePts[Math.min(samples, Math.round(u * samples))];
      upperCurve.getTangentAt(u, tangent);
      const scaleR = 0.65 + 0.55 * Math.sin(Math.min(1, u * 1.06) * Math.PI * 0.9);

      // Rib perpendicular to tangent
      q.setFromUnitVectors(new THREE.Vector3(0, 0, 1), tangent.clone().normalize());
      dummy.position.copy(center);
      dummy.quaternion.copy(q);
      dummy.scale.set(scaleR, scaleR * 0.95, 1);
      dummy.updateMatrix();
      ribs.setMatrixAt(i, dummy.matrix);

      // Dorsal flame-like crest fin pointing along arch normal
      const slopeAngle = Math.atan2(tangent.y, tangent.x);
      dummy.position.set(pt.x, pt.y + 0.3, pt.z);
      dummy.rotation.set(0, 0, slopeAngle);
      const finS = 0.55 + 0.72 * Math.sin(u * Math.PI);
      dummy.scale.set(finS, finS, 1);
      dummy.updateMatrix();
      fins.setMatrixAt(i, dummy.matrix);
    }
    ribs.instanceMatrix.needsUpdate = true;
    fins.instanceMatrix.needsUpdate = true;
    this.group.add(ribs, fins);

    // Sculptural V-support struts firmly anchored INTO the central median with plinth collars
    const supportUs = [0.02, 0.19, 0.37, 0.62, 0.82, 0.98];
    const strutMat = new THREE.MeshStandardMaterial({ color: 0xe3ad29, metalness: 0.75, roughness: 0.35 });
    const collarMat = new THREE.MeshStandardMaterial({ color: 0xd1c7b2, roughness: 0.72, metalness: 0.12 });
    for (const u of supportUs) {
      const x = startX + (endX - startX) * u;
      const topY = deckHeightAtX(x) + this.spineHeightOffset(u) - 0.8;
      const swayZ = Math.sin(u * Math.PI * 5) * 1.1;
      for (const s of [-1, 1]) {
        const footX = x - 4 * s;
        const footDeckY = deckHeightAtX(footX);
        // Embed bottom 1.6m below local roadway surface so slopes never expose a gap
        const p0 = new THREE.Vector3(footX, footDeckY - 1.6, swayZ + s * 1.9);
        const p1 = new THREE.Vector3(x, topY, swayZ + s * 1.4);
        const dir = new THREE.Vector3().subVectors(p1, p0);
        const len = dir.length();
        const cyl = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.72, len, 8), strutMat);
        cyl.position.copy(p0).add(p1).multiplyScalar(0.5);
        cyl.quaternion.setFromUnitVectors(up, dir.normalize());
        cyl.castShadow = true;
        this.group.add(cyl);

        // Sturdy concrete/gold anchor pedestal seated flush on median strip
        const collar = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 1.25, 1.6, 8), collarMat);
        collar.position.set(footX, footDeckY + 0.3, swayZ + s * 1.9);
        collar.castShadow = true;
        this.group.add(collar);
      }
    }

    // --- Stylized Golden Lotus Tail Fin at the West End (x ≈ -282) ---
    const tailBaseY = deckHeightAtX(startX) + this.spineHeightOffset(0);
    const tailGroup = new THREE.Group();
    tailGroup.position.set(startX, tailBaseY, 0);
    tailGroup.rotation.z = 0.25;

    for (let f = -2; f <= 2; f++) {
      const blade = new THREE.Shape();
      blade.moveTo(0, 0);
      blade.quadraticCurveTo(-8, 4 + Math.abs(f) * 2, -19 + Math.abs(f) * 2, 11 - Math.abs(f) * 1.5);
      blade.quadraticCurveTo(-12, 1.5, -2, -1);
      blade.closePath();
      const geo = new THREE.ExtrudeGeometry(blade, { depth: 0.45, bevelEnabled: true, bevelSize: 0.12, bevelThickness: 0.12 });
      const mesh = new THREE.Mesh(geo, f === 0 ? this.trimGoldMat : this.goldMat);
      mesh.rotation.x = f * 0.24;
      mesh.rotation.y = f * 0.18;
      mesh.position.z = f * 0.5 - 0.22;
      mesh.castShadow = true;
      tailGroup.add(mesh);
    }
    void xAxis;
    this.group.add(tailGroup);
  }

  /**
   * Sculpted iconic Dragon Head facing East (+X) — towering stylized Lý Dynasty
   * Vietnamese dragon head with curved snout, open roaring jaw, horns, whiskers,
   * mane flare, fangs, and glowing eyes.
   */
  private buildDragonHead(deckY: number): void {
    const head = new THREE.Group();
    const baseY = deckY + this.spineHeightOffset(1.0);
    head.position.set(282, baseY, 0);

    // Arched muscular neck sweeping forward and slightly upward
    const neckPts = [
      new THREE.Vector3(-4, -0.5, 0),
      new THREE.Vector3(6, 3.2, 0),
      new THREE.Vector3(16, 6.2, 0),
      new THREE.Vector3(24, 5.8, 0),
    ];
    const neckCurve = new THREE.CatmullRomCurve3(neckPts);
    const neckMesh = new THREE.Mesh(new THREE.TubeGeometry(neckCurve, 24, 3.8, 12, false), this.goldMat);
    neckMesh.scale.set(1, 1.08, 0.92);
    neckMesh.castShadow = true;
    head.add(neckMesh);

    // Cranium / brow block
    const skull = new THREE.Mesh(new THREE.BoxGeometry(11.5, 6.6, 8.2), this.goldMat);
    skull.position.set(23, 7.0, 0);
    skull.castShadow = true;
    head.add(skull);

    // Sweeping upper snout curving slightly skyward (classic Vietnamese dragon crest)
    const snoutGeo = new THREE.BoxGeometry(12.5, 4.2, 6.4);
    const snout = new THREE.Mesh(snoutGeo, this.trimGoldMat);
    snout.position.set(32, 7.8, 0);
    snout.rotation.z = 0.14;
    snout.castShadow = true;
    head.add(snout);

    // Upturned ornate nose tip
    const noseTip = new THREE.Mesh(new THREE.ConeGeometry(2.6, 6.5, 6), this.trimGoldMat);
    noseTip.position.set(38.2, 10.2, 0);
    noseTip.rotation.z = -0.35;
    head.add(noseTip);

    // Open lower roaring jaw
    const jaw = new THREE.Mesh(new THREE.BoxGeometry(13.5, 2.4, 5.6), this.goldMat);
    jaw.position.set(30.5, 2.6, 0);
    jaw.rotation.z = -0.24;
    head.add(jaw);

    // Throat glowing cavity (ignites bright orange during fire show!)
    const throatMat = new THREE.MeshStandardMaterial({
      color: 0x3b1208,
      emissive: 0xff4800,
      emissiveIntensity: 0.45,
      roughness: 0.4,
    });
    this.accentLedMats.push(throatMat);
    const throat = new THREE.Mesh(new THREE.SphereGeometry(2.9, 10, 8), throatMat);
    throat.scale.set(1.5, 0.85, 0.85);
    throat.position.set(26.5, 5.1, 0);
    head.add(throat);

    // Sharp golden fangs (upper & lower)
    const fangGeo = new THREE.ConeGeometry(0.45, 2.2, 5);
    for (const s of [-1, 1]) {
      const uf = new THREE.Mesh(fangGeo, this.trimGoldMat);
      uf.position.set(35.5, 5.7, s * 2.1);
      uf.rotation.z = Math.PI;
      head.add(uf);

      const lf = new THREE.Mesh(fangGeo, this.trimGoldMat);
      lf.position.set(34.5, 3.2, s * 1.9);
      head.add(lf);
    }

    // Glowing fierce dragon eyes & brow ridges
    for (const s of [-1, 1]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(1.15, 10, 8), this.eyeMat);
      eye.position.set(26.2, 8.7, s * 3.9);
      head.add(eye);

      const brow = new THREE.Mesh(new THREE.BoxGeometry(5.5, 1.3, 2.0), this.trimGoldMat);
      brow.position.set(25.2, 10.6, s * 3.6);
      brow.rotation.set(s * -0.2, 0, -0.25);
      head.add(brow);

      // Sweeping antler-style golden horns curving back
      const hornPts = [
        new THREE.Vector3(21, 9.8, s * 2.9),
        new THREE.Vector3(14, 15.2, s * 4.8),
        new THREE.Vector3(6, 17.8, s * 5.8),
        new THREE.Vector3(1, 20.0, s * 5.0),
      ];
      const horn = new THREE.Mesh(
        new THREE.TubeGeometry(new THREE.CatmullRomCurve3(hornPts), 16, 0.72, 7, false),
        this.trimGoldMat,
      );
      horn.castShadow = true;
      head.add(horn);

      // Flowing whiskers streaming backward from upper snout
      const whiskPts = [
        new THREE.Vector3(35, 6.9, s * 2.8),
        new THREE.Vector3(27, 4.8, s * 6.8),
        new THREE.Vector3(18, 2.2, s * 8.4),
        new THREE.Vector3(12, 4.5, s * 9.5),
      ];
      const whisker = new THREE.Mesh(
        new THREE.TubeGeometry(new THREE.CatmullRomCurve3(whiskPts), 14, 0.34, 6, false),
        this.trimGoldMat,
      );
      head.add(whisker);
    }

    // Radiating golden flame-mane crest framing the back of the head
    for (let i = -3; i <= 3; i++) {
      const spike = new THREE.Mesh(new THREE.ConeGeometry(1.15, 7.2 - Math.abs(i) * 0.65, 5), this.goldMat);
      spike.position.set(16.5, 9.2 - Math.abs(i) * 0.6, i * 1.45);
      spike.rotation.z = 0.72;
      spike.rotation.x = i * 0.14;
      head.add(spike);
    }

    // Save exact mouth emission coordinate in DragonBridge local space
    this.mouthLocalPos.set(282 + 37.5, baseY + 5.2, 0);
    this.group.add(head);
  }

  private buildLampPosts(deckHeightAtX: (x: number) => number): void {
    const postMat = new THREE.MeshStandardMaterial({ color: 0x3b444e, metalness: 0.65, roughness: 0.38 });
    const countPerSide = 22;
    const poleGeo = new THREE.CylinderGeometry(0.14, 0.22, 6.8, 6);
    const bulbGeo = new THREE.SphereGeometry(0.45, 7, 6);
    const poles = new THREE.InstancedMesh(poleGeo, postMat, countPerSide * 2);
    const bulbs = new THREE.InstancedMesh(bulbGeo, this.lampBulbs, countPerSide * 2);

    const dummy = new THREE.Object3D();
    let idx = 0;
    for (const side of [-1, 1]) {
      for (let i = 0; i < countPerSide; i++) {
        const x = -BRIDGE_LENGTH * 0.46 + (i / (countPerSide - 1)) * BRIDGE_LENGTH * 0.92;
        const y = deckHeightAtX(x);
        const z = side * (BRIDGE_WIDTH / 2 - 0.85);
        dummy.position.set(x, y + 3.4, z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        poles.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(x, y + 7.0, z - side * 0.6);
        dummy.updateMatrix();
        bulbs.setMatrixAt(idx, dummy.matrix);
        idx++;
      }
    }
    poles.instanceMatrix.needsUpdate = true;
    bulbs.instanceMatrix.needsUpdate = true;
    this.group.add(poles, bulbs);
  }

  triggerDragonShow(): void {
    this.showActive = true;
    this.showElapsed = 0;
  }

  update(dt: number, elapsed: number, nightFactor: number): void {
    // 1) Iconic Night LED Color Cycling (gold -> crimson -> turquoise -> sapphire -> gold)
    const cyclePhase = elapsed * 0.085;
    sampleColorPalette(LED_PALETTE, cyclePhase, this.tmpColor);
    sampleColorPalette(LED_PALETTE, cyclePhase + 0.14, this.tmpColor2);

    // Subtle shimmer during daytime, vivid glow at dusk/night
    const ledIntensity = 0.12 + nightFactor * 2.1;
    this.goldMat.emissive.copy(this.tmpColor);
    this.goldMat.emissiveIntensity = 0.04 + nightFactor * 0.62;
    this.trimGoldMat.emissive.copy(this.tmpColor);
    this.trimGoldMat.emissiveIntensity = 0.08 + nightFactor * 0.85;
    this.lampBulbs.emissiveIntensity = 0.08 + nightFactor * 2.4;

    for (let i = 0; i < this.accentLedMats.length; i++) {
      const m = this.accentLedMats[i];
      if (i === 1) {
        // Throat glows fiery orange during fire phase
        const fireBoost = this.showActive && this.showElapsed < 11 ? 3.5 : 0.4 + nightFactor * 0.8;
        m.emissive.setHex(0xff4a08);
        m.emissiveIntensity = fireBoost;
      } else {
        m.emissive.copy(this.tmpColor);
        m.emissiveIntensity = ledIntensity;
      }
    }
    for (const mesh of this.railingGlowMeshes) {
      const mat = mesh.material as THREE.MeshStandardMaterial;
      mat.emissive.copy(this.tmpColor2);
      mat.emissiveIntensity = nightFactor * 1.9;
    }

    // 2) Auto-trigger Dragon Show periodically at night
    if (nightFactor > 0.5 && !this.showActive) {
      this.autoShowCooldown -= dt;
      if (this.autoShowCooldown <= 0) {
        this.triggerDragonShow();
        this.autoShowCooldown = 36;
      }
    }

    // 3) Advance Fire & Water Show
    let isFiring = false;
    let isSpraying = false;
    if (this.showActive) {
      this.showElapsed += dt;
      if (this.showElapsed < 11) {
        // 3 dramatic rhythmic fire breaths within 11s
        const pulse = this.showElapsed % 3.6;
        isFiring = pulse < 2.2;
      } else if (this.showElapsed < this.showDuration) {
        // Two arching water spray jets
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
      const spawnCount = Math.min(18, this.maxFire - this.fireParticles.length);
      for (let i = 0; i < spawnCount; i++) {
        const isSmoke = Math.random() < 0.16;
        this.fireParticles.push({
          x: this.mouthLocalPos.x + Math.random() * 2.5,
          y: this.mouthLocalPos.y + (Math.random() - 0.5) * 1.8,
          z: this.mouthLocalPos.z + (Math.random() - 0.5) * 2.4,
          vx: 38 + Math.random() * 28,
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
      this.mouthLight.intensity = 115 * flicker;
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
      // Air drag + rising thermal buoyancy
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
        // White-yellow hot core -> rich orange -> deep crimson tip -> fade
        const fade = 1 - t * t;
        this.fireColArr[w * 3] = 1.0 * fade;
        this.fireColArr[w * 3 + 1] = Math.max(0.05, (0.95 - t * 1.15)) * fade;
        this.fireColArr[w * 3 + 2] = Math.max(0.0, (0.65 - t * 1.8)) * fade;
      }
      w++;
    }
    this.fireGeo.setDrawRange(0, w);
    this.fireGeo.attributes.position.needsUpdate = true;
    this.fireGeo.attributes.color.needsUpdate = true;
  }

  private stepWaterParticles(dt: number, emitting: boolean): void {
    if (emitting) {
      const spawnCount = Math.min(20, this.maxWater - this.waterParticles.length);
      for (let i = 0; i < spawnCount; i++) {
        this.waterParticles.push({
          x: this.mouthLocalPos.x + Math.random() * 1.5,
          y: this.mouthLocalPos.y + (Math.random() - 0.5) * 1.4,
          z: this.mouthLocalPos.z + (Math.random() - 0.5) * 1.8,
          vx: 46 + Math.random() * 16,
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
      p.vy -= 18 * dt; // parabolic gravity arc down into the Han River / shore mist!

      this.waterPosArr[w * 3] = p.x;
      this.waterPosArr[w * 3 + 1] = p.y;
      this.waterPosArr[w * 3 + 2] = p.z;

      const fade = (1 - t * 0.78);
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

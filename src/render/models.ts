import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** Per-vertex surface kinds understood by the shared model material */
export const KIND = { plain: 0, paint: 1, head: 2, tail: 3, glass: 4, skin: 5, cloth: 6, accent: 7 } as const;
type Kind = (typeof KIND)[keyof typeof KIND];

type V3 = [number, number, number];

/** Tags a geometry with colour + PBR parameters so whole models merge into one draw call */
export function part(geo: THREE.BufferGeometry, color: number, rough: number, metal: number, kind: Kind = KIND.plain, limb: [number, number, number] = [0, 0, 0]): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const n = g.attributes.position.count;
  const c = new THREE.Color(color);
  const col = new Float32Array(n * 3), p = new Float32Array(n * 3), l = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    col.set([c.r, c.g, c.b], i * 3);
    p.set([rough, metal, kind], i * 3);
    l.set(limb, i * 3);
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', g.attributes.position);
  out.setAttribute('normal', g.attributes.normal);
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.setAttribute('aP', new THREE.BufferAttribute(p, 3));
  out.setAttribute('aL', new THREE.BufferAttribute(l, 3));
  return out;
}

export const merge = (parts: THREE.BufferGeometry[]): THREE.BufferGeometry => mergeVertices(mergeGeometries(parts.map((g) => (g.index ? g.toNonIndexed() : g)))!, 1e-4);

/** Smooth closed surface through elliptical/superelliptical rings */
export function loft(rings: { c: V3; rx: number; ry: number; n?: number }[], axis: 'y' | 'z', seg = 20, caps = true): THREE.BufferGeometry {
  const pos: number[] = [], idx: number[] = [];
  const add = (r: { c: V3; rx: number; ry: number; n?: number }) => {
    const e = 2 / (r.n ?? 2);
    for (let i = 0; i < seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      const u = Math.sign(Math.cos(a)) * Math.pow(Math.abs(Math.cos(a)), e) * r.rx;
      const v = Math.sign(Math.sin(a)) * Math.pow(Math.abs(Math.sin(a)), e) * r.ry;
      if (axis === 'z') pos.push(r.c[0] + u, r.c[1] + v, r.c[2]);
      else pos.push(r.c[0] + u, r.c[1], r.c[2] - v);
    }
  };
  rings.forEach(add);
  for (let r = 0; r < rings.length - 1; r++) for (let i = 0; i < seg; i++) {
    const a = r * seg + i, b = r * seg + ((i + 1) % seg);
    idx.push(a, b, a + seg, b, b + seg, a + seg);
  }
  if (caps) for (const [r, flip] of [[0, true], [rings.length - 1, false]] as [number, boolean][]) {
    const k = pos.length / 3;
    pos.push(...rings[r].c);
    for (let i = 0; i < seg; i++) {
      const a = r * seg + i, b = r * seg + ((i + 1) % seg);
      if (flip) idx.push(k, b, a);
      else idx.push(k, a, b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

const smooth = (pts: [number, number][], x: number): number => {
  if (x <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) {
    if (x <= pts[i][0]) {
      const t = (x - pts[i - 1][0]) / (pts[i][0] - pts[i - 1][0]);
      const s = t * t * (3 - 2 * t) * 0.45 + t * 0.55;
      return pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * s;
    }
  }
  return pts[pts.length - 1][1];
};

const limbSeg = (a: V3, b: V3, r0: number, r1: number, seg = 10): THREE.BufferGeometry => {
  const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b);
  const L = A.distanceTo(B);
  const g = loft(
    [
      { c: [0, -r0 * 0.92, 0], rx: r0 * 0.4, ry: r0 * 0.4 },
      { c: [0, -r0 * 0.5, 0], rx: r0 * 0.87, ry: r0 * 0.87 },
      { c: [0, 0, 0], rx: r0, ry: r0 },
      { c: [0, L * 0.35, 0], rx: r0 * 0.6 + r1 * 0.45, ry: r0 * 0.6 + r1 * 0.45 },
      { c: [0, L, 0], rx: r1, ry: r1 },
      { c: [0, L + r1 * 0.6, 0], rx: r1 * 0.8, ry: r1 * 0.8 },
      { c: [0, L + r1 * 0.95, 0], rx: r1 * 0.3, ry: r1 * 0.3 },
    ],
    'y',
    seg
  );
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), B.clone().sub(A).normalize()));
  return g.translate(A.x, A.y, A.z);
};

// ------------------------------------------------------------------ materials

export interface ModelUniforms {
  uHead: { value: number };
  uTail: { value: number };
  uTime: { value: number };
}

/**
 * One PBR material for every vehicle and person. Instance colour (or `paint`) tints painted panels and clothing.
 * `car` resolves windows, shut lines, lamps, grille and plates per pixel; `walk` animates limbs on the GPU.
 */
export function createModelMaterial(opts: { car?: boolean; walk?: boolean; paint?: THREE.Color } = {}): { mat: THREE.MeshPhysicalMaterial; uniforms: ModelUniforms } {
  const uniforms: ModelUniforms = { uHead: { value: 0 }, uTail: { value: 0 }, uTime: { value: 0 } };
  const mat = new THREE.MeshPhysicalMaterial({ vertexColors: true, clearcoat: 1, clearcoatRoughness: 0.04 });
  const paint = { value: opts.paint ?? new THREE.Color(1, 1, 1) };
  mat.customProgramCacheKey = () => `model-${opts.car ? 'car' : ''}-${opts.walk ? 'walk' : ''}`;
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms, { uPaint: paint });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\nattribute vec3 aP; attribute vec3 aL; varying vec3 vP; varying vec3 vO; varying vec3 vL; varying vec3 vON; varying vec3 vBase; varying vec3 vInst; uniform float uTime;`)
      .replace('#include <color_vertex>', `vBase = color; vInst = vec3(1.0);\n#ifdef USE_INSTANCING_COLOR\nvInst = instanceColor;\n#endif\nvColor = vec3(1.0);`)
      .replace(
        '#include <beginnormal_vertex>',
        `#include <beginnormal_vertex>\nvP = aP; vO = position; vL = aL; vON = normal;
        ${opts.walk ? `
        float wPh = uTime * 6.8 + float(gl_InstanceID) * 2.13;
        float wHipA = 0.0; float wKneeA = 0.0; float wKneeW = 0.0; float wBob = 0.0;
        if (aL.x > 0.0) {
          float wSide = aL.y >= 0.0 ? 1.0 : -1.0;
          float wLP = wPh + (wSide < 0.0 ? 3.14159265 : 0.0);
          wBob = abs(sin(wPh)) * 0.026;
          if (aL.x < 1.1 && aL.y != 0.0) {
            // Leg: hip swing (+ swings forward to -Z) + anatomical backward knee bend (- bends calf to +Z)
            wHipA = sin(wLP) * 0.44;
            wKneeA = -(0.06 + pow(max(0.0, cos(wLP)), 1.25) * 0.88);
            wKneeW = 1.0 - smoothstep(0.41, 0.55, position.y);
            float kAng = wKneeA * wKneeW;
            float kc = cos(kAng), ks = sin(kAng);
            objectNormal.yz = mat2(kc, ks, -ks, kc) * objectNormal.yz;
            float hc = cos(wHipA), hs = sin(wHipA);
            objectNormal.yz = mat2(hc, hs, -hs, hc) * objectNormal.yz;
          } else if (aL.x > 1.2 && aL.y != 0.0) {
            // Arm: opposite shoulder swing + natural forward elbow bend (+ bends forearm to -Z)
            wHipA = sin(wLP) * 0.38;
            wKneeA = 0.24 + max(0.0, sin(wLP)) * 0.24;
            wKneeW = 1.0 - smoothstep(1.06, 1.20, position.y);
            float eAng = wKneeA * wKneeW;
            float ec = cos(eAng), es = sin(eAng);
            objectNormal.yz = mat2(ec, es, -es, ec) * objectNormal.yz;
            float sc = cos(wHipA), ss = sin(wHipA);
            objectNormal.yz = mat2(sc, ss, -ss, sc) * objectNormal.yz;
          }
        }` : ''}`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>\n${opts.walk ? `
        if (aL.x > 0.0) {
          if (aL.x < 1.1 && aL.y != 0.0) {
            float kAng = wKneeA * wKneeW;
            float kc = cos(kAng), ks = sin(kAng);
            transformed.y -= 0.48;
            transformed.z += 0.012;
            transformed.yz = mat2(kc, ks, -ks, kc) * transformed.yz;
            transformed.y += 0.48;
            transformed.z -= 0.012;
            float hc = cos(wHipA), hs = sin(wHipA);
            transformed.y -= aL.x;
            transformed.yz = mat2(hc, hs, -hs, hc) * transformed.yz;
            transformed.y += aL.x;
          } else if (aL.x > 1.2 && aL.y != 0.0) {
            float eAng = wKneeA * wKneeW;
            float ec = cos(eAng), es = sin(eAng);
            transformed.y -= 1.11;
            transformed.yz = mat2(ec, es, -es, ec) * transformed.yz;
            transformed.y += 1.11;
            float sc = cos(wHipA), ss = sin(wHipA);
            transformed.y -= aL.x;
            transformed.yz = mat2(sc, ss, -ss, sc) * transformed.yz;
            transformed.y += aL.x;
          }
        }
        transformed.y += abs(sin(uTime * 6.8 + float(gl_InstanceID) * 2.13)) * 0.026;` : ''}`
      );
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vP; varying vec3 vO; varying vec3 vL; varying vec3 vON; varying vec3 vBase; varying vec3 vInst; uniform vec3 uPaint; uniform float uHead, uTail; float mR, mM, mC; vec3 mE;
      float bnd(float x, float a, float b) { float w = fwidth(x) + 1e-4; return smoothstep(a - w, a + w, x) * (1.0 - smoothstep(b - w, b + w, x)); }
      float lin(float x, float w) { float f = fwidth(x) + 1e-4; return 1.0 - smoothstep(w, w + f, abs(x)); }`)
      .replace(
        '#include <color_fragment>',
        `
        float kd = floor(vP.z + 0.5); vec3 tint = uPaint * vInst; diffuseColor.rgb = vBase; mR = vP.x; mM = vP.y; mC = 0.0; mE = vec3(0.0);
        if (kd == 1.0) { diffuseColor.rgb = tint; mC = 1.0; mR = 0.42; mM = 0.35; }
        else if (kd == 2.0) { mE = vec3(1.0, 0.90, 0.72) * uHead; mC = 1.0; }
        else if (kd == 3.0) { mE = vec3(1.0, 0.035, 0.015) * uTail; mC = 1.0; }
        else if (kd == 4.0) { mC = 1.0; }
        else if (kd == 6.0) { diffuseColor.rgb = tint * (0.86 + 0.14 * sin(vO.x * 21.0 + vO.y * 13.0) * sin(vO.y * 31.0 + vO.z * 17.0)); }
        ${
          opts.car
            ? `
        if (kd == 1.0) {
          vec3 p = vO; float ax = abs(p.x), belt = vL.x, top = vL.y; vec3 n = normalize(vON); float side = smoothstep(0.42, 0.55, abs(n.x));
          float gl = 0.0; // glazing
          float h = (p.y - belt) / max(top - belt, 0.05);
          if (top - belt > 0.10) {
            float sw = bnd(h, 0.10, 0.84) * bnd(p.z, -0.62 + (h - 0.1) * 0.52, 1.42 - (h - 0.1) * 0.42) * side; sw *= 1.0 - lin(p.z - 0.32, 0.045) * 0.999; 
            float fw = (1.0 - side) * bnd(p.z, -1.02, -0.24) * step(n.z, 0.1) * bnd(ax, -1.0, 0.60 + (0.0 - p.z) * 0.10);
            float rw = (1.0 - side) * bnd(p.z, 1.10, 1.74) * step(-0.1, n.z) * bnd(ax, -1.0, 0.56);
            gl = clamp(sw + fw + rw, 0.0, 1.0);
          }
          vec3 col = tint;
          float seam = 0.0; // shut lines
          float body = bnd(p.y, 0.34, belt + 0.02) * smoothstep(0.55, 0.75, abs(n.x));
          seam = max(seam, body * max(lin(p.z + 0.72, 0.006), max(lin(p.z - 0.32, 0.006), lin(p.z - 1.22 - (p.y - 0.6) * 0.25, 0.006))));
          seam = max(seam, bnd(p.z, -2.05, -1.0) * lin(ax - 0.72 - p.z * 0.02, 0.006) * step(0.5, n.y)); seam = max(seam, lin(p.z + 0.98, 0.012) * step(0.4, n.y) * step(h, 0.2));
          col = mix(col, vec3(0.004), seam * 0.9);
          float trim = (1.0 - smoothstep(0.27, 0.30, p.y)); col = mix(col, vec3(0.018), trim); mR = mix(mR, 0.75, trim); mC = mix(mC, 0.0, trim);
          float hdl = body * bnd(p.y, belt - 0.17, belt - 0.135) * max(bnd(p.z, 0.06, 0.24), bnd(p.z, 0.94, 1.12)); col = mix(col, vec3(0.55), hdl); mM = mix(mM, 1.0, hdl); mR = mix(mR, 0.15, hdl);
          if (p.z < -1.72) { // nose: grille, lamps, plate
            float gr = bnd(p.y, 0.46, 0.63) * bnd(ax, -1.0, 0.46) * step(p.z, -2.0); col = mix(col, vec3(0.012) + 0.05 * lin(fract(p.y * 24.0) - 0.5, 0.16), gr); mM = mix(mM, 0.5, gr);
            float lo = bnd(p.y, 0.30, 0.41) * bnd(ax, -1.0, 0.62) * step(p.z, -2.0); col = mix(col, vec3(0.01), lo); mR = mix(mR, 0.8, lo);
            float hl = bnd(p.y, 0.605 + (ax - 0.5) * 0.06, 0.725 + (ax - 0.5) * 0.10) * bnd(ax, 0.50, 0.90); col = mix(col, vec3(0.72, 0.76, 0.80), hl); float core = 1.0 - smoothstep(0.02, 0.075, length(vec2((ax - 0.68) * 0.75, p.y - 0.665))); mE += vec3(1.0, 0.92, 0.78) * uHead * hl * (0.12 + 1.6 * core); mR = mix(mR, 0.08, hl); mM = mix(mM, 0.4, hl);
          }
          if (p.z > 1.8) {
            float tl = bnd(p.y, 0.72, 0.86) * bnd(ax, 0.42, 0.92); col = mix(col, vec3(0.28, 0.008, 0.006), tl); mE += vec3(1.0, 0.03, 0.012) * uTail * tl * (0.35 + 0.65 * lin(fract(ax * 16.0) - 0.5, 0.3)); mR = mix(mR, 0.1, tl);
            float lp = bnd(p.y, 0.52, 0.64) * bnd(ax, -1.0, 0.25); col = mix(col, vec3(0.72), lp); col = mix(col, vec3(0.03), lp * bnd(p.y, 0.55, 0.61) * step(0.45, fract(p.x * 17.0)) * bnd(ax, -1.0, 0.2)); mM = mix(mM, 0.0, lp); mR = mix(mR, 0.6, lp);
          }
          float rub = smoothstep(0.0, 0.5, gl) * (1.0 - gl); col = mix(col, vec3(0.01), rub);
          col = mix(col, vec3(0.006, 0.008, 0.009), gl); mR = mix(mR, 0.03, gl); mM = mix(mM, 0.0, gl);
          diffuseColor.rgb = col;
        }`
            : ''
        }`
      )
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mR;')
      .replace('#include <normal_fragment_maps>', `if ((vP.z > 5.5 && vP.z < 6.5) || (vP.z < 0.5 && vP.x > 0.855 && vP.x < 0.865)) { // fabric creases
        float hh = sin(vO.y * 38.0 + sin(vO.x * 17.0 + vO.z * 11.0) * 2.2) * sin(vO.x * 13.0 - vO.y * 21.0 + vO.z * 19.0) * 0.0032 + sin(vO.y * 95.0 + vO.x * 60.0 + sin(vO.z * 40.0)) * 0.0006;
        vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition); vec3 r1 = cross(sy, normal), r2 = cross(normal, sx); float dt = dot(sx, r1);
        normal = normalize(abs(dt) * normal - sign(dt) * (dFdx(hh) * r1 + dFdy(hh) * r2)); }`)
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = mM;')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += mE;')
      .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\nmaterial.clearcoat *= mC;');
  };
  return { mat, uniforms };
}

// ------------------------------------------------------------------ car

export const CAR_WHEELS: V3[] = [[-0.79, 0.335, -1.36], [0.79, 0.335, -1.36], [-0.79, 0.335, 1.33], [0.79, 0.335, 1.33]];

/** Lofted modern sedan shell. Forward = -Z, 4.45 m long. aL carries (beltline, roofline) for the shader. */
export function carBody(): THREE.BufferGeometry {
  const NZ = 92, NS = 30;
  const hood: [number, number][] = [[-2.22, 0.50], [-2.18, 0.60], [-2.05, 0.72], [-1.7, 0.80], [-1.05, 0.93], [-0.6, 0.96], [0.6, 0.98], [1.5, 1.02], [1.95, 1.04], [2.12, 1.0], [2.2, 0.82], [2.23, 0.62]];
  const roof: [number, number][] = [[-1.06, 0], [-0.62, 0.55], [-0.2, 0.93], [0.25, 1.0], [0.8, 0.96], [1.25, 0.70], [1.62, 0.27], [1.86, 0]];
  const width: [number, number][] = [[-2.22, 0.62], [-2.15, 0.74], [-1.95, 0.85], [-1.4, 0.905], [0, 0.915], [1.4, 0.905], [1.95, 0.85], [2.15, 0.77], [2.23, 0.68]];
  const pos: number[] = [], aux: number[] = [], idx: number[] = [];
  const R = 0.395;
  for (let i = 0; i <= NZ; i++) {
    const z = -2.22 + 4.45 * (0.5 - 0.5 * Math.cos((i / NZ) * Math.PI)) * 0.35 + 4.45 * (i / NZ) * 0.65;
    const belt = smooth(hood, z), g = smooth(roof, z), w = smooth(width, z);
    const top = belt + g * 0.47;
    const sill = 0.21 + 0.1 * Math.pow(Math.abs(z) / 2.23, 6);
    const rw = 0.60 - 0.05 * Math.max(0, z);
    const ctrl: THREE.Vector2[] = [
      new THREE.Vector2(0, sill), new THREE.Vector2(w * 0.86, sill), new THREE.Vector2(w * 0.97, sill + 0.09),
      new THREE.Vector2(w * 0.985, sill + (belt - sill) * 0.45), new THREE.Vector2(w, sill + (belt - sill) * 0.70), new THREE.Vector2(w * 0.965, belt - 0.035),
    ];
    if (g > 0.02) {
      const k = Math.min(1, g * 2.2);
      ctrl.push(new THREE.Vector2(w * (0.965 - 0.05 * k), belt + 0.01), new THREE.Vector2(THREE.MathUtils.lerp(w * 0.9, rw + 0.07, k), belt + (top - belt) * 0.62), new THREE.Vector2(THREE.MathUtils.lerp(w * 0.82, rw, k), top - 0.05 * k), new THREE.Vector2(THREE.MathUtils.lerp(w * 0.6, rw * 0.8, k), top - 0.008), new THREE.Vector2(0, top + 0.018));
    } else ctrl.push(new THREE.Vector2(w * 0.86, belt - 0.005), new THREE.Vector2(w * 0.6, belt + 0.012), new THREE.Vector2(w * 0.3, belt + 0.02), new THREE.Vector2(w * 0.15, belt + 0.022), new THREE.Vector2(0, belt + 0.024));
    const curve = new THREE.CatmullRomCurve3(ctrl.map((c) => new THREE.Vector3(c.x, c.y, 0)), false, 'catmullrom', 0.3);
    const half: V3[] = [];
    for (let j = 0; j <= NS; j++) {
      const p = curve.getPoint(j / NS);
      let y = p.y;
      let x = Math.max(0, p.x);
      // Carve wheel arches out of the flanks
      for (const wz of [-1.36, 1.33]) {
        const d = Math.abs(z - wz);
        if (d < R && x > 0.5) {
          const arch = 0.335 + Math.sqrt(R * R - d * d);
          if (y < arch) {
            y = arch;
            x = Math.min(x, w * 0.99);
          }
        } else if (d < R + 0.05 && x > 0.7 && y < 0.78) x += 0.012;
      }
      half.push([x, y, z]);
    }
    const ring = [...half, ...half.slice(1, -1).reverse().map(([x, y, zz]): V3 => [-x, y, zz])];
    ring.forEach((p) => {
      pos.push(...p);
      aux.push(belt, top, 0);
    });
  }
  const M = NS * 2;
  for (let i = 0; i < NZ; i++) for (let j = 0; j < M; j++) {
    const a = i * M + j, b = i * M + ((j + 1) % M);
    idx.push(a, a + M, b, b, a + M, b + M);
  }
  for (const [r, f] of [[0, 0], [NZ, 1]]) {
    const k = pos.length / 3;
    pos.push(0, 0.5, r ? 2.235 : -2.225);
    aux.push(0.6, 0.6, 0);
    for (let j = 0; j < M; j++) {
      const a = r * M + j, b = r * M + ((j + 1) % M);
      if (f) idx.push(k, b, a);
      else idx.push(k, a, b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  // Ensure outward orientation
  const probe = g.attributes.normal;
  let s = 0;
  for (let i = 0; i < probe.count; i++) s += probe.getX(i) * g.attributes.position.getX(i);
  if (s < 0) {
    const ix = g.index!.array;
    for (let i = 0; i < ix.length; i += 3) {
      const t = ix[i];
      ix[i] = ix[i + 1];
      ix[i + 1] = t;
    }
    g.computeVertexNormals();
  }
  const n = pos.length / 3;
  g.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(n * 3).fill(1), 3));
  const p = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) p.set([0.4, 0.3, KIND.paint], i * 3);
  g.setAttribute('aP', new THREE.BufferAttribute(p, 3));
  g.setAttribute('aL', new THREE.Float32BufferAttribute(aux, 3));

  const extras: THREE.BufferGeometry[] = [];
  for (const sd of [-1, 1]) {
    extras.push(part(loft([{ c: [sd * 0.96, 1.0, -0.80], rx: 0.05, ry: 0.035 }, { c: [sd * 1.0, 1.0, -0.76], rx: 0.10, ry: 0.07, n: 3 }, { c: [sd * 1.0, 1.0, -0.66], rx: 0.10, ry: 0.065, n: 3 }], 'z', 12), 0x101214, 0.25, 0.1, KIND.glass));
    for (const wz of [-1.36, 1.33]) extras.push(part(new THREE.CylinderGeometry(0.4, 0.4, 0.32, 20, 1, true, 0, Math.PI).rotateZ(Math.PI / 2).translate(sd * 0.68, 0.335, wz), 0x040404, 1, 0));
  }
  extras.push(part(new THREE.BoxGeometry(1.3, 0.1, 3.3).translate(0, 0.25, 0), 0x050505, 1, 0));
  return merge([g, ...extras]);
}

/** Alloy wheel + tyre, axle along X */
export function wheel(radius: number, width: number, spokes = 10): THREE.BufferGeometry {
  const r = radius, w = width / 2, rim = r * 0.68;
  const prof = [[rim, -w * 0.9], [r * 0.93, -w], [r * 0.985, -w * 0.8], [r, -w * 0.5], [r, w * 0.5], [r * 0.985, w * 0.8], [r * 0.93, w], [rim, w * 0.9]].map(([x, y]) => new THREE.Vector2(x, y));
  const parts = [
    part(new THREE.LatheGeometry(prof, 36).rotateZ(Math.PI / 2), 0x0b0b0c, 0.92, 0),
    part(new THREE.LatheGeometry([[rim * 0.92, -w * 0.88], [rim * 1.01, -w * 0.95], [rim * 1.01, w * 0.95], [rim * 0.92, w * 0.88], [rim * 0.88, 0]].map(([x, y]) => new THREE.Vector2(x, y)), 32).rotateZ(Math.PI / 2), 0xb9bdc2, 0.22, 1),
    part(new THREE.CylinderGeometry(rim * 0.6, rim * 0.6, w * 0.5, 20).rotateZ(Math.PI / 2), 0x55585c, 0.45, 0.9),
    part(new THREE.CylinderGeometry(rim * 0.2, rim * 0.24, w * 1.9, 14).rotateZ(Math.PI / 2), 0xaeb3b8, 0.25, 1),
  ];
  for (let i = 0; i < spokes; i++) parts.push(part(new THREE.BoxGeometry(w * 1.5, rim * 0.86, rim * (spokes > 7 ? 0.09 : 0.17)).translate(0, rim * 0.52, 0).rotateX((i / spokes) * Math.PI * 2), 0xb4b9be, 0.24, 1));
  return merge(parts);
}

// ------------------------------------------------------------------ people

export interface HumanStyle {
  hat?: 'nonla' | 'helmet' | 'none';
  pack?: boolean;
  skin?: number;
  hair?: number;
  pants?: number;
  shirt?: number;
}

function headParts(y: number, z: number, st: HumanStyle, tiltFwd = 0): THREE.BufferGeometry[] {
  const skin = st.skin ?? 0xb98362, hair = st.hair ?? 0x0c0a09;
  const m = new THREE.Matrix4().makeRotationX(tiltFwd).setPosition(0, y, z);
  const out = [
    part(loft([{ c: [0, -0.125, -0.02], rx: 0.03, ry: 0.035 }, { c: [0, -0.105, -0.025], rx: 0.048, ry: 0.06 }, { c: [0, -0.05, -0.008], rx: 0.066, ry: 0.084 }, { c: [0, 0.02, 0], rx: 0.075, ry: 0.094 }, { c: [0, 0.08, 0.004], rx: 0.071, ry: 0.09 }, { c: [0, 0.115, 0.006], rx: 0.048, ry: 0.062 }, { c: [0, 0.125, 0.006], rx: 0.01, ry: 0.01 }], 'y', 20), skin, 0.55, 0, KIND.skin),
    part(new THREE.SphereGeometry(0.014, 8, 8).scale(0.8, 1.7, 1.1).rotateX(-0.3).translate(0, -0.012, -0.092), skin, 0.55, 0, KIND.skin),
  ];
  for (const s of [-1, 1]) {
    out.push(part(new THREE.SphereGeometry(0.02, 8, 8).scale(0.5, 1.2, 0.8).translate(s * 0.077, -0.005, 0.01), skin, 0.6, 0, KIND.skin));
    out.push(part(new THREE.SphereGeometry(0.0095, 8, 6).scale(1.3, 0.7, 0.5).translate(s * 0.03, 0.018, -0.088), 0x0a0807, 0.15, 0));
  }
  if (st.hat !== 'helmet') out.push(part(loft([{ c: [0, -0.055, 0.045], rx: 0.062, ry: 0.052 }, { c: [0, 0.0, 0.026], rx: 0.081, ry: 0.079 }, { c: [0, 0.065, 0.016], rx: 0.082, ry: 0.092 }, { c: [0, 0.115, 0.012], rx: 0.062, ry: 0.076 }, { c: [0, 0.14, 0.01], rx: 0.02, ry: 0.025 }], 'y', 18), hair, 0.5, 0));
  if (st.hat === 'nonla') {
    out.push(part(new THREE.ConeGeometry(0.235, 0.17, 40, 6, true).translate(0, 0.135, 0), 0xc9ab74, 0.8, 0));
    out.push(part(new THREE.ConeGeometry(0.232, 0.165, 40, 1, true).scale(-1, 1, 1).translate(0, 0.132, 0), 0x8a7148, 0.9, 0));
    for (let i = 1; i < 9; i++) out.push(part(new THREE.TorusGeometry(0.236 * (i / 8.6), 0.0016, 4, 36).rotateX(Math.PI / 2).translate(0, 0.22 - 0.17 * (i / 8.6), 0), 0x8f7443, 0.8, 0));
  }
  if (st.hat === 'helmet') {
    out.push(part(new THREE.SphereGeometry(0.128, 28, 18, 0, Math.PI * 2, 0, Math.PI * 0.60).scale(0.94, 1.02, 1.08).translate(0, 0.035, 0.012), 0xffffff, 0.25, 0, KIND.accent));
    out.push(part(new THREE.SphereGeometry(0.131, 24, 6, Math.PI * 0.1, Math.PI * 0.8, Math.PI * 0.38, Math.PI * 0.13).scale(0.94, 1.02, -1.1).translate(0, 0.035, 0.01), 0x0a0c0e, 0.06, 0, KIND.glass));
    out.push(part(new THREE.TorusGeometry(0.119, 0.006, 6, 30).rotateX(Math.PI / 2).scale(1, 1, 1.09).translate(0, -0.003, 0.012), 0x111111, 0.6, 0));
  }
  return out.map((g) => g.applyMatrix4(m));
}

const hand = (p: V3, skin: number, limb?: V3) => part(new THREE.SphereGeometry(0.043, 10, 8).scale(0.6, 1.25, 1).translate(...p), skin, 0.55, 0, KIND.skin, limb);

/** Standing figure pieces. Limbs are returned separately (pivot at joint) for CPU animation, or merged with GPU limb tags. */
export function human(st: HumanStyle): { torso: THREE.BufferGeometry; thigh: THREE.BufferGeometry; shin: THREE.BufferGeometry; arm: THREE.BufferGeometry; crowd: THREE.BufferGeometry } {
  const skin = st.skin ?? 0xb98362, pants = st.pants ?? 0x1b2431;
  const torsoP = [
    part(loft([{ c: [0, 0.86, 0], rx: 0.10, ry: 0.07 }, { c: [0, 0.90, 0], rx: 0.158, ry: 0.112 }, { c: [0, 0.99, 0.004], rx: 0.166, ry: 0.118 }, { c: [0, 1.035, 0.002], rx: 0.158, ry: 0.112 }], 'y', 22), pants, 0.85, 0),
    part(loft([{ c: [0, 0.965, 0.002], rx: 0.176, ry: 0.126 }, { c: [0, 1.05, 0], rx: 0.163, ry: 0.117 }, { c: [0, 1.17, -0.006], rx: 0.170, ry: 0.122 }, { c: [0, 1.30, -0.006], rx: 0.196, ry: 0.126 }, { c: [0, 1.385, 0], rx: 0.203, ry: 0.104 }, { c: [0, 1.428, 0.006], rx: 0.158, ry: 0.082 }, { c: [0, 1.462, 0.008], rx: 0.066, ry: 0.062 }], 'y', 24), st.shirt ?? 0xffffff, 0.86, 0, KIND.cloth),
    part(loft([{ c: [0, 1.43, 0.008], rx: 0.055, ry: 0.056 }, { c: [0, 1.55, -0.004], rx: 0.05, ry: 0.053 }], 'y', 14), skin, 0.6, 0, KIND.skin),
    ...headParts(1.635, -0.012, st),
  ];
  if (st.pack) {
    torsoP.push(part(loft([{ c: [0, 1.0, 0.17], rx: 0.11, ry: 0.05, n: 3.2 }, { c: [0, 1.03, 0.18], rx: 0.142, ry: 0.078, n: 3.2 }, { c: [0, 1.2, 0.185], rx: 0.147, ry: 0.088, n: 3 }, { c: [0, 1.36, 0.17], rx: 0.13, ry: 0.066, n: 2.8 }, { c: [0, 1.41, 0.15], rx: 0.07, ry: 0.03 }], 'y', 24), 0x3a3f35, 0.88, 0));
    torsoP.push(part(loft([{ c: [0, 1.04, 0.262], rx: 0.09, ry: 0.02, n: 3 }, { c: [0, 1.06, 0.268], rx: 0.105, ry: 0.032, n: 3 }, { c: [0, 1.16, 0.272], rx: 0.105, ry: 0.032, n: 3 }, { c: [0, 1.18, 0.264], rx: 0.09, ry: 0.02, n: 3 }], 'y', 16), 0x2c3129, 0.9, 0));
    for (const s of [-1, 1]) torsoP.push(part(new THREE.TorusGeometry(0.145, 0.017, 6, 26).scale(1, 1.0, 1.32).rotateY(Math.PI / 2).translate(s * 0.112, 1.275, 0.06), 0x23271f, 0.9, 0));
  }
  const thigh = merge([part(limbSeg([0, 0, 0], [0, -0.42, -0.012], 0.086, 0.057, 14), pants, 0.86, 0)]);
  const shoe = () => loft([{ c: [0, 0.030, 0.085], rx: 0.026, ry: 0.030 }, { c: [0, 0.044, 0.06], rx: 0.04, ry: 0.044, n: 2.6 }, { c: [0, 0.044, -0.02], rx: 0.044, ry: 0.044, n: 2.8 }, { c: [0, 0.032, -0.12], rx: 0.048, ry: 0.032, n: 2.8 }, { c: [0, 0.020, -0.175], rx: 0.03, ry: 0.020 }], 'z', 14);
  const shin = merge([part(limbSeg([0, 0, 0], [0, -0.36, 0.022], 0.06, 0.047, 14), pants, 0.86, 0), part(shoe().translate(0, -0.48, 0.012).scale(0.95, 1, 0.92), 0x8f8c86, 0.7, 0), part(new THREE.BoxGeometry(0.092, 0.018, 0.22).translate(0, -0.471, -0.03), 0xc9c7c0, 0.7, 0)]);
  const armP = (s: V3, limb?: V3) => {
    const at = (p: V3): V3 => [s[0] + p[0], s[1] + p[1], s[2] + p[2]];
    return [
      part(limbSeg(at([0, -0.012, 0]), at([0, -0.22, 0.012]), 0.053, 0.056, 12), st.shirt ?? 0xffffff, 0.86, 0, KIND.cloth, limb),
      part(limbSeg(at([0, -0.17, 0.012]), at([0, -0.285, 0.006]), 0.039, 0.036, 10), skin, 0.55, 0, KIND.skin, limb),
      part(limbSeg(at([0, -0.285, 0.006]), at([0, -0.50, -0.05]), 0.037, 0.026, 10), skin, 0.55, 0, KIND.skin, limb),
      hand(at([0, -0.56, -0.064]), skin, limb),
    ];
  };
  const crowd: THREE.BufferGeometry[] = [...torsoP.map((g) => g.clone())];
  for (const s of [-1, 1]) {
    const L: V3 = [0.9, 0.5 * s, 0];
    const x = s * 0.088;
    crowd.push(part(limbSeg([x, 0.9, 0], [x, 0.48, -0.012], 0.086, 0.057, 9), pants, 0.86, 0, KIND.plain, L), part(limbSeg([x, 0.48, -0.012], [x, 0.09, 0.012], 0.06, 0.047, 9), pants, 0.86, 0, KIND.plain, L), part(shoe().translate(x, 0.0, 0), 0x2a2a2a, 0.6, 0, KIND.plain, L));
    crowd.push(...armP([s * 0.195, 1.385, 0], [1.385, -0.42 * s, 0]));
  }
  return { torso: merge(torsoP), thigh, shin, arm: merge(armP([0, 0, 0])), crowd: merge(crowd) };
}

// ------------------------------------------------------------------ scooter

export const SCOOTER_FORK: V3 = [0, 0.27, -0.62];
export const SCOOTER_REAR: V3 = [0, 0.27, 0.60];

/** Modern Honda-style step-through. Forward = -Z. */
export function scooter(): { body: THREE.BufferGeometry; fork: THREE.BufferGeometry; wheel: THREE.BufferGeometry } {
  const P = KIND.paint;
  const body = [
    // tail section and side fairings
    part(loft([{ c: [0, 0.62, -0.12], rx: 0.07, ry: 0.05 }, { c: [0, 0.60, -0.04], rx: 0.115, ry: 0.13, n: 2.6 }, { c: [0, 0.60, 0.2], rx: 0.15, ry: 0.145, n: 2.6 }, { c: [0, 0.65, 0.5], rx: 0.145, ry: 0.115, n: 2.4 }, { c: [0, 0.72, 0.78], rx: 0.09, ry: 0.06, n: 2.2 }, { c: [0, 0.745, 0.86], rx: 0.05, ry: 0.03 }], 'z', 26), 0xffffff, 0.4, 0.3, P),
    part(loft([{ c: [0, 0.30, -0.42], rx: 0.12, ry: 0.03, n: 3 }, { c: [0, 0.29, -0.3], rx: 0.15, ry: 0.055, n: 3 }, { c: [0, 0.30, 0.0], rx: 0.15, ry: 0.06, n: 3 }, { c: [0, 0.38, 0.12], rx: 0.13, ry: 0.10, n: 2.6 }, { c: [0, 0.42, 0.3], rx: 0.10, ry: 0.10 }], 'z', 20), 0x121315, 0.7, 0),
    // seat
    part(loft([{ c: [0, 0.755, -0.10], rx: 0.07, ry: 0.03 }, { c: [0, 0.775, -0.03], rx: 0.115, ry: 0.05, n: 2.6 }, { c: [0, 0.78, 0.18], rx: 0.14, ry: 0.052, n: 2.6 }, { c: [0, 0.80, 0.30], rx: 0.135, ry: 0.058, n: 2.6 }, { c: [0, 0.815, 0.58], rx: 0.115, ry: 0.045, n: 2.4 }, { c: [0, 0.81, 0.70], rx: 0.07, ry: 0.025 }], 'z', 22), 0x0c0c0d, 0.62, 0),
    // engine, exhaust with heat shield
    part(loft([{ c: [0.03, 0.30, 0.16], rx: 0.09, ry: 0.08, n: 3 }, { c: [0.05, 0.28, 0.34], rx: 0.10, ry: 0.10, n: 3 }, { c: [0.06, 0.27, 0.60], rx: 0.055, ry: 0.07, n: 3 }], 'z', 14), 0x4a4d50, 0.45, 0.8),
    part(loft([{ c: [-0.17, 0.27, 0.28], rx: 0.03, ry: 0.03 }, { c: [-0.175, 0.30, 0.40], rx: 0.052, ry: 0.062 }, { c: [-0.18, 0.36, 0.80], rx: 0.055, ry: 0.066 }, { c: [-0.18, 0.375, 0.86], rx: 0.03, ry: 0.035 }], 'z', 16), 0x1c1d1f, 0.4, 0.6),
    part(loft([{ c: [-0.215, 0.315, 0.44], rx: 0.02, ry: 0.045 }, { c: [-0.222, 0.35, 0.74], rx: 0.02, ry: 0.05 }], 'z', 12), 0xa9adb1, 0.25, 1),
    // grab rail, shocks, tail lamp, plate, rear hugger
    part(new THREE.TorusGeometry(0.11, 0.012, 8, 20, Math.PI).rotateX(-Math.PI / 2).rotateY(Math.PI).translate(0, 0.80, 0.74), 0x9ea2a6, 0.3, 1),
    part(limbSeg([0.11, 0.30, 0.60], [0.11, 0.60, 0.48], 0.024, 0.024, 8), 0x8a0c0c, 0.4, 0.3),
    part(new THREE.SphereGeometry(0.07, 16, 10).scale(1.15, 0.55, 0.5).translate(0, 0.735, 0.85), 0x5a0503, 0.12, 0, KIND.tail),
    part(new THREE.BoxGeometry(0.19, 0.14, 0.006).rotateX(-0.25).translate(0, 0.55, 0.90), 0xd9d9d4, 0.6, 0),
    part(new THREE.BoxGeometry(0.14, 0.018, 0.008).rotateX(-0.25).translate(0, 0.57, 0.899), 0x161616, 0.6, 0),
    part(new THREE.BoxGeometry(0.13, 0.018, 0.008).rotateX(-0.25).translate(0, 0.535, 0.908), 0x161616, 0.6, 0),
    part(new THREE.BoxGeometry(0.04, 0.24, 0.03).rotateX(-0.3).translate(0, 0.63, 0.86), 0x0c0c0d, 0.8, 0),
    // leg shield
    part(loft([{ c: [0, 0.32, -0.34], rx: 0.14, ry: 0.03, n: 3 }, { c: [0, 0.46, -0.42], rx: 0.185, ry: 0.045, n: 3 }, { c: [0, 0.66, -0.485], rx: 0.19, ry: 0.055, n: 2.8 }, { c: [0, 0.84, -0.53], rx: 0.145, ry: 0.055, n: 2.6 }, { c: [0, 0.93, -0.55], rx: 0.07, ry: 0.035 }], 'y', 26), 0xffffff, 0.4, 0.3, P),
    part(loft([{ c: [0, 0.40, -0.352], rx: 0.13, ry: 0.02, n: 3 }, { c: [0, 0.62, -0.42], rx: 0.155, ry: 0.03, n: 3 }, { c: [0, 0.80, -0.475], rx: 0.115, ry: 0.03, n: 3 }], 'y', 18), 0x141517, 0.75, 0),
  ];
  // Fork assembly: origin at front axle
  const fk = [
    part(limbSeg([-0.07, 0, 0], [-0.07, 0.36, 0.085], 0.022, 0.024, 10), 0xa4a8ac, 0.25, 1),
    part(limbSeg([0.07, 0, 0], [0.07, 0.36, 0.085], 0.022, 0.024, 10), 0xa4a8ac, 0.25, 1),
    part(new THREE.TorusGeometry(0.30, 0.055, 8, 26, Math.PI * 0.62).scale(1, 1, 1.15).rotateY(Math.PI / 2).rotateX(-0.45), 0xffffff, 0.4, 0.3, P),
    part(limbSeg([0, 0.36, 0.09], [0, 0.72, 0.18], 0.03, 0.03, 10), 0x222426, 0.5, 0.6),
    // handlebar cowl, headlamp, instruments
    part(loft([{ c: [0, 0.725, 0.005], rx: 0.07, ry: 0.045 }, { c: [0, 0.735, 0.03], rx: 0.115, ry: 0.075, n: 2.4 }, { c: [0, 0.755, 0.12], rx: 0.12, ry: 0.07, n: 2.4 }, { c: [0, 0.775, 0.2], rx: 0.07, ry: 0.03 }], 'z', 22), 0xffffff, 0.4, 0.3, P),
    part(new THREE.SphereGeometry(0.075, 20, 12).scale(1.2, 0.72, 0.42).translate(0, 0.735, 0.0), 0xcfd6dc, 0.05, 0, KIND.head),
    part(new THREE.BoxGeometry(0.13, 0.012, 0.075).rotateX(0.5).translate(0, 0.83, 0.12), 0x080a0c, 0.1, 0, KIND.glass),
  ];
  for (const s of [-1, 1]) {
    fk.push(part(limbSeg([s * 0.10, 0.765, 0.12], [s * 0.33, 0.80, 0.20], 0.013, 0.013, 8), 0x9ea2a6, 0.25, 1));
    fk.push(part(limbSeg([s * 0.25, 0.79, 0.175], [s * 0.35, 0.803, 0.21], 0.021, 0.02, 10), 0x0b0b0c, 0.9, 0));
    fk.push(part(limbSeg([s * 0.24, 0.79, 0.13], [s * 0.34, 0.79, 0.15], 0.006, 0.006, 6), 0xb0b4b8, 0.25, 1));
    fk.push(part(limbSeg([s * 0.21, 0.79, 0.16], [s * 0.27, 0.98, 0.15], 0.007, 0.007, 6), 0x101112, 0.5, 0.3));
    fk.push(part(new THREE.SphereGeometry(0.055, 14, 10).scale(1.15, 0.8, 0.35).translate(s * 0.285, 1.005, 0.15), 0x0d0e10, 0.2, 0.1, KIND.glass));
    fk.push(part(new THREE.CircleGeometry(0.045, 16).scale(1.15, 0.78, 1).translate(s * 0.285, 1.005, 0.171), 0xaab4bd, 0.03, 1));
  }
  return { body: merge(body), fork: merge(fk), wheel: wheel(0.268, 0.10, 6) };
}

/** Rider in a natural seated posture, hands on the bars */
export function rider(st: HumanStyle): THREE.BufferGeometry {
  const skin = st.skin ?? 0xb98362, pants = st.pants ?? 0x202a38;
  const p: THREE.BufferGeometry[] = [
    part(loft([{ c: [0, 0.80, 0.20], rx: 0.15, ry: 0.12 }, { c: [0, 0.86, 0.19], rx: 0.172, ry: 0.136 }, { c: [0, 0.95, 0.17], rx: 0.165, ry: 0.122 }], 'y', 20), pants, 0.86, 0),
    part(loft([{ c: [0, 0.90, 0.185], rx: 0.178, ry: 0.134 }, { c: [0, 1.0, 0.165], rx: 0.167, ry: 0.122 }, { c: [0, 1.13, 0.135], rx: 0.176, ry: 0.126 }, { c: [0, 1.25, 0.105], rx: 0.190, ry: 0.127 }, { c: [0, 1.335, 0.085], rx: 0.187, ry: 0.108 }, { c: [0, 1.385, 0.075], rx: 0.125, ry: 0.08 }, { c: [0, 1.41, 0.07], rx: 0.066, ry: 0.06 }], 'y', 24), 0xffffff, 0.86, 0, KIND.cloth),
    part(loft([{ c: [0, 1.38, 0.07], rx: 0.055, ry: 0.056 }, { c: [0, 1.50, 0.045], rx: 0.05, ry: 0.053 }], 'y', 14), skin, 0.6, 0, KIND.skin),
    ...headParts(1.575, 0.03, st, 0.04),
  ];
  for (const s of [-1, 1]) {
    p.push(part(limbSeg([s * 0.10, 0.865, 0.16], [s * 0.165, 0.74, -0.235], 0.084, 0.06, 12), pants, 0.86, 0));
    p.push(part(limbSeg([s * 0.165, 0.735, -0.235], [s * 0.135, 0.40, -0.17], 0.06, 0.045, 12), pants, 0.86, 0));
    p.push(part(loft([{ c: [0, 0.04, 0.08], rx: 0.03, ry: 0.032 }, { c: [0, 0.045, 0.04], rx: 0.042, ry: 0.045, n: 2.6 }, { c: [0, 0.035, -0.09], rx: 0.047, ry: 0.034, n: 2.8 }, { c: [0, 0.025, -0.16], rx: 0.028, ry: 0.02 }], 'z', 12).translate(s * 0.135, 0.345, -0.18), 0x26282b, 0.6, 0));
    const sh: V3 = [s * 0.205, 1.325, 0.085], el: V3 = [s * 0.285, 1.13, -0.09], hd: V3 = [s * 0.30, 1.075, -0.40];
    p.push(part(limbSeg(sh, el, 0.057, 0.048, 12), 0xffffff, 0.86, 0, KIND.cloth));
    p.push(part(limbSeg(el, [s * 0.297, 1.095, -0.33], 0.044, 0.031, 12), 0xffffff, 0.86, 0, KIND.cloth));
    p.push(part(new THREE.SphereGeometry(0.044, 10, 8).scale(1.1, 0.8, 1.1).translate(...hd), skin, 0.55, 0, KIND.skin));
  }
  return merge(p);
}

// ------------------------------------------------------------------ boat & seaplane

export function speedboat(): THREE.BufferGeometry {
  const hull: { c: V3; rx: number; ry: number; n?: number }[] = [];
  for (let i = 0; i <= 26; i++) {
    const t = i / 26;
    const z = -3.7 + t * 6.3;
    const w = 1.12 * Math.pow(Math.sin(Math.min(1, t * 1.45 + 0.015) * Math.PI * 0.5), 0.62) * (t > 0.75 ? 1 - (t - 0.75) * 0.12 : 1);
    const sheer = 0.88 + 0.42 * Math.pow(1 - t, 2.4);
    const keel = -0.28 + 0.95 * Math.pow(1 - t, 4.5);
    hull.push({ c: [0, (sheer + keel) / 2, z], rx: Math.max(0.02, w), ry: (sheer - keel) / 2, n: 2.7 });
  }
  const p = [
    part(loft(hull, 'z', 40), 0xffffff, 0.4, 0, KIND.paint),
    // teak cockpit sole and dark liner
    part(loft([{ c: [0, 0.90, -0.55], rx: 0.6, ry: 0.03, n: 5 }, { c: [0, 0.91, -0.3], rx: 0.88, ry: 0.035, n: 6 }, { c: [0, 0.905, 2.3], rx: 0.88, ry: 0.035, n: 6 }, { c: [0, 0.9, 2.42], rx: 0.8, ry: 0.03, n: 5 }], 'z', 24), 0x7a4f2c, 0.6, 0),
    part(loft([{ c: [0, 1.20, -3.35], rx: 0.1, ry: 0.02 }, { c: [0, 1.10, -2.4], rx: 0.62, ry: 0.05, n: 3 }, { c: [0, 0.98, -1.0], rx: 0.86, ry: 0.08, n: 3 }, { c: [0, 0.96, -0.62], rx: 0.80, ry: 0.05, n: 3 }], 'z', 22), 0xe9e4d8, 0.45, 0),
    // console, wheel, windscreen
    part(loft([{ c: [0, 0.92, -0.5], rx: 0.62, ry: 0.14, n: 4 }, { c: [0, 1.12, -0.46], rx: 0.60, ry: 0.12, n: 4 }, { c: [0, 1.22, -0.44], rx: 0.54, ry: 0.08, n: 4 }], 'y', 24), 0xdad6cb, 0.4, 0),
    part(new THREE.CylinderGeometry(0.98, 1.06, 0.42, 36, 1, true, Math.PI * 0.70, Math.PI * 0.60).scale(0.85, 1, 0.62).rotateX(-0.25).translate(0, 1.32, -0.28), 0x0c1114, 0.03, 0, KIND.glass),
    part(new THREE.TorusGeometry(0.17, 0.016, 8, 26).rotateX(-0.55).translate(0.32, 1.23, -0.18), 0x111111, 0.5, 0.2),
    // outboard
    part(loft([{ c: [0, 0.98, 2.78], rx: 0.12, ry: 0.15 }, { c: [0, 1.06, 2.78], rx: 0.19, ry: 0.25, n: 2.6 }, { c: [0, 1.32, 2.80], rx: 0.19, ry: 0.27, n: 2.6 }, { c: [0, 1.45, 2.82], rx: 0.13, ry: 0.2 }, { c: [0, 1.48, 2.82], rx: 0.04, ry: 0.07 }], 'y', 22), 0x0e1012, 0.25, 0.1, KIND.glass),
    part(loft([{ c: [0, 0.0, 2.80], rx: 0.045, ry: 0.13 }, { c: [0, 1.0, 2.78], rx: 0.08, ry: 0.14 }], 'y', 14), 0x15171a, 0.4, 0.3),
    // bow rail
    part(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([[-0.98, 1.12, -0.9], [-0.86, 1.42, -1.9], [-0.42, 1.60, -3.0], [0, 1.63, -3.35], [0.42, 1.60, -3.0], [0.86, 1.42, -1.9], [0.98, 1.12, -0.9]].map((v) => new THREE.Vector3(...(v as V3)))), 48, 0.016, 8), 0xc9ced3, 0.15, 1),
  ];
  for (const s of [-1, 1]) {
    p.push(part(loft([{ c: [s * 0.42, 0.96, 0.35], rx: 0.26, ry: 0.23, n: 4 }, { c: [s * 0.42, 1.14, 0.35], rx: 0.27, ry: 0.24, n: 4 }, { c: [s * 0.42, 1.2, 0.35], rx: 0.22, ry: 0.2, n: 3 }], 'y', 20), 0xe8e0d0, 0.65, 0));
    p.push(part(loft([{ c: [s * 0.42, 1.1, 0.60], rx: 0.26, ry: 0.05, n: 4 }, { c: [s * 0.42, 1.5, 0.67], rx: 0.24, ry: 0.05, n: 4 }, { c: [s * 0.42, 1.56, 0.68], rx: 0.16, ry: 0.03 }], 'y', 20), 0xe8e0d0, 0.65, 0));
    for (const [y, z] of [[1.27, -1.5], [1.42, -2.5]]) p.push(part(limbSeg([s * (z < -2 ? 0.62 : 0.88), y - 0.25, z], [s * (z < -2 ? 0.64 : 0.9), y + 0.07, z], 0.012, 0.012, 6), 0xc9ced3, 0.15, 1));
  }
  p.push(part(loft([{ c: [0, 0.96, 1.95], rx: 0.82, ry: 0.24, n: 5 }, { c: [0, 1.16, 1.95], rx: 0.84, ry: 0.25, n: 5 }, { c: [0, 1.21, 1.95], rx: 0.78, ry: 0.2, n: 4 }], 'y', 28), 0xe8e0d0, 0.65, 0));
  return merge(p);
}

/** Aerofoil wing tapering from root to tip along +X (mirrored by `side`) */
function wing(root: V3, tip: V3, c0: number, c1: number, thick: number, side: number): THREE.BufferGeometry {
  const foil: [number, number][] = [];
  const n = 14;
  for (let i = 0; i <= n; i++) foil.push([0.5 - 0.5 * Math.cos((i / n) * Math.PI), 1]);
  for (let i = n - 1; i > 0; i--) foil.push([0.5 - 0.5 * Math.cos((i / n) * Math.PI), -0.45]);
  const y = (x: number) => 5 * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1036 * x ** 4);
  const pos: number[] = [], idx: number[] = [];
  const S = 8;
  for (let s = 0; s <= S; s++) {
    const t = s / S;
    const round = t > 0.95 ? 0.6 : 1;
    const c = (c0 + (c1 - c0) * t) * (t > 0.95 ? 0.85 : 1);
    for (const [x, sg] of foil) pos.push(side * (root[0] + (tip[0] - root[0]) * t), root[1] + (tip[1] - root[1]) * t + y(x) * sg * thick * c * round, root[2] + (tip[2] - root[2]) * t + (x - 0.35) * c);
  }
  const M = foil.length;
  for (let s = 0; s < S; s++) for (let i = 0; i < M; i++) {
    const a = s * M + i, b = s * M + ((i + 1) % M);
    if (side > 0) idx.push(a, b, a + M, b, b + M, a + M);
    else idx.push(a, a + M, b, b, a + M, b + M);
  }
  const k = pos.length / 3;
  pos.push(side * tip[0], tip[1], tip[2] + 0.1 * c1);
  for (let i = 0; i < M; i++) {
    const a = S * M + i, b = S * M + ((i + 1) % M);
    if (side > 0) idx.push(k, a, b);
    else idx.push(k, b, a);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export function seaplane(): THREE.BufferGeometry {
  const blue = 0x0b4f8a;
  const p = [
    part(loft([{ c: [0, 1.08, -2.95], rx: 0.30, ry: 0.32 }, { c: [0, 1.08, -2.85], rx: 0.44, ry: 0.46, n: 2.3 }, { c: [0, 1.08, -2.3], rx: 0.53, ry: 0.54, n: 2.5 }, { c: [0, 1.10, -1.7], rx: 0.57, ry: 0.58, n: 2.7 }, { c: [0, 1.20, -1.0], rx: 0.60, ry: 0.70, n: 2.9 }, { c: [0, 1.20, 0.6], rx: 0.60, ry: 0.70, n: 2.9 }, { c: [0, 1.20, 1.6], rx: 0.48, ry: 0.56, n: 2.6 }, { c: [0, 1.28, 3.2], rx: 0.24, ry: 0.32, n: 2.3 }, { c: [0, 1.36, 4.7], rx: 0.08, ry: 0.16 }, { c: [0, 1.38, 4.9], rx: 0.03, ry: 0.06 }], 'z', 36), 0xffffff, 0.4, 0.1, KIND.paint),
    part(loft([{ c: [0, 1.46, -1.62], rx: 0.46, ry: 0.06 }, { c: [0, 1.57, -1.3], rx: 0.555, ry: 0.19, n: 2.6 }, { c: [0, 1.64, -0.85], rx: 0.607, ry: 0.225, n: 3 }, { c: [0, 1.62, 0.75], rx: 0.607, ry: 0.16, n: 3.4 }, { c: [0, 1.6, 1.0], rx: 0.5, ry: 0.05 }], 'z', 32), 0x07090b, 0.03, 0, KIND.glass),
    part(loft([{ c: [0, 1.80, -1.05], rx: 0.45, ry: 0.05, n: 3 }, { c: [0, 1.84, -0.6], rx: 0.6, ry: 0.10, n: 3 }, { c: [0, 1.84, 0.6], rx: 0.6, ry: 0.10, n: 3 }, { c: [0, 1.72, 1.2], rx: 0.5, ry: 0.08, n: 3 }], 'z', 24), 0xf2f2f0, 0.35, 0.1),
    part(new THREE.TorusGeometry(0.36, 0.05, 10, 30).translate(0, 1.08, -2.93), 0x8d9296, 0.25, 1),
    part(new THREE.CylinderGeometry(0.34, 0.34, 0.05, 24).rotateX(Math.PI / 2).translate(0, 1.08, -2.9), 0x060606, 0.9, 0),
  ];
  for (const s of [-1, 1]) {
    p.push(part(wing([0.4, 1.88, -0.25], [5.5, 2.06, -0.2], 1.62, 1.18, 0.13, s), 0xf4f4f2, 0.32, 0.1, KIND.plain));
    p.push(part(wing([4.4, 2.026, -0.2], [5.52, 2.068, -0.2], 1.29, 1.19, 0.136, s), blue, 0.3, 0.1));
    p.push(part(wing([0.05, 1.42, 4.45], [1.85, 1.46, 4.6], 1.05, 0.7, 0.10, s), 0xf4f4f2, 0.32, 0.1));
    p.push(part(loft([{ c: [s * 0.585, 1.02, -1.9], rx: 0.02, ry: 0.03 }, { c: [s * 0.60, 1.03, -0.9], rx: 0.018, ry: 0.085, n: 4 }, { c: [s * 0.60, 1.08, 0.7], rx: 0.018, ry: 0.085, n: 4 }, { c: [s * 0.42, 1.16, 2.1], rx: 0.03, ry: 0.05 }], 'z', 14), blue, 0.3, 0.1));
    p.push(part(limbSeg([s * 0.58, 0.72, -0.35], [s * 2.55, 1.88, -0.3], 0.034, 0.03, 10).scale(1, 1, 1), 0xd9dcdf, 0.35, 0.4));
    p.push(part(loft([{ c: [s * 1.12, 0.36, -3.1], rx: 0.03, ry: 0.03 }, { c: [s * 1.12, 0.30, -2.7], rx: 0.17, ry: 0.15, n: 2.3 }, { c: [s * 1.12, 0.22, -1.6], rx: 0.27, ry: 0.24, n: 2.7 }, { c: [s * 1.12, 0.2, 0.2], rx: 0.27, ry: 0.25, n: 2.7 }, { c: [s * 1.12, 0.26, 0.35], rx: 0.25, ry: 0.19, n: 2.6 }, { c: [s * 1.12, 0.34, 2.4], rx: 0.09, ry: 0.10 }, { c: [s * 1.12, 0.36, 2.6], rx: 0.02, ry: 0.04 }], 'z', 22), 0xe8eaeb, 0.35, 0.1));
    for (const z of [-1.4, 0.5]) p.push(part(limbSeg([s * 1.1, 0.4, z], [s * 0.45, 0.72, z + 0.1], 0.026, 0.026, 8), 0xaab0b5, 0.35, 0.8));
  }
  for (const z of [-1.4, 0.5]) p.push(part(limbSeg([-1.1, 0.38, z], [1.1, 0.38, z], 0.022, 0.022, 8), 0xaab0b5, 0.35, 0.8));
  p.push(part(wing([0.05, 0, 0], [1.75, 0, 0.62], 1.35, 0.78, 0.09, 1).rotateZ(Math.PI / 2).translate(0, 1.42, 4.25), blue, 0.3, 0.1));
  return merge(p);
}

export function propeller(): THREE.BufferGeometry {
  const p = [part(loft([{ c: [0, 0, -0.34], rx: 0.02, ry: 0.02 }, { c: [0, 0, -0.26], rx: 0.10, ry: 0.10 }, { c: [0, 0, -0.1], rx: 0.17, ry: 0.17 }, { c: [0, 0, 0.05], rx: 0.18, ry: 0.18 }], 'z', 24), 0xc4c8cc, 0.12, 1)];
  for (let i = 0; i < 3; i++) p.push(part(loft([{ c: [0, 0.1, 0], rx: 0.05, ry: 0.03 }, { c: [0, 0.45, 0], rx: 0.09, ry: 0.018 }, { c: [0, 0.9, 0], rx: 0.075, ry: 0.012 }, { c: [0, 1.06, 0], rx: 0.03, ry: 0.006 }], 'y', 10).rotateY(0.45).rotateZ((i / 3) * Math.PI * 2), 0x17181a, 0.4, 0.3));
  return merge(p);
}

// ------------------------------------------------------------------ Da Nang cultural accessories & decals

let nonLaTexCache: THREE.CanvasTexture | null = null;
function getNonLaTexture(): THREE.CanvasTexture {
  if (nonLaTexCache) return nonLaTexCache;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#d9bf86';
  ctx.fillRect(0, 0, 256, 256);
  // Subtle palm-leaf radial fibers
  for (let x = 0; x < 256; x += 4) {
    const shade = 200 + Math.floor(Math.sin(x * 0.43) * 18 + (Math.random() - 0.5) * 16);
    ctx.fillStyle = `rgb(${shade}, ${Math.floor(shade * 0.87)}, ${Math.floor(shade * 0.58)})`;
    ctx.fillRect(x, 0, 3, 256);
  }
  // Concentric woven bamboo hoops (16 signature rings of nón lá)
  for (let y = 14; y < 256; y += 16) {
    ctx.fillStyle = 'rgba(130, 96, 48, 0.55)';
    ctx.fillRect(0, y, 256, 2);
    ctx.fillStyle = 'rgba(248, 232, 186, 0.35)';
    ctx.fillRect(0, y + 2, 256, 1.5);
  }
  // Soft darker rim band near bottom edge
  const grad = ctx.createLinearGradient(0, 224, 0, 256);
  grad.addColorStop(0, 'rgba(120, 88, 42, 0)');
  grad.addColorStop(1, 'rgba(104, 72, 30, 0.55)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 224, 256, 32);

  nonLaTexCache = new THREE.CanvasTexture(c);
  nonLaTexCache.colorSpace = THREE.SRGBColorSpace;
  nonLaTexCache.wrapS = THREE.RepeatWrapping;
  nonLaTexCache.needsUpdate = true;
  return nonLaTexCache;
}

/** Authentic woven Vietnamese conical palm-leaf hat (nón lá) with chin strap. Base at y=0, apex at y=+0.17*scale. */
export function createNonLaMesh(scale = 1): THREE.Group {
  const g = new THREE.Group();
  const tex = getNonLaTexture();
  const outerMat = new THREE.MeshStandardMaterial({
    map: tex,
    roughness: 0.78,
    metalness: 0.0,
    side: THREE.FrontSide,
  });
  const innerMat = new THREE.MeshStandardMaterial({
    color: 0x8d7244,
    map: tex,
    roughness: 0.88,
    metalness: 0.0,
    side: THREE.BackSide,
  });
  const rimMat = new THREE.MeshStandardMaterial({ color: 0x7a5c2e, roughness: 0.82 });
  const coneGeo = new THREE.ConeGeometry(0.245, 0.17, 36, 4, true);
  coneGeo.translate(0, 0.085, 0);
  const outer = new THREE.Mesh(coneGeo, outerMat);
  outer.castShadow = true;
  outer.receiveShadow = true;
  const inner = new THREE.Mesh(coneGeo, innerMat);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.245, 0.0045, 6, 36).rotateX(Math.PI / 2), rimMat);
  g.add(outer, inner, rim);

  // Subtle crimson silk chin-strap loops (dây quai nón)
  const strapMat = new THREE.MeshStandardMaterial({ color: 0x9b2226, roughness: 0.68 });
  const strapCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.115, 0.045, 0.0),
    new THREE.Vector3(-0.085, -0.075, 0.03),
    new THREE.Vector3(0.0, -0.145, 0.045),
    new THREE.Vector3(0.085, -0.075, 0.03),
    new THREE.Vector3(0.115, 0.045, 0.0),
  ]);
  const strap = new THREE.Mesh(new THREE.TubeGeometry(strapCurve, 14, 0.0045, 5, false), strapMat);
  g.add(strap);

  g.scale.setScalar(scale);
  return g;
}

/** Glossy Vietnamese half-shell scooter helmet with curved smoked visor. */
export function createHalfHelmetMesh(shellColor = 0x1e2b3c): THREE.Group {
  const g = new THREE.Group();
  const shellMat = new THREE.MeshPhysicalMaterial({
    color: shellColor,
    roughness: 0.22,
    metalness: 0.15,
    clearcoat: 1.0,
    clearcoatRoughness: 0.06,
  });
  const shell = new THREE.Mesh(
    new THREE.SphereGeometry(0.132, 24, 16, 0, Math.PI * 2, 0, Math.PI * 0.58),
    shellMat
  );
  shell.scale.set(0.95, 1.02, 1.1);
  shell.castShadow = true;
  g.add(shell);

  // Rubber base trim ring
  const trim = new THREE.Mesh(
    new THREE.TorusGeometry(0.125, 0.0085, 6, 28).rotateX(Math.PI / 2),
    new THREE.MeshStandardMaterial({ color: 0x141619, roughness: 0.72 })
  );
  trim.scale.set(0.95, 1, 1.1);
  trim.position.y = -0.032;
  g.add(trim);

  // Curved smoked polycarbonate visor on front (-Z side)
  const visorMat = new THREE.MeshPhysicalMaterial({
    color: 0x111820,
    roughness: 0.06,
    metalness: 0.15,
    transparent: true,
    opacity: 0.62,
    clearcoat: 1.0,
    side: THREE.DoubleSide,
  });
  const visor = new THREE.Mesh(
    new THREE.CylinderGeometry(0.138, 0.145, 0.095, 22, 1, true, Math.PI * 0.68, Math.PI * 0.64),
    visorMat
  );
  visor.scale.set(0.92, 1, 0.96);
  visor.position.set(0, -0.04, -0.022);
  visor.rotation.x = 0.08;
  g.add(visor);

  // Subtle gold crest racing stripe along crown
  const stripe = new THREE.Mesh(
    new THREE.TorusGeometry(0.134, 0.0055, 5, 20, Math.PI * 0.65),
    new THREE.MeshStandardMaterial({ color: 0xe6be4f, metalness: 0.6, roughness: 0.25 })
  );
  stripe.rotation.y = Math.PI / 2;
  stripe.rotation.z = Math.PI * 0.18;
  stripe.scale.set(1.08, 1.0, 1);
  g.add(stripe);

  return g;
}

let vnFlagTexCache: THREE.CanvasTexture | null = null;
function getVietnamFlagTexture(): THREE.CanvasTexture {
  if (vnFlagTexCache) return vnFlagTexCache;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 170;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#da251d';
  ctx.fillRect(0, 0, 256, 170);
  // Crisp five-pointed golden star
  ctx.fillStyle = '#ffcd00';
  ctx.beginPath();
  const cx = 128, cy = 85, R = 48, r = 18.5;
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rad = i % 2 === 0 ? R : r;
    const x = cx + Math.cos(a) * rad;
    const y = cy + Math.sin(a) * rad;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fill();

  vnFlagTexCache = new THREE.CanvasTexture(c);
  vnFlagTexCache.colorSpace = THREE.SRGBColorSpace;
  vnFlagTexCache.needsUpdate = true;
  return vnFlagTexCache;
}

/** Vietnamese national flag fluttering from a stern pole. Flag trails toward +Z (astern). */
export function createVietnamFlagMesh(width = 1.1, height = 0.72, poleHeight = 2.0): { group: THREE.Group; cloth: THREE.Mesh } {
  const g = new THREE.Group();
  const pole = new THREE.Mesh(
    new THREE.CylinderGeometry(Math.max(0.014, height * 0.025), Math.max(0.018, height * 0.032), poleHeight, 8),
    new THREE.MeshStandardMaterial({ color: 0xcbd5e1, metalness: 0.85, roughness: 0.25 })
  );
  pole.position.y = poleHeight * 0.5;
  pole.castShadow = true;
  g.add(pole);

  const finial = new THREE.Mesh(
    new THREE.SphereGeometry(Math.max(0.026, height * 0.045), 10, 8),
    new THREE.MeshStandardMaterial({ color: 0xf4c430, metalness: 0.88, roughness: 0.22 })
  );
  finial.position.y = poleHeight + 0.02;
  g.add(finial);

  const clothGeo = new THREE.PlaneGeometry(width, height, 8, 3);
  clothGeo.translate(width * 0.5, 0, 0);
  clothGeo.rotateY(-Math.PI / 2); // hoist edge on pole, trails toward +Z (astern)
  const cloth = new THREE.Mesh(
    clothGeo,
    new THREE.MeshStandardMaterial({
      map: getVietnamFlagTexture(),
      roughness: 0.65,
      metalness: 0.0,
      side: THREE.DoubleSide,
    })
  );
  cloth.position.y = poleHeight - height * 0.54;
  cloth.castShadow = true;
  cloth.userData.baseX = Float32Array.from((clothGeo.attributes.position as THREE.BufferAttribute).array);
  g.add(cloth);
  return { group: g, cloth };
}

/** Animate waving cloth vertices of a flag created by createVietnamFlagMesh(). */
export function animateVietnamFlag(cloth: THREE.Mesh, elapsed: number, phase = 0, amp = 0.09): void {
  const base = cloth.userData.baseX as Float32Array | undefined;
  if (!base) return;
  const pos = cloth.geometry.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const z = base[i * 3 + 2];
    const w = Math.max(0, z);
    pos.setX(i, base[i * 3] + Math.sin(elapsed * 5.8 - z * 4.5 + phase) * amp * Math.min(1.0, w));
  }
  pos.needsUpdate = true;
}

let maiLinhTexCache: THREE.CanvasTexture | null = null;
/** Illuminated Da Nang Mai Linh emerald-green rooftop taxi sign. */
export function createMaiLinhSignMesh(): { group: THREE.Group; glowMat: THREE.MeshStandardMaterial } {
  if (!maiLinhTexCache) {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 96;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#007a3d';
    ctx.fillRect(0, 0, 256, 96);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 6;
    ctx.strokeRect(5, 5, 246, 86);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 42px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('MAI LINH', 128, 38);
    ctx.fillStyle = '#ffd166';
    ctx.font = 'bold 26px sans-serif';
    ctx.fillText('TAXI  ·  1055', 128, 72);
    maiLinhTexCache = new THREE.CanvasTexture(c);
    maiLinhTexCache.colorSpace = THREE.SRGBColorSpace;
    maiLinhTexCache.needsUpdate = true;
  }

  const g = new THREE.Group();
  const base = new THREE.Mesh(
    new THREE.BoxGeometry(0.46, 0.032, 0.14),
    new THREE.MeshStandardMaterial({ color: 0x1a1e22, roughness: 0.55, metalness: 0.3 })
  );
  base.position.y = 0.016;
  g.add(base);

  const glowMat = new THREE.MeshStandardMaterial({
    map: maiLinhTexCache,
    color: 0xffffff,
    emissive: 0x45d483,
    emissiveMap: maiLinhTexCache,
    emissiveIntensity: 0.35,
    roughness: 0.2,
  });
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.13, 0.11), glowMat);
  body.position.y = 0.095;
  body.castShadow = true;
  g.add(body);
  return { group: g, glowMat };
}

let basketTexCache: THREE.CanvasTexture | null = null;
/** Traditional Vietnamese round bamboo basket boat (thuyền thúng) for My Khe & Han River coves. */
export function createBasketBoatGroup(radius = 1.15): THREE.Group {
  if (!basketTexCache) {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 128;
    const ctx = c.getContext('2d')!;
    // Lower tarred resin half (waterproof black-brown pitch) + upper woven golden bamboo
    ctx.fillStyle = '#c59d5f';
    ctx.fillRect(0, 0, 256, 70);
    ctx.fillStyle = '#2d241c';
    ctx.fillRect(0, 70, 256, 58);
    // Woven checkerboard bamboo texture
    ctx.fillStyle = 'rgba(138, 96, 42, 0.42)';
    for (let y = 0; y < 72; y += 8) {
      for (let x = ((y / 8) % 2) * 8; x < 256; x += 16) {
        ctx.fillRect(x, y, 8, 4);
      }
    }
    ctx.fillStyle = '#1b5fa8';
    ctx.fillRect(0, 62, 256, 9);
    basketTexCache = new THREE.CanvasTexture(c);
    basketTexCache.colorSpace = THREE.SRGBColorSpace;
    basketTexCache.wrapS = THREE.RepeatWrapping;
    basketTexCache.needsUpdate = true;
  }

  const g = new THREE.Group();
  const profile = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(radius * 0.72, 0.02),
    new THREE.Vector2(radius * 0.96, 0.22),
    new THREE.Vector2(radius * 1.0, 0.56),
    new THREE.Vector2(radius * 0.95, 0.62),
    new THREE.Vector2(radius * 0.91, 0.54),
    new THREE.Vector2(radius * 0.87, 0.22),
    new THREE.Vector2(radius * 0.66, 0.07),
    new THREE.Vector2(0.0, 0.06),
  ];
  const bowl = new THREE.Mesh(
    new THREE.LatheGeometry(profile, 24),
    new THREE.MeshStandardMaterial({ map: basketTexCache, roughness: 0.78, metalness: 0.0 })
  );
  bowl.castShadow = true;
  bowl.receiveShadow = true;
  g.add(bowl);

  const rim = new THREE.Mesh(
    new THREE.TorusGeometry(radius * 0.97, 0.048, 8, 28).rotateX(Math.PI / 2),
    new THREE.MeshStandardMaterial({ color: 0x3b2c1e, roughness: 0.85 })
  );
  rim.position.y = 0.59;
  g.add(rim);

  // Wooden bench thwart & paddle resting across gunwale
  const bench = new THREE.Mesh(
    new THREE.BoxGeometry(radius * 1.72, 0.04, 0.24),
    new THREE.MeshStandardMaterial({ color: 0x7a512a, roughness: 0.75 })
  );
  bench.position.set(0, 0.42, 0.14);
  g.add(bench);

  const paddle = new THREE.Mesh(
    new THREE.CylinderGeometry(0.022, 0.022, radius * 1.9, 6),
    new THREE.MeshStandardMaterial({ color: 0xb08448, roughness: 0.72 })
  );
  paddle.rotation.z = Math.PI / 2;
  paddle.rotation.y = 0.35;
  paddle.position.set(0.1, 0.64, -0.2);
  g.add(paddle);

  const blade = new THREE.Mesh(
    new THREE.BoxGeometry(0.42, 0.02, 0.16),
    new THREE.MeshStandardMaterial({ color: 0x1d6fa5, roughness: 0.62 })
  );
  blade.rotation.y = 0.35;
  blade.position.set(-0.78, 0.64, 0.12);
  g.add(blade);

  // Traditional painted lucky red/white boat eyes on bow (-Z)
  for (const s of [-1, 1]) {
    const eye = new THREE.Mesh(
      new THREE.CircleGeometry(0.1, 12),
      new THREE.MeshStandardMaterial({ color: 0xfefefe, roughness: 0.4 })
    );
    eye.position.set(s * 0.28, 0.44, -radius * 0.96);
    eye.rotation.y = Math.PI + s * 0.24;
    const pupil = new THREE.Mesh(
      new THREE.CircleGeometry(0.045, 10),
      new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.3 })
    );
    pupil.position.z = 0.005;
    eye.add(pupil);
    g.add(eye);
  }

  return g;
}

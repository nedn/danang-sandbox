import * as THREE from 'three';
import { IMPOSTOR_HALF, SPECIES, VEG_ALBEDO, speciesGeometry } from '../../src/world/streetTrees';
import { frondAtlasTexture, palmGeometry } from '../../src/world/FoliageSystem';

const G = 102.4;
const img = (n: string) => new Promise<HTMLImageElement>((ok, no) => {
  const i = new Image();
  i.onload = () => ok(i);
  i.onerror = no;
  i.src = `/raw/${n}`;
});
const canvas = (w: number, h = w) => {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
};

async function masked(diff: string, alpha?: string): Promise<HTMLCanvasElement> {
  const c = canvas(1024), x = c.getContext('2d', { willReadFrequently: true })!;
  if (alpha) {
    x.drawImage(await img(alpha), 0, 0);
    const a = x.getImageData(0, 0, 1024, 1024).data;
    x.clearRect(0, 0, 1024, 1024);
    x.drawImage(await img(diff), 0, 0);
    const d = x.getImageData(0, 0, 1024, 1024);
    for (let i = 0; i < a.length; i += 4) d.data[i + 3] = a[i];
    x.putImageData(d, 0, 0);
  } else x.drawImage(await img(diff), 0, 0);
  return c;
}

/** Cuts a leaf out along stem->tip and returns it upright, stem at the bottom centre */
function cut(src: HTMLCanvasElement, s: [number, number], t: [number, number], hw: number, filter = ''): HTMLCanvasElement {
  const L = Math.hypot(t[0] - s[0], t[1] - s[1]) * G, W = hw * 2 * G, c = canvas(Math.ceil(W), Math.ceil(L * 1.04)), x = c.getContext('2d')!;
  if (filter) x.filter = filter;
  x.translate(W / 2, L * 1.02);
  x.rotate(-Math.atan2(t[1] - s[1], t[0] - s[0]) - Math.PI / 2);
  x.drawImage(src, -s[0] * G, -s[1] * G);
  return c;
}

function disc(src: HTMLCanvasElement, cx: number, cy: number, r: number, filter: string): HTMLCanvasElement {
  const c = canvas(r * 2 * G), x = c.getContext('2d')!;
  x.filter = filter;
  x.beginPath();
  x.arc(r * G, r * G, r * G, 0, 7);
  x.clip();
  x.drawImage(src, (r - cx) * G, (r - cy) * G);
  return c;
}

let seed = 7;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);

async function leafAtlas(): Promise<HTMLCanvasElement> {
  const peri = await masked('peri_diff.png');
  const jac = await masked('jacaranda_tree_leaves_diff.png', 'jacaranda_tree_leaves_alpha.png');
  const isl = await masked('island_tree_01_leaves_diff.png', 'island_tree_01_leaves_alpha.png');
  const anth = await masked('anthurium_botany_01_diff.png', 'anthurium_botany_01_alpha.png');
  const bang = [cut(peri, [3.25, 9.65], [6.1, 8.15], 0.8, 'saturate(0.8) brightness(0.92)'), cut(peri, [6.1, 9.65], [8.8, 8.15], 0.8, 'saturate(0.78) brightness(0.84)'), cut(peri, [5.55, 7.15], [7.45, 6.85], 0.55, 'saturate(0.8) brightness(0.9)')];
  const bangRed = cut(peri, [1.7, 6.9], [2.5, 4.4], 0.75, 'hue-rotate(-32deg) saturate(1.3) brightness(0.72)');
  const broad = [cut(isl, [2.75, 3.9], [2.75, 0.2], 0.9), cut(isl, [1.0, 4.0], [0.9, 0.2], 0.68), cut(isl, [5.95, 3.6], [5.95, 0.5], 0.7), cut(isl, [3.15, 9.9], [2.8, 5.8], 0.78)];
  const dark = [cut(anth, [5, 1.65], [9.85, 1.5], 1.05, 'brightness(1.35) saturate(0.95)'), cut(anth, [1.0, 8.9], [7.1, 8.6], 1.3, 'brightness(1.3) saturate(0.95)')];
  const fern = [cut(jac, [1.65, 2.25], [9.85, 2.2], 2.25, 'saturate(1.35) brightness(0.84) hue-rotate(4deg)'), cut(jac, [10, 8.03], [2.6, 7.9], 2.15, 'saturate(1.35) brightness(0.84) hue-rotate(4deg)')];
  const flower = (f: string) => [disc(peri, 4.07, 3.6, 1.28, f), disc(peri, 8.75, 6.88, 0.9, f)];
  const flame = flower('hue-rotate(52deg) saturate(3.4) brightness(0.88)'), purple = flower('hue-rotate(-38deg) saturate(1.05) brightness(0.92)'), pink = flower('hue-rotate(8deg) saturate(1.9) brightness(0.85)');

  const T = 256, S = 2, c = canvas(1024 * S), x = c.getContext('2d')!;
  x.scale(S, S);
  const tile = (i: number, j: number, h: number, f: () => void) => {
    x.save();
    x.beginPath();
    x.rect(i * T + 1, j * T + 1, T - 2, h * T - 2);
    x.clip();
    x.translate(i * T, j * T);
    f();
    x.restore();
  };
  const leaf = (l: HTMLCanvasElement, px: number, py: number, a: number, len: number, shade: number, wide = 1) => {
    x.save();
    x.translate(px, py);
    x.rotate(a);
    x.filter = `brightness(${shade.toFixed(2)})`;
    const w = (len * l.width) / l.height;
    x.drawImage(l, (-w * wide) / 2, -len, w * wide, len);
    x.restore();
  };
  const twig = (x0: number, y0: number, x1: number, y1: number, w: number) => {
    x.strokeStyle = '#4c4430';
    x.lineWidth = w;
    x.lineCap = 'round';
    x.beginPath();
    x.moveTo(x0, y0);
    x.lineTo(x1, y1);
    x.stroke();
  };
  /** Leafy shoot fanned out from a forked twig */
  const spray = (ls: HTMLCanvasElement[], n: number, len: number, wide = 1) => {
    const axes: [number, number, number, number][] = [[128, 254, 128, 60], [128, 215, 40, 120], [128, 200, 216, 110], [128, 160, 66, 44], [128, 150, 192, 40]];
    for (const a of axes) twig(...a, 3);
    for (let i = 0; i < n; i++) {
      const A = axes[i % 5], t = 0.12 + 0.88 * (Math.floor(i / 5) / Math.max(1, Math.ceil(n / 5) - 1));
      const px = A[0] + (A[2] - A[0]) * t, py = A[1] + (A[3] - A[1]) * t, dir = Math.atan2(A[2] - A[0], A[1] - A[3]);
      const s = i % 2 ? 1 : -1;
      leaf(ls[i % ls.length], px, py, dir + (t > 0.95 ? (rnd() - 0.5) * 1.2 : s * (0.75 + rnd() * 0.5)), len * (0.8 + rnd() * 0.35), 0.62 + 0.5 * (i / n) + rnd() * 0.12, wide);
    }
  };
  const rosette = (n: number, red: number) => {
    for (let r = 0; r < 3; r++) for (let i = 0; i < n - r * 2; i++) {
      const a = (i / (n - r * 2)) * Math.PI * 2 + r * 0.5 + rnd() * 0.35;
      leaf(r === 0 && i < red ? bangRed : bang[(i + r) % 3], 128 + Math.sin(a) * 7, 128 - Math.cos(a) * 7, a, (122 - r * 30) * (0.86 + rnd() * 0.14), 0.66 + r * 0.2 + rnd() * 0.12);
    }
  };
  tile(0, 0, 1, () => rosette(10, 0));
  tile(1, 0, 1, () => rosette(9, 2));
  tile(2, 0, 1, () => {
    twig(128, 254, 128, 120, 6);
    for (let i = 0; i < 13; i++) leaf(i === 3 ? bangRed : bang[i % 3], 128, 150 - i * 2, ((i % 2 ? 1 : -1) * (12 - i) * 0.17) + (rnd() - 0.5) * 0.2, 104 + rnd() * 20, 0.65 + i * 0.035);
  });
  for (const k of [0, 1]) tile(k, 1, 1, () => {
    for (let i = 0; i < 7; i++) leaf(fern[(i + k) % 2], 128 + (rnd() - 0.5) * 16, 250 - i * 8, (i % 2 ? 1 : -1) * (6 - i) * 0.19 + (rnd() - 0.5) * 0.15, 215 - i * 4, 0.7 + i * 0.07, 1.05);
  });
  const blossoms = (fs: HTMLCanvasElement[], n: number, r: number, place: () => [number, number]) => {
    for (let i = 0; i < n; i++) {
      const [px, py] = place(), s = r * (0.8 + rnd() * 0.5);
      x.save();
      x.translate(px, py);
      x.rotate(rnd() * 6.28);
      x.scale(1, 0.65 + rnd() * 0.35);
      x.filter = `brightness(${(0.62 + 0.55 * (i / n) + rnd() * 0.1).toFixed(2)})`;
      x.drawImage(fs[i % 2], -s, -s, s * 2, s * 2);
      x.restore();
    }
  };
  tile(2, 1, 1, () => {
    for (let i = 0; i < 5; i++) leaf(fern[i % 2], 128, 170, i * 1.256 + 0.3, 118, 0.8);
    blossoms(flame, 62, 21, () => { const a = rnd() * 6.28, r = Math.sqrt(rnd()) * 100; return [128 + Math.cos(a) * r, 128 + Math.sin(a) * r * 0.92]; });
  });
  tile(0, 2, 1, () => spray(broad, 45, 66, 1.05));
  tile(1, 2, 1, () => {
    for (let i = 0; i < 6; i++) leaf(broad[i % 4], 128, 246, (i - 2.5) * 0.5, 92, 0.85);
    blossoms(purple, 66, 17, () => { const t = rnd(); return [128 + (rnd() - 0.5) * 150 * Math.sin(Math.PI * (0.12 + 0.78 * t)), 20 + t * 190]; });
  });
  tile(2, 2, 1, () => {
    spray(bang, 35, 48);
    blossoms(pink, 46, 14, () => { const a = rnd() * 6.28, r = Math.sqrt(rnd()) * 104; return [128 + Math.cos(a) * r, 116 + Math.sin(a) * r]; });
  });
  tile(0, 3, 1, () => spray([dark[0], broad[0], dark[1]], 50, 62, 0.92));
  tile(1, 3, 1, () => spray([broad[1], dark[0], broad[3]], 55, 54, 1));
  tile(2, 3, 1, () => spray(bang, 75, 40, 1));
  tile(3, 0, 2, () => {
    const f = frondAtlasTexture().image as HTMLCanvasElement;
    x.filter = 'brightness(0.86)';
    x.drawImage(f, 0, 0, 256, 1024, 0, 0, 256, 512);
  });
  tile(3, 2, 2, () => {
    // Banana paddle: pale midrib, fine lateral veins, wind-torn margins
    for (let y = 6; y < 506; y += 2) {
      const t = y / 512, w = 112 * Math.pow(Math.sin(Math.PI * Math.min(1, 0.04 + t * 0.95)), 0.42);
      for (const s of [-1, 1]) {
        const id = Math.floor((y + (s > 0 ? 13 : 0)) / 34), torn = ((y + (s > 0 ? 13 : 0)) % 34) < 4 && id % 3 !== 0, v = Math.sin(y * 1.3) * 7 + rnd() * 12;
        const g = x.createLinearGradient(128, 0, 128 + s * w, 0);
        g.addColorStop(0, `rgb(${104 + v},${140 + v},${44 + v * 0.5})`);
        g.addColorStop(0.9, `rgb(${66 + v},${108 + v},${28 + v * 0.5})`);
        g.addColorStop(1, `rgb(${120 + v},${120 + v},50)`);
        x.fillStyle = g;
        const W2 = torn ? w * 0.34 : w;
        x.beginPath();
        x.moveTo(128, y);
        x.lineTo(128 + s * W2, y - W2 * 0.2);
        x.lineTo(128 + s * W2, y - W2 * 0.2 + 3);
        x.lineTo(128, y + 3);
        x.fill();
      }
    }
    twig(128, 510, 128, 8, 6);
    x.strokeStyle = '#c3c878';
    x.lineWidth = 5;
    x.beginPath();
    x.moveTo(128, 511);
    x.lineTo(128, 12);
    x.stroke();
  });
  const o = canvas(1024), ox = o.getContext('2d', { willReadFrequently: true })!;
  ox.imageSmoothingQuality = 'high';
  ox.drawImage(c, 0, 0, 1024, 1024);
  return o;
}

/** Push-pull colour bleed so mips and bilinear taps never pick up black outside the silhouettes */
function bleed(d: Uint8Array | Uint8ClampedArray, n: number, cell: number): Uint8Array {
  const out = new Uint8Array(d);
  const lv: { n: number; c: Float32Array }[] = [];
  let cur = new Float32Array(n * n * 4);
  for (let i = 0; i < n * n; i++) {
    const a = d[i * 4 + 3] / 255 > 0.25 ? 1 : 0;
    for (let k = 0; k < 3; k++) cur[i * 4 + k] = d[i * 4 + k] * a;
    cur[i * 4 + 3] = a;
  }
  lv.push({ n, c: cur });
  for (let m = n / 2; m >= n / cell; m /= 2) {
    const p = lv[lv.length - 1], c = new Float32Array(m * m * 4);
    for (let y = 0; y < m; y++) for (let x = 0; x < m; x++) for (let k = 0; k < 4; k++)
      c[(y * m + x) * 4 + k] = p.c[(y * 2 * p.n + x * 2) * 4 + k] + p.c[(y * 2 * p.n + x * 2 + 1) * 4 + k] + p.c[((y * 2 + 1) * p.n + x * 2) * 4 + k] + p.c[((y * 2 + 1) * p.n + x * 2 + 1) * 4 + k];
    lv.push({ n: m, c });
  }
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = (y * n + x) * 4;
    if (d[i + 3] / 255 > 0.25) continue;
    for (let l = 1; l < lv.length; l++) {
      const L = lv[l], j = ((y >> l) * L.n + (x >> l)) * 4;
      if (L.c[j + 3] <= 0) continue;
      for (let k = 0; k < 3; k++) out[i + k] = L.c[j + k] / L.c[j + 3];
      break;
    }
  }
  return out;
}

const post = async (name: string, d: Uint8Array, n: number) => console.warn(name, await (await fetch(`/save/${name}/${n}/${n}`, { method: 'POST', body: d as unknown as BodyInit })).text());

async function main(): Promise<void> {
  const leaves = await leafAtlas();
  const raw = leaves.getContext('2d')!.getImageData(0, 0, 1024, 1024).data;
  await post('leaves', bleed(raw, 1024, 256), 1024);

  const R = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  R.outputColorSpace = THREE.LinearSRGBColorSpace;
  const lt = new THREE.CanvasTexture(leaves);
  lt.colorSpace = THREE.SRGBColorSpace;
  lt.anisotropy = 8;
  const bt = new THREE.Texture(await img('jac_trunk.png'));
  bt.colorSpace = THREE.SRGBColorSpace;
  bt.wrapS = bt.wrapT = THREE.RepeatWrapping;
  bt.needsUpdate = true;
  const mat = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: { tL: { value: lt }, tB: { value: bt }, uN: { value: 0 }, uFr: { value: 0 } },
    vertexShader: 'attribute vec3 aK; varying vec3 vK, vN; varying vec2 vU; void main(){ vK=aK; vU=uv; vN=normalize(mat3(viewMatrix)*mat3(modelMatrix)*normal); gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
    fragmentShader: `uniform sampler2D tL, tB; uniform float uN, uFr; varying vec3 vK, vN; varying vec2 vU; ${VEG_ALBEDO}
      void main(){ vec4 l=texture2D(tL,vU); if(vK.x<0.5&&l.a<0.4) discard; vec3 n=normalize(vN); if(uN>0.5){ gl_FragColor=vec4(n*0.5+0.5,1.0); return; }
      vec3 c=vegAlbedo(l.rgb,texture2D(tB,vU).rgb,vK.x)*vK.y; gl_FragColor=vec4(pow(c,vec3(1.0/2.2)),1.0); }`,
  });
  const SS = 1024, rt = new THREE.WebGLRenderTarget(SS, SS), px = new Uint8Array(SS * SS * 4);
  const atlas = [new Uint8Array(1024 * 1024 * 4), new Uint8Array(1024 * 1024 * 4)];
  SPECIES.forEach((s, si) => {
    const scene = new THREE.Scene(), half = IMPOSTOR_HALF[s];
    if (s === 'coconut') {
      const g = palmGeometry(true), fr = frondAtlasTexture();
      const m2 = mat.clone();
      m2.uniforms.tL.value = fr;
      m2.uniforms.tB.value = bt;
      const flag = (geo: THREE.BufferGeometry, k: number) => {
        const n = geo.attributes.position.count, a = new Float32Array(n * 3);
        for (let i = 0; i < n; i++) a.set([k, k ? 0.9 : 0.72 + 0.28 * Math.min(1, geo.attributes.uv.getY(i) * 1.5), 0], i * 3);
        return geo.setAttribute('aK', new THREE.BufferAttribute(a, 3));
      };
      // Centre the leaning crown in the frame
      for (const o of [new THREE.Mesh(flag(g.trunk, 2), m2), new THREE.Mesh(flag(g.crown, 0), m2), new THREE.Mesh(flag(g.coconuts!, 3), m2)]) scene.add(o);
    } else {
      const g = speciesGeometry(s);
      g.computeBoundingBox();
      console.warn(s, 'tris', g.index!.count / 3, g.boundingBox!.min.toArray().map((v) => v.toFixed(1)).join(), g.boundingBox!.max.toArray().map((v) => v.toFixed(1)).join());
      scene.add(new THREE.Mesh(g, mat));
    }
    for (let az = 0; az < 2; az++) {
      const cam = new THREE.OrthographicCamera(-half, half, half * 2, 0, 0.1, 100);
      // az 0: looks along -Z (right = +X); az 1: looks along -X (right = -Z)
      cam.position.set(az ? 40 : 0, 0, az ? 0 : 40);
      cam.lookAt(0, 0, 0);
      for (const nm of [0, 1]) {
        scene.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.ShaderMaterial; if (m) m.uniforms.uN.value = nm; });
        R.setRenderTarget(rt);
        R.setClearColor(0, 0);
        R.clear();
        R.render(scene, cam);
        R.readRenderTargetPixels(rt, 0, 0, SS, SS, px);
        const X = ((si % 2) * 2 + az) * 256, Yo = Math.floor(si / 2) * 256;
        for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) {
          const c = [0, 0, 0];
          let a = 0;
          for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) {
            const o = (((255 - y) * 4 + j) * SS + x * 4 + i) * 4;
            if (px[o + 3] < 128) continue;
            a++;
            for (let k = 0; k < 3; k++) c[k] += px[o + k];
          }
          const o = ((Yo + y) * 1024 + X + x) * 4, edge = x < 1 || y < 1 || x > 254;
          for (let k = 0; k < 3; k++) atlas[nm][o + k] = a ? c[k] / a : 0;
          atlas[nm][o + 3] = edge ? 0 : Math.min(255, (a / 16) * 300);
        }
      }
    }
  });
  await post('imp', bleed(atlas[0], 1024, 256), 1024);
  await post('impn', bleed(atlas[1], 1024, 256), 1024);

  // Lit turntable preview of every species for eyeballing
  R.setRenderTarget(null);
  R.outputColorSpace = THREE.SRGBColorSpace;
  R.setSize(1280, 720);
  R.setClearColor(0x8fb0cc, 1);
  document.body.appendChild(R.domElement);
  const scene = new THREE.Scene(), pm = new THREE.ShaderMaterial({
    side: THREE.DoubleSide, uniforms: { tL: { value: lt }, tB: { value: bt } },
    vertexShader: 'attribute vec3 aK; varying vec3 vK, vN; varying vec2 vU; void main(){ vK=aK; vU=uv; vN=normal; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
    fragmentShader: `uniform sampler2D tL,tB; varying vec3 vK,vN; varying vec2 vU; ${VEG_ALBEDO}
     void main(){ vec4 l=texture2D(tL,vU); if(vK.x<0.5&&l.a<0.4) discard; vec3 n=normalize(vN); float d=max(dot(n,normalize(vec3(0.5,0.8,0.5))),0.0);
     gl_FragColor=vec4(pow(vegAlbedo(l.rgb,texture2D(tB,vU).rgb,vK.x)*vK.y*(vec3(0.75,0.85,1.0)*(0.6+0.4*n.y)+vec3(2.3,2.1,1.8)*d),vec3(1.0/2.2)),1.0); }`,
  });
  let X = -34;
  for (const s of SPECIES) {
    if (s === 'coconut') continue;
    X += IMPOSTOR_HALF[s];
    const m = new THREE.Mesh(speciesGeometry(s), pm);
    m.position.x = X;
    X += IMPOSTOR_HALF[s];
    scene.add(m);
  }
  const cam = new THREE.PerspectiveCamera(40, 1280 / 720, 0.1, 400);
  const w = window as unknown as Record<string, unknown>;
  w.__DANANG__ = {
    isReady: () => true, clearCamera() {}, setTime() {}, setMode() {}, teleport() {}, step() {}, getLandmarks: () => [], getStats: () => ({ render: R.info.render.triangles }),
    setCamera(a: number, b: number, c: number, d: number, e: number, f: number) { cam.position.set(a, b, c); cam.lookAt(d, e, f); R.render(scene, cam); },
  };
}
void main().catch((e) => console.error(e.stack ?? e));

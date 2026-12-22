#!/usr/bin/env node
/**
 * Reproducible downloader & optimizer for Da Nang Sandbox open-license GLB assets.
 *
 * Usage:
 *   GLTF_TOOLS_DIR=/path/to/tools/node_modules node scripts/fetch_models.mjs [--raw-dir=/path/to/raw] [--skip-download]
 *
 * Tool dependencies (install into an isolated scratch folder — not repo package.json):
 *   npm install @gltf-transform/core @gltf-transform/extensions @gltf-transform/functions meshoptimizer sharp
 *
 * Lady Buddha, dragon-carp and Linh Ung courtyard sculptures are baked separately by scripts/sculpt/build.mjs.
 *
 * Optional for re-exporting vespa.glb from source:
 *   git clone --depth 1 https://github.com/rtmandreyev/construct.git <scratch>/construct
 *   python3 <scratch>/construct/construct_hologram/cli.py export <scratch>/construct/examples/vespa-gs150/scene.json --wire none --merge --out <raw>/vehicles/vespa_clean.glb
 */

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const OUT_ROOT = path.join(REPO_ROOT, 'public', 'models');

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, v] = a.replace(/^--/, '').split('=');
    return [k, v ?? true];
  })
);
const RAW_DIR = args['raw-dir'] ? path.resolve(String(args['raw-dir'])) : path.join(REPO_ROOT, '.cache', 'raw_models');
const SKIP_DOWNLOAD = Boolean(args['skip-download']);
const UAL_PATH = args['ual-path'] ? path.resolve(String(args['ual-path'])) : path.join(RAW_DIR, 'UAL1_Standard.glb');

const toolsDir = process.env.GLTF_TOOLS_DIR || path.join(REPO_ROOT, 'node_modules');
const req = createRequire(path.join(toolsDir, '_resolver.js'));

const { NodeIO, PropertyType } = req('@gltf-transform/core');
const { KHRONOS_EXTENSIONS, EXTMeshoptCompression } = req('@gltf-transform/extensions');
const { weld, dedup, prune, simplify, meshopt, flatten, join, resample, getBounds, quantize } = req('@gltf-transform/functions');
const { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } = req('meshoptimizer');
const sharp = req('sharp');

const KEEP_WALKER_CLIPS = new Set([
  'Idle_Loop',
  'Walk_Loop',
  'Walk_Formal_Loop',
  'Jog_Fwd_Loop',
  'Sprint_Loop',
  'Jump_Start',
  'Jump_Loop',
  'Jump_Land',
  'Driving_Loop',
  'Sitting_Idle_Loop',
  'Swim_Idle_Loop',
  'Swim_Fwd_Loop',
  'Crouch_Idle_Loop',
  'Crouch_Fwd_Loop',
  'Idle_Talking_Loop',
  'Dance_Loop',
]);

const KENNEY_TEX_URLS = {
  car: 'https://raw.githubusercontent.com/shorepine/kenney/main/3d/car/Textures/colormap.png',
  watercraft: 'https://raw.githubusercontent.com/shorepine/kenney/main/3d/watercraft/Textures/colormap.png',
  city: 'https://raw.githubusercontent.com/shorepine/kenney/main/3d/city-commercial/Textures/colormap.png',
};

/** @type {Array<{ out: string; raw: string; url?: string; embedTex?: keyof typeof KENNEY_TEX_URLS; joinMeshes?: boolean; smoothWeldMaterials?: string[]; stripCollisions?: boolean; stripNodeSubstrings?: string[]; resampleTol?: number; simplifyRatio?: number; simplifyError?: number; keepClips?: Set<string>; maxTex?: number; jpegQuality?: number; meshoptLevel?: 'medium'|'high'|false; lockBorder?: boolean }>} */
const ASSETS = [
  // Landmarks
  {
    out: 'landmarks/dragon_bridge.glb',
    raw: 'dragon_bridge.glb',
    url: 'https://3dmr.eu/api/model/22/2',
    joinMeshes: true,
    smoothWeldMaterials: ['_0038_Orange', '_0038_Orange-2', 'dua', 'dua_1'],
    simplifyRatio: 0.56,
    simplifyError: 0.008,
    lockBorder: false,
    meshoptLevel: 'medium',
  },

  // Vehicles (pedrosoandre/carros CC BY 4.0)
  {
    out: 'vehicles/honda-city.glb',
    raw: 'vehicles/honda-city.glb',
    url: 'https://raw.githubusercontent.com/pedrosoandre/carros/main/assets/honda-city.glb',
    stripNodeSubstrings: ['shadow_shadow_'],
    maxTex: 512,
    jpegQuality: 80,
    meshoptLevel: 'medium',
  },
  {
    out: 'vehicles/toyota-camry.glb',
    raw: 'vehicles/toyota-camry.glb',
    url: 'https://raw.githubusercontent.com/pedrosoandre/carros/main/assets/toyota-camry.glb',
    meshoptLevel: 'medium',
  },
  {
    out: 'vehicles/honda-civic.glb',
    raw: 'vehicles/honda-civic.glb',
    url: 'https://raw.githubusercontent.com/pedrosoandre/carros/main/assets/honda-civic.glb',
    maxTex: 512,
    jpegQuality: 82,
    meshoptLevel: 'medium',
  },
  {
    out: 'vehicles/hyundai-tucson.glb',
    raw: 'vehicles/hyundai-tucson.glb',
    url: 'https://raw.githubusercontent.com/pedrosoandre/carros/main/assets/hyundai-tucson.glb',
    simplifyRatio: 0.48,
    simplifyError: 0.002,
    meshoptLevel: 'medium',
  },
  {
    out: 'vehicles/suzuki-carry.glb',
    raw: 'vehicles/suzuki-carry.glb',
    url: 'https://raw.githubusercontent.com/pedrosoandre/carros/main/assets/suzuki-carry.glb',
    simplifyRatio: 0.22,
    simplifyError: 0.015,
    maxTex: 512,
    jpegQuality: 78,
    meshoptLevel: 'medium',
  },
  {
    out: 'vehicles/honda-cb-750.glb',
    raw: 'vehicles/honda-cb-750.glb',
    url: 'https://raw.githubusercontent.com/pedrosoandre/carros/main/assets/honda-cb-750.glb',
    simplifyRatio: 0.52,
    simplifyError: 0.012,
    maxTex: 512,
    jpegQuality: 80,
    meshoptLevel: 'medium',
  },

  // Vehicles (rtmandreyev/construct Apache-2.0 — exported with --wire none --merge)
  {
    out: 'vehicles/vespa.glb',
    raw: 'vehicles/vespa_clean.glb',
    simplifyRatio: 0.27,
    simplifyError: 0.02,
    meshoptLevel: 'medium',
  },

  // Vehicles (shorepine/kenney CC0-1.0)
  {
    out: 'vehicles/kenney-sedan.glb',
    raw: 'vehicles/kenney-sedan.glb',
    url: 'https://raw.githubusercontent.com/shorepine/kenney/main/3d/car/sedan.glb',
    embedTex: 'car',
    meshoptLevel: 'medium',
  },
  {
    out: 'vehicles/kenney-taxi.glb',
    raw: 'vehicles/kenney-taxi.glb',
    url: 'https://raw.githubusercontent.com/shorepine/kenney/main/3d/car/taxi.glb',
    embedTex: 'car',
    meshoptLevel: 'medium',
  },
  {
    out: 'vehicles/kenney-suv.glb',
    raw: 'vehicles/kenney-suv.glb',
    url: 'https://raw.githubusercontent.com/shorepine/kenney/main/3d/car/suv.glb',
    embedTex: 'car',
    meshoptLevel: 'medium',
  },

  // Boats (bilawalsidhu/gods-eye-view MIT + shorepine/kenney CC0-1.0)
  {
    out: 'boats/fishing_boat.glb',
    raw: 'boats/fishing_boat.glb',
    url: 'https://raw.githubusercontent.com/bilawalsidhu/gods-eye-view/main/public/models/fleet/ships/fishing_boat.glb',
    meshoptLevel: 'medium',
  },
  {
    out: 'boats/cruise_ship.glb',
    raw: 'boats/cruise_ship.glb',
    url: 'https://raw.githubusercontent.com/bilawalsidhu/gods-eye-view/main/public/models/fleet/ships/cruise_ship.glb',
    meshoptLevel: 'medium',
  },
  {
    out: 'boats/fast_ferry.glb',
    raw: 'boats/fast_ferry.glb',
    url: 'https://raw.githubusercontent.com/bilawalsidhu/gods-eye-view/main/public/models/fleet/ships/fast_ferry.glb',
    meshoptLevel: 'medium',
  },
  {
    out: 'boats/boat-speed.glb',
    raw: 'boats/boat-speed.glb',
    url: 'https://raw.githubusercontent.com/shorepine/kenney/main/3d/watercraft/boat-speed-a.glb',
    embedTex: 'watercraft',
    meshoptLevel: 'medium',
  },

  // Aircraft (swift502/Sketchbook MIT + amvlab/aircraft-models CC BY 4.0 + gods-eye-view MIT)
  {
    out: 'aircraft/airplane.glb',
    raw: 'aircraft/airplane.glb',
    url: 'https://raw.githubusercontent.com/swift502/Sketchbook/master/build/assets/airplane.glb',
    stripCollisions: true,
    maxTex: 512,
    jpegQuality: 82,
    meshoptLevel: 'medium',
  },
  {
    out: 'aircraft/A320_nologo.glb',
    raw: 'aircraft/A320_nologo.glb',
    url: 'https://raw.githubusercontent.com/amvlab/aircraft-models/main/models/A320_nologo.glb',
    maxTex: 1024,
    jpegQuality: 82,
    meshoptLevel: 'medium',
  },
  {
    out: 'aircraft/B737_nologo.glb',
    raw: 'aircraft/B737_nologo.glb',
    url: 'https://raw.githubusercontent.com/amvlab/aircraft-models/main/models/B737_nologo.glb',
    maxTex: 1024,
    jpegQuality: 82,
    meshoptLevel: 'medium',
  },
  {
    out: 'aircraft/at72.glb',
    raw: 'aircraft/at72.glb',
    url: 'https://raw.githubusercontent.com/bilawalsidhu/gods-eye-view/main/public/models/fleet/aircraft/at72.glb',
    meshoptLevel: 'medium',
  },

  // Characters (Quaternius UAL1 CC0 + Sketchbook MIT + Quaternius modular CC0)
  {
    out: 'characters/walker_animated.glb',
    raw: '__UAL__',
    url: 'https://raw.githubusercontent.com/NafisRayan/Animate-Rigged-Humanoid-No-Blender/main/Universal%20Animation%20Library%5BStandard%5D/Universal%20Animation%20Library%5BStandard%5D/Unreal-Godot/UAL1_Standard.glb',
    keepClips: KEEP_WALKER_CLIPS,
    resampleTol: 0.004,
    meshoptLevel: 'high',
  },
  {
    out: 'characters/boxman.glb',
    raw: 'characters/boxman.glb',
    url: 'https://raw.githubusercontent.com/swift502/Sketchbook/master/build/assets/boxman.glb',
    resampleTol: 0.003,
    maxTex: 512,
    jpegQuality: 82,
    meshoptLevel: 'medium',
  },
  {
    out: 'characters/men_beach.glb',
    raw: 'characters/men_beach.glb',
    url: 'https://raw.githubusercontent.com/trebeljahr/quaternius-showcase/main/public/glb/modular_men/Beach.glb',
    meshoptLevel: 'medium',
  },
  {
    out: 'characters/men_casual.glb',
    raw: 'characters/men_casual.glb',
    url: 'https://raw.githubusercontent.com/trebeljahr/quaternius-showcase/main/public/glb/modular_men/Casual.glb',
    meshoptLevel: 'medium',
  },
  {
    out: 'characters/women_casual.glb',
    raw: 'characters/women_casual.glb',
    url: 'https://raw.githubusercontent.com/trebeljahr/quaternius-showcase/main/public/glb/modular_women/Casual.glb',
    meshoptLevel: 'medium',
  },

  // Props (ToxSam CC0 + Quaternius CC0 + Kenney CC0)
  {
    out: 'props/BellStructure.glb',
    raw: 'props/BellStructure.glb',
    url: 'https://raw.githubusercontent.com/ToxSam/cc0-models-Polygonal-Mind/main/projects/lunar-year/BellStructure.glb',
    maxTex: 512,
    jpegQuality: 80,
    meshoptLevel: 'medium',
  },
  {
    out: 'props/Lamp01.glb',
    raw: 'props/Lamp01.glb',
    url: 'https://raw.githubusercontent.com/ToxSam/cc0-models-Polygonal-Mind/main/projects/lunar-year/Lamp01.glb',
    maxTex: 512,
    jpegQuality: 80,
    meshoptLevel: 'medium',
  },
  {
    out: 'props/Streetlight_Single.glb',
    raw: 'props/Streetlight_Single.glb',
    url: 'https://raw.githubusercontent.com/trebeljahr/quaternius-showcase/main/public/glb/street_pack/Streetlight_Single.glb',
    meshoptLevel: 'medium',
  },
  {
    out: 'props/TrafficLight.glb',
    raw: 'props/TrafficLight.glb',
    url: 'https://raw.githubusercontent.com/trebeljahr/quaternius-showcase/main/public/glb/street_pack/TrafficLight.glb',
    meshoptLevel: 'medium',
  },
  {
    out: 'props/loungeChair.glb',
    raw: 'props/loungeChair.glb',
    url: 'https://raw.githubusercontent.com/shorepine/kenney/main/3d/furniture/loungeChair.glb',
    meshoptLevel: 'medium',
  },
  {
    out: 'props/detail-parasol-a.glb',
    raw: 'props/detail-parasol-a.glb',
    url: 'https://raw.githubusercontent.com/shorepine/kenney/main/3d/city-commercial/detail-parasol-a.glb',
    embedTex: 'city',
    meshoptLevel: 'medium',
  },
  {
    out: 'props/chair.glb',
    raw: 'props/chair.glb',
    url: 'https://raw.githubusercontent.com/shorepine/kenney/main/3d/furniture/chair.glb',
    meshoptLevel: 'medium',
  },
];

async function downloadIfNeeded(url, dest) {
  if (fs.existsSync(dest) && fs.statSync(dest).size > 0) return;
  if (SKIP_DOWNLOAD) throw new Error(`Missing raw file (and --skip-download set): ${dest}`);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  console.log(`  ↓ ${url}`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  fs.writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
}

function countTris(doc) {
  let tris = 0;
  function walk(node) {
    const m = node.getMesh();
    if (m) {
      for (const p of m.listPrimitives()) {
        if (p.getMode() !== 4) continue;
        const idx = p.getIndices();
        const pos = p.getAttribute('POSITION');
        tris += idx ? idx.getCount() / 3 : pos ? pos.getCount() / 3 : 0;
      }
    }
    for (const c of node.listChildren()) walk(c);
  }
  const scene = doc.getRoot().listScenes()[0];
  if (scene) for (const n of scene.listChildren()) walk(n);
  return Math.round(tris);
}

function countDrawCalls(doc) {
  let calls = 0;
  function walk(node) {
    const m = node.getMesh();
    if (m) calls += m.listPrimitives().length;
    for (const c of node.listChildren()) walk(c);
  }
  const scene = doc.getRoot().listScenes()[0];
  if (scene) for (const n of scene.listChildren()) walk(n);
  return calls;
}

/** Check whether an image buffer has any non-opaque alpha pixels */
async function hasAlpha(buf) {
  const { data, info } = await sharp(buf).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  for (let i = 3; i < data.length; i += info.channels) {
    if (data[i] < 250) return true;
  }
  return false;
}

async function compressTextures(doc, maxDim = 512, jpegQuality = 80) {
  for (const tex of doc.getRoot().listTextures()) {
    const img = tex.getImage();
    if (!img || img.byteLength < 16384) continue;
    const origSize = img.byteLength;
    const meta = await sharp(img).metadata();
    const needsResize = (meta.width || 0) > maxDim || (meta.height || 0) > maxDim;
    const alpha = meta.hasAlpha ? await hasAlpha(img) : false;

    let pipe = sharp(img);
    if (needsResize) pipe = pipe.resize(maxDim, maxDim, { fit: 'inside', withoutEnlargement: true });
    let outBuf;
    let outMime;
    if (alpha) {
      outBuf = await pipe.png({ compressionLevel: 9, palette: true, quality: 85 }).toBuffer();
      outMime = 'image/png';
    } else {
      outBuf = await pipe.jpeg({ quality: jpegQuality, mozjpeg: true }).toBuffer();
      outMime = 'image/jpeg';
    }
    if (outBuf.byteLength < origSize) {
      tex.setImage(new Uint8Array(outBuf));
      tex.setMimeType(outMime);
    }
  }
}

function readExternalKenneyTexPath(key) {
  return path.join(RAW_DIR, 'kenney_tex', `${key}_colormap.png`);
}

function inlineExternalImageUris(glbBuf, texBuf) {
  const magic = glbBuf.readUInt32LE(0);
  if (magic !== 0x46546c67) throw new Error('Invalid GLB magic');
  const jsonLen = glbBuf.readUInt32LE(12);
  const jsonStr = glbBuf.subarray(20, 20 + jsonLen).toString('utf8');
  const json = JSON.parse(jsonStr);

  const binHeaderOff = 20 + jsonLen;
  const binBuf = binHeaderOff < glbBuf.length ? glbBuf.subarray(binHeaderOff + 8) : Buffer.alloc(0);

  if (!json.images?.length) return glbBuf;
  const pad4 = (n) => (n + 3) & ~3;
  const newBinChunks = [binBuf];
  let cursor = binBuf.length;

  json.bufferViews = json.bufferViews || [];
  for (const img of json.images) {
    if (img.uri && !img.uri.startsWith('data:')) {
      const padLen = pad4(cursor) - cursor;
      if (padLen) {
        newBinChunks.push(Buffer.alloc(padLen));
        cursor += padLen;
      }
      const bvIdx = json.bufferViews.length;
      json.bufferViews.push({
        buffer: 0,
        byteOffset: cursor,
        byteLength: texBuf.length,
      });
      newBinChunks.push(texBuf);
      cursor += texBuf.length;
      delete img.uri;
      img.bufferView = bvIdx;
      img.mimeType = 'image/png';
    }
  }
  const newBin = Buffer.concat(newBinChunks);
  const binPad = pad4(newBin.length) - newBin.length;
  const finalBin = binPad ? Buffer.concat([newBin, Buffer.alloc(binPad)]) : newBin;
  json.buffers[0].byteLength = finalBin.length;

  const newJsonBuf = Buffer.from(JSON.stringify(json), 'utf8');
  const jsonPad = pad4(newJsonBuf.length) - newJsonBuf.length;
  const finalJson = jsonPad ? Buffer.concat([newJsonBuf, Buffer.alloc(jsonPad, 0x20)]) : newJsonBuf;

  const totalLen = 12 + 8 + finalJson.length + 8 + finalBin.length;
  const out = Buffer.alloc(totalLen);
  out.writeUInt32LE(0x46546c67, 0);
  out.writeUInt32LE(2, 4);
  out.writeUInt32LE(totalLen, 8);
  out.writeUInt32LE(finalJson.length, 12);
  out.writeUInt32LE(0x4e4f534a, 16);
  finalJson.copy(out, 20);
  const binOff = 20 + finalJson.length;
  out.writeUInt32LE(finalBin.length, binOff);
  out.writeUInt32LE(0x004e4942, binOff + 4);
  finalBin.copy(out, binOff + 8);
  return out;
}

async function main() {
  await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready, MeshoptSimplifier.ready]);

  // Download Kenney colormap textures if needed
  for (const [key, url] of Object.entries(KENNEY_TEX_URLS)) {
    await downloadIfNeeded(url, readExternalKenneyTexPath(key));
  }

  const io = new NodeIO()
    .registerExtensions([...KHRONOS_EXTENSIONS, EXTMeshoptCompression])
    .registerDependencies({
      'meshopt.decoder': MeshoptDecoder,
      'meshopt.encoder': MeshoptEncoder,
    });

  const summary = [];
  let totalBytes = 0;

  for (const spec of ASSETS) {
    const rawPath = spec.raw === '__UAL__' ? UAL_PATH : path.join(RAW_DIR, spec.raw);
    if (spec.out === 'vehicles/vespa.glb' && !fs.existsSync(rawPath)) {
      console.log('Exporting vespa_clean.glb requires rtmandreyev/construct; skipping download.');
      throw new Error(`Missing ${rawPath}. Run construct exporter first.`);
    }
    if (spec.url) await downloadIfNeeded(spec.url, rawPath);

    let rawBuf = fs.readFileSync(rawPath);
    if (spec.embedTex) {
      const texBuf = fs.readFileSync(readExternalKenneyTexPath(spec.embedTex));
      rawBuf = inlineExternalImageUris(rawBuf, texBuf);
    }

    const doc = await io.readBinary(new Uint8Array(rawBuf));
    const trisBefore = countTris(doc);

    // Strip Sketchbook physics collision helpers (invisible box/sphere nodes with no material)
    if (spec.stripCollisions) {
      for (const node of [...doc.getRoot().listNodes()]) {
        if (node.getExtras()?.data === 'collision') node.dispose();
      }
    }

    // Strip unwanted giant ground-shadow planes that break Box3 normalization
    if (spec.stripNodeSubstrings?.length) {
      for (const node of [...doc.getRoot().listNodes()]) {
        const name = node.getName() || '';
        const meshName = node.getMesh()?.getName() || '';
        if (spec.stripNodeSubstrings.some((s) => name.includes(s) || meshName.includes(s))) {
          node.dispose();
        }
      }
    }

    // Filter animations if requested
    if (spec.keepClips) {
      for (const anim of [...doc.getRoot().listAnimations()]) {
        if (!spec.keepClips.has(anim.getName())) anim.dispose();
      }
    }

    // Simplify heavy meshes BEFORE texture compress / meshopt
    const transforms = [];
    if (spec.joinMeshes) {
      transforms.push(flatten());
      transforms.push(join({ keepNamed: false }));
    }
    if (transforms.length) {
      await doc.transform(...transforms);
      transforms.length = 0;
    }

    // SketchUp exports hard-split face normals (~2.4 verts/tri), preventing edge collapse;
    // stripping NORMAL on organic/curved dragon materials lets weld() share vertices,
    // simplify() hit target tris, and recompute smooth vertex normals below.
    if (spec.smoothWeldMaterials?.length) {
      const targetMats = new Set(spec.smoothWeldMaterials);
      for (const m of doc.getRoot().listMeshes()) {
        for (const p of m.listPrimitives()) {
          const mn = p.getMaterial()?.getName() || '';
          if (targetMats.has(mn)) p.setAttribute('NORMAL', null);
        }
      }
    }

    if (spec.simplifyRatio) {
      transforms.push(weld({ tolerance: spec.smoothWeldMaterials?.length ? 0.001 : 0.0001 }));
      transforms.push(
        simplify({
          simplifier: MeshoptSimplifier,
          ratio: spec.simplifyRatio,
          error: spec.simplifyError ?? 0.002,
          lockBorder: spec.lockBorder ?? false,
        })
      );
    }
    // Preserve distinct named materials (e.g. Blacktop_New, Fencing_Metal_Straight, paint names)
    transforms.push(dedup({ propertyTypes: [PropertyType.ACCESSOR, PropertyType.TEXTURE, PropertyType.MESH] }));
    transforms.push(prune({ keepLeaves: true }));
    if (spec.resampleTol) {
      transforms.push(resample({ tolerance: spec.resampleTol }));
    }

    // Preserve skeletal skin weights / morphs without losing joints; skip quantize when meshopt runs (meshopt quantizes itself!)
    await doc.transform(...transforms);

    if (spec.smoothWeldMaterials?.length) {
      const buf0 = doc.getRoot().listBuffers()[0];
      for (const m of doc.getRoot().listMeshes()) {
        for (const p of m.listPrimitives()) {
          if (p.getAttribute('NORMAL')) continue;
          const pos = p.getAttribute('POSITION');
          if (!pos) continue;
          const idx = p.getIndices();
          const arr = new Float32Array(pos.getCount() * 3);
          const a = [0, 0, 0], b = [0, 0, 0], c = [0, 0, 0];
          const nVert = idx ? idx.getCount() : pos.getCount();
          for (let i = 0; i < nVert; i += 3) {
            const i0 = idx ? idx.getScalar(i) : i;
            const i1 = idx ? idx.getScalar(i + 1) : i + 1;
            const i2 = idx ? idx.getScalar(i + 2) : i + 2;
            pos.getElement(i0, a);
            pos.getElement(i1, b);
            pos.getElement(i2, c);
            const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
            const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
            const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
            for (const k of [i0, i1, i2]) {
              arr[k * 3] += nx;
              arr[k * 3 + 1] += ny;
              arr[k * 3 + 2] += nz;
            }
          }
          for (let i = 0; i < pos.getCount(); i++) {
            const l = Math.hypot(arr[i * 3], arr[i * 3 + 1], arr[i * 3 + 2]) || 1;
            arr[i * 3] /= l;
            arr[i * 3 + 1] /= l;
            arr[i * 3 + 2] /= l;
          }
          p.setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(arr).setBuffer(buf0));
        }
      }
    }

    if (spec.maxTex) {
      await compressTextures(doc, spec.maxTex, spec.jpegQuality ?? 80);
    }

    if (spec.meshoptLevel) {
      await doc.transform(meshopt({ encoder: MeshoptEncoder, level: spec.meshoptLevel }));
    } else {
      await doc.transform(quantize());
    }

    const outPath = path.join(OUT_ROOT, spec.out);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    const outBuf = await io.writeBinary(doc);
    fs.writeFileSync(outPath, outBuf);

    // Re-read check for validity & final stats
    const verifyDoc = await io.readBinary(outBuf);
    const root = verifyDoc.getRoot();
    const trisAfter = countTris(verifyDoc);
    const extUris =
      root.listBuffers().filter((b) => b.getURI()).length +
      root.listTextures().filter((t) => t.getURI()).length;
    if (extUris > 0) throw new Error(`External URIs remain in ${spec.out}: ${extUris}`);

    const scene = root.listScenes()[0];
    const bounds = scene ? getBounds(scene) : { min: [0, 0, 0], max: [0, 0, 0] };
    const size = bounds.max.map((v, i) => +(v - bounds.min[i]).toFixed(3));
    const entry = {
      file: spec.out,
      bytes: outBuf.byteLength,
      kb: +(outBuf.byteLength / 1024).toFixed(1),
      trisBefore,
      trisAfter,
      drawCalls: countDrawCalls(verifyDoc),
      size,
      boundsMin: bounds.min.map((x) => +x.toFixed(3)),
      boundsMax: bounds.max.map((x) => +x.toFixed(3)),
      materials: root.listMaterials().map((m) => m.getName()),
      animations: root.listAnimations().map((a) => a.getName()),
      skins: root.listSkins().length,
      nodes: root.listNodes().map((n) => n.getName()).filter(Boolean),
    };
    totalBytes += outBuf.byteLength;
    summary.push(entry);
    console.log(
      `✓ ${spec.out.padEnd(34)} ${String(entry.kb).padStart(7)} KB  ${String(trisBefore).padStart(6)} → ${String(trisAfter).padStart(6)} tris  calls=${String(entry.drawCalls).padStart(3)}  anims=${entry.animations.length}`
    );
  }

  const totalMB = (totalBytes / (1024 * 1024)).toFixed(2);
  console.log(`\nTotal public/models/: ${totalMB} MB across ${summary.length} GLBs (budget: 18 MB)`);

  const reportPath = args['report'] ? path.resolve(String(args['report'])) : null;
  if (reportPath) {
    fs.writeFileSync(reportPath, JSON.stringify({ totalBytes, totalMB: Number(totalMB), models: summary }, null, 2));
    console.log(`Wrote report: ${reportPath}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

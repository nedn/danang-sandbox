import * as THREE from 'three';
import { quality } from './quality';

const SURFACES = ['asphalt', 'sand', 'grass', 'rock', 'plaster', 'paving', 'rooftile', 'corrugated', 'palmbark', 'concrete', 'soil'] as const;
export type SurfaceName = (typeof SURFACES)[number];

export interface Surface {
  diff: THREE.Texture;
  nor: THREE.Texture;
  /** R: ambient occlusion, G: roughness, B: metalness */
  arm: THREE.Texture;
}

export interface TreeAsset {
  half: number;
  card: number;
  height: number;
  clusters: [number, number, number, number][];
  wood: { P: number[]; N: number[]; U: number[]; I: number[] }[];
}

/** Photographic CC0 surfaces (Poly Haven) and foliage baked from CC0 tree scans */
export class Assets {
  static surfaces: Record<SurfaceName, Surface>;
  static trees: Record<'a' | 'b', TreeAsset>;
  static tex: Record<string, THREE.Texture> = {};

  static async load(onProgress: (f: number) => void): Promise<void> {
    const loader = new THREE.TextureLoader();
    let done = 0;
    const jobs: Promise<void>[] = [];
    const total = SURFACES.length * 3 + 7;
    const tick = () => onProgress(++done / total);

    const load = async (name: string, srgb: boolean, repeat: boolean): Promise<THREE.Texture> => {
      const t = await loader.loadAsync(`./textures/${name}.webp`);
      t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      t.wrapS = t.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
      t.anisotropy = quality.anisotropy;
      tick();
      return t;
    };

    const surfaces = {} as Record<SurfaceName, Surface>;
    for (const s of SURFACES) {
      jobs.push(
        Promise.all([load(`${s}_diff`, true, true), load(`${s}_nor`, false, true), load(`${s}_arm`, false, true)]).then(([diff, nor, arm]) => {
          surfaces[s] = { diff, nor, arm };
        })
      );
    }
    for (const t of ['tree_a', 'tree_b']) {
      for (const k of ['imp', 'card', 'impn']) {
        jobs.push(load(`${t}_${k}`, k !== 'impn', false).then((tx) => void (Assets.tex[`${t}_${k}`] = tx)));
      }
    }
    jobs.push(
      fetch('./textures/trees.json')
        .then((r) => {
          if (!r.ok) throw new Error(`trees.json: HTTP ${r.status}`);
          return r.json();
        })
        .then((j) => {
          Assets.trees = j;
          tick();
        })
    );
    await Promise.all(jobs);
    Assets.surfaces = surfaces;
  }
}

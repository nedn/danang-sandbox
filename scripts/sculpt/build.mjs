#!/usr/bin/env node
/**
 * Bakes the Lady Buddha, dragon-carp and Linh Ung courtyard GLBs from Sketchfab originals mirrored in allenai/objaverse.
 *   GLTF_TOOLS_DIR=/path/to/tools/node_modules SCULPT_RAW=/path/to/scratch node scripts/sculpt/build.mjs
 * Each source keeps its own licence: see public/CREDITS.md.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(HERE, '../../public/models');
const RAW = (process.env.SCULPT_RAW ??= path.resolve(HERE, '../../.cache/raw_sculpt'));
const SOURCES = {
  '4b0410': '000-054/4b0410c196c6475ba85d527966ea00b6',
  '521309': '000-152/5213095cbe564517b7c0587b51236a86',
  a5ad5e: '000-028/a5ad5ec06f43461f95bb93e95fe7553b',
  '8c9cad': '000-045/8c9cad045afb45688bfd7704d12565e8',
  dd03a4: '000-107/dd03a47798124527af5d124a294a5a1b',
  '9a2cd9': '000-131/9a2cd98ee74a4eb0a6d5380f921fb42d',
  '8677e5': '000-028/8677e5bd56814d58be4c2df1e89f3818',
  f420ea: '000-138/f420ea9edb914e1b9b7adebbacecc7d8',
};
for (const [id, p] of Object.entries(SOURCES)) {
  const file = path.join(RAW, id, 'm.glb');
  if (fs.existsSync(file)) continue;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const res = await fetch(`https://huggingface.co/datasets/allenai/objaverse/resolve/main/glbs/${p}.glb`);
  if (!res.ok) throw new Error(`${id}: HTTP ${res.status}`);
  fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
}
for (const [script, out] of [['buddha', 'landmarks/lady_buddha.glb'], ['carp', 'landmarks/dragon_carp.glb'], ['props', '']]) {
  execFileSync(process.execPath, [path.join(HERE, `${script}.mjs`), path.join(OUT, out)], { stdio: 'inherit', env: process.env });
}

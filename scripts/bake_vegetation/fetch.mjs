#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

const out = process.argv[2];
if (!out) throw new Error('usage: fetch.mjs <raw-dir>');
fs.mkdirSync(out, { recursive: true });
const B = 'https://dl.polyhaven.org/file/ph-assets/Models/png/1k';
const FILES = {
  'peri_diff.png': 'periwinkle_plant/periwinkle_plant_diff_1k.png',
  'jacaranda_tree_leaves_diff.png': 'jacaranda_tree/jacaranda_tree_leaves_diff_1k.png',
  'jacaranda_tree_leaves_alpha.png': 'jacaranda_tree/jacaranda_tree_leaves_alpha_1k.png',
  'jac_trunk.png': 'jacaranda_tree/jacaranda_tree_trunk_diff_1k.png',
  'island_tree_01_leaves_diff.png': 'island_tree_01/island_tree_01_leaves_diff_1k.png',
  'island_tree_01_leaves_alpha.png': 'island_tree_01/island_tree_01_leaves_alpha_1k.png',
  'anthurium_botany_01_diff.png': 'anthurium_botany_01/anthurium_botany_01_diff_1k.png',
  'anthurium_botany_01_alpha.png': 'anthurium_botany_01/anthurium_botany_01_alpha_1k.png',
};
for (const [name, url] of Object.entries(FILES)) {
  const r = await fetch(`${B}/${url}`);
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  fs.writeFileSync(path.join(out, name), Buffer.from(await r.arrayBuffer()));
}

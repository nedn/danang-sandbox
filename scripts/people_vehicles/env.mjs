// Shared locations. RAW_DIR holds the untouched downloads, GLTF_TOOLS_DIR the scratch node_modules (see fetch_models.mjs).
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const MODELS = path.join(root, 'public/models') + '/';
export const RAW = path.resolve(process.env.RAW_DIR || path.join(root, '.cache/raw_models')) + '/';
export const TOOLS = path.join(path.resolve(process.env.GLTF_TOOLS_DIR || path.join(root, 'node_modules')), '_resolver.js');
export const THREE_DIR = path.join(root, 'node_modules/three') + '/';

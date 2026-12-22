# Vegetation bake

Regenerates `public/textures/veg_{leaves,imp,impn,bark}.webp` from CC0 Poly Haven leaf photographs and the
procedural species in `src/world/streetTrees.ts`.

1. `node scripts/bake_vegetation/fetch.mjs <raw-dir>` downloads the photographs.
2. `VEG_RAW=<raw-dir> GLTF_TOOLS_DIR=<node_modules with sharp> npx vite --config scripts/bake_vegetation/vite.config.mjs --port 5306`
3. Open `http://localhost:5306/` in a browser; the page composes the atlas, renders the impostors and posts them back.

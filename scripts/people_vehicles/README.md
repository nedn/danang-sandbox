# People, vehicles and boats

Builds `public/models/{people,vehicles,boats,aircraft}` files that `fetch_models.mjs` does not: every model becomes one mesh
per detail level with colour / roughness / metalness / surface kind on the vertices (see `src/render/fleet.ts`), and the
Rocketbox avatars become 43-bone rigs with one atlas and two detail levels (see `src/render/people.ts`).

    export GLTF_TOOLS_DIR=/path/to/tools/node_modules RAW_DIR=/path/to/raw
    node scripts/fetch_models.mjs --raw-dir=$RAW_DIR   # also writes the source cars to $RAW_DIR/carros
    node scripts/people_vehicles/people.mjs all        # avatars + anims.glb
    node scripts/people_vehicles/scooter.mjs           # player scooter + traffic version
    node scripts/people_vehicles/fleet.mjs all         # cars and van
    node scripts/people_vehicles/misc.mjs              # dragon prow, fishing boat, underbone, floatplane

Raw layout: `rb/<Avatar>/` and `rbanim/` hold the Rocketbox FBX/TGA files
(https://github.com/microsoft/Microsoft-Rocketbox, MIT); `glb/<uid>/m.glb` hold the CC BY models, `<uid>` being the
Sketchfab id listed in `public/CREDITS.md` (mirrored in the Objaverse dataset, huggingface.co/datasets/allenai/objaverse).

# Da Nang 3D Open-World Sandbox

A browser-based 3D open-world sandbox of **Da Nang, Vietnam**, built from real **OpenStreetMap** data and **AWS Terrarium DEM** elevation tiles (Three.js + TypeScript + Vite).

## Real-World Data Included (`public/data/`)
- **Terrain (`terrain.bin` / `terrain.json`)**: `512×512` real elevation grid covering Da Nang, Son Tra Peninsula (up to 684.6m), Marble Mountains, Da Nang Bay, Han River, and My Khe Beach.
- **Buildings (`buildings.json`)**: `8,478` real OSM building footprints with inferred Da Nang shophouse & coastal hotel styles.
- **Roads (`roads.json`)**: `6,830` real OSM streets, bridges, and both Da Nang International Airport runways.
- **Water & Landuse (`water.json`, `landuse.json`, `pois.json`)**: `85` water polygons (full Han River + lakes), `830` parks/beaches/aprons, and `508` POIs.

## Features
- **5 Travel Modes**: `1` Walk, `2` Xe Máy (motorbike), `3` Car, `4` Han River Boat, `5` Light Seaplane.
- **Iconic Landmarks**: Dragon Bridge (Cầu Rồng with night LED cycling & fire/water show), Han River Swing Bridge, Tran Thi Ly Bridge, Thuan Phuoc Bridge, Da Nang Administrative Center ("Corn Cob"), Da Nang Pink Cathedral (Nhà thờ Con Gà), Love Lock Bridge & Cá Chép Hóa Rồng, Sun Wheel, Lady Buddha & Linh Ứng Pagoda, Da Nang Airport, and My Khe Beach.
- **3 Minigames**: *Bánh Mì Express* (scooter delivery), *Han River Regatta* (boat slalom), and *Son Tra Sky Rings* (aerial flight challenge).
- **Dynamic Day/Night Cycle**, live OSM minimap, fast-travel menu, ambient road traffic & Han River cruise boats, and Web Audio soundscape.

## Controls
- **Desktop**: `WASD`/arrows to move, `Shift` boost, `Space` jump/brake/climb, `C` descend, drag to look, `V` camera.
- **Phones and tablets** (detected automatically): you always move forward. Drag left/right to steer, drag up/down to climb or descend in the plane, two fingers to look around, pinch to zoom. The ⚡ menu sets the speed and resets to each vehicle's normal top speed when you switch. Force with `?mobile=1` or `?mobile=0`.

## Graphics
- **Physical sky**: Rayleigh/Mie/ozone scattering, raymarched volumetric clouds, image-based lighting re-baked from the live sky, height fog with sun scattering, stars and moon.
- **HDR pipeline**: 3-cascade sun shadows, MSAA, ambient occlusion, bloom, god rays, ACES filmic grade.
- **City**: dense rows of Vietnamese tube houses and varied hotel towers with balconies, awnings, shop signs and lit rooms; kerbed pavements, street furniture, food carts and power lines; scooter-heavy traffic and animated pedestrians.
- **Landmarks**: every landmark is modelled in its own file under `src/landmarks/`.
- **Water**: planar reflections, depth-based colour, caustics, sun glitter and surf.
- **Foliage**: eight tree species including flame trees, crape myrtle and palms, near/far level of detail, wind and leaf translucency.
- **Performance**: per-pass culling of merged and instanced meshes (`src/render/SceneCuller.ts`), level of detail, and water reflections only when water is visible.
- **Quality tiers** are picked from the device and resolution adapts at runtime. Force one with `?quality=low|medium|high`.

Between the real OSM footprints, gaps along streets are filled with **procedurally generated houses** - these are not OSM data. Shop names are invented.

Most textures come from [Poly Haven](https://polyhaven.com) (CC0). All model, texture and technique credits and licences are in [`public/CREDITS.md`](public/CREDITS.md).

## Run Locally
```bash
npm install
npm run dev
```
Then open `http://localhost:5173`.

To re-fetch OSM & DEM data from scratch:
```bash
npm run fetch-data
```

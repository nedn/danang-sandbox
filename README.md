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

# 3D Model Credits & Licenses

All 3D models under `public/models/` are open-license assets fetched, simplified, texture-compressed, and Meshopt-encoded via [`scripts/fetch_models.mjs`](../scripts/fetch_models.mjs). Total size: **5.70 MB** across 31 self-contained binary GLB files.

Draco WebAssembly decoder files under `public/draco/` are copied from `three` (`0.174.0`, MIT License).

---

## Landmarks

| File | Model | Author / Source | License | Modifications |
|---|---|---|---|---|
| `models/landmarks/dragon_bridge.glb` | Dragon Bridge (Cầu Rồng, Da Nang) | [3D Model Repository #22/2](https://3dmr.eu/model/22) | **CC0 1.0 Public Domain** | Joined SketchUp primitives (285 → 12 draw calls), welded split face normals on dragon body/head, simplified (76.3k → 41.6k tris), smooth vertex normals, Meshopt compressed. All original material names preserved. |

---

## Vehicles

### Real-World Vehicles (`pedrosoandre/carros`, Sketchfab CC BY 4.0)

| File | Original Work | Author | Source URL | License | Modifications |
|---|---|---|---|---|---|
| `models/vehicles/honda-city.glb` | Honda City 2017 | [dewa](https://sketchfab.com/dewa) | https://sketchfab.com/3d-models/75671276d4da476294202a5dc050a99e | **CC BY 4.0** | Textures resized to ≤512px JPEG, deduped, pruned, Meshopt compressed. |
| `models/vehicles/toyota-camry.glb` | Toyota Camry 40 | [Ford mondeo](https://sketchfab.com/tnikita) | https://sketchfab.com/3d-models/560c174d073f4a10bb153ded41ada8c9 | **CC BY 4.0** | Deduped, pruned, Meshopt compressed. |
| `models/vehicles/honda-civic.glb` | 1991 Honda Civic EG6 | [rifdanzz](https://sketchfab.com/rifdanzz) | https://sketchfab.com/3d-models/f81da34570b145deb463fa091604d251 | **CC BY 4.0** | Textures resized to ≤512px JPEG, deduped, pruned, Meshopt compressed. |
| `models/vehicles/hyundai-tucson.glb` | 2015 Hyundai Tucson | [razor24](https://sketchfab.com/razor24) | https://sketchfab.com/3d-models/7674a3bd168a451daf73fc0a33d39589 | **CC BY 4.0** | Simplified (33.2k → 21.0k tris), deduped, pruned, Meshopt compressed. |
| `models/vehicles/suzuki-carry.glb` | Suzuki Carry Minivan | [ProPolyModels](https://sketchfab.com/ProPolyModels) | https://sketchfab.com/3d-models/5c0007c0c6ed4d298b8c80646efa09d2 | **CC BY 4.0** | Simplified (72.5k → 34.5k tris), textures resized to ≤512px, Meshopt compressed. |
| `models/vehicles/honda-cb-750.glb` | Honda CB 750 F Super Sport 1970 | [Alex.Ka.](https://sketchfab.com/Alex.Ka.) | https://sketchfab.com/3d-models/none-f121301624174b179ca4d50158797b03 | **CC BY 4.0** | Simplified (27.7k → 14.4k tris), textures resized to ≤512px, Meshopt compressed. |

Catalog metadata curated via [pedrosoandre/carros](https://github.com/pedrosoandre/carros). Attribution required under [Creative Commons Attribution 4.0 International](https://creativecommons.org/licenses/by/4.0/).

### Scooter (`rtmandreyev/construct`)

| File | Model | Source | License | Modifications |
|---|---|---|---|---|
| `models/vehicles/vespa.glb` | Vespa GS150 (`examples/vespa-gs150`) | [rtmandreyev/construct](https://github.com/rtmandreyev/construct) | **Apache-2.0** | Exported with `--wire none --merge`, simplified (44.7k → 14.4k tris), Meshopt compressed. Preserves steering/stand animations & fork nodes. |

### Far-LOD Vehicles (Kenney via `shorepine/kenney`)

| File | Model | Author / Source | License | Modifications |
|---|---|---|---|---|
| `models/vehicles/kenney-sedan.glb` | Car Kit — Sedan | [Kenney](https://kenney.nl) via [shorepine/kenney](https://github.com/shorepine/kenney) | **CC0 1.0 Public Domain** | Embedded `Textures/colormap.png`, Meshopt compressed. |
| `models/vehicles/kenney-taxi.glb` | Car Kit — Taxi | [Kenney](https://kenney.nl) via [shorepine/kenney](https://github.com/shorepine/kenney) | **CC0 1.0 Public Domain** | Embedded `Textures/colormap.png`, Meshopt compressed. |
| `models/vehicles/kenney-suv.glb` | Car Kit — SUV | [Kenney](https://kenney.nl) via [shorepine/kenney](https://github.com/shorepine/kenney) | **CC0 1.0 Public Domain** | Embedded `Textures/colormap.png`, Meshopt compressed. |

---

## Boats

| File | Model | Author / Source | License | Modifications |
|---|---|---|---|---|
| `models/boats/fishing_boat.glb` | Fishing Boat | [bilawalsidhu/gods-eye-view](https://github.com/bilawalsidhu/gods-eye-view) | **MIT** | Deduped, pruned, Meshopt compressed. |
| `models/boats/cruise_ship.glb` | Cruise Ship | [bilawalsidhu/gods-eye-view](https://github.com/bilawalsidhu/gods-eye-view) | **MIT** | Deduped, pruned, Meshopt compressed. |
| `models/boats/fast_ferry.glb` | Fast Ferry | [bilawalsidhu/gods-eye-view](https://github.com/bilawalsidhu/gods-eye-view) | **MIT** | Deduped, pruned, Meshopt compressed. |
| `models/boats/boat-speed.glb` | Watercraft Kit — Speedboat A | [Kenney](https://kenney.nl) via [shorepine/kenney](https://github.com/shorepine/kenney) | **CC0 1.0 Public Domain** | Embedded `Textures/colormap.png`, Meshopt compressed. |

---

## Aircraft

| File | Model | Author / Source | License | Modifications |
|---|---|---|---|---|
| `models/aircraft/airplane.glb` | Light Propeller Airplane | [swift502/Sketchbook](https://github.com/swift502/Sketchbook) | **MIT** | Stripped physics collision helper nodes, textures resized to ≤512px, Meshopt compressed. Control surfaces preserved. |
| `models/aircraft/A320_nologo.glb` | Airbus A320 (logo-free) | [amvlab/aircraft-models](https://github.com/amvlab/aircraft-models) | **CC BY 4.0** | Deduped, pruned, Meshopt compressed. |
| `models/aircraft/B737_nologo.glb` | Boeing 737 (logo-free) | [amvlab/aircraft-models](https://github.com/amvlab/aircraft-models) | **CC BY 4.0** | Deduped, pruned, Meshopt compressed. |
| `models/aircraft/at72.glb` | ATR-72 Turboprop | [bilawalsidhu/gods-eye-view](https://github.com/bilawalsidhu/gods-eye-view) | **MIT** | Deduped, pruned, Meshopt compressed. |

---

## Characters

| File | Model | Author / Source | License | Modifications |
|---|---|---|---|---|
| `models/characters/walker_animated.glb` | Universal Animation Library (Standard) Mannequin | [@Quaternius](https://quaternius.com) via [NafisRayan/Animate-Rigged-Humanoid-No-Blender](https://github.com/NafisRayan/Animate-Rigged-Humanoid-No-Blender) | **CC0 1.0 Public Domain** | Filtered to 16 locomotion/interaction clips, keyframe-resampled (`tol=0.004`), Meshopt compressed (high). |
| `models/characters/boxman.glb` | Boxman (34 animation clips) | [swift502/Sketchbook](https://github.com/swift502/Sketchbook) | **MIT** | Keyframe-resampled (`tol=0.003`), texture ≤512px, Meshopt compressed. |
| `models/characters/men_beach.glb` | Ultimate Modular Men — Beach | [@Quaternius](https://quaternius.com) via [trebeljahr/quaternius-showcase](https://github.com/trebeljahr/quaternius-showcase) | **CC0 1.0 Public Domain** | Deduped, pruned, Meshopt compressed. |
| `models/characters/men_casual.glb` | Ultimate Modular Men — Casual | [@Quaternius](https://quaternius.com) via [trebeljahr/quaternius-showcase](https://github.com/trebeljahr/quaternius-showcase) | **CC0 1.0 Public Domain** | Deduped, pruned, Meshopt compressed. |
| `models/characters/women_casual.glb` | Ultimate Modular Women — Casual | [@Quaternius](https://quaternius.com) via [trebeljahr/quaternius-showcase](https://github.com/trebeljahr/quaternius-showcase) | **CC0 1.0 Public Domain** | Deduped, pruned, Meshopt compressed. |

---

## Street, Beach & Pagoda Props

| File | Model | Author / Source | License | Modifications |
|---|---|---|---|---|
| `models/props/BellStructure.glb` | Lunar Year Bell Structure | Polygonal Mind via [ToxSam/cc0-models-Polygonal-Mind](https://github.com/ToxSam/cc0-models-Polygonal-Mind) | **CC0 1.0 Public Domain** | Textures compressed to JPEG (1.2 MB → 101 KB), Meshopt compressed. |
| `models/props/Lamp01.glb` | Lunar Year Lantern (`Lamp01`) | Polygonal Mind via [ToxSam/cc0-models-Polygonal-Mind](https://github.com/ToxSam/cc0-models-Polygonal-Mind) | **CC0 1.0 Public Domain** | Textures compressed (465 KB → 52 KB), alpha preserved on `AlphaTrim01`, Meshopt compressed. |
| `models/props/Streetlight_Single.glb` | Modular Streets — Single Streetlight | [@Quaternius](https://quaternius.com) via [trebeljahr/quaternius-showcase](https://github.com/trebeljahr/quaternius-showcase) | **CC0 1.0 Public Domain** | Deduped, pruned, Meshopt compressed. |
| `models/props/TrafficLight.glb` | Modular Streets — Traffic Light | [@Quaternius](https://quaternius.com) via [trebeljahr/quaternius-showcase](https://github.com/trebeljahr/quaternius-showcase) | **CC0 1.0 Public Domain** | Deduped, pruned, Meshopt compressed. |
| `models/props/loungeChair.glb` | Furniture Kit — Lounge Chair | [Kenney](https://kenney.nl) via [shorepine/kenney](https://github.com/shorepine/kenney) | **CC0 1.0 Public Domain** | Meshopt compressed. Auto-converted from `KHR_materials_unlit` to PBR at load time. |
| `models/props/detail-parasol-a.glb` | City Commercial — Parasol A | [Kenney](https://kenney.nl) via [shorepine/kenney](https://github.com/shorepine/kenney) | **CC0 1.0 Public Domain** | Embedded `Textures/colormap.png`, Meshopt compressed. |
| `models/props/chair.glb` | Furniture Kit — Chair | [Kenney](https://kenney.nl) via [shorepine/kenney](https://github.com/shorepine/kenney) | **CC0 1.0 Public Domain** | Meshopt compressed. Auto-converted from `KHR_materials_unlit` to PBR at load time. |

---

## License Links

- **CC0 1.0 Universal**: https://creativecommons.org/publicdomain/zero/1.0/
- **CC BY 4.0 International**: https://creativecommons.org/licenses/by/4.0/
- **MIT License**: https://opensource.org/licenses/MIT
- **Apache License 2.0**: https://www.apache.org/licenses/LICENSE-2.0

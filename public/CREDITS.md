# 3D Model Credits & Licenses

All 3D models under `public/models/` are open-license assets fetched, simplified, texture-compressed, and Meshopt-encoded via [`scripts/fetch_models.mjs`](../scripts/fetch_models.mjs) and [`scripts/people_vehicles`](../scripts/people_vehicles/README.md).

Draco WebAssembly decoder files under `public/draco/` are copied from `three` (`0.174.0`, MIT License).

---

## Landmarks

| File | Model | Author / Source | License | Modifications |
|---|---|---|---|---|
| `models/landmarks/dragon_bridge.glb` | Dragon Bridge (Cầu Rồng, Da Nang) | [3D Model Repository #22/2](https://3dmr.eu/model/22) | **CC0 1.0 Public Domain** | Joined SketchUp primitives (285 → 12 draw calls), welded split face normals on dragon body/head, simplified (76.3k → 41.6k tris), smooth vertex normals, Meshopt compressed. All original material names preserved. |

### Procedural landmark techniques (code ports, no model files)

| Used in | Source | Author | License | Modifications |
|---|---|---|---|---|
| `src/landmarks/gothicKit.ts` (Da Nang Cathedral, Admin Center, Sun Wheel masonry) | [Token-Gremlin/gremlin-church](https://github.com/Token-Gremlin/gremlin-church) | Token Gremlin | **MIT** | Two-centred arch, polygonal lathe and rose tracery helpers ported to TypeScript and simplified. |
| `src/landmarks/AdminCenter.ts` curtain-wall shader | [codedgar/three-fenestra](https://github.com/codedgar/three-fenestra) | Edgar Perez | **MIT** | Window hash, warm/cool lamp mix and room-box march adapted to a curved facade, without room textures. |
`dragon_bridge.glb` is no longer loaded by the game. The Dragon Bridge sculpture (`src/landmarks/dragonSculpture.ts`) and the Han River, Trần Thị Lý and Thuận Phước bridges are original procedural models; photographs on Wikimedia Commons were used only as visual reference, and no photo or third-party model data is included.
### Lady Buddha, Linh Ứng Pagoda & Dragon-Carp Sculptures

Sketchfab originals retrieved through the [Objaverse](https://huggingface.co/datasets/allenai/objaverse) mirror; baked with [`scripts/sculpt/build.mjs`](../scripts/sculpt/build.mjs). All are adapted works.

| File | Original Work | Author | Source URL | License | Modifications |
|---|---|---|---|---|---|
| `models/landmarks/lady_buddha_{near,mid,far}.glb` | Guanyin | [Diana123456](https://sketchfab.com/Diana123456) | https://sketchfab.com/3d-models/4b0410c196c6475ba85d527966ea00b6 | **CC BY 4.0** | Re-sculpted to match the Sơn Trà statue: scroll removed, raised right hand in mudra, left hand with nectar vase and Amitābha crown figure added, drip ornaments smoothed. Remeshed, 3 LODs (500k → 33k/12k/2.6k tris), baked ambient occlusion, Meshopt compressed. |
| `models/landmarks/dragon_carp_{near,far}.glb` | Dragon Head Print | [tranchilinh1998](https://sketchfab.com/tranchilinh1998) | https://sketchfab.com/3d-models/5213095cbe564517b7c0587b51236a86 | **CC BY 4.0** | Head joined to an original scaled carp body, fins and waves. Simplified, 2 LODs, baked ambient occlusion, Meshopt compressed. |
| `models/props/linh_ung_statues.glb` (`arhat_a`) | Maitreya Bodhisattva | [AmitabhaNZ](https://sketchfab.com/AmitabhaNZ) | https://sketchfab.com/3d-models/dd03a47798124527af5d124a294a5a1b | **CC BY 4.0** | 500k → 1.5k tris, white stone, baked ambient occlusion. |
| `models/props/linh_ung_statues.glb` (`arhat_b`) | Maitreya Bodhisattva | [AmitabhaNZ](https://sketchfab.com/AmitabhaNZ) | https://sketchfab.com/3d-models/9a2cd98ee74a4eb0a6d5380f921fb42d | **CC BY 4.0** | 500k → 1.7k tris, white stone, baked ambient occlusion. |
| `models/props/linh_ung_statues.glb` (`arhat_c`) | Guan Yin Bodhisattva | [AmitabhaNZ](https://sketchfab.com/AmitabhaNZ) | https://sketchfab.com/3d-models/8677e5bd56814d58be4c2df1e89f3818 | **CC BY 4.0** | 500k → 1.9k tris, white stone, baked ambient occlusion. |
| `models/props/linh_ung_statues.glb` (`lion`) | Chinese Lion / Китайский лев в Саду дружбы | [deNULL](https://sketchfab.com/deNULL) | https://sketchfab.com/3d-models/8c9cad045afb45688bfd7704d12565e8 | **CC BY 4.0** | 64k → 3k tris, texture dropped, baked ambient occlusion. |
| `models/props/linh_ung_statues.glb` (`ridge_dragon`) | Chinese dragon | [MAXDESIGN](https://sketchfab.com/MAXDESIGN) | https://sketchfab.com/3d-models/a5ad5ec06f43461f95bb93e95fe7553b | **CC BY 4.0** | 51k → 1.1k tris, re-proportioned as a gilded roof-ridge dragon. |
| `models/props/bonsai.glb` | Ficus Bonsai | [Scar56](https://sketchfab.com/Scar56) | https://sketchfab.com/3d-models/f420ea9edb914e1b9b7adebbacecc7d8 | **CC BY 4.0** | 37k → 3.1k tris, bark and pot colours baked to vertices, leaves thinned, 256px WebP leaf texture. |

---

## Vehicles

### Real-World Vehicles (`pedrosoandre/carros`, Sketchfab CC BY 4.0)

| File | Original Work | Author | Source URL | License | Modifications |
|---|---|---|---|---|---|
| `models/vehicles/honda-city.glb` | Honda City 2017 | [dewa](https://sketchfab.com/dewa) | https://sketchfab.com/3d-models/75671276d4da476294202a5dc050a99e | **CC BY 4.0** | Textures resized to ≤512px JPEG, deduped, pruned, Meshopt compressed. |
| `models/vehicles/city.glb` | Honda City 2017 | [dewa](https://sketchfab.com/dewa) | https://sketchfab.com/3d-models/75671276d4da476294202a5dc050a99e | **CC BY 4.0** | Traffic version of the same model: one vertex-coloured mesh, two detail levels. |
| `models/vehicles/sprinter.glb` | Mercedes Benz Sprinter 2006 | Max-5532 | https://sketchfab.com/3d-models/f69de1315bb049c8946d57f6006acd73 | **CC BY 4.0** | One vertex-coloured mesh, two detail levels. |
| `models/vehicles/camry.glb` | Toyota Camry 40 | [Ford mondeo](https://sketchfab.com/tnikita) | https://sketchfab.com/3d-models/560c174d073f4a10bb153ded41ada8c9 | **CC BY 4.0** | Merged into one vertex-coloured mesh, simplified to two detail levels (≤6k / ~950 tris), Meshopt compressed. |
| `models/vehicles/civic.glb` | 1991 Honda Civic EG6 | [rifdanzz](https://sketchfab.com/rifdanzz) | https://sketchfab.com/3d-models/f81da34570b145deb463fa091604d251 | **CC BY 4.0** | Merged into one vertex-coloured mesh, simplified to two detail levels (≤6k / ~950 tris), Meshopt compressed. |
| `models/vehicles/tucson.glb` | 2015 Hyundai Tucson | [razor24](https://sketchfab.com/razor24) | https://sketchfab.com/3d-models/7674a3bd168a451daf73fc0a33d39589 | **CC BY 4.0** | Merged into one vertex-coloured mesh, simplified to two detail levels (≤6k / ~950 tris), Meshopt compressed. |
| `models/vehicles/carry.glb` | Suzuki Carry Minivan | [ProPolyModels](https://sketchfab.com/ProPolyModels) | https://sketchfab.com/3d-models/5c0007c0c6ed4d298b8c80646efa09d2 | **CC BY 4.0** | Merged into one vertex-coloured mesh, simplified to two detail levels (≤6k / ~950 tris), Meshopt compressed. |

Catalog metadata curated via [pedrosoandre/carros](https://github.com/pedrosoandre/carros). Attribution required under [Creative Commons Attribution 4.0 International](https://creativecommons.org/licenses/by/4.0/).

### Scooters

| File | Original Work | Author | Source URL | License | Modifications |
|---|---|---|---|---|---|
| `models/vehicles/scooter.glb`, `models/vehicles/scooter_lod.glb` | 125cc Scooter - Motorcycle | empty_mirror | https://sketchfab.com/3d-models/efe90392b2154e4e9d7dfe7e39952c68 | **CC BY 4.0** | Split into body / steering / wheels, textures baked to vertex colour, repainted, rescaled to 1.86 m; two-level traffic version. |
| `models/vehicles/dream.glb` | SYM E-SR 110 Moped (Honda EX5) | Bandit.545 | https://sketchfab.com/3d-models/518a7d5a4a0b41218650ee0823320f5a | **CC BY 4.0** | Textures baked to vertex colour, rescaled, two detail levels. |

City bus, cyclo, taxi signs, dragon-boat hulls and basket boats are original procedural models (`src/render/daNangFleet.ts`).

---

## Boats

| File | Original Work | Author | Source URL | License | Modifications |
|---|---|---|---|---|---|
| `models/boats/dragon_head.glb` | Chinese Dragon | youmeowmeow | https://sketchfab.com/3d-models/fa05f2a6596041938152a84a956212e0 | **CC BY 4.0** | Head cut off as a boat prow, gold / red repaint, two detail levels. |
| `models/boats/fishing_trawler.glb` | Fishing Boat | masterjack20 | https://sketchfab.com/3d-models/649c006b72e748bf84e7cda011faaff2 | **CC BY 4.0** | Repainted Vietnamese blue with red bow band, two detail levels; painted eyes added in code. |

---

## Aircraft

| File | Model | Author / Source | License | Modifications |
|---|---|---|---|---|
| `models/aircraft/seaplane.glb` | Cessna L19 - O1 with floats | helijah, https://sketchfab.com/3d-models/0dc504d11c284f648d93efd6b0e8495b | **CC BY 4.0** | Repainted white / blue, military markings removed, simplified, propeller separated. |
| `models/aircraft/A320_nologo.glb` | Airbus A320 (logo-free) | [amvlab/aircraft-models](https://github.com/amvlab/aircraft-models) | **CC BY 4.0** | Deduped, pruned, Meshopt compressed. |
| `models/aircraft/B737_nologo.glb` | Boeing 737 (logo-free) | [amvlab/aircraft-models](https://github.com/amvlab/aircraft-models) | **CC BY 4.0** | Deduped, pruned, Meshopt compressed. |
| `models/aircraft/at72.glb` | ATR-72 Turboprop | [bilawalsidhu/gods-eye-view](https://github.com/bilawalsidhu/gods-eye-view) | **MIT** | Deduped, pruned, Meshopt compressed. |

Airport terminals, airliners, ground equipment, beach furniture and basket-boat layout (`src/landmarks/Airport*.ts`, `Airfield.ts`, `AirlinerModel.ts`, `GroundVehicles.ts`, `BeachScene.ts`) are original procedural models with invented liveries; terminal footprints come from OpenStreetMap (ODbL).

---

## People

Avatars and motion capture: [Microsoft Rocketbox Avatar Library](https://github.com/microsoft/Microsoft-Rocketbox), © Microsoft, **MIT** (relicensed November 2020).
Reduced to 43 bones, one atlas (WebP) and two or three detail levels; clothing recoloured per person at run time.

| File | Source avatar / clips |
|---|---|
| `models/people/m_polo.glb` | Male_Adult_01 |
| `models/people/m_track.glb` | Male_Adult_10 |
| `models/people/m_tee.glb` | Male_Adult_09 (shirt print removed) |
| `models/people/m_office.glb` | Business_Male_06 |
| `models/people/f_hoodie.glb` | Female_Adult_12 |
| `models/people/f_top.glb` | Female_Adult_03 |
| `models/people/f_jacket.glb` | Female_Adult_05 |
| `models/people/f_aodai.glb` | Medical_Female_01 (head, hands, skeleton) wearing "Ao dai" by truongvanthang, https://sketchfab.com/3d-models/a688cd1e486c422d8f00276c66a255c8, **CC BY 4.0** (re-fitted, re-skinned, simplified) |
| `models/people/anims.glb` | m/f_walk_neutral, m_run_slow_01, m_run_neutral, m/f_idle_neutral_01, m_sit_chair_breathe_01, m_cell_phone_textmessage |

### Beachgoers

| File | Model | Author / Source | License | Modifications |
|---|---|---|---|---|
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

## Trees, Leaves & Street Ground

| File | Source | Author | License | Modifications |
|---|---|---|---|---|
| `src/world/streetTrees.ts` | [dgreenheck/ez-tree](https://github.com/dgreenheck/ez-tree) `src/lib/tree.js` | Daniel Greenheck | **MIT** | Branch-growth algorithm ported to TypeScript; whorled tiers, leaf rosettes, flowers, crown-shaped normals and Da Nang species (bàng, phượng vĩ, bằng lăng, xà cừ, royal palm, banana) added. |
| `textures/veg_leaves.webp` | Poly Haven [periwinkle_plant](https://polyhaven.com/a/periwinkle_plant), [jacaranda_tree](https://polyhaven.com/a/jacaranda_tree), [island_tree_01](https://polyhaven.com/a/island_tree_01), [anthurium_botany_01](https://polyhaven.com/a/anthurium_botany_01) | Poly Haven contributors | **CC0 1.0** | Individual leaves and flowers cut out, recoloured and composed into branch sprays by `scripts/bake_vegetation`. |
| `textures/veg_bark.webp` | Poly Haven [jacaranda_tree](https://polyhaven.com/a/jacaranda_tree) (trunk) | Poly Haven contributors | **CC0 1.0** | Resized to 512 px. |
| `textures/veg_imp.webp`, `textures/veg_impn.webp` | Rendered from the above | — | **MIT / CC0** | Impostor colour and normal atlas. |

The ez-tree MIT licence notice: Copyright (c) 2024 Daniel Greenheck. Permission is hereby granted, free of charge, to any person obtaining a copy of the software to deal in it without restriction, provided this copyright and permission notice is included; the software is provided "as is", without warranty of any kind.

---

## License Links

- **CC0 1.0 Universal**: https://creativecommons.org/publicdomain/zero/1.0/
- **CC BY 4.0 International**: https://creativecommons.org/licenses/by/4.0/
- **MIT License**: https://opensource.org/licenses/MIT
- **Apache License 2.0**: https://www.apache.org/licenses/LICENSE-2.0

---

## Building techniques (code only, no assets copied)

| Used in | Source | License | What was adapted |
|---|---|---|---|
| `src/world/tubeHouses.ts` | [achrefelouafi/ProceduralBuildingsThreeJS](https://github.com/achrefelouafi/ProceduralBuildingsThreeJS), © 2026 mohamedachrefelouafi | **MIT** | Seeded facade-module grammar of its Chinese apartment building (balconies, window cages, AC units, laundry, shopfronts, roof tanks as instanced modules), rewritten with own low-poly modules for Da Nang tube houses. |
| `src/world/facadeMaterial.ts`, `src/world/BuildingSystem.ts` | [jeantimex/tokyo](https://github.com/jeantimex/tokyo), © 2026 Yong Su | **MIT** | Mirror-glass curtain walls with emitted rooms, per-building night occupancy, minimum-area roof fitting. |

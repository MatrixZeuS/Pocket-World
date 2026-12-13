# Tiny Metropolis (Pocket-World) — Graphics Improvement Knowledge Base

## What the Project Is
A calming, low-poly 3D city-builder web game (**Tiny Metropolis**) built around a `128x128` grid valley with alpine peaks, a winding river, coastal bay, roads/avenues/highways/elevated flyovers, arched bridges, zoned buildings, civic facilities, live traffic/ships/pedestrians, day-night cycle, and weather.

## Tech Stack
- **Frontend**: React 19, TypeScript, Vite 8, Tailwind CSS v4, Lucide icons, Motion
- **3D Renderer**: Three.js `0.172.0` (`WebGLRenderer`, `EffectComposer`, `RenderPass`, `SSAOPass`, `UnrealBloomPass`, `ShaderPass`, `SMAAPass`, `OutputPass`, `PMREMGenerator` + `RoomEnvironment`, `OrbitControls`, `BufferGeometryUtils`)
- **Backend / Dev Server**: Express + `tsx` (`server.ts`, port `3000`, Vite middleware in dev)
- **Visual QA Tools**: `tools/shotstats.mjs` (`pngjs` devDependency) + headless Chrome (ANGLE D3D11 WebGL2) via `puppeteer-core` in scratch harness

## How to Run and Build
- Install dependencies: `npm install --legacy-peer-deps` (`bun.lock` originally present; `pngjs` added to `devDependencies`)
- Typecheck: `npm run lint` (`tsc --noEmit`)
- Production build: `npm run build` (`vite build`)
- Dev server: `npm run dev` (`tsx server.ts`, listens on `http://localhost:3000`)
- Visual QA stats: `node tools/shotstats.mjs docs/shots/<file>.png`
- Showcase QA view URL: `http://localhost:3000/?dev=1&qa=1` (exposes `window.__tmDebug` when `?dev=1`, hides title menu when `?qa=1`)

## Current Architecture & Rendering Findings (Step 0)
- **World Model**: `128x128` cells (`CELL_SIZE = 1.0`), `8x8 = 64` chunks (`CHUNK_SIZE = 16`). Deterministic showcase city `harbor-204` (`src/game/showcase.ts`) renders behind the title screen.
- **Models / Asset Manifest**: No `public/models` directory and no `assets/manifest.json` (`manifestPresent: false`). All 3D geometry is procedural `BufferGeometry` + `InstancedMesh` batches, with procedural `CanvasTexture` fallbacks in `AssetManager` (`src/game/assetManager.ts`). Note: 4 Kenney City Kit `.zip` archives (`industrial`, `suburban`, `commercial`, `roads` in `.fbx` format) were uploaded externally and are available for future model integration (G6) while keeping procedural fallbacks intact.
- **Renderer (`src/game/engine.ts`)**: `WebGLRenderer` with `SRGBColorSpace`, `ACESFilmicToneMapping`, `toneMappingExposure = 1.12`, `PCFSoftShadowMap`, `RoomEnvironment` PMREM (`environmentIntensity = 0.56-0.58`), `FogExp2` (`density = 0.0068`).
- **Lighting**: Sun `DirectionalLight` (`0xfff5e0`, intensity `1.58`), Fill `DirectionalLight` (`0xa3ceff`, intensity `0.48`), `HemisphereLight` (`0xc4e7ff` / `0x69ab52`, intensity `0.92`). Combined irradiance (`~3.56`) + exposure `1.12` washes out colors (`mean luminance 0.74-0.82`, `mean saturation 0.19-0.26`).
- **Camera (`src/game/camera.ts`)**: `PerspectiveCamera` with `FOV = 42`, showcase framing at `(19.5, 14.2, 24.5)` looking at `(0, 1.0, -2.5)`.
- **Post-Processing (`src/game/postprocessing.ts`)**: WebGL2 4x MSAA `HalfFloatType` target -> `RenderPass` -> `SSAOPass` (1/2 res, High only) -> `UnrealBloomPass` -> `ShaderPass(GradeVignetteTiltShiftShader)` -> `OutputPass`. Bypassed on Low quality (`allowPost = false`).
- **Scene Subsystems**:
  - Terrain & Water (`src/game/terrain.ts`): 64 flat-shaded vertex-colored chunks + outer horizon skirt; custom `ShaderMaterial` depth-aware water with `dFdx/dFdy` facets, foam, Fresnel, specular glints.
  - Trees & Flora (`src/game/terrain.ts`): Instanced trunks, 4-tier pines, icosahedral broadleaf crowns with vertex-shader wind sway; near-camera instanced grass & flowers.
  - Roads & Bridges (`src/game/roads.ts`): Instanced road pieces (`street`, `avenue`, `highway`) with 256x256 procedural `CanvasTexture`, stone arch & steel truss bridges, elevated flyovers, lamps, benches, hydrants, sea buoys.
  - Buildings (`src/game/buildings.ts`): Instanced procedural prototypes per `(zone, level, variant)` with vertex-color base AO and 4x4 procedural/asset diffuse+emissive atlas; instanced smoke & dust.
  - Facilities (`src/game/facilities.ts`): Instanced civic/utility landmarks + animated wind blades/radar/lighthouse.
  - Traffic (`src/game/traffic.ts`): Instanced sedans, SUVs, buses, trucks, ships, pedestrians + instanced blob shadows and additive headlights.
- **Note on Telemetry Fix (Step 0)**: Previously `engine.ts` read `renderer.info.render` after `composer.render()`, which only reported `OutputPass` (`1` call, `1` triangle). Added a `Pass` probe right after `RenderPass` in `postprocessing.ts` so `devStats` and `__tmDebug` report true scene draw calls and triangles.

## Graphics Plan Checklist
- [x] **Step 0**: Discover and Baseline
- [x] **Step G1**: Color and Renderer (central palette, sRGB/ACES tone mapping, configurable color-grade pass with Low off switch)
- [x] **Step G2**: Lighting and Shadows (warm directional sun, PCFSoft texel-snapped shadows, hemisphere + procedural sky PMREM, tree contact shadows)
- [ ] **Step G3**: Camera and Post (narrow FOV, tilt-shift passes, bloom, SSAO, Miniature Look)
- [ ] **Step G4**: Terrain and Water
- [ ] **Step G5**: Vegetation and Props
- [ ] **Step G6**: Buildings, Roads and Vehicles
- [ ] **Step G7**: Atmosphere, Time of Day, Weather
- [ ] **Step G8**: Performance and Quality Tiers

## Decisions & Notes
- `git` CLI is located at `C:\Program Files\Git\cmd\git.exe` (version `2.56.1.windows.2`; requires running outside the sandbox).
- QA screenshots are captured unobstructed via `?dev=1&qa=1` in headless Chrome with hardware WebGL2 (`ANGLE Intel Graphics D3D11`).

## Baseline Numbers (Step 0 — Showcase City `harbor-204`, 1280x720, `Auto (T0)`)
- **Default view**: 48 FPS, 3.70 ms, 148 draw calls, 738,926 triangles | `lum=0.782`, `sat=0.254`, `clipped=0.00%`, `crushed=0.00%`
- **Street view**: 53 FPS, 3.24 ms, 120 draw calls, 753,364 triangles | `lum=0.740`, `sat=0.264`, `clipped=0.02%`, `crushed=0.00%`
- **Wide view**: 54 FPS, 3.31 ms, 176 draw calls, 802,792 triangles | `lum=0.823`, `sat=0.193`, `clipped=0.00%`, `crushed=0.00%`
- **Step 0 QA Score**: **5 / 16** (Palette/Saturation 0, Depth/Atmosphere 1, Shadow Quality 1, Edge Aliasing 2, Scale Consistency 1, Density/Variety 1, Light Contrast 0, Focus/Tilt-Shift 0).
  *Critique*: Severe over-exposure and washed-out pastel colors across grass, water, and mountains (`lum 0.74-0.82`, `sat 0.19-0.26`). Strong directional shadows are drowned out by high ambient/fill energy, and wide-view fog flattens distant contrast. Clean MSAA edges and solid city layout provide a strong base for G1 color/tonemapping fixes.

## Step G1 Numbers & QA Score (`harbor-204`, 1280x720, `Auto (T0)`)
- **Changes**: Created centralized `src/game/palette.ts` (re-exported via `constants.ts`), wired terrain, water shader uniforms (`#3B8FD4` -> `#1F6FA8`), roads, buildings, vehicles, sky, and zones to `PALETTE`; set `SRGBColorSpace` + `ACESFilmicToneMapping` (`toneMappingExposure = 1.0`); refactored `GradeVignetteTiltShiftShader` around exported `COLOR_GRADE_CONFIG` (+15% saturation, contrast `1.16` around `0.56` pivot, warm highlights / cool shadows split-tone, light vignette `0.14`, explicit Low-quality off switch).
- **Default view**: 51 FPS, 3.12 ms, 148 draw calls, 736,596 triangles | `lum=0.690`, `sat=0.414`, `clipped=0.00%`, `crushed=0.00%`
- **Street view**: 52 FPS, 3.26 ms, 120 draw calls, 750,166 triangles | `lum=0.688`, `sat=0.347`, `clipped=0.02%`, `crushed=0.00%`
- **Wide view**: 48 FPS, 3.18 ms, 176 draw calls, 800,190 triangles | `lum=0.695`, `sat=0.439`, `clipped=0.00%`, `crushed=0.00%`
- **Low quality check**: Verified `quality: 'low'` switches `activePasses` to `"Direct"` cleanly with 0 console errors.
- **Step G1 QA Score**: **9 / 16** (Palette/Saturation 2, Depth/Atmosphere 1, Shadow Quality 1, Edge Aliasing 2, Scale Consistency 1, Density/Variety 1, Light Contrast 1, Focus/Tilt-Shift 0).
  *Critique*: Water, roads, roofs, and trees now match the saturated toy-diorama palette (`sat 0.35–0.44` vs `0.19–0.26` baseline) with zero highlight clipping or crushed shadows. However, mean luminance (`0.69`) remains above the `0.40–0.60` target because overall lighting energy (`sun 1.58 + hemi 0.92 + fill 0.48 + env 0.56`) is still un-tuned until G2. Shadows are faint and tilt-shift/narrow FOV await G3.

## Step G2 Numbers & QA Score (`harbor-204`, 1280x720, `Auto (T0)`)
- **Changes**: Replaced `RoomEnvironment` with a procedural sky dome PMREM (`environmentIntensity = 0.24`); rebalanced directional sun (`1.32`, lower sun arc), fill (`0.18`), and hemisphere light (`0.48`, sky blue over warm ground); tuned PCFSoft shadow `bias = -0.00035` / `normalBias = 0.018`; added instanced radial contact shadows under all trees in `terrain.ts`.
- **Default view**: 49 FPS, 2.69 ms, 149 draw calls, 746,162 triangles | `lum=0.426`, `sat=0.623`, `clipped=0.00%`, `crushed=0.03%`
- **Street view**: 50 FPS, 2.84 ms, 121 draw calls, 761,162 triangles | `lum=0.367`, `sat=0.631`, `clipped=0.00%`, `crushed=1.98%`
- **Wide view**: 49 FPS, 3.20 ms, 177 draw calls, 811,540 triangles | `lum=0.520`, `sat=0.574`, `clipped=0.00%`, `crushed=0.00%`
- **Step G2 QA Score**: **12 / 16** (Palette/Saturation 2, Depth/Atmosphere 2, Shadow Quality 2, Edge Aliasing 2, Scale Consistency 1, Density/Variety 1, Light Contrast 2, Focus/Tilt-Shift 0).
  *Critique*: Rebalancing sun/hemi/fill and switching to procedural sky PMREM brought luminance into the `0.40–0.60` target (`0.426` default, `0.520` wide) with crisp, acne-free shadows and cool-tinted shaded faces. Tree contact shadows ground foliage cleanly. Remaining gaps are narrow-FOV tilt-shift focus (G3) and prop/flora density (G5).

## Model Loading Diagnosis & Fix (Step M0 & M1)
### Inventory
- `public/models/roads/`: 95 `.glb` files + `Textures/` (4 `.png` files)
- `public/models/commercial/`: 41 `.glb` files + `Textures/` (5 `.png` files)
- `public/models/industrial/`: 37 `.glb` files + `Textures/` (6 `.png` files)
- `public/models/suburban/`: 40 `.glb` files + `Textures/` (6 `.png` files)
- `vehicles` and `nature` packs are not present (procedural fallbacks remain for vehicles and trees).

### Root Causes (Step M0)
1. **Missing GLB Loader & Model Mapping (f)**: `BuildingRenderer`, `RoadRenderer`, `TerrainRenderer`, and `TrafficRenderer` only built procedural `BufferGeometry`; no `GLTFLoader` or zone/road-to-model-id mapping existed.
2. **Synchronous Startup Before Async Load (g)**: `CityEngine` runs `syncAllRenderers()` synchronously at startup before async model loading finishes.
3. **External `Textures/colormap.png` Reference (c)**: Kenney `.glb` models reference `Textures/colormap.png` relative to each pack folder; extracting only `.glb` without `Textures/` caused `THREE.GLTFLoader: Couldn't load texture Textures/colormap.png`.
- All other checked causes (a base URL, b CORS/MIME, d Draco/Meshopt, e swallowed exceptions, h/i visibility/instancing, j feature flags): **No**.

### Step M1 Fix
- Created `src/game/modelManager.ts` using `MODELS_BASE_URL = ${import.meta.env.BASE_URL}models/`, `GLTFLoader`, explicit HTTP status & error tracking, `warnFallbackOnce()`, `?models=debug` overlay, `?models=strict` red error banner, and loading/retry UI in `CityUI.tsx`.
- Extracted `Textures/*.png` into `public/models/<pack>/Textures/` so all `.glb` models and their textures load with HTTP `200` and `0` console errors.

## Exact Next Action
Wait for user approval to begin **Step M2 (Scale, Orientation and Visibility)**: normalize bounding boxes (road width = 1 grid cell, origin at bottom-center, per-model rotation offset, recomputed bounding spheres) and fix materials/transparency/shadows.

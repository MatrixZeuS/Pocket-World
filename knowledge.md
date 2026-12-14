# Tiny Metropolis — First-10-Minutes Onboarding Knowledge Base

## What the Project Is
A low-poly 3D city-builder web game (**Tiny Metropolis**) built around a `128x128` grid valley with alpine peaks, a winding river, coastal bay, roads/avenues/highways/elevated flyovers, arched bridges, sea lanes, zoned districts, municipal utilities and services, live vehicle/pedestrian/ship simulation, day-night cycle, and weather.

## Tech Stack
- **Frontend**: React 19, TypeScript, Vite 8, Tailwind CSS v4, Lucide icons, Motion (`motion/react`)
- **3D Renderer**: Three.js `0.172.0` (`WebGLRenderer`, `EffectComposer`, `OrbitControls`, `InstancedMesh` subsystems)
- **Backend / Dev Server**: Express + `tsx` (`server.ts`, port `3000`, Vite middleware in dev)
- **Browser QA**: Playwright Chromium (`NODE_PATH=/usr/local/share/bun-global/node_modules`) + `tools/shotstats.mjs`
- **Unit Tests**: Node built-in test runner via `npx tsx --test src/game/terrain.test.ts src/asset-studio/assetStudio.test.ts`

## How to Run and Build
- Install dependencies: `npm install --legacy-peer-deps`
- Typecheck: `npm run lint` (`tsc --noEmit`)
- Production build: `npm run build` (`vite build`)
- Unit tests: `npx tsx --test src/game/terrain.test.ts src/asset-studio/assetStudio.test.ts`
- Dev server: `npm run dev` (`tsx server.ts`, listens on `http://localhost:3000`)
- QA URLs: `?autostart=1` (skip title screen), `?dev=1` (debug stats & `window.__tmDebug`), `?qa=1` (clean showcase capture)

---

## Step T0: Discovery & Architecture Inventory

### 1. Game Events (Pre-T1 State -> T1 Plan)
- **Before T1**: No central event bus existed. `CityEngine` only pushed throttled UI snapshots (`onHudSync`), cursor preview state (`onCursorPreviewChange`), asset loading state (`onLoadingStateChange`), and WebGL failure callbacks (`onWebGLUnavailable`).
- **T1 Event Bus (`src/game/events.ts`)**: Minimal typed `GameEventBus` exposed as `engine.events`, emitting:
  - `cameraMoved` (`rotated`, `zoomed`, `panned`, `yawRad`, `distance`, `target`)
  - `roadBuilt` (`roadMode`, `length`, `upgradeCount`, `cells`)
  - `zonePainted` (`zoneType`, `zoneCode`, `count`, `cells`)
  - `powerConnected` (`poweredCount`, `powerCapacity`, `powerDemand`, `source`)
  - `waterConnected` (`wateredCount`, `waterCapacity`, `waterDemand`, `source`)
  - `buildingSpawned` (`building`, `totalBuildings`)
  - `serviceBuilt` (`facility`, `category`, `serviceKind`)
  - `overlayOpened` (`mode`)
  - `speedChanged` (`speed`, `previousSpeed`)
  - `undoUsed` (`action`: `'undo' | 'redo'`)
  - `milestoneReached` (`milestone`, `population`)
  - `problemDetected` (`type`, `gx`, `gz`, `message`)

### 2. UI Element Selectors & Refs (`src/components/CityUI.tsx` & `src/App.tsx`)
- **Title / Start Menu**: `[aria-label="Tiny Metropolis start menu"]`, `[data-start="true"]`, `#title-seed-input`, `[aria-label="Random valley seed"]` (T1 adds `[data-testid="start-mode-guided"]` and `[data-testid="start-mode-free"]`).
- **Canvas & Preview**: `[data-testid="city-canvas-container"]`, `[data-testid="cursor-cost-pill"]`.
- **Top-Left Demand & Overlays**: `[aria-label="Zone demand"]`, `[aria-label="Info view overlays"]`, `[data-testid="exit-info-view-btn"]`, `[data-testid="dev-overlay"]`.
- **Top-Right HUD Bar**: `[data-testid="hud-treasury"]`, `[data-testid="toggle-day-night-btn"]`, `[data-testid="hud-date"]`, `[aria-label="Pause"]`, `[aria-label="Play"]`, `[aria-label="Fast"]`, `[aria-label="Faster"]`, `[data-testid="hud-population"]`, `[data-testid="hud-happiness"]`, `[data-testid="toggle-minimize-hud-btn"]`, `[data-testid="open-settings-btn"]`, `[data-testid="town-talk-card"]`, `[data-testid="entity-popup"]`.
- **Bottom-Left Quick Actions**: `[aria-label="Info views"]`, `[aria-label="Economy"]`.
- **Bottom-Center Build Dock & Drawer**: `nav[aria-label="Build categories"]`, `[aria-label="Tool drawer"]` (desktop), `[aria-label="Tool options sheet"]` (mobile), `[aria-label="Info views sheet"]` (mobile). (T1 adds `data-testid="dock-cat-<id>"`, `data-testid="speed-btn-<0|1|2|3>"`, `data-testid="zone-fam-<res|com|ind>"`, `data-testid="overlay-btn-<mode>"` for deterministic spotlighting.)
- **Bottom-Right Controls & Minimap**: `[aria-label="Undo"]`, `[aria-label="Redo"]`, `[aria-label="Bulldoze"]`, `[data-testid="minimap-panel"]`.
- **Modals**: `[aria-labelledby="economy-title"]`, `[aria-labelledby="stats-dialog-title"]`, `[aria-labelledby="new-map-title"]`, `[aria-labelledby="settings-dialog-title"]`.

### 3. Existing Tool & Building Unlocks
- Enforced by population milestones (`MILESTONES` in `src/game/constants.ts`):
  - `hamlet` (0 pop): Street, Bridge, Sea Lanes, Low-Density R/C/I zones, Coal Plant, Wind Turbine, Solar Farm, Water Pump, Water Tower, Fire Station, Police Station, Public Library, Garbage Depot, Small Park, Botanical Plaza.
  - `village` (500 pop in Free Play): Avenue, Offshore Wind, Bus Depot, High-Density R/C/I zones.
  - `town` (2,000 pop): Clinic, Hospital, Elementary School, High School, Recycling Center, Water Treatment, Cargo Harbor, Cruise Port.
  - `city` (8,000 pop): Highway, Elevated Flyover, Geothermal Plant, Medical Center, Metro Station, Large Park, City Hall.
  - `metropolis` (25,000 pop): University, Stadium, Observation Tower.

### 4. Starting State & Save Format (Pre-T1)
- **Starting Map**: `cedar-101` (`128x128` valley with river, bay, hills, forest), `$65,000` treasury, 0 roads, 0 buildings, all `hamlet`-tier categories unlocked in dock, speed `1x`.
- **Save Format**: `SAVE_VERSION = 4` stored in `localStorage` under `tiny_metropolis_save_v4` (`CompactCitySave` with Int16 quantized heights, base64 grids for roads/flyovers/seaLanes/zones/treeGrid, buildings array, facilities array, sim state, policies, settings).
- **T1 Save Upgrade**: Bump `SAVE_VERSION` to `5` (`tiny_metropolis_save_v5`), add `tutorialState` (`{ status, stepId, startMode }`) and `sim.starter`. Loader remains backwards-compatible with `v4` (`tiny_metropolis_save_v4`), decoding legacy saves with `tutorialState: { status: 'completed', startMode: 'free' }` and `starter: false` so all tools stay unlocked.

### 5. Capability Matrix & Tutorial Script Table (Step T3 Draft)
| Capability | Exists? | Notes |
| --- | --- | --- |
| Roads (`street`, `bridge`, `avenue`, `highway`, `flyover`) | Yes | Drag L-shaped or straight; bridges cross up to 16 water cells |
| Zoning (`res_low/high`, `com_low/high`, `ind/ind_high`) | Yes | Requires buildable land within 2 cells of a non-bridge road |
| Power (`wind_turbine`, `solar_farm`, `coal_plant`, etc.) | Yes | Distributed automatically along connected road components |
| Water (`water_pump`, `water_tower`, `water_treatment`) | Yes | `water_pump` requires river/bay edge; distributed via connected roads |
| Services (`small_park`, `fire_station`, `police_station`, `library`, `clinic`) | Yes | Radial coverage fields; `small_park` & `library` are early-tier; `clinic` is `town`-tier |
| Overlays (Info views) | Yes | 14 data views (`power`, `water`, `happiness`, `pollution`, `traffic`, etc.) |
| Speed control (`0`, `1x`, `2x`, `3x`) | Yes | Top-right speed bar + hotkeys `Space`, `1`, `2`, `3` |
| Milestones | Yes | `hamlet` (0), `village` (500 Free Play; 100 in Guided `starter`), `town`, `city`, `metropolis` |
| Budget & Economy | Yes | Treasury, monthly income/upkeep ledger, taxes, loans, policies |

| Step | Goal | Completion Event | Target | Fallback Hint (after 30s) |
| --- | --- | --- | --- | --- |
| 1. Look around | Rotate and zoom the camera over the valley | `cameraMoved` (after both rotate & zoom observed) | `[data-testid="city-canvas-container"]` | Right-drag (or two-finger twist) to rotate, and scroll or pinch to zoom. Tap "Show me" for a quick camera sweep. |
| 2. Build a road | Select Roads and extend from the starter road entry point along the flat meadow | `roadBuilt` (`length >= 6`) | `[data-testid="dock-cat-roads"]` -> starter road end | Pick Roads, then click and drag at least 6 tiles out from the end of the entry road across the flat grass. |
| 3. Zone homes | Select Zones (Residential) and paint lots beside your road | `zonePainted` (`res_low` or `res_high`) | `[data-testid="dock-cat-zones"]` -> roadside flat cells | Pick Zones, choose Residential, and drag along the green highlighted tiles next to your street. |
| 4. Connect power | Place a Wind Turbine or Solar Farm touching your road | `powerConnected` | `[data-testid="dock-cat-electricity"]` -> roadside tile | Open Power, pick a Wind Turbine, and place it right next to your road so electricity reaches the street grid. |
| 5. Connect water | Place a Water Pump on the riverbank connected to your road (or a Water Tower by the road) | `waterConnected` | `[data-testid="dock-cat-water"]` -> riverbank / road | Open Water and place a Water Pump along the riverbank near a road, or a Water Tower beside your street. |
| 6. Speed up and watch | Switch to 2x speed and watch your first home appear | `speedChanged` (`2`) then `buildingSpawned` | `[data-testid="speed-btn-2"]` | Click the 2x speed button in the top-right bar and wait a few seconds for builders to arrive. |
| 7. Read demand bars | Zone Commercial or Industrial lots matching the tallest R/C/I bar | `zonePainted` (`com_*` or `ind*`) | `[aria-label="Zone demand"]` -> `[data-testid="dock-cat-zones"]` | Check the R/C/I bars at top-left, then open Zones and paint Commercial or Industrial lots beside a road. |
| 8. Add a park *(adapted: uses `small_park` since `clinic` is Town tier)* | Place a Small Park near your homes to raise happiness | `serviceBuilt` (`parks`) | `[data-testid="dock-cat-parks"]` | Open Parks and place a Small Park near your neighborhood to give citizens green space. |
| 9. Open an info view | Inspect Power or Happiness in Info views | `overlayOpened` (`power` or `happiness`) | `[aria-label="Info views"]` | Click Views at the bottom-left and choose Power or Happiness to inspect neighborhood coverage. |
| 10. Reach 100 residents *(uses Guided `starter` threshold)* | Grow to 100 residents and unlock your first milestone | `milestoneReached` | `[data-testid="hud-population"]` | Zone a few more homes along your roads and keep 2x speed running until population reaches 100. |

*Adaptation count*: 1 minor step adaptation (Step 8 specifies Park rather than Clinic because `clinic` is `town`-tier at 2,000 pop while `small_park` is early-tier) + Guided-start `starter` first-milestone threshold (100 pop). Fewer than 3 steps changed -> proceeding without blocking review.

### Baseline Screenshots (Step T0)
- `docs/shots/tut-t0-title-1440x900.png`, `docs/shots/tut-t0-title-1024x768.png`, `docs/shots/tut-t0-title-390x844.png`
- `docs/shots/tut-t0-play-1440x900.png`, `docs/shots/tut-t0-play-1024x768.png`, `docs/shots/tut-t0-play-390x844.png`
- Console errors on baseline reload: `0`.

### Step T1 Visual QA Scores (out of 16)
- **Clarity of instruction**: `2/2` | **Visibility of the highlight**: `2/2` | **Placement of coach mark / notices**: `2/2` | **Pacing**: `2/2` | **UI consistency**: `2/2` | **Mobile fit**: `1/2` | **Motion polish**: `2/2` | **Accessibility**: `2/2` — **Total: `15/16`**
- **Critique (3 lines)**:
  - Title Start style cards (`Guided start` default with inline `Recommended` label vs `Free play`), `$90,000` starter budget, flat meadow + starter road stub, and progressive dock locks work cleanly across `1440x900`, `1024x768`, and `390x844` with zero console errors or horizontal scroll.
  - Caught and fixed two layout overlaps during Visual QA: desktop `1440x900` notice banners touching the top-right treasury cluster, and `1024x768` centered build dock overlapping the bottom-right Undo/Redo buttons.
  - Minor mobile fit note (`1/2`): on `390x844`, triggering a locked dock toast scrolls the horizontal dock strip right toward `Parks` and places the two-line notice close to the top-right `Views` circle.

---

## Plan Checklist
- [x] **Step T0**: Discover and Plan (events, selectors, unlocks, save format, baseline screenshots, adapted script table)
- [x] **Step T1**: Events, Start Flow, Starter Map & Progressive Unlock
- [ ] **Step T2**: Tutorial Engine and Overlay
- [ ] **Step T3**: The Guided Script ("Mayor's first day")
- [ ] **Step T4**: Goals and Early Rewards
- [ ] **Step T5**: Contextual Hints and "Why can't I build here"
- [ ] **Step T6**: Controls and First-Run Help
- [ ] **Step T7**: Playtest Tools and Finish

---

## Decisions & Notes
- `.git` directory is absent in this sandbox container snapshot; changes are kept small and focused by step, and no remotes exist.
- All new player-facing strings live in `src/game/strings.ts` for future localization.
- Free Play remains 100% unchanged; Guided Start isolates its starter plateau/entry road, generous treasury (`$90,000`), early-milestone threshold (`100` pop), and progressive dock unlocks behind `sim.starter` and `tutorialState`.
- `src/game/modelManager.ts` uses `import.meta.env?.BASE_URL ?? '/'` so Node `tsx --test` unit tests run cleanly alongside Vite builds.
- `tiny_metropolis_save_v4` saves remain loadable under `SAVE_VERSION = 5`, decoding with `tutorialState: { status: 'completed', startMode: 'free' }` and `starter: false`.

---

## Depth Gameplay Tracking (Steps D0–D8)

### Systems Status Table
| System | Status | Existing Foundation | Gap / Planned Work |
| --- | --- | --- | --- |
| **Fixed-Tick Sim + Interpolation** | `partial` | `stepSimulation` runs 4Hz (`0.25s`) in `sim.ts`, while `TrafficSimulation.step()` runs inside variable RAF `tick()` | **D1**: Run traffic/entities on fixed 4Hz ticks (`SIM_FIXED_DT`) and lerp/slerp `prev -> curr` in `TrafficRenderer.sync` |
| **Typed-Array Entity Pools & Spatial Hash** | `missing` | Vehicles/peds/ships live in dynamic JS object arrays (`splice`, `filter`), citizens are integer `residents` per building | **D1**: Add `entityPools.ts` (`SpatialHash2D`, `CitizenPool` 3,000, `VehiclePool` 600, `PedestrianPool` 150, `ServiceRequestPool`) |
| **Road Graph & A* Routing** | `partial` | 2-layer `buildRoadGraph`, `MinHeap` A*, `TrafficRouter` with `invalidateNearCells` & `<=18` req / `<4ms` cap | **D1**: Skip full rebuild on `driveSide`-only updates, measure `routingMs` in profiler, integrate into fixed tick |
| **Tick Profiler (`?dev=1`)** | `partial` | `?dev=1` shows `simTickMs`, FPS, draws, tris, vehicle/ped counts | **D1**: Add per-system breakdown (`fieldsMs`, `utilitiesMs`, `economyMs`, `routingMs`, `trafficMoveMs`, `entitiesMs`, `spawnsMs`) |
| **Event Bus (Depth Events)** | `partial` | `GameEventBus` in `events.ts` with 12 onboarding events | **D1**: Add typed `service`, `citizen`, `traffic`, and `transit` events |
| **Automated Simulation Bot (`?selftest=sim`)** | `missing` | Only `?bench=1` and Node unit tests exist | **D1**: Add deterministic `?selftest=sim` (seeded city, 20 simulated minutes at 4x, checks errors/stuck/overlap/road/heap/requests) |
| **Service Vehicles & Dispatch** | `missing` | Radial fields (`fire`, `police`, `clinic`, `garbage`) cover buildings without physical service agents | **D2**: Real dispatchable fire trucks, ambulances, police cruisers, garbage trucks driving to requests & returning |
| **Individual Citizens & Stories** | `missing` | Aggregate `residents` count per building | **D3**: Named/aged citizen profiles backed by 3,000-slot pool, daily routines, memories/inspector stories |
| **Traffic Response & Bottlenecks** | `partial` | Edge congestion slows vehicles and feeds `commutePenalty` & `traffic` overlay | **D4**: Intersection yielding, congestion propagation, clear bottleneck callouts & player fix feedback |
| **Bus Lines & Transit Stops** | `partial` | `bus_depot` / `metro_station` emit radial `transit` field; random `bus` vehicles roam | **D5**: Named/colored bus routes, visible stop pins, boarding riders, ridership metrics |
| **Town Talk Feed** | `missing` | Referenced only by `data-testid="town-talk-card"` stub note | **D6**: Live ambient citizen/civic feed reacting to city events, problems, milestones, and services |
| **Districts & Policies** | `partial` | Citywide `CityPolicies` (6 toggles) exist in Economy modal | **D7**: Paintable named districts with local policy overrides & district stats |
| **Save Compatibility** | `partial` | `SAVE_VERSION = 5` with `v4` migration | **D1**: Bump `SAVE_VERSION = 6` (`simTickCounter`, `nextCitizenId`), migrate `v4` and `v5` cleanly |

### Caps & Performance Budgets
- **Caps**: `3,000` individually simulated citizens (excess aggregated by building), `600` vehicles (`MAX_VEHICLES`), `150` pedestrians (`MAX_PEDESTRIANS`), `2,500` buildings (`MAX_BUILDINGS`), `42` ships (`MAX_SHIPS`).
- **Simulation Budget**: `4` ticks/sec (`SIM_FIXED_DT = 0.25s`), time-sliced `< ~4ms` per tick.
- **Frame Rate Budget**: Desktop `60fps`, Phone `30fps` minimum; regression guard (`?bench=1` median FPS drop `<= 5%`).

### Step D0 Architectural Compatibility Check
- Zero core-world-model rewrites required: all Depth systems (`D2` service dispatch, `D3` citizens, `D4` traffic response, `D5` bus lines, `D6` Town talk, `D7` districts) extend `CityWorldData`, `TrafficSimulation`, `CityFieldState`, `GameEventBus`, and `CityUI` cleanly.

### Benchmarks (`?bench=1`, `1280x720`, Software WebGL / SwiftShader)
| Step | Median FPS | p95 Frame ms | Sim Tick ms | Render Submit ms | UI ms | Buildings | Active Vehicles | JS Heap MB | `simChecksum` |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **Pre-D1 Baseline** | `122` | `9450.2` | `0.04` | `860.67` | `0.29` | `1000` | `22` | `77.6` | `0xc76fd893` |

---

## Exact Next Action
Implement **Step D1** (Simulation foundations: typed-array pools, spatial hash, fixed-tick traffic + render interpolation, tick profiler in `?dev=1`, depth events, `?selftest=sim`, save v6 migration) and verify `?bench=1`, `?selftest=sim`, and `docs/shots/depth-d1-*.png` before stopping.

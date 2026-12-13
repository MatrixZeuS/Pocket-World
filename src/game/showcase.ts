import { BuildingRecord, createBuildingDefaults } from './buildings';
import { createCityFieldState, markRoadNetworkDirty } from './cityModel';
import {
  BUILD_SPAWN_DURATION_SEC,
  GRID_SIZE,
  MAX_HEIGHT,
  MAX_TREES,
  MIN_HEIGHT,
  STARTING_TREASURY,
} from './constants';
import { FACILITY_DEFS, FacilityRecord, FacilityType } from './facilities';
import {
  ROAD_NONE,
  RoadToolMode,
  applyFlyoverPlan,
  applyRoadPlan,
  applySeaLanePlan,
  computeRoadLineCells,
  planFlyoverStroke,
  planRoadStroke,
  planSeaLaneStroke,
} from './roads';
import { CityWorldData, createNewCityWorld } from './save';
import { recomputeCitySimulationNow } from './sim';
import {
  cellIndex,
  fbm2D,
  hashSeedString,
  isValidCell,
  isWaterCell,
  removeTreesAtCells,
  softFlattenCell,
} from './terrain';
import {
  ZONE_COM_HIGH,
  ZONE_COM_LOW,
  ZONE_IND,
  ZONE_IND_HIGH,
  ZONE_RES_HIGH,
  ZONE_RES_LOW,
} from './zones';

function findFacingRoadYaw(roads: Uint8Array, gx: number, gz: number, footprint: 1 | 2): number {
  const checks: Array<{ dx: number; dz: number; yaw: number }> = [
    { dx: 0, dz: footprint, yaw: 0 }, // road south (+Z)
    { dx: footprint, dz: 0, yaw: Math.PI * 0.5 }, // road east (+X)
    { dx: 0, dz: -1, yaw: Math.PI }, // road north (-Z)
    { dx: -1, dz: 0, yaw: -Math.PI * 0.5 }, // road west (-X)
  ];
  for (const c of checks) {
    const nx = gx + c.dx;
    const nz = gz + c.dz;
    if (isValidCell(nx, nz) && roads[cellIndex(nx, nz)] !== ROAD_NONE) {
      return c.yaw;
    }
  }
  return 0;
}

function sculptShowcaseTerrain(world: CityWorldData): void {
  const { terrain } = world;
  const seedInt = hashSeedString(terrain.seed);

  for (let gz = 0; gz < GRID_SIZE; gz++) {
    for (let gx = 0; gx < GRID_SIZE; gx++) {
      const nLow = fbm2D(gx * 0.036, gz * 0.036, seedInt, 4);
      const nMountain = fbm2D(gx * 0.075 + 21.3, gz * 0.075 - 11.4, seedInt + 17, 4);
      const nDetail = fbm2D(gx * 0.14 + 13.7, gz * 0.14 - 8.2, seedInt + 41, 2);

      // Dramatic alpine peaks across the northern rim (gz < 28) & gentle flanking foothills
      let mountainBoost = 0;
      if (gz < 32) {
        const northT = Math.max(0, (32 - gz) / 32);
        const ridgeWeight = northT * northT;
        const crest = Math.max(0, 1 - Math.abs(nMountain - 0.52) * 3.1);
        mountainBoost = ridgeWeight * (5.5 + crest * 8.2 + nLow * 3.4);
      }

      const westSlope = gx < 18 ? ((18 - gx) / 18) ** 2 * (3.2 + nMountain * 3.8) : 0;
      const eastSlope = gx > 110 ? ((gx - 110) / 18) ** 2 * (3.0 + nMountain * 3.5) : 0;

      let h =
        0.52 +
        (nLow - 0.45) * 0.55 +
        (nDetail - 0.5) * 0.12 +
        mountainBoost +
        westSlope +
        eastSlope;

      // Scenic winding river flowing east-west across the central valley (gz ~ 64..68)
      const riverCenter = 65.5 + Math.sin(gx * 0.055 + 0.3) * 2.1;
      const distRiver = Math.abs(gz - riverCenter);
      const riverHalf = 2.0;
      const riverBank = 3.6;
      if (distRiver < riverHalf + riverBank && gz < 92) {
        const bankT = Math.max(0, Math.min(1, (distRiver - riverHalf) / riverBank));
        const smooth = bankT * bankT * (3 - 2 * bankT);
        const bed = -1.05;
        h = bed + (Math.max(h, 0.38) - bed) * smooth;
      }

      // Broad navigable southern coastal bay (gz >= 94) with deep shipping channel
      if (gz >= 90) {
        const bayCurve = 95 + Math.sin(gx * 0.055 + 1.1) * 2.4;
        const bayT = Math.max(0, Math.min(1, (gz - (bayCurve - 4.0)) / 7.0));
        const smoothBay = bayT * bayT * (3 - 2 * bayT);
        const bayBed = -1.85 - nLow * 0.65;
        h = h + (bayBed - h) * smoothBay;
      }

      terrain.heights[cellIndex(gx, gz)] = Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, h));
    }
  }

  // Prune any pre-scattered trees that landed in water or high alpine snow
  const pruneCells: Array<{ gx: number; gz: number }> = [];
  for (let gz = 0; gz < GRID_SIZE; gz++) {
    for (let gx = 0; gx < GRID_SIZE; gx++) {
      const h = terrain.heights[cellIndex(gx, gz)];
      if (isWaterCell(terrain.heights, gx, gz) || h > 6.6) {
        pruneCells.push({ gx, gz });
      }
    }
  }
  removeTreesAtCells(terrain, pruneCells);
}

/**
 * Generates a deterministic, showcase-ready 128x128 3D city diorama for the Home Screen
 * featuring snow-capped northern mountains, river bridges, an elevated downtown flyover,
 * coastal harbors with navigable sea lanes & offshore wind, civic landmarks, and live traffic.
 * Never persisted to user save storage.
 */
export function createShowcaseCityWorld(): CityWorldData {
  const world = createNewCityWorld('harbor-204', 'relaxed', false);
  sculptShowcaseTerrain(world);

  const layRoadLine = (
    ax: number,
    az: number,
    bx: number,
    bz: number,
    mode: RoadToolMode
  ) => {
    const line = computeRoadLineCells(ax, az, bx, bz, 'l_shaped');
    const plan = planRoadStroke(
      world.terrain.heights,
      world.roads,
      world.zones,
      line,
      mode,
      STARTING_TREASURY,
      true
    );
    applyRoadPlan(world.terrain, world.roads, world.zones, plan);
  };

  // Main N-S Highway/Avenue Spine + Bridges across the River + Coastal Boulevard
  layRoadLine(64, 38, 64, 88, 'avenue');
  layRoadLine(44, 48, 84, 48, 'avenue');
  layRoadLine(44, 57, 84, 57, 'avenue');
  layRoadLine(44, 88, 84, 88, 'avenue');

  // Downtown North Bank Grid (gz: 42..57, gx: 44..84)
  layRoadLine(44, 42, 80, 42, 'street');
  layRoadLine(48, 42, 48, 57, 'street');
  layRoadLine(53, 42, 53, 57, 'street');
  layRoadLine(59, 42, 59, 57, 'street');
  layRoadLine(70, 42, 70, 57, 'street');
  layRoadLine(76, 42, 76, 57, 'street');
  layRoadLine(80, 42, 80, 88, 'street'); // East bridge across river to waterfront

  // Northern Foothill Utility Spur
  layRoadLine(48, 35, 76, 35, 'street');
  layRoadLine(64, 35, 64, 38, 'street');

  // South Bank Suburban & Coastal Harbor Road Network (gz: 73..88)
  layRoadLine(44, 73, 80, 73, 'street');
  layRoadLine(44, 79, 80, 79, 'street');
  layRoadLine(44, 84, 80, 84, 'street');
  layRoadLine(44, 73, 44, 88, 'street');
  layRoadLine(50, 73, 50, 88, 'street');
  layRoadLine(57, 73, 57, 88, 'street');
  layRoadLine(71, 73, 71, 88, 'street');

  // Elevated Downtown Flyover Expressway crossing over Downtown Boulevard & connecting to River Approach
  const flyLine = computeRoadLineCells(44, 52, 84, 52, 'l_shaped');
  const flyPlan = planFlyoverStroke(
    world.terrain.heights,
    world.flyovers,
    flyLine,
    STARTING_TREASURY,
    true
  );
  applyFlyoverPlan(world.terrain, world.roads, world.flyovers, flyPlan);

  // Navigable Coastal Sea Lanes in Southern Bay (gz ~ 102..116)
  const laySeaLane = (ax: number, az: number, bx: number, bz: number) => {
    const line = computeRoadLineCells(ax, az, bx, bz, 'l_shaped');
    const plan = planSeaLaneStroke(
      world.terrain.heights,
      world.seaLanes,
      line,
      STARTING_TREASURY,
      true
    );
    applySeaLanePlan(world.seaLanes, plan);
  };
  laySeaLane(24, 108, 104, 108);
  laySeaLane(52, 98, 52, 108);
  laySeaLane(74, 98, 74, 108);

  // Place Scenic Landmarks, Utilities, Transit & Maritime Facilities
  const occupied = new Set<number>();
  const markOccupied = (gx: number, gz: number, footprint: 1 | 2) => {
    const cells: Array<{ gx: number; gz: number }> = [];
    for (let dz = 0; dz < footprint; dz++) {
      for (let dx = 0; dx < footprint; dx++) {
        const cx = gx + dx;
        const cz = gz + dz;
        occupied.add(cellIndex(cx, cz));
        cells.push({ gx: cx, gz: cz });
        if (!isWaterCell(world.terrain.heights, cx, cz)) {
          softFlattenCell(world.terrain.heights, cx, cz, 0.45);
        }
      }
    }
    removeTreesAtCells(world.terrain, cells);
  };

  const addFacility = (type: FacilityType, gx: number, gz: number) => {
    const def = FACILITY_DEFS[type];
    if (!isValidCell(gx, gz) || !isValidCell(gx + def.footprint - 1, gz + def.footprint - 1)) {
      return;
    }
    markOccupied(gx, gz, def.footprint);
    const yaw = findFacingRoadYaw(world.roads, gx, gz, def.footprint);
    const rec: FacilityRecord = {
      id: world.nextFacilityId++,
      type,
      gx,
      gz,
      footprint: def.footprint,
      yaw,
      active: true,
    };
    world.facilities.push(rec);
  };

  // Civic Centerpieces & New Landmarks
  addFacility('city_hall', 60, 49);
  addFacility('large_park', 65, 49);
  addFacility('botanical_plaza', 60, 54);
  addFacility('observation_tower', 65, 54);
  addFacility('university', 49, 43);
  addFacility('stadium', 71, 43);
  addFacility('hospital', 49, 49);
  addFacility('police_station', 55, 49);
  addFacility('fire_station', 71, 49);
  addFacility('bus_depot', 58, 74);
  addFacility('metro_station', 66, 58);

  // Foothill Clean Power & Water Utilities (touching utility road at gz = 35)
  addFacility('wind_turbine', 48, 34);
  addFacility('wind_turbine', 52, 34);
  addFacility('wind_turbine', 56, 34);
  addFacility('wind_turbine', 72, 34);
  addFacility('wind_turbine', 76, 34);
  addFacility('geothermal_plant', 60, 33);
  addFacility('solar_farm', 49, 36);
  addFacility('solar_farm', 53, 36);
  addFacility('solar_farm', 68, 36);
  addFacility('solar_farm', 72, 36);
  addFacility('water_tower', 56, 36);
  addFacility('water_treatment', 60, 36);
  addFacility('water_tower', 65, 36);
  addFacility('water_tower', 76, 36);
  addFacility('recycling_center', 81, 49);

  // Offshore Wind Farm in Southern Bay
  addFacility('offshore_wind', 34, 102);
  addFacility('offshore_wind', 38, 104);
  addFacility('offshore_wind', 90, 102);
  addFacility('offshore_wind', 94, 104);

  // Coastal Cargo Harbor & Cruise Port along Bay Shoreline
  for (let gz = 89; gz <= 97; gz++) {
    if (!isWaterCell(world.terrain.heights, 52, gz) && isWaterCell(world.terrain.heights, 52, gz + 2)) {
      addFacility('cargo_harbor', 51, gz);
      break;
    }
  }
  for (let gz = 89; gz <= 97; gz++) {
    if (!isWaterCell(world.terrain.heights, 74, gz) && isWaterCell(world.terrain.heights, 74, gz + 2)) {
      addFacility('cruise_port', 73, gz);
      break;
    }
  }

  // Riverbank water pump adjacent to the Avenue Bridge (gx = 64)
  for (let gz = 66; gz <= 71; gz++) {
    let placed = false;
    for (const gx of [62, 66, 61, 67]) {
      const idx = cellIndex(gx, gz);
      if (isWaterCell(world.terrain.heights, gx, gz) || world.roads[idx] !== ROAD_NONE) continue;
      if (isWaterCell(world.terrain.heights, gx, gz - 1) || isWaterCell(world.terrain.heights, gx, gz + 1)) {
        addFacility('water_pump', gx, gz);
        placed = true;
        break;
      }
    }
    if (placed) break;
  }

  // South-bank neighborhood park, library, and high school
  addFacility('small_park', 61, 75);
  addFacility('library', 66, 75);
  addFacility('high_school', 72, 74);

  // Waterfront parks flanking the main river bridges
  for (const [px, pz] of [[56, 59], [60, 59], [68, 59], [73, 59], [58, 70], [67, 70]] as Array<[number, number]>) {
    const idx = cellIndex(px, pz);
    if (!isWaterCell(world.terrain.heights, px, pz) && world.roads[idx] === ROAD_NONE && world.flyovers[idx] === 0 && !occupied.has(idx)) {
      addFacility('small_park', px, pz);
    }
  }

  const spawnBuilding = (
    zoneCode: number,
    level: 1 | 2 | 3,
    gx: number,
    gz: number,
    footprint: 1 | 2,
    variant: number
  ) => {
    for (let dz = 0; dz < footprint; dz++) {
      for (let dx = 0; dx < footprint; dx++) {
        const cx = gx + dx;
        const cz = gz + dz;
        if (!isValidCell(cx, cz)) return;
        const idx = cellIndex(cx, cz);
        if (
          world.roads[idx] !== ROAD_NONE ||
          world.flyovers[idx] !== 0 ||
          occupied.has(idx) ||
          isWaterCell(world.terrain.heights, cx, cz)
        ) {
          return;
        }
      }
    }
    const clearCells: Array<{ gx: number; gz: number }> = [];
    for (let dz = 0; dz < footprint; dz++) {
      for (let dx = 0; dx < footprint; dx++) {
        const cx = gx + dx;
        const cz = gz + dz;
        const idx = cellIndex(cx, cz);
        occupied.add(idx);
        world.zones[idx] = zoneCode;
        softFlattenCell(world.terrain.heights, cx, cz, 0.35);
        clearCells.push({ gx: cx, gz: cz });
      }
    }
    removeTreesAtCells(world.terrain, clearCells);
    const yaw = findFacingRoadYaw(world.roads, gx, gz, footprint);
    const defs = createBuildingDefaults();
    const rec: BuildingRecord = {
      id: world.nextBuildingId++,
      zoneCode,
      level,
      gx,
      gz,
      footprint,
      yaw,
      spawnElapsed: BUILD_SPAWN_DURATION_SEC,
      colorVariant: ((variant % 4) + 4) % 4,
      ...defs,
      residents:
        zoneCode === ZONE_RES_LOW
          ? level * 6
          : zoneCode === ZONE_RES_HIGH
            ? level * 28
            : 0,
      jobs:
        zoneCode === ZONE_COM_LOW
          ? level * 8
          : zoneCode === ZONE_COM_HIGH
            ? level * 26
            : zoneCode === ZONE_IND || zoneCode === ZONE_IND_HIGH
              ? level * 16
              : 0,
    };
    world.buildings.push(rec);
  };

  // South Bank Suburban Houses & Coastal Cottages
  const suburbanRows: Array<{ gx: number; gz: number; lvl: 1 | 2 | 3; v: number; z: number }> = [
    { gx: 45, gz: 74, lvl: 1, v: 0, z: ZONE_RES_LOW },
    { gx: 46, gz: 74, lvl: 2, v: 1, z: ZONE_RES_LOW },
    { gx: 47, gz: 74, lvl: 2, v: 2, z: ZONE_RES_LOW },
    { gx: 48, gz: 74, lvl: 3, v: 0, z: ZONE_RES_LOW },
    { gx: 51, gz: 74, lvl: 1, v: 1, z: ZONE_RES_LOW },
    { gx: 52, gz: 74, lvl: 2, v: 3, z: ZONE_RES_LOW },
    { gx: 53, gz: 74, lvl: 3, v: 1, z: ZONE_RES_LOW },
    { gx: 54, gz: 74, lvl: 2, v: 0, z: ZONE_COM_LOW },
    { gx: 55, gz: 74, lvl: 2, v: 1, z: ZONE_COM_LOW },
    { gx: 45, gz: 78, lvl: 2, v: 0, z: ZONE_RES_LOW },
    { gx: 46, gz: 78, lvl: 3, v: 1, z: ZONE_RES_LOW },
    { gx: 47, gz: 78, lvl: 1, v: 2, z: ZONE_RES_LOW },
    { gx: 48, gz: 78, lvl: 2, v: 3, z: ZONE_RES_LOW },
    { gx: 51, gz: 78, lvl: 3, v: 0, z: ZONE_RES_LOW },
    { gx: 52, gz: 78, lvl: 2, v: 1, z: ZONE_RES_LOW },
    { gx: 53, gz: 78, lvl: 1, v: 0, z: ZONE_RES_LOW },
    { gx: 54, gz: 78, lvl: 2, v: 2, z: ZONE_RES_LOW },
    { gx: 55, gz: 78, lvl: 3, v: 1, z: ZONE_RES_LOW },
    { gx: 58, gz: 78, lvl: 2, v: 0, z: ZONE_RES_LOW },
    { gx: 59, gz: 78, lvl: 3, v: 1, z: ZONE_RES_LOW },
    { gx: 60, gz: 78, lvl: 2, v: 2, z: ZONE_COM_LOW },
    { gx: 66, gz: 78, lvl: 2, v: 1, z: ZONE_COM_LOW },
    { gx: 67, gz: 78, lvl: 3, v: 0, z: ZONE_RES_LOW },
    { gx: 68, gz: 78, lvl: 2, v: 1, z: ZONE_RES_LOW },
    { gx: 69, gz: 78, lvl: 1, v: 0, z: ZONE_RES_LOW },
    { gx: 72, gz: 78, lvl: 2, v: 1, z: ZONE_RES_LOW },
    { gx: 73, gz: 78, lvl: 3, v: 0, z: ZONE_RES_LOW },
    { gx: 74, gz: 78, lvl: 2, v: 2, z: ZONE_RES_LOW },
    { gx: 75, gz: 78, lvl: 1, v: 1, z: ZONE_RES_LOW },
    { gx: 76, gz: 78, lvl: 2, v: 0, z: ZONE_RES_LOW },
    { gx: 51, gz: 80, lvl: 2, v: 1, z: ZONE_RES_LOW },
    { gx: 52, gz: 80, lvl: 3, v: 0, z: ZONE_RES_LOW },
    { gx: 53, gz: 80, lvl: 2, v: 2, z: ZONE_RES_LOW },
    { gx: 59, gz: 80, lvl: 3, v: 1, z: ZONE_RES_LOW },
    { gx: 61, gz: 80, lvl: 2, v: 0, z: ZONE_RES_LOW },
    { gx: 67, gz: 80, lvl: 1, v: 1, z: ZONE_RES_LOW },
    { gx: 69, gz: 80, lvl: 2, v: 0, z: ZONE_RES_LOW },
    { gx: 73, gz: 80, lvl: 3, v: 1, z: ZONE_RES_LOW },
    { gx: 75, gz: 80, lvl: 2, v: 2, z: ZONE_RES_LOW },
  ];

  for (const h of suburbanRows) {
    spawnBuilding(h.z, h.lvl, h.gx, h.gz, 1, h.v);
  }

  // Downtown Skyline Towers & Mixed-Use Core (north bank)
  const downtownLots: Array<{ gx: number; gz: number; z: number; lvl: 1 | 2 | 3; fp: 1 | 2; v: number }> = [
    { gx: 54, gz: 43, z: ZONE_COM_HIGH, lvl: 3, fp: 2, v: 0 },
    { gx: 57, gz: 43, z: ZONE_COM_HIGH, lvl: 3, fp: 2, v: 1 },
    { gx: 60, gz: 43, z: ZONE_COM_HIGH, lvl: 3, fp: 2, v: 2 },
    { gx: 66, gz: 43, z: ZONE_RES_HIGH, lvl: 3, fp: 2, v: 0 },
    { gx: 68, gz: 43, z: ZONE_COM_HIGH, lvl: 2, fp: 2, v: 1 },
    { gx: 54, gz: 45, z: ZONE_RES_HIGH, lvl: 3, fp: 1, v: 0 },
    { gx: 55, gz: 45, z: ZONE_COM_HIGH, lvl: 2, fp: 1, v: 1 },
    { gx: 60, gz: 45, z: ZONE_RES_HIGH, lvl: 3, fp: 1, v: 2 },
    { gx: 61, gz: 45, z: ZONE_COM_HIGH, lvl: 3, fp: 1, v: 0 },
    { gx: 66, gz: 45, z: ZONE_COM_LOW, lvl: 3, fp: 1, v: 1 },
    { gx: 69, gz: 45, z: ZONE_RES_HIGH, lvl: 3, fp: 1, v: 0 },
    { gx: 71, gz: 45, z: ZONE_RES_HIGH, lvl: 2, fp: 1, v: 1 },
    { gx: 72, gz: 45, z: ZONE_COM_HIGH, lvl: 3, fp: 1, v: 2 },
    { gx: 54, gz: 49, z: ZONE_RES_HIGH, lvl: 3, fp: 2, v: 1 },
    { gx: 57, gz: 49, z: ZONE_COM_HIGH, lvl: 3, fp: 2, v: 0 },
    { gx: 74, gz: 49, z: ZONE_RES_HIGH, lvl: 3, fp: 2, v: 1 },
    { gx: 77, gz: 49, z: ZONE_COM_HIGH, lvl: 2, fp: 2, v: 0 },
    { gx: 55, gz: 54, z: ZONE_COM_LOW, lvl: 3, fp: 1, v: 0 },
    { gx: 56, gz: 56, z: ZONE_RES_HIGH, lvl: 3, fp: 1, v: 1 },
    { gx: 71, gz: 54, z: ZONE_RES_HIGH, lvl: 2, fp: 1, v: 0 },
    { gx: 72, gz: 54, z: ZONE_COM_HIGH, lvl: 3, fp: 1, v: 1 },
    // Eastside clean tech & maritime workshops
    { gx: 56, gz: 45, z: ZONE_COM_HIGH, lvl: 3, fp: 2, v: 1 },
    { gx: 58, gz: 45, z: ZONE_COM_HIGH, lvl: 2, fp: 1, v: 0 },
    { gx: 62, gz: 43, z: ZONE_COM_HIGH, lvl: 3, fp: 2, v: 1 },
    { gx: 62, gz: 45, z: ZONE_COM_HIGH, lvl: 3, fp: 2, v: 0 },
    { gx: 67, gz: 45, z: ZONE_COM_HIGH, lvl: 3, fp: 2, v: 1 },
    { gx: 77, gz: 54, z: ZONE_IND, lvl: 2, fp: 1, v: 0 },
    { gx: 78, gz: 54, z: ZONE_IND_HIGH, lvl: 3, fp: 1, v: 1 },
    { gx: 77, gz: 55, z: ZONE_IND_HIGH, lvl: 2, fp: 1, v: 0 },
    { gx: 78, gz: 55, z: ZONE_IND, lvl: 2, fp: 1, v: 1 },
  ];

  for (const b of downtownLots) {
    spawnBuilding(b.z, b.lvl, b.gx, b.gz, b.fp, b.v);
  }

  // Enrich green riverbanks (gz: 58..72) with crisp pine & broadleaf trees between bridges and parks
  for (let gz = 58; gz <= 72 && world.terrain.trees.length < MAX_TREES; gz++) {
    for (let gx = 36; gx <= 90 && world.terrain.trees.length < MAX_TREES; gx++) {
      const idx = cellIndex(gx, gz);
      if (
        world.terrain.treeGrid[idx] !== 0 ||
        world.roads[idx] !== ROAD_NONE ||
        world.flyovers[idx] !== 0 ||
        occupied.has(idx) ||
        isWaterCell(world.terrain.heights, gx, gz)
      ) {
        continue;
      }
      const h = world.terrain.heights[idx];
      if (h < 0.18 || h > 2.2) continue;
      const hash = ((gx * 73856093) ^ (gz * 19349663)) >>> 0;
      if ((hash % 100) < 38) {
        world.terrain.treeGrid[idx] = 1;
        world.terrain.trees.push({
          gx,
          gz,
          species: (hash % 5) === 0 ? 'broad' : 'pine',
          offsetX: (((hash >> 4) % 100) / 100 - 0.5) * 0.44,
          offsetZ: (((hash >> 11) % 100) / 100 - 0.5) * 0.44,
          scale: 0.82 + (((hash >> 17) % 100) / 100) * 0.48,
          yaw: (((hash >> 23) % 100) / 100) * Math.PI * 2,
          tint: ((hash >> 3) % 100) / 100,
        });
      }
    }
  }

  // Morning golden daylight for crisp mountain & skyline shadows and water shimmer
  world.sim.dayTime = 0.39;
  world.sim.speed = 1;
  world.sim.unlockedMilestones = ['hamlet', 'village', 'town', 'city', 'metropolis'];
  world.sim.year = 3;
  world.sim.month = 6;
  world.sim.day = 2;

  const fields = createCityFieldState();
  markRoadNetworkDirty(fields);
  recomputeCitySimulationNow(world.sim, world, fields);

  return world;
}

/**
 * Generates a deterministic large benchmark city (~1,000 buildings, ~600+ trees,
 * river, roads, bridges, parks, and 300+ vehicle capacity) for ?bench=1.
 */
export function createBenchCityWorld(): CityWorldData {
  const world = createShowcaseCityWorld();

  const layRoadLine = (
    ax: number,
    az: number,
    bx: number,
    bz: number,
    mode: RoadToolMode
  ) => {
    const line = computeRoadLineCells(ax, az, bx, bz, 'l_shaped');
    const plan = planRoadStroke(
      world.terrain.heights,
      world.roads,
      world.zones,
      line,
      mode,
      STARTING_TREASURY,
      true
    );
    applyRoadPlan(world.terrain, world.roads, world.zones, plan);
  };

  // Expand street grid across north & south banks (gx: 24..104)
  for (const gz of [39, 45, 51, 55, 71, 76, 82, 86]) {
    layRoadLine(24, gz, 104, gz, 'street');
  }
  for (const gx of [24, 29, 34, 39, 86, 92, 98, 104]) {
    layRoadLine(gx, 39, gx, 57, 'street');
    layRoadLine(gx, 71, gx, 88, 'street');
  }

  const occupied = new Set<number>();
  for (const f of world.facilities) {
    for (let dz = 0; dz < f.footprint; dz++) {
      for (let dx = 0; dx < f.footprint; dx++) {
        occupied.add(cellIndex(f.gx + dx, f.gz + dz));
      }
    }
  }
  for (const b of world.buildings) {
    for (let dz = 0; dz < b.footprint; dz++) {
      for (let dx = 0; dx < b.footprint; dx++) {
        occupied.add(cellIndex(b.gx + dx, b.gz + dz));
      }
    }
  }

  const targetBuildings = 1000;
  const toRemoveTrees: Array<{ gx: number; gz: number }> = [];

  for (let gz = 38; gz <= 89 && world.buildings.length < targetBuildings; gz++) {
    for (let gx = 23; gx <= 105 && world.buildings.length < targetBuildings; gx++) {
      const idx = cellIndex(gx, gz);
      if (
        world.roads[idx] !== ROAD_NONE ||
        world.flyovers[idx] !== 0 ||
        occupied.has(idx) ||
        isWaterCell(world.terrain.heights, gx, gz)
      ) {
        continue;
      }
      const h = world.terrain.heights[idx];
      if (h <= 0.12 || h > 4.2) continue;

      // Require adjacent road within 2 cells
      let nearRoad = false;
      for (let dz = -2; dz <= 2 && !nearRoad; dz++) {
        for (let dx = -2; dx <= 2; dx++) {
          const nx = gx + dx;
          const nz = gz + dz;
          if (isValidCell(nx, nz) && world.roads[cellIndex(nx, nz)] !== ROAD_NONE) {
            nearRoad = true;
            break;
          }
        }
      }
      if (!nearRoad) continue;

      const hash = ((gx * 73856093) ^ (gz * 19349663) ^ 0x9e3779b9) >>> 0;
      const isNorth = gz < 62;
      const zoneCode = isNorth
        ? hash % 5 === 0
          ? ZONE_COM_HIGH
          : hash % 3 === 0
            ? ZONE_RES_HIGH
            : ZONE_COM_LOW
        : hash % 7 === 0
          ? ZONE_IND
          : ZONE_RES_LOW;
      const level = ((hash >> 3) % 3) + 1 as 1 | 2 | 3;

      world.zones[idx] = zoneCode;
      occupied.add(idx);
      toRemoveTrees.push({ gx, gz });

      const rec: BuildingRecord = {
        id: world.nextBuildingId++,
        zoneCode,
        level,
        gx,
        gz,
        footprint: 1,
        yaw: findFacingRoadYaw(world.roads, gx, gz, 1),
        spawnElapsed: BUILD_SPAWN_DURATION_SEC,
        colorVariant: (hash >> 7) % 4,
        ...createBuildingDefaults(),
      };
      world.buildings.push(rec);
    }
  }

  removeTreesAtCells(world.terrain, toRemoveTrees);

  const fields = createCityFieldState();
  markRoadNetworkDirty(fields);
  recomputeCitySimulationNow(world.sim, world, fields);

  return world;
}

/**
 * Deterministic 32-bit FNV-1a checksum of key simulation state.
 */
export function computeSimulationChecksum(world: CityWorldData): string {
  let h = 2166136261 >>> 0;
  const mix = (n: number) => {
    h ^= n >>> 0;
    h = Math.imul(h, 16777619) >>> 0;
  };
  mix(Math.round(world.sim.population));
  mix(Math.round(world.treasury));
  mix(world.buildings.length);
  mix(world.facilities.length);
  mix(world.sim.year);
  mix(world.sim.month);
  mix(world.sim.day);
  for (let i = 0; i < world.buildings.length; i++) {
    const b = world.buildings[i];
    mix((b.zoneCode << 4) | b.level);
  }
  return '0x' + h.toString(16).padStart(8, '0');
}

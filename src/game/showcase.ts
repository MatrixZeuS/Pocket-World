import { BuildingRecord, createBuildingDefaults } from './buildings';
import { createCityFieldState, markRoadNetworkDirty } from './cityModel';
import {
  BUILD_SPAWN_DURATION_SEC,
  GRID_SIZE,
  MAX_HEIGHT,
  MIN_HEIGHT,
  STARTING_TREASURY,
} from './constants';
import { FACILITY_DEFS, FacilityRecord, FacilityType } from './facilities';
import {
  ROAD_NONE,
  RoadToolMode,
  applyRoadPlan,
  computeRoadLineCells,
  planRoadStroke,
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
      const nLow = fbm2D(gx * 0.052, gz * 0.052, seedInt, 4);
      const nDetail = fbm2D(gx * 0.14 + 13.7, gz * 0.14 - 8.2, seedInt + 41, 2);

      // Gentle rolling valley with slightly elevated scenic north ridge & flat urban terraces
      const ridgeBoost = gz < 17 ? (17 - gz) * 0.11 : 0;
      const outerFade = Math.max(
        0,
        Math.hypot(gx - 32, gz - 32) / 32 - 0.55
      ) * 1.1;

      let h =
        0.48 +
        (nLow - 0.45) * 0.65 +
        (nDetail - 0.5) * 0.14 +
        ridgeBoost +
        outerFade;

      // Scenic river flowing east-west near the middle of the valley (gz ~ 32..36)
      const riverCenter = 33.5 + Math.sin(gx * 0.095 + 0.4) * 1.35;
      const distRiver = Math.abs(gz - riverCenter);
      const riverHalf = 1.65;
      const riverBank = 3.2;
      if (distRiver < riverHalf + riverBank) {
        const bankT = Math.max(0, Math.min(1, (distRiver - riverHalf) / riverBank));
        const smooth = bankT * bankT * (3 - 2 * bankT);
        const bed = -0.92;
        h = bed + (Math.max(h, 0.36) - bed) * smooth;
      }

      // Small serene harbor cove / lake in southwest corner
      const lDist = Math.hypot((gx - 12) / 4.4, (gz - 46) / 3.8);
      if (lDist < 1.45) {
        const lt = Math.max(0, Math.min(1, (lDist - 0.72) / 0.73));
        const smoothL = lt * lt * (3 - 2 * lt);
        h = Math.min(h, -1.15 + (Math.max(h, 0.35) - -1.15) * smoothL);
      }

      terrain.heights[cellIndex(gx, gz)] = Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, h));
    }
  }

  // Prune any pre-scattered trees that landed in water
  const waterCells: Array<{ gx: number; gz: number }> = [];
  for (let gz = 0; gz < GRID_SIZE; gz++) {
    for (let gx = 0; gx < GRID_SIZE; gx++) {
      if (isWaterCell(terrain.heights, gx, gz)) {
        waterCells.push({ gx, gz });
      }
    }
  }
  removeTreesAtCells(terrain, waterCells);
}

/**
 * Generates a deterministic, showcase-ready 3D city diorama for the Home Screen
 * showcasing bridges over the river, upgraded suburban houses, downtown towers,
 * civic landmarks, wind turbines, and live traffic. Never persisted to user save storage.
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

  // Main N-S Avenue + River Bridge + Downtown East-West Boulevard
  layRoadLine(32, 17, 32, 49, 'avenue');
  layRoadLine(20, 24, 48, 24, 'avenue');
  layRoadLine(20, 29, 46, 29, 'avenue');

  // Secondary Street Bridge & Loop
  layRoadLine(44, 20, 44, 46, 'street');
  layRoadLine(20, 19, 46, 19, 'street');
  layRoadLine(24, 19, 24, 29, 'street');
  layRoadLine(28, 19, 28, 29, 'street');
  layRoadLine(36, 19, 36, 29, 'street');
  layRoadLine(40, 19, 40, 29, 'street');
  layRoadLine(48, 24, 48, 29, 'street');

  // North Ridge Utility Road
  layRoadLine(20, 14, 44, 14, 'street');
  layRoadLine(32, 14, 32, 17, 'street');

  // South Bank Suburban Street Grid (riverfront cottages & townhouses)
  layRoadLine(21, 39, 46, 39, 'street');
  layRoadLine(21, 44, 46, 44, 'street');
  layRoadLine(24, 49, 44, 49, 'street');
  layRoadLine(21, 39, 21, 46, 'street');
  layRoadLine(26, 39, 26, 49, 'street');
  layRoadLine(37, 39, 37, 49, 'street');

  // Place Scenic Landmarks, Utilities & Services
  const occupied = new Set<number>();
  const markOccupied = (gx: number, gz: number, footprint: 1 | 2) => {
    const cells: Array<{ gx: number; gz: number }> = [];
    for (let dz = 0; dz < footprint; dz++) {
      for (let dx = 0; dx < footprint; dx++) {
        const cx = gx + dx;
        const cz = gz + dz;
        occupied.add(cellIndex(cx, cz));
        cells.push({ gx: cx, gz: cz });
        softFlattenCell(world.terrain.heights, cx, cz, 0.45);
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

  // Landmarks & Civic Centerpieces (north bank waterfront & downtown)
  addFacility('city_hall', 29, 25);
  addFacility('large_park', 33, 25);
  addFacility('university', 21, 20);
  addFacility('stadium', 41, 20);
  addFacility('hospital', 21, 25);
  addFacility('police_station', 27, 25);
  addFacility('fire_station', 37, 25);

  // Clean Hillside Utilities (wind turbines, solar farms, water towers, riverbank pump)
  addFacility('wind_turbine', 21, 12);
  addFacility('wind_turbine', 24, 12);
  addFacility('wind_turbine', 27, 12);
  addFacility('wind_turbine', 30, 12);
  addFacility('wind_turbine', 34, 12);
  addFacility('wind_turbine', 38, 12);
  addFacility('wind_turbine', 41, 12);
  addFacility('solar_farm', 22, 15);
  addFacility('solar_farm', 25, 15);
  addFacility('solar_farm', 28, 15);
  addFacility('solar_farm', 36, 12);
  addFacility('solar_farm', 36, 15);
  addFacility('solar_farm', 39, 15);
  addFacility('solar_farm', 42, 15);
  addFacility('water_tower', 28, 12);
  addFacility('water_tower', 34, 15);
  addFacility('water_tower', 43, 12);
  addFacility('water_tower', 20, 15);
  addFacility('water_tower', 24, 15);
  addFacility('water_tower', 31, 15);
  addFacility('garbage_depot', 47, 25);

  // Place a riverbank water pump adjacent to the Avenue Bridge (gx = 32) so it always connects
  let pumpPlaced = false;
  for (let gz = 35; gz <= 39 && !pumpPlaced; gz++) {
    for (const gx of [31, 33, 30, 34]) {
      const idx = cellIndex(gx, gz);
      if (isWaterCell(world.terrain.heights, gx, gz) || world.roads[idx] !== ROAD_NONE) continue;
      const touchesRiver =
        isWaterCell(world.terrain.heights, gx, gz - 1) ||
        isWaterCell(world.terrain.heights, gx, gz + 1);
      if (touchesRiver) {
        addFacility('water_pump', gx, gz);
        pumpPlaced = true;
        break;
      }
    }
  }

  // South-bank neighborhood park & school
  addFacility('small_park', 30, 41);
  addFacility('school', 34, 41);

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

  // South Bank Suburban Houses (Craftsman cottages, Bungalows, Family Homes, Townhouses, Estate Manors, Villas)
  const suburbanRows: Array<{ gx: number; gz: number; lvl: 1 | 2 | 3; v: number; z: number }> = [
    { gx: 22, gz: 40, lvl: 1, v: 0, z: ZONE_RES_LOW },
    { gx: 23, gz: 40, lvl: 1, v: 1, z: ZONE_RES_LOW },
    { gx: 24, gz: 40, lvl: 2, v: 0, z: ZONE_RES_LOW },
    { gx: 25, gz: 40, lvl: 2, v: 1, z: ZONE_RES_LOW },
    { gx: 27, gz: 40, lvl: 1, v: 2, z: ZONE_RES_LOW },
    { gx: 28, gz: 40, lvl: 2, v: 3, z: ZONE_RES_LOW },
    { gx: 29, gz: 40, lvl: 3, v: 0, z: ZONE_RES_LOW },
    { gx: 30, gz: 40, lvl: 1, v: 1, z: ZONE_COM_LOW },
    { gx: 31, gz: 40, lvl: 2, v: 0, z: ZONE_COM_LOW },
    { gx: 33, gz: 40, lvl: 2, v: 1, z: ZONE_COM_LOW },
    { gx: 34, gz: 40, lvl: 1, v: 0, z: ZONE_RES_LOW },
    { gx: 35, gz: 40, lvl: 3, v: 1, z: ZONE_RES_LOW },
    { gx: 36, gz: 40, lvl: 2, v: 2, z: ZONE_RES_LOW },
    { gx: 38, gz: 40, lvl: 1, v: 0, z: ZONE_RES_LOW },
    { gx: 39, gz: 40, lvl: 1, v: 1, z: ZONE_RES_LOW },
    { gx: 40, gz: 40, lvl: 2, v: 0, z: ZONE_RES_LOW },
    { gx: 41, gz: 40, lvl: 3, v: 1, z: ZONE_RES_LOW },
    { gx: 42, gz: 40, lvl: 2, v: 3, z: ZONE_RES_LOW },
    { gx: 43, gz: 40, lvl: 1, v: 2, z: ZONE_RES_LOW },

    // Mid suburban row (gz = 43 facing gz = 44 street)
    { gx: 22, gz: 43, lvl: 2, v: 1, z: ZONE_RES_LOW },
    { gx: 23, gz: 43, lvl: 3, v: 0, z: ZONE_RES_LOW },
    { gx: 24, gz: 43, lvl: 1, v: 0, z: ZONE_RES_LOW },
    { gx: 25, gz: 43, lvl: 2, v: 3, z: ZONE_RES_LOW },
    { gx: 27, gz: 43, lvl: 3, v: 1, z: ZONE_RES_LOW },
    { gx: 28, gz: 43, lvl: 1, v: 1, z: ZONE_RES_LOW },
    { gx: 29, gz: 43, lvl: 2, v: 0, z: ZONE_RES_LOW },
    { gx: 31, gz: 43, lvl: 2, v: 0, z: ZONE_COM_LOW },
    { gx: 33, gz: 43, lvl: 1, v: 1, z: ZONE_RES_LOW },
    { gx: 34, gz: 43, lvl: 2, v: 1, z: ZONE_RES_LOW },
    { gx: 35, gz: 43, lvl: 3, v: 0, z: ZONE_RES_LOW },
    { gx: 36, gz: 43, lvl: 1, v: 2, z: ZONE_RES_LOW },
    { gx: 38, gz: 43, lvl: 2, v: 0, z: ZONE_RES_LOW },
    { gx: 39, gz: 43, lvl: 3, v: 1, z: ZONE_RES_LOW },
    { gx: 40, gz: 43, lvl: 1, v: 1, z: ZONE_RES_LOW },
    { gx: 41, gz: 43, lvl: 2, v: 1, z: ZONE_RES_LOW },
    { gx: 42, gz: 43, lvl: 1, v: 0, z: ZONE_RES_LOW },
    { gx: 43, gz: 43, lvl: 2, v: 2, z: ZONE_RES_LOW },

    // South edge row (gz = 45 & 48)
    { gx: 27, gz: 45, lvl: 1, v: 0, z: ZONE_RES_LOW },
    { gx: 28, gz: 45, lvl: 2, v: 1, z: ZONE_RES_LOW },
    { gx: 29, gz: 45, lvl: 3, v: 1, z: ZONE_RES_LOW },
    { gx: 30, gz: 45, lvl: 2, v: 0, z: ZONE_RES_LOW },
    { gx: 33, gz: 45, lvl: 1, v: 1, z: ZONE_RES_LOW },
    { gx: 34, gz: 45, lvl: 2, v: 2, z: ZONE_RES_LOW },
    { gx: 35, gz: 45, lvl: 3, v: 0, z: ZONE_RES_LOW },
    { gx: 38, gz: 45, lvl: 2, v: 1, z: ZONE_RES_LOW },
    { gx: 39, gz: 45, lvl: 1, v: 0, z: ZONE_RES_LOW },
    { gx: 40, gz: 45, lvl: 2, v: 3, z: ZONE_RES_LOW },
    { gx: 28, gz: 48, lvl: 3, v: 1, z: ZONE_RES_LOW },
    { gx: 30, gz: 48, lvl: 2, v: 0, z: ZONE_RES_LOW },
    { gx: 34, gz: 48, lvl: 1, v: 1, z: ZONE_RES_LOW },
    { gx: 36, gz: 48, lvl: 2, v: 1, z: ZONE_RES_LOW },
    { gx: 39, gz: 48, lvl: 3, v: 0, z: ZONE_RES_LOW },
  ];

  for (const h of suburbanRows) {
    spawnBuilding(h.z, h.lvl, h.gx, h.gz, 1, h.v);
  }

  // Downtown Skyline & High-Density Residential + Commercial (north bank)
  const downtownLots: Array<{ gx: number; gz: number; z: number; lvl: 1 | 2 | 3; fp: 1 | 2; v: number }> = [
    // Office towers & mixed retail along central core
    { gx: 25, gz: 20, z: ZONE_COM_HIGH, lvl: 3, fp: 2, v: 0 },
    { gx: 29, gz: 20, z: ZONE_COM_HIGH, lvl: 3, fp: 2, v: 1 },
    { gx: 33, gz: 20, z: ZONE_COM_HIGH, lvl: 2, fp: 2, v: 2 },
    { gx: 37, gz: 20, z: ZONE_RES_HIGH, lvl: 3, fp: 2, v: 0 },
    { gx: 25, gz: 22, z: ZONE_RES_HIGH, lvl: 2, fp: 1, v: 1 },
    { gx: 26, gz: 22, z: ZONE_COM_HIGH, lvl: 2, fp: 1, v: 0 },
    { gx: 29, gz: 22, z: ZONE_COM_HIGH, lvl: 3, fp: 1, v: 1 },
    { gx: 30, gz: 22, z: ZONE_RES_HIGH, lvl: 3, fp: 1, v: 0 },
    { gx: 33, gz: 22, z: ZONE_COM_LOW, lvl: 3, fp: 1, v: 1 },
    { gx: 34, gz: 22, z: ZONE_COM_HIGH, lvl: 2, fp: 1, v: 0 },
    { gx: 37, gz: 22, z: ZONE_RES_HIGH, lvl: 2, fp: 1, v: 1 },
    { gx: 38, gz: 22, z: ZONE_RES_HIGH, lvl: 3, fp: 1, v: 2 },

    // Mid-downtown blocks flanking City Hall & Large Park
    { gx: 25, gz: 25, z: ZONE_RES_HIGH, lvl: 3, fp: 2, v: 1 },
    { gx: 25, gz: 27, z: ZONE_COM_LOW, lvl: 2, fp: 1, v: 0 },
    { gx: 26, gz: 27, z: ZONE_RES_HIGH, lvl: 2, fp: 1, v: 0 },
    { gx: 29, gz: 27, z: ZONE_COM_LOW, lvl: 3, fp: 1, v: 1 },
    { gx: 30, gz: 27, z: ZONE_COM_LOW, lvl: 2, fp: 1, v: 0 },
    { gx: 37, gz: 26, z: ZONE_RES_HIGH, lvl: 3, fp: 2, v: 0 },
    { gx: 37, gz: 28, z: ZONE_COM_HIGH, lvl: 2, fp: 1, v: 1 },
    { gx: 38, gz: 28, z: ZONE_RES_HIGH, lvl: 2, fp: 1, v: 0 },
    { gx: 41, gz: 25, z: ZONE_RES_HIGH, lvl: 2, fp: 2, v: 1 },
    { gx: 41, gz: 27, z: ZONE_COM_LOW, lvl: 2, fp: 1, v: 0 },
    { gx: 42, gz: 27, z: ZONE_RES_LOW, lvl: 3, fp: 1, v: 1 },

    // Eastside clean workshops / light industry
    { gx: 45, gz: 25, z: ZONE_IND, lvl: 2, fp: 1, v: 0 },
    { gx: 46, gz: 25, z: ZONE_IND_HIGH, lvl: 2, fp: 1, v: 1 },
    { gx: 45, gz: 27, z: ZONE_IND, lvl: 1, fp: 1, v: 1 },
    { gx: 46, gz: 27, z: ZONE_IND_HIGH, lvl: 3, fp: 1, v: 0 },
  ];

  for (const b of downtownLots) {
    spawnBuilding(b.z, b.lvl, b.gx, b.gz, b.fp, b.v);
  }

  // Morning golden daylight for crisp shadows and water shimmer
  world.sim.dayTime = 0.36;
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

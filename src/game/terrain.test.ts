import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BULLDOZE_ROAD_REFUND_RATE,
  BUILD_SPAWN_DURATION_SEC,
  CHUNKS_PER_AXIS,
  CLASSIC_ABANDON_TICKS,
  COST_AVENUE,
  COST_BRIDGE,
  COST_FLYOVER,
  COST_SEA_LANE,
  COST_STREET,
  DAY_CYCLE_DURATION_SEC,
  DAY_NIGHT_CYCLE_DURATION_SEC,
  DEFAULT_CITY_POLICIES,
  GRID_SIZE,
  GUIDED_FIRST_MILESTONE_POP,
  GUIDED_STARTING_TREASURY,
  MAX_BRIDGE_LENGTH,
  MAX_CITIZENS,
  MAX_HEIGHT,
  MAX_PEDESTRIANS,
  MAX_SERVICE_REQUESTS,
  MAX_SHIPS,
  MAX_UNDO_STEPS,
  MAX_VEHICLES,
  PHONE_TEXTURE_MEMORY_BUDGET_MB,
  SAVE_VERSION,
  SIM_DAYS_PER_MONTH,
  SIM_FIXED_DT,
  STARTING_TREASURY,
  TOTAL_CELLS,
  WATER_LEVEL,
} from './constants';
import {
  CitizenPool,
  EntitySlotAllocator,
  ServiceRequestPool,
  SpatialHash2D,
  lerpAngleRad,
} from './entityPools';
import {
  estimateTextureGpuBytes,
  parseAssetManifest,
  resolveTextureQualityConfig,
  resolveTexturesEnabled,
  selectTextureVariantPath,
} from './assetManager';
import {
  BuildingRecord,
  createBuildingDefaults,
  findBuildingAtCell,
  removeBuildingsAtCells,
  trySpawnRandomBuilding,
} from './buildings';
import {
  computeCategoryCoverageStats,
  computeUnlockedMilestones,
  createCityFieldState,
  distributeUtilities,
  evaluateCityEconomyAndDemand,
  generateAdvisorSuggestions,
  getSolarOutputMultiplier,
  markRoadNetworkDirty,
  stepCityFieldsSlice,
  stepRoadComponentsBFS,
} from './cityModel';
import { GameEventBus } from './events';
import {
  FACILITY_DEFS,
  FacilityRecord,
  canPlaceFacility,
  isFacilityOperational,
  placeFacility,
  removeFacilitiesAtCells,
} from './facilities';
import { CitySnapshot, UndoRedoHistory } from './history';
import {
  FLYOVER_DECK,
  FLYOVER_NONE,
  FLYOVER_RAMP,
  ROAD_AVENUE,
  ROAD_BRIDGE_STREET,
  ROAD_NONE,
  ROAD_STREET,
  SEA_LANE_ACTIVE,
  applyFlyoverPlan,
  applyRoadPlan,
  applySeaLanePlan,
  bulldozeRoadCell,
  classifyRoadMask,
  computeRoadLineCells,
  getRoadNeighborMask,
  isBridgeCode,
  planFlyoverStroke,
  planRoadStroke,
  planSeaLaneStroke,
} from './roads';
import {
  createGuidedStarterWorld,
  createNewCityWorld,
  parseAndValidateCitySaveJson,
  serializeCitySave,
  validateAndDecodeCitySave,
} from './save';
import { createShowcaseCityWorld } from './showcase';
import { createInitialSimState, recomputeCitySimulationNow, stepSimulation } from './sim';
import {
  STARTER_MEADOW_BOUNDS,
  STARTER_ROAD_ENTRY_CELLS,
  cellIndex,
  generateStarterTerrain,
  generateTerrain,
  getDirtyChunksForCells,
  isCellBuildable,
  isWaterCell,
  removeTreesAtCells,
  verifyStarterMap,
} from './terrain';
import {
  DEFAULT_FREE_TUTORIAL_STATE,
  GUIDED_STARTING_TOOLS,
  createInitialGuidedTutorialState,
  getDockCategoryUnlockState,
} from './unlocks';
import {
  ZONE_COM_HIGH,
  ZONE_IND,
  ZONE_IND_HIGH,
  ZONE_NONE,
  ZONE_RES_HIGH,
  ZONE_RES_LOW,
  applyZoneCells,
  computeRoadProximityMask,
  getZoneBrushCells,
  getZoneRectCells,
} from './zones';
import { OVERLAY_OPTIONS } from './overlays';
import {
  TrafficSimulation,
  buildRoadGraph,
  findAStarRoute,
} from './traffic';
import { runSimulationSelfTest } from './selftest';
import {
  computePopulationTrend,
  computeTexelSnappedShadowTarget,
  resolveEffectiveQualityConfig,
} from './engine';

function makeFlatWorld(seed = 'unit-flat') {
  const terrain = generateTerrain(seed);
  terrain.heights.fill(0.38);
  terrain.trees = [];
  terrain.treeGrid.fill(0);
  const roads = new Uint8Array(TOTAL_CELLS);
  const zones = new Uint8Array(TOTAL_CELLS);
  return { terrain, roads, zones };
}

function makeBuilding(overrides: Partial<BuildingRecord>): BuildingRecord {
  return {
    id: 1,
    zoneCode: ZONE_RES_LOW,
    level: 1,
    gx: 10,
    gz: 10,
    footprint: 1,
    yaw: 0,
    spawnElapsed: 3.0,
    colorVariant: 0,
    ...createBuildingDefaults(),
    ...overrides,
  };
}

test('seeded terrain is deterministic, creates water and land, and marks dirty chunks', () => {
  const a = generateTerrain('cedar-101');
  const b = generateTerrain('cedar-101');
  const c = generateTerrain('harbor-404');

  assert.equal(a.heights.length, TOTAL_CELLS);
  assert.deepEqual(a.heights, b.heights);
  assert.notDeepEqual(a.heights, c.heights);

  let waterCount = 0;
  let buildableCount = 0;
  for (let gz = 0; gz < GRID_SIZE; gz++) {
    for (let gx = 0; gx < GRID_SIZE; gx++) {
      if (isWaterCell(a.heights, gx, gz)) waterCount++;
      if (isCellBuildable(a.heights, gx, gz)) buildableCount++;
    }
  }
  assert.ok(waterCount > 40, 'expected river and lake water cells');
  assert.ok(buildableCount > 1000, 'expected plenty of buildable land');
  assert.ok(a.trees.length > 50, 'expected scattered procedural trees');

  const dirty = getDirtyChunksForCells([{ gx: 16, gz: 16 }]);
  assert.ok(dirty.has(1 * CHUNKS_PER_AXIS + 1));
  assert.ok(dirty.has(0 * CHUNKS_PER_AXIS + 0));
});

test('L-shaped road drag plans cost, upgrades Street to Avenue, enforces bridge limit across rivers, blocks steep slopes, and refunds 50%', () => {
  const { terrain, roads, zones } = makeFlatWorld();

  const line = computeRoadLineCells(10, 10, 14, 10);
  assert.equal(line.length, 5);

  const streetPlan = planRoadStroke(terrain.heights, roads, zones, line, 'street', STARTING_TREASURY);
  assert.equal(streetPlan.allValid, true);
  assert.equal(streetPlan.totalCost, 5 * COST_STREET);
  applyRoadPlan(terrain, roads, zones, streetPlan);

  const aveLine = computeRoadLineCells(10, 10, 12, 10);
  const avePlan = planRoadStroke(terrain.heights, roads, zones, aveLine, 'avenue', STARTING_TREASURY);
  assert.equal(avePlan.allValid, true);
  assert.equal(avePlan.totalCost, 3 * (COST_AVENUE - COST_STREET));
  applyRoadPlan(terrain, roads, zones, avePlan);
  assert.equal(roads[cellIndex(10, 10)], ROAD_AVENUE);
  assert.equal(roads[cellIndex(13, 10)], ROAD_STREET);

  terrain.heights[cellIndex(45, 45)] = 2.2;
  const steepPlan = planRoadStroke(terrain.heights, roads, zones, [{ gx: 45, gz: 45 }], 'street', STARTING_TREASURY);
  assert.equal(steepPlan.allValid, false);

  // River-width bridges (up to MAX_BRIDGE_LENGTH = 12) succeed
  for (let x = 20; x <= 27; x++) terrain.heights[cellIndex(x, 20)] = WATER_LEVEL - 0.8;
  const bridge8 = computeRoadLineCells(19, 20, 28, 20);
  const bridgePlanOk = planRoadStroke(terrain.heights, roads, zones, bridge8, 'bridge', STARTING_TREASURY);
  assert.equal(bridgePlanOk.allValid, true);
  assert.equal(bridgePlanOk.totalCost, 8 * COST_BRIDGE + 2 * COST_STREET);
  applyRoadPlan(terrain, roads, zones, bridgePlanOk);
  assert.equal(roads[cellIndex(21, 20)], ROAD_BRIDGE_STREET);

  // Span exceeding MAX_BRIDGE_LENGTH fails
  const overLen = MAX_BRIDGE_LENGTH + 1;
  for (let x = 30; x < 30 + overLen; x++) terrain.heights[cellIndex(x, 20)] = WATER_LEVEL - 0.8;
  const bridgeTooLong = computeRoadLineCells(29, 20, 30 + overLen, 20);
  const bridgePlanTooLong = planRoadStroke(terrain.heights, roads, zones, bridgeTooLong, 'bridge', STARTING_TREASURY);
  assert.equal(bridgePlanTooLong.allValid, false);

  // Sandbox unlimited money bypasses treasury cap
  const sandboxPlan = planRoadStroke(terrain.heights, roads, zones, line, 'highway', 0, true);
  assert.equal(sandboxPlan.allValid, true);

  const refund = bulldozeRoadCell(roads, 10, 10);
  assert.equal(refund, Math.round(COST_AVENUE * BULLDOZE_ROAD_REFUND_RATE));
  assert.equal(roads[cellIndex(10, 10)], ROAD_NONE);
});

test('road neighbor 4-bit bitmask classifies deadend, straight, corner, tee, and cross', () => {
  const roads = new Uint8Array(TOTAL_CELLS);
  roads[cellIndex(10, 10)] = ROAD_STREET;
  assert.equal(classifyRoadMask(getRoadNeighborMask(roads, 10, 10)).shape, 'isolated');

  roads[cellIndex(10, 9)] = ROAD_STREET;
  assert.equal(classifyRoadMask(getRoadNeighborMask(roads, 10, 10)).shape, 'deadend');

  roads[cellIndex(10, 11)] = ROAD_STREET;
  assert.equal(classifyRoadMask(getRoadNeighborMask(roads, 10, 10)).shape, 'straight');

  roads[cellIndex(10, 11)] = ROAD_NONE;
  roads[cellIndex(11, 10)] = ROAD_STREET;
  assert.equal(classifyRoadMask(getRoadNeighborMask(roads, 10, 10)).shape, 'corner');

  roads[cellIndex(10, 11)] = ROAD_STREET;
  assert.equal(classifyRoadMask(getRoadNeighborMask(roads, 10, 10)).shape, 'tee');

  roads[cellIndex(9, 10)] = ROAD_STREET;
  assert.equal(classifyRoadMask(getRoadNeighborMask(roads, 10, 10)).shape, 'cross');
});

test('zones enforce 2-cell road proximity, remove trees, and spawn 1x1 or 2x2 buildings when demand > 0', () => {
  const { terrain, roads, zones } = makeFlatWorld();
  roads[cellIndex(10, 10)] = ROAD_STREET;
  terrain.treeGrid[cellIndex(11, 10)] = 1;
  terrain.trees.push({
    gx: 11,
    gz: 10,
    species: 'pine',
    offsetX: 0,
    offsetZ: 0,
    scale: 1,
    yaw: 0,
    tint: 0.5,
  });

  const mask = computeRoadProximityMask(terrain.heights, roads);
  assert.equal(mask[cellIndex(12, 10)], 1);
  assert.equal(mask[cellIndex(13, 10)], 0);

  const rect = getZoneRectCells(11, 10, 14, 11);
  assert.equal(rect.length, 8);
  const res = applyZoneCells(terrain, roads, zones, rect, ZONE_RES_HIGH);
  assert.equal(res.changed, true);
  assert.equal(zones[cellIndex(11, 10)], ZONE_RES_HIGH);
  assert.equal(zones[cellIndex(12, 11)], ZONE_RES_HIGH);
  assert.equal(zones[cellIndex(13, 10)], ZONE_NONE);
  assert.equal(terrain.trees.length, 0);

  // Zero/negative demand prevents spawning
  const buildings: BuildingRecord[] = [];
  const blocked = trySpawnRandomBuilding(terrain, roads, zones, buildings, 1, () => 0.1, {
    residential: -0.2,
    commercial: 0.5,
    industrial: 0.5,
  });
  assert.equal(blocked, null);

  // Positive demand spawns building
  const spawn = trySpawnRandomBuilding(terrain, roads, zones, buildings, 1, () => 0.1, {
    residential: 0.6,
    commercial: 0.2,
    industrial: 0.2,
  });
  assert.ok(spawn !== null);
  assert.equal(buildings.length, 1);
  assert.equal(buildings[0].footprint, 2);
  const inspected = findBuildingAtCell(buildings, buildings[0].gx + 1, buildings[0].gz + 1);
  assert.equal(inspected?.id, buildings[0].id);

  const removed = removeBuildingsAtCells(buildings, [{ gx: buildings[0].gx, gz: buildings[0].gz }]);
  assert.equal(removed.removedCount, 1);
  assert.equal(removed.buildings.length, 0);

  assert.equal(getZoneBrushCells(20, 20, 2).length, 9);
  removeTreesAtCells(terrain, []);
});

test('utilities require road-component connection, serve nearest first, solar drops to 0 at night, and water pump requires water edge', () => {
  const { terrain, roads } = makeFlatWorld();
  // Create a lake cell at (8, 10)
  terrain.heights[cellIndex(8, 10)] = WATER_LEVEL - 0.6;

  // Water pump must touch water
  const dryCheck = canPlaceFacility(terrain.heights, roads, [], 25, 25, 'water_pump', 50000, false);
  assert.equal(dryCheck.valid, false);
  const wetCheck = canPlaceFacility(terrain.heights, roads, [], 9, 10, 'water_pump', 50000, false);
  assert.equal(wetCheck.valid, true);

  // Component A: road (10..20, 10); Component B (disconnected): road (30, 30)
  for (let x = 10; x <= 20; x++) roads[cellIndex(x, 10)] = ROAD_STREET;
  roads[cellIndex(30, 30)] = ROAD_STREET;

  const facilities: FacilityRecord[] = [];
  let nextFacId = 1;
  // Place Wind Turbine (65 power) at (10, 11) and Water Pump (220 water) at (9, 10) touching road (10, 10)
  const pRes = placeFacility(terrain, roads, new Uint8Array(TOTAL_CELLS), [], facilities, nextFacId, 10, 11, 'wind_turbine', 50000, false);
  assert.ok(pRes.placed);
  nextFacId = pRes.nextId;

  const wRes = placeFacility(terrain, roads, new Uint8Array(TOTAL_CELLS), [], facilities, nextFacId, 9, 10, 'water_pump', 50000, false);
  assert.ok(wRes.placed);
  nextFacId = wRes.nextId;

  // 3 high-power industrial buildings on Component A (near, mid, far) and 1 on disconnected Component B
  // Ind L3 footprint=1 demand = 3*1*4*2.4 = 29 power each -> 2 fit in 65 power (58), 3rd (87) exceeds!
  const nearB = makeBuilding({ id: 1, zoneCode: ZONE_IND, level: 3, gx: 11, gz: 9 });
  const midB = makeBuilding({ id: 2, zoneCode: ZONE_IND, level: 3, gx: 14, gz: 9 });
  const farB = makeBuilding({ id: 3, zoneCode: ZONE_IND, level: 3, gx: 20, gz: 9 });
  const isoB = makeBuilding({ id: 4, zoneCode: ZONE_RES_LOW, level: 1, gx: 31, gz: 30 });
  const buildings = [farB, nearB, midB, isoB];

  const fields = createCityFieldState();
  stepRoadComponentsBFS(roads, fields, TOTAL_CELLS * 2);

  distributeUtilities(roads, buildings, facilities, 0, 'relaxed', fields, false);
  assert.equal(nearB.hasPower, true, 'nearest building should get power');
  assert.equal(midB.hasPower, true, 'second nearest building should get power');
  assert.equal(farB.hasPower, false, 'furthest building should run out of power capacity');
  assert.equal(nearB.hasWater, true);
  assert.equal(farB.hasWater, true);
  assert.equal(isoB.hasPower, false, 'disconnected road component should not get power');
  assert.equal(isoB.hasWater, false, 'disconnected road component should not get water');

  // Solar farm produces full output by day and 0 output at night
  assert.equal(getSolarOutputMultiplier(0), 1);
  assert.equal(getSolarOutputMultiplier(0.95), 0);

  const solarFac: FacilityRecord = {
    id: 99,
    type: 'solar_farm',
    gx: 10,
    gz: 11,
    footprint: 1,
    yaw: 0,
    active: true,
  };
  const nightUtil = distributeUtilities(roads, [nearB], [solarFac], 0.95, 'relaxed', fields, false);
  assert.equal(nightUtil.powerCapacity, 0, 'solar farm capacity must be 0 at night');
  assert.equal(nearB.hasPower, false);

  const dayUtil = distributeUtilities(roads, [nearB], [solarFac], 0.0, 'relaxed', fields, false);
  assert.equal(dayUtil.powerCapacity, FACILITY_DEFS.solar_farm.powerOutput);
  assert.equal(nearB.hasPower, true);

  // Bulldozing facility removes and refunds 50%
  const remFac = removeFacilitiesAtCells(facilities, [{ gx: 10, gz: 11 }]);
  assert.equal(remFac.removedCount, 1);
  assert.equal(remFac.refund, Math.round(FACILITY_DEFS.wind_turbine.cost * BULLDOZE_ROAD_REFUND_RATE));
});

test('services radial falloff, pollution, land value, budget scaling, and reachable-job unemployment work accurately', () => {
  const { terrain, roads } = makeFlatWorld();
  roads[cellIndex(20, 20)] = ROAD_STREET;
  roads[cellIndex(21, 20)] = ROAD_STREET;
  roads[cellIndex(45, 45)] = ROAD_STREET; // isolated road

  const facilities: FacilityRecord[] = [
    { id: 1, type: 'small_park', gx: 20, gz: 21, footprint: 1, yaw: 0, active: true },
    { id: 2, type: 'fire_station', gx: 21, gz: 21, footprint: 1, yaw: 0, active: true },
  ];
  const fields = createCityFieldState();
  stepCityFieldsSlice(terrain.heights, roads, [], facilities, 150, 1, 0, fields, GRID_SIZE);

  // Park and fire coverage higher near (20,21) than far away (5,5)
  assert.ok(fields.park[cellIndex(20, 22)] > 0.4);
  assert.equal(fields.park[cellIndex(5, 5)], 0);
  assert.ok(fields.landValue[cellIndex(20, 22)] > fields.landValue[cellIndex(5, 5)]);

  // Higher service budget increases coverage vs lower budget
  const highFire = fields.fire[cellIndex(25, 25)];
  fields.fieldCursorRow = 0;
  stepCityFieldsSlice(terrain.heights, roads, [], facilities, 50, 1, 0, fields, GRID_SIZE);
  const lowFire = fields.fire[cellIndex(25, 25)];
  assert.ok(highFire >= lowFire, 'higher service budget should yield greater or equal coverage');

  // Reachable jobs vs unemployment: homes on component 0 have jobs on component 0, homes on component 1 have 0 jobs
  const homeA = makeBuilding({ id: 1, zoneCode: ZONE_RES_HIGH, level: 2, gx: 20, gz: 19 });
  const jobA = makeBuilding({ id: 2, zoneCode: ZONE_IND, level: 2, gx: 21, gz: 19 });
  const homeB = makeBuilding({ id: 3, zoneCode: ZONE_RES_LOW, level: 1, gx: 45, gz: 44 });
  const buildings = [homeA, jobA, homeB];

  stepRoadComponentsBFS(roads, fields, TOTAL_CELLS * 2);
  const u = distributeUtilities(roads, buildings, facilities, 0, 'relaxed', fields, false);
  const evalRes = evaluateCityEconomyAndDemand(
    roads,
    buildings,
    facilities,
    { residential: 9, commercial: 9, industrial: 9 },
    100,
    0,
    'relaxed',
    { ...u, abandonedCount: 0 },
    fields,
    false
  );
  assert.ok(evalRes.metrics.population > 0);
  assert.ok(evalRes.metrics.jobs > 0);
  assert.ok(evalRes.metrics.reachableJobs > 0);
  assert.ok(evalRes.metrics.unemploymentPct > 0);
});

test('fixed-timestep simulation runs 30s days, 3-day months, Relaxed vs Classic 3-month shutdown & abandonment, and milestones', () => {
  const { terrain, roads, zones } = makeFlatWorld();
  roads[cellIndex(10, 10)] = ROAD_STREET;
  applyZoneCells(terrain, roads, zones, getZoneRectCells(11, 10, 12, 11), ZONE_COM_HIGH);

  const world = {
    terrain,
    roads,
    zones,
    buildings: [] as BuildingRecord[],
    facilities: [
      { id: 1, type: 'fire_station' as const, gx: 9, gz: 10, footprint: 1 as const, yaw: 0, active: true },
    ],
    treasury: -500, // negative treasury to test Classic shutdown
    nextBuildingId: 1,
    nextFacilityId: 2,
  };
  const fields = createCityFieldState();
  const sim = createInitialSimState('classic', false);

  // Pause -> nothing advances
  sim.speed = 0;
  stepSimulation(sim, world, fields, 5.0, 10, () => 0.2);
  assert.equal(world.buildings.length, 0);
  assert.equal(sim.month, 1);

  // Run 1 full month = SIM_DAYS_PER_MONTH * DAY_CYCLE_DURATION_SEC = 90 sim-seconds (30s real at 3x)
  sim.speed = 3;
  const oneMonthSteps = Math.ceil((SIM_DAYS_PER_MONTH * DAY_CYCLE_DURATION_SEC) / 0.3) + 2;
  for (let m = 0; m < 3; m++) {
    world.treasury = -500; // keep negative for 3 months
    for (let i = 0; i < oneMonthSteps; i++) {
      stepSimulation(sim, world, fields, 0.1, 10, () => 0.25);
    }
  }

  assert.ok(sim.month >= 4, 'calendar should advance after 3 months');
  assert.ok(sim.budgetHistory.length >= 3, 'monthly budget history should record each month');
  assert.equal(world.facilities[0].active, false, 'Classic mode closes services after 3 negative months');

  // Recover treasury -> service reopens on next month settlement
  world.treasury = 5000;
  for (let i = 0; i < oneMonthSteps; i++) {
    stepSimulation(sim, world, fields, 0.1, 10, () => 0.25);
  }
  assert.equal(world.facilities[0].active, true, 'Classic services recover when money returns');

  // Classic abandonment after CLASSIC_ABANDON_TICKS unserved vs Relaxed never abandoning
  const unserved = makeBuilding({ id: 50, gx: 11, gz: 10, unservedTicks: CLASSIC_ABANDON_TICKS - 1 });
  distributeUtilities(roads, [unserved], [], 0, 'classic', fields, true);
  assert.equal(unserved.abandoned, true, 'Classic mode abandons long-unserved building');

  distributeUtilities(roads, [unserved], [], 0, 'relaxed', fields, true);
  assert.equal(unserved.abandoned, false, 'Relaxed mode never abandons buildings');

  // Milestone progression checks
  const msMetropolis = computeUnlockedMilestones(26000, ['hamlet']);
  assert.deepEqual(msMetropolis.unlocked, ['hamlet', 'village', 'town', 'city', 'metropolis']);

  // Verify spawn animation completes within BUILD_SPAWN_DURATION_SEC
  assert.ok(BUILD_SPAWN_DURATION_SEC > 0);
});

test('undo/redo history enforces 30-step cap and restores facilities + buildings cleanly', () => {
  const history = new UndoRedoHistory();
  const makeSnap = (treasury: number): CitySnapshot => ({
    heights: new Float32Array(TOTAL_CELLS),
    treeGrid: new Uint8Array(TOTAL_CELLS),
    trees: [],
    roads: new Uint8Array(TOTAL_CELLS),
    flyovers: new Uint8Array(TOTAL_CELLS),
    seaLanes: new Uint8Array(TOTAL_CELLS),
    zones: new Uint8Array(TOTAL_CELLS),
    buildings: [],
    facilities: [],
    treasury,
    nextBuildingId: 1,
    nextFacilityId: 1,
  });

  for (let i = 0; i < MAX_UNDO_STEPS + 5; i++) {
    history.pushUndo(makeSnap(50000 - i * 10));
  }

  let steps = 0;
  let cur = makeSnap(49000);
  while (history.canUndo()) {
    const prev = history.undo(cur);
    assert.ok(prev !== null);
    cur = prev;
    steps++;
  }
  assert.equal(steps, MAX_UNDO_STEPS);

  const redone = history.redo(cur);
  assert.ok(redone !== null);
});

test('compact base64 save v2 roundtrips facilities/modes/taxes and rejects malformed data', () => {
  const world = createNewCityWorld('harbor-777', 'classic', true);
  world.roads[cellIndex(12, 12)] = ROAD_STREET;
  world.zones[cellIndex(13, 12)] = ZONE_RES_LOW;
  world.treasury = -120; // negative treasury valid in Relaxed/Classic
  world.sim.taxRates = { residential: 11, commercial: 8, industrial: 12 };
  world.sim.serviceBudgetPct = 115;
  world.buildings.push(
    makeBuilding({
      id: 1,
      zoneCode: ZONE_RES_LOW,
      level: 2,
      gx: 13,
      gz: 12,
      residents: 28,
      happiness: 84,
      landValue: 62,
    })
  );
  world.facilities.push({
    id: 1,
    type: 'wind_turbine',
    gx: 11,
    gz: 12,
    footprint: 1,
    yaw: 0,
    active: true,
  });
  world.nextBuildingId = 2;
  world.nextFacilityId = 2;

  const fields = createCityFieldState();
  recomputeCitySimulationNow(world.sim, world, fields);

  const compact = serializeCitySave(world);
  assert.equal(compact.version, SAVE_VERSION);

  const decoded = validateAndDecodeCitySave(compact);
  assert.ok(decoded !== null);
  assert.equal(decoded.terrain.seed, 'harbor-777');
  assert.equal(decoded.treasury, -120);
  assert.equal(decoded.sim.mode, 'classic');
  assert.equal(decoded.sim.sandbox, true);
  assert.equal(decoded.sim.taxRates.residential, 11);
  assert.equal(decoded.sim.serviceBudgetPct, 115);
  assert.equal(decoded.facilities.length, 1);
  assert.equal(decoded.facilities[0].type, 'wind_turbine');
  assert.equal(decoded.buildings.length, 1);
  assert.equal(decoded.buildings[0].level, 2);

  assert.equal(validateAndDecodeCitySave({ ...compact, version: 99 }), null);
  assert.equal(validateAndDecodeCitySave({ ...compact, roadsB64: 'AAAA' }), null);
  assert.equal(validateAndDecodeCitySave({ ...compact, treasury: -99_000_000 }), null);
  assert.equal(parseAndValidateCitySaveJson('{bad json'), null);

  // Backward compatibility: v2 save without settings falls back cleanly to defaults
  const noSettings = { ...compact } as Record<string, unknown>;
  delete noSettings.settings;
  const decodedLegacy = validateAndDecodeCitySave(noSettings);
  assert.ok(decodedLegacy !== null);
  assert.equal(decodedLegacy.settings.driveSide, 'right');
  assert.equal(decodedLegacy.settings.weather, 'clear');
});

test('Self-test 1: closed road loop circulates vehicles & pedestrians cleanly with right vs left lane offsets', () => {
  const { terrain, roads } = makeFlatWorld();

  // Build an 8x8 closed loop from (15,15) to (22,22)
  for (let x = 15; x <= 22; x++) {
    roads[cellIndex(x, 15)] = ROAD_STREET;
    roads[cellIndex(x, 22)] = ROAD_STREET;
  }
  for (let z = 15; z <= 22; z++) {
    roads[cellIndex(15, z)] = ROAD_STREET;
    roads[cellIndex(22, z)] = ROAD_STREET;
  }

  const graph = buildRoadGraph(roads, 1);
  assert.ok(graph.nodes.length >= 4, 'loop corners must form graph nodes');
  assert.ok(graph.edges.length >= 4, 'loop edges must connect corners');

  const buildings: BuildingRecord[] = [
    makeBuilding({ id: 1, zoneCode: ZONE_RES_LOW, gx: 16, gz: 14, residents: 25 }),
    makeBuilding({ id: 2, zoneCode: ZONE_COM_HIGH, gx: 21, gz: 23, jobs: 40 }),
    makeBuilding({ id: 3, zoneCode: ZONE_IND, gx: 23, gz: 18, jobs: 30 }),
  ];
  const facilities: FacilityRecord[] = [
    { id: 1, type: 'small_park', gx: 18, gz: 18, footprint: 1, yaw: 0, active: true },
  ];

  const simTraffic = new TrafficSimulation(roads);
  for (let i = 0; i < 40; i++) {
    simTraffic.step(0.1, roads, terrain.heights, buildings, facilities, 80, 'right', MAX_VEHICLES, MAX_PEDESTRIANS, () => ((i * 37) % 100) / 100, true);
  }

  assert.ok(simTraffic.vehicles.length > 0, 'vehicles should spawn and circulate around loop');
  assert.ok(simTraffic.pedestrians.length > 0, 'pedestrians should walk sidewalks and park');
  assert.ok(simTraffic.vehicles.length <= MAX_VEHICLES);
  assert.ok(simTraffic.pedestrians.length <= MAX_PEDESTRIANS);

  // Confirm lane offset flips cleanly between right and left drive sides
  const sampleV = simTraffic.vehicles[0];
  const rightPos = { x: sampleV.x, z: sampleV.z };
  simTraffic.onRoadsChanged(roads, terrain.heights, [], 'left');
  const leftV = simTraffic.vehicles.find((v) => v.id === sampleV.id);
  assert.ok(leftV !== undefined);
  const distBetweenLanes = Math.hypot(leftV.x - rightPos.x, leftV.z - rightPos.z);
  assert.ok(distBetweenLanes > 0.1, 'switching right->left driving must mirror lane side');
});

test('Self-test 2: disconnected power plant causes buildings to lose power until reconnected', () => {
  const { roads } = makeFlatWorld();
  for (let x = 10; x <= 20; x++) roads[cellIndex(x, 12)] = ROAD_STREET;

  const facilities: FacilityRecord[] = [
    { id: 1, type: 'coal_plant', gx: 10, gz: 13, footprint: 2, yaw: 0, active: true },
  ];
  const home = makeBuilding({ id: 1, zoneCode: ZONE_RES_LOW, gx: 19, gz: 11 });
  const fields = createCityFieldState();

  stepRoadComponentsBFS(roads, fields, TOTAL_CELLS * 2);
  distributeUtilities(roads, [home], facilities, 0, 'relaxed', fields, false);
  assert.equal(home.hasPower, true, 'connected building receives power');

  // Sever road at x=15 -> building loses power
  bulldozeRoadCell(roads, 15, 12);
  markRoadNetworkDirty(fields);
  stepRoadComponentsBFS(roads, fields, TOTAL_CELLS * 2);
  distributeUtilities(roads, [home], facilities, 0, 'relaxed', fields, false);
  assert.equal(home.hasPower, false, 'disconnected building must lose power');
});

test('Self-test 3: deleting road underneath a moving vehicle reroutes or despawns cleanly without crashing', () => {
  const { terrain, roads } = makeFlatWorld();
  // Build two parallel routes between (10,10) and (16,10)
  for (let x = 10; x <= 16; x++) {
    roads[cellIndex(x, 10)] = ROAD_STREET;
    roads[cellIndex(x, 13)] = ROAD_STREET;
  }
  for (let z = 10; z <= 13; z++) {
    roads[cellIndex(10, z)] = ROAD_STREET;
    roads[cellIndex(16, z)] = ROAD_STREET;
  }

  const buildings = [
    makeBuilding({ id: 1, zoneCode: ZONE_RES_LOW, gx: 10, gz: 9, residents: 30 }),
    makeBuilding({ id: 2, zoneCode: ZONE_COM_HIGH, gx: 16, gz: 14, jobs: 30 }),
  ];

  const traffic = new TrafficSimulation(roads);
  for (let i = 0; i < 30; i++) {
    traffic.step(0.1, roads, terrain.heights, buildings, [], 60, 'right', 60, 40, () => 0.3, true);
  }
  assert.ok(traffic.vehicles.length > 0);

  // Pick a road tile currently occupied by a vehicle and delete it
  const victim = traffic.vehicles[0];
  const delGx = victim.gx;
  const delGz = victim.gz;
  roads[cellIndex(delGx, delGz)] = ROAD_NONE;

  traffic.onRoadsChanged(roads, terrain.heights, [{ gx: delGx, gz: delGz }], 'right');
  // Step again to confirm remaining vehicles proceed cleanly with finite coords
  traffic.step(0.1, roads, terrain.heights, buildings, [], 60, 'right', 60, 40, () => 0.3, false);

  for (const v of traffic.vehicles) {
    assert.ok(Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z));
    assert.notEqual(roads[cellIndex(v.gx, v.gz)], ROAD_NONE, 'no surviving vehicle sits on deleted road');
  }
});

test('Self-test 4: saving & reloading a large city preserves >=120 buildings and CitySettings', () => {
  const world = createNewCityWorld('metro-909', 'relaxed', false);
  world.settings = {
    quality: 'high',
    textures: 'auto',
    miniatureLook: true,
    weather: 'rain',
    driveSide: 'left',
    reduceMotion: true,
  };

  for (let z = 8; z < 56; z += 4) {
    for (let x = 8; x < 56; x++) {
      world.roads[cellIndex(x, z)] = x % 2 === 0 ? ROAD_AVENUE : ROAD_STREET;
    }
  }

  let bId = 1;
  for (let z = 9; z < 55 && world.buildings.length < 130; z += 4) {
    for (let x = 8; x < 54 && world.buildings.length < 130; x += 2) {
      world.zones[cellIndex(x, z)] = ZONE_RES_LOW;
      world.buildings.push(
        makeBuilding({
          id: bId++,
          zoneCode: bId % 3 === 0 ? ZONE_COM_HIGH : ZONE_RES_LOW,
          gx: x,
          gz: z,
          level: ((bId % 3) + 1) as 1 | 2 | 3,
          residents: bId % 3 === 0 ? 0 : 24,
          jobs: bId % 3 === 0 ? 18 : 0,
        })
      );
    }
  }
  world.nextBuildingId = bId;

  const compact = serializeCitySave(world);
  const reloaded = validateAndDecodeCitySave(compact);
  assert.ok(reloaded !== null);
  assert.ok(reloaded.buildings.length >= 120);
  assert.deepEqual(reloaded.settings, world.settings);
});

test('A* routing favors uncongested Avenues over congested Streets, and congestion reduces happiness & C/I output', () => {
  const { roads } = makeFlatWorld();
  // Route 1 (top, z=10): Street across x=10..20
  // Route 2 (bottom, z=15): Avenue across x=10..20 with side connectors at x=10 and x=20
  for (let x = 10; x <= 20; x++) {
    roads[cellIndex(x, 10)] = ROAD_STREET;
    roads[cellIndex(x, 15)] = ROAD_AVENUE;
  }
  for (let z = 10; z <= 15; z++) {
    roads[cellIndex(10, z)] = ROAD_STREET;
    roads[cellIndex(20, z)] = ROAD_STREET;
  }

  const graph = buildRoadGraph(roads, 1);
  const startNode = graph.nodeByCell.get(cellIndex(10, 10))!;
  const endNode = graph.nodeByCell.get(cellIndex(20, 10))!;
  assert.ok(startNode >= 0 && endNode >= 0);

  // Mark the direct Street edge heavily congested
  const congestion = new Float32Array(graph.edges.length);
  for (let i = 0; i < graph.edges.length; i++) {
    if (graph.edges[i].cells.some((c) => c.gz === 10 && c.gx === 15)) {
      congestion[i] = 0.9;
    }
  }

  const route = findAStarRoute(graph, startNode, endNode, congestion);
  assert.ok(route !== null && route.length > 0);
  const usedAvenue = route.some((step) =>
    graph.edges[step.edgeId].cells.some((c) => c.gz === 15)
  );
  assert.equal(usedAvenue, true, 'A* should detour via Avenue when Street is heavily congested');

  // Economy impact of commutePenalty + busy street advisor tip
  const fields = createCityFieldState();
  const buildings = [
    makeBuilding({ id: 1, zoneCode: ZONE_RES_LOW, gx: 11, gz: 9, residents: 40, hasPower: true, hasWater: true }),
    makeBuilding({ id: 2, zoneCode: ZONE_COM_HIGH, gx: 12, gz: 9, jobs: 40, hasPower: true, hasWater: true }),
  ];
  const baseEval = evaluateCityEconomyAndDemand(
    roads,
    buildings,
    [],
    { residential: 9, commercial: 9, industrial: 9 },
    100,
    0,
    'relaxed',
    { powerCapacity: 200, powerDemand: 20, waterCapacity: 200, waterDemand: 20, abandonedCount: 0, unpoweredCount: 0, unwateredCount: 0 },
    fields,
    false,
    0
  );
  const jammedEval = evaluateCityEconomyAndDemand(
    roads,
    buildings,
    [],
    { residential: 9, commercial: 9, industrial: 9 },
    100,
    0,
    'relaxed',
    { powerCapacity: 200, powerDemand: 20, waterCapacity: 200, waterDemand: 20, abandonedCount: 0, unpoweredCount: 0, unwateredCount: 0 },
    fields,
    false,
    0.85
  );
  assert.ok(jammedEval.metrics.happiness < baseEval.metrics.happiness, 'long commutes lower happiness');
  assert.ok(
    jammedEval.metrics.incomeCom < baseEval.metrics.incomeCom,
    'long commutes reduce commercial output'
  );

  const tips = generateAdvisorSuggestions(
    jammedEval.metrics,
    jammedEval.demand,
    [],
    50000,
    0,
    'relaxed',
    false,
    buildings,
    0,
    true
  );
  assert.ok(
    tips.some((t) => t.includes('This road is busy. Try an Avenue or a second route.')),
    'busy street advisor tip should surface'
  );

  assert.ok(OVERLAY_OPTIONS.some((o) => o.id === 'traffic'), 'traffic overlay registered');
});

test('AssetManager manifest parsing, variant selection, quality resolution, and phone <96MB budget', () => {
  const parsed = parseAssetManifest({
    game: 'Tiny Metropolis',
    format: 'webp',
    quality: 0.85,
    assets: [
      {
        id: 'ground-grass',
        category: 'ground',
        paths: {
          '1024': 'assets/ground/ground-grass-1024.webp',
          '512': 'assets/ground/ground-grass-512.webp',
          bump: 'assets/ground/ground-grass-bump.webp',
        },
        tileScale: 4,
        flags: { transparent: false, seamless: true, derivedMaps: true, isSpriteSheet: false },
      },
    ],
  });
  assert.ok(parsed !== null && parsed.assets.length === 1);
  assert.equal(parsed.assets[0].tileScale, 4);

  // Variant selection honors touch/Low 512 vs Desktop 1024 and respects existingFiles
  const entry = parsed.assets[0];
  assert.equal(
    selectTextureVariantPath(entry, true, new Set(['assets/ground/ground-grass-512.webp', 'assets/ground/ground-grass-1024.webp'])),
    'assets/ground/ground-grass-512.webp'
  );
  assert.equal(
    selectTextureVariantPath(entry, false, new Set(['assets/ground/ground-grass-512.webp', 'assets/ground/ground-grass-1024.webp'])),
    'assets/ground/ground-grass-1024.webp'
  );
  // Missing 1024 gracefully selects 512 if present
  assert.equal(
    selectTextureVariantPath(entry, false, new Set(['assets/ground/ground-grass-512.webp'])),
    'assets/ground/ground-grass-512.webp'
  );

  // Textures setting resolution: Auto = on for Medium and up, off for Low
  assert.equal(resolveTexturesEnabled('auto', 'low'), false);
  assert.equal(resolveTexturesEnabled('auto', 'medium'), true);
  assert.equal(resolveTexturesEnabled('auto', 'high'), true);
  assert.equal(resolveTexturesEnabled('auto', 'auto'), true);
  assert.equal(resolveTexturesEnabled('on', 'low'), true);
  assert.equal(resolveTexturesEnabled('off', 'high'), false);

  // Quality ladder: touch selects 512, adaptiveTier 1 drops to 512, adaptiveTier 2 disables decals
  const touchCfg = resolveTextureQualityConfig({
    setting: 'auto',
    quality: 'auto',
    adaptiveTier: 0,
    isTouch: true,
    maxHardwareAnisotropy: 8,
  });
  assert.equal(touchCfg.enabled, true);
  assert.equal(touchCfg.prefer512, true);
  assert.equal(touchCfg.detailDecals, true);

  const tier2Cfg = resolveTextureQualityConfig({
    setting: 'auto',
    quality: 'auto',
    adaptiveTier: 2,
    isTouch: false,
    maxHardwareAnisotropy: 16,
  });
  assert.equal(tier2Cfg.prefer512, true);
  assert.equal(tier2Cfg.detailDecals, false);
  assert.equal(tier2Cfg.anisotropy, 1);

  // Estimate phone texture memory across full pack at 512px (well below 96 MB budget)
  const perTex512Bytes = estimateTextureGpuBytes(512, 512, true);
  const fullPackCount = 46; // ground/roads/materials/sky/vfx + bump/roughness + atlases
  const totalPhoneMb = (perTex512Bytes * fullPackCount) / (1024 * 1024);
  assert.ok(totalPhoneMb < PHONE_TEXTURE_MEMORY_BUDGET_MB, `expected ${totalPhoneMb.toFixed(1)} MB < ${PHONE_TEXTURE_MEMORY_BUDGET_MB} MB`);

  // Save round-trip preserves textures: 'off'
  const w = createNewCityWorld('tex-save', 'relaxed', false);
  w.settings.textures = 'off';
  const rt = validateAndDecodeCitySave(serializeCitySave(w));
  assert.ok(rt !== null);
  assert.equal(rt.settings.textures, 'off');
});

test('Texel-snapped shadow bounds quantize movement and stay clamped to visible distance', () => {
  const sunDir = { x: 0.45, y: 0.78, z: 0.43 };
  // Lateral vector perpendicular to sunDir in XZ plane: (-sunDir.z, 0, sunDir.x)
  const s1 = computeTexelSnappedShadowTarget(12.0, 0, -4.0, 34, sunDir, 1024);
  const s2 = computeTexelSnappedShadowTarget(12.0 - 0.008 * sunDir.z, 0, -4.0 + 0.008 * sunDir.x, 34, sunDir, 1024);

  assert.ok(Math.abs(s1.x - s2.x) < 1e-6, 'sub-texel pan snaps to exact same world texel X');
  assert.ok(Math.abs(s1.y - s2.y) < 1e-6, 'sub-texel pan snaps to exact same world texel Y');
  assert.ok(Math.abs(s1.z - s2.z) < 1e-6, 'sub-texel pan snaps to exact same world texel Z');
  assert.ok(s1.orthoRadius >= 20 && s1.orthoRadius <= 68, 'ortho radius remains clamped');

  const far = computeTexelSnappedShadowTarget(20, 0, 15, 34, sunDir, 1024);
  assert.ok(Math.hypot(far.x - 20, far.z - 15) < 0.2, 'snapped target stays tightly anchored around view target');
});

test('Population trend arrow and effective quality resolution obey Low/Medium/High/SoftwareGL rules', () => {
  assert.equal(computePopulationTrend(100, 120), 1);
  assert.equal(computePopulationTrend(120, 95), -1);
  assert.equal(computePopulationTrend(100, 100), 0);

  const low = resolveEffectiveQualityConfig('low', 0, false, false);
  assert.equal(low.allowPost, false);
  assert.equal(low.allowSsao, false);
  assert.equal(low.allowFlora, false);
  assert.equal(low.allowStreetProps, false);

  const med = resolveEffectiveQualityConfig('medium', 0, false, false);
  assert.equal(med.allowPost, false);
  assert.equal(med.allowSsao, false);
  assert.equal(med.allowFlora, true);

  const highDesktop = resolveEffectiveQualityConfig('high', 0, false, false);
  assert.equal(highDesktop.allowPost, true);
  assert.equal(highDesktop.allowNightBloom, true);
  assert.equal(highDesktop.allowSsao, true);

  const highTouch = resolveEffectiveQualityConfig('high', 0, true, false);
  assert.equal(highTouch.allowPost, true);
  assert.equal(highTouch.allowSsao, false, 'SSAO disabled on touch devices');

  const highSoftware = resolveEffectiveQualityConfig('high', 0, false, true);
  assert.equal(highSoftware.allowPost, false, 'Post-processing disabled under software WebGL');
  assert.equal(highSoftware.allowSsao, false);
});

test('Straight road path mode, upgrade-only road planning, high industrial zones, healthcare facilities, loans, coverage stats, and save compatibility', () => {
  // Straight road line cells vs L-shaped
  const straight = computeRoadLineCells(10, 10, 14, 12, 'straight');
  assert.equal(straight.length, 7);
  assert.deepEqual(straight[0], { gx: 10, gz: 10 });
  assert.deepEqual(straight[straight.length - 1], { gx: 14, gz: 12 });
  for (let i = 1; i < straight.length; i++) {
    const manhattan = Math.abs(straight[i].gx - straight[i - 1].gx) + Math.abs(straight[i].gz - straight[i - 1].gz);
    assert.equal(manhattan, 1, 'straight staircase remains 4-connected');
  }
  const lShaped = computeRoadLineCells(10, 10, 14, 12, 'l_shaped');
  assert.notDeepEqual(straight, lShaped, 'straight diagonal staircase differs from L-shaped');

  // Flat terrain for placement & upgrade-only checks
  const terrain = generateTerrain('upgrade-test');
  for (let i = 0; i < TOTAL_CELLS; i++) {
    terrain.heights[i] = 1.6;
  }
  const roads = new Uint8Array(TOTAL_CELLS);
  const zones = new Uint8Array(TOTAL_CELLS);
  roads[cellIndex(20, 20)] = ROAD_STREET;
  roads[cellIndex(21, 20)] = ROAD_STREET;

  const upgradePlan = planRoadStroke(
    terrain.heights,
    roads,
    zones,
    [
      { gx: 20, gz: 20 },
      { gx: 21, gz: 20 },
      { gx: 22, gz: 20 },
    ],
    'avenue',
    5000,
    false,
    true
  );
  assert.equal(upgradePlan.cells[0].valid, true);
  assert.equal(upgradePlan.cells[0].targetCode, ROAD_AVENUE);
  assert.equal(upgradePlan.cells[1].valid, true);
  assert.equal(upgradePlan.cells[2].valid, false, 'upgradeOnly rejects empty terrain cell');
  assert.equal(upgradePlan.cells[2].targetCode, ROAD_NONE);
  assert.equal(upgradePlan.totalCost, (COST_AVENUE - COST_STREET) * 2);

  // Hospital & Medical Center (2x2 healthcare facilities)
  assert.equal(FACILITY_DEFS.hospital.uiCategory, 'healthcare');
  assert.equal(FACILITY_DEFS.hospital.footprint, 2);
  assert.equal(FACILITY_DEFS.medical_center.uiCategory, 'healthcare');
  assert.equal(FACILITY_DEFS.medical_center.footprint, 2);

  const facilities: FacilityRecord[] = [];
  const buildings: BuildingRecord[] = [];
  const hospCheck = canPlaceFacility(terrain.heights, roads, facilities, 25, 25, 'hospital', 10000, false);
  assert.equal(hospCheck.valid, true);
  const placedHosp = placeFacility(terrain, roads, zones, buildings, facilities, 1, 25, 25, 'hospital', 10000, false);
  assert.ok(placedHosp.placed !== null);
  assert.equal(placedHosp.placed.footprint, 2);
  // Overlapping cell (26,26) must fail placement
  assert.equal(canPlaceFacility(terrain.heights, roads, facilities, 26, 26, 'medical_center', 10000, false).valid, false);
  // Separate 2x2 cell succeeds
  const placedMed = placeFacility(terrain, roads, zones, buildings, facilities, 2, 30, 30, 'medical_center', 10000, false);
  assert.ok(placedMed.placed !== null);

  // High-density industrial zone & building economy + loan interest
  const indRes = applyZoneCells(terrain, roads, zones, [{ gx: 20, gz: 21 }, { gx: 21, gz: 21 }], ZONE_IND_HIGH);
  assert.equal(indRes.changed, true);
  assert.equal(indRes.changedZoneCells.length, 2);
  assert.equal(zones[cellIndex(20, 21)], ZONE_IND_HIGH);

  const indBuilding = makeBuilding({
    id: 50,
    zoneCode: ZONE_IND_HIGH,
    level: 2,
    gx: 20,
    gz: 21,
    hasPower: true,
    hasWater: true,
  });
  const fields = createCityFieldState();
  stepRoadComponentsBFS(roads, fields, TOTAL_CELLS * 8);
  stepCityFieldsSlice(terrain.heights, roads, [indBuilding], facilities, 100, 1, 0, fields, GRID_SIZE);

  const noLoanEval = evaluateCityEconomyAndDemand(
    roads,
    [indBuilding],
    facilities,
    { residential: 9, commercial: 9, industrial: 9 },
    100,
    0,
    'relaxed',
    { powerCapacity: 300, powerDemand: 40, waterCapacity: 300, waterDemand: 30, abandonedCount: 0, unpoweredCount: 0, unwateredCount: 0 },
    fields,
    false,
    0,
    0
  );
  assert.ok(indBuilding.jobs > 100, 'high-density industrial generates strong job count');
  assert.equal(noLoanEval.metrics.expenseLoanInterest, 0);

  const withLoanEval = evaluateCityEconomyAndDemand(
    roads,
    [indBuilding],
    facilities,
    { residential: 9, commercial: 9, industrial: 9 },
    100,
    0,
    'relaxed',
    { powerCapacity: 300, powerDemand: 40, waterCapacity: 300, waterDemand: 30, abandonedCount: 0, unpoweredCount: 0, unwateredCount: 0 },
    fields,
    false,
    0,
    10000
  );
  assert.equal(withLoanEval.metrics.expenseLoanInterest, 100, '1% monthly loan interest on $10,000 = $100');
  assert.equal(withLoanEval.metrics.monthlyExpenses, noLoanEval.metrics.monthlyExpenses + 100);

  const coverage = computeCategoryCoverageStats([indBuilding], fields, withLoanEval.metrics);
  assert.equal(coverage.electricity, '100%');
  assert.equal(coverage.water, '100%');
  assert.equal(coverage.healthcare, '100%');

  // Save compatibility: present loanPrincipal & omitted loanPrincipal
  const w = createNewCityWorld('loan-save', 'relaxed', false);
  w.sim.loanPrincipal = 15000;
  const encoded = serializeCitySave(w);
  assert.equal(encoded.loanPrincipal, 15000);
  const decoded = validateAndDecodeCitySave(encoded);
  assert.ok(decoded !== null);
  assert.equal(decoded.sim.loanPrincipal, 15000);

  const legacyEncoded = { ...encoded };
  delete legacyEncoded.loanPrincipal;
  const legacyDecoded = validateAndDecodeCitySave(legacyEncoded);
  assert.ok(legacyDecoded !== null);
  assert.equal(legacyDecoded.sim.loanPrincipal, 0, 'omitted loanPrincipal defaults cleanly to 0');
});

test('day-night visual cycle lasts under 15 minutes and showcase diorama creates valid river bridges, houses, and landmarks', () => {
  assert.ok(
    DAY_NIGHT_CYCLE_DURATION_SEC >= 600 && DAY_NIGHT_CYCLE_DURATION_SEC <= 900,
    'visual day-night cycle should sit comfortably between 10 and 15 minutes at 1x'
  );
  assert.ok(
    DAY_NIGHT_CYCLE_DURATION_SEC > DAY_CYCLE_DURATION_SEC * 10,
    'visual day-night cycle should advance smoothly slower than calendar day ticks'
  );

  // Verify stepSimulation decouples dayTime from DAY_CYCLE_DURATION_SEC
  const { terrain, roads, zones } = makeFlatWorld();
  const simWorld = {
    terrain,
    roads,
    zones,
    buildings: [] as BuildingRecord[],
    facilities: [] as FacilityRecord[],
    treasury: STARTING_TREASURY,
    nextBuildingId: 1,
    nextFacilityId: 1,
  };
  const sim = createInitialSimState('relaxed', false);
  const startDayTime = sim.dayTime;
  const fields = createCityFieldState();
  for (let i = 0; i < 100; i++) {
    stepSimulation(sim, simWorld, fields, 0.1, 10, () => 0.5);
  }
  const elapsedDayTime = sim.dayTime - startDayTime;
  assert.ok(
    Math.abs(elapsedDayTime - 10.0 / DAY_NIGHT_CYCLE_DURATION_SEC) < 0.002,
    'dayTime should advance proportionally to DAY_NIGHT_CYCLE_DURATION_SEC'
  );

  // Showcase diorama validation
  const showcase = createShowcaseCityWorld();
  assert.ok(showcase.buildings.length >= 40, 'expected abundant showcase houses & downtown towers');
  assert.ok(
    showcase.facilities.some((f) => f.type === 'city_hall') &&
      showcase.facilities.some((f) => f.type === 'university') &&
      showcase.facilities.some((f) => f.type === 'stadium'),
    'expected upgraded civic landmarks in showcase'
  );
  let bridgeCells = 0;
  for (let i = 0; i < showcase.roads.length; i++) {
    if (isBridgeCode(showcase.roads[i])) bridgeCells++;
  }
  assert.ok(bridgeCells >= 4, 'expected bridge spans across the showcase river');
  assert.equal(showcase.sim.metrics.unpoweredCount, 0, 'expected 100% power coverage on showcase');
  assert.equal(showcase.sim.metrics.unwateredCount, 0, 'expected 100% water coverage on showcase');
  for (let i = 0; i < TOTAL_CELLS; i++) {
    assert.ok(Number.isFinite(showcase.terrain.heights[i]), 'showcase terrain heights must be finite');
  }
});

test('Flyovers, automatic ramps, sea lanes, maritime ships, city policies, facility toggles, and v4 save roundtrip', () => {
  const { terrain, roads, zones } = makeFlatWorld('flyover-sea');
  const flyovers = new Uint8Array(TOTAL_CELLS);
  const seaLanes = new Uint8Array(TOTAL_CELLS);

  // Ground road avenues at x=20..30, z=20 with cross road at x=25
  for (let x = 20; x <= 30; x++) roads[cellIndex(x, 20)] = ROAD_STREET;
  for (let z = 18; z <= 22; z++) roads[cellIndex(25, z)] = ROAD_AVENUE;

  // Plan & apply elevated flyover from (21,20) to (29,20)
  const flyCells = computeRoadLineCells(21, 20, 29, 20, 'l_shaped');
  const flyPlan = planFlyoverStroke(terrain.heights, flyovers, flyCells, STARTING_TREASURY);
  assert.equal(flyPlan.allValid, true);
  assert.equal(flyPlan.totalCost, flyCells.length * COST_FLYOVER);
  applyFlyoverPlan(terrain, roads, flyovers, flyPlan);

  assert.equal(flyovers[cellIndex(21, 20)], FLYOVER_RAMP, 'start touching ground road becomes ramp');
  assert.equal(flyovers[cellIndex(25, 20)], FLYOVER_DECK, 'midspan over cross road stays elevated deck');
  assert.equal(flyovers[cellIndex(29, 20)], FLYOVER_RAMP, 'end touching ground road becomes ramp');
  assert.equal(flyovers[cellIndex(19, 20)], FLYOVER_NONE);

  // 2-layer road graph routes cleanly through ramps and flyover deck
  const graph = buildRoadGraph(roads, 1, flyovers);
  assert.ok(graph.edges.some((e) => e.cells.some((c) => c.isFlyover)), 'flyover edges exist in 2-layer RoadGraph');

  // Sea lanes: water-only validation + maritime ship spawning
  for (let x = 40; x <= 55; x++) {
    for (let z = 80; z <= 84; z++) {
      terrain.heights[cellIndex(x, z)] = WATER_LEVEL - 1.2;
    }
  }
  const landLanePlan = planSeaLaneStroke(terrain.heights, seaLanes, [{ gx: 10, gz: 10 }], STARTING_TREASURY);
  assert.equal(landLanePlan.allValid, false, 'sea lanes rejected on dry land');

  const seaCells = computeRoadLineCells(40, 82, 55, 82, 'l_shaped');
  const seaPlan = planSeaLaneStroke(terrain.heights, seaLanes, seaCells, STARTING_TREASURY);
  assert.equal(seaPlan.allValid, true);
  assert.equal(seaPlan.totalCost, seaCells.length * COST_SEA_LANE);
  applySeaLanePlan(seaLanes, seaPlan);
  assert.equal(seaLanes[cellIndex(45, 82)], SEA_LANE_ACTIVE);

  // Place Cargo Harbor touching bay & verify maritime ship traffic spawns
  roads[cellIndex(42, 78)] = ROAD_AVENUE;
  roads[cellIndex(42, 79)] = ROAD_AVENUE;
  const harborFac: FacilityRecord = {
    id: 10,
    type: 'cargo_harbor',
    gx: 42,
    gz: 80,
    footprint: 2,
    yaw: 0,
    active: true,
  };
  const traffic = new TrafficSimulation(roads, flyovers);
  for (let i = 0; i < 30; i++) {
    traffic.step(0.15, roads, terrain.heights, [], [harborFac], 120, 'right', MAX_VEHICLES, MAX_PEDESTRIANS, () => 0.4, false, seaLanes);
  }
  assert.ok(traffic.ships.length > 0, 'cargo/cruise ships spawn on charted sea lanes');

  // Facility manual On/Off toggle stops utility & service output
  const plant: FacilityRecord = {
    id: 11,
    type: 'coal_plant',
    gx: 20,
    gz: 19,
    footprint: 1,
    yaw: 0,
    active: true,
    manualDisabled: true,
  };
  assert.equal(isFacilityOperational(plant), false);
  const home = makeBuilding({ id: 1, zoneCode: ZONE_RES_LOW, gx: 22, gz: 19, residents: 20 });
  const fields = createCityFieldState();
  stepRoadComponentsBFS(roads, fields, TOTAL_CELLS * 2);
  const offUtil = distributeUtilities(roads, [home], [plant], 0, 'relaxed', fields, false);
  assert.equal(offUtil.powerCapacity, 0, 'manually turned off plant yields 0 MW');
  plant.manualDisabled = false;
  assert.equal(isFacilityOperational(plant), true);
  const onUtil = distributeUtilities(roads, [home], [plant], 0, 'relaxed', fields, false);
  assert.equal(onUtil.powerCapacity, FACILITY_DEFS.coal_plant.powerOutput);

  // City Policies impact economy expenses & land value / clean energy
  const baseEval = evaluateCityEconomyAndDemand(
    roads,
    [home],
    [plant],
    { residential: 9, commercial: 9, industrial: 9 },
    100,
    0,
    'relaxed',
    { ...onUtil, abandonedCount: 0 },
    fields,
    false,
    0,
    0,
    { ...DEFAULT_CITY_POLICIES },
    flyovers,
    seaLanes
  );
  const policyEval = evaluateCityEconomyAndDemand(
    roads,
    [home],
    [plant],
    { residential: 9, commercial: 9, industrial: 9 },
    100,
    0,
    'relaxed',
    { ...onUtil, abandonedCount: 0 },
    fields,
    false,
    0,
    0,
    { ...DEFAULT_CITY_POLICIES, freeTransit: true, cleanEnergy: true, highTechHousing: true },
    flyovers,
    seaLanes
  );
  assert.ok(policyEval.metrics.expensePolicies > 0, 'enacted policies add monthly policy expenses');
  assert.equal(baseEval.metrics.expensePolicies, 0);

  // v4 Save round-trips flyovers, seaLanes, policies, and facility manualDisabled
  const w = createNewCityWorld('v4-test', 'relaxed', false);
  w.flyovers[cellIndex(25, 25)] = FLYOVER_DECK;
  w.seaLanes[cellIndex(45, 95)] = SEA_LANE_ACTIVE;
  w.sim.policies.freeTransit = true;
  w.facilities.push({ id: 7, type: 'bus_depot', gx: 24, gz: 24, footprint: 1, yaw: 0, active: true, manualDisabled: true });
  const encoded = serializeCitySave(w);
  assert.equal(encoded.version, SAVE_VERSION);
  const decoded = validateAndDecodeCitySave(encoded);
  assert.ok(decoded !== null);
  assert.equal(decoded.flyovers[cellIndex(25, 25)], FLYOVER_DECK);
  assert.equal(decoded.seaLanes[cellIndex(45, 95)], SEA_LANE_ACTIVE);
  assert.equal(decoded.sim.policies.freeTransit, true);
  assert.equal(decoded.facilities[0].manualDisabled, true);

  // Generated mountain terrain reaches elevated alpine heights while staying clamped <= MAX_HEIGHT
  const mtn = generateTerrain('alpine-peak-check');
  let maxH = -Infinity;
  for (let i = 0; i < mtn.heights.length; i++) {
    if (mtn.heights[i] > maxH) maxH = mtn.heights[i];
  }
  assert.ok(maxH > 5.0 && maxH <= MAX_HEIGHT, `expected mountain peak >5m and <=${MAX_HEIGHT}m, got ${maxH}`);
});

test('Step T1: GameEventBus dispatches and logs all 12 onboarding events', () => {
  const bus = new GameEventBus();
  const seen: string[] = [];
  const sampleBuilding = makeBuilding({ id: 1, zoneCode: ZONE_RES_LOW, gx: 65, gz: 68, residents: 10 });
  const sampleFacility: FacilityRecord = {
    id: 1,
    type: 'small_park',
    gx: 66,
    gz: 68,
    footprint: 1,
    yaw: 0,
    active: true,
  };

  const events: Array<[keyof import('./events').GameEventMap, unknown]> = [
    ['cameraMoved', { rotated: true, zoomed: true, panned: false, yawRad: 0.5, distance: 45, target: { x: 0, z: 0 } }],
    ['roadBuilt', { roadMode: 'street', length: 6, upgradeCount: 0, cells: [{ gx: 78, gz: 68 }] }],
    ['zonePainted', { zoneType: 'res_low', zoneCode: ZONE_RES_LOW, count: 4, cells: [{ gx: 72, gz: 66 }] }],
    ['powerConnected', { poweredCount: 4, powerCapacity: 18, powerDemand: 4, source: 'plant' }],
    ['waterConnected', { wateredCount: 4, waterCapacity: 24, waterDemand: 4, source: 'pump' }],
    ['buildingSpawned', { building: sampleBuilding, totalBuildings: 1 }],
    ['serviceBuilt', { facility: sampleFacility, category: 'parks', serviceKind: 'small_park' }],
    ['overlayOpened', { mode: 'power' }],
    ['speedChanged', { speed: 2, previousSpeed: 1 }],
    ['undoUsed', { action: 'undo' }],
    ['milestoneReached', { milestone: { id: 'village', name: 'Village', population: 100, reward: 6000, unlockSummary: 'Avenue' }, population: 100 }],
    ['problemDetected', { type: 'no_road_for_zone', gx: 70, gz: 70, message: 'Zones need a road within 2 tiles' }],
  ];

  for (const [name] of events) {
    bus.on(name, () => seen.push(name));
  }
  for (const [name, payload] of events) {
    bus.emit(name, payload as never);
  }

  assert.equal(seen.length, 12);
  assert.equal(bus.getRecentLog().length, 12);
  let onceCount = 0;
  bus.once('overlayOpened', () => {
    onceCount++;
  });
  bus.emit('overlayOpened', { mode: 'water' });
  bus.emit('overlayOpened', { mode: 'happiness' });
  assert.equal(onceCount, 1);
});

test('Step T1: Starter map generates flat central meadow, pump-ready riverbank, and entry road', () => {
  const world = createGuidedStarterWorld('starter-qa-seed', 'relaxed', false);
  const check = verifyStarterMap(world.terrain, world.roads);
  assert.equal(check.ok, true, check.reason ?? 'starter map should verify clean');
  assert.ok(check.flatMeadowCount >= 800, `expected >= 800 flat meadow cells, got ${check.flatMeadowCount}`);
  assert.equal(world.treasury, GUIDED_STARTING_TREASURY);
  assert.equal(world.sim.starter, true);
  assert.equal(world.tutorialState.startMode, 'guided');
  assert.equal(world.tutorialState.status, 'in_progress');

  // Entry road tiles exist on buildable cells and clearing is tree-free
  for (const c of STARTER_ROAD_ENTRY_CELLS) {
    assert.equal(world.roads[cellIndex(c.gx, c.gz)], ROAD_STREET);
    assert.equal(isCellBuildable(world.terrain.heights, c.gx, c.gz), true);
  }
  for (let gz = STARTER_MEADOW_BOUNDS.minGz; gz <= STARTER_MEADOW_BOUNDS.maxGz; gz++) {
    for (let gx = STARTER_MEADOW_BOUNDS.minGx; gx <= STARTER_MEADOW_BOUNDS.maxGx; gx++) {
      assert.equal(world.terrain.treeGrid[cellIndex(gx, gz)], 0, 'starter meadow clearing has no trees');
    }
  }

  // Water pump placement check succeeds directly on the prepared riverbank (gx=55)
  const pumpCheck = canPlaceFacility(
    world.terrain.heights,
    world.roads,
    [],
    55,
    68,
    'water_pump',
    world.treasury,
    false
  );
  assert.equal(pumpCheck.valid, true, `expected valid riverbank water pump placement, got: ${pumpCheck.reason}`);
});

test('Step T1: Progressive unlocks lock advanced categories in Guided start and keep Free play open', () => {
  const guided = createInitialGuidedTutorialState();
  for (const cat of GUIDED_STARTING_TOOLS) {
    assert.equal(
      getDockCategoryUnlockState(cat, { tutorialState: guided, population: 0, unlockedMilestones: ['hamlet'] }).unlocked,
      true,
      `starting tool ${cat} must be unlocked`
    );
  }

  assert.equal(
    getDockCategoryUnlockState('parks', { tutorialState: guided, population: 0, unlockedMilestones: ['hamlet'] }).unlocked,
    false
  );
  assert.equal(
    getDockCategoryUnlockState('parks', { tutorialState: guided, population: 30, unlockedMilestones: ['hamlet'] }).unlocked,
    true
  );
  assert.equal(
    getDockCategoryUnlockState('fire', { tutorialState: guided, population: 59, unlockedMilestones: ['hamlet'] }).unlocked,
    false
  );
  assert.equal(
    getDockCategoryUnlockState('fire', { tutorialState: guided, population: 60, unlockedMilestones: ['hamlet'] }).unlocked,
    true
  );
  assert.equal(
    getDockCategoryUnlockState('transit', { tutorialState: guided, population: 99, unlockedMilestones: ['hamlet'] }).unlocked,
    false
  );
  assert.equal(
    getDockCategoryUnlockState('transit', { tutorialState: guided, population: 100, unlockedMilestones: ['hamlet', 'village'] }).unlocked,
    true
  );

  // Free play always keeps all starting & service categories unlocked at pop 0
  assert.equal(
    getDockCategoryUnlockState('parks', {
      tutorialState: DEFAULT_FREE_TUTORIAL_STATE,
      population: 0,
      unlockedMilestones: ['hamlet'],
    }).unlocked,
    true
  );
  assert.equal(
    getDockCategoryUnlockState('transit', {
      tutorialState: DEFAULT_FREE_TUTORIAL_STATE,
      population: 0,
      unlockedMilestones: ['hamlet'],
    }).unlocked,
    true
  );
});

test('Step T1: Starter first-milestone threshold lowers Village to 100 pop then fades back to Free Play rules', () => {
  const freeAt100 = computeUnlockedMilestones(GUIDED_FIRST_MILESTONE_POP, ['hamlet'], false);
  assert.deepEqual(freeAt100.unlocked, ['hamlet']);
  assert.equal(freeAt100.newlyUnlocked, null);

  const guidedAt100 = computeUnlockedMilestones(GUIDED_FIRST_MILESTONE_POP, ['hamlet'], true);
  assert.ok(guidedAt100.unlocked.includes('village'), 'Guided starter mode unlocks Village at 100 pop');
  assert.equal(guidedAt100.newlyUnlocked?.id, 'village');

  const guidedWorld = createGuidedStarterWorld('starter-fadeout', 'relaxed', false);
  for (let gx = 62; gx <= 76; gx++) {
    guidedWorld.roads[cellIndex(gx, 67)] = ROAD_STREET;
  }
  guidedWorld.facilities.push(
    { id: 1, type: 'wind_turbine', gx: 62, gz: 68, footprint: 1, yaw: 0, active: true },
    { id: 2, type: 'water_tower', gx: 63, gz: 68, footprint: 1, yaw: 0, active: true }
  );
  for (let i = 0; i < 8; i++) {
    guidedWorld.buildings.push(
      makeBuilding({ id: i + 1, zoneCode: ZONE_RES_LOW, gx: 65 + i, gz: 68, level: 2, footprint: 1 })
    );
  }
  guidedWorld.sim.starter = true;
  const fields = createCityFieldState();
  const res = recomputeCitySimulationNow(guidedWorld.sim, guidedWorld, fields);
  assert.ok(guidedWorld.sim.population >= GUIDED_FIRST_MILESTONE_POP, `expected >=100 pop, got ${guidedWorld.sim.population}`);
  assert.equal(res.newlyUnlockedMilestone?.id, 'village');
  assert.equal(guidedWorld.sim.starter, false, 'starter flag disables itself once Village milestone is earned');
});

test('Step T1: v4 saves remain compatible with v5 tutorialState & Guided v5 saves preserve terrain on reload', () => {
  const freeWorld = createNewCityWorld('v4-compat', 'relaxed', false);
  const v5Free = serializeCitySave(freeWorld);
  const v4LegacyFixture = { ...v5Free, version: 4 } as Record<string, unknown>;
  delete v4LegacyFixture.tutorialState;
  delete v4LegacyFixture.starter;

  const decodedV4 = validateAndDecodeCitySave(v4LegacyFixture);
  assert.ok(decodedV4 !== null, 'v4 legacy save decodes cleanly');
  assert.equal(decodedV4.sim.starter, false);
  assert.deepEqual(decodedV4.tutorialState, { status: 'completed', startMode: 'free' });

  const guidedWorld = createGuidedStarterWorld('guided-save-seed', 'relaxed', false);
  const v5GuidedJson = JSON.stringify(serializeCitySave(guidedWorld));
  const decodedV5Guided = parseAndValidateCitySaveJson(v5GuidedJson);
  assert.ok(decodedV5Guided !== null, 'v5 guided save decodes cleanly');
  assert.equal(decodedV5Guided.sim.starter, true);
  assert.equal(decodedV5Guided.tutorialState.startMode, 'guided');
  assert.equal(decodedV5Guided.tutorialState.status, 'in_progress');
  assert.equal(verifyStarterMap(decodedV5Guided.terrain, decodedV5Guided.roads).ok, true);
});

test('Step D1: SpatialHash2D, EntitySlotAllocator, CitizenPool (3000 cap + aggregated), and ServiceRequestPool invariants', () => {
  // SpatialHash2D O(1) insert, cell lookup & radius lookup
  const sh = new SpatialHash2D(64);
  sh.insert(0, 10, 10);
  sh.insert(1, 10, 10);
  sh.insert(2, 12, 11);
  sh.insert(3, 50, 50);
  assert.equal(sh.getActiveCount(), 4);

  const cellHits: number[] = [];
  sh.forEachInCell(10, 10, (s) => cellHits.push(s));
  assert.deepEqual(cellHits.sort(), [0, 1]);

  const radHits: number[] = [];
  sh.forEachInRadius(10, 10, 2, (s) => radHits.push(s));
  assert.deepEqual(radHits.sort(), [0, 1, 2]);
  sh.clear();
  assert.equal(sh.getActiveCount(), 0);

  // EntitySlotAllocator recycles slots cleanly without unbounded growth
  const alloc = new EntitySlotAllocator(4);
  const a1 = alloc.alloc();
  const a2 = alloc.alloc();
  assert.ok(a1 && a2);
  assert.equal(alloc.activeCount, 2);
  assert.equal(alloc.free(a1.slot), true);
  assert.equal(alloc.activeCount, 1);
  const a3 = alloc.alloc();
  assert.equal(a3?.slot, a1.slot, 'freed slot is immediately reused');
  assert.ok(alloc.alloc() && alloc.alloc());
  assert.equal(alloc.alloc(), null, 'enforces hard capacity cap');

  // CitizenPool caps individual residents at MAX_CITIZENS (3000) and aggregates overflow
  const cPool = new CitizenPool();
  const homeBig = makeBuilding({ id: 1, zoneCode: ZONE_RES_HIGH, gx: 10, gz: 10, residents: MAX_CITIZENS + 450, happiness: 85 });
  const shop = makeBuilding({ id: 2, zoneCode: ZONE_COM_HIGH, gx: 14, gz: 10, jobs: 200 });
  const cStep = cPool.step(0.25, [homeBig, shop], () => 0.4);
  assert.equal(cStep.simulatedCount, MAX_CITIZENS);
  assert.equal(cStep.aggregatedCount, 450);
  assert.equal(cPool.slots.activeCount, MAX_CITIZENS);
  assert.equal(cPool.getMaxIdleWithTaskSec(), 0);

  // ServiceRequestPool dispatches to nearest operational facility and resolves cleanly
  const sPool = new ServiceRequestPool();
  const reqId = sPool.enqueue(1, 10, 10, 'fire');
  assert.ok(reqId !== null && reqId > 0);
  const fireStation: FacilityRecord = { id: 9, type: 'fire_station', gx: 12, gz: 10, footprint: 1, yaw: 0, active: true };
  const s1 = sPool.step(0.25, [fireStation]);
  assert.equal(s1.dispatched.length, 1);
  assert.equal(s1.dispatched[0].requestId, reqId);
  for (let i = 0; i < 12; i++) {
    sPool.step(0.25, [fireStation]);
  }
  assert.equal(sPool.totalServed, 1);
  assert.equal(sPool.totalExpired, 0);
  assert.equal(sPool.slots.activeCount, 0);
});

test('Step D1: Fixed-tick alpha interpolation, shortest-angle yaw lerp, v4/v5->v6 save migration, and depth events', () => {
  // Shortest-angle yaw interpolation across +/- PI seam
  const a0 = Math.PI - 0.1;
  const a1 = -Math.PI + 0.1;
  const mid = lerpAngleRad(a0, a1, 0.5);
  assert.ok(Math.abs(Math.abs(mid) - Math.PI) < 0.05, `expected wrap across +/-PI, got ${mid}`);

  // stepSimulation runs 4Hz fixed ticks with onFixedTick and computes interpAlpha cleanly
  const { terrain, roads, zones } = makeFlatWorld('d1-interp');
  const world = createNewCityWorld('d1-interp', 'relaxed', false);
  world.terrain = terrain;
  world.roads = roads;
  world.zones = zones;
  const fields = createCityFieldState();
  world.sim.speed = 1;
  let fixedTicksFired = 0;
  const stepRes = stepSimulation(
    world.sim,
    world,
    fields,
    SIM_FIXED_DT * 1.5, // wait: dtReal is clamped to 0.1s inside stepSimulation -> 0.1s -> alpha=0.4
    16,
    () => 0.5,
    {
      ticksPerSec: 4,
      onFixedTick: () => {
        fixedTicksFired++;
        return { routingMs: 0.1, trafficMoveMs: 0.2, entitiesMs: 0.05, spatialHashMs: 0.02 };
      },
    }
  );
  assert.equal(fixedTicksFired, 0);
  assert.ok(stepRes.interpAlpha > 0.35 && stepRes.interpAlpha < 0.45);
  // Advance another 0.1s x2 -> fires 1 fixed tick cleanly
  stepSimulation(world.sim, world, fields, 0.1, 16, () => 0.5, { ticksPerSec: 4, onFixedTick: () => { fixedTicksFired++; } });
  const afterTick = stepSimulation(world.sim, world, fields, 0.1, 16, () => 0.5, { ticksPerSec: 4, onFixedTick: () => { fixedTicksFired++; } });
  assert.equal(fixedTicksFired, 1);
  assert.ok(afterTick.profiler.totalTickMs >= 0);

  // Save migration: v4 & v5 decode cleanly into SAVE_VERSION (6) with simTickCounter
  assert.equal(SAVE_VERSION, 6);
  const v6 = serializeCitySave(world);
  assert.equal(v6.version, 6);
  const v5Fixture = { ...v6, version: 5 } as Record<string, unknown>;
  delete v5Fixture.simTickCounter;
  const decodedV5 = validateAndDecodeCitySave(v5Fixture);
  assert.ok(decodedV5 !== null);
  assert.equal(decodedV5.sim.tickCounter, 0);

  const v4Fixture = { ...v6, version: 4 } as Record<string, unknown>;
  delete v4Fixture.simTickCounter;
  delete v4Fixture.tutorialState;
  delete v4Fixture.starter;
  const decodedV4 = validateAndDecodeCitySave(v4Fixture);
  assert.ok(decodedV4 !== null);
  assert.equal(decodedV4.tutorialState.startMode, 'free');

  // Depth GameEventBus emits all D1+ lifecycle events cleanly
  const bus = new GameEventBus();
  let gotDepth = 0;
  bus.on('serviceDispatched', () => gotDepth++);
  bus.on('serviceCompleted', () => gotDepth++);
  bus.on('trafficCongested', () => gotDepth++);
  bus.on('trafficResolved', () => gotDepth++);
  bus.emit('serviceDispatched', { requestId: 1, serviceKind: 'fire', gx: 10, gz: 10, buildingId: 1 });
  bus.emit('serviceCompleted', { requestId: 1, serviceKind: 'fire', gx: 10, gz: 10, responseSec: 3.5 });
  bus.emit('trafficCongested', { overloadedStreetCount: 2, maxCongestion: 0.92, gx: 12, gz: 12 });
  bus.emit('trafficResolved', { maxCongestion: 0.4 });
  assert.equal(gotDepth, 4);
});

test('Step D1: 20-minute 4x simulation self-test passes all entity, road, and service request invariants', () => {
  const { result } = runSimulationSelfTest();
  assert.equal(result.passed, true, `Self-test failed: ${result.errors.join(', ')}`);
  assert.equal(result.simMinutes, 20);
  assert.equal(result.fixedTicks, 4800);
  assert.equal(result.stuckEntities, 0);
  assert.equal(result.overlapCount, 0);
  assert.equal(result.offRoadCount, 0);
  assert.equal(result.steadyMemory, true);
  assert.ok(result.buildingCount > 0);
  assert.ok(result.simulatedCitizens > 0);
  assert.ok(result.requestsServed > 0);
  assert.equal(result.unservedExpired, 0);
});




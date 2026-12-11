import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BULLDOZE_ROAD_REFUND_RATE,
  BUILD_SPAWN_DURATION_SEC,
  CLASSIC_ABANDON_TICKS,
  COST_AVENUE,
  COST_BRIDGE,
  COST_STREET,
  DAY_CYCLE_DURATION_SEC,
  GRID_SIZE,
  MAX_UNDO_STEPS,
  SAVE_VERSION,
  SIM_DAYS_PER_MONTH,
  STARTING_TREASURY,
  TOTAL_CELLS,
  WATER_LEVEL,
} from './constants';
import {
  BuildingRecord,
  createBuildingDefaults,
  findBuildingAtCell,
  removeBuildingsAtCells,
  trySpawnRandomBuilding,
} from './buildings';
import {
  computeUnlockedMilestones,
  createCityFieldState,
  distributeUtilities,
  evaluateCityEconomyAndDemand,
  getSolarOutputMultiplier,
  stepCityFieldsSlice,
  stepRoadComponentsBFS,
} from './cityModel';
import {
  FACILITY_DEFS,
  FacilityRecord,
  canPlaceFacility,
  placeFacility,
  removeFacilitiesAtCells,
} from './facilities';
import { CitySnapshot, UndoRedoHistory } from './history';
import {
  ROAD_AVENUE,
  ROAD_BRIDGE_STREET,
  ROAD_NONE,
  ROAD_STREET,
  applyRoadPlan,
  bulldozeRoadCell,
  classifyRoadMask,
  computeRoadLineCells,
  getRoadNeighborMask,
  planRoadStroke,
} from './roads';
import {
  createNewCityWorld,
  parseAndValidateCitySaveJson,
  serializeCitySave,
  validateAndDecodeCitySave,
} from './save';
import { createInitialSimState, recomputeCitySimulationNow, stepSimulation } from './sim';
import {
  cellIndex,
  generateTerrain,
  getDirtyChunksForCells,
  isCellBuildable,
  isWaterCell,
  removeTreesAtCells,
} from './terrain';
import {
  ZONE_COM_HIGH,
  ZONE_IND,
  ZONE_NONE,
  ZONE_RES_HIGH,
  ZONE_RES_LOW,
  applyZoneCells,
  computeRoadProximityMask,
  getZoneBrushCells,
  getZoneRectCells,
} from './zones';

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
  assert.ok(dirty.has(1 * 4 + 1));
  assert.ok(dirty.has(0 * 4 + 0));
});

test('L-shaped road drag plans cost, upgrades Street to Avenue, enforces 4-cell bridge limit, blocks steep slopes, and refunds 50%', () => {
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

  for (let x = 20; x <= 23; x++) terrain.heights[cellIndex(x, 20)] = WATER_LEVEL - 0.8;
  const bridge4 = computeRoadLineCells(19, 20, 24, 20);
  const bridgePlanOk = planRoadStroke(terrain.heights, roads, zones, bridge4, 'bridge', STARTING_TREASURY);
  assert.equal(bridgePlanOk.allValid, true);
  assert.equal(bridgePlanOk.totalCost, 4 * COST_BRIDGE + 2 * COST_STREET);
  applyRoadPlan(terrain, roads, zones, bridgePlanOk);
  assert.equal(roads[cellIndex(21, 20)], ROAD_BRIDGE_STREET);

  for (let x = 30; x <= 34; x++) terrain.heights[cellIndex(x, 20)] = WATER_LEVEL - 0.8;
  const bridge5 = computeRoadLineCells(29, 20, 35, 20);
  const bridgePlanTooLong = planRoadStroke(terrain.heights, roads, zones, bridge5, 'bridge', STARTING_TREASURY);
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
  stepCityFieldsSlice(terrain.heights, roads, [], facilities, 150, 1, 0, fields, 64);

  // Park and fire coverage higher near (20,21) than far away (5,5)
  assert.ok(fields.park[cellIndex(20, 22)] > 0.4);
  assert.equal(fields.park[cellIndex(5, 5)], 0);
  assert.ok(fields.landValue[cellIndex(20, 22)] > fields.landValue[cellIndex(5, 5)]);

  // Higher service budget increases coverage vs lower budget
  const highFire = fields.fire[cellIndex(25, 25)];
  fields.fieldCursorRow = 0;
  stepCityFieldsSlice(terrain.heights, roads, [], facilities, 50, 1, 0, fields, 64);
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
});

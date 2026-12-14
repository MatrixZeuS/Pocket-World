import { createCityFieldState, markRoadNetworkDirty } from './cityModel';
import {
  MAX_CITIZENS,
  MAX_PEDESTRIANS,
  MAX_SERVICE_REQUESTS,
  MAX_SHIPS,
  MAX_VEHICLES,
  SIM_FIXED_DT,
  WATER_LEVEL,
} from './constants';
import {
  CitizenPool,
  ServiceRequestKind,
  ServiceRequestPool,
} from './entityPools';
import { type FacilityType, placeFacility } from './facilities';
import {
  FLYOVER_NONE,
  ROAD_NONE,
  applyRoadPlan,
  applySeaLanePlan,
  computeRoadLineCells,
  planRoadStroke,
  planSeaLaneStroke,
} from './roads';
import { CityWorldData, createNewCityWorld } from './save';
import { computeSimulationChecksum } from './showcase';
import { recomputeCitySimulationNow, stepSimulation } from './sim';
import { cellIndex } from './terrain';
import { TrafficSimulation } from './traffic';
import {
  ZONE_COM_HIGH,
  ZONE_COM_LOW,
  ZONE_IND,
  ZONE_RES_HIGH,
  ZONE_RES_LOW,
  applyZoneCells,
  getZoneRectCells,
} from './zones';

export interface SimSelfTestResult {
  passed: boolean;
  seed: string;
  simMinutes: number;
  fixedTicks: number;
  population: number;
  buildingCount: number;
  activeVehicles: number;
  activePedestrians: number;
  activeShips: number;
  simulatedCitizens: number;
  aggregatedCitizens: number;
  requestsCreated: number;
  requestsDispatched: number;
  requestsServed: number;
  unservedExpired: number;
  stuckEntities: number;
  maxCitizenIdleSec: number;
  maxVehicleIdleSec: number;
  maxRequestWaitSec: number;
  overlapCount: number;
  offRoadCount: number;
  steadyMemory: boolean;
  heapMbMin5: number | null;
  heapMbEnd: number | null;
  avgTickMs: number;
  maxTickMs: number;
  simChecksum: string;
  errors: string[];
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Builds a deterministic seeded test city with interconnected road loops, water pump,
 * power plant, fire/police/medical/garbage services, park, sea lane + harbor,
 * and zoned R/C/I blocks ready to grow cleanly across 20 simulated minutes.
 */
export function createSelfTestCityWorld(seed = 'selftest-metro-1'): CityWorldData {
  const world = createNewCityWorld(seed, 'relaxed', true);
  world.treasury = 500_000;

  // Prepare flat central buildable district (gx 44..84, gz 46..82) + water bay at gz 84..88
  for (let gz = 44; gz <= 84; gz++) {
    for (let gx = 42; gx <= 86; gx++) {
      world.terrain.heights[cellIndex(gx, gz)] = 0.65;
    }
  }
  for (let gz = 85; gz <= 92; gz++) {
    for (let gx = 42; gx <= 86; gx++) {
      world.terrain.heights[cellIndex(gx, gz)] = WATER_LEVEL - 1.4;
    }
  }

  // Clear trees inside test district
  const clearCoords = new Set<number>();
  for (let gz = 44; gz <= 92; gz++) {
    for (let gx = 42; gx <= 86; gx++) {
      clearCoords.add(cellIndex(gx, gz));
      world.terrain.treeGrid[cellIndex(gx, gz)] = 0;
    }
  }
  world.terrain.trees = world.terrain.trees.filter(
    (t) => !clearCoords.has(cellIndex(t.gx, t.gz))
  );

  // Build clean 3x3 interconnected avenue + street road grid
  const drawRoad = (x0: number, z0: number, x1: number, z1: number, mode: 'street' | 'avenue') => {
    const line = computeRoadLineCells(x0, z0, x1, z1, 'l_shaped');
    const plan = planRoadStroke(
      world.terrain.heights,
      world.roads,
      world.zones,
      line,
      mode,
      world.treasury,
      true
    );
    applyRoadPlan(world.terrain, world.roads, world.zones, plan);
  };

  drawRoad(48, 52, 78, 52, 'avenue');
  drawRoad(48, 60, 78, 60, 'avenue');
  drawRoad(48, 68, 78, 68, 'street');
  drawRoad(48, 76, 78, 76, 'street');

  drawRoad(48, 52, 48, 76, 'avenue');
  drawRoad(58, 52, 58, 76, 'street');
  drawRoad(68, 52, 68, 76, 'street');
  drawRoad(78, 52, 78, 76, 'avenue');
  // Harbor approach road to bay shoreline (gz=84)
  drawRoad(58, 76, 58, 84, 'street');

  // Sea lane along bay & cargo harbor on shoreline
  const seaCells = computeRoadLineCells(46, 88, 78, 88, 'l_shaped');
  const seaPlan = planSeaLaneStroke(world.terrain.heights, world.seaLanes, seaCells, world.treasury, true);
  applySeaLanePlan(world.seaLanes, seaPlan);

  const placeFac = (type: FacilityType, gx: number, gz: number) => {
    const res = placeFacility(
      world.terrain,
      world.roads,
      world.zones,
      world.buildings,
      world.facilities,
      world.nextFacilityId,
      gx,
      gz,
      type,
      world.treasury,
      true
    );
    if (res.placed) {
      world.nextFacilityId = res.nextId;
    }
  };

  // Essential utilities & civic services so every request kind has an operational facility
  placeFac('coal_plant', 47, 54);
  placeFac('coal_plant', 47, 56);
  placeFac('coal_plant', 47, 58);
  placeFac('water_pump', 57, 84);
  placeFac('fire_station', 59, 61);
  placeFac('police_station', 61, 61);
  placeFac('hospital', 63, 61);
  placeFac('garbage_depot', 47, 62);
  placeFac('small_park', 60, 58);
  placeFac('cargo_harbor', 59, 83);

  // Zoned districts inside road blocks
  applyZoneCells(world.terrain, world.roads, world.zones, getZoneRectCells(50, 54, 56, 58), ZONE_RES_LOW);
  applyZoneCells(world.terrain, world.roads, world.zones, getZoneRectCells(60, 54, 66, 57), ZONE_RES_HIGH);
  applyZoneCells(world.terrain, world.roads, world.zones, getZoneRectCells(70, 54, 76, 58), ZONE_COM_LOW);
  applyZoneCells(world.terrain, world.roads, world.zones, getZoneRectCells(50, 62, 56, 66), ZONE_RES_LOW);
  applyZoneCells(world.terrain, world.roads, world.zones, getZoneRectCells(70, 62, 76, 66), ZONE_COM_HIGH);
  applyZoneCells(world.terrain, world.roads, world.zones, getZoneRectCells(50, 70, 56, 74), ZONE_RES_HIGH);
  applyZoneCells(world.terrain, world.roads, world.zones, getZoneRectCells(60, 70, 66, 74), ZONE_IND);
  applyZoneCells(world.terrain, world.roads, world.zones, getZoneRectCells(70, 70, 76, 74), ZONE_IND);

  return world;
}

/**
 * Runs 20 simulated minutes at 4x speed (4,800 fixed 4Hz ticks) and asserts
 * zero stuck entities, zero vehicle overlaps/off-road escapes, steady memory,
 * and 100% service request completion.
 */
export function runSimulationSelfTest(
  inputWorld?: CityWorldData
): {
  result: SimSelfTestResult;
  world: CityWorldData;
  trafficSim: TrafficSimulation;
  citizenPool: CitizenPool;
  serviceRequests: ServiceRequestPool;
} {
  const world = inputWorld ?? createSelfTestCityWorld();
  const fields = createCityFieldState();
  markRoadNetworkDirty(fields);
  recomputeCitySimulationNow(world.sim, world, fields);

  const trafficSim = new TrafficSimulation(world.roads, world.flyovers);
  const citizenPool = new CitizenPool();
  const serviceRequests = new ServiceRequestPool();
  const rand = mulberry32(20261214);

  const SIM_MINUTES = 20;
  const TOTAL_SIM_SEC = SIM_MINUTES * 60; // 1200s
  const FIXED_TICKS = Math.round(TOTAL_SIM_SEC / SIM_FIXED_DT); // 4800 ticks
  // At 4x speed, dtReal = 0.0625s produces exactly 0.25s sim time = 1 fixed tick per step
  const STEP_REAL_DT = SIM_FIXED_DT / 4;
  (world.sim as { speed: number }).speed = 4;

  const SERVICE_KINDS: ReadonlyArray<ServiceRequestKind> = [
    'fire',
    'police',
    'medical',
    'garbage',
  ];

  const errors: string[] = [];
  let totalTickMsAccum = 0;
  let maxTickMs = 0;
  let heapMbMin5: number | null = null;
  const readHeapMb = (): number | null => {
    const perf = typeof performance !== 'undefined'
      ? (performance as unknown as { memory?: { usedJSHeapSize: number } })
      : null;
    if (perf?.memory?.usedJSHeapSize) {
      return Number((perf.memory.usedJSHeapSize / (1024 * 1024)).toFixed(2));
    }
    return null;
  };

  for (let tick = 1; tick <= FIXED_TICKS; tick++) {
    const res = stepSimulation(world.sim, world, fields, STEP_REAL_DT, 16, rand, {
      commutePenalty: trafficSim.getStats().commutePenalty,
      trafficOverloaded: trafficSim.getStats().overloadedStreetCount > 0,
      liveCellCongestion: trafficSim.cellCongestion,
      ticksPerSec: 4,
      onFixedTick: (fixedDt) => {
        trafficSim.step(
          fixedDt,
          world.roads,
          world.terrain.heights,
          world.buildings,
          world.facilities,
          world.sim.population,
          world.settings.driveSide,
          MAX_VEHICLES,
          MAX_PEDESTRIANS,
          rand,
          false,
          world.seaLanes
        );

        const tEnt0 = performance.now();
        citizenPool.step(fixedDt, world.buildings, rand);

        // Schedule periodic service requests up to 45s before end of test so final requests finish cleanly
        if (tick <= FIXED_TICKS - 180 && tick % 40 === 0 && world.buildings.length > 0) {
          const b = world.buildings[(tick / 40) % world.buildings.length];
          const kind = SERVICE_KINDS[((tick / 40) | 0) % SERVICE_KINDS.length];
          serviceRequests.enqueue(b.id, b.gx, b.gz, kind);
        }
        serviceRequests.step(fixedDt, world.facilities);
        const entitiesMs = performance.now() - tEnt0;

        return {
          routingMs: trafficSim.lastProfiler.routingMs,
          trafficMoveMs: trafficSim.lastProfiler.trafficMoveMs,
          spatialHashMs: trafficSim.lastProfiler.spatialHashMs,
          entitiesMs,
        };
      },
    });

    totalTickMsAccum += res.profiler.totalTickMs;
    if (res.profiler.totalTickMs > maxTickMs) {
      maxTickMs = res.profiler.totalTickMs;
    }

    if (tick === Math.floor(FIXED_TICKS * 0.25)) {
      heapMbMin5 = readHeapMb();
    }
  }

  const heapMbEnd = readHeapMb();

  // Assert 0 stuck entities (idle with task > 60s)
  let stuckEntities = 0;
  let maxVehicleIdleSec = 0;
  let offRoadCount = 0;
  for (let i = 0; i < trafficSim.vehicles.length; i++) {
    const v = trafficSim.vehicles[i];
    if (v.idleWithTaskSec > maxVehicleIdleSec) maxVehicleIdleSec = v.idleWithTaskSec;
    if (v.idleWithTaskSec > 60) stuckEntities++;
    const idx = cellIndex(v.gx, v.gz);
    if (world.roads[idx] === ROAD_NONE && world.flyovers[idx] === FLYOVER_NONE) {
      offRoadCount++;
    }
  }

  const maxCitizenIdleSec = citizenPool.getMaxIdleWithTaskSec();
  if (maxCitizenIdleSec > 60) {
    for (let s = 0; s < citizenPool.capacity; s++) {
      if (
        citizenPool.slots.alive[s] === 1 &&
        citizenPool.taskKind[s] === 1 &&
        citizenPool.idleWithTaskSec[s] > 60
      ) {
        stuckEntities++;
      }
    }
  }

  const maxRequestWaitSec = serviceRequests.getMaxPendingWaitSec();
  if (maxRequestWaitSec > 60) {
    stuckEntities++;
  }

  // Assert 0 same-lane vehicle overlaps on active road segments
  let overlapCount = 0;
  const laneDistByKey = new Map<string, number[]>();
  for (let i = 0; i < trafficSim.vehicles.length; i++) {
    const v = trafficSim.vehicles[i];
    if (v.waitingForRoute || v.stepIndex >= v.route.length) continue;
    const step = v.route[v.stepIndex];
    const edge = trafficSim.graph.edges[step.edgeId];
    if (!edge || v.distOnEdge < 0.35) continue;
    const lane = edge.lanes >= 2 ? v.laneSlot : 0;
    const key = `${step.edgeId}_${step.forward ? 1 : 0}_${lane}`;
    let list = laneDistByKey.get(key);
    if (!list) {
      list = [];
      laneDistByKey.set(key, list);
    }
    list.push(v.distOnEdge);
  }
  for (const dists of laneDistByKey.values()) {
    if (dists.length < 2) continue;
    dists.sort((a, b) => a - b);
    for (let i = 1; i < dists.length; i++) {
      if (dists[i] - dists[i - 1] < 0.12) {
        overlapCount++;
      }
    }
  }

  const stats = trafficSim.getStats();
  const poolCapsOk =
    trafficSim.vehicles.length <= MAX_VEHICLES &&
    trafficSim.pedestrians.length <= MAX_PEDESTRIANS &&
    trafficSim.ships.length <= MAX_SHIPS &&
    citizenPool.slots.activeCount <= MAX_CITIZENS &&
    serviceRequests.slots.activeCount <= MAX_SERVICE_REQUESTS;

  const heapGrowthOk =
    heapMbMin5 === null ||
    heapMbEnd === null ||
    heapMbEnd - heapMbMin5 <= Math.max(24, heapMbMin5 * 0.5);
  const steadyMemory = poolCapsOk && heapGrowthOk;

  if (stuckEntities > 0) errors.push(`stuckEntities=${stuckEntities}`);
  if (overlapCount > 0) errors.push(`overlapCount=${overlapCount}`);
  if (offRoadCount > 0) errors.push(`offRoadCount=${offRoadCount}`);
  if (!steadyMemory) errors.push('memory/pool bounds exceeded');
  if (serviceRequests.totalServed === 0) errors.push('no service requests served');
  if (serviceRequests.totalExpired > 0) errors.push(`unservedExpired=${serviceRequests.totalExpired}`);
  if (world.buildings.length === 0) errors.push('no buildings spawned');

  const result: SimSelfTestResult = {
    passed: errors.length === 0,
    seed: world.terrain.seed,
    simMinutes: SIM_MINUTES,
    fixedTicks: FIXED_TICKS,
    population: Math.round(world.sim.population),
    buildingCount: world.buildings.length,
    activeVehicles: stats.activeVehicles,
    activePedestrians: stats.activePedestrians,
    activeShips: stats.activeShips,
    simulatedCitizens: citizenPool.slots.activeCount,
    aggregatedCitizens: citizenPool.aggregatedResidents,
    requestsCreated: serviceRequests.totalCreated,
    requestsDispatched: serviceRequests.totalDispatched,
    requestsServed: serviceRequests.totalServed,
    unservedExpired: serviceRequests.totalExpired,
    stuckEntities,
    maxCitizenIdleSec: Number(maxCitizenIdleSec.toFixed(2)),
    maxVehicleIdleSec: Number(maxVehicleIdleSec.toFixed(2)),
    maxRequestWaitSec: Number(maxRequestWaitSec.toFixed(2)),
    overlapCount,
    offRoadCount,
    steadyMemory,
    heapMbMin5,
    heapMbEnd,
    avgTickMs: Number((totalTickMsAccum / FIXED_TICKS).toFixed(3)),
    maxTickMs: Number(maxTickMs.toFixed(3)),
    simChecksum: computeSimulationChecksum(world),
    errors,
  };

  return { result, world, trafficSim, citizenPool, serviceRequests };
}

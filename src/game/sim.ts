import { BuildingRecord, trySpawnRandomBuilding } from './buildings';
import {
  CityFieldState,
  CityMetricsSummary,
  GameMode,
  MonthlyBudgetRecord,
  TaxRates,
  computeUnlockedMilestones,
  distributeUtilities,
  evaluateCityEconomyAndDemand,
  generateAdvisorSuggestions,
  stepCityFieldsSlice,
  stepRoadComponentsBFS,
} from './cityModel';
import {
  BUILDING_SPAWN_INTERVAL_SEC,
  BUILD_SPAWN_DURATION_SEC,
  CLASSIC_NEGATIVE_MONTHS_LIMIT,
  CityPolicies,
  DAY_CYCLE_DURATION_SEC,
  DAY_NIGHT_CYCLE_DURATION_SEC,
  DEFAULT_CITY_POLICIES,
  DEFAULT_TAX_RATES,
  GRID_SIZE,
  INITIAL_DEMAND,
  MilestoneDef,
  MilestoneId,
  SIM_DAYS_PER_MONTH,
  SIM_FIXED_DT,
  TOTAL_CELLS,
} from './constants';
import { FACILITY_DEFS, FacilityRecord, isFacilityOperational } from './facilities';
import { TerrainState } from './terrain';

export type SimSpeed = 0 | 1 | 2 | 3;

export interface DemandMeters {
  residential: number;
  commercial: number;
  industrial: number;
}

export interface SimState {
  speed: SimSpeed;
  year: number;
  month: number; // 1..12
  day: number; // 1..SIM_DAYS_PER_MONTH
  totalDays: number;
  dayProgress: number; // 0..1 within current day
  dayTime: number; // 0..1 (0 = midnight, 0.25 = dawn, 0.5 = noon, 0.75 = dusk)
  mode: GameMode;
  sandbox: boolean;
  starter: boolean;
  negativeMonths: number;
  taxRates: TaxRates;
  serviceBudgetPct: number;
  policies: CityPolicies;
  loanPrincipal: number;
  budgetHistory: MonthlyBudgetRecord[];
  unlockedMilestones: MilestoneId[];
  population: number;
  demand: DemandMeters;
  metrics: CityMetricsSummary;
  spawnCooldownSec: number;
  accumulator: number;
  tickCounter: number;
}

const MONTH_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

export function formatSimDate(year: number, month: number, day = 1): string {
  const m = MONTH_NAMES[Math.max(0, Math.min(11, month - 1))];
  return `${m} ${year} · Day ${day}`;
}

export function formatSimMonthShort(year: number, month: number): string {
  const m = MONTH_NAMES[Math.max(0, Math.min(11, month - 1))];
  return `${m} '${String(year).slice(-2)}`;
}

export function createEmptyMetrics(): CityMetricsSummary {
  return {
    population: 0,
    housingCapacity: 0,
    jobs: 0,
    reachableJobs: 0,
    unemploymentPct: 0,
    happiness: 72,
    powerCapacity: 0,
    powerDemand: 0,
    waterCapacity: 0,
    waterDemand: 0,
    monthlyIncome: 0,
    monthlyExpenses: 0,
    incomeRes: 0,
    incomeCom: 0,
    incomeInd: 0,
    expenseRoads: 0,
    expenseUtilities: 0,
    expenseServices: 0,
    expensePolicies: 0,
    expenseLoanInterest: 0,
    transitCoveragePct: 0,
    serviceActiveFactor: 1,
    abandonedCount: 0,
    unpoweredCount: 0,
    unwateredCount: 0,
    avgLandValue: 35,
    pollutedCount: 0,
    noisyCount: 0,
  };
}

export function createInitialSimState(
  mode: GameMode = 'relaxed',
  sandbox = false,
  starter = false
): SimState {
  return {
    speed: 1,
    year: 2026,
    month: 1,
    day: 1,
    totalDays: 1,
    dayProgress: 0,
    dayTime: 0.42, // bright morning-noon start
    mode,
    sandbox,
    starter,
    negativeMonths: 0,
    taxRates: { ...DEFAULT_TAX_RATES },
    serviceBudgetPct: 100,
    policies: { ...DEFAULT_CITY_POLICIES },
    loanPrincipal: 0,
    budgetHistory: [],
    unlockedMilestones: ['hamlet'],
    population: 0,
    demand: { ...INITIAL_DEMAND },
    metrics: createEmptyMetrics(),
    spawnCooldownSec: starter ? 0.45 : BUILDING_SPAWN_INTERVAL_SEC * 0.65,
    accumulator: 0,
    tickCounter: 0,
  };
}

export function getNightFactor(dayTime: number): number {
  const sunAngle = (dayTime - 0.25) * Math.PI * 2;
  const sunHeight = Math.sin(sunAngle); // +1 noon, -1 midnight
  const raw = Math.max(0, Math.min(1, (0.14 - sunHeight) / 0.36));
  return raw * raw * (3 - 2 * raw);
}

export interface SimWorldContext {
  terrain: TerrainState;
  roads: Uint8Array;
  flyovers?: Uint8Array;
  seaLanes?: Uint8Array;
  zones: Uint8Array;
  buildings: BuildingRecord[];
  facilities: FacilityRecord[];
  treasury: number;
  nextBuildingId: number;
}

export interface SimProfilerSnapshot {
  fieldsMs: number;
  utilitiesMs: number;
  economyMs: number;
  spawnsMs: number;
  routingMs: number;
  trafficMoveMs: number;
  entitiesMs: number;
  spatialHashMs: number;
  totalTickMs: number;
}

export interface FixedTickSubMetrics {
  routingMs?: number;
  trafficMoveMs?: number;
  entitiesMs?: number;
  spatialHashMs?: number;
}

export interface SimStepResult {
  spawnedBuildings: BuildingRecord[];
  buildingsAnimating: boolean;
  buildingsChanged: boolean;
  facilitiesChanged: boolean;
  dateChanged: boolean;
  monthSettled: boolean;
  newlyUnlockedMilestone: MilestoneDef | null;
  crisisWarning: string | null;
  advisorTips: string[];
  interpAlpha: number;
  profiler: SimProfilerSnapshot;
}

function applyMonthlyCrisisShutdown(
  sim: SimState,
  world: SimWorldContext
): { facilitiesChanged: boolean; crisisWarning: string | null } {
  let facilitiesChanged = false;
  let crisisWarning: string | null = null;

  if (!sim.sandbox && world.treasury < 0) {
    sim.negativeMonths += 1;
    if (sim.mode === 'classic') {
      if (sim.negativeMonths >= CLASSIC_NEGATIVE_MONTHS_LIMIT) {
        // Gradually shut down active facilities (services first, then plants)
        const activeServices = world.facilities.filter(
          (f) => isFacilityOperational(f) && FACILITY_DEFS[f.type].category !== 'utilities'
        );
        const activeUtils = world.facilities.filter(
          (f) => isFacilityOperational(f) && FACILITY_DEFS[f.type].category === 'utilities'
        );
        const pool = activeServices.length > 0 ? activeServices : activeUtils;
        const shutCount = Math.min(pool.length, 2);
        for (let i = 0; i < shutCount; i++) {
          pool[pool.length - 1 - i].active = false;
          facilitiesChanged = true;
        }
        crisisWarning = 'Treasury crisis! Services are closing down until funds recover.';
      } else {
        crisisWarning = `Negative balance (${sim.negativeMonths}/${CLASSIC_NEGATIVE_MONTHS_LIMIT} months before Classic shutdown).`;
      }
    } else {
      crisisWarning = 'Treasury is negative (Relaxed mode continues with no shutdown).';
    }
  } else {
    sim.negativeMonths = 0;
    for (let i = 0; i < world.facilities.length; i++) {
      if (!world.facilities[i].active) {
        world.facilities[i].active = true;
        facilitiesChanged = true;
      }
    }
    if (facilitiesChanged) {
      crisisWarning = 'Treasury recovered! Closed services have reopened.';
    }
  }

  return { facilitiesChanged, crisisWarning };
}

export interface SimTrafficInput {
  commutePenalty?: number;
  trafficOverloaded?: boolean;
  liveCellCongestion?: Float32Array;
  ticksPerSec?: number;
  onFixedTick?: (fixedDt: number) => FixedTickSubMetrics | void;
}

/**
 * Recomputes utilities, full field pass, economy, demand, and milestones immediately
 * (used after loading a save, player placement, or tax/budget slider edits).
 */
export function recomputeCitySimulationNow(
  sim: SimState,
  world: SimWorldContext,
  fields: CityFieldState,
  traffic?: SimTrafficInput
): {
  newlyUnlockedMilestone: MilestoneDef | null;
  advisorTips: string[];
} {
  const nightFactor = getNightFactor(sim.dayTime);
  stepRoadComponentsBFS(world.roads, fields, TOTAL_CELLS * 8);
  const utilTotals = distributeUtilities(
    world.roads,
    world.buildings,
    world.facilities,
    nightFactor,
    sim.mode,
    fields,
    false,
    sim.policies
  );

  fields.fieldCursorRow = 0;
  const serviceActiveFactor =
    sim.mode === 'classic' && sim.negativeMonths >= CLASSIC_NEGATIVE_MONTHS_LIMIT
      ? Math.max(0.2, 1 - (sim.negativeMonths - CLASSIC_NEGATIVE_MONTHS_LIMIT + 1) * 0.25)
      : 1;

  stepCityFieldsSlice(
    world.terrain.heights,
    world.roads,
    world.buildings,
    world.facilities,
    sim.serviceBudgetPct,
    serviceActiveFactor,
    0,
    fields,
    GRID_SIZE,
    traffic?.liveCellCongestion,
    sim.policies
  );

  const evalRes = evaluateCityEconomyAndDemand(
    world.roads,
    world.buildings,
    world.facilities,
    sim.taxRates,
    sim.serviceBudgetPct,
    sim.negativeMonths,
    sim.mode,
    {
      ...utilTotals,
      abandonedCount: world.buildings.filter((b) => b.abandoned).length,
    },
    fields,
    false,
    traffic?.commutePenalty ?? 0,
    sim.loanPrincipal,
    sim.policies,
    world.flyovers,
    world.seaLanes
  );

  sim.metrics = evalRes.metrics;
  sim.population = evalRes.metrics.population;
  sim.demand = sim.starter && sim.population < 25
    ? { ...evalRes.demand, residential: Math.max(evalRes.demand.residential, 0.48) }
    : evalRes.demand;

  const ms = computeUnlockedMilestones(sim.population, sim.unlockedMilestones, sim.starter);
  sim.unlockedMilestones = ms.unlocked;
  if (sim.starter && ms.newlyUnlocked?.id === 'village') {
    sim.starter = false;
  }

  const advisorTips = generateAdvisorSuggestions(
    sim.metrics,
    sim.demand,
    world.facilities,
    world.treasury,
    sim.negativeMonths,
    sim.mode,
    sim.sandbox,
    world.buildings,
    nightFactor,
    Boolean(traffic?.trafficOverloaded)
  );

  return { newlyUnlockedMilestone: ms.newlyUnlocked, advisorTips };
}

export function stepSimulation(
  sim: SimState,
  world: SimWorldContext,
  fields: CityFieldState,
  dtReal: number,
  lastFrameMs = 16,
  rand: () => number = Math.random,
  traffic?: SimTrafficInput
): SimStepResult {
  const spawnedBuildings: BuildingRecord[] = [];
  let buildingsAnimating = false;
  let buildingsChanged = false;
  let facilitiesChanged = false;
  let dateChanged = false;
  let monthSettled = false;
  let newlyUnlockedMilestone: MilestoneDef | null = null;
  let crisisWarning: string | null = null;

  const profiler: SimProfilerSnapshot = {
    fieldsMs: 0,
    utilitiesMs: 0,
    economyMs: 0,
    spawnsMs: 0,
    routingMs: 0,
    trafficMoveMs: 0,
    entitiesMs: 0,
    spatialHashMs: 0,
    totalTickMs: 0,
  };

  if (sim.speed === 0) {
    return {
      spawnedBuildings,
      buildingsAnimating,
      buildingsChanged,
      facilitiesChanged,
      dateChanged,
      monthSettled,
      newlyUnlockedMilestone,
      crisisWarning,
      advisorTips: generateAdvisorSuggestions(
        sim.metrics,
        sim.demand,
        world.facilities,
        world.treasury,
        sim.negativeMonths,
        sim.mode,
        sim.sandbox,
        world.buildings,
        getNightFactor(sim.dayTime),
        Boolean(traffic?.trafficOverloaded)
      ),
      interpAlpha: 1,
      profiler,
    };
  }

  const fixedDt = traffic?.ticksPerSec ? 1 / Math.max(1, traffic.ticksPerSec) : SIM_FIXED_DT;
  const clampedDt = Math.min(Math.max(dtReal, 0), 0.1);
  sim.accumulator += clampedDt * sim.speed;

  const totalStartMs = performance.now();
  while (sim.accumulator >= fixedDt) {
    sim.accumulator -= fixedDt;
    sim.tickCounter++;

    // Advance slow day-night visual cycle (<15 min at 1x) separately from 30s calendar days
    sim.dayTime = (sim.dayTime + fixedDt / DAY_NIGHT_CYCLE_DURATION_SEC) % 1;
    sim.dayProgress += fixedDt / DAY_CYCLE_DURATION_SEC;

    if (sim.dayProgress >= 1) {
      sim.dayProgress -= 1;
      sim.day += 1;
      sim.totalDays += 1;
      dateChanged = true;

      if (sim.day > SIM_DAYS_PER_MONTH) {
        sim.day = 1;
        // Settle monthly budget before incrementing calendar month
        const net = sim.metrics.monthlyIncome - sim.metrics.monthlyExpenses;
        if (!sim.sandbox) {
          world.treasury += net;
        }
        sim.budgetHistory.push({
          monthLabel: formatSimMonthShort(sim.year, sim.month),
          income: sim.metrics.monthlyIncome,
          expenses: sim.metrics.monthlyExpenses,
        });
        if (sim.budgetHistory.length > 12) {
          sim.budgetHistory.shift();
        }

        const crisis = applyMonthlyCrisisShutdown(sim, world);
        if (crisis.facilitiesChanged) facilitiesChanged = true;
        if (crisis.crisisWarning) crisisWarning = crisis.crisisWarning;

        sim.month += 1;
        if (sim.month > 12) {
          sim.month = 1;
          sim.year += 1;
        }
        monthSettled = true;
      }
    }

    // Advance active 3s building construction animations
    for (let i = 0; i < world.buildings.length; i++) {
      const b = world.buildings[i];
      if (b.spawnElapsed < BUILD_SPAWN_DURATION_SEC) {
        b.spawnElapsed = Math.min(
          BUILD_SPAWN_DURATION_SEC,
          b.spawnElapsed + fixedDt
        );
        buildingsAnimating = true;
      }
    }

    // Fixed-tick traffic, routing, citizen pool & service requests
    if (traffic?.onFixedTick) {
      const sub = traffic.onFixedTick(fixedDt);
      if (sub) {
        profiler.routingMs += sub.routingMs ?? 0;
        profiler.trafficMoveMs += sub.trafficMoveMs ?? 0;
        profiler.entitiesMs += sub.entitiesMs ?? 0;
        profiler.spatialHashMs += sub.spatialHashMs ?? 0;
      }
    }

    const tFields0 = performance.now();
    // Time-sliced BFS if road graph changed
    if (fields.bfsDirty || fields.bfsInProgress) {
      stepRoadComponentsBFS(world.roads, fields, 320);
    }

    // Time-sliced city fields (pollution, noise, service coverage, landValue, happiness)
    const serviceActiveFactor =
      sim.mode === 'classic' && sim.negativeMonths >= CLASSIC_NEGATIVE_MONTHS_LIMIT
        ? Math.max(0.2, 1 - (sim.negativeMonths - CLASSIC_NEGATIVE_MONTHS_LIMIT + 1) * 0.25)
        : 1;
    stepCityFieldsSlice(
      world.terrain.heights,
      world.roads,
      world.buildings,
      world.facilities,
      sim.serviceBudgetPct,
      serviceActiveFactor,
      lastFrameMs,
      fields,
      undefined,
      traffic?.liveCellCongestion,
      sim.policies
    );
    const tFields1 = performance.now();
    profiler.fieldsMs += tFields1 - tFields0;

    const nightFactor = getNightFactor(sim.dayTime);
    const utilTotals = distributeUtilities(
      world.roads,
      world.buildings,
      world.facilities,
      nightFactor,
      sim.mode,
      fields,
      true,
      sim.policies
    );
    if (utilTotals.newlyAbandoned > 0) {
      buildingsChanged = true;
    }
    const tUtil1 = performance.now();
    profiler.utilitiesMs += tUtil1 - tFields1;

    const allowLevelChanges = sim.tickCounter % 8 === 0;
    const evalRes = evaluateCityEconomyAndDemand(
      world.roads,
      world.buildings,
      world.facilities,
      sim.taxRates,
      sim.serviceBudgetPct,
      sim.negativeMonths,
      sim.mode,
      {
        ...utilTotals,
        abandonedCount: world.buildings.filter((b) => b.abandoned).length,
      },
      fields,
      allowLevelChanges,
      traffic?.commutePenalty ?? 0,
      sim.loanPrincipal,
      sim.policies,
      world.flyovers,
      world.seaLanes
    );
    if (evalRes.buildingsChanged) {
      buildingsChanged = true;
    }

    sim.metrics = evalRes.metrics;
    sim.population = evalRes.metrics.population;
    sim.demand = sim.starter && sim.population < 25
      ? { ...evalRes.demand, residential: Math.max(evalRes.demand.residential, 0.48) }
      : evalRes.demand;

    const ms = computeUnlockedMilestones(sim.population, sim.unlockedMilestones, sim.starter);
    sim.unlockedMilestones = ms.unlocked;
    if (ms.newlyUnlocked) {
      newlyUnlockedMilestone = ms.newlyUnlocked;
      if (sim.starter && ms.newlyUnlocked.id === 'village') {
        sim.starter = false;
      }
    }
    const tEcon1 = performance.now();
    profiler.economyMs += tEcon1 - tUtil1;

    // Demand-driven building spawning (up to 3 lots per cycle so large newly zoned blocks fill in briskly)
    sim.spawnCooldownSec -= fixedDt;
    if (sim.spawnCooldownSec <= 0) {
      const interval = sim.starter ? BUILDING_SPAWN_INTERVAL_SEC * 0.45 : BUILDING_SPAWN_INTERVAL_SEC;
      sim.spawnCooldownSec =
        interval * (0.75 + rand() * 0.5);
      for (let spawnAttempt = 0; spawnAttempt < 3; spawnAttempt++) {
        const res = trySpawnRandomBuilding(
          world.terrain,
          world.roads,
          world.zones,
          world.buildings,
          world.nextBuildingId,
          rand,
          sim.demand
        );
        if (!res) break;
        world.nextBuildingId = res.nextId;
        spawnedBuildings.push(res.building);
        buildingsAnimating = true;
        buildingsChanged = true;
      }
    }
    const tSpawn1 = performance.now();
    profiler.spawnsMs += tSpawn1 - tEcon1;
  }

  profiler.totalTickMs = Number((performance.now() - totalStartMs).toFixed(3));
  profiler.fieldsMs = Number(profiler.fieldsMs.toFixed(3));
  profiler.utilitiesMs = Number(profiler.utilitiesMs.toFixed(3));
  profiler.economyMs = Number(profiler.economyMs.toFixed(3));
  profiler.spawnsMs = Number(profiler.spawnsMs.toFixed(3));
  profiler.routingMs = Number(profiler.routingMs.toFixed(3));
  profiler.trafficMoveMs = Number(profiler.trafficMoveMs.toFixed(3));
  profiler.entitiesMs = Number(profiler.entitiesMs.toFixed(3));
  profiler.spatialHashMs = Number(profiler.spatialHashMs.toFixed(3));

  const advisorTips = generateAdvisorSuggestions(
    sim.metrics,
    sim.demand,
    world.facilities,
    world.treasury,
    sim.negativeMonths,
    sim.mode,
    sim.sandbox,
    world.buildings,
    getNightFactor(sim.dayTime),
    Boolean(traffic?.trafficOverloaded)
  );

  return {
    spawnedBuildings,
    buildingsAnimating,
    buildingsChanged,
    facilitiesChanged,
    dateChanged,
    monthSettled,
    newlyUnlockedMilestone,
    crisisWarning,
    advisorTips,
    interpAlpha: Math.max(0, Math.min(1, sim.accumulator / fixedDt)),
    profiler,
  };
}

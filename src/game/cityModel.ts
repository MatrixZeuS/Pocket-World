import { BuildingRecord, getBuildingCells } from './buildings';
import {
  CLASSIC_ABANDON_TICKS,
  CLASSIC_NEGATIVE_MONTHS_LIMIT,
  CityPolicies,
  DEFAULT_CITY_POLICIES,
  GRID_SIZE,
  MILESTONES,
  MilestoneDef,
  MilestoneId,
  SIM_FRAME_BUDGET_MS,
  TOTAL_CELLS,
  ZONE_ROAD_RANGE,
} from './constants';
import {
  FACILITY_DEFS,
  FacilityRecord,
  FacilityUiCategory,
  ServiceKind,
  isFacilityOperational,
} from './facilities';
import {
  ROAD_AVENUE,
  ROAD_BRIDGE_AVENUE,
  ROAD_HIGHWAY,
  ROAD_NONE,
  computeFlyoverAndSeaLaneUpkeep,
  computeRoadUpkeep,
  isBridgeCode,
} from './roads';
import { cellIndex, isValidCell, isWaterCell } from './terrain';
import {
  ZONE_COM_HIGH,
  ZONE_COM_LOW,
  ZONE_IND,
  ZONE_IND_HIGH,
  ZONE_RES_HIGH,
  ZONE_RES_LOW,
} from './zones';

export type GameMode = 'relaxed' | 'classic';

export interface TaxRates {
  residential: number; // 0..20
  commercial: number; // 0..20
  industrial: number; // 0..20
}

export interface MonthlyBudgetRecord {
  monthLabel: string;
  income: number;
  expenses: number;
}

export interface CityMetricsSummary {
  population: number;
  housingCapacity: number;
  jobs: number;
  reachableJobs: number;
  unemploymentPct: number;
  happiness: number; // 0..100
  powerCapacity: number;
  powerDemand: number;
  waterCapacity: number;
  waterDemand: number;
  monthlyIncome: number;
  monthlyExpenses: number;
  incomeRes: number;
  incomeCom: number;
  incomeInd: number;
  expenseRoads: number;
  expenseUtilities: number;
  expenseServices: number;
  expensePolicies: number;
  expenseLoanInterest: number;
  transitCoveragePct: number;
  serviceActiveFactor: number; // 0..1 (reduced in Classic crisis)
  abandonedCount: number;
  unpoweredCount: number;
  unwateredCount: number;
  avgLandValue: number;
  pollutedCount: number;
  noisyCount: number;
}

export interface CityFieldState {
  roadComponents: Int32Array; // -1 if not road, >=0 component id
  componentCount: number;
  bfsDirty: boolean;
  bfsQueue: Int32Array;
  bfsHead: number;
  bfsTail: number;
  bfsScanIdx: number;
  bfsInProgress: boolean;
  bfsNextCompId: number;

  // Time-sliced GRID_SIZE x GRID_SIZE fields (0..1 normalized)
  pollution: Float32Array;
  noise: Float32Array;
  landValue: Float32Array;
  happiness: Float32Array;
  traffic: Float32Array;
  fire: Float32Array;
  police: Float32Array;
  clinic: Float32Array;
  school: Float32Array;
  garbage: Float32Array;
  transit: Float32Array;
  park: Float32Array;
  landmark: Float32Array;

  // Utility coverage grids for overlays (0 = none, 0.5 = brownout/partial, 1 = served)
  powerCoverage: Float32Array;
  waterCoverage: Float32Array;

  waterProximity: Float32Array | null;
  fieldCursorRow: number;
  sliceRowsPerStep: number;
  overlayDirty: boolean;
}

export function createCityFieldState(): CityFieldState {
  const roadComponents = new Int32Array(TOTAL_CELLS);
  roadComponents.fill(-1);
  return {
    roadComponents,
    componentCount: 0,
    bfsDirty: true,
    bfsQueue: new Int32Array(TOTAL_CELLS),
    bfsHead: 0,
    bfsTail: 0,
    bfsScanIdx: 0,
    bfsInProgress: false,
    bfsNextCompId: 0,

    pollution: new Float32Array(TOTAL_CELLS),
    noise: new Float32Array(TOTAL_CELLS),
    landValue: new Float32Array(TOTAL_CELLS),
    happiness: new Float32Array(TOTAL_CELLS).fill(0.7),
    traffic: new Float32Array(TOTAL_CELLS),
    fire: new Float32Array(TOTAL_CELLS),
    police: new Float32Array(TOTAL_CELLS),
    clinic: new Float32Array(TOTAL_CELLS),
    school: new Float32Array(TOTAL_CELLS),
    garbage: new Float32Array(TOTAL_CELLS),
    transit: new Float32Array(TOTAL_CELLS),
    park: new Float32Array(TOTAL_CELLS),
    landmark: new Float32Array(TOTAL_CELLS),

    powerCoverage: new Float32Array(TOTAL_CELLS),
    waterCoverage: new Float32Array(TOTAL_CELLS),

    waterProximity: null,
    fieldCursorRow: 0,
    sliceRowsPerStep: 12,
    overlayDirty: true,
  };
}

export function resetCityFieldState(state: CityFieldState): void {
  state.roadComponents.fill(-1);
  state.componentCount = 0;
  state.bfsDirty = true;
  state.bfsHead = 0;
  state.bfsTail = 0;
  state.bfsScanIdx = 0;
  state.bfsInProgress = false;
  state.bfsNextCompId = 0;
  state.pollution.fill(0);
  state.noise.fill(0);
  state.landValue.fill(0.35);
  state.happiness.fill(0.72);
  state.traffic.fill(0);
  state.fire.fill(0);
  state.police.fill(0);
  state.clinic.fill(0);
  state.school.fill(0);
  state.garbage.fill(0);
  state.transit.fill(0);
  state.park.fill(0);
  state.landmark.fill(0);
  state.powerCoverage.fill(0);
  state.waterCoverage.fill(0);
  state.waterProximity = null;
  state.fieldCursorRow = 0;
  state.overlayDirty = true;
}

export function markRoadNetworkDirty(state: CityFieldState): void {
  state.bfsDirty = true;
  state.overlayDirty = true;
}

/**
 * Time-sliced BFS over the road grid to label connected road components.
 * Supports passing a large cellBudget (e.g. TOTAL_CELLS * 4) for synchronous/test usage,
 * or smaller budgets (~180–512 cells/tick) in the 4Hz loop so frame rate stays smooth.
 */
export function stepRoadComponentsBFS(
  roads: Uint8Array,
  state: CityFieldState,
  cellBudget = TOTAL_CELLS * 2
): boolean {
  if (!state.bfsDirty && !state.bfsInProgress) return false;

  if (state.bfsDirty && !state.bfsInProgress) {
    state.roadComponents.fill(-1);
    state.bfsDirty = false;
    state.bfsInProgress = true;
    state.bfsScanIdx = 0;
    state.bfsHead = 0;
    state.bfsTail = 0;
    state.bfsNextCompId = 0;
  }

  let ops = 0;
  const q = state.bfsQueue;
  const comps = state.roadComponents;

  while (ops < cellBudget) {
    if (state.bfsHead < state.bfsTail) {
      const idx = q[state.bfsHead++];
      const compId = comps[idx];
      const gx = idx % GRID_SIZE;
      const gz = Math.floor(idx / GRID_SIZE);

      // 4 orthogonal neighbors
      if (gz > 0) {
        const nIdx = idx - GRID_SIZE;
        if (roads[nIdx] !== ROAD_NONE && comps[nIdx] === -1) {
          comps[nIdx] = compId;
          q[state.bfsTail++] = nIdx;
        }
      }
      if (gz < GRID_SIZE - 1) {
        const nIdx = idx + GRID_SIZE;
        if (roads[nIdx] !== ROAD_NONE && comps[nIdx] === -1) {
          comps[nIdx] = compId;
          q[state.bfsTail++] = nIdx;
        }
      }
      if (gx > 0) {
        const nIdx = idx - 1;
        if (roads[nIdx] !== ROAD_NONE && comps[nIdx] === -1) {
          comps[nIdx] = compId;
          q[state.bfsTail++] = nIdx;
        }
      }
      if (gx < GRID_SIZE - 1) {
        const nIdx = idx + 1;
        if (roads[nIdx] !== ROAD_NONE && comps[nIdx] === -1) {
          comps[nIdx] = compId;
          q[state.bfsTail++] = nIdx;
        }
      }
      ops++;
    } else {
      // Find next unvisited road cell
      let found = false;
      while (state.bfsScanIdx < TOTAL_CELLS) {
        const i = state.bfsScanIdx++;
        ops++;
        if (roads[i] !== ROAD_NONE && comps[i] === -1) {
          const cid = state.bfsNextCompId++;
          comps[i] = cid;
          state.bfsHead = 0;
          state.bfsTail = 1;
          q[0] = i;
          found = true;
          break;
        }
        if (ops >= cellBudget) break;
      }
      if (!found && state.bfsScanIdx >= TOTAL_CELLS) {
        state.componentCount = state.bfsNextCompId;
        state.bfsInProgress = false;
        state.overlayDirty = true;
        return true;
      }
    }
  }

  return false;
}

export function ensureRoadComponentsComplete(roads: Uint8Array, state: CityFieldState): void {
  if (state.bfsDirty || state.bfsInProgress) {
    stepRoadComponentsBFS(roads, state, TOTAL_CELLS * 8);
  }
}

const _waterBfsQueue = new Int32Array(TOTAL_CELLS);
const _waterBfsOrigin = new Int32Array(TOTAL_CELLS);
const _waterBfsBestSq = new Int16Array(TOTAL_CELLS);

export function computeWaterProximityField(heights: Float32Array): Float32Array {
  const out = new Float32Array(TOTAL_CELLS);
  const maxDist = 7;
  const maxDistSq = maxDist * maxDist;
  _waterBfsBestSq.fill(maxDistSq + 1);
  _waterBfsOrigin.fill(-1);

  let qHead = 0;
  let qTail = 0;
  for (let gz = 0; gz < GRID_SIZE; gz++) {
    for (let gx = 0; gx < GRID_SIZE; gx++) {
      if (isWaterCell(heights, gx, gz)) {
        const idx = cellIndex(gx, gz);
        _waterBfsBestSq[idx] = 0;
        _waterBfsOrigin[idx] = idx;
        _waterBfsQueue[qTail++] = idx;
        out[idx] = 1;
      }
    }
  }
  if (qTail === 0) return out;

  while (qHead < qTail) {
    const cIdx = _waterBfsQueue[qHead++];
    const orig = _waterBfsOrigin[cIdx];
    const ox = orig % GRID_SIZE;
    const oz = (orig / GRID_SIZE) | 0;
    const cx = cIdx % GRID_SIZE;
    const cz = (cIdx / GRID_SIZE) | 0;

    for (let dz = -1; dz <= 1; dz++) {
      const nz = cz + dz;
      if (nz < 0 || nz >= GRID_SIZE) continue;
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dz === 0) continue;
        const nx = cx + dx;
        if (nx < 0 || nx >= GRID_SIZE) continue;
        const nIdx = cellIndex(nx, nz);
        if (_waterBfsBestSq[nIdx] === 0) continue;
        const odx = nx - ox;
        const odz = nz - oz;
        const dSq = odx * odx + odz * odz;
        if (dSq <= maxDistSq && dSq < _waterBfsBestSq[nIdx]) {
          _waterBfsBestSq[nIdx] = dSq;
          _waterBfsOrigin[nIdx] = orig;
          _waterBfsQueue[qTail++] = nIdx;
        }
      }
    }
  }

  for (let i = 0; i < TOTAL_CELLS; i++) {
    const bSq = _waterBfsBestSq[i];
    if (bSq > 0 && bSq <= maxDistSq) {
      out[i] = Math.max(0, 1 - Math.sqrt(bSq) / maxDist);
    }
  }
  return out;
}

/**
 * Finds all road component IDs adjacent/within ZONE_ROAD_RANGE (2 cells) of a footprint.
 */
export function findConnectedRoadComponents(
  roads: Uint8Array,
  roadComponents: Int32Array,
  gx: number,
  gz: number,
  footprint: 1 | 2
): number[] {
  const found: number[] = [];
  const minX = Math.max(0, gx - ZONE_ROAD_RANGE);
  const maxX = Math.min(GRID_SIZE - 1, gx + footprint - 1 + ZONE_ROAD_RANGE);
  const minZ = Math.max(0, gz - ZONE_ROAD_RANGE);
  const maxZ = Math.min(GRID_SIZE - 1, gz + footprint - 1 + ZONE_ROAD_RANGE);

  for (let cz = minZ; cz <= maxZ; cz++) {
    for (let cx = minX; cx <= maxX; cx++) {
      const idx = cellIndex(cx, cz);
      if (roads[idx] === ROAD_NONE || isBridgeCode(roads[idx])) continue;
      const cid = roadComponents[idx];
      if (cid >= 0 && !found.includes(cid)) {
        found.push(cid);
      }
    }
  }
  return found;
}

export function getBuildingPowerDemand(b: Pick<BuildingRecord, 'zoneCode' | 'level' | 'footprint'>): number {
  const densityMult =
    b.zoneCode === ZONE_IND_HIGH
      ? 3.1
      : b.zoneCode === ZONE_RES_HIGH || b.zoneCode === ZONE_COM_HIGH
        ? 2.1
        : b.zoneCode === ZONE_IND
          ? 2.4
          : 1.0;
  return Math.round(b.level * b.footprint * 4 * densityMult);
}

export function getBuildingWaterDemand(b: Pick<BuildingRecord, 'zoneCode' | 'level' | 'footprint'>): number {
  const densityMult =
    b.zoneCode === ZONE_IND_HIGH
      ? 2.2
      : b.zoneCode === ZONE_RES_HIGH || b.zoneCode === ZONE_COM_HIGH
        ? 1.8
        : b.zoneCode === ZONE_IND
          ? 1.6
          : 1.0;
  return Math.round(b.level * b.footprint * 3.5 * densityMult);
}

export function getBuildingMaxCapacity(b: Pick<BuildingRecord, 'zoneCode' | 'level' | 'footprint'>): {
  residents: number;
  jobs: number;
} {
  const lot = b.footprint * b.footprint;
  switch (b.zoneCode) {
    case ZONE_RES_LOW:
      return { residents: (8 + b.level * 10) * lot, jobs: 0 };
    case ZONE_RES_HIGH:
      return { residents: (36 + b.level * 58) * lot, jobs: 0 };
    case ZONE_COM_LOW:
      return { residents: 0, jobs: (6 + b.level * 8) * lot };
    case ZONE_COM_HIGH:
      return { residents: 0, jobs: (28 + b.level * 44) * lot };
    case ZONE_IND:
      return { residents: 0, jobs: (22 + b.level * 30) * lot };
    case ZONE_IND_HIGH:
      return { residents: 0, jobs: (38 + b.level * 52) * lot };
    default:
      return { residents: 0, jobs: 0 };
  }
}

/**
 * Computes effective solar power scale based on nightFactor (0 at night!).
 */
export function getSolarOutputMultiplier(nightFactor: number): number {
  if (nightFactor >= 0.72) return 0;
  return Math.max(0, Math.min(1, (0.72 - nightFactor) / 0.55));
}

/**
 * Distributes Power and Water across connected road components.
 * Within each component, serves buildings nearest to active utility sources first.
 */
export function distributeUtilities(
  roads: Uint8Array,
  buildings: BuildingRecord[],
  facilities: ReadonlyArray<FacilityRecord>,
  nightFactor: number,
  mode: GameMode,
  state: CityFieldState,
  advanceTicks: boolean,
  policies: CityPolicies = DEFAULT_CITY_POLICIES
): {
  powerCapacity: number;
  powerDemand: number;
  waterCapacity: number;
  waterDemand: number;
  unpoweredCount: number;
  unwateredCount: number;
  newlyAbandoned: number;
} {
  ensureRoadComponentsComplete(roads, state);

  const solarMult = getSolarOutputMultiplier(nightFactor);
  const powerPolicyMult = policies.cleanEnergy ? 0.88 : 1.0;
  let totalPowerCap = 0;
  let totalWaterCap = 0;

  const compPowerCap = new Map<number, number>();
  const compWaterCap = new Map<number, number>();
  const compPowerSources = new Map<number, Array<{ gx: number; gz: number }>>();
  const compWaterSources = new Map<number, Array<{ gx: number; gz: number }>>();

  for (let i = 0; i < facilities.length; i++) {
    const f = facilities[i];
    if (!isFacilityOperational(f)) continue;
    const def = FACILITY_DEFS[f.type];
    const pOut = def.powerOutput > 0 ? Math.round(def.powerOutput * (def.solarScaled ? solarMult : 1)) : 0;
    const wOut = def.waterOutput;
    totalPowerCap += pOut;
    totalWaterCap += wOut;

    if (pOut <= 0 && wOut <= 0) continue;
    let cids = findConnectedRoadComponents(roads, state.roadComponents, f.gx, f.gz, f.footprint);
    // Offshore wind turbines connect via underwater subsea cable to the primary/nearest road network if any exists
    if (cids.length === 0 && def.requiresWater && state.componentCount > 0) {
      cids = [0];
    }
    for (let k = 0; k < cids.length; k++) {
      const cid = cids[k];
      if (pOut > 0) {
        compPowerCap.set(cid, (compPowerCap.get(cid) ?? 0) + pOut);
        const list = compPowerSources.get(cid) ?? [];
        list.push({ gx: f.gx, gz: f.gz });
        compPowerSources.set(cid, list);
      }
      if (wOut > 0) {
        compWaterCap.set(cid, (compWaterCap.get(cid) ?? 0) + wOut);
        const list = compWaterSources.get(cid) ?? [];
        list.push({ gx: f.gx, gz: f.gz });
        compWaterSources.set(cid, list);
      }
    }
  }

  // Group buildings by connected road components
  const compBuildings = new Map<number, BuildingRecord[]>();
  const buildingComps = new Map<number, number[]>();

  let totalPowerDemand = 0;
  let totalWaterDemand = 0;

  for (let i = 0; i < buildings.length; i++) {
    const b = buildings[i];
    b.hasPower = false;
    b.hasWater = false;
    totalPowerDemand += Math.round(getBuildingPowerDemand(b) * powerPolicyMult);
    totalWaterDemand += getBuildingWaterDemand(b);

    const cids = findConnectedRoadComponents(roads, state.roadComponents, b.gx, b.gz, b.footprint);
    buildingComps.set(b.id, cids);
    for (let k = 0; k < cids.length; k++) {
      const cid = cids[k];
      const arr = compBuildings.get(cid) ?? [];
      arr.push(b);
      compBuildings.set(cid, arr);
    }
  }

  const nearestDistSq = (
    b: BuildingRecord,
    sources: ReadonlyArray<{ gx: number; gz: number }> | undefined
  ): number => {
    if (!sources || sources.length === 0) return Infinity;
    let best = Infinity;
    for (let i = 0; i < sources.length; i++) {
      const dx = b.gx - sources[i].gx;
      const dz = b.gz - sources[i].gz;
      const d = dx * dx + dz * dz;
      if (d < best) best = d;
    }
    return best;
  };

  // Allocate power per road component (nearest first)
  for (const [cid, list] of compBuildings.entries()) {
    let remPower = compPowerCap.get(cid) ?? 0;
    if (remPower > 0) {
      const pSources = compPowerSources.get(cid);
      const sorted = [...list].sort((a, b) => nearestDistSq(a, pSources) - nearestDistSq(b, pSources));
      for (let i = 0; i < sorted.length; i++) {
        const b = sorted[i];
        if (b.hasPower) continue;
        const need = Math.round(getBuildingPowerDemand(b) * powerPolicyMult);
        if (remPower >= need) {
          remPower -= need;
          b.hasPower = true;
        }
      }
    }

    let remWater = compWaterCap.get(cid) ?? 0;
    if (remWater > 0) {
      const wSources = compWaterSources.get(cid);
      const sorted = [...list].sort((a, b) => nearestDistSq(a, wSources) - nearestDistSq(b, wSources));
      for (let i = 0; i < sorted.length; i++) {
        const b = sorted[i];
        if (b.hasWater) continue;
        const need = getBuildingWaterDemand(b);
        if (remWater >= need) {
          remWater -= need;
          b.hasWater = true;
        }
      }
    }
  }

  let unpoweredCount = 0;
  let unwateredCount = 0;
  let newlyAbandoned = 0;

  for (let i = 0; i < buildings.length; i++) {
    const b = buildings[i];
    if (!b.hasPower) unpoweredCount++;
    if (!b.hasWater) unwateredCount++;

    if (mode === 'relaxed') {
      b.unservedTicks = 0;
      b.abandoned = false;
    } else if (advanceTicks) {
      if (!b.hasPower || !b.hasWater) {
        b.unservedTicks = Math.min(CLASSIC_ABANDON_TICKS + 20, b.unservedTicks + 1);
        if (!b.abandoned && b.unservedTicks >= CLASSIC_ABANDON_TICKS) {
          b.abandoned = true;
          newlyAbandoned++;
        }
      } else {
        b.unservedTicks = Math.max(0, b.unservedTicks - 3);
        if (b.abandoned && b.unservedTicks === 0) {
          b.abandoned = false;
        }
      }
    }
  }

  // Update powerCoverage & waterCoverage 64x64 overlay fields
  state.powerCoverage.fill(0);
  state.waterCoverage.fill(0);

  const compPoweredRatio = new Map<number, number>();
  const compWateredRatio = new Map<number, number>();
  for (let cid = 0; cid < state.componentCount; cid++) {
    const pCap = compPowerCap.get(cid) ?? 0;
    const wCap = compWaterCap.get(cid) ?? 0;
    const list = compBuildings.get(cid) ?? [];
    let pNeed = 0;
    let wNeed = 0;
    for (let i = 0; i < list.length; i++) {
      pNeed += getBuildingPowerDemand(list[i]);
      wNeed += getBuildingWaterDemand(list[i]);
    }
    compPoweredRatio.set(cid, pCap <= 0 ? 0 : pNeed === 0 || pCap >= pNeed ? 1 : 0.55);
    compWateredRatio.set(cid, wCap <= 0 ? 0 : wNeed === 0 || wCap >= wNeed ? 1 : 0.55);
  }

  for (let gz = 0; gz < GRID_SIZE; gz++) {
    for (let gx = 0; gx < GRID_SIZE; gx++) {
      const idx = cellIndex(gx, gz);
      const cid = state.roadComponents[idx];
      if (cid < 0) continue;
      const pVal = compPoweredRatio.get(cid) ?? 0;
      const wVal = compWateredRatio.get(cid) ?? 0;
      if (pVal <= 0 && wVal <= 0) continue;

      for (let dz = -ZONE_ROAD_RANGE; dz <= ZONE_ROAD_RANGE; dz++) {
        for (let dx = -ZONE_ROAD_RANGE; dx <= ZONE_ROAD_RANGE; dx++) {
          const nx = gx + dx;
          const nz = gz + dz;
          if (!isValidCell(nx, nz)) continue;
          const nIdx = cellIndex(nx, nz);
          if (pVal > state.powerCoverage[nIdx]) state.powerCoverage[nIdx] = pVal;
          if (wVal > state.waterCoverage[nIdx]) state.waterCoverage[nIdx] = wVal;
        }
      }
    }
  }
  state.overlayDirty = true;

  return {
    powerCapacity: totalPowerCap,
    powerDemand: totalPowerDemand,
    waterCapacity: totalWaterCap,
    waterDemand: totalWaterDemand,
    unpoweredCount,
    unwateredCount,
    newlyAbandoned,
  };
}

interface FieldEmitter {
  gx: number;
  gz: number;
  pollution: number;
  noise: number;
  serviceKind?: ServiceKind;
  radius: number;
}

const _fieldEmittersScratch: FieldEmitter[] = [];
const _rowEmittersScratch: FieldEmitter[] = [];

/**
 * Time-sliced update of pollution, noise, traffic, service coverage, landValue & happiness fields.
 */
export function stepCityFieldsSlice(
  heights: Float32Array,
  roads: Uint8Array,
  buildings: ReadonlyArray<BuildingRecord>,
  facilities: ReadonlyArray<FacilityRecord>,
  serviceBudgetPct: number,
  serviceActiveFactor: number,
  lastFrameMs: number,
  state: CityFieldState,
  explicitRowBudget?: number,
  liveCellCongestion?: Float32Array,
  policies: CityPolicies = DEFAULT_CITY_POLICIES
): boolean {
  if (!state.waterProximity) {
    state.waterProximity = computeWaterProximityField(heights);
  }

  let rows: number;
  if (explicitRowBudget !== undefined) {
    rows = Math.max(1, Math.min(GRID_SIZE, explicitRowBudget));
  } else {
    // Adaptive slice budget: reduce rows per tick if frame exceeded 18ms
    if (lastFrameMs > SIM_FRAME_BUDGET_MS) {
      state.sliceRowsPerStep = Math.max(3, state.sliceRowsPerStep - 2);
    } else {
      state.sliceRowsPerStep = Math.min(24, state.sliceRowsPerStep + 1);
    }
    rows = Math.max(1, Math.min(GRID_SIZE, state.sliceRowsPerStep));
  }
  const budgetScale = Math.max(0.45, Math.min(1.5, (serviceBudgetPct / 100) * serviceActiveFactor));

  // Pre-collect emitters once before row loop using reusable module-level buffers
  const emitters = _fieldEmittersScratch;
  emitters.length = 0;

  for (let i = 0; i < facilities.length; i++) {
    const f = facilities[i];
    const op = isFacilityOperational(f);
    if (!op) continue;
    const def = FACILITY_DEFS[f.type];
    const cx = f.gx + (f.footprint === 2 ? 0.5 : 0);
    const cz = f.gz + (f.footprint === 2 ? 0.5 : 0);
    emitters.push({
      gx: cx,
      gz: cz,
      pollution: def.pollution,
      noise: def.noise,
      serviceKind: def.serviceKind,
      radius: def.serviceRadius > 0 ? def.serviceRadius * Math.sqrt(budgetScale) : 7,
    });
  }

  const indPolMult = policies.recyclingDrive ? 0.72 : 1.0;
  for (let i = 0; i < buildings.length; i++) {
    const b = buildings[i];
    if (b.abandoned) continue;
    if (b.zoneCode === ZONE_IND || b.zoneCode === ZONE_IND_HIGH) {
      const highBonus = b.zoneCode === ZONE_IND_HIGH ? 1.32 : 1.0;
      emitters.push({
        gx: b.gx + (b.footprint === 2 ? 0.5 : 0),
        gz: b.gz + (b.footprint === 2 ? 0.5 : 0),
        pollution: (0.34 + b.level * 0.16) * highBonus * indPolMult,
        noise: (0.25 + b.level * 0.1) * (b.zoneCode === ZONE_IND_HIGH ? 1.2 : 1),
        radius: (6 + b.level * 1.5) * (b.zoneCode === ZONE_IND_HIGH ? 1.18 : 1),
      });
    } else if (b.zoneCode === ZONE_COM_HIGH) {
      emitters.push({
        gx: b.gx + (b.footprint === 2 ? 0.5 : 0),
        gz: b.gz + (b.footprint === 2 ? 0.5 : 0),
        pollution: 0.05 * indPolMult,
        noise: 0.22 + b.level * 0.08,
        radius: 4.5,
      });
    }
  }

  const rowEmitters = _rowEmittersScratch;
  let wrapped = false;
  for (let r = 0; r < rows; r++) {
    const gz = state.fieldCursorRow;
    state.fieldCursorRow = (state.fieldCursorRow + 1) % GRID_SIZE;
    if (state.fieldCursorRow === 0) wrapped = true;

    rowEmitters.length = 0;
    for (let e = 0; e < emitters.length; e++) {
      const em = emitters[e];
      if (Math.abs(gz - em.gz) <= em.radius) {
        rowEmitters.push(em);
      }
    }

    for (let gx = 0; gx < GRID_SIZE; gx++) {
      const idx = cellIndex(gx, gz);
      const rCode = roads[idx];

      // Local traffic & noise from real vehicle congestion + road tier
      let traffic = 0;
      if (rCode !== ROAD_NONE) {
        const tierBase =
          rCode === ROAD_HIGHWAY
            ? 0.28
            : rCode === ROAD_AVENUE || rCode === ROAD_BRIDGE_AVENUE
              ? 0.18
              : 0.1;
        const live = liveCellCongestion ? liveCellCongestion[idx] : 0;
        traffic = Math.max(tierBase, live);
      } else {
        // Check 1-cell road neighbor spillover for noise
        let adjMax = 0;
        if (gx > 0 && roads[idx - 1] !== ROAD_NONE) adjMax = Math.max(adjMax, roads[idx - 1] === ROAD_HIGHWAY ? 0.55 : roads[idx - 1] === ROAD_AVENUE ? 0.32 : 0.14);
        if (gx < GRID_SIZE - 1 && roads[idx + 1] !== ROAD_NONE) adjMax = Math.max(adjMax, roads[idx + 1] === ROAD_HIGHWAY ? 0.55 : roads[idx + 1] === ROAD_AVENUE ? 0.32 : 0.14);
        if (gz > 0 && roads[idx - GRID_SIZE] !== ROAD_NONE) adjMax = Math.max(adjMax, roads[idx - GRID_SIZE] === ROAD_HIGHWAY ? 0.55 : roads[idx - GRID_SIZE] === ROAD_AVENUE ? 0.32 : 0.14);
        if (gz < GRID_SIZE - 1 && roads[idx + GRID_SIZE] !== ROAD_NONE) adjMax = Math.max(adjMax, roads[idx + GRID_SIZE] === ROAD_HIGHWAY ? 0.55 : roads[idx + GRID_SIZE] === ROAD_AVENUE ? 0.32 : 0.14);
        traffic = adjMax;
      }

      let pol = traffic * 0.16;
      let noi = traffic * 0.65;
      let fire = policies.smokeDetectors ? 0.14 : 0;
      let police = 0;
      let clinic = 0;
      let school = 0;
      let garbage = policies.recyclingDrive ? 0.12 : 0;
      let transit = policies.freeTransit ? 0.08 : 0;
      let park = 0;
      let landmark = 0;

      for (let e = 0; e < rowEmitters.length; e++) {
        const em = rowEmitters[e];
        const dx = gx - em.gx;
        const rad = em.radius;
        if (dx > rad || dx < -rad) continue;
        const dz = gz - em.gz;
        const distSq = dx * dx + dz * dz;
        if (distSq > rad * rad) continue;
        const dist = Math.sqrt(distSq);
        const falloff = Math.max(0, 1 - dist / rad);
        const smooth = falloff * falloff * (3 - 2 * falloff);

        if (em.pollution !== 0) {
          pol += em.pollution * smooth;
        }
        if (em.noise > 0) {
          noi += em.noise * smooth;
        }
        if (em.serviceKind) {
          const sVal = Math.min(1, smooth * budgetScale);
          switch (em.serviceKind) {
            case 'fire':
              fire = Math.max(fire, sVal);
              break;
            case 'police':
              police = Math.max(police, sVal);
              break;
            case 'clinic':
              clinic = Math.max(clinic, sVal);
              break;
            case 'school':
              school = Math.max(school, sVal);
              break;
            case 'garbage':
              garbage = Math.max(garbage, sVal);
              break;
            case 'transit':
              transit = Math.max(transit, sVal * (policies.freeTransit ? 1.2 : 1.0));
              break;
            case 'park':
              park = Math.max(park, sVal);
              break;
            case 'landmark':
              landmark = Math.max(landmark, sVal);
              break;
          }
        }
      }

      if (policies.cleanEnergy) pol *= 0.88;
      pol = Math.max(0, Math.min(1, pol));
      noi = Math.max(0, Math.min(1, noi));
      const waterBonus = (state.waterProximity[idx] ?? 0) * 0.28;
      const serviceBonus =
        fire * 0.11 +
        police * 0.11 +
        clinic * 0.11 +
        school * 0.11 +
        garbage * 0.08 +
        transit * 0.14 +
        park * 0.22 +
        landmark * 0.24 +
        (policies.highTechHousing ? 0.08 : 0) +
        (policies.cleanEnergy ? 0.03 : 0);

      const lv = Math.max(
        0.05,
        Math.min(1, 0.28 + waterBonus + serviceBonus - pol * 0.42 - noi * 0.22 - traffic * 0.08)
      );

      const cellHap = Math.max(
        0.08,
        Math.min(
          1,
          0.44 +
            fire * 0.09 +
            police * 0.09 +
            clinic * 0.09 +
            school * 0.08 +
            garbage * 0.08 +
            transit * 0.09 +
            park * 0.18 +
            landmark * 0.12 -
            pol * 0.34 -
            noi * 0.2
        )
      );

      state.traffic[idx] = traffic;
      state.pollution[idx] = pol;
      state.noise[idx] = noi;
      state.fire[idx] = fire;
      state.police[idx] = police;
      state.clinic[idx] = clinic;
      state.school[idx] = school;
      state.garbage[idx] = garbage;
      state.transit[idx] = Math.min(1, transit);
      state.park[idx] = park;
      state.landmark[idx] = landmark;
      state.landValue[idx] = lv;
      state.happiness[idx] = cellHap;
    }
  }

  state.overlayDirty = true;
  return wrapped;
}

export function computeUnlockedMilestones(
  population: number,
  previouslyUnlocked: ReadonlyArray<MilestoneId> = ['hamlet'],
  starter = false
): {
  unlocked: MilestoneId[];
  newlyUnlocked: MilestoneDef | null;
} {
  const set = new Set<MilestoneId>(['hamlet', ...previouslyUnlocked]);
  let newlyUnlocked: MilestoneDef | null = null;
  for (let i = 0; i < MILESTONES.length; i++) {
    const m = MILESTONES[i];
    const threshold = starter && m.id === 'village' ? 100 : m.population;
    if (population >= threshold && !set.has(m.id)) {
      set.add(m.id);
      newlyUnlocked = starter && m.id === 'village' ? { ...m, population: threshold } : m;
    }
  }
  return {
    unlocked: MILESTONES.filter((m) => set.has(m.id)).map((m) => m.id),
    newlyUnlocked,
  };
}

export function isMilestoneUnlocked(
  unlocked: ReadonlyArray<MilestoneId>,
  required: MilestoneId
): boolean {
  return unlocked.includes(required);
}

/**
 * Evaluates occupancy, reachable jobs, unemployment, happiness, demand (-1..+1),
 * monthly budget income/expenses, and slow land-value building upgrades/downgrades.
 */
export function evaluateCityEconomyAndDemand(
  roads: Uint8Array,
  buildings: BuildingRecord[],
  facilities: ReadonlyArray<FacilityRecord>,
  taxRates: TaxRates,
  serviceBudgetPct: number,
  negativeMonths: number,
  mode: GameMode,
  utilityTotals: {
    powerCapacity: number;
    powerDemand: number;
    waterCapacity: number;
    waterDemand: number;
    unpoweredCount: number;
    unwateredCount: number;
    abandonedCount: number;
  },
  state: CityFieldState,
  allowLevelChanges: boolean,
  commutePenalty = 0,
  loanPrincipal = 0,
  policies: CityPolicies = DEFAULT_CITY_POLICIES,
  flyovers?: Uint8Array,
  seaLanes?: Uint8Array
): {
  metrics: CityMetricsSummary;
  demand: { residential: number; commercial: number; industrial: number };
  buildingsChanged: boolean;
} {
  ensureRoadComponentsComplete(roads, state);

  // Classic mode gradual service shutdown if treasury stays negative for 3+ months
  let serviceActiveFactor = 1;
  if (mode === 'classic' && negativeMonths >= CLASSIC_NEGATIVE_MONTHS_LIMIT) {
    const over = negativeMonths - CLASSIC_NEGATIVE_MONTHS_LIMIT;
    serviceActiveFactor = Math.max(0.2, 1 - (over + 1) * 0.25);
  }

  let cargoHarborCount = 0;
  let cruisePortCount = 0;
  let obsTowerCount = 0;
  for (let i = 0; i < facilities.length; i++) {
    const f = facilities[i];
    if (!isFacilityOperational(f)) continue;
    if (f.type === 'cargo_harbor') cargoHarborCount++;
    else if (f.type === 'cruise_port') cruisePortCount++;
    else if (f.type === 'observation_tower') obsTowerCount++;
  }
  const harborTradeBoost = 1 + Math.min(0.32, cargoHarborCount * 0.14);
  const tourismBoost = 1 + Math.min(0.28, cruisePortCount * 0.12 + obsTowerCount * 0.08);
  const comPolicyMult = (policies.smallBusinessBoost ? 1.12 : 1.0) * tourismBoost;
  const resPolicyMult = policies.highTechHousing ? 1.05 : 1.0;

  let transitSum = 0;
  for (let i = 0; i < buildings.length; i++) {
    transitSum += state.transit[cellIndex(buildings[i].gx, buildings[i].gz)] ?? 0;
  }
  const avgTransit = buildings.length > 0 ? transitSum / buildings.length : 0;
  const transitRelief = Math.min(0.65, avgTransit * 0.45 + (policies.freeTransit ? 0.22 : 0));
  const effectiveCommutePenalty = Math.max(0, commutePenalty * (1 - transitRelief));

  // Per-component jobs and residents for reachable-job unemployment calculation
  const compJobs = new Map<number, number>();
  let totalResCap = 0;
  let totalResidents = 0;
  let totalJobs = 0;
  let hapSum = 0;
  let hapWeight = 0;
  let lvSum = 0;
  let pollutedCount = 0;
  let noisyCount = 0;

  let incomeRes = 0;
  let incomeCom = 0;
  let incomeInd = 0;
  let buildingsChanged = false;

  const avgTaxPenalty =
    ((taxRates.residential + taxRates.commercial + taxRates.industrial) / 3 - 9) * 1.4;

  for (let i = 0; i < buildings.length; i++) {
    const b = buildings[i];
    const idx = cellIndex(b.gx, b.gz);
    const lv = state.landValue[idx];
    const fieldHap = state.happiness[idx];
    b.landValue = Math.round(lv * 100);
    lvSum += b.landValue;
    if (state.pollution[idx] > 0.32) pollutedCount++;
    if (state.noise[idx] > 0.42) noisyCount++;

    // Per-building happiness (0..100)
    const utilityScore = (b.hasPower ? 14 : -22) + (b.hasWater ? 14 : -22);
    const zoneTaxRate =
      b.zoneCode === ZONE_RES_LOW || b.zoneCode === ZONE_RES_HIGH
        ? taxRates.residential
        : b.zoneCode === ZONE_COM_LOW || b.zoneCode === ZONE_COM_HIGH
          ? taxRates.commercial
          : taxRates.industrial;
    const taxAdj = (9 - zoneTaxRate) * 1.8;

    const commuteHapHit = Math.round(Math.max(0, Math.min(1, effectiveCommutePenalty)) * 16);
    const rawHap = Math.round(
      Math.max(
        5,
        Math.min(
          100,
          fieldHap * 68 +
            utilityScore +
            taxAdj +
            (b.abandoned ? -40 : 12) +
            Math.min(6, cruisePortCount * 3) -
            commuteHapHit
        )
      )
    );
    b.happiness = rawHap;

    const cap = getBuildingMaxCapacity(b);
    if (b.abandoned) {
      b.residents = 0;
      b.jobs = 0;
    } else if (cap.residents > 0) {
      const occRatio =
        (b.hasPower ? 0.5 : 0.2) +
        (b.hasWater ? 0.35 : 0.1) +
        (rawHap / 100) * 0.15;
      b.residents = Math.max(1, Math.round(cap.residents * Math.min(1, occRatio)));
      totalResCap += cap.residents;
      totalResidents += b.residents;
      incomeRes += b.residents * (taxRates.residential * 0.11) * (0.7 + b.level * 0.15) * resPolicyMult;
    } else {
      const ciOutputMult = 1 - Math.max(0, Math.min(1, effectiveCommutePenalty)) * 0.28;
      const occRatio =
        ((b.hasPower ? 0.5 : 0.22) +
          (b.hasWater ? 0.35 : 0.12) +
          (rawHap / 100) * 0.13) *
        ciOutputMult;
      b.jobs = Math.max(1, Math.round(cap.jobs * Math.min(1, occRatio)));
      totalJobs += b.jobs;
      const cids = findConnectedRoadComponents(roads, state.roadComponents, b.gx, b.gz, b.footprint);
      for (let k = 0; k < cids.length; k++) {
        compJobs.set(cids[k], (compJobs.get(cids[k]) ?? 0) + b.jobs);
      }
      if (b.zoneCode === ZONE_IND || b.zoneCode === ZONE_IND_HIGH) {
        incomeInd += b.jobs * (taxRates.industrial * 0.14) * (0.75 + b.level * 0.15) * ciOutputMult * harborTradeBoost;
      } else {
        incomeCom += b.jobs * (taxRates.commercial * 0.15) * (0.75 + b.level * 0.15) * ciOutputMult * comPolicyMult;
      }
    }

    const weight = Math.max(1, b.residents + b.jobs);
    hapSum += b.happiness * weight;
    hapWeight += weight;

    // Slow land-value / happiness level progression & regression
    const lvNeed1 = policies.highTechHousing ? 0.45 : 0.5;
    const lvNeed2 = policies.highTechHousing ? 0.65 : 0.72;
    if (allowLevelChanges && !b.abandoned && b.spawnElapsed >= 2.9) {
      if (b.hasPower && b.hasWater && lv >= (b.level === 1 ? lvNeed1 : lvNeed2) && b.happiness >= 62 && b.level < 3) {
        if ((b.id + b.gx) % 5 === 0) {
          b.level = (b.level + 1) as 1 | 2 | 3;
          buildingsChanged = true;
        }
      } else if ((lv < 0.22 || b.happiness < 28) && b.level > 1 && mode === 'classic') {
        if ((b.id + b.gz) % 6 === 0) {
          b.level = (b.level - 1) as 1 | 2 | 3;
          buildingsChanged = true;
        }
      }
    }
  }

  // Reachable jobs across road components for residential buildings
  let totalReachableWorkers = 0;
  let totalEmployed = 0;
  const compWorkerTotal = new Map<number, number>();
  const resCompMap = new Map<number, number[]>();

  for (let i = 0; i < buildings.length; i++) {
    const b = buildings[i];
    if (b.residents <= 0) continue;
    const workers = Math.round(b.residents * 0.62);
    totalReachableWorkers += workers;
    const cids = findConnectedRoadComponents(roads, state.roadComponents, b.gx, b.gz, b.footprint);
    resCompMap.set(b.id, cids);
    if (cids.length > 0) {
      const primaryCid = cids[0];
      compWorkerTotal.set(primaryCid, (compWorkerTotal.get(primaryCid) ?? 0) + workers);
    }
  }

  for (const [cid, workersInComp] of compWorkerTotal.entries()) {
    const jobsInComp = compJobs.get(cid) ?? 0;
    totalEmployed += Math.min(workersInComp, jobsInComp);
  }

  const unemploymentPct =
    totalReachableWorkers <= 0
      ? 0
      : Math.max(
          0,
          Math.min(100, Math.round(((totalReachableWorkers - totalEmployed) / totalReachableWorkers) * 100))
        );

  const cityHappiness =
    hapWeight > 0
      ? Math.round(hapSum / hapWeight)
      : Math.max(45, Math.min(92, Math.round(72 - avgTaxPenalty)));

  // Expenses calculation
  const expenseRoads = computeRoadUpkeep(roads) + computeFlyoverAndSeaLaneUpkeep(flyovers, seaLanes);
  const serviceBudgetMult = Math.max(0.5, Math.min(1.5, serviceBudgetPct / 100));
  let expenseUtilities = 0;
  let expenseServices = 0;

  for (let i = 0; i < facilities.length; i++) {
    const f = facilities[i];
    if (!isFacilityOperational(f)) continue;
    const def = FACILITY_DEFS[f.type];
    if (def.category === 'utilities') {
      expenseUtilities += def.upkeep;
    } else {
      expenseServices += def.upkeep * serviceBudgetMult;
    }
  }
  expenseUtilities = Math.round(expenseUtilities);
  expenseServices = Math.round(expenseServices);

  let expensePolicies = 0;
  if (policies.freeTransit) expensePolicies += 65 + Math.round(totalResidents * 0.05);
  if (policies.recyclingDrive) expensePolicies += 45;
  if (policies.cleanEnergy) expensePolicies += 55;
  if (policies.smokeDetectors) expensePolicies += 35;
  if (policies.highTechHousing) expensePolicies += 75;
  if (policies.smallBusinessBoost) expensePolicies += 60;

  const expenseLoanInterest = Math.round(Math.max(0, loanPrincipal) * 0.01);

  const monthlyIncome = Math.round(incomeRes + incomeCom + incomeInd);
  const monthlyExpenses =
    expenseRoads + expenseUtilities + expenseServices + expensePolicies + expenseLoanInterest;

  // R/C/I Demand (-1 .. +1)
  const workersNeeded = Math.round(totalResidents * 0.62);
  const jobBalance =
    totalResidents === 0 ? 0.3 : (totalJobs - workersNeeded) / Math.max(25, totalResidents * 0.5);
  const vacantHousing = Math.max(0, totalResCap - totalResidents);
  const resTaxFactor = (9 - taxRates.residential) * 0.06;
  const comTaxFactor = (9 - taxRates.commercial) * 0.06;
  const indTaxFactor = (9 - taxRates.industrial) * 0.06;
  const hapBonus = (cityHappiness - 55) / 85;

  const demandRes = Math.max(
    -1,
    Math.min(
      1,
      0.38 +
        Math.max(-0.4, Math.min(0.45, jobBalance * 0.55)) +
        hapBonus * 0.38 +
        resTaxFactor -
        Math.min(0.35, vacantHousing / 160)
    )
  );

  const targetComJobs = Math.max(12, totalResidents * 0.28);
  const comRatio =
    totalResidents === 0 ? 0.22 : (targetComJobs - totalJobs * 0.45) / Math.max(20, targetComJobs);
  const demandCom = Math.max(
    -1,
    Math.min(
      1,
      0.22 +
        comRatio * 0.48 +
        hapBonus * 0.25 +
        comTaxFactor +
        (policies.smallBusinessBoost ? 0.12 : 0) +
        Math.min(0.14, cruisePortCount * 0.07)
    )
  );

  const targetIndJobs = Math.max(18, totalResidents * 0.36);
  const indRatio =
    totalResidents === 0 ? 0.45 : (targetIndJobs - totalJobs * 0.55) / Math.max(20, targetIndJobs);
  const demandInd = Math.max(
    -1,
    Math.min(
      1,
      0.34 +
        indRatio * 0.48 +
        indTaxFactor +
        (unemploymentPct > 15 ? 0.22 : 0) +
        Math.min(0.16, cargoHarborCount * 0.08)
    )
  );

  return {
    metrics: {
      population: totalResidents,
      housingCapacity: totalResCap,
      jobs: totalJobs,
      reachableJobs: totalEmployed,
      unemploymentPct,
      happiness: cityHappiness,
      powerCapacity: utilityTotals.powerCapacity,
      powerDemand: utilityTotals.powerDemand,
      waterCapacity: utilityTotals.waterCapacity,
      waterDemand: utilityTotals.waterDemand,
      monthlyIncome,
      monthlyExpenses,
      incomeRes: Math.round(incomeRes),
      incomeCom: Math.round(incomeCom),
      incomeInd: Math.round(incomeInd),
      expenseRoads,
      expenseUtilities,
      expenseServices,
      expensePolicies,
      expenseLoanInterest,
      transitCoveragePct: Math.round(avgTransit * 100),
      serviceActiveFactor,
      abandonedCount: buildings.filter((b) => b.abandoned).length,
      unpoweredCount: utilityTotals.unpoweredCount,
      unwateredCount: utilityTotals.unwateredCount,
      avgLandValue: buildings.length > 0 ? Math.round(lvSum / buildings.length) : 35,
      pollutedCount,
      noisyCount,
    },
    demand: {
      residential: Number(demandRes.toFixed(2)),
      commercial: Number(demandCom.toFixed(2)),
      industrial: Number(demandInd.toFixed(2)),
    },
    buildingsChanged,
  };
}

export function computeCategoryCoverageStats(
  buildings: ReadonlyArray<BuildingRecord>,
  fields: CityFieldState,
  metrics: CityMetricsSummary
): Record<FacilityUiCategory, string> {
  const fieldPct = (field: Float32Array): string => {
    if (buildings.length === 0) {
      for (let i = 0; i < field.length; i++) {
        if (field[i] > 0.25) return '100%';
      }
      return '0%';
    }
    let covered = 0;
    for (let i = 0; i < buildings.length; i++) {
      const b = buildings[i];
      if (field[cellIndex(b.gx, b.gz)] >= 0.22) covered++;
    }
    return `${Math.round((covered / buildings.length) * 100)}%`;
  };

  const elecPct =
    metrics.powerDemand <= 0
      ? metrics.powerCapacity > 0
        ? '100%'
        : '0%'
      : `${Math.min(100, Math.round((metrics.powerCapacity / metrics.powerDemand) * 100))}%`;

  const waterPct =
    metrics.waterDemand <= 0
      ? metrics.waterCapacity > 0
        ? '100%'
        : '0%'
      : `${Math.min(100, Math.round((metrics.waterCapacity / metrics.waterDemand) * 100))}%`;

  return {
    electricity: elecPct,
    water: waterPct,
    garbage: fieldPct(fields.garbage),
    healthcare: fieldPct(fields.clinic),
    fire: fieldPct(fields.fire),
    police: fieldPct(fields.police),
    education: fieldPct(fields.school),
    transit: fieldPct(fields.transit),
    parks: fieldPct(fields.park),
    landmarks: fieldPct(fields.landmark),
  };
}

export function generateAdvisorSuggestions(
  metrics: CityMetricsSummary,
  demand: { residential: number; commercial: number; industrial: number },
  facilities: ReadonlyArray<FacilityRecord>,
  treasury: number,
  negativeMonths: number,
  mode: GameMode,
  sandbox: boolean,
  buildings: ReadonlyArray<BuildingRecord>,
  nightFactor: number,
  trafficOverloaded = false
): string[] {
  const tips: string[] = [];

  if (trafficOverloaded) {
    tips.push('This road is busy. Try an Avenue or a second route.');
  }

  if (!sandbox && treasury < 0) {
    if (mode === 'classic') {
      tips.push(
        `Treasury is negative (${negativeMonths}/${CLASSIC_NEGATIVE_MONTHS_LIMIT} months before service cuts). Trim expenses or raise taxes.`
      );
    } else {
      tips.push('Treasury is below $0 (Relaxed mode continues normally without penalties).');
    }
  }

  if (buildings.length > 0 && metrics.unpoweredCount > 0) {
    const hasSolar = facilities.some((f) => f.type === 'solar_farm' && f.active);
    if (hasSolar && nightFactor > 0.65) {
      tips.push(
        `Solar farms produce 0 power at night (${metrics.unpoweredCount} buildings dark). Add Wind or Coal backup.`
      );
    } else {
      tips.push(
        `Power shortage: ${metrics.unpoweredCount} ${metrics.unpoweredCount === 1 ? 'building needs' : 'buildings need'} electricity connected by road.`
      );
    }
  }

  if (buildings.length > 0 && metrics.unwateredCount > 0) {
    tips.push(
      `Water shortage: ${metrics.unwateredCount} ${metrics.unwateredCount === 1 ? 'building lacks' : 'buildings lack'} water pressure. Place a Pump by water or a Tower.`
    );
  }

  if (metrics.population >= 150 && metrics.unemploymentPct > 22) {
    tips.push(`Unemployment is ${metrics.unemploymentPct}%. Zone Commercial or Industrial areas connected to homes.`);
  }

  if (tips.length < 2 && buildings.length >= 6) {
    const hasFire = facilities.some((f) => f.type === 'fire_station');
    const hasPolice = facilities.some((f) => f.type === 'police_station');
    const hasPark = facilities.some((f) => f.type === 'small_park' || f.type === 'large_park');
    if (!hasFire) {
      tips.push('Build a Fire Station to protect neighborhoods and raise land value.');
    } else if (!hasPolice) {
      tips.push('Add a Police Station to boost safety and citizen happiness.');
    } else if (!hasPark) {
      tips.push('Place a Small Park near homes to improve happiness and upgrade houses.');
    }
  }

  if (tips.length === 0) {
    if (buildings.length === 0) {
      tips.push('Draw streets, zone Residential & Industrial nearby, and place a Wind Turbine + Water Pump.');
    } else if (demand.residential > 0.45) {
      tips.push('Strong Residential demand! Zone new neighborhoods along powered roads.');
    } else if (metrics.happiness >= 78) {
      tips.push('Citizens are thriving! Watch land values rise to unlock taller buildings.');
    }
  }

  return tips.slice(0, 2);
}

export function buildBuildingFixHint(
  b: BuildingRecord,
  state: CityFieldState
): string {
  if (b.abandoned) return 'Abandoned due to extended lack of power/water. Restore utilities to recover.';
  if (!b.hasPower && !b.hasWater) return 'Needs Power and Water connected along its road network.';
  if (!b.hasPower) return 'Needs Power: connect a Wind Turbine, Solar Farm, or Coal Plant via road.';
  if (!b.hasWater) return 'Needs Water: connect a riverside Water Pump or Water Tower via road.';

  const idx = cellIndex(b.gx, b.gz);
  if (state.pollution[idx] > 0.38) return 'High pollution nearby lowers land value. Add Parks or move Industry away.';
  if (state.noise[idx] > 0.45) return 'Heavy traffic/noise nearby slows upgrades.';
  if (state.fire[idx] < 0.15) return 'Add Fire Station coverage to raise safety and land value.';
  if (state.park[idx] < 0.15 && b.level < 3) return 'Place a nearby Park to boost land value toward the next level.';
  if (b.level < 3) return 'Well served! High land value and happiness will upgrade this lot soon.';
  return 'Fully upgraded and thriving!';
}

export function getBuildingCellsSum(buildings: ReadonlyArray<BuildingRecord>): number {
  let cells = 0;
  for (let i = 0; i < buildings.length; i++) {
    cells += getBuildingCells(buildings[i]).length;
  }
  return cells;
}

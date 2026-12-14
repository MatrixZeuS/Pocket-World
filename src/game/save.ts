import { BuildingRecord } from './buildings';
import { GameMode, MonthlyBudgetRecord, TaxRates } from './cityModel';
import {
  CityPolicies,
  CitySettings,
  DEFAULT_CITY_POLICIES,
  DEFAULT_CITY_SETTINGS,
  DEFAULT_TAX_RATES,
  DriveSide,
  GRID_SIZE,
  GUIDED_STARTING_TREASURY,
  HEIGHT_QUANT_SCALE,
  LEGACY_SAVE_STORAGE_KEYS,
  MAX_BUILDINGS,
  MAX_FACILITIES,
  MAX_HEIGHT,
  MIN_HEIGHT,
  MilestoneId,
  QualityPreset,
  SAVE_STORAGE_KEY,
  SAVE_VERSION,
  SIM_DAYS_PER_MONTH,
  STARTING_TREASURY,
  TOTAL_CELLS,
  TextureSetting,
  WeatherType,
} from './constants';
import {
  FACILITY_DEFS,
  FacilityRecord,
  FacilityType,
  VALID_FACILITY_TYPES,
} from './facilities';
import { ROAD_HIGHWAY, ROAD_STREET } from './roads';
import { SimSpeed, SimState, createInitialSimState } from './sim';
import {
  STARTER_ROAD_ENTRY_CELLS,
  TerrainState,
  cellIndex,
  generateStarterTerrain,
  generateTerrain,
  isValidCell,
} from './terrain';
import {
  DEFAULT_FREE_TUTORIAL_STATE,
  TutorialState,
  createInitialGuidedTutorialState,
} from './unlocks';
import { ZONE_IND_HIGH, ZONE_RES_LOW } from './zones';

export interface CityWorldData {
  terrain: TerrainState;
  roads: Uint8Array;
  flyovers: Uint8Array;
  seaLanes: Uint8Array;
  zones: Uint8Array;
  buildings: BuildingRecord[];
  facilities: FacilityRecord[];
  treasury: number;
  nextBuildingId: number;
  nextFacilityId: number;
  sim: SimState;
  tutorialState: TutorialState;
  muted: boolean;
  volume: number;
  settings: CitySettings;
}

export interface SerializedFacilityRow {
  id: number;
  type: FacilityType;
  gx: number;
  gz: number;
  yaw: number;
  active: boolean;
  manualDisabled?: boolean;
}

export interface CompactCitySave {
  version: number;
  seed: string;
  treasury: number;
  nextBuildingId: number;
  nextFacilityId: number;
  simYear: number;
  simMonth: number;
  simDay: number;
  totalDays: number;
  dayTime: number;
  simTickCounter?: number;
  speed: SimSpeed;
  mode: GameMode;
  sandbox: boolean;
  starter?: boolean;
  tutorialState?: TutorialState;
  negativeMonths: number;
  taxRates: TaxRates;
  serviceBudgetPct: number;
  policies?: Partial<CityPolicies>;
  loanPrincipal?: number;
  budgetHistory: MonthlyBudgetRecord[];
  unlockedMilestones: MilestoneId[];
  muted: boolean;
  volume: number;
  settings?: Partial<CitySettings>;
  heightsB64: string;
  roadsB64: string;
  flyoversB64?: string;
  seaLanesB64?: string;
  zonesB64: string;
  treeGridB64: string;
  buildings: number[][];
  facilities: SerializedFacilityRow[];
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  }
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    const slice = bytes.subarray(i, Math.min(i + chunk, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array | null {
  if (typeof b64 !== 'string' || b64.length === 0) return null;
  try {
    if (typeof Buffer !== 'undefined') {
      if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) return null;
      const buf = Buffer.from(b64, 'base64');
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    }
    const binary = atob(b64);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

export function createNewCityWorld(
  seed: string,
  mode: GameMode = 'relaxed',
  sandbox = false
): CityWorldData {
  return {
    terrain: generateTerrain(seed),
    roads: new Uint8Array(TOTAL_CELLS),
    flyovers: new Uint8Array(TOTAL_CELLS),
    seaLanes: new Uint8Array(TOTAL_CELLS),
    zones: new Uint8Array(TOTAL_CELLS),
    buildings: [],
    facilities: [],
    treasury: STARTING_TREASURY,
    nextBuildingId: 1,
    nextFacilityId: 1,
    sim: createInitialSimState(mode, sandbox, false),
    tutorialState: { ...DEFAULT_FREE_TUTORIAL_STATE },
    muted: false,
    volume: 0.45,
    settings: { ...DEFAULT_CITY_SETTINGS },
  };
}

export function createGuidedStarterWorld(
  seed: string,
  mode: GameMode = 'relaxed',
  sandbox = false
): CityWorldData {
  const terrain = generateStarterTerrain(seed);
  const roads = new Uint8Array(TOTAL_CELLS);
  for (let i = 0; i < STARTER_ROAD_ENTRY_CELLS.length; i++) {
    const c = STARTER_ROAD_ENTRY_CELLS[i];
    roads[cellIndex(c.gx, c.gz)] = ROAD_STREET;
  }
  return {
    terrain,
    roads,
    flyovers: new Uint8Array(TOTAL_CELLS),
    seaLanes: new Uint8Array(TOTAL_CELLS),
    zones: new Uint8Array(TOTAL_CELLS),
    buildings: [],
    facilities: [],
    treasury: GUIDED_STARTING_TREASURY,
    nextBuildingId: 1,
    nextFacilityId: 1,
    sim: createInitialSimState(mode, sandbox, true),
    tutorialState: createInitialGuidedTutorialState(),
    muted: false,
    volume: 0.45,
    settings: { ...DEFAULT_CITY_SETTINGS },
  };
}

export function serializeCitySave(data: CityWorldData): CompactCitySave {
  const quantHeights = new Int16Array(TOTAL_CELLS);
  for (let i = 0; i < TOTAL_CELLS; i++) {
    const q = Math.round(data.terrain.heights[i] * HEIGHT_QUANT_SCALE);
    quantHeights[i] = Math.max(-32767, Math.min(32767, q));
  }
  const heightBytes = new Uint8Array(quantHeights.buffer, quantHeights.byteOffset, quantHeights.byteLength);

  return {
    version: SAVE_VERSION,
    seed: data.terrain.seed,
    treasury: Math.round(data.treasury),
    nextBuildingId: data.nextBuildingId,
    nextFacilityId: data.nextFacilityId,
    simYear: data.sim.year,
    simMonth: data.sim.month,
    simDay: data.sim.day,
    totalDays: data.sim.totalDays,
    dayTime: Number(data.sim.dayTime.toFixed(4)),
    simTickCounter: data.sim.tickCounter,
    speed: data.sim.speed,
    mode: data.sim.mode,
    sandbox: data.sim.sandbox,
    starter: data.sim.starter,
    tutorialState: { ...data.tutorialState },
    negativeMonths: data.sim.negativeMonths,
    taxRates: { ...data.sim.taxRates },
    serviceBudgetPct: data.sim.serviceBudgetPct,
    policies: { ...data.sim.policies },
    loanPrincipal: Math.round(data.sim.loanPrincipal),
    budgetHistory: data.sim.budgetHistory.slice(-12),
    unlockedMilestones: [...data.sim.unlockedMilestones],
    muted: data.muted,
    volume: Number(data.volume.toFixed(3)),
    settings: { ...data.settings },
    heightsB64: bytesToBase64(heightBytes),
    roadsB64: bytesToBase64(data.roads),
    flyoversB64: bytesToBase64(data.flyovers),
    seaLanesB64: bytesToBase64(data.seaLanes),
    zonesB64: bytesToBase64(data.zones),
    treeGridB64: bytesToBase64(data.terrain.treeGrid),
    buildings: data.buildings.map((b) => [
      b.id,
      b.zoneCode,
      b.level,
      b.gx,
      b.gz,
      b.footprint,
      Number(b.yaw.toFixed(3)),
      Number(b.spawnElapsed.toFixed(2)),
      b.colorVariant,
      b.residents,
      b.jobs,
      b.happiness,
      b.landValue,
      b.hasPower ? 1 : 0,
      b.hasWater ? 1 : 0,
      b.unservedTicks,
      b.abandoned ? 1 : 0,
    ]),
    facilities: data.facilities.map((f) => ({
      id: f.id,
      type: f.type,
      gx: f.gx,
      gz: f.gz,
      yaw: Number(f.yaw.toFixed(3)),
      active: f.active,
      ...(f.manualDisabled ? { manualDisabled: true } : {}),
    })),
  };
}

const VALID_MILESTONE_IDS = new Set<MilestoneId>([
  'hamlet',
  'village',
  'town',
  'city',
  'metropolis',
]);

export function validateAndDecodeCitySave(rawObj: unknown): CityWorldData | null {
  if (!rawObj || typeof rawObj !== 'object') return null;
  const raw = rawObj as Partial<CompactCitySave>;

  if (raw.version !== SAVE_VERSION && raw.version !== 5 && raw.version !== 4) return null;
  if (typeof raw.seed !== 'string' || raw.seed.trim().length === 0 || raw.seed.length > 64) {
    return null;
  }
  if (
    typeof raw.treasury !== 'number' ||
    !Number.isFinite(raw.treasury) ||
    raw.treasury < -10_000_000 ||
    raw.treasury > 100_000_000
  ) {
    return null;
  }

  const heightBytes = base64ToBytes(raw.heightsB64 ?? '');
  const roadsBytes = base64ToBytes(raw.roadsB64 ?? '');
  const zonesBytes = base64ToBytes(raw.zonesB64 ?? '');
  const treeBytes = base64ToBytes(raw.treeGridB64 ?? '');

  const flyoversBytes = raw.flyoversB64 ? base64ToBytes(raw.flyoversB64) : new Uint8Array(TOTAL_CELLS);
  const seaLanesBytes = raw.seaLanesB64 ? base64ToBytes(raw.seaLanesB64) : new Uint8Array(TOTAL_CELLS);

  if (!heightBytes || !roadsBytes || !zonesBytes || !treeBytes || !flyoversBytes || !seaLanesBytes) return null;
  if (heightBytes.byteLength !== TOTAL_CELLS * 2) return null;
  if (roadsBytes.length !== TOTAL_CELLS) return null;
  if (flyoversBytes.length !== TOTAL_CELLS) return null;
  if (seaLanesBytes.length !== TOTAL_CELLS) return null;
  if (zonesBytes.length !== TOTAL_CELLS) return null;
  if (treeBytes.length !== TOTAL_CELLS) return null;

  const heights = new Float32Array(TOTAL_CELLS);
  const view = new DataView(heightBytes.buffer, heightBytes.byteOffset, heightBytes.byteLength);
  for (let i = 0; i < TOTAL_CELLS; i++) {
    const h = view.getInt16(i * 2, true) / HEIGHT_QUANT_SCALE;
    if (!Number.isFinite(h) || h < MIN_HEIGHT - 1 || h > MAX_HEIGHT + 1) return null;
    heights[i] = h;
  }

  for (let i = 0; i < TOTAL_CELLS; i++) {
    if (roadsBytes[i] > ROAD_HIGHWAY) return null;
    if (flyoversBytes[i] > 2) return null;
    if (seaLanesBytes[i] > 1) return null;
    if (zonesBytes[i] > ZONE_IND_HIGH) return null;
    if (treeBytes[i] !== 0 && treeBytes[i] !== 1) return null;
  }

  const parsedTutorialState: TutorialState =
    raw.version === 4 || !raw.tutorialState || typeof raw.tutorialState !== 'object'
      ? { ...DEFAULT_FREE_TUTORIAL_STATE }
      : {
          status:
            raw.tutorialState.status === 'not_started' ||
            raw.tutorialState.status === 'in_progress' ||
            raw.tutorialState.status === 'completed' ||
            raw.tutorialState.status === 'skipped'
              ? raw.tutorialState.status
              : 'completed',
          stepId: typeof raw.tutorialState.stepId === 'string' ? raw.tutorialState.stepId : undefined,
          startMode: raw.tutorialState.startMode === 'guided' ? 'guided' : 'free',
        };
  const isStarterSave = raw.version >= 5 && Boolean(raw.starter);

  const baseTerrain =
    parsedTutorialState.startMode === 'guided'
      ? generateStarterTerrain(raw.seed)
      : generateTerrain(raw.seed);
  const trees = baseTerrain.trees.filter((t) => treeBytes[cellIndex(t.gx, t.gz)] === 1);

  if (!Array.isArray(raw.buildings)) return null;
  const buildings: BuildingRecord[] = [];
  let maxId = 0;

  for (let i = 0; i < raw.buildings.length && buildings.length < MAX_BUILDINGS; i++) {
    const row = raw.buildings[i];
    if (!Array.isArray(row) || row.length < 9) return null;
    const [
      id,
      zoneCode,
      level,
      gx,
      gz,
      footprint,
      yaw,
      spawnElapsed,
      colorVariant,
      residents = 0,
      jobs = 0,
      happiness = 72,
      landValue = 35,
      hasPower = 1,
      hasWater = 1,
      unservedTicks = 0,
      abandoned = 0,
    ] = row;

    if (
      !Number.isInteger(id) ||
      id <= 0 ||
      !Number.isInteger(zoneCode) ||
      zoneCode < ZONE_RES_LOW ||
      zoneCode > ZONE_IND_HIGH ||
      (level !== 1 && level !== 2 && level !== 3) ||
      !isValidCell(gx, gz) ||
      (footprint !== 1 && footprint !== 2) ||
      gx + footprint > GRID_SIZE ||
      gz + footprint > GRID_SIZE ||
      typeof yaw !== 'number' ||
      !Number.isFinite(yaw) ||
      typeof spawnElapsed !== 'number' ||
      !Number.isFinite(spawnElapsed) ||
      !Number.isInteger(colorVariant)
    ) {
      return null;
    }

    buildings.push({
      id,
      zoneCode,
      level,
      gx,
      gz,
      footprint,
      yaw,
      spawnElapsed: Math.max(0, spawnElapsed),
      colorVariant: Math.abs(colorVariant) % 4,
      residents: typeof residents === 'number' && Number.isFinite(residents) ? Math.max(0, Math.round(residents)) : 0,
      jobs: typeof jobs === 'number' && Number.isFinite(jobs) ? Math.max(0, Math.round(jobs)) : 0,
      happiness: typeof happiness === 'number' && Number.isFinite(happiness) ? Math.max(0, Math.min(100, Math.round(happiness))) : 72,
      landValue: typeof landValue === 'number' && Number.isFinite(landValue) ? Math.max(0, Math.min(100, Math.round(landValue))) : 35,
      hasPower: hasPower !== 0,
      hasWater: hasWater !== 0,
      unservedTicks: typeof unservedTicks === 'number' && Number.isFinite(unservedTicks) ? Math.max(0, Math.round(unservedTicks)) : 0,
      abandoned: abandoned === 1,
    });
    if (id > maxId) maxId = id;
  }

  if (!Array.isArray(raw.facilities)) return null;
  const facilities: FacilityRecord[] = [];
  let maxFacId = 0;

  for (let i = 0; i < raw.facilities.length && facilities.length < MAX_FACILITIES; i++) {
    const row = raw.facilities[i];
    if (!row || typeof row !== 'object') return null;
    if (
      !Number.isInteger(row.id) ||
      row.id <= 0 ||
      !VALID_FACILITY_TYPES.includes(row.type as FacilityType) ||
      !isValidCell(row.gx, row.gz) ||
      typeof row.yaw !== 'number' ||
      !Number.isFinite(row.yaw)
    ) {
      return null;
    }
    const def = FACILITY_DEFS[row.type];
    if (row.gx + def.footprint > GRID_SIZE || row.gz + def.footprint > GRID_SIZE) {
      return null;
    }
    facilities.push({
      id: row.id,
      type: row.type,
      gx: row.gx,
      gz: row.gz,
      footprint: def.footprint,
      yaw: row.yaw,
      active: row.active !== false,
      manualDisabled: Boolean(row.manualDisabled),
    });
    if (row.id > maxFacId) maxFacId = row.id;
  }

  const mode: GameMode = raw.mode === 'classic' ? 'classic' : 'relaxed';
  const sim = createInitialSimState(mode, Boolean(raw.sandbox), isStarterSave);

  if (typeof raw.simYear === 'number' && Number.isInteger(raw.simYear) && raw.simYear >= 1) {
    sim.year = raw.simYear;
  }
  if (
    typeof raw.simMonth === 'number' &&
    Number.isInteger(raw.simMonth) &&
    raw.simMonth >= 1 &&
    raw.simMonth <= 12
  ) {
    sim.month = raw.simMonth;
  }
  if (
    typeof raw.simDay === 'number' &&
    Number.isInteger(raw.simDay) &&
    raw.simDay >= 1 &&
    raw.simDay <= SIM_DAYS_PER_MONTH
  ) {
    sim.day = raw.simDay;
  }
  if (typeof raw.totalDays === 'number' && Number.isInteger(raw.totalDays) && raw.totalDays >= 1) {
    sim.totalDays = raw.totalDays;
  }
  if (typeof raw.dayTime === 'number' && Number.isFinite(raw.dayTime)) {
    sim.dayTime = ((raw.dayTime % 1) + 1) % 1;
  }
  if (typeof raw.simTickCounter === 'number' && Number.isInteger(raw.simTickCounter) && raw.simTickCounter >= 0) {
    sim.tickCounter = raw.simTickCounter;
  }
  if (raw.speed === 0 || raw.speed === 1 || raw.speed === 2 || raw.speed === 3) {
    sim.speed = raw.speed;
  }
  if (typeof raw.negativeMonths === 'number' && Number.isInteger(raw.negativeMonths) && raw.negativeMonths >= 0) {
    sim.negativeMonths = raw.negativeMonths;
  }
  if (raw.taxRates && typeof raw.taxRates === 'object') {
    const clampTax = (v: unknown, fb: number) =>
      typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(20, Math.round(v))) : fb;
    sim.taxRates = {
      residential: clampTax(raw.taxRates.residential, DEFAULT_TAX_RATES.residential),
      commercial: clampTax(raw.taxRates.commercial, DEFAULT_TAX_RATES.commercial),
      industrial: clampTax(raw.taxRates.industrial, DEFAULT_TAX_RATES.industrial),
    };
  }
  if (typeof raw.serviceBudgetPct === 'number' && Number.isFinite(raw.serviceBudgetPct)) {
    sim.serviceBudgetPct = Math.max(50, Math.min(150, Math.round(raw.serviceBudgetPct)));
  }
  if (raw.policies && typeof raw.policies === 'object') {
    sim.policies = {
      freeTransit: Boolean(raw.policies.freeTransit ?? DEFAULT_CITY_POLICIES.freeTransit),
      recyclingDrive: Boolean(raw.policies.recyclingDrive ?? DEFAULT_CITY_POLICIES.recyclingDrive),
      cleanEnergy: Boolean(raw.policies.cleanEnergy ?? DEFAULT_CITY_POLICIES.cleanEnergy),
      smokeDetectors: Boolean(raw.policies.smokeDetectors ?? DEFAULT_CITY_POLICIES.smokeDetectors),
      highTechHousing: Boolean(raw.policies.highTechHousing ?? DEFAULT_CITY_POLICIES.highTechHousing),
      smallBusinessBoost: Boolean(raw.policies.smallBusinessBoost ?? DEFAULT_CITY_POLICIES.smallBusinessBoost),
    };
  }
  if (typeof raw.loanPrincipal === 'number' && Number.isFinite(raw.loanPrincipal)) {
    sim.loanPrincipal = Math.max(0, Math.min(200_000, Math.round(raw.loanPrincipal)));
  }
  if (Array.isArray(raw.budgetHistory)) {
    sim.budgetHistory = raw.budgetHistory
      .filter(
        (h): h is MonthlyBudgetRecord =>
          Boolean(h) &&
          typeof h.monthLabel === 'string' &&
          typeof h.income === 'number' &&
          Number.isFinite(h.income) &&
          typeof h.expenses === 'number' &&
          Number.isFinite(h.expenses)
      )
      .slice(-12);
  }
  if (Array.isArray(raw.unlockedMilestones)) {
    const valid = raw.unlockedMilestones.filter((m): m is MilestoneId => VALID_MILESTONE_IDS.has(m));
    sim.unlockedMilestones = valid.includes('hamlet') ? valid : ['hamlet', ...valid];
  }

  const nextBuildingId =
    typeof raw.nextBuildingId === 'number' &&
    Number.isInteger(raw.nextBuildingId) &&
    raw.nextBuildingId > maxId
      ? raw.nextBuildingId
      : maxId + 1;

  const nextFacilityId =
    typeof raw.nextFacilityId === 'number' &&
    Number.isInteger(raw.nextFacilityId) &&
    raw.nextFacilityId > maxFacId
      ? raw.nextFacilityId
      : maxFacId + 1;

  const rawSettings = raw.settings && typeof raw.settings === 'object' ? raw.settings : {};
  const validQuality: QualityPreset =
    rawSettings.quality === 'low' ||
    rawSettings.quality === 'medium' ||
    rawSettings.quality === 'high' ||
    rawSettings.quality === 'auto'
      ? rawSettings.quality
      : DEFAULT_CITY_SETTINGS.quality;
  const validWeather: WeatherType =
    rawSettings.weather === 'rain' ||
    rawSettings.weather === 'fog' ||
    rawSettings.weather === 'clear'
      ? rawSettings.weather
      : DEFAULT_CITY_SETTINGS.weather;
  const validDriveSide: DriveSide =
    rawSettings.driveSide === 'left' || rawSettings.driveSide === 'right'
      ? rawSettings.driveSide
      : DEFAULT_CITY_SETTINGS.driveSide;
  const validTextures: TextureSetting =
    rawSettings.textures === 'on' ||
    rawSettings.textures === 'off' ||
    rawSettings.textures === 'auto'
      ? rawSettings.textures
      : DEFAULT_CITY_SETTINGS.textures;

  return {
    terrain: {
      seed: baseTerrain.seed,
      heights,
      trees,
      treeGrid: new Uint8Array(treeBytes),
    },
    roads: new Uint8Array(roadsBytes),
    flyovers: new Uint8Array(flyoversBytes),
    seaLanes: new Uint8Array(seaLanesBytes),
    zones: new Uint8Array(zonesBytes),
    buildings,
    facilities,
    treasury: Math.round(raw.treasury),
    nextBuildingId,
    nextFacilityId,
    sim,
    tutorialState: parsedTutorialState,
    muted: Boolean(raw.muted),
    volume:
      typeof raw.volume === 'number' && Number.isFinite(raw.volume)
        ? Math.max(0, Math.min(1, raw.volume))
        : 0.45,
    settings: {
      quality: validQuality,
      textures: validTextures,
      miniatureLook:
        typeof rawSettings.miniatureLook === 'boolean'
          ? rawSettings.miniatureLook
          : DEFAULT_CITY_SETTINGS.miniatureLook,
      weather: validWeather,
      driveSide: validDriveSide,
      reduceMotion:
        typeof rawSettings.reduceMotion === 'boolean'
          ? rawSettings.reduceMotion
          : DEFAULT_CITY_SETTINGS.reduceMotion,
    },
  };
}

export function loadCitySaveFromStorage(): CityWorldData {
  try {
    const keys = [SAVE_STORAGE_KEY, ...LEGACY_SAVE_STORAGE_KEYS];
    for (let i = 0; i < keys.length; i++) {
      const raw = window.localStorage.getItem(keys[i]);
      if (raw) {
        const decoded = validateAndDecodeCitySave(JSON.parse(raw));
        if (decoded) return decoded;
      }
    }
  } catch {
    // Fallback cleanly to a fresh seeded city
  }
  return createNewCityWorld('cedar-101');
}

export function persistCitySaveToStorage(data: CityWorldData): boolean {
  try {
    const compact = serializeCitySave(data);
    window.localStorage.setItem(SAVE_STORAGE_KEY, JSON.stringify(compact));
    return true;
  } catch {
    return false;
  }
}

export function exportCitySaveJson(data: CityWorldData): string {
  return JSON.stringify(serializeCitySave(data), null, 2);
}

export function parseAndValidateCitySaveJson(jsonText: string): CityWorldData | null {
  try {
    const parsed = JSON.parse(jsonText);
    return validateAndDecodeCitySave(parsed);
  } catch {
    return null;
  }
}

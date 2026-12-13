/**
 * Named tuning constants and palette values for Tiny Metropolis.
 */

export const GAME_NAME = 'Tiny Metropolis';

// Grid & Chunking
export const GRID_SIZE = 96; // 96 x 96 cells
export const CHUNK_SIZE = 16; // 16 x 16 cells per terrain chunk
export const CHUNKS_PER_AXIS = GRID_SIZE / CHUNK_SIZE; // 6 x 6 = 36 chunks
export const CELL_SIZE = 1.0;
export const TOTAL_CELLS = GRID_SIZE * GRID_SIZE; // 9216

// Elevation & Buildability
export const WATER_LEVEL = 0.0;
export const MIN_HEIGHT = -3.0;
export const MAX_HEIGHT = 11.5;
export const SLOPE_LIMIT = 0.48; // max neighbor height delta for buildable cells
export const HEIGHT_QUANT_SCALE = 1000; // Int16 quantization factor for compact saves

// Economy & Road Costs
export const STARTING_TREASURY = 50000;
export const COST_STREET = 10;
export const COST_AVENUE = 25;
export const COST_BRIDGE = 40;
export const COST_HIGHWAY = 45;
export const COST_BUS_STOP_STUB = 120;
export const UPKEEP_STREET = 0.8;
export const UPKEEP_AVENUE = 2.0;
export const UPKEEP_BRIDGE = 3.0;
export const UPKEEP_HIGHWAY = 3.5;
export const BULLDOZE_ROAD_REFUND_RATE = 0.5;
export const MAX_BRIDGE_LENGTH = 12;

// Traffic & Pedestrians
export const MAX_VEHICLES = 300;
export const MAX_PEDESTRIANS = 150;
export const TRAFFIC_PATH_BUDGET_MS = 4.0;
export const MAX_PATH_REQUESTS_PER_FRAME = 18;
export const TRAFFIC_SAFE_HEADWAY = 0.62;
export const TRAFFIC_INTERSECTION_SLOW_FACTOR = 0.58;
export const TRAFFIC_BUSY_THRESHOLD = 0.78;
export const ROAD_TRAFFIC_SPECS = {
  street: { lanes: 1, capacity: 4.5, speed: 2.35 },
  bridge_street: { lanes: 1, capacity: 4.5, speed: 2.2 },
  avenue: { lanes: 2, capacity: 12.5, speed: 3.45 },
  bridge_avenue: { lanes: 2, capacity: 12.5, speed: 3.25 },
  highway: { lanes: 2, capacity: 24.0, speed: 4.8 },
} as const;

// Simulation Timing (4 ticks/sec, 1 day = 30s at 1x, 1 month = 3 days)
export const SIM_TICKS_PER_SEC = 4;
export const SIM_FIXED_DT = 1 / SIM_TICKS_PER_SEC; // 0.25s
export const SIM_DAYS_PER_MONTH = 3;
export const DAY_CYCLE_DURATION_SEC = 30; // 1 in-game calendar day = 30s at 1x
export const DAY_NIGHT_CYCLE_DURATION_SEC = 780; // Full day-to-night cycle = 13 min at 1x (< 15 min)
export const SIM_FRAME_BUDGET_MS = 18; // reduce per-tick slice work if frame rises above 18ms
export const CLASSIC_NEGATIVE_MONTHS_LIMIT = 3;
export const CLASSIC_ABANDON_TICKS = 160; // ~40s unserved before abandonment in Classic mode

// Zoning & Buildings
export const ZONE_ROAD_RANGE = 2; // max distance from road
export const MAX_TREES = 2200;
export const MAX_BUILDINGS = 1600;
export const MAX_FACILITIES = 360;
export const BUILD_SPAWN_DURATION_SEC = 3.0;
export const BUILDING_SPAWN_INTERVAL_SEC = 2.0;

// History & Save
export const MAX_UNDO_STEPS = 30;
export const AUTOSAVE_INTERVAL_MS = 30000;
export const SAVE_VERSION = 3;
export const SAVE_STORAGE_KEY = 'tiny_metropolis_save_v3';

// Camera & Input
export const CAMERA_MIN_DISTANCE = 10;
export const CAMERA_MAX_DISTANCE = 128;
export const CAMERA_MIN_POLAR = 0.25;
export const CAMERA_MAX_POLAR = Math.PI * 0.45;
export const CAMERA_DAMPING = 0.08;
export const CAMERA_PAN_SPEED = 24;
export const CAMERA_KEY_ROTATE_SPEED = 1.4;
export const CAMERA_TERRAIN_CLEARANCE = 2.4;

// Performance & Settings
export const MAX_PIXEL_RATIO_DESKTOP = 2;
export const MAX_PIXEL_RATIO_TOUCH = 1.5;

export type QualityPreset = 'auto' | 'low' | 'medium' | 'high';
export type TextureSetting = 'auto' | 'on' | 'off';
export type WeatherType = 'clear' | 'rain' | 'fog';
export type DriveSide = 'right' | 'left';

export const PHONE_TEXTURE_MEMORY_BUDGET_MB = 96;

export interface CitySettings {
  quality: QualityPreset;
  textures: TextureSetting;
  miniatureLook: boolean;
  weather: WeatherType;
  driveSide: DriveSide;
  reduceMotion: boolean;
}

export const DEFAULT_CITY_SETTINGS: CitySettings = {
  quality: 'auto',
  textures: 'auto',
  miniatureLook: false,
  weather: 'clear',
  driveSide: 'right',
  reduceMotion: false,
};

// Progression Milestones (by population)
export type MilestoneId = 'hamlet' | 'village' | 'town' | 'city' | 'metropolis';

export interface MilestoneDef {
  id: MilestoneId;
  name: string;
  population: number;
  unlockSummary: string;
}

export const MILESTONES: readonly MilestoneDef[] = [
  {
    id: 'hamlet',
    name: 'Hamlet',
    population: 0,
    unlockSummary: 'Streets, Bridges, Low-Density Zones, Power, Water, Fire, Police, Garbage & Small Parks',
  },
  {
    id: 'village',
    name: 'Village',
    population: 500,
    unlockSummary: 'Unlocks Avenues & High-Density Residential and Commercial zones',
  },
  {
    id: 'town',
    name: 'Town',
    population: 2000,
    unlockSummary: 'Unlocks Clinics & Schools',
  },
  {
    id: 'city',
    name: 'City',
    population: 8000,
    unlockSummary: 'Unlocks Highways, Large Parks & City Hall',
  },
  {
    id: 'metropolis',
    name: 'Metropolis',
    population: 25000,
    unlockSummary: 'Unlocks Stadium & University landmarks',
  },
] as const;

export const INITIAL_DEMAND = {
  residential: 0.65,
  commercial: 0.35,
  industrial: 0.5,
} as const;

export const DEFAULT_TAX_RATES = {
  residential: 9,
  commercial: 9,
  industrial: 9,
} as const;

// Terrain & city architectural palette
export const PALETTE = {
  grassLight: 0x7cb97a,
  grassMid: 0x67a368,
  grassHill: 0x568c5a,
  sandShore: 0xdfd0a8,
  rockSlope: 0x7c7b74,
  rockAlpine: 0x686e78,
  rockSnow: 0xf4f8fc,
  riverBed: 0x4c7c91,
  waterSurface: 0x4b9bc4,
  waterFoam: 0xeaf6fb,

  treePine: 0x3b6e52,
  treeBroad: 0x58965d,
  treeBark: 0x6d513c,

  roadAsphalt: 0x43484f,
  roadAvenue: 0x373c42,
  roadHighway: 0x2a2f36,
  roadSidewalk: 0xc8c4ba,
  roadLineYellow: 0xe6be53,
  roadLineWhite: 0xeae8e1,
  bridgeDeck: 0x8f8a80,
  bridgeRail: 0xd4d0c5,
  lampGlow: 0xffe08c,

  zoneResLow: 0x66cc7a,
  zoneResHigh: 0x2ea04b,
  zoneComLow: 0x63aef2,
  zoneComHigh: 0x2d74c7,
  zoneInd: 0xe8c547,
  zoneAllowed: 0xd8eadb,
  ghostValid: 0x5bd47a,
  ghostInvalid: 0xe66565,

  scaffoldWood: 0xc29867,
  dustPuff: 0xe6dfd0,
} as const;

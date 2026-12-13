/**
 * Named tuning constants and palette values for Tiny Metropolis.
 */

export const GAME_NAME = 'Tiny Metropolis';

// Grid & Chunking
export const GRID_SIZE = 128; // 128 x 128 cells (+78% buildable land)
export const CHUNK_SIZE = 16; // 16 x 16 cells per terrain chunk
export const CHUNKS_PER_AXIS = GRID_SIZE / CHUNK_SIZE; // 8 x 8 = 64 chunks
export const CELL_SIZE = 1.0;
export const TOTAL_CELLS = GRID_SIZE * GRID_SIZE; // 16384

// Elevation & Buildability
export const WATER_LEVEL = 0.0;
export const MIN_HEIGHT = -4.0;
export const MAX_HEIGHT = 16.0;
export const SLOPE_LIMIT = 0.52; // max neighbor height delta for buildable cells
export const HEIGHT_QUANT_SCALE = 1000; // Int16 quantization factor for compact saves

// Economy & Road / Maritime Costs
export const STARTING_TREASURY = 65000;
export const COST_STREET = 10;
export const COST_AVENUE = 25;
export const COST_BRIDGE = 40;
export const COST_HIGHWAY = 45;
export const COST_FLYOVER = 60;
export const COST_SEA_LANE = 8;
export const COST_BUS_STOP_STUB = 120;
export const UPKEEP_STREET = 0.8;
export const UPKEEP_AVENUE = 2.0;
export const UPKEEP_BRIDGE = 3.0;
export const UPKEEP_HIGHWAY = 3.5;
export const UPKEEP_FLYOVER = 4.2;
export const UPKEEP_SEA_LANE = 0.2;
export const FLYOVER_ELEVATION = 1.48;
export const BULLDOZE_ROAD_REFUND_RATE = 0.5;
export const MAX_BRIDGE_LENGTH = 16;

// Traffic, Maritime & Pedestrians
export const MAX_VEHICLES = 360;
export const MAX_PEDESTRIANS = 180;
export const MAX_SHIPS = 42;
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
  flyover: { lanes: 2, capacity: 26.0, speed: 5.2 },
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
export const MAX_TREES = 3400;
export const MAX_BUILDINGS = 2600;
export const MAX_FACILITIES = 480;
export const BUILD_SPAWN_DURATION_SEC = 3.0;
export const BUILDING_SPAWN_INTERVAL_SEC = 1.8;

// History & Save
export const MAX_UNDO_STEPS = 30;
export const AUTOSAVE_INTERVAL_MS = 30000;
export const SAVE_VERSION = 4;
export const SAVE_STORAGE_KEY = 'tiny_metropolis_save_v4';

// Camera & Input
export const CAMERA_MIN_DISTANCE = 6.5;
export const CAMERA_MAX_DISTANCE = 152;
export const CAMERA_MIN_POLAR = 0.22;
export const CAMERA_MAX_POLAR = Math.PI * 0.45;
export const CAMERA_DAMPING = 0.08;
export const CAMERA_PAN_SPEED = 28;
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

export interface CityPolicies {
  freeTransit: boolean;
  recyclingDrive: boolean;
  cleanEnergy: boolean;
  smokeDetectors: boolean;
  highTechHousing: boolean;
  smallBusinessBoost: boolean;
}

export const DEFAULT_CITY_POLICIES: CityPolicies = {
  freeTransit: false,
  recyclingDrive: false,
  cleanEnergy: false,
  smokeDetectors: false,
  highTechHousing: false,
  smallBusinessBoost: false,
};

export type CityPolicyId = keyof CityPolicies;

export interface CityPolicyDef {
  id: CityPolicyId;
  label: string;
  costPerPopOrFlat: string;
  summary: string;
}

export const CITY_POLICY_DEFS: readonly CityPolicyDef[] = [
  {
    id: 'freeTransit',
    label: 'Free Public Transit',
    costPerPopOrFlat: '$65/mo + $0.05/pop',
    summary: 'Boosts transit ridership & happiness while cutting street traffic congestion by ~25%.',
  },
  {
    id: 'recyclingDrive',
    label: 'Citywide Recycling',
    costPerPopOrFlat: '$45/mo',
    summary: 'Reduces industrial & residential garbage load by 25% and lowers city pollution.',
  },
  {
    id: 'cleanEnergy',
    label: 'Clean Energy Standards',
    costPerPopOrFlat: '$55/mo',
    summary: 'Reduces power consumption by 12% and elevates land value around green utilities.',
  },
  {
    id: 'smokeDetectors',
    label: 'Smoke Detector Mandate',
    costPerPopOrFlat: '$35/mo',
    summary: 'Boosts fire safety rating across all neighborhoods and slows hazard escalation.',
  },
  {
    id: 'highTechHousing',
    label: 'High-Tech Housing',
    costPerPopOrFlat: '$75/mo',
    summary: 'Increases residential land value (+14%) and accelerates upgrades to luxury towers.',
  },
  {
    id: 'smallBusinessBoost',
    label: 'Small Business Support',
    costPerPopOrFlat: '$60/mo',
    summary: 'Stimulates commercial demand & retail tax revenue by +12%.',
  },
] as const;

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
    unlockSummary: 'Streets, Bridges, Sea Lanes, Low-Density Zones, Power, Water, Fire, Police, Garbage & Parks',
  },
  {
    id: 'village',
    name: 'Village',
    population: 500,
    unlockSummary: 'Unlocks Avenues, Bus Depots, Ferries & High-Density Residential and Commercial zones',
  },
  {
    id: 'town',
    name: 'Town',
    population: 2000,
    unlockSummary: 'Unlocks Clinics, High Schools, Recycling Centers, Cargo Harbors & Water Treatment',
  },
  {
    id: 'city',
    name: 'City',
    population: 8000,
    unlockSummary: 'Unlocks Highways, Elevated Flyovers, Metro Stations, Large Parks & City Hall',
  },
  {
    id: 'metropolis',
    name: 'Metropolis',
    population: 25000,
    unlockSummary: 'Unlocks Geothermal Plants, Stadium, Observation Tower & University landmarks',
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
  grassLight: 0x82dc58,
  grassMid: 0x62c244,
  grassHill: 0x45a337,
  sandShore: 0xebd79b,
  rockSlope: 0x77828d,
  rockAlpine: 0x627182,
  rockSnow: 0xf7fbff,
  riverBed: 0x245ca8,
  waterSurface: 0x358be6,
  waterFoam: 0xf2fbff,

  treePine: 0x29873d,
  treeBroad: 0x4eb848,
  treeBark: 0x78553b,

  roadAsphalt: 0x414852,
  roadAvenue: 0x353b45,
  roadHighway: 0x292f38,
  roadSidewalk: 0xd2cec4,
  roadLineYellow: 0xf0c756,
  roadLineWhite: 0xf2f0ea,
  bridgeDeck: 0xc2b8a3,
  bridgeRail: 0xe2e8f0,
  lampGlow: 0xffe494,

  zoneResLow: 0x67d478,
  zoneResHigh: 0x2ba84b,
  zoneComLow: 0x5ab2fa,
  zoneComHigh: 0x2674d1,
  zoneInd: 0xf0cb46,
  zoneAllowed: 0xdaf0dd,
  ghostValid: 0x57db7b,
  ghostInvalid: 0xed6464,

  scaffoldWood: 0xc99c68,
  dustPuff: 0xeee7d8,
} as const;

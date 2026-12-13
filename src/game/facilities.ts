import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { BuildingRecord, getBuildingCells, removeBuildingsAtCells } from './buildings';
import {
  BULLDOZE_ROAD_REFUND_RATE,
  CELL_SIZE,
  GRID_SIZE,
  MAX_FACILITIES,
  MilestoneId,
  PALETTE,
  WATER_LEVEL,
} from './constants';
import { ROAD_NONE } from './roads';
import {
  TerrainState,
  cellIndex,
  cellToWorld,
  getCellHeight,
  isCellBuildable,
  isValidCell,
  isWaterCell,
  removeTreesAtCells,
  softFlattenCell,
} from './terrain';

export type FacilityCategory = 'utilities' | 'services' | 'transit' | 'parks';
export type FacilityUiCategory =
  | 'electricity'
  | 'water'
  | 'garbage'
  | 'healthcare'
  | 'fire'
  | 'police'
  | 'education'
  | 'transit'
  | 'parks'
  | 'landmarks';

export type FacilityType =
  | 'coal_plant'
  | 'wind_turbine'
  | 'offshore_wind'
  | 'solar_farm'
  | 'geothermal_plant'
  | 'water_pump'
  | 'water_tower'
  | 'water_treatment'
  | 'fire_station'
  | 'police_station'
  | 'clinic'
  | 'hospital'
  | 'medical_center'
  | 'library'
  | 'school'
  | 'high_school'
  | 'garbage_depot'
  | 'recycling_center'
  | 'bus_depot'
  | 'metro_station'
  | 'cargo_harbor'
  | 'cruise_port'
  | 'small_park'
  | 'large_park'
  | 'botanical_plaza'
  | 'city_hall'
  | 'university'
  | 'stadium'
  | 'observation_tower';

export type ServiceKind =
  | 'fire'
  | 'police'
  | 'clinic'
  | 'school'
  | 'garbage'
  | 'transit'
  | 'park'
  | 'landmark';

export interface FacilityDef {
  id: FacilityType;
  label: string;
  category: FacilityCategory;
  uiCategory: FacilityUiCategory;
  cost: number;
  upkeep: number;
  footprint: 1 | 2;
  powerOutput: number; // >0 for power plants
  solarScaled?: boolean; // zero at night
  waterOutput: number; // >0 for water plants
  requiresWaterEdge?: boolean;
  requiresWater?: boolean;
  serviceKind?: ServiceKind;
  serviceRadius: number;
  pollution: number; // positive pollutes, negative cleans (parks/treatment)
  noise: number;
  milestone: MilestoneId;
  summary: string;
}

export const FACILITY_DEFS: Record<FacilityType, FacilityDef> = {
  coal_plant: {
    id: 'coal_plant',
    label: 'Coal Plant',
    category: 'utilities',
    uiCategory: 'electricity',
    cost: 400,
    upkeep: 30,
    footprint: 1,
    powerOutput: 220,
    waterOutput: 0,
    serviceRadius: 0,
    pollution: 0.85,
    noise: 0.45,
    milestone: 'hamlet',
    summary: 'High power (220), heavy pollution',
  },
  wind_turbine: {
    id: 'wind_turbine',
    label: 'Wind Turbine',
    category: 'utilities',
    uiCategory: 'electricity',
    cost: 220,
    upkeep: 12,
    footprint: 1,
    powerOutput: 65,
    waterOutput: 0,
    serviceRadius: 0,
    pollution: 0,
    noise: 0.2,
    milestone: 'hamlet',
    summary: 'Clean power (65), mild hum',
  },
  offshore_wind: {
    id: 'offshore_wind',
    label: 'Offshore Wind',
    category: 'utilities',
    uiCategory: 'electricity',
    cost: 340,
    upkeep: 16,
    footprint: 1,
    powerOutput: 115,
    waterOutput: 0,
    requiresWater: true,
    serviceRadius: 0,
    pollution: 0,
    noise: 0.08,
    milestone: 'village',
    summary: '115 clean offshore power · place on sea/river',
  },
  solar_farm: {
    id: 'solar_farm',
    label: 'Solar Farm',
    category: 'utilities',
    uiCategory: 'electricity',
    cost: 350,
    upkeep: 14,
    footprint: 1,
    powerOutput: 140,
    solarScaled: true,
    waterOutput: 0,
    serviceRadius: 0,
    pollution: 0,
    noise: 0,
    milestone: 'hamlet',
    summary: 'Clean day power (140), 0 at night',
  },
  geothermal_plant: {
    id: 'geothermal_plant',
    label: 'Geothermal Plant',
    category: 'utilities',
    uiCategory: 'electricity',
    cost: 1650,
    upkeep: 62,
    footprint: 2,
    powerOutput: 440,
    waterOutput: 0,
    serviceRadius: 0,
    pollution: 0.06,
    noise: 0.16,
    milestone: 'city',
    summary: 'Massive steady clean baseload (440 MW)',
  },
  water_pump: {
    id: 'water_pump',
    label: 'Water Pump',
    category: 'utilities',
    uiCategory: 'water',
    cost: 280,
    upkeep: 18,
    footprint: 1,
    powerOutput: 0,
    waterOutput: 220,
    requiresWaterEdge: true,
    serviceRadius: 0,
    pollution: 0,
    noise: 0.15,
    milestone: 'hamlet',
    summary: '220 water · must touch river/lake/bay',
  },
  water_tower: {
    id: 'water_tower',
    label: 'Water Tower',
    category: 'utilities',
    uiCategory: 'water',
    cost: 220,
    upkeep: 14,
    footprint: 1,
    powerOutput: 0,
    waterOutput: 130,
    serviceRadius: 0,
    pollution: 0,
    noise: 0.05,
    milestone: 'hamlet',
    summary: '130 water pressure anywhere',
  },
  water_treatment: {
    id: 'water_treatment',
    label: 'Water Treatment',
    category: 'utilities',
    uiCategory: 'water',
    cost: 880,
    upkeep: 42,
    footprint: 2,
    powerOutput: 0,
    waterOutput: 420,
    serviceRadius: 10,
    pollution: -0.2,
    noise: 0.12,
    milestone: 'town',
    summary: '420 clean water + purifies surrounding zone',
  },
  fire_station: {
    id: 'fire_station',
    label: 'Fire Station',
    category: 'services',
    uiCategory: 'fire',
    cost: 380,
    upkeep: 32,
    footprint: 1,
    powerOutput: 0,
    waterOutput: 0,
    serviceKind: 'fire',
    serviceRadius: 12,
    pollution: 0,
    noise: 0.18,
    milestone: 'hamlet',
    summary: 'Safety coverage (radius 12)',
  },
  police_station: {
    id: 'police_station',
    label: 'Police Station',
    category: 'services',
    uiCategory: 'police',
    cost: 380,
    upkeep: 32,
    footprint: 1,
    powerOutput: 0,
    waterOutput: 0,
    serviceKind: 'police',
    serviceRadius: 12,
    pollution: 0,
    noise: 0.15,
    milestone: 'hamlet',
    summary: 'Crime & safety coverage (radius 12)',
  },
  clinic: {
    id: 'clinic',
    label: 'Clinic',
    category: 'services',
    uiCategory: 'healthcare',
    cost: 520,
    upkeep: 45,
    footprint: 1,
    powerOutput: 0,
    waterOutput: 0,
    serviceKind: 'clinic',
    serviceRadius: 14,
    pollution: 0,
    noise: 0.08,
    milestone: 'town',
    summary: 'Neighborhood health boost (radius 14)',
  },
  hospital: {
    id: 'hospital',
    label: 'Hospital',
    category: 'services',
    uiCategory: 'healthcare',
    cost: 1200,
    upkeep: 85,
    footprint: 2,
    powerOutput: 0,
    waterOutput: 0,
    serviceKind: 'clinic',
    serviceRadius: 20,
    pollution: 0,
    noise: 0.12,
    milestone: 'town',
    summary: 'Regional acute care & helipad (radius 20)',
  },
  medical_center: {
    id: 'medical_center',
    label: 'Medical Center',
    category: 'services',
    uiCategory: 'healthcare',
    cost: 2400,
    upkeep: 140,
    footprint: 2,
    powerOutput: 0,
    waterOutput: 0,
    serviceKind: 'clinic',
    serviceRadius: 26,
    pollution: 0,
    noise: 0.1,
    milestone: 'city',
    summary: 'Advanced citywide care campus (radius 26)',
  },
  library: {
    id: 'library',
    label: 'Public Library',
    category: 'services',
    uiCategory: 'education',
    cost: 290,
    upkeep: 20,
    footprint: 1,
    powerOutput: 0,
    waterOutput: 0,
    serviceKind: 'school',
    serviceRadius: 12,
    pollution: 0,
    noise: 0.02,
    milestone: 'hamlet',
    summary: 'Early education & land value (radius 12)',
  },
  school: {
    id: 'school',
    label: 'Elementary School',
    category: 'services',
    uiCategory: 'education',
    cost: 550,
    upkeep: 48,
    footprint: 1,
    powerOutput: 0,
    waterOutput: 0,
    serviceKind: 'school',
    serviceRadius: 14,
    pollution: 0,
    noise: 0.12,
    milestone: 'town',
    summary: 'Education & land value (radius 14)',
  },
  high_school: {
    id: 'high_school',
    label: 'High School',
    category: 'services',
    uiCategory: 'education',
    cost: 1180,
    upkeep: 74,
    footprint: 2,
    powerOutput: 0,
    waterOutput: 0,
    serviceKind: 'school',
    serviceRadius: 22,
    pollution: 0,
    noise: 0.14,
    milestone: 'town',
    summary: 'Wide district campus & sports field (radius 22)',
  },
  garbage_depot: {
    id: 'garbage_depot',
    label: 'Garbage Depot',
    category: 'services',
    uiCategory: 'garbage',
    cost: 320,
    upkeep: 26,
    footprint: 1,
    powerOutput: 0,
    waterOutput: 0,
    serviceKind: 'garbage',
    serviceRadius: 14,
    pollution: 0.32,
    noise: 0.26,
    milestone: 'hamlet',
    summary: 'Sanitation (radius 14), local odor',
  },
  recycling_center: {
    id: 'recycling_center',
    label: 'Recycling Center',
    category: 'services',
    uiCategory: 'garbage',
    cost: 680,
    upkeep: 42,
    footprint: 1,
    powerOutput: 0,
    waterOutput: 0,
    serviceKind: 'garbage',
    serviceRadius: 19,
    pollution: -0.04,
    noise: 0.16,
    milestone: 'town',
    summary: 'Zero-odor green waste sorting (radius 19)',
  },
  bus_depot: {
    id: 'bus_depot',
    label: 'Bus Depot',
    category: 'transit',
    uiCategory: 'transit',
    cost: 420,
    upkeep: 34,
    footprint: 1,
    powerOutput: 0,
    waterOutput: 0,
    serviceKind: 'transit',
    serviceRadius: 16,
    pollution: 0.04,
    noise: 0.14,
    milestone: 'village',
    summary: 'Dispatches city buses & eases street congestion',
  },
  metro_station: {
    id: 'metro_station',
    label: 'Metro Station',
    category: 'transit',
    uiCategory: 'transit',
    cost: 950,
    upkeep: 58,
    footprint: 1,
    powerOutput: 0,
    waterOutput: 0,
    serviceKind: 'transit',
    serviceRadius: 23,
    pollution: 0,
    noise: 0.08,
    milestone: 'city',
    summary: 'High-capacity rapid transit hub (radius 23)',
  },
  cargo_harbor: {
    id: 'cargo_harbor',
    label: 'Cargo Harbor',
    category: 'transit',
    uiCategory: 'transit',
    cost: 1150,
    upkeep: 66,
    footprint: 2,
    powerOutput: 0,
    waterOutput: 0,
    requiresWaterEdge: true,
    serviceKind: 'transit',
    serviceRadius: 18,
    pollution: 0.14,
    noise: 0.28,
    milestone: 'town',
    summary: 'Sea freight terminal · boosts industrial & commercial trade',
  },
  cruise_port: {
    id: 'cruise_port',
    label: 'Ferry & Cruise Port',
    category: 'transit',
    uiCategory: 'transit',
    cost: 840,
    upkeep: 48,
    footprint: 2,
    powerOutput: 0,
    waterOutput: 0,
    requiresWaterEdge: true,
    serviceKind: 'transit',
    serviceRadius: 20,
    pollution: 0.02,
    noise: 0.14,
    milestone: 'village',
    summary: 'Waterfront passenger terminal · boosts tourism & happiness',
  },
  small_park: {
    id: 'small_park',
    label: 'Small Park',
    category: 'parks',
    uiCategory: 'parks',
    cost: 90,
    upkeep: 6,
    footprint: 1,
    powerOutput: 0,
    waterOutput: 0,
    serviceKind: 'park',
    serviceRadius: 6,
    pollution: -0.22,
    noise: 0,
    milestone: 'hamlet',
    summary: 'Happiness & clean air (1x1)',
  },
  large_park: {
    id: 'large_park',
    label: 'Large Park',
    category: 'parks',
    uiCategory: 'parks',
    cost: 280,
    upkeep: 18,
    footprint: 2,
    powerOutput: 0,
    waterOutput: 0,
    serviceKind: 'park',
    serviceRadius: 11,
    pollution: -0.4,
    noise: 0,
    milestone: 'city',
    summary: 'Grand park & fountain (2x2)',
  },
  botanical_plaza: {
    id: 'botanical_plaza',
    label: 'Botanical Conservatory',
    category: 'parks',
    uiCategory: 'parks',
    cost: 760,
    upkeep: 38,
    footprint: 2,
    powerOutput: 0,
    waterOutput: 0,
    serviceKind: 'park',
    serviceRadius: 15,
    pollution: -0.52,
    noise: 0,
    milestone: 'town',
    summary: 'Glasshouse garden dome · strong land value & clean air',
  },
  city_hall: {
    id: 'city_hall',
    label: 'City Hall',
    category: 'parks',
    uiCategory: 'landmarks',
    cost: 1200,
    upkeep: 65,
    footprint: 2,
    powerOutput: 0,
    waterOutput: 0,
    serviceKind: 'landmark',
    serviceRadius: 18,
    pollution: 0,
    noise: 0.05,
    milestone: 'city',
    summary: 'Civic landmark aura (2x2)',
  },
  university: {
    id: 'university',
    label: 'University',
    category: 'parks',
    uiCategory: 'education',
    cost: 2200,
    upkeep: 110,
    footprint: 2,
    powerOutput: 0,
    waterOutput: 0,
    serviceKind: 'landmark',
    serviceRadius: 22,
    pollution: 0,
    noise: 0.08,
    milestone: 'metropolis',
    summary: 'Higher education landmark (2x2)',
  },
  stadium: {
    id: 'stadium',
    label: 'Stadium',
    category: 'parks',
    uiCategory: 'landmarks',
    cost: 2800,
    upkeep: 130,
    footprint: 2,
    powerOutput: 0,
    waterOutput: 0,
    serviceKind: 'landmark',
    serviceRadius: 24,
    pollution: 0,
    noise: 0.42,
    milestone: 'metropolis',
    summary: 'Major landmark (2x2), crowd noise',
  },
  observation_tower: {
    id: 'observation_tower',
    label: 'Skyline Tower',
    category: 'parks',
    uiCategory: 'landmarks',
    cost: 1900,
    upkeep: 85,
    footprint: 1,
    powerOutput: 0,
    waterOutput: 0,
    serviceKind: 'landmark',
    serviceRadius: 21,
    pollution: 0,
    noise: 0.08,
    milestone: 'metropolis',
    summary: 'Iconic observation spire · boosts commercial & tourism',
  },
};

export const VALID_FACILITY_TYPES = Object.keys(FACILITY_DEFS) as FacilityType[];

export interface FacilityRecord {
  id: number;
  type: FacilityType;
  gx: number;
  gz: number;
  footprint: 1 | 2;
  yaw: number;
  active: boolean; // false if closed down in Classic negative-treasury crisis
  manualDisabled?: boolean; // true if player paused it in the building pop-up
}

export function isFacilityOperational(f: Pick<FacilityRecord, 'active' | 'manualDisabled'>): boolean {
  return f.active && !f.manualDisabled;
}

export function getFacilityCells(f: Pick<FacilityRecord, 'gx' | 'gz' | 'footprint'>): Array<{ gx: number; gz: number }> {
  const out: Array<{ gx: number; gz: number }> = [];
  for (let dz = 0; dz < f.footprint; dz++) {
    for (let dx = 0; dx < f.footprint; dx++) {
      out.push({ gx: f.gx + dx, gz: f.gz + dz });
    }
  }
  return out;
}

export function findFacilityAtCell(
  facilities: ReadonlyArray<FacilityRecord>,
  gx: number,
  gz: number
): FacilityRecord | null {
  for (let i = 0; i < facilities.length; i++) {
    const f = facilities[i];
    if (gx >= f.gx && gx < f.gx + f.footprint && gz >= f.gz && gz < f.gz + f.footprint) {
      return f;
    }
  }
  return null;
}

export function touchesWater(heights: Float32Array, gx: number, gz: number, footprint: 1 | 2): boolean {
  for (let dz = -1; dz <= footprint; dz++) {
    for (let dx = -1; dx <= footprint; dx++) {
      const nx = gx + dx;
      const nz = gz + dz;
      if (isValidCell(nx, nz) && isWaterCell(heights, nx, nz)) {
        return true;
      }
    }
  }
  return false;
}

export function canPlaceFacility(
  heights: Float32Array,
  roads: Uint8Array,
  facilities: ReadonlyArray<FacilityRecord>,
  gx: number,
  gz: number,
  type: FacilityType,
  treasury: number,
  unlimitedMoney: boolean
): { valid: boolean; reason?: string } {
  const def = FACILITY_DEFS[type];
  if (!unlimitedMoney && treasury < def.cost) {
    return { valid: false, reason: 'Not enough funds in treasury.' };
  }
  if (facilities.length >= MAX_FACILITIES) {
    return { valid: false, reason: 'Facility limit reached.' };
  }

  for (let dz = 0; dz < def.footprint; dz++) {
    for (let dx = 0; dx < def.footprint; dx++) {
      const cx = gx + dx;
      const cz = gz + dz;
      if (!isValidCell(cx, cz)) return { valid: false, reason: 'Out of map bounds.' };
      if (def.requiresWater) {
        if (!isWaterCell(heights, cx, cz)) {
          return { valid: false, reason: `${def.label} must be placed on river, lake, or sea water.` };
        }
      } else if (!isCellBuildable(heights, cx, cz)) {
        return { valid: false, reason: 'Terrain is water or too steep.' };
      }
      if (roads[cellIndex(cx, cz)] !== ROAD_NONE) {
        return { valid: false, reason: 'Cannot build over a road.' };
      }
      if (findFacilityAtCell(facilities, cx, cz)) {
        return { valid: false, reason: 'Space already occupied by a facility.' };
      }
    }
  }

  if (def.requiresWaterEdge && !touchesWater(heights, gx, gz, def.footprint)) {
    return { valid: false, reason: `${def.label} must touch river, lake, or coastal water.` };
  }

  return { valid: true };
}

export function placeFacility(
  terrain: TerrainState,
  roads: Uint8Array,
  zones: Uint8Array,
  buildings: BuildingRecord[],
  facilities: FacilityRecord[],
  nextId: number,
  gx: number,
  gz: number,
  type: FacilityType,
  treasury: number,
  unlimitedMoney: boolean
): {
  placed: FacilityRecord | null;
  nextId: number;
  buildings: BuildingRecord[];
  spent: number;
  cells: Array<{ gx: number; gz: number }>;
  reason?: string;
} {
  const check = canPlaceFacility(
    terrain.heights,
    roads,
    facilities,
    gx,
    gz,
    type,
    treasury,
    unlimitedMoney
  );
  if (!check.valid) {
    return {
      placed: null,
      nextId,
      buildings,
      spent: 0,
      cells: [],
      reason: check.reason,
    };
  }

  const def = FACILITY_DEFS[type];
  const cells = getFacilityCells({ gx, gz, footprint: def.footprint });

  // Clear zones, buildings, and trees underneath; softly flatten land ground
  for (let i = 0; i < cells.length; i++) {
    const c = cells[i];
    zones[cellIndex(c.gx, c.gz)] = 0;
    if (!def.requiresWater) {
      softFlattenCell(terrain.heights, c.gx, c.gz, 0.55);
    }
  }
  removeTreesAtCells(terrain, cells);
  const bRes = removeBuildingsAtCells(buildings, cells);

  // Face nearest road if adjacent
  let yaw = 0;
  for (let dx = 0; dx < def.footprint; dx++) {
    if (isValidCell(gx + dx, gz + def.footprint) && roads[cellIndex(gx + dx, gz + def.footprint)] !== ROAD_NONE) {
      yaw = 0;
      break;
    }
    if (isValidCell(gx + dx, gz - 1) && roads[cellIndex(gx + dx, gz - 1)] !== ROAD_NONE) {
      yaw = Math.PI;
      break;
    }
  }

  const rec: FacilityRecord = {
    id: nextId,
    type,
    gx,
    gz,
    footprint: def.footprint,
    yaw,
    active: true,
  };
  facilities.push(rec);

  return {
    placed: rec,
    nextId: nextId + 1,
    buildings: bRes.buildings,
    spent: unlimitedMoney ? 0 : def.cost,
    cells,
  };
}

export function removeFacilitiesAtCells(
  facilities: FacilityRecord[],
  cells: ReadonlyArray<{ gx: number; gz: number }>
): { facilities: FacilityRecord[]; removedCount: number; refund: number } {
  if (cells.length === 0 || facilities.length === 0) {
    return { facilities, removedCount: 0, refund: 0 };
  }
  const cellSet = new Set<number>();
  for (let i = 0; i < cells.length; i++) {
    if (isValidCell(cells[i].gx, cells[i].gz)) {
      cellSet.add(cellIndex(cells[i].gx, cells[i].gz));
    }
  }

  let removedCount = 0;
  let refund = 0;
  const kept = facilities.filter((f) => {
    const fCells = getFacilityCells(f);
    const hits = fCells.some((c) => cellSet.has(cellIndex(c.gx, c.gz)));
    if (hits) {
      removedCount++;
      refund += Math.round(FACILITY_DEFS[f.type].cost * BULLDOZE_ROAD_REFUND_RATE);
    }
    return !hits;
  });

  return { facilities: kept, removedCount, refund };
}

// --- Procedural Composite Facility Meshes ---

function colorGeo(geo: THREE.BufferGeometry, colorHex: number): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  g.computeVertexNormals();
  const pos = g.attributes.position;
  const count = pos.count;
  const cols = new Float32Array(count * 3);
  const c = new THREE.Color(colorHex);
  for (let i = 0; i < count; i++) {
    const ao = 0.78 + 0.22 * Math.max(0, Math.min(1, pos.getY(i) / 0.32));
    cols[i * 3] = c.r * ao;
    cols[i * 3 + 1] = c.g * ao;
    cols[i * 3 + 2] = c.b * ao;
  }
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  geo.dispose();
  return g;
}

function fBox(
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  colorHex: number
): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(x, y + h * 0.5, z);
  return colorGeo(g, colorHex);
}

function fBevelBox(
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  colorHex: number,
  bevel = 0.016
): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  const hw = Math.max(0.01, w * 0.5 - bevel);
  const hh = Math.max(0.01, d * 0.5 - bevel);
  shape.moveTo(-hw, -hh);
  shape.lineTo(hw, -hh);
  shape.lineTo(hw, hh);
  shape.lineTo(-hw, hh);
  shape.closePath();
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.01, h - bevel * 2),
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
  });
  g.rotateX(-Math.PI / 2);
  g.translate(x, y + bevel, z);
  return colorGeo(g, colorHex);
}

function fCyl(
  rt: number,
  rb: number,
  h: number,
  segs: number,
  x: number,
  y: number,
  z: number,
  colorHex: number
): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(rt, rb, h, Math.max(12, segs));
  g.translate(x, y + h * 0.5, z);
  return colorGeo(g, colorHex);
}

function fIco(
  r: number,
  x: number,
  y: number,
  z: number,
  colorHex: number,
  scaleY = 1
): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(r, 0);
  if (scaleY !== 1) g.scale(1, scaleY, 1);
  g.translate(x, y, z);
  return colorGeo(g, colorHex);
}

function fPineTree(x: number, y: number, z: number, scale = 1): THREE.BufferGeometry[] {
  const parts: THREE.BufferGeometry[] = [];
  const trunk = new THREE.CylinderGeometry(0.022 * scale, 0.036 * scale, 0.22 * scale, 6);
  trunk.translate(x, y + 0.11 * scale, z);
  parts.push(colorGeo(trunk, 0x6b4b34));

  const c1 = new THREE.ConeGeometry(0.16 * scale, 0.26 * scale, 6);
  c1.translate(x, y + 0.28 * scale, z);
  parts.push(colorGeo(c1, 0x29873d));

  const c2 = new THREE.ConeGeometry(0.125 * scale, 0.22 * scale, 6);
  c2.rotateY(0.45);
  c2.translate(x, y + 0.42 * scale, z);
  parts.push(colorGeo(c2, 0x359c46));

  const c3 = new THREE.ConeGeometry(0.085 * scale, 0.18 * scale, 6);
  c3.rotateY(0.9);
  c3.translate(x, y + 0.54 * scale, z);
  parts.push(colorGeo(c3, 0x45b550));
  return parts;
}

function fSphere(
  r: number,
  x: number,
  y: number,
  z: number,
  colorHex: number,
  scaleY = 1
): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(r, 12, 8);
  if (scaleY !== 1) g.scale(1, scaleY, 1);
  g.translate(x, y, z);
  return colorGeo(g, colorHex);
}

function fLathe(
  pts: Array<[number, number]>,
  segs: number,
  x: number,
  y: number,
  z: number,
  colorHex: number
): THREE.BufferGeometry {
  const v2 = pts.map(([r, py]) => new THREE.Vector2(r, py));
  const g = new THREE.LatheGeometry(v2, segs);
  g.translate(x, y, z);
  return colorGeo(g, colorHex);
}

function fGableRoof(
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  colorHex: number
): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-w * 0.5, 0);
  shape.lineTo(w * 0.5, 0);
  shape.lineTo(0, h);
  shape.closePath();
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: d,
    bevelEnabled: true,
    bevelThickness: 0.015,
    bevelSize: 0.012,
    bevelSegments: 1,
  });
  g.translate(x, y, z - d * 0.5);
  return colorGeo(g, colorHex);
}

function mergeFacilityParts(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  merged.computeBoundingSphere();
  return merged;
}

function buildFacilityGeometry(type: FacilityType): THREE.BufferGeometry {
  const p: THREE.BufferGeometry[] = [];
  const fBot = -0.28;
  switch (type) {
    case 'coal_plant':
      p.push(fBevelBox(0.92, 0.36, 0.92, 0, fBot, 0, 0x5d636b, 0.015));
      p.push(fBevelBox(0.54, 0.42, 0.54, -0.15, 0.08, 0.08, 0x7d7771, 0.015));
      p.push(fBox(0.48, 0.08, 0.48, -0.15, 0.5, 0.08, 0x4b5159));
      // Twin hyperboloid cooling towers + slender flue stack
      p.push(
        fLathe(
          [[0.145, 0], [0.115, 0.25], [0.092, 0.55], [0.105, 0.78], [0.115, 0.84], [0.095, 0.84], [0.09, 0.72]],
          18,
          0.24,
          0.08,
          -0.2,
          0xb4aea6
        )
      );
      p.push(
        fLathe(
          [[0.125, 0], [0.098, 0.22], [0.08, 0.48], [0.094, 0.68], [0.1, 0.72], [0.082, 0.72]],
          18,
          0.24,
          0.08,
          0.16,
          0xb4aea6
        )
      );
      p.push(fCyl(0.045, 0.068, 0.92, 14, -0.28, 0.08, -0.24, 0x6b4b42));
      p.push(fSphere(0.18, -0.1, 0.12, -0.25, 0x2d3034, 0.68)); // coal mound
      break;

    case 'wind_turbine':
      p.push(fCyl(0.24, 0.28, 0.35, 18, 0, fBot, 0, 0x9aa3ad));
      p.push(
        fLathe(
          [[0.095, 0], [0.075, 0.35], [0.055, 0.95], [0.042, 1.34]],
          18,
          0,
          0.06,
          0,
          0xf2f4f7
        )
      );
      // Aerodynamic nacelle
      p.push(fSphere(0.085, 0, 1.39, 0.02, 0xe6ecf2, 0.88));
      p.push(fCyl(0.055, 0.075, 0.16, 14, 0, 1.32, 0.05, 0xd8e0e8));
      break;

    case 'solar_farm': {
      p.push(fBevelBox(0.9, 0.34, 0.9, 0, fBot, 0, 0x6e7780, 0.012));
      for (const rz of [-0.21, 0.21]) {
        const frame = fBevelBox(0.78, 0.04, 0.3, 0, 0, 0, 0xcfd7e0, 0.008);
        frame.rotateX(0.38);
        frame.translate(0, 0.24, rz);
        p.push(frame);
        const cells = new THREE.BoxGeometry(0.72, 0.025, 0.25);
        cells.rotateX(0.38);
        cells.translate(0, 0.255, rz);
        p.push(colorGeo(cells, 0x255a9e));
        p.push(fCyl(0.022, 0.028, 0.2, 10, -0.24, 0.06, rz, 0x9aa3ad));
        p.push(fCyl(0.022, 0.028, 0.2, 10, 0.24, 0.06, rz, 0x9aa3ad));
      }
      break;
    }

    case 'water_pump':
      p.push(fBevelBox(0.88, 0.36, 0.88, 0, fBot, 0, 0x7e8891, 0.015));
      p.push(fBevelBox(0.58, 0.36, 0.56, 0, 0.08, -0.08, 0xe1e8ef, 0.015));
      p.push(fGableRoof(0.64, 0.18, 0.62, 0, 0.44, -0.08, 0x3b7fb8));
      p.push(fCyl(0.085, 0.085, 0.34, 14, 0, 0.14, 0.28, 0x5c96c7));
      p.push(fSphere(0.085, 0, 0.48, 0.28, 0x5c96c7));
      break;

    case 'water_tower':
      p.push(fCyl(0.38, 0.42, 0.35, 18, 0, fBot, 0, 0x8d959e));
      for (const [lx, lz] of [[-0.18, -0.18], [0.18, -0.18], [-0.18, 0.18], [0.18, 0.18]]) {
        p.push(fCyl(0.026, 0.032, 0.76, 10, lx, 0.06, lz, 0x76808a));
      }
      p.push(fCyl(0.045, 0.045, 0.78, 12, 0, 0.06, 0, 0x8ca0b0));
      p.push(
        fLathe(
          [[0, 0], [0.24, 0.04], [0.3, 0.14], [0.3, 0.46], [0.27, 0.52], [0.16, 0.62], [0, 0.68]],
          22,
          0,
          0.74,
          0,
          0xdbe6f0
        )
      );
      p.push(
        fLathe(
          [[0.31, 0.48], [0.22, 0.58], [0.06, 0.67], [0, 0.7]],
          22,
          0,
          0.74,
          0,
          0x4184bd
        )
      );
      break;

    case 'fire_station':
      p.push(fBevelBox(0.9, 0.34, 0.9, 0, fBot, 0, 0x8a8f96, 0.015));
      p.push(fBevelBox(0.76, 0.42, 0.62, 0, 0.06, 0.06, 0xc94a42, 0.015));
      p.push(fGableRoof(0.82, 0.16, 0.68, 0, 0.48, 0.06, 0x4c545e));
      p.push(fBevelBox(0.24, 0.78, 0.24, -0.24, 0.06, -0.22, 0xb03a33, 0.012)); // hose tower
      p.push(fGableRoof(0.28, 0.12, 0.28, -0.24, 0.84, -0.22, 0x4c545e));
      p.push(fBevelBox(0.36, 0.26, 0.06, 0.1, 0.06, 0.37, 0xedf2f7, 0.01)); // apparatus bay
      break;

    case 'police_station':
      p.push(fBevelBox(0.9, 0.34, 0.9, 0, fBot, 0, 0x8a8f96, 0.015));
      p.push(fBevelBox(0.76, 0.48, 0.66, 0, 0.06, 0, 0xdce3eb, 0.015));
      p.push(fBevelBox(0.8, 0.11, 0.72, 0, 0.54, 0, 0x2f5894, 0.014));
      p.push(fCyl(0.06, 0.06, 0.18, 12, 0, 0.64, 0.2, 0x5c96e0));
      p.push(fBevelBox(0.26, 0.2, 0.12, 0, 0.06, 0.34, 0x567aa8, 0.01)); // glazed lobby
      break;

    case 'clinic':
      p.push(fBevelBox(0.9, 0.34, 0.9, 0, fBot, 0, 0x98a2ab, 0.015));
      p.push(fBevelBox(0.78, 0.52, 0.68, 0, 0.06, 0, 0xf6f9fc, 0.018));
      p.push(fBevelBox(0.82, 0.09, 0.72, 0, 0.58, 0, 0x3b9b8e, 0.015));
      p.push(fBox(0.24, 0.07, 0.06, 0, 0.68, 0.14, 0xd94b4b));
      p.push(fBox(0.07, 0.24, 0.06, 0, 0.6, 0.14, 0xd94b4b));
      break;

    case 'hospital':
      p.push(fBevelBox(1.88, 0.36, 1.88, 0, fBot, 0, 0x8f98a2, 0.02));
      p.push(fBevelBox(0.54, 0.88, 1.48, -0.52, 0.08, 0, 0xf3f7fa, 0.02));
      p.push(fBevelBox(0.54, 0.88, 1.48, 0.52, 0.08, 0, 0xf3f7fa, 0.02));
      p.push(fBevelBox(0.8, 0.62, 0.74, 0, 0.08, 0, 0x7cb0cc, 0.02));
      p.push(fBevelBox(0.62, 0.08, 1.54, -0.52, 0.96, 0, 0x3a9488, 0.015));
      p.push(fBevelBox(0.62, 0.08, 1.54, 0.52, 0.96, 0, 0x3a9488, 0.015));
      p.push(fCyl(0.26, 0.28, 0.04, 24, 0.52, 1.04, 0.16, 0x4b5563));
      p.push(fBox(0.22, 0.02, 0.05, 0.52, 1.08, 0.16, 0xf59e0b));
      p.push(fBox(0.28, 0.08, 0.07, 0, 0.72, 0.24, 0xdc4444));
      p.push(fBox(0.08, 0.26, 0.07, 0, 0.64, 0.24, 0xdc4444));
      break;

    case 'medical_center':
      p.push(fBevelBox(1.9, 0.37, 1.9, 0, fBot, 0, 0x89949f, 0.02));
      p.push(fBevelBox(1.64, 0.42, 1.48, 0, 0.09, 0, 0xe8eff5, 0.024));
      p.push(fCyl(0.56, 0.62, 0.52, 24, 0, 0.51, 0.12, 0x6ea6c9));
      p.push(fSphere(0.55, 0, 1.02, 0.12, 0x8cc2e0, 0.35));
      p.push(fBevelBox(0.54, 1.24, 0.54, -0.5, 0.51, -0.34, 0xf5f8fb, 0.02));
      p.push(fBevelBox(0.54, 1.06, 0.54, 0.5, 0.51, -0.34, 0xf5f8fb, 0.02));
      p.push(fBevelBox(0.58, 0.07, 0.58, -0.5, 1.75, -0.34, 0x2d8a7e, 0.014));
      p.push(fBevelBox(0.58, 0.07, 0.58, 0.5, 1.57, -0.34, 0x2d8a7e, 0.014));
      p.push(fBox(0.28, 0.08, 0.08, -0.5, 1.84, -0.34, 0xdc4444));
      p.push(fBox(0.08, 0.26, 0.08, -0.5, 1.76, -0.34, 0xdc4444));
      break;

    case 'school':
      p.push(fBevelBox(0.9, 0.34, 0.9, 0, fBot, 0, 0x8fa18a, 0.015));
      p.push(fBevelBox(0.82, 0.42, 0.52, 0, 0.06, -0.06, 0xc76c4e, 0.015));
      p.push(fGableRoof(0.88, 0.2, 0.58, 0, 0.48, -0.06, 0x526578));
      p.push(fBevelBox(0.32, 0.5, 0.28, 0, 0.06, 0.16, 0xd67c5c, 0.012));
      p.push(fCyl(0.09, 0.11, 0.26, 14, 0, 0.56, 0.14, 0xf2ece1));
      p.push(fLathe([[0.12, 0], [0.06, 0.12], [0, 0.24]], 16, 0, 0.82, 0.14, 0x45586b));
      break;

    case 'garbage_depot':
      p.push(fBevelBox(0.9, 0.34, 0.9, 0, fBot, 0, 0x6f736e, 0.015));
      p.push(fBevelBox(0.68, 0.36, 0.52, -0.06, 0.06, -0.1, 0x8b8676, 0.015));
      p.push(fGableRoof(0.74, 0.16, 0.56, -0.06, 0.42, -0.1, 0x586952));
      p.push(fBevelBox(0.34, 0.22, 0.24, 0.2, 0.06, 0.24, 0x487a58, 0.012));
      break;

    case 'small_park':
      p.push(fBevelBox(0.94, 0.33, 0.94, 0, fBot, 0, 0x6ec94a, 0.012));
      p.push(fBox(0.2, 0.055, 0.9, 0, 0.04, 0, 0xe5dfd1));
      p.push(fBox(0.9, 0.055, 0.2, 0, 0.04, 0, 0xe5dfd1));
      p.push(...fPineTree(-0.27, 0.05, -0.27, 0.92));
      p.push(...fPineTree(0.27, 0.05, -0.26, 0.78));
      p.push(fCyl(0.028, 0.042, 0.2, 6, 0.26, 0.05, 0.26, 0x6b4b34));
      p.push(fIco(0.145, 0.26, 0.3, 0.26, 0x4eb848, 1.05));
      p.push(fBevelBox(0.18, 0.04, 0.07, -0.24, 0.09, 0.19, 0x9c6b43, 0.008));
      p.push(fBevelBox(0.18, 0.04, 0.07, 0.24, 0.09, -0.14, 0x9c6b43, 0.008));
      break;

    case 'large_park':
      p.push(fBevelBox(1.9, 0.34, 1.9, 0, fBot, 0, 0x6bc746, 0.016));
      p.push(fBox(0.26, 0.05, 1.84, 0, 0.04, 0, 0xe5dfd1));
      p.push(fBox(1.84, 0.05, 0.26, 0, 0.04, 0, 0xe5dfd1));
      // Sculpted park pond & bright blue fountain centerpiece
      p.push(
        fLathe(
          [[0.46, 0], [0.49, 0.11], [0.41, 0.13], [0.39, 0.06], [0.11, 0.06], [0.09, 0.27], [0.22, 0.3], [0.06, 0.33], [0.04, 0.46], [0, 0.5]],
          16,
          0,
          0.06,
          0,
          0xe8e3d8
        )
      );
      p.push(fCyl(0.39, 0.39, 0.06, 16, 0, 0.11, 0, 0x358be6));
      for (const [tx, tz, sc] of [
        [-0.68, -0.68, 1.25],
        [-0.45, -0.72, 0.95],
        [0.68, -0.66, 1.2],
        [-0.66, 0.66, 1.15],
        [0.68, 0.66, 1.25],
        [0.44, 0.72, 0.92],
      ] as Array<[number, number, number]>) {
        p.push(...fPineTree(tx, 0.06, tz, sc));
      }
      for (const [bx, bz] of [[-0.5, -0.24], [0.5, -0.24], [-0.5, 0.24], [0.5, 0.24]]) {
        p.push(fBevelBox(0.2, 0.05, 0.08, bx, 0.08, bz, 0x9c6b43, 0.008));
      }
      break;

    case 'city_hall':
      // Grand Neoclassical Capitol & Civic Plaza (2x2)
      p.push(fBevelBox(1.9, 0.38, 1.9, 0, fBot, 0, 0x8f97a0, 0.02));
      p.push(fBevelBox(1.72, 0.09, 1.56, 0, 0.1, 0.06, 0xd8d1c4, 0.015)); // raised stone plaza
      // Monumental grand front steps
      p.push(fBevelBox(0.86, 0.06, 0.26, 0, 0.1, 0.72, 0xe8e2d6, 0.01));
      p.push(fBevelBox(0.76, 0.06, 0.18, 0, 0.16, 0.66, 0xf0ebe0, 0.01));
      // Flanking civic council wings + central grand hall
      p.push(fBevelBox(1.58, 0.56, 0.78, 0, 0.19, -0.08, 0xf2ece1, 0.02));
      p.push(fBevelBox(0.46, 0.5, 0.98, -0.58, 0.19, -0.02, 0xe8e0d2, 0.018));
      p.push(fBevelBox(0.46, 0.5, 0.98, 0.58, 0.19, -0.02, 0xe8e0d2, 0.018));
      // Roof parapets & pitched copper wing roofs
      p.push(fBevelBox(1.62, 0.06, 0.84, 0, 0.75, -0.08, 0x5c7270, 0.012));
      p.push(fGableRoof(0.5, 0.16, 1.02, -0.58, 0.69, -0.02, 0x506967));
      p.push(fGableRoof(0.5, 0.16, 1.02, 0.58, 0.69, -0.02, 0x506967));
      // 6-column grand portico & classical pediment
      for (const cx of [-0.4, -0.24, -0.08, 0.08, 0.24, 0.4]) {
        p.push(fCyl(0.036, 0.046, 0.58, 12, cx, 0.19, 0.46, 0xf7f3eb));
      }
      p.push(fBevelBox(0.96, 0.06, 0.28, 0, 0.75, 0.42, 0xeee8dc, 0.01));
      p.push(fGableRoof(0.98, 0.22, 0.28, 0, 0.81, 0.42, 0xe4ddd0));
      // Upper octagonal/cylindrical drum colonnade + gilded dome + cupola lantern
      p.push(fBevelBox(0.68, 0.28, 0.68, 0, 0.81, -0.06, 0xe9e2d4, 0.018));
      p.push(fCyl(0.3, 0.34, 0.38, 24, 0, 1.09, -0.06, 0xf4eee3));
      for (let a = 0; a < 8; a++) {
        const ang = (a / 8) * Math.PI * 2;
        p.push(fCyl(0.022, 0.026, 0.36, 8, Math.cos(ang) * 0.33, 1.09, -0.06 + Math.sin(ang) * 0.33, 0xfaf6ee));
      }
      p.push(
        fLathe(
          [[0.34, 0], [0.32, 0.15], [0.23, 0.31], [0.09, 0.41], [0.045, 0.49], [0.02, 0.65], [0, 0.7]],
          24,
          0,
          1.47,
          -0.06,
          0xd9a84e
        )
      );
      // Courtyard garden hedges
      p.push(fBevelBox(0.32, 0.08, 0.22, -0.58, 0.19, 0.66, 0x4f8c56, 0.01));
      p.push(fBevelBox(0.32, 0.08, 0.22, 0.58, 0.19, 0.66, 0x4f8c56, 0.01));
      break;

    case 'university':
      // Collegiate Quad Campus with clocktower hall, wings & observatory dome (2x2)
      p.push(fBevelBox(1.9, 0.36, 1.9, 0, fBot, 0, 0x7f9b78, 0.02));
      // Paved campus cross-walkways & central quad courtyard fountain/statue
      p.push(fBox(0.24, 0.05, 1.66, 0, 0.06, 0.08, 0xd8d0c0));
      p.push(fBox(1.2, 0.05, 0.22, 0, 0.06, 0.26, 0xd8d0c0));
      p.push(fCyl(0.16, 0.2, 0.08, 16, 0, 0.09, 0.26, 0xdad3c4));
      p.push(fCyl(0.04, 0.055, 0.22, 12, 0, 0.17, 0.26, 0x8b959e));
      // Main brick academic hall + limestone archway + tall clocktower spire
      p.push(fBevelBox(1.62, 0.58, 0.56, 0, 0.08, -0.5, 0xb85f4b, 0.018));
      p.push(fGableRoof(1.68, 0.26, 0.62, 0, 0.66, -0.5, 0x485b70));
      p.push(fBevelBox(0.38, 0.64, 0.38, 0, 0.08, -0.44, 0xc76c56, 0.016));
      p.push(fBevelBox(0.32, 0.54, 0.32, 0, 0.72, -0.44, 0xeee6d8, 0.014));
      p.push(fBox(0.16, 0.14, 0.34, 0, 0.94, -0.44, 0xfcfaf2)); // clock face band
      p.push(fLathe([[0.19, 0], [0.09, 0.28], [0.015, 0.56], [0, 0.62]], 20, 0, 1.26, -0.44, 0x4a6b73));
      // Flanking residential/faculty wings with pitched roofs
      p.push(fBevelBox(0.46, 0.48, 1.06, -0.58, 0.08, 0.24, 0xc46d58, 0.018));
      p.push(fGableRoof(0.5, 0.2, 1.1, -0.58, 0.56, 0.24, 0x485b70));
      p.push(fBevelBox(0.46, 0.48, 1.06, 0.58, 0.08, 0.24, 0xc46d58, 0.018));
      p.push(fGableRoof(0.5, 0.2, 1.1, 0.58, 0.56, 0.24, 0x485b70));
      // Domed astronomy observatory rotunda on east wing terrace
      p.push(fCyl(0.18, 0.2, 0.22, 18, 0.58, 0.56, 0.48, 0xe8e1d4));
      p.push(fSphere(0.18, 0.58, 0.78, 0.48, 0x628199, 0.9));
      break;

    case 'stadium':
      // Monumental Tiered Arena with Buttressed Colonnade, Canopy Roof & Striped Turf (2x2)
      p.push(fBevelBox(1.92, 0.35, 1.92, 0, fBot, 0, 0x767e87, 0.018));
      // Sculpted tiered bowl
      p.push(
        fLathe(
          [[0.58, 0.06], [0.76, 0.06], [0.89, 0.22], [0.88, 0.54], [0.76, 0.58], [0.68, 0.34], [0.6, 0.16], [0.58, 0.08]],
          32,
          0,
          0,
          0,
          0xdde2e8
        )
      );
      // Colored lower bowl seating ring
      p.push(
        fLathe(
          [[0.59, 0.14], [0.73, 0.46], [0.76, 0.46], [0.62, 0.14]],
          32,
          0,
          0,
          0,
          0x3c6da6
        )
      );
      // Exterior structural buttress ribs around stadium shell
      for (let r = 0; r < 16; r++) {
        const ang = (r / 16) * Math.PI * 2;
        const bx = Math.cos(ang) * 0.87;
        const bz = Math.sin(ang) * 0.87;
        const rib = fBevelBox(0.08, 0.52, 0.14, 0, 0.06, 0, 0xc3cad1, 0.01);
        rib.rotateY(-ang + Math.PI / 2);
        rib.translate(bx, 0, bz);
        p.push(rib);
      }
      // Cantilevered upper roof canopy ring (open center skybowl)
      p.push(
        fLathe(
          [[0.64, 0.58], [0.9, 0.56], [0.9, 0.61], [0.64, 0.64]],
          32,
          0,
          0,
          0,
          0xf1f5f9
        )
      );
      // Lush striped soccer/athletics pitch & crisp field markings
      p.push(fCyl(0.58, 0.58, 0.09, 32, 0, 0.06, 0, 0x4ca350));
      p.push(fBox(0.84, 0.02, 0.56, 0, 0.15, 0, 0x57b35b));
      p.push(fBox(0.86, 0.022, 0.03, 0, 0.155, -0.28, 0xf8fafc));
      p.push(fBox(0.86, 0.022, 0.03, 0, 0.155, 0.28, 0xf8fafc));
      p.push(fBox(0.03, 0.022, 0.58, 0, 0.155, 0, 0xf8fafc));
      p.push(fCyl(0.11, 0.11, 0.023, 20, 0, 0.155, 0, 0x57b35b));
      // 4 Tall Floodlight Towers
      for (const [lx, lz] of [[-0.72, -0.72], [0.72, -0.72], [-0.72, 0.72], [0.72, 0.72]]) {
        p.push(fCyl(0.03, 0.052, 0.94, 12, lx, 0.06, lz, 0x4f5761));
        p.push(fBevelBox(0.22, 0.12, 0.07, lx, 0.94, lz, 0xfff3c4, 0.01));
      }
      break;

    case 'offshore_wind':
      // Yellow offshore monopile jacket sitting on water + tall white turbine mast
      p.push(fCyl(0.2, 0.24, 0.45, 16, 0, -0.34, 0, 0xe0a11b));
      p.push(fCyl(0.24, 0.24, 0.05, 16, 0, 0.08, 0, 0xd97706));
      p.push(fLathe([[0.095, 0], [0.075, 0.35], [0.052, 1.0], [0.04, 1.38]], 18, 0, 0.12, 0, 0xf3f6fa));
      p.push(fSphere(0.088, 0, 1.48, 0.02, 0xe2e8f0, 0.88));
      p.push(fCyl(0.055, 0.075, 0.16, 14, 0, 1.41, 0.05, 0xd8e0e8));
      break;

    case 'geothermal_plant':
      // Dual-dome steam turbine hall, condenser racks & cooling plumes (2x2)
      p.push(fBevelBox(1.88, 0.36, 1.88, 0, fBot, 0, 0x6c757e, 0.02));
      p.push(fBevelBox(1.2, 0.44, 0.9, -0.22, 0.08, 0.28, 0xd9e2ec, 0.018));
      p.push(fBevelBox(1.26, 0.08, 0.96, -0.22, 0.52, 0.28, 0x3b6e8c, 0.014));
      for (const tx of [-0.52, -0.08, 0.36]) {
        p.push(fCyl(0.14, 0.16, 0.52, 16, tx, 0.08, -0.44, 0xb8c2cc));
        p.push(fCyl(0.11, 0.14, 0.14, 16, tx, 0.6, -0.44, 0x567a94));
      }
      // Steam separator spheres & metallic piping
      p.push(fSphere(0.22, 0.54, 0.36, 0.28, 0xd4dce6));
      p.push(fCyl(0.05, 0.05, 0.42, 12, 0.54, 0.08, 0.28, 0x64748b));
      p.push(fBox(0.9, 0.07, 0.07, 0.1, 0.22, -0.1, 0x94a3b8));
      break;

    case 'water_treatment':
      // Clarifier circular settling basins, filtration gallery & pump house (2x2)
      p.push(fBevelBox(1.88, 0.35, 1.88, 0, fBot, 0, 0x7b8894, 0.018));
      for (const [bx, bz] of [[-0.44, -0.34], [0.44, -0.34]]) {
        p.push(fCyl(0.38, 0.41, 0.22, 24, bx, 0.07, bz, 0xcbd5e1));
        p.push(fCyl(0.32, 0.32, 0.08, 24, bx, 0.23, bz, 0x38bdf8));
        p.push(fBox(0.68, 0.04, 0.06, bx, 0.29, bz, 0xe2e8f0));
      }
      p.push(fBevelBox(1.48, 0.38, 0.54, 0, 0.07, 0.48, 0xe8eff5, 0.016));
      p.push(fBevelBox(1.52, 0.08, 0.58, 0, 0.45, 0.48, 0x2c789e, 0.012));
      p.push(fCyl(0.11, 0.11, 0.46, 14, -0.52, 0.07, 0.15, 0x64a3c7));
      break;

    case 'library':
      // Warm civic stone library with arched glass entry & copper skylight rotunda (1x1)
      p.push(fBevelBox(0.9, 0.34, 0.9, 0, fBot, 0, 0x8d958c, 0.015));
      p.push(fBevelBox(0.76, 0.42, 0.66, 0, 0.06, 0, 0xe6dccb, 0.015));
      p.push(fGableRoof(0.82, 0.18, 0.72, 0, 0.48, 0, 0x4c6b78));
      p.push(fBevelBox(0.34, 0.34, 0.16, 0, 0.06, 0.32, 0x699bc4, 0.01));
      p.push(fCyl(0.14, 0.16, 0.12, 16, 0, 0.54, -0.02, 0xd8cfc0));
      p.push(fSphere(0.14, 0, 0.66, -0.02, 0x5c8c84, 0.65));
      break;

    case 'high_school':
      // Brick campus wings, central gymnasium dome & outdoor running track (2x2)
      p.push(fBevelBox(1.9, 0.35, 1.9, 0, fBot, 0, 0x809479, 0.018));
      p.push(fBevelBox(1.64, 0.48, 0.56, 0, 0.07, -0.48, 0xb85e46, 0.016));
      p.push(fGableRoof(1.7, 0.2, 0.62, 0, 0.55, -0.48, 0x495b6e));
      p.push(fBevelBox(0.46, 0.42, 0.64, -0.56, 0.07, 0.12, 0xc46b52, 0.014));
      p.push(fGableRoof(0.5, 0.15, 0.68, -0.56, 0.49, 0.12, 0x495b6e));
      // Track & turf courtyard
      p.push(fBevelBox(0.96, 0.06, 0.72, 0.3, 0.07, 0.34, 0xb55d47, 0.012));
      p.push(fBevelBox(0.76, 0.07, 0.5, 0.3, 0.07, 0.34, 0x4ba153, 0.01));
      break;

    case 'recycling_center':
      // Clean green sorting hall, solar skylight roof & color-coded bins (1x1)
      p.push(fBevelBox(0.9, 0.34, 0.9, 0, fBot, 0, 0x7a857c, 0.015));
      p.push(fBevelBox(0.72, 0.38, 0.54, 0, 0.06, -0.08, 0xdce8dc, 0.014));
      p.push(fGableRoof(0.76, 0.16, 0.58, 0, 0.44, -0.08, 0x2e8555));
      p.push(fBox(0.48, 0.03, 0.22, 0, 0.53, -0.02, 0x255a9e)); // roof solar strip
      p.push(fBevelBox(0.18, 0.18, 0.18, -0.22, 0.06, 0.28, 0x3b82f6, 0.01));
      p.push(fBevelBox(0.18, 0.18, 0.18, 0.0, 0.06, 0.28, 0x22c55e, 0.01));
      p.push(fBevelBox(0.18, 0.18, 0.18, 0.22, 0.06, 0.28, 0xeab308, 0.01));
      break;

    case 'bus_depot':
      // Transit maintenance garage, curved canopy & 3 parked yellow/blue commuter buses (1x1)
      p.push(fBevelBox(0.9, 0.34, 0.9, 0, fBot, 0, 0x6d757e, 0.015));
      p.push(fBevelBox(0.74, 0.32, 0.42, 0, 0.06, -0.18, 0xdbe3eb, 0.014));
      p.push(fBevelBox(0.78, 0.07, 0.46, 0, 0.38, -0.18, 0x2c6eb5, 0.012));
      for (const bx of [-0.24, 0, 0.24]) {
        p.push(fBevelBox(0.14, 0.14, 0.3, bx, 0.06, 0.22, 0x3b82f6, 0.01));
        p.push(fBox(0.12, 0.05, 0.22, bx, 0.15, 0.22, 0xeef5fc));
      }
      break;

    case 'metro_station':
      // Sleek glazed transit entrance pavilion with signature teal/blue "M" arch (1x1)
      p.push(fBevelBox(0.9, 0.34, 0.9, 0, fBot, 0, 0x9aa2ab, 0.015));
      p.push(fBevelBox(0.72, 0.12, 0.72, 0, 0.06, 0, 0xcbd2d9, 0.012));
      p.push(fCyl(0.28, 0.32, 0.28, 20, 0, 0.18, -0.04, 0x76b1d4));
      p.push(fSphere(0.28, 0, 0.46, -0.04, 0x8cc8eb, 0.55));
      p.push(fBevelBox(0.32, 0.26, 0.08, 0, 0.18, 0.3, 0x1d4ed8, 0.01));
      p.push(fCyl(0.025, 0.03, 0.54, 10, 0.34, 0.18, 0.32, 0x334155));
      p.push(fSphere(0.065, 0.34, 0.74, 0.32, 0x38bdf8));
      break;

    case 'cargo_harbor':
      // Timber/concrete wharf apron, stacked shipping containers, warehouse & yellow gantry crane (2x2)
      p.push(fBevelBox(1.9, 0.38, 1.9, 0, fBot, 0, 0x6c727a, 0.02));
      p.push(fBevelBox(1.78, 0.12, 1.78, 0, 0.09, 0, 0x8d959e, 0.014));
      // Freight warehouse
      p.push(fBevelBox(1.1, 0.42, 0.62, -0.24, 0.21, -0.44, 0xcbd5e1, 0.014));
      p.push(fGableRoof(1.14, 0.14, 0.66, -0.24, 0.63, -0.44, 0x475569));
      // Stacked colorful ISO containers
      p.push(fBox(0.42, 0.16, 0.2, -0.44, 0.21, 0.22, 0xdc2626));
      p.push(fBox(0.42, 0.16, 0.2, -0.44, 0.37, 0.22, 0x2563eb));
      p.push(fBox(0.42, 0.16, 0.2, -0.44, 0.21, 0.46, 0xd97706));
      p.push(fBox(0.42, 0.16, 0.2, 0.04, 0.21, 0.34, 0x059669));
      // Iconic Yellow Maritime Gantry Crane
      for (const [cx, cz] of [[0.38, 0.04], [0.74, 0.04], [0.38, 0.56], [0.74, 0.56]]) {
        p.push(fCyl(0.032, 0.04, 0.92, 10, cx, 0.21, cz, 0xeab308));
      }
      p.push(fBox(0.48, 0.1, 0.96, 0.56, 1.08, 0.32, 0xfacc15));
      p.push(fBox(0.14, 0.14, 0.22, 0.56, 1.18, 0.26, 0xfef08a));
      break;

    case 'cruise_port':
      // Architectural wave-roof waterfront passenger terminal, promenade & boarding pier (2x2)
      p.push(fBevelBox(1.9, 0.36, 1.9, 0, fBot, 0, 0x7e8a96, 0.02));
      p.push(fBevelBox(1.76, 0.1, 1.76, 0, 0.08, 0, 0xdad4c8, 0.014));
      p.push(fBevelBox(1.42, 0.42, 0.72, 0, 0.18, -0.28, 0x7fb4d4, 0.016));
      p.push(fSphere(0.72, 0, 0.62, -0.28, 0xf8fafc, 0.32));
      // Boarding promenade & gangway canopies
      p.push(fBevelBox(0.32, 0.08, 0.74, -0.42, 0.18, 0.44, 0xc29867, 0.01));
      p.push(fBevelBox(0.32, 0.08, 0.74, 0.42, 0.18, 0.44, 0xc29867, 0.01));
      p.push(fBox(0.24, 0.16, 0.58, 0, 0.22, 0.38, 0x38bdf8));
      break;

    case 'botanical_plaza':
      // Lush glass botanical dome conservatory surrounded by faceted gardens & pines (2x2)
      p.push(fBevelBox(1.9, 0.34, 1.9, 0, fBot, 0, 0x6bc746, 0.016));
      p.push(fBox(1.78, 0.05, 0.22, 0, 0.05, 0, 0xe5dfd1));
      p.push(fBox(0.22, 0.05, 1.78, 0, 0.05, 0, 0xe5dfd1));
      p.push(fCyl(0.54, 0.6, 0.18, 12, 0, 0.06, 0, 0xede7dc));
      p.push(fIco(0.55, 0, 0.28, 0, 0x94d9f7, 0.92));
      p.push(fCyl(0.06, 0.08, 0.14, 8, 0, 0.74, 0, 0xf8fafc));
      for (const [fx, fz] of [[-0.64, -0.64], [0.64, -0.64], [-0.64, 0.64], [0.64, 0.64]]) {
        p.push(...fPineTree(fx, 0.06, fz, 1.05));
        p.push(fIco(0.14, fx * 0.72, 0.18, fz * 0.72, 0xf43f5e, 0.78));
      }
      break;

    case 'observation_tower':
      // Sleek futuristic observation needle with sky-deck pod & spire (1x1)
      p.push(fCyl(0.36, 0.42, 0.36, 20, 0, fBot, 0, 0x8f9aa6));
      p.push(fBevelBox(0.68, 0.24, 0.68, 0, 0.06, 0, 0x7cb0cc, 0.015));
      p.push(fLathe([[0.16, 0], [0.095, 0.6], [0.075, 1.4], [0.06, 2.0]], 20, 0, 0.28, 0, 0xe8eef5));
      p.push(fLathe([[0.08, 0], [0.28, 0.08], [0.3, 0.18], [0.16, 0.26], [0.06, 0.28]], 24, 0, 1.72, 0, 0x38bdf8));
      p.push(fCyl(0.012, 0.04, 0.72, 12, 0, 2.0, 0, 0xf8fafc));
      break;
  }
  return mergeFacilityParts(p);
}

function buildAirfoilRotorGeometry(): THREE.BufferGeometry {
  const bladeShape = new THREE.Shape();
  bladeShape.moveTo(-0.032, 0.02);
  bladeShape.lineTo(0.032, 0.02);
  bladeShape.quadraticCurveTo(0.024, 0.28, 0.008, 0.48);
  bladeShape.lineTo(-0.008, 0.48);
  bladeShape.quadraticCurveTo(-0.026, 0.24, -0.032, 0.02);

  const b1 = new THREE.ExtrudeGeometry(bladeShape, {
    depth: 0.014,
    bevelEnabled: true,
    bevelThickness: 0.004,
    bevelSize: 0.004,
    bevelSegments: 2,
  });
  b1.translate(0, 0, -0.007);
  const b2 = b1.clone();
  b2.rotateZ((Math.PI * 2) / 3);
  const b3 = b1.clone();
  b3.rotateZ((-Math.PI * 2) / 3);
  const hub = new THREE.SphereGeometry(0.048, 12, 10);
  const parts = [b1, b2, b3, hub].map((g) => (g.index ? g.toNonIndexed() : g));
  const merged = mergeGeometries(parts, false);
  b1.dispose();
  b2.dispose();
  b3.dispose();
  hub.dispose();
  merged.computeVertexNormals();
  merged.computeBoundingSphere();
  return merged;
}

export class FacilityRenderer {
  public readonly group: THREE.Group;
  private meshGroup: THREE.Group;
  private previewGroup: THREE.Group;

  private geos = new Map<FacilityType, THREE.BufferGeometry>();
  private mat: THREE.MeshStandardMaterial;
  private inactiveMat: THREE.MeshStandardMaterial;
  private rotorGeo: THREE.BufferGeometry;
  private rotorMat: THREE.MeshStandardMaterial;
  private rotors: THREE.Mesh[] = [];

  private ghostGeo1: THREE.BoxGeometry;
  private ghostGeo2: THREE.BoxGeometry;
  private ghostValidMat: THREE.MeshBasicMaterial;
  private ghostInvalidMat: THREE.MeshBasicMaterial;
  private disposables: Array<{ dispose: () => void }> = [];

  constructor(scene: THREE.Scene) {
    this.group = new THREE.Group();
    scene.add(this.group);

    this.meshGroup = new THREE.Group();
    this.previewGroup = new THREE.Group();
    this.group.add(this.meshGroup, this.previewGroup);

    this.mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.68,
      metalness: 0.08,
      flatShading: true,
    });
    this.inactiveMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      color: 0x8a8f96,
      roughness: 0.86,
      flatShading: true,
    });

    this.rotorGeo = buildAirfoilRotorGeometry();
    this.rotorMat = new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      roughness: 0.48,
      metalness: 0.1,
      flatShading: true,
    });

    for (const type of VALID_FACILITY_TYPES) {
      const g = buildFacilityGeometry(type);
      this.geos.set(type, g);
      this.disposables.push(g);
    }

    this.ghostGeo1 = new THREE.BoxGeometry(CELL_SIZE * 0.92, 0.25, CELL_SIZE * 0.92);
    this.ghostGeo2 = new THREE.BoxGeometry(CELL_SIZE * 1.92, 0.28, CELL_SIZE * 1.92);
    this.ghostValidMat = new THREE.MeshBasicMaterial({
      color: PALETTE.ghostValid,
      transparent: true,
      opacity: 0.56,
      depthWrite: false,
    });
    this.ghostInvalidMat = new THREE.MeshBasicMaterial({
      color: PALETTE.ghostInvalid,
      transparent: true,
      opacity: 0.58,
      depthWrite: false,
    });

    this.disposables.push(
      this.mat,
      this.inactiveMat,
      this.rotorGeo,
      this.rotorMat,
      this.ghostGeo1,
      this.ghostGeo2,
      this.ghostValidMat,
      this.ghostInvalidMat
    );
  }

  public syncFacilities(heights: Float32Array, facilities: ReadonlyArray<FacilityRecord>): void {
    while (this.meshGroup.children.length > 0) {
      this.meshGroup.remove(this.meshGroup.children[0]);
    }
    this.rotors.length = 0;

    for (let i = 0; i < facilities.length; i++) {
      const f = facilities[i];
      const geo = this.geos.get(f.type);
      if (!geo) continue;

      const base = cellToWorld(f.gx, f.gz);
      const offset = f.footprint === 2 ? CELL_SIZE * 0.5 : 0;
      let y = getCellHeight(heights, f.gx, f.gz);
      if (f.footprint === 2) {
        y = Math.max(
          y,
          getCellHeight(heights, f.gx + 1, f.gz),
          getCellHeight(heights, f.gx, f.gz + 1),
          getCellHeight(heights, f.gx + 1, f.gz + 1)
        );
      }

      const mesh = new THREE.Mesh(geo, isFacilityOperational(f) ? this.mat : this.inactiveMat);
      const def = FACILITY_DEFS[f.type];
      const baseHeight = def.requiresWater ? Math.max(WATER_LEVEL, y) : y;
      mesh.position.set(base.x + offset, baseHeight - 0.02, base.z + offset);
      mesh.rotation.y = f.yaw;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.meshGroup.add(mesh);

      if (f.type === 'wind_turbine' || f.type === 'offshore_wind') {
        const rotor = new THREE.Mesh(this.rotorGeo, this.rotorMat);
        const hubY = f.type === 'offshore_wind' ? baseHeight + 1.48 : baseHeight + 1.38;
        rotor.position.set(base.x + offset, hubY, base.z + offset + 0.15);
        rotor.rotation.z = f.id * 1.1;
        this.meshGroup.add(rotor);
        this.rotors.push(rotor);
      }
    }
  }

  public setPreview(
    cell: { gx: number; gz: number } | null,
    type: FacilityType | null,
    valid: boolean,
    heights: Float32Array
  ): void {
    while (this.previewGroup.children.length > 0) {
      this.previewGroup.remove(this.previewGroup.children[0]);
    }
    if (!cell || !type) return;
    const def = FACILITY_DEFS[type];
    const base = cellToWorld(cell.gx, cell.gz);
    const offset = def.footprint === 2 ? CELL_SIZE * 0.5 : 0;
    const rawH = getCellHeight(heights, cell.gx, cell.gz);
    const y = (def.requiresWater ? Math.max(WATER_LEVEL, rawH) : rawH) + 0.14;
    const m = new THREE.Mesh(
      def.footprint === 2 ? this.ghostGeo2 : this.ghostGeo1,
      valid ? this.ghostValidMat : this.ghostInvalidMat
    );
    m.position.set(base.x + offset, y, base.z + offset);
    this.previewGroup.add(m);
  }

  public update(dt: number, reducedMotion: boolean): void {
    if (reducedMotion) return;
    for (let i = 0; i < this.rotors.length; i++) {
      this.rotors[i].rotation.z -= dt * 2.2;
    }
  }

  public dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }
}

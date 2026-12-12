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

export type FacilityCategory = 'utilities' | 'services' | 'parks';

export type FacilityType =
  | 'coal_plant'
  | 'wind_turbine'
  | 'solar_farm'
  | 'water_pump'
  | 'water_tower'
  | 'fire_station'
  | 'police_station'
  | 'clinic'
  | 'school'
  | 'garbage_depot'
  | 'small_park'
  | 'large_park'
  | 'city_hall'
  | 'university'
  | 'stadium';

export type ServiceKind = 'fire' | 'police' | 'clinic' | 'school' | 'garbage' | 'park' | 'landmark';

export interface FacilityDef {
  id: FacilityType;
  label: string;
  category: FacilityCategory;
  cost: number;
  upkeep: number;
  footprint: 1 | 2;
  powerOutput: number; // >0 for power plants
  solarScaled?: boolean; // zero at night
  waterOutput: number; // >0 for water plants
  requiresWaterEdge?: boolean;
  serviceKind?: ServiceKind;
  serviceRadius: number;
  pollution: number; // positive pollutes, negative cleans (parks)
  noise: number;
  milestone: MilestoneId;
  summary: string;
}

export const FACILITY_DEFS: Record<FacilityType, FacilityDef> = {
  coal_plant: {
    id: 'coal_plant',
    label: 'Coal Plant',
    category: 'utilities',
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
  solar_farm: {
    id: 'solar_farm',
    label: 'Solar Farm',
    category: 'utilities',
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
  water_pump: {
    id: 'water_pump',
    label: 'Water Pump',
    category: 'utilities',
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
    summary: '220 water · must touch river/lake',
  },
  water_tower: {
    id: 'water_tower',
    label: 'Water Tower',
    category: 'utilities',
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
  fire_station: {
    id: 'fire_station',
    label: 'Fire Station',
    category: 'services',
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
    summary: 'Health boost (radius 14)',
  },
  school: {
    id: 'school',
    label: 'School',
    category: 'services',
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
  garbage_depot: {
    id: 'garbage_depot',
    label: 'Garbage Depot',
    category: 'services',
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
  small_park: {
    id: 'small_park',
    label: 'Small Park',
    category: 'parks',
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
  city_hall: {
    id: 'city_hall',
    label: 'City Hall',
    category: 'parks',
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
      if (!isCellBuildable(heights, cx, cz)) {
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
    return { valid: false, reason: 'Water pump must touch river or lake water.' };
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

  // Clear zones, buildings, and trees underneath; softly flatten ground
  for (let i = 0; i < cells.length; i++) {
    const c = cells[i];
    zones[cellIndex(c.gx, c.gz)] = 0;
    softFlattenCell(terrain.heights, c.gx, c.gz, 0.55);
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
    const ao = 0.76 + 0.24 * Math.max(0, Math.min(1, pos.getY(i) / 0.32));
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
  const g = new THREE.CylinderGeometry(rt, rb, h, segs);
  g.translate(x, y + h * 0.5, z);
  return colorGeo(g, colorHex);
}

function fCone(
  r: number,
  h: number,
  segs: number,
  x: number,
  y: number,
  z: number,
  colorHex: number
): THREE.BufferGeometry {
  const g = new THREE.ConeGeometry(r, h, segs);
  g.translate(x, y + h * 0.5, z);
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
  switch (type) {
    case 'coal_plant':
      p.push(fBox(0.9, 0.08, 0.9, 0, 0, 0, 0x5c6066));
      p.push(fBox(0.54, 0.42, 0.56, -0.14, 0.08, 0.08, 0x7a7670));
      p.push(fCyl(0.11, 0.14, 0.85, 8, 0.24, 0.08, -0.2, 0x634840));
      p.push(fCyl(0.1, 0.13, 0.72, 8, 0.24, 0.08, 0.16, 0x634840));
      p.push(fCone(0.22, 0.22, 6, -0.2, 0.08, -0.25, 0x2b2d30)); // coal pile
      break;
    case 'wind_turbine':
      p.push(fBox(0.46, 0.06, 0.46, 0, 0, 0, 0x9aa3ad));
      p.push(fCyl(0.05, 0.09, 1.35, 8, 0, 0.06, 0, 0xf2f4f7));
      p.push(fBox(0.12, 0.12, 0.22, 0, 1.34, 0.04, 0xe2e8f0));
      break;
    case 'solar_farm': {
      p.push(fBox(0.88, 0.06, 0.88, 0, 0, 0, 0x707880));
      for (const rz of [-0.2, 0.2]) {
        const panel = new THREE.BoxGeometry(0.76, 0.05, 0.28);
        panel.rotateX(0.38);
        panel.translate(0, 0.24, rz);
        p.push(colorGeo(panel, 0x2b5d9e));
        p.push(fBox(0.06, 0.18, 0.06, -0.24, 0.06, rz, 0x9aa3ad));
        p.push(fBox(0.06, 0.18, 0.06, 0.24, 0.06, rz, 0x9aa3ad));
      }
      break;
    }
    case 'water_pump':
      p.push(fBox(0.86, 0.08, 0.86, 0, 0, 0, 0x828b94));
      p.push(fBox(0.58, 0.38, 0.56, 0, 0.08, -0.08, 0xdce4eb));
      p.push(fBox(0.64, 0.1, 0.62, 0, 0.46, -0.08, 0x3b7fb8));
      p.push(fCyl(0.09, 0.09, 0.35, 8, 0, 0.14, 0.3, 0x5c96c7));
      break;
    case 'water_tower':
      p.push(fBox(0.72, 0.06, 0.72, 0, 0, 0, 0x8d949c));
      for (const [lx, lz] of [[-0.18, -0.18], [0.18, -0.18], [-0.18, 0.18], [0.18, 0.18]]) {
        p.push(fBox(0.06, 0.72, 0.06, lx, 0.06, lz, 0x7b848c));
      }
      p.push(fCyl(0.28, 0.28, 0.42, 10, 0, 0.76, 0, 0xd8e5ef));
      p.push(fCone(0.3, 0.2, 10, 0, 1.18, 0, 0x4586bf));
      break;
    case 'fire_station':
      p.push(fBox(0.88, 0.06, 0.88, 0, 0, 0, 0x8d8f94));
      p.push(fBox(0.76, 0.42, 0.64, 0, 0.06, 0.06, 0xc94a42));
      p.push(fBox(0.24, 0.78, 0.24, -0.24, 0.06, -0.22, 0xb03a33)); // hose tower
      p.push(fBox(0.36, 0.24, 0.05, 0.1, 0.06, 0.38, 0xe8edf2)); // bay door
      break;
    case 'police_station':
      p.push(fBox(0.88, 0.06, 0.88, 0, 0, 0, 0x8d8f94));
      p.push(fBox(0.76, 0.5, 0.68, 0, 0.06, 0, 0xdce2ea));
      p.push(fBox(0.8, 0.12, 0.72, 0, 0.56, 0, 0x355c96));
      p.push(fBox(0.24, 0.16, 0.12, 0, 0.68, 0.18, 0x5c96e0));
      break;
    case 'clinic':
      p.push(fBox(0.88, 0.06, 0.88, 0, 0, 0, 0x9aa3ab));
      p.push(fBox(0.78, 0.54, 0.68, 0, 0.06, 0, 0xf7fafc));
      p.push(fBox(0.82, 0.09, 0.72, 0, 0.6, 0, 0x45a395));
      p.push(fBox(0.26, 0.08, 0.06, 0, 0.69, 0.15, 0xd94b4b)); // cross H
      p.push(fBox(0.08, 0.24, 0.06, 0, 0.61, 0.15, 0xd94b4b));
      break;
    case 'school':
      p.push(fBox(0.9, 0.06, 0.9, 0, 0, 0, 0x90998d));
      p.push(fBox(0.82, 0.44, 0.54, 0, 0.06, -0.06, 0xc76c4e));
      p.push(fBox(0.32, 0.52, 0.3, 0, 0.06, 0.16, 0xd67c5c));
      p.push(fBox(0.18, 0.28, 0.18, 0, 0.58, 0.14, 0xf2ece1));
      p.push(fCone(0.15, 0.22, 4, 0, 0.86, 0.14, 0x4f6375));
      break;
    case 'garbage_depot':
      p.push(fBox(0.9, 0.06, 0.9, 0, 0, 0, 0x6f736e));
      p.push(fBox(0.68, 0.36, 0.52, -0.06, 0.06, -0.1, 0x8b8676));
      p.push(fBox(0.72, 0.12, 0.56, -0.06, 0.42, -0.1, 0x5c6b54));
      p.push(fBox(0.36, 0.24, 0.24, 0.2, 0.06, 0.24, 0x487a58));
      break;
    case 'small_park':
      p.push(fBox(0.9, 0.05, 0.9, 0, 0, 0, 0x73b868));
      p.push(fBox(0.24, 0.06, 0.88, 0, 0.04, 0, 0xd4cebe));
      p.push(fBox(0.88, 0.06, 0.24, 0, 0.04, 0, 0xd4cebe));
      p.push(fCyl(0.04, 0.05, 0.24, 6, -0.26, 0.05, -0.26, 0x6d513c));
      p.push(fCone(0.18, 0.34, 6, -0.26, 0.24, -0.26, 0x448255));
      p.push(fCyl(0.04, 0.05, 0.22, 6, 0.26, 0.05, 0.26, 0x6d513c));
      p.push(fCone(0.16, 0.3, 6, 0.26, 0.22, 0.26, 0x589c60));
      // Park benches
      p.push(fBox(0.18, 0.04, 0.07, 0.24, 0.09, -0.18, 0x9c6b43));
      p.push(fBox(0.18, 0.06, 0.025, 0.24, 0.11, -0.21, 0x7c5332));
      p.push(fBox(0.18, 0.04, 0.07, -0.24, 0.09, 0.18, 0x9c6b43));
      p.push(fBox(0.18, 0.06, 0.025, -0.24, 0.11, 0.21, 0x7c5332));
      break;
    case 'large_park':
      // Scaled for 2x2 footprint (~1.84 width)
      p.push(fBox(1.84, 0.06, 1.84, 0, 0, 0, 0x6eb563));
      p.push(fBox(0.28, 0.05, 1.8, 0, 0.04, 0, 0xd4cebe));
      p.push(fBox(1.8, 0.05, 0.28, 0, 0.04, 0, 0xd4cebe));
      p.push(fCyl(0.38, 0.42, 0.12, 12, 0, 0.06, 0, 0xd9d4c7));
      p.push(fCyl(0.3, 0.3, 0.08, 12, 0, 0.12, 0, 0x54a8d6));
      p.push(fCyl(0.08, 0.12, 0.32, 8, 0, 0.12, 0, 0xeae5dc));
      for (const [tx, tz] of [[-0.64, -0.64], [0.64, -0.64], [-0.64, 0.64], [0.64, 0.64]]) {
        p.push(fCyl(0.06, 0.08, 0.32, 6, tx, 0.06, tz, 0x6d513c));
        p.push(fCone(0.26, 0.46, 6, tx, 0.32, tz, 0x417d52));
      }
      // 4 park benches around central plaza
      for (const [bx, bz] of [[-0.48, -0.22], [0.48, -0.22], [-0.48, 0.22], [0.48, 0.22]]) {
        p.push(fBox(0.2, 0.05, 0.08, bx, 0.08, bz, 0x9c6b43));
        p.push(fBox(0.2, 0.06, 0.025, bx, 0.11, bz + (bz > 0 ? 0.03 : -0.03), 0x7a5030));
      }
      break;
    case 'city_hall':
      p.push(fBox(1.82, 0.1, 1.82, 0, 0, 0, 0x9aa1a8));
      p.push(fBox(1.48, 0.62, 1.12, 0, 0.1, 0, 0xf2ece1));
      p.push(fBox(0.76, 0.32, 0.76, 0, 0.72, 0, 0xe6dfd0));
      p.push(fCyl(0.34, 0.38, 0.36, 10, 0, 1.04, 0, 0xf2ece1));
      p.push(fCone(0.36, 0.34, 10, 0, 1.4, 0, 0xd9a84e)); // golden dome
      break;
    case 'university':
      p.push(fBox(1.84, 0.08, 1.84, 0, 0, 0, 0x8ea885));
      p.push(fBox(1.52, 0.56, 0.54, 0, 0.08, -0.48, 0xb85f4b));
      p.push(fBox(0.46, 0.48, 1.04, -0.54, 0.08, 0.24, 0xc7705c));
      p.push(fBox(0.46, 0.48, 1.04, 0.54, 0.08, 0.24, 0xc7705c));
      p.push(fBox(0.34, 0.42, 0.34, 0, 0.64, -0.48, 0xe8dfd0));
      p.push(fCone(0.24, 0.34, 4, 0, 1.06, -0.48, 0x4f6b82));
      break;
    case 'stadium':
      p.push(fBox(1.88, 0.06, 1.88, 0, 0, 0, 0x7d848c));
      p.push(fCyl(0.84, 0.72, 0.48, 16, 0, 0.06, 0, 0xdce1e6));
      p.push(fCyl(0.58, 0.58, 0.12, 16, 0, 0.08, 0, 0x55a858));
      for (const [lx, lz] of [[-0.72, -0.72], [0.72, -0.72], [-0.72, 0.72], [0.72, 0.72]]) {
        p.push(fBox(0.08, 0.85, 0.08, lx, 0.06, lz, 0x525a63));
        p.push(fBox(0.18, 0.12, 0.08, lx, 0.86, lz, 0xfff3c4));
      }
      break;
  }
  return mergeFacilityParts(p);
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
      roughness: 0.78,
      metalness: 0.06,
      flatShading: true,
    });
    this.inactiveMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      color: 0x8a8f96,
      roughness: 0.9,
      flatShading: true,
    });

    // 3-blade wind turbine rotor
    const blade1 = new THREE.BoxGeometry(0.06, 0.44, 0.02);
    blade1.translate(0, 0.22, 0);
    const blade2 = blade1.clone();
    blade2.rotateZ((Math.PI * 2) / 3);
    const blade3 = blade1.clone();
    blade3.rotateZ((-Math.PI * 2) / 3);
    this.rotorGeo = mergeGeometries([blade1, blade2, blade3], false);
    blade1.dispose();
    blade2.dispose();
    blade3.dispose();

    this.rotorMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.65,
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

      const mesh = new THREE.Mesh(geo, f.active ? this.mat : this.inactiveMat);
      mesh.position.set(base.x + offset, y - 0.02, base.z + offset);
      mesh.rotation.y = f.yaw;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.meshGroup.add(mesh);

      if (f.type === 'wind_turbine') {
        const rotor = new THREE.Mesh(this.rotorGeo, this.rotorMat);
        rotor.position.set(base.x + offset, y + 1.38, base.z + offset + 0.15);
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
    const y = getCellHeight(heights, cell.gx, cell.gz) + 0.14;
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

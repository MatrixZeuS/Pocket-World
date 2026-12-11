import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  BUILD_SPAWN_DURATION_SEC,
  CELL_SIZE,
  GRID_SIZE,
  MAX_BUILDINGS,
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
} from './terrain';
import {
  ZONE_COM_HIGH,
  ZONE_COM_LOW,
  ZONE_IND,
  ZONE_NONE,
  ZONE_RES_HIGH,
  ZONE_RES_LOW,
  getZoneLabel,
} from './zones';

export interface BuildingRecord {
  id: number;
  zoneCode: number; // 1..5
  level: 1 | 2 | 3;
  gx: number;
  gz: number;
  footprint: 1 | 2;
  yaw: number;
  spawnElapsed: number;
  colorVariant: number;
  residents: number;
  jobs: number;
  happiness: number;
  landValue: number;
  hasPower: boolean;
  hasWater: boolean;
  unservedTicks: number;
  abandoned: boolean;
}

export function createBuildingDefaults() {
  return {
    residents: 0,
    jobs: 0,
    happiness: 72,
    landValue: 35,
    hasPower: true,
    hasWater: true,
    unservedTicks: 0,
    abandoned: false,
  };
}

const _dummy = new THREE.Object3D();
const _color = new THREE.Color();

export function getBuildingCells(b: Pick<BuildingRecord, 'gx' | 'gz' | 'footprint'>): Array<{ gx: number; gz: number }> {
  const cells: Array<{ gx: number; gz: number }> = [];
  for (let dz = 0; dz < b.footprint; dz++) {
    for (let dx = 0; dx < b.footprint; dx++) {
      cells.push({ gx: b.gx + dx, gz: b.gz + dz });
    }
  }
  return cells;
}

export function findBuildingAtCell(
  buildings: ReadonlyArray<BuildingRecord>,
  gx: number,
  gz: number
): BuildingRecord | null {
  for (let i = 0; i < buildings.length; i++) {
    const b = buildings[i];
    if (
      gx >= b.gx &&
      gx < b.gx + b.footprint &&
      gz >= b.gz &&
      gz < b.gz + b.footprint
    ) {
      return b;
    }
  }
  return null;
}

export function removeBuildingsAtCells(
  buildings: BuildingRecord[],
  cells: ReadonlyArray<{ gx: number; gz: number }>
): { buildings: BuildingRecord[]; removedCount: number } {
  if (cells.length === 0 || buildings.length === 0) {
    return { buildings, removedCount: 0 };
  }
  const cellSet = new Set<number>();
  for (let i = 0; i < cells.length; i++) {
    if (isValidCell(cells[i].gx, cells[i].gz)) {
      cellSet.add(cellIndex(cells[i].gx, cells[i].gz));
    }
  }
  let removedCount = 0;
  const kept = buildings.filter((b) => {
    const covered = getBuildingCells(b);
    const hits = covered.some((c) => cellSet.has(cellIndex(c.gx, c.gz)));
    if (hits) removedCount++;
    return !hits;
  });
  return { buildings: kept, removedCount };
}

export function removeInvalidZonedBuildings(
  buildings: BuildingRecord[],
  roads: Uint8Array,
  zones: Uint8Array
): BuildingRecord[] {
  return buildings.filter((b) => {
    const cells = getBuildingCells(b);
    return cells.every((c) => {
      if (!isValidCell(c.gx, c.gz)) return false;
      const idx = cellIndex(c.gx, c.gz);
      return roads[idx] === ROAD_NONE && zones[idx] === b.zoneCode;
    });
  });
}

function buildOccupiedBuildingSet(buildings: ReadonlyArray<BuildingRecord>): Set<number> {
  const set = new Set<number>();
  for (let i = 0; i < buildings.length; i++) {
    const cells = getBuildingCells(buildings[i]);
    for (let j = 0; j < cells.length; j++) {
      set.add(cellIndex(cells[j].gx, cells[j].gz));
    }
  }
  return set;
}

function pickFacingRoadYaw(
  roads: Uint8Array,
  gx: number,
  gz: number,
  footprint: 1 | 2
): number {
  // Check adjacent perimeter cells for a road so front faces street
  for (let dx = 0; dx < footprint; dx++) {
    if (isValidCell(gx + dx, gz + footprint) && roads[cellIndex(gx + dx, gz + footprint)] !== ROAD_NONE) {
      return 0; // +Z front
    }
    if (isValidCell(gx + dx, gz - 1) && roads[cellIndex(gx + dx, gz - 1)] !== ROAD_NONE) {
      return Math.PI; // -Z front
    }
  }
  for (let dz = 0; dz < footprint; dz++) {
    if (isValidCell(gx + footprint, gz + dz) && roads[cellIndex(gx + footprint, gz + dz)] !== ROAD_NONE) {
      return Math.PI / 2; // +X front
    }
    if (isValidCell(gx - 1, gz + dz) && roads[cellIndex(gx - 1, gz + dz)] !== ROAD_NONE) {
      return -Math.PI / 2; // -X front
    }
  }
  const quarterTurns = ((gx * 3 + gz * 7) & 3) * (Math.PI / 2);
  return quarterTurns;
}

function canPlace2x2Lot(
  heights: Float32Array,
  roads: Uint8Array,
  zones: Uint8Array,
  occupied: Set<number>,
  gx: number,
  gz: number,
  zoneCode: number
): boolean {
  for (let dz = 0; dz < 2; dz++) {
    for (let dx = 0; dx < 2; dx++) {
      const cx = gx + dx;
      const cz = gz + dz;
      if (!isValidCell(cx, cz)) return false;
      const idx = cellIndex(cx, cz);
      if (occupied.has(idx)) return false;
      if (roads[idx] !== ROAD_NONE) return false;
      if (zones[idx] !== zoneCode) return false;
      if (!isCellBuildable(heights, cx, cz)) return false;
    }
  }
  return true;
}

export interface SpawnDemandFilter {
  residential: number;
  commercial: number;
  industrial: number;
}

function getDemandForZoneCode(zoneCode: number, demand: SpawnDemandFilter): number {
  if (zoneCode === ZONE_RES_LOW || zoneCode === ZONE_RES_HIGH) return demand.residential;
  if (zoneCode === ZONE_COM_LOW || zoneCode === ZONE_COM_HIGH) return demand.commercial;
  if (zoneCode === ZONE_IND) return demand.industrial;
  return 0;
}

/**
 * Spawns one new procedural building onto an available zoned 1x1 or 2x2 lot
 * whose zone category currently has positive demand.
 */
export function trySpawnRandomBuilding(
  terrain: TerrainState,
  roads: Uint8Array,
  zones: Uint8Array,
  buildings: BuildingRecord[],
  nextId: number,
  rand: () => number = Math.random,
  demand?: SpawnDemandFilter
): { building: BuildingRecord; nextId: number } | null {
  if (buildings.length >= MAX_BUILDINGS) return null;

  const occupied = buildOccupiedBuildingSet(buildings);
  const candidates: Array<{ gx: number; gz: number; zoneCode: number; weight: number }> = [];
  let totalWeight = 0;

  for (let gz = 0; gz < GRID_SIZE; gz++) {
    for (let gx = 0; gx < GRID_SIZE; gx++) {
      const idx = cellIndex(gx, gz);
      const zCode = zones[idx];
      if (zCode === ZONE_NONE) continue;
      if (roads[idx] !== ROAD_NONE) continue;
      if (occupied.has(idx)) continue;
      if (!isCellBuildable(terrain.heights, gx, gz)) continue;
      const zDemand = demand ? getDemandForZoneCode(zCode, demand) : 0.5;
      if (zDemand <= 0.01) continue;
      const weight = Math.max(0.05, zDemand);
      candidates.push({ gx, gz, zoneCode: zCode, weight });
      totalWeight += weight;
    }
  }

  if (candidates.length === 0) return null;

  let roll = rand() * totalWeight;
  let pick = candidates[candidates.length - 1];
  for (let i = 0; i < candidates.length; i++) {
    roll -= candidates[i].weight;
    if (roll <= 0) {
      pick = candidates[i];
      break;
    }
  }

  const prefersBigLot =
    pick.zoneCode === ZONE_RES_HIGH ||
    pick.zoneCode === ZONE_COM_HIGH ||
    pick.zoneCode === ZONE_IND;

  let footprint: 1 | 2 = 1;
  let anchorGx = pick.gx;
  let anchorGz = pick.gz;

  if (rand() < (prefersBigLot ? 0.55 : 0.2)) {
    const offsets = [
      [0, 0],
      [-1, 0],
      [0, -1],
      [-1, -1],
    ];
    for (let i = 0; i < offsets.length; i++) {
      const ax = pick.gx + offsets[i][0];
      const az = pick.gz + offsets[i][1];
      if (canPlace2x2Lot(terrain.heights, roads, zones, occupied, ax, az, pick.zoneCode)) {
        footprint = 2;
        anchorGx = ax;
        anchorGz = az;
        break;
      }
    }
  }

  const rLvl = rand();
  const level: 1 | 2 | 3 =
    footprint === 2
      ? rLvl < 0.35
        ? 2
        : 3
      : rLvl < 0.65
        ? 1
        : rLvl < 0.92
          ? 2
          : 3;

  const yaw = pickFacingRoadYaw(roads, anchorGx, anchorGz, footprint);
  const building: BuildingRecord = {
    id: nextId,
    zoneCode: pick.zoneCode,
    level,
    gx: anchorGx,
    gz: anchorGz,
    footprint,
    yaw,
    spawnElapsed: 0,
    colorVariant: Math.floor(rand() * 4),
    ...createBuildingDefaults(),
  };

  buildings.push(building);
  return { building, nextId: nextId + 1 };
}

export function getBuildingDisplayName(b: BuildingRecord): string {
  const levelLabel = `Level ${b.level}`;
  switch (b.zoneCode) {
    case ZONE_RES_LOW:
      return b.level === 1
        ? `Cottage (${levelLabel})`
        : b.level === 2
          ? `Gabled House (${levelLabel})`
          : `Manor House (${levelLabel})`;
    case ZONE_RES_HIGH:
      return b.level === 1
        ? `Low-Rise Flats (${levelLabel})`
        : b.level === 2
          ? `Apartment Block (${levelLabel})`
          : `Residential Tower (${levelLabel})`;
    case ZONE_COM_LOW:
      return b.level === 1
        ? `Corner Shop (${levelLabel})`
        : b.level === 2
          ? `Market Cafe (${levelLabel})`
          : `Retail Arcade (${levelLabel})`;
    case ZONE_COM_HIGH:
      return b.level === 1
        ? `Office Mid-Rise (${levelLabel})`
        : b.level === 2
          ? `Setback Office (${levelLabel})`
          : `Commerce Tower (${levelLabel})`;
    case ZONE_IND:
      return b.level === 1
        ? `Workshop (${levelLabel})`
        : b.level === 2
          ? `Processing Plant (${levelLabel})`
          : `Industrial Works (${levelLabel})`;
    default:
      return `${getZoneLabel(b.zoneCode)} (${levelLabel})`;
  }
}

// --- Procedural Window Canvas Textures (Day Slate Glass + Night Emissive Glow) ---

function createWindowTextures(maxAnisotropy: number): {
  diffuseMap: THREE.CanvasTexture;
  emissiveMap: THREE.CanvasTexture;
} {
  const size = 128;

  // Diffuse map: white elsewhere so vertex colors shine cleanly, slate-blue glass in window grid
  const diffCanvas = document.createElement('canvas');
  diffCanvas.width = size;
  diffCanvas.height = size;
  const dCtx = diffCanvas.getContext('2d')!;
  dCtx.fillStyle = '#ffffff';
  dCtx.fillRect(0, 0, size, size);

  // Emissive map: black elsewhere so roofs/awnings/tanks don't glow, warm amber panes in grid
  const emCanvas = document.createElement('canvas');
  emCanvas.width = size;
  emCanvas.height = size;
  const eCtx = emCanvas.getContext('2d')!;
  eCtx.fillStyle = '#000000';
  eCtx.fillRect(0, 0, size, size);

  // Paint window grid inside [16..112] x [16..112] so UVs at (0.02, 0.02) stay pure white/black!
  const cols = 4;
  const rows = 4;
  const pad = 18;
  const stepX = (size - pad * 2) / cols;
  const stepY = (size - pad * 2) / rows;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const wx = pad + c * stepX + 4;
      const wy = pad + r * stepY + 4;
      const ww = stepX - 8;
      const wh = stepY - 8;

      dCtx.fillStyle = '#405363';
      dCtx.fillRect(wx, wy, ww, wh);

      // Warm lit windows with slight lived-in variance (some lit, some warm, a couple unlit)
      const hash = (r * 7 + c * 13) % 11;
      if (hash !== 2 && hash !== 9) {
        eCtx.fillStyle = hash % 3 === 0 ? '#ffe7a3' : '#ffc86b';
        eCtx.fillRect(wx + 1, wy + 1, ww - 2, wh - 2);
      }
    }
  }

  const diffuseMap = new THREE.CanvasTexture(diffCanvas);
  diffuseMap.colorSpace = THREE.SRGBColorSpace;
  diffuseMap.anisotropy = maxAnisotropy;
  diffuseMap.needsUpdate = true;

  const emissiveMap = new THREE.CanvasTexture(emCanvas);
  emissiveMap.colorSpace = THREE.SRGBColorSpace;
  emissiveMap.anisotropy = maxAnisotropy;
  emissiveMap.needsUpdate = true;

  return { diffuseMap, emissiveMap };
}

// --- Composite Geometry Builder Helpers ---

function preparePart(
  geo: THREE.BufferGeometry,
  colorHex: number,
  hasWindows: boolean
): THREE.BufferGeometry {
  const nonIndexed = geo.index ? geo.toNonIndexed() : geo.clone();
  nonIndexed.computeVertexNormals();

  const pos = nonIndexed.attributes.position;
  const count = pos.count;

  const colors = new Float32Array(count * 3);
  const c = new THREE.Color(colorHex);
  for (let i = 0; i < count; i++) {
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  nonIndexed.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const uvAttr = nonIndexed.attributes.uv;
  const uvs = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    if (hasWindows && uvAttr) {
      // Map into [0.14..0.86] window grid region, except top/bottom faces
      const ny = nonIndexed.attributes.normal.getY(i);
      if (Math.abs(ny) > 0.7) {
        uvs[i * 2] = 0.02;
        uvs[i * 2 + 1] = 0.02;
      } else {
        uvs[i * 2] = 0.14 + uvAttr.getX(i) * 0.72;
        uvs[i * 2 + 1] = 0.14 + uvAttr.getY(i) * 0.72;
      }
    } else {
      // Safe border corner -> pure white diffuse, pure black emissive
      uvs[i * 2] = 0.02;
      uvs[i * 2 + 1] = 0.02;
    }
  }
  nonIndexed.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.dispose();
  return nonIndexed;
}

function boxPart(
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  colorHex: number,
  hasWindows = false
): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(x, y + h * 0.5, z);
  return preparePart(g, colorHex, hasWindows);
}

function cylPart(
  rTop: number,
  rBot: number,
  h: number,
  segs: number,
  x: number,
  y: number,
  z: number,
  colorHex: number
): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(rTop, rBot, h, segs);
  g.translate(x, y + h * 0.5, z);
  return preparePart(g, colorHex, false);
}

function pitchedRoofPart(
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  colorHex: number
): THREE.BufferGeometry {
  // 4-sided pyramid / hip-gable prism rotated 45deg to align with box axes
  const r = Math.max(w, d) * 0.72;
  const g = new THREE.ConeGeometry(r, h, 4);
  g.rotateY(Math.PI / 4);
  const scaleX = w / (r * Math.SQRT2);
  const scaleZ = d / (r * Math.SQRT2);
  g.scale(scaleX, 1, scaleZ);
  g.translate(x, y + h * 0.5, z);
  return preparePart(g, colorHex, false);
}

function mergeParts(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  merged.computeBoundingSphere();
  return merged;
}

function buildPrototypeGeometry(zoneCode: number, level: 1 | 2 | 3): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  if (zoneCode === ZONE_RES_LOW) {
    const wall = 0xf4ede0;
    const roof = level === 1 ? 0xc96d57 : level === 2 ? 0x647885 : 0xa87e58;
    const plinth = 0x9b9589;
    const chim = 0x824c44;

    if (level === 1) {
      parts.push(boxPart(0.76, 0.06, 0.72, 0, 0, 0, plinth));
      parts.push(boxPart(0.68, 0.36, 0.62, 0, 0.06, 0, wall, true));
      parts.push(pitchedRoofPart(0.76, 0.3, 0.7, 0, 0.42, 0, roof));
      parts.push(boxPart(0.11, 0.28, 0.11, 0.18, 0.42, -0.14, chim));
    } else if (level === 2) {
      parts.push(boxPart(0.82, 0.06, 0.78, 0, 0, 0, plinth));
      parts.push(boxPart(0.72, 0.58, 0.58, -0.02, 0.06, -0.04, wall, true));
      parts.push(boxPart(0.32, 0.32, 0.34, 0.22, 0.06, 0.16, 0xe8dfd0));
      parts.push(pitchedRoofPart(0.8, 0.34, 0.66, -0.02, 0.64, -0.04, roof));
      parts.push(boxPart(0.12, 0.32, 0.12, -0.22, 0.64, -0.16, chim));
    } else {
      parts.push(boxPart(0.88, 0.07, 0.84, 0, 0, 0, plinth));
      parts.push(boxPart(0.78, 0.72, 0.5, 0, 0.07, -0.12, wall, true));
      parts.push(boxPart(0.42, 0.54, 0.4, -0.18, 0.07, 0.18, wall, true));
      parts.push(pitchedRoofPart(0.84, 0.36, 0.58, 0, 0.79, -0.12, roof));
      parts.push(pitchedRoofPart(0.48, 0.26, 0.46, -0.18, 0.61, 0.18, roof));
      parts.push(boxPart(0.12, 0.36, 0.12, 0.22, 0.79, -0.2, chim));
    }
  } else if (zoneCode === ZONE_RES_HIGH) {
    const wall = level === 1 ? 0xd8c8b6 : level === 2 ? 0xc8b29b : 0xdde3e6;
    const balc = 0x727c85;
    const roof = 0x5c636b;

    const floors = level === 1 ? 3 : level === 2 ? 5 : 7;
    const h = 0.28 + floors * 0.24;
    parts.push(boxPart(0.84, 0.08, 0.82, 0, 0, 0, 0x8d8980));
    parts.push(boxPart(0.74, h, 0.68, 0, 0.08, 0, wall, true));

    // Projecting balconies per floor
    for (let f = 1; f < floors; f++) {
      const by = 0.08 + f * (h / floors);
      parts.push(boxPart(0.56, 0.05, 0.14, 0, by, 0.36, balc));
      if (level >= 2) {
        parts.push(boxPart(0.56, 0.05, 0.14, 0, by, -0.36, balc));
      }
    }

    // Roof parapet + stair penthouse
    parts.push(boxPart(0.78, 0.07, 0.72, 0, 0.08 + h, 0, roof));
    parts.push(boxPart(0.28, 0.18, 0.26, -0.14, 0.15 + h, -0.1, 0x9aa3ab));
    if (level === 3) {
      parts.push(boxPart(0.42, 0.32, 0.4, 0.08, 0.15 + h, 0.06, wall, true));
    }
  } else if (zoneCode === ZONE_COM_LOW) {
    const wall = level === 1 ? 0xf0e4d2 : level === 2 ? 0xe5d6c3 : 0xdce6ed;
    const awning = level === 1 ? 0xd96b59 : level === 2 ? 0x4d88bd : 0x58a376;
    const trim = 0x59626b;

    if (level === 1) {
      parts.push(boxPart(0.82, 0.06, 0.78, 0, 0, 0, 0x8f8b82));
      parts.push(boxPart(0.74, 0.44, 0.66, 0, 0.06, -0.02, wall, true));
      parts.push(boxPart(0.76, 0.1, 0.24, 0, 0.24, 0.32, awning));
      parts.push(boxPart(0.78, 0.1, 0.7, 0, 0.5, -0.02, trim));
    } else if (level === 2) {
      parts.push(boxPart(0.86, 0.07, 0.82, 0, 0, 0, 0x8f8b82));
      parts.push(boxPart(0.78, 0.68, 0.68, 0, 0.07, -0.03, wall, true));
      parts.push(boxPart(0.78, 0.11, 0.26, 0, 0.26, 0.34, awning));
      parts.push(boxPart(0.82, 0.09, 0.72, 0, 0.75, -0.03, trim));
      parts.push(boxPart(0.22, 0.12, 0.22, 0.16, 0.84, -0.1, 0x9aa3ad));
    } else {
      parts.push(boxPart(0.88, 0.07, 0.84, 0, 0, 0, 0x8f8b82));
      parts.push(boxPart(0.46, 0.86, 0.68, -0.18, 0.07, -0.03, wall, true));
      parts.push(boxPart(0.36, 0.62, 0.64, 0.24, 0.07, -0.02, 0xf2dfc2, true));
      parts.push(boxPart(0.44, 0.1, 0.24, -0.18, 0.26, 0.34, awning));
      parts.push(boxPart(0.34, 0.1, 0.24, 0.24, 0.24, 0.33, 0xdeb04e));
      parts.push(boxPart(0.5, 0.1, 0.72, -0.18, 0.93, -0.03, trim));
    }
  } else if (zoneCode === ZONE_COM_HIGH) {
    const glass = level === 1 ? 0x9cb4c9 : level === 2 ? 0x7d96ad : 0x8fb3cc;
    const frame = 0x52606e;

    parts.push(boxPart(0.88, 0.1, 0.88, 0, 0, 0, 0x798087));
    if (level === 1) {
      parts.push(boxPart(0.78, 0.45, 0.78, 0, 0.1, 0, frame, true));
      parts.push(boxPart(0.64, 0.85, 0.64, 0, 0.55, 0, glass, true));
      parts.push(boxPart(0.42, 0.18, 0.42, 0, 1.4, 0, frame));
    } else if (level === 2) {
      parts.push(boxPart(0.8, 0.48, 0.8, 0, 0.1, 0, frame, true));
      parts.push(boxPart(0.66, 0.95, 0.66, 0, 0.58, 0, glass, true));
      parts.push(boxPart(0.48, 0.62, 0.48, 0, 1.53, 0, glass, true));
      parts.push(cylPart(0.02, 0.04, 0.38, 6, 0, 2.15, 0, 0xcfd6dc));
    } else {
      parts.push(boxPart(0.82, 0.52, 0.82, 0, 0.1, 0, frame, true));
      parts.push(boxPart(0.68, 1.1, 0.68, 0, 0.62, 0, glass, true));
      parts.push(boxPart(0.52, 0.86, 0.52, 0, 1.72, 0, glass, true));
      parts.push(boxPart(0.36, 0.52, 0.36, 0, 2.58, 0, 0xb8cad8, true));
      parts.push(cylPart(0.015, 0.045, 0.55, 6, 0, 3.1, 0, 0xd8dfe6));
    }
  } else {
    // Industrial: warehouses, tanks, chimneys
    const wall = 0x9c8b7a;
    const roof = 0x5d646b;
    const tank = 0xc5c9cc;
    const stack = 0x735249;

    parts.push(boxPart(0.88, 0.06, 0.86, 0, 0, 0, 0x6e6a65));
    if (level === 1) {
      parts.push(boxPart(0.7, 0.42, 0.54, -0.05, 0.06, 0.08, wall, true));
      parts.push(pitchedRoofPart(0.74, 0.18, 0.58, -0.05, 0.48, 0.08, roof));
      parts.push(cylPart(0.055, 0.085, 0.72, 8, 0.24, 0.06, -0.24, stack));
    } else if (level === 2) {
      parts.push(boxPart(0.62, 0.52, 0.58, -0.1, 0.06, 0.08, wall, true));
      parts.push(pitchedRoofPart(0.66, 0.22, 0.62, -0.1, 0.58, 0.08, roof));
      parts.push(cylPart(0.14, 0.14, 0.46, 10, 0.28, 0.06, 0.14, tank));
      parts.push(cylPart(0.055, 0.09, 0.92, 8, 0.24, 0.06, -0.22, stack));
      parts.push(cylPart(0.045, 0.075, 0.78, 8, 0.05, 0.06, -0.28, stack));
    } else {
      parts.push(boxPart(0.66, 0.62, 0.62, -0.1, 0.06, 0.06, wall, true));
      parts.push(pitchedRoofPart(0.7, 0.26, 0.66, -0.1, 0.68, 0.06, roof));
      parts.push(cylPart(0.14, 0.14, 0.58, 10, 0.28, 0.06, 0.2, tank));
      parts.push(cylPart(0.14, 0.14, 0.58, 10, 0.28, 0.06, -0.08, tank));
      parts.push(cylPart(0.065, 0.1, 1.24, 8, -0.26, 0.06, -0.26, stack));
      parts.push(cylPart(0.05, 0.085, 1.05, 8, -0.04, 0.06, -0.28, stack));
    }
  }

  return mergeParts(parts);
}

function buildScaffoldGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const wood = PALETTE.scaffoldWood;
  const r = 0.42;
  // 4 corner posts
  parts.push(boxPart(0.05, 0.9, 0.05, -r, 0, -r, wood));
  parts.push(boxPart(0.05, 0.9, 0.05, r, 0, -r, wood));
  parts.push(boxPart(0.05, 0.9, 0.05, -r, 0, r, wood));
  parts.push(boxPart(0.05, 0.9, 0.05, r, 0, r, wood));
  // Horizontal crossbars
  parts.push(boxPart(r * 2 + 0.05, 0.05, 0.05, 0, 0.42, r, wood));
  parts.push(boxPart(r * 2 + 0.05, 0.05, 0.05, 0, 0.42, -r, wood));
  parts.push(boxPart(0.05, 0.05, r * 2 + 0.05, r, 0.42, 0, wood));
  parts.push(boxPart(0.05, 0.05, r * 2 + 0.05, -r, 0.42, 0, wood));
  parts.push(boxPart(r * 2 + 0.05, 0.05, 0.05, 0, 0.82, r, wood));
  parts.push(boxPart(r * 2 + 0.05, 0.05, 0.05, 0, 0.82, -r, wood));
  return mergeParts(parts);
}

// --- Instanced 15-Batch Building Renderer + Scaffolds & Dust Puffs ---

const BUILDING_TYPES = [
  ZONE_RES_LOW,
  ZONE_RES_HIGH,
  ZONE_COM_LOW,
  ZONE_COM_HIGH,
  ZONE_IND,
] as const;

export class BuildingRenderer {
  public readonly group: THREE.Group;

  // 5 zone types x 3 levels = 15 InstancedMesh batches
  private batches = new Map<string, THREE.InstancedMesh>();
  private sharedMat: THREE.MeshStandardMaterial;
  private scaffoldMesh: THREE.InstancedMesh;
  private dustMesh: THREE.InstancedMesh;
  private disposables: Array<{ dispose: () => void }> = [];

  constructor(scene: THREE.Scene, maxAnisotropy: number) {
    this.group = new THREE.Group();
    scene.add(this.group);

    const { diffuseMap, emissiveMap } = createWindowTextures(maxAnisotropy);
    this.sharedMat = new THREE.MeshStandardMaterial({
      map: diffuseMap,
      vertexColors: true,
      emissive: new THREE.Color(0xffd478),
      emissiveMap,
      emissiveIntensity: 0.05,
      roughness: 0.82,
      metalness: 0.05,
      flatShading: true,
    });
    this.disposables.push(diffuseMap, emissiveMap, this.sharedMat);

    const maxPerBatch = MAX_BUILDINGS;
    for (const zCode of BUILDING_TYPES) {
      for (const lvl of [1, 2, 3] as const) {
        const key = `${zCode}:${lvl}`;
        const geo = buildPrototypeGeometry(zCode, lvl);
        const mesh = new THREE.InstancedMesh(geo, this.sharedMat, maxPerBatch);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.frustumCulled = false;
        mesh.count = 0;
        this.group.add(mesh);
        this.batches.set(key, mesh);
        this.disposables.push(geo);
      }
    }

    const scaffoldGeo = buildScaffoldGeometry();
    const scaffoldMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.9,
      flatShading: true,
    });
    this.scaffoldMesh = new THREE.InstancedMesh(scaffoldGeo, scaffoldMat, MAX_BUILDINGS);
    this.scaffoldMesh.frustumCulled = false;
    this.scaffoldMesh.count = 0;

    const dustGeo = new THREE.IcosahedronGeometry(0.16, 0);
    const dustMat = new THREE.MeshStandardMaterial({
      color: PALETTE.dustPuff,
      roughness: 0.95,
      flatShading: true,
      transparent: true,
      opacity: 0.72,
    });
    this.dustMesh = new THREE.InstancedMesh(dustGeo, dustMat, MAX_BUILDINGS * 4);
    this.dustMesh.frustumCulled = false;
    this.dustMesh.count = 0;

    this.group.add(this.scaffoldMesh, this.dustMesh);
    this.disposables.push(scaffoldGeo, scaffoldMat, dustGeo, dustMat);
  }

  public syncBuildings(
    heights: Float32Array,
    buildings: ReadonlyArray<BuildingRecord>
  ): void {
    const batchCounts = new Map<string, number>();
    for (const key of this.batches.keys()) {
      batchCounts.set(key, 0);
    }

    let scaffoldCount = 0;
    let dustCount = 0;

    for (let i = 0; i < buildings.length; i++) {
      const b = buildings[i];
      const key = `${b.zoneCode}:${b.level}`;
      const mesh = this.batches.get(key);
      if (!mesh) continue;

      const idx = batchCounts.get(key) ?? 0;
      if (idx >= MAX_BUILDINGS) continue;

      const baseWorld = cellToWorld(b.gx, b.gz);
      const centerOffset = b.footprint === 2 ? CELL_SIZE * 0.5 : 0;
      const wx = baseWorld.x + centerOffset;
      const wz = baseWorld.z + centerOffset;

      let groundY = getCellHeight(heights, b.gx, b.gz);
      if (b.footprint === 2) {
        groundY = Math.max(
          groundY,
          getCellHeight(heights, b.gx + 1, b.gz),
          getCellHeight(heights, b.gx, b.gz + 1),
          getCellHeight(heights, b.gx + 1, b.gz + 1)
        );
      }

      const rawT = Math.max(0, Math.min(1, b.spawnElapsed / BUILD_SPAWN_DURATION_SEC));
      const growY = rawT < 1 ? 0.1 + 0.9 * (rawT * rawT * (3 - 2 * rawT)) : 1.0;
      const lotScaleXZ = b.footprint === 2 ? 1.88 : 1.0;
      const lotScaleY = b.footprint === 2 ? 1.25 : 1.0;

      _dummy.position.set(wx, groundY - 0.02, wz);
      _dummy.rotation.set(0, b.yaw, 0);
      _dummy.scale.set(lotScaleXZ, lotScaleY * growY, lotScaleXZ);
      _dummy.updateMatrix();
      mesh.setMatrixAt(idx, _dummy.matrix);

      // Subtle per-building warm/cool tint variation, darkened if abandoned
      const tintShift = (0.92 + (b.colorVariant % 4) * 0.04) * (b.abandoned ? 0.52 : 1.0);
      _color.setRGB(
        tintShift,
        tintShift * (b.colorVariant === 1 ? 0.97 : 1) * (b.abandoned ? 0.92 : 1),
        tintShift * (b.colorVariant === 2 ? 0.95 : 1) * (b.abandoned ? 0.88 : 1)
      );
      mesh.setColorAt(idx, _color);
      batchCounts.set(key, idx + 1);

      // Active 3-second build animation: scaffold + rising dust puffs
      if (rawT < 1) {
        const scFade = rawT > 0.8 ? (1 - rawT) / 0.2 : 1;
        _dummy.position.set(wx, groundY, wz);
        _dummy.rotation.set(0, b.yaw, 0);
        _dummy.scale.set(
          lotScaleXZ,
          lotScaleY * (0.65 + b.level * 0.35) * scFade,
          lotScaleXZ
        );
        _dummy.updateMatrix();
        this.scaffoldMesh.setMatrixAt(scaffoldCount, _dummy.matrix);
        scaffoldCount++;

        for (let p = 0; p < 4; p++) {
          if (dustCount >= MAX_BUILDINGS * 4) break;
          const angle = (p * Math.PI) / 2 + rawT * 2.2;
          const dist = (0.35 + rawT * 0.45) * b.footprint;
          const puffScale = Math.sin(rawT * Math.PI) * 1.15;
          _dummy.position.set(
            wx + Math.cos(angle) * dist,
            groundY + 0.12 + rawT * 0.55 + p * 0.05,
            wz + Math.sin(angle) * dist
          );
          _dummy.rotation.set(rawT * 2, angle, 0);
          _dummy.scale.setScalar(Math.max(0.01, puffScale));
          _dummy.updateMatrix();
          this.dustMesh.setMatrixAt(dustCount, _dummy.matrix);
          dustCount++;
        }
      }
    }

    for (const [key, mesh] of this.batches.entries()) {
      const count = batchCounts.get(key) ?? 0;
      mesh.count = count;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }

    this.scaffoldMesh.count = scaffoldCount;
    this.scaffoldMesh.instanceMatrix.needsUpdate = true;

    this.dustMesh.count = dustCount;
    this.dustMesh.instanceMatrix.needsUpdate = true;
  }

  public updateNightGlow(nightFactor: number): void {
    this.sharedMat.emissiveIntensity = 0.04 + nightFactor * 1.85;
  }

  public dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }
}

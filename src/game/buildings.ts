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

import type { AssetManager } from './assetManager';
import { estimateTextureGpuBytes } from './assetManager';
import type { FacilityRecord } from './facilities';

// --- 4x4 Runtime Material + Window Texture Atlas ---

const ATLAS_SLOT = {
  NEUTRAL: 0,
  PLASTER: 1,
  BRICK: 2,
  CONCRETE: 3,
  METAL: 4,
  GLASS: 5,
  TERRACOTTA_ROOF: 6,
  SLATE_ROOF: 7,
  FLAT_ROOF: 8,
  WOOD: 9,
  STONE: 10,
} as const;

type AtlasSlot = (typeof ATLAS_SLOT)[keyof typeof ATLAS_SLOT];

const SLOT_ASSET_ID: Partial<Record<AtlasSlot, string>> = {
  [ATLAS_SLOT.PLASTER]: 'mat-pastel-plaster',
  [ATLAS_SLOT.BRICK]: 'mat-red-brick',
  [ATLAS_SLOT.CONCRETE]: 'mat-concrete-panels',
  [ATLAS_SLOT.METAL]: 'mat-corrugated-metal',
  [ATLAS_SLOT.GLASS]: 'mat-glass-curtain-wall',
  [ATLAS_SLOT.TERRACOTTA_ROOF]: 'mat-terracotta-roof-tiles',
  [ATLAS_SLOT.SLATE_ROOF]: 'mat-slate-roof',
  [ATLAS_SLOT.FLAT_ROOF]: 'mat-flat-tar-roof-vents',
  [ATLAS_SLOT.WOOD]: 'mat-wood-planks',
  [ATLAS_SLOT.STONE]: 'mat-stone-wall',
};

function isWindowedSlot(slot: AtlasSlot): boolean {
  return slot >= ATLAS_SLOT.PLASTER && slot <= ATLAS_SLOT.GLASS;
}

function paintBuildingAtlas(
  diffCanvas: HTMLCanvasElement,
  emCanvas: HTMLCanvasElement,
  assets: AssetManager | null
): void {
  const size = diffCanvas.width;
  const cell = size / 4;
  const dCtx = diffCanvas.getContext('2d')!;
  const eCtx = emCanvas.getContext('2d')!;

  dCtx.fillStyle = '#ffffff';
  dCtx.fillRect(0, 0, size, size);
  eCtx.fillStyle = '#000000';
  eCtx.fillRect(0, 0, size, size);

  const enabled = assets ? assets.getQualityConfig().enabled : false;

  for (let slot = 0; slot <= 10; slot++) {
    const col = slot % 4;
    const row = Math.floor(slot / 4);
    const x0 = col * cell;
    const y0 = row * cell;

    const assetId = SLOT_ASSET_ID[slot as AtlasSlot];
    const loadedTex = enabled && assetId && assets ? assets.getTexture(assetId) : null;
    const img = loadedTex?.image as CanvasImageSource | undefined;

    if (img) {
      dCtx.save();
      dCtx.beginPath();
      dCtx.rect(x0, y0, cell, cell);
      dCtx.clip();
      // Tile 2x2 inside cell for crisp detail, then lighten gently so vertex & instance tints remain clean
      const half = cell * 0.5;
      dCtx.drawImage(img, x0, y0, half, half);
      dCtx.drawImage(img, x0 + half, y0, half, half);
      dCtx.drawImage(img, x0, y0 + half, half, half);
      dCtx.drawImage(img, x0 + half, y0 + half, half, half);
      dCtx.fillStyle = 'rgba(255, 255, 255, 0.24)';
      dCtx.fillRect(x0, y0, cell, cell);
      dCtx.restore();
    } else {
      // Procedural fallback remains clean white so existing vertexColors shine unchanged
      dCtx.fillStyle = '#ffffff';
      dCtx.fillRect(x0, y0, cell, cell);
    }

    if (isWindowedSlot(slot as AtlasSlot)) {
      const cols = 4;
      const rows = 4;
      const pad = cell * 0.14;
      const stepX = (cell - pad * 2) / cols;
      const stepY = (cell - pad * 2) / rows;
      const insetX = Math.max(2, stepX * 0.16);
      const insetY = Math.max(2, stepY * 0.16);

      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const wx = x0 + pad + c * stepX + insetX;
          const wy = y0 + pad + r * stepY + insetY;
          const ww = Math.max(2, stepX - insetX * 2);
          const wh = Math.max(2, stepY - insetY * 2);

          dCtx.fillStyle = slot === ATLAS_SLOT.GLASS ? 'rgba(64, 98, 122, 0.72)' : '#405363';
          dCtx.fillRect(wx, wy, ww, wh);

          const hash = (r * 7 + c * 13 + slot * 3) % 11;
          if (hash !== 2 && hash !== 9) {
            eCtx.fillStyle = hash % 3 === 0 ? '#ffe7a3' : '#ffc86b';
            eCtx.fillRect(wx + 1, wy + 1, Math.max(1, ww - 2), Math.max(1, wh - 2));
          }
        }
      }
    }
  }
}

// --- Composite Geometry Builder Helpers ---

function mapSlotUv(u: number, v: number, slot: AtlasSlot, margin = 0.08): [number, number] {
  const col = slot % 4;
  const row = Math.floor(slot / 4);
  const cu = Math.max(0, Math.min(1, u));
  const cv = Math.max(0, Math.min(1, v));
  const inner = 1 - margin * 2;
  const mappedU = (col + margin + cu * inner) * 0.25;
  // flipY=true in CanvasTexture means canvas row 0 is v in [0.75..1.0]
  const mappedV = 1 - (row + 1 - margin - cv * inner) * 0.25;
  return [mappedU, mappedV];
}

function preparePart(
  geo: THREE.BufferGeometry,
  colorHex: number,
  hasWindows: boolean,
  slot: AtlasSlot = ATLAS_SLOT.NEUTRAL,
  topSlot: AtlasSlot = ATLAS_SLOT.FLAT_ROOF
): THREE.BufferGeometry {
  const nonIndexed = geo.index ? geo.toNonIndexed() : geo.clone();
  nonIndexed.computeVertexNormals();

  const pos = nonIndexed.attributes.position;
  const count = pos.count;

  // Apply vertex color with subtle base ambient occlusion (darker near y = 0)
  const colors = new Float32Array(count * 3);
  const c = new THREE.Color(colorHex);
  for (let i = 0; i < count; i++) {
    const y = pos.getY(i);
    const ao = 0.72 + 0.28 * Math.max(0, Math.min(1, y / 0.38));
    colors[i * 3] = c.r * ao;
    colors[i * 3 + 1] = c.g * ao;
    colors[i * 3 + 2] = c.b * ao;
  }
  nonIndexed.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const uvAttr = nonIndexed.attributes.uv;
  const uvs = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    const rawU = uvAttr ? uvAttr.getX(i) : 0.5;
    const rawV = uvAttr ? uvAttr.getY(i) : 0.5;
    if (hasWindows) {
      const ny = nonIndexed.attributes.normal.getY(i);
      if (Math.abs(ny) > 0.7) {
        const [mu, mv] = mapSlotUv(rawU, rawV, topSlot, 0.14);
        uvs[i * 2] = mu;
        uvs[i * 2 + 1] = mv;
      } else {
        const [mu, mv] = mapSlotUv(rawU, rawV, slot, 0.12);
        uvs[i * 2] = mu;
        uvs[i * 2 + 1] = mv;
      }
    } else {
      const [mu, mv] = mapSlotUv(rawU, rawV, slot, 0.14);
      uvs[i * 2] = mu;
      uvs[i * 2 + 1] = mv;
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
  hasWindows = false,
  slot: AtlasSlot = ATLAS_SLOT.NEUTRAL,
  topSlot: AtlasSlot = ATLAS_SLOT.FLAT_ROOF
): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(x, y + h * 0.5, z);
  return preparePart(g, colorHex, hasWindows, slot, topSlot);
}

function cylPart(
  rTop: number,
  rBot: number,
  h: number,
  segs: number,
  x: number,
  y: number,
  z: number,
  colorHex: number,
  slot: AtlasSlot = ATLAS_SLOT.NEUTRAL
): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(rTop, rBot, h, segs);
  g.translate(x, y + h * 0.5, z);
  return preparePart(g, colorHex, false, slot);
}

function pitchedRoofPart(
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  colorHex: number,
  slot: AtlasSlot = ATLAS_SLOT.TERRACOTTA_ROOF
): THREE.BufferGeometry {
  // 4-sided pyramid / hip-gable prism rotated 45deg to align with box axes
  const r = Math.max(w, d) * 0.72;
  const g = new THREE.ConeGeometry(r, h, 4);
  g.rotateY(Math.PI / 4);
  const scaleX = w / (r * Math.SQRT2);
  const scaleZ = d / (r * Math.SQRT2);
  g.scale(scaleX, 1, scaleZ);
  g.translate(x, y + h * 0.5, z);
  return preparePart(g, colorHex, false, slot);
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
    const roofSlot = level === 2 ? ATLAS_SLOT.SLATE_ROOF : ATLAS_SLOT.TERRACOTTA_ROOF;
    const wallSlot = level === 1 ? ATLAS_SLOT.PLASTER : level === 2 ? ATLAS_SLOT.WOOD : ATLAS_SLOT.BRICK;
    const plinth = 0x9b9589;
    const chim = 0x824c44;

    if (level === 1) {
      parts.push(boxPart(0.76, 0.06, 0.72, 0, 0, 0, plinth, false, ATLAS_SLOT.STONE));
      parts.push(boxPart(0.68, 0.36, 0.62, 0, 0.06, 0, wall, true, wallSlot));
      parts.push(pitchedRoofPart(0.76, 0.3, 0.7, 0, 0.42, 0, roof, roofSlot));
      parts.push(boxPart(0.11, 0.28, 0.11, 0.18, 0.42, -0.14, chim, false, ATLAS_SLOT.BRICK));
    } else if (level === 2) {
      parts.push(boxPart(0.82, 0.06, 0.78, 0, 0, 0, plinth, false, ATLAS_SLOT.STONE));
      parts.push(boxPart(0.72, 0.58, 0.58, -0.02, 0.06, -0.04, wall, true, wallSlot));
      parts.push(boxPart(0.32, 0.32, 0.34, 0.22, 0.06, 0.16, 0xe8dfd0, false, ATLAS_SLOT.WOOD));
      parts.push(pitchedRoofPart(0.8, 0.34, 0.66, -0.02, 0.64, -0.04, roof, roofSlot));
      parts.push(boxPart(0.12, 0.32, 0.12, -0.22, 0.64, -0.16, chim, false, ATLAS_SLOT.BRICK));
    } else {
      parts.push(boxPart(0.88, 0.07, 0.84, 0, 0, 0, plinth, false, ATLAS_SLOT.STONE));
      parts.push(boxPart(0.78, 0.72, 0.5, 0, 0.07, -0.12, wall, true, wallSlot));
      parts.push(boxPart(0.42, 0.54, 0.4, -0.18, 0.07, 0.18, wall, true, wallSlot));
      parts.push(pitchedRoofPart(0.84, 0.36, 0.58, 0, 0.79, -0.12, roof, roofSlot));
      parts.push(pitchedRoofPart(0.48, 0.26, 0.46, -0.18, 0.61, 0.18, roof, roofSlot));
      parts.push(boxPart(0.12, 0.36, 0.12, 0.22, 0.79, -0.2, chim, false, ATLAS_SLOT.BRICK));
    }
  } else if (zoneCode === ZONE_RES_HIGH) {
    const wall = level === 1 ? 0xd8c8b6 : level === 2 ? 0xc8b29b : 0xdde3e6;
    const wallSlot = level === 1 ? ATLAS_SLOT.BRICK : level === 2 ? ATLAS_SLOT.PLASTER : ATLAS_SLOT.CONCRETE;
    const balc = 0x727c85;
    const roof = 0x5c636b;

    const floors = level === 1 ? 3 : level === 2 ? 5 : 7;
    const h = 0.28 + floors * 0.24;
    parts.push(boxPart(0.84, 0.08, 0.82, 0, 0, 0, 0x8d8980, false, ATLAS_SLOT.STONE));
    parts.push(boxPart(0.74, h, 0.68, 0, 0.08, 0, wall, true, wallSlot));

    for (let f = 1; f < floors; f++) {
      const by = 0.08 + f * (h / floors);
      parts.push(boxPart(0.56, 0.05, 0.14, 0, by, 0.36, balc));
      if (level >= 2) {
        parts.push(boxPart(0.56, 0.05, 0.14, 0, by, -0.36, balc));
      }
    }

    parts.push(boxPart(0.78, 0.07, 0.72, 0, 0.08 + h, 0, roof, false, ATLAS_SLOT.FLAT_ROOF));
    parts.push(boxPart(0.28, 0.18, 0.26, -0.14, 0.15 + h, -0.1, 0x9aa3ab, false, ATLAS_SLOT.CONCRETE));
    parts.push(boxPart(0.14, 0.09, 0.12, 0.18, 0.15 + h, 0.14, 0xb8c0c8));
    parts.push(cylPart(0.01, 0.02, 0.28, 5, -0.22, 0.15 + h, 0.16, 0xcfd6dc));
    if (level >= 2) {
      // Rooftop water tank & HVAC fan box
      parts.push(cylPart(0.06, 0.06, 0.14, 8, 0.2, 0.15 + h, -0.16, 0x9aa4ad, ATLAS_SLOT.METAL));
      parts.push(boxPart(0.2, 0.03, 0.14, -0.12, 0.15 + h, 0.2, 0x3b6088, false, ATLAS_SLOT.GLASS));
    }
    if (level === 3) {
      parts.push(boxPart(0.42, 0.32, 0.4, 0.08, 0.15 + h, 0.06, wall, true, wallSlot));
      parts.push(boxPart(0.18, 0.05, 0.18, 0.08, 0.47 + h, 0.06, 0x67727c, false, ATLAS_SLOT.FLAT_ROOF));
    }
  } else if (zoneCode === ZONE_COM_LOW) {
    const wall = level === 1 ? 0xf0e4d2 : level === 2 ? 0xe5d6c3 : 0xdce6ed;
    const wallSlot = level === 1 ? ATLAS_SLOT.PLASTER : level === 2 ? ATLAS_SLOT.BRICK : ATLAS_SLOT.CONCRETE;
    const awning = level === 1 ? 0xd96b59 : level === 2 ? 0x4d88bd : 0x58a376;
    const trim = 0x59626b;

    if (level === 1) {
      parts.push(boxPart(0.82, 0.06, 0.78, 0, 0, 0, 0x8f8b82, false, ATLAS_SLOT.STONE));
      parts.push(boxPart(0.74, 0.44, 0.66, 0, 0.06, -0.02, wall, true, wallSlot));
      parts.push(boxPart(0.76, 0.1, 0.24, 0, 0.24, 0.32, awning));
      parts.push(boxPart(0.78, 0.1, 0.7, 0, 0.5, -0.02, trim, false, ATLAS_SLOT.FLAT_ROOF));
      parts.push(boxPart(0.16, 0.08, 0.14, -0.16, 0.6, -0.1, 0xb8c0c8));
    } else if (level === 2) {
      parts.push(boxPart(0.86, 0.07, 0.82, 0, 0, 0, 0x8f8b82, false, ATLAS_SLOT.STONE));
      parts.push(boxPart(0.78, 0.68, 0.68, 0, 0.07, -0.03, wall, true, wallSlot));
      parts.push(boxPart(0.78, 0.11, 0.26, 0, 0.26, 0.34, awning));
      parts.push(boxPart(0.82, 0.09, 0.72, 0, 0.75, -0.03, trim, false, ATLAS_SLOT.FLAT_ROOF));
      parts.push(boxPart(0.22, 0.12, 0.22, 0.16, 0.84, -0.1, 0x9aa3ad));
      parts.push(boxPart(0.14, 0.06, 0.12, -0.2, 0.84, 0.12, 0xb8c2cc, false, ATLAS_SLOT.METAL));
    } else {
      parts.push(boxPart(0.88, 0.07, 0.84, 0, 0, 0, 0x8f8b82, false, ATLAS_SLOT.STONE));
      parts.push(boxPart(0.46, 0.86, 0.68, -0.18, 0.07, -0.03, wall, true, wallSlot));
      parts.push(boxPart(0.36, 0.62, 0.64, 0.24, 0.07, -0.02, 0xf2dfc2, true, ATLAS_SLOT.PLASTER));
      parts.push(boxPart(0.44, 0.1, 0.24, -0.18, 0.26, 0.34, awning));
      parts.push(boxPart(0.34, 0.1, 0.24, 0.24, 0.24, 0.33, 0xdeb04e));
      parts.push(boxPart(0.5, 0.1, 0.72, -0.18, 0.93, -0.03, trim, false, ATLAS_SLOT.FLAT_ROOF));
      parts.push(boxPart(0.18, 0.1, 0.16, -0.18, 1.03, -0.04, 0xb0b8c0));
      parts.push(boxPart(0.24, 0.05, 0.28, 0.24, 0.69, -0.02, 0x8ea9bd, false, ATLAS_SLOT.GLASS));
    }
  } else if (zoneCode === ZONE_COM_HIGH) {
    const glass = level === 1 ? 0x9cb4c9 : level === 2 ? 0x7d96ad : 0x8fb3cc;
    const frame = 0x52606e;

    parts.push(boxPart(0.88, 0.1, 0.88, 0, 0, 0, 0x798087, false, ATLAS_SLOT.STONE));
    if (level === 1) {
      parts.push(boxPart(0.78, 0.45, 0.78, 0, 0.1, 0, frame, true, ATLAS_SLOT.CONCRETE));
      parts.push(boxPart(0.64, 0.85, 0.64, 0, 0.55, 0, glass, true, ATLAS_SLOT.GLASS));
      parts.push(boxPart(0.42, 0.18, 0.42, 0, 1.4, 0, frame, false, ATLAS_SLOT.FLAT_ROOF));
      parts.push(boxPart(0.16, 0.09, 0.16, 0.12, 1.58, -0.1, 0xb8c2cc));
    } else if (level === 2) {
      parts.push(boxPart(0.8, 0.48, 0.8, 0, 0.1, 0, frame, true, ATLAS_SLOT.CONCRETE));
      parts.push(boxPart(0.66, 0.95, 0.66, 0, 0.58, 0, glass, true, ATLAS_SLOT.GLASS));
      parts.push(boxPart(0.48, 0.62, 0.48, 0, 1.53, 0, glass, true, ATLAS_SLOT.GLASS));
      parts.push(boxPart(0.16, 0.09, 0.14, -0.14, 2.15, 0.1, 0xb8c2cc, false, ATLAS_SLOT.FLAT_ROOF));
      parts.push(boxPart(0.16, 0.04, 0.16, 0.14, 2.15, -0.12, 0x385e82, false, ATLAS_SLOT.GLASS));
      parts.push(cylPart(0.02, 0.04, 0.38, 6, 0, 2.15, 0, 0xcfd6dc));
    } else {
      parts.push(boxPart(0.82, 0.52, 0.82, 0, 0.1, 0, frame, true, ATLAS_SLOT.CONCRETE));
      parts.push(boxPart(0.68, 1.1, 0.68, 0, 0.62, 0, glass, true, ATLAS_SLOT.GLASS));
      parts.push(boxPart(0.52, 0.86, 0.52, 0, 1.72, 0, glass, true, ATLAS_SLOT.GLASS));
      parts.push(boxPart(0.36, 0.52, 0.36, 0, 2.58, 0, 0xb8cad8, true, ATLAS_SLOT.GLASS));
      parts.push(boxPart(0.24, 0.06, 0.24, 0, 3.1, 0, 0x68737d, false, ATLAS_SLOT.FLAT_ROOF));
      parts.push(cylPart(0.015, 0.045, 0.55, 6, 0, 3.16, 0, 0xd8dfe6));
    }
  } else {
    const wall = 0x9c8b7a;
    const roof = 0x5d646b;
    const tank = 0xc5c9cc;
    const stack = 0x735249;
    const wallSlot = level === 1 ? ATLAS_SLOT.METAL : ATLAS_SLOT.BRICK;

    parts.push(boxPart(0.88, 0.06, 0.86, 0, 0, 0, 0x6e6a65, false, ATLAS_SLOT.CONCRETE));
    if (level === 1) {
      parts.push(boxPart(0.7, 0.42, 0.54, -0.05, 0.06, 0.08, wall, true, wallSlot));
      parts.push(pitchedRoofPart(0.74, 0.18, 0.58, -0.05, 0.48, 0.08, roof, ATLAS_SLOT.SLATE_ROOF));
      parts.push(cylPart(0.055, 0.085, 0.72, 8, 0.24, 0.06, -0.24, stack, ATLAS_SLOT.BRICK));
    } else if (level === 2) {
      parts.push(boxPart(0.62, 0.52, 0.58, -0.1, 0.06, 0.08, wall, true, wallSlot));
      parts.push(pitchedRoofPart(0.66, 0.22, 0.62, -0.1, 0.58, 0.08, roof, ATLAS_SLOT.SLATE_ROOF));
      parts.push(cylPart(0.14, 0.14, 0.46, 10, 0.28, 0.06, 0.14, tank, ATLAS_SLOT.METAL));
      parts.push(cylPart(0.055, 0.09, 0.92, 8, 0.24, 0.06, -0.22, stack, ATLAS_SLOT.BRICK));
      parts.push(cylPart(0.045, 0.075, 0.78, 8, 0.05, 0.06, -0.28, stack, ATLAS_SLOT.BRICK));
    } else {
      parts.push(boxPart(0.66, 0.62, 0.62, -0.1, 0.06, 0.06, wall, true, wallSlot));
      parts.push(pitchedRoofPart(0.7, 0.26, 0.66, -0.1, 0.68, 0.06, roof, ATLAS_SLOT.SLATE_ROOF));
      parts.push(cylPart(0.14, 0.14, 0.58, 10, 0.28, 0.06, 0.2, tank, ATLAS_SLOT.METAL));
      parts.push(cylPart(0.14, 0.14, 0.58, 10, 0.28, 0.06, -0.08, tank, ATLAS_SLOT.METAL));
      parts.push(cylPart(0.065, 0.1, 1.24, 8, -0.26, 0.06, -0.26, stack, ATLAS_SLOT.BRICK));
      parts.push(cylPart(0.05, 0.085, 1.05, 8, -0.04, 0.06, -0.28, stack, ATLAS_SLOT.BRICK));
    }
  }

  return mergeParts(parts);
}

function buildScaffoldGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const wood = PALETTE.scaffoldWood;
  const r = 0.42;
  parts.push(boxPart(0.05, 0.9, 0.05, -r, 0, -r, wood, false, ATLAS_SLOT.WOOD));
  parts.push(boxPart(0.05, 0.9, 0.05, r, 0, -r, wood, false, ATLAS_SLOT.WOOD));
  parts.push(boxPart(0.05, 0.9, 0.05, -r, 0, r, wood, false, ATLAS_SLOT.WOOD));
  parts.push(boxPart(0.05, 0.9, 0.05, r, 0, r, wood, false, ATLAS_SLOT.WOOD));
  parts.push(boxPart(r * 2 + 0.05, 0.05, 0.05, 0, 0.42, r, wood, false, ATLAS_SLOT.WOOD));
  parts.push(boxPart(r * 2 + 0.05, 0.05, 0.05, 0, 0.42, -r, wood, false, ATLAS_SLOT.WOOD));
  parts.push(boxPart(0.05, 0.05, r * 2 + 0.05, r, 0.42, 0, wood, false, ATLAS_SLOT.WOOD));
  parts.push(boxPart(0.05, 0.05, r * 2 + 0.05, -r, 0.42, 0, wood, false, ATLAS_SLOT.WOOD));
  parts.push(boxPart(r * 2 + 0.05, 0.05, 0.05, 0, 0.82, r, wood, false, ATLAS_SLOT.WOOD));
  parts.push(boxPart(r * 2 + 0.05, 0.05, 0.05, 0, 0.82, -r, wood, false, ATLAS_SLOT.WOOD));
  return mergeParts(parts);
}

const BUILDING_TYPES = [
  ZONE_RES_LOW,
  ZONE_RES_HIGH,
  ZONE_COM_LOW,
  ZONE_COM_HIGH,
  ZONE_IND,
] as const;

interface BulldozeDustBurst {
  x: number;
  y: number;
  z: number;
  age: number;
  life: number;
  angle: number;
}

interface SmokePuff {
  x: number;
  baseY: number;
  z: number;
  phase: number;
}

const MAX_SMOKE_PUFFS = 64;
const MAX_DUST_PUFFS = MAX_BUILDINGS * 2 + 64;

export class BuildingRenderer {
  public readonly group: THREE.Group;

  private batches = new Map<string, THREE.InstancedMesh>();
  private atlasDiffCanvas: HTMLCanvasElement;
  private atlasEmCanvas: HTMLCanvasElement;
  private atlasDiffTex: THREE.CanvasTexture;
  private atlasEmTex: THREE.CanvasTexture;
  private sharedMat: THREE.MeshStandardMaterial;

  private billboardMesh: THREE.InstancedMesh;
  private billboardMat: THREE.MeshStandardMaterial;
  private scaffoldMesh: THREE.InstancedMesh;

  private dustMesh: THREE.InstancedMesh;
  private dustMat: THREE.MeshBasicMaterial;
  private dustSpawnPositions: Array<{ x: number; y: number; z: number; scale: number }> = [];
  private bulldozeBursts: BulldozeDustBurst[] = [];

  private smokeMesh: THREE.InstancedMesh;
  private smokeMat: THREE.MeshBasicMaterial;
  private smokeSources: SmokePuff[] = [];
  private smokeTime = 0;

  private windowUniforms = {
    uWinTime: { value: 0 },
    uWinNight: { value: 0 },
    uWinReducedMotion: { value: 0 },
  };
  private hoverOutline: THREE.LineSegments;
  private hoverOutlineMat: THREE.LineBasicMaterial;
  private selectionGroup: THREE.Group;
  private selectionOuterMat: THREE.MeshBasicMaterial;
  private selectionInnerMat: THREE.MeshBasicMaterial;
  private selectionActive = false;
  private selectionBaseScale = 1;

  private disposables: Array<{ dispose: () => void }> = [];

  constructor(scene: THREE.Scene, maxAnisotropy: number) {
    this.group = new THREE.Group();
    scene.add(this.group);

    this.atlasDiffCanvas = document.createElement('canvas');
    this.atlasDiffCanvas.width = 1024;
    this.atlasDiffCanvas.height = 1024;
    this.atlasEmCanvas = document.createElement('canvas');
    this.atlasEmCanvas.width = 1024;
    this.atlasEmCanvas.height = 1024;
    paintBuildingAtlas(this.atlasDiffCanvas, this.atlasEmCanvas, null);

    this.atlasDiffTex = new THREE.CanvasTexture(this.atlasDiffCanvas);
    this.atlasDiffTex.colorSpace = THREE.SRGBColorSpace;
    this.atlasDiffTex.anisotropy = Math.min(8, maxAnisotropy);
    this.atlasDiffTex.needsUpdate = true;

    this.atlasEmTex = new THREE.CanvasTexture(this.atlasEmCanvas);
    this.atlasEmTex.colorSpace = THREE.SRGBColorSpace;
    this.atlasEmTex.anisotropy = Math.min(8, maxAnisotropy);
    this.atlasEmTex.needsUpdate = true;

    this.sharedMat = new THREE.MeshStandardMaterial({
      map: this.atlasDiffTex,
      vertexColors: true,
      emissive: new THREE.Color(0xffd478),
      emissiveMap: this.atlasEmTex,
      emissiveIntensity: 0.05,
      roughness: 0.82,
      metalness: 0.05,
      flatShading: true,
    });
    this.sharedMat.customProgramCacheKey = () => 'tm-building-win-shimmer-v1';
    this.sharedMat.onBeforeCompile = (shader) => {
      shader.uniforms.uWinTime = this.windowUniforms.uWinTime;
      shader.uniforms.uWinNight = this.windowUniforms.uWinNight;
      shader.uniforms.uWinReducedMotion = this.windowUniforms.uWinReducedMotion;

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
varying vec2 vTmWinUv;
varying float vTmInstSeed;`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
vTmWinUv = uv;
#ifdef USE_INSTANCING
  vTmInstSeed = fract(sin(dot(instanceMatrix[3].xz, vec2(12.9898, 78.233))) * 43758.5453) * 6.28318;
#else
  vTmInstSeed = 0.0;
#endif`
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
uniform float uWinTime;
uniform float uWinNight;
uniform float uWinReducedMotion;
varying vec2 vTmWinUv;
varying float vTmInstSeed;`
        )
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
if (uWinReducedMotion < 0.5 && uWinNight > 0.05) {
  float cellSeed = floor(vTmWinUv.x * 32.0) * 3.17 + floor(vTmWinUv.y * 32.0) * 7.13 + vTmInstSeed;
  float shimmer = 0.78 + 0.22 * sin(uWinTime * 0.85 + cellSeed);
  totalEmissiveRadiance *= shimmer;
}`
        );
    };
    this.disposables.push(this.atlasDiffTex, this.atlasEmTex, this.sharedMat);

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

    const bbParts = [
      boxPart(0.04, 0.14, 0.04, -0.14, 0, 0, 0x4b5563),
      boxPart(0.04, 0.14, 0.04, 0.14, 0, 0, 0x4b5563),
      boxPart(0.42, 0.18, 0.04, 0, 0.12, 0, 0xffffff),
    ];
    const bbGeo = mergeParts(bbParts);
    this.billboardMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      emissive: new THREE.Color(0xffe194),
      emissiveIntensity: 0.08,
      roughness: 0.45,
      flatShading: true,
    });
    this.billboardMesh = new THREE.InstancedMesh(bbGeo, this.billboardMat, MAX_BUILDINGS);
    this.billboardMesh.frustumCulled = false;
    this.billboardMesh.count = 0;
    this.group.add(this.billboardMesh);
    this.disposables.push(bbGeo, this.billboardMat);

    const scaffoldGeo = buildScaffoldGeometry();
    const scaffoldMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.9,
      flatShading: true,
    });
    this.scaffoldMesh = new THREE.InstancedMesh(scaffoldGeo, scaffoldMat, MAX_BUILDINGS);
    this.scaffoldMesh.frustumCulled = false;
    this.scaffoldMesh.count = 0;

    // Billboard dust puff sprite (vfx-dust-puff with radial fallback)
    const puffGeo = new THREE.PlaneGeometry(0.55, 0.55);
    this.dustMat = new THREE.MeshBasicMaterial({
      color: 0xf4ead7,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.dustMesh = new THREE.InstancedMesh(puffGeo, this.dustMat, MAX_DUST_PUFFS);
    this.dustMesh.frustumCulled = false;
    this.dustMesh.count = 0;
    this.dustMesh.renderOrder = 3;

    // Billboard chimney smoke puff sprite (vfx-smoke-puff with radial fallback)
    this.smokeMat = new THREE.MeshBasicMaterial({
      color: 0xe6eaf0,
      transparent: true,
      opacity: 0.46,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.smokeMesh = new THREE.InstancedMesh(puffGeo, this.smokeMat, MAX_SMOKE_PUFFS);
    this.smokeMesh.frustumCulled = false;
    this.smokeMesh.count = 0;
    this.smokeMesh.renderOrder = 3;

    this.group.add(this.scaffoldMesh, this.dustMesh, this.smokeMesh);
    this.disposables.push(scaffoldGeo, scaffoldMat, puffGeo, this.dustMat, this.smokeMat);

    // Subtle teal hover outline for buildings & facilities
    const boxGeo = new THREE.BoxGeometry(1, 1, 1);
    const edgesGeo = new THREE.EdgesGeometry(boxGeo);
    boxGeo.dispose();
    this.hoverOutlineMat = new THREE.LineBasicMaterial({
      color: 0x2dd4bf,
      transparent: true,
      opacity: 0.88,
      depthTest: true,
    });
    this.hoverOutline = new THREE.LineSegments(edgesGeo, this.hoverOutlineMat);
    this.hoverOutline.visible = false;
    this.hoverOutline.renderOrder = 5;

    // Animated selection ring around inspected lot/cell
    const outerRingGeo = new THREE.RingGeometry(0.56, 0.68, 28);
    outerRingGeo.rotateX(-Math.PI / 2);
    const innerRingGeo = new THREE.RingGeometry(0.46, 0.5, 28);
    innerRingGeo.rotateX(-Math.PI / 2);
    this.selectionOuterMat = new THREE.MeshBasicMaterial({
      color: 0x2dd4bf,
      transparent: true,
      opacity: 0.88,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.selectionInnerMat = new THREE.MeshBasicMaterial({
      color: 0xf8fafc,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.selectionGroup = new THREE.Group();
    this.selectionGroup.add(
      new THREE.Mesh(outerRingGeo, this.selectionOuterMat),
      new THREE.Mesh(innerRingGeo, this.selectionInnerMat)
    );
    this.selectionGroup.visible = false;
    this.selectionGroup.renderOrder = 5;

    this.group.add(this.hoverOutline, this.selectionGroup);
    this.disposables.push(
      edgesGeo,
      this.hoverOutlineMat,
      outerRingGeo,
      innerRingGeo,
      this.selectionOuterMat,
      this.selectionInnerMat
    );
  }

  public applyAssetTextures(assets: AssetManager): void {
    const cfg = assets.getQualityConfig();
    const targetSize = cfg.enabled && !cfg.prefer512 ? 2048 : 1024;
    if (this.atlasDiffCanvas.width !== targetSize) {
      this.atlasDiffCanvas.width = targetSize;
      this.atlasDiffCanvas.height = targetSize;
      this.atlasEmCanvas.width = targetSize;
      this.atlasEmCanvas.height = targetSize;
    }

    paintBuildingAtlas(this.atlasDiffCanvas, this.atlasEmCanvas, assets);
    this.atlasDiffTex.anisotropy = cfg.anisotropy;
    this.atlasEmTex.anisotropy = cfg.anisotropy;
    this.atlasDiffTex.needsUpdate = true;
    this.atlasEmTex.needsUpdate = true;

    assets.registerSubsystemGpuUsage(
      'buildings-atlas',
      2,
      estimateTextureGpuBytes(targetSize, targetSize, true) * 2
    );

    const dustTex = assets.getTextureOrFallback('vfx-dust-puff', 'dust');
    this.dustMat.map = dustTex;
    this.dustMat.needsUpdate = true;

    const smokeTex = assets.getTextureOrFallback('vfx-smoke-puff', 'smoke');
    this.smokeMat.map = smokeTex;
    this.smokeMat.needsUpdate = true;
  }

  public triggerBulldozeDust(
    cells: ReadonlyArray<{ gx: number; gz: number }>,
    heights: Float32Array
  ): void {
    const limit = Math.min(cells.length, 16);
    for (let i = 0; i < limit; i++) {
      const c = cells[i];
      const w = cellToWorld(c.gx, c.gz);
      const y = Math.max(0.15, getCellHeight(heights, c.gx, c.gz));
      for (let p = 0; p < 2; p++) {
        if (this.bulldozeBursts.length >= 64) this.bulldozeBursts.shift();
        this.bulldozeBursts.push({
          x: w.x + (p === 0 ? -0.18 : 0.18),
          y: y + 0.2,
          z: w.z + (p === 0 ? 0.14 : -0.14),
          age: 0,
          life: 0.75 + p * 0.2,
          angle: p * 1.9 + (c.gx + c.gz) * 0.4,
        });
      }
    }
  }

  public syncBuildings(
    heights: Float32Array,
    buildings: ReadonlyArray<BuildingRecord>,
    facilities: ReadonlyArray<FacilityRecord> = []
  ): void {
    const batchCounts = new Map<string, number>();
    for (const key of this.batches.keys()) {
      batchCounts.set(key, 0);
    }

    let scaffoldCount = 0;
    let billboardCount = 0;
    this.dustSpawnPositions.length = 0;
    this.smokeSources.length = 0;

    const billboardColors = [0x60a5fa, 0xf472b6, 0xfbbf24, 0x34d399];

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

      const tintShift = (0.92 + (b.colorVariant % 4) * 0.04) * (b.abandoned ? 0.52 : 1.0);
      _color.setRGB(
        tintShift,
        tintShift * (b.colorVariant === 1 ? 0.97 : 1) * (b.abandoned ? 0.92 : 1),
        tintShift * (b.colorVariant === 2 ? 0.95 : 1) * (b.abandoned ? 0.88 : 1)
      );
      mesh.setColorAt(idx, _color);
      batchCounts.set(key, idx + 1);

      // Register active smokestack emitter for built Industrial lots
      if (
        b.zoneCode === ZONE_IND &&
        rawT >= 0.9 &&
        !b.abandoned &&
        this.smokeSources.length < MAX_SMOKE_PUFFS / 2
      ) {
        const localStackH = (b.level === 1 ? 0.8 : b.level === 2 ? 1.0 : 1.32) * lotScaleY;
        this.smokeSources.push({
          x: wx,
          baseY: groundY + localStackH,
          z: wz,
          phase: (b.id * 0.37) % 1,
        });
      }

      if (
        rawT >= 0.95 &&
        !b.abandoned &&
        (b.zoneCode === ZONE_COM_LOW || b.zoneCode === ZONE_COM_HIGH) &&
        b.id % 2 === 0 &&
        billboardCount < MAX_BUILDINGS
      ) {
        const localRoofY =
          b.zoneCode === ZONE_COM_LOW
            ? b.level === 1
              ? 0.59
              : b.level === 2
                ? 0.84
                : 1.03
            : b.level === 1
              ? 1.58
              : b.level === 2
                ? 2.15
                : 3.1;
        _dummy.position.set(wx, groundY - 0.02 + localRoofY * lotScaleY, wz);
        _dummy.rotation.set(0, b.yaw, 0);
        _dummy.scale.setScalar(b.footprint === 2 ? 1.35 : 0.95);
        _dummy.updateMatrix();
        this.billboardMesh.setMatrixAt(billboardCount, _dummy.matrix);
        _color.setHex(billboardColors[b.colorVariant % billboardColors.length]);
        this.billboardMesh.setColorAt(billboardCount, _color);
        billboardCount++;
      }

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

        for (let p = 0; p < 3; p++) {
          const angle = (p * Math.PI * 2) / 3 + rawT * 2.2;
          const dist = (0.35 + rawT * 0.45) * b.footprint;
          const puffScale = Math.sin(rawT * Math.PI) * 1.15;
          this.dustSpawnPositions.push({
            x: wx + Math.cos(angle) * dist,
            y: groundY + 0.15 + rawT * 0.55 + p * 0.05,
            z: wz + Math.sin(angle) * dist,
            scale: Math.max(0.05, puffScale),
          });
        }
      }
    }

    // Add Coal Plant smoke emitters
    for (let i = 0; i < facilities.length && this.smokeSources.length < MAX_SMOKE_PUFFS / 2; i++) {
      const f = facilities[i];
      if (!f.active || f.type !== 'coal_plant') continue;
      const w = cellToWorld(f.gx, f.gz);
      const gy = getCellHeight(heights, f.gx, f.gz);
      this.smokeSources.push({
        x: w.x + 0.22,
        baseY: gy + 0.96,
        z: w.z - 0.16,
        phase: (f.id * 0.29) % 1,
      });
    }

    for (const [key, mesh] of this.batches.entries()) {
      const count = batchCounts.get(key) ?? 0;
      mesh.count = count;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }

    this.billboardMesh.count = billboardCount;
    this.billboardMesh.instanceMatrix.needsUpdate = true;
    if (this.billboardMesh.instanceColor) this.billboardMesh.instanceColor.needsUpdate = true;

    this.scaffoldMesh.count = scaffoldCount;
    this.scaffoldMesh.instanceMatrix.needsUpdate = true;
  }

  public updateVfx(
    dt: number,
    cameraQuaternion: THREE.Quaternion,
    reducedMotion: boolean
  ): void {
    const stepDt = reducedMotion ? 0 : dt;
    this.smokeTime += stepDt * 0.38;

    // 1. Dust puffs (construction + bulldoze bursts)
    let dustCount = 0;
    for (let i = 0; i < this.dustSpawnPositions.length && dustCount < MAX_DUST_PUFFS; i++) {
      const d = this.dustSpawnPositions[i];
      _dummy.position.set(d.x, d.y, d.z);
      _dummy.quaternion.copy(cameraQuaternion);
      _dummy.scale.setScalar(d.scale);
      _dummy.updateMatrix();
      this.dustMesh.setMatrixAt(dustCount++, _dummy.matrix);
    }

    for (let i = this.bulldozeBursts.length - 1; i >= 0; i--) {
      const burst = this.bulldozeBursts[i];
      burst.age += Math.max(dt, 0.008);
      if (burst.age >= burst.life) {
        this.bulldozeBursts.splice(i, 1);
        continue;
      }
      if (dustCount >= MAX_DUST_PUFFS) continue;
      const t = burst.age / burst.life;
      const drift = reducedMotion ? 0 : t * 0.32;
      const sc = Math.sin(t * Math.PI) * 1.25;
      _dummy.position.set(
        burst.x + Math.cos(burst.angle) * drift,
        burst.y + t * 0.48,
        burst.z + Math.sin(burst.angle) * drift
      );
      _dummy.quaternion.copy(cameraQuaternion);
      _dummy.scale.setScalar(Math.max(0.05, sc));
      _dummy.updateMatrix();
      this.dustMesh.setMatrixAt(dustCount++, _dummy.matrix);
    }

    this.dustMesh.count = dustCount;
    this.dustMesh.visible = dustCount > 0;
    if (dustCount > 0) {
      this.dustMesh.instanceMatrix.needsUpdate = true;
    }

    // 2. Chimney smoke puffs (2 staggered puffs per source -> gentle rising trail)
    let smokeCount = 0;
    for (let i = 0; i < this.smokeSources.length; i++) {
      const src = this.smokeSources[i];
      for (let sub = 0; sub < 2 && smokeCount < MAX_SMOKE_PUFFS; sub++) {
        const lifeT = (this.smokeTime + src.phase + sub * 0.5) % 1;
        const sc = 0.42 + lifeT * 0.95;
        const fadeScale = lifeT > 0.78 ? (1 - lifeT) / 0.22 : 1;
        _dummy.position.set(
          src.x + Math.sin(lifeT * 3.1 + sub) * 0.14 + lifeT * 0.2,
          src.baseY + lifeT * 1.15,
          src.z + lifeT * 0.1
        );
        _dummy.quaternion.copy(cameraQuaternion);
        _dummy.scale.setScalar(Math.max(0.05, sc * fadeScale));
        _dummy.updateMatrix();
        this.smokeMesh.setMatrixAt(smokeCount++, _dummy.matrix);
      }
    }

    this.smokeMesh.count = smokeCount;
    this.smokeMesh.visible = smokeCount > 0;
    if (smokeCount > 0) {
      this.smokeMesh.instanceMatrix.needsUpdate = true;
    }

    if (this.selectionActive) {
      const pulse = reducedMotion ? 1.0 : 1 + 0.055 * Math.sin(this.smokeTime * 8.5);
      this.selectionGroup.scale.setScalar(this.selectionBaseScale * pulse);
      this.selectionOuterMat.opacity = reducedMotion ? 0.85 : 0.7 + 0.22 * Math.sin(this.smokeTime * 8.5);
      if (!reducedMotion) {
        this.selectionGroup.rotation.y += dt * 0.45;
      }
    }
  }

  public setHoverHighlight(
    target: { x: number; y: number; z: number; footprint: 1 | 2; height: number } | null
  ): void {
    if (!target) {
      this.hoverOutline.visible = false;
      return;
    }
    const span = target.footprint * CELL_SIZE * 0.96;
    const h = Math.max(0.35, target.height);
    this.hoverOutline.position.set(target.x, target.y + h * 0.5, target.z);
    this.hoverOutline.scale.set(span, h, span);
    this.hoverOutline.visible = true;
  }

  public setSelectionMarker(
    target: { x: number; y: number; z: number; footprint: 1 | 2 } | null
  ): void {
    if (!target) {
      this.selectionActive = false;
      this.selectionGroup.visible = false;
      return;
    }
    this.selectionActive = true;
    this.selectionBaseScale = target.footprint === 2 ? 1.75 : 0.96;
    this.selectionGroup.position.set(target.x, target.y + 0.08, target.z);
    this.selectionGroup.scale.setScalar(this.selectionBaseScale);
    this.selectionGroup.visible = true;
  }

  public updateNightGlow(
    nightFactor: number,
    elapsedSec = 0,
    reducedMotion = false
  ): void {
    this.sharedMat.emissiveIntensity = 0.04 + nightFactor * 1.85;
    this.billboardMat.emissiveIntensity = 0.06 + nightFactor * 1.4;
    this.windowUniforms.uWinTime.value = elapsedSec;
    this.windowUniforms.uWinNight.value = nightFactor;
    this.windowUniforms.uWinReducedMotion.value = reducedMotion ? 1 : 0;
  }

  public dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }
}

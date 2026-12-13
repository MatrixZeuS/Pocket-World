import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  BUILD_SPAWN_DURATION_SEC,
  CELL_SIZE,
  GRID_SIZE,
  MAX_BUILDINGS,
  PALETTE,
  TOTAL_CELLS,
} from './constants';
import { ROAD_NONE } from './roads';
import { isFacilityOperational } from './facilities';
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
  ZONE_IND_HIGH,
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

const _occupiedScratch = new Uint8Array(TOTAL_CELLS);

function fillOccupiedBuildingScratch(buildings: ReadonlyArray<BuildingRecord>): Uint8Array {
  _occupiedScratch.fill(0);
  for (let i = 0; i < buildings.length; i++) {
    const b = buildings[i];
    for (let dz = 0; dz < b.footprint; dz++) {
      for (let dx = 0; dx < b.footprint; dx++) {
        const cx = b.gx + dx;
        const cz = b.gz + dz;
        if (isValidCell(cx, cz)) {
          _occupiedScratch[cellIndex(cx, cz)] = 1;
        }
      }
    }
  }
  return _occupiedScratch;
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
  occupied: Uint8Array,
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
      if (occupied[idx] !== 0) return false;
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
  if (zoneCode === ZONE_IND || zoneCode === ZONE_IND_HIGH) return demand.industrial;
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

  const occupied = fillOccupiedBuildingScratch(buildings);
  const candidates: Array<{ gx: number; gz: number; zoneCode: number; weight: number }> = [];
  let totalWeight = 0;

  for (let gz = 0; gz < GRID_SIZE; gz++) {
    for (let gx = 0; gx < GRID_SIZE; gx++) {
      const idx = cellIndex(gx, gz);
      const zCode = zones[idx];
      if (zCode === ZONE_NONE) continue;
      if (roads[idx] !== ROAD_NONE) continue;
      if (occupied[idx] !== 0) continue;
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
    pick.zoneCode === ZONE_IND ||
    pick.zoneCode === ZONE_IND_HIGH;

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
    case ZONE_IND_HIGH:
      return b.level === 1
        ? `Logistics Hub (${levelLabel})`
        : b.level === 2
          ? `Automated Plant (${levelLabel})`
          : `Tech Manufacturing (${levelLabel})`;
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
      const half = cell * 0.5;
      dCtx.drawImage(img, x0, y0, half, half);
      dCtx.drawImage(img, x0 + half, y0, half, half);
      dCtx.drawImage(img, x0, y0 + half, half, half);
      dCtx.drawImage(img, x0 + half, y0 + half, half, half);
      dCtx.fillStyle = slot === ATLAS_SLOT.GLASS ? 'rgba(185, 232, 255, 0.36)' : 'rgba(255, 255, 255, 0.28)';
      dCtx.fillRect(x0, y0, cell, cell);
      dCtx.restore();
    } else if (slot === ATLAS_SLOT.GLASS) {
      // Crisp bright icy-cerulean curtain wall gradient + white architectural mullions
      const grad = dCtx.createLinearGradient(x0, y0, x0 + cell, y0 + cell);
      grad.addColorStop(0, '#eef8ff');
      grad.addColorStop(0.55, '#cce8fa');
      grad.addColorStop(1, '#a9d4f2');
      dCtx.fillStyle = grad;
      dCtx.fillRect(x0, y0, cell, cell);
    } else {
      // Procedural fallback remains clean white so existing vertexColors shine unchanged
      dCtx.fillStyle = '#ffffff';
      dCtx.fillRect(x0, y0, cell, cell);
    }

    if (slot === ATLAS_SLOT.GLASS) {
      const cols = 4;
      const rows = 4;
      const pad = cell * 0.1;
      const stepX = (cell - pad * 2) / cols;
      const stepY = (cell - pad * 2) / rows;
      dCtx.strokeStyle = 'rgba(248, 252, 255, 0.55)';
      dCtx.lineWidth = Math.max(1.5, cell * 0.018);
      for (let g = 0; g <= cols; g++) {
        const gx = x0 + pad + g * stepX;
        dCtx.beginPath();
        dCtx.moveTo(gx, y0 + pad);
        dCtx.lineTo(gx, y0 + cell - pad);
        dCtx.stroke();
      }
      for (let g = 0; g <= rows; g++) {
        const gy = y0 + pad + g * stepY;
        dCtx.beginPath();
        dCtx.moveTo(x0 + pad, gy);
        dCtx.lineTo(x0 + cell - pad, gy);
        dCtx.stroke();
      }
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const wx = x0 + pad + c * stepX + 3;
          const wy = y0 + pad + r * stepY + 3;
          const ww = Math.max(2, stepX - 6);
          const wh = Math.max(2, stepY - 6);
          const hash = (r * 7 + c * 13 + slot * 3) % 11;
          if (hash !== 2 && hash !== 9) {
            eCtx.fillStyle = hash % 3 === 0 ? '#ffe7a3' : '#ffc86b';
            eCtx.fillRect(wx, wy, ww, wh);
          }
        }
      }
    } else if (isWindowedSlot(slot as AtlasSlot)) {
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

          dCtx.fillStyle = '#384e62';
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

function normalizeExtrudedUvs(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  geo.computeBoundingBox();
  const bb = geo.boundingBox;
  if (!bb) return geo;
  const sx = Math.max(0.01, bb.max.x - bb.min.x);
  const sy = Math.max(0.01, bb.max.y - bb.min.y);
  const sz = Math.max(0.01, bb.max.z - bb.min.z);
  const pos = geo.attributes.position;
  const norm = geo.attributes.normal;
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const px = (pos.getX(i) - bb.min.x) / sx;
    const py = (pos.getY(i) - bb.min.y) / sy;
    const pz = (pos.getZ(i) - bb.min.z) / sz;
    const nx = norm ? Math.abs(norm.getX(i)) : 0;
    const ny = norm ? Math.abs(norm.getY(i)) : 0;
    const nz = norm ? Math.abs(norm.getZ(i)) : 0;
    if (ny >= nx && ny >= nz) {
      uv[i * 2] = px;
      uv[i * 2 + 1] = pz;
    } else if (nx >= nz) {
      uv[i * 2] = pz;
      uv[i * 2 + 1] = py;
    } else {
      uv[i * 2] = px;
      uv[i * 2 + 1] = py;
    }
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geo;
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

function bevelBoxPart(
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  colorHex: number,
  hasWindows = false,
  slot: AtlasSlot = ATLAS_SLOT.NEUTRAL,
  topSlot: AtlasSlot = ATLAS_SLOT.FLAT_ROOF,
  bevel = 0.016
): THREE.BufferGeometry {
  const b = Math.min(bevel, Math.min(w, h, d) * 0.28);
  const hw = Math.max(0.01, w * 0.5 - b);
  const hd = Math.max(0.01, d * 0.5 - b);
  const shape = new THREE.Shape();
  shape.moveTo(-hw, -hd);
  shape.lineTo(hw, -hd);
  shape.lineTo(hw, hd);
  shape.lineTo(-hw, hd);
  shape.closePath();

  const g = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.01, h - b * 2),
    bevelEnabled: true,
    bevelSegments: 2,
    steps: 1,
    bevelSize: b,
    bevelThickness: b,
  });
  g.rotateX(-Math.PI / 2);
  g.computeVertexNormals();
  normalizeExtrudedUvs(g);
  g.translate(x, y + b, z);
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
  const smoothSegs = Math.max(10, segs);
  const g = new THREE.CylinderGeometry(rTop, rBot, h, smoothSegs);
  g.translate(x, y + h * 0.5, z);
  return preparePart(g, colorHex, false, slot);
}

function domedTankPart(
  radius: number,
  h: number,
  x: number,
  y: number,
  z: number,
  colorHex: number,
  slot: AtlasSlot = ATLAS_SLOT.METAL
): THREE.BufferGeometry[] {
  const bodyH = Math.max(0.06, h - radius * 0.55);
  const body = cylPart(radius, radius, bodyH, 14, x, y, z, colorHex, slot);
  const cap = new THREE.SphereGeometry(radius, 14, 7, 0, Math.PI * 2, 0, Math.PI * 0.5);
  cap.scale(1, 0.55, 1);
  cap.translate(x, y + bodyH, z);
  return [body, preparePart(cap, colorHex, false, slot)];
}

function gableRoofPart(
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  colorHex: number,
  slot: AtlasSlot = ATLAS_SLOT.TERRACOTTA_ROOF
): THREE.BufferGeometry {
  const hw = w * 0.5;
  const shape = new THREE.Shape();
  shape.moveTo(-hw, 0);
  shape.lineTo(hw, 0);
  shape.lineTo(0, h);
  shape.closePath();

  const bevel = Math.min(0.014, h * 0.08);
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.04, d - bevel * 2),
    bevelEnabled: true,
    bevelSegments: 2,
    steps: 1,
    bevelSize: bevel,
    bevelThickness: bevel,
  });
  g.translate(0, bevel * 0.4, -(d - bevel * 2) * 0.5);
  g.computeVertexNormals();
  normalizeExtrudedUvs(g);
  g.translate(x, y, z);
  return preparePart(g, colorHex, false, slot);
}

function twistedPrismTowerPart(
  rBot: number,
  rTop: number,
  h: number,
  segs: number,
  stories: number,
  twistRad: number,
  crownSlant: number,
  x: number,
  y: number,
  z: number,
  colorHex: number
): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(rTop, rBot, h, segs, stories, false);
  g.rotateY(Math.PI / segs);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const vx = pos.getX(i);
    const vy = pos.getY(i);
    const vz = pos.getZ(i);
    const t = Math.max(0, Math.min(1, (vy + h * 0.5) / h));
    const ang = t * twistRad;
    const cos = Math.cos(ang);
    const sin = Math.sin(ang);
    const rx = vx * cos - vz * sin;
    const rz = vx * sin + vz * cos;
    const slantOffset = t > 0.88 ? ((t - 0.88) / 0.12) * crownSlant * (rx / Math.max(0.05, rTop)) : 0;
    pos.setXYZ(i, rx, vy + h * 0.5 + slantOffset, rz);
  }
  pos.needsUpdate = true;
  g.translate(x, y, z);
  return preparePart(g, colorHex, true, ATLAS_SLOT.GLASS, ATLAS_SLOT.FLAT_ROOF);
}

function slantedCrownBoxPart(
  w: number,
  hLeft: number,
  hRight: number,
  d: number,
  x: number,
  y: number,
  z: number,
  colorHex: number,
  hasWindows = true,
  slot: AtlasSlot = ATLAS_SLOT.GLASS,
  topSlot: AtlasSlot = ATLAS_SLOT.FLAT_ROOF
): THREE.BufferGeometry {
  const hw = w * 0.5;
  const shape = new THREE.Shape();
  shape.moveTo(-hw, 0);
  shape.lineTo(hw, 0);
  shape.lineTo(hw, hRight);
  shape.lineTo(-hw, hLeft);
  shape.closePath();

  const g = new THREE.ExtrudeGeometry(shape, {
    depth: d,
    bevelEnabled: false,
    steps: 1,
  });
  g.translate(0, 0, -d * 0.5);
  g.computeVertexNormals();
  normalizeExtrudedUvs(g);
  g.translate(x, y, z);
  return preparePart(g, colorHex, hasWindows, slot, topSlot);
}

function mergeParts(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  merged.computeBoundingSphere();
  return merged;
}

function buildPrototypeGeometry(
  zoneCode: number,
  level: 1 | 2 | 3,
  variant: 0 | 1 = 0
): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const foundationY = -0.32;
  const foundationH = 0.39;

  if (zoneCode === ZONE_RES_LOW) {
    // Stylized sunlit suburban houses sitting on vibrant green lawn lots with colorful pitched roofs
    const lawn = PALETTE.buildingLawn;
    const chim = PALETTE.chimneyBrick;
    const trim = PALETTE.buildingTrim;

    if (level === 1 && variant === 0) {
      const wall = PALETTE.buildingCream;
      const roof = PALETTE.roofTerracotta;
      parts.push(bevelBoxPart(0.92, foundationH, 0.9, 0, foundationY, 0, lawn, false, ATLAS_SLOT.NEUTRAL));
      parts.push(boxPart(0.64, 0.35, 0.54, 0, 0.07, -0.04, wall, true, ATLAS_SLOT.PLASTER));
      parts.push(bevelBoxPart(0.7, 0.035, 0.6, 0, 0.41, -0.04, trim, false, ATLAS_SLOT.WOOD));
      parts.push(gableRoofPart(0.74, 0.28, 0.62, 0, 0.43, -0.04, roof, ATLAS_SLOT.TERRACOTTA_ROOF));
      parts.push(bevelBoxPart(0.42, 0.04, 0.22, 0, 0.07, 0.32, 0xe2dcd0, false, ATLAS_SLOT.STONE));
      parts.push(cylPart(0.018, 0.02, 0.22, 6, -0.16, 0.11, 0.38, trim, ATLAS_SLOT.WOOD));
      parts.push(cylPart(0.018, 0.02, 0.22, 6, 0.16, 0.11, 0.38, trim, ATLAS_SLOT.WOOD));
      parts.push(gableRoofPart(0.44, 0.11, 0.22, 0, 0.33, 0.31, roof, ATLAS_SLOT.TERRACOTTA_ROOF));
      parts.push(bevelBoxPart(0.1, 0.28, 0.1, 0.18, 0.44, -0.16, chim, false, ATLAS_SLOT.BRICK));
      parts.push(bevelBoxPart(0.48, 0.08, 0.12, 0, 0.07, -0.35, PALETTE.grassForest, false, ATLAS_SLOT.NEUTRAL));
    } else if (level === 1 && variant === 1) {
      const wall = PALETTE.buildingWarmSand;
      const roof = PALETTE.roofTeal;
      parts.push(bevelBoxPart(0.92, foundationH, 0.9, 0, foundationY, 0, lawn, false, ATLAS_SLOT.NEUTRAL));
      parts.push(boxPart(0.52, 0.35, 0.52, -0.13, 0.07, -0.06, wall, true, ATLAS_SLOT.PLASTER));
      parts.push(gableRoofPart(0.6, 0.24, 0.58, -0.13, 0.42, -0.06, roof, ATLAS_SLOT.SLATE_ROOF));
      parts.push(boxPart(0.3, 0.27, 0.4, 0.25, 0.07, 0.04, PALETTE.buildingWhite, false, ATLAS_SLOT.WOOD));
      parts.push(gableRoofPart(0.34, 0.15, 0.44, 0.25, 0.34, 0.04, roof, ATLAS_SLOT.SLATE_ROOF));
      parts.push(bevelBoxPart(0.22, 0.18, 0.03, 0.25, 0.08, 0.24, 0xe2e8f0, false, ATLAS_SLOT.METAL));
      parts.push(bevelBoxPart(0.26, 0.025, 0.22, 0.25, 0.06, 0.34, 0xd4d0c5, false, ATLAS_SLOT.CONCRETE));
      parts.push(bevelBoxPart(0.09, 0.26, 0.09, -0.25, 0.42, -0.18, chim, false, ATLAS_SLOT.BRICK));
    } else if (level === 2 && variant === 0) {
      const wall = PALETTE.buildingWhite;
      const roof = PALETTE.roofOrange;
      parts.push(bevelBoxPart(0.92, foundationH, 0.9, 0, foundationY, 0, lawn, false, ATLAS_SLOT.NEUTRAL));
      parts.push(boxPart(0.62, 0.54, 0.5, -0.08, 0.07, -0.08, wall, true, ATLAS_SLOT.WOOD));
      parts.push(gableRoofPart(0.7, 0.28, 0.56, -0.08, 0.61, -0.08, roof, ATLAS_SLOT.TERRACOTTA_ROOF));
      parts.push(boxPart(0.32, 0.42, 0.34, 0.22, 0.07, 0.12, PALETTE.buildingCream, true, ATLAS_SLOT.PLASTER));
      parts.push(gableRoofPart(0.36, 0.17, 0.38, 0.22, 0.49, 0.12, roof, ATLAS_SLOT.TERRACOTTA_ROOF));
      parts.push(bevelBoxPart(0.22, 0.18, 0.03, 0.22, 0.08, 0.29, 0xe2e8f0, false, ATLAS_SLOT.METAL));
      parts.push(bevelBoxPart(0.36, 0.04, 0.18, -0.14, 0.07, 0.24, 0xe2dcd0, false, ATLAS_SLOT.STONE));
      parts.push(bevelBoxPart(0.1, 0.3, 0.1, -0.24, 0.61, -0.18, chim, false, ATLAS_SLOT.BRICK));
    } else if (level === 2 && variant === 1) {
      const roof = PALETTE.roofSlate;
      parts.push(bevelBoxPart(0.92, foundationH, 0.9, 0, foundationY, 0, lawn, false, ATLAS_SLOT.NEUTRAL));
      parts.push(boxPart(0.36, 0.58, 0.58, -0.19, 0.07, -0.02, PALETTE.buildingBrick, true, ATLAS_SLOT.BRICK));
      parts.push(boxPart(0.36, 0.54, 0.58, 0.19, 0.07, -0.02, PALETTE.buildingWarmSand, true, ATLAS_SLOT.PLASTER));
      parts.push(bevelBoxPart(0.78, 0.04, 0.62, 0, 0.64, -0.02, trim, false, ATLAS_SLOT.CONCRETE));
      parts.push(gableRoofPart(0.41, 0.23, 0.62, -0.19, 0.66, -0.02, roof, ATLAS_SLOT.SLATE_ROOF));
      parts.push(gableRoofPart(0.41, 0.21, 0.62, 0.19, 0.62, -0.02, PALETTE.roofRed, ATLAS_SLOT.TERRACOTTA_ROOF));
      parts.push(bevelBoxPart(0.16, 0.07, 0.16, -0.19, 0.07, 0.33, 0xd8d2c5, false, ATLAS_SLOT.STONE));
      parts.push(bevelBoxPart(0.16, 0.07, 0.16, 0.19, 0.07, 0.33, 0xd8d2c5, false, ATLAS_SLOT.STONE));
      parts.push(bevelBoxPart(0.1, 0.26, 0.1, -0.26, 0.68, -0.16, chim, false, ATLAS_SLOT.BRICK));
    } else if (level === 3 && variant === 0) {
      const wall = PALETTE.buildingCream;
      const roof = PALETTE.roofRed;
      parts.push(bevelBoxPart(0.94, foundationH + 0.01, 0.92, 0, foundationY, 0, lawn, false, ATLAS_SLOT.NEUTRAL));
      parts.push(boxPart(0.76, 0.68, 0.48, 0, 0.08, -0.12, wall, true, ATLAS_SLOT.PLASTER));
      parts.push(boxPart(0.4, 0.52, 0.38, -0.19, 0.08, 0.18, wall, true, ATLAS_SLOT.BRICK));
      parts.push(boxPart(0.34, 0.32, 0.34, 0.22, 0.08, 0.2, 0xfaf7ef, false, ATLAS_SLOT.PLASTER));
      parts.push(bevelBoxPart(0.26, 0.19, 0.03, 0.22, 0.09, 0.37, 0xe2e8f0, false, ATLAS_SLOT.METAL));
      parts.push(gableRoofPart(0.82, 0.32, 0.56, 0, 0.76, -0.12, roof, ATLAS_SLOT.TERRACOTTA_ROOF));
      parts.push(gableRoofPart(0.46, 0.22, 0.44, -0.19, 0.6, 0.18, roof, ATLAS_SLOT.TERRACOTTA_ROOF));
      parts.push(gableRoofPart(0.38, 0.15, 0.38, 0.22, 0.4, 0.2, roof, ATLAS_SLOT.TERRACOTTA_ROOF));
      parts.push(bevelBoxPart(0.11, 0.34, 0.11, 0.24, 0.76, -0.2, chim, false, ATLAS_SLOT.BRICK));
    } else {
      parts.push(bevelBoxPart(0.94, foundationH + 0.01, 0.92, 0, foundationY, 0, lawn, false, ATLAS_SLOT.NEUTRAL));
      parts.push(boxPart(0.72, 0.4, 0.52, -0.02, 0.08, -0.08, 0xfbf8f2, true, ATLAS_SLOT.PLASTER));
      parts.push(boxPart(0.46, 0.36, 0.42, -0.12, 0.48, -0.06, 0xe2b887, true, ATLAS_SLOT.WOOD));
      parts.push(boxPart(0.3, 0.3, 0.34, 0.23, 0.08, 0.16, 0x8cc9ec, true, ATLAS_SLOT.GLASS));
      parts.push(bevelBoxPart(0.76, 0.05, 0.56, -0.02, 0.46, -0.08, 0x5c6873, false, ATLAS_SLOT.FLAT_ROOF));
      parts.push(bevelBoxPart(0.5, 0.05, 0.46, -0.12, 0.84, -0.06, 0x5c6873, false, ATLAS_SLOT.FLAT_ROOF));
      parts.push(bevelBoxPart(0.4, 0.04, 0.26, -0.14, 0.08, 0.26, 0xdcd6ca, false, ATLAS_SLOT.STONE));
    }
  } else if (zoneCode === ZONE_RES_HIGH) {
    const wall =
      variant === 0
        ? level === 1
          ? 0xeee5d8
          : level === 2
            ? 0xe4d4c2
            : 0xecf2f7
        : level === 1
          ? 0xdce7ef
          : level === 2
            ? 0xf0e5d6
            : 0xd0e2ee;
    const wallSlot =
      variant === 1
        ? ATLAS_SLOT.CONCRETE
        : level === 1
          ? ATLAS_SLOT.BRICK
          : level === 2
            ? ATLAS_SLOT.PLASTER
            : ATLAS_SLOT.CONCRETE;
    const balc = variant === 0 ? 0x7e8a96 : 0x5e768c;
    const roof = 0x5c6875;

    const floors = level === 1 ? 3 : level === 2 ? 5 : 7;
    const h = 0.28 + floors * 0.24;
    parts.push(bevelBoxPart(0.9, foundationH + 0.01, 0.88, 0, foundationY, 0, 0x8d8d86, false, ATLAS_SLOT.STONE));
    parts.push(boxPart(0.74, h, 0.68, 0, 0.08, 0, wall, true, wallSlot));
    parts.push(bevelBoxPart(0.06, h, 0.06, -0.36, 0.08, 0.33, 0xe2e8f0, false, ATLAS_SLOT.CONCRETE));
    parts.push(bevelBoxPart(0.06, h, 0.06, 0.36, 0.08, 0.33, 0xe2e8f0, false, ATLAS_SLOT.CONCRETE));

    for (let f = 1; f < floors; f++) {
      const by = 0.08 + f * (h / floors);
      if (variant === 0) {
        parts.push(bevelBoxPart(0.56, 0.05, 0.14, 0, by, 0.36, balc, false, ATLAS_SLOT.CONCRETE));
        if (level >= 2) {
          parts.push(bevelBoxPart(0.56, 0.05, 0.14, 0, by, -0.36, balc, false, ATLAS_SLOT.CONCRETE));
        }
      } else {
        parts.push(bevelBoxPart(0.8, 0.045, 0.74, 0, by, 0, balc, false, ATLAS_SLOT.CONCRETE));
      }
    }

    parts.push(bevelBoxPart(0.78, 0.07, 0.72, 0, 0.08 + h, 0, roof, false, ATLAS_SLOT.FLAT_ROOF));
    parts.push(bevelBoxPart(0.28, 0.18, 0.26, -0.14, 0.15 + h, -0.1, 0xb8c2cc, false, ATLAS_SLOT.CONCRETE));
    parts.push(bevelBoxPart(0.14, 0.09, 0.12, 0.18, 0.15 + h, 0.14, 0xcbd5e1));
    parts.push(cylPart(0.01, 0.02, 0.28, 8, -0.22, 0.15 + h, 0.16, 0xe2e8f0));
    if (level >= 2) {
      parts.push(...domedTankPart(0.065, 0.16, 0.2, 0.15 + h, -0.16, 0xb0bac4, ATLAS_SLOT.METAL));
    }
    if (level === 3) {
      // Sculpted glazed penthouse crown & rooftop greenery
      parts.push(boxPart(0.46, 0.42, 0.44, 0.06, 0.15 + h, 0.04, 0x9bd2f2, true, ATLAS_SLOT.GLASS));
      parts.push(bevelBoxPart(0.5, 0.05, 0.48, 0.06, 0.57 + h, 0.04, 0xf1f5f9, false, ATLAS_SLOT.FLAT_ROOF));
      parts.push(bevelBoxPart(0.28, 0.06, 0.14, -0.2, 0.16 + h, -0.22, 0x52bd48, false, ATLAS_SLOT.NEUTRAL));
    }
  } else if (zoneCode === ZONE_COM_LOW) {
    const wall =
      variant === 0
        ? level === 1
          ? 0xf8eedb
          : level === 2
            ? 0xf0e1ce
            : 0xe6eff6
        : level === 1
          ? 0xe2efe9
          : level === 2
            ? 0xe8c9b0
            : 0xd6e6f2;
    const wallSlot = level === 1 ? ATLAS_SLOT.PLASTER : level === 2 ? ATLAS_SLOT.BRICK : ATLAS_SLOT.CONCRETE;
    const awning =
      variant === 0
        ? level === 1
          ? 0xde5c4b
          : level === 2
            ? 0x3b86cc
            : 0x45ad68
        : level === 1
          ? 0x2fa38b
          : level === 2
            ? 0xd68438
            : 0x4d78ba;
    const trim = 0x62707d;

    parts.push(bevelBoxPart(0.9, foundationH, 0.86, 0, foundationY, 0, 0x9aa199, false, ATLAS_SLOT.STONE));
    if (level === 1) {
      parts.push(boxPart(0.74, 0.44, 0.66, 0, 0.07, -0.02, wall, true, wallSlot));
      parts.push(bevelBoxPart(0.76, 0.09, 0.24, 0, 0.25, 0.32, awning));
      parts.push(bevelBoxPart(0.8, 0.1, 0.72, 0, 0.51, -0.02, trim, false, ATLAS_SLOT.FLAT_ROOF));
      parts.push(bevelBoxPart(0.16, 0.08, 0.14, -0.16, 0.61, -0.1, 0xcbd5e1));
      if (variant === 1) {
        parts.push(gableRoofPart(0.78, 0.18, 0.7, 0, 0.56, -0.02, 0x5c758a, ATLAS_SLOT.SLATE_ROOF));
      }
    } else if (level === 2) {
      parts.push(boxPart(0.78, 0.68, 0.68, 0, 0.07, -0.03, wall, true, wallSlot));
      parts.push(bevelBoxPart(0.78, 0.1, 0.26, 0, 0.26, 0.34, awning));
      parts.push(bevelBoxPart(0.84, 0.09, 0.74, 0, 0.75, -0.03, trim, false, ATLAS_SLOT.FLAT_ROOF));
      parts.push(bevelBoxPart(0.22, 0.12, 0.22, 0.16, 0.84, -0.1, 0xb8c2cc));
      parts.push(bevelBoxPart(0.14, 0.06, 0.12, -0.2, 0.84, 0.12, 0xcbd5e1, false, ATLAS_SLOT.METAL));
    } else {
      parts.push(boxPart(0.46, 0.86, 0.68, -0.18, 0.07, -0.03, wall, true, wallSlot));
      parts.push(boxPart(0.36, 0.62, 0.64, 0.24, 0.07, -0.02, 0xf7e5c8, true, ATLAS_SLOT.PLASTER));
      parts.push(bevelBoxPart(0.44, 0.1, 0.24, -0.18, 0.26, 0.34, awning));
      parts.push(bevelBoxPart(0.34, 0.1, 0.24, 0.24, 0.24, 0.33, 0xe8b44c));
      parts.push(bevelBoxPart(0.52, 0.1, 0.74, -0.18, 0.93, -0.03, trim, false, ATLAS_SLOT.FLAT_ROOF));
      parts.push(bevelBoxPart(0.18, 0.1, 0.16, -0.18, 1.03, -0.04, 0xcbd5e1));
      parts.push(bevelBoxPart(0.24, 0.05, 0.28, 0.24, 0.69, -0.02, 0x92ccf0, false, ATLAS_SLOT.GLASS));
    }
  } else if (zoneCode === ZONE_COM_HIGH) {
    // Stylized faceted reflective skyscrapers: twisted crystalline diagrid shafts & diagonal crown glass monoliths
    const glass =
      variant === 0
        ? level === 1
          ? PALETTE.glassTowerLight
          : level === 2
            ? PALETTE.glassTowerMid
            : PALETTE.glassTowerLight
        : level === 1
          ? PALETTE.glassTowerTeal
          : level === 2
            ? PALETTE.glassTowerMid
            : PALETTE.glassTowerTeal;
    const frame = variant === 0 ? PALETTE.glassFrame : PALETTE.buildingConcrete;

    parts.push(bevelBoxPart(0.9, foundationH + 0.03, 0.9, 0, foundationY, 0, 0x8c96a0, false, ATLAS_SLOT.STONE));
    if (level === 1) {
      parts.push(boxPart(0.78, 0.45, 0.78, 0, 0.1, 0, 0x627385, true, ATLAS_SLOT.CONCRETE));
      parts.push(bevelBoxPart(0.82, 0.045, 0.82, 0, 0.54, 0, frame, false, ATLAS_SLOT.CONCRETE));
      parts.push(slantedCrownBoxPart(0.64, 0.92, 0.76, 0.64, 0, 0.56, 0, glass, true, ATLAS_SLOT.GLASS));
      parts.push(bevelBoxPart(0.36, 0.14, 0.36, -0.1, 1.42, 0, frame, false, ATLAS_SLOT.FLAT_ROOF));
    } else if (level === 2) {
      if (variant === 0) {
        // Faceted chamfered glass tower with crisp white exoskeleton corner ribs
        parts.push(boxPart(0.8, 0.44, 0.8, 0, 0.1, 0, 0x5c6d7e, true, ATLAS_SLOT.CONCRETE));
        parts.push(bevelBoxPart(0.84, 0.05, 0.84, 0, 0.53, 0, frame, false, ATLAS_SLOT.CONCRETE));
        parts.push(slantedCrownBoxPart(0.66, 1.38, 1.12, 0.66, 0, 0.56, 0, glass, true, ATLAS_SLOT.GLASS));
        parts.push(slantedCrownBoxPart(0.46, 0.68, 0.5, 0.46, -0.04, 1.8, 0, 0xb0dff7, true, ATLAS_SLOT.GLASS));
        parts.push(cylPart(0.014, 0.036, 0.42, 6, -0.1, 2.48, 0, 0xf1f5f9));
      } else {
        // Twisted octagonal crystalline office tower
        parts.push(boxPart(0.8, 0.38, 0.8, 0, 0.1, 0, frame, true, ATLAS_SLOT.CONCRETE));
        parts.push(twistedPrismTowerPart(0.44, 0.34, 1.85, 6, 6, 0.52, 0.22, 0, 0.46, 0, glass));
        parts.push(cylPart(0.015, 0.035, 0.38, 6, 0, 2.34, 0, 0xf1f5f9));
      }
    } else {
      if (variant === 0) {
        // Hero Twisted Crystalline Glass Skyscraper (inspired by reference skyline)
        parts.push(boxPart(0.84, 0.42, 0.84, 0, 0.1, 0, 0x5b6c7d, true, ATLAS_SLOT.CONCRETE));
        parts.push(bevelBoxPart(0.88, 0.05, 0.88, 0, 0.5, 0, 0xe8eff5, false, ATLAS_SLOT.CONCRETE));
        parts.push(twistedPrismTowerPart(0.5, 0.33, 2.75, 4, 8, 0.72, 0.34, 0, 0.52, 0, glass));
        parts.push(cylPart(0.012, 0.035, 0.52, 6, 0.06, 3.3, 0, 0xf8fafc));
      } else {
        // Twin-Slice Diagonal Crystalline Skyscraper with white structural fins
        parts.push(boxPart(0.84, 0.46, 0.84, 0, 0.1, 0, 0x5b6c7d, true, ATLAS_SLOT.CONCRETE));
        parts.push(bevelBoxPart(0.88, 0.05, 0.88, 0, 0.54, 0, 0xe8eff5, false, ATLAS_SLOT.CONCRETE));
        parts.push(slantedCrownBoxPart(0.42, 2.75, 2.15, 0.58, -0.14, 0.56, 0, 0xa8dcf7, true, ATLAS_SLOT.GLASS));
        parts.push(slantedCrownBoxPart(0.36, 1.75, 2.25, 0.52, 0.16, 0.56, 0.04, glass, true, ATLAS_SLOT.GLASS));
        parts.push(bevelBoxPart(0.05, 2.25, 0.05, -0.34, 0.54, 0.28, 0xf1f5f9, false, ATLAS_SLOT.METAL));
        parts.push(bevelBoxPart(0.05, 2.15, 0.05, 0.32, 0.54, -0.24, 0xf1f5f9, false, ATLAS_SLOT.METAL));
        parts.push(cylPart(0.014, 0.036, 0.58, 6, -0.22, 3.26, 0, 0xf8fafc));
      }
    }
  } else if (zoneCode === ZONE_IND_HIGH) {
    const wall = variant === 0 ? 0x8b959e : 0x96a0a8;
    const accent = variant === 0 ? 0x3d739e : 0x3b8a7d;
    const roof = 0x4f5a64;
    const metal = 0xd2dae0;
    const stack = 0x68727d;

    parts.push(bevelBoxPart(0.92, foundationH, 0.9, 0, foundationY, 0, 0x6b7075, false, ATLAS_SLOT.CONCRETE));
    if (level === 1) {
      parts.push(boxPart(0.76, 0.52, 0.56, -0.04, 0.07, 0.06, wall, true, ATLAS_SLOT.CONCRETE));
      parts.push(bevelBoxPart(0.78, 0.06, 0.58, -0.04, 0.59, 0.06, roof, false, ATLAS_SLOT.FLAT_ROOF));
      parts.push(bevelBoxPart(0.46, 0.09, 0.14, -0.04, 0.42, 0.36, accent, false, ATLAS_SLOT.METAL));
      parts.push(...domedTankPart(0.11, 0.42, 0.28, 0.07, -0.22, metal, ATLAS_SLOT.METAL));
      parts.push(cylPart(0.045, 0.065, 0.78, 12, -0.26, 0.07, -0.24, stack, ATLAS_SLOT.METAL));
    } else if (level === 2) {
      parts.push(boxPart(0.68, 0.72, 0.62, -0.08, 0.07, 0.06, wall, true, ATLAS_SLOT.CONCRETE));
      parts.push(bevelBoxPart(0.7, 0.07, 0.64, -0.08, 0.79, 0.06, roof, false, ATLAS_SLOT.FLAT_ROOF));
      parts.push(bevelBoxPart(0.32, 0.36, 0.3, 0.22, 0.07, 0.2, 0x8fb3cc, true, ATLAS_SLOT.GLASS));
      parts.push(...domedTankPart(0.12, 0.56, 0.26, 0.07, -0.18, metal, ATLAS_SLOT.METAL));
      parts.push(cylPart(0.05, 0.075, 0.96, 12, -0.26, 0.07, -0.26, stack, ATLAS_SLOT.METAL));
      parts.push(cylPart(0.045, 0.065, 0.86, 12, -0.06, 0.07, -0.28, stack, ATLAS_SLOT.METAL));
    } else {
      parts.push(boxPart(0.72, 0.92, 0.64, -0.08, 0.07, 0.04, 0xa2acb5, true, ATLAS_SLOT.CONCRETE));
      parts.push(bevelBoxPart(0.74, 0.08, 0.66, -0.08, 0.99, 0.04, roof, false, ATLAS_SLOT.FLAT_ROOF));
      parts.push(bevelBoxPart(0.34, 0.48, 0.34, 0.22, 0.07, 0.2, 0x7ea7c9, true, ATLAS_SLOT.GLASS));
      parts.push(...domedTankPart(0.13, 0.66, 0.26, 0.07, -0.18, metal, ATLAS_SLOT.METAL));
      parts.push(...domedTankPart(0.1, 0.52, -0.16, 1.07, 0.02, metal, ATLAS_SLOT.METAL));
      parts.push(cylPart(0.055, 0.085, 1.26, 14, -0.28, 0.07, -0.28, stack, ATLAS_SLOT.METAL));
      parts.push(cylPart(0.05, 0.075, 1.12, 14, -0.06, 0.07, -0.3, stack, ATLAS_SLOT.METAL));
    }
  } else {
    const wall = variant === 0 ? 0x9c8b7a : 0x8e8378;
    const roof = 0x5d646b;
    const tank = 0xc5c9cc;
    const stack = 0x735249;
    const wallSlot = level === 1 ? ATLAS_SLOT.METAL : ATLAS_SLOT.BRICK;

    parts.push(bevelBoxPart(0.9, foundationH, 0.88, 0, foundationY, 0, 0x6e6a65, false, ATLAS_SLOT.CONCRETE));
    if (level === 1) {
      parts.push(boxPart(0.7, 0.42, 0.54, -0.05, 0.07, 0.08, wall, true, wallSlot));
      parts.push(gableRoofPart(0.74, 0.18, 0.58, -0.05, 0.49, 0.08, roof, ATLAS_SLOT.SLATE_ROOF));
      parts.push(cylPart(0.055, 0.085, 0.72, 14, 0.24, 0.07, -0.24, stack, ATLAS_SLOT.BRICK));
    } else if (level === 2) {
      parts.push(boxPart(0.62, 0.52, 0.58, -0.1, 0.07, 0.08, wall, true, wallSlot));
      parts.push(gableRoofPart(0.66, 0.22, 0.62, -0.1, 0.59, 0.08, roof, ATLAS_SLOT.SLATE_ROOF));
      parts.push(...domedTankPart(0.14, 0.48, 0.28, 0.07, 0.14, tank, ATLAS_SLOT.METAL));
      parts.push(cylPart(0.055, 0.09, 0.92, 14, 0.24, 0.07, -0.22, stack, ATLAS_SLOT.BRICK));
      parts.push(cylPart(0.045, 0.075, 0.78, 12, 0.05, 0.07, -0.28, stack, ATLAS_SLOT.BRICK));
    } else {
      parts.push(boxPart(0.66, 0.62, 0.62, -0.1, 0.07, 0.06, wall, true, wallSlot));
      parts.push(gableRoofPart(0.7, 0.26, 0.66, -0.1, 0.69, 0.06, roof, ATLAS_SLOT.SLATE_ROOF));
      parts.push(...domedTankPart(0.14, 0.6, 0.28, 0.07, 0.2, tank, ATLAS_SLOT.METAL));
      parts.push(...domedTankPart(0.14, 0.6, 0.28, 0.07, -0.08, tank, ATLAS_SLOT.METAL));
      parts.push(cylPart(0.065, 0.1, 1.24, 14, -0.26, 0.07, -0.26, stack, ATLAS_SLOT.BRICK));
      parts.push(cylPart(0.05, 0.085, 1.05, 14, -0.04, 0.07, -0.28, stack, ATLAS_SLOT.BRICK));
    }
  }

  return mergeParts(parts);
}

function buildScaffoldGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const wood = PALETTE.scaffoldWood;
  const r = 0.42;
  parts.push(cylPart(0.024, 0.024, 0.9, 10, -r, 0, -r, wood, ATLAS_SLOT.WOOD));
  parts.push(cylPart(0.024, 0.024, 0.9, 10, r, 0, -r, wood, ATLAS_SLOT.WOOD));
  parts.push(cylPart(0.024, 0.024, 0.9, 10, -r, 0, r, wood, ATLAS_SLOT.WOOD));
  parts.push(cylPart(0.024, 0.024, 0.9, 10, r, 0, r, wood, ATLAS_SLOT.WOOD));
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
  ZONE_IND_HIGH,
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
  private batchCounts = new Map<string, number>();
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
      roughness: 0.72,
      metalness: 0.08,
      flatShading: true,
    });
    this.sharedMat.customProgramCacheKey = () => 'tm-building-win-shimmer-pbr-v2';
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
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
bool tmIsGlass = vTmWinUv.x >= 0.25 && vTmWinUv.x <= 0.50 && vTmWinUv.y >= 0.50 && vTmWinUv.y <= 0.75;
bool tmIsMetal = vTmWinUv.x < 0.25 && vTmWinUv.y >= 0.50 && vTmWinUv.y <= 0.75;
if (tmIsGlass) {
  roughnessFactor = 0.14;
} else if (tmIsMetal) {
  roughnessFactor = 0.34;
} else {
  roughnessFactor = 0.82;
}`
        )
        .replace(
          '#include <metalnessmap_fragment>',
          `#include <metalnessmap_fragment>
if (tmIsGlass) {
  metalnessFactor = 0.52;
} else if (tmIsMetal) {
  metalnessFactor = 0.65;
} else {
  metalnessFactor = 0.04;
}`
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

    const maxPerBatch = Math.min(1024, MAX_BUILDINGS);
    for (const zCode of BUILDING_TYPES) {
      for (const lvl of [1, 2, 3] as const) {
        for (const variant of [0, 1] as const) {
          const key = `${zCode}:${lvl}:${variant}`;
          const geo = buildPrototypeGeometry(zCode, lvl, variant);
          const mesh = new THREE.InstancedMesh(geo, this.sharedMat, maxPerBatch);
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          mesh.frustumCulled = false;
          mesh.count = 0;
          this.group.add(mesh);
          this.batches.set(key, mesh);
          this.batchCounts.set(key, 0);
          this.disposables.push(geo);
        }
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
      roughness: 0.38,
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
      roughness: 0.84,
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
    const batchCounts = this.batchCounts;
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
      const variant = b.colorVariant & 1;
      const key = `${b.zoneCode}:${b.level}:${variant}`;
      const mesh = this.batches.get(key);
      if (!mesh) continue;

      const idx = batchCounts.get(key) ?? 0;
      if (idx >= mesh.instanceMatrix.count) continue;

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
        (b.zoneCode === ZONE_IND || b.zoneCode === ZONE_IND_HIGH) &&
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
        billboardCount < this.billboardMesh.instanceMatrix.count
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

      if (rawT < 1 && scaffoldCount < this.scaffoldMesh.instanceMatrix.count) {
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

    // Add Coal Plant & Geothermal Steam smoke emitters
    for (let i = 0; i < facilities.length && this.smokeSources.length < MAX_SMOKE_PUFFS / 2; i++) {
      const f = facilities[i];
      if (!isFacilityOperational(f)) continue;
      if (f.type !== 'coal_plant' && f.type !== 'geothermal_plant') continue;
      const w = cellToWorld(f.gx, f.gz);
      const gy = getCellHeight(heights, f.gx, f.gz);
      this.smokeSources.push({
        x: w.x + (f.type === 'geothermal_plant' ? 0.35 : 0.22),
        baseY: gy + (f.type === 'geothermal_plant' ? 0.72 : 0.96),
        z: w.z - 0.16,
        phase: (f.id * 0.29) % 1,
      });
    }

    for (const [key, mesh] of this.batches.entries()) {
      const count = batchCounts.get(key) ?? 0;
      mesh.count = count;
      mesh.visible = count > 0;
      if (count > 0) {
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      }
    }

    this.billboardMesh.count = billboardCount;
    this.billboardMesh.visible = billboardCount > 0;
    if (billboardCount > 0) {
      this.billboardMesh.instanceMatrix.needsUpdate = true;
      if (this.billboardMesh.instanceColor) this.billboardMesh.instanceColor.needsUpdate = true;
    }

    this.scaffoldMesh.count = scaffoldCount;
    this.scaffoldMesh.visible = scaffoldCount > 0;
    if (scaffoldCount > 0) {
      this.scaffoldMesh.instanceMatrix.needsUpdate = true;
    }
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

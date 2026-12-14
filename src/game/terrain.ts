import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  CELL_SIZE,
  CHUNKS_PER_AXIS,
  CHUNK_SIZE,
  GRID_SIZE,
  MAX_HEIGHT,
  MAX_TREES,
  MIN_HEIGHT,
  PALETTE,
  SLOPE_LIMIT,
  TOTAL_CELLS,
  WATER_LEVEL,
} from './constants';
import type { AssetManager } from './assetManager';

const _dummy = new THREE.Object3D();
const _color = new THREE.Color();
const _cGrassA = new THREE.Color(PALETTE.grassLight);
const _cGrassB = new THREE.Color(PALETTE.grassMid);
const _cHill = new THREE.Color(PALETTE.grassHill);
const _cForest = new THREE.Color(PALETTE.grassForest);
const _cSand = new THREE.Color(PALETTE.sandShore);
const _cRock = new THREE.Color(PALETTE.rockSlope);
const _cAlpineRock = new THREE.Color(PALETTE.rockAlpine);
const _cSnow = new THREE.Color(PALETTE.rockSnow);
const _cBed = new THREE.Color(PALETTE.riverBed);
const _cPineA = new THREE.Color(PALETTE.treePine);
const _cPineB = new THREE.Color(PALETTE.treePineDark);
const _cBroadA = new THREE.Color(PALETTE.treeBroad);
const _cBroadB = new THREE.Color(PALETTE.treeBroadLight);
const _cNearGrassA = new THREE.Color(PALETTE.nearGrassA);
const _cNearGrassB = new THREE.Color(PALETTE.nearGrassB);

export interface TreeInstance {
  gx: number;
  gz: number;
  species: 'pine' | 'broad';
  offsetX: number;
  offsetZ: number;
  scale: number;
  yaw: number;
  tint: number;
}

export interface TerrainState {
  seed: string;
  heights: Float32Array;
  trees: TreeInstance[];
  treeGrid: Uint8Array; // 1 if cell has trees
}

export function cellIndex(gx: number, gz: number): number {
  return gz * GRID_SIZE + gx;
}

export function isValidCell(gx: number, gz: number): boolean {
  return (
    Number.isInteger(gx) &&
    Number.isInteger(gz) &&
    gx >= 0 &&
    gx < GRID_SIZE &&
    gz >= 0 &&
    gz < GRID_SIZE
  );
}

export function cellToWorld(gx: number, gz: number): { x: number; z: number } {
  const half = (GRID_SIZE - 1) / 2;
  return {
    x: (gx - half) * CELL_SIZE,
    z: (gz - half) * CELL_SIZE,
  };
}

export function worldToCell(x: number, z: number): { gx: number; gz: number } {
  const half = (GRID_SIZE - 1) / 2;
  return {
    gx: Math.round(x / CELL_SIZE + half),
    gz: Math.round(z / CELL_SIZE + half),
  };
}

export function chunkIndexForCell(gx: number, gz: number): number {
  const cx = Math.floor(gx / CHUNK_SIZE);
  const cz = Math.floor(gz / CHUNK_SIZE);
  return cz * CHUNKS_PER_AXIS + cx;
}

export function getDirtyChunksForCells(cells: ReadonlyArray<{ gx: number; gz: number }>): Set<number> {
  const dirty = new Set<number>();
  for (let i = 0; i < cells.length; i++) {
    const { gx, gz } = cells[i];
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const nx = gx + dx;
        const nz = gz + dz;
        if (isValidCell(nx, nz)) {
          dirty.add(chunkIndexForCell(nx, nz));
        }
      }
    }
  }
  return dirty;
}

export function allChunkIndices(): Set<number> {
  const set = new Set<number>();
  for (let i = 0; i < CHUNKS_PER_AXIS * CHUNKS_PER_AXIS; i++) set.add(i);
  return set;
}

// --- Seeded PRNG & 2D Fractal Value Noise (zero external dependencies) ---

export function hashSeedString(seed: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0 || 1337;
}

export function createMulberry32(seedNum: number): () => number {
  let a = seedNum >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2D(ix: number, iz: number, seedInt: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iz, 668265263) + Math.imul(seedInt, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function smoothstep(t: number): number {
  return t * t * (3 - 2 * t);
}

function valueNoise2D(x: number, z: number, seedInt: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = smoothstep(x - ix);
  const fz = smoothstep(z - iz);

  const v00 = hash2D(ix, iz, seedInt);
  const v10 = hash2D(ix + 1, iz, seedInt);
  const v01 = hash2D(ix, iz + 1, seedInt);
  const v11 = hash2D(ix + 1, iz + 1, seedInt);

  const a = v00 + (v10 - v00) * fx;
  const b = v01 + (v11 - v01) * fx;
  return a + (b - a) * fz;
}

export function fbm2D(x: number, z: number, seedInt: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += valueNoise2D(x * freq, z * freq, seedInt + o * 97) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.05;
  }
  return sum / Math.max(1e-6, norm);
}

export function ridgedFbm2D(x: number, z: number, seedInt: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.55;
  let freq = 1;
  let norm = 0;
  let weight = 1;
  for (let o = 0; o < octaves; o++) {
    const n = valueNoise2D(x * freq, z * freq, seedInt + o * 131);
    let signal = 1.0 - Math.abs(n * 2.0 - 1.0);
    signal = signal * signal * weight;
    weight = Math.max(0.15, Math.min(1.0, signal * 1.6));
    sum += signal * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.08;
  }
  return sum / Math.max(1e-6, norm);
}

export function generateRandomSeed(): string {
  const words = ['cedar', 'harbor', 'valley', 'maple', 'river', 'summit', 'meadow', 'haven'];
  const w = words[Math.floor(Math.random() * words.length)];
  const n = Math.floor(100 + Math.random() * 900);
  return `${w}-${n}`;
}

/**
 * Generates a 128x128 procedural heightmap featuring a broad fertile valley
 * framed by dramatic snow-capped alpine mountains on the northern/western ridges,
 * a winding alpine river flowing into a deep navigable coastal harbor bay on the south,
 * rolling foothills, sandy shorelines, and pine/broadleaf forests.
 */
export function generateTerrain(seed: string): TerrainState {
  const cleanSeed = seed.trim() || 'metropolis-101';
  const seedInt = hashSeedString(cleanSeed);
  const rand = createMulberry32(seedInt);

  const heights = new Float32Array(TOTAL_CELLS);

  // Winding north-to-south alpine river emptying into the southern coastal bay
  const riverCenterX = GRID_SIZE * (0.44 + (rand() - 0.5) * 0.14);
  const riverWaveAmp = 7.5 + rand() * 5.0;
  const riverWaveFreq = 0.048 + rand() * 0.018;
  const riverPhase = rand() * Math.PI * 2;
  const riverHalfWidth = 2.0;
  const riverBankWidth = 4.4;

  // Scenic foothill lake nestled away from the main bay
  const lakeGx = Math.floor(GRID_SIZE * (rand() > 0.5 ? 0.22 : 0.78) + (rand() - 0.5) * 6);
  const lakeGz = Math.floor(GRID_SIZE * 0.38 + (rand() - 0.5) * 6);
  const lakeRx = 5.6 + rand() * 2.0;
  const lakeRz = 4.6 + rand() * 1.8;

  // Coastal harbor bay curve along southern edge (gz -> GRID_SIZE - 1)
  const bayDepthOffset = (rand() - 0.5) * 4;
  const bayWavePhase = rand() * Math.PI * 2;

  // Mountain massif bias angles
  const ridgeAngle = -Math.PI * 0.5 + (rand() - 0.5) * 0.75;
  const ridgeDirX = Math.cos(ridgeAngle);
  const ridgeDirZ = Math.sin(ridgeAngle);

  for (let gz = 0; gz < GRID_SIZE; gz++) {
    for (let gx = 0; gx < GRID_SIZE; gx++) {
      const nLow = fbm2D(gx * 0.032, gz * 0.032, seedInt, 4);
      const nDetail = fbm2D(gx * 0.11 + 21.3, gz * 0.11 - 11.7, seedInt + 55, 2);
      const nRidge = ridgedFbm2D(gx * 0.04 + 9.4, gz * 0.04 - 4.8, seedInt + 211, 4);

      const nx = (gx - GRID_SIZE * 0.5) / (GRID_SIZE * 0.5); // -1..1
      const nz = (gz - GRID_SIZE * 0.5) / (GRID_SIZE * 0.5); // -1..1
      const edgeDistX = Math.abs(nx);

      // Broad fertile central valley basin (great buildable room)
      const valleyFloor =
        0.52 + (nLow - 0.45) * 0.95 + (nDetail - 0.5) * 0.14;

      // Dramatic alpine mountain arc along north (nz < -0.35) & northwest/northeast flanks
      const northRange = smoothstep(Math.max(0, Math.min(1, (-nz - 0.26) / 0.68)));
      const flankRange = smoothstep(Math.max(0, Math.min(1, (edgeDistX - 0.58) / 0.42))) *
        smoothstep(Math.max(0, Math.min(1, (0.42 - nz) / 0.95)));
      const directionalBias = Math.max(0, (nx * ridgeDirX + nz * ridgeDirZ) * 0.4 + 0.32);
      const foothillMask = Math.max(
        northRange * 0.65,
        smoothstep(Math.max(0, Math.min(1, (Math.hypot(nx, Math.min(0, nz)) - 0.44) / 0.46)))
      );

      const alpineMask = Math.max(northRange, flankRange * 0.85);
      const mountainElevation =
        (foothillMask * 1.45 + alpineMask * (7.2 + directionalBias * 7.8)) *
        Math.pow(nRidge, 1.15);

      let h = Math.max(WATER_LEVEL + 0.26, valleyFloor + mountainElevation);

      // Carve winding river running from northern valley down into the southern bay
      const riverCurveX =
        riverCenterX +
        Math.sin(gz * riverWaveFreq + riverPhase) * riverWaveAmp +
        Math.cos(gz * riverWaveFreq * 0.45) * 3.0;
      const distRiver = Math.abs(gx - riverCurveX);
      if (gz > 16 && distRiver < riverHalfWidth + riverBankWidth) {
        const bankT = Math.max(0, Math.min(1, (distRiver - riverHalfWidth) / riverBankWidth));
        const smoothBank = bankT * bankT * (3 - 2 * bankT);
        const riverDepth = -1.35;
        const capH = Math.min(h, 2.6 + alpineMask * 1.5);
        h = riverDepth + (capH - riverDepth) * smoothBank;
      }

      // Carve scenic foothill lake
      const ldx = (gx - lakeGx) / lakeRx;
      const ldz = (gz - lakeGz) / lakeRz;
      const lDist = Math.hypot(ldx, ldz);
      if (lDist < 1.45) {
        const lakeT = Math.max(0, Math.min(1, (lDist - 0.72) / 0.73));
        const smoothLake = lakeT * lakeT * (3 - 2 * lakeT);
        const lakeDepth = -1.45;
        h = Math.min(h, lakeDepth + (Math.max(h, 0.35) - lakeDepth) * smoothLake);
      }

      // Carve southern coastal harbor sea bay (navigable deep water for ships & harbors!)
      const coastShoreGz =
        GRID_SIZE * 0.78 +
        bayDepthOffset +
        Math.sin(nx * 2.5 + bayWavePhase) * 6.5 -
        Math.exp(-Math.pow((gx - riverCurveX) / 18, 2)) * 9.5 +
        (nLow - 0.5) * 7.0;

      if (gz > coastShoreGz - 7) {
        const seaT = smoothstep(Math.max(0, Math.min(1, (gz - (coastShoreGz - 5.5)) / 10.5)));
        const deepSeaH = -2.65 - (nDetail - 0.5) * 0.35;
        h = h + (deepSeaH - h) * seaT;
      }

      heights[cellIndex(gx, gz)] = Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, h));
    }
  }

  // Scatter instanced pines (foothills & highlands) and broadleaf trees (valley groves)
  const trees: TreeInstance[] = [];
  const treeGrid = new Uint8Array(TOTAL_CELLS);

  for (let gz = 1; gz < GRID_SIZE - 1; gz++) {
    for (let gx = 1; gx < GRID_SIZE - 1; gx++) {
      if (trees.length >= MAX_TREES) break;
      const idx = cellIndex(gx, gz);
      const h = heights[idx];
      // Alpine tree line: no trees submerged or on barren snow peaks
      if (h <= WATER_LEVEL + 0.2 || h > 5.8) continue;
      if (getCellSlope(heights, gx, gz) > SLOPE_LIMIT * 0.96) continue;

      const groveNoise = fbm2D(gx * 0.13 + 7.1, gz * 0.13 + 13.4, seedInt + 409, 2);
      const foothillDensity = h > 1.7 ? 0.47 : 0.55;
      if (groveNoise > foothillDensity && rand() > 0.32) {
        treeGrid[idx] = 1;
        const species = h > 1.35 || groveNoise > 0.67 ? 'pine' : 'broad';
        trees.push({
          gx,
          gz,
          species,
          offsetX: (rand() - 0.5) * 0.45,
          offsetZ: (rand() - 0.5) * 0.45,
          scale: 0.78 + rand() * 0.52,
          yaw: rand() * Math.PI * 2,
          tint: rand(),
        });
      }
    }
  }

  return { seed: cleanSeed, heights, trees, treeGrid };
}

export const STARTER_MEADOW_BOUNDS = {
  minGx: 59,
  maxGx: 88,
  minGz: 52,
  maxGz: 86,
} as const;

export const STARTER_ROAD_ENTRY_CELLS: ReadonlyArray<{ gx: number; gz: number }> = [
  { gx: 78, gz: 68 },
  { gx: 79, gz: 68 },
  { gx: 80, gz: 68 },
  { gx: 81, gz: 68 },
  { gx: 82, gz: 68 },
  { gx: 83, gz: 68 },
  { gx: 84, gz: 68 },
  { gx: 85, gz: 68 },
  { gx: 86, gz: 68 },
];

export const STARTER_CAMERA_FOCUS_CELL = { gx: 72, gz: 68 } as const;

/**
 * Generates a beginner-friendly 128x128 valley map for Guided Start:
 * - A wide flat meadow plateau (gx 59..88, gz 52..86 at 1.40m) free of dense trees
 * - A steady north-to-south river along gx 50..54 with a gentle pump-ready bank at gx 55
 * - Scenic alpine ridge to the north and coastal harbor bay to the south
 */
export function generateStarterTerrain(seed: string): TerrainState {
  const cleanSeed = seed.trim() || 'cedar-101';
  const seedInt = hashSeedString(cleanSeed);
  const rand = createMulberry32(seedInt);
  const base = generateTerrain(cleanSeed);
  const heights = new Float32Array(base.heights);

  const plateauHeight = 1.4;
  const bankHeight = 0.36;

  for (let gz = 0; gz < GRID_SIZE; gz++) {
    for (let gx = 0; gx < GRID_SIZE; gx++) {
      const idx = cellIndex(gx, gz);
      let h = heights[idx];

      // Carve clean straight-friendly north-to-south starter river corridor along gx = 50..54 (gz = 18..104)
      if (gz >= 18 && gz <= 104) {
        if (gx >= 50 && gx <= 54) {
          const zEdgeT =
            gz < 24
              ? smoothstep((gz - 18) / 6)
              : gz > 98
                ? smoothstep((104 - gz) / 6)
                : 1;
          const riverTarget = -1.25;
          h = h + (riverTarget - h) * zEdgeT;
        }
      }

      // Build smooth flat starter plateau (gx 59..88, gz 52..86) with gentle transition ring
      const dxPlateau =
        gx < STARTER_MEADOW_BOUNDS.minGx
          ? STARTER_MEADOW_BOUNDS.minGx - gx
          : gx > STARTER_MEADOW_BOUNDS.maxGx
            ? gx - STARTER_MEADOW_BOUNDS.maxGx
            : 0;
      const dzPlateau =
        gz < STARTER_MEADOW_BOUNDS.minGz
          ? STARTER_MEADOW_BOUNDS.minGz - gz
          : gz > STARTER_MEADOW_BOUNDS.maxGz
            ? gz - STARTER_MEADOW_BOUNDS.maxGz
            : 0;

      // Gentle riverbank shelf along gx 55..58 beside the plateau (valid for Water Pump + smooth climb)
      if (gz >= 46 && gz <= 92 && gx >= 55 && gx <= 58) {
        const shelfHeights = [bankHeight, 0.72, 1.06, 1.32];
        const shelfTarget = shelfHeights[gx - 55];
        const zBlend =
          gz < 52
            ? smoothstep((gz - 46) / 6)
            : gz > 86
              ? smoothstep((92 - gz) / 6)
              : 1;
        h = h + (shelfTarget - h) * zBlend;
      }

      if (dxPlateau === 0 && dzPlateau === 0) {
        h = plateauHeight;
      } else {
        // Softly blend outside the plateau except across the river channel at gx <= 58
        const dist = Math.hypot(dxPlateau, dzPlateau);
        if (dist <= 8 && !(gx <= 58 && gz >= 46 && gz <= 92)) {
          const blend = 1 - smoothstep(dist / 8);
          h = Math.max(WATER_LEVEL + 0.28, h + (plateauHeight - h) * blend);
        }
      }

      heights[idx] = Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, h));
    }
  }

  // Keep central valley clearing & road approach completely free of trees, and reduce tree density overall
  const trees: TreeInstance[] = [];
  const treeGrid = new Uint8Array(TOTAL_CELLS);
  for (let i = 0; i < base.trees.length; i++) {
    const t = base.trees[i];
    if (
      t.gx >= 55 &&
      t.gx <= 90 &&
      t.gz >= 49 &&
      t.gz <= 89
    ) {
      continue;
    }
    const idx = cellIndex(t.gx, t.gz);
    const h = heights[idx];
    if (h <= WATER_LEVEL + 0.2 || h > 5.8) continue;
    if (getCellSlope(heights, t.gx, t.gz) > SLOPE_LIMIT * 0.96) continue;
    if (rand() > 0.45) continue; // ~55% fewer trees outside the clearing
    treeGrid[idx] = 1;
    trees.push(t);
  }

  return { seed: cleanSeed, heights, trees, treeGrid };
}

export interface StarterMapVerification {
  ok: boolean;
  flatMeadowCount: number;
  hasPumpBank: boolean;
  hasEntryRoad: boolean;
  reason?: string;
}

export function verifyStarterMap(
  terrain: TerrainState,
  roads?: Uint8Array
): StarterMapVerification {
  let flatMeadowCount = 0;
  for (let gz = STARTER_MEADOW_BOUNDS.minGz; gz <= STARTER_MEADOW_BOUNDS.maxGz; gz++) {
    for (let gx = STARTER_MEADOW_BOUNDS.minGx; gx <= STARTER_MEADOW_BOUNDS.maxGx; gx++) {
      if (isCellBuildable(terrain.heights, gx, gz) && getCellSlope(terrain.heights, gx, gz) <= 0.1) {
        flatMeadowCount++;
      }
    }
  }

  let hasPumpBank = false;
  for (let gz = 52; gz <= 86; gz++) {
    const gx = 55;
    if (isCellBuildable(terrain.heights, gx, gz) && isWaterCell(terrain.heights, gx - 1, gz)) {
      hasPumpBank = true;
      break;
    }
  }

  let hasEntryRoad = true;
  for (let i = 0; i < STARTER_ROAD_ENTRY_CELLS.length; i++) {
    const c = STARTER_ROAD_ENTRY_CELLS[i];
    if (!isCellBuildable(terrain.heights, c.gx, c.gz)) {
      hasEntryRoad = false;
      break;
    }
    if (roads && roads[cellIndex(c.gx, c.gz)] === 0) {
      hasEntryRoad = false;
      break;
    }
  }

  const ok = flatMeadowCount >= 600 && hasPumpBank && hasEntryRoad;
  return {
    ok,
    flatMeadowCount,
    hasPumpBank,
    hasEntryRoad,
    ...(ok
      ? {}
      : {
          reason: `flatMeadowCount=${flatMeadowCount}, hasPumpBank=${hasPumpBank}, hasEntryRoad=${hasEntryRoad}`,
        }),
  };
}

export function isWaterCell(heights: Float32Array, gx: number, gz: number): boolean {
  if (!isValidCell(gx, gz)) return true;
  return heights[cellIndex(gx, gz)] <= WATER_LEVEL + 0.04;
}

export function getCellSlope(heights: Float32Array, gx: number, gz: number): number {
  if (!isValidCell(gx, gz)) return 99;
  const h = heights[cellIndex(gx, gz)];
  let maxDiff = 0;
  if (gx + 1 < GRID_SIZE) {
    const d = Math.abs(h - heights[cellIndex(gx + 1, gz)]);
    if (d > maxDiff) maxDiff = d;
  }
  if (gx > 0) {
    const d = Math.abs(h - heights[cellIndex(gx - 1, gz)]);
    if (d > maxDiff) maxDiff = d;
  }
  if (gz + 1 < GRID_SIZE) {
    const d = Math.abs(h - heights[cellIndex(gx, gz + 1)]);
    if (d > maxDiff) maxDiff = d;
  }
  if (gz > 0) {
    const d = Math.abs(h - heights[cellIndex(gx, gz - 1)]);
    if (d > maxDiff) maxDiff = d;
  }
  return maxDiff;
}

export function getBuildableSlope(heights: Float32Array, gx: number, gz: number): number {
  if (!isValidCell(gx, gz)) return 99;
  const h = heights[cellIndex(gx, gz)];
  let maxDiff = 0;
  if (gx + 1 < GRID_SIZE) {
    const nh = heights[cellIndex(gx + 1, gz)];
    const d = Math.abs(h - (nh > WATER_LEVEL ? nh : WATER_LEVEL));
    if (d > maxDiff) maxDiff = d;
  }
  if (gx > 0) {
    const nh = heights[cellIndex(gx - 1, gz)];
    const d = Math.abs(h - (nh > WATER_LEVEL ? nh : WATER_LEVEL));
    if (d > maxDiff) maxDiff = d;
  }
  if (gz + 1 < GRID_SIZE) {
    const nh = heights[cellIndex(gx, gz + 1)];
    const d = Math.abs(h - (nh > WATER_LEVEL ? nh : WATER_LEVEL));
    if (d > maxDiff) maxDiff = d;
  }
  if (gz > 0) {
    const nh = heights[cellIndex(gx, gz - 1)];
    const d = Math.abs(h - (nh > WATER_LEVEL ? nh : WATER_LEVEL));
    if (d > maxDiff) maxDiff = d;
  }
  return maxDiff;
}

export function isCellBuildable(heights: Float32Array, gx: number, gz: number): boolean {
  if (!isValidCell(gx, gz)) return false;
  if (isWaterCell(heights, gx, gz)) return false;
  return getBuildableSlope(heights, gx, gz) <= SLOPE_LIMIT;
}

export function getCellHeight(heights: Float32Array, gx: number, gz: number): number {
  if (!isValidCell(gx, gz)) return WATER_LEVEL;
  return heights[cellIndex(gx, gz)];
}

/**
 * Softly flattens a cell toward the average height of its neighbors so roads and zones
 * sit naturally without jagged edges on hills.
 */
export function softFlattenCell(heights: Float32Array, gx: number, gz: number, strength = 0.58): boolean {
  if (!isValidCell(gx, gz) || isWaterCell(heights, gx, gz)) return false;
  let sum = 0;
  let count = 0;
  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 1; dx++) {
      const nx = gx + dx;
      const nz = gz + dz;
      if (isValidCell(nx, nz) && !isWaterCell(heights, nx, nz)) {
        sum += heights[cellIndex(nx, nz)];
        count++;
      }
    }
  }
  if (count === 0) return false;
  const idx = cellIndex(gx, gz);
  const avg = Math.max(WATER_LEVEL + 0.14, sum / count);
  const prev = heights[idx];
  const next = prev + (avg - prev) * strength;
  if (Math.abs(next - prev) < 0.002) return false;
  heights[idx] = next;
  return true;
}

export function removeTreesAtCells(
  terrain: TerrainState,
  cells: ReadonlyArray<{ gx: number; gz: number }>
): boolean {
  let removed = false;
  const clearSet = new Set<number>();
  for (let i = 0; i < cells.length; i++) {
    const c = cells[i];
    if (!isValidCell(c.gx, c.gz)) continue;
    const idx = cellIndex(c.gx, c.gz);
    if (terrain.treeGrid[idx] === 1) {
      terrain.treeGrid[idx] = 0;
      clearSet.add(idx);
      removed = true;
    }
  }
  if (removed) {
    terrain.trees = terrain.trees.filter((t) => !clearSet.has(cellIndex(t.gx, t.gz)));
  }
  return removed;
}

function getCornerHeight(heights: Float32Array, vx: number, vz: number): number {
  let sum = 0;
  let count = 0;
  for (let dz = -1; dz <= 0; dz++) {
    for (let dx = -1; dx <= 0; dx++) {
      const cx = vx + dx;
      const cz = vz + dz;
      if (isValidCell(cx, cz)) {
        sum += heights[cellIndex(cx, cz)];
        count++;
      }
    }
  }
  return count > 0 ? sum / count : WATER_LEVEL;
}

function getCornerSlope(heights: Float32Array, vx: number, vz: number): number {
  const hl = getCornerHeight(heights, vx - 1, vz);
  const hr = getCornerHeight(heights, vx + 1, vz);
  const hd = getCornerHeight(heights, vx, vz - 1);
  const hu = getCornerHeight(heights, vx, vz + 1);
  return Math.max(Math.abs(hr - hl), Math.abs(hu - hd)) * 0.5;
}

function getCornerNormal(heights: Float32Array, vx: number, vz: number): [number, number, number] {
  const hl = getCornerHeight(heights, vx - 1, vz);
  const hr = getCornerHeight(heights, vx + 1, vz);
  const hd = getCornerHeight(heights, vx, vz - 1);
  const hu = getCornerHeight(heights, vx, vz + 1);
  const dx = (hr - hl) / (CELL_SIZE * 2);
  const dz = (hu - hd) / (CELL_SIZE * 2);
  const len = Math.hypot(-dx, 1, -dz) || 1;
  return [-dx / len, 1 / len, -dz / len];
}

const MAX_NEAR_GRASS = 420;
const MAX_NEAR_FLOWERS = 160;
const NEAR_FLORA_RADIUS = 13;

function shadeGeometryWhiteAO(
  geo: THREE.BufferGeometry,
  minY: number,
  maxY: number,
  darkFactor = 0.68
): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  const pos = g.attributes.position;
  const cols = new Float32Array(pos.count * 3);
  const span = Math.max(0.01, maxY - minY);
  for (let i = 0; i < pos.count; i++) {
    const t = Math.max(0, Math.min(1, (pos.getY(i) - minY) / span));
    const v = darkFactor + (1 - darkFactor) * Math.pow(t, 0.75);
    cols[i * 3] = v;
    cols[i * 3 + 1] = v;
    cols[i * 3 + 2] = v;
  }
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  geo.dispose();
  return g;
}

function buildTreeTrunkGeometry(): THREE.BufferGeometry {
  // Crisp faceted low-poly trunk with flared roots
  const pts = [
    new THREE.Vector2(0.115, 0.0),
    new THREE.Vector2(0.082, 0.07),
    new THREE.Vector2(0.062, 0.24),
    new THREE.Vector2(0.048, 0.44),
    new THREE.Vector2(0.025, 0.6),
  ];
  const trunk = new THREE.LatheGeometry(pts, 7);
  const limbA = new THREE.CylinderGeometry(0.016, 0.026, 0.2, 6);
  limbA.rotateZ(0.55);
  limbA.translate(-0.06, 0.44, 0.02);
  const limbB = new THREE.CylinderGeometry(0.014, 0.022, 0.18, 6);
  limbB.rotateZ(-0.52);
  limbB.rotateY(1.1);
  limbB.translate(0.05, 0.48, -0.04);

  const parts = [
    shadeGeometryWhiteAO(trunk, 0, 0.6, 0.72),
    shadeGeometryWhiteAO(limbA, 0.34, 0.56, 0.78),
    shadeGeometryWhiteAO(limbB, 0.38, 0.58, 0.78),
  ];
  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  merged.computeVertexNormals();
  merged.computeBoundingSphere();
  return merged;
}

function buildPineFoliageGeometry(): THREE.BufferGeometry {
  // 4-tier crisp 6-sided faceted conifer cones with slight alternating twist
  const tiers: Array<{ rBot: number; rTop: number; h: number; y: number; dark: number; yaw: number }> = [
    { rBot: 0.35, rTop: 0.1, h: 0.34, y: 0.22, dark: 0.7, yaw: 0 },
    { rBot: 0.29, rTop: 0.08, h: 0.32, y: 0.43, dark: 0.78, yaw: 0.52 },
    { rBot: 0.23, rTop: 0.05, h: 0.29, y: 0.63, dark: 0.85, yaw: 0.26 },
    { rBot: 0.16, rTop: 0.0, h: 0.28, y: 0.81, dark: 0.92, yaw: 0.78 },
  ];
  const parts = tiers.map((t) => {
    const c = new THREE.CylinderGeometry(t.rTop, t.rBot, t.h, 6, 1);
    c.rotateY(t.yaw);
    c.translate(0, t.y + t.h * 0.5, 0);
    return shadeGeometryWhiteAO(c, t.y, t.y + t.h, t.dark);
  });
  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  merged.computeVertexNormals();
  merged.computeBoundingSphere();
  return merged;
}

function buildBroadleafFoliageGeometry(): THREE.BufferGeometry {
  // Sculpted low-poly crystalline broadleaf crown using faceted icosahedron lobes
  const lobes: Array<[number, number, number, number, number]> = [
    [0.0, 0.58, 0.0, 0.27, 0.78],
    [-0.15, 0.5, 0.1, 0.2, 0.72],
    [0.16, 0.52, -0.09, 0.19, 0.74],
    [0.08, 0.62, 0.12, 0.17, 0.84],
    [-0.08, 0.69, -0.06, 0.18, 0.88],
  ];
  const parts = lobes.map(([x, y, z, r, dark], idx) => {
    const s = new THREE.IcosahedronGeometry(r, 0);
    s.rotateY(idx * 0.75);
    s.scale(1.06, 0.92, 1.04);
    s.translate(x, y, z);
    return shadeGeometryWhiteAO(s, y - r, y + r, dark);
  });
  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  merged.computeVertexNormals();
  merged.computeBoundingSphere();
  return merged;
}

function buildGrassTuftGeometry(): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  // 4 gently curved grass blades anchored at y = 0
  const verts = new Float32Array([
    -0.04, 0.0, 0.0, 0.04, 0.0, 0.0, 0.015, 0.16, 0.025,
    -0.022, 0.0, -0.036, 0.022, 0.0, 0.036, -0.025, 0.145, 0.014,
    0.022, 0.0, -0.036, -0.022, 0.0, 0.036, 0.022, 0.135, -0.024,
    -0.03, 0.0, 0.02, 0.03, 0.0, -0.02, -0.012, 0.115, -0.02,
  ]);
  const uvs = new Float32Array([
    0, 0, 1, 0, 0.5, 1,
    0, 0, 1, 0, 0.5, 1,
    0, 0, 1, 0, 0.5, 1,
    0, 0, 1, 0, 0.5, 1,
  ]);
  geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  return geo;
}

function buildFlowerClusterGeometry(): THREE.BufferGeometry {
  const stem = new THREE.CylinderGeometry(0.008, 0.011, 0.14, 6);
  stem.translate(0, 0.07, 0);
  const head = new THREE.SphereGeometry(0.042, 8, 6);
  head.scale(1.15, 0.58, 1.15);
  head.translate(0, 0.15, 0);
  const parts = [stem.toNonIndexed(), head.toNonIndexed()];
  stem.dispose();
  head.dispose();
  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  merged.computeVertexNormals();
  return merged;
}

function buildOuterHorizonBackdropGeometry(): THREE.BufferGeometry {
  const innerHalf = GRID_SIZE * CELL_SIZE * 0.5;
  const outerHalf = 230;
  const rings = 10;
  const segsPerSide = 24;
  const ringVerts = segsPerSide * 4;

  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  for (let r = 0; r <= rings; r++) {
    const t = r / rings;
    const smoothT = t * t * (3 - 2 * t);
    const halfSpan = innerHalf - 0.5 + (outerHalf - (innerHalf - 0.5)) * (t * (0.35 + 0.65 * t));

    for (let s = 0; s < ringVerts; s++) {
      const side = Math.floor(s / segsPerSide);
      const u = (s % segsPerSide) / segsPerSide;
      let wx = 0;
      let wz = 0;
      if (side === 0) {
        wx = -halfSpan + u * halfSpan * 2;
        wz = -halfSpan;
      } else if (side === 1) {
        wx = halfSpan;
        wz = -halfSpan + u * halfSpan * 2;
      } else if (side === 2) {
        wx = halfSpan - u * halfSpan * 2;
        wz = halfSpan;
      } else {
        wx = -halfSpan;
        wz = halfSpan - u * halfSpan * 2;
      }

      // Fade down beneath southern sea bay (wz > 0.35 * innerHalf), rise into alpine mountain silhouettes north/flanks
      const northness = Math.max(0, Math.min(1, (-wz / outerHalf + 0.25) * 1.15));
      const bayMask = Math.max(0, Math.min(1, (wz - innerHalf * 0.4) / (innerHalf * 0.5)));
      const ridgeWave =
        0.55 +
        0.28 * Math.sin(wx * 0.045 + wz * 0.032) +
        0.17 * Math.cos(wx * 0.092 - wz * 0.075);

      let y = -1.6;
      if (r === 0) {
        y = bayMask > 0.45 ? -2.4 : 0.4;
      } else {
        const mountainH = (2.8 + northness * 17.5) * smoothT * ridgeWave * (1 - bayMask * 0.92);
        const seaBed = -2.8 * bayMask;
        y = Math.max(-3.0, mountainH + seaBed - (1 - northness) * 1.4 * smoothT);
      }

      positions.push(wx, y, wz);

      if (y <= WATER_LEVEL + 0.05) {
        _color.copy(_cBed);
      } else if (y < 2.2) {
        _color.copy(_cGrassB).lerp(_cHill, Math.max(0, (y - 0.5) / 1.7));
      } else if (y < 6.4) {
        _color.copy(_cHill).lerp(_cAlpineRock, Math.min(1, (y - 2.2) / 3.8));
      } else {
        _color.copy(_cAlpineRock).lerp(_cSnow, Math.min(1, (y - 6.4) / 4.2));
      }
      colors.push(_color.r, _color.g, _color.b);
    }
  }

  for (let r = 0; r < rings; r++) {
    const row0 = r * ringVerts;
    const row1 = (r + 1) * ringVerts;
    for (let s = 0; s < ringVerts; s++) {
      const next = (s + 1) % ringVerts;
      const a = row0 + s;
      const b = row0 + next;
      const c = row1 + s;
      const d = row1 + next;
      indices.push(a, c, d, a, d, b);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

// --- Three.js Terrain, Depth Water, Wind Trees & Near-Camera Flora Renderer ---

export class TerrainRenderer {
  public readonly group: THREE.Group;
  public readonly chunkMeshes: THREE.Mesh[] = [];
  public readonly waterRaycastPlane: THREE.Mesh;

  private chunkBoxes: THREE.Box3[] = [];
  private readonly _rayHits: Array<{ idx: number; distSq: number }> = [];
  private readonly _rayHitPt = new THREE.Vector3();

  private terrainMat: THREE.MeshStandardMaterial;
  private paintData: Uint8Array;
  private paintMap: THREE.DataTexture;
  private defaultWhiteTex: THREE.DataTexture;
  private defaultBumpTex: THREE.DataTexture;
  private terrainUniforms: {
    uGrassMap: { value: THREE.Texture };
    uMeadowMap: { value: THREE.Texture };
    uSandMap: { value: THREE.Texture };
    uDirtMap: { value: THREE.Texture };
    uRockMap: { value: THREE.Texture };
    uGrassBump: { value: THREE.Texture };
    uRockBump: { value: THREE.Texture };
    uPaintMap: { value: THREE.Texture };
    uTileScales: { value: THREE.Vector4 };
    uDirtScale: { value: number };
    uTexStrength: { value: number };
    uBumpStrength: { value: number };
    uGridHalfSpan: { value: number };
  };

  private waterGeo: THREE.PlaneGeometry;
  private waterDepthBytes: Uint8Array;
  private waterDepthTex: THREE.DataTexture;
  private waterMat: THREE.ShaderMaterial;
  private waterMesh: THREE.Mesh;

  private windUniforms = {
    uTreeTime: { value: 0 },
    uWindStrength: { value: 1 },
    uReducedMotion: { value: 0 },
  };
  private trunkMesh: THREE.InstancedMesh;
  private pineMesh: THREE.InstancedMesh;
  private broadMesh: THREE.InstancedMesh;
  private treeShadowMesh: THREE.InstancedMesh;

  private nearGrassMesh: THREE.InstancedMesh;
  private nearFlowerMesh: THREE.InstancedMesh;
  private lastFloraTargetX = Number.NaN;
  private lastFloraTargetZ = Number.NaN;
  private floraDirty = true;

  private disposables: Array<{ dispose: () => void }> = [];

  constructor(scene: THREE.Scene) {
    this.group = new THREE.Group();
    scene.add(this.group);

    this.defaultWhiteTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    this.defaultWhiteTex.colorSpace = THREE.SRGBColorSpace;
    this.defaultWhiteTex.needsUpdate = true;

    this.defaultBumpTex = new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1);
    this.defaultBumpTex.colorSpace = THREE.NoColorSpace;
    this.defaultBumpTex.needsUpdate = true;

    this.paintData = new Uint8Array(TOTAL_CELLS * 4);
    for (let i = 0; i < TOTAL_CELLS; i++) {
      this.paintData[i * 4] = 255;
      this.paintData[i * 4 + 1] = 0;
      this.paintData[i * 4 + 2] = 0;
      this.paintData[i * 4 + 3] = 0;
    }
    this.paintMap = new THREE.DataTexture(this.paintData, GRID_SIZE, GRID_SIZE, THREE.RGBAFormat);
    this.paintMap.colorSpace = THREE.NoColorSpace;
    this.paintMap.magFilter = THREE.LinearFilter;
    this.paintMap.minFilter = THREE.LinearFilter;
    this.paintMap.wrapS = THREE.ClampToEdgeWrapping;
    this.paintMap.wrapT = THREE.ClampToEdgeWrapping;
    this.paintMap.needsUpdate = true;

    this.terrainUniforms = {
      uGrassMap: { value: this.defaultWhiteTex },
      uMeadowMap: { value: this.defaultWhiteTex },
      uSandMap: { value: this.defaultWhiteTex },
      uDirtMap: { value: this.defaultWhiteTex },
      uRockMap: { value: this.defaultWhiteTex },
      uGrassBump: { value: this.defaultBumpTex },
      uRockBump: { value: this.defaultBumpTex },
      uPaintMap: { value: this.paintMap },
      uTileScales: { value: new THREE.Vector4(4, 4, 4, 4) },
      uDirtScale: { value: 4 },
      uTexStrength: { value: 0 },
      uBumpStrength: { value: 0 },
      uGridHalfSpan: { value: GRID_SIZE * CELL_SIZE },
    };

    this.terrainMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.84,
      metalness: 0.02,
      flatShading: true,
    });
    this.terrainMat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.terrainUniforms);

      shader.vertexShader =
        'varying vec3 vTerrainWorldPos;\nvarying vec3 vTerrainWorldNormal;\n' +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
           vTerrainWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
           vTerrainWorldNormal = normalize(mat3(modelMatrix) * objectNormal);`
        );

      const fragHeader = /* glsl */ `
        uniform sampler2D uGrassMap;
        uniform sampler2D uMeadowMap;
        uniform sampler2D uSandMap;
        uniform sampler2D uDirtMap;
        uniform sampler2D uRockMap;
        uniform sampler2D uGrassBump;
        uniform sampler2D uRockBump;
        uniform sampler2D uPaintMap;
        uniform vec4 uTileScales;
        uniform float uDirtScale;
        uniform float uTexStrength;
        uniform float uBumpStrength;
        uniform float uGridHalfSpan;
        varying vec3 vTerrainWorldPos;
        varying vec3 vTerrainWorldNormal;

        vec3 tmSampleDualRgb(sampler2D tex, vec2 wp, float scale) {
          float sc = max(0.5, scale);
          vec3 a = texture2D(tex, wp / sc).rgb;
          vec3 b = texture2D(tex, wp / (sc * 2.65) + vec2(0.37, 0.71)).rgb;
          return mix(a, b, 0.42);
        }

        vec3 tmSampleTriplanar(sampler2D tex, vec3 wp, vec3 wNorm, float scale) {
          float sc = max(0.5, scale);
          vec3 w = pow(abs(wNorm), vec3(4.0));
          w /= max(0.0001, w.x + w.y + w.z);
          vec3 cx = texture2D(tex, wp.zy / sc).rgb;
          vec3 cy = texture2D(tex, wp.xz / sc).rgb;
          vec3 cz = texture2D(tex, wp.xy / sc).rgb;
          return cx * w.x + cy * w.y + cz * w.z;
        }
      `;

      shader.fragmentShader =
        fragHeader +
        shader.fragmentShader
          .replace(
            '#include <color_fragment>',
            `#include <color_fragment>
             vec3 tmFaceN = normalize(vTerrainWorldNormal);
             if (tmFaceN.y < 0.0) tmFaceN = -tmFaceN;
             float tmCliffW = smoothstep(0.18, 0.45, 1.0 - clamp(tmFaceN.y, 0.0, 1.0));
             if (uTexStrength > 0.001) {
               vec2 tmPaintUv = clamp(vTerrainWorldPos.xz / uGridHalfSpan + 0.5, 0.002, 0.998);
               vec4 tmPaint = texture2D(uPaintMap, tmPaintUv);
               float tmPSum = max(0.001, tmPaint.r + tmPaint.g + tmPaint.b + tmPaint.a);
               tmPaint /= tmPSum;

               vec3 cGrass = tmSampleDualRgb(uGrassMap, vTerrainWorldPos.xz, uTileScales.x);
               vec3 cMeadow = tmSampleDualRgb(uMeadowMap, vTerrainWorldPos.xz, uTileScales.y);
               vec3 cSand = tmSampleDualRgb(uSandMap, vTerrainWorldPos.xz, uTileScales.z);
               vec3 cDirt = tmSampleDualRgb(uDirtMap, vTerrainWorldPos.xz, uDirtScale);
               vec3 cFlat = cGrass * tmPaint.r + cMeadow * tmPaint.g + cSand * tmPaint.b + cDirt * tmPaint.a;
               vec3 cRock = tmSampleTriplanar(uRockMap, vTerrainWorldPos, tmFaceN, uTileScales.w);
               vec3 cTex = mix(cFlat, cRock, tmCliffW);
               vec3 cContrast = clamp(mix(vec3(0.85), cTex * 1.12, 0.72), 0.74, 1.18);
               diffuseColor.rgb *= mix(vec3(1.0), cContrast, uTexStrength);
             }`
          )
          .replace(
            '#include <normal_fragment_maps>',
            `#include <normal_fragment_maps>
             if (uBumpStrength > 0.0005) {
               float bFlat = texture2D(uGrassBump, vTerrainWorldPos.xz / max(0.5, uTileScales.x)).r;
               float bRock = tmSampleTriplanar(uRockBump, vTerrainWorldPos, tmFaceN, uTileScales.w).r;
               float bH = mix(bFlat, bRock, tmCliffW);
               vec3 dPdx = dFdx(vViewPosition);
               vec3 dPdy = dFdy(vViewPosition);
               float dHdx = dFdx(bH);
               float dHdy = dFdy(bH);
               vec3 r1 = cross(dPdy, normal);
               vec3 r2 = cross(normal, dPdx);
               float det = dot(dPdx, r1);
               if (abs(det) > 0.00001) {
                 vec3 surfGrad = sign(det) * (dHdx * r1 + dHdy * r2);
                 normal = normalize(abs(det) * normal - uBumpStrength * surfGrad);
               }
             }`
          );
    };
    this.disposables.push(this.defaultWhiteTex, this.defaultBumpTex, this.paintMap, this.terrainMat);

    // 4x4 = 16 seamless indexed chunks of (16+1)x(16+1) shared corner vertices
    const gridVertsPerRow = CHUNK_SIZE + 1;
    const totalVertsPerChunk = gridVertsPerRow * gridVertsPerRow;
    const chunkIndices: number[] = [];
    for (let lz = 0; lz < CHUNK_SIZE; lz++) {
      for (let lx = 0; lx < CHUNK_SIZE; lx++) {
        const i00 = lz * gridVertsPerRow + lx;
        const i10 = i00 + 1;
        const i01 = i00 + gridVertsPerRow;
        const i11 = i01 + 1;
        chunkIndices.push(i00, i01, i11, i00, i11, i10);
      }
    }

    for (let cz = 0; cz < CHUNKS_PER_AXIS; cz++) {
      for (let cx = 0; cx < CHUNKS_PER_AXIS; cx++) {
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(totalVertsPerChunk * 3), 3));
        geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(totalVertsPerChunk * 3), 3));
        geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(totalVertsPerChunk * 3), 3));
        geo.setIndex(chunkIndices);
        const mesh = new THREE.Mesh(geo, this.terrainMat);
        mesh.castShadow = false;
        mesh.receiveShadow = true;
        this.group.add(mesh);
        this.chunkMeshes.push(mesh);
        this.chunkBoxes.push(new THREE.Box3());
        this.disposables.push(geo);
      }
    }

    // Extended distant terrain / alpine horizon ring outside the 128x128 playable valley
    const outerSkirtGeo = buildOuterHorizonBackdropGeometry();
    const outerSkirtMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.88,
      metalness: 0.02,
      flatShading: true,
    });
    const outerSkirtMesh = new THREE.Mesh(outerSkirtGeo, outerSkirtMat);
    outerSkirtMesh.receiveShadow = false;
    outerSkirtMesh.castShadow = false;
    this.group.add(outerSkirtMesh);
    this.disposables.push(outerSkirtGeo, outerSkirtMat);

    // Depth-aware Faceted Low-Poly Water Shader (crisp sunlit water triangles, cobalt->turquoise depth, shoreline foam, sun glints)
    this.waterDepthBytes = new Uint8Array(TOTAL_CELLS * 4);
    this.waterDepthTex = new THREE.DataTexture(
      this.waterDepthBytes,
      GRID_SIZE,
      GRID_SIZE,
      THREE.RGBAFormat
    );
    this.waterDepthTex.colorSpace = THREE.NoColorSpace;
    this.waterDepthTex.magFilter = THREE.LinearFilter;
    this.waterDepthTex.minFilter = THREE.LinearFilter;
    this.waterDepthTex.wrapS = THREE.ClampToEdgeWrapping;
    this.waterDepthTex.wrapT = THREE.ClampToEdgeWrapping;
    this.waterDepthTex.needsUpdate = true;

    this.waterGeo = new THREE.PlaneGeometry(GRID_SIZE * CELL_SIZE * 2.8, GRID_SIZE * CELL_SIZE * 2.8, 128, 128);
    this.waterGeo.rotateX(-Math.PI / 2);

    this.waterMat = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.merge([
        THREE.UniformsLib.fog,
        {
          uTime: { value: 0 },
          uReducedMotion: { value: 0 },
          uDepthTex: { value: this.waterDepthTex },
          uGridSpan: { value: GRID_SIZE * CELL_SIZE },
          uSkyColor: { value: new THREE.Color(PALETTE.skyDayHorizon) },
          uSunDir: { value: new THREE.Vector3(0.6, 0.7, 0.35).normalize() },
          uSunColor: { value: new THREE.Color(PALETTE.sunDay) },
          uWaterShallow: { value: new THREE.Color(PALETTE.waterShallow) },
          uWaterMid: { value: new THREE.Color(PALETTE.waterMid) },
          uWaterDeep: { value: new THREE.Color(PALETTE.waterDeep) },
          uWaterFoam: { value: new THREE.Color(PALETTE.waterFoam) },
          uWaterNightShallow: { value: new THREE.Color(PALETTE.waterNightShallow) },
          uWaterNightMid: { value: new THREE.Color(PALETTE.waterNightMid) },
          uWaterNightDeep: { value: new THREE.Color(PALETTE.waterNightDeep) },
          uWaterNightFoam: { value: new THREE.Color(PALETTE.waterNightFoam) },
          uNightFactor: { value: 0 },
          uRainFactor: { value: 0 },
        },
      ]),
      vertexShader: /* glsl */ `
        #include <common>
        #include <fog_pars_vertex>
        uniform float uTime;
        uniform float uReducedMotion;
        varying vec3 vWaterWorldPos;

        void main() {
          vec4 worldBase = modelMatrix * vec4(position, 1.0);
          float motion = 1.0 - uReducedMotion;
          float t = uTime * motion;
          float wx = worldBase.x;
          float wz = worldBase.z;

          float w1 = sin(wx * 0.65 + t * 1.25) * 0.052;
          float w2 = cos(wz * 0.58 - t * 0.96) * 0.046;
          float w3 = sin((wx * 1.15 - wz * 0.95) + t * 1.65) * 0.028;
          float facetSeed = fract(sin(dot(floor(worldBase.xz * 0.8), vec2(12.9898, 78.233))) * 43758.5453);
          float w4 = sin(facetSeed * 6.2831 + t * 1.8) * 0.018;
          float waveY = (w1 + w2 + w3 + w4) * motion + (facetSeed - 0.5) * 0.022;

          vec3 displaced = position + vec3(0.0, waveY, 0.0);
          vec4 mvPosition = modelViewMatrix * vec4(displaced, 1.0);
          vWaterWorldPos = (modelMatrix * vec4(displaced, 1.0)).xyz;
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }
      `,
      fragmentShader: /* glsl */ `
        #include <common>
        #include <fog_pars_fragment>
        uniform float uTime;
        uniform float uReducedMotion;
        uniform sampler2D uDepthTex;
        uniform float uGridSpan;
        uniform vec3 uSkyColor;
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        uniform vec3 uWaterShallow;
        uniform vec3 uWaterMid;
        uniform vec3 uWaterDeep;
        uniform vec3 uWaterFoam;
        uniform vec3 uWaterNightShallow;
        uniform vec3 uWaterNightMid;
        uniform vec3 uWaterNightDeep;
        uniform vec3 uWaterNightFoam;
        uniform float uNightFactor;
        uniform float uRainFactor;

        varying vec3 vWaterWorldPos;

        void main() {
          float halfSpan = uGridSpan * 0.5;
          float inside = step(abs(vWaterWorldPos.x), halfSpan) * step(abs(vWaterWorldPos.z), halfSpan);
          vec2 depthUv = clamp(vWaterWorldPos.xz / uGridSpan + 0.5, 0.002, 0.998);
          float sampledDepth = texture2D(uDepthTex, depthUv).r;
          float depth = mix(0.92, sampledDepth, inside);

          vec3 shallowCol = mix(uWaterShallow, uWaterNightShallow, uNightFactor * 0.85);
          vec3 midCol = mix(uWaterMid, uWaterNightMid, uNightFactor * 0.86);
          vec3 deepCol = mix(uWaterDeep, uWaterNightDeep, uNightFactor * 0.88);
          shallowCol = mix(shallowCol, midCol * 1.04, uRainFactor * 0.38);

          vec3 baseCol = mix(shallowCol, midCol, smoothstep(0.04, 0.36, depth));
          baseCol = mix(baseCol, deepCol, smoothstep(0.34, 0.86, depth));

          // Crisp flat-shaded triangle normal via screen-space derivatives
          vec3 dPosX = dFdx(vWaterWorldPos);
          vec3 dPosY = dFdy(vWaterWorldPos);
          vec3 flatN = normalize(cross(dPosY, dPosX));
          if (flatN.y < 0.0) flatN = -flatN;
          vec3 N = normalize(mix(vec3(0.0, 1.0, 0.0), flatN, 1.35));

          vec3 V = normalize(cameraPosition - vWaterWorldPos);
          vec3 L = normalize(uSunDir);

          // Crisp faceted diffuse lighting so water triangles pop cleanly like sculpted low-poly waves
          float sunFacet = max(dot(N, L), 0.0);
          baseCol *= 0.84 + sunFacet * 0.38;

          // Subtle shallow sunlit tint
          float t = uTime * (1.0 - uReducedMotion);
          float caustic = smoothstep(0.55, 0.98, abs(sin(vWaterWorldPos.x * 1.65 + t * 0.8) * cos(vWaterWorldPos.z * 1.75 - t * 0.95)));
          baseCol += vec3(0.10, 0.22, 0.28) * caustic * (1.0 - smoothstep(0.05, 0.42, depth)) * (1.0 - uNightFactor * 0.78);

          // Fresnel sky reflection tint
          float fresnel = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 2.8);
          vec3 col = mix(baseCol, uSkyColor * 0.96, clamp(fresnel * 0.56, 0.0, 0.62));

          // Crisp clean shoreline foam band
          float shoreBand = (1.0 - smoothstep(0.01, 0.20, depth)) * inside;
          float foamRipple = sin(depth * 34.0 - t * 2.1 + sin(vWaterWorldPos.x * 1.8 + vWaterWorldPos.z * 1.7) * 1.4);
          float foamEdge = smoothstep(0.0, 0.07, depth) * shoreBand;
          float foam = clamp(shoreBand * 0.42 + smoothstep(0.28, 0.88, foamRipple) * foamEdge * 0.62, 0.0, 0.86);
          vec3 foamCol = mix(uWaterFoam, uWaterNightFoam, uNightFactor * 0.65);
          col = mix(col, foamCol, foam);

          // Crisp faceted specular sun sparkles
          vec3 H = normalize(L + V);
          float spec = pow(max(dot(N, H), 0.0), 72.0) * (1.0 - uNightFactor * 0.72) * (1.0 - uRainFactor * 0.75);
          col += uSunColor * spec * 1.15;

          float alpha = clamp(mix(0.82, 0.95, smoothstep(0.04, 0.72, depth)) + foam * 0.12 + fresnel * 0.08, 0.8, 0.98);
          gl_FragColor = vec4(col, alpha);
          #include <fog_fragment>
        }
      `,
      transparent: true,
      depthWrite: false,
      fog: true,
    });
    this.waterMesh = new THREE.Mesh(this.waterGeo, this.waterMat);
    this.waterMesh.position.y = WATER_LEVEL;
    this.waterMesh.renderOrder = 1;
    this.group.add(this.waterMesh);
    this.disposables.push(this.waterDepthTex, this.waterGeo, this.waterMat);

    // Invisible water raycast fallback plane
    const rayGeo = new THREE.PlaneGeometry(GRID_SIZE * CELL_SIZE + 8, GRID_SIZE * CELL_SIZE + 8);
    rayGeo.rotateX(-Math.PI / 2);
    const rayMat = new THREE.MeshBasicMaterial({ visible: false });
    this.waterRaycastPlane = new THREE.Mesh(rayGeo, rayMat);
    this.waterRaycastPlane.position.y = WATER_LEVEL;
    this.group.add(this.waterRaycastPlane);
    this.disposables.push(rayGeo, rayMat);

    // Instanced sculpted faceted low-poly Trees
    const trunkGeo = buildTreeTrunkGeometry();
    const trunkMat = new THREE.MeshStandardMaterial({
      color: PALETTE.treeBark,
      vertexColors: true,
      roughness: 0.88,
      flatShading: true,
    });
    this.trunkMesh = new THREE.InstancedMesh(trunkGeo, trunkMat, MAX_TREES);
    this.trunkMesh.castShadow = true;
    this.trunkMesh.receiveShadow = true;
    this.trunkMesh.frustumCulled = false;
    this.trunkMesh.count = 0;

    const pineGeo = buildPineFoliageGeometry();
    const foliageMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.74,
      metalness: 0.02,
      flatShading: true,
    });
    foliageMat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.windUniforms);
      shader.vertexShader =
        'uniform float uTreeTime;\nuniform float uWindStrength;\nuniform float uReducedMotion;\n' +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
           float tmSwayAllow = 1.0 - uReducedMotion;
           float tmTopW = max(0.0, transformed.y - 0.25);
           vec3 tmAnchor = vec3(0.0);
           #ifdef USE_INSTANCING
             tmAnchor = instanceMatrix[3].xyz;
           #endif
           float tmGust = sin(uTreeTime * 1.45 + tmAnchor.x * 0.55 + tmAnchor.z * 0.42);
           float tmCrossGust = cos(uTreeTime * 1.12 + tmAnchor.z * 0.58 - tmAnchor.x * 0.31);
           transformed.x += tmGust * 0.042 * tmTopW * uWindStrength * tmSwayAllow;
           transformed.z += tmCrossGust * 0.034 * tmTopW * uWindStrength * tmSwayAllow;`
        );
    };
    this.pineMesh = new THREE.InstancedMesh(pineGeo, foliageMat, MAX_TREES);
    this.pineMesh.castShadow = true;
    this.pineMesh.receiveShadow = true;
    this.pineMesh.frustumCulled = false;
    this.pineMesh.count = 0;

    const broadGeo = buildBroadleafFoliageGeometry();
    this.broadMesh = new THREE.InstancedMesh(broadGeo, foliageMat, MAX_TREES);
    this.broadMesh.castShadow = true;
    this.broadMesh.receiveShadow = true;
    this.broadMesh.frustumCulled = false;
    this.broadMesh.count = 0;

    // Soft contact/blob shadows under trees
    const shadowCanvas = document.createElement('canvas');
    shadowCanvas.width = 64;
    shadowCanvas.height = 64;
    const sCtx = shadowCanvas.getContext('2d')!;
    const sGrad = sCtx.createRadialGradient(32, 32, 4, 32, 32, 30);
    sGrad.addColorStop(0, 'rgba(10, 18, 28, 0.44)');
    sGrad.addColorStop(0.65, 'rgba(10, 18, 28, 0.18)');
    sGrad.addColorStop(1, 'rgba(10, 18, 28, 0)');
    sCtx.fillStyle = sGrad;
    sCtx.fillRect(0, 0, 64, 64);
    const treeShadowTex = new THREE.CanvasTexture(shadowCanvas);
    treeShadowTex.needsUpdate = true;
    const treeShadowGeo = new THREE.PlaneGeometry(0.74, 0.74);
    treeShadowGeo.rotateX(-Math.PI / 2);
    const treeShadowMat = new THREE.MeshBasicMaterial({
      map: treeShadowTex,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    this.treeShadowMesh = new THREE.InstancedMesh(treeShadowGeo, treeShadowMat, MAX_TREES);
    this.treeShadowMesh.frustumCulled = false;
    this.treeShadowMesh.renderOrder = 1;
    this.treeShadowMesh.count = 0;

    // Near-camera instanced grass tufts & wildflowers (cull-updated around camera target)
    const grassGeo = buildGrassTuftGeometry();
    const flowerGeo = buildFlowerClusterGeometry();
    const floraMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.82,
      flatShading: false,
      side: THREE.DoubleSide,
    });
    floraMat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.windUniforms);
      shader.vertexShader =
        'uniform float uTreeTime;\nuniform float uWindStrength;\nuniform float uReducedMotion;\n' +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
           float tmFloraSway = 1.0 - uReducedMotion;
           float tmTipW = clamp(transformed.y * 5.0, 0.0, 1.0);
           vec3 tmFPos = vec3(0.0);
           #ifdef USE_INSTANCING
             tmFPos = instanceMatrix[3].xyz;
           #endif
           transformed.x += sin(uTreeTime * 2.1 + tmFPos.x * 1.3 + tmFPos.z * 0.9) * 0.032 * tmTipW * uWindStrength * tmFloraSway;`
        );
    };

    this.nearGrassMesh = new THREE.InstancedMesh(grassGeo, floraMat, MAX_NEAR_GRASS);
    this.nearGrassMesh.frustumCulled = false;
    this.nearGrassMesh.count = 0;

    this.nearFlowerMesh = new THREE.InstancedMesh(flowerGeo, floraMat, MAX_NEAR_FLOWERS);
    this.nearFlowerMesh.frustumCulled = false;
    this.nearFlowerMesh.count = 0;

    this.group.add(
      this.treeShadowMesh,
      this.trunkMesh,
      this.pineMesh,
      this.broadMesh,
      this.nearGrassMesh,
      this.nearFlowerMesh
    );
    this.disposables.push(
      trunkGeo,
      trunkMat,
      pineGeo,
      broadGeo,
      foliageMat,
      treeShadowTex,
      treeShadowGeo,
      treeShadowMat,
      grassGeo,
      flowerGeo,
      floraMat
    );
  }

  private updateWaterDepthTexture(heights: Float32Array): void {
    for (let i = 0; i < TOTAL_CELLS; i++) {
      const depth = Math.max(0, Math.min(1, (WATER_LEVEL + 0.05 - heights[i]) / 2.2));
      const byteVal = Math.round(depth * 255);
      const p = i * 4;
      this.waterDepthBytes[p] = byteVal;
      this.waterDepthBytes[p + 1] = byteVal;
      this.waterDepthBytes[p + 2] = byteVal;
      this.waterDepthBytes[p + 3] = 255;
    }
    this.waterDepthTex.needsUpdate = true;
  }

  public rebuildDirtyChunks(chunkIndices: Set<number>, terrain: TerrainState): void {
    const half = (GRID_SIZE - 1) / 2;
    const halfCell = CELL_SIZE * 0.5;
    const heights = terrain.heights;

    const vertsPerRow = CHUNK_SIZE + 1;

    for (const cIdx of chunkIndices) {
      const mesh = this.chunkMeshes[cIdx];
      if (!mesh) continue;
      const cx = cIdx % CHUNKS_PER_AXIS;
      const cz = Math.floor(cIdx / CHUNKS_PER_AXIS);
      const startX = cx * CHUNK_SIZE;
      const startZ = cz * CHUNK_SIZE;

      const posAttr = mesh.geometry.attributes.position as THREE.BufferAttribute;
      const normAttr = mesh.geometry.attributes.normal as THREE.BufferAttribute;
      const colAttr = mesh.geometry.attributes.color as THREE.BufferAttribute;
      const posArr = posAttr.array as Float32Array;
      const normArr = normAttr.array as Float32Array;
      const colArr = colAttr.array as Float32Array;

      let vOffset = 0;
      for (let lz = 0; lz <= CHUNK_SIZE; lz++) {
        for (let lx = 0; lx <= CHUNK_SIZE; lx++) {
          const vx = startX + lx;
          const vz = startZ + lz;
          const wx = (vx - half) * CELL_SIZE - halfCell;
          const wz = (vz - half) * CELL_SIZE - halfCell;
          const h = getCornerHeight(heights, vx, vz);
          const slope = getCornerSlope(heights, vx, vz);
          const [nx, ny, nz] = getCornerNormal(heights, vx, vz);

          // Smooth biome blend across heights & slopes (grass -> lighter hilltops -> forest greens -> tan cliffs / alpine -> snow peaks)
          const noiseMix = 0.5 + 0.5 * Math.sin(vx * 0.37 + vz * 0.29);
          _color.copy(_cGrassB).lerp(_cGrassA, noiseMix * 0.55);
          if (h > 1.1) {
            const hillT = Math.max(0, Math.min(1, (h - 1.1) * 0.45));
            _color.lerp(_cHill, hillT * 0.78);
          }
          if (h > 2.2 && slope < SLOPE_LIMIT * 0.75) {
            const crestT = Math.max(0, Math.min(1, (h - 2.2) / 1.8)) * (1 - Math.min(1, slope / SLOPE_LIMIT));
            _color.lerp(_cGrassA, crestT * 0.48);
          }
          if (vx >= 0 && vx < GRID_SIZE && vz >= 0 && vz < GRID_SIZE && terrain.treeGrid[cellIndex(vx, vz)] === 1) {
            _color.lerp(_cForest, 0.42);
          }
          if (h > 3.6) {
            const alpineT = Math.max(0, Math.min(1, (h - 3.6) / 2.2));
            _color.lerp(_cAlpineRock, alpineT * 0.9);
          }
          if (slope > SLOPE_LIMIT * 0.62) {
            const rockT = Math.max(0, Math.min(1, (slope - SLOPE_LIMIT * 0.62) / (SLOPE_LIMIT * 0.75)));
            _color.lerp(h > 3.2 ? _cAlpineRock : _cRock, rockT);
          }
          if (h > 5.8) {
            const ridgeFlatness = Math.max(0.12, Math.min(1, 1.35 - slope * 0.95));
            const snowT = Math.max(0, Math.min(1, (h - 5.8) / 2.1)) * ridgeFlatness;
            _color.lerp(_cSnow, snowT);
          }
          if (h <= WATER_LEVEL + 0.26) {
            const sandT = Math.max(0, Math.min(1, (WATER_LEVEL + 0.26 - h) / 0.22));
            _color.lerp(_cSand, sandT);
          }
          if (h <= WATER_LEVEL + 0.04) {
            const bedT = Math.max(0, Math.min(1, (WATER_LEVEL + 0.04 - h) / 0.32));
            _color.lerp(_cBed, bedT);
          }

          const base = vOffset * 3;
          posArr[base] = wx;
          posArr[base + 1] = h;
          posArr[base + 2] = wz;
          normArr[base] = nx;
          normArr[base + 1] = ny;
          normArr[base + 2] = nz;
          colArr[base] = _color.r;
          colArr[base + 1] = _color.g;
          colArr[base + 2] = _color.b;
          vOffset++;
        }
      }

      void vertsPerRow;
      posAttr.needsUpdate = true;
      normAttr.needsUpdate = true;
      colAttr.needsUpdate = true;
      mesh.geometry.computeBoundingSphere();
      mesh.geometry.computeBoundingBox();
      if (mesh.geometry.boundingBox && this.chunkBoxes[cIdx]) {
        this.chunkBoxes[cIdx].copy(mesh.geometry.boundingBox);
      }
    }

    this.updateWaterDepthTexture(terrain.heights);
    this.floraDirty = true;
  }

  public raycastTerrain(raycaster: THREE.Raycaster): THREE.Vector3 | null {
    const hits = this._rayHits;
    hits.length = 0;
    const origin = raycaster.ray.origin;
    for (let i = 0; i < this.chunkBoxes.length; i++) {
      const box = this.chunkBoxes[i];
      if (!box.isEmpty() && raycaster.ray.intersectBox(box, this._rayHitPt)) {
        hits.push({ idx: i, distSq: origin.distanceToSquared(this._rayHitPt) });
      }
    }
    if (hits.length > 1) {
      hits.sort((a, b) => a.distSq - b.distSq);
    }
    let bestPoint: THREE.Vector3 | null = null;
    let bestDist = Infinity;
    for (let i = 0; i < hits.length; i++) {
      const res = raycaster.intersectObject(this.chunkMeshes[hits[i].idx], false);
      if (res.length > 0 && res[0].distance < bestDist) {
        bestDist = res[0].distance;
        bestPoint = res[0].point;
        // Since chunks are tested nearest-box-first, stop once subsequent boxes start farther than best hit
        if (i + 1 < hits.length && hits[i + 1].distSq > bestDist * bestDist) {
          break;
        }
      }
    }
    if (bestPoint) return bestPoint;
    return raycaster.intersectObject(this.waterRaycastPlane, false)[0]?.point ?? null;
  }

  public syncTrees(terrain: TerrainState): void {
    const count = Math.min(MAX_TREES, terrain.trees.length);
    this.trunkMesh.count = count;
    this.trunkMesh.visible = count > 0;
    this.treeShadowMesh.count = count;
    this.treeShadowMesh.visible = count > 0;

    let pineIdx = 0;
    let broadIdx = 0;

    for (let i = 0; i < count; i++) {
      const t = terrain.trees[i];
      const { x, z } = cellToWorld(t.gx, t.gz);
      const y = getCellHeight(terrain.heights, t.gx, t.gz);

      _dummy.position.set(x + t.offsetX, y - 0.02, z + t.offsetZ);
      _dummy.rotation.set(0, t.yaw, 0);
      _dummy.scale.setScalar(t.scale);
      _dummy.updateMatrix();
      this.trunkMesh.setMatrixAt(i, _dummy.matrix);

      _dummy.position.set(x + t.offsetX, y + 0.015, z + t.offsetZ);
      _dummy.rotation.set(0, 0, 0);
      _dummy.scale.setScalar(t.scale);
      _dummy.updateMatrix();
      this.treeShadowMesh.setMatrixAt(i, _dummy.matrix);

      if (t.species === 'pine') {
        this.pineMesh.setMatrixAt(pineIdx, _dummy.matrix);
        _color.copy(_cPineA).lerp(_cPineB, t.tint);
        this.pineMesh.setColorAt(pineIdx, _color);
        pineIdx++;
      } else {
        this.broadMesh.setMatrixAt(broadIdx, _dummy.matrix);
        _color.copy(_cBroadA).lerp(_cBroadB, t.tint);
        this.broadMesh.setColorAt(broadIdx, _color);
        broadIdx++;
      }
    }

    this.pineMesh.count = pineIdx;
    this.pineMesh.visible = pineIdx > 0;
    this.broadMesh.count = broadIdx;
    this.broadMesh.visible = broadIdx > 0;
    if (count > 0) {
      this.trunkMesh.instanceMatrix.needsUpdate = true;
      this.treeShadowMesh.instanceMatrix.needsUpdate = true;
    }
    if (pineIdx > 0) {
      this.pineMesh.instanceMatrix.needsUpdate = true;
      if (this.pineMesh.instanceColor) this.pineMesh.instanceColor.needsUpdate = true;
    }
    if (broadIdx > 0) {
      this.broadMesh.instanceMatrix.needsUpdate = true;
      if (this.broadMesh.instanceColor) this.broadMesh.instanceColor.needsUpdate = true;
    }
    this.floraDirty = true;
  }

  public updateNearCameraFlora(
    targetX: number,
    targetZ: number,
    terrain: TerrainState,
    roads: Uint8Array,
    zones: Uint8Array,
    enabled: boolean
  ): void {
    if (!enabled) {
      this.nearGrassMesh.visible = false;
      this.nearFlowerMesh.visible = false;
      return;
    }

    const moved =
      Number.isNaN(this.lastFloraTargetX) ||
      Math.hypot(targetX - this.lastFloraTargetX, targetZ - this.lastFloraTargetZ) > 1.45;
    if (!moved && !this.floraDirty) {
      this.nearGrassMesh.visible = this.nearGrassMesh.count > 0;
      this.nearFlowerMesh.visible = this.nearFlowerMesh.count > 0;
      return;
    }

    this.lastFloraTargetX = targetX;
    this.lastFloraTargetZ = targetZ;
    this.floraDirty = false;

    const center = worldToCell(targetX, targetZ);
    const minGx = Math.max(0, center.gx - NEAR_FLORA_RADIUS);
    const maxGx = Math.min(GRID_SIZE - 1, center.gx + NEAR_FLORA_RADIUS);
    const minGz = Math.max(0, center.gz - NEAR_FLORA_RADIUS);
    const maxGz = Math.min(GRID_SIZE - 1, center.gz + NEAR_FLORA_RADIUS);

    const flowerPalette = PALETTE.flowers;

    let gCount = 0;
    let fCount = 0;

    for (let gz = minGz; gz <= maxGz; gz++) {
      for (let gx = minGx; gx <= maxGx; gx++) {
        if ((gx - center.gx) * (gx - center.gx) + (gz - center.gz) * (gz - center.gz) > NEAR_FLORA_RADIUS * NEAR_FLORA_RADIUS) {
          continue;
        }
        const idx = cellIndex(gx, gz);
        if (roads[idx] !== 0 || zones[idx] !== 0) continue;
        const h = terrain.heights[idx];
        if (h <= WATER_LEVEL + 0.19) continue;
        if (getCellSlope(terrain.heights, gx, gz) > SLOPE_LIMIT) continue;

        const hash = hash2D(gx, gz, 90731);
        const { x, z } = cellToWorld(gx, gz);

        if (hash > 0.28 && gCount < MAX_NEAR_GRASS) {
          const tufts = hash > 0.72 ? 2 : 1;
          for (let k = 0; k < tufts && gCount < MAX_NEAR_GRASS; k++) {
            const subH = hash2D(gx * 3 + k, gz * 5 + 7, 1291);
            const ox = (subH - 0.5) * 0.68;
            const oz = (hash2D(gx * 7 + 1, gz * 3 + k, 4919) - 0.5) * 0.68;
            _dummy.position.set(x + ox, h - 0.01, z + oz);
            _dummy.rotation.set(0, subH * Math.PI * 2, 0);
            _dummy.scale.setScalar(0.85 + subH * 0.55);
            _dummy.updateMatrix();
            this.nearGrassMesh.setMatrixAt(gCount, _dummy.matrix);
            _color.copy(_cNearGrassA).lerp(_cNearGrassB, subH);
            this.nearGrassMesh.setColorAt(gCount, _color);
            gCount++;
          }
        }

        if (hash > 0.64 && fCount < MAX_NEAR_FLOWERS) {
          const subF = hash2D(gx * 11, gz * 13, 8821);
          const ox = (subF - 0.5) * 0.62;
          const oz = (hash2D(gx * 5, gz * 17, 3313) - 0.5) * 0.62;
          _dummy.position.set(x + ox, h - 0.01, z + oz);
          _dummy.rotation.set(0, subF * Math.PI * 2, 0);
          _dummy.scale.setScalar(0.85 + subF * 0.5);
          _dummy.updateMatrix();
          this.nearFlowerMesh.setMatrixAt(fCount, _dummy.matrix);
          _color.setHex(flowerPalette[Math.floor(subF * flowerPalette.length) % flowerPalette.length]);
          this.nearFlowerMesh.setColorAt(fCount, _color);
          fCount++;
        }
      }
    }

    this.nearGrassMesh.count = gCount;
    this.nearGrassMesh.visible = gCount > 0;
    if (gCount > 0) {
      this.nearGrassMesh.instanceMatrix.needsUpdate = true;
      if (this.nearGrassMesh.instanceColor) this.nearGrassMesh.instanceColor.needsUpdate = true;
    }

    this.nearFlowerMesh.count = fCount;
    this.nearFlowerMesh.visible = fCount > 0;
    if (fCount > 0) {
      this.nearFlowerMesh.instanceMatrix.needsUpdate = true;
      if (this.nearFlowerMesh.instanceColor) this.nearFlowerMesh.instanceColor.needsUpdate = true;
    }
  }

  public markFloraDirty(): void {
    this.floraDirty = true;
  }

  public updatePaintLayer(
    terrain: TerrainState,
    roads: Uint8Array,
    zones: Uint8Array
  ): void {
    const heights = terrain.heights;
    for (let gz = 0; gz < GRID_SIZE; gz++) {
      for (let gx = 0; gx < GRID_SIZE; gx++) {
        const idx = cellIndex(gx, gz);
        const h = heights[idx];
        const slope = getCellSlope(heights, gx, gz);

        // Deterministic meadow noise patch
        const meadowNoise =
          Math.sin(gx * 0.31 + gz * 0.23) * 0.5 + Math.cos(gx * 0.17 - gz * 0.29) * 0.5;
        const grassW = 180;
        let meadowW = meadowNoise > 0.15 && h > WATER_LEVEL + 0.22 && slope < SLOPE_LIMIT * 0.7 ? 175 : 35;
        const sandW = h <= WATER_LEVEL + 0.2 ? 235 : 0;
        let dirtW = 0;

        if (roads[idx] !== 0 || zones[idx] !== 0) {
          dirtW = 140;
          meadowW = 15;
        } else {
          // Slight dirt shoulder next to roads
          const hasNearRoad =
            (gx > 0 && roads[cellIndex(gx - 1, gz)] !== 0) ||
            (gx + 1 < GRID_SIZE && roads[cellIndex(gx + 1, gz)] !== 0) ||
            (gz > 0 && roads[cellIndex(gx, gz - 1)] !== 0) ||
            (gz + 1 < GRID_SIZE && roads[cellIndex(gx, gz + 1)] !== 0);
          if (hasNearRoad && h > WATER_LEVEL + 0.15) {
            dirtW = 95;
          }
        }

        const p = idx * 4;
        this.paintData[p] = grassW;
        this.paintData[p + 1] = meadowW;
        this.paintData[p + 2] = sandW;
        this.paintData[p + 3] = dirtW;
      }
    }
    this.paintMap.needsUpdate = true;
    this.floraDirty = true;
  }

  public applyAssetTextures(assets: AssetManager): void {
    const cfg = assets.getQualityConfig();
    const grass = assets.getTexture('ground-grass');
    const meadow = assets.getTexture('ground-meadow-flowers');
    const sand = assets.getTexture('ground-sand');
    const dirt = assets.getTexture('ground-dirt');
    const rock = assets.getTexture('ground-rock-cliff');
    const grassBump = assets.getTexture('ground-grass-bump');
    const rockBump = assets.getTexture('ground-rock-cliff-bump');

    const anyColorLoaded = Boolean(grass || meadow || sand || dirt || rock);

    this.terrainUniforms.uGrassMap.value = grass ?? this.defaultWhiteTex;
    this.terrainUniforms.uMeadowMap.value = meadow ?? grass ?? this.defaultWhiteTex;
    this.terrainUniforms.uSandMap.value = sand ?? grass ?? this.defaultWhiteTex;
    this.terrainUniforms.uDirtMap.value = dirt ?? grass ?? this.defaultWhiteTex;
    this.terrainUniforms.uRockMap.value = rock ?? dirt ?? this.defaultWhiteTex;
    this.terrainUniforms.uGrassBump.value = grassBump ?? this.defaultBumpTex;
    this.terrainUniforms.uRockBump.value = rockBump ?? grassBump ?? this.defaultBumpTex;

    this.terrainUniforms.uTileScales.value.set(
      assets.getTileScale('ground-grass', 4),
      assets.getTileScale('ground-meadow-flowers', 4),
      assets.getTileScale('ground-sand', 4),
      assets.getTileScale('ground-rock-cliff', 4)
    );
    this.terrainUniforms.uDirtScale.value = assets.getTileScale('ground-dirt', 4);
    this.terrainUniforms.uTexStrength.value = cfg.enabled && anyColorLoaded ? 0.14 : 0.0;
    this.terrainUniforms.uBumpStrength.value = 0.0;
  }

  public update(
    elapsedSec: number,
    reducedMotion: boolean,
    atmosphere?: {
      skyColor: THREE.Color;
      sunDir: THREE.Vector3;
      sunColor: THREE.Color;
      nightFactor: number;
      rainFactor: number;
    }
  ): void {
    const redVal = reducedMotion ? 1.0 : 0.0;
    this.waterMat.uniforms.uTime.value = elapsedSec;
    this.waterMat.uniforms.uReducedMotion.value = redVal;
    this.windUniforms.uTreeTime.value = elapsedSec;
    this.windUniforms.uReducedMotion.value = redVal;

    if (atmosphere) {
      this.waterMat.uniforms.uSkyColor.value.copy(atmosphere.skyColor);
      this.waterMat.uniforms.uSunDir.value.copy(atmosphere.sunDir);
      this.waterMat.uniforms.uSunColor.value.copy(atmosphere.sunColor);
      this.waterMat.uniforms.uNightFactor.value = atmosphere.nightFactor;
      this.waterMat.uniforms.uRainFactor.value = atmosphere.rainFactor;
      this.windUniforms.uWindStrength.value = 1.0 + atmosphere.rainFactor * 0.85;
    }
  }

  public dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }
}

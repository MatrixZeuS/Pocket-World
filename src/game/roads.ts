import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  BULLDOZE_ROAD_REFUND_RATE,
  CELL_SIZE,
  COST_AVENUE,
  COST_BRIDGE,
  COST_HIGHWAY,
  COST_STREET,
  GRID_SIZE,
  MAX_BRIDGE_LENGTH,
  PALETTE,
  SLOPE_LIMIT,
  TOTAL_CELLS,
  UPKEEP_AVENUE,
  UPKEEP_BRIDGE,
  UPKEEP_HIGHWAY,
  UPKEEP_STREET,
  WATER_LEVEL,
} from './constants';
import {
  TerrainState,
  cellIndex,
  cellToWorld,
  getBuildableSlope,
  getCellHeight,
  isValidCell,
  isWaterCell,
  removeTreesAtCells,
  softFlattenCell,
} from './terrain';

export type RoadKind =
  | 'none'
  | 'street'
  | 'avenue'
  | 'bridge_street'
  | 'bridge_avenue'
  | 'highway';
export type RoadToolMode = 'street' | 'avenue' | 'bridge' | 'highway';
export type RoadPathMode = 'straight' | 'l_shaped';

export const ROAD_NONE = 0;
export const ROAD_STREET = 1;
export const ROAD_AVENUE = 2;
export const ROAD_BRIDGE_STREET = 3;
export const ROAD_BRIDGE_AVENUE = 4;
export const ROAD_HIGHWAY = 5;

export function roadCodeToKind(code: number): RoadKind {
  switch (code) {
    case ROAD_STREET:
      return 'street';
    case ROAD_AVENUE:
      return 'avenue';
    case ROAD_BRIDGE_STREET:
      return 'bridge_street';
    case ROAD_BRIDGE_AVENUE:
      return 'bridge_avenue';
    case ROAD_HIGHWAY:
      return 'highway';
    default:
      return 'none';
  }
}

export function isBridgeCode(code: number): boolean {
  return code === ROAD_BRIDGE_STREET || code === ROAD_BRIDGE_AVENUE;
}

export function isAvenueCode(code: number): boolean {
  return code === ROAD_AVENUE || code === ROAD_BRIDGE_AVENUE;
}

export function isHighwayCode(code: number): boolean {
  return code === ROAD_HIGHWAY;
}

export function getRoadCodeCost(code: number): number {
  if (code === ROAD_STREET) return COST_STREET;
  if (code === ROAD_AVENUE) return COST_AVENUE;
  if (code === ROAD_HIGHWAY) return COST_HIGHWAY;
  if (code === ROAD_BRIDGE_STREET || code === ROAD_BRIDGE_AVENUE) return COST_BRIDGE;
  return 0;
}

export function computeRoadUpkeep(roads: Uint8Array): number {
  let sum = 0;
  for (let i = 0; i < roads.length; i++) {
    const code = roads[i];
    if (code === ROAD_STREET) sum += UPKEEP_STREET;
    else if (code === ROAD_AVENUE) sum += UPKEEP_AVENUE;
    else if (code === ROAD_BRIDGE_STREET || code === ROAD_BRIDGE_AVENUE) sum += UPKEEP_BRIDGE;
    else if (code === ROAD_HIGHWAY) sum += UPKEEP_HIGHWAY;
  }
  return Math.round(sum);
}

/**
 * Computes an L-shaped or staircase-straight 4-connected orthogonal grid path from start to end.
 */
export function computeRoadLineCells(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  pathMode: RoadPathMode = 'l_shaped'
): Array<{ gx: number; gz: number }> {
  if (!isValidCell(ax, az) || !isValidCell(bx, bz)) return [];
  const out: Array<{ gx: number; gz: number }> = [];
  const dx = bx - ax;
  const dz = bz - az;

  let cx = ax;
  let cz = az;
  out.push({ gx: cx, gz: cz });

  if (pathMode === 'straight' && dx !== 0 && dz !== 0) {
    const adx = Math.abs(dx);
    const adz = Math.abs(dz);
    const sx = dx > 0 ? 1 : -1;
    const sz = dz > 0 ? 1 : -1;
    let ix = 0;
    let iz = 0;
    while (ix < adx || iz < adz) {
      // Compare normalized progress along X vs Z to hug the straight line cleanly with 4-way steps
      const nextXRatio = ix < adx ? (ix + 0.5) / adx : Infinity;
      const nextZRatio = iz < adz ? (iz + 0.5) / adz : Infinity;
      if (nextXRatio <= nextZRatio) {
        cx += sx;
        ix++;
      } else {
        cz += sz;
        iz++;
      }
      out.push({ gx: cx, gz: cz });
    }
    return out;
  }

  const horizontalFirst = Math.abs(dx) >= Math.abs(dz);
  if (horizontalFirst) {
    const stepX = dx >= 0 ? 1 : -1;
    while (cx !== bx) {
      cx += stepX;
      out.push({ gx: cx, gz: cz });
    }
    const stepZ = dz >= 0 ? 1 : -1;
    while (cz !== bz) {
      cz += stepZ;
      out.push({ gx: cx, gz: cz });
    }
  } else {
    const stepZ = dz >= 0 ? 1 : -1;
    while (cz !== bz) {
      cz += stepZ;
      out.push({ gx: cx, gz: cz });
    }
    const stepX = dx >= 0 ? 1 : -1;
    while (cx !== bx) {
      cx += stepX;
      out.push({ gx: cx, gz: cz });
    }
  }

  return out;
}

export interface RoadPreviewCell {
  gx: number;
  gz: number;
  valid: boolean;
  cost: number;
  targetCode: number;
}

export interface RoadPlanResult {
  cells: RoadPreviewCell[];
  totalCost: number;
  allValid: boolean;
}

export function planRoadStroke(
  heights: Float32Array,
  roads: Uint8Array,
  zones: Uint8Array,
  pathCells: ReadonlyArray<{ gx: number; gz: number }>,
  mode: RoadToolMode,
  treasury: number,
  unlimitedMoney = false,
  upgradeOnly = false
): RoadPlanResult {
  const out: RoadPreviewCell[] = [];
  let totalCost = 0;

  const waterRunLen = new Array<number>(pathCells.length).fill(0);
  let i = 0;
  while (i < pathCells.length) {
    if (isWaterCell(heights, pathCells[i].gx, pathCells[i].gz)) {
      let j = i;
      while (j < pathCells.length && isWaterCell(heights, pathCells[j].gx, pathCells[j].gz)) {
        j++;
      }
      const run = j - i;
      for (let k = i; k < j; k++) waterRunLen[k] = run;
      i = j;
    } else {
      i++;
    }
  }

  let runningTreasury = treasury;

  for (let idx = 0; idx < pathCells.length; idx++) {
    const { gx, gz } = pathCells[idx];
    if (!isValidCell(gx, gz)) continue;
    const cIdx = cellIndex(gx, gz);
    const existing = roads[cIdx];
    const inWater = isWaterCell(heights, gx, gz);
    const slope = getBuildableSlope(heights, gx, gz);

    // Allow gently steeper shoreline transitions when entering/exiting a river bridge
    const prevInWater = idx > 0 && isWaterCell(heights, pathCells[idx - 1].gx, pathCells[idx - 1].gz);
    const nextInWater =
      idx + 1 < pathCells.length && isWaterCell(heights, pathCells[idx + 1].gx, pathCells[idx + 1].gz);
    const touchesWaterEdge =
      prevInWater ||
      nextInWater ||
      isWaterCell(heights, gx - 1, gz) ||
      isWaterCell(heights, gx + 1, gz) ||
      isWaterCell(heights, gx, gz - 1) ||
      isWaterCell(heights, gx, gz + 1);
    const effectiveSlopeLimit = touchesWaterEdge ? SLOPE_LIMIT * 1.95 : SLOPE_LIMIT;

    let valid = true;
    let targetCode = existing;
    let cost = 0;

    if (upgradeOnly && existing === ROAD_NONE) {
      valid = false;
      targetCode = ROAD_NONE;
      cost = 0;
    } else if (inWater) {
      if (waterRunLen[idx] > MAX_BRIDGE_LENGTH) {
        valid = false;
      } else {
        targetCode =
          mode === 'avenue' || mode === 'highway'
            ? ROAD_BRIDGE_AVENUE
            : ROAD_BRIDGE_STREET;
        if (existing === targetCode) {
          cost = 0;
        } else if (existing === ROAD_BRIDGE_STREET && targetCode === ROAD_BRIDGE_AVENUE) {
          cost = COST_AVENUE - COST_STREET;
        } else {
          cost = COST_BRIDGE;
        }
      }
    } else {
      if (slope > effectiveSlopeLimit) {
        valid = false;
      } else if (mode === 'bridge') {
        targetCode = existing === ROAD_NONE ? ROAD_STREET : existing;
        cost = existing === ROAD_NONE ? COST_STREET : 0;
      } else if (mode === 'street') {
        targetCode = ROAD_STREET;
        cost = existing === ROAD_NONE ? COST_STREET : 0;
      } else if (mode === 'avenue') {
        targetCode = ROAD_AVENUE;
        if (existing === ROAD_AVENUE || existing === ROAD_HIGHWAY) {
          targetCode = existing;
          cost = 0;
        } else if (existing === ROAD_STREET) {
          cost = COST_AVENUE - COST_STREET;
        } else {
          cost = COST_AVENUE;
        }
      } else {
        // Highway mode: upgrades Street or Avenue
        targetCode = ROAD_HIGHWAY;
        if (existing === ROAD_HIGHWAY) {
          cost = 0;
        } else if (existing === ROAD_AVENUE) {
          cost = COST_HIGHWAY - COST_AVENUE;
        } else if (existing === ROAD_STREET) {
          cost = COST_HIGHWAY - COST_STREET;
        } else {
          cost = COST_HIGHWAY;
        }
      }
    }

    if (zones[cIdx] !== 0 && !valid) {
      valid = false;
    }

    if (!unlimitedMoney && valid && cost > runningTreasury) {
      valid = false;
    }

    if (valid) {
      if (!unlimitedMoney) runningTreasury -= cost;
      totalCost += cost;
    }

    out.push({ gx, gz, valid, cost, targetCode });
  }

  return {
    cells: out,
    totalCost,
    allValid: out.length > 0 && out.every((c) => c.valid),
  };
}

export function applyRoadPlan(
  terrain: TerrainState,
  roads: Uint8Array,
  zones: Uint8Array,
  plan: RoadPlanResult
): {
  changed: boolean;
  spent: number;
  builtCells: Array<{ gx: number; gz: number }>;
} {
  const builtCells: Array<{ gx: number; gz: number }> = [];
  let spent = 0;
  let changed = false;

  for (let i = 0; i < plan.cells.length; i++) {
    const c = plan.cells[i];
    if (!c.valid) continue;
    const idx = cellIndex(c.gx, c.gz);
    if (roads[idx] !== c.targetCode) {
      roads[idx] = c.targetCode;
      zones[idx] = 0;
      spent += c.cost;
      changed = true;
    }
    builtCells.push({ gx: c.gx, gz: c.gz });
  }

  for (let i = 0; i < builtCells.length; i++) {
    const c = builtCells[i];
    if (isWaterCell(terrain.heights, c.gx, c.gz)) continue;
    const idx = cellIndex(c.gx, c.gz);
    if (softFlattenCell(terrain.heights, c.gx, c.gz, 0.65)) {
      changed = true;
    }
    // Gently raise riverbank bridge approach cells so cars glide smoothly onto the deck
    const touchesBridge =
      (isValidCell(c.gx - 1, c.gz) && isBridgeCode(roads[cellIndex(c.gx - 1, c.gz)])) ||
      (isValidCell(c.gx + 1, c.gz) && isBridgeCode(roads[cellIndex(c.gx + 1, c.gz)])) ||
      (isValidCell(c.gx, c.gz - 1) && isBridgeCode(roads[cellIndex(c.gx, c.gz - 1)])) ||
      (isValidCell(c.gx, c.gz + 1) && isBridgeCode(roads[cellIndex(c.gx, c.gz + 1)]));
    if (touchesBridge) {
      const curH = terrain.heights[idx];
      const targetBankH = WATER_LEVEL + 0.34;
      if (curH < targetBankH) {
        terrain.heights[idx] = curH + (targetBankH - curH) * 0.72;
        changed = true;
      }
    }
  }

  if (builtCells.length > 0) {
    removeTreesAtCells(terrain, builtCells);
  }

  return { changed, spent, builtCells };
}

export function bulldozeRoadCell(roads: Uint8Array, gx: number, gz: number): number {
  if (!isValidCell(gx, gz)) return 0;
  const idx = cellIndex(gx, gz);
  const code = roads[idx];
  if (code === ROAD_NONE) return 0;
  roads[idx] = ROAD_NONE;
  return Math.round(getRoadCodeCost(code) * BULLDOZE_ROAD_REFUND_RATE);
}

export function getRoadNeighborMask(roads: Uint8Array, gx: number, gz: number): number {
  let mask = 0;
  if (isValidCell(gx, gz - 1) && roads[cellIndex(gx, gz - 1)] !== ROAD_NONE) mask |= 1;
  if (isValidCell(gx + 1, gz) && roads[cellIndex(gx + 1, gz)] !== ROAD_NONE) mask |= 2;
  if (isValidCell(gx, gz + 1) && roads[cellIndex(gx, gz + 1)] !== ROAD_NONE) mask |= 4;
  if (isValidCell(gx - 1, gz) && roads[cellIndex(gx - 1, gz)] !== ROAD_NONE) mask |= 8;
  return mask;
}

export type RoadPieceShape = 'isolated' | 'deadend' | 'straight' | 'corner' | 'tee' | 'cross';

export function classifyRoadMask(mask: number): { shape: RoadPieceShape; rotY: number } {
  const n = (mask & 1) !== 0;
  const e = (mask & 2) !== 0;
  const s = (mask & 4) !== 0;
  const w = (mask & 8) !== 0;
  const count = (n ? 1 : 0) + (e ? 1 : 0) + (s ? 1 : 0) + (w ? 1 : 0);

  if (count === 0) return { shape: 'isolated', rotY: 0 };
  if (count === 1) {
    if (n) return { shape: 'deadend', rotY: 0 };
    if (e) return { shape: 'deadend', rotY: -Math.PI / 2 };
    if (s) return { shape: 'deadend', rotY: Math.PI };
    return { shape: 'deadend', rotY: Math.PI / 2 };
  }
  if (count === 2) {
    if (n && s) return { shape: 'straight', rotY: 0 };
    if (e && w) return { shape: 'straight', rotY: Math.PI / 2 };
    if (n && e) return { shape: 'corner', rotY: 0 };
    if (e && s) return { shape: 'corner', rotY: -Math.PI / 2 };
    if (s && w) return { shape: 'corner', rotY: Math.PI };
    return { shape: 'corner', rotY: Math.PI / 2 };
  }
  if (count === 3) {
    if (!w) return { shape: 'tee', rotY: 0 };
    if (!n) return { shape: 'tee', rotY: -Math.PI / 2 };
    if (!e) return { shape: 'tee', rotY: Math.PI };
    return { shape: 'tee', rotY: Math.PI / 2 };
  }
  return { shape: 'cross', rotY: 0 };
}

type DecalKind =
  | 'dashed'
  | 'edge'
  | 'crosswalk'
  | 'stopline'
  | 'median'
  | 'manhole'
  | 'arrow';

const DECAL_ASSET_IDS: Record<DecalKind, string> = {
  dashed: 'decal-dashed-center-line',
  edge: 'decal-solid-edge-line',
  crosswalk: 'decal-crosswalk',
  stopline: 'decal-stop-line',
  median: 'decal-avenue-median',
  manhole: 'decal-manhole',
  arrow: 'decal-arrow',
};

function createProceduralDecalTexture(kind: DecalKind): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const half = size / 2;

  if (kind === 'dashed') {
    ctx.fillStyle = '#e8c458';
    ctx.fillRect(half - 4, 8, 8, 34);
    ctx.fillRect(half - 4, 72, 8, 34);
  } else if (kind === 'edge') {
    ctx.fillStyle = 'rgba(244, 241, 234, 0.9)';
    ctx.fillRect(half - 4, 0, 8, size);
  } else if (kind === 'crosswalk') {
    ctx.fillStyle = 'rgba(248, 246, 240, 0.92)';
    for (let x = 22; x <= 94; x += 18) {
      ctx.fillRect(x, half - 18, 10, 36);
    }
  } else if (kind === 'stopline') {
    ctx.fillStyle = 'rgba(248, 246, 240, 0.94)';
    ctx.fillRect(22, half - 5, 84, 10);
  } else if (kind === 'median') {
    ctx.fillStyle = '#d4d0c5';
    ctx.fillRect(half - 10, 4, 20, size - 8);
    ctx.fillStyle = '#6da167';
    ctx.fillRect(half - 7, 10, 14, size - 20);
    ctx.fillStyle = '#48824e';
    ctx.beginPath();
    ctx.arc(half, 34, 6, 0, Math.PI * 2);
    ctx.arc(half, 94, 6, 0, Math.PI * 2);
    ctx.fill();
  } else if (kind === 'manhole') {
    ctx.fillStyle = '#6b7280';
    ctx.beginPath();
    ctx.arc(half, half, 26, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#9ca3af';
    ctx.lineWidth = 4;
    ctx.stroke();
  } else if (kind === 'arrow') {
    ctx.fillStyle = 'rgba(248, 246, 240, 0.92)';
    ctx.beginPath();
    ctx.moveTo(half, 18);
    ctx.lineTo(half + 24, 52);
    ctx.lineTo(half + 9, 52);
    ctx.lineTo(half + 9, 108);
    ctx.lineTo(half - 9, 108);
    ctx.lineTo(half - 9, 52);
    ctx.lineTo(half - 24, 52);
    ctx.closePath();
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function drawTiledTexSample(
  ctx: CanvasRenderingContext2D,
  tex: THREE.Texture | null,
  fallbackColor: string,
  size: number,
  tintAlpha = 0.85
): void {
  ctx.fillStyle = fallbackColor;
  ctx.fillRect(0, 0, size, size);
  const img = tex?.image as CanvasImageSource | undefined;
  if (!img) return;
  ctx.save();
  ctx.globalAlpha = tintAlpha;
  ctx.drawImage(img, 0, 0, size, size);
  ctx.restore();
}

function paintRoadPieceCanvas(
  canvas: HTMLCanvasElement,
  shape: RoadPieceShape,
  tier: 'street' | 'avenue' | 'highway',
  options: {
    asphaltTex: THREE.Texture | null;
    sidewalkTex: THREE.Texture | null;
    bakeProceduralMarkings: boolean;
  }
): void {
  const size = canvas.width;
  const ctx = canvas.getContext('2d')!;
  const half = size / 2;
  const roadMargin =
    tier === 'highway'
      ? Math.round(size * 0.0625)
      : tier === 'avenue'
        ? Math.round(size * 0.11)
        : Math.round(size * 0.1875);

  // Sidewalk base with concrete expansion joints
  drawTiledTexSample(
    ctx,
    options.sidewalkTex,
    tier === 'highway' ? '#989fa6' : '#c9c5bc',
    size,
    0.85
  );

  // Subtle concrete paving grid lines on sidewalks
  ctx.strokeStyle = 'rgba(70, 78, 88, 0.14)';
  ctx.lineWidth = Math.max(1, size / 128);
  for (let g = 1; g < 4; g++) {
    const p = (size * g) / 4;
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, size);
    ctx.moveTo(0, p);
    ctx.lineTo(size, p);
    ctx.stroke();
  }

  // Clip road asphalt arms
  ctx.save();
  ctx.beginPath();
  ctx.rect(roadMargin, roadMargin, size - roadMargin * 2, size - roadMargin * 2);
  const armN = shape !== 'isolated';
  const armS = shape === 'straight' || shape === 'tee' || shape === 'cross';
  const armE = shape === 'corner' || shape === 'tee' || shape === 'cross';
  const armW = shape === 'cross';
  if (armN) ctx.rect(roadMargin, 0, size - roadMargin * 2, half);
  if (armS) ctx.rect(roadMargin, half, size - roadMargin * 2, half);
  if (armE) ctx.rect(half, roadMargin, half, size - roadMargin * 2);
  if (armW) ctx.rect(0, roadMargin, half, size - roadMargin * 2);
  ctx.clip();

  const roadColor =
    tier === 'highway' ? '#2a3038' : tier === 'avenue' ? '#363c44' : '#434952';
  drawTiledTexSample(ctx, options.asphaltTex, roadColor, size, 0.88);

  // Subtle shoulder wear gradient
  const shoulderGrad = ctx.createRadialGradient(half, half, size * 0.1, half, half, size * 0.72);
  shoulderGrad.addColorStop(0, 'rgba(255,255,255,0.03)');
  shoulderGrad.addColorStop(1, 'rgba(15,20,28,0.12)');
  ctx.fillStyle = shoulderGrad;
  ctx.fillRect(0, 0, size, size);
  ctx.restore();

  // Crisp curb bevel border along the road arms
  ctx.save();
  ctx.strokeStyle = 'rgba(235, 232, 224, 0.42)';
  ctx.lineWidth = Math.max(1.5, size * 0.015);
  const m0 = roadMargin;
  const m1 = size - roadMargin;
  ctx.beginPath();
  if (!armN) { ctx.moveTo(m0, m0); ctx.lineTo(m1, m0); }
  else { ctx.moveTo(m0, 0); ctx.lineTo(m0, m0); ctx.moveTo(m1, 0); ctx.lineTo(m1, m0); }
  if (!armS) { ctx.moveTo(m0, m1); ctx.lineTo(m1, m1); }
  else { ctx.moveTo(m0, m1); ctx.lineTo(m0, size); ctx.moveTo(m1, m1); ctx.lineTo(m1, size); }
  if (!armW) { ctx.moveTo(m0, m0); ctx.lineTo(m0, m1); }
  else { ctx.moveTo(0, m0); ctx.lineTo(m0, m0); ctx.moveTo(0, m1); ctx.lineTo(m0, m1); }
  if (!armE) { ctx.moveTo(m1, m0); ctx.lineTo(m1, m1); }
  else { ctx.moveTo(m1, m0); ctx.lineTo(size, m0); ctx.moveTo(m1, m1); ctx.lineTo(size, m1); }
  ctx.stroke();
  ctx.restore();

  if (!options.bakeProceduralMarkings) {
    return;
  }

  const s = size / 128;
  if (tier === 'highway') {
    ctx.fillStyle = '#d4d8dc';
    if (shape === 'straight') {
      ctx.fillRect(half - 4 * s, 0, 8 * s, size);
    } else if (shape === 'deadend') {
      ctx.fillRect(half - 4 * s, 0, 8 * s, half - 6 * s);
    }
    ctx.strokeStyle = '#eae8e1';
    ctx.lineWidth = 2 * s;
    ctx.setLineDash([10 * s, 8 * s]);
    if (armN) {
      ctx.beginPath();
      ctx.moveTo(half - 22 * s, 0);
      ctx.lineTo(half - 22 * s, half);
      ctx.moveTo(half + 22 * s, 0);
      ctx.lineTo(half + 22 * s, half);
      ctx.stroke();
    }
    if (armS) {
      ctx.beginPath();
      ctx.moveTo(half - 22 * s, half);
      ctx.lineTo(half - 22 * s, size);
      ctx.moveTo(half + 22 * s, half);
      ctx.lineTo(half + 22 * s, size);
      ctx.stroke();
    }
  } else if (tier === 'avenue') {
    ctx.fillStyle = '#6da167';
    if (shape === 'straight') {
      ctx.fillRect(half - 5 * s, 0, 10 * s, size);
    } else if (shape === 'deadend') {
      ctx.fillRect(half - 5 * s, 0, 10 * s, half - 8 * s);
    }
    ctx.strokeStyle = '#eae8e1';
    ctx.lineWidth = 2 * s;
    ctx.setLineDash([8 * s, 8 * s]);
    if (armN) {
      ctx.beginPath();
      ctx.moveTo(half - 18 * s, 0);
      ctx.lineTo(half - 18 * s, half);
      ctx.moveTo(half + 18 * s, 0);
      ctx.lineTo(half + 18 * s, half);
      ctx.stroke();
    }
    if (armS) {
      ctx.beginPath();
      ctx.moveTo(half - 18 * s, half);
      ctx.lineTo(half - 18 * s, size);
      ctx.moveTo(half + 18 * s, half);
      ctx.lineTo(half + 18 * s, size);
      ctx.stroke();
    }
  } else {
    ctx.strokeStyle = '#e6be53';
    ctx.lineWidth = 2.6 * s;
    ctx.setLineDash([10 * s, 10 * s]);
    ctx.beginPath();
    if (armN) {
      ctx.moveTo(half, 0);
      ctx.lineTo(half, half);
    }
    if (armS) {
      ctx.moveTo(half, half);
      ctx.lineTo(half, size);
    }
    if (armE) {
      ctx.moveTo(half, half);
      ctx.lineTo(size, half);
    }
    if (armW) {
      ctx.moveTo(0, half);
      ctx.lineTo(half, half);
    }
    ctx.stroke();
  }
}

const ROAD_SHAPES: readonly RoadPieceShape[] = [
  'isolated',
  'deadend',
  'straight',
  'corner',
  'tee',
  'cross',
];

function colorPropPart(geo: THREE.BufferGeometry, hex: number): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  g.computeVertexNormals();
  const count = g.attributes.position.count;
  const cols = new Float32Array(count * 3);
  const c = new THREE.Color(hex);
  for (let i = 0; i < count; i++) {
    cols[i * 3] = c.r;
    cols[i * 3 + 1] = c.g;
    cols[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  geo.dispose();
  return g;
}

function buildBenchGeometry(): THREE.BufferGeometry {
  const seat = new THREE.BoxGeometry(0.085, 0.018, 0.22);
  seat.translate(0, 0.055, 0);
  const back = new THREE.BoxGeometry(0.018, 0.056, 0.22);
  back.rotateZ(0.16);
  back.translate(-0.036, 0.088, 0);
  const armL = new THREE.BoxGeometry(0.08, 0.014, 0.016);
  armL.translate(-0.004, 0.08, -0.102);
  const armR = new THREE.BoxGeometry(0.08, 0.014, 0.016);
  armR.translate(-0.004, 0.08, 0.102);
  const legA = new THREE.CylinderGeometry(0.011, 0.013, 0.055, 8);
  legA.translate(0.02, 0.027, -0.085);
  const legB = new THREE.CylinderGeometry(0.011, 0.013, 0.055, 8);
  legB.translate(0.02, 0.027, 0.085);
  const legC = new THREE.CylinderGeometry(0.011, 0.013, 0.055, 8);
  legC.translate(-0.025, 0.027, -0.085);
  const legD = new THREE.CylinderGeometry(0.011, 0.013, 0.055, 8);
  legD.translate(-0.025, 0.027, 0.085);
  const parts = [
    colorPropPart(seat, 0xb87e4b),
    colorPropPart(back, 0xa86f3e),
    colorPropPart(armL, 0x38414a),
    colorPropPart(armR, 0x38414a),
    colorPropPart(legA, 0x333a42),
    colorPropPart(legB, 0x333a42),
    colorPropPart(legC, 0x333a42),
    colorPropPart(legD, 0x333a42),
  ];
  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  merged.computeBoundingSphere();
  return merged;
}

function buildHydrantGeometry(): THREE.BufferGeometry {
  const profile = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.04, 0.0),
    new THREE.Vector2(0.036, 0.018),
    new THREE.Vector2(0.028, 0.024),
    new THREE.Vector2(0.027, 0.095),
    new THREE.Vector2(0.034, 0.102),
    new THREE.Vector2(0.028, 0.112),
    new THREE.Vector2(0.018, 0.132),
    new THREE.Vector2(0.0, 0.138),
  ];
  const body = new THREE.LatheGeometry(profile, 12);
  const nozzle = new THREE.CylinderGeometry(0.012, 0.012, 0.078, 10);
  nozzle.rotateZ(Math.PI / 2);
  nozzle.translate(0, 0.082, 0);
  const parts = [
    colorPropPart(body, 0xd6453a),
    colorPropPart(nozzle, 0xcad3dc),
  ];
  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  merged.computeBoundingSphere();
  return merged;
}

function buildGooseneckLampPostGeometry(): THREE.BufferGeometry {
  const base = new THREE.CylinderGeometry(0.028, 0.042, 0.09, 10);
  base.translate(0, 0.045, 0);
  const curve = new THREE.QuadraticBezierCurve3(
    new THREE.Vector3(0, 0.08, 0),
    new THREE.Vector3(0, 0.56, 0),
    new THREE.Vector3(-0.14, 0.55, -0.14)
  );
  const pole = new THREE.TubeGeometry(curve, 14, 0.017, 8, false);
  const cap = new THREE.CylinderGeometry(0.042, 0.056, 0.024, 12);
  cap.translate(-0.14, 0.545, -0.14);
  const parts = [base, pole, cap];
  const merged = mergeGeometries(parts.map((g) => (g.index ? g.toNonIndexed() : g)), false);
  parts.forEach((p) => p.dispose());
  merged.computeVertexNormals();
  merged.computeBoundingSphere();
  return merged;
}

function buildBridgeDeckGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  const hw = CELL_SIZE * 0.5;
  shape.moveTo(-hw, -0.07);
  shape.lineTo(hw, -0.07);
  shape.lineTo(hw, 0.07);
  shape.lineTo(-hw, 0.07);
  shape.closePath();
  const deck = new THREE.ExtrudeGeometry(shape, {
    depth: CELL_SIZE * 0.96,
    bevelEnabled: true,
    bevelThickness: 0.02,
    bevelSize: 0.02,
    bevelSegments: 2,
  });
  deck.translate(0, 0, -CELL_SIZE * 0.48);
  deck.computeVertexNormals();
  deck.computeBoundingSphere();
  return deck;
}

function buildBridgePierGeometry(): THREE.BufferGeometry {
  const col = new THREE.CylinderGeometry(0.095, 0.135, 1.9, 12);
  col.translate(0, -0.95, 0);
  const cap = new THREE.BoxGeometry(0.26, 0.14, 0.92);
  cap.translate(0, -0.08, 0);
  const parts = [col, cap].map((g) => (g.index ? g.toNonIndexed() : g));
  const merged = mergeGeometries(parts, false);
  col.dispose();
  cap.dispose();
  merged.computeVertexNormals();
  merged.computeBoundingSphere();
  return merged;
}

function buildBridgePylonGeometry(): THREE.BufferGeometry {
  const towerL = new THREE.CylinderGeometry(0.032, 0.055, 0.72, 10);
  towerL.translate(0, 0.36, -0.46);
  const towerR = new THREE.CylinderGeometry(0.032, 0.055, 0.72, 10);
  towerR.translate(0, 0.36, 0.46);
  const crossBeam = new THREE.BoxGeometry(0.05, 0.05, 0.96);
  crossBeam.translate(0, 0.66, 0);
  const parts = [towerL, towerR, crossBeam].map((g) => (g.index ? g.toNonIndexed() : g));
  const merged = mergeGeometries(parts, false);
  towerL.dispose();
  towerR.dispose();
  crossBeam.dispose();
  merged.computeVertexNormals();
  merged.computeBoundingSphere();
  return merged;
}

const _dummy = new THREE.Object3D();
const _dashColor = new THREE.Color();

export class RoadRenderer {
  public readonly group: THREE.Group;
  private previewGroup: THREE.Group;
  private decalsGroup: THREE.Group;

  private tileGeo: THREE.BoxGeometry;
  private roadFoundationGeo: THREE.BoxGeometry;
  private bridgeDeckGeo: THREE.BufferGeometry;
  private bridgeRailGeo: THREE.BoxGeometry;
  private bridgePierGeo: THREE.BufferGeometry;
  private bridgePylonGeo: THREE.BufferGeometry;
  private bridgeAbutmentGeo: THREE.BoxGeometry;
  private lampPostGeo: THREE.BufferGeometry;
  private lampHeadGeo: THREE.SphereGeometry;
  private decalGeo: THREE.PlaneGeometry;

  private streetMats: Record<RoadPieceShape, THREE.MeshStandardMaterial>;
  private avenueMats: Record<RoadPieceShape, THREE.MeshStandardMaterial>;
  private highwayMats: Record<RoadPieceShape, THREE.MeshStandardMaterial>;
  private streetCanvases: Record<RoadPieceShape, HTMLCanvasElement>;
  private avenueCanvases: Record<RoadPieceShape, HTMLCanvasElement>;
  private highwayCanvases: Record<RoadPieceShape, HTMLCanvasElement>;

  private streetBatches: Record<RoadPieceShape, THREE.InstancedMesh>;
  private avenueBatches: Record<RoadPieceShape, THREE.InstancedMesh>;
  private highwayBatches: Record<RoadPieceShape, THREE.InstancedMesh>;

  private roadFoundationBatch: THREE.InstancedMesh;
  private bridgeDeckBatch: THREE.InstancedMesh;
  private bridgeRailBatch: THREE.InstancedMesh;
  private bridgePierBatch: THREE.InstancedMesh;
  private bridgePylonBatch: THREE.InstancedMesh;
  private bridgeAbutmentBatch: THREE.InstancedMesh;
  private lampPostBatch: THREE.InstancedMesh;
  private lampHeadBatch: THREE.InstancedMesh;
  private benchBatch: THREE.InstancedMesh;
  private hydrantBatch: THREE.InstancedMesh;
  private detailPropsEnabled = true;

  private decalMats: Record<DecalKind, THREE.MeshStandardMaterial>;
  private decalFallbackTex: Record<DecalKind, THREE.CanvasTexture>;
  private decalBatches: Record<DecalKind, THREE.InstancedMesh>;
  private decalsEnabled = true;
  private detailDecalsAllowed = true;
  private hasTexturePack = false;

  private roadFoundationMat: THREE.MeshStandardMaterial;
  private bridgeDeckMat: THREE.MeshStandardMaterial;
  private bridgeRailMat: THREE.MeshStandardMaterial;
  private lampPostMat: THREE.MeshStandardMaterial;
  private lampGlowMat: THREE.MeshStandardMaterial;

  private ghostValidMat: THREE.MeshBasicMaterial;
  private ghostInvalidMat: THREE.MeshBasicMaterial;
  private ghostGeo: THREE.BoxGeometry;
  private previewDashBatch: THREE.InstancedMesh;
  private previewPoints: Array<{ x: number; y: number; z: number; valid: boolean }> = [];

  private lastHeights: Float32Array | null = null;
  private lastRoads: Uint8Array | null = null;
  private disposables: Array<{ dispose: () => void }> = [];

  constructor(scene: THREE.Scene, maxAnisotropy: number) {
    this.group = new THREE.Group();
    scene.add(this.group);

    this.decalsGroup = new THREE.Group();
    this.previewGroup = new THREE.Group();
    this.group.add(this.decalsGroup, this.previewGroup);

    this.tileGeo = new THREE.BoxGeometry(CELL_SIZE, 0.08, CELL_SIZE);
    this.roadFoundationGeo = new THREE.BoxGeometry(CELL_SIZE * 1.005, 0.34, CELL_SIZE * 1.005);
    this.roadFoundationGeo.translate(0, -0.17, 0);
    this.bridgeDeckGeo = buildBridgeDeckGeometry();
    this.bridgeRailGeo = new THREE.BoxGeometry(CELL_SIZE * 0.98, 0.21, 0.055);
    this.bridgePierGeo = buildBridgePierGeometry();
    this.bridgePylonGeo = buildBridgePylonGeometry();
    this.bridgeAbutmentGeo = new THREE.BoxGeometry(CELL_SIZE * 0.98, 0.96, CELL_SIZE * 0.96);
    this.bridgeAbutmentGeo.translate(0, -0.52, 0);
    this.lampPostGeo = buildGooseneckLampPostGeometry();
    this.lampHeadGeo = new THREE.SphereGeometry(0.052, 12, 8);
    this.lampHeadGeo.scale(1.1, 0.68, 1.1);
    this.decalGeo = new THREE.PlaneGeometry(1, 1);
    this.decalGeo.rotateX(-Math.PI / 2);
    this.ghostGeo = new THREE.BoxGeometry(CELL_SIZE * 0.94, 0.12, CELL_SIZE * 0.94);

    this.streetMats = {} as Record<RoadPieceShape, THREE.MeshStandardMaterial>;
    this.avenueMats = {} as Record<RoadPieceShape, THREE.MeshStandardMaterial>;
    this.highwayMats = {} as Record<RoadPieceShape, THREE.MeshStandardMaterial>;
    this.streetCanvases = {} as Record<RoadPieceShape, HTMLCanvasElement>;
    this.avenueCanvases = {} as Record<RoadPieceShape, HTMLCanvasElement>;
    this.highwayCanvases = {} as Record<RoadPieceShape, HTMLCanvasElement>;
    this.streetBatches = {} as Record<RoadPieceShape, THREE.InstancedMesh>;
    this.avenueBatches = {} as Record<RoadPieceShape, THREE.InstancedMesh>;
    this.highwayBatches = {} as Record<RoadPieceShape, THREE.InstancedMesh>;

    for (const s of ROAD_SHAPES) {
      const makeBatch = (tier: 'street' | 'avenue' | 'highway') => {
        const canvas = document.createElement('canvas');
        canvas.width = 256;
        canvas.height = 256;
        paintRoadPieceCanvas(canvas, s, tier, {
          asphaltTex: null,
          sidewalkTex: null,
          bakeProceduralMarkings: true,
        });
        const tex = new THREE.CanvasTexture(canvas);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = Math.min(8, maxAnisotropy);
        tex.needsUpdate = true;

        const mat = new THREE.MeshStandardMaterial({
          map: tex,
          color: 0xffffff,
          roughness: 0.82,
          flatShading: false,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1,
        });

        const batch = new THREE.InstancedMesh(this.tileGeo, mat, TOTAL_CELLS);
        batch.receiveShadow = true;
        batch.frustumCulled = false;
        batch.count = 0;
        this.group.add(batch);
        this.disposables.push(tex, mat);
        return { canvas, mat, batch };
      };

      const st = makeBatch('street');
      this.streetCanvases[s] = st.canvas;
      this.streetMats[s] = st.mat;
      this.streetBatches[s] = st.batch;

      const av = makeBatch('avenue');
      this.avenueCanvases[s] = av.canvas;
      this.avenueMats[s] = av.mat;
      this.avenueBatches[s] = av.batch;

      const hw = makeBatch('highway');
      this.highwayCanvases[s] = hw.canvas;
      this.highwayMats[s] = hw.mat;
      this.highwayBatches[s] = hw.batch;
    }

    this.roadFoundationMat = new THREE.MeshStandardMaterial({
      color: 0x767a80,
      roughness: 0.9,
      metalness: 0.05,
      flatShading: false,
    });
    this.bridgeDeckMat = new THREE.MeshStandardMaterial({
      color: PALETTE.bridgeDeck,
      roughness: 0.82,
      metalness: 0.08,
      flatShading: false,
    });
    this.bridgeRailMat = new THREE.MeshStandardMaterial({
      color: PALETTE.bridgeRail,
      roughness: 0.56,
      metalness: 0.25,
      flatShading: false,
    });
    this.lampPostMat = new THREE.MeshStandardMaterial({
      color: 0x353c45,
      roughness: 0.42,
      metalness: 0.55,
      flatShading: false,
    });
    this.lampGlowMat = new THREE.MeshStandardMaterial({
      color: 0xfff3c4,
      emissive: PALETTE.lampGlow,
      emissiveIntensity: 0.15,
      roughness: 0.28,
    });

    this.roadFoundationBatch = new THREE.InstancedMesh(
      this.roadFoundationGeo,
      this.roadFoundationMat,
      TOTAL_CELLS
    );
    this.roadFoundationBatch.receiveShadow = true;
    this.roadFoundationBatch.frustumCulled = false;
    this.roadFoundationBatch.count = 0;

    this.bridgeDeckBatch = new THREE.InstancedMesh(this.bridgeDeckGeo, this.bridgeDeckMat, 1024);
    this.bridgeDeckBatch.castShadow = true;
    this.bridgeDeckBatch.receiveShadow = true;
    this.bridgeDeckBatch.frustumCulled = false;
    this.bridgeDeckBatch.count = 0;

    this.bridgeRailBatch = new THREE.InstancedMesh(this.bridgeRailGeo, this.bridgeRailMat, 2048);
    this.bridgeRailBatch.frustumCulled = false;
    this.bridgeRailBatch.count = 0;

    this.bridgePierBatch = new THREE.InstancedMesh(this.bridgePierGeo, this.bridgeDeckMat, 1024);
    this.bridgePierBatch.castShadow = true;
    this.bridgePierBatch.receiveShadow = true;
    this.bridgePierBatch.frustumCulled = false;
    this.bridgePierBatch.count = 0;

    this.bridgePylonBatch = new THREE.InstancedMesh(this.bridgePylonGeo, this.bridgeRailMat, 512);
    this.bridgePylonBatch.castShadow = true;
    this.bridgePylonBatch.frustumCulled = false;
    this.bridgePylonBatch.count = 0;

    this.bridgeAbutmentBatch = new THREE.InstancedMesh(
      this.bridgeAbutmentGeo,
      this.roadFoundationMat,
      512
    );
    this.bridgeAbutmentBatch.castShadow = true;
    this.bridgeAbutmentBatch.receiveShadow = true;
    this.bridgeAbutmentBatch.frustumCulled = false;
    this.bridgeAbutmentBatch.count = 0;

    this.lampPostBatch = new THREE.InstancedMesh(this.lampPostGeo, this.lampPostMat, TOTAL_CELLS);
    this.lampPostBatch.frustumCulled = false;
    this.lampPostBatch.count = 0;

    this.lampHeadBatch = new THREE.InstancedMesh(this.lampHeadGeo, this.lampGlowMat, TOTAL_CELLS);
    this.lampHeadBatch.frustumCulled = false;
    this.lampHeadBatch.count = 0;

    const benchGeo = buildBenchGeometry();
    const hydrantGeo = buildHydrantGeometry();
    const propMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.65,
      metalness: 0.12,
      flatShading: false,
    });
    this.benchBatch = new THREE.InstancedMesh(benchGeo, propMat, 512);
    this.benchBatch.frustumCulled = false;
    this.benchBatch.count = 0;

    this.hydrantBatch = new THREE.InstancedMesh(hydrantGeo, propMat, 256);
    this.hydrantBatch.frustumCulled = false;
    this.hydrantBatch.count = 0;

    this.group.add(
      this.roadFoundationBatch,
      this.bridgeDeckBatch,
      this.bridgeRailBatch,
      this.bridgePierBatch,
      this.bridgePylonBatch,
      this.bridgeAbutmentBatch,
      this.lampPostBatch,
      this.lampHeadBatch,
      this.benchBatch,
      this.hydrantBatch
    );

    // Instanced transparent road decal overlays with polygonOffset to avoid z-fighting
    this.decalMats = {} as Record<DecalKind, THREE.MeshStandardMaterial>;
    this.decalFallbackTex = {} as Record<DecalKind, THREE.CanvasTexture>;
    this.decalBatches = {} as Record<DecalKind, THREE.InstancedMesh>;

    const decalKinds: DecalKind[] = [
      'dashed',
      'edge',
      'crosswalk',
      'stopline',
      'median',
      'manhole',
      'arrow',
    ];
    for (const kind of decalKinds) {
      const fb = createProceduralDecalTexture(kind);
      const mat = new THREE.MeshStandardMaterial({
        map: fb,
        transparent: true,
        opacity: 0.94,
        roughness: 0.78,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      });
      const maxInstances = kind === 'edge' || kind === 'crosswalk' ? TOTAL_CELLS * 2 : TOTAL_CELLS;
      const batch = new THREE.InstancedMesh(this.decalGeo, mat, maxInstances);
      batch.frustumCulled = false;
      batch.count = 0;
      batch.renderOrder = 2;
      this.decalsGroup.add(batch);
      this.decalFallbackTex[kind] = fb;
      this.decalMats[kind] = mat;
      this.decalBatches[kind] = batch;
      this.disposables.push(fb, mat);
    }

    this.ghostValidMat = new THREE.MeshBasicMaterial({
      color: PALETTE.ghostValid,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
    });
    this.ghostInvalidMat = new THREE.MeshBasicMaterial({
      color: PALETTE.ghostInvalid,
      transparent: true,
      opacity: 0.58,
      depthWrite: false,
    });

    const dashGeo = new THREE.PlaneGeometry(0.14, 0.28);
    dashGeo.rotateX(-Math.PI / 2);
    const dashMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
    });
    this.previewDashBatch = new THREE.InstancedMesh(dashGeo, dashMat, 128);
    this.previewDashBatch.frustumCulled = false;
    this.previewDashBatch.count = 0;
    this.previewDashBatch.visible = false;
    this.previewDashBatch.renderOrder = 4;
    this.group.add(this.previewDashBatch);

    this.disposables.push(
      this.tileGeo,
      this.roadFoundationGeo,
      this.roadFoundationMat,
      this.bridgeDeckGeo,
      this.bridgeRailGeo,
      this.bridgePierGeo,
      this.bridgePylonGeo,
      this.bridgeAbutmentGeo,
      this.lampPostGeo,
      this.lampHeadGeo,
      this.decalGeo,
      this.ghostGeo,
      benchGeo,
      hydrantGeo,
      propMat,
      dashGeo,
      dashMat,
      this.bridgeDeckMat,
      this.bridgeRailMat,
      this.lampPostMat,
      this.lampGlowMat,
      this.ghostValidMat,
      this.ghostInvalidMat
    );
  }

  public applyAssetTextures(assets: import('./assetManager').AssetManager): void {
    const cfg = assets.getQualityConfig();
    const streetTex = assets.getTexture('road-street-asphalt');
    const avenueTex = assets.getTexture('road-avenue-asphalt');
    const sidewalkTex = assets.getTexture('road-sidewalk-pavement');

    const hasRoadTextures = cfg.enabled && Boolean(streetTex || avenueTex || sidewalkTex);
    const hasAnyDecalAsset =
      cfg.enabled &&
      (Object.keys(DECAL_ASSET_IDS) as DecalKind[]).some((k) =>
        Boolean(assets.getTexture(DECAL_ASSET_IDS[k]))
      );

    this.hasTexturePack = hasRoadTextures || hasAnyDecalAsset;
    this.detailDecalsAllowed = cfg.detailDecals;

    // Show instanced decal overlays when detailDecals active AND textures/decals enabled
    this.decalsEnabled = this.detailDecalsAllowed && this.hasTexturePack;
    this.decalsGroup.visible = this.decalsEnabled;

    const targetSize = cfg.prefer512 ? 128 : 256;

    const refreshTier = (
      canvases: Record<RoadPieceShape, HTMLCanvasElement>,
      mats: Record<RoadPieceShape, THREE.MeshStandardMaterial>,
      tier: 'street' | 'avenue' | 'highway',
      asphaltTex: THREE.Texture | null
    ) => {
      for (const s of ROAD_SHAPES) {
        const canvas = canvases[s];
        if (canvas.width !== targetSize) {
          canvas.width = targetSize;
          canvas.height = targetSize;
        }
        paintRoadPieceCanvas(canvas, s, tier, {
          asphaltTex,
          sidewalkTex,
          bakeProceduralMarkings: !this.decalsEnabled,
        });
        const oldMap = mats[s].map;
        const newMap = new THREE.CanvasTexture(canvas);
        newMap.colorSpace = THREE.SRGBColorSpace;
        newMap.anisotropy = cfg.anisotropy;
        newMap.needsUpdate = true;
        mats[s].map = newMap;
        mats[s].needsUpdate = true;
        if (oldMap && oldMap !== newMap) oldMap.dispose();
      }
    };

    refreshTier(
      this.streetCanvases,
      this.streetMats,
      'street',
      cfg.enabled ? streetTex : null
    );
    refreshTier(
      this.avenueCanvases,
      this.avenueMats,
      'avenue',
      cfg.enabled ? avenueTex ?? streetTex : null
    );
    refreshTier(
      this.highwayCanvases,
      this.highwayMats,
      'highway',
      cfg.enabled ? avenueTex ?? streetTex : null
    );

    // Update decal materials
    for (const kind of Object.keys(DECAL_ASSET_IDS) as DecalKind[]) {
      const loaded = cfg.enabled ? assets.getTexture(DECAL_ASSET_IDS[kind]) : null;
      this.decalMats[kind].map = loaded ?? this.decalFallbackTex[kind];
      this.decalMats[kind].needsUpdate = true;
    }

    // Track procedural canvas textures (~18 * targetSize^2) in AssetManager GPU budget
    const canvasBytes = 18 * targetSize * targetSize * 4 * 1.3334;
    assets.registerSubsystemGpuUsage('roads-generated', 18, canvasBytes);

    if (this.lastHeights && this.lastRoads) {
      this.syncRoads(this.lastHeights, this.lastRoads);
    }
  }

  public setDetailDecalsEnabled(enabled: boolean): void {
    this.detailDecalsAllowed = enabled;
    const nextVisible = this.detailDecalsAllowed && this.hasTexturePack;
    if (nextVisible !== this.decalsEnabled) {
      this.decalsEnabled = nextVisible;
      this.decalsGroup.visible = nextVisible;
      if (this.lastHeights && this.lastRoads) {
        this.syncRoads(this.lastHeights, this.lastRoads);
      }
    }
  }

  public setDetailPropsEnabled(enabled: boolean): void {
    this.detailPropsEnabled = enabled;
    this.benchBatch.visible = enabled;
    this.hydrantBatch.visible = enabled;
  }

  public syncRoads(heights: Float32Array, roads: Uint8Array): void {
    this.lastHeights = heights;
    this.lastRoads = roads;

    const streetCounts: Record<RoadPieceShape, number> = {
      isolated: 0,
      deadend: 0,
      straight: 0,
      corner: 0,
      tee: 0,
      cross: 0,
    };
    const avenueCounts: Record<RoadPieceShape, number> = { ...streetCounts };
    const highwayCounts: Record<RoadPieceShape, number> = { ...streetCounts };
    const decalCounts: Record<DecalKind, number> = {
      dashed: 0,
      edge: 0,
      crosswalk: 0,
      stopline: 0,
      median: 0,
      manhole: 0,
      arrow: 0,
    };

    let roadFoundCount = 0;
    let bridgeCount = 0;
    let railCount = 0;
    let pierCount = 0;
    let pylonCount = 0;
    let abutmentCount = 0;
    let lampCount = 0;
    let benchCount = 0;
    let hydrantCount = 0;

    const pushDecal = (
      kind: DecalKind,
      x: number,
      y: number,
      z: number,
      rotY: number,
      sx: number,
      sz: number
    ) => {
      if (!this.decalsEnabled) return;
      const batch = this.decalBatches[kind];
      const idx = decalCounts[kind];
      if (idx >= batch.instanceMatrix.count) return;
      _dummy.position.set(x, y, z);
      _dummy.rotation.set(0, rotY, 0);
      _dummy.scale.set(sx, 1, sz);
      _dummy.updateMatrix();
      batch.setMatrixAt(idx, _dummy.matrix);
      decalCounts[kind] = idx + 1;
    };

    for (let gz = 0; gz < GRID_SIZE; gz++) {
      for (let gx = 0; gx < GRID_SIZE; gx++) {
        const code = roads[cellIndex(gx, gz)];
        if (code === ROAD_NONE) continue;

        const { x, z } = cellToWorld(gx, gz);
        const mask = getRoadNeighborMask(roads, gx, gz);
        const classified = classifyRoadMask(mask);
        const tier: 'street' | 'avenue' | 'highway' = isHighwayCode(code)
          ? 'highway'
          : isAvenueCode(code)
            ? 'avenue'
            : 'street';

        const isBridge = isBridgeCode(code);
        const roadY = isBridge ? WATER_LEVEL + 0.4 : getCellHeight(heights, gx, gz) + 0.04;
        const ew = (mask & 2) !== 0 || (mask & 8) !== 0;
        const ns = (mask & 1) !== 0 || (mask & 4) !== 0;
        const shape: RoadPieceShape = isBridge && !(ew && ns) ? 'straight' : classified.shape;
        const tileRotY = isBridge && !(ew && ns) ? (ew ? Math.PI / 2 : 0) : classified.rotY;

        if (!isBridge && roadFoundCount < TOTAL_CELLS) {
          _dummy.position.set(x, roadY - 0.01, z);
          _dummy.rotation.set(0, 0, 0);
          _dummy.scale.setScalar(1);
          _dummy.updateMatrix();
          this.roadFoundationBatch.setMatrixAt(roadFoundCount++, _dummy.matrix);
        }

        if (isBridge && bridgeCount < 1024) {
          const bridgeYaw = !ew && ns ? Math.PI / 2 : 0;
          _dummy.position.set(x, WATER_LEVEL + 0.34, z);
          _dummy.rotation.set(0, bridgeYaw, 0);
          _dummy.scale.setScalar(1);
          _dummy.updateMatrix();
          this.bridgeDeckBatch.setMatrixAt(bridgeCount++, _dummy.matrix);

          // Check whether this bridge cell connects directly to land on either end -> solid abutment block
          const touchesLandBank =
            (isValidCell(gx - 1, gz) && !isWaterCell(heights, gx - 1, gz)) ||
            (isValidCell(gx + 1, gz) && !isWaterCell(heights, gx + 1, gz)) ||
            (isValidCell(gx, gz - 1) && !isWaterCell(heights, gx, gz - 1)) ||
            (isValidCell(gx, gz + 1) && !isWaterCell(heights, gx, gz + 1));

          if (touchesLandBank && abutmentCount < 512) {
            _dummy.position.set(x, WATER_LEVEL + 0.38, z);
            _dummy.rotation.set(0, bridgeYaw, 0);
            _dummy.scale.setScalar(1);
            _dummy.updateMatrix();
            this.bridgeAbutmentBatch.setMatrixAt(abutmentCount++, _dummy.matrix);
          } else if (pierCount < 1024 && (gx + gz) % 2 === 0) {
            _dummy.position.set(x, WATER_LEVEL + 0.32, z);
            _dummy.rotation.set(0, bridgeYaw, 0);
            _dummy.scale.setScalar(1);
            _dummy.updateMatrix();
            this.bridgePierBatch.setMatrixAt(pierCount++, _dummy.matrix);
          }

          if (code === ROAD_BRIDGE_AVENUE && (gx + gz) % 2 === 0 && pylonCount < 512) {
            _dummy.position.set(x, WATER_LEVEL + 0.38, z);
            _dummy.rotation.set(0, bridgeYaw, 0);
            _dummy.scale.setScalar(1);
            _dummy.updateMatrix();
            this.bridgePylonBatch.setMatrixAt(pylonCount++, _dummy.matrix);
          }

          if (railCount + 1 < 2048) {
            const cosB = Math.cos(bridgeYaw);
            const sinB = Math.sin(bridgeYaw);
            for (const side of [0.46, -0.46]) {
              _dummy.position.set(x + sinB * side, WATER_LEVEL + 0.48, z + cosB * side);
              _dummy.rotation.set(0, bridgeYaw, 0);
              _dummy.scale.setScalar(1);
              _dummy.updateMatrix();
              this.bridgeRailBatch.setMatrixAt(railCount++, _dummy.matrix);
            }
          }
        }

        // Road surface instance
        _dummy.position.set(x, roadY, z);
        _dummy.rotation.set(0, tileRotY, 0);
        _dummy.scale.setScalar(1);
        _dummy.updateMatrix();
        if (tier === 'highway') {
          this.highwayBatches[shape].setMatrixAt(highwayCounts[shape]++, _dummy.matrix);
        } else if (tier === 'avenue') {
          this.avenueBatches[shape].setMatrixAt(avenueCounts[shape]++, _dummy.matrix);
        } else {
          this.streetBatches[shape].setMatrixAt(streetCounts[shape]++, _dummy.matrix);
        }

        // Gooseneck street lamp instance (on roads and every 2nd bridge span)
        if ((!isBridge ? (gx + gz) % 3 === 0 : (gx + gz) % 2 === 0) && lampCount < TOTAL_CELLS) {
          const lampBaseY = roadY - 0.02;
          _dummy.position.set(x + 0.39, lampBaseY, z + 0.39);
          _dummy.rotation.set(0, 0, 0);
          _dummy.scale.setScalar(1);
          _dummy.updateMatrix();
          this.lampPostBatch.setMatrixAt(lampCount, _dummy.matrix);

          _dummy.position.set(x + 0.25, lampBaseY + 0.532, z + 0.25);
          _dummy.updateMatrix();
          this.lampHeadBatch.setMatrixAt(lampCount, _dummy.matrix);
          lampCount++;
        }

        // Cozy street props: benches along straight walkable sidewalks & fire hydrants near corners
        if (!isBridge && tier !== 'highway') {
          const propY = roadY + 0.036;
          if (shape === 'straight' && (gx + gz) % 4 === 1 && benchCount < 512) {
            const cosR = Math.cos(tileRotY);
            const sinR = Math.sin(tileRotY);
            _dummy.position.set(x - 0.38 * cosR, propY, z + 0.38 * sinR);
            _dummy.rotation.set(0, tileRotY, 0);
            _dummy.scale.setScalar(1);
            _dummy.updateMatrix();
            this.benchBatch.setMatrixAt(benchCount++, _dummy.matrix);
          } else if (
            (shape === 'corner' || shape === 'tee' || shape === 'cross') &&
            (gx * 3 + gz * 5) % 5 === 0 &&
            hydrantCount < 256
          ) {
            _dummy.position.set(x - 0.39, propY, z - 0.39);
            _dummy.rotation.set(0, ((gx + gz) & 3) * (Math.PI / 2), 0);
            _dummy.scale.setScalar(1);
            _dummy.updateMatrix();
            this.hydrantBatch.setMatrixAt(hydrantCount++, _dummy.matrix);
          }
        }

        // Place transparent road decals by piece shape & rotation
        if (this.decalsEnabled) {
          const decalY = roadY + 0.046;
          const cosR = Math.cos(tileRotY);
          const sinR = Math.sin(tileRotY);
          const worldOff = (lx: number, lz: number) => ({
            wx: x + lx * cosR + lz * sinR,
            wz: z - lx * sinR + lz * cosR,
          });

          if (shape === 'straight' || shape === 'deadend') {
            if (tier === 'street') {
              pushDecal('dashed', x, decalY, z, tileRotY, 0.2, shape === 'straight' ? 0.96 : 0.55);
            } else {
              // Median & dual lane markings on avenues/highways
              pushDecal('median', x, decalY + 0.002, z, tileRotY, 0.24, shape === 'straight' ? 0.92 : 0.5);
              for (const laneX of [-0.22, 0.22]) {
                const p = worldOff(laneX, 0);
                pushDecal('edge', p.wx, decalY, p.wz, tileRotY, 0.08, 0.96);
              }
              if ((gx + gz) % 4 === 0 && shape === 'straight') {
                const aPos = worldOff(0.16, 0);
                pushDecal('arrow', aPos.wx, decalY + 0.001, aPos.wz, tileRotY, 0.16, 0.24);
              }
            }
          } else if (shape === 'tee' || shape === 'cross') {
            // Crosswalks + stop lines on intersection approaches
            const armOffsets: Array<{ dx: number; dz: number; yaw: number }> = [];
            if ((mask & 1) !== 0) armOffsets.push({ dx: 0, dz: -0.34, yaw: 0 });
            if ((mask & 4) !== 0) armOffsets.push({ dx: 0, dz: 0.34, yaw: Math.PI });
            if ((mask & 2) !== 0) armOffsets.push({ dx: 0.34, dz: 0, yaw: -Math.PI / 2 });
            if ((mask & 8) !== 0) armOffsets.push({ dx: -0.34, dz: 0, yaw: Math.PI / 2 });

            for (let a = 0; a < armOffsets.length; a++) {
              const arm = armOffsets[a];
              pushDecal('crosswalk', x + arm.dx, decalY, z + arm.dz, arm.yaw, 0.44, 0.18);
              if (a % 2 === 0) {
                pushDecal(
                  'stopline',
                  x + arm.dx * 0.68,
                  decalY + 0.001,
                  z + arm.dz * 0.68,
                  arm.yaw,
                  0.42,
                  0.07
                );
              }
            }
            pushDecal('manhole', x + 0.1, decalY + 0.002, z - 0.1, 0, 0.14, 0.14);
          } else if (shape === 'corner' && (gx + gz) % 3 === 0) {
            pushDecal('manhole', x, decalY + 0.001, z, 0, 0.14, 0.14);
          }
        }
      }
    }

    for (const s of ROAD_SHAPES) {
      this.streetBatches[s].count = streetCounts[s];
      this.streetBatches[s].instanceMatrix.needsUpdate = true;
      this.avenueBatches[s].count = avenueCounts[s];
      this.avenueBatches[s].instanceMatrix.needsUpdate = true;
      this.highwayBatches[s].count = highwayCounts[s];
      this.highwayBatches[s].instanceMatrix.needsUpdate = true;
    }

    this.roadFoundationBatch.count = roadFoundCount;
    this.roadFoundationBatch.instanceMatrix.needsUpdate = true;
    this.bridgeDeckBatch.count = bridgeCount;
    this.bridgeDeckBatch.instanceMatrix.needsUpdate = true;
    this.bridgeRailBatch.count = railCount;
    this.bridgeRailBatch.instanceMatrix.needsUpdate = true;
    this.bridgePierBatch.count = pierCount;
    this.bridgePierBatch.instanceMatrix.needsUpdate = true;
    this.bridgePylonBatch.count = pylonCount;
    this.bridgePylonBatch.instanceMatrix.needsUpdate = true;
    this.bridgeAbutmentBatch.count = abutmentCount;
    this.bridgeAbutmentBatch.instanceMatrix.needsUpdate = true;
    this.lampPostBatch.count = lampCount;
    this.lampPostBatch.instanceMatrix.needsUpdate = true;
    this.lampHeadBatch.count = lampCount;
    this.lampHeadBatch.instanceMatrix.needsUpdate = true;
    this.benchBatch.count = benchCount;
    this.benchBatch.instanceMatrix.needsUpdate = true;
    this.hydrantBatch.count = hydrantCount;
    this.hydrantBatch.instanceMatrix.needsUpdate = true;

    for (const kind of Object.keys(DECAL_ASSET_IDS) as DecalKind[]) {
      const batch = this.decalBatches[kind];
      batch.count = decalCounts[kind];
      batch.instanceMatrix.needsUpdate = true;
    }
  }

  public setPreview(cells: ReadonlyArray<RoadPreviewCell>, heights: Float32Array): void {
    while (this.previewGroup.children.length > 0) {
      this.previewGroup.remove(this.previewGroup.children[0]);
    }
    this.previewPoints.length = 0;
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i];
      const { x, z } = cellToWorld(c.gx, c.gz);
      const y = Math.max(WATER_LEVEL + 0.25, getCellHeight(heights, c.gx, c.gz)) + 0.08;
      this.previewPoints.push({ x, y: y + 0.07, z, valid: c.valid });
      const m = new THREE.Mesh(
        this.ghostGeo,
        c.valid ? this.ghostValidMat : this.ghostInvalidMat
      );
      m.position.set(x, y, z);
      this.previewGroup.add(m);
    }
    if (this.previewPoints.length === 0) {
      this.previewDashBatch.visible = false;
      this.previewDashBatch.count = 0;
    }
  }

  public updatePreviewAnimation(elapsedSec: number, reducedMotion: boolean): void {
    const pulse = reducedMotion ? 0.5 : 0.5 + 0.5 * Math.sin(elapsedSec * 4.8);
    this.ghostValidMat.opacity = 0.42 + pulse * 0.18;
    this.ghostInvalidMat.opacity = 0.46 + pulse * 0.18;

    const pts = this.previewPoints;
    if (pts.length < 2) {
      this.previewDashBatch.visible = false;
      this.previewDashBatch.count = 0;
      return;
    }

    const spacing = 0.52;
    const scroll = reducedMotion ? 0 : (elapsedSec * 1.45) % spacing;
    let dashCount = 0;
    let accumDist = 0;

    for (let i = 0; i < pts.length - 1 && dashCount < 128; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const segLen = Math.hypot(dx, dz);
      if (segLen < 0.01) continue;
      const yaw = Math.atan2(dx, dz);
      const valid = a.valid && b.valid;
      _dashColor.setHex(valid ? 0x99f6e4 : 0xfca5a5);

      let d = (spacing - ((accumDist - scroll + spacing * 10) % spacing)) % spacing;
      while (d <= segLen && dashCount < 128) {
        const t = d / segLen;
        _dummy.position.set(a.x + dx * t, a.y + (b.y - a.y) * t, a.z + dz * t);
        _dummy.rotation.set(0, yaw, 0);
        _dummy.scale.setScalar(1);
        _dummy.updateMatrix();
        this.previewDashBatch.setMatrixAt(dashCount, _dummy.matrix);
        this.previewDashBatch.setColorAt(dashCount, _dashColor);
        dashCount++;
        d += spacing;
      }
      accumDist += segLen;
    }

    this.previewDashBatch.count = dashCount;
    this.previewDashBatch.visible = dashCount > 0;
    if (dashCount > 0) {
      this.previewDashBatch.instanceMatrix.needsUpdate = true;
      if (this.previewDashBatch.instanceColor) {
        this.previewDashBatch.instanceColor.needsUpdate = true;
      }
    }
  }

  public updateNightGlow(nightFactor: number): void {
    this.lampGlowMat.emissiveIntensity = 0.1 + nightFactor * 1.9;
  }

  public setWeatherWetness(rainFactor: number): void {
    const r = 0.84 - rainFactor * 0.6;
    const m = rainFactor * 0.16;
    const tint = 1 - rainFactor * 0.22;
    const updateMat = (mat: THREE.MeshStandardMaterial) => {
      mat.roughness = r;
      mat.metalness = m;
      mat.color.setRGB(tint, tint * (1 + rainFactor * 0.03), tint * (1 + rainFactor * 0.06));
    };
    for (const key of ROAD_SHAPES) {
      updateMat(this.streetMats[key]);
      updateMat(this.avenueMats[key]);
      updateMat(this.highwayMats[key]);
    }
    this.bridgeDeckMat.roughness = 0.85 - rainFactor * 0.45;
  }

  public dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }
}

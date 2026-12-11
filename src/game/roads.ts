import * as THREE from 'three';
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
 * Computes an L-shaped orthogonal grid path from start to end.
 */
export function computeRoadLineCells(
  ax: number,
  az: number,
  bx: number,
  bz: number
): Array<{ gx: number; gz: number }> {
  if (!isValidCell(ax, az) || !isValidCell(bx, bz)) return [];
  const out: Array<{ gx: number; gz: number }> = [];
  const dx = bx - ax;
  const dz = bz - az;

  const horizontalFirst = Math.abs(dx) >= Math.abs(dz);
  let cx = ax;
  let cz = az;
  out.push({ gx: cx, gz: cz });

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
  unlimitedMoney = false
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

    let valid = true;
    let targetCode = existing;
    let cost = 0;

    if (inWater) {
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
      if (slope > SLOPE_LIMIT) {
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
    if (!isWaterCell(terrain.heights, c.gx, c.gz)) {
      if (softFlattenCell(terrain.heights, c.gx, c.gz, 0.65)) {
        changed = true;
      }
    }
    builtCells.push({ gx: c.gx, gz: c.gz });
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

function createRoadTileCanvasTexture(
  shape: RoadPieceShape,
  tier: 'street' | 'avenue' | 'highway',
  maxAnisotropy: number
): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = tier === 'highway' ? '#9fa5ab' : '#c8c4ba';
  ctx.fillRect(0, 0, size, size);

  const roadMargin = tier === 'highway' ? 8 : tier === 'avenue' ? 14 : 24;
  const half = size / 2;
  const roadColor =
    tier === 'highway' ? '#2a2f36' : tier === 'avenue' ? '#373c42' : '#43484f';

  ctx.fillStyle = roadColor;
  ctx.fillRect(roadMargin, roadMargin, size - roadMargin * 2, size - roadMargin * 2);

  const armN = shape !== 'isolated';
  const armS = shape === 'straight' || shape === 'tee' || shape === 'cross';
  const armE = shape === 'corner' || shape === 'tee' || shape === 'cross';
  const armW = shape === 'cross';

  if (armN) ctx.fillRect(roadMargin, 0, size - roadMargin * 2, half);
  if (armS) ctx.fillRect(roadMargin, half, size - roadMargin * 2, half);
  if (armE) ctx.fillRect(half, roadMargin, half, size - roadMargin * 2);
  if (armW) ctx.fillRect(0, roadMargin, half, size - roadMargin * 2);

  if (tier === 'highway') {
    // Highway concrete barrier median + 2 lanes each side
    ctx.fillStyle = '#d4d8dc';
    if (shape === 'straight') {
      ctx.fillRect(half - 4, 0, 8, size);
    } else if (shape === 'deadend') {
      ctx.fillRect(half - 4, 0, 8, half - 6);
    }
    ctx.strokeStyle = '#eae8e1';
    ctx.lineWidth = 2;
    ctx.setLineDash([10, 8]);
    if (armN) {
      ctx.beginPath();
      ctx.moveTo(half - 22, 0);
      ctx.lineTo(half - 22, half);
      ctx.moveTo(half + 22, 0);
      ctx.lineTo(half + 22, half);
      ctx.stroke();
    }
    if (armS) {
      ctx.beginPath();
      ctx.moveTo(half - 22, half);
      ctx.lineTo(half - 22, size);
      ctx.moveTo(half + 22, half);
      ctx.lineTo(half + 22, size);
      ctx.stroke();
    }
  } else if (tier === 'avenue') {
    ctx.fillStyle = '#6da167';
    if (shape === 'straight') {
      ctx.fillRect(half - 5, 0, 10, size);
    } else if (shape === 'deadend') {
      ctx.fillRect(half - 5, 0, 10, half - 8);
    }
    ctx.strokeStyle = '#eae8e1';
    ctx.lineWidth = 2;
    ctx.setLineDash([8, 8]);
    if (armN) {
      ctx.beginPath();
      ctx.moveTo(half - 18, 0);
      ctx.lineTo(half - 18, half);
      ctx.moveTo(half + 18, 0);
      ctx.lineTo(half + 18, half);
      ctx.stroke();
    }
    if (armS) {
      ctx.beginPath();
      ctx.moveTo(half - 18, half);
      ctx.lineTo(half - 18, size);
      ctx.moveTo(half + 18, half);
      ctx.lineTo(half + 18, size);
      ctx.stroke();
    }
  } else {
    ctx.strokeStyle = '#e6be53';
    ctx.lineWidth = 3;
    ctx.setLineDash([10, 10]);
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

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  tex.needsUpdate = true;
  return tex;
}

export class RoadRenderer {
  public readonly group: THREE.Group;
  private roadMeshesGroup: THREE.Group;
  private previewGroup: THREE.Group;

  private tileGeo: THREE.BoxGeometry;
  private bridgeDeckGeo: THREE.BoxGeometry;
  private bridgeRailGeo: THREE.BoxGeometry;
  private lampPostGeo: THREE.CylinderGeometry;
  private lampHeadGeo: THREE.SphereGeometry;

  private streetMats: Record<RoadPieceShape, THREE.MeshStandardMaterial>;
  private avenueMats: Record<RoadPieceShape, THREE.MeshStandardMaterial>;
  private highwayMats: Record<RoadPieceShape, THREE.MeshStandardMaterial>;
  private bridgeDeckMat: THREE.MeshStandardMaterial;
  private bridgeRailMat: THREE.MeshStandardMaterial;
  private lampPostMat: THREE.MeshStandardMaterial;
  private lampGlowMat: THREE.MeshStandardMaterial;

  private ghostValidMat: THREE.MeshBasicMaterial;
  private ghostInvalidMat: THREE.MeshBasicMaterial;
  private ghostGeo: THREE.BoxGeometry;

  private disposables: Array<{ dispose: () => void }> = [];

  constructor(scene: THREE.Scene, maxAnisotropy: number) {
    this.group = new THREE.Group();
    scene.add(this.group);

    this.roadMeshesGroup = new THREE.Group();
    this.previewGroup = new THREE.Group();
    this.group.add(this.roadMeshesGroup, this.previewGroup);

    this.tileGeo = new THREE.BoxGeometry(CELL_SIZE, 0.08, CELL_SIZE);
    this.bridgeDeckGeo = new THREE.BoxGeometry(CELL_SIZE, 0.14, CELL_SIZE);
    this.bridgeRailGeo = new THREE.BoxGeometry(CELL_SIZE * 0.96, 0.2, 0.06);
    this.lampPostGeo = new THREE.CylinderGeometry(0.025, 0.035, 0.52, 5);
    this.lampPostGeo.translate(0, 0.26, 0);
    this.lampHeadGeo = new THREE.SphereGeometry(0.065, 6, 4);
    this.ghostGeo = new THREE.BoxGeometry(CELL_SIZE * 0.94, 0.12, CELL_SIZE * 0.94);

    const shapes: RoadPieceShape[] = ['isolated', 'deadend', 'straight', 'corner', 'tee', 'cross'];
    this.streetMats = {} as Record<RoadPieceShape, THREE.MeshStandardMaterial>;
    this.avenueMats = {} as Record<RoadPieceShape, THREE.MeshStandardMaterial>;
    this.highwayMats = {} as Record<RoadPieceShape, THREE.MeshStandardMaterial>;

    for (const s of shapes) {
      const makeMat = (tier: 'street' | 'avenue' | 'highway') => {
        const tex = createRoadTileCanvasTexture(s, tier, maxAnisotropy);
        const mat = new THREE.MeshStandardMaterial({
          map: tex,
          color: 0xffffff,
          roughness: 0.84,
          flatShading: true,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1,
        });
        this.disposables.push(tex, mat);
        return mat;
      };
      this.streetMats[s] = makeMat('street');
      this.avenueMats[s] = makeMat('avenue');
      this.highwayMats[s] = makeMat('highway');
    }

    this.bridgeDeckMat = new THREE.MeshStandardMaterial({
      color: PALETTE.bridgeDeck,
      roughness: 0.85,
      flatShading: true,
    });
    this.bridgeRailMat = new THREE.MeshStandardMaterial({
      color: PALETTE.bridgeRail,
      roughness: 0.72,
      flatShading: true,
    });
    this.lampPostMat = new THREE.MeshStandardMaterial({
      color: 0x3b4046,
      roughness: 0.55,
      metalness: 0.45,
      flatShading: true,
    });
    this.lampGlowMat = new THREE.MeshStandardMaterial({
      color: 0xfff3c4,
      emissive: PALETTE.lampGlow,
      emissiveIntensity: 0.15,
      roughness: 0.3,
    });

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

    this.disposables.push(
      this.tileGeo,
      this.bridgeDeckGeo,
      this.bridgeRailGeo,
      this.lampPostGeo,
      this.lampHeadGeo,
      this.ghostGeo,
      this.bridgeDeckMat,
      this.bridgeRailMat,
      this.lampPostMat,
      this.lampGlowMat,
      this.ghostValidMat,
      this.ghostInvalidMat
    );
  }

  public syncRoads(heights: Float32Array, roads: Uint8Array): void {
    while (this.roadMeshesGroup.children.length > 0) {
      this.roadMeshesGroup.remove(this.roadMeshesGroup.children[0]);
    }

    for (let gz = 0; gz < GRID_SIZE; gz++) {
      for (let gx = 0; gx < GRID_SIZE; gx++) {
        const code = roads[cellIndex(gx, gz)];
        if (code === ROAD_NONE) continue;

        const { x, z } = cellToWorld(gx, gz);
        const mask = getRoadNeighborMask(roads, gx, gz);
        const { shape, rotY } = classifyRoadMask(mask);
        const mat = isHighwayCode(code)
          ? this.highwayMats[shape]
          : isAvenueCode(code)
            ? this.avenueMats[shape]
            : this.streetMats[shape];

        if (isBridgeCode(code)) {
          const bridge = new THREE.Group();
          bridge.position.set(x, WATER_LEVEL + 0.34, z);
          const ew = (mask & 2) !== 0 || (mask & 8) !== 0;
          if (!ew && ((mask & 1) !== 0 || (mask & 4) !== 0)) {
            bridge.rotation.y = Math.PI / 2;
          }
          const deck = new THREE.Mesh(this.bridgeDeckGeo, this.bridgeDeckMat);
          deck.castShadow = true;
          deck.receiveShadow = true;

          const topRoad = new THREE.Mesh(this.tileGeo, mat);
          topRoad.position.y = 0.06;
          topRoad.rotation.y = ew ? Math.PI / 2 : 0;
          topRoad.receiveShadow = true;

          const r1 = new THREE.Mesh(this.bridgeRailGeo, this.bridgeRailMat);
          r1.position.set(0, 0.14, 0.46);
          const r2 = new THREE.Mesh(this.bridgeRailGeo, this.bridgeRailMat);
          r2.position.set(0, 0.14, -0.46);

          bridge.add(deck, topRoad, r1, r2);
          this.roadMeshesGroup.add(bridge);
        } else {
          const y = getCellHeight(heights, gx, gz) + 0.04;
          const tile = new THREE.Mesh(this.tileGeo, mat);
          tile.position.set(x, y, z);
          tile.rotation.y = rotY;
          tile.receiveShadow = true;
          this.roadMeshesGroup.add(tile);

          if ((gx + gz) % 3 === 0) {
            const post = new THREE.Mesh(this.lampPostGeo, this.lampPostMat);
            post.position.set(x + 0.38, y + 0.02, z + 0.38);
            const head = new THREE.Mesh(this.lampHeadGeo, this.lampGlowMat);
            head.position.set(x + 0.38, y + 0.56, z + 0.38);
            this.roadMeshesGroup.add(post, head);
          }
        }
      }
    }
  }

  public setPreview(cells: ReadonlyArray<RoadPreviewCell>, heights: Float32Array): void {
    while (this.previewGroup.children.length > 0) {
      this.previewGroup.remove(this.previewGroup.children[0]);
    }
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i];
      const { x, z } = cellToWorld(c.gx, c.gz);
      const y = Math.max(WATER_LEVEL + 0.25, getCellHeight(heights, c.gx, c.gz)) + 0.08;
      const m = new THREE.Mesh(
        this.ghostGeo,
        c.valid ? this.ghostValidMat : this.ghostInvalidMat
      );
      m.position.set(x, y, z);
      this.previewGroup.add(m);
    }
  }

  public updateNightGlow(nightFactor: number): void {
    this.lampGlowMat.emissiveIntensity = 0.1 + nightFactor * 1.9;
  }

  public dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }
}

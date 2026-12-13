import * as THREE from 'three';
import {
  CELL_SIZE,
  GRID_SIZE,
  PALETTE,
  SLOPE_LIMIT,
  TOTAL_CELLS,
  ZONE_ROAD_RANGE,
} from './constants';
import { ROAD_NONE, isBridgeCode } from './roads';
import {
  TerrainState,
  cellIndex,
  cellToWorld,
  getBuildableSlope,
  getCellHeight,
  isCellBuildable,
  isValidCell,
  isWaterCell,
  removeTreesAtCells,
  softFlattenCell,
} from './terrain';

export type ZoneType =
  | 'none'
  | 'res_low'
  | 'res_high'
  | 'com_low'
  | 'com_high'
  | 'ind'
  | 'ind_high';
export type ZonePaintMode = 'brush' | 'rectangle';

export const ZONE_NONE = 0;
export const ZONE_RES_LOW = 1;
export const ZONE_RES_HIGH = 2;
export const ZONE_COM_LOW = 3;
export const ZONE_COM_HIGH = 4;
export const ZONE_IND = 5;
export const ZONE_IND_HIGH = 6;

const _dummy = new THREE.Object3D();
const _color = new THREE.Color();

export function zoneTypeToCode(type: ZoneType): number {
  switch (type) {
    case 'res_low':
      return ZONE_RES_LOW;
    case 'res_high':
      return ZONE_RES_HIGH;
    case 'com_low':
      return ZONE_COM_LOW;
    case 'com_high':
      return ZONE_COM_HIGH;
    case 'ind':
      return ZONE_IND;
    case 'ind_high':
      return ZONE_IND_HIGH;
    default:
      return ZONE_NONE;
  }
}

export function zoneCodeToType(code: number): ZoneType {
  switch (code) {
    case ZONE_RES_LOW:
      return 'res_low';
    case ZONE_RES_HIGH:
      return 'res_high';
    case ZONE_COM_LOW:
      return 'com_low';
    case ZONE_COM_HIGH:
      return 'com_high';
    case ZONE_IND:
      return 'ind';
    case ZONE_IND_HIGH:
      return 'ind_high';
    default:
      return 'none';
  }
}

export function isValidZoneCode(code: number): boolean {
  return code >= ZONE_NONE && code <= ZONE_IND_HIGH;
}

export function getZoneColorHex(code: number): number {
  switch (code) {
    case ZONE_RES_LOW:
      return PALETTE.zoneResLow;
    case ZONE_RES_HIGH:
      return PALETTE.zoneResHigh;
    case ZONE_COM_LOW:
      return PALETTE.zoneComLow;
    case ZONE_COM_HIGH:
      return PALETTE.zoneComHigh;
    case ZONE_IND:
      return PALETTE.zoneInd;
    case ZONE_IND_HIGH:
      return PALETTE.zoneIndHigh;
    default:
      return PALETTE.zoneAllowed;
  }
}

export function getZoneLabel(code: number): string {
  switch (code) {
    case ZONE_RES_LOW:
      return 'Residential (Low)';
    case ZONE_RES_HIGH:
      return 'Residential (High)';
    case ZONE_COM_LOW:
      return 'Commercial (Low)';
    case ZONE_COM_HIGH:
      return 'Commercial (High)';
    case ZONE_IND:
      return 'Industrial (Low)';
    case ZONE_IND_HIGH:
      return 'Industrial (High)';
    default:
      return 'Unzoned';
  }
}

export function getZoneBrushCells(
  cx: number,
  cz: number,
  brushSize: number
): Array<{ gx: number; gz: number }> {
  const radius = Math.max(0, Math.min(3, Math.round(brushSize) - 1));
  const cells: Array<{ gx: number; gz: number }> = [];
  for (let dz = -radius; dz <= radius; dz++) {
    for (let dx = -radius; dx <= radius; dx++) {
      const gx = cx + dx;
      const gz = cz + dz;
      if (isValidCell(gx, gz)) {
        cells.push({ gx, gz });
      }
    }
  }
  return cells;
}

export function getZoneRectCells(
  ax: number,
  az: number,
  bx: number,
  bz: number
): Array<{ gx: number; gz: number }> {
  const minX = Math.max(0, Math.min(ax, bx));
  const maxX = Math.min(GRID_SIZE - 1, Math.max(ax, bx));
  const minZ = Math.max(0, Math.min(az, bz));
  const maxZ = Math.min(GRID_SIZE - 1, Math.max(az, bz));
  const cells: Array<{ gx: number; gz: number }> = [];
  for (let gz = minZ; gz <= maxZ; gz++) {
    for (let gx = minX; gx <= maxX; gx++) {
      cells.push({ gx, gz });
    }
  }
  return cells;
}

/**
 * Computes a Uint8Array mask (1 = zoneable) for all buildable cells within
 * ZONE_ROAD_RANGE (2) cells of any non-bridge road.
 */
export function computeRoadProximityMask(
  heights: Float32Array,
  roads: Uint8Array
): Uint8Array {
  const mask = new Uint8Array(TOTAL_CELLS);

  for (let gz = 0; gz < GRID_SIZE; gz++) {
    for (let gx = 0; gx < GRID_SIZE; gx++) {
      const rCode = roads[cellIndex(gx, gz)];
      if (rCode === ROAD_NONE || isBridgeCode(rCode)) continue;

      for (let dz = -ZONE_ROAD_RANGE; dz <= ZONE_ROAD_RANGE; dz++) {
        for (let dx = -ZONE_ROAD_RANGE; dx <= ZONE_ROAD_RANGE; dx++) {
          const nx = gx + dx;
          const nz = gz + dz;
          if (!isValidCell(nx, nz)) continue;
          const nIdx = cellIndex(nx, nz);
          if (mask[nIdx] === 1) continue;
          if (roads[nIdx] !== ROAD_NONE) continue;
          if (isCellBuildable(heights, nx, nz)) {
            mask[nIdx] = 1;
          }
        }
      }
    }
  }

  return mask;
}

export interface ZonePreviewCell {
  gx: number;
  gz: number;
  valid: boolean;
}

export function previewZoneCells(
  heights: Float32Array,
  roads: Uint8Array,
  roadMask: Uint8Array,
  cells: ReadonlyArray<{ gx: number; gz: number }>,
  targetCode: number
): ZonePreviewCell[] {
  return cells.map(({ gx, gz }) => {
    if (!isValidCell(gx, gz)) return { gx, gz, valid: false };
    const idx = cellIndex(gx, gz);
    if (targetCode === ZONE_NONE) {
      return { gx, gz, valid: roads[idx] === ROAD_NONE && isCellBuildable(heights, gx, gz) };
    }
    return {
      gx,
      gz,
      valid: roadMask[idx] === 1 && roads[idx] === ROAD_NONE && isCellBuildable(heights, gx, gz),
    };
  });
}

function hasNearbyNonBridgeRoad(roads: Uint8Array, gx: number, gz: number): boolean {
  for (let dz = -ZONE_ROAD_RANGE; dz <= ZONE_ROAD_RANGE; dz++) {
    for (let dx = -ZONE_ROAD_RANGE; dx <= ZONE_ROAD_RANGE; dx++) {
      const nx = gx + dx;
      const nz = gz + dz;
      if (!isValidCell(nx, nz)) continue;
      const code = roads[cellIndex(nx, nz)];
      if (code !== ROAD_NONE && !isBridgeCode(code)) {
        return true;
      }
    }
  }
  return false;
}

export function applyZoneCells(
  terrain: TerrainState,
  roads: Uint8Array,
  zones: Uint8Array,
  cells: ReadonlyArray<{ gx: number; gz: number }>,
  targetCode: number
): {
  changed: boolean;
  affectedCells: Array<{ gx: number; gz: number }>;
  changedZoneCells: Array<{ gx: number; gz: number }>;
  dirtyTerrainCells: Array<{ gx: number; gz: number }>;
} {
  const roadMask = computeRoadProximityMask(terrain.heights, roads);
  const affectedCells: Array<{ gx: number; gz: number }> = [];
  const changedZoneCells: Array<{ gx: number; gz: number }> = [];
  const dirtyTerrainCells: Array<{ gx: number; gz: number }> = [];
  let changed = false;

  for (let i = 0; i < cells.length; i++) {
    const { gx, gz } = cells[i];
    if (!isValidCell(gx, gz)) continue;
    const idx = cellIndex(gx, gz);
    if (roads[idx] !== ROAD_NONE) continue;

    let terrainTouched = false;
    if (targetCode !== ZONE_NONE) {
      if (roadMask[idx] !== 1) {
        if (
          isWaterCell(terrain.heights, gx, gz) ||
          !hasNearbyNonBridgeRoad(roads, gx, gz) ||
          getBuildableSlope(terrain.heights, gx, gz) > SLOPE_LIMIT * 1.5
        ) {
          continue;
        }
        // Mild roadside foothill slope: gently grade toward neighbors before verifying buildability
        if (softFlattenCell(terrain.heights, gx, gz, 0.72)) terrainTouched = true;
        if (!isCellBuildable(terrain.heights, gx, gz)) {
          if (softFlattenCell(terrain.heights, gx, gz, 0.72)) terrainTouched = true;
        }
        if (!isCellBuildable(terrain.heights, gx, gz)) {
          if (terrainTouched) {
            dirtyTerrainCells.push({ gx, gz });
            changed = true;
          }
          continue;
        }
      }
    }

    if (zones[idx] !== targetCode) {
      zones[idx] = targetCode;
      changedZoneCells.push({ gx, gz });
      changed = true;
    }

    if (targetCode !== ZONE_NONE) {
      if (softFlattenCell(terrain.heights, gx, gz, 0.48)) {
        terrainTouched = true;
        changed = true;
      }
      affectedCells.push({ gx, gz });
    }
    if (terrainTouched) {
      dirtyTerrainCells.push({ gx, gz });
      changed = true;
    }
  }

  if (affectedCells.length > 0) {
    if (removeTreesAtCells(terrain, affectedCells)) {
      changed = true;
    }
  }

  return { changed, affectedCells, changedZoneCells, dirtyTerrainCells };
}

export function bulldozeZoneCell(zones: Uint8Array, gx: number, gz: number): boolean {
  if (!isValidCell(gx, gz)) return false;
  const idx = cellIndex(gx, gz);
  if (zones[idx] === ZONE_NONE) return false;
  zones[idx] = ZONE_NONE;
  return true;
}

// --- Three.js Zone Overlay & Allowed-Cells Renderer ---

export class ZoneRenderer {
  public readonly group: THREE.Group;

  private zoneMesh: THREE.InstancedMesh;
  private allowedMesh: THREE.InstancedMesh;
  private previewMesh: THREE.InstancedMesh;
  private disposables: Array<{ dispose: () => void }> = [];

  constructor(scene: THREE.Scene) {
    this.group = new THREE.Group();
    scene.add(this.group);

    const tileGeo = new THREE.PlaneGeometry(CELL_SIZE * 0.94, CELL_SIZE * 0.94);
    tileGeo.rotateX(-Math.PI / 2);

    const allowedGeo = new THREE.PlaneGeometry(CELL_SIZE * 0.88, CELL_SIZE * 0.88);
    allowedGeo.rotateX(-Math.PI / 2);

    const previewGeo = new THREE.BoxGeometry(CELL_SIZE * 0.92, 0.08, CELL_SIZE * 0.92);

    const zoneMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.46,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });

    const allowedMat = new THREE.MeshBasicMaterial({
      color: PALETTE.zoneAllowed,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });

    const previewMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.54,
      depthWrite: false,
    });

    this.zoneMesh = new THREE.InstancedMesh(tileGeo, zoneMat, TOTAL_CELLS);
    this.zoneMesh.frustumCulled = false;
    this.zoneMesh.count = 0;

    this.allowedMesh = new THREE.InstancedMesh(allowedGeo, allowedMat, TOTAL_CELLS);
    this.allowedMesh.frustumCulled = false;
    this.allowedMesh.count = 0;

    this.previewMesh = new THREE.InstancedMesh(previewGeo, previewMat, TOTAL_CELLS);
    this.previewMesh.frustumCulled = false;
    this.previewMesh.count = 0;

    this.group.add(this.allowedMesh, this.zoneMesh, this.previewMesh);
    this.disposables.push(
      tileGeo,
      allowedGeo,
      previewGeo,
      zoneMat,
      allowedMat,
      previewMat
    );
  }

  public syncZones(heights: Float32Array, zones: Uint8Array): void {
    let count = 0;
    for (let gz = 0; gz < GRID_SIZE; gz++) {
      for (let gx = 0; gx < GRID_SIZE; gx++) {
        const code = zones[cellIndex(gx, gz)];
        if (code === ZONE_NONE) continue;
        const { x, z } = cellToWorld(gx, gz);
        const y = getCellHeight(heights, gx, gz) + 0.035;
        _dummy.position.set(x, y, z);
        _dummy.rotation.set(0, 0, 0);
        _dummy.scale.setScalar(1);
        _dummy.updateMatrix();
        this.zoneMesh.setMatrixAt(count, _dummy.matrix);
        _color.setHex(getZoneColorHex(code));
        this.zoneMesh.setColorAt(count, _color);
        count++;
      }
    }
    this.zoneMesh.count = count;
    this.zoneMesh.visible = count > 0;
    if (count > 0) {
      this.zoneMesh.instanceMatrix.needsUpdate = true;
      if (this.zoneMesh.instanceColor) this.zoneMesh.instanceColor.needsUpdate = true;
    }
  }

  public syncAllowedOverlay(
    show: boolean,
    heights: Float32Array,
    roadMask: Uint8Array | null
  ): void {
    if (!show || !roadMask) {
      this.allowedMesh.count = 0;
      this.allowedMesh.visible = false;
      return;
    }
    let count = 0;
    for (let gz = 0; gz < GRID_SIZE; gz++) {
      for (let gx = 0; gx < GRID_SIZE; gx++) {
        if (roadMask[cellIndex(gx, gz)] !== 1) continue;
        const { x, z } = cellToWorld(gx, gz);
        const y = getCellHeight(heights, gx, gz) + 0.024;
        _dummy.position.set(x, y, z);
        _dummy.rotation.set(0, 0, 0);
        _dummy.scale.setScalar(1);
        _dummy.updateMatrix();
        this.allowedMesh.setMatrixAt(count, _dummy.matrix);
        count++;
      }
    }
    this.allowedMesh.count = count;
    this.allowedMesh.visible = count > 0;
    if (count > 0) {
      this.allowedMesh.instanceMatrix.needsUpdate = true;
    }
  }

  public setPreview(
    cells: ReadonlyArray<ZonePreviewCell>,
    heights: Float32Array,
    zoneCode: number
  ): void {
    const count = Math.min(TOTAL_CELLS, cells.length);
    const validHex = zoneCode === ZONE_NONE ? PALETTE.ghostInvalid : getZoneColorHex(zoneCode);
    for (let i = 0; i < count; i++) {
      const c = cells[i];
      const { x, z } = cellToWorld(c.gx, c.gz);
      const y = getCellHeight(heights, c.gx, c.gz) + 0.07;
      _dummy.position.set(x, y, z);
      _dummy.rotation.set(0, 0, 0);
      _dummy.scale.setScalar(1);
      _dummy.updateMatrix();
      this.previewMesh.setMatrixAt(i, _dummy.matrix);
      _color.setHex(c.valid ? validHex : PALETTE.ghostInvalid);
      this.previewMesh.setColorAt(i, _color);
    }
    this.previewMesh.count = count;
    this.previewMesh.visible = count > 0;
    if (count > 0) {
      this.previewMesh.instanceMatrix.needsUpdate = true;
      if (this.previewMesh.instanceColor) this.previewMesh.instanceColor.needsUpdate = true;
    }
  }

  public dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }
}

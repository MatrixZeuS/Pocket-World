import * as THREE from 'three';
import { BuildingRecord } from './buildings';
import { CityFieldState } from './cityModel';
import { CELL_SIZE, GRID_SIZE, TOTAL_CELLS } from './constants';
import { cellIndex, cellToWorld, getCellHeight, isWaterCell } from './terrain';

export type OverlayMode =
  | 'none'
  | 'traffic'
  | 'power'
  | 'water'
  | 'pollution'
  | 'noise'
  | 'land_value'
  | 'happiness'
  | 'fire'
  | 'police'
  | 'clinic'
  | 'school'
  | 'garbage'
  | 'transit'
  | 'parks';

export const OVERLAY_OPTIONS: ReadonlyArray<{ id: OverlayMode; label: string }> = [
  { id: 'none', label: 'None' },
  { id: 'traffic', label: 'Traffic' },
  { id: 'transit', label: 'Transit' },
  { id: 'power', label: 'Power' },
  { id: 'water', label: 'Water' },
  { id: 'pollution', label: 'Pollution' },
  { id: 'noise', label: 'Noise' },
  { id: 'land_value', label: 'Land Value' },
  { id: 'happiness', label: 'Happiness' },
  { id: 'fire', label: 'Fire' },
  { id: 'police', label: 'Police' },
  { id: 'clinic', label: 'Clinic' },
  { id: 'school', label: 'School' },
  { id: 'garbage', label: 'Garbage' },
  { id: 'parks', label: 'Parks' },
];

function makeIconCanvasTexture(kind: 'power' | 'water' | 'abandoned'): THREE.CanvasTexture {
  const size = 64;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;

  ctx.clearRect(0, 0, size, size);
  ctx.beginPath();
  ctx.arc(32, 32, 26, 0, Math.PI * 2);
  ctx.fillStyle =
    kind === 'power'
      ? '#d97706'
      : kind === 'water'
        ? '#0284c7'
        : '#dc2626';
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();

  ctx.fillStyle = '#ffffff';
  if (kind === 'power') {
    // Lightning bolt
    ctx.beginPath();
    ctx.moveTo(35, 13);
    ctx.lineTo(20, 34);
    ctx.lineTo(31, 34);
    ctx.lineTo(27, 51);
    ctx.lineTo(44, 29);
    ctx.lineTo(33, 29);
    ctx.closePath();
    ctx.fill();
  } else if (kind === 'water') {
    // Water droplet
    ctx.beginPath();
    ctx.moveTo(32, 13);
    ctx.bezierCurveTo(44, 28, 45, 42, 32, 48);
    ctx.bezierCurveTo(19, 42, 20, 28, 32, 13);
    ctx.fill();
  } else {
    // Exclamation / Abandoned mark
    ctx.fillRect(29, 17, 6, 20);
    ctx.fillRect(29, 41, 6, 6);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

const MAX_BADGE_SPRITES = 96;

export class OverlayRenderer {
  public readonly group: THREE.Group;

  private dataBytes = new Uint8Array(TOTAL_CELLS * 4);
  private dataTex: THREE.DataTexture;
  private overlayMesh: THREE.Mesh;
  private overlayGeo: THREE.BufferGeometry;
  private overlayMat: THREE.MeshBasicMaterial;

  private badgeGroup: THREE.Group;
  private powerMat: THREE.SpriteMaterial;
  private waterMat: THREE.SpriteMaterial;
  private abandonedMat: THREE.SpriteMaterial;
  private badgePool: THREE.Sprite[] = [];
  private currentMode: OverlayMode = 'none';
  private meshDirty = true;
  private cachedHeights: Float32Array | null = null;
  private overlayPosBuf = new Float32Array(TOTAL_CELLS * 6 * 3);
  private overlayUvBuf = new Float32Array(TOTAL_CELLS * 6 * 2);
  private lastBadgeSyncSec = -10;
  private activeBadgeCount = 0;
  private disposables: Array<{ dispose: () => void }> = [];

  constructor(scene: THREE.Scene) {
    this.group = new THREE.Group();
    scene.add(this.group);

    this.dataTex = new THREE.DataTexture(
      this.dataBytes,
      GRID_SIZE,
      GRID_SIZE,
      THREE.RGBAFormat,
      THREE.UnsignedByteType
    );
    this.dataTex.colorSpace = THREE.SRGBColorSpace;
    this.dataTex.magFilter = THREE.NearestFilter;
    this.dataTex.minFilter = THREE.NearestFilter;
    this.dataTex.needsUpdate = true;

    this.overlayGeo = new THREE.BufferGeometry();
    this.overlayMat = new THREE.MeshBasicMaterial({
      map: this.dataTex,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });

    this.overlayMesh = new THREE.Mesh(this.overlayGeo, this.overlayMat);
    this.overlayMesh.visible = false;
    this.overlayMesh.renderOrder = 2;
    this.group.add(this.overlayMesh);

    this.badgeGroup = new THREE.Group();
    this.group.add(this.badgeGroup);

    const powerTex = makeIconCanvasTexture('power');
    const waterTex = makeIconCanvasTexture('water');
    const abanTex = makeIconCanvasTexture('abandoned');
    this.powerMat = new THREE.SpriteMaterial({ map: powerTex, depthTest: false });
    this.waterMat = new THREE.SpriteMaterial({ map: waterTex, depthTest: false });
    this.abandonedMat = new THREE.SpriteMaterial({ map: abanTex, depthTest: false });

    for (let i = 0; i < MAX_BADGE_SPRITES; i++) {
      const sp = new THREE.Sprite(this.powerMat);
      sp.scale.set(0.65, 0.65, 1);
      sp.visible = false;
      sp.renderOrder = 5;
      this.badgeGroup.add(sp);
      this.badgePool.push(sp);
    }

    this.disposables.push(
      this.dataTex,
      this.overlayGeo,
      this.overlayMat,
      powerTex,
      waterTex,
      abanTex,
      this.powerMat,
      this.waterMat,
      this.abandonedMat
    );
  }

  public rebuildMeshForTerrain(heights: Float32Array): void {
    this.cachedHeights = heights;
    this.meshDirty = true;
    if (this.currentMode === 'none') {
      return;
    }
    this.flushMeshRebuild(heights);
  }

  private flushMeshRebuild(heights: Float32Array): void {
    this.meshDirty = false;
    const positions = this.overlayPosBuf;
    const uvs = this.overlayUvBuf;
    const half = CELL_SIZE * 0.5;

    let vp = 0;
    let up = 0;
    for (let gz = 0; gz < GRID_SIZE; gz++) {
      for (let gx = 0; gx < GRID_SIZE; gx++) {
        const { x, z } = cellToWorld(gx, gz);
        const y = Math.max(0.05, getCellHeight(heights, gx, gz)) + 0.08;
        const u0 = gx / GRID_SIZE;
        const v0 = gz / GRID_SIZE;
        const u1 = (gx + 1) / GRID_SIZE;
        const v1 = (gz + 1) / GRID_SIZE;

        // Tri 1
        positions[vp++] = x - half; positions[vp++] = y; positions[vp++] = z - half;
        uvs[up++] = u0; uvs[up++] = v0;
        positions[vp++] = x - half; positions[vp++] = y; positions[vp++] = z + half;
        uvs[up++] = u0; uvs[up++] = v1;
        positions[vp++] = x + half; positions[vp++] = y; positions[vp++] = z + half;
        uvs[up++] = u1; uvs[up++] = v1;

        // Tri 2
        positions[vp++] = x - half; positions[vp++] = y; positions[vp++] = z - half;
        uvs[up++] = u0; uvs[up++] = v0;
        positions[vp++] = x + half; positions[vp++] = y; positions[vp++] = z + half;
        uvs[up++] = u1; uvs[up++] = v1;
        positions[vp++] = x + half; positions[vp++] = y; positions[vp++] = z - half;
        uvs[up++] = u1; uvs[up++] = v0;
      }
    }

    const posAttr = this.overlayGeo.getAttribute('position') as THREE.BufferAttribute | undefined;
    const uvAttr = this.overlayGeo.getAttribute('uv') as THREE.BufferAttribute | undefined;
    if (posAttr && uvAttr) {
      posAttr.needsUpdate = true;
      uvAttr.needsUpdate = true;
    } else {
      this.overlayGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      this.overlayGeo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    }
    this.overlayGeo.computeBoundingSphere();
  }

  public syncOverlayTexture(
    mode: OverlayMode,
    heights: Float32Array,
    fieldState: CityFieldState
  ): void {
    const modeChanged = mode !== this.currentMode;
    this.currentMode = mode;

    if (mode === 'none') {
      this.overlayMesh.visible = false;
      fieldState.overlayDirty = false;
      return;
    }

    if (this.meshDirty) {
      this.flushMeshRebuild(this.cachedHeights ?? heights);
    }

    this.overlayMesh.visible = true;
    if (!modeChanged && !fieldState.overlayDirty) return;
    fieldState.overlayDirty = false;

    const bytes = this.dataBytes;
    for (let gz = 0; gz < GRID_SIZE; gz++) {
      for (let gx = 0; gx < GRID_SIZE; gx++) {
        const idx = cellIndex(gx, gz);
        const p = idx * 4;
        if (isWaterCell(heights, gx, gz)) {
          bytes[p] = 0;
          bytes[p + 1] = 0;
          bytes[p + 2] = 0;
          bytes[p + 3] = 0;
          continue;
        }

        let r = 0;
        let g = 0;
        let b = 0;
        let a = 0;

        if (mode === 'traffic') {
          const isRoadCell = fieldState.roadComponents[idx] >= 0;
          if (isRoadCell) {
            const v = Math.max(0, Math.min(1, fieldState.traffic[idx]));
            if (v < 0.5) {
              const t = v * 2;
              r = Math.round(34 + (234 - 34) * t);
              g = Math.round(197 + (179 - 197) * t);
              b = Math.round(94 + (8 - 94) * t);
            } else {
              const t = (v - 0.5) * 2;
              r = Math.round(234 + (239 - 234) * t);
              g = Math.round(179 + (68 - 179) * t);
              b = Math.round(8 + (68 - 8) * t);
            }
            a = 195;
          }
        } else if (mode === 'power') {
          const v = fieldState.powerCoverage[idx];
          if (v >= 0.9) {
            r = 250; g = 204; b = 21; a = 155;
          } else if (v > 0.1) {
            r = 249; g = 115; b = 22; a = 155;
          }
        } else if (mode === 'water') {
          const v = fieldState.waterCoverage[idx];
          if (v >= 0.9) {
            r = 56; g = 189; b = 248; a = 155;
          } else if (v > 0.1) {
            r = 14; g = 116; b = 144; a = 140;
          }
        } else if (mode === 'pollution') {
          const v = fieldState.pollution[idx];
          if (v > 0.03) {
            r = 146; g = 64; b = 14; a = Math.round(40 + v * 175);
          }
        } else if (mode === 'noise') {
          const v = fieldState.noise[idx];
          if (v > 0.04) {
            r = 168; g = 85; b = 247; a = Math.round(35 + v * 175);
          }
        } else if (mode === 'land_value') {
          const v = fieldState.landValue[idx];
          r = Math.round((1 - v) * 210);
          g = Math.round(50 + v * 195);
          b = Math.round(45 + v * 70);
          a = 135;
        } else if (mode === 'happiness') {
          const v = fieldState.happiness[idx];
          r = Math.round((1 - v) * 225);
          g = Math.round(45 + v * 200);
          b = 60;
          a = 135;
        } else {
          const field =
            mode === 'fire'
              ? fieldState.fire
              : mode === 'police'
                ? fieldState.police
                : mode === 'clinic'
                  ? fieldState.clinic
                  : mode === 'school'
                    ? fieldState.school
                    : mode === 'garbage'
                      ? fieldState.garbage
                      : mode === 'transit'
                        ? fieldState.transit
                        : fieldState.park;
          const v = field[idx];
          if (v > 0.03) {
            if (mode === 'fire') { r = 239; g = 68; b = 68; }
            else if (mode === 'police') { r = 59; g = 130; b = 246; }
            else if (mode === 'clinic') { r = 20; g = 184; b = 166; }
            else if (mode === 'school') { r = 245; g = 158; b = 11; }
            else if (mode === 'garbage') { r = 101; g = 163; b = 13; }
            else if (mode === 'transit') { r = 14; g = 165; b = 233; }
            else { r = 34; g = 197; b = 94; }
            a = Math.round(36 + v * 165);
          }
        }

        bytes[p] = r;
        bytes[p + 1] = g;
        bytes[p + 2] = b;
        bytes[p + 3] = a;
      }
    }

    this.dataTex.needsUpdate = true;
  }

  public syncUtilityBadges(
    heights: Float32Array,
    buildings: ReadonlyArray<BuildingRecord>,
    elapsedSec: number,
    reducedMotion: boolean,
    force = false
  ): void {
    if (!force && elapsedSec - this.lastBadgeSyncSec < 0.16) {
      return;
    }
    this.lastBadgeSyncSec = elapsedSec;

    let used = 0;
    const bob = reducedMotion ? 0 : Math.sin(elapsedSec * 3.0) * 0.08;

    for (let i = 0; i < buildings.length && used < MAX_BADGE_SPRITES; i++) {
      const b = buildings[i];
      if (b.hasPower && b.hasWater && !b.abandoned) continue;

      const base = cellToWorld(b.gx, b.gz);
      const offset = b.footprint === 2 ? CELL_SIZE * 0.5 : 0;
      const y = getCellHeight(heights, b.gx, b.gz) + 1.15 + b.level * 0.45 + bob;

      const sp = this.badgePool[used++];
      sp.visible = true;
      sp.position.set(base.x + offset, y, base.z + offset);
      sp.material = b.abandoned
        ? this.abandonedMat
        : !b.hasPower
          ? this.powerMat
          : this.waterMat;
    }

    for (let i = used; i < this.activeBadgeCount; i++) {
      this.badgePool[i].visible = false;
    }
    this.activeBadgeCount = used;
  }

  public dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }
}

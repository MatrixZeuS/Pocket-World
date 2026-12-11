import * as THREE from 'three';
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

const _dummy = new THREE.Object3D();
const _color = new THREE.Color();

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

export function generateRandomSeed(): string {
  const words = ['cedar', 'harbor', 'valley', 'maple', 'river', 'summit', 'meadow', 'haven'];
  const w = words[Math.floor(Math.random() * words.length)];
  const n = Math.floor(100 + Math.random() * 900);
  return `${w}-${n}`;
}

/**
 * Generates a 64x64 procedural heightmap with gentle hills, a river crossing the map,
 * a small lake, and scattered low-poly pines and broadleaf trees.
 */
export function generateTerrain(seed: string): TerrainState {
  const cleanSeed = seed.trim() || 'metropolis-101';
  const seedInt = hashSeedString(cleanSeed);
  const rand = createMulberry32(seedInt);

  const heights = new Float32Array(TOTAL_CELLS);

  // River centerline parameters
  const riverAxisHorizontal = rand() > 0.5;
  const riverBaseOffset = (rand() - 0.5) * 14 + GRID_SIZE * 0.52;
  const riverWaveAmp = 4.5 + rand() * 3.5;
  const riverWaveFreq = 0.085 + rand() * 0.04;
  const riverPhase = rand() * Math.PI * 2;
  const riverHalfWidth = 1.65; // ~3 cells wide -> bridgeable within 4 cells!

  // Small lake center away from exact spawn center
  const lakeGx = Math.floor(GRID_SIZE * (rand() > 0.5 ? 0.24 : 0.76) + (rand() - 0.5) * 5);
  const lakeGz = Math.floor(GRID_SIZE * (rand() > 0.5 ? 0.25 : 0.75) + (rand() - 0.5) * 5);
  const lakeRx = 4.2 + rand() * 1.5;
  const lakeRz = 3.6 + rand() * 1.4;

  for (let gz = 0; gz < GRID_SIZE; gz++) {
    for (let gx = 0; gx < GRID_SIZE; gx++) {
      // Base gentle hills from multi-octave fractal noise
      const nLow = fbm2D(gx * 0.055, gz * 0.055, seedInt, 4); // 0..1
      const nDetail = fbm2D(gx * 0.14 + 21.3, gz * 0.14 - 11.7, seedInt + 55, 2);
      // Keep central plateau comfortable for building while outer hills rise gracefully
      const centerDist = Math.hypot(gx - GRID_SIZE * 0.5, gz - GRID_SIZE * 0.5) / (GRID_SIZE * 0.5);
      const hillBoost = Math.max(0, centerDist - 0.22) * 1.65;
      let h = Math.max(
        WATER_LEVEL + 0.22,
        0.38 + (nLow - 0.42) * (1.8 + hillBoost) + (nDetail - 0.5) * 0.28
      );

      // Carve river crossing the map
      const along = riverAxisHorizontal ? gx : gz;
      const across = riverAxisHorizontal ? gz : gx;
      const centerLine =
        riverBaseOffset +
        Math.sin(along * riverWaveFreq + riverPhase) * riverWaveAmp +
        Math.cos(along * riverWaveFreq * 0.45) * 2.0;
      const distRiver = Math.abs(across - centerLine);

      if (distRiver < riverHalfWidth + 2.8) {
        const bankT = Math.max(0, Math.min(1, (distRiver - riverHalfWidth) / 2.8));
        const smoothBank = bankT * bankT * (3 - 2 * bankT);
        const riverDepth = -0.95;
        h = riverDepth + (h - riverDepth) * smoothBank;
      }

      // Carve small lake
      const ldx = (gx - lakeGx) / lakeRx;
      const ldz = (gz - lakeGz) / lakeRz;
      const lDist = Math.hypot(ldx, ldz);
      if (lDist < 1.45) {
        const lakeT = Math.max(0, Math.min(1, (lDist - 0.72) / 0.73));
        const smoothLake = lakeT * lakeT * (3 - 2 * lakeT);
        const lakeDepth = -1.25;
        h = Math.min(h, lakeDepth + (Math.max(h, 0.3) - lakeDepth) * smoothLake);
      }

      heights[cellIndex(gx, gz)] = Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, h));
    }
  }

  // Scatter instanced pines (higher elevations) and broadleaf trees (lower gentle hills)
  const trees: TreeInstance[] = [];
  const treeGrid = new Uint8Array(TOTAL_CELLS);

  for (let gz = 1; gz < GRID_SIZE - 1; gz++) {
    for (let gx = 1; gx < GRID_SIZE - 1; gx++) {
      if (trees.length >= MAX_TREES) break;
      const idx = cellIndex(gx, gz);
      const h = heights[idx];
      if (h <= WATER_LEVEL + 0.16) continue;
      if (getCellSlope(heights, gx, gz) > SLOPE_LIMIT * 0.95) continue;

      const groveNoise = fbm2D(gx * 0.16 + 7.1, gz * 0.16 + 13.4, seedInt + 409, 2);
      if (groveNoise > 0.56 && rand() > 0.36) {
        treeGrid[idx] = 1;
        const species = h > 1.05 || groveNoise > 0.68 ? 'pine' : 'broad';
        trees.push({
          gx,
          gz,
          species,
          offsetX: (rand() - 0.5) * 0.45,
          offsetZ: (rand() - 0.5) * 0.45,
          scale: 0.78 + rand() * 0.46,
          yaw: rand() * Math.PI * 2,
          tint: rand(),
        });
      }
    }
  }

  return { seed: cleanSeed, heights, trees, treeGrid };
}

export function isWaterCell(heights: Float32Array, gx: number, gz: number): boolean {
  if (!isValidCell(gx, gz)) return true;
  return heights[cellIndex(gx, gz)] <= WATER_LEVEL + 0.04;
}

export function getCellSlope(heights: Float32Array, gx: number, gz: number): number {
  if (!isValidCell(gx, gz)) return 99;
  const h = heights[cellIndex(gx, gz)];
  let maxDiff = 0;
  const dirs = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];
  for (let i = 0; i < dirs.length; i++) {
    const nx = gx + dirs[i][0];
    const nz = gz + dirs[i][1];
    if (isValidCell(nx, nz)) {
      const diff = Math.abs(h - heights[cellIndex(nx, nz)]);
      if (diff > maxDiff) maxDiff = diff;
    }
  }
  return maxDiff;
}

export function getBuildableSlope(heights: Float32Array, gx: number, gz: number): number {
  if (!isValidCell(gx, gz)) return 99;
  const h = heights[cellIndex(gx, gz)];
  let maxDiff = 0;
  const dirs = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];
  for (let i = 0; i < dirs.length; i++) {
    const nx = gx + dirs[i][0];
    const nz = gz + dirs[i][1];
    if (isValidCell(nx, nz)) {
      const nh = Math.max(WATER_LEVEL, heights[cellIndex(nx, nz)]);
      const diff = Math.abs(h - nh);
      if (diff > maxDiff) maxDiff = diff;
    }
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

// --- Three.js Terrain, Water & Instanced Trees Renderer ---

export class TerrainRenderer {
  public readonly group: THREE.Group;
  public readonly chunkMeshes: THREE.Mesh[] = [];
  public readonly waterRaycastPlane: THREE.Mesh;

  private terrainMat: THREE.MeshStandardMaterial;
  private waterGeo: THREE.PlaneGeometry;
  private waterBaseY: Float32Array;
  private waterMesh: THREE.Mesh;
  private foamGeo: THREE.BufferGeometry;
  private foamMesh: THREE.Mesh;

  private trunkMesh: THREE.InstancedMesh;
  private pineMesh: THREE.InstancedMesh;
  private broadMesh: THREE.InstancedMesh;

  private disposables: Array<{ dispose: () => void }> = [];

  constructor(scene: THREE.Scene) {
    this.group = new THREE.Group();
    scene.add(this.group);

    this.terrainMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.88,
      metalness: 0.0,
      flatShading: true,
    });
    this.disposables.push(this.terrainMat);

    // 4x4 = 16 chunks of 16x16 cells
    const totalVertsPerChunk = CHUNK_SIZE * CHUNK_SIZE * 6;
    for (let cz = 0; cz < CHUNKS_PER_AXIS; cz++) {
      for (let cx = 0; cx < CHUNKS_PER_AXIS; cx++) {
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(totalVertsPerChunk * 3), 3));
        geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(totalVertsPerChunk * 3), 3));
        const mesh = new THREE.Mesh(geo, this.terrainMat);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        this.group.add(mesh);
        this.chunkMeshes.push(mesh);
        this.disposables.push(geo);
      }
    }

    // Animated Water Plane spanning map + horizon skirt
    this.waterGeo = new THREE.PlaneGeometry(GRID_SIZE * CELL_SIZE * 3.5, GRID_SIZE * CELL_SIZE * 3.5, 64, 64);
    this.waterGeo.rotateX(-Math.PI / 2);
    const pos = this.waterGeo.attributes.position;
    this.waterBaseY = new Float32Array(pos.count);
    for (let i = 0; i < pos.count; i++) {
      this.waterBaseY[i] = pos.getY(i);
    }
    const waterMat = new THREE.MeshStandardMaterial({
      color: PALETTE.waterSurface,
      roughness: 0.22,
      metalness: 0.08,
      flatShading: true,
      transparent: true,
      opacity: 0.84,
    });
    this.waterMesh = new THREE.Mesh(this.waterGeo, waterMat);
    this.waterMesh.position.y = WATER_LEVEL;
    this.waterMesh.receiveShadow = true;
    this.group.add(this.waterMesh);
    this.disposables.push(this.waterGeo, waterMat);

    // Shore foam geometry (rebuilt with shoreline tiles)
    this.foamGeo = new THREE.BufferGeometry();
    const foamMat = new THREE.MeshBasicMaterial({
      color: PALETTE.waterFoam,
      transparent: true,
      opacity: 0.52,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    this.foamMesh = new THREE.Mesh(this.foamGeo, foamMat);
    this.foamMesh.position.y = WATER_LEVEL + 0.03;
    this.group.add(this.foamMesh);
    this.disposables.push(this.foamGeo, foamMat);

    // Invisible water raycast fallback plane
    const rayGeo = new THREE.PlaneGeometry(GRID_SIZE * CELL_SIZE + 8, GRID_SIZE * CELL_SIZE + 8);
    rayGeo.rotateX(-Math.PI / 2);
    const rayMat = new THREE.MeshBasicMaterial({ visible: false });
    this.waterRaycastPlane = new THREE.Mesh(rayGeo, rayMat);
    this.waterRaycastPlane.position.y = WATER_LEVEL;
    this.group.add(this.waterRaycastPlane);
    this.disposables.push(rayGeo, rayMat);

    // Instanced Trees (trunk + pine cone + broadleaf canopy)
    const trunkGeo = new THREE.CylinderGeometry(0.06, 0.1, 0.42, 6);
    trunkGeo.translate(0, 0.21, 0);
    const trunkMat = new THREE.MeshStandardMaterial({
      color: PALETTE.treeBark,
      roughness: 0.92,
      flatShading: true,
    });
    this.trunkMesh = new THREE.InstancedMesh(trunkGeo, trunkMat, MAX_TREES);
    this.trunkMesh.castShadow = true;
    this.trunkMesh.receiveShadow = true;
    this.trunkMesh.frustumCulled = false;
    this.trunkMesh.count = 0;

    const pineGeo = new THREE.ConeGeometry(0.32, 0.78, 6);
    pineGeo.translate(0, 0.64, 0);
    const foliageMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.84,
      flatShading: true,
    });
    this.pineMesh = new THREE.InstancedMesh(pineGeo, foliageMat, MAX_TREES);
    this.pineMesh.castShadow = true;
    this.pineMesh.frustumCulled = false;
    this.pineMesh.count = 0;

    const broadGeo = new THREE.IcosahedronGeometry(0.31, 0);
    broadGeo.translate(0, 0.54, 0);
    this.broadMesh = new THREE.InstancedMesh(broadGeo, foliageMat, MAX_TREES);
    this.broadMesh.castShadow = true;
    this.broadMesh.frustumCulled = false;
    this.broadMesh.count = 0;

    this.group.add(this.trunkMesh, this.pineMesh, this.broadMesh);
    this.disposables.push(trunkGeo, trunkMat, pineGeo, broadGeo, foliageMat);
  }

  public rebuildDirtyChunks(chunkIndices: Set<number>, terrain: TerrainState): void {
    const half = (GRID_SIZE - 1) / 2;
    const halfCell = CELL_SIZE * 0.5;
    const heights = terrain.heights;

    const cGrassA = new THREE.Color(PALETTE.grassLight);
    const cGrassB = new THREE.Color(PALETTE.grassMid);
    const cHill = new THREE.Color(PALETTE.grassHill);
    const cSand = new THREE.Color(PALETTE.sandShore);
    const cRock = new THREE.Color(PALETTE.rockSlope);
    const cBed = new THREE.Color(PALETTE.riverBed);

    for (const cIdx of chunkIndices) {
      const mesh = this.chunkMeshes[cIdx];
      if (!mesh) continue;
      const cx = cIdx % CHUNKS_PER_AXIS;
      const cz = Math.floor(cIdx / CHUNKS_PER_AXIS);
      const startX = cx * CHUNK_SIZE;
      const startZ = cz * CHUNK_SIZE;

      const posAttr = mesh.geometry.attributes.position as THREE.BufferAttribute;
      const colAttr = mesh.geometry.attributes.color as THREE.BufferAttribute;
      const posArr = posAttr.array as Float32Array;
      const colArr = colAttr.array as Float32Array;
      let vOffset = 0;

      for (let lz = 0; lz < CHUNK_SIZE; lz++) {
        for (let lx = 0; lx < CHUNK_SIZE; lx++) {
          const gx = startX + lx;
          const gz = startZ + lz;
          const idx = cellIndex(gx, gz);
          const hCenter = heights[idx];
          const slope = getCellSlope(heights, gx, gz);

          const x0 = (gx - half) * CELL_SIZE - halfCell;
          const x1 = x0 + CELL_SIZE;
          const z0 = (gz - half) * CELL_SIZE - halfCell;
          const z1 = z0 + CELL_SIZE;

          const h00 = getCornerHeight(heights, gx, gz);
          const h10 = getCornerHeight(heights, gx + 1, gz);
          const h01 = getCornerHeight(heights, gx, gz + 1);
          const h11 = getCornerHeight(heights, gx + 1, gz + 1);

          if (hCenter <= WATER_LEVEL + 0.02) {
            _color.copy(cBed);
          } else if (hCenter <= WATER_LEVEL + 0.17) {
            _color.copy(cSand);
          } else if (slope > SLOPE_LIMIT) {
            _color.copy(cRock);
          } else if (hCenter > 1.35) {
            _color.copy(cGrassB).lerp(cHill, Math.min(1, (hCenter - 1.35) * 0.45));
          } else {
            const checker = ((gx * 5 + gz * 11) % 4) / 3;
            _color.copy(cGrassA).lerp(cGrassB, checker * 0.65);
          }

          const coords = [
            x0, h00, z0,
            x0, h01, z1,
            x1, h11, z1,
            x0, h00, z0,
            x1, h11, z1,
            x1, h10, z0,
          ];

          for (let k = 0; k < 6; k++) {
            const base = (vOffset + k) * 3;
            posArr[base] = coords[k * 3];
            posArr[base + 1] = coords[k * 3 + 1];
            posArr[base + 2] = coords[k * 3 + 2];
            colArr[base] = _color.r;
            colArr[base + 1] = _color.g;
            colArr[base + 2] = _color.b;
          }
          vOffset += 6;
        }
      }

      posAttr.needsUpdate = true;
      colAttr.needsUpdate = true;
      mesh.geometry.computeVertexNormals();
      mesh.geometry.computeBoundingSphere();
    }

    this.rebuildShoreFoam(terrain.heights);
  }

  private rebuildShoreFoam(heights: Float32Array): void {
    const verts: number[] = [];
    for (let gz = 0; gz < GRID_SIZE; gz++) {
      for (let gx = 0; gx < GRID_SIZE; gx++) {
        if (!isWaterCell(heights, gx, gz)) continue;
        const { x, z } = cellToWorld(gx, gz);
        const h = CELL_SIZE * 0.5;
        const t = 0.14;

        // Check cardinal neighbors for land adjacency -> emit subtle shore foam strip
        if (isValidCell(gx, gz - 1) && !isWaterCell(heights, gx, gz - 1)) {
          verts.push(x - h, 0, z - h, x - h, 0, z - h + t, x + h, 0, z - h + t);
          verts.push(x - h, 0, z - h, x + h, 0, z - h + t, x + h, 0, z - h);
        }
        if (isValidCell(gx, gz + 1) && !isWaterCell(heights, gx, gz + 1)) {
          verts.push(x - h, 0, z + h - t, x - h, 0, z + h, x + h, 0, z + h);
          verts.push(x - h, 0, z + h - t, x + h, 0, z + h, x + h, 0, z + h - t);
        }
        if (isValidCell(gx - 1, gz) && !isWaterCell(heights, gx - 1, gz)) {
          verts.push(x - h, 0, z - h, x - h, 0, z + h, x - h + t, 0, z + h);
          verts.push(x - h, 0, z - h, x - h + t, 0, z + h, x - h + t, 0, z - h);
        }
        if (isValidCell(gx + 1, gz) && !isWaterCell(heights, gx + 1, gz)) {
          verts.push(x + h - t, 0, z - h, x + h - t, 0, z + h, x + h, 0, z + h);
          verts.push(x + h - t, 0, z - h, x + h, 0, z + h, x + h, 0, z - h);
        }
      }
    }

    this.foamGeo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    this.foamGeo.computeBoundingSphere();
  }

  public syncTrees(terrain: TerrainState): void {
    const count = Math.min(MAX_TREES, terrain.trees.length);
    this.trunkMesh.count = count;

    let pineIdx = 0;
    let broadIdx = 0;

    const cPineA = new THREE.Color(PALETTE.treePine);
    const cPineB = new THREE.Color(0x2f5a42);
    const cBroadA = new THREE.Color(PALETTE.treeBroad);
    const cBroadB = new THREE.Color(0x70ad6d);

    for (let i = 0; i < count; i++) {
      const t = terrain.trees[i];
      const { x, z } = cellToWorld(t.gx, t.gz);
      const y = getCellHeight(terrain.heights, t.gx, t.gz);

      _dummy.position.set(x + t.offsetX, y - 0.02, z + t.offsetZ);
      _dummy.rotation.set(0, t.yaw, 0);
      _dummy.scale.setScalar(t.scale);
      _dummy.updateMatrix();
      this.trunkMesh.setMatrixAt(i, _dummy.matrix);

      if (t.species === 'pine') {
        this.pineMesh.setMatrixAt(pineIdx, _dummy.matrix);
        _color.copy(cPineA).lerp(cPineB, t.tint);
        this.pineMesh.setColorAt(pineIdx, _color);
        pineIdx++;
      } else {
        this.broadMesh.setMatrixAt(broadIdx, _dummy.matrix);
        _color.copy(cBroadA).lerp(cBroadB, t.tint);
        this.broadMesh.setColorAt(broadIdx, _color);
        broadIdx++;
      }
    }

    this.pineMesh.count = pineIdx;
    this.broadMesh.count = broadIdx;
    this.trunkMesh.instanceMatrix.needsUpdate = true;
    this.pineMesh.instanceMatrix.needsUpdate = true;
    this.broadMesh.instanceMatrix.needsUpdate = true;
    if (this.pineMesh.instanceColor) this.pineMesh.instanceColor.needsUpdate = true;
    if (this.broadMesh.instanceColor) this.broadMesh.instanceColor.needsUpdate = true;
  }

  public update(elapsedSec: number, reducedMotion: boolean): void {
    if (reducedMotion) return;
    const pos = this.waterGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vz = pos.getZ(i);
      const wave =
        Math.sin(vx * 0.22 + elapsedSec * 1.1) * 0.05 +
        Math.cos(vz * 0.19 + elapsedSec * 0.85) * 0.04;
      pos.setY(i, this.waterBaseY[i] + wave);
    }
    pos.needsUpdate = true;
    const foamMat = this.foamMesh.material as THREE.MeshBasicMaterial;
    foamMat.opacity = 0.42 + Math.sin(elapsedSec * 1.6) * 0.12;
  }

  public dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }
}

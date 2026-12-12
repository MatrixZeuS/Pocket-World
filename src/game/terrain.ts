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
import type { AssetManager } from './assetManager';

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

const MAX_NEAR_GRASS = 420;
const MAX_NEAR_FLOWERS = 160;
const NEAR_FLORA_RADIUS = 13;

function buildGrassTuftGeometry(): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  // 3 crossed tapered blades anchored at y = 0
  const verts = new Float32Array([
    // Blade A
    -0.045, 0.0, 0.0,   0.045, 0.0, 0.0,   0.01, 0.16, 0.02,
    // Blade B (rotated ~60 deg)
    -0.025, 0.0, -0.04, 0.025, 0.0, 0.04,  -0.02, 0.14, 0.01,
    // Blade C (rotated ~-60 deg)
    0.025, 0.0, -0.04, -0.025, 0.0, 0.04,  0.02, 0.13, -0.02,
  ]);
  const uvs = new Float32Array([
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
  const geo = new THREE.BufferGeometry();
  // 2 small angled petals + elevated blossom diamond
  const verts = new Float32Array([
    // Stem / leaves
    -0.03, 0.0, 0.0,   0.03, 0.0, 0.0,   0.0, 0.15, 0.01,
    0.0, 0.0, -0.03,   0.0, 0.0, 0.03,   0.01, 0.14, 0.0,
    // Blossom top
    -0.04, 0.14, 0.0,  0.04, 0.14, 0.0,  0.0, 0.17, 0.04,
    -0.04, 0.14, 0.0,  0.0, 0.17, -0.04, 0.04, 0.14, 0.0,
  ]);
  const uvs = new Float32Array([
    0, 0, 1, 0, 0.5, 0.7,
    0, 0, 1, 0, 0.5, 0.7,
    0, 1, 1, 1, 0.5, 1,
    0, 1, 0.5, 1, 1, 1,
  ]);
  geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  return geo;
}

// --- Three.js Terrain, Depth Water, Wind Trees & Near-Camera Flora Renderer ---

export class TerrainRenderer {
  public readonly group: THREE.Group;
  public readonly chunkMeshes: THREE.Mesh[] = [];
  public readonly waterRaycastPlane: THREE.Mesh;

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
      roughness: 0.88,
      metalness: 0.0,
      flatShading: true,
    });
    this.terrainMat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.terrainUniforms);

      shader.vertexShader =
        'varying vec3 vTerrainWorldPos;\n' +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
           vTerrainWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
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
             vec3 tmCross = cross(dFdx(vTerrainWorldPos), dFdy(vTerrainWorldPos));
             float tmCrossLen = length(tmCross);
             vec3 tmFaceN = tmCrossLen > 0.0001 ? tmCross / tmCrossLen : vec3(0.0, 1.0, 0.0);
             if (tmFaceN.y < 0.0) tmFaceN = -tmFaceN;
             float tmCliffW = smoothstep(0.20, 0.48, 1.0 - clamp(tmFaceN.y, 0.0, 1.0));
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

    // Depth-aware custom Water Shader (shallow->deep gradient, animated waves, shoreline foam, Fresnel sky tint, sun glints)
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

    this.waterGeo = new THREE.PlaneGeometry(GRID_SIZE * CELL_SIZE * 3.5, GRID_SIZE * CELL_SIZE * 3.5, 72, 72);
    this.waterGeo.rotateX(-Math.PI / 2);

    this.waterMat = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.merge([
        THREE.UniformsLib.fog,
        {
          uTime: { value: 0 },
          uReducedMotion: { value: 0 },
          uDepthTex: { value: this.waterDepthTex },
          uGridSpan: { value: GRID_SIZE * CELL_SIZE },
          uSkyColor: { value: new THREE.Color(0xcde7f7) },
          uSunDir: { value: new THREE.Vector3(0.6, 0.7, 0.35).normalize() },
          uSunColor: { value: new THREE.Color(0xfff1d6) },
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
        varying vec3 vWaterNormal;

        void main() {
          vec4 worldBase = modelMatrix * vec4(position, 1.0);
          float motion = 1.0 - uReducedMotion;
          float t = uTime * motion;
          float wx = worldBase.x;
          float wz = worldBase.z;

          float w1 = sin(wx * 0.42 + t * 1.15) * 0.042;
          float w2 = cos(wz * 0.36 + t * 0.88) * 0.036;
          float w3 = sin((wx + wz) * 0.72 - t * 1.45) * 0.015;
          float waveY = (w1 + w2 + w3) * motion;

          float dwdx = (0.42 * cos(wx * 0.42 + t * 1.15) * 0.042 + 0.72 * cos((wx + wz) * 0.72 - t * 1.45) * 0.015) * motion;
          float dwdz = (-0.36 * sin(wz * 0.36 + t * 0.88) * 0.036 + 0.72 * cos((wx + wz) * 0.72 - t * 1.45) * 0.015) * motion;

          vec3 displaced = position + vec3(0.0, waveY, 0.0);
          vec4 mvPosition = modelViewMatrix * vec4(displaced, 1.0);
          vWaterWorldPos = (modelMatrix * vec4(displaced, 1.0)).xyz;
          vWaterNormal = normalize(vec3(-dwdx * 2.4, 1.0, -dwdz * 2.4));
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
        uniform float uNightFactor;
        uniform float uRainFactor;

        varying vec3 vWaterWorldPos;
        varying vec3 vWaterNormal;

        void main() {
          float halfSpan = uGridSpan * 0.5;
          float inside = step(abs(vWaterWorldPos.x), halfSpan) * step(abs(vWaterWorldPos.z), halfSpan);
          vec2 depthUv = clamp(vWaterWorldPos.xz / uGridSpan + 0.5, 0.002, 0.998);
          float sampledDepth = texture2D(uDepthTex, depthUv).r;
          float depth = mix(0.88, sampledDepth, inside);

          vec3 shallowCol = mix(vec3(0.32, 0.79, 0.84), vec3(0.10, 0.25, 0.36), uNightFactor * 0.82);
          vec3 deepCol = mix(vec3(0.11, 0.38, 0.57), vec3(0.04, 0.11, 0.22), uNightFactor * 0.86);
          shallowCol = mix(shallowCol, deepCol * 1.08, uRainFactor * 0.4);

          vec3 baseCol = mix(shallowCol, deepCol, smoothstep(0.05, 0.78, depth));

          float t = uTime * (1.0 - uReducedMotion);
          float micro = sin(vWaterWorldPos.x * 2.4 + t * 1.5) * cos(vWaterWorldPos.z * 2.2 - t * 1.15);
          vec3 N = normalize(vWaterNormal + vec3(micro * 0.035, 0.0, -micro * 0.035));
          vec3 V = normalize(cameraPosition - vWaterWorldPos);

          // Fresnel sky reflection tint
          float fresnel = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 3.0);
          vec3 col = mix(baseCol, uSkyColor * 0.96, clamp(fresnel * 0.62, 0.0, 0.68));

          // Animated shoreline foam where terrain approaches water surface
          float shoreBand = (1.0 - smoothstep(0.01, 0.28, depth)) * inside;
          float foamRipple = sin(depth * 34.0 - t * 2.3 + sin(vWaterWorldPos.x * 2.1 + vWaterWorldPos.z * 1.9) * 1.4);
          float foamEdge = smoothstep(0.0, 0.08, depth) * shoreBand;
          float foam = clamp(shoreBand * 0.45 + smoothstep(0.2, 0.85, foamRipple) * foamEdge * 0.65, 0.0, 0.9);
          vec3 foamCol = mix(vec3(0.92, 0.98, 1.0), vec3(0.55, 0.66, 0.78), uNightFactor * 0.65);
          col = mix(col, foamCol, foam);

          // Crisp solar specular glints
          vec3 L = normalize(uSunDir);
          vec3 H = normalize(L + V);
          float spec = pow(max(dot(N, H), 0.0), 88.0) * (1.0 - uNightFactor * 0.72) * (1.0 - uRainFactor * 0.72);
          col += uSunColor * spec * 1.05;

          float alpha = clamp(mix(0.76, 0.92, smoothstep(0.05, 0.7, depth)) + foam * 0.16 + fresnel * 0.12, 0.74, 0.96);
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

    // Instanced Trees (trunk + wind-swaying pine & broadleaf foliage)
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
    foliageMat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.windUniforms);
      shader.vertexShader =
        'uniform float uTreeTime;\nuniform float uWindStrength;\nuniform float uReducedMotion;\n' +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
           float tmSwayAllow = 1.0 - uReducedMotion;
           float tmTopW = max(0.0, transformed.y - 0.32);
           vec3 tmAnchor = vec3(0.0);
           #ifdef USE_INSTANCING
             tmAnchor = instanceMatrix[3].xyz;
           #endif
           float tmGust = sin(uTreeTime * 1.45 + tmAnchor.x * 0.55 + tmAnchor.z * 0.42);
           float tmCrossGust = cos(uTreeTime * 1.12 + tmAnchor.z * 0.58 - tmAnchor.x * 0.31);
           transformed.x += tmGust * 0.045 * tmTopW * uWindStrength * tmSwayAllow;
           transformed.z += tmCrossGust * 0.036 * tmTopW * uWindStrength * tmSwayAllow;`
        );
    };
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

    // Near-camera instanced grass tufts & wildflowers (cull-updated around camera target)
    const grassGeo = buildGrassTuftGeometry();
    const flowerGeo = buildFlowerClusterGeometry();
    const floraMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.88,
      flatShading: true,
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

    this.group.add(this.trunkMesh, this.pineMesh, this.broadMesh, this.nearGrassMesh, this.nearFlowerMesh);
    this.disposables.push(
      trunkGeo,
      trunkMat,
      pineGeo,
      broadGeo,
      foliageMat,
      grassGeo,
      flowerGeo,
      floraMat
    );
  }

  private updateWaterDepthTexture(heights: Float32Array): void {
    for (let i = 0; i < TOTAL_CELLS; i++) {
      const depth = Math.max(0, Math.min(1, (WATER_LEVEL + 0.05 - heights[i]) / 1.35));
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

    this.updateWaterDepthTexture(terrain.heights);
    this.floraDirty = true;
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
    this.nearGrassMesh.visible = true;
    this.nearFlowerMesh.visible = true;

    const moved =
      Number.isNaN(this.lastFloraTargetX) ||
      Math.hypot(targetX - this.lastFloraTargetX, targetZ - this.lastFloraTargetZ) > 1.45;
    if (!moved && !this.floraDirty) return;

    this.lastFloraTargetX = targetX;
    this.lastFloraTargetZ = targetZ;
    this.floraDirty = false;

    const center = worldToCell(targetX, targetZ);
    const minGx = Math.max(0, center.gx - NEAR_FLORA_RADIUS);
    const maxGx = Math.min(GRID_SIZE - 1, center.gx + NEAR_FLORA_RADIUS);
    const minGz = Math.max(0, center.gz - NEAR_FLORA_RADIUS);
    const maxGz = Math.min(GRID_SIZE - 1, center.gz + NEAR_FLORA_RADIUS);

    const grassColorA = new THREE.Color(0x88c76c);
    const grassColorB = new THREE.Color(0x63a355);
    const flowerPalette = [0xfde047, 0xf9a8d4, 0x93c5fd, 0xffffff, 0xfdba74];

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
            _color.copy(grassColorA).lerp(grassColorB, subH);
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
    this.nearGrassMesh.instanceMatrix.needsUpdate = true;
    if (this.nearGrassMesh.instanceColor) this.nearGrassMesh.instanceColor.needsUpdate = true;

    this.nearFlowerMesh.count = fCount;
    this.nearFlowerMesh.instanceMatrix.needsUpdate = true;
    if (this.nearFlowerMesh.instanceColor) this.nearFlowerMesh.instanceColor.needsUpdate = true;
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
    this.terrainUniforms.uTexStrength.value = cfg.enabled && anyColorLoaded ? 0.44 : 0.0;
    this.terrainUniforms.uBumpStrength.value =
      cfg.enabled && (grassBump || rockBump) ? 0.025 : 0.0;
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

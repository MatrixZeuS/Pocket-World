import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

export const MODELS_BASE_URL = `${import.meta.env?.BASE_URL ?? '/'}models/`;

export type ModelStatus = 'pending' | 'requested' | 'loaded' | 'failed';

export interface ModelDebugEntry {
  id: string;
  pack: 'suburban' | 'commercial' | 'industrial' | 'roads';
  url: string;
  status: ModelStatus;
  httpStatus: number | null;
  error: string | null;
  triangles: number;
  bboxSize: [number, number, number] | null;
  instancesPlaced: number;
}

export interface BuildingFallbackSummary {
  zoneLabel: string;
  modelCount: number;
  fallbackCount: number;
  fallbackReason: string | null;
}

export interface ModelLoadingState {
  active: boolean;
  progress: number;
  loaded: number;
  total: number;
  failedCount: number;
  errorMessage: string | null;
  strictError: string | null;
}

export interface CoreModelDef {
  id: string;
  pack: 'suburban' | 'commercial' | 'industrial' | 'roads';
  file: string;
}

export const CORE_MODEL_DEFS: readonly CoreModelDef[] = [
  // Suburban (Res Low)
  { id: 'suburban/building-type-a', pack: 'suburban', file: 'building-type-a.glb' },
  { id: 'suburban/building-type-b', pack: 'suburban', file: 'building-type-b.glb' },
  { id: 'suburban/building-type-c', pack: 'suburban', file: 'building-type-c.glb' },
  { id: 'suburban/building-type-d', pack: 'suburban', file: 'building-type-d.glb' },
  { id: 'suburban/building-type-e', pack: 'suburban', file: 'building-type-e.glb' },
  // Commercial (Com Low & Com High / Res High)
  { id: 'commercial/building-a', pack: 'commercial', file: 'building-a.glb' },
  { id: 'commercial/building-b', pack: 'commercial', file: 'building-b.glb' },
  { id: 'commercial/building-c', pack: 'commercial', file: 'building-c.glb' },
  { id: 'commercial/building-skyscraper-a', pack: 'commercial', file: 'building-skyscraper-a.glb' },
  { id: 'commercial/building-skyscraper-b', pack: 'commercial', file: 'building-skyscraper-b.glb' },
  { id: 'commercial/building-skyscraper-c', pack: 'commercial', file: 'building-skyscraper-c.glb' },
  // Industrial
  { id: 'industrial/building-a', pack: 'industrial', file: 'building-a.glb' },
  { id: 'industrial/building-b', pack: 'industrial', file: 'building-b.glb' },
  { id: 'industrial/building-c', pack: 'industrial', file: 'building-c.glb' },
  { id: 'industrial/building-d', pack: 'industrial', file: 'building-d.glb' },
  // Roads
  { id: 'roads/road-straight', pack: 'roads', file: 'road-straight.glb' },
  { id: 'roads/road-bend', pack: 'roads', file: 'road-bend.glb' },
  { id: 'roads/road-intersection', pack: 'roads', file: 'road-intersection.glb' },
  { id: 'roads/road-crossroad', pack: 'roads', file: 'road-crossroad.glb' },
  { id: 'roads/road-end', pack: 'roads', file: 'road-end.glb' },
];

function countSceneTriangles(root: THREE.Object3D): number {
  let tris = 0;
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.isMesh && mesh.geometry) {
      const geo = mesh.geometry;
      if (geo.index) {
        tris += Math.floor(geo.index.count / 3);
      } else if (geo.attributes.position) {
        tris += Math.floor(geo.attributes.position.count / 3);
      }
    }
  });
  return tris;
}

export class ModelManager {
  private loader = new GLTFLoader();
  private scenes = new Map<string, THREE.Group>();
  private entries = new Map<string, ModelDebugEntry>();
  private loggedWarnings = new Set<string>();
  private listeners = new Set<(state: ModelLoadingState) => void>();

  public readonly debugMode: boolean;
  public readonly strictMode: boolean;

  private state: ModelLoadingState = {
    active: false,
    progress: 0,
    loaded: 0,
    total: CORE_MODEL_DEFS.length,
    failedCount: 0,
    errorMessage: null,
    strictError: null,
  };

  constructor() {
    const params =
      typeof window !== 'undefined'
        ? new URLSearchParams(window.location.search)
        : new URLSearchParams();
    const mParam = params.get('models');
    this.debugMode = mParam === 'debug';
    this.strictMode = mParam === 'strict';

    for (const def of CORE_MODEL_DEFS) {
      this.entries.set(def.id, {
        id: def.id,
        pack: def.pack,
        url: `${MODELS_BASE_URL}${def.pack}/${def.file}`,
        status: 'pending',
        httpStatus: null,
        error: null,
        triangles: 0,
        bboxSize: null,
        instancesPlaced: 0,
      });
    }
  }

  public subscribe(fn: (state: ModelLoadingState) => void): () => void {
    this.listeners.add(fn);
    fn({ ...this.state });
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    const snap = { ...this.state };
    for (const fn of this.listeners) fn(snap);
  }

  public warnFallbackOnce(modelId: string, reason: string): void {
    const key = `${modelId}::${reason}`;
    if (this.loggedWarnings.has(key)) return;
    this.loggedWarnings.add(key);
    console.warn(`[Models] Fallback for "${modelId}": ${reason}`);
  }

  public getModelScene(id: string): THREE.Group | null {
    return this.scenes.get(id) ?? null;
  }

  public getDebugEntries(): ModelDebugEntry[] {
    return Array.from(this.entries.values());
  }

  public getState(): ModelLoadingState {
    return { ...this.state };
  }

  public async loadAllModels(): Promise<void> {
    this.state = {
      active: true,
      progress: 0,
      loaded: 0,
      total: CORE_MODEL_DEFS.length,
      failedCount: 0,
      errorMessage: null,
      strictError: null,
    };
    this.emit();

    let completed = 0;
    let failedCount = 0;

    await Promise.all(
      CORE_MODEL_DEFS.map(async (def) => {
        const entry = this.entries.get(def.id)!;
        entry.status = 'requested';
        entry.error = null;
        entry.httpStatus = null;

        try {
          const resp = await fetch(entry.url);
          entry.httpStatus = resp.status;
          if (!resp.ok) {
            throw new Error(`HTTP ${resp.status} ${resp.statusText}`);
          }
          const buf = await resp.arrayBuffer();
          const gltf = await this.loader.parseAsync(buf, `${MODELS_BASE_URL}${def.pack}/`);
          const box = new THREE.Box3().setFromObject(gltf.scene);
          const size = new THREE.Vector3();
          box.getSize(size);

          entry.status = 'loaded';
          entry.triangles = countSceneTriangles(gltf.scene);
          entry.bboxSize = [
            Number(size.x.toFixed(3)),
            Number(size.y.toFixed(3)),
            Number(size.z.toFixed(3)),
          ];
          this.scenes.set(def.id, gltf.scene);
        } catch (err) {
          failedCount++;
          const msg = err instanceof Error ? err.message : String(err);
          entry.status = 'failed';
          entry.error = msg;
          this.warnFallbackOnce(def.id, msg);
        } finally {
          completed++;
          this.state = {
            ...this.state,
            loaded: completed,
            progress: completed / Math.max(1, CORE_MODEL_DEFS.length),
            failedCount,
          };
          this.emit();
        }
      })
    );

    const errMsg =
      failedCount > 0 ? "Couldn't load building models. Using the simple look." : null;
    this.state = {
      active: false,
      progress: 1,
      loaded: CORE_MODEL_DEFS.length,
      total: CORE_MODEL_DEFS.length,
      failedCount,
      errorMessage: errMsg,
      strictError:
        this.strictMode && failedCount > 0
          ? `Strict model mode: ${failedCount} model(s) failed to load.`
          : null,
    };
    this.emit();
  }

  public dispose(): void {
    this.scenes.forEach((scene) => {
      scene.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.isMesh) {
          mesh.geometry?.dispose();
          if (Array.isArray(mesh.material)) {
            mesh.material.forEach((m) => m.dispose());
          } else {
            mesh.material?.dispose();
          }
        }
      });
    });
    this.scenes.clear();
    this.listeners.clear();
  }
}

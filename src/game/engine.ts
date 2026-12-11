import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { CityAudio } from './audio';
import {
  BuildingRenderer,
  findBuildingAtCell,
  getBuildingDisplayName,
  removeBuildingsAtCells,
  removeInvalidZonedBuildings,
} from './buildings';
import { CityCamera } from './camera';
import {
  CityFieldState,
  CityMetricsSummary,
  GameMode,
  MonthlyBudgetRecord,
  TaxRates,
  buildBuildingFixHint,
  createCityFieldState,
  isMilestoneUnlocked,
  markRoadNetworkDirty,
  resetCityFieldState,
} from './cityModel';
import {
  AUTOSAVE_INTERVAL_MS,
  MAX_PIXEL_RATIO_DESKTOP,
  MAX_PIXEL_RATIO_TOUCH,
  MILESTONES,
  MilestoneDef,
  MilestoneId,
  TOTAL_CELLS,
} from './constants';
import {
  FACILITY_DEFS,
  FacilityRenderer,
  canPlaceFacility,
  findFacilityAtCell,
  placeFacility,
  removeFacilitiesAtCells,
} from './facilities';
import { CitySnapshot, UndoRedoHistory } from './history';
import { ActiveToolState, CityInputController } from './input';
import { OverlayMode, OverlayRenderer } from './overlays';
import {
  ROAD_NONE,
  RoadPlanResult,
  RoadRenderer,
  applyRoadPlan,
  bulldozeRoadCell,
  computeRoadLineCells,
  planRoadStroke,
  roadCodeToKind,
} from './roads';
import {
  CityWorldData,
  createNewCityWorld,
  exportCitySaveJson,
  loadCitySaveFromStorage,
  parseAndValidateCitySaveJson,
  persistCitySaveToStorage,
} from './save';
import {
  DemandMeters,
  SimSpeed,
  formatSimDate,
  getNightFactor,
  recomputeCitySimulationNow,
  stepSimulation,
} from './sim';
import {
  TerrainRenderer,
  allChunkIndices,
  cellIndex,
  getCellHeight,
  getDirtyChunksForCells,
  isValidCell,
  isWaterCell,
} from './terrain';
import {
  ZONE_NONE,
  ZonePreviewCell,
  ZoneRenderer,
  applyZoneCells,
  bulldozeZoneCell,
  computeRoadProximityMask,
  getZoneBrushCells,
  getZoneLabel,
  getZoneRectCells,
  previewZoneCells,
  zoneTypeToCode,
} from './zones';

export interface InspectedCellInfo {
  gx: number;
  gz: number;
  title: string;
  subtitle: string;
  zoneLabel: string;
  level: number | null;
  footprint: string | null;
  elevation: number;
  residents?: number;
  jobs?: number;
  happiness?: number;
  landValue?: number;
  hasPower?: boolean;
  hasWater?: boolean;
  abandoned?: boolean;
  fixHint?: string;
}

export interface DevDebugStats {
  fps: number;
  drawCalls: number;
  triangles: number;
}

export interface CityHudSnapshot {
  treasury: number;
  population: number;
  dateText: string;
  simSpeed: SimSpeed;
  dayTime: number;
  nightFactor: number;
  mode: GameMode;
  sandbox: boolean;
  negativeMonths: number;
  demand: DemandMeters;
  metrics: CityMetricsSummary;
  taxRates: TaxRates;
  serviceBudgetPct: number;
  budgetHistory: MonthlyBudgetRecord[];
  unlockedMilestones: MilestoneId[];
  milestoneBanner: MilestoneDef | null;
  overlayMode: OverlayMode;
  advisorTips: string[];
  advisorDismissed: boolean;
  seed: string;
  canUndo: boolean;
  canRedo: boolean;
  buildingCount: number;
  facilityCount: number;
  roadCount: number;
  zonedCount: number;
  livePreviewCost: number | null;
  livePreviewCount: number;
  livePreviewValid: boolean;
  livePreviewHint: string | null;
  inspectedInfo: InspectedCellInfo | null;
  noticeMessage: string | null;
  muted: boolean;
  volume: number;
  devStats: DevDebugStats | null;
}

export interface EngineCallbacks {
  onHudSync: (snapshot: CityHudSnapshot) => void;
  onWebGLUnavailable: () => void;
}

const _skyDay = new THREE.Color(0xcde7f7);
const _skyDusk = new THREE.Color(0xe6a57e);
const _skyNight = new THREE.Color(0x132038);
const _skyCur = new THREE.Color();

const _sunDay = new THREE.Color(0xfff1d6);
const _sunDusk = new THREE.Color(0xffa76b);
const _sunNight = new THREE.Color(0x88a9e0);
const _sunCur = new THREE.Color();

const _hemiSkyDay = new THREE.Color(0xbce0f7);
const _hemiSkyNight = new THREE.Color(0x283f66);
const _hemiGroundDay = new THREE.Color(0x6e8562);
const _hemiGroundNight = new THREE.Color(0x1b242c);

function detectSoftwareGl(): { available: boolean; isSoftwareGl: boolean } {
  const probeCanvas = document.createElement('canvas');
  const gl =
    probeCanvas.getContext('webgl2') ||
    probeCanvas.getContext('webgl') ||
    probeCanvas.getContext('experimental-webgl');

  if (!gl) {
    return { available: false, isSoftwareGl: true };
  }

  const webgl = gl as WebGLRenderingContext;
  const ext = webgl.getExtension('WEBGL_debug_renderer_info');
  const param = ext ? ext.UNMASKED_RENDERER_WEBGL : webgl.RENDERER;
  const gpu = String(webgl.getParameter(param) || '');
  webgl.getExtension('WEBGL_lose_context')?.loseContext();

  const isSoftwareGl = /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  return { available: true, isSoftwareGl };
}

export class CityEngine {
  private container: HTMLElement;
  private callbacks: EngineCallbacks;

  private renderer!: THREE.WebGLRenderer;
  private scene!: THREE.Scene;
  private fog!: THREE.FogExp2;
  private sunLight!: THREE.DirectionalLight;
  private hemiLight!: THREE.HemisphereLight;

  private terrainRenderer!: TerrainRenderer;
  private roadRenderer!: RoadRenderer;
  private zoneRenderer!: ZoneRenderer;
  private buildingRenderer!: BuildingRenderer;
  private facilityRenderer!: FacilityRenderer;
  private overlayRenderer!: OverlayRenderer;
  private cityCamera!: CityCamera;
  private input!: CityInputController;
  public readonly audio: CityAudio;

  private world: CityWorldData;
  private fields: CityFieldState = createCityFieldState();
  private history = new UndoRedoHistory();

  private toolState: ActiveToolState = {
    category: 'roads',
    roadMode: 'street',
    zoneType: 'res_low',
    zonePaintMode: 'brush',
    brushSize: 1,
    facilityType: 'coal_plant',
  };

  private overlayMode: OverlayMode = 'none';
  private advisorTips: string[] = [];
  private advisorDismissed = false;
  private advisorLastHash = '';
  private milestoneBanner: MilestoneDef | null = null;
  private milestoneBannerTimer: number | null = null;

  private isPlaying = false;
  private isSoftwareGl = false;
  private reducedMotion = false;
  private disposed = false;
  private isHidden = false;
  private frameId = 0;

  private lastTimeMs = 0;
  private lastFrameDurationMs = 16;
  private elapsedSec = 0;
  private lastUiSyncMs = 0;
  private lastAutosaveMs = 0;

  // Hover & Drag Preview State
  private hoverCell: { gx: number; gz: number } | null = null;
  private brushPreviewCells = new Map<string, { gx: number; gz: number }>();
  private lastBrushCell: { gx: number; gz: number } | null = null;
  private liveZonePreview: ZonePreviewCell[] = [];
  private roadProximityMask: Uint8Array;
  private livePreviewCost: number | null = null;
  private livePreviewCount = 0;
  private livePreviewValid = true;
  private livePreviewHint: string | null = null;

  private inspectedInfo: InspectedCellInfo | null = null;
  private noticeMessage: string | null = null;
  private noticeTimer: number | null = null;

  // Optional ?dev=1 telemetry
  private devMode = false;
  private fpsFrames = 0;
  private fpsAccumSec = 0;
  private devStats: DevDebugStats | null = null;

  private resizeObserver: ResizeObserver | null = null;
  private cleanups: Array<() => void> = [];

  constructor(container: HTMLElement, callbacks: EngineCallbacks) {
    this.container = container;
    this.callbacks = callbacks;

    this.devMode = new URLSearchParams(window.location.search).get('dev') === '1';
    this.world = loadCitySaveFromStorage();
    this.audio = new CityAudio(this.world.muted, this.world.volume);
    this.roadProximityMask = computeRoadProximityMask(
      this.world.terrain.heights,
      this.world.roads
    );

    const probe = detectSoftwareGl();
    if (!probe.available) {
      callbacks.onWebGLUnavailable();
      return;
    }
    this.isSoftwareGl = probe.isSoftwareGl;

    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    const isTouch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;

    try {
      this.renderer = new THREE.WebGLRenderer({
        antialias: !this.isSoftwareGl,
        powerPreference: 'high-performance',
      });
    } catch {
      callbacks.onWebGLUnavailable();
      return;
    }

    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.setSize(width, height);
    this.renderer.setPixelRatio(
      this.isSoftwareGl
        ? 1
        : Math.min(
            window.devicePixelRatio || 1,
            isTouch ? MAX_PIXEL_RATIO_TOUCH : MAX_PIXEL_RATIO_DESKTOP
          )
    );
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.touchAction = 'none';
    container.appendChild(this.renderer.domElement);

    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xcde7f7);
    this.fog = new THREE.FogExp2(0xcde7f7, 0.0085);
    this.scene.fog = this.fog;

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.28;
    pmrem.dispose();

    this.sunLight = new THREE.DirectionalLight(0xfff1d6, 1.35);
    this.sunLight.position.set(28, 36, 20);
    this.sunLight.castShadow = !this.isSoftwareGl;
    this.sunLight.shadow.mapSize.set(1024, 1024);
    this.sunLight.shadow.camera.near = 4;
    this.sunLight.shadow.camera.far = 110;
    this.sunLight.shadow.camera.left = -36;
    this.sunLight.shadow.camera.right = 36;
    this.sunLight.shadow.camera.top = 36;
    this.sunLight.shadow.camera.bottom = -36;
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.normalBias = 0.02;
    this.scene.add(this.sunLight);

    this.hemiLight = new THREE.HemisphereLight(0xbce0f7, 0x6e8562, 0.78);
    this.scene.add(this.hemiLight);

    // Subsystems
    this.terrainRenderer = new TerrainRenderer(this.scene);
    this.roadRenderer = new RoadRenderer(this.scene, maxAniso);
    this.zoneRenderer = new ZoneRenderer(this.scene);
    this.buildingRenderer = new BuildingRenderer(this.scene, maxAniso);
    this.facilityRenderer = new FacilityRenderer(this.scene);
    this.overlayRenderer = new OverlayRenderer(this.scene);
    this.cityCamera = new CityCamera(
      this.renderer.domElement,
      width / height,
      this.isSoftwareGl
    );

    this.input = new CityInputController(
      this.renderer.domElement,
      this.cityCamera,
      this.terrainRenderer,
      {
        onFirstGesture: () => this.audio.unlockAndStart(),
        onHoverCell: (cell) => this.handleHoverCell(cell),
        onDragUpdate: (start, end, isNew) => this.handleDragUpdate(start, end, isNew),
        onDragCommit: (start, end) => this.handleDragCommit(start, end),
        onDragCancel: () => this.clearLivePreviews(),
        onInspectCell: (cell) => this.handleInspectCell(cell),
        onPlaceFacility: (cell) => this.handlePlaceFacility(cell),
      }
    );

    // Initial full mesh & simulation sync
    this.overlayRenderer.rebuildMeshForTerrain(this.world.terrain.heights);
    const initSim = recomputeCitySimulationNow(this.world.sim, this.world, this.fields);
    this.updateAdvisorTips(initSim.advisorTips);
    this.syncAllRenderers(allChunkIndices());
    this.updateAtmosphereLighting();

    if (window.matchMedia) {
      const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
      this.reducedMotion = mq.matches;
      const onMq = (e: MediaQueryListEvent) => {
        this.reducedMotion = e.matches;
      };
      mq.addEventListener('change', onMq);
      this.cleanups.push(() => mq.removeEventListener('change', onMq));
    }

    this.bindWindowEvents();

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.cityCamera.camera);
    }

    this.lastTimeMs = performance.now();
    this.lastAutosaveMs = this.lastTimeMs;
    this.emitHud(true);
    this.tick();
  }

  private bindWindowEvents(): void {
    const onVisibilityChange = () => {
      this.isHidden = document.hidden;
      if (!this.isHidden && !this.disposed) {
        this.lastTimeMs = performance.now();
        if (this.frameId === 0) this.tick();
      }
    };

    const handleResize = () => {
      const w = Math.max(1, this.container.clientWidth);
      const h = Math.max(1, this.container.clientHeight);
      this.cityCamera.resize(w, h);
      this.renderer.setSize(w, h);
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('resize', handleResize);
    window.addEventListener('orientationchange', handleResize);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(handleResize);
      this.resizeObserver.observe(this.container);
    }

    this.cleanups.push(() => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('orientationchange', handleResize);
      this.resizeObserver?.disconnect();
    });
  }

  private makeSnapshot(): CitySnapshot {
    return {
      heights: this.world.terrain.heights,
      treeGrid: this.world.terrain.treeGrid,
      trees: this.world.terrain.trees,
      roads: this.world.roads,
      zones: this.world.zones,
      buildings: this.world.buildings,
      facilities: this.world.facilities,
      treasury: this.world.treasury,
      nextBuildingId: this.world.nextBuildingId,
      nextFacilityId: this.world.nextFacilityId,
    };
  }

  private applySnapshot(snap: CitySnapshot): void {
    this.world.terrain.heights = new Float32Array(snap.heights);
    this.world.terrain.treeGrid = new Uint8Array(snap.treeGrid);
    this.world.terrain.trees = snap.trees.map((t) => ({ ...t }));
    this.world.roads = new Uint8Array(snap.roads);
    this.world.zones = new Uint8Array(snap.zones);
    this.world.buildings = snap.buildings.map((b) => ({ ...b }));
    this.world.facilities = snap.facilities.map((f) => ({ ...f }));
    this.world.treasury = snap.treasury;
    this.world.nextBuildingId = snap.nextBuildingId;
    this.world.nextFacilityId = snap.nextFacilityId;
    markRoadNetworkDirty(this.fields);
    const simRes = recomputeCitySimulationNow(this.world.sim, this.world, this.fields);
    this.updateAdvisorTips(simRes.advisorTips);
    this.syncAllRenderers(allChunkIndices());
  }

  private syncAllRenderers(dirtyChunks: Set<number>): void {
    if (dirtyChunks.size > 0) {
      this.terrainRenderer.rebuildDirtyChunks(dirtyChunks, this.world.terrain);
      this.overlayRenderer.rebuildMeshForTerrain(this.world.terrain.heights);
    }
    this.terrainRenderer.syncTrees(this.world.terrain);
    this.roadRenderer.syncRoads(this.world.terrain.heights, this.world.roads);
    this.zoneRenderer.syncZones(this.world.terrain.heights, this.world.zones);
    this.buildingRenderer.syncBuildings(this.world.terrain.heights, this.world.buildings);
    this.facilityRenderer.syncFacilities(this.world.terrain.heights, this.world.facilities);
    this.overlayRenderer.syncOverlayTexture(
      this.overlayMode,
      this.world.terrain.heights,
      this.fields
    );
    this.overlayRenderer.syncUtilityBadges(
      this.world.terrain.heights,
      this.world.buildings,
      this.elapsedSec,
      this.reducedMotion
    );

    this.roadProximityMask = computeRoadProximityMask(
      this.world.terrain.heights,
      this.world.roads
    );
    this.refreshAllowedOverlay();
  }

  private refreshAllowedOverlay(): void {
    const showAllowed = this.isPlaying && this.toolState.category === 'zones';
    this.zoneRenderer.syncAllowedOverlay(
      showAllowed,
      this.world.terrain.heights,
      this.roadProximityMask
    );
  }

  private updateAdvisorTips(tips: string[]): void {
    const hash = tips.join('|');
    if (hash !== this.advisorLastHash) {
      this.advisorLastHash = hash;
      this.advisorTips = tips;
      if (tips.length > 0) {
        this.advisorDismissed = false;
      }
    }
  }

  private isRoadToolLocked(mode = this.toolState.roadMode): MilestoneDef | null {
    if (mode === 'avenue' && !isMilestoneUnlocked(this.world.sim.unlockedMilestones, 'village')) {
      return MILESTONES.find((m) => m.id === 'village') ?? null;
    }
    if (mode === 'highway' && !isMilestoneUnlocked(this.world.sim.unlockedMilestones, 'city')) {
      return MILESTONES.find((m) => m.id === 'city') ?? null;
    }
    return null;
  }

  private isZoneToolLocked(type = this.toolState.zoneType): MilestoneDef | null {
    if (
      (type === 'res_high' || type === 'com_high') &&
      !isMilestoneUnlocked(this.world.sim.unlockedMilestones, 'village')
    ) {
      return MILESTONES.find((m) => m.id === 'village') ?? null;
    }
    return null;
  }

  private filterFacilityBlockedRoadCells(plan: RoadPlanResult): RoadPlanResult {
    const cells = plan.cells.map((c) => {
      if (findFacilityAtCell(this.world.facilities, c.gx, c.gz)) {
        return { ...c, valid: false, cost: 0 };
      }
      return c;
    });
    return {
      cells,
      totalCost: cells.reduce((acc, c) => acc + (c.valid ? c.cost : 0), 0),
      allValid: cells.length > 0 && cells.every((c) => c.valid),
    };
  }

  private handleHoverCell(cell: { gx: number; gz: number } | null): void {
    this.hoverCell = cell;
    if (!this.isPlaying || !cell) {
      this.roadRenderer.setPreview([], this.world.terrain.heights);
      this.zoneRenderer.setPreview([], this.world.terrain.heights, ZONE_NONE);
      this.facilityRenderer.setPreview(null, null, false, this.world.terrain.heights);
      this.livePreviewCost = null;
      this.livePreviewCount = 0;
      this.livePreviewHint = null;
      this.emitHud(false);
      return;
    }

    if (this.toolState.category === 'roads') {
      const locked = this.isRoadToolLocked();
      const rawPlan = planRoadStroke(
        this.world.terrain.heights,
        this.world.roads,
        this.world.zones,
        [cell],
        this.toolState.roadMode,
        this.world.treasury,
        this.world.sim.sandbox
      );
      const plan = locked
        ? {
            cells: rawPlan.cells.map((c) => ({ ...c, valid: false })),
            totalCost: rawPlan.totalCost,
            allValid: false,
          }
        : this.filterFacilityBlockedRoadCells(rawPlan);

      this.roadRenderer.setPreview(plan.cells, this.world.terrain.heights);
      this.zoneRenderer.setPreview([], this.world.terrain.heights, ZONE_NONE);
      this.facilityRenderer.setPreview(null, null, false, this.world.terrain.heights);
      this.livePreviewCost = plan.totalCost;
      this.livePreviewCount = plan.cells.length;
      this.livePreviewValid = plan.allValid;
      this.livePreviewHint = locked ? `Requires ${locked.name} (${locked.population.toLocaleString()} pop)` : null;
    } else if (this.toolState.category === 'zones') {
      const locked = this.isZoneToolLocked();
      const cells =
        this.toolState.zonePaintMode === 'brush'
          ? getZoneBrushCells(cell.gx, cell.gz, this.toolState.brushSize)
          : [cell];
      const zCode = zoneTypeToCode(this.toolState.zoneType);
      const preview = previewZoneCells(
        this.world.terrain.heights,
        this.world.roads,
        this.roadProximityMask,
        cells,
        zCode
      ).map((p) =>
        locked || findFacilityAtCell(this.world.facilities, p.gx, p.gz)
          ? { ...p, valid: false }
          : p
      );
      this.roadRenderer.setPreview([], this.world.terrain.heights);
      this.facilityRenderer.setPreview(null, null, false, this.world.terrain.heights);
      this.zoneRenderer.setPreview(preview, this.world.terrain.heights, zCode);
      this.livePreviewCost = null;
      this.livePreviewCount = preview.filter((p) => p.valid).length;
      this.livePreviewValid = preview.some((p) => p.valid);
      this.livePreviewHint = locked ? `Requires ${locked.name} (${locked.population.toLocaleString()} pop)` : null;
    } else if (
      this.toolState.category === 'utilities' ||
      this.toolState.category === 'services' ||
      this.toolState.category === 'parks'
    ) {
      const def = FACILITY_DEFS[this.toolState.facilityType];
      const unlocked = isMilestoneUnlocked(this.world.sim.unlockedMilestones, def.milestone);
      const check = unlocked
        ? canPlaceFacility(
            this.world.terrain.heights,
            this.world.roads,
            this.world.facilities,
            cell.gx,
            cell.gz,
            this.toolState.facilityType,
            this.world.treasury,
            this.world.sim.sandbox
          )
        : {
            valid: false,
            reason: `Requires ${MILESTONES.find((m) => m.id === def.milestone)?.name ?? def.milestone}`,
          };

      this.roadRenderer.setPreview([], this.world.terrain.heights);
      this.zoneRenderer.setPreview([], this.world.terrain.heights, ZONE_NONE);
      this.facilityRenderer.setPreview(
        cell,
        this.toolState.facilityType,
        check.valid,
        this.world.terrain.heights
      );
      this.livePreviewCost = this.world.sim.sandbox ? 0 : def.cost;
      this.livePreviewCount = def.footprint * def.footprint;
      this.livePreviewValid = check.valid;
      this.livePreviewHint = check.valid ? def.label : check.reason ?? 'Blocked';
    } else if (this.toolState.category === 'bulldoze') {
      const cells = getZoneBrushCells(cell.gx, cell.gz, this.toolState.brushSize);
      const preview = cells.map((c) => ({ gx: c.gx, gz: c.gz, valid: true }));
      this.roadRenderer.setPreview([], this.world.terrain.heights);
      this.facilityRenderer.setPreview(null, null, false, this.world.terrain.heights);
      this.zoneRenderer.setPreview(preview, this.world.terrain.heights, ZONE_NONE);
      this.livePreviewCost = null;
      this.livePreviewCount = preview.length;
      this.livePreviewValid = true;
      this.livePreviewHint = null;
    } else {
      this.roadRenderer.setPreview([], this.world.terrain.heights);
      this.facilityRenderer.setPreview(null, null, false, this.world.terrain.heights);
      this.zoneRenderer.setPreview([], this.world.terrain.heights, ZONE_NONE);
      this.livePreviewCost = null;
      this.livePreviewCount = 0;
      this.livePreviewHint = null;
    }

    this.emitHud(false);
  }

  private handleDragUpdate(
    start: { gx: number; gz: number },
    end: { gx: number; gz: number },
    isNewStroke: boolean
  ): void {
    if (isNewStroke) {
      this.brushPreviewCells.clear();
      this.lastBrushCell = null;
    }

    const addInterpolatedBrushCells = (target: { gx: number; gz: number }) => {
      const from = this.lastBrushCell ?? target;
      const steps = Math.max(
        1,
        Math.max(Math.abs(target.gx - from.gx), Math.abs(target.gz - from.gz))
      );
      for (let s = 0; s <= steps; s++) {
        const t = steps === 0 ? 1 : s / steps;
        const ix = Math.round(from.gx + (target.gx - from.gx) * t);
        const iz = Math.round(from.gz + (target.gz - from.gz) * t);
        for (const c of getZoneBrushCells(ix, iz, this.toolState.brushSize)) {
          this.brushPreviewCells.set(`${c.gx},${c.gz}`, c);
        }
      }
      this.lastBrushCell = { ...target };
    };

    if (this.toolState.category === 'roads') {
      const locked = this.isRoadToolLocked();
      const line = computeRoadLineCells(start.gx, start.gz, end.gx, end.gz);
      const rawPlan = planRoadStroke(
        this.world.terrain.heights,
        this.world.roads,
        this.world.zones,
        line,
        this.toolState.roadMode,
        this.world.treasury,
        this.world.sim.sandbox
      );
      const plan = locked
        ? {
            cells: rawPlan.cells.map((c) => ({ ...c, valid: false })),
            totalCost: rawPlan.totalCost,
            allValid: false,
          }
        : this.filterFacilityBlockedRoadCells(rawPlan);

      this.roadRenderer.setPreview(plan.cells, this.world.terrain.heights);
      this.zoneRenderer.setPreview([], this.world.terrain.heights, ZONE_NONE);
      this.livePreviewCost = plan.totalCost;
      this.livePreviewCount = plan.cells.length;
      this.livePreviewValid = plan.allValid;
      this.livePreviewHint = locked ? `Requires ${locked.name}` : null;
    } else if (this.toolState.category === 'zones') {
      const locked = this.isZoneToolLocked();
      let cells: Array<{ gx: number; gz: number }>;
      if (this.toolState.zonePaintMode === 'rectangle') {
        cells = getZoneRectCells(start.gx, start.gz, end.gx, end.gz);
      } else {
        addInterpolatedBrushCells(end);
        cells = Array.from(this.brushPreviewCells.values());
      }
      const zCode = zoneTypeToCode(this.toolState.zoneType);
      this.liveZonePreview = previewZoneCells(
        this.world.terrain.heights,
        this.world.roads,
        this.roadProximityMask,
        cells,
        zCode
      ).map((p) =>
        locked || findFacilityAtCell(this.world.facilities, p.gx, p.gz)
          ? { ...p, valid: false }
          : p
      );
      this.zoneRenderer.setPreview(
        this.liveZonePreview,
        this.world.terrain.heights,
        zCode
      );
      this.livePreviewCost = null;
      this.livePreviewCount = this.liveZonePreview.filter((p) => p.valid).length;
      this.livePreviewValid = this.liveZonePreview.some((p) => p.valid);
      this.livePreviewHint = locked ? `Requires ${locked.name}` : null;
    } else if (this.toolState.category === 'bulldoze') {
      addInterpolatedBrushCells(end);
      const cells = Array.from(this.brushPreviewCells.values());
      this.liveZonePreview = cells.map((c) => ({ gx: c.gx, gz: c.gz, valid: true }));
      this.zoneRenderer.setPreview(
        this.liveZonePreview,
        this.world.terrain.heights,
        ZONE_NONE
      );
      this.livePreviewCost = null;
      this.livePreviewCount = cells.length;
      this.livePreviewValid = true;
      this.livePreviewHint = null;
    }

    this.emitHud(true);
  }

  private handleDragCommit(
    start: { gx: number; gz: number },
    end: { gx: number; gz: number }
  ): void {
    if (this.toolState.category === 'roads') {
      const locked = this.isRoadToolLocked();
      if (locked) {
        this.showNotice(
          `${this.toolState.roadMode === 'highway' ? 'Highways' : 'Avenues'} unlock at ${locked.name} (${locked.population.toLocaleString()} pop).`
        );
      } else {
        const line = computeRoadLineCells(start.gx, start.gz, end.gx, end.gz);
        const rawPlan = planRoadStroke(
          this.world.terrain.heights,
          this.world.roads,
          this.world.zones,
          line,
          this.toolState.roadMode,
          this.world.treasury,
          this.world.sim.sandbox
        );
        const plan = this.filterFacilityBlockedRoadCells(rawPlan);

        if (plan.cells.some((c) => c.valid)) {
          const preSnap = this.makeSnapshot();
          const res = applyRoadPlan(
            this.world.terrain,
            this.world.roads,
            this.world.zones,
            plan
          );

          if (res.changed) {
            if (!this.world.sim.sandbox) {
              this.world.treasury -= res.spent;
            }
            this.world.buildings = removeInvalidZonedBuildings(
              this.world.buildings,
              this.world.roads,
              this.world.zones
            );
            this.history.pushUndo(preSnap);
            markRoadNetworkDirty(this.fields);
            const simRes = recomputeCitySimulationNow(this.world.sim, this.world, this.fields);
            this.updateAdvisorTips(simRes.advisorTips);
            this.syncAllRenderers(getDirtyChunksForCells(res.builtCells));
            this.audio.playRoadPlace(res.builtCells.length);
            this.saveNow();

            if (!plan.allValid) {
              this.showNotice('Some cells were skipped (steep slope, >4-cell water, facility, or low funds).');
            }
          }
        } else {
          this.showNotice(
            !this.world.sim.sandbox && this.world.treasury < 10
              ? 'Not enough funds in the treasury.'
              : 'Cannot build road here (steep slope, facility, or water wider than 4 cells).'
          );
        }
      }
    } else if (this.toolState.category === 'zones') {
      const locked = this.isZoneToolLocked();
      if (locked) {
        this.showNotice(`High-density zones unlock at ${locked.name} (${locked.population.toLocaleString()} pop).`);
      } else {
        const rawCells =
          this.toolState.zonePaintMode === 'rectangle'
            ? getZoneRectCells(start.gx, start.gz, end.gx, end.gz)
            : Array.from(this.brushPreviewCells.values());
        const cells = rawCells.filter(
          (c) => !findFacilityAtCell(this.world.facilities, c.gx, c.gz)
        );

        const targetCode = zoneTypeToCode(this.toolState.zoneType);
        const preSnap = this.makeSnapshot();
        const res = applyZoneCells(
          this.world.terrain,
          this.world.roads,
          this.world.zones,
          cells,
          targetCode
        );

        if (res.changed) {
          this.world.buildings = removeInvalidZonedBuildings(
            this.world.buildings,
            this.world.roads,
            this.world.zones
          );
          this.history.pushUndo(preSnap);
          const simRes = recomputeCitySimulationNow(this.world.sim, this.world, this.fields);
          this.updateAdvisorTips(simRes.advisorTips);
          this.syncAllRenderers(getDirtyChunksForCells(res.affectedCells));
          this.audio.playZonePaint(end.gx, end.gz);
          this.saveNow();
        } else if (rawCells.length > 0) {
          this.showNotice('Zones must be placed on buildable land within 2 cells of a road.');
        }
      }
    } else if (this.toolState.category === 'bulldoze') {
      const cells = Array.from(this.brushPreviewCells.values());
      if (cells.length > 0) {
        const preSnap = this.makeSnapshot();
        let refund = 0;
        let changed = false;
        let roadChanged = false;

        const bRes = removeBuildingsAtCells(this.world.buildings, cells);
        if (bRes.removedCount > 0) {
          this.world.buildings = bRes.buildings;
          changed = true;
        }

        const fRes = removeFacilitiesAtCells(this.world.facilities, cells);
        if (fRes.removedCount > 0) {
          this.world.facilities = fRes.facilities;
          refund += fRes.refund;
          changed = true;
        }

        for (let i = 0; i < cells.length; i++) {
          const c = cells[i];
          const rRefund = bulldozeRoadCell(this.world.roads, c.gx, c.gz);
          if (rRefund > 0) {
            refund += rRefund;
            changed = true;
            roadChanged = true;
          }
          if (bulldozeZoneCell(this.world.zones, c.gx, c.gz)) {
            changed = true;
          }
        }

        if (changed) {
          if (!this.world.sim.sandbox) {
            this.world.treasury += refund;
          }
          this.history.pushUndo(preSnap);
          if (roadChanged) markRoadNetworkDirty(this.fields);
          const simRes = recomputeCitySimulationNow(this.world.sim, this.world, this.fields);
          this.updateAdvisorTips(simRes.advisorTips);
          this.syncAllRenderers(new Set<number>());
          this.audio.playBulldoze();
          this.saveNow();
          if (refund > 0 && !this.world.sim.sandbox) {
            this.showNotice(`Cleared area (+$${refund.toLocaleString()} refund).`);
          }
        }
      }
    }

    this.clearLivePreviews();
    if (this.hoverCell) {
      this.handleHoverCell(this.hoverCell);
    } else {
      this.emitHud(true);
    }
  }

  private handlePlaceFacility(cell: { gx: number; gz: number }): void {
    const type = this.toolState.facilityType;
    const def = FACILITY_DEFS[type];
    if (!isMilestoneUnlocked(this.world.sim.unlockedMilestones, def.milestone)) {
      const m = MILESTONES.find((item) => item.id === def.milestone);
      this.showNotice(
        `${def.label} unlocks at ${m?.name ?? def.milestone} (${m?.population.toLocaleString() ?? ''} pop).`
      );
      return;
    }

    const preSnap = this.makeSnapshot();
    const res = placeFacility(
      this.world.terrain,
      this.world.roads,
      this.world.zones,
      this.world.buildings,
      this.world.facilities,
      this.world.nextFacilityId,
      cell.gx,
      cell.gz,
      type,
      this.world.treasury,
      this.world.sim.sandbox
    );

    if (!res.placed) {
      this.showNotice(res.reason ?? 'Cannot place facility here.');
      this.emitHud(true);
      return;
    }

    this.world.nextFacilityId = res.nextId;
    this.world.buildings = res.buildings;
    if (!this.world.sim.sandbox) {
      this.world.treasury -= res.spent;
    }
    this.history.pushUndo(preSnap);

    const simRes = recomputeCitySimulationNow(this.world.sim, this.world, this.fields);
    this.updateAdvisorTips(simRes.advisorTips);
    this.syncAllRenderers(getDirtyChunksForCells(res.cells));
    this.audio.playFacilityPlace();
    this.saveNow();
    this.showNotice(`Built ${def.label}.`);
    if (this.hoverCell) {
      this.handleHoverCell(this.hoverCell);
    } else {
      this.emitHud(true);
    }
  }

  private clearLivePreviews(): void {
    this.brushPreviewCells.clear();
    this.lastBrushCell = null;
    this.liveZonePreview = [];
    this.livePreviewCost = null;
    this.livePreviewCount = 0;
    this.livePreviewValid = true;
    this.livePreviewHint = null;
    this.roadRenderer.setPreview([], this.world.terrain.heights);
    this.zoneRenderer.setPreview([], this.world.terrain.heights, ZONE_NONE);
    this.facilityRenderer.setPreview(null, null, false, this.world.terrain.heights);
  }

  private handleInspectCell(cell: { gx: number; gz: number }): void {
    if (!isValidCell(cell.gx, cell.gz)) return;
    const idx = cellIndex(cell.gx, cell.gz);
    const elevation = Number(getCellHeight(this.world.terrain.heights, cell.gx, cell.gz).toFixed(2));
    const b = findBuildingAtCell(this.world.buildings, cell.gx, cell.gz);
    const f = findFacilityAtCell(this.world.facilities, cell.gx, cell.gz);

    if (b) {
      this.inspectedInfo = {
        gx: b.gx,
        gz: b.gz,
        title: getBuildingDisplayName(b),
        subtitle: `Building #${b.id}`,
        zoneLabel: getZoneLabel(b.zoneCode),
        level: b.level,
        footprint: `${b.footprint}x${b.footprint} lot`,
        elevation,
        residents: b.residents,
        jobs: b.jobs,
        happiness: b.happiness,
        landValue: b.landValue,
        hasPower: b.hasPower,
        hasWater: b.hasWater,
        abandoned: b.abandoned,
        fixHint: buildBuildingFixHint(b, this.fields),
      };
    } else if (f) {
      const def = FACILITY_DEFS[f.type];
      this.inspectedInfo = {
        gx: f.gx,
        gz: f.gz,
        title: def.label,
        subtitle: f.active ? 'Active Civic Facility' : 'Closed (Treasury Crisis)',
        zoneLabel: def.summary,
        level: null,
        footprint: `${f.footprint}x${f.footprint} lot`,
        elevation,
        landValue: Math.round(this.fields.landValue[idx] * 100),
        fixHint: f.active
          ? `Monthly upkeep: $${def.upkeep}/mo`
          : 'Restore positive treasury balance to reopen.',
      };
    } else if (this.world.roads[idx] !== ROAD_NONE) {
      const rKind = roadCodeToKind(this.world.roads[idx]);
      const label =
        rKind === 'highway'
          ? 'Highway'
          : rKind === 'avenue'
            ? 'Avenue'
            : rKind === 'bridge_street'
              ? 'Street Bridge'
              : rKind === 'bridge_avenue'
                ? 'Avenue Bridge'
                : 'Street';
      const cid = this.fields.roadComponents[idx];
      this.inspectedInfo = {
        gx: cell.gx,
        gz: cell.gz,
        title: label,
        subtitle: `Tile (${cell.gx}, ${cell.gz})`,
        zoneLabel: cid >= 0 ? `Road Network #${cid + 1}` : 'Road Network',
        level: null,
        footprint: '1x1 tile',
        elevation,
        landValue: Math.round(this.fields.landValue[idx] * 100),
        hasPower: this.fields.powerCoverage[idx] > 0.1,
        hasWater: this.fields.waterCoverage[idx] > 0.1,
      };
    } else if (this.world.zones[idx] !== ZONE_NONE) {
      this.inspectedInfo = {
        gx: cell.gx,
        gz: cell.gz,
        title: getZoneLabel(this.world.zones[idx]),
        subtitle: `Tile (${cell.gx}, ${cell.gz})`,
        zoneLabel: 'Awaiting demand & construction',
        level: null,
        footprint: '1x1 tile',
        elevation,
        landValue: Math.round(this.fields.landValue[idx] * 100),
        hasPower: this.fields.powerCoverage[idx] > 0.1,
        hasWater: this.fields.waterCoverage[idx] > 0.1,
      };
    } else {
      const water = isWaterCell(this.world.terrain.heights, cell.gx, cell.gz);
      this.inspectedInfo = {
        gx: cell.gx,
        gz: cell.gz,
        title: water ? 'River / Lake Water' : 'Open Valley Land',
        subtitle: `Tile (${cell.gx}, ${cell.gz})`,
        zoneLabel: water ? 'Bridgeable up to 4 cells' : 'Undeveloped terrain',
        level: null,
        footprint: null,
        elevation,
        landValue: water ? undefined : Math.round(this.fields.landValue[idx] * 100),
      };
    }

    this.audio.playUiTick();
    this.emitHud(true);
  }

  private showNotice(msg: string): void {
    this.noticeMessage = msg;
    if (this.noticeTimer !== null) window.clearTimeout(this.noticeTimer);
    this.noticeTimer = window.setTimeout(() => {
      this.noticeMessage = null;
      this.emitHud(true);
    }, 4200);
  }

  private showMilestoneBanner(m: MilestoneDef): void {
    this.milestoneBanner = m;
    if (this.milestoneBannerTimer !== null) window.clearTimeout(this.milestoneBannerTimer);
    this.milestoneBannerTimer = window.setTimeout(() => {
      this.milestoneBanner = null;
      this.emitHud(true);
    }, 6500);
  }

  private updateAtmosphereLighting(): number {
    const dayTime = this.world.sim.dayTime;
    const nightFactor = getNightFactor(dayTime);

    const sunAngle = (dayTime - 0.25) * Math.PI * 2;
    const sunSin = Math.sin(sunAngle);
    const sunCos = Math.cos(sunAngle);
    const duskWeight = Math.max(0, 1 - Math.abs(sunSin) / 0.35) * (1 - nightFactor * 0.5);

    this.sunLight.position.set(
      sunCos * 38,
      Math.max(8, sunSin * 36),
      20
    );

    _skyCur.copy(_skyDay).lerp(_skyDusk, duskWeight * 0.72).lerp(_skyNight, nightFactor);
    this.scene.background = _skyCur;
    this.fog.color.copy(_skyCur);

    _sunCur.copy(_sunDay).lerp(_sunDusk, duskWeight * 0.8).lerp(_sunNight, nightFactor);
    this.sunLight.color.copy(_sunCur);
    this.sunLight.intensity = 1.38 * (1 - nightFactor * 0.72);

    this.hemiLight.color.copy(_hemiSkyDay).lerp(_hemiSkyNight, nightFactor);
    this.hemiLight.groundColor.copy(_hemiGroundDay).lerp(_hemiGroundNight, nightFactor);
    this.hemiLight.intensity = 0.78 * (1 - nightFactor * 0.52);

    this.scene.environmentIntensity = 0.28 * (1 - nightFactor * 0.78);

    this.roadRenderer.updateNightGlow(nightFactor);
    this.buildingRenderer.updateNightGlow(nightFactor);

    return nightFactor;
  }

  // --- Public UI Controls ---

  public setPlaying(playing: boolean): void {
    this.isPlaying = playing;
    this.input?.setEnabled(playing);
    if (!playing) {
      this.clearLivePreviews();
    }
    this.refreshAllowedOverlay();
    this.emitHud(true);
  }

  public setToolState(tool: ActiveToolState): void {
    this.toolState = { ...tool };
    this.input?.setToolState(tool);
    if (tool.category !== 'info') {
      this.inspectedInfo = null;
    }
    this.clearLivePreviews();
    this.refreshAllowedOverlay();
    if (this.hoverCell) {
      this.handleHoverCell(this.hoverCell);
    } else {
      this.emitHud(true);
    }
  }

  public setOverlayMode(mode: OverlayMode): void {
    this.overlayMode = mode;
    this.overlayRenderer.syncOverlayTexture(
      mode,
      this.world.terrain.heights,
      this.fields
    );
    this.audio.playUiTick();
    this.emitHud(true);
  }

  public setModeAndSandbox(mode: GameMode, sandbox: boolean): void {
    this.world.sim.mode = mode;
    this.world.sim.sandbox = sandbox;
    const simRes = recomputeCitySimulationNow(this.world.sim, this.world, this.fields);
    this.updateAdvisorTips(simRes.advisorTips);
    this.saveNow();
    this.emitHud(true);
  }

  public setTaxRates(rates: TaxRates): void {
    this.world.sim.taxRates = {
      residential: Math.max(0, Math.min(20, Math.round(rates.residential))),
      commercial: Math.max(0, Math.min(20, Math.round(rates.commercial))),
      industrial: Math.max(0, Math.min(20, Math.round(rates.industrial))),
    };
    const simRes = recomputeCitySimulationNow(this.world.sim, this.world, this.fields);
    this.updateAdvisorTips(simRes.advisorTips);
    this.saveNow();
    this.emitHud(true);
  }

  public setServiceBudgetPct(pct: number): void {
    this.world.sim.serviceBudgetPct = Math.max(50, Math.min(150, Math.round(pct)));
    const simRes = recomputeCitySimulationNow(this.world.sim, this.world, this.fields);
    this.updateAdvisorTips(simRes.advisorTips);
    this.overlayRenderer.syncOverlayTexture(
      this.overlayMode,
      this.world.terrain.heights,
      this.fields
    );
    this.saveNow();
    this.emitHud(true);
  }

  public dismissAdvisor(): void {
    this.advisorDismissed = true;
    this.emitHud(true);
  }

  public dismissMilestoneBanner(): void {
    this.milestoneBanner = null;
    this.emitHud(true);
  }

  public setSimSpeed(speed: SimSpeed): void {
    this.world.sim.speed = speed;
    this.audio.playUiTick();
    this.saveNow();
    this.emitHud(true);
  }

  public toggleDayNight(): void {
    const isNight = getNightFactor(this.world.sim.dayTime) > 0.4;
    this.world.sim.dayTime = isNight ? 0.44 : 0.92;
    this.updateAtmosphereLighting();
    const simRes = recomputeCitySimulationNow(this.world.sim, this.world, this.fields);
    this.updateAdvisorTips(simRes.advisorTips);
    this.overlayRenderer.syncOverlayTexture(
      this.overlayMode,
      this.world.terrain.heights,
      this.fields
    );
    this.audio.playUiTick();
    this.saveNow();
    this.emitHud(true);
  }

  public undo(): void {
    this.input?.cancelActiveDrag();
    const prev = this.history.undo(this.makeSnapshot());
    if (!prev) return;
    this.applySnapshot(prev);
    this.audio.playBulldoze();
    this.saveNow();
    this.emitHud(true);
  }

  public redo(): void {
    this.input?.cancelActiveDrag();
    const next = this.history.redo(this.makeSnapshot());
    if (!next) return;
    this.applySnapshot(next);
    this.audio.playZonePaint(32, 32);
    this.saveNow();
    this.emitHud(true);
  }

  public cancelActiveStroke(): void {
    this.input?.cancelActiveDrag();
    this.clearLivePreviews();
    this.emitHud(true);
  }

  public newMap(seed: string, mode?: GameMode, sandbox?: boolean): void {
    this.input?.cancelActiveDrag();
    const muted = this.world.muted;
    const volume = this.world.volume;
    const chosenMode = mode ?? this.world.sim.mode;
    const chosenSandbox = sandbox ?? this.world.sim.sandbox;
    this.world = createNewCityWorld(seed, chosenMode, chosenSandbox);
    this.world.muted = muted;
    this.world.volume = volume;
    resetCityFieldState(this.fields);
    this.history.clear();
    this.inspectedInfo = null;
    this.milestoneBanner = null;
    this.advisorDismissed = false;
    const simRes = recomputeCitySimulationNow(this.world.sim, this.world, this.fields);
    this.updateAdvisorTips(simRes.advisorTips);
    this.syncAllRenderers(allChunkIndices());
    this.cityCamera.resetView();
    this.updateAtmosphereLighting();
    this.saveNow();
    this.showNotice(
      `Generated "${this.world.terrain.seed}" (${chosenMode === 'classic' ? 'Classic' : 'Relaxed'}${chosenSandbox ? ' · Sandbox' : ''}).`
    );
    this.emitHud(true);
  }

  public exportJson(): string {
    return exportCitySaveJson(this.world);
  }

  public importJson(jsonText: string): boolean {
    const parsed = parseAndValidateCitySaveJson(jsonText);
    if (!parsed) {
      this.showNotice('Invalid city save file.');
      this.emitHud(true);
      return false;
    }
    this.input?.cancelActiveDrag();
    this.world = parsed;
    resetCityFieldState(this.fields);
    this.history.clear();
    this.inspectedInfo = null;
    this.audio.setMuted(this.world.muted);
    this.audio.setVolume(this.world.volume);
    const simRes = recomputeCitySimulationNow(this.world.sim, this.world, this.fields);
    this.updateAdvisorTips(simRes.advisorTips);
    this.syncAllRenderers(allChunkIndices());
    this.updateAtmosphereLighting();
    this.saveNow();
    this.showNotice(`Loaded city "${this.world.terrain.seed}".`);
    this.emitHud(true);
    return true;
  }

  public clearInspectedInfo(): void {
    this.inspectedInfo = null;
    this.emitHud(true);
  }

  public setMuted(muted: boolean): void {
    this.world.muted = muted;
    if (!muted) this.audio.unlockAndStart();
    this.audio.setMuted(muted);
    this.saveNow();
    this.emitHud(true);
  }

  public setVolume(volume: number): void {
    this.world.volume = Math.max(0, Math.min(1, volume));
    this.audio.unlockAndStart();
    this.audio.setVolume(this.world.volume);
    this.saveNow();
    this.emitHud(true);
  }

  public resetCamera(): void {
    this.cityCamera.resetView();
    this.audio.playUiTick();
  }

  private saveNow(): void {
    persistCitySaveToStorage(this.world);
  }

  private emitHud(force: boolean): void {
    const now = performance.now();
    if (!force && now - this.lastUiSyncMs < 220) return;
    this.lastUiSyncMs = now;

    let roadCount = 0;
    let zonedCount = 0;
    for (let i = 0; i < TOTAL_CELLS; i++) {
      if (this.world.roads[i] !== ROAD_NONE) roadCount++;
      if (this.world.zones[i] !== ZONE_NONE) zonedCount++;
    }

    this.callbacks.onHudSync({
      treasury: this.world.treasury,
      population: this.world.sim.population,
      dateText: formatSimDate(this.world.sim.year, this.world.sim.month, this.world.sim.day),
      simSpeed: this.world.sim.speed,
      dayTime: this.world.sim.dayTime,
      nightFactor: getNightFactor(this.world.sim.dayTime),
      mode: this.world.sim.mode,
      sandbox: this.world.sim.sandbox,
      negativeMonths: this.world.sim.negativeMonths,
      demand: { ...this.world.sim.demand },
      metrics: { ...this.world.sim.metrics },
      taxRates: { ...this.world.sim.taxRates },
      serviceBudgetPct: this.world.sim.serviceBudgetPct,
      budgetHistory: [...this.world.sim.budgetHistory],
      unlockedMilestones: [...this.world.sim.unlockedMilestones],
      milestoneBanner: this.milestoneBanner,
      overlayMode: this.overlayMode,
      advisorTips: this.advisorTips,
      advisorDismissed: this.advisorDismissed,
      seed: this.world.terrain.seed,
      canUndo: this.history.canUndo(),
      canRedo: this.history.canRedo(),
      buildingCount: this.world.buildings.length,
      facilityCount: this.world.facilities.length,
      roadCount,
      zonedCount,
      livePreviewCost: this.livePreviewCost,
      livePreviewCount: this.livePreviewCount,
      livePreviewValid: this.livePreviewValid,
      livePreviewHint: this.livePreviewHint,
      inspectedInfo: this.inspectedInfo,
      noticeMessage: this.noticeMessage,
      muted: this.world.muted,
      volume: this.world.volume,
      devStats: this.devMode ? this.devStats : null,
    });
  }

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (typeof gl.fenceSync === 'function') {
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (this.disposed || this.isHidden) return;
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          this.frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          this.frameId = window.setTimeout(cb, 80);
        }
      };
      this.frameId = window.setTimeout(poll, 5);
    } else {
      this.frameId = window.setTimeout(cb, 80);
    }
  }

  private tick = (): void => {
    if (this.disposed || this.isHidden) {
      this.frameId = 0;
      return;
    }

    const frameStartMs = performance.now();
    const rawDt = (frameStartMs - this.lastTimeMs) / 1000;
    this.lastTimeMs = frameStartMs;
    const dt = Math.min(Math.max(rawDt, 0), 0.05);
    this.elapsedSec += dt;

    // 4Hz Fixed-timestep simulation + time-sliced fields
    const simRes = stepSimulation(
      this.world.sim,
      this.world,
      this.fields,
      dt,
      this.lastFrameDurationMs
    );

    if (simRes.spawnedBuildings.length > 0) {
      this.audio.playBuildingSpawn();
    }
    if (simRes.spawnedBuildings.length > 0 || simRes.buildingsAnimating || simRes.buildingsChanged) {
      this.buildingRenderer.syncBuildings(
        this.world.terrain.heights,
        this.world.buildings
      );
    }
    if (simRes.facilitiesChanged) {
      this.facilityRenderer.syncFacilities(
        this.world.terrain.heights,
        this.world.facilities
      );
    }
    if (simRes.newlyUnlockedMilestone) {
      this.audio.playMilestoneChime();
      this.showMilestoneBanner(simRes.newlyUnlockedMilestone);
    }
    if (simRes.crisisWarning) {
      this.showNotice(simRes.crisisWarning);
    }
    this.updateAdvisorTips(simRes.advisorTips);
    this.audio.updateCityAmbience(this.world.sim.population);

    // Periodic autosave every 30s
    if (frameStartMs - this.lastAutosaveMs >= AUTOSAVE_INTERVAL_MS) {
      this.lastAutosaveMs = frameStartMs;
      this.saveNow();
    }

    // Visual updates
    this.terrainRenderer.update(this.elapsedSec, this.reducedMotion);
    this.facilityRenderer.update(dt, this.reducedMotion);
    this.overlayRenderer.syncOverlayTexture(
      this.overlayMode,
      this.world.terrain.heights,
      this.fields
    );
    this.overlayRenderer.syncUtilityBadges(
      this.world.terrain.heights,
      this.world.buildings,
      this.elapsedSec,
      this.reducedMotion
    );
    this.cityCamera.update(dt, this.world.terrain.heights);
    this.updateAtmosphereLighting();

    this.renderer.render(this.scene, this.cityCamera.camera);

    this.lastFrameDurationMs = performance.now() - frameStartMs;

    // Optional ?dev=1 telemetry
    if (this.devMode) {
      this.fpsFrames++;
      this.fpsAccumSec += Math.max(rawDt, 0.001);
      if (this.fpsAccumSec >= 0.45) {
        const info = this.renderer.info.render;
        this.devStats = {
          fps: Math.round(this.fpsFrames / this.fpsAccumSec),
          drawCalls: info.calls,
          triangles: info.triangles,
        };
        this.fpsFrames = 0;
        this.fpsAccumSec = 0;
      }
    }

    this.emitHud(
      simRes.spawnedBuildings.length > 0 ||
        simRes.dateChanged ||
        simRes.monthSettled ||
        Boolean(simRes.newlyUnlockedMilestone)
    );

    if (this.isSoftwareGl) {
      this.afterDraw(this.tick);
    } else {
      this.frameId = window.requestAnimationFrame(this.tick);
    }
  };

  public dispose(): void {
    this.disposed = true;
    this.saveNow();
    window.cancelAnimationFrame(this.frameId);
    window.clearTimeout(this.frameId);
    if (this.noticeTimer !== null) window.clearTimeout(this.noticeTimer);
    if (this.milestoneBannerTimer !== null) window.clearTimeout(this.milestoneBannerTimer);
    this.frameId = 0;

    this.cleanups.forEach((fn) => fn());
    this.cleanups = [];

    this.input?.dispose();
    this.cityCamera?.dispose();
    this.terrainRenderer?.dispose();
    this.roadRenderer?.dispose();
    this.zoneRenderer?.dispose();
    this.buildingRenderer?.dispose();
    this.facilityRenderer?.dispose();
    this.overlayRenderer?.dispose();
    this.audio.dispose();

    if (this.scene?.environment) {
      this.scene.environment.dispose();
    }
    this.renderer?.dispose();
    if (this.renderer?.domElement?.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}

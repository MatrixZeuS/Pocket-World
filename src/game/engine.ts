import * as THREE from 'three';
import {
  AssetLoadingState,
  AssetManager,
  resolveTextureQualityConfig,
} from './assetManager';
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
  computeCategoryCoverageStats,
  createCityFieldState,
  isMilestoneUnlocked,
  markRoadNetworkDirty,
  resetCityFieldState,
} from './cityModel';
import {
  AUTOSAVE_INTERVAL_MS,
  CityPolicies,
  CityPolicyId,
  CitySettings,
  DEFAULT_CITY_POLICIES,
  FLYOVER_ELEVATION,
  GRID_SIZE,
  GUIDED_FIRST_MILESTONE_POP,
  MAX_BRIDGE_LENGTH,
  MAX_PEDESTRIANS,
  MAX_PIXEL_RATIO_DESKTOP,
  MAX_PIXEL_RATIO_TOUCH,
  MAX_VEHICLES,
  MILESTONES,
  MilestoneDef,
  MilestoneId,
  SIM_FIXED_DT,
  TOTAL_CELLS,
} from './constants';
import { CitizenPool, ServiceRequestPool } from './entityPools';
import { GameEventBus } from './events';
import {
  FACILITY_DEFS,
  FacilityRenderer,
  FacilityType,
  FacilityUiCategory,
  canPlaceFacility,
  findFacilityAtCell,
  isFacilityOperational,
  placeFacility,
  removeFacilitiesAtCells,
} from './facilities';
import { CitySnapshot, UndoRedoHistory } from './history';
import { ActiveToolState, CityInputController, isFacilityDockCategory } from './input';
import { OverlayMode, OverlayRenderer } from './overlays';
import { ModelDebugEntry, ModelLoadingState, ModelManager } from './modelManager';
import { PALETTE } from './palette';
import { CityPostProcessing } from './postprocessing';
import {
  FLYOVER_DECK,
  FLYOVER_NONE,
  FLYOVER_RAMP,
  ROAD_NONE,
  RoadPathMode,
  RoadPlanResult,
  RoadRenderer,
  SEA_LANE_ACTIVE,
  SEA_LANE_NONE,
  applyFlyoverPlan,
  applyRoadPlan,
  applySeaLanePlan,
  bulldozeFlyoverCell,
  bulldozeRoadCell,
  bulldozeSeaLaneCell,
  computeRoadLineCells,
  planFlyoverStroke,
  planRoadStroke,
  planSeaLaneStroke,
  refreshFlyoverRamps,
  roadCodeToKind,
} from './roads';
import {
  CityWorldData,
  createGuidedStarterWorld,
  createNewCityWorld,
  exportCitySaveJson,
  loadCitySaveFromStorage,
  parseAndValidateCitySaveJson,
  persistCitySaveToStorage,
} from './save';
import { runSimulationSelfTest } from './selftest';
import { computeSimulationChecksum, createBenchCityWorld, createShowcaseCityWorld } from './showcase';
import {
  DemandMeters,
  FixedTickSubMetrics,
  SimProfilerSnapshot,
  SimSpeed,
  SimTrafficInput,
  formatSimDate,
  getNightFactor,
  recomputeCitySimulationNow,
  stepSimulation,
} from './sim';
import { STRINGS } from './strings';
import {
  STARTER_CAMERA_FOCUS_CELL,
  TerrainRenderer,
  allChunkIndices,
  cellIndex,
  cellToWorld,
  getCellHeight,
  getDirtyChunksForCells,
  isValidCell,
  isWaterCell,
  worldToCell,
} from './terrain';
import {
  StartMode,
  TutorialState,
  getDockCategoryUnlockState,
} from './unlocks';
import {
  TrafficRenderer,
  TrafficSimulation,
  TrafficStatsSnapshot,
} from './traffic';
import { WeatherAndSkyRenderer } from './weather';
import {
  ZONE_COM_HIGH,
  ZONE_COM_LOW,
  ZONE_IND,
  ZONE_IND_HIGH,
  ZONE_NONE,
  ZONE_RES_HIGH,
  ZONE_RES_LOW,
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

function facilityTypeToThumbId(type: FacilityType): string {
  switch (type) {
    case 'coal_plant':
    case 'geothermal_plant':
      return 'thumb-coal-plant';
    case 'wind_turbine':
    case 'offshore_wind':
      return 'thumb-wind-turbine';
    case 'solar_farm':
      return 'thumb-solar-farm';
    case 'water_pump':
    case 'water_treatment':
      return 'thumb-water-pump';
    case 'water_tower':
      return 'thumb-water-tower';
    case 'fire_station':
      return 'thumb-fire-station';
    case 'police_station':
      return 'thumb-police';
    case 'clinic':
    case 'hospital':
    case 'medical_center':
      return 'thumb-clinic';
    case 'school':
    case 'library':
    case 'high_school':
      return 'thumb-school';
    case 'garbage_depot':
    case 'recycling_center':
      return 'thumb-garbage';
    case 'small_park':
    case 'botanical_plaza':
      return 'thumb-small-park';
    case 'large_park':
      return 'thumb-large-park';
    case 'city_hall':
    case 'bus_depot':
    case 'metro_station':
    case 'cargo_harbor':
    case 'cruise_port':
      return 'thumb-city-hall';
    case 'university':
      return 'thumb-university';
    case 'stadium':
    case 'observation_tower':
      return 'thumb-stadium';
  }
}

export interface InspectedCellInfo {
  gx: number;
  gz: number;
  entityType?: 'building' | 'facility' | 'road' | 'flyover' | 'sea_lane' | 'zone' | 'terrain';
  entityId?: number;
  title: string;
  subtitle: string;
  zoneLabel: string;
  level: number | null;
  footprint: string | null;
  elevation: number;
  thumbId?: string;
  residents?: number;
  jobs?: number;
  happiness?: number;
  landValue?: number;
  hasPower?: boolean;
  hasWater?: boolean;
  abandoned?: boolean;
  canToggle?: boolean;
  isOperational?: boolean;
  manualDisabled?: boolean;
  upkeep?: number;
  outputLabel?: string;
  transitPct?: number;
  serviceSummary?: string;
  fixHint?: string;
}

export interface DevDebugStats {
  fps: number;
  frameMs: number;
  drawCalls: number;
  triangles: number;
  activeVehicles: number;
  activePedestrians: number;
  pathRequestsPerFrame: number;
  simTickMs: number;
  postMs: number;
  activePasses: string;
  memGeometries: number;
  memTextures: number;
  qualityLabel: string;
  textureCount: number;
  textureMb: number;
  textureVariantLabel: string;
  manifestPresent: boolean;
  simulatedCitizens?: number;
  aggregatedCitizens?: number;
  tickProfiler?: SimProfilerSnapshot;
}

export interface SavedCityMeta {
  seed: string;
  population: number;
  dateText: string;
  mode: GameMode;
  sandbox: boolean;
}

export interface CityHudSnapshot {
  treasury: number;
  population: number;
  populationTrend: -1 | 0 | 1;
  dateText: string;
  simSpeed: SimSpeed;
  dayTime: number;
  nightFactor: number;
  mode: GameMode;
  sandbox: boolean;
  starter: boolean;
  tutorialState: TutorialState;
  negativeMonths: number;
  demand: DemandMeters;
  metrics: CityMetricsSummary;
  taxRates: TaxRates;
  serviceBudgetPct: number;
  loanPrincipal: number;
  budgetHistory: MonthlyBudgetRecord[];
  unlockedMilestones: MilestoneId[];
  milestoneBanner: MilestoneDef | null;
  overlayMode: OverlayMode;
  advisorTips: string[];
  advisorDismissed: boolean;
  seed: string;
  hasSavedCity: boolean;
  savedCityMeta: SavedCityMeta | null;
  canUndo: boolean;
  canRedo: boolean;
  buildingCount: number;
  facilityCount: number;
  roadCount: number;
  zonedCount: number;
  categoryCoverage: Record<FacilityUiCategory, string>;
  camYawRad: number;
  camFocusCell: { gx: number; gz: number };
  minimapGrid: Uint8Array;
  minimapVersion: number;
  worldCallouts: Array<{
    id: number;
    kind: 'power' | 'water' | 'abandoned';
    label: string;
    x: number;
    y: number;
  }>;
  livePreviewCost: number | null;
  livePreviewCount: number;
  livePreviewValid: boolean;
  livePreviewHint: string | null;
  previewCursorPos: { x: number; y: number } | null;
  inspectedInfo: InspectedCellInfo | null;
  noticeMessage: string | null;
  muted: boolean;
  volume: number;
  settings: CitySettings;
  policies: CityPolicies;
  trafficStats: TrafficStatsSnapshot;
  devStats: DevDebugStats | null;
  assetIcons: Record<string, string>;
  assetFiles: Record<string, string>;
  modelLoading?: ModelLoadingState;
  modelDebugEntries?: ModelDebugEntry[];
}

export interface CursorPreviewState {
  cost: number | null;
  count: number;
  valid: boolean;
  hint: string | null;
  cursorPos: { x: number; y: number } | null;
}

export interface EngineCallbacks {
  onHudSync: (snapshot: CityHudSnapshot) => void;
  onCursorPreviewChange?: (preview: CursorPreviewState) => void;
  onWebGLUnavailable: () => void;
  onLoadingStateChange?: (state: AssetLoadingState) => void;
}

const _skyDay = new THREE.Color(PALETTE.skyDayHorizon);
const _skyDusk = new THREE.Color(PALETTE.skyDuskHorizon);
const _skyNight = new THREE.Color(PALETTE.skyNightHorizon);
const _skyOvercast = new THREE.Color(PALETTE.skyOvercast);
const _skyCur = new THREE.Color();

const _sunDay = new THREE.Color(PALETTE.sunDay);
const _sunDusk = new THREE.Color(PALETTE.sunDusk);
const _sunNight = new THREE.Color(PALETTE.sunNight);
const _sunCur = new THREE.Color();

const _hemiSkyDay = new THREE.Color(PALETTE.hemiSkyDay);
const _hemiSkyNight = new THREE.Color(PALETTE.hemiSkyNight);
const _hemiGroundDay = new THREE.Color(PALETTE.hemiGroundDay);
const _hemiGroundNight = new THREE.Color(PALETTE.hemiGroundNight);

function buildProceduralSkyEnvScene(): {
  scene: THREE.Scene;
  dispose: () => void;
} {
  const envScene = new THREE.Scene();
  const geo = new THREE.SphereGeometry(12, 16, 10);
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTop: { value: new THREE.Color(PALETTE.skyDayZenith) },
      uHorizon: { value: new THREE.Color(PALETTE.skyDayHorizon) },
      uGround: { value: new THREE.Color(PALETTE.hemiGroundDay) },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uTop;
      uniform vec3 uHorizon;
      uniform vec3 uGround;
      varying vec3 vDir;
      void main() {
        float h = clamp(vDir.y, -1.0, 1.0);
        vec3 col = h >= 0.0
          ? mix(uHorizon, uTop, pow(h, 0.6))
          : mix(uHorizon, uGround, clamp(-h * 2.2, 0.0, 1.0));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
    side: THREE.BackSide,
    depthWrite: false,
  });
  const dome = new THREE.Mesh(geo, mat);
  envScene.add(dome);
  return {
    scene: envScene,
    dispose: () => {
      geo.dispose();
      mat.dispose();
    },
  };
}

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

export function computeTexelSnappedShadowTarget(
  targetX: number,
  targetY: number,
  targetZ: number,
  camDist: number,
  sunDir: { x: number; y: number; z: number },
  shadowMapSize: number
): { x: number; y: number; z: number; orthoRadius: number } {
  const len = Math.hypot(sunDir.x, sunDir.y, sunDir.z) || 1;
  const sx = sunDir.x / len;
  const sy = sunDir.y / len;
  const sz = sunDir.z / len;

  const orthoRadius = Math.max(20, Math.min(68, camDist * 0.92));
  const texelSize = (orthoRadius * 2) / Math.max(128, shadowMapSize);

  const upRefY = Math.abs(sy) > 0.98 ? 0 : 1;
  const upRefZ = Math.abs(sy) > 0.98 ? 1 : 0;
  // right = normalize(cross(upRef, sunDir))
  let rx = upRefY * sz - upRefZ * sy;
  let ry = upRefZ * sx - 0 * sz;
  let rz = 0 * sy - upRefY * sx;
  const rLen = Math.hypot(rx, ry, rz) || 1;
  rx /= rLen;
  ry /= rLen;
  rz /= rLen;

  // lightUp = cross(sunDir, right)
  const ux = sy * rz - sz * ry;
  const uy = sz * rx - sx * rz;
  const uz = sx * ry - sy * rx;

  const u = targetX * rx + targetY * ry + targetZ * rz;
  const v = targetX * ux + targetY * uy + targetZ * uz;
  const w = targetX * sx + targetY * sy + targetZ * sz;

  const uSnap = Math.round(u / texelSize) * texelSize;
  const vSnap = Math.round(v / texelSize) * texelSize;

  return {
    x: rx * uSnap + ux * vSnap + sx * w,
    y: ry * uSnap + uy * vSnap + sy * w,
    z: rz * uSnap + uz * vSnap + sz * w,
    orthoRadius,
  };
}

export function computePopulationTrend(prev: number, next: number): -1 | 0 | 1 {
  if (next > prev) return 1;
  if (next < prev) return -1;
  return 0;
}

export interface EffectiveQualityConfig {
  vehicleCap: number;
  pedCap: number;
  allowPost: boolean;
  allowNightBloom: boolean;
  allowSsao: boolean;
  allowFlora: boolean;
  allowStreetProps: boolean;
  shadowSize: number;
  shadows: boolean;
  ticksPerSec: number;
  label: string;
}

export function resolveEffectiveQualityConfig(
  quality: CitySettings['quality'],
  autoTier: number,
  isTouch: boolean,
  isSoftwareGl: boolean
): EffectiveQualityConfig {
  const noShadow = isSoftwareGl;
  if (quality === 'low') {
    return {
      vehicleCap: 120,
      pedCap: 60,
      allowPost: false,
      allowNightBloom: false,
      allowSsao: false,
      allowFlora: false,
      allowStreetProps: false,
      shadowSize: 512,
      shadows: !noShadow,
      ticksPerSec: 4,
      label: 'Low',
    };
  }
  if (quality === 'medium') {
    return {
      vehicleCap: 240,
      pedCap: 120,
      allowPost: false,
      allowNightBloom: false,
      allowSsao: false,
      allowFlora: true,
      allowStreetProps: true,
      shadowSize: 1024,
      shadows: !noShadow,
      ticksPerSec: 4,
      label: 'Medium',
    };
  }
  if (quality === 'high') {
    return {
      vehicleCap: MAX_VEHICLES,
      pedCap: MAX_PEDESTRIANS,
      allowPost: !isSoftwareGl,
      allowNightBloom: !isSoftwareGl,
      allowSsao: !isTouch && !isSoftwareGl,
      allowFlora: true,
      allowStreetProps: true,
      shadowSize: !isTouch && !isSoftwareGl ? 2048 : 1024,
      shadows: !noShadow,
      ticksPerSec: 4,
      label: 'High',
    };
  }

  const tier = isSoftwareGl ? Math.max(3, autoTier) : autoTier;
  switch (tier) {
    case 0:
      return {
        vehicleCap: 300,
        pedCap: 150,
        allowPost: !isSoftwareGl,
        allowNightBloom: !isSoftwareGl,
        allowSsao: false,
        allowFlora: true,
        allowStreetProps: true,
        shadowSize: 1024,
        shadows: !noShadow,
        ticksPerSec: 4,
        label: 'Auto (T0)',
      };
    case 1:
      return {
        vehicleCap: 180,
        pedCap: 150,
        allowPost: !isSoftwareGl,
        allowNightBloom: !isSoftwareGl,
        allowSsao: false,
        allowFlora: true,
        allowStreetProps: true,
        shadowSize: 1024,
        shadows: !noShadow,
        ticksPerSec: 4,
        label: 'Auto (T1)',
      };
    case 2:
      return {
        vehicleCap: 110,
        pedCap: 75,
        allowPost: false,
        allowNightBloom: false,
        allowSsao: false,
        allowFlora: true,
        allowStreetProps: true,
        shadowSize: 1024,
        shadows: !noShadow,
        ticksPerSec: 4,
        label: 'Auto (T2)',
      };
    case 3:
      return {
        vehicleCap: 100,
        pedCap: 60,
        allowPost: false,
        allowNightBloom: false,
        allowSsao: false,
        allowFlora: false,
        allowStreetProps: true,
        shadowSize: 1024,
        shadows: !noShadow,
        ticksPerSec: 4,
        label: 'Auto (T3)',
      };
    case 4:
      return {
        vehicleCap: 100,
        pedCap: 60,
        allowPost: false,
        allowNightBloom: false,
        allowSsao: false,
        allowFlora: false,
        allowStreetProps: false,
        shadowSize: 512,
        shadows: !noShadow,
        ticksPerSec: 4,
        label: 'Auto (T4)',
      };
    default:
      return {
        vehicleCap: 90,
        pedCap: 50,
        allowPost: false,
        allowNightBloom: false,
        allowSsao: false,
        allowFlora: false,
        allowStreetProps: false,
        shadowSize: 512,
        shadows: false,
        ticksPerSec: 2,
        label: 'Auto (T5)',
      };
  }
}

export class CityEngine {
  private container: HTMLElement;
  private callbacks: EngineCallbacks;

  private renderer!: THREE.WebGLRenderer;
  private scene!: THREE.Scene;
  private fog!: THREE.FogExp2;
  private sunLight!: THREE.DirectionalLight;
  private fillLight!: THREE.DirectionalLight;
  private hemiLight!: THREE.HemisphereLight;

  private terrainRenderer!: TerrainRenderer;
  private roadRenderer!: RoadRenderer;
  private zoneRenderer!: ZoneRenderer;
  private buildingRenderer!: BuildingRenderer;
  private facilityRenderer!: FacilityRenderer;
  private overlayRenderer!: OverlayRenderer;
  private trafficSim!: TrafficSimulation;
  private citizenPool = new CitizenPool();
  private serviceRequests = new ServiceRequestPool();
  private trafficRenderer!: TrafficRenderer;
  private weatherRenderer!: WeatherAndSkyRenderer;
  private postProcessing!: CityPostProcessing;
  private cityCamera!: CityCamera;
  private input!: CityInputController;
  private assetManager!: AssetManager;
  private modelManager!: ModelManager;
  public readonly audio: CityAudio;
  public readonly events = new GameEventBus();

  private isTouch = false;
  private maxAniso = 1;
  private sunDirVec = new THREE.Vector3(0.6, 0.7, 0.35).normalize();

  private savedWorld: CityWorldData;
  private world: CityWorldData;
  private isShowcaseActive = false;
  private fields: CityFieldState = createCityFieldState();
  private history = new UndoRedoHistory();
  private cachedRoadCount = 0;
  private cachedZonedCount = 0;
  private countsDirty = true;

  private toolState: ActiveToolState = {
    category: 'select',
    roadMode: 'street',
    roadPathMode: 'l_shaped',
    roadUpgradeMode: false,
    zoneType: 'res_low',
    zonePaintMode: 'brush',
    brushSize: 1,
    facilityType: 'coal_plant',
  };

  private minimapGrid = new Uint8Array(TOTAL_CELLS);
  private minimapVersion = 0;
  private projVec = new THREE.Vector3();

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
  private previewCursorPos: { x: number; y: number } | null = null;
  private lastCursorUiMs = 0;
  private populationTrend: -1 | 0 | 1 = 0;
  private popSampleAnchor = 0;
  private popTrendHoldSec = 0;

  private inspectedInfo: InspectedCellInfo | null = null;
  private noticeMessage: string | null = null;
  private noticeTimer: number | null = null;

  // Optional ?dev=1 telemetry & Adaptive Performance Ladder
  private devMode = false;
  private benchMode = false;
  private selftestMode = false;
  private showcaseOrbitPaused = false;
  private showcaseAccumulator = 0;
  private lastInterpAlpha = 1;
  private lastCongestedState = false;
  private lastProfiler: SimProfilerSnapshot = {
    fieldsMs: 0,
    utilitiesMs: 0,
    economyMs: 0,
    spawnsMs: 0,
    routingMs: 0,
    trafficMoveMs: 0,
    entitiesMs: 0,
    spatialHashMs: 0,
    totalTickMs: 0,
  };
  private startupStartMs = performance.now();
  private startupToFirstFrameMs = 0;
  private benchWallStartMs = performance.now();
  private benchDone = false;
  private benchFrameMs: number[] = [];
  private benchSimMs: number[] = [];
  private benchRenderMs: number[] = [];
  private benchUiMs: number[] = [];
  private fpsFrames = 0;
  private fpsAccumSec = 0;
  private devStats: DevDebugStats | null = null;
  private autoTier = 0;
  private rollingFrameMs = 16;
  private highFrameAccumSec = 0;
  private lowFrameAccumSec = 0;
  private lastShadowSize = 1024;
  private lastSimTickMs = 0;
  private rainFactor = 0;
  private fogFactor = 0;
  private currentPixelRatio = 1;
  private saveTimer: number | null = null;
  private pendingSave = false;
  private savedMetaDirty = true;
  private cachedHasSavedCity = false;
  private cachedSavedCityMeta: SavedCityMeta | null = null;
  private coverageDirty = true;
  private cachedCategoryCoverage: Record<FacilityUiCategory, string> | null = null;
  private lastSnappedX = Number.NaN;
  private lastSnappedY = Number.NaN;
  private lastSnappedZ = Number.NaN;
  private lastSunDirX = Number.NaN;
  private lastSunDirY = Number.NaN;
  private lastSunDirZ = Number.NaN;
  private lastCamYaw = Number.NaN;
  private lastCamDist = Number.NaN;
  private lastCamTargetX = Number.NaN;
  private lastCamTargetZ = Number.NaN;
  private lastRoadHasPower = false;
  private lastRoadHasWater = false;
  private lastUtilityProblemKey = '';
  private lastUtilityProblemAtMs = 0;

  private resizeObserver: ResizeObserver | null = null;
  private cleanups: Array<() => void> = [];

  constructor(container: HTMLElement, callbacks: EngineCallbacks) {
    this.container = container;
    this.callbacks = callbacks;

    const params = new URLSearchParams(window.location.search);
    this.devMode = params.get('dev') === '1';
    this.benchMode = params.get('bench') === '1';
    this.selftestMode = params.get('selftest') === 'sim';
    const autostart = params.get('autostart') === '1';

    this.savedWorld = loadCitySaveFromStorage();
    this.isShowcaseActive = !autostart;
    this.world = this.benchMode
      ? createBenchCityWorld()
      : this.isShowcaseActive
        ? createShowcaseCityWorld()
        : this.savedWorld;
    if (this.isShowcaseActive) {
      this.world.muted = this.savedWorld.muted;
      this.world.volume = this.savedWorld.volume;
      this.world.settings = { ...this.savedWorld.settings };
    }
    this.audio = new CityAudio(this.savedWorld.muted, this.savedWorld.volume);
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
    this.isTouch = isTouch;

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
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.setSize(width, height);
    this.currentPixelRatio = this.computeTargetPixelRatio(this.world.settings.quality);
    this.renderer.setPixelRatio(this.currentPixelRatio);
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.touchAction = 'none';
    container.appendChild(this.renderer.domElement);

    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    this.maxAniso = maxAniso;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(PALETTE.skyDayHorizon);
    this.fog = new THREE.FogExp2(PALETTE.skyDayHorizon, 0.0046);
    this.scene.fog = this.fog;

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const skyEnv = buildProceduralSkyEnvScene();
    this.scene.environment = pmrem.fromScene(skyEnv.scene, 0.04).texture;
    this.scene.environmentIntensity = 0.24;
    skyEnv.dispose();
    pmrem.dispose();

    this.sunLight = new THREE.DirectionalLight(PALETTE.sunDay, 1.32);
    this.sunLight.position.set(28, 28, 20);
    this.sunLight.castShadow = !this.isSoftwareGl;
    this.sunLight.shadow.mapSize.set(1024, 1024);
    this.sunLight.shadow.camera.near = 4;
    this.sunLight.shadow.camera.far = 150;
    this.sunLight.shadow.camera.left = -40;
    this.sunLight.shadow.camera.right = 40;
    this.sunLight.shadow.camera.top = 40;
    this.sunLight.shadow.camera.bottom = -40;
    this.sunLight.shadow.bias = -0.00035;
    this.sunLight.shadow.normalBias = 0.018;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    this.fillLight = new THREE.DirectionalLight(PALETTE.fillLightDay, 0.18);
    this.fillLight.position.set(-34, 24, -26);
    this.scene.add(this.fillLight);

    this.hemiLight = new THREE.HemisphereLight(PALETTE.hemiSkyDay, PALETTE.hemiGroundDay, 0.48);
    this.scene.add(this.hemiLight);

    // Subsystems
    this.terrainRenderer = new TerrainRenderer(this.scene);
    this.roadRenderer = new RoadRenderer(this.scene, maxAniso);
    this.zoneRenderer = new ZoneRenderer(this.scene);
    this.buildingRenderer = new BuildingRenderer(this.scene, maxAniso);
    this.facilityRenderer = new FacilityRenderer(this.scene);
    this.overlayRenderer = new OverlayRenderer(this.scene);
    this.weatherRenderer = new WeatherAndSkyRenderer(this.scene);
    this.trafficSim = new TrafficSimulation(this.world.roads, this.world.flyovers);
    this.trafficRenderer = new TrafficRenderer(this.scene);
    this.cityCamera = new CityCamera(
      this.renderer.domElement,
      width / height,
      this.isSoftwareGl
    );
    if (this.isShowcaseActive) {
      this.cityCamera.setShowcaseFraming();
    }
    this.postProcessing = new CityPostProcessing(
      this.renderer,
      this.scene,
      this.cityCamera.camera,
      width,
      height,
      this.isSoftwareGl
    );

    const initTexCfg = resolveTextureQualityConfig({
      setting: this.world.settings.textures,
      quality: this.world.settings.quality,
      adaptiveTier: this.autoTier,
      isTouch: this.isTouch,
      maxHardwareAnisotropy: this.maxAniso,
    });
    this.assetManager = new AssetManager(initTexCfg);
    this.modelManager = new ModelManager();
    this.cleanups.push(
      this.assetManager.subscribeLoading((st) => {
        this.callbacks.onLoadingStateChange?.(st);
      }),
      this.assetManager.subscribeTexturesUpdated(() => {
        this.applyAllAssetTextures();
      }),
      this.modelManager.subscribe(() => {
        this.emitHud(true);
      })
    );

    this.input = new CityInputController(
      this.renderer.domElement,
      this.cityCamera,
      this.terrainRenderer,
      {
        onFirstGesture: () => this.audio.unlockAndStart(),
        onHoverCell: (cell) => this.handleHoverCell(cell),
        onPointerScreenPos: (pos) => {
          this.previewCursorPos = pos;
          if (this.livePreviewCount > 0 || this.livePreviewCost !== null) {
            const now = performance.now();
            if (now - this.lastCursorUiMs > 16) {
              this.lastCursorUiMs = now;
              this.emitCursorPreview();
            }
          }
        },
        onDragUpdate: (start, end, isNew) => this.handleDragUpdate(start, end, isNew),
        onDragCommit: (start, end) => this.handleDragCommit(start, end),
        onDragCancel: () => this.clearLivePreviews(),
        onInspectCell: (cell) => this.handleInspectCell(cell),
        onPlaceFacility: (cell) => this.handlePlaceFacility(cell),
      }
    );

    // Initial full mesh & simulation sync
    this.overlayRenderer.rebuildMeshForTerrain(this.world.terrain.heights);
    this.applyQualityProfile();
    this.applyAllAssetTextures();
    void this.assetManager.initializeAndLoad();
    void this.modelManager.loadAllModels();
    const initSim = recomputeCitySimulationNow(
      this.world.sim,
      this.world,
      this.fields,
      this.buildSimTrafficInput()
    );
    if (this.isShowcaseActive) {
      const q = this.getEffectiveQualityConfig();
      for (let w = 0; w < 6; w++) {
        this.trafficSim.step(
          0.35,
          this.world.roads,
          this.world.terrain.heights,
          this.world.buildings,
          this.world.facilities,
          this.world.sim.population,
          this.world.settings.driveSide,
          q.vehicleCap,
          q.pedCap,
          Math.random,
          false,
          this.world.seaLanes
        );
      }
    }
    this.popSampleAnchor = this.world.sim.population;
    this.syncCameraTracker();
    this.syncUtilityTrackers();
    this.updateAdvisorTips(initSim.advisorTips);
    this.syncAllRenderers(allChunkIndices());
    this.updateAtmosphereLighting(0, 0);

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

    if ((this.devMode || this.modelManager.debugMode) && typeof window !== 'undefined') {
      const dbg = {
        getStats: () => this.devStats,
        getModelDebug: () => ({
          state: this.modelManager.getState(),
          entries: this.modelManager.getDebugEntries(),
        }),
        getRenderInfo: () => ({
          calls: this.postProcessing.lastSceneDrawCalls || this.renderer.info.render.calls,
          triangles: this.postProcessing.lastSceneTriangles || this.renderer.info.render.triangles,
          frameMs: Number(this.rollingFrameMs.toFixed(2)),
          isSoftwareGl: this.isSoftwareGl,
          activePasses: this.postProcessing.activePassesLabel,
          quality: this.getEffectiveQualityConfig().label,
          geometries: this.renderer.info.memory.geometries,
          textures: this.renderer.info.memory.textures,
        }),
        pauseShowcaseOrbit: (paused: boolean) => {
          this.showcaseOrbitPaused = paused;
        },
        setCameraPose: (
          pos: [number, number, number],
          target: [number, number, number]
        ) => {
          this.showcaseOrbitPaused = true;
          this.cityCamera.camera.position.set(pos[0], pos[1], pos[2]);
          this.cityCamera.controls.target.set(target[0], target[1], target[2]);
          const prevDamp = this.cityCamera.controls.enableDamping;
          this.cityCamera.controls.enableDamping = false;
          this.cityCamera.controls.update();
          this.cityCamera.controls.enableDamping = prevDamp;
        },
        resetShowcaseCamera: () => {
          this.showcaseOrbitPaused = true;
          this.cityCamera.setShowcaseFraming();
          const prevDamp = this.cityCamera.controls.enableDamping;
          this.cityCamera.controls.enableDamping = false;
          this.cityCamera.controls.update();
          this.cityCamera.controls.enableDamping = prevDamp;
        },
        setQuality: (q: CitySettings['quality']) => {
          this.setSettings({ quality: q });
        },
        getEventLog: () => this.events.getRecentLog(),
        clearEventLog: () => this.events.clearLog(),
        getTickProfiler: () => this.lastProfiler,
        getPoolStats: () => ({
          simulatedCitizens: this.citizenPool.slots.activeCount,
          aggregatedCitizens: this.citizenPool.aggregatedResidents,
          activeServiceRequests: this.serviceRequests.slots.activeCount,
          vehicles: this.trafficSim.vehicles.length,
          pedestrians: this.trafficSim.pedestrians.length,
          ships: this.trafficSim.ships.length,
        }),
      };
      (window as unknown as { __tmDebug?: typeof dbg }).__tmDebug = dbg;
      this.cleanups.push(() => {
        delete (window as unknown as { __tmDebug?: typeof dbg }).__tmDebug;
      });
    }

    if (this.selftestMode) {
      const selftestTimer = window.setTimeout(() => {
        if (this.disposed) return;
        this.showcaseOrbitPaused = true;
        const out = runSimulationSelfTest();
        this.isShowcaseActive = false;
        this.world = out.world;
        this.trafficSim = out.trafficSim;
        this.citizenPool = out.citizenPool;
        this.serviceRequests = out.serviceRequests;
        this.countsDirty = true;
        this.coverageDirty = true;
        this.syncAllRenderers(allChunkIndices());
        this.emitHud(true);
        (window as unknown as { __tmSelfTestResult?: typeof out.result }).__tmSelfTestResult = out.result;
        console.log('SELFTEST_SIM_JSON:' + JSON.stringify(out.result));
      }, 30);
      this.cleanups.push(() => window.clearTimeout(selftestTimer));
    }

    this.lastTimeMs = performance.now();
    this.lastAutosaveMs = this.lastTimeMs;
    this.emitHud(true);
    this.tick();
  }

  private applyAllAssetTextures(): void {
    if (this.disposed || !this.assetManager) return;
    this.terrainRenderer.applyAssetTextures(this.assetManager);
    this.roadRenderer.applyAssetTextures(this.assetManager);
    this.buildingRenderer.applyAssetTextures(this.assetManager);
    this.weatherRenderer.applyAssetTextures(this.assetManager);
    this.emitHud(true);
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
      this.postProcessing?.resize(w, h);
      if (!this.disposed && this.postProcessing) {
        const qualityCfg = this.getEffectiveQualityConfig();
        this.postProcessing.render({
          miniatureLook: this.world.settings.miniatureLook,
          allowPost: qualityCfg.allowPost,
          allowNightBloom: qualityCfg.allowNightBloom,
          allowSsao: qualityCfg.allowSsao,
          nightFactor: getNightFactor(this.world.sim.dayTime),
          rainFactor: this.rainFactor,
        });
      }
    };

    const onBeforeUnload = () => {
      if (this.pendingSave) {
        this.saveNow();
      }
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('resize', handleResize);
    window.addEventListener('orientationchange', handleResize);
    window.addEventListener('beforeunload', onBeforeUnload);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(handleResize);
      this.resizeObserver.observe(this.container);
    }

    this.cleanups.push(() => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('orientationchange', handleResize);
      window.removeEventListener('beforeunload', onBeforeUnload);
      this.resizeObserver?.disconnect();
    });
  }

  private makeSnapshot(): CitySnapshot {
    return {
      heights: this.world.terrain.heights,
      treeGrid: this.world.terrain.treeGrid,
      trees: this.world.terrain.trees,
      roads: this.world.roads,
      flyovers: this.world.flyovers,
      seaLanes: this.world.seaLanes,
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
    this.world.flyovers = new Uint8Array(snap.flyovers);
    this.world.seaLanes = new Uint8Array(snap.seaLanes);
    this.world.zones = new Uint8Array(snap.zones);
    this.world.buildings = snap.buildings.map((b) => ({ ...b }));
    this.world.facilities = snap.facilities.map((f) => ({ ...f }));
    this.world.treasury = snap.treasury;
    this.world.nextBuildingId = snap.nextBuildingId;
    this.world.nextFacilityId = snap.nextFacilityId;
    this.countsDirty = true;
    this.coverageDirty = true;
    this.trafficSim.reset(this.world.roads, this.world.flyovers);
    this.citizenPool.clear(true);
    this.serviceRequests.clear(true);
    markRoadNetworkDirty(this.fields);
    const simRes = recomputeCitySimulationNow(
      this.world.sim,
      this.world,
      this.fields,
      this.buildSimTrafficInput()
    );
    this.updateAdvisorTips(simRes.advisorTips);
    this.syncAllRenderers(allChunkIndices());
  }

  private syncAllRenderers(
    dirtyChunks: Set<number>,
    scope?: {
      paint?: boolean;
      trees?: boolean;
      roads?: boolean;
      zones?: boolean;
      buildings?: boolean;
      facilities?: boolean;
      roadMask?: boolean;
      minimap?: boolean;
      traffic?: boolean;
      badges?: boolean;
    }
  ): void {
    const all = !scope;
    this.countsDirty = true;
    if (dirtyChunks.size > 0) {
      this.terrainRenderer.rebuildDirtyChunks(dirtyChunks, this.world.terrain);
      this.overlayRenderer.rebuildMeshForTerrain(this.world.terrain.heights);
    }
    if (all || scope.paint) {
      this.terrainRenderer.updatePaintLayer(this.world.terrain, this.world.roads, this.world.zones);
    }
    if (all || scope.trees) {
      this.terrainRenderer.syncTrees(this.world.terrain);
    }
    if (dirtyChunks.size > 0 || all || scope.paint || scope.roads || scope.zones) {
      this.terrainRenderer.markFloraDirty();
    }
    if (all || scope.roads) {
      this.roadRenderer.syncRoads(
        this.world.terrain.heights,
        this.world.roads,
        this.world.flyovers,
        this.world.seaLanes
      );
    }
    if (all || scope.zones) {
      this.zoneRenderer.syncZones(this.world.terrain.heights, this.world.zones);
    }
    if (all || scope.buildings) {
      this.buildingRenderer.syncBuildings(
        this.world.terrain.heights,
        this.world.buildings,
        this.world.facilities
      );
    }
    if (all || scope.facilities) {
      this.facilityRenderer.syncFacilities(this.world.terrain.heights, this.world.facilities);
    }
    this.overlayRenderer.syncOverlayTexture(
      this.overlayMode,
      this.world.terrain.heights,
      this.fields
    );
    if (all || scope.badges || scope.buildings || scope.facilities) {
      const effReducedMotion = this.reducedMotion || this.world.settings.reduceMotion;
      this.overlayRenderer.syncUtilityBadges(
        this.world.terrain.heights,
        this.world.buildings,
        this.elapsedSec,
        effReducedMotion,
        true
      );
    }
    if (all || scope.traffic) {
      this.trafficRenderer.sync(
        this.trafficSim.vehicles,
        this.trafficSim.pedestrians,
        getNightFactor(this.world.sim.dayTime),
        this.rainFactor,
        this.trafficSim.ships,
        this.elapsedSec,
        this.lastInterpAlpha
      );
    }

    if (all || scope.roadMask) {
      this.roadProximityMask = computeRoadProximityMask(
        this.world.terrain.heights,
        this.world.roads
      );
      this.refreshAllowedOverlay();
    } else if (dirtyChunks.size > 0) {
      this.refreshAllowedOverlay();
    }
    if (all || scope.minimap) {
      this.rebuildMinimapGrid();
    }
  }

  private rebuildMinimapGrid(): void {
    const out = this.minimapGrid;
    const heights = this.world.terrain.heights;
    const roads = this.world.roads;
    const flyovers = this.world.flyovers;
    const zones = this.world.zones;
    for (let gz = 0; gz < GRID_SIZE; gz++) {
      for (let gx = 0; gx < GRID_SIZE; gx++) {
        const idx = cellIndex(gx, gz);
        if (roads[idx] !== ROAD_NONE || flyovers[idx] !== FLYOVER_NONE) {
          out[idx] = 2;
        } else if (isWaterCell(heights, gx, gz)) {
          out[idx] = 1;
        } else {
          const zc = zones[idx];
          if (zc === ZONE_RES_LOW || zc === ZONE_RES_HIGH) {
            out[idx] = 3;
          } else if (zc === ZONE_COM_LOW || zc === ZONE_COM_HIGH) {
            out[idx] = 4;
          } else if (zc === ZONE_IND || zc === ZONE_IND_HIGH) {
            out[idx] = 5;
          } else {
            out[idx] = 0;
          }
        }
      }
    }
    for (let i = 0; i < this.world.facilities.length; i++) {
      const f = this.world.facilities[i];
      for (let dz = 0; dz < f.footprint; dz++) {
        for (let dx = 0; dx < f.footprint; dx++) {
          const cx = f.gx + dx;
          const cz = f.gz + dz;
          if (isValidCell(cx, cz)) {
            out[cellIndex(cx, cz)] = 6;
          }
        }
      }
    }
    this.minimapVersion++;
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

  private syncCameraTracker(): void {
    if (!this.cityCamera) return;
    this.lastCamYaw = this.cityCamera.getYawRad();
    this.lastCamDist = this.cityCamera.camera.position.distanceTo(this.cityCamera.controls.target);
    this.lastCamTargetX = this.cityCamera.controls.target.x;
    this.lastCamTargetZ = this.cityCamera.controls.target.z;
  }

  private hasRoadNetworkUtility(kind: 'power' | 'water'): boolean {
    const arr = kind === 'power' ? this.fields.powerCoverage : this.fields.waterCoverage;
    for (let i = 0; i < TOTAL_CELLS; i++) {
      if (this.world.roads[i] !== ROAD_NONE && arr[i] > 0) {
        return true;
      }
    }
    return false;
  }

  private syncUtilityTrackers(): void {
    this.lastRoadHasPower = this.hasRoadNetworkUtility('power');
    this.lastRoadHasWater = this.hasRoadNetworkUtility('water');
  }

  private emitUtilityAndMilestoneEvents(
    simRes: { newlyUnlockedMilestone: MilestoneDef | null },
    source: 'plant' | 'pump' | 'road' | 'sim'
  ): void {
    const hasPower = this.hasRoadNetworkUtility('power');
    const hasWater = this.hasRoadNetworkUtility('water');
    const metrics = this.world.sim.metrics;
    const poweredCount = Math.max(0, this.world.buildings.length - metrics.unpoweredCount);
    const wateredCount = Math.max(0, this.world.buildings.length - metrics.unwateredCount);

    if (
      metrics.powerCapacity > 0 &&
      hasPower &&
      (!this.lastRoadHasPower || source === 'plant')
    ) {
      this.events.emit('powerConnected', {
        poweredCount,
        powerCapacity: metrics.powerCapacity,
        powerDemand: metrics.powerDemand,
        source: source === 'pump' ? 'sim' : source,
      });
    }

    if (
      metrics.waterCapacity > 0 &&
      hasWater &&
      (!this.lastRoadHasWater || source === 'pump')
    ) {
      this.events.emit('waterConnected', {
        wateredCount,
        waterCapacity: metrics.waterCapacity,
        waterDemand: metrics.waterDemand,
        source: source === 'plant' ? 'sim' : source,
      });
    }

    this.lastRoadHasPower = hasPower;
    this.lastRoadHasWater = hasWater;

    if (simRes.newlyUnlockedMilestone) {
      this.events.emit('milestoneReached', {
        milestone: simRes.newlyUnlockedMilestone,
        population: this.world.sim.population,
      });
    }
  }

  private emitProblemDetected(
    type:
      | 'no_road_for_zone'
      | 'road_blocked'
      | 'sea_lane_blocked'
      | 'facility_blocked'
      | 'low_funds'
      | 'unpowered'
      | 'unwatered'
      | 'crisis',
    message: string,
    cell?: { gx: number; gz: number }
  ): void {
    this.events.emit('problemDetected', {
      type,
      gx: cell?.gx,
      gz: cell?.gz,
      message,
    });
  }

  private isRoadToolLocked(mode = this.toolState.roadMode): MilestoneDef | null {
    if (mode === 'avenue' && !isMilestoneUnlocked(this.world.sim.unlockedMilestones, 'village')) {
      const m = MILESTONES.find((item) => item.id === 'village');
      return m ? (this.world.sim.starter ? { ...m, population: GUIDED_FIRST_MILESTONE_POP } : m) : null;
    }
    if (
      (mode === 'highway' || mode === 'flyover') &&
      !isMilestoneUnlocked(this.world.sim.unlockedMilestones, 'city')
    ) {
      return MILESTONES.find((m) => m.id === 'city') ?? null;
    }
    return null;
  }

  private isZoneToolLocked(type = this.toolState.zoneType): MilestoneDef | null {
    if (
      (type === 'res_high' || type === 'com_high' || type === 'ind_high') &&
      !isMilestoneUnlocked(this.world.sim.unlockedMilestones, 'village')
    ) {
      const m = MILESTONES.find((item) => item.id === 'village');
      return m ? (this.world.sim.starter ? { ...m, population: GUIDED_FIRST_MILESTONE_POP } : m) : null;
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
    if (
      this.isPlaying &&
      cell &&
      this.hoverCell &&
      cell.gx === this.hoverCell.gx &&
      cell.gz === this.hoverCell.gz
    ) {
      return;
    }
    this.hoverCell = cell;
    if (!this.isPlaying || !cell) {
      this.roadRenderer.setPreview([], this.world.terrain.heights);
      this.zoneRenderer.setPreview([], this.world.terrain.heights, ZONE_NONE);
      this.facilityRenderer.setPreview(null, null, false, this.world.terrain.heights);
      this.buildingRenderer.setHoverHighlight(null);
      this.livePreviewCost = null;
      this.livePreviewCount = 0;
      this.livePreviewHint = null;
      this.emitCursorPreview();
      return;
    }

    const hoveredBuilding = findBuildingAtCell(this.world.buildings, cell.gx, cell.gz);
    const hoveredFacility = findFacilityAtCell(this.world.facilities, cell.gx, cell.gz);
    if (hoveredBuilding) {
      const w = cellToWorld(hoveredBuilding.gx, hoveredBuilding.gz);
      const off = hoveredBuilding.footprint === 2 ? 0.5 : 0;
      const gy = getCellHeight(this.world.terrain.heights, hoveredBuilding.gx, hoveredBuilding.gz);
      this.buildingRenderer.setHoverHighlight({
        x: w.x + off,
        y: gy,
        z: w.z + off,
        footprint: hoveredBuilding.footprint,
        height: 0.45 + hoveredBuilding.level * 0.45 * (hoveredBuilding.footprint === 2 ? 1.2 : 1),
      });
    } else if (hoveredFacility) {
      const w = cellToWorld(hoveredFacility.gx, hoveredFacility.gz);
      const off = hoveredFacility.footprint === 2 ? 0.5 : 0;
      const gy = getCellHeight(this.world.terrain.heights, hoveredFacility.gx, hoveredFacility.gz);
      this.buildingRenderer.setHoverHighlight({
        x: w.x + off,
        y: gy,
        z: w.z + off,
        footprint: hoveredFacility.footprint,
        height: hoveredFacility.footprint === 2 ? 1.1 : 0.72,
      });
    } else {
      this.buildingRenderer.setHoverHighlight(null);
    }

    if (this.toolState.category === 'roads') {
      const locked = this.isRoadToolLocked();
      if (this.toolState.roadMode === 'flyover') {
        const rawPlan = planFlyoverStroke(
          this.world.terrain.heights,
          this.world.flyovers,
          [cell],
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

        this.roadRenderer.setPreview(plan.cells, this.world.terrain.heights, FLYOVER_ELEVATION);
        this.zoneRenderer.setPreview([], this.world.terrain.heights, ZONE_NONE);
        this.facilityRenderer.setPreview(null, null, false, this.world.terrain.heights);
        this.livePreviewCost = plan.totalCost;
        this.livePreviewCount = plan.cells.length;
        this.livePreviewValid = plan.allValid;
        this.livePreviewHint = locked ? `Requires ${locked.name} (${locked.population.toLocaleString()} pop)` : null;
      } else {
        const rawPlan = planRoadStroke(
          this.world.terrain.heights,
          this.world.roads,
          this.world.zones,
          [cell],
          this.toolState.roadMode,
          this.world.treasury,
          this.world.sim.sandbox,
          this.toolState.roadUpgradeMode
        );
        const plan = locked
          ? {
            cells: rawPlan.cells.map((c) => ({ ...c, valid: false })),
            totalCost: rawPlan.totalCost,
            allValid: false,
          }
          : this.filterFacilityBlockedRoadCells(rawPlan);

        this.roadRenderer.setPreview(plan.cells, this.world.terrain.heights, 0);
        this.zoneRenderer.setPreview([], this.world.terrain.heights, ZONE_NONE);
        this.facilityRenderer.setPreview(null, null, false, this.world.terrain.heights);
        this.livePreviewCost = plan.totalCost;
        this.livePreviewCount = plan.cells.length;
        this.livePreviewValid = plan.allValid;
        this.livePreviewHint = locked ? `Requires ${locked.name} (${locked.population.toLocaleString()} pop)` : null;
      }
    } else if (this.toolState.category === 'sea_lanes') {
      const plan = planSeaLaneStroke(
        this.world.terrain.heights,
        this.world.seaLanes,
        [cell],
        this.world.treasury,
        this.world.sim.sandbox
      );
      this.roadRenderer.setPreview(plan.cells, this.world.terrain.heights, 0.06);
      this.zoneRenderer.setPreview([], this.world.terrain.heights, ZONE_NONE);
      this.facilityRenderer.setPreview(null, null, false, this.world.terrain.heights);
      this.livePreviewCost = plan.totalCost;
      this.livePreviewCount = plan.cells.length;
      this.livePreviewValid = plan.allValid;
      this.livePreviewHint = plan.allValid ? 'Navigable shipping channel' : 'Must be placed on water';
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
      this.livePreviewHint = locked
        ? `Requires ${locked.name} (${locked.population.toLocaleString()} pop)`
        : !this.livePreviewValid
          ? 'Needs road within 2 tiles'
          : null;
    } else if (isFacilityDockCategory(this.toolState.category)) {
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

    this.emitCursorPreview();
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
      const line = computeRoadLineCells(
        start.gx,
        start.gz,
        end.gx,
        end.gz,
        this.toolState.roadPathMode
      );
      if (this.toolState.roadMode === 'flyover') {
        const rawPlan = planFlyoverStroke(
          this.world.terrain.heights,
          this.world.flyovers,
          line,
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

        this.roadRenderer.setPreview(plan.cells, this.world.terrain.heights, FLYOVER_ELEVATION);
        this.zoneRenderer.setPreview([], this.world.terrain.heights, ZONE_NONE);
        this.livePreviewCost = plan.totalCost;
        this.livePreviewCount = plan.cells.length;
        this.livePreviewValid = plan.allValid;
        this.livePreviewHint = locked ? `Requires ${locked.name}` : null;
      } else {
        const rawPlan = planRoadStroke(
          this.world.terrain.heights,
          this.world.roads,
          this.world.zones,
          line,
          this.toolState.roadMode,
          this.world.treasury,
          this.world.sim.sandbox,
          this.toolState.roadUpgradeMode
        );
        const plan = locked
          ? {
            cells: rawPlan.cells.map((c) => ({ ...c, valid: false })),
            totalCost: rawPlan.totalCost,
            allValid: false,
          }
          : this.filterFacilityBlockedRoadCells(rawPlan);

        this.roadRenderer.setPreview(plan.cells, this.world.terrain.heights, 0);
        this.zoneRenderer.setPreview([], this.world.terrain.heights, ZONE_NONE);
        this.livePreviewCost = plan.totalCost;
        this.livePreviewCount = plan.cells.length;
        this.livePreviewValid = plan.allValid;
        this.livePreviewHint = locked ? `Requires ${locked.name}` : null;
      }
    } else if (this.toolState.category === 'sea_lanes') {
      const line = computeRoadLineCells(
        start.gx,
        start.gz,
        end.gx,
        end.gz,
        this.toolState.roadPathMode
      );
      const plan = planSeaLaneStroke(
        this.world.terrain.heights,
        this.world.seaLanes,
        line,
        this.world.treasury,
        this.world.sim.sandbox
      );
      this.roadRenderer.setPreview(plan.cells, this.world.terrain.heights, 0.06);
      this.zoneRenderer.setPreview([], this.world.terrain.heights, ZONE_NONE);
      this.livePreviewCost = plan.totalCost;
      this.livePreviewCount = plan.cells.length;
      this.livePreviewValid = plan.allValid;
      this.livePreviewHint = plan.allValid ? 'Shipping Lane' : 'Water tiles only';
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
      this.livePreviewHint = locked
        ? `Requires ${locked.name}`
        : !this.livePreviewValid
          ? 'Needs road within 2 tiles'
          : null;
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

    this.emitCursorPreview();
  }

  private handleDragCommit(
    start: { gx: number; gz: number },
    end: { gx: number; gz: number }
  ): void {
    if (this.toolState.category === 'roads') {
      const catLock = getDockCategoryUnlockState('roads', {
        tutorialState: this.world.tutorialState,
        population: this.world.sim.population,
        unlockedMilestones: this.world.sim.unlockedMilestones,
      });
      const locked = this.isRoadToolLocked();
      if (!catLock.unlocked && catLock.reason) {
        this.showNotice(catLock.reason);
      } else if (locked) {
        const label =
          this.toolState.roadMode === 'flyover'
            ? 'Elevated Flyovers'
            : this.toolState.roadMode === 'highway'
              ? 'Highways'
              : 'Avenues';
        this.showNotice(
          STRINGS.unlocks.milestoneLocked(label, locked.name, locked.population)
        );
      } else if (this.toolState.roadMode === 'flyover') {
        const line = computeRoadLineCells(
          start.gx,
          start.gz,
          end.gx,
          end.gz,
          this.toolState.roadPathMode
        );
        const rawPlan = planFlyoverStroke(
          this.world.terrain.heights,
          this.world.flyovers,
          line,
          this.world.treasury,
          this.world.sim.sandbox
        );
        const plan = this.filterFacilityBlockedRoadCells(rawPlan);

        if (plan.cells.some((c) => c.valid)) {
          const preSnap = this.makeSnapshot();
          const res = applyFlyoverPlan(
            this.world.terrain,
            this.world.roads,
            this.world.flyovers,
            plan
          );
          if (res.changed) {
            if (!this.world.sim.sandbox) {
              this.world.treasury -= res.spent;
            }
            this.history.pushUndo(preSnap);
            this.trafficSim.onRoadsChanged(
              this.world.roads,
              this.world.terrain.heights,
              res.builtCells,
              this.world.settings.driveSide,
              this.world.flyovers
            );
            markRoadNetworkDirty(this.fields);
            const simRes = recomputeCitySimulationNow(
              this.world.sim,
              this.world,
              this.fields,
              this.buildSimTrafficInput()
            );
            this.coverageDirty = true;
            this.updateAdvisorTips(simRes.advisorTips);
            this.syncAllRenderers(new Set<number>(), {
              roads: true,
              minimap: true,
              traffic: true,
            });
            this.audio.playRoadPlace(res.builtCells.length);
            this.events.emit('roadBuilt', {
              roadMode: 'flyover',
              length: res.builtCells.length,
              upgradeCount: 0,
              cells: res.builtCells,
            });
            this.emitUtilityAndMilestoneEvents(simRes, 'road');
            this.scheduleSave();
          }
        } else {
          this.showNotice(STRINGS.problems.flyoverBlocked);
          this.emitProblemDetected('road_blocked', STRINGS.problems.flyoverBlocked, end);
        }
      } else {
        const line = computeRoadLineCells(
          start.gx,
          start.gz,
          end.gx,
          end.gz,
          this.toolState.roadPathMode
        );
        const rawPlan = planRoadStroke(
          this.world.terrain.heights,
          this.world.roads,
          this.world.zones,
          line,
          this.toolState.roadMode,
          this.world.treasury,
          this.world.sim.sandbox,
          this.toolState.roadUpgradeMode
        );
        const plan = this.filterFacilityBlockedRoadCells(rawPlan);

        if (plan.cells.some((c) => c.valid)) {
          let upgradeCount = 0;
          for (let i = 0; i < plan.cells.length; i++) {
            const c = plan.cells[i];
            if (!c.valid) continue;
            const prevCode = this.world.roads[cellIndex(c.gx, c.gz)];
            if (prevCode !== ROAD_NONE && prevCode !== c.targetCode) {
              upgradeCount++;
            }
          }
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
            refreshFlyoverRamps(this.world.terrain.heights, this.world.roads, this.world.flyovers);
            this.history.pushUndo(preSnap);
            this.trafficSim.onRoadsChanged(
              this.world.roads,
              this.world.terrain.heights,
              res.builtCells,
              this.world.settings.driveSide,
              this.world.flyovers
            );
            markRoadNetworkDirty(this.fields);
            const simRes = recomputeCitySimulationNow(
              this.world.sim,
              this.world,
              this.fields,
              this.buildSimTrafficInput()
            );
            this.coverageDirty = true;
            this.updateAdvisorTips(simRes.advisorTips);
            this.syncAllRenderers(getDirtyChunksForCells(res.dirtyCells), {
              paint: true,
              trees: true,
              roads: true,
              zones: true,
              buildings: true,
              roadMask: true,
              minimap: true,
              traffic: true,
            });
            this.audio.playRoadPlace(res.builtCells.length);
            this.events.emit('roadBuilt', {
              roadMode: this.toolState.roadMode,
              length: res.builtCells.length,
              upgradeCount,
              cells: res.builtCells,
            });
            this.emitUtilityAndMilestoneEvents(simRes, 'road');
            this.scheduleSave();

            if (!plan.allValid) {
              this.showNotice(STRINGS.problems.roadPartialSkipped(MAX_BRIDGE_LENGTH));
            }
          }
        } else {
          const noFunds = !this.world.sim.sandbox && this.world.treasury < 10;
          const msg = noFunds
            ? STRINGS.problems.lowFunds
            : STRINGS.problems.roadBlocked(MAX_BRIDGE_LENGTH);
          this.showNotice(msg);
          this.emitProblemDetected(noFunds ? 'low_funds' : 'road_blocked', msg, end);
        }
      }
    } else if (this.toolState.category === 'sea_lanes') {
      const catLock = getDockCategoryUnlockState('sea_lanes', {
        tutorialState: this.world.tutorialState,
        population: this.world.sim.population,
        unlockedMilestones: this.world.sim.unlockedMilestones,
      });
      if (!catLock.unlocked && catLock.reason) {
        this.showNotice(catLock.reason);
      } else {
        const line = computeRoadLineCells(
          start.gx,
          start.gz,
          end.gx,
          end.gz,
          this.toolState.roadPathMode
        );
        const plan = planSeaLaneStroke(
          this.world.terrain.heights,
          this.world.seaLanes,
          line,
          this.world.treasury,
          this.world.sim.sandbox
        );
        if (plan.cells.some((c) => c.valid)) {
          const preSnap = this.makeSnapshot();
          const res = applySeaLanePlan(this.world.seaLanes, plan);
          if (res.changed) {
            if (!this.world.sim.sandbox) {
              this.world.treasury -= res.spent;
            }
            this.history.pushUndo(preSnap);
            this.trafficSim.markSeaLanesDirty();
            const simRes = recomputeCitySimulationNow(
              this.world.sim,
              this.world,
              this.fields,
              this.buildSimTrafficInput()
            );
            this.coverageDirty = true;
            this.updateAdvisorTips(simRes.advisorTips);
            this.syncAllRenderers(new Set<number>(), { roads: true });
            this.audio.playRoadPlace(res.builtCells.length);
            this.scheduleSave();
            if (!plan.allValid) {
              this.showNotice(STRINGS.problems.seaLanePartial);
            }
          }
        } else {
          this.showNotice(STRINGS.problems.seaLaneWaterOnly);
          this.emitProblemDetected('sea_lane_blocked', STRINGS.problems.seaLaneWaterOnly, end);
        }
      }
    } else if (this.toolState.category === 'zones') {
      const locked = this.isZoneToolLocked();
      if (locked) {
        this.showNotice(STRINGS.unlocks.highDensityLocked(locked.name, locked.population));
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
          if (res.changedZoneCells.length > 0 && targetCode !== ZONE_NONE) {
            this.world.sim.spawnCooldownSec = Math.min(this.world.sim.spawnCooldownSec, 0.35);
          }
          this.history.pushUndo(preSnap);
          const simRes = recomputeCitySimulationNow(this.world.sim, this.world, this.fields);
          this.coverageDirty = true;
          this.updateAdvisorTips(simRes.advisorTips);
          const dirtyTerrain = res.dirtyTerrainCells.length > 0;
          this.syncAllRenderers(
            dirtyTerrain ? getDirtyChunksForCells(res.dirtyTerrainCells) : new Set<number>(),
            {
              paint: true,
              trees: true,
              zones: true,
              buildings: true,
              roadMask: dirtyTerrain,
              minimap: true,
            }
          );
          this.audio.playZonePaint(end.gx, end.gz);
          if (res.changedZoneCells.length > 0 && targetCode !== ZONE_NONE) {
            this.events.emit('zonePainted', {
              zoneType: this.toolState.zoneType,
              zoneCode: targetCode,
              count: res.changedZoneCells.length,
              cells: res.changedZoneCells,
            });
          }
          this.emitUtilityAndMilestoneEvents(simRes, 'sim');
          this.scheduleSave();
        } else if (res.affectedCells.length === 0 && rawCells.length > 0) {
          this.showNotice(STRINGS.problems.noRoadNearby);
          this.emitProblemDetected('no_road_for_zone', STRINGS.problems.noRoadNearby, end);
        }
      }
    } else if (this.toolState.category === 'bulldoze') {
      const cells = Array.from(this.brushPreviewCells.values());
      if (cells.length > 0) {
        const preSnap = this.makeSnapshot();
        let refund = 0;
        let changed = false;
        let roadChanged = false;
        let flyoverChanged = false;
        let seaChanged = false;
        let zoneChanged = false;
        let buildingChanged = false;
        let facilityChanged = false;

        const bRes = removeBuildingsAtCells(this.world.buildings, cells);
        if (bRes.removedCount > 0) {
          this.world.buildings = bRes.buildings;
          changed = true;
          buildingChanged = true;
        }

        const fRes = removeFacilitiesAtCells(this.world.facilities, cells);
        if (fRes.removedCount > 0) {
          this.world.facilities = fRes.facilities;
          refund += fRes.refund;
          changed = true;
          facilityChanged = true;
        }

        for (let i = 0; i < cells.length; i++) {
          const c = cells[i];
          const rRefund = bulldozeRoadCell(this.world.roads, c.gx, c.gz);
          if (rRefund > 0) {
            refund += rRefund;
            changed = true;
            roadChanged = true;
          }
          const flyRefund = bulldozeFlyoverCell(this.world.flyovers, c.gx, c.gz);
          if (flyRefund > 0) {
            refund += flyRefund;
            changed = true;
            flyoverChanged = true;
          }
          const seaRefund = bulldozeSeaLaneCell(this.world.seaLanes, c.gx, c.gz);
          if (seaRefund > 0) {
            refund += seaRefund;
            changed = true;
            seaChanged = true;
          }
          if (bulldozeZoneCell(this.world.zones, c.gx, c.gz)) {
            changed = true;
            zoneChanged = true;
          }
        }

        if (changed) {
          if (!this.world.sim.sandbox) {
            this.world.treasury += refund;
          }
          if (roadChanged || flyoverChanged) {
            refreshFlyoverRamps(this.world.terrain.heights, this.world.roads, this.world.flyovers);
            this.trafficSim.onRoadsChanged(
              this.world.roads,
              this.world.terrain.heights,
              cells,
              this.world.settings.driveSide,
              this.world.flyovers
            );
            markRoadNetworkDirty(this.fields);
          }
          if (seaChanged) {
            this.trafficSim.markSeaLanesDirty();
          }
          this.history.pushUndo(preSnap);
          const simRes = recomputeCitySimulationNow(
            this.world.sim,
            this.world,
            this.fields,
            this.buildSimTrafficInput()
          );
          this.coverageDirty = true;
          this.updateAdvisorTips(simRes.advisorTips);
          this.buildingRenderer.triggerBulldozeDust(cells, this.world.terrain.heights);
          this.syncAllRenderers(new Set<number>(), {
            paint: roadChanged || zoneChanged,
            roads: roadChanged || flyoverChanged || seaChanged,
            zones: zoneChanged || roadChanged,
            buildings: buildingChanged || roadChanged,
            facilities: facilityChanged,
            roadMask: roadChanged,
            minimap: roadChanged || flyoverChanged || zoneChanged || facilityChanged,
            traffic: roadChanged || flyoverChanged,
          });
          this.audio.playBulldoze();
          this.scheduleSave();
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
      this.emitCursorPreview();
    }
    this.emitHud(true);
  }

  private handlePlaceFacility(cell: { gx: number; gz: number }): void {
    const type = this.toolState.facilityType;
    const def = FACILITY_DEFS[type];
    const catLock = getDockCategoryUnlockState(def.uiCategory, {
      tutorialState: this.world.tutorialState,
      population: this.world.sim.population,
      unlockedMilestones: this.world.sim.unlockedMilestones,
    });
    if (!catLock.unlocked && catLock.reason) {
      this.showNotice(catLock.reason);
      return;
    }
    if (!isMilestoneUnlocked(this.world.sim.unlockedMilestones, def.milestone)) {
      const m = MILESTONES.find((item) => item.id === def.milestone);
      const popReq =
        this.world.sim.starter && def.milestone === 'village'
          ? GUIDED_FIRST_MILESTONE_POP
          : m?.population ?? 0;
      this.showNotice(
        STRINGS.unlocks.milestoneLocked(def.label, m?.name ?? def.milestone, popReq)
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
      const reason = res.reason ?? STRINGS.problems.facilityBlockedDefault;
      this.showNotice(reason);
      this.emitProblemDetected(
        reason.toLowerCase().includes('funds') ? 'low_funds' : 'facility_blocked',
        reason,
        cell
      );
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
    this.coverageDirty = true;
    this.updateAdvisorTips(simRes.advisorTips);
    this.syncAllRenderers(getDirtyChunksForCells(res.cells), {
      paint: true,
      trees: true,
      zones: true,
      buildings: true,
      facilities: true,
      minimap: true,
    });
    this.audio.playFacilityPlace();
    const sourceKind =
      def.powerOutput > 0 ? 'plant' : def.waterOutput > 0 ? 'pump' : 'sim';
    this.emitUtilityAndMilestoneEvents(simRes, sourceKind);
    if (def.category !== 'utilities') {
      this.events.emit('serviceBuilt', {
        facility: res.placed,
        category: def.uiCategory,
        serviceKind: type,
      });
    }
    this.scheduleSave();
    this.showNotice(`Built ${def.label}.`);
    if (this.hoverCell) {
      this.handleHoverCell(this.hoverCell);
    }
    this.emitHud(true);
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
    this.emitCursorPreview();
  }

  private handleInspectCell(cell: { gx: number; gz: number }): void {
    if (!isValidCell(cell.gx, cell.gz)) return;
    const idx = cellIndex(cell.gx, cell.gz);
    const elevation = Number(getCellHeight(this.world.terrain.heights, cell.gx, cell.gz).toFixed(2));
    const b = findBuildingAtCell(this.world.buildings, cell.gx, cell.gz);
    const f = findFacilityAtCell(this.world.facilities, cell.gx, cell.gz);
    const transitPct = Math.round((this.fields.transit[idx] ?? 0) * 100);

    if (b) {
      const w = cellToWorld(b.gx, b.gz);
      const off = b.footprint === 2 ? 0.5 : 0;
      this.buildingRenderer.setSelectionMarker({
        x: w.x + off,
        y: elevation,
        z: w.z + off,
        footprint: b.footprint,
      });
      const bThumb =
        b.zoneCode === ZONE_RES_LOW
          ? 'thumb-house-low'
          : b.zoneCode === ZONE_RES_HIGH
            ? 'thumb-apartment-high'
            : b.zoneCode === ZONE_COM_LOW
              ? 'thumb-shop-low'
              : b.zoneCode === ZONE_COM_HIGH
                ? 'thumb-office-tower'
                : b.zoneCode === ZONE_IND || b.zoneCode === ZONE_IND_HIGH
                  ? b.level >= 2 || b.zoneCode === ZONE_IND_HIGH
                    ? 'thumb-factory'
                    : 'thumb-warehouse'
                  : undefined;
      this.inspectedInfo = {
        gx: b.gx,
        gz: b.gz,
        entityType: 'building',
        entityId: b.id,
        title: getBuildingDisplayName(b),
        subtitle: `Building #${b.id} · Level ${b.level}`,
        zoneLabel: getZoneLabel(b.zoneCode),
        level: b.level,
        footprint: `${b.footprint}x${b.footprint} lot`,
        elevation,
        thumbId: bThumb,
        residents: b.residents,
        jobs: b.jobs,
        happiness: b.happiness,
        landValue: b.landValue,
        hasPower: b.hasPower,
        hasWater: b.hasWater,
        abandoned: b.abandoned,
        transitPct,
        serviceSummary: `Fire ${Math.round(this.fields.fire[idx] * 100)}% · Police ${Math.round(this.fields.police[idx] * 100)}% · Health ${Math.round(this.fields.clinic[idx] * 100)}%`,
        fixHint: buildBuildingFixHint(b, this.fields),
      };
    } else if (f) {
      const w = cellToWorld(f.gx, f.gz);
      const off = f.footprint === 2 ? 0.5 : 0;
      this.buildingRenderer.setSelectionMarker({
        x: w.x + off,
        y: elevation,
        z: w.z + off,
        footprint: f.footprint,
      });
      const def = FACILITY_DEFS[f.type];
      const operational = isFacilityOperational(f);
      const outputLabel =
        def.powerOutput > 0
          ? `${def.powerOutput} MW Power`
          : def.waterOutput > 0
            ? `${def.waterOutput} kL Water`
            : def.serviceRadius > 0
              ? `${def.serviceRadius}-cell Coverage`
              : 'Citywide Civic Bonus';
      this.inspectedInfo = {
        gx: f.gx,
        gz: f.gz,
        entityType: 'facility',
        entityId: f.id,
        title: def.label,
        subtitle: f.manualDisabled
          ? 'Turned Off (Manual Shutdown)'
          : operational
            ? 'Operational Municipal Facility'
            : 'Closed (Treasury Crisis)',
        zoneLabel: def.summary,
        level: null,
        footprint: `${f.footprint}x${f.footprint} lot`,
        elevation,
        thumbId: facilityTypeToThumbId(f.type),
        landValue: Math.round(this.fields.landValue[idx] * 100),
        canToggle: true,
        isOperational: operational,
        manualDisabled: Boolean(f.manualDisabled),
        upkeep: f.manualDisabled ? 0 : def.upkeep,
        outputLabel,
        transitPct,
        fixHint: f.manualDisabled
          ? 'Turn back On to restore output & coverage.'
          : operational
            ? `Monthly upkeep: $${def.upkeep}/mo`
            : 'Restore positive treasury balance to reopen.',
      };
    } else if (this.world.flyovers[idx] !== FLYOVER_NONE) {
      const w = cellToWorld(cell.gx, cell.gz);
      this.buildingRenderer.setSelectionMarker({
        x: w.x,
        y: elevation + FLYOVER_ELEVATION,
        z: w.z,
        footprint: 1,
      });
      const isRamp = this.world.flyovers[idx] === FLYOVER_RAMP;
      this.inspectedInfo = {
        gx: cell.gx,
        gz: cell.gz,
        entityType: 'flyover',
        title: isRamp ? 'Flyover On-Ramp' : 'Elevated Flyover',
        subtitle: `Tile (${cell.gx}, ${cell.gz})`,
        zoneLabel: this.world.roads[idx] !== ROAD_NONE ? 'Grade-separated over ground road' : 'Elevated expressway viaduct',
        level: null,
        footprint: '1x1 span',
        elevation: Number((elevation + FLYOVER_ELEVATION).toFixed(2)),
        outputLabel: '6,500 veh/h · Express',
        transitPct,
        fixHint: isRamp ? 'Automatically links flyover traffic to the ground street grid.' : 'Carries high-speed express traffic above city intersections.',
      };
    } else if (this.world.roads[idx] !== ROAD_NONE) {
      const w = cellToWorld(cell.gx, cell.gz);
      this.buildingRenderer.setSelectionMarker({
        x: w.x,
        y: elevation,
        z: w.z,
        footprint: 1,
      });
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
        entityType: 'road',
        title: label,
        subtitle: `Tile (${cell.gx}, ${cell.gz})`,
        zoneLabel: cid >= 0 ? `Road Network #${cid + 1}` : 'Road Network',
        level: null,
        footprint: '1x1 tile',
        elevation,
        landValue: Math.round(this.fields.landValue[idx] * 100),
        hasPower: this.fields.powerCoverage[idx] > 0.1,
        hasWater: this.fields.waterCoverage[idx] > 0.1,
        transitPct,
      };
    } else if (this.world.seaLanes[idx] !== SEA_LANE_NONE) {
      const w = cellToWorld(cell.gx, cell.gz);
      this.buildingRenderer.setSelectionMarker({
        x: w.x,
        y: 0.08,
        z: w.z,
        footprint: 1,
      });
      this.inspectedInfo = {
        gx: cell.gx,
        gz: cell.gz,
        entityType: 'sea_lane',
        title: 'Shipping Sea Lane',
        subtitle: `Channel (${cell.gx}, ${cell.gz})`,
        zoneLabel: 'Marked maritime route for cargo & cruise ships',
        level: null,
        footprint: '1x1 channel',
        elevation,
        outputLabel: 'Navigable Sea Route',
        fixHint: 'Connect sea lanes near Cargo Harbors and Cruise Ports to increase shipping traffic.',
      };
    } else if (this.world.zones[idx] !== ZONE_NONE) {
      const w = cellToWorld(cell.gx, cell.gz);
      this.buildingRenderer.setSelectionMarker({
        x: w.x,
        y: elevation,
        z: w.z,
        footprint: 1,
      });
      this.inspectedInfo = {
        gx: cell.gx,
        gz: cell.gz,
        entityType: 'zone',
        title: getZoneLabel(this.world.zones[idx]),
        subtitle: `Tile (${cell.gx}, ${cell.gz})`,
        zoneLabel: 'Awaiting demand & construction',
        level: null,
        footprint: '1x1 tile',
        elevation,
        landValue: Math.round(this.fields.landValue[idx] * 100),
        hasPower: this.fields.powerCoverage[idx] > 0.1,
        hasWater: this.fields.waterCoverage[idx] > 0.1,
        transitPct,
      };
    } else {
      const w = cellToWorld(cell.gx, cell.gz);
      this.buildingRenderer.setSelectionMarker({
        x: w.x,
        y: elevation,
        z: w.z,
        footprint: 1,
      });
      const water = isWaterCell(this.world.terrain.heights, cell.gx, cell.gz);
      this.inspectedInfo = {
        gx: cell.gx,
        gz: cell.gz,
        entityType: 'terrain',
        title: water ? 'River / Bay Water' : elevation > 6.5 ? 'Alpine Mountain Slope' : 'Open Valley Land',
        subtitle: `Tile (${cell.gx}, ${cell.gz})`,
        zoneLabel: water ? `Bridge up to ${MAX_BRIDGE_LENGTH} cells · Sea Lanes supported` : 'Undeveloped terrain',
        level: null,
        footprint: null,
        elevation,
        landValue: water ? undefined : Math.round(this.fields.landValue[idx] * 100),
      };
    }

    this.audio.playUiTick();
    this.emitHud(true);
  }

  public showNoticePublic(msg: string): void {
    this.showNotice(msg);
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

  private getEffectiveQualityConfig(): EffectiveQualityConfig {
    return resolveEffectiveQualityConfig(
      this.world.settings.quality,
      this.autoTier,
      this.isTouch,
      this.isSoftwareGl
    );
  }

  private computeTargetPixelRatio(quality: CitySettings['quality']): number {
    if (this.isSoftwareGl) return 1;
    const dpr = window.devicePixelRatio || 1;
    if (this.isTouch) return Math.min(dpr, MAX_PIXEL_RATIO_TOUCH);
    const desktopCap = quality === 'high' ? MAX_PIXEL_RATIO_DESKTOP : Math.min(1.5, MAX_PIXEL_RATIO_DESKTOP);
    return Math.min(dpr, desktopCap);
  }

  private applyQualityProfile(): void {
    const cfg = this.getEffectiveQualityConfig();
    if (!this.renderer || !this.sunLight) return;

    const nextPr = this.computeTargetPixelRatio(this.world.settings.quality);
    if (Math.abs(nextPr - this.currentPixelRatio) > 0.01) {
      this.currentPixelRatio = nextPr;
      this.renderer.setPixelRatio(nextPr);
      const w = Math.max(1, this.container.clientWidth);
      const h = Math.max(1, this.container.clientHeight);
      this.postProcessing?.resize(w, h);
    }

    this.renderer.shadowMap.enabled = cfg.shadows;
    this.sunLight.castShadow = cfg.shadows;

    if (cfg.shadowSize !== this.lastShadowSize) {
      this.lastShadowSize = cfg.shadowSize;
      this.sunLight.shadow.mapSize.set(cfg.shadowSize, cfg.shadowSize);
      if (this.sunLight.shadow.map) {
        this.sunLight.shadow.map.dispose();
        this.sunLight.shadow.map = null;
      }
    }

    this.roadRenderer?.setDetailPropsEnabled(cfg.allowStreetProps);

    const texCfg = resolveTextureQualityConfig({
      setting: this.world.settings.textures,
      quality: this.world.settings.quality,
      adaptiveTier: this.autoTier,
      isTouch: this.isTouch,
      maxHardwareAnisotropy: this.maxAniso,
    });
    this.roadRenderer?.setDetailDecalsEnabled(texCfg.detailDecals);
    void this.assetManager?.updateQuality(texCfg);
  }

  private buildSimTrafficInput(
    onFixedTick?: (fixedDt: number) => FixedTickSubMetrics | void
  ): SimTrafficInput {
    const stats = this.trafficSim.getStats();
    const cfg = this.getEffectiveQualityConfig();
    return {
      commutePenalty: stats.commutePenalty,
      trafficOverloaded: stats.overloadedStreetCount > 0,
      liveCellCongestion: this.trafficSim.cellCongestion,
      ticksPerSec: cfg.ticksPerSec,
      onFixedTick,
    };
  }

  private stepTrafficAndEntitiesFixed(
    fixedDt: number,
    qualityCfg: EffectiveQualityConfig
  ): FixedTickSubMetrics {
    this.trafficSim.step(
      fixedDt,
      this.world.roads,
      this.world.terrain.heights,
      this.world.buildings,
      this.world.facilities,
      this.world.sim.population,
      this.world.settings.driveSide,
      qualityCfg.vehicleCap,
      qualityCfg.pedCap,
      Math.random,
      false,
      this.world.seaLanes
    );

    const tEnt0 = performance.now();
    const citRes = this.citizenPool.step(fixedDt, this.world.buildings, Math.random);
    const reqRes = this.serviceRequests.step(fixedDt, this.world.facilities);
    const entitiesMs = performance.now() - tEnt0;

    if (!this.isShowcaseActive) {
      for (let i = 0; i < Math.min(4, citRes.spawnedIds.length); i++) {
        this.events.emit('citizenSpawned', {
          citizenId: citRes.spawnedIds[i],
          homeBuildingId: 0,
          totalSimulatedCitizens: citRes.simulatedCount,
        });
      }
      for (let i = 0; i < Math.min(4, citRes.departedIds.length); i++) {
        this.events.emit('citizenMovedOut', {
          citizenId: citRes.departedIds[i],
          totalSimulatedCitizens: citRes.simulatedCount,
        });
      }
      for (let i = 0; i < reqRes.dispatched.length; i++) {
        this.events.emit('serviceDispatched', reqRes.dispatched[i]);
      }
      for (let i = 0; i < reqRes.completed.length; i++) {
        this.events.emit('serviceCompleted', reqRes.completed[i]);
      }
      for (let i = 0; i < reqRes.expired.length; i++) {
        this.events.emit('serviceUnserved', reqRes.expired[i]);
      }
      const stats = this.trafficSim.getStats();
      const congestedNow = stats.overloadedStreetCount > 0;
      if (congestedNow && !this.lastCongestedState && stats.overloadedStreetCell) {
        this.lastCongestedState = true;
        this.events.emit('trafficCongested', {
          overloadedStreetCount: stats.overloadedStreetCount,
          maxCongestion: stats.maxCongestion,
          gx: stats.overloadedStreetCell.gx,
          gz: stats.overloadedStreetCell.gz,
        });
      } else if (!congestedNow && this.lastCongestedState) {
        this.lastCongestedState = false;
        this.events.emit('trafficResolved', { maxCongestion: stats.maxCongestion });
      }
    }

    return {
      routingMs: this.trafficSim.lastProfiler.routingMs,
      trafficMoveMs: this.trafficSim.lastProfiler.trafficMoveMs,
      spatialHashMs: this.trafficSim.lastProfiler.spatialHashMs,
      entitiesMs,
    };
  }

  private updateAtmosphereLighting(rainFactor = this.rainFactor, fogFactor = this.fogFactor): number {
    const dayTime = this.world.sim.dayTime;
    const nightFactor = getNightFactor(dayTime);

    const sunAngle = (dayTime - 0.25) * Math.PI * 2;
    const sunSin = Math.sin(sunAngle);
    const sunCos = Math.cos(sunAngle);
    const duskWeight = Math.max(0, 1 - Math.abs(sunSin) / 0.35) * (1 - nightFactor * 0.5);

    const sunX = sunCos * 38;
    const sunY = Math.max(6, sunSin * 28);
    const sunZ = 20;
    this.sunDirVec.set(sunX, sunY, sunZ).normalize();

    const target = this.cityCamera.controls.target;
    const camDist = this.cityCamera.camera.position.distanceTo(target);
    const snapped = computeTexelSnappedShadowTarget(
      target.x,
      target.y,
      target.z,
      camDist,
      this.sunDirVec,
      this.lastShadowSize
    );

    if (
      Math.abs(snapped.x - this.lastSnappedX) > 1e-4 ||
      Math.abs(snapped.y - this.lastSnappedY) > 1e-4 ||
      Math.abs(snapped.z - this.lastSnappedZ) > 1e-4 ||
      Math.abs(this.sunDirVec.x - this.lastSunDirX) > 1e-4 ||
      Math.abs(this.sunDirVec.y - this.lastSunDirY) > 1e-4 ||
      Math.abs(this.sunDirVec.z - this.lastSunDirZ) > 1e-4
    ) {
      this.lastSnappedX = snapped.x;
      this.lastSnappedY = snapped.y;
      this.lastSnappedZ = snapped.z;
      this.lastSunDirX = this.sunDirVec.x;
      this.lastSunDirY = this.sunDirVec.y;
      this.lastSunDirZ = this.sunDirVec.z;

      this.sunLight.target.position.set(snapped.x, snapped.y, snapped.z);
      this.sunLight.target.updateMatrixWorld();
      const sunDist = 48;
      this.sunLight.position.set(
        snapped.x + this.sunDirVec.x * sunDist,
        snapped.y + this.sunDirVec.y * sunDist,
        snapped.z + this.sunDirVec.z * sunDist
      );
    }

    const cam = this.sunLight.shadow.camera;
    if (Math.abs(cam.right - snapped.orthoRadius) > 0.25) {
      cam.left = -snapped.orthoRadius;
      cam.right = snapped.orthoRadius;
      cam.top = snapped.orthoRadius;
      cam.bottom = -snapped.orthoRadius;
      cam.updateProjectionMatrix();
    }

    _skyCur
      .copy(_skyDay)
      .lerp(_skyDusk, duskWeight * 0.72)
      .lerp(_skyOvercast, rainFactor * 0.45 + fogFactor * 0.32)
      .lerp(_skyNight, nightFactor);
    this.scene.background = _skyCur;
    this.fog.color.copy(_skyCur);
    this.fog.density = 0.0046 + rainFactor * 0.0038 + fogFactor * 0.015;

    _sunCur.copy(_sunDay).lerp(_sunDusk, duskWeight * 0.8).lerp(_sunNight, nightFactor);
    this.sunLight.color.copy(_sunCur);
    this.sunLight.intensity = 1.32 * (1 - nightFactor * 0.72) * (1 - rainFactor * 0.3);

    this.fillLight.intensity = 0.18 * (1 - nightFactor * 0.65) * (1 - rainFactor * 0.25);

    this.hemiLight.color.copy(_hemiSkyDay).lerp(_hemiSkyNight, nightFactor);
    this.hemiLight.groundColor.copy(_hemiGroundDay).lerp(_hemiGroundNight, nightFactor);
    this.hemiLight.intensity = 0.48 * (1 - nightFactor * 0.52);

    this.scene.environmentIntensity = 0.24 * (1 - nightFactor * 0.78);

    const effReducedMotion = this.reducedMotion || this.world.settings.reduceMotion;
    this.roadRenderer.updateNightGlow(nightFactor);
    this.roadRenderer.setWeatherWetness(rainFactor);
    this.buildingRenderer.updateNightGlow(nightFactor, this.elapsedSec, effReducedMotion);

    return nightFactor;
  }

  // --- Public UI Controls ---

  private hasUserSavedCity(): boolean {
    if (this.savedWorld.buildings.length > 0 || this.savedWorld.facilities.length > 0) {
      return true;
    }
    for (let i = 0; i < TOTAL_CELLS; i++) {
      if (
        this.savedWorld.roads[i] !== ROAD_NONE ||
        this.savedWorld.flyovers[i] !== FLYOVER_NONE ||
        this.savedWorld.seaLanes[i] !== SEA_LANE_NONE ||
        this.savedWorld.zones[i] !== ZONE_NONE
      ) {
        return true;
      }
    }
    return false;
  }

  public continueSavedCity(): void {
    this.input?.cancelActiveDrag();
    if (this.isShowcaseActive) {
      this.isShowcaseActive = false;
      this.world = this.savedWorld;
      this.countsDirty = true;
      this.trafficSim.reset(this.world.roads, this.world.flyovers);
      this.citizenPool.clear(true);
      this.serviceRequests.clear(true);
      resetCityFieldState(this.fields);
      this.history.clear();
      this.inspectedInfo = null;
      this.buildingRenderer.setSelectionMarker(null);
      this.popSampleAnchor = this.world.sim.population;
      this.populationTrend = 0;
      this.milestoneBanner = null;
      this.advisorDismissed = false;
      const simRes = recomputeCitySimulationNow(
        this.world.sim,
        this.world,
        this.fields,
        this.buildSimTrafficInput()
      );
      this.updateAdvisorTips(simRes.advisorTips);
      this.syncAllRenderers(allChunkIndices());
      if (this.world.tutorialState.startMode === 'guided' && this.world.buildings.length === 0) {
        const focus = cellToWorld(STARTER_CAMERA_FOCUS_CELL.gx, STARTER_CAMERA_FOCUS_CELL.gz);
        this.cityCamera.resetView();
        this.cityCamera.focusWorld(focus.x, focus.z);
      } else {
        this.cityCamera.resetView();
      }
      this.syncCameraTracker();
      this.syncUtilityTrackers();
      this.updateAtmosphereLighting();
    }
    this.isPlaying = true;
    this.input?.setEnabled(true);
    this.refreshAllowedOverlay();
    this.saveNow();
    this.emitHud(true);
  }

  public startNewCityFromTitle(
    seed: string,
    mode: GameMode,
    sandbox: boolean,
    startMode: StartMode = 'guided'
  ): void {
    this.isShowcaseActive = false;
    this.newMap(seed, mode, sandbox, startMode);
    this.isPlaying = true;
    this.input?.setEnabled(true);
    this.refreshAllowedOverlay();
    this.emitHud(true);
  }

  public setPlaying(playing: boolean): void {
    if (playing && this.isShowcaseActive) {
      this.continueSavedCity();
      return;
    }
    this.isPlaying = playing;
    this.input?.setEnabled(playing);
    if (!playing) {
      this.clearLivePreviews();
      this.buildingRenderer.setHoverHighlight(null);
    }
    this.refreshAllowedOverlay();
    this.emitHud(true);
  }

  public setToolState(tool: ActiveToolState): void {
    const lock = getDockCategoryUnlockState(tool.category, {
      tutorialState: this.world.tutorialState,
      population: this.world.sim.population,
      unlockedMilestones: this.world.sim.unlockedMilestones,
    });
    if (!lock.unlocked) {
      if (lock.reason) this.showNotice(lock.reason);
      this.emitHud(true);
      return;
    }
    this.toolState = { ...tool };
    this.input?.setToolState(tool);
    if (tool.category !== 'info' && tool.category !== 'select') {
      this.inspectedInfo = null;
      this.buildingRenderer.setSelectionMarker(null);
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
    const changed = this.overlayMode !== mode;
    this.overlayMode = mode;
    this.overlayRenderer.syncOverlayTexture(
      mode,
      this.world.terrain.heights,
      this.fields
    );
    if (changed && mode !== 'none') {
      this.events.emit('overlayOpened', { mode });
    }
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

  public takeLoan(amount: number): void {
    const clean = Math.max(1000, Math.min(50_000, Math.round(amount)));
    const maxDebt = 100_000;
    const allowed = Math.max(0, maxDebt - this.world.sim.loanPrincipal);
    const grant = Math.min(clean, allowed);
    if (grant <= 0) {
      this.showNotice('Maximum municipal debt limit ($100,000) reached.');
      this.emitHud(true);
      return;
    }
    this.world.sim.loanPrincipal += grant;
    this.world.treasury += grant;
    const simRes = recomputeCitySimulationNow(this.world.sim, this.world, this.fields);
    this.updateAdvisorTips(simRes.advisorTips);
    this.audio.playUiTick();
    this.saveNow();
    this.showNotice(`Issued $${grant.toLocaleString()} municipal bond (1%/mo interest).`);
    this.emitHud(true);
  }

  public repayLoan(amount: number): void {
    if (this.world.sim.loanPrincipal <= 0) return;
    const payCap = this.world.sim.sandbox
      ? this.world.sim.loanPrincipal
      : Math.min(this.world.sim.loanPrincipal, Math.max(0, this.world.treasury));
    const repay = Math.min(Math.max(0, Math.round(amount)), payCap);
    if (repay <= 0) {
      this.showNotice('Not enough treasury funds to repay loan principal.');
      this.emitHud(true);
      return;
    }
    this.world.sim.loanPrincipal -= repay;
    if (!this.world.sim.sandbox) {
      this.world.treasury -= repay;
    }
    const simRes = recomputeCitySimulationNow(this.world.sim, this.world, this.fields);
    this.updateAdvisorTips(simRes.advisorTips);
    this.audio.playUiTick();
    this.saveNow();
    this.showNotice(`Repaid $${repay.toLocaleString()} toward municipal debt.`);
    this.emitHud(true);
  }

  public focusMinimapCell(gx: number, gz: number): void {
    if (!isValidCell(gx, gz)) return;
    const w = cellToWorld(gx, gz);
    this.cityCamera.focusWorld(w.x, w.z);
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
    const previousSpeed = this.world.sim.speed;
    this.world.sim.speed = speed;
    if (previousSpeed !== speed) {
      this.events.emit('speedChanged', { speed, previousSpeed });
    }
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
    this.events.emit('undoUsed', { action: 'undo' });
    this.syncUtilityTrackers();
    this.audio.playBulldoze();
    this.saveNow();
    this.emitHud(true);
  }

  public redo(): void {
    this.input?.cancelActiveDrag();
    const next = this.history.redo(this.makeSnapshot());
    if (!next) return;
    this.applySnapshot(next);
    this.events.emit('undoUsed', { action: 'redo' });
    this.syncUtilityTrackers();
    const centerCell = Math.floor(GRID_SIZE / 2);
    this.audio.playZonePaint(centerCell, centerCell);
    this.saveNow();
    this.emitHud(true);
  }

  public cancelActiveStroke(): void {
    this.input?.cancelActiveDrag();
    this.clearLivePreviews();
    this.emitHud(true);
  }

  public setPolicyEnabled(id: CityPolicyId, enabled: boolean): void {
    this.world.sim.policies = {
      ...DEFAULT_CITY_POLICIES,
      ...this.world.sim.policies,
      [id]: enabled,
    };
    const simRes = recomputeCitySimulationNow(
      this.world.sim,
      this.world,
      this.fields,
      this.buildSimTrafficInput()
    );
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

  public toggleFacilityEnabled(id: number): void {
    const f = this.world.facilities.find((item) => item.id === id);
    if (!f) return;
    f.manualDisabled = !f.manualDisabled;
    const simRes = recomputeCitySimulationNow(
      this.world.sim,
      this.world,
      this.fields,
      this.buildSimTrafficInput()
    );
    this.updateAdvisorTips(simRes.advisorTips);
    this.syncAllRenderers(new Set<number>());
    if (this.inspectedInfo && this.inspectedInfo.entityType === 'facility' && this.inspectedInfo.entityId === id) {
      this.handleInspectCell({ gx: f.gx, gz: f.gz });
    }
    this.audio.playUiTick();
    this.saveNow();
    this.showNotice(
      f.manualDisabled
        ? `${FACILITY_DEFS[f.type].label} turned off.`
        : `${FACILITY_DEFS[f.type].label} turned on.`
    );
    this.emitHud(true);
  }

  public bulldozeInspectedCell(): void {
    if (!this.inspectedInfo) return;
    const { gx, gz, entityType } = this.inspectedInfo;
    if (entityType === 'terrain') return;

    const cells: Array<{ gx: number; gz: number }> = [];
    const f = findFacilityAtCell(this.world.facilities, gx, gz);
    const b = findBuildingAtCell(this.world.buildings, gx, gz);
    if (f) {
      for (let dz = 0; dz < f.footprint; dz++) {
        for (let dx = 0; dx < f.footprint; dx++) {
          cells.push({ gx: f.gx + dx, gz: f.gz + dz });
        }
      }
    } else if (b) {
      for (let dz = 0; dz < b.footprint; dz++) {
        for (let dx = 0; dx < b.footprint; dx++) {
          cells.push({ gx: b.gx + dx, gz: b.gz + dz });
        }
      }
    } else {
      cells.push({ gx, gz });
    }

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

    for (const c of cells) {
      if (entityType === 'flyover') {
        const flyRef = bulldozeFlyoverCell(this.world.flyovers, c.gx, c.gz);
        if (flyRef > 0) {
          refund += flyRef;
          changed = true;
          roadChanged = true;
        }
      } else if (entityType === 'sea_lane') {
        const seaRef = bulldozeSeaLaneCell(this.world.seaLanes, c.gx, c.gz);
        if (seaRef > 0) {
          refund += seaRef;
          changed = true;
        }
      } else {
        const rRef = bulldozeRoadCell(this.world.roads, c.gx, c.gz);
        if (rRef > 0) {
          refund += rRef;
          changed = true;
          roadChanged = true;
        }
        if (bulldozeZoneCell(this.world.zones, c.gx, c.gz)) {
          changed = true;
        }
      }
    }

    if (!changed) return;

    if (!this.world.sim.sandbox) {
      this.world.treasury += refund;
    }
    if (roadChanged) {
      refreshFlyoverRamps(this.world.terrain.heights, this.world.roads, this.world.flyovers);
      this.trafficSim.onRoadsChanged(
        this.world.roads,
        this.world.terrain.heights,
        cells,
        this.world.settings.driveSide,
        this.world.flyovers
      );
      markRoadNetworkDirty(this.fields);
    }
    this.history.pushUndo(preSnap);
    this.inspectedInfo = null;
    this.buildingRenderer.setSelectionMarker(null);
    const simRes = recomputeCitySimulationNow(
      this.world.sim,
      this.world,
      this.fields,
      this.buildSimTrafficInput()
    );
    this.updateAdvisorTips(simRes.advisorTips);
    this.buildingRenderer.triggerBulldozeDust(cells, this.world.terrain.heights);
    this.syncAllRenderers(new Set<number>());
    this.audio.playBulldoze();
    this.saveNow();
    if (refund > 0 && !this.world.sim.sandbox) {
      this.showNotice(`Demolished structure (+$${refund.toLocaleString()} refund).`);
    }
    this.emitHud(true);
  }

  public newMap(
    seed: string,
    mode?: GameMode,
    sandbox?: boolean,
    startMode: StartMode = 'free'
  ): void {
    this.input?.cancelActiveDrag();
    const muted = this.isShowcaseActive ? this.savedWorld.muted : this.world.muted;
    const volume = this.isShowcaseActive ? this.savedWorld.volume : this.world.volume;
    const settings = { ...(this.isShowcaseActive ? this.savedWorld.settings : this.world.settings) };
    const chosenMode = mode ?? this.world.sim.mode;
    const chosenSandbox = sandbox ?? this.world.sim.sandbox;
    this.isShowcaseActive = false;
    this.world =
      startMode === 'guided'
        ? createGuidedStarterWorld(seed, chosenMode, chosenSandbox)
        : createNewCityWorld(seed, chosenMode, chosenSandbox);
    this.world.muted = muted;
    this.world.volume = volume;
    this.world.settings = settings;
    this.savedWorld = this.world;
    this.countsDirty = true;
    this.coverageDirty = true;
    this.trafficSim.reset(this.world.roads, this.world.flyovers);
    this.citizenPool.clear(true);
    this.serviceRequests.clear(true);
    resetCityFieldState(this.fields);
    this.history.clear();
    this.inspectedInfo = null;
    this.buildingRenderer.setSelectionMarker(null);
    this.popSampleAnchor = this.world.sim.population;
    this.populationTrend = 0;
    this.milestoneBanner = null;
    this.advisorDismissed = false;
    const simRes = recomputeCitySimulationNow(
      this.world.sim,
      this.world,
      this.fields,
      this.buildSimTrafficInput()
    );
    this.updateAdvisorTips(simRes.advisorTips);
    this.syncAllRenderers(allChunkIndices());
    if (startMode === 'guided') {
      const focus = cellToWorld(STARTER_CAMERA_FOCUS_CELL.gx, STARTER_CAMERA_FOCUS_CELL.gz);
      this.cityCamera.resetView();
      this.cityCamera.focusWorld(focus.x, focus.z);
    } else {
      this.cityCamera.resetView();
    }
    this.syncCameraTracker();
    this.syncUtilityTrackers();
    this.updateAtmosphereLighting();
    this.saveNow();
    this.showNotice(
      startMode === 'guided'
        ? STRINGS.startFlow.starterMapWelcome
        : STRINGS.startFlow.freeMapGenerated(
            this.world.terrain.seed,
            chosenMode === 'classic' ? 'Classic' : 'Relaxed',
            chosenSandbox
          )
    );
    this.emitHud(true);
  }

  public exportJson(): string {
    return exportCitySaveJson(this.isShowcaseActive ? this.savedWorld : this.world);
  }

  public importJson(jsonText: string): boolean {
    const parsed = parseAndValidateCitySaveJson(jsonText);
    if (!parsed) {
      this.showNotice('Invalid city save file.');
      this.emitHud(true);
      return false;
    }
    this.input?.cancelActiveDrag();
    this.isShowcaseActive = false;
    this.world = parsed;
    this.savedWorld = this.world;
    this.countsDirty = true;
    this.coverageDirty = true;
    this.trafficSim.reset(this.world.roads, this.world.flyovers);
    this.citizenPool.clear(true);
    this.serviceRequests.clear(true);
    resetCityFieldState(this.fields);
    this.history.clear();
    this.inspectedInfo = null;
    this.audio.setMuted(this.world.muted);
    this.audio.setVolume(this.world.volume);
    this.applyQualityProfile();
    const simRes = recomputeCitySimulationNow(
      this.world.sim,
      this.world,
      this.fields,
      this.buildSimTrafficInput()
    );
    this.updateAdvisorTips(simRes.advisorTips);
    this.syncAllRenderers(allChunkIndices());
    this.syncCameraTracker();
    this.syncUtilityTrackers();
    this.updateAtmosphereLighting();
    this.saveNow();
    this.showNotice(`Loaded city "${this.world.terrain.seed}".`);
    this.emitHud(true);
    return true;
  }

  public setSettings(partial: Partial<CitySettings>): void {
    const prevDrive = this.world.settings.driveSide;
    const prevQuality = this.world.settings.quality;
    const prevTextures = this.world.settings.textures;
    this.world.settings = { ...this.world.settings, ...partial };

    if (
      (partial.quality && partial.quality !== prevQuality) ||
      (partial.textures && partial.textures !== prevTextures)
    ) {
      if (partial.quality && partial.quality !== prevQuality) {
        this.autoTier = 0;
        this.highFrameAccumSec = 0;
        this.lowFrameAccumSec = 0;
      }
      this.applyQualityProfile();
    }

    if (partial.driveSide && partial.driveSide !== prevDrive) {
      this.trafficSim.onRoadsChanged(
        this.world.roads,
        this.world.terrain.heights,
        [],
        this.world.settings.driveSide,
        this.world.flyovers
      );
      this.trafficRenderer.sync(
        this.trafficSim.vehicles,
        this.trafficSim.pedestrians,
        getNightFactor(this.world.sim.dayTime),
        this.rainFactor,
        this.trafficSim.ships,
        this.elapsedSec
      );
    }

    this.audio.playUiTick();
    this.scheduleSave();
    this.emitHud(true);
  }

  public clearInspectedInfo(): void {
    this.inspectedInfo = null;
    this.buildingRenderer.setSelectionMarker(null);
    this.emitHud(true);
  }

  public setMuted(muted: boolean): void {
    this.world.muted = muted;
    if (!muted) this.audio.unlockAndStart();
    this.audio.setMuted(muted);
    this.scheduleSave();
    this.emitHud(true);
  }

  public setVolume(volume: number): void {
    this.world.volume = Math.max(0, Math.min(1, volume));
    this.audio.unlockAndStart();
    this.audio.setVolume(this.world.volume);
    this.scheduleSave();
    this.emitHud(true);
  }

  public resetCamera(): void {
    this.cityCamera.resetView();
    this.audio.playUiTick();
  }

  private scheduleSave(delayMs = 450): void {
    if (this.isShowcaseActive) return;
    this.pendingSave = true;
    if (this.saveTimer !== null) {
      window.clearTimeout(this.saveTimer);
    }
    this.saveTimer = window.setTimeout(() => {
      this.saveTimer = null;
      this.saveNow();
    }, delayMs);
  }

  private saveNow(): void {
    if (this.saveTimer !== null) {
      window.clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    this.pendingSave = false;
    if (this.isShowcaseActive) return;
    persistCitySaveToStorage(this.world);
    this.savedMetaDirty = true;
  }

  private emitCursorPreview(): void {
    this.callbacks.onCursorPreviewChange?.({
      cost: this.livePreviewCost,
      count: this.livePreviewCount,
      valid: this.livePreviewValid,
      hint: this.livePreviewHint,
      cursorPos: this.previewCursorPos,
    });
  }

  private emitHud(force: boolean): void {
    const now = performance.now();
    if (!force && now - this.lastUiSyncMs < 240) return;
    this.lastUiSyncMs = now;

    if (this.countsDirty) {
      let rc = 0;
      let zc = 0;
      for (let i = 0; i < TOTAL_CELLS; i++) {
        if (this.world.roads[i] !== ROAD_NONE) rc++;
        if (this.world.zones[i] !== ZONE_NONE) zc++;
      }
      this.cachedRoadCount = rc;
      this.cachedZonedCount = zc;
      this.countsDirty = false;
    }
    const roadCount = this.cachedRoadCount;
    const zonedCount = this.cachedZonedCount;
    if (this.savedMetaDirty || !this.isShowcaseActive) {
      const hasSaved = this.hasUserSavedCity();
      this.cachedHasSavedCity = hasSaved;
      this.cachedSavedCityMeta = hasSaved
        ? {
          seed: this.savedWorld.terrain.seed,
          population: this.savedWorld.sim.population,
          dateText: formatSimDate(
            this.savedWorld.sim.year,
            this.savedWorld.sim.month,
            this.savedWorld.sim.day
          ),
          mode: this.savedWorld.sim.mode,
          sandbox: this.savedWorld.sim.sandbox,
        }
        : null;
      this.savedMetaDirty = false;
    }
    const hasSavedCity = this.cachedHasSavedCity;
    const savedCityMeta = this.cachedSavedCityMeta;

    if (this.coverageDirty || !this.cachedCategoryCoverage) {
      this.cachedCategoryCoverage = computeCategoryCoverageStats(
        this.world.buildings,
        this.fields,
        this.world.sim.metrics
      );
      this.coverageDirty = false;
    }

    const uiMaps = this.assetManager
      ? this.assetManager.getUiMaps()
      : { icons: {}, files: {} };

    const camYawRad = this.cityCamera ? this.cityCamera.getYawRad() : 0.72;
    const focusWorld = this.cityCamera
      ? this.cityCamera.controls.target
      : { x: 0, z: 0 };
    const camFocusCell = worldToCell(focusWorld.x, focusWorld.z);

    const worldCallouts: CityHudSnapshot['worldCallouts'] = [];
    if (this.isPlaying && this.cityCamera && this.renderer) {
      const cw = this.container.clientWidth || 1;
      const ch = this.container.clientHeight || 1;
      for (let i = 0; i < this.world.buildings.length && worldCallouts.length < 3; i++) {
        const b = this.world.buildings[i];
        if (b.hasPower && b.hasWater && !b.abandoned) continue;
        const pos = cellToWorld(b.gx, b.gz);
        const off = b.footprint === 2 ? 0.5 : 0;
        const y = getCellHeight(this.world.terrain.heights, b.gx, b.gz) + 1.35 + b.level * 0.45;
        this.projVec.set(pos.x + off, y, pos.z + off).project(this.cityCamera.camera);
        if (this.projVec.z >= 1 || this.projVec.z <= -1) continue;
        const sx = (this.projVec.x * 0.5 + 0.5) * cw;
        const sy = (-this.projVec.y * 0.5 + 0.5) * ch;
        if (sx < 84 || sx > cw - 84 || sy < 72 || sy > ch - 132) continue;
        const kind = b.abandoned ? 'abandoned' : !b.hasPower ? 'power' : 'water';
        worldCallouts.push({
          id: b.id,
          kind,
          label:
            kind === 'abandoned'
              ? 'Abandoned'
              : kind === 'power'
                ? 'No power'
                : 'No water',
          x: Math.round(sx),
          y: Math.round(sy),
        });
      }
    }

    this.callbacks.onHudSync({
      treasury: this.world.treasury,
      population: this.world.sim.population,
      populationTrend: this.populationTrend,
      dateText: formatSimDate(this.world.sim.year, this.world.sim.month, this.world.sim.day),
      simSpeed: this.world.sim.speed,
      dayTime: this.world.sim.dayTime,
      nightFactor: getNightFactor(this.world.sim.dayTime),
      mode: this.isShowcaseActive ? this.savedWorld.sim.mode : this.world.sim.mode,
      sandbox: this.isShowcaseActive ? this.savedWorld.sim.sandbox : this.world.sim.sandbox,
      starter: this.isShowcaseActive ? this.savedWorld.sim.starter : this.world.sim.starter,
      tutorialState: this.isShowcaseActive
        ? { ...this.savedWorld.tutorialState }
        : { ...this.world.tutorialState },
      negativeMonths: this.world.sim.negativeMonths,
      demand: { ...this.world.sim.demand },
      metrics: { ...this.world.sim.metrics },
      taxRates: { ...this.world.sim.taxRates },
      serviceBudgetPct: this.world.sim.serviceBudgetPct,
      loanPrincipal: this.world.sim.loanPrincipal,
      budgetHistory: [...this.world.sim.budgetHistory],
      unlockedMilestones: [...this.world.sim.unlockedMilestones],
      milestoneBanner: this.milestoneBanner,
      overlayMode: this.overlayMode,
      advisorTips: this.advisorTips,
      advisorDismissed: this.advisorDismissed,
      seed: this.isShowcaseActive ? this.savedWorld.terrain.seed : this.world.terrain.seed,
      hasSavedCity,
      savedCityMeta,
      canUndo: this.history.canUndo(),
      canRedo: this.history.canRedo(),
      buildingCount: this.world.buildings.length,
      facilityCount: this.world.facilities.length,
      roadCount,
      zonedCount,
      categoryCoverage: this.cachedCategoryCoverage,
      camYawRad,
      camFocusCell,
      minimapGrid: this.minimapGrid,
      minimapVersion: this.minimapVersion,
      worldCallouts,
      livePreviewCost: this.livePreviewCost,
      livePreviewCount: this.livePreviewCount,
      livePreviewValid: this.livePreviewValid,
      livePreviewHint: this.livePreviewHint,
      previewCursorPos: this.previewCursorPos,
      inspectedInfo: this.inspectedInfo,
      noticeMessage: this.noticeMessage,
      muted: this.world.muted,
      volume: this.world.volume,
      settings: { ...this.world.settings },
      policies: { ...DEFAULT_CITY_POLICIES, ...this.world.sim.policies },
      trafficStats: this.trafficSim.getStats(),
      devStats: this.devMode ? this.devStats : null,
      assetIcons: uiMaps.icons,
      assetFiles: uiMaps.files,
      modelLoading: this.modelManager ? this.modelManager.getState() : undefined,
      modelDebugEntries:
        this.modelManager && this.modelManager.debugMode
          ? this.modelManager.getDebugEntries()
          : undefined,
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

    const qualityCfg = this.getEffectiveQualityConfig();
    const effReducedMotion = this.reducedMotion || this.world.settings.reduceMotion;

    // 1 & 2. Fixed-timestep simulation + traffic + entity pools + time-sliced fields
    const simStartMs = performance.now();
    let simRes;
    if (this.isShowcaseActive) {
      let showcaseRoutingMs = 0;
      let showcaseTrafficMoveMs = 0;
      let showcaseSpatialHashMs = 0;
      let showcaseEntitiesMs = 0;
      let showcaseRanTick = false;
      if (this.world.sim.speed > 0 && !this.selftestMode) {
        const fixedDt = 1 / Math.max(1, qualityCfg.ticksPerSec || 4);
        this.showcaseAccumulator += dt * this.world.sim.speed;
        let guard = 0;
        while (this.showcaseAccumulator >= fixedDt && guard < 4) {
          this.showcaseAccumulator -= fixedDt;
          const sub = this.stepTrafficAndEntitiesFixed(fixedDt, qualityCfg);
          showcaseRoutingMs += sub.routingMs ?? 0;
          showcaseTrafficMoveMs += sub.trafficMoveMs ?? 0;
          showcaseSpatialHashMs += sub.spatialHashMs ?? 0;
          showcaseEntitiesMs += sub.entitiesMs ?? 0;
          guard++;
          showcaseRanTick = true;
        }
        this.lastInterpAlpha = Math.max(0, Math.min(1, this.showcaseAccumulator / fixedDt));
      } else {
        this.lastInterpAlpha = 1;
      }
      const totalShowcaseMs = performance.now() - simStartMs;
      if (showcaseRanTick || this.world.sim.speed === 0) {
        this.lastProfiler = {
          fieldsMs: 0,
          utilitiesMs: 0,
          economyMs: 0,
          spawnsMs: 0,
          routingMs: Number(showcaseRoutingMs.toFixed(3)),
          trafficMoveMs: Number(showcaseTrafficMoveMs.toFixed(3)),
          entitiesMs: Number(showcaseEntitiesMs.toFixed(3)),
          spatialHashMs: Number(showcaseSpatialHashMs.toFixed(3)),
          totalTickMs: showcaseRanTick ? Number(totalShowcaseMs.toFixed(3)) : 0,
        };
      }
      simRes = {
        spawnedBuildings: [],
        buildingsAnimating: false,
        buildingsChanged: false,
        facilitiesChanged: false,
        newlyUnlockedMilestone: null,
        crisisWarning: null,
        advisorTips: this.advisorTips,
        dateChanged: false,
        monthSettled: false,
        interpAlpha: this.lastInterpAlpha,
        profiler: this.lastProfiler,
      };
    } else {
      simRes = stepSimulation(
        this.world.sim,
        this.world,
        this.fields,
        dt,
        this.lastFrameDurationMs,
        Math.random,
        this.buildSimTrafficInput((fixedDt) =>
          this.stepTrafficAndEntitiesFixed(fixedDt, qualityCfg)
        )
      );
      this.lastInterpAlpha = simRes.interpAlpha;
      if (simRes.profiler.totalTickMs > 0 || this.world.sim.speed === 0) {
        this.lastProfiler = simRes.profiler;
      }
    }
    this.lastSimTickMs = performance.now() - simStartMs;

    if (
      simRes.spawnedBuildings.length > 0 ||
      simRes.facilitiesChanged ||
      simRes.dateChanged ||
      simRes.monthSettled
    ) {
      this.coverageDirty = true;
    }

    if (simRes.spawnedBuildings.length > 0) {
      this.audio.playBuildingSpawn();
      for (let i = 0; i < simRes.spawnedBuildings.length; i++) {
        this.events.emit('buildingSpawned', {
          building: simRes.spawnedBuildings[i],
          totalBuildings: this.world.buildings.length,
        });
      }
    }
    if (simRes.spawnedBuildings.length > 0 || simRes.buildingsAnimating || simRes.buildingsChanged) {
      this.buildingRenderer.syncBuildings(
        this.world.terrain.heights,
        this.world.buildings,
        this.world.facilities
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
      const tPos = this.cityCamera.controls.target;
      this.weatherRenderer.triggerMilestoneCelebration(tPos.x, Math.max(1.2, tPos.y), tPos.z);
    }
    if (!this.isShowcaseActive) {
      this.emitUtilityAndMilestoneEvents(simRes, 'sim');
    }
    if (simRes.crisisWarning) {
      this.showNotice(simRes.crisisWarning);
      this.emitProblemDetected('crisis', simRes.crisisWarning);
    }
    if (!this.isShowcaseActive && this.world.buildings.length > 0) {
      const m = this.world.sim.metrics;
      const nowMs = performance.now();
      if (m.unpoweredCount > 0 && (this.lastUtilityProblemKey !== 'unpowered' || nowMs - this.lastUtilityProblemAtMs > 12000)) {
        const b = this.world.buildings.find((item) => !item.hasPower);
        this.emitProblemDetected(
          'unpowered',
          STRINGS.problems.unpoweredBuildings(m.unpoweredCount),
          b ? { gx: b.gx, gz: b.gz } : undefined
        );
        this.lastUtilityProblemKey = 'unpowered';
        this.lastUtilityProblemAtMs = nowMs;
      } else if (
        m.unwateredCount > 0 &&
        (this.lastUtilityProblemKey !== 'unwatered' || nowMs - this.lastUtilityProblemAtMs > 12000)
      ) {
        const b = this.world.buildings.find((item) => !item.hasWater);
        this.emitProblemDetected(
          'unwatered',
          STRINGS.problems.unwateredBuildings(m.unwateredCount),
          b ? { gx: b.gx, gz: b.gz } : undefined
        );
        this.lastUtilityProblemKey = 'unwatered';
        this.lastUtilityProblemAtMs = nowMs;
      }
    }
    if (!this.isShowcaseActive) {
      this.updateAdvisorTips(simRes.advisorTips);
    }

    // Periodic autosave every 30s
    if (!this.isShowcaseActive && frameStartMs - this.lastAutosaveMs >= AUTOSAVE_INTERVAL_MS) {
      this.lastAutosaveMs = frameStartMs;
      this.saveNow();
    }

    // 3. Visual & audio environment updates
    if (this.benchMode && !this.benchDone) {
      const tSec = (performance.now() - this.benchWallStartMs) / 1000;
      const prevDamp = this.cityCamera.controls.enableDamping;
      this.cityCamera.controls.enableDamping = false;
      if (tSec < 15) {
        const u = tSec / 15;
        this.cityCamera.camera.position.set(30 - u * 44, 18 - u * 4, 26 - u * 18);
        this.cityCamera.controls.target.set(0, 1.5, -4);
      } else if (tSec < 28) {
        const u = (tSec - 15) / 13;
        this.cityCamera.camera.position.set(6.2 - u * 14, 4.2, -3.0 - u * 12);
        this.cityCamera.controls.target.set(0.5 - u * 6, 1.2, -13.0 - u * 8);
      } else {
        const u = Math.min(1, (tSec - 28) / 12);
        this.cityCamera.camera.position.set(-7.8 + u * 54, 4.2 + u * 40, -15.0 + u * 69);
        this.cityCamera.controls.target.set(0, 0.5, 0);
      }
      this.cityCamera.controls.update();
      this.cityCamera.controls.enableDamping = prevDamp;
    } else if (this.isShowcaseActive && !effReducedMotion && !this.showcaseOrbitPaused) {
      this.cityCamera.orbitShowcase(dt);
    }
    this.cityCamera.update(dt, this.world.terrain.heights);
    if (this.isPlaying && !this.isShowcaseActive && this.cityCamera) {
      const yaw = this.cityCamera.getYawRad();
      const dist = this.cityCamera.camera.position.distanceTo(this.cityCamera.controls.target);
      const tx = this.cityCamera.controls.target.x;
      const tz = this.cityCamera.controls.target.z;
      let yawDelta = Math.abs(yaw - this.lastCamYaw);
      if (yawDelta > Math.PI) yawDelta = Math.PI * 2 - yawDelta;
      const distDelta = Math.abs(dist - this.lastCamDist);
      const panDelta = Math.hypot(tx - this.lastCamTargetX, tz - this.lastCamTargetZ);
      const rotated = yawDelta > 0.015;
      const zoomed = distDelta > 0.25;
      const panned = panDelta > 0.25;
      if (rotated || zoomed || panned) {
        this.lastCamYaw = yaw;
        this.lastCamDist = dist;
        this.lastCamTargetX = tx;
        this.lastCamTargetZ = tz;
        this.events.emit('cameraMoved', {
          rotated,
          zoomed,
          panned,
          yawRad: yaw,
          distance: dist,
          target: { x: tx, z: tz },
        });
      }
    }
    const nightFactor = getNightFactor(this.world.sim.dayTime);
    const camTarget = this.cityCamera.controls.target;

    // Smoothly transition sky & weather state
    const weatherRes = this.weatherRenderer.update(
      dt,
      this.world.settings.weather,
      camTarget.x,
      camTarget.z,
      _skyCur,
      nightFactor,
      effReducedMotion,
      this.cityCamera.camera.quaternion,
      this.sunDirVec,
      this.world.sim.month
    );
    this.rainFactor = weatherRes.rainFactor;
    this.fogFactor = weatherRes.fogFactor;

    this.updateAtmosphereLighting(this.rainFactor, this.fogFactor);

    let parkCount = 0;
    for (let i = 0; i < this.world.facilities.length; i++) {
      const ft = this.world.facilities[i].type;
      if (ft === 'small_park' || ft === 'large_park' || ft === 'botanical_plaza') parkCount++;
    }
    const trafficStats = this.trafficSim.getStats();
    this.audio.updateEnvironmentAudio(dt, {
      population: this.world.sim.population,
      activeVehicles: trafficStats.activeVehicles,
      parkCount,
      nightFactor,
      rainFactor: this.rainFactor,
    });

    // Track population trend indicator smoothly
    const curPop = this.world.sim.population;
    if (curPop !== this.popSampleAnchor) {
      this.populationTrend = computePopulationTrend(this.popSampleAnchor, curPop);
      this.popSampleAnchor = curPop;
      this.popTrendHoldSec = 8.0;
    } else if (this.popTrendHoldSec > 0) {
      this.popTrendHoldSec -= dt;
      if (this.popTrendHoldSec <= 0) {
        this.populationTrend = 0;
      }
    }

    this.terrainRenderer.update(this.elapsedSec, effReducedMotion, {
      skyColor: _skyCur,
      sunDir: this.sunDirVec,
      sunColor: _sunCur,
      nightFactor,
      rainFactor: this.rainFactor,
    });
    this.terrainRenderer.updateNearCameraFlora(
      camTarget.x,
      camTarget.z,
      this.world.terrain,
      this.world.roads,
      this.world.zones,
      qualityCfg.allowFlora
    );
    this.roadRenderer.updatePreviewAnimation(this.elapsedSec, effReducedMotion);
    this.buildingRenderer.updateVfx(dt, this.cityCamera.camera.quaternion, effReducedMotion);
    this.facilityRenderer.update(dt, effReducedMotion);
    this.trafficRenderer.sync(
      this.trafficSim.vehicles,
      this.trafficSim.pedestrians,
      nightFactor,
      this.rainFactor,
      this.trafficSim.ships,
      this.elapsedSec,
      this.lastInterpAlpha
    );
    this.overlayRenderer.syncOverlayTexture(
      this.overlayMode,
      this.world.terrain.heights,
      this.fields
    );
    this.overlayRenderer.syncUtilityBadges(
      this.world.terrain.heights,
      this.world.buildings,
      this.elapsedSec,
      effReducedMotion
    );

    const renderStartMs = performance.now();
    this.postProcessing.render({
      miniatureLook: this.world.settings.miniatureLook,
      allowPost: qualityCfg.allowPost,
      allowNightBloom: qualityCfg.allowNightBloom,
      allowSsao: qualityCfg.allowSsao,
      nightFactor,
      rainFactor: this.rainFactor,
    });
    const renderSubmitMs = performance.now() - renderStartMs;

    this.lastFrameDurationMs = performance.now() - frameStartMs;
    this.rollingFrameMs = this.rollingFrameMs * 0.9 + this.lastFrameDurationMs * 0.1;

    if (this.startupToFirstFrameMs === 0) {
      this.startupToFirstFrameMs = Number((performance.now() - this.startupStartMs).toFixed(1));
    }

    // Adaptive auto quality ladder when quality === 'auto'
    if (this.world.settings.quality === 'auto' && !this.isSoftwareGl) {
      if (this.rollingFrameMs > 22) {
        this.highFrameAccumSec += dt;
        this.lowFrameAccumSec = 0;
        if (this.highFrameAccumSec >= 1.8 && this.autoTier < 5) {
          this.autoTier++;
          this.highFrameAccumSec = 0;
          this.applyQualityProfile();
        }
      } else if (this.rollingFrameMs < 13.5) {
        this.lowFrameAccumSec += dt;
        this.highFrameAccumSec = 0;
        if (this.lowFrameAccumSec >= 6.0 && this.autoTier > 0) {
          this.autoTier--;
          this.lowFrameAccumSec = 0;
          this.applyQualityProfile();
        }
      } else {
        this.highFrameAccumSec = Math.max(0, this.highFrameAccumSec - dt * 0.4);
      }
    }

    // Optional ?dev=1 telemetry
    if (this.devMode) {
      this.fpsFrames++;
      this.fpsAccumSec += Math.max(rawDt, 0.001);
      if (this.fpsAccumSec >= 0.45) {
        const mem = this.renderer.info.memory;
        const texStats = this.assetManager.getStats();
        this.devStats = {
          fps: Math.round(this.fpsFrames / this.fpsAccumSec),
          frameMs: Number(this.rollingFrameMs.toFixed(1)),
          drawCalls: this.postProcessing.lastSceneDrawCalls || this.renderer.info.render.calls,
          triangles: this.postProcessing.lastSceneTriangles || this.renderer.info.render.triangles,
          activeVehicles: trafficStats.activeVehicles,
          activePedestrians: trafficStats.activePedestrians,
          pathRequestsPerFrame: trafficStats.pathRequestsPerFrame,
          simTickMs: Number(this.lastSimTickMs.toFixed(2)),
          postMs: Number(this.postProcessing.lastPostMs.toFixed(2)),
          activePasses: this.postProcessing.activePassesLabel,
          memGeometries: mem.geometries,
          memTextures: mem.textures,
          qualityLabel: qualityCfg.label,
          textureCount: texStats.activeWebglTextures,
          textureMb: texStats.estimatedGpuMb,
          textureVariantLabel: texStats.variantLabel,
          manifestPresent: texStats.manifestPresent,
          simulatedCitizens: this.citizenPool.slots.activeCount,
          aggregatedCitizens: this.citizenPool.aggregatedResidents,
          tickProfiler: { ...this.lastProfiler },
        };
        this.fpsFrames = 0;
        this.fpsAccumSec = 0;
      }
    }

    const uiStartMs = performance.now();
    this.emitHud(
      simRes.spawnedBuildings.length > 0 ||
      simRes.dateChanged ||
      simRes.monthSettled ||
      Boolean(simRes.newlyUnlockedMilestone)
    );
    const uiMs = performance.now() - uiStartMs;

    if (this.benchMode && !this.benchDone) {
      this.benchFrameMs.push(this.lastFrameDurationMs);
      this.benchSimMs.push(this.lastSimTickMs);
      this.benchRenderMs.push(renderSubmitMs);
      this.benchUiMs.push(uiMs);

      if ((performance.now() - this.benchWallStartMs) / 1000 >= 40.0) {
        this.benchDone = true;
        const sorted = [...this.benchFrameMs].sort((a, b) => a - b);
        const avg = (arr: number[]) => arr.reduce((a, b) => a + b, 0) / Math.max(1, arr.length);
        const medianMs = sorted[Math.floor(sorted.length * 0.5)] || 16.6;
        const p95Ms = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] || medianMs;
        const maxMs = sorted[sorted.length - 1] || medianMs;
        const memInfo = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
        const result = {
          buildings: this.world.buildings.length,
          trees: this.world.terrain.trees.length,
          activeVehicles: trafficStats.activeVehicles,
          medianFps: Number((1000 / Math.max(0.1, medianMs)).toFixed(1)),
          p95FrameMs: Number(p95Ms.toFixed(2)),
          maxFrameMs: Number(maxMs.toFixed(2)),
          cpuSplitMs: {
            simMs: Number(avg(this.benchSimMs).toFixed(2)),
            renderSubmitMs: Number(avg(this.benchRenderMs).toFixed(2)),
            uiMs: Number(avg(this.benchUiMs).toFixed(2)),
          },
          drawCalls: this.postProcessing.lastSceneDrawCalls || this.renderer.info.render.calls,
          triangles: this.postProcessing.lastSceneTriangles || this.renderer.info.render.triangles,
          geometries: this.renderer.info.memory.geometries,
          textures: this.renderer.info.memory.textures,
          jsHeapMb: memInfo ? Number((memInfo.usedJSHeapSize / (1024 * 1024)).toFixed(1)) : null,
          startupToFirstFrameMs: this.startupToFirstFrameMs,
          simChecksum: computeSimulationChecksum(this.world),
        };
        (window as unknown as { __tmBenchResult?: typeof result }).__tmBenchResult = result;
        console.log('BENCH_JSON:' + JSON.stringify(result));
      }
    }

    if (this.isSoftwareGl) {
      this.afterDraw(this.tick);
    } else {
      this.frameId = window.requestAnimationFrame(this.tick);
    }
  };

  public retryModelLoad(): void {
    void this.modelManager?.loadAllModels();
  }

  public dispose(): void {
    this.disposed = true;
    this.saveNow();
    window.cancelAnimationFrame(this.frameId);
    window.clearTimeout(this.frameId);
    if (this.saveTimer !== null) window.clearTimeout(this.saveTimer);
    if (this.noticeTimer !== null) window.clearTimeout(this.noticeTimer);
    if (this.milestoneBannerTimer !== null) window.clearTimeout(this.milestoneBannerTimer);
    this.frameId = 0;

    this.cleanups.forEach((fn) => fn());
    this.cleanups = [];

    this.input?.dispose();
    this.cityCamera?.dispose();
    this.postProcessing?.dispose();
    this.weatherRenderer?.dispose();
    this.trafficRenderer?.dispose();
    this.terrainRenderer?.dispose();
    this.roadRenderer?.dispose();
    this.zoneRenderer?.dispose();
    this.buildingRenderer?.dispose();
    this.facilityRenderer?.dispose();
    this.overlayRenderer?.dispose();
    this.assetManager?.dispose();
    this.modelManager?.dispose();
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

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { AssetLoadingState } from '../game/assetManager';
import {
  CityMetricsSummary,
  GameMode,
  MonthlyBudgetRecord,
  TaxRates,
  isMilestoneUnlocked,
} from '../game/cityModel';
import {
  CITY_POLICY_DEFS,
  COST_AVENUE,
  COST_BRIDGE,
  COST_FLYOVER,
  COST_HIGHWAY,
  COST_SEA_LANE,
  COST_STREET,
  CityPolicies,
  CityPolicyId,
  CitySettings,
  DriveSide,
  GAME_NAME,
  GRID_SIZE,
  GUIDED_FIRST_MILESTONE_POP,
  MILESTONES,
  MilestoneDef,
  MilestoneId,
  QualityPreset,
  TextureSetting,
  WeatherType,
} from '../game/constants';
import { DevDebugStats, InspectedCellInfo, SavedCityMeta } from '../game/engine';
import {
  FACILITY_DEFS,
  FacilityDef,
  FacilityType,
  FacilityUiCategory,
  VALID_FACILITY_TYPES,
} from '../game/facilities';
import { DockCategory, isFacilityDockCategory } from '../game/input';
import type { ModelDebugEntry, ModelLoadingState } from '../game/modelManager';
import { OverlayMode } from '../game/overlays';
import { RoadPathMode, RoadToolMode } from '../game/roads';
import { DemandMeters, SimSpeed } from '../game/sim';
import { STRINGS } from '../game/strings';
import { generateRandomSeed } from '../game/terrain';
import { TrafficStatsSnapshot } from '../game/traffic';
import {
  StartMode,
  TutorialState,
  getDockCategoryUnlockState,
} from '../game/unlocks';
import { ZonePaintMode, ZoneType } from '../game/zones';
import {
  AssetIcon,
  AssetThumb,
  BulldozeIcon,
  CloseIcon,
  DiceIcon,
  DockCategorySvg,
  EconomyIcon,
  FacilityIsoSvg,
  HappinessFaceIcon,
  InfoIcon,
  MinimizeHudIcon,
  OverlayMenuIcon,
  PowerBoltIcon,
  RedoIcon,
  RoadCrossSectionSvg,
  SeaLanesIcon,
  SettingsIcon,
  TrendArrowIcon,
  UndoIcon,
  WaterDropIcon,
  getFacilityThumbId,
} from './CityIcons';

export interface CityUIProps {
  phase: 'title' | 'playing';
  webglError: boolean;
  category: DockCategory;
  roadMode: RoadToolMode;
  roadPathMode: RoadPathMode;
  roadUpgradeMode: boolean;
  zoneType: ZoneType;
  zonePaintMode: ZonePaintMode;
  brushSize: number;
  facilityType: FacilityType;

  treasury: number;
  population: number;
  populationTrend: -1 | 0 | 1;
  dateText: string;
  simSpeed: SimSpeed;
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
  loadingState: AssetLoadingState;
  assetIcons: Record<string, string>;
  assetFiles: Record<string, string>;
  modelLoading?: ModelLoadingState;
  modelDebugEntries?: ModelDebugEntry[];
  onRetryModelLoad?: () => void;

  onContinue: () => void;
  onStart: (seed: string, mode: GameMode, sandbox: boolean, startMode?: StartMode) => void;
  onSelectCategory: (cat: DockCategory) => void;
  onToggleBulldoze: () => void;
  onEnterInfoView: (initialOverlay?: OverlayMode) => void;
  onExitInfoView: () => void;
  onSelectRoadMode: (mode: RoadToolMode) => void;
  onSelectRoadPathMode: (mode: RoadPathMode) => void;
  onToggleRoadUpgradeMode: () => void;
  onSelectZoneType: (zone: ZoneType) => void;
  onSelectZonePaintMode: (mode: ZonePaintMode) => void;
  onSelectBrushSize: (size: number) => void;
  onSelectFacilityType: (type: FacilityType) => void;
  onSelectOverlayMode: (mode: OverlayMode) => void;
  onSetSimSpeed: (speed: SimSpeed) => void;
  onToggleDayNight: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onNewMap: (seed: string, mode: GameMode, sandbox: boolean, startMode?: StartMode) => void;
  onSetModeAndSandbox: (mode: GameMode, sandbox: boolean) => void;
  onSetTaxRates: (rates: TaxRates) => void;
  onSetServiceBudgetPct: (pct: number) => void;
  onTakeLoan: (amount: number) => void;
  onRepayLoan: (amount: number) => void;
  onFocusMinimapCell: (gx: number, gz: number) => void;
  onDismissAdvisor: () => void;
  onDismissMilestoneBanner: () => void;
  onExportJson: () => void;
  onImportJson: (jsonText: string) => void;
  onToggleMute: () => void;
  onSetVolume: (volume: number) => void;
  onUpdateSettings: (partial: Partial<CitySettings>) => void;
  onSetPolicyEnabled: (id: CityPolicyId, enabled: boolean) => void;
  onToggleFacilityEnabled: (id: number) => void;
  onBulldozeInspected: () => void;
  onClearInspected: () => void;
  onShowNotice?: (message: string) => void;
  onPlayUiSound?: () => void;
}

const TOOLBAR_CATEGORIES: Array<{
  id: Exclude<DockCategory, 'bulldoze' | 'info'>;
  label: string;
  mobileLabel: string;
}> = [
  { id: 'select', label: 'Select', mobileLabel: 'Select' },
  { id: 'zones', label: 'Zones', mobileLabel: 'Zones' },
  { id: 'roads', label: 'Roads', mobileLabel: 'Roads' },
  { id: 'sea_lanes', label: 'Sea', mobileLabel: 'Sea' },
  { id: 'electricity', label: 'Power', mobileLabel: 'Power' },
  { id: 'water', label: 'Water', mobileLabel: 'Water' },
  { id: 'garbage', label: 'Trash', mobileLabel: 'Trash' },
  { id: 'healthcare', label: 'Health', mobileLabel: 'Health' },
  { id: 'fire', label: 'Fire', mobileLabel: 'Fire' },
  { id: 'police', label: 'Police', mobileLabel: 'Police' },
  { id: 'education', label: 'School', mobileLabel: 'School' },
  { id: 'transit', label: 'Transit', mobileLabel: 'Transit' },
  { id: 'parks', label: 'Parks', mobileLabel: 'Parks' },
  { id: 'landmarks', label: 'Civic', mobileLabel: 'Civic' },
];

const FACILITY_CATEGORY_META: Record<
  FacilityUiCategory,
  { title: string; dotClass: string; hex: string }
> = {
  electricity: { title: 'Electricity utilities', dotClass: 'bg-cat-electricity', hex: '#F2C94C' },
  water: { title: 'Water supply', dotClass: 'bg-cat-water', hex: '#4F9DFF' },
  garbage: { title: 'Sanitation services', dotClass: 'bg-cat-garbage', hex: '#5CCB7B' },
  healthcare: { title: 'Healthcare services', dotClass: 'bg-cat-healthcare', hex: '#F26885' },
  fire: { title: 'Fire protection', dotClass: 'bg-cat-fire', hex: '#F5823D' },
  police: { title: 'Police protection', dotClass: 'bg-cat-police', hex: '#5AA9F5' },
  education: { title: 'Education & research', dotClass: 'bg-cat-education', hex: '#A97DF5' },
  transit: { title: 'Mass transit & harbors', dotClass: 'bg-cat-transit', hex: '#38BDF8' },
  parks: { title: 'Parks & plazas', dotClass: 'bg-cat-parks', hex: '#6DD16F' },
  landmarks: { title: 'Civic landmarks', dotClass: 'bg-cat-landmarks', hex: '#E8C547' },
};

const ROAD_OPTIONS: Array<{
  id: RoadToolMode;
  label: string;
  cost: number;
  specLeft: string;
  specRight: string;
  milestone: MilestoneId;
}> = [
  {
    id: 'street',
    label: 'Street',
    cost: COST_STREET,
    specLeft: '2 lanes, sidewalks',
    specRight: '1,200 veh/h',
    milestone: 'hamlet',
  },
  {
    id: 'avenue',
    label: 'Avenue',
    cost: COST_AVENUE,
    specLeft: '4 lanes, median',
    specRight: '3,600 veh/h',
    milestone: 'village',
  },
  {
    id: 'bridge',
    label: 'Bridge',
    cost: COST_BRIDGE,
    specLeft: '4 lanes, water span',
    specRight: '3,600 veh/h',
    milestone: 'hamlet',
  },
  {
    id: 'highway',
    label: 'Highway',
    cost: COST_HIGHWAY,
    specLeft: '6 lanes, express',
    specRight: '6,000 veh/h',
    milestone: 'city',
  },
  {
    id: 'flyover',
    label: 'Flyover',
    cost: COST_FLYOVER,
    specLeft: 'Elevated viaduct + ramps',
    specRight: '6,500 veh/h',
    milestone: 'city',
  },
];

const INFO_VIEW_ITEMS: Array<{ id: OverlayMode; label: string }> = [
  { id: 'power', label: 'Power' },
  { id: 'water', label: 'Water' },
  { id: 'pollution', label: 'Pollution' },
  { id: 'noise', label: 'Noise' },
  { id: 'traffic', label: 'Traffic' },
  { id: 'transit', label: 'Transit' },
  { id: 'land_value', label: 'Land value' },
  { id: 'happiness', label: 'Happiness' },
  { id: 'clinic', label: 'Health' },
  { id: 'school', label: 'Education' },
  { id: 'fire', label: 'Fire' },
  { id: 'police', label: 'Police' },
  { id: 'garbage', label: 'Garbage' },
  { id: 'parks', label: 'Parks' },
];

type EconomyTab = 'overview' | 'taxes' | 'services' | 'policies' | 'loans';

function getMilestoneRequirementLabel(id: MilestoneId, starter = false): string {
  const m = MILESTONES.find((item) => item.id === id);
  if (!m) return id;
  const pop = starter && id === 'village' ? GUIDED_FIRST_MILESTONE_POP : m.population;
  return `${m.name} (${pop.toLocaleString()})`;
}

function getMilestoneBannerFileId(id: MilestoneId): string {
  switch (id) {
    case 'hamlet':
      return 'banner-milestone-1-hamlet';
    case 'village':
      return 'banner-milestone-2-village';
    case 'town':
      return 'banner-milestone-3-town';
    case 'city':
      return 'banner-milestone-4-city';
    case 'metropolis':
      return 'banner-milestone-5-metropolis';
  }
}

function useSystemReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () => setReduced(mq.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  return reduced;
}

function AnimatedCounter({
  value,
  prefix = '',
  reducedMotion,
}: {
  value: number;
  prefix?: string;
  reducedMotion: boolean;
}) {
  const [display, setDisplay] = useState(() => Math.round(value));
  const currentRef = useRef(Math.round(value));

  useEffect(() => {
    const target = Math.round(value);
    if (reducedMotion || Math.abs(target - currentRef.current) < 1) {
      currentRef.current = target;
      setDisplay(target);
      return;
    }

    const startVal = currentRef.current;
    const startTime = performance.now();
    const duration = 240;
    let raf = 0;

    const step = (now: number) => {
      const t = Math.min(1, (now - startTime) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      const next = Math.round(startVal + (target - startVal) * eased);
      currentRef.current = next;
      setDisplay(next);
      if (t < 1) {
        raf = requestAnimationFrame(step);
      } else {
        currentRef.current = target;
      }
    };

    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value, reducedMotion]);

  const sign = display < 0 ? '-' : '';
  const absFormatted = Math.abs(display).toLocaleString();
  return (
    <span className="tabular-nums">
      {sign}
      {prefix}
      {absFormatted}
    </span>
  );
}

const MinimapCanvas = React.memo(function MinimapCanvas({
  grid,
  version,
  focusCell,
  yawRad,
  onFocusCell,
}: {
  grid: Uint8Array;
  version: number;
  focusCell: { gx: number; gz: number };
  yawRad: number;
  onFocusCell: (gx: number, gz: number) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const imgRef = useRef<ImageData | null>(null);
  const lastGridVerRef = useRef<number>(-1);
  const lastGridRef = useRef<Uint8Array | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const size = GRID_SIZE;
    let img = imgRef.current;
    if (!img || img.width !== size || img.height !== size) {
      img = ctx.createImageData(size, size);
      imgRef.current = img;
      lastGridVerRef.current = -1;
    }

    if (lastGridVerRef.current !== version || lastGridRef.current !== grid) {
      lastGridVerRef.current = version;
      lastGridRef.current = grid;
      const data = img.data;
      for (let i = 0; i < size * size; i++) {
        const code = grid[i] ?? 0;
        const off = i * 4;
        let r = 42;
        let g = 54;
        let b = 71;
        if (code === 1) {
          r = 59;
          g = 121;
          b = 184;
        } else if (code === 2) {
          r = 100;
          g = 116;
          b = 139;
        } else if (code === 3) {
          r = 109;
          g = 209;
          b = 111;
        } else if (code === 4) {
          r = 90;
          g = 169;
          b = 245;
        } else if (code === 5) {
          r = 242;
          g = 201;
          b = 76;
        } else if (code === 6) {
          r = 226;
          g = 232;
          b = 240;
        }
        data[off] = r;
        data[off + 1] = g;
        data[off + 2] = b;
        data[off + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);

    // Draw camera viewport box around focus cell
    const boxW = 16;
    const boxH = 12;
    const bx = Math.max(0, Math.min(size - boxW, Math.round(focusCell.gx - boxW / 2)));
    const bz = Math.max(0, Math.min(size - boxH, Math.round(focusCell.gz - boxH / 2)));
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.lineWidth = 1.25;
    ctx.strokeRect(bx + 0.5, bz + 0.5, boxW, boxH);
  }, [grid, version, focusCell.gx, focusCell.gz]);

  const handleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const gx = Math.max(0, Math.min(GRID_SIZE - 1, Math.floor(((e.clientX - rect.left) / rect.width) * GRID_SIZE)));
    const gz = Math.max(0, Math.min(GRID_SIZE - 1, Math.floor(((e.clientY - rect.top) / rect.height) * GRID_SIZE)));
    onFocusCell(gx, gz);
  };

  const deg = Math.round((-yawRad * 180) / Math.PI);

  return (
    <div
      className="relative w-28 h-24 rounded-[8px] bg-panel-base/90 border border-white/[0.08] shadow-[0_8px_24px_rgba(10,16,26,0.42)] overflow-hidden p-1.5"
      data-testid="minimap-panel"
    >
      <div className="w-full h-full rounded-[4px] bg-panel-nested relative overflow-hidden">
        <canvas
          ref={canvasRef}
          width={GRID_SIZE}
          height={GRID_SIZE}
          onClick={handleClick}
          aria-label="City minimap, click to pan camera"
          className="w-full h-full block cursor-pointer"
        />
        <div
          className="pointer-events-none absolute top-1 right-1 w-5 h-5 rounded-full bg-panel-base/90 border border-white/10 flex items-center justify-center"
          style={{ transform: `rotate(${deg}deg)` }}
          title="North direction"
        >
          <span className="text-[10px] font-semibold text-selection leading-none">N</span>
        </div>
      </div>
    </div>
  );
});

function EconomyLineChartSvg({ history }: { history: MonthlyBudgetRecord[] }) {
  const width = 440;
  const height = 120;
  const padL = 40;
  const padR = 14;
  const padT = 14;
  const padB = 22;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  if (history.length === 0) {
    return (
      <div className="h-36 w-full rounded-[4px] bg-panel-base/60 border border-white/[0.06] flex items-center justify-center text-[12px] text-text-muted">
        Monthly history records after Month 1 settles
      </div>
    );
  }

  let maxVal = 200;
  for (const r of history) {
    maxVal = Math.max(maxVal, r.income, r.expenses);
  }
  maxVal = Math.ceil(maxVal / 100) * 100;

  const toPoint = (val: number, idx: number) => {
    const x = history.length === 1 ? padL + plotW * 0.5 : padL + (plotW * idx) / (history.length - 1);
    const y = padT + plotH - (val / maxVal) * plotH;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  };

  const incomePts = history.map((r, i) => toPoint(r.income, i)).join(' ');
  const expensePts = history.map((r, i) => toPoint(r.expenses, i)).join(' ');

  return (
    <svg
      className="w-full h-36"
      viewBox={`0 0 ${width} ${height}`}
      fill="none"
      aria-label="12 month income and expense line chart"
    >
      <g stroke="#FFFFFF" strokeOpacity="0.08" strokeWidth="1">
        <line x1={padL} y1={padT} x2={width - padR} y2={padT} />
        <line x1={padL} y1={padT + plotH * 0.33} x2={width - padR} y2={padT + plotH * 0.33} />
        <line x1={padL} y1={padT + plotH * 0.66} x2={width - padR} y2={padT + plotH * 0.66} />
        <line x1={padL} y1={padT + plotH} x2={width - padR} y2={padT + plotH} />
      </g>
      <text x="4" y={padT + 4} fill="#90A0B4" fontSize="10">
        ${maxVal >= 1000 ? `${(maxVal / 1000).toFixed(1)}k` : maxVal}
      </text>
      <text x="4" y={padT + plotH * 0.5 + 3} fill="#90A0B4" fontSize="10">
        ${Math.round(maxVal * 0.5) >= 1000 ? `${(maxVal * 0.0005).toFixed(1)}k` : Math.round(maxVal * 0.5)}
      </text>
      <text x="16" y={padT + plotH + 3} fill="#90A0B4" fontSize="10">
        $0
      </text>
      {history.length === 1 ? (
        <>
          <circle
            cx={padL + plotW * 0.5}
            cy={padT + plotH - (history[0].income / maxVal) * plotH}
            r="4"
            fill="#5CCB7B"
          />
          <circle
            cx={padL + plotW * 0.5}
            cy={padT + plotH - (history[0].expenses / maxVal) * plotH}
            r="4"
            fill="#F47A6E"
          />
        </>
      ) : (
        <>
          <polyline
            points={incomePts}
            stroke="#5CCB7B"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <polyline
            points={expensePts}
            stroke="#F47A6E"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      )}
      <text x={padL} y={height - 4} fill="#90A0B4" fontSize="10">
        {history[0].monthLabel}
      </text>
      {history.length > 1 && (
        <text x={width - padR - 44} y={height - 4} fill="#90A0B4" fontSize="10">
          {history[history.length - 1].monthLabel}
        </text>
      )}
    </svg>
  );
}

function getFacilityCapacityInfo(def: FacilityDef): { metricLabel: string; metricVal: string; footerText: string } {
  if (def.powerOutput > 0) {
    return {
      metricLabel: 'Output',
      metricVal: `${def.powerOutput} MW`,
      footerText: def.solarScaled ? 'Clean daytime power (0 at night)' : `Powers ~${Math.round(def.powerOutput * 1.4)} homes`,
    };
  }
  if (def.waterOutput > 0) {
    return {
      metricLabel: 'Output',
      metricVal: `${def.waterOutput} kL`,
      footerText: def.requiresWaterEdge ? 'Place touching river or lake edge' : 'Supplies piped pressure anywhere',
    };
  }
  if (def.uiCategory === 'healthcare') {
    const beds = def.id === 'clinic' ? 120 : def.id === 'hospital' ? 1200 : 2600;
    return {
      metricLabel: 'Capacity',
      metricVal: `${beds.toLocaleString()} beds`,
      footerText: `Covers ~${(beds * 3).toLocaleString()} residents`,
    };
  }
  if (def.serviceRadius > 0) {
    return {
      metricLabel: 'Footprint',
      metricVal: `${def.footprint}x${def.footprint}`,
      footerText: `Radius ${def.serviceRadius} cells coverage`,
    };
  }
  return {
    metricLabel: 'Footprint',
    metricVal: `${def.footprint}x${def.footprint}`,
    footerText: def.summary,
  };
}

function buildLegendData(
  overlay: OverlayMode,
  metrics: CityMetricsSummary,
  trafficStats: TrafficStatsSnapshot,
  categoryCoverage: Record<FacilityUiCategory, string>
): {
  title: string;
  statText: string;
  statColor: string;
  lowLabel: string;
  highLabel: string;
  gradientClass: string;
  alertText: string | null;
} {
  switch (overlay) {
    case 'power':
      return {
        title: 'Power grid legend',
        statText: `${metrics.powerCapacity} / ${metrics.powerDemand} MW`,
        statColor: metrics.powerCapacity >= metrics.powerDemand ? 'text-positive' : 'text-negative',
        lowLabel: 'No supply',
        highLabel: 'Supplied',
        gradientClass: 'from-negative via-warning to-positive',
        alertText:
          metrics.unpoweredCount > 0
            ? `${metrics.unpoweredCount} ${metrics.unpoweredCount === 1 ? 'building has' : 'buildings have'} no power.`
            : null,
      };
    case 'water':
      return {
        title: 'Water network legend',
        statText: `${metrics.waterCapacity} / ${metrics.waterDemand} kL`,
        statColor: metrics.waterCapacity >= metrics.waterDemand ? 'text-cat-water' : 'text-negative',
        lowLabel: 'No water',
        highLabel: 'Pressurized',
        gradientClass: 'from-negative via-warning to-cat-water',
        alertText:
          metrics.unwateredCount > 0
            ? `${metrics.unwateredCount} ${metrics.unwateredCount === 1 ? 'building has' : 'buildings have'} no water.`
            : null,
      };
    case 'traffic':
      return {
        title: 'Traffic flow legend',
        statText: `${trafficStats.activeVehicles} vehicles`,
        statColor: trafficStats.overloadedStreetCount > 0 ? 'text-warning' : 'text-positive',
        lowLabel: 'Smooth flow',
        highLabel: 'Congested',
        gradientClass: 'from-positive via-warning to-negative',
        alertText:
          trafficStats.overloadedStreetCount > 0
            ? `${trafficStats.overloadedStreetCount} congested road segments.`
            : null,
      };
    case 'transit':
      return {
        title: 'Transit & sea routes',
        statText: `${metrics.transitCoveragePct}% riders · ${trafficStats.activeShips} ships`,
        statColor: 'text-cat-transit',
        lowLabel: 'Uncovered',
        highLabel: 'Connected',
        gradientClass: 'from-panel-nested via-cat-transit to-positive',
        alertText: null,
      };
    case 'pollution':
      return {
        title: 'Air quality legend',
        statText: `${metrics.pollutedCount} exposed`,
        statColor: metrics.pollutedCount > 0 ? 'text-warning' : 'text-positive',
        lowLabel: 'Clean air',
        highLabel: 'Heavy smog',
        gradientClass: 'from-positive via-warning to-negative',
        alertText:
          metrics.pollutedCount > 0
            ? 'Move coal plants or factories away from neighborhoods.'
            : null,
      };
    case 'noise':
      return {
        title: 'Noise level legend',
        statText: `${metrics.noisyCount} loud lots`,
        statColor: metrics.noisyCount > 0 ? 'text-warning' : 'text-positive',
        lowLabel: 'Quiet',
        highLabel: 'Noisy',
        gradientClass: 'from-positive via-warning to-negative',
        alertText: null,
      };
    case 'happiness':
      return {
        title: 'Citizen happiness',
        statText: `${metrics.happiness}% avg`,
        statColor: metrics.happiness >= 65 ? 'text-positive' : metrics.happiness >= 45 ? 'text-warning' : 'text-negative',
        lowLabel: 'Unhappy',
        highLabel: 'Thriving',
        gradientClass: 'from-negative via-warning to-positive',
        alertText: null,
      };
    case 'land_value':
      return {
        title: 'Land value legend',
        statText: `${metrics.avgLandValue}/100 avg`,
        statColor: 'text-cat-landmarks',
        lowLabel: 'Low value',
        highLabel: 'Prime land',
        gradientClass: 'from-panel-nested via-cat-parks to-cat-landmarks',
        alertText: null,
      };
    case 'clinic':
      return {
        title: 'Healthcare coverage',
        statText: `${categoryCoverage.healthcare} covered`,
        statColor: 'text-cat-healthcare',
        lowLabel: 'Uncovered',
        highLabel: 'Full care',
        gradientClass: 'from-negative via-warning to-cat-healthcare',
        alertText: null,
      };
    case 'school':
      return {
        title: 'Education coverage',
        statText: `${categoryCoverage.education} covered`,
        statColor: 'text-cat-education',
        lowLabel: 'Uncovered',
        highLabel: 'Full access',
        gradientClass: 'from-negative via-warning to-cat-education',
        alertText: null,
      };
    case 'fire':
      return {
        title: 'Fire coverage',
        statText: `${categoryCoverage.fire} covered`,
        statColor: 'text-cat-fire',
        lowLabel: 'At risk',
        highLabel: 'Protected',
        gradientClass: 'from-negative via-warning to-positive',
        alertText: null,
      };
    case 'police':
      return {
        title: 'Police coverage',
        statText: `${categoryCoverage.police} covered`,
        statColor: 'text-cat-police',
        lowLabel: 'Uncovered',
        highLabel: 'Patrolled',
        gradientClass: 'from-negative via-warning to-cat-police',
        alertText: null,
      };
    case 'garbage':
      return {
        title: 'Sanitation coverage',
        statText: `${categoryCoverage.garbage} covered`,
        statColor: 'text-cat-garbage',
        lowLabel: 'Uncollected',
        highLabel: 'Clean',
        gradientClass: 'from-negative via-warning to-cat-garbage',
        alertText: null,
      };
    case 'parks':
      return {
        title: 'Parks & recreation',
        statText: `${categoryCoverage.parks} covered`,
        statColor: 'text-cat-parks',
        lowLabel: 'No park aura',
        highLabel: 'Lush',
        gradientClass: 'from-panel-nested via-cat-parks to-positive',
        alertText: null,
      };
    default:
      return {
        title: 'City overview',
        statText: `${metrics.happiness}% happy`,
        statColor: 'text-positive',
        lowLabel: 'Low',
        highLabel: 'High',
        gradientClass: 'from-negative via-warning to-positive',
        alertText: null,
      };
  }
}

const EntityPopupCard = React.memo(function EntityPopupCard({
  info,
  assetFiles,
  onClose,
  onToggleFacilityEnabled,
  onFocusCell,
  onBulldoze,
  playTick,
  compact = false,
}: {
  info: InspectedCellInfo;
  assetFiles: Record<string, string>;
  onClose: () => void;
  onToggleFacilityEnabled: (id: number) => void;
  onFocusCell: (gx: number, gz: number) => void;
  onBulldoze: () => void;
  playTick: () => void;
  compact?: boolean;
}) {
  return (
    <motion.aside
      initial={{ opacity: 0, y: 8, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 8, scale: 0.98 }}
      transition={{ duration: 0.16 }}
      data-testid="entity-popup"
      aria-label="Structure inspection pop-up"
      className={`${compact ? 'w-full' : 'w-80'} pointer-events-auto rounded-[8px] bg-panel-base/95 border border-white/[0.12] shadow-[0_12px_32px_rgba(10,16,26,0.62)] overflow-hidden`}
    >
      <header className="px-3 py-2 bg-panel-header border-b border-white/[0.08] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          {info.thumbId && (
            <AssetThumb
              id={info.thumbId}
              assetFiles={assetFiles}
              alt={info.title}
              className="w-9 h-9 rounded-[5px]"
            />
          )}
          <div className="min-w-0">
            <span className="text-[11px] font-medium text-selection block truncate">
              {info.subtitle}
            </span>
            <h3 className="text-[13px] font-semibold text-text-title truncate">
              {info.title}
            </h3>
          </div>
        </div>
        <button
          type="button"
          onClick={() => {
            playTick();
            onClose();
          }}
          aria-label="Close inspection card"
          className="w-7 h-7 rounded-[4px] bg-panel-nested text-text-muted hover:text-text-title flex items-center justify-center cursor-pointer shrink-0"
        >
          <CloseIcon className="w-3.5 h-3.5" />
        </button>
      </header>

      <div className="p-3 space-y-2 text-[12px]">
        <div className="grid grid-cols-2 gap-1.5 text-[11px]">
          <div className="px-2 py-1 rounded-[4px] bg-panel-nested border border-white/[0.06] flex justify-between">
            <span className="text-text-muted">Type</span>
            <span className="text-text-title font-medium truncate ml-1">{info.zoneLabel}</span>
          </div>
          <div className="px-2 py-1 rounded-[4px] bg-panel-nested border border-white/[0.06] flex justify-between">
            <span className="text-text-muted">Elev</span>
            <span className="text-text-title font-medium tabular-nums">{info.elevation.toFixed(1)}m</span>
          </div>
          {info.residents !== undefined && info.residents > 0 && (
            <div className="px-2 py-1 rounded-[4px] bg-panel-nested border border-white/[0.06] flex justify-between">
              <span className="text-text-muted">Residents</span>
              <span className="text-text-title font-semibold tabular-nums">{info.residents}</span>
            </div>
          )}
          {info.jobs !== undefined && info.jobs > 0 && (
            <div className="px-2 py-1 rounded-[4px] bg-panel-nested border border-white/[0.06] flex justify-between">
              <span className="text-text-muted">Jobs</span>
              <span className="text-text-title font-semibold tabular-nums">{info.jobs}</span>
            </div>
          )}
          {info.happiness !== undefined && (
            <div className="px-2 py-1 rounded-[4px] bg-panel-nested border border-white/[0.06] flex justify-between">
              <span className="text-text-muted">Happiness</span>
              <span className="text-text-title font-semibold tabular-nums">{info.happiness}%</span>
            </div>
          )}
          {info.landValue !== undefined && (
            <div className="px-2 py-1 rounded-[4px] bg-panel-nested border border-white/[0.06] flex justify-between">
              <span className="text-text-muted">Land Val</span>
              <span className="text-cat-landmarks font-semibold tabular-nums">{info.landValue}</span>
            </div>
          )}
          {info.transitPct !== undefined && info.transitPct > 0 && (
            <div className="px-2 py-1 rounded-[4px] bg-panel-nested border border-white/[0.06] flex justify-between">
              <span className="text-text-muted">Transit</span>
              <span className="text-cat-transit font-semibold tabular-nums">{info.transitPct}%</span>
            </div>
          )}
          {info.upkeep !== undefined && info.upkeep > 0 && (
            <div className="px-2 py-1 rounded-[4px] bg-panel-nested border border-white/[0.06] flex justify-between">
              <span className="text-text-muted">Upkeep</span>
              <span className="text-negative font-semibold tabular-nums">-${info.upkeep}/mo</span>
            </div>
          )}
        </div>

        {(info.hasPower !== undefined || info.outputLabel || info.isOperational !== undefined || info.abandoned) && (
          <div className="flex flex-wrap gap-1.5 items-center">
            {info.hasPower !== undefined && (
              <span
                className={`px-1.5 py-0.5 rounded-[4px] text-[11px] font-medium border ${
                  info.hasPower
                    ? 'bg-positive/20 text-positive border-positive/40'
                    : 'bg-negative/20 text-negative border-negative/40'
                }`}
              >
                {info.hasPower ? 'Power OK' : 'No Power'}
              </span>
            )}
            {info.hasWater !== undefined && (
              <span
                className={`px-1.5 py-0.5 rounded-[4px] text-[11px] font-medium border ${
                  info.hasWater
                    ? 'bg-cat-water/20 text-cat-water border-cat-water/40'
                    : 'bg-negative/20 text-negative border-negative/40'
                }`}
              >
                {info.hasWater ? 'Water OK' : 'No Water'}
              </span>
            )}
            {info.isOperational !== undefined && (
              <span
                className={`px-1.5 py-0.5 rounded-[4px] text-[11px] font-medium border ${
                  info.manualDisabled
                    ? 'bg-warning/20 text-warning border-warning/40'
                    : info.isOperational
                      ? 'bg-positive/20 text-positive border-positive/40'
                      : 'bg-negative/20 text-negative border-negative/40'
                }`}
              >
                {info.manualDisabled ? 'Turned Off' : info.isOperational ? 'Active' : 'Offline'}
              </span>
            )}
            {info.outputLabel && (
              <span className="px-1.5 py-0.5 rounded-[4px] text-[11px] font-medium border border-white/[0.10] bg-panel-nested text-text-title">
                {info.outputLabel}
              </span>
            )}
            {info.abandoned && (
              <span className="px-1.5 py-0.5 rounded-[4px] text-[11px] font-medium border border-negative/50 bg-negative/20 text-negative">
                Abandoned
              </span>
            )}
          </div>
        )}

        {info.serviceSummary && (
          <div className="px-2 py-1.5 rounded-[5px] bg-panel-nested border border-white/[0.06] text-[11px] text-text-body">
            {info.serviceSummary}
          </div>
        )}

        {info.fixHint && (
          <p className="p-2 rounded-[6px] bg-panel-nested border border-warning/30 text-[11px] text-text-body leading-snug">
            {info.fixHint}
          </p>
        )}

        <div className="pt-1 flex items-center gap-1.5">
          {info.canToggle && info.entityId !== undefined && (
            <button
              type="button"
              data-testid="popup-toggle-facility-btn"
              onClick={() => {
                playTick();
                onToggleFacilityEnabled(info.entityId!);
              }}
              className={`flex-1 py-1.5 px-2.5 rounded-[6px] border text-[11px] font-semibold cursor-pointer transition ${
                info.manualDisabled
                  ? 'bg-positive/20 border-positive/50 text-positive hover:bg-positive/30'
                  : 'bg-warning/15 border-warning/40 text-warning hover:bg-warning/25'
              }`}
            >
              {info.manualDisabled ? 'Turn On' : 'Turn Off'}
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              playTick();
              onFocusCell(info.gx, info.gz);
            }}
            className="py-1.5 px-2.5 rounded-[6px] border border-white/[0.10] bg-panel-nested text-[11px] font-medium text-text-title hover:bg-white/10 cursor-pointer transition"
          >
            Focus
          </button>
          {info.entityType && info.entityType !== 'terrain' && (
            <button
              type="button"
              data-testid="popup-bulldoze-btn"
              onClick={() => {
                playTick();
                onBulldoze();
              }}
              className="py-1.5 px-2.5 rounded-[6px] border border-negative/45 bg-negative/15 text-[11px] font-semibold text-negative hover:bg-negative/25 cursor-pointer transition"
            >
              Bulldoze
            </button>
          )}
        </div>
      </div>
    </motion.aside>
  );
});

export function CityUI(props: CityUIProps) {
  const {
    phase,
    webglError,
    category,
    roadMode,
    roadPathMode,
    roadUpgradeMode,
    zoneType,
    zonePaintMode,
    brushSize,
    facilityType,
    treasury,
    population,
    populationTrend,
    dateText,
    simSpeed,
    nightFactor,
    mode,
    sandbox,
    starter,
    tutorialState,
    negativeMonths,
    demand,
    metrics,
    taxRates,
    serviceBudgetPct,
    loanPrincipal,
    budgetHistory,
    unlockedMilestones,
    milestoneBanner,
    overlayMode,
    advisorTips,
    seed,
    hasSavedCity,
    savedCityMeta,
    canUndo,
    canRedo,
    buildingCount,
    roadCount,
    zonedCount,
    categoryCoverage,
    camYawRad,
    camFocusCell,
    minimapGrid,
    minimapVersion,
    worldCallouts,
    livePreviewCost,
    livePreviewCount,
    livePreviewValid,
    livePreviewHint,
    previewCursorPos,
    inspectedInfo,
    noticeMessage,
    muted,
    volume,
    settings,
    policies,
    trafficStats,
    devStats,
    loadingState,
    assetFiles,
    modelLoading,
    modelDebugEntries,
    onRetryModelLoad,
    onContinue,
    onStart,
    onSelectCategory,
    onToggleBulldoze,
    onEnterInfoView,
    onExitInfoView,
    onSelectRoadMode,
    onSelectRoadPathMode,
    onToggleRoadUpgradeMode,
    onSelectZoneType,
    onSelectZonePaintMode,
    onSelectBrushSize,
    onSelectFacilityType,
    onSelectOverlayMode,
    onSetSimSpeed,
    onToggleDayNight,
    onUndo,
    onRedo,
    onNewMap,
    onSetModeAndSandbox,
    onSetTaxRates,
    onSetServiceBudgetPct,
    onTakeLoan,
    onRepayLoan,
    onFocusMinimapCell,
    onDismissMilestoneBanner,
    onExportJson,
    onImportJson,
    onToggleMute,
    onSetVolume,
    onUpdateSettings,
    onSetPolicyEnabled,
    onToggleFacilityEnabled,
    onBulldozeInspected,
    onClearInspected,
    onShowNotice,
    onPlayUiSound,
  } = props;

  const systemReducedMotion = useSystemReducedMotion();
  const effectiveReducedMotion = settings.reduceMotion || systemReducedMotion;

  const [drawerOpen, setDrawerOpen] = useState(true);
  const [hudMinimized, setHudMinimized] = useState(false);
  const [townTalkOpen, setTownTalkOpen] = useState(false);
  const [infoViewMenuOpen, setInfoViewMenuOpen] = useState(false);
  const [economyOpen, setEconomyOpen] = useState(false);
  const [economyTab, setEconomyTab] = useState<EconomyTab>('taxes');
  const [statsOpen, setStatsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [newMapOpen, setNewMapOpen] = useState(false);
  const [hoveredFacility, setHoveredFacility] = useState<FacilityDef | null>(null);

  const [titleStartMode, setTitleStartMode] = useState<StartMode>('guided');
  const [titleMode, setTitleMode] = useState<GameMode>(mode);
  const [titleSandbox, setTitleSandbox] = useState<boolean>(sandbox);
  const [titleSeed, setTitleSeed] = useState<string>(() => (hasSavedCity ? generateRandomSeed() : seed));
  const [seedInput, setSeedInput] = useState(seed);
  const [newMapStartMode, setNewMapStartMode] = useState<StartMode>('guided');
  const [newMapMode, setNewMapMode] = useState<GameMode>(mode);
  const [newMapSandbox, setNewMapSandbox] = useState<boolean>(sandbox);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const playTick = useCallback(() => {
    onPlayUiSound?.();
  }, [onPlayUiSound]);

  const infoViewActive = infoViewMenuOpen || overlayMode !== 'none' || category === 'info';

  useEffect(() => {
    setHoveredFacility(null);
  }, [category, drawerOpen, infoViewActive]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (economyOpen || statsOpen || settingsOpen || newMapOpen) {
        setEconomyOpen(false);
        setStatsOpen(false);
        setSettingsOpen(false);
        setNewMapOpen(false);
        return;
      }
      if (infoViewActive) {
        setInfoViewMenuOpen(false);
        onExitInfoView();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [economyOpen, statsOpen, settingsOpen, newMapOpen, infoViewActive, onExitInfoView]);

  const cursorPillStyle = useMemo(() => {
    if (!previewCursorPos || typeof window === 'undefined') return null;
    const left = Math.max(12, Math.min(window.innerWidth - 240, previewCursorPos.x + 18));
    const top = Math.max(66, Math.min(window.innerHeight - 110, previewCursorPos.y - 38));
    return { left, top };
  }, [previewCursorPos]);

  const facilityItems = useMemo(() => {
    if (!isFacilityDockCategory(category)) return [];
    return VALID_FACILITY_TYPES.filter((t) => FACILITY_DEFS[t].uiCategory === category);
  }, [category]);

  const nextMilestone = MILESTONES.find((m) => !unlockedMilestones.includes(m.id)) ?? null;
  const currentMilestone =
    [...MILESTONES].reverse().find((m) => unlockedMilestones.includes(m.id)) ?? MILESTONES[0];

  const netCashflow = metrics.monthlyIncome - metrics.monthlyExpenses;
  const highDensityUnlocked = isMilestoneUnlocked(unlockedMilestones, 'village');

  const zoneFamily: 'res' | 'com' | 'ind' | 'none' =
    zoneType === 'res_low' || zoneType === 'res_high'
      ? 'res'
      : zoneType === 'com_low' || zoneType === 'com_high'
        ? 'com'
        : zoneType === 'ind' || zoneType === 'ind_high'
          ? 'ind'
          : 'none';

  const zoneDensity: 'low' | 'high' =
    zoneType === 'res_high' || zoneType === 'com_high' || zoneType === 'ind_high' ? 'high' : 'low';

  const handleZoneFamilyDensity = (fam: 'res' | 'com' | 'ind', density: 'low' | 'high') => {
    if (density === 'high' && !highDensityUnlocked) {
      // Allow selection with notice or keep? In engine it locks high density if < Village; still select so user sees req or block cleanly
    }
    if (fam === 'res') onSelectZoneType(density === 'high' ? 'res_high' : 'res_low');
    else if (fam === 'com') onSelectZoneType(density === 'high' ? 'com_high' : 'com_low');
    else onSelectZoneType(density === 'high' ? 'ind_high' : 'ind');
  };

  const handleOpenNewMap = () => {
    playTick();
    setSeedInput(seed);
    setNewMapStartMode(tutorialState.startMode === 'guided' ? 'guided' : 'free');
    setNewMapMode(mode);
    setNewMapSandbox(sandbox);
    setNewMapOpen(true);
  };

  const handleConfirmNewMap = (e: React.FormEvent) => {
    e.preventDefault();
    playTick();
    const cleaned = seedInput.trim() || generateRandomSeed();
    onNewMap(cleaned, newMapMode, newMapSandbox, newMapStartMode);
    setNewMapOpen(false);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        onImportJson(reader.result);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const previewPillLabel = (() => {
    if (category === 'roads' && livePreviewCost !== null) {
      const lengthPart = `${roadMode === 'flyover' ? 'Flyover' : 'Length'} ${livePreviewCount} ${livePreviewCount === 1 ? 'cell' : 'cells'}, $${sandbox ? 0 : livePreviewCost.toLocaleString()}`;
      return livePreviewHint ? `${lengthPart} (${livePreviewHint})` : livePreviewValid ? lengthPart : `${lengthPart} (Blocked)`;
    }
    if (category === 'sea_lanes' && livePreviewCost !== null) {
      const lanePart = `Sea lane · ${livePreviewCount} ${livePreviewCount === 1 ? 'cell' : 'cells'}, $${sandbox ? 0 : livePreviewCost.toLocaleString()}`;
      return livePreviewHint ? `${lanePart} (${livePreviewHint})` : livePreviewValid ? lanePart : `${lanePart} (Water only)`;
    }
    if (category === 'bulldoze') {
      return `Bulldoze ${livePreviewCount} ${livePreviewCount === 1 ? 'cell' : 'cells'}`;
    }
    if (isFacilityDockCategory(category)) {
      return `${livePreviewHint ?? FACILITY_DEFS[facilityType].label} · $${sandbox ? 0 : (livePreviewCost ?? 0).toLocaleString()}`;
    }
    return `${livePreviewCount} ${livePreviewCount === 1 ? 'cell' : 'cells'}${livePreviewHint ? ` (${livePreviewHint})` : ''}`;
  })();

  const demandValues = [
    {
      key: 'R',
      label: 'Residential',
      raw: demand.residential,
      pctDisplay: Math.max(0, Math.min(100, Math.round(demand.residential * 100))),
      barPct: Math.max(6, Math.min(100, Math.round(Math.abs(demand.residential) * 100))),
      barBg: demand.residential >= 0 ? 'bg-zone-r' : 'bg-negative',
      textCls: 'text-zone-r',
    },
    {
      key: 'C',
      label: 'Commercial',
      raw: demand.commercial,
      pctDisplay: Math.max(0, Math.min(100, Math.round(demand.commercial * 100))),
      barPct: Math.max(6, Math.min(100, Math.round(Math.abs(demand.commercial) * 100))),
      barBg: demand.commercial >= 0 ? 'bg-zone-c' : 'bg-negative',
      textCls: 'text-zone-c',
    },
    {
      key: 'I',
      label: 'Industrial',
      raw: demand.industrial,
      pctDisplay: Math.max(0, Math.min(100, Math.round(demand.industrial * 100))),
      barPct: Math.max(6, Math.min(100, Math.round(Math.abs(demand.industrial) * 100))),
      barBg: demand.industrial >= 0 ? 'bg-zone-i' : 'bg-negative',
      textCls: 'text-zone-i',
    },
  ];

  // Feed items for Town talk card
  const townTalkItems = useMemo(() => {
    const items: Array<{ id: string; initials: string; tone: 'positive' | 'selection' | 'warning'; text: string }> = [];
    const initialsList = ['AL', 'MK', 'SR', 'JD'];
    advisorTips.forEach((tip, i) => {
      const lower = tip.toLowerCase();
      const tone: 'positive' | 'selection' | 'warning' =
        lower.includes('no ') || lower.includes('need') || lower.includes('debt') || lower.includes('overloaded') || lower.includes('heavy')
          ? 'warning'
          : lower.includes('great') || lower.includes('happy') || lower.includes('steady') || lower.includes('welcome')
            ? 'positive'
            : 'selection';
      items.push({ id: `tip-${i}`, initials: initialsList[i % initialsList.length], tone, text: tip });
    });
    if (items.length === 0) {
      if (metrics.happiness >= 70 && population > 0) {
        items.push({ id: 'ok-1', initials: 'AL', tone: 'positive', text: 'Neighborhood parks and streets feel lively today!' });
      } else {
        items.push({ id: 'start-1', initials: 'MK', tone: 'selection', text: 'Lay a street grid and zone R/C/I lots to welcome citizens.' });
      }
    }
    return items.slice(0, 4);
  }, [advisorTips, metrics.happiness, population]);

  const legendData = useMemo(
    () => buildLegendData(overlayMode, metrics, trafficStats, categoryCoverage),
    [overlayMode, metrics, trafficStats, categoryCoverage]
  );

  const cycleSpeedMobile = () => {
    playTick();
    const order: SimSpeed[] = [1, 2, 3, 0];
    const idx = order.indexOf(simSpeed);
    onSetSimSpeed(order[(idx + 1) % order.length]);
  };

  if (webglError) {
    return (
      <MotionConfig reducedMotion={effectiveReducedMotion ? 'always' : 'user'}>
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-[#141B24] p-6">
          <div className="max-w-md rounded-[12px] bg-panel-base border border-white/[0.08] shadow-[0_16px_48px_rgba(10,16,26,0.7)] p-6 text-center">
            <h1 className="text-[18px] font-semibold text-text-title mb-2">{GAME_NAME}</h1>
            <p className="text-[13px] text-text-body">
              WebGL 3D rendering is unavailable in this browser environment. Please enable hardware acceleration or use a modern WebGL-capable browser.
            </p>
          </div>
        </div>
      </MotionConfig>
    );
  }

  if (loadingState.active) {
    const pct = Math.max(0, Math.min(100, Math.round(loadingState.progress * 100)));
    return (
      <MotionConfig reducedMotion={effectiveReducedMotion ? 'always' : 'user'}>
        <div
          data-testid="asset-loading-screen"
          className="absolute inset-0 z-50 flex items-center justify-center bg-[#141B24] p-6"
        >
          {loadingState.backgroundUrl && (
            <img
              src={loadingState.backgroundUrl}
              alt=""
              aria-hidden="true"
              className="absolute inset-0 w-full h-full object-cover opacity-20"
            />
          )}
          <div className="relative w-full max-w-md rounded-[12px] bg-panel-base border border-white/[0.08] shadow-[0_16px_48px_rgba(10,16,26,0.7)] p-6 text-center space-y-4">
            {assetFiles['brand-logo-mark'] && (
              <img
                src={assetFiles['brand-logo-mark']}
                alt=""
                aria-hidden="true"
                className="w-14 h-14 mx-auto object-contain"
              />
            )}
            <div>
              <p className="text-[11px] font-medium uppercase tracking-widest text-selection">
                Preparing Valley
              </p>
              <h1 className="text-[22px] font-semibold text-text-title mt-0.5">{GAME_NAME}</h1>
            </div>
            <div className="space-y-1.5">
              <div className="w-full h-2 rounded-full bg-panel-nested overflow-hidden">
                <div
                  className="h-full rounded-full bg-selection transition-all duration-150"
                  style={{ width: `${Math.max(4, pct)}%` }}
                />
              </div>
              <div className="flex justify-between text-[11px] font-medium text-text-muted tabular-nums">
                <span>Loading assets</span>
                <span>{pct}%</span>
              </div>
            </div>
            {loadingState.tip && (
              <p className="text-[12px] text-text-body leading-relaxed">{loadingState.tip}</p>
            )}
          </div>
        </div>
      </MotionConfig>
    );
  }

  if (phase === 'title') {
    if (
      typeof window !== 'undefined' &&
      (new URLSearchParams(window.location.search).get('qa') === '1' ||
        new URLSearchParams(window.location.search).get('bench') === '1')
    ) {
      return null;
    }
    return (
      <MotionConfig reducedMotion={effectiveReducedMotion ? 'always' : 'user'}>
        <div className="absolute inset-0 z-20 flex flex-col justify-center items-center md:items-start p-4 sm:p-6 md:pl-10 lg:pl-14 pointer-events-none">
          <motion.section
            aria-label="Tiny Metropolis start menu"
            initial={{ opacity: 0, x: -12 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.24, ease: 'easeOut' }}
            className="pointer-events-auto w-full max-w-[392px] rounded-[12px] bg-panel-base/95 border border-white/[0.10] shadow-[0_20px_56px_rgba(10,16,26,0.72)] overflow-hidden max-h-[88dvh] overflow-y-auto"
          >
            <div className="p-5 space-y-4">
              {/* Brand lockup with custom SVG skyline & river bridge emblem */}
              <div className="flex items-center gap-3.5">
                <svg
                  viewBox="0 0 48 48"
                  className="w-11 h-11 shrink-0"
                  aria-hidden="true"
                >
                  <rect width="48" height="48" rx="10" fill="#16202C" stroke="#344254" strokeWidth="1.5" />
                  <rect x="9" y="21" width="8" height="16" rx="1" fill="#6DD16F" />
                  <rect x="19" y="13" width="10" height="24" rx="1" fill="#4F9DFF" />
                  <rect x="31" y="18" width="8" height="19" rx="1" fill="#E8C547" />
                  <path d="M21 17h2v3h-2zm4 0h2v3h-2zm-4 5h2v3h-2zm4 0h2v3h-2z" fill="#E8F3FF" />
                  <path d="M7 36c6-3 11-3 17 0s11 3 17 0" stroke="#93C5FD" strokeWidth="2.2" fill="none" strokeLinecap="round" />
                </svg>
                <div className="min-w-0">
                  <h1 className="text-[26px] font-semibold tracking-tight text-text-title leading-tight">
                    {GAME_NAME}
                  </h1>
                  <p className="text-[12px] text-text-body mt-0.5 truncate">
                    Living valley · Bridges · Skyline · Traffic
                  </p>
                </div>
              </div>

              {/* Resume Saved City CTA when a player save exists */}
              {hasSavedCity && savedCityMeta && (
                <div className="space-y-2 pb-3.5 border-b border-white/[0.08]">
                  <button
                    type="button"
                    data-start="true"
                    onClick={() => {
                      playTick();
                      onContinue();
                    }}
                    className="w-full min-h-[50px] rounded-[8px] bg-selection px-4 py-2.5 text-left text-on-selection hover:brightness-110 active:scale-[0.99] transition cursor-pointer flex items-center justify-between gap-3"
                  >
                    <div>
                      <div className="text-[14px] font-semibold leading-tight">Continue Saved City</div>
                      <div className="text-[11px] opacity-85 tabular-nums mt-0.5">
                        {savedCityMeta.seed} · {savedCityMeta.population.toLocaleString()} pop · {savedCityMeta.dateText}
                      </div>
                    </div>
                    <span className="text-[15px] font-semibold shrink-0" aria-hidden="true">→</span>
                  </button>
                </div>
              )}

              {/* New City Configuration */}
              <div className="space-y-3 text-left">
                <div>
                  <span className="block text-[12px] font-medium text-text-body mb-1.5">
                    {STRINGS.startFlow.sectionLabel}
                  </span>
                  <div className="space-y-1.5">
                    <button
                      type="button"
                      data-testid="start-mode-guided"
                      onClick={() => {
                        playTick();
                        setTitleStartMode('guided');
                      }}
                      aria-pressed={titleStartMode === 'guided'}
                      className={`w-full min-h-[48px] rounded-[6px] border px-3 py-2 text-left transition cursor-pointer ${
                        titleStartMode === 'guided'
                          ? 'border-selection bg-selection/15 text-text-title'
                          : 'border-white/[0.08] bg-panel-nested text-text-body hover:bg-white/[0.06]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[14px] font-semibold text-text-title whitespace-nowrap">
                          {STRINGS.startFlow.guidedTitle}
                        </span>
                        <span className="text-[12px] font-medium text-selection whitespace-nowrap">
                          {STRINGS.startFlow.guidedBadge}
                        </span>
                      </div>
                      <div className="text-[12px] text-text-body mt-0.5 leading-snug">
                        {STRINGS.startFlow.guidedSubtitle}
                      </div>
                    </button>
                    <button
                      type="button"
                      data-testid="start-mode-free"
                      onClick={() => {
                        playTick();
                        setTitleStartMode('free');
                      }}
                      aria-pressed={titleStartMode === 'free'}
                      className={`w-full min-h-[48px] rounded-[6px] border px-3 py-2 text-left transition cursor-pointer ${
                        titleStartMode === 'free'
                          ? 'border-selection bg-selection/15 text-text-title'
                          : 'border-white/[0.08] bg-panel-nested text-text-body hover:bg-white/[0.06]'
                      }`}
                    >
                      <div className="text-[14px] font-semibold text-text-title whitespace-nowrap">
                        {STRINGS.startFlow.freeTitle}
                      </div>
                      <div className="text-[12px] text-text-body mt-0.5 leading-snug">
                        {STRINGS.startFlow.freeSubtitle}
                      </div>
                    </button>
                  </div>
                </div>

                <div>
                  <label htmlFor="title-seed-input" className="block text-[12px] font-medium text-text-body mb-1.5">
                    Valley Seed
                  </label>
                  <div className="flex gap-2">
                    <input
                      id="title-seed-input"
                      type="text"
                      value={titleSeed}
                      onChange={(e) => setTitleSeed(e.target.value)}
                      placeholder="cedar-101"
                      maxLength={40}
                      className="flex-1 min-w-0 h-11 rounded-[6px] border border-white/[0.10] bg-panel-nested px-3 text-[13px] text-text-title placeholder:text-text-muted focus:outline-none focus:border-selection"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        playTick();
                        setTitleSeed(generateRandomSeed());
                      }}
                      title="Random valley seed"
                      aria-label="Random valley seed"
                      className="w-11 h-11 shrink-0 rounded-[6px] border border-white/[0.10] bg-panel-nested text-text-body hover:bg-white/[0.08] flex items-center justify-center transition cursor-pointer"
                    >
                      <DiceIcon className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <div>
                  <span className="block text-[12px] font-medium text-text-body mb-1.5">City Rules</span>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        playTick();
                        setTitleMode('relaxed');
                      }}
                      aria-pressed={titleMode === 'relaxed'}
                      className={`min-h-[46px] rounded-[6px] border px-3 py-2 text-left transition cursor-pointer ${
                        titleMode === 'relaxed'
                          ? 'border-selection bg-selection/15 text-text-title'
                          : 'border-white/[0.08] bg-panel-nested text-text-body hover:bg-white/[0.06]'
                      }`}
                    >
                      <div className="text-[13px] font-semibold whitespace-nowrap">Relaxed</div>
                      <div className="text-[11px] text-text-body">Debt allowed</div>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        playTick();
                        setTitleMode('classic');
                      }}
                      aria-pressed={titleMode === 'classic'}
                      className={`min-h-[46px] rounded-[6px] border px-3 py-2 text-left transition cursor-pointer ${
                        titleMode === 'classic'
                          ? 'border-selection bg-selection/15 text-text-title'
                          : 'border-white/[0.08] bg-panel-nested text-text-body hover:bg-white/[0.06]'
                      }`}
                    >
                      <div className="text-[13px] font-semibold whitespace-nowrap">Classic</div>
                      <div className="text-[11px] text-text-body">Strict budget</div>
                    </button>
                  </div>
                </div>

                <label className="flex items-center justify-between min-h-[44px] rounded-[6px] border border-white/[0.08] bg-panel-nested px-3 py-2 cursor-pointer hover:bg-white/[0.06] transition">
                  <div>
                    <div className="text-[13px] font-semibold text-text-title">Sandbox Mode</div>
                    <div className="text-[11px] text-text-body">Unlimited municipal treasury</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={titleSandbox}
                    onChange={(e) => {
                      playTick();
                      setTitleSandbox(e.target.checked);
                    }}
                    className="w-4 h-4 accent-selection cursor-pointer"
                  />
                </label>
              </div>

              <button
                type="button"
                data-testid="start-city-btn"
                data-start={hasSavedCity ? undefined : 'true'}
                onClick={() => {
                  playTick();
                  const cleanSeed = titleSeed.trim() || generateRandomSeed();
                  onStart(cleanSeed, titleMode, titleSandbox, titleStartMode);
                }}
                className={`w-full min-h-[46px] rounded-[8px] px-5 py-2.5 text-[14px] font-semibold transition cursor-pointer whitespace-nowrap ${
                  hasSavedCity
                    ? 'border border-white/[0.14] bg-panel-nested text-text-title hover:bg-white/[0.10]'
                    : 'bg-selection text-on-selection hover:brightness-110 active:scale-[0.99]'
                }`}
              >
                {hasSavedCity ? 'Start New City' : 'Start Building'}
              </button>
            </div>
          </motion.section>

          <p className="mt-3 md:mt-0 md:fixed md:bottom-4 md:left-10 lg:left-14 px-4 md:px-0 text-center md:text-left text-[12px] font-medium text-white [text-shadow:0_1px_3px_rgba(10,16,26,0.98),0_0_12px_rgba(10,16,26,0.92)]">
            Right-drag to orbit · Shift-drag or WASD to pan · Scroll to zoom
          </p>
        </div>
      </MotionConfig>
    );
  }

  return (
    <MotionConfig reducedMotion={effectiveReducedMotion ? 'always' : 'user'}>
      <div className="absolute inset-0 z-20 pointer-events-none select-none">
        {modelLoading?.strictError && (
          <div
            data-testid="models-strict-banner"
            className="pointer-events-auto fixed top-3 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-[8px] bg-red-600 text-white text-[12px] font-semibold shadow-lg border border-red-400"
          >
            {modelLoading.strictError}
          </div>
        )}
        {modelLoading && (modelLoading.active || modelLoading.errorMessage) && (
          <div
            data-testid="models-loading-banner"
            className="pointer-events-auto fixed bottom-4 right-4 z-40 max-w-[320px] rounded-[8px] bg-panel-base/95 border border-white/[0.12] px-3 py-2 text-[12px] text-text-title shadow-lg flex items-center gap-3"
          >
            <div className="flex-1 min-w-0">
              {modelLoading.active
                ? `Loading 3D models (${modelLoading.loaded}/${modelLoading.total})…`
                : modelLoading.errorMessage}
            </div>
            {modelLoading.errorMessage && onRetryModelLoad && (
              <button
                type="button"
                onClick={onRetryModelLoad}
                className="px-2.5 py-1 rounded-[6px] bg-selection text-on-selection text-[11px] font-semibold cursor-pointer"
              >
                Retry
              </button>
            )}
          </div>
        )}
        {modelDebugEntries && modelDebugEntries.length > 0 && (
          <div
            data-testid="models-debug-overlay"
            className="pointer-events-auto fixed top-4 right-4 z-40 max-w-[520px] max-h-[70vh] overflow-auto rounded-[8px] bg-panel-base/95 border border-white/[0.12] p-3 text-[10px] font-mono text-text-body shadow-xl"
          >
            <div className="font-semibold text-text-title mb-1.5">
              Model Debug ({modelDebugEntries.filter((e) => e.status === 'loaded').length}/{modelDebugEntries.length} loaded)
            </div>
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-white/10 text-text-muted">
                  <th className="py-0.5 pr-2">Model</th>
                  <th className="py-0.5 pr-2">Status</th>
                  <th className="py-0.5 pr-2">Tris</th>
                  <th className="py-0.5">BBox</th>
                </tr>
              </thead>
              <tbody>
                {modelDebugEntries.map((e) => (
                  <tr key={e.id} className="border-b border-white/5">
                    <td className="py-0.5 pr-2 truncate max-w-[180px]">{e.id}</td>
                    <td className={`py-0.5 pr-2 ${e.status === 'loaded' ? 'text-positive' : 'text-negative'}`}>
                      {e.status}{e.httpStatus ? ` (${e.httpStatus})` : ''}
                    </td>
                    <td className="py-0.5 pr-2 tabular-nums">{e.triangles}</td>
                    <td className="py-0.5 tabular-nums">
                      {e.bboxSize ? e.bboxSize.join('×') : e.error ?? '-'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <input
          ref={fileInputRef}
          type="file"
          accept=".json,application/json"
          onChange={handleFileChange}
          className="hidden"
          aria-label="Import city JSON file"
        />

        {/* FLOATING WORLD CALLOUT BUBBLES (No power / No water / Abandoned) */}
        <div className="absolute inset-0 pointer-events-none z-10 overflow-hidden">
          {worldCallouts.map((c) => {
            const borderCls =
              c.kind === 'power'
                ? 'border-warning/70'
                : c.kind === 'water'
                  ? 'border-selection/70'
                  : 'border-negative/70';
            const dotCls =
              c.kind === 'power' ? 'bg-warning' : c.kind === 'water' ? 'bg-selection' : 'bg-negative';
            return (
              <div
                key={c.id}
                style={{ left: c.x, top: c.y, transform: 'translate(-50%, -100%)' }}
                className="absolute flex flex-col items-center"
              >
                <div
                  className={`px-2 py-1 rounded-full bg-panel-base/90 border ${borderCls} shadow-[0_8px_20px_rgba(10,16,26,0.45)] flex items-center gap-1`}
                >
                  {c.kind === 'power' ? (
                    <PowerBoltIcon className="w-3.5 h-3.5 text-warning" />
                  ) : c.kind === 'water' ? (
                    <WaterDropIcon className="w-3.5 h-3.5 text-selection" />
                  ) : (
                    <span className="w-2 h-2 rounded-full bg-negative" />
                  )}
                  <span className="text-[11px] font-medium text-text-title whitespace-nowrap">{c.label}</span>
                </div>
                <div className={`w-0.5 h-2.5 opacity-70 ${dotCls}`} />
                <div className={`w-2 h-2 rounded-full ${dotCls}`} />
              </div>
            );
          })}
        </div>

        {/* CURSOR MEASUREMENT PILL */}
        {livePreviewCount > 0 && cursorPillStyle && (
          <div
            data-testid="cursor-cost-pill"
            style={{ left: cursorPillStyle.left, top: cursorPillStyle.top }}
            className={`fixed z-30 pointer-events-none px-3 py-1 rounded-[6px] bg-panel-base/95 shadow-[0_8px_24px_rgba(10,16,26,0.5)] border ${
              livePreviewValid ? 'border-selection/70 text-text-title' : 'border-negative/70 text-negative'
            }`}
          >
            <span className="text-[12px] font-semibold tabular-nums whitespace-nowrap">{previewPillLabel}</span>
          </div>
        )}

        {/* ================== DESKTOP HUD (>=768px) ================== */}
        <div className="hidden md:block">
          {/* TOP LEFT: Vertical R/C/I Bars OR Info View Menu */}
          {!hudMinimized && (!infoViewActive ? (
            <aside className="pointer-events-auto absolute top-4 left-4 z-20 flex flex-col gap-2">
              <div
                aria-label="Zone demand"
                className="px-2.5 py-1.5 rounded-[8px] bg-panel-base/90 border border-white/[0.08] shadow-[0_8px_24px_rgba(10,16,26,0.42)] flex items-end gap-2.5"
              >
                {demandValues.map((bar) => (
                  <div key={bar.key} className="flex flex-col items-center gap-1">
                    <div className="w-3 h-14 rounded-[4px] bg-panel-nested border border-white/[0.08] flex items-end p-0.5">
                      <div
                        className={`w-full rounded-[2px] transition-all duration-200 ${bar.barBg}`}
                        style={{ height: `${bar.barPct}%` }}
                      />
                    </div>
                    <span className={`text-[10px] font-medium leading-none ${bar.textCls}`}>{bar.key}</span>
                    <span className="text-[11px] font-semibold text-text-body tabular-nums leading-none">
                      {bar.pctDisplay}
                    </span>
                  </div>
                ))}
              </div>

              {devStats && (
                <div
                  data-testid="dev-overlay"
                  className="max-w-[300px] rounded-[8px] bg-panel-base/95 border border-white/[0.08] px-2.5 py-2 text-[10px] font-mono text-selection space-y-0.5 shadow-[0_8px_24px_rgba(10,16,26,0.42)]"
                >
                  <div>FPS {devStats.fps} ({devStats.frameMs}ms) · {devStats.qualityLabel}</div>
                  <div>Draws {devStats.drawCalls} · Tris {devStats.triangles.toLocaleString()}</div>
                  <div>Veh {devStats.activeVehicles} · Ship {trafficStats.activeShips} · Ped {devStats.activePedestrians}</div>
                  <div>Tex {devStats.textureCount} ({devStats.textureMb}MB) · Geo {devStats.memGeometries} · B {buildingCount} R {roadCount} Z {zonedCount}</div>
                  {devStats.simulatedCitizens !== undefined && (
                    <div>Cit {devStats.simulatedCitizens} sim / {devStats.aggregatedCitizens ?? 0} agg</div>
                  )}
                  {devStats.tickProfiler && (
                    <div>
                      Tick {devStats.tickProfiler.totalTickMs.toFixed(2)}ms (F {devStats.tickProfiler.fieldsMs.toFixed(2)} · T {devStats.tickProfiler.trafficMoveMs.toFixed(2)} · R {devStats.tickProfiler.routingMs.toFixed(2)} · E {devStats.tickProfiler.entitiesMs.toFixed(2)})
                    </div>
                  )}
                </div>
              )}
            </aside>
          ) : (
            <aside
              aria-label="Info view overlays"
              className="pointer-events-auto absolute top-4 left-4 z-20 w-52 rounded-[8px] bg-panel-base/90 border border-white/[0.08] shadow-[0_8px_24px_rgba(10,16,26,0.42)] overflow-hidden"
            >
              <header className="px-3 py-2 bg-panel-header border-b border-white/[0.08] flex items-center justify-between">
                <h2 className="text-[13px] font-semibold text-text-title">Info views</h2>
              </header>
              <nav className="p-2 flex flex-col gap-1 max-h-[calc(100vh-180px)] overflow-y-auto">
                {INFO_VIEW_ITEMS.map((item) => {
                  const active = overlayMode === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      data-testid={`overlay-btn-${item.id}`}
                      aria-pressed={active}
                      onClick={() => {
                        playTick();
                        onSelectOverlayMode(item.id);
                      }}
                      className={`w-full px-3 py-1.5 rounded-[6px] flex items-center gap-2 text-left transition cursor-pointer ${
                        active
                          ? 'bg-selection/20 border border-selection text-text-title shadow-[0_0_10px_rgba(79,157,255,0.3)]'
                          : 'border border-transparent hover:bg-white/[0.06] text-text-body'
                      }`}
                    >
                      <OverlayMenuIcon mode={item.id} className="w-4 h-4 shrink-0" />
                      <span className="text-[12px] font-medium">{item.label}</span>
                    </button>
                  );
                })}
              </nav>
            </aside>
          ))}

          {/* TOP CENTER: Exit info view pill (when Info View active) OR Milestone/Notice Banner */}
          <div
            className={`absolute z-20 flex flex-col items-center gap-2 pointer-events-none ${
              infoViewActive
                ? 'top-4 left-[236px] xl:left-[38%] xl:-translate-x-1/2'
                : 'top-[68px] left-1/2 -translate-x-1/2 max-w-[min(92vw,480px)]'
            }`}
          >
            {infoViewActive && (
              <button
                type="button"
                data-testid="exit-info-view-btn"
                onClick={() => {
                  playTick();
                  setInfoViewMenuOpen(false);
                  onExitInfoView();
                }}
                className="pointer-events-auto inline-flex items-center gap-2 px-4 py-2 rounded-full bg-panel-base/95 border border-selection/70 text-text-title shadow-[0_8px_24px_rgba(10,16,26,0.5)] hover:bg-panel-header cursor-pointer transition"
              >
                <CloseIcon className="w-4 h-4 text-selection" />
                <span className="text-[12px] font-medium">Exit info view</span>
              </button>
            )}

            <AnimatePresence>
              {milestoneBanner && (
                <motion.div
                  initial={{ opacity: 0, y: -10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -10 }}
                  role="status"
                  className="pointer-events-auto flex items-center gap-3 rounded-[8px] bg-panel-base/95 border border-selection/70 px-3.5 py-2 shadow-[0_8px_24px_rgba(10,16,26,0.5)] max-w-md"
                >
                  {assetFiles[getMilestoneBannerFileId(milestoneBanner.id)] && (
                    <img
                      src={assetFiles[getMilestoneBannerFileId(milestoneBanner.id)]}
                      alt={milestoneBanner.name}
                      className="w-16 h-9 rounded-[4px] object-cover shrink-0 border border-white/10"
                    />
                  )}
                  <div className="min-w-0">
                    <div className="text-[12px] font-semibold text-selection">
                      Milestone: {milestoneBanner.name}
                    </div>
                    <div className="text-[11px] text-text-body truncate">{milestoneBanner.unlockSummary}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      playTick();
                      onDismissMilestoneBanner();
                    }}
                    aria-label="Dismiss milestone banner"
                    className="w-7 h-7 rounded-[4px] bg-panel-nested hover:bg-white/10 text-text-body flex items-center justify-center cursor-pointer shrink-0"
                  >
                    <CloseIcon className="w-3.5 h-3.5" />
                  </button>
                </motion.div>
              )}
            </AnimatePresence>

            <AnimatePresence>
              {noticeMessage && (
                <motion.div
                  initial={{ opacity: 0, y: -6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  role="status"
                  data-testid="hud-notice"
                  className="rounded-[6px] bg-panel-base/95 border border-white/[0.08] px-3.5 py-1.5 text-[12px] font-medium text-text-title text-center shadow-[0_8px_24px_rgba(10,16,26,0.45)]"
                >
                  {noticeMessage}
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* TOP RIGHT: Single-Row Stat Cluster + Town Talk / Legend Card */}
          <div className="pointer-events-auto absolute top-4 right-4 z-20 flex flex-col items-end gap-2">
            <header className="flex items-center gap-2">
              {/* Treasury */}
              <button
                type="button"
                onClick={() => {
                  playTick();
                  setEconomyOpen(true);
                }}
                data-testid="hud-treasury"
                title="Open Economy & Budget"
                className="h-10 px-3 rounded-[8px] bg-panel-base/90 border border-white/[0.08] shadow-[0_8px_24px_rgba(10,16,26,0.42)] flex items-center gap-2 hover:bg-panel-header cursor-pointer transition"
              >
                <span className={`text-[16px] font-semibold tabular-nums ${treasury < 0 && !sandbox ? 'text-negative' : 'text-text-title'}`}>
                  {sandbox ? 'Sandbox ∞' : <AnimatedCounter value={treasury} prefix="$" reducedMotion={effectiveReducedMotion} />}
                </span>
                <span className={`text-[12px] font-semibold tabular-nums ${netCashflow >= 0 ? 'text-positive' : 'text-negative'}`}>
                  {netCashflow >= 0 ? `+$${netCashflow.toLocaleString()}` : `-$${Math.abs(netCashflow).toLocaleString()}`}
                </span>
              </button>

              {/* Date + Day/Night */}
              <button
                type="button"
                data-testid="toggle-day-night-btn"
                onClick={() => {
                  playTick();
                  onToggleDayNight();
                }}
                title="Toggle Day / Night"
                className="h-10 px-3 rounded-[8px] bg-panel-base/90 border border-white/[0.08] shadow-[0_8px_24px_rgba(10,16,26,0.42)] flex items-center gap-2 hover:bg-panel-header cursor-pointer transition"
              >
                <svg className="w-4 h-4 text-warning" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <circle cx="9" cy="9" r="3.5" />
                  <path d="M9 3v1M9 14v1M3 9h1M14 9h1" />
                  <path d="M18.5 14.5a4 4 0 0 1-4.5 4.5 4 4 0 0 0 4.5-4.5z" className={nightFactor > 0.4 ? 'text-selection' : 'text-text-body'} stroke="currentColor" />
                </svg>
                <span data-testid="hud-date" className="text-[12px] font-medium text-text-body tabular-nums whitespace-nowrap">
                  {dateText}
                </span>
              </button>

              {/* Speed Control */}
              <div className="h-10 px-1 rounded-[8px] bg-panel-base/90 border border-white/[0.08] shadow-[0_8px_24px_rgba(10,16,26,0.42)] flex items-center gap-1">
                {(
                  [
                    { speed: 0 as SimSpeed, label: 'Pause' },
                    { speed: 1 as SimSpeed, label: 'Play' },
                    { speed: 2 as SimSpeed, label: 'Fast' },
                    { speed: 3 as SimSpeed, label: 'Faster' },
                  ]
                ).map((btn) => {
                  const active = simSpeed === btn.speed;
                  return (
                    <button
                      key={btn.speed}
                      type="button"
                      data-testid={`speed-btn-${btn.speed}`}
                      aria-label={btn.label}
                      aria-pressed={active}
                      onClick={() => {
                        playTick();
                        onSetSimSpeed(btn.speed);
                      }}
                      className={`w-7 h-7 rounded-[4px] inline-flex items-center justify-center cursor-pointer transition ${
                        active
                          ? 'bg-selection/20 border border-selection text-selection shadow-[0_0_8px_rgba(79,157,255,0.35)]'
                          : 'text-text-body hover:bg-white/10'
                      }`}
                    >
                      {btn.speed === 0 && (
                        <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <rect x="6" y="5" width="4" height="14" rx="1" />
                          <rect x="14" y="5" width="4" height="14" rx="1" />
                        </svg>
                      )}
                      {btn.speed === 1 && (
                        <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <polygon points="7,5 19,12 7,19" />
                        </svg>
                      )}
                      {btn.speed === 2 && (
                        <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <polygon points="4,6 12,12 4,18" />
                          <polygon points="12,6 20,12 12,18" />
                        </svg>
                      )}
                      {btn.speed === 3 && (
                        <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <polygon points="3,6 9,12 3,18" />
                          <polygon points="9,6 15,12 9,18" />
                          <polygon points="15,6 21,12 15,18" />
                        </svg>
                      )}
                    </button>
                  );
                })}
              </div>

              {/* Population */}
              <button
                type="button"
                onClick={() => {
                  playTick();
                  setStatsOpen(true);
                }}
                data-testid="hud-population"
                title="City Stats & Progression"
                className="h-10 px-3 rounded-[8px] bg-panel-base/90 border border-white/[0.08] shadow-[0_8px_24px_rgba(10,16,26,0.42)] flex items-center gap-1.5 hover:bg-panel-header cursor-pointer transition"
              >
                <svg className="w-4 h-4 text-text-body" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <circle cx="9" cy="8" r="3" />
                  <path d="M3 19c0-3 2.5-5 6-5s6 2 6 5" />
                  <path d="M16 11a2.5 2.5 0 1 0 0-5" />
                  <path d="M21 19c0-2.2-1.5-3.8-3.5-4.4" />
                </svg>
                <span className="text-[16px] font-semibold text-text-title tabular-nums">
                  <AnimatedCounter value={population} reducedMotion={effectiveReducedMotion} />
                </span>
                <TrendArrowIcon trend={populationTrend} className="w-3.5 h-3.5" />
              </button>

              {/* Happiness */}
              <button
                type="button"
                onClick={() => {
                  playTick();
                  setStatsOpen(true);
                }}
                data-testid="hud-happiness"
                title="City Happiness & Milestones"
                className="h-10 px-3 rounded-[8px] bg-panel-base/90 border border-white/[0.08] shadow-[0_8px_24px_rgba(10,16,26,0.42)] flex items-center gap-1.5 hover:bg-panel-header cursor-pointer transition"
              >
                <HappinessFaceIcon score={metrics.happiness} className="w-4 h-4" />
                <span className="text-[16px] font-semibold text-text-title tabular-nums">{metrics.happiness}%</span>
              </button>

              {/* Minimize / Restore HUD */}
              <button
                type="button"
                onClick={() => {
                  playTick();
                  setHudMinimized((m) => !m);
                }}
                aria-label={hudMinimized ? 'Expand HUD' : 'Minimize HUD'}
                data-testid="toggle-minimize-hud-btn"
                title={hudMinimized ? 'Show Quick Pad & HUD' : 'Minimize HUD for wide view'}
                className={`h-10 w-10 rounded-[8px] border shadow-[0_8px_24px_rgba(10,16,26,0.42)] inline-flex items-center justify-center cursor-pointer transition ${
                  hudMinimized
                    ? 'bg-selection/20 border-selection text-selection'
                    : 'bg-panel-base/90 border-white/[0.08] text-text-body hover:text-text-title hover:bg-panel-header'
                }`}
              >
                <MinimizeHudIcon minimized={hudMinimized} className="w-4 h-4" />
              </button>

              {/* Settings Gear */}
              <button
                type="button"
                onClick={() => {
                  playTick();
                  setSettingsOpen(true);
                }}
                aria-label="Settings and Map"
                data-testid="open-settings-btn"
                title="Settings, Map & Save"
                className="h-10 w-10 rounded-[8px] bg-panel-base/90 border border-white/[0.08] shadow-[0_8px_24px_rgba(10,16,26,0.42)] inline-flex items-center justify-center text-text-body hover:text-text-title hover:bg-panel-header cursor-pointer transition"
              >
                <SettingsIcon className="w-4 h-4" />
              </button>
            </header>

            {/* Legend Card (Info View) OR Compact Collapsible Town Talk Card */}
            {!hudMinimized && (infoViewActive ? (
              <article className="w-72 rounded-[8px] bg-panel-base/90 border border-white/[0.08] shadow-[0_8px_24px_rgba(10,16,26,0.42)] overflow-hidden">
                <header className="px-3 py-2 bg-panel-header border-b border-white/[0.08] flex items-center justify-between">
                  <h3 className="text-[13px] font-semibold text-text-title">{legendData.title}</h3>
                  <span className={`text-[12px] font-semibold tabular-nums ${legendData.statColor}`}>
                    {legendData.statText}
                  </span>
                </header>
                <div className="p-3 flex flex-col gap-2">
                  <div className="flex flex-col gap-1">
                    <div className={`h-2.5 w-full rounded-full bg-gradient-to-r ${legendData.gradientClass}`} />
                    <div className="flex justify-between text-[11px] font-medium">
                      <span className="text-text-body">{legendData.lowLabel}</span>
                      <span className="text-text-title">{legendData.highLabel}</span>
                    </div>
                  </div>
                  {legendData.alertText && (
                    <div className="p-2 rounded-[6px] bg-panel-nested border border-negative/40 flex items-center gap-2">
                      <PowerBoltIcon className="w-4 h-4 text-negative shrink-0" />
                      <span className="text-[12px] text-text-title leading-snug">{legendData.alertText}</span>
                    </div>
                  )}
                </div>
              </article>
            ) : (
              <article
                data-testid="town-talk-card"
                className={`${townTalkOpen ? 'w-72' : 'w-auto'} rounded-[8px] bg-panel-base/90 border border-white/[0.08] shadow-[0_8px_24px_rgba(10,16,26,0.42)] overflow-hidden`}
              >
                <header className="px-2.5 py-1.5 bg-panel-header border-b border-white/[0.08] flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      playTick();
                      setTownTalkOpen((v) => !v);
                    }}
                    className="flex items-center gap-1.5 text-left cursor-pointer"
                  >
                    <svg className="w-3.5 h-3.5 text-selection shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M4 6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H9l-5 3V6z" />
                      <path d="M8 9h8M8 12h5" />
                    </svg>
                    <h3 className="text-[12px] font-semibold text-text-title whitespace-nowrap">
                      Town talk {!townTalkOpen && advisorTips.length > 0 ? `(${advisorTips.length})` : ''}
                    </h3>
                  </button>
                  <button
                    type="button"
                    aria-label={townTalkOpen ? 'Collapse Town talk' : 'Expand Town talk'}
                    aria-expanded={townTalkOpen}
                    onClick={() => {
                      playTick();
                      setTownTalkOpen((v) => !v);
                    }}
                    className="w-5 h-5 rounded-[4px] text-text-muted hover:text-text-title hover:bg-white/10 inline-flex items-center justify-center cursor-pointer"
                  >
                    <svg
                      className={`w-3.5 h-3.5 transition-transform ${townTalkOpen ? '' : 'rotate-180'}`}
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M18 15l-6-6-6 6" />
                    </svg>
                  </button>
                </header>
                {townTalkOpen && (
                  <div className="p-2 flex flex-col gap-1.5 max-h-44 overflow-y-auto">
                    {townTalkItems.map((item) => (
                      <div
                        key={item.id}
                        className="p-2 rounded-[6px] bg-panel-nested border border-white/[0.06] flex items-start gap-2"
                      >
                        <div
                          className={`w-6 h-6 rounded-full flex-shrink-0 flex items-center justify-center border ${
                            item.tone === 'positive'
                              ? 'bg-positive/20 border-positive/50 text-text-title'
                              : item.tone === 'warning'
                                ? 'bg-warning/20 border-warning/50 text-warning'
                                : 'bg-selection/20 border-selection/50 text-text-title'
                          }`}
                        >
                          <span className="text-[10px] font-medium">{item.initials}</span>
                        </div>
                        <p className="text-[11.5px] leading-snug text-text-body">{item.text}</p>
                      </div>
                    ))}
                  </div>
                )}
              </article>
            ))}

            {/* Interactive Structure Pop-up */}
            <AnimatePresence>
              {inspectedInfo && (
                <EntityPopupCard
                  info={inspectedInfo}
                  assetFiles={assetFiles}
                  onClose={onClearInspected}
                  onToggleFacilityEnabled={onToggleFacilityEnabled}
                  onFocusCell={onFocusMinimapCell}
                  onBulldoze={onBulldozeInspected}
                  playTick={playTick}
                />
              )}
            </AnimatePresence>
          </div>

          {/* BOTTOM LEFT: Info views + Economy Round Buttons */}
          {!hudMinimized && (
            <div className="pointer-events-auto absolute bottom-3 left-3 z-20 flex items-center gap-3">
              <div className="flex flex-col items-center gap-1">
                <button
                  type="button"
                  aria-label="Info views"
                  aria-pressed={infoViewActive}
                  onClick={() => {
                    playTick();
                    if (infoViewActive) {
                      setInfoViewMenuOpen(false);
                      onExitInfoView();
                    } else {
                      setInfoViewMenuOpen(true);
                      onEnterInfoView('power');
                    }
                  }}
                  className={`w-10 h-10 rounded-full inline-flex items-center justify-center shadow-[0_8px_24px_rgba(10,16,26,0.42)] cursor-pointer transition ${
                    infoViewActive
                      ? 'bg-selection/20 border border-selection text-selection shadow-[0_0_12px_rgba(79,157,255,0.35)]'
                      : 'bg-panel-base/90 border border-white/[0.08] text-text-title hover:bg-panel-header'
                  }`}
                >
                  <InfoIcon className="w-4 h-4" />
                </button>
                <span
                  className={`text-[10px] font-medium text-text-title bg-panel-base/90 px-1.5 py-0.5 rounded-[4px] border ${
                    infoViewActive ? 'border-selection/60' : 'border-white/[0.08]'
                  }`}
                >
                  Views
                </span>
              </div>

              <div className="flex flex-col items-center gap-1">
                <button
                  type="button"
                  aria-label="Economy"
                  aria-pressed={economyOpen}
                  onClick={() => {
                    playTick();
                    setEconomyOpen(true);
                  }}
                  className={`w-10 h-10 rounded-full inline-flex items-center justify-center shadow-[0_8px_24px_rgba(10,16,26,0.42)] cursor-pointer transition ${
                    economyOpen
                      ? 'bg-selection/20 border border-selection text-selection'
                      : 'bg-panel-base/90 border border-white/[0.08] text-text-title hover:bg-panel-header'
                  }`}
                >
                  <EconomyIcon className="w-4 h-4" />
                </button>
                <span className="text-[10px] font-medium text-text-title bg-panel-base/90 px-1.5 py-0.5 rounded-[4px] border border-white/[0.08]">
                  Economy
                </span>
              </div>
            </div>
          )}

          {/* BOTTOM CENTER: Compact Quick Pad + Contextual Drawer */}
          {!hudMinimized && !infoViewActive && (
            <>
              {/* Hover Tooltip over Facility Card */}
              <AnimatePresence>
                {drawerOpen && hoveredFacility && isFacilityDockCategory(category) && (
                  <motion.div
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 6 }}
                    transition={{ duration: 0.12 }}
                    role="tooltip"
                    className="pointer-events-none absolute bottom-[272px] left-1/2 -translate-x-1/2 z-30 w-72 rounded-[8px] bg-panel-base/95 border border-selection/70 shadow-[0_12px_32px_rgba(10,16,26,0.65)] overflow-hidden"
                  >
                    {(() => {
                      const meta = FACILITY_CATEGORY_META[hoveredFacility.uiCategory];
                      const capInfo = getFacilityCapacityInfo(hoveredFacility);
                      return (
                        <>
                          <div className="px-3 py-2 bg-panel-header border-b border-white/[0.08] flex items-center justify-between">
                            <span className="text-[13px] font-semibold text-text-title">{hoveredFacility.label}</span>
                            <div className="flex items-center gap-1.5">
                              <span className={`w-2 h-2 rounded-full ${meta.dotClass}`} />
                              <span className="text-[11px] font-medium text-text-body">
                                {TOOLBAR_CATEGORIES.find((c) => c.id === hoveredFacility.uiCategory)?.label}
                              </span>
                            </div>
                          </div>
                          <div className="p-3 flex flex-col gap-2">
                            <div className="flex items-center gap-3">
                              <svg className="w-14 h-14 flex-shrink-0 rounded-[4px] bg-panel-nested p-1" viewBox="0 0 48 48" fill="none" aria-hidden="true">
                                <circle cx="24" cy="24" r="19" fill={meta.hex} fillOpacity="0.16" stroke={meta.hex} strokeWidth="1.5" strokeDasharray="3 2" />
                                <circle cx="24" cy="24" r="10" fill={meta.hex} fillOpacity="0.28" />
                                <rect x="20" y="20" width="8" height="8" rx="1.5" fill="#FFFFFF" />
                              </svg>
                              <div className="flex flex-col gap-1 flex-1 text-[12px]">
                                <div className="flex justify-between">
                                  <span className="text-text-muted">{capInfo.metricLabel}</span>
                                  <span className="font-semibold text-text-title tabular-nums">{capInfo.metricVal}</span>
                                </div>
                                <div className="flex justify-between">
                                  <span className="text-text-muted">Upkeep</span>
                                  <span className="font-semibold text-text-title tabular-nums">${hoveredFacility.upkeep}/mo</span>
                                </div>
                                <div className="flex justify-between">
                                  <span className="text-text-muted">Radius</span>
                                  <span className="font-semibold text-text-title tabular-nums">
                                    {hoveredFacility.serviceRadius > 0 ? `${hoveredFacility.serviceRadius} cells` : 'Citywide'}
                                  </span>
                                </div>
                              </div>
                            </div>
                            <div className="px-2 py-1 rounded-[4px] bg-panel-nested border border-white/[0.06] text-center">
                              <span className="text-[12px] font-medium text-positive tabular-nums">{capInfo.footerText}</span>
                            </div>
                          </div>
                        </>
                      );
                    })()}
                  </motion.div>
                )}
              </AnimatePresence>

              {/* Contextual Drawer above Quick Pad */}
              <AnimatePresence>
                {drawerOpen && category !== 'bulldoze' && category !== 'select' && (
                  <motion.section
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 10 }}
                    transition={{ duration: 0.16 }}
                    aria-label="Tool drawer"
                    className={`pointer-events-auto absolute bottom-[84px] left-1/2 -translate-x-1/2 z-20 rounded-[8px] bg-panel-base/90 border border-white/[0.08] shadow-[0_8px_24px_rgba(10,16,26,0.42)] overflow-hidden ${
                      category === 'roads' ? 'w-[min(860px,calc(100vw-240px))]' : category === 'sea_lanes' ? 'w-[min(460px,calc(100vw-280px))]' : 'w-[min(740px,calc(100vw-280px))]'
                    }`}
                  >
                    {/* SEA LANES DRAWER */}
                    {category === 'sea_lanes' && (
                      <>
                        <header className="px-4 py-2 bg-panel-header border-b border-white/[0.08] flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <SeaLanesIcon className="w-4 h-4 text-cat-sea" />
                            <h2 className="text-[13px] font-semibold text-text-title">Maritime Sea Lanes</h2>
                          </div>
                          <span className="text-[11px] font-semibold text-cat-sea tabular-nums">${COST_SEA_LANE}/cell</span>
                        </header>
                        <div className="p-3 flex items-center justify-between gap-3 text-[12px] text-text-body">
                          <span>Drag across open ocean or deep river cells to chart shipping lanes for Cargo Harbors and Cruise Ports.</span>
                          <span className="text-[11px] font-medium text-text-title shrink-0 tabular-nums">
                            {trafficStats.activeShips} ships active
                          </span>
                        </div>
                      </>
                    )}

                    {/* ROADS DRAWER */}
                    {category === 'roads' && (
                      <>
                        <header className="px-4 py-2 bg-panel-header border-b border-white/[0.08] flex items-center justify-between gap-2 flex-wrap">
                          <h2 className="text-[13px] font-semibold text-text-title">Road network</h2>
                          <div className="flex items-center gap-2">
                            <div className="p-0.5 rounded-[6px] bg-panel-nested border border-white/[0.08] flex items-center gap-0.5">
                              <button
                                type="button"
                                aria-pressed={roadPathMode === 'straight'}
                                onClick={() => {
                                  playTick();
                                  onSelectRoadPathMode('straight');
                                }}
                                className={`px-2 py-1 rounded-[4px] flex items-center gap-1 text-[11px] font-medium cursor-pointer transition ${
                                  roadPathMode === 'straight'
                                    ? 'bg-selection text-on-selection'
                                    : 'text-text-muted hover:text-text-title'
                                }`}
                              >
                                <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                                  <path d="M4 18L20 6" />
                                </svg>
                                <span>Straight</span>
                              </button>
                              <button
                                type="button"
                                aria-pressed={roadPathMode === 'l_shaped'}
                                onClick={() => {
                                  playTick();
                                  onSelectRoadPathMode('l_shaped');
                                }}
                                className={`px-2 py-1 rounded-[4px] flex items-center gap-1 text-[11px] font-medium cursor-pointer transition ${
                                  roadPathMode === 'l_shaped'
                                    ? 'bg-selection text-on-selection'
                                    : 'text-text-muted hover:text-text-title'
                                }`}
                              >
                                <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                  <path d="M5 18V7h14" />
                                </svg>
                                <span>L-shaped</span>
                              </button>
                            </div>
                            <button
                              type="button"
                              aria-pressed={roadUpgradeMode}
                              onClick={() => {
                                playTick();
                                onToggleRoadUpgradeMode();
                              }}
                              className={`px-3 py-1 rounded-[6px] border flex items-center gap-1 text-[11px] font-medium cursor-pointer transition ${
                                roadUpgradeMode
                                  ? 'bg-selection/20 border-selection text-text-title'
                                  : 'bg-panel-nested border-white/[0.08] text-text-body hover:text-text-title'
                              }`}
                            >
                              <svg className="w-3.5 h-3.5 text-selection" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M12 19V5M6 11l6-6 6 6" />
                              </svg>
                              <span>Upgrade</span>
                            </button>
                          </div>
                        </header>
                        <div className="p-2.5 grid grid-cols-5 gap-2">
                          {ROAD_OPTIONS.map((opt) => {
                            const active = roadMode === opt.id;
                            const unlocked = isMilestoneUnlocked(unlockedMilestones, opt.milestone);
                            return (
                              <button
                                key={opt.id}
                                type="button"
                                onClick={() => {
                                  playTick();
                                  onSelectRoadMode(opt.id);
                                }}
                                aria-pressed={active}
                                title={unlocked ? `${opt.specLeft} · ${opt.specRight}` : `Unlocks at ${getMilestoneRequirementLabel(opt.milestone, starter)}`}
                                className={`p-2.5 rounded-[6px] bg-panel-nested border text-left flex flex-col gap-2 cursor-pointer transition ${
                                  !unlocked
                                    ? 'border-white/[0.06] opacity-65 hover:opacity-85'
                                    : active
                                      ? 'border-selection shadow-[0_0_12px_rgba(79,157,255,0.3)]'
                                      : 'border-white/[0.08] hover:bg-white/[0.06]'
                                }`}
                              >
                                <div className="flex items-center justify-between gap-1">
                                  <h3 className="text-[13px] font-semibold text-text-title">{opt.label}</h3>
                                  <span className={`text-[12px] font-semibold tabular-nums ${active ? 'text-on-selection-tint' : 'text-text-title'}`}>
                                    ${opt.cost}/cell
                                  </span>
                                </div>
                                <RoadCrossSectionSvg mode={opt.id} />
                                <div className={`flex items-center justify-between gap-1 text-[10.5px] ${active ? 'text-text-body' : 'text-text-muted'}`}>
                                  <span className="truncate">{unlocked ? opt.specLeft : `Req: ${getMilestoneRequirementLabel(opt.milestone, starter)}`}</span>
                                  <span className="font-semibold tabular-nums shrink-0">{opt.specRight}</span>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </>
                    )}

                    {/* ZONES DRAWER */}
                    {category === 'zones' && (
                      <>
                        <header className="px-4 py-2 bg-panel-header border-b border-white/[0.08] flex items-center justify-between gap-2 flex-wrap">
                          <h2 className="text-[13px] font-semibold text-text-title">District zoning</h2>
                          <div className="flex items-center gap-3">
                            <div className="p-0.5 rounded-[6px] bg-panel-nested border border-white/[0.08] flex items-center gap-0.5">
                              <button
                                type="button"
                                aria-pressed={zonePaintMode === 'brush'}
                                onClick={() => {
                                  playTick();
                                  onSelectZonePaintMode('brush');
                                }}
                                className={`px-2 py-1 rounded-[4px] flex items-center gap-1 text-[11px] font-medium cursor-pointer ${
                                  zonePaintMode === 'brush'
                                    ? 'bg-selection text-on-selection'
                                    : 'text-text-muted hover:text-text-title'
                                }`}
                              >
                                <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                  <circle cx="12" cy="12" r="5" />
                                </svg>
                                <span>Brush</span>
                              </button>
                              <button
                                type="button"
                                aria-pressed={zonePaintMode === 'rectangle'}
                                onClick={() => {
                                  playTick();
                                  onSelectZonePaintMode('rectangle');
                                }}
                                className={`px-2 py-1 rounded-[4px] flex items-center gap-1 text-[11px] font-medium cursor-pointer ${
                                  zonePaintMode === 'rectangle'
                                    ? 'bg-selection text-on-selection'
                                    : 'text-text-muted hover:text-text-title'
                                }`}
                              >
                                <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                  <rect x="4" y="6" width="16" height="12" rx="1" />
                                </svg>
                                <span>Rectangle</span>
                              </button>
                            </div>
                            {zonePaintMode === 'brush' && (
                              <div className="flex items-center gap-2">
                                <label htmlFor="desktop-brush-size" className="text-[11px] font-medium text-text-body">
                                  Size
                                </label>
                                <input
                                  id="desktop-brush-size"
                                  type="range"
                                  min={1}
                                  max={3}
                                  step={1}
                                  value={brushSize}
                                  onChange={(e) => onSelectBrushSize(Number(e.target.value))}
                                  className="w-20 city-slider cursor-pointer"
                                />
                                <span className="text-[12px] font-semibold text-text-title tabular-nums w-7">
                                  {brushSize === 1 ? '1x1' : brushSize === 2 ? '3x3' : '5x5'}
                                </span>
                              </div>
                            )}
                            <button
                              type="button"
                              aria-pressed={zoneType === 'none'}
                              onClick={() => {
                                playTick();
                                onSelectZoneType('none');
                              }}
                              className={`px-3 py-1 rounded-[6px] border text-[11px] font-medium cursor-pointer transition ${
                                zoneType === 'none'
                                  ? 'bg-negative/20 border-negative text-negative'
                                  : 'bg-panel-nested border-negative/40 text-negative hover:bg-negative/15'
                              }`}
                            >
                              Dezone
                            </button>
                          </div>
                        </header>
                        <div className="p-3 grid grid-cols-3 gap-3">
                          {(
                            [
                              { fam: 'res' as const, badge: 'R', label: 'Residential', badgeCls: 'bg-zone-r text-on-zone-r', activeCls: 'bg-zone-r/20 border-zone-r text-text-title' },
                              { fam: 'com' as const, badge: 'C', label: 'Commercial', badgeCls: 'bg-zone-c text-on-zone-c', activeCls: 'bg-zone-c/20 border-zone-c text-text-title' },
                              { fam: 'ind' as const, badge: 'I', label: 'Industrial', badgeCls: 'bg-zone-i text-on-zone-i', activeCls: 'bg-zone-i/20 border-zone-i text-text-title' },
                            ]
                          ).map((item) => {
                            const selected = zoneFamily === item.fam;
                            return (
                              <div
                                key={item.fam}
                                data-testid={`zone-fam-${item.fam}`}
                                className={`p-3 rounded-[6px] bg-panel-nested border flex flex-col gap-2 ${
                                  selected
                                    ? 'border-selection shadow-[0_0_12px_rgba(79,157,255,0.3)]'
                                    : 'border-white/[0.08]'
                                }`}
                              >
                                <div className="flex items-center gap-2">
                                  <span className={`w-7 h-7 rounded-[4px] font-semibold text-[12px] inline-flex items-center justify-center ${item.badgeCls}`}>
                                    {item.badge}
                                  </span>
                                  <span className="text-[13px] font-semibold text-text-title">{item.label}</span>
                                </div>
                                <div className="grid grid-cols-2 gap-1.5">
                                  <button
                                    type="button"
                                    data-testid={`zone-${item.fam}-low`}
                                    aria-pressed={selected && zoneDensity === 'low'}
                                    onClick={() => {
                                      playTick();
                                      handleZoneFamilyDensity(item.fam, 'low');
                                    }}
                                    className={`py-1 rounded-[4px] border text-[11px] font-medium cursor-pointer transition ${
                                      selected && zoneDensity === 'low'
                                        ? item.activeCls
                                        : 'bg-panel-base/70 border-white/[0.08] text-text-body hover:text-text-title'
                                    }`}
                                  >
                                    Low
                                  </button>
                                  <button
                                    type="button"
                                    data-testid={`zone-${item.fam}-high`}
                                    aria-pressed={selected && zoneDensity === 'high'}
                                    title={highDensityUnlocked ? `High density ${item.label}` : `Unlocks at ${getMilestoneRequirementLabel('village', starter)}`}
                                    onClick={() => {
                                      playTick();
                                      handleZoneFamilyDensity(item.fam, 'high');
                                    }}
                                    className={`py-1 rounded-[4px] border text-[11px] font-medium cursor-pointer transition ${
                                      selected && zoneDensity === 'high'
                                        ? item.activeCls
                                        : !highDensityUnlocked
                                          ? 'bg-panel-base/50 border-white/[0.06] text-text-muted'
                                          : 'bg-panel-base/70 border-white/[0.08] text-text-body hover:text-text-title'
                                    }`}
                                  >
                                    {highDensityUnlocked ? 'High' : `High (${starter ? GUIDED_FIRST_MILESTONE_POP : 500})`}
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </>
                    )}

                    {/* FACILITY SERVICE / UTILITY DRAWERS */}
                    {isFacilityDockCategory(category) && (
                      <>
                        {(() => {
                          const catMeta = FACILITY_CATEGORY_META[category as FacilityUiCategory];
                          return (
                            <>
                              <header className="px-4 py-2 bg-panel-header border-b border-white/[0.08] flex items-center justify-between">
                                <div className="flex items-center gap-2">
                                  <span className={`w-2.5 h-2.5 rounded-full ${catMeta.dotClass}`} />
                                  <h2 className="text-[13px] font-semibold text-text-title">{catMeta.title}</h2>
                                </div>
                                <span className="text-[11px] font-medium text-text-muted tabular-nums">
                                  {categoryCoverage[category as FacilityUiCategory] ?? ''}
                                </span>
                              </header>
                              <div className={`p-3 grid gap-3 ${facilityItems.length <= 2 ? 'grid-cols-2' : 'grid-cols-3'}`}>
                                {facilityItems.map((id) => {
                                  const def = FACILITY_DEFS[id];
                                  const unlocked = isMilestoneUnlocked(unlockedMilestones, def.milestone);
                                  const active = facilityType === id;
                                  return (
                                    <button
                                      key={id}
                                      type="button"
                                      aria-pressed={active}
                                      onClick={() => {
                                        playTick();
                                        onSelectFacilityType(id);
                                      }}
                                      onMouseEnter={() => setHoveredFacility(def)}
                                      onMouseLeave={() => setHoveredFacility(null)}
                                      onFocus={() => setHoveredFacility(def)}
                                      onBlur={() => setHoveredFacility(null)}
                                      className={`p-3 rounded-[6px] bg-panel-nested border flex items-center gap-3 text-left cursor-pointer transition ${
                                        !unlocked
                                          ? 'border-white/[0.06] opacity-65 hover:opacity-85'
                                          : active
                                            ? 'border-selection shadow-[0_0_12px_rgba(79,157,255,0.35)]'
                                            : 'border-white/[0.08] hover:bg-white/[0.06]'
                                      }`}
                                    >
                                      <AssetThumb
                                        id={getFacilityThumbId(id)}
                                        assetFiles={assetFiles}
                                        alt={def.label}
                                        className="w-11 h-11 rounded-[6px]"
                                        swatch={undefined}
                                      />
                                      {!assetFiles[getFacilityThumbId(id)] && (
                                        <FacilityIsoSvg type={id} accentColor={catMeta.hex} />
                                      )}
                                      <div className="flex flex-col gap-0.5 min-w-0">
                                        <h3 className="text-[13px] font-semibold text-text-title truncate">{def.label}</h3>
                                        <span className={`text-[12px] font-semibold tabular-nums ${active ? 'text-on-selection-tint' : 'text-text-title'}`}>
                                          ${def.cost.toLocaleString()}
                                        </span>
                                          <span className={`text-[11px] tabular-nums truncate ${active ? 'text-text-body' : 'text-text-muted'}`}>
                                            {unlocked
                                              ? `$${def.upkeep}/mo · ${def.serviceRadius > 0 ? `${def.serviceRadius} cells` : def.powerOutput > 0 ? `${def.powerOutput} MW` : `${def.waterOutput} kL`}`
                                              : `Req: ${getMilestoneRequirementLabel(def.milestone, starter)}`}
                                          </span>
                                        </div>
                                      </button>
                                    );
                                  })}
                                </div>
                              </>
                            );
                          })()}
                        </>
                      )}
                    </motion.section>
                  )}
                </AnimatePresence>

                {/* Compact Quick Pad Build Dock */}
                <nav
                  aria-label="Build categories"
                  className="pointer-events-none absolute bottom-3 left-[126px] right-[266px] z-20 flex justify-center xl:left-1/2 xl:right-auto xl:-translate-x-1/2 xl:max-w-[calc(100vw-540px)]"
                >
                  <div className="pointer-events-auto max-w-full p-1.5 rounded-[8px] bg-panel-base/90 border border-white/[0.08] shadow-[0_8px_24px_rgba(10,16,26,0.42)] flex items-center gap-0.5 overflow-x-auto no-scrollbar">
                    {TOOLBAR_CATEGORIES.map((cat) => {
                      const active = category === cat.id;
                      const unlock = getDockCategoryUnlockState(cat.id, {
                        tutorialState,
                        population,
                        unlockedMilestones,
                      });
                      const unlocked = unlock.unlocked;
                      return (
                        <button
                          key={cat.id}
                          type="button"
                          data-testid={`dock-cat-${cat.id}`}
                          data-locked={!unlocked ? 'true' : undefined}
                          aria-pressed={active}
                          aria-disabled={!unlocked}
                          title={!unlocked && unlock.reason ? `${STRINGS.unlocks.lockedTooltipPrefix}${unlock.reason}` : cat.label}
                          onClick={() => {
                            playTick();
                            if (!unlocked) {
                              if (unlock.reason) onShowNotice?.(unlock.reason);
                              return;
                            }
                            if (cat.id === 'select') {
                              onSelectCategory('select');
                              setDrawerOpen(false);
                            } else if (category === cat.id) {
                              setDrawerOpen((o) => !o);
                            } else {
                              onSelectCategory(cat.id);
                              setDrawerOpen(true);
                            }
                          }}
                          className={`relative w-[50px] min-h-[44px] shrink-0 py-1.5 rounded-[6px] border flex flex-col items-center justify-center gap-0.5 transition ${
                            !unlocked
                              ? 'border-transparent opacity-40 text-text-muted cursor-not-allowed'
                              : active
                                ? 'bg-selection/20 border-selection shadow-[0_0_10px_rgba(79,157,255,0.35)] text-text-title cursor-pointer'
                                : 'border-transparent hover:bg-white/[0.06] text-text-body cursor-pointer'
                          }`}
                        >
                          <DockCategorySvg category={cat.id} className="w-5 h-5" />
                          <span className={`text-[10px] font-medium leading-none ${active ? 'text-text-title' : 'text-text-body'}`}>
                            {cat.label}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </nav>
            </>
          )}

          {/* BOTTOM RIGHT: Undo, Redo, Bulldoze + Live Minimap with Compass */}
          {!hudMinimized && (
          <div className="pointer-events-auto absolute bottom-3 right-3 z-20 flex items-end gap-2.5">
            {!infoViewActive && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  aria-label="Undo"
                  title="Undo (Ctrl+Z)"
                  disabled={!canUndo}
                  onClick={() => {
                    playTick();
                    onUndo();
                  }}
                  className="w-9 h-9 rounded-full bg-panel-base/90 border border-white/[0.08] text-text-title shadow-[0_8px_24px_rgba(10,16,26,0.42)] inline-flex items-center justify-center hover:bg-panel-header disabled:opacity-40 cursor-pointer transition"
                >
                  <UndoIcon className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  aria-label="Redo"
                  title="Redo (Ctrl+Y)"
                  disabled={!canRedo}
                  onClick={() => {
                    playTick();
                    onRedo();
                  }}
                  className="w-9 h-9 rounded-full bg-panel-base/90 border border-white/[0.08] text-text-title shadow-[0_8px_24px_rgba(10,16,26,0.42)] inline-flex items-center justify-center hover:bg-panel-header disabled:opacity-40 cursor-pointer transition"
                >
                  <RedoIcon className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  aria-label="Bulldoze"
                  aria-pressed={category === 'bulldoze'}
                  title="Bulldoze (50% refund)"
                  onClick={() => {
                    playTick();
                    onToggleBulldoze();
                  }}
                  className={`w-9 h-9 rounded-full inline-flex items-center justify-center shadow-[0_8px_24px_rgba(10,16,26,0.42)] cursor-pointer transition ${
                    category === 'bulldoze'
                      ? 'bg-negative text-on-negative border border-negative shadow-[0_0_12px_rgba(244,122,110,0.45)]'
                      : 'bg-panel-base/90 border border-negative/40 text-negative hover:bg-negative/15'
                  }`}
                >
                  <BulldozeIcon className="w-4 h-4" />
                </button>
              </div>
            )}

            <MinimapCanvas
              grid={minimapGrid}
              version={minimapVersion}
              focusCell={camFocusCell}
              yawRad={camYawRad}
              onFocusCell={onFocusMinimapCell}
            />
          </div>
          )}
        </div>

        {/* ================== MOBILE PORTRAIT HUD (<768px) ================== */}
        <div className="md:hidden">
          {/* Compact Top Bar + Thin Horizontal R/C/I Bars */}
          <header className="pointer-events-auto absolute top-0 inset-x-0 z-20 px-3 pt-[max(10px,env(safe-area-inset-top))] flex flex-col gap-1">
            <div className="min-h-[48px] px-2.5 rounded-[8px] bg-panel-base/90 border border-white/[0.08] shadow-[0_8px_24px_rgba(10,16,26,0.42)] flex items-center justify-between gap-1.5">
              <button
                type="button"
                onClick={() => {
                  playTick();
                  setEconomyOpen(true);
                }}
                className="min-h-[44px] px-1 text-[12px] font-semibold text-text-title tabular-nums cursor-pointer whitespace-nowrap"
              >
                {sandbox ? 'Sandbox ∞' : `$${treasury.toLocaleString()}`}
              </button>
              <button
                type="button"
                onClick={() => {
                  playTick();
                  setStatsOpen(true);
                }}
                className="min-h-[44px] px-1 flex items-center gap-1 text-[12px] font-semibold text-text-title tabular-nums cursor-pointer whitespace-nowrap"
              >
                <svg className="w-3.5 h-3.5 text-text-body" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <circle cx="12" cy="8" r="3" />
                  <path d="M5 19c0-3 3-5 7-5s7 2 7 5" />
                </svg>
                <span>{population.toLocaleString()}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  playTick();
                  setStatsOpen(true);
                }}
                className="min-h-[44px] px-1 flex items-center gap-1 text-[12px] font-semibold text-text-title tabular-nums cursor-pointer whitespace-nowrap"
              >
                <HappinessFaceIcon score={metrics.happiness} className="w-3.5 h-3.5" />
                <span>{metrics.happiness}%</span>
              </button>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  data-testid="mobile-speed-btn"
                  onClick={cycleSpeedMobile}
                  aria-label={`Playback speed ${simSpeed === 0 ? 'Paused' : `${simSpeed}x`}`}
                  className="min-h-[44px] px-2.5 rounded-[4px] bg-selection/20 border border-selection text-text-title flex items-center gap-1 cursor-pointer whitespace-nowrap"
                >
                  <span className="text-[11px] font-medium tabular-nums">
                    {simSpeed === 0 ? 'Pause' : `${simSpeed}x`}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    playTick();
                    setHudMinimized((m) => !m);
                  }}
                  aria-label={hudMinimized ? 'Expand HUD' : 'Minimize HUD'}
                  className={`w-11 h-11 rounded-[4px] inline-flex items-center justify-center cursor-pointer ${
                    hudMinimized ? 'bg-selection/20 text-selection border border-selection' : 'bg-panel-nested text-text-body'
                  }`}
                >
                  <MinimizeHudIcon minimized={hudMinimized} className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    playTick();
                    setSettingsOpen(true);
                  }}
                  aria-label="Settings"
                  className="w-11 h-11 rounded-[4px] bg-panel-nested text-text-body inline-flex items-center justify-center cursor-pointer"
                >
                  <SettingsIcon className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {!hudMinimized && (
              <div className="px-3 py-1.5 rounded-[8px] bg-panel-base/90 border border-white/[0.08] shadow-[0_4px_12px_rgba(10,16,26,0.35)] grid grid-cols-3 gap-2">
                {demandValues.map((bar) => (
                  <div key={bar.key} className="flex items-center gap-1">
                    <span className={`text-[11px] font-medium ${bar.textCls}`}>{bar.key}</span>
                    <div className="flex-1 h-1.5 rounded-full bg-panel-nested overflow-hidden">
                      <div className={`h-full ${bar.barBg}`} style={{ width: `${bar.barPct}%` }} />
                    </div>
                  </div>
                ))}
              </div>
            )}

            {noticeMessage && (
              <div className="mx-auto rounded-[6px] bg-panel-base/95 border border-white/[0.08] px-3 py-1 text-[11px] font-medium text-text-title">
                {noticeMessage}
              </div>
            )}
          </header>

          {/* Floating Right-Edge Round Buttons */}
          {!hudMinimized && (
          <div className="pointer-events-auto absolute right-3 top-32 z-20 flex flex-col gap-2">
            <button
              type="button"
              aria-label="Info views"
              aria-pressed={infoViewActive}
              onClick={() => {
                playTick();
                if (infoViewActive) {
                  setInfoViewMenuOpen(false);
                  onExitInfoView();
                } else {
                  setInfoViewMenuOpen(true);
                  onEnterInfoView('power');
                }
              }}
              className={`w-10 h-10 rounded-full inline-flex items-center justify-center shadow-[0_8px_24px_rgba(10,16,26,0.42)] cursor-pointer ${
                infoViewActive
                  ? 'bg-selection/20 border border-selection text-selection'
                  : 'bg-panel-base/90 border border-white/[0.08] text-text-title'
              }`}
            >
              <InfoIcon className="w-4 h-4" />
            </button>
            <button
              type="button"
              aria-label="Undo"
              disabled={!canUndo}
              onClick={() => {
                playTick();
                onUndo();
              }}
              className="w-10 h-10 rounded-full bg-panel-base/90 border border-white/[0.08] text-text-title shadow-[0_8px_24px_rgba(10,16,26,0.42)] inline-flex items-center justify-center disabled:opacity-40 cursor-pointer"
            >
              <UndoIcon className="w-4 h-4" />
            </button>
            <button
              type="button"
              aria-label="Bulldoze"
              aria-pressed={category === 'bulldoze'}
              onClick={() => {
                playTick();
                onToggleBulldoze();
              }}
              className={`w-10 h-10 rounded-full inline-flex items-center justify-center shadow-[0_8px_24px_rgba(10,16,26,0.42)] cursor-pointer ${
                category === 'bulldoze'
                  ? 'bg-negative text-on-negative border border-negative'
                  : 'bg-panel-base/90 border border-negative/40 text-negative'
              }`}
            >
              <BulldozeIcon className="w-4 h-4" />
            </button>
            <button
              type="button"
              aria-label="Economy"
              onClick={() => {
                playTick();
                setEconomyOpen(true);
              }}
              className="w-10 h-10 rounded-full bg-panel-base/90 border border-white/[0.08] text-text-title shadow-[0_8px_24px_rgba(10,16,26,0.42)] inline-flex items-center justify-center cursor-pointer"
            >
              <EconomyIcon className="w-4 h-4" />
            </button>
          </div>
          )}

          {/* Mobile Bottom Sheet + Scrollable Quick Pad */}
          <div className="pointer-events-auto absolute bottom-0 inset-x-0 z-20 px-3 pb-[max(10px,env(safe-area-inset-bottom))] flex flex-col gap-2">
            <AnimatePresence>
              {inspectedInfo && (
                <EntityPopupCard
                  compact
                  info={inspectedInfo}
                  assetFiles={assetFiles}
                  onClose={onClearInspected}
                  onToggleFacilityEnabled={onToggleFacilityEnabled}
                  onFocusCell={onFocusMinimapCell}
                  onBulldoze={onBulldozeInspected}
                  playTick={playTick}
                />
              )}
            </AnimatePresence>
            {!hudMinimized && (infoViewActive ? (
              <section aria-label="Info views sheet" className="rounded-[8px] bg-panel-base/95 border border-white/[0.08] shadow-[0_8px_24px_rgba(10,16,26,0.5)] overflow-hidden">
                <header className="px-3 py-2 bg-panel-header border-b border-white/[0.08] flex items-center justify-between">
                  <span className="text-[13px] font-semibold text-text-title">{legendData.title}</span>
                  <button
                    type="button"
                    onClick={() => {
                      playTick();
                      setInfoViewMenuOpen(false);
                      onExitInfoView();
                    }}
                    className="px-2 py-0.5 rounded-[4px] bg-selection/20 border border-selection text-[11px] font-medium text-text-title cursor-pointer"
                  >
                    Exit info view
                  </button>
                </header>
                <div className="p-2.5 flex gap-1.5 overflow-x-auto no-scrollbar">
                  {INFO_VIEW_ITEMS.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      data-testid={`overlay-btn-${item.id}`}
                      onClick={() => {
                        playTick();
                        onSelectOverlayMode(item.id);
                      }}
                      className={`px-2.5 py-1.5 rounded-[6px] text-[11px] font-medium shrink-0 flex items-center gap-1.5 cursor-pointer ${
                        overlayMode === item.id
                          ? 'bg-selection text-on-selection'
                          : 'bg-panel-nested text-text-body border border-white/[0.08]'
                      }`}
                    >
                      <OverlayMenuIcon mode={item.id} className="w-3.5 h-3.5" />
                      <span>{item.label}</span>
                    </button>
                  ))}
                </div>
              </section>
            ) : (
              <>
                {drawerOpen && category !== 'bulldoze' && category !== 'select' && (
                  <section aria-label="Tool options sheet" className="rounded-[8px] bg-panel-base/95 border border-white/[0.08] shadow-[0_8px_24px_rgba(10,16,26,0.5)] overflow-hidden">
                    {category === 'sea_lanes' && (
                      <>
                        <header className="px-3 py-2 bg-panel-header border-b border-white/[0.08] flex items-center justify-between">
                          <h2 className="text-[13px] font-semibold text-text-title">Sea Lanes</h2>
                          <span className="text-[11px] font-semibold text-cat-sea tabular-nums">${COST_SEA_LANE}/cell</span>
                        </header>
                        <div className="p-2.5 text-[11.5px] text-text-body">
                          Drag on open ocean or deep river cells to route Cargo Harbors &amp; Cruise Ports.
                        </div>
                      </>
                    )}
                    {category === 'zones' && (
                      <>
                        <header className="px-3 py-2 bg-panel-header border-b border-white/[0.08] flex items-center justify-between">
                          <h2 className="text-[13px] font-semibold text-text-title">Zones</h2>
                          <button
                            type="button"
                            onClick={() => {
                              playTick();
                              onSelectZoneType('none');
                            }}
                            className={`px-2 py-0.5 rounded-[4px] border text-[11px] font-medium cursor-pointer ${
                              zoneType === 'none' ? 'bg-negative/25 border-negative text-negative' : 'border-negative/40 text-negative'
                            }`}
                          >
                            Dezone
                          </button>
                        </header>
                        <div className="p-3 flex flex-col gap-2">
                          <div className="grid grid-cols-3 gap-2">
                            {(
                              [
                                { fam: 'res' as const, letter: 'R', label: 'Residential', badge: 'bg-zone-r text-on-zone-r', sel: 'bg-zone-r/20 border-zone-r' },
                                { fam: 'com' as const, letter: 'C', label: 'Commercial', badge: 'bg-zone-c text-on-zone-c', sel: 'bg-zone-c/20 border-zone-c' },
                                { fam: 'ind' as const, letter: 'I', label: 'Industrial', badge: 'bg-zone-i text-on-zone-i', sel: 'bg-zone-i/20 border-zone-i' },
                              ]
                            ).map((z) => {
                              const active = zoneFamily === z.fam;
                              return (
                                <button
                                  key={z.fam}
                                  type="button"
                                  aria-pressed={active}
                                  onClick={() => {
                                    playTick();
                                    handleZoneFamilyDensity(z.fam, zoneDensity);
                                  }}
                                  className={`py-2 rounded-[6px] border flex flex-col items-center gap-0.5 cursor-pointer ${
                                    active ? z.sel : 'bg-panel-nested border-white/[0.08]'
                                  }`}
                                >
                                  <span className={`w-6 h-6 rounded-[4px] text-[12px] font-semibold inline-flex items-center justify-center ${z.badge}`}>
                                    {z.letter}
                                  </span>
                                  <span className="text-[11px] font-medium text-text-title">{z.label}</span>
                                </button>
                              );
                            })}
                          </div>
                          <div className="grid grid-cols-2 gap-2">
                            <div className="p-0.5 rounded-[6px] bg-panel-nested border border-white/[0.08] grid grid-cols-2 gap-0.5">
                              <button
                                type="button"
                                onClick={() => {
                                  playTick();
                                  if (zoneFamily !== 'none') handleZoneFamilyDensity(zoneFamily, 'low');
                                  else onSelectZoneType('res_low');
                                }}
                                className={`py-1 rounded-[4px] text-[11px] font-medium cursor-pointer ${
                                  zoneDensity === 'low' ? 'bg-selection text-on-selection' : 'text-text-body'
                                }`}
                              >
                                Low
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  playTick();
                                  if (zoneFamily !== 'none') handleZoneFamilyDensity(zoneFamily, 'high');
                                  else onSelectZoneType('res_high');
                                }}
                                className={`py-1 rounded-[4px] text-[11px] font-medium cursor-pointer ${
                                  zoneDensity === 'high' ? 'bg-selection text-on-selection' : 'text-text-body'
                                }`}
                              >
                                High
                              </button>
                            </div>
                            <div className="p-0.5 rounded-[6px] bg-panel-nested border border-white/[0.08] grid grid-cols-2 gap-0.5">
                              <button
                                type="button"
                                onClick={() => {
                                  playTick();
                                  onSelectZonePaintMode('brush');
                                }}
                                className={`py-1 rounded-[4px] text-[11px] font-medium cursor-pointer ${
                                  zonePaintMode === 'brush' ? 'bg-selection text-on-selection' : 'text-text-body'
                                }`}
                              >
                                Brush
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  playTick();
                                  onSelectZonePaintMode('rectangle');
                                }}
                                className={`py-1 rounded-[4px] text-[11px] font-medium cursor-pointer ${
                                  zonePaintMode === 'rectangle' ? 'bg-selection text-on-selection' : 'text-text-body'
                                }`}
                              >
                                Rect
                              </button>
                            </div>
                          </div>
                        </div>
                      </>
                    )}

                    {category === 'roads' && (
                      <>
                        <header className="px-3 py-2 bg-panel-header border-b border-white/[0.08] flex items-center justify-between">
                          <h2 className="text-[13px] font-semibold text-text-title">Roads</h2>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                playTick();
                                onSelectRoadPathMode(roadPathMode === 'straight' ? 'l_shaped' : 'straight');
                              }}
                              className="px-2 py-0.5 rounded-[4px] bg-panel-nested border border-white/[0.08] text-[11px] text-text-title cursor-pointer"
                            >
                              {roadPathMode === 'straight' ? 'Straight' : 'L-shaped'}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                playTick();
                                onToggleRoadUpgradeMode();
                              }}
                              className={`px-2 py-0.5 rounded-[4px] border text-[11px] cursor-pointer ${
                                roadUpgradeMode ? 'bg-selection/20 border-selection text-text-title' : 'bg-panel-nested border-white/[0.08] text-text-body'
                              }`}
                            >
                              Upgrade
                            </button>
                          </div>
                        </header>
                        <div className="p-2.5 flex gap-2 overflow-x-auto no-scrollbar">
                          {ROAD_OPTIONS.map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => {
                                playTick();
                                onSelectRoadMode(opt.id);
                              }}
                              className={`px-3 py-2 rounded-[6px] border text-left shrink-0 cursor-pointer ${
                                roadMode === opt.id
                                  ? 'bg-selection/20 border-selection text-text-title'
                                  : 'bg-panel-nested border-white/[0.08] text-text-body'
                              }`}
                            >
                              <div className="text-[12px] font-semibold">{opt.label}</div>
                              <div className="text-[11px] text-text-muted tabular-nums">${opt.cost}/cell</div>
                            </button>
                          ))}
                        </div>
                      </>
                    )}

                    {isFacilityDockCategory(category) && (
                      <>
                        <header className="px-3 py-2 bg-panel-header border-b border-white/[0.08] flex items-center justify-between">
                          <h2 className="text-[13px] font-semibold text-text-title">
                            {FACILITY_CATEGORY_META[category as FacilityUiCategory].title}
                          </h2>
                          <span className="text-[11px] text-text-muted">
                            {categoryCoverage[category as FacilityUiCategory]}
                          </span>
                        </header>
                        <div className="p-2.5 flex gap-2 overflow-x-auto no-scrollbar">
                          {facilityItems.map((id) => {
                            const def = FACILITY_DEFS[id];
                            return (
                              <button
                                key={id}
                                type="button"
                                onClick={() => {
                                  playTick();
                                  onSelectFacilityType(id);
                                }}
                                className={`px-3 py-2 rounded-[6px] border text-left shrink-0 cursor-pointer ${
                                  facilityType === id
                                    ? 'bg-selection/20 border-selection text-text-title'
                                    : 'bg-panel-nested border-white/[0.08] text-text-body'
                                }`}
                              >
                                <div className="text-[12px] font-semibold">{def.label}</div>
                                <div className="text-[11px] text-text-muted tabular-nums">${def.cost.toLocaleString()}</div>
                              </button>
                            );
                          })}
                        </div>
                      </>
                    )}
                  </section>
                )}

                <nav
                  aria-label="Build categories"
                  className="p-1 rounded-[8px] bg-panel-base/95 border border-white/[0.08] shadow-[0_8px_24px_rgba(10,16,26,0.42)] flex items-center gap-1 overflow-x-auto no-scrollbar"
                >
                  {TOOLBAR_CATEGORIES.map((cat) => {
                    const active = category === cat.id;
                    const unlock = getDockCategoryUnlockState(cat.id, {
                      tutorialState,
                      population,
                      unlockedMilestones,
                    });
                    const unlocked = unlock.unlocked;
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        data-testid={`dock-cat-${cat.id}`}
                        data-locked={!unlocked ? 'true' : undefined}
                        aria-pressed={active}
                        aria-disabled={!unlocked}
                        title={!unlocked && unlock.reason ? `${STRINGS.unlocks.lockedTooltipPrefix}${unlock.reason}` : cat.label}
                        onClick={() => {
                          playTick();
                          if (!unlocked) {
                            if (unlock.reason) onShowNotice?.(unlock.reason);
                            return;
                          }
                          if (cat.id === 'select') {
                            onSelectCategory('select');
                            setDrawerOpen(false);
                          } else if (category === cat.id) {
                            setDrawerOpen((o) => !o);
                          } else {
                            onSelectCategory(cat.id);
                            setDrawerOpen(true);
                          }
                        }}
                        className={`flex-shrink-0 w-12 min-h-[44px] py-1.5 rounded-[6px] flex flex-col items-center justify-center gap-0.5 ${
                          !unlocked
                            ? 'border border-transparent opacity-40 text-text-muted cursor-not-allowed'
                            : active
                              ? 'bg-selection/20 border border-selection text-text-title cursor-pointer'
                              : 'border border-transparent text-text-body cursor-pointer'
                        }`}
                      >
                        <DockCategorySvg category={cat.id} className="w-5 h-5" />
                        <span className="text-[10px] font-medium leading-none">{cat.mobileLabel}</span>
                      </button>
                    );
                  })}
                </nav>
              </>
            ))}
          </div>
        </div>

        {/* ================== ECONOMY MODAL ================== */}
        <AnimatePresence>
          {economyOpen && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3 pointer-events-auto"
              role="dialog"
              aria-modal="true"
              aria-labelledby="economy-title"
              onClick={(e) => {
                if (e.target === e.currentTarget) setEconomyOpen(false);
              }}
            >
              <motion.main
                initial={{ opacity: 0, y: 12, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 12, scale: 0.98 }}
                transition={{ duration: 0.18 }}
                className="w-[min(94vw,860px)] rounded-[8px] bg-panel-base/95 border border-white/[0.08] shadow-[0_16px_48px_rgba(10,16,26,0.7)] overflow-hidden max-h-[88dvh] flex flex-col"
              >
                <header className="px-4 py-3 bg-panel-header border-b border-white/[0.08] flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <EconomyIcon className="w-5 h-5 text-selection" />
                    <h1 id="economy-title" className="text-[18px] font-semibold text-text-title">Economy</h1>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      playTick();
                      setEconomyOpen(false);
                    }}
                    className="px-3 py-1 rounded-[6px] bg-panel-nested text-text-title border border-white/[0.08] text-[12px] font-medium hover:bg-white/10 cursor-pointer"
                  >
                    Close
                  </button>
                </header>

                <div role="tablist" aria-label="Economy sections" className="flex items-center gap-1 px-4 pt-2 bg-panel-header/60 border-b border-white/[0.08] overflow-x-auto">
                  {(
                    [
                      { id: 'overview' as EconomyTab, label: 'Overview' },
                      { id: 'taxes' as EconomyTab, label: 'Taxes' },
                      { id: 'services' as EconomyTab, label: 'Services' },
                      { id: 'policies' as EconomyTab, label: 'Policies' },
                      { id: 'loans' as EconomyTab, label: 'Loans' },
                    ]
                  ).map((t) => (
                    <button
                      key={t.id}
                      role="tab"
                      type="button"
                      aria-selected={economyTab === t.id}
                      onClick={() => {
                        playTick();
                        setEconomyTab(t.id);
                      }}
                      className={`px-3 py-2 text-[12px] font-medium border-b-2 cursor-pointer transition ${
                        economyTab === t.id
                          ? 'text-text-title border-selection bg-selection/10 rounded-t-[4px]'
                          : 'text-text-muted border-transparent hover:text-text-title'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>

                <div className="p-4 overflow-y-auto">
                  {economyTab === 'taxes' && (
                    <div role="tabpanel" className="grid grid-cols-1 md:grid-cols-12 gap-4">
                      <section className="md:col-span-5 flex flex-col gap-3">
                        <div className="p-3 rounded-[6px] bg-panel-nested border border-white/[0.08] flex flex-col gap-3">
                          <h2 className="text-[13px] font-semibold text-text-title">Tax rates</h2>
                          {[
                            { key: 'residential' as const, badge: 'R', badgeCls: 'bg-zone-r text-on-zone-r', label: 'Residential', val: taxRates.residential },
                            { key: 'commercial' as const, badge: 'C', badgeCls: 'bg-zone-c text-on-zone-c', label: 'Commercial', val: taxRates.commercial },
                            { key: 'industrial' as const, badge: 'I', badgeCls: 'bg-zone-i text-on-zone-i', label: 'Industrial', val: taxRates.industrial },
                          ].map((row) => (
                            <div key={row.key} className="flex flex-col gap-1">
                              <div className="flex items-center justify-between">
                                <div className="flex items-center gap-1.5">
                                  <span className={`w-5 h-5 rounded-[4px] text-[11px] font-semibold inline-flex items-center justify-center ${row.badgeCls}`}>
                                    {row.badge}
                                  </span>
                                  <label htmlFor={`econ-tax-${row.key}`} className="text-[13px] text-text-body">
                                    {row.label}
                                  </label>
                                </div>
                                <span className="text-[12px] font-semibold text-text-title tabular-nums">{row.val}%</span>
                              </div>
                              <input
                                id={`econ-tax-${row.key}`}
                                type="range"
                                min={0}
                                max={20}
                                step={1}
                                value={row.val}
                                onChange={(e) => onSetTaxRates({ ...taxRates, [row.key]: Number(e.target.value) })}
                                className="w-full city-slider cursor-pointer"
                              />
                            </div>
                          ))}
                        </div>

                        <div className="p-3 rounded-[6px] bg-panel-nested border border-white/[0.08] flex flex-col gap-1.5">
                          <div className="flex items-center justify-between">
                            <label htmlFor="econ-service-budget" className="text-[13px] font-semibold text-text-title">
                              Service budget
                            </label>
                            <span className="text-[12px] font-semibold text-on-selection-tint tabular-nums">{serviceBudgetPct}%</span>
                          </div>
                          <input
                            id="econ-service-budget"
                            type="range"
                            min={50}
                            max={150}
                            step={5}
                            value={serviceBudgetPct}
                            onChange={(e) => onSetServiceBudgetPct(Number(e.target.value))}
                            className="w-full city-slider cursor-pointer"
                          />
                          <span className="text-[12px] text-text-muted">
                            {serviceBudgetPct >= 100 ? 'Full funding for municipal services' : 'Reduced funding lowers civic coverage'}
                          </span>
                        </div>
                      </section>

                      <section className="md:col-span-7 flex flex-col gap-3">
                        <div className="p-3 rounded-[6px] bg-panel-nested border border-white/[0.08] flex flex-col gap-2">
                          <div className="flex items-center justify-between">
                            <h2 className="text-[13px] font-semibold text-text-title">Income and expense (12 months)</h2>
                            <div className="flex items-center gap-3 text-[11px]">
                              <div className="flex items-center gap-1">
                                <span className="w-2.5 h-2.5 rounded-full bg-positive" />
                                <span className="text-text-body">Income</span>
                              </div>
                              <div className="flex items-center gap-1">
                                <span className="w-2.5 h-2.5 rounded-full bg-negative" />
                                <span className="text-text-body">Expenses</span>
                              </div>
                            </div>
                          </div>
                          <EconomyLineChartSvg history={budgetHistory} />
                        </div>

                        <div className="rounded-[6px] bg-panel-nested border border-white/[0.08] overflow-hidden">
                          <table className="w-full text-left border-collapse text-[12px]">
                            <thead>
                              <tr className="bg-panel-header border-b border-white/[0.08] text-text-muted font-medium">
                                <th scope="col" className="px-3 py-1.5">Category</th>
                                <th scope="col" className="px-3 py-1.5 text-right">Monthly</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-white/[0.06]">
                              <tr>
                                <td className="px-3 py-1.5 text-text-body">Residential tax</td>
                                <td className="px-3 py-1.5 text-right font-semibold text-positive tabular-nums">+${metrics.incomeRes.toLocaleString()}</td>
                              </tr>
                              <tr>
                                <td className="px-3 py-1.5 text-text-body">Commercial tax</td>
                                <td className="px-3 py-1.5 text-right font-semibold text-positive tabular-nums">+${metrics.incomeCom.toLocaleString()}</td>
                              </tr>
                              <tr>
                                <td className="px-3 py-1.5 text-text-body">Industrial tax</td>
                                <td className="px-3 py-1.5 text-right font-semibold text-positive tabular-nums">+${metrics.incomeInd.toLocaleString()}</td>
                              </tr>
                              <tr>
                                <td className="px-3 py-1.5 text-text-body">Utilities &amp; Roads</td>
                                <td className="px-3 py-1.5 text-right font-semibold text-negative tabular-nums">
                                  -${(metrics.expenseUtilities + metrics.expenseRoads).toLocaleString()}
                                </td>
                              </tr>
                              <tr>
                                <td className="px-3 py-1.5 text-text-body">Services &amp; Parks</td>
                                <td className="px-3 py-1.5 text-right font-semibold text-negative tabular-nums">
                                  -${metrics.expenseServices.toLocaleString()}
                                </td>
                              </tr>
                              {metrics.expensePolicies > 0 && (
                                <tr>
                                  <td className="px-3 py-1.5 text-text-body">City Policies</td>
                                  <td className="px-3 py-1.5 text-right font-semibold text-negative tabular-nums">
                                    -${metrics.expensePolicies.toLocaleString()}
                                  </td>
                                </tr>
                              )}
                              {metrics.expenseLoanInterest > 0 && (
                                <tr>
                                  <td className="px-3 py-1.5 text-text-body">Loan interest (1%/mo)</td>
                                  <td className="px-3 py-1.5 text-right font-semibold text-negative tabular-nums">
                                    -${metrics.expenseLoanInterest.toLocaleString()}
                                  </td>
                                </tr>
                              )}
                            </tbody>
                          </table>
                        </div>
                      </section>
                    </div>
                  )}

                  {economyTab === 'overview' && (
                    <div role="tabpanel" className="space-y-4">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div className="p-3 rounded-[6px] bg-panel-nested border border-white/[0.08]">
                          <div className="text-[11px] text-text-muted">Treasury</div>
                          <div className="text-[18px] font-semibold text-text-title tabular-nums mt-0.5">
                            {sandbox ? 'Sandbox ∞' : `$${treasury.toLocaleString()}`}
                          </div>
                        </div>
                        <div className="p-3 rounded-[6px] bg-panel-nested border border-white/[0.08]">
                          <div className="text-[11px] text-text-muted">Monthly Income</div>
                          <div className="text-[18px] font-semibold text-positive tabular-nums mt-0.5">
                            +${metrics.monthlyIncome.toLocaleString()}
                          </div>
                        </div>
                        <div className="p-3 rounded-[6px] bg-panel-nested border border-white/[0.08]">
                          <div className="text-[11px] text-text-muted">Monthly Net</div>
                          <div className={`text-[18px] font-semibold tabular-nums mt-0.5 ${netCashflow >= 0 ? 'text-positive' : 'text-negative'}`}>
                            {netCashflow >= 0 ? `+$${netCashflow.toLocaleString()}` : `-$${Math.abs(netCashflow).toLocaleString()}`}
                          </div>
                        </div>
                      </div>
                      <label className="flex items-center justify-between rounded-[6px] bg-panel-nested border border-white/[0.08] px-3 py-2.5 cursor-pointer">
                        <div>
                          <div className="text-[13px] font-semibold text-text-title">Sandbox Unlimited Money</div>
                          <div className="text-[11px] text-text-muted">
                            Mode: {mode === 'classic' ? 'Classic' : 'Relaxed'}
                            {mode === 'classic' && negativeMonths > 0 ? ` · ${negativeMonths}/3 mo debt` : ''}
                          </div>
                        </div>
                        <input
                          type="checkbox"
                          checked={sandbox}
                          onChange={(e) => {
                            playTick();
                            onSetModeAndSandbox(mode, e.target.checked);
                          }}
                          className="w-4 h-4 accent-selection cursor-pointer"
                        />
                      </label>
                    </div>
                  )}

                  {economyTab === 'services' && (
                    <div role="tabpanel" className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[12px]">
                      {[
                        { label: 'Utilities upkeep', cost: metrics.expenseUtilities, detail: `Power ${metrics.powerCapacity}/${metrics.powerDemand} MW · Water ${metrics.waterCapacity}/${metrics.waterDemand} kL` },
                        { label: 'Road & sea lane upkeep', cost: metrics.expenseRoads, detail: `${roadCount} road / lane tiles` },
                        { label: 'Services, transit & parks', cost: metrics.expenseServices, detail: `Transit ${metrics.transitCoveragePct}% · Fire ${categoryCoverage.fire} · Health ${categoryCoverage.healthcare} · Parks ${categoryCoverage.parks}` },
                        { label: 'Active city policies', cost: metrics.expensePolicies, detail: `${CITY_POLICY_DEFS.filter((p) => policies[p.id]).length} ordinances enacted` },
                        { label: 'Municipal loan interest', cost: metrics.expenseLoanInterest, detail: loanPrincipal > 0 ? `$${loanPrincipal.toLocaleString()} principal at 1%/mo` : 'No active municipal loans' },
                      ].map((row) => (
                        <div key={row.label} className="p-3 rounded-[6px] bg-panel-nested border border-white/[0.08] flex flex-col gap-1">
                          <div className="flex justify-between font-semibold">
                            <span className="text-text-title">{row.label}</span>
                            <span className="text-negative tabular-nums">-${row.cost.toLocaleString()}/mo</span>
                          </div>
                          <div className="text-[11px] text-text-muted">{row.detail}</div>
                        </div>
                      ))}
                    </div>
                  )}

                  {economyTab === 'policies' && (
                    <div role="tabpanel" className="space-y-3">
                      <div className="flex items-center justify-between text-[12px] text-text-muted">
                        <span>Enact municipal ordinances to tune traffic, sustainability, safety, and growth.</span>
                        <span className="font-semibold text-negative tabular-nums">
                          -${metrics.expensePolicies.toLocaleString()}/mo
                        </span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {CITY_POLICY_DEFS.map((p) => {
                          const enabled = policies[p.id];
                          return (
                            <label
                              key={p.id}
                              className={`p-3 rounded-[6px] border flex items-start justify-between gap-3 cursor-pointer transition ${
                                enabled
                                  ? 'bg-selection/15 border-selection text-text-title'
                                  : 'bg-panel-nested border-white/[0.08] text-text-body hover:bg-white/[0.06]'
                              }`}
                            >
                              <div className="min-w-0 space-y-1">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="text-[13px] font-semibold text-text-title">{p.label}</span>
                                  <span className="text-[11px] font-medium text-warning tabular-nums">{p.costPerPopOrFlat}</span>
                                </div>
                                <p className="text-[11px] text-text-muted leading-snug">{p.summary}</p>
                              </div>
                              <input
                                type="checkbox"
                                data-testid={`policy-toggle-${p.id}`}
                                checked={enabled}
                                onChange={(e) => {
                                  playTick();
                                  onSetPolicyEnabled(p.id, e.target.checked);
                                }}
                                className="mt-1 w-4 h-4 accent-selection cursor-pointer shrink-0"
                              />
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {economyTab === 'loans' && (
                    <div role="tabpanel" className="space-y-4">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div className="p-3 rounded-[6px] bg-panel-nested border border-white/[0.08]">
                          <div className="text-[11px] text-text-muted">Current Debt</div>
                          <div className="text-[18px] font-semibold text-text-title tabular-nums mt-0.5">
                            ${loanPrincipal.toLocaleString()}
                          </div>
                        </div>
                        <div className="p-3 rounded-[6px] bg-panel-nested border border-white/[0.08]">
                          <div className="text-[11px] text-text-muted">Credit Limit</div>
                          <div className="text-[18px] font-semibold text-text-title tabular-nums mt-0.5">$100,000</div>
                        </div>
                        <div className="p-3 rounded-[6px] bg-panel-nested border border-white/[0.08]">
                          <div className="text-[11px] text-text-muted">Monthly Interest (1%)</div>
                          <div className="text-[18px] font-semibold text-negative tabular-nums mt-0.5">
                            -${Math.round(loanPrincipal * 0.01).toLocaleString()}/mo
                          </div>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {[5000, 15000, 25000].map((amt) => (
                          <button
                            key={amt}
                            type="button"
                            disabled={loanPrincipal >= 100000}
                            onClick={() => {
                              playTick();
                              onTakeLoan(amt);
                            }}
                            className="px-3 py-2 rounded-[6px] bg-selection text-on-selection text-[12px] font-semibold disabled:opacity-40 cursor-pointer"
                          >
                            Borrow +${amt.toLocaleString()}
                          </button>
                        ))}
                        <button
                          type="button"
                          disabled={loanPrincipal <= 0}
                          onClick={() => {
                            playTick();
                            onRepayLoan(5000);
                          }}
                          className="px-3 py-2 rounded-[6px] bg-panel-nested border border-white/[0.08] text-text-title text-[12px] font-semibold disabled:opacity-40 cursor-pointer"
                        >
                          Repay $5,000
                        </button>
                        <button
                          type="button"
                          disabled={loanPrincipal <= 0}
                          onClick={() => {
                            playTick();
                            onRepayLoan(loanPrincipal);
                          }}
                          className="px-3 py-2 rounded-[6px] bg-positive/20 border border-positive/50 text-positive text-[12px] font-semibold disabled:opacity-40 cursor-pointer"
                        >
                          Repay All
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </motion.main>
            </motion.div>
          )}
        </AnimatePresence>

        {/* ================== CITY STATS & MILESTONES MODAL ================== */}
        <AnimatePresence>
          {statsOpen && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3 pointer-events-auto"
              role="dialog"
              aria-modal="true"
              aria-labelledby="stats-dialog-title"
              onClick={(e) => {
                if (e.target === e.currentTarget) setStatsOpen(false);
              }}
            >
              <motion.div
                initial={{ opacity: 0, y: 12, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 12, scale: 0.98 }}
                transition={{ duration: 0.18 }}
                className="w-full max-w-md rounded-[8px] bg-panel-base/95 border border-white/[0.08] shadow-[0_16px_48px_rgba(10,16,26,0.7)] overflow-hidden max-h-[86dvh] flex flex-col"
              >
                <header className="px-4 py-3 bg-panel-header border-b border-white/[0.08] flex items-center justify-between">
                  <div>
                    <h2 id="stats-dialog-title" className="text-[15px] font-semibold text-text-title">
                      City Progression
                    </h2>
                    <p className="text-[11px] text-text-muted">
                      Tier: <span className="text-selection font-semibold">{currentMilestone.name}</span>
                      {nextMilestone
                        ? ` · Next: ${nextMilestone.name} (${(starter && nextMilestone.id === 'village' ? GUIDED_FIRST_MILESTONE_POP : nextMilestone.population).toLocaleString()})`
                        : ' · Max Tier'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      playTick();
                      setStatsOpen(false);
                    }}
                    className="px-2.5 py-1 rounded-[6px] bg-panel-nested border border-white/[0.08] text-[12px] text-text-title cursor-pointer"
                  >
                    Close
                  </button>
                </header>
                <div className="p-4 space-y-3 overflow-y-auto text-[12px]">
                  <dl className="grid grid-cols-2 gap-2">
                    <div className="rounded-[6px] bg-panel-nested border border-white/[0.08] p-2.5">
                      <dt className="text-text-muted">Population / Capacity</dt>
                      <dd className="text-[14px] font-semibold text-text-title tabular-nums">
                        {metrics.population.toLocaleString()} / {metrics.housingCapacity.toLocaleString()}
                      </dd>
                    </div>
                    <div className="rounded-[6px] bg-panel-nested border border-white/[0.08] p-2.5">
                      <dt className="text-text-muted">Unemployment</dt>
                      <dd className="text-[14px] font-semibold text-text-title tabular-nums">{metrics.unemploymentPct}%</dd>
                    </div>
                    <div className="rounded-[6px] bg-panel-nested border border-white/[0.08] p-2.5">
                      <dt className="text-text-muted">Power Cap / Demand</dt>
                      <dd className="text-[14px] font-semibold text-cat-electricity tabular-nums">
                        {metrics.powerCapacity} / {metrics.powerDemand}
                      </dd>
                    </div>
                    <div className="rounded-[6px] bg-panel-nested border border-white/[0.08] p-2.5">
                      <dt className="text-text-muted">Water Cap / Demand</dt>
                      <dd className="text-[14px] font-semibold text-cat-water tabular-nums">
                        {metrics.waterCapacity} / {metrics.waterDemand}
                      </dd>
                    </div>
                  </dl>
                  <div className="space-y-1.5">
                    {MILESTONES.map((m) => {
                      const done = unlockedMilestones.includes(m.id);
                      const popReq = starter && m.id === 'village' ? GUIDED_FIRST_MILESTONE_POP : m.population;
                      return (
                        <div
                          key={m.id}
                          className={`rounded-[6px] border px-3 py-2 ${
                            done ? 'border-selection/50 bg-selection/10 text-text-title' : 'border-white/[0.08] bg-panel-nested text-text-body'
                          }`}
                        >
                          <div className="flex justify-between font-semibold">
                            <span>{done ? '✓ ' : ''}{m.name}</span>
                            <span className="tabular-nums">{popReq.toLocaleString()} pop</span>
                          </div>
                          <div className="text-[11px] text-text-muted mt-0.5">{m.unlockSummary}</div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* ================== NEW MAP MODAL ================== */}
        <AnimatePresence>
          {newMapOpen && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3 pointer-events-auto"
              role="dialog"
              aria-modal="true"
              aria-labelledby="new-map-title"
              onClick={(e) => {
                if (e.target === e.currentTarget) setNewMapOpen(false);
              }}
            >
              <motion.form
                initial={{ opacity: 0, y: 12, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 12, scale: 0.98 }}
                onSubmit={handleConfirmNewMap}
                className="w-full max-w-sm rounded-[8px] bg-panel-base/95 border border-white/[0.08] shadow-[0_16px_48px_rgba(10,16,26,0.7)] overflow-hidden"
              >
                <header className="px-4 py-3 bg-panel-header border-b border-white/[0.08]">
                  <h2 id="new-map-title" className="text-[15px] font-semibold text-text-title">New Valley Map</h2>
                </header>
                <div className="p-4 space-y-3">
                  <div>
                    <label htmlFor="map-seed-input" className="block text-[12px] font-medium text-text-body mb-1">
                      Map Seed
                    </label>
                    <div className="flex gap-2">
                      <input
                        id="map-seed-input"
                        type="text"
                        maxLength={48}
                        value={seedInput}
                        onChange={(e) => setSeedInput(e.target.value)}
                        className="flex-1 h-10 rounded-[6px] border border-white/[0.08] bg-panel-nested px-3 text-[13px] text-text-title focus:outline-none focus:ring-2 focus:ring-selection"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          playTick();
                          setSeedInput(generateRandomSeed());
                        }}
                        aria-label="Randomize seed"
                        className="w-10 h-10 rounded-[6px] border border-white/[0.08] bg-panel-nested flex items-center justify-center text-text-title hover:bg-white/10 cursor-pointer"
                      >
                        <DiceIcon className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                  <div>
                    <span className="block text-[12px] font-medium text-text-body mb-1">
                      {STRINGS.startFlow.sectionLabel}
                    </span>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        data-testid="new-map-start-guided"
                        onClick={() => {
                          playTick();
                          setNewMapStartMode('guided');
                        }}
                        aria-pressed={newMapStartMode === 'guided'}
                        className={`min-h-[44px] rounded-[6px] border px-3 py-2 text-left cursor-pointer ${
                          newMapStartMode === 'guided'
                            ? 'border-selection bg-selection/15 text-text-title'
                            : 'border-white/[0.08] bg-panel-nested text-text-body'
                        }`}
                      >
                        <div className="text-[12px] font-semibold">{STRINGS.startFlow.guidedTitle}</div>
                        <div className="text-[10.5px] text-text-body">Starter valley</div>
                      </button>
                      <button
                        type="button"
                        data-testid="new-map-start-free"
                        onClick={() => {
                          playTick();
                          setNewMapStartMode('free');
                        }}
                        aria-pressed={newMapStartMode === 'free'}
                        className={`min-h-[44px] rounded-[6px] border px-3 py-2 text-left cursor-pointer ${
                          newMapStartMode === 'free'
                            ? 'border-selection bg-selection/15 text-text-title'
                            : 'border-white/[0.08] bg-panel-nested text-text-body'
                        }`}
                      >
                        <div className="text-[12px] font-semibold">{STRINGS.startFlow.freeTitle}</div>
                        <div className="text-[10.5px] text-text-body">All tools open</div>
                      </button>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {(['relaxed', 'classic'] as GameMode[]).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => {
                          playTick();
                          setNewMapMode(m);
                        }}
                        className={`h-10 rounded-[6px] border text-[12px] font-semibold capitalize cursor-pointer ${
                          newMapMode === m ? 'border-selection bg-selection text-on-selection' : 'border-white/[0.08] bg-panel-nested text-text-body'
                        }`}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                  <label className="flex items-center justify-between rounded-[6px] border border-white/[0.08] bg-panel-nested px-3 py-2 cursor-pointer">
                    <span className="text-[12px] font-medium text-text-title">Sandbox Unlimited Money</span>
                    <input
                      type="checkbox"
                      checked={newMapSandbox}
                      onChange={(e) => setNewMapSandbox(e.target.checked)}
                      className="w-4 h-4 accent-selection cursor-pointer"
                    />
                  </label>
                  <div className="flex justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setNewMapOpen(false)}
                      className="px-3.5 py-2 rounded-[6px] border border-white/[0.08] bg-panel-nested text-[12px] font-medium text-text-body cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="px-4 py-2 rounded-[6px] bg-selection text-[12px] font-semibold text-on-selection cursor-pointer"
                    >
                      Generate Map
                    </button>
                  </div>
                </div>
              </motion.form>
            </motion.div>
          )}
        </AnimatePresence>

        {/* ================== SETTINGS & MAP ACTIONS MODAL ================== */}
        <AnimatePresence>
          {settingsOpen && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3 pointer-events-auto"
              role="dialog"
              aria-modal="true"
              aria-labelledby="settings-dialog-title"
              onClick={(e) => {
                if (e.target === e.currentTarget) setSettingsOpen(false);
              }}
            >
              <motion.div
                initial={{ opacity: 0, y: 12, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 12, scale: 0.98 }}
                className="w-full max-w-lg rounded-[8px] bg-panel-base/95 border border-white/[0.08] shadow-[0_16px_48px_rgba(10,16,26,0.7)] overflow-hidden max-h-[88dvh] flex flex-col"
              >
                <header className="px-4 py-3 bg-panel-header border-b border-white/[0.08] flex items-center justify-between">
                  <div>
                    <h2 id="settings-dialog-title" className="text-[15px] font-semibold text-text-title">
                      Settings, Map &amp; Save
                    </h2>
                    <p className="text-[11px] text-text-muted">Seed: {seed}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      playTick();
                      setSettingsOpen(false);
                    }}
                    className="px-3 py-1 rounded-[6px] bg-panel-nested border border-white/[0.08] text-[12px] text-text-title cursor-pointer"
                  >
                    Close
                  </button>
                </header>

                <div className="p-4 space-y-4 overflow-y-auto text-[12px]">
                  {/* Map & Save Actions */}
                  <div className="grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setSettingsOpen(false);
                        handleOpenNewMap();
                      }}
                      className="py-2 rounded-[6px] bg-selection text-on-selection font-semibold cursor-pointer"
                    >
                      New Map
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        playTick();
                        onExportJson();
                      }}
                      className="py-2 rounded-[6px] bg-panel-nested border border-white/[0.08] text-text-title font-medium cursor-pointer"
                    >
                      Export JSON
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        playTick();
                        fileInputRef.current?.click();
                      }}
                      className="py-2 rounded-[6px] bg-panel-nested border border-white/[0.08] text-text-title font-medium cursor-pointer"
                    >
                      Import JSON
                    </button>
                  </div>

                  {/* Quality */}
                  <div>
                    <span className="block font-semibold text-text-body mb-1.5">Graphics Quality</span>
                    <div className="grid grid-cols-4 gap-1.5">
                      {(['auto', 'low', 'medium', 'high'] as QualityPreset[]).map((q) => (
                        <button
                          key={q}
                          type="button"
                          onClick={() => {
                            playTick();
                            onUpdateSettings({ quality: q });
                          }}
                          aria-pressed={settings.quality === q}
                          className={`py-2 rounded-[6px] border capitalize font-medium cursor-pointer ${
                            settings.quality === q
                              ? 'border-selection bg-selection text-on-selection'
                              : 'border-white/[0.08] bg-panel-nested text-text-body'
                          }`}
                        >
                          {q}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Textures */}
                  <div>
                    <span className="block font-semibold text-text-body mb-1.5">Textures</span>
                    <div className="grid grid-cols-3 gap-1.5">
                      {(['auto', 'on', 'off'] as TextureSetting[]).map((t) => (
                        <button
                          key={t}
                          type="button"
                          data-testid={`textures-toggle-${t}`}
                          onClick={() => {
                            playTick();
                            onUpdateSettings({ textures: t });
                          }}
                          aria-pressed={settings.textures === t}
                          className={`py-2 rounded-[6px] border capitalize font-medium cursor-pointer ${
                            settings.textures === t
                              ? 'border-selection bg-selection text-on-selection'
                              : 'border-white/[0.08] bg-panel-nested text-text-body'
                          }`}
                        >
                          {t}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Weather & Drive Side */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <span className="block font-semibold text-text-body mb-1.5">Weather</span>
                      <div className="grid grid-cols-3 gap-1.5">
                        {(['clear', 'rain', 'fog'] as WeatherType[]).map((w) => (
                          <button
                            key={w}
                            type="button"
                            onClick={() => {
                              playTick();
                              onUpdateSettings({ weather: w });
                            }}
                            aria-pressed={settings.weather === w}
                            className={`py-2 rounded-[6px] border capitalize font-medium cursor-pointer ${
                              settings.weather === w
                                ? 'border-selection bg-selection text-on-selection'
                                : 'border-white/[0.08] bg-panel-nested text-text-body'
                            }`}
                          >
                            {w}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div>
                      <span className="block font-semibold text-text-body mb-1.5">Driving Lane Side</span>
                      <div className="grid grid-cols-2 gap-1.5">
                        {(['right', 'left'] as DriveSide[]).map((d) => (
                          <button
                            key={d}
                            type="button"
                            onClick={() => {
                              playTick();
                              onUpdateSettings({ driveSide: d });
                            }}
                            aria-pressed={settings.driveSide === d}
                            className={`py-2 rounded-[6px] border capitalize font-medium cursor-pointer ${
                              settings.driveSide === d
                                ? 'border-selection bg-selection text-on-selection'
                                : 'border-white/[0.08] bg-panel-nested text-text-body'
                            }`}
                          >
                            {d}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Visual toggles */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <label className="flex items-center justify-between rounded-[6px] border border-white/[0.08] bg-panel-nested px-3 py-2 cursor-pointer">
                      <span className="font-medium text-text-title">Miniature Look</span>
                      <input
                        type="checkbox"
                        checked={settings.miniatureLook}
                        onChange={(e) => onUpdateSettings({ miniatureLook: e.target.checked })}
                        className="w-4 h-4 accent-selection cursor-pointer"
                      />
                    </label>
                    <label className="flex items-center justify-between rounded-[6px] border border-white/[0.08] bg-panel-nested px-3 py-2 cursor-pointer">
                      <span className="font-medium text-text-title">Reduce Motion</span>
                      <input
                        type="checkbox"
                        checked={settings.reduceMotion}
                        onChange={(e) => onUpdateSettings({ reduceMotion: e.target.checked })}
                        className="w-4 h-4 accent-selection cursor-pointer"
                      />
                    </label>
                  </div>

                  {/* Audio */}
                  <div className="rounded-[6px] border border-white/[0.08] bg-panel-nested p-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-text-title">Procedural Audio</span>
                      <button
                        type="button"
                        onClick={() => {
                          playTick();
                          onToggleMute();
                        }}
                        className={`px-3 py-1 rounded-[4px] font-semibold cursor-pointer ${
                          muted ? 'bg-panel-base text-text-muted' : 'bg-selection text-on-selection'
                        }`}
                      >
                        {muted ? 'Muted' : 'Sound On'}
                      </button>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="text-text-muted">Volume</span>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        step={5}
                        value={Math.round(volume * 100)}
                        onChange={(e) => onSetVolume(Number(e.target.value) / 100)}
                        className="flex-1 city-slider cursor-pointer"
                      />
                      <span className="tabular-nums font-semibold w-9 text-right">{Math.round(volume * 100)}%</span>
                    </div>
                  </div>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </MotionConfig>
  );
}

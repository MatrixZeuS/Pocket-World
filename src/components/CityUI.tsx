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
  COST_AVENUE,
  COST_BRIDGE,
  COST_BUS_STOP_STUB,
  COST_HIGHWAY,
  COST_STREET,
  CitySettings,
  DriveSide,
  GAME_NAME,
  MILESTONES,
  MilestoneDef,
  MilestoneId,
  QualityPreset,
  TextureSetting,
  UPKEEP_AVENUE,
  UPKEEP_BRIDGE,
  UPKEEP_HIGHWAY,
  UPKEEP_STREET,
  WeatherType,
} from '../game/constants';
import { DevDebugStats, InspectedCellInfo } from '../game/engine';
import {
  FACILITY_DEFS,
  FacilityType,
  VALID_FACILITY_TYPES,
} from '../game/facilities';
import { DockCategory } from '../game/input';
import { OVERLAY_OPTIONS, OverlayMode } from '../game/overlays';
import { RoadToolMode } from '../game/roads';
import { DemandMeters, SimSpeed } from '../game/sim';
import { generateRandomSeed } from '../game/terrain';
import { TrafficStatsSnapshot } from '../game/traffic';
import { ZonePaintMode, ZoneType } from '../game/zones';
import {
  AssetIcon,
  AssetThumb,
  BulldozeIcon,
  CloseIcon,
  DiceIcon,
  HappinessFaceIcon,
  InfoIcon,
  OverlayIcon,
  ParksIcon,
  PowerBoltIcon,
  RoadCategoryIcon,
  ServicesIcon,
  SettingsIcon,
  TrendArrowIcon,
  UtilitiesIcon,
  WaterDropIcon,
  ZoneCategoryIcon,
  ZonePatternBadge,
  getFacilityThumbId,
  getZoneThumbId,
} from './CityIcons';

export interface CityUIProps {
  phase: 'title' | 'playing';
  webglError: boolean;
  category: DockCategory;
  roadMode: RoadToolMode;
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
  previewCursorPos: { x: number; y: number } | null;
  inspectedInfo: InspectedCellInfo | null;
  noticeMessage: string | null;
  muted: boolean;
  volume: number;
  settings: CitySettings;
  trafficStats: TrafficStatsSnapshot;
  devStats: DevDebugStats | null;
  loadingState: AssetLoadingState;
  assetIcons: Record<string, string>;
  assetFiles: Record<string, string>;

  onStart: (mode: GameMode, sandbox: boolean) => void;
  onSelectCategory: (cat: DockCategory) => void;
  onSelectRoadMode: (mode: RoadToolMode) => void;
  onSelectZoneType: (zone: ZoneType) => void;
  onSelectZonePaintMode: (mode: ZonePaintMode) => void;
  onSelectBrushSize: (size: number) => void;
  onSelectFacilityType: (type: FacilityType) => void;
  onSelectOverlayMode: (mode: OverlayMode) => void;
  onSetSimSpeed: (speed: SimSpeed) => void;
  onToggleDayNight: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onNewMap: (seed: string, mode: GameMode, sandbox: boolean) => void;
  onSetModeAndSandbox: (mode: GameMode, sandbox: boolean) => void;
  onSetTaxRates: (rates: TaxRates) => void;
  onSetServiceBudgetPct: (pct: number) => void;
  onDismissAdvisor: () => void;
  onDismissMilestoneBanner: () => void;
  onExportJson: () => void;
  onImportJson: (jsonText: string) => void;
  onToggleMute: () => void;
  onSetVolume: (volume: number) => void;
  onUpdateSettings: (partial: Partial<CitySettings>) => void;
  onClearInspected: () => void;
  onPlayUiSound?: () => void;
}

const CATEGORIES: Array<{
  id: DockCategory;
  label: string;
  assetIcon: string;
  Icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'roads', label: 'Roads', assetIcon: 'street', Icon: RoadCategoryIcon },
  { id: 'zones', label: 'Zones', assetIcon: 'residential', Icon: ZoneCategoryIcon },
  { id: 'utilities', label: 'Utilities', assetIcon: 'coal-plant', Icon: UtilitiesIcon },
  { id: 'services', label: 'Services', assetIcon: 'fire-station', Icon: ServicesIcon },
  { id: 'parks', label: 'Parks', assetIcon: 'small-park', Icon: ParksIcon },
  { id: 'bulldoze', label: 'Bulldoze', assetIcon: 'bulldoze', Icon: BulldozeIcon },
  { id: 'info', label: 'Info', assetIcon: 'info', Icon: InfoIcon },
];

const ROAD_OPTIONS: Array<{
  id: RoadToolMode;
  label: string;
  cost: number;
  upkeep: number;
  milestone: MilestoneId;
  hint: string;
}> = [
  {
    id: 'street',
    label: 'Street',
    cost: COST_STREET,
    upkeep: UPKEEP_STREET,
    milestone: 'hamlet',
    hint: '2-lane neighborhood street with sidewalks & streetlamps',
  },
  {
    id: 'avenue',
    label: 'Avenue',
    cost: COST_AVENUE,
    upkeep: UPKEEP_AVENUE,
    milestone: 'village',
    hint: '4-lane tree-lined arterial for higher traffic flow',
  },
  {
    id: 'bridge',
    label: 'Bridge',
    cost: COST_BRIDGE,
    upkeep: UPKEEP_BRIDGE,
    milestone: 'hamlet',
    hint: 'Crosses rivers & lakes (up to 4 water cells per span)',
  },
  {
    id: 'highway',
    label: 'Highway',
    cost: COST_HIGHWAY,
    upkeep: UPKEEP_HIGHWAY,
    milestone: 'city',
    hint: 'High-speed trunk road moving heavy commuter & freight volume',
  },
];

const ZONE_OPTIONS: Array<{
  id: ZoneType;
  label: string;
  swatch: string;
  milestone: MilestoneId;
  hint: string;
}> = [
  {
    id: 'res_low',
    label: 'Res Low',
    swatch: '#4ade80',
    milestone: 'hamlet',
    hint: 'Low-density cottages & yards for growing families',
  },
  {
    id: 'res_high',
    label: 'Res High',
    swatch: '#16a34a',
    milestone: 'village',
    hint: 'High-density apartments & towers near transit & parks',
  },
  {
    id: 'com_low',
    label: 'Com Low',
    swatch: '#60a5fa',
    milestone: 'hamlet',
    hint: 'Neighborhood cafes, shops & corner markets',
  },
  {
    id: 'com_high',
    label: 'Com High',
    swatch: '#2563eb',
    milestone: 'village',
    hint: 'High-rise offices & bustling commercial plazas',
  },
  {
    id: 'ind',
    label: 'Industrial',
    swatch: '#fbbf24',
    milestone: 'hamlet',
    hint: 'Workshops & factories creating jobs & freight (keep away from homes)',
  },
];

const OVERLAY_SWATCHES: Record<OverlayMode, string> = {
  none: '#64748b',
  traffic: '#22c55e',
  power: '#facc15',
  water: '#38bdf8',
  pollution: '#b45309',
  noise: '#a855f7',
  land_value: '#10b981',
  happiness: '#34d399',
  fire: '#ef4444',
  police: '#3b82f6',
  clinic: '#14b8a6',
  school: '#f59e0b',
  garbage: '#84cc16',
  parks: '#4ade80',
};

function getMilestoneRequirementLabel(id: MilestoneId): string {
  const m = MILESTONES.find((item) => item.id === id);
  return m ? `${m.name} (${m.population.toLocaleString()})` : id;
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
    const duration = 280;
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

function BudgetChartCanvas({ history }: { history: MonthlyBudgetRecord[] }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    ctx.fillStyle = '#091224';
    ctx.fillRect(0, 0, w, h);

    const padL = 42;
    const padR = 14;
    const padT = 14;
    const padB = 22;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.09)';
    ctx.lineWidth = 1;
    for (let i = 0; i <= 3; i++) {
      const y = padT + (plotH * i) / 3;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(w - padR, y);
      ctx.stroke();
    }

    if (history.length === 0) {
      ctx.fillStyle = '#94a3b8';
      ctx.font = '11px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Monthly history records after Month 1 settles', w / 2, h / 2 + 4);
      return;
    }

    let maxVal = 100;
    for (const r of history) {
      maxVal = Math.max(maxVal, r.income, r.expenses);
    }
    maxVal = Math.ceil(maxVal / 50) * 50;

    ctx.fillStyle = '#94a3b8';
    ctx.font = '10px system-ui, sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(`$${maxVal}`, padL - 6, padT + 4);
    ctx.fillText('$0', padL - 6, padT + plotH + 3);

    const drawSeries = (vals: number[], stroke: string) => {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      vals.forEach((val, idx) => {
        const x =
          vals.length === 1
            ? padL + plotW * 0.5
            : padL + (plotW * idx) / (vals.length - 1);
        const y = padT + plotH - (val / maxVal) * plotH;
        if (idx === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();

      ctx.fillStyle = stroke;
      vals.forEach((val, idx) => {
        const x =
          vals.length === 1
            ? padL + plotW * 0.5
            : padL + (plotW * idx) / (vals.length - 1);
        const y = padT + plotH - (val / maxVal) * plotH;
        ctx.beginPath();
        ctx.arc(x, y, 2.8, 0, Math.PI * 2);
        ctx.fill();
      });
    };

    drawSeries(
      history.map((r) => r.income),
      '#34d399'
    );
    drawSeries(
      history.map((r) => r.expenses),
      '#fb7185'
    );

    ctx.fillStyle = '#cbd5e1';
    ctx.font = '10px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(history[0].monthLabel, padL, h - 6);
    if (history.length > 1) {
      ctx.textAlign = 'right';
      ctx.fillText(history[history.length - 1].monthLabel, w - padR, h - 6);
    }
  }, [history]);

  return (
    <canvas
      ref={canvasRef}
      width={360}
      height={130}
      className="w-full h-[130px] rounded-xl border border-white/15 bg-[#091224]"
      aria-label="Income versus Expenses over the last 12 months"
    />
  );
}

interface ToolHoverMeta {
  title: string;
  costText: string;
  upkeepText?: string;
  summary: string;
}

export function CityUI(props: CityUIProps) {
  const {
    phase,
    webglError,
    category,
    roadMode,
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
    negativeMonths,
    demand,
    metrics,
    taxRates,
    serviceBudgetPct,
    budgetHistory,
    unlockedMilestones,
    milestoneBanner,
    overlayMode,
    advisorTips,
    advisorDismissed,
    seed,
    canUndo,
    canRedo,
    buildingCount,
    roadCount,
    zonedCount,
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
    trafficStats,
    devStats,
    loadingState,
    assetIcons,
    assetFiles,
    onStart,
    onSelectCategory,
    onSelectRoadMode,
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
    onDismissAdvisor,
    onDismissMilestoneBanner,
    onExportJson,
    onImportJson,
    onToggleMute,
    onSetVolume,
    onUpdateSettings,
    onClearInspected,
    onPlayUiSound,
  } = props;

  const systemReducedMotion = useSystemReducedMotion();
  const effectiveReducedMotion = settings.reduceMotion || systemReducedMotion;

  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [newMapOpen, setNewMapOpen] = useState(false);
  const [budgetOpen, setBudgetOpen] = useState(false);
  const [statsOpen, setStatsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [overlaysOpen, setOverlaysOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [hoveredTool, setHoveredTool] = useState<ToolHoverMeta | null>(null);

  const [titleMode, setTitleMode] = useState<GameMode>(mode);
  const [titleSandbox, setTitleSandbox] = useState<boolean>(sandbox);

  const [seedInput, setSeedInput] = useState(seed);
  const [newMapMode, setNewMapMode] = useState<GameMode>(mode);
  const [newMapSandbox, setNewMapSandbox] = useState<boolean>(sandbox);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const playTick = useCallback(() => {
    onPlayUiSound?.();
  }, [onPlayUiSound]);

  useEffect(() => {
    setHoveredTool(null);
  }, [category, dockCollapsed]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (budgetOpen || statsOpen || settingsOpen || newMapOpen || overlaysOpen || mobileMenuOpen) {
        setBudgetOpen(false);
        setStatsOpen(false);
        setSettingsOpen(false);
        setNewMapOpen(false);
        setOverlaysOpen(false);
        setMobileMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [budgetOpen, statsOpen, settingsOpen, newMapOpen, overlaysOpen, mobileMenuOpen]);

  const cursorPillStyle = useMemo(() => {
    if (!previewCursorPos || typeof window === 'undefined') return null;
    const left = Math.max(10, Math.min(window.innerWidth - 230, previewCursorPos.x + 18));
    const top = Math.max(66, Math.min(window.innerHeight - 90, previewCursorPos.y - 38));
    return { left, top };
  }, [previewCursorPos]);

  const speedButtons: Array<{ speed: SimSpeed; label: string; aria: string }> = [
    { speed: 0, label: 'Pause', aria: 'Pause simulation' },
    { speed: 1, label: '1x', aria: 'Simulation speed 1x' },
    { speed: 2, label: '2x', aria: 'Simulation speed 2x' },
    { speed: 3, label: '3x', aria: 'Simulation speed 3x' },
  ];

  const facilityItems = VALID_FACILITY_TYPES.filter(
    (t) => FACILITY_DEFS[t].category === category
  );

  const nextMilestone = MILESTONES.find((m) => !unlockedMilestones.includes(m.id)) ?? null;
  const currentMilestone =
    [...MILESTONES].reverse().find((m) => unlockedMilestones.includes(m.id)) ?? MILESTONES[0];

  const netCashflow = metrics.monthlyIncome - metrics.monthlyExpenses;

  const handleOpenNewMap = () => {
    playTick();
    setSeedInput(seed);
    setNewMapMode(mode);
    setNewMapSandbox(sandbox);
    setNewMapOpen(true);
  };

  const handleConfirmNewMap = (e: React.FormEvent) => {
    e.preventDefault();
    playTick();
    const cleaned = seedInput.trim() || generateRandomSeed();
    onNewMap(cleaned, newMapMode, newMapSandbox);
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
      return `${livePreviewCount} ${livePreviewCount === 1 ? 'cell' : 'cells'} · Cost $${sandbox ? 0 : livePreviewCost.toLocaleString()}${livePreviewHint ? ` (${livePreviewHint})` : livePreviewValid ? '' : ' (Blocked)'}`;
    }
    if (category === 'bulldoze') {
      return `Bulldoze ${livePreviewCount} ${livePreviewCount === 1 ? 'cell' : 'cells'}`;
    }
    if (category === 'utilities' || category === 'services' || category === 'parks') {
      return `${livePreviewHint ?? FACILITY_DEFS[facilityType].label} · $${sandbox ? 0 : (livePreviewCost ?? 0).toLocaleString()}`;
    }
    return `${livePreviewCount} valid ${livePreviewCount === 1 ? 'cell' : 'cells'}${livePreviewHint ? ` (${livePreviewHint})` : ''}`;
  })();

  if (webglError) {
    return (
      <MotionConfig reducedMotion={effectiveReducedMotion ? 'always' : 'user'}>
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-[#0b1426] p-6">
          <div className="max-w-md rounded-[20px] tm-glass-elevated p-6 text-center">
            <h1 className="text-2xl font-bold text-slate-50 mb-2">{GAME_NAME}</h1>
            <p className="text-sm text-slate-300">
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
          className="absolute inset-0 z-50 flex items-center justify-center bg-gradient-to-b from-[#0b1426] via-[#0f1d38] to-[#08101f] p-6"
        >
          {loadingState.backgroundUrl && (
            <img
              src={loadingState.backgroundUrl}
              alt=""
              aria-hidden="true"
              className="absolute inset-0 w-full h-full object-cover opacity-25"
            />
          )}
          <div className="relative w-full max-w-md rounded-[20px] tm-glass-elevated p-6 text-center space-y-4">
            {assetFiles['brand-logo-mark'] && (
              <img
                src={assetFiles['brand-logo-mark']}
                alt=""
                aria-hidden="true"
                className="w-14 h-14 mx-auto object-contain"
              />
            )}
            <div>
              <p className="text-[11px] font-bold uppercase tracking-widest text-[#2dd4bf]">
                Preparing Valley
              </p>
              <h1 className="text-2xl font-extrabold text-slate-50 mt-0.5">{GAME_NAME}</h1>
            </div>
            <div className="space-y-1.5">
              <div className="w-full h-2.5 rounded-full bg-white/10 overflow-hidden">
                <div
                  className="h-full rounded-full bg-[#2dd4bf] transition-all duration-150"
                  style={{ width: `${Math.max(4, pct)}%` }}
                />
              </div>
              <div className="flex justify-between text-[11px] font-semibold text-slate-300 tabular-nums">
                <span>Loading textures</span>
                <span>{pct}%</span>
              </div>
            </div>
            {loadingState.tip && (
              <p className="text-xs text-slate-300 leading-relaxed">{loadingState.tip}</p>
            )}
          </div>
        </div>
      </MotionConfig>
    );
  }

  if (phase === 'title') {
    const titleArt = assetFiles['screen-title-illustration'];
    const logoMark = assetFiles['brand-logo-mark'];
    return (
      <MotionConfig reducedMotion={effectiveReducedMotion ? 'always' : 'user'}>
        <div className="absolute inset-0 z-20 flex items-center justify-center p-4 pointer-events-none">
          <motion.div
            initial={{ opacity: 0, y: 14, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={{ duration: 0.35, ease: 'easeOut' }}
            className="pointer-events-auto w-full max-w-md rounded-[20px] tm-glass-elevated p-6 sm:p-7 text-center overflow-hidden max-h-[92dvh] overflow-y-auto"
          >
            {titleArt && (
              <div className="-mx-7 -mt-7 mb-5 h-32 w-[calc(100%+3.5rem)] overflow-hidden border-b border-white/15 bg-[#0f1d38]">
                <img
                  src={titleArt}
                  alt="Tiny Metropolis panorama"
                  className="w-full h-full object-cover"
                />
              </div>
            )}
            {logoMark && (
              <img
                src={logoMark}
                alt=""
                aria-hidden="true"
                className="w-12 h-12 mx-auto mb-1.5 object-contain"
              />
            )}
            <p className="text-xs font-semibold uppercase tracking-widest text-[#2dd4bf] mb-2">
              Procedural 3D City Simulation
            </p>
            <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-50 mb-2">
              {GAME_NAME}
            </h1>
            <p className="text-sm leading-relaxed text-slate-300 mb-5">
              Build roads, power grids, water networks, and neighborhoods across a seeded valley as your town evolves into a metropolis.
            </p>

            <div className="text-left space-y-3 mb-5">
              <div>
                <span className="block text-xs font-bold text-slate-200 mb-1.5">City Mode</span>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      playTick();
                      setTitleMode('relaxed');
                    }}
                    aria-pressed={titleMode === 'relaxed'}
                    className={`min-h-[56px] rounded-[14px] border p-2.5 text-left transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2dd4bf] ${
                      titleMode === 'relaxed'
                        ? 'border-[#2dd4bf] bg-[#2dd4bf]/18 text-slate-50'
                        : 'border-white/15 bg-white/5 text-slate-300 hover:bg-white/10'
                    }`}
                  >
                    <div className="text-xs font-bold">Relaxed (Default)</div>
                    <div className="text-[11px] text-slate-300">Debt allowed, no abandonment</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      playTick();
                      setTitleMode('classic');
                    }}
                    aria-pressed={titleMode === 'classic'}
                    className={`min-h-[56px] rounded-[14px] border p-2.5 text-left transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2dd4bf] ${
                      titleMode === 'classic'
                        ? 'border-[#2dd4bf] bg-[#2dd4bf]/18 text-slate-50'
                        : 'border-white/15 bg-white/5 text-slate-300 hover:bg-white/10'
                    }`}
                  >
                    <div className="text-xs font-bold">Classic</div>
                    <div className="text-[11px] text-slate-300">3-month debt cuts &amp; abandonment</div>
                  </button>
                </div>
              </div>

              <label className="flex items-center justify-between min-h-[48px] rounded-[14px] border border-white/15 bg-white/5 px-3 py-2 cursor-pointer hover:bg-white/10 transition">
                <div>
                  <div className="text-xs font-bold text-slate-100">Sandbox Mode</div>
                  <div className="text-[11px] text-slate-300">Unlimited treasury funds</div>
                </div>
                <input
                  type="checkbox"
                  checked={titleSandbox}
                  onChange={(e) => {
                    playTick();
                    setTitleSandbox(e.target.checked);
                  }}
                  className="w-5 h-5 accent-[#2dd4bf] cursor-pointer"
                />
              </label>
            </div>

            <button
              type="button"
              onClick={() => onStart(titleMode, titleSandbox)}
              className="w-full min-h-[48px] rounded-[14px] bg-[#2dd4bf] px-6 py-3 text-base font-extrabold text-slate-950 shadow-lg hover:bg-[#5eead4] active:scale-[0.99] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#0b1426] cursor-pointer"
            >
              Start Building
            </button>
            <p className="mt-4 text-xs text-slate-300">
              Right-drag to orbit · Shift-drag or WASD to pan · Scroll to zoom
            </p>
          </motion.div>
        </div>
      </MotionConfig>
    );
  }

  return (
    <MotionConfig reducedMotion={effectiveReducedMotion ? 'always' : 'user'}>
      <div className="absolute inset-0 z-20 pointer-events-none flex flex-col justify-between tm-safe-shell">
        <input
          ref={fileInputRef}
          type="file"
          accept=".json,application/json"
          onChange={handleFileChange}
          className="hidden"
          aria-label="Import city JSON file"
        />

        {/* TOP BAR */}
        <header className="w-full max-w-[1400px] mx-auto pointer-events-auto relative">
          <div className="relative z-30 flex flex-wrap items-center justify-between gap-1 sm:gap-1.5 rounded-[20px] tm-glass px-2 sm:px-3 py-1.5">
            {/* Left Stats Cluster */}
            <div className="flex flex-wrap items-center gap-1 sm:gap-1.5">
              <button
                type="button"
                onClick={() => {
                  playTick();
                  setBudgetOpen(true);
                }}
                data-testid="hud-treasury"
                title="Open City Budget"
                aria-label="Open City Budget"
                className={`min-h-[40px] rounded-[12px] px-2.5 py-1 text-xs sm:text-sm font-extrabold border tabular-nums cursor-pointer transition inline-flex items-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2dd4bf] ${
                  sandbox
                    ? 'bg-[#2dd4bf]/18 text-[#5eead4] border-[#2dd4bf]/45 hover:bg-[#2dd4bf]/28'
                    : treasury < 0
                      ? 'bg-rose-500/20 text-rose-300 border-rose-400/45 hover:bg-rose-500/30'
                      : 'bg-amber-400/14 text-amber-300 border-amber-300/35 hover:bg-amber-400/22'
                }`}
              >
                <AssetIcon name="money" assetIcons={assetIcons} className="w-3.5 h-3.5 shrink-0" fallback={null} />
                <span>
                  {sandbox ? (
                    'Sandbox ∞'
                  ) : (
                    <AnimatedCounter value={treasury} prefix="$" reducedMotion={effectiveReducedMotion} />
                  )}
                </span>
              </button>

              <div className="flex items-center gap-1 sm:gap-1.5 text-[11px] sm:text-xs font-semibold text-slate-200">
                <button
                  type="button"
                  data-testid="toggle-day-night-btn"
                  onClick={() => {
                    playTick();
                    onToggleDayNight();
                  }}
                  title="Toggle Day / Night"
                  aria-label={`Date ${dateText}, toggle day or night`}
                  className="min-h-[38px] px-2 rounded-[10px] hover:bg-white/10 inline-flex items-center gap-1.5 cursor-pointer transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2dd4bf]"
                >
                  <AssetIcon
                    name={nightFactor > 0.4 ? 'time-night' : 'time-day'}
                    assetIcons={assetIcons}
                    className="w-3.5 h-3.5 shrink-0"
                    fallback={
                      <span
                        aria-hidden="true"
                        className={`w-2 h-2 rounded-full ${nightFactor > 0.4 ? 'bg-sky-300' : 'bg-amber-300'}`}
                      />
                    }
                  />
                  <span data-testid="hud-date" className="tabular-nums text-slate-100">
                    {dateText}
                  </span>
                </button>

                <span className="text-white/20" aria-hidden="true">|</span>

                <button
                  type="button"
                  onClick={() => {
                    playTick();
                    setStatsOpen(true);
                  }}
                  data-testid="hud-population"
                  title="Open City Stats & Milestones"
                  className="min-h-[38px] px-2 rounded-[10px] hover:bg-white/10 tabular-nums font-bold text-slate-50 cursor-pointer inline-flex items-center gap-1 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2dd4bf]"
                >
                  <AssetIcon name="population" assetIcons={assetIcons} className="w-3.5 h-3.5 shrink-0" fallback={null} />
                  <span>
                    Pop{' '}
                    <AnimatedCounter value={population} reducedMotion={effectiveReducedMotion} />
                  </span>
                  <TrendArrowIcon trend={populationTrend} className="w-3.5 h-3.5 shrink-0" />
                </button>

                <span className="text-white/20 hidden sm:inline" aria-hidden="true">|</span>

                <button
                  type="button"
                  onClick={() => {
                    playTick();
                    setStatsOpen(true);
                  }}
                  title="City Happiness"
                  data-testid="hud-happiness"
                  className="min-h-[38px] px-2 rounded-[10px] hover:bg-white/10 flex items-center gap-1 font-bold text-slate-50 cursor-pointer tabular-nums transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2dd4bf]"
                >
                  <HappinessFaceIcon score={metrics.happiness} assetIcons={assetIcons} className="w-4 h-4" />
                  <span>{metrics.happiness}%</span>
                </button>
              </div>

              {/* 3 Vertical Centered (-1..+1) R/C/I Demand Bars with Color-Blind Patterns */}
              <div
                className="flex items-center gap-1.5 rounded-[12px] bg-white/8 px-2 py-1 border border-white/12"
                aria-label={`Demand: Residential ${Math.round(demand.residential * 100)}%, Commercial ${Math.round(demand.commercial * 100)}%, Industrial ${Math.round(demand.industrial * 100)}%`}
                title="R / C / I Demand (-100% to +100%)"
              >
                {[
                  { key: 'R', val: demand.residential, cbClass: 'cb-res' },
                  { key: 'C', val: demand.commercial, cbClass: 'cb-com' },
                  { key: 'I', val: demand.industrial, cbClass: 'cb-ind' },
                ].map((bar) => {
                  const clamped = Math.max(-1, Math.min(1, bar.val));
                  const magPct = Math.round(Math.abs(clamped) * 50);
                  const isPos = clamped >= 0;
                  return (
                    <div key={bar.key} className="flex flex-col items-center gap-0.5">
                      <div className="relative w-2.5 h-6 rounded-[4px] bg-slate-900/80 border border-white/10 overflow-hidden">
                        <div className="absolute left-0 right-0 top-1/2 h-[1px] bg-white/30" />
                        <div
                          className={`absolute left-0 right-0 transition-all duration-300 ${isPos ? bar.cbClass : 'bg-rose-500'}`}
                          style={{
                            height: `${Math.max(3, magPct)}%`,
                            bottom: isPos ? '50%' : undefined,
                            top: isPos ? undefined : '50%',
                          }}
                        />
                      </div>
                      <span className="text-[9px] font-extrabold leading-none text-slate-300">
                        {bar.key}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Right Controls Cluster */}
            <div className="flex items-center gap-1 sm:gap-1.5">
              {/* Overlays Segmented Palette */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    playTick();
                    setOverlaysOpen((v) => !v);
                  }}
                  aria-expanded={overlaysOpen}
                  aria-label="Data Overlays"
                  className={`min-h-[40px] px-2.5 rounded-[12px] border text-xs font-bold flex items-center gap-1.5 cursor-pointer transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2dd4bf] ${
                    overlayMode !== 'none'
                      ? 'border-[#2dd4bf] bg-[#2dd4bf] text-slate-950'
                      : 'border-white/15 bg-white/8 text-slate-100 hover:bg-white/15'
                  }`}
                >
                  <AssetIcon
                    name="overlays"
                    assetIcons={assetIcons}
                    className="w-4 h-4 shrink-0"
                    fallback={<OverlayIcon className="w-3.5 h-3.5" />}
                  />
                  <span className="hidden sm:inline">
                    {overlayMode === 'none'
                      ? 'Overlays'
                      : OVERLAY_OPTIONS.find((o) => o.id === overlayMode)?.label}
                  </span>
                </button>

                <AnimatePresence>
                  {overlaysOpen && (
                    <motion.div
                      initial={{ opacity: 0, y: -6, scale: 0.97 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: -6, scale: 0.97 }}
                      transition={{ duration: 0.16 }}
                      role="radiogroup"
                      aria-label="Map Overlays"
                      className="fixed inset-x-3 top-24 mx-auto sm:inset-x-auto sm:top-full sm:mx-0 sm:absolute sm:left-0 mt-1 sm:mt-2 w-[min(94vw,372px)] rounded-[16px] tm-glass-elevated p-2.5 grid grid-cols-2 sm:grid-cols-3 gap-1.5 z-40"
                    >
                      {OVERLAY_OPTIONS.map((opt) => {
                        const active = overlayMode === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            onClick={() => {
                              playTick();
                              onSelectOverlayMode(opt.id);
                              setOverlaysOpen(false);
                            }}
                            className={`min-h-[38px] px-2.5 rounded-[11px] text-left text-[11px] sm:text-xs font-bold flex items-center gap-1.5 cursor-pointer transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2dd4bf] ${
                              active
                                ? 'bg-[#2dd4bf] text-slate-950 shadow-sm'
                                : 'bg-white/6 text-slate-200 hover:bg-white/14'
                            }`}
                          >
                            <span
                              aria-hidden="true"
                              className="w-2.5 h-2.5 rounded-full shrink-0 border border-black/25"
                              style={{ backgroundColor: OVERLAY_SWATCHES[opt.id] }}
                            />
                            <span className="whitespace-nowrap">{opt.label}</span>
                          </button>
                        );
                      })}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              <button
                type="button"
                onClick={() => {
                  playTick();
                  setBudgetOpen(true);
                }}
                className="hidden sm:inline-flex min-h-[40px] px-2.5 rounded-[12px] border border-white/15 bg-white/8 text-xs font-bold text-slate-100 hover:bg-white/15 items-center gap-1 cursor-pointer transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2dd4bf]"
              >
                <AssetIcon name="budget" assetIcons={assetIcons} className="w-3.5 h-3.5 shrink-0" fallback={null} />
                <span>Budget</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  playTick();
                  setStatsOpen(true);
                }}
                className="hidden sm:inline-flex min-h-[40px] px-2.5 rounded-[12px] border border-white/15 bg-white/8 text-xs font-bold text-slate-100 hover:bg-white/15 items-center cursor-pointer transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2dd4bf]"
              >
                Stats
              </button>

              <div className="flex items-center gap-0.5 rounded-[12px] bg-white/8 p-0.5 border border-white/15">
                {speedButtons.map((btn) => {
                  const active = simSpeed === btn.speed;
                  const speedIcon =
                    btn.speed === 0
                      ? 'pause'
                      : btn.speed === 1
                        ? 'play'
                        : btn.speed === 2
                          ? 'fast'
                          : 'faster';
                  return (
                    <button
                      key={btn.speed}
                      type="button"
                      aria-label={btn.aria}
                      aria-pressed={active}
                      onClick={() => {
                        playTick();
                        onSetSimSpeed(btn.speed);
                      }}
                      className={`min-h-[38px] px-2 rounded-[10px] text-[11px] sm:text-xs font-extrabold transition cursor-pointer inline-flex items-center gap-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2dd4bf] ${
                        active
                          ? 'bg-[#2dd4bf] text-slate-950 shadow-sm'
                          : 'text-slate-200 hover:bg-white/12'
                      }`}
                    >
                      <AssetIcon name={speedIcon} assetIcons={assetIcons} className="w-3.5 h-3.5 shrink-0" fallback={null} />
                      <span>{btn.label}</span>
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() => {
                  playTick();
                  onUndo();
                }}
                disabled={!canUndo}
                aria-label="Undo"
                title="Undo (Ctrl+Z)"
                className="hidden md:inline-flex min-h-[40px] min-w-[44px] px-2 rounded-[12px] border border-white/15 bg-white/8 text-xs font-semibold text-slate-100 hover:bg-white/15 disabled:opacity-40 items-center justify-center gap-1 cursor-pointer transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2dd4bf]"
              >
                <AssetIcon name="undo" assetIcons={assetIcons} className="w-3.5 h-3.5 shrink-0" fallback={null} />
                <span>Undo</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  playTick();
                  onRedo();
                }}
                disabled={!canRedo}
                aria-label="Redo"
                title="Redo (Ctrl+Y)"
                className="hidden md:inline-flex min-h-[40px] min-w-[44px] px-2 rounded-[12px] border border-white/15 bg-white/8 text-xs font-semibold text-slate-100 hover:bg-white/15 disabled:opacity-40 items-center justify-center gap-1 cursor-pointer transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2dd4bf]"
              >
                <AssetIcon name="redo" assetIcons={assetIcons} className="w-3.5 h-3.5 shrink-0" fallback={null} />
                <span>Redo</span>
              </button>

              <div className="hidden lg:flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    playTick();
                    onToggleDayNight();
                  }}
                  className="min-h-[40px] px-2.5 rounded-[12px] border border-white/15 bg-white/8 text-xs font-semibold text-slate-100 hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2dd4bf] inline-flex items-center gap-1 cursor-pointer transition"
                >
                  <AssetIcon
                    name={nightFactor > 0.4 ? 'time-night' : 'time-day'}
                    assetIcons={assetIcons}
                    className="w-3.5 h-3.5 shrink-0"
                    fallback={null}
                  />
                  <span>{nightFactor > 0.4 ? 'Night' : 'Day'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleOpenNewMap}
                  className="min-h-[40px] px-2.5 rounded-[12px] border border-white/15 bg-white/8 text-xs font-semibold text-slate-100 hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2dd4bf] cursor-pointer transition"
                >
                  New Map
                </button>
                <button
                  type="button"
                  onClick={() => {
                    playTick();
                    onExportJson();
                  }}
                  className="min-h-[40px] px-2 rounded-[12px] border border-white/15 bg-white/8 text-xs font-semibold text-slate-100 hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2dd4bf] cursor-pointer transition"
                >
                  Export
                </button>
                <button
                  type="button"
                  onClick={() => {
                    playTick();
                    fileInputRef.current?.click();
                  }}
                  className="min-h-[40px] px-2 rounded-[12px] border border-white/15 bg-white/8 text-xs font-semibold text-slate-100 hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2dd4bf] cursor-pointer transition"
                >
                  Import
                </button>
                <button
                  type="button"
                  onClick={() => {
                    playTick();
                    onToggleMute();
                  }}
                  aria-pressed={muted}
                  className="min-h-[40px] px-2.5 rounded-[12px] border border-white/15 bg-white/8 text-xs font-semibold text-slate-100 hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2dd4bf] cursor-pointer transition"
                >
                  {muted ? 'Muted' : 'Sound'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    playTick();
                    setSettingsOpen(true);
                  }}
                  aria-label="Open Settings and Shortcuts"
                  data-testid="open-settings-btn"
                  className="min-h-[40px] px-2.5 rounded-[12px] border border-white/15 bg-white/10 text-xs font-bold text-slate-50 hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2dd4bf] flex items-center gap-1 cursor-pointer transition"
                >
                  <SettingsIcon className="w-3.5 h-3.5" />
                  <span>Settings</span>
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  playTick();
                  setMobileMenuOpen((v) => !v);
                }}
                aria-expanded={mobileMenuOpen}
                aria-label="City menu"
                className="lg:hidden min-h-[40px] min-w-[44px] px-2.5 rounded-[12px] border border-white/15 bg-white/10 text-xs font-bold text-slate-50 hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2dd4bf] cursor-pointer transition"
              >
                Menu
              </button>
            </div>
          </div>

          {/* Mobile / Tablet City Menu Popover */}
          <AnimatePresence>
            {mobileMenuOpen && (
              <motion.div
                initial={{ opacity: 0, y: -6, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -6, scale: 0.97 }}
                transition={{ duration: 0.16 }}
                className="lg:hidden absolute right-0 mt-2 w-60 rounded-[16px] tm-glass-elevated p-2 flex flex-col gap-1 z-40"
              >
                <button
                  type="button"
                  onClick={() => {
                    playTick();
                    setBudgetOpen(true);
                    setMobileMenuOpen(false);
                  }}
                  className="sm:hidden min-h-[44px] px-3 rounded-[12px] text-left text-xs font-semibold text-slate-100 hover:bg-white/10 cursor-pointer"
                >
                  City Budget &amp; Taxes
                </button>
                <button
                  type="button"
                  onClick={() => {
                    playTick();
                    setStatsOpen(true);
                    setMobileMenuOpen(false);
                  }}
                  className="sm:hidden min-h-[44px] px-3 rounded-[12px] text-left text-xs font-semibold text-slate-100 hover:bg-white/10 cursor-pointer"
                >
                  City Stats &amp; Milestones
                </button>
                <div className="md:hidden grid grid-cols-2 gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      playTick();
                      onUndo();
                      setMobileMenuOpen(false);
                    }}
                    disabled={!canUndo}
                    className="min-h-[44px] px-3 rounded-[12px] text-xs font-semibold bg-white/8 text-slate-100 disabled:opacity-40 cursor-pointer"
                  >
                    Undo
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      playTick();
                      onRedo();
                      setMobileMenuOpen(false);
                    }}
                    disabled={!canRedo}
                    className="min-h-[44px] px-3 rounded-[12px] text-xs font-semibold bg-white/8 text-slate-100 disabled:opacity-40 cursor-pointer"
                  >
                    Redo
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    playTick();
                    onToggleDayNight();
                    setMobileMenuOpen(false);
                  }}
                  className="min-h-[44px] px-3 rounded-[12px] text-left text-xs font-semibold text-slate-100 hover:bg-white/10 cursor-pointer"
                >
                  Time: {nightFactor > 0.4 ? 'Night (Switch to Day)' : 'Day (Switch to Night)'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    handleOpenNewMap();
                  }}
                  className="min-h-[44px] px-3 rounded-[12px] text-left text-xs font-semibold text-slate-100 hover:bg-white/10 cursor-pointer"
                >
                  New Map (Seed &amp; Mode)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    playTick();
                    onExportJson();
                    setMobileMenuOpen(false);
                  }}
                  className="min-h-[44px] px-3 rounded-[12px] text-left text-xs font-semibold text-slate-100 hover:bg-white/10 cursor-pointer"
                >
                  Export City JSON
                </button>
                <button
                  type="button"
                  onClick={() => {
                    playTick();
                    setMobileMenuOpen(false);
                    fileInputRef.current?.click();
                  }}
                  className="min-h-[44px] px-3 rounded-[12px] text-left text-xs font-semibold text-slate-100 hover:bg-white/10 cursor-pointer"
                >
                  Import City JSON
                </button>
                <button
                  type="button"
                  onClick={() => {
                    playTick();
                    onToggleMute();
                    setMobileMenuOpen(false);
                  }}
                  className="min-h-[44px] px-3 rounded-[12px] text-left text-xs font-semibold text-slate-100 hover:bg-white/10 cursor-pointer"
                >
                  Audio: {muted ? 'Muted (Unmute)' : 'Sound On (Mute)'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    playTick();
                    setMobileMenuOpen(false);
                    setSettingsOpen(true);
                  }}
                  className="min-h-[44px] px-3 rounded-[12px] text-left text-xs font-extrabold text-slate-950 bg-[#2dd4bf] hover:bg-[#5eead4] cursor-pointer"
                >
                  Settings &amp; Shortcuts
                </button>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Milestone Unlock Banner */}
          <AnimatePresence>
            {milestoneBanner && (
              <motion.div
                initial={{ opacity: 0, y: -12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -12 }}
                transition={{ duration: 0.25 }}
                className="mt-2 flex justify-center"
              >
                <div
                  role="status"
                  className="pointer-events-auto flex items-center gap-3 rounded-[16px] tm-glass-elevated border border-[#2dd4bf]/50 px-3.5 py-2 text-slate-50 max-w-xl"
                >
                  {assetFiles[getMilestoneBannerFileId(milestoneBanner.id)] && (
                    <img
                      src={assetFiles[getMilestoneBannerFileId(milestoneBanner.id)]}
                      alt={milestoneBanner.name}
                      className="w-20 h-10 rounded-xl object-cover shrink-0 border border-white/20"
                    />
                  )}
                  <AssetIcon
                    name={`milestone-${milestoneBanner.id}`}
                    assetIcons={assetIcons}
                    className="w-7 h-7 shrink-0"
                    fallback={null}
                  />
                  <div>
                    <div className="text-xs font-extrabold uppercase tracking-wider text-[#2dd4bf]">
                      Milestone Reached: {milestoneBanner.name}
                    </div>
                    <div className="text-xs text-slate-200">{milestoneBanner.unlockSummary}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      playTick();
                      onDismissMilestoneBanner();
                    }}
                    aria-label="Dismiss milestone banner"
                    className="min-h-[36px] min-w-[36px] rounded-[10px] bg-white/10 hover:bg-white/20 text-slate-200 flex items-center justify-center cursor-pointer shrink-0"
                  >
                    <CloseIcon className="w-4 h-4" />
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Optional ?dev=1 Telemetry Strip */}
          {devStats && (
            <div
              data-testid="dev-overlay"
              className="relative z-10 mt-2 inline-flex flex-wrap items-center gap-x-3 gap-y-1 rounded-[12px] tm-glass-elevated px-3 py-1.5 text-[11px] font-mono text-[#2dd4bf]"
            >
              <span>FPS: {devStats.fps} ({devStats.frameMs}ms)</span>
              <span>Tier: {devStats.qualityLabel}</span>
              <span>Post: {devStats.postMs}ms ({devStats.activePasses})</span>
              <span>Draws: {devStats.drawCalls}</span>
              <span>Tris: {devStats.triangles.toLocaleString()}</span>
              <span>Vehicles: {devStats.activeVehicles}</span>
              <span>Peds: {devStats.activePedestrians}</span>
              <span>PathReq/f: {devStats.pathRequestsPerFrame}</span>
              <span>SimTick: {devStats.simTickMs}ms</span>
              <span>Geo/Tex: {devStats.memGeometries}/{devStats.memTextures}</span>
              <span>
                Tex: {devStats.textureCount} ({devStats.textureMb}MB · {devStats.textureVariantLabel})
              </span>
              <span>Bldgs: {buildingCount}</span>
              <span>Roads: {roadCount}</span>
              <span>Zoned: {zonedCount}</span>
            </div>
          )}

          {/* Transient Notice Toast */}
          <AnimatePresence>
            {noticeMessage && (
              <motion.div
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.2 }}
                className="mt-2 flex justify-center"
              >
                <div className="rounded-[12px] tm-glass-elevated px-4 py-2 text-xs font-medium text-slate-50">
                  {noticeMessage}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </header>

        {/* Cursor-Following Cost & Validity Pill */}
        {livePreviewCount > 0 && cursorPillStyle && (
          <div
            data-testid="cursor-cost-pill"
            style={{ left: cursorPillStyle.left, top: cursorPillStyle.top }}
            className={`fixed z-30 pointer-events-none rounded-[12px] px-3 py-1.5 text-xs font-bold shadow-xl border backdrop-blur-md ${
              livePreviewValid
                ? 'bg-[#0b1426]/90 text-slate-50 border-[#2dd4bf]/45'
                : 'bg-rose-950/92 text-rose-100 border-rose-400/60'
            }`}
          >
            {previewPillLabel}
          </div>
        )}

        {/* MIDDLE FLOATING CARDS: Advisor (Left) + Inspector (Right / Mobile Sheet) */}
        <div className="w-full max-w-7xl mx-auto flex flex-col sm:flex-row sm:items-end sm:justify-between gap-2 my-1">
          <AnimatePresence>
            {!advisorDismissed && advisorTips.length > 0 ? (
              <motion.aside
                key="advisor-card"
                initial={{ opacity: 0, x: -12 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -12 }}
                transition={{ duration: 0.22 }}
                aria-label="City Advisor"
                className="pointer-events-auto w-64 sm:w-72 rounded-[18px] tm-glass p-3 hidden sm:block"
              >
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <div className="flex items-center gap-2">
                    {assetFiles['brand-advisor-portrait'] && (
                      <img
                        src={assetFiles['brand-advisor-portrait']}
                        alt="City Advisor"
                        className="w-7 h-7 rounded-full object-cover border border-amber-300/50 bg-amber-500/20 shrink-0"
                      />
                    )}
                    <span className="text-[11px] font-extrabold uppercase tracking-wider text-amber-300">
                      City Advisor
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      playTick();
                      onDismissAdvisor();
                    }}
                    aria-label="Dismiss advisor"
                    className="min-h-[32px] min-w-[32px] rounded-[10px] bg-white/8 text-slate-300 hover:bg-white/18 flex items-center justify-center cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2dd4bf]"
                  >
                    <CloseIcon className="w-3.5 h-3.5" />
                  </button>
                </div>
                <ul className="space-y-1 text-xs text-slate-200">
                  {advisorTips.map((tip, idx) => (
                    <li key={idx} className="leading-snug">
                      • {tip}
                    </li>
                  ))}
                </ul>
              </motion.aside>
            ) : (
              <div className="hidden sm:block" />
            )}
          </AnimatePresence>

          <AnimatePresence>
            {inspectedInfo && (
              <motion.aside
                key="inspector-card"
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 12 }}
                transition={{ duration: 0.22 }}
                aria-label="Tile inspection details"
                className="pointer-events-auto w-full sm:w-80 rounded-[18px] tm-glass-elevated p-3.5"
              >
                <div className="flex items-start justify-between gap-2 mb-2.5">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <AssetThumb
                      id={inspectedInfo.thumbId}
                      assetFiles={assetFiles}
                      alt={inspectedInfo.title}
                      className="w-11 h-11 rounded-[12px] bg-white/10 p-0.5 border border-white/15 shrink-0"
                    />
                    <div className="min-w-0">
                      <p className="text-[11px] font-bold uppercase tracking-wider text-[#2dd4bf] truncate">
                        {inspectedInfo.subtitle}
                      </p>
                      <h2 className="text-sm font-extrabold text-slate-50 flex items-center gap-1.5 flex-wrap">
                        <span>{inspectedInfo.title}</span>
                        {inspectedInfo.abandoned && (
                          <span className="rounded bg-rose-500/25 border border-rose-400/50 px-1.5 py-0.5 text-[10px] font-bold text-rose-200">
                            Abandoned
                          </span>
                        )}
                      </h2>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      playTick();
                      onClearInspected();
                    }}
                    aria-label="Close inspection card"
                    className="min-h-[36px] min-w-[36px] rounded-[10px] bg-white/10 text-slate-200 hover:bg-white/20 flex items-center justify-center cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2dd4bf]"
                  >
                    <CloseIcon className="w-4 h-4" />
                  </button>
                </div>

                <dl className="space-y-1.5 text-xs text-slate-300">
                  <div className="flex justify-between">
                    <dt>Category</dt>
                    <dd className="font-semibold text-slate-50 text-right">{inspectedInfo.zoneLabel}</dd>
                  </div>
                  {inspectedInfo.residents !== undefined && inspectedInfo.residents > 0 && (
                    <div className="flex justify-between">
                      <dt>Residents</dt>
                      <dd className="font-semibold text-slate-50 tabular-nums">{inspectedInfo.residents}</dd>
                    </div>
                  )}
                  {inspectedInfo.jobs !== undefined && inspectedInfo.jobs > 0 && (
                    <div className="flex justify-between">
                      <dt>Jobs</dt>
                      <dd className="font-semibold text-slate-50 tabular-nums">{inspectedInfo.jobs}</dd>
                    </div>
                  )}
                  {inspectedInfo.hasPower !== undefined && (
                    <div className="flex justify-between items-center gap-2 pt-0.5">
                      <dt>Utilities</dt>
                      <dd className="flex items-center gap-1.5 font-bold">
                        <span
                          className={`inline-flex items-center gap-1 rounded-[8px] px-1.5 py-0.5 text-[11px] border ${
                            inspectedInfo.hasPower
                              ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/40'
                              : 'bg-rose-500/20 text-rose-300 border-rose-400/40'
                          }`}
                        >
                          <PowerBoltIcon className="w-3 h-3" />
                          <span>{inspectedInfo.hasPower ? 'Power OK' : 'No Power'}</span>
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 rounded-[8px] px-1.5 py-0.5 text-[11px] border ${
                            inspectedInfo.hasWater
                              ? 'bg-sky-500/20 text-sky-300 border-sky-400/40'
                              : 'bg-rose-500/20 text-rose-300 border-rose-400/40'
                          }`}
                        >
                          <WaterDropIcon className="w-3 h-3" />
                          <span>{inspectedInfo.hasWater ? 'Water OK' : 'No Water'}</span>
                        </span>
                      </dd>
                    </div>
                  )}
                  {inspectedInfo.happiness !== undefined && (
                    <div className="space-y-1 pt-0.5">
                      <div className="flex justify-between">
                        <dt>Happiness</dt>
                        <dd className="font-bold text-slate-50 tabular-nums">{inspectedInfo.happiness}%</dd>
                      </div>
                      <div className="w-full h-1.5 rounded-full bg-white/10 overflow-hidden">
                        <div
                          className={`h-full rounded-full ${
                            inspectedInfo.happiness >= 65
                              ? 'bg-emerald-400'
                              : inspectedInfo.happiness >= 42
                                ? 'bg-amber-400'
                                : 'bg-rose-400'
                          }`}
                          style={{ width: `${Math.max(4, Math.min(100, inspectedInfo.happiness))}%` }}
                        />
                      </div>
                    </div>
                  )}
                  {inspectedInfo.landValue !== undefined && (
                    <div className="flex justify-between">
                      <dt>Land Value</dt>
                      <dd className="font-semibold text-slate-50 tabular-nums">{inspectedInfo.landValue}/100</dd>
                    </div>
                  )}
                  {inspectedInfo.level !== null && (
                    <div className="flex justify-between">
                      <dt>Level</dt>
                      <dd className="font-semibold text-slate-50">Level {inspectedInfo.level}</dd>
                    </div>
                  )}
                  <div className="flex justify-between">
                    <dt>Elevation</dt>
                    <dd className="font-semibold text-slate-50 tabular-nums">{inspectedInfo.elevation}m</dd>
                  </div>
                </dl>

                {inspectedInfo.fixHint && (
                  <p className="mt-2.5 rounded-[12px] bg-white/8 border border-white/10 px-2.5 py-2 text-[11px] text-slate-200 leading-snug">
                    {inspectedInfo.fixHint}
                  </p>
                )}
              </motion.aside>
            )}
          </AnimatePresence>
        </div>

        {/* BOTTOM DOCK */}
        <footer className="w-full max-w-[980px] mx-auto flex flex-col items-center gap-1.5 relative">
          {/* Touch/non-cursor fallback pill */}
          {livePreviewCount > 0 && !cursorPillStyle && (
            <div
              className={`pointer-events-none rounded-[12px] px-3 py-1 text-xs font-bold shadow border ${
                livePreviewValid
                  ? 'bg-[#0b1426]/90 text-slate-50 border-[#2dd4bf]/45'
                  : 'bg-rose-950/92 text-rose-100 border-rose-400/60'
              }`}
            >
              {previewPillLabel}
            </div>
          )}

          {/* Hover/Focus Tool Tooltip Preview */}
          <AnimatePresence>
            {hoveredTool && !dockCollapsed && (
              <motion.div
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 6 }}
                transition={{ duration: 0.14 }}
                className="pointer-events-none rounded-[14px] tm-glass-elevated px-3.5 py-2 text-xs flex flex-wrap items-center gap-x-3 gap-y-0.5 max-w-lg"
              >
                <span className="font-extrabold text-slate-50">{hoveredTool.title}</span>
                <span className="font-bold text-amber-300 tabular-nums">{hoveredTool.costText}</span>
                {hoveredTool.upkeepText && (
                  <span className="font-semibold text-slate-300 tabular-nums">{hoveredTool.upkeepText}</span>
                )}
                <span className="text-slate-300">{hoveredTool.summary}</span>
              </motion.div>
            )}
          </AnimatePresence>

          <button
            type="button"
            onClick={() => {
              playTick();
              setDockCollapsed((c) => !c);
            }}
            aria-expanded={!dockCollapsed}
            className="pointer-events-auto min-h-[34px] px-3.5 rounded-full tm-glass text-[11px] font-bold text-slate-200 hover:bg-white/14 cursor-pointer transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2dd4bf]"
          >
            {dockCollapsed ? '▲ Show Tools' : '▼ Hide Tools'}
          </button>

          <AnimatePresence initial={false}>
            {!dockCollapsed && (
              <motion.div
                initial={{ opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 16 }}
                transition={{ type: 'spring', stiffness: 360, damping: 32 }}
                className="pointer-events-auto w-full rounded-[20px] tm-glass p-2.5 space-y-2"
              >
                {/* Contextual Sub-row */}
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-white/12 overflow-x-auto no-scrollbar">
                  {category === 'roads' && (
                    <div className="flex flex-nowrap sm:flex-wrap items-center gap-1.5">
                      {ROAD_OPTIONS.map((opt) => {
                        const active = roadMode === opt.id;
                        const unlocked = isMilestoneUnlocked(unlockedMilestones, opt.milestone);
                        const hoverMeta: ToolHoverMeta = {
                          title: opt.label,
                          costText: `$${opt.cost}/cell`,
                          upkeepText: `$${opt.upkeep.toFixed(1)}/mo upkeep`,
                          summary: unlocked
                            ? opt.hint
                            : `Unlocks at ${getMilestoneRequirementLabel(opt.milestone)}`,
                        };
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => {
                              playTick();
                              onSelectRoadMode(opt.id);
                            }}
                            onMouseEnter={() => setHoveredTool(hoverMeta)}
                            onMouseLeave={() => setHoveredTool(null)}
                            onFocus={() => setHoveredTool(hoverMeta)}
                            onBlur={() => setHoveredTool(null)}
                            aria-pressed={active}
                            className={`min-h-[44px] px-3 rounded-[12px] text-xs font-bold transition cursor-pointer flex items-center gap-1.5 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2dd4bf] ${
                              !unlocked
                                ? 'bg-white/5 text-slate-400 border border-dashed border-white/25'
                                : active
                                  ? 'bg-[#2dd4bf] text-slate-950 shadow-sm'
                                  : 'bg-white/8 text-slate-100 hover:bg-white/16'
                            }`}
                          >
                            <AssetIcon
                              name={opt.id === 'highway' ? 'avenue' : opt.id}
                              assetIcons={assetIcons}
                              className="w-4 h-4 shrink-0"
                              fallback={null}
                            />
                            <span>
                              {opt.label} (${opt.cost})
                            </span>
                            {!unlocked && (
                              <span className="text-[10px] font-semibold">
                                Req: {getMilestoneRequirementLabel(opt.milestone)}
                              </span>
                            )}
                          </button>
                        );
                      })}
                      <button
                        type="button"
                        disabled
                        aria-disabled="true"
                        data-testid="bus-stop-stub-btn"
                        title="Bus Stop — Coming soon"
                        className="min-h-[44px] px-3 rounded-[12px] text-xs font-bold border border-dashed border-white/20 bg-white/5 text-slate-400 cursor-not-allowed flex items-center gap-1.5 shrink-0"
                      >
                        <span>Bus Stop (${COST_BUS_STOP_STUB})</span>
                        <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] font-semibold text-slate-300">
                          Coming soon
                        </span>
                      </button>
                    </div>
                  )}

                  {category === 'zones' && (
                    <div className="flex flex-wrap items-center justify-between gap-2 w-full">
                      <div className="flex flex-nowrap sm:flex-wrap items-center gap-1.5 overflow-x-auto no-scrollbar">
                        {ZONE_OPTIONS.map((opt) => {
                          const active = zoneType === opt.id;
                          const unlocked = isMilestoneUnlocked(unlockedMilestones, opt.milestone);
                          const hoverMeta: ToolHoverMeta = {
                            title: opt.label,
                            costText: 'Free zoning',
                            summary: unlocked
                              ? opt.hint
                              : `Unlocks at ${getMilestoneRequirementLabel(opt.milestone)}`,
                          };
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => {
                                playTick();
                                onSelectZoneType(opt.id);
                              }}
                              onMouseEnter={() => setHoveredTool(hoverMeta)}
                              onMouseLeave={() => setHoveredTool(null)}
                              onFocus={() => setHoveredTool(hoverMeta)}
                              onBlur={() => setHoveredTool(null)}
                              aria-pressed={active}
                              className={`min-h-[44px] px-2.5 rounded-[12px] text-xs font-bold flex items-center gap-1.5 transition cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2dd4bf] ${
                                !unlocked
                                  ? 'bg-white/5 text-slate-400 border border-dashed border-white/25'
                                  : active
                                    ? 'bg-[#2dd4bf] text-slate-950 shadow-sm'
                                    : 'bg-white/8 text-slate-100 hover:bg-white/16'
                              }`}
                            >
                              <AssetThumb
                                id={getZoneThumbId(opt.id)}
                                assetFiles={assetFiles}
                                alt={opt.label}
                                className="w-6 h-6 rounded"
                                swatch={opt.swatch}
                              />
                              <ZonePatternBadge zoneType={opt.id} />
                              <span>{opt.label}</span>
                              {!unlocked && (
                                <span className="text-[10px] font-semibold">
                                  ({getMilestoneRequirementLabel(opt.milestone)})
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            playTick();
                            onSelectZonePaintMode('brush');
                          }}
                          aria-pressed={zonePaintMode === 'brush'}
                          className={`min-h-[40px] px-2.5 rounded-[11px] text-xs font-bold cursor-pointer transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2dd4bf] ${
                            zonePaintMode === 'brush'
                              ? 'bg-[#2dd4bf] text-slate-950'
                              : 'bg-white/8 text-slate-200 hover:bg-white/16'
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
                          aria-pressed={zonePaintMode === 'rectangle'}
                          className={`min-h-[40px] px-2.5 rounded-[11px] text-xs font-bold cursor-pointer transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2dd4bf] ${
                            zonePaintMode === 'rectangle'
                              ? 'bg-[#2dd4bf] text-slate-950'
                              : 'bg-white/8 text-slate-200 hover:bg-white/16'
                          }`}
                        >
                          Rect
                        </button>
                        {zonePaintMode === 'brush' && (
                          <div className="flex items-center gap-1 ml-1">
                            {[1, 2, 3].map((sz) => (
                              <button
                                key={sz}
                                type="button"
                                onClick={() => {
                                  playTick();
                                  onSelectBrushSize(sz);
                                }}
                                aria-pressed={brushSize === sz}
                                className={`min-h-[40px] min-w-[38px] rounded-[11px] text-xs font-bold cursor-pointer transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2dd4bf] ${
                                  brushSize === sz
                                    ? 'bg-[#2dd4bf] text-slate-950'
                                    : 'bg-white/8 text-slate-200 hover:bg-white/16'
                                }`}
                              >
                                {sz === 1 ? '1x1' : sz === 2 ? '3x3' : '5x5'}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {(category === 'utilities' || category === 'services' || category === 'parks') && (
                    <div className="flex flex-nowrap sm:flex-wrap items-center gap-1.5 w-full overflow-x-auto no-scrollbar">
                      {facilityItems.map((id) => {
                        const def = FACILITY_DEFS[id];
                        const unlocked = isMilestoneUnlocked(unlockedMilestones, def.milestone);
                        const active = facilityType === id;
                        const hoverMeta: ToolHoverMeta = {
                          title: def.label,
                          costText: `$${def.cost}`,
                          upkeepText: def.upkeep > 0 ? `$${def.upkeep}/mo upkeep` : 'No upkeep',
                          summary: unlocked
                            ? def.summary
                            : `Unlocks at ${getMilestoneRequirementLabel(def.milestone)}`,
                        };
                        return (
                          <button
                            key={id}
                            type="button"
                            onClick={() => {
                              playTick();
                              onSelectFacilityType(id);
                            }}
                            onMouseEnter={() => setHoveredTool(hoverMeta)}
                            onMouseLeave={() => setHoveredTool(null)}
                            onFocus={() => setHoveredTool(hoverMeta)}
                            onBlur={() => setHoveredTool(null)}
                            aria-pressed={active}
                            title={def.summary}
                            className={`min-h-[46px] px-2.5 py-1 rounded-[12px] text-left transition cursor-pointer flex items-center gap-2 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2dd4bf] ${
                              !unlocked
                                ? 'bg-white/5 text-slate-400 border border-dashed border-white/25'
                                : active
                                  ? 'bg-[#2dd4bf] text-slate-950 shadow-sm'
                                  : 'bg-white/8 text-slate-100 hover:bg-white/16'
                            }`}
                          >
                            <AssetThumb
                              id={getFacilityThumbId(id)}
                              assetFiles={assetFiles}
                              alt={def.label}
                              className="w-7 h-7 rounded-lg"
                            />
                            <div>
                              <div className="text-xs font-extrabold">
                                {def.label} (${def.cost})
                              </div>
                              <div className={`text-[10px] ${active && unlocked ? 'text-slate-900 font-semibold' : 'text-slate-300'}`}>
                                {unlocked ? def.summary : `Req: ${getMilestoneRequirementLabel(def.milestone)}`}
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {category === 'bulldoze' && (
                    <div className="flex flex-wrap items-center justify-between gap-2 w-full">
                      <span className="text-xs font-medium text-slate-200">
                        Drag or click to clear buildings, facilities, zones &amp; roads (50% refund).
                      </span>
                      <div className="flex items-center gap-1">
                        {[1, 2, 3].map((sz) => (
                          <button
                            key={sz}
                            type="button"
                            onClick={() => {
                              playTick();
                              onSelectBrushSize(sz);
                            }}
                            aria-pressed={brushSize === sz}
                            className={`min-h-[40px] min-w-[38px] rounded-[11px] text-xs font-bold cursor-pointer transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2dd4bf] ${
                              brushSize === sz
                                ? 'bg-rose-500 text-white'
                                : 'bg-white/8 text-slate-200 hover:bg-white/16'
                            }`}
                          >
                            {sz === 1 ? '1x1' : sz === 2 ? '3x3' : '5x5'}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {category === 'info' && (
                    <div className="w-full py-1 px-2 text-xs text-slate-200">
                      Tap any building, facility, road, or tile on the map to inspect utilities, happiness, land value, and upgrade hints.
                    </div>
                  )}
                </div>

                {/* Primary Dock Category Tabs (horizontal scroll on narrow screens, 7-col grid on sm+) */}
                <nav
                  aria-label="Build categories"
                  className="flex sm:grid sm:grid-cols-7 gap-1.5 overflow-x-auto no-scrollbar"
                >
                  {CATEGORIES.map(({ id, label, assetIcon, Icon }) => {
                    const active = category === id;
                    const isBulldoze = id === 'bulldoze';
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => {
                          playTick();
                          onSelectCategory(id);
                        }}
                        aria-pressed={active}
                        className={`relative min-h-[46px] min-w-[82px] sm:min-w-0 px-2.5 py-1.5 rounded-[13px] flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-1.5 text-[11px] sm:text-xs font-extrabold transition cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2dd4bf] ${
                          active
                            ? isBulldoze
                              ? 'text-white'
                              : 'text-slate-950'
                            : 'bg-white/6 text-slate-200 hover:bg-white/14'
                        }`}
                      >
                        {active && (
                          <motion.div
                            layoutId="dock-active-pill"
                            transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                            className={`absolute inset-0 rounded-[13px] ${
                              isBulldoze ? 'bg-rose-600' : 'bg-[#2dd4bf]'
                            }`}
                          />
                        )}
                        <span className="relative z-10 inline-flex items-center gap-1 sm:gap-1.5">
                          <AssetIcon
                            name={assetIcon}
                            assetIcons={assetIcons}
                            className="w-4 h-4 shrink-0"
                            fallback={<Icon className="w-4 h-4 shrink-0" />}
                          />
                          <span>{label}</span>
                        </span>
                      </button>
                    );
                  })}
                </nav>
              </motion.div>
            )}
          </AnimatePresence>
        </footer>

        {/* BUDGET MODAL */}
        <AnimatePresence>
          {budgetOpen && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-sm p-2 sm:p-4 pointer-events-auto"
              role="dialog"
              aria-modal="true"
              aria-labelledby="budget-dialog-title"
              onClick={(e) => {
                if (e.target === e.currentTarget) setBudgetOpen(false);
              }}
            >
              <motion.div
                initial={{ opacity: 0, y: 18, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 18, scale: 0.98 }}
                transition={{ duration: 0.2 }}
                className="w-full max-w-md rounded-t-[20px] sm:rounded-[20px] tm-glass-elevated p-5 space-y-4 max-h-[85dvh] overflow-y-auto"
              >
                <div className="flex items-center justify-between">
                  <div>
                    <h2 id="budget-dialog-title" className="text-lg font-extrabold text-slate-50">
                      City Budget &amp; Taxes
                    </h2>
                    <p className="text-xs text-slate-300">
                      Mode: {mode === 'classic' ? 'Classic' : 'Relaxed'}
                      {sandbox ? ' · Sandbox Unlimited' : ''}
                      {mode === 'classic' && negativeMonths > 0 ? ` · ${negativeMonths}/3 mo debt` : ''}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      playTick();
                      setBudgetOpen(false);
                    }}
                    aria-label="Close budget panel"
                    className="min-h-[40px] min-w-[40px] rounded-[12px] bg-white/10 text-slate-200 hover:bg-white/20 flex items-center justify-center cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2dd4bf]"
                  >
                    <CloseIcon className="w-4 h-4" />
                  </button>
                </div>

                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="rounded-[12px] bg-emerald-500/15 p-2.5 border border-emerald-400/30">
                    <div className="text-[11px] font-semibold text-emerald-300">Income/mo</div>
                    <div className="text-sm font-extrabold text-emerald-200 tabular-nums">
                      +${metrics.monthlyIncome.toLocaleString()}
                    </div>
                  </div>
                  <div className="rounded-[12px] bg-rose-500/15 p-2.5 border border-rose-400/30">
                    <div className="text-[11px] font-semibold text-rose-300">Expenses/mo</div>
                    <div className="text-sm font-extrabold text-rose-200 tabular-nums">
                      -${metrics.monthlyExpenses.toLocaleString()}
                    </div>
                  </div>
                  <div className="rounded-[12px] bg-white/8 p-2.5 border border-white/15">
                    <div className="text-[11px] font-semibold text-slate-300">Net/mo</div>
                    <div
                      className={`text-sm font-extrabold tabular-nums ${
                        netCashflow >= 0 ? 'text-emerald-300' : 'text-rose-300'
                      }`}
                    >
                      {netCashflow >= 0 ? `+$${netCashflow}` : `-$${Math.abs(netCashflow)}`}
                    </div>
                  </div>
                </div>

                <div className="space-y-2.5">
                  {[
                    { key: 'residential' as const, label: 'Residential Tax', val: taxRates.residential },
                    { key: 'commercial' as const, label: 'Commercial Tax', val: taxRates.commercial },
                    { key: 'industrial' as const, label: 'Industrial Tax', val: taxRates.industrial },
                  ].map((t) => (
                    <div key={t.key} className="space-y-1">
                      <div className="flex justify-between text-xs font-semibold text-slate-200">
                        <label htmlFor={`tax-${t.key}`}>{t.label}</label>
                        <span className="tabular-nums font-bold text-[#2dd4bf]">{t.val}%</span>
                      </div>
                      <input
                        id={`tax-${t.key}`}
                        type="range"
                        min={0}
                        max={20}
                        step={1}
                        value={t.val}
                        onChange={(e) =>
                          onSetTaxRates({
                            ...taxRates,
                            [t.key]: Number(e.target.value),
                          })
                        }
                        className="w-full city-slider"
                      />
                    </div>
                  ))}

                  <div className="space-y-1 pt-2 border-t border-white/12">
                    <div className="flex justify-between text-xs font-semibold text-slate-200">
                      <label htmlFor="service-budget-slider">Service Funding</label>
                      <span className="tabular-nums font-bold text-[#2dd4bf]">{serviceBudgetPct}%</span>
                    </div>
                    <input
                      id="service-budget-slider"
                      type="range"
                      min={50}
                      max={150}
                      step={5}
                      value={serviceBudgetPct}
                      onChange={(e) => onSetServiceBudgetPct(Number(e.target.value))}
                      className="w-full city-slider"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs font-semibold text-slate-200">
                    <span>12-Month Cashflow</span>
                    <span className="text-[11px]">
                      <span className="text-emerald-300 font-bold">Income</span> vs{' '}
                      <span className="text-rose-300 font-bold">Expenses</span>
                    </span>
                  </div>
                  <BudgetChartCanvas history={budgetHistory} />
                </div>

                <label className="flex items-center justify-between min-h-[48px] rounded-[12px] border border-white/15 bg-white/6 px-3 py-2 cursor-pointer">
                  <div>
                    <div className="text-xs font-bold text-slate-100">Sandbox Unlimited Money</div>
                    <div className="text-[11px] text-slate-300">Toggle anytime during play</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={sandbox}
                    onChange={(e) => {
                      playTick();
                      onSetModeAndSandbox(mode, e.target.checked);
                    }}
                    className="w-5 h-5 accent-[#2dd4bf] cursor-pointer"
                  />
                </label>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* CITY STATS & MILESTONES MODAL */}
        <AnimatePresence>
          {statsOpen && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-sm p-2 sm:p-4 pointer-events-auto"
              role="dialog"
              aria-modal="true"
              aria-labelledby="stats-dialog-title"
              onClick={(e) => {
                if (e.target === e.currentTarget) setStatsOpen(false);
              }}
            >
              <motion.div
                initial={{ opacity: 0, y: 18, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 18, scale: 0.98 }}
                transition={{ duration: 0.2 }}
                className="w-full max-w-md rounded-t-[20px] sm:rounded-[20px] tm-glass-elevated p-5 space-y-4 max-h-[85dvh] overflow-y-auto"
              >
                <div className="flex items-center justify-between">
                  <div>
                    <h2 id="stats-dialog-title" className="text-lg font-extrabold text-slate-50">
                      City Stats &amp; Progression
                    </h2>
                    <p className="text-xs text-slate-300">
                      Tier: <span className="font-bold text-[#2dd4bf]">{currentMilestone.name}</span>
                      {nextMilestone
                        ? ` · Next: ${nextMilestone.name} (${nextMilestone.population.toLocaleString()} pop)`
                        : ' · Max Tier Reached'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      playTick();
                      setStatsOpen(false);
                    }}
                    aria-label="Close city stats"
                    className="min-h-[40px] min-w-[40px] rounded-[12px] bg-white/10 text-slate-200 hover:bg-white/20 flex items-center justify-center cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2dd4bf]"
                  >
                    <CloseIcon className="w-4 h-4" />
                  </button>
                </div>

                <dl className="grid grid-cols-2 gap-2 text-xs">
                  <div className="rounded-[12px] bg-white/6 p-2.5 border border-white/12">
                    <dt className="text-slate-300">Population / Capacity</dt>
                    <dd className="text-sm font-bold text-slate-50 tabular-nums">
                      {metrics.population.toLocaleString()} / {metrics.housingCapacity.toLocaleString()}
                    </dd>
                  </div>
                  <div className="rounded-[12px] bg-white/6 p-2.5 border border-white/12">
                    <dt className="text-slate-300">Unemployment</dt>
                    <dd className="text-sm font-bold text-slate-50 tabular-nums">
                      {metrics.unemploymentPct}%
                    </dd>
                  </div>
                  <div className="rounded-[12px] bg-white/6 p-2.5 border border-white/12">
                    <dt className="text-slate-300">Reachable / Total Jobs</dt>
                    <dd className="text-sm font-bold text-slate-50 tabular-nums">
                      {metrics.reachableJobs.toLocaleString()} / {metrics.jobs.toLocaleString()}
                    </dd>
                  </div>
                  <div className="rounded-[12px] bg-white/6 p-2.5 border border-white/12">
                    <dt className="text-slate-300">Happiness</dt>
                    <dd className="text-sm font-bold text-slate-50 tabular-nums">
                      {metrics.happiness}%
                    </dd>
                  </div>
                  <div className="rounded-[12px] bg-amber-500/15 p-2.5 border border-amber-400/35">
                    <dt className="text-amber-300">Power Cap / Demand</dt>
                    <dd className="text-sm font-bold text-amber-200 tabular-nums">
                      {metrics.powerCapacity} / {metrics.powerDemand}
                    </dd>
                  </div>
                  <div className="rounded-[12px] bg-sky-500/15 p-2.5 border border-sky-400/35">
                    <dt className="text-sky-300">Water Cap / Demand</dt>
                    <dd className="text-sm font-bold text-sky-200 tabular-nums">
                      {metrics.waterCapacity} / {metrics.waterDemand}
                    </dd>
                  </div>
                </dl>

                <div className="space-y-1.5">
                  <div className="text-xs font-bold text-slate-200">Milestones</div>
                  {MILESTONES.map((m) => {
                    const done = unlockedMilestones.includes(m.id);
                    return (
                      <div
                        key={m.id}
                        className={`rounded-[12px] border px-3 py-2 text-xs ${
                          done
                            ? 'border-[#2dd4bf]/45 bg-[#2dd4bf]/14 text-slate-50'
                            : 'border-white/12 bg-white/5 text-slate-300'
                        }`}
                      >
                        <div className="flex justify-between items-center font-bold">
                          <span className="inline-flex items-center gap-1.5">
                            <AssetIcon
                              name={`milestone-${m.id}`}
                              assetIcons={assetIcons}
                              className="w-4 h-4 shrink-0"
                              fallback={null}
                            />
                            <span>
                              {done ? '✓ ' : ''}
                              {m.name}
                            </span>
                          </span>
                          <span className="tabular-nums">{m.population.toLocaleString()} pop</span>
                        </div>
                        <div className="text-[11px] text-slate-300 mt-0.5">{m.unlockSummary}</div>
                      </div>
                    );
                  })}
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* NEW MAP DIALOG */}
        <AnimatePresence>
          {newMapOpen && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-sm p-2 sm:p-4 pointer-events-auto"
              role="dialog"
              aria-modal="true"
              aria-labelledby="new-map-title"
              onClick={(e) => {
                if (e.target === e.currentTarget) setNewMapOpen(false);
              }}
            >
              <motion.form
                initial={{ opacity: 0, y: 18, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 18, scale: 0.98 }}
                transition={{ duration: 0.2 }}
                onSubmit={handleConfirmNewMap}
                className="w-full max-w-sm rounded-t-[20px] sm:rounded-[20px] tm-glass-elevated p-6 space-y-4 max-h-[85dvh] overflow-y-auto"
              >
                <div>
                  <h2 id="new-map-title" className="text-lg font-extrabold text-slate-50">
                    New Valley Map
                  </h2>
                  <p className="text-xs text-slate-300 mt-1">
                    Choose a map seed, simulation mode, and optional sandbox budget.
                  </p>
                </div>

                <div>
                  <label
                    htmlFor="map-seed-input"
                    className="block text-xs font-semibold text-slate-200 mb-1.5"
                  >
                    Map Seed
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      id="map-seed-input"
                      type="text"
                      maxLength={48}
                      value={seedInput}
                      onChange={(e) => setSeedInput(e.target.value)}
                      placeholder="cedar-101"
                      className="flex-1 min-h-[44px] rounded-[12px] border border-white/20 bg-white/8 px-3 text-sm text-slate-50 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-[#2dd4bf]"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        playTick();
                        setSeedInput(generateRandomSeed());
                      }}
                      aria-label="Randomize seed"
                      title="Random Seed"
                      className="min-h-[44px] min-w-[44px] rounded-[12px] border border-white/20 bg-white/10 flex items-center justify-center text-slate-100 hover:bg-white/20 cursor-pointer"
                    >
                      <DiceIcon className="w-5 h-5" />
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      playTick();
                      setNewMapMode('relaxed');
                    }}
                    aria-pressed={newMapMode === 'relaxed'}
                    className={`min-h-[44px] rounded-[12px] border px-3 text-xs font-bold cursor-pointer ${
                      newMapMode === 'relaxed'
                        ? 'border-[#2dd4bf] bg-[#2dd4bf] text-slate-950'
                        : 'border-white/15 bg-white/6 text-slate-200 hover:bg-white/12'
                    }`}
                  >
                    Relaxed
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      playTick();
                      setNewMapMode('classic');
                    }}
                    aria-pressed={newMapMode === 'classic'}
                    className={`min-h-[44px] rounded-[12px] border px-3 text-xs font-bold cursor-pointer ${
                      newMapMode === 'classic'
                        ? 'border-[#2dd4bf] bg-[#2dd4bf] text-slate-950'
                        : 'border-white/15 bg-white/6 text-slate-200 hover:bg-white/12'
                    }`}
                  >
                    Classic
                  </button>
                </div>

                <label className="flex items-center justify-between min-h-[48px] rounded-[12px] border border-white/15 bg-white/6 px-3 py-2 cursor-pointer">
                  <span className="text-xs font-bold text-slate-100">Sandbox (Unlimited Money)</span>
                  <input
                    type="checkbox"
                    checked={newMapSandbox}
                    onChange={(e) => {
                      playTick();
                      setNewMapSandbox(e.target.checked);
                    }}
                    className="w-5 h-5 accent-[#2dd4bf] cursor-pointer"
                  />
                </label>

                <div className="flex items-center justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      playTick();
                      setNewMapOpen(false);
                    }}
                    className="min-h-[44px] px-4 rounded-[12px] border border-white/15 bg-white/8 text-xs font-bold text-slate-100 hover:bg-white/16 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="min-h-[44px] px-5 rounded-[12px] bg-[#2dd4bf] text-xs font-extrabold text-slate-950 hover:bg-[#5eead4] cursor-pointer"
                  >
                    Generate Map
                  </button>
                </div>
              </motion.form>
            </motion.div>
          )}
        </AnimatePresence>

        {/* SETTINGS & KEYBOARD SHORTCUTS MODAL */}
        <AnimatePresence>
          {settingsOpen && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-sm p-2 sm:p-4 pointer-events-auto"
              role="dialog"
              aria-modal="true"
              aria-labelledby="settings-dialog-title"
              onClick={(e) => {
                if (e.target === e.currentTarget) setSettingsOpen(false);
              }}
            >
              <motion.div
                initial={{ opacity: 0, y: 18, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 18, scale: 0.98 }}
                transition={{ duration: 0.2 }}
                className="w-full max-w-lg rounded-t-[20px] sm:rounded-[20px] tm-glass-elevated p-5 space-y-4 max-h-[85dvh] overflow-y-auto"
              >
                <div className="flex items-center justify-between">
                  <div>
                    <h2 id="settings-dialog-title" className="text-lg font-extrabold text-slate-50">
                      Settings &amp; Controls
                    </h2>
                    <p className="text-xs text-slate-300">
                      Visual quality, weather, traffic rules, audio, and shortcuts
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      playTick();
                      setSettingsOpen(false);
                    }}
                    aria-label="Close settings panel"
                    className="min-h-[44px] min-w-[44px] rounded-[12px] bg-white/10 text-slate-200 hover:bg-white/20 flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2dd4bf] cursor-pointer"
                  >
                    <CloseIcon className="w-4 h-4" />
                  </button>
                </div>

                {/* Quality Preset */}
                <div>
                  <span className="block text-xs font-bold text-slate-200 mb-1.5">
                    Graphics Quality
                  </span>
                  <div className="grid grid-cols-4 gap-1.5">
                    {(
                      [
                        { id: 'auto', label: 'Auto' },
                        { id: 'low', label: 'Low' },
                        { id: 'medium', label: 'Medium' },
                        { id: 'high', label: 'High' },
                      ] as Array<{ id: QualityPreset; label: string }>
                    ).map((q) => (
                      <button
                        key={q.id}
                        type="button"
                        onClick={() => {
                          playTick();
                          onUpdateSettings({ quality: q.id });
                        }}
                        aria-pressed={settings.quality === q.id}
                        className={`min-h-[44px] rounded-[12px] border text-xs font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2dd4bf] cursor-pointer transition ${
                          settings.quality === q.id
                            ? 'border-[#2dd4bf] bg-[#2dd4bf] text-slate-950'
                            : 'border-white/15 bg-white/6 text-slate-200 hover:bg-white/14'
                        }`}
                      >
                        {q.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Textures Toggle */}
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-xs font-bold text-slate-200">Textures</span>
                    <span className="text-[11px] text-slate-400">Auto: on for Medium and up</span>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        { id: 'auto', label: 'Auto' },
                        { id: 'on', label: 'On' },
                        { id: 'off', label: 'Off' },
                      ] as Array<{ id: TextureSetting; label: string }>
                    ).map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        data-testid={`textures-toggle-${t.id}`}
                        onClick={() => {
                          playTick();
                          onUpdateSettings({ textures: t.id });
                        }}
                        aria-pressed={settings.textures === t.id}
                        className={`min-h-[44px] rounded-[12px] border text-xs font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2dd4bf] cursor-pointer transition ${
                          settings.textures === t.id
                            ? 'border-[#2dd4bf] bg-[#2dd4bf] text-slate-950'
                            : 'border-white/15 bg-white/6 text-slate-200 hover:bg-white/14'
                        }`}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Weather & Lane Side */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <span className="block text-xs font-bold text-slate-200 mb-1.5">
                      Weather
                    </span>
                    <div className="grid grid-cols-3 gap-1.5">
                      {(
                        [
                          { id: 'clear', label: 'Clear' },
                          { id: 'rain', label: 'Rain' },
                          { id: 'fog', label: 'Fog' },
                        ] as Array<{ id: WeatherType; label: string }>
                      ).map((w) => (
                        <button
                          key={w.id}
                          type="button"
                          onClick={() => {
                            playTick();
                            onUpdateSettings({ weather: w.id });
                          }}
                          aria-pressed={settings.weather === w.id}
                          className={`min-h-[44px] rounded-[12px] border text-xs font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2dd4bf] cursor-pointer transition ${
                            settings.weather === w.id
                              ? 'border-[#2dd4bf] bg-[#2dd4bf] text-slate-950'
                              : 'border-white/15 bg-white/6 text-slate-200 hover:bg-white/14'
                          }`}
                        >
                          {w.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <span className="block text-xs font-bold text-slate-200 mb-1.5">
                      Driving Lane Side
                    </span>
                    <div className="grid grid-cols-2 gap-1.5">
                      {(
                        [
                          { id: 'right', label: 'Right-Hand' },
                          { id: 'left', label: 'Left-Hand' },
                        ] as Array<{ id: DriveSide; label: string }>
                      ).map((d) => (
                        <button
                          key={d.id}
                          type="button"
                          onClick={() => {
                            playTick();
                            onUpdateSettings({ driveSide: d.id });
                          }}
                          aria-pressed={settings.driveSide === d.id}
                          className={`min-h-[44px] rounded-[12px] border text-xs font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2dd4bf] cursor-pointer transition ${
                            settings.driveSide === d.id
                              ? 'border-[#2dd4bf] bg-[#2dd4bf] text-slate-950'
                              : 'border-white/15 bg-white/6 text-slate-200 hover:bg-white/14'
                          }`}
                        >
                          {d.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Sim Speed inside Settings */}
                <div>
                  <span className="block text-xs font-bold text-slate-200 mb-1.5">
                    Simulation Speed ({trafficStats.activeVehicles} vehicles · {trafficStats.activePedestrians} pedestrians)
                  </span>
                  <div className="grid grid-cols-4 gap-1.5">
                    {speedButtons.map((btn) => (
                      <button
                        key={btn.speed}
                        type="button"
                        onClick={() => {
                          playTick();
                          onSetSimSpeed(btn.speed);
                        }}
                        aria-pressed={simSpeed === btn.speed}
                        className={`min-h-[44px] rounded-[12px] border text-xs font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2dd4bf] cursor-pointer transition ${
                          simSpeed === btn.speed
                            ? 'border-[#2dd4bf] bg-[#2dd4bf] text-slate-950'
                            : 'border-white/15 bg-white/6 text-slate-200 hover:bg-white/14'
                        }`}
                      >
                        {btn.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Visual & Accessibility Toggles */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <label className="flex items-center justify-between min-h-[48px] rounded-[12px] border border-white/15 bg-white/6 px-3 py-2 cursor-pointer">
                    <div>
                      <div className="text-xs font-bold text-slate-100">Miniature Look</div>
                      <div className="text-[11px] text-slate-300">Tilt-shift depth &amp; warmth</div>
                    </div>
                    <input
                      type="checkbox"
                      checked={settings.miniatureLook}
                      onChange={(e) => {
                        playTick();
                        onUpdateSettings({ miniatureLook: e.target.checked });
                      }}
                      className="w-5 h-5 accent-[#2dd4bf] cursor-pointer"
                    />
                  </label>

                  <label className="flex items-center justify-between min-h-[48px] rounded-[12px] border border-white/15 bg-white/6 px-3 py-2 cursor-pointer">
                    <div>
                      <div className="text-xs font-bold text-slate-100">Reduce Motion</div>
                      <div className="text-[11px] text-slate-300">Soften waves &amp; UI springs</div>
                    </div>
                    <input
                      type="checkbox"
                      checked={settings.reduceMotion}
                      onChange={(e) => {
                        playTick();
                        onUpdateSettings({ reduceMotion: e.target.checked });
                      }}
                      className="w-5 h-5 accent-[#2dd4bf] cursor-pointer"
                    />
                  </label>
                </div>

                {/* Audio Mute + Volume Slider */}
                <div className="rounded-[12px] border border-white/15 bg-white/6 p-3 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-bold text-slate-100">Procedural Audio</div>
                      <div className="text-[11px] text-slate-300">City hum, rain, birds &amp; crickets</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        playTick();
                        onToggleMute();
                      }}
                      aria-pressed={muted}
                      className={`min-h-[44px] px-3.5 rounded-[12px] text-xs font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2dd4bf] cursor-pointer transition ${
                        muted
                          ? 'bg-white/15 text-slate-200'
                          : 'bg-[#2dd4bf] text-slate-950'
                      }`}
                    >
                      {muted ? 'Muted' : 'Sound On'}
                    </button>
                  </div>
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs font-semibold text-slate-200">
                      <label htmlFor="settings-volume-slider">Master Volume</label>
                      <span className="tabular-nums font-bold text-[#2dd4bf]">{Math.round(volume * 100)}%</span>
                    </div>
                    <input
                      id="settings-volume-slider"
                      type="range"
                      min={0}
                      max={100}
                      step={5}
                      value={Math.round(volume * 100)}
                      onChange={(e) => onSetVolume(Number(e.target.value) / 100)}
                      className="w-full city-slider"
                    />
                  </div>
                </div>

                {/* Keyboard Shortcuts Help Card */}
                <div className="rounded-[12px] border border-white/15 bg-white/6 p-3 space-y-2">
                  <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-200">
                    Keyboard &amp; Mouse Shortcuts
                  </h3>
                  <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs text-slate-200">
                    <div className="flex justify-between">
                      <span className="font-semibold">WASD / Arrows</span>
                      <span className="text-slate-400">Pan camera</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="font-semibold">Q / E</span>
                      <span className="text-slate-400">Rotate camera</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="font-semibold">Right-drag</span>
                      <span className="text-slate-400">Orbit view</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="font-semibold">Scroll / Pinch</span>
                      <span className="text-slate-400">Zoom in/out</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="font-semibold">Space</span>
                      <span className="text-slate-400">Pause / Play</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="font-semibold">1 / 2 / 3</span>
                      <span className="text-slate-400">Sim speed</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="font-semibold">Ctrl/Cmd+Z</span>
                      <span className="text-slate-400">Undo build</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="font-semibold">Esc</span>
                      <span className="text-slate-400">Cancel / Close</span>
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

import React, { useEffect, useRef, useState } from 'react';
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
  COST_HIGHWAY,
  COST_STREET,
  GAME_NAME,
  MILESTONES,
  MilestoneDef,
  MilestoneId,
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
import { ZonePaintMode, ZoneType } from '../game/zones';
import {
  BulldozeIcon,
  DiceIcon,
  HappinessFaceIcon,
  InfoIcon,
  OverlayIcon,
  ParksIcon,
  RoadCategoryIcon,
  ServicesIcon,
  UtilitiesIcon,
  ZoneCategoryIcon,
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
  inspectedInfo: InspectedCellInfo | null;
  noticeMessage: string | null;
  muted: boolean;
  devStats: DevDebugStats | null;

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
  onClearInspected: () => void;
}

const CATEGORIES: Array<{
  id: DockCategory;
  label: string;
  Icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'roads', label: 'Roads', Icon: RoadCategoryIcon },
  { id: 'zones', label: 'Zones', Icon: ZoneCategoryIcon },
  { id: 'utilities', label: 'Utilities', Icon: UtilitiesIcon },
  { id: 'services', label: 'Services', Icon: ServicesIcon },
  { id: 'parks', label: 'Parks', Icon: ParksIcon },
  { id: 'bulldoze', label: 'Bulldoze', Icon: BulldozeIcon },
  { id: 'info', label: 'Info', Icon: InfoIcon },
];

const ROAD_OPTIONS: Array<{
  id: RoadToolMode;
  label: string;
  cost: number;
  milestone: MilestoneId;
}> = [
  { id: 'street', label: 'Street', cost: COST_STREET, milestone: 'hamlet' },
  { id: 'avenue', label: 'Avenue', cost: COST_AVENUE, milestone: 'village' },
  { id: 'bridge', label: 'Bridge', cost: COST_BRIDGE, milestone: 'hamlet' },
  { id: 'highway', label: 'Highway', cost: COST_HIGHWAY, milestone: 'city' },
];

const ZONE_OPTIONS: Array<{
  id: ZoneType;
  label: string;
  swatch: string;
  milestone: MilestoneId;
}> = [
  { id: 'res_low', label: 'Res Low', swatch: '#66cc7a', milestone: 'hamlet' },
  { id: 'res_high', label: 'Res High', swatch: '#2ea04b', milestone: 'village' },
  { id: 'com_low', label: 'Com Low', swatch: '#63aef2', milestone: 'hamlet' },
  { id: 'com_high', label: 'Com High', swatch: '#2d74c7', milestone: 'village' },
  { id: 'ind', label: 'Industrial', swatch: '#e8c547', milestone: 'hamlet' },
];

function getMilestoneRequirementLabel(id: MilestoneId): string {
  const m = MILESTONES.find((item) => item.id === id);
  return m ? `${m.name} (${m.population.toLocaleString()})` : id;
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

    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, w, h);

    const padL = 38;
    const padR = 12;
    const padT = 14;
    const padB = 22;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;

    // Gridlines
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 1;
    for (let i = 0; i <= 3; i++) {
      const y = padT + (plotH * i) / 3;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(w - padR, y);
      ctx.stroke();
    }

    if (history.length === 0) {
      ctx.fillStyle = '#64748b';
      ctx.font = '11px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Monthly history records after Month 1 settles', w / 2, h / 2 + 4);
      return;
    }

    let maxVal = 100;
    for (const r of history) {
      maxVal = Math.max(maxVal, r.income, r.expenses);
    }
    maxVal = Math.ceil(maxVal / 50) * 50;

    ctx.fillStyle = '#64748b';
    ctx.font = '10px sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(`$${maxVal}`, padL - 5, padT + 4);
    ctx.fillText('$0', padL - 5, padT + plotH + 3);

    const drawSeries = (vals: number[], stroke: string) => {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 2.2;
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
        ctx.arc(x, y, 2.6, 0, Math.PI * 2);
        ctx.fill();
      });
    };

    drawSeries(
      history.map((r) => r.income),
      '#059669'
    );
    drawSeries(
      history.map((r) => r.expenses),
      '#dc2626'
    );

    ctx.fillStyle = '#475569';
    ctx.font = '10px sans-serif';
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
      className="w-full h-[130px] rounded-xl border border-slate-200 bg-slate-50"
      aria-label="Income versus Expenses over the last 12 months"
    />
  );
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
    inspectedInfo,
    noticeMessage,
    muted,
    devStats,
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
    onClearInspected,
  } = props;

  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [newMapOpen, setNewMapOpen] = useState(false);
  const [budgetOpen, setBudgetOpen] = useState(false);
  const [statsOpen, setStatsOpen] = useState(false);
  const [overlaysOpen, setOverlaysOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [titleMode, setTitleMode] = useState<GameMode>(mode);
  const [titleSandbox, setTitleSandbox] = useState<boolean>(sandbox);

  const [seedInput, setSeedInput] = useState(seed);
  const [newMapMode, setNewMapMode] = useState<GameMode>(mode);
  const [newMapSandbox, setNewMapSandbox] = useState<boolean>(sandbox);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (budgetOpen || statsOpen || newMapOpen || overlaysOpen || mobileMenuOpen) {
        setBudgetOpen(false);
        setStatsOpen(false);
        setNewMapOpen(false);
        setOverlaysOpen(false);
        setMobileMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [budgetOpen, statsOpen, newMapOpen, overlaysOpen, mobileMenuOpen]);

  if (webglError) {
    return (
      <div className="absolute inset-0 z-40 flex items-center justify-center bg-[#cde7f7] p-6">
        <div className="max-w-md rounded-2xl bg-white p-6 text-center shadow-xl border border-slate-200">
          <h1 className="text-2xl font-bold text-slate-900 mb-2">{GAME_NAME}</h1>
          <p className="text-sm text-slate-600">
            WebGL 3D rendering is unavailable in this browser environment. Please enable hardware acceleration or use a modern WebGL-capable browser.
          </p>
        </div>
      </div>
    );
  }

  if (phase === 'title') {
    return (
      <div className="absolute inset-0 z-20 flex items-center justify-center p-4 pointer-events-none">
        <div className="pointer-events-auto w-full max-w-md rounded-3xl bg-[#f8fafc]/96 p-7 text-center shadow-2xl border border-slate-200">
          <p className="text-xs font-semibold uppercase tracking-widest text-emerald-700 mb-2">
            Procedural 3D City Simulation
          </p>
          <h1 className="text-4xl font-extrabold tracking-tight text-slate-900 mb-2">
            {GAME_NAME}
          </h1>
          <p className="text-sm leading-relaxed text-slate-600 mb-5">
            Build roads, power grids, water networks, and neighborhoods across a seeded valley as your town evolves into a metropolis.
          </p>

          <div className="text-left space-y-3 mb-5">
            <div>
              <span className="block text-xs font-bold text-slate-700 mb-1.5">City Mode</span>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setTitleMode('relaxed')}
                  aria-pressed={titleMode === 'relaxed'}
                  className={`min-h-[56px] rounded-xl border p-2.5 text-left transition cursor-pointer ${
                    titleMode === 'relaxed'
                      ? 'border-emerald-700 bg-emerald-50 text-emerald-950'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <div className="text-xs font-bold">Relaxed (Default)</div>
                  <div className="text-[11px] opacity-80">Debt allowed, no abandonment</div>
                </button>
                <button
                  type="button"
                  onClick={() => setTitleMode('classic')}
                  aria-pressed={titleMode === 'classic'}
                  className={`min-h-[56px] rounded-xl border p-2.5 text-left transition cursor-pointer ${
                    titleMode === 'classic'
                      ? 'border-emerald-700 bg-emerald-50 text-emerald-950'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <div className="text-xs font-bold">Classic</div>
                  <div className="text-[11px] opacity-80">3-month debt cuts &amp; abandonment</div>
                </button>
              </div>
            </div>

            <label className="flex items-center justify-between rounded-xl border border-slate-200 bg-white px-3 py-2.5 cursor-pointer">
              <div>
                <div className="text-xs font-bold text-slate-800">Sandbox Mode</div>
                <div className="text-[11px] text-slate-500">Unlimited treasury funds</div>
              </div>
              <input
                type="checkbox"
                checked={titleSandbox}
                onChange={(e) => setTitleSandbox(e.target.checked)}
                className="w-5 h-5 accent-emerald-700 cursor-pointer"
              />
            </label>
          </div>

          <button
            type="button"
            onClick={() => onStart(titleMode, titleSandbox)}
            className="w-full min-h-[48px] rounded-2xl bg-emerald-700 px-6 py-3 text-base font-bold text-white shadow-md hover:bg-emerald-800 active:scale-[0.99] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-2 cursor-pointer"
          >
            Start Building
          </button>
          <p className="mt-4 text-xs text-slate-500">
            Right-drag to orbit · Shift-drag or WASD to pan · Scroll to zoom
          </p>
        </div>
      </div>
    );
  }

  const handleOpenNewMap = () => {
    setSeedInput(seed);
    setNewMapMode(mode);
    setNewMapSandbox(sandbox);
    setNewMapOpen(true);
  };

  const handleConfirmNewMap = (e: React.FormEvent) => {
    e.preventDefault();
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

  return (
    <div className="absolute inset-0 z-20 pointer-events-none flex flex-col justify-between p-2 sm:p-3.5">
      <input
        ref={fileInputRef}
        type="file"
        accept=".json,application/json"
        onChange={handleFileChange}
        className="hidden"
        aria-label="Import city JSON file"
      />

      {/* TOP BAR */}
      <header className="w-full max-w-7xl mx-auto pointer-events-auto relative">
        <div className="flex flex-wrap items-center justify-between gap-1.5 sm:gap-2 rounded-2xl bg-[#f8fafc]/96 px-2.5 sm:px-3 py-1.5 shadow-lg border border-slate-200">
          {/* Left stats: Treasury, Date, Pop, Happiness, R/C/I Demand Bars */}
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2.5">
            <button
              type="button"
              onClick={() => setBudgetOpen(true)}
              data-testid="hud-treasury"
              title="Open City Budget"
              className={`min-h-[38px] rounded-lg px-2 py-1 text-xs sm:text-sm font-bold border tabular-nums cursor-pointer transition ${
                sandbox
                  ? 'bg-indigo-50 text-indigo-800 border-indigo-200 hover:bg-indigo-100'
                  : treasury < 0
                    ? 'bg-red-50 text-red-700 border-red-200 hover:bg-red-100'
                    : 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
              }`}
            >
              {sandbox ? 'Sandbox ∞' : `$${treasury.toLocaleString()}`}
            </button>

            <div className="flex items-center gap-1.5 text-[11px] sm:text-xs font-semibold text-slate-700">
              <span data-testid="hud-date" className="tabular-nums">
                {dateText}
              </span>
              <span className="text-slate-300" aria-hidden="true">|</span>
              <button
                type="button"
                onClick={() => setStatsOpen(true)}
                data-testid="hud-population"
                title="Open City Stats & Milestones"
                className="min-h-[34px] px-1.5 rounded-lg hover:bg-slate-100 tabular-nums font-bold text-slate-800 cursor-pointer"
              >
                Pop {population.toLocaleString()}
              </button>
              <span className="text-slate-300 hidden sm:inline" aria-hidden="true">|</span>
              <button
                type="button"
                onClick={() => setStatsOpen(true)}
                title="City Happiness"
                data-testid="hud-happiness"
                className="min-h-[34px] px-1.5 rounded-lg hover:bg-slate-100 flex items-center gap-1 font-bold text-slate-800 cursor-pointer tabular-nums"
              >
                <HappinessFaceIcon score={metrics.happiness} className="w-4 h-4" />
                <span>{metrics.happiness}%</span>
              </button>
            </div>

            {/* 3 Vertical Centered (-1..+1) R/C/I Demand Bars */}
            <div
              className="flex items-center gap-1 rounded-lg bg-slate-100 px-1.5 sm:px-2 py-1 border border-slate-200"
              aria-label={`Demand: Residential ${Math.round(demand.residential * 100)}%, Commercial ${Math.round(demand.commercial * 100)}%, Industrial ${Math.round(demand.industrial * 100)}%`}
              title="R / C / I Demand (-100% to +100%)"
            >
              {[
                { key: 'R', val: demand.residential, pos: '#2ea04b', neg: '#b91c1c' },
                { key: 'C', val: demand.commercial, pos: '#2d74c7', neg: '#b91c1c' },
                { key: 'I', val: demand.industrial, pos: '#d9a426', neg: '#b91c1c' },
              ].map((bar) => {
                const clamped = Math.max(-1, Math.min(1, bar.val));
                const magPct = Math.round(Math.abs(clamped) * 50);
                const isPos = clamped >= 0;
                return (
                  <div key={bar.key} className="flex flex-col items-center gap-0.5">
                    <div className="relative w-2 sm:w-2.5 h-6 rounded-sm bg-slate-200 overflow-hidden">
                      <div className="absolute left-0 right-0 top-1/2 h-[1px] bg-slate-400/70" />
                      <div
                        className="absolute left-0 right-0 transition-all duration-300"
                        style={{
                          height: `${Math.max(2, magPct)}%`,
                          bottom: isPos ? '50%' : undefined,
                          top: isPos ? undefined : '50%',
                          backgroundColor: isPos ? bar.pos : bar.neg,
                        }}
                      />
                    </div>
                    <span className="text-[9px] font-bold leading-none text-slate-600">
                      {bar.key}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Right controls: Overlays, Budget, Stats, Speed, Undo/Redo, Secondary */}
          <div className="flex items-center gap-1 sm:gap-1.5">
            <div className="relative">
              <button
                type="button"
                onClick={() => setOverlaysOpen((v) => !v)}
                aria-expanded={overlaysOpen}
                aria-label="Data Overlays"
                className={`min-h-[40px] px-2.5 rounded-xl border text-xs font-bold flex items-center gap-1 cursor-pointer ${
                  overlayMode !== 'none'
                    ? 'border-emerald-700 bg-emerald-700 text-white'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <OverlayIcon className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">
                  {overlayMode === 'none'
                    ? 'Overlays'
                    : OVERLAY_OPTIONS.find((o) => o.id === overlayMode)?.label}
                </span>
              </button>

              {overlaysOpen && (
                <div
                  role="menu"
                  aria-label="Map Overlays"
                  className="absolute right-0 mt-1.5 w-44 rounded-2xl bg-white p-1.5 shadow-xl border border-slate-200 grid grid-cols-1 gap-0.5 z-40"
                >
                  {OVERLAY_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      role="menuitemradio"
                      aria-checked={overlayMode === opt.id}
                      onClick={() => {
                        onSelectOverlayMode(opt.id);
                        setOverlaysOpen(false);
                      }}
                      className={`min-h-[36px] px-2.5 rounded-xl text-left text-xs font-semibold cursor-pointer ${
                        overlayMode === opt.id
                          ? 'bg-emerald-700 text-white'
                          : 'text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => setBudgetOpen(true)}
              className="hidden sm:inline-flex min-h-[40px] px-2.5 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700 hover:bg-slate-50 items-center cursor-pointer"
            >
              Budget
            </button>
            <button
              type="button"
              onClick={() => setStatsOpen(true)}
              className="hidden sm:inline-flex min-h-[40px] px-2.5 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700 hover:bg-slate-50 items-center cursor-pointer"
            >
              Stats
            </button>

            <div className="flex items-center gap-0.5 rounded-xl bg-slate-100 p-0.5 border border-slate-200">
              {speedButtons.map((btn) => {
                const active = simSpeed === btn.speed;
                return (
                  <button
                    key={btn.speed}
                    type="button"
                    aria-label={btn.aria}
                    aria-pressed={active}
                    onClick={() => onSetSimSpeed(btn.speed)}
                    className={`min-h-[38px] px-2 rounded-lg text-[11px] sm:text-xs font-bold transition cursor-pointer ${
                      active
                        ? 'bg-emerald-700 text-white shadow-sm'
                        : 'text-slate-700 hover:bg-white'
                    }`}
                  >
                    {btn.label}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={onUndo}
              disabled={!canUndo}
              aria-label="Undo"
              title="Undo (Ctrl+Z)"
              className="hidden md:inline-flex min-h-[40px] min-w-[44px] px-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 items-center justify-center cursor-pointer"
            >
              Undo
            </button>
            <button
              type="button"
              onClick={onRedo}
              disabled={!canRedo}
              aria-label="Redo"
              title="Redo (Ctrl+Y)"
              className="hidden md:inline-flex min-h-[40px] min-w-[44px] px-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 items-center justify-center cursor-pointer"
            >
              Redo
            </button>

            <div className="hidden lg:flex items-center gap-1">
              <button
                type="button"
                onClick={onToggleDayNight}
                className="min-h-[40px] px-2.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                {nightFactor > 0.4 ? 'Night' : 'Day'}
              </button>
              <button
                type="button"
                onClick={handleOpenNewMap}
                className="min-h-[40px] px-2.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
              >
                New Map
              </button>
              <button
                type="button"
                onClick={onExportJson}
                className="min-h-[40px] px-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Export
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="min-h-[40px] px-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Import
              </button>
              <button
                type="button"
                onClick={onToggleMute}
                aria-pressed={muted}
                className="min-h-[40px] px-2.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                {muted ? 'Muted' : 'Sound'}
              </button>
            </div>

            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-expanded={mobileMenuOpen}
              aria-label="City menu"
              className="lg:hidden min-h-[40px] min-w-[44px] px-2.5 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-800 hover:bg-slate-50 cursor-pointer"
            >
              Menu
            </button>
          </div>
        </div>

        {/* Mobile / Tablet City Menu Popover */}
        {mobileMenuOpen && (
          <div className="lg:hidden absolute right-0 mt-1.5 w-56 rounded-2xl bg-white p-2 shadow-xl border border-slate-200 flex flex-col gap-1 z-30">
            <button
              type="button"
              onClick={() => {
                setBudgetOpen(true);
                setMobileMenuOpen(false);
              }}
              className="sm:hidden min-h-[44px] px-3 rounded-xl text-left text-xs font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer"
            >
              City Budget &amp; Taxes
            </button>
            <button
              type="button"
              onClick={() => {
                setStatsOpen(true);
                setMobileMenuOpen(false);
              }}
              className="sm:hidden min-h-[44px] px-3 rounded-xl text-left text-xs font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer"
            >
              City Stats &amp; Milestones
            </button>
            <div className="md:hidden grid grid-cols-2 gap-1">
              <button
                type="button"
                onClick={() => {
                  onUndo();
                  setMobileMenuOpen(false);
                }}
                disabled={!canUndo}
                className="min-h-[44px] px-3 rounded-xl text-xs font-semibold bg-slate-100 text-slate-800 disabled:opacity-40 cursor-pointer"
              >
                Undo
              </button>
              <button
                type="button"
                onClick={() => {
                  onRedo();
                  setMobileMenuOpen(false);
                }}
                disabled={!canRedo}
                className="min-h-[44px] px-3 rounded-xl text-xs font-semibold bg-slate-100 text-slate-800 disabled:opacity-40 cursor-pointer"
              >
                Redo
              </button>
            </div>
            <button
              type="button"
              onClick={() => {
                onToggleDayNight();
                setMobileMenuOpen(false);
              }}
              className="min-h-[44px] px-3 rounded-xl text-left text-xs font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer"
            >
              Time: {nightFactor > 0.4 ? 'Night (Switch to Day)' : 'Day (Switch to Night)'}
            </button>
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                handleOpenNewMap();
              }}
              className="min-h-[44px] px-3 rounded-xl text-left text-xs font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer"
            >
              New Map (Seed &amp; Mode)
            </button>
            <button
              type="button"
              onClick={() => {
                onExportJson();
                setMobileMenuOpen(false);
              }}
              className="min-h-[44px] px-3 rounded-xl text-left text-xs font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer"
            >
              Export City JSON
            </button>
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                fileInputRef.current?.click();
              }}
              className="min-h-[44px] px-3 rounded-xl text-left text-xs font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer"
            >
              Import City JSON
            </button>
            <button
              type="button"
              onClick={() => {
                onToggleMute();
                setMobileMenuOpen(false);
              }}
              className="min-h-[44px] px-3 rounded-xl text-left text-xs font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer"
            >
              Audio: {muted ? 'Muted (Unmute)' : 'Sound On (Mute)'}
            </button>
          </div>
        )}

        {/* Milestone unlock banner */}
        {milestoneBanner && (
          <div className="mt-2 flex justify-center">
            <div
              role="status"
              className="pointer-events-auto flex items-center gap-3 rounded-2xl bg-emerald-800 px-4 py-2 text-white shadow-xl border border-emerald-600"
            >
              <div>
                <div className="text-xs font-extrabold uppercase tracking-wider text-emerald-200">
                  Milestone Reached: {milestoneBanner.name}
                </div>
                <div className="text-xs">{milestoneBanner.unlockSummary}</div>
              </div>
              <button
                type="button"
                onClick={onDismissMilestoneBanner}
                aria-label="Dismiss milestone banner"
                className="min-h-[34px] min-w-[34px] rounded-lg bg-emerald-700 hover:bg-emerald-600 text-xs font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>
          </div>
        )}

        {/* Optional ?dev=1 telemetry strip */}
        {devStats && (
          <div
            data-testid="dev-overlay"
            className="mt-2 inline-flex items-center gap-3 rounded-xl bg-slate-900/90 px-3 py-1.5 text-[11px] font-mono text-emerald-300 shadow"
          >
            <span>FPS: {devStats.fps}</span>
            <span>Draws: {devStats.drawCalls}</span>
            <span>Tris: {devStats.triangles.toLocaleString()}</span>
            <span>Buildings: {buildingCount}</span>
            <span>Roads: {roadCount}</span>
            <span>Zoned: {zonedCount}</span>
          </div>
        )}

        {/* Transient notice toast */}
        {noticeMessage && (
          <div className="mt-2 flex justify-center">
            <div className="rounded-xl bg-slate-900/92 px-4 py-2 text-xs font-medium text-white shadow-lg">
              {noticeMessage}
            </div>
          </div>
        )}
      </header>

      {/* MIDDLE FLOATING CARDS: Advisor (Left) + Inspector (Right) */}
      <div className="w-full max-w-7xl mx-auto flex items-end justify-between gap-2 my-1">
        {!advisorDismissed && advisorTips.length > 0 ? (
          <aside
            aria-label="City Advisor"
            className="pointer-events-auto w-64 sm:w-72 rounded-2xl bg-[#f8fafc]/96 p-3 shadow-xl border border-slate-200 hidden sm:block"
          >
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <span className="text-[11px] font-extrabold uppercase tracking-wider text-amber-700">
                City Advisor
              </span>
              <button
                type="button"
                onClick={onDismissAdvisor}
                aria-label="Dismiss advisor"
                className="min-h-[30px] min-w-[30px] rounded-lg bg-slate-100 text-xs font-bold text-slate-600 hover:bg-slate-200 cursor-pointer"
              >
                ✕
              </button>
            </div>
            <ul className="space-y-1 text-xs text-slate-700">
              {advisorTips.map((tip, idx) => (
                <li key={idx} className="leading-snug">
                  • {tip}
                </li>
              ))}
            </ul>
          </aside>
        ) : (
          <div />
        )}

        {inspectedInfo && (
          <aside
            aria-label="Tile inspection details"
            className="pointer-events-auto w-64 sm:w-72 rounded-2xl bg-[#f8fafc]/96 p-3.5 shadow-xl border border-slate-200"
          >
            <div className="flex items-start justify-between gap-2 mb-2">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-700">
                  {inspectedInfo.subtitle}
                </p>
                <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  <span>{inspectedInfo.title}</span>
                  {inspectedInfo.abandoned && (
                    <span className="rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-bold text-red-700">
                      Abandoned
                    </span>
                  )}
                </h2>
              </div>
              <button
                type="button"
                onClick={onClearInspected}
                aria-label="Close inspection card"
                className="min-h-[34px] min-w-[34px] rounded-lg bg-slate-100 text-xs font-bold text-slate-600 hover:bg-slate-200 cursor-pointer"
              >
                ✕
              </button>
            </div>
            <dl className="space-y-1 text-xs text-slate-600">
              <div className="flex justify-between">
                <dt>Category</dt>
                <dd className="font-semibold text-slate-800 text-right">{inspectedInfo.zoneLabel}</dd>
              </div>
              {inspectedInfo.residents !== undefined && inspectedInfo.residents > 0 && (
                <div className="flex justify-between">
                  <dt>Residents</dt>
                  <dd className="font-semibold text-slate-800">{inspectedInfo.residents}</dd>
                </div>
              )}
              {inspectedInfo.jobs !== undefined && inspectedInfo.jobs > 0 && (
                <div className="flex justify-between">
                  <dt>Jobs</dt>
                  <dd className="font-semibold text-slate-800">{inspectedInfo.jobs}</dd>
                </div>
              )}
              {inspectedInfo.hasPower !== undefined && (
                <div className="flex justify-between">
                  <dt>Power / Water</dt>
                  <dd className="font-semibold text-slate-800">
                    <span className={inspectedInfo.hasPower ? 'text-emerald-700' : 'text-red-600'}>
                      {inspectedInfo.hasPower ? 'Power OK' : 'No Power'}
                    </span>
                    {' · '}
                    <span className={inspectedInfo.hasWater ? 'text-sky-700' : 'text-red-600'}>
                      {inspectedInfo.hasWater ? 'Water OK' : 'No Water'}
                    </span>
                  </dd>
                </div>
              )}
              {inspectedInfo.happiness !== undefined && (
                <div className="flex justify-between">
                  <dt>Happiness</dt>
                  <dd className="font-semibold text-slate-800">{inspectedInfo.happiness}%</dd>
                </div>
              )}
              {inspectedInfo.landValue !== undefined && (
                <div className="flex justify-between">
                  <dt>Land Value</dt>
                  <dd className="font-semibold text-slate-800">{inspectedInfo.landValue}/100</dd>
                </div>
              )}
              {inspectedInfo.level !== null && (
                <div className="flex justify-between">
                  <dt>Level</dt>
                  <dd className="font-semibold text-slate-800">Level {inspectedInfo.level}</dd>
                </div>
              )}
              <div className="flex justify-between">
                <dt>Elevation</dt>
                <dd className="font-semibold text-slate-800">{inspectedInfo.elevation}m</dd>
              </div>
            </dl>
            {inspectedInfo.fixHint && (
              <p className="mt-2 rounded-xl bg-slate-100 px-2.5 py-1.5 text-[11px] text-slate-700 leading-snug">
                {inspectedInfo.fixHint}
              </p>
            )}
          </aside>
        )}
      </div>

      {/* BOTTOM DOCK */}
      <footer className="w-full max-w-[960px] mx-auto flex flex-col items-center gap-1.5">
        {livePreviewCount > 0 && (
          <div
            className={`pointer-events-none rounded-xl px-3 py-1 text-xs font-bold shadow ${
              livePreviewValid
                ? 'bg-slate-900/90 text-white'
                : 'bg-red-700/95 text-white'
            }`}
          >
            {category === 'roads' && livePreviewCost !== null
              ? `${livePreviewCount} ${livePreviewCount === 1 ? 'cell' : 'cells'} · Cost $${sandbox ? 0 : livePreviewCost.toLocaleString()}${livePreviewHint ? ` (${livePreviewHint})` : livePreviewValid ? '' : ' (Blocked)'}`
              : category === 'bulldoze'
                ? `Bulldoze ${livePreviewCount} ${livePreviewCount === 1 ? 'cell' : 'cells'}`
                : category === 'utilities' || category === 'services' || category === 'parks'
                  ? `${livePreviewHint ?? FACILITY_DEFS[facilityType].label} · $${sandbox ? 0 : (livePreviewCost ?? 0).toLocaleString()}`
                  : `${livePreviewCount} valid ${livePreviewCount === 1 ? 'cell' : 'cells'}${livePreviewHint ? ` (${livePreviewHint})` : ''}`}
          </div>
        )}

        <button
          type="button"
          onClick={() => setDockCollapsed((c) => !c)}
          aria-expanded={!dockCollapsed}
          className="pointer-events-auto min-h-[34px] px-3 rounded-full bg-[#f8fafc]/96 border border-slate-200 text-[11px] font-bold text-slate-700 shadow hover:bg-white cursor-pointer"
        >
          {dockCollapsed ? '▲ Show Tools' : '▼ Hide Tools'}
        </button>

        {!dockCollapsed && (
          <div className="pointer-events-auto w-full rounded-2xl bg-[#f8fafc]/96 p-2.5 shadow-xl border border-slate-200 space-y-2">
            {/* Contextual Sub-row */}
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200/80">
              {category === 'roads' && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {ROAD_OPTIONS.map((opt) => {
                    const active = roadMode === opt.id;
                    const unlocked = isMilestoneUnlocked(unlockedMilestones, opt.milestone);
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => onSelectRoadMode(opt.id)}
                        aria-pressed={active}
                        className={`min-h-[44px] px-3 rounded-xl text-xs font-bold transition cursor-pointer flex items-center gap-1.5 ${
                          !unlocked
                            ? 'bg-slate-100 text-slate-400 border border-dashed border-slate-300'
                            : active
                              ? 'bg-slate-800 text-white shadow-sm'
                              : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                        }`}
                      >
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
                </div>
              )}

              {category === 'zones' && (
                <div className="flex flex-wrap items-center justify-between gap-2 w-full">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {ZONE_OPTIONS.map((opt) => {
                      const active = zoneType === opt.id;
                      const unlocked = isMilestoneUnlocked(unlockedMilestones, opt.milestone);
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => onSelectZoneType(opt.id)}
                          aria-pressed={active}
                          className={`min-h-[44px] px-2.5 rounded-xl text-xs font-bold flex items-center gap-1.5 transition cursor-pointer ${
                            !unlocked
                              ? 'bg-slate-100 text-slate-400 border border-dashed border-slate-300'
                              : active
                                ? 'bg-slate-900 text-white shadow-sm'
                                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                          }`}
                        >
                          <span
                            className="w-3 h-3 rounded-sm border border-black/15 shrink-0"
                            style={{ backgroundColor: opt.swatch }}
                            aria-hidden="true"
                          />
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
                      onClick={() => onSelectZonePaintMode('brush')}
                      aria-pressed={zonePaintMode === 'brush'}
                      className={`min-h-[40px] px-2.5 rounded-xl text-xs font-bold cursor-pointer ${
                        zonePaintMode === 'brush'
                          ? 'bg-emerald-700 text-white'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      Brush
                    </button>
                    <button
                      type="button"
                      onClick={() => onSelectZonePaintMode('rectangle')}
                      aria-pressed={zonePaintMode === 'rectangle'}
                      className={`min-h-[40px] px-2.5 rounded-xl text-xs font-bold cursor-pointer ${
                        zonePaintMode === 'rectangle'
                          ? 'bg-emerald-700 text-white'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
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
                            onClick={() => onSelectBrushSize(sz)}
                            aria-pressed={brushSize === sz}
                            className={`min-h-[40px] min-w-[38px] rounded-xl text-xs font-bold cursor-pointer ${
                              brushSize === sz
                                ? 'bg-slate-800 text-white'
                                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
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
                <div className="flex flex-wrap items-center gap-1.5 w-full">
                  {facilityItems.map((id) => {
                    const def = FACILITY_DEFS[id];
                    const unlocked = isMilestoneUnlocked(unlockedMilestones, def.milestone);
                    const active = facilityType === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => onSelectFacilityType(id)}
                        aria-pressed={active}
                        title={def.summary}
                        className={`min-h-[44px] px-2.5 py-1 rounded-xl text-left transition cursor-pointer ${
                          !unlocked
                            ? 'bg-slate-100 text-slate-400 border border-dashed border-slate-300'
                            : active
                              ? 'bg-slate-900 text-white shadow-sm'
                              : 'bg-slate-100 text-slate-800 hover:bg-slate-200'
                        }`}
                      >
                        <div className="text-xs font-bold">
                          {def.label} (${def.cost})
                        </div>
                        <div className="text-[10px] opacity-80">
                          {unlocked ? def.summary : `Req: ${getMilestoneRequirementLabel(def.milestone)}`}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}

              {category === 'bulldoze' && (
                <div className="flex flex-wrap items-center justify-between gap-2 w-full">
                  <span className="text-xs font-medium text-slate-600">
                    Drag or click to clear buildings, facilities, zones &amp; roads (50% refund).
                  </span>
                  <div className="flex items-center gap-1">
                    {[1, 2, 3].map((sz) => (
                      <button
                        key={sz}
                        type="button"
                        onClick={() => onSelectBrushSize(sz)}
                        aria-pressed={brushSize === sz}
                        className={`min-h-[40px] min-w-[38px] rounded-xl text-xs font-bold cursor-pointer ${
                          brushSize === sz
                            ? 'bg-red-700 text-white'
                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                        }`}
                      >
                        {sz === 1 ? '1x1' : sz === 2 ? '3x3' : '5x5'}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {category === 'info' && (
                <div className="w-full py-1 px-2 text-xs text-slate-600">
                  Tap any building, facility, road, or tile on the map to inspect utilities, happiness, land value, and upgrade hints.
                </div>
              )}
            </div>

            {/* Primary Dock Category Tabs */}
            <nav aria-label="Build categories" className="grid grid-cols-4 sm:grid-cols-7 gap-1.5">
              {CATEGORIES.map(({ id, label, Icon }) => {
                const active = category === id;
                const isBulldoze = id === 'bulldoze';
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => onSelectCategory(id)}
                    aria-pressed={active}
                    className={`min-h-[46px] px-2 py-1.5 rounded-xl flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-1.5 text-[11px] sm:text-xs font-bold transition cursor-pointer ${
                      active
                        ? isBulldoze
                          ? 'bg-red-700 text-white shadow-sm'
                          : 'bg-emerald-700 text-white shadow-sm'
                        : 'bg-slate-100/90 text-slate-700 hover:bg-slate-200/80'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{label}</span>
                  </button>
                );
              })}
            </nav>
          </div>
        )}
      </footer>

      {/* BUDGET MODAL */}
      {budgetOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4 pointer-events-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="budget-dialog-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setBudgetOpen(false);
          }}
        >
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl border border-slate-200 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <div>
                <h2 id="budget-dialog-title" className="text-lg font-bold text-slate-900">
                  City Budget &amp; Taxes
                </h2>
                <p className="text-xs text-slate-500">
                  Mode: {mode === 'classic' ? 'Classic' : 'Relaxed'}
                  {sandbox ? ' · Sandbox Unlimited' : ''}
                  {mode === 'classic' && negativeMonths > 0 ? ` · ${negativeMonths}/3 mo debt` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBudgetOpen(false)}
                aria-label="Close budget panel"
                className="min-h-[36px] min-w-[36px] rounded-xl bg-slate-100 text-xs font-bold text-slate-700 hover:bg-slate-200 cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-xl bg-emerald-50 p-2.5 border border-emerald-200">
                <div className="text-[11px] font-semibold text-emerald-800">Income/mo</div>
                <div className="text-sm font-extrabold text-emerald-900 tabular-nums">
                  +${metrics.monthlyIncome.toLocaleString()}
                </div>
              </div>
              <div className="rounded-xl bg-rose-50 p-2.5 border border-rose-200">
                <div className="text-[11px] font-semibold text-rose-800">Expenses/mo</div>
                <div className="text-sm font-extrabold text-rose-900 tabular-nums">
                  -${metrics.monthlyExpenses.toLocaleString()}
                </div>
              </div>
              <div className="rounded-xl bg-slate-100 p-2.5 border border-slate-200">
                <div className="text-[11px] font-semibold text-slate-600">Net/mo</div>
                <div
                  className={`text-sm font-extrabold tabular-nums ${
                    netCashflow >= 0 ? 'text-emerald-700' : 'text-red-700'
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
                  <div className="flex justify-between text-xs font-semibold text-slate-700">
                    <label htmlFor={`tax-${t.key}`}>{t.label}</label>
                    <span className="tabular-nums font-bold">{t.val}%</span>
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

              <div className="space-y-1 pt-1 border-t border-slate-100">
                <div className="flex justify-between text-xs font-semibold text-slate-700">
                  <label htmlFor="service-budget-slider">Service Funding</label>
                  <span className="tabular-nums font-bold">{serviceBudgetPct}%</span>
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

            <div className="space-y-1">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-700">
                <span>12-Month Cashflow</span>
                <span className="text-[11px]">
                  <span className="text-emerald-700 font-bold">Income</span> vs{' '}
                  <span className="text-red-600 font-bold">Expenses</span>
                </span>
              </div>
              <BudgetChartCanvas history={budgetHistory} />
            </div>

            <label className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 cursor-pointer">
              <div>
                <div className="text-xs font-bold text-slate-800">Sandbox Unlimited Money</div>
                <div className="text-[11px] text-slate-500">Toggle anytime during play</div>
              </div>
              <input
                type="checkbox"
                checked={sandbox}
                onChange={(e) => onSetModeAndSandbox(mode, e.target.checked)}
                className="w-5 h-5 accent-emerald-700 cursor-pointer"
              />
            </label>
          </div>
        </div>
      )}

      {/* CITY STATS & MILESTONES MODAL */}
      {statsOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4 pointer-events-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="stats-dialog-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setStatsOpen(false);
          }}
        >
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl border border-slate-200 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <div>
                <h2 id="stats-dialog-title" className="text-lg font-bold text-slate-900">
                  City Stats &amp; Progression
                </h2>
                <p className="text-xs text-slate-500">
                  Tier: <span className="font-bold text-emerald-700">{currentMilestone.name}</span>
                  {nextMilestone
                    ? ` · Next: ${nextMilestone.name} (${nextMilestone.population.toLocaleString()} pop)`
                    : ' · Max Tier Reached'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setStatsOpen(false)}
                aria-label="Close city stats"
                className="min-h-[36px] min-w-[36px] rounded-xl bg-slate-100 text-xs font-bold text-slate-700 hover:bg-slate-200 cursor-pointer"
              >
                ✕
              </button>
            </div>

            <dl className="grid grid-cols-2 gap-2 text-xs">
              <div className="rounded-xl bg-slate-50 p-2.5 border border-slate-200">
                <dt className="text-slate-500">Population / Capacity</dt>
                <dd className="text-sm font-bold text-slate-900 tabular-nums">
                  {metrics.population.toLocaleString()} / {metrics.housingCapacity.toLocaleString()}
                </dd>
              </div>
              <div className="rounded-xl bg-slate-50 p-2.5 border border-slate-200">
                <dt className="text-slate-500">Unemployment</dt>
                <dd className="text-sm font-bold text-slate-900 tabular-nums">
                  {metrics.unemploymentPct}%
                </dd>
              </div>
              <div className="rounded-xl bg-slate-50 p-2.5 border border-slate-200">
                <dt className="text-slate-500">Reachable / Total Jobs</dt>
                <dd className="text-sm font-bold text-slate-900 tabular-nums">
                  {metrics.reachableJobs.toLocaleString()} / {metrics.jobs.toLocaleString()}
                </dd>
              </div>
              <div className="rounded-xl bg-slate-50 p-2.5 border border-slate-200">
                <dt className="text-slate-500">Happiness</dt>
                <dd className="text-sm font-bold text-slate-900 tabular-nums">
                  {metrics.happiness}%
                </dd>
              </div>
              <div className="rounded-xl bg-amber-50 p-2.5 border border-amber-200">
                <dt className="text-amber-800">Power Cap / Demand</dt>
                <dd className="text-sm font-bold text-amber-950 tabular-nums">
                  {metrics.powerCapacity} / {metrics.powerDemand}
                </dd>
              </div>
              <div className="rounded-xl bg-sky-50 p-2.5 border border-sky-200">
                <dt className="text-sky-800">Water Cap / Demand</dt>
                <dd className="text-sm font-bold text-sky-950 tabular-nums">
                  {metrics.waterCapacity} / {metrics.waterDemand}
                </dd>
              </div>
            </dl>

            <div className="space-y-1.5">
              <div className="text-xs font-bold text-slate-700">Milestones</div>
              {MILESTONES.map((m) => {
                const done = unlockedMilestones.includes(m.id);
                return (
                  <div
                    key={m.id}
                    className={`rounded-xl border px-3 py-2 text-xs ${
                      done
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-950'
                        : 'border-slate-200 bg-slate-50 text-slate-600'
                    }`}
                  >
                    <div className="flex justify-between font-bold">
                      <span>
                        {done ? '✓ ' : ''}
                        {m.name}
                      </span>
                      <span className="tabular-nums">{m.population.toLocaleString()} pop</span>
                    </div>
                    <div className="text-[11px] opacity-85 mt-0.5">{m.unlockSummary}</div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* NEW MAP DIALOG */}
      {newMapOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4 pointer-events-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="new-map-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setNewMapOpen(false);
          }}
        >
          <form
            onSubmit={handleConfirmNewMap}
            className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-2xl border border-slate-200 space-y-4"
          >
            <div>
              <h2 id="new-map-title" className="text-lg font-bold text-slate-900">
                New Valley Map
              </h2>
              <p className="text-xs text-slate-600 mt-1">
                Choose a map seed, simulation mode, and optional sandbox budget.
              </p>
            </div>

            <div>
              <label
                htmlFor="map-seed-input"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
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
                  className="flex-1 min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
                <button
                  type="button"
                  onClick={() => setSeedInput(generateRandomSeed())}
                  aria-label="Randomize seed"
                  title="Random Seed"
                  className="min-h-[44px] min-w-[44px] rounded-xl border border-slate-300 bg-slate-100 flex items-center justify-center text-slate-700 hover:bg-slate-200 cursor-pointer"
                >
                  <DiceIcon className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setNewMapMode('relaxed')}
                aria-pressed={newMapMode === 'relaxed'}
                className={`min-h-[44px] rounded-xl border px-3 text-xs font-bold cursor-pointer ${
                  newMapMode === 'relaxed'
                    ? 'border-emerald-700 bg-emerald-50 text-emerald-950'
                    : 'border-slate-200 bg-white text-slate-700'
                }`}
              >
                Relaxed
              </button>
              <button
                type="button"
                onClick={() => setNewMapMode('classic')}
                aria-pressed={newMapMode === 'classic'}
                className={`min-h-[44px] rounded-xl border px-3 text-xs font-bold cursor-pointer ${
                  newMapMode === 'classic'
                    ? 'border-emerald-700 bg-emerald-50 text-emerald-950'
                    : 'border-slate-200 bg-white text-slate-700'
                }`}
              >
                Classic
              </button>
            </div>

            <label className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 cursor-pointer">
              <span className="text-xs font-bold text-slate-800">Sandbox (Unlimited Money)</span>
              <input
                type="checkbox"
                checked={newMapSandbox}
                onChange={(e) => setNewMapSandbox(e.target.checked)}
                className="w-5 h-5 accent-emerald-700 cursor-pointer"
              />
            </label>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setNewMapOpen(false)}
                className="min-h-[44px] px-4 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="min-h-[44px] px-5 rounded-xl bg-emerald-700 text-xs font-bold text-white hover:bg-emerald-800 cursor-pointer"
              >
                Generate Map
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

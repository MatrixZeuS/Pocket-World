import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CityUI } from './components/CityUI';
import { AssetLoadingState } from './game/assetManager';
import { GameMode } from './game/cityModel';
import {
  DEFAULT_CITY_POLICIES,
  DEFAULT_CITY_SETTINGS,
  GRID_SIZE,
  INITIAL_DEMAND,
  STARTING_TREASURY,
  TOTAL_CELLS,
} from './game/constants';
import { CityEngine, CityHudSnapshot, CursorPreviewState } from './game/engine';
import { FACILITY_DEFS, FacilityType, FacilityUiCategory, VALID_FACILITY_TYPES } from './game/facilities';
import { DockCategory, isFacilityDockCategory } from './game/input';
import { OverlayMode } from './game/overlays';
import { RoadPathMode, RoadToolMode } from './game/roads';
import { loadCitySaveFromStorage } from './game/save';
import { SimSpeed, createEmptyMetrics, formatSimDate } from './game/sim';
import { StartMode } from './game/unlocks';
import { ZonePaintMode, ZoneType } from './game/zones';

const INITIAL_CATEGORY_COVERAGE: Record<FacilityUiCategory, string> = {
  electricity: 'Supply: 100%',
  water: 'Supply: 100%',
  garbage: 'Coverage: 100%',
  healthcare: 'Coverage: 100%',
  fire: 'Coverage: 100%',
  police: 'Coverage: 100%',
  education: 'Coverage: 100%',
  transit: 'Coverage: 0%',
  parks: 'Coverage: 100%',
  landmarks: 'Coverage: 0%',
};

const CursorPreviewPill = React.memo(function CursorPreviewPill({
  subscribe,
  category,
  roadMode,
  facilityType,
  sandbox,
}: {
  subscribe: (fn: (preview: CursorPreviewState) => void) => () => void;
  category: DockCategory;
  roadMode: RoadToolMode;
  facilityType: FacilityType;
  sandbox: boolean;
}) {
  const [preview, setPreview] = useState<CursorPreviewState>({
    cost: null,
    count: 0,
    valid: true,
    hint: null,
    cursorPos: null,
  });

  useEffect(() => subscribe(setPreview), [subscribe]);

  if (preview.count <= 0 || !preview.cursorPos || typeof window === 'undefined') {
    return null;
  }

  const left = Math.max(12, Math.min(window.innerWidth - 240, preview.cursorPos.x + 18));
  const top = Math.max(66, Math.min(window.innerHeight - 110, preview.cursorPos.y - 38));

  let label = `${preview.count} ${preview.count === 1 ? 'cell' : 'cells'}${preview.hint ? ` (${preview.hint})` : ''}`;
  if (category === 'roads' && preview.cost !== null) {
    const lengthPart = `${roadMode === 'flyover' ? 'Flyover' : 'Length'} ${preview.count} ${preview.count === 1 ? 'cell' : 'cells'}, $${sandbox ? 0 : preview.cost.toLocaleString()}`;
    label = preview.hint ? `${lengthPart} (${preview.hint})` : preview.valid ? lengthPart : `${lengthPart} (Blocked)`;
  } else if (category === 'sea_lanes' && preview.cost !== null) {
    const lanePart = `Sea lane · ${preview.count} ${preview.count === 1 ? 'cell' : 'cells'}, $${sandbox ? 0 : preview.cost.toLocaleString()}`;
    label = preview.hint ? `${lanePart} (${preview.hint})` : preview.valid ? lanePart : `${lanePart} (Water only)`;
  } else if (category === 'bulldoze') {
    label = `Bulldoze ${preview.count} ${preview.count === 1 ? 'cell' : 'cells'}`;
  } else if (isFacilityDockCategory(category)) {
    label = `${preview.hint ?? FACILITY_DEFS[facilityType].label} · $${sandbox ? 0 : (preview.cost ?? 0).toLocaleString()}`;
  }

  return (
    <div
      data-testid="cursor-cost-pill"
      style={{ left, top }}
      className={`fixed z-30 pointer-events-none px-3 py-1 rounded-[6px] bg-panel-base/95 shadow-[0_8px_24px_rgba(10,16,26,0.5)] border ${
        preview.valid ? 'border-selection/70 text-text-title' : 'border-negative/70 text-negative'
      }`}
    >
      <span className="text-[12px] font-semibold tabular-nums whitespace-nowrap">{label}</span>
    </div>
  );
});

export default function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<CityEngine | null>(null);
  const initialSave = useRef(loadCitySaveFromStorage());
  const prevBuildCategoryRef = useRef<DockCategory>('select');
  const previewListenersRef = useRef<Set<(preview: CursorPreviewState) => void>>(new Set());
  const subscribeCursorPreview = useCallback((fn: (preview: CursorPreviewState) => void) => {
    previewListenersRef.current.add(fn);
    return () => {
      previewListenersRef.current.delete(fn);
    };
  }, []);

  const [phase, setPhase] = useState<'title' | 'playing'>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('autostart') === '1' ? 'playing' : 'title';
  });
  const [webglError, setWebglError] = useState(false);
  const [loadingState, setLoadingState] = useState<AssetLoadingState>({
    active: false,
    progress: 1,
    loaded: 0,
    total: 0,
    tip: '',
    backgroundUrl: null,
  });

  const [category, setCategory] = useState<DockCategory>('select');
  const [roadMode, setRoadMode] = useState<RoadToolMode>('street');
  const [roadPathMode, setRoadPathMode] = useState<RoadPathMode>('l_shaped');
  const [roadUpgradeMode, setRoadUpgradeMode] = useState<boolean>(false);
  const [zoneType, setZoneType] = useState<ZoneType>('res_low');
  const [zonePaintMode, setZonePaintMode] = useState<ZonePaintMode>('brush');
  const [brushSize, setBrushSize] = useState<number>(1);
  const [facilityType, setFacilityType] = useState<FacilityType>('coal_plant');

  const [hud, setHud] = useState<CityHudSnapshot>(() => ({
    treasury: initialSave.current.treasury ?? STARTING_TREASURY,
    population: initialSave.current.sim.population,
    populationTrend: 0,
    dateText: formatSimDate(
      initialSave.current.sim.year,
      initialSave.current.sim.month,
      initialSave.current.sim.day
    ),
    simSpeed: initialSave.current.sim.speed,
    dayTime: initialSave.current.sim.dayTime,
    nightFactor: 0,
    mode: initialSave.current.sim.mode,
    sandbox: initialSave.current.sim.sandbox,
    starter: initialSave.current.sim.starter,
    tutorialState: initialSave.current.tutorialState,
    negativeMonths: initialSave.current.sim.negativeMonths,
    demand: { ...INITIAL_DEMAND },
    metrics: createEmptyMetrics(),
    taxRates: { ...initialSave.current.sim.taxRates },
    serviceBudgetPct: initialSave.current.sim.serviceBudgetPct,
    loanPrincipal: initialSave.current.sim.loanPrincipal ?? 0,
    budgetHistory: [...initialSave.current.sim.budgetHistory],
    unlockedMilestones: [...initialSave.current.sim.unlockedMilestones],
    milestoneBanner: null,
    overlayMode: 'none',
    advisorTips: [],
    advisorDismissed: false,
    seed: initialSave.current.terrain.seed,
    hasSavedCity:
      initialSave.current.buildings.length > 0 ||
      initialSave.current.facilities.length > 0 ||
      initialSave.current.roads.some((r) => r !== 0) ||
      initialSave.current.zones.some((z) => z !== 0),
    savedCityMeta: null,
    canUndo: false,
    canRedo: false,
    buildingCount: initialSave.current.buildings.length,
    facilityCount: initialSave.current.facilities.length,
    roadCount: 0,
    zonedCount: 0,
    categoryCoverage: { ...INITIAL_CATEGORY_COVERAGE },
    camYawRad: 0,
    camFocusCell: { gx: Math.floor(GRID_SIZE / 2), gz: Math.floor(GRID_SIZE / 2) },
    minimapGrid: new Uint8Array(TOTAL_CELLS),
    minimapVersion: 0,
    worldCallouts: [],
    livePreviewCost: null,
    livePreviewCount: 0,
    livePreviewValid: true,
    livePreviewHint: null,
    previewCursorPos: null,
    inspectedInfo: null,
    noticeMessage: null,
    muted: initialSave.current.muted,
    volume: initialSave.current.volume,
    settings: initialSave.current.settings
      ? { ...initialSave.current.settings }
      : { ...DEFAULT_CITY_SETTINGS },
    policies: initialSave.current.sim.policies
      ? { ...DEFAULT_CITY_POLICIES, ...initialSave.current.sim.policies }
      : { ...DEFAULT_CITY_POLICIES },
    trafficStats: {
      activeVehicles: 0,
      activePedestrians: 0,
      activeShips: 0,
      pathRequestsPerFrame: 0,
      pathComputeMs: 0,
      avgCommuteRatio: 1,
      commutePenalty: 0,
      overloadedStreetCount: 0,
      overloadedStreetCell: null,
      maxCongestion: 0,
      edgeCount: 0,
      nodeCount: 0,
    },
    devStats: null,
    assetIcons: {},
    assetFiles: {},
  }));

  useEffect(() => {
    document.body.dataset.state = phase;
  }, [phase]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const engine = new CityEngine(container, {
      onHudSync: (snap) => setHud(snap),
      onCursorPreviewChange: (preview) => {
        for (const fn of previewListenersRef.current) {
          fn(preview);
        }
      },
      onWebGLUnavailable: () => setWebglError(true),
      onLoadingStateChange: (st) => setLoadingState(st),
    });
    engineRef.current = engine;
    engine.setPlaying(phase === 'playing');

    return () => {
      engine.dispose();
      engineRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    engineRef.current?.setPlaying(phase === 'playing');
  }, [phase]);

  useEffect(() => {
    engineRef.current?.setToolState({
      category,
      roadMode,
      roadPathMode,
      roadUpgradeMode,
      zoneType,
      zonePaintMode,
      brushSize,
      facilityType,
    });
  }, [category, roadMode, roadPathMode, roadUpgradeMode, zoneType, zonePaintMode, brushSize, facilityType]);

  const handleSelectCategory = useCallback(
    (nextCat: DockCategory) => {
      if (nextCat !== 'info' && nextCat !== 'bulldoze') {
        prevBuildCategoryRef.current = nextCat;
      }
      setCategory(nextCat);
      if (nextCat !== 'info' && hud.overlayMode !== 'none') {
        // Keep overlay if user just selected a build tool unless exiting explicitly, or let user keep inspecting
      }
      if (isFacilityDockCategory(nextCat)) {
        if (FACILITY_DEFS[facilityType].uiCategory !== nextCat) {
          const first = VALID_FACILITY_TYPES.find((t) => FACILITY_DEFS[t].uiCategory === nextCat);
          if (first) setFacilityType(first);
        }
      }
    },
    [facilityType, hud.overlayMode]
  );

  const handleToggleBulldoze = useCallback(() => {
    setCategory((curr) => (curr === 'bulldoze' ? prevBuildCategoryRef.current : 'bulldoze'));
  }, []);

  const handleEnterInfoView = useCallback(
    (initialOverlay?: OverlayMode) => {
      setCategory('info');
      if (initialOverlay) {
        engineRef.current?.setOverlayMode(initialOverlay);
      } else if (hud.overlayMode === 'none') {
        engineRef.current?.setOverlayMode('power');
      }
    },
    [hud.overlayMode]
  );

  const handleExitInfoView = useCallback(() => {
    engineRef.current?.setOverlayMode('none');
    engineRef.current?.clearInspectedInfo();
    setCategory(prevBuildCategoryRef.current === 'info' ? 'select' : prevBuildCategoryRef.current);
  }, []);

  const handleContinue = useCallback(() => {
    engineRef.current?.audio.unlockAndStart();
    engineRef.current?.continueSavedCity();
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    setPhase('playing');
  }, []);

  const handleStart = useCallback(
    (
      chosenSeed: string,
      chosenMode: GameMode,
      chosenSandbox: boolean,
      chosenStartMode: StartMode = 'guided'
    ) => {
      setCategory('select');
      engineRef.current?.audio.unlockAndStart();
      engineRef.current?.startNewCityFromTitle(chosenSeed, chosenMode, chosenSandbox, chosenStartMode);
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
      setPhase('playing');
    },
    []
  );

  const handleExportJson = useCallback(() => {
    const jsonText = engineRef.current?.exportJson();
    if (!jsonText) return;
    const blob = new Blob([jsonText], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tiny-metropolis-${hud.seed}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }, [hud.seed]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        return;
      }

      if (phase === 'title') {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          if (hud.hasSavedCity) {
            handleContinue();
          } else {
            handleStart(hud.seed, hud.mode, hud.sandbox);
          }
        }
        return;
      }

      if (e.key === 'Escape') {
        e.preventDefault();
        engineRef.current?.cancelActiveStroke();
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          engineRef.current?.redo();
        } else {
          engineRef.current?.undo();
        }
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        engineRef.current?.redo();
        return;
      }

      if (e.key === ' ') {
        e.preventDefault();
        const nextSpeed: SimSpeed = hud.simSpeed === 0 ? 1 : 0;
        engineRef.current?.setSimSpeed(nextSpeed);
        return;
      }

      if (!e.ctrlKey && !e.metaKey && !e.altKey) {
        if (e.key === '1' || e.key === '2' || e.key === '3') {
          engineRef.current?.setSimSpeed(Number(e.key) as SimSpeed);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [phase, hud.simSpeed, hud.seed, hud.mode, hud.sandbox, hud.hasSavedCity, handleStart, handleContinue]);

  return (
    <main className="relative w-full h-full overflow-hidden">
      <div
        ref={mountRef}
        data-testid="city-canvas-container"
        className="absolute inset-0 w-full h-full"
      />

      <CityUI
        phase={phase}
        webglError={webglError}
        category={category}
        roadMode={roadMode}
        roadPathMode={roadPathMode}
        roadUpgradeMode={roadUpgradeMode}
        zoneType={zoneType}
        zonePaintMode={zonePaintMode}
        brushSize={brushSize}
        facilityType={facilityType}
        treasury={hud.treasury}
        population={hud.population}
        populationTrend={hud.populationTrend}
        dateText={hud.dateText}
        simSpeed={hud.simSpeed}
        nightFactor={hud.nightFactor}
        mode={hud.mode}
        sandbox={hud.sandbox}
        starter={hud.starter}
        tutorialState={hud.tutorialState}
        negativeMonths={hud.negativeMonths}
        demand={hud.demand}
        metrics={hud.metrics}
        taxRates={hud.taxRates}
        serviceBudgetPct={hud.serviceBudgetPct}
        loanPrincipal={hud.loanPrincipal}
        budgetHistory={hud.budgetHistory}
        unlockedMilestones={hud.unlockedMilestones}
        milestoneBanner={hud.milestoneBanner}
        overlayMode={hud.overlayMode}
        advisorTips={hud.advisorTips}
        advisorDismissed={hud.advisorDismissed}
        seed={hud.seed}
        hasSavedCity={hud.hasSavedCity}
        savedCityMeta={hud.savedCityMeta}
        canUndo={hud.canUndo}
        canRedo={hud.canRedo}
        buildingCount={hud.buildingCount}
        facilityCount={hud.facilityCount}
        roadCount={hud.roadCount}
        zonedCount={hud.zonedCount}
        categoryCoverage={hud.categoryCoverage}
        camYawRad={hud.camYawRad}
        camFocusCell={hud.camFocusCell}
        minimapGrid={hud.minimapGrid}
        minimapVersion={hud.minimapVersion}
        worldCallouts={hud.worldCallouts}
        livePreviewCost={null}
        livePreviewCount={0}
        livePreviewValid={true}
        livePreviewHint={null}
        previewCursorPos={null}
        inspectedInfo={hud.inspectedInfo}
        noticeMessage={hud.noticeMessage}
        muted={hud.muted}
        volume={hud.volume}
        settings={hud.settings}
        policies={hud.policies}
        trafficStats={hud.trafficStats}
        devStats={hud.devStats}
        loadingState={loadingState}
        assetIcons={hud.assetIcons}
        assetFiles={hud.assetFiles}
        modelLoading={hud.modelLoading}
        modelDebugEntries={hud.modelDebugEntries}
        onRetryModelLoad={() => engineRef.current?.retryModelLoad()}
        onContinue={handleContinue}
        onStart={handleStart}
        onSelectCategory={handleSelectCategory}
        onToggleBulldoze={handleToggleBulldoze}
        onEnterInfoView={handleEnterInfoView}
        onExitInfoView={handleExitInfoView}
        onSelectRoadMode={setRoadMode}
        onSelectRoadPathMode={setRoadPathMode}
        onToggleRoadUpgradeMode={() => setRoadUpgradeMode((v) => !v)}
        onSelectZoneType={setZoneType}
        onSelectZonePaintMode={setZonePaintMode}
        onSelectBrushSize={setBrushSize}
        onSelectFacilityType={setFacilityType}
        onSelectOverlayMode={(m) => engineRef.current?.setOverlayMode(m)}
        onSetSimSpeed={(s) => engineRef.current?.setSimSpeed(s)}
        onToggleDayNight={() => engineRef.current?.toggleDayNight()}
        onUndo={() => engineRef.current?.undo()}
        onRedo={() => engineRef.current?.redo()}
        onNewMap={(seed, mode, sandbox, startMode = 'free') => {
          if (startMode === 'guided') {
            setCategory('select');
          }
          engineRef.current?.newMap(seed, mode, sandbox, startMode);
        }}
        onSetModeAndSandbox={(mode, sandbox) => engineRef.current?.setModeAndSandbox(mode, sandbox)}
        onSetTaxRates={(rates) => engineRef.current?.setTaxRates(rates)}
        onSetServiceBudgetPct={(pct) => engineRef.current?.setServiceBudgetPct(pct)}
        onTakeLoan={(amount) => engineRef.current?.takeLoan(amount)}
        onRepayLoan={(amount) => engineRef.current?.repayLoan(amount)}
        onFocusMinimapCell={(gx, gz) => engineRef.current?.focusMinimapCell(gx, gz)}
        onDismissAdvisor={() => engineRef.current?.dismissAdvisor()}
        onDismissMilestoneBanner={() => engineRef.current?.dismissMilestoneBanner()}
        onExportJson={handleExportJson}
        onImportJson={(txt) => engineRef.current?.importJson(txt)}
        onToggleMute={() => engineRef.current?.setMuted(!hud.muted)}
        onSetVolume={(v) => engineRef.current?.setVolume(v)}
        onUpdateSettings={(partial) => engineRef.current?.setSettings(partial)}
        onSetPolicyEnabled={(id, enabled) => engineRef.current?.setPolicyEnabled(id, enabled)}
        onToggleFacilityEnabled={(id) => engineRef.current?.toggleFacilityEnabled(id)}
        onBulldozeInspected={() => engineRef.current?.bulldozeInspectedCell()}
        onClearInspected={() => engineRef.current?.clearInspectedInfo()}
        onShowNotice={(msg) => engineRef.current?.showNoticePublic(msg)}
        onPlayUiSound={() => engineRef.current?.audio.playUiTick()}
      />

      {phase === 'playing' && !webglError && !loadingState.active && (
        <CursorPreviewPill
          subscribe={subscribeCursorPreview}
          category={category}
          roadMode={roadMode}
          facilityType={facilityType}
          sandbox={hud.sandbox}
        />
      )}
    </main>
  );
}

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CityUI } from './components/CityUI';
import { AssetLoadingState } from './game/assetManager';
import { GameMode } from './game/cityModel';
import { DEFAULT_CITY_SETTINGS, INITIAL_DEMAND, STARTING_TREASURY } from './game/constants';
import { CityEngine, CityHudSnapshot } from './game/engine';
import { FACILITY_DEFS, FacilityType, VALID_FACILITY_TYPES } from './game/facilities';
import { DockCategory } from './game/input';
import { RoadToolMode } from './game/roads';
import { loadCitySaveFromStorage } from './game/save';
import { SimSpeed, createEmptyMetrics, formatSimDate } from './game/sim';
import { ZonePaintMode, ZoneType } from './game/zones';

export default function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<CityEngine | null>(null);
  const initialSave = useRef(loadCitySaveFromStorage());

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

  const [category, setCategory] = useState<DockCategory>('roads');
  const [roadMode, setRoadMode] = useState<RoadToolMode>('street');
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
    negativeMonths: initialSave.current.sim.negativeMonths,
    demand: { ...INITIAL_DEMAND },
    metrics: createEmptyMetrics(),
    taxRates: { ...initialSave.current.sim.taxRates },
    serviceBudgetPct: initialSave.current.sim.serviceBudgetPct,
    budgetHistory: [...initialSave.current.sim.budgetHistory],
    unlockedMilestones: [...initialSave.current.sim.unlockedMilestones],
    milestoneBanner: null,
    overlayMode: 'none',
    advisorTips: [],
    advisorDismissed: false,
    seed: initialSave.current.terrain.seed,
    canUndo: false,
    canRedo: false,
    buildingCount: initialSave.current.buildings.length,
    facilityCount: initialSave.current.facilities.length,
    roadCount: 0,
    zonedCount: 0,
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
    trafficStats: {
      activeVehicles: 0,
      activePedestrians: 0,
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
      zoneType,
      zonePaintMode,
      brushSize,
      facilityType,
    });
  }, [category, roadMode, zoneType, zonePaintMode, brushSize, facilityType]);

  const handleSelectCategory = useCallback(
    (nextCat: DockCategory) => {
      setCategory(nextCat);
      if (nextCat === 'utilities' || nextCat === 'services' || nextCat === 'parks') {
        if (FACILITY_DEFS[facilityType].category !== nextCat) {
          const first = VALID_FACILITY_TYPES.find((t) => FACILITY_DEFS[t].category === nextCat);
          if (first) setFacilityType(first);
        }
      }
    },
    [facilityType]
  );

  const handleStart = useCallback((chosenMode: GameMode, chosenSandbox: boolean) => {
    engineRef.current?.audio.unlockAndStart();
    engineRef.current?.setModeAndSandbox(chosenMode, chosenSandbox);
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    setPhase('playing');
  }, []);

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
          handleStart(hud.mode, hud.sandbox);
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
  }, [phase, hud.simSpeed, hud.mode, hud.sandbox, handleStart]);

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
        negativeMonths={hud.negativeMonths}
        demand={hud.demand}
        metrics={hud.metrics}
        taxRates={hud.taxRates}
        serviceBudgetPct={hud.serviceBudgetPct}
        budgetHistory={hud.budgetHistory}
        unlockedMilestones={hud.unlockedMilestones}
        milestoneBanner={hud.milestoneBanner}
        overlayMode={hud.overlayMode}
        advisorTips={hud.advisorTips}
        advisorDismissed={hud.advisorDismissed}
        seed={hud.seed}
        canUndo={hud.canUndo}
        canRedo={hud.canRedo}
        buildingCount={hud.buildingCount}
        facilityCount={hud.facilityCount}
        roadCount={hud.roadCount}
        zonedCount={hud.zonedCount}
        livePreviewCost={hud.livePreviewCost}
        livePreviewCount={hud.livePreviewCount}
        livePreviewValid={hud.livePreviewValid}
        livePreviewHint={hud.livePreviewHint}
        previewCursorPos={hud.previewCursorPos}
        inspectedInfo={hud.inspectedInfo}
        noticeMessage={hud.noticeMessage}
        muted={hud.muted}
        volume={hud.volume}
        settings={hud.settings}
        trafficStats={hud.trafficStats}
        devStats={hud.devStats}
        loadingState={loadingState}
        assetIcons={hud.assetIcons}
        assetFiles={hud.assetFiles}
        onStart={handleStart}
        onSelectCategory={handleSelectCategory}
        onSelectRoadMode={setRoadMode}
        onSelectZoneType={setZoneType}
        onSelectZonePaintMode={setZonePaintMode}
        onSelectBrushSize={setBrushSize}
        onSelectFacilityType={setFacilityType}
        onSelectOverlayMode={(m) => engineRef.current?.setOverlayMode(m)}
        onSetSimSpeed={(s) => engineRef.current?.setSimSpeed(s)}
        onToggleDayNight={() => engineRef.current?.toggleDayNight()}
        onUndo={() => engineRef.current?.undo()}
        onRedo={() => engineRef.current?.redo()}
        onNewMap={(seed, mode, sandbox) => engineRef.current?.newMap(seed, mode, sandbox)}
        onSetModeAndSandbox={(mode, sandbox) => engineRef.current?.setModeAndSandbox(mode, sandbox)}
        onSetTaxRates={(rates) => engineRef.current?.setTaxRates(rates)}
        onSetServiceBudgetPct={(pct) => engineRef.current?.setServiceBudgetPct(pct)}
        onDismissAdvisor={() => engineRef.current?.dismissAdvisor()}
        onDismissMilestoneBanner={() => engineRef.current?.dismissMilestoneBanner()}
        onExportJson={handleExportJson}
        onImportJson={(txt) => engineRef.current?.importJson(txt)}
        onToggleMute={() => engineRef.current?.setMuted(!hud.muted)}
        onSetVolume={(v) => engineRef.current?.setVolume(v)}
        onUpdateSettings={(partial) => engineRef.current?.setSettings(partial)}
        onClearInspected={() => engineRef.current?.clearInspectedInfo()}
        onPlayUiSound={() => engineRef.current?.audio.playUiTick()}
      />
    </main>
  );
}

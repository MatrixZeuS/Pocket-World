import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  Download,
  Edit3,
  Grid3X3,
  Image as ImageIcon,
  Layers,
  RefreshCw,
  Scissors,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  checkStudioAvailability,
  generateImageWithRetry,
  runBatchQueue,
} from './api';
import {
  analyzeAndProcessSeamlessPreview,
  buildExportForAsset,
  sliceSpriteSheetToRecords,
} from './canvasPipeline';
import {
  loadAllAssetRecords,
  loadStyleAnchorState,
  saveAssetRecord,
  saveStyleAnchorState,
} from './db';
import { exportApprovedAssetsZip } from './exporter';
import {
  ASSET_MANIFEST,
  MANIFEST_CATEGORIES,
  STYLE_ANCHOR_PROMPT,
  STYLE_PREFIX,
  composeFullPrompt,
} from './manifest';
import { WEBP_BUDGET_BYTES, calculateBudgetStatus } from './postprocess';
import {
  ApiImageSize,
  ManifestCategoryId,
  ManifestItemDef,
  ServerStatus,
  SlicedPieceRecord,
  StoredAssetRecord,
  StyleAnchorCandidate,
  StyleAnchorState,
} from './types';

type ActiveTab = 'anchor' | ManifestCategoryId;
type StatusFilter = 'all' | 'pending' | 'generated' | 'approved';

interface PendingBatchConfirmation {
  count: number;
  title: string;
  description: string;
  onConfirm: () => Promise<void>;
}

interface BatchRunState {
  active: boolean;
  label: string;
  completed: number;
  total: number;
  inFlight: number;
  retryNotice: string | null;
  errors: string[];
}

function getEffectivePrompt(def: ManifestItemDef, rec?: StoredAssetRecord): string {
  return rec?.promptOverride?.trim() ? rec.promptOverride : def.prompt;
}

function getEffectiveSize(def: ManifestItemDef, rec?: StoredAssetRecord): ApiImageSize {
  return rec?.apiSizeOverride ?? def.apiSize;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function CheckerboardPreview({
  src,
  alt,
  transparent,
  className = 'w-full h-full object-contain',
}: {
  src: string;
  alt: string;
  transparent: boolean;
  className?: string;
}) {
  const bgStyle = transparent
    ? {
        backgroundImage:
          'linear-gradient(45deg, #e2e8f0 25%, transparent 25%), linear-gradient(-45deg, #e2e8f0 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #e2e8f0 75%), linear-gradient(-45deg, transparent 75%, #e2e8f0 75%)',
        backgroundSize: '16px 16px',
        backgroundPosition: '0 0, 0 8px, 8px -8px, -8px 0px',
        backgroundColor: '#f8fafc',
      }
    : { backgroundColor: '#f1f5f9' };

  return (
    <div style={bgStyle} className="w-full h-full flex items-center justify-center overflow-hidden">
      <img src={src} alt={alt} className={className} />
    </div>
  );
}

export default function AssetStudioPage() {
  const [serverStatus, setServerStatus] = useState<ServerStatus | null>(null);
  const [activeTab, setActiveTab] = useState<ActiveTab>('anchor');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const [anchorState, setAnchorState] = useState<StyleAnchorState>({
    candidates: [],
    selectedIndex: null,
  });
  const anchorStateRef = useRef<StyleAnchorState>(anchorState);
  anchorStateRef.current = anchorState;

  const [records, setRecords] = useState<Record<string, StoredAssetRecord>>({});
  const recordsRef = useRef<Record<string, StoredAssetRecord>>(records);
  recordsRef.current = records;

  const [webpBytesById, setWebpBytesById] = useState<Record<string, number>>({});

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingPromptText, setEditingPromptText] = useState('');
  const [inspectingId, setInspectingId] = useState<string | null>(null);

  const [confirmBatch, setConfirmBatch] = useState<PendingBatchConfirmation | null>(null);
  const [batchState, setBatchState] = useState<BatchRunState>({
    active: false,
    label: '',
    completed: 0,
    total: 0,
    inFlight: 0,
    retryNotice: null,
    errors: [],
  });
  const abortControllerRef = useRef<AbortController | null>(null);

  const [exportStatus, setExportStatus] = useState<{
    busy: boolean;
    progressText: string | null;
    error: string | null;
    success: string | null;
  }>({
    busy: false,
    progressText: null,
    error: null,
    success: null,
  });

  // Inspector post-process preview state
  const [inspectorPreview, setInspectorPreview] = useState<{
    loading: boolean;
    previewDataUrl: string | null;
    tiled3x3DataUrl: string | null;
    bumpDataUrl: string | null;
    roughnessDataUrl: string | null;
    repeatWarning: string | null;
    showOriginalInTile: boolean;
  }>({
    loading: false,
    previewDataUrl: null,
    tiled3x3DataUrl: null,
    bumpDataUrl: null,
    roughnessDataUrl: null,
    repeatWarning: null,
    showOriginalInTile: false,
  });

  // Load server availability first; if unavailable, render ONLY the unavailable text
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const status = await checkStudioAvailability();
      if (cancelled) return;
      setServerStatus(status);
      if (status.available) {
        try {
          const [loadedAnchor, loadedRecords] = await Promise.all([
            loadStyleAnchorState(),
            loadAllAssetRecords(),
          ]);
          if (cancelled) return;
          setAnchorState(loadedAnchor);
          setRecords(loadedRecords);
        } catch {
          // IndexedDB unavailable or empty; continue cleanly
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Recompute estimated WebP export sizes for generated assets
  useEffect(() => {
    if (!serverStatus?.available) return;
    let cancelled = false;
    (async () => {
      const nextBytes: Record<string, number> = {};
      for (const def of ASSET_MANIFEST) {
        const rec = records[def.id];
        if (!rec?.originalPngDataUrl) continue;
        try {
          const processed = await buildExportForAsset(def, rec);
          if (processed) {
            nextBytes[def.id] = processed.webpTotalBytes;
          }
        } catch {
          // ignore preview calculation error
        }
      }
      if (!cancelled) {
        setWebpBytesById(nextBytes);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [records, serverStatus?.available]);

  const selectedAnchorCandidate =
    anchorState.selectedIndex !== null ? anchorState.candidates[anchorState.selectedIndex] ?? null : null;

  const selectedAnchorBase64 = useMemo(() => {
    if (!selectedAnchorCandidate?.pngDataUrl) return undefined;
    const comma = selectedAnchorCandidate.pngDataUrl.indexOf(',');
    return comma >= 0 ? selectedAnchorCandidate.pngDataUrl.slice(comma + 1) : undefined;
  }, [selectedAnchorCandidate]);

  const approvedWebpBytes = useMemo(() => {
    let sum = 0;
    for (const def of ASSET_MANIFEST) {
      const rec = records[def.id];
      if (rec?.approved && webpBytesById[def.id]) {
        sum += webpBytesById[def.id];
      }
    }
    return sum;
  }, [records, webpBytesById]);

  const allGeneratedWebpBytes = useMemo(() => {
    return Object.values(webpBytesById).reduce((a, b) => a + b, 0);
  }, [webpBytesById]);

  const budget = useMemo(
    () => calculateBudgetStatus(approvedWebpBytes > 0 ? approvedWebpBytes : allGeneratedWebpBytes),
    [approvedWebpBytes, allGeneratedWebpBytes]
  );

  const totalApprovedCount = useMemo(
    () => ASSET_MANIFEST.filter((d) => records[d.id]?.approved).length,
    [records]
  );

  const totalGeneratedCount = useMemo(
    () => ASSET_MANIFEST.filter((d) => Boolean(records[d.id]?.originalPngDataUrl)).length,
    [records]
  );

  const inspectItemDef = useMemo(
    () => (inspectingId ? ASSET_MANIFEST.find((d) => d.id === inspectingId) ?? null : null),
    [inspectingId]
  );
  const inspectRecord = inspectingId ? records[inspectingId] ?? null : null;

  // Refresh Inspector previews whenever inspecting item changes
  useEffect(() => {
    if (!inspectItemDef || !inspectRecord?.originalPngDataUrl) {
      setInspectorPreview((prev) => ({
        ...prev,
        loading: false,
        previewDataUrl: null,
        tiled3x3DataUrl: null,
        bumpDataUrl: null,
        roughnessDataUrl: null,
        repeatWarning: null,
      }));
      return;
    }

    let cancelled = false;
    const applySeamless =
      inspectItemDef.seamless &&
      (inspectRecord.seamlessEnabledOverride ?? true) &&
      !inspectorPreview.showOriginalInTile;

    setInspectorPreview((prev) => ({ ...prev, loading: true }));
    (async () => {
      try {
        const res = await analyzeAndProcessSeamlessPreview(
          inspectRecord.originalPngDataUrl!,
          applySeamless
        );
        if (cancelled) return;
        setInspectorPreview((prev) => ({
          ...prev,
          loading: false,
          previewDataUrl: res.previewDataUrl,
          tiled3x3DataUrl: res.tiled3x3DataUrl,
          bumpDataUrl: res.bumpDataUrl,
          roughnessDataUrl: res.roughnessDataUrl,
          repeatWarning: res.repeatWarning,
        }));
      } catch {
        if (!cancelled) {
          setInspectorPreview((prev) => ({ ...prev, loading: false }));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    inspectItemDef,
    inspectRecord?.originalPngDataUrl,
    inspectRecord?.seamlessEnabledOverride,
    inspectorPreview.showOriginalInTile,
  ]);

  const updateAndPersistRecord = useCallback(async (next: StoredAssetRecord) => {
    recordsRef.current = { ...recordsRef.current, [next.id]: next };
    setRecords((prev) => ({ ...prev, [next.id]: next }));
    await saveAssetRecord(next);
  }, []);

  const generateStyleAnchorIndices = useCallback(
    async (indices: number[]) => {
      const controller = new AbortController();
      abortControllerRef.current = controller;

      setBatchState({
        active: true,
        label: 'Generating Style Anchor candidates',
        completed: 0,
        total: indices.length,
        inFlight: 0,
        retryNotice: null,
        errors: [],
      });

      const workingCandidates = [...anchorStateRef.current.candidates];
      while (workingCandidates.length < 4) {
        workingCandidates.push({
          id: `anchor-${workingCandidates.length}`,
          pngDataUrl: '',
          modelUsed: '',
          createdAt: 0,
        });
      }
      let workingSelected = anchorStateRef.current.selectedIndex;

      const result = await runBatchQueue(
        indices,
        async (slotIdx) => {
          const response = await generateImageWithRetry(
            {
              prompt: STYLE_ANCHOR_PROMPT,
              imageSize: '1K',
              aspectRatio: '1:1',
              transparent: false,
            },
            {
              signal: controller.signal,
              onRetry: (attempt, delayMs, status) => {
                setBatchState((prev) => ({
                  ...prev,
                  retryNotice: `HTTP ${status} on anchor #${slotIdx + 1}, retrying in ${(delayMs / 1000).toFixed(1)}s (attempt ${attempt})`,
                }));
              },
            }
          );

          const dataUrl = `data:${response.mimeType};base64,${response.imageBase64}`;
          const candidate: StyleAnchorCandidate = {
            id: `anchor-${slotIdx}`,
            pngDataUrl: dataUrl,
            modelUsed: response.modelUsed,
            createdAt: Date.now(),
          };
          workingCandidates[slotIdx] = candidate;
          if (workingSelected === null && slotIdx === 0) {
            workingSelected = 0;
          }

          const nextState: StyleAnchorState = {
            candidates: [...workingCandidates],
            selectedIndex: workingSelected,
          };
          anchorStateRef.current = nextState;
          setAnchorState(nextState);
          await saveStyleAnchorState(nextState);
        },
        {
          concurrency: 2,
          signal: controller.signal,
          onProgress: (completed, total, inFlight) => {
            setBatchState((prev) => ({
              ...prev,
              completed,
              total,
              inFlight,
            }));
          },
        }
      );

      setBatchState((prev) => ({
        ...prev,
        active: false,
        inFlight: 0,
        retryNotice: result.cancelled ? 'Generation cancelled' : null,
        errors: result.failed.map((f) => `Candidate #${indices[f.index] + 1}: ${f.error}`),
      }));
      abortControllerRef.current = null;
    },
    []
  );

  const generateManifestItems = useCallback(
    async (items: ManifestItemDef[]) => {
      if (items.length === 0) return;
      const controller = new AbortController();
      abortControllerRef.current = controller;

      setBatchState({
        active: true,
        label: `Generating ${items.length} asset${items.length === 1 ? '' : 's'}`,
        completed: 0,
        total: items.length,
        inFlight: 0,
        retryNotice: null,
        errors: [],
      });

      const result = await runBatchQueue(
        items,
        async (def) => {
          const existing = recordsRef.current[def.id];
          const basePrompt = getEffectivePrompt(def, existing);
          const fullPrompt = composeFullPrompt(basePrompt, Boolean(selectedAnchorBase64));
          const apiSize = getEffectiveSize(def, existing);

          const response = await generateImageWithRetry(
            {
              prompt: fullPrompt,
              imageSize: apiSize,
              aspectRatio: def.aspectRatio,
              transparent: def.transparent,
              referenceImageBase64: selectedAnchorBase64,
              referenceMimeType: 'image/png',
            },
            {
              signal: controller.signal,
              onRetry: (attempt, delayMs, status) => {
                setBatchState((prev) => ({
                  ...prev,
                  retryNotice: `HTTP ${status} on ${def.id}, retrying in ${(delayMs / 1000).toFixed(1)}s (attempt ${attempt})`,
                }));
              },
            }
          );

          const dataUrl = `data:${response.mimeType};base64,${response.imageBase64}`;
          let repeatWarning: string | null = null;
          let slicedPieces: SlicedPieceRecord[] = [];

          if (def.seamless) {
            const analysis = await analyzeAndProcessSeamlessPreview(dataUrl, true);
            repeatWarning = analysis.repeatWarning;
          }
          if (def.isSpriteSheet) {
            slicedPieces = await sliceSpriteSheetToRecords(
              dataUrl,
              def.defaultPieceNames || [],
              128
            );
          }

          const nextRec: StoredAssetRecord = {
            id: def.id,
            promptOverride: existing?.promptOverride,
            apiSizeOverride: existing?.apiSizeOverride,
            seamlessEnabledOverride: existing?.seamlessEnabledOverride ?? def.seamless,
            originalPngDataUrl: dataUrl,
            originalWidth: 0,
            originalHeight: 0,
            approved: false,
            repeatWarning,
            seamlessApplied: def.seamless,
            slicedPieces,
            modelUsed: response.modelUsed,
            updatedAt: Date.now(),
          };
          await updateAndPersistRecord(nextRec);
        },
        {
          concurrency: 2,
          signal: controller.signal,
          onProgress: (completed, total, inFlight) => {
            setBatchState((prev) => ({
              ...prev,
              completed,
              total,
              inFlight,
            }));
          },
        }
      );

      setBatchState((prev) => ({
        ...prev,
        active: false,
        inFlight: 0,
        retryNotice: result.cancelled ? 'Batch cancelled' : null,
        errors: result.failed.map((f) => `${items[f.index].id}: ${f.error}`),
      }));
      abortControllerRef.current = null;
    },
    [records, selectedAnchorBase64, updateAndPersistRecord]
  );

  const requestConfirmedBatch = useCallback(
    (count: number, title: string, description: string, action: () => Promise<void>) => {
      if (count <= 0) return;
      setConfirmBatch({
        count,
        title,
        description,
        onConfirm: action,
      });
    },
    []
  );

  const handleCancelBatch = useCallback(() => {
    abortControllerRef.current?.abort();
  }, []);

  const handleSelectAnchor = useCallback(
    async (index: number) => {
      const nextState: StyleAnchorState = {
        ...anchorState,
        selectedIndex: index,
      };
      setAnchorState(nextState);
      await saveStyleAnchorState(nextState);
    },
    [anchorState]
  );

  const handleToggleApprove = useCallback(
    async (def: ManifestItemDef) => {
      const existing = records[def.id];
      if (!existing?.originalPngDataUrl) return;
      await updateAndPersistRecord({
        ...existing,
        approved: !existing.approved,
        updatedAt: Date.now(),
      });
    },
    [records, updateAndPersistRecord]
  );

  const handleChangeItemSize = useCallback(
    async (def: ManifestItemDef, size: ApiImageSize) => {
      const existing = records[def.id] ?? {
        id: def.id,
        originalPngDataUrl: null,
        originalWidth: 0,
        originalHeight: 0,
        approved: false,
        repeatWarning: null,
        seamlessApplied: def.seamless,
        slicedPieces: [],
        modelUsed: null,
        updatedAt: Date.now(),
      };
      await updateAndPersistRecord({
        ...existing,
        apiSizeOverride: size,
        updatedAt: Date.now(),
      });
    },
    [records, updateAndPersistRecord]
  );

  const handleSavePromptEdit = useCallback(
    async (def: ManifestItemDef) => {
      const existing = records[def.id] ?? {
        id: def.id,
        originalPngDataUrl: null,
        originalWidth: 0,
        originalHeight: 0,
        approved: false,
        repeatWarning: null,
        seamlessApplied: def.seamless,
        slicedPieces: [],
        modelUsed: null,
        updatedAt: Date.now(),
      };
      const trimmed = editingPromptText.trim();
      await updateAndPersistRecord({
        ...existing,
        promptOverride: trimmed && trimmed !== def.prompt ? trimmed : undefined,
        updatedAt: Date.now(),
      });
      setEditingId(null);
    },
    [editingPromptText, records, updateAndPersistRecord]
  );

  const handleResliceSpriteSheet = useCallback(
    async (def: ManifestItemDef) => {
      const existing = records[def.id];
      if (!existing?.originalPngDataUrl) return;
      const pieces = await sliceSpriteSheetToRecords(
        existing.originalPngDataUrl,
        def.defaultPieceNames || [],
        128
      );
      await updateAndPersistRecord({
        ...existing,
        slicedPieces: pieces,
        updatedAt: Date.now(),
      });
    },
    [records, updateAndPersistRecord]
  );

  const handleRenameSlice = useCallback(
    async (def: ManifestItemDef, index: number, newName: string) => {
      const existing = records[def.id];
      if (!existing) return;
      const nextPieces = existing.slicedPieces.map((p, i) =>
        i === index ? { ...p, name: newName } : p
      );
      await updateAndPersistRecord({
        ...existing,
        slicedPieces: nextPieces,
        updatedAt: Date.now(),
      });
    },
    [records, updateAndPersistRecord]
  );

  const handleMoveSlice = useCallback(
    async (def: ManifestItemDef, index: number, direction: -1 | 1) => {
      const existing = records[def.id];
      if (!existing) return;
      const target = index + direction;
      if (target < 0 || target >= existing.slicedPieces.length) return;
      const nextPieces = [...existing.slicedPieces];
      const [moved] = nextPieces.splice(index, 1);
      nextPieces.splice(target, 0, moved);
      await updateAndPersistRecord({
        ...existing,
        slicedPieces: nextPieces,
        updatedAt: Date.now(),
      });
    },
    [records, updateAndPersistRecord]
  );

  const handleDeleteSlice = useCallback(
    async (def: ManifestItemDef, index: number) => {
      const existing = records[def.id];
      if (!existing) return;
      const nextPieces = existing.slicedPieces.filter((_, i) => i !== index);
      await updateAndPersistRecord({
        ...existing,
        slicedPieces: nextPieces,
        updatedAt: Date.now(),
      });
    },
    [records, updateAndPersistRecord]
  );

  const handleToggleSeamlessItem = useCallback(
    async (def: ManifestItemDef) => {
      const existing = records[def.id];
      if (!existing) return;
      const nextEnabled = !(existing.seamlessEnabledOverride ?? true);
      let repeatWarning = existing.repeatWarning;
      if (existing.originalPngDataUrl) {
        const analysis = await analyzeAndProcessSeamlessPreview(
          existing.originalPngDataUrl,
          nextEnabled
        );
        repeatWarning = analysis.repeatWarning;
      }
      await updateAndPersistRecord({
        ...existing,
        seamlessEnabledOverride: nextEnabled,
        seamlessApplied: nextEnabled,
        repeatWarning,
        updatedAt: Date.now(),
      });
    },
    [records, updateAndPersistRecord]
  );

  const handleExportZip = useCallback(
    async (onlyApproved: boolean) => {
      setExportStatus({
        busy: true,
        progressText: 'Preparing WebP and PNG assets...',
        error: null,
        success: null,
      });
      try {
        const res = await exportApprovedAssetsZip(ASSET_MANIFEST, records, {
          onlyApproved,
          onProgress: (p) => {
            setExportStatus((prev) => ({
              ...prev,
              progressText: `Encoding ${p.currentId} (${p.done}/${p.total})`,
            }));
          },
        });
        const url = URL.createObjectURL(res.zipBlob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `tiny-metropolis-assets-${onlyApproved ? 'approved' : 'all'}.zip`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 5000);

        setExportStatus({
          busy: false,
          progressText: null,
          error: null,
          success: `Exported ${res.exportedCount} assets (${formatBytes(res.totalWebpBytes)} WebP + originals PNG + manifest.json + CREDITS.txt).`,
        });
      } catch (err) {
        setExportStatus({
          busy: false,
          progressText: null,
          error: err instanceof Error ? err.message : 'ZIP export failed',
          success: null,
        });
      }
    },
    [records]
  );

  // Loading state before availability check completes
  if (serverStatus === null) {
    return (
      <div className="fixed inset-0 flex items-center justify-center bg-slate-50 text-slate-600 text-sm">
        Checking Asset Studio availability...
      </div>
    );
  }

  // Strictly show ONLY "Asset Studio is unavailable here" and nothing else when no API key is present
  if (!serverStatus.available) {
    return (
      <main className="fixed inset-0 flex items-center justify-center bg-slate-50 text-slate-800 p-6 select-text">
        <p className="text-base font-medium">Asset Studio is unavailable here</p>
      </main>
    );
  }

  const activeCategoryMeta =
    activeTab === 'anchor' ? null : MANIFEST_CATEGORIES.find((c) => c.id === activeTab) ?? null;

  const visibleItems =
    activeTab === 'anchor'
      ? []
      : ASSET_MANIFEST.filter((item) => {
          if (item.category !== activeTab) return false;
          const rec = records[item.id];
          if (statusFilter === 'pending' && rec?.originalPngDataUrl) return false;
          if (statusFilter === 'generated' && !rec?.originalPngDataUrl) return false;
          if (statusFilter === 'approved' && !rec?.approved) return false;
          if (searchQuery.trim()) {
            const q = searchQuery.toLowerCase();
            return (
              item.id.toLowerCase().includes(q) ||
              item.label.toLowerCase().includes(q) ||
              getEffectivePrompt(item, rec).toLowerCase().includes(q)
            );
          }
          return true;
        });

  const missingInTab =
    activeTab === 'anchor'
      ? []
      : ASSET_MANIFEST.filter(
          (item) => item.category === activeTab && !records[item.id]?.originalPngDataUrl
        );

  const missingAll = ASSET_MANIFEST.filter((item) => !records[item.id]?.originalPngDataUrl);

  return (
    <div className="fixed inset-0 overflow-y-auto bg-slate-50 text-slate-900 select-text touch-auto">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-slate-200 px-6 py-3.5">
        <div className="max-w-[1400px] mx-auto flex flex-wrap items-center justify-between gap-6">
          <div className="flex items-center gap-4 min-w-0">
            <h1 className="text-lg font-semibold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
              Tiny Metropolis · Asset Studio
            </h1>
            <span className="hidden md:inline text-xs text-slate-500 whitespace-nowrap">
              {serverStatus.activeModel || 'gemini-nano-banana-3'}
              {selectedAnchorCandidate ? ' · Style anchor locked' : ' · Anchor needed'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-slate-600 tabular-nums">
            <div className="whitespace-nowrap">
              <span className="text-slate-400 mr-1.5">Approved</span>
              <strong className="text-slate-900 font-semibold">
                {totalApprovedCount} / {ASSET_MANIFEST.length}
              </strong>
            </div>
            <div className="whitespace-nowrap">
              <span className="text-slate-400 mr-1.5">Generated</span>
              <strong className="text-slate-900 font-semibold">
                {totalGeneratedCount} / {ASSET_MANIFEST.length}
              </strong>
            </div>
            <div
              className={`whitespace-nowrap ${
                budget.exceedsBudget ? 'text-amber-700 font-semibold' : 'text-slate-700 font-medium'
              }`}
            >
              WebP Budget: {budget.totalMB.toFixed(2)} / {budget.budgetMB.toFixed(0)} MB
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              disabled={batchState.active || missingAll.length === 0}
              onClick={() =>
                requestConfirmedBatch(
                  missingAll.length,
                  'Generate all remaining assets',
                  'Generates every ungenerated item across categories A through I using the selected style anchor.',
                  () => generateManifestItems(missingAll)
                )
              }
              className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-slate-800 text-xs font-medium hover:bg-slate-50 disabled:opacity-45 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
            >
              Generate Remaining ({missingAll.length})
            </button>
            <button
              type="button"
              disabled={exportStatus.busy || totalApprovedCount === 0}
              onClick={() => handleExportZip(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 disabled:opacity-45 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              Export ZIP ({totalApprovedCount})
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-[1400px] mx-auto px-6 py-6 space-y-5">
        {/* Model Fallback Banner */}
        {serverStatus.fallbackUsed && (
          <div
            role="status"
            className="flex items-center justify-between gap-4 px-4 py-3 rounded-lg border border-amber-300 bg-amber-50 text-amber-950 text-sm"
          >
            <div className="flex items-center gap-2.5">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" aria-hidden="true" />
              <span>
                Requested model <code>{serverStatus.requestedModel}</code> was not found in the
                model list. Using newest available Nano Banana model:{' '}
                <strong>{serverStatus.activeModel}</strong>.
              </span>
            </div>
          </div>
        )}

        {/* WebP Budget Warning (> 10 MB) */}
        {budget.exceedsBudget && (
          <div
            role="alert"
            className="flex items-center gap-2.5 px-4 py-3 rounded-lg border border-amber-300 bg-amber-50 text-amber-950 text-sm"
          >
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" aria-hidden="true" />
            <span>
              Total exported WebP size ({budget.totalMB.toFixed(2)} MB) exceeds the{' '}
              {(WEBP_BUDGET_BYTES / (1024 * 1024)).toFixed(0)} MB budget. Consider trimming unused
              variants or lowering texture resolution before shipping.
            </span>
          </div>
        )}

        {/* Export Feedback */}
        {(exportStatus.progressText || exportStatus.error || exportStatus.success) && (
          <div
            role="status"
            className={`px-4 py-3 rounded-lg border text-sm flex items-center justify-between gap-4 ${
              exportStatus.error
                ? 'border-rose-300 bg-rose-50 text-rose-900'
                : 'border-teal-200 bg-teal-50 text-teal-950'
            }`}
          >
            <span>
              {exportStatus.progressText || exportStatus.error || exportStatus.success}
            </span>
            {!exportStatus.busy && (
              <button
                type="button"
                onClick={() =>
                  setExportStatus({ busy: false, progressText: null, error: null, success: null })
                }
                aria-label="Dismiss export status"
                className="p-1 text-slate-500 hover:text-slate-900"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        )}

        {/* Active Batch Progress Bar */}
        {(batchState.active || batchState.errors.length > 0 || batchState.retryNotice) && (
          <section
            aria-label="Generation progress"
            className="bg-white border border-slate-200 rounded-xl p-4 space-y-2.5"
          >
            <div className="flex items-center justify-between gap-4">
              <div className="text-sm font-medium text-slate-900 tabular-nums">
                {batchState.label} — {batchState.completed} / {batchState.total}
                {batchState.inFlight > 0 ? ` (${batchState.inFlight} running, concurrency 2)` : ''}
              </div>
              {batchState.active ? (
                <button
                  type="button"
                  onClick={handleCancelBatch}
                  className="px-3 py-1.5 rounded-lg border border-rose-300 bg-rose-50 text-rose-800 text-xs font-medium hover:bg-rose-100 whitespace-nowrap"
                >
                  Cancel Batch
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() =>
                    setBatchState((prev) => ({ ...prev, retryNotice: null, errors: [] }))
                  }
                  className="text-xs text-slate-500 hover:text-slate-800"
                >
                  Clear notice
                </button>
              )}
            </div>

            <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
              <div
                className="h-full bg-teal-700 transition-all duration-200"
                style={{
                  width: `${
                    batchState.total > 0
                      ? Math.round((batchState.completed / batchState.total) * 100)
                      : 0
                  }%`,
                }}
              />
            </div>

            {batchState.retryNotice && (
              <p className="text-xs text-amber-800">{batchState.retryNotice}</p>
            )}
            {batchState.errors.length > 0 && (
              <ul className="text-xs text-rose-700 space-y-1">
                {batchState.errors.map((err, i) => (
                  <li key={i}>{err}</li>
                ))}
              </ul>
            )}
          </section>
        )}

        {/* Category Navigation Tabs */}
        <nav
          aria-label="Asset manifest categories"
          className="flex items-center gap-1.5 overflow-x-auto pb-1 border-b border-slate-200"
        >
          <button
            type="button"
            onClick={() => setActiveTab('anchor')}
            className={`px-3.5 py-2 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
              activeTab === 'anchor'
                ? 'bg-slate-900 text-white'
                : 'text-slate-700 hover:bg-slate-200/70'
            }`}
          >
            Step 1 · Style Anchor {selectedAnchorCandidate ? '(Ready)' : '(Pick 1)'}
          </button>
          {MANIFEST_CATEGORIES.map((cat) => {
            const catItems = ASSET_MANIFEST.filter((i) => i.category === cat.id);
            const approvedInCat = catItems.filter((i) => records[i.id]?.approved).length;
            const active = activeTab === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => setActiveTab(cat.id)}
                className={`px-3.5 py-2 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 tabular-nums transition-colors ${
                  active
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-700 hover:bg-slate-200/70'
                }`}
              >
                {cat.id}. {cat.title} ({approvedInCat}/{catItems.length})
              </button>
            );
          })}
        </nav>

        {/* STEP 1: STYLE ANCHOR PANEL */}
        {activeTab === 'anchor' && (
          <section className="space-y-5">
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-1 max-w-3xl">
                  <h2 className="text-base font-semibold text-slate-900">
                    Step 1 · Choose Style Anchor
                  </h2>
                  <p className="text-sm text-slate-600">
                    Generate 4 candidate diorama anchors and lock one. The selected image is sent as
                    a visual reference alongside the style prefix for every manifest item.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={batchState.active}
                  onClick={() =>
                    requestConfirmedBatch(
                      4,
                      'Generate 4 Style Anchor candidates',
                      'Generates 4 1K opaque isometric city block candidates for style selection.',
                      () => generateStyleAnchorIndices([0, 1, 2, 3])
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 disabled:opacity-45 whitespace-nowrap shrink-0"
                >
                  <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                  Generate 4 Candidates
                </button>
              </div>

              <div className="grid gap-3 md:grid-cols-2 text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg p-3.5">
                <div>
                  <span className="font-semibold text-slate-800 block mb-1">Anchor Prompt</span>
                  <p>{STYLE_ANCHOR_PROMPT}</p>
                </div>
                <div>
                  <span className="font-semibold text-slate-800 block mb-1">
                    Global Prefix (prepended to all manifest requests)
                  </span>
                  <p>{STYLE_PREFIX}</p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {[0, 1, 2, 3].map((slotIdx) => {
                  const candidate = anchorState.candidates[slotIdx];
                  const isSelected = anchorState.selectedIndex === slotIdx;
                  return (
                    <div
                      key={slotIdx}
                      className={`border rounded-xl overflow-hidden bg-white flex flex-col ${
                        isSelected ? 'border-teal-700 ring-2 ring-teal-700/20' : 'border-slate-200'
                      }`}
                    >
                      <div className="aspect-square bg-slate-100 flex items-center justify-center overflow-hidden">
                        {candidate?.pngDataUrl ? (
                          <img
                            src={candidate.pngDataUrl}
                            alt={`Style anchor candidate ${slotIdx + 1}`}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="text-xs text-slate-400 flex flex-col items-center gap-1.5">
                            <ImageIcon className="w-6 h-6" aria-hidden="true" />
                            <span>Candidate {slotIdx + 1}</span>
                          </div>
                        )}
                      </div>
                      <div className="p-3 flex items-center justify-between gap-2 border-t border-slate-100">
                        <button
                          type="button"
                          disabled={!candidate?.pngDataUrl}
                          onClick={() => handleSelectAnchor(slotIdx)}
                          className={`flex-1 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap ${
                            isSelected
                              ? 'bg-teal-700 text-white'
                              : 'bg-slate-100 text-slate-800 hover:bg-slate-200 disabled:opacity-40'
                          }`}
                        >
                          {isSelected ? 'Selected Anchor' : 'Use Anchor'}
                        </button>
                        <button
                          type="button"
                          disabled={batchState.active}
                          onClick={() =>
                            requestConfirmedBatch(
                              1,
                              `Regenerate Anchor Candidate #${slotIdx + 1}`,
                              'Generates 1 replacement style anchor candidate.',
                              () => generateStyleAnchorIndices([slotIdx])
                            )
                          }
                          aria-label={`Regenerate candidate ${slotIdx + 1}`}
                          className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:text-slate-900 hover:bg-slate-50 disabled:opacity-40"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </section>
        )}

        {/* MANIFEST CATEGORY TABS A-I */}
        {activeTab !== 'anchor' && activeCategoryMeta && (
          <section className="space-y-4">
            <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  {activeCategoryMeta.id}. {activeCategoryMeta.title}
                </h2>
                <p className="text-xs text-slate-600 mt-0.5">{activeCategoryMeta.subtitle}</p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Filter by id or prompt..."
                  aria-label="Filter manifest items"
                  className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs text-slate-800 bg-white w-48 focus:outline-none focus:border-teal-700"
                />
                <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                  {(['all', 'pending', 'generated', 'approved'] as StatusFilter[]).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setStatusFilter(f)}
                      className={`px-2.5 py-1 rounded-md text-xs font-medium capitalize transition-colors ${
                        statusFilter === f
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {f}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  disabled={batchState.active || missingInTab.length === 0}
                  onClick={() =>
                    requestConfirmedBatch(
                      missingInTab.length,
                      `Generate ${activeCategoryMeta.title}`,
                      `Generates ${missingInTab.length} ungenerated assets in category ${activeCategoryMeta.id}.`,
                      () => generateManifestItems(missingInTab)
                    )
                  }
                  className="px-3.5 py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 disabled:opacity-45 whitespace-nowrap"
                >
                  Generate Missing ({missingInTab.length})
                </button>
                {totalGeneratedCount > 0 && (
                  <button
                    type="button"
                    disabled={exportStatus.busy}
                    onClick={() => handleExportZip(false)}
                    className="px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-medium hover:bg-slate-50 whitespace-nowrap"
                  >
                    Export All Generated
                  </button>
                )}
              </div>
            </div>

            {!selectedAnchorCandidate && (
              <div className="px-4 py-2.5 rounded-lg border border-amber-200 bg-amber-50 text-amber-900 text-xs flex items-center justify-between gap-4">
                <span>
                  No style anchor selected yet. Pick a candidate in Step 1 first for consistent
                  palette and lighting across assets.
                </span>
                <button
                  type="button"
                  onClick={() => setActiveTab('anchor')}
                  className="font-semibold underline whitespace-nowrap"
                >
                  Go to Step 1
                </button>
              </div>
            )}

            {/* Manifest Item Rows */}
            <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
              {visibleItems.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-500">
                  No manifest rows match the current filter.
                </div>
              ) : (
                visibleItems.map((def) => {
                  const rec = records[def.id];
                  const hasImage = Boolean(rec?.originalPngDataUrl);
                  const effectivePrompt = getEffectivePrompt(def, rec);
                  const effectiveSize = getEffectiveSize(def, rec);
                  const isEditing = editingId === def.id;
                  const estimatedBytes = webpBytesById[def.id];

                  return (
                    <div
                      key={def.id}
                      data-testid={`asset-row-${def.id}`}
                      className="p-4 flex flex-col lg:flex-row lg:items-center gap-4 hover:bg-slate-50/70 transition-colors"
                    >
                      {/* Thumbnail Preview */}
                      <div className="w-24 h-24 rounded-lg border border-slate-200 overflow-hidden shrink-0">
                        {hasImage ? (
                          <CheckerboardPreview
                            src={rec!.originalPngDataUrl!}
                            alt={def.label}
                            transparent={def.transparent}
                          />
                        ) : (
                          <div className="w-full h-full bg-slate-100 flex items-center justify-center text-slate-400">
                            <ImageIcon className="w-6 h-6" aria-hidden="true" />
                          </div>
                        )}
                      </div>

                      {/* Metadata & Prompt */}
                      <div className="flex-1 min-w-0 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                          <code className="text-xs font-mono font-semibold text-slate-900">
                            {def.id}
                          </code>
                          <span className="text-xs text-slate-400">·</span>
                          <span className="text-sm font-medium text-slate-800">{def.label}</span>
                          {rec?.approved && (
                            <>
                              <span className="text-xs text-slate-400">·</span>
                              <span className="text-xs font-semibold text-emerald-700">
                                Approved
                              </span>
                            </>
                          )}
                        </div>

                        {/* Unboxed flags row */}
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 tabular-nums">
                          <label className="inline-flex items-center gap-1">
                            <span>API Size:</span>
                            <select
                              aria-label={`API size for ${def.id}`}
                              value={effectiveSize}
                              onChange={(e) =>
                                handleChangeItemSize(def, e.target.value as ApiImageSize)
                              }
                              className="border border-slate-300 rounded px-1.5 py-0.5 bg-white text-slate-800 text-xs"
                            >
                              <option value="1K">1K</option>
                              <option value="2K">2K</option>
                            </select>
                          </label>
                          <span aria-hidden="true">·</span>
                          <span>Aspect {def.aspectRatio}</span>
                          <span aria-hidden="true">·</span>
                          <span>{def.transparent ? 'Transparent PNG' : 'Opaque'}</span>
                          <span aria-hidden="true">·</span>
                          <span>{def.seamless ? 'Seamless' : 'Non-tiling'}</span>
                          {def.derivedMaps && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>Bump + Roughness</span>
                            </>
                          )}
                          {def.isSpriteSheet && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>
                                Sheet ({rec?.slicedPieces?.length ?? def.expectedPieceCount} pieces)
                              </span>
                            </>
                          )}
                          {def.tileScaleWorldUnits !== null && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>Tile {def.tileScaleWorldUnits}u</span>
                            </>
                          )}
                          <span>
                            · Export:{' '}
                            {def.exportVariants.map((v) => v.label).join(' + ')}px WebP
                          </span>
                          {estimatedBytes ? (
                            <span>· {formatBytes(estimatedBytes)}</span>
                          ) : null}
                        </div>

                        {rec?.repeatWarning && (
                          <p className="text-xs text-amber-800 flex items-center gap-1.5">
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            <span>{rec.repeatWarning}</span>
                          </p>
                        )}

                        {isEditing ? (
                          <div className="pt-1 space-y-2">
                            <textarea
                              aria-label={`Edit prompt for ${def.id}`}
                              value={editingPromptText}
                              onChange={(e) => setEditingPromptText(e.target.value)}
                              rows={3}
                              className="w-full rounded-lg border border-slate-300 p-2 text-xs text-slate-800 focus:outline-none focus:border-teal-700"
                            />
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => handleSavePromptEdit(def)}
                                className="px-3 py-1 rounded-md bg-slate-900 text-white text-xs font-medium"
                              >
                                Save Prompt
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingPromptText(def.prompt)}
                                className="px-2.5 py-1 rounded-md border border-slate-300 text-xs text-slate-700"
                              >
                                Reset Default
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingId(null)}
                                className="px-2.5 py-1 text-xs text-slate-500 hover:text-slate-900"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        ) : (
                          <p className="text-xs text-slate-600 line-clamp-2">{effectivePrompt}</p>
                        )}
                      </div>

                      {/* Row Actions */}
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={!hasImage}
                          onClick={() => handleToggleApprove(def)}
                          aria-label={`${rec?.approved ? 'Unapprove' : 'Approve'} ${def.id}`}
                          className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap ${
                            rec?.approved
                              ? 'bg-emerald-700 text-white hover:bg-emerald-800'
                              : 'border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 disabled:opacity-40'
                          }`}
                        >
                          <Check className="w-3.5 h-3.5" aria-hidden="true" />
                          {rec?.approved ? 'Approved' : 'Approve'}
                        </button>

                        <button
                          type="button"
                          disabled={batchState.active}
                          onClick={() =>
                            requestConfirmedBatch(
                              1,
                              `${hasImage ? 'Regenerate' : 'Generate'} ${def.id}`,
                              `Calls ${serverStatus.activeModel || 'gemini-nano-banana-3'} (${effectiveSize}, ${def.transparent ? 'transparent PNG' : 'opaque'}).`,
                              () => generateManifestItems([def])
                            )
                          }
                          aria-label={`${hasImage ? 'Regenerate' : 'Generate'} ${def.id}`}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-800 text-xs font-medium hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap"
                        >
                          <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                          {hasImage ? 'Regenerate' : 'Generate'}
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(def.id);
                            setEditingPromptText(effectivePrompt);
                          }}
                          aria-label={`Edit prompt for ${def.id}`}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-medium hover:bg-slate-50 whitespace-nowrap"
                        >
                          <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                          Edit Prompt
                        </button>

                        {hasImage && (
                          <button
                            type="button"
                            onClick={() => {
                              setInspectorPreview((prev) => ({
                                ...prev,
                                showOriginalInTile: false,
                              }));
                              setInspectingId(def.id);
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 whitespace-nowrap"
                          >
                            {def.isSpriteSheet ? (
                              <Scissors className="w-3.5 h-3.5" aria-hidden="true" />
                            ) : def.seamless ? (
                              <Grid3X3 className="w-3.5 h-3.5" aria-hidden="true" />
                            ) : (
                              <Layers className="w-3.5 h-3.5" aria-hidden="true" />
                            )}
                            Post-Process
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </section>
        )}
      </main>

      {/* BATCH CONFIRMATION MODAL */}
      {confirmBatch && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="batch-confirm-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4"
        >
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <h3 id="batch-confirm-title" className="text-base font-semibold text-slate-900">
              {confirmBatch.title}
            </h3>
            <p className="text-sm font-medium text-slate-900">
              This will generate {confirmBatch.count} image{confirmBatch.count === 1 ? '' : 's'}.
              Continue?
            </p>
            <p className="text-xs text-slate-600">{confirmBatch.description}</p>
            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setConfirmBatch(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-medium hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const action = confirmBatch.onConfirm;
                  setConfirmBatch(null);
                  void action();
                }}
                className="px-4 py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800"
              >
                Continue
              </button>
            </div>
          </div>
        </div>
      )}

      {/* POST-PROCESSING INSPECTOR MODAL */}
      {inspectItemDef && inspectRecord?.originalPngDataUrl && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="inspector-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
        >
          <div className="bg-white border border-slate-200 rounded-xl max-w-5xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-6 shadow-xl">
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4">
              <div>
                <h3 id="inspector-title" className="text-base font-semibold text-slate-900">
                  Post-Processing · {inspectItemDef.id}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {inspectItemDef.label} · WebP quality 0.85 export + PNG original archived
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectingId(null)}
                aria-label="Close post-processing inspector"
                className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:text-slate-900"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Seamless 3x3 Preview + Toggle */}
            {inspectItemDef.seamless && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h4 className="text-sm font-semibold text-slate-900">
                    Seamless Fix & 3×3 Tiled Preview
                  </h4>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleToggleSeamlessItem(inspectItemDef)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium border ${
                        inspectRecord.seamlessEnabledOverride ?? true
                          ? 'bg-teal-700 text-white border-teal-700'
                          : 'bg-white text-slate-700 border-slate-300'
                      }`}
                    >
                      Seamless Cross-Blend:{' '}
                      {inspectRecord.seamlessEnabledOverride ?? true ? 'Enabled' : 'Disabled'}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setInspectorPreview((prev) => ({
                          ...prev,
                          showOriginalInTile: !prev.showOriginalInTile,
                        }))
                      }
                      className="px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                    >
                      {inspectorPreview.showOriginalInTile
                        ? 'Viewing Unblended 3×3'
                        : 'Compare Unblended 3×3'}
                    </button>
                  </div>
                </div>

                {inspectorPreview.repeatWarning && (
                  <div className="px-3 py-2 rounded-lg border border-amber-300 bg-amber-50 text-amber-900 text-xs flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>{inspectorPreview.repeatWarning}</span>
                  </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="border border-slate-200 rounded-lg p-3 space-y-2">
                    <div className="text-xs font-medium text-slate-600">Processed Single Tile</div>
                    <div className="aspect-square max-h-64 mx-auto overflow-hidden rounded border border-slate-100">
                      {inspectorPreview.previewDataUrl && (
                        <img
                          src={inspectorPreview.previewDataUrl}
                          alt="Processed tile preview"
                          className="w-full h-full object-contain"
                        />
                      )}
                    </div>
                  </div>
                  <div className="border border-slate-200 rounded-lg p-3 space-y-2">
                    <div className="text-xs font-medium text-slate-600">
                      3×3 Tiled Preview ({inspectorPreview.showOriginalInTile ? 'Original' : 'Processed'})
                    </div>
                    <div className="aspect-square max-h-64 mx-auto overflow-hidden rounded border border-slate-100">
                      {inspectorPreview.tiled3x3DataUrl && (
                        <img
                          src={inspectorPreview.tiled3x3DataUrl}
                          alt="3x3 tiled texture preview"
                          className="w-full h-full object-contain"
                        />
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Derived Maps: Sobel Bump + Roughness */}
            {inspectItemDef.derivedMaps && (
              <div className="space-y-3">
                <h4 className="text-sm font-semibold text-slate-900">
                  Derived PBR Maps (Sobel Luminance Bump + Roughness)
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="border border-slate-200 rounded-lg p-3 space-y-2">
                    <div className="text-xs font-medium text-slate-600">Color / Albedo</div>
                    <div className="aspect-square overflow-hidden rounded bg-slate-100">
                      {inspectorPreview.previewDataUrl && (
                        <img
                          src={inspectorPreview.previewDataUrl}
                          alt="Albedo preview"
                          className="w-full h-full object-cover"
                        />
                      )}
                    </div>
                  </div>
                  <div className="border border-slate-200 rounded-lg p-3 space-y-2">
                    <div className="text-xs font-medium text-slate-600">
                      Bump Map ({inspectItemDef.id}-bump.webp)
                    </div>
                    <div className="aspect-square overflow-hidden rounded bg-slate-100">
                      {inspectorPreview.bumpDataUrl && (
                        <img
                          src={inspectorPreview.bumpDataUrl}
                          alt="Sobel bump map preview"
                          className="w-full h-full object-cover"
                        />
                      )}
                    </div>
                  </div>
                  <div className="border border-slate-200 rounded-lg p-3 space-y-2">
                    <div className="text-xs font-medium text-slate-600">
                      Roughness Map ({inspectItemDef.id}-roughness.webp)
                    </div>
                    <div className="aspect-square overflow-hidden rounded bg-slate-100">
                      {inspectorPreview.roughnessDataUrl && (
                        <img
                          src={inspectorPreview.roughnessDataUrl}
                          alt="Roughness map preview"
                          className="w-full h-full object-cover"
                        />
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Sprite Sheet Slicer */}
            {inspectItemDef.isSpriteSheet && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h4 className="text-sm font-semibold text-slate-900">
                      Alpha Sprite Sheet Slicer ({inspectRecord.slicedPieces.length} pieces)
                    </h4>
                    <p className="text-xs text-slate-500">
                      Sliced by connected alpha regions, sorted in reading order, trimmed & padded
                      to 128×128. Rename or reorder pieces below.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleResliceSpriteSheet(inspectItemDef)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-800 text-xs font-medium hover:bg-slate-50"
                  >
                    <Scissors className="w-3.5 h-3.5" aria-hidden="true" />
                    Re-slice Alpha Regions
                  </button>
                </div>

                {inspectRecord.slicedPieces.length === 0 ? (
                  <p className="text-xs text-amber-700">
                    No opaque foreground regions detected on alpha channel. Click Re-slice or
                    regenerate the sheet.
                  </p>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    {inspectRecord.slicedPieces.map((piece, idx) => (
                      <div
                        key={piece.id}
                        className="border border-slate-200 rounded-lg p-2.5 space-y-2 bg-slate-50/50"
                      >
                        <div className="aspect-square rounded border border-slate-200 overflow-hidden">
                          <CheckerboardPreview
                            src={piece.pngDataUrl}
                            alt={piece.name}
                            transparent
                          />
                        </div>
                        <div className="flex items-center gap-1 text-xs text-slate-500 tabular-nums">
                          <span>#{idx + 1}</span>
                          <input
                            type="text"
                            aria-label={`Piece ${idx + 1} filename`}
                            value={piece.name}
                            onChange={(e) =>
                              handleRenameSlice(inspectItemDef, idx, e.target.value)
                            }
                            className="flex-1 min-w-0 px-1.5 py-0.5 rounded border border-slate-300 bg-white text-slate-900 text-xs font-mono"
                          />
                        </div>
                        <div className="flex items-center justify-between gap-1">
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => handleMoveSlice(inspectItemDef, idx, -1)}
                              aria-label={`Move ${piece.name} earlier`}
                              className="p-1 rounded border border-slate-200 bg-white text-slate-700 disabled:opacity-35"
                            >
                              <ArrowLeft className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              disabled={idx === inspectRecord.slicedPieces.length - 1}
                              onClick={() => handleMoveSlice(inspectItemDef, idx, 1)}
                              aria-label={`Move ${piece.name} later`}
                              className="p-1 rounded border border-slate-200 bg-white text-slate-700 disabled:opacity-35"
                            >
                              <ArrowRight className="w-3 h-3" />
                            </button>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleDeleteSlice(inspectItemDef, idx)}
                            aria-label={`Remove ${piece.name}`}
                            className="p-1 rounded border border-slate-200 bg-white text-rose-700 hover:bg-rose-50"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Non-tiling single asset preview */}
            {!inspectItemDef.seamless && !inspectItemDef.isSpriteSheet && (
              <div className="border border-slate-200 rounded-lg p-4 max-w-md mx-auto">
                <div className="aspect-square overflow-hidden rounded">
                  <CheckerboardPreview
                    src={inspectRecord.originalPngDataUrl}
                    alt={inspectItemDef.label}
                    transparent={inspectItemDef.transparent}
                  />
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

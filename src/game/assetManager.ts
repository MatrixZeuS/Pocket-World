import * as THREE from 'three';
import {
  PHONE_TEXTURE_MEMORY_BUDGET_MB,
  QualityPreset,
  TextureSetting,
} from './constants';

export interface ManifestAssetEntry {
  id: string;
  category: string;
  paths: Record<string, string>;
  tileScale: number | null;
  flags: {
    transparent: boolean;
    seamless: boolean;
    derivedMaps: boolean;
    isSpriteSheet: boolean;
    repeatWarning?: string | null;
  };
}

export interface ParsedAssetManifest {
  game: string;
  format: string;
  quality: number;
  assets: ManifestAssetEntry[];
}

export interface AssetLoadingState {
  active: boolean;
  progress: number; // 0..1
  loaded: number;
  total: number;
  tip: string;
  backgroundUrl: string | null;
}

export interface AssetTextureStats {
  activeWebglTextures: number;
  loadedManifestTextures: number;
  estimatedGpuBytes: number;
  estimatedGpuMb: number;
  manifestPresent: boolean;
  texturesEnabled: boolean;
  variantLabel: '512' | '1024' | 'off';
}

export interface TextureQualityConfig {
  enabled: boolean;
  prefer512: boolean;
  anisotropy: number;
  detailDecals: boolean;
}

export const CALM_LOADING_TIPS: readonly string[] = [
  'Connect neighborhoods with avenues to keep busy intersections flowing.',
  'Parks lift nearby land value and brighten residents’ daily mood.',
  'Water pumps draw cleanest supplies right along the river or lake edge.',
  'Solar farms shine through daylight hours; pair them with wind or coal for night.',
  'Trees soften city noise and keep valley breezes gentle.',
];

export function resolveTexturesEnabled(
  setting: TextureSetting,
  quality: QualityPreset
): boolean {
  if (setting === 'off') return false;
  if (setting === 'on') return true;
  // Auto: enabled for Medium, High, and Auto (off on Low)
  return quality !== 'low';
}

export function resolveTextureQualityConfig(params: {
  setting: TextureSetting;
  quality: QualityPreset;
  adaptiveTier: number;
  isTouch: boolean;
  maxHardwareAnisotropy: number;
}): TextureQualityConfig {
  const enabled = resolveTexturesEnabled(params.setting, params.quality);
  const hwCap = Math.min(8, Math.max(1, params.maxHardwareAnisotropy));

  if (!enabled) {
    return {
      enabled: false,
      prefer512: true,
      anisotropy: 1,
      detailDecals: params.quality !== 'low' && params.adaptiveTier < 2,
    };
  }

  let prefer512 = params.isTouch || params.quality === 'low';
  let anisotropy = hwCap;
  let detailDecals = true;

  if (params.quality === 'medium') {
    anisotropy = Math.min(4, hwCap);
  } else if (params.quality === 'low') {
    prefer512 = true;
    anisotropy = 1;
    detailDecals = false;
  } else if (params.quality === 'auto') {
    if (params.adaptiveTier >= 1) {
      prefer512 = true;
      anisotropy = Math.min(2, hwCap);
    }
    if (params.adaptiveTier >= 2) {
      detailDecals = false;
      anisotropy = 1;
    }
  }

  return {
    enabled: true,
    prefer512,
    anisotropy,
    detailDecals,
  };
}

export function estimateTextureGpuBytes(
  width: number,
  height: number,
  hasMipmaps = true
): number {
  if (width <= 0 || height <= 0) return 0;
  // 4 bytes per pixel (RGBA8), mipmap pyramid adds ~33.3%
  return Math.round(width * height * 4 * (hasMipmaps ? 1.3334 : 1));
}

export function parseAssetManifest(raw: unknown): ParsedAssetManifest | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Partial<ParsedAssetManifest>;
  if (!Array.isArray(obj.assets)) return null;

  const assets: ManifestAssetEntry[] = [];
  for (const item of obj.assets) {
    if (!item || typeof item !== 'object') continue;
    const e = item as Partial<ManifestAssetEntry>;
    if (typeof e.id !== 'string' || typeof e.category !== 'string' || !e.paths || typeof e.paths !== 'object') {
      continue;
    }
    assets.push({
      id: e.id,
      category: e.category,
      paths: { ...e.paths },
      tileScale: typeof e.tileScale === 'number' && Number.isFinite(e.tileScale) ? e.tileScale : null,
      flags: {
        transparent: Boolean(e.flags?.transparent),
        seamless: Boolean(e.flags?.seamless),
        derivedMaps: Boolean(e.flags?.derivedMaps),
        isSpriteSheet: Boolean(e.flags?.isSpriteSheet),
        repeatWarning: e.flags?.repeatWarning ?? null,
      },
    });
  }

  return {
    game: typeof obj.game === 'string' ? obj.game : 'Tiny Metropolis',
    format: typeof obj.format === 'string' ? obj.format : 'webp',
    quality: typeof obj.quality === 'number' ? obj.quality : 0.85,
    assets,
  };
}

export function selectTextureVariantPath(
  entry: ManifestAssetEntry,
  prefer512: boolean,
  availableFiles?: ReadonlySet<string> | null
): string | null {
  const candidateOrder = prefer512
    ? ['512', '256', '1024', '1280x720', '1200x514', '1200x630']
    : ['1024', '512', '256', '1280x720', '1200x514', '1200x630'];

  for (const key of candidateOrder) {
    const relPath = entry.paths[key];
    if (!relPath) continue;
    if (!availableFiles || availableFiles.has(relPath)) {
      return relPath;
    }
  }

  for (const [key, relPath] of Object.entries(entry.paths)) {
    if (key === 'bump' || key === 'roughness' || key.startsWith('piece:')) continue;
    if (relPath && (!availableFiles || availableFiles.has(relPath))) {
      return relPath;
    }
  }

  return null;
}

function toWebUrl(relPath: string): string {
  return relPath.startsWith('/') ? relPath : `/${relPath}`;
}

export function pickRandomLoadingTip(seedNum = Math.random()): string {
  const idx = Math.floor(Math.abs(seedNum) * CALM_LOADING_TIPS.length) % CALM_LOADING_TIPS.length;
  return CALM_LOADING_TIPS[idx];
}

// --- Procedural Canvas Fallbacks (used when /assets or any individual file is missing) ---

function makeCanvas(size: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  return [c, c.getContext('2d')!];
}

function buildProceduralFallbackTexture(
  kind:
    | 'cloud'
    | 'sun'
    | 'moon'
    | 'stars'
    | 'smoke'
    | 'dust'
    | 'rain'
    | 'snow'
    | 'leaf'
    | 'petal'
    | 'confetti'
    | 'sparkle',
  variantIdx = 0
): THREE.CanvasTexture {
  const size = kind === 'stars' ? 256 : 128;
  const [canvas, ctx] = makeCanvas(size);
  const half = size / 2;

  if (kind === 'cloud') {
    const puffs =
      variantIdx % 3 === 0
        ? [
            [0.5, 0.56, 0.24],
            [0.34, 0.6, 0.17],
            [0.66, 0.6, 0.18],
            [0.44, 0.44, 0.16],
          ]
        : variantIdx % 3 === 1
          ? [
              [0.36, 0.56, 0.2],
              [0.52, 0.52, 0.23],
              [0.68, 0.58, 0.17],
            ]
          : [
              [0.5, 0.52, 0.25],
              [0.32, 0.57, 0.16],
              [0.68, 0.57, 0.16],
            ];
    for (const [px, py, pr] of puffs) {
      const g = ctx.createRadialGradient(
        px * size,
        py * size,
        pr * size * 0.15,
        px * size,
        py * size,
        pr * size
      );
      g.addColorStop(0, 'rgba(255, 253, 248, 0.92)');
      g.addColorStop(0.65, 'rgba(246, 249, 255, 0.72)');
      g.addColorStop(1, 'rgba(246, 249, 255, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(px * size, py * size, pr * size, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (kind === 'sun') {
    const g = ctx.createRadialGradient(half, half, size * 0.08, half, half, half);
    g.addColorStop(0, 'rgba(255, 251, 224, 1)');
    g.addColorStop(0.28, 'rgba(255, 232, 168, 0.85)');
    g.addColorStop(0.62, 'rgba(255, 214, 140, 0.28)');
    g.addColorStop(1, 'rgba(255, 214, 140, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  } else if (kind === 'moon') {
    const g = ctx.createRadialGradient(half, half, size * 0.14, half, half, half * 0.9);
    g.addColorStop(0, 'rgba(248, 250, 255, 0.95)');
    g.addColorStop(0.42, 'rgba(232, 240, 255, 0.88)');
    g.addColorStop(0.55, 'rgba(200, 218, 248, 0.25)');
    g.addColorStop(1, 'rgba(200, 218, 248, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(half, half, half * 0.9, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(208, 218, 235, 0.36)';
    ctx.beginPath();
    ctx.arc(half - 10, half - 6, 8, 0, Math.PI * 2);
    ctx.arc(half + 12, half + 8, 6, 0, Math.PI * 2);
    ctx.fill();
  } else if (kind === 'stars') {
    let s = 1337;
    const rand = () => {
      s = (s * 16807) % 2147483647;
      return (s - 1) / 2147483646;
    };
    for (let i = 0; i < 95; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const r = 0.7 + rand() * 1.4;
      const a = 0.4 + rand() * 0.6;
      ctx.fillStyle = i % 5 === 0 ? `rgba(255, 236, 179, ${a})` : `rgba(236, 245, 255, ${a})`;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (kind === 'smoke' || kind === 'dust') {
    const rgb = kind === 'smoke' ? '234, 237, 242' : '236, 226, 206';
    const g = ctx.createRadialGradient(half, half, size * 0.08, half, half, half * 0.9);
    g.addColorStop(0, `rgba(${rgb}, 0.88)`);
    g.addColorStop(0.55, `rgba(${rgb}, 0.45)`);
    g.addColorStop(1, `rgba(${rgb}, 0)`);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(half, half, half * 0.9, 0, Math.PI * 2);
    ctx.fill();
  } else if (kind === 'rain') {
    const g = ctx.createLinearGradient(half, 6, half, size - 6);
    g.addColorStop(0, 'rgba(215, 238, 255, 0)');
    g.addColorStop(0.35, 'rgba(215, 238, 255, 0.85)');
    g.addColorStop(0.85, 'rgba(235, 248, 255, 0.95)');
    g.addColorStop(1, 'rgba(235, 248, 255, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(half - 3, 6, 6, size - 12);
  } else if (kind === 'snow' || kind === 'sparkle') {
    ctx.translate(half, half);
    const rays = kind === 'snow' ? 6 : 4;
    ctx.strokeStyle = kind === 'snow' ? 'rgba(255, 255, 255, 0.92)' : 'rgba(255, 234, 158, 0.96)';
    ctx.lineWidth = kind === 'snow' ? 5 : 6;
    ctx.lineCap = 'round';
    for (let i = 0; i < rays; i++) {
      ctx.rotate((Math.PI * 2) / rays);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(0, -size * 0.34);
      ctx.stroke();
    }
  } else if (kind === 'leaf' || kind === 'petal') {
    ctx.translate(half, half);
    ctx.rotate(-0.35);
    ctx.fillStyle = kind === 'leaf' ? 'rgba(116, 178, 118, 0.94)' : 'rgba(244, 184, 202, 0.95)';
    ctx.beginPath();
    ctx.ellipse(0, 0, size * 0.28, size * 0.15, 0, 0, Math.PI * 2);
    ctx.fill();
  } else if (kind === 'confetti') {
    ctx.translate(half, half);
    ctx.rotate(0.4);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.98)';
    ctx.fillRect(-size * 0.24, -size * 0.11, size * 0.48, size * 0.22);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export class AssetManager {
  private manifest: ParsedAssetManifest | null = null;
  private entriesById = new Map<string, ManifestAssetEntry>();
  private existingFiles: Set<string> | null = null;

  private uiIcons = new Map<string, string>(); // iconName -> /assets/icons/<name>.webp
  private uiFiles = new Map<string, string>(); // assetId -> /assets/<folder>/<file>.webp

  private loadedTextures = new Map<string, THREE.Texture>();
  private textureBytesByKey = new Map<string, number>();
  private fallbackTextures = new Map<string, THREE.Texture>();
  private externalGpuBytes = new Map<string, { count: number; bytes: number }>();

  private currentQualityConfig: TextureQualityConfig;
  private loadingState: AssetLoadingState;

  private loadingListeners = new Set<(state: AssetLoadingState) => void>();
  private textureUpdateListeners = new Set<() => void>();
  private loadGeneration = 0;
  private disposed = false;

  constructor(initialQualityConfig: TextureQualityConfig) {
    this.currentQualityConfig = { ...initialQualityConfig };
    this.loadingState = {
      active: false,
      progress: 1,
      loaded: 0,
      total: 0,
      tip: pickRandomLoadingTip(0.25),
      backgroundUrl: null,
    };
  }

  public getLoadingState(): AssetLoadingState {
    return { ...this.loadingState };
  }

  public subscribeLoading(cb: (state: AssetLoadingState) => void): () => void {
    this.loadingListeners.add(cb);
    cb(this.getLoadingState());
    return () => {
      this.loadingListeners.delete(cb);
    };
  }

  public subscribeTexturesUpdated(cb: () => void): () => void {
    this.textureUpdateListeners.add(cb);
    return () => {
      this.textureUpdateListeners.delete(cb);
    };
  }

  private emitLoading(): void {
    const snap = this.getLoadingState();
    this.loadingListeners.forEach((cb) => cb(snap));
  }

  private emitTexturesUpdated(): void {
    this.textureUpdateListeners.forEach((cb) => cb());
  }

  public registerSubsystemGpuUsage(key: string, count: number, bytes: number): void {
    this.externalGpuBytes.set(key, { count, bytes });
  }

  public isManifestPresent(): boolean {
    return this.manifest !== null && this.manifest.assets.length > 0;
  }

  public getQualityConfig(): TextureQualityConfig {
    return { ...this.currentQualityConfig };
  }

  public getTileScale(assetId: string, fallback = 4): number {
    const entry = this.entriesById.get(assetId);
    return entry?.tileScale ?? fallback;
  }

  public getIconUrl(iconName: string): string | null {
    return this.uiIcons.get(iconName) ?? null;
  }

  public getBrandOrThumbUrl(assetId: string): string | null {
    return this.uiFiles.get(assetId) ?? null;
  }

  public getUiMaps(): { icons: Record<string, string>; files: Record<string, string> } {
    return {
      icons: Object.fromEntries(this.uiIcons.entries()),
      files: Object.fromEntries(this.uiFiles.entries()),
    };
  }

  public getTexture(key: string): THREE.Texture | null {
    if (!this.currentQualityConfig.enabled) return null;
    return this.loadedTextures.get(key) ?? null;
  }

  public getTextureOrFallback(
    assetKey: string,
    fallbackKind: Parameters<typeof buildProceduralFallbackTexture>[0],
    variantIdx = 0
  ): THREE.Texture {
    const real = this.getTexture(assetKey);
    if (real) return real;
    const fbKey = `${fallbackKind}:${variantIdx}`;
    let fb = this.fallbackTextures.get(fbKey);
    if (!fb) {
      fb = buildProceduralFallbackTexture(fallbackKind, variantIdx);
      this.textureBytesByKey.set(`__fb:${fbKey}`, estimateTextureGpuBytes(128, 128, true));
      this.fallbackTextures.set(fbKey, fb);
    }
    return fb;
  }

  public getStats(): AssetTextureStats {
    let bytes = 0;
    for (const b of this.textureBytesByKey.values()) {
      bytes += b;
    }
    let extraCount = 0;
    for (const item of this.externalGpuBytes.values()) {
      bytes += item.bytes;
      extraCount += item.count;
    }
    const activeWebglTextures =
      this.loadedTextures.size + this.fallbackTextures.size + extraCount;

    return {
      activeWebglTextures,
      loadedManifestTextures: this.loadedTextures.size,
      estimatedGpuBytes: bytes,
      estimatedGpuMb: Number((bytes / (1024 * 1024)).toFixed(1)),
      manifestPresent: this.isManifestPresent(),
      texturesEnabled: this.currentQualityConfig.enabled,
      variantLabel: !this.currentQualityConfig.enabled
        ? 'off'
        : this.currentQualityConfig.prefer512
          ? '512'
          : '1024',
    };
  }

  public async initializeAndLoad(): Promise<void> {
    if (this.disposed) return;

    // Probe server first so a missing /assets folder or individual missing files never emit 404 console errors
    let parsed: ParsedAssetManifest | null = null;
    try {
      const probeRes = await fetch('/api/assets/pack-manifest', { cache: 'no-store' });
      if (probeRes.ok) {
        const probeJson = (await probeRes.json()) as {
          present?: boolean;
          manifest?: unknown;
          existingFiles?: string[];
        };
        if (probeJson.present && Array.isArray(probeJson.existingFiles)) {
          this.existingFiles = new Set(probeJson.existingFiles);
          // Read assets/manifest.json directly when present as required
          const manRes = await fetch('/assets/manifest.json', { cache: 'no-store' });
          if (manRes.ok) {
            parsed = parseAssetManifest(await manRes.json());
          } else if (probeJson.manifest) {
            parsed = parseAssetManifest(probeJson.manifest);
          }
        }
      }
    } catch {
      parsed = null;
    }

    if (!parsed || parsed.assets.length === 0) {
      this.manifest = null;
      this.loadingState = {
        active: false,
        progress: 1,
        loaded: 0,
        total: 0,
        tip: pickRandomLoadingTip(),
        backgroundUrl: null,
      };
      this.emitLoading();
      this.emitTexturesUpdated();
      return;
    }

    this.manifest = parsed;
    this.entriesById.clear();
    this.uiIcons.clear();
    this.uiFiles.clear();

    for (const entry of parsed.assets) {
      this.entriesById.set(entry.id, entry);
      if (entry.flags.isSpriteSheet) {
        for (const [k, relPath] of Object.entries(entry.paths)) {
          if (!k.startsWith('piece:')) continue;
          if (this.existingFiles && !this.existingFiles.has(relPath)) continue;
          const pieceName = k.split(':')[1];
          if (pieceName) {
            this.uiIcons.set(pieceName, toWebUrl(relPath));
          }
        }
      } else if (entry.category === 'thumbnails' || entry.category === 'brand') {
        const relPath = selectTextureVariantPath(entry, false, this.existingFiles);
        if (relPath) {
          this.uiFiles.set(entry.id, toWebUrl(relPath));
        }
      }
    }

    // Update browser favicon if brand-app-icon exists
    const appIconUrl = this.uiFiles.get('brand-app-icon');
    if (appIconUrl && typeof document !== 'undefined') {
      const link = document.getElementById('app-favicon') as HTMLLinkElement | null;
      if (link) {
        link.type = 'image/webp';
        link.href = appIconUrl;
      }
    }

    await this.reloadWebglTextures(true);
  }

  public async updateQuality(nextCfg: TextureQualityConfig): Promise<void> {
    const prev = this.currentQualityConfig;
    const resolutionChanged =
      prev.enabled !== nextCfg.enabled || prev.prefer512 !== nextCfg.prefer512;
    const anisoChanged = prev.anisotropy !== nextCfg.anisotropy;
    this.currentQualityConfig = { ...nextCfg };

    if (!resolutionChanged) {
      if (anisoChanged) {
        for (const tex of this.loadedTextures.values()) {
          tex.anisotropy = nextCfg.anisotropy;
          tex.needsUpdate = true;
        }
        this.emitTexturesUpdated();
      }
      return;
    }

    await this.reloadWebglTextures(false);
  }

  private disposeLoadedWebglTextures(): void {
    for (const tex of this.loadedTextures.values()) {
      tex.dispose();
    }
    this.loadedTextures.clear();
    for (const key of Array.from(this.textureBytesByKey.keys())) {
      if (!key.startsWith('__fb:')) {
        this.textureBytesByKey.delete(key);
      }
    }
  }

  private async reloadWebglTextures(showLoadingScreen: boolean): Promise<void> {
    const gen = ++this.loadGeneration;
    this.disposeLoadedWebglTextures();

    if (!this.manifest || !this.currentQualityConfig.enabled) {
      this.loadingState = {
        active: false,
        progress: 1,
        loaded: 0,
        total: 0,
        tip: pickRandomLoadingTip(),
        backgroundUrl: null,
      };
      this.emitLoading();
      this.emitTexturesUpdated();
      return;
    }

    const prefer512 = this.currentQualityConfig.prefer512;
    const targetAniso = this.currentQualityConfig.anisotropy;

    interface TextureLoadTask {
      key: string;
      url: string;
      srgb: boolean;
      seamless: boolean;
      tileScale: number | null;
      isOptionalBumpOrRough: boolean;
      maxDim: number;
    }

    const tasks: TextureLoadTask[] = [];
    const webglCategories = new Set(['ground', 'roads', 'decals', 'materials', 'sky', 'vfx']);

    for (const entry of this.manifest.assets) {
      if (!webglCategories.has(entry.category)) continue;

      const colorRel = selectTextureVariantPath(entry, prefer512, this.existingFiles);
      const maxDim =
        entry.category === 'decals' || entry.category === 'vfx'
          ? prefer512
            ? 256
            : 512
          : prefer512
            ? 512
            : 1024;

      if (colorRel) {
        tasks.push({
          key: entry.id,
          url: toWebUrl(colorRel),
          srgb: true,
          seamless: entry.flags.seamless,
          tileScale: entry.tileScale,
          isOptionalBumpOrRough: false,
          maxDim,
        });
      }

      // Ground bump maps for terrain shading; skip bump/roughness on phone if nearing 96 MB budget
      if (entry.category === 'ground' && entry.flags.derivedMaps) {
        const bumpRel = entry.paths.bump;
        if (bumpRel && (!this.existingFiles || this.existingFiles.has(bumpRel))) {
          tasks.push({
            key: `${entry.id}-bump`,
            url: toWebUrl(bumpRel),
            srgb: false,
            seamless: entry.flags.seamless,
            tileScale: entry.tileScale,
            isOptionalBumpOrRough: true,
            maxDim: prefer512 ? 512 : 1024,
          });
        }
      }
    }

    if (tasks.length === 0) {
      this.loadingState = {
        active: false,
        progress: 1,
        loaded: 0,
        total: 0,
        tip: pickRandomLoadingTip(),
        backgroundUrl: null,
      };
      this.emitLoading();
      this.emitTexturesUpdated();
      return;
    }

    const bg1 = this.uiFiles.get('screen-loading-1') ?? null;
    const bg2 = this.uiFiles.get('screen-loading-2') ?? null;
    const chosenBg = bg1 && bg2 ? (Math.random() < 0.5 ? bg1 : bg2) : bg1 ?? bg2;

    if (showLoadingScreen) {
      this.loadingState = {
        active: true,
        progress: 0,
        loaded: 0,
        total: tasks.length,
        tip: pickRandomLoadingTip(),
        backgroundUrl: chosenBg,
      };
      this.emitLoading();
    }

    const phoneMaxBytes = PHONE_TEXTURE_MEMORY_BUDGET_MB * 1024 * 1024;
    let estimatedTotalBytes = 0;

    await new Promise<void>((resolve) => {
      const manager = new THREE.LoadingManager();
      let settled = 0;

      const finishIfDone = () => {
        if (settled >= tasks.length || gen !== this.loadGeneration || this.disposed) {
          resolve();
        }
      };

      manager.onProgress = (_url, itemsLoaded, itemsTotal) => {
        if (gen !== this.loadGeneration || this.disposed || !showLoadingScreen) return;
        this.loadingState = {
          ...this.loadingState,
          active: true,
          loaded: itemsLoaded,
          total: itemsTotal,
          progress: itemsTotal > 0 ? itemsLoaded / itemsTotal : 1,
        };
        this.emitLoading();
      };

      manager.onLoad = () => {
        resolve();
      };

      const loader = new THREE.TextureLoader(manager);

      for (const task of tasks) {
        loader.load(
          task.url,
          (tex) => {
            settled++;
            if (gen !== this.loadGeneration || this.disposed) {
              tex.dispose();
              finishIfDone();
              return;
            }

            let finalTex: THREE.Texture = tex;
            const img = tex.image as { width?: number; height?: number } | undefined;
            let w = img?.width || task.maxDim;
            let h = img?.height || task.maxDim;

            // Downsample oversized WebP (e.g. 1024 bump map on touch device) on canvas to honor phone 96 MB cap
            if (prefer512 && Math.max(w, h) > task.maxDim && typeof document !== 'undefined') {
              const scale = task.maxDim / Math.max(w, h);
              const nw = Math.max(64, Math.round(w * scale));
              const nh = Math.max(64, Math.round(h * scale));
              const canvas = document.createElement('canvas');
              canvas.width = nw;
              canvas.height = nh;
              const ctx = canvas.getContext('2d');
              if (ctx && tex.image) {
                ctx.drawImage(tex.image as CanvasImageSource, 0, 0, nw, nh);
                tex.dispose();
                finalTex = new THREE.CanvasTexture(canvas);
                w = nw;
                h = nh;
              }
            }

            const gpuBytes = estimateTextureGpuBytes(w, h, true);
            if (
              prefer512 &&
              task.isOptionalBumpOrRough &&
              estimatedTotalBytes + gpuBytes > phoneMaxBytes * 0.88
            ) {
              finalTex.dispose();
              finishIfDone();
              return;
            }

            estimatedTotalBytes += gpuBytes;
            finalTex.colorSpace = task.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
            finalTex.generateMipmaps = true;
            finalTex.minFilter = THREE.LinearMipmapLinearFilter;
            finalTex.magFilter = THREE.LinearFilter;
            finalTex.anisotropy = targetAniso;
            if (task.seamless) {
              finalTex.wrapS = THREE.RepeatWrapping;
              finalTex.wrapT = THREE.RepeatWrapping;
            } else {
              finalTex.wrapS = THREE.ClampToEdgeWrapping;
              finalTex.wrapT = THREE.ClampToEdgeWrapping;
            }
            finalTex.needsUpdate = true;

            this.loadedTextures.set(task.key, finalTex);
            this.textureBytesByKey.set(task.key, gpuBytes);
            finishIfDone();
          },
          undefined,
          () => {
            settled++;
            finishIfDone();
          }
        );
      }
    });

    if (gen !== this.loadGeneration || this.disposed) return;

    this.loadingState = {
      ...this.loadingState,
      active: false,
      progress: 1,
      loaded: tasks.length,
      total: tasks.length,
    };
    this.emitLoading();
    this.emitTexturesUpdated();
  }

  public dispose(): void {
    this.disposed = true;
    this.disposeLoadedWebglTextures();
    for (const tex of this.fallbackTextures.values()) {
      tex.dispose();
    }
    this.fallbackTextures.clear();
    this.textureBytesByKey.clear();
    this.loadingListeners.clear();
    this.textureUpdateListeners.clear();
  }
}

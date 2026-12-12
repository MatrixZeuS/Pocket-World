export type ManifestCategoryId = 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G' | 'H' | 'I';

export type ApiImageSize = '1K' | '2K';

export type AspectRatioOption = '1:1' | '16:9' | '21:9' | '4:3' | '3:4';

export interface ExportSizeSpec {
  label: string;
  width: number;
  height: number;
}

export interface ManifestItemDef {
  id: string;
  label: string;
  category: ManifestCategoryId;
  categoryFolder: string;
  prompt: string;
  apiSize: ApiImageSize;
  aspectRatio: AspectRatioOption;
  transparent: boolean;
  seamless: boolean;
  derivedMaps: boolean;
  isSpriteSheet: boolean;
  expectedPieceCount?: number;
  defaultPieceNames?: string[];
  exportVariants: ExportSizeSpec[];
  tileScaleWorldUnits: number | null;
}

export interface CategoryMeta {
  id: ManifestCategoryId;
  title: string;
  subtitle: string;
  folder: string;
}

export interface SlicedPieceRecord {
  id: string;
  name: string;
  pngDataUrl: string;
  width: number;
  height: number;
  bbox: { x: number; y: number; w: number; h: number };
}

export interface StoredAssetRecord {
  id: string;
  promptOverride?: string;
  apiSizeOverride?: ApiImageSize;
  seamlessEnabledOverride?: boolean;
  originalPngDataUrl: string | null;
  originalWidth: number;
  originalHeight: number;
  approved: boolean;
  repeatWarning: string | null;
  seamlessApplied: boolean;
  slicedPieces: SlicedPieceRecord[];
  modelUsed: string | null;
  updatedAt: number;
}

export interface StyleAnchorCandidate {
  id: string;
  pngDataUrl: string;
  modelUsed: string;
  createdAt: number;
}

export interface StyleAnchorState {
  candidates: StyleAnchorCandidate[];
  selectedIndex: number | null;
}

export interface ServerStatus {
  available: boolean;
  requestedModel?: string;
  activeModel?: string;
  fallbackUsed?: boolean;
  availableNanoBananaModels?: string[];
}

export interface ProcessedAssetExport {
  id: string;
  category: string;
  files: Array<{
    zipPath: string;
    sizeKey: string;
    blob: Blob;
    bytes: number;
    isWebp: boolean;
  }>;
  tileScale: number | null;
  flags: {
    transparent: boolean;
    seamless: boolean;
    derivedMaps: boolean;
    isSpriteSheet: boolean;
    repeatWarning: string | null;
  };
  webpTotalBytes: number;
}

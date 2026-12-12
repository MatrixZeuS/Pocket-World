import {
  detectRepeatOrSeam,
  generateBumpMapRGBA,
  generateRoughnessMapRGBA,
  makeSeamlessRGBA,
  sliceSpriteSheetBoxes,
  trimAndPadSpriteRGBA,
} from './postprocess';
import {
  ManifestItemDef,
  ProcessedAssetExport,
  SlicedPieceRecord,
  StoredAssetRecord,
} from './types';

function loadImageFromDataUrl(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to decode image data'));
    img.src = dataUrl;
  });
}

function canvasFromRgba(rgba: Uint8ClampedArray, width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  const imgData = ctx.createImageData(width, height);
  imgData.data.set(rgba);
  ctx.putImageData(imgData, 0, 0);
  return canvas;
}

function resizeCanvasCoverOrStretch(
  source: HTMLCanvasElement,
  targetW: number,
  targetH: number,
  transparent: boolean
): HTMLCanvasElement {
  const out = document.createElement('canvas');
  out.width = targetW;
  out.height = targetH;
  const ctx = out.getContext('2d', { alpha: transparent })!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const srcRatio = source.width / source.height;
  const dstRatio = targetW / targetH;
  let sx = 0;
  let sy = 0;
  let sw = source.width;
  let sh = source.height;

  // Center-crop cleanly if aspect differs (e.g. 16:9 -> 1200x630)
  if (Math.abs(srcRatio - dstRatio) > 0.02) {
    if (srcRatio > dstRatio) {
      sw = Math.round(source.height * dstRatio);
      sx = Math.round((source.width - sw) / 2);
    } else {
      sh = Math.round(source.width / dstRatio);
      sy = Math.round((source.height - sh) / 2);
    }
  }

  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, targetW, targetH);
  return out;
}

function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error(`Failed to encode ${type}`));
          return;
        }
        resolve(blob);
      },
      type,
      quality
    );
  });
}

export async function dataUrlToPngBlob(dataUrl: string): Promise<Blob> {
  const res = await fetch(dataUrl);
  return res.blob();
}

export async function decodeDataUrlToRgba(dataUrl: string): Promise<{
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
}> {
  const img = await loadImageFromDataUrl(dataUrl);
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth || img.width;
  canvas.height = img.naturalHeight || img.height;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(img, 0, 0);
  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return {
    rgba: imgData.data,
    width: canvas.width,
    height: canvas.height,
  };
}

export async function analyzeAndProcessSeamlessPreview(
  originalPngDataUrl: string,
  applySeamless: boolean
): Promise<{
  previewDataUrl: string;
  tiled3x3DataUrl: string;
  bumpDataUrl: string;
  roughnessDataUrl: string;
  repeatWarning: string | null;
}> {
  const { rgba, width, height } = await decodeDataUrlToRgba(originalPngDataUrl);
  const baseRgba = applySeamless ? makeSeamlessRGBA(rgba, width, height) : rgba;
  const repeatCheck = detectRepeatOrSeam(baseRgba, width, height);

  const mainCanvas = canvasFromRgba(baseRgba, width, height);
  const previewCanvas = resizeCanvasCoverOrStretch(mainCanvas, 256, 256, false);

  // Build 3x3 tiled preview canvas (384x384)
  const tileSize = 128;
  const smallTile = resizeCanvasCoverOrStretch(mainCanvas, tileSize, tileSize, false);
  const tiledCanvas = document.createElement('canvas');
  tiledCanvas.width = tileSize * 3;
  tiledCanvas.height = tileSize * 3;
  const tCtx = tiledCanvas.getContext('2d')!;
  for (let ty = 0; ty < 3; ty++) {
    for (let tx = 0; tx < 3; tx++) {
      tCtx.drawImage(smallTile, tx * tileSize, ty * tileSize);
    }
  }

  // Derived Sobel bump & roughness previews (downsampled first for fast interactive preview)
  const sampleCanvas = resizeCanvasCoverOrStretch(mainCanvas, 256, 256, false);
  const sampleCtx = sampleCanvas.getContext('2d')!;
  const sampleData = sampleCtx.getImageData(0, 0, 256, 256).data;
  const bumpRgba = generateBumpMapRGBA(sampleData, 256, 256);
  const roughRgba = generateRoughnessMapRGBA(sampleData, 256, 256);

  return {
    previewDataUrl: previewCanvas.toDataURL('image/png'),
    tiled3x3DataUrl: tiledCanvas.toDataURL('image/png'),
    bumpDataUrl: canvasFromRgba(bumpRgba, 256, 256).toDataURL('image/png'),
    roughnessDataUrl: canvasFromRgba(roughRgba, 256, 256).toDataURL('image/png'),
    repeatWarning: repeatCheck.warning,
  };
}

export async function sliceSpriteSheetToRecords(
  originalPngDataUrl: string,
  defaultNames: string[],
  targetSize = 128
): Promise<SlicedPieceRecord[]> {
  const { rgba, width, height } = await decodeDataUrlToRgba(originalPngDataUrl);
  const boxes = sliceSpriteSheetBoxes(rgba, width, height);

  return boxes.map((box, index) => {
    const pieceRgba = trimAndPadSpriteRGBA(rgba, width, height, box, targetSize, 0.08);
    const pieceCanvas = canvasFromRgba(pieceRgba, targetSize, targetSize);
    const defaultName = defaultNames[index] || `icon-${String(index + 1).padStart(2, '0')}`;
    return {
      id: `${index}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: defaultName,
      pngDataUrl: pieceCanvas.toDataURL('image/png'),
      width: targetSize,
      height: targetSize,
      bbox: { x: box.x, y: box.y, w: box.w, h: box.h },
    };
  });
}

export async function buildExportForAsset(
  def: ManifestItemDef,
  record: StoredAssetRecord
): Promise<ProcessedAssetExport | null> {
  if (!record.originalPngDataUrl) return null;

  const files: ProcessedAssetExport['files'] = [];
  let webpTotalBytes = 0;

  // Always preserve original PNG in /originals
  const originalBlob = await dataUrlToPngBlob(record.originalPngDataUrl);
  files.push({
    zipPath: `originals/${def.categoryFolder}/${def.id}.png`,
    sizeKey: 'original',
    blob: originalBlob,
    bytes: originalBlob.size,
    isWebp: false,
  });

  if (def.isSpriteSheet) {
    const pieces =
      record.slicedPieces.length > 0
        ? record.slicedPieces
        : await sliceSpriteSheetToRecords(
            record.originalPngDataUrl,
            def.defaultPieceNames || [],
            128
          );

    for (let i = 0; i < pieces.length; i++) {
      const piece = pieces[i];
      const safeName =
        piece.name
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9-_]+/g, '-')
          .replace(/^-+|-+$/g, '') || `${def.id}-${i + 1}`;
      const img = await loadImageFromDataUrl(piece.pngDataUrl);
      const canvas = document.createElement('canvas');
      canvas.width = 128;
      canvas.height = 128;
      const ctx = canvas.getContext('2d', { alpha: true })!;
      ctx.drawImage(img, 0, 0, 128, 128);
      const webpBlob = await canvasToBlob(canvas, 'image/webp', 0.85);
      webpTotalBytes += webpBlob.size;
      files.push({
        zipPath: `assets/${def.categoryFolder}/${safeName}.webp`,
        sizeKey: `piece:${safeName}:128`,
        blob: webpBlob,
        bytes: webpBlob.size,
        isWebp: true,
      });
    }

    return {
      id: def.id,
      category: def.categoryFolder,
      files,
      tileScale: def.tileScaleWorldUnits,
      flags: {
        transparent: def.transparent,
        seamless: false,
        derivedMaps: false,
        isSpriteSheet: true,
        repeatWarning: record.repeatWarning,
      },
      webpTotalBytes,
    };
  }

  const { rgba, width, height } = await decodeDataUrlToRgba(record.originalPngDataUrl);
  const useSeamless = def.seamless && (record.seamlessEnabledOverride ?? true);
  const finalRgba = useSeamless ? makeSeamlessRGBA(rgba, width, height) : rgba;
  const repeatCheck = useSeamless ? detectRepeatOrSeam(finalRgba, width, height) : { warning: null };
  const baseCanvas = canvasFromRgba(finalRgba, width, height);

  // Export color variants
  for (let i = 0; i < def.exportVariants.length; i++) {
    const variant = def.exportVariants[i];
    const sizedCanvas = resizeCanvasCoverOrStretch(
      baseCanvas,
      variant.width,
      variant.height,
      def.transparent
    );
    const webpBlob = await canvasToBlob(sizedCanvas, 'image/webp', 0.85);
    webpTotalBytes += webpBlob.size;
    const suffix = i === 0 ? '' : `-${variant.label}`;
    files.push({
      zipPath: `assets/${def.categoryFolder}/${def.id}${suffix}.webp`,
      sizeKey: variant.label,
      blob: webpBlob,
      bytes: webpBlob.size,
      isWebp: true,
    });
  }

  // Export derived Sobel bump and roughness maps for ground, road, and building textures
  if (def.derivedMaps) {
    const primaryVariant = def.exportVariants[0];
    const primaryCanvas = resizeCanvasCoverOrStretch(
      baseCanvas,
      primaryVariant.width,
      primaryVariant.height,
      false
    );
    const pCtx = primaryCanvas.getContext('2d')!;
    const pData = pCtx.getImageData(0, 0, primaryVariant.width, primaryVariant.height).data;

    const bumpRgba = generateBumpMapRGBA(pData, primaryVariant.width, primaryVariant.height);
    const bumpCanvas = canvasFromRgba(bumpRgba, primaryVariant.width, primaryVariant.height);
    const bumpBlob = await canvasToBlob(bumpCanvas, 'image/webp', 0.85);
    webpTotalBytes += bumpBlob.size;
    files.push({
      zipPath: `assets/${def.categoryFolder}/${def.id}-bump.webp`,
      sizeKey: 'bump',
      blob: bumpBlob,
      bytes: bumpBlob.size,
      isWebp: true,
    });

    const roughRgba = generateRoughnessMapRGBA(pData, primaryVariant.width, primaryVariant.height);
    const roughCanvas = canvasFromRgba(roughRgba, primaryVariant.width, primaryVariant.height);
    const roughBlob = await canvasToBlob(roughCanvas, 'image/webp', 0.85);
    webpTotalBytes += roughBlob.size;
    files.push({
      zipPath: `assets/${def.categoryFolder}/${def.id}-roughness.webp`,
      sizeKey: 'roughness',
      blob: roughBlob,
      bytes: roughBlob.size,
      isWebp: true,
    });
  }

  return {
    id: def.id,
    category: def.categoryFolder,
    files,
    tileScale: def.tileScaleWorldUnits,
    flags: {
      transparent: def.transparent,
      seamless: useSeamless,
      derivedMaps: def.derivedMaps,
      isSpriteSheet: false,
      repeatWarning: repeatCheck.warning,
    },
    webpTotalBytes,
  };
}

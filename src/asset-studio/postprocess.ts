import { ManifestItemDef } from './types';

export interface RgbaBuffer {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export interface SpriteBox {
  x: number;
  y: number;
  w: number;
  h: number;
  area: number;
}

export const WEBP_BUDGET_BYTES = 10 * 1024 * 1024; // 10 MB

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

function smoothstep(t: number): number {
  const c = t < 0 ? 0 : t > 1 ? 1 : t;
  return c * c * (3 - 2 * c);
}

/**
 * Applies two separable half-offset cross-blend passes (horizontal, then vertical)
 * so all four outer edges originate from continuous interior pixels while the
 * center seams fade smoothly across a cosine/smoothstep feather band.
 */
export function makeSeamlessRGBA(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  featherRatio = 0.25
): Uint8ClampedArray {
  const halfW = Math.floor(width / 2);
  const halfH = Math.floor(height / 2);
  const featherW = Math.max(2, Math.min(halfW - 1, width * featherRatio));
  const featherH = Math.max(2, Math.min(halfH - 1, height * featherRatio));

  // Pass 1: Horizontal seamlessness
  const passX = new Uint8ClampedArray(src.length);
  for (let x = 0; x < width; x++) {
    const sx = (x + halfW) % width;
    const dx = Math.abs(x - halfW);
    const wx = smoothstep(Math.max(0, 1 - dx / featherW));
    const inv = 1 - wx;
    for (let y = 0; y < height; y++) {
      const dstIdx = (y * width + x) * 4;
      const shiftedIdx = (y * width + sx) * 4;
      passX[dstIdx] = clampByte(src[shiftedIdx] * inv + src[dstIdx] * wx);
      passX[dstIdx + 1] = clampByte(src[shiftedIdx + 1] * inv + src[dstIdx + 1] * wx);
      passX[dstIdx + 2] = clampByte(src[shiftedIdx + 2] * inv + src[dstIdx + 2] * wx);
      passX[dstIdx + 3] = clampByte(src[shiftedIdx + 3] * inv + src[dstIdx + 3] * wx);
    }
  }

  // Pass 2: Vertical seamlessness
  const out = new Uint8ClampedArray(src.length);
  for (let y = 0; y < height; y++) {
    const sy = (y + halfH) % height;
    const dy = Math.abs(y - halfH);
    const wy = smoothstep(Math.max(0, 1 - dy / featherH));
    const inv = 1 - wy;
    for (let x = 0; x < width; x++) {
      const dstIdx = (y * width + x) * 4;
      const shiftedIdx = (sy * width + x) * 4;
      out[dstIdx] = clampByte(passX[shiftedIdx] * inv + passX[dstIdx] * wy);
      out[dstIdx + 1] = clampByte(passX[shiftedIdx + 1] * inv + passX[dstIdx + 1] * wy);
      out[dstIdx + 2] = clampByte(passX[shiftedIdx + 2] * inv + passX[dstIdx + 2] * wy);
      out[dstIdx + 3] = clampByte(passX[shiftedIdx + 3] * inv + passX[dstIdx + 3] * wy);
    }
  }

  return out;
}

export interface RepeatCheckResult {
  seamDelta: number;
  quadrantSpread: number;
  periodicityScore: number;
  warning: string | null;
}

/**
 * Evaluates boundary continuity and coarse quadrant luminance/periodicity imbalance
 * to flag textures that still exhibit obvious seams or blotchy macro-repeats when tiled.
 */
export function detectRepeatOrSeam(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): RepeatCheckResult {
  if (width < 4 || height < 4) {
    return { seamDelta: 0, quadrantSpread: 0, periodicityScore: 0, warning: null };
  }

  let edgeDiffSum = 0;
  let edgeSamples = 0;
  for (let x = 0; x < width; x++) {
    const top = x * 4;
    const bot = ((height - 1) * width + x) * 4;
    edgeDiffSum +=
      (Math.abs(rgba[top] - rgba[bot]) +
        Math.abs(rgba[top + 1] - rgba[bot + 1]) +
        Math.abs(rgba[top + 2] - rgba[bot + 2])) /
      3;
    edgeSamples++;
  }
  for (let y = 0; y < height; y++) {
    const left = (y * width) * 4;
    const right = (y * width + (width - 1)) * 4;
    edgeDiffSum +=
      (Math.abs(rgba[left] - rgba[right]) +
        Math.abs(rgba[left + 1] - rgba[right + 1]) +
        Math.abs(rgba[left + 2] - rgba[right + 2])) /
      3;
    edgeSamples++;
  }
  const seamDelta = edgeSamples > 0 ? edgeDiffSum / edgeSamples : 0;

  // Coarse 4x4 grid block mean luminance to detect macro-blobs / corner vignetting
  const grid = 4;
  const blockMeans: number[] = [];
  const bw = Math.max(1, Math.floor(width / grid));
  const bh = Math.max(1, Math.floor(height / grid));

  for (let gy = 0; gy < grid; gy++) {
    for (let gx = 0; gx < grid; gx++) {
      let sum = 0;
      let count = 0;
      const y0 = gy * bh;
      const x0 = gx * bw;
      for (let y = y0; y < Math.min(height, y0 + bh); y += 2) {
        for (let x = x0; x < Math.min(width, x0 + bw); x += 2) {
          const i = (y * width + x) * 4;
          sum += 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
          count++;
        }
      }
      blockMeans.push(count > 0 ? sum / count : 0);
    }
  }

  let minBlock = Infinity;
  let maxBlock = -Infinity;
  for (const m of blockMeans) {
    if (m < minBlock) minBlock = m;
    if (m > maxBlock) maxBlock = m;
  }
  const quadrantSpread = maxBlock - minBlock;

  // Check if opposite halves or center band show strong periodic contrast
  let halfDiffSum = 0;
  let halfCount = 0;
  const halfX = Math.floor(width / 2);
  const step = Math.max(1, Math.floor(Math.min(width, height) / 32));
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < halfX; x += step) {
      const i1 = (y * width + x) * 4;
      const i2 = (y * width + (x + halfX)) * 4;
      const l1 = 0.299 * rgba[i1] + 0.587 * rgba[i1 + 1] + 0.114 * rgba[i1 + 2];
      const l2 = 0.299 * rgba[i2] + 0.587 * rgba[i2 + 1] + 0.114 * rgba[i2 + 2];
      halfDiffSum += Math.abs(l1 - l2);
      halfCount++;
    }
  }
  const periodicityScore = halfCount > 0 ? halfDiffSum / halfCount : 0;

  let warning: string | null = null;
  if (seamDelta > 16) {
    warning = `Noticeable edge seam detected (Δ=${seamDelta.toFixed(1)}). Try toggling seamless blend or regenerating.`;
  } else if (quadrantSpread > 26) {
    warning = `Uneven macro brightness across tile (${quadrantSpread.toFixed(0)} luma spread) — may repeat visibly at 3x3.`;
  }

  return { seamDelta, quadrantSpread, periodicityScore, warning };
}

/**
 * Generates a grayscale bump map from perceptual luminance using a wraparound 3x3 Sobel filter
 * blended with normalized local luminance relief.
 */
export function generateBumpMapRGBA(
  src: Uint8ClampedArray,
  width: number,
  height: number
): Uint8ClampedArray {
  const lum = new Float32Array(width * height);
  let minL = 255;
  let maxL = 0;
  for (let i = 0; i < width * height; i++) {
    const p = i * 4;
    const l = 0.299 * src[p] + 0.587 * src[p + 1] + 0.114 * src[p + 2];
    lum[i] = l;
    if (l < minL) minL = l;
    if (l > maxL) maxL = l;
  }

  const lSpan = Math.max(1, maxL - minL);
  const out = new Uint8ClampedArray(src.length);

  const sampleLum = (x: number, y: number): number => {
    const wx = ((x % width) + width) % width;
    const wy = ((y % height) + height) % height;
    return lum[wy * width + wx];
  };

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const tl = sampleLum(x - 1, y - 1);
      const t = sampleLum(x, y - 1);
      const tr = sampleLum(x + 1, y - 1);
      const l = sampleLum(x - 1, y);
      const c = sampleLum(x, y);
      const r = sampleLum(x + 1, y);
      const bl = sampleLum(x - 1, y + 1);
      const b = sampleLum(x, y + 1);
      const br = sampleLum(x + 1, y + 1);

      const gx = -tl + tr - 2 * l + 2 * r - bl + br;
      const gy = -tl - 2 * t - tr + bl + 2 * b + br;
      const sobelMag = Math.min(255, Math.sqrt(gx * gx + gy * gy) * 0.45);
      const normHeight = ((c - minL) / lSpan) * 255;
      const val = clampByte(normHeight * 0.55 + sobelMag * 0.45);

      const idx = (y * width + x) * 4;
      out[idx] = val;
      out[idx + 1] = val;
      out[idx + 2] = val;
      out[idx + 3] = 255;
    }
  }

  return out;
}

/**
 * Generates a grayscale roughness map (darker = smoother/glossier, lighter = rougher/matte)
 * using local luminance variance and color saturation cues with wraparound neighbors.
 */
export function generateRoughnessMapRGBA(
  src: Uint8ClampedArray,
  width: number,
  height: number
): Uint8ClampedArray {
  const lum = new Float32Array(width * height);
  const sat = new Float32Array(width * height);
  for (let i = 0; i < width * height; i++) {
    const p = i * 4;
    const r = src[p];
    const g = src[p + 1];
    const b = src[p + 2];
    lum[i] = 0.299 * r + 0.587 * g + 0.114 * b;
    const mx = Math.max(r, g, b);
    const mn = Math.min(r, g, b);
    sat[i] = mx > 0 ? (mx - mn) / mx : 0;
  }

  const out = new Uint8ClampedArray(src.length);
  const sampleLum = (x: number, y: number): number => {
    const wx = ((x % width) + width) % width;
    const wy = ((y % height) + height) % height;
    return lum[wy * width + wx];
  };

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx1 = y * width + x;
      const c = lum[idx1];
      let diffSum = 0;
      diffSum += Math.abs(c - sampleLum(x - 1, y));
      diffSum += Math.abs(c - sampleLum(x + 1, y));
      diffSum += Math.abs(c - sampleLum(x, y - 1));
      diffSum += Math.abs(c - sampleLum(x, y + 1));
      const localContrast = diffSum * 0.25;

      // Low-contrast glossy hues read slightly smoother; textured grain reads matte
      const baseRoughness = 148 + localContrast * 1.9 - sat[idx1] * 26 + (128 - c) * 0.12;
      const val = clampByte(Math.max(85, Math.min(242, baseRoughness)));

      const p = idx1 * 4;
      out[p] = val;
      out[p + 1] = val;
      out[p + 2] = val;
      out[p + 3] = 255;
    }
  }

  return out;
}

/**
 * Finds connected foreground regions on the alpha channel, merges tiny nearby sub-parts
 * that belong to the same sprite cell (e.g. exclamation dots or pause bars),
 * and sorts all boxes in reading order (top-to-bottom rows, left-to-right within each row).
 */
export function sliceSpriteSheetBoxes(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  options: {
    alphaThreshold?: number;
    minArea?: number;
    mergeGapPx?: number;
    maxMergedCellFraction?: number;
  } = {}
): SpriteBox[] {
  const alphaThreshold = options.alphaThreshold ?? 18;
  const minArea = options.minArea ?? Math.max(12, Math.floor((width * height) / 12000));
  const mergeGapPx = options.mergeGapPx ?? Math.max(4, Math.round(Math.min(width, height) * 0.018));
  const maxCellW = Math.round(width * (options.maxMergedCellFraction ?? 0.26));
  const maxCellH = Math.round(height * (options.maxMergedCellFraction ?? 0.26));

  const visited = new Uint8Array(width * height);
  const rawBoxes: SpriteBox[] = [];
  const queue = new Int32Array(width * height);

  const dx = [-1, 0, 1, -1, 1, -1, 0, 1];
  const dy = [-1, -1, -1, 0, 0, 1, 1, 1];

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const startIdx = y * width + x;
      if (visited[startIdx] || rgba[startIdx * 4 + 3] <= alphaThreshold) {
        continue;
      }

      visited[startIdx] = 1;
      let head = 0;
      let tail = 0;
      queue[tail++] = startIdx;

      let minX = x;
      let maxX = x;
      let minY = y;
      let maxY = y;
      let area = 0;

      while (head < tail) {
        const cur = queue[head++];
        const cx = cur % width;
        const cy = (cur - cx) / width;
        area++;
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        for (let k = 0; k < 8; k++) {
          const nx = cx + dx[k];
          const ny = cy + dy[k];
          if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
          const nIdx = ny * width + nx;
          if (visited[nIdx] || rgba[nIdx * 4 + 3] <= alphaThreshold) continue;
          visited[nIdx] = 1;
          queue[tail++] = nIdx;
        }
      }

      if (area >= minArea) {
        rawBoxes.push({
          x: minX,
          y: minY,
          w: maxX - minX + 1,
          h: maxY - minY + 1,
          area,
        });
      }
    }
  }

  // Merge small nearby sub-islands (like split icon parts) as long as merged bbox fits within a single sprite cell
  const merged: SpriteBox[] = rawBoxes.map((b) => ({ ...b }));
  let changed = true;
  while (changed) {
    changed = false;
    for (let i = 0; i < merged.length; i++) {
      for (let j = i + 1; j < merged.length; j++) {
        const a = merged[i];
        const b = merged[j];
        const gapX = Math.max(0, Math.max(a.x, b.x) - Math.min(a.x + a.w, b.x + b.w));
        const gapY = Math.max(0, Math.max(a.y, b.y) - Math.min(a.y + a.h, b.y + b.h));
        if (gapX <= mergeGapPx && gapY <= mergeGapPx) {
          const nx = Math.min(a.x, b.x);
          const ny = Math.min(a.y, b.y);
          const nw = Math.max(a.x + a.w, b.x + b.w) - nx;
          const nh = Math.max(a.y + a.h, b.y + b.h) - ny;
          if (nw <= maxCellW && nh <= maxCellH) {
            merged[i] = { x: nx, y: ny, w: nw, h: nh, area: a.area + b.area };
            merged.splice(j, 1);
            changed = true;
            break;
          }
        }
      }
      if (changed) break;
    }
  }

  if (merged.length === 0) return [];

  // Sort in reading order: group into rows by vertical center proximity, then left-to-right
  const heights = merged.map((b) => b.h).sort((a, b) => a - b);
  const medianH = heights[Math.floor(heights.length / 2)] || 16;
  const rowTolerance = Math.max(medianH * 0.55, height * 0.05);

  const byY = [...merged].sort((a, b) => a.y + a.h / 2 - (b.y + b.h / 2));
  const rows: SpriteBox[][] = [];

  for (const box of byY) {
    const cy = box.y + box.h / 2;
    const lastRow = rows[rows.length - 1];
    if (!lastRow) {
      rows.push([box]);
    } else {
      const rowCy =
        lastRow.reduce((acc, item) => acc + item.y + item.h / 2, 0) / lastRow.length;
      if (Math.abs(cy - rowCy) <= rowTolerance) {
        lastRow.push(box);
      } else {
        rows.push([box]);
      }
    }
  }

  const sorted: SpriteBox[] = [];
  for (const row of rows) {
    row.sort((a, b) => a.x - b.x);
    sorted.push(...row);
  }

  return sorted;
}

/**
 * Extracts a trimmed sprite box and scales/centers it with bilinear sampling
 * into a padded square targetSize x targetSize RGBA buffer.
 */
export function trimAndPadSpriteRGBA(
  src: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  box: SpriteBox,
  targetSize: number,
  padRatio = 0.08
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(targetSize * targetSize * 4);
  if (box.w <= 0 || box.h <= 0 || targetSize <= 0) return out;

  const usable = Math.max(1, targetSize * (1 - padRatio * 2));
  const scale = Math.min(usable / box.w, usable / box.h);
  const drawW = box.w * scale;
  const drawH = box.h * scale;
  const offsetX = (targetSize - drawW) / 2;
  const offsetY = (targetSize - drawH) / 2;

  for (let dy = 0; dy < targetSize; dy++) {
    const syFloat = (dy - offsetY) / scale;
    if (syFloat < 0 || syFloat >= box.h) continue;
    const sy0 = Math.min(srcH - 1, Math.max(0, box.y + Math.floor(syFloat)));
    const sy1 = Math.min(box.y + box.h - 1, Math.min(srcH - 1, sy0 + 1));
    const fy = syFloat - Math.floor(syFloat);

    for (let dx = 0; dx < targetSize; dx++) {
      const sxFloat = (dx - offsetX) / scale;
      if (sxFloat < 0 || sxFloat >= box.w) continue;
      const sx0 = Math.min(srcW - 1, Math.max(0, box.x + Math.floor(sxFloat)));
      const sx1 = Math.min(box.x + box.w - 1, Math.min(srcW - 1, sx0 + 1));
      const fx = sxFloat - Math.floor(sxFloat);

      const i00 = (sy0 * srcW + sx0) * 4;
      const i10 = (sy0 * srcW + sx1) * 4;
      const i01 = (sy1 * srcW + sx0) * 4;
      const i11 = (sy1 * srcW + sx1) * 4;

      const outIdx = (dy * targetSize + dx) * 4;
      for (let c = 0; c < 4; c++) {
        const top = src[i00 + c] * (1 - fx) + src[i10 + c] * fx;
        const bot = src[i01 + c] * (1 - fx) + src[i11 + c] * fx;
        out[outIdx + c] = clampByte(top * (1 - fy) + bot * fy);
      }
    }
  }

  return out;
}

export interface BudgetStatus {
  totalBytes: number;
  totalMB: number;
  budgetMB: number;
  percentUsed: number;
  exceedsBudget: boolean;
}

export function calculateBudgetStatus(totalWebpBytes: number): BudgetStatus {
  const totalMB = totalWebpBytes / (1024 * 1024);
  const budgetMB = WEBP_BUDGET_BYTES / (1024 * 1024);
  return {
    totalBytes: totalWebpBytes,
    totalMB,
    budgetMB,
    percentUsed: Math.min(100, (totalWebpBytes / WEBP_BUDGET_BYTES) * 100),
    exceedsBudget: totalWebpBytes > WEBP_BUDGET_BYTES,
  };
}

export interface ManifestJsonEntry {
  id: string;
  category: string;
  paths: Record<string, string>;
  tileScale: number | null;
  flags: {
    transparent: boolean;
    seamless: boolean;
    derivedMaps: boolean;
    isSpriteSheet: boolean;
    repeatWarning: string | null;
  };
}

export function buildExportManifestJson(entries: ManifestJsonEntry[]): string {
  return JSON.stringify(
    {
      game: 'Tiny Metropolis',
      generatedAt: new Date().toISOString(),
      format: 'webp',
      quality: 0.85,
      assets: entries,
    },
    null,
    2
  );
}

export function buildCreditsText(modelsUsed: string[], itemDefs: ManifestItemDef[]): string {
  const uniqueModels = Array.from(new Set(modelsUsed.filter(Boolean)));
  const modelLine = uniqueModels.length > 0 ? uniqueModels.join(', ') : 'gemini-nano-banana-3';
  return [
    'Tiny Metropolis — Asset Pack Credits & Provenance',
    '=================================================',
    '',
    `Generator Model: Nano Banana 3 (${modelLine})`,
    'Watermark Notice: Generated visual assets carry invisible Google DeepMind SynthID digital watermarks.',
    `Total Manifest Definitions: ${itemDefs.length}`,
    '',
    'Exported WebP assets are stored under assets/<category>/ along with assets/manifest.json.',
    'Unprocessed original PNG generations are archived under originals/<category>/.',
    '',
  ].join('\n');
}

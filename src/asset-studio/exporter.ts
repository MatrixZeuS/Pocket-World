import { buildExportForAsset } from './canvasPipeline';
import {
  ManifestJsonEntry,
  buildCreditsText,
  buildExportManifestJson,
  calculateBudgetStatus,
} from './postprocess';
import { ManifestItemDef, StoredAssetRecord } from './types';

const JSZIP_CDN_URL = 'https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js';

interface JSZipInstance {
  file(path: string, data: Blob | string): void;
  generateAsync(options: { type: 'blob'; compression?: string }): Promise<Blob>;
}

interface JSZipConstructor {
  new (): JSZipInstance;
}

declare global {
  interface Window {
    JSZip?: JSZipConstructor;
  }
}

let jsZipLoadPromise: Promise<JSZipConstructor> | null = null;

export function loadJSZipFromCdn(): Promise<JSZipConstructor> {
  if (typeof window !== 'undefined' && window.JSZip) {
    return Promise.resolve(window.JSZip);
  }
  if (jsZipLoadPromise) {
    return jsZipLoadPromise;
  }

  jsZipLoadPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = JSZIP_CDN_URL;
    script.async = true;
    script.crossOrigin = 'anonymous';
    script.onload = () => {
      if (window.JSZip) {
        resolve(window.JSZip);
      } else {
        jsZipLoadPromise = null;
        reject(new Error('JSZip loaded from CDN but global constructor was missing.'));
      }
    };
    script.onerror = () => {
      jsZipLoadPromise = null;
      reject(new Error(`Failed to load JSZip from pinned CDN (${JSZIP_CDN_URL}).`));
    };
    document.head.appendChild(script);
  });

  return jsZipLoadPromise;
}

export interface ExportZipProgress {
  done: number;
  total: number;
  currentId: string;
}

export async function exportApprovedAssetsZip(
  manifestDefs: ManifestItemDef[],
  records: Record<string, StoredAssetRecord>,
  options: {
    onlyApproved?: boolean;
    onProgress?: (p: ExportZipProgress) => void;
  } = {}
): Promise<{
  zipBlob: Blob;
  exportedCount: number;
  totalWebpBytes: number;
  exceedsBudget: boolean;
}> {
  const onlyApproved = options.onlyApproved ?? true;
  const candidates = manifestDefs.filter((def) => {
    const rec = records[def.id];
    if (!rec || !rec.originalPngDataUrl) return false;
    return onlyApproved ? rec.approved : true;
  });

  if (candidates.length === 0) {
    throw new Error(
      onlyApproved
        ? 'No approved assets yet. Approve at least one asset before exporting.'
        : 'No generated assets to export yet.'
    );
  }

  const JSZip = await loadJSZipFromCdn();
  const zip = new JSZip();

  const manifestEntries: ManifestJsonEntry[] = [];
  const modelsUsed: string[] = [];
  let totalWebpBytes = 0;

  for (let i = 0; i < candidates.length; i++) {
    const def = candidates[i];
    const rec = records[def.id];
    options.onProgress?.({ done: i, total: candidates.length, currentId: def.id });

    const processed = await buildExportForAsset(def, rec);
    if (!processed) continue;

    if (rec.modelUsed) modelsUsed.push(rec.modelUsed);
    totalWebpBytes += processed.webpTotalBytes;

    const paths: Record<string, string> = {};
    for (const file of processed.files) {
      zip.file(file.zipPath, file.blob);
      if (file.isWebp) {
        paths[file.sizeKey] = file.zipPath;
      }
    }

    manifestEntries.push({
      id: processed.id,
      category: processed.category,
      paths,
      tileScale: processed.tileScale,
      flags: processed.flags,
    });
  }

  options.onProgress?.({
    done: candidates.length,
    total: candidates.length,
    currentId: 'packaging',
  });

  zip.file('assets/manifest.json', buildExportManifestJson(manifestEntries));
  zip.file('CREDITS.txt', buildCreditsText(modelsUsed, candidates));

  const zipBlob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
  const budget = calculateBudgetStatus(totalWebpBytes);

  return {
    zipBlob,
    exportedCount: candidates.length,
    totalWebpBytes,
    exceedsBudget: budget.exceedsBudget,
  };
}

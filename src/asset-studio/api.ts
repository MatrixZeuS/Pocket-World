import { ApiImageSize, AspectRatioOption, ServerStatus } from './types';

export interface GenerateAssetRequest {
  prompt: string;
  imageSize: ApiImageSize;
  aspectRatio: AspectRatioOption;
  transparent: boolean;
  referenceImageBase64?: string;
  referenceMimeType?: string;
}

export interface GenerateAssetResponse {
  imageBase64: string;
  mimeType: string;
  modelUsed: string;
  requestedModel: string;
  fallbackUsed: boolean;
}

export class StudioHttpError extends Error {
  status: number;
  retryable: boolean;
  retryAfterMs?: number;

  constructor(message: string, status: number, retryable: boolean, retryAfterMs?: number) {
    super(message);
    this.status = status;
    this.retryable = retryable;
    this.retryAfterMs = retryAfterMs;
  }
}

export async function checkStudioAvailability(): Promise<ServerStatus> {
  try {
    const res = await fetch('/api/assets/status', {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      return { available: false };
    }
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      return { available: false };
    }
    const data = (await res.json()) as ServerStatus;
    if (!data || data.available !== true) {
      return { available: false };
    }
    return data;
  } catch {
    return { available: false };
  }
}

export function computeBackoffDelayMs(attempt: number, retryAfterMs?: number, randomValue = Math.random()): number {
  if (typeof retryAfterMs === 'number' && retryAfterMs > 0) {
    return Math.min(30_000, retryAfterMs);
  }
  const base = 1000 * Math.pow(2, attempt);
  const jitter = Math.round(randomValue * 450);
  return Math.min(20_000, base + jitter);
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export async function generateImageWithRetry(
  req: GenerateAssetRequest,
  options: {
    signal?: AbortSignal;
    maxRetries?: number;
    onRetry?: (attempt: number, delayMs: number, status: number) => void;
    fetchImpl?: typeof fetch;
  } = {}
): Promise<GenerateAssetResponse> {
  const maxRetries = options.maxRetries ?? 4;
  const fetchFn = options.fetchImpl ?? fetch;

  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (options.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    try {
      const res = await fetchFn('/api/assets/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(req),
        signal: options.signal,
      });

      if (res.ok) {
        return (await res.json()) as GenerateAssetResponse;
      }

      const retryAfterHeader = res.headers.get('Retry-After');
      const retryAfterMs =
        retryAfterHeader && /^\d+$/.test(retryAfterHeader.trim())
          ? Number(retryAfterHeader.trim()) * 1000
          : undefined;

      let errMsg = `HTTP ${res.status}`;
      let retryable = res.status === 429 || res.status >= 500;
      try {
        const body = (await res.json()) as { error?: string; retryable?: boolean };
        if (body.error) errMsg = body.error;
        if (typeof body.retryable === 'boolean') retryable = body.retryable;
      } catch {
        // ignore JSON parse errors
      }

      const err = new StudioHttpError(errMsg, res.status, retryable, retryAfterMs);
      if (!retryable || attempt >= maxRetries) {
        throw err;
      }
      lastError = err;
      const delayMs = computeBackoffDelayMs(attempt, retryAfterMs);
      options.onRetry?.(attempt + 1, delayMs, res.status);
      await sleepWithAbort(delayMs, options.signal);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw err;
      }
      if (err instanceof StudioHttpError && !err.retryable) {
        throw err;
      }
      lastError = err;
      if (attempt >= maxRetries) {
        throw err;
      }
      const status = err instanceof StudioHttpError ? err.status : 503;
      const delayMs = computeBackoffDelayMs(attempt, err instanceof StudioHttpError ? err.retryAfterMs : undefined);
      options.onRetry?.(attempt + 1, delayMs, status);
      await sleepWithAbort(delayMs, options.signal);
    }
  }

  throw lastError instanceof Error ? lastError : new Error('Generation failed');
}

export async function runBatchQueue<T>(
  items: T[],
  worker: (item: T, index: number) => Promise<void>,
  options: {
    concurrency?: number;
    signal?: AbortSignal;
    onProgress?: (completed: number, total: number, inFlight: number) => void;
  } = {}
): Promise<{ completed: number; failed: Array<{ index: number; error: string }>; cancelled: boolean }> {
  const concurrency = Math.max(1, options.concurrency ?? 2);
  let cursor = 0;
  let completed = 0;
  let inFlight = 0;
  const failed: Array<{ index: number; error: string }> = [];

  options.onProgress?.(0, items.length, 0);

  async function runner(): Promise<void> {
    while (!options.signal?.aborted) {
      const idx = cursor++;
      if (idx >= items.length) {
        return;
      }
      inFlight++;
      options.onProgress?.(completed, items.length, inFlight);
      try {
        await worker(items[idx], idx);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          inFlight--;
          options.onProgress?.(completed, items.length, inFlight);
          return;
        }
        failed.push({
          index: idx,
          error: err instanceof Error ? err.message : String(err),
        });
      }
      inFlight--;
      completed++;
      options.onProgress?.(completed, items.length, inFlight);
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => runner());
  await Promise.all(workers);

  return {
    completed,
    failed,
    cancelled: Boolean(options.signal?.aborted),
  };
}

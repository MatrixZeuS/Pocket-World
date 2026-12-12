import 'dotenv/config';
import express, { Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { Background, GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const REQUESTED_MODEL = 'gemini-nano-banana-3';
const PORT = Number(process.env.PORT || 3000);

function getConfiguredApiKey(): string | null {
  const raw = process.env.GEMINI_API_KEY?.trim();
  if (!raw || raw === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return raw;
}

function createClients(apiKey: string) {
  const listAi = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
  const imageBetaAi = new GoogleGenAI({
    apiKey,
    httpOptions: {
      apiVersion: 'v1beta',
      timeout: 300_000,
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
  return { listAi, imageBetaAi };
}

interface ModelResolution {
  model: string;
  requestedModel: string;
  fallbackUsed: boolean;
  availableNanoBananaModels: string[];
  checkedAt: number;
}

let cachedResolution: ModelResolution | null = null;
const RESOLUTION_TTL_MS = 5 * 60 * 1000;

function pickNewestNanoBananaModel(modelNames: string[]): {
  model: string;
  fallbackUsed: boolean;
  candidates: string[];
} {
  const normalized = modelNames.map((m) => m.replace(/^models\//, ''));
  if (normalized.includes(REQUESTED_MODEL)) {
    return {
      model: REQUESTED_MODEL,
      fallbackUsed: false,
      candidates: normalized.filter((m) => /nano-banana|image/i.test(m)),
    };
  }

  const nanoBananaModels = normalized
    .filter((m) => /nano-banana/i.test(m))
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));

  if (nanoBananaModels.length > 0) {
    return {
      model: nanoBananaModels[0],
      fallbackUsed: true,
      candidates: nanoBananaModels,
    };
  }

  const imageFallbacks = ['gemini-3-pro-image', 'gemini-3.1-flash-lite-image'];
  for (const candidate of imageFallbacks) {
    if (normalized.includes(candidate)) {
      return {
        model: candidate,
        fallbackUsed: true,
        candidates: [candidate],
      };
    }
  }

  return {
    model: REQUESTED_MODEL,
    fallbackUsed: false,
    candidates: [],
  };
}

async function resolveModel(apiKey: string, forceRefresh = false): Promise<ModelResolution> {
  if (!forceRefresh && cachedResolution && Date.now() - cachedResolution.checkedAt < RESOLUTION_TTL_MS) {
    return cachedResolution;
  }

  const { listAi } = createClients(apiKey);
  const discovered: string[] = [];

  try {
    const pager = await listAi.models.list({ config: { pageSize: 100 } });
    for await (const model of pager) {
      if (model.name) {
        discovered.push(model.name);
      }
    }
  } catch {
    const fallback: ModelResolution = {
      model: REQUESTED_MODEL,
      requestedModel: REQUESTED_MODEL,
      fallbackUsed: false,
      availableNanoBananaModels: [],
      checkedAt: Date.now(),
    };
    cachedResolution = fallback;
    return fallback;
  }

  const picked = pickNewestNanoBananaModel(discovered);
  cachedResolution = {
    model: picked.model,
    requestedModel: REQUESTED_MODEL,
    fallbackUsed: picked.fallbackUsed,
    availableNanoBananaModels: picked.candidates,
    checkedAt: Date.now(),
  };
  return cachedResolution;
}

function extractHttpStatus(err: unknown): number {
  if (typeof err === 'object' && err !== null) {
    const record = err as Record<string, unknown>;
    if (typeof record.status === 'number') return record.status;
    if (typeof record.code === 'number') return record.code;
    const msg = typeof record.message === 'string' ? record.message : '';
    const match = msg.match(/\b(400|401|403|404|429|500|502|503|504)\b/);
    if (match) return Number(match[1]);
  }
  return 500;
}

function extractErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === 'string') return err;
  return 'Image generation failed';
}

function supportsNativeTransparency(modelId: string): boolean {
  return modelId === 'gemini-nano-banana-3' || /nano-banana-3/i.test(modelId);
}

interface GenerateBody {
  prompt?: unknown;
  imageSize?: unknown;
  aspectRatio?: unknown;
  transparent?: unknown;
  referenceImageBase64?: unknown;
  referenceMimeType?: unknown;
}

const VALID_IMAGE_SIZES = new Set(['1K', '2K', '4K']);
const VALID_ASPECT_RATIOS = new Set([
  '1:1',
  '2:3',
  '3:2',
  '3:4',
  '4:3',
  '4:5',
  '5:4',
  '9:16',
  '16:9',
  '21:9',
  '1:4',
  '1:8',
  '4:1',
  '8:1',
]);

async function callGenerateImage(
  apiKey: string,
  modelId: string,
  params: {
    prompt: string;
    imageSize: string;
    aspectRatio: string;
    transparent: boolean;
    referenceImageBase64?: string;
    referenceMimeType?: string;
  }
) {
  const { imageBetaAi } = createClients(apiKey);
  const parts: Array<{ text?: string; inlineData?: { data: string; mimeType: string } }> = [];

  if (params.referenceImageBase64) {
    parts.push({
      inlineData: {
        data: params.referenceImageBase64,
        mimeType: params.referenceMimeType || 'image/png',
      },
    });
  }
  parts.push({ text: params.prompt });

  const imageConfig: Record<string, unknown> = {
    aspectRatio: params.aspectRatio,
    imageSize: params.imageSize,
  };

  if (supportsNativeTransparency(modelId)) {
    imageConfig.background = params.transparent ? Background.TRANSPARENT : Background.OPAQUE;
  }

  const response = await imageBetaAi.models.generateContent({
    model: modelId,
    contents: { parts },
    config: {
      imageConfig,
    },
  });

  const candidateParts = response.candidates?.[0]?.content?.parts ?? [];
  for (const part of candidateParts) {
    if (part.thought) continue;
    if (part.inlineData?.data) {
      return {
        imageBase64: part.inlineData.data,
        mimeType: part.inlineData.mimeType || 'image/png',
        modelUsed: modelId,
      };
    }
  }

  throw new Error('Model returned no image data');
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '25mb' }));

  app.get('/api/assets/status', async (_req: Request, res: Response) => {
    const apiKey = getConfiguredApiKey();
    if (!apiKey) {
      res.json({ available: false });
      return;
    }

    const resolution = await resolveModel(apiKey);
    res.json({
      available: true,
      requestedModel: resolution.requestedModel,
      activeModel: resolution.model,
      fallbackUsed: resolution.fallbackUsed,
      availableNanoBananaModels: resolution.availableNanoBananaModels,
    });
  });

  app.post('/api/assets/generate', async (req: Request, res: Response) => {
    const apiKey = getConfiguredApiKey();
    if (!apiKey) {
      res.status(403).json({ error: 'Asset Studio is unavailable here' });
      return;
    }

    const body = (req.body || {}) as GenerateBody;
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
    if (!prompt || prompt.length > 4000) {
      res.status(400).json({ error: 'Invalid prompt' });
      return;
    }

    const imageSize =
      typeof body.imageSize === 'string' && VALID_IMAGE_SIZES.has(body.imageSize)
        ? body.imageSize
        : '1K';
    const aspectRatio =
      typeof body.aspectRatio === 'string' && VALID_ASPECT_RATIOS.has(body.aspectRatio)
        ? body.aspectRatio
        : '1:1';
    const transparent = Boolean(body.transparent);

    const referenceImageBase64 =
      typeof body.referenceImageBase64 === 'string' && body.referenceImageBase64.length > 0
        ? body.referenceImageBase64
        : undefined;
    const referenceMimeType =
      typeof body.referenceMimeType === 'string' &&
      (body.referenceMimeType === 'image/png' || body.referenceMimeType === 'image/jpeg')
        ? body.referenceMimeType
        : 'image/png';

    const resolution = await resolveModel(apiKey);
    let modelToUse = resolution.model;

    try {
      const result = await callGenerateImage(apiKey, modelToUse, {
        prompt,
        imageSize,
        aspectRatio,
        transparent,
        referenceImageBase64,
        referenceMimeType,
      });
      res.json({
        ...result,
        requestedModel: REQUESTED_MODEL,
        fallbackUsed: modelToUse !== REQUESTED_MODEL,
      });
    } catch (err) {
      const status = extractHttpStatus(err);
      if (status === 404 && modelToUse === REQUESTED_MODEL) {
        const refreshed = await resolveModel(apiKey, true);
        const fallbackCandidates = refreshed.availableNanoBananaModels.filter(
          (m) => m !== REQUESTED_MODEL
        );
        if (fallbackCandidates.length > 0) {
          modelToUse = fallbackCandidates[0];
          try {
            const fallbackResult = await callGenerateImage(apiKey, modelToUse, {
              prompt,
              imageSize,
              aspectRatio,
              transparent,
              referenceImageBase64,
              referenceMimeType,
            });
            cachedResolution = {
              ...refreshed,
              model: modelToUse,
              fallbackUsed: true,
            };
            res.json({
              ...fallbackResult,
              requestedModel: REQUESTED_MODEL,
              fallbackUsed: true,
            });
            return;
          } catch (fallbackErr) {
            const fbStatus = extractHttpStatus(fallbackErr);
            res.status(fbStatus).json({
              error: extractErrorMessage(fallbackErr),
              retryable: fbStatus === 429 || fbStatus >= 500,
            });
            return;
          }
        }
      }

      res.status(status).json({
        error: extractErrorMessage(err),
        retryable: status === 429 || status >= 500,
      });
    }
  });

  app.get('/api/assets/pack-manifest', (_req: Request, res: Response) => {
    const assetsRoot = path.resolve(__dirname, 'assets');
    const manifestPath = path.join(assetsRoot, 'manifest.json');
    if (!fs.existsSync(manifestPath)) {
      res.json({ present: false, manifest: null, existingFiles: [] });
      return;
    }
    try {
      const raw = fs.readFileSync(manifestPath, 'utf8');
      const manifest = JSON.parse(raw);
      const existingFiles: string[] = [];
      const walk = (dir: string) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            walk(full);
          } else {
            const rel = path.relative(__dirname, full).split(path.sep).join('/');
            existingFiles.push(rel);
          }
        }
      };
      walk(assetsRoot);
      res.json({ present: true, manifest, existingFiles });
    } catch {
      res.json({ present: false, manifest: null, existingFiles: [] });
    }
  });

  app.use('/assets', (req: Request, res: Response, next) => {
    const assetsRoot = path.resolve(__dirname, 'assets');
    if (!fs.existsSync(assetsRoot)) {
      next();
      return;
    }
    express.static(assetsRoot, { maxAge: '1h', fallthrough: true })(req, res, next);
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Tiny Metropolis server listening on port ${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ASSET_MANIFEST,
  MANIFEST_CATEGORIES,
  STYLE_ANCHOR_PROMPT,
  STYLE_PREFIX,
  composeFullPrompt,
} from './manifest';
import {
  WEBP_BUDGET_BYTES,
  buildCreditsText,
  buildExportManifestJson,
  calculateBudgetStatus,
  detectRepeatOrSeam,
  generateBumpMapRGBA,
  generateRoughnessMapRGBA,
  makeSeamlessRGBA,
  sliceSpriteSheetBoxes,
  trimAndPadSpriteRGBA,
} from './postprocess';
import { computeBackoffDelayMs, generateImageWithRetry, runBatchQueue } from './api';

test('manifest contains all A-I categories, unique ids, and 3x16 icon sheets', () => {
  assert.equal(MANIFEST_CATEGORIES.length, 9);
  const ids = new Set(ASSET_MANIFEST.map((i) => i.id));
  assert.equal(ids.size, ASSET_MANIFEST.length);

  const ground = ASSET_MANIFEST.filter((i) => i.category === 'A');
  assert.equal(ground.length, 6);
  assert.ok(ground.every((g) => !g.transparent && g.seamless && g.derivedMaps));

  const roads = ASSET_MANIFEST.filter((i) => i.category === 'B');
  assert.equal(roads.length, 3);
  assert.ok(roads.every((r) => !r.transparent && r.seamless));

  const decals = ASSET_MANIFEST.filter((i) => i.category === 'C');
  assert.equal(decals.length, 7);
  assert.ok(decals.every((d) => d.transparent));

  const materials = ASSET_MANIFEST.filter((i) => i.category === 'D');
  assert.equal(materials.length, 10);
  assert.ok(materials.every((m) => !m.transparent && m.seamless && m.derivedMaps));

  const sky = ASSET_MANIFEST.filter((i) => i.category === 'E');
  assert.equal(sky.length, 11);

  const vfx = ASSET_MANIFEST.filter((i) => i.category === 'F');
  assert.equal(vfx.length, 8);

  const uiSheets = ASSET_MANIFEST.filter((i) => i.category === 'G');
  assert.equal(uiSheets.length, 3);
  for (const sheet of uiSheets) {
    assert.equal(sheet.isSpriteSheet, true);
    assert.equal(sheet.defaultPieceNames?.length, 16);
  }

  const buildings = ASSET_MANIFEST.filter((i) => i.category === 'H');
  assert.equal(buildings.length, 22);

  const brand = ASSET_MANIFEST.filter((i) => i.category === 'I');
  assert.equal(brand.length, 12);

  assert.ok(STYLE_ANCHOR_PROMPT.includes('isometric low-poly'));
  const combined = composeFullPrompt('Top-down grass', true);
  assert.ok(combined.startsWith(STYLE_PREFIX));
});

test('makeSeamlessRGBA eliminates hard boundary seams', () => {
  const w = 32;
  const h = 32;
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      // Gradient from left (40) to right (220) creates a strong edge discontinuity
      const val = Math.round(40 + (x / (w - 1)) * 180);
      rgba[i] = val;
      rgba[i + 1] = val;
      rgba[i + 2] = val;
      rgba[i + 3] = 255;
    }
  }

  const before = detectRepeatOrSeam(rgba, w, h);
  assert.ok(before.seamDelta > 80);
  assert.ok(before.warning !== null);

  const seamless = makeSeamlessRGBA(rgba, w, h);
  const after = detectRepeatOrSeam(seamless, w, h);
  assert.ok(after.seamDelta < 5, `expected seamDelta < 5, got ${after.seamDelta}`);
});

test('generateBumpMapRGBA and generateRoughnessMapRGBA produce valid grayscale PBR maps', () => {
  const w = 24;
  const h = 24;
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const bright = x >= 8 && x < 16 && y >= 8 && y < 16 ? 210 : 70;
      rgba[i] = bright;
      rgba[i + 1] = bright;
      rgba[i + 2] = bright;
      rgba[i + 3] = 255;
    }
  }

  const bump = generateBumpMapRGBA(rgba, w, h);
  const rough = generateRoughnessMapRGBA(rgba, w, h);

  // Grayscale and opaque
  for (let i = 0; i < w * h; i++) {
    const p = i * 4;
    assert.equal(bump[p], bump[p + 1]);
    assert.equal(bump[p], bump[p + 2]);
    assert.equal(bump[p + 3], 255);

    assert.equal(rough[p], rough[p + 1]);
    assert.equal(rough[p], rough[p + 2]);
    assert.equal(rough[p + 3], 255);
  }

  // Sobel edge pixel (x=8, y=12) should be higher than flat interior background (x=2, y=2)
  const flatVal = bump[(2 * w + 2) * 4];
  const edgeVal = bump[(12 * w + 8) * 4];
  assert.ok(edgeVal > flatVal, `expected edge (${edgeVal}) > flat (${flatVal})`);
});

test('sliceSpriteSheetBoxes detects connected alpha regions in reading order and trims/pads', () => {
  const w = 100;
  const h = 100;
  const rgba = new Uint8ClampedArray(w * h * 4); // transparent initially

  const fillRect = (x0: number, y0: number, rw: number, rh: number, r: number, g: number, b: number) => {
    for (let y = y0; y < y0 + rh; y++) {
      for (let x = x0; x < x0 + rw; x++) {
        const i = (y * w + x) * 4;
        rgba[i] = r;
        rgba[i + 1] = g;
        rgba[i + 2] = b;
        rgba[i + 3] = 255;
      }
    }
  };

  // Row 1: piece 1 at (10,10), piece 2 (two-part icon with 2px gap) at (60,12)
  fillRect(10, 10, 14, 14, 200, 100, 100);
  fillRect(60, 12, 12, 8, 100, 200, 100);
  fillRect(63, 22, 6, 4, 100, 200, 100);

  // Row 2: piece 3 at (12,62), piece 4 at (64,60)
  fillRect(12, 62, 16, 16, 100, 100, 200);
  fillRect(64, 60, 14, 18, 220, 180, 90);

  const boxes = sliceSpriteSheetBoxes(rgba, w, h, { minArea: 10, mergeGapPx: 3 });
  assert.equal(boxes.length, 4);
  assert.ok(boxes[0].x <= 12 && boxes[0].y <= 12);
  assert.ok(boxes[1].x >= 55 && boxes[1].y <= 15);
  assert.ok(boxes[2].x <= 15 && boxes[2].y >= 58);
  assert.ok(boxes[3].x >= 60 && boxes[3].y >= 58);

  const trimmed = trimAndPadSpriteRGBA(rgba, w, h, boxes[0], 128, 0.1);
  assert.equal(trimmed.length, 128 * 128 * 4);
  // Corner pixels should stay transparent due to padding
  assert.equal(trimmed[3], 0);
  // Center pixel should be opaque
  assert.equal(trimmed[(64 * 128 + 64) * 4 + 3], 255);
});

test('budget check, manifest json, and CREDITS.txt satisfy export specs', () => {
  assert.equal(calculateBudgetStatus(WEBP_BUDGET_BYTES).exceedsBudget, false);
  assert.equal(calculateBudgetStatus(WEBP_BUDGET_BYTES + 1).exceedsBudget, true);

  const manifestStr = buildExportManifestJson([
    {
      id: 'ground-grass',
      category: 'ground',
      paths: { '1024': 'assets/ground/ground-grass.webp', '512': 'assets/ground/ground-grass-512.webp' },
      tileScale: 4,
      flags: {
        transparent: false,
        seamless: true,
        derivedMaps: true,
        isSpriteSheet: false,
        repeatWarning: null,
      },
    },
  ]);
  const parsed = JSON.parse(manifestStr);
  assert.equal(parsed.assets[0].id, 'ground-grass');
  assert.equal(parsed.assets[0].tileScale, 4);

  const credits = buildCreditsText(['gemini-nano-banana-3'], ASSET_MANIFEST);
  assert.ok(credits.includes('Nano Banana 3'));
  assert.ok(credits.includes('SynthID'));
});

test('runBatchQueue enforces concurrency=2 and generateImageWithRetry backs off on 429', async () => {
  let active = 0;
  let maxActive = 0;
  await runBatchQueue(
    [1, 2, 3, 4, 5],
    async () => {
      active++;
      maxActive = Math.max(maxActive, active);
      await new Promise((r) => setTimeout(r, 15));
      active--;
    },
    { concurrency: 2 }
  );
  assert.equal(maxActive, 2);

  let calls = 0;
  const mockFetch = (async () => {
    calls++;
    if (calls === 1) {
      return new Response(JSON.stringify({ error: 'rate limited', retryable: true }), {
        status: 429,
        headers: { 'Content-Type': 'application/json', 'Retry-After': '0' },
      });
    }
    return new Response(
      JSON.stringify({
        imageBase64: 'AAAA',
        mimeType: 'image/png',
        modelUsed: 'gemini-nano-banana-3',
        requestedModel: 'gemini-nano-banana-3',
        fallbackUsed: false,
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  assert.ok(computeBackoffDelayMs(0, undefined, 0) >= 1000);
  const res = await generateImageWithRetry(
    { prompt: 'test', imageSize: '1K', aspectRatio: '1:1', transparent: false },
    { fetchImpl: mockFetch, maxRetries: 2 }
  );
  assert.equal(calls, 2);
  assert.equal(res.modelUsed, 'gemini-nano-banana-3');
});

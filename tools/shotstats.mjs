#!/usr/bin/env node
import fs from 'fs';
import path from 'path';
import { PNG } from 'pngjs';

function analyzePng(filePath) {
  const buf = fs.readFileSync(filePath);
  const png = PNG.sync.read(buf);
  const { width, height, data } = png;
  const totalPixels = width * height;

  let sumLum = 0;
  let sumSat = 0;
  let clipped = 0;
  let crushed = 0;

  for (let i = 0; i < data.length; i += 4) {
    const r = data[i] / 255;
    const g = data[i + 1] / 255;
    const b = data[i + 2] / 255;

    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    const sat = maxC > 0 ? (maxC - minC) / maxC : 0;

    sumLum += lum;
    sumSat += sat;

    if (lum >= 0.98 || (r >= 0.99 && g >= 0.99 && b >= 0.99)) {
      clipped++;
    }
    if (lum <= 0.04) {
      crushed++;
    }
  }

  return {
    file: path.relative(process.cwd(), filePath).replace(/\\/g, '/'),
    width,
    height,
    meanLuminance: sumLum / totalPixels,
    meanSaturation: sumSat / totalPixels,
    clippedPct: (clipped / totalPixels) * 100,
    crushedPct: (crushed / totalPixels) * 100,
  };
}

const args = process.argv.slice(2);
if (args.length === 0) {
  console.error('Usage: node tools/shotstats.mjs <png-file> [...]');
  process.exit(1);
}

for (const arg of args) {
  const resolved = path.resolve(arg);
  if (!fs.existsSync(resolved)) {
    console.error(`File not found: ${arg}`);
    process.exitCode = 1;
    continue;
  }
  const s = analyzePng(resolved);
  console.log(
    `${s.file} (${s.width}x${s.height}) | lum=${s.meanLuminance.toFixed(3)} | sat=${s.meanSaturation.toFixed(3)} | clipped=${s.clippedPct.toFixed(2)}% | crushed=${s.crushedPct.toFixed(2)}%`
  );
}

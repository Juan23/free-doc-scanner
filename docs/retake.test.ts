/** @jest-environment @shopify/react-native-skia/jestEnv.js */
/// <reference types="jest" />
/// <reference types="node" />
import { readFileSync as mockReadFileSync } from 'node:fs';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { AlphaType, ColorType, FilterMode, MipmapMode, Skia } from '@shopify/react-native-skia';

import { reviewPhoto, type Quad } from '../crop';

jest.mock('@shopify/react-native-skia', () =>
  jest.requireActual('@shopify/react-native-skia/lib/module/mock').Mock((globalThis as { CanvasKit?: unknown }).CanvasKit),
);

jest.mock('expo-file-system', () => ({
  File: class {
    private path: string;

    constructor(path: string) {
      this.path = path;
    }
    async bytes() {
      return new Uint8Array(mockReadFileSync(this.path));
    }
  },
}));

type Problem = 'blur' | 'glare' | 'detail';
type Review = Awaited<ReturnType<typeof reviewPhoto>>;
const problems: Problem[] = ['blur', 'glare', 'detail'];

function scoreShot(image: Review['image'], corners: Quad) {
  const scale = Math.min(1, 640 / Math.max(image.width(), image.height()));
  const width = Math.round(image.width() * scale);
  const height = Math.round(image.height() * scale);
  const surface = Skia.Surface.Make(width, height);
  if (!surface) throw new Error('Could not sample the photo');
  let pixels: Float32Array | Uint8Array | null;
  try {
    const canvas = surface.getCanvas();
    canvas.drawImageRectOptions(
      image, Skia.XYWHRect(0, 0, image.width(), image.height()),
      Skia.XYWHRect(0, 0, width, height), FilterMode.Linear, MipmapMode.None,
    );
    pixels = canvas.readPixels(0, 0, { width, height, colorType: ColorType.RGBA_8888, alphaType: AlphaType.Unpremul });
  } finally {
    surface.dispose();
  }
  if (!pixels) throw new Error('Could not read the photo sample');
  const luma = new Uint8Array(width * height);
  for (let i = 0; i < luma.length; i++) {
    const p = 4 * i;
    luma[i] = (54 * pixels[p] + 183 * pixels[p + 1] + 19 * pixels[p + 2]) >> 8;
  }

  // Leave a margin so the paper edge does not count as a sharp stroke.
  const centre = corners.reduce((sum, p) => ({ x: sum.x + p.x / 4, y: sum.y + p.y / 4 }), { x: 0, y: 0 });
  const inner = corners.map(p => ({
    x: (0.90 * p.x + 0.10 * centre.x) * scale,
    y: (0.90 * p.y + 0.10 * centre.y) * scale,
  }));
  const inside = (x: number, y: number) => inner.every((p, i) => {
    const q = inner[(i + 1) % inner.length];
    return (q.x - p.x) * (y - p.y) - (q.y - p.y) * (x - p.x) >= 0;
  });
  const left = Math.max(1, Math.ceil(Math.min(...inner.map(p => p.x))));
  const right = Math.min(width - 1, Math.floor(Math.max(...inner.map(p => p.x))));
  const top = Math.max(1, Math.ceil(Math.min(...inner.map(p => p.y))));
  const bottom = Math.min(height - 1, Math.floor(Math.max(...inner.map(p => p.y))));

  const columns = 8;
  const rows = 8;
  const tileWidth = Math.floor((right - left) / columns);
  const tileHeight = Math.floor((bottom - top) / rows);
  if (!tileWidth || !tileHeight) throw new Error('Page area too small to sample');
  const contrasts: number[] = [];
  let clippedTiles = 0;
  let gradient = 0;
  let laplacian = 0;
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const x0 = left + column * tileWidth;
      const y0 = top + row * tileHeight;
      const x1 = x0 + tileWidth;
      const y1 = y0 + tileHeight;
      if (!inside(x0, y0) || !inside(x0, y1) || !inside(x1, y0) || !inside(x1, y1)) continue;
      let total = 0;
      let squared = 0;
      let clipped = 0;
      for (let y = y0; y < y1; y++) {
        for (let x = x0, i = y * width + x0; x < x1; x++, i++) {
          const value = luma[i];
          const p = i * 4;
          total += value;
          squared += value * value;
          if (pixels[p] >= 250 && pixels[p + 1] >= 250 && pixels[p + 2] >= 250) clipped++;
          const dx = luma[i + 1] - luma[i - 1];
          const dy = luma[i + width] - luma[i - width];
          const residual = luma[i + 1] + luma[i - 1] + luma[i + width] + luma[i - width] - 4 * value;
          gradient += dx * dx + dy * dy;
          laplacian += residual * residual;
        }
      }
      const count = tileWidth * tileHeight;
      contrasts.push(Math.sqrt(squared / count - (total / count) ** 2));
      if (clipped >= 0.90 * count) clippedTiles++;
    }
  }
  const sharpness = gradient ? Math.sqrt(laplacian / gradient) : null;
  const contrast = contrasts.sort((a, b) => b - a)[3] ?? null;
  const warnings: Problem[] = [];
  if (sharpness !== null && sharpness < 0.86) warnings.push('blur');
  if (clippedTiles >= 2) warnings.push('glare');
  if (contrast !== null && contrast < 12) warnings.push('detail');
  return { sharpness, clippedTiles, contrast, warnings };
}

const photos = process.env.RETAKE_SMARTDOC;
const photoTest = photos ? it : it.skip;

photoTest('flags the datasheet with smeared fine print', async () => {
  const shot = await reviewPhoto(join(photos!, 'background03_datasheet004.jpg'));
  try {
    expect(scoreShot(shot.image, shot.corners).warnings).toContain('blur');
  } finally {
    shot.dispose();
  }
});

// Labels are visual readings against the sharper frame of the same page.
const cases: { id: string; expected: Problem[]; calibration?: boolean }[] = [
  { id: 'background03_datasheet004', expected: ['blur', 'detail'], calibration: true },
  { id: 'background02_datasheet004', expected: [], calibration: true },
  { id: 'background01_datasheet003', expected: ['blur', 'detail'] },
  { id: 'background02_datasheet003', expected: [] },
  { id: 'background01_magazine004', expected: ['blur', 'detail'] },
  { id: 'background02_magazine004', expected: [] },
  { id: 'background04_magazine003', expected: ['glare', 'detail'] },
  { id: 'background02_magazine003', expected: [] },
  { id: 'background04_magazine005', expected: ['blur', 'glare', 'detail'] },
  { id: 'background02_magazine005', expected: [] },
  { id: 'background02_datasheet005', expected: [] },
  { id: 'background03_paper003', expected: [] },
];

photoTest('reports retake candidates and paired corner preparation timings', async () => {
  const readings: (typeof cases[number] & ReturnType<typeof scoreShot>)[] = [];
  const times: { review: number[]; added: number[]; combined: number[] } = {
    review: [], added: [], combined: [],
  };
  for (let round = 0; round <= 5; round++) {
    for (const sample of cases) {
      const start = performance.now();
      const shot = await reviewPhoto(join(photos!, `${sample.id}.jpg`));
      const reviewed = performance.now();
      try {
        const result = scoreShot(shot.image, shot.corners);
        const scored = performance.now();
        if (round === 1) readings.push({ ...sample, ...result });
        if (!round) continue;
        times.review.push(reviewed - start);
        times.added.push(scored - reviewed);
        times.combined.push(scored - start);
      } finally {
        shot.dispose();
      }
    }
  }
  console.table(readings.map(({ expected, warnings, sharpness, contrast, ...row }) => ({
    ...row, expected: expected.join(', '), warnings: warnings.join(', '),
    sharpness: sharpness?.toFixed(3), contrast: contrast?.toFixed(1),
  })));
  const evaluation = readings.filter(row => !row.calibration);
  console.table(problems.map(problem => {
    const impaired = evaluation.filter(row => row.expected.includes(problem));
    const other = evaluation.filter(row => !row.expected.includes(problem));
    return {
      problem,
      missed: `${impaired.filter(row => !row.warnings.includes(problem)).length}/${impaired.length}`,
      falseAlarms: `${other.filter(row => row.warnings.includes(problem)).length}/${other.length}`,
    };
  }));
  console.table(Object.entries(times).map(([stage, values]) => {
    values.sort((a, b) => a - b);
    const middle = (values.length - 1) / 2;
    const median = (values[Math.floor(middle)] + values[Math.ceil(middle)]) / 2;
    const p95 = values[Math.ceil(0.95 * values.length) - 1];
    return { stage, calls: values.length, median: median.toFixed(2), p95: p95.toFixed(2) };
  }));
}, 60000);

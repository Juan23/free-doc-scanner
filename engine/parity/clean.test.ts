/** @jest-environment @shopify/react-native-skia/jestEnv.js */
/// <reference types="jest" />
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';

import type { Canvas, CanvasKit } from 'canvaskit-wasm';
import { Skia, type SkImage } from '@shopify/react-native-skia';

import { prepareClean } from '../../cleancore';
import { drawLines, drawnPhoto, shadowedPage } from '../../cleanPages.testSupport';
import { difference, ENGINE, engineClean, pixelsOf } from './engine';

jest.mock('@shopify/react-native-skia', () =>
  jest.requireActual('@shopify/react-native-skia/lib/module/mock').Mock((globalThis as { CanvasKit?: unknown }).CanvasKit),
);

const PHOTOS = process.env.PHOTOS;
const tones = ['colour', 'gray'] as const;
const ink = [45, 42, 40];

type Box = [left: number, top: number, width: number, height: number];

function fill(canvas: Canvas, kit: CanvasKit, [left, top, width, height]: Box, [r, g, b, alpha = 1]: number[], blur = 0) {
  const paint = new kit.Paint();
  paint.setColor(kit.Color(r, g, b, alpha));
  const filter = blur ? kit.MaskFilter.MakeBlur(kit.BlurStyle.Normal, blur, true) : null;
  if (filter) paint.setMaskFilter(filter);
  canvas.drawRect(kit.XYWHRect(left, top, width, height), paint);
  filter?.delete();
  paint.delete();
}

function shade(canvas: Canvas, kit: CanvasKit, width: number, height: number, from: number[], to: number[]) {
  for (let y = 0; y < height; y++) fill(canvas, kit, [0, y, width, 1], from.map((level, c) => level + (to[c] - level) * y / height));
}

const every = (from: number, to: number, step: number) =>
  Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, i) => from + i * step);

const pages: Record<string, () => SkImage> = {
  'text on shaded paper': () => drawnPhoto(900, 1200, (canvas, kit) => {
    shade(canvas, kit, 900, 1200, [244, 240, 232], [170, 166, 160]);
    drawLines(canvas, kit, 'The quick brown fox jumps over the lazy dog 12345', every(120, 1100, 44), ink, 30, 70);
  }),
  'colour picture on paper': () => drawnPhoto(800, 1000, (canvas, kit) => {
    shade(canvas, kit, 800, 1000, [240, 236, 228], [205, 202, 196]);
    drawLines(canvas, kit, 'Garden report', [110, 160, 850, 900], ink, 34, 90);
    fill(canvas, kit, [150, 240, 480, 480], [60, 110, 70]);
    fill(canvas, kit, [200, 300, 160, 160], [225, 190, 60], 6);
    fill(canvas, kit, [400, 420, 180, 220], [180, 60, 50], 4);
    fill(canvas, kit, [330, 540, 60, 60], [208, 204, 198]);
  }),
  'desk around the page': () => drawnPhoto(900, 1200, (canvas, kit) => {
    canvas.clear(kit.Color(92, 62, 40));
    fill(canvas, kit, [63, 71, 770, 1050], [226, 221, 214], 2);
    fill(canvas, kit, [63, 980, 770, 90], [170, 62, 39]);
    drawLines(canvas, kit, 'Invoice 2041   total 318.50', every(200, 900, 60), ink, 32, 120);
  }),
  'grey panel with white boxes': () => drawnPhoto(900, 1200, (canvas, kit) => {
    canvas.clear(kit.Color(235, 235, 235));
    drawLines(canvas, kit, 'Itemized deductions', [120, 170, 1050], ink, 34, 80);
    fill(canvas, kit, [90, 300, 720, 560], [122, 122, 122]);
    for (const y of every(360, 760, 100)) fill(canvas, kit, [450, y, 300, 45], [235, 235, 235]);
    drawLines(canvas, kit, 'Line 12a', every(390, 790, 100), ink, 28, 130);
  }),
  'strongly coloured cover': () => drawnPhoto(800, 1100, (canvas, kit) => {
    canvas.clear(kit.Color(96, 52, 168));
    fill(canvas, kit, [120, 600, 560, 300], [238, 234, 240]);
    drawLines(canvas, kit, 'ALGEBRA', [260], [245, 240, 250], 110, 120);
    drawLines(canvas, kit, 'Name and class', [700, 780], [190, 180, 200], 36, 170);
  }),
  'pale tint with a picture': () => drawnPhoto(800, 1000, (canvas, kit) => {
    canvas.clear(kit.Color(150, 190, 210));
    fill(canvas, kit, [160, 220, 440, 380], [245, 231, 218], 3);
    drawLines(canvas, kit, 'Book cover', [740, 820], [55, 48, 45], 44, 180);
  }),
  'broad shadow': () => shadowedPage(900, 1200),
  'dark shadow across a receipt': () => drawnPhoto(600, 800, (canvas, kit) => {
    canvas.clear(kit.Color(236, 233, 229));
    drawLines(canvas, kit, '1 FISH & CHIPS     214,000', every(100, 746, 34), ink, 26);
    fill(canvas, kit, [120, 380, 360, 380], [0, 0, 0, 0.55], 9);
  }),
};

const compare = (photo: SkImage, strengths: number[]) => {
  const prepared = prepareClean(photo);
  try {
    return strengths.flatMap(strength => tones.map(tone => {
      const expected = prepared.draw(photo, strength, tone === 'gray', { gpu: false });
      try {
        return { strength, tone, ...difference(engineClean(photo, strength, tone), pixelsOf(expected)) };
      } finally {
        expected.dispose();
      }
    }));
  } finally {
    prepared.dispose();
  }
};

const describeWithEngine = ENGINE ? describe : describe.skip;

describeWithEngine('the engine cleans like cleancore.ts', () => {
  it.each(Object.keys(pages))('%s', name => {
    const photo = pages[name]();
    try {
      const results = compare(photo, [0, 1, 2]);
      const lines = results.map(r => `${r.tone} ${r.strength}: mean ${r.mean.toFixed(4)}, over 3: ${(100 * r.shareOver3).toFixed(4)}%, largest ${r.largest}`);
      process.stdout.write(`${name}\n  ${lines.join('\n  ')}\n`);
      for (const { mean, shareOver3 } of results) {
        expect(mean).toBeLessThan(0.5);
        expect(shareOver3).toBeLessThan(0.005);
      }
    } finally {
      photo.dispose();
    }
  }, 60_000);

  (PHOTOS ? it : it.skip)('real photos', () => {
    const results = readdirSync(PHOTOS!).filter(file => /\.(jpe?g|png)$/i.test(file)).flatMap(file => {
      const data = Skia.Data.fromBytes(readFileSync(join(PHOTOS!, file)));
      const photo = Skia.Image.MakeImageFromEncoded(data);
      data.dispose();
      if (!photo) throw new Error(`unreadable photo ${file}`);
      try {
        return compare(photo, [1]).map(result => ({ file, ...result }));
      } finally {
        photo.dispose();
      }
    });
    expect(results.length).toBeGreaterThan(0);
    const worst = [...results].sort((a, b) => b.shareOver3 - a.shareOver3).slice(0, 10);
    process.stdout.write(`${results.length} draws, worst pages\n${worst.map(r => `  ${r.file} ${r.tone}: mean ${r.mean.toFixed(4)}, over 3: ${(100 * r.shareOver3).toFixed(4)}%`).join('\n')}\n`);
    expect(results.filter(r => r.mean >= 0.5 || r.shareOver3 >= 0.005).map(r => `${r.file} ${r.tone}`)).toEqual([]);
  }, 3_600_000);
});

/** @jest-environment @shopify/react-native-skia/jestEnv.js */
/// <reference types="jest" />
import { mkdirSync, readFileSync as mockReadFileSync, readdirSync, writeFileSync } from 'fs';
import { join } from 'path';
import { AlphaType, ColorType, ImageFormat, type SkImage } from '@shopify/react-native-skia';

import { prepareClean } from './cleancore';
import { cropPage, findPage, type Quad } from './crop';
import { readPage } from './scans';

const mockFiles = new Map<string, Uint8Array>();

jest.mock('@shopify/react-native-skia', () =>
  jest.requireActual('@shopify/react-native-skia/lib/module/mock').Mock((globalThis as { CanvasKit?: unknown }).CanvasKit),
);

jest.mock('expo-file-system', () => ({
  File: class {
    uri: string;

    constructor(uri: string) {
      this.uri = uri;
    }

    async bytes() {
      return mockFiles.get(this.uri) ?? new Uint8Array(mockReadFileSync(this.uri));
    }

    async write(bytes: Uint8Array) {
      mockFiles.set(this.uri, bytes);
    }
  },
}));

const tilesAlongLongSide = 72;
const flatTileSpread = 24;
const darkTile = 110;
const evenInPhoto = 8;
const stepInOutput = 35;
const allowedSteps = 8;

function backgroundSteps(photo: SkImage, output: SkImage): number {
  const width = photo.width();
  const height = photo.height();
  const info = { width, height, colorType: ColorType.RGBA_8888, alphaType: AlphaType.Unpremul };
  const source = photo.readPixels(0, 0, info) as Uint8Array;
  const filtered = output.readPixels(0, 0, info) as Uint8Array;
  const tileSize = Math.max(1, Math.round(Math.max(width, height) / tilesAlongLongSide));
  const columns = Math.floor(width / tileSize);
  const rows = Math.floor(height / tileSize);
  const tiles: ({ before: number[]; after: number[] } | null)[] = [];
  const distance = (a: number[], b: number[]) => Math.max(...a.map((v, c) => Math.abs(v - b[c])));
  let steps = 0;
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < columns; col++) {
      const before = [0, 0, 0];
      const after = [0, 0, 0];
      const low = [255, 255, 255];
      const high = [0, 0, 0];
      let count = 0;
      for (let y = row * tileSize; y < (row + 1) * tileSize; y += 2) {
        for (let x = col * tileSize; x < (col + 1) * tileSize; x += 2) {
          const i = 4 * (y * width + x);
          for (let c = 0; c < 3; c++) {
            const v = source[i + c];
            low[c] = Math.min(low[c], v);
            high[c] = Math.max(high[c], v);
            before[c] += v;
            after[c] += filtered[i + c];
          }
          count++;
        }
      }
      if (distance(high, low) > flatTileSpread || Math.max(...high) < darkTile) {
        tiles.push(null);
        continue;
      }
      const tile = { before: before.map(v => v / count), after: after.map(v => v / count) };
      const index = tiles.length;
      for (const neighbor of [col && tiles[index - 1], row && tiles[index - columns]]) {
        if (neighbor && distance(tile.before, neighbor.before) < evenInPhoto && distance(tile.after, neighbor.after) > stepInOutput) steps++;
      }
      tiles.push(tile);
    }
  }
  return steps;
}

const colour = process.env.COLOUR;
const out = process.env.COLOUR_OUT;
const photos = colour ? readdirSync(colour).filter(name => /\.jpe?g$/i.test(name)).sort() : [];

(colour ? it.each : it.skip.each)(photos.length ? photos : ['no JPEGs'])(
  'keeps the cropped background even under Clean and Grayscale on colour photo %s',
  async name => {
    const source = join(colour!, name);
    const destination = `mem://${name}`;
    const { corners } = await findPage(source);
    await cropPage(source, corners, destination);
    const page = await readPage(destination);
    try {
      if (out) {
        mkdirSync(out, { recursive: true });
        writeFileSync(join(out, `crop-${name}`), mockFiles.get(destination)!);
      }
      const prepared = prepareClean(page);
      try {
        const steps = ['clean', 'grayscale'].map(filter => {
          const output = prepared.draw(page, 1, filter === 'grayscale', { gpu: false });
          try {
            if (out) {
              writeFileSync(join(out, `${filter}-${name}`), output.encodeToBytes(ImageFormat.JPEG, 95));
            }
            return { filter, jumps: backgroundSteps(page, output) };
          } finally {
            output.dispose();
          }
        });
        expect(steps.filter(({ jumps }) => jumps >= allowedSteps)).toEqual([]);
      } finally {
        prepared.dispose();
      }
    } finally {
      page.dispose();
      mockFiles.delete(destination);
    }
  }, 15_000,
);

const coverSaturation = 0.4;
const detailRadius = 3;
// Pale detail is a pixel at least this much darker than the brightest pixel near it, in a box of white paper.
const detailContrast = 30;
const whiteBoxLuma = 170;

const lumaOf = (px: Uint8Array, i: number) => 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2];

const cord = process.env.CORD;
(cord ? it : it.skip)('whitens the dark core of a phone shadow without washing out the receipt text', async () => {
  const source = join(cord!, '032.jpg');
  const destination = 'mem://shadow-receipt.jpg';
  const { corners } = await findPage(source);
  await cropPage(source, corners, destination);
  const page = await readPage(destination);
  const prepared = prepareClean(page);
  try {
    const width = page.width();
    const height = page.height();
    const info = { width, height, colorType: ColorType.RGBA_8888, alphaType: AlphaType.Unpremul };
    for (const gray of [false, true]) {
      const output = prepared.draw(page, 1, gray, { gpu: false });
      try {
        const pixels = output.readPixels(0, 0, info) as Uint8Array;
        const regionLuma = (left: number, right: number, top: number, bottom: number, quantile: number) => {
          const values: number[] = [];
          for (let y = Math.round(top * height); y < bottom * height; y++) {
            for (let x = Math.round(left * width); x < right * width; x++) {
              values.push(lumaOf(pixels, 4 * (y * width + x)));
            }
          }
          return values.sort((a, b) => a - b)[Math.floor(values.length * quantile)];
        };
        expect(regionLuma(0.09, 0.19, 0.93, 0.97, 0.5)).toBeGreaterThan(220);
        // Blank paper in the darker part of the shadow near the bottom margin.
        expect(regionLuma(0.228, 0.252, 0.951, 0.969, 0.5)).toBeGreaterThanOrEqual(252);
        expect(regionLuma(0.09, 0.20, 0.79, 0.85, 0.1)).toBeLessThan(110);
        // Blank paper just above and to the right of GRANDTOTAL, then the word itself.
        expect(regionLuma(0.335, 0.365, 0.701, 0.705, 0.5)).toBeGreaterThan(220);
        expect(regionLuma(0.407, 0.412, 0.735, 0.742, 0.5)).toBeGreaterThan(220);
        expect(regionLuma(0.31, 0.405, 0.71, 0.745, 0.1)).toBeLessThan(60);
      } finally {
        output.dispose();
      }
    }
  } finally {
    prepared.dispose();
    page.dispose();
    mockFiles.delete(destination);
  }
}, 15_000);

const saturationOf = (px: Uint8Array, i: number) => {
  const peak = Math.max(px[i], px[i + 1], px[i + 2]);
  return (peak - Math.min(px[i], px[i + 1], px[i + 2])) / Math.max(1, peak);
};

function brightestNear(px: Uint8Array, width: number, height: number): Float32Array {
  const luma = Float32Array.from({ length: width * height }, (_, p) => lumaOf(px, 4 * p));
  const across = new Float32Array(luma.length);
  const result = new Float32Array(luma.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let best = 0;
      for (let k = Math.max(0, x - detailRadius); k <= Math.min(width - 1, x + detailRadius); k++) best = Math.max(best, luma[y * width + k]);
      across[y * width + x] = best;
    }
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let best = 0;
      for (let k = Math.max(0, y - detailRadius); k <= Math.min(height - 1, y + detailRadius); k++) best = Math.max(best, across[k * width + x]);
      result[y * width + x] = best;
    }
  }
  return result;
}

function coverLoss(page: SkImage, output: SkImage, gray: boolean) {
  const width = page.width();
  const height = page.height();
  const info = { width, height, colorType: ColorType.RGBA_8888, alphaType: AlphaType.Unpremul };
  const before = page.readPixels(0, 0, info) as Uint8Array;
  const after = output.readPixels(0, 0, info) as Uint8Array;
  const brightestBefore = brightestNear(before, width, height);
  const brightestAfter = brightestNear(after, width, height);
  let paper = 0;
  let paperLost = 0;
  let print = 0;
  let printLost = 0;
  let detail = 0;
  let detailLost = 0;
  for (let p = 0; p < width * height; p++) {
    const i = 4 * p;
    const luma = lumaOf(before, i);
    if (Math.max(before[i], before[i + 1], before[i + 2]) >= 90 && saturationOf(before, i) >= coverSaturation) {
      paper++;
      paperLost += Number(gray ? lumaOf(after, i) > 200 : saturationOf(after, i) < 0.2);
    } else if (luma < 80) {
      print++;
      printLost += Number(lumaOf(after, i) > 160);
    } else if (saturationOf(before, i) < 0.15 && brightestBefore[p] >= whiteBoxLuma && brightestBefore[p] - luma >= detailContrast) {
      detail++;
      detailLost += Number(brightestAfter[p] - lumaOf(after, i) < (brightestBefore[p] - luma) / 2);
    }
  }
  return { paper, print, detail, paperLost: paperLost / paper, printLost: printLost / print, detailLost: detailLost / detail };
}

const training = process.env.TRAINING;
const covers = training
  ? Object.keys(JSON.parse(mockReadFileSync(join(training, 'corners.json'), 'utf8'))).filter(name => name.startsWith('book-cover'))
  : [];

(training ? it.each : it.skip.each)(covers.length ? covers : ['no covers'])(
  'keeps the cover of %s coloured with its print and the pale detail in its white boxes under Clean and Grayscale',
  async name => {
    const source = join(training!, name);
    const destination = `mem://${name}`;
    const trueCorners: Quad = JSON.parse(mockReadFileSync(join(training!, 'corners.json'), 'utf8'))[name]
      .map(([x, y]: number[]) => ({ x, y }));
    await cropPage(source, trueCorners, destination);
    const page = await readPage(destination);
    const prepared = prepareClean(page);
    try {
      const loss = ['clean', 'grayscale'].map(filter => {
        const output = prepared.draw(page, 1, filter === 'grayscale', { gpu: false });
        try {
          return { filter, ...coverLoss(page, output, filter === 'grayscale') };
        } finally {
          output.dispose();
        }
      });
      expect(loss.filter(({ paper, print, detail, paperLost, printLost, detailLost }) =>
        !(paper > 0 && print > 0 && detail > 0) || paperLost > 0.1 || printLost > 0.03 || detailLost > 0.1)).toEqual([]);
    } finally {
      prepared.dispose();
      page.dispose();
      mockFiles.delete(destination);
    }
  }, 60_000,
);

const smartdoc = process.env.SMARTDOC_FRAMED;
(smartdoc ? it : it.skip)('keeps the faint dotted guides on a SmartDoc form readable at Normal', async () => {
  const source = join(smartdoc!, 'background01_tax001.jpg');
  const destination = 'mem://smartdoc-form.jpg';
  const { corners } = await findPage(source);
  await cropPage(source, corners, destination);
  const page = await readPage(destination);
  const prepared = prepareClean(page);
  try {
    const width = page.width();
    const height = page.height();
    const info = { width, height, colorType: ColorType.RGBA_8888, alphaType: AlphaType.Unpremul };
    const original = page.readPixels(0, 0, info) as Uint8Array;
    const guides: [number, number][] = [];
    // Dotted leaders before the amounts in the Income section.
    for (let y = Math.round(height * 0.475); y < height * 0.63; y++) {
      for (let x = Math.round(width * 0.531); x < width * 0.723; x++) {
        const dot = 4 * (y * width + x);
        const above = dot - 8 * width;
        const below = dot + 8 * width;
        const paper = lumaOf(original, above) > lumaOf(original, below) ? above : below;
        const contrast = lumaOf(original, paper) - lumaOf(original, dot);
        if (contrast >= 5 && contrast <= 15 && lumaOf(original, paper) >= 145) guides.push([dot, paper]);
      }
    }
    expect(guides.length).toBeGreaterThan(1000);
    for (const gray of [false, true]) {
      const output = prepared.draw(page, 1, gray, { gpu: false });
      try {
        const pixels = output.readPixels(0, 0, info) as Uint8Array;
        const kept = guides.filter(([dot, paper]) => lumaOf(pixels, paper) - lumaOf(pixels, dot) >= 5);
        expect(kept.length / guides.length).toBeGreaterThan(0.4);
      } finally {
        output.dispose();
      }
    }
  } finally {
    prepared.dispose();
    page.dispose();
    mockFiles.delete(destination);
  }
}, 15_000);

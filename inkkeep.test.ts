/**
 * @jest-environment @shopify/react-native-skia/jestEnv.js
 */
/// <reference types="jest" />
import { AlphaType, ColorType, Skia, type SkImage } from '@shopify/react-native-skia';
import { cropPage, type Quad } from './crop';
// findPage's corners on main d1e0a42, so a `findPage` change cannot move Clean's scores (#122).
import recordedFrames from './inkkeep.frames.json';

// Scores Clean on real photos and fails below FLOORS (DOCUNET=<folder> [CLEAN=<module>] [SHARD=i/n] [OUT=<file>]).
// One tab-separated line per photo and strength: file, strength, pale (stroke pixels with contrast
// under 60), paleKept%, dark, darkKept%, paperClean% (paper 6+ px from a stroke with luma 235 or
// more), nearPaperClean% (the same for paper within 5 px of a stroke), pageWhite% (all measured
// pixels with luma 235 or more), ms. An empty paper score means the mask has no samples.

/* eslint-disable @typescript-eslint/no-require-imports */
const fs = require('fs') as {
  readdirSync: (p: string) => string[];
  appendFileSync: (p: string, data: string) => void;
};
const path = require('path') as {
  join: (...parts: string[]) => string;
};
/* eslint-enable @typescript-eslint/no-require-imports */

const mockFiles = new Map<string, Uint8Array>();

jest.mock('@shopify/react-native-skia', () =>
  jest.requireActual('@shopify/react-native-skia/lib/module/mock').Mock((globalThis as any).CanvasKit),
);

jest.mock('expo-file-system', () => {
  class File {
    uri: string;
    constructor(...parts: any[]) {
      this.uri = parts.map((p) => p.uri ?? p).join('/');
    }
    get exists() {
      return mockFiles.has(this.uri);
    }
    async bytes() {
      const b = mockFiles.get(this.uri);
      if (b) return b;
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      return new Uint8Array(require('fs').readFileSync(this.uri));
    }
    async write(b: Uint8Array) {
      mockFiles.set(this.uri, b);
    }
    writeSync(text: string) {
      mockFiles.set(this.uri, Uint8Array.from(text, (c) => c.charCodeAt(0)));
    }
    textSync() {
      return String.fromCharCode(...mockFiles.get(this.uri)!);
    }
  }
  return { File, Paths: { document: { uri: 'file:///doc' } } };
});

type Filter = { kind: 'original' | 'clean' | 'gray'; strength: number };
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { filterImage } = require(process.env.CLEAN ?? './clean') as {
  filterImage: (image: SkImage, filter: Filter, width?: number) => SkImage;
};

const DOCUNET_DIR = process.env.DOCUNET;

type PaperRegion = readonly [left: number, top: number, right: number, bottom: number];

// 2026-12-01: Flat scans identify plain paper in these percentage bounds on the upright photo crops.
const PAPER_REGIONS: Record<string, readonly PaperRegion[]> = {
  '1_1': [[29, 40, 95, 92]],
  '1_2': [[43, 33, 63, 65], [62, 41, 66, 65]],
  '2_1': [],
  '2_2': [],
  '3_1': [[5, 5, 95, 16], [5, 25, 95, 95]],
  '3_2': [[42, 33, 59, 62], [57, 38, 62, 61]],
  '4_1': [[41, 31, 59, 72]],
  '4_2': [[42, 18, 57, 66], [57, 38, 61, 63]],
  '5_1': [[5, 5, 95, 95]],
  '5_2': [[5, 5, 95, 95]],
  '6_1': [[39, 38, 60, 65]],
  '6_2': [[36, 34, 61, 63]],
  '7_1': [[40, 30, 58, 68]],
  '7_2': [[39, 36, 58, 68]],
  '8_1': [],
  '8_2': [],
  '9_1': [[5, 5, 95, 73], [5, 73, 32, 95], [38, 73, 95, 95]],
  '9_2': [[29, 36, 73, 60]],
  '10_1': [[24, 35, 63, 58], [63, 37, 72, 55]],
  '10_2': [[23, 49, 71, 65]],
  '11_1': [[5, 5, 95, 95]],
  '11_2': [],
  '12_1': [[38, 14, 95, 56], [4, 42, 38, 78], [40, 75, 95, 84]],
  '12_2': [[37, 35, 65, 56], [39, 63, 66, 68]],
  '13_1': [],
  '13_2': [],
  '14_1': [],
  '14_2': [],
  '15_1': [[5, 25, 95, 94], [5, 11, 29, 25]],
  '15_2': [[31, 32, 66, 64]],
  '16_1': [[7, 19, 60, 42], [6, 42, 35, 81], [36, 60, 94, 82], [63, 34, 94, 60]],
  '16_2': [[31, 35, 57, 69], [58, 50, 69, 66]],
  '17_1': [[28, 29, 66, 38], [27, 46, 70, 50], [27, 51, 37, 62], [48, 53, 56, 63], [65, 53, 70, 62], [28, 62, 66, 65]],
  '17_2': [[33, 30, 56, 35], [37, 47, 69, 51], [51, 57, 69, 68]],
  '18_1': [[27, 33, 68, 70]],
  '18_2': [[5, 6, 95, 95]],
  '19_1': [[35, 33, 52, 68], [35, 48, 71, 65], [41, 66, 70, 76]],
  '19_2': [[5, 13, 41, 36], [42, 16, 59, 34]],
  '20_1': [[38, 32, 64, 61]],
  '20_2': [[5, 27, 95, 73]],
  '21_1': [[42, 62, 90, 72], [44, 72, 79, 88]],
  '21_2': [[37, 43, 66, 70], [30, 70, 66, 91]],
  '22_1': [[6, 22, 92, 74]],
  '22_2': [[38, 28, 84, 56], [54, 55, 94, 71]],
  '23_1': [[5, 5, 95, 95]],
  '23_2': [[31, 30, 67, 38], [32, 38, 66, 48], [33, 48, 67, 54], [35, 54, 70, 60], [36, 60, 65, 64], [37, 64, 56, 66], [37, 66, 47, 67]],
  '24_1': [[35, 36, 53, 68], [54, 52, 63, 68]],
  '24_2': [[14, 15, 58, 61], [59, 24, 94, 61]],
  '25_1': [[36, 36, 62, 53]],
  '25_2': [[5, 9, 95, 61]],
  '26_1': [],
  '26_2': [],
  '27_1': [[36, 32, 65, 54]],
  '27_2': [[6, 23, 86, 53]],
  '28_1': [],
  '28_2': [],
  '29_1': [[5, 10, 68, 32], [5, 55, 69, 94]],
  '29_2': [[34, 31, 57, 43], [34, 55, 57, 65]],
  '30_1': [[36, 33, 66, 65]],
  '30_2': [[33, 30, 68, 65]],
  '31_1': [[34, 13, 94, 87], [41, 84, 95, 89]],
  '31_2': [[6, 6, 43, 94]],
  '32_1': [[33, 32, 58, 68], [40, 49, 61, 66]],
  '32_2': [[5, 5, 95, 95]],
  '33_1': [[5, 6, 94, 83]],
  '33_2': [[5, 6, 94, 81]],
  '34_1': [[32, 43, 63, 67], [53, 33, 63, 43]],
  '34_2': [[34, 39, 70, 69], [59, 34, 70, 39]],
  '35_1': [[33, 33, 61, 63]],
  '35_2': [[42, 42, 86, 80], [34, 68, 45, 78]],
  '36_1': [[5, 6, 94, 83]],
  '36_2': [[41, 34, 66, 65], [35, 50, 42, 65]],
  '37_1': [[5, 10, 94, 50], [30, 49, 94, 55], [53, 55, 94, 59]],
  '37_2': [[5, 5, 35, 95], [64, 5, 95, 95]],
  '38_1': [[24, 17, 95, 76], [6, 17, 23, 25], [6, 43, 24, 87], [17, 76, 94, 91]],
  '38_2': [[25, 16, 95, 91]],
  '39_1': [[27, 60, 95, 94], [61, 35, 95, 60]],
  '39_2': [[16, 38, 94, 94], [63, 12, 94, 44]],
  '40_1': [[6, 14, 94, 92]],
  '40_2': [[39, 37, 64, 68]],
  '41_1': [[7, 34, 95, 60], [7, 67, 94, 95]],
  '41_2': [[31, 30, 72, 60], [30, 67, 68, 78]],
  '42_1': [[36, 10, 92, 95]],
  '42_2': [[42, 35, 69, 69]],
  '43_1': [],
  '43_2': [],
  '44_1': [[36, 29, 65, 64]],
  '44_2': [[5, 5, 95, 95]],
  '45_1': [[17, 32, 94, 70], [13, 50, 27, 77]],
  '45_2': [[36, 52, 66, 69]],
  '46_1': [[6, 43, 92, 95], [6, 8, 92, 24]],
  '46_2': [[36, 40, 67, 60]],
  '47_1': [[24, 8, 67, 77]],
  '47_2': [[5, 5, 95, 95]],
  '48_1': [[10, 11, 90, 94]],
  '48_2': [[43, 5, 95, 29], [5, 29, 95, 95]],
  '49_1': [[7, 5, 69, 86], [6, 69, 40, 93]],
  '49_2': [[5, 5, 95, 95]],
  '50_1': [[20, 32, 84, 75]],
  '50_2': [[5, 5, 95, 95]],
  '51_1': [[23, 40, 83, 76]],
  '51_2': [[5, 5, 95, 95]],
  '52_1': [[10, 36, 93, 95]],
  '52_2': [[42, 46, 69, 78], [36, 68, 67, 82]],
  '53_1': [[5, 5, 95, 95]],
  '53_2': [[5, 5, 95, 95]],
  '54_1': [[26, 33, 71, 75]],
  '54_2': [[6, 18, 11, 94], [12, 30, 89, 43], [12, 56, 89, 65], [12, 75, 93, 88]],
  '55_1': [[27, 34, 72, 63], [25, 53, 39, 74]],
  '55_2': [[28, 37, 67, 66], [27, 51, 68, 56]],
  '56_1': [[18, 27, 48, 62], [26, 46, 88, 69]],
  '56_2': [[34, 39, 62, 63], [37, 58, 69, 65]],
  '57_1': [[20, 11, 78, 72], [26, 65, 81, 76]],
  '57_2': [[5, 10, 65, 93]],
  '58_1': [[13, 41, 70, 66], [31, 35, 70, 43], [10, 57, 47, 72], [84, 50, 95, 76], [54, 64, 66, 88]],
  '58_2': [[13, 30, 65, 70], [29, 17, 65, 41], [31, 68, 58, 74], [73, 65, 92, 76]],
  '59_1': [[10, 23, 91, 74]],
  '59_2': [[30, 43, 68, 63]],
  '60_1': [[30, 47, 63, 73]],
  '60_2': [[14, 26, 94, 86]],
  '61_1': [[38, 52, 61, 65]],
  '61_2': [[32, 51, 66, 68], [34, 44, 46, 61], [31, 78, 67, 81]],
  '62_1': [[10, 58, 91, 73], [10, 72, 46, 88], [66, 62, 94, 73]],
  '62_2': [[25, 47, 67, 59], [24, 58, 51, 70]],
  '63_1': [],
  '63_2': [[5, 5, 95, 95]],
  '64_1': [[9, 35, 66, 56], [21, 50, 73, 65]],
  '64_2': [[40, 36, 85, 73], [30, 36, 49, 60]],
  '65_1': [],
  '65_2': [[64, 10, 91, 79]],
};

function paperRegions(file: string, w: number, h: number): Uint8Array {
  const inside = new Uint8Array(w * h);
  for (const [left, top, right, bottom] of PAPER_REGIONS[file.split('.')[0]]) {
    const x0 = Math.ceil(left * w / 100);
    const x1 = Math.floor(right * w / 100);
    for (let y = Math.ceil(top * h / 100); y < Math.floor(bottom * h / 100); y++) {
      inside.fill(1, y * w + x0, y * w + x1);
    }
  }
  return inside;
}

function readLuma(image: SkImage): Uint8Array {
  const w = image.width();
  const h = image.height();
  const rgba = image.readPixels(0, 0, {
    width: w,
    height: h,
    colorType: ColorType.RGBA_8888,
    alphaType: AlphaType.Unpremul,
  }) as Uint8Array;
  const luma = new Uint8Array(w * h);
  for (let i = 0, j = 0; i < luma.length; i++, j += 4) {
    luma[i] = Math.round(0.299 * rgba[j] + 0.587 * rgba[j + 1] + 0.114 * rgba[j + 2]);
  }
  return luma;
}

const BLOCK = 32;
const BORDER = 0.05;

/** Contrast c = local paper level - luma; paper is each 32 px block's 90th-percentile luma, 3x3-smoothed and sampled bilinearly. */
function contrastMap(luma: Uint8Array, w: number, h: number): Float32Array {
  const bw = Math.ceil(w / BLOCK);
  const bh = Math.ceil(h / BLOCK);
  const raw = new Float32Array(bw * bh);
  const hist = new Int32Array(256);
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      hist.fill(0);
      let count = 0;
      for (let y = by * BLOCK; y < Math.min(h, (by + 1) * BLOCK); y++) {
        for (let x = bx * BLOCK; x < Math.min(w, (bx + 1) * BLOCK); x++, count++) hist[luma[y * w + x]]++;
      }
      let acc = 0;
      let v = 0;
      while (v < 255 && (acc += hist[v]) < Math.ceil(0.9 * count)) v++;
      raw[by * bw + bx] = v;
    }
  }
  const at = (g: Float32Array, x: number, y: number) =>
    g[Math.max(0, Math.min(bh - 1, y)) * bw + Math.max(0, Math.min(bw - 1, x))];
  const grid = new Float32Array(bw * bh);
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      let sum = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) sum += at(raw, bx + dx, by + dy);
      grid[by * bw + bx] = sum / 9;
    }
  }
  const c = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const fy = Math.max(0, Math.min(bh - 1, (y + 0.5) / BLOCK - 0.5));
    const y0 = Math.floor(fy);
    for (let x = 0; x < w; x++) {
      const fx = Math.max(0, Math.min(bw - 1, (x + 0.5) / BLOCK - 0.5));
      const x0 = Math.floor(fx);
      const top = at(grid, x0, y0) * (1 - (fx - x0)) + at(grid, x0 + 1, y0) * (fx - x0);
      const bottom = at(grid, x0, y0 + 1) * (1 - (fx - x0)) + at(grid, x0 + 1, y0 + 1) * (fx - x0);
      c[y * w + x] = top * (1 - (fy - y0)) + bottom * (fy - y0) - luma[y * w + x];
    }
  }
  return c;
}

/** True when a paper pixel (c < 8) lies within 5 px on both sides along `step`. */
function paperBothSides(c: Float32Array, idx: number, step: number, room: [number, number]): boolean {
  const side = (dir: number, max: number) => {
    for (let d = 1; d <= Math.min(5, max); d++) if (c[idx + dir * d * step] < 8) return true;
    return false;
  };
  return side(-1, room[0]) && side(1, room[1]);
}

function inputMasks(cIn: Float32Array, w: number, h: number) {
  const x0 = Math.floor(w * BORDER);
  const x1 = Math.ceil(w * (1 - BORDER));
  const y0 = Math.floor(h * BORDER);
  const y1 = Math.ceil(h * (1 - BORDER));
  const stroke = new Uint8Array(w * h);
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = y * w + x;
      if (
        cIn[i] >= 20 &&
        (paperBothSides(cIn, i, 1, [x, w - 1 - x]) || paperBothSides(cIn, i, w, [y, h - 1 - y]))
      ) {
        stroke[i] = 1;
      }
    }
  }
  // Separable 11x11 dilation: the pixels within 5 px of a stroke pixel.
  const near = new Uint8Array(w * h);
  const rows = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (stroke[y * w + x]) rows.fill(1, y * w + Math.max(0, x - 5), y * w + Math.min(w, x + 6));
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (rows[y * w + x]) for (let k = Math.max(0, y - 5); k <= Math.min(h - 1, y + 5); k++) near[k * w + x] = 1;
    }
  }
  return { x0, x1, y0, y1, stroke, near };
}

function measure(cIn: Float32Array, m: ReturnType<typeof inputMasks>, paper: Uint8Array, lumaOut: Uint8Array, w: number, h: number) {
  const cOut = contrastMap(lumaOut, w, h);
  const n = { pale: 0, paleKept: 0, dark: 0, darkKept: 0, paper: 0, paperClean: 0, nearPaper: 0, nearPaperClean: 0, all: 0, white: 0 };
  for (let y = m.y0; y < m.y1; y++) {
    for (let x = m.x0; x < m.x1; x++) {
      const i = y * w + x;
      n.all++;
      if (lumaOut[i] >= 235) n.white++;
      if (m.stroke[i]) {
        const kept = cOut[i] >= 15 ? 1 : 0;
        if (cIn[i] < 60) {
          n.pale++;
          n.paleKept += kept;
        } else {
          n.dark++;
          n.darkKept += kept;
        }
      } else if (cIn[i] < 8 && paper[i]) {
        const clean = lumaOut[i] >= 235 ? 1 : 0;
        if (m.near[i]) {
          n.nearPaper++;
          n.nearPaperClean += clean;
        } else {
          n.paper++;
          n.paperClean += clean;
        }
      }
    }
  }
  return n;
}

type Counts = ReturnType<typeof measure>;
type Floor = Record<Exclude<keyof ReturnType<typeof shares>, 'pageWhite'>, number>;
// Quarters are checked separately so a regression on one kind of page cannot hide in the full mean.
// paleKept and darkKept score table or carpet texture as print, so they fall where Clean whitens the table (such as 26_1).
const FLOORS: Record<number, Floor> = {
  1: { paleKept: 52, darkKept: 94, paperClean: 97, nearPaperClean: 97 },
  2: { paleKept: 26, darkKept: 94, paperClean: 97, nearPaperClean: 97 },
};
const pct = (a: number, b: number) => (a / (b || 1)) * 100;
function shares(n: Counts) {
  return {
    paleKept: pct(n.paleKept, n.pale), darkKept: pct(n.darkKept, n.dark), paperClean: n.paper ? pct(n.paperClean, n.paper) : undefined,
    nearPaperClean: n.nearPaper ? pct(n.nearPaperClean, n.nearPaper) : undefined, pageWhite: pct(n.white, n.all),
  };
}

function selectShard(files: string[], shard?: string): { files: string[]; n: number } {
  if (!shard) return { files, n: 1 };
  const [i, n] = shard.split('/').map(Number);
  if (!(i >= 1 && i <= n)) throw new Error(`Invalid SHARD "${shard}", expected "i/n"`);
  return { files: files.filter((_, idx) => idx % n === i - 1), n };
}

(DOCUNET_DIR ? describe : describe.skip)('ink-keep check on real photos', () => {
  it('keeps print and whitens paper at each Clean strength in FLOORS', async () => {
    const allFiles = fs
      .readdirSync(DOCUNET_DIR!)
      .filter((f) => /\.(jpe?g|png)$/i.test(f))
      .sort();
    const { files, n: shards } = selectShard(allFiles, process.env.SHARD);
    expect(files.length).toBeGreaterThan(0);
    const frames = recordedFrames as Record<string, number[][]>;
    expect(files.filter((f) => !frames[f])).toEqual([]);
    expect(files.filter((f) => !PAPER_REGIONS[f.split('.')[0]])).toEqual([]);
    const floorsHold = shards === 1 || shards === 4;
    const outPath = process.env.OUT;
    const byStrength = new Map<number, ReturnType<typeof shares>[]>();

    for (const file of files) {
      const filePath = path.join(DOCUNET_DIR!, file);
      const frame = frames[file];
      const memKey = `mem://${file}.jpg`;
      await cropPage(filePath, frame.map(([x, y]) => ({ x, y })) as Quad, memKey);
      const pageBytes = mockFiles.get(memKey)!;
      mockFiles.delete(memKey);

      const data = Skia.Data.fromBytes(pageBytes);
      const page = Skia.Image.MakeImageFromEncoded(data)!;
      data.dispose();

      try {
        const w = page.width();
        const h = page.height();
        const lumaIn = readLuma(page);
        const cIn = contrastMap(lumaIn, w, h);
        const masks = inputMasks(cIn, w, h);
        const paper = paperRegions(file, w, h);

        for (const strength of Object.keys(FLOORS).map(Number)) {
          const t0 = performance.now();
          const out = filterImage(page, { kind: 'clean', strength });
          const ms = Math.round(performance.now() - t0);
          try {
            const lumaOut = readLuma(out);
            const n = measure(cIn, masks, paper, lumaOut, w, h);
            const s = shares(n);
            byStrength.set(strength, [...(byStrength.get(strength) ?? []), s]);
            const line = [file, strength, n.pale, s.paleKept, n.dark, s.darkKept, s.paperClean, s.nearPaperClean, s.pageWhite]
              .map((v) => (typeof v === 'number' && !Number.isInteger(v) ? v.toFixed(1) : v))
              .concat(ms)
              .join('\t');
            if (outPath) {
              fs.appendFileSync(outPath, line + '\n');
            } else {
              console.log(line);
            }
          } finally {
            out.dispose();
          }
        }
      } finally {
        page.dispose();
      }
    }
    const below = Object.entries(floorsHold ? FLOORS : {}).flatMap(([strength, floor]) => {
      const all = byStrength.get(Number(strength))!;
      return Object.entries(floor)
        .flatMap(([k, min]) => {
          const scores = all.flatMap((row) => row[k as keyof Floor] ?? []);
          const mean = scores.reduce((sum, score) => sum + score, 0) / scores.length;
          return scores.length && mean < min ? [{ strength, share: k, min, mean }] : [];
        });
    });
    expect(below).toEqual([]);
  }, 4 * 3600000); // a quarter takes about 2 h when all four run at once
});

/** @jest-environment @shopify/react-native-skia/jestEnv.js */
/// <reference types="jest" />
import type { CanvasKit } from 'canvaskit-wasm';
import {
  AlphaType, ColorType, ImageFormat, Skia, type SkImage,
} from '@shopify/react-native-skia';
import { File } from 'expo-file-system';
import { AppState } from 'react-native';

import { cleanPages, defaultFilter, filterPreviews, pageFilter, setDefaultFilter, sharedFilter, shrunkCopy, strengthPreview, type Filter } from './clean';
import * as cleancore from './cleancore';
import { prepareClean } from './cleancore';
import { rotatePage } from './upright';

let mockClock = 1;
const mockMtimes = new Map<string, number>();
const mockFiles = new Map<string, Uint8Array>();
const origSet = mockFiles.set.bind(mockFiles);
mockFiles.set = (key: string, value: Uint8Array) => {
  mockMtimes.set(key, ++mockClock);
  return origSet(key, value);
};
const origDelete = mockFiles.delete.bind(mockFiles);
mockFiles.delete = (key: string) => {
  mockMtimes.delete(key);
  return origDelete(key);
};
const origClear = mockFiles.clear.bind(mockFiles);
mockFiles.clear = () => {
  mockMtimes.clear();
  return origClear();
};

jest.mock('@shopify/react-native-skia', () =>
  jest.requireActual('@shopify/react-native-skia/lib/module/mock').Mock((globalThis as any).CanvasKit),
);

jest.mock('react-native/Libraries/AppState/AppState', () => ({
  __esModule: true,
  default: { currentState: 'active', addEventListener: jest.fn() },
}));

jest.mock('expo-file-system', () => {
  // Text files hold their bytes as characters, as the JSON filter file is ASCII.
  const encode = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0));
  const decode = (bytes: Uint8Array) => String.fromCharCode(...bytes);
  class File {
    uri: string;
    constructor(...parts: any[]) {
      this.uri = parts.map((p) => p.uri ?? p).join('/');
    }
    get name() {
      return this.uri.split('/').pop()!;
    }
    get exists() {
      return mockFiles.has(this.uri);
    }
    info() {
      const b = mockFiles.get(this.uri);
      if (!b) return { exists: false };
      return { exists: true, uri: this.uri, size: b.byteLength, modificationTime: mockMtimes.get(this.uri) };
    }
    async bytes() {
      const b = mockFiles.get(this.uri);
      if (!b) throw new Error('not found');
      return b;
    }
    async write(b: Uint8Array) {
      mockFiles.set(this.uri, b);
    }
    writeSync(text: string) {
      mockFiles.set(this.uri, encode(text));
    }
    textSync() {
      return decode(mockFiles.get(this.uri)!);
    }
    create() {
      mockFiles.set(this.uri, new Uint8Array());
    }
    delete() {
      mockFiles.delete(this.uri);
    }
    async copy(dest: File, options?: { overwrite?: boolean }) {
      const b = mockFiles.get(this.uri);
      if (!b) throw new Error('not found');
      if (mockFiles.has(dest.uri) && !options?.overwrite) throw new Error('destination exists');
      mockFiles.set(dest.uri, b);
    }
    rename(name: string) {
      const to = this.uri.replace(/[^/]+$/, name);
      if (mockFiles.has(to)) throw new Error('destination exists');
      mockFiles.set(to, mockFiles.get(this.uri)!);
      mockFiles.delete(this.uri);
      this.uri = to;
    }
  }
  return { File, Paths: { document: { uri: 'file:///doc' } } };
});

beforeEach(() => mockFiles.clear());
const W = 600;
const H = 800;

// Warm paper in shadow on the right, with a dark line and a blue printed patch.
function photographedPage(): Uint8Array {
  const surface = Skia.Surface.Make(W, H)!;
  const canvas = surface.getCanvas();
  const paper = Skia.Paint();
  for (let x = 0; x < W; x += 10) {
    const t = x / W;
    const mix = (a: number, b: number) => Math.round(a + (b - a) * t);
    paper.setColor(Skia.Color(`rgb(${mix(235, 140)},${mix(228, 135)},${mix(210, 125)})`));
    canvas.drawRect(Skia.XYWHRect(x, 0, 10, H), paper);
  }
  const ink = Skia.Paint();
  ink.setColor(Skia.Color('rgb(35,35,40)'));
  canvas.drawRect(Skia.XYWHRect(60, 200, 480, 16), ink);
  ink.setColor(Skia.Color('rgb(65,150,190)'));
  canvas.drawRect(Skia.XYWHRect(180, 500, 90, 70), ink);
  const image = surface.makeImageSnapshot();
  try {
    return image.encodeToBytes(ImageFormat.JPEG, 95);
  } finally {
    image.dispose();
    ink.dispose();
    paper.dispose();
    surface.dispose();
  }
}

function pixel(bytes: Uint8Array, x: number, y: number): Uint8Array {
  const image = decode(bytes);
  try {
    return image.readPixels(x, y, { width: 1, height: 1, colorType: ColorType.RGBA_8888, alphaType: AlphaType.Unpremul }) as Uint8Array;
  } finally {
    image.dispose();
  }
}

function luma(bytes: Uint8Array, x: number, y: number): number {
  const px = pixel(bytes, x, y);
  return (px[0] + px[1] + px[2]) / 3;
}

it('writes Clean in place and keeps the untouched photo', async () => {
  const original = photographedPage();
  mockFiles.set(PAGE1, original);

  expect(await cleanPages([PAGE1])).toBe(0);

  expect(mockFiles.get('file:///doc/scans/1/o1.jpg')).toEqual(original);

  expect([...mockFiles.keys()].sort()).toEqual([
    'file:///doc/scans/1/f1.json',
    'file:///doc/scans/1/o1.jpg',
    'file:///doc/scans/1/p1.jpg',
  ]);
  const page = mockFiles.get('file:///doc/scans/1/p1.jpg')!;
  expect(luma(page, 30, 400)).toBeGreaterThan(245); // lit paper
  expect(luma(page, 570, 400)).toBeGreaterThan(245); // paper in shadow
  expect(luma(page, 80, 208)).toBeLessThan(50); // ink in the light
  expect(luma(page, 520, 208)).toBeLessThan(50); // ink in the shadow
}, 30000);

it('stores the page again on raster when the app backgrounds during the write', async () => {
  const photo = photographedPage();
  mockFiles.set(PAGE1, photo);
  mockFiles.set('file:///doc/scans/1/o1.jpg', photo);
  const [[, onChange]] = jest.mocked(AppState.addEventListener).mock.calls;
  const offscreen = jest.spyOn(Skia.Surface, 'MakeOffscreen');
  const write = File.prototype.write;
  const writes = jest.spyOn(File.prototype, 'write').mockImplementationOnce(function (this: File, bytes) {
    AppState.currentState = 'background';
    onChange('background');
    return write.call(this, bytes);
  });
  try {
    expect(await cleanPages([PAGE1])).toBe(0);

    expect(writes).toHaveBeenCalledTimes(2);
    expect(offscreen).toHaveBeenCalledTimes(1);
    expect(pageFilter(PAGE1)).toEqual({ kind: 'clean', strength: 1 });
    expect(luma(mockFiles.get(PAGE1)!, 570, 400)).toBeGreaterThan(245);
  } finally {
    writes.mockRestore();
    offscreen.mockRestore();
    AppState.currentState = 'active';
  }
}, 30000);

it('defaults to Clean Normal and keeps a chosen filter across launches', () => {
  expect(defaultFilter()).toEqual({ kind: 'clean', strength: 1 });

  setDefaultFilter({ kind: 'gray', strength: 1.5 });

  jest.isolateModules(() => {
    const restarted = jest.requireActual<typeof import('./clean')>('./clean');
    expect(restarted.defaultFilter()).toEqual({ kind: 'gray', strength: 1.5 });
  });
});

it('turns an old clean-up-off file into Original once, then deletes it', () => {
  mockFiles.set('file:///doc/clean-up-off', new Uint8Array());

  expect(defaultFilter()).toEqual({ kind: 'original', strength: 1 });
  expect(mockFiles.has('file:///doc/clean-up-off')).toBe(false);
  expect(defaultFilter()).toEqual({ kind: 'original', strength: 1 });
});

it('ignores an unreadable filter file', () => {
  mockFiles.set('file:///doc/filter', Uint8Array.from('{"kind":"sepia","strength":1}', (c) => c.charCodeAt(0)));
  expect(defaultFilter()).toEqual({ kind: 'clean', strength: 1 });
});

function faintPage(): Uint8Array {
  const surface = Skia.Surface.Make(W, H)!;
  const canvas = surface.getCanvas();
  canvas.drawColor(Skia.Color('rgb(235,228,210)'));
  const paint = Skia.Paint();
  paint.setColor(Skia.Color('rgb(193,187,172)'));
  for (let x = 150; x < 450; x += 24) canvas.drawRect(Skia.XYWHRect(x, 380, 8, 70), paint);
  const image = surface.makeImageSnapshot();
  try {
    return image.encodeToBytes(ImageFormat.JPEG, 95);
  } finally {
    image.dispose();
    paint.dispose();
    surface.dispose();
  }
}

it('lightens faded marks progressively through a fractional strength', () => {
  const photo = decode(faintPage());
  const prepared = prepareClean(photo);
  try {
    const [normal, between, strong] = [1, 1.5, 2].map((strength) => {
      const image = prepared.draw(photo, strength, false, { gpu: false });
      try {
        return readPixels(image)[(415 * W + 154) * 4];
      } finally {
        image.dispose();
      }
    });
    expect(normal).toBeLessThan(between);
    expect(between).toBeLessThan(strong);
  } finally {
    prepared.dispose();
    photo.dispose();
  }
});

it('reads an old filter file and records with steps 0, 1 or 2, any strength between, and nothing else', () => {
  const write = (uri: string, text: string) => mockFiles.set(uri, Uint8Array.from(text, (c) => c.charCodeAt(0)));
  write('file:///doc/filter', '{"kind":"gray","strength":1}');
  expect(defaultFilter()).toEqual({ kind: 'gray', strength: 1 });

  const read = (text: string) => {
    write(SIDECAR1, text);
    return pageFilter(PAGE1);
  };
  expect(read('{"kind":"clean","strength":0}')).toEqual({ kind: 'clean', strength: 0 });
  expect(read('{"kind":"clean","strength":0.5}')).toEqual({ kind: 'clean', strength: 0.5 });
  expect(read('{"kind":"clean","strength":2}')).toEqual({ kind: 'clean', strength: 2 });
  expect(read('{"kind":"clean","strength":2.5}')).toBeNull();
  expect(read('{"kind":"clean","strength":-0.5}')).toBeNull();
  expect(read('{"kind":"clean","strength":"1"}')).toBeNull();
});

it('turns the cleaned page grey, not hard black and white', async () => {
  const PAGE = 'file:///doc/scans/1/p1.jpg';
  mockFiles.set(PAGE, photographedPage());

  await cleanPages([PAGE], { kind: 'gray', strength: 1 });

  const page = mockFiles.get(PAGE)!;
  const [r, g, b] = pixel(page, 225, 535);
  expect([r, g, b]).toEqual([r, r, r]);
  expect(r).toBeGreaterThan(60);
  expect(r).toBeLessThan(225);
}, 30000);

it('cleans a page the same way twice as once, from its untouched original', async () => {
  const PAGE = 'file:///doc/scans/1/p1.jpg';
  mockFiles.set(PAGE, photographedPage());

  await cleanPages([PAGE]);
  const once = mockFiles.get(PAGE)!;
  await cleanPages([PAGE]);

  expect(mockFiles.get(PAGE)).toEqual(once);
}, 30000);

it('puts back the untouched photo for Original', async () => {
  const PAGE = 'file:///doc/scans/1/p1.jpg';
  const photo = photographedPage();
  mockFiles.set(PAGE, photo);

  await cleanPages([PAGE]);
  expect(mockFiles.get(PAGE)).not.toEqual(photo);
  await cleanPages([PAGE], { kind: 'original', strength: 1 });

  expect(mockFiles.get(PAGE)).toEqual(photo);
}, 30000);

it('Original on a new page keeps the original natively and writes no page copy', async () => {
  const photo = photographedPage();
  mockFiles.set(PAGE1, photo);
  const bytes = jest.spyOn(File.prototype, 'bytes');
  const write = jest.spyOn(File.prototype, 'write');
  const copy = jest.spyOn(File.prototype, 'copy');
  try {
    expect(await cleanPages([PAGE1], { kind: 'original', strength: 1 })).toBe(0);

    expect(mockFiles.get('file:///doc/scans/1/o1.jpg')).toEqual(photo);
    expect(mockFiles.get(PAGE1)).toEqual(photo);
    expect(pageFilter(PAGE1)).toEqual({ kind: 'original', strength: 1 });
    expect(bytes).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
    expect(copy).toHaveBeenCalledTimes(1);
  } finally {
    bytes.mockRestore();
    write.mockRestore();
    copy.mockRestore();
  }
}, 30000);

it('skips a page already at the chosen filter without rewriting it or its record', async () => {
  mockFiles.set(PAGE1, photographedPage());
  const filter: Filter = { kind: 'clean', strength: 1 };
  expect(await cleanPages([PAGE1], filter)).toBe(0);

  const bytes = jest.spyOn(File.prototype, 'bytes');
  const write = jest.spyOn(File.prototype, 'write');
  const writeSync = jest.spyOn(File.prototype, 'writeSync');
  const progress = jest.fn();
  try {
    expect(await cleanPages([PAGE1], filter, progress)).toBe(0);

    expect(progress).toHaveBeenCalledWith(1, 1);
    expect(bytes).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
    expect(writeSync).not.toHaveBeenCalled();

    // Without an untouched original, Clean must not skip the page.
    mockFiles.delete('file:///doc/scans/1/o1.jpg');
    expect(await cleanPages([PAGE1], filter)).toBe(0);
    expect(mockFiles.has('file:///doc/scans/1/o1.jpg')).toBe(true);
    expect(write).toHaveBeenCalledTimes(1);
  } finally {
    bytes.mockRestore();
    write.mockRestore();
    writeSync.mockRestore();
  }
}, 30000);

it('reports each page once, in order, before cleaning it', async () => {
  const pages = ['file:///doc/scans/1/p1.jpg', 'file:///doc/scans/1/p2.jpg'];
  const photo = photographedPage();
  const filter: Filter = { kind: 'clean', strength: 1 };
  for (const page of pages) mockFiles.set(page, photo);
  const progress = jest.fn((page: number, total: number) => [page, total, ...pages.map(pageFilter)]);

  expect(await cleanPages(pages, filter, progress)).toBe(0);
  expect(progress.mock.results.map(({ value }) => value)).toEqual([
    [1, 2, null, null],
    [2, 2, filter, null],
  ]);
}, 30000);

it('leaves a page it cannot read as it is, cleans the rest, and counts the failure', async () => {
  const broken = new Uint8Array([1, 2, 3]);
  mockFiles.set('file:///doc/scans/1/p1.jpg', broken);
  mockFiles.set('file:///doc/scans/1/p2.jpg', photographedPage());

  const failed = await cleanPages(['file:///doc/scans/1/p1.jpg', 'file:///doc/scans/1/p2.jpg']);

  expect(failed).toBe(1);
  expect(mockFiles.get('file:///doc/scans/1/p1.jpg')).toBe(broken);
  expect(luma(mockFiles.get('file:///doc/scans/1/p2.jpg')!, 30, 400)).toBeGreaterThan(245);
}, 30000);

function readPixels(image: SkImage): Uint8Array {
  return image.readPixels(0, 0, { width: image.width(), height: image.height(), colorType: ColorType.RGBA_8888, alphaType: AlphaType.Unpremul }) as Uint8Array;
}

function decode(bytes: Uint8Array): SkImage {
  const data = Skia.Data.fromBytes(bytes);
  try {
    return Skia.Image.MakeImageFromEncoded(data)!;
  } finally {
    data.dispose();
  }
}

// The mean difference per colour channel, 0-255.
function meanDifference(a: SkImage, b: SkImage): number {
  const pa = readPixels(a);
  const pb = readPixels(b);
  let sum = 0;
  for (let i = 0; i < pa.length; i += 4) {
    sum += Math.abs(pa[i] - pb[i]) + Math.abs(pa[i + 1] - pb[i + 1]) + Math.abs(pa[i + 2] - pb[i + 2]);
  }
  return sum / ((pa.length / 4) * 3);
}

const FILTERS: Filter[] = [
  { kind: 'original', strength: 1 },
  { kind: 'clean', strength: 0.5 },
  { kind: 'gray', strength: 2 },
];

const PAGE1 = 'file:///doc/scans/1/p1.jpg';
const SIDECAR1 = 'file:///doc/scans/1/f1.json';

it('records the filter applied to a page so pageFilter reads it back', async () => {
  mockFiles.set(PAGE1, photographedPage());

  for (const filter of FILTERS) {
    await cleanPages([PAGE1], filter);
    expect(pageFilter(PAGE1)).toEqual(filter);
  }
}, 30000);

it('reads null for a page with no filter record or an unreadable one', () => {
  mockFiles.set(PAGE1, photographedPage());
  expect(pageFilter(PAGE1)).toBeNull();

  for (const text of ['garbage', '{"kind":"sepia","strength":1}']) {
    mockFiles.set(SIDECAR1, Uint8Array.from(text, (c) => c.charCodeAt(0)));
    expect(pageFilter(PAGE1)).toBeNull();
  }
});

it('reads the filter every given page shares, and null when they differ or one has none', () => {
  const record = (n: number, text: string) =>
    mockFiles.set(`file:///doc/scans/1/f${n}.json`, Uint8Array.from(text, (c) => c.charCodeAt(0)));
  const pages = [1, 2, 3].map((n) => `file:///doc/scans/1/p${n}.jpg`);
  record(1, '{"kind":"gray","strength":2}');
  record(2, '{"kind":"gray","strength":2}');
  expect(sharedFilter(pages.slice(0, 2))).toEqual({ kind: 'gray', strength: 2 });

  record(2, '{"kind":"gray","strength":1}');
  expect(sharedFilter(pages.slice(0, 2))).toBeNull();

  record(2, '{"kind":"gray","strength":2}');
  expect(sharedFilter(pages)).toBeNull();
  expect(sharedFilter([])).toBeNull();
});

it('keeps the earlier filter record and page when a page cannot be filtered', async () => {
  const broken = new Uint8Array([1, 2, 3]);
  mockFiles.set(PAGE1, broken);
  mockFiles.set('file:///doc/scans/1/o1.jpg', broken);
  mockFiles.set(SIDECAR1, Uint8Array.from('{"kind":"gray","strength":2}', (c) => c.charCodeAt(0)));

  expect(await cleanPages([PAGE1], { kind: 'clean', strength: 0 })).toBe(1);

  expect(pageFilter(PAGE1)).toEqual({ kind: 'gray', strength: 2 });
  expect(mockFiles.get(PAGE1)).toBe(broken);
});

it('keeps the old filter record when the staging write fails, and drops it once publication starts', async () => {
  mockFiles.set(PAGE1, photographedPage());
  const oldFilter: Filter = { kind: 'gray', strength: 1 };
  expect(await cleanPages([PAGE1], oldFilter)).toBe(0);
  const pageBefore = mockFiles.get(PAGE1)!;

  const failWrite = jest.spyOn(File.prototype, 'write').mockRejectedValue(new Error('disk full'));
  try {
    expect(await cleanPages([PAGE1], { kind: 'clean', strength: 1 })).toBe(1);
  } finally {
    failWrite.mockRestore();
  }
  expect(pageFilter(PAGE1)).toEqual(oldFilter);
  expect(mockFiles.get(PAGE1)).toBe(pageBefore);

  const failCopy = jest.spyOn(File.prototype, 'copy').mockRejectedValue(new Error('disk full'));
  try {
    expect(await cleanPages([PAGE1], { kind: 'original', strength: 1 })).toBe(1);
  } finally {
    failCopy.mockRestore();
  }
  expect(pageFilter(PAGE1)).toEqual(oldFilter);
  expect(mockFiles.get(PAGE1)).toBe(pageBefore);

  const rename = jest.spyOn(File.prototype, 'rename').mockImplementation(() => {
    throw new Error('disk full');
  });
  try {
    expect(await cleanPages([PAGE1], { kind: 'clean', strength: 1 })).toBe(1);
  } finally {
    rename.mockRestore();
  }
  expect(pageFilter(PAGE1)).toBeNull();

  const write = jest.spyOn(File.prototype, 'write');
  try {
    expect(await cleanPages([PAGE1], oldFilter)).toBe(0);
    expect(write).toHaveBeenCalledTimes(1);
  } finally {
    write.mockRestore();
  }
}, 30000);

it('records the default filter a new scan gets', async () => {
  mockFiles.set(PAGE1, photographedPage());
  setDefaultFilter({ kind: 'gray', strength: 0 });

  await cleanPages([PAGE1], defaultFilter());

  expect(pageFilter(PAGE1)).toEqual({ kind: 'gray', strength: 0 });
}, 30000);

it('keeps a turn when the turned page is filtered, and its filter record', async () => {
  mockFiles.set(PAGE1, photographedPage());
  await cleanPages([PAGE1], { kind: 'gray', strength: 1 });

  await rotatePage(PAGE1, 1);
  await cleanPages([PAGE1], { kind: 'clean', strength: 2 });

  const page = decode(mockFiles.get(PAGE1)!);
  expect([page.width(), page.height()]).toEqual([H, W]);
  // A clockwise turn maps the ink bar at y = 208 to x = H - 208.
  expect(luma(mockFiles.get(PAGE1)!, H - 208, 300)).toBeLessThan(50);
  expect(luma(mockFiles.get(PAGE1)!, 100, 300)).toBeGreaterThan(245);
  page.dispose();
  expect(pageFilter(PAGE1)).toEqual({ kind: 'clean', strength: 2 });
}, 30000);

it('filters an older page with no original and no record, and records it', async () => {
  mockFiles.set(PAGE1, photographedPage());
  expect(pageFilter(PAGE1)).toBeNull();

  expect(await cleanPages([PAGE1], { kind: 'clean', strength: 1 })).toBe(0);

  expect(pageFilter(PAGE1)).toEqual({ kind: 'clean', strength: 1 });
}, 30000);

it('Original on an older page records Original and leaves the page as it is', async () => {
  // The older page as stored: its clean-up is already in it.
  const older = photographedPage();
  mockFiles.set(PAGE1, older);
  await cleanPages([PAGE1], { kind: 'clean', strength: 1 });

  await cleanPages([PAGE1], { kind: 'original', strength: 1 });

  expect(pageFilter(PAGE1)).toEqual({ kind: 'original', strength: 1 });
  expect(mockFiles.get(PAGE1)).toEqual(older);
}, 30000);

it('never overwrites a page whose address is not p<N>.jpg with its filter record', async () => {
  const odd = 'file:///doc/scans/1/page.jpg';
  const before = photographedPage();
  mockFiles.set(odd, before);

  expect(await cleanPages([odd], { kind: 'clean', strength: 1 })).toBe(1);

  expect(mockFiles.get(odd)).toEqual(before);
  expect(pageFilter(odd)).toBeNull();
}, 30000);

it('stops previewing when cancelled, makes no further image and writes no file', async () => {
  mockFiles.set(PAGE1, photographedPage());
  const files = new Map(mockFiles);
  let calls = 0;

  // Asked before decoding, then once after each yield: true on the third means one image was made.
  const previews = await filterPreviews(PAGE1, 150, () => ++calls >= 3);

  expect(previews).toBeNull();
  expect(calls).toBe(3);
  expect(mockFiles).toEqual(files);
}, 30000);

it('previews Original, Clean and Grayscale Normal from the untouched photo, writing no file', async () => {
  const photo = photographedPage();
  // The page differs from its photo, so previews made from the page fail the comparisons below.
  mockFiles.set('file:///doc/scans/1/o1.jpg', photo);
  mockFiles.set(PAGE1, faintPage());
  const files = new Map(mockFiles);
  const source = decode(photo);

  const previews = (await filterPreviews(PAGE1, 150))!;
  const prepared = prepareClean(source);

  try {
    expect(Object.values(previews).map((p) => [p.width(), p.height()])).toEqual([[150, 200], [150, 200], [150, 200]]);
    const expected = [
      { kind: 'original', strength: 1 },
      { kind: 'clean', strength: 1 },
      { kind: 'gray', strength: 1 },
    ] as const;
    for (const filter of expected) {
      const filtered = filter.kind === 'original'
        ? source
        : prepared.draw(source, filter.strength, filter.kind === 'gray', { gpu: false });
      const direct = shrunkCopy(filtered, 150, 200);
      try {
        expect(meanDifference(previews[filter.kind], direct)).toBeLessThan(0.5);
      } finally {
        direct.dispose();
        if (filtered !== source) filtered.dispose();
      }
    }
    expect(mockFiles).toEqual(files);
  } finally {
    prepared.dispose();
    source.dispose();
    for (const p of Object.values(previews)) p.dispose();
  }
}, 30000);

it('previews a page that has no original from the page itself', async () => {
  mockFiles.set(PAGE1, photographedPage());

  const previews = (await filterPreviews(PAGE1, 150))!;

  expect(Object.keys(previews).sort()).toEqual(['clean', 'gray', 'original']);
  expect(Object.values(previews).map((p) => p.width())).toEqual([150, 150, 150]);
  for (const p of Object.values(previews)) p.dispose();
  expect([...mockFiles.keys()]).toEqual([PAGE1]);
}, 30000);

it('keeps the picture fill and body text in the Clean thumbnail consistent with the stored page', async () => {
  const kit = (globalThis as unknown as { CanvasKit: CanvasKit }).CanvasKit;
  const surface = kit.MakeSurface(W, H)!;
  const canvas = surface.getCanvas();
  const paint = new kit.Paint();
  const typeface = kit.Typeface.GetDefault();
  const font = new kit.Font(typeface, 20);
  canvas.clear(kit.Color(225, 220, 210));
  paint.setColor(kit.Color(58, 53, 49));
  paint.setAntiAlias(true);
  for (let y = 90; y <= 400; y += 29) {
    canvas.drawText('The garden is open every day from nine to five.', 54, y, paint, font);
  }
  paint.setColor(kit.Color(194, 147, 108));
  canvas.drawRect(kit.XYWHRect(54, 430, 492, 270), paint);
  paint.setColor(kit.Color(49, 106, 154));
  for (let y = 440; y < 700; y += 30) {
    canvas.drawRect(kit.XYWHRect(54, y, 492, 12), paint);
  }
  const photo = surface.makeImageSnapshot();
  mockFiles.set(PAGE1, photo.encodeToBytes(kit.ImageFormat.JPEG, 95)!);
  photo.delete();
  font.delete();
  typeface?.delete();
  paint.delete();
  surface.delete();

  const width = 132;
  const previews = (await filterPreviews(PAGE1, width))!;
  let stored: SkImage | undefined;
  let small: SkImage | undefined;
  try {
    expect(await cleanPages([PAGE1])).toBe(0);
    stored = decode(mockFiles.get(PAGE1)!);
    small = shrunkCopy(stored, width, previews.clean.height());
    const thumb = readPixels(previews.clean);
    const page = readPixels(small);
    let different = 0;
    for (let i = 0; i < page.length; i += 4) {
      if ([0, 1, 2].some(channel => Math.abs(thumb[i + channel] - page[i + channel]) > 40)) different++;
    }
    expect(different / (page.length / 4)).toBeLessThan(0.02);
  } finally {
    small?.dispose();
    stored?.dispose();
    for (const image of Object.values(previews)) image.dispose();
  }
}, 30000);

it('previews the rotated photo with its swapped shape', async () => {
  mockFiles.set(PAGE1, photographedPage());
  const shown: SkImage[] = [];

  try {
    const before = strengthPreview(PAGE1, 1000, (image) => image && shown.push(image));
    await before.finish({ kind: 'clean', strength: 1 });
    expect([shown[0].width(), shown[0].height()]).toEqual([W, H]);

    await rotatePage(PAGE1, 1);

    const after = strengthPreview(PAGE1, 1000, (image) => image && shown.push(image));
    await after.finish({ kind: 'clean', strength: 1 });
    expect([shown[1].width(), shown[1].height()]).toEqual([H, W]);
  } finally {
    shown.forEach((m) => m.dispose());
  }
}, 30000);

const settle = () => new Promise((r) => setTimeout(r, 50));

describe('the strength slider\'s live preview', () => {
  it('fits a tall page to both physical bounds and keeps full-size saved output', async () => {
    mockFiles.set(PAGE1, photographedPage());
    const shown: SkImage[] = [];
    const live = strengthPreview(PAGE1, 500, image => image && shown.push(image), 200);
    await live.finish({ kind: 'clean', strength: 1 });
    expect([shown[0].width(), shown[0].height()]).toEqual([150, 200]);
    await cleanPages([PAGE1], { kind: 'clean', strength: 1 });
    const stored = decode(mockFiles.get(PAGE1)!);
    expect([stored.width(), stored.height()]).toEqual([W, H]);
    stored.dispose(); shown.forEach(image => image.dispose());
  }, 30000);

  it('deduplicates repeated strengths after drawing but still draws a warmed strength', async () => {
    mockFiles.set(PAGE1, photographedPage());
    const shown: SkImage[] = [];
    const live = strengthPreview(PAGE1, 150, image => image && shown.push(image), 200);
    const filter: Filter = { kind: 'clean', strength: 1 };
    live.warm(filter);
    await settle();
    live.preview(filter);
    while (!shown.length) await settle();
    live.preview(filter);
    await live.finish(filter);
    expect(shown).toHaveLength(1);
    shown.forEach(image => image.dispose());
  }, 30000);

  it('filters only the latest of quick moves at the screen width', async () => {
    const photo = photographedPage();
    mockFiles.set(PAGE1, photo);
    const files = new Map(mockFiles);
    const shown: SkImage[] = [];
    const live = strengthPreview(PAGE1, 300, (image) => image && shown.push(image));

    live.preview({ kind: 'clean', strength: 0 });
    live.preview({ kind: 'clean', strength: 0.5 });
    live.preview({ kind: 'gray', strength: 2 });
    while (!shown.length) await settle();
    await settle();

    const source = decode(photo);
    const small = shrunkCopy(source, 300, 400);
    const prepared = prepareClean(source);
    const onScreen = prepared.draw(small, 2, true, { gpu: false });
    try {
      expect(shown.length).toBe(1);
      expect(shown[0].width()).toBe(300);
      expect(meanDifference(shown[0], onScreen)).toBeLessThan(0.05);
      expect(mockFiles).toEqual(files);
    } finally {
      live.stop();
      prepared.dispose();
      for (const image of [source, small, onScreen, ...shown]) image.dispose();
    }
  }, 30000);

  it('shows nothing once stopped, even for a move asked for just before', async () => {
    mockFiles.set(PAGE1, photographedPage());
    const shown: SkImage[] = [];
    const live = strengthPreview(PAGE1, 300, (image) => image && shown.push(image));

    live.preview({ kind: 'clean', strength: 2 });
    live.stop();
    await settle();
    live.preview({ kind: 'clean', strength: 0 });
    await settle();
    await live.finish({ kind: 'gray', strength: 1 });
    await settle();

    expect(shown.length).toBe(0);
  }, 30000);

  it('warms up without drawing anything, then shows the next move', async () => {
    mockFiles.set(PAGE1, photographedPage());
    const shown: SkImage[] = [];
    const live = strengthPreview(PAGE1, W, (image) => image && shown.push(image));

    live.warm({ kind: 'clean', strength: 1 });
    await settle();
    const afterWarm = shown.length;
    live.preview({ kind: 'clean', strength: 2 });
    while (!shown.length) await settle();
    live.stop();

    expect(afterWarm).toBe(0);
    expect(shown.length).toBe(1);
    for (const image of shown) image.dispose();
  }, 30000);

  it('clears the screen and stops when the photo cannot be read', async () => {
    const shown: (SkImage | null)[] = [];
    const live = strengthPreview(PAGE1, W, (image) => shown.push(image));

    live.preview({ kind: 'clean', strength: 1 });
    await settle();
    live.preview({ kind: 'clean', strength: 2 });
    await settle();

    expect(shown).toEqual([null]);
  }, 30000);

  it('on finish of a warm run that has drawn nothing, still draws the stored strength', async () => {
    const photo = photographedPage();
    mockFiles.set(PAGE1, photo);
    const shown: SkImage[] = [];
    const live = strengthPreview(PAGE1, W, (image) => image && shown.push(image));

    live.warm({ kind: 'clean', strength: 1 });
    await live.finish({ kind: 'clean', strength: 1.2 });
    await settle();

    const source = decode(photo);
    const prepared = prepareClean(source);
    const direct = prepared.draw(source, 1.2, false, { gpu: false });
    try {
      expect(shown.length).toBe(1);
      expect(meanDifference(shown[0], direct)).toBeLessThan(0.05);
      expect(live.isStopped()).toBe(true);
    } finally {
      prepared.dispose();
      for (const image of [source, direct, ...shown]) image.dispose();
    }
  }, 30000);

  it('on finish with the strength already shown, draws no extra pass', async () => {
    mockFiles.set(PAGE1, photographedPage());
    const shown: SkImage[] = [];
    const live = strengthPreview(PAGE1, W, (image) => image && shown.push(image));

    live.preview({ kind: 'clean', strength: 1.5 });
    while (!shown.length) await settle();
    await live.finish({ kind: 'clean', strength: 1.5 });
    await settle();

    expect(shown.length).toBe(1);
    for (const image of shown) image.dispose();
  }, 30000);

  it('on finish, shows the strength being stored last, then nothing more', async () => {
    const photo = photographedPage();
    mockFiles.set(PAGE1, photo);
    const shown: SkImage[] = [];
    const live = strengthPreview(PAGE1, W, (image) => image && shown.push(image));

    live.preview({ kind: 'clean', strength: 0 });
    await live.finish({ kind: 'gray', strength: 2 });
    live.preview({ kind: 'clean', strength: 1 });
    await settle();

    const source = decode(photo);
    const prepared = prepareClean(source);
    const direct = prepared.draw(source, 2, true, { gpu: false });
    try {
      expect(shown.length).toBe(1);
      expect(meanDifference(shown[0], direct)).toBeLessThan(0.05);
    } finally {
      prepared.dispose();
      for (const image of [source, direct, ...shown]) image.dispose();
    }
  }, 30000);

  it('reuses the screen-width source across runs on the same unchanged photo with no extra read', async () => {
    mockFiles.set(PAGE1, photographedPage());
    const bytes = jest.spyOn(File.prototype, 'bytes');
    const shown: SkImage[] = [];
    try {
      const first = strengthPreview(PAGE1, 300, (image) => image && shown.push(image));
      await first.finish({ kind: 'clean', strength: 1 });
      expect(bytes).toHaveBeenCalledTimes(1);

      const second = strengthPreview(PAGE1, 300, (image) => image && shown.push(image));
      await second.finish({ kind: 'clean', strength: 1.5 });
      expect(bytes).toHaveBeenCalledTimes(1);
      expect(shown.length).toBe(2);
      expect(shown[1].width()).toBe(300);
    } finally {
      bytes.mockRestore();
      for (const image of shown) image.dispose();
    }
  }, 30000);

  it('disposes the full-size photo once ready and keeps drawing after cache eviction', async () => {
    const photo = photographedPage();
    const otherPages = [2, 3, 4].map((n) => `file:///doc/scans/1/p${n}.jpg`);
    mockFiles.set(PAGE1, photo);
    for (const p of otherPages) mockFiles.set(p, photo);

    const makeImage = Skia.Image.MakeImageFromEncoded.bind(Skia.Image);
    let fullDispose: jest.SpyInstance | undefined;
    const decodeSpy = jest.spyOn(Skia.Image, 'MakeImageFromEncoded').mockImplementationOnce((data) => {
      const img = makeImage(data);
      if (img) fullDispose = jest.spyOn(img, 'dispose');
      return img;
    });
    const shown: SkImage[] = [];
    const live = strengthPreview(PAGE1, 300, (image) => image && shown.push(image));
    try {
      live.preview({ kind: 'clean', strength: 1 });
      while (shown.length < 1) await settle();
      expect(fullDispose).toHaveBeenCalledTimes(1);

      // Three other pages evict PAGE1 from the 3-entry analysis cache.
      expect(await cleanPages(otherPages, { kind: 'clean', strength: 1 })).toBe(0);

      await live.finish({ kind: 'gray', strength: 2 });
      expect(shown.length).toBe(2);
      expect(shown[1].width()).toBe(300);
    } finally {
      live.stop();
      fullDispose?.mockRestore();
      decodeSpy.mockRestore();
      for (const image of shown) image.dispose();
    }
  }, 30000);
});

it('reuses the cached analysis on a second filter change of the same page', async () => {
  mockFiles.set(PAGE1, photographedPage());
  const spy = jest.spyOn(cleancore, 'prepareClean');
  try {
    expect(await cleanPages([PAGE1], { kind: 'clean', strength: 1 })).toBe(0);
    expect(spy).toHaveBeenCalledTimes(1);

    expect(await cleanPages([PAGE1], { kind: 'gray', strength: 1 })).toBe(0);
    expect(spy).toHaveBeenCalledTimes(1);
  } finally {
    spy.mockRestore();
  }
}, 30000);

it('runs a fresh analysis after a page is rotated', async () => {
  mockFiles.set(PAGE1, photographedPage());
  const spy = jest.spyOn(cleancore, 'prepareClean');
  try {
    expect(await cleanPages([PAGE1], { kind: 'clean', strength: 1 })).toBe(0);
    expect(spy).toHaveBeenCalledTimes(1);

    await rotatePage(PAGE1, 1);
    expect(await cleanPages([PAGE1], { kind: 'gray', strength: 1 })).toBe(0);
    expect(spy).toHaveBeenCalledTimes(2);
  } finally {
    spy.mockRestore();
  }
}, 30000);

it('stores the same page after a strength preview as with a fresh cache', async () => {
  const PAGE2 = 'file:///doc/scans/1/p2.jpg';
  const photo = photographedPage();
  mockFiles.set(PAGE1, photo);
  mockFiles.set('file:///doc/scans/1/o1.jpg', photo);
  mockFiles.set(PAGE2, photo);
  mockFiles.set('file:///doc/scans/1/o2.jpg', photo);
  const shown: SkImage[] = [];
  try {
    const live = strengthPreview(PAGE1, 200, (image) => image && shown.push(image));
    await live.finish({ kind: 'clean', strength: 1 });

    expect(await cleanPages([PAGE1], { kind: 'clean', strength: 1 })).toBe(0);
    expect(await cleanPages([PAGE2], { kind: 'clean', strength: 1 })).toBe(0);
    expect(mockFiles.get(PAGE1)).toEqual(mockFiles.get(PAGE2));
  } finally {
    for (const image of shown) image.dispose();
  }
}, 30000);

describe('using one page\'s filter on every page', () => {
  const pages = [1, 2, 3].map((n) => `file:///doc/scans/1/p${n}.jpg`);
  const grayStrong: Filter = { kind: 'gray', strength: 2 };

  it('makes every page read and look like the edited page', async () => {
    pages.forEach((p) => mockFiles.set(p, photographedPage()));
    await cleanPages([pages[1]], grayStrong);

    const result = jest.fn();
    expect(await cleanPages(pages, pageFilter(pages[1])!, undefined, result)).toBe(0);
    expect(result.mock.calls).toEqual([
      [{ uri: pages[0], status: 'changed', written: true }],
      [{ uri: pages[1], status: 'unchanged', written: false }],
      [{ uri: pages[2], status: 'changed', written: true }],
    ]);

    for (const p of pages) {
      expect(pageFilter(p)).toEqual(grayStrong);
      const [r, g, b] = pixel(mockFiles.get(p)!, 80, 208);
      expect([r, g, b]).toEqual([r, r, r]);
    }
  }, 30000);

  it('changes the other pages and returns the count when one fails', async () => {
    mockFiles.set(pages[0], photographedPage());
    mockFiles.set(pages[1], new Uint8Array([1, 2, 3]));
    mockFiles.set(pages[2], photographedPage());

    expect(await cleanPages(pages, grayStrong)).toBe(1);

    expect([pageFilter(pages[0]), pageFilter(pages[1]), pageFilter(pages[2])]).toEqual([grayStrong, null, grayStrong]);
  }, 30000);
});

it('retries from the untouched original when recording the filter fails after the image changed', async () => {
  const photo = photographedPage();
  mockFiles.set(PAGE1, photo);
  const filter: Filter = { kind: 'clean', strength: 1 };
  const record = jest.spyOn(File.prototype, 'writeSync').mockImplementationOnce(() => { throw new Error('record write interrupted'); });
  const result = jest.fn();
  let changed: Uint8Array;
  try {
    expect(await cleanPages([PAGE1], filter, undefined, result)).toBe(1);
    expect(result).toHaveBeenCalledWith({ uri: PAGE1, status: 'failed', written: true });
    expect(pageFilter(PAGE1)).toBeNull();
    changed = mockFiles.get(PAGE1)!;
    expect(changed).not.toEqual(photo);
    expect(mockFiles.get('file:///doc/scans/1/o1.jpg')).toEqual(photo);
  } finally { record.mockRestore(); }
  expect(await cleanPages([PAGE1], filter)).toBe(0);
  expect(mockFiles.get(PAGE1)).toEqual(changed!);
  expect(mockFiles.get('file:///doc/scans/1/o1.jpg')).toEqual(photo);
  expect(pageFilter(PAGE1)).toEqual(filter);
}, 30000);

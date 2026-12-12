/**
 * @jest-environment @shopify/react-native-skia/jestEnv.js
 */
/// <reference types="jest" />
import { ImageFormat, Skia, type SkCanvas, type SkPaint } from '@shopify/react-native-skia';
import { readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { AppState } from 'react-native';

import { cropPage, findPage, isConvex, pageAspect, reviewPhoto, type Quad } from './crop';
import * as scansModule from './scans';
import * as uprightModule from './upright';

// Real Skia (CanvasKit) does the pixel work; only the files are in memory.
const mockFiles = new Map<string, Uint8Array>();

jest.mock('@shopify/react-native-skia', () =>
  jest.requireActual('@shopify/react-native-skia/lib/module/mock').Mock((globalThis as any).CanvasKit),
);

jest.mock('react-native/Libraries/AppState/AppState', () => ({
  __esModule: true,
  default: { currentState: 'active', addEventListener: jest.fn() },
}));

jest.mock('expo-file-system', () => {
  class File {
    uri: string;
    constructor(uri: string) {
      this.uri = uri;
    }
    async bytes() {
      const b = mockFiles.get(this.uri);
      if (!b) throw new Error('not found');
      return b;
    }
    async write(b: Uint8Array) {
      mockFiles.set(this.uri, b);
    }
  }
  return { File };
});

beforeEach(() => mockFiles.clear());

const docunet = process.env.DOCUNET;
(docunet ? it : it.skip)('reviews and saves each photo with one decode and the same page bytes as cropPage', async () => {
  const { readFileSync } = jest.requireActual<{ readFileSync(path: string): Uint8Array }>('fs');
  const { join } = jest.requireActual<{ join(...parts: string[]): string }>('path');
  for (const name of ['11_2.jpg', '14_1.jpg', '10_1.jpg']) {
    const uri = `file:///cache/${name}`;
    mockFiles.set(uri, new Uint8Array(readFileSync(join(docunet!, name))));
    const expected = 'file:///expected/p1.jpg';
    const actual = 'file:///actual/p1.jpg';
    await cropPage(uri, (await findPage(uri)).corners, expected);

    const decode = jest.spyOn(Skia.Image, 'MakeImageFromEncoded');
    try {
      const photo = await reviewPhoto(uri);
      try {
        await photo.crop(photo.corners, actual);
      } finally {
        photo.dispose();
      }
      expect(decode).toHaveBeenCalledTimes(1);
    } finally {
      decode.mockRestore();
    }

    expect(mockFiles.get(actual)).toEqual(mockFiles.get(expected));
    mockFiles.clear();
  }
}, 60000);

const quickScanResults = process.env.QUICK_SCAN_OUT;
(quickScanResults ? it : it.skip)('replays five and ten real pages through the Quick scan crop pipeline', async () => {
  const folders = {
    'Normal bench': process.env.BENCH,
    'SmartDoc framed': process.env.SMARTDOC_FRAMED,
    Training: process.env.TRAINING,
  };
  const rows = readFileSync(quickScanResults!, 'utf8').trim().split('\n').slice(1).map(line => {
    const [set, file, decision] = line.split('\t');
    return { set: set as keyof typeof folders, file, accepted: decision === 'accept' };
  }).filter(({ file }) => file !== 'payroll-register.jpg');
  const batch = rows.filter(row => row.set === 'Normal bench').slice(0, 10);
  expect(batch).toHaveLength(10);
  const replay = [...batch, ...rows.filter(row => row.accepted && !batch.includes(row))];
  let normalMs = 0;
  let quickMs = 0;
  for (const [i, { set, file, accepted }] of replay.entries()) {
    const uri = 'file:///camera.jpg';
    mockFiles.set(uri, readFileSync(join(folders[set]!, file)));
    const run = async (quick: boolean) => {
      const start = performance.now();
      const photo = await reviewPhoto(uri, quick);
      try {
        const dest = 'file:///crop.jpg';
        await photo.crop(photo.corners, dest);
        return { bytes: mockFiles.get(dest)!, ms: performance.now() - start, safe: !!photo.quickScanSafe };
      } finally {
        photo.dispose();
      }
    };
    const first = await run(i % 2 === 1);
    const second = await run(i % 2 === 0);
    const [normal, quick] = i % 2 === 0 ? [first, second] : [second, first];
    expect(quick.safe).toBe(accepted);
    expect(Buffer.compare(normal.bytes, quick.bytes)).toBe(0);
    if (accepted) writeFileSync(`${quickScanResults}.${file}.crop.jpg`, quick.bytes);
    normalMs += normal.ms;
    quickMs += quick.ms;
    if (i === 4 || i === 9) console.log(`${i + 1} pages: normal ${normalMs.toFixed(1)} ms, Quick scan ${quickMs.toFixed(1)} ms`);
  }
}, 60000);

const W = 900;
const H = 1200;

// A phone photo of a tilted page lying on a surface, with lines of text on it.
function photo(page: Quad, background: string): Uint8Array {
  const surface = Skia.Surface.Make(W, H)!;
  const canvas = surface.getCanvas();
  canvas.drawColor(Skia.Color(background));
  // Grain on the surface, so it is not one flat colour.
  const grain = Skia.Paint();
  grain.setColor(Skia.Color('rgba(0,0,0,0.08)'));
  for (let y = 0; y < H; y += 7) canvas.drawRect(Skia.XYWHRect(0, y, W, 2), grain);
  const path = Skia.Path.Polygon(page, true);
  const fill = Skia.Paint();
  fill.setColor(Skia.Color('rgb(238,234,222)'));
  canvas.drawPath(path, fill);
  const ink = Skia.Paint();
  ink.setColor(Skia.Color('rgb(30,30,35)'));
  canvas.save();
  canvas.clipPath(path, 1, true);
  for (let y = 250; y < 1000; y += 40) canvas.drawRect(Skia.XYWHRect(200, y, 500, 10), ink);
  canvas.restore();
  const snapshot = surface.makeImageSnapshot();
  const bytes = snapshot.encodeToBytes(ImageFormat.JPEG, 92);
  for (const o of [snapshot, surface, path, grain, fill, ink]) o.dispose();
  return bytes;
}

const tilted: Quad = [
  { x: 170, y: 140 },
  { x: 760, y: 200 },
  { x: 720, y: 1080 },
  { x: 110, y: 1010 },
];

const wholePhoto: Quad = [
  { x: 0, y: 0 },
  { x: W, y: 0 },
  { x: W, y: H },
  { x: 0, y: H },
];

// Shapes drawn on a dark desk.
function shapes(draw: (canvas: SkCanvas, paint: SkPaint) => void): Uint8Array {
  const surface = Skia.Surface.Make(W, H)!;
  const canvas = surface.getCanvas();
  canvas.drawColor(Skia.Color('rgb(60,50,40)'));
  draw(canvas, Skia.Paint());
  return surface.makeImageSnapshot().encodeToBytes(ImageFormat.JPEG, 92);
}

function pixel(bytes: Uint8Array, x: number, y: number): number[] {
  const image = Skia.Image.MakeImageFromEncoded(Skia.Data.fromBytes(bytes))!;
  return [...(image.readPixels(x, y, { width: 1, height: 1, colorType: 4, alphaType: 3 }) as Uint8Array).slice(0, 3)];
}

// Where a camera with focal length `f` px, centred on the photo, sees the corners of a page `ratio` times
// as wide as tall, tipped back `pitch` and turned `yaw` radians.
function seen(ratio: number, f: number, pitch: number, yaw: number): Quad {
  return ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([sx, sy]) => {
    const [x0, y0] = [(sx * ratio) / 2, sy / 2];
    const [x1, z1] = [x0 * Math.cos(yaw), x0 * Math.sin(yaw)];
    const [y, z] = [y0 * Math.cos(pitch) - z1 * Math.sin(pitch), y0 * Math.sin(pitch) + z1 * Math.cos(pitch) + 2];
    return { x: W / 2 + (f * x1) / z, y: H / 2 + (f * y) / z };
  }) as Quad;
}

it.each([
  ['an A4 page tipped back and turned, its sides all converging', 210 / 297, 1000, 0.6, 0.3],
  ['a landscape page tipped back, its top and bottom parallel', 297 / 210, 864, 0.55, 0],
  ['a page turned, its left and right sides parallel', 0.75, 800, 0, 0.5],
])('keeps the true shape of %s', async (_, ratio, f, pitch, yaw) => {
  const corners = seen(ratio, f, pitch, yaw);
  mockFiles.set('file:///cache/photo.jpg', photo(corners, 'rgb(92,70,52)'));

  await cropPage('file:///cache/photo.jpg', corners, 'file:///cache/page.jpg');

  const image = Skia.Image.MakeImageFromEncoded(Skia.Data.fromBytes(mockFiles.get('file:///cache/page.jpg')!))!;
  expect(Math.abs(image.width() / image.height() / ratio - 1)).toBeLessThan(0.02);
  image.dispose();
}, 30000);

it('keeps an A4 shape when 2 px of corner noise reads a much shorter focal length than the camera has', () => {
  // Tipped back, the page's top and bottom stay parallel; the noise tilts them just past 1%.
  const shift = [-2, 2, -2, 2];
  const corners = seen(210 / 297, 0.72 * H, 0.4, 0).map((p, i) => ({ x: p.x + shift[i], y: p.y - shift[(i + 1) % 4] })) as Quad;

  // Read unclamped, the focal length is under 0.4 of the camera's and the page 7% too wide.
  expect(Math.abs(pageAspect(corners, W, H) / (210 / 297) - 1)).toBeLessThan(0.02);
});

it('keeps the photo file itself when the corners are the whole photo', async () => {
  const bytes = photo(tilted, 'rgb(92,70,52)');
  mockFiles.set('file:///cache/photo.jpg', bytes);

  await cropPage('file:///cache/photo.jpg', wholePhoto, 'file:///cache/page.jpg');

  expect(mockFiles.get('file:///cache/page.jpg')).toEqual(bytes);
}, 30000);

it('redraws a whole photo that carries EXIF, as a PDF would show its pixels sideways', async () => {
  const plain = photo(tilted, 'rgb(92,70,52)');
  // An EXIF block saying the pixels are turned a quarter (orientation 6).
  const tiff = [0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0, 0, 0];
  const app1 = [0xff, 0xe1, 0, 2 + 6 + tiff.length, ...[...'Exif'].map((c) => c.charCodeAt(0)), 0, 0, ...tiff];
  const tagged = new Uint8Array([...plain.subarray(0, 2), ...app1, ...plain.subarray(2)]);
  mockFiles.set('file:///cache/photo.jpg', tagged);
  const source = Skia.Image.MakeImageFromEncoded(Skia.Data.fromBytes(tagged))!;

  const [w, h] = [source.width(), source.height()];
  await cropPage('file:///cache/photo.jpg', [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }], 'file:///cache/page.jpg');

  const page = mockFiles.get('file:///cache/page.jpg')!;
  expect(page).not.toEqual(tagged);
  const image = Skia.Image.MakeImageFromEncoded(Skia.Data.fromBytes(page))!;
  expect([image.width(), image.height()]).toEqual([w, h]);
}, 30000);

it('straightens the page inside the corners into an upright page', async () => {
  // A red mark by the page's top-left corner and a blue one by its bottom-right.
  const surface = Skia.Surface.Make(W, H)!;
  const canvas = surface.getCanvas();
  canvas.drawColor(Skia.Color('rgb(92,70,52)'));
  const paint = Skia.Paint();
  paint.setColor(Skia.Color('white'));
  canvas.drawPath(Skia.Path.Polygon(tilted, true), paint);
  paint.setColor(Skia.Color('red'));
  canvas.drawCircle(220, 200, 25, paint);
  paint.setColor(Skia.Color('blue'));
  canvas.drawCircle(680, 1020, 25, paint);
  mockFiles.set('file:///cache/photo.jpg', surface.makeImageSnapshot().encodeToBytes(ImageFormat.JPEG, 95));

  await cropPage('file:///cache/photo.jpg', tilted, 'file:///cache/page.jpg');

  const page = mockFiles.get('file:///cache/page.jpg')!;
  const image = Skia.Image.MakeImageFromEncoded(Skia.Data.fromBytes(page))!;
  const [r1, g1, b1] = pixel(page, 50, 60);
  expect(r1).toBeGreaterThan(200);
  expect(g1 + b1).toBeLessThan(120);
  const [r2, , b2] = pixel(page, image.width() - 50, image.height() - 60);
  expect(b2).toBeGreaterThan(200);
  expect(r2).toBeLessThan(60);
  // The desk is cut away: the very corners are page white.
  for (const [x, y] of [[3, 3], [image.width() - 4, 3], [3, image.height() - 4], [image.width() - 4, image.height() - 4]]) {
    expect(Math.min(...pixel(page, x, y))).toBeGreaterThan(200);
  }
}, 30000);

it('trims a thin line of desk and keeps the nearby rule and flush printed footer', async () => {
  const corners: Quad = [
    { x: 100, y: 100 }, { x: 800, y: 100 }, { x: 800, y: 1100 }, { x: 100, y: 1100 },
  ];
  mockFiles.set('file:///cache/photo.jpg', shapes((canvas, paint) => {
    paint.setColor(Skia.Color('white'));
    canvas.drawRect(Skia.XYWHRect(103, 100, 697, 1000), paint);
    paint.setColor(Skia.Color('black'));
    canvas.drawRect(Skia.XYWHRect(109, 250, 3, 700), paint);
    canvas.drawRect(Skia.XYWHRect(103, 1060, 697, 40), paint);
    paint.setColor(Skia.Color('white'));
    canvas.drawRect(Skia.XYWHRect(400, 1097, 40, 2), paint);
  }));

  await cropPage('file:///cache/photo.jpg', corners, 'file:///cache/page.jpg');

  const page = mockFiles.get('file:///cache/page.jpg')!;
  expect(Math.min(...pixel(page, 0, 500))).toBeGreaterThan(235);
  expect(Math.min(...pixel(page, 6, 500))).toBeLessThan(60);
  const image = Skia.Image.MakeImageFromEncoded(Skia.Data.fromBytes(page))!;
  const bottom = image.height() - 1;
  expect(Math.min(...pixel(page, 315, bottom - 2))).toBeGreaterThan(235);
  image.dispose();
}, 30000);

it('trims a thin line of desk along the right and bottom edges', async () => {
  const corners: Quad = [
    { x: 100, y: 100 }, { x: 800, y: 100 }, { x: 800, y: 1100 }, { x: 100, y: 1100 },
  ];
  mockFiles.set('file:///cache/photo.jpg', shapes((canvas, paint) => {
    paint.setColor(Skia.Color('white'));
    canvas.drawRect(Skia.XYWHRect(100, 100, 697, 997), paint);
  }));

  await cropPage('file:///cache/photo.jpg', corners, 'file:///cache/page.jpg');

  const page = mockFiles.get('file:///cache/page.jpg')!;
  const image = Skia.Image.MakeImageFromEncoded(Skia.Data.fromBytes(page))!;
  expect(Math.min(...pixel(page, image.width() - 1, 500))).toBeGreaterThan(235);
  expect(Math.min(...pixel(page, 350, image.height() - 1))).toBeGreaterThan(235);
  image.dispose();
}, 30000);

it('trims a wider strip of desk along a whole side', async () => {
  const corners: Quad = [
    { x: 100, y: 100 }, { x: 800, y: 100 }, { x: 800, y: 1100 }, { x: 100, y: 1100 },
  ];
  mockFiles.set('file:///cache/photo.jpg', shapes((canvas, paint) => {
    paint.setColor(Skia.Color('white'));
    canvas.drawRect(Skia.XYWHRect(118, 100, 682, 1000), paint);
  }));

  await cropPage('file:///cache/photo.jpg', corners, 'file:///cache/page.jpg');

  const page = mockFiles.get('file:///cache/page.jpg')!;
  const image = Skia.Image.MakeImageFromEncoded(Skia.Data.fromBytes(page))!;
  expect(Math.min(...pixel(page, 0, 500))).toBeGreaterThan(235);
  expect(image.width()).toBeLessThanOrEqual(685);
  image.dispose();
}, 30000);

it('keeps the first letter where a wedge of desk narrows along the page edge', async () => {
  const corners: Quad = [
    { x: 100, y: 100 }, { x: 800, y: 100 }, { x: 800, y: 1100 }, { x: 100, y: 1100 },
  ];
  mockFiles.set('file:///cache/photo.jpg', shapes((canvas, paint) => {
    const paper = Skia.Path.Polygon([
      { x: 106, y: 100 }, corners[1], corners[2], { x: 122, y: 1100 },
    ], true);
    paint.setColor(Skia.Color('white'));
    canvas.drawPath(paper, paint);
    paper.dispose();
    paint.setColor(Skia.Color('black'));
    canvas.drawRect(Skia.XYWHRect(111, 220, 4, 16), paint);
    canvas.drawRect(Skia.XYWHRect(111, 232, 8, 4), paint);
    canvas.drawRect(Skia.XYWHRect(145, 232, 400, 4), paint);
  }));

  await cropPage('file:///cache/photo.jpg', corners, 'file:///cache/page.jpg');

  const page = mockFiles.get('file:///cache/page.jpg')!;
  expect(Math.min(...pixel(page, 5, 125))).toBeLessThan(60);
  expect(Math.min(...pixel(page, 1, 125))).toBeGreaterThan(200);
}, 30000);

it('trims a thin strip of desk along half of one side without cutting past 8 px', async () => {
  const corners: Quad = [
    { x: 100, y: 100 }, { x: 800, y: 100 }, { x: 800, y: 1100 }, { x: 100, y: 1100 },
  ];
  mockFiles.set('file:///cache/photo.jpg', shapes((canvas, paint) => {
    paint.setColor(Skia.Color('white'));
    canvas.drawRect(Skia.XYWHRect(103, 100, 697, 500), paint);
    canvas.drawRect(Skia.XYWHRect(100, 600, 700, 500), paint);
  }));

  await cropPage('file:///cache/photo.jpg', corners, 'file:///cache/page.jpg');

  const page = mockFiles.get('file:///cache/page.jpg')!;
  const image = Skia.Image.MakeImageFromEncoded(Skia.Data.fromBytes(page))!;
  expect(Math.min(...pixel(page, 0, 250))).toBeGreaterThan(235);
  expect(image.width()).toBeGreaterThanOrEqual(692);
  image.dispose();
}, 30000);

it('rejects a photo it cannot read', async () => {
  mockFiles.set('file:///cache/photo.jpg', new Uint8Array([1, 2, 3]));

  await expect(findPage('file:///cache/photo.jpg')).rejects.toThrow();
});

it('tells a page outline from corners dragged past each other', () => {
  expect(isConvex(tilted)).toBe(true);
  expect(isConvex([tilted[1], tilted[0], tilted[2], tilted[3]])).toBe(false);
  expect(isConvex([tilted[0], tilted[1], { x: 300, y: 300 }, tilted[3]])).toBe(false);
});

const LINE = 'Thank you for your letter. It came on the third, with the copies of the lease.';

// A letter photographed `turns` quarter turns clockwise, on a desk `margin` px wide all round.
function letter(turns: number, margin: number): Uint8Array {
  const CanvasKit = (globalThis as any).CanvasKit;
  const [w, h] = turns % 2 ? [1600, 1200] : [1200, 1600];
  const surface = CanvasKit.MakeSurface(w + 2 * margin, h + 2 * margin);
  const canvas = surface.getCanvas();
  canvas.clear(CanvasKit.Color(60, 40, 30));
  canvas.translate(margin + w / 2, margin + h / 2);
  canvas.rotate(turns * 90, 0, 0);
  canvas.translate(-600, -800);
  const paper = new CanvasKit.Paint();
  paper.setColor(CanvasKit.Color(236, 230, 214));
  canvas.drawRect(CanvasKit.XYWHRect(0, 0, 1200, 1600), paper);
  const ink = new CanvasKit.Paint();
  ink.setColor(CanvasKit.Color(30, 30, 40));
  ink.setAntiAlias(true);
  // The wrapped Skia API has no font in Jest, but CanvasKit's own default typeface draws real text.
  const font = new CanvasKit.Font(CanvasKit.Typeface.GetDefault(), 22);
  for (let i = 0; i < 30; i++) canvas.drawText(LINE, 110, 160 + i * 36, ink, font);
  return surface.makeImageSnapshot().encodeToBytes(CanvasKit.ImageFormat.JPEG, 92);
}

/** Mean brightness difference per pixel between two JPEGs of the same size. */
function difference(a: Uint8Array, b: Uint8Array): number {
  const [ia, ib] = [a, b].map((bytes) => Skia.Image.MakeImageFromEncoded(Skia.Data.fromBytes(bytes))!);
  const [width, height] = [ia.width(), ia.height()];
  expect([ib.width(), ib.height()]).toEqual([width, height]);
  const [pa, pb] = [ia, ib].map((i) => i.readPixels(0, 0, { width, height, colorType: 4, alphaType: 3 }) as Uint8Array);
  let sum = 0;
  for (let i = 0; i < pa.length; i += 4) sum += Math.abs(pa[i] + pa[i + 1] + pa[i + 2] - pb[i] - pb[i + 1] - pb[i + 2]) / 3;
  return sum / (width * height);
}

async function encodesOf(run: () => Promise<void>): Promise<number> {
  let proto = Object.getPrototypeOf(Skia.Surface.Make(1, 1)!.makeImageSnapshot());
  while (!Object.prototype.hasOwnProperty.call(proto, 'encodeToBytes')) proto = Object.getPrototypeOf(proto);
  const spy = jest.spyOn(proto, 'encodeToBytes');
  try {
    await run();
    return spy.mock.calls.length;
  } finally {
    spy.mockRestore();
  }
}

const inset = (margin: number, w: number, h: number): Quad => [
  { x: margin, y: margin },
  { x: w - margin, y: margin },
  { x: w - margin, y: h - margin },
  { x: margin, y: h - margin },
];

it('stands a sideways page upright as it crops it, in one JPEG encode', async () => {
  mockFiles.set('file:///cache/upright.jpg', letter(0, 40));
  await cropPage('file:///cache/upright.jpg', inset(40, 1280, 1680), 'file:///cache/expected.jpg');
  mockFiles.set('file:///cache/photo.jpg', letter(1, 40));

  const encodes = await encodesOf(() => cropPage('file:///cache/photo.jpg', inset(40, 1680, 1280), 'file:///cache/page.jpg'));

  expect(encodes).toBe(1);
  expect(difference(mockFiles.get('file:///cache/page.jpg')!, mockFiles.get('file:///cache/expected.jpg')!)).toBeLessThan(3);
}, 60000);

it('stands a sideways whole photo upright in one JPEG encode', async () => {
  mockFiles.set('file:///cache/photo.jpg', letter(3, 0));

  const encodes = await encodesOf(() => cropPage('file:///cache/photo.jpg', inset(0, 1600, 1200), 'file:///cache/page.jpg'));

  expect(encodes).toBe(1);
  expect(difference(mockFiles.get('file:///cache/page.jpg')!, letter(0, 0))).toBeLessThan(3);
}, 60000);

it('keeps a page unturned when its text cannot be read', async () => {
  mockFiles.set('file:///cache/photo.jpg', letter(1, 40));
  const read = jest.spyOn(uprightModule, 'readUpright').mockImplementation(() => {
    throw new Error('unreadable page');
  });
  try {
    await cropPage('file:///cache/photo.jpg', inset(40, 1680, 1280), 'file:///cache/page.jpg');
  } finally {
    read.mockRestore();
  }

  const page = Skia.Image.MakeImageFromEncoded(Skia.Data.fromBytes(mockFiles.get('file:///cache/page.jpg')!))!;
  expect([page.width(), page.height()]).toEqual([1600, 1200]);
}, 60000);

it('frees the photo once, before reading the cropped page', async () => {
  mockFiles.set('file:///cache/photo.jpg', letter(1, 40));
  const realDecode = scansModule.decodePage;
  let photoFreed: jest.SpyInstance | undefined;
  const decode = jest.spyOn(scansModule, 'decodePage').mockImplementation((bytes) => {
    const image = realDecode(bytes);
    photoFreed = jest.spyOn(image, 'dispose');
    return image;
  });
  const realRead = uprightModule.readUpright;
  let freedBeforeRead = false;
  const read = jest.spyOn(uprightModule, 'readUpright').mockImplementation((page) => {
    freedBeforeRead = photoFreed!.mock.calls.length > 0;
    return realRead(page);
  });
  try {
    await cropPage('file:///cache/photo.jpg', inset(40, 1680, 1280), 'file:///cache/page.jpg');
  } finally {
    decode.mockRestore();
    read.mockRestore();
  }

  expect(freedBeforeRead).toBe(true);
  expect(photoFreed!.mock.calls.length).toBe(1);
}, 60000);

it('tries an offscreen GPU surface and falls back to raster when MakeOffscreen returns null or throws', async () => {
  mockFiles.set('file:///cache/photo.jpg', photo(tilted, 'rgb(92,70,52)'));
  await cropPage('file:///cache/photo.jpg', tilted, 'file:///cache/expected.jpg');
  const offscreen = jest.spyOn(Skia.Surface, 'MakeOffscreen')
    .mockReturnValueOnce(null)
    .mockImplementationOnce(() => {
      throw new Error('no gpu');
    });
  try {
    await cropPage('file:///cache/photo.jpg', tilted, 'file:///cache/null.jpg');
    await cropPage('file:///cache/photo.jpg', tilted, 'file:///cache/throw.jpg');
    expect(offscreen).toHaveBeenCalledTimes(2);
  } finally {
    offscreen.mockRestore();
  }

  expect(mockFiles.get('file:///cache/null.jpg')).toEqual(mockFiles.get('file:///cache/expected.jpg'));
  expect(mockFiles.get('file:///cache/throw.jpg')).toEqual(mockFiles.get('file:///cache/expected.jpg'));
}, 30000);

it('uses raster when the app is in the background or backgrounds during the GPU draw', async () => {
  mockFiles.set('file:///cache/photo.jpg', photo(tilted, 'rgb(92,70,52)'));
  const [[, onChange]] = jest.mocked(AppState.addEventListener).mock.calls;
  const realOffscreen = Skia.Surface.MakeOffscreen;
  const offscreen = jest.spyOn(Skia.Surface, 'MakeOffscreen');
  const make = jest.spyOn(Skia.Surface, 'Make');
  try {
    await cropPage('file:///cache/photo.jpg', tilted, 'file:///cache/expected.jpg');
    const normalMakes = make.mock.calls.length;

    offscreen.mockClear();
    AppState.currentState = 'background';
    await cropPage('file:///cache/photo.jpg', tilted, 'file:///cache/bg.jpg');
    expect(offscreen).not.toHaveBeenCalled();
    expect(mockFiles.get('file:///cache/bg.jpg')).toEqual(mockFiles.get('file:///cache/expected.jpg'));

    AppState.currentState = 'active';
    make.mockClear();
    offscreen.mockImplementationOnce((w, h) => {
      setTimeout(() => {
        AppState.currentState = 'background';
        onChange('background');
      }, 0);
      return realOffscreen.call(Skia.Surface, w, h);
    });
    await cropPage('file:///cache/photo.jpg', tilted, 'file:///cache/interrupted.jpg');
    expect(offscreen).toHaveBeenCalledTimes(1);
    expect(make).toHaveBeenCalledTimes(normalMakes + 1);
    expect(mockFiles.get('file:///cache/interrupted.jpg')).toEqual(mockFiles.get('file:///cache/expected.jpg'));
  } finally {
    offscreen.mockRestore();
    make.mockRestore();
    AppState.currentState = 'active';
  }
}, 30000);

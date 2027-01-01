/**
 * @jest-environment @shopify/react-native-skia/jestEnv.js
 */
/// <reference types="jest" />
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';

import { MipmapMode, Skia, type SkImage } from '@shopify/react-native-skia';

import { shrunkCopy } from '../../clean';
import { cropPage, type Quad } from '../../crop';
import { findPageCore } from '../../cropcore';
import { decodePage } from '../../scans';
import { difference, ENGINE, engineCrop, engineShrink, pixelsOf } from './engine';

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
      return mockFiles.get(this.uri);
    }
    async write(bytes: Uint8Array) {
      mockFiles.set(this.uri, bytes);
    }
  }
  return { File };
});

const W = 1500;
const H = 2000;
const LINE = 'Thank you for your letter. It came on the third, with the copies of the lease.';

/** Draws a 1200x1600 letter onto `corners` of a desk. */
function photo(corners: Quad, width = W, height = H): Uint8Array {
  const CanvasKit = (globalThis as any).CanvasKit;
  const surface = CanvasKit.MakeSurface(width, height);
  const canvas = surface.getCanvas();
  canvas.clear(CanvasKit.Color(60, 40, 30));
  const from = [0, 0, 1200, 0, 1200, 1600, 0, 1600];
  const to = corners.flatMap(({ x, y }) => [x, y]);
  canvas.concat(perspective(from, to));
  const paint = new CanvasKit.Paint();
  paint.setAntiAlias(true);
  paint.setColor(CanvasKit.Color(236, 230, 214));
  canvas.drawRect(CanvasKit.XYWHRect(0, 0, 1200, 1600), paint);
  paint.setColor(CanvasKit.Color(30, 30, 40));
  const font = new CanvasKit.Font(CanvasKit.Typeface.GetDefault(), 22);
  for (let i = 0; i < 36; i++) canvas.drawText(LINE, 110, 130 + i * 38, paint, font);
  paint.setColor(CanvasKit.Color(190, 30, 50));
  canvas.drawCircle(1000, 1500, 60, paint);
  const snapshot = surface.makeImageSnapshot();
  const bytes = snapshot.encodeToBytes(CanvasKit.ImageFormat.PNG, 100);
  surface.delete();
  return bytes;
}

/** Maps the rectangle `from` onto the quad `to` with the projection of Heckbert's thesis. */
function perspective(from: number[], to: number[]): number[] {
  const [w, h] = [from[2], from[5]];
  const [x0, y0, x1, y1, x2, y2, x3, y3] = to;
  const [ax, ay, bx, by] = [x1 - x2, y1 - y2, x3 - x2, y3 - y2];
  const [sx, sy] = [x0 - x1 + x2 - x3, y0 - y1 + y2 - y3];
  const area = ax * by - bx * ay;
  const g = (sx * by - bx * sy) / area;
  const k = (ax * sy - sx * ay) / area;
  return [(x1 - x0 + g * x1) / w, (x3 - x0 + k * x3) / h, x0, (y1 - y0 + g * y1) / w, (y3 - y0 + k * y3) / h, y0, g / w, k / h, 1];
}

/** The app's page just before its JPEG encode. */
async function appCrop(bytes: Uint8Array, corners: Quad) {
  mockFiles.set('photo', bytes);
  let owner = Object.getPrototypeOf(Skia.Surface.Make(1, 1)!.makeImageSnapshot());
  while (!Object.prototype.hasOwnProperty.call(owner, 'encodeToBytes')) owner = Object.getPrototypeOf(owner);
  let page: ReturnType<typeof pixelsOf> | undefined;
  const encode = jest.spyOn(owner, 'encodeToBytes').mockImplementation(function (this: unknown) {
    page = pixelsOf(this as SkImage);
    return new Uint8Array([1]);
  });
  try {
    await cropPage('photo', corners, 'page');
  } finally {
    encode.mockRestore();
  }
  if (!page) throw new Error('the app copied the photo instead of drawing a page');
  return page;
}

const describeGap = (name: string, { mean, largest, shareOver3 }: ReturnType<typeof difference>) =>
  process.stdout.write(`${name}: mean ${mean.toFixed(4)}, largest ${largest}, over 3 levels ${(100 * shareOver3).toFixed(3)}%\n`);

const quad = (...at: number[]) => [0, 2, 4, 6].map((i) => ({ x: at[i], y: at[i + 1] })) as Quad;

(ENGINE ? describe : describe.skip)('straightening matches the app', () => {
  it.each([
    ['tilted', quad(210, 160, 1330, 260, 1240, 1840, 130, 1730), 0],
    ['tipped back', quad(330, 300, 1170, 320, 1440, 1850, 60, 1800), 0],
    ['loose corners that leave desk to trim', quad(150, 200, 1350, 200, 1350, 1800, 150, 1800), 6],
    ['corners past the photo', quad(-60, -40, 1480, 30, 1530, 2050, 20, 1960), 0],
  ])('%s', async (name, corners, slack) => {
    const bytes = photo(corners);
    const image = decodePage(bytes);
    const [tl, tr, br, bl] = corners;
    const marked: Quad = [{ x: tl.x - slack, y: tl.y }, tr, br, { x: bl.x - slack, y: bl.y }];
    const expected = await appCrop(bytes, marked);
    const { turns, page } = engineCrop(image, marked);
    expect(turns).toBe(0);
    const gap = difference(page, expected);
    describeGap(name, gap);
    expect(gap.mean).toBeLessThan(1);
    expect(gap.shareOver3).toBeLessThan(0.005);
  }, 60000);
});

(ENGINE ? describe : describe.skip)('small copies match the app', () => {
  const image = () => decodePage(photo(quad(210, 160, 1330, 260, 1240, 1840, 130, 1730), 1501, 2001));

  it.each([
    ['linear', 1100, 1466],
    ['linear', 420, 560],
    ['linear', 97, 129],
    ['none', 1000, 1333],
    ['none', 700, 933],
    ['nearest', 480, 640],
    ['nearest', 300, 400],
  ] as const)('%s to %i x %i', (mode, width, height) => {
    const source = image();
    const mipmap = { linear: MipmapMode.Linear, none: MipmapMode.None, nearest: MipmapMode.Nearest }[mode];
    const expected = pixelsOf(shrunkCopy(source, width, height, mipmap));
    const small = mode === 'linear' ? engineShrink(source, width, height) : engineShrink(source, width, height, mode);
    const gap = difference(small, expected);
    describeGap(`${mode} ${width}x${height}`, gap);
    expect(gap.mean).toBeLessThan(1);
    expect(gap.shareOver3).toBeLessThan(0.005);
  }, 60000);
});

const folder = process.env.PHOTOS;
(ENGINE && folder ? it : it.skip)('straightens real photos as the app does', async () => {
  const different: string[] = [];
  let compared = 0;
  for (const name of readdirSync(folder!).filter((file) => /\.(jpe?g|png)$/i.test(file)).sort()) {
    const bytes = new Uint8Array(readFileSync(join(folder!, name)));
    const image = decodePage(bytes);
    const { corners } = findPageCore(image);
    if (corners[0].x === 0 && corners[0].y === 0 && corners[2].x === image.width() && corners[2].y === image.height()) {
      process.stdout.write(`${name}: no page found\n`);
    } else {
      compared++;
      try {
        const { turns, page } = engineCrop(image, corners);
        const gap = difference(page, await appCrop(bytes, corners));
        describeGap(`${name} (${turns} turns)`, gap);
        if (gap.mean >= 1 || gap.shareOver3 >= 0.005) different.push(`${name}: mean ${gap.mean}, over 3 levels ${gap.shareOver3}`);
      } catch (error) {
        different.push(`${name}: ${String(error)}`);
      }
    }
    image.dispose();
  }
  expect(different).toEqual([]);
  expect(compared).toBeGreaterThan(0);
}, 3600000);

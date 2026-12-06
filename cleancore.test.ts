/** @jest-environment @shopify/react-native-skia/jestEnv.js */
/// <reference types="jest" />
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'fs';
import { join } from 'path';
import type { CanvasKit } from 'canvaskit-wasm';
import { AlphaType, ColorType, ImageFormat, Skia, type SkImage } from '@shopify/react-native-skia';

import { prepareClean } from './cleancore';

jest.mock('@shopify/react-native-skia', () =>
  jest.requireActual('@shopify/react-native-skia/lib/module/mock').Mock((globalThis as { CanvasKit?: unknown }).CanvasKit),
);

function shadowedPage(width: number, height: number): SkImage {
  const surface = Skia.Surface.Make(width, height)!;
  const canvas = surface.getCanvas();
  const paint = Skia.Paint();
  try {
    canvas.clear(Skia.Color('rgb(242,235,222)'));
    paint.setColor(Skia.Color('rgb(52,50,47)'));
    for (const x of [0.1, 0.7]) {
      const left = width * x;
      const top = height * 0.35;
      const stroke = width / 300;
      canvas.drawRect(Skia.XYWHRect(left, top, stroke, 6 * stroke), paint);
      canvas.drawRect(Skia.XYWHRect(left + 4 * stroke, top, stroke, 6 * stroke), paint);
      canvas.drawRect(Skia.XYWHRect(left, top + 2.5 * stroke, 5 * stroke, stroke), paint);
    }

    paint.setColor(Skia.Color('rgb(65,150,190)'));
    canvas.drawRect(Skia.XYWHRect(width * 0.48, height * 0.62, width * 0.04, height * 0.04), paint);
    const shadow = Skia.Path.MakeFromSVGString(`M ${width * 0.98} 0 H ${width} V ${height} H 0 V ${height * 0.96} Z`)!;
    paint.setColor(Skia.Color('rgba(0,0,0,0.47)'));
    canvas.drawPath(shadow, paint);
    shadow.dispose();
    return surface.makeImageSnapshot();
  } finally {
    paint.dispose();
    surface.dispose();
  }
}

function pixel(image: SkImage, x: number, y: number): Uint8Array {
  return image.readPixels(Math.floor(x), Math.floor(y), {
    width: 1, height: 1, colorType: ColorType.RGBA_8888, alphaType: AlphaType.Unpremul,
  }) as Uint8Array;
}

function luma(r: number, g: number, b: number): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

it('keeps Clean from leaving blocks on an even blue background around a picture', () => {
  const surface = Skia.Surface.Make(360, 360)!;
  const canvas = surface.getCanvas();
  const paint = Skia.Paint();
  canvas.clear(Skia.Color('rgb(135,183,207)'));
  paint.setColor(Skia.Color('rgb(245,231,218)'));
  for (let y = 90; y <= 180; y += 10) {
    for (let x = 90; x <= 250; x += 10) {
      canvas.drawCircle(x, y, 4, paint);
    }
  }
  paint.setColor(Skia.Color('rgb(55,48,45)'));
  const font = Skia.Font(undefined, 24);
  canvas.drawText('Book cover', 112, 240, paint, font);
  const photo = surface.makeImageSnapshot();
  const prepared = prepareClean(photo);
  const output = prepared.draw(photo, 1, false, { gpu: false });
  try {
    const far = pixel(output, 180, 285);
    const near = pixel(output, 185, 135);
    expect(Math.max(...[0, 1, 2].map(c => Math.abs(far[c] - near[c])))).toBeLessThan(10);
    expect(far[2] - far[0]).toBeGreaterThan(25);
  } finally {
    output.dispose();
    prepared.dispose();
    photo.dispose();
    font.dispose();
    paint.dispose();
    surface.dispose();
  }
});

it('does not mistake warm lighting on white paper for coloured paper', () => {
  const surface = Skia.Surface.Make(360, 480)!;
  const canvas = surface.getCanvas();
  const paint = Skia.Paint();
  const font = Skia.Font(undefined, 24);
  canvas.clear(Skia.Color('rgb(236,200,160)'));
  paint.setColor(Skia.Color('rgb(55,48,39)'));
  canvas.drawText('Payment received', 50, 220, paint, font);
  const photo = surface.makeImageSnapshot();
  const prepared = prepareClean(photo);
  const output = prepared.draw(photo, 1, false, { gpu: false });
  try {
    const [red, green, blue] = pixel(output, 180, 160);
    expect(Math.min(red, green, blue)).toBeGreaterThan(240);
    expect(Math.max(red, green, blue) - Math.min(red, green, blue)).toBeLessThan(5);
  } finally {
    output.dispose();
    prepared.dispose();
    photo.dispose();
    font.dispose();
    paint.dispose();
    surface.dispose();
  }
});

function backgroundSteps(photo: SkImage, output: SkImage): number {
  const width = photo.width();
  const height = photo.height();
  const info = { width, height, colorType: ColorType.RGBA_8888, alphaType: AlphaType.Unpremul };
  const source = photo.readPixels(0, 0, info) as Uint8Array;
  const filtered = output.readPixels(0, 0, info) as Uint8Array;
  const tileSize = Math.max(1, Math.round(Math.max(width, height) / 72));
  // The margins can include the desk and the page edge.
  const left = Math.round(width * 0.15);
  const top = Math.round(height * 0.15);
  const columns = Math.floor((width - 2 * left) / tileSize);
  const rows = Math.floor((height - 2 * top) / tileSize);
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
      for (let y = top + row * tileSize; y < top + (row + 1) * tileSize; y += 2) {
        for (let x = left + col * tileSize; x < left + (col + 1) * tileSize; x += 2) {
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
      if (distance(high, low) > 24 || Math.max(...high) < 110) {
        tiles.push(null);
        continue;
      }
      const tile = { before: before.map(v => v / count), after: after.map(v => v / count) };
      const index = tiles.length;
      for (const neighbor of [col && tiles[index - 1], row && tiles[index - columns]]) {
        if (neighbor && distance(tile.before, neighbor.before) < 8 && distance(tile.after, neighbor.after) > 35) steps++;
      }
      tiles.push(tile);
    }
  }
  return steps;
}

const colour = process.env.COLOUR;
const colourPhotos = colour ? readdirSync(colour).filter(name => /\.jpe?g$/i.test(name)).sort() : [];
(colour ? it.each : it.skip.each)(colourPhotos.length ? colourPhotos : ['no JPEGs'])(
  'keeps the background even under Clean and Grayscale on colour photo %s',
  name => {
    const data = Skia.Data.fromBytes(readFileSync(join(colour!, name)));
    const photo = Skia.Image.MakeImageFromEncoded(data)!;
    data.dispose();
    const prepared = prepareClean(photo);
    try {
      const steps = ['clean', 'grayscale'].map(filter => {
        const output = prepared.draw(photo, 1, filter === 'grayscale', { gpu: false });
        try {
          const out = process.env.COLOUR_OUT;
          if (out) {
            mkdirSync(out, { recursive: true });
            writeFileSync(join(out, `${filter}-${name}`), output.encodeToBytes(ImageFormat.JPEG, 95));
          }
          return { filter, jumps: backgroundSteps(photo, output) };
        } finally {
          output.dispose();
        }
      });
      // A mosaic creates repeated jumps across flat patches.
      expect(steps.filter(({ jumps }) => jumps >= 8)).toEqual([]);
    } finally {
      prepared.dispose();
      photo.dispose();
    }
  }, 15_000,
);

it('whitens tinted paper across a diagonal shadow and keeps the text dark', () => {
  const width = 3024;
  const height = 4032;
  const photo = shadowedPage(width, height);
  const prepared = prepareClean(photo);
  const output = prepared.draw(photo, 1, false);
  try {
    expect([output.width(), output.height()]).toEqual([width, height]);

    for (const x of [0.1, 0.7]) {
      expect([...pixel(output, width * x, height * 0.25)]).toEqual([255, 255, 255, 255]);
      const [inkR, inkG, inkB] = pixel(output, width * (x + 1 / 600), height * 0.35 + width / 150);
      expect(luma(inkR, inkG, inkB)).toBeLessThan(90);
    }

    expect([...pixel(output, width * 0.696, height * 0.3)]).toEqual([255, 255, 255, 255]);
    const patch = pixel(photo, width / 2, height * 0.64);
    expect(pixel(output, width / 2, height * 0.64)).toEqual(patch);
  } finally {
    output.dispose();
    prepared.dispose();
    photo.dispose();
  }
});

it('whitens the desk even where it touches a printed band', () => {
  const surface = Skia.Surface.Make(600, 800)!;
  const paint = Skia.Paint();
  const canvas = surface.getCanvas();
  canvas.clear(Skia.Color('rgb(54,49,47)'));
  paint.setColor(Skia.Color('rgb(213,205,200)'));
  canvas.drawRect(Skia.XYWHRect(40, 45, 520, 710), paint);
  paint.setColor(Skia.Color('rgb(77,73,71)'));
  canvas.drawRect(Skia.XYWHRect(180, 240, 100, 4), paint);
  paint.setColor(Skia.Color('rgb(170,62,39)'));
  canvas.drawRect(Skia.XYWHRect(40, 685, 520, 70), paint);
  const photo = surface.makeImageSnapshot();
  const prepared = prepareClean(photo);
  const output = prepared.draw(photo, 1, false);
  try {
    expect([...pixel(output, 28, 250)]).toEqual([255, 255, 255, 255]);
    expect([...pixel(output, 300, 765)]).toEqual([255, 255, 255, 255]);
    expect([...pixel(output, 300, 720)]).toEqual([170, 62, 39, 255]);
    expect([...pixel(output, 70, 250)]).toEqual([255, 255, 255, 255]);
    expect(pixel(output, 210, 241)[0]).toBeLessThan(70);
  } finally {
    output.dispose();
    prepared.dispose();
    photo.dispose();
    paint.dispose();
    surface.dispose();
  }
});

it('keeps Clean Normal from whitening pale grey print into the paper', () => {
  const kit = (globalThis as unknown as { CanvasKit: CanvasKit }).CanvasKit;
  const surface = kit.MakeSurface(600, 800)!;
  const canvas = surface.getCanvas();
  const paint = new kit.Paint();
  const typeface = kit.Typeface.GetDefault();
  const font = new kit.Font(typeface, 28);
  canvas.clear(kit.Color(225, 225, 225));
  paint.setAntiAlias(true);
  paint.setColor(kit.Color(150, 150, 150));
  canvas.drawText('Payment due within 30 days', 60, 240, paint, font);
  paint.setColor(kit.Color(170, 170, 170));
  canvas.drawText('Payment due within 30 days', 60, 280, paint, font);
  const snapshot = surface.makeImageSnapshot();
  const data = Skia.Data.fromBytes(snapshot.encodeToBytes(kit.ImageFormat.PNG)!);
  const photo = Skia.Image.MakeImageFromEncoded(data)!;
  data.dispose();
  snapshot.delete();
  font.delete();
  typeface?.delete();
  paint.delete();
  surface.delete();
  const prepared = prepareClean(photo);
  const output = prepared.draw(photo, 1, false);
  try {
    const area = { width: 480, height: 80, colorType: ColorType.RGBA_8888, alphaType: AlphaType.Unpremul };
    const original = photo.readPixels(60, 210, area) as Uint8Array;
    const cleaned = output.readPixels(60, 210, area) as Uint8Array;
    let darkInkPixels = 0;
    let lightestDarkInk = 0;
    for (let i = 0; i < original.length; i += 4) {
      if (original[i] >= 150 && original[i] < 160) {
        darkInkPixels++;
        lightestDarkInk = Math.max(lightestDarkInk, cleaned[i]);
      }
    }
    const paper = pixel(output, 60, 200)[0];
    expect(darkInkPixels).toBeGreaterThan(100);
    expect(paper).toBeGreaterThanOrEqual(250);
    expect(paper - lightestDarkInk).toBeGreaterThan(40);
  } finally {
    output.dispose();
    prepared.dispose();
    photo.dispose();
  }
});

/** @jest-environment @shopify/react-native-skia/jestEnv.js */
/// <reference types="jest" />
/// <reference types="node" />
import type { CanvasKit } from 'canvaskit-wasm';
import { readFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { AlphaType, ColorType, Skia, type SkImage } from '@shopify/react-native-skia';

import { cleanCore, prepareClean } from './cleancore';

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

it('whitens tinted paper across a diagonal shadow and keeps the text dark', () => {
  const width = 3024;
  const height = 4032;
  const photo = shadowedPage(width, height);
  const output = cleanCore(photo, 1, false);
  try {
    expect([output.width(), output.height()]).toEqual([width, height]);

    for (const x of [0.1, 0.7]) {
      const [paperR, paperG, paperB] = pixel(photo, width * x, height * 0.25);
      const paper = pixel(output, width * x, height * 0.25);
      expect([...paper]).toEqual([255, 255, 255, 255]);
      expect(luma(paper[0], paper[1], paper[2]) - luma(paperR, paperG, paperB)).toBeGreaterThan(15);
      const [inkR, inkG, inkB] = pixel(output, width * (x + 1 / 600), height * 0.35 + width / 150);
      expect(luma(inkR, inkG, inkB)).toBeLessThan(90);
    }

    expect([...pixel(output, width * 0.696, height * 0.3)]).toEqual([255, 255, 255, 255]);
    const patch = pixel(photo, width / 2, height * 0.64);
    expect(pixel(output, width / 2, height * 0.64)).toEqual(patch);
  } finally {
    output.dispose();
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
  const output = cleanCore(photo, 1, false);
  try {
    expect([...pixel(output, 28, 250)]).toEqual([255, 255, 255, 255]);
    expect([...pixel(output, 300, 765)]).toEqual([255, 255, 255, 255]);
    expect([...pixel(output, 300, 720)]).toEqual([170, 62, 39, 255]);
    expect([...pixel(output, 70, 250)]).toEqual([255, 255, 255, 255]);
    expect(pixel(output, 210, 241)[0]).toBeLessThan(70);
  } finally {
    output.dispose();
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
  const output = cleanCore(photo, 1, false);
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
    photo.dispose();
  }
});

const bench = process.env.BENCH;
(bench ? it : it.skip)('times Clean Normal on the 18 normal bench photos', () => {
  const directory = bench === '1' ? join(homedir(), 'Datasets/free-doc-scanner/normal-bench') : bench!;
  const times: number[] = [];
  const prepareTimes: number[] = [];
  for (const name of readdirSync(directory).filter(name => name.endsWith('.jpg')).sort()) {
    const data = Skia.Data.fromBytes(readFileSync(join(directory, name)));
    const photo = Skia.Image.MakeImageFromEncoded(data)!;
    try {
      const start = performance.now();
      const prepared = prepareClean(photo);
      const afterPrepare = performance.now();
      const output = prepared.draw(photo, 1, false);
      const end = performance.now();
      prepareTimes.push(afterPrepare - start);
      times.push(end - start);
      output.dispose();
      prepared.dispose();
    } finally {
      photo.dispose();
      data.dispose();
    }
  }
  expect(times).toHaveLength(18);
  times.sort((a, b) => a - b);
  prepareTimes.sort((a, b) => a - b);
  const median = (times[8] + times[9]) / 2;
  const prepareMedian = (prepareTimes[8] + prepareTimes[9]) / 2;
  console.info(`Clean core normal bench (18 photos): ${median.toFixed(1)} ms median (prepareClean: ${prepareMedian.toFixed(1)} ms median)`);
}, 180_000);

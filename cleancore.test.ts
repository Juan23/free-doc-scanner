/** @jest-environment @shopify/react-native-skia/jestEnv.js */
/// <reference types="jest" />
/// <reference types="node" />
import { readFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { AlphaType, ColorType, Skia, type SkImage } from '@shopify/react-native-skia';

import { cleanCore } from './cleancore';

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

function timedClean(photo: SkImage, gray: boolean): SkImage {
  const start = performance.now();
  const output = cleanCore(photo, 1, gray);
  const elapsed = performance.now() - start;
  console.info(`Clean core ${photo.width()}×${photo.height()} (${gray ? 'Gray' : 'Clean'}): ${elapsed.toFixed(1)} ms`);
  return output;
}

it('whitens tinted paper across a diagonal shadow and keeps the text dark', () => {
  const width = 3024;
  const height = 4032;
  const photo = shadowedPage(width, height);
  const output = timedClean(photo, false);
  try {
    expect(output).not.toBe(photo);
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

it('renders a blue patch in Gray with equal red, green and blue', () => {
  const photo = shadowedPage(960, 1280);
  const output = timedClean(photo, true);
  try {
    const [r, g, b] = pixel(output, 480, 819);
    expect(r).toBe(g);
    expect(g).toBe(b);
    expect(r).toBeGreaterThan(60);
    expect(r).toBeLessThan(225);
  } finally {
    output.dispose();
    photo.dispose();
  }
});

const bench = process.env.BENCH;
(bench ? it : it.skip)('times Clean Normal on the 18 normal bench photos', () => {
  const directory = bench === '1' ? join(homedir(), 'Datasets/free-doc-scanner/normal-bench') : bench!;
  const times: number[] = [];
  for (const name of readdirSync(directory).filter(name => name.endsWith('.jpg')).sort()) {
    const data = Skia.Data.fromBytes(readFileSync(join(directory, name)));
    const photo = Skia.Image.MakeImageFromEncoded(data)!;
    try {
      const start = performance.now();
      const output = cleanCore(photo, 1, false);
      times.push(performance.now() - start);
      output.dispose();
    } finally {
      photo.dispose();
      data.dispose();
    }
  }
  expect(times).toHaveLength(18);
  times.sort((a, b) => a - b);
  const median = (times[8] + times[9]) / 2;
  console.info(`Clean core normal bench (18 photos): ${median.toFixed(1)} ms median`);
}, 180_000);

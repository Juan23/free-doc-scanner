import { execFileSync } from 'child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

import { AlphaType, ColorType, type SkImage } from '@shopify/react-native-skia';

/** The built `fds_cli`. Parity tests are skipped without it. */
export const ENGINE = process.env.ENGINE;

type Pixels = { width: number; height: number; rgba: Uint8Array };

const folder = mkdtempSync(join(tmpdir(), 'engine-parity-'));
const photoFile = join(folder, 'photo.raw');
const outputFile = join(folder, 'output.raw');

export function pixelsOf(image: SkImage): Pixels {
  const width = image.width();
  const height = image.height();
  const rgba = image.readPixels(0, 0, { width, height, colorType: ColorType.RGBA_8888, alphaType: AlphaType.Unpremul });
  if (!(rgba instanceof Uint8Array)) throw new Error('Could not read pixels');
  return { width, height, rgba };
}

const run = (command: string, image: SkImage, ...args: (string | number)[]) => {
  const { width, height, rgba } = pixelsOf(image);
  const size = Buffer.alloc(8);
  size.writeInt32LE(width, 0);
  size.writeInt32LE(height, 4);
  writeFileSync(photoFile, Buffer.concat([size, rgba]));
  const text = execFileSync(ENGINE!, [command, photoFile, ...args.map(String)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  return text.trim().split(/\s+/).filter(Boolean).map(Number);
};

function output(): Pixels {
  const file = readFileSync(outputFile);
  return { width: file.readInt32LE(0), height: file.readInt32LE(4), rgba: new Uint8Array(file.subarray(8)) };
}

/** x, y of each corner, clockwise from the top left. */
export const engineFind = (image: SkImage) => run('find', image);

export const engineUpright = (image: SkImage) => run('upright', image)[0];

export function engineCrop(image: SkImage, corners: { x: number; y: number }[]) {
  const [turns] = run('crop', image, outputFile, ...corners.flatMap(({ x, y }) => [x, y]));
  return { turns, page: output() };
}

export function engineClean(image: SkImage, strength: number, tone: 'colour' | 'gray') {
  run('clean', image, outputFile, strength, tone);
  return output();
}

/** `mode` picks fewer mipmap levels than the two that the app's small copies blend. */
export function engineShrink(image: SkImage, width: number, height: number, ...mode: ('none' | 'nearest')[]) {
  run('shrink', image, outputFile, width, height, ...mode);
  return output();
}

/** How far apart two images of one size are, in grey levels of 255. */
export function difference(a: Pixels, b: Pixels) {
  if (a.width !== b.width || a.height !== b.height) {
    throw new Error(`sizes differ: ${a.width}x${a.height} and ${b.width}x${b.height}`);
  }
  let sum = 0;
  let largest = 0;
  let over = 0;
  for (let i = 0; i < a.rgba.length; i++) {
    const gap = Math.abs(a.rgba[i] - b.rgba[i]);
    sum += gap;
    if (gap > largest) largest = gap;
    if (gap > 3) over++;
  }
  return { mean: sum / (0.75 * a.rgba.length), largest, shareOver3: over / (0.75 * a.rgba.length) };
}

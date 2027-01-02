import { execFileSync } from 'child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

import { AlphaType, ColorType, type SkImage } from '@shopify/react-native-skia';

/** The built `fds_cli`. Parity tests are skipped without it. */
export const ENGINE = process.env.ENGINE;

type Pixels = { width: number; height: number; rgba: Uint8Array };

export function pixelsOf(image: SkImage): Pixels {
  const width = image.width();
  const height = image.height();
  const rgba = image.readPixels(0, 0, { width, height, colorType: ColorType.RGBA_8888, alphaType: AlphaType.Unpremul });
  if (!(rgba instanceof Uint8Array)) throw new Error('Could not read pixels');
  return { width, height, rgba };
}

const numbersIn = (text: string) => text.trim().split(/\s+/).filter(Boolean).map(Number);

/** The photos are private, so their raw pixels leave the disk again with every call. */
function inPrivateFolder<T>(image: SkImage, work: (photoFile: string, outputFile: string) => T): T {
  const folder = mkdtempSync(join(tmpdir(), 'engine-parity-'));
  try {
    const { width, height, rgba } = pixelsOf(image);
    const size = Buffer.alloc(8);
    size.writeInt32LE(width, 0);
    size.writeInt32LE(height, 4);
    const photoFile = join(folder, 'photo.raw');
    writeFileSync(photoFile, Buffer.concat([size, rgba]));
    return work(photoFile, join(folder, 'output.raw'));
  } finally {
    rmSync(folder, { recursive: true });
  }
}

const call = (command: string, ...args: (string | number)[]) =>
  numbersIn(execFileSync(ENGINE!, [command, ...args.map(String)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));

const read = (command: string, image: SkImage) => inPrivateFolder(image, (photoFile) => call(command, photoFile));

const draw = (command: string, image: SkImage, ...args: (string | number)[]) =>
  inPrivateFolder(image, (photoFile, outputFile) => {
    const numbers = call(command, photoFile, outputFile, ...args);
    const file = readFileSync(outputFile);
    const page: Pixels = { width: file.readInt32LE(0), height: file.readInt32LE(4), rgba: new Uint8Array(file.subarray(8)) };
    return { numbers, page };
  });

/** x, y of each corner, clockwise from the top left. */
export const engineFind = (image: SkImage) => read('find', image);

export const engineUpright = (image: SkImage) => read('upright', image)[0];

export function engineCrop(image: SkImage, corners: { x: number; y: number }[]) {
  const { numbers, page } = draw('crop', image, ...corners.flatMap(({ x, y }) => [x, y]));
  return { turns: numbers[0], page };
}

export const engineClean = (image: SkImage, strength: number, tone: 'colour' | 'gray') => draw('clean', image, strength, tone).page;

/** `mode` picks fewer mipmap levels than the two that the app's small copies blend. */
export const engineShrink = (image: SkImage, width: number, height: number, ...mode: ('none' | 'nearest')[]) =>
  draw('shrink', image, width, height, ...mode).page;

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

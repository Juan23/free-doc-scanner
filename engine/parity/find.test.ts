/** @jest-environment @shopify/react-native-skia/jestEnv.js */
/// <reference types="jest" />
/// <reference types="node" />
import type { SkImage } from '@shopify/react-native-skia';
import type { CanvasKit } from 'canvaskit-wasm';
import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';

import { findPageCore } from '../../cropcore';
import { decode, scene } from '../../cropcore.testSupport';
import { ENGINE, engineFind } from './engine';

jest.mock('@shopify/react-native-skia', () =>
  jest.requireActual('@shopify/react-native-skia/lib/module/mock').Mock((globalThis as { CanvasKit?: CanvasKit }).CanvasKit),
);

const LIMIT_PERCENT = 0.5;

/** The largest distance between the two finders' corners, in percent of the photo's diagonal. */
function cornerGap(image: SkImage) {
  const engine = engineFind(image);
  expect(engine).toHaveLength(8);
  const gaps = findPageCore(image).corners.map(({ x, y }, i) => Math.hypot(engine[2 * i] - x, engine[2 * i + 1] - y));
  return (100 * Math.max(...gaps)) / Math.hypot(image.width(), image.height());
}

function expectSameCorners(photos: string[], open: (photo: string) => SkImage) {
  const gaps = photos.map((photo) => {
    const image = open(photo);
    try {
      return { photo, gap: cornerGap(image) };
    } finally {
      image.dispose();
    }
  });
  const largest = gaps.reduce((a, b) => (b.gap > a.gap ? b : a));
  console.log([...gaps.map(({ photo, gap }) => `${photo}\t${gap.toFixed(4)}%`), `maximum\t${largest.gap.toFixed(4)}%\t${largest.photo}`].join('\n'));
  expect(gaps.filter(({ gap }) => gap > LIMIT_PERCENT)).toEqual([]);
}

(ENGINE ? describe : describe.skip)('engine page finder', () => {
  it('finds the corners that the app finds on drawn scenes', () => {
    const desks = ['black', 'brown', 'wood', 'white', 'red footer', 'shadow'] as const;
    const sizes = { portrait: [900, 1200], landscape: [1200, 900], camera: [3024, 4032] };
    const scenes = new Map<string, () => SkImage>(
      desks.flatMap((desk) =>
        Object.entries(sizes).map(([name, [width, height]]) => [`${desk}, ${name}`, () => scene(desk, width, height).image] as const),
      ),
    );
    expectSameCorners([...scenes.keys()], (name) => scenes.get(name)!());
  }, 60_000);

  const folder = process.env.PHOTOS;
  (folder ? it : it.skip)('finds the corners that the app finds on real photos', () => {
    const photos = readdirSync(folder!).filter((file) => /\.(jpe?g|png)$/i.test(file)).sort();
    expect(photos.length).toBeGreaterThan(0);
    expectSameCorners(photos, (file) => decode(readFileSync(join(folder!, file))));
  }, 600_000);
});

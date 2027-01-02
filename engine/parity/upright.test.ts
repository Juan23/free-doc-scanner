/**
 * @jest-environment @shopify/react-native-skia/jestEnv.js
 */
/// <reference types="jest" />
import { Skia, type SkImage } from '@shopify/react-native-skia';

import { readUpright, turnedImage } from '../../upright';
import {
  ARTICLE, FEW_STOPS, LARGE_LINES, LIST, PLAIN_LIST, RIGHT_TO_LEFT_PAGES, RUSSIAN, blocks, landscape, largeLetter, letter, quadrantPage,
} from '../../uprightPages.testSupport';
import { ENGINE, engineUpright } from './engine';

// Run with ENGINE=<built fds_cli> [PHOTOS=<folder of upright pages>].

const { readFileSync, readdirSync } = jest.requireActual('fs');

jest.mock('@shopify/react-native-skia', () =>
  jest.requireActual('@shopify/react-native-skia/lib/module/mock').Mock((globalThis as any).CanvasKit),
);
jest.mock('expo-file-system', () => ({ File: class {}, Directory: class {}, Paths: { document: 'file:///doc' } }));

const TURNS = [0, 1, 2, 3];
const PHOTOS = process.env.PHOTOS;

function decode(bytes: Uint8Array): SkImage {
  const image = Skia.Image.MakeImageFromEncoded(Skia.Data.fromBytes(bytes));
  if (!image) throw new Error('unreadable image');
  return image;
}

function bothReaders(image: SkImage) {
  return { engine: engineUpright(image), app: readUpright(image).turns };
}

const PAGES: [string, (turns: number) => Uint8Array][] = [
  ['a letter', turns => letter(turns)],
  ['justified text', turns => letter(turns, ARTICLE, 1090)],
  ['a page with few full stops', turns => letter(turns, FEW_STOPS)],
  ['a punctuated list in capitals', turns => letter(turns, LIST)],
  ['an unpunctuated list in capitals', turns => letter(turns, PLAIN_LIST)],
  ['a page of Russian', turns => letter(turns, RUSSIAN)],
  ...RIGHT_TO_LEFT_PAGES.map(([name, options]): [string, (turns: number) => Uint8Array] => [
    `a right-to-left page ${name}`, turns => blocks(turns, options),
  ]),
  ...[18, 28, 40].map((size): [string, (turns: number) => Uint8Array] => [
    `a 3024 px letter in ${size} px type`, turns => largeLetter(turns, size),
  ]),
  ['a 3024 px page of short lines', turns => largeLetter(turns, 28, LARGE_LINES.map(line => line.slice(0, 20)))],
];

(ENGINE ? describe : describe.skip)('the engine turns a page as the app does:', () => {
  it.each(PAGES)('%s', (_, draw) => {
    const readings = TURNS.map(turns => {
      const image = decode(draw(turns));
      const reading = bothReaders(image);
      image.dispose();
      return reading;
    });

    expect(readings.map(({ engine }) => engine)).toEqual(readings.map(({ app }) => app));
  }, 60_000);

  it('a photo without writing', () => {
    const image = decode(landscape());

    expect(bothReaders(image)).toEqual({ engine: 0, app: 0 });
  }, 60_000);

  it.each([0, 1])('a weak middle that its quadrants contradict (%i)', quadrantTurn => {
    const image = decode(quadrantPage(quadrantTurn));

    expect(bothReaders(image)).toEqual({ engine: 0, app: 0 });
  }, 60_000);

  it('a weak middle that a quadrant confirms', () => {
    const image = decode(quadrantPage(2));

    expect(bothReaders(image)).toEqual({ engine: 2, app: 2 });
  }, 60_000);
});

(ENGINE && PHOTOS ? describe : describe.skip)('the engine on the photos of PHOTOS', () => {
  it('turns each page as the app does', () => {
    const files = (readdirSync(PHOTOS!) as string[]).filter(name => /\.(jpe?g|png)$/i.test(name)).sort();
    const disagreements: string[] = [];
    const upright = { engine: 0, app: 0 };
    for (const name of files) {
      const photo = decode(readFileSync(`${PHOTOS}/${name}`));
      for (const turns of TURNS) {
        const image = turns ? turnedImage(photo, turns) : photo;
        const { engine, app } = bothReaders(image);
        if (turns) image.dispose();
        const undo = (4 - turns) % 4;
        if (turns && engine === undo) upright.engine++;
        if (turns && app === undo) upright.app++;
        if (engine === app) continue;
        disagreements.push(`${name} turned ${turns * 90}: engine ${engine}, app ${app}`);
      }
      photo.dispose();
    }
    console.log([
      `${files.length} photos, ${files.length * TURNS.length} readings, ${disagreements.length} disagreements`,
      `turned copies stood upright: engine ${upright.engine}, app ${upright.app} of ${files.length * 3}`,
    ].join('\n'));

    expect(files.length).toBeGreaterThan(0);
    expect(disagreements).toEqual([]);
  }, 1_800_000);
});

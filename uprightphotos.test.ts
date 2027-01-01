/**
 * @jest-environment @shopify/react-native-skia/jestEnv.js
 */
/// <reference types="jest" />
import { Skia } from '@shopify/react-native-skia';
import { cropPage, findPage } from './crop';
import * as uprightModule from './upright';
import { turnedImage, type readUpright } from './upright';

// Run with SHARP_PHOTOS=<photo folder> or FLAT_PAGES=<flat page folder>.
// Set OUT=<file> to append orientation diagnostics for each page and turn.

/* eslint-disable @typescript-eslint/no-require-imports -- Jest reads local benchmark files with Node. */
const fs = require('fs') as {
  appendFileSync: (p: string, data: string) => void;
  readdirSync: (p: string) => string[];
  readFileSync: (p: string) => Uint8Array;
};
const path = require('path') as { join: (...parts: string[]) => string };
/* eslint-enable @typescript-eslint/no-require-imports */

const mockFiles = new Map<string, Uint8Array>();

jest.mock('@shopify/react-native-skia', () =>
  jest.requireActual('@shopify/react-native-skia/lib/module/mock').Mock((globalThis as any).CanvasKit),
);

jest.mock('expo-file-system', () => {
  class File {
    uri: string;
    constructor(uri: string) {
      this.uri = uri;
    }
    async bytes() {
      const b = mockFiles.get(this.uri);
      if (b) return b;
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- The Jest mock reads disk fixtures with Node.
      return new Uint8Array(require('fs').readFileSync(this.uri));
    }
    async write(b: Uint8Array) {
      mockFiles.set(this.uri, b);
    }
  }
  return { File };
});

const SHARP_PHOTOS = process.env.SHARP_PHOTOS;
const FLAT_PAGES = process.env.FLAT_PAGES;
// Upright copies of the 90 turned copies of each folder's 30 pages.
const MIN_SHARP_UPRIGHT = 61;
const MIN_FLAT_UPRIGHT = 72;

function makeTally(outPath?: string) {
  let upright = 0;
  let left = 0;
  const wrong: string[] = [];
  return {
    record(file: string, turn: number, read: ReturnType<typeof readUpright>) {
      // Turned by `turn`, the page needs 4 - turn more; text runs along the as-is reading when that is even.
      const undoTurn = (4 - turn) % 4;
      const reading = undoTurn % 2 ? 'turned' : 'asIs';
      const failed = reading === 'asIs' ? read.failedAsIs : read.failedTurned;
      const failedStop = reading === 'asIs' ? read.failedStopAsIs : read.failedStopTurned;
      const m = read[reading];
      const result = read.turns === undoTurn ? (turn ? 'upright' : 'left') : read.turns === 0 ? 'left' : 'wrong';
      if (turn && result === 'upright') upright++;
      if (turn && result === 'left') left++;
      if (result === 'wrong') wrong.push(`${file} turned ${turn * 90}`);
      if (outPath) {
        fs.appendFileSync(
          outPath,
          [
            file,
            turn * 90,
            result,
            failed.join(',') || '-',
            failedStop.join(',') || '-',
            m.lean.toFixed(2),
            m.deviations.toFixed(1),
            m.perLine.toFixed(2),
            m.balance.toFixed(2),
            m.stops.toFixed(1),
            m.stopDeviations.toFixed(1),
            m.script,
          ].join('\t') + '\n',
        );
      }
    },
    finish() {
      if (outPath) fs.appendFileSync(outPath, `# upright ${upright}, left ${left}, wrong ${wrong.length}\n`);
      return { upright, left, wrong };
    },
  };
}

(SHARP_PHOTOS ? describe : describe.skip)('auto-upright on sharp photos', () => {
  it('turns no upright page and puts no turned page the wrong way up', async () => {
    const tally = makeTally(process.env.OUT);
    const realRead = uprightModule.readUpright;
    const files = fs.readdirSync(SHARP_PHOTOS!).filter((f) => f.endsWith('.jpg')).sort();
    expect(files).toHaveLength(30);

    for (const file of files) {
      const filePath = path.join(SHARP_PHOTOS!, file);
      const found = await findPage(filePath);
      const readings: ReturnType<typeof readUpright>[] = [];
      // Reads the page cropPage hands to readUpright, before its encode, at each turn.
      const spy = jest.spyOn(uprightModule, 'readUpright').mockImplementationOnce((page) => {
        for (const turn of [0, 1, 2, 3]) {
          const copy = turn ? turnedImage(page, turn) : page;
          readings.push(realRead(copy));
          if (turn) copy.dispose();
        }
        return readings[0];
      });
      await cropPage(filePath, found.corners, `mem://${file}`);
      spy.mockRestore();
      expect(readings).toHaveLength(4);
      mockFiles.delete(`mem://${file}`);

      readings.forEach((read, turn) => tally.record(file, turn, read));
    }
    const { upright, wrong } = tally.finish();
    console.log(`sharp photos: ${upright}/90 turned copies upright, ${wrong.length} wrong`);
    expect(wrong).toEqual([]);
    expect(upright).toBeGreaterThanOrEqual(MIN_SHARP_UPRIGHT);
  }, 1_800_000);
});

(FLAT_PAGES ? describe : describe.skip)('auto-upright on flat pages', () => {
  it('turns no upright page and puts no turned page the wrong way up', () => {
    const tally = makeTally(process.env.OUT);
    const files = fs.readdirSync(FLAT_PAGES!).filter((f) => f.endsWith('.png')).sort();
    expect(files).toHaveLength(30);

    for (const file of files) {
      const bytes = new Uint8Array(fs.readFileSync(path.join(FLAT_PAGES!, file)));
      const page = Skia.Image.MakeImageFromEncoded(Skia.Data.fromBytes(bytes));
      if (!page) throw new Error(`unreadable image ${file}`);
      for (const turn of [0, 1, 2, 3]) {
        const copy = turn ? turnedImage(page, turn) : page;
        const read = uprightModule.readUpright(copy);
        if (turn) copy.dispose();
        tally.record(file, turn, read);
      }
      page.dispose();
    }
    const { upright, wrong } = tally.finish();
    console.log(`flat pages: ${upright}/90 turned copies upright, ${wrong.length} wrong`);
    expect(wrong).toEqual([]);
    expect(upright).toBeGreaterThanOrEqual(MIN_FLAT_UPRIGHT);
  }, 1_800_000);
});

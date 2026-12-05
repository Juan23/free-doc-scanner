/**
 * @jest-environment @shopify/react-native-skia/jestEnv.js
 */
/// <reference types="jest" />
import { pageAspect, type Point, type Quad } from './crop';

/* eslint-disable @typescript-eslint/no-require-imports */
const fs = require('fs') as { readFileSync: (p: string, enc: string) => string };
const path = require('path') as { join: (...parts: string[]) => string };
/* eslint-enable @typescript-eslint/no-require-imports */

jest.mock('@shopify/react-native-skia', () =>
  jest.requireActual('@shopify/react-native-skia/lib/module/mock').Mock((globalThis as any).CanvasKit),
);

jest.mock('expo-file-system', () => ({}));

const SMARTDOC_SAMPLE_DIR = process.env.SMARTDOC;
const GT_DIR = path.join(SMARTDOC_SAMPLE_DIR ?? '', 'input_sample_groundtruth', 'background00_gt');
const VIDEOS = ['datasheet001', 'letter001', 'magazine001'];
// SmartDoc's frames are 1920 x 1080 and its pages A4.
const FRAME_WIDTH = 1920;
const FRAME_HEIGHT = 1080;
const A4_ASPECT = 210 / 297;

/** How far `aspect` (width over height) is from A4, as a share of A4. */
const a4Error = (aspect: number) => Math.abs(aspect - A4_ASPECT) / A4_ASPECT;

function parseGt(xmlPath: string): Map<number, Quad> {
  const xml = fs.readFileSync(xmlPath, 'utf8');
  const map = new Map<number, Quad>();
  const frameRe = /<frame index="(\d+)" rejected="([^"]+)">([\s\S]*?)<\/frame>/g;
  let m: RegExpExecArray | null;
  while ((m = frameRe.exec(xml))) {
    if (m[2] === 'true') continue;
    const idx = Number(m[1]);
    const pts: Record<string, Point> = {};
    const ptRe = /<point name="(bl|tl|tr|br)" x="([^"]+)" y="([^"]+)"\/>/g;
    let pm: RegExpExecArray | null;
    while ((pm = ptRe.exec(m[3]))) {
      pts[pm[1]] = { x: Number(pm[2]), y: Number(pm[3]) };
    }
    if (pts.tl && pts.tr && pts.br && pts.bl) {
      map.set(idx, [pts.tl, pts.tr, pts.br, pts.bl]);
    }
  }
  return map;
}

(SMARTDOC_SAMPLE_DIR ? it : it.skip)('reads an A4 shape from the true corners of SmartDoc background00 frames', () => {
  const quads = VIDEOS.flatMap((vid) => [...parseGt(path.join(GT_DIR, `${vid}.gt.xml`)).values()]);
  const errors = quads.map((q) => a4Error(pageAspect(q, FRAME_WIDTH, FRAME_HEIGHT)));
  const within2 = errors.filter((e) => e <= 0.02).length;
  const within5 = errors.filter((e) => e <= 0.05).length;
  console.log(`page shape on true corners: <=2% of A4=${within2}/${quads.length}, <=5%=${within5}/${quads.length}`);
  expect(quads.length).toBe(588);
  // Within 5% holds with any focal clamp from 1.1 times up; within 2% drops without the clamp (349) or at 1.4 times (350).
  expect(within2).toBeGreaterThanOrEqual(367);
  expect(within5).toBeGreaterThanOrEqual(561);
});

/** @jest-environment @shopify/react-native-skia/jestEnv.js */
/// <reference types="jest" />
/// <reference types="node" />
import { ImageFormat, PaintStyle, Skia, type SkImage } from '@shopify/react-native-skia';
import type { CanvasKit } from 'canvaskit-wasm';
import { mkdirSync, readFileSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';

import { findPageCore, type Point } from './cropcore';
import { decode, scene } from './cropcore.testSupport';

jest.mock('@shopify/react-native-skia', () =>
  jest.requireActual('@shopify/react-native-skia/lib/module/mock').Mock((globalThis as { CanvasKit?: CanvasKit }).CanvasKit),
);

function expectCorners(image: SkImage, corners: Point[], expected: Point[]) {
  const tolerance = Math.hypot(image.width(), image.height()) * 0.02;
  expect(corners).toHaveLength(4);
  corners.forEach((point, i) => {
    expect(Math.hypot(point.x - expected[i].x, point.y - expected[i].y)).toBeLessThan(tolerance);
  });
}

it.each(['black', 'brown', 'wood', 'white'] as const)('finds the page on a %s desk', (desk) => {
  const { image, corners } = scene(desk);
  try {
    expectCorners(image, findPageCore(image).corners, corners);
  } finally {
    image.dispose();
  }
});

it('includes the red footer of a white page on a dark desk', () => {
  const { image, corners } = scene('red footer');
  try {
    const found = findPageCore(image).corners;
    expectCorners(image, found, corners);
    const [right, left] = found.slice(2);
    const length = Math.hypot(left.x - right.x, left.y - right.y);
    for (const point of corners.slice(2)) {
      const outside = ((left.y - right.y) * (point.x - right.x) - (left.x - right.x) * (point.y - right.y)) / length;
      expect(outside).toBeLessThanOrEqual(image.height() / 300);
    }
  } finally {
    image.dispose();
  }
});

it('keeps the real corners when a dark shadow crosses part of the page on a light desk', () => {
  const { image, corners } = scene('shadow');
  try {
    expectCorners(image, findPageCore(image).corners, corners);
  } finally {
    image.dispose();
  }
});

it('returns the whole image when there is no page edge', () => {
  const surface = Skia.Surface.Make(240, 320)!;
  surface.getCanvas().clear(Skia.Color('#fafafa'));
  const image = surface.makeImageSnapshot();
  try {
    expect(findPageCore(image).corners).toEqual([{ x: 0, y: 0 }, { x: 240, y: 0 }, { x: 240, y: 320 }, { x: 0, y: 320 }]);
  } finally {
    image.dispose();
    surface.dispose();
  }
});

const captures = process.env.CAPTURES;
(captures ? it : it.skip)('keeps the crumpled top and item list of a handheld receipt', () => {
  const image = decode(readFileSync(join(captures!, 'cord-validation-010.jpg')));
  try {
    expectCorners(image, findPageCore(image).corners, [
      { x: 94, y: 48 }, { x: 804, y: 38 }, { x: 754, y: 1204 }, { x: 48, y: 1178 },
    ]);
  } finally {
    image.dispose();
  }
});

(captures ? it : it.skip)('keeps the patterned fabric above a curled receipt out of the scan', () => {
  const image = decode(readFileSync(join(captures!, 'cord-validation-009.jpg')));
  try {
    const [left, right, bottomRight, bottomLeft] = findPageCore(image).corners;
    const tolerance = Math.hypot(image.width(), image.height()) * 0.02;
    expect(Math.hypot(left.x - 210, left.y - 213)).toBeLessThan(tolerance);
    expect(Math.hypot(right.x - 906, right.y - 198)).toBeLessThan(tolerance);
    // The bottom curls into shadow below the last printed rule.
    expect(Math.min(bottomLeft.y, bottomRight.y)).toBeGreaterThan(1400);
  } finally {
    image.dispose();
  }
});

const cord = process.env.CORD;
// Receipts on a desk with the phone's shadow across part of the page.
const shadowedReceipts = [
  { photo: '032', corners: [[258, 383], [1672, 474], [1693, 2578], [212, 2533]] },
  { photo: '041', corners: [[60, 48], [494, 66], [585, 1002], [20, 1028]] },
  { photo: '058', corners: [[267, 197], [1505, 195], [1507, 2610], [316, 2653]] },
  { photo: '074', corners: [[374, 418], [1924, 354], [1934, 3163], [373, 3140]] },
  { photo: '099', corners: [[186, 155], [657, 170], [686, 1234], [166, 1242]] },
];

(cord ? it.each : it.skip.each)(shadowedReceipts)('finds the shadowed CORD receipt $photo', ({ photo, corners }) => {
  const image = decode(readFileSync(join(cord!, photo + '.jpg')));
  try {
    expectCorners(image, findPageCore(image).corners, corners.map(([x, y]) => ({ x, y })));
  } finally {
    image.dispose();
  }
});

it('finds the page in a 3024×4032 camera-sized JPEG and its decoded raster', () => {
  const { image, corners } = scene('black', 3024, 4032);
  const surface = Skia.Surface.Make(image.width(), image.height())!;
  try {
    expectCorners(image, findPageCore(image).corners, corners);
    surface.getCanvas().drawImage(image, 0, 0);
    const raster = surface.makeImageSnapshot();
    try {
      expectCorners(raster, findPageCore(raster).corners, corners);
    } finally {
      raster.dispose();
    }
  } finally {
    surface.dispose();
    image.dispose();
  }
});

function maxCornerErrorPct(found: Point[], truth: Point[], width: number, height: number): number {
  let best = Infinity;
  for (const order of [truth, [...truth].reverse()]) {
    for (let shift = 0; shift < 4; shift++) {
      let maxDist = 0;
      for (let i = 0; i < 4; i++) {
        const target = order[(i + shift) % 4];
        const dist = Math.hypot(found[i].x - target.x, found[i].y - target.y);
        if (dist > maxDist) maxDist = dist;
      }
      if (maxDist < best) best = maxDist;
    }
  }
  return (best / Math.hypot(width, height)) * 100;
}

function drawOverlay(image: SkImage, found: Point[], truth: Point[], dest: string) {
  const surface = Skia.Surface.Make(image.width(), image.height())!;
  const paint = Skia.Paint();
  const truePath = Skia.Path.Polygon(truth, true);
  const foundPath = Skia.Path.Polygon(found, true);
  let snapshot: SkImage | undefined;
  try {
    const canvas = surface.getCanvas();
    canvas.drawImage(image, 0, 0);
    paint.setStyle(PaintStyle.Stroke);
    paint.setAntiAlias(true);
    const stroke = Math.max(3, Math.round(Math.hypot(image.width(), image.height()) / 300));
    paint.setStrokeWidth(stroke + 2);
    paint.setColor(Skia.Color('#00e000'));
    canvas.drawPath(truePath, paint);
    paint.setStrokeWidth(stroke);
    paint.setColor(Skia.Color('#ff2020'));
    canvas.drawPath(foundPath, paint);
    snapshot = surface.makeImageSnapshot();
    const bytes = snapshot.encodeToBytes(ImageFormat.JPEG, 90);
    if (bytes) writeFileSync(dest, bytes);
  } finally {
    snapshot?.dispose();
    foundPath.dispose();
    truePath.dispose();
    paint.dispose();
    surface.dispose();
  }
}

function scoreFolder(folder: string, outPath?: string) {
  const truth = JSON.parse(readFileSync(join(folder, 'corners.json'), 'utf8')) as Record<string, [number, number][]>;
  const files = Object.keys(truth).sort();
  if (outPath) mkdirSync(dirname(outPath), { recursive: true });

  const lines = ['file\tstatus\tmax_err_pct\tfind_ms'];
  let right = 0;

  for (const file of files) {
    const image = decode(readFileSync(join(folder, file)));
    try {
      const start = performance.now();
      const { corners } = findPageCore(image);
      const ms = performance.now() - start;
      const expected = truth[file].map(([x, y]) => ({ x, y }));
      const errPct = maxCornerErrorPct(corners, expected, image.width(), image.height());
      const ok = errPct <= 2;
      if (ok) right++;
      else if (outPath) drawOverlay(image, corners, expected, join(dirname(outPath), `${file}.overlay.jpg`));
      lines.push(`${file}\t${ok ? 'ok' : 'fail'}\t${errPct.toFixed(2)}\t${ms.toFixed(1)}`);
    } finally {
      image.dispose();
    }
  }

  if (outPath) writeFileSync(outPath, lines.join('\n') + '\n');
  return { lines, right, total: files.length };
}

const normalPages = process.env.NORMAL_PAGES;
(normalPages ? it : it.skip)('finds the true corners of the normal pages', () => {
  const { lines, right, total } = scoreFolder(normalPages!, process.env.OUT);
  console.log(lines.join('\n') + `\nnormal pages: ${right}/${total} within 2% of diagonal`);
  expect(total).toBe(64);
  expect(right).toBeGreaterThanOrEqual(63);
}, 60000);

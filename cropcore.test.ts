/** @jest-environment @shopify/react-native-skia/jestEnv.js */
/// <reference types="jest" />
/// <reference types="node" />
import { ImageFormat, PaintStyle, Skia, type SkImage } from '@shopify/react-native-skia';
import type { CanvasKit } from 'canvaskit-wasm';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';

import { findPageCore, type Point } from './cropcore';

jest.mock('@shopify/react-native-skia', () =>
  jest.requireActual('@shopify/react-native-skia/lib/module/mock').Mock((globalThis as { CanvasKit?: CanvasKit }).CanvasKit),
);

function scene(desk: 'black' | 'brown' | 'wood' | 'white' | 'red footer' | 'shadow', width = 900, height = 1200) {
  const kit = (globalThis as unknown as { CanvasKit: CanvasKit }).CanvasKit;
  const surface = kit.MakeSurface(width, height)!;
  const canvas = surface.getCanvas();
  const paint = new kit.Paint();
  const font = new kit.Font(kit.Typeface.GetDefault(), 23);
  const unit = width / 900;
  canvas.scale(unit, height / 1200);
  const colors = { black: '#101013', brown: '#97704e', wood: '#a78158', white: '#ffffff', 'red footer': '#101013', shadow: '#c4a889' };
  canvas.clear(kit.parseColorString(colors[desk]));
  paint.setAntiAlias(true);
  if (desk === 'black') {
    paint.setColor(kit.Color(54, 54, 58));
    canvas.drawOval(kit.LTRBRect(780, 455, 900, 820), paint);
    paint.setColor(kit.Color(255, 255, 255));
    canvas.drawOval(kit.LTRBRect(22, 190, 112, 326), paint);
    canvas.drawOval(kit.LTRBRect(804, 565, 884, 680), paint);
  }
  if (desk === 'wood' || desk === 'shadow') {
    paint.setColor(kit.Color(146, 108, 72));
    for (let x = 25; x < 900; x += 54) canvas.drawRect(kit.XYWHRect(x, 0, 5, 1200), paint);
  }

  const halfWidth = desk === 'wood' ? 145 : desk === 'shadow' ? 240 : 299;
  const halfHeight = desk === 'wood' ? 510 : desk === 'shadow' ? 430 : 424;
  const angle = desk === 'wood' ? -4 : desk === 'shadow' ? -2 : 8;
  canvas.save();
  canvas.translate(450, 600);
  canvas.rotate(angle, 0, 0);
  const paper = desk === 'white' ? 235 : 250;
  paint.setColor(kit.Color(paper, paper, paper));
  canvas.drawRect(kit.XYWHRect(-halfWidth, -halfHeight, 2 * halfWidth, 2 * halfHeight), paint);

  paint.setColor(kit.Color(44, 43, 41));
  const text = desk === 'wood' || desk === 'shadow' ? 'Coffee       120.00' : 'Your statement is ready. Thank you.';
  for (let y = -halfHeight + 64; y < halfHeight - 30; y += 35) canvas.drawText(text, -halfWidth + 32, y, paint, font);
  if (desk === 'red footer') {
    paint.setColor(kit.Color(190, 0, 30));
    canvas.drawRect(kit.XYWHRect(-halfWidth, halfHeight - 36, 2 * halfWidth, 36), paint);
  }
  canvas.restore();
  if (desk === 'shadow') {
    paint.setColor(kit.Color(0, 0, 0, 0.55));
    canvas.drawRect(kit.LTRBRect(0, 600, 520, 1200), paint);
  }
  const snapshot = surface.makeImageSnapshot();
  const bytes = snapshot.encodeToBytes(kit.ImageFormat.JPEG, 95)!;
  snapshot.delete();
  surface.delete();
  paint.delete();
  font.delete();

  const radians = angle * Math.PI / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const corners = [[-halfWidth, -halfHeight], [halfWidth, -halfHeight], [halfWidth, halfHeight], [-halfWidth, halfHeight]]
    .map(([x, y]) => ({
      x: (450 + x * cos - y * sin) * unit,
      y: (600 + x * sin + y * cos) * height / 1200,
    }));
  return { image: decode(bytes), corners };
}

function decode(bytes: Uint8Array): SkImage {
  const data = Skia.Data.fromBytes(bytes);
  const image = Skia.Image.MakeImageFromEncoded(data);
  data.dispose();
  if (!image) throw new Error('Could not decode JPEG');
  return image;
}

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

const bench = process.env.BENCH;
const benchCases = [
  { photo: 'du_1_2', label: 'a crumpled page on black leather', corners: [[190, 480], [1188, 159], [1343, 1701], [228, 1759]] },
  { photo: 'du_24_1', label: 'a pale page on a white desk', corners: [[268, 175], [1404, 184], [1292, 1685], [197, 1510]] },
  { photo: 'cord_021', label: 'a receipt on light wood', corners: [[176, 181], [726, 176], [769, 1258], [147, 1250]] },
  { photo: 'cord_045', label: 'a creased receipt with a curled end', corners: [[104, 121], [667, 62], [770, 1223], [85, 1250]] },
  { photo: 'du_34_1', label: 'a page with photographs along the top edge', corners: [[154, 151], [1246, 169], [1186, 1677], [238, 1680]] },
  { photo: 'du_37_2', label: 'a page with a dark printed footer', corners: [[113, 332], [1251, 339], [1328, 1896], [136, 1831]] },
];

(bench ? it.each : it.skip.each)(benchCases)('finds $label in $photo', ({ photo, corners }) => {
  const image = decode(readFileSync(join(bench!, photo + '.jpg')));
  try {
    expectCorners(image, findPageCore(image).corners, corners.map(([x, y]) => ({ x, y })));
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

function measure(image: SkImage) {
  const start = performance.now();
  const { corners } = findPageCore(image);
  const firstMs = performance.now() - start;
  const repeats = Array.from({ length: 7 }, () => {
    const time = performance.now();
    findPageCore(image);
    return performance.now() - time;
  });
  repeats.sort((a, b) => a - b);
  return { corners, firstMs, medianMs: repeats[3] };
}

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

const photos = ['1_2', '4_1', '5_1', '5_2', '11_1', '15_1', '18_2', '20_1', '23_1', '24_1', '31_2', '33_2', '34_1', '36_1', '37_1', '37_2'];
const docunet = process.env.DOCUNET;
const recordedCorners = {
  '5_2': [[1104, 1014], [2027, 982], [1980, 2719], [1048, 2723]],
  '11_1': [[797, 1358], [2230, 1256], [2361, 2669], [940, 2863]],
  '23_1': [[921, 1203], [2016, 1062], [2124, 2717], [921, 2769]],
  '42_2': [[921, 1222], [2204, 1346], [2204, 2764], [893, 2929]],
};

(docunet ? it : it.skip)('keeps the corners of a flat page on a slatted bench', () => {
  const image = decode(readFileSync(join(docunet!, '42_2.jpg')));
  try {
    expectCorners(image, findPageCore(image).corners, recordedCorners['42_2'].map(([x, y]) => ({ x, y })));
  } finally {
    image.dispose();
  }
});

(docunet ? it : it.skip)('finds a real receipt framed more closely on a dark desk', () => {
  const image = decode(readFileSync(join(docunet!, '5_2.jpg')));
  const left = 680;
  const top = 900;
  const surface = Skia.Surface.Make(1664, 2218)!;
  surface.getCanvas().drawImage(image, -left, -top);
  const photo = surface.makeImageSnapshot();
  try {
    const { corners } = findPageCore(photo);
    expectCorners(photo, corners, recordedCorners['5_2'].map(([x, y]) => ({ x: x - left, y: y - top })));
    console.log('DocUNet 5_2 closer crop', JSON.stringify(corners));
  } finally {
    photo.dispose();
    surface.dispose();
    image.dispose();
  }
});

(docunet ? it : it.skip)('records corners on 16 DocUNet photos', () => {
  const rows = photos.map((id) => {
    const filename = id + '.jpg';
    const image = decode(readFileSync(join(docunet!, filename)));
    try {
      const w = image.width();
      const h = image.height();
      const { corners, firstMs, medianMs } = measure(image);
      if (id === '11_1' || id === '23_1') {
        expectCorners(image, corners, recordedCorners[id].map(([x, y]) => ({ x, y })));
      }
      for (const { x, y } of corners) {
        expect(x).toBeGreaterThanOrEqual(0);
        expect(x).toBeLessThanOrEqual(w);
        expect(y).toBeGreaterThanOrEqual(0);
        expect(y).toBeLessThanOrEqual(h);
      }
      const whole = corners.every(({ x, y }) => (x === 0 || x === w) && (y === 0 || y === h));
      return { id, size: [w, h], firstMs, medianMs, whole, corners: corners.map(({ x, y }) => [Math.round(x), Math.round(y)]) };
    } finally {
      image.dispose();
    }
  });
  console.log('DocUNet\n' + rows.map((row) => JSON.stringify(row)).join('\n'));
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

const smartdocFramed = process.env.SMARTDOC_FRAMED;
const training = process.env.TRAINING;

(smartdocFramed && bench && training ? it : it.skip)('trials Quick scan on real pages', () => {
  const annotations = (folder: string) =>
    JSON.parse(readFileSync(join(folder, 'corners.json'), 'utf8')) as Record<string, [number, number][]>;
  const groups = [
    { name: 'SmartDoc framed', folder: smartdocFramed!, truth: annotations(smartdocFramed!) },
    { name: 'Training', folder: training!, truth: annotations(training!) },
    { name: 'Normal bench', folder: bench!, truth: Object.fromEntries(benchCases.map(({ photo, corners }) => [photo + '.jpg', corners])) },
  ];
  const rows: string[] = ['set\tfile\tdecision\tmax_err_pct\tnormal_ms\tquick_ms\tcorners'];
  const out = process.env.QUICK_SCAN_OUT;
  if (out) mkdirSync(dirname(out), { recursive: true });
  for (const { name, folder, truth } of groups) {
    const files = readdirSync(folder).filter(file => file.endsWith('.jpg') && file !== 'payroll-register.jpg' &&
      (name === 'Normal bench' || !!truth[file])).sort();
    let accepted = 0;
    let beyondLimit = 0;
    for (const [i, file] of files.entries()) {
      const image = decode(readFileSync(join(folder, file)));
      try {
        const timed = (quick: boolean) => {
          const start = performance.now();
          const result = findPageCore(image, quick);
          return { ...result, ms: performance.now() - start };
        };
        const first = timed(i % 2 === 1);
        const second = timed(i % 2 === 0);
        const [normal, quick] = i % 2 === 0 ? [first, second] : [second, first];
        expect(quick.corners).toEqual(normal.corners);
        const expected = truth[file]?.map(([x, y]) => ({ x, y }));
        const error = expected && maxCornerErrorPct(quick.corners, expected, image.width(), image.height());
        if (quick.quickScanSafe) {
          accepted++;
          if (error !== undefined && error > 2) beyondLimit++;
          if (out) drawOverlay(image, quick.corners, expected ?? quick.corners, `${out}.${file}.jpg`);
        }
        rows.push([name, file, quick.quickScanSafe ? 'accept' : 'review', error?.toFixed(3) ?? '',
          normal.ms.toFixed(3), quick.ms.toFixed(3), JSON.stringify(quick.corners)].join('\t'));
      } finally {
        image.dispose();
      }
    }
    console.log(`${name}: ${accepted}/${files.length} accepted, ${beyondLimit} accepted beyond 2% of the photo diagonal`);
    expect(files).not.toHaveLength(0);
    expect(beyondLimit).toBe(0);
  }
  if (out) writeFileSync(out, rows.join('\n') + '\n');
}, 60000);

(smartdocFramed ? it : it.skip)('can skip review on a clear real page without changing its corners', () => {
  const filename = 'background03_letter005.jpg';
  const image = decode(readFileSync(join(smartdocFramed!, filename)));
  try {
    const checked = findPageCore(image, true);
    expect(checked.corners).toEqual(findPageCore(image).corners);
    expect(checked.quickScanSafe).toBe(true);
  } finally {
    image.dispose();
  }
});

(smartdocFramed ? it : it.skip)('requires review when the crop misses a real page edge', () => {
  const image = decode(readFileSync(join(smartdocFramed!, 'background04_patent004.jpg')));
  try {
    expect(findPageCore(image, true).quickScanSafe).toBe(false);
  } finally {
    image.dispose();
  }
});

(smartdocFramed ? it : it.skip)('keeps the corners of a pale letter on a similar-toned desk', () => {
  const filename = 'background02_letter002.jpg';
  const truth = JSON.parse(readFileSync(join(smartdocFramed!, 'corners.json'), 'utf8')) as Record<string, [number, number][]>;
  const image = decode(readFileSync(join(smartdocFramed!, filename)));
  try {
    expectCorners(image, findPageCore(image).corners, truth[filename].map(([x, y]) => ({ x, y })));
  } finally {
    image.dispose();
  }
});

function scoreFolder(folder: string, outPath?: string, limitPct: Record<string, number> = {}) {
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
      const ok = errPct <= (limitPct[file] ?? 2);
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

(smartdocFramed ? it : it.skip)('scores SmartDoc framed photos against true corners', () => {
  const { lines, right, total } = scoreFolder(smartdocFramed!, process.env.OUT);
  console.log(lines.join('\n') + `\nSmartDoc framed: ${right}/${total} within 2% of diagonal`);
  expect(total).toBe(95);
  expect(right).toBeGreaterThanOrEqual(89);
}, 60000);

// The owner accepted this receipt at 2.11%: the finder keeps a desk margin around its torn edge (#164).
const trainingLimitPct = { 'cord-test-01.jpg': 2.2 };

(training ? it : it.skip)('finds the page within 2% of the diagonal in every training photo', () => {
  const { lines, right, total } = scoreFolder(training!, undefined, trainingLimitPct);
  console.log(lines.join('\n') + `\ntraining: ${right}/${total} within their limit`);
  expect(total).toBeGreaterThan(0);
  expect(right).toBe(total);
}, 60000);

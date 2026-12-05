/** @jest-environment @shopify/react-native-skia/jestEnv.js */
/// <reference types="jest" />
/// <reference types="node" />
import { FilterMode, ImageFormat, MipmapMode, Skia, type SkImage } from '@shopify/react-native-skia';
import type { CanvasKit } from 'canvaskit-wasm';
import { mkdirSync, readFileSync, writeFileSync } from 'fs';
import { join, resolve } from 'path';

import { findPageCore, type Point } from './cropcore';

jest.mock('@shopify/react-native-skia', () =>
  jest.requireActual('@shopify/react-native-skia/lib/module/mock').Mock((globalThis as { CanvasKit?: CanvasKit }).CanvasKit),
);

function scene(desk: 'black' | 'brown' | 'wood' | 'white' | 'red footer', width = 900, height = 1200) {
  const kit = (globalThis as unknown as { CanvasKit: CanvasKit }).CanvasKit;
  const surface = kit.MakeSurface(width, height)!;
  const canvas = surface.getCanvas();
  const paint = new kit.Paint();
  const font = new kit.Font(kit.Typeface.GetDefault(), 23);
  const unit = width / 900;
  canvas.scale(unit, height / 1200);
  const colors = { black: '#101013', brown: '#97704e', wood: '#a78158', white: '#ffffff', 'red footer': '#101013' };
  canvas.clear(kit.parseColorString(colors[desk]));
  paint.setAntiAlias(true);
  if (desk === 'black') {
    paint.setColor(kit.Color(54, 54, 58));
    canvas.drawOval(kit.LTRBRect(780, 455, 900, 820), paint);
    paint.setColor(kit.Color(255, 255, 255));
    canvas.drawOval(kit.LTRBRect(22, 190, 112, 326), paint);
    canvas.drawOval(kit.LTRBRect(804, 565, 884, 680), paint);
  }
  if (desk === 'wood') {
    paint.setColor(kit.Color(146, 108, 72));
    for (let x = 25; x < 900; x += 54) canvas.drawRect(kit.XYWHRect(x, 0, 5, 1200), paint);
  }

  const halfWidth = desk === 'wood' ? 145 : 299;
  const halfHeight = desk === 'wood' ? 510 : 424;
  const angle = desk === 'wood' ? -4 : 8;
  canvas.translate(450, 600);
  canvas.rotate(angle, 0, 0);
  const paper = desk === 'white' ? 235 : 250;
  paint.setColor(kit.Color(paper, paper, paper));
  canvas.drawRect(kit.XYWHRect(-halfWidth, -halfHeight, 2 * halfWidth, 2 * halfHeight), paint);

  paint.setColor(kit.Color(44, 43, 41));
  const text = desk === 'wood' ? 'Coffee       120.00' : 'Your statement is ready. Thank you.';
  for (let y = -halfHeight + 64; y < halfHeight - 30; y += 35) canvas.drawText(text, -halfWidth + 32, y, paint, font);
  if (desk === 'red footer') {
    paint.setColor(kit.Color(190, 0, 30));
    canvas.drawRect(kit.XYWHRect(-halfWidth, halfHeight - 36, 2 * halfWidth, 36), paint);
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

it('finds the page in a 3024×4032 camera-sized JPEG and records timing', () => {
  const { image, corners } = scene('black', 3024, 4032);
  const surface = Skia.Surface.Make(image.width(), image.height())!;
  try {
    const result = measure(image);
    expectCorners(image, result.corners, corners);
    surface.getCanvas().drawImage(image, 0, 0);
    const raster = surface.makeImageSnapshot();
    try {
      const rasterResult = measure(raster);
      expectCorners(raster, rasterResult.corners, corners);
      console.log('3024×4032', JSON.stringify({ jpeg: result, raster: rasterResult }));
    } finally {
      raster.dispose();
    }
  } finally {
    surface.dispose();
    image.dispose();
  }
});

function savePreview(image: SkImage, corners: Point[], filename: string) {
  const scale = 600 / Math.max(image.width(), image.height());
  const width = Math.round(image.width() * scale);
  const height = Math.round(image.height() * scale);
  const surface = Skia.Surface.Make(width, height)!;
  const paint = Skia.Paint();
  const canvas = surface.getCanvas();
  canvas.drawImageRectOptions(
    image, Skia.XYWHRect(0, 0, image.width(), image.height()), Skia.XYWHRect(0, 0, width, height),
    FilterMode.Linear, MipmapMode.None,
  );
  paint.setColor(Skia.Color('red'));
  paint.setAntiAlias(true);
  paint.setStrokeWidth(2);
  const previewPoint = (point: Point) => ({
    x: Math.max(1, Math.min(width - 1, point.x * width / image.width())),
    y: Math.max(1, Math.min(height - 1, point.y * height / image.height())),
  });
  corners.map(previewPoint).forEach((a, i, points) => {
    const b = points[(i + 1) % 4];
    canvas.drawLine(a.x, a.y, b.x, b.y, paint);
  });
  const snapshot = surface.makeImageSnapshot();
  try {
    writeFileSync(filename, snapshot.encodeToBytes(ImageFormat.JPEG, 90));
  } finally {
    snapshot.dispose();
    paint.dispose();
    surface.dispose();
  }
}

const photos = ['1_2', '4_1', '5_1', '5_2', '11_1', '15_1', '18_2', '20_1', '23_1', '24_1', '31_2', '33_2', '34_1', '36_1', '37_1', '37_2'];
const docunet = process.env.DOCUNET;
const recordedCorners = {
  '5_2': [[1104, 1014], [2027, 982], [1980, 2719], [1048, 2723]],
  '11_1': [[797, 1358], [2230, 1256], [2361, 2669], [940, 2863]],
  '23_1': [[921, 1203], [2016, 1062], [2124, 2717], [921, 2769]],
};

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

(docunet ? it : it.skip)('records corners and previews on 16 DocUNet photos', () => {
  const output = resolve(__dirname, '../../look/cropcore');
  mkdirSync(output, { recursive: true });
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
      savePreview(image, corners, join(output, filename));
      const whole = corners.every(({ x, y }) => (x === 0 || x === w) && (y === 0 || y === h));
      return { id, size: [w, h], firstMs, medianMs, whole, corners: corners.map(({ x, y }) => [Math.round(x), Math.round(y)]) };
    } finally {
      image.dispose();
    }
  });
  console.log('DocUNet\n' + rows.map((row) => JSON.stringify(row)).join('\n'));
});

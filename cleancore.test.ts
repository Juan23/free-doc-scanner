/** @jest-environment @shopify/react-native-skia/jestEnv.js */
/// <reference types="jest" />
import type { Canvas as KitCanvas, CanvasKit as Kit } from 'canvaskit-wasm';
import { AlphaType, ColorType, Skia, type SkImage } from '@shopify/react-native-skia';

import { paperTest, prepareClean } from './cleancore';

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

// The wrapped Skia API has no font in Jest, but CanvasKit's own default typeface draws real text.
function drawnPhoto(width: number, height: number, draw: (canvas: KitCanvas, kit: Kit) => void): SkImage {
  const kit = (globalThis as unknown as { CanvasKit: Kit }).CanvasKit;
  const surface = kit.MakeSurface(width, height)!;
  draw(surface.getCanvas(), kit);
  const snapshot = surface.makeImageSnapshot();
  const data = Skia.Data.fromBytes(snapshot.encodeToBytes(kit.ImageFormat.PNG)!);
  const photo = Skia.Image.MakeImageFromEncoded(data)!;
  data.dispose();
  snapshot.delete();
  surface.delete();
  return photo;
}

function drawLines(canvas: KitCanvas, kit: Kit, text: string, ys: number[], [r, g, b]: number[], size: number, x = 30) {
  const paint = new kit.Paint();
  const typeface = kit.Typeface.GetDefault();
  const font = new kit.Font(typeface, size);
  paint.setAntiAlias(true);
  paint.setColor(kit.Color(r, g, b));
  for (const y of ys) canvas.drawText(text, x, y, paint, font);
  font.delete();
  typeface?.delete();
  paint.delete();
}

function cleaned(photo: SkImage, check: (output: SkImage) => void, gray = false) {
  const prepared = prepareClean(photo);
  const output = prepared.draw(photo, 1, gray, { gpu: false });
  try {
    check(output);
  } finally {
    output.dispose();
    prepared.dispose();
  }
}

function darkestLuma(image: SkImage, top: number, bottom: number): number {
  let darkest = 255;
  for (let y = top; y < bottom; y++) {
    for (let x = 30; x < 330; x++) darkest = Math.min(darkest, luma(...(Array.from(pixel(image, x, y).slice(0, 3)) as [number, number, number])));
  }
  return darkest;
}

const channelGap = (a: Uint8Array, b: Uint8Array) => Math.max(...[0, 1, 2].map(c => Math.abs(a[c] - b[c])));

it('keeps Clean from leaving blocks on an even blue background around a picture', () => {
  const photo = drawnPhoto(360, 360, (canvas, kit) => {
    canvas.clear(kit.Color(135, 183, 207));
    const blossom = new kit.Paint();
    blossom.setColor(kit.Color(245, 231, 218));
    for (let y = 90; y <= 180; y += 10) {
      for (let x = 90; x <= 250; x += 10) canvas.drawCircle(x, y, 4, blossom);
    }
    blossom.delete();
    drawLines(canvas, kit, 'Book cover', [240], [55, 48, 45], 24);
  });
  try {
    cleaned(photo, output => expect(channelGap(pixel(output, 180, 285), pixel(output, 185, 135))).toBeLessThan(10));
  } finally {
    photo.dispose();
  }
});

it('whitens the paper around a photo but keeps the paper-coloured parts inside it', () => {
  const photo = drawnPhoto(360, 360, (canvas, kit) => {
    canvas.clear(kit.Color(236, 232, 226));
    const paint = new kit.Paint();
    paint.setColor(kit.Color(50, 60, 45));
    canvas.drawRect(kit.XYWHRect(100, 100, 150, 150), paint);
    paint.setColor(kit.Color(205, 201, 196));
    canvas.drawRect(kit.XYWHRect(168, 168, 14, 14), paint);
    paint.delete();
  });
  try {
    cleaned(photo, output => {
      expect(Math.min(...pixel(output, 97, 175).slice(0, 3))).toBeGreaterThan(250);
      expect(Math.max(...pixel(output, 175, 175).slice(0, 3))).toBeLessThan(225);
    });
  } finally {
    photo.dispose();
  }
});

it('draws no dark ring around a picture on tinted paper', () => {
  // The blurred edge mixes picture and paper colour and dips 12 before the paper turns white; a rim left in paper colour dips 35.
  const visibleStep = 16;
  const photo = drawnPhoto(360, 360, (canvas, kit) => {
    canvas.clear(kit.Color(135, 183, 207));
    const disc = new kit.Paint();
    disc.setAntiAlias(true);
    disc.setColor(kit.Color(228, 206, 198));
    // A phone photo blurs edges over a few pixels, which is where a rim shows.
    const blur = kit.MaskFilter.MakeBlur(kit.BlurStyle.Normal, 3, true);
    disc.setMaskFilter(blur);
    canvas.drawCircle(180, 180, 60, disc);
    blur.delete();
    disc.delete();
  });
  try {
    for (const gray of [false, true]) {
      cleaned(photo, output => {
        const lumaAt = (x: number) => luma(...(Array.from(pixel(output, x, 180).slice(0, 3)) as [number, number, number]));
        const inside = lumaAt(180);
        for (let x = 225; x <= 260; x++) expect(lumaAt(x)).toBeGreaterThan(inside - visibleStep);
      }, gray);
    }
  } finally {
    photo.dispose();
  }
});

it('keeps a saturated green receipt green and even, with dark text', () => {
  const lines = [120, 150, 180, 210, 240, 270, 300, 330, 360, 390, 420];
  const photo = drawnPhoto(360, 560, (canvas, kit) => {
    canvas.clear(kit.Color(12, 148, 36));
    drawLines(canvas, kit, '2 TWIST DONUT   54,000', lines, [4, 40, 10], 22);
  });
  try {
    cleaned(photo, output => {
      const margin = pixel(output, 180, 500);
      const betweenLines = pixel(output, 200, 128);
      for (const [red, green, blue] of [margin, betweenLines]) expect(green - Math.max(red, blue)).toBeGreaterThan(80);
      expect(channelGap(margin, betweenLines)).toBeLessThan(12);
      // The raw ink is 30.
      expect(darkestLuma(output, 104, 121)).toBeLessThan(20);
    });
  } finally {
    photo.dispose();
  }
});

it('whitens white paper under warm or cool light and keeps its text dark', () => {
  for (const light of [[236, 200, 160], [180, 203, 238]]) {
    const photo = drawnPhoto(360, 480, (canvas, kit) => {
      canvas.clear(kit.Color(light[0], light[1], light[2]));
      drawLines(canvas, kit, 'Payment received', [220, 260], [55, 50, 50], 24);
    });
    try {
      cleaned(photo, output => {
        const [red, green, blue] = pixel(output, 180, 160);
        expect(Math.min(red, green, blue)).toBeGreaterThan(240);
        expect(Math.max(red, green, blue) - Math.min(red, green, blue)).toBeLessThan(5);
        expect(darkestLuma(output, 200, 225)).toBeLessThan(60);
      });
    } finally {
      photo.dispose();
    }
  }
});

it('whitens tinted paper across a diagonal shadow and keeps the text dark', () => {
  const width = 3024;
  const height = 4032;
  const photo = shadowedPage(width, height);
  const prepared = prepareClean(photo);
  const output = prepared.draw(photo, 1, false);
  try {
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
    prepared.dispose();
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
  const prepared = prepareClean(photo);
  const output = prepared.draw(photo, 1, false);
  try {
    expect([...pixel(output, 28, 250)]).toEqual([255, 255, 255, 255]);
    expect([...pixel(output, 300, 765)]).toEqual([255, 255, 255, 255]);
    expect([...pixel(output, 300, 720)]).toEqual([170, 62, 39, 255]);
    expect([...pixel(output, 70, 250)]).toEqual([255, 255, 255, 255]);
    expect(pixel(output, 210, 241)[0]).toBeLessThan(70);
  } finally {
    output.dispose();
    prepared.dispose();
    photo.dispose();
    paint.dispose();
    surface.dispose();
  }
});

it('keeps Clean Normal from whitening pale grey print into the paper', () => {
  const kit = (globalThis as unknown as { CanvasKit: Kit }).CanvasKit;
  const surface = kit.MakeSurface(600, 800)!;
  const canvas = surface.getCanvas();
  const paint = new kit.Paint();
  const typeface = kit.Typeface.GetDefault();
  const font = new kit.Font(typeface, 28);
  canvas.clear(kit.Color(225, 225, 225));
  paint.setAntiAlias(true);
  paint.setColor(kit.Color(150, 150, 150));
  canvas.drawText('Payment due within 30 days', 60, 240, paint, font);
  paint.setColor(kit.Color(170, 170, 170));
  canvas.drawText('Payment due within 30 days', 60, 280, paint, font);
  const snapshot = surface.makeImageSnapshot();
  const data = Skia.Data.fromBytes(snapshot.encodeToBytes(kit.ImageFormat.PNG)!);
  const photo = Skia.Image.MakeImageFromEncoded(data)!;
  data.dispose();
  snapshot.delete();
  font.delete();
  typeface?.delete();
  paint.delete();
  surface.delete();
  const prepared = prepareClean(photo);
  const output = prepared.draw(photo, 1, false);
  try {
    const area = { width: 480, height: 80, colorType: ColorType.RGBA_8888, alphaType: AlphaType.Unpremul };
    const original = photo.readPixels(60, 210, area) as Uint8Array;
    const cleaned = output.readPixels(60, 210, area) as Uint8Array;
    let darkInkPixels = 0;
    let lightestDarkInk = 0;
    for (let i = 0; i < original.length; i += 4) {
      if (original[i] >= 150 && original[i] < 160) {
        darkInkPixels++;
        lightestDarkInk = Math.max(lightestDarkInk, cleaned[i]);
      }
    }
    const paper = pixel(output, 60, 200)[0];
    expect(darkInkPixels).toBeGreaterThan(100);
    expect(paper).toBeGreaterThanOrEqual(250);
    expect(paper - lightestDarkInk).toBeGreaterThan(40);
  } finally {
    output.dispose();
    prepared.dispose();
    photo.dispose();
  }
});

// Mistakes caught: printed grey left out of the picture mask (every row), cleaned as open paper (the row at paperTest),
// or taken for a cast shadow because of the dark labels printed inside it.
it.each([
  { share: 0.48, labels: false },
  { share: paperTest, labels: false },
  { share: 0.5, labels: true },
])('keeps a wide grey band at $share of the paper grey and in one piece at Clean Normal (dark labels: $labels)', ({ share, labels }) => {
  const paper = 235;
  const band = Math.round(paper * share);
  const photo = drawnPhoto(600, 800, (canvas, kit) => {
    canvas.clear(kit.Color(paper, paper, paper));
    drawLines(canvas, kit, 'Itemized deductions', [120, 160], [40, 40, 40], 28);
    const paint = new kit.Paint();
    paint.setColor(kit.Color(band, band, band));
    canvas.drawRect(kit.XYWHRect(300, 220, 240, 480), paint);
    paint.delete();
    if (labels) drawLines(canvas, kit, 'Line 12a', [260, 340, 420, 500, 580, 660], [40, 40, 40], 20, 310);
  });
  try {
    cleaned(photo, output => {
      const tones: number[] = [];
      for (let y = 230; y < 690; y += 10) {
        for (let x = 430; x < 530; x += 10) tones.push(luma(...(Array.from(pixel(output, x, y).slice(0, 3)) as [number, number, number])));
      }
      expect(Math.max(...tones)).toBeLessThan(180);
      expect(Math.max(...tones) - Math.min(...tones)).toBeLessThan(30);
    });
  } finally {
    photo.dispose();
  }
});

// Mistake caught: white entry boxes shut inside a printed grey panel kept at the photo's paper tone.
it('whitens the white boxes of a grey panel at Clean Normal', () => {
  const paper = 235;
  const panel = Math.round(paper * 0.5);
  const boxes = [260, 360, 460];
  const photo = drawnPhoto(600, 800, (canvas, kit) => {
    canvas.clear(kit.Color(paper, paper, paper));
    drawLines(canvas, kit, 'Itemized deductions', [120, 160], [40, 40, 40], 28);
    const paint = new kit.Paint();
    paint.setColor(kit.Color(panel, panel, panel));
    canvas.drawRect(kit.XYWHRect(60, 220, 480, 340), paint);
    paint.setColor(kit.Color(paper, paper, paper));
    for (const y of boxes) canvas.drawRect(kit.XYWHRect(300, y, 200, 30), paint);
    paint.delete();
  });
  try {
    cleaned(photo, output => {
      for (const y of boxes) {
        for (const x of [320, 400, 480]) expect(Math.min(...pixel(output, x, y + 15).slice(0, 3))).toBeGreaterThan(250);
        expect(pixel(output, 200, y)[0]).toBeLessThan(180);
      }
    });
  } finally {
    photo.dispose();
  }
});

// Mistake caught: a phone's sharp shadow across lines of text taken for printed grey and kept as a grey block.
it('whitens a sharp phone shadow across a receipt at Clean Normal', () => {
  const lines = Array.from({ length: 20 }, (_, k) => 100 + 34 * k);
  const photo = drawnPhoto(600, 800, (canvas, kit) => {
    canvas.clear(kit.Color(236, 233, 229));
    drawLines(canvas, kit, '1 FISH & CHIPS     214,000', lines, [40, 40, 40], 26);
    const shadow = new kit.Paint();
    shadow.setAntiAlias(true);
    shadow.setColor(kit.Color(0, 0, 0, 0.45));
    canvas.drawRRect(kit.RRectXY(kit.LTRBRect(120, 380, 480, 760), 40, 40), shadow);
    shadow.delete();
  });
  try {
    cleaned(photo, output => {
      for (const y of lines.filter(y => y > 420 && y < 740)) {
        for (const x of [200, 300, 400]) expect(Math.min(...pixel(output, x, y + 10).slice(0, 3))).toBeGreaterThan(235);
      }
    });
  } finally {
    photo.dispose();
  }
});

it('keeps a pale thin line at Clean Normal', () => {
  const visibleStep = 12;
  const photo = drawnPhoto(600, 800, (canvas, kit) => {
    canvas.clear(kit.Color(230, 230, 230));
    const rule = new kit.Paint();
    rule.setColor(kit.Color(205, 205, 205));
    canvas.drawRect(kit.XYWHRect(60, 400, 480, 2), rule);
    rule.delete();
  });
  try {
    cleaned(photo, output => {
      const paper = pixel(output, 300, 300)[0];
      expect(paper).toBeGreaterThanOrEqual(250);
      expect(paper - pixel(output, 300, 400)[0]).toBeGreaterThanOrEqual(visibleStep);
    });
  } finally {
    photo.dispose();
  }
});

it('keeps Clean Normal from fading pale grey print ten percent darker than the paper', () => {
  const photo = drawnPhoto(600, 800, (canvas, kit) => {
    canvas.clear(kit.Color(230, 230, 230));
    drawLines(canvas, kit, '120 Park Avenue, New York', [260, 286, 312], [207, 207, 207], 22, 60);
  });
  try {
    cleaned(photo, output => {
      const paper = pixel(output, 300, 160)[0];
      expect(paper).toBeGreaterThanOrEqual(250);
      expect(paper - darkestLuma(output, 240, 320)).toBeGreaterThanOrEqual(20);
    });
  } finally {
    photo.dispose();
  }
});

it('whitens at Clean Strong the pale grey that Normal keeps as print', () => {
  const photo = drawnPhoto(600, 800, (canvas, kit) => {
    canvas.clear(kit.Color(230, 230, 230));
    drawLines(canvas, kit, '120 Park Avenue, New York', [260, 286, 312], [207, 207, 207], 22, 60);
  });
  const prepared = prepareClean(photo);
  const output = prepared.draw(photo, 2, false, { gpu: false });
  try {
    expect(pixel(output, 300, 160)[0] - darkestLuma(output, 240, 320)).toBeLessThan(8);
  } finally {
    output.dispose();
    prepared.dispose();
    photo.dispose();
  }
});

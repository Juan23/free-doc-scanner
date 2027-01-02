/// <reference types="jest" />
import type { Canvas as KitCanvas, CanvasKit as Kit } from 'canvaskit-wasm';
import { Skia, type SkImage } from '@shopify/react-native-skia';

export function shadowedPage(width: number, height: number): SkImage {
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

// The wrapped Skia API has no font in Jest, but CanvasKit's own default typeface draws real text.
export function drawnPhoto(width: number, height: number, draw: (canvas: KitCanvas, kit: Kit) => void): SkImage {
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

export function drawLines(canvas: KitCanvas, kit: Kit, text: string, ys: number[], [r, g, b]: number[], size: number, x = 30) {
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

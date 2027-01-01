import { Skia, type SkImage } from '@shopify/react-native-skia';
import type { CanvasKit } from 'canvaskit-wasm';

export function scene(desk: 'black' | 'brown' | 'wood' | 'white' | 'red footer' | 'shadow', width = 900, height = 1200) {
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

export function decode(bytes: Uint8Array): SkImage {
  const data = Skia.Data.fromBytes(bytes);
  const image = Skia.Image.MakeImageFromEncoded(data);
  data.dispose();
  if (!image) throw new Error('Could not decode JPEG');
  return image;
}

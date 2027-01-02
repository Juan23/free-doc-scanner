/// <reference types="jest" />
import { ImageFormat, Skia, TileMode } from '@shopify/react-native-skia';

const { readFileSync } = jest.requireActual('fs');

// The wrapped Skia API has no font in Jest, but CanvasKit's own default typeface draws real text.
const CanvasKit = (globalThis as any).CanvasKit;

const W = 1200;
const H = 1600;

const LETTER = `Dear Ms Holloway,

Thank you for your letter of the third of June and for the copies of the
signed lease. I have checked them against the draft we agreed in May, and
apart from the date of the first payment everything is as it should be.
The keys can be collected from our office on Friday morning, or we can post
them to you by recorded delivery if that would be more convenient.

Please note that the boiler was serviced last month and the certificate is
enclosed. The meter readings were taken on the day the previous tenants left
and are shown on the attached sheet. If anything in the flat is not working
when you move in, write to us or telephone the office and we will arrange a
repair as quickly as we can.

The deposit has been placed with the protection scheme, which will write to
you directly within thirty days. Keep that letter safe, as you will need the
reference number when the tenancy comes to an end.

We hope you will be happy in your new home, and we look forward to hearing
from you.

Yours sincerely,

Jonathan Fairbanks
Lettings Manager`;

/** With `flush`, justifies each line to that x-coordinate. */
export function letter(turns = 0, text = LETTER, flush?: number): Uint8Array {
  const [w, h] = turns % 2 ? [H, W] : [W, H];
  const surface = CanvasKit.MakeSurface(w, h);
  const canvas = surface.getCanvas();
  canvas.translate(w / 2, h / 2);
  canvas.rotate(turns * 90, 0, 0);
  canvas.translate(-W / 2, -H / 2);
  const paper = new CanvasKit.Paint();
  for (let x = 0; x < W; x += 10) {
    const shade = Math.round((36 * x) / W);
    paper.setColor(CanvasKit.Color(236 - shade, 230 - shade, 214 - shade));
    canvas.drawRect(CanvasKit.XYWHRect(x, 0, 10, H), paper);
  }
  const ink = new CanvasKit.Paint();
  ink.setColor(CanvasKit.Color(30, 30, 40));
  ink.setAntiAlias(true);
  const font = new CanvasKit.Font(CanvasKit.Typeface.GetDefault(), 22);
  const width = (s: string): number => font.getGlyphWidths(font.getGlyphIDs(s)).reduce((a: number, b: number) => a + b, 0);
  text.split('\n').forEach((line, i) => {
    const words = line.split(' ');
    const space = flush && words.length > 1 ? (flush - 110 - width(words.join(''))) / (words.length - 1) : width(' ');
    let x = 110;
    for (const word of words) {
      canvas.drawText(word, x, 160 + i * 36, ink, font);
      x += width(word) + space;
    }
  });
  return surface.makeImageSnapshot().encodeToBytes(CanvasKit.ImageFormat.JPEG, 92);
}

export function landscape(): Uint8Array {
  const surface = Skia.Surface.Make(W, H)!;
  const canvas = surface.getCanvas();
  const sky = Skia.Paint();
  for (let y = 0; y < H; y += 10) {
    const t = y / H;
    sky.setColor(Skia.Color(`rgb(${Math.round(120 + 120 * t)},${Math.round(170 + 60 * t)},${Math.round(230 - 30 * t)})`));
    canvas.drawRect(Skia.XYWHRect(0, y, W, 10), sky);
  }
  const blob = Skia.Paint();
  blob.setImageFilter(Skia.ImageFilter.MakeBlur(12, 12, TileMode.Clamp, null));
  blob.setColor(Skia.Color('rgb(250,220,120)'));
  canvas.drawCircle(850, 400, 120, blob);
  blob.setColor(Skia.Color('rgb(40,90,50)'));
  canvas.drawOval(Skia.XYWHRect(-300, 900, 1100, 900), blob);
  blob.setColor(Skia.Color('rgb(30,60,40)'));
  canvas.drawOval(Skia.XYWHRect(400, 1000, 1200, 900), blob);
  return surface.makeImageSnapshot().encodeToBytes(ImageFormat.JPEG, 92);
}

// Justified text: its full stops and commas still sit on the baseline.
export const ARTICLE = Array.from({ length: 34 }, (_, i) => [
  'The new bridge across the river was opened on Saturday morning, after almost',
  'three years of work. Hundreds of people walked over it before the first cars',
  'were allowed on, and a brass band played on the north bank. The old bridge,',
  'which was built in the eighteen sixties, will be kept for walkers and bicycles.',
][i % 4]).join('\n');

// The first two quarter turns yield three detected stops each. Zero and three turns yield only two.
export const FEW_STOPS = LETTER.replace(/,/g, '')
  .split('.')
  .map((part, i, parts) => part + (i % 2 === 0 && i < parts.length - 1 ? '.' : ''))
  .join('');

export const LARGE_LINES = [
  'Thank you for your letter of the third of June and for the copies of the',
  'signed lease. I have checked them against the draft we agreed in May, and',
  'apart from the date of the first payment everything is as it should be.',
  'The keys can be collected from our office on Friday morning, or we can post',
  'them to you by recorded delivery if that would be more convenient. Please',
];

let letterSurface: any;

// The phone-sized fixture exercises text too small for the first orientation pass.
export function largeLetter(turns: number, fontSize = 28, lines = LARGE_LINES, fontFile?: string, rtl = false): Uint8Array {
  const size = 3024;
  // CanvasKit's software surfaces are not freed by delete(), so one is reused: made per page, 60 pages exhaust the heap.
  letterSurface ??= CanvasKit.MakeSurface(size, size);
  const canvas = letterSurface.getCanvas();
  canvas.save();
  canvas.translate(size / 2, size / 2);
  canvas.rotate(turns * 90, 0, 0);
  canvas.translate(-size / 2, -size / 2);
  canvas.clear(CanvasKit.Color(236, 230, 214));
  const ink = new CanvasKit.Paint();
  ink.setColor(CanvasKit.Color(30, 30, 40));
  ink.setAntiAlias(true);
  const data = fontFile ? readFileSync(fontFile) : null;
  const face = data ? CanvasKit.Typeface.MakeFreeTypeFaceFromData(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)) : CanvasKit.Typeface.GetDefault();
  const font = new CanvasKit.Font(face, fontSize);
  for (let i = 0, y = 300; y < size - 300; i++, y += Math.round((45 * fontSize) / 28)) {
    const stored = lines[i % lines.length];
    // drawText lays glyphs out left to right, so right-to-left text is reversed to read as printed.
    const line = rtl ? [...stored].reverse().join('') : stored;
    const width = font.getGlyphWidths(font.getGlyphIDs(line)).reduce((a: number, b: number) => a + b, 0);
    canvas.drawText(line, rtl ? size - 250 - width : 250, y, ink, font);
  }
  canvas.restore();
  const snapshot = letterSurface.makeImageSnapshot();
  const bytes = snapshot.encodeToBytes(CanvasKit.ImageFormat.JPEG, 92);
  for (const o of [snapshot, ink, font, face]) o.delete();
  return bytes;
}

// Capitals all stand on the baseline and reach the same height, so strokes alone can't tell which
// way is up; strong baseline commas still orient a list, while unpunctuated capitals stay as they are.
export const LIST = Array.from({ length: 30 }, (_, i) => `ITEM ${i}: SALT, RICE, OATS, MILK, TEA, SOAP, CORN, OIL, NUTS, EGGS, HAM,`).join('\n');
export const PLAIN_LIST = Array.from({ length: 30 }, (_, i) => `ITEM ${i}: SALT RICE OATS MILK TEA SOAP CORN OIL NUTS EGGS HAM`).join('\n');

// Upright Russian has more descenders (р у д ц щ ф) than ascenders, so it leans the way upside-down
// Latin does. CanvasKit's default typeface has Cyrillic.
export const RUSSIAN = Array.from({ length: 38 }, (_, i) => [
  'Мы получили ваше письмо и благодарим за интерес к нашей работе. К сожалению, в',
  'этом году мы не сможем принять участие в выставке, потому что наша группа',
  'занята подготовкой нового проекта. Однако мы будем рады встретиться с вами в',
  'другое время и обсудить возможное сотрудничество. Пожалуйста, сообщите, какие',
  'дни вам удобны, и мы постараемся найти подходящее время для встречи в нашем',
][i % 5]).join('\n');

/** Models a right-to-left script whose word-final yod can look like a full stop upside down. */
export function blocks(
  turns: number,
  { finalYodsEvery = 7, yodsEvery = 0, stopsEvery = 0, pointsEvery = 0, tallEvery = 13, spaced = false, bars = false, gaps = [0, 0] } = {},
): Uint8Array {
  const [w, h] = turns % 2 ? [H, W] : [W, H];
  const surface = CanvasKit.MakeSurface(w, h);
  const canvas = surface.getCanvas();
  canvas.clear(CanvasKit.Color(236, 230, 214));
  canvas.translate(w / 2, h / 2);
  canvas.rotate(turns * 90, 0, 0);
  canvas.translate(-W / 2, -H / 2);
  const ink = new CanvasKit.Paint();
  ink.setColor(CanvasKit.Color(30, 30, 40));
  const box = (x: number, y: number, width: number, height: number) => canvas.drawRect(CanvasKit.XYWHRect(x, y, width, height), ink);
  const [left, right] = spaced ? [9, 9] : gaps;
  const yod = (x: number, top: number) => box(x, top, 4, 6);
  const wordGapPx = 12;
  let k = 0;
  let word = 0;
  for (let top = 140; top < H - 120; top += 38) {
    // Each line starts a little further in, so letters don't line up down the page.
    for (let x = 1090 - ((top * 7) % 30); x > 140; word++) {
      x -= wordGapPx;
      for (let letter = 0; letter < 2 + (word % 5); letter++, k++) {
        if (yodsEvery && k % yodsEvery === 2) {
          x -= 4 + right;
          yod(x, top);
          x -= left;
        } else {
          const up = k % tallEvery === 4 ? 7 : 0;
          const down = k % 3 === 1 ? 8 : 0;
          x -= 11;
          if (bars) {
            box(x, top, 11, 3);
            box(x, top, 3, 14);
            box(x + 8, top - up, 3, up + 14 + down);
          } else box(x, top - up, 11, up + 14 + down);
          if (pointsEvery && !down && k % pointsEvery === 0) box(x + 4, top + 17, 3, 3);
        }
        x -= 3;
      }
      if (word % finalYodsEvery === 0) {
        x -= 4 + right;
        yod(x, top);
      }
      if (stopsEvery && word % stopsEvery === 0) {
        x -= 7;
        box(x, top + 10, 4, 4);
      }
    }
  }
  return surface.makeImageSnapshot().encodeToBytes(CanvasKit.ImageFormat.JPEG, 92);
}

export const RIGHT_TO_LEFT_PAGES: [string, Parameters<typeof blocks>[1]][] = [
  ['with yods inside words too', { yodsEvery: 4 }],
  ['with full stops', { stopsEvery: 6 }],
  // As when blur joins vowel points to their letters and hides the yods inside words.
  ["with yods only ending words, its letters heavy at the top as Hebrew's are", { bars: true }],
  ['with yods alone between wide gaps, as in a typewriter font', { spaced: true }],
  // The gap before each yod is more than twice and less than three times the one after: neither a full stop's nor alone.
  ['with yods between letters, a space on one side more than twice the other and no yods ending words', { yodsEvery: 13, finalYodsEvery: 1000, gaps: [17, 6] }],
  ['with nothing sticking up', { tallEvery: 0 }],
  ["with vowel points, its letters heavy at the top as Hebrew's are", { pointsEvery: 3, tallEvery: 5, bars: true }],
];

/** Text in the top left quadrant turned by `quadrantTurn`, and a few lines upside down in the middle. */
export function quadrantPage(quadrantTurn: number): Uint8Array {
  const size = 3024;
  letterSurface ??= CanvasKit.MakeSurface(size, size);
  const canvas = letterSurface.getCanvas();
  canvas.clear(CanvasKit.Color(236, 230, 214));
  const ink = new CanvasKit.Paint();
  ink.setColor(CanvasKit.Color(30, 30, 40));
  ink.setAntiAlias(true);
  const face = CanvasKit.Typeface.GetDefault();
  const font = new CanvasKit.Font(face, 22);
  canvas.save();
  // An upside-down block turns about its own centre, which keeps it clear of the page's edge and middle.
  const [pivotX, pivotY] = quadrantTurn === 2 ? [650, 410] : [400, 400];
  canvas.rotate(quadrantTurn * 90, pivotX, pivotY);
  for (let i = 0, y = 120; y < 700; i++, y += 35) {
    canvas.drawText(LARGE_LINES[i % LARGE_LINES.length], 100, y, ink, font);
  }
  canvas.restore();
  canvas.save();
  canvas.translate(size / 2, size / 2);
  canvas.rotate(180, 0, 0);
  canvas.translate(-size / 2, -size / 2);
  for (let i = 0; i < 4; i++) {
    canvas.drawText(LARGE_LINES[i], 900, 1450 + i * 35, ink, font);
  }
  canvas.restore();
  const snapshot = letterSurface.makeImageSnapshot();
  const bytes = snapshot.encodeToBytes(CanvasKit.ImageFormat.JPEG, 92);
  for (const o of [snapshot, ink, font, face]) o.delete();
  return bytes;
}

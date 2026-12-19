/**
 * @jest-environment @shopify/react-native-skia/jestEnv.js
 */
/// <reference types="jest" />
import { ImageFormat, Skia, TileMode } from '@shopify/react-native-skia';
import { File } from 'expo-file-system';

import { cleanPages } from './clean';
import { cropPage } from './crop';
import { heldPhoto, listScans } from './scans';
import { readUpright, rotatePage, type RotationSession } from './upright';

// Real Skia (CanvasKit) does the pixel work; only the files are in memory.
const { existsSync, readFileSync } = jest.requireActual('fs');
const mockFiles = new Map<string, Uint8Array>();

jest.mock('@shopify/react-native-skia', () =>
  jest.requireActual('@shopify/react-native-skia/lib/module/mock').Mock((globalThis as any).CanvasKit),
);

jest.mock('expo-file-system', () => {
  const times = new WeakMap<Uint8Array, number>();
  let nextTime = 0;
  class File {
    uri: string;
    constructor(parent: string | { uri: string }, name?: string) {
      const uri = typeof parent === 'string' ? parent : parent.uri;
      this.uri = name === undefined ? uri : `${uri}/${name}`;
    }
    get name() {
      return this.uri.split('/').pop()!;
    }
    get exists() {
      return mockFiles.has(this.uri);
    }
    info() {
      const bytes = mockFiles.get(this.uri);
      if (!bytes) return { exists: false };
      if (!times.has(bytes)) times.set(bytes, ++nextTime);
      return { exists: true, size: bytes.length, modificationTime: times.get(bytes) };
    }
    async bytes() {
      const b = mockFiles.get(this.uri);
      if (!b) throw new Error('not found');
      return b;
    }
    textSync() {
      const b = mockFiles.get(this.uri);
      if (!b) throw new Error('not found');
      return String.fromCharCode(...b);
    }
    async write(b: Uint8Array) {
      mockFiles.set(this.uri, b);
    }
    create() {
      if (this.exists) throw new Error('file already exists');
      this.writeSync('');
    }
    writeSync(text: string) {
      mockFiles.set(this.uri, Uint8Array.from(text, c => c.charCodeAt(0)));
    }
    delete() {
      mockFiles.delete(this.uri);
    }
    async move(dest: File, options?: { overwrite?: boolean }) {
      if (mockFiles.has(dest.uri) && !options?.overwrite) throw new Error('destination exists');
      mockFiles.set(dest.uri, mockFiles.get(this.uri)!);
      mockFiles.delete(this.uri);
      this.uri = dest.uri;
    }
    async copy(dest: File) {
      mockFiles.set(dest.uri, mockFiles.get(this.uri)!);
    }
    rename(name: string) {
      const to = this.uri.replace(/[^/]+$/, name);
      if (mockFiles.has(to)) throw new Error('destination exists');
      mockFiles.set(to, mockFiles.get(this.uri)!);
      mockFiles.delete(this.uri);
      this.uri = to;
    }
  }
  class Directory {
    uri: string;
    constructor(...parts: (string | { uri: string })[]) {
      this.uri = parts.map(part => typeof part === 'string' ? part : part.uri).join('/');
    }
    get name() {
      return this.uri.split('/').pop()!;
    }
    get exists() {
      return [...mockFiles.keys()].some(uri => uri.startsWith(`${this.uri}/`));
    }
    list() {
      const children = new Set([...mockFiles.keys()]
        .filter(uri => uri.startsWith(`${this.uri}/`))
        .map(uri => uri.slice(this.uri.length + 1).split('/')[0]));
      return [...children].map(name => {
        const uri = `${this.uri}/${name}`;
        return mockFiles.has(uri) ? new File(uri) : new Directory(uri);
      });
    }
  }
  return { File, Directory, Paths: { document: 'file:///doc' } };
});

beforeEach(() => mockFiles.clear());

const PAGE = 'file:///doc/scans/1/p1.jpg';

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

/**
 * A photographed letter, turned clockwise by `turns` quarter turns: tinted paper, a little shadow at one side.
 * With `flush`, each line's words are spread to end at that x, as in justified text.
 */
function letter(turns = 0, text = LETTER, flush?: number): Uint8Array {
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

/** A photo with no writing in it: sky, a sun and dark hills. */
function landscape(): Uint8Array {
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

const decode = (bytes: Uint8Array) => Skia.Image.MakeImageFromEncoded(Skia.Data.fromBytes(bytes))!;

/** Keeps the whole photo at PAGE as its page, as the app does where no page is found: cropPage stands it upright. */
async function keepWholePhoto(): Promise<void> {
  const image = decode(mockFiles.get(PAGE)!);
  const [w, h] = [image.width(), image.height()];
  image.dispose();
  await cropPage(PAGE, [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }], PAGE);
}

// The page still holds these very bytes, so it was not rewritten. (A failing toBe would print a whole page.)
const untouched = (bytes: Uint8Array) => mockFiles.get(PAGE) === bytes;

function luma(bytes: Uint8Array): { width: number; height: number; at: (x: number, y: number) => number } {
  const image = decode(bytes);
  const width = image.width();
  const height = image.height();
  const px = image.readPixels(0, 0, { width, height, colorType: 4, alphaType: 3 }) as Uint8Array;
  image.dispose();
  return { width, height, at: (x, y) => (px[(y * width + x) * 4] + px[(y * width + x) * 4 + 1] + px[(y * width + x) * 4 + 2]) / 3 };
}

/** Mean brightness difference per pixel between two pictures of the same size. */
function difference(a: Uint8Array, b: Uint8Array): number {
  const la = luma(a);
  const lb = luma(b);
  expect([la.width, la.height]).toEqual([lb.width, lb.height]);
  let sum = 0;
  for (let y = 0; y < la.height; y += 2) for (let x = 0; x < la.width; x += 2) sum += Math.abs(la.at(x, y) - lb.at(x, y));
  return sum / ((la.width / 2) * (la.height / 2));
}

it.each([1, 2, 3])('turns a letter photographed %i quarter turns clockwise upright, in place', async (turns) => {
  mockFiles.set(PAGE, letter(turns));

  await keepWholePhoto();

  expect([...mockFiles.keys()]).toEqual([PAGE]);
  expect(difference(mockFiles.get(PAGE)!, letter())).toBeLessThan(3);
}, 30000);

it('leaves an upright letter untouched', async () => {
  const page = letter();
  mockFiles.set(PAGE, page);

  await keepWholePhoto();

  expect(untouched(page)).toBe(true);
}, 30000);

// Justified text: its full stops and commas still sit on the baseline.
const ARTICLE = Array.from({ length: 34 }, (_, i) => [
  'The new bridge across the river was opened on Saturday morning, after almost',
  'three years of work. Hundreds of people walked over it before the first cars',
  'were allowed on, and a brass band played on the north bank. The old bridge,',
  'which was built in the eighteen sixties, will be kept for walkers and bicycles.',
][i % 4]).join('\n');

it.each([1, 2, 3])('turns justified text turned %i quarter turns clockwise upright', async (turns) => {
  mockFiles.set(PAGE, letter(turns, ARTICLE, 1090));

  await keepWholePhoto();

  expect(difference(mockFiles.get(PAGE)!, letter(0, ARTICLE, 1090))).toBeLessThan(3);
}, 30000);

// A short page: half the letter's full stops and no commas. The detector finds three of them at 1 and
// 2 quarter turns and two at 0 and 3 (below the full-stop gate), so turn 3 is not a row.
const FEW_STOPS = LETTER.replace(/,/g, '')
  .split('.')
  .map((part, i, parts) => part + (i % 2 === 0 && i < parts.length - 1 ? '.' : ''))
  .join('');

it.each([1, 2])('turns a page with few full stops turned %i quarter turns clockwise upright', async (turns) => {
  mockFiles.set(PAGE, letter(turns, FEW_STOPS));

  await keepWholePhoto();

  expect(difference(mockFiles.get(PAGE)!, letter(0, FEW_STOPS))).toBeLessThan(3);
}, 30000);

const LARGE_LINES = [
  'Thank you for your letter of the third of June and for the copies of the',
  'signed lease. I have checked them against the draft we agreed in May, and',
  'apart from the date of the first payment everything is as it should be.',
  'The keys can be collected from our office on Friday morning, or we can post',
  'them to you by recorded delivery if that would be more convenient. Please',
];

let letterSurface: any;

/**
 * A letter in `fontSize` px type on a 3024 x 3024 photo, as large as a phone's, turned clockwise by
 * `turns` quarter turns. It is read on a copy 1000 px long, where 28 px strokes are about 1 px thick.
 */
function largeLetter(turns: number, fontSize = 28, lines = LARGE_LINES, fontFile?: string, rtl = false): Uint8Array {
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
const LIST = Array.from({ length: 30 }, (_, i) => `ITEM ${i}: SALT, RICE, OATS, MILK, TEA, SOAP, CORN, OIL, NUTS, EGGS, HAM,`).join('\n');
const PLAIN_LIST = Array.from({ length: 30 }, (_, i) => `ITEM ${i}: SALT RICE OATS MILK TEA SOAP CORN OIL NUTS EGGS HAM`).join('\n');

it('leaves an upright punctuated list in capitals untouched', async () => {
  const page = letter(0, LIST);
  mockFiles.set(PAGE, page);

  await keepWholePhoto();

  expect(untouched(page)).toBe(true);
}, 30000);

it.each([1, 2])('turns a punctuated list in capitals turned %i quarter turns upright by its baseline commas', async (turns) => {
  mockFiles.set(PAGE, letter(turns, LIST));

  await keepWholePhoto();

  expect(difference(mockFiles.get(PAGE)!, letter(0, LIST))).toBeLessThan(3);
}, 30000);

it('never turns a punctuated list in capitals turned 3 quarter turns the wrong way', async () => {
  const page = letter(3, LIST);
  mockFiles.set(PAGE, page);

  await keepWholePhoto();

  expect(untouched(page) || difference(mockFiles.get(PAGE)!, letter(0, LIST)) < 3).toBe(true);
}, 30000);

it.each([0, 1, 2, 3])('leaves an unpunctuated list in capitals as it is, however it is turned (%i)', async (turns) => {
  const page = letter(turns, PLAIN_LIST);
  mockFiles.set(PAGE, page);

  await keepWholePhoto();

  expect(untouched(page)).toBe(true);
}, 30000);

// Upright Russian has more descenders (р у д ц щ ф) than ascenders, so it leans the way upside-down
// Latin does. CanvasKit's default typeface has Cyrillic.
const RUSSIAN = Array.from({ length: 38 }, (_, i) => [
  'Мы получили ваше письмо и благодарим за интерес к нашей работе. К сожалению, в',
  'этом году мы не сможем принять участие в выставке, потому что наша группа',
  'занята подготовкой нового проекта. Однако мы будем рады встретиться с вами в',
  'другое время и обсудить возможное сотрудничество. Пожалуйста, сообщите, какие',
  'дни вам удобны, и мы постараемся найти подходящее время для встречи в нашем',
][i % 5]).join('\n');

it.each([0, 1, 2, 3])('never turns a page of Russian text the wrong way (%i)', async (turns) => {
  const page = letter(turns, RUSSIAN);
  mockFiles.set(PAGE, page);

  await keepWholePhoto();

  expect(untouched(page) || difference(mockFiles.get(PAGE)!, letter(0, RUSSIAN)) < 3).toBe(true);
}, 30000);

/**
 * A page in a made-up script of blocks, turned clockwise by `turns` quarter turns. Like Hebrew, its
 * letters hang down below the line more often than they stick up, and its smallest letter, like
 * Hebrew's yod, hangs from the top of the line: upside down, one ending a word looks like a full
 * stop. Read right to left, so a word ends at its left. A yod ends every `finalYodsEvery`th word;
 * with `yodsEvery`, yods also come between letters, and with `stopsEvery`, full stops end words.
 * With `pointsEvery`, a vowel point sits apart below letters, as in pointed Hebrew; `tallEvery`
 * sets how often a letter sticks up (0: never). With `spaced`, each yod stands alone between wide
 * gaps, as in a typewriter font, or with `gaps` [left, right], each yod has that many pixels of
 * space on its left and right. With `bars`, letters are a bar along the top on two stems, heavy
 * at the top as Hebrew's are, rather than solid blocks.
 */
function blocks(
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
  let k = 0;
  let word = 0;
  for (let top = 140; top < H - 120; top += 38) {
    // Each line starts a little further in, so letters don't line up down the page.
    for (let x = 1090 - ((top * 7) % 30); x > 140; word++) {
      x -= 12; // the space between words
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

describe.each([
  ['with yods inside words too', { yodsEvery: 4 }],
  ['with full stops', { stopsEvery: 6 }],
  // As when blur joins vowel points to their letters and hides the yods inside words.
  ["with yods only ending words, its letters heavy at the top as Hebrew's are", { bars: true }],
  ['with yods alone between wide gaps, as in a typewriter font', { spaced: true }],
  // The gap before each yod is more than twice and less than three times the one after: neither a full stop's nor alone.
  ['with yods between letters, a space on one side more than twice the other and no yods ending words', { yodsEvery: 13, finalYodsEvery: 1000, gaps: [17, 6] }],
  ['with nothing sticking up', { tallEvery: 0 }],
  ["with vowel points, its letters heavy at the top as Hebrew's are", { pointsEvery: 3, tallEvery: 5, bars: true }],
])('a page of a right-to-left script whose yods look like full stops upside down, %s,', (_, options) => {
  it.each([0, 1, 2, 3])('is never turned the wrong way (%i)', async (turns) => {
    const page = blocks(turns, options);
    mockFiles.set(PAGE, page);

    await keepWholePhoto();

    expect(untouched(page) || difference(mockFiles.get(PAGE)!, blocks(0, options)) < 3).toBe(true);
  }, 30000);
});

it.each([0, 1, 2, 3])('leaves a photo with no writing untouched, however it is turned (%i)', async (turns) => {
  mockFiles.set(PAGE, landscape());
  await rotatePage(PAGE, turns);
  const page = mockFiles.get(PAGE)!;

  await keepWholePhoto();

  expect(untouched(page)).toBe(true);
}, 30000);

// A 300 x 200 picture, white with a red square in its top-left corner.
function marked(): Uint8Array {
  const surface = Skia.Surface.Make(300, 200)!;
  const canvas = surface.getCanvas();
  canvas.drawColor(Skia.Color('white'));
  const paint = Skia.Paint();
  paint.setColor(Skia.Color('red'));
  canvas.drawRect(Skia.XYWHRect(0, 0, 40, 40), paint);
  return surface.makeImageSnapshot().encodeToBytes(ImageFormat.JPEG, 95);
}

const isRed = (bytes: Uint8Array, x: number, y: number) => {
  const image = decode(bytes);
  const pixels = image.readPixels(x, y, { width: 1, height: 1, colorType: 4, alphaType: 3 }) as Uint8Array | null;
  image.dispose();
  if (!pixels) return false;
  const [r, g, b] = pixels;
  return r > 200 && g < 60 && b < 60;
};

it.each([
  [1, 200, 300, [180, 20]],
  [2, 300, 200, [280, 180]],
  [3, 200, 300, [20, 280]],
  [-1, 200, 300, [20, 280]],
  [5, 200, 300, [180, 20]],
])('turns a page %i quarter turns clockwise, in place', async (turns, width, height, [x, y]) => {
  mockFiles.set(PAGE, marked());

  await rotatePage(PAGE, turns);

  expect([...mockFiles.keys()]).toEqual([PAGE]);
  const page = mockFiles.get(PAGE)!;
  expect([decode(page).width(), decode(page).height()]).toEqual([width, height]);
  expect(isRed(page, x, y)).toBe(true);
  expect(isRed(page, 20, 20)).toBe(false);
});

it('turns the untouched original along with the page, keeping at most one decoded image alive', async () => {
  const ORIGINAL = 'file:///doc/scans/1/o1.jpg';
  mockFiles.set(PAGE, marked());
  mockFiles.set(ORIGINAL, marked());
  let live = 0;
  let peak = 0;
  const origDecode = Skia.Image.MakeImageFromEncoded.bind(Skia.Image);
  const decodeSpy = jest.spyOn(Skia.Image, 'MakeImageFromEncoded').mockImplementation((data) => {
    const img = origDecode(data);
    if (img) {
      peak = Math.max(peak, ++live);
      const origDispose = img.dispose.bind(img);
      img.dispose = () => {
        live--;
        origDispose();
      };
    }
    return img;
  });

  try {
    await rotatePage(PAGE, 1);

    expect([peak, live]).toEqual([1, 0]);
  } finally {
    decodeSpy.mockRestore();
  }
  expect([decode(mockFiles.get(PAGE)!).width(), decode(mockFiles.get(PAGE)!).height()]).toEqual([200, 300]);
  expect(isRed(mockFiles.get(PAGE)!, 180, 20)).toBe(true);
  expect([decode(mockFiles.get(ORIGINAL)!).width(), decode(mockFiles.get(ORIGINAL)!).height()]).toEqual([200, 300]);
  expect(isRed(mockFiles.get(ORIGINAL)!, 180, 20)).toBe(true);
}, 30000);

it.each([false, true])('uses the starting JPEGs for every turn and restores their bytes (paired: %s)', async (paired) => {
  const ORIGINAL = 'file:///doc/scans/1/o1.jpg';
  const page = marked();
  const original = paired ? landscape() : undefined;
  const sources = original ? [[PAGE, page], [ORIGINAL, original]] as const : [[PAGE, page]] as const;
  for (const [uri, bytes] of sources) mockFiles.set(uri, bytes);
  await rotatePage(PAGE, 3);
  const singleTurn = sources.map(([uri]) => mockFiles.get(uri));
  for (const [uri, bytes] of sources) mockFiles.set(uri, bytes);

  const session = {};
  for (let tap = 1; tap <= 3; tap++) {
    await rotatePage(PAGE, 1, session);
    const [x, y] = [[180, 20], [280, 180], [20, 280]][tap - 1];
    expect(isRed(mockFiles.get(PAGE)!, x, y)).toBe(true);
  }
  expect(sources.map(([uri], index) => Buffer.from(mockFiles.get(uri)!).equals(Buffer.from(singleTurn[index]!))))
    .toEqual(sources.map(() => true));
  await rotatePage(PAGE, 1, session);
  for (const [uri, bytes] of sources) {
    expect(Buffer.from(mockFiles.get(uri)!).equals(Buffer.from(bytes))).toBe(true);
  }
});

it('keeps the saved angle when filtering and rotates the newly filtered JPEG on the next tap', async () => {
  const original = 'file:///doc/scans/1/o1.jpg';
  const start = marked();
  mockFiles.set(PAGE, start);
  mockFiles.set(original, start);

  const session = {};
  await rotatePage(PAGE, 1, session);
  const turnedOriginal = mockFiles.get(original)!;
  expect(await cleanPages([PAGE], { kind: 'gray', strength: 1 })).toBe(0);
  const filtered = mockFiles.get(PAGE)!;
  const image = decode(filtered);
  expect([image.width(), image.height()]).toEqual([200, 300]);
  image.dispose();

  await rotatePage(PAGE, 1);
  const expected = mockFiles.get(PAGE)!;
  mockFiles.set(PAGE, filtered);
  mockFiles.set(original, turnedOriginal);
  await rotatePage(PAGE, 1, session);
  expect(Buffer.from(mockFiles.get(PAGE)!).equals(Buffer.from(expected))).toBe(true);
  expect(isRed(mockFiles.get(original)!, 280, 180)).toBe(true);
});

it.each([undefined, {}])('decodes only once when rotating identical JPEGs with the Original filter (session: %j)', async (session) => {
  const ORIGINAL = 'file:///doc/scans/1/o1.jpg';
  const FILTER = 'file:///doc/scans/1/f1.json';
  const bytes = marked();
  mockFiles.set(PAGE, bytes);
  mockFiles.set(ORIGINAL, bytes);
  mockFiles.set(FILTER, Uint8Array.from(JSON.stringify({ kind: 'original', strength: 1 }), (c) => c.charCodeAt(0)));
  const decoded = jest.spyOn(Skia.Image, 'MakeImageFromEncoded');

  try {
    await rotatePage(PAGE, 1, session);

    expect(decoded).toHaveBeenCalledTimes(1);
  } finally {
    decoded.mockRestore();
  }
  expect([...mockFiles.keys()].sort()).toEqual([FILTER, ORIGINAL, PAGE]);
  expect(mockFiles.get(PAGE)).toEqual(mockFiles.get(ORIGINAL));
  expect([decode(mockFiles.get(PAGE)!).width(), decode(mockFiles.get(PAGE)!).height()]).toEqual([200, 300]);
  expect(isRed(mockFiles.get(PAGE)!, 180, 20)).toBe(true);
}, 30000);

it('does not rewrite a page turned by whole turns', async () => {
  const page = marked();
  mockFiles.set(PAGE, page);

  await rotatePage(PAGE, 0);
  await rotatePage(PAGE, 4);

  expect(mockFiles.get(PAGE)).toBe(page);
});

it.each([
  ['page', 'p1.jpg'],
  ['original', 'o1.jpg'],
])('rejects a %s it cannot read, leaving the pair as it was', async (_, name) => {
  const ORIGINAL = 'file:///doc/scans/1/o1.jpg';
  const files = new Map([PAGE, ORIGINAL].map((uri) => [uri, uri.endsWith(name) ? new Uint8Array([1, 2, 3]) : marked()]));
  for (const [uri, bytes] of files) mockFiles.set(uri, bytes);

  await expect(rotatePage(PAGE, 1)).rejects.toThrow();
  expect(new Map(mockFiles)).toEqual(files);
});

it('lists the turned pair after interruption between moves and keeps its turn when filtering', async () => {
  const original = 'file:///doc/scans/1/o1.jpg';
  mockFiles.set(original, marked());
  await rotatePage(original, 1);
  const turned = mockFiles.get(original)!;
  mockFiles.set(PAGE, marked());
  mockFiles.set(`${PAGE}.tmp`, turned);
  new File(`${PAGE}.rotate`).create();

  for (let listing = 0; listing < 2; listing++) {
    const [scan] = listScans();
    expect(scan.pages).toEqual([PAGE]);
    expect(heldPhoto(scan.pages[0])).toBe(original);
    expect([PAGE, heldPhoto(scan.pages[0])].map(uri => isRed(mockFiles.get(uri)!, 180, 20)))
      .toEqual([true, true]);
  }
  expect(await cleanPages([PAGE], { kind: 'clean', strength: 1 })).toBe(0);
  expect(isRed(mockFiles.get(PAGE)!, 180, 20)).toBe(true);
  expect(mockFiles.get(original)).toEqual(turned);
});

it.each([
  ['rotation retry', (session: RotationSession) => rotatePage(PAGE, 1, session)],
  ['filter', async () => expect(await cleanPages([PAGE], { kind: 'original', strength: 1 })).toBe(0)],
] as const)('rejects a persistent publication error and recovers via %s', async (edit, retry) => {
  const ORIGINAL = 'file:///doc/scans/1/o1.jpg';
  mockFiles.set(PAGE, marked());
  mockFiles.set(ORIGINAL, marked());
  const session: RotationSession = {};
  const remove = File.prototype.delete;
  const spy = jest.spyOn(File.prototype, 'delete').mockImplementation(function (this: File) {
    if (this.uri === PAGE) throw new Error('disk full');
    remove.call(this);
  });
  try {
    await expect(rotatePage(PAGE, 1, session)).rejects.toThrow('disk full');
  } finally {
    spy.mockRestore();
  }
  expect(mockFiles.has(ORIGINAL)).toBe(true);
  await retry(session);
  expect([PAGE, ORIGINAL].map(uri => isRed(mockFiles.get(uri)!, 180, 20))).toEqual([true, true]);
  expect(mockFiles.has(`${PAGE}.rotate`)).toBe(false);
  expect(mockFiles.has(`${PAGE}.tmp`)).toBe(false);
  expect(mockFiles.has(`${ORIGINAL}.tmp`)).toBe(false);
  if (edit === 'rotation retry') {
    await rotatePage(PAGE, 1, session);
    expect([PAGE, ORIGINAL].map(uri => isRed(mockFiles.get(uri)!, 280, 180))).toEqual([true, true]);
  }
});

it('lists a complete rotated JPEG after publication is interrupted', async () => {
  mockFiles.set(PAGE, marked());
  const move = jest.spyOn(File.prototype, 'move').mockImplementation(async function (this: File, dest) {
    mockFiles.set(dest.uri, mockFiles.get(this.uri)!.slice(0, 3));
    throw new Error('copy interrupted');
  });
  const rename = jest.spyOn(File.prototype, 'rename').mockImplementation(() => {
    throw new Error('rename failed');
  });
  try {
    await expect(rotatePage(PAGE, 1)).rejects.toThrow();
  } finally {
    move.mockRestore();
    rename.mockRestore();
  }

  expect(listScans()[0].pages).toEqual([PAGE]);
  expect(mockFiles.get(PAGE)!.length).toBeGreaterThan(3);
  expect(isRed(mockFiles.get(PAGE)!, 180, 20)).toBe(true);
});

it('keeps a complete .tmp when renaming the rotated page fails after deleting the destination', async () => {
  mockFiles.set(PAGE, marked());
  const spy = jest.spyOn(File.prototype, 'rename').mockImplementation(() => {
    throw new Error('rename failed');
  });
  try {
    await expect(rotatePage(PAGE, 1)).rejects.toThrow('rename failed');
  } finally {
    spy.mockRestore();
  }
  const surviving = mockFiles.get(PAGE) ?? mockFiles.get(`${PAGE}.tmp`);
  expect(surviving).toBeDefined();
  expect([decode(surviving!).width(), decode(surviving!).height()]).toEqual([200, 300]);
  expect(isRed(surviving!, 180, 20)).toBe(true);
});

// A failed publication can leave the page and original at different angles.
it.each([
  ['renaming the original fails after deleting its target', 'o1.jpg', true],
  ['deleting the page fails after the original is published', 'p1.jpg', false],
])('finishes the turn on both files when %s once', async (_, failing, failsRename) => {
  const ORIGINAL = 'file:///doc/scans/1/o1.jpg';
  mockFiles.set(PAGE, marked());
  mockFiles.set(ORIGINAL, marked());
  const rename = File.prototype.rename;
  const remove = File.prototype.delete;
  let failed = false;
  const renameSpy = jest.spyOn(File.prototype, 'rename').mockImplementation(function (this: File, name) {
    if (!failed && failsRename && name === failing) {
      failed = true;
      throw new Error('rename failed');
    }
    rename.call(this, name);
  });
  const deleteSpy = jest.spyOn(File.prototype, 'delete').mockImplementation(function (this: File) {
    if (!failed && !failsRename && this.name === failing) {
      failed = true;
      throw new Error('delete failed');
    }
    remove.call(this);
  });
  try {
    await rotatePage(PAGE, 1);
  } finally {
    renameSpy.mockRestore();
    deleteSpy.mockRestore();
  }
  expect(failed).toBe(true);
  expect([...mockFiles.keys()].sort()).toEqual([ORIGINAL, PAGE]);
  for (const file of [mockFiles.get(PAGE)!, mockFiles.get(ORIGINAL)!]) {
    expect([decode(file).width(), decode(file).height()]).toEqual([200, 300]);
    expect(isRed(file, 180, 20)).toBe(true);
  }
});

// The closer look costs a second copy and pass, and could overrule a page the first reading is sure of.
it('reads a page sure to be upright only once', () => {
  const image = Skia.Image.MakeImageFromEncoded(Skia.Data.fromBytes(largeLetter(0, 40)))!;
  const copies = jest.spyOn(Skia.Surface, 'Make');

  const reading = readUpright(image);

  expect([reading.turns, reading.failedAsIs, copies.mock.calls.length]).toEqual([0, [], 1]);
  copies.mockRestore();
}, 30000);

// A sure quadrant reading 0 or a turn outside the middle's hints rules out turning, so remaining quadrants are skipped.
it.each([0, 1])('stops reading quadrants as soon as one is sure of %i turns (not a turn hinted by the middle)', (quadrantTurn) => {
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
  canvas.translate(400, 400);
  canvas.rotate(quadrantTurn * 90, 0, 0);
  canvas.translate(-400, -400);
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
  const image = decode(bytes);
  const copies = jest.spyOn(Skia.Surface, 'Make');

  const reading = readUpright(image);

  expect([reading.turns, copies.mock.calls.length]).toEqual([0, 3]);
  copies.mockRestore();
  image.dispose();
}, 30000);

// At 18 and 22 px the letters are too small to read on the 1000 px copy, as on most phone photos, so
// the closer look reads them. Sizes 36, 38, 40 and 46 are where a comma's gap before is about a third
// of the space after it, so those commas must not count against the page. No size may turn an upright page.
it.each([18, 22, ...Array.from({ length: 14 }, (_, i) => 26 + 2 * i)])('turns a 3024 px letter in %i px type upright at every quarter turn', async (fontSize) => {
  const upright = largeLetter(0, fontSize);
  for (const turns of [0, 1, 2, 3]) {
    mockFiles.set(PAGE, largeLetter(turns, fontSize));

    await keepWholePhoto();

    expect([fontSize, turns, difference(mockFiles.get(PAGE)!, upright) < 3]).toEqual([fontSize, turns, true]);
  }
}, 120000);

// Real typefaces draw differently from CanvasKit's default; skipped without macOS's fonts.
// Courier New's Latin turns at every quarter turn at 44 px; Russian turns by its baseline stops, and Hebrew stays.
const FONTS = '/System/Library/Fonts/Supplemental/';
const REAL_RUSSIAN = RUSSIAN.split('\n').slice(0, 5);
const REAL_HEBREW = [
  'קיבלנו את מכתבך ואנו מודים לך על העניין שגילית בעבודתנו. למרבה הצער, השנה',
  'לא נוכל להשתתף בתערוכה, משום שהקבוצה שלנו עסוקה בהכנת פרויקט חדש. עם זאת,',
  'נשמח מאוד להיפגש איתך בזמן אחר ולדון באפשרות של שיתוף פעולה בעתיד הקרוב.',
  'אנא הודע לנו אילו ימים נוחים לך, ואנו נשתדל למצוא את הזמן המתאים לפגישה.',
  'המפתחות יהיו מוכנים באיסוף במשרד שלנו ביום שישי בבוקר, או שנשלח אותם בדואר.',
];
// Its only full stops sit tight between digits or letters, as on most receipts.
const REAL_RECEIPT = [
  'milk 2.49 eggs 3.19 bread 2.75 butter 4.29 cheese 6.80 apples 3.45',
  'rice 5.99 beans 1.89 coffee 8.49 tea 3.25 sugar 2.15 flour 2.69',
  'paid by card 47.43 change 0.00 thank you for shopping with us today',
  'store 1124 till 3 clerk j.r. smith receipt 88.231.507 keep for returns',
  'items 12 subtotal 43.12 tax 4.31 total 47.43 points earned 47 balance 215',
];
// [typeface, size, whether it turns upright, lines, right to left]
const REAL: [string, number, boolean, string[], boolean][] = [
  ['Times New Roman.ttf', 36, true, LARGE_LINES, false],
  ['Arial.ttf', 36, true, LARGE_LINES, false],
  ['Courier New.ttf', 44, true, LARGE_LINES, false],
  ['Times New Roman.ttf', 36, true, REAL_RUSSIAN, false],
  ['Times New Roman.ttf', 36, true, REAL_RECEIPT, false],
  ['Times New Roman.ttf', 36, false, REAL_HEBREW, true],
  ['Times New Roman.ttf', 44, false, REAL_HEBREW, true],
  ['Arial.ttf', 36, false, REAL_HEBREW, true],
  ['Courier New.ttf', 36, false, REAL_HEBREW, true],
];
const haveFonts = existsSync(FONTS + 'Times New Roman.ttf');
(haveFonts ? describe : describe.skip)('a 3024 px page in a real typeface', () => {
  it.each(REAL)(
    '%s in %i px type (turns upright: %s, %#) is never turned wrongly, nor when upright',
    async (file, size, mustTurn, lines, rtl) => {
      const upright = largeLetter(0, size, lines, FONTS + file, rtl);
      for (const turns of [0, 1, 2, 3]) {
        const page = largeLetter(turns, size, lines, FONTS + file, rtl);
        mockFiles.set(PAGE, page);

        await keepWholePhoto();

        const result = mockFiles.get(PAGE)!;
        const asUpright = difference(result, upright) < 3;
        expect([turns, untouched(page) || asUpright]).toEqual([turns, true]);
        if (turns === 0) expect(untouched(page)).toBe(true);
        else if (mustTurn) expect([turns, asUpright]).toEqual([turns, true]);
      }
    },
    120000,
  );
});

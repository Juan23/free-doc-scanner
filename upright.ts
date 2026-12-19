import { AlphaType, ColorType, FilterMode, ImageFormat, MipmapMode, Skia, TileMode, type SkImage } from '@shopify/react-native-skia';
import { File } from 'expo-file-system';

import { pageFilter } from './clean';
import { decodePage, originalOf, publishPageReplacement, readPage, recoverPageRotation, rotationMarker } from './scans';

// Text is looked for on a copy this long, where body text is still 5-10 px high.
const SMALL_LONG_SIDE = 1000;
// Unsure there, it reads this share of the page's middle again on a copy this long: a phone photo's
// text is too small on the first copy, and the middle holds the least table round a whole-photo crop.
const CLOSE_LONG_SIDE = 2000;
const CLOSE_PART = 0.5;
const BILINEAR_MIN_SCALE = 0.4;
// The paper's brightness is the brightest pixel in the 3 x 3 blocks of this size around a pixel.
const BLOCK_SHIFT = 3;
const BLOCK = 1 << BLOCK_SHIFT;

// The integer luma (77R + 150G + 29B) >> 8 the thresholds expect, computed in Skia so JS skips per-pixel RGB math.
const lumaEffect = Skia.RuntimeEffect.Make(
  'uniform shader img; half4 main(float2 p) { half4 c = unpremul(img.eval(p)); ' +
  'float v = floor((floor(c.r*255.0+0.5)*77.0 + floor(c.g*255.0+0.5)*150.0 + floor(c.b*255.0+0.5)*29.0) / 256.0) / 255.0; ' +
  'return half4(v, 0.0, 0.0, 1.0); }',
)!;

/**
 * Which pixels of a small copy of the page, `long` px on its long side, are ink: clearly darker than
 * the paper around them. The copy spans `part` of each side and defaults to the centre.
 */
function findInk(image: SkImage, long: number, part = 1, offsetX = 0.5, offsetY = 0.5): { ink: Uint8Array; w: number; h: number } {
  const width = image.width();
  const height = image.height();
  const scale = Math.min(1, long / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale * part));
  const h = Math.max(1, Math.round(height * scale * part));
  const surface = Skia.Surface.Make(w, h);
  if (!surface) throw new Error('no surface');
  const matrix = Skia.Matrix().scale(scale, scale).translate(-width * (1 - part) * offsetX, -height * (1 - part) * offsetY);
  const paint = Skia.Paint();
  // Bilinear alone skips pixels when shrinking over 2.5 times; one mipmap level costs a fifth of blending two.
  const mip = scale < BILINEAR_MIN_SCALE ? MipmapMode.Nearest : MipmapMode.None;
  const imgShader = image.makeShaderOptions(TileMode.Clamp, TileMode.Clamp, FilterMode.Linear, mip, matrix);
  const shader = lumaEffect.makeShaderWithChildren([], [imgShader]);
  paint.setShader(shader);
  const canvas = surface.getCanvas();
  canvas.drawPaint(paint);
  const rgba = canvas.readPixels(0, 0, { width: w, height: h, colorType: ColorType.RGBA_8888, alphaType: AlphaType.Unpremul }) as Uint8Array | null;
  for (const o of [surface, paint, shader, imgShader, matrix]) o.dispose();
  if (!rgba) throw new Error('unreadable page');

  // The per-pixel loops run on Hermes, which interprets them: index work and calls are kept out of them.
  const bw = Math.ceil(w / BLOCK);
  const bh = Math.ceil(h / BLOCK);
  const brightest = new Uint8Array(bw * bh);
  for (let y = 0, p = 0; y < h; y++) {
    const row = (y >> BLOCK_SHIFT) * bw;
    for (let x = 0; x < w; x++, p += 4) if (rgba[p] > brightest[row + (x >> BLOCK_SHIFT)]) brightest[row + (x >> BLOCK_SHIFT)] = rgba[p];
  }
  // Ink is clearly darker than the paper p: below both 0.75 p and p - 25.
  const below = new Uint8Array(bw * bh);
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      let p = 0;
      const lastY = Math.min(bh - 1, by + 1);
      const lastX = Math.min(bw - 1, bx + 1);
      for (let y = Math.max(0, by - 1); y <= lastY; y++) {
        for (let x = Math.max(0, bx - 1); x <= lastX; x++) if (brightest[y * bw + x] > p) p = brightest[y * bw + x];
      }
      const t = Math.min(0.75 * p, p - 25);
      below[by * bw + bx] = t > 0 ? Math.ceil(t) : 0;
    }
  }
  const ink = new Uint8Array(w * h);
  for (let y = 0, i = 0, p = 0; y < h; y++) {
    const row = (y >> BLOCK_SHIFT) * bw;
    for (let x = 0; x < w; x++, i++, p += 4) ink[i] = rgba[p] < below[row + (x >> BLOCK_SHIFT)] ? 1 : 0;
  }
  return { ink, w, h };
}

/** `ink` (w × h) turned a quarter turn clockwise, so h × w. */
function turnClockwise(ink: Uint8Array, w: number, h: number): Uint8Array {
  const turned = new Uint8Array(w * h);
  for (let y = 0, src = 0; y < h; y++) {
    const col = h - 1 - y;
    for (let x = 0; x < w; x++, src++) if (ink[src]) turned[x * h + col] = 1;
  }
  return turned;
}

// Lines are read in upright strips this wide, narrow enough that a skewed or curled line is nearly
// straight within one.
const STRIP = 60;
// A row is part of a line's lowercase letters when it holds at least half the ink of the inkiest
// row this near.
const NEARBY = 15;
// Below this x-height (the height of lowercase letters) ascenders can't be told from noise.
const MIN_X_HEIGHT = 4;
// A column sticks out of a line when it passes the line's edge by this share of the x-height.
const STICK_OUT = 0.3;
// In a line of text, most columns start at the x-line and end at the baseline, within this share
// of the x-height. Not so for pictures, or for the ragged line ends of a text column seen sideways.
const ALIGNED = 0.2;
// A full stop or comma is a mark at most this many x-heights tall and wide, on its own in its columns...
const MARK = 0.6;
// ...with its middle this far down from the x-line (0) towards the baseline (1)...
const STOP_FROM = 0.65;
const STOP_TO = 1.25;
// ...and a space at least this many x-heights wide after it, wider than most between letters,
// and at least MIN_SPACE pixels: narrower, it can't be told from the gap between small letters.
const SPACE = 0.45;
const MIN_SPACE = 3;
// Spaces are measured up to this many times SPACE.
const FAR = 4;
// With spaces on both sides, the wider counts only when this many times the other: a typewriter
// font's full stop has a wide gap before it, but its space after is wider still.
const WIDER = 3;
// From this many times up to WIDER, a mark with spaces on both sides tells nothing: a comma after a y
// has a 4 px gap before it and 11 after, in 36 px type on a 3024 px photo, as another script's mark can.
const NEUTRAL = 2;

// Taking either middle value of an even count would lean every edge one way.
const midSorted = (a: Int32Array, off: number, n: number) =>
  n & 1 ? a[off + (n >> 1)] : (a[off + (n >> 1) - 1] + a[off + (n >> 1)]) / 2;

function median(values: Int32Array, n: number): number {
  for (let i = 1; i < n; i++) {
    const v = values[i];
    let j = i - 1;
    while (j >= 0 && values[j] > v) values[j + 1] = values[j--];
    values[j + 1] = v;
  }
  return midSorted(values, 0, n);
}

/** A line's top or bottom edge as [row at the strip's middle column, slope per column]: straight through the medians of the strip's halves, so it follows a sloping line. */
function edge(columns: Int32Array, count: number, at: Int32Array, buf: Int32Array): [number, number] {
  let split = 0;
  for (let i = 0; i < count; i++) {
    buf[i] = at[columns[i]];
    if (columns[i] < STRIP / 2) split = i + 1;
  }
  const middle = median(buf, count);
  const rightCount = count - split;
  if (split < STRIP / 8 || rightCount < STRIP / 8) return [middle, 0];
  for (let i = 0; i < split; i++) buf[i] = at[columns[i]];
  const leftY = median(buf, split);
  for (let i = 0; i < rightCount; i++) buf[i] = at[columns[split + i]];
  const slope = (median(buf, rightCount) - leftY) / Math.max(1, midSorted(columns, split, rightCount) - midSorted(columns, 0, split));
  return [middle, slope];
}

/**
 * Stop-sized marks along one edge of the lines, by the side their space is on, reading the edge as
 * the baseline (at the x-line, read upside down, "after" is to the left).
 */
type Marks = {
  ltr: number; // space only after, as full stops of left-to-right text have
  rtl: number; // space only before, as those of right-to-left text have
  inWord: number; // letters close on both sides
  alone: number; // spaces on both sides, neither NEUTRAL times the other: a speck, or a typewriter font's letter
};

/**
 * Counts the strokes that stick up above lines of text running across `ink`, those that hang down
 * below them, and the lines (one strip wide) read. Latin text is upright when far more stick up:
 * ascenders, capitals and digits (b d f h k l t, A-Z, 0-9) outnumber descenders (g j p q y). Lines
 * running the other way and pictures give about as many of each; capitals only, few.
 *
 * Also counts the stop-sized marks on the baseline (`low`) and at the x-line (`high`), where full
 * stops and commas sit upright and upside down, and the ink in the top and bottom thirds of the
 * lines' lowercase letters (`inkTop`, `inkBottom`).
 */
function strokes(ink: Uint8Array, w: number, h: number) {
  let up = 0;
  let down = 0;
  let inkTop = 0;
  let inkBottom = 0;
  let lines = 0;
  const low: Marks = { ltr: 0, rtl: 0, inWord: 0, alone: 0 };
  const high: Marks = { ltr: 0, rtl: 0, inWord: 0, alone: 0 };
  const rows = new Float32Array(h);
  const smooth = new Float32Array(h);
  const lowercase = new Uint8Array(h);
  const tops = new Int32Array(STRIP);
  const bottoms = new Int32Array(STRIP);
  const columns = new Int32Array(STRIP);
  const sortBuf = new Int32Array(STRIP);
  for (let left = 0; left + STRIP <= w; left += STRIP) {
    for (let y = 0; y < h; y++) {
      let n = 0;
      for (let p = y * w + left, end = p + STRIP; p < end; p++) n += ink[p];
      rows[y] = n;
    }
    for (let y = 1; y + 1 < h; y++) smooth[y] = (rows[y - 1] + 2 * rows[y] + rows[y + 1]) * 0.25;
    for (let y = 0; y < h; y++) {
      const sy = smooth[y];
      let most = sy;
      const limit = sy * 2;
      if (sy > 1.5) {
        const last = Math.min(h - 1, y + NEARBY);
        for (let k = Math.max(0, y - NEARBY); k <= last; k++) {
          if (smooth[k] > most && (most = smooth[k]) > limit) break;
        }
      }
      lowercase[y] = most > 3 && most <= limit ? 1 : 0;
    }
    // Each band of lowercase rows is a line, reaching out to the emptiest rows between it and its neighbours.
    const bands: [number, number][] = [];
    for (let y = 0; y < h; y++) {
      if (lowercase[y] && (y === 0 || !lowercase[y - 1])) bands.push([y, y]);
      if (lowercase[y]) bands[bands.length - 1][1] = y + 1;
    }
    bands.forEach(([top, bottom], i) => {
      let from = i > 0 ? bands[i - 1][1] : 0;
      for (let y = from; y < top; y++) if (smooth[y] <= smooth[from]) from = y;
      let to = i + 1 < bands.length ? bands[i + 1][0] - 1 : h - 1;
      for (let y = to; y >= bottom; y--) if (smooth[y] <= smooth[to]) to = y;

      let colCount = 0;
      for (let x = 0; x < STRIP; x++) {
        tops[x] = -1;
        for (let y = from, idx = from * w + left + x; y <= to; y++, idx += w) {
          if (ink[idx]) {
            if (tops[x] < 0) tops[x] = y;
            bottoms[x] = y;
          }
        }
        if (tops[x] >= 0) columns[colCount++] = x;
      }
      if (colCount < STRIP / 3) return;
      const [xMid, xSlope] = edge(columns, colCount, tops, sortBuf);
      const [bMid, bSlope] = edge(columns, colCount, bottoms, sortBuf);
      const xHeight = bMid - xMid;
      if (xHeight < MIN_X_HEIGHT || xHeight > 3 * (bottom - top)) return;
      const near = Math.max(1, ALIGNED * xHeight);
      let onXLine = 0;
      let onBaseline = 0;
      for (let c = 0; c < colCount; c++) {
        const x = columns[c];
        const dx = x - STRIP / 2;
        if (Math.abs(tops[x] - (xMid + xSlope * dx)) <= near) onXLine++;
        if (Math.abs(bottoms[x] - (bMid + bSlope * dx)) <= near) onBaseline++;
      }
      if (Math.min(onXLine, onBaseline) < 0.4 * colCount) return;
      lines++;

      for (let x = 0; x < STRIP; x++) {
        const dx = x - STRIP / 2;
        const upper = xMid + xSlope * dx;
        const lower = bMid + bSlope * dx;
        const third = (lower - upper) / 3;
        const last = Math.min(h - 1, Math.round(lower));
        for (let y = Math.max(0, Math.round(upper)), idx = y * w + left + x; y <= last; y++, idx += w) {
          if (!ink[idx]) continue;
          if (y < upper + third) inkTop++;
          if (y > lower - third) inkBottom++;
        }
      }

      const reach = Math.max(1.5, STICK_OUT * xHeight);
      // A run of sticking-out columns is one stroke.
      let wasUp = false;
      let wasDown = false;
      for (let x = 0; x < STRIP; x++) {
        const dx = x - STRIP / 2;
        const isUp = tops[x] >= 0 && tops[x] < xMid + xSlope * dx - reach;
        const isDown = tops[x] >= 0 && bottoms[x] > bMid + bSlope * dx + reach;
        if (isUp && !wasUp) up++;
        if (isDown && !wasDown) down++;
        wasUp = isUp;
        wasDown = isDown;
      }

      // Each run of inked columns with blank ones either side is a mark when it is small enough.
      const mark = Math.max(2, MARK * xHeight);
      const space = Math.max(MIN_SPACE, SPACE * xHeight);
      for (let a = 1; a < STRIP - 1; a++) {
        if (tops[a] < 0 || tops[a - 1] >= 0) continue;
        let b = a;
        let markTop = tops[a];
        let markBottom = bottoms[a];
        for (; b + 1 < STRIP && tops[b + 1] >= 0; b++) {
          markTop = Math.min(markTop, tops[b + 1]);
          markBottom = Math.max(markBottom, bottoms[b + 1]);
        }
        if (b === STRIP - 1 || b - a + 1 > mark || markBottom - markTop + 1 > mark) continue;
        const dx = (a + b) / 2 - STRIP / 2;
        const xAt = xMid + xSlope * dx;
        const at = ((markTop + markBottom) / 2 - xAt) / xHeight;
        const isStop = at >= STOP_FROM && at <= STOP_TO;
        if (!isStop && (at < 1 - STOP_TO || at > 1 - STOP_FROM)) continue;
        const xRow = Math.max(0, Math.round(xAt));
        const baseRow = Math.min(h - 1, Math.round(bMid + bSlope * dx));
        // How many columns from x on, stepping by `step`, are blank between the x-line and the baseline,
        // up to FAR spaces.
        const blank = (x: number, step: number) => {
          let n = 0;
          for (; n < FAR * space; n++, x += step) {
            if (x < 0 || x >= w) return FAR * space;
            for (let y = xRow; y <= baseRow; y++) if (ink[y * w + x]) return n;
          }
          return n;
        };
        const after = blank(left + b + 1, 1);
        const before = blank(left + a - 1, -1);
        const marks = isStop ? low : high;
        const ltr = isStop ? after : before;
        const rtl = isStop ? before : after;
        if (ltr >= space && (rtl < space || ltr >= WIDER * rtl)) marks.ltr++;
        else if (rtl >= space && (ltr < space || rtl >= WIDER * ltr)) marks.rtl++;
        else if (ltr < space) marks.inWord++;
        else if (ltr < NEUTRAL * rtl && rtl < NEUTRAL * ltr) marks.alone++;
      }
    });
  }
  return { up, down, inkTop, inkBottom, lines, low, high };
}

// Upright Latin text leans about 0.5 to the up side (sticking up minus hanging down, over both) on a
// flat scan. The DocUNet photos that turn upright lean 0.28 to 0.58, but a page read across its lines
// leans up to 1.0 on a handful of strokes, so the lean alone rules out little: the gates below do.
const SURE_LEAN = 0.2;
// About a third of Latin letters stick up and some hang down, so it never leans past about 0.7.
// Further, the strokes are something else: vowel points under every letter, a script's long tails.
const MAX_LEAN = 0.7;
// The lean must also hold over enough strokes that chance can't explain it: it is this many
// standard deviations from even, (up - down) / √(up + down). On 130 DocUNet photos turned four ways,
// a page read across its lines passes every other gate at up to 3.7, and a reading that turns the
// page right starts at 5.2.
const SURE_DEVIATIONS = 4.5;
// Lowercase text has an ascender or capital in nearly every word: at least this many per line in a strip.
// Text in capitals sticks out only at stray marks (commas, Q), which don't show reliably which way is up.
const SURE_PER_LINE = 0.8;
// Strokes alone can't tell upright Cyrillic (or another script heavy in descenders) from
// upside-down Latin, so the full stops and commas must agree: on the side the strokes say is up,
// those on the baseline must outnumber those hanging from the x-line by this many standard
// deviations, (stops - hanging) / √(stops + hanging).
const SURE_STOPS = 1.5;
// Some scripts' letters leave stop-sized marks too: Hebrew's yod hangs from the top of the line, so
// upside down one ending a word sits like a full stop. Such marks also come alone between wide gaps
// in a typewriter font, and right-to-left text turned the other way up has its own full stops on the
// other edge, with the space on the other side. Latin has few such marks, so they must stay below
// this share of the full stops.
const MAX_SCRIPT_MARKS = 2 / 3;
// A few such marks tell nothing: on a short page, two broken letters reach two thirds of its three full stops.
const MIN_SCRIPT_MARKS = 4;
// Latin letters hold about as much ink at the top of the x-height as at the bottom, or more: n, m
// and h arch there, a, c, e and s close there. Hebrew's hold far more at the top, in the bars across
// ב ד ה כ ר ת, so upside down, the way Latin would read them as upright, they are heavy at the
// bottom. The top third of the letters must hold at least this share of the bottom third's ink.
const MIN_BALANCE = 0.95;

// Without stroke agreement, stops alone need twice SURE_STOPS (at least 9 net marks) to rule out chance.
const SURE_STOPS_ALONE = 3;
// Below this many stroke standard deviations, a middle reading is too noisy to hint a turn.
const HINT_DEVIATIONS = 1.5;
// Baseline stops must lean with the strokes by at least this much to avoid searching quadrants on other scripts.
const HINT_STOPS = 1;

function lean({ up, down, inkTop, inkBottom, lines, low, high }: ReturnType<typeof strokes>) {
  const [stops, hanging] = up >= down ? [low, high] : [high, low];
  // A mark with letters close on both sides is a full stop on the baseline (1.234, J. Smith), not another script's letter.
  const scriptMarks = stops.alone + hanging.rtl;
  const moreStopsOnBaseline = low.ltr >= high.ltr;
  const [baselineStops, hangingStops] = moreStopsOnBaseline ? [low, high] : [high, low];
  const stopScriptMarks = baselineStops.inWord + baselineStops.alone + hangingStops.rtl;
  return {
    lean: (up - down) / (up + down || 1),
    deviations: (up - down) / Math.sqrt(up + down || 1),
    perLine: Math.max(up, down) / (lines || 1),
    balance: up >= down ? inkTop / (inkBottom || 1) : inkBottom / (inkTop || 1),
    // A full stop comes tight against digits and initials (1.234), with no space after to count.
    stops: (stops.ltr + stops.inWord - hanging.ltr) / Math.sqrt(stops.ltr + stops.inWord + hanging.ltr || 1),
    script: scriptMarks >= MIN_SCRIPT_MARKS && scriptMarks >= MAX_SCRIPT_MARKS * stops.ltr,
    stopDeviations: (low.ltr - high.ltr) / Math.sqrt(low.ltr + high.ltr || 1),
    stopBalance: moreStopsOnBaseline ? inkTop / (inkBottom || 1) : inkBottom / (inkTop || 1),
    stopScript: stopScriptMarks >= MIN_SCRIPT_MARKS && stopScriptMarks >= MAX_SCRIPT_MARKS * baselineStops.ltr,
  };
}

type Reading = ReturnType<typeof lean>;

/** The gates reading `a` fails as the way the text runs, with `b` the page read the other way. */
function failedGates(a: Reading, b: Reading): string[] {
  const gates: [string, boolean][] = [
    ['lean', Math.abs(a.lean) >= SURE_LEAN],
    ['maxLean', Math.abs(a.lean) <= MAX_LEAN],
    ['deviations', Math.abs(a.deviations) >= SURE_DEVIATIONS],
    ['perLine', a.perLine >= SURE_PER_LINE],
    ['balance', a.balance >= MIN_BALANCE],
    ['stops', a.stops >= SURE_STOPS],
    ['script', !a.script],
    // Text lines run one way only, so read the other way the page must lean far less surely.
    ['other', Math.abs(b.deviations) <= Math.abs(a.deviations) / 2],
  ];
  return gates.filter(([, holds]) => !holds).map(([name]) => name);
}

function failedStopGates(a: Reading, b: Reading): string[] {
  const gates: [string, boolean][] = [
    ['stops', Math.abs(a.stopDeviations) >= SURE_STOPS_ALONE],
    ['maxLean', Math.abs(a.lean) <= MAX_LEAN],
    ['balance', a.stopBalance >= MIN_BALANCE],
    ['script', !a.stopScript],
    ['other', Math.abs(b.stopDeviations) <= Math.abs(a.stopDeviations) / 2],
  ];
  return gates.filter(([, holds]) => !holds).map(([name]) => name);
}

function isSure(reading: ReturnType<typeof readInk>): boolean {
  return reading.turns !== 0 || !reading.failedAsIs.length || !reading.failedStopAsIs.length;
}

function hasStrokeHint(reading: Reading): boolean {
  return !reading.script && reading.perLine >= SURE_PER_LINE && Math.abs(reading.lean) <= MAX_LEAN
    && Math.abs(reading.deviations) >= HINT_DEVIATIONS && reading.stops >= HINT_STOPS;
}

/** `turns` (clockwise quarter turns to stand the text upright) is 0 also when unsure: no clear text, or no clear up. */
export function readUpright(image: SkImage) {
  const whole = readInk(findInk(image, SMALL_LONG_SIDE));
  // Held back by another script's marks alone, the page is not looked at again: its middle may hold too few of them.
  const heldByScriptOnly = [whole.failedAsIs, whole.failedTurned, whole.failedStopAsIs, whole.failedStopTurned].some(
    (failed) => failed.length === 1 && failed[0] === 'script',
  );
  // A page this small is read at full size already, so a closer look sees nothing new.
  const fullSize = Math.max(image.width(), image.height()) <= SMALL_LONG_SIDE;
  if (isSure(whole) || heldByScriptOnly || fullSize) return whole;

  const close = readInk(findInk(image, CLOSE_LONG_SIDE, CLOSE_PART));
  if (isSure(close)) return close;
  const hints = [close.asIs, close.turned].map((reading, axis) =>
    hasStrokeHint(reading) ? axis + (reading.deviations < 0 ? 2 : 0) : undefined,
  );
  if (!hints.some((turn) => turn !== undefined && turn !== 0)) return close;

  // A block of text among photos can have enough punctuation to settle a weak reading of the middle.
  let quadrant: ReturnType<typeof readInk> | undefined;
  for (const [x, y] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
    const reading = readInk(findInk(image, CLOSE_LONG_SIDE, CLOSE_PART, x, y));
    if (!isSure(reading)) continue;
    if (!reading.turns || !hints.includes(reading.turns) || (quadrant && quadrant.turns !== reading.turns)) return close;
    quadrant = reading;
  }
  return quadrant ?? close;
}

function readInk({ ink, w, h }: { ink: Uint8Array; w: number; h: number }) {
  const asIs = lean(strokes(ink, w, h));
  const turned = lean(strokes(turnClockwise(ink, w, h), h, w));
  const failedAsIs = failedGates(asIs, turned);
  const failedTurned = failedGates(turned, asIs);
  const failedStopAsIs = failedStopGates(asIs, turned);
  const failedStopTurned = failedStopGates(turned, asIs);
  const candidates: [string[], number, 0 | 1][] = [
    [failedAsIs, asIs.lean, 0],
    [failedTurned, turned.lean, 1],
    [failedStopAsIs, asIs.stopDeviations, 0],
    [failedStopTurned, turned.stopDeviations, 1],
  ];
  const decided = candidates.find(([failed]) => !failed.length);
  const turns = decided ? (decided[1] > 0 ? decided[2] : decided[2] + 2) : 0;
  return { turns: turns as 0 | 1 | 2 | 3, asIs, turned, failedAsIs, failedTurned, failedStopAsIs, failedStopTurned };
}

/** `image` turned clockwise by 1-3 quarter turns. */
export function turnedImage(image: SkImage, turns: number): SkImage {
  const w = image.width();
  const h = image.height();
  const [tw, th] = turns % 2 ? [h, w] : [w, h];
  const surface = Skia.Surface.Make(tw, th)!;
  const canvas = surface.getCanvas();
  canvas.translate(tw / 2, th / 2);
  canvas.rotate(turns * 90, 0, 0);
  canvas.drawImage(image, -w / 2, -h / 2);
  const turned = surface.makeImageSnapshot();
  surface.dispose();
  return turned;
}

async function encodeTurned(uri: string, turns: number, source?: Uint8Array): Promise<Uint8Array> {
  if (source && !turns) return source;
  let turned: SkImage;
  const image = source ? decodePage(source) : await readPage(uri);
  try {
    turned = turnedImage(image, turns);
  } finally {
    image.dispose();
  }
  try {
    const bytes = turned.encodeToBytes(ImageFormat.JPEG, 90);
    // Native Skia returns null when encoding fails, whatever the type says.
    if (!bytes?.length) throw new Error('could not encode page');
    return bytes;
  } finally {
    turned.dispose();
  }
}

function publishRotationFile(path: string): void {
  const tmp = new File(`${path}.tmp`);
  if (tmp.exists) publishPageReplacement(tmp, new File(path));
}

type RotationSources = { page: Uint8Array; original?: Uint8Array };
export type RotationSession = {
  last?: { key: string; turns: number; sources: RotationSources };
};

function rotationKey(uri: string, original: string | undefined): string | undefined {
  try {
    const keys = (original ? [uri, original] : [uri]).map(path => {
      const { exists, modificationTime, size } = new File(path).info();
      return exists && modificationTime != null && size != null ? [path, modificationTime, size] : null;
    });
    if (keys.every(key => key !== null)) return JSON.stringify(keys);
  } catch {}
}

async function readRotationSources(uri: string, originalUri?: string): Promise<RotationSources> {
  const page = await new File(uri).bytes();
  const original = originalUri ? await new File(originalUri).bytes() : undefined;
  const identical = original && original.length === page.length && page.every((byte, i) => byte === original[i]);
  return { page, original: identical ? page : original };
}

/** Turns the stored page and its untouched original. An editor session keeps one page's starting JPEGs. */
export async function rotatePage(uri: string, quarterTurns: number, session?: RotationSession): Promise<void> {
  const step = ((quarterTurns % 4) + 4) % 4;
  if (!step) return;
  const last = session?.last;
  if (session) delete session.last;
  const recovering = rotationMarker(uri).exists;
  recoverPageRotation(uri);
  const original = originalOf(uri);
  const hasOriginal = original !== uri && new File(original).exists;
  if (!session) {
    await writeRotation(uri, original, hasOriginal, step);
    return;
  }

  const originalUri = hasOriginal ? original : undefined;
  const key = rotationKey(uri, originalUri);
  const previous = !recovering && key !== undefined && last?.key === key ? last : undefined;
  const sources = previous?.sources ?? await readRotationSources(uri, originalUri);
  const turns = ((previous?.turns ?? 0) + step) % 4;
  await writeRotation(uri, original, hasOriginal, turns, sources);
  const savedKey = rotationKey(uri, originalUri);
  if (savedKey !== undefined) session.last = { key: savedKey, turns, sources };
}

async function writeRotation(uri: string, original: string, hasOriginal: boolean, turns: number, sources?: RotationSources) {
  const originalTmp = hasOriginal ? new File(`${original}.tmp`) : null;
  const pageTmp = new File(`${uri}.tmp`);
  const marker = originalTmp && rotationMarker(uri);
  try {
    let originalBytes: Uint8Array | null = null;
    if (originalTmp) {
      originalBytes = await encodeTurned(original, turns, sources?.original);
      await originalTmp.write(originalBytes);
    }
    const pageBytes = originalBytes && (sources ? sources.page === sources.original : pageFilter(uri)?.kind === 'original')
      ? originalBytes
      : await encodeTurned(uri, turns, sources?.page);
    await pageTmp.write(pageBytes);

    // Publish only after both .tmp files are written, so a read or encode error leaves the pair as it was.
    marker?.create();
    if (originalTmp) publishPageReplacement(originalTmp, new File(original));
    publishPageReplacement(pageTmp, new File(uri));
    marker?.delete();
  } catch (e) {
    if (marker?.exists) {
      // Once the original has changed, retry publication: a half-turned pair can't be undone.
      if (!(new File(original).exists && new File(`${original}.tmp`).exists)) {
        try {
          publishRotationFile(uri);
          publishRotationFile(original);
          marker.delete();
          return;
        } catch {}
      }
      throw e;
    }
    // Keep a .tmp whose target is already gone so listing puts the complete replacement back.
    for (const target of hasOriginal ? [original, uri] : [uri]) {
      try {
        const tmp = new File(`${target}.tmp`);
        if (tmp.exists && new File(target).exists) tmp.delete();
      } catch {}
    }
    throw e;
  }
}

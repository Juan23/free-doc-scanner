import {
  AlphaType, ColorType, FilterMode, MipmapMode, Skia, TileMode, type SkImage, type SkMatrix,
} from '@shopify/react-native-skia';

const minPaperLevel = 24;
const paperBrightnessStart = 0.5;
const paperBrightnessEnd = 0.7;
const paperChromaStart = 0.06;
const paperChromaEnd = 0.12;
// A higher white point gives faint tones more room below the shader's white clamp.
const MAX_HIGHLIGHT_HEADROOM = 0.015;

const reduceEffect = Skia.RuntimeEffect.Make(`
  uniform shader photo;
  uniform float2 size;
  uniform float2 smallSize;

  float3 straight(float4 color) {
    return color.rgb / (color.a > 0.0 ? color.a : 1.0);
  }

  half4 main(float2 p) {
    float2 lo = floor((p - 0.25) * size / smallSize + 0.0005) + 0.5;
    float2 hi = floor((p + 0.25) * size / smallSize + 0.0005) + 0.5;
    float3 sum = straight(photo.eval(lo)) + straight(photo.eval(float2(lo.x, hi.y)))
      + straight(photo.eval(float2(hi.x, lo.y))) + straight(photo.eval(hi));
    return half4(sum * 0.25, 1.0);
  }
`)!;

const cleanEffect = (gray: boolean) => Skia.RuntimeEffect.Make(`
  uniform shader photo;
  uniform shader paperScale;
  uniform shader masks;
  uniform float black;
  uniform float inverseRange;
  uniform float2 paperChroma;
  uniform float paperBrightness;

  half4 main(float2 p) {
    float4 source = photo.eval(p);
    float3 mask = masks.eval(p).rgb;
    float3 rgb = source.rgb / max(source.a, 0.00001);
    float3 v = rgb * paperScale.eval(p).rgb * ${255 / minPaperLevel};
    float3 level = clamp((v - black) * inverseRange, 0.0, 1.0);
    float3 tone = level * (0.68 + 0.32 * level);
    float sum = rgb.r + rgb.g + rgb.b;
    float2 chroma = abs(rgb.rb / max(sum, 0.00001) - paperChroma);
    // Measured against the page's paper, as the local estimate inside a picture follows the picture.
    float paperLike = mask.b * (1.0 - smoothstep(${paperChromaStart}, ${paperChromaEnd}, chroma.x + chroma.y)) * smoothstep(${paperBrightnessStart}, ${paperBrightnessEnd}, sum / paperBrightness);
    // A picture's mask spreads over the paper around it; that paper is cleaned with the rest so it leaves no block.
    rgb = mix(tone, rgb, mask.r * (1.0 - paperLike));
    ${gray ? 'rgb = float3(dot(rgb, float3(0.2126, 0.7152, 0.0722)));' : ''}
    return half4(mix(rgb, float3(1.0), step(0.5, mask.g)) * source.a, source.a);
  }
`)!;

const colorEffect = cleanEffect(false);
const grayEffect = cleanEffect(true);

function withDisposables<T>(draw: (own: <D extends { dispose(): void }>(value: D) => D) => T): T {
  const held: { dispose(): void }[] = [];
  try {
    return draw(value => (held.push(value), value));
  } finally {
    for (const value of held.reverse()) value.dispose();
  }
}

const sample = (image: SkImage, mode: FilterMode, matrix?: SkMatrix) =>
  image.makeShaderOptions(TileMode.Clamp, TileMode.Clamp, mode, MipmapMode.None, matrix);

function readRgba(image: SkImage, width: number, height: number): Uint8Array {
  const rgba = image.readPixels(0, 0, {
    width, height, colorType: ColorType.RGBA_8888, alphaType: AlphaType.Unpremul,
  });
  if (!(rgba instanceof Uint8Array)) throw new Error('Could not read Clean analysis pixels');
  return rgba;
}

function reduce(image: SkImage, width: number, height: number) {
  return withDisposables(own => {
    const surface = Skia.Surface.Make(width, height);
    if (!surface) throw new Error('Could not create Clean analysis surface');
    own(surface);
    const photo = own(sample(image, FilterMode.Nearest));
    const paint = own(Skia.Paint());
    // Keep the four quarter-pixel samples the paper estimator was tuned on.
    paint.setShader(own(reduceEffect.makeShaderWithChildren(
      [image.width(), image.height(), width, height], [photo],
    )));
    const canvas = surface.getCanvas();
    canvas.drawPaint(paint);
    const rgba = canvas.readPixels(0, 0, {
      width, height, colorType: ColorType.RGBA_8888, alphaType: AlphaType.Unpremul,
    });
    if (!(rgba instanceof Uint8Array)) throw new Error('Could not read Clean analysis pixels');
    const small = new Uint8Array(width * height * 3);
    for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) {
      small[j] = rgba[i];
      small[j + 1] = rgba[i + 1];
      small[j + 2] = rgba[i + 2];
    }
    return { small, smallImage: surface.makeImageSnapshot() };
  });
}

function morphImage(image: SkImage, radius: number, dilate: boolean): SkImage {
  const w = image.width();
  const h = image.height();
  return withDisposables(own => {
    const surface = Skia.Surface.Make(w, h);
    if (!surface) throw new Error('Could not create Clean morphology surface');
    own(surface);
    // TileMode.Clamp repeats border pixels so MakeDilate/MakeErode clamp at edges.
    const shader = own(sample(image, FilterMode.Nearest));
    const filter = own(
      dilate
        ? Skia.ImageFilter.MakeDilate(radius, radius, null)
        : Skia.ImageFilter.MakeErode(radius, radius, null),
    );
    const paint = own(Skia.Paint());
    paint.setShader(shader);
    paint.setImageFilter(filter);
    surface.getCanvas().drawPaint(paint);
    return surface.makeImageSnapshot();
  });
}

function morphChain(image: SkImage, steps: readonly [number, boolean][]): Uint8Array {
  let current = image;
  let owned = false;
  try {
    for (const [radius, dilate] of steps) {
      const next = morphImage(current, radius, dilate);
      if (owned) current.dispose();
      current = next;
      owned = true;
    }
    return readRgba(current, image.width(), image.height());
  } finally {
    if (owned) current.dispose();
  }
}

function maskImage(mask: Uint8Array, width: number, height: number): SkImage {
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < mask.length; i++) {
    rgba[4 * i] = mask[i];
    rgba[4 * i + 3] = 255;
  }
  const data = Skia.Data.fromBytes(rgba);
  try {
    const image = Skia.Image.MakeImage(
      { width, height, colorType: ColorType.RGBA_8888, alphaType: AlphaType.Opaque }, data, width * 4,
    );
    if (!image) throw new Error('Could not create Clean mask image');
    return image;
  } finally {
    data.dispose();
  }
}

// Warm light can exceed 0.4 saturation, so dominantColour also rejects warm hues.
const strongSaturation = 0.4;
// A coloured page's colour reaches only part of the frame once white boxes and pictures sit on it.
const strongShare = 0.35;
// The cover's dotted and solid purple differ a little in hue, so one colour spans both.
const strongHueSpread = 0.08;

type Colour = { red: number; blue: number; brightness: number; peak: number };

function dominantColour(colours: Colour[], tolerance: number, needed: number) {
  const middle = Math.floor(colours.length / 2);
  const red = colours.map(c => c.red).sort((a, b) => a - b)[middle];
  const blue = colours.map(c => c.blue).sort((a, b) => a - b)[middle];
  const green = 1 - red - blue;
  // Warm light on white paper can produce the same hue as orange paper.
  if (red > green && green > blue) return null;
  const matching = colours.filter(c => Math.abs(c.red - red) + Math.abs(c.blue - blue) < tolerance);
  if (matching.length <= needed) return null;
  const brightness = matching.reduce((sum, c) => sum + c.brightness, 0) / matching.length;
  const peak = matching.map(c => c.peak).sort((a, b) => a - b)[Math.floor(matching.length / 2)];
  return { brightness, red, blue, peak, tinted: true };
}

function whitePoint(colours: Colour[]) {
  const peaks = colours.map(c => c.peak).sort((a, b) => a - b);
  return peaks[Math.floor(0.95 * (peaks.length - 1))] ?? 0;
}

function colouredPaper(small: Uint8Array, w: number, h: number) {
  const colours: (Colour & { saturation: number })[] = [];
  for (let y = 0; y < h; y += 4) {
    for (let x = 0; x < w; x += 4) {
      const i = 3 * (y * w + x);
      const brightness = small[i] + small[i + 1] + small[i + 2];
      const peak = Math.max(small[i], small[i + 1], small[i + 2]);
      const saturation = (peak - Math.min(small[i], small[i + 1], small[i + 2])) / peak;
      // Saturated paper can have two dark channels.
      if (peak >= 90) colours.push({ red: small[i] / brightness, blue: small[i + 2] / brightness, brightness, peak, saturation });
    }
  }
  const frame = Math.ceil(w / 4) * Math.ceil(h / 4);
  // The tint needs to cover most of the frame so a cast on a page surrounded by desk stays correctable.
  const majority = 0.6 * frame;
  if (colours.length <= majority) return null;
  const strong = dominantColour(colours.filter(c => c.saturation >= strongSaturation), strongHueSpread, strongShare * frame);
  // Pale lines in the white boxes on a cover clip if the gain comes from the colour alone, so the boxes' own white sets it.
  if (strong) return { ...strong, peak: Math.max(strong.peak, whitePoint(colours.filter(c => c.saturation < strongSaturation))), coloured: true };
  // Pale tints are left to white balance: a pale page and white paper under cool light read the same.
  const pale = dominantColour(colours, 0.05, majority);
  if (!pale || Math.abs(pale.red - 1 / 3) + Math.abs(pale.blue - 1 / 3) <= 0.075) return null;
  return { ...pale, coloured: false };
}

function paperColor(small: Uint8Array, w: number, h: number) {
  const dominant = colouredPaper(small, w, h);
  if (dominant) return dominant;
  const samples: number[] = [];
  for (let y = Math.floor(h / 5); y < Math.ceil(h * 4 / 5); y += 2) {
    for (let x = Math.floor(w / 5); x < Math.ceil(w * 4 / 5); x += 2) {
      samples.push((y * w + x) * 3);
    }
  }
  const brightness = (i: number) => small[i] + small[i + 1] + small[i + 2];
  samples.sort((i, j) => brightness(i) - brightness(j));
  const bright = samples.slice(Math.floor(samples.length * 0.7), Math.ceil(samples.length * 0.85));
  let red = 0;
  let blue = 0;
  let sum = 0;
  for (const i of bright) {
    red += small[i];
    blue += small[i + 2];
    sum += brightness(i);
  }
  return {
    brightness: sum / bright.length,
    red: red / Math.max(1, sum),
    blue: blue / Math.max(1, sum),
    peak: 0,
    coloured: false,
    tinted: false,
  };
}

function deskColors(small: Uint8Array, candidate: Uint8Array, w: number, h: number) {
  const cornerSize = Math.max(1, Math.round(Math.min(w, h) * 0.05));
  const colors: { red: number; blue: number }[] = [];
  for (const left of [0, w - cornerSize]) {
    for (const top of [0, h - cornerSize]) {
      let count = 0;
      let red = 0;
      let blue = 0;
      let sum = 0;
      for (let y = top; y < top + cornerSize; y++) {
        for (let x = left; x < left + cornerSize; x++) {
          const i = y * w + x;
          if (!candidate[i]) continue;
          count++;
          red += small[3 * i];
          blue += small[3 * i + 2];
          sum += small[3 * i] + small[3 * i + 1] + small[3 * i + 2];
        }
      }
      if (count > 0.7 * cornerSize ** 2) {
        colors.push({ red: red / Math.max(1, sum), blue: blue / Math.max(1, sum) });
      }
    }
  }
  return colors;
}

function forNeighbours(i: number, w: number, n: number, visit: (j: number) => void) {
  const x = i % w;
  if (x > 0) visit(i - 1);
  if (x < w - 1) visit(i + 1);
  if (i >= w) visit(i - w);
  if (i + w < n) visit(i + w);
}

function flood(candidate: Uint8Array, w: number, seeds: number[], crosses?: (i: number, j: number) => boolean) {
  const reached = new Uint8Array(candidate.length);
  const queue = new Int32Array(candidate.length);
  let tail = 0;
  const add = (i: number) => {
    if (candidate[i] && !reached[i]) {
      reached[i] = 1;
      queue[tail++] = i;
    }
  };
  for (const i of seeds) add(i);
  let current = 0;
  const visit = crosses ? (j: number) => {
    if (candidate[j] && !reached[j] && crosses(current, j)) add(j);
  } : add;
  for (let head = 0; head < tail; head++) {
    current = queue[head];
    forNeighbours(current, w, reached.length, visit);
  }
  return reached;
}

function border(w: number, h: number) {
  const seeds: number[] = [];
  for (let x = 0; x < w; x++) seeds.push(x, (h - 1) * w + x);
  for (let y = 0; y < h; y++) seeds.push(y * w, y * w + w - 1);
  return seeds;
}

// Levels are shares of the paper's brightness.
const inkLevel = 0.43;
const paperLevel = 0.8;
const shadePaperLevel = 0.82;
// Grey stays a clear step under paper, so a gently shaded page has no hard outline.
const greyTop = 0.7;
const flatStep = 0.06;
export const paperTest = (paperBrightnessStart + paperBrightnessEnd) / 2;
const paperChromaTest = (paperChromaStart + paperChromaEnd) / 2;

const hardShare = 0.7;
// A shadow darkens the ink under it by the paper's own factor; printed grey leaves it as dark as on paper.
const shadowedInk = 1.8;

const lowerQuartile = (values: number[]) => values.sort((a, b) => a - b)[Math.floor(values.length / 4)];

function keepBroadShadows(shade: Uint8Array, w: number) {
  const result = new Uint8Array(shade.length);
  const area = new Int32Array(shade.length);
  // Drop shaded areas under 2% of the frame, since blurred print can also blend into paper.
  const minimum = shade.length * 0.02;
  let size = 0;
  const add = (i: number) => {
    if (!shade[i]) return;
    shade[i] = 0;
    area[size++] = i;
  };
  for (let i = 0; i < shade.length; i++) {
    if (!shade[i]) continue;
    size = 0;
    add(i);
    for (let head = 0; head < size; head++) forNeighbours(area[head], w, shade.length, add);
    if (size >= minimum) for (let j = 0; j < size; j++) result[area[j]] = 1;
  }
  return result;
}

// Printed grey has a hard outline to paper or ink; a soft shadow fades into the paper or comes in over the page's edge.
function printedGrey(small: Uint8Array, smallImage: SkImage, paper: Uint8Array, shadedPaper: Uint8Array, radius: number, w: number, h: number, brightness: number) {
  const n = w * h;
  const levelsOf = (rgb: Uint8Array, step: number) =>
    Float32Array.from({ length: n }, (_, i) => (rgb[step * i] + rgb[step * i + 1] + rgb[step * i + 2]) / brightness);
  const levels = levelsOf(small, 3);
  const grey = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    let flat = true;
    forNeighbours(i, w, n, j => { flat &&= Math.abs(levels[j] - levels[i]) < flatStep; });
    grey[i] = Number(!shadedPaper[i] && flat && levels[i] >= inkLevel && levels[i] < greyTop);
  }
  // Text and specks inside a grey area belong to it, not to its outline.
  const surround = flood(grey.map(v => 1 - v), w, border(w, h));
  const printed = new Uint8Array(n);
  const seen = new Uint8Array(n);
  const region = new Int32Array(n);
  const areas: Int32Array[] = [];
  for (let start = 0; start < n; start++) {
    if (!grey[start] || seen[start]) continue;
    let size = 0;
    seen[start] = 1;
    region[size++] = start;
    for (let head = 0; head < size; head++) {
      forNeighbours(region[head], w, n, j => {
        if (!surround[j] && !seen[j] && levels[j] < paperLevel) {
          seen[j] = 1;
          region[size++] = j;
        }
      });
    }
    // The paper estimate follows only grey that covers its closing's footprint; smaller grey keeps its tone anyway.
    if (size >= (2 * radius + 1) ** 2) areas.push(region.slice(0, size));
  }
  if (!areas.length) return printed;

  const darkest = levelsOf(morphChain(smallImage, [[2, false]]), 4);
  const brightest = levelsOf(morphChain(smallImage, [[2, true]]), 4);
  const paperLevels = levelsOf(paper, 4);
  const inkOnPaper: number[] = [];
  for (let i = 0; i < n; i++) if (levels[i] < inkLevel && paperLevels[i] >= paperLevel) inkOnPaper.push(darkest[i]);
  const paperInk = inkOnPaper.length ? lowerQuartile(inkOnPaper) : inkLevel;
  for (const area of areas) {
    let outline = 0;
    let hard = 0;
    let greyCount = 0;
    let greySum = 0;
    const ink: number[] = [];
    for (const i of area) {
      const x = i % w;
      greyCount += grey[i];
      greySum += grey[i] * levels[i];
      if (darkest[i] < inkLevel) ink.push(darkest[i]);
      outline += Number(x === 0) + Number(x === w - 1) + Number(i < w) + Number(i >= n - w);
      forNeighbours(i, w, n, j => {
        if (!surround[j]) return;
        outline++;
        hard += Number(brightest[j] >= paperLevel || darkest[j] < inkLevel);
      });
    }
    if (hard < hardShare * outline) continue;
    if (ink.length && lowerQuartile(ink) < (greySum / greyCount) * paperInk * shadowedInk) continue;
    for (const i of area) printed[i] = 1;
  }
  return printed;
}

function estimatePaper(small: Uint8Array, smallImage: SkImage, w: number, h: number) {
  const reference = paperColor(small, w, h);
  const { abs, max } = Math;
  const radius = max(1, Math.round(max(w, h) / 115));
  const paper = morphChain(smallImage, [[radius, true], [radius, false]]);
  let outside = new Uint8Array(w * h);
  // Desk removal leaves white flecks on the shaded edges of coloured pages.
  if (reference.coloured) return { paper, art: null, open: null, outside, reference, hasBroadShadow: false };

  const candidate = new Uint8Array(w * h);
  const ink = new Uint8Array(w * h);
  const paperish = new Uint8Array(w * h);
  const shade = new Uint8Array(w * h);
  const litPaper: number[] = [];
  for (let i = 0; i < candidate.length; i++) {
    const r = small[3 * i];
    const g = small[3 * i + 1];
    const b = small[3 * i + 2];
    const sum = r + g + b;
    const chroma = abs(r - sum * reference.red) + abs(b - sum * reference.blue);
    candidate[i] = Number(sum < reference.brightness * 0.45
      || (sum < reference.brightness * 0.90 && chroma > sum * 0.065));
    paperish[i] = Number(sum >= reference.brightness * paperTest && chroma < sum * paperChromaTest);
    const localPaper = paper[4 * i] + paper[4 * i + 1] + paper[4 * i + 2];
    shade[i] = Number(sum >= reference.brightness * 0.23 && sum >= localPaper * shadePaperLevel && chroma < sum * 0.10);
    if (paperish[i] && sum >= reference.brightness * paperLevel) litPaper.push(i);
  }
  const desk = deskColors(small, candidate, w, h);
  // Requiring three corners protects photos and bands printed to the page edge.
  if (desk.length >= 3) {
    for (let i = 0; i < candidate.length; i++) {
      if (!candidate[i]) continue;
      const r = small[3 * i];
      const b = small[3 * i + 2];
      const sum = r + small[3 * i + 1] + b;
      candidate[i] = Number(sum < 60 || desk.some(color =>
        abs(r - sum * color.red) + abs(b - sum * color.blue) < sum * 0.075,
      ));
    }
    outside = flood(candidate, w, border(w, h));
  }

  // A cast shadow joins lit paper through small changes in tone.
  const connectedShade = flood(shade, w, litPaper, (i, j) =>
    max(abs(small[3 * i] - small[3 * j]), abs(small[3 * i + 1] - small[3 * j + 1]),
      abs(small[3 * i + 2] - small[3 * j + 2])) <= 10);
  for (let i = 0; i < shade.length; i++) {
    const sum = small[3 * i] + small[3 * i + 1] + small[3 * i + 2];
    shade[i] = sum < reference.brightness * greyTop ? connectedShade[i] : 0;
  }
  const shadedPaper = keepBroadShadows(shade, w);
  const printed = printedGrey(small, smallImage, paper, shadedPaper, radius, w, h, reference.brightness);
  const inkCutoff = reference.brightness * inkLevel;
  // Near shade dark enough to overlap the ink cutoff, use local paper to keep blurred print out of artwork.
  const darkShade = shadedPaper.map((shaded, i) => {
    if (!shaded) return 0;
    const localPaper = paper[4 * i] + paper[4 * i + 1] + paper[4 * i + 2];
    return Number(localPaper * shadePaperLevel < inkCutoff);
  });
  const nearShade = darkShade.includes(1)
    ? withDisposables(own => morphChain(own(maskImage(darkShade, w, h)), [[radius, true]]))
    : null;
  for (let i = 0; i < ink.length; i++) {
    if (!outside[i] && !shadedPaper[i]) {
      const r = small[3 * i];
      const b = small[3 * i + 2];
      const sum = r + small[3 * i + 1] + b;
      const localPaper = paper[4 * i] + paper[4 * i + 1] + paper[4 * i + 2];
      const cutoff = nearShade?.[4 * i] ? localPaper * inkLevel : inkCutoff;
      const chroma = abs(r - sum * reference.red) + abs(b - sum * reference.blue);
      ink[i] = Number(chroma > sum * 0.085 || sum < cutoff);
    }
    printed[i] *= 1 - outside[i];
    // Grey above paperTest would otherwise pass as open paper and be cleaned with it.
    paperish[i] *= 1 - printed[i];
  }
  const inkImage = maskImage(ink, w, h);
  const printedImage = printed.includes(1) ? maskImage(printed, w, h) : null;
  let art: Uint8Array;
  try {
    // Opening removes thin print strokes. Closing joins artwork into a solid mask.
    art = morphChain(inkImage, [[2, false], [13, true], [8, false]]);
    if (printedImage) {
      // Printed grey skips the closing, which would shut in the white boxes of a grey panel.
      const printedArt = morphChain(printedImage, [[radius, true]]);
      for (let i = 0; i < art.length; i += 4) art[i] |= printedArt[i];
    }
  } finally {
    inkImage.dispose();
    printedImage?.dispose();
  }

  // Paper the mask spread over is open to the page; paper-coloured parts of a photo are shut in by the photo.
  const seeds: number[] = [];
  for (let i = 0; i < paperish.length; i++) if (paperish[i] && !art[4 * i]) seeds.push(i);
  const open = flood(paperish, w, seeds);
  return { paper, art, open, outside, reference, hasBroadShadow: shadedPaper.includes(1) };
}

function mapImage(pixels: Uint16Array, width: number, height: number) {
  const data = Skia.Data.fromBytes(new Uint8Array(pixels.buffer));
  try {
    const image = Skia.Image.MakeImage(
      { width, height, colorType: ColorType.RGBA_F16, alphaType: AlphaType.Opaque }, data, width * 8,
    );
    if (!image) throw new Error('Could not create Clean map');
    return image;
  } finally {
    data.dispose();
  }
}

// Half-float texels retain enough scale precision for 8-bit output after interpolation.
const halfOne = 0x3c00;
const halfPaperScales = Uint16Array.from({ length: 256 }, (_, paper) => {
  const scale = minPaperLevel / Math.max(minPaperLevel, paper);
  const exponent = Math.floor(Math.log2(scale));
  return ((exponent + 15) << 10) + Math.round((scale / 2 ** exponent - 1) * 1024);
});

type DrawOptions = { gpu?: boolean; readback?: boolean };

export type PreparedClean = {
  draw(source: SkImage, strength: number, gray: boolean, options?: DrawOptions): SkImage;
  dispose(): void;
};

export function prepareClean(image: SkImage): PreparedClean {
  const width = image.width();
  const height = image.height();
  const scale = Math.min(1, 360 / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  const { small, smallImage } = reduce(image, w, h);
  let analysis: ReturnType<typeof estimatePaper>;
  try {
    analysis = estimatePaper(small, smallImage, w, h);
  } finally {
    smallImage.dispose();
  }
  const { paper, art, open, outside, reference, hasBroadShadow } = analysis;
  // Keep paper near artwork even on tinted pages, where the paper estimate is capped.
  let tintedArtwork = false;
  if (reference.tinted && art) {
    let artworkPixels = 0;
    for (let i = 0; i < art.length; i += 4) artworkPixels += art[i];
    tintedArtwork = artworkPixels >= 0.1 * w * h;
  }
  const highlightHeadroom = reference.coloured || tintedArtwork || hasBroadShadow ? 0 : MAX_HIGHLIGHT_HEADROOM;
  const scales = new Uint16Array(w * h * 4);
  const masks = new Uint16Array(w * h * 4);
  const { red, blue, brightness } = reference;
  // On tinted paper the closing fills gaps between bright pictures with their colour, which turns the paper there cyan.
  const cap = reference.tinted ? [red, 1 - red - blue, blue].map(share => share * brightness * 1.05) : [255, 255, 255];
  for (let i = 0; i < outside.length; i++) {
    // One gain for the whole coloured page: a local paper estimate takes bright pictures for paper and rings them.
    for (let c = 0; c < 3; c++) {
      scales[4 * i + c] = halfPaperScales[reference.coloured ? reference.peak : Math.min(paper[4 * i + c], Math.round(cap[c]))];
    }
    scales[4 * i + 3] = halfOne;
    masks[4 * i] = (art?.[4 * i] ?? 0) * halfOne;
    masks[4 * i + 1] = outside[i] * halfOne;
    masks[4 * i + 2] = (open?.[i] ?? 0) * halfOne;
    masks[4 * i + 3] = halfOne;
  }
  const paperMap = mapImage(scales, w, h);
  let maskMap: SkImage;
  try {
    maskMap = mapImage(masks, w, h);
  } catch (error) {
    paperMap.dispose();
    throw error;
  }

  return {
    draw(source: SkImage, strength: number, gray: boolean, { gpu = true, readback = false }: DrawOptions = {}): SkImage {
      const outW = source.width();
      const outH = source.height();
      const amount = Math.max(0, Math.min(2, strength));
      const black = 0.13 + 0.09 * amount;
      const aboveNormal = Math.max(0, amount - 1);
      const white = 0.98 - 0.01 * Math.min(amount, 1) - 0.11 * aboveNormal
        + highlightHeadroom * (1 - aboveNormal);
      return withDisposables(own => {
        const offscreen = gpu ? Skia.Surface.MakeOffscreen(outW, outH) : null;
        const surface = offscreen ?? Skia.Surface.Make(outW, outH);
        if (!surface) throw new Error('Could not create Clean output surface');
        own(surface);
        const photo = own(sample(source, FilterMode.Nearest));
        const scale = own(Skia.Matrix().scale(outW / w, outH / h));
        const paper = own(sample(paperMap, FilterMode.Linear, scale));
        const masks = own(sample(maskMap, FilterMode.Linear, scale));
        const paint = own(Skia.Paint());
        const effect = gray ? grayEffect : colorEffect;
        paint.setShader(own(effect.makeShaderWithChildren(
          [black, 1 / (white - black), reference.red, reference.blue, reference.brightness / 255], [photo, paper, masks],
        )));
        surface.getCanvas().drawPaint(paint);
        const output = surface.makeImageSnapshot();
        if (!readback || !offscreen) return output;
        own(output);
        const raster = output.makeNonTextureImage();
        if (!raster) throw new Error('Could not read Clean preview');
        return raster;
      });
    },
    dispose() {
      paperMap.dispose();
      maskMap.dispose();
    },
  };
}

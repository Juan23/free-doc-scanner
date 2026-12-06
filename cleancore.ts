import {
  AlphaType, ColorType, FilterMode, MipmapMode, Skia, TileMode, type SkImage, type SkMatrix,
} from '@shopify/react-native-skia';

const minPaperLevel = 24;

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
  uniform float colouredPaper;
  uniform float2 paperChroma;

  half4 main(float2 p) {
    float4 source = photo.eval(p);
    float2 mask = masks.eval(p).rg;
    float3 rgb = source.rgb / max(source.a, 0.00001);
    float peak = max(rgb.r, max(rgb.g, rgb.b));
    float3 v = rgb * paperScale.eval(p).rgb * ${255 / minPaperLevel};
    if (colouredPaper > 0.0) v = float3(max(v.r, max(v.g, v.b)));
    float3 level = clamp((v - black) * inverseRange, 0.0, 1.0);
    float3 tone = level * (0.68 + 0.32 * level);
    if (colouredPaper > 0.0) {
      float sum = rgb.r + rgb.g + rgb.b;
      float2 delta = abs(rgb.rb / max(sum, 0.00001) - paperChroma);
      float artwork = smoothstep(0.05, 0.085, delta.x + delta.y);
      rgb = mix(tone * 0.9 * rgb / max(peak, 0.00001), rgb, artwork);
    } else {
      rgb = mix(tone, rgb, mask.r);
    }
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

function colouredPaper(small: Uint8Array, w: number, h: number) {
  const colours: { red: number; blue: number; brightness: number }[] = [];
  for (let y = 0; y < h; y += 4) {
    for (let x = 0; x < w; x += 4) {
      const i = 3 * (y * w + x);
      const brightness = small[i] + small[i + 1] + small[i + 2];
      if (brightness >= 270) colours.push({ red: small[i] / brightness, blue: small[i + 2] / brightness, brightness });
    }
  }
  // The tint needs to cover most of the frame so a cast on a page surrounded by desk stays correctable.
  const majority = 0.6 * Math.ceil(w / 4) * Math.ceil(h / 4);
  if (colours.length <= majority) return null;
  const middle = Math.floor(colours.length / 2);
  const red = colours.map(c => c.red).sort((a, b) => a - b)[middle];
  const blue = colours.map(c => c.blue).sort((a, b) => a - b)[middle];
  if (Math.abs(red - 1 / 3) + Math.abs(blue - 1 / 3) <= 0.075) return null;
  const green = 1 - red - blue;
  // Warm light on white paper can produce the same hue as orange paper.
  if (red > green && green > blue) return null;
  const matching = colours.filter(c => Math.abs(c.red - red) + Math.abs(c.blue - blue) < 0.035);
  if (matching.length <= majority) return null;
  const brightness = matching.reduce((sum, c) => sum + c.brightness, 0) / matching.length;
  return { brightness, red, blue, coloured: true };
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
    coloured: false,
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

function edgeConnected(candidate: Uint8Array, w: number, h: number) {
  const outside = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let tail = 0;
  const add = (i: number) => {
    if (candidate[i] && !outside[i]) {
      outside[i] = 1;
      queue[tail++] = i;
    }
  };
  for (let x = 0; x < w; x++) {
    add(x);
    add((h - 1) * w + x);
  }
  for (let y = 0; y < h; y++) {
    add(y * w);
    add(y * w + w - 1);
  }
  for (let head = 0; head < tail; head++) {
    const i = queue[head];
    const x = i % w;
    if (x > 0) add(i - 1);
    if (x < w - 1) add(i + 1);
    if (i >= w) add(i - w);
    if (i + w < outside.length) add(i + w);
  }
  return outside;
}

function estimatePaper(small: Uint8Array, smallImage: SkImage, w: number, h: number) {
  const reference = paperColor(small, w, h);
  const { abs, max } = Math;
  const candidate = new Uint8Array(w * h);
  const ink = new Uint8Array(w * h);
  for (let i = 0; i < candidate.length; i++) {
    const r = small[3 * i];
    const g = small[3 * i + 1];
    const b = small[3 * i + 2];
    const sum = r + g + b;
    const chroma = abs(r - sum * reference.red) + abs(b - sum * reference.blue);
    candidate[i] = Number(sum < reference.brightness * 0.45
      || (sum < reference.brightness * 0.90 && chroma > sum * 0.065));
    ink[i] = Number(chroma > sum * 0.085 || sum < reference.brightness * 0.43);
  }
  const desk = deskColors(small, candidate, w, h);
  // Requiring three corners protects photos and bands printed to the page edge.
  let outside = new Uint8Array(w * h);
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
    outside = edgeConnected(candidate, w, h);
  }
  const radius = max(1, Math.round(max(w, h) / 115));
  const paper = morphChain(smallImage, [[radius, true], [radius, false]]);
  if (reference.coloured) return { paper, art: null, outside, reference };

  for (let i = 0; i < ink.length; i++) ink[i] *= 1 - outside[i];
  const inkImage = maskImage(ink, w, h);
  let art: Uint8Array;
  try {
    // Opening removes thin text strokes; closing joins artwork tones into a solid mask (dilations 3 + 10 = 13).
    art = morphChain(inkImage, [[2, false], [13, true], [8, false]]);
  } finally {
    inkImage.dispose();
  }

  return { paper, art, outside, reference };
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
  const { paper, art, outside, reference } = analysis;
  const channels = [reference.red, 1 - reference.red - reference.blue, reference.blue];
  const peakChannel = channels.indexOf(Math.max(...channels));
  const scales = new Uint16Array(w * h * 4);
  const masks = new Uint16Array(w * h * 4);
  for (let i = 0; i < outside.length; i++) {
    for (let c = 0; c < 3; c++) {
      scales[4 * i + c] = halfPaperScales[paper[4 * i + (reference.coloured ? peakChannel : c)]];
    }
    scales[4 * i + 3] = halfOne;
    masks[4 * i] = (art?.[4 * i] ?? 0) * halfOne;
    masks[4 * i + 1] = outside[i] * halfOne;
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
      const white = 0.96 - 0.08 * amount;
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
          [black, 1 / (white - black), Number(reference.coloured), reference.red, reference.blue], [photo, paper, masks],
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

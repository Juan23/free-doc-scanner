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

  half4 main(float2 p) {
    float4 source = photo.eval(p);
    float2 mask = masks.eval(p).rg;
    float3 rgb = source.rgb / max(source.a, 0.00001);
    float3 v = rgb * paperScale.eval(p).rgb * ${255 / minPaperLevel};
    float3 level = clamp((v - black) * inverseRange, 0.0, 1.0);
    float3 tone = level * (0.68 + 0.32 * level);
    rgb = mix(tone, rgb, mask.r);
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

function paperColor(small: Uint8Array, w: number, h: number) {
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
  return { brightness: sum / bright.length, red: red / Math.max(1, sum), blue: blue / Math.max(1, sum) };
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
  for (let i = 0; i < ink.length; i++) ink[i] *= 1 - outside[i];
  const radius = max(1, Math.round(max(w, h) / 115));
  const paper = morphChain(smallImage, [[radius, true], [radius, false]]);
  const inkImage = maskImage(ink, w, h);
  let art: Uint8Array;
  try {
    // Consecutive dilations of radii 3 and 10 are equivalent to radius 13.
    art = morphChain(inkImage, [[2, false], [13, true], [8, false]]);
  } finally {
    inkImage.dispose();
  }

  return { paper, art, outside };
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
  let paper: Uint8Array;
  let art: Uint8Array;
  let outside: Uint8Array;
  try {
    ({ paper, art, outside } = estimatePaper(small, smallImage, w, h));
  } finally {
    smallImage.dispose();
  }
  const scales = new Uint16Array(w * h * 4);
  const masks = new Uint16Array(w * h * 4);
  for (let i = 0; i < outside.length; i++) {
    for (let c = 0; c < 3; c++) scales[4 * i + c] = halfPaperScales[paper[4 * i + c]];
    scales[4 * i + 3] = halfOne;
    masks[4 * i] = art[4 * i] * halfOne;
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
          [black, 1 / (white - black)], [photo, paper, masks],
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

export function cleanCore(image: SkImage, strength: number, gray: boolean, options?: DrawOptions): SkImage {
  const prepared = prepareClean(image);
  try {
    return prepared.draw(image, strength, gray, options);
  } finally {
    prepared.dispose();
  }
}

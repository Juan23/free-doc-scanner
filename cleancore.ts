import { AlphaType, ColorType, Skia, type SkImage } from '@shopify/react-native-skia';

const minPaperLevel = 24;

function reduce(pixels: Uint8Array, width: number, height: number, w: number, h: number) {
  const { floor } = Math;
  const small = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) {
    const top = floor((y + 0.25) * height / h) * width;
    const bottom = floor((y + 0.75) * height / h) * width;
    for (let x = 0; x < w; x++) {
      const left = floor((x + 0.25) * width / w);
      const right = floor((x + 0.75) * width / w);
      const i = (y * w + x) * 3;
      for (let c = 0; c < 3; c++) {
        small[i + c] = (pixels[4 * (top + left) + c] + pixels[4 * (top + right) + c]
          + pixels[4 * (bottom + left) + c] + pixels[4 * (bottom + right) + c] + 2) >> 2;
      }
    }
  }
  return small;
}

function morph(
  source: Uint8Array, w: number, h: number, stride: number, radius: number, dilate: boolean,
) {
  const { max, min } = Math;
  const combine = dilate ? max : min;
  // Transpose each pass so the same horizontal filter covers both axes.
  const pass = (pixels: Uint8Array, width: number, height: number) => {
    const result = new Uint8Array(pixels.length);
    for (let y = 0; y < height; y++) {
      const row = y * width;
      for (let x = 0; x < width; x++) {
        const left = max(0, x - radius);
        const right = min(width - 1, x + radius);
        const dest = (x * height + y) * stride;
        for (let c = 0; c < stride; c++) {
          let value = pixels[(row + left) * stride + c];
          for (let k = left + 1; k <= right; k++) value = combine(value, pixels[(row + k) * stride + c]);
          result[dest + c] = value;
        }
      }
    }
    return result;
  };
  return pass(pass(source, w, h), h, w);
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

function estimatePaper(small: Uint8Array, w: number, h: number) {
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
  const paper = morph(morph(small, w, h, 3, radius, true), w, h, 3, radius, false);
  // Opening removes individual strokes and closing joins the tones within artwork.
  const open = morph(morph(ink, w, h, 1, 2, false), w, h, 1, 3, true);
  const art = morph(morph(open, w, h, 1, 10, true), w, h, 1, 8, false);

  const map = new Float32Array(w * h * 5);
  for (let i = 0; i < outside.length; i++) {
    for (let c = 0; c < 3; c++) map[5 * i + c] = 255 / max(minPaperLevel, paper[3 * i + c]);
    map[5 * i + 3] = art[i];
    map[5 * i + 4] = outside[i];
  }
  return map;
}

function applyLevels(
  pixels: Uint8Array, width: number, height: number, map: Float32Array,
  w: number, h: number, strength: number, gray: boolean,
) {
  const amount = Math.max(0, Math.min(2, strength));
  const black = 0.13 + 0.09 * amount;
  const white = 0.96 - 0.08 * amount;
  const tones = new Uint8Array(Math.ceil(255 ** 2 / minPaperLevel) + 1);
  for (let i = 0; i < tones.length; i++) {
    const level = Math.max(0, Math.min(1, (i / 255 - black) / (white - black)));
    tones[i] = Math.round(255 * level * (0.68 + 0.32 * level));
  }
  const left = new Int32Array(width);
  const mix = new Float32Array(width);
  for (let x = 0; x < width; x++) {
    const px = Math.max(0, Math.min(w - 1, (x + 0.5) * w / width - 0.5));
    left[x] = Math.min(w - 2, Math.floor(px)) * 5;
    mix[x] = px - left[x] / 5;
  }

  const row = new Float32Array(w * 5);
  for (let y = 0, i = 0; y < height; y++) {
    const py = Math.max(0, Math.min(h - 1, (y + 0.5) * h / height - 0.5));
    const top = Math.floor(py) * row.length;
    const bottom = Math.min(h - 1, Math.floor(py) + 1) * row.length;
    const t = py % 1;
    for (let j = 0; j < row.length; j++) row[j] = map[top + j] + t * (map[bottom + j] - map[top + j]);

    for (let x = 0; x < width; x++, i += 4) {
      const j = left[x];
      const a = mix[x];
      const outside = row[j + 4] + a * (row[j + 9] - row[j + 4]);
      if (outside >= 0.5) {
        pixels[i] = pixels[i + 1] = pixels[i + 2] = 255;
        continue;
      }
      const art = row[j + 3] + a * (row[j + 8] - row[j + 3]);
      let r = pixels[i];
      let g = pixels[i + 1];
      let b = pixels[i + 2];
      if (art < 1) {
        const nr = r * (row[j] + a * (row[j + 5] - row[j]));
        const ng = g * (row[j + 1] + a * (row[j + 6] - row[j + 1]));
        const nb = b * (row[j + 2] + a * (row[j + 7] - row[j + 2]));
        const tr = tones[(nr + 0.5) | 0];
        const tg = tones[(ng + 0.5) | 0];
        const tb = tones[(nb + 0.5) | 0];
        r = tr + art * (r - tr) + 0.5;
        g = tg + art * (g - tg) + 0.5;
        b = tb + art * (b - tb) + 0.5;
      }
      if (gray) r = g = b = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      pixels[i] = r;
      pixels[i + 1] = g;
      pixels[i + 2] = b;
    }
  }
}

export function cleanCore(image: SkImage, strength: number, gray: boolean): SkImage {
  const width = image.width();
  const height = image.height();
  const info = { width, height, colorType: ColorType.RGBA_8888, alphaType: AlphaType.Unpremul };
  const pixels = image.readPixels(0, 0, info);
  if (!(pixels instanceof Uint8Array)) throw new Error('Could not read Clean pixels');

  const scale = Math.min(1, 360 / Math.max(width, height));
  const w = Math.max(2, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  const small = reduce(pixels, width, height, w, h);
  const map = estimatePaper(small, w, h);
  applyLevels(pixels, width, height, map, w, h, strength, gray);
  const data = Skia.Data.fromBytes(pixels);
  try {
    const result = Skia.Image.MakeImage(info, data, width * 4);
    if (!result) throw new Error('Could not create Clean image');
    return result;
  } finally {
    data.dispose();
  }
}

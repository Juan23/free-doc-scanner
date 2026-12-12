import { AlphaType, ColorType, ImageFormat, Skia, TileMode, type SkImage, type SkRect } from '@shopify/react-native-skia';
import { File } from 'expo-file-system';
import { AppState } from 'react-native';

import { backgroundCount } from './clean';
import { findPageCore } from './cropcore';
import { decodePage, readPage } from './scans';
import { readUpright, turnedImage } from './upright';

export type Point = { x: number; y: number };
/** Page corners in photo pixels: top-left, top-right, bottom-right, bottom-left. */
export type Quad = [Point, Point, Point, Point];
/** A photo's size and the corners of the page in it. */
export type FoundPage = { width: number; height: number; corners: Quad };

const whole = (w: number, h: number): Quad => [
  { x: 0, y: 0 },
  { x: w, y: 0 },
  { x: w, y: h },
  { x: 0, y: h },
];

/** True when the corners go round the outline in order without crossing or folding in. */
export function isConvex(q: Quad): boolean {
  const turns = q.map((p, i) => {
    const a = q[(i + 1) % 4];
    const b = q[(i + 2) % 4];
    return (a.x - p.x) * (b.y - a.y) - (a.y - p.y) * (b.x - a.x);
  });
  return turns.every((t) => t > 0) || turns.every((t) => t < 0);
}

/** When no page stands out, the corners are the whole photo's. */
export async function findPage(uri: string): Promise<FoundPage> {
  const image = await readPage(uri);
  try {
    return findPageInImage(image);
  } finally {
    image.dispose();
  }
}

/** Shares one decoded image with corner review until crop() or dispose() takes ownership. */
export async function reviewPhoto(uri: string, checkQuickScan = false) {
  const bytes = await new File(uri).bytes();
  const image = decodePage(bytes);
  let source: { image: SkImage; bytes: Uint8Array } | undefined = { image, bytes };
  try {
    return {
      ...findPageInImage(image, checkQuickScan),
      image,
      crop(corners: Quad, dest: string) {
        const captured = source;
        source = undefined;
        // The camera file is still available if a previous save failed.
        return captured
          ? writeCrop(captured.image, captured.bytes, corners, dest)
          : cropPage(uri, corners, dest);
      },
      dispose() {
        source?.image.dispose();
        source = undefined;
      },
    };
  } catch (error) {
    image.dispose();
    throw error;
  }
}

function findPageInImage(image: SkImage, checkQuickScan = false) {
  return { width: image.width(), height: image.height(), ...findPageCore(image, checkQuickScan) };
}

/** The 3x3 matrix, row by row, that moves each `from` point onto the matching `to` point. */
function perspective(from: Quad, to: Quad): number[] {
  // Eight equations in the matrix's eight unknowns (the ninth is 1), solved by elimination.
  const rows: number[][] = [];
  from.forEach(({ x, y }, i) => {
    const { x: u, y: v } = to[i];
    rows.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u]);
    rows.push([0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  });
  for (let c = 0; c < 8; c++) {
    const pivot = rows.slice(c).reduce((b, r, i) => (Math.abs(r[c]) > Math.abs(rows[b][c]) ? c + i : b), c);
    [rows[c], rows[pivot]] = [rows[pivot], rows[c]];
    if (Math.abs(rows[c][c]) < 1e-12) throw new Error('corners are in a line');
    for (let r = 0; r < 8; r++) {
      if (r === c) continue;
      const f = rows[r][c] / rows[c][c];
      for (let k = c; k < 9; k++) rows[r][k] -= f * rows[c][k];
    }
  }
  return [...rows.map((r, i) => r[8] / r[i]), 1];
}

// A phone's main camera has a focal length of about 0.72 of the photo's long side (24 to 28 mm equivalent);
// a cropped photo keeps that side.
const FOCAL_PER_LONG_SIDE = 0.72;
// How far the focal length read from the corners may stray from that: it is noisy on a page seen nearly flat.
const FOCAL_SPREAD = 1.25;

type Vec = [number, number, number];
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/**
 * Width over height of the rectangle whose photo is `corners`, from the camera's perspective
 * (Zhang and He, "Whiteboard scanning and image enhancement", 2007). NaN when the corners are in a line.
 */
export function pageAspect([tl, tr, br, bl]: Quad, width: number, height: number): number {
  const [m1, m2, m3, m4] = [tl, tr, bl, br].map(({ x, y }): Vec => [x - width / 2, y - height / 2, 1]);
  const k2 = dot(cross(m1, m4), m3) / dot(cross(m2, m4), m3);
  const k3 = dot(cross(m1, m4), m2) / dot(cross(m3, m4), m2);
  const n2 = m2.map((v, i) => k2 * v - m1[i]);
  const n3 = m3.map((v, i) => k3 * v - m1[i]);
  const prior = FOCAL_PER_LONG_SIDE * Math.max(width, height);
  // Two sides that are parallel, or within 1% of it, leave the focal length unknown.
  const parallel = Math.abs(k2 - 1) < 0.01 || Math.abs(k3 - 1) < 0.01;
  const f2 = -(n2[0] * n3[0] + n2[1] * n3[1]) / (n2[2] * n3[2]);
  const f = !parallel && f2 > 0 ? Math.min(prior * FOCAL_SPREAD, Math.max(prior / FOCAL_SPREAD, Math.sqrt(f2))) : prior;
  return Math.sqrt(((n2[0] ** 2 + n2[1] ** 2) / f ** 2 + n2[2] ** 2) / ((n3[0] ** 2 + n3[1] ** 2) / f ** 2 + n3[2] ** 2));
}

/** Whether a JPEG has no EXIF block: a PDF shows EXIF-turned pixels sideways. */
function isPlainJpeg(b: Uint8Array): boolean {
  if (b[0] !== 0xff || b[1] !== 0xd8) return false;
  for (let i = 2; i + 9 < b.length && b[i] === 0xff; i += 2 + ((b[i + 2] << 8) | b[i + 3])) {
    const marker = b[i + 1];
    if (marker === 0xe1) return false;
    // Start-of-frame markers, all but DHT (c4), JPG (c8) and DAC (cc).
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return true;
  }
  return false;
}

const isWhole = (corners: Quad, width: number, height: number) =>
  whole(width, height).every((p, i) => p.x === corners[i].x && p.y === corners[i].y);

/**
 * Cuts the page inside `corners` out of the photo, straightens it, stands its text upright and writes
 * it to `dest` as a JPEG: one encode in all, none for an upright whole photo with no EXIF block.
 */
export async function cropPage(uri: string, corners: Quad, dest: string): Promise<void> {
  const photo = await new File(uri).bytes();
  await writeCrop(decodePage(photo), photo, corners, dest);
}

async function writeCrop(decoded: SkImage, photo: Uint8Array, corners: Quad, dest: string): Promise<void> {
  let image: SkImage | undefined = decoded;
  let page: SkImage | undefined;
  let upright: SkImage | undefined;
  try {
    const wholePhoto = isWhole(corners, image.width(), image.height());
    if (wholePhoto) {
      page = image;
    } else {
      page = await straightened(image, corners);
      image.dispose();
      image = undefined;
    }
    const turns = uprightTurns(page);
    if (!wholePhoto) {
      // The orientation reader's small copies depend on the size of the full perspective draw.
      const crop = edgeCrop(page);
      if (crop) {
        const trimmed = croppedImage(page, crop);
        page.dispose();
        page = trimmed;
      }
    }
    if (!turns && wholePhoto && isPlainJpeg(photo)) return await new File(dest).write(photo);
    upright = turns ? turnedImage(page, turns) : page;
    await writeJpeg(dest, upright.encodeToBytes(ImageFormat.JPEG, 90));
  } finally {
    for (const o of new Set([image, page, upright])) o?.dispose();
  }
}

/** Unsure or unable to read the text, the page stays as it is: turning an upright page is worse than missing a turned one. */
function uprightTurns(page: SkImage): number {
  try {
    return readUpright(page).turns;
  } catch {
    return 0;
  }
}

async function straightened(image: SkImage, corners: Quad): Promise<SkImage> {
  const [tl, tr, br, bl] = corners;
  const length = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
  const across = Math.max(length(tl, tr), length(bl, br));
  const down = Math.max(length(tl, bl), length(tr, br));
  const found = pageAspect(corners, image.width(), image.height());
  const aspect = found > 0 && Number.isFinite(found) ? found : across / down;
  // Tall enough that neither side is shrunk, but no more pixels than the photo has.
  const tall = Math.min(Math.max(down, across / aspect), Math.sqrt((image.width() * image.height()) / aspect));
  const w = Math.max(1, Math.round(tall * aspect));
  const h = Math.max(1, Math.round(tall));
  const matrix = Skia.Matrix(perspective(corners, whole(w, h)));
  // Catmull-Rom: on pages enlarged from tilted photos it came 21% nearer the true print than bilinear (#101).
  const shader = image.makeShaderCubic(TileMode.Clamp, TileMode.Clamp, 0, 1 / 2, matrix);
  const paint = Skia.Paint();
  paint.setShader(shader);
  try {
    const draw = (gpu: boolean): SkImage => {
      const surface = gpu ? Skia.Surface.MakeOffscreen(w, h) : Skia.Surface.Make(w, h);
      if (!surface) throw new Error('could not create crop surface');
      try {
        surface.getCanvas().drawPaint(paint);
        const snapshot = surface.makeImageSnapshot();
        if (!gpu) return snapshot;
        try {
          const raster = snapshot.makeNonTextureImage();
          if (!raster) throw new Error('could not read cropped page');
          return raster;
        } finally {
          snapshot.dispose();
        }
      } finally {
        surface.dispose();
      }
    };
    if (AppState.currentState !== 'background') {
      // Metal can reject GPU work when iOS backgrounds the app during a draw.
      const backgroundsBefore = backgroundCount();
      try {
        const page = draw(true);
        // A background during the synchronous draw is reported only once the event loop runs.
        await new Promise((r) => setTimeout(r, 0));
        if (backgroundCount() === backgroundsBefore) return page;
        page.dispose();
      } catch {
        // A GPU surface, draw or readback that fails is redone on raster.
      }
    }
    return draw(false);
  } finally {
    for (const o of [matrix, shader, paint]) o.dispose();
  }
}

function croppedImage(image: SkImage, crop: SkRect): SkImage {
  const surface = Skia.Surface.Make(crop.width, crop.height);
  if (!surface) throw new Error('could not create trim surface');
  try {
    surface.getCanvas().drawImage(image, -crop.x, -crop.y);
    return surface.makeImageSnapshot();
  } finally {
    surface.dispose();
  }
}

function edgeCrop(image: SkImage) {
  const top = edgeTrim(image, false, false);
  const right = edgeTrim(image, true, true);
  const bottom = edgeTrim(image, false, true);
  const left = edgeTrim(image, true, false);
  if (top || right || bottom || left) {
    return Skia.XYWHRect(left, top, image.width() - left - right, image.height() - top - bottom);
  }
}

function edgeTrim(image: SkImage, vertical: boolean, far: boolean): number {
  const w = image.width();
  const h = image.height();
  const along = vertical ? h : w;
  const across = vertical ? w : h;
  const start = Math.ceil(along * 0.05);
  const end = Math.floor(along * 0.95);
  const limit = Math.min(24, Math.floor(across / 4) - 4);
  if (limit < 8 || end <= start) return 0;
  const depth = limit + 4;
  const width = vertical ? depth : along;
  const height = vertical ? along : depth;
  const pixels = image.readPixels(vertical && far ? w - depth : 0, !vertical && far ? h - depth : 0, {
    width, height, colorType: ColorType.RGBA_8888, alphaType: AlphaType.Unpremul,
  });
  if (!pixels) return 0;

  const samples = Math.ceil((end - start) / 2);
  const dark = new Uint32Array(limit + 3);
  for (let a = start; a < end; a += 2) {
    const light = (d: number) => {
      const offset = far ? depth - 1 - d : d;
      const i = 4 * (vertical ? a * width + offset : offset * width + a);
      return (pixels[i] + pixels[i + 1] + pixels[i + 2]) / 3;
    };
    const paper = (light(limit) + light(limit + 1) + light(limit + 2) + light(limit + 3)) / 4;
    for (let d = 0; d < dark.length; d++) {
      if (light(d) < paper - 20) dark[d]++;
    }
  }

  const darkAt = (d: number) => (dark[d] + dark[d + 1] + dark[d + 2]) / (3 * samples);
  const outside = darkAt(0);
  // A wider cut needs evidence of a strip of desk nearly the full length of the side.
  if (outside >= 0.85) {
    for (let d = 4; d <= limit; d++) {
      if (darkAt(d) < 0.04) {
        // A tilted or curled page can begin before the last of the desk drops away.
        return dark.findIndex((count) => count < dark[0] - 0.02 * samples);
      }
    }
  }
  const shallow = darkAt(4);
  const deep = darkAt(8);
  if (outside - Math.min(shallow, deep) < 0.10) return 0;
  return shallow <= deep + 0.04 ? 4 : 8;
}

async function writeJpeg(dest: string, bytes: Uint8Array | null) {
  // Native Skia returns null when encoding fails, whatever the type says.
  if (!bytes?.length) throw new Error('could not encode page');
  await new File(dest).write(bytes);
}

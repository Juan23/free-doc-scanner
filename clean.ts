import { FilterMode, MipmapMode, Skia, TileMode, type SkImage } from '@shopify/react-native-skia';
import { File, Paths } from 'expo-file-system';
import { AppState } from 'react-native';

import { cleanCore, prepareClean, type PreparedClean } from './cleancore';
import { copyPage, heldPhoto, keepOriginal, originalOf, readPage, replacePage } from './scans';

// Strength runs from 0 (Light) through 1 (Normal) to 2 (Strong).
export type Filter = { kind: 'original' | 'clean' | 'gray'; strength: number };

const NORMAL: Filter = { kind: 'clean', strength: 1 };
const ORIGINAL: Filter = { kind: 'original', strength: 1 };

const filterFile = () => new File(Paths.document, 'filter');
const offFile = () => new File(Paths.document, 'clean-up-off');

function parseFilter(text: string): Filter | null {
  try {
    const f = JSON.parse(text);
    const kinds = ['original', 'clean', 'gray'];
    if (kinds.includes(f.kind) && typeof f.strength === 'number' && f.strength >= 0 && f.strength <= 2) return f;
  } catch {}
  return null;
}

// Honour the old clean-up-off marker when there is no valid saved filter.
export function defaultFilter(): Filter {
  try {
    const f = filterFile();
    if (f.exists) {
      const filter = parseFilter(f.textSync());
      if (filter) return filter;
    }
  } catch {}
  try {
    if (offFile().exists) {
      setDefaultFilter(ORIGINAL);
      offFile().delete();
      return ORIGINAL;
    }
  } catch {}
  return NORMAL;
}

export function setDefaultFilter(filter: Filter): void {
  try {
    filterFile().writeSync(JSON.stringify(filter));
  } catch {}
}

// The shader keeps 1 to 3 px strokes that drawImageRectOptions skips when shrinking 1600 to 4032 px photos to 500 px.
export function shrunkCopy(
  image: SkImage,
  outW: number,
  outH: number,
  mipmap: MipmapMode = MipmapMode.Linear,
): SkImage {
  const surface = Skia.Surface.Make(outW, outH)!;
  const scale = Skia.Matrix().scale(outW / image.width(), outH / image.height());
  const shader = image.makeShaderOptions(TileMode.Clamp, TileMode.Clamp, FilterMode.Linear, mipmap, scale);
  const paint = Skia.Paint();
  paint.setShader(shader);
  surface.getCanvas().drawPaint(paint);
  const copy = surface.makeImageSnapshot();
  scale.dispose();
  shader.dispose();
  paint.dispose();
  surface.dispose();
  return copy;
}

export function filterImage(image: SkImage, filter: Filter, width: number = image.width()): SkImage {
  const outW = Math.max(1, Math.round(width));
  const outH = Math.max(1, Math.round((outW * image.height()) / image.width()));
  if (filter.kind === 'original') return shrunkCopy(image, outW, outH);

  const source = outW === image.width() ? image : shrunkCopy(image, outW, outH);
  try {
    return cleanCore(source, filter.strength, filter.kind === 'gray', { gpu: false });
  } finally {
    if (source !== image) source.dispose();
  }
}

const ANALYSIS_CACHE_SIZE = 3;
// Ordered oldest to newest; the cache owns its entries and disposes one only on eviction.
const analysisCache = new Map<string, PreparedClean>();

function analysisKey(uri: string): string | null {
  try {
    const { exists, modificationTime, size } = new File(uri).info();
    return exists && modificationTime != null && size != null ? `${uri}|${modificationTime}|${size}` : null;
  } catch {
    return null;
  }
}

async function readKeyed(photoUri: string): Promise<{ image: SkImage; key: string | null }> {
  const key = analysisKey(photoUri);
  const image = await readPage(photoUri);
  // Drop the key if the file changed while reading, as during a Rotate.
  return { image, key: key === analysisKey(photoUri) ? key : null };
}

function getPrepared(key: string | null, image: SkImage): { prepared: PreparedClean; cached: boolean } {
  if (key !== null) {
    const hit = analysisCache.get(key);
    if (hit) {
      analysisCache.delete(key);
      analysisCache.set(key, hit);
      return { prepared: hit, cached: true };
    }
  }
  const prepared = prepareClean(image);
  if (key === null) return { prepared, cached: false };
  if (analysisCache.size >= ANALYSIS_CACHE_SIZE) {
    const oldest = analysisCache.keys().next().value!;
    analysisCache.get(oldest)!.dispose();
    analysisCache.delete(oldest);
  }
  analysisCache.set(key, prepared);
  return { prepared, cached: true };
}

const yieldToLoop = () => new Promise<void>((r) => setTimeout(r, 0));

// A page's last filter is stored beside it, such as f3.json for p3.jpg.
const filterRecord = (uri: string) => {
  const record = uri.replace(/p(\d+)\.jpg$/, 'f$1.json');
  if (record === uri) throw new Error('not a stored page');
  return new File(record);
};

/** The filter the page at `uri` was last given, or null when none is recorded. */
export function pageFilter(uri: string): Filter | null {
  try {
    const f = filterRecord(uri);
    return f.exists ? parseFilter(f.textSync()) : null;
  } catch {
    return null;
  }
}

/** The filter every page in `uris` was last given; null when they differ, any has none, or the list is empty. */
export function sharedFilter(uris: string[]): Filter | null {
  const [first, ...rest] = uris.map(pageFilter);
  return first && rest.every((f) => f && f.kind === first.kind && f.strength === first.strength) ? first : null;
}

const PREVIEW_FILTERS: Filter[] = [ORIGINAL, NORMAL, { kind: 'gray', strength: 1 }];

/** Returns caller-owned thumbnails at Normal, or null if cancelled. */
export async function filterPreviews(
  uri: string,
  width: number,
  cancelled: () => boolean = () => false,
): Promise<Record<Filter['kind'], SkImage> | null> {
  if (cancelled()) return null;
  const { image: photo, key } = await readKeyed(heldPhoto(uri));
  const previews: Partial<Record<Filter['kind'], SkImage>> = {};
  let source = photo;
  try {
    for (const filter of PREVIEW_FILTERS) {
      await yieldToLoop();
      if (cancelled()) {
        for (const p of Object.values(previews)) p.dispose();
        return null;
      }
      if (filter.kind === 'original') {
        previews.original = filterImage(photo, filter, width);
      } else {
        const thumb = previews.original!;
        if (source === photo) {
          // Extra samples keep fine strokes dark before the final downsample.
          const drawWidth = 4 * thumb.width();
          if (drawWidth < photo.width()) {
            const drawHeight = Math.max(1, Math.round(photo.height() * drawWidth / photo.width()));
            source = shrunkCopy(photo, drawWidth, drawHeight);
          }
        }
        const { prepared, cached } = getPrepared(key, photo);
        let filtered: SkImage;
        try {
          filtered = prepared.draw(source, filter.strength, filter.kind === 'gray', { gpu: false });
        } finally {
          if (!cached) prepared.dispose();
        }
        try {
          previews[filter.kind] = shrunkCopy(filtered, thumb.width(), thumb.height());
        } finally {
          filtered.dispose();
        }
      }
    }
  } catch (e) {
    for (const p of Object.values(previews)) p.dispose();
    throw e;
  } finally {
    if (source !== photo) source.dispose();
    photo.dispose();
  }
  return previews as Record<Filter['kind'], SkImage>;
}

export function strengthPreview(uri: string, width: number, show: (image: SkImage | null) => void) {
  const photo = readKeyed(heldPhoto(uri)).then(({ image, key }) => {
    const outW = Math.min(image.width(), Math.max(1, Math.round(width)));
    if (outW === image.width()) return { image, key };
    try {
      return { image: filterImage(image, ORIGINAL, outW), key };
    } finally {
      image.dispose();
    }
  });
  let next: Filter | null = null;
  let quiet = false;
  let running: Promise<void> | null = null;
  let stopped = false;
  const run = async () => {
    try {
      const { image, key } = await photo;
      while (next && !stopped) {
        await yieldToLoop();
        if (stopped) break;
        const filter = next;
        next = null;
        if (filter.kind === 'original') {
          if (!quiet) show(filterImage(image, filter));
          continue;
        }
        const { prepared, cached } = getPrepared(key, image);
        try {
          if (!quiet) show(drawPreview(prepared, image, filter));
        } finally {
          if (!cached) prepared.dispose();
        }
      }
    } catch {
      if (!stopped) {
        stop();
        show(null);
      }
    } finally {
      running = null;
    }
  };
  let lastAsked: Filter | null = null;
  const queue = (filter: Filter, warm = false) => {
    if (stopped || (warm && next)) return;
    if (!warm) lastAsked = filter;
    next = filter;
    quiet = warm;
    running ??= run();
  };
  const stop = () => {
    if (stopped) return;
    stopped = true;
    photo.then(
      ({ image }) => image.dispose(),
      () => {},
    );
  };
  return {
    preview: queue,
    warm: (filter: Filter) => queue(filter, true),
    stop,
    isStopped: () => stopped,
    async finish(filter: Filter) {
      if (!lastAsked || lastAsked.kind !== filter.kind || lastAsked.strength !== filter.strength) queue(filter);
      await running;
      stop();
    },
  };
}

function drawPreview(prepared: PreparedClean, source: SkImage, filter: Filter): SkImage {
  const gray = filter.kind === 'gray';
  if (AppState.currentState !== 'background') {
    try {
      // The preview is drawn by Skia on a different thread.
      return prepared.draw(source, filter.strength, gray, { readback: true });
    } catch {}
  }
  return prepared.draw(source, filter.strength, gray, { gpu: false });
}

let timesBackgrounded = 0;
AppState.addEventListener('change', state => {
  if (state === 'background') timesBackgrounded++;
});

async function cleanPage(uri: string, filter: Filter): Promise<void> {
  await keepOriginal(uri);
  const photoUri = originalOf(uri);
  if (filter.kind === 'original') {
    await copyPage(photoUri, uri);
    return;
  }

  const { image, key } = await readKeyed(photoUri);
  try {
    const store = async (gpu: boolean) => {
      const { prepared, cached } = getPrepared(key, image);
      let filtered: SkImage;
      try {
        filtered = prepared.draw(image, filter.strength, filter.kind === 'gray', { gpu });
      } finally {
        if (!cached) prepared.dispose();
      }
      try {
        await replacePage(uri, filtered);
      } finally {
        filtered.dispose();
      }
    };
    await yieldToLoop();
    // Metal can reject GPU work when iOS backgrounds the app during a save.
    const backgroundsBefore = timesBackgrounded;
    const storedOnGpu = AppState.currentState !== 'background'
      && await store(true).then(() => timesBackgrounded === backgroundsBefore, () => false);
    if (!storedOnGpu) await store(false);
  } finally {
    image.dispose();
  }
}

/** Applies the filter from each untouched photo, reports progress and returns the count of failures. */
export async function cleanPages(
  pageUris: string[],
  filter: Filter = NORMAL,
  onPage?: (page: number, total: number) => void,
): Promise<number> {
  let failed = 0;
  // One page at a time: each holds full-size bitmaps in memory.
  for (const [i, uri] of pageUris.entries()) {
    onPage?.(i + 1, pageUris.length);
    try {
      await yieldToLoop();
      // Resolve the record first so a page whose filter cannot be recorded for its URI is left as it was.
      const record = filterRecord(uri);
      await cleanPage(uri, filter);
      record.writeSync(JSON.stringify(filter));
    } catch {
      failed++;
    }
  }
  return failed;
}

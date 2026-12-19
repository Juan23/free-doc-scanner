import { FilterMode, MipmapMode, Skia, TileMode, type SkImage } from '@shopify/react-native-skia';
import { File, Paths } from 'expo-file-system';
import { AppState } from 'react-native';

import { prepareClean, type PreparedClean } from './cleancore';
import { copyPage, heldPhoto, keepOriginal, originalOf, readPage, replacePage } from './scans';

// Strength runs from 0 (Light) through 1 (Normal) to 2 (Strong).
export type Filter = { kind: 'original' | 'clean' | 'gray'; strength: number };
type FilterPageResult = { uri: string; status: 'changed' | 'unchanged' | 'failed'; written: boolean };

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
    const off = offFile();
    if (off.exists) {
      try {
        setDefaultFilter(ORIGINAL);
        off.delete();
      } catch {}
      return ORIGINAL;
    }
  } catch {}
  return NORMAL;
}

export function setDefaultFilter(filter: Filter): void {
  filterFile().writeSync(JSON.stringify(filter));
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

function copyAtWidth(image: SkImage, width: number): SkImage {
  const outW = Math.max(1, Math.round(width));
  return shrunkCopy(image, outW, Math.max(1, Math.round((outW * image.height()) / image.width())));
}

const sameFilter = (a: Filter | null, b: Filter) =>
  a !== null && a.kind === b.kind && a.strength === b.strength;

const ANALYSIS_CACHE_SIZE = 3;
type AnalysisEntry = { prepared: PreparedClean; refs: number };
// Ordered oldest to newest; entries are reference-counted so eviction does not dispose one in use.
const analysisCache = new Map<string, AnalysisEntry>();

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

function releasePrepared(entry: AnalysisEntry): void {
  if (--entry.refs === 0) entry.prepared.dispose();
}

function getCachedPrepared(key: string): AnalysisEntry | null {
  const hit = analysisCache.get(key);
  if (!hit) return null;
  analysisCache.delete(key);
  analysisCache.set(key, hit);
  hit.refs++;
  return hit;
}

function acquirePrepared(key: string | null, image: SkImage): AnalysisEntry {
  if (key !== null) {
    const hit = getCachedPrepared(key);
    if (hit) return hit;
  }
  const entry: AnalysisEntry = { prepared: prepareClean(image), refs: 1 };
  if (key === null) return entry;
  if (analysisCache.size >= ANALYSIS_CACHE_SIZE) {
    const oldest = analysisCache.keys().next().value!;
    const evicted = analysisCache.get(oldest)!;
    analysisCache.delete(oldest);
    releasePrepared(evicted);
  }
  entry.refs++;
  analysisCache.set(key, entry);
  return entry;
}

function withPrepared<T>(key: string | null, photo: SkImage, draw: (prepared: PreparedClean) => T): T {
  const entry = acquirePrepared(key, photo);
  try {
    return draw(entry.prepared);
  } finally {
    releasePrepared(entry);
  }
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
  return first && rest.every((f) => sameFilter(f, first)) ? first : null;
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
        previews.original = copyAtWidth(photo, width);
      } else {
        const thumb = previews.original!;
        if (source === photo) {
          // Extra samples keep fine strokes dark before the final downsample.
          const drawWidth = 4 * thumb.width();
          if (drawWidth < photo.width()) source = copyAtWidth(photo, drawWidth);
        }
        const filtered = withPrepared(key, photo, (prepared) =>
          prepared.draw(source, filter.strength, filter.kind === 'gray', { gpu: false }),
        );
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

type CachedSource = { key: string | null; width: number; height: number; image: SkImage; refs: number };
let lastPreviewSource: CachedSource | null = null;

function releaseSource(entry: CachedSource): void {
  if (--entry.refs === 0) entry.image.dispose();
}

type PreparedPreview = { source: CachedSource; analysis: AnalysisEntry };

async function loadPreview(photoUri: string, targetW: number, targetH: number): Promise<PreparedPreview> {
  const keptFor = (key: string | null): key is string =>
    key !== null && lastPreviewSource?.key === key && lastPreviewSource.width === targetW && lastPreviewSource.height === targetH;
  const key = analysisKey(photoUri);
  if (keptFor(key)) {
    const prepared = getCachedPrepared(key);
    if (prepared) {
      lastPreviewSource!.refs++;
      return { source: lastPreviewSource!, analysis: prepared };
    }
  }
  const { image, key: readKey } = await readKeyed(photoUri);
  let disposeImage = true;
  let prepared: AnalysisEntry | null = null;
  try {
    prepared = acquirePrepared(readKey, image);
    let source: CachedSource;
    if (keptFor(readKey)) {
      lastPreviewSource!.refs++;
      source = lastPreviewSource!;
    } else {
      const outW = Math.max(1, Math.floor(image.width() * Math.min(1, targetW / image.width(), targetH / image.height())));
      const copy = outW === image.width() ? image : copyAtWidth(image, outW);
      if (copy === image) disposeImage = false;
      source = { key: readKey, width: targetW, height: targetH, image: copy, refs: 1 };
      if (readKey !== null) {
        if (lastPreviewSource) releaseSource(lastPreviewSource);
        source.refs++;
        lastPreviewSource = source;
      }
    }
    return { source, analysis: prepared };
  } catch (e) {
    if (prepared) releasePrepared(prepared);
    throw e;
  } finally {
    if (disposeImage) image.dispose();
  }
}

export function strengthPreview(uri: string, width: number, show: (image: SkImage | null) => void, height = Infinity) {
  const ready = loadPreview(heldPhoto(uri), Math.max(1, Math.round(width)), Math.max(1, Math.round(height)));
  let next: Filter | null = null;
  let quiet = false;
  let running: Promise<void> | null = null;
  let stopped = false;
  const run = async () => {
    try {
      const { source, analysis } = await ready;
      while (next && !stopped) {
        await yieldToLoop();
        if (stopped) break;
        const filter = next;
        next = null;
        if (filter.kind === 'original') {
          if (!quiet) show(shrunkCopy(source.image, source.image.width(), source.image.height()));
          continue;
        }
        if (!quiet) show(drawPreview(analysis.prepared, source.image, filter));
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
    if (!warm && sameFilter(lastAsked, filter)) return;
    if (!warm) lastAsked = filter;
    next = filter;
    quiet = warm;
    running ??= run();
  };
  const stop = () => {
    if (stopped) return;
    stopped = true;
    ready.then(
      ({ source, analysis }) => {
        releaseSource(source);
        releasePrepared(analysis);
      },
      () => {},
    );
  };
  return {
    preview: queue,
    warm: (filter: Filter) => queue(filter, true),
    stop,
    isStopped: () => stopped,
    async finish(filter: Filter) {
      if (!sameFilter(lastAsked, filter)) queue(filter);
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
    } catch {
      // GPU draw or readback can fail if the app backgrounds or loses its context.
    }
  }
  return prepared.draw(source, filter.strength, gray, { gpu: false });
}

let timesBackgrounded = 0;
AppState.addEventListener('change', state => {
  if (state === 'background') timesBackgrounded++;
});

export const backgroundCount = () => timesBackgrounded;

const alreadyAt = (uri: string, filter: Filter) =>
  sameFilter(pageFilter(uri), filter) && (filter.kind === 'original' || new File(originalOf(uri)).exists);

async function cleanPage(uri: string, filter: Filter, invalidateRecord: () => void, onWritten: () => void): Promise<void> {
  const createdOriginal = await keepOriginal(uri);
  const photoUri = originalOf(uri);
  if (filter.kind === 'original') {
    if (!createdOriginal) {
      await copyPage(photoUri, uri, invalidateRecord);
      onWritten();
    }
    return;
  }

  const { image, key } = await readKeyed(photoUri);
  try {
    const store = async (gpu: boolean) => {
      const filtered = withPrepared(key, image, (prepared) =>
        prepared.draw(image, filter.strength, filter.kind === 'gray', { gpu }),
      );
      try {
        await replacePage(uri, filtered, invalidateRecord);
        onWritten();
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

/** Applies the filter from each untouched photo and returns the count of failures. A failed page may still have been written. */
export async function cleanPages(
  pageUris: string[],
  filter: Filter = NORMAL,
  onPage?: (page: number, total: number) => void,
  onResult?: (result: FilterPageResult) => void,
): Promise<number> {
  let failed = 0;
  // One page at a time: each holds full-size bitmaps in memory.
  for (const [i, uri] of pageUris.entries()) {
    onPage?.(i + 1, pageUris.length);
    let status: FilterPageResult['status'] = 'unchanged';
    let written = false;
    try {
      await yieldToLoop();
      // Resolve the record first so a page whose filter cannot be recorded for its URI is left as it was.
      const record = filterRecord(uri);
      if (!alreadyAt(uri, filter)) {
        // Delete the old record right before changing the page so a crash cannot leave a stale record behind.
        await cleanPage(uri, filter, () => {
          if (record.exists) record.delete();
        }, () => { written = true; });
        record.writeSync(JSON.stringify(filter));
        status = 'changed';
      }
    } catch {
      failed++;
      status = 'failed';
    }
    onResult?.({ uri, status, written });
  }
  return failed;
}

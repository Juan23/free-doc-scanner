import { FilterMode, MipmapMode, Skia, TileMode, type SkImage, type SkSurface } from '@shopify/react-native-skia';
import { File, Paths } from 'expo-file-system';

import { cleanCore } from './cleancore';
import { copyPage, heldPhoto, keepOriginal, originalOf, readPage, replacePage } from './scans';

// Strength runs from 0 (Light) through 1 (Normal) to 2 (Strong).
export type Filter = { kind: 'original' | 'clean' | 'gray'; strength: number };

const NORMAL: Filter = { kind: 'clean', strength: 1 };
const ORIGINAL: Filter = { kind: 'original', strength: 1 };

// Migrate the old clean-up-off marker when there is no valid saved filter.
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

type MakeSurface = (width: number, height: number) => SkSurface;
const cpuSurface: MakeSurface = (w, h) => Skia.Surface.Make(w, h)!;

// Sample mipmaps to average fine strokes during resizing.
export function shrunkCopy(
  image: SkImage,
  outW: number,
  outH: number,
  makeSurface: MakeSurface = cpuSurface,
  mipmap: MipmapMode = MipmapMode.Linear,
): SkImage {
  const surface = makeSurface(outW, outH);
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
    return cleanCore(source, filter.strength, filter.kind === 'gray');
  } finally {
    if (source !== image) source.dispose();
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
  const photo = await readPage(heldPhoto(uri));
  const previews: Partial<Record<Filter['kind'], SkImage>> = {};
  try {
    for (const filter of PREVIEW_FILTERS) {
      await yieldToLoop();
      if (cancelled()) {
        for (const p of Object.values(previews)) p.dispose();
        return null;
      }
      previews[filter.kind] = filterImage(previews.original ?? photo, filter, width);
    }
  } catch (e) {
    for (const p of Object.values(previews)) p.dispose();
    throw e;
  } finally {
    photo.dispose();
  }
  return previews as Record<Filter['kind'], SkImage>;
}

export function strengthPreview(uri: string, width: number, show: (image: SkImage | null) => void) {
  const photo = readPage(heldPhoto(uri)).then((image) => {
    const outW = Math.min(image.width(), Math.max(1, Math.round(width)));
    if (outW === image.width()) return image;
    try {
      return filterImage(image, ORIGINAL, outW);
    } finally {
      image.dispose();
    }
  });
  let next: Filter | null = null;
  let running: Promise<void> | null = null;
  let stopped = false;
  const run = async () => {
    try {
      const image = await photo;
      while (next && !stopped) {
        await yieldToLoop();
        if (stopped) break;
        const filter = next;
        next = null;
        show(filterImage(image, filter));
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
  const queue = (filter: Filter) => {
    if (stopped) return;
    lastAsked = filter;
    next = filter;
    running ??= run();
  };
  const stop = () => {
    if (stopped) return;
    stopped = true;
    photo.then(
      (image) => image.dispose(),
      () => {},
    );
  };
  return {
    preview: queue,
    warm: (_filter: Filter) => {
      if (!stopped) running ??= run();
    },
    stop,
    isStopped: () => stopped,
    async finish(filter: Filter) {
      if (!lastAsked || lastAsked.kind !== filter.kind || lastAsked.strength !== filter.strength) queue(filter);
      await running;
      stop();
    },
  };
}

async function cleanPage(uri: string, filter: Filter): Promise<void> {
  await keepOriginal(uri);
  const photoUri = originalOf(uri);
  if (filter.kind === 'original') {
    await copyPage(photoUri, uri);
    return;
  }

  const image = await readPage(photoUri);
  let filtered: SkImage;
  try {
    filtered = filterImage(image, filter);
  } finally {
    image.dispose();
  }
  try {
    await replacePage(uri, filtered);
  } finally {
    filtered.dispose();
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
      // Validate the stored page name before changing its contents.
      const record = filterRecord(uri);
      await cleanPage(uri, filter);
      record.writeSync(JSON.stringify(filter));
    } catch {
      failed++;
    }
  }
  return failed;
}

import { Directory, File, Paths } from 'expo-file-system';
import { cropPage, type Quad } from './crop';
import { cleanPages, defaultFilter, type Filter } from './clean';
import { copyNewPage, filterRecordOf, nextPageNumber, nextScanId, originalOf, scanFolder, toScan, type Scan } from './scans';

export type DraftPage = { shot: string; corners: Quad; output: string };
export type Draft = { revision: number; scanId: string; first: number; firstPosition?: number; added: boolean; pages: DraftPage[]; filter: Filter; finalizing?: boolean };
type ReviewedPhoto = { crop: (corners: Quad, dest: string) => Promise<void>; dispose: () => void };

const SHOT_SUFFIX = '-shot.jpg';

const folder = () => new Directory(Paths.document, 'capture-draft');

function pruneDraft(draft: Draft) {
  // An accepted page's crop, original and filter record share its shot's name without the suffix.
  const retained = draft.pages.map(({ shot }) => shot.slice(0, -SHOT_SUFFIX.length));
  try {
    for (const file of folder().list()) {
      if (file.name !== `${draft.revision}.json` && !retained.some(page => file.uri.startsWith(page))) {
        try { file.delete(); } catch {}
      }
    }
  } catch {}
}

// Publish the new manifest before removing obsolete files so an interrupted write leaves the old draft usable.
async function storeDraft(draft: Draft): Promise<void> {
  const dir = folder();
  dir.create({ idempotent: true, intermediates: true });
  const revision = draft.revision + 1;
  const part = new File(dir, `${revision}.part`);
  await part.write(JSON.stringify({ ...draft, revision }));
  part.rename(`${revision}.json`);
  draft.revision = revision;
  pruneDraft(draft);
}

export function readDraft(): Draft | null {
  const dir = folder();
  try {
    if (!dir.exists) return null;
    const records = dir.list().filter(f => /^\d+\.json$/.test(f.name)).sort((a, b) => parseInt(b.name) - parseInt(a.name));
    for (const record of records) {
      // An older revision can omit accepted pages, so stop if a newer record cannot be read.
      const draft = JSON.parse(new File(record.uri).textSync()) as Draft;
      if (!Array.isArray(draft.pages)) throw new Error('Invalid draft pages');
      if (draft.pages.length) {
        // iOS can move the app's container in an update, so saved absolute paths go stale.
        const here = (uri: string) => new File(dir, uri.slice(uri.lastIndexOf('/') + 1)).uri;
        draft.pages = draft.pages.map(page => ({ ...page, shot: here(page.shot), output: here(page.output) }));
        pruneDraft(draft);
        return draft;
      }
    }
    return null;
  } catch (error) {
    throw new Error('Could not read saved draft', { cause: error });
  }
}

export function discardDraft(): void {
  const dir = folder();
  if (dir.exists) dir.delete();
}

export function newDraft(scan?: Scan): Draft {
  if (readDraft()) throw new Error('Resume or discard the saved draft first.');
  // Clear any files left by an interrupted first acceptance.
  discardDraft();
  return {
    revision: 0,
    scanId: scan?.id ?? nextScanId(),
    first: scan ? nextPageNumber(scan.id) : 1,
    firstPosition: (scan?.pages.length ?? 0) + 1,
    added: !!scan,
    pages: [],
    filter: defaultFilter(),
  };
}

// Resumed drafts from older app versions omit firstPosition.
export const draftPagePosition = (draft: Draft, index: number) => (draft.firstPosition ?? draft.first) + index;

export async function acceptPage(draft: Draft, uri: string, corners: Quad, replace?: number): Promise<DraftPage> {
  if (draft.finalizing) throw new Error('Finish saving this draft before changing pages.');
  const name = `${draft.revision + 1}-${Date.now()}`;
  const dir = folder();
  dir.create({ idempotent: true, intermediates: true });
  const shot = new File(dir, `${name}${SHOT_SUFFIX}`);
  const page = { shot: shot.uri, corners, output: new File(dir, `${name}-p1.jpg`).uri };
  const pages = [...draft.pages];
  if (replace === undefined) pages.push(page); else pages[replace] = page;
  const next = { ...draft, pages };
  try {
    await new File(uri).copy(shot);
    await storeDraft(next);
  } catch (error) {
    pruneDraft(draft);
    throw error;
  }
  Object.assign(draft, next);
  return page;
}

export function draftQueue(draft: Draft, changed: () => void) {
  let running: Promise<void> | null = null;
  let paused = false;
  let reviewed: { page: DraftPage; photo: ReviewedPhoto } | undefined;
  const pending = new Set(draft.pages.filter(p => !new File(p.output).exists));
  const failed = new Set<DraftPage>();

  const start = () => {
    paused = false;
    if (running) return running;
    running = (async () => {
      // Let the camera become visible before the first full-resolution job.
      await new Promise(r => setTimeout(r, 0));
      for (const page of pending) {
        if (paused) break;
        const photo = reviewed?.page === page ? reviewed.photo : undefined;
        if (photo) reviewed = undefined;
        try {
          const part = `${page.output}.part`;
          if (photo) await photo.crop(page.corners, part);
          else await cropPage(page.shot, page.corners, part);
          new File(part).rename(new File(page.output).name);
          // Finish scan filters any page this misses.
          if (!paused) await cleanPages([page.output], draft.filter).catch(() => {});
        } catch {
          failed.add(page);
        } finally {
          photo?.dispose();
          pending.delete(page);
          changed();
        }
      }
    })().finally(() => { running = null; });
    return running;
  };

  return {
    start,
    pause: async () => {
      paused = true;
      reviewed?.photo.dispose();
      reviewed = undefined;
      await running;
    },
    enqueue: (page: DraftPage, photo: ReviewedPhoto) => {
      for (const old of pending) if (!draft.pages.includes(old)) pending.delete(old);
      for (const old of failed) if (!draft.pages.includes(old)) failed.delete(old);
      // The reviewed bitmap is the only full-size source in memory, so process it first.
      const backlog = [...pending];
      pending.clear();
      pending.add(page);
      backlog.forEach(p => pending.add(p));
      reviewed = { page, photo };
    },
    pending: () => pending.size,
    retry: () => {
      for (const page of failed) pending.add(page);
      failed.clear();
      return start();
    },
    failed: () => draft.pages.flatMap((page, i) => failed.has(page) ? [draftPagePosition(draft, i)] : []),
  };
}

export function pageFailure(action: 'prepare' | 'save' | 'filter', numbers: number[]): string {
  if (!numbers.length) return '';
  const pages = numbers.length === 1 ? 'page' : 'pages';
  return `Could not ${action} ${pages} ${numbers.join(', ')}.`;
}

async function publishDraftPage(output: string, dest: string): Promise<void> {
  // A discarded save can leave its original under this page number.
  const leftover = new File(originalOf(dest));
  if (leftover.exists) leftover.delete();
  // The original goes first: a retry would otherwise keep the filtered page as the untouched one.
  const original = originalOf(output);
  if (original !== output && new File(original).exists) await copyNewPage(original, originalOf(dest));
  await copyNewPage(output, dest);
  const record = filterRecordOf(output);
  if (record !== output && new File(record).exists) {
    await new File(record).copy(new File(filterRecordOf(dest)), { overwrite: true });
  }
}

/** Stable destination numbers and retained sources make every interrupted copy/filter retryable. */
export async function finishDraft(draft: Draft, progress: (n: number, total: number) => void): Promise<Scan> {
  const dir = scanFolder(draft.scanId);
  if (draft.added && !dir.exists) throw new Error('The scan you were adding to was deleted.');
  if (!draft.finalizing) {
    const next = { ...draft, finalizing: true };
    await storeDraft(next);
    Object.assign(draft, next);
  }
  dir.create({ idempotent: true, intermediates: true });
  const failedCopies: number[] = [];
  const failedFilters: number[] = [];
  for (const [i, page] of draft.pages.entries()) {
    progress(i + 1, draft.pages.length);
    const position = draftPagePosition(draft, i);
    const dest = new File(dir, `p${draft.first + i}.jpg`);
    try {
      if (!dest.exists) await publishDraftPage(page.output, dest.uri);
    } catch {
      failedCopies.push(position);
      continue;
    }
    if (await cleanPages([dest.uri], draft.filter)) failedFilters.push(position);
  }
  const errors = [
    pageFailure('save', failedCopies),
    pageFailure('filter', failedFilters),
  ].filter(Boolean);
  if (errors.length) throw new Error(`${errors.join(' ')} Tap Finish scan to retry.`);
  const scan = toScan(dir);
  if (!scan.pages.length) throw new Error('Could not read saved scan. Tap Finish scan to retry.');
  discardDraft();
  return scan;
}

import { ImageFormat, Skia, type SkImage } from '@shopify/react-native-skia';
import { Directory, File, Paths } from 'expo-file-system';

const pad = (n: number) => String(n).padStart(2, '0');

/** "Scan 2026-11-03 19.42": base name for the PDF and the JPEG pages. */
export function scanName(date: Date = new Date()): string {
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  return `Scan ${day} ${pad(date.getHours())}.${pad(date.getMinutes())}`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** The name shown on screen: a short date until the user names the scan. Files keep `scan.name`. */
export function scanTitle(scan: Scan, now: Date = new Date()): string {
  const date = new Date(Number(scan.id));
  if (scan.name !== scanName(date)) return scan.name;
  const year = date.getFullYear() === now.getFullYear() ? '' : ` ${date.getFullYear()}`;
  return `${date.getDate()} ${MONTHS[date.getMonth()]}${year}, ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** A scan kept in the app's storage. `pages` are file:// URIs of the page JPEGs, in order. */
export type Scan = { id: string; name: string; pages: string[] };

const root = () => new Directory(Paths.document, 'scans');
const PAGE = /^p(\d+)\.jpg$/;
// Without a rotation marker, only a replacement whose target is gone is known to be complete.
const REPLACEMENT = /^([po]\d+\.jpg)\.tmp$/;
const PART = /^[po]\d+\.jpg\.part$/;
const PAGE_FILES = /^(?:[po](\d+)\.jpg(?:\.(?:tmp|part|rotate))?|f(\d+)\.json)$/;
const ROTATION = /^(p(\d+)\.jpg)\.rotate$/;
const LAYOUT = /^pages-(\d+)\.json$/;

type PageLayout = { order: number[]; removed: number[] };

function removeFile(file: File) {
  try { file.delete(); } catch {}
}

function removeDeletedPages(entries: (File | Directory)[], removed: Set<number>) {
  if (!removed.size) return;
  for (const entry of entries) {
    const match = PAGE_FILES.exec(entry.name);
    if (match && entry instanceof File && removed.has(Number(match[1] ?? match[2]))) removeFile(entry);
  }
}

/** Throws if the file cannot be read as an image. */
export async function readPage(uri: string): Promise<SkImage> {
  return decodePage(await new File(uri).bytes());
}

/** Throws if the bytes cannot be decoded as an image. */
export function decodePage(bytes: Uint8Array): SkImage {
  const data = Skia.Data.fromBytes(bytes);
  const image = Skia.Image.MakeImageFromEncoded(data);
  data.dispose();
  if (!image) throw new Error('unreadable page');
  return image;
}

/** The untouched photo of the page at `uri`: the page after upright turning, before any filter. */
export function originalOf(uri: string): string {
  return uri.replace(/p(\d+\.jpg)$/, 'o$1');
}

/** Where the filter last given to the page at `uri` is recorded. */
export const filterRecordOf = (uri: string) => uri.replace(/p(\d+)\.jpg$/, 'f$1.json');

export const rotationMarker = (uri: string) => new File(`${uri}.rotate`);

/** Completes a paired rotation whose two temporary files were fully written. */
export function recoverPageRotation(uri: string): void {
  const marker = rotationMarker(uri);
  if (!marker.exists) return;
  for (const target of [originalOf(uri), uri]) {
    const file = new File(target);
    const tmp = new File(`${target}.tmp`);
    if (tmp.exists) {
      // An interrupted copy from an older build can leave a partial destination beside the complete source.
      publishPageReplacement(tmp, file);
    } else if (!file.exists) {
      throw new Error('missing rotation file');
    }
  }
  marker.delete();
}

/** The untouched photo of the page at `uri` when one is stored, else the page itself. */
export function heldPhoto(uri: string): string {
  const original = originalOf(uri);
  return original !== uri && new File(original).exists ? original : uri;
}

/** Creates the untouched original only if absent. Returns true if it creates the copy. */
export async function keepOriginal(uri: string): Promise<boolean> {
  recoverPageRotation(uri);
  const original = originalOf(uri);
  if (original === uri || new File(original).exists) return false;
  await copyNewPage(uri, original);
  return true;
}

/** Publishes a first copy only after the full file has been written. */
export async function copyNewPage(from: string, to: string): Promise<void> {
  const part = new File(`${to}.part`);
  await new File(from).copy(part, { overwrite: true });
  const destination = new File(to);
  if (destination.exists) throw new Error('destination exists');
  part.rename(destination.name);
}

export function publishPageReplacement(staged: File, destination: File): void {
  // A failed rename leaves the complete .tmp for recovery if the old file is gone.
  if (destination.exists) destination.delete();
  staged.rename(destination.name);
}

/** Copies the page at `from` over the page at `to`, as a page write, so a crash mid-copy can't leave a broken page. */
export async function copyPage(from: string, to: string, beforeMove?: () => void): Promise<void> {
  const tmp = new File(`${to}.tmp`);
  await new File(from).copy(tmp, { overwrite: true });
  beforeMove?.();
  publishPageReplacement(tmp, new File(to));
}

/** Replaces the page at `uri` with `image` as a JPEG. Swapping in a finished file means a crash mid-write can't leave a broken page. */
export async function replacePage(uri: string, image: SkImage, beforeMove?: () => void): Promise<void> {
  const bytes = image.encodeToBytes(ImageFormat.JPEG, 90);
  // Native Skia returns null when encoding fails, whatever the type says.
  if (!bytes?.length) throw new Error('could not encode page');
  const tmp = new File(`${uri}.tmp`);
  await tmp.write(bytes);
  beforeMove?.();
  publishPageReplacement(tmp, new File(uri));
}

/** The folder's page files, including finished replacements recovered after interruption. */
function pagesIn(entries: (File | Directory)[], removed: Set<number>): { n: number; name: string }[] {
  const names = new Set(entries.map((f) => f.name));
  const pages: { n: number; name: string }[] = [];
  for (const f of entries) {
    if (!(f instanceof File)) continue;
    let name = f.name;
    const match = PAGE_FILES.exec(name);
    if (match && removed.has(Number(match[1] ?? match[2]))) continue;
    if (PART.test(name)) {
      removeFile(f);
      continue;
    }
    const replaced = REPLACEMENT.exec(name);
    if (replaced) {
      const target = replaced[1];
      try {
        if (!names.has(target)) {
          // The app died mid-move, after the old file was deleted, so the replacement is whole:
          // put it back, page or original.
          f.rename(target);
          name = target;
        } else {
          // When the target exists, keep it and discard the staged replacement.
          f.delete();
        }
      } catch {}
    }
    const m = PAGE.exec(name);
    if (m) pages.push({ n: Number(m[1]), name });
  }
  return pages;
}

export const MAX_SCAN_NAME_LENGTH = 56;

function readScanName(dir: Directory): string {
  const file = new File(dir, 'name.json');
  try {
    // An interrupted rename can leave the last published name in the backup.
    const source = file.exists ? file : new File(dir, 'name.previous.json');
    if (source.exists) {
      const name: unknown = JSON.parse(source.textSync());
      if (typeof name === 'string' && name.trim()) return name;
    }
  } catch {}
  return scanName(new Date(Number(dir.name)));
}

/** Saves the display name beside the pages. Blank restores the timestamp. */
export async function renameScan(scan: Scan, value: string): Promise<string> {
  const dir = scanFolder(scan.id);
  const name = value.trim().slice(0, MAX_SCAN_NAME_LENGTH).replace(/[\uD800-\uDBFF]$/, '').trimEnd();
  const tmp = new File(dir, 'name.json.tmp');
  const current = new File(dir, 'name.json');
  await tmp.write(JSON.stringify(name));
  if (current.exists) await current.move(new File(dir, 'name.previous.json'), { overwrite: true });
  await tmp.move(new File(dir, 'name.json'));
  return name || scanName(new Date(Number(scan.id)));
}

function scanContents(dir: Directory) {
  let entries = dir.list();
  const revisions = entries.flatMap(file => {
    const match = LAYOUT.exec(file.name);
    return match && file instanceof File ? [{ file, n: Number(match[1]) }] : [];
  }).sort((a, b) => b.n - a.n);
  let layout: PageLayout = { order: [], removed: [] };
  for (const { file } of revisions) {
    const text = file.textSync();
    try {
      layout = JSON.parse(text) as PageLayout;
      break;
    } catch (error) {
      // On older Android versions a rename can copy the file, leaving an incomplete revision.
      if (!(error instanceof SyntaxError)) throw error;
    }
  }
  const removed = new Set(layout.removed);
  removeDeletedPages(entries, removed);
  const pending = new Set<number>();
  let recoveredRotation = false;
  for (const entry of entries) {
    const match = ROTATION.exec(entry.name);
    if (!(entry instanceof File) || !match || removed.has(Number(match[2]))) continue;
    try {
      recoverPageRotation(new File(dir, match[1]).uri);
      recoveredRotation = true;
    } catch {
      // Leave the marker and remaining replacements for another recovery attempt.
      pending.add(Number(match[2]));
    }
  }
  if (recoveredRotation) entries = dir.list();
  const pages = pagesIn(entries, new Set([...removed, ...pending]));
  const ranks = new Map(layout.order.map((n, i) => [n, i]));
  const unranked = layout.order.length;
  // New captures append by their reserved file numbers, including after a partial save.
  pages.sort((a, b) => (ranks.get(a.n) ?? unranked) - (ranks.get(b.n) ?? unranked) || a.n - b.n);
  return { entries, pages, removed, pending, revisions };
}

const makeScan = (dir: Directory, pages: { name: string }[]): Scan => ({
  id: dir.name,
  name: readScanName(dir),
  pages: pages.map((p) => new File(dir, p.name).uri),
});

export const toScan = (dir: Directory): Scan => makeScan(dir, scanContents(dir).pages);

export type PageEdit = 'delete' | { moveTo: number };

/** Changes the visible order while keeping each surviving page at its existing URI. */
export function editScanPage(id: string, uri: string, edit: PageEdit): Scan {
  const dir = scanFolder(id);
  const { entries, pages, removed, pending, revisions } = scanContents(dir);
  if (pending.size) throw new Error('could not recover rotation');
  const index = pages.findIndex(page => new File(dir, page.name).uri === uri);
  if (index < 0) throw new Error('This page is no longer in the scan.');
  if (edit === 'delete') {
    if (pages.length === 1) throw new Error('Use Delete scan to remove the last page.');
    removed.add(pages[index].n);
    pages.splice(index, 1);
  } else {
    const target = Math.min(pages.length - 1, Math.max(0, edit.moveTo));
    if (target === index) return makeScan(dir, pages);
    pages.splice(target, 0, ...pages.splice(index, 1));
  }
  const part = new File(dir, 'pages.part');
  const layout: PageLayout = { order: pages.map(page => page.n), removed: [...removed] };
  part.writeSync(JSON.stringify(layout));
  // Publish the complete layout before removing any files the previous revision still needs.
  part.rename(`pages-${(revisions[0]?.n ?? 0) + 1}.json`);
  for (const { file } of revisions) removeFile(file);
  removeDeletedPages(entries, removed);
  return makeScan(dir, pages);
}

function readHistoryFolder(dir: Directory, onPendingRotation?: () => void): Scan | null {
  try {
    const { pages, pending } = scanContents(dir);
    if (pending.size) onPendingRotation?.();
    return pages.length ? makeScan(dir, pages) : null;
  } catch {
    return null;
  }
}

const HISTORY_BATCH_SIZE = 6;

/** Reads history newest first, with a bounded number of folder reads per batch. */
export function* listScanBatches(onPendingRotation?: () => void): Generator<Scan[], Scan[], void> {
  const dir = root();
  if (!dir.exists) return [];
  const folders = dir.list()
    .filter((entry): entry is Directory => entry instanceof Directory && /^\d+$/.test(entry.name))
    .sort((a, b) => Number(b.name) - Number(a.name));
  let batch: Scan[] = [];
  for (const [index, folder] of folders.entries()) {
    if (index && index % HISTORY_BATCH_SIZE === 0) {
      yield batch;
      batch = [];
    }
    const scan = readHistoryFolder(folder, onPendingRotation);
    if (scan) batch.push(scan);
  }
  return batch;
}

/** All kept scans, newest first. */
export function listScans(onPendingRotation?: () => void): Scan[] {
  const scans: Scan[] = [];
  const batches = listScanBatches(onPendingRotation);
  for (let batch = batches.next(); ; batch = batches.next()) {
    scans.push(...batch.value);
    if (batch.done) return scans;
  }
}

export const scanFolder = (id: string) => new Directory(root(), id);

export function readHistoryScan(id: string): Scan | null {
  return readHistoryFolder(scanFolder(id));
}

export function scanExists(id: string): boolean {
  return /^\d+$/.test(id) && scanFolder(id).exists;
}

export function nextScanId(): string {
  root().create({ idempotent: true, intermediates: true });
  let id = Date.now();
  while (scanFolder(String(id)).exists) id++;
  return String(id);
}

export function nextPageNumber(id: string): number {
  const { pages, removed, pending } = scanContents(scanFolder(id));
  return Math.max(0, ...removed, ...pending, ...pages.map(p => p.n)) + 1;
}

/** Removes a scan and its pages from app storage. Files already saved elsewhere stay. Errors reach the caller. */
export function deleteScan(scan: Scan): void {
  const dir = new Directory(root(), scan.id);
  if (dir.exists) dir.delete();
}

import { Directory, File, Paths } from 'expo-file-system';
import { cropPage, type Quad } from './crop';
import { cleanPages, defaultFilter, type Filter } from './clean';
import { listScans, type Scan } from './scans';

export type DraftPage = { shot: string; corners: Quad; output: string };
export type Draft = { revision: number; scanId: string; first: number; added: boolean; pages: DraftPage[]; filter: Filter; finalizing?: boolean };
const folder = () => new Directory(Paths.document, 'capture-draft');
// Immutable snapshots: an interrupted write never replaces the last committed manifest.
export async function storeDraft(draft: Draft): Promise<void> {
  const dir = folder();
  dir.create({ idempotent: true, intermediates: true });
  const revision = draft.revision + 1;
  const part = new File(dir, `${revision}.part`);
  await part.write(JSON.stringify({ ...draft, revision }));
  await part.move(new File(dir, `${revision}.json`));
  draft.revision = revision;
}
export function readDraft(): Draft | null {
  const dir = folder();
  if (!dir.exists) return null;
  const records = dir.list().filter(f => /^\d+\.json$/.test(f.name)).sort((a, b) => parseInt(b.name) - parseInt(a.name));
  for (const record of records) {
    try { return JSON.parse(new File(record.uri).textSync()) as Draft; } catch {}
  }
  return null;
}
export function discardDraft(): void { if (folder().exists) folder().delete(); }
export async function newDraft(scan?: Scan): Promise<Draft> {
  const root = new Directory(Paths.document, 'scans');
  root.create({ idempotent: true, intermediates: true });
  let id = Date.now();
  while (new Directory(root, String(id)).exists) id++;
  const draft: Draft = { revision: 0, scanId: scan?.id ?? String(id), first: scan ? Math.max(0, ...scan.pages.map(p => Number(/p(\d+)\.jpg$/.exec(p)![1]))) + 1 : 1, added: !!scan, pages: [], filter: defaultFilter() };
  await storeDraft(draft);
  return draft;
}
export async function acceptPage(draft: Draft, uri: string, corners: Quad, replace?: number): Promise<void> {
  if (draft.finalizing) throw new Error('Finish saving this draft before changing pages.');
  const name = `${draft.revision + 1}-${Date.now()}`;
  const shot = new File(folder(), `${name}-shot.jpg`);
  await new File(uri).copy(shot);
  const page = { shot: shot.uri, corners, output: new File(folder(), `${name}-crop.jpg`).uri };
  const pages = [...draft.pages];
  if (replace === undefined) pages.push(page); else pages[replace] = page;
  const next = { ...draft, pages };
  await storeDraft(next);
  Object.assign(draft, next);
}
/** One full-resolution crop at a time. The UI bounds the backlog to two accepted pages. */
export function draftQueue(draft: Draft, changed: () => void) {
  let running: Promise<void> | null = null;
  const failed = new Set<string>();
  const pending = () => draft.pages.filter(p => !new File(p.output).exists && !failed.has(p.output));
  const start = () => {
    if (running) return running;
    running = (async () => {
      // Let the camera become visible before the first full-resolution job.
      await new Promise(r => setTimeout(r, 0));
      for (let page = pending()[0]; page; page = pending()[0]) {
        try {
          const part = `${page.output}.part`;
          await cropPage(page.shot, page.corners, part);
          await new File(part).move(new File(page.output));
        } catch { failed.add(page.output); }
        changed();
      }
    })().finally(() => { running = null; changed(); });
    return running;
  };
  return { start, pending: () => pending().length, retry: () => { failed.clear(); return start(); }, failed: () => draft.pages.flatMap((p, i) => failed.has(p.output) ? [i + 1] : []) };
}
async function firstCopy(from: string, dest: File): Promise<void> {
  const part = new File(`${dest.uri}.part`);
  await new File(from).copy(part, { overwrite: true });
  await part.move(dest);
}
/** Stable destination numbers and retained sources make every interrupted copy/filter retryable. */
export async function finishDraft(draft: Draft, progress: (n: number, total: number) => void): Promise<Scan> {
  draft.finalizing = true;
  await storeDraft(draft);
  const dir = new Directory(Paths.document, 'scans', draft.scanId);
  dir.create({ idempotent: true, intermediates: true });
  const failed: number[] = [];
  for (const [i, page] of draft.pages.entries()) {
    progress(i + 1, draft.pages.length);
    try {
      const dest = new File(dir, `p${draft.first + i}.jpg`);
      const original = new File(dir, `o${draft.first + i}.jpg`);
      if (!original.exists) await firstCopy(page.output, original);
      if (!dest.exists) await firstCopy(original.uri, dest);
      if (await cleanPages([dest.uri], draft.filter)) throw new Error('filter failed');
    } catch { failed.push(i + 1); }
  }
  if (failed.length) throw new Error(`Could not save pages ${failed.join(', ')}. Tap Done to retry. Your originals are kept.`);
  const scan = listScans().find(s => s.id === draft.scanId);
  if (!scan) throw new Error('Could not read saved scan. Tap Done to retry.');
  discardDraft();
  return scan;
}

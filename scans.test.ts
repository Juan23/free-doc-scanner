/// <reference types="jest" />
import type { SkImage } from '@shopify/react-native-skia';
import { copyNewPage, copyPage, deleteScan, editScanPage, heldPhoto, keepOriginal, listScanBatches, listScans, renameScan, replacePage, nextPageNumber, scanName, scanTitle } from './scans';

// In-memory file system: uri -> directory marker or file text. Moves finish on a later tick.
const mockFs = { nodes: new Map<string, string>(), failMoveAt: 0, moves: 0, failDelete: false, failRename: false, interruptMoveCopy: false, reads: 0, listings: [] as string[], nameReads: 0, unreadable: '' };
const DIR = '<dir>';

jest.mock('@shopify/react-native-skia', () => ({ ImageFormat: { JPEG: 'jpeg' } }));

jest.mock('expo-file-system', () => {
  const tick = () => new Promise<void>((r) => setTimeout(r, 0));
  const join = (parts: any[]) => parts.map((p) => p.uri ?? p).join('/');
  class Node {
    uri: string;
    constructor(...parts: any[]) {
      this.uri = join(parts);
    }
    get name() {
      return this.uri.split('/').pop()!;
    }
    get exists() {
      return mockFs.nodes.has(this.uri);
    }
    delete() {
      if (!this.exists) throw new Error('not found');
      if (mockFs.failDelete) throw new Error('delete failed');
      for (const k of [...mockFs.nodes.keys()]) {
        if (k === this.uri || k.startsWith(`${this.uri}/`)) mockFs.nodes.delete(k);
      }
    }
  }
  class File extends Node {
    writeSync(text: string) { mockFs.nodes.set(this.uri, text); }
    async bytes() {
      mockFs.reads++;
      const text = mockFs.nodes.get(this.uri);
      if (text === undefined) throw new Error('not found');
      const bytes = new Uint8Array(text.length);
      for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
      return bytes;
    }
    textSync() {
      if (this.name === 'name.json') mockFs.nameReads++;
      const text = mockFs.nodes.get(this.uri);
      if (text === undefined) throw new Error('not found');
      return text;
    }
    async write(bytes: Uint8Array | string) {
      if (typeof bytes === 'string') {
        mockFs.nodes.set(this.uri, bytes);
        return;
      }
      let text = '';
      for (const b of bytes) text += String.fromCharCode(b);
      mockFs.nodes.set(this.uri, text);
    }
    async copy(dest: File, options?: { overwrite?: boolean }) {
      const text = mockFs.nodes.get(this.uri);
      if (text === undefined) throw new Error('not found');
      if (dest.exists && !options?.overwrite) throw new Error('destination exists');
      mockFs.nodes.set(dest.uri, text);
    }
    async move(dest: File, options?: { overwrite?: boolean }) {
      await tick();
      if (++mockFs.moves === mockFs.failMoveAt) throw new Error('move failed');
      if (dest.exists && !options?.overwrite) throw new Error('destination exists');
      if (mockFs.interruptMoveCopy) {
        mockFs.nodes.set(dest.uri, mockFs.nodes.get(this.uri)!.slice(0, 3));
        throw new Error('copy interrupted');
      }
      mockFs.nodes.set(dest.uri, mockFs.nodes.get(this.uri)!);
      mockFs.nodes.delete(this.uri);
    }
    rename(name: string) {
      if (mockFs.failRename) throw new Error('rename failed');
      const to = this.uri.replace(/[^/]+$/, name);
      mockFs.nodes.set(to, mockFs.nodes.get(this.uri)!);
      mockFs.nodes.delete(this.uri);
    }
  }
  class Directory extends Node {
    create(options?: { idempotent?: boolean }) {
      if (this.exists && !options?.idempotent) throw new Error('exists');
      mockFs.nodes.set(this.uri, DIR);
    }
    list() {
      mockFs.listings.push(this.uri);
      if (this.uri === mockFs.unreadable) throw new Error('unreadable folder');
      return [...mockFs.nodes.entries()]
        .filter(([k]) => k.startsWith(`${this.uri}/`) && !k.slice(this.uri.length + 1).includes('/'))
        .map(([k, v]) => (v === DIR ? new Directory(k) : new File(k)));
    }
  }
  return { File, Directory, Paths: { document: { uri: 'file:///doc' } } };
});

const ROOT = 'file:///doc/scans';
const put = (uri: string, text = 'x') => mockFs.nodes.set(uri, text);
const putScan = (id: string, pages: string[] = []) => {
  put(ROOT, DIR);
  put(`${ROOT}/${id}`, DIR);
  for (const p of pages) put(`${ROOT}/${id}/${p}`, `img-${p}`);
};
beforeEach(() => {
  mockFs.nodes.clear();
  mockFs.failMoveAt = 0;
  mockFs.moves = 0;
  mockFs.failDelete = false;
  mockFs.failRename = false;
  mockFs.interruptMoveCopy = false;
  mockFs.reads = 0;
  mockFs.listings = [];
  mockFs.nameReads = 0;
  mockFs.unreadable = '';
  jest.spyOn(Date, 'now').mockReturnValue(1000);
});

it('listScans returns newest first and names each scan from its id', () => {
  expect(listScans()).toEqual([]);
  putScan('9', ['p1.jpg']);
  putScan('100', ['p1.jpg']);
  expect(listScans()).toEqual([
    { id: '100', name: scanName(new Date(100)), pages: [`${ROOT}/100/p1.jpg`] },
    { id: '9', name: scanName(new Date(9)), pages: [`${ROOT}/9/p1.jpg`] },
  ]);
});

it('reads a bounded batch before returning the newest usable history cards', () => {
  for (let i = 1; i <= 100; i++) {
    putScan(String(i), ['p1.jpg']);
    put(`${ROOT}/${i}/name.json`, JSON.stringify(`Receipt ${i}`));
  }
  mockFs.unreadable = `${ROOT}/100`;
  const batches = listScanBatches();
  const first = batches.next().value;
  expect(mockFs.listings).toEqual([ROOT, ...[100, 99, 98, 97, 96, 95].map(id => `${ROOT}/${id}`)]);
  expect(mockFs.nameReads).toBe(5);
  expect(first.map(scan => scan.name)).toEqual(['Receipt 99', 'Receipt 98', 'Receipt 97', 'Receipt 96', 'Receipt 95']);
  const names = first.map(scan => scan.name);
  for (let batch = batches.next(); ; batch = batches.next()) {
    names.push(...batch.value.map(scan => scan.name));
    if (batch.done) break;
  }
  expect(names).toEqual(Array.from({ length: 99 }, (_, i) => `Receipt ${99 - i}`));
  expect(mockFs.listings).toHaveLength(101);
  expect(mockFs.nameReads).toBe(99);
});

it('reopens a renamed scan under the same identity with its original and pages intact', async () => {
  putScan('100', ['p1.jpg', 'o1.jpg', 'p2.jpg']);
  const [before] = listScans();
  await renameScan(before, '  Tax receipts  ');

  expect(listScans()).toEqual([{ ...before, name: 'Tax receipts' }]);
  expect(mockFs.nodes.get(heldPhoto(before.pages[0]))).toBe('img-o1.jpg');
  expect(before.pages.map(page => mockFs.nodes.get(page))).toEqual(['img-p1.jpg', 'img-p2.jpg']);
});

it('keeps the previous name when publishing a rename fails, then accepts a blank reset', async () => {
  putScan('100', ['p1.jpg']);
  const [before] = listScans();
  mockFs.failMoveAt = 1;
  await expect(renameScan(before, 'Unpublished')).rejects.toThrow('move failed');
  expect(listScans()).toEqual([before]);

  const longName = '📄'.repeat(100);
  await renameScan(before, longName);
  const [renamed] = listScans();
  expect(renamed.name).toBe('📄'.repeat(28));
  mockFs.failMoveAt = mockFs.moves + 2;
  await expect(renameScan(renamed, 'Still unpublished')).rejects.toThrow('move failed');
  expect(listScans()).toEqual([renamed]);
  await renameScan(renamed, '   ');
  expect(listScans()).toEqual([before]);
});

it('listScans orders pages numerically and skips empty or non-numeric folders', () => {
  putScan('5', ['p10.jpg', 'p2.jpg', 'p1.jpg']);
  putScan('6');
  putScan('abc', ['p1.jpg']);
  put(`${ROOT}/stray.txt`);
  expect(listScans()).toEqual([
    {
      id: '5',
      name: scanName(new Date(5)),
      pages: [`${ROOT}/5/p1.jpg`, `${ROOT}/5/p2.jpg`, `${ROOT}/5/p10.jpg`],
    },
  ]);
});

it('keeps the edited order and page identities on reload, even when deleted files survive', () => {
  putScan('5', ['p1.jpg', 'o1.jpg', 'f1.json', 'p2.jpg', 'p3.jpg', 'o3.jpg', 'f3.json']);
  const [first, second, third] = listScans()[0].pages;
  editScanPage('5', third, { moveTo: 1 });
  expect(listScans()[0].pages).toEqual([first, third, second]);
  mockFs.failDelete = true;
  expect(editScanPage('5', first, 'delete').pages).toEqual([third, second]);
  expect(listScans()[0].pages).toEqual([third, second]);
  expect(heldPhoto(third)).toBe(`${ROOT}/5/o3.jpg`);
  expect(mockFs.nodes.get(`${ROOT}/5/f3.json`)).toBe('img-f3.json');
  mockFs.failDelete = false;
  expect(listScans()[0].pages).toEqual([third, second]);
  expect(['p1.jpg', 'o1.jpg', 'f1.json'].filter(name => mockFs.nodes.has(`${ROOT}/5/${name}`))).toEqual([]);
});

it('keeps the previous order and source files when publishing a deletion fails', () => {
  putScan('5', ['p1.jpg', 'p2.jpg', 'o2.jpg', 'f2.json']);
  const [first, second] = listScans()[0].pages;
  editScanPage('5', second, { moveTo: 0 });
  mockFs.failRename = true;
  expect(() => editScanPage('5', second, 'delete')).toThrow('rename failed');
  expect(listScans()[0].pages).toEqual([second, first]);
  expect(heldPhoto(second)).toBe(`${ROOT}/5/o2.jpg`);
  mockFs.failRename = false;
  expect(editScanPage('5', second, 'delete').pages).toEqual([first]);
  expect(nextPageNumber('5')).toBe(3);
});

it('listScans puts back a page killed mid-replace and drops replacements cut short', () => {
  putScan('5', ['p1.jpg', 'p1.jpg.tmp', 'p2.jpg.tmp']);
  expect(listScans()[0].pages).toEqual([`${ROOT}/5/p1.jpg`, `${ROOT}/5/p2.jpg`]);
  expect(mockFs.nodes.get(`${ROOT}/5/p1.jpg`)).toBe('img-p1.jpg');
  expect(mockFs.nodes.get(`${ROOT}/5/p2.jpg`)).toBe('img-p2.jpg.tmp');
  expect([...mockFs.nodes.keys()].filter((k) => k.endsWith('.tmp'))).toEqual([]);
});

it('retries an interrupted rotation recovery without publishing a partial page', () => {
  putScan('5', ['p3.jpg', 'p3.jpg.tmp', 'p3.jpg.rotate', 'o3.jpg', 'p1.jpg', 'p2.jpg']);
  const page = `${ROOT}/5/p3.jpg`;
  const original = `${ROOT}/5/o3.jpg`;
  const available = [`${ROOT}/5/p1.jpg`, `${ROOT}/5/p2.jpg`];
  put(original, 'turned original');
  put(`${page}.tmp`, 'turned page');
  mockFs.failRename = true;

  expect(listScans()[0].pages).toEqual(available);
  expect(nextPageNumber('5')).toBe(4);
  expect(() => editScanPage('5', available[0], { moveTo: 1 })).toThrow('could not recover rotation');
  // A stopped copy-based rename may leave part of the destination beside the complete source.
  put(page, 'partial copy');
  mockFs.failRename = false;

  expect(listScans()[0].pages).toEqual([...available, page]);
  expect(mockFs.nodes.get(page)).toBe('turned page');
  expect(mockFs.nodes.get(heldPhoto(page))).toBe('turned original');
  expect(mockFs.nodes.has(`${page}.tmp`)).toBe(false);
  expect(mockFs.nodes.has(`${page}.rotate`)).toBe(false);
});

it('reports an unfinished rotation when its only page is hidden from history', () => {
  putScan('6', ['p1.jpg', 'p1.jpg.tmp', 'p1.jpg.rotate', 'o1.jpg']);
  putScan('5', ['p1.jpg']);
  putScan('4', []);
  const page = `${ROOT}/6/p1.jpg`;
  const onPendingRotation = jest.fn();
  mockFs.failRename = true;

  expect(listScans(onPendingRotation).map(scan => scan.id)).toEqual(['5']);
  expect(onPendingRotation).toHaveBeenCalledTimes(1);
  expect(nextPageNumber('6')).toBe(2);
  expect(mockFs.nodes.has(`${page}.rotate`)).toBe(true);

  mockFs.failRename = false;
  onPendingRotation.mockClear();
  expect(listScans(onPendingRotation).map(scan => scan.pages)).toEqual([[page], [`${ROOT}/5/p1.jpg`]]);
  expect(onPendingRotation).not.toHaveBeenCalled();
});

it('cleans up pending rotation files for a deleted page without restoring it', () => {
  putScan('5', ['p1.jpg', 'p1.jpg.tmp', 'p1.jpg.rotate', 'o1.jpg.tmp', 'p2.jpg']);
  put(`${ROOT}/5/pages-1.json`, JSON.stringify({ order: [2], removed: [1] }));
  mockFs.failDelete = true;

  expect(listScans()[0].pages).toEqual([`${ROOT}/5/p2.jpg`]);
  expect(mockFs.nodes.has(`${ROOT}/5/o1.jpg`)).toBe(false);
  mockFs.failDelete = false;

  expect(listScans()[0].pages).toEqual([`${ROOT}/5/p2.jpg`]);
  expect([...mockFs.nodes.keys()].filter(uri => /[po]1\.jpg/.test(uri))).toEqual([]);
});

it('listScans still lists a scan whose leftover replacement cannot be removed', () => {
  putScan('5', ['p1.jpg', 'p1.jpg.tmp']);
  mockFs.failDelete = true;
  expect(listScans()[0].pages).toEqual([`${ROOT}/5/p1.jpg`]);
});

it('listScans puts back an original killed mid-replace and drops a copy cut short', async () => {
  putScan('5', ['p1.jpg', 'o1.jpg.tmp', 'o2.jpg', 'o2.jpg.tmp']);
  expect(listScans()[0].pages).toEqual([`${ROOT}/5/p1.jpg`]);
  // The move stops after deleting the old original, so listing restores the complete staged copy.
  expect(mockFs.nodes.get(`${ROOT}/5/o1.jpg`)).toBe('img-o1.jpg.tmp');
  expect(mockFs.nodes.get(`${ROOT}/5/o2.jpg`)).toBe('img-o2.jpg');
  expect([...mockFs.nodes.keys()].filter((k) => k.endsWith('.tmp'))).toEqual([]);

  await keepOriginal(`${ROOT}/5/p1.jpg`);
  expect(mockFs.nodes.get(`${ROOT}/5/o1.jpg`)).toBe('img-o1.jpg.tmp');
});

it('listScans deletes a first original copy and never makes the original from it', async () => {
  putScan('5', ['p1.jpg', 'o1.jpg.part']);
  expect(listScans()[0].pages).toEqual([`${ROOT}/5/p1.jpg`]);
  expect(mockFs.nodes.has(`${ROOT}/5/o1.jpg`)).toBe(false);
  expect(mockFs.nodes.has(`${ROOT}/5/o1.jpg.part`)).toBe(false);

  await keepOriginal(`${ROOT}/5/p1.jpg`);
  expect(mockFs.nodes.get(`${ROOT}/5/o1.jpg`)).toBe('img-p1.jpg');
});

it('does not list a partial first JPEG when publication is interrupted', async () => {
  putScan('5', ['p1.jpg']);
  const first = `${ROOT}/5/p1.jpg`;
  const page = `${ROOT}/5/p2.jpg`;
  mockFs.interruptMoveCopy = true;
  mockFs.failRename = true;

  await expect(copyNewPage(first, page)).rejects.toThrow();
  expect(mockFs.nodes.get(`${page}.part`)).toBe('img-p1.jpg');

  mockFs.failRename = false;
  expect(listScans()[0].pages).toEqual([first]);
  expect(mockFs.nodes.has(`${page}.part`)).toBe(false);
});

it('keepOriginal writes the first original copy as .part and drops it when the rename fails', async () => {
  putScan('5', ['p1.jpg']);
  const page = `${ROOT}/5/p1.jpg`;
  mockFs.failRename = true;
  await expect(keepOriginal(page)).rejects.toThrow('rename failed');
  mockFs.failRename = false;
  expect(mockFs.nodes.has(`${ROOT}/5/o1.jpg`)).toBe(false);
  expect(mockFs.nodes.has(`${ROOT}/5/o1.jpg.part`)).toBe(true);

  listScans();
  expect(mockFs.nodes.has(`${ROOT}/5/o1.jpg.part`)).toBe(false);
  await keepOriginal(page);
  expect(mockFs.nodes.get(`${ROOT}/5/o1.jpg`)).toBe('img-p1.jpg');
});

it('listScans ignores an o<N>.cleaned file an earlier build left', () => {
  putScan('5', ['p1.jpg', 'o1.jpg', 'o1.cleaned']);

  expect(listScans()[0].pages).toEqual([`${ROOT}/5/p1.jpg`]);
  expect(mockFs.nodes.has(`${ROOT}/5/o1.cleaned`)).toBe(true);
});

it('heldPhoto shows the stored untouched photo, and the page when it has none', () => {
  putScan('5', ['p1.jpg', 'p2.jpg', 'o2.jpg']);

  expect(heldPhoto(`${ROOT}/5/p1.jpg`)).toBe(`${ROOT}/5/p1.jpg`);
  expect(heldPhoto(`${ROOT}/5/p2.jpg`)).toBe(`${ROOT}/5/o2.jpg`);
  expect(heldPhoto('file:///cache/photo.jpg')).toBe('file:///cache/photo.jpg');
});

it('keepOriginal copies the page to o once and never overwrites it', async () => {
  putScan('5', ['p1.jpg']);
  const page = `${ROOT}/5/p1.jpg`;
  const original = `${ROOT}/5/o1.jpg`;

  expect(await keepOriginal(page)).toBe(true);

  expect(mockFs.nodes.get(original)).toBe('img-p1.jpg');
  expect(mockFs.nodes.get(page)).toBe('img-p1.jpg');
  put(page, 'cleaned');
  expect(await keepOriginal(page)).toBe(false);
  expect(mockFs.nodes.get(original)).toBe('img-p1.jpg');
  expect([...mockFs.nodes.keys()].filter((k) => /\.(tmp|part)$/.test(k))).toEqual([]);
  expect(mockFs.reads).toBe(0);
});

it.each([
  ['copied', (source: string, page: string) => copyPage(source, page)],
  ['encoded', (_source: string, page: string) => replacePage(page, {
    encodeToBytes: () => Uint8Array.from('img-o1.jpg', c => c.charCodeAt(0)),
  } as SkImage)],
] as const)('lists the complete %s replacement after publication is interrupted', async (_kind, replace) => {
  putScan('5', ['p1.jpg', 'o1.jpg']);
  const page = `${ROOT}/5/p1.jpg`;
  const original = `${ROOT}/5/o1.jpg`;
  mockFs.interruptMoveCopy = true;
  mockFs.failRename = true;

  await expect(replace(original, page)).rejects.toThrow();
  expect(mockFs.nodes.get(`${page}.tmp`)).toBe('img-o1.jpg');

  mockFs.failRename = false;
  expect(listScans()[0].pages).toEqual([page]);
  expect(mockFs.nodes.get(page)).toBe('img-o1.jpg');
  expect(mockFs.nodes.has(`${page}.tmp`)).toBe(false);
});

it('preserves an existing JPEG when publishing a first copy to the same page', async () => {
  putScan('5', ['p1.jpg', 'p2.jpg']);
  const first = `${ROOT}/5/p1.jpg`;
  const page = `${ROOT}/5/p2.jpg`;

  await expect(copyNewPage(first, page)).rejects.toThrow('destination exists');
  expect(listScans()[0].pages).toEqual([first, page]);
  expect(mockFs.nodes.get(page)).toBe('img-p2.jpg');
});

it('copyPage copies natively through .tmp without reading bytes into JS', async () => {
  putScan('5', ['p1.jpg', 'o1.jpg']);
  const page = `${ROOT}/5/p1.jpg`;
  const original = `${ROOT}/5/o1.jpg`;
  put(`${page}.tmp`, 'stale');

  await copyPage(original, page);

  expect(mockFs.nodes.get(page)).toBe('img-o1.jpg');
  expect(mockFs.nodes.has(`${page}.tmp`)).toBe(false);
  expect(mockFs.reads).toBe(0);
});

it('deleteScan removes the folder and its pages', () => {
  putScan('5', ['p1.jpg']);
  deleteScan({ id: '5', name: 'S', pages: [] });
  expect(mockFs.nodes.has(`${ROOT}/5`)).toBe(false);
  expect(mockFs.nodes.has(`${ROOT}/5/p1.jpg`)).toBe(false);
});

it('deleteScan does nothing when the folder is already gone', () => {
  expect(() => deleteScan({ id: '5', name: 'S', pages: [] })).not.toThrow();
});

it('deleteScan lets a delete error reach the caller', () => {
  putScan('5', ['p1.jpg']);
  mockFs.failDelete = true;
  expect(() => deleteScan({ id: '5', name: 'S', pages: [] })).toThrow('delete failed');
});

it('listScans ignores a page filter record', () => {
  putScan('5', ['p1.jpg', 'f1.json']);
  expect(listScans()[0].pages).toEqual([`${ROOT}/5/p1.jpg`]);
});

it('formats the scan name in local time', () => {
  expect(scanName(new Date(2026, 10, 3, 9, 5))).toBe('Scan 2026-11-03 09.05');
});

it('moves a page several places at once and keeps that order on reload', () => {
  for (const n of [1, 2, 3, 4]) mockFs.nodes.set(`file:///doc/scans/5/p${n}.jpg`, `page-${n}`);
  mockFs.nodes.set('file:///doc/scans', DIR);
  mockFs.nodes.set('file:///doc/scans/5', DIR);
  const [first, second, third, fourth] = listScans()[0].pages;
  expect(editScanPage('5', first, { moveTo: 2 }).pages).toEqual([second, third, first, fourth]);
  editScanPage('5', fourth, { moveTo: 0 });
  expect(listScans()[0].pages).toEqual([fourth, second, third, first]);
});

it('shows an unnamed scan by its date and keeps a name the user chose', () => {
  const now = new Date(2026, 11, 22, 18, 0);
  const at = (date: Date, name = scanName(date)) => scanTitle({ id: String(date.getTime()), name, pages: [] }, now);
  expect(at(new Date(2026, 11, 2, 9, 5))).toBe('2 Dec, 09:05');
  expect(at(new Date(2025, 0, 31, 23, 40))).toBe('31 Jan 2025, 23:40');
  expect(at(new Date(2026, 11, 2, 9, 5), 'Tax receipts')).toBe('Tax receipts');
});

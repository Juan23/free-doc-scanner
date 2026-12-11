import { acceptPage, newDraft, readDraft, draftQueue, finishDraft } from './draft';
import { cropPage, type Quad } from './crop';
import { cleanPages } from './clean';
import { listScans } from './scans';
// In-memory file system: uri -> directory marker or file text. Moves finish on a later tick.
const mockFs = { nodes: new Map<string, string>(), failMoveAt: 0, moves: 0, failDelete: false, reads: 0 };
const DIR = '<dir>';

jest.mock('@shopify/react-native-skia', () => ({}));
jest.mock('./crop', () => ({ cropPage: jest.fn() }));
jest.mock('./clean', () => ({ defaultFilter: () => ({ kind: 'clean', strength: 1 }), cleanPages: jest.fn() }));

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
    async bytes() {
      mockFs.reads++;
      const text = mockFs.nodes.get(this.uri);
      if (text === undefined) throw new Error('not found');
      const bytes = new Uint8Array(text.length);
      for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
      return bytes;
    }
    textSync() { return mockFs.nodes.get(this.uri)!; }
    async write(bytes: Uint8Array | string) {
      if (typeof bytes === 'string') { mockFs.nodes.set(this.uri, bytes); return; }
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
      mockFs.nodes.set(dest.uri, mockFs.nodes.get(this.uri)!);
      mockFs.nodes.delete(this.uri);
    }
    rename(name: string) {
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
      return [...mockFs.nodes.entries()]
        .filter(([k]) => k.startsWith(`${this.uri}/`) && !k.slice(this.uri.length + 1).includes('/'))
        .map(([k, v]) => (v === DIR ? new Directory(k) : new File(k)));
    }
  }
  return { File, Directory, Paths: { document: { uri: 'file:///doc' } } };
});


const corners: Quad = [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 30 }, { x: 0, y: 30 }];
beforeEach(() => {
  mockFs.nodes.clear(); mockFs.failMoveAt = 0; mockFs.moves = 0;
  jest.mocked(cleanPages).mockReset().mockResolvedValue(0);
  jest.mocked(cropPage).mockReset().mockImplementation(async (shot, _corners, out) => { mockFs.nodes.set(out, 'crop-' + mockFs.nodes.get(shot)); });
  mockFs.nodes.set('camera', 'photo');
});
it('accepts durably before processing and resumes the accepted corners after cache loss', async () => {
  const draft = await newDraft();
  await acceptPage(draft, 'camera', corners);
  mockFs.nodes.delete('camera');
  const resumed = readDraft()!;
  expect(resumed.pages[0].corners).toEqual(corners);
  expect(cropPage).not.toHaveBeenCalled();
  await draftQueue(resumed, () => {}).start();
  const scan = await finishDraft(resumed, () => {});
  expect(mockFs.nodes.get(scan.pages[0])).toBe('crop-photo');
  expect(mockFs.nodes.get(scan.pages[0].replace('/p1', '/o1'))).toBe('crop-photo');
  expect(readDraft()).toBeNull();
});
it('keeps the previous manifest when acceptance is interrupted', async () => {
  const draft = await newDraft();
  mockFs.failMoveAt = mockFs.moves + 1;
  await expect(acceptPage(draft, 'camera', corners)).rejects.toThrow();
  expect(readDraft()!.pages).toEqual([]);
  expect(draft.pages).toEqual([]);
});
it('serializes crops and retries a failed page without repeating successful work', async () => {
  const draft = await newDraft();
  await acceptPage(draft, 'camera', corners);
  await acceptPage(draft, 'camera', corners);
  let active = 0, peak = 0;
  jest.mocked(cropPage).mockImplementation(async (_shot, _corners, out) => {
    peak = Math.max(peak, ++active);
    await new Promise(r => setTimeout(r, 1));
    active--;
    mockFs.nodes.set(out, 'crop');
  }).mockRejectedValueOnce(new Error('crop failed'));
  const queue = draftQueue(draft, () => {});
  await Promise.all([queue.start(), queue.start()]);
  expect(queue.failed()).toEqual([1]);
  await queue.retry();
  expect(peak).toBe(1);
  expect(cropPage).toHaveBeenCalledTimes(3);
  expect(queue.failed()).toEqual([]);
});
it('retries interrupted Add pages at stable numbers, preserving existing pages and originals', async () => {
  mockFs.nodes.set('file:///doc/scans', DIR);
  mockFs.nodes.set('file:///doc/scans/100', DIR);
  mockFs.nodes.set('file:///doc/scans/100/p3.jpg', 'existing');
  mockFs.nodes.set('file:///doc/scans/100/o3.jpg', 'original');
  const draft = await newDraft(listScans()[0]);
  await acceptPage(draft, 'camera', corners);
  await acceptPage(draft, 'camera', corners);
  await draftQueue(draft, () => {}).start();
  jest.mocked(cleanPages).mockResolvedValueOnce(0).mockResolvedValueOnce(1);
  await expect(finishDraft(draft, () => {})).rejects.toThrow('pages 2');
  expect(readDraft()!.finalizing).toBe(true);
  const scan = await finishDraft(readDraft()!, () => {});
  expect(scan.pages.map(p => p.split('/').pop())).toEqual(['p3.jpg', 'p4.jpg', 'p5.jpg']);
  expect(mockFs.nodes.get('file:///doc/scans/100/p3.jpg')).toBe('existing');
  expect(mockFs.nodes.get('file:///doc/scans/100/o3.jpg')).toBe('original');
});
it('replaces a bad middle page without changing its neighbors or losing its previous source', async () => {
  const draft = await newDraft();
  for (const name of ['first', 'bad middle', 'last']) {
    mockFs.nodes.set('camera', name);
    await acceptPage(draft, 'camera', corners);
  }
  const original = draft.pages[1].shot;
  mockFs.nodes.set('camera', 'replacement');
  await acceptPage(draft, 'camera', corners, 1);
  expect(readDraft()!.pages).toHaveLength(3);
  expect(mockFs.nodes.get(original)).toBe('bad middle');
  await draftQueue(draft, () => {}).start();
  const scan = await finishDraft(draft, () => {});
  expect(scan.pages.map(page => mockFs.nodes.get(page))).toEqual(['crop-first', 'crop-replacement', 'crop-last']);
});

it('resumes a new scan after the original was copied but publishing its page was interrupted', async () => {
  const draft = await newDraft();
  await acceptPage(draft, 'camera', corners);
  await draftQueue(draft, () => {}).start();
  // Manifest succeeds, original succeeds, then the first page's move is interrupted.
  mockFs.failMoveAt = mockFs.moves + 3;
  await expect(finishDraft(draft, () => {})).rejects.toThrow('pages 1');
  expect(listScans()).toEqual([]);
  const resumed = readDraft()!;
  const scan = await finishDraft(resumed, () => {});
  expect(scan.id).toBe(draft.scanId);
  expect(scan.pages).toHaveLength(1);
  expect(mockFs.nodes.get(scan.pages[0])).toBe('crop-photo');
  expect(mockFs.nodes.get(scan.pages[0].replace('/p1', '/o1'))).toBe('crop-photo');
});

it('resumes two additions after only the first reaches a two-page scan, with p1–p4 exactly once in order', async () => {
  const root = 'file:///doc/scans';
  mockFs.nodes.set(root, DIR);
  mockFs.nodes.set(`${root}/100`, DIR);
  for (const n of [1, 2]) {
    mockFs.nodes.set(`${root}/100/p${n}.jpg`, `existing-${n}`);
    mockFs.nodes.set(`${root}/100/o${n}.jpg`, `untouched-${n}`);
  }
  const draft = await newDraft(listScans()[0]);
  for (const name of ['third', 'fourth']) {
    mockFs.nodes.set('camera', name);
    await acceptPage(draft, 'camera', corners);
  }
  await draftQueue(draft, () => {}).start();
  // Manifest, o3, p3 succeed. o4's publication is interrupted, so p4 is not reached.
  mockFs.failMoveAt = mockFs.moves + 4;
  await expect(finishDraft(draft, () => {})).rejects.toThrow('pages 2');
  expect(listScans()[0].pages.map(p => p.split('/').pop())).toEqual(['p1.jpg', 'p2.jpg', 'p3.jpg']);
  const scan = await finishDraft(readDraft()!, () => {});
  expect(scan.pages.map(p => p.split('/').pop())).toEqual(['p1.jpg', 'p2.jpg', 'p3.jpg', 'p4.jpg']);
  expect(scan.pages.map(p => mockFs.nodes.get(p))).toEqual(['existing-1', 'existing-2', 'crop-third', 'crop-fourth']);
  expect(mockFs.nodes.get(`${root}/100/o1.jpg`)).toBe('untouched-1');
  expect(mockFs.nodes.get(`${root}/100/o2.jpg`)).toBe('untouched-2');
});

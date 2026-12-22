import { acceptPage, discardDraft, newDraft, readDraft, draftQueue, finishDraft } from './draft';
import { cropPage, type Quad } from './crop';
import { cleanPages, defaultFilter } from './clean';
import { editScanPage, keepOriginal, listScans } from './scans';
import { File, Paths } from 'expo-file-system';
// Mock moves finish on a later tick.
const mockFs = { nodes: new Map<string, string>(), failDelete: false, failRenameTo: '', reads: 0 };
const DIR = '<dir>';

jest.mock('@shopify/react-native-skia', () => ({}));
jest.mock('./crop', () => ({ cropPage: jest.fn() }));
jest.mock('./clean', () => ({ defaultFilter: jest.fn(), cleanPages: jest.fn() }));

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
    writeSync(text: string) { mockFs.nodes.set(this.uri, text); }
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
      if (dest.name === mockFs.failRenameTo) {
        // Android can fall back to a copy after a failed rename and stop mid-file.
        mockFs.failRenameTo = '';
        mockFs.nodes.set(dest.uri, mockFs.nodes.get(this.uri)!.slice(0, 3));
        throw new Error('copy interrupted');
      }
      if (dest.exists && !options?.overwrite) throw new Error('destination exists');
      mockFs.nodes.set(dest.uri, mockFs.nodes.get(this.uri)!);
      mockFs.nodes.delete(this.uri);
    }
    rename(name: string) {
      if (name === mockFs.failRenameTo) {
        mockFs.failRenameTo = '';
        throw new Error('rename failed');
      }
      const to = this.uri.replace(/[^/]+$/, name);
      if (mockFs.nodes.has(to)) throw new Error('destination exists');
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
  mockFs.nodes.clear(); mockFs.failRenameTo = '';
  jest.mocked(defaultFilter).mockReturnValue({ kind: 'clean', strength: 1 });
  jest.mocked(cleanPages).mockReset().mockImplementation(async ([page]) => { await keepOriginal(page); return 0; });
  jest.mocked(cropPage).mockReset().mockImplementation(async (shot, _corners, out) => { mockFs.nodes.set(out, 'crop-' + mockFs.nodes.get(shot)); });
  mockFs.nodes.set('camera', 'photo');
});
it('accepts durably before processing and resumes the accepted corners after cache loss', async () => {
  const draft = newDraft();
  await acceptPage(draft, 'camera', corners);
  mockFs.nodes.delete('camera');
  jest.mocked(defaultFilter).mockReturnValue({ kind: 'gray', strength: 1.5 });
  const resumed = readDraft()!;
  expect(resumed.pages[0].corners).toEqual(corners);
  expect(cropPage).not.toHaveBeenCalled();
  await draftQueue(resumed, () => {}).start();
  const scan = await finishDraft(resumed, () => {});
  expect(cleanPages).toHaveBeenCalledWith(scan.pages, { kind: 'clean', strength: 1 });
  expect(mockFs.nodes.get(scan.pages[0])).toBe('crop-photo');
  expect(mockFs.nodes.get(scan.pages[0].replace('/p1', '/o1'))).toBe('crop-photo');
  expect(readDraft()).toBeNull();
  expect(newDraft().filter).toEqual({ kind: 'gray', strength: 1.5 });
});
it('blocks a new scan while a draft manifest cannot be read and recovers it on retry', async () => {
  const draft = newDraft();
  const first = await acceptPage(draft, 'camera', corners);
  const manifest = 'file:///doc/capture-draft/1.json';
  const previous = mockFs.nodes.get(manifest)!;
  const second = await acceptPage(draft, 'camera', corners);
  mockFs.nodes.set(manifest, previous);
  const before = [...mockFs.nodes];
  const textSync = File.prototype.textSync;
  const read = jest.spyOn(File.prototype, 'textSync').mockImplementation(function (this: File) {
    if (this.name === '2.json') throw new Error('read failed');
    return textSync.call(this);
  });
  try {
    expect(() => readDraft()).toThrow('Could not read saved draft');
    expect(() => newDraft()).toThrow('Could not read saved draft');
    expect([...mockFs.nodes]).toEqual(before);
  } finally {
    read.mockRestore();
  }
  expect(readDraft()?.pages).toEqual([first, second]);
  expect(() => newDraft()).toThrow();
});

it('resumes a draft after iOS moves the app container in an update', async () => {
  const draft = newDraft();
  await acceptPage(draft, 'camera', corners);
  for (const [uri, value] of [...mockFs.nodes]) {
    if (!uri.startsWith('file:///doc')) continue;
    mockFs.nodes.delete(uri);
    mockFs.nodes.set(uri.replace('file:///doc', 'file:///updated'), value);
  }
  const before = Paths.document;
  Object.assign(Paths, { document: { uri: 'file:///updated' } });
  try {
    const resumed = readDraft()!;
    await draftQueue(resumed, () => {}).start();
    const scan = await finishDraft(resumed, () => {});
    expect(scan.pages.map(page => mockFs.nodes.get(page))).toEqual(['crop-photo']);
  } finally {
    Object.assign(Paths, { document: before });
  }
});
it('keeps the previous manifest when acceptance is interrupted', async () => {
  const draft = newDraft();
  mockFs.failRenameTo = '1.json';
  await expect(acceptPage(draft, 'camera', corners)).rejects.toThrow();
  expect(readDraft()).toBeNull();
  expect(draft.pages).toEqual([]);
});

it('reprocesses an interrupted draft crop on restart before publishing the scan', async () => {
  const draft = newDraft();
  const page = await acceptPage(draft, 'camera', corners);
  mockFs.failRenameTo = new File(page.output).name;
  const initial = draftQueue(draft, () => {});
  await initial.start();
  expect(initial.failed()).toEqual([1]);

  const resumed = readDraft()!;
  await draftQueue(resumed, () => {}).start();
  const scan = await finishDraft(resumed, () => {});
  expect(mockFs.nodes.get(scan.pages[0])).toBe('crop-photo');
});

it('serializes crops and retries a failed page without repeating successful work', async () => {
  const draft = newDraft();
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
it('saves later additions after a filter failure and retries at the same page numbers', async () => {
  mockFs.nodes.set('file:///doc/scans', DIR);
  mockFs.nodes.set('file:///doc/scans/100', DIR);
  mockFs.nodes.set('file:///doc/scans/100/p3.jpg', 'existing');
  mockFs.nodes.set('file:///doc/scans/100/o3.jpg', 'original');
  const draft = newDraft(listScans()[0]);
  await acceptPage(draft, 'camera', corners);
  await acceptPage(draft, 'camera', corners);
  await draftQueue(draft, () => {}).start();
  jest.mocked(cleanPages).mockResolvedValueOnce(1);
  await expect(finishDraft(draft, () => {})).rejects.toThrow('Could not filter page 2');
  expect(listScans()[0].pages.map(p => p.split('/').pop())).toEqual(['p3.jpg', 'p4.jpg', 'p5.jpg']);
  expect(mockFs.nodes.get('file:///doc/scans/100/o5.jpg')).toBe('crop-photo');
  expect(readDraft()!.finalizing).toBe(true);
  const scan = await finishDraft(readDraft()!, () => {});
  expect(scan.pages.map(p => p.split('/').pop())).toEqual(['p3.jpg', 'p4.jpg', 'p5.jpg']);
  expect(mockFs.nodes.get('file:///doc/scans/100/p3.jpg')).toBe('existing');
  expect(mockFs.nodes.get('file:///doc/scans/100/o3.jpg')).toBe('original');
});
it('replaces a bad middle page without changing its neighbors and prunes the old source', async () => {
  const draft = newDraft();
  for (const name of ['first', 'bad middle', 'last']) {
    mockFs.nodes.set('camera', name);
    await acceptPage(draft, 'camera', corners);
  }
  const original = draft.pages[1].shot;
  mockFs.nodes.set('camera', 'replacement');
  await acceptPage(draft, 'camera', corners, 1);
  expect(readDraft()!.pages).toHaveLength(3);
  expect(mockFs.nodes.has(original)).toBe(false);
  await draftQueue(draft, () => {}).start();
  const scan = await finishDraft(draft, () => {});
  expect(scan.pages.map(page => mockFs.nodes.get(page))).toEqual(['crop-first', 'crop-replacement', 'crop-last']);
});

it('can reopen the accepted pages if publishing the save manifest is interrupted', async () => {
  const draft = newDraft();
  const page = await acceptPage(draft, 'camera', corners);
  await draftQueue(draft, () => {}).start();
  mockFs.failRenameTo = '2.json';
  await expect(finishDraft(draft, () => {})).rejects.toThrow();

  const resumed = readDraft()!;
  expect(resumed.pages).toEqual([page]);
  const scan = await finishDraft(resumed, () => {});
  expect(mockFs.nodes.get(scan.pages[0])).toBe('crop-photo');
});

it('resumes a new scan after publishing its first page was interrupted', async () => {
  const draft = newDraft();
  await acceptPage(draft, 'camera', corners);
  await draftQueue(draft, () => {}).start();
  mockFs.failRenameTo = 'p1.jpg';
  await expect(finishDraft(draft, () => {})).rejects.toThrow('page 1');
  expect(listScans()).toEqual([]);
  const resumed = readDraft()!;
  const scan = await finishDraft(resumed, () => {});
  expect(scan.id).toBe(draft.scanId);
  expect(scan.pages).toHaveLength(1);
  expect(mockFs.nodes.get(scan.pages[0])).toBe('crop-photo');
  expect(mockFs.nodes.get(scan.pages[0].replace('/p1', '/o1'))).toBe('crop-photo');
});

it('resumes Add pages in capture order after a reorder, deletion and partial publication', async () => {
  const root = 'file:///doc/scans';
  mockFs.nodes.set(root, DIR);
  mockFs.nodes.set(`${root}/100`, DIR);
  for (const n of [1, 2, 3]) {
    mockFs.nodes.set(`${root}/100/p${n}.jpg`, `existing-${n}`);
    mockFs.nodes.set(`${root}/100/o${n}.jpg`, `untouched-${n}`);
  }
  const [first, second, third] = listScans()[0].pages;
  editScanPage('100', second, { moveTo: 0 });
  editScanPage('100', third, 'delete');
  expect(listScans()[0].pages).toEqual([second, first]);
  const draft = newDraft(listScans()[0]);
  for (const name of ['third', 'fourth']) {
    mockFs.nodes.set('camera', name);
    await acceptPage(draft, 'camera', corners);
  }
  await draftQueue(draft, () => {}).start();
  mockFs.failRenameTo = 'p4.jpg';
  await expect(finishDraft(draft, () => {})).rejects.toThrow('Could not save page 3.');
  expect(listScans()[0].pages.map(p => p.split('/').pop())).toEqual(['p2.jpg', 'p1.jpg', 'p5.jpg']);
  const scan = await finishDraft(readDraft()!, () => {});
  expect(scan.pages.map(p => p.split('/').pop())).toEqual(['p2.jpg', 'p1.jpg', 'p4.jpg', 'p5.jpg']);
  expect(scan.pages.map(p => mockFs.nodes.get(p))).toEqual(['existing-2', 'existing-1', 'crop-third', 'crop-fourth']);
  expect(mockFs.nodes.get(`${root}/100/o1.jpg`)).toBe('untouched-1');
  expect(mockFs.nodes.get(`${root}/100/o2.jpg`)).toBe('untouched-2');
});

it('crops a freshly accepted page from the reviewed bitmap', async () => {
  const draft = newDraft();
  const queue = draftQueue(draft, () => {});
  const page = await acceptPage(draft, 'camera', corners);
  const crop = jest.fn(async (_corners: Quad, path: string) => { mockFs.nodes.set(path, 'reviewed-crop'); });
  const dispose = jest.fn();
  queue.enqueue(page, { crop, dispose });
  await queue.start();
  expect(crop).toHaveBeenCalledWith(corners, `${page.output}.part`);
  expect(cropPage).not.toHaveBeenCalled();
  expect(dispose).toHaveBeenCalledTimes(1);
});

it('does not recreate a deleted Add pages target', async () => {
  const folder = 'file:///doc/scans/100';
  mockFs.nodes.set('file:///doc/scans', DIR);
  mockFs.nodes.set(folder, DIR);
  mockFs.nodes.set(`${folder}/p1.jpg`, 'existing');
  const draft = newDraft(listScans()[0]);
  await acceptPage(draft, 'camera', corners);
  mockFs.nodes.delete(`${folder}/p1.jpg`);
  mockFs.nodes.delete(folder);
  await expect(finishDraft(draft, () => {})).rejects.toThrow('was deleted');
  expect(mockFs.nodes.has(folder)).toBe(false);
});

it('finishes without walking or repairing unrelated scans in history', async () => {
  const draft = newDraft();
  const older = 'file:///doc/scans/100';
  mockFs.nodes.set(older, DIR);
  mockFs.nodes.set(older + '/p1.jpg', 'older');
  mockFs.nodes.set(older + '/p1.jpg.tmp', 'other write');
  await acceptPage(draft, 'camera', corners);
  await draftQueue(draft, () => {}).start();
  const scan = await finishDraft(draft, () => {});
  expect(scan.pages).toHaveLength(1);
  expect(mockFs.nodes.get(older + '/p1.jpg.tmp')).toBe('other write');
});

it('publishes pages filtered during capture without filtering them again on Finish scan', async () => {
  const filteredDuring: string[] = [];
  let stage = 'capture';
  jest.mocked(cleanPages).mockImplementation(async ([page], filter) => {
    const record = page.replace(/p(\d+)\.jpg$/, 'f$1.json');
    if (record === page) return 1;
    if (mockFs.nodes.has(record)) return 0;
    await keepOriginal(page);
    filteredDuring.push(stage);
    mockFs.nodes.set(page, `clean-${mockFs.nodes.get(page)}`);
    mockFs.nodes.set(record, JSON.stringify(filter));
    return 0;
  });
  const draft = newDraft();
  const queue = draftQueue(draft, () => {});
  for (const name of ['first', 'second']) {
    mockFs.nodes.set('camera', name);
    const page = await acceptPage(draft, 'camera', corners);
    queue.enqueue(page, { crop: async (_corners, path) => { mockFs.nodes.set(path, `crop-${name}`); }, dispose() {} });
    await queue.start();
  }
  stage = 'finish';
  const scan = await finishDraft(readDraft()!, () => {});
  expect(filteredDuring).toEqual(['capture', 'capture']);
  expect(scan.pages.map(page => mockFs.nodes.get(page))).toEqual(['clean-crop-first', 'clean-crop-second']);
  expect(scan.pages.map(page => mockFs.nodes.get(page.replace('/p', '/o')))).toEqual(['crop-first', 'crop-second']);
});

describe('publishing a page filtered during capture', () => {
  const scanDir = 'file:///doc/scans/100';
  const addPage = async (name: string) => {
    const draft = newDraft(listScans()[0]);
    mockFs.nodes.set('camera', name);
    const page = await acceptPage(draft, 'camera', corners);
    await draftQueue(draft, () => {}).start();
    mockFs.nodes.set(page.output, `clean-${name}`);
    return draft;
  };
  beforeEach(() => {
    mockFs.nodes.set('file:///doc/scans', DIR);
    mockFs.nodes.set(scanDir, DIR);
    mockFs.nodes.set(`${scanDir}/p1.jpg`, 'existing');
  });

  it('keeps the untouched photo when saving the page is interrupted and retried', async () => {
    const draft = await addPage('new');
    mockFs.failRenameTo = 'p2.jpg';
    await expect(finishDraft(draft, () => {})).rejects.toThrow('page 2');
    await finishDraft(readDraft()!, () => {});
    expect(mockFs.nodes.get(`${scanDir}/p2.jpg`)).toBe('clean-new');
    expect(mockFs.nodes.get(`${scanDir}/o2.jpg`)).toBe('crop-new');
  });

  it('replaces the photo left by a discarded save that used the same page number', async () => {
    const draft = await addPage('old');
    mockFs.failRenameTo = 'p2.jpg';
    await expect(finishDraft(draft, () => {})).rejects.toThrow('page 2');
    discardDraft();
    await finishDraft(await addPage('new'), () => {});
    expect(mockFs.nodes.get(`${scanDir}/p2.jpg`)).toBe('clean-new');
    expect(mockFs.nodes.get(`${scanDir}/o2.jpg`)).toBe('crop-new');
  });
});

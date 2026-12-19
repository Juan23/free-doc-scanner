/// <reference types="jest" />
import { Directory } from 'expo-file-system';
import { Album, Asset, requestPermissionsAsync } from 'expo-media-library';
import { Platform } from 'react-native';

import { clearScannerCache, pagesToSave, pickOnLongPress, saveJpegs, savePdf } from './save';

// In-memory file system. Writes and copies finish on a later tick, like the native module.
const mockFs = {
  existing: new Set<string>(),
  dirs: new Set<string>(),
  finished: new Set<string>(),
  written: new Map<string, Uint8Array>(),
  opened: [] as { uri: string; mode: string; closed: boolean }[],
  created: [] as { name: string; mime: string; file: unknown }[],
  deleted: [] as string[],
  probed: [] as string[],
  onRead: null as ((uri: string) => void) | null,
  onDestWrite: null as ((uri: string, size: number) => Promise<void>) | null,
  failRead: false,
  failWrite: false,
  failDestWrite: false,
  failRename: false,
  failCopySource: null as string | null,
  failDelete: false,
  safUri: null as string | null,
  safNames: new Map<string, string>(),
};

function resetFs() {
  mockFs.existing.clear();
  mockFs.dirs.clear();
  mockFs.finished.clear();
  mockFs.written.clear();
  mockFs.opened.length = 0;
  mockFs.created.length = 0;
  mockFs.deleted.length = 0;
  mockFs.probed.length = 0;
  mockFs.onRead = null;
  mockFs.onDestWrite = null;
  mockFs.failRead = false;
  mockFs.failWrite = false;
  mockFs.failDestWrite = false;
  mockFs.failRename = false;
  mockFs.failCopySource = null;
  mockFs.failDelete = false;
  mockFs.safUri = null;
  mockFs.safNames.clear();
}

jest.mock('expo-file-system', () => {
  const mockTick = () => new Promise<void>((r) => setTimeout(r, 0));
  const join = (parts: any[]) => parts.map((p) => p.uri ?? p).join('/');
  const remove = (uri: string) => {
    mockFs.deleted.push(uri);
    if (mockFs.failDelete) throw new Error('delete failed');
    mockFs.existing.delete(uri);
    mockFs.dirs.delete(uri);
    mockFs.safNames.delete(uri);
  };
  class File {
    uri: string;
    constructor(...parts: any[]) {
      this.uri = join(parts);
    }
    get name() {
      if (this.uri.startsWith('content://')) throw new Error('SAF URI has no usable name');
      return this.uri.split('/').pop()!;
    }
    get exists() {
      mockFs.probed.push(this.uri);
      return mockFs.existing.has(this.uri);
    }
    create() {
      mockFs.existing.add(this.uri);
      mockFs.written.set(this.uri, new Uint8Array());
    }
    async bytes() {
      mockFs.onRead?.(this.uri);
      await mockTick();
      if (mockFs.failRead) throw new Error('read failed');
      return mockFs.written.get(this.uri) ?? new Uint8Array([1, 2]);
    }
    open(mode: string) {
      const entry = { uri: this.uri, mode, closed: false };
      mockFs.opened.push(entry);
      const chunks: Uint8Array[] = [];
      let offset = 0;
      const concat = () => {
        const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
        let off = 0;
        for (const c of chunks) {
          out.set(c, off);
          off += c.length;
        }
        return out;
      };
      return {
        readBytes: async (length: number) => {
          await mockTick();
          const data = mockFs.written.get(this.uri) ?? new Uint8Array();
          const slice = data.subarray(offset, offset + length);
          offset += slice.length;
          return slice;
        },
        writeBytes: async (data: Uint8Array) => {
          await mockTick();
          if (mockFs.failWrite || (mockFs.failDestWrite && !this.uri.startsWith('file:///cache/'))) {
            throw new Error('disk full');
          }
          chunks.push(data);
          const bytes = concat();
          mockFs.written.set(this.uri, bytes);
          mockFs.existing.add(this.uri);
          if (!this.uri.startsWith('file:///cache/')) await mockFs.onDestWrite?.(this.uri, bytes.length);
        },
        close: () => {
          entry.closed = true;
          if (mode === 'w') mockFs.finished.add(this.uri);
        },
      };
    }
    async copy(dest: File) {
      await mockTick();
      mockFs.existing.add(dest.uri);
      if (this.uri === mockFs.failCopySource) throw new Error('disk full');
      mockFs.written.set(dest.uri, mockFs.written.get(this.uri)!);
      mockFs.finished.add(dest.uri);
    }
    delete() {
      remove(this.uri);
    }
    rename(name: string) {
      if (mockFs.opened.some((entry) => !entry.closed)) throw new Error('file is still open');
      if (mockFs.failRename) throw new Error('rename refused');
      if (mockFs.safNames.has(this.uri)) {
        const taken = new Set(mockFs.safNames.values());
        const stem = name.slice(0, -4);
        let displayName = name;
        for (let n = 2; taken.has(displayName); n++) displayName = `${stem} (${n}).pdf`;
        mockFs.safNames.set(this.uri, displayName);
        return;
      }
      const dest = this.uri.slice(0, this.uri.lastIndexOf('/') + 1) + name;
      if (mockFs.existing.has(dest) || mockFs.dirs.has(dest)) throw new Error('name is taken');
      mockFs.existing.delete(this.uri);
      mockFs.existing.add(dest);
      mockFs.written.set(dest, mockFs.written.get(this.uri)!);
      mockFs.written.delete(this.uri);
      if (mockFs.finished.delete(this.uri)) mockFs.finished.add(dest);
      this.uri = dest;
    }
  }
  class Directory {
    uri: string;
    static pickDirectoryAsync = jest.fn();
    constructor(...parts: any[]) {
      this.uri = join(parts);
    }
    get exists() {
      mockFs.probed.push(this.uri);
      return mockFs.dirs.has(this.uri);
    }
    delete() {
      remove(this.uri);
    }
    create() {
      mockFs.dirs.add(this.uri);
    }
    createFile(name: string, mime: string) {
      if (Buffer.byteLength(name) > 255) throw new Error('filename is too long');
      const uri = mockFs.safUri ?? `${this.uri}/${name}`;
      if (!mockFs.safUri && mockFs.existing.has(uri)) {
        throw Object.assign(new Error('Le fichier existe déjà'), { code: 'ERR_UNEXPECTED' });
      }
      if (!mockFs.safUri && mockFs.dirs.has(uri)) {
        mockFs.dirs.delete(uri);
        for (const entry of [...mockFs.existing]) {
          if (entry.startsWith(`${uri}/`)) {
            mockFs.existing.delete(entry);
            mockFs.written.delete(entry);
          }
        }
      }
      const file = new File(uri);
      mockFs.existing.add(file.uri);
      if (mockFs.safUri) mockFs.safNames.set(uri, name);
      mockFs.created.push({ name, mime, file });
      return file;
    }
  }
  const FileMode = { ReadOnly: 'r', WriteOnly: 'w', Append: 'wa', Truncate: 'wt', ReadWrite: 'rw' };
  return { File, Directory, FileMode, Paths: { cache: { uri: 'file:///cache' } } };
});
// writePdf is covered in buildPdf.test.ts; here JpegEmbedder is stubbed to a 1 px RGB image.
jest.mock('pdf-lib', () => ({
  JpegEmbedder: { for: async () => ({ width: 1, height: 1, bitsPerComponent: 8, colorSpace: 'DeviceRGB' }) },
}));
// A 1 px page is never shrunk, so the Skia side of writePdf never runs here.
jest.mock('@shopify/react-native-skia', () => ({}));
jest.mock('./clean', () => ({}));
jest.mock('expo-media-library', () => ({
  Asset: { create: jest.fn() },
  Album: { create: jest.fn() },
  requestPermissionsAsync: jest.fn(),
}));

const pickFolder = (uri = 'file:///picked') =>
  (Directory.pickDirectoryAsync as jest.Mock).mockResolvedValue(new Directory(uri));

beforeEach(() => {
  jest.clearAllMocks();
  resetFs();
  Platform.OS = 'ios';
});

it('writes <name>.pdf into the picked folder and resolves only after the bytes land', async () => {
  pickFolder();
  const report = jest.fn((status: string) => {
    if (status === 'Writing file…') expect(mockFs.created).toHaveLength(0);
  });
  expect(await savePdf(['file:///cache/a.jpg'], 'Scan X', report)).toBe('saved');
  expect(report.mock.calls.map(([status]) => status)).toEqual([
    'Creating PDF…', 'Creating PDF · page 1 of 1', 'Writing file…',
  ]);
  expect(mockFs.finished.has('file:///picked/Scan X.pdf')).toBe(true);
  expect(mockFs.existing.has('file:///cache/DocumentScanner/Scan X.pdf')).toBe(false);
  const bytes = mockFs.written.get('file:///picked/Scan X.pdf')!;
  expect(Buffer.from(bytes.subarray(0, 5)).toString('ascii')).toBe('%PDF-');
  expect(Buffer.from(bytes).includes(Buffer.from([1, 2]))).toBe(true);
});

it('publishes a complete PDF only after the multi-chunk copy closes', async () => {
  pickFolder();
  mockFs.written.set('file:///cache/a.jpg', new Uint8Array(1.5 * 1024 * 1024).fill(7));
  const finalUri = 'file:///picked/Scan X.pdf';
  let paused = false;
  mockFs.onDestWrite = async (uri, size) => {
    if (size !== 1024 * 1024) return;
    paused = true;
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(mockFs.existing.has(finalUri)).toBe(false);
    expect(uri).toMatch(/incomplete/i);
    expect(uri).not.toMatch(/\.pdf$/i);
  };
  expect(await savePdf(['file:///cache/a.jpg'], 'Scan X')).toBe('saved');
  expect(paused).toBe(true);
  expect([...mockFs.existing]).toEqual([finalUri]);
  expect(mockFs.finished.has(finalUri)).toBe(true);
  const bytes = mockFs.written.get(finalUri)!;
  expect(bytes.length).toBeGreaterThan(1.5 * 1024 * 1024);
  expect(Buffer.from(bytes.subarray(-6)).toString('ascii')).toBe('%%EOF\n');
});

it('keeps a long valid PDF name and preserves a folder that matches the incomplete filename', async () => {
  pickFolder();
  const folder = 'file:///picked/Incomplete PDF.part';
  const inside = `${folder}/inside.txt`;
  mockFs.dirs.add(folder);
  mockFs.existing.add(inside);
  const name = 'A'.repeat(251);

  await expect(savePdf(['file:///cache/a.jpg'], name)).resolves.toBe('saved');
  expect(mockFs.dirs.has(folder)).toBe(true);
  expect([...mockFs.existing]).toEqual([inside, `file:///picked/${name}.pdf`]);
});

it('deletes the cache temp file without touching the picked folder when the write fails', async () => {
  pickFolder();
  mockFs.failWrite = true;
  await expect(savePdf(['file:///cache/a.jpg'], 'Scan X')).rejects.toThrow('disk full');
  expect(mockFs.opened).toEqual([{ uri: 'file:///cache/DocumentScanner/Scan X.pdf', mode: 'w', closed: true }]);
  expect(mockFs.deleted).toEqual(['file:///cache/DocumentScanner/Scan X.pdf']);
  expect(mockFs.existing.has('file:///picked/Scan X.pdf')).toBe(false);
});

it('deletes the created destination file and cache temp when copying to the picked folder fails', async () => {
  Platform.OS = 'android';
  pickFolder('content://picked/tree');
  mockFs.safUri = 'content://picked/doc-42';
  mockFs.failDestWrite = true;
  await expect(savePdf(['file:///cache/a.jpg'], 'Scan X')).rejects.toThrow('disk full');
  expect(mockFs.existing.has('content://picked/doc-42')).toBe(false);
  expect(mockFs.existing.has('file:///picked/Scan X.pdf')).toBe(false);
  expect(mockFs.existing.has('file:///cache/DocumentScanner/Scan X.pdf')).toBe(false);
  expect(mockFs.deleted).toEqual(['content://picked/doc-42', 'file:///cache/DocumentScanner/Scan X.pdf']);
  expect(mockFs.opened.every((o) => o.closed)).toBe(true);
});

it('offers a different folder when rename is refused and preserves the existing PDF on retry', async () => {
  pickFolder();
  const existing = 'file:///picked/Scan X.pdf';
  const sentinel = new Uint8Array([9, 8, 7]);
  mockFs.existing.add(existing);
  mockFs.written.set(existing, sentinel);
  mockFs.failRename = true;

  await expect(savePdf(['file:///cache/a.jpg'], 'Scan X')).rejects.toThrow(/choose a different folder/i);
  expect([...mockFs.existing]).toEqual([existing]);

  mockFs.failRename = false;
  await expect(savePdf(['file:///cache/a.jpg'], 'Scan X')).resolves.toBe('saved');
  expect(mockFs.written.get(existing)).toEqual(sentinel);
  expect(mockFs.finished.has('file:///picked/Scan X (2).pdf')).toBe(true);
  expect([...mockFs.existing]).toEqual([existing, 'file:///picked/Scan X (2).pdf']);
});

it('on iOS keeps a PDF that appears at the chosen name during the build and saves under another name', async () => {
  pickFolder();
  const sentinel = new Uint8Array([9, 8, 7]);
  mockFs.onRead = () => {
    mockFs.existing.add('file:///picked/Scan X.pdf');
    mockFs.written.set('file:///picked/Scan X.pdf', sentinel);
  };
  expect(await savePdf(['file:///cache/a.jpg'], 'Scan X')).toBe('saved');
  expect(mockFs.written.get('file:///picked/Scan X.pdf')).toBe(sentinel);
  expect(mockFs.existing.has('file:///picked/Scan X.pdf')).toBe(true);
  expect(mockFs.finished.has('file:///picked/Scan X (2).pdf')).toBe(true);
  expect(mockFs.deleted).toEqual(['file:///cache/DocumentScanner/Scan X.pdf']);
});

it('streams page 1 to the cache temp file before reading page 2, leaving the picked folder untouched until complete', async () => {
  pickFolder();
  mockFs.written.set('file:///cache/p1.jpg', new Uint8Array([11, 22, 33]));
  mockFs.written.set('file:///cache/p2.jpg', new Uint8Array([44, 55, 66]));
  let writtenBeforePage2: Uint8Array | undefined;
  let pickedExistedBeforePage2 = false;
  mockFs.onRead = (uri) => {
    if (uri === 'file:///cache/p2.jpg') {
      writtenBeforePage2 = mockFs.written.get('file:///cache/DocumentScanner/Scan X.pdf');
      pickedExistedBeforePage2 = [...mockFs.existing].some((path) => path.startsWith('file:///picked/'));
    }
  };
  expect(await savePdf(['file:///cache/p1.jpg', 'file:///cache/p2.jpg'], 'Scan X')).toBe('saved');
  expect(pickedExistedBeforePage2).toBe(false);
  expect(writtenBeforePage2).toBeDefined();
  expect(Buffer.from(writtenBeforePage2!).includes(Buffer.from([11, 22, 33]))).toBe(true);
  expect(mockFs.opened.every((entry) => entry.closed)).toBe(true);
  expect(mockFs.existing.has('file:///picked/Scan X.pdf')).toBe(true);
});

it('does not create the PDF file when building the PDF fails', async () => {
  pickFolder();
  mockFs.failRead = true;
  await expect(savePdf(['file:///cache/a.jpg'], 'Scan X')).rejects.toThrow('read failed');
  expect(mockFs.opened).toEqual([]);
  expect(mockFs.existing.has('file:///picked/Scan X.pdf')).toBe(false);
});

it('rethrows a picker error that is not a cancel', async () => {
  (Directory.pickDirectoryAsync as jest.Mock).mockRejectedValue(
    Object.assign(new Error('picker broke'), { code: 'ERR_SOMETHING' })
  );
  await expect(savePdf(['file:///cache/a.jpg'], 'Scan X')).rejects.toThrow('picker broke');
});

it('rejects with the write error when the cleanup delete also throws', async () => {
  pickFolder();
  mockFs.failWrite = true;
  mockFs.failDelete = true;
  await expect(savePdf(['file:///cache/a.jpg'], 'Scan X')).rejects.toThrow('disk full');
});

it('on iOS picks "(2)" when <name>.pdf is taken', async () => {
  pickFolder();
  mockFs.existing.add('file:///picked/Scan X.pdf');
  await savePdf(['file:///cache/a.jpg'], 'Scan X');
  expect(mockFs.finished.has('file:///picked/Scan X (2).pdf')).toBe(true);
});

it('exports a renamed scan as safe PDF and JPEG filenames and keeps the first PDF on a collision', async () => {
  pickFolder();
  (requestPermissionsAsync as jest.Mock).mockResolvedValue({ granted: true });
  const first = 'file:///first/p1.jpg';
  const second = 'file:///second/p1.jpg';
  mockFs.written.set(first, new Uint8Array([11, 22, 33]));
  mockFs.written.set(second, new Uint8Array([44, 55, 66]));

  await savePdf([first], 'Tax/2026');
  await savePdf([second], 'Tax-2026');
  expect([...mockFs.existing]).toEqual(['file:///picked/Tax-2026.pdf', 'file:///picked/Tax-2026 (2).pdf']);
  expect(Buffer.from(mockFs.written.get('file:///picked/Tax-2026.pdf')!).includes(Buffer.from([11, 22, 33]))).toBe(true);
  expect(Buffer.from(mockFs.written.get('file:///picked/Tax-2026 (2).pdf')!).includes(Buffer.from([44, 55, 66]))).toBe(true);

  await saveJpegs([first], 'Tax/2026');
  expect(Asset.create).toHaveBeenCalledWith('file:///cache/DocumentScanner/Tax-2026 p1.jpg');
});

it('on iOS keeps a subfolder named <name>.pdf and saves as "(2)"', async () => {
  pickFolder();
  mockFs.dirs.add('file:///picked/Scan X.pdf');
  mockFs.existing.add('file:///picked/Scan X.pdf/inside.txt');
  await savePdf(['file:///cache/a.jpg'], 'Scan X');
  expect(mockFs.dirs.has('file:///picked/Scan X.pdf')).toBe(true);
  expect(mockFs.existing.has('file:///picked/Scan X.pdf/inside.txt')).toBe(true);
  expect(mockFs.finished.has('file:///picked/Scan X (2).pdf')).toBe(true);
});

it('on Android publishes with the provider suffix and preserves the existing PDF', async () => {
  Platform.OS = 'android';
  pickFolder('content://picked/tree');
  const existing = 'content://picked/doc-41';
  const sentinel = new Uint8Array([9, 8, 7]);
  mockFs.existing.add(existing);
  mockFs.written.set(existing, sentinel);
  mockFs.safNames.set(existing, 'Scan X.pdf');
  mockFs.safUri = 'content://picked/doc-42';

  await expect(savePdf(['file:///cache/a.jpg'], 'Scan X')).resolves.toBe('saved');
  expect(mockFs.probed.filter((uri) => uri.startsWith('content://picked/'))).toEqual([]);
  expect(mockFs.created).toEqual([expect.objectContaining({ mime: 'application/octet-stream' })]);
  expect([...mockFs.safNames.values()]).toEqual(['Scan X.pdf', 'Scan X (2).pdf']);
  expect(mockFs.written.get(existing)).toEqual(sentinel);
  expect(mockFs.finished.has(mockFs.safUri)).toBe(true);
});

it('returns cancelled when the picker is cancelled', async () => {
  (Directory.pickDirectoryAsync as jest.Mock).mockRejectedValue(
    Object.assign(new Error('cancelled'), { code: 'ERR_PICKER_CANCELLED' })
  );
  const report = jest.fn();
  expect(await savePdf(['file:///cache/a.jpg'], 'Scan X', report)).toBe('cancelled');
  expect(report).not.toHaveBeenCalled();
});

it('returns cancelled when only the message says so (minified Android release)', async () => {
  (Directory.pickDirectoryAsync as jest.Mock).mockRejectedValue(
    Object.assign(new Error('Call to function rejected. Caused by: The file picker was cancelled by the user'), {
      code: 'ERR_A',
    })
  );
  expect(await savePdf(['file:///cache/a.jpg'], 'Scan X')).toBe('cancelled');
});

it('on iOS saves pages in order as p1..pN, each after its copy finished', async () => {
  (requestPermissionsAsync as jest.Mock).mockResolvedValue({ granted: true });
  mockFs.written.set('file:///p1.jpg', new Uint8Array([1]));
  mockFs.written.set('file:///p2.jpg', new Uint8Array([2]));
  const finishedAtCreate: boolean[] = [];
  const contents: Uint8Array[] = [];
  (Asset.create as jest.Mock).mockImplementation(async (uri: string) => {
    finishedAtCreate.push(mockFs.finished.has(uri));
    contents.push(mockFs.written.get(uri)!);
  });
  expect(await saveJpegs(['file:///p1.jpg', 'file:///p2.jpg'], 'Scan X')).toBe('saved');
  expect((Asset.create as jest.Mock).mock.calls.map((c) => c[0])).toEqual([
    'file:///cache/DocumentScanner/Scan X p1.jpg',
    'file:///cache/DocumentScanner/Scan X p2.jpg',
  ]);
  expect(contents).toEqual([new Uint8Array([1]), new Uint8Array([2])]);
  expect(finishedAtCreate).toEqual([true, true]);
  expect(mockFs.deleted).toEqual([
    'file:///cache/DocumentScanner/Scan X p1.jpg',
    'file:///cache/DocumentScanner/Scan X p2.jpg',
  ]);
});

it('keeps punctuation in a renamed Android JPEG while passing a valid image URL to Gallery', async () => {
  Platform.OS = 'android';
  (requestPermissionsAsync as jest.Mock).mockResolvedValue({ granted: true });
  mockFs.written.set('file:///p1.jpg', new Uint8Array([1]));
  await saveJpegs(['file:///p1.jpg'], 'Travel & meals');
  expect(Album.create).toHaveBeenCalledWith('Free Doc Scanner', ['file:///cache/DocumentScanner/Travel%20%26%20meals%20p1.jpg']);
});

it('on Android stages and publishes one page at a time in scan order to the same album', async () => {
  Platform.OS = 'android';
  (requestPermissionsAsync as jest.Mock).mockResolvedValue({ granted: true });
  mockFs.written.set('file:///p1.jpg', new Uint8Array([1]));
  mockFs.written.set('file:///p2.jpg', new Uint8Array([2]));
  let finishedAtCreate: boolean[] = [];
  let contents: (Uint8Array | undefined)[] = [];
  let releaseWrite!: () => void;
  const pendingWrite = new Promise<void>(resolve => { releaseWrite = resolve; });
  let startedWrite!: () => void;
  const writing = new Promise<void>(resolve => { startedWrite = resolve; });
  const report = jest.fn();
  (Album.create as jest.Mock).mockImplementation(async (_name: string, uris: string[]) => {
    finishedAtCreate.push(...uris.map((u) => mockFs.finished.has(decodeURI(u))));
    contents.push(...uris.map((u) => mockFs.written.get(decodeURI(u))));
    startedWrite();
    await pendingWrite;
  });
  const save = saveJpegs(['file:///p1.jpg', 'file:///p2.jpg'], 'Scan X', report);
  await writing;
  const stagedDuringFirstSave = [...mockFs.existing];
  releaseWrite();
  expect(await save).toBe('saved');
  expect(stagedDuringFirstSave).toEqual(['file:///cache/DocumentScanner/Scan X p1.jpg']);
  expect(report.mock.calls).toEqual([
    ['Preparing JPEG 1 of 2'], ['Saving JPEG 1 of 2'], ['Preparing JPEG 2 of 2'], ['Saving JPEG 2 of 2'],
  ]);
  expect(Album.create).toHaveBeenNthCalledWith(1, 'Free Doc Scanner', ['file:///cache/DocumentScanner/Scan%20X%20p1.jpg']);
  expect(Album.create).toHaveBeenNthCalledWith(2, 'Free Doc Scanner', ['file:///cache/DocumentScanner/Scan%20X%20p2.jpg']);
  expect(contents).toEqual([new Uint8Array([1]), new Uint8Array([2])]);
  expect(finishedAtCreate).toEqual([true, true]);
  expect(Asset.create).not.toHaveBeenCalled();
});

it('names selected JPEGs by their displayed positions and saves them in the edited order', async () => {
  (requestPermissionsAsync as jest.Mock).mockResolvedValue({ granted: true });
  const [first, middle, last] = ['file:///scan/p3.jpg', 'file:///scan/p2.jpg', 'file:///scan/p1.jpg'];
  mockFs.written.set(first, new Uint8Array([3]));
  mockFs.written.set(last, new Uint8Array([1]));
  const published: [string, Uint8Array | undefined][] = [];
  (Asset.create as jest.Mock).mockImplementation(async (uri: string) => {
    published.push([uri, mockFs.written.get(uri)]);
  });
  expect(await saveJpegs(['file:///scan/p3.jpg', 'file:///scan/p1.jpg'], 'Scan X', undefined, [first, middle, last])).toBe('saved');
  expect(published).toEqual([
    ['file:///cache/DocumentScanner/Scan X p1.jpg', new Uint8Array([3])],
    ['file:///cache/DocumentScanner/Scan X p3.jpg', new Uint8Array([1])],
  ]);
});

it('returns denied without permission', async () => {
  (requestPermissionsAsync as jest.Mock).mockResolvedValue({ granted: false });
  const report = jest.fn();
  expect(await saveJpegs(['file:///p1.jpg'], 'Scan X', report)).toBe('denied');
  expect(report).not.toHaveBeenCalled();
  expect(Asset.create).not.toHaveBeenCalled();
});

it.each(['ios','android'] as const)('on %s offers only unconfirmed JPEGs for retry after a partial save', async os => {
  Platform.OS = os;
  const pages = ['file:///p1.jpg', 'file:///p2.jpg'];
  pages.forEach((uri, i) => {
    mockFs.existing.add(uri);
    mockFs.written.set(uri, new Uint8Array([i + 1]));
  });
  (requestPermissionsAsync as jest.Mock).mockResolvedValue({ granted: true });
  ((os === 'android' ? Album.create : Asset.create) as jest.Mock).mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('disk full'));
  const report = jest.fn();
  expect(await saveJpegs(pages, 'Scan X', report)).toEqual({ remaining: ['file:///p2.jpg'], checkGallery: [] });
  expect(report.mock.calls).toEqual([
    ['Preparing JPEG 1 of 2'], ['Saving JPEG 1 of 2'], ['Preparing JPEG 2 of 2'], ['Saving JPEG 2 of 2'],
  ]);
  expect([...mockFs.existing]).toEqual(pages);
  expect(pages.map(uri => mockFs.written.get(uri))).toEqual([new Uint8Array([1]), new Uint8Array([2])]);
});

it('offers only unpublished JPEGs for retry when the second cache copy fails', async () => {
  const pages = ['file:///p1.jpg', 'file:///p2.jpg', 'file:///p3.jpg'];
  pages.forEach((uri, i) => mockFs.written.set(uri, new Uint8Array([i + 1])));
  mockFs.failCopySource = pages[1];
  (requestPermissionsAsync as jest.Mock).mockResolvedValue({ granted: true });
  (Asset.create as jest.Mock).mockResolvedValue(undefined);

  await expect(saveJpegs(pages, 'Scan X')).resolves.toEqual({
    remaining: [pages[1], pages[2]], checkGallery: [],
  });
  expect((Asset.create as jest.Mock).mock.calls).toEqual([['file:///cache/DocumentScanner/Scan X p1.jpg']]);
  expect(mockFs.deleted).toEqual([
    'file:///cache/DocumentScanner/Scan X p1.jpg',
    'file:///cache/DocumentScanner/Scan X p2.jpg',
  ]);
  expect([...mockFs.existing]).toEqual([]);
});

it('clearScannerCache deletes the DocumentScanner and Camera folders and never throws', () => {
  clearScannerCache();
  expect(mockFs.deleted).toEqual([]);
  mockFs.dirs.add('file:///cache/DocumentScanner');
  mockFs.dirs.add('file:///cache/Camera');
  clearScannerCache();
  expect(mockFs.deleted).toEqual(['file:///cache/DocumentScanner', 'file:///cache/Camera']);
  mockFs.dirs.add('file:///cache/DocumentScanner');
  mockFs.failDelete = true;
  expect(() => clearScannerCache()).not.toThrow();
});

it('saves only the picked pages, in page order whatever order they were tapped in', () => {
  const pages = ['file:///p1.jpg', 'file:///p2.jpg', 'file:///p3.jpg', 'file:///p4.jpg'];
  expect(pagesToSave(pages, ['file:///p4.jpg', 'file:///p1.jpg', 'file:///p2.jpg'])).toEqual([
    'file:///p1.jpg',
    'file:///p2.jpg',
    'file:///p4.jpg',
  ]);
});

it('saves every page when none are picked', () => {
  expect(pagesToSave(['file:///p1.jpg', 'file:///p2.jpg'], [])).toEqual(['file:///p1.jpg', 'file:///p2.jpg']);
});

it('long press starts a selection with that page picked, and keeps it picked', () => {
  expect(pickOnLongPress(null, 'file:///p2.jpg')).toEqual(['file:///p2.jpg']);
  const picked = ['file:///p1.jpg'];
  expect(pickOnLongPress(picked, 'file:///p2.jpg')).toEqual(['file:///p1.jpg', 'file:///p2.jpg']);
  expect(pickOnLongPress(picked, 'file:///p1.jpg')).toBe(picked);
});

it('keeps a published Android JPEG out of retry when the album lookup fails', async () => {
  Platform.OS = 'android';
  (requestPermissionsAsync as jest.Mock).mockResolvedValue({ granted: true });
  const pages = ['file:///p1.jpg', 'file:///p2.jpg'];
  pages.forEach(uri => mockFs.written.set(uri, new Uint8Array([1])));
  (Album.create as jest.Mock).mockRejectedValueOnce(new Error(
    'Failed to create album: newly created album was not found in the MediaStore.',
  ));
  (Album.create as jest.Mock).mockRejectedValueOnce(new Error('Could not find album with relativePath: Pictures/Free Doc Scanner'));
  expect(await saveJpegs(pages, 'Scan X')).toEqual({
    remaining: [], checkGallery: ['Scan X p1.jpg', 'Scan X p2.jpg'],
  });
});

import { ImageFormat, MipmapMode, Skia, type SkImage } from '@shopify/react-native-skia';
import { JpegEmbedder } from 'pdf-lib';
import { Directory, File, FileMode, Paths, type FileHandle } from 'expo-file-system';
import { Album, Asset, requestPermissionsAsync } from 'expo-media-library';
import { Platform } from 'react-native';

import { shrunkCopy } from './clean';

const ALBUM = 'Free Doc Scanner';

/** The picked pages, in page order, or every page when none are picked. */
export const pagesToSave = (pages: string[], picked: string[]) =>
  picked.length ? pages.filter((p) => picked.includes(p)) : pages;

/** The picks after a long press: the page is picked, never unpicked. */
export const pickOnLongPress = (picked: string[] | null, uri: string): string[] =>
  picked === null ? [uri] : picked.includes(uri) ? picked : [...picked, uri];

const A4 = { short: 595.28, long: 841.89 };
// Small print stays as sharp as the page's own pixels at 250 dpi; 150 softens Chinese strokes.
const MAX_DPI = 250;
// Shrinking a page barely over the cap costs a lossy JPEG pass and saves almost nothing.
const SHRINK_MARGIN = 1.05;
const POINTS_PER_INCH = 72;

type PageProgress = (page: number, total: number) => void;
type ExportProgress = (status: string) => void;

const PDF_HEADER = new Uint8Array([
  0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a,
]);

function ascii(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i);
  return out;
}

const pdfNum = (n: number) => (Math.abs(n) < 1e-6 ? '0' : String(Number(n.toFixed(4))));

/**
 * One PDF page per page JPEG, in order: A4 turned to the image's shape, the image centred. An image
 * over twice as tall as wide (a receipt) gets A4's width on a taller page, so its text is not shrunk.
 */
export async function writePdf(
  pages: string[],
  write: (chunk: Uint8Array) => Promise<void> | void,
  onPage?: PageProgress,
): Promise<void> {
  let offset = 0;
  let started = false;
  const offsets: number[] = [];
  const emit = async (chunk: Uint8Array) => {
    await write(chunk);
    offset += chunk.length;
  };
  const emitAscii = (text: string) => emit(ascii(text));
  const ensureHeader = async () => {
    if (!started) {
      started = true;
      await emit(PDF_HEADER);
    }
  };

  const pagesId = 3 * pages.length + 1;
  const catalogId = pagesId + 1;
  const pageIds: number[] = [];

  for (const [i, uri] of pages.entries()) {
    onPage?.(i + 1, pages.length);
    await new Promise((r) => setTimeout(r, 0));
    let bytes: Uint8Array = await new File(uri).bytes();
    let img = await JpegEmbedder.for(bytes);
    const { width: w, height: h } = img;
    const size: [number, number] =
      h > 2 * w ? [A4.short, (A4.short * h) / w] : h >= w ? [A4.short, A4.long] : [A4.long, A4.short];
    const scale = Math.min(size[0] / w, size[1] / h);
    const width = w * scale;
    const height = h * scale;
    const maxWidth = Math.round((width / POINTS_PER_INCH) * MAX_DPI);
    if (w > maxWidth * SHRINK_MARGIN) {
      bytes = shrunkJpeg(bytes, maxWidth, Math.round((h * maxWidth) / w));
      img = await JpegEmbedder.for(bytes);
    }

    await ensureHeader();
    const imgId = 3 * i + 1;
    const contentId = imgId + 1;
    const pageId = imgId + 2;
    pageIds.push(pageId);

    const decode = img.colorSpace === 'DeviceCMYK' ? ' /Decode [1 0 1 0 1 0 1 0]' : '';
    offsets.push(offset);
    await emitAscii(
      `${imgId} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${img.width} /Height ${img.height} ` +
        `/BitsPerComponent ${img.bitsPerComponent} /ColorSpace /${img.colorSpace}${decode} ` +
        `/Filter /DCTDecode /Length ${bytes.length} >>\nstream\n`,
    );
    await emit(bytes);
    await emitAscii('\nendstream\nendobj\n');

    const x = (size[0] - width) / 2;
    const y = (size[1] - height) / 2;
    const content = `q\n${pdfNum(width)} 0 0 ${pdfNum(height)} ${pdfNum(x)} ${pdfNum(y)} cm\n/Im0 Do\nQ\n`;
    offsets.push(offset);
    await emitAscii(`${contentId} 0 obj\n<< /Length ${content.length} >>\nstream\n${content}endstream\nendobj\n`);

    offsets.push(offset);
    await emitAscii(
      `${pageId} 0 obj\n<< /Type /Page /Parent ${pagesId} 0 R ` +
        `/MediaBox [0 0 ${pdfNum(size[0])} ${pdfNum(size[1])}] ` +
        `/Resources << /XObject << /Im0 ${imgId} 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`,
    );
  }

  await ensureHeader();
  offsets.push(offset);
  const kids = pageIds.map((id) => `${id} 0 R`).join(' ');
  await emitAscii(`${pagesId} 0 obj\n<< /Type /Pages /Kids [${kids}] /Count ${pageIds.length} >>\nendobj\n`);

  offsets.push(offset);
  await emitAscii(`${catalogId} 0 obj\n<< /Type /Catalog /Pages ${pagesId} 0 R >>\nendobj\n`);

  const xrefOffset = offset;
  const rows = [
    `xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n`,
    ...offsets.map((off) => `${String(off).padStart(10, '0')} 00000 n \n`),
    `trailer\n<< /Size ${offsets.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`,
  ];
  await emitAscii(rows.join(''));
}

function shrunkJpeg(jpeg: Uint8Array, w: number, h: number): Uint8Array {
  const data = Skia.Data.fromBytes(jpeg);
  const image = Skia.Image.MakeImageFromEncoded(data);
  data.dispose();
  if (!image) throw new Error('unreadable page');
  let small: SkImage | undefined;
  let bytes: Uint8Array | undefined;
  try {
    // At 250 dpi linear without mipmaps avoids building a mipmap chain while staying within 3 grey levels.
    small = shrunkCopy(image, w, h, MipmapMode.None);
    bytes = small.encodeToBytes(ImageFormat.JPEG, 90);
  } finally {
    image.dispose();
    small?.dispose();
  }
  // Native Skia returns null when encoding fails, whatever the type says.
  if (!bytes?.length) throw new Error('could not encode page');
  return bytes;
}

const COPY_CHUNK = 1024 * 1024;

function exportStem(name: string): string {
  // The display name can contain path separators and characters reserved by file providers.
  return name.trim().replace(/[<>:"/\\|?*%#]|\p{Cc}/gu, '-').replace(/[. ]+$/, '') || 'Scan';
}

/** Asks the user for a folder and writes the pages there as `<name>.pdf`, never overwriting. */
export async function savePdf(pages: string[], name: string, report?: ExportProgress): Promise<'saved' | 'cancelled'> {
  let dir: Directory;
  try {
    dir = await Directory.pickDirectoryAsync();
  } catch (e) {
    // Both platforms reject on cancel. Android release builds minify the exception class the
    // error code is derived from, so match the message ("…cancelled by the user") as well.
    const { code, message } = e as { code?: string; message?: string };
    if (/cancel/i.test(`${code} ${message}`)) return 'cancelled';
    throw e;
  }
  report?.('Creating PDF…');
  const cacheDir = new Directory(Paths.cache, 'DocumentScanner');
  cacheDir.create({ idempotent: true });
  const stem = exportStem(name);
  const tmp = new File(cacheDir, `${stem}.pdf`);
  let handle: FileHandle | undefined;
  const write = async (chunk: Uint8Array) => {
    if (!handle) {
      tmp.create({ overwrite: true });
      handle = tmp.open(FileMode.WriteOnly);
    }
    await handle.writeBytes(chunk);
  };
  try {
    await writePdf(pages, write, (page, total) => report?.(`Creating PDF · page ${page} of ${total}`));
    handle?.close();
    handle = undefined;

    report?.('Writing file…');
    let fileName = `${stem}.pdf`;
    // Android's SAF provider renames a taken name itself; iOS would fail on a file or delete a folder.
    for (
      let n = 2;
      Platform.OS !== 'android' && (new File(dir, fileName).exists || new Directory(dir, fileName).exists);
      n++
    ) {
      fileName = `${stem} (${n}).pdf`;
    }
    const out = dir.createFile(fileName, 'application/pdf');
    let src: FileHandle | undefined;
    let dst: FileHandle | undefined;
    try {
      src = tmp.open(FileMode.ReadOnly);
      dst = out.open(FileMode.WriteOnly);
      for (;;) {
        const chunk = await src.readBytes(COPY_CHUNK);
        if (!chunk.length) break;
        await dst.writeBytes(chunk);
      }
      src.close();
      src = undefined;
      dst.close();
      dst = undefined;
    } catch (e) {
      try {
        src?.close();
      } catch {}
      try {
        dst?.close();
      } catch {}
      try {
        out.delete();
      } catch {}
      throw e;
    }
  } finally {
    try {
      handle?.close();
    } catch {}
    try {
      if (tmp.exists) tmp.delete();
    } catch {}
  }
  return 'saved';
}

/** Saves JPEGs in order, using each page's position in the full scan for its filename. */
export async function saveJpegs(pages: string[], name: string, report?: ExportProgress, scanOrder = pages): Promise<'saved' | 'denied' | { remaining: string[]; checkGallery: string[] }> {
  const { granted } = await requestPermissionsAsync(true);
  if (!granted) return 'denied';
  // Temps live in the scanner's folder so clearScannerCache sweeps them after a kill.
  const dir = new Directory(Paths.cache, 'DocumentScanner');
  dir.create({ idempotent: true });
  const stem = exportStem(name);
  const positions = new Map(scanOrder.map((page, i) => [page, i + 1]));
  const temps = pages.map(page => new File(dir, `${stem} p${positions.get(page)}.jpg`));
  try {
    for (const [i, tmp] of temps.entries()) {
      report?.(`Preparing JPEG ${i + 1} of ${temps.length}`);
      if (tmp.exists) tmp.delete();
      await new File(pages[i]).copy(tmp);
    }
    const checkGallery: string[] = [];
    // One acknowledgement per page lets a retry skip the JPEGs already saved.
    for (const [i, tmp] of temps.entries()) {
      report?.(`Saving JPEG ${i + 1} of ${temps.length}`);
      try {
        if (Platform.OS === 'android') {
          // Android's MimeTypeMap rejects raw punctuation when reading the extension from the URL.
          const filename = encodeURIComponent(tmp.name).replace(/[!'~*]/g, c => '%' + c.charCodeAt(0).toString(16));
          await Album.create(ALBUM, [tmp.uri.slice(0, tmp.uri.lastIndexOf('/') + 1) + filename]);
        } else await Asset.create(tmp.uri); // iOS albums would require full library access.
      } catch (error) {
        // SDK 58 looks up the album after publishing the file on both Android storage paths.
        if (Platform.OS === 'android' &&
          /newly created album was not found in the MediaStore|Could not find album with relativePath/i.test(String(error))) {
          checkGallery.push(tmp.name);
          continue;
        }
        if (!i) throw error;
        return { remaining: pages.slice(i), checkGallery };
      }
    }
    if (checkGallery.length) return { remaining: [], checkGallery };
  } finally {
    for (const tmp of temps) {
      try {
        if (tmp.exists) tmp.delete();
      } catch {}
    }
  }
  return 'saved';
}

/** Deletes what an interrupted scan left in the cache: scanner pages and PDFs, and expo-camera photos. Never throws. */
export function clearScannerCache(): void {
  for (const name of ['DocumentScanner', 'Camera']) {
    try {
      const dir = new Directory(Paths.cache, name);
      if (dir.exists) dir.delete();
    } catch {}
  }
}

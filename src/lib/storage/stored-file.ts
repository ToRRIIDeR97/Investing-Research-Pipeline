import { mkdtemp, open, readFile, rename, rm, stat, unlink, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { promisify } from "node:util";
import { brotliCompress, brotliDecompress, constants, gunzip, gzip } from "node:zlib";

export const GZ_SUFFIX = ".gz";
export const BR_SUFFIX = ".br";
/** A stored file is found under its own path first, then under these. Rows always name the plain path. */
export const COMPRESSED_SUFFIXES = [BR_SUFFIX, GZ_SUFFIX] as const;
type Suffix = (typeof COMPRESSED_SUFFIXES)[number];

/** No stored file decompresses to more than this, so a crafted .br or .gz can't exhaust memory. Larger files stay plain. */
export const MAX_DECOMPRESSED_BYTES = 256 * 1024 * 1024;
/** Below one disk block compression frees nothing. */
export const MIN_COMPRESS_BYTES = 4096;
const COMPRESSIBLE = /\.(html?|json|txt|csv|xml|xbrl|md)$/i;
export const isCompressible = (path: string) => COMPRESSIBLE.test(path);

/** Fast enough to run while a source is stored (over 100 MB/s); `npm run storage:compact -- --recompress` goes further. */
const WRITE_QUALITY = 5;
const MAX_QUALITY = constants.BROTLI_MAX_QUALITY;

const brotli = promisify(brotliCompress), unbrotli = promisify(brotliDecompress);
const zip = promisify(gzip), unzip = promisify(gunzip);

const missing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === "ENOENT";
const suffixOf = (path: string): Suffix | "" => COMPRESSED_SUFFIXES.find((suffix) => path.endsWith(suffix)) ?? "";
export const plainPath = (path: string) => path.slice(0, path.length - suffixOf(path).length);

const encode = (bytes: Buffer, suffix: Suffix, quality: number): Promise<Buffer> => suffix === GZ_SUFFIX ? zip(bytes, { level: 9 })
  : brotli(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: quality, [constants.BROTLI_PARAM_LGWIN]: constants.BROTLI_MAX_WINDOW_BITS,
    [constants.BROTLI_PARAM_SIZE_HINT]: bytes.length } });

const decode = (bytes: Buffer, suffix: Suffix | "", maxBytes = MAX_DECOMPRESSED_BYTES): Promise<Buffer> | Buffer =>
  suffix === BR_SUFFIX ? unbrotli(bytes, { maxOutputLength: maxBytes }) : suffix === GZ_SUFFIX ? unzip(bytes, { maxOutputLength: maxBytes }) : bytes;

/** The file as it is on disk (plain, .br or .gz), decoded by its own suffix. */
export const readPhysicalFile = async (path: string) => decode(await readFile(/*turbopackIgnore: true*/ path), suffixOf(path));

/** Where the stored file at `path` is on disk, or null. Looks twice, because compaction may swap the form between two looks. */
export async function storedFileLocation(path: string): Promise<string | null> {
  for (let look = 0; look < 2; look += 1) {
    for (const suffix of ["", ...COMPRESSED_SUFFIXES]) {
      try { await stat(path + suffix); return path + suffix; } catch (error) { if (!missing(error)) throw error; }
    }
  }
  return null;
}

export async function readStoredFile(path: string): Promise<Buffer> {
  let notFound: unknown;
  for (let look = 0; look < 2; look += 1) {
    for (const suffix of ["", ...COMPRESSED_SUFFIXES] as const) {
      let bytes: Buffer;
      try { bytes = await readFile(/*turbopackIgnore: true*/ path + suffix); } catch (error) {
        if (!missing(error)) throw error;
        notFound ??= error;
        continue;
      }
      return decode(bytes, suffix);
    }
  }
  throw notFound;
}

export async function readStoredText(path: string): Promise<string> {
  return (await readStoredFile(path)).toString("utf8");
}

/** Writes beside the target, flushes, then renames, so a crash leaves the old file or the new one and never part of one. */
async function writeAtomic(path: string, bytes: Buffer, check?: (tmp: string) => Promise<void>) {
  const tmp = `${path}.${randomUUID().slice(0, 8)}.tmp`;
  try {
    const file = await open(tmp, "wx");
    try { await file.writeFile(bytes); await file.sync(); } finally { await file.close(); }
    await check?.(tmp);
    await rename(tmp, path);
  } catch (error) {
    await unlink(tmp).catch(() => undefined);
    throw error;
  }
}

/**
 * Stores content under `path`, compressed to `<path>.br` when that saves space. A file already stored there with the same
 * content is left as it is; one with other content (a torn write) is replaced.
 */
export async function writeStoredFile(path: string, content: string | Buffer): Promise<void> {
  const bytes = typeof content === "string" ? Buffer.from(content, "utf8") : content;
  const existing = await storedFileLocation(path);
  if (existing && await readStoredFile(path).then((stored) => stored.equals(bytes), () => false)) return;
  if (isCompressible(path) && bytes.length >= MIN_COMPRESS_BYTES && bytes.length <= MAX_DECOMPRESSED_BYTES) {
    const packed = await encode(bytes, BR_SUFFIX, WRITE_QUALITY);
    if (packed.length < bytes.length * 0.9 && bytes.equals(await decode(packed, BR_SUFFIX))) {
      await writeAtomic(path + BR_SUFFIX, packed);
      // The plain path is read first, so a bad copy there would hide this one.
      if (existing === path) await unlink(path);
      return;
    }
  }
  await writeAtomic(path, bytes);
}

/** For programs that open a path themselves: `run` gets the file itself when it is plain, else a decompressed copy of the same name. */
export async function withPlainFile<T>(path: string, run: (path: string) => Promise<T>): Promise<T> {
  const location = await storedFileLocation(path);
  if (!location || location === path) return run(path);
  const dir = await mkdtemp(join(tmpdir(), "stored-file-"));
  try {
    const copy = join(dir, basename(path));
    await writeFile(copy, await readStoredFile(path), { mode: 0o600 });
    return await run(copy);
  } finally { await rm(dir, { recursive: true, force: true }); }
}

/**
 * Replaces the file on disk for `path` with a smaller lossless copy, `<path><suffix>`. The copy is written under another name,
 * read back from disk and compared byte for byte before the original is removed. Returns null, changing nothing, when there is
 * nothing to gain.
 */
export async function recompressFile(path: string, suffix: Suffix): Promise<{ before: number; after: number } | null> {
  const physical = await storedFileLocation(path);
  if (!physical) return null;
  const from = physical === path ? "" : suffixOf(physical);
  const current = await readFile(/*turbopackIgnore: true*/ physical);
  if (!from && current.length > MAX_DECOMPRESSED_BYTES) return null;
  const original = await decode(current, from);
  const packed = await encode(original, suffix, MAX_QUALITY);
  if (from && packed.length >= current.length) return null;
  await writeAtomic(path + suffix, packed, async (tmp) => {
    if (!original.equals(await decode(await readFile(/*turbopackIgnore: true*/ tmp), suffix))) throw new Error(`Compressed copy of ${physical} did not round-trip`);
    if (!current.equals(await readFile(/*turbopackIgnore: true*/ physical))) throw new Error(`${physical} changed while it was being compressed`);
  });
  if (from !== suffix) await unlink(physical);
  return { before: current.length, after: packed.length };
}

/** Puts the plain file back, for code that reads only plain or .gz files. Null when it is plain already. */
export async function expandFile(path: string): Promise<{ before: number; after: number } | null> {
  const physical = await storedFileLocation(path);
  if (!physical || physical === path) return null;
  const packed = await readFile(/*turbopackIgnore: true*/ physical), original = await decode(packed, suffixOf(physical));
  await writeAtomic(path, original, async (tmp) => { if (!original.equals(await readFile(/*turbopackIgnore: true*/ tmp))) throw new Error(`${path} did not write back unchanged`); });
  await unlink(physical);
  return { before: packed.length, after: original.length };
}

export async function compressStoredFile(path: string): Promise<{ before: number; after: number }> {
  return (await recompressFile(path, GZ_SUFFIX))!;
}

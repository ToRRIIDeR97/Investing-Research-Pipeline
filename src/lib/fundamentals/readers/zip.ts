// Reading a ZIP with node:zlib only. The archive is untrusted: names, counts and sizes are all checked.
import { inflateRawSync } from "node:zlib";

export type ZipLimits = { maxEntries: number; maxEntryBytes: number; maxTotalBytes: number };
export const ZIP_LIMITS: ZipLimits = { maxEntries: 2_000, maxEntryBytes: 128 * 1024 * 1024, maxTotalBytes: 512 * 1024 * 1024 };
export type ZipEntry = { name: string; size: number; read(): Buffer };

export class ZipError extends Error {}

const END = 0x06054b50, CENTRAL = 0x02014b50, LOCAL = 0x04034b50;

/** Rejects absolute paths, drive letters, backslashes, NULs and ".." segments. */
export function safeEntryName(name: string): boolean {
  return name.length > 0 && name.length <= 512 && !name.startsWith("/") && !/^[A-Za-z]:/.test(name) && !/[\\\0]/.test(name)
    && !name.split("/").includes("..");
}

/** The files of an archive, from its central directory. Nothing is decompressed until `read()`. */
export function zipEntries(zip: Buffer, limits: ZipLimits = ZIP_LIMITS): ZipEntry[] {
  // The end record is last, behind a comment of at most 64 KB.
  let end = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 22 - 0xffff); i--) if (zip.readUInt32LE(i) === END) { end = i; break; }
  if (end < 0) throw new ZipError("Not a ZIP archive.");
  const count = zip.readUInt16LE(end + 10), directory = zip.readUInt32LE(end + 16);
  if (count === 0xffff || directory === 0xffffffff) throw new ZipError("ZIP64 archives aren't supported.");
  if (count > limits.maxEntries) throw new ZipError("The archive has too many files.");

  const entries: ZipEntry[] = [];
  let at = directory, total = 0;
  for (let n = 0; n < count; n++) {
    if (at + 46 > zip.length || zip.readUInt32LE(at) !== CENTRAL) throw new ZipError("The archive's directory is damaged.");
    const flags = zip.readUInt16LE(at + 8), method = zip.readUInt16LE(at + 10);
    const packed = zip.readUInt32LE(at + 20), size = zip.readUInt32LE(at + 24);
    const nameLength = zip.readUInt16LE(at + 28), extra = zip.readUInt16LE(at + 30), comment = zip.readUInt16LE(at + 32);
    const local = zip.readUInt32LE(at + 42);
    const name = zip.toString("utf8", at + 46, at + 46 + nameLength);
    at += 46 + nameLength + extra + comment;
    if (name.endsWith("/")) continue;
    if (!safeEntryName(name)) throw new ZipError("The archive holds a file with an unsafe path.");
    if (flags & 1) throw new ZipError("Encrypted archives aren't supported.");
    if (method !== 0 && method !== 8) throw new ZipError("The archive uses a compression method that isn't supported.");
    total += size;
    if (size > limits.maxEntryBytes || total > limits.maxTotalBytes) throw new ZipError("The archive is too large when unpacked.");
    entries.push({
      name, size,
      read() {
        if (local + 30 > zip.length || zip.readUInt32LE(local) !== LOCAL) throw new ZipError("The archive is damaged.");
        const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
        if (start + packed > zip.length) throw new ZipError("The archive is cut off.");
        const data = zip.subarray(start, start + packed);
        // The output cap stops a file that unpacks to more than it declares.
        const out = method === 0 ? Buffer.from(data) : inflateRawSync(data, { maxOutputLength: size + 1 });
        if (out.length !== size) throw new ZipError("A file in the archive isn't the size it declares.");
        return out;
      },
    });
  }
  return entries;
}

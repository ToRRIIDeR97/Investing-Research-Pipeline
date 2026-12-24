import { readFile, writeFile, rename, unlink } from "node:fs/promises";
import { gunzipSync, gzipSync } from "node:zlib";

export const GZ_SUFFIX = ".gz";

export async function readStoredFile(path: string): Promise<Buffer> {
  try {
    return await readFile(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== "ENOENT") throw error;
    return gunzipSync(await readFile(path + GZ_SUFFIX));
  }
}

export async function readStoredText(path: string): Promise<string> {
  return (await readStoredFile(path)).toString("utf8");
}

export async function compressStoredFile(path: string): Promise<{ before: number; after: number }> {
  const original = await readFile(path);
  const zipped = gzipSync(original, { level: 9 });
  const tmp = `${path}${GZ_SUFFIX}.tmp`;
  await writeFile(tmp, zipped);
  const check = gunzipSync(await readFile(tmp));
  if (!check.equals(original)) { await unlink(tmp).catch(() => undefined); throw new Error(`Compressed copy of ${path} did not round-trip`); }
  await rename(tmp, path + GZ_SUFFIX);
  await unlink(path);
  return { before: original.length, after: zipped.length };
}

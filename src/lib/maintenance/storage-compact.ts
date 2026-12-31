import { lstat, readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { BR_SUFFIX, COMPRESSED_SUFFIXES, expandFile, isCompressible, MIN_COMPRESS_BYTES, plainPath, recompressFile, storedFileLocation } from "../storage/stored-file";

const CONCURRENCY = 4;

/** `path` is the path rows name; `file` is what is on disk for it now (plain, .gz or .br). */
export type CompactCandidate = { path: string; file: string; bytes: number };
export type CompactPlan = { candidates: CompactCandidate[]; bytes: number; tooNew: number; skipped: number; done: number };

/** Plain and .gz files are always candidates; .br files, written at the fast setting, only with `recompress`. `expand` plans the way back: every compressed file. */
export async function planCompaction(dirs: string[], options: { minAgeMs: number; now?: number; recompress?: boolean; expand?: boolean }): Promise<CompactPlan> {
  const now = options.now ?? Date.now();
  const plan: CompactPlan = { candidates: [], bytes: 0, tooNew: 0, skipped: 0, done: 0 };
  for (const dir of dirs) {
    let names: string[];
    try { names = await readdir(dir); } catch { continue; }
    const present = new Set(names);
    for (const name of names) {
      if (name.startsWith(".") || name.endsWith(".tmp")) continue;
      const plain = plainPath(name), suffix = name.slice(plain.length);
      // One candidate per stored file: the form readers get. Another form beside it is a leftover and stays.
      if (suffix && ["", ...COMPRESSED_SUFFIXES].slice(0, COMPRESSED_SUFFIXES.indexOf(suffix as ".br") + 1).some((s) => present.has(plain + s))) continue;
      const file = join(dir, name);
      const info = await lstat(file).catch(() => null);
      if (!info?.isFile() || !isCompressible(plain) || (!suffix && info.size < MIN_COMPRESS_BYTES)) { plan.skipped += 1; continue; }
      if (options.expand ? !suffix : suffix === BR_SUFFIX && !options.recompress) { plan.done += 1; continue; }
      if (now - info.mtimeMs < options.minAgeMs) { plan.tooNew += 1; continue; }
      plan.candidates.push({ path: join(dir, plain), file, bytes: info.size });
      plan.bytes += info.size;
    }
  }
  return plan;
}

export async function applyCompaction(plan: CompactPlan, options: { expand?: boolean } = {}): Promise<{ files: number; before: number; after: number; failed: string[] }> {
  const out = { files: 0, before: 0, after: 0, failed: [] as string[] };
  const queue = [...plan.candidates];
  const work = async () => {
    for (let c = queue.shift(); c; c = queue.shift()) {
      const info = await stat(c.file).catch(() => null);
      if (!info || info.size !== c.bytes || await storedFileLocation(c.path) !== c.file) continue;
      try {
        const r = options.expand ? await expandFile(c.path) : await recompressFile(c.path, BR_SUFFIX);
        if (r) { out.files += 1; out.before += r.before; out.after += r.after; }
      } catch {
        out.failed.push(c.file);
      }
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, work));
  return out;
}

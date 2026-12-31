import postgres from "postgres";
import { createHash } from "node:crypto";
import { constants, createReadStream } from "node:fs";
import { appendFile, copyFile, lstat, mkdir, readdir, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import { plainPath, readPhysicalFile, storedFileLocation } from "../storage/stored-file";

type Sql = postgres.Sql;

export const STORE_FORMAT = 1;
export const EXCLUDED_TABLES = new Set(["research_run_jobs", "research_worker_heartbeats", "company_profiles", "quant_snapshots", "watchlist_items", "quick_briefs",
  // Rebuilt from their sources on each machine.
  "security_identities", "fundamental_snapshots", "filing_ledger", "screener_rows",
  // Personal: never copied to the shared branch.
  "portfolio_holdings", "portfolio_events", "portfolio_snapshots", "stock_alerts", "saved_screens"]);
/** Tables a store may lack because it was written before they existed. They import as empty; any other difference is refused. */
const ADDED_TABLES = new Set(["task_input_packs"]);
export const MAX_FILE_BYTES = 95 * 1024 * 1024;
const BATCH_ROWS = 500;
const BATCH_BYTES = 16 * 1024 * 1024;
const CURSOR_ROWS = 100;
const STORAGE_PATH = /"(storage\/[^"\\]+)"/g;

export type StoreBase = Record<string, Record<string, string>>;

export type Tombstones = Record<string, Record<string, string>>;

export interface TableInfo {
  name: string; columns: string[]; types: string[]; idType: string; hasUpdatedAt: boolean; uniqueKeys: string[][]; selfKeys: string[];
  acceptedKeys: string[][];
  foreignKeys: Array<{ column: string; table: string }>;
  incomingKeys: Array<{ table: string; column: string }>;
}

export type Decision = "insert" | "update" | "keep" | "same" | "remap";
export interface Conflict { table: string; id: string; kept: "local" | "store"; reason?: string }
export interface SkippedFile { path: string; reason: string }
export interface ImportResult { inserted: number; updated: number; remapped: number; deleted: number; conflicts: Conflict[]; filesCopied: number; fileConflicts: string[]; skippedFiles: SkippedFile[] }
export interface ExportResult { tables: number; rows: number; files: number; tombstones: number; skippedFiles: SkippedFile[]; base: StoreBase }

export const rowHash = (line: string) => createHash("sha1").update(line).digest("hex").slice(0, 16);
export const shardOf = (id: string) => id.slice(0, 2).toLowerCase();
const megabytes = (bytes: number) => `${+(bytes / 2 ** 20).toFixed(2)} MB`;

export function decideRow(input: { line: string; local?: string; base?: string; storeUpdatedAt?: string | null; localUpdatedAt?: string | null }): { decision: Decision; conflict?: "local" | "store" } {
  const incoming = rowHash(input.line);
  if (input.local === undefined) {
    if (input.base !== undefined && input.base === incoming) return { decision: "keep" };
    return { decision: "insert" };
  }
  if (input.local === incoming) return { decision: "same" };
  if (input.base === incoming) return { decision: "keep" };
  if (input.base === input.local) return { decision: "update" };
  const storeTime = input.storeUpdatedAt ? Date.parse(input.storeUpdatedAt) : NaN;
  const localTime = input.localUpdatedAt ? Date.parse(input.localUpdatedAt) : NaN;
  if (storeTime > localTime) return { decision: "update", conflict: "store" };
  return { decision: "keep", conflict: "local" };
}

export function decideTombstone(input: { local?: string; tomb: string; base?: string }): "delete" | "keep" | "absent" {
  if (input.local === undefined) return "absent";
  return input.local === input.tomb || input.local === input.base ? "delete" : "keep";
}

export function nextTombstones(input: { previous?: Record<string, string>; base?: Record<string, string>; local: Record<string, unknown> }): Record<string, string> {
  const out: Record<string, string> = {};
  for (const source of [input.previous ?? {}, input.base ?? {}]) {
    for (const [id, hash] of Object.entries(source)) if (!Object.hasOwn(input.local, id)) out[id] = hash;
  }
  return out;
}

export const isAcceptedPredicate = (predicate: string) => /^\(*status = 'accepted'::text\)*$/.test(predicate.trim());

export function acceptedWinner(store: { accepted_at?: unknown; updated_at?: unknown }, local: { accepted_at?: unknown; updated_at?: unknown }): "store" | "local" {
  const time = (r: { accepted_at?: unknown; updated_at?: unknown }) => Date.parse(String(r.accepted_at ?? r.updated_at ?? ""));
  return time(local) > time(store) ? "local" : "store";
}

export function storeVisibilityError(visibility: string | null | undefined, remote: string): string | null {
  const v = (visibility ?? "").trim().toUpperCase();
  if (v === "PRIVATE") return null;
  if (!v) return `Refusing to push: could not confirm that ${remote} is private (gh repo view failed). Install and log in to the GitHub CLI, or pass --allow-public to push anyway.`;
  return `Refusing to push: ${remote} is ${v.toLowerCase()}, and the store holds every synced table and storage file. Make the repository private, or pass --allow-public to push anyway.`;
}

export function orderTables(tables: string[], edges: Array<{ from: string; to: string }>): string[] {
  const deps = new Map(tables.map(t => [t, new Set<string>()]));
  for (const e of edges) if (e.from !== e.to && deps.has(e.from) && deps.has(e.to)) deps.get(e.from)!.add(e.to);
  const ordered: string[] = [];
  const done = new Set<string>();
  while (ordered.length < tables.length) {
    const ready = tables.filter(t => !done.has(t) && [...deps.get(t)!].every(d => done.has(d))).sort();
    if (!ready.length) throw new Error(`Foreign-key cycle between ${tables.filter(t => !done.has(t)).join(", ")}`);
    for (const t of ready) { ordered.push(t); done.add(t); }
  }
  return ordered;
}

export async function describeTables(sql: Sql): Promise<TableInfo[]> {
  const tables = (await sql`SELECT c.relname::text AS name FROM pg_class c
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'`).map(r => String(r.name)).filter(t => !EXCLUDED_TABLES.has(t));
  const columns = await sql`SELECT table_name::text AS t, column_name::text AS c, udt_name::text AS type FROM information_schema.columns
    WHERE table_schema = 'public' ORDER BY table_name, ordinal_position`;
  const edges = (await sql`SELECT conrelid::regclass::text AS "from", confrelid::regclass::text AS "to" FROM pg_constraint
    WHERE contype = 'f' AND connamespace = 'public'::regnamespace`).map(r => ({ from: String(r.from), to: String(r.to) }));
  for (const e of edges) {
    if (tables.includes(e.from) && EXCLUDED_TABLES.has(e.to)) throw new Error(`${e.from} references machine-local table ${e.to}`);
  }
  const selfKeys = await sql`SELECT c.conrelid::regclass::text AS t, a.attname::text AS col FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
    WHERE c.contype = 'f' AND c.conrelid = c.confrelid AND c.connamespace = 'public'::regnamespace`;
  const foreignKeys = await sql`SELECT c.conrelid::regclass::text AS t, c.confrelid::regclass::text AS "to", a.attname::text AS col FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
    WHERE c.contype = 'f' AND c.conrelid <> c.confrelid AND cardinality(c.conkey) = 1 AND c.connamespace = 'public'::regnamespace`;
  const partial = await sql`SELECT c.relname::text AS t, pg_get_expr(i.indpred, i.indrelid) AS pred, ARRAY(SELECT a.attname::text FROM unnest(i.indkey) WITH ORDINALITY k(n, o)
      JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.n ORDER BY k.o) AS cols
    FROM pg_index i JOIN pg_class c ON c.oid = i.indrelid
    WHERE c.relnamespace = 'public'::regnamespace AND i.indisunique AND i.indexprs IS NULL AND i.indpred IS NOT NULL`;
  const incoming = new Map<string, Array<{ table: string; column: string }>>();
  const addIncoming = (target: string, from: string, column: string) => {
    if (!tables.includes(target)) return;
    const list = incoming.get(target) ?? incoming.set(target, []).get(target)!;
    if (!list.some(k => k.table === from && k.column === column)) list.push({ table: from, column });
  };
  for (const k of foreignKeys) addIncoming(String(k.to), String(k.t), String(k.col));
  for (const k of selfKeys) addIncoming(String(k.t), String(k.t), String(k.col));
  const uniques = await sql`SELECT c.relname::text AS t, ARRAY(SELECT a.attname::text FROM unnest(i.indkey) WITH ORDINALITY k(n, o)
      JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.n ORDER BY k.o) AS cols
    FROM pg_index i JOIN pg_class c ON c.oid = i.indrelid
    WHERE c.relnamespace = 'public'::regnamespace AND i.indisunique AND NOT i.indisprimary AND i.indexprs IS NULL AND i.indpred IS NULL`;
  const info = new Map<string, TableInfo>();
  for (const t of tables) {
    const own = columns.filter(r => r.t === t);
    const cols = own.map(r => String(r.c));
    if (!cols.includes("id")) throw new Error(`${t} has no id column; the store keys rows by id`);
    info.set(t, {
      name: t, columns: cols, types: own.map(r => `${r.c} ${r.type}`), idType: String(own.find(r => r.c === "id")!.type),
      hasUpdatedAt: cols.includes("updated_at"),
      uniqueKeys: uniques.filter(u => u.t === t).map(u => u.cols as string[]),
      selfKeys: selfKeys.filter(k => k.t === t).map(k => String(k.col)),
      acceptedKeys: cols.includes("status") ? partial.filter(u => u.t === t && isAcceptedPredicate(String(u.pred))).map(u => u.cols as string[]) : [],
      foreignKeys: foreignKeys.filter(k => k.t === t && tables.includes(String(k.to))).map(k => ({ column: String(k.col), table: String(k.to) })),
      incomingKeys: incoming.get(t) ?? [],
    });
  }
  return orderTables(tables, edges).map(t => info.get(t)!);
}

const schemaOf = (tables: TableInfo[]) => Object.fromEntries(tables.map(t => [t.name, [...t.types].sort()]));

export async function liveWorkerIds(sql: Sql): Promise<string[]> {
  const rows = await sql`SELECT worker_id FROM research_worker_heartbeats
    WHERE status = 'healthy' AND last_seen_at > NOW() - INTERVAL '30 seconds'`.catch(() => []);
  return rows.map(r => String(r.worker_id));
}

async function* localRows(sql: Sql, table: string): AsyncGenerator<{ id: string; line: string }> {
  for await (const batch of sql`SELECT id::text AS id, to_jsonb(t)::text AS line FROM ${sql(table)} t ORDER BY id`.cursor(CURSOR_ROWS)) {
    for (const r of batch) yield { id: String(r.id), line: String(r.line) };
  }
}

type AcceptedRow = { id: string; accepted_at?: unknown; updated_at?: unknown };

async function localIndex(sql: Sql, table: TableInfo) {
  const hashes = new Map<string, string>();
  const updatedAt = new Map<string, string | null>();
  const byUnique = table.uniqueKeys.map(cols => ({ cols, index: new Map<string, string>() }));
  const byAccepted = table.acceptedKeys.map(cols => ({ cols, index: new Map<string, AcceptedRow>() }));
  for await (const r of localRows(sql, table.name)) {
    hashes.set(r.id, rowHash(r.line));
    if (!byUnique.length && !byAccepted.length && !table.hasUpdatedAt) continue;
    const row = JSON.parse(r.line);
    if (table.hasUpdatedAt) updatedAt.set(r.id, row.updated_at ?? null);
    for (const u of byUnique) { const key = uniqueValue(row, u.cols); if (key) u.index.set(key, r.id); }
    if (row.status !== "accepted") continue;
    for (const u of byAccepted) {
      const key = uniqueValue(row, u.cols);
      if (key) u.index.set(key, { id: r.id, accepted_at: row.accepted_at, updated_at: row.updated_at });
    }
  }
  return { hashes, updatedAt, byUnique, byAccepted };
}

export async function* fileLines(path: string): AsyncGenerator<string> {
  let pending: string[] = [];
  for await (const chunk of createReadStream(path, { encoding: "utf8" }) as AsyncIterable<string>) {
    let start = 0;
    for (let end = chunk.indexOf("\n"); end >= 0; start = end + 1, end = chunk.indexOf("\n", start)) {
      pending.push(chunk.slice(start, end));
      const line = pending.join("").replace(/\r$/, "");
      pending = [];
      if (line) yield line;
    }
    pending.push(chunk.slice(start));
  }
  const last = pending.join("").replace(/\r$/, "");
  if (last) yield last;
}

async function listFiles(dir: string, skipped: string[] = []): Promise<string[]> {
  const info = await lstat(dir).catch(() => null);
  if (!info) return [];
  if (!info.isDirectory()) { skipped.push(dir); return []; }
  const found: string[] = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, e.name);
    if (e.isDirectory()) found.push(...await listFiles(path, skipped));
    else if (e.isFile()) found.push(path);
    else skipped.push(path);
  }
  return found;
}

async function dropStoreLinks(storeDir: string) {
  const links: string[] = [];
  for (const name of ["tables", "files", "tombstones"]) await listFiles(join(storeDir, name), links);
  for (const link of [...links, join(storeDir, "manifest.json"), join(storeDir, ".gitattributes")]) await rm(link, { recursive: true, force: true });
}

export function shardWriter(dir: string, maxFileBytes = MAX_FILE_BYTES) {
  const written = new Map<string, number>();
  let shard = "";
  let lines: string[] = [];
  let bytes = 0;
  const flush = async () => {
    if (!lines.length) return;
    await mkdir(dir, { recursive: true });
    await appendFile(join(dir, `${shard}.jsonl`), lines.join("\n") + "\n");
    written.set(shard, bytes);
    lines = [];
  };
  return {
    async add(row: { id: string; line: string }) {
      const next = shardOf(row.id);
      if (next !== shard) { await flush(); shard = next; bytes = written.get(shard) ?? 0; }
      lines.push(row.line);
      bytes += Buffer.byteLength(row.line) + 1;
      if (bytes > maxFileBytes) {
        throw new Error(`Refusing to export: shard ${join(dir, shard)}.jsonl would pass ${megabytes(maxFileBytes)}, and GitHub rejects files over 100 MB. Shard this table more finely (shardOf) before syncing.`);
      }
    },
    close: flush,
  };
}

async function sameFile(a: string, b: string): Promise<boolean> {
  try {
    const [sa, sb] = await Promise.all([stat(a), stat(b)]);
    if (sa.size !== sb.size) return false;
    const [ba, bb] = await Promise.all([readFile(a), readFile(b)]);
    return ba.equals(bb);
  } catch { return false; }
}

/** The same content, whichever way each side is compressed. */
async function sameContent(a: string, b: string): Promise<boolean> {
  if (plainPath(a) === a && plainPath(b) === b) return sameFile(a, b);
  try {
    const [ba, bb] = await Promise.all([readPhysicalFile(a), readPhysicalFile(b)]);
    return ba.equals(bb);
  } catch { return false; }
}

/** The regular file (never a symlink) the store holds for a storage path, in whichever form it was pushed. */
async function storeCopy(path: string): Promise<string | null> {
  const found = await storedFileLocation(path);
  return found && (await lstat(found)).isFile() ? found : null;
}

const posix = (path: string) => path.split(sep).join("/");

/** The folders whose files may be stored compressed. Elsewhere a .gz is just a file of that name. */
const COMPRESSED_DIRS = new Set(["sources", "parses"]);

export async function readTombstones(storeDir: string): Promise<Tombstones> {
  const dir = join(resolve(storeDir), "tombstones");
  const out: Tombstones = {};
  for (const file of await listFiles(dir)) {
    const name = relative(dir, file);
    if (name.includes(sep) || !name.endsWith(".txt")) continue;
    const table: Record<string, string> = out[name.slice(0, -4)] = {};
    for await (const line of fileLines(file)) {
      const [id, hash] = line.split(" ");
      if (id && hash) table[id] = hash;
    }
  }
  return out;
}

export async function writeTombstones(storeDir: string, tombstones: Tombstones) {
  const dir = join(resolve(storeDir), "tombstones");
  await rm(dir, { recursive: true, force: true });
  let count = 0;
  for (const [table, ids] of Object.entries(tombstones)) {
    const lines = Object.keys(ids).sort().map(id => `${id} ${ids[id]}`);
    if (!lines.length) continue;
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, `${table}.txt`), lines.join("\n") + "\n");
    count += lines.length;
  }
  return count;
}

export async function exportStore(sql: Sql, options: { storeDir: string; projectRoot: string; base?: StoreBase; maxFileBytes?: number }): Promise<ExportResult> {
  const storeDir = resolve(options.storeDir);
  const tables = await describeTables(sql);
  await dropStoreLinks(storeDir);
  const previousTombstones = await readTombstones(storeDir);
  const tombstones: Tombstones = {};
  const base: StoreBase = {};
  const referenced = new Set<string>();
  let rows = 0;
  await mkdir(join(storeDir, "tables"), { recursive: true });
  for (const table of tables) {
    const hashes: Record<string, string> = base[table.name] = {};
    const dir = join(storeDir, "tables", table.name);
    await rm(dir, { recursive: true, force: true });
    const shards = shardWriter(dir, options.maxFileBytes);
    for await (const row of localRows(sql, table.name)) {
      hashes[row.id] = rowHash(row.line);
      for (const m of row.line.matchAll(STORAGE_PATH)) referenced.add(m[1]);
      await shards.add(row);
      rows += 1;
    }
    await shards.close();
    tombstones[table.name] = nextTombstones({ previous: previousTombstones[table.name], base: options.base?.[table.name], local: hashes });
  }
  const tombstoneCount = await writeTombstones(storeDir, tombstones);
  const names = new Set(tables.map(t => t.name));
  for (const entry of await readdir(join(storeDir, "tables"))) if (!names.has(entry)) await rm(join(storeDir, "tables", entry), { recursive: true, force: true });

  const mirrored = await mirrorFiles(referenced, options);

  await writeFile(join(storeDir, ".gitattributes"), "* -text\n");
  const manifest = { format: STORE_FORMAT, excludedTables: [...EXCLUDED_TABLES], schema: schemaOf(tables) };
  await writeFile(join(storeDir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  return { tables: tables.length, rows, files: mirrored.files, tombstones: tombstoneCount, skippedFiles: mirrored.skipped, base };
}

export async function mirrorFiles(referenced: Iterable<string>, options: { storeDir: string; projectRoot: string; maxFileBytes?: number }) {
  const filesDir = join(resolve(options.storeDir), "files");
  const storageDir = resolve(options.projectRoot, "storage");
  const maxFileBytes = options.maxFileBytes ?? MAX_FILE_BYTES;
  const wanted = new Set<string>();
  const skipped = new Map<string, string>();
  const links: string[] = [];
  const roots = new Map<string, Promise<string | null>>();
  for (const ref of referenced) {
    let source = resolve(options.projectRoot, ref);
    if (!source.startsWith(storageDir + sep)) continue;
    const [first, ...rest] = relative(storageDir, source).split(sep);
    if (!rest.length) { skipped.set(ref, "not inside a storage/ folder"); continue; }
    if (!roots.has(first)) roots.set(first, realpath(join(storageDir, first)).catch(() => null));
    const root = await roots.get(first);
    // Named by a row but not on this machine (a failed copy): what the store has may be the only one, so it stays.
    const keepPushed = async () => {
      const kept = await storeCopy(join(filesDir, posix(relative(options.projectRoot, source))));
      if (kept) wanted.add(posix(relative(filesDir, kept)));
    };
    if (!root) { await keepPushed(); continue; }
    let info;
    try { source = await storedFileLocation(source) ?? source; info = await stat(source); } catch { await keepPushed(); continue; }
    for (const file of info.isDirectory() ? await listFiles(source, links) : [source]) {
      const rel = posix(relative(options.projectRoot, file));
      const real = await realpath(file).catch(() => null);
      if (!real?.startsWith(root + sep)) { skipped.set(rel, `resolves outside storage/${first}`); continue; }
      if ((await stat(real)).size > maxFileBytes) { skipped.set(rel, `over ${megabytes(maxFileBytes)}, GitHub's limit`); continue; }
      // Machines compress at different times. A compressed copy already in the store stays, so the form doesn't flip on every sync.
      const pushed = COMPRESSED_DIRS.has(first) ? await storeCopy(join(filesDir, plainPath(rel))) : null;
      if (pushed && pushed !== plainPath(pushed) && await sameContent(real, pushed)) { wanted.add(posix(relative(filesDir, pushed))); continue; }
      wanted.add(rel);
      const target = join(filesDir, rel);
      if (await sameFile(real, target)) continue;
      await mkdir(dirname(target), { recursive: true });
      await copyFile(real, target);
    }
  }
  for (const link of links) skipped.set(posix(relative(options.projectRoot, link)), "symlink or special file");
  for (const file of await listFiles(filesDir)) if (!wanted.has(posix(relative(filesDir, file)))) await rm(file);
  return { files: wanted.size, skipped: [...skipped].map(([path, reason]) => ({ path, reason })) };
}

export async function importFiles(options: { storeDir: string; projectRoot: string }) {
  const filesDir = join(resolve(options.storeDir), "files");
  const storageDir = resolve(options.projectRoot, "storage");
  const result = { copied: 0, conflicts: [] as string[], skipped: [] as SkippedFile[] };
  const links: string[] = [];
  for (const file of await listFiles(filesDir, links)) {
    const rel = posix(relative(filesDir, file));
    const [top, first, ...rest] = rel.split("/");
    if (top !== "storage" || !rest.length) { result.skipped.push({ path: rel, reason: "outside storage/" }); continue; }
    const target = resolve(options.projectRoot, rel);
    try {
      const here = COMPRESSED_DIRS.has(first) ? await storedFileLocation(plainPath(target)) ?? target : target;
      await stat(here);
      if (!await sameContent(file, here)) result.conflicts.push(rel);
      continue;
    } catch { /* missing here: copy it */ }
    try {
      await mkdir(dirname(target), { recursive: true });
      const [root, dir] = await Promise.all([realpath(join(storageDir, first)), realpath(dirname(target))]);
      if (dir !== root && !dir.startsWith(root + sep)) { result.skipped.push({ path: rel, reason: `resolves outside storage/${first}` }); continue; }
      await copyFile(file, target, constants.COPYFILE_EXCL);
      result.copied += 1;
    } catch (error) {
      result.skipped.push({ path: rel, reason: error instanceof Error ? error.message : String(error) });
    }
  }
  for (const link of links) result.skipped.push({ path: posix(relative(filesDir, link)), reason: "symlink or special file" });
  return result;
}

export async function storeShards(storeDir: string) {
  const tablesDir = join(resolve(storeDir), "tables");
  const links: string[] = [];
  const shardFiles = new Map<string, string[]>();
  for (const file of (await listFiles(tablesDir, links)).sort()) {
    const [table, name, ...deeper] = relative(tablesDir, file).split(sep);
    if (name?.endsWith(".jsonl") && !deeper.length) (shardFiles.get(table) ?? shardFiles.set(table, []).get(table)!).push(file);
  }
  const skipped: SkippedFile[] = links.map(link => ({ path: posix(relative(resolve(storeDir), link)), reason: "symlink or special file" }));
  return { shardFiles, skipped };
}

export function parentFirst(keys: string[], exists: (id: string) => boolean) {
  const added = new Set<string>();
  let waiting: Array<{ id: string; line: string; parents: string[] }> = [];
  const take = (id: string, line: string) => { if (keys.length) added.add(id); return line; };
  return {
    add(row: Record<string, unknown>, line: string): string[] {
      const id = String(row.id);
      const parents = keys.map(k => row[k]).filter((p): p is string => typeof p === "string" && p !== id && !exists(p) && !added.has(p));
      if (parents.length) { waiting.push({ id, line, parents }); return []; }
      return [take(id, line)];
    },
    rest(): { ordered: string[]; leftover: string[] } {
      const ordered: string[] = [];
      for (let progress = true; progress;) {
        progress = false;
        waiting = waiting.filter(w => {
          if (!w.parents.every(p => added.has(p))) return true;
          ordered.push(take(w.id, w.line));
          progress = true;
          return false;
        });
      }
      return { ordered, leftover: waiting.map(w => w.line) };
    },
  };
}

function uniqueValue(row: Record<string, unknown>, cols: string[]): string | null {
  const values = cols.map(c => row[c]);
  return values.some(v => v === null || v === undefined) ? null : JSON.stringify(values);
}

const DELETE_BATCH = 5000;

async function referencedParents(tx: postgres.TransactionSql, table: TableInfo, ids: string[]): Promise<Set<string>> {
  const blocked = new Set<string>();
  if (!ids.length || !table.incomingKeys.length) return blocked;
  const hasSelf = table.incomingKeys.some(k => k.table === table.name);
  let candidates = ids;
  for (;;) {
    const list = JSON.stringify(candidates);
    const found = new Set<string>();
    for (const ref of table.incomingKeys) {
      const rows = ref.table === table.name
        ? await tx.unsafe(`SELECT DISTINCT "${ref.column}"::text AS id FROM "${ref.table}"
            WHERE "${ref.column}"::text IN (SELECT jsonb_array_elements_text($1::text::jsonb))
              AND NOT (id::text IN (SELECT jsonb_array_elements_text($1::text::jsonb)))`, [list])
        : await tx.unsafe(`SELECT DISTINCT "${ref.column}"::text AS id FROM "${ref.table}"
            WHERE "${ref.column}"::text IN (SELECT jsonb_array_elements_text($1::text::jsonb))`, [list]);
      for (const row of rows) found.add(String(row.id));
    }
    if (!found.size) break;
    for (const id of found) blocked.add(id);
    candidates = candidates.filter(id => !found.has(id));
    if (!candidates.length || !hasSelf) break;
  }
  return blocked;
}

async function applyTombstones(tx: postgres.TransactionSql, tables: TableInfo[], tombstones: Tombstones, base: StoreBase, result: ImportResult) {
  const deleted = new Map<string, Set<string>>();
  for (const table of [...tables].reverse()) {
    const tombs = tombstones[table.name] ?? {};
    const ids = Object.keys(tombs);
    const gone = new Set<string>();
    deleted.set(table.name, gone);
    const match = `id IN (SELECT jsonb_array_elements_text($1::text::jsonb)::"${table.idType}")`;
    const remove = (q: postgres.TransactionSql, list: string[]) => q.unsafe(`DELETE FROM "${table.name}" WHERE ${match}`, [JSON.stringify(list)]);
    for (let at = 0; at < ids.length; at += DELETE_BATCH) {
      const chunk = ids.slice(at, at + DELETE_BATCH);
      const rows = await tx.unsafe(`SELECT id::text AS id, to_jsonb(t)::text AS line FROM "${table.name}" t WHERE ${match}`, [JSON.stringify(chunk)]);
      const doomed: string[] = [];
      for (const r of rows) {
        const id = String(r.id);
        const decision = decideTombstone({ local: rowHash(String(r.line)), tomb: tombs[id], base: base[table.name]?.[id] });
        if (decision === "delete") doomed.push(id);
        else result.conflicts.push({ table: table.name, id, kept: "local", reason: "deleted on the other machine, changed here" });
      }
      if (!doomed.length) continue;
      const blocked = await referencedParents(tx, table, doomed);
      for (const id of blocked) {
        result.conflicts.push({ table: table.name, id, kept: "local", reason: "deleted on the other machine, still referenced here" });
      }
      const removable = doomed.filter(id => !blocked.has(id));
      if (!removable.length) continue;
      try {
        await tx.savepoint(sp => remove(sp, removable));
        for (const id of removable) gone.add(id);
      } catch {
        for (const id of removable) {
          try {
            await tx.savepoint(sp => remove(sp, [id]));
            gone.add(id);
          } catch {
            result.conflicts.push({ table: table.name, id, kept: "local", reason: "deleted on the other machine, still referenced here" });
          }
        }
      }
    }
    result.deleted += gone.size;
  }
  return deleted;
}

export async function importStore(sql: Sql, options: { storeDir: string; projectRoot: string; base: StoreBase }): Promise<ImportResult> {
  const storeDir = resolve(options.storeDir);
  const manifest = JSON.parse(await readFile(join(storeDir, "manifest.json"), "utf8"));
  if (manifest.format !== STORE_FORMAT) throw new Error(`Store format ${manifest.format} is not supported (expected ${STORE_FORMAT})`);
  const tables = await describeTables(sql);
  const local = schemaOf(tables);
  const differing = [...new Set([...Object.keys(local), ...Object.keys(manifest.schema)])]
    .filter(t => JSON.stringify(local[t]) !== JSON.stringify(manifest.schema[t]) && !(ADDED_TABLES.has(t) && !manifest.schema[t]));
  if (differing.length) {
    throw new Error(`Schema mismatch in ${differing.join(", ")}. Bring both machines to the same code and run npm run db:migrate first.`);
  }
  const result: ImportResult = { inserted: 0, updated: 0, remapped: 0, deleted: 0, conflicts: [], filesCopied: 0, fileConflicts: [], skippedFiles: [] };
  const tombstones = await readTombstones(storeDir);
  const remap = new Map<string, string>();

  const { shardFiles, skipped } = await storeShards(storeDir);
  result.skippedFiles.push(...skipped);

  await sql.begin(async tx => {
    const deletedHere = await applyTombstones(tx, tables, tombstones, options.base, result);
    for (const table of tables) {
      const gone = deletedHere.get(table.name) ?? new Set<string>();
      deletedHere.set(table.name, gone);
      const files = shardFiles.get(table.name);
      if (!files) continue;
      const pairs = [...remap];
      const rewrite = (line: string) => {
        for (const [from, to] of pairs) if (line.includes(from)) line = line.split(from).join(to);
        return line;
      };
      const here = await localIndex(tx as unknown as Sql, table);
      const base = options.base[table.name] || {};
      const assignments = table.columns.filter(c => c !== "id").map(c => `"${c}" = EXCLUDED."${c}"`).join(", ");
      const restore: Array<{ demote: string; promote: string }> = [];
      let accepted: string[] = [];
      let acceptedBytes = 0;
      const flush = async () => {
        if (!accepted.length) return;
        await tx.unsafe(`INSERT INTO "${table.name}" SELECT * FROM json_populate_recordset(NULL::"${table.name}", $1::text::json)
          ON CONFLICT (id) DO ${assignments ? `UPDATE SET ${assignments}` : "NOTHING"}`, [`[${accepted.join(",")}]`]);
        accepted = [];
        acceptedBytes = 0;
      };
      const accept = async (lines: string[], batched = true) => {
        for (const line of lines) {
          accepted.push(line);
          acceptedBytes += line.length;
          if (batched && (accepted.length >= BATCH_ROWS || acceptedBytes >= BATCH_BYTES)) await flush();
        }
      };
      const order = parentFirst(table.selfKeys, id => here.hashes.has(id));
      for (const file of files) for await (const raw of fileLines(file)) {
        const line = rewrite(raw);
        const row = JSON.parse(line);
        const id = String(row.id);
        const local = here.hashes.get(id);
        if (local === undefined) {
          const match = here.byUnique.map(u => { const key = uniqueValue(row, u.cols); return key ? u.index.get(key) : undefined; }).find(Boolean);
          if (match) { remap.set(id, match); result.remapped += 1; continue; }
        }
        const { decision, conflict } = decideRow({ line, local, base: base[id],
          storeUpdatedAt: row.updated_at ?? null, localUpdatedAt: here.updatedAt.get(id) ?? null });
        if (conflict) result.conflicts.push({ table: table.name, id, kept: conflict });
        if (decision === "keep" && local === undefined) gone.add(id);
        if (decision !== "insert" && decision !== "update") continue;
        const parent = table.foreignKeys.find(k => typeof row[k.column] === "string" && deletedHere.get(k.table)?.has(row[k.column]));
        if (parent) {
          gone.add(id);
          result.conflicts.push({ table: table.name, id, kept: "local", reason: `points at ${parent.table} ${row[parent.column]}, deleted here` });
          continue;
        }
        if (row.status === "accepted") {
          for (const u of here.byAccepted) {
            const key = uniqueValue(row, u.cols);
            const current = key ? u.index.get(key) : undefined;
            if (!key || !current || current.id === id) continue;
            const winner = acceptedWinner(row, current);
            await tx.unsafe(`UPDATE "${table.name}" SET status = 'superseded'${winner === "store" && table.hasUpdatedAt ? ", updated_at = NOW()" : ""} WHERE id = $1`, [current.id]);
            if (winner === "local") restore.push({ demote: id, promote: current.id });
            else u.index.set(key, { id, accepted_at: row.accepted_at, updated_at: row.updated_at });
            result.conflicts.push({ table: table.name, id, kept: winner, reason: "both machines accepted a row for the same key" });
          }
        }
        if (decision === "insert") result.inserted += 1;
        if (decision === "update") result.updated += 1;
        await accept(order.add(row, line));
      }
      const { ordered, leftover } = order.rest();
      await accept(ordered);
      await accept(leftover, false);
      await flush();
      for (const r of restore) {
        await tx.unsafe(`UPDATE "${table.name}" SET status = 'superseded'${table.hasUpdatedAt ? ", updated_at = NOW()" : ""} WHERE id = $1`, [r.demote]);
        await tx.unsafe(`UPDATE "${table.name}" SET status = 'accepted' WHERE id = $1`, [r.promote]);
      }
    }
  });

  const files = await importFiles(options);
  result.filesCopied = files.copied;
  result.fileConflicts = files.conflicts;
  result.skippedFiles.push(...files.skipped);
  return result;
}

export async function readBase(path: string): Promise<StoreBase> {
  try { return JSON.parse(await readFile(path, "utf8")); } catch { return {}; }
}

export async function writeBase(path: string, base: StoreBase) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(base));
}

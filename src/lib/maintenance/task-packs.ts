import type postgres from "postgres";
import { createHash } from "node:crypto";
import { promisify } from "node:util";
import { brotliCompress, brotliDecompress, constants } from "node:zlib";
import { FOCUSED_READS, FULL_READS } from "../research/sources/claim-reuse";

/**
 * A task's `input_json` holds the packet sent to the model. The packets of one run repeat the same claims and artifacts, but
 * Postgres compresses each row on its own. Packing moves the inputs of a finished run into one brotli payload in
 * `task_input_packs` and leaves a stub in each row; unpacking puts every value back.
 */
type Sql = postgres.Sql | postgres.TransactionSql;

const PACKED = "$packed";
const MIN_INPUT_BYTES = 1024;
const MAX_KEPT_VALUE = 200;
/** One payload never decompresses to more than this; a larger run gets several. */
export const MAX_PACK_BYTES = 128 * 1024 * 1024;
/** Claim reuse queries these tasks' packets in SQL, across runs, so they stay as they are. */
const QUERIED_TASK_TYPES = [...FULL_READS, ...FOCUSED_READS];

const brotli = promisify(brotliCompress), unbrotli = promisify(brotliDecompress);
const sha256 = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");

export interface PackCandidate { runId: string; tasks: number; storedBytes: number }
export interface PackResult { runs: number; tasks: number; before: number; after: number; failed: Array<{ runId: string; error: string }> }

const eligible = (sql: Sql, minAgeMs: number) => sql`rr.status IN ('completed', 'cancelled') AND rt.status NOT IN ('pending', 'running')
  AND rt.updated_at < NOW() - ${minAgeMs / 1000} * INTERVAL '1 second' AND rt.task_type <> ALL(${QUERIED_TASK_TYPES}::text[])
  AND jsonb_typeof(rt.input_json) = 'object' AND NOT rt.input_json ? ${PACKED} AND pg_column_size(rt.input_json) >= ${MIN_INPUT_BYTES}`;

export async function planTaskPacks(sql: postgres.Sql, options: { minAgeMs: number }): Promise<PackCandidate[]> {
  const rows = await sql`SELECT rt.research_run_id, count(*)::int AS tasks, sum(pg_column_size(rt.input_json))::float8 AS stored_bytes
    FROM research_tasks rt JOIN research_runs rr ON rr.id = rt.research_run_id WHERE ${eligible(sql, options.minAgeMs)}
    GROUP BY rt.research_run_id ORDER BY stored_bytes DESC`;
  return rows.map((row) => ({ runId: String(row.research_run_id), tasks: row.tasks, storedBytes: row.stored_bytes }));
}

/** jsonb text has no raw line breaks, so one line per task is unambiguous. */
const encodeTasks = (tasks: Array<{ id: string; text: string }>) => Buffer.from(tasks.map((task) => `${task.id} ${task.text}\n`).join(""), "utf8");

async function decodePack(payload: Buffer, sha: string): Promise<Map<string, string>> {
  const raw = await unbrotli(payload, { maxOutputLength: MAX_PACK_BYTES });
  if (sha256(raw) !== sha) throw new Error("Task input pack does not match its hash");
  return new Map(raw.toString("utf8").split("\n").filter(Boolean).map((line) => [line.slice(0, 36), line.slice(37)]));
}

/** Short top-level values (provider, model, versions, prompt hash) stay readable in SQL; the pack holds the whole input. */
function stub(text: string, packId: string) {
  const kept = Object.entries(JSON.parse(text) as Record<string, unknown>)
    .filter(([, value]) => value === null || typeof value !== "object" && String(value).length <= MAX_KEPT_VALUE);
  return { ...Object.fromEntries(kept), [PACKED]: { pack_id: packId, sha256: sha256(text), bytes: Buffer.byteLength(text) } };
}

async function packRun(sql: postgres.Sql, runId: string, minAgeMs: number) {
  return sql.begin(async (tx) => {
    const rows = await tx`SELECT rt.id::text AS id, rt.input_json::text AS text, pg_column_size(rt.input_json) AS stored
      FROM research_tasks rt JOIN research_runs rr ON rr.id = rt.research_run_id
      WHERE rt.research_run_id = ${runId} AND ${eligible(tx, minAgeMs)} ORDER BY rt.created_at, rt.id FOR UPDATE OF rt`;
    const groups: Array<Array<{ id: string; text: string }>> = [];
    let room = 0;
    for (const row of rows) {
      const size = Buffer.byteLength(row.text) + 64;
      if (size > MAX_PACK_BYTES) continue;
      if (!groups.length || size > room) { groups.push([]); room = MAX_PACK_BYTES; }
      groups.at(-1)!.push({ id: row.id, text: row.text });
      room -= size;
    }
    let after = 0, tasks = 0;
    for (const group of groups) {
      const raw = encodeTasks(group), sha = sha256(raw);
      // The id comes from the content, so two machines that pack the same run write the same row.
      const packId = sha.slice(0, 32).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
      const payload = await brotli(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 9, [constants.BROTLI_PARAM_LGWIN]: constants.BROTLI_MAX_WINDOW_BITS,
        [constants.BROTLI_PARAM_SIZE_HINT]: raw.length } });
      await tx`INSERT INTO task_input_packs (id, research_run_id, sha256, raw_bytes, task_count, payload)
        VALUES (${packId}, ${runId}, ${sha}, ${raw.length}, ${group.length}, ${payload}) ON CONFLICT (id) DO NOTHING`;
      const [saved] = await tx`SELECT payload FROM task_input_packs WHERE id = ${packId}`;
      const readBack = await decodePack(saved.payload, sha);
      for (const task of group) {
        const text = readBack.get(task.id);
        // Compared as jsonb against the row, in the statement that replaces it: any difference rolls the run back.
        const updated = await tx`UPDATE research_tasks SET input_json = ${tx.json(stub(task.text, packId) as any)}
          WHERE id = ${task.id} AND input_json = ${text ?? null}::text::jsonb RETURNING pg_column_size(input_json) AS stored`;
        if (updated.length !== 1) throw new Error(`Task ${task.id} did not read back unchanged`);
        after += updated[0].stored;
      }
      after += saved.payload.length;
      tasks += group.length;
    }
    return { tasks, before: rows.reduce((sum, row) => sum + row.stored, 0), after };
  });
}

/** One transaction per run; a run that fails its check is left exactly as it was. */
export async function applyTaskPacks(sql: postgres.Sql, plan: PackCandidate[], options: { minAgeMs: number }): Promise<PackResult> {
  const out: PackResult = { runs: 0, tasks: 0, before: 0, after: 0, failed: [] };
  for (const { runId } of plan) {
    try {
      const run = await packRun(sql, runId, options.minAgeMs);
      if (!run.tasks) continue;
      out.runs += 1; out.tasks += run.tasks; out.before += run.before; out.after += run.after;
    } catch (error) { out.failed.push({ runId, error: error instanceof Error ? error.message : String(error) }); }
  }
  return out;
}

const packedIn = (input: any): { pack_id: string; sha256: string } | null => input && typeof input === "object" && input[PACKED]?.pack_id ? input[PACKED] : null;

async function packedText(sql: Sql, id: string, packed: { pack_id: string; sha256: string }, cache: Map<string, Map<string, string>>) {
  let pack = cache.get(packed.pack_id);
  if (!pack) {
    const [row] = await sql`SELECT payload, sha256 FROM task_input_packs WHERE id = ${packed.pack_id}`;
    if (!row) throw new Error(`Task ${id} names a missing input pack ${packed.pack_id}`);
    cache.clear();
    cache.set(packed.pack_id, pack = await decodePack(row.payload, row.sha256));
  }
  const text = pack.get(id);
  if (text === undefined || sha256(text) !== packed.sha256) throw new Error(`The packed input of task ${id} is missing or damaged`);
  return text;
}

/** The rows with every packed `input_json` replaced by the original value. */
export async function withTaskInputs<T extends { id: string; input_json: unknown }>(sql: Sql, tasks: readonly T[]): Promise<T[]> {
  const cache = new Map<string, Map<string, string>>(), out: T[] = [];
  for (const task of tasks) {
    const packed = packedIn(task.input_json);
    out.push(packed ? { ...task, input_json: JSON.parse(await packedText(sql, String(task.id), packed, cache)) } : task);
  }
  return out;
}

/** Undoes packing: every value goes back into its row, then the emptied packs are removed. */
export async function unpackTasks(sql: postgres.Sql): Promise<number> {
  const runs = await sql`SELECT DISTINCT research_run_id AS id FROM research_tasks WHERE input_json ? ${PACKED}`;
  let restored = 0;
  for (const run of runs) {
    restored += await sql.begin(async (tx) => {
      const rows = await tx`SELECT id::text AS id, input_json FROM research_tasks WHERE research_run_id = ${run.id} AND input_json ? ${PACKED}
        ORDER BY input_json->${PACKED}->>'pack_id' FOR UPDATE`;
      const cache = new Map<string, Map<string, string>>();
      for (const row of rows) {
        const text = await packedText(tx, row.id, packedIn(row.input_json)!, cache);
        await tx`UPDATE research_tasks SET input_json = ${text}::text::jsonb WHERE id = ${row.id}`;
      }
      await tx`DELETE FROM task_input_packs p WHERE research_run_id = ${run.id}
        AND NOT EXISTS (SELECT 1 FROM research_tasks t WHERE t.input_json->${PACKED}->>'pack_id' = p.id::text)`;
      return rows.length;
    });
  }
  return restored;
}

/** Tables whose dead space is worth returning to the disk. */
export const VACUUM_TABLES = ["research_tasks", "document_chunks"] as const;

export async function vacuumTables(sql: postgres.Sql) {
  const sizes: Array<{ table: string; before: number; after: number }> = [];
  for (const table of VACUUM_TABLES) {
    const size = async () => Number((await sql`SELECT pg_total_relation_size(${table}::regclass) AS n`)[0].n);
    const before = await size();
    await sql`VACUUM (FULL, ANALYZE) ${sql(table)}`;
    sizes.push({ table, before, after: await size() });
  }
  return sizes;
}

// Downloaded filings kept in the database (table filing_files), so each is downloaded once and again only when a newer filing exists.
import { gunzipSync, gzipSync } from "node:zlib";
import type postgres from "postgres";

type Sql = ReturnType<typeof postgres>;
type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;
type StoredFile = { version: string; body: Buffer; retrievedAt: string };
export type FileStore = {
  get: (key: string) => Promise<StoredFile | null>;
  put: (key: string, version: string, body: Uint8Array) => Promise<void>;
};

const MAX_BYTES = 256 * 1024 * 1024;

export function sqlFileStore(sql: Sql): FileStore {
  return {
    async get(key) {
      const [row] = await sql`SELECT version, body, retrieved_at FROM filing_files WHERE key = ${key}`;
      return row ? { version: String(row.version), body: gunzipSync(row.body, { maxOutputLength: MAX_BYTES }), retrievedAt: new Date(row.retrieved_at).toISOString() } : null;
    },
    async put(key, version, body) {
      await sql`INSERT INTO filing_files (key, version, body) VALUES (${key}, ${version}, ${gzipSync(body)})
        ON CONFLICT (key) DO UPDATE SET version = EXCLUDED.version, body = EXCLUDED.body, retrieved_at = NOW()`;
    },
  };
}

const quiet = (error: unknown) => { console.warn(`Stored filing unavailable: ${error instanceof Error ? error.message : String(error)}`); return null; };

/** A file that never changes once filed, such as one filing's XBRL. It is kept only when `check` doesn't throw. */
export async function keptFile(store: FileStore | null, key: string, download: () => Promise<Uint8Array>, check: (body: Uint8Array) => void): Promise<Uint8Array> {
  const held = await store?.get(key).catch(quiet);
  if (held) return held.body;
  const body = await download();
  check(body);
  await store?.put(key, "final", body).catch(quiet);
  return body;
}

const REPORT = /^(10-K|10-Q|20-F|40-F|6-K|10-KT|10-QT)(\/A)?$/;

/** The newest report in SEC's list of a company's filings. */
export function newestReport(submissions: unknown): { accession: string; filed: string } | null {
  const recent = (submissions as { filings?: { recent?: Record<string, unknown[]> } } | null)?.filings?.recent;
  const at = (recent?.form ?? []).findIndex((form) => REPORT.test(String(form)));
  const accession = at < 0 ? "" : String(recent?.accessionNumber?.[at] ?? "");
  return accession ? { accession, filed: String(recent?.filingDate?.[at] ?? "").slice(0, 10) } : null;
}

const parsed = (body: Buffer) => JSON.parse(body.toString("utf8"));
const RECHECK_MS = 6 * 3_600_000, SETTLE_DAYS = 7;

/**
 * SEC companyfacts for one company. The stored copy is used while SEC lists no newer report, and whenever SEC can't be reached.
 * SEC adds a report's facts some time after listing it, so a copy without them is checked again for a week.
 */
export async function companyFactsJson(input: {
  cik: string; submissions: unknown; userAgent: string; fetchImpl: FetchLike; store: FileStore | null; now?: Date;
}): Promise<any> {
  const url = `https://data.sec.gov/api/xbrl/companyfacts/CIK${input.cik}.json`, key = `sec:companyfacts:${input.cik}`;
  const newest = newestReport(input.submissions), now = (input.now ?? new Date()).getTime();
  const held = await input.store?.get(key).catch(quiet) ?? null;
  if (held && newest && held.version === newest.accession) {
    const complete = held.body.includes(newest.accession);
    const settled = now - Date.parse(newest.filed) > SETTLE_DAYS * 86_400_000 && Date.parse(held.retrievedAt) - Date.parse(newest.filed) > SETTLE_DAYS * 86_400_000;
    if (complete || settled || now - Date.parse(held.retrievedAt) < RECHECK_MS) return parsed(held.body);
  }
  let response: Response;
  try {
    response = await input.fetchImpl(url, { headers: { "User-Agent": input.userAgent } });
    if (!response.ok) throw Object.assign(new Error(`SEC companyfacts failed: ${response.status}`), { status: response.status });
    const body = Buffer.from(await response.arrayBuffer()), facts = parsed(body);
    if (newest) await input.store?.put(key, newest.accession, body).catch(quiet);
    return facts;
  } catch (error) {
    if (held) return parsed(held.body);
    throw error;
  }
}

/** The same for callers that don't hold SEC's list of filings: it is asked for only to date the stored copy. */
export async function currentCompanyFacts(input: { cik: string; userAgent: string; fetchImpl: FetchLike; store: FileStore | null }): Promise<any> {
  const submissions = input.store
    ? await input.fetchImpl(`https://data.sec.gov/submissions/CIK${input.cik}.json`, { headers: { "User-Agent": input.userAgent } }).then((r) => (r.ok ? r.json() : null)).catch(() => null)
    : null;
  return companyFactsJson({ ...input, submissions });
}

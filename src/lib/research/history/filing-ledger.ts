// The ledger of filings already read (table filing_ledger): which ones, and the figures taken from each. A source is asked
// what it lists, and only filings missing here are downloaded. The files are not kept.
import type postgres from "postgres";

type Sql = ReturnType<typeof postgres>;
type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

/** Raise when a reader takes different figures from a filing, so filings are read again. */
export const LEDGER_VERSION = 1;

export type LedgerEntry = { key: string; form: string | null; filed: string | null; values: unknown; checkedAt: string };
export type NewEntry = Omit<LedgerEntry, "checkedAt">;
export type FilingLedger = {
  list: (source: string, entityId: string) => Promise<LedgerEntry[]>;
  /** All entries or none. An entry whose figures are already held keeps them unless it is given new ones. */
  add: (source: string, entityId: string, entries: NewEntry[]) => Promise<void>;
};

export function sqlLedger(sql: Sql): FilingLedger {
  return {
    async list(source, entityId) {
      const rows = await sql`SELECT filing_key, form, filed::text, values_json, checked_at FROM filing_ledger
        WHERE source = ${source} AND entity_id = ${entityId} AND reader_version = ${LEDGER_VERSION} ORDER BY filed, filing_key`;
      return rows.map((r) => ({ key: String(r.filing_key), form: r.form, filed: r.filed, values: r.values_json, checkedAt: new Date(r.checked_at).toISOString() }));
    },
    async add(source, entityId, entries) {
      await sql.begin(async (tx) => {
        for (const e of entries) {
          await tx`INSERT INTO filing_ledger (source, entity_id, filing_key, form, filed, values_json, reader_version)
            VALUES (${source}, ${entityId}, ${e.key}, ${e.form}, ${e.filed}::text::date, ${e.values === null ? null : tx.json(e.values as never)}, ${LEDGER_VERSION})
            ON CONFLICT (source, entity_id, filing_key) DO UPDATE SET form = EXCLUDED.form, filed = EXCLUDED.filed, checked_at = NOW(), reader_version = EXCLUDED.reader_version,
              values_json = CASE WHEN filing_ledger.reader_version = EXCLUDED.reader_version THEN COALESCE(EXCLUDED.values_json, filing_ledger.values_json) ELSE EXCLUDED.values_json END`;
        }
      });
    },
  };
}

const quiet = (error: unknown) => { console.warn(`The filing ledger is unavailable: ${error instanceof Error ? error.message : String(error)}`); return null; };

/** The figures of one filing: from the ledger, or read now and added to it. */
export async function readOnce<T>(ledger: FilingLedger | null, held: LedgerEntry[], filing: { source: string; entityId: string; key: string; form?: string | null; filed?: string | null }, read: () => Promise<T>): Promise<T> {
  const known = held.find((e) => e.key === filing.key && e.values !== null);
  if (known) return known.values as T;
  const values = await read();
  await ledger?.add(filing.source, filing.entityId, [{ key: filing.key, form: filing.form ?? null, filed: filing.filed ?? null, values }]).catch(quiet);
  return values;
}

export const heldFilings = async (ledger: FilingLedger | null, source: string, entityId: string): Promise<LedgerEntry[]> =>
  (await ledger?.list(source, entityId).catch(quiet)) ?? [];

type Fact = { accn?: string; filed?: string; form?: string; start?: string; end?: string; frame?: string; val?: unknown };
type Tree = Record<string, Record<string, { units?: Record<string, Fact[]> }>>;
type FilingFacts = { entityName: string | null; facts: Tree };

/** SEC's one file per company, split into the figures each filing reported. */
export function splitByFiling(companyFacts: any): NewEntry[] {
  const filings = new Map<string, { form: string | null; filed: string | null; values: FilingFacts }>();
  for (const [taxonomy, tags] of Object.entries((companyFacts?.facts ?? {}) as Tree)) for (const [tag, entry] of Object.entries(tags)) {
    for (const [unit, rows] of Object.entries(entry.units ?? {})) for (const { accn, ...fact } of rows) {
      if (!accn) continue;
      let filing = filings.get(accn);
      if (!filing) filings.set(accn, filing = { form: fact.form ?? null, filed: fact.filed ?? null, values: { entityName: companyFacts.entityName ?? null, facts: {} } });
      const units = (((filing.values.facts[taxonomy] ??= {})[tag] ??= { units: {} }).units ??= {});
      (units[unit] ??= []).push(fact);
    }
  }
  return [...filings].map(([key, f]) => ({ key, ...f }));
}

const byKey = <T>(o: Record<string, T>) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1))) as Record<string, T>;
const order = (a: Fact, b: Fact) => (a.end ?? "").localeCompare(b.end ?? "") || (a.filed ?? "").localeCompare(b.filed ?? "") || (a.accn ?? "").localeCompare(b.accn ?? "") || (a.start ?? "").localeCompare(b.start ?? "");

/** The same shape SEC serves, built from the ledger. */
export function joinFilings(cik: string, entries: LedgerEntry[]): any {
  const facts: Tree = {};
  let entityName: string | null = null;
  for (const e of [...entries].sort((a, b) => (a.filed ?? "").localeCompare(b.filed ?? ""))) {
    if (!e.values) continue;
    const held = e.values as FilingFacts;
    entityName = held.entityName ?? entityName;
    for (const [taxonomy, tags] of Object.entries(held.facts)) for (const [tag, entry] of Object.entries(tags)) for (const [unit, rows] of Object.entries(entry.units ?? {})) {
      const units = (((facts[taxonomy] ??= {})[tag] ??= { units: {} }).units ??= {});
      (units[unit] ??= []).push(...rows.map((f) => ({ ...f, accn: e.key })));
    }
  }
  for (const taxonomy of Object.keys(facts)) {
    facts[taxonomy] = byKey(facts[taxonomy]);
    for (const entry of Object.values(facts[taxonomy])) {
      entry.units = byKey(entry.units!);
      for (const rows of Object.values(entry.units)) {
        rows.sort(order);
        // SEC marks one filing's figure as the period's own; a later filing takes the mark over.
        const marked = new Map<string, Fact>();
        for (const f of rows) if (f.frame) {
          const before = marked.get(f.frame);
          if (before && (before.filed ?? "") > (f.filed ?? "")) { delete f.frame; continue; }
          if (before) delete before.frame;
          marked.set(f.frame, f);
        }
      }
    }
  }
  return { cik: Number(cik), entityName, facts: byKey(facts) };
}

const REPORT = /^(10-K|10-Q|20-F|40-F|6-K|10-KT|10-QT)(\/A)?$/;

/** The reports in SEC's list of a company's filings. */
export function listedReports(submissions: unknown): { key: string; form: string; filed: string }[] {
  const recent = (submissions as { filings?: { recent?: Record<string, unknown[]> } } | null)?.filings?.recent;
  return (recent?.form ?? []).flatMap((form, i) => (REPORT.test(String(form)) && recent?.accessionNumber?.[i]
    ? [{ key: String(recent.accessionNumber[i]), form: String(form), filed: String(recent.filingDate?.[i] ?? "").slice(0, 10) }] : []));
}

const RECHECK_MS = 6 * 3_600_000, SETTLE_MS = 7 * 86_400_000;

/**
 * SEC's figures for one company. SEC serves them as one file, so it is downloaded only when a listed report isn't in the
 * ledger, and only the new filings' figures are added. SEC publishes a report's figures some time after listing it, so a
 * report without any is asked for again during its first week. The ledger also answers when SEC can't be reached.
 */
export async function companyFactsJson(input: {
  cik: string; submissions: unknown; userAgent: string; fetchImpl: FetchLike; ledger: FilingLedger | null; now?: Date;
}): Promise<any> {
  const { cik, ledger } = input, now = (input.now ?? new Date()).getTime();
  const held = await heldFilings(ledger, "sec", cik), known = new Map(held.map((e) => [e.key, e]));
  const listed = listedReports(input.submissions), hasFigures = held.some((e) => e.values);
  const wanted = listed.filter((r) => {
    const e = known.get(r.key);
    if (!e) return true;
    const checked = Date.parse(e.checkedAt);
    return !e.values && checked - Date.parse(r.filed) < SETTLE_MS && now - checked > RECHECK_MS;
  });
  if (hasFigures && listed.length && !wanted.length) return joinFilings(cik, held);
  try {
    const response = await input.fetchImpl(`https://data.sec.gov/api/xbrl/companyfacts/CIK${cik}.json`, { headers: { "User-Agent": input.userAgent } });
    if (!response.ok) throw Object.assign(new Error(`SEC companyfacts failed: ${response.status}`), { status: response.status });
    const served = await response.json();
    if (!ledger) return served;
    const fresh = splitByFiling(served).filter((f) => !known.get(f.key)?.values), found = new Set(fresh.map((f) => f.key));
    // Without SEC's list there is no telling whether the ledger is complete, so nothing is added.
    if (listed.length) await ledger.add("sec", cik, [...fresh, ...wanted.filter((r) => !found.has(r.key)).map((r) => ({ ...r, values: null }))]).catch(quiet);
    return served;
  } catch (error) {
    if (hasFigures) return joinFilings(cik, held);
    throw error;
  }
}

/** The same for callers that don't hold SEC's list of filings. */
export async function currentCompanyFacts(input: { cik: string; userAgent: string; fetchImpl: FetchLike; ledger: FilingLedger | null }): Promise<any> {
  const submissions = input.ledger
    ? await input.fetchImpl(`https://data.sec.gov/submissions/CIK${input.cik}.json`, { headers: { "User-Agent": input.userAgent } }).then((r) => (r.ok ? r.json() : null)).catch(() => null)
    : null;
  return companyFactsJson({ ...input, submissions });
}

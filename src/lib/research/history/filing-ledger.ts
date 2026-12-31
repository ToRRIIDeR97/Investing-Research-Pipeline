// The ledger of filings already read (table filing_ledger): which ones, and the figures taken from each. A source is asked
// what it lists, and only filings missing here are downloaded. The files are not kept.
import type postgres from "postgres";
import { readFilingFacts } from "./filing-facts";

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
type FilingFacts = { entityName: string | null; facts: Tree; /** Read from the filing itself, so there is nothing more to get. */ direct?: true };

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

export type ListedReport = { key: string; form: string; filed: string; /** A yearly or quarterly report with figures in XBRL. */ tagged: boolean };
const TAGGED = /^(10-K|10-Q|20-F|40-F|10-KT|10-QT)(\/A)?$/;

/**
 * The reports in SEC's list of a company's filings. An amendment counts as tagged only when the report it amends isn't:
 * some companies file the report first and its XBRL figures later, in the amendment.
 */
export function listedReports(submissions: unknown): ListedReport[] {
  const recent = (submissions as { filings?: { recent?: Record<string, unknown[]> } } | null)?.filings?.recent;
  const rows = (recent?.form ?? []).map((form, i) => ({
    key: String(recent!.accessionNumber?.[i] ?? ""), form: String(form), filed: String(recent!.filingDate?.[i] ?? "").slice(0, 10),
    xbrl: TAGGED.test(String(form)) && Boolean(Number(recent!.isXBRL?.[i] ?? 0)), period: `${String(form).replace("/A", "")}|${String(recent!.reportDate?.[i] ?? "")}`,
  })).filter((r) => REPORT.test(r.form) && r.key);
  const originals = new Set(rows.filter((r) => r.xbrl && !r.form.endsWith("/A")).map((r) => r.period));
  return rows.map(({ xbrl, period, ...r }) => ({ ...r, tagged: xbrl && !(r.form.endsWith("/A") && originals.has(period)) }));
}

const RECHECK_MS = 6 * 3_600_000, SETTLE_MS = 7 * 86_400_000;
/** At most this many missing reports are read from the filings themselves at a time, newest first. */
const DIRECT = 6;

type Direct = { entry: NewEntry; at: ListedReport };
/** Reports SEC's file leaves out, read from the filings. One that can't be read now is asked for again later. */
async function readMissing(input: { cik: string; userAgent: string; fetchImpl: FetchLike }, reports: ListedReport[]): Promise<Direct[]> {
  const out: Direct[] = [];
  for (const at of [...reports].sort((a, b) => b.filed.localeCompare(a.filed)).slice(0, DIRECT)) {
    try { out.push({ at, entry: { key: at.key, form: at.form, filed: at.filed, values: { ...((await readFilingFacts(input.cik, at, input)) ?? { entityName: null, facts: {} }), direct: true } } }); }
    catch (error) { console.warn(`${at.key} couldn't be read: ${error instanceof Error ? error.message : String(error)}`); }
  }
  return out;
}

/** SEC's file can hold a report with only a figure or two from its cover: without the accounts it is as good as missing. */
const hasAccounts = (e: Pick<LedgerEntry, "values">) => { const v = e.values as FilingFacts | null; return !!v && (!!v.direct || !!v.facts?.["us-gaap"] || !!v.facts?.["ifrs-full"]); };
const withFigures = (e: Pick<LedgerEntry, "values">) => Object.keys((e.values as FilingFacts | null)?.facts ?? {}).length > 0;

/**
 * SEC's figures for one company. SEC serves them as one file, so it is downloaded only when a listed report isn't in the
 * ledger, and only the new filings' figures are added. SEC publishes a report's figures some time after listing it, so a
 * report without any is asked for again during its first week. SEC sometimes leaves a report out for good, so a yearly or
 * quarterly one is then read from the filing itself. The ledger also answers when SEC can't be reached.
 */
export async function companyFactsJson(input: {
  cik: string; submissions: unknown; userAgent: string; fetchImpl: FetchLike; ledger: FilingLedger | null; now?: Date;
}): Promise<any> {
  const { cik, ledger } = input, now = (input.now ?? new Date()).getTime();
  const held = await heldFilings(ledger, "sec", cik), known = new Map(held.map((e) => [e.key, e]));
  const listed = listedReports(input.submissions), hasFigures = held.some(withFigures);
  const wanted = listed.filter((r) => {
    const e = known.get(r.key);
    if (!e) return true;
    const checked = Date.parse(e.checkedAt);
    return (r.tagged ? !hasAccounts(e) : !e.values && checked - Date.parse(r.filed) < SETTLE_MS) && now - checked > RECHECK_MS;
  });
  if (hasFigures && listed.length && !wanted.length) return joinFilings(cik, held);
  try {
    const response = await input.fetchImpl(`https://data.sec.gov/api/xbrl/companyfacts/CIK${cik}.json`, { headers: { "User-Agent": input.userAgent } });
    const failed = () => Object.assign(new Error(`SEC companyfacts failed: ${response.status}`), { status: response.status });
    // A company SEC has no file for yet can still have a tagged report.
    if (!response.ok && !(response.status === 404 && wanted.some((r) => r.tagged))) throw failed();
    const served = response.ok ? await response.json() : { cik: Number(cik), entityName: null, facts: {} };
    const entries = splitByFiling(served), inFile = new Set(entries.filter(hasAccounts).map((f) => f.key));
    const direct = await readMissing(input, wanted.filter((r) => r.tagged && !inFile.has(r.key)));
    if (!response.ok && !direct.some((d) => withFigures(d.entry))) throw failed();
    // What SEC's file lacks: read just now, or held from before.
    const readNow = new Set(direct.map((d) => d.at.key));
    const own = [...held.filter((e) => withFigures(e) && !inFile.has(e.key) && !readNow.has(e.key)), ...direct.map((d) => d.entry)], replaced = new Set(own.map((e) => e.key));
    // Joining builds a second copy of every figure, so it is done only when there is something to add.
    let answer = served;
    if (own.length) {
      const all = joinFilings(cik, [...entries.filter((e) => !replaced.has(e.key)), ...own].map((e) => ({ checkedAt: "", ...e })));
      answer = { ...all, entityName: served.entityName ?? all.entityName };
    }
    if (!ledger) return answer;
    const adds = (f: NewEntry) => { const before = known.get(f.key); return !replaced.has(f.key) && (!before?.values || (!hasAccounts(before) && hasAccounts(f))); };
    const fresh = [...entries.filter(adds), ...direct.map((d) => d.entry)], found = new Set(fresh.map((f) => f.key));
    // Without SEC's list there is no telling whether the ledger is complete, so nothing is added.
    if (listed.length) await ledger.add("sec", cik, [...fresh, ...wanted.filter((r) => !found.has(r.key)).map(({ key, form, filed }) => ({ key, form, filed, values: null }))]).catch(quiet);
    return answer;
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

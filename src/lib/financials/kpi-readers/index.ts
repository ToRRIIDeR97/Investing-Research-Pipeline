// Company KPIs from filings outside the SEC: one reader for each market, chosen by the Yahoo symbol's suffix.
import { heldFilings, readOnce, type FilingLedger } from "@/lib/research/history/filing-ledger";
import type { GridTable, ReadDocument } from "@/lib/research/history/kpi-tables";
import type { KpiReading } from "../kpis";
import { bivaKpis } from "./biva";
import { cninfoKpis } from "./cninfo";
import { cvmKpis } from "./cvm";
import { hkexKpis } from "./hkex";

export type KpiReaderDeps = {
  /** Tests inject one. Without it, requests go through `politeBytes`. */
  fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>;
  ledger: FilingLedger | null;
  now?: Date;
};
/** One filing a source lists. `key` names it in the ledger, so it is downloaded once. */
export type ListedFiling = { key: string; form: string; filed: string; url: string; title: string; /** The period it reports, when the listing says. */ reported?: string | null };

export type KpiReader = {
  /** The ledger's source name, with the version of the reader's rules at the end. Raise it when the rules change. */
  source: string;
  /** Plain name of the source, for the note on the page. */
  from: string;
  /** The company's code at the source, or null when the symbol isn't from this market. No requests. */
  codeOf: (symbol: string) => string | null;
  /** The recent results filings, newest first. */
  list: (code: string, deps: KpiReaderDeps) => Promise<ListedFiling[]>;
  /** The figures of one filing. `fiscalYearEnd` is MMDD. */
  read: (filing: ListedFiling, context: { code: string; fiscalYearEnd: string }, deps: KpiReaderDeps) => Promise<KpiReading>;
};

export const KPI_READERS: KpiReader[] = [hkexKpis, cninfoKpis, bivaKpis, cvmKpis];

export const kpiReaderFor = (symbol: string) => KPI_READERS.find((r) => r.codeOf(symbol) !== null) ?? null;

/** Reads what the ledger doesn't hold, one filing at a time. A filing that can't be read is left out. */
export async function readKpis(reader: KpiReader, symbol: string, fiscalYearEnd: string, deps: KpiReaderDeps): Promise<KpiReading[]> {
  const code = reader.codeOf(symbol)!, held = await heldFilings(deps.ledger, reader.source, code), readings: KpiReading[] = [];
  const filings = await reader.list(code, deps);
  for (const filing of filings) {
    const reading = await readOnce(deps.ledger, held, { source: reader.source, entityId: code, key: filing.key, form: filing.form, filed: filing.filed }, () => reader.read(filing, { code, fiscalYearEnd }, deps))
      .catch((error) => { console.warn(`${reader.source} ${filing.key}: ${error instanceof Error ? error.message : String(error)}`); return null; });
    if (reading) readings.push(reading);
  }
  if (filings.length && !readings.length) throw new Error("None of the filings could be read.");
  return readings;
}

/** The same document with every piece of text put through `words`, so a reader can hand the English rules English headings and labels. */
export const reworded = (document: ReadDocument, words: (text: string) => string): ReadDocument => ({
  tables: document.tables.map((t): GridTable => ({ before: words(t.before), rows: t.rows.map((row) => row.map((c) => ({ ...c, text: words(c.text) }))) })),
  text: document.text.map(words),
});

// Mexico: the quarterly XBRL reports issuers file with the regulator, as published by the exchange BIVA for companies on
// either exchange. These are the endpoints BIVA's own pages call: undocumented, so an unexpected shape fails cleanly.
// robots.txt (checked 27 December 2026) doesn't disallow them.
import { heldFilings, readOnce, sqlLedger } from "@/lib/research/history/filing-ledger";
import { z } from "zod";
import type { CanonicalCode } from "../contracts";
import { daysApart, type Statements } from "../periods";
import { checkStatements } from "./checks";
import { ReaderError, type FilingReader, type ReaderDeps } from "./index";
import { parseInstance, statementsFromInstances, usedFacts, type Instance } from "./ixbrl";
import { politeBytes } from "./polite";

const BASE = "https://www.biva.mx";
const QUARTERLY = "17";
const KEEP_MS = 24 * 3_600_000;

const issuers = z.array(z.object({ clave: z.string().nullable() }));
const listing = z.object({ content: z.array(z.object({
  clave: z.string(), docType: z.string().nullable(), tipoDocumento: z.string().nullable(), fechaPublicacion: z.number(),
  archivosXbrl: z.array(z.object({ url: z.string(), extension: z.string().nullable() })).nullish(),
})) });

export type Report = { year: number; quarter: 1 | 2 | 3 | 4; audited: boolean; url: string; title: string; filed: string };

const json = async (path: string, deps: ReaderDeps): Promise<unknown> =>
  JSON.parse(new TextDecoder().decode(await politeBytes(`${BASE}${path}`, { fetchImpl: deps.fetchImpl }, { maxBytes: 5_000_000, timeoutMs: 20_000 })));

let known: { at: number; claves: string[] } | null = null;
async function claves(deps: ReaderDeps): Promise<string[]> {
  if (!deps.fetchImpl && known && Date.now() - known.at < KEEP_MS) return known.claves;
  const parsed = issuers.safeParse(await json("/emisoras/banco-informacion/claves", deps));
  if (!parsed.success) throw new ReaderError("BIVA's answer has changed shape, so it wasn't read.");
  const found = parsed.data.flatMap((c) => (c.clave ? [c.clave] : []));
  if (!deps.fetchImpl) known = { at: Date.now(), claves: found };
  return found;
}

/** Share series that may follow an issuer's code in a ticker, e.g. AMXB, GCARSOA1, LIVEPOLC-1, CEMEXCPO, LACOMERUBC, WALMEX*. */
const SERIES = /^(|\*|[ABCDLOTV]|[ABC]-?\d|CPO|UB|UB[CDL]|1[0-9])$/;
/** A unit holds several shares, so per-share figures in the report aren't per listed unit. */
const UNIT = /^(CPO|UB|UB[CDL])$/;
/** Tickers that are a one-letter issuer's code and its series. Each is listed here, since no rule could tell them apart. */
const ONE_LETTER: Record<string, string> = { RA: "R" }; // Regional, series A

export function issuerOf(symbol: string, codes: string[]): { clave: string; unit: boolean } | null {
  const ticker = /^([A-Z0-9&-]{1,20}\*?)\.MX$/i.exec(symbol)?.[1].toUpperCase();
  if (!ticker) return null;
  if (Object.hasOwn(ONE_LETTER, ticker)) return codes.includes(ONE_LETTER[ticker]) ? { clave: ONE_LETTER[ticker], unit: false } : null;
  const clave = codes.filter((c) => c && ticker.startsWith(c) && SERIES.test(ticker.slice(c.length))).sort((a, b) => b.length - a.length)[0];
  // One-letter issuers would otherwise match unrelated tickers, so they need the exact code.
  if (!clave || (clave.length === 1 && ticker.replace("*", "") !== clave)) return null;
  return { clave, unit: UNIT.test(ticker.slice(clave.length)) };
}

/** The XBRL reports in a listing, newest first; the audited fourth quarter ("4D") replaces the preliminary one. */
export function reportsFrom(answer: unknown, clave: string): Report[] {
  const parsed = listing.safeParse(answer);
  if (!parsed.success) throw new ReaderError("BIVA's answer has changed shape, so it wasn't read.");
  const best = new Map<string, Report>();
  for (const row of [...parsed.data.content].sort((a, b) => b.fechaPublicacion - a.fechaPublicacion)) {
    const period = /^Información (?:trimestral|financiera) ([1-4])(D?)\s*-\s*(20\d\d)$/.exec(row.tipoDocumento?.trim() ?? "");
    const url = row.archivosXbrl?.find((f) => /^\/storage\/[\w./-]+\.xbrl$/.test(f.url) && !f.url.includes(".."))?.url;
    if (row.clave !== clave || row.docType !== "XBRL" || !period || !url) continue;
    const report: Report = {
      year: Number(period[3]), quarter: Number(period[1]) as Report["quarter"], audited: period[2] === "D", url: `${BASE}${url}`,
      title: `${clave} ${period[1] === "4" ? "annual" : `quarter ${period[1]}`} report ${period[3]}`,
      filed: new Date(row.fechaPublicacion).toISOString().slice(0, 10),
    };
    const key = `${report.year}-${report.quarter}`, before = best.get(key);
    if (!before || (report.audited && !before.audited)) best.set(key, report);
  }
  return [...best.values()].sort((a, b) => b.year - a.year || b.quarter - a.quarter);
}

/**
 * An annual report also states the year before, so every other one covers four years. An interim report has no balance
 * sheet for the same quarter a year earlier, so the latest four quarters need three more reports.
 */
export function reportsToRead(reports: Report[]): Report[] {
  const annual = reports.filter((r) => r.quarter === 4), newest = annual[0];
  if (!newest) return [];
  const interim = reports.filter((r) => r.quarter !== 4 && r.year >= newest.year).slice(0, 3);
  const older = annual.find((r) => r.year === newest.year - 2);
  return [...interim, newest, ...(older ? [older] : [])];
}

const PER_UNIT: CanonicalCode[] = ["basic_eps", "diluted_eps", "diluted_shares"];

/** The form prints 0 for lines a company reports elsewhere, so a zero isn't evidence of zero; units have no per-share figures. */
export function tidy(statements: Statements, unit: boolean): Statements {
  for (const period of [...statements.annual, ...statements.quarterly]) {
    for (const [code, item] of Object.entries(period.values) as [CanonicalCode, { value: number | null } | undefined][]) {
      if (item?.value === 0 || (unit && PER_UNIT.includes(code))) delete period.values[code];
    }
  }
  return statements;
}

/** Quarters without a gap, newest first, so that four in a row are always one year. */
export function unbroken(quarters: Statements["quarterly"]): Statements["quarterly"] {
  const gap = quarters.findIndex((q, i) => i > 0 && daysApart(q.period_end, quarters[i - 1].period_end) > 100);
  return gap < 0 ? quarters : quarters.slice(0, gap);
}

export const bivaReader: FilingReader = {
  source: "bmv",
  origin: "exchange_filing",
  async identify(symbol, deps) {
    const issuer = issuerOf(symbol, await claves(deps));
    return issuer && { entity_scheme: "local_code", entity_id: issuer.clave, name: "" };
  },
  async read(identity, deps) {
    const issuer = issuerOf(identity.yahoo_symbol, [identity.entity_id ?? ""]);
    if (!issuer) throw new ReaderError("This ticker doesn't match a Mexican issuer.");
    const answer = await json(`/emisoras/banco-informacion?size=30&page=0&tipoInformacion=${QUARTERLY}&clave=${encodeURIComponent(issuer.clave)}`, deps)
      // BIVA answers 404 when an issuer has no reports of this kind.
      .catch((error: unknown) => { if (error instanceof Error && error.message.endsWith("answered 404")) return { content: [] }; throw error; });
    const reports = reportsToRead(reportsFrom(answer, issuer.clave));
    if (!reports.length) throw new ReaderError("BIVA has no annual XBRL report for this company (Banorte and Inbursa, for example, have none there).");
    const instances: Instance[] = [];
    const ledger = deps.sql ? sqlLedger(deps.sql) : null, held = await heldFilings(ledger, "bmv", issuer.clave);
    const own = (instance: Instance) => {
      if (!instance.entities.length || instance.entities.some((e) => e.id !== issuer.clave)) throw new ReaderError("The report filed there belongs to another company.");
      return instance;
    };
    for (const report of reports) {
      // Only reports missing from the ledger are downloaded; a refiled one has another file name.
      instances.push(await readOnce(ledger, held, { source: "bmv", entityId: issuer.clave, key: report.url.split("/").pop()!, form: report.title, filed: report.filed },
        async () => usedFacts(own(parseInstance(await politeBytes(report.url, { fetchImpl: deps.fetchImpl }))))));
    }
    const documents = reports.map((r) => ({ key: r.url.split("/").pop()!, title: r.title, url: r.url }));
    const built = statementsFromInstances(instances, "exchange_filing", { accessions: documents.map((d) => d.key) });
    const { statements } = checkStatements(built.statements, built.totals);
    if (!statements.annual.length) throw new ReaderError("The company's Mexican filings didn't pass the arithmetic checks.");
    return { ...tidy({ ...statements, quarterly: unbroken(statements.quarterly) }, issuer.unit), documents };
  },
};

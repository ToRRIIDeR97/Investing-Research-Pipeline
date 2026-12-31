// Hong Kong: find a company's annual reports on HKEXnews, read the statements from the PDF and check them.
import type postgres from "postgres";
import { z } from "zod";
import { ReaderError, type FilingReader } from "./index";
import { sqlSnapshotStore } from "../snapshots";
import { judge, listDocuments, mergeDocuments, READER_VERSION, saveDocument, sha256, type StoredDocument } from "./documents";
import { readPdf, type PdfRead } from "./pdf";
import { politeBytes, type PoliteDeps } from "./polite";

type Sql = ReturnType<typeof postgres>;
const HOST = "https://www1.hkexnews.hk";
const STOCK_LIST = `${HOST}/ncms/script/eds/activestock_sehk_e.json`;
/** How many of the newest reports are read; each states two years. */
const REPORTS = 2;
const DAY = 86_400_000;

export type HkexDeps = PoliteDeps & { now?: Date; read?: (bytes: Uint8Array, accession: string) => Promise<PdfRead> };

export const stockCode = (local: string) => (/^\d{1,5}$/.test(local) ? local.padStart(5, "0") : null);

const stockList = z.array(z.object({ i: z.number().int(), c: z.string().max(10), n: z.string().max(200) }));
let cached: { at: number; list: z.infer<typeof stockList> } | null = null;

/** The exchange's own list, so the code identifies the company without matching names. */
export async function identifyHkex(local: string, deps: HkexDeps = {}): Promise<{ stockId: number; code: string; name: string } | null> {
  const code = stockCode(local);
  if (!code) return null;
  if (deps.fetchImpl || !cached || Date.now() - cached.at > DAY) {
    const list = stockList.parse(JSON.parse(new TextDecoder().decode(await politeBytes(STOCK_LIST, deps, { maxBytes: 5_000_000 }))));
    if (deps.fetchImpl) { const hit = list.find((s) => s.c === code); return hit ? { stockId: hit.i, code, name: hit.n } : null; }
    cached = { at: Date.now(), list };
  }
  const hit = cached!.list.find((s) => s.c === code);
  return hit ? { stockId: hit.i, code, name: hit.n } : null;
}

export type Filing = { key: string; title: string; url: string };

export async function findReports(stockId: number, deps: HkexDeps = {}): Promise<Filing[]> {
  const now = deps.now ?? new Date();
  const stamp = (d: Date) => d.toISOString().slice(0, 10).replace(/-/g, "");
  const params = new URLSearchParams({
    sortDir: "0", sortByOptions: "DateTime", category: "0", market: "SEHK", stockId: String(stockId), documentType: "-1",
    fromDate: stamp(new Date(now.getTime() - 4 * 366 * DAY)), toDate: stamp(now), title: "", searchType: "1",
    t1code: "40000", t2Gcode: "-2", t2code: "40100", rowRange: "50", lang: "E",
  });
  const body = JSON.parse(new TextDecoder().decode(await politeBytes(`${HOST}/search/titleSearchServlet.do?${params}`, deps, { maxBytes: 2_000_000 })));
  const rows = z.array(z.object({ NEWS_ID: z.string().max(40), TITLE: z.string().max(500), FILE_LINK: z.string().max(300), FILE_TYPE: z.string().max(20) }))
    .parse(JSON.parse(z.object({ result: z.string() }).parse(body).result) ?? []);
  return rows
    // Only report files on the exchange's own site, and no summaries or notices about them.
    .filter((r) => r.FILE_TYPE === "PDF" && /^\/listedco\/listconews\/[\w/.-]+\.pdf$/i.test(r.FILE_LINK) && !r.FILE_LINK.includes("..")
      && /annual report/i.test(r.TITLE) && !/summary|supplement|corrigend|clarification|notification/i.test(r.TITLE))
    .map((r) => ({ key: r.NEWS_ID, title: r.TITLE.replace(/&#x2f;/gi, "/").replace(/\s+/g, " ").trim(), url: `${HOST}${r.FILE_LINK}` }));
}

export type HkexProgress = { done: number; total: number };
const running = new Map<string, HkexProgress>();
export const readingProgress = (symbol: string): HkexProgress | null => running.get(symbol) ?? null;

/** Downloads and reads the newest reports that haven't been read by this version. Rejections are stored too. */
export async function readReports(sql: Sql, symbol: string, stockId: number, deps: HkexDeps = {}): Promise<void> {
  const stored = await listDocuments(sql, symbol, "hkex");
  const filings = (await findReports(stockId, deps)).slice(0, REPORTS);
  const todo = filings.filter((f) => !stored.some((d) => d.document_key === f.key && d.reader_version === READER_VERSION));
  const progress = { done: filings.length - todo.length, total: filings.length };
  running.set(symbol, progress);
  for (const filing of todo) {
    const bytes = await politeBytes(filing.url, deps, { maxBytes: 40 * 1024 * 1024, timeoutMs: 180_000 });
    const read = await (deps.read ?? readPdf)(bytes, filing.key);
    await saveDocument(sql, { symbol, source: "hkex", document_key: filing.key, title: filing.title, url: filing.url, sha256: sha256(bytes), ...judge(read) });
    progress.done++;
  }
}

export const HKEX_PENDING = "The annual report is being read for the first time; this takes a minute or two.";

/**
 * Answers from what has been read. If nothing has, starts reading in the background and says so,
 * so the page isn't kept waiting.
 */
export async function hkexStatements(sql: Sql, symbol: string, local: string, deps: HkexDeps = {}) {
  const stored = await listDocuments(sql, symbol, "hkex");
  const current = stored.filter((d) => d.reader_version === READER_VERSION);
  const found = await identifyHkex(local, deps);
  if (!found) throw new ReaderError("HKEX doesn’t list this stock code.");
  // A new annual report appears once a year, so look again after a month.
  const stale = !current.length || Date.now() - Math.max(...current.map((d) => Date.parse(d.created_at))) > 30 * DAY;
  if (stale && !running.has(symbol)) {
    running.set(symbol, { done: 0, total: REPORTS });
    void readReports(sql, symbol, found.stockId, deps)
      // The statements stored meanwhile are Yahoo's; drop them so the next read finds the report.
      .then(() => sqlSnapshotStore(sql).drop(symbol))
      .catch((error) => console.warn(`HKEX reading failed for ${symbol}:`, error instanceof Error ? error.message : error))
      .finally(() => running.delete(symbol));
  }
  const statements = mergeDocuments(current);
  if (!statements) throw new ReaderError(running.has(symbol) || !current.length ? HKEX_PENDING : (current[0].reason ?? "The annual report couldn’t be read."));
  return { statements, documents: current.filter((d: StoredDocument) => d.status === "accepted").map((d) => ({ key: d.document_key, title: d.title, url: d.url })) };
}

export const hkexReader: FilingReader = {
  source: "hkex",
  origin: "report_pdf",
  async identify(symbol, deps) {
    const local = /^(\d{1,5})\.HK$/i.exec(symbol)?.[1];
    if (!local) return null;
    const found = await identifyHkex(local, { fetchImpl: deps.fetchImpl, now: deps.now });
    return found ? { entity_scheme: "local_code", entity_id: found.code, name: found.name } : null;
  },
  async read(identity, deps) {
    if (!deps.sql) throw new ReaderError("Annual reports need the database to be set up.");
    const { statements, documents } = await hkexStatements(deps.sql, identity.yahoo_symbol, identity.entity_id ?? "", { fetchImpl: deps.fetchImpl, now: deps.now });
    return { ...statements, documents };
  },
};

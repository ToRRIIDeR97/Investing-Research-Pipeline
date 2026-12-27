// Files the user supplies: dropped into a folder per symbol, or uploaded. XBRL files must name the same company
// as the symbol; a PDF can't be checked that way, which is why an upload is shown before it is accepted.
import { lstat, readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type postgres from "postgres";
import { judge, listDocuments, READER_VERSION, saveDocument, sha256, type Reading } from "./documents";
import { sqlSnapshotStore } from "../snapshots";
import { DEFAULT_MAPPING, MAX_INSTANCE_BYTES, parseInstance, statementsFromInstances, TOTAL_EQUITY_TAGS, type Instance, type Mapping } from "./ixbrl";
import { MAX_PDF_BYTES, readPdf, type PdfRead } from "./pdf";
import { zipEntries, ZipError } from "./zip";

type Sql = ReturnType<typeof postgres>;
export const MAX_FILE_BYTES = MAX_PDF_BYTES;
const MAX_INSTANCES = 20;

/**
 * Indonesia's own element names. A public project's notes on real BBCA, TLKM and ASII filings confirm the revenue, gross
 * profit, net income, assets, liabilities and equity names; the others, and the Islamic deposits below, are unconfirmed.
 * No real IDX file has been tested here. Per-share figures are left out: issuers scale them differently.
 */
const IDX_TAGS: Partial<Record<keyof Mapping, string[]>> = {
  revenue: ["SalesAndRevenue"], gross_profit: ["GrossProfit"], net_income: ["ProfitLossAttributableToParentEntity"],
  total_assets: ["Assets"], total_current_assets: ["CurrentAssets"], total_liabilities: ["Liabilities"],
  total_current_liabilities: ["CurrentLiabilities"], stockholders_equity: ["EquityAttributableToEquityOwnersOfParentEntity"],
  cash_and_equivalents: ["CashAndCashEquivalents"], operating_cash_flow: ["NetCashFlowsReceivedFromUsedInOperatingActivities"],
};
/** Islamic deposits: neither liabilities nor equity in Indonesia, so a bank's balance sheet only adds up with them. */
const IDX_BESIDE_EQUITY = ["idx-cor:TemporarySyirkahFunds"];
const MAPPING: Mapping = Object.fromEntries(Object.entries(DEFAULT_MAPPING).map(([code, rule]) =>
  [code, { ...rule!, tags: [...rule!.tags, ...(IDX_TAGS[code as keyof Mapping] ?? []).map((t) => `idx-cor:${t}`)] }]));

export class FileError extends Error {}

export type FileKind = "pdf" | "zip" | "xml";
export function fileKind(bytes: Uint8Array): FileKind | null {
  const head = Buffer.from(bytes.subarray(0, 512)).toString("latin1");
  if (head.startsWith("%PDF-")) return "pdf";
  if (head.startsWith("PK\x03\x04")) return "zip";
  return /^(\xef\xbb\xbf|\xff\xfe)?\s*</.test(head.replace(/\0/g, "")) ? "xml" : null;
}

/** The company's code as the filer wrote it: the context's identifier or the filing's own code field. */
function namesCompany(instance: Instance, symbol: string): boolean {
  const code = symbol.split(".")[0].toUpperCase().replace(/^0+(?=\d)/, "");
  const same = (v: string) => v.trim().toUpperCase().replace(/^0+(?=\d)/, "") === code;
  return instance.entities.some((e) => same(e.id))
    || Object.entries(instance.texts).some(([k, v]) => /:(EntityCode|TickerSymbol|TradingSymbol|SecurityCode|SecurityTradingCode|ClaveDeCotizacion)$/i.test(k) && same(v));
}

function instancesOf(bytes: Buffer, kind: "zip" | "xml"): Instance[] {
  if (kind === "xml") {
    if (bytes.byteLength > MAX_INSTANCE_BYTES) throw new FileError("The XBRL file is too large.");
    return [parseInstance(bytes)];
  }
  try {
    const out: Instance[] = [];
    let read = 0;
    for (const entry of zipEntries(bytes)) {
      if (!/\.(xbrl|xml|html?|xhtml)$/i.test(entry.name) || entry.size > MAX_INSTANCE_BYTES) continue;
      if ((read += entry.size) > 4 * MAX_INSTANCE_BYTES) throw new FileError("The archive holds too much to read.");
      const instance = parseInstance(entry.read());
      if (instance.facts.length) out.push(instance);
      if (out.length > MAX_INSTANCES) throw new FileError("The archive holds too many reports.");
    }
    return out;
  } catch (error) {
    if (error instanceof ZipError) throw new FileError(error.message);
    throw error;
  }
}

/** Reads and checks one file for a symbol. Nothing is stored. */
export async function readSupplied(symbol: string, bytes: Buffer, pdf: (b: Uint8Array) => Promise<PdfRead> = (b) => readPdf(b)): Promise<Reading> {
  if (bytes.byteLength > MAX_FILE_BYTES) throw new FileError("The file is larger than 40 MB.");
  const kind = fileKind(bytes);
  if (!kind) throw new FileError("This isn’t a PDF, XBRL or ZIP file.");
  if (kind === "pdf") return judge(await pdf(bytes));
  const instances = instancesOf(bytes, kind).filter((i) => i.facts.length);
  if (!instances.length) return judge({ rejected: "No XBRL figures were found in the file." });
  if (!instances.every((i) => namesCompany(i, symbol))) return judge({ rejected: `The file doesn’t name ${symbol.split(".")[0]} as its company, so it wasn’t used.` });
  return judge(statementsFromInstances(instances, "exchange_filing", { mapping: MAPPING, totalEquity: [...TOTAL_EQUITY_TAGS, "idx-cor:Equity"], besideEquity: IDX_BESIDE_EQUITY }));
}

export const inboxDir = (env: NodeJS.ProcessEnv = process.env) => resolve(/*turbopackIgnore: true*/ env.FILINGS_INBOX_DIR || join("storage", "filings-inbox"));
export const SYMBOL = /^[A-Z0-9^=-]{1,12}(\.[A-Z]{1,4})?$/;

export type ImportResult = { symbol: string; file: string; status: "accepted" | "rejected" | "unchanged"; detail: string };

/** Reads files not seen before. Links and odd names are skipped, so nothing outside the folder is read. */
export async function importInbox(sql: Sql, dir = inboxDir()): Promise<ImportResult[]> {
  const results: ImportResult[] = [];
  const folders = await readdir(/*turbopackIgnore: true*/ dir, { withFileTypes: true }).catch(() => []);
  for (const folder of folders.filter((f) => f.isDirectory() && SYMBOL.test(f.name)).sort((a, b) => a.name.localeCompare(b.name))) {
    const symbol = folder.name, stored = await listDocuments(sql, symbol, "report");
    for (const name of (await readdir(/*turbopackIgnore: true*/ join(dir, symbol))).filter((n) => /\.(zip|xbrl|xml|html?|xhtml)$/i.test(n)).sort()) {
      const path = join(/*turbopackIgnore: true*/ dir, symbol, name), info = await lstat(/*turbopackIgnore: true*/ path);
      if (!info.isFile()) continue;
      const note = (status: ImportResult["status"], detail: string) => results.push({ symbol, file: name, status, detail });
      if (info.size > MAX_FILE_BYTES) { note("rejected", "The file is larger than 40 MB."); continue; }
      const bytes = await readFile(/*turbopackIgnore: true*/ path), hash = sha256(bytes), key = `inbox:${name}`;
      if (stored.some((d) => d.sha256 === hash && d.reader_version === READER_VERSION)) { note("unchanged", "Already read."); continue; }
      try {
        const reading = await readSupplied(symbol, bytes);
        await saveDocument(sql, { symbol, source: "report", document_key: key, title: name, url: null, sha256: hash, ...reading });
        // The next look-up must see the new file, not the statements saved before it.
        if (reading.status === "accepted") await sqlSnapshotStore(sql).drop(symbol);
        note(reading.status, reading.status === "accepted" ? `Year to ${reading.period_end}, ${reading.currency}.` : reading.reason!);
      } catch (error) {
        note("rejected", error instanceof FileError ? error.message : "The file couldn’t be read.");
      }
    }
  }
  return results;
}

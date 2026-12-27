// Holdings as CSV: import (comma or semicolon, decimal comma) and export. A file is applied whole or not at all.
import { holdingInput } from "./input";
import { MAX_HOLDINGS, positionKey, type Holding } from "./types";

export const CSV_COLUMNS = ["symbol", "name", "broker", "currency", "quantity", "unit_cost", "manual_price", "priced_on", "asset_class"] as const;
export const MAX_CSV_BYTES = 300_000;
const ALIASES: Record<string, (typeof CSV_COLUMNS)[number]> = {
  symbol: "symbol", name: "name", broker: "broker", currency: "currency", quantity: "quantity", unitcost: "unit_cost",
  manualprice: "manual_price", price: "manual_price", pricedon: "priced_on", valuedon: "priced_on", assetclass: "asset_class",
};
const FORMULA = /^[=+\-@\t\r]/;

export function parseTable(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], field = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"' && field === "") quoted = true;
    else if (c === delimiter) { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field); rows.push(row); row = []; field = "";
    } else field += c;
  }
  if (quoted) throw new Error("A quoted value is never closed.");
  if (field !== "" || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((v) => v.trim() !== ""));
}

export const decimalComma = (text: string) => (text.includes(",") ? text.replace(/[.\s\u00a0]/g, "").replace(",", ".") : text);

export type CsvRead = { rows: Omit<Holding, "id">[]; errors: string[]; ignored: string[] };

export function readCsv(raw: string): CsvRead {
  const fail = (message: string): CsvRead => ({ rows: [], errors: [message], ignored: [] });
  const body = raw.replace(/^\ufeff/, "");
  if (body.length > MAX_CSV_BYTES) return fail("The file is too large.");
  const first = body.slice(0, body.search(/\r|\n|$/));
  const delimiter = first.split(";").length > first.split(",").length ? ";" : ",";
  let table: string[][];
  try { table = parseTable(body, delimiter); } catch (error) { return fail((error as Error).message); }
  if (table.length < 2) return fail("The file needs a header row and at least one holding.");
  if (table.length - 1 > MAX_HOLDINGS) return fail(`The file has more than ${MAX_HOLDINGS} rows.`);
  const headers = table[0].map((h) => ALIASES[h.trim().toLowerCase().replace(/[\s_]/g, "")] ?? null);
  const absent = (["symbol", "currency", "quantity"] as const).filter((c) => !headers.includes(c));
  if (absent.length) return fail(`The file is missing the column${absent.length > 1 ? "s" : ""} ${absent.join(", ")}.`);
  const ignored = table[0].filter((_, i) => !headers[i]).map((h) => h.trim().slice(0, 40)).filter(Boolean).slice(0, 20);
  const rows: CsvRead["rows"] = [], errors: string[] = [], seen = new Set<string>();
  table.slice(1).forEach((cells, index) => {
    const line = index + 2, value: Record<string, string> = {};
    headers.forEach((column, i) => {
      if (!column) return;
      let text = (cells[i] ?? "").trim();
      if (text.startsWith("'") && FORMULA.test(text.slice(1))) text = text.slice(1);
      if (delimiter === ";" && ["quantity", "unit_cost", "manual_price"].includes(column)) text = decimalComma(text);
      if (text !== "") value[column] = text;
    });
    const parsed = holdingInput.safeParse(value);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      errors.push(`Row ${line}: ${String(issue.path[0] ?? "row")}: ${value[String(issue.path[0])] === undefined ? "is missing" : issue.message}`);
      return;
    }
    if (seen.has(positionKey(parsed.data))) { errors.push(`Row ${line}: ${parsed.data.symbol} at this broker and currency appears twice.`); return; }
    seen.add(positionKey(parsed.data));
    rows.push(parsed.data);
  });
  return { rows, errors: errors.slice(0, 50), ignored };
}

/** Spreadsheet programs run cells that start like a formula, so those get a leading apostrophe. */
export function csvCell(value: string | null): string {
  const text = value ?? "";
  return `"${(FORMULA.test(text) ? `'${text}` : text).replace(/"/g, '""')}"`;
}

export function writeCsv(holdings: Holding[]): string {
  return [CSV_COLUMNS.join(","), ...holdings.map((h) => CSV_COLUMNS.map((c) => csvCell(h[c])).join(","))].join("\n") + "\n";
}

import { createHash } from "node:crypto";
import type postgres from "postgres";
import { z } from "zod";
import { ApiError } from "@/lib/api/errors";
import { loadDailySeries, SeriesError, type SeriesLoader } from "@/lib/market-data/providers/yahoo-series";
import { readCsv } from "./csv";
import { canonical } from "./decimal";
import { exchangeRate, type RateDeps } from "./fx";
import { holdingInput } from "./input";
import { listHoldings, listSnapshots, saveSnapshot, setPositions, write, type Snapshot } from "./store";
import { MAX_HOLDINGS, positionKey, type Holding } from "./types";
import { valueHoldings, type Quote, type Rate, type Valuation } from "./value";

type Sql = ReturnType<typeof postgres>;
export type Deps = RateDeps & { load?: SeriesLoader; now?: Date };

export type PortfolioView = Valuation & {
  as_of: string;
  rates: { from: string; rate: string; source: Rate["source"]; day: string | null }[];
  snapshots: Snapshot[];
  /** Holdings with research on file, as holding id to asset id. */
  research: Record<string, string>;
};

async function quoteFor(symbol: string, load: SeriesLoader): Promise<Quote> {
  try {
    const series = await load(symbol, { years: 1 });
    const last = series.bars.at(-1);
    const price = series.quote?.price ?? last?.raw_close, day = series.quote?.day ?? last?.day;
    return price && day ? { price, currency: series.currency, day } : { error: "Yahoo Finance has no price for this symbol" };
  } catch (error) {
    return { error: error instanceof SeriesError && error.code === "unknown_symbol" ? "Yahoo Finance doesn’t know this symbol" : "Yahoo Finance couldn’t be reached" };
  }
}

const KIND: Record<string, string> = { Equity: "equity", ETF: "equity", Fund: "equity", Crypto: "crypto_asset" };
async function researchOn(sql: Sql, holdings: Holding[]): Promise<Record<string, string>> {
  const symbols = [...new Set(holdings.filter((h) => KIND[h.asset_class]).map((h) => h.symbol.toUpperCase()))];
  const rows = symbols.length ? await sql`
    SELECT DISTINCT ON (upper(l.symbol), a.asset_kind) upper(l.symbol) AS symbol, a.id, a.asset_kind
    FROM assets a JOIN instruments i ON i.asset_id = a.id JOIN listings l ON l.instrument_id = i.id
    WHERE upper(l.symbol) = ANY(${symbols}) AND a.status IS DISTINCT FROM 'reference'
      AND EXISTS (SELECT 1 FROM research_runs rr WHERE rr.asset_id = a.id)
    ORDER BY upper(l.symbol), a.asset_kind, a.created_at` : [];
  return Object.fromEntries(holdings.flatMap((h) => {
    const row = rows.find((r) => r.symbol === h.symbol.toUpperCase() && r.asset_kind === KIND[h.asset_class]);
    return row ? [[h.id, String(row.id)]] : [];
  }));
}

/** Prices the holdings, and records today's figure when every one of them could be counted. */
export async function portfolioView(sql: Sql, currency: string, deps: Deps = {}): Promise<PortfolioView> {
  const load = deps.load ?? loadDailySeries, now = deps.now ?? new Date();
  const holdings = await listHoldings(sql);
  const symbols = [...new Set(holdings.filter((h) => h.asset_class !== "Cash").map((h) => h.symbol))];
  const quotes = new Map(await Promise.all(symbols.map(async (s) => [s, await quoteFor(s, load)] as const)));
  const foreign = [...new Set(holdings.map((h) => h.currency))].filter((c) => c !== currency);
  const rates = new Map(await Promise.all(foreign.map(async (c) => [c, await exchangeRate(c, currency, { load, fetchImpl: deps.fetchImpl })] as const)));
  const valuation = valueHoldings(holdings, quotes, rates, currency);
  if (holdings.length && !valuation.not_counted.length && valuation.total !== null) {
    await saveSnapshot(sql, currency, { day: now.toISOString().slice(0, 10), value: valuation.total, cost: valuation.cost, holdings: holdings.length });
  }
  return {
    ...valuation,
    as_of: now.toISOString(),
    rates: [...rates].flatMap(([from, r]) => (r ? [{ from, rate: (Number(r.rate) / 1e12).toPrecision(6), source: r.source, day: r.day }] : [])),
    snapshots: await listSnapshots(sql, currency),
    research: await researchOn(sql, holdings),
  };
}

const revisionOf = (holdings: Holding[]) => createHash("sha256").update(JSON.stringify(holdings)).digest("hex").slice(0, 32);

export type ImportPreview = {
  errors: string[];
  ignored: string[];
  rows: { symbol: string; broker: string; currency: string; action: "add" | "update" | "same"; before: Holding | null; after: Omit<Holding, "id"> }[];
  revision: string;
};

export async function previewImport(sql: Sql, csv: string): Promise<ImportPreview> {
  const read = readCsv(csv), current = await listHoldings(sql);
  const held = new Map(current.map((h) => [positionKey(h), h]));
  return {
    errors: read.errors, ignored: read.ignored, revision: revisionOf(current),
    rows: read.rows.map((after) => {
      const before = held.get(positionKey(after)) ?? null;
      const same = before && (Object.keys(after) as (keyof typeof after)[]).every((k) => before[k] === after[k]);
      return { symbol: after.symbol, broker: after.broker, currency: after.currency, action: same ? "same" : before ? "update" : "add", before, after };
    }),
  };
}

/** Applies exactly what was previewed, or nothing. */
export async function confirmImport(sql: Sql, csv: string, revision: string) {
  const read = readCsv(csv);
  if (read.errors.length) throw new ApiError(read.errors[0], 400, "INVALID_CSV", { errors: read.errors });
  return write(sql, "import", (current) => {
    if (revisionOf(current) !== revision) throw new ApiError("Your holdings changed since the preview. Preview the file again.", 409, "PREVIEW_STALE");
    return { summary: `Imported ${read.rows.length} row${read.rows.length === 1 ? "" : "s"} from CSV`, changes: setPositions(current, read.rows) };
  });
}

const money = z.string().regex(/^\d{1,15}(\.\d{1,8})?$/);
export const backupSchema = z.object({
  format: z.literal("portfolio-v1"),
  holdings: z.array(holdingInput).max(MAX_HOLDINGS),
  snapshots: z.array(z.object({ day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), currency: z.string().regex(/^[A-Z]{3}$/), value: money,
    cost: money.nullable(), holdings: z.number().int().min(0).max(MAX_HOLDINGS) })).max(5000).default([]),
});

export async function backup(sql: Sql, now = new Date()) {
  const snapshots = await sql`SELECT day::text, currency, value::text, cost::text, holdings FROM portfolio_snapshots ORDER BY day DESC, currency LIMIT 5000`;
  return {
    format: "portfolio-v1" as const,
    exported_at: now.toISOString(),
    holdings: (await listHoldings(sql)).map((h) => ({ symbol: h.symbol, name: h.name, broker: h.broker, currency: h.currency, asset_class: h.asset_class,
      quantity: h.quantity, unit_cost: h.unit_cost, manual_price: h.manual_price, priced_on: h.priced_on })),
    snapshots: snapshots.map((r) => ({ day: String(r.day), currency: String(r.currency), value: String(r.value), cost: r.cost === null ? null : String(r.cost), holdings: Number(r.holdings) })),
  };
}

/** Replaces the holdings with the backup's (one change, so it can be undone) and fills in missing history days. */
export async function restore(sql: Sql, raw: unknown) {
  const data = backupSchema.parse(raw);
  if (new Set(data.holdings.map(positionKey)).size !== data.holdings.length) throw new ApiError("The backup lists a position twice.", 400, "INVALID_BACKUP");
  const result = await write(sql, "restore", (current) => ({ summary: `Restored a backup of ${data.holdings.length} holdings`,
    changes: setPositions(current, data.holdings.map((h) => ({ ...h, quantity: canonical(h.quantity)! })), true) }));
  for (const s of data.snapshots) {
    await sql`INSERT INTO portfolio_snapshots (day, currency, value, cost, holdings) VALUES (${s.day}::text::date, ${s.currency}, ${s.value}, ${s.cost}, ${s.holdings})
      ON CONFLICT (day, currency) DO NOTHING`;
  }
  return result;
}


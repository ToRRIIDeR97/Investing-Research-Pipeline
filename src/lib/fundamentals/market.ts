// Price, price history and the exchange rate from Yahoo Finance, in the listing's major currency unit.
import { listingUnit } from "@/lib/quant/benchmarks";
import { identityFetchers, type IdentityDeps } from "./identity";

export type Market = {
  /** Listing currency, after turning pence, cents and agorot into the major unit. */
  currency: string;
  price: number;
  day: string;
  high52: number | null;
  low52: number | null;
  closes: { day: string; close: number }[];
  splits: { day: string; factor: number }[];
  /** Units of the listing currency for one unit of the statements' currency; null when they match or none was found. */
  fx: { from: string; to: string; rate: number; day: string } | null;
  /** True when the currencies differ and no rate could be read: then nothing per share can be worked out. */
  fxMissing: boolean;
};

const isoDay = (seconds: number) => new Date(seconds * 1000).toISOString().slice(0, 10);
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

async function chart(symbol: string, range: string, fetchImpl: typeof fetch) {
  const response = await fetchImpl(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=${range}&interval=1mo&events=split`,
    { headers: { "User-Agent": "Mozilla/5.0" } });
  if (!response.ok) throw new Error(`Yahoo chart returned ${response.status}`);
  const result = ((await response.json()) as any)?.chart?.result?.[0];
  if (!result?.meta) throw new Error("Yahoo chart had no result");
  return result;
}

export function parseChart(result: any): Omit<Market, "fx" | "fxMissing"> | null {
  const meta = result?.meta ?? {};
  const unit = listingUnit(meta.currency);
  if (!unit || !finite(meta.regularMarketPrice) || meta.regularMarketPrice <= 0 || !finite(meta.regularMarketTime)) return null;
  const scaled = (v: unknown) => (finite(v) ? v * unit.factor : null);
  const times: unknown[] = result.timestamp ?? [], values: unknown[] = result.indicators?.quote?.[0]?.close ?? [];
  const closes = times.flatMap((t, i) => (finite(t) && finite(values[i]) && (values[i] as number) > 0 ? [{ day: isoDay(t), close: (values[i] as number) * unit.factor }] : []));
  const splits = Object.values((result.events?.splits ?? {}) as Record<string, any>).flatMap((s) =>
    finite(s?.date) && finite(s?.numerator) && finite(s?.denominator) && s.denominator > 0 && s.numerator > 0 ? [{ day: isoDay(s.date), factor: s.numerator / s.denominator }] : []);
  return { currency: unit.currency, price: meta.regularMarketPrice * unit.factor, day: isoDay(meta.regularMarketTime),
    high52: scaled(meta.fiftyTwoWeekHigh), low52: scaled(meta.fiftyTwoWeekLow), closes, splits };
}

/** A price history on its own, for indices and exchange rates. Null when Yahoo has none. */
export async function marketChart(symbol: string, range: string, fetchImpl: typeof fetch) {
  return parseChart(await chart(symbol, range, fetchImpl).catch(() => null));
}

/** Null when Yahoo has no price for the symbol. */
export async function loadMarket(symbol: string, statementsCurrency: string, deps: IdentityDeps = {}): Promise<Market | null> {
  const { yahoo } = identityFetchers(deps);
  const parsed = await marketChart(symbol, "10y", yahoo);
  if (!parsed) return null;
  if (statementsCurrency === parsed.currency) return { ...parsed, fx: null, fxMissing: false };
  const pair = await marketChart(`${statementsCurrency}${parsed.currency}=X`, "5d", yahoo);
  return pair
    ? { ...parsed, fx: { from: statementsCurrency, to: parsed.currency, rate: pair.price, day: pair.day }, fxMissing: false }
    : { ...parsed, fx: null, fxMissing: true };
}

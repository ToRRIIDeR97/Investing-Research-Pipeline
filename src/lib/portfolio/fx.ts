// Today's exchange rate: Yahoo Finance first, then Frankfurter (European Central Bank reference rates).
import { fetchCapped } from "@/lib/net";
import { loadDailySeries, type SeriesLoader } from "@/lib/market-data/providers/yahoo-series";
import { fromNumber, pow10, RATE_PLACES, roundDiv } from "./decimal";
import type { Rate } from "./value";

export const FRANKFURTER_URL = "https://api.frankfurter.dev/v1/latest";
const ONE = pow10(RATE_PLACES);

export type RateDeps = { load?: SeriesLoader; fetchImpl?: typeof fetch };

async function yahooPair(from: string, to: string, load: SeriesLoader): Promise<{ price: number; day: string } | null> {
  try {
    const series = await load(`${from}${to}=X`, { years: 1 });
    const last = series.bars.at(-1);
    const price = series.quote?.price ?? last?.raw_close, day = series.quote?.day ?? last?.day;
    return price && price > 0 && price < 1e7 && day ? { price, day } : null;
  } catch { return null; }
}

async function fromYahoo(from: string, to: string, load: SeriesLoader): Promise<Rate | null> {
  const direct = await yahooPair(from, to, load);
  // A very small quoted rate carries few figures, so the inverse pair is used instead when it exists.
  if (direct && direct.price >= 0.01) return { rate: fromNumber(direct.price, RATE_PLACES)!, source: "Yahoo Finance", day: direct.day };
  const inverse = await yahooPair(to, from, load);
  if (inverse) return { rate: roundDiv(ONE * ONE, fromNumber(inverse.price, RATE_PLACES)!), source: "Yahoo Finance", day: inverse.day };
  return direct ? { rate: fromNumber(direct.price, RATE_PLACES)!, source: "Yahoo Finance", day: direct.day } : null;
}

async function fromFrankfurter(from: string, to: string, fetchImpl: typeof fetch): Promise<Rate | null> {
  try {
    const response = await fetchImpl(`${FRANKFURTER_URL}?base=${from}&symbols=${to}`);
    if (!response.ok) return null;
    const body = await response.json() as { base?: string; date?: string; rates?: Record<string, number> };
    const value = body.rates?.[to];
    if (body.base !== from || typeof value !== "number" || !(value > 0) || value >= 1e7) return null;
    const rate = fromNumber(value, RATE_PLACES);
    return rate ? { rate, source: "Frankfurter", day: /^\d{4}-\d{2}-\d{2}$/.test(body.date ?? "") ? body.date! : null } : null;
  } catch { return null; }
}

const boundedFetch: typeof fetch = (input, init) => fetchCapped(String(input), init, { timeoutMs: 20_000, maxBytes: 100_000 });

export async function exchangeRate(from: string, to: string, deps: RateDeps = {}): Promise<Rate | null> {
  if (from === to) return { rate: ONE, source: "same currency", day: null };
  if (!/^[A-Z]{3}$/.test(from) || !/^[A-Z]{3}$/.test(to)) return null;
  return (await fromYahoo(from, to, deps.load ?? loadDailySeries)) ?? fromFrankfurter(from, to, deps.fetchImpl ?? boundedFetch);
}

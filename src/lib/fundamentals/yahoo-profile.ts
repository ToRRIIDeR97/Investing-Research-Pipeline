// Name, sector and listing facts from Yahoo. None of this is a statement line.
import { searchListedCompanies } from "@/lib/market-data/company-search";
import { readCapped } from "@/lib/net";

export type YahooProfile = { name: string | null; sector: string | null; industry: string | null; instrumentType: string | null; currency: string | null };

async function chartMeta(symbol: string, fetchImpl: typeof fetch): Promise<Record<string, unknown> | null> {
  const response = await fetchImpl(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=1d&interval=1d`,
    { headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json" }, signal: AbortSignal.timeout(10_000) });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Yahoo Finance returned ${response.status}`);
  const body = JSON.parse(new TextDecoder().decode(await readCapped(response, 1_000_000)));
  return body?.chart?.result?.[0]?.meta ?? null;
}

export async function yahooProfile(symbol: string, fetchImpl: typeof fetch): Promise<{ profile: YahooProfile; failed: boolean }> {
  const [hits, meta] = await Promise.allSettled([
    searchListedCompanies(symbol, fetchImpl, { international: true, withQuotes: false }),
    chartMeta(symbol, fetchImpl),
  ]);
  const hit = hits.status === "fulfilled" ? hits.value.find((h) => h.symbol === symbol) : undefined;
  const info = meta.status === "fulfilled" ? meta.value : null;
  const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 200) : null);
  return {
    profile: {
      name: hit?.name ?? text(info?.longName) ?? text(info?.shortName),
      sector: hit?.sector ?? null, industry: hit?.industry ?? null,
      instrumentType: text(info?.instrumentType)?.toUpperCase() ?? null,
      currency: text(info?.currency),
    },
    failed: hits.status === "rejected" && meta.status === "rejected",
  };
}

import { createYahooMarketDataProvider } from "@/lib/market-data/providers/yahoo";
import { normalizeDailyBars, timedFetch } from "@/lib/market-data/price-history";
import { deterministicBars } from "@/lib/market-data/providers/mock";
import type { SignalMarket } from "./evaluate";

export const MARKET_SYMBOL = "SPY";
const YEARS = 6;
const SECTOR_ETFS: Record<string, string> = {
  "information technology": "XLK", technology: "XLK", "communication services": "XLC",
  "consumer discretionary": "XLY", "consumer cyclical": "XLY", "consumer staples": "XLP", "consumer defensive": "XLP",
  "health care": "XLV", healthcare: "XLV", industrials: "XLI", energy: "XLE", materials: "XLB", "basic materials": "XLB",
  utilities: "XLU", "real estate": "XLRE", financials: "XLF", "financial services": "XLF",
};

export const sectorEtf = (sector: string | null | undefined, bank = false): string | null => SECTOR_ETFS[String(sector ?? "").trim().toLowerCase()] ?? (bank ? "XLF" : null);

export async function loadSignalMarket(symbol: string, sectorSymbol: string | null, end: Date, options: { synthetic?: boolean; fetchImpl?: typeof fetch } = {}): Promise<SignalMarket> {
  if (options.synthetic) return { asset: deterministicBars(symbol, 11, 2200), sector: sectorSymbol ? deterministicBars(sectorSymbol, 35, 2200) : null,
    market: deterministicBars(MARKET_SYMBOL, 75, 2200), sectorSymbol, marketSymbol: MARKET_SYMBOL };
  const start = new Date(end);
  start.setUTCFullYear(start.getUTCFullYear() - YEARS);
  const provider = createYahooMarketDataProvider(options.fetchImpl ?? timedFetch);
  const history = (ticker: string) => provider.getPriceHistory(ticker, start, end, "1d").catch(() => provider.getPriceHistory(ticker, start, end, "1d"))
    .then((bars) => normalizeDailyBars(bars, end));
  const [asset, market, sector] = await Promise.all([history(symbol), history(MARKET_SYMBOL), sectorSymbol ? history(sectorSymbol) : Promise.resolve(null)]);
  return { asset, sector, market, sectorSymbol, marketSymbol: MARKET_SYMBOL };
}

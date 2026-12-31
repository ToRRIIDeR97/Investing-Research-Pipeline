export type Benchmark = { symbol: string; name: string };

export const US_BENCHMARK: Benchmark = { symbol: "^GSPC", name: "S&P 500" };

const BY_SUFFIX: Record<string, Benchmark> = {
  JK: { symbol: "^JKSE", name: "Jakarta Composite" },
  L: { symbol: "^FTSE", name: "FTSE 100" },
  T: { symbol: "^N225", name: "Nikkei 225" },
  HK: { symbol: "^HSI", name: "Hang Seng" },
  TO: { symbol: "^GSPTSE", name: "S&P/TSX Composite" },
  V: { symbol: "^GSPTSE", name: "S&P/TSX Composite" },
  AX: { symbol: "^AXJO", name: "S&P/ASX 200" },
  SI: { symbol: "^STI", name: "Straits Times" },
  NS: { symbol: "^NSEI", name: "Nifty 50" },
  BO: { symbol: "^BSESN", name: "BSE Sensex" },
  DE: { symbol: "^GDAXI", name: "DAX" },
  F: { symbol: "^GDAXI", name: "DAX" },
  PA: { symbol: "^FCHI", name: "CAC 40" },
  AS: { symbol: "^AEX", name: "AEX" },
  MI: { symbol: "FTSEMIB.MI", name: "FTSE MIB" },
  MC: { symbol: "^IBEX", name: "IBEX 35" },
  SW: { symbol: "^SSMI", name: "SMI" },
  ST: { symbol: "^OMX", name: "OMX Stockholm 30" },
  KS: { symbol: "^KS11", name: "KOSPI" },
  KQ: { symbol: "^KQ11", name: "KOSDAQ" },
  TW: { symbol: "^TWII", name: "Taiwan Weighted" },
  SS: { symbol: "000001.SS", name: "SSE Composite" },
  SZ: { symbol: "399001.SZ", name: "Shenzhen Component" },
  KL: { symbol: "^KLSE", name: "FTSE Bursa Malaysia KLCI" },
  BK: { symbol: "^SET.BK", name: "SET" },
  SA: { symbol: "^BVSP", name: "Ibovespa" },
  MX: { symbol: "^MXX", name: "IPC Mexico" },
  NZ: { symbol: "^NZ50", name: "S&P/NZX 50" },
};

export function listingUnit(code: string | null | undefined): { currency: string; factor: number } | null {
  const c = (code ?? "").trim();
  const minor: Record<string, string> = { GBp: "GBP", GBX: "GBP", ZAc: "ZAR", ZAC: "ZAR", ILA: "ILS" };
  if (minor[c]) return { currency: minor[c], factor: 0.01 };
  return /^[A-Za-z]{3}$/.test(c) ? { currency: c.toUpperCase(), factor: 1 } : null;
}

export function exchangeSuffix(ticker: string): string | null {
  const m = /\.([A-Z]{1,3})$/.exec(ticker.trim().toUpperCase());
  return m ? m[1] : null;
}

export const BENCHMARK_SUFFIXES: readonly string[] = Object.keys(BY_SUFFIX);

export function isInternationalTicker(ticker: string): boolean {
  const suffix = exchangeSuffix(ticker);
  return !!suffix && suffix in BY_SUFFIX;
}

export function benchmarkFor(ticker: string): Benchmark {
  const suffix = exchangeSuffix(ticker);
  return (suffix && BY_SUFFIX[suffix]) || US_BENCHMARK;
}

// Shared route helpers for the market pages: symbol checking and turning price errors into responses.
import { ApiError, handleApiError } from "@/lib/api/errors";
import { normalizeSymbol, SeriesError } from "@/lib/market-data/providers/yahoo-series";

export function requireSymbol(raw: string): string {
  let text = raw;
  try { text = decodeURIComponent(raw); } catch { /* reported below */ }
  const symbol = normalizeSymbol(text);
  if (!symbol) throw new ApiError("That isn’t a symbol Yahoo Finance uses.", 400, "INVALID_SYMBOL");
  return symbol;
}

export function handleMarketError(error: unknown) {
  if (error instanceof SeriesError) {
    return handleApiError(new ApiError(error.message, error.code === "unknown_symbol" ? 404 : 502, error.code.toUpperCase()));
  }
  return handleApiError(error);
}

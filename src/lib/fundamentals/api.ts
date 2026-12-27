import { z } from "zod";
import { ApiError } from "@/lib/api/errors";
import { TICKER_PATTERN } from "@/lib/quant/ticker";
import { FILING_SOURCES, FundamentalsError } from "./contracts";

export function securitySymbol(raw: string): string {
  let symbol: string;
  try { symbol = decodeURIComponent(raw).trim().toUpperCase(); } catch { throw new ApiError("The ticker in the address is not valid.", 400, "INVALID_TICKER"); }
  if (!TICKER_PATTERN.test(symbol)) throw new ApiError("The ticker in the address is not valid.", 400, "INVALID_TICKER");
  return symbol;
}

export const identityChoice = z.strictObject({ filing_source: z.enum(FILING_SOURCES), entity_id: z.string().min(1).max(64) });

const STATUS: Record<FundamentalsError["code"], number> = { invalid_symbol: 400, not_equity: 422, no_statements: 404, upstream_unavailable: 503 };

export function asApiError(error: unknown): unknown {
  if (!(error instanceof FundamentalsError)) return error;
  return new ApiError(error.message, STATUS[error.code], error.code.toUpperCase(), { attempts: error.attempts });
}

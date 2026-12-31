"use client";
import { createContext, useContext } from "react";

export const QuantCurrency = createContext<string>("USD");

const formatters = new Map<string, Intl.NumberFormat>();
function formatter(currency: string, digits: number): Intl.NumberFormat {
  const key = `${currency}:${digits}`;
  let f = formatters.get(key);
  if (!f) {
    // Many currencies shorten to a bare "$"; only US dollars keep it (MX$, HK$, CA$ and so on).
    const narrow = (display: "narrowSymbol" | "symbol") => new Intl.NumberFormat("en-US", { style: "currency", currency, currencyDisplay: display }).format(0);
    try {
      const currencyDisplay = currency !== "USD" && narrow("narrowSymbol").startsWith("$") ? "symbol" : "narrowSymbol";
      f = new Intl.NumberFormat("en-US", { style: "currency", currency, currencyDisplay, minimumFractionDigits: digits, maximumFractionDigits: digits });
    } catch { f = new Intl.NumberFormat("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits }); }
    formatters.set(key, f);
  }
  return f;
}

export function formatMoney(v: number | null | undefined, currency = "USD", compact = false): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  const a = Math.abs(v);
  const digits = compact ? (a >= 100 ? 0 : 2) : a >= 1000 && currency !== "USD" ? 0 : 2;
  return `${v < 0 ? "−" : ""}${formatter(currency || "USD", digits).format(a)}`;
}

export function useMoney(compact = false): (v: number | null | undefined) => string {
  const currency = useContext(QuantCurrency);
  return (v) => formatMoney(v, currency, compact);
}

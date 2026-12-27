import type { MetricUnit } from "./metrics";

export const MISSING = "—";
export type Scale = "m" | "bn";
const SYMBOLS: Record<string, string> = { USD: "$", EUR: "€", GBP: "£", JPY: "¥", INR: "₹", KRW: "₩", CAD: "C$", AUD: "A$", BRL: "R$", HKD: "HK$" };

export const symbolOf = (currency: string) => SYMBOLS[currency] ?? `${currency} `;
const sign = (v: number) => (v < 0 ? "−" : "");
const fixed = (v: number, digits: number) => { const text = Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits }); return `${/[1-9]/.test(text) ? sign(v) : ""}${text}`; };

function scaled(v: number): string {
  const a = Math.abs(v);
  for (const [size, suffix] of [[1e12, "tn"], [1e9, "bn"], [1e6, "m"], [1e3, "k"]] as const) if (a >= size * 0.9995) return `${(a / size).toFixed(a >= size * 100 ? 0 : a >= size * 10 ? 1 : 2)}${suffix}`;
  return a.toLocaleString("en-US", { maximumFractionDigits: 0 });
}
export const bigMoney = (v: number | null | undefined, currency = "USD") => (v === null || v === undefined || !Number.isFinite(v) ? MISSING : `${sign(v)}${symbolOf(currency)}${scaled(v)}`);

export function formatValue(unit: MetricUnit, v: number | null | undefined, currency = "USD"): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return MISSING;
  switch (unit) {
    case "money": return bigMoney(v, currency);
    case "perShare": { const text = fixed(v, Math.abs(v) >= 1000 ? 0 : 2); return text.startsWith("−") ? `−${symbolOf(currency)}${text.slice(1)}` : `${symbolOf(currency)}${text}`; }
    case "pct": return `${fixed(v * 100, 1)}%`;
    case "times": return `${fixed(v, 1)}×`;
    case "times2": return `${fixed(v, 2)}×`;
    case "number": return v.toLocaleString("en-US", { maximumFractionDigits: Math.abs(v) >= 1000 ? 0 : 2 }).replace("-", "−");
    case "days": return fixed(v, 0);
    case "score": return `${v.toFixed(0)} of 9`;
    case "shares": case "count": return `${sign(v)}${scaled(v)}`;
  }
}

export function formatCell(unit: MetricUnit, v: number | null | undefined, scale: Scale, currency = "USD"): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return MISSING;
  if (unit === "money" || unit === "shares") {
    if (scale === "bn") return fixed(v / 1e9, 2);
    const millions = v / 1e6;
    return fixed(millions, Math.abs(millions) < 100 && Math.abs(millions) >= 0.05 ? 1 : 0);
  }
  if (unit === "perShare") return fixed(v, 2);
  return formatValue(unit, v, currency);
}

export const formatPercent = (v: number | null | undefined, digits = 1) => (v === null || v === undefined || !Number.isFinite(v) ? MISSING : `${fixed(v * 100, digits)}%`);
export const formatAxis = (unit: MetricUnit, v: number, currency = "USD") => (unit === "money" && v === 0 ? `${symbolOf(currency)}0` : formatValue(unit, v, currency).replace(/\.0+(?=[a-z%×])/, "").replace(/(\.\d*[1-9])0+(?=[a-z])/, "$1"));
export const scaleLabel = (scale: Scale, currency: string) => `${currency === "USD" ? "US$" : currency} ${scale === "bn" ? "billions" : "millions"}`;

// The measures a screen can use. Safe to import in the browser.
export type MetricUnit = "money" | "price" | "number" | "percent" | "score";
export type MetricInfo = { label: string; unit: MetricUnit; better: "higher" | "lower" | null; negativeWorst?: boolean };

export const METRICS = {
  score: { label: "Score", unit: "score", better: "higher" },
  market_cap: { label: "Market value (US$)", unit: "money", better: null },
  price: { label: "Price", unit: "price", better: null },
  pe: { label: "P/E", unit: "number", better: "lower", negativeWorst: true },
  ps: { label: "Price to sales", unit: "number", better: "lower" },
  pb: { label: "Price to book", unit: "number", better: "lower", negativeWorst: true },
  ev_ebitda: { label: "Value to EBITDA", unit: "number", better: "lower", negativeWorst: true },
  pfcf: { label: "Price to free cash flow", unit: "number", better: "lower", negativeWorst: true },
  peg: { label: "PEG", unit: "number", better: "lower", negativeWorst: true },
  dividend_yield: { label: "Dividend yield", unit: "percent", better: "higher" },
  payout_ratio: { label: "Payout ratio", unit: "percent", better: "lower", negativeWorst: true },
  roe: { label: "Return on equity", unit: "percent", better: "higher" },
  roic: { label: "Return on invested capital", unit: "percent", better: "higher" },
  gross_margin: { label: "Gross margin", unit: "percent", better: "higher" },
  operating_margin: { label: "Operating margin", unit: "percent", better: "higher" },
  net_margin: { label: "Net margin", unit: "percent", better: "higher" },
  fcf_margin: { label: "Free cash flow margin", unit: "percent", better: "higher" },
  debt_to_equity: { label: "Debt to equity", unit: "number", better: "lower" },
  current_ratio: { label: "Current ratio", unit: "number", better: "higher" },
  interest_cover: { label: "Interest cover", unit: "number", better: "higher" },
  revenue_growth: { label: "Revenue growth", unit: "percent", better: "higher" },
  earnings_growth: { label: "Earnings growth", unit: "percent", better: "higher" },
  sbc_to_revenue: { label: "Share pay to revenue", unit: "percent", better: "lower" },
  buyback_yield: { label: "Buyback yield", unit: "percent", better: "higher" },
  beta: { label: "Beta", unit: "number", better: null },
  week52_position: { label: "Place in 52-week range", unit: "percent", better: null },
  turnaround: { label: "Turnaround score", unit: "number", better: "higher" },
  red_flags: { label: "Accounting red flags", unit: "score", better: "lower" },
} as const satisfies Record<string, MetricInfo>;

export type MetricKey = keyof typeof METRICS;
export const METRIC_KEYS = Object.keys(METRICS) as MetricKey[];
export const metricInfo = (key: MetricKey): MetricInfo => METRICS[key];
export type Values = Partial<Record<MetricKey, number | null>>;

export function formatMetric(key: MetricKey, value: number | null | undefined, currency?: string | null): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  const { unit } = metricInfo(key);
  if (unit === "percent") return `${(value * 100).toFixed(1)}%`;
  if (unit === "money") return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 1 }).format(value);
  if (unit === "price") return currency ? new Intl.NumberFormat("en-US", { style: "currency", currency }).format(value) : value.toFixed(2);
  if (unit === "score") return key === "score" ? value.toFixed(1) : Math.round(value).toString();
  return value.toFixed(key === "debt_to_equity" || key === "current_ratio" || key === "beta" || key === "peg" ? 2 : 1);
}

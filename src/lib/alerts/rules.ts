export const ALERT_METRICS = ["price", "day_change", "pe", "rsi", "score"] as const;
export type AlertMetric = (typeof ALERT_METRICS)[number];
export const METRIC_NAMES: Record<AlertMetric, string> = { price: "Price", day_change: "Day’s change, %", pe: "P/E", rsi: "RSI (14 days)", score: "Screener score (0–5)" };
export const FROM_SCREENER: AlertMetric[] = ["pe", "score"];
export const MAX_ALERTS = 100;
export const CHECK_EVERY_MS = 15 * 60_000;

export type Alert = {
  id: string; symbol: string; metric: AlertMetric; direction: "above" | "below"; threshold: number;
  is_active: boolean; last_value: number | null; checked_at: string | null; triggered_at: string | null; dismissed_at: string | null;
  /** Why there is no value. */
  note: string | null;
};

export const fires = (direction: "above" | "below", value: number | null, threshold: number) =>
  value !== null && Number.isFinite(value) && (direction === "above" ? value > threshold : value < threshold);

export const describe = (a: Pick<Alert, "symbol" | "metric" | "direction" | "threshold">) =>
  `${a.symbol}: ${METRIC_NAMES[a.metric]} ${a.direction} ${a.threshold}`;

import { gapPct } from "@/lib/ui/chart-math";

export type PriceNow = { price: number; day: string; currency: string };
type Split = { ex_day: string };

/**
 * The latest stored close, when it can be set against a report's values. Null when it isn't newer than the
 * report's own price, is in another currency, or the shares split since (the values are on the old share count).
 */
export function priceSince(latest: PriceNow | null, report: { day: string | null; currency: string }, splits: readonly Split[]): PriceNow | null {
  if (!latest || !report.day || !(latest.price > 0) || latest.currency !== report.currency || latest.day <= report.day) return null;
  return splits.some((s) => s.ex_day > report.day! && s.ex_day <= latest.day) ? null : latest;
}

type Priced = { price: number | null; price_date: string | null; values: { base: number | null } };
/** The price to compare a report's value with: the newest usable one, else the report's own. */
export function comparedPrice(snapshot: Priced, now: PriceNow | null | undefined) {
  const price = now?.price ?? snapshot.price;
  return { price, day: now?.day ?? snapshot.price_date, gap: gapPct(snapshot.values.base, price), newer: Boolean(now) };
}

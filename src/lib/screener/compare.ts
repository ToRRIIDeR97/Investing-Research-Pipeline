import { metricInfo, type MetricKey } from "./fields";

/** Which columns hold the better figure; none when fewer than two can be compared or all are equal. */
export function bestOf(metric: MetricKey, values: (number | null)[]): Set<number> {
  const { better, negativeWorst } = metricInfo(metric);
  if (!better) return new Set();
  const good = values.map((v) => (v === null || (negativeWorst && v < 0) ? null : better === "lower" ? -v : v));
  const known = good.filter((v): v is number => v !== null);
  if (values.filter((v) => v !== null).length < 2 || !known.length) return new Set();
  const top = Math.max(...known);
  const winners = new Set(good.flatMap((v, i) => (v === top ? [i] : [])));
  return winners.size === values.filter((v) => v !== null).length ? new Set() : winners;
}

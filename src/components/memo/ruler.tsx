import { sharePrice } from "@/lib/research/reporting/display";
import styles from "./article.module.css";

type Values = { bear: number | null; base: number | null; bull: number | null };

export function Ruler({ values, price, currency }: { values: Values; price: number | null; currency: string }) {
  const known = [values.bear, values.base, values.bull, price].filter((v): v is number => v !== null);
  if (values.base === null || known.length < 2) return null;
  const low = Math.min(...known), high = Math.max(...known), pad = (high - low || Math.abs(high) || 1) * 0.08;
  const at = (v: number) => ((v - low + pad) / (high - low + pad * 2)) * 100;
  const side = (x: number, other: number | null) => (x < 12 || (other !== null && Math.abs(x - other) < 24 && x < other) ? (x < 12 ? "start" : "end") : x > 88 || (other !== null && Math.abs(x - other) < 24) ? (x > 88 ? "end" : "start") : "mid");
  const base = at(values.base), market = price === null ? null : at(price), from = values.bear === null ? base : at(values.bear), to = values.bull === null ? base : at(values.bull);
  const mark = (v: number, name: string, x: number, align: string, below?: boolean) => <span className={styles.mark} data-align={align} data-below={below ? "" : undefined} style={{ left: `${x}%` }}><b>{sharePrice(v, currency)}</b> {name}</span>;
  return <div className={styles.ruler} role="img" aria-label={`Worst case ${sharePrice(values.bear, currency)}, base case ${sharePrice(values.base, currency)}, best case ${sharePrice(values.bull, currency)}${price === null ? "" : `, price ${sharePrice(price, currency)}`}.`}>
    <i className={styles.track} /><i className={styles.range} style={{ left: `${Math.min(from, to)}%`, width: `${Math.abs(to - from)}%` }} />
    <i className={styles.baseDot} style={{ left: `${base}%` }} />{market === null ? null : <i className={styles.priceTick} style={{ left: `${market}%` }} />}
    {mark(values.base, "base", base, side(base, market))}
    {price === null || market === null ? null : mark(price, "price", market, side(market, base))}
    {values.bear === null ? null : mark(values.bear, "worst", from, side(from, to), true)}
    {values.bull === null ? null : mark(values.bull, "best", to, side(to, from), true)}
  </div>;
}

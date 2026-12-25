import { sharePrice } from "@/lib/research/reporting/display";
import styles from "./article.module.css";
import { useWidth } from "@/components/ui/use-width";

type Values = { bear: number | null; base: number | null; bull: number | null };

export function Ruler({ values, price, currency }: { values: Values; price: number | null; currency: string }) {
  const [ref, width] = useWidth(600);
  const known = [values.bear, values.base, values.bull, price].filter((v): v is number => v !== null);
  if (values.base === null || known.length < 2) return null;
  const low = Math.min(...known), high = Math.max(...known), pad = (high - low || Math.abs(high) || 1) * 0.08;
  const at = (v: number) => ((v - low + pad) / (high - low + pad * 2)) * 100;
  const base = at(values.base), market = price === null ? null : at(price), from = values.bear === null ? base : at(values.bear), to = values.bull === null ? base : at(values.bull);
  const place = (items: { v: number; name: string; x: number }[], below?: boolean) => {
    const sized = items.map((item) => { const text = `${sharePrice(item.v, currency)} ${item.name}`, size = text.length * 7 + 4; return { ...item, size, left: Math.min(Math.max(0, (item.x / 100) * width - size / 2), Math.max(0, width - size)) }; }).sort((m, n) => m.x - n.x);
    const [one, two] = sized;
    let stacked = false;
    if (two && two.left < one.left + one.size + 10) {
      const need = one.size + two.size + 10;
      if (need > width) stacked = true;
      else { one.left = Math.min(Math.max(0, ((one.x + two.x) / 200) * width - need / 2), width - need); two.left = one.left + one.size + 10; }
    }
    return sized.map((item, i) => <span key={item.name} className={styles.mark} data-below={below ? "" : undefined} data-stacked={stacked && i ? "" : undefined} style={{ left: item.left }}><b>{sharePrice(item.v, currency)}</b> {item.name}</span>);
  };
  return <div ref={ref} className={styles.ruler} role="img" aria-label={`Worst case ${sharePrice(values.bear, currency)}, base case ${sharePrice(values.base, currency)}, best case ${sharePrice(values.bull, currency)}${price === null ? "" : `, price ${sharePrice(price, currency)}`}.`}>
    <i className={styles.track} /><i className={styles.range} style={{ left: `${Math.min(from, to)}%`, width: `${Math.abs(to - from)}%` }} />
    <i className={styles.baseDot} style={{ left: `${base}%` }} />{market === null ? null : <i className={styles.priceTick} style={{ left: `${market}%` }} />}
    {place([{ v: values.base, name: "base", x: base }, ...(price === null || market === null ? [] : [{ v: price, name: "price", x: market }])])}
    {place([...(values.bear === null ? [] : [{ v: values.bear, name: "worst", x: from }]), ...(values.bull === null ? [] : [{ v: values.bull, name: "best", x: to }])], true)}
  </div>;
}

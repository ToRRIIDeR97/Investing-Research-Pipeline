"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Card, Segmented } from "@/components/ui/primitives";
import { InlineLoading } from "@/components/ui/loading";
import { DataTable, kit, LineChart, type Column } from "@/components/kit/kit";
import { COMPARE } from "@/components/ui/palette";
import ui from "@/components/research-ui.module.css";
import type { CompareResult } from "@/lib/markets/compare";
import { change, dayText, number, percent, ratio } from "./format";
import { useJson } from "./use-json";
import styles from "./markets.module.css";

const RANGES = ["6M", "1Y", "3Y", "5Y"] as const;
const LINES = ["Percent", "Price"] as const;
const MAX = 8;
const colors = [...COMPARE, "var(--navy)", "var(--ink-3)", "var(--sage)"];
type Item = CompareResult["items"][number];

const columns: Column<Item>[] = [
  { key: "symbol", label: "Symbol", cell: (r) => <div className={kit.who}><span><b>{r.symbol}</b><small>{r.name}</small></span></div> },
  { key: "change", label: "Change", cell: (r) => change(r.change), sort: (r) => r.change },
  { key: "vol", label: "Volatility a year", cell: (r) => percent(r.volatility), sort: (r) => r.volatility },
  { key: "sharpe", label: "Sharpe ratio", cell: (r) => ratio(r.sharpe), sort: (r) => r.sharpe },
  { key: "fall", label: "Worst fall", cell: (r) => change(r.max_drawdown), sort: (r) => r.max_drawdown },
];

export function Compare({ initial }: { initial: string }) {
  const [text, setText] = useState(initial);
  const [symbols, setSymbols] = useState(initial);
  const [range, setRange] = useState<(typeof RANGES)[number]>("1Y");
  const [lines, setLines] = useState<(typeof LINES)[number]>("Percent");
  const router = useRouter();
  const { data, error, loading, reload } = useJson<CompareResult>(symbols ? `/api/markets/compare?symbols=${encodeURIComponent(symbols)}&range=${range}` : null);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const list = [...new Set(text.toUpperCase().split(/[\s,]+/).filter(Boolean))].slice(0, MAX).join(",");
    setSymbols(list); setText(list);
    router.replace(`/markets?view=compare&symbols=${encodeURIComponent(list)}`, { scroll: false });
  };
  return <div className={kit.stack}>
    <Card title="Symbols to compare" action={<Segmented label="Range" options={RANGES} value={range} onChange={setRange} />}>
      <form className={styles.form} onSubmit={submit}>
        <input className={styles.input} aria-label="Symbols, up to eight" placeholder="Up to 8 symbols, for example VOO, 7203.T, BTC-USD" value={text} onChange={(e) => setText(e.target.value)} maxLength={200} />
        <button type="submit" className={ui.primary} disabled={!text.trim()}>Compare</button>
      </form>
    </Card>
    {!symbols ? <Card><p className={ui.empty}>Type the symbols as Yahoo Finance writes them, then press Compare.</p></Card>
      : error ? <p className={ui.error} role="alert">{error}<button onClick={reload}>Try again</button></p>
      : !data ? <Card><InlineLoading label="Loading prices" lines={4} /></Card>
      : <>
        {data.dropped.map((d) => <p key={d.symbol} className={ui.error} role="status">{d.reason}</p>)}
        {!data.items.length ? <Card><p className={ui.empty}>These symbols don’t share 60 days of prices in this range, so there’s nothing to compare.</p></Card> : <>
          <Card title={lines === "Percent" ? "Change since the start" : "Price"} action={<Segmented label="Chart lines" options={LINES} value={lines} onChange={setLines} />}>
            <LineChart label="Compared prices" format={lines === "Percent" ? (v) => `${Math.round(v * 100)}%` : (v) => number(v, v >= 100 ? 0 : 2)}
              series={data.items.map((i, k) => ({ name: lines === "Price" ? `${i.symbol} (${i.currency})` : i.symbol, color: colors[k], points: lines === "Percent" ? i.percent : i.price }))} />
            <p className={kit.note}>{data.shared_days} shared days, {dayText(data.from)} to {dayText(data.to)}. Adjusted for dividends, each in its own currency.{loading ? " Updating…" : ""}</p>
          </Card>
          <Card title="Figures" flush><DataTable label="Compared figures" columns={columns} rows={data.items} rowKey={(r) => r.symbol} />
            <div className={kit.foot}><span>Sharpe ratio assumes a 0% risk-free rate.</span></div></Card>
          {data.correlation.symbols.length > 1 && <Card title="How closely they move together" flush>
            <div className={kit.tableBox} role="region" aria-label="Correlation" tabIndex={0}><table className={kit.table}>
              <thead><tr><th scope="col">Daily changes</th>{data.correlation.symbols.map((s) => <th key={s} scope="col">{s}</th>)}</tr></thead>
              <tbody>{data.correlation.symbols.map((s, i) => <tr key={s}><th scope="row">{s}</th>{data.correlation.values[i].map((v, j) => <td key={j}>{ratio(v)}</td>)}</tr>)}</tbody>
            </table></div>
            <div className={kit.foot}><span>1 moves in step, 0 is unrelated, −1 moves opposite. A dash means fewer than 60 shared days.</span></div>
          </Card>}
        </>}
      </>}
  </div>;
}

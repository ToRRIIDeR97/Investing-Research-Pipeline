"use client";
import { Fragment, useEffect, useState } from "react";
import { kit } from "@/components/kit/kit";
import { InlineLoading } from "@/components/ui/loading";
import { Card } from "@/components/ui/primitives";
import ui from "@/components/research-ui.module.css";
import { formatMetric, METRICS } from "@/lib/screener/fields";
import { bestOf, METRIC_GROUPS } from "@/lib/screener/compare";
import type { ResultRow } from "@/lib/screener/results";
import { call } from "./api";

type Answer = { rows: ResultRow[]; missing: { symbol: string; error: string | null }[] };
const COUNT = ["No companies", "One company", "Two companies", "Three companies", "Four companies", "Five companies"];

export function CompareView({ symbols, onChange }: { symbols: string[]; onChange: (symbols: string[]) => void }) {
  const [text, setText] = useState("");
  const [data, setData] = useState<{ key: string; answer?: Answer; error?: string } | null>(null);
  const key = symbols.join(",");
  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    const url = `/api/screener/compare?symbols=${encodeURIComponent(key)}`;
    void (async () => {
      try {
        let answer = await call<Answer>(url, { method: "GET", signal: controller.signal });
        if (answer.missing.length) {
          // Companies not read yet are read now.
          await call("/api/screener/refresh", { method: "POST", body: { symbols: answer.missing.map((m) => m.symbol) }, signal: controller.signal });
          answer = await call<Answer>(url, { method: "GET", signal: controller.signal });
        }
        setData({ key, answer });
      } catch (e) {
        if (!controller.signal.aborted) setData({ key, error: (e as Error).message });
      }
    })();
    return () => controller.abort();
  }, [key]);

  const add = (e: { preventDefault: () => void }) => {
    e.preventDefault();
    const symbol = text.trim().toUpperCase();
    if (symbol && !symbols.includes(symbol) && symbols.length < 5) onChange([...symbols, symbol]);
    setText("");
  };
  const current = data?.key === key ? data : null;
  const rows = key ? current?.answer?.rows ?? [] : [];
  return <div className={kit.stack}>
    <Card title={COUNT[symbols.length]} flush={rows.length > 0}>
      {!key ? <p className={ui.empty}>No companies yet.</p>
        : !current ? <InlineLoading label="Reading the companies" lines={4} />
        : current.error ? <p className={ui.empty}>{current.error}</p>
        : rows.length ? <div className={`${kit.tableBox} ${kit.pinned}`} role="region" aria-label="Companies side by side" tabIndex={0}><table className={kit.table}>
          <thead><tr><th scope="col">Measure</th>{rows.map((r) => <th key={r.symbol} scope="col" title={r.name}>{r.symbol}{" "}
            <button type="button" aria-label={`Remove ${r.symbol}`} onClick={() => onChange(symbols.filter((s) => s !== r.symbol))}>×</button></th>)}</tr></thead>
          <tbody>
            {METRIC_GROUPS.map((group) => <Fragment key={group.title}><tr className={kit.groupRow}><th scope="rowgroup" colSpan={rows.length + 1}>{group.title}</th></tr>
            {group.keys.map((metric) => {
              const best = bestOf(metric, rows.map((r) => r.values[metric] ?? null));
              return <tr key={metric}><th scope="row">{METRICS[metric].label}</th>
                {rows.map((r, i) => <td key={r.symbol} data-best={best.has(i) || undefined} style={best.has(i) ? { color: "var(--navy)", fontWeight: 700 } : undefined}>{formatMetric(metric, r.values[metric], r.currency)}</td>)}</tr>;
            })}</Fragment>)}
            <tr><th scope="row">Statements</th>{rows.map((r) => <td key={r.symbol}>{r.statements}</td>)}</tr>
          </tbody>
        </table></div> : null}
      {current?.answer?.missing.map((m) => <p key={m.symbol} className={kit.note}><b>{m.symbol}</b>: {m.error ?? "not read yet."}{" "}
        <button type="button" className={ui.textLink} onClick={() => onChange(symbols.filter((s) => s !== m.symbol))}>Remove</button></p>)}
    </Card>
    {symbols.length < 5 ? <Card title="Add a company">
      <form className={kit.field} onSubmit={add}>
        <label>Symbol<input value={text} onChange={(e) => setText(e.target.value)} placeholder="MSFT" maxLength={14} /></label>
        <button type="submit" className={ui.secondary}>Add a company</button>
      </form>
    </Card> : null}
  </div>;
}

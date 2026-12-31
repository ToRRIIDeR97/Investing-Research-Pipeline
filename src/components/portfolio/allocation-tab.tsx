"use client";
import { useState } from "react";
import { Card } from "@/components/ui/primitives";
import { InlineLoading } from "@/components/ui/loading";
import { Answer, kit, LineChart, ShareBars, Slider } from "@/components/kit/kit";
import { change, dayText, percent, ratio } from "@/components/markets/format";
import { send } from "@/components/markets/use-json";
import ui from "@/components/research-ui.module.css";
import type { AllocationLine, AllocationResult } from "@/lib/allocation/service";
import styles from "./portfolio.module.css";

const REGIMES = ["rising", "falling", "sideways"] as const;
type Row = { symbol: string; base: number; rising: number; falling: number; sideways: number };
const EXAMPLE: Row[] = [
  { symbol: "VOO", base: 30, rising: 0, falling: -5, sideways: 0 },
  { symbol: "SCHD", base: 25, rising: -10, falling: 10, sideways: 0 },
  { symbol: "QQQ", base: 35, rising: 10, falling: -10, sideways: 0 },
  { symbol: "ETH-USD", base: 10, rising: 0, falling: -10, sideways: 0 },
];
const CASH: Row = { symbol: "Cash", base: 0, rising: 0, falling: 15, sideways: 0 };
const toSlot = (r: Row) => ({ base: r.base / 100, shifts: { rising: r.rising / 100, falling: r.falling / 100, sideways: r.sideways / 100 } });

function verdict(result: AllocationResult): { title: string; line: string } {
  const by = (key: AllocationLine["key"]) => result.lines.find((l) => l.key === key);
  const main = by("fitted") ?? by("shifting")!, fixed = by("fixed")!;
  if (main.cagr === null || fixed.cagr === null) return { title: "There isn’t enough history to compare.", line: "" };
  const better = main.cagr > fixed.cagr;
  const falls = main.max_drawdown !== null && fixed.max_drawdown !== null
    ? Math.abs(main.max_drawdown) < Math.abs(fixed.max_drawdown) ? ", with a smaller worst fall" : ", with a deeper worst fall" : "";
  return {
    title: `Shifting with the market ${better ? "beat" : "trailed"} simply holding the mix.`,
    line: `${result.walk_forward ? "In years the settings never saw, it" : "With your settings, it"} grew ${percent(main.cagr)} a year against ${percent(fixed.cagr)}${falls}.`,
  };
}

export function AllocationTab() {
  const [rows, setRows] = useState<Row[]>(EXAMPLE);
  const [cash, setCash] = useState<Row>(CASH);
  const [rebalance, setRebalance] = useState("monthly");
  const [proxy, setProxy] = useState("^GSPC");
  const [years, setYears] = useState(10);
  const [optimise, setOptimise] = useState(false);
  const [result, setResult] = useState<AllocationResult | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const all = [...rows, cash], total = all.reduce((s, r) => s + r.base, 0);
  const edit = (i: number, patch: Partial<Row>) => i === rows.length ? setCash({ ...cash, ...patch }) : setRows(rows.map((r, k) => (k === i ? { ...r, ...patch } : r)));

  async function run() {
    setBusy(true); setError("");
    try {
      setResult(await send<AllocationResult>("/api/allocation", "POST", {
        assets: rows.map((r) => ({ symbol: r.symbol, ...toSlot(r) })), cash: toSlot(cash), rebalance, proxy, years, optimise }));
    } catch (err) { setError((err as Error).message); setResult(null); }
    setBusy(false);
  }
  const words = result && verdict(result);
  return <div className={kit.split}>
    <div className={kit.stack}>
      {error && <p className={ui.error} role="alert">{error}</p>}
      {busy ? <Card><InlineLoading label="Testing the mix" lines={4} /></Card>
        : !result ? <Card><p className={ui.empty}>Set a mix and press Run test. The symbols shown are examples to edit, not advice.</p></Card>
        : <>
          <Card><Answer title={words!.title}><p>{words!.line} {dayText(result.from)} to {dayText(result.to)}.</p></Answer></Card>
          <Card title="Results" flush>
            <div className={kit.tableBox} role="region" aria-label="Results" tabIndex={0}><table className={kit.table}>
              <thead><tr><th scope="col">Measure</th>{result.lines.map((l) => <th key={l.key} scope="col">{l.name}</th>)}</tr></thead>
              <tbody>{([["Growth a year", (l: AllocationLine) => percent(l.cagr)], ["Worst fall", (l: AllocationLine) => change(l.max_drawdown)],
                ["Volatility a year", (l: AllocationLine) => percent(l.volatility)], ["Sharpe ratio", (l: AllocationLine) => ratio(l.sharpe)]] as const)
                .map(([name, f]) => <tr key={name}><th scope="row">{name}</th>{result.lines.map((l) => <td key={l.key}>{f(l)}</td>)}</tr>)}</tbody>
            </table></div>
            <div className={kit.foot}><span>{result.notes.join(" ")} Sharpe ratio assumes a 0% risk-free rate.</span></div>
          </Card>
          <Card title="Growth of 1">
            <LineChart label="Growth of one unit in each mix" format={(v) => `${v.toFixed(1)}×`} series={result.lines.map((l) => ({ name: l.name, points: l.points, dashed: l.key === "benchmark" }))} />
          </Card>
          <Card title={`Mix for today’s trend: ${result.today.regime ?? "unknown"}`}>
            <ShareBars items={result.today.weights.map((w) => ({ label: w.symbol, share: w.weight }))} />
          </Card>
          {result.walk_forward && <Card title="Shifts fitted for each year" flush>
            <div className={kit.tableBox} role="region" aria-label="Fitted shifts" tabIndex={0}><table className={kit.table}>
              <thead><tr><th scope="col">Used from</th><th scope="col">Fitted on</th>{result.symbols.map((s) => <th key={s} scope="col">{s} (up / down / flat)</th>)}</tr></thead>
              <tbody>{result.walk_forward.windows.map((w) => <tr key={w.from}><th scope="row">{dayText(w.from)}</th><td>{w.fit_from.slice(0, 7)} to {w.fit_to.slice(0, 7)}</td>
                {w.slots.map((s, i) => <td key={result.symbols[i]}>{REGIMES.map((r) => Math.round(s.shifts[r] * 100)).join(" / ")}</td>)}</tr>)}</tbody>
            </table></div>
          </Card>}
        </>}
    </div>
    <Card title="Your mix">
      <div className={kit.stack}>
        {all.map((r, i) => <div key={i} style={{ display: "grid", gap: 6 }}>
          {i < rows.length && <div className={styles.form} style={{ gridTemplateColumns: "1fr auto", alignItems: "end" }}>
            <label className={styles.field}>Symbol<input value={r.symbol} maxLength={20} onChange={(e) => edit(i, { symbol: e.target.value.toUpperCase() })} /></label>
            {rows.length > 1 && <button type="button" className={ui.textLink} onClick={() => setRows(rows.filter((_, k) => k !== i))}>Remove</button>}
          </div>}
          <Slider label={i < rows.length ? `${r.symbol || "Symbol"} share` : "Cash"} value={r.base} min={0} max={100} step={5} format={(v) => `${v}%`} onChange={(v) => edit(i, { base: v })} />
          <div className={styles.form} style={{ gridTemplateColumns: "repeat(3, minmax(0, 1fr))" }}>
            {REGIMES.map((k) => <label key={k} className={styles.field}>If {k}<input type="number" min={-100} max={100} step={5} value={r[k]} onChange={(e) => edit(i, { [k]: Math.max(-100, Math.min(100, Number(e.target.value) || 0)) })} /></label>)}
          </div>
        </div>)}
        <p className={kit.note}>Shares add to {total}%; they’re scaled to 100%. The “If” boxes add or take away points when the market is in that trend.</p>
        {rows.length < 8 && <div><button type="button" className={ui.textLink} onClick={() => setRows([...rows, { symbol: "", base: 0, rising: 0, falling: 0, sideways: 0 }])}>Add a symbol</button></div>}
        <label className={styles.field}>Rebalance<select value={rebalance} onChange={(e) => setRebalance(e.target.value)}><option value="monthly">Every month</option><option value="quarterly">Every quarter</option><option value="yearly">Every year</option></select></label>
        <label className={styles.field}>Read the trend from<input value={proxy} maxLength={20} onChange={(e) => setProxy(e.target.value.toUpperCase())} /></label>
        <Slider label="Years of history" value={years} min={1} max={15} step={1} format={(v) => `${v}`} onChange={setYears} />
        <label style={{ display: "flex", gap: 8, alignItems: "flex-start" }}><input type="checkbox" checked={optimise} onChange={(e) => setOptimise(e.target.checked)} />
          <span>Also fit the shifts, each year from the five before it. Only years the fit never saw are shown.</span></label>
        <button type="button" className={ui.primary} disabled={busy || total <= 0 || rows.some((r) => !r.symbol.trim())} onClick={() => void run()}>Run test</button>
      </div>
    </Card>
  </div>;
}

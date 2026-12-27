"use client";
import { useState } from "react";
import { Card } from "@/components/ui/primitives";
import { InlineLoading } from "@/components/ui/loading";
import { Answer, kit, LineChart } from "@/components/kit/kit";
import { change, dayText, percent, ratio } from "@/components/markets/format";
import { send } from "@/components/markets/use-json";
import ui from "@/components/research-ui.module.css";
import type { StrategyReport } from "@/lib/strategies/service";
import styles from "./portfolio.module.css";

export function StrategyTab() {
  const [symbol, setSymbol] = useState("AAPL");
  const [cost, setCost] = useState("10");
  const [search, setSearch] = useState(false);
  const [report, setReport] = useState<StrategyReport | null>(null);
  const [chosen, setChosen] = useState("sma");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function run(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError("");
    try { setReport(await send<StrategyReport>("/api/strategies", "POST", { symbol, cost_bps: Number(cost) || 0, search })); }
    catch (err) { setError((err as Error).message); setReport(null); }
    setBusy(false);
  }
  const picked = report?.strategies.find((s) => s.id === chosen) ?? report?.strategies[0];
  const beat = report ? report.strategies.filter((s) => s.cagr !== null && report.hold.cagr !== null && s.cagr > report.hold.cagr).length : 0;
  return <div className={kit.stack}>
    <Card title="Test trading rules on one symbol">
      <form onSubmit={run}>
        <div className={styles.form}>
          <label className={styles.field}>Symbol<input value={symbol} maxLength={20} required onChange={(e) => setSymbol(e.target.value.toUpperCase())} /></label>
          <label className={styles.field}>Cost of each trade, basis points<input type="number" min={0} max={200} value={cost} onChange={(e) => setCost(e.target.value)} /></label>
        </div>
        <label style={{ display: "flex", gap: 8, alignItems: "flex-start", marginTop: 12 }}><input type="checkbox" checked={search} onChange={(e) => setSearch(e.target.checked)} />
          <span>Also search each rule’s settings on the first 70% of days, and show how they did on the last 30%.</span></label>
        <div className={styles.actions}><button type="submit" className={ui.primary} disabled={busy || !symbol.trim()}>Run test</button></div>
      </form>
    </Card>
    {error && <p className={ui.error} role="alert">{error}</p>}
    {busy ? <Card><InlineLoading label="Testing the rules" lines={5} /></Card>
      : !report ? <Card><p className={ui.empty}>Every rule is either fully invested or out, and acts on the close that gives the signal.</p></Card>
      : <>
        <Card><Answer title={`${beat === 0 ? "None" : beat} of ${report.strategies.length} rules beat simply holding ${report.symbol}.`}>
          <p>{dayText(report.from)} to {dayText(report.to)}. Past results don’t say what a rule will do next.{report.split_day ? ` Settings were chosen on days before ${dayText(report.split_day)} only, so judge them by the later column.` : ""}</p>
        </Answer></Card>
        <Card title="Results" flush>
          <div className={kit.tableBox} role="region" aria-label="Rule results" tabIndex={0}><table className={kit.table}>
            <thead><tr><th scope="col">Rule</th><th scope="col">Last signal</th><th scope="col">Growth a year</th><th scope="col">Sharpe</th><th scope="col">Worst fall</th><th scope="col">Round trips</th><th scope="col">Won</th><th scope="col">Time invested</th>
              {report.split_day && <><th scope="col">Growth, chosen on</th><th scope="col">Growth, kept back</th></>}</tr></thead>
            <tbody>
              {report.strategies.map((s) => <tr key={s.id}>
                <th scope="row"><button type="button" className={ui.textLink} aria-pressed={s.id === picked?.id} onClick={() => setChosen(s.id)}>{s.name}</button></th>
                <td>{s.signal}</td><td>{percent(s.cagr)}</td><td>{ratio(s.sharpe)}</td><td>{change(s.max_drawdown)}</td><td>{s.round_trips}</td><td>{percent(s.win_rate)}</td><td>{percent(s.time_invested)}</td>
                {s.split && <><td>{percent(s.split.chosen_on.cagr)}</td><td>{percent(s.split.kept_back.cagr)}</td></>}
              </tr>)}
              <tr><th scope="row">Buy and hold</th><td>Holding</td><td>{percent(report.hold.cagr)}</td><td>{ratio(report.hold.sharpe)}</td><td>{change(report.hold.max_drawdown)}</td><td>—</td><td>—</td><td>{percent(report.hold.time_invested)}</td>
                {report.split_day && <><td>—</td><td>{percent(report.hold.kept_back?.cagr ?? null)}</td></>}</tr>
            </tbody>
          </table></div>
          <div className={kit.foot}><span>Prices from Yahoo Finance, adjusted for dividends and splits, in {report.currency ?? "the listing currency"}. {report.cost_bps} basis points a trade. Taxes and price impact aren’t counted.</span></div>
        </Card>
        {picked && <Card title={`${picked.name} against holding, growth of 1`}>
          <p className={kit.note} style={{ marginBottom: 12 }}>{picked.rule}</p>
          <LineChart label={`${picked.name} and buy and hold`} format={(v) => `${v.toFixed(1)}×`} series={[{ name: picked.name, points: picked.points }, { name: "Buy and hold", points: report.hold.points, dashed: true }]} />
        </Card>}
      </>}
  </div>;
}

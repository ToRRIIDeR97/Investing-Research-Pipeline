"use client";
import { useEffect, useMemo, useState } from "react";
import { DocumentsPanel } from "@/components/documents/documents-panel";
import { Answer, kit, Slider, SourceNote, Stats } from "@/components/kit/kit";
import { InlineLoading } from "@/components/ui/loading";
import { Card } from "@/components/ui/primitives";
import ui from "@/components/research-ui.module.css";
import type { QuantSnapshot } from "@/lib/api/quant";
import { basisFrom, type Basis } from "@/lib/calculator/basis";
import { breakeven } from "@/lib/calculator/breakeven";
import { bridgeFrom, defaultsFrom, impliedGrowth, monteCarlo, perShare, scenarios, sensitivity, type Assumptions } from "@/lib/calculator/dcf";
import { againstPeers, MULTIPLE_NAMES, ownHistory } from "@/lib/calculator/multiples";
import type { Fundamentals } from "@/lib/fundamentals/contracts";
import type { Market } from "@/lib/fundamentals/market";

type Loaded = { fundamentals: Fundamentals; market: Market };
const percent = (v: number, digits = 1) => `${(v * 100).toFixed(digits)}%`;
const money = (currency: string) => (v: number | null) => (v === null ? "—" : new Intl.NumberFormat("en-US", { style: "currency", currency, maximumFractionDigits: Math.abs(v) < 1000 ? 2 : 0 }).format(v));
const compact = (currency: string) => (v: number) => new Intl.NumberFormat("en-US", { style: "currency", currency, notation: "compact", maximumFractionDigits: 1 }).format(v);

async function load(symbol: string, signal: AbortSignal): Promise<Loaded> {
  const response = await fetch(`/api/fundamentals/${encodeURIComponent(symbol)}/market`, { cache: "no-store", signal });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body) throw new Error(body?.error ?? "The figures couldn’t be read just now.");
  return body;
}

export function CalculatorTab({ s }: { s: QuantSnapshot }) {
  const [state, setState] = useState<{ ticker: string; data?: Loaded; error?: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    load(s.ticker, controller.signal).then((data) => setState({ ticker: s.ticker, data }))
      .catch((error: Error) => { if (!controller.signal.aborted) setState({ ticker: s.ticker, error: error.message }); });
    return () => controller.abort();
  }, [s.ticker, attempt]);

  if (state?.ticker !== s.ticker) return <Card title="Calculator"><InlineLoading label="Reading the statements and price" lines={4} /></Card>;
  if (!state.data) return <Card title="Calculator"><p className={ui.empty}>{state.error}</p>
    <button type="button" className={ui.secondary} onClick={() => { setState(null); setAttempt((n) => n + 1); }}>Try again</button></Card>;
  return <Calculator key={s.ticker} data={state.data} />;
}

function Calculator({ data: { fundamentals, market } }: { data: Loaded }) {
  const basis = useMemo(() => basisFrom(fundamentals, market), [fundamentals, market]);
  const defaults = useMemo(() => defaultsFrom(basis), [basis]);
  const [set, setSet] = useState<Assumptions>(defaults);
  const bridged = useMemo(() => bridgeFrom(basis), [basis]);
  const bridge = "bridge" in bridged ? bridged.bridge : null;
  const price = money(basis.currency);
  const worth = bridge ? perShare(bridge, set) : null;
  const implied = bridge ? impliedGrowth(bridge, basis.price, set) : null;
  const range = useMemo(() => (bridge ? monteCarlo(bridge, set, defaults.swing) : null), [bridge, set, defaults.swing]);
  const grid = bridge ? sensitivity(bridge, set) : null;
  const history = useMemo(() => ownHistory(basis, market.closes), [basis, market.closes]);
  const gap = worth === null ? null : worth / basis.price - 1;
  const change = (key: keyof Assumptions) => (v: number) => setSet((a) => ({ ...a, [key]: v }));

  return <div className={kit.split}>
    <div className={kit.stack}>
      <Card>
        <Answer figure={<div className={kit.big}><span className={kit.bigLabel}>Worth a share</span><strong className={kit.bigValue}>{price(worth)}</strong></div>}
          title={gap === null ? (bridge ? "The discount rate has to sit at least a point above the growth after that." : "A cash-flow value can’t be worked out.")
            : `${percent(Math.abs(gap), 0)} ${gap >= 0 ? "above" : "below"} today’s price of ${price(basis.price)}.`}>
          {"reason" in bridged ? <p>{bridged.reason}</p>
            : <p>{implied === null ? "No growth rate between −50% and 100% a year gives today’s price." : `To justify today’s price, free cash flow has to grow ${percent(implied)} a year for ${set.years} years.`}</p>}
        </Answer>
        <SourceNote origin={fundamentals.primary_origin} filingSource={fundamentals.identity.filing_source} asOf={basis.years[0]?.end ?? null} attempts={fundamentals.attempts} />
        <DocumentsPanel symbol={fundamentals.identity.yahoo_symbol} fromYahoo={fundamentals.primary_origin === "yahoo"} />
        {basis.notes.map((n) => <p key={n} className={kit.note}>{n}</p>)}
      </Card>
      {bridge ? <Card title="Slower, as set, faster">
        <Stats items={scenarios(bridge, set, defaults.swing).map((c) => ({ label: `${c.name}: ${percent(c.growth)} a year`, value: price(c.value) }))} />
        {range ? <p className={kit.note}>Across 1,000 draws around your assumptions, nine in ten come out above {price(range.low)}, half above {price(range.middle)} and one in ten above {price(range.high)}.</p> : null}
      </Card> : null}
      {grid ? <Card title="If you’re wrong about the rates" flush>
        <div className={kit.tableBox} role="region" aria-label="Value by discount rate and later growth" tabIndex={0}><table className={kit.table}>
          <thead><tr><th scope="col">Discount rate</th>{grid.terminals.map((t) => <th key={t} scope="col">{percent(t)} after</th>)}</tr></thead>
          <tbody>{grid.rows.map((r) => <tr key={r.rate}><th scope="row">{percent(r.rate, 0)}</th>{r.values.map((v, i) => <td key={grid.terminals[i]}>{price(v)}</td>)}</tr>)}</tbody>
        </table></div>
      </Card> : null}
      <Card title="Priced on its own history" flush={history.length > 0}>
        {history.length ? <div className={kit.tableBox} role="region" aria-label="Value on the company’s past multiples" tabIndex={0}><table className={kit.table}>
          <thead><tr><th scope="col">Multiple</th><th scope="col">Low multiple</th><th scope="col">Usual multiple</th><th scope="col">High multiple</th></tr></thead>
          <tbody>{history.map((h) => <tr key={h.multiple}><th scope="row">{MULTIPLE_NAMES[h.multiple]} ({h.years} years)</th><td>{price(h.low)}</td><td>{price(h.usual)}</td><td>{price(h.high)}</td></tr>)}</tbody>
        </table></div> : <p className={ui.empty}>This needs at least two profitable year-ends with a price and a share count.</p>}
      </Card>
      <Peers basis={basis} />
      <Breakeven basis={basis} />
    </div>
    <Card title="Your assumptions">
      <div className={kit.stack}>
        <Slider label="Growth a year" value={set.growth} min={-0.1} max={0.4} step={0.005} format={percent} onChange={change("growth")} />
        <Slider label="Discount rate" value={set.rate} min={0.05} max={0.2} step={0.005} format={percent} onChange={change("rate")} />
        <Slider label="Growth after that" value={set.terminal} min={0} max={0.05} step={0.0025} format={percent} onChange={change("terminal")} />
        <Slider label="Years" value={set.years} min={3} max={15} step={1} format={String} onChange={change("years")} />
        <div><button type="button" className={ui.secondary} onClick={() => setSet(defaults)}>Back to defaults</button></div>
        <p className={kit.note}>The starting growth is {defaults.from}, kept between 3% and 30%.</p>
      </div>
    </Card>
  </div>;
}

function Peers({ basis }: { basis: Basis }) {
  const [text, setText] = useState("");
  const [state, setState] = useState<{ busy: boolean; peers: Basis[]; failed: string[] }>({ busy: false, peers: [], failed: [] });
  const compare = async () => {
    const symbols = [...new Set(text.toUpperCase().split(/[\s,]+/).filter((t) => t && t !== basis.symbol))].slice(0, 8);
    if (!symbols.length) return;
    setState({ busy: true, peers: [], failed: [] });
    const signal = AbortSignal.timeout(90_000);
    const settled = await Promise.allSettled(symbols.map((symbol) => load(symbol, signal)));
    setState({
      busy: false,
      peers: settled.flatMap((r) => (r.status === "fulfilled" ? [basisFrom(r.value.fundamentals, r.value.market)] : [])),
      failed: symbols.filter((_, i) => settled[i].status === "rejected"),
    });
  };
  const result = againstPeers(basis, state.peers);
  const price = money(basis.currency);
  return <Card title="Against other companies">
    <form className={kit.field} onSubmit={(e) => { e.preventDefault(); void compare(); }}>
      <label>Up to eight symbols<input value={text} onChange={(e) => setText(e.target.value)} placeholder="MSFT, GOOGL" maxLength={120} /></label>
      <button type="submit" className={ui.secondary} disabled={state.busy}>Compare</button>
    </form>
    {state.busy ? <InlineLoading label="Reading the other companies" /> : null}
    {state.failed.length ? <p className={kit.note}>Couldn’t read {state.failed.join(", ")}.</p> : null}
    {result.rows.length ? <>
      <p className={kit.note}>{result.value === null ? "None of their multiples can be applied to this company." : `Their middle multiples put a share at ${price(result.value)}.`}</p>
      <div className={kit.tableBox} role="region" aria-label="Value on other companies’ multiples" tabIndex={0}><table className={kit.table}>
        <thead><tr><th scope="col">Multiple</th><th scope="col">Their middle</th><th scope="col">Companies</th><th scope="col">Worth a share</th></tr></thead>
        <tbody>{result.rows.map((r) => <tr key={r.multiple}><th scope="row">{MULTIPLE_NAMES[r.multiple]}</th><td>{r.median.toFixed(1)}×</td><td>{r.peers}</td><td>{price(r.value)}</td></tr>)}</tbody>
      </table></div>
    </> : null}
  </Card>;
}

function Breakeven({ basis }: { basis: Basis }) {
  const [path, setPath] = useState({ growth: 0.2, targetMargin: 0.15, years: 5 });
  const last = basis.years[0];
  // Only shown when the company isn't yet making money or is burning cash.
  if (!last || !((last.operatingIncome ?? 0) < 0 || (last.freeCashFlow ?? 0) < 0)) return null;
  const result = breakeven(basis, path);
  const short = compact(basis.currency);
  return <Card title="Break-even">
    {!result ? <p className={ui.empty}>This needs revenue and operating income for the latest year.</p> : <div className={kit.stack}>
      <p>{result.firstProfitable === null ? `On this path there is no operating profit within ${path.years} years.` : `On this path the first operating profit comes in year ${result.firstProfitable}.`}
        {result.runway === null ? "" : ` At last year’s rate of spending, the cash lasts ${result.runway.toFixed(1)} years.`}</p>
      <Slider label="Revenue growth a year" value={path.growth} min={0} max={0.8} step={0.01} format={percent} onChange={(growth) => setPath((p) => ({ ...p, growth }))} />
      <Slider label="Operating margin reached" value={path.targetMargin} min={0} max={0.4} step={0.01} format={percent} onChange={(targetMargin) => setPath((p) => ({ ...p, targetMargin }))} />
      <Slider label="Years to get there" value={path.years} min={2} max={10} step={1} format={String} onChange={(years) => setPath((p) => ({ ...p, years }))} />
      <div className={kit.tableBox} role="region" aria-label="Break-even path" tabIndex={0}><table className={kit.table}>
        <thead><tr><th scope="col">Year</th><th scope="col">Revenue</th><th scope="col">Operating margin</th><th scope="col">Operating income</th></tr></thead>
        <tbody>{result.rows.map((r) => <tr key={r.year}><th scope="row">{r.year}</th><td>{short(r.revenue)}</td><td>{percent(r.margin)}</td><td>{short(r.operatingIncome)}</td></tr>)}</tbody>
      </table></div>
      <p className={kit.note}>New shares issued to raise cash are not modelled.</p>
    </div>}
  </Card>;
}

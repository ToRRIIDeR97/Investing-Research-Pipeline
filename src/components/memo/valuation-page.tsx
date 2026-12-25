"use client";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useJson } from "@/components/company-financials/company-financials";
import { PeriodChart } from "@/components/company-financials/charts";
import { Pick, Switch } from "@/components/company-financials/controls";
import { PriceChart } from "@/components/interactive";
import { Fold } from "@/components/ui/fold";
import { InlineLoading } from "@/components/ui/loading";
import { PriceFan } from "@/components/visuals/valuation-visuals";
import { ValuationWorkbench } from "@/components/workbench/valuation-workbench";
import type { QuantSnapshot } from "@/lib/api/quant";
import { formatValue } from "@/lib/financials/format";
import { FinancialsEngine } from "@/lib/financials/metrics";
import type { FinancialsData } from "@/lib/financials/types";
import type { AssetSnapshot } from "@/lib/research/asset-snapshot";
import { gapText, moveOdds, NONE, oddsOf, plainProse, sharePrice, shortName, weighted, worthToday, type Assumptions } from "@/lib/research/reporting/display";
import { percent, plainLabel } from "@/lib/research/reporting/plain-english";
import type { PricePoint } from "@/lib/market-data/price-series";
import type { ResearchMemo } from "@/lib/research/reporting/research-memo";
import ui from "@/components/research-ui.module.css";
import { CaseTable } from "./case-table";
import { Ruler } from "./ruler";
import article from "./article.module.css";
import styles from "./valuation.module.css";

type Row = Record<string, any>;

function Slider({ label, value, min, max, unit = "", onChange }: { label: string; value: number; min: number; max: number; unit?: string; onChange: (value: number) => void }) {
  return <label className={styles.slider}><span>{label}</span><b>{value < 0 ? `−${Math.abs(value)}` : value}{unit}</b><input type="range" min={min} max={max} value={value} aria-valuetext={`${value}${unit}`} onChange={(e) => onChange(Number(e.target.value))} /></label>;
}

function OddsCard({ memo }: { memo: ResearchMemo }) {
  const report = useMemo(() => oddsOf(memo), [memo]), [odds, setOdds] = useState(report);
  const { values, price } = memo.verdict, worth = weighted(values, odds), changed = odds.bear !== report.bear || odds.bull !== report.bull;
  if (worth === null) return null;
  const gap = price ? worth / price - 1 : null;
  return <section className={`${styles.card} ${styles.two}`}>
    <div>
      <h2 className={styles.label}>Worth today, {changed ? "with your odds" : "with the report’s odds"}</h2>
      <p className={styles.huge}>{sharePrice(worth, memo.currency)}</p>
      <p className={styles.sub}>{worth <= 0 ? "Nothing left for shareholders." : gap === null ? "No price was captured to compare it with." : `${gapText(Math.abs(gap)).replace("+", "")} ${gap < 0 ? "below" : "above"} the ${sharePrice(price, memo.currency)} price in the report.`}</p>
      <Ruler values={values} price={price} currency={memo.currency} />
    </div>
    <div className={styles.controls}>
      <Slider label="Chance of the worst case" value={odds.bear} min={0} max={100} unit="%" onChange={(v) => setOdds(moveOdds(odds, "bear", v))} />
      <Slider label="Chance of the best case" value={odds.bull} min={0} max={100} unit="%" onChange={(v) => setOdds(moveOdds(odds, "bull", v))} />
      <div className={styles.restRow}><span>The base case gets the rest</span><b>{odds.base}%</b></div>
      <button type="button" className={ui.textLink} disabled={!changed} onClick={() => setOdds(report)}>Use the report’s odds</button>
    </div>
  </section>;
}

function ModelCard({ memo, snapshot, signals, runId, focus, proposalRef }: { memo: ResearchMemo; snapshot: AssetSnapshot | null; signals: Row[]; runId: string; focus: boolean; proposalRef: string | null }) {
  const val = memo.valuation, c = memo.currency, bridge = val?.bridge, discount = val?.discount;
  const checks = signals.filter((s) => s.signal_name || s.signal_key), targets = snapshot?.targets.filter((t) => t.base !== null) ?? [];
  useEffect(() => { if (focus) document.getElementById("model-workbench")?.scrollIntoView({ block: "start" }); }, [focus]);
  return <section className={`${styles.card} ${styles.folds}`}>
    {val ? <Fold open title="The three cases" hint="what each one leads to"><CaseTable memo={memo} /></Fold> : null}
    {bridge ? <Fold title={bridge.explicit < 0 ? "Why it’s worth less today than later" : "Where today’s value comes from"} hint={`${sharePrice(bridge.valueToday, c)} in the base case`}>
      <p>{bridge.explicit < 0
        ? `To keep growing, the company holds back more cash than it earns until ${bridge.terminalYear ?? "the end of the forecast"}. That shortfall is worth ${sharePrice(-bridge.explicit, c)} a share today, and it comes off the ${sharePrice(bridge.terminal, c)} the later payoff is worth.`
        : `${sharePrice(bridge.explicit, c)} is the cash shareholders could take out before ${bridge.terminalYear ?? "the end of the forecast"}. ${sharePrice(bridge.terminal, c)} is what the business is worth after that, in today’s money.`}</p>
    </Fold> : null}
    {discount ? <Fold title="The discount rate" hint={`${percent(discount.rate, 1)} a year`}>
      <p>{[discount.riskFree === null ? null : `A safe government bond pays ${percent(discount.riskFree, 2)}.`, discount.beta === null || discount.premium === null ? null : `On top comes ${discount.beta} times a ${percent(discount.premium, 2)} premium for owning shares. The ${discount.beta} measures how much this share moves with the market${discount.betaVerified ? "." : ", and we couldn’t verify it."}`].filter(Boolean).join(" ") || "It’s the yearly return an investor would ask for to hold these shares."}</p>
    </Fold> : null}
    {targets.length > 1 && snapshot ? <Fold title="The path of the price" hint="year by year, in each case"><PriceFan snapshot={snapshot} /></Fold> : null}
    {checks.length ? <Fold title="What other checks say" hint={`${checks.length} quick tests of cheap or expensive`}>
      <div className={article.scroll}><table className={article.table}><thead><tr><th>Check</th><th>Reading</th><th>Says</th></tr></thead><tbody>{checks.map((s, i) => {
        const score = s.cheapness_score === null || s.cheapness_score === "" ? NaN : Number(s.cheapness_score), value = s.current_value === null || s.current_value === "" ? NaN : Number(s.current_value);
        return <tr key={s.id ?? i}><td>{plainLabel(s.signal_name ?? s.signal_key)}</td><td>{s.current_value_text && !Number.isFinite(Number(s.current_value_text)) ? plainProse(s.current_value_text) : Number.isFinite(value) ? value.toLocaleString("en-US", { maximumFractionDigits: Math.abs(value) < 100 ? 2 : 0 }) : NONE}</td><td>{Number.isFinite(score) ? score >= 0.65 ? "Cheap" : score <= 0.35 ? "Expensive" : "In between" : plainLabel(s.signal) || NONE}</td></tr>;
      })}</tbody></table></div>
    </Fold> : null}
    <Fold id="model-workbench" open={focus} title="Change the report’s own assumptions" hint="growth, margins and more"><ValuationWorkbench key={runId} runId={runId} proposalRef={proposalRef} /></Fold>
  </section>;
}

const RANGES = ["1M", "3M", "6M", "1Y"] as const;
function PriceCard({ assetId, memo }: { assetId: string; memo: ResearchMemo | null }) {
  const [range, setRange] = useState<(typeof RANGES)[number]>("1Y"), [state, retry] = useJson<{ currency: string; points: PricePoint[] }>(`/api/assets/${assetId}/prices?range=${range}`), [kept, setKept] = useState<{ currency: string; points: PricePoint[] } | null>(null);
  if (state.status === "ready" && state.data !== kept) setKept(state.data);
  const data = state.status === "ready" ? state.data : kept, base = memo?.verdict.valuationComplete ? memo.verdict.values.base : null;
  const failed = state.status === "failed" ? <p className={styles.sub} role="alert">The {range} share price couldn’t be loaded.{kept ? " The chart shows the last range that loaded." : ""} <button type="button" className={ui.textLink} onClick={retry}>Try again</button></p> : null;
  if (!data?.points.length) return state.status === "ready" ? null : <section className={styles.card}>{failed ?? <InlineLoading label="Reading the share price" lines={3} />}</section>;
  return <section className={styles.card}>{failed}<PriceChart points={data.points} currency={data.currency} ranges={RANGES} range={range} onRange={setRange} title="Share price" valueLine={base !== null && base > 0 ? { label: "Worth today, base case", value: base } : null} /></section>;
}

function QuantCard({ ticker }: { ticker: string }) {
  const [state] = useJson<QuantSnapshot>(`/api/quant/${encodeURIComponent(ticker)}`);
  if (state.status === "failed") return null;
  const dcf = state.status === "ready" ? state.data.value?.dcf : null, price = state.status === "ready" ? state.data.price : null;
  if (state.status === "ready" && (!dcf || dcf.dcf_skipped || !dcf.intrinsic_value_base)) return null;
  return <section className={styles.card}>
    <div className={styles.head}><h2>Quick estimate from Quant</h2><Link className={ui.textLink} href={`/quant/${encodeURIComponent(ticker)}`}>Open Quant</Link></div>
    {!dcf ? <InlineLoading label="Working out a quick estimate" lines={2} /> : <>
      <p className={styles.sub}>Worked out by code from filings and prices, without any research behind it.</p>
      <Ruler values={{ bear: dcf.intrinsic_value_bear, base: dcf.intrinsic_value_base, bull: dcf.intrinsic_value_bull }} price={price} currency="USD" />
    </>}
  </section>;
}

const MULTIPLES = { company: ["Price to earnings", "EV to EBITDA", "Price to free cash flow", "Price to sales"], bank: ["Price to tangible book", "Price to earnings", "Price to book", "Price to sales"] };
const BASES = { company: ["Free cash flow per share", "Earnings per share", "Operating cash flow per share"], bank: ["Earnings per share", "Tangible book value per share"] };

function Multiples({ engine, name }: { engine: FinancialsEngine; name: string }) {
  const mode = engine.hasQuarters ? "l" : "a", options = MULTIPLES[engine.data.template].filter((m) => (engine.series(mode, `m:${m}`)?.values.filter((v) => v !== null).length ?? 0) > 3 && engine.now(m) !== null);
  const [picked, setPicked] = useState(options[0]), metric = options.includes(picked) ? picked : options[0];
  if (!metric) return null;
  const all = engine.series(mode, `m:${metric}`)!, from = Math.max(0, all.values.length - (mode === "l" ? 40 : 10)), first = Math.max(from, all.values.findIndex((v, i) => i >= from && v !== null));
  const values = all.values.slice(first), labels = engine.periods(mode).slice(first).map((p) => engine.label(mode, p)), known = values.filter((v): v is number => v !== null);
  const now = engine.now(metric)!, mean = known.reduce((a, b) => a + b, 0) / known.length, d = now / mean - 1, years = Math.max(1, Math.round(known.length / (mode === "l" ? 4 : 1)));
  return <section className={styles.card}>
    <div className={styles.head}><h2>Against its own past</h2><Switch label="Measure" options={options.map((o) => [o, o] as const)} value={metric} onChange={setPicked} /></div>
    <p className={styles.sub}>{shortName(name)} trades at <b>{formatValue(all.unit, now)}</b>, {Math.abs(d) < 0.05 ? "about the same as" : `${Math.abs(d * 100).toFixed(0)}% ${d > 0 ? "above" : "below"}`} its {years}-year average of {formatValue(all.unit, mean)}.</p>
    <PeriodChart series={{ ...all, values }} labels={labels} currency={engine.data.currency} height={230} average />
    <p className={article.quiet}>{mode === "l" ? "Quarter ends" : "Year ends"}. The dashed line is the average.</p>
  </section>;
}

function Calculator({ engine }: { engine: FinancialsEngine }) {
  const options = BASES[engine.data.template].filter((b) => (engine.now(b) ?? 0) > 0), bank = engine.data.template === "bank";
  const [base, setBase] = useState(options[0]), [a, setA] = useState<Assumptions>({ growth: bank ? 10 : 8, multiple: bank ? 12 : 20, wanted: 10, years: 5 });
  const metric = options.includes(base) ? base : options[0];
  if (!metric) return null;
  const now = engine.now(metric)!, price = engine.data.price?.value ?? null, out = worthToday(now, price, a), money = (v: number) => formatValue("perShare", v, engine.data.currency), set = (key: keyof Assumptions) => (value: number) => setA({ ...a, [key]: value });
  return <section className={styles.card}>
    <h2>Try your own numbers</h2>
    <p className={styles.sub}>Say how fast it grows and what it sells for later. See what that’s worth today.</p>
    <div className={styles.two}>
      <div className={styles.controls}>
        <Pick label="Value it on" options={options} value={metric} onChange={setBase} />
        <Slider label="Growth a year" value={a.growth} min={-10} max={40} unit="%" onChange={set("growth")} />
        <Slider label="Multiple it sells for" value={a.multiple} min={1} max={50} unit="×" onChange={set("multiple")} />
        <Slider label="Return you want" value={a.wanted} min={4} max={20} unit="%" onChange={set("wanted")} />
        <Slider label="Years" value={a.years} min={1} max={10} onChange={set("years")} />
      </div>
      <div aria-live="polite">
        <span className={article.quiet}>Worth today</span><p className={styles.huge}>{money(out.value)}</p>
        {out.gap === null || price === null ? null : <p data-tone={out.gap < 0 ? "bad" : "good"}>{Math.abs(out.gap * 100).toFixed(0)}% {out.gap < 0 ? "below" : "above"} the {money(price)} price</p>}
        <dl className={article.facts}><div><dt>{metric} now</dt><dd>{money(now)}</dd></div><div><dt>In {a.years} year{a.years === 1 ? "" : "s"}</dt><dd>{money(out.later)}</dd></div>{out.yearly === null ? null : <div><dt>Yearly return if you buy at today’s price</dt><dd>{formatValue("pct", out.yearly)}</dd></div>}</dl>
      </div>
    </div>
  </section>;
}

export function ValuationPage({ assetId, name, ticker, memo, snapshot, runId, signals, focus, proposalRef }: {
  assetId: string; name: string; ticker: string | null; memo: ResearchMemo | null; snapshot: AssetSnapshot | null; runId: string | null; signals: Row[]; focus: boolean; proposalRef: string | null;
}) {
  const [statements, retryStatements] = useJson<FinancialsData>(`/api/assets/${assetId}/financials`);
  const engine = useMemo(() => (statements.status === "ready" ? new FinancialsEngine(statements.data) : null), [statements]);
  const valued = memo?.verdict.valuationComplete && memo.verdict.values.base !== null;
  return <div className={styles.stack}>
    {memo && valued ? <OddsCard memo={memo} /> : memo?.verdict.withheldReason ? <section className={styles.card}><h2>The report didn’t reach a value</h2><p className={styles.sub}>{plainProse(memo.verdict.withheldReason)}</p></section> : null}
    {memo && runId && valued ? <ModelCard memo={memo} snapshot={snapshot} signals={signals} runId={runId} focus={focus} proposalRef={proposalRef} /> : null}
    <PriceCard assetId={assetId} memo={memo} />
    {engine ? <><Multiples engine={engine} name={name} /><Calculator engine={engine} /></>
      : statements.status === "loading" ? <section className={styles.card}><InlineLoading label="Reading the company’s filings and prices" lines={4} /></section>
      : <section className={styles.card}><h2>The company’s figures couldn’t be loaded</h2><p className={styles.sub} role="alert">{statements.status === "failed" ? statements.message : ""}</p>{statements.status === "failed" && statements.retry ? <button type="button" className={ui.secondary} onClick={retryStatements}>Try again</button> : null}</section>}
    {ticker ? <QuantCard ticker={ticker} /> : null}
  </div>;
}

"use client";
import { useCallback, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { ChevronDown, ChevronRight } from "lucide-react";
import { AlertDialog } from "@/components/alerts/alert-dialog";
import { Card, Segmented } from "@/components/ui/primitives";
import ui from "@/components/research-ui.module.css";
import type { QuantSnapshot } from "@/lib/api/quant";
import { MultipleBand, PriceVolumeChart, RebasedChart, STAGE_FILL, Sparkline, StageStrip, ValueBuild, ValuePathChart, VcpDepths, type Case } from "./quant-charts";
import { C } from "@/components/ui/palette";
import { caseMeter, gradeTone } from "./tones";
import { parseEngineNote } from "./engine-note";
import { HowItWasBuilt } from "./how-built";
import { BriefTab } from "./brief-tab";
import { CalculatorTab } from "./calculator-tab";
import { QualityTab } from "./quality-tab";
import { TimingTab } from "./timing-tab";
import { CompanyLogo } from "@/components/company/company";
import { QuantCurrency, useMoney } from "./money";
import { forwardProjection, GROWTH_MAX, GROWTH_MIN, rescaleDcf, type Growth } from "@/lib/quant/value/rescale";
import { WatchStar } from "@/components/watchlist/watchlist";
import styles from "./quant.module.css";

const TABS = { brief: "Brief", value: "Value", trend: "Trend", quality: "Quality", timing: "Timing", calculator: "Calculator" } as const;
export type QuantTab = keyof typeof TABS;
export function parseQuantTab(raw: string | null | undefined): QuantTab {
  const tab = raw?.trim().toLowerCase();
  return tab && Object.hasOwn(TABS, tab) ? (tab as QuantTab) : "value";
}
const pct = (v: number | null | undefined, digits = 1) => (v === null || v === undefined || !Number.isFinite(v) ? "—" : `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v * 100).toFixed(digits)}%`);
const rate = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? "—" : `${(v * 100).toFixed(1)}%`);
const weeks = (n: number) => `${n} week${n === 1 ? "" : "s"}`;

/** Where the company's research stands, in Home's words, and the next step from there. */
export function researchStep(s: QuantSnapshot): { word: string; href: string; label: string } {
  const r = s.research;
  if (!r) return { word: "Not started", href: `/research/new?ticker=${encodeURIComponent(s.ticker)}&name=${encodeURIComponent(s.name)}`, label: "Deep research" };
  if (!r.run_id) return { word: r.status, href: `/assets/${r.asset_id}/run?new=1`, label: "Deep research" };
  return r.status === "Needs plan approval" ? { word: r.status, href: `/assets/${r.asset_id}/run?run=${r.run_id}`, label: "Check the plan" } : { word: r.status, href: `/assets/${r.asset_id}/view`, label: "Open research" };
}

/** The daily and weekly stage are separate readings. Weeks count only while the weekly one agrees; otherwise name it. */
function stageNote(t: QuantSnapshot["trend"]): string {
  if (!t.stage) return "needs 200 days";
  const weekly = t.stage_history[t.stage_history.length - 1]?.stage_number;
  return weekly && weekly !== t.stage.stage_number ? `weekly: stage ${weekly}` : weeks(t.stage.weeks_in_stage);
}

const STAGE_NAME: Record<number, string> = { 1: "Basing", 2: "Advancing", 3: "Topping", 4: "Declining" };

function trendTone(passed: number, evaluated: number): "good" | "caution" | "bad" | undefined {
  if (!evaluated) return undefined;
  const r = passed / evaluated;
  return r >= 2 / 3 ? "good" : r >= 1 / 3 ? "caution" : "bad";
}

function ContextLine({ label, title, line, figures }: { label: string; title: string; line?: string; figures: { label: string; value: string }[] }) {
  return <section className={styles.context} aria-label={label}>
    <p><strong>{title}</strong>{line ? <span>{line}</span> : null}</p>
    {figures.length > 0 && <dl className={styles.footStats}>{figures.map((f) => <div key={f.label}><dt>{f.label}</dt><dd>{f.value}</dd></div>)}</dl>}
  </section>;
}

const longDay = (d: string) => {
  const t = Date.parse(`${d}T00:00:00Z`);
  return Number.isFinite(t) ? new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : d;
};

function Rail({ s }: { s: QuantSnapshot }) {
  const money = useMoney();
  const v = s.value, t = s.trend;
  const pulse = v?.pulse_score ?? null;
  const spark = t.charts.sparkline;
  const move = spark.length > 1 && spark[0].close > 0 ? spark[spark.length - 1].close / spark[0].close - 1 : null;
  const tone = trendTone(t.conditions.passed, t.conditions.evaluated);
  const st = t.stage;
  const rs = t.rs.combined;
  const industry = s.industry !== "Unknown" ? s.industry : s.sic_description;
  const step = researchStep(s), [open, setOpen] = useState(false), [alerting, setAlerting] = useState(false);
  const box = useCallback((el: HTMLElement | null) => {
    if (!el) return;
    const ro = new ResizeObserver(() => el.style.setProperty("--rail-h", `${el.offsetHeight}px`));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return <aside ref={box} className={styles.rail} aria-label={`${s.name} summary`}>
    <div className={styles.rHead}>
      <CompanyLogo subject={s.research ? { asset_id: s.research.asset_id } : { name: s.name, ticker: s.ticker, kind: "equity" }} name={s.name} ticker={s.ticker} size={44} maxWidth={96} />
      <div className={styles.rWho}>
        <h1>{s.name}</h1>
        <span>{[s.ticker, industry].filter(Boolean).join(" · ")}</span>
      </div>
      <WatchStar ticker={s.ticker} name={s.name} assetId={s.research?.asset_id ?? null} className={styles.rStar} />
    </div>

    <div className={styles.rPrice}>
      <div className={styles.rPriceRow}>
        <span className={styles.price}>{money(s.price)}</span>
        {move !== null && <span className={styles.rMove} data-tone={move >= 0 ? "good" : "bad"}>{pct(move)} 3m</span>}
      </div>
      <div className={styles.rPriceRow}><span className={styles.sub}>Close {longDay(s.as_of)}</span>
        <button type="button" className={ui.textLink} onClick={() => setAlerting(true)}>Add alert</button></div>
      {alerting ? <AlertDialog symbol={s.ticker} name={s.name} onClose={() => setAlerting(false)} /> : null}
    </div>
    <button type="button" className={styles.rToggle} aria-expanded={open} aria-controls="quant-summary" onClick={() => setOpen(!open)}>
      {v ? <span className={styles.rGrade} data-grade={gradeTone(v.pq_grade.grade)}><b>{v.pq_grade.grade}</b>{v.pq_grade.label}</span> : <span>Summary</span>}
      <span>{open ? "Less" : "More"}<ChevronDown size={14} aria-hidden="true" /></span>
    </button>
    <div id="quant-summary" className={styles.rMore} data-open={open ? "" : undefined}>
    <Sparkline points={spark} />

    {v ? <div className={styles.verdict} data-grade={gradeTone(v.pq_grade.grade)}>
      <h2 className={styles.verdictHead}>PQ Grade</h2>
      <div className={styles.verdictTop}>
        <b className={styles.verdictLetter}>{v.pq_grade.grade}</b>
        <div className={styles.verdictText}><strong>{v.pq_grade.label}</strong></div>
      </div>
      <div className={styles.verdictScore}>
        <span>PulseScore</span>
        <b className={styles.pulse} data-tone={pulse === null ? undefined : pulse > 0.25 ? "good" : pulse < -0.25 ? "bad" : undefined}>{pulse === null ? "unavailable" : `${pulse > 0 ? "+" : pulse < 0 ? "−" : ""}${Math.abs(pulse).toFixed(2)}`}</b>
      </div>
      <div className={styles.gauge} role="img" aria-label={pulse === null ? "PulseScore unavailable" : `PulseScore ${pulse.toFixed(2)} on a scale from −3 (overvalued) to +3 (undervalued)`}>
        <span className={styles.gaugeMid} />{pulse !== null && <span className={styles.gaugePin} style={{ left: `${((Math.max(-3, Math.min(3, pulse)) + 3) / 6) * 100}%` }} />}
      </div>
      <div className={styles.gaugeScale}><span>Overvalued</span><span>Undervalued</span></div>
    </div> : <p className={styles.unavailable}>PragValue unavailable: {s.value_reason}</p>}

    <dl className={styles.rStats}>
      <div><dt>Trend</dt><dd data-tone={tone === "caution" ? undefined : tone}>{t.conditions.passed}/{t.conditions.evaluated}</dd><span className={styles.srOnly}>{t.conditions.score_label}</span><small aria-hidden="true">conditions met</small></div>
      <div><dt>Stage, daily</dt><dd data-tone={st?.stage_number === 2 ? "good" : st?.stage_number === 4 ? "bad" : undefined}>{st ? st.stage_number : "—"}</dd><small>{stageNote(t)}</small></div>
      <div><dt>RS rating</dt><dd data-tone={rs === null ? undefined : rs > 70 ? "good" : rs < 50 ? "bad" : undefined}>{rs ?? "—"}</dd><small>of 99</small></div>
      <div><dt>Confidence</dt><dd>{v ? v.confidence : "—"}</dd><small>of 100</small></div>
    </dl>

    <div className={styles.rResearch}>
      <div className={styles.rResearchRow}><span>Research</span><b>{step.word}</b></div>
      <Link className={ui.primary} href={step.href}>{step.label}</Link>
    </div>
    </div>
  </aside>;
}

function Fill({ className, children }: { className?: string; children: (width: number, height: number) => ReactNode }) {
  const [box, setBox] = useState<{ w: number; h: number } | null>(null);
  const ref = useCallback((el: HTMLDivElement | null) => {
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setBox((b) => {
      const w = Math.round(e.contentRect.width), h = Math.round(e.contentRect.height);
      return b && b.w === w && b.h === h ? b : { w, h };
    }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return <div ref={ref} className={className}>{children(box?.w ?? 420, box?.h ?? 210)}</div>;
}

function ExitMultiples({ s }: { s: QuantSnapshot }) {
  const d = s.value!.dcf, h = s.value!.charts.multiple_history;
  const exits = (["bear", "base", "bull"] as const).map((k) => ({ k, x: d[`exit_multiple_${k}`] }));
  const max = Math.max(...exits.map((e) => e.x || 0));
  const raw = d.exit_metric && d.exit_metric !== "N/A" ? d.exit_metric : h.metric;
  const blend = /^Median of \d+ metrics \((.+)\)$/.exec(raw)?.[1];
  // A blended estimate takes its exit multiples from the one metric whose value sits closest to the median.
  const metric = blend ? /\(ladder: (.+)\)$/.exec(d.dcf_base_cf_label)?.[1] ?? null : raw;
  const hasHistory = h.points.filter((p) => Number.isFinite(p.multiple)).length >= 2;
  return <Card title={metric ? `Exit multiples on ${metric}` : "Exit multiples"}>
    {max > 0 ? <div className={styles.exits}>
      {exits.map((e) => <div key={e.k} data-case={e.k}>
        <span className={styles.exitName}>{e.k[0].toUpperCase() + e.k.slice(1)}</span>
        <b>{e.x ? `${e.x.toFixed(1)}x` : "—"}</b>
        <span className={styles.exitBar}>{e.x ? <span style={{ width: `${Math.max(4, (e.x / max) * 100)}%` }} /> : null}</span>
      </div>)}
    </div> : <p className={styles.unavailable}>No exit multiples: the DCF was skipped.</p>}
    {hasHistory ? <div className={styles.exitHistory}>
      <h3>{h.metric} at each fiscal year end</h3>
      <MultipleBand {...h} />
      <p className={styles.caption}>Shaded: 25th to 75th percentile.</p>
    </div> : <p className={styles.exitNote}>No {h.metric} history to chart{s.fundamentals?.missing.includes("ebit") && /EBIT/.test(h.metric) ? ": EBIT isn't reported in its filings" : ""}.</p>}
  </Card>;
}

function GrowthDrawer({ model, growth, onChange }: { model: Growth; growth: Growth | null; onChange: (g: Growth | null) => void }) {
  const [open, setOpen] = useState(false);
  const g = growth ?? model;
  const cases = ["bear", "base", "bull"] as const;
  const lo = Math.max(GROWTH_MIN, Math.min(-0.1, ...cases.map((k) => model[k] - 0.1)));
  const hi = Math.min(GROWTH_MAX, Math.max(0.4, ...cases.map((k) => model[k] + 0.15)));
  const name: Record<Case, string> = { bear: "Bear", base: "Base", bull: "Bull" };
  return <section className={styles.growth} data-open={open ? "" : undefined} aria-label="Adjust growth">
    <div className={styles.growthHead}>
      <button type="button" className={styles.growthToggle} aria-expanded={open} aria-controls="growth-body" onClick={() => setOpen((o) => !o)}>
        <ChevronRight size={15} aria-hidden="true" />Adjust growth
      </button>
      {growth && <span className={styles.growthBadge}>Your growth</span>}
      {growth && <button type="button" className={ui.textLink} onClick={() => onChange(null)}>Reset to model</button>}
    </div>
    <div id="growth-body" className={styles.growthBody} inert={!open}><div>
      <p className={styles.caption}>PQ Grade and PulseScore don&apos;t change.</p>
      {cases.map((k) => <div key={k} className={styles.growthRow} data-case={k}>
        <label htmlFor={`growth-${k}`}>{name[k]}</label>
        <input id={`growth-${k}`} type="range" min={(lo * 100).toFixed(1)} max={(hi * 100).toFixed(1)} step="0.5" value={(g[k] * 100).toFixed(1)}
          aria-valuetext={`${pct(g[k])} a year`}
          onChange={(e) => onChange({ ...g, [k]: Number(e.target.value) / 100 })} />
        <output htmlFor={`growth-${k}`}>{pct(g[k])}</output>
        <small>Model {pct(model[k])}</small>
      </div>)}
    </div></div>
  </section>;
}

function ValueTab({ s, pick, setPick, growth, setGrowth }: { s: QuantSnapshot; pick: Case; setPick: (c: Case) => void; growth: Growth | null; setGrowth: (g: Growth | null) => void }) {
  const money = useMoney();
  const v = s.value;
  if (!v) return <Card title="PragValue"><p className={styles.unavailable}>{s.value_reason}</p></Card>;
  const model: Growth = { bear: v.dcf.growth_rate_bear, base: v.dcf.growth_rate_base, bull: v.dcf.growth_rate_bull };
  const adjusted = growth && !v.dcf.dcf_skipped ? rescaleDcf(v.dcf, growth, s.price) : null;
  const d = adjusted ? { ...v.dcf, ...adjusted } : v.dcf, y5 = d.price_targets[d.price_targets.length - 1];
  const projection = adjusted ? forwardProjection(adjusted.price_targets, v.dcf.discount_rate, s.price) : v.charts.projection;
  const fwd = projection[projection.length - 1];
  const caseLabel: Record<Case, string> = { bear: "Bear", base: "Base", bull: "Bull" };
  const rows = (["bear", "base", "bull"] as const).map((k) => ({
    k, growth: d[`growth_rate_${k}`], exit: d[`exit_multiple_${k}`], value: d[`intrinsic_value_${k}`],
    forward: fwd && fwd.year > 0 ? fwd[k] : null, ret: y5 ? y5[`${k}_return`] : null,
  }));
  return <>
    {(() => {
      const e = parseEngineNote(v.engine_result.engine_note);
      return <ContextLine label="How it’s valued" title={e.audience ?? "How this company is valued"} line={e.method} figures={e.figures} />;
    })()}
    <section className={styles.casesCard}>
      <div className={styles.cases} role="group" aria-label="Scenario">
        {rows.map((r) => {
          const vs = r.value && s.price ? r.value / s.price - 1 : null;
          const meter = caseMeter(s.price, rows.map((x) => x.value), r.value);
          const exit = r.exit ? `${r.exit.toFixed(1)}x` : "—";
          return <button type="button" key={r.k} className={styles.caseTile} data-case={r.k} aria-pressed={pick === r.k} onClick={() => setPick(r.k)}
            aria-label={`${caseLabel[r.k]} case: ${money(r.value)} a share${vs === null ? "" : `, ${pct(vs)} versus today's price`}; growth ${pct(r.growth)}, exit multiple ${exit}`}>
            <span className={styles.caseName}>{caseLabel[r.k]} case</span>
            <span className={styles.caseRow}>
              <span className={styles.caseUp}>{money(r.value)}</span>
              <span className={styles.caseValue} data-tone={vs === null ? undefined : vs >= 0 ? "good" : "bad"}>{vs === null ? "—" : pct(vs)}<small>against price</small></span>
            </span>
            {meter && <>
              <span className={styles.caseMeter}><span style={{ left: `${meter.left}%`, width: `${meter.width}%` }} /><i style={{ left: `${meter.tick}%` }} /></span>
              <span className={styles.caseScale}><span>{meter.lo === s.price ? `${money(s.price)} today` : money(meter.lo)}</span><span>{money(meter.hi)}</span></span>
            </>}
          </button>;
        })}
      </div>
      {!v.dcf.dcf_skipped && <GrowthDrawer model={model} growth={growth} onChange={setGrowth} />}
    </section>
    <Card title="Price and value paths" action={<span className={styles.caseKey} data-case={pick}>{caseLabel[pick]} case</span>}>
      <ValuePathChart history={s.price_history_5y} projection={projection} selected={pick} current={s.price} />
      <div className={styles.chartFoot}>
        <p>Before discounting; the tiles are discounted to today.</p>
        {d.dcf_skipped ? <p className={styles.callout}><b aria-hidden="true">!</b>{d.dcf_skip_reason}</p>
          : <dl className={styles.footStats}>
            <div><dt>Discount rate</dt><dd>{rate(d.discount_rate)}</dd></div>
            <div><dt>Growth fades to</dt><dd>{rate(d.terminal_growth_rate)}</dd></div>
            <div><dt>Horizon</dt><dd>{fwd?.year || 5} years</dd></div>
          </dl>}
      </div>
    </Card>
    <div className={styles.cardGrid}>
      <Card className={styles.fillCard} title={v.charts.value_build ? `From cash flows to ${money(v.charts.value_build.per_share)} a share` : "Value build"}>
        {v.charts.value_build ? <>
          <Fill className={styles.fillChart}>{(w, h) => <ValueBuild build={v.charts.value_build!} width={w} height={h} />}</Fill>
          <p className={styles.caption}>Base case on {v.charts.value_build.metric}{/^EV\//.test(v.charts.value_build.metric) || v.charts.value_build.net_debt_per_share !== 0 ? "" : ", which doesn’t deduct debt"}{adjusted ? ", at the model's growth" : ""}; terminal value is {(v.charts.value_build.terminal_share * 100).toFixed(0)}% of the total.</p>
        </> : <p className={styles.unavailable}>{d.dcf_skipped ? d.dcf_skip_reason : "No metric-level DCF to break down."}</p>}
      </Card>
      <ExitMultiples s={s} />
    </div>
    <Card title="Scenarios" flush>
      <div className={styles.tableBox}>
        <table className={styles.table}>
          <thead><tr><th scope="col">Case</th><th scope="col">Growth</th><th scope="col">Exit multiple</th><th scope="col">Intrinsic value</th><th scope="col">Year-{fwd?.year || 5} value (forward)</th><th scope="col">Return a year</th></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.k} data-case={r.k} aria-current={pick === r.k ? "true" : undefined}>
            <th scope="row">{caseLabel[r.k]}</th><td>{pct(r.growth)}</td><td>{r.exit ? `${r.exit.toFixed(1)}x` : "—"}</td>
            <td>{money(r.value)}</td><td>{money(r.forward)}</td><td data-tone={r.ret == null ? undefined : r.ret >= 0 ? "good" : "bad"}>{pct(r.ret)}</td>
          </tr>)}</tbody>
        </table>
      </div>
    </Card>
    <HowItWasBuilt s={s} />
  </>;
}

const signedPct = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v)}%`;

function SignalTile({ name, color, value, tone, side, meter, scale, door, label }: {
  name: string; color: string; value: string; tone?: "good" | "bad"; side: ReactNode; meter: ReactNode; scale: [string, string];
  door: { k: string; v: string }[]; label: string;
}) {
  return <div className={styles.caseTile} data-signal="" role="group" aria-label={label}
    style={{ ["--case-color" as string]: color, ["--case-ink" as string]: color === C.caution ? C.cautionInk : color, ["--case-tint" as string]: `color-mix(in srgb, ${color} 12%, var(--tile))` }}>
    <span className={styles.caseName}>{name}</span>
    <span className={styles.caseRow}><span className={styles.caseUp} data-tone={tone}>{value}</span><span className={styles.caseValue}>{side}</span></span>
    {meter}
    <span className={styles.caseScale}><span>{scale[0]}</span><span>{scale[1]}</span></span>
    <span className={styles.facts}>{door.map((d) => <span key={d.k}><small>{d.k}</small>{d.v}</span>)}</span>
  </div>;
}

function Segments({ count, on, only }: { count: number; on: number; only?: number }) {
  return <span className={styles.segMeter}>{Array.from({ length: count }, (_, i) => <span key={i} data-on={(only !== undefined ? i === only : i < on) ? "" : undefined} />)}</span>;
}

function TrendTab({ s }: { s: QuantSnapshot }) {
  const money = useMoney();
  const bench = s.benchmark?.name ?? "S&P 500";
  const benched = (text: string) => (bench === "S&P 500" ? text : text.replace(/S&P 500/g, bench));
  const t = s.trend;
  const pivots = t.pocket_pivots.events.map((e) => e.day);
  const tone = trendTone(t.conditions.passed, t.conditions.evaluated);
  const toneColor = tone === "good" ? C.positive : tone === "caution" ? C.caution : tone === "bad" ? C.critical : C.ink3;
  const st = t.stage;
  const stageColor = st ? STAGE_FILL[st.stage_number] ?? STAGE_FILL[0] : C.ink3;
  const rs = t.rs.combined;
  const rsColor = rs === null ? C.ink3 : rs > 70 ? C.positive : rs >= 50 ? C.caution : C.critical;
  const mansfield = t.conditions.mansfield;
  const last = t.charts.price[t.charts.price.length - 1];
  const p52 = t.position_52w;
  const pivotCount = t.pocket_pivots.events.length;
  return <>
    <ContextLine label="Price data" title={`Daily closes to ${longDay(s.as_of)}`}
      figures={[{ label: "Benchmark", value: bench }, ...(s.sector_etf ? [{ label: "Sector", value: s.sector_etf }] : [])]} />

    <section className={styles.casesCard}><div className={styles.cases}>
      <SignalTile name="Trend template" color={toneColor} value={`${t.conditions.passed}/${t.conditions.evaluated}`} tone={tone === "good" ? "good" : tone === "bad" ? "bad" : undefined}
        side={<>conditions<small>met</small></>} meter={<Segments count={Math.max(1, t.conditions.evaluated)} on={t.conditions.passed} />} scale={["None", "All"]}
        door={[{ k: "Mansfield RS", v: mansfield ? `${mansfield.value > 0 ? "+" : ""}${mansfield.value}` : "—" }, { k: "Signal", v: mansfield ? mansfield.signal.toLowerCase() : "—" }]}
        label={`Trend template: ${t.conditions.score_label}${mansfield ? `; Mansfield RS ${mansfield.value} (${mansfield.signal.toLowerCase()})` : ""}`} />
      <SignalTile name="Weinstein stage, daily" color={stageColor} value={st ? `Stage ${st.stage_number}` : "—"} tone={st?.stage_number === 2 ? "good" : st?.stage_number === 4 ? "bad" : undefined}
        side={<>{st ? STAGE_NAME[st.stage_number] ?? "" : ""}<small>{stageNote(t)}</small></>}
        meter={<Segments count={4} on={0} only={st ? st.stage_number - 1 : -1} />} scale={["1 basing", "4 declining"]}
        door={st ? [{ k: "30-week average", v: st.sma_30w_slope_pct > 0 ? `rising ${st.sma_30w_slope_pct}%` : st.sma_30w_slope_pct < 0 ? `falling ${Math.abs(st.sma_30w_slope_pct)}%` : "flat" }, { k: "Price vs it", v: signedPct(st.price_vs_sma_30w_pct) }] : [{ k: "Stage", v: "needs 200 trading days" }]}
        label={st ? `Weinstein stage on daily prices: ${st.label}, ${stageNote(t)}` : "Weinstein stage needs 200 trading days of prices"} />
      <SignalTile name="RS rating" color={rsColor} value={rs === null ? "—" : String(rs)} tone={rs === null ? undefined : rs > 70 ? "good" : rs < 50 ? "bad" : undefined}
        side={<>of 99<small>{rs !== null && rs > 70 ? "above 70" : "70 to pass"}</small></>}
        meter={<span className={styles.caseMeter}><span style={{ left: 0, width: `${rs === null ? 0 : Math.min(100, (rs / 99) * 100)}%` }} /><i style={{ left: `${(70 / 99) * 100}%` }} /></span>}
        scale={["1", "99"]}
        door={[{ k: `vs ${bench}`, v: t.rs.vs_spx === null ? "—" : String(t.rs.vs_spx) }, ...(t.rs.sector_symbol ? [{ k: `vs ${t.rs.sector_symbol}`, v: t.rs.vs_sector === null ? "—" : String(t.rs.vs_sector) }] : [])]}
        label={`RS rating ${rs ?? "unavailable"} of 99: ${bench} ${t.rs.vs_spx ?? "—"}${t.rs.sector_symbol ? `, ${t.rs.sector_symbol} ${t.rs.vs_sector ?? "—"}` : ""}`} />
    </div></section>

    <Card title="Price, averages and volume">
      <PriceVolumeChart series={t.charts.price} pivots={pivots} />
      <div className={styles.chartFoot}>
        {last && <dl className={styles.footStats}>
          <div><dt>Close</dt><dd>{money(last.close)}</dd></div>
          <div><dt>50-day</dt><dd>{money(last.sma50)}</dd></div>
          <div><dt>200-day</dt><dd>{money(last.sma200)}</dd></div>
        </dl>}
      </div>
    </Card>
    <div className={styles.cardGrid}>
      <Card title="Rebased to 100 a year ago">
        <RebasedChart stock={t.charts.rebased.stock} spx={t.charts.rebased.spx} sector={t.charts.rebased.sector} sectorSymbol={t.rs.sector_symbol} benchmarkName={bench} />
      </Card>
      <Card title="Weinstein stage, weekly, last 52 weeks">
        <StageStrip weeks={t.stage_history} />
        {!st && <p className={styles.caption}>Needs 200 trading days.</p>}
      </Card>
    </div>
    <Card title={t.conditions.score_label}>
      <div className={styles.rules}>{t.conditions.rules.map((r) => <div key={r.key} className={styles.rule} data-rule={r.status}>
        <span className={styles.mark} data-status={r.status} aria-hidden="true">{r.status === "pass" ? "✓" : r.status === "fail" ? "×" : "–"}</span>
        <span><span className={styles.srOnly}>{r.status === "pass" ? "Met: " : r.status === "fail" ? "Not met: " : "Not enough history: "}</span>{benched(r.label)}{r.reason ? ` (${benched(r.reason)})` : ""}</span>
      </div>)}</div>
    </Card>
    <div className={styles.cardGrid}>
      <Card title="Patterns">
        <p className={styles.patternLead}>{t.vcp.detail}</p>
        {t.vcp.contractions.length > 0 && <><VcpDepths contractions={t.vcp.contractions} /><p className={styles.caption}>Pullbacks, oldest first: {t.vcp.contractions.map((c) => `${c.depth_pct.toFixed(1)}%`).join(" → ")}</p></>}
        <div className={styles.chartFoot}>
          {t.pocket_pivots.status === "unavailable" && <p>Pocket pivots: {t.pocket_pivots.reason}</p>}
          {t.pocket_pivots.status !== "unavailable" && <dl className={styles.footStats}>
            <div><dt>Pocket pivots, 90 days</dt><dd>{pivotCount}</dd></div>
            <div><dt>Latest</dt><dd>{pivotCount ? longDay(t.pocket_pivots.events[pivotCount - 1].day) : "—"}</dd></div>
          </dl>}
        </div>
      </Card>
      <Card title="52-week position" className={styles.fillCard}>
        {p52 ? <div className={styles.range52Body}>
          <div className={styles.range52} role="img" aria-label={`${money(p52.price)}: ${p52.pct_above_low}% above the 52-week low of ${money(p52.low)} and ${p52.pct_below_high}% below the high of ${money(p52.high)}`}>
            <span className={styles.range52Track}><span style={{ width: `${p52.high > p52.low ? ((p52.price - p52.low) / (p52.high - p52.low)) * 100 : 50}%` }} /></span>
            <span className={styles.range52Scale}><span>Low {money(p52.low)}</span><b>{money(p52.price)}</b><span>High {money(p52.high)}</span></span>
          </div>
          <dl className={styles.footStats}>
            <div><dt>Above the low</dt><dd>{p52.pct_above_low.toFixed(1)}%</dd></div>
            <div><dt>Below the high</dt><dd>{p52.pct_below_high.toFixed(1)}%</dd></div>
          </dl>
        </div> : <p className={styles.unavailable}>Needs a year of prices.</p>}
      </Card>
    </div>
  </>;
}

export function QuantView({ snapshot, tab, onTab, refreshError, onDismissError, search }: {
  snapshot: QuantSnapshot; tab: QuantTab; onTab: (tab: QuantTab) => void; onRefresh?: () => void; refreshing?: boolean;
  refreshError?: string; onDismissError?: () => void;
  search?: ReactNode;
}) {
  const bar = useRef<HTMLDivElement>(null), [pick, setPick] = useState<Case>("base");
  const [growth, setGrowth] = useState<Growth | null>(null);
  return <QuantCurrency.Provider value={snapshot.currency ?? "USD"}>
    <div className={styles.viewBar} ref={bar}>
      <Segmented label="Quant tab" options={Object.values(TABS)} value={TABS[tab]} onChange={(o) => {
        onTab(parseQuantTab(o));
        if (bar.current && bar.current.getBoundingClientRect().top < 0) bar.current.scrollIntoView({ block: "start" });
      }} />
      {search}
    </div>
    <div className={styles.layout}>
    <Rail s={snapshot} />
    <div className={styles.main}>
      {refreshError && <div className={styles.alertRow} role="alert">
        <p className={styles.unavailable}>Refresh failed ({refreshError.replace(/[.\s]+$/, "")}). The figures below are from the last snapshot.</p>
        {onDismissError && <button type="button" className={ui.secondary} onClick={onDismissError}>Dismiss</button>}
      </div>}
      {tab === "brief" ? <BriefTab s={snapshot} deeper={researchStep(snapshot)} /> : tab === "value" ? <ValueTab s={snapshot} pick={pick} setPick={setPick} growth={growth} setGrowth={setGrowth} />  : tab === "quality" ? <QualityTab s={snapshot} /> : tab === "timing" ? <TimingTab s={snapshot} />
        : tab === "calculator" ? <CalculatorTab s={snapshot} /> : <TrendTab s={snapshot} />}
    </div>
    </div>
  </QuantCurrency.Provider>;
}

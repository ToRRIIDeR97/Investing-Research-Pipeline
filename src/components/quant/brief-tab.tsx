"use client";
import { Card } from "@/components/ui/primitives";
import type { QuantSnapshot } from "@/lib/api/quant";
import type { QuantBrief } from "@/lib/quant/brief";
import { WrittenBrief } from "./written-brief";
import styles from "./quant.module.css";

const DASH = "—";
const percent = (value: number | null) => value === null ? DASH : `${value < 0 ? "−" : ""}${Math.abs(value * 100).toFixed(1)}%`;
const millions = (value: number | null) => value === null ? DASH : `${value < 0 ? "−" : ""}${Math.abs(value).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
const compact = (value: number | null, currency: string) => value === null ? DASH
  : new Intl.NumberFormat("en-US", { style: "currency", currency, notation: "compact", maximumFractionDigits: 1 }).format(value * 1e6);
const NEEDS = { growth: "Revenue growth a year", margin: "Margin", return: "Return on tangible equity" } as const;

function PriceNeeds({ brief }: { brief: QuantBrief }) {
  const { implied } = brief;
  if (!implied) return null;
  const { range, actual } = implied;
  const points = [0, range.low, range.base, range.high, ...actual.map((item) => item.value)];
  const lowest = Math.min(...points), span = Math.max(...points) - lowest || 1;
  const at = (value: number) => ((value - lowest) / span) * 100;
  const start = at(Math.min(range.low, range.high));
  const needed = `${range.capped === "above" ? "Over " : range.capped === "below" ? "Under " : ""}${percent(range.base)}`;
  return <Card title={`${NEEDS[implied.kind]}: needed and delivered`}>
    <dl className={styles.needs}>
      <div>
        <dt>Today&apos;s price needs</dt><dd>{needed}</dd>
        <span className={styles.needTrack} aria-hidden="true"><span style={{ left: `${start}%`, width: `${at(Math.max(range.low, range.high)) - start}%` }} /><i style={{ left: `${at(range.base)}%` }} /></span>
      </div>
      {actual.map((item) => <div key={item.label}>
        <dt>{item.label}</dt><dd>{percent(item.value)}</dd>
        <span className={styles.needTrack} aria-hidden="true"><i style={{ left: `${at(item.value)}%` }} /></span>
      </div>)}
    </dl>
    <p className={styles.caption}>The band runs from {range.text}: what the price needs if you want one point less or one point more than {percent(brief.discount_rate)} a year.{brief.rate_basis && ` ${brief.rate_basis}`}</p>
  </Card>;
}

export function BriefTab({ s, deeperHref }: { s: QuantSnapshot; deeperHref?: string }) {
  const brief = s.brief;
  if (!brief || brief.status === "unavailable") return <Card title="Brief"><p className={styles.unavailable}>{brief?.reason ?? "This snapshot has no brief. Reload the page to build one."}</p></Card>;
  const currency = s.currency ?? "USD";
  return <>
    <Card title={brief.verdict.title} action={<span className={styles.sub}>First look, not a research run</span>}>
      <p className={styles.patternLead}>{brief.verdict.line}</p>
      <div className={styles.chartFoot}>
        <p>Calculated from filed figures and the share price. No model was used for this part, and no one has reviewed it.</p>
        <dl className={styles.footStats}>
          <div><dt>Market value</dt><dd>{compact(brief.market_cap, currency)}</dd></div>
          <div><dt>{brief.net_cash !== null && brief.net_cash < 0 ? "Net debt" : "Net cash"}</dt><dd>{compact(brief.net_cash === null ? null : Math.abs(brief.net_cash), currency)}</dd></div>
          <div><dt>Figures to</dt><dd>{brief.through ?? DASH}</dd></div>
        </dl>
      </div>
    </Card>
    {deeperHref && <WrittenBrief key={s.ticker} ticker={s.ticker} deeperHref={deeperHref} deeperLabel={s.research ? "Open research" : "Go deeper"} />}
    <PriceNeeds brief={brief} />
    {brief.signals.length > 0 && <Card title="What stands out">
      <div className={styles.rules}>{brief.signals.map((signal) => <div key={signal.text} className={styles.rule} data-rule={signal.tone === "good" ? "pass" : "fail"}>
        <span className={styles.mark} data-status={signal.tone === "good" ? "pass" : "fail"} aria-hidden="true">{signal.tone === "good" ? "+" : "−"}</span>
        <span><span className={styles.srOnly}>{signal.tone === "good" ? "In its favour: " : "Against it: "}</span>{signal.text}</span>
      </div>)}</div>
    </Card>}
    <Card title={`Results, ${currency} millions`} flush>
      <div className={styles.tableBox}>
        <table className={styles.table}>
          <thead><tr><th scope="col">Period</th><th scope="col">Revenue</th><th scope="col">Growth</th><th scope="col">{brief.margin_label}</th><th scope="col">Net income</th><th scope="col">Free cash flow</th></tr></thead>
          <tbody>{brief.periods.map((period) => <tr key={period.label}>
            <th scope="row">{period.label}</th><td>{millions(period.revenue)}</td><td>{percent(period.growth)}</td><td>{percent(period.margin)}</td><td>{millions(period.net_income)}</td><td>{millions(period.free_cash_flow)}</td>
          </tr>)}</tbody>
        </table>
      </div>
    </Card>
    {brief.gaps.length > 0 && <Card title="Read this with care">
      <ul className={styles.careList}>{brief.gaps.map((gap) => <li key={gap}>{gap}</li>)}</ul>
    </Card>}
  </>;
}

import { gapText, NONE, plainProse, sharePrice } from "@/lib/research/reporting/display";
import type { ResearchMemo } from "@/lib/research/reporting/research-memo";
import styles from "./article.module.css";

const NAME = { bear: "Worst", base: "Base", bull: "Best" } as const;

export function CaseTable({ memo }: { memo: ResearchMemo }) {
  const cases = memo.valuation?.cases ?? [], c = memo.currency, year = cases.find((x) => x.targetYear)?.targetYear;
  if (!cases.length) return null;
  return <div className={styles.scroll}><table className={styles.table}>
    <thead><tr><th><span className="sr-only">Measure</span></th>{cases.map((x) => <th key={x.type}>{NAME[x.type]}</th>)}</tr></thead>
    <tbody>
      <tr><td>Chance</td>{cases.map((x) => <td key={x.type}>{x.probability === null ? NONE : `${Math.round(x.probability * 100)}%`}</td>)}</tr>
      <tr data-key=""><td>Worth today</td>{cases.map((x) => <td key={x.type}>{sharePrice(x.valueToday, c)}</td>)}</tr>
      {memo.verdict.price === null ? null : <tr><td>Against the price</td>{cases.map((x) => <td key={x.type} data-tone={x.gap === null ? undefined : x.gap < 0 ? "bad" : "good"}>{gapText(x.gap)}</td>)}</tr>}
      {cases.some((x) => x.target !== null) ? <tr><td>Possible price{year ? `, end of ${year}` : ""}</td>{cases.map((x) => <td key={x.type}>{sharePrice(x.target, c)}</td>)}</tr> : null}
      {cases.some((x) => x.exit) ? <tr data-text=""><td>Assumes it’s then worth</td>{cases.map((x) => <td key={x.type}>{x.exit ? plainProse(x.exit) : NONE}</td>)}</tr> : null}
    </tbody>
  </table></div>;
}

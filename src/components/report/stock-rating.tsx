import styles from './report-panels.module.css';
type Row=Record<string,any>;

function latestRating(artifacts:Row[]):Row|null {
  let best:Row|null=null;
  for(const a of artifacts) if(a?.artifact_type==='stock_rating'&&(!best||Number(a.artifact_version??0)>Number(best.artifact_version??0)))best=a;
  const c=best?.content_json;
  return c&&typeof c==='object'?c as Row:null;
}

const pct=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)?`${v<0?'−':'+'}${Math.abs(v*100).toFixed(1)}%`:'—';

export function StockRatingPanel({artifacts}:{artifacts:Row[]}) {
  const r=latestRating(artifacts);
  if(!r)return null;
  return <div className={styles.targets} aria-label="Stock rating">
    {r.status==='rated'
      ? <table className={styles.numbers}>
          <tbody>
            <tr><th scope="row">Valuation grade</th><td><b className={styles.grade}>{r.valuation_grade}</b> {r.valuation_label} ({pct(r.adjusted_deviation)} vs base value, confidence-adjusted)</td></tr>
            <tr><th scope="row">Combined grade</th><td><b className={styles.grade}>{r.composite_grade}</b> {r.composite_label}{r.macro?.status==='unavailable'?' (no credit term yet)':''}</td></tr>
            <tr><th scope="row">Confidence</th><td>{r.confidence} / 100 · {String(r.data_quality).toLowerCase()} data quality</td></tr>
          </tbody>
        </table>
      : <p className={styles.caption}>Rating withheld: {r.withheld_reason}</p>}
  </div>;
}

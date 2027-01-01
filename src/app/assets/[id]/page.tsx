"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import ui from "@/components/research-ui.module.css";
import styles from "./page.module.css";
import { AssetHero, Leadership } from "@/components/company/company";
import { kindLabel } from "@/components/asset-cards";
import { Fold } from "@/components/ui/fold";
import { Card, Tag } from "@/components/ui/primitives";
import { readApi } from "@/lib/ui/api-read";
import { detailReads } from "@/lib/ui/page-data";
import { preloadReads } from "@/lib/ui/preload-reads";
import { PageLoading } from "@/components/ui/loading";
import { RUN_DEPTHS } from "@/lib/research/run-flow";
import type { RunOutcome } from "@/lib/research/reporting/outcome";
import { runStatusWord, stateTone, statusTone } from "@/lib/research/run-status";
import { NONE, dayText, plainProse, testName } from "@/lib/research/reporting/display";
import { plainLabel } from "@/lib/research/reporting/plain-english";

interface AssetDetail {
  id: string; canonical_name: string; asset_kind: string; sector: string | null; industry: string | null; description: string | null;
  base_currency: string | null; home_country: string | null;
  listings?: { symbol: string; exchange: string | null; is_primary: boolean }[];
}
interface ResearchRun { id: string; run_type: string; status: string; research_question: string | null; created_at: string; outcome?: RunOutcome | null; waiting_stage_key?: string | null; latest_decision?: string | null }
interface CostSlice { cost: number }
interface BacktestRun { id: string; status: string; strategy_name: string | null; strategy_prompt: string; benchmark_symbol: string | null; metrics_json: Record<string, unknown> | null; error_message: string | null }
interface MonitorCheck { status: string; refresh_due: boolean; reasons: string[]; checked_at: string; newer_run: boolean }

const depthName = (type: string) => RUN_DEPTHS.find((depth) => depth.value === type)?.label ?? plainLabel(type);
const percent = (value: unknown) => typeof value === "number" && Number.isFinite(value) ? `${value < 0 ? "−" : ""}${Math.abs(value * 100).toFixed(1)}%` : NONE;
const decimal = (value: unknown) => typeof value === "number" && Number.isFinite(value) ? value.toFixed(2) : NONE;
const cleanTicker = (symbol: string | undefined) => symbol?.replace(/_TEST.*$/, "") ?? null;
const getJson = async <T,>(url: string, fallback: T): Promise<T> => {
  const reply = await readApi(url).catch(() => null);
  return reply?.ok ? reply.body as T : fallback;
};

function MonitorStatus({ monitor, assetId }: { monitor: MonitorCheck; assetId: string }) {
  if (!monitor.refresh_due) return null;
  return <Card title="Time to refresh" className={styles.monitor}>
    <ul>{monitor.reasons.map((reason, index) => <li key={index}>{plainProse(reason)}</li>)}</ul>
    <p className={ui.muted}>{monitor.newer_run ? "Newer research already exists." : `Checked ${dayText(monitor.checked_at)}. Nothing starts until you ask for it.`}</p>
    {!monitor.newer_run && <Link href={`/assets/${assetId}/run?new=1`} className={ui.secondary}>Refresh research</Link>}
  </Card>;
}

export default function AssetDetailPage() {
  const assetId = useParams().id as string;
  preloadReads(detailReads(assetId));
  const [asset, setAsset] = useState<AssetDetail | null>(null);
  const [runs, setRuns] = useState<ResearchRun[]>([]);
  const [spent, setSpent] = useState<number | null>(null);
  const [tests, setTests] = useState<BacktestRun[]>([]);
  const [monitor, setMonitor] = useState<MonitorCheck | null>(null);
  const [loading, setLoading] = useState(true);
  const [runsFailed, setRunsFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const retry = () => { setLoading(true); setAttempt((n) => n + 1); };

  useEffect(() => {
    let live = true;
    const [detailUrl, runsUrl, costUrl, monitorUrl] = detailReads(assetId);
    void Promise.all([getJson<AssetDetail | null>(detailUrl, null), getJson<ResearchRun[] | null>(runsUrl, null), getJson<CostSlice[]>(costUrl, []), getJson<MonitorCheck | null>(monitorUrl, null)])
      .then(async ([detail, found, costs, check]) => {
        const sorted = [...(Array.isArray(found) ? found : [])].sort((a, b) => b.created_at.localeCompare(a.created_at));
        if (!live) return;
        setAsset(detail); setRuns(sorted); setRunsFailed(!Array.isArray(found)); setMonitor(check);
        setSpent(Array.isArray(costs) && costs.length ? costs.reduce((sum, slice) => sum + Number(slice.cost || 0), 0) : null);
        setLoading(false);
        const results = sorted[0] ? await getJson<BacktestRun[]>(`/api/research-runs/${sorted[0].id}/backtests`, []) : [];
        if (live) setTests(Array.isArray(results) ? results : []);
      });
    return () => { live = false; };
  }, [assetId, attempt]);

  if (loading) return <div className={ui.page}><PageLoading shape="detail" label="Loading the company" /></div>;
  if (!asset) return <div className={ui.page}><p className={ui.error} role="alert">This company couldn’t be loaded.<button type="button" onClick={retry}>Try again</button></p><Link href="/assets" className={ui.textLink}>Back to research</Link></div>;
  const listing = asset.listings?.find((item) => item.is_primary) || asset.listings?.[0];
  const facts = ([["Sector", asset.sector], ["Industry", asset.industry], ["Country", asset.home_country], ["Exchange", listing?.exchange], ["Reports in", asset.base_currency], ["Type", kindLabel(asset.asset_kind)]] as const).filter(([, value]) => value);

  return <div className={`${ui.page} ${ui.withBack}`}>
    <Link href={`/assets/${assetId}/view`} className={ui.back}><ArrowLeft size={14} />Back to the research</Link>
    <AssetHero assetId={assetId} name={asset.canonical_name} ticker={asset.asset_kind === "equity" ? cleanTicker(listing?.symbol) : null} watch meta={[asset.sector]} />
    <div className={styles.stack}>
      {monitor && <MonitorStatus monitor={monitor} assetId={assetId} />}
      <div className={ui.grid}>
        <Card title="About" className={ui.s7}>
          {asset.description && <p className={styles.about}>{plainProse(asset.description)}</p>}
          <dl className={styles.facts}>{facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        </Card>
        <Leadership subject={{ asset_id: assetId }} className={ui.s5} />
      </div>
      <Card title="Research so far" action={spent ? <span className={ui.muted}>${spent.toFixed(2)} spent</span> : undefined}>
        {runs.length ? <ul className={styles.runs}>{runs.map((run) => {
          const word = runStatusWord(run.status, run.waiting_stage_key, run.latest_decision, run.outcome);
          return <li key={run.id}><Link href={`/assets/${assetId}/run?run=${run.id}`}><span><strong>{depthName(run.run_type)}</strong><small>{dayText(run.created_at)}</small></span><Tag tone={statusTone(word)}>{word}</Tag></Link></li>;
        })}</ul> : runsFailed ? <p className={ui.error} role="alert">Past research couldn’t be loaded.<button type="button" onClick={retry}>Try again</button></p> : <p className={ui.empty}>No research yet.</p>}
      </Card>
      {tests.length > 0 && <Card>
        <Fold title="Trading-rule tests" hint={`${tests.length} rules tried on past prices`}>
          <div className={ui.table}><table>
            <thead><tr><th>Rule</th><th>Compared with</th><th>Result</th><th className={ui.num}>Return</th><th className={ui.num}>Return for the risk</th><th className={ui.num}>Worst fall</th></tr></thead>
            <tbody>{tests.map((test) => <tr key={test.id}>
              <td><div className="font-medium">{testName(test.strategy_name)}</div><div className={ui.rowMeta}>{plainProse(test.error_message || test.strategy_prompt)}</div></td>
              <td>{test.benchmark_symbol || NONE}</td><td><Tag tone={stateTone(test.status)}>{plainLabel(test.status)}</Tag></td>
              <td className={ui.num}>{percent(test.metrics_json?.total_return)}</td><td className={ui.num}>{decimal(test.metrics_json?.sharpe)}</td><td className={ui.num}>{percent(test.metrics_json?.max_drawdown)}</td>
            </tr>)}</tbody>
          </table></div>
        </Fold>
      </Card>}
    </div>
  </div>;
}

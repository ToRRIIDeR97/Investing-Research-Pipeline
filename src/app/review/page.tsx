"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, ArrowUpRight, Lock } from "lucide-react";
import ui from "@/components/research-ui.module.css";
import styles from "./review.module.css";
import { CompanyLogo } from "@/components/company/company";
import { Card, Tag, type TagTone } from "@/components/ui/primitives";
import { FindingsDonut, ScenarioPicker, ValueMeter, type CaseKey, type FindingsGroup } from "@/components/interactive";
import { ReviewFindings } from "@/components/review-findings";
import { ReviewDecision, type DecisionExtras } from "@/components/review-decision";
import { reviewGate } from "@/lib/research/reporting/depth";
import { plainProse } from "@/lib/research/reporting/display";
import { verdictLine, type ResearchMemo } from "@/lib/research/reporting/research-memo";
import type { ReportDocument } from "@/lib/research/reporting/report";
import { AssetRows, stageOf, type AssetOverview } from "@/components/asset-cards";
import { waitingOnYou } from "@/lib/research/run-flow";
import { currentReviews } from "@/lib/review/queue-rules";
import type { ReviewQueueItem, ReviewSummary } from "@/lib/review/review-queue";
import { decisionOptions, groupFindingsByChapter, refusalWords, reviewBody, reviewOutcomeLabel, withReportCheck, type ReviewChoice } from "@/lib/review/review-view";
import { formatGap } from "@/lib/ui/chart-math";
import { readApi, warmApi } from "@/lib/ui/api-read";
import { HOME_READS } from "@/lib/ui/page-data";
import { preloadReads } from "@/lib/ui/preload-reads";
import { InlineLoading, PageLoading } from "@/components/ui/loading";

type Row = Record<string, any>;

export default function ReviewsPage() {
  preloadReads(HOME_READS);
  return <Suspense fallback={<div className={ui.page}><PageLoading shape="list" label="Loading reviews" /></div>}><Reviews /></Suspense>;
}

function reviewOutcome(review: ReviewSummary["review"] | null | undefined): [string, TagTone] {
  const tone: TagTone = !review ? "neutral" : review.positionable ? "good" : review.trackable ? "waiting" : "bad";
  return [reviewOutcomeLabel(review), tone];
}

const ticker = (item: { asset_kind: string; asset_slug: string }) => item.asset_kind === "equity" ? item.asset_slug.toUpperCase() : null;

const reportUrl = (runId: string) => `/api/research-runs/${encodeURIComponent(runId)}/report`;

async function fetchQueue(runId: string | null): Promise<ReviewQueueItem[]> {
  const { ok, body: data } = await readApi(`/api/review/queue${runId ? `?run=${encodeURIComponent(runId)}` : ""}`);
  if (!ok) throw new Error("queue");
  return Array.isArray(data) ? data : [];
}

function Reviews() {
  const runId = useSearchParams().get("run");
  const router = useRouter();
  const [items, setItems] = useState<ReviewQueueItem[] | null>(null);
  const [error, setError] = useState("");
  const [assets, setAssets] = useState<AssetOverview[]>([]);
  const [overview, setOverview] = useState<"loading" | "ready" | "failed">("loading");
  const [overviewAttempt, setOverviewAttempt] = useState(0);
  const [decided, setDecided] = useState<string | null>(null);

  const load = useCallback(() => fetchQueue(runId).then((data) => { setError(""); setItems(data); }, () => setError("Your reviews couldn’t be loaded.")), [runId]);
  useEffect(() => { if (runId) warmApi([reportUrl(runId)]); void load(); }, [load, runId]);

  useEffect(() => { readApi("/api/assets/overview").then(({ ok, body: data }) => { if (!ok) throw new Error(); setAssets(Array.isArray(data) ? data : []); setOverview("ready"); }, () => setOverview("failed")); }, [items, overviewAttempt]);

  if (runId) {
    const item = items?.find((i) => i.run_id === runId);
    if (items && !item) return <div className={`${ui.page} ${ui.withBack}`}>
      <Link href="/review" className={ui.back}><ArrowLeft size={14} />Reviews</Link>
      <p className={ui.banner}>This research isn’t waiting for a decision any more.</p>
    </div>;
    if (!item) return <div className={ui.page}>{error ? <p className={ui.error} role="alert">{error}<button type="button" onClick={() => void load()}>Try again</button></p> : <PageLoading shape="report" label="Loading the review" />}</div>;
    return <ReviewRun key={item.run_id} item={item} onDecided={(message) => { setDecided(message); void load(); router.push("/review"); }} />;
  }

  const current = items ? currentReviews(items) : [];
  const plans = waitingOnYou([], assets), open = new Set(current.map((item) => item.asset_id));
  const past = assets.filter((asset) => stageOf(asset, open).key === "done");
  return <div className={ui.page}>
    <header className={ui.heading}><div className={ui.titleGroup}><h1>Reviews</h1></div></header>
    <p className={ui.intro}>Plans to approve, and reports that finished on their own.</p>
    {decided && <p className={ui.banner} role="status">{decided}</p>}
    {error ? <p className={ui.error} role="alert">{error}<button type="button" onClick={() => void load()}>Try again</button></p>
      : !items ? <PageLoading shape="list" label="Loading reviews" />
      : !current.length && !plans.length && overview === "loading" ? <PageLoading shape="list" label="Loading reviews" />
      : !current.length && !plans.length && overview === "ready" ? <Card><div className={styles.clear}><h2>All clear</h2><p>Finished reports and new plans show up here.</p><Link href="/assets" className={ui.secondary}>See all research</Link></div></Card>
      : <div className={styles.queue}>{plans.map((plan) => <section key={plan.run_id} className={styles.queueCard} aria-label={plan.asset_name}>
          <div className={styles.who}><CompanyLogo subject={{ asset_id: plan.asset_id }} name={plan.asset_name} ticker={plan.ticker} size={44} /><div><h2>{plan.asset_name}</h2><span>The main research starts only after you approve the plan.</span></div></div>
          <div className={styles.outcome}><Tag tone="waiting">{plan.label}</Tag></div><span aria-hidden="true" />
          <Link href={plan.href} className={ui.primary} aria-label={`Check the plan for ${plan.asset_name}`}>Check the plan</Link>
        </section>)}{current.map((item) => {
        const s = item.summary;
        const [outcome, tone] = reviewOutcome(s?.review);
        const older = items.filter((other) => other.replaced_by === item.run_id).length;
        return <section key={item.run_id} className={styles.queueCard} aria-label={item.asset_name}>
          <div className={styles.who}>
            <CompanyLogo subject={{ asset_id: item.asset_id }} name={item.asset_name} size={44} />
            <div><h2>{item.asset_name}</h2>{(ticker(item) || older > 0) && <span>{[ticker(item), older ? `replaces ${older} older ${older === 1 ? "report" : "reports"}` : null].filter(Boolean).join(" · ")}</span>}</div>
          </div>
          <div className={styles.stat}><strong data-tone={s?.gap == null ? undefined : s.gap < 0 ? "bad" : "good"}>{formatGap(s?.gap ?? null)}</strong><span>against the price</span></div>
          <div className={styles.outcome}><Tag tone={tone}>{outcome}</Tag></div>
          <Link href={`/review?run=${item.run_id}`} className={ui.primary} aria-label={`Open ${item.asset_name} review`}>Open</Link>
        </section>;
      })}</div>}
    {overview === "failed" && <p className={ui.error} role="alert">Plans waiting for approval couldn’t be loaded.<button type="button" onClick={() => setOverviewAttempt((n) => n + 1)}>Try again</button></p>}
    {past.length > 0 && <><h2 className={styles.past}>Finished</h2><Card><AssetRows assets={past} /></Card></>}
  </div>;
}

interface LoadedReport {
  document: ReportDocument | null; memo: ResearchMemo | null; review: Row | null;
  unchecked: boolean;
}

const CHECKED_REPORT = new Set(["validated", "accepted"]);

function donutGroups(review: Row | null, sections: { id: string; title: string }[]): FindingsGroup[] {
  const groups = groupFindingsByChapter(review, sections).filter((g) => g.findings.length).sort((a, b) => b.serious - a.serious);
  const rows = groups.map((g) => ({ title: g.title, serious: g.serious, counts: g.counts as Record<string, number> }));
  if (rows.length <= 5) return rows;
  const rest = rows.slice(4);
  const counts: Record<string, number> = {};
  for (const r of rest) for (const [k, v] of Object.entries(r.counts)) counts[k] = (counts[k] ?? 0) + (v ?? 0);
  return [...rows.slice(0, 4), { title: `${rest.length} more`, serious: rest.reduce((n, r) => n + r.serious, 0), counts }];
}

function ReviewRun({ item, onDecided }: { item: ReviewQueueItem; onDecided: (message: string) => void }) {
  const [report, setReport] = useState<LoadedReport | null>(null);
  const [loadError, setLoadError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState<CaseKey>("base");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    readApi(reportUrl(item.run_id)).then(({ ok, body: data }) => {
      if (!ok) throw new Error();
      if (cancelled) return;
      const document: ReportDocument | null = data.report_document ?? null;
      const hash = document?.content_hash;
      const artifacts: Row[] = Array.isArray(data.artifacts) ? data.artifacts : [];
      const review = artifacts.find((a) => a.type === "report_review" && hash && a.content_json?.report_hash === hash)?.content_json ?? null;
      const required = artifacts.some((a) => a.type === "research_plan" && a.content_json?.report_standard);
      const status = String(artifacts.find((a) => a.type === "report_document")?.status ?? "");
      setReport({ document, memo: data.memo ?? null, review, unchecked: required && (!document || !CHECKED_REPORT.has(status)) });
    }).catch(() => { if (!cancelled) setLoadError("The report couldn't be loaded."); });
    return () => { cancelled = true; };
  }, [item.run_id, attempt]);

  const document = report?.document ?? null;
  const gate = report?.review ? reviewGate(report.review) : null;
  const options = withReportCheck(decisionOptions(report ? {
    conclusion_status: document?.conclusion_status ?? null,
    review: gate ? { verdict: gate.verdict == null ? null : String(gate.verdict), open_severe: gate.open_severe, blocking: gate.blocking, trackable: gate.trackable, positionable: gate.positionable } : null,
  } : null), Boolean(report?.unchecked));
  const sections = (document?.sections ?? []).map((s: Row) => ({ id: String(s.id ?? ""), title: String(s.title ?? s.id ?? "") }));
  const memo = report?.memo ?? null;
  const v = memo?.verdict;
  const currency = memo?.currency ?? item.summary?.currency ?? "USD";
  const price = v?.price ?? item.summary?.price ?? null;
  const values = v?.valuationComplete ? v.values : { bear: null, base: item.summary?.value ?? null, bull: null };
  const [outcome, tone] = reviewOutcome(report ? (gate ? { verdict: gate.verdict == null ? null : String(gate.verdict), open_severe: gate.open_severe, blocking: gate.blocking, trackable: gate.trackable, positionable: gate.positionable } : null) : item.summary?.review);

  async function submit(choice: ReviewChoice, extras: DecisionExtras) {
    if (!document && choice !== "watch" && choice !== "reject") { setSubmitError(refusalWords("REPORT_NOT_READY")); return; }
    setSubmitting(true);
    setSubmitError(null);
    try {
      const ratings = Object.fromEntries(Object.entries(extras.ratings).filter(([, value]) => value !== ""));
      const res = await fetch(`/api/research-runs/${item.run_id}/review`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...reviewBody(choice, { ack: extras.ack, reportHash: document?.content_hash ?? null }), reviewedBy: "user",
          ...(extras.conviction ? { conviction: extras.conviction } : {}), ...(extras.whatWouldChangeMind.trim() ? { whatWouldChangeMind: extras.whatWouldChangeMind.trim() } : {}),
          ...(Object.keys(ratings).length ? { rubricRatings: ratings } : {}),
          ...(choice === "back" && extras.whatShouldChange.trim() ? { openQuestions: extras.whatShouldChange.trim() } : {}) }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setSubmitError(refusalWords(body?.code, body?.error, { reportUnchecked: Boolean(report?.unchecked) }));
        return;
      }
      onDecided(choice === "back" ? `${item.asset_name} is sent back for more work.` : `Decision recorded for ${item.asset_name}.`);
    } catch { setSubmitError(refusalWords(null)); }
    finally { setSubmitting(false); }
  }

  return <div className={`${ui.page} ${ui.withBack}`}>
    <Link href="/review" className={ui.back}><ArrowLeft size={14} />Reviews</Link>
    <header className={styles.hero}>
      <div className={styles.who}>
        <CompanyLogo subject={{ asset_id: item.asset_id }} name={item.asset_name} size={56} />
        <div><h1>{item.asset_name}</h1>
          <p className={styles.meta}>{ticker(item) && <span>{ticker(item)}</span>}{item.replaced_by ? <Tag tone="neutral">Replaced by a newer report</Tag> : item.settled ? <Tag tone="neutral">Finished, no decision recorded</Tag> : <Tag tone="waiting">Needs your decision</Tag>}</p></div>
      </div>
      <Link href={`/assets/${item.asset_id}/view?view=memo&run=${item.run_id}`} className={ui.secondary}>Open full report<ArrowUpRight size={14} /></Link>
    </header>
    {loadError && <p className={ui.error} role="alert">{loadError}<button type="button" onClick={() => { setLoadError(""); setAttempt((n) => n + 1); }}>Try again</button></p>}
    <div className={styles.layout}>
      <div className={styles.main}>
        <Card title="What it's worth">
          {!report && !loadError ? <InlineLoading label="Loading the valuation" lines={3} />
            : v && !v.valuationComplete ? <p className={styles.empty}>{v.withheldReason ?? "The valuation was withheld."}</p>
            : <>
              <ValueMeter price={price} values={values} selected={values[selected] == null ? "base" : selected} currency={currency} />
              {values.bear != null && values.bull != null && <ScenarioPicker values={values} price={price} selected={selected} onSelect={setSelected} currency={currency} />}
              {memo && <p className={styles.note}>{verdictLine(memo)}</p>}
            </>}
        </Card>

        <section id="ai-review" aria-labelledby="ai-review-title" className={styles.cardSection}>
          <div className={styles.cardHead}><h2 id="ai-review-title">AI review</h2><Tag tone={tone}>{outcome.replace(/^AI review:\s*/, "").replace(/^./, (c) => c.toUpperCase())}</Tag></div>
          {report ? <>
            {report.review && <FindingsDonut groups={donutGroups(report.review, sections)} />}
            {!options.position.allowed && <div className={styles.blocked} role="note">
              <h3><Lock size={14} aria-hidden="true" />Why it&apos;s blocked</h3>
              <ul>{options.position.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
            </div>}
            <ReviewFindings review={report.review} sections={sections} />
          </> : !loadError && <InlineLoading label="Loading the AI review" lines={3} />}
        </section>

        <Card title="The report says">
          {memo?.verdict.summary ? <blockquote className={styles.quote}>“{plainProse(memo.verdict.summary)}”</blockquote>
            : report ? <p className={styles.empty}>The report gives no conclusion to quote.</p> : <InlineLoading label="Loading the report" />}
          {memo?.otherSide && <div className={styles.otherSide}><h3>The other side</h3><p>{plainProse(memo.otherSide)}</p></div>}
        </Card>
      </div>
      <aside className={styles.side}>
        <ReviewDecision options={options} onSubmit={submit} submitting={submitting} disabled={!report} error={submitError} />
      </aside>
    </div>
  </div>;
}

"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import ui from "@/components/research-ui.module.css";
import styles from "./home.module.css";
import { AssetCards, stageOf, type AssetOverview } from "@/components/asset-cards";
import { CompanyLogo } from "@/components/company/company";
import { money } from "@/components/visuals/valuation-visuals";
import { BigNumber, Card, Tag } from "@/components/ui/primitives";
import { formatGap } from "@/lib/ui/chart-math";
import { currentReviews } from "@/lib/review/queue-rules";
import { waitingOnYou } from "@/lib/research/run-flow";
import { readApi } from "@/lib/ui/api-read";
import { HOME_READS } from "@/lib/ui/page-data";
import { preloadReads } from "@/lib/ui/preload-reads";
import { PageLoading } from "@/components/ui/loading";
import { TriggeredAlerts } from "@/components/alerts/alerts-card";
import { WatchlistSection } from "@/components/watchlist/watchlist";
import { askForWatchlist } from "@/components/watchlist/watch-star";

interface ReviewItem { run_id: string; asset_id: string; asset_name: string; run_type: string; priority?: string | null; research_question?: string | null }

const STAGES = [["review", "Needs your decision"], ["plan", "Needs plan approval"], ["running", "Researching"], ["done", "Finished"], ["stopped", "Stopped"], ["idea", "Not started"]] as const;

function homeVerdict(s: NonNullable<AssetOverview["snapshot"]>): string {
  const { base, bull } = s.values, unsure = s.price_verified ? "" : " This price hasn’t been checked against a second source.";
  if (base == null || s.price == null) return "There isn’t enough here yet to compare the value with the price.";
  if (bull != null && bull < s.price) return `Even our best case, ${money(bull, s.currency)} a share, is below the price.${unsure}`;
  const best = bull != null ? ` Our best case is ${money(bull, s.currency)}.` : "";
  return `Our middle case is ${base < s.price ? "below" : "above"} the price.${best}${unsure}`;
}

const greeting = (hour: number) => hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";

export default function HomePage() {
  preloadReads(HOME_READS);
  const [assets, setAssets] = useState<AssetOverview[]>([]);
  const [queue, setQueue] = useState<ReviewItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [now, setNow] = useState<Date | null>(null);

  async function load() {
    setLoading(true);
    setError("");
    try {
      const [assetsRes, queueRes] = await Promise.all(HOME_READS.map(readApi));
      if (!assetsRes.ok || !queueRes.ok) throw new Error();
      setAssets(assetsRes.body);
      const queueData = queueRes.body;
      setQueue(Array.isArray(queueData) ? currentReviews(queueData as (ReviewItem & { replaced_by?: string | null })[]) : []);
    } catch { setError("Unable to load your workspace."); }
    finally { setLoading(false); }
  }
  useEffect(() => { setNow(new Date()); askForWatchlist(); void load(); }, []);

  const featured = [...assets].filter((a) => a.snapshot?.values.base != null)
    .sort((a, b) => String(b.snapshot_run?.created_at).localeCompare(String(a.snapshot_run?.created_at)))[0] ?? null;
  const fs = featured?.snapshot ?? null;
  const featuredReview = featured ? queue.find((item) => item.asset_id === featured.id) : undefined;
  const waiting = waitingOnYou(queue, assets);
  const decisions = waiting.length;
  const reviewing = new Set(queue.map((item) => item.asset_id));

  return <div className={ui.page}>
    <header className={styles.header}>
      <div>
        <p className={styles.date}>{now ? now.toLocaleDateString("en-US", { weekday: "long", day: "numeric", month: "long" }) : " "}</p>
        <h1>{now ? greeting(now.getHours()) : "Welcome back"}. {loading || error ? "" : decisions ? `${decisions} ${decisions === 1 ? "thing is" : "things are"} waiting on you.` : "Nothing is waiting on you."}</h1>
      </div>
    </header>

    <TriggeredAlerts />

    {loading ? <PageLoading shape="cards" label="Loading your research" /> : error ? <p className={ui.error} role="alert">{error}<button onClick={() => void load()}>Try again</button></p> : <>
      {featured && fs && <Card className={styles.featured}>
        <div className={styles.featuredHead}>
          <CompanyLogo subject={{ asset_id: featured.id }} name={featured.canonical_name} ticker={featured.ticker} size={64} />
          <div><h2>{featured.canonical_name}</h2><Tag tone={stageOf(featured, reviewing).tone}>{stageOf(featured, reviewing).label}</Tag></div>
        </div>
        <div className={styles.featuredNumbers}>
          <BigNumber label="Worth today" value={money(fs.values.base, fs.currency)} />
          <BigNumber label="Price" value={money(fs.price, fs.currency)} />
          <div className={styles.gap}><span>Against the price</span><strong data-tone={fs.gap.base == null ? undefined : fs.gap.base < 0 ? "bad" : "good"}>{formatGap(fs.gap.base)}</strong></div>
        </div>
        <p className={styles.verdict}>{homeVerdict(fs)}</p>
        <div className={styles.featuredActions}>
          <Link className={ui.primary} href={`/assets/${featured.id}/view?view=memo&run=${featured.snapshot_run?.id}`}>Read the research</Link>
          {featuredReview ? <Link className={ui.secondary} href={`/review?run=${featuredReview.run_id}`}>Review the report</Link>
            : <Link className={ui.secondary} href={`/assets/${featured.id}/view?view=valuation&run=${featured.snapshot_run?.id}`}>See the valuation</Link>}
        </div>
      </Card>}

      <WatchlistSection showEmpty headClass={styles.sectionHead} />

      <div className={styles.layout}>
        <section aria-labelledby="research-title" className={styles.main}>
          <div className={styles.sectionHead}><h2 id="research-title">Your research</h2><Link href="/assets" className={ui.textLink}>All research</Link></div>
          {assets.length ? <AssetCards assets={assets} reviewing={reviewing} />
            : <Card><p className={ui.empty}>No companies yet. <Link href="/research/new" className={ui.textLink}>Start research</Link> to add one.</p></Card>}
        </section>
        <aside className={styles.side}>
          <section aria-labelledby="waiting-title">
          <div className={styles.sectionHead}><h2 id="waiting-title">Waiting on you</h2><Link href="/review" className={ui.textLink}>Open queue</Link></div>
          <Card>
            {waiting.length ? <div className={styles.queue}>{waiting.map((item) =>
              <Link key={item.run_id} href={item.href} className={styles.queueRow} aria-label={`${item.kind === "plan" ? "Approve" : "Review"} ${item.asset_name}`}>
                <CompanyLogo subject={{ asset_id: item.asset_id }} name={item.asset_name} ticker={item.ticker} size={32} />
                <strong>{item.asset_name}</strong>
                <Tag tone="waiting">{item.label}</Tag>
              </Link>)}</div> : <p className={ui.empty}>Nothing to approve or review. Plans and reports that need you show up here.</p>}
          </Card>
          </section>
          <section aria-labelledby="stand-title">
          <div className={styles.sectionHead}><h2 id="stand-title">Where things stand</h2></div>
          <Card>
            {assets.length ? <dl className={styles.stand}>{STAGES.map(([key, label]) => [key, label, assets.filter((a) => stageOf(a, reviewing).key === key).length] as const).filter(([, , count]) => count > 0).map(([key, label, count]) => <div key={key}><dt>{label}</dt><dd>{count}</dd></div>)}</dl> : <p className={ui.empty}>No companies yet.</p>}
          </Card>
          </section>
        </aside>
      </div>
    </>}
  </div>;
}

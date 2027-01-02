"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import ui from "@/components/research-ui.module.css";
import styles from "./home.module.css";
import { AssetLine, AssetLines, stageOf, type AssetOverview } from "@/components/asset-cards";
import { CompanyLogo } from "@/components/company/company";
import { money } from "@/components/visuals/valuation-visuals";
import { BigNumber, Card, Tag } from "@/components/ui/primitives";
import { changedView, comparedPrice } from "@/lib/research/price-now";
import { axisDay, formatGap } from "@/lib/ui/chart-math";
import { currentReviews } from "@/lib/review/queue-rules";
import { waitingOnYou } from "@/lib/research/run-flow";
import { PageLoading } from "@/components/ui/loading";
import { AlertsCard, TriggeredAlerts } from "@/components/alerts/alerts-card";
import { WatchlistSection } from "@/components/watchlist/watchlist";
import { useWatchlist } from "@/components/watchlist/watch-star";

interface ReviewItem { run_id: string; asset_id: string; asset_name: string; run_type: string; priority?: string | null; research_question?: string | null }

const STAGES = [["review", "Needs your decision"], ["plan", "Needs plan approval"], ["running", "Researching"], ["done", "Finished"], ["stopped", "Stopped"], ["idea", "Not started"]] as const;

function homeVerdict(s: NonNullable<AssetOverview["snapshot"]>, price: number | null, newer: boolean): string {
  const { base, bull } = s.values, unsure = newer || s.price_verified ? "" : " Price not double-checked.";
  if (base == null || price == null) return "Not enough yet to compare value with price.";
  if (bull != null && bull < price) return `Even our best case, ${money(bull, s.currency)} a share, is below the price.${unsure}`;
  const best = bull != null ? ` Our best case is ${money(bull, s.currency)}.` : "";
  return `Our middle case is ${base < price ? "below" : "above"} the price.${best}${unsure}`;
}

const greeting = (hour: number) => hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";

export default function HomePage() {
  const [assets, setAssets] = useState<AssetOverview[]>([]);
  const [queue, setQueue] = useState<ReviewItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [now, setNow] = useState<Date | null>(null);

  const { items: watched } = useWatchlist();

  async function load() {
    setLoading(true);
    setError("");
    try {
      const [assetsRes, queueRes] = await Promise.all([fetch("/api/assets/overview"), fetch("/api/review/queue?summary=0")]);
      if (!assetsRes.ok || !queueRes.ok) throw new Error();
      setAssets(await assetsRes.json());
      const queueData = await queueRes.json();
      setQueue(Array.isArray(queueData) ? currentReviews(queueData as (ReviewItem & { replaced_by?: string | null })[]) : []);
    } catch { setError("Unable to load your workspace."); }
    finally { setLoading(false); }
  }
  useEffect(() => { setNow(new Date()); void load(); }, []);

  const featured = [...assets].filter((a) => a.snapshot?.values.base != null)
    .sort((a, b) => String(b.snapshot_run?.created_at).localeCompare(String(a.snapshot_run?.created_at)))[0] ?? null;
  const fs = featured?.snapshot ?? null, at = fs ? comparedPrice(fs, featured?.price_now) : null, flipped = fs ? changedView(fs, featured?.price_now) : null;
  const changed = assets.filter((a) => a.snapshot && changedView(a.snapshot, a.price_now)).length;
  const featuredReview = featured ? queue.find((item) => item.asset_id === featured.id) : undefined;
  const waiting = waitingOnYou(queue, assets);
  const decisions = waiting.length;
  const reviewing = new Set(queue.map((item) => item.asset_id));

  return <div className={ui.page}>
    <header className={styles.header}>
      <div>
        <p className={styles.date}>{now ? now.toLocaleDateString("en-US", { weekday: "long", day: "numeric", month: "long" }) : " "}</p>
        <h1>{now ? greeting(now.getHours()) : "Welcome back"}. {loading || error ? "" : decisions ? `${decisions} ${decisions === 1 ? "thing is" : "things are"} waiting on you.` : changed ? `The price has changed ${changed === 1 ? "one view" : `${changed} views`}.` : "Nothing is waiting on you."}</h1>
      </div>
    </header>

    <TriggeredAlerts />

    {loading ? <PageLoading shape="cards" label="Loading your research" /> : error ? <p className={ui.error} role="alert">{error}<button onClick={() => void load()}>Try again</button></p> : <>
      <div className={styles.layout}>
        <div className={styles.main}>
      {featured && fs && <Card className={styles.featured}>
        <div className={styles.featuredHead}>
          <CompanyLogo subject={{ asset_id: featured.id }} name={featured.canonical_name} ticker={featured.ticker} size={64} />
          <div><h2>{featured.canonical_name}</h2><Tag tone={stageOf(featured, reviewing).tone}>{stageOf(featured, reviewing).label}</Tag></div>
        </div>
        <div className={styles.featuredNumbers}>
          <BigNumber label="Worth today" value={money(fs.values.base, fs.currency)} />
          <BigNumber label={at?.day ? `Price, ${axisDay(at.day)}` : "Price"} value={money(at?.price, fs.currency)} />
          <div className={styles.gap}><span>Against the price</span><strong data-tone={at?.gap == null ? undefined : at.gap < 0 ? "bad" : "good"}>{formatGap(at?.gap)}</strong></div>
        </div>
        <p className={styles.verdict}>{flipped && fs.price_date ? <><b>The price has changed the view.</b> The report said “{flipped.from.toLowerCase()}” at {money(fs.price, fs.currency)} on {axisDay(fs.price_date)}. Now: {flipped.to.toLowerCase()}.</> : <>{homeVerdict(fs, at?.price ?? null, Boolean(at?.newer))}{at?.newer && fs.price != null && fs.price_date ? ` The report compared it with ${money(fs.price, fs.currency)} on ${axisDay(fs.price_date)} (${formatGap(fs.gap.base)}).` : ""}</>}</p>
        <div className={styles.featuredActions}>
          <Link className={ui.primary} href={`/assets/${featured.id}/view?view=memo&run=${featured.snapshot_run?.id}`}>Read the research</Link>
          {featuredReview ? <Link className={ui.secondary} href={`/review?run=${featuredReview.run_id}`}>Review the report</Link>
            : <Link className={ui.secondary} href={`/assets/${featured.id}/view?view=valuation&run=${featured.snapshot_run?.id}`}>See the valuation</Link>}
        </div>
      </Card>}
        <section aria-labelledby="research-title">
          <div className={styles.sectionHead}><h2 id="research-title">Your research</h2>{assets.length > 0 && <p className={styles.stand}>{STAGES.map(([key, label]) => [key, label, assets.filter((a) => stageOf(a, reviewing).key === key).length] as const).filter(([, , count]) => count > 0).map(([key, label, count]) => <span key={key}><b>{count}</b> {label.toLowerCase()}</span>)}</p>}<Link href="/assets" className={ui.textLink}>All research</Link></div>
          {assets.length ? <Card flush><AssetLines>{assets.map((asset) => <AssetLine key={asset.id} asset={asset} reviewing={reviewing} />)}</AssetLines></Card>
            : <Card><p className={ui.empty}>No companies yet. <Link href="/research/new" className={ui.textLink}>Start research</Link></p></Card>}
        </section>
        <WatchlistSection showEmpty alerts={false} headClass={styles.sectionHead} />
        </div>
        <aside className={styles.side}>
          <Card title="Waiting on you" action={<Link href="/review" className={ui.textLink}>Open queue</Link>}>
            {waiting.length ? <div className={styles.queue}>{waiting.map((item) =>
              <Link key={item.run_id} href={item.href} className={styles.queueRow} aria-label={`${item.kind === "plan" ? "Approve" : "Review"} ${item.asset_name}`}>
                <CompanyLogo subject={{ asset_id: item.asset_id }} name={item.asset_name} ticker={item.ticker} size={32} />
                <strong>{item.asset_name}</strong>
                <Tag tone="waiting">{item.label}</Tag>
              </Link>)}</div> : <p className={ui.empty}>Nothing to approve or review.</p>}
          </Card>
          {watched !== null && <AlertsCard symbols={watched.map((i) => i.ticker)} />}
        </aside>
      </div>
    </>}
  </div>;
}

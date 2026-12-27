"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Search } from "lucide-react";
import ui from "@/components/research-ui.module.css";
import cards from "@/components/asset-cards.module.css";
import styles from "./assets.module.css";
import { AssetCard, AssetRow, stageOf, type AssetOverview } from "@/components/asset-cards";
import { currentReviews } from "@/lib/review/queue-rules";
import { Card, Segmented } from "@/components/ui/primitives";
import { PageLoading } from "@/components/ui/loading";

const kinds = [["", "All"], ["equity", "Equity"], ["crypto_asset", "Crypto"], ["commodity", "Commodity"]];
const kindLabelOf = (value: string) => kinds.find(([v]) => v === value)?.[1] ?? "All";
const stages = [["review", "Needs your decision"], ["plan", "Needs plan approval"], ["running", "Researching"], ["done", "Finished"], ["idea", "Not started"], ["stopped", "Stopped"]] as const;

export default function AssetsPage() {
  return <Suspense fallback={<div className={ui.page}><PageLoading shape="list" label="Loading your companies" /></div>}><Assets /></Suspense>;
}

function Assets() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const [assets, setAssets] = useState<AssetOverview[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [kind, setKind] = useState(() => kinds.some(([v]) => v && v === params.get("kind")) ? params.get("kind")! : "");
  const [stage, setStage] = useState(() => stages.some(([v]) => v === params.get("stage")) ? params.get("stage")! : "");
  const [query, setQuery] = useState(() => (params.get("q") ?? "").slice(0, 200));
  const [layout, setLayout] = useState<"cards" | "list">(() => params.get("layout") === "cards" ? "cards" : "list");
  const [reviewing, setReviewing] = useState<ReadonlySet<string>>(new Set());

  useEffect(() => {
    const next = new URLSearchParams();
    if (stage) next.set("stage", stage);
    if (kind) next.set("kind", kind);
    if (query.trim()) next.set("q", query.trim());
    if (layout === "cards") next.set("layout", "cards");
    const search = next.toString();
    if (search !== params.toString()) router.replace(search ? `${pathname}?${search}` : pathname, { scroll: false });
  }, [stage, kind, query, layout, params, pathname, router]);

  async function load() {
    setLoading(true);
    setError("");
    try {
      const [res, queueRes] = await Promise.all([fetch("/api/assets/overview"), fetch("/api/review/queue?summary=0")]);
      if (!res.ok) throw new Error();
      const data = await res.json();
      setAssets(Array.isArray(data) ? data : []);
      const queue = queueRes.ok ? await queueRes.json() : [];
      setReviewing(new Set((Array.isArray(queue) ? currentReviews(queue as { asset_id: string; replaced_by?: string | null }[]) : []).map((item) => item.asset_id)));
    } catch { setError("Your companies couldn’t be loaded."); }
    finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, []);
  const needle = query.trim().toLowerCase();
  const visible = assets.filter((asset) => (!kind || asset.asset_kind === kind) && (!stage || stageOf(asset, reviewing).key === stage)
    && [asset.canonical_name, asset.slug, asset.ticker ?? "", asset.asset_kind, asset.sector ?? ""].some((value) => value.toLowerCase().includes(needle)));
  const shownKinds = kinds.filter(([value]) => !value || value === kind || assets.some((asset) => asset.asset_kind === value)).map(([, label]) => label);
  const plain = !kind && !stage && !needle, waiting = plain ? visible.filter((asset) => ["review", "plan"].includes(stageOf(asset, reviewing).key)) : [];
  const rest = visible.filter((asset) => !waiting.includes(asset));
  const show = (list: AssetOverview[]) => layout === "cards" ? <div className={cards.cards}>{list.map((asset) => <AssetCard key={asset.id} asset={asset} reviewing={reviewing} />)}</div>
    : <Card><div className={cards.list}>{list.map((asset) => <AssetRow key={asset.id} asset={asset} reviewing={reviewing} />)}</div></Card>;
  const counts = Object.fromEntries(stages.map(([key]) => [key, assets.filter((a) => stageOf(a, reviewing).key === key).length]));

  return <div className={ui.page}>
    <header className={ui.heading}>
      <div className={ui.titleGroup}><h1>Research</h1></div>
    </header>

    <div className={styles.toolbar}>
      <div className={styles.stages} role="group" aria-label="Where research stands">
        <button type="button" aria-pressed={stage === ""} onClick={() => setStage("")} aria-label={loading ? "All" : `All, ${assets.length}`}>All<span aria-hidden="true">{loading ? "–" : assets.length}</span></button>
        {stages.filter(([key]) => counts[key] || stage === key).map(([key, label]) => <button key={key} type="button" aria-pressed={stage === key}
          aria-label={loading ? label : `${label}, ${counts[key]}`} onClick={() => setStage(stage === key ? "" : key)}>{label}<span aria-hidden="true">{loading ? "–" : counts[key]}</span></button>)}
      </div>
      <div className={styles.controls}>
        <div className={ui.search}><Search size={14} aria-hidden="true" /><input type="search" data-page-search="" aria-keyshortcuts="/" aria-label="Filter companies" placeholder="Search by name, ticker or sector" value={query} onChange={(event) => setQuery(event.target.value)} /></div>
        {shownKinds.length > 2 && <Segmented label="Type" options={shownKinds} value={kindLabelOf(kind)} onChange={(label) => setKind(kinds.find(([, l]) => l === label)?.[0] ?? "")} />}
        <Segmented label="Layout" options={["List", "Cards"] as const} value={layout === "list" ? "List" : "Cards"} onChange={(v) => setLayout(v === "List" ? "list" : "cards")} />
      </div>
    </div>

    {loading ? <PageLoading shape={layout === "cards" ? "cards" : "list"} label="Loading your companies" /> : error ? <p className={ui.error} role="alert">{error}<button onClick={() => void load()}>Try again</button></p>
      : !visible.length ? <Card>{query || kind || stage
        ? <p className={ui.empty}>No companies match. <button type="button" className={ui.textLink} onClick={() => { setQuery(""); setKind(""); setStage(""); }}>Clear filters</button></p>
        : <p className={ui.empty}>No companies yet. <Link href="/research/new" className={ui.textLink}>Start research</Link> to add one.</p>}</Card>
      : <>
        {waiting.length > 0 && <><h2 className={styles.section}>Needs you</h2>{show(waiting)}</>}
        {rest.length > 0 && <>{waiting.length > 0 && <h2 className={styles.section}>Everything else</h2>}{show(rest)}</>}
      </>}
  </div>;
}

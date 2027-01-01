"use client";
import Link from "next/link";
import type { AssetOverview } from "@/lib/research/asset-overview";
import { CompanyLogo } from "@/components/company/company";
import { MiniRuler, money } from "@/components/visuals/valuation-visuals";
import { formatGap } from "@/lib/ui/chart-math";
import { Tag } from "@/components/ui/primitives";
import { useGradualList } from "@/components/ui/use-gradual-list";
import { stageOf } from "@/lib/research/run-status";

export { stageOf, STAGE_KEY } from "@/lib/research/run-status";
import ui from "@/components/research-ui.module.css";
import styles from "./asset-cards.module.css";

export type { AssetOverview };
export const words = (value?: string | null) => value ? value.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()) : "";
export const kindLabel = (kind: string) => kind.replace(/_asset/g, "").replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

export function researchHrefFor(asset: Pick<AssetOverview, "canonical_name" | "ticker">) {
  const q = new URLSearchParams({ name: asset.canonical_name });
  if (asset.ticker) q.set("ticker", asset.ticker);
  return `/research/new?${q}`;
}

export function AssetCard({ asset, reviewing }: { asset: AssetOverview; reviewing?: ReadonlySet<string> }) {
  const stage = stageOf(asset, reviewing);
  const s = asset.snapshot;
  const page = `/assets/${asset.id}/view`;
  const canRun = stage.key === "idea" || stage.key === "stopped" || stage.key === "done";
  return <article className={styles.card}>
    <div className={styles.cardHead}>
      <CompanyLogo subject={{ asset_id: asset.id }} name={asset.canonical_name} ticker={asset.ticker} size={48} />
      <div className={styles.cardTitle}>
        <Link href={page} className={styles.stretch}><strong>{asset.canonical_name}</strong></Link>
        <span>{[asset.ticker, kindLabel(asset.asset_kind), asset.sector].filter(Boolean).join(" · ")}</span>
      </div>
    </div>
    <div><Tag tone={stage.tone}>{stage.label}</Tag></div>
    {s && s.values.base != null ? <>
      <dl className={styles.numbers}>
        <div><dt>Price</dt><dd>{money(s.price, s.currency)}</dd></div>
        <div><dt>Worth</dt><dd>{money(s.values.base, s.currency)}</dd></div>
        <div><dt>Best case</dt><dd>{money(s.values.bull, s.currency)}</dd></div>
        <div><dt>Against price</dt><dd data-tone={s.gap.base == null ? undefined : s.gap.base < 0 ? "bad" : "good"}>{formatGap(s.gap.base)}</dd></div>
      </dl>
      <MiniRuler snapshot={s} />
    </> : <div className={styles.cardActions}>
      <Link href={page} className={ui.secondary}>Open page</Link>
      {canRun && <Link href={researchHrefFor(asset)} className={ui.primary}>{stage.key === "idea" ? "Start research" : "Refresh research"}</Link>}
    </div>}
  </article>;
}

export function AssetRow({ asset, href, reviewing }: { asset: AssetOverview; href?: string; reviewing?: ReadonlySet<string> }) {
  const stage = stageOf(asset, reviewing);
  const s = asset.snapshot;
  return <Link href={href ?? `/assets/${asset.id}/view`} className={styles.row}>
    <CompanyLogo subject={{ asset_id: asset.id }} name={asset.canonical_name} ticker={asset.ticker} size={36} />
    <span className={styles.rowName}><strong>{asset.canonical_name}</strong><span>{[asset.ticker, kindLabel(asset.asset_kind)].filter(Boolean).join(" · ")}</span></span>
    <Tag tone={stage.tone}>{stage.label}</Tag>
    <span className={styles.rowValue}>{s?.values.base != null ? <><span><small>Worth </small>{money(s.values.base, s.currency)}</span><em data-tone={s.gap.base == null ? undefined : s.gap.base < 0 ? "bad" : "good"}>{formatGap(s.gap.base)}</em></> : "—"}</span>
  </Link>;
}

export function AssetCards({ assets, reviewing }: { assets: readonly AssetOverview[]; reviewing?: ReadonlySet<string> }) {
  return <div className={styles.cards}>{useGradualList(assets).map((asset) => <AssetCard key={asset.id} asset={asset} reviewing={reviewing} />)}</div>;
}

export function AssetRows({ assets, reviewing }: { assets: readonly AssetOverview[]; reviewing?: ReadonlySet<string> }) {
  return <div className={styles.list}>{useGradualList(assets).map((asset) => <AssetRow key={asset.id} asset={asset} reviewing={reviewing} />)}</div>;
}

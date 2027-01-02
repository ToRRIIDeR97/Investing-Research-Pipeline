"use client";
import Link from "next/link";
import type { AssetOverview } from "@/lib/research/asset-overview";
import { CompanyLogo } from "@/components/company/company";
import { MiniRuler, money } from "@/components/visuals/valuation-visuals";
import { formatGap } from "@/lib/ui/chart-math";
import { Tag } from "@/components/ui/primitives";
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

/** Home's list: every company with its price, worth and next action on one line; stacks on phones. */
export function AssetLine({ asset, reviewing }: { asset: AssetOverview; reviewing?: ReadonlySet<string> }) {
  const stage = stageOf(asset, reviewing), s = asset.snapshot, page = `/assets/${asset.id}/view`;
  const valued = s?.values.base != null, canRun = stage.key === "idea" || stage.key === "stopped" || (stage.key === "done" && !valued);
  const range = s && s.values.bear != null && s.values.bull != null ? `${money(s.values.bear, s.currency)} to ${money(s.values.bull, s.currency)}` : "—";
  return <li className={styles.line} data-valued={valued ? "" : undefined}>
    <span className={styles.lineWho}>
      <CompanyLogo subject={{ asset_id: asset.id }} name={asset.canonical_name} ticker={asset.ticker} size={36} />
      <span className={styles.rowName}><Link href={page} className={styles.stretch}><strong>{asset.canonical_name}</strong></Link><span>{[asset.ticker, kindLabel(asset.asset_kind), asset.sector].filter(Boolean).join(" · ")}</span></span>
    </span>
    <span className={styles.lineStatus}><Tag tone={stage.tone}>{stage.label}</Tag></span>
    {([["Price", s && valued ? money(s.price, s.currency) : "—"], ["Worth", s && valued ? money(s.values.base, s.currency) : "—"], ["Worst to best", range]] as const).map(([label, value]) =>
      <span key={label} className={styles.lineNum}><small>{label}</small>{value}</span>)}
    <span className={styles.lineNum} data-tone={s?.gap.base == null ? undefined : s.gap.base < 0 ? "bad" : "good"}><small>Against price</small>{s && valued ? formatGap(s.gap.base) : "—"}</span>
    <span className={styles.lineAction}>{canRun ? <Link href={researchHrefFor(asset)} className={ui.textLink}>{stage.key === "idea" ? "Start research" : "Refresh research"}</Link> : <Link href={page} className={ui.textLink}>Open page</Link>}</span>
  </li>;
}

export function AssetLines({ children }: { children: React.ReactNode }) {
  return <div className={styles.lines}>
    <div className={styles.lineHead} aria-hidden="true"><span>Company</span><span>Status</span><span>Price</span><span>Worth</span><span>Worst to best</span><span>Against price</span><span /></div>
    <ul>{children}</ul>
  </div>;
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

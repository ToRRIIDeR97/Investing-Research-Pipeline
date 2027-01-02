"use client";
import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { SlideLayers, useSlidingIndicator } from "@/components/ui/sliding";
import primitives from "@/components/ui/primitives.module.css";
import { WatchStar } from "@/components/watchlist/watch-star";
import { sharePrice } from "@/lib/research/reporting/display";
import { CompanyLogo } from "./company";
import { MoreMenu, type MenuItem } from "./more-menu";
import styles from "./header.module.css";

export type Quote = { currency: string; last: number; day: string; change: number | null; splits: { ex_day: string }[] };

export function useQuote(assetId: string): Quote | null {
  const [quote, setQuote] = useState<{ id: string; value: Quote } | null>(null);
  useEffect(() => {
    let live = true;
    fetch(`/api/assets/${assetId}/prices?range=3M`).then((r) => (r.ok ? r.json() : null)).then((data) => {
      const points: { day: string; close: number }[] = Array.isArray(data?.points) ? data.points : [], last = points.at(-1), first = points[0]?.close;
      if (live && last) setQuote({ id: assetId, value: { currency: String(data.currency ?? "USD"), last: last.close, day: last.day, change: first && points.length > 1 ? last.close / first - 1 : null, splits: Array.isArray(data.splits) ? data.splits : [] } });
    }).catch(() => undefined);
    return () => { live = false; };
  }, [assetId]);
  return quote?.id === assetId ? quote.value : null;
}

export function CompanyHeader({ assetId, name, ticker, industry, quote, status, menu, children }: { quote: Quote | null; assetId: string; name: string; ticker: string | null; industry: string | null; status?: ReactNode; menu: MenuItem[]; children?: ReactNode }) {
  const change = quote?.change ?? null;
  return <header className={styles.header}>
    <CompanyLogo subject={{ asset_id: assetId }} name={name} ticker={ticker} size={52} />
    <div className={styles.text}>
      <h1>{name}</h1>
      <p><span>{[ticker, industry].filter(Boolean).join(" · ")}{quote ? <>{ticker || industry ? " · " : ""}<b>{sharePrice(quote.last, quote.currency)}</b>{change === null ? null : <> <em data-tone={change < 0 ? "bad" : "good"}>{change < 0 ? "−" : "+"}{Math.abs(change * 100).toFixed(1)}%</em> in 3 months</>}</> : null}</span>{status}</p>
    </div>
    <div className={styles.actions}>{ticker ? <WatchStar ticker={ticker} name={name} assetId={assetId} /> : null}<MoreMenu items={menu} />{children}</div>
  </header>;
}

export function PageTabs({ label, tabs }: { label: string; tabs: { key: string; label: string; href: string; current: boolean }[] }) {
  const bar = useSlidingIndicator<HTMLElement>({ dragTouch: false });
  return <nav ref={bar} aria-label={label} className={`${primitives.segmented} ${styles.tabs}`}><SlideLayers />{tabs.map((tab) => <Link key={tab.key} href={tab.href} aria-current={tab.current ? "page" : undefined}>{tab.label}</Link>)}</nav>;
}

"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Search } from "lucide-react";
import { readApi } from "@/lib/ui/api-read";
import { prefetchPage, useLinkIntent, warmPage } from "@/components/ui/link-intent";
import { SlideLayers, useSlidingIndicator } from "@/components/ui/sliding";
import { PragmaMark } from "@/components/brand/logo";
import { CompanyLogo } from "@/components/company/company";
import { reviewCount } from "@/lib/review/queue-rules";
import styles from "./app-shell.module.css";
import { InlineLoading } from "@/components/ui/loading";
import { assetSearchLabel, isSearchShortcut, matchAssets, type SearchableAsset as Asset } from "@/lib/ui/asset-search";

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const nav = useSlidingIndicator<HTMLElement>({ dragTouch: false });
  const [assets, setAssets] = useState<Asset[] | null>(null);
  const [searchError, setSearchError] = useState(false);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [pendingReviews, setPendingReviews] = useState<number | null>(null);

  useLinkIntent();
  useEffect(() => { setOpen(false); setQuery(""); }, [pathname]);
  useEffect(() => {
    const strip = document.querySelector<HTMLElement>('nav[aria-label="Main"]'), link = strip?.querySelector<HTMLElement>("[aria-current]");
    if (strip && link) strip.scrollLeft = link.offsetLeft - (strip.clientWidth - link.offsetWidth) / 2;
  }, [pathname, pendingReviews]);
  useEffect(() => {
    const pointer = () => { document.documentElement.dataset.input = "pointer"; };
    const keyboard = () => { document.documentElement.dataset.input = "keyboard"; };
    const outside = (event: PointerEvent) => { if (box.current && !box.current.contains(event.target as Node)) setOpen(false); };
    const shortcut = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = Boolean(target?.closest("input, textarea, select, [contenteditable='true']"));
      if (event.defaultPrevented || !input.current || !isSearchShortcut(event, typing)) return;
      event.preventDefault();
      const page = event.key === "/" ? Array.from(document.querySelectorAll<HTMLInputElement>("[data-page-search]")).find((el) => el.getClientRects().length) : undefined;
      (page ?? input.current).focus();
      (page ?? input.current).select();
    };
    window.addEventListener("pointerdown", pointer); window.addEventListener("keydown", keyboard); window.addEventListener("pointerdown", outside);
    window.addEventListener("keydown", shortcut);
    return () => { window.removeEventListener("pointerdown", pointer); window.removeEventListener("keydown", keyboard); window.removeEventListener("pointerdown", outside); window.removeEventListener("keydown", shortcut); };
  }, []);
  useEffect(() => {
    if (pathname === "/login") return;
    let cancelled = false;
    readApi("/api/review/queue?summary=0").then(({ ok, body: data }) => { if (!cancelled && ok && Array.isArray(data)) setPendingReviews(reviewCount(data)); }).catch(() => {});
    return () => { cancelled = true; };
  }, [pathname]);

  async function loadAssets() {
    if (assets) return;
    setSearchError(false);
    try {
      const { ok, body: data } = await readApi("/api/assets");
      if (!ok) throw new Error();
      setAssets(Array.isArray(data) ? data : []);
    } catch { setSearchError(true); }
  }

  const matches = matchAssets(assets ?? [], query);
  const next = open && matches[active] ? `/assets/${matches[active].id}/view` : null;
  useEffect(() => { if (next) prefetchPage(router, next); }, [next, router]);
  const go = (asset: Asset) => { const href = `/assets/${asset.id}/view`; setOpen(false); warmPage(href); router.push(href); };
  const current = (prefix: string) => (prefix === "/" ? pathname === "/" : pathname.startsWith(prefix)) ? "page" as const : undefined;

  return (
    <div className={styles.shell}>
      <header className={styles.header}>
        <div className={styles.bar}>
          <Link href="/" className={styles.brand} aria-label="Pragma Research home"><PragmaMark size={26} /><span>Pragma Research</span></Link>
          <nav ref={nav} className={styles.nav} aria-label="Main">
            <SlideLayers />
            <Link href="/" aria-current={current("/")}>Home</Link>
            <Link href="/quant" aria-current={current("/quant")}>Quant</Link>
            <Link href="/screener" aria-current={current("/screener")}>Screener</Link>
            <Link href="/assets" aria-current={current("/assets")}>Research</Link>
            <Link href="/markets" aria-current={current("/markets")}>Markets</Link>
            <Link href="/portfolio" aria-current={current("/portfolio")}>Portfolio</Link>
            <Link href="/themes" aria-current={current("/themes")}>Themes</Link>
            <Link href="/review" aria-current={current("/review")}>Reviews{pendingReviews ? <span className={styles.count}>{pendingReviews}</span> : null}</Link>
            <Link href="/settings" aria-current={current("/settings")}>Settings</Link>
          </nav>
          <div className={styles.tools}>
            <div className={styles.search} ref={box}
              onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOpen(false); }}
              onKeyDown={(event) => { if (event.key === "Escape" && open) { event.preventDefault(); setOpen(false); input.current?.focus(); } }}>
              <Search size={14} aria-hidden="true" />
              <input ref={input} type="search" role="combobox" aria-expanded={open} aria-controls="asset-search-results" aria-label="Search companies" placeholder="Search"
                aria-autocomplete="list" aria-keyshortcuts="/ Control+K Meta+K"
                aria-activedescendant={open && matches[active] ? `asset-search-${matches[active].id}` : undefined}
                value={query}
                onFocus={() => { void loadAssets(); setOpen(true); }}
                onClick={() => setOpen(true)}
                onChange={(event) => { setQuery(event.target.value); setActive(0); setOpen(true); }}
                onKeyDown={(event) => {
                  if (event.key === "Escape") return;
                  if (!open && (event.key === "ArrowDown" || event.key === "ArrowUp")) { event.preventDefault(); setOpen(true); return; }
                  if (event.key === "ArrowDown") { event.preventDefault(); setActive((i) => Math.min(i + 1, Math.max(matches.length - 1, 0))); }
                  if (event.key === "ArrowUp") { event.preventDefault(); setActive((i) => Math.max(i - 1, 0)); }
                  if (event.key === "Enter" && open && matches[active]) { event.preventDefault(); go(matches[active]); }
                }} />
              {open && <div id="asset-search-results" role="listbox" aria-label="Assets" className={styles.results}>
                {searchError ? <p role="alert">Search is unavailable. <button type="button" onClick={() => void loadAssets()}>Try again</button></p>
                  : !assets ? <InlineLoading label="Loading assets" />
                  : !matches.length ? <p>No assets found.</p>
                  : matches.map((asset, index) => <button type="button" role="option" id={`asset-search-${asset.id}`} aria-selected={index === active} key={asset.id} onMouseEnter={() => setActive(index)} onClick={() => go(asset)}>
                    <CompanyLogo subject={{ asset_id: asset.id }} name={asset.canonical_name} size={26} /><span className={styles.resultName}>{asset.canonical_name}</span><span className={styles.ticker}>{assetSearchLabel(asset)}</span>
                  </button>)}
              </div>}
            </div>
            <Link href="/research/new" className={styles.start}>Start research</Link>
          </div>
        </div>
      </header>
      <main className={styles.main}>{children}</main>
    </div>
  );
}

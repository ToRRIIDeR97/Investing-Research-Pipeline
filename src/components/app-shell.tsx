"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Search } from "lucide-react";
import { SlideLayers, useSlidingIndicator } from "@/components/ui/sliding";
import { PragmaMark } from "@/components/brand/logo";
import { CompanyLogo } from "@/components/company/company";
import { TICKER_PATTERN } from "@/lib/quant/ticker";
import { reviewCount } from "@/lib/review/queue-rules";
import styles from "./app-shell.module.css";
import { InlineLoading } from "@/components/ui/loading";
import { assetSearchLabel, isSearchShortcut, matchAssets, type SearchableAsset as Asset } from "@/lib/ui/asset-search";

type Stock = { ticker: string; name: string };

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const nav = useSlidingIndicator<HTMLElement>({ dragTouch: false });
  const [assets, setAssets] = useState<Asset[] | null>(null);
  const [found, setFound] = useState<{ q: string; items: Stock[] } | null>(null);
  const [searchError, setSearchError] = useState(false);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [pendingReviews, setPendingReviews] = useState<number | null>(null);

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
    fetch("/api/review/queue?summary=0").then((res) => res.ok ? res.json() : null).then((data) => { if (!cancelled && Array.isArray(data)) setPendingReviews(reviewCount(data)); }).catch(() => {});
    return () => { cancelled = true; };
  }, [pathname]);

  async function loadAssets() {
    if (assets) return;
    setSearchError(false);
    try {
      const response = await fetch("/api/assets");
      if (!response.ok) throw new Error();
      const data = await response.json();
      setAssets(Array.isArray(data) ? data : []);
    } catch { setSearchError(true); }
  }

  const matches = matchAssets(assets ?? [], query);
  // Nothing researched matches, so offer any listed stock in Quant.
  const needle = query.trim(), wanted = open && assets && needle && !matches.length ? needle : "";
  const stocks = found?.q === needle ? found : null;
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    const settle = (items: Stock[]) => {
      const typed = wanted.toUpperCase();
      if (live) setFound({ q: wanted, items: items.length || !TICKER_PATTERN.test(typed) ? items : [{ ticker: typed, name: `Open ${typed}` }] });
    };
    const timer = setTimeout(() => {
      fetch(`/api/quant-finder?q=${encodeURIComponent(wanted)}`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null))
        .then((d) => settle(Array.isArray(d?.results) ? d.results.slice(0, 8) : [])).catch(() => settle([]));
    }, 160);
    return () => { live = false; clearTimeout(timer); };
  }, [wanted]);
  const openStock = (ticker: string) => { setOpen(false); router.push(`/quant/${encodeURIComponent(ticker)}`); };
  const go = (asset: Asset) => { setOpen(false); router.push(`/assets/${asset.id}/view`); };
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
                aria-activedescendant={open && matches[active] ? `asset-search-${matches[active].id}` : open && stocks?.items[active] ? `asset-search-${stocks.items[active].ticker}` : undefined}
                value={query}
                onFocus={() => { void loadAssets(); setOpen(true); }}
                onClick={() => setOpen(true)}
                onChange={(event) => { setQuery(event.target.value); setActive(0); setOpen(true); }}
                onKeyDown={(event) => {
                  if (event.key === "Escape") return;
                  if (!open && (event.key === "ArrowDown" || event.key === "ArrowUp")) { event.preventDefault(); setOpen(true); return; }
                  if (event.key === "ArrowDown") { event.preventDefault(); setActive((i) => Math.min(i + 1, Math.max((matches.length || stocks?.items.length || 0) - 1, 0))); }
                  if (event.key === "ArrowUp") { event.preventDefault(); setActive((i) => Math.max(i - 1, 0)); }
                  if (event.key === "Enter" && open && matches[active]) { event.preventDefault(); go(matches[active]); }
                  else if (event.key === "Enter" && open && stocks?.items[active]) { event.preventDefault(); openStock(stocks.items[active].ticker); }
                }} />
              {open && <div id="asset-search-results" role="listbox" aria-label="Assets" className={styles.results}>
                {searchError ? <p role="alert">Search is unavailable. <button type="button" onClick={() => void loadAssets()}>Try again</button></p>
                  : !assets ? <InlineLoading label="Loading assets" />
                  : !matches.length ? !stocks ? <InlineLoading label="Looking up stocks" />
                    : !stocks.items.length ? <p>No company or stock found.</p>
                    : stocks.items.map((stock, index) => <button type="button" role="option" id={`asset-search-${stock.ticker}`} aria-selected={index === active} key={stock.ticker} onMouseEnter={() => setActive(index)} onClick={() => openStock(stock.ticker)}>
                      <CompanyLogo subject={null} name={stock.name} ticker={stock.ticker} size={26} /><span className={styles.resultName}>{stock.name}</span><span className={styles.ticker}>{stock.ticker} · Quant</span>
                    </button>)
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

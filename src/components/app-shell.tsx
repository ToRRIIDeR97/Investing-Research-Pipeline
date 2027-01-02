"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ChartNoAxesCombined, ChartPie, FileText, Globe, House, Inbox, Layers, ListFilter, Search, Settings, type LucideIcon } from "lucide-react";
import { SlideLayers, useSlidingIndicator } from "@/components/ui/sliding";
import { PragmaMark } from "@/components/brand/logo";
import { CompanyLogo } from "@/components/company/company";
import { reviewCount } from "@/lib/review/queue-rules";
import styles from "./app-shell.module.css";
import { InlineLoading } from "@/components/ui/loading";
import { assetSearchLabel, isSearchShortcut, matchAssets, type SearchableAsset as Asset } from "@/lib/ui/asset-search";

type NavLink = { href: string; label: string; icon: LucideIcon };
/** The desktop sidebar groups these; the tablet and phone strip lists them in the same order. */
const NAV: { title?: string; links: NavLink[] }[] = [
  { links: [{ href: "/", label: "Home", icon: House }, { href: "/review", label: "Reviews", icon: Inbox }] },
  { title: "Find ideas", links: [{ href: "/quant", label: "Quant", icon: ChartNoAxesCombined }, { href: "/screener", label: "Screener", icon: ListFilter }, { href: "/markets", label: "Markets", icon: Globe }, { href: "/themes", label: "Themes", icon: Layers }] },
  { title: "Your work", links: [{ href: "/assets", label: "Research", icon: FileText }, { href: "/portfolio", label: "Portfolio", icon: ChartPie }] },
  { links: [{ href: "/settings", label: "Settings", icon: Settings }] },
];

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
  const go = (asset: Asset) => { setOpen(false); router.push(`/assets/${asset.id}/view`); };
  const current = (prefix: string) => (prefix === "/" ? pathname === "/" : pathname.startsWith(prefix)) ? "page" as const : undefined;

  return (
    <div className={styles.shell}>
      <aside className={styles.sidebar}>
        <Link href="/" className={styles.brand} aria-label="Pragma Research home"><PragmaMark size={26} /><span>Pragma Research</span></Link>
        <nav aria-label="Main menu">{NAV.map((group, index) => <div key={index} className={styles.group}>
          {group.title ? <p>{group.title}</p> : null}
          {group.links.map(({ href, label, icon: Icon }) => <Link key={href} href={href} aria-current={current(href)}>
            <Icon size={17} strokeWidth={1.8} aria-hidden="true" />{label}{href === "/review" && pendingReviews ? <span className={styles.count}>{pendingReviews}</span> : null}
          </Link>)}
        </div>)}</nav>
      </aside>
      <header className={styles.header}>
        <div className={styles.bar}>
          <Link href="/" className={styles.brand} aria-label="Pragma Research home"><PragmaMark size={26} /><span>Pragma Research</span></Link>
          <nav ref={nav} className={styles.nav} aria-label="Main">
            <SlideLayers />
            {NAV.flatMap((group) => group.links).map(({ href, label }) => <Link key={href} href={href} aria-current={current(href)}>{label}{href === "/review" && pendingReviews ? <span className={styles.count}>{pendingReviews}</span> : null}</Link>)}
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

"use client";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Star } from "lucide-react";
import { checkAlertsSoon } from "@/components/alerts/alerts-state";
import type { WatchlistItem } from "@/lib/api/watchlist";
import styles from "./watchlist.module.css";

type State = { items: WatchlistItem[] | null; error: boolean };
let state: State = { items: null, error: false };
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();
const set = (next: State) => { state = next; listeners.forEach((l) => l()); };

export function loadWatchlist(force = false): Promise<void> {
  if (loading && !force) return loading;
  if (!force) checkAlertsSoon();
  loading = fetch("/api/watchlist", { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
    .then((items: WatchlistItem[]) => set({ items: Array.isArray(items) ? items : [], error: false }))
    .catch(() => { loading = null; set({ items: state.items, error: true }); });
  return loading;
}

/** Asks once per visit, so a page can start this before the part that shows it mounts. */
export const askForWatchlist = () => { if (state.items === null) void loadWatchlist(); };

export function useWatchlist(): State & { has: (ticker: string) => boolean } {
  const snap = useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => state, () => state);
  useEffect(askForWatchlist, []);
  return { ...snap, has: (t) => !!snap.items?.some((i) => i.ticker === t.toUpperCase()) };
}

async function toggle(ticker: string, name: string, assetId: string | null | undefined, on: boolean): Promise<boolean> {
  const t = ticker.toUpperCase();
  const before = state.items ?? [];
  set({ ...state, items: on ? [{ ticker: t, name, asset_id: assetId ?? null, added_at: new Date().toISOString(), snapshot: null }, ...before.filter((i) => i.ticker !== t)] : before.filter((i) => i.ticker !== t) });
  try {
    const r = on
      ? await fetch("/api/watchlist", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ticker: t, name, asset_id: assetId ?? undefined }) })
      : await fetch(`/api/watchlist/${encodeURIComponent(t)}`, { method: "DELETE" });
    if (!r.ok) throw new Error(String(r.status));
    await loadWatchlist(true);
    return true;
  } catch {
    set({ items: before, error: true });
    return false;
  }
}

export function WatchStar({ ticker, name, assetId, className, quiet }: { ticker: string; name: string; assetId?: string | null; className?: string; quiet?: boolean }) {
  const { has } = useWatchlist();
  const on = has(ticker);
  const [failed, setFailed] = useState(false);
  return <><button type="button" className={`${styles.star}${className ? ` ${className}` : ""}`} aria-pressed={on}
    aria-label={on ? `Remove ${name} from your watchlist` : `Add ${name} to your watchlist`} title={on ? "On your watchlist" : "Add to watchlist"}
    onClick={() => { setFailed(false); void toggle(ticker, name, assetId, !on).then((ok) => setFailed(!ok)); }}>
    <Star size={16} aria-hidden="true" fill={on ? "currentColor" : "none"} />
  </button>{failed && !quiet && <span className={styles.starError} role="alert">Couldn&apos;t save. Try again.</span>}</>;
}

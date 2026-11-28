/** An asset as the header search lists it: `/api/assets` rows with their listing symbols. */
export interface SearchableAsset { id: string; canonical_name: string; slug: string; symbols?: string[] }

/** The label shown beside a result: its first listing symbol, else the slug. */
export const assetSearchLabel = (asset: SearchableAsset) => asset.symbols?.[0] ?? asset.slug;

/**
 * Header search matches: name, slug or any listing symbol contains the query (so "AAPL" finds Apple, whose slug is
 * "apple"). An exact symbol or slug comes first, then names starting with the query, then the rest in list order.
 */
export function matchAssets<T extends SearchableAsset>(assets: readonly T[], query: string, limit = 8): T[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return assets.slice(0, limit);
  const rank = (asset: T) => {
    const codes = [asset.slug, ...(asset.symbols ?? [])].map((code) => code.toLowerCase());
    if (codes.includes(needle)) return 0;
    return asset.canonical_name.toLowerCase().startsWith(needle) ? 1 : 2;
  };
  return assets
    .filter((asset) => [asset.canonical_name, asset.slug, ...(asset.symbols ?? [])].some((text) => text.toLowerCase().includes(needle)))
    .map((asset, index) => ({ asset, index, rank: rank(asset) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .slice(0, limit)
    .map(({ asset }) => asset);
}

/** True for the keys that focus the header search: "/" outside a text field, or Ctrl/Cmd+K anywhere. */
export function isSearchShortcut(event: { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean }, typing: boolean): boolean {
  if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "k") return true;
  return event.key === "/" && !typing && !event.metaKey && !event.ctrlKey && !event.altKey;
}

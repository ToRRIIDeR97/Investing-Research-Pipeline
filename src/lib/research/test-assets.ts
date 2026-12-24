const E2E_SLUG = /-e2e-[0-9a-f]{6,}/i;

export function isTestAsset(asset: { slug?: string | null; canonical_name?: string | null; status?: string | null }): boolean {
  if (String(asset.status ?? "").toLowerCase() === "test") return true;
  return E2E_SLUG.test(String(asset.slug ?? ""));
}

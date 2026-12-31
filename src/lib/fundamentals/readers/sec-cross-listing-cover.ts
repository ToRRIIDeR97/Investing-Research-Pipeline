// What a filing's own cover page says about where the company is from.
type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

/** `incorporation`: the EDGAR codes a company of this market files under. `country`: the ISO code of its address. */
export type Home = { incorporation: string; country: string; alsoWithHomeAddress?: string[] };

export const HOMES: Record<string, Home> = {
  BR: { incorporation: "D5", country: "BR" },
  IN: { incorporation: "K7", country: "IN" },
  JP: { incorporation: "M0", country: "JP" },
  KR: { incorporation: "M5", country: "KR" },
  // Guernsey, Isle of Man and Jersey companies are common on the London exchange.
  GB: { incorporation: "X0", country: "GB", alsoWithHomeAddress: ["Y7", "Y8", "Y9"] },
};

const cell = (html: string, tag: string): string | null => {
  const found = new RegExp(`defref_dei_${tag}'[^>]*>[^<]*(?:</a>)?\\s*</td>\\s*<td class="text">([^<]*)`).exec(html);
  return found?.[1].trim() || null;
};

export function coverSaysHome(html: string, home: Home): boolean {
  const incorporated = cell(html, "EntityIncorporationStateCountryCode")?.toUpperCase() ?? null;
  const address = cell(html, "EntityAddressCountry")?.toUpperCase() ?? null;
  if (incorporated === home.incorporation) return true;
  if (incorporated) return !!home.alsoWithHomeAddress?.includes(incorporated) && address === home.country;
  return address === home.country;
}

export type Filings = { form?: unknown[]; filingDate?: unknown[]; accessionNumber?: unknown[] };

/** The newest annual report's cover (R1.htm), or null when there is none to read. */
export async function annualCover(cik: string, filings: Filings, forms: string[], notBefore: string, fetchImpl: FetchLike, agent: string): Promise<string | null> {
  const at = (filings.form ?? []).findIndex((form) => forms.includes(String(form)));
  if (at < 0 || String(filings.filingDate?.[at] ?? "") < notBefore) return null;
  const accession = String(filings.accessionNumber?.[at] ?? "").replace(/-/g, "");
  if (!/^\d{18}$/.test(accession)) return null;
  const response = await fetchImpl(`https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${accession}/R1.htm`, { headers: { "User-Agent": agent } });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`SEC returned ${response.status}`);
  return response.text();
}

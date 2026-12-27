// A company listed abroad that also files an annual report with the SEC. Linked only when the name, the form and the country all agree.
import { exchangeFor } from "../exchanges";
import { normalizeName } from "../names";

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;
export type CrossListing = { cik: string; name: string };

const AGENT = "ResearchOS/0.1 research-pipeline@example.com";
const ANNUAL_FORMS = ["10-K", "20-F", "40-F"];

/** Exchanges whose companies may be SEC filers under another symbol, and how the SEC writes each country. */
const COUNTRIES: Record<string, string> = {
  CA: "Canada", AU: "Australia", CH: "Switzerland", HK: "Hong Kong", MX: "Mexico", BR: "Brazil", TW: "Taiwan", ID: "Indonesia", NZ: "New Zealand",
  GB: "United Kingdom", DE: "Germany", FR: "France", NL: "Netherlands", BE: "Belgium", IT: "Italy", ES: "Spain", PT: "Portugal", SE: "Sweden",
  DK: "Denmark", FI: "Finland", NO: "Norway", AT: "Austria", IE: "Ireland", GR: "Greece", PL: "Poland", CZ: "Czech", HU: "Hungary",
};

export const crossListable = (symbol: string): boolean => !!exchangeFor(symbol).suffix && exchangeFor(symbol).country in COUNTRIES;

/** SEC titles carry tags such as "/NEW/" or "/FI" that aren't part of the name. */
const secName = (title: string) => normalizeName(title.replace(/\s*\/[A-Z]{2,4}\/?\s*$/, "").replace(/\/$/, ""));

async function json(fetchImpl: FetchLike, url: string): Promise<any> {
  const response = await fetchImpl(url, { headers: { "User-Agent": AGENT } });
  if (!response.ok) throw new Error(`SEC returned ${response.status}`);
  return response.json();
}

/** Null when nothing matches safely. Throws when the SEC can't be asked. */
export async function findCrossListing(symbol: string, name: string | null, fetchers: { tickers: FetchLike; submissions: FetchLike }): Promise<CrossListing | null> {
  if (!name || !crossListable(symbol)) return null;
  const target = normalizeName(name);
  if (!target) return null;
  const list = (await json(fetchers.tickers, "https://www.sec.gov/files/company_tickers.json")) as Record<string, { cik_str?: number; title?: string }>;
  const ciks = new Set(Object.values(list).flatMap((e) => (e.cik_str && e.title && secName(e.title) === target ? [e.cik_str] : [])));
  if (ciks.size !== 1) return null;
  const cik = String([...ciks][0]).padStart(10, "0");
  const filer = await json(fetchers.submissions, `https://data.sec.gov/submissions/CIK${cik}.json`);
  const forms: unknown[] = filer?.filings?.recent?.form ?? [];
  if (!forms.some((f) => ANNUAL_FORMS.includes(String(f)))) return null;
  const country = COUNTRIES[exchangeFor(symbol).country];
  const places = [filer.stateOfIncorporationDescription, filer.addresses?.business?.stateOrCountryDescription, filer.addresses?.business?.country,
    filer.addresses?.mailing?.stateOrCountryDescription, filer.addresses?.mailing?.country];
  if (!places.some((p) => typeof p === "string" && p.includes(country))) return null;
  return { cik, name: String(filer.name ?? name) };
}

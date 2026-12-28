// A company listed abroad that also files an annual report with the SEC. A wrong link is worse than none, so:
// Brazil, India, Japan, South Korea and the UK: a checked row of the table, or the same name and the newest annual report's
// cover naming that country. Other markets: the same name, an annual report, and the SEC's own address fields naming the country.
import { exchangeFor } from "../exchanges";
import { normalizeName } from "../names";
import { annualCover, coverSaysHome, HOMES } from "./sec-cross-listing-cover";
import { tableRow } from "./sec-cross-listing-table";

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;
export type CrossListing = { cik: string; name: string };

const AGENT = "ResearchOS/0.1 research-pipeline@example.com";
const ANNUAL_FORMS = ["10-K", "20-F", "40-F"];
/** A name alone could match a company that stopped filing years ago and whose name another now carries. */
const RECENT_DAYS = 800;

/** Exchanges whose companies may be SEC filers under another symbol, and how the SEC writes each country. */
const COUNTRIES: Record<string, string> = {
  JP: "Japan", KR: "Korea", IN: "India", CA: "Canada", AU: "Australia", CH: "Switzerland", HK: "Hong Kong", MX: "Mexico", BR: "Brazil", TW: "Taiwan", ID: "Indonesia", NZ: "New Zealand",
  GB: "United Kingdom", DE: "Germany", FR: "France", NL: "Netherlands", BE: "Belgium", IT: "Italy", ES: "Spain", PT: "Portugal", SE: "Sweden",
  DK: "Denmark", FI: "Finland", NO: "Norway", AT: "Austria", IE: "Ireland", GR: "Greece", PL: "Poland", CZ: "Czech", HU: "Hungary",
};

export const crossListable = (symbol: string): boolean => !!exchangeFor(symbol).suffix && exchangeFor(symbol).country in COUNTRIES;

/** SEC titles carry tags such as "/NEW/" or "/FI" that aren't part of the name. */
const secName = (title: string) => normalizeName(title.replace(/\s*\/[A-Z]{2,4}\/?\s*$/, "").replace(/\/$/, ""));

async function json(fetchImpl: FetchLike, url: string, missing?: null): Promise<any> {
  const response = await fetchImpl(url, { headers: { "User-Agent": AGENT } });
  if (response.status === 404 && missing === null) return null;
  if (!response.ok) throw new Error(`SEC returned ${response.status}`);
  return response.json();
}

/** Null when the SEC has no such company. */
const submissionsOf = (fetchImpl: FetchLike, cik: string) => json(fetchImpl, `https://data.sec.gov/submissions/CIK${cik}.json`, null);
const hasAnnualReport = (filer: any) => ((filer?.filings?.recent?.form ?? []) as unknown[]).some((f) => ANNUAL_FORMS.includes(String(f)));

/** Null when nothing matches safely. Throws when the SEC can't be asked. */
export async function findCrossListing(symbol: string, name: string | null, fetchers: { tickers: FetchLike; submissions: FetchLike }, now = new Date()): Promise<CrossListing | null> {
  if (!name || !crossListable(symbol)) return null;
  const target = normalizeName(name);
  if (!target) return null;
  const checked = tableRow(symbol, target);
  if (checked) {
    const cik = String(checked.cik).padStart(10, "0");
    const filer = await submissionsOf(fetchers.submissions, cik);
    return hasAnnualReport(filer) ? { cik, name: String(filer.name ?? name) } : null;
  }
  const list = (await json(fetchers.tickers, "https://www.sec.gov/files/company_tickers.json")) as Record<string, { cik_str?: number; title?: string }>;
  const ciks = new Set(Object.values(list).flatMap((e) => (e.cik_str && e.title && secName(e.title) === target ? [e.cik_str] : [])));
  if (ciks.size !== 1) return null;
  const cik = String([...ciks][0]).padStart(10, "0");
  const filer = await submissionsOf(fetchers.submissions, cik);
  if (!hasAnnualReport(filer)) return null;
  const market = exchangeFor(symbol).country, home = HOMES[market];
  if (home) {
    const notBefore = new Date(now.getTime() - RECENT_DAYS * 86_400_000).toISOString().slice(0, 10);
    const cover = await annualCover(cik, filer.filings.recent, ANNUAL_FORMS, notBefore, fetchers.submissions, AGENT);
    if (!cover || !coverSaysHome(cover, home)) return null;
  } else {
    const places = [filer.stateOfIncorporationDescription, filer.addresses?.business?.stateOrCountryDescription, filer.addresses?.business?.country,
      filer.addresses?.mailing?.stateOrCountryDescription, filer.addresses?.mailing?.country];
    if (!places.some((p) => typeof p === "string" && p.includes(COUNTRIES[market]))) return null;
  }
  return { cik, name: String(filer.name ?? name) };
}

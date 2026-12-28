// What the KPI readers can't do, in plain words, with what the reader can do about it. Shown under the KPIs tab.
// Keep it in step with docs/operations.md, "KPI limits and how to handle them".
import { exchangeFor } from "@/lib/fundamentals/exchanges";

const COMPARE = "Before you use a figure in a valuation, compare it with the company’s own document.";

/** SEC filers that report on forms 10-Q and 10-K. */
export const US_LIMITS = [
  "Figures that a company gives only in slides, images or loosely worded text are missing. Look in its investor presentation for those.",
  `The rows are read by general rules, so now and then one can carry a wrong unit or a segment’s figure. ${COMPARE}`,
];
export const CHECKED_LIMITS = [
  "Only rows on a checked list are shown, so other KPIs in the filings are missing. If a row stops at an older quarter, the company has probably renamed it: the new name has to be checked and added to the list.",
  `For each row, the newest and oldest figure at the time of the check were compared with the filing, not every quarter between or since. ${COMPARE}`,
];
export const UNCHECKED_LIMITS = [
  "They are hidden on purpose. In a test, general rules got about 1 in 10 figures wrong for foreign companies, mostly by not saying that a figure belongs to a subsidiary or segment.",
  "To show them, the company’s rows have to be checked against its filings and added to the list. Until then, use its results release.",
];

/** Known gaps of single companies, by SEC number. Checked 2026-12-28. */
const COMPANIES: Record<number, string> = {
  917851: "Vale’s quarterly releases give no tables that can be read, so there is only a yearly row, from its annual report. For quarterly production, use its production report.",
  1119639: "Petrobras’s quarterly releases give no tables that can be read, so a check alone won’t bring its KPIs. Use its production and sales report.",
  1132597: "Itaú’s quarterly releases give no tables that can be read, so a check alone won’t bring its KPIs. Use its results presentation.",
  1263043: "Shinhan has figures for December 2024 only, so there is no trend to read.",
  1089113: "HSBC’s “end point basis” ratios stop at March 2025. Use the ratios without that label for later quarters.",
  1103838: "ICICI Bank’s standalone ratios stop at March 2026. Use its results release for later quarters.",
};
export const companyLimits = (cik: string): string[] => { const known = COMPANIES[Number(cik)]; return known ? [known] : []; };

/** Markets whose own filings are read. */
const READ: Record<string, string[]> = {
  CN: ["Half-year and nine-month totals are left out, so most volumes are yearly. Quarterly gaps don’t mean the company stopped reporting.", "Reports over 40 MB can’t be read (Zijin Mining’s annual report is one), and a KPI whose Chinese name isn’t in the app’s word list is left out."],
  MX: ["Nearly all test figures came from companies the reader already knew, so a company it hasn’t met is less certain.", "About 4% of figures differ between two filings, probably because the company restated them. The newest filing’s figure is shown."],
};
const NO_KPIS = "For now, take KPIs from the results release on the company’s investor site.";
/** Markets with no KPI reader: why, and what would change it. */
const NOT_READ: Record<string, string> = {
  BR: "Brazil’s regulator refuses automated downloads, so only companies that also file with the SEC have KPIs.",
  IN: "BSE refuses automated downloads and NSE’s public feed holds only its latest filings, so only companies that also file with the SEC have KPIs.",
  JP: "Japan’s disclosure site (TDnet) doesn’t allow automated reading, and the government’s (EDINET) needs a free key, which isn’t set up. Until then, only companies that also file with the SEC have KPIs.",
  KR: "South Korea’s filing service (DART) needs a free key, which isn’t set up. Until then, only companies that also file with the SEC have KPIs.",
  GB: "The UK regulator’s site shuts out AI tools, so no reader could be built and tested on it. Only companies that also file with the SEC have KPIs.",
  TW: "Taiwan’s exchange site doesn’t allow automated reading of these documents.",
  ID: "Indonesia’s exchange refuses automated downloads.",
};

/** Hong Kong companies whose own restatements break a trend. */
const HONG_KONG: Record<string, string> = {
  "1088": "China Shenhua restated its 2025 figures in its 2026 reports: coal production for the September 2025 quarter went from 85.5 to 131.7 million tonnes. Quarters not restated yet aren’t comparable, so don’t read the jump as growth.",
  "3323": "CNBM restated its 2024 coatings figures (sales volume from 1.11 to 0.93 million tonnes), and 2023 is far smaller, so check its reports before reading a coatings trend.",
};
/** Only checked companies are shown for Hong Kong, as for foreign SEC filers. */
export function marketLimits(symbol: string, unchecked = false): string[] {
  const { country } = exchangeFor(symbol);
  if (country === "HK") {
    const known = HONG_KONG[symbol.replace(/\.HK$/i, "").replace(/^0+/, "")];
    return unchecked ? UNCHECKED_LIMITS : [...(known ? [known] : []), ...CHECKED_LIMITS];
  }
  return [...(READ[country] ?? []), COMPARE];
}
export function unreadMarketLimits(symbol: string): string[] {
  const { country, place } = exchangeFor(symbol);
  return [NOT_READ[country] ?? (country && country !== "US" ? `No KPI reader has been built for ${place}.` : "No filings of this company were found at the SEC or at an exchange the app reads."), NO_KPIS];
}
export const failedLimit = (failed: number): string[] => (failed ? [`${failed} ${failed === 1 ? "filing" : "filings"} couldn’t be downloaded or read this time, so some quarters may be missing. The app tries again after six hours or a restart.`] : []);

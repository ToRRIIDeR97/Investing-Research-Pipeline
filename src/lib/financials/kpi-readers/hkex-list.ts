// Which documents on HKEXnews hold a company's results, one for each period.
import { z } from "zod";
import { politeBytes, type PoliteDeps } from "@/lib/fundamentals/readers/polite";
import { identifyHkex, stockCode } from "@/lib/fundamentals/readers/hkex";
import type { KpiReaderDeps, ListedFiling } from "./index";

const HOST = "https://www1.hkexnews.hk";
const DAY = 86_400_000;
const MOST = 8, SPAN = 760 * DAY;
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

export const hkexCode = (symbol: string) => { const local = /^(\d{1,5})\.HK$/i.exec(symbol)?.[1]; return local ? stockCode(local) : null; };

const answer = z.object({ result: z.string().max(3_000_000) });
const rows = z.array(z.object({ NEWS_ID: z.string().max(40), TITLE: z.string().max(1000), LONG_TEXT: z.string().max(1000), FILE_LINK: z.string().max(300), FILE_TYPE: z.string().max(20), DATE_TIME: z.string().max(20) })).max(500);
type Row = z.infer<typeof rows>[number];

const plain = (text: string) => text.replace(/&#x2f;/gi, "/").replace(/&amp;/gi, "&").replace(/&#x27;|&#39;/gi, "'").replace(/\s+/g, " ").trim();
/** The day a title says the period ends: "30 September 2026" or "September 30, 2026". */
export function titleDate(title: string): string | null {
  const names = MONTHS.join("|");
  // "from 1 January 2025 to 31 December 2025" names the period by where it ends.
  const t = title.toLowerCase().replace(new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)? (${names}),? 20\\d\\d (to|-|–) `, "g"), "");
  const first = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)? (${names}),? (20\\d\\d)\\b`).exec(t), second = new RegExp(`\\b(${names}) (\\d{1,2}),? (20\\d\\d)\\b`).exec(t);
  const [day, month, year] = first ? [first[1], first[2], first[3]] : second ? [second[2], second[1], second[3]] : [];
  return year ? `${year}-${String(MONTHS.indexOf(month!) + 1).padStart(2, "0")}-${String(Number(day)).padStart(2, "0")}` : null;
}

/** Notices about results, as opposed to the results. */
const ABOUT_RESULTS = /^notice\b|date of|board meeting|poll results|profit warning|profit alert|positive|negative|estimated|forecast|clarification|supplement|corrigend|revision|delay|postpone|notification|presentation|conference|webcast|dividend form|change of|results of (the )?(annual|extraordinary) general/i;

function filed(row: Row): string | null {
  const m = /^(\d\d)\/(\d\d)\/(\d{4})/.exec(row.DATE_TIME);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
}

/** Newest first, the first document of each period: a results announcement, or the report where there is none. */
export function chooseFilings(found: unknown): ListedFiling[] {
  const out: ListedFiling[] = [];
  for (const row of rows.parse(found)) {
    const day = filed(row), title = plain(row.TITLE), category = plain(row.LONG_TEXT);
    const form = /\[[^\]]*Final Results/i.test(category) ? "final" : /\[[^\]]*Interim Results/i.test(category) ? "interim" : /\[[^\]]*Quarterly Results/i.test(category) ? "quarterly" : null;
    if (!day || !form || ABOUT_RESULTS.test(title)) continue;
    if (row.FILE_TYPE.toUpperCase() !== "PDF" || !/^\/listedco\/listconews\/[\w/.-]+\.pdf$/i.test(row.FILE_LINK) || row.FILE_LINK.includes("..") || !/^\w{1,40}$/.test(row.NEWS_ID)) continue;
    const reported = titleDate(title);
    // The same period filed twice (a second language, a re-filing): the newest stands.
    if (out.some((o) => (reported && o.reported === reported) || (o.form === form && Math.abs(Date.parse(o.filed) - Date.parse(day)) < 40 * DAY))) continue;
    out.push({ key: row.NEWS_ID, form, filed: day, url: `${HOST}${row.FILE_LINK}`, title: title.slice(0, 300), reported });
  }
  out.sort((a, b) => b.filed.localeCompare(a.filed));
  return out.filter((f) => Date.parse(out[0].filed) - Date.parse(f.filed) <= SPAN).slice(0, MOST);
}

export async function listResults(code: string, deps: KpiReaderDeps): Promise<ListedFiling[]> {
  const polite: PoliteDeps = { fetchImpl: deps.fetchImpl };
  const company = await identifyHkex(code, polite);
  if (!company) throw new Error("HKEX doesn’t list this stock code.");
  const now = deps.now ?? new Date(), stamp = (d: Date) => d.toISOString().slice(0, 10).replace(/-/g, "");
  // The exchange's own categories: "Financial Information" holds final, interim and quarterly results.
  const params = new URLSearchParams({
    sortDir: "0", sortByOptions: "DateTime", category: "0", market: "SEHK", stockId: String(company.stockId), documentType: "-1",
    fromDate: stamp(new Date(now.getTime() - 900 * DAY)), toDate: stamp(now), title: "", searchType: "1",
    t1code: "10000", t2Gcode: "3", t2code: "-2", rowRange: "200", lang: "E",
  });
  const body = JSON.parse(new TextDecoder().decode(await politeBytes(`${HOST}/search/titleSearchServlet.do?${params}`, polite, { maxBytes: 4_000_000 })));
  return chooseFilings(JSON.parse(answer.parse(body).result) ?? []);
}

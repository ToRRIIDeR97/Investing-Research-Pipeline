// Finding a company's periodic reports on CNINFO.
import { z } from "zod";
import { readCapped } from "@/lib/net";
import { READER_USER_AGENT } from "@/lib/fundamentals/readers/index";
import { politeBytes } from "@/lib/fundamentals/readers/polite";
import type { KpiReaderDeps, ListedFiling } from "./index";

const SITE = "https://www.cninfo.com.cn", FILES = "https://static.cninfo.com.cn";
const PERIODS = 8, KEEP_MS = 24 * 3_600_000, SPACING_MS = 3_000, WINDOW_DAYS = 800, DAY_MS = 86_400_000;
const CATEGORIES = "category_ndbg_szsh;category_bndbg_szsh;category_yjdbg_szsh;category_sjdbg_szsh";

const stockList = z.object({ stockList: z.array(z.object({ code: z.string().max(12), orgId: z.string().max(40) })).max(30_000) });
const answer = z.object({
  announcements: z.array(z.object({ secCode: z.string().max(12), secName: z.string().max(40), announcementTitle: z.string().max(300), announcementTime: z.number(), adjunctUrl: z.string().max(200) })).max(100).nullable(),
});
export type Announcement = NonNullable<z.infer<typeof answer>["announcements"]>[number];

/** The day a report's period ends, from its title, or null when it isn't a company's own full periodic report. */
export function periodOf(title: string): string | null {
  const t = title.replace(/\s+/g, "");
  // Summaries, translations and notices aren't the report; "H股公告" and "公司：子公司…" repeat it or belong to another company.
  if (/摘要|英文|取消|公告|提示|H股|更正(?!后|版)|[:：].{0,30}公司/.test(t)) return null;
  const found = /(20\d\d)年?(半年度报告|半年报|中期报告|第一季度报告|一季度报告|第三季度报告|三季度报告|年度报告|度报告|年年度报告|年度?报)/.exec(t);
  if (!found) return null;
  const kind = found[2];
  return `${found[1]}-${/半年|中期/.test(kind) ? "06-30" : /一季/.test(kind) ? "03-31" : /三季/.test(kind) ? "09-30" : "12-31"}`;
}

const revised = (title: string) => /更新|修订|更正/.test(title);

/** One report for each period, a corrected one before the first one, newest period first. */
export function chooseFilings(rows: Announcement[], code: string): ListedFiling[] {
  const best = new Map<string, Announcement>();
  for (const row of rows) {
    const period = row.secCode === code && /^finalpage\/\d{4}-\d\d-\d\d\/\d{5,20}\.pdf$/i.test(row.adjunctUrl) ? periodOf(row.announcementTitle) : null;
    if (!period) continue;
    const held = best.get(period);
    const better = !held || (revised(row.announcementTitle) === revised(held.announcementTitle) ? row.announcementTime > held.announcementTime : revised(row.announcementTitle));
    if (better) best.set(period, row);
  }
  return [...best].sort(([a], [b]) => b.localeCompare(a)).slice(0, PERIODS).map(([period, row]) => ({
    key: row.adjunctUrl.split("/").at(-1)!.replace(/\.pdf$/i, ""),
    form: period.endsWith("12-31") ? "annual report" : period.endsWith("06-30") ? "half-year report" : "quarterly report",
    filed: row.adjunctUrl.split("/")[1], url: `${FILES}/${row.adjunctUrl}`, title: `${row.secName}:${row.announcementTitle}`, reported: period,
  }));
}

let held: { at: number; orgs: Map<string, string> } | null = null;
async function orgOf(code: string, deps: KpiReaderDeps): Promise<string | null> {
  if (deps.fetchImpl || !held || Date.now() - held.at > KEEP_MS) {
    const bytes = await politeBytes(`${SITE}/new/data/szse_stock.json`, { fetchImpl: deps.fetchImpl }, { maxBytes: 5_000_000 });
    const parsed = stockList.safeParse(JSON.parse(new TextDecoder().decode(bytes)));
    if (!parsed.success) throw new Error("CNINFO's company list has changed shape.");
    held = { at: Date.now(), orgs: new Map(parsed.data.stockList.map((s) => [s.code, s.orgId])) };
  }
  return held.orgs.get(code) ?? null;
}

// The search only answers a POST, so it keeps its own pause between requests.
let last = 0, queue: Promise<unknown> = Promise.resolve();
async function search(form: URLSearchParams, deps: KpiReaderDeps): Promise<unknown> {
  const run = async () => {
    if (!deps.fetchImpl) await new Promise((r) => setTimeout(r, Math.max(0, last + SPACING_MS - Date.now())));
    try {
      const response = await (deps.fetchImpl ?? fetch)(`${SITE}/new/hisAnnouncement/query`, { method: "POST", body: form, redirect: "error", headers: { "User-Agent": READER_USER_AGENT }, signal: AbortSignal.timeout(30_000) });
      if (!response.ok) { await response.body?.cancel().catch(() => undefined); throw new Error(`CNINFO answered ${response.status}`); }
      return JSON.parse(new TextDecoder().decode(await readCapped(response, 2_000_000))) as unknown;
    } finally { last = Date.now(); }
  };
  const next = queue.then(run, run);
  queue = next.catch(() => undefined);
  return next;
}

export async function listReports(code: string, deps: KpiReaderDeps): Promise<ListedFiling[]> {
  const orgId = await orgOf(code, deps);
  if (!orgId) return [];
  const now = (deps.now ?? new Date()).getTime(), day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  // One page covers two years of reports with their summaries and translations.
  const form = new URLSearchParams({ stock: `${code},${orgId}`, pageNum: "1", pageSize: "30", column: "szse", tabName: "fulltext", category: CATEGORIES, seDate: `${day(now - WINDOW_DAYS * DAY_MS)}~${day(now)}` });
  const parsed = answer.safeParse(await search(form, deps));
  if (!parsed.success) throw new Error("CNINFO's answer has changed shape, so it wasn't read.");
  return chooseFilings(parsed.data.announcements ?? [], code);
}

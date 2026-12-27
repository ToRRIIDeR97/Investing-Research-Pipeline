// China A-shares from CNINFO (cninfo.com.cn), the exchanges' disclosure site. These are the endpoints its own pages call:
// undocumented, so an unexpected shape fails cleanly. Values are in ten thousands of yuan; interim figures run year to date.
import { z } from "zod";
import { fetchCapped } from "@/lib/net";
import type { CanonicalCode, FundamentalValue } from "../contracts";
import { periodsFrom, ANNUAL_LIMIT, QUARTER_LIMIT, type Statements } from "../periods";
import { checkStatements, type BalanceTotals } from "./checks";
import { READER_USER_AGENT, ReaderError, type FilingReader, type ReaderDeps, type ReaderDocument } from "./index";

const BASE = "https://www.cninfo.com.cn/data20/financialData";
const STATEMENTS = ["getIncomeStatement", "getBalanceSheets", "getCashFlowStatement"] as const;
/** The site's answer for a code it doesn't hold. */
const UNKNOWN_CODE = 9240002;
const UNIT = 10_000;
const KEEP_MS = 24 * 3_600_000;
const SPACING_MS = 1_000;

/** Chinese line → canonical code. "营业总成本" (all costs) has no canonical meaning and is left out. */
export const CNINFO_LINES: Record<string, CanonicalCode> = {
  营业总收入: "revenue",
  营业利润: "operating_income",
  所得税: "income_tax_expense",
  归属母公司净利润: "net_income",
  货币资金: "cash_and_equivalents",
  流动资产: "total_current_assets",
  总资产: "total_assets",
  流动负债: "total_current_liabilities",
  长期借款: "long_term_debt",
  总负债: "total_liabilities",
  未分配利润: "retained_earnings",
  经营活动产生的现金流量净额: "operating_cash_flow",
};
/** Equity here includes minority interests, so it checks the balance sheet but isn't shareholders' equity. */
const TOTAL_EQUITY = "所有者权益";

const row = z.record(z.string(), z.union([z.number(), z.string(), z.null()]));
const answer = z.object({
  code: z.number(),
  data: z.object({ records: z.array(z.object({ year: z.array(row), middle: z.array(row), one: z.array(row), three: z.array(row) })) }).nullish(),
});
type Sheet = NonNullable<z.infer<typeof answer>["data"]>["records"][number];
export type Sheets = [Sheet, Sheet, Sheet];

let last = 0;
let queue: Promise<unknown> = Promise.resolve();
async function ask(statement: (typeof STATEMENTS)[number], code: string, deps: ReaderDeps): Promise<Sheet | null> {
  const run = async () => {
    if (!deps.fetchImpl) await new Promise((r) => setTimeout(r, Math.max(0, last + SPACING_MS - Date.now())));
    const fetchImpl = deps.fetchImpl ?? ((u: string, i?: RequestInit) => fetchCapped(u, i, { timeoutMs: 20_000, maxBytes: 2_000_000 }));
    try {
      const response = await fetchImpl(`${BASE}/${statement}?scode=${code}&sign=1`, { headers: { "User-Agent": READER_USER_AGENT } });
      if (!response.ok) throw new Error(`CNINFO returned ${response.status}`);
      const parsed = answer.safeParse(await response.json());
      if (!parsed.success) throw new ReaderError("CNINFO's answer has changed shape, so it wasn't read.");
      if (parsed.data.code === UNKNOWN_CODE) return null;
      if (parsed.data.code !== 200 || !parsed.data.data) throw new Error(`CNINFO answered ${parsed.data.code}`);
      return parsed.data.data.records[0] ?? null;
    } finally { last = Date.now(); }
  };
  const next = queue.then(run, run);
  queue = next.catch(() => undefined);
  return next;
}

const cache = new Map<string, { at: number; sheets: Sheets | null }>();
async function sheetsFor(code: string, deps: ReaderDeps): Promise<Sheets | null> {
  const hit = cache.get(code);
  if (!deps.fetchImpl && hit && Date.now() - hit.at < KEEP_MS) return hit.sheets;
  const found: (Sheet | null)[] = [];
  for (const statement of STATEMENTS) {
    found.push(await ask(statement, code, deps));
    if (!found[0]) break;
  }
  const sheets = found.length === 3 && found.every(Boolean) ? (found as Sheets) : null;
  if (!deps.fetchImpl) {
    if (cache.size >= 200) cache.delete(cache.keys().next().value!);
    cache.set(code, { at: Date.now(), sheets });
  }
  return sheets;
}

type Columns = Map<string, Map<string, number>>;
const INTERIM = [["one", "03-31"], ["middle", "06-30"], ["three", "09-30"], ["year", "12-31"]] as const;

/** label → yuan, per period end. */
function columns(sheets: Sheets): Columns {
  const out: Columns = new Map();
  for (const sheet of sheets) for (const [kind, day] of INTERIM) for (const line of sheet[kind]) {
    const label = String(line.index);
    for (const [year, raw] of Object.entries(line)) {
      if (!/^\d{4}$/.test(year) || typeof raw !== "number" || !Number.isFinite(raw)) continue;
      const end = `${year}-${day}`;
      if (!out.has(end)) out.set(end, new Map());
      out.get(end)!.set(label, raw * UNIT);
    }
  }
  return out;
}

const FLOWS = new Set<CanonicalCode>(["revenue", "operating_income", "income_tax_expense", "net_income", "operating_cash_flow"]);

export function cninfoStatements(sheets: Sheets, code: string): { statements: Statements; totals: BalanceTotals } {
  const reported = columns(sheets);
  const annual = new Map<string, Partial<Record<CanonicalCode, FundamentalValue>>>(), quarterly: typeof annual = new Map();
  const totals: BalanceTotals = {};
  for (const [end, lines] of reported) {
    totals[end] = { total_equity: lines.get(TOTAL_EQUITY) ?? null };
    // The quarter before, for turning year-to-date figures into single quarters. The first quarter needs none.
    const month = end.slice(5, 7);
    const earlierDay = month === "06" ? "03-31" : month === "09" ? "06-30" : month === "12" ? "09-30" : null;
    const earlier = earlierDay ? reported.get(`${end.slice(0, 4)}-${earlierDay}`) : undefined;
    const year: Partial<Record<CanonicalCode, FundamentalValue>> = {}, quarter: typeof year = {};
    for (const [label, value] of lines) {
      const canonical = CNINFO_LINES[label];
      if (!canonical) continue;
      const item = { value, origin: "exchange_filing" as const, concept: `cninfo:${label}`, accession: `${code}-${end}` };
      year[canonical] = item;
      if (!FLOWS.has(canonical) || !earlierDay) quarter[canonical] = item;
      else if (earlier?.has(label)) quarter[canonical] = { ...item, value: value - earlier.get(label)!, concept: `${item.concept} (less the earlier quarters)` };
    }
    if (month === "12") annual.set(end, year);
    quarterly.set(end, quarter);
  }
  const withResults = (from: typeof annual) => [...from].filter(([, v]) => v.net_income).map(([end]) => end);
  return {
    statements: {
      currency: "CNY",
      annual: periodsFrom(annual, withResults(annual), ANNUAL_LIMIT, "exchange_filing"),
      quarterly: periodsFrom(quarterly, withResults(quarterly), QUARTER_LIMIT, "exchange_filing"),
    },
    totals,
  };
}

const codeOf = (symbol: string) => /^(\d{6})\.(SS|SZ)$/.exec(symbol)?.[1] ?? null;

export const cninfoReader: FilingReader = {
  source: "cninfo",
  origin: "exchange_filing",
  async identify(symbol, deps) {
    const code = codeOf(symbol);
    // The statements answer holds no company name; the caller's market profile supplies it.
    return code && (await sheetsFor(code, deps)) ? { entity_scheme: "local_code", entity_id: code, name: "" } : null;
  },
  async read(identity, deps) {
    const code = identity.entity_id!;
    const sheets = await sheetsFor(code, deps);
    if (!sheets) throw new ReaderError("CNINFO has no statements for this code.");
    const built = cninfoStatements(sheets, code);
    const { statements } = checkStatements(built.statements, built.totals);
    if (!statements.annual.length) throw new ReaderError("CNINFO's figures for this company didn't pass the arithmetic checks.");
    const documents: ReaderDocument[] = statements.annual.map((p) => ({ key: `${code}-${p.period_end}`, title: `CNINFO ${code} annual figures to ${p.period_end}`, url: null }));
    return { ...statements, documents };
  },
};

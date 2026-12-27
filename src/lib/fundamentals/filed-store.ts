// Figures read from filings, kept for good (table filed_statements). A later read updates or adds periods; none are removed.
import type postgres from "postgres";
import type { FilingSource, FundamentalPeriod, FundamentalsOrigin } from "./contracts";
import { ANNUAL_LIMIT, daysApart, QUARTER_LIMIT, type Statements } from "./periods";

type Sql = ReturnType<typeof postgres>;
export type Filer = { symbol: string; source: FilingSource; entityId: string };
export type FiledCopy = { statements: Statements; origin: FundamentalsOrigin; savedAt: string };

export type FiledStore = {
  get: (filer: Filer) => Promise<FiledCopy | null>;
  save: (filer: Filer, statements: Statements, origin: FundamentalsOrigin) => Promise<void>;
};

export function sqlFiledStore(sql: Sql): FiledStore {
  return {
    async get({ symbol, source, entityId }) {
      const rows = await sql`SELECT period_type, period_end::text, fiscal_year, currency, origin, values_json, updated_at FROM filed_statements
        WHERE symbol = ${symbol} AND source = ${source} AND entity_id = ${entityId} ORDER BY period_end DESC`;
      if (!rows.length) return null;
      const currency = String(rows[0].currency);
      const of = (type: string) => rows.filter((r) => r.period_type === type && r.currency === currency)
        .map((r) => ({ period_end: String(r.period_end), fiscal_year: r.fiscal_year, values: r.values_json }) as FundamentalPeriod);
      return {
        statements: { currency, annual: of("annual"), quarterly: of("quarterly") }, origin: rows[0].origin as FundamentalsOrigin,
        savedAt: new Date(Math.max(...rows.map((r) => new Date(r.updated_at).getTime()))).toISOString(),
      };
    },
    async save({ symbol, source, entityId }, statements, origin) {
      const rows = (["annual", "quarterly"] as const).flatMap((type) => statements[type].map((p) => ({ type, p })));
      await sql.begin(async (tx) => {
        for (const { type, p } of rows) {
          await tx`INSERT INTO filed_statements (symbol, source, entity_id, period_type, period_end, fiscal_year, currency, origin, values_json)
            VALUES (${symbol}, ${source}, ${entityId}, ${type}, ${p.period_end}::text::date, ${p.fiscal_year}, ${statements.currency}, ${origin}, ${tx.json(p.values as never)})
            ON CONFLICT (symbol, source, entity_id, period_type, period_end) DO UPDATE SET fiscal_year = EXCLUDED.fiscal_year, currency = EXCLUDED.currency,
              origin = EXCLUDED.origin, values_json = EXCLUDED.values_json, updated_at = NOW()`;
        }
      });
    },
  };
}

/** What was just read, then the older periods already stored. Quarters are only added while they follow on without a gap. */
export function withHistory(fresh: Statements, stored: Statements | null): Statements {
  if (!stored || stored.currency !== fresh.currency) return fresh;
  const known = (list: FundamentalPeriod[], p: FundamentalPeriod) => list.some((q) => daysApart(q.period_end, p.period_end) <= 7);
  const annual = [...fresh.annual, ...stored.annual.filter((p) => !known(fresh.annual, p))].sort((a, b) => b.period_end.localeCompare(a.period_end));
  const quarterly = [...fresh.quarterly];
  for (const p of stored.quarterly) {
    const last = quarterly.at(-1);
    if (!last || (p.period_end < last.period_end && !known(quarterly, p) && daysApart(p.period_end, last.period_end) <= 100)) quarterly.push(p);
  }
  return { currency: fresh.currency, annual: annual.slice(0, ANNUAL_LIMIT), quarterly: quarterly.slice(0, QUARTER_LIMIT) };
}

/** Shortest time after a quarter or year ends before companies report it. */
const QUARTER_AHEAD = 91 + 14, YEAR_AHEAD = 365 + 30;

/** The first day a newer report than the ones held could exist. Until then there is nothing to download. */
export function nextReportDue(held: Pick<Statements, "annual" | "quarterly">): Date | null {
  const ends = [held.annual[0]?.period_end, held.quarterly[0]?.period_end].filter((d): d is string => Boolean(d)).sort();
  const newest = ends.at(-1);
  if (!newest) return null;
  const reportsQuarters = held.quarterly.length > 0 && daysApart(held.quarterly[0].period_end, newest) <= 200;
  return new Date(Date.parse(`${newest}T00:00:00Z`) + (reportsQuarters ? QUARTER_AHEAD : YEAR_AHEAD) * 86_400_000);
}

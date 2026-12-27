// Statements read from a filing or annual report, kept in statement_documents whether accepted or rejected,
// so a report is read once for each version of the readers.
import { createHash } from "node:crypto";
import type postgres from "postgres";
import type { FundamentalPeriod } from "../contracts";
import { ANNUAL_LIMIT, QUARTER_LIMIT, type Statements } from "../periods";
import { ReaderError, type FilingReader } from "./index";
import { checkStatements, type BalanceTotals, type PeriodChecks } from "./checks";

type Sql = ReturnType<typeof postgres>;

/** Raise this when a reader changes what it can read, so stored documents are read again. */
export const READER_VERSION = 1;
/** "report" is a file the user added or dropped into the inbox; the others are found by a reader. */
export type DocumentSource = "report" | "hkex" | "twse" | "idx" | "bmv";

export type Reading = {
  status: "accepted" | "rejected";
  statements: Statements | null;
  checks: PeriodChecks[];
  /** Why nothing was accepted. */
  reason: string | null;
  currency: string | null;
  period_end: string | null;
};

export const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/** Runs the arithmetic checks and decides whether anything in the document may be used. */
export function judge(input: { statements: Statements; totals?: BalanceTotals } | { rejected: string }): Reading {
  if ("rejected" in input) return { status: "rejected", statements: null, checks: [], reason: input.rejected, currency: null, period_end: null };
  const { statements, periods } = checkStatements(input.statements, input.totals);
  const newest = [...statements.annual, ...statements.quarterly].map((p) => p.period_end).sort().at(-1) ?? null;
  if (!statements.currency || !newest) {
    const failed = periods.flatMap((p) => p.checks).find((c) => c.status === "fail")?.detail;
    const reason = failed ? `The figures failed a check: ${failed}.` : "The balance sheet couldn’t be checked, so nothing was used.";
    return { status: "rejected", statements: null, checks: periods, reason, currency: statements.currency || null, period_end: null };
  }
  return { status: "accepted", statements, checks: periods, reason: null, currency: statements.currency, period_end: newest };
}

export type StoredDocument = Reading & {
  id: string; symbol: string; source: DocumentSource; document_key: string; title: string; url: string | null;
  sha256: string; reader_version: number; created_at: string;
};
export type NewDocument = Reading & { symbol: string; source: DocumentSource; document_key: string; title: string; url: string | null; sha256: string };

export async function saveDocument(sql: Sql, d: NewDocument): Promise<string> {
  const [row] = await sql`
    INSERT INTO statement_documents (symbol, source, document_key, title, url, sha256, period_end, currency, status, statements_json, checks_json, reader_version)
    VALUES (${d.symbol}, ${d.source}, ${d.document_key}, ${d.title.slice(0, 300)}, ${d.url}, ${d.sha256}, ${d.period_end}::text::date, ${d.currency},
      ${d.status}, ${d.statements ? sql.json(d.statements as never) : null}, ${sql.json({ periods: d.checks, reason: d.reason } as never)}, ${READER_VERSION})
    ON CONFLICT (symbol, source, document_key) DO UPDATE SET title = EXCLUDED.title, url = EXCLUDED.url, sha256 = EXCLUDED.sha256,
      period_end = EXCLUDED.period_end, currency = EXCLUDED.currency, status = EXCLUDED.status, statements_json = EXCLUDED.statements_json,
      checks_json = EXCLUDED.checks_json, reader_version = EXCLUDED.reader_version, created_at = NOW()
    RETURNING id`;
  return String(row.id);
}

export async function listDocuments(sql: Sql, symbol: string, source?: DocumentSource): Promise<StoredDocument[]> {
  const rows = await sql`
    SELECT id, symbol, source, document_key, title, url, sha256, period_end::text, currency, status, statements_json, checks_json, reader_version, created_at
    FROM statement_documents WHERE symbol = ${symbol} ${source ? sql`AND source = ${source}` : sql``}
    ORDER BY period_end DESC NULLS LAST, created_at DESC LIMIT 50`;
  return rows.map((r) => ({
    id: String(r.id), symbol: String(r.symbol), source: r.source as DocumentSource, document_key: String(r.document_key), title: String(r.title),
    url: r.url ?? null, sha256: String(r.sha256), period_end: r.period_end ?? null, currency: r.currency ?? null, status: r.status as Reading["status"],
    statements: (r.statements_json ?? null) as Statements | null, checks: (r.checks_json?.periods ?? []) as PeriodChecks[], reason: r.checks_json?.reason ?? null,
    reader_version: Number(r.reader_version), created_at: new Date(r.created_at).toISOString(),
  }));
}

export async function deleteDocument(sql: Sql, symbol: string, id: string): Promise<boolean> {
  return (await sql`DELETE FROM statement_documents WHERE id = ${id} AND symbol = ${symbol} RETURNING id`).length > 0;
}

/**
 * One set of statements from several accepted documents. Where two cover the same period the newer report wins,
 * because later reports restate. A document in another currency than the newest is left out.
 */
export function mergeDocuments(documents: Pick<StoredDocument, "status" | "statements" | "period_end">[]): Statements | null {
  const accepted = documents.filter((d) => d.status === "accepted" && d.statements).sort((a, b) => (b.period_end ?? "").localeCompare(a.period_end ?? ""));
  if (!accepted.length) return null;
  const currency = accepted[0].statements!.currency;
  const merge = (pick: (s: Statements) => FundamentalPeriod[], limit: number) => {
    const byEnd = new Map<string, FundamentalPeriod>();
    for (const d of accepted) if (d.statements!.currency === currency) for (const p of pick(d.statements!)) if (!byEnd.has(p.period_end)) byEnd.set(p.period_end, p);
    return [...byEnd.values()].sort((a, b) => b.period_end.localeCompare(a.period_end)).slice(0, limit);
  };
  return { currency, annual: merge((s) => s.annual, ANNUAL_LIMIT), quarterly: merge((s) => s.quarterly, QUARTER_LIMIT) };
}

/** Reports the user added and accepted, or dropped in the inbox. Nothing here is fetched. */
export const documentReader: FilingReader = {
  source: "report",
  origin: "report_pdf",
  async identify(symbol, deps) {
    if (!deps.sql) return null;
    const accepted = (await listDocuments(deps.sql, symbol, "report")).some((d) => d.status === "accepted");
    return accepted ? { entity_scheme: "local_code", entity_id: symbol, name: symbol } : null;
  },
  async read(identity, deps) {
    const documents = deps.sql ? await listDocuments(deps.sql, identity.yahoo_symbol, "report") : [];
    const statements = mergeDocuments(documents);
    if (!statements) throw new ReaderError("No accepted report is stored for this symbol.");
    return { ...statements, documents: documents.filter((d) => d.status === "accepted").map((d) => ({ key: d.document_key, title: d.title, url: d.url })) };
  },
};

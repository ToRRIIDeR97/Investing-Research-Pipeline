// Research context for a company the SEC has no CIK for: the statements spine as one stored source document.
import { originLabel, type Fundamentals } from "@/lib/fundamentals/contracts";

export function spineResearchContext(f: Fundamentals) {
  const filed = f.primary_origin !== "yahoo";
  const source = originLabel(f.primary_origin, f.identity.filing_source);
  const periods = (list: Fundamentals["annual"]) => list.map((p) => ({
    period_end: p.period_end,
    fiscal_year: p.fiscal_year,
    values: Object.fromEntries(Object.entries(p.values).map(([code, v]) => [code, { value: v.value, origin: v.origin, accession: v.accession }])),
  }));
  const content = JSON.stringify({
    symbol: f.symbol, company: f.name, currency: f.currency, statements_from: source, retrieved_at: f.retrieved_at,
    source_attempts: f.attempts, annual: periods(f.annual), quarterly: periods(f.quarterly),
  });
  const title = `${f.name} statements from ${source}`;
  return {
    source: `${source} (no SEC filings)`,
    entityName: f.name,
    reportingCurrency: f.currency,
    supplementalSources: [{
      sourceType: filed ? "xbrl_statements" : "yahoo_statements",
      title,
      publisher: source,
      url: filed ? "" : `https://finance.yahoo.com/quote/${encodeURIComponent(f.symbol)}/financials/`,
      content,
      mimeType: "application/json",
      // Aggregator figures rank below filed ones and never count as a regulatory filing.
      qualityScore: filed ? "0.90" : "0.60",
      periodEnd: f.annual[0]?.period_end ?? null,
      metadata: { source_family: "financial_statements", statement_origin: f.primary_origin, ...(filed ? { source_role: "regulatory_filing" } : {}) },
      chunkTitle: title,
    }],
    recentFilings: [],
    // The context document holds these figures only, so it must not stand in for a regulatory filing.
    statementsOnly: true,
    companyFacts: {},
  };
}

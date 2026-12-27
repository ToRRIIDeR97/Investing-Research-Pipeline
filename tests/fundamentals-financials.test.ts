import assert from "node:assert/strict";
import test from "node:test";
import { financialsFromSpine } from "@/lib/financials/spine";
import { loadFinancials } from "@/lib/financials/load";
import type { Fundamentals } from "@/lib/fundamentals/contracts";
import { fakeFetch, secTickers } from "./helpers/fundamentals";
import { spineResearchContext } from "@/lib/research/sources/spine-context";
import { mapToSourceRole } from "@/lib/research/sources/role-coverage";
import { mergeFinderMatches, warehouseDirectory } from "@/lib/quant/directory";

const item = (value: number) => ({ value, origin: "yahoo" as const, concept: "yahoo:x", accession: null });
const period = (end: string, revenue: number) => ({
  period_end: end, fiscal_year: Number(end.slice(0, 4)),
  values: { revenue: item(revenue), cost_of_revenue: item(revenue * 0.6), net_income: item(revenue * 0.1), total_assets: item(revenue * 2), stockholders_equity: item(revenue) },
});
const FUNDAMENTALS = {
  symbol: "7203.T", name: "Toyota Motor Corporation", currency: "JPY", primary_origin: "yahoo", retrieved_at: "2026-12-27T00:00:00Z",
  identity: { filing_source: "edinet" }, attempts: [], quarterly: [], annual: [period("2026-03-31", 1000), period("2025-03-31", 900)],
} as unknown as Fundamentals;

test("the spine's periods become the Financials tab, with its source", () => {
  const data = financialsFromSpine(FUNDAMENTALS, { closes: [], splits: [], price: null, currency: "JPY" })!;
  assert.deepEqual(data.annualEnds, ["2025-03-31", "2026-03-31"]);
  assert.equal(data.currency, "JPY");
  assert.deepEqual(data.a.rev, [900, 1000]);
  assert.deepEqual(data.a.gp, [360, 400]);
  assert.deepEqual(data.a.ni, [90, 100]);
  assert.equal(data.source?.origin, "yahoo");
});

test("a company that isn't an SEC filer is shown from the spine, and only when one is given", async () => {
  const { fetchImpl } = fakeFetch(secTickers({}));
  await assert.rejects(loadFinancials("7203.T", "Toyota", fetchImpl), /doesn't file with the SEC/);
  const data = await loadFinancials("7203.T", "Toyota", fetchImpl, async () => FUNDAMENTALS);
  assert.equal(data.a.rev.at(-1), 1000);
});

test("research context for a non-SEC company keeps origin, accession and period, and isn't a regulatory filing", () => {
  const context = spineResearchContext(FUNDAMENTALS);
  const [doc] = context.supplementalSources;
  assert.equal(doc.sourceType, "yahoo_statements");
  assert.equal(mapToSourceRole(doc.sourceType, doc.title, doc.metadata), "market_data");
  assert.equal(mapToSourceRole("primary_source_context", "x", { source_role: "market_data" }), "market_data");
  const content = JSON.parse(doc.content);
  assert.deepEqual(content.annual[0], { period_end: "2026-03-31", fiscal_year: 2026, values: content.annual[0].values });
  assert.deepEqual(content.annual[0].values.revenue, { value: 1000, origin: "yahoo", accession: null });
  assert.equal(context.statementsOnly, true);
});

test("warehouse filers join the search under their Yahoo symbol", async () => {
  const warehouse = { get: async () => [{ cik: 10_000_000_001, name: "Toyota Motor Corporation", tickers: ["7203.T", "TM"] }] };
  const filers = await warehouseDirectory("toyota", warehouse);
  assert.deepEqual(mergeFinderMatches("7203", [], filers).map((m) => m.ticker), ["7203.T"]);
  assert.deepEqual(await warehouseDirectory("toyota", null), []);
});

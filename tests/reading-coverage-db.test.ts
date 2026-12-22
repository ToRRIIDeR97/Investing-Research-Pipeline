// The evidence stage on a run with a recognised 10-Q and an approved plan: the filing is read in full, each plan
// question is searched, and the run stores what was covered. Skipped unless RUN_DB_INTEGRATION=1.
import assert from "node:assert/strict";
import test from "node:test";
import postgres from "postgres";
import { storeDiscoveredSources } from "../src/lib/research/sources/corpus";
import { evidenceExtractionHandler } from "../src/lib/research/handlers/evidence-extraction";
import { MockProvider } from "../src/lib/agent-harness/providers/mock";
import type { SourceCoverage } from "../src/lib/research/sources/reading-coverage";
import { cleanup, corpusCtx, createRun, loadEnv, payload, prospectusHtml, skipDb as skip, stageCtx } from "../Implementations/research-memory/acceptance/fixtures";

loadEnv();
process.env.RESEARCH_MODEL_PROVIDER = "mock";

const section = (title: string, body: string) => `<h2>${title}</h2><p>${body}</p>`;
const quarterly = (nonce: string) => `<html><body><h1>Form 10-Q ${nonce}</h1>
${section("Deposits", "Total deposits were $41.2 billion at quarter end. Brokered deposits were $1.9 billion, compared to $2.4 billion at the prior year end, as members moved more savings to the bank.")}
${section("Allowance for Credit Losses", "Net charge-offs were $212 million in the quarter. Personal loans 30 or more days delinquent were 0.48% of the portfolio, compared to 0.57% a year earlier.")}
${section("Note 14. Lease Commitments", "The company leases offices in six cities under operating leases that expire between 2027 and 2034, with a weighted average remaining term of five years.")}
${section("Signatures", "Pursuant to the requirements of the Securities Exchange Act of 1934, the registrant has duly caused this report to be signed on its behalf by the undersigned.")}
</body></html>`;

test("the stage reads the newest 10-Q in full, searches again for thin plan questions and records the coverage", { skip }, async () => {
  const sql = postgres(process.env.DATABASE_URL!);
  const run = await createRun(sql);
  const original = MockProvider.prototype.stream;
  const read = new Set<string>();
  MockProvider.prototype.stream = async function* (this: any, request: any, signal: AbortSignal) {
    if (request.agentName === "source-reader") for (const phrase of ["Brokered deposits were", "Net charge-offs were", "leases offices in six cities", "duly caused this report"]) {
      if (JSON.stringify(request).includes(phrase)) read.add(phrase);
    }
    yield* original.call(this, request, signal);
  } as any;
  try {
    await storeDiscoveredSources(sql, corpusCtx(run) as any, [
      payload({ title: "Final Prospectus", content: prospectusHtml(run.runId), mimeType: "text/html", role: "founder_and_company_history" }),
      payload({ title: "10-Q report", content: quarterly(run.runId), mimeType: "text/html", role: "regulatory_filing", sourceType: "10-Q" }),
    ]);
    const researchFraming = { key_questions: [
      { id: "deposit_funding", question: "Is deposit funding stable?", falsifier: "Brokered deposits above 20%", why_it_decides_value: "Funding cost" },
      { id: "credit_losses", question: "Do charge-offs stay low?", falsifier: "Net charge-offs above 5%", why_it_decides_value: "Loss reserves" }] };
    await evidenceExtractionHandler.execute({ ...stageCtx(run), researchFraming });

    assert.deepEqual([...read].sort(), ["Brokered deposits were", "Net charge-offs were", "leases offices in six cities"], "every section but the signatures");
    const [row] = await sql`SELECT metadata_json->'source_coverage' AS coverage FROM research_runs WHERE id = ${run.runId}`;
    const coverage = row.coverage as SourceCoverage;
    assert.equal(coverage.core.length, 1);
    assert.equal(coverage.core[0].mode, "full");
    assert.ok(coverage.core[0].read >= 3 && coverage.core[0].read === coverage.core[0].eligible, JSON.stringify(coverage.core[0]));
    assert.ok(coverage.claims > 0 && coverage.documents === 2 && coverage.passages_read <= coverage.passages);
    // The mock reader tags nothing, so both questions stay thin and were searched again.
    assert.deepEqual(coverage.questions.map((q) => [q.id, q.claims, q.searched_again]), [["deposit_funding", 0, true], ["credit_losses", 0, true]]);
  } finally {
    MockProvider.prototype.stream = original;
    await cleanup(sql, [run.runId], [run.assetId]); await sql.end();
  }
});

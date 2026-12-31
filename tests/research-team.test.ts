import assert from "node:assert/strict";
import test from "node:test";
import { readyStages, dependentStages, STAGE_DEPENDENCIES, TEAM_ROLES, BRIEF_ROLES } from "../src/lib/research/team-plan";
import { requestStageRoots, includeUnansweredQuestions, keepCurrentReferences, ResearchRequest, type TeamRequest } from "../src/lib/research/team";
import { STAGE_CONFIGS } from "../src/lib/workflow/stages";
import { discoverRoleSources } from "../src/lib/research/sources/role-discovery";

const ledger = (completed: string[]) => STAGE_CONFIGS.map(s => ({ stage_key: s.key, status: completed.includes(s.key) ? "completed" : "pending" }));
test("four planning specialists, the collector and on-demand repair cover every stage with an acyclic dependency graph", () => {
  assert.equal(BRIEF_ROLES.length, 4);
  assert.deepEqual(Object.keys(TEAM_ROLES).filter(role => !BRIEF_ROLES.includes(role as never)), ["data", "repair"]);
  assert.deepEqual(Object.keys(STAGE_DEPENDENCIES), STAGE_CONFIGS.map(s => s.key));
  const stages = ledger([]);
  let finished = 0;
  while (finished < stages.length) {
    const ready = readyStages(stages);
    assert.ok(ready.length, "dependency graph must make progress");
    stages.filter(s => ready.includes(s.stage_key)).forEach(s => { s.status = "completed"; finished++; });
  }
});

test("collector searches the requested question and only accepts fetched documents within cutoff", async () => {
  const settings = { RESEARCH_WEB_SEARCH_ENDPOINT: "https://search.example/api", RESEARCH_WEB_DISCOVERY_ENABLED: "1",
    RESEARCH_ACCEPTANCE_PROVIDER: undefined, RESEARCH_TEST_MODE: undefined };
  const prior = Object.fromEntries(Object.keys(settings).map(key => [key, process.env[key]]));
  for (const [key, value] of Object.entries(settings)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
  const queries: string[] = [];
  const question = '"Acme" disclosed maintenance capex';
  try {
    const sources = await discoverRoleSources({ assetName: "Acme", symbol: "ACME", cutoffAt: "2025-01-01",
      roleQueries: { regulatory_filing: [question] } }, ["regulatory_filing"], async input => {
      const url = new URL(String(input));
      if (url.hostname === "search.example") {
        queries.push(url.searchParams.get("q") || "");
        return new Response(JSON.stringify({ results: [
          { url: "https://issuer.example/annual-report", title: "Annual report" },
          { url: "https://issuer.example/future-report", title: "Future report" },
        ] }), { headers: { "content-type": "application/json" } });
      }
      const date = url.pathname.includes("future") ? "2026-01-01" : "2024-01-01";
      return new Response(`<html><head><title>Acme annual report</title><meta property="article:published_time" content="${date}"></head><body>${"Acme disclosed maintenance and growth investment in the annual report. ".repeat(90)}</body></html>`, { headers: { "content-type": "text/html" } });
    });
    assert.equal(queries[0], question);
    assert.equal(sources.length, 1);
    assert.equal(sources[0].url, "https://issuer.example/annual-report");
    assert.ok(sources[0].content.includes("maintenance"));
  } finally {
    for (const [key, value] of Object.entries(prior)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
});
test("business and financials run side by side, and signals and forecasts wait for both", () => {
  const stages = ledger(STAGE_CONFIGS.slice(0, 7).map(s => s.key));
  const finish = (key: string) => { stages.find(s => s.stage_key === key)!.status = "completed"; };
  assert.deepEqual(readyStages(stages), ["historical_record"]);
  finish("historical_record");
  assert.deepEqual(readyStages(stages), ["company_genesis", "historical_diagnosis"]);
  finish("company_genesis"); finish("historical_diagnosis");
  assert.deepEqual(readyStages(stages), ["financial_analysis", "business_process_analysis"]);
  finish("business_process_analysis"); finish("moat_analysis");
  assert.deepEqual(readyStages(stages), ["financial_analysis"], "a finished business track still waits for the financials");
  finish("financial_analysis");
  assert.deepEqual(readyStages(stages), ["signal_design", "operating_model"]);
  finish("operating_model");
  assert.ok(!readyStages(stages).includes("operating_scenarios"), "scenarios wait for the tested signals");
  finish("signal_design"); finish("signal_test");
  assert.deepEqual(readyStages(stages), ["operating_scenarios"]);
  stages.find(s => s.stage_key === "research_plan")!.status = "waiting_for_human";
  assert.deepEqual(readyStages(ledger(STAGE_CONFIGS.slice(0, 3).map(s => s.key))), ["research_plan"]);
});
test("replaying a specialist invalidates its consumers without reopening plan approval", () => {
  const financial = dependentStages(["historical_record"]);
  for (const key of ["historical_diagnosis", "operating_model", "asset_valuation", "ai_reviewer", "human_review", "export", "refresh_schedule"]) assert.ok(financial.includes(key));
  for (const key of ["research_plan", "source_discovery", "evidence_extraction"]) assert.ok(!financial.includes(key));
  for (const key of ["company_genesis", "business_process_analysis", "moat_analysis"]) assert.ok(financial.includes(key));
  assert.ok(dependentStages(["source_discovery"]).includes("historical_record"));
});
test("requests reopen only a code rework's stage, and unresolved material questions block the report", () => {
  const request: TeamRequest = { id: "r1", role: "valuation", question: "What is the disclosed maintenance capex?", material: true, needs_sources: true, source_role: "regulatory_filing" };
  assert.deepEqual(requestStageRoots([request]), []);
  assert.deepEqual(requestStageRoots([{ ...request, needs_sources: false }]), []);
  assert.deepEqual(requestStageRoots([{ ...request, response: { status: "answered", answer: "Recompute", evidence_ids: [], artifact_ids: ["a1"], requires_rerun: true } }]), []);
  assert.deepEqual(requestStageRoots([{ ...request, rework_stage: "asset_valuation", response: { status: "answered", answer: "Rework", evidence_ids: [], artifact_ids: [], requires_rerun: true } }]), ["asset_valuation"]);
  const outline = includeUnansweredQuestions({ sections: [], coverage: [], questions: [] }, { round: 2, state: "answered", requests: [{ ...request, response: { status: "unavailable", answer: "Issuer does not disclose it", evidence_ids: [], artifact_ids: [] } }] });
  assert.equal(outline.questions[0].status, "blocked");
  assert.equal(outline.questions[0].materiality, "material");
  assert.equal(ResearchRequest.safeParse({ ...request, role: "unknown" }).success, false);
  assert.equal(ResearchRequest.safeParse({ ...request, source_role: "invented" }).success, false);
});
test("a specialist answer keeps only current citations instead of failing on a stale one", () => {
  const inputs = { evidence: [{ id: "e1" }, { id: "e2" }], artifacts: [{ id: "a1" }] };
  const kept = keepCurrentReferences({ status: "answered", answer: "Partial KPI history", evidence_ids: ["e1", "stale-evidence", "e2"],
    artifact_ids: ["a1", "superseded-artifact"] }, inputs);
  assert.deepEqual(kept.evidence_ids, ["e1", "e2"]);
  assert.deepEqual(kept.artifact_ids, ["a1"]);
  const unsupported = keepCurrentReferences({ status: "answered", answer: "No support", evidence_ids: ["stale"], artifact_ids: [] }, inputs);
  assert.equal(unsupported.evidence_ids.length + unsupported.artifact_ids.length, 0, "the caller rejects an answered status with no support left");
});

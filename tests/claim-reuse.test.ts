import assert from "node:assert/strict";
import test from "node:test";
import postgres from "postgres";
import { randomUUID } from "node:crypto";
import { MockProvider } from "../src/lib/agent-harness/providers/mock";
import { storeDiscoveredSources } from "../src/lib/research/sources/corpus";
import { evidenceExtractionHandler, readerIdentity } from "../src/lib/research/handlers/evidence-extraction";
import { freshReadRequested, mapQuestionIds, reuseReadings, samePrompt, type StoredReading } from "../src/lib/research/sources/claim-reuse";
import { mergeSourceReaderOutputs, type SourceReaderChunk } from "../src/lib/research/source-reader-batching";
import type { PlanQuestion } from "../src/lib/research/sources/reading-coverage";
import { STAGE_CONFIGS } from "../src/lib/workflow/stages";
import { cleanup, corpusCtx, createRun, loadEnv, payload, prospectusHtml, skipDb as skip, stageCtx } from "../Implementations/research-memory/acceptance/fixtures";

loadEnv();
process.env.RESEARCH_MODEL_PROVIDER = "mock";

const TEXT = "Total deposits were $41.2 billion at quarter end. Net charge-offs were $212 million in the quarter.";
const chunk = (source: string, id: string, start = 0, text = TEXT): SourceReaderChunk =>
  ({ source_id: source, document_chunk_id: id, char_start: start, char_end: start + text.length, content_excerpt: text });
const question = (id: string, text: string): PlanQuestion => ({ id, question: text, falsifier: "", why: "" });
const reader = readerIdentity(["deposits", "net interest margin | NIM"], 1);
const instructions = (kpis: string) => [...reader.rules, `Headline operating KPIs for this asset (synonyms separated by /): ${kpis}. When source_corpus reports one, extract`].join("\n");
const reading = (change: Partial<StoredReading> = {}): StoredReading => ({
  runId: "old", full: true, completedAt: "2026-10-01T00:00:00Z", claimTarget: 5, chunks: [chunk("s-old", "c-old")],
  questions: [{ id: "q1", question: "Is deposit funding stable?" }], instructions: instructions("deposits; net interest margin / NIM; ROTE"),
  output: { evidence_claims: [
    { claim_text: "Total deposits were $41.2 billion at quarter end.", source_id: "s-old", document_chunk_id: "c-old", quoted_text: "Total deposits were $41.2 billion at quarter end.", question_ids: ["q1"] },
    { claim_text: "Net charge-offs were $212 million in the quarter.", source_id: "s-old", document_chunk_id: "c-old", char_start: 50, char_end: 98, question_ids: [] },
    { claim_text: "A claim that cites a passage nobody supplied.", source_id: "s-old", document_chunk_id: "c-missing" },
  ] }, ...change,
});
const reuse = (change: Partial<Parameters<typeof reuseReadings>[0]> = {}) => reuseReadings({
  runId: "new", chunks: [chunk("s-new", "c-new", 1000)], readings: [reading()], reader, rejected: new Set(),
  questions: [question("k9", "Is deposit funding stable?")], documentKeys: new Map([["s-old", "url"], ["s-new", "url"]]), ...change,
});

test("stored claims move to the new run's passage with valid citations, offsets and question ids", () => {
  const result = reuse();
  assert.deepEqual([result.fresh.length, [...result.otherRunIds], result.claimsReused], [0, ["c-new"], 2]);
  const { evidence_claims: claims, rejected_invalid_citations: invalid } = mergeSourceReaderOutputs([result.output], [result.batch]);
  assert.equal(invalid.length, 0);
  assert.deepEqual(claims.map((claim) => [claim.source_id, claim.document_chunk_id, claim.char_start, claim.reused_from_run]),
    [["s-new", "c-new", 1000, "old"], ["s-new", "c-new", 1050, "old"]]);
  assert.deepEqual(claims[0].question_ids, ["k9"]);
});

test("changed text, another document, a rejected claim or a different reader is not reused", () => {
  assert.equal(reuse({ chunks: [chunk("s-new", "c-new", 0, `${TEXT} Amended.`)] }).fresh.length, 1);
  assert.equal(reuse({ documentKeys: new Map([["s-new", "url"]]) }).fresh.length, 1, "a source outside the cutoff has no key");
  assert.equal(reuse({ documentKeys: new Map([["s-old", "other"], ["s-new", "url"]]) }).fresh.length, 1);
  assert.equal(reuse({ rejected: new Set(["Total deposits were $41.2 billion at quarter end."]) }).claimsReused, 1);
  assert.equal(samePrompt(reading({ instructions: instructions("deposits") }), reader), false, "a KPI the old reader was not asked for");
  assert.equal(samePrompt(reading({ instructions: "an older prompt" }), reader), false);
  assert.equal(samePrompt(reading({ claimTarget: 0 }), reader), false, "a much lower claim target");
});

test("focused reads add claims only to passages a full read covered, and the same run's reading is not counted as reused", () => {
  const focused = reading({ full: false, instructions: "", output: { evidence_claims: [
    { claim_text: "Deposits funded the whole loan book at quarter end.", source_id: "s-old", document_chunk_id: "c-old", question_ids: ["q1"] }] } });
  assert.equal(reuse({ readings: [focused] }).fresh.length, 1);
  assert.equal(reuse({ readings: [focused, reading()] }).claimsReused, 3);
  const own = reuse({ readings: [reading({ runId: "new" })] });
  assert.deepEqual([own.claimsReused, [...own.sameRunIds], own.otherRunIds.size], [0, ["c-new"], 0]);
});

test("a question keeps its stored answers when the wording matches and needs several shared words otherwise", () => {
  const asked = [{ id: "q1", question: "Is deposit funding stable?" }];
  const claim = { claim_text: "Brokered deposits funded 5% of loans and customer savings funded the rest.", question_ids: [] };
  assert.deepEqual(mapQuestionIds(claim, asked, [question("a", "Is deposit funding stable?")]), [], "the reader judged it and said no");
  assert.deepEqual(mapQuestionIds(claim, asked, [question("b", "Do brokered deposits fund loans, or customer savings?")]), ["b"]);
  assert.deepEqual(mapQuestionIds(claim, asked, [question("c", "Will the technology platform win new customers?")]), []);
});

test("a fresh read can be forced per run or by the environment", () => {
  assert.equal(freshReadRequested({}, {}), false);
  assert.equal(freshReadRequested({ fresh_read: true }, {}), true);
  assert.equal(freshReadRequested(null, { RESEARCH_FRESH_READ: "1" }), true);
});

test("a second run reads only the new document, a forced one reads everything again", { skip }, async () => {
  const sql = postgres(process.env.DATABASE_URL!);
  const first = await createRun(sql);
  const runs = [first];
  const original = MockProvider.prototype.stream;
  let prompts: string[] = [];
  MockProvider.prototype.stream = async function* (this: any, request: any, signal: AbortSignal) {
    if (request.agentName === "source-reader") prompts.push(JSON.stringify(request));
    if (request.agentName !== "source-reader" || !JSON.stringify(request).includes("Quarterly marker")) { yield* original.call(this, request, signal); return; }
    let text = "";
    for await (const event of original.call(this, request, signal)) {
      if (event.type === "text.delta") { text += event.text; continue; }
      if (text) { yield { type: "text.delta", text: text.replaceAll("evidence is decision relevant", "evidence from the results is decision relevant") }; text = ""; }
      yield event;
    }
  } as any;
  const document = (title: string, content: string, role = "company_investor_relations") =>
    ({ ...payload({ title, content, mimeType: "text/html", role }), url: `https://fixture.example/${title}-${first.runId}` });
  const prospectus = document("prospectus", prospectusHtml(first.runId), "founder_and_company_history");
  const added = document("results", `<html><body><h2>Results</h2><p>Quarterly marker ${randomUUID()} revenue rose 34 percent to 7.4 billion dollars in the third quarter of 2026.</p></body></html>`);
  const execute = async (run: typeof first, documents: any[], extra = {}) => {
    prompts = [];
    await storeDiscoveredSources(sql, corpusCtx(run) as any, documents);
    await evidenceExtractionHandler.execute({ ...stageCtx(run), ...extra });
    const [row] = await sql`SELECT metadata_json->'source_coverage' AS coverage FROM research_runs WHERE id = ${run.runId}`;
    return row.coverage as any;
  };
  const next = async () => {
    const runId = randomUUID();
    await sql`INSERT INTO research_runs (id, asset_id, run_type, status, source_cutoff_at, pipeline_version, budget_limit_usd)
      VALUES (${runId}, ${first.assetId}, 'deep_dive', 'running', '2026-10-01', 3, 10)`;
    for (const [order, stage] of STAGE_CONFIGS.entries()) await sql`INSERT INTO research_stages (research_run_id, stage_key, stage_order, status)
      VALUES (${runId}, ${stage.key}, ${order}, ${stage.key === "evidence_extraction" ? "running" : "completed"})`;
    runs.push({ ...first, runId });
    return runs[runs.length - 1];
  };
  try {
    const one = await execute(first, [prospectus]);
    assert.ok(one.passages_read > 0 && one.passages_reused === 0 && one.claims_reused === 0);

    const second = await next();
    const two = await execute(second, [prospectus, added]);
    assert.ok(prompts.length > 0 && prompts.every((prompt) => prompt.includes("Quarterly marker") && !prompt.includes("co-founder and Chief Executive Officer")));
    assert.equal(two.passages_reused, one.passages_read);
    assert.deepEqual([two.passages_read, two.documents_read, two.documents_reused], [1, 1, 1]);
    assert.ok(two.claims_reused > 0 && two.claims_reused < two.claims);
    const [links] = await sql`SELECT count(*)::int AS total, count(*) FILTER (WHERE dc.id IS NOT NULL
        AND (sd.research_run_id = ${second.runId} OR rrs.id IS NOT NULL))::int AS valid
      FROM evidence_claims ec JOIN evidence_links el ON el.evidence_claim_id = ec.id JOIN source_locations sl ON sl.id = el.source_location_id
      JOIN source_documents sd ON sd.id = sl.source_document_id LEFT JOIN document_chunks dc ON dc.id = sl.document_chunk_id AND dc.source_document_id = sd.id
      LEFT JOIN research_run_sources rrs ON rrs.source_document_id = sd.id AND rrs.research_run_id = ${second.runId}
      WHERE ec.research_run_id = ${second.runId} AND ec.metadata_json->'agent_output' ? 'reused_from_run'`;
    assert.ok(links.total > 0 && links.valid === links.total);

    const three = await execute(await next(), [prospectus, added], { freshRead: true });
    assert.deepEqual([three.passages_reused, three.claims_reused, three.passages_read], [0, 0, one.passages_read + 1]);
    const other = process.env.RESEARCH_CHEAP_MODEL;
    process.env.RESEARCH_CHEAP_MODEL = "another-reader";
    try {
      assert.equal((await execute(await next(), [prospectus, added])).passages_reused, 0, "another model's reading");
    } finally { if (other === undefined) delete process.env.RESEARCH_CHEAP_MODEL; else process.env.RESEARCH_CHEAP_MODEL = other; }
  } finally {
    MockProvider.prototype.stream = original;
    await cleanup(sql, runs.map((run) => run.runId), [first.assetId]); await sql.end();
  }
});

import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";
import postgres from "postgres";
import { cleanup } from "../Implementations/research-memory/acceptance/fixtures";
import { MockProvider } from "../src/lib/agent-harness/providers/mock";
import { extractJsonObjects } from "../src/lib/agent-harness/output-parser";
import { draftReport } from "../src/lib/research/reporting/runtime";
import { createStagesForRun } from "../src/lib/workflow/orchestrator";

test("the draft stage repairs conflicting figures through one bounded call and keeps going when the repair fails", { skip: process.env.RUN_DB_INTEGRATION !== "1" }, async () => {
  const sql = postgres(process.env.DATABASE_URL!, { onnotice: () => {} });
  const assetId = crypto.randomUUID(), slug = `consistency-${assetId.slice(0, 8)}`, runs: string[] = [];
  const original = MockProvider.prototype.stream;
  let repairPackets: any[] = [], answer: (packet: any) => unknown = () => ({ edits: [] });
  MockProvider.prototype.stream = async function* (this: any, request: any, signal: AbortSignal) {
    const packet = extractJsonObjects(request.prompt).map((value) => { try { return JSON.parse(value); } catch { return {}; } }).find((value) => value.output_contract) ?? {};
    if (packet.output_contract === "report_consistency") repairPackets.push(packet);
    let text = "";
    for await (const event of original.call(this, request, signal)) {
      if (event.type === "text.delta") { text += event.text; continue; }
      if (text) {
        if (packet.output_contract === "report_consistency") text = JSON.stringify(answer(packet));
        if (packet.output_contract === "report_outline") text = text.replaceAll('"status":"satisfied"', '"status":"qualified"');
        const output = packet.output_contract === "report_section" ? JSON.parse(text) : null;
        if (output && ["business", "competition"].includes(packet.section_plan.id)) {
          output.section.paragraphs[0].text = `Net interest margin was ${packet.section_plan.id === "business" ? "5.7" : "5.9"}% in Q3 2026.`;
          text = JSON.stringify(output);
        }
        yield { type: "text.delta", text };
        text = "";
      }
      yield event;
    }
  } as any;
  const run = async () => {
    const runId = crypto.randomUUID();
    runs.push(runId);
    repairPackets = [];
    await sql`INSERT INTO research_runs (id, asset_id, run_type, status, pipeline_version, source_cutoff_at, budget_limit_usd) VALUES (${runId}, ${assetId}, 'deep_dive', 'running', 3, NOW(), 10)`;
    await createStagesForRun(runId);
    await sql`UPDATE research_stages SET status = 'running' WHERE research_run_id = ${runId} AND stage_key = 'report_draft'`;
    await sql`INSERT INTO research_artifacts (research_run_id, asset_id, artifact_type, scope_key, artifact_version, status, created_by, content_json)
      VALUES (${runId}, ${assetId}, 'moat_assessment', ${slug}, 1, 'validated', 'test', ${sql.json({ artifact_type: "moat_assessment", moat: "none" })})`;
    const draft = await draftReport(sql as any, { runId, assetId, assetSlug: slug, assetName: "Margin Co", symbol: "MGN", cutoffAt: new Date(), testMode: true,
      researchQuestion: "Margins?", profileKey: null, researchFraming: null } as any);
    return { runId, first: Object.fromEntries(draft.document.sections.map((section) => [section.id, section.paragraphs[0]])) };
  };
  try {
    await sql`INSERT INTO assets (id, canonical_name, slug, status, asset_kind, base_currency) VALUES (${assetId}, 'Margin Co', ${slug}, 'active', 'equity', 'USD')`;
    answer = (packet) => ({ edits: [{ location: packet.conflicts[0].mentions.find((m: any) => m.stated === "5.9%").location, text: "Net interest margin was 5.7% in Q3 2026." }] });
    const fixed = await run();
    assert.equal(repairPackets.length, 1);
    assert.deepEqual([fixed.first.business.text, fixed.first.competition.text], Array(2).fill("Net interest margin was 5.7% in Q3 2026."));
    assert.ok(fixed.first.competition.artifact_ids.length, "the paragraph keeps its citations");
    const tasks = await sql`SELECT status FROM research_tasks WHERE research_run_id = ${fixed.runId} AND task_type = 'report_consistency'`;
    assert.deepEqual(tasks.map((task) => task.status), ["completed"]);

    answer = (packet) => ({ edits: [{ location: packet.conflicts[0].mentions[0].location, text: "Net interest margin was 8.8% in Q3 2026." }] });
    const failed = await run();
    assert.deepEqual([failed.first.business.text, failed.first.competition.text], ["Net interest margin was 5.7% in Q3 2026.", "Net interest margin was 5.9% in Q3 2026."]);
  } finally {
    MockProvider.prototype.stream = original;
    await cleanup(sql, runs, [assetId]);
    await sql.end({ timeout: 5 });
  }
});

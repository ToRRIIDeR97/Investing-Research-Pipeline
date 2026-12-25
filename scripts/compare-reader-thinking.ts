import postgres from "postgres";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { supportsThinkingOff } from "../src/lib/agent-harness/registry";
import { runResearchAgent } from "../src/lib/agent-harness/runner";
import { mapWithConcurrency } from "../src/lib/research/pipeline-helpers";
import { runContextFirst } from "../src/lib/research/run-context";
import { compareReaders, sampleEvenly, type ReaderSample } from "../src/lib/research/scoring/reader-comparison";
import { planQuestions } from "../src/lib/research/sources/reading-coverage";
import { refreshProcessSettings } from "../src/lib/settings/model-settings";
import type { SourceReaderChunk } from "../src/lib/research/source-reader-batching";

const USAGE = "Usage: RUN_PAID_EVAL=1 npm run eval:reader-thinking -- <run-id> [batches]";

async function main() {
  if (process.env.RUN_PAID_EVAL !== "1") throw new Error("This comparison sends paid model calls: set RUN_PAID_EVAL=1");
  for (const file of [".env.local", ".env"].map((name) => resolve(process.cwd(), name)).filter(existsSync)) {
    for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
      const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
      if (match && !process.env[match[1]]) process.env[match[1]] = match[2].trim().replace(/^['"]|['"]$/g, "");
    }
  }
  await refreshProcessSettings();
  const [runId, count = "10"] = process.argv.slice(2);
  const batches = Number(count);
  if (!/^[0-9a-f-]{36}$/i.test(runId ?? "") || !Number.isInteger(batches) || batches < 1 || !process.env.DATABASE_URL) throw new Error(USAGE);
  const sql = postgres(process.env.DATABASE_URL, { max: 1, connection: { default_transaction_read_only: true } });
  let rows;
  try {
    rows = await sql`SELECT input_json FROM research_tasks WHERE research_run_id = ${runId} AND task_type = 'evidence_extraction_batch'
      AND status = 'completed' AND input_json ? 'prompt_instructions' ORDER BY task_key`;
  } finally { await sql.end(); }
  if (!rows.length) throw new Error(`Run ${runId} has no stored source-reader batches`);
  const tasks = sampleEvenly(rows.map((row) => row.input_json as Record<string, any>), batches);
  const unsupported = tasks.find((task) => !supportsThinkingOff(process.env.RESEARCH_MODEL_PROVIDER, String(task.model), process.env.RESEARCH_MODEL_BASE_URL));
  if (unsupported) throw new Error(`Thinking can't be turned off for ${unsupported.model} on ${process.env.RESEARCH_MODEL_PROVIDER ?? "this provider"}`);

  const read = async (task: Record<string, any>, thinking: boolean): Promise<ReaderSample> => {
    const result = await runResearchAgent<Record<string, unknown>>({
      agentName: "source-reader", title: `reader comparison ${thinking ? "with" : "without"} thinking`, taskPacket: task.packet,
      builtPrompt: `${task.prompt_instructions}Task packet:\n${JSON.stringify(runContextFirst(task.packet))}`,
      model: String(task.model), fallbackModel: null, outputFormat: task.output_format, cacheScope: `${runId}:thinking-${thinking}`,
      policy: thinking ? { effort: task.effort ?? "low" } : { thinking: "off" },
    });
    const sum = (key: "inputTokens" | "outputTokens" | "reasoningTokens" | "costUsd" | "latencyMs") => result.attempts.reduce((total, attempt) => total + Number(attempt[key] ?? 0), 0);
    return { chunks: task.packet.source_corpus as SourceReaderChunk[], output: result.structured,
      usage: { inputTokens: sum("inputTokens"), outputTokens: sum("outputTokens"), reasoningTokens: sum("reasoningTokens"), costUsd: sum("costUsd"), latencyMs: sum("latencyMs") } };
  };
  const withThinking = await mapWithConcurrency(tasks, (task) => read(task, true));
  const without = await mapWithConcurrency(tasks, (task) => read(task, false));
  const questions = planQuestions(tasks[0].packet.research_framing);
  const report = { run_id: runId, model: tasks[0].model, effort: tasks[0].effort ?? null, stored_batches: rows.length, ...compareReaders(withThinking, without, questions) };
  const directory = resolve(process.cwd(), "evals", "results", "reader-thinking");
  mkdirSync(directory, { recursive: true });
  writeFileSync(resolve(directory, `${runId}.json`), `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({ ...report, only_with_thinking: report.only_with_thinking.length, only_without_thinking: report.only_without_thinking.length }, null, 2));
}

main().catch((error) => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; });

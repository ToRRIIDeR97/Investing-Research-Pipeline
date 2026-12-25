import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { OpenAICompatibleProvider } from "../src/lib/agent-harness/providers/openai-compatible";
import { OpenCodeGoProvider } from "../src/lib/agent-harness/providers/opencode-go";
import { runResearchAgent } from "../src/lib/agent-harness/runner";
import { taskExecution } from "../src/lib/research/model-tiering";
import { compareReaders, readerOverlap, sampleEvenly } from "../src/lib/research/scoring/reader-comparison";

const KEYS = ["RESEARCH_MODEL_PROVIDER", "RESEARCH_SOURCE_READER_THINKING", "RESEARCH_CHEAP_MODEL", "RESEARCH_CHEAP_EFFORT", "RESEARCH_EFFORT"];
async function withEnv(values: Record<string, string>, run: () => unknown) {
  const before = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]));
  for (const key of KEYS) delete process.env[key];
  Object.assign(process.env, values);
  try { await run(); } finally { for (const key of KEYS) if (before[key] === undefined) delete process.env[key]; else process.env[key] = before[key]; }
}
async function bodies(run: () => Promise<unknown>) {
  const original = globalThis.fetch, sent: any[] = [];
  globalThis.fetch = (async (_url: any, init: any) => {
    sent.push(JSON.parse(init.body));
    return new Response('data: {"choices":[{"delta":{"content":"{\\"evidence_claims\\":[]}"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
  }) as any;
  try { await run(); } finally { globalThis.fetch = original; }
  return sent;
}
const drain = async (events: AsyncIterable<unknown>) => { for await (const event of events) void event; };
const go = () => new OpenCodeGoProvider("https://opencode.ai/zen/go/v1", "fixture-key", ["opencode.ai"]);
const reader = () => taskExecution({ agentName: "source-reader", modelTier: "cheap", stageKey: "evidence_extraction" });
const base = { RESEARCH_MODEL_PROVIDER: "opencode-go-direct", RESEARCH_CHEAP_MODEL: "deepseek-v4.1-flash" };

test("the setting turns thinking off only for the source reader on a model that supports it", async () => {
  await withEnv(base, () => assert.deepEqual([reader().effort, reader().thinking], ["low", undefined]));
  await withEnv({ ...base, RESEARCH_SOURCE_READER_THINKING: "off" }, () => {
    assert.deepEqual([reader().effort, reader().thinking, reader().policy.thinking], [undefined, "off", "off"]);
    assert.equal(taskExecution({ agentName: "research-reviewer", modelTier: "cheap", stageKey: "evidence_extraction" }).thinking, undefined);
  });
  await withEnv({ ...base, RESEARCH_CHEAP_MODEL: "glm-5.2", RESEARCH_SOURCE_READER_THINKING: "off" }, () => assert.equal(reader().thinking, undefined));
  await withEnv({ ...base, RESEARCH_MODEL_PROVIDER: "anthropic-direct", RESEARCH_SOURCE_READER_THINKING: "off" }, () => assert.equal(reader().thinking, undefined));
});

test("DeepSeek gets thinking disabled instead of an effort, other models and endpoints get neither", async () => {
  const signal = new AbortController().signal;
  const direct = (host: string) => new OpenAICompatibleProvider({ mode: "direct", baseUrl: `https://${host}/v1`, apiKey: "fixture-key", allowedHosts: [host] });
  const sent = await bodies(async () => {
    await drain(go().stream({ model: "deepseek-v4.1-flash", prompt: "x", thinking: "off", effort: "low" }, signal));
    await drain(go().stream({ model: "deepseek-v4.1-flash", prompt: "x", effort: "low" }, signal));
    await drain(go().stream({ model: "glm-5.2", prompt: "x", thinking: "off" }, signal));
    await drain(direct("api.deepseek.com").stream({ model: "deepseek-flash", prompt: "x", thinking: "off" }, signal));
    await drain(direct("provider.example").stream({ model: "deepseek-flash", prompt: "x", thinking: "off" }, signal));
  });
  assert.deepEqual(sent.map((body) => [body.thinking, body.reasoning_effort]),
    [[{ type: "disabled" }, undefined], [undefined, "low"], [undefined, undefined], [{ type: "disabled" }, undefined], [undefined, undefined]]);
});

test("the policy reaches the request through the runner", async () => {
  const sent = await bodies(() => runResearchAgent({ agentName: "source-reader", title: "t", taskPacket: {}, prompt: "x", model: "deepseek-v4.1-flash",
    fallbackModel: null, provider: go(), policy: { thinking: "off", maxAttempts: 1, maxRepairAttempts: 0 } }).catch(() => undefined));
  assert.deepEqual(sent[0].thinking, { type: "disabled" });
});

const chunk = { source_id: "s", document_chunk_id: "c", char_start: 0, char_end: 400, content_excerpt: "Deposits were $41.2 billion. Net charge-offs were $212 million." };
const claim = (claim_text: string, question_ids: string[] = []) => ({ claim_text, source_id: "s", document_chunk_id: "c", question_ids });
const usage = { inputTokens: 100, outputTokens: 50, reasoningTokens: 30, costUsd: 0.01, latencyMs: 5 };

test("the comparison counts accepted, rejected, shared and lost claims, questions, tokens and cost", () => {
  const output = (...claims: unknown[]) => ({ evidence_claims: claims });
  const report = compareReaders(
    [{ chunks: [chunk], usage, output: output(claim("Total deposits were $41.2 billion at quarter end.", ["q"]), claim("Net charge-offs were $212 million in the quarter.")) }],
    [{ chunks: [chunk], usage: { ...usage, reasoningTokens: 0, costUsd: 0.004 }, output: output(claim("Deposits totalled $41.2 billion at quarter end."), { ...claim("A claim citing a passage that is not there."), document_chunk_id: "x" }) }],
    [{ id: "q", question: "Deposits?", falsifier: "", why: "" }]);
  assert.deepEqual([report.shared_claims, report.share_of_thinking_claims_kept, report.only_with_thinking, report.only_without_thinking],
    [1, 0.5, ["Net charge-offs were $212 million in the quarter."], []]);
  assert.deepEqual([report.without_thinking.citations_rejected, report.with_thinking.questions_answered, report.without_thinking.questions_answered], [1, 1, 0]);
  assert.deepEqual([report.without_thinking.reasoning_tokens, report.without_thinking.cost_usd], [0, 0.004]);
  assert.equal(readerOverlap([claim("Deposits were $41.2 billion at quarter end.")], [claim("Deposits were $39.0 billion at quarter end.")]).shared, 0, "different figures");
  assert.deepEqual(sampleEvenly([1, 2, 3, 4, 5, 6], 3), [1, 3, 5]);
});

test("the comparison script refuses to run without the paid flag", () => {
  const env = { ...process.env };
  delete env.RUN_PAID_EVAL;
  const result = spawnSync("npx", ["tsx", "scripts/compare-reader-thinking.ts", "00000000-0000-4000-8000-000000000001"], { env, encoding: "utf8", shell: process.platform === "win32" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /RUN_PAID_EVAL=1/);
});

import test from "node:test";
import assert from "node:assert/strict";
import { applySettingsToEnv, parseSettingsFile, serializeSettings, validateSettingChanges } from "../src/lib/settings/model-settings";
import { agentConcurrency } from "../src/lib/research/pipeline-helpers";
import { resolveTaskThinking } from "../src/lib/agent-harness/registry";
import { taskExecution } from "../src/lib/research/model-tiering";

const CHOICES = { RESEARCH_AGENT_CONCURRENCY: "6", RESEARCH_SOURCE_READER_THINKING: "off", RESEARCH_STAGE_OPERATING_SCENARIOS_EFFORT: "max" };

test("run controls reject values outside their choices", () => {
  assert.deepEqual(validateSettingChanges(CHOICES, []), []);
  for (const value of ["0", "9", "2.5", "-1", "many"]) assert.equal(validateSettingChanges({ RESEARCH_AGENT_CONCURRENCY: value }, []).length, 1, value);
  assert.equal(validateSettingChanges({ RESEARCH_SOURCE_READER_THINKING: "maybe" }, []).length, 1);
  assert.equal(validateSettingChanges({ RESEARCH_STAGE_OPERATING_SCENARIOS_EFFORT: "huge" }, []).length, 1);
  assert.equal(validateSettingChanges({ RESEARCH_STAGE_ASSET_VALUATION_EFFORT: "low" }, []).length, 1);
});

test("saved run controls reach a run and clearing them restores the defaults", () => {
  const before = { ...process.env };
  try {
    for (const key of Object.keys(process.env)) if (key.startsWith("RESEARCH_")) delete process.env[key];
    process.env.RESEARCH_MODEL_PROVIDER = "opencode-go-direct";
    process.env.RESEARCH_ALL_AGENTS_MODEL = "deepseek-v4.1-flash";
    const forecast = () => taskExecution({ agentName: "asset-analyst", modelTier: "premium", stageKey: "operating_scenarios" }).effort;
    const valuation = () => taskExecution({ agentName: "asset-analyst", modelTier: "premium", stageKey: "asset_valuation" }).effort;
    const thinking = () => resolveTaskThinking("source-reader", "deepseek-v4.1-flash");
    assert.deepEqual([agentConcurrency(), thinking(), forecast(), valuation()], [4, undefined, "medium", "high"]);
    const restore = applySettingsToEnv(parseSettingsFile(serializeSettings(CHOICES)));
    assert.deepEqual([agentConcurrency(), thinking(), forecast(), valuation()], [6, "off", "max", "high"]);
    applySettingsToEnv({}, process.env, restore);
    assert.deepEqual([agentConcurrency(), thinking(), forecast(), valuation()], [4, undefined, "medium", "high"]);
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in before)) delete process.env[key];
    Object.assign(process.env, before);
  }
});

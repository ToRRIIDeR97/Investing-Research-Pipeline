import type { AgentOutputFormat } from "@/lib/agent-harness/types";

type ValidationError = { path: string; message: string };
import type { ResearchCallParams } from "../run-context";
import { callResearchAgent, exactJsonPrompt } from "../run-context";

type Row = Record<string, any>;

export type StagePart = {
  name: string;
  contract: AgentOutputFormat;
  rules: string[];
  after?: string[];
  extra?: Row;
  normalize?: (value: Row, accepted: Row) => Row;
  validate?: (value: Row, accepted: Row) => ValidationError[];
};

export type SplitStageInput = Pick<ResearchCallParams, "sql" | "ctx" | "stageKey" | "taskType" | "agentName" | "modelTier"> & {
  taskKey: string;
  packet: Row;
  rules: string[];
  parts: StagePart[];
};

const pick = (value: Row, keys: readonly string[]) => Object.fromEntries(keys.filter((key) => key in value).map((key) => [key, value[key]]));

export function scopeRule(part: StagePart, later: string[]) {
  const own = part.contract.requiredKeys.join(", ");
  return `This call writes only ${own}.${part.after?.length ? " accepted_artifacts holds artifacts already accepted for this stage: build on them and do not restate or change them." : ""}${later.length ? ` Other calls write ${later.join(", ")}.` : ""}`;
}

export function partCall(input: SplitStageInput, part: StagePart, accepted: Row, overrides: { taskKey?: string; taskType?: string; extra?: Row } = {}) {
  const others = input.parts.filter((other) => other !== part).flatMap((other) => other.contract.requiredKeys);
  const given = part.after?.length ? { accepted_artifacts: pick(accepted, input.parts.filter((other) => part.after!.includes(other.name))
    .flatMap((other) => other.contract.requiredKeys)) } : {};
  const format: AgentOutputFormat = part.validate || part.normalize ? { ...part.contract, validate(value) {
    const answer = part.normalize ? part.normalize(value as Row, accepted) : value as Row;
    const errors = part.contract.validate?.(answer) || [];
    return errors.length || !part.validate ? errors : part.validate(answer, accepted);
  } } : part.contract;
  return {
    sql: input.sql, ctx: input.ctx, stageKey: input.stageKey, taskKey: overrides.taskKey ?? `${input.taskKey}:${part.name}`,
    taskType: overrides.taskType ?? input.taskType, agentName: input.agentName, modelTier: input.modelTier,
    packet: <Row>{ ...input.packet, ...part.extra, ...given, ...overrides.extra,
      output_contract: `${input.stageKey}_${part.name}`, output_schema: part.contract.schema },
    promptFactory: (p: Row) => exactJsonPrompt({ agentName: input.agentName, requiredKeys: part.contract.requiredKeys, packet: p,
      extraRules: [scopeRule(part, others), ...part.rules, ...input.rules] }),
    outputFormat: format,
  } satisfies ResearchCallParams;
}

export async function runSplitStage(input: SplitStageInput): Promise<Row> {
  const accepted: Row = {};
  const done = new Set<string>();
  let pending = [...input.parts];
  while (pending.length) {
    const wave = pending.filter((part) => (part.after || []).every((name) => done.has(name)));
    if (!wave.length) throw new Error(`${input.stageKey}: parts ${pending.map((part) => part.name).join(", ")} wait on parts that never run`);
    const settled = await Promise.allSettled(wave.map(async (part) =>
      pick(await callResearchAgent<Row>(partCall(input, part, accepted)), part.contract.requiredKeys)));
    const failed = settled.find((result): result is PromiseRejectedResult => result.status === "rejected");
    if (failed) throw failed.reason;
    for (const result of settled) Object.assign(accepted, (result as PromiseFulfilledResult<Row>).value);
    for (const part of wave) done.add(part.name);
    pending = pending.filter((part) => !wave.includes(part));
  }
  return accepted;
}

import type { ResearchRunContext, StageHandler, ValidationResult } from "../run-context";
import { makeValidationResult } from "../run-context";
import { pipelineSql } from "@/db/pipeline-sql";
import { settleReport, settlementOf } from "../reporting/settlement";

export const humanReviewHandler: StageHandler<Record<string, unknown>> = {
  stageKey: "human_review",
  async execute(ctx: ResearchRunContext): Promise<Record<string, unknown>> {
    return { ...await settleReport(pipelineSql(), ctx) };
  },
  async validate(ctx: ResearchRunContext): Promise<ValidationResult> {
    const [run] = await pipelineSql()`SELECT metadata_json FROM research_runs WHERE id = ${ctx.runId}`;
    return makeValidationResult(settlementOf(run?.metadata_json) ? [] : ["The report was not settled"]);
  },
};

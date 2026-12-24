import type { ResearchRunContext, StageHandler, ValidationResult } from "../run-context";
import { validateHumanReviewOutcome } from "@/lib/workflow/validators";

export const humanReviewHandler: StageHandler<unknown> = {
  stageKey: "human_review",
  async execute(ctx: ResearchRunContext): Promise<unknown> {
    return { status: "success" };
  },
  async validate(ctx: ResearchRunContext, output: any): Promise<ValidationResult> {
    return await validateHumanReviewOutcome(ctx.runId);
  }
};

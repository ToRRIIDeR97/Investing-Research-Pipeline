import type { ResearchRunContext, StageHandler } from "../run-context";
import { createArtifactRepository } from "../artifacts/repository";
import { pipelineDb, pipelineSql } from "@/db/pipeline-sql";
import { loadCompanySeries } from "../signals/inputs";
import { addDays, loadEconomicSeries, type DatedValue } from "../signals/economic-series";
import { evaluateSignal } from "../signals/evaluate";
import { MARKET_SYMBOL, loadSignalMarket, sectorEtf } from "../signals/market";
import { SignalPlan, type SignalResults } from "../signals/contracts";

export const signalTestHandler: StageHandler<Record<string, unknown>> = {
  stageKey: "signal_test",
  async execute(ctx: ResearchRunContext): Promise<Record<string, unknown>> {
    const sql = pipelineSql();
    const cutoffAt = ctx.marketDataCutoffAt ?? ctx.cutoffAt;
    const cutoff = cutoffAt.toISOString().slice(0, 10);
    const synthetic = ctx.testMode || process.env.RESEARCH_ACCEPTANCE_PROVIDER === "mock";
    const [stored] = await sql`SELECT content_json FROM research_artifacts WHERE research_run_id = ${ctx.runId} AND artifact_type = 'signal_plan'
      AND status IN ('validated', 'accepted') ORDER BY artifact_version DESC, created_at DESC LIMIT 1`;
    const plan = SignalPlan.safeParse(stored?.content_json);
    const { quarters, metrics } = await loadCompanySeries(sql, ctx.runId, cutoff);
    const signals = plan.success ? plan.data.signals : [];
    const test = async (): Promise<SignalResults> => {
      const limitations: string[] = [
        "Economic figures are the latest published values, which can differ from what was first reported.",
        "Company figures are the latest reported values, dated to when each quarter was filed.",
        "Quarters are few, so results show whether a mechanism has held before, not that it will hold again.",
      ];
      const ids = [...new Set(signals.flatMap((signal) => signal.conditions.filter((condition) => condition.source === "economic").map((condition) => condition.input)))];
      const window = { start: addDays(quarters[0].end, -800), end: cutoff };
      const economic = new Map<string, DatedValue[]>();
      await Promise.all(ids.map(async (id) => {
        const load = () => loadEconomicSeries(id, window, { synthetic });
        const values = await load().catch(load).catch(() => null);
        if (values?.length) economic.set(id, values);
        else limitations.push(`The economic series ${id} could not be loaded, so signals that use it were not tested.`);
      }));
      const [asset] = await sql`SELECT sector FROM assets WHERE id = ${ctx.assetId}`;
      const sector = sectorEtf(asset?.sector, ctx.archetypeKeys.includes("bank"));
      if (!sector) limitations.push(`No sector fund is mapped for this company, so its shares are compared with the whole market (${MARKET_SYMBOL}).`);
      const market = await loadSignalMarket(ctx.symbol, sector, cutoffAt, { synthetic }).catch(() => null);
      if (!market) limitations.push("Share prices could not be loaded, so the share test was not run.");
      return { artifact_type: "signal_results", status: "complete", withheld_reason: null,
        window: { start: quarters[0].period, end: quarters.at(-1)!.period, quarters: quarters.length },
        signals: signals.map((signal) => evaluateSignal(signal, { quarters, metrics, economic, market, cutoff })), limitations };
    };
    const results: SignalResults = signals.length && quarters.length ? await test() : { artifact_type: "signal_results", status: "withheld",
      withheld_reason: signals.length ? "No quarterly company results are stored to test the signals on." : "No signals were proposed.", window: null, signals: [], limitations: [] };
    await createArtifactRepository(pipelineDb()).upsertArtifact({
      research_run_id: ctx.runId, asset_id: ctx.assetId, profile_id: ctx.profileId || undefined,
      artifact_type: "signal_results", scope_key: `${ctx.assetSlug}-signal-results`, status: "validated", content_json: results,
      schema_version: "1.0.0", validator_version: "1.0.0", prompt_version: "current", created_by: "system-research-os",
    });
    return { signal_results: results };
  },
};

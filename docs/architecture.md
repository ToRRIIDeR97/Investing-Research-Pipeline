---
covers:
  - src/db/schema/**
  - drizzle/*.sql
  - src/lib/workflow/stages.ts
  - src/lib/research/team-plan.ts
  - src/lib/workflow/orchestrator.ts
  - src/lib/research/run-queue.ts
  - docker-compose.yml
  - docs/diagrams/_source/make_diagrams.py
  - tools/gen_*.py
---

# Pragma Research — master architecture views

This document holds the master UML 2.5.1 views of the **current** system, traced from source on 2026-10-05 (pipeline version 3, 24 stages); research across runs added 2026-10-22; the report split into `report_draft` and `ai_reviewer` in architecture-9; the business and financials tracks, company signals and automatic settling (24 stages) on 2026-12-26; the shared statements loader, country filing readers and portfolio tools added 2026-12-27.

- [system.md](system.md) owns component responsibilities, the specialist team and the research-memory narrative.
- [security.md](security.md) owns trust boundaries.
- [`../architecture.md`](../architecture.md) is the July 2026 target-state proposal and doesn't describe current behavior.

Diagrams are generated. Edit the script, run it, and commit both the script and the SVGs:

```bash
python3 docs/diagrams/_source/make_diagrams.py docs/diagrams
```

Labels in the views: *unverified* means the relationship wasn't proven from source. *assumption* means a runtime fact that wasn't observed. Issue numbers refer to open GitHub issues.

## 1. Structural — Component

![UML component view of Pragma Research](diagrams/component.svg)

**Drill-down: agent harness** (`src/lib/agent-harness/`):

- `providers/provider.ts` selects the provider from `RESEARCH_MODEL_PROVIDER`:
  - `mock`;
  - `direct-openai-compatible` (the default);
  - `opencode-go-direct`, which uses the Anthropic protocol for qwen and minimax models;
  - `anthropic-direct`, which calls the Anthropic Messages API (`api.anthropic.com`), omits `temperature` for Claude models and caches the instructions and the shared part of the task prompt, which ends before a call's per-call packet keys (`anthropic-cache.ts`). For Claude models it also sends the task's output schema as `output_config.format` when `anthropic-schema.ts` can express it, and resends once without it if the API rejects the schema (`RESEARCH_ANTHROPIC_STRUCTURED_OUTPUT=0` turns this off). Claude models that accept it (Opus/Sonnet 4.6+, Haiku 5+, Fable, Mythos) also get the task's `output_config.effort` with `thinking: {type: "adaptive"}`, never a `budget_tokens` (`RESEARCH_ANTHROPIC_EFFORT=0` turns this off). No other provider receives effort or thinking fields;
  - `local-openai-compatible`.
- `registry.ts` picks a research task's model (`resolveTaskModel`, called by `callResearchAgent` with the call site's `modelTier` and stage key) in this order:
  1. an explicit override;
  2. `RESEARCH_STAGE_<STAGE_KEY>_MODEL`;
  3. `RESEARCH_<TIER>_MODEL` for a premium, mid or cheap call;
  4. `RESEARCH_ALL_AGENTS_MODEL`;
  5. `RESEARCH_<AGENT>_MODEL`, then the agent config's variable (`RESEARCH_CHEAP_MODEL`, `RESEARCH_MID_MODEL`, `RESEARCH_VISION_MODEL`);
  6. the agent's default model.
  Calls outside `callResearchAgent` (`resolveAgentModel`) skip steps 2-3. Effort follows `RESEARCH_STAGE_<KEY>_EFFORT`, the stage's code default (`STAGE_EFFORT_DEFAULTS`: `operating_scenarios` medium), `RESEARCH_<TIER>_EFFORT`, `RESEARCH_EFFORT`, then the tier default (premium high, mid medium, cheap low). `src/lib/research/model-tiering.ts` adds the per-task output cap, premium timeout and budget reserve, and records each run's `effective_config`.
- `runner.ts` makes up to 4 model attempts with one schema repair, compaction fallback and output-limit doubling. 5xx and overload errors are retried with a 5 s floor, and a reply cut off at its output limit is regenerated with twice the limit rather than repaired. Later sibling calls start at the raised limit, and the total timeout grows with the limit.
- `cache.ts` handles prompt-cache layout and the affinity key.
- `output-parser.ts` and `validation.ts` parse and check structured output.

Model calls have no tool execution. [local-agent-harness.md](local-agent-harness.md) covers the configuration.

**Drill-down: stages** (`src/lib/workflow/stages.ts`; dependencies in `STAGE_DEPENDENCIES` in `src/lib/research/team-plan.ts`). Run-type skips are set at creation through `skipForRunTypes`. Stages 14–15 (company signals) are skipped for `quick_scan`. Every stage is skipped for `backtest_only`, a run type the API no longer creates; stored runs still load. When a `skip_and_continue` stage runs out of retries or budget it is marked `skipped` with the reason, so its dependents go on without it. The numbers are display order, not a chain: after `historical_record` the business track (9, 12, 13) and the financials track (10, 11) run side by side, and the company signals (14, 15) and `operating_model` (16) wait for both. `alignStageLedger` (`orchestrator.ts`) moves a run created with the old backtest stages onto this list when it next runs.

<!-- BEGIN GENERATED: run stages -->
| # | Stage | failureState | Retries | Human gate | Skipped for |
| --- | --- | --- | --- | --- | --- |
| 1 | intake | fail_run | 2 |  | backtest_only |
| 2 | asset_identity | fail_run | 2 |  | backtest_only |
| 3 | archetype_composition | fail_run | 2 |  | backtest_only |
| 4 | research_plan | pause_for_human | 2 | yes | backtest_only |
| 5 | source_discovery | skip_and_continue | 3 |  | backtest_only |
| 6 | source_ingestion | skip_and_continue | 3 |  | backtest_only |
| 7 | evidence_extraction | fail_run | 2 |  | backtest_only |
| 8 | historical_record | fail_run | 2 |  | backtest_only |
| 9 | company_genesis | skip_and_continue | 2 |  | backtest_only |
| 10 | historical_diagnosis | skip_and_continue | 2 |  | backtest_only |
| 11 | financial_analysis | skip_and_continue | 2 |  | backtest_only |
| 12 | business_process_analysis | skip_and_continue | 2 |  | backtest_only |
| 13 | moat_analysis | skip_and_continue | 2 |  | backtest_only |
| 14 | signal_design | skip_and_continue | 2 |  | backtest_only, quick_scan |
| 15 | signal_test | skip_and_continue | 2 |  | backtest_only, quick_scan |
| 16 | operating_model | skip_and_continue | 2 |  | backtest_only |
| 17 | operating_scenarios | skip_and_continue | 2 |  | backtest_only |
| 18 | asset_valuation | skip_and_continue | 2 |  | backtest_only |
| 19 | decision_synthesis | skip_and_continue | 2 |  | backtest_only |
| 20 | report_draft | fail_run | 2 |  | backtest_only |
| 21 | ai_reviewer | fail_run | 1 |  | backtest_only |
| 22 | human_review | fail_run | 1 |  | backtest_only |
| 23 | export | skip_and_continue | 2 |  | backtest_only |
| 24 | refresh_schedule | skip_and_continue | 1 |  | backtest_only |
<!-- END GENERATED -->

The report runs in two stages: `report_draft` writes the outline, sections and first `report_document`; `ai_reviewer` rebuilds that draft from its artifacts and reviews it once; the verdict and findings are advisory, so a failing verdict completes the stage with a warning. `human_review` then settles the report without a person: a serious finding sends it back to `report_draft` once, and the run finishes as passed or with open problems ([system.md](system.md#settling-the-report)).

Handlers are registered in the `STAGE_HANDLERS` map (`src/lib/research/handlers/index.ts`).

### API route inventory

Generated from `src/app/api/**/route.ts` by `tools/gen_routes.py`.

<details>
<summary>Routes and methods</summary>

<!-- BEGIN GENERATED: run routes -->
112 route files, 139 handlers.

| Route | Methods |
| --- | --- |
| `/api/alerts` | GET, POST |
| `/api/alerts/[id]` | DELETE, PATCH |
| `/api/alerts/check` | POST |
| `/api/allocation` | POST |
| `/api/assets` | GET, POST |
| `/api/assets/[id]` | GET |
| `/api/assets/[id]/checklist-evaluations` | GET, POST |
| `/api/assets/[id]/decision` | GET |
| `/api/assets/[id]/filings` | GET |
| `/api/assets/[id]/filings/[docId]` | GET |
| `/api/assets/[id]/filings/[docId]/text` | GET |
| `/api/assets/[id]/financials` | GET |
| `/api/assets/[id]/financials/kpis` | GET |
| `/api/assets/[id]/financials/segments` | GET |
| `/api/assets/[id]/metrics` | GET |
| `/api/assets/[id]/monitor` | GET |
| `/api/assets/[id]/notebook` | GET |
| `/api/assets/[id]/notebook/[kind]` | POST |
| `/api/assets/[id]/notebook/[kind]/[itemId]` | DELETE, PATCH |
| `/api/assets/[id]/pipeline-stages` | GET |
| `/api/assets/[id]/prices` | GET |
| `/api/assets/[id]/profile` | GET |
| `/api/assets/[id]/research-cost` | GET |
| `/api/assets/[id]/research-runs` | GET, POST |
| `/api/assets/[id]/valuation-signals` | GET |
| `/api/assets/overview` | GET |
| `/api/backtests/[id]/artifacts` | GET |
| `/api/checklists` | GET, POST |
| `/api/checklists/[id]` | DELETE, GET, PATCH |
| `/api/company-profiles` | POST |
| `/api/evidence/[id]/review` | PATCH |
| `/api/fundamentals/[symbol]` | GET |
| `/api/fundamentals/[symbol]/documents` | DELETE, GET, POST |
| `/api/fundamentals/[symbol]/market` | GET |
| `/api/market-search` | GET |
| `/api/markets/compare` | GET |
| `/api/markets/overview` | GET |
| `/api/news` | GET |
| `/api/portfolio` | GET |
| `/api/portfolio/activity` | GET |
| `/api/portfolio/export` | GET |
| `/api/portfolio/holdings` | POST |
| `/api/portfolio/holdings/[id]` | DELETE, PUT |
| `/api/portfolio/import` | POST |
| `/api/portfolio/restore` | POST |
| `/api/portfolio/undo` | POST |
| `/api/quality/[symbol]` | GET |
| `/api/quant-finder` | GET |
| `/api/quant/[ticker]` | GET |
| `/api/quick-brief/[ticker]` | GET, POST |
| `/api/research-runs/[id]` | GET |
| `/api/research-runs/[id]/agent-traces` | GET |
| `/api/research-runs/[id]/analysis` | GET |
| `/api/research-runs/[id]/approve-plan` | POST |
| `/api/research-runs/[id]/artifacts` | GET |
| `/api/research-runs/[id]/artifacts/[artifactType]` | GET |
| `/api/research-runs/[id]/backtests` | GET, POST |
| `/api/research-runs/[id]/cancel` | POST |
| `/api/research-runs/[id]/catalysts` | GET |
| `/api/research-runs/[id]/chat` | GET, POST |
| `/api/research-runs/[id]/evidence` | GET |
| `/api/research-runs/[id]/export` | POST |
| `/api/research-runs/[id]/generate-signals` | POST |
| `/api/research-runs/[id]/indicators` | GET |
| `/api/research-runs/[id]/jobs` | GET |
| `/api/research-runs/[id]/metrics` | GET |
| `/api/research-runs/[id]/model-calls` | GET |
| `/api/research-runs/[id]/quality` | GET |
| `/api/research-runs/[id]/refresh` | POST |
| `/api/research-runs/[id]/report` | GET |
| `/api/research-runs/[id]/request-plan-changes` | POST |
| `/api/research-runs/[id]/request-reset` | POST |
| `/api/research-runs/[id]/review` | POST |
| `/api/research-runs/[id]/risks` | GET |
| `/api/research-runs/[id]/run-system-pipeline` | POST |
| `/api/research-runs/[id]/scenarios` | GET |
| `/api/research-runs/[id]/sources` | GET |
| `/api/research-runs/[id]/sources/ingest` | POST |
| `/api/research-runs/[id]/stage-output` | POST |
| `/api/research-runs/[id]/stages` | GET |
| `/api/research-runs/[id]/strategy-combinations` | GET |
| `/api/research-runs/[id]/thesis` | GET |
| `/api/research-runs/[id]/valuation-models` | GET |
| `/api/research-runs/[id]/valuation-signals` | GET |
| `/api/research-runs/[id]/workbench` | GET, POST |
| `/api/research-runs/[id]/workbench/scenarios` | GET, POST |
| `/api/research-runs/[id]/workbench/scenarios/[scenarioId]` | DELETE |
| `/api/research-runs/estimates` | GET |
| `/api/research-workers/health` | GET |
| `/api/review/queue` | GET |
| `/api/saved-charts` | GET, POST |
| `/api/saved-charts/[id]` | DELETE, PATCH |
| `/api/screener` | GET |
| `/api/screener/compare` | GET |
| `/api/screener/export` | GET |
| `/api/screener/refresh` | POST |
| `/api/screener/symbols` | DELETE, POST |
| `/api/screens` | GET, POST |
| `/api/screens/[id]` | DELETE, PATCH |
| `/api/search` | GET |
| `/api/securities/[symbol]` | GET, POST |
| `/api/session` | DELETE, POST |
| `/api/settings/models` | GET, PUT |
| `/api/sources/[id]` | GET |
| `/api/staging/[id]/accept` | POST |
| `/api/strategies` | POST |
| `/api/themes` | GET, POST |
| `/api/themes/[id]` | GET |
| `/api/themes/[id]/run` | POST |
| `/api/timing/[symbol]` | GET |
| `/api/watchlist` | GET, POST |
| `/api/watchlist/[ticker]` | DELETE |
<!-- END GENERATED -->

</details>

## 2. Structural — Deployment

![UML deployment view: everything on one developer host plus Postgres and external HTTPS services](diagrams/deployment.svg)

There's no hosted deployment and no CI workflow in the repository, so there are no rollback or on-call procedures. `docs/operations.md` covers storage cleanup and research sync.

Machines share research only through the `research-store` branch on GitHub. `npm run store:sync` imports and exports each machine's local Postgres rows and `storage/` files through the gitignored `./research-store/` worktree ([operations](operations.md#sync-research-between-machines)).

Local entry points, all bound to `127.0.0.1`:
- `npm run dev` and `npm run start`;
- `.claude/launch.json`, which runs `scripts/dev-with-db.cjs` on :3000 or plain `next dev` on :3002.

`docker-compose.yml` publishes Postgres on `127.0.0.1:5432` only.

The XBRL warehouse is a separate, optional compose project (`services/xbrl/sec-xbrl-warehouse/docker-compose.yml`, run through `npm run xbrl:compose`): its own PostgreSQL, ClickHouse, MinIO, API, worker and admin services. Its API (`http://127.0.0.1:8080`) is the only part the pipeline reaches, through `XBRL_WAREHOUSE_URL`. Without it, runs use SEC companyfacts.

The port 5433 database used by `npm run test:sofi-v3` is a Windows PostgreSQL service and isn't defined in `docker-compose.yml` ([#18](https://github.com/ToRRIIDeR97/Investing-Research-Pipeline/issues/18)).

## 3. Structural — Class

![UML class view of core persisted domain types and multiplicities](diagrams/class.svg)

Schema modules (`src/db/schema/`) and their key tables:

| Module | Key tables |
| --- | --- |
| core | assets, instruments, listings, entities |
| profiles | research_profiles, profile_module_schemas, asset_profile_assignments |
| workflow | runs (with `prior_run_id`, the run it builds on), stages (with `transient_failures`), tasks, task dependencies, validation results, `research_run_resets` (team-request re-runs: automatic, or awaiting and decided by a reviewer), `research_plan_feedback` (plan-gate notes) |
| research-run-jobs | jobs, worker heartbeats |
| company-profiles | company_profiles (cached logos and leadership per company) |
| quant | quant_snapshots (cached PragValue and PragTrend result per ticker, newest day only; never a research input), watchlist_items (stocks starred on the Quant or Research pages, one row per ticker, optional asset link; never a research input), quick_briefs (written first-look briefs: status, steps, result and model cost; the newest five per ticker; never a research input) |
| corpus | source documents, parses, chunks, `document_embeddings`, tables, locations |
| source-intelligence | source_retrieval_attempts, source_role_coverage, source_role_assignments, source_document_metadata |
| evidence | claims, links, `claim_relationships`, gaps |
| metrics | metric_definitions, metric_observations, metric_observation_inputs |
| valuation | valuation_methods, valuation_signals, scenarios |
| research-v2 | analysis_sections, valuation_model_runs, valuation_artifacts, indicator_definitions, indicator_observations, strategy_combinations |
| research-artifacts | artifacts, dependencies, claim links, assumptions |
| thesis | theses, risks, catalysts, review decisions, notebooks, exports |
| ai | staging, model calls, budgets, traces |
| backtesting | backtest_runs, backtest_artifacts |
| market-data | market_price_bars (with Stooq cross-check status; S&P 500 benchmark bars under the `benchmark-gspc` reference asset), corporate_actions, market_data_fetches, instrument_provider_mappings |
| saved-charts | saved_charts (bundles and My charts board definitions; series keys, including `sum:` totals, never values) |
| monitoring | asset_monitor_checks (monitor-check results: refresh due, reasons, filings, KPI scores, including notebook KPIs) |
| notebook | notebook_pins, notebook_kpis, notebook_annotations (report notes, and filing notes with `anchor_kind = 'filing'` and `source_document_id`), notebook_journal_entries (the operator's per-asset notebook: references and text, never computed values) |
| workbench | valuation_scenarios (named what-ifs per run: the typed change and the summary the server recomputed; never a report input) |
| checklists | investment_checklists (global checklists, the built-in default seeded once), checklist_evaluations (per asset and run: checklist snapshot, item results, score) |
| themes | theme_research (a theme's request, status, result and model cost) |

Migrations are `0000`–`0006`, `0009_research_memory_graph`, which adds provenance and review fields plus a uniqueness constraint to `claim_relationships`, `0010_price_history_verification`, which adds the cross-check columns to `market_price_bars`, `0011_saved_charts`, which adds the `saved_charts` table, `0012_task_budget_reservation`, which adds `research_tasks.budget_reservation_usd` for in-flight budget reservations, `0013_research_memory_search`, which adds `document_chunks.search_tsv` (research-memory passages only, backfilled) with a partial GIN index, `0014_performance_indexes`, which indexes `document_chunks.source_document_id`, `evidence_claims (research_run_id, review_status)`, `evidence_links.evidence_claim_id` and `source_locations`' chunk and document columns, and `0015_valuation_v2`, which adds `research_runs.forecast_years` (3-10, set at the plan gate) and `instruments.depositary_ratio`, and `0016_research_lineage_monitoring`, which adds `research_runs.prior_run_id` (self-reference, set null on delete) and the `asset_monitor_checks` table, and `0017_run_control_state`, which adds `research_run_resets`, `research_plan_feedback` and `research_stages.transient_failures`/`last_transient_error`, backfilled re-runnably from the old `metadata_json` and `validation_result_json` keys. `0018_report_draft_stage` inserts `report_draft` at order 21 in every run with the 24-stage tail and moves `ai_reviewer` through `refresh_schedule` to 22-25 (completed or skipped with `ai_reviewer`, otherwise pending), re-runnably. `0019_investing_notebook` adds the four notebook tables, each cascading with its asset; annotations and journal entries keep their row when their run is deleted. `0020_valuation_scenarios` adds `valuation_scenarios` (name unique per run, `source` `user` or `assistant`), cascading with its run. `0021_filing_notes` adds `notebook_annotations.anchor_kind` (`report` default, or `filing`) and `source_document_id` (set null on delete), re-runnably. `0022_investment_checklists` adds `investment_checklists` (unique names, at most one default) and `checklist_evaluations` (cascading with the asset; run and checklist set null on delete). `0023_theme_research` adds `theme_research`. `0024_company_profiles` adds `company_profiles`. `0025_quant_snapshots` adds `quant_snapshots`. `0026_watchlist` adds `watchlist_items` (asset link set null on delete). `0027_foreign_key_indexes` adds a btree index on every single-column foreign key that had none (76, named `<table>_<column>_idx`), except those to the small reference tables (`research_profiles`, `metric_definitions`, `valuation_methods`, `legal_entities`, `investment_checklists`); `tests/performance-indexes.test.ts` fails when a new foreign key outside them lands without one. `0028_quick_briefs` adds `quick_briefs`, with at most one running brief per ticker.

Artifact statuses are listed in `src/lib/research/artifacts/contracts.ts`; the lifecycle is in the [state machine view](#5-behavioral--state-machine). Each run keeps one current version per artifact type and scope.

## 4. Behavioral — Activity

![UML activity view of a research run](diagrams/activity-research-run.svg)

Other critical workflows are described in text:

- **Team collaboration** (source discovery review, specialist briefs, source requests, report requests). See the specialist flow chart in [system.md](system.md).
- **Upload ingest:** multipart upload → SHA-256 → `storage/sources` → `source_documents` → Docling subprocess → parses, chunks and passages.
- **Backtest task:** `POST …/backtests` → `backtest_runs` and a task → worker → `backtest-coder` → `python3 run_backtest.py fetch` (prices to CSV) → `run_backtest.py run` in an OS sandbox (`sandbox-exec` or `bwrap`) → `storage/backtests` and `backtest_artifacts`. These run only when a user asks for one on the run page.
- **Company signals:** `signal_design` proposes conditions outside the share price; `signal_test` checks them in code against FRED series, filed metrics and the sector ETF, with only then-public data ([company signals](system.md#company-signals)).
- **Financial analytics:** the historical-record stage builds `financial_analytics` from the merged statement, record and market rows (`history/analytics.ts:buildFinancialAnalytics`, on `MetricBook`) and `financial_statement_summary` (`history/statement-summary.ts`), and saves both. `run-context.ts:prepareResearchCall` puts `analyticsDigest` in the cached packet prefix of the seven analysis stages (`ANALYTICS_DIGEST_STAGES`), which is why `company_genesis` waits for `historical_record` and `business_process_analysis` for `historical_diagnosis`. Before each report draft, `reporting/runtime.ts:saveReportFacts` saves `report_facts` (`reporting/facts.ts`); the three lead every report packet (`splitReportArtifacts`), and `reporting/packet.ts` replaces `historical_record` observations with a small view. Decision synthesis fills monitoring levels by metric key (`decision/monitoring-levels.ts:fillMonitoringLevels`). See [system.md](system.md#financial-analytics-pack).
- **Report composition (standard `asset-framework-2.1-adaptive-4`: seven fixed chapters, `contracts.ts:fitOutlineToChapters`; every report packet capped by `packet.ts:fitPacket`):** `reporting/runtime.ts` makes one `refs.ts:citationRefs` per composition; every outline, section, conclusion and review packet passes through `refs.packet` (evidence `ev<n>`, artifacts `ar<n>`, other UUIDs `id<n>`), and every answer through `refs.resolve` (unknown or wrong-kind tokens join the review's `dropped_citations`) and `reader-prose.ts:cleanReaderFields` before `keepUsableReferences`, validation and storage. `exhibits.ts:buildExhibits` builds the launch exhibits from stored `financial_analytics`, `operating_scenario_set`, `valuation_scenario_set`, `reported_measures` and `signal_results` (unavailable ones carry a reason) and `placeExhibits` assigns them to chapters by coverage; the outline packet lists them (`exhibit_catalogue`) and each body section packet carries its own (`section_exhibits`; conclusions get none). `reportComposition` loads `prior_research` before tokenizing, so report packets carry no UUID. Writers return prose and optional `process`/`organization` visuals; `contracts.ts:storedSection` strips tables, chart plans and quantitative visuals and stores the placed `exhibits` keys, and a conclusion's `key_reasons` (at most three; `CONCLUSION_CONTRACT`, `CONCLUSION_SECTION_CONTRACT`, `KEY_REASONS_RULE`, `PLAIN_LANGUAGE_RULE` in `runtime.ts`; not rendered into the Markdown). `report.ts:createReport` renders the exhibits into the Markdown and the content hash; the report view draws them with `src/components/report/exhibit-tile.tsx` through `exhibits.ts:chapterExhibits`. Reports of `adaptive-1` and `adaptive-2` keep their stored tables and visuals and render byte for byte as before. See [system.md](system.md#report-review-depth-checks-and-rework) and [report-visual-guidelines.md](report-visual-guidelines.md).
- **Statement repair:** the historical-record stage asks the repair agent for a `locateStatements` module, runs it in a Node sandbox, and saves a `statement_repair` artifact (up to 3 attempts).

### Asset valuation

![UML activity view of the asset valuation stage](diagrams/activity-valuation.svg)

The model makes the judgment calls: yearly drivers in operating scenarios and, for FCFF assets, three valuation sets (conservative, base, aggressive: discount rate, terminal growth, RONIC, fade years), adjusted from code defaults anchored on the cost-of-capital inputs (a regression beta against the S&P 500 and a dated implied equity risk premium, `valuation/cost-of-capital.ts`). Code builds the statements, schedules with fade years and a value-driver terminal, price path, anchors, the case × set matrix, cross-checks, sanity flags, stress cases and reverse valuation (`valuation/engine.ts`, `valuation/v2.ts`), and withholds a foreign listing without an FX rate and depositary ratio. `scripts/valuation-whatif.ts` and the valuation workbench (`valuation/whatif.ts`, `/api/research-runs/:id/workbench`) recompute a stored valuation without a model call; the chat may propose typed what-ifs (`scenario_proposals`) that code checks and computes. Deposit-funded banks (the plan's bank archetype, or deposits of at least 30% of assets in the filings, with tangible equity) are valued by excess return on tangible equity under a CET1 capital constraint (`valuation/bank.ts`): the model proposes only the cost of equity, the RWA growth and target CET1 path and the terminal ROTE and growth; code builds the capital path, the `residual_income` schedules, the implied ROTE and the cross-checks. Other financials keep model-built equity schedules, which code assembles the same way. Details are in [system.md](system.md#valuation-inputs-the-valuation-engine-and-withheld-valuations).

## 5. Behavioral — State machine

![UML state machines for research_run_jobs, research_runs, research_stages and research_artifacts](diagrams/state-machines.svg)

Guards:

- Every job update requires `status = 'running' AND lease_owner = <worker>` (`run-queue.ts`). A worker that stops, or finds the run locked by another worker, puts its job back to `queued` without using an attempt (`releaseResearchRunJob`). A renewal that finds the lease gone aborts the run.
- `cancelRun` moves a run, its open stages and its active job to a terminal state from any status but `completed`; `failRun` doesn't overwrite it.
- Each worker poll queues a job for a `running` run that had a job before and has had no job activity for 60 s (`reconcileOrphanedResearchRuns`), at most `MAX_RECONCILE_JOBS` (2) replacement jobs since a person or the pipeline last queued the run. After that the run is failed with a reason naming the repeated lease expiry, so a worker that dies on the same stage can't requeue it, and repeat its model calls, forever ([#96](https://github.com/ToRRIIDeR97/Investing-Research-Pipeline/issues/96)). Resuming it queues a new job and restarts the count.
- Gate approvals and the re-run decision take `FOR UPDATE` locks (`approveResearchPlan`, `approveHumanReview`, `approveRequestReset` and `requestResearchPlanChanges` in `orchestrator.ts`).
- Artifacts: every artifact save takes a lock on its run, type and scope (the run row in `saveReportArtifact`, an advisory lock in `upsertArtifact`). Changed content or status inserts version n+1 and supersedes the earlier rows, and unchanged content keeps the current row. A failed stage validation moves the stage's `validated` artifacts to `needs_more_work`. `acceptCurrentArtifacts` (`reporting/store.ts`) moves the latest `validated` version to `accepted` inside the gate transaction: plan approval accepts `research_plan`, and settling at stage 22 accepts every current artifact, which covers the report and its inputs. Later saves of an accepted artifact create a `validated` successor. Readers take `status IN ('validated', 'accepted')`, or `<> 'superseded'` in the read model.
- `completeRun` ends the run `needs_more_work` with a `failure_reason` naming the unmet criteria, instead of throwing, when a delivery stage was skipped or the quality gate doesn't pass.
- `claimNextTask` (`task-queue.ts`) claims a backtest task in one statement, so two workers can't take the same one.
- `retryCount` lives in `validation_result_json` and the transient-failure count in `research_stages.transient_failures`; both are bounded by the stage's `max_retries`.
- The runner advances each stage as it settles and claims newly ready stages while others are in flight (`startReadyStages`). After any rejection, pause, skip or source/team request it launches nothing more until in-flight stages drain, so failures, requests and gates are still handled with nothing in flight.
- `resumeResearchRun` restarts at the first failed stage when a run is enqueued. An `export` or `refresh_schedule` skipped after failing counts as failed, and reopening `export` reopens `refresh_schedule`; analysis stages skipped after failing stay skipped. Stages left `running` or `waiting_for_human` on a stopped run are failed first. A gate left `waiting_for_human` is restored as `waiting_for_human` with the run instead. The runner stops a `running` run with no dispatchable stage as `needs_more_work`. `failRun`, `pauseForHumanReview` and the gate branch of `startNextStage` are single transactions.
- An arriving team request reopens nothing (`team.ts:processResearchRequests`). Only an `analysis_rework` finding (one rework request per named stage, raised only by the pre-draft valuation check, `runtime.ts:valuationRework`; the review raises none, and an owner's answer never reruns a stage) reopens its stage and dependents (`requestResetPlan`): automatically once per run when at most `RESEARCH_MAX_AUTO_RESET_STAGES` (default 6) analysis stages reopen; otherwise nothing reruns or pauses, and the rework request becomes `unavailable` (`settleRerunRequests`). No new pending `research_run_resets` row is created; a legacy one (one per run at most) is still decided by `approveRequestReset`, which locks it and sets it `applied` or `skipped`, and refuses unless the run is paused on the re-run and while the plan or final-review gate waits.

## 6. Interaction — Sequence

![UML sequence view of a research run with report requests, the one automatic re-run, the plan gate and the lease-expiry path](diagrams/sequence-research-run.svg)

Report requests (one round per run, before drafting; none after the review) are answered inside the scheduling loop without resetting stages: system answers from `market_price_history` (bars, valuation price, regression beta) and the FRED DGS10 document, otherwise the owner's `team_answer` call with research-memory passages, with at most one collector search per request. Inside the loop, business-process, moat, operating-model and report-section calls first load a byte-bounded set of filing passages (`loadFilingPassages`: passages of the newest 10-K, 10-Q and earnings materials that discuss drivers, segments and metric trends) into the shared part of their packet. `requestResetPlan` then leaves the batch answered or reopens the valuation check's stages once automatically; it never pauses the run (`POST …/request-reset` decides only legacy pending rows).

## Coverage index

| Subsystem / store / integration / workflow | Views | Source paths / symbols |
| --- | --- | --- |
| UI pages and design system | Component, Sequence | `src/app/**/page.tsx`, `src/components/**`; tokens in `src/app/globals.css` ("consumer remaster": Plus Jakarta Sans and Inter, primitives in `src/components/ui/primitives.tsx`), chart colours in `src/components/ui/palette.ts`, shared page classes in `src/components/research-ui.module.css`; company identity `src/components/company/**` (`CompanyLogo`, `Leadership`, `AssetHero`, `useCompanyProfile`); valuation visuals `src/components/visuals/**` (`MiniRuler`, `PriceFan`); asset cards `src/components/asset-cards.tsx` |
| Price chart read API and interactive kit | Component | `src/app/api/assets/[id]/prices/route.ts` (`GET`, reads `market_price_bars` via `price-history.ts:loadStoredPriceHistory`, `closeOnSplitBasis`), `src/lib/market-data/price-series.ts` (`RANGES`, `pricePoints`, `seriesChange`), `src/lib/ui/chart-math.ts`, `src/components/interactive/**` (`PriceChart`, `ValueMeter`, `ScenarioPicker`, `BlendSlider`, `FindingsDonut`, `RunsBars`) ([system](system.md#price-history-and-market-data)) |
| Key numbers and the asset overview | Component | `src/lib/research/asset-snapshot.ts` (`assetSnapshot`, `formatKpi`), `src/lib/research/asset-overview.ts` (`listAssetOverviews`), `src/app/api/assets/overview/route.ts` |
| Research memo (one reading view per run) | Component, Sequence | `src/lib/research/reporting/research-memo.ts` (`buildResearchMemo`, `memoStatus`, `SNAPSHOT_METRIC_KEYS`), built in `src/lib/research/artifacts/read-model.ts:getResearchRunReport` (returned as `memo` from `GET /api/research-runs/:id/report`); older-report `{ columns, rows }` tables in `src/lib/research/reporting/grid-table.ts:columnTable`; company page `src/components/memo/**` (`research-article.tsx`, `valuation-page.tsx`, `sources-page.tsx`, `source-drawer.tsx`, `decide-dialog.tsx` posting to `POST /api/research-runs/:id/review`) with `src/components/company/company-header.tsx`; display wording `src/lib/research/reporting/display.ts`; reader formats `src/lib/research/reporting/audit-format.ts`; four-tab grouping `src/lib/research/report-tabs.ts` (`REPORT_TABS`, `viewFromQuery`, `tabOf`); plan in `Implementations/research-memo/implementation.md` |
| Company statements and country filing readers | Component, Trust | `src/lib/fundamentals/**` (`load.ts:loadFundamentals`, `identity.ts:resolveIdentity`, `exchanges.ts`, `readers/registry.ts:READERS`), `python/parsers/statement_pdf.py`, tables `security_identities`, `fundamental_snapshots`, `statement_documents`, `filed_statements`, `filing_ledger` |
| Quality, Timing, Calculator, Screener, Markets, Portfolio, Alerts | Component | `src/lib/{quality,timing,indicators,calculator,screener,markets,portfolio,allocation,strategies,alerts}/**`, `src/db/schema/finance-port.ts` |
| Company financials (statements, ratios, segments, company KPIs, master table) | Component, Trust | `src/lib/financials/**` (`load.ts:loadFinancials`, `loadSegments`, `loadKpis`, `kpis.ts:joinKpis`, `dataset.ts:buildFinancials`, `segments.ts:readSegments`, `template.ts`, `metrics.ts`), `src/lib/api/financials.ts`, `src/app/api/assets/[id]/financials/route.ts`, `financials/segments/route.ts`, `financials/kpis/route.ts`, `src/lib/research/history/kpi-tables.ts:kpiFacts`, `kpi-terms.ts`, `kpi-sentences.ts`, `src/lib/financials/kpi-readers/**` and `kpi-pdf.ts` with `python/parsers/kpi_pdf.py` (China, Mexico), `src/components/company-financials/**`; in-memory cache, with each filing's figures in `filing_ledger` ([system](system.md#company-financials)) |
| Company profiles (logos, leadership) | Component, Deployment, Trust | `src/lib/company-profiles/resolve.ts` (`resolveCompanyProfile`, `parseInfoboxPeople`, `commonsFileUrl`, `safeImageUrl`, `wikimediaFetchJson`, `wikimediaIdentified`, `wikimediaSpacingMs`, `createUnidentifiedNotice`, `RateLimitedError`), `cache.ts` (`getCompanyProfiles`, `getCompanyProfilesWithin`, `lookupThrottled`, `PROFILE_TTL_MS`), `store.ts` (`lookupCompanyProfiles`, `assetSubjects`), `src/app/api/company-profiles/route.ts`, `src/app/api/assets/[id]/profile/route.ts`, table `company_profiles` (`drizzle/0024_company_profiles.sql`) |
| API routes | Component, Sequence, Trust | `src/app/api/**/route.ts`, `src/lib/api/*`, `src/proxy.ts` (Host and Origin guard, optional operator token), `src/lib/api/auth.ts`, `src/app/api/session/route.ts`, `src/app/login/page.tsx`, `next.config.ts` (no framing) |
| Run service and queue | Component, Activity, State, Sequence | `run-service.ts:createResearchRunWithStages`, `run-queue.ts` |
| Research worker | Component, Deployment, State, Sequence | `src/workers/research-worker.ts`, `src/workers/poll-loop.ts` |
| Pipeline runner, team and requests | Component, Activity, State, Sequence | `pipeline-runner.ts:runResearchPipeline`, `settleBatch`, `team.ts:processResearchRequests`, `systemAnswer`, `requestResetPlan`, `nextRequestBatch`, `team-plan.ts`, `sources/source-requests.ts:queryTermCoverage`, `sources/collector.ts` |
| Workflow orchestrator | Component, Activity, State, Sequence | `orchestrator.ts:advanceStage`, `startReadyStages`, `approveRequestReset`, `completeRun`, `failRun`, `cancelRun`, `resumeResearchRun` |
| Run cancellation | State, Sequence | `src/app/api/research-runs/[id]/cancel/route.ts`, Cancel run action in `src/app/assets/[id]/run/page.tsx` |
| Request re-run decision (legacy pending rows only) | State, Sequence, Trust | `src/app/api/research-runs/[id]/request-reset/route.ts`, run page panel in `src/app/assets/[id]/run/page.tsx`, `team.ts` (`requestResetPlan`, `settleRerunRequests`, `rerunRequestStages`, `skipRequestRerun`) |
| Agent harness and prompt caching | Component, Sequence, Trust | `src/lib/agent-harness/**` |
| Research memory and evidence graph | Component, Class, Sequence | `src/lib/research/memory/**` (`core-documents.ts`: `coreDocuments`, `selectCorePassages`; `filing-passages.ts`: `loadFilingPassages`, `latestFilings`, `passageScore`, `selectFilingPassages`) |
| Sources, ingestion and market data | Component, Deployment, Trust | `src/lib/research/sources/**`, `src/lib/ingestion/**`, `src/lib/market-data/**`, `src/lib/net.ts` (public-host check, capped reads, endpoint URLs), `src/lib/html-scan.ts` |
| Backtesting (on request only) | Component, Deployment, State, Trust | `src/lib/backtesting/**`, `python/backtesting/**` |
| Financials track | Activity | `financials/**` (`contracts.ts`, `rules.ts:financialKind`, `statement-lines.ts:buildStatementLines`, `validation.ts`, `reported-measures.ts:buildReportedMeasures`), `handlers/financial-analysis.ts` |
| Company signals | Activity, Trust | `signals/**` (`economic-series.ts` for FRED, `company-metrics.ts`, `rules.ts:signalPlanErrors`, `evaluate.ts:evaluateSignal`, `market.ts`), `handlers/signal-design.ts`, `handlers/signal-test.ts` |
| Settling the report | Activity, State, Sequence | `reporting/settlement.ts` (`settleReport`, `needsRepair`), `reporting/outcome.ts` (`settlementOf`, `outcomeOf`), `reporting/compose.ts:repairDraft`, `handlers/human-review.ts`, `src/components/memo/open-problems.tsx` |
| Repair specialist sandbox | Component, Deployment, Trust | `src/lib/research/repair/**` |
| Research framing and plan gate | Activity, State, Sequence | `framing.ts` (`ResearchFraming`, `classificationArchetypes`, `checkGateEdits`, `FRAMING_RULE`), `handlers/research-plan.ts` (`draftFraming`, `buildResearchPlan`), `handlers/archetype-composition.ts`, `orchestrator.ts` (`approveResearchPlan`, `applyPlanGateEdits`, `requestResearchPlanChanges`), `run-context.ts` (`researchFraming` injection), `src/app/api/research-runs/[id]/approve-plan/route.ts`, `request-plan-changes/route.ts`, `src/components/framing-editor.tsx` |
| Peer and demand benchmarks | Component, Activity, Trust | `sources/peers.ts` (`resolvePeers`, `buildPeerBenchmark`), `sources/demand.ts` (`buildDemandBackdrop`), `handlers/historical-record.ts:saveExternalBenchmarks`, `run-context.ts` (`BENCHMARK_INJECTIONS`) |
| Reporting and export | Component | `src/lib/research/reporting/**`, `src/lib/export/**` |
| Report composition: citation tokens, reader prose, code-built exhibits | Activity | `reporting/refs.ts` (`citationRefs`), `reporting/reader-prose.ts` (`readerProse`, `cleanReaderFields`), `reporting/exhibits.ts` (`EXHIBITS`, `buildExhibits`, `placeExhibits`, `chapterExhibits`), `reporting/contracts.ts` (`SECTION_CONTRACT`, `OUTLINE_CONTRACT`, `storedSection`, `STANDARD_VERSION`), `reporting/report.ts:createReport`, `reporting/runtime.ts` (`reportComposition`, `reportSectionCall`), `src/components/research-report.tsx`, `src/components/report/exhibit-tile.tsx`, `src/components/report-visual.tsx:ChartPlot`, `agent-harness/providers/mock.ts` (`report_section`) |
| Report review gate: depth checks, advisory verdicts, valuation rework | Activity, State, Sequence | `reporting/depth.ts` (`DEPTH_CHECKS`, `deriveReview`, `valuationFlags`, `reviewGate`), `reporting/compose.ts` (`composeDraft`, `reviewDraftedReport`: one advisory review, `draftDocument`, `reconcileCoverage`), `reporting/runtime.ts` (`draftReport`, `reviewReport`, `valuationRework`, `CONCLUSION_CONTRACT`), `workflow/validators.ts:validateReviewOutcome`, `workflow/quality-gates.ts:addAiReviewCoverage` (`ai_review_outcome` advisory, `ai_review_missing` required), `handlers/report-draft.ts`, `team.ts` (`reworkRequests`, `reworkAnswer`, `nextRequestBatch`), `src/app/api/research-runs/[id]/review/route.ts`, `src/components/review-findings.tsx`; the queue and decision page: `src/lib/review/review-queue.ts` (`loadReviewQueue`, `loadReviewSummary`), `queue-rules.ts` (`groupReviewQueue`, `reviewCount`), `review-view.ts` (`decisionOptions`, `reviewBody`, `refusalWords`), `src/app/api/review/queue/route.ts`, `src/app/review/page.tsx`, `src/components/review-decision.tsx` |
| Research scoring (eval harness) | Activity | `evals/eval-set.json`, `scripts/score-research.ts`, `scripts/judge-research.ts`, `src/lib/research/scoring/**` (`trend.ts`: `parseScores`, `scoreTrend` for `--check`; `command.ts`: `parseScoreArgs`) |
| Artifact lifecycle | Class, State | `artifacts/repository.ts:upsertArtifact`, `reporting/store.ts:saveReportArtifact`, `acceptCurrentArtifacts`, `orchestrator.ts:approveResearchPlan`, `approveHumanReview` |
| Foreign private issuers | Activity, Trust | `history/press-release.ts` (`scanTables`, `extractReleaseStatements`, `isResultsRelease`, `depositaryRatioFromText`), `history/filing-store.ts` (`captureReleaseStatements`, `quarterCoverage`), `sources/corpus.ts` (`isResultsCover`, `foreignResultsPayloads`, `fxSourcePayload`), `history/sec-companyfacts.ts` (`dominantCurrency`, `reportingTaxonomy`), `valuation/engine.ts:equityBridge` (IFRS 16), `scripts/fpi-capture-demo.ts`, `tests/fixtures/jd/` |
| Financial analytics pack | Activity | `history/analytics.ts` (`buildFinancialAnalytics`, `analyticsDigest`, `analyticsMetrics`), `history/statement-summary.ts`, `handlers/historical-record.ts`, `run-context.ts:prepareResearchCall`, `reporting/facts.ts:buildReportFacts`, `reporting/runtime.ts:splitReportArtifacts`, `reporting/packet.ts`, `decision/monitoring-levels.ts`, `scripts/report-packet-size.ts` |
| XBRL warehouse and companyfacts source | Component, Deployment, Trust | `services/xbrl/**` (Python service, own guide and checks), `src/lib/research/history/xbrl-warehouse.ts` (`warehouseUrlFromEnv`, `warehouseFactsToCompanyFacts`, `loadCompanyFacts`), `sources/corpus.ts:fetchSecContext` (`companyFactsOrigin`), `package.json` `xbrl:compose` ([system](system.md#companyfacts-source-sec-or-the-xbrl-warehouse)) |
| Quant page (PragValue, PragTrend) | Component, Activity | `src/lib/quant/**` (`inputs.ts:loadQuantInputs`, `fundamentals.ts:annualFundamentals`, `sic.ts:sectorFromSic`, `value/` engines, DCF and `computePragValue`, `trend/` stage, patterns and `computePragTrend`), `src/lib/api/quant.ts` (`getQuantSnapshot`, `sqlSnapshotStore`), `src/app/api/quant/[ticker]/route.ts`, the finder's `src/lib/quant/directory.ts` and `src/app/api/quant-finder/route.ts`, `src/app/quant/**`, `src/components/quant/**`, non-SEC listings `yahoo-fundamentals.ts` and `benchmarks.ts`, growth controls `value/rescale.ts`, table `quant_snapshots` (`drizzle/0025_quant_snapshots.sql`), parity harness `Implementations/quant-page/fixtures/` ([system](system.md#quant-page-pragvalue-and-pragtrend)) |
| Your decision beside the view | Component | `src/lib/research/last-decision.ts` (`lastDecision`), `src/app/api/assets/[id]/decision/route.ts`, `src/components/memo/your-decision.tsx`, reads `review_decisions` and stored closes ([system](system.md)) |
| Watchlist | Component, Class | `src/lib/api/watchlist.ts` (`listWatchlist`, `addToWatchlist`, `removeFromWatchlist`, `normalizeWatchTicker`), `src/app/api/watchlist/**`, `src/components/watchlist/**` (`watch-star.tsx`: `useWatchlist`, `WatchStar`; `watchlist.tsx`: `WatchlistSection`), "Keep on the watchlist" in `src/app/api/research-runs/[id]/review/route.ts` (`watchCompany`), table `watchlist_items` (`drizzle/0026_watchlist.sql`) ([system](system.md#watchlist)) |
| Model settings | Component, Deployment, Trust | `src/lib/settings/model-settings.ts` (`sanitizeSettings`, `validateSettingChanges`, `publicSettings`, `effectiveEnv`, `applySettingsToEnv`, `refreshProcessSettings`), `src/app/api/settings/models/route.ts`, `src/app/settings/**`, `src/instrumentation.ts`, the worker's per-job refresh in `src/workers/research-worker.ts`; store: gitignored `.env.settings.local` ([system](system.md#model-settings), [security](security.md#secrets)) |
| Stock rating (Pragma methods) | Activity, Class | `src/lib/research/rating/**` (`grade.ts`: `GRADE_BANDS`, `adjustedDeviation`, `compositeDeviation`; `confidence.ts`; `build.ts`: `buildStockRating`; `trend.ts:trendRules` serves the Quant page only), `handlers/decision-synthesis.ts:saveStockRating`, `checklist/measures.ts` (`trend_score_pct`, `valuation_deviation_pct`), `src/components/report/stock-rating.tsx` ([system](system.md#stock-rating)) |
| Valuation engine | Activity | `handlers/asset-valuation.ts`, `valuation/engine.ts`, `valuation/v2.ts`, `valuation/bank.ts`, `valuation/cost-of-capital.ts`, `handlers/operating-scenarios.ts`, `scripts/valuation-whatif.ts` |
| Theme research | Component, Activity, Trust | `themes/index.ts` (`ThemeRequest`, `countAgreement`, `validateTickers`, `excludeCandidates`, `scorecardRow`, `rankCandidates`, `parseSicCompanies`, `ownershipOptions`), `themes/pipeline.ts` (`runThemeResearch`, the three contracts, `edgarFetch` from `monitoring/monitor-check.ts`, `runResearchAgent` with a per-theme budget), `src/lib/api/themes.ts`, `src/app/api/themes/**`, `src/app/themes/**`, `src/db/schema/themes.ts`, mock provider `theme_framing`/`theme_candidates`/`theme_sic` |
| Quick brief (written first look on the Quant page) | Component, Activity, Trust | `src/lib/research/quick-brief/` (`filings.ts:loadBriefFilings`, `pipeline.ts:runQuickBrief`, `contracts.ts`, `checks.ts`), `src/lib/api/quick-brief.ts`, `/api/quick-brief/[ticker]`, table `quick_briefs` ([system](system.md#written-brief)) |
| Investment checklist | Component, Class, Trust | `checklist/index.ts` (`Checklist`, `ChecklistItem`, `evaluateMeasureItem`, `scoreChecklist`, `judgementErrors`, `evaluateChecklist`, `DEFAULT_CHECKLIST`), `checklist/measures.ts` (`MEASURES`, `measureValue`), `src/lib/api/checklists.ts` (`listChecklists`, `evaluateForAsset`, the `checklist_judgement` call), `src/app/api/checklists/**`, `src/app/api/assets/[id]/checklist-evaluations/route.ts`, `src/components/notebook/checklist-panel.tsx`, `src/db/schema/checklists.ts`, mock provider `checklist_judgement` |
| Filings library and filing notes | Component, Trust | `filings/library.ts` (`FILING_FORMS`, `filingForm`, `recentFilings`, `compressFiling`, `sectionText`, `filingText`), `src/lib/api/filings.ts` (`listFilings`, `requireFilingOfAsset`, `filingOutline`, `filingSection`, `filingDownload`), `src/app/api/assets/[id]/filings/**`, `src/components/notebook/filings-panel.tsx`, `notebook/contracts.ts:filingAnnotationCreate`, `notebook/readings.ts` (`isFilingNote`, `reportNotes`, `filingNotes`) |
| Valuation workbench, chat scenario proposals, highlight to ask | Component, Class, Trust | `valuation/whatif.ts` (`computeWhatIf`, `workbenchInputs`, `whatIfAvailability`, `scenarioSummary`, `scenarioProposalErrors`), `valuation/whatif-data.ts` (reads the report's pinned versions via `reporting/report-pins.ts`: `loadReportPins`, `chooseArtifactVersions`), `valuation/workbench-draft.ts`, `src/lib/api/workbench.ts`, `src/app/api/research-runs/[id]/workbench/**`, `src/app/api/research-runs/[id]/chat/route.ts`, `src/components/workbench/**`, `src/components/research-chat.tsx` (`research-chat:ask`), `src/components/notebook/notebook-drawer.tsx`, `src/db/schema/workbench.ts` |
| Financials view: metric catalogue, statement charts, My charts | Component, Class | `src/components/financial-statements.tsx`, `src/components/financials/**`, `reporting/metric-catalogue.ts`, `reporting/chart-series.ts`, `reporting/saved-charts.ts`, `src/app/api/saved-charts/**` |
| Postgres | Component, Deployment, Class | `src/db/schema/**`, `src/db/schemas.ts`, `drizzle/`, `docker-compose.yml`; connections: `src/db/pipeline-sql.ts` (`pipelineSql`, `pipelineDb`, shared by pipeline, queue, worker and API code), `src/db/index.ts` (`db`, `sqlClient`), and the runner's run-lock client |
| `./storage` | Component, Deployment, Trust | `storage/` (gitignored); opt-in cleanup `scripts/storage-gc.ts`, `src/lib/maintenance/storage-gc.ts`; opt-in gzip compaction `scripts/storage-compact.ts`, `src/lib/maintenance/storage-compact.ts`, read through `src/lib/storage/stored-file.ts` (`readStoredFile`, plain or `.gz`); `.next` cache clean-up `scripts/clean-next-cache.cjs` ([operations](operations.md#storage-compaction-and-cache-clean-up)) |
| Research store sync | Deployment, Trust | `scripts/research-store.ts`, `src/lib/maintenance/research-store.ts` (`exportStore`, `importStore`, `decideRow`, `decideTombstone`, `referencedParents`, `storeVisibilityError`, file guards `mirrorFiles` and `importFiles`), branch `research-store` checked out at `./research-store/` (gitignored) ([operations](operations.md#sync-research-between-machines)) |
| Child processes | Component, Deployment, Trust | `python/**`, `repair/sandbox.ts` |
| LLM and embedding providers | Component, Deployment, Sequence, Trust | `providers/*.ts`, `memory/embeddings.ts` |
| Search and data APIs | Component, Deployment, Trust | `sources/role-discovery.ts`, `sources/corpus.ts`, `market-data/providers/yahoo.ts`, `market-data/providers/stooq.ts` |
| Research across runs: lineage, change log, monitoring | [research-across-runs.svg](diagrams/research-across-runs.svg), Component, Class | `lineage/runs.ts` (`resolvePriorRunId`, `savePriorResearch`, `loadPriorResearch`, `saveVersionChangeLog`), `lineage/prior-research.ts`, `lineage/change-log.ts`, `run-context.ts:prepareResearchCall`, `handlers/ai-reviewer.ts`, `monitoring/monitor-check.ts`, `monitoring/monitor-score.ts`, `scripts/monitor-check.ts`, `src/app/api/assets/[id]/monitor/route.ts`, `src/app/api/research-runs/[id]/refresh/route.ts` ([system](system.md#research-across-runs), [operations](operations.md#monitoring-check)) |
| Research run workflow | Activity, State, Sequence | see the rows above |
| Development workflow | [dev-workflow.svg](diagrams/dev-workflow.svg) | [AGENTS.md](../AGENTS.md) |
| Docs sync (stale-doc check) | — (tooling, no runtime view) | `tools/docs_sync.py`, `tools/gen_stages.py`, `tools/gen_routes.py`, `docs/generators.json`, `docs/docs.lock`, `.githooks/pre-commit` ([AGENTS.md](../AGENTS.md#docs-sync)) |

## Unresolved boundaries

- Research-request and source-request loops are one activity node; the research-request path and its automatic re-run have their own frame in the sequence view. The source-request loop has no sequence view.

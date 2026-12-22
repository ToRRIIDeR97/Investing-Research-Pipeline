# #95 Security: store:sync publishes the research database to a public repository

## Problem
`npm run store:sync` exports every table except jobs and heartbeats, plus the mirrored `storage/` files, and pushes them to the `research-store` branch on `origin` (`scripts/research-store.ts:87`, `src/lib/maintenance/research-store.ts:220-251`). This repository is public, so `model_call_logs`, `agent_session_messages`, `research_tasks`, `research_artifacts`, `source_documents`, `document_chunks` and about 1,100 storage files are publicly readable.

`docs/security.md:23` says the repository must stay private. Nothing checks visibility before the push.

## Suggested fix
- Make the repository private, or move the store to a separate private repository.
- Delete the `research-store` branch from the public remote if the data is sensitive. Forks and caches may already hold copies.
- Have `store:sync` refuse to push unless `gh repo view --json visibility` reports `PRIVATE` (or the configured store remote is private).

Confidence: confirmed (`gh repo view` reports PUBLIC; `origin/research-store` exists).


Found during a code audit of `main` at 2565358.


# #97 runs without source_cutoff_at use a moving cutoff and never reuse framing calls

## Problem
`src/lib/research/run-context.ts:168` falls back to `new Date()` when `source_cutoff_at` is null, and the context is reloaded for every stage (`pipeline-runner.ts:152,202`). Runs created through `POST /api/assets/:id/research-runs` without a cutoff hit this (`route.ts:66` → `run-service.ts:40`).

## Scenario
- The framing packet carries `source_cutoff: ctx.cutoffAt.toISOString()` (`handlers/research-plan.ts:102`). `researchTaskKey` hashes the packet, so every retry or resume of `research_plan` gets a new key and makes a new paid call instead of reusing the finished task.
- The "point in time" drifts between stages that run days apart across the plan gate.

## Suggested fix
Persist `source_cutoff_at = NOW()` at run creation when none is given, so every stage sees the same value.

Confidence: confirmed.


Found during a code audit of `main` at 2565358.


# #98 store:sync can silently revert newer rows and resurrect deleted ones

## Problem
1. `scripts/research-store.ts:78-79` writes the sync base before the push at line 87. If the push fails or is skipped (`--no-push`, push race, network error), the base records values the remote never saw. On the next sync, `reset --hard origin/research-store` brings back the old value, and `src/lib/maintenance/research-store.ts:53` (`base === local` → `update`) overwrites the newer local row with no conflict logged. `docs/operations.md:94` tells the user to rerun sync after a push race, which is exactly this path.
2. Deletions are honoured only while the base still holds the row hash (`research-store.ts:46-49`). After the deleting machine exports again, the id drops out of its base, and another machine's old copy is re-inserted. Handlers that delete and re-insert rows (risks/catalysts in `decision-synthesis.ts:43,63`, `valuation_signals`, backtest rows, `source_role_coverage`, `saved_charts`) end up with duplicates. A child row pointing at a deleted parent can make every later import fail on a foreign key.
3. Import upserts use `ON CONFLICT (id)` only (`research-store.ts:424-425`), so partial unique indexes such as `research_artifacts_run_type_scope_current_unique` can abort the whole import when two machines accepted artifacts for the same run/type/scope.

## Suggested fix
Write the base only after a successful push. Keep tombstones for deleted ids instead of inferring deletes from the base. Handle partial-unique conflicts explicitly (supersede the older accepted row) instead of aborting.

Confidence: 1 and 2 confirmed; 3 plausible.


Found during a code audit of `main` at 2565358.


# #99 holding-company classification produces a conflicting archetype set and drops the profile

## Problem
`classificationArchetypes` returns `["operating_company_core", "holding_company"]` for SIC 6719 or industry text matching "holding company"/"conglomerate". `operating_company_core` forbids `sotp` (`src/lib/research/archetypes/registry.ts:80`) while `holding_company` requires it (`registry.ts:539-541`).

`archetype_composition` persists the set; its validator only checks it is non-empty (`handlers/archetype-composition.ts:43-47`). `loadRunContext` then sets `composedProfile = null` on the conflict (`run-context.ts:163`) for every later stage.

## Scenario
The plan gets no required metrics, process nodes, scenario drivers or source roles; `historical_record` gets empty `requiredMetricKeys`; valuation falls back to `["reverse_dcf"]`. `etf_fund` + core conflicts the same way on `dcf`. `holding_company` is also unreachable through the gate edits (`checkGateEdits` throws) and framing (`missing_base`).

## Suggested fix
Let the specific archetype override the core's method rules, or reject conflicting sets in the `archetype_composition` validator so the stage fails visibly.

Confidence: confirmed.


Found during a code audit of `main` at 2565358.


# #100 dilutionCovered is false for ADS issuers, nulling scenario returns

## Problem
`src/lib/research/handlers/decision-synthesis.ts:200,247-248` compares `shares_outstanding_millions * 1e6` with the reported ordinary diluted share count. The FCFF path writes listed (ADS) shares there: `shares = dilutedMillions / depositary_ratio` (`asset-valuation.ts:534`, written at `valuation/engine.ts:318`).

It is also false when no quarterly diluted-share fact exists, because `Number(undefined) > 0` fails.

## Scenario
An ADS with ratio 8 gives 1/8 of the reported count, so `dilutionCovered` is false and `decision/finalize.ts:109` sets bear, base, bull and weighted returns to null. The same happens for 20-F/IFRS filers without a quarterly `WeightedAverageNumberOfDilutedSharesOutstanding` fact.

## Suggested fix
Compare like with like: multiply listed shares by the depositary ratio (or compare ordinary shares directly). Decide explicitly what to do when the reported fact is missing.

Confidence: confirmed for ratio > 1.


Found during a code audit of `main` at 2565358.


# #101 backtests include the cutoff day's close (look-ahead)

## Problem
1. `loadFrameworkMarketDataset` (`src/lib/backtesting/framework-runner.ts:56,79-81`) calls `yahoo.getPriceHistory(symbol, start, end = marketDataCutoffAt)` directly and skips `normalizeDailyBars`, which drops bars not final by the cutoff (`price-history.ts:71-80`). Yahoo daily bars are stamped at the session open, so the cutoff day's bar (with its final close) is included. With cutoff = now, the provisional intraday price is used as a close.
2. The Python runner (`src/lib/backtesting/executor.ts:285`, `python/backtesting/run_backtest.py:106-134`) truncates the cutoff to a date and fetches up to `cutoff_date + 1 day`, so the cutoff day's close is visible.

## Suggested fix
Route the framework loader through the same `available_at` filtering as the rest of the system, and make the Python runner exclude the cutoff date unless the close was public before the cutoff instant.

Confidence: confirmed.


Found during a code audit of `main` at 2565358.


# #103 equity-methods valuation path skips FX and depositary conversion

## Problem
The bank/financials path in `src/lib/research/handlers/asset-valuation.ts:435-486` never runs `currencyConversion`. It passes `currency: primary.base.currency` to `assembleValuation` (line 479), which writes that value into both `currency` and `market_price_currency`, defeating the currency-mismatch check in `validation.ts:31`.

The same path does not check that the model's cost of equity exceeds the risk-free rate, and has no upper bound on terminal `multiple`, `metric_value` or `diluted_shares` (`asset-valuation.ts:72-95, 476-477`).

## Scenario
A foreign bank with INR or BRL financial inputs is compared with a USD per-ADS price. Target return, IRR and decision returns are off by the FX rate times the ADS ratio, and no check catches it. A model writing `diluted_shares` as a raw count instead of millions shrinks per-share values by 1e6 without being rejected.

## Suggested fix
Apply the same conversion as the FCFF path, keep `currency` and `market_price_currency` separate, and add the cost-of-equity and bounds checks.

Confidence: confirmed.


Found during a code audit of `main` at 2565358.


# #104 segment operating income is not FX-converted

## Problem
`src/lib/research/handlers/asset-valuation.ts:600` passes segment operating income to `src/lib/research/valuation/v2.ts:511-551` without the `* fx` conversion applied to the consolidated statements.

## Scenario
For a converted issuer (CNY → USD), segment sums in RMB are reconciled against USD consolidated income, so `segments_reconciled` is always false and segment per-share values are in the wrong currency.

## Suggested fix
Convert segment values with the same FX rate before reconciliation.

Confidence: confirmed.


Found during a code audit of `main` at 2565358.


# #105 historical_diagnosis has no data for IFRS (20-F/6-K) filers

## Problem
`src/lib/research/handlers/historical-diagnosis.ts:224-239` reads only `metric_observations`. That table gets companyfacts rows from `sec-companyfacts.ts:152`, which reads only `facts["us-gaap"]`, and normalizer rows limited to metrics the filings don't cover (`historical-record.ts:34,173`). Filed-statement observations from 20-F and 6-K are never written there.

Diagnosis also hardcodes `reporting_basis: "gaap"` and defaults currency to USD (lines 259, 263), so mixed-currency rows of one metric can land in one series. Rows without `period_start` are labelled quarterly (`history/fiscal-calendar.ts:52`), so an annual total can enter the quarterly series as Q4, and there is no per-period dedupe (lines 237, 250).

## Scenario
An IFRS filer passes `historical_record`'s 12-quarter gate, but diagnosis has no revenue or operating-income quarters, and `operating_model` gets no `historical_diagnoses`.

## Suggested fix
Feed diagnosis from the same filed-statement source `historical_record` uses, filter by currency and basis, and dedupe by fiscal period.

Confidence: confirmed by tracing (period/dedupe part plausible).


Found during a code audit of `main` at 2565358.


# #106 monitor:check ignores 20-F, 6-K and 40-F filings

## Problem
`src/lib/monitoring/monitor-check.ts:19,83` sets `FORMS = {"10-Q", "10-K"}`.

## Scenario
Foreign private issuers never show new filings, so `monitor:check` reports them current after new results are out. Only the schedule triggers a refresh.

## Suggested fix
Add `20-F`, `6-K` and `40-F` (and amendments) to the watched forms.

Confidence: confirmed.


Found during a code audit of `main` at 2565358.


# #107 depositary ratio is written once per asset and never corrected

## Problem
`writeDepositaryRatio` (`src/lib/research/handlers/historical-record.ts:91-106,171`) writes the asset-global `instruments.depositary_ratio` from one run's point-in-time filings and never overwrites an existing value. `asset-valuation.ts:506` reads whichever non-null value it finds.

Its fallback currency lookup reads `market_price_history`, which this stage only writes later (line 262), so an asset's first run always assumes USD.

## Scenario
A run with an old cutoff sets a pre-change ratio (BABA was 1:1 before 2019, 1:8 after). Every later valuation uses the stale ratio, and a mis-extracted ratio can't self-correct.

## Suggested fix
Store the ratio per run or with an effective date, and let newer filings update it.

Confidence: plausible.


Found during a code audit of `main` at 2565358.


# #108 skip_and_continue stages still fail the run

## Problem
When a `skip_and_continue` stage runs out of retries it is marked `failed` (`src/lib/workflow/orchestrator.ts:361-372`, `team-plan.ts:60-61`). `readyStages` only accepts `completed`/`skipped` dependencies (`orchestrator.ts:724-730`), so dependents are blocked, and `human_review` refuses to start while any stage is failed (`orchestrator.ts:760-773`).

The budget-exceeded skip writes `failure_reason = "Budget exceeded…"`, which doesn't start with "Failed after", so the `requiredFailure` check (`orchestrator.ts:235-243, 695-697`) fails the run immediately.

## Scenario
`company_genesis` fails validation 3 times. The sibling `historical_diagnosis` branch keeps running and spending, then nothing is ready and the run ends `needs_more_work`. The `failureState` table in `docs/architecture.md` describes behaviour that doesn't exist.

## Suggested fix
Mark exhausted `skip_and_continue` stages `skipped` (with the failure reason kept), or let `readyStages` treat them as satisfied.

Confidence: confirmed.


Found during a code audit of `main` at 2565358.


# #109 backtest_only runs skip both human gates and can never complete

## Problem
`skipForRunTypes: ["backtest_only"]` is set on `research_plan`, `ai_reviewer`, `human_review`, `export` and `refresh_schedule` (`src/lib/workflow/stages.ts:87,359,375,391,407`). `backtest_only` can be created (`src/lib/api/validation.ts:34`).

## Scenario
These runs execute indicator, strategy and backtest stages, including codegen model calls, with no plan gate and no human review. `completeRun` (`orchestrator.ts:1038-1041`) then requires a completed export and refresh, a thesis and evidence claims, so every `backtest_only` run ends `needs_more_work`. This contradicts AGENTS.md ("keep both human gates explicit") and `docs/architecture.md:43`.

## Suggested fix
Either remove `backtest_only` from the accepted run types, or keep the gates and give it its own completion criteria.

Confidence: confirmed.


Found during a code audit of `main` at 2565358.


# #110 analysis-module coverage passes on any single-token substring

## Problem
`src/lib/workflow/quality-gates.ts:577-582` marks a required module covered if any one token of its key appears anywhere in evidence or metric text.

## Scenario
`net_debt` is satisfied by "internet" or "net income"; `unit_economics` by "unit". The required-module gate almost never fires.

## Suggested fix
Match the full module key (or require all tokens as whole words), or better, have stages tag the modules they cover explicitly.

Confidence: confirmed.


Found during a code audit of `main` at 2565358.


# #111 quality gate status ignores requiredForCompletion and severity

## Problem
`src/lib/workflow/quality-gates.ts:315-321` sets `status = needs_more_work` if `missingCoverage.length > 0`, so non-required and low-severity gaps block completion. `blockingMissingCoverage` only feeds `hasFailures`, so it has no effect.

## Scenario
A `quick_scan` without investor-relations or peer sources gets gaps flagged `requiredForCompletion: false`. Stage validators pass, the human approves, export runs, then `completeRun` (`orchestrator.ts:1044-1056`) marks the run `needs_more_work`.

## Suggested fix
Use `blockingMissingCoverage` for the status and report the rest as warnings.

Confidence: confirmed in code (intent ambiguous).


Found during a code audit of `main` at 2565358.


# #112 AI-review verdict check fails open

## Problem
`src/lib/workflow/quality-gates.ts:694, 713-723, 826-831` reads the verdict as `pass_fail || passFail || status || review_verdict` and blocks only on `needs_more_work`/`fail`/`failed`.

## Scenario
A stray `status: "ok"` masks `review_verdict: "fail"`. Unexpected values such as `"FAIL "` or a non-JSON string (wrapped as `{status: output}`) pass `review_outcome_validation` and completion.

## Suggested fix
Read one canonical field, normalise it, and treat anything other than an explicit pass as a failure.

Confidence: plausible.


Found during a code audit of `main` at 2565358.


# #113 one web-search failure fails source_discovery

## Problem
`searchWeb` is awaited with no try/catch in `src/lib/research/sources/role-discovery.ts:241`, and `searchWeb` itself (`:331-351`) doesn't catch. A `safeFetch` error (DNS, reset, 15 s timeout), a `JSON.parse` error or a `readCapped` overflow rejects `discoverRoleSources`, then the `Promise.all` in `storeSourceCorpus` (`corpus.ts:1757`).

## Scenario
One DuckDuckGo timeout fails `source_discovery` before any SEC filing is stored, and each retry downloads every SEC filing again.

## Suggested fix
Catch per query, record the failure as a coverage gap, and continue.

Confidence: confirmed.


Found during a code audit of `main` at 2565358.


# #114 source_documents dedupe keeps the first ticker's role and asset

## Problem
`ON CONFLICT (file_hash) DO UPDATE SET retrieved_at` (`src/lib/research/sources/corpus.ts:1640-1643`) returns the first-stored row with its `asset_id`, `url`, `title` and `metadata_json`. Coverage and evidence exclusion read the role from `source_documents.metadata_json` (`role-coverage.ts:83-89`, `evidence-extraction.ts:204`), not from `research_run_sources.discovery_metadata_json`.

## Scenario
A page stored for ticker A as `industry_primary` and later fetched for ticker B as `peer_company_primary` counts as `industry_primary` in B's coverage, so B's requested role stays a gap. `asset_id` stays A, so asset-scoped queries (`storedIrSeedUrls`, `corpus.ts:689`) miss it. GOOG/GOOGL share a CIK and collide on every filing.

## Suggested fix
Read role and asset from the per-run link (`research_run_sources`) rather than the shared document row.

Confidence: confirmed.


Found during a code audit of `main` at 2565358.


# #115 export stage overwrites user-exported memo records

## Problem
`src/lib/research/handlers/export.ts:272-276` runs `UPDATE exports SET storage_path = … WHERE research_run_id = … AND export_type = 'markdown_memo'`, which also rewrites rows inserted by the user export API (`src/lib/export/memo-generator.ts:216-222`, same `export_type`).

## Scenario
A user exports a memo, then the export stage runs or retries. The user's export record now points at the pipeline's report file with a different hash, and the memo file is orphaned.

## Suggested fix
Scope the update to rows with `generated_by = 'system-research-os'` (or give the pipeline report its own export type).

Confidence: confirmed.


Found during a code audit of `main` at 2565358.


# #116 worker spins forever when no candidate model survives filtering

## Problem
In `src/lib/agent-harness/runner.ts:123-132`, `while (attempts.length < maxAttempts) { for (const model of models) … }` never ends when `models` is empty. `normalizeModelEnvValue` (`registry.ts:183-185`) returns `""` for values such as `opencode-go/` or `"''"`.

## Scenario
`RESEARCH_ALL_AGENTS_MODEL=opencode-go/` (which also disables fallbacks), or a stage model with `fallbackModel: null` and a bad primary, blocks the event loop. Heartbeats stop and the job lock is held.

## Suggested fix
Throw a configuration error when `models` is empty.

Confidence: confirmed (needs a bad config).


Found during a code audit of `main` at 2565358.


# #117 output parser parses only the first ``` fence anywhere in the text

## Problem
`src/lib/agent-harness/output-parser.ts:46-47` matches the first ``` pair anywhere, including inside JSON string values, and parses only that fragment.

## Scenario
An unfenced, valid answer whose string contains a fenced block (markdown report text, backtest code) is reduced to the fence body, fails with "No valid JSON object found", and triggers a paid repair pass and retry.

## Suggested fix
Try parsing the whole text first; only fall back to a fence that starts the response (or wraps the whole output).

Confidence: confirmed logic; frequency plausible.


Found during a code audit of `main` at 2565358.


# #118 Perf: paid retries repeat identical or oversized requests

## Problem
1. `output_exhausted` escalation (`src/lib/agent-harness/runner.ts:472-473, 692-693`) still retries once the limit has reached the model cap. On Opus attempts go 32768 → 65536 → 128000 → 128000; the last one is identical and costs up to about 128k output tokens.
2. When no JSON is found and repair fails, the attempt is `malformed_stream`, which is retryable (`runner.ts:172-173, 551, 640`). A model that keeps answering in prose costs up to `maxAttempts` × (generation + repair) = 8 paid calls.
3. With `input.outputFormat` set, the repair prompt includes the whole task prompt and the untruncated previous output, up to 1 MB (`runner.ts:575, 580`); the other branch truncates to 12,000 characters.
4. The escalated limit is only clamped for `claude-*` models (`runner.ts:26-30`); others can be sent up to 131072, and a provider "max_tokens too large" 400 is classified as non-retryable `context_limit` (`anthropic-compatible.ts:116,149`).

## Suggested fix
Stop escalating once the cap is reached, make a failed repair non-retryable (or retry once), truncate previous output in every repair prompt, and clamp per-model output caps.

Confidence: 1-3 confirmed; 4 plausible.


Found during a code audit of `main` at 2565358.


# #119 Sortino ratio is computed incorrectly and inflates strategy scores

## Problem
`src/lib/backtesting/framework.ts:550-553` uses the standard deviation of negative returns around their own mean. Sortino uses downside deviation: the root mean square of `min(r, 0)` over all observations. `finalScore` uses `Math.max(sharpe, sortino)` (line 351).

## Scenario
When losing days are similar in size, downside volatility tends to 0 and Sortino becomes 0; otherwise it is usually inflated, which lifts rankings and Robust/Promising labels.

Related metric issues in the same file:
- `status` "Rejected" uses `full.max_drawdown` and `full.number_of_trades`, which include out-of-sample data (line 357), contradicting the stated selection rule (line 383).
- `drawdownSeries` starts its high at `equity[0]` instead of 1.0, so a day-1 loss is missed (677-683); the OOS slice counts a position open at the split as a trade (556).

## Suggested fix
Compute downside deviation correctly, base the Rejected label on in-sample data, and start drawdown from initial capital.

Confidence: confirmed.


Found during a code audit of `main` at 2565358.


# #120 split adjustment can be applied twice to bars fetched early on the ex-date

## Problem
`closeOnSplitBasis` (`src/lib/market-data/price-history.ts:83-88`) assumes every split with `ex_day <= retrieved_day` (UTC date of `retrieved_at`, line 390) was already applied by Yahoo.

`loadSplits` (line 322) keys `ex_day` by UTC date while bars use the exchange-local date, so non-US listings can get `ex_day` one day early.

## Scenario
Bars fetched on the ex-date between 00:00Z and the US open are likely still on the pre-split basis and are multiplied again. A 4:1 split makes earlier closes, period-end prices and market caps 4x too high, and `onConflictDoNothing` means they're never replaced.

## Suggested fix
Record whether the fetched series was already split-adjusted (compare against a known bar), and key split days in exchange-local time.

Confidence: plausible.


Found during a code audit of `main` at 2565358.


# #121 valuation sets allow r − g near zero and negative scenario weights

## Problem
- `validateValuationSets` (`src/lib/research/valuation/v2.ts:160-165, 624-625`) requires r > risk-free and g < r, but no minimum spread. With risk-free 0.042, r = 0.0425 and g = 0.042 pass, and the terminal value is divided by 0.0005 (about 100x too high). Only the `value_to_price` sanity flag fires.
- Scenario probabilities are checked only for sum ≈ 1 (`valuation/engine.ts:288-291`, `decision/finalize.ts:111`); weights of −0.1/0.6/0.5 give a weighted target outside the bear–bull range.

## Suggested fix
Require a minimum r − g spread (for example 1 percentage point) and non-negative weights.

Confidence: confirmed.


Found during a code audit of `main` at 2565358.


# #122 staged outputs skip the provenance validator; reject has no state guard

## Problem
- `stageOutput` (`src/lib/agents/staging.ts:96-103`) sets `validation_status='valid'` from the zod parse alone. `validateStagedOutput`, which requires a source location or `no_source_reason` for non-assumption claims, is never called. Unknown `output_schema_key`s also pass and fail later at accept with a generic 500.
- `rejectStagedOutput` (`staging.ts:369-383`) updates the row whatever its status; a missing id also returns 200.

## Scenario
POST `stage-output` with an unsourced `evidence_claim` "fact", then accept: it lands in `evidence_claims`. Rejecting an already accepted row flips it to `rejected` while the promoted row stays.

## Suggested fix
Call `validateStagedOutput` in `stageOutput`, reject unknown schema keys with 400, and only allow reject on unaccepted rows (404 for missing).

Confidence: confirmed.


Found during a code audit of `main` at 2565358.


# #124 deduplicated upload isn't linked to the second run

## Problem
In `src/app/api/research-runs/[id]/sources/ingest/route.ts:61-70, 126-136`, a hash hit only sets `research_run_id` when it is null and never inserts `research_run_sources`.

## Scenario
Uploading a PDF to run B that run A already holds returns 201 with A's document, but it never appears in B's sources or evidence. The unused `upload.ts` `ingestSourceFile` does insert the link.

## Suggested fix
Insert a `research_run_sources` row on dedupe hits.

Confidence: confirmed.


Found during a code audit of `main` at 2565358.


# #125 binary uploads are parsed as UTF-8 and left half-written

## Problem
When Docling is missing, times out or overflows, `basicTextExtraction` (`src/lib/ingestion/parser.ts:145-148`) reads PDF/xlsx/docx as UTF-8. NUL bytes are rejected by Postgres text. The `document_parses` row is already committed as `completed`, with chunks inserted one by one outside a transaction (`parser.ts:47-84`; caller `ingest/route.ts:169-177`).

## Scenario
A binary upload returns 500 and leaves a partial parse. Re-uploading finds `existingParse` and skips parsing, so the document stays broken. When the insert doesn't fail, binary garbage is stored as evidence chunks.

## Suggested fix
Refuse binary types in the fallback, write the parse and chunks in one transaction, and mark the parse completed only at the end.

Confidence: confirmed.


Found during a code audit of `main` at 2565358.


# #130 Perf: UI polling downloads unbounded data

## Problem
- The run page (`src/app/assets/[id]/run/page.tsx:410, 572-579`) polls every 5 s; `model-calls/route.ts:15-19` and `agent-traces/route.ts:14-18` return every full row, including `raw_response_excerpt` and tool JSON, with no limit.
- The view page (`src/app/assets/[id]/view/page.tsx:152-155`) reloads assets, runs, run detail and `/report` every 60 s, even for completed runs. `/report` (`read-model.ts:106-129`) runs `SELECT *` on 14 tables. The new object identity also re-runs `ResearchReport` effects.
- Without `?run=`, each poll picks `sortedRuns[0]` (`view/page.tsx:167`), so a newer run started elsewhere replaces the one being read, resetting report and chat state.

## Suggested fix
Paginate or send only new rows since a cursor, stop polling for terminal runs, and pin the displayed run id once chosen.

Confidence: confirmed.


Found during a code audit of `main` at 2565358.


# #132 Perf: SEC company facts are stored per run as thousands of chunk inserts

## Problem
- The `primary_source_context` document is `JSON.stringify(secContext, null, 2)` including the full `companyFacts` blob (`sources/corpus.ts:866, 1776`), stored and inserted as 9,000-character chunks, one INSERT each (`corpus.ts:1679-1693`). SEC updates companyfacts often, so a new 10-30 MB copy is stored almost every run and pushed by `store:sync`. `ingestion/parser.ts:65-103` uses the same per-chunk insert.
- `fetchSecFilingPayloads` (`corpus.ts:1007-1088`) holds every filing body (up to 64 MB each) in memory before storing any.
- `loadSubmissionFilings` (`corpus.ts:715, 728, 851`) uses global `fetch` with no timeout or body cap.

## Suggested fix
Store companyfacts once per CIK/version (or exclude it from chunking), batch chunk inserts, stream filings to storage one at a time, and use `fetchCapped` for submissions.

Confidence: confirmed (memory part plausible).


Found during a code audit of `main` at 2565358.


# #133 Perf: price histories are re-downloaded on every sync

## Problem
- The window counts as covered only if the first stored bar is within 7 days of `end - 6y` (`src/lib/market-data/service.ts:199-202`, `price-history.ts:287-288`). Assets listed less than 6 years ago (SOFI) or with gaps over 7 days re-download the full history every run.
- Bars with no Stooq close stay `unverified` forever, so Stooq is re-requested from the oldest such bar every run (`price-history.ts:327-331, 351-354, 363-370`).

## Suggested fix
Treat the listing date (first available bar) as the start of coverage, and mark missing Stooq bars as checked.

Confidence: confirmed.


Found during a code audit of `main` at 2565358.


# #134 Perf: evaluateResearchQuality reloads ~17 tables per validation rule

## Problem
`src/lib/workflow/quality-gates.ts:343-420` does `SELECT *` on about 17 tables, including every artifact's `content_json`. It is called by each validation rule (`validateSourceDepth`, `validateValuationDepth`, `validateReviewOutcome`, `validateHumanReviewOutcome`), on every retry, and in `completeRun`. `handlers/ai-reviewer.ts:42-62` similarly loads every validated artifact even when it only needs to know whether `research_plan` exists.

## Suggested fix
Load quality data once per stage validation and select only the needed columns.

Confidence: confirmed.


Found during a code audit of `main` at 2565358.


# #135 Smaller findings from the code audit

Lower-priority items found in the same audit of `main` at 2565358. Each can be split out if worked on.

**Market data and signals**
- `signal-generator.ts:84-90,115-121`: a negative P/E is labelled "cheap"; NaN falls into "expensive"; FCF-yield thresholds assume percent while `reporting/facts.ts:109` computes a fraction; `observations.find` has no ORDER BY.
- `generate-signals/route.ts:40`: not idempotent, each POST inserts duplicate `valuation_signals`.
- `framework.ts:466,474`: `adjusted_close ?? close` can mix adjusted and unadjusted closes in one series.
- `market-data/service.ts:242-262`, `yahoo.ts:73,82`: unused quote helpers filter on `trading_date` instead of `available_at` (latent look-ahead).

**Valuation**
- `v2.ts:314-321`: reverse solve drops ΔNWC and uses a constant D&A ratio, biasing implied margin/growth.
- `financial-inputs.ts:39-40`: `LongTermDebt` fallback includes current maturities, which are subtracted again via `current_debt`.
- `engine.ts:145-150`: bridge items have no age limit.
- `v2.ts:308-313`: first TTM flow discounted without removing the year-to-date part.
- `scripts/valuation-whatif.ts:69-70`: hardcodes `fx: 1`.
- `asset-valuation.ts:184,197`: `cheapness_score || null` stores 0 as null.

**Exports and UI**
- `research-package-generator.ts:1676-1680`: backtest CSV rows are copied verbatim (formula injection); CSVs from several backtests repeat headers mid-file (1623-1646); slugged file names can collide and lose extensions (1632).
- `run/page.tsx:827`: `source.url` rendered without `safeUrl`.
- `view/page.tsx:702-711`: reads `source.uri`, but the column is `url`.
- `financial-statements.tsx:162`: `safeUrl(a || b || c || d)` doesn't try later fallbacks.

**API**
- `review/queue/route.ts:35`: a run appears once per review decision.
- `search/route.ts:30,83`: bad `limit`/`confidence_min` gives 500.
- `tasks/route.ts:34-75`: `stage_id` not checked against the run.
- `thesis/[id]`, `review`, `approve-plan`: reviewer names taken from the body.

**Other**
- `drizzle/meta/`: snapshots stop at 0005, so `db:generate` would re-emit 0006-0016.
- `workflow/task-queue.ts:114-142`: `claimNextTask` lock is released before the update (unused today).
- `pipeline-runner.ts:252-255`: an unlock error in `finally` masks the result and skips `sql.end()`.
- `historical-diagnosis.ts:213-222`: `createV3Task` outside `try` leaks the pool; `backtest-execution.ts:62-68` never un-skips `backtest_review`.
- `historical-record.ts:248`: confidence 0 becomes 1; `finalize.ts:127` hardcodes `$`.
- `role-discovery.ts:624`: double `decodeURIComponent`.
- `anthropic-compatible.ts:129-133`: an `output_config` 400 disables structured output for the schema until restart.

Found during a code audit of `main` at 2565358.



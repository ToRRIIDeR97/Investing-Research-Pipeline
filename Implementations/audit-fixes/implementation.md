# Audit fixes: port the October audit onto current main

Status: implemented and reviewed on `audit-fixes` (2026-12-22); not pushed. The SoFi run is waiting at the plan gate. Base: `main` at `bdd8cb9`.

## Problem

The October code audit (issues #95-#135) is mostly still present in `main`. PR #136 fixed it on a base that is now 341
commits old and conflicts in about 45 files. Its fixes are ported here, by file area, onto current code. Three commits on
`fix/live-run-bugs` that never had a PR are ported too.

Example: Sortino divides by the spread of the losing days around their own mean, so two equal losses give a downside of 0
and a Sortino of 0. After: downside deviation is `sqrt(sum(min(r,0)^2) / n)` over every observation.

![Current and proposed behaviour in the four affected areas](diagrams/audit-fixes.svg)

## Scope

Five lanes with separate files. `issues.md` has each issue in full; its line numbers are from the audit's older commit.

| Lane | Issues | Files |
| --- | --- | --- |
| numbers | #100 #101 #103 #104 #119 #120 #121 #133, #135 (market data, signals, valuation, `finalize.ts` currency) | `python/backtesting`, `src/lib/backtesting`, `src/lib/market-data`, `src/lib/valuation`, `generate-signals` route, `src/lib/research/{decision,valuation}`, `handlers/{asset-valuation,decision-synthesis}.ts`, `scripts/valuation-whatif.ts` |
| workflow | #108 #109 #110 #111 #112 #116 #117 #118 #134, #135 (`claimNextTask`, `anthropic-compatible`, runner unlock), `fix/live-run-bugs` | `src/lib/workflow`, `handlers/ai-reviewer.ts`, `src/lib/agent-harness`, `src/lib/api/validation.ts`, `pipeline-runner.ts`, plus the files in `live-run-bugs.patch` |
| context | #97 #99 #105 #106 #107, #135 (`historical-diagnosis`, `backtest-execution`, `historical-record` confidence) | `archetypes`, `monitoring`, `run-context.ts`, `run-service.ts`, `handlers/{archetype-composition,backtest-execution,historical-diagnosis,historical-record,research-plan,refresh-schedule}.ts` |
| sources | #95 #98 #113 #114 #124 #125 #132, #135 (double decode) | `src/lib/ingestion`, `sources/ingest` route, `src/lib/research/sources`, `handlers/evidence-extraction.ts`, `scripts/research-store.ts`, `src/lib/maintenance` |
| api | #115 #122 #130, #135 (exports, UI, API) | routes `agent-traces`, `model-calls`, `approve-plan`, `review`, `stage-output`, `review/queue`, `search`, `staging`; `src/app/assets`, `financial-statements.tsx`, `agents/staging.ts`, `src/lib/export`, `handlers/export.ts`, `reporting/data-views.ts` |

Already fixed in `main`, not in scope: #8, #96, #102, #123, #126, #127, #128, #129, #131. Not in scope: #34 (design work),
major dependency upgrades, making the repository private.

## Invariants

- Current `main` wins over the reference patch where they disagree. The patch is a source of ideas, not a diff to force.
- The AI review verdict is **advisory** (a later decision than #112). A failing verdict is a warning and never blocks a run.
  A missing or unrecognised verdict is still an error.
- Both human gates stay. `stock_rating` stays code-built. Deleted routes (`tasks`, `thesis/[id]`) stay deleted.
- Database access uses `pipelineSql()` / `pipelineDb()`; jsonb text uses `jsonbText(value)` + `::text::jsonb`.
- Every point-in-time read respects the run's cutoff. No new dependency. No schema change (use existing jsonb columns).
- Stored `backtest_only` runs must still load; only creating new ones is refused.

## Acceptance criteria

The visible tests are in `tests/` (already changed on this branch); names carry the issue number.

- **AC-1 Numbers.** #100: dilution coverage compares ordinary shares through the depositary ratio. #101: neither backtest
  runner sees a close that was not public at the cutoff. #103: bank/financials schedules convert FX and ADS ratio, keep the two
  currencies separate, and reject a cost of equity at or below risk-free and out-of-unit inputs. #104: segments convert at the
  statements' FX rate. #119: Sortino, first-day drawdown, carried-in positions, in-sample Rejected label. #120: a split is applied
  once. #121: r - g at least 1pt, no negative weights. #133: no needless refetch, but real gaps are refetched.
- **AC-2 Workflow.** #108: an exhausted or over-budget `skip_and_continue` stage is `skipped` with its reason, and dependents
  run. #109: new `backtest_only` runs get 400. #110: whole-word module coverage. #111: only errors and required high/critical gaps
  block. #112: one canonical verdict reader. #134: quality data is loaded once per stage validation.
- **AC-3 Harness.** #116: no usable model is a configuration error, never a loop. #117: fences inside JSON strings are not the
  answer. #118: no identical or unbounded paid retry. Live-run fixes behave as `tests/live-run-bugs*.test.ts` say.
- **AC-4 Context.** #97: a run's cutoff is fixed at creation. #99: holding companies and funds compose. #105: diagnosis covers
  IFRS filers with one currency, basis and value per quarter. #106: 20-F, 40-F and results 6-Ks count. #107: a newer filing corrects
  the ADS ratio, and a run values with the ratio from its own filings.
- **AC-5 Sources and store.** #95: `store:sync` refuses to push unless the push remote is confirmed private. #98: the base is
  written only after a successful push; deletions use tombstones; accepted-row clashes settle. #113: one failed search is a recorded
  gap. #114: role and asset come from the run's own link. #124, #125, #132 as the issues say.
- **AC-6 API and UI.** #115: user memos are never rewritten. #122: provenance at staging, 400 for unknown keys, 409/404 on reject.
  #130: bounded lists, terminal runs stop polling, the shown run is pinned. #135: CSV, file names, `safeUrl`, one queue row per run,
  400 for bad query values.
- **AC-7 Repository.** lint, `tsc`, `test:unit`, `build`, docs sync, `test:db` and `test:sofi-v3` show no new failure against `main`.

## Sequence

1. Lanes run in parallel, each in its own worktree, implemented by Codetonomy (`opencode-go/deepseek-v4.1-flash`, which is
   DeepSeek V4.1 Flash 1214) at max reasoning.
2. The reviewer runs held-back tests, reads each diff, and returns defects to the same lane.
3. Lanes merge into `audit-fixes`; docs are updated and stamped there once.
4. AC-7 checks, then a paid SoFi run on DeepSeek.

## Verification

- A lane: `npx tsx --test tests/<file>.test.ts`, `npx tsc --noEmit`, `npx eslint <changed files>`.
- Held-back tests: `npx tsx --test Implementations/audit-fixes/verification/*.test.ts`.
- Database suites: `npm run test:db` on a separate test database.

## Completion evidence

Checked on the merged branch on 2026-12-22:

- lint 0 errors (97 warnings), `tsc` clean, build passes, docs in sync.
- `test:unit`: 1,006 passed, 0 failed, 71 skipped. Held-back tests: 15 of 15.
- Database suites, `sofi-research-e2e` included, in four separate databases: 282 passed, 1 failed, 4 skipped. The failure is
  `storage-gc.test.ts` ("cleanup plans without changing anything"), which fails the same way on unmodified `main` on Windows.
- Found in review: the research store refused to run because `company_profiles`, `quant_snapshots` and `watchlist_items` have no
  `id` column. They are now machine-local, so the watchlist isn't synced.

Not verified: `store:sync` against a real remote (the repository is public, so it now refuses), and the SoFi run past the plan gate.

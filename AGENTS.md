---
covers:
  - package.json
  - eslint.config.mjs
  - tsconfig.json
  - scripts/test-db.cjs
  - tools/docs_sync.py
  - docs/generators.json
  - docs/diagrams/_source/make_diagrams.py
---

# Repository guide

- Pragma Research is a Next.js app backed by PostgreSQL. The database owns run, stage, artifact and job state. A separate worker runs queued research jobs (pipeline version 3, 24 stages, scheduled from a dependency graph).
- UI run creation lives in `src/lib/research/run-service.ts`. Durable jobs live in `src/lib/research/run-queue.ts`. Execution runs in `src/workers/research-worker.ts` and `src/lib/research/pipeline-runner.ts`.
- The XBRL warehouse (formerly the `XBRL-Parser` repo) lives in `services/xbrl/`: a Python 3.12 service (Arelle, PostgreSQL, ClickHouse, MinIO) with its own compose project, guide (`services/xbrl/AGENTS.md`) and checks. With `XBRL_WAREHOUSE_URL` set (a loopback or private URL, e.g. `http://127.0.0.1:8080`), runs take companyfacts from it when it holds the issuer's newest periodic filing, else from SEC (`src/lib/research/history/xbrl-warehouse.ts`). The original Pragma repo is deprecated; its stock-rating methods live in `src/lib/research/rating/`.
- The Quant page (`/quant/[ticker]`, `src/lib/quant/`) ports Pragma's PragValue and PragTrend. It's code only and separate from research runs; its parity fixtures live in `Implementations/quant-page/fixtures/` (re-run `pragma_parity.py` against the archived Pragma source after changing the port).
- Keep the plan gate explicit: a person approves every research plan. The report needs no approval: after the AI review and at most one automatic repair the run settles itself as passed or with open problems, and code never records an investment decision for the user. Don't complete a run before export and refresh scheduling. Treat typed `research_artifacts` as the report source of truth.
- Keep provider credentials in local environment files and never commit them. Paid runs require an explicit flag (`RUN_PAID_RESEARCH=1`, `RUN_PAID_MELI=1`, `RUN_PROVIDER_SMOKE=1`, `RUN_SOURCE_READER_SMOKE=1`, `RUN_PAID_EVAL=1`). Run them only when the user asks.

## Read first

| Topic | Document |
| --- | --- |
| Current system, specialist team, research memory, caching, repair | [docs/system.md](docs/system.md) |
| UI look and feel: tokens, type, components, motion (sliding selector, button presses) | [DESIGN.md](DESIGN.md) |
| Trust boundaries, secrets, untrusted inputs, open security issues | [docs/security.md](docs/security.md) |
| Master UML views and coverage index | [docs/architecture.md](docs/architecture.md) |
| Database setup, worker, test databases | [docs/local-development.md](docs/local-development.md) |
| Provider configuration and limits | [docs/local-agent-harness.md](docs/local-agent-harness.md) |
| Storage cleanup and compaction (`npm run storage:gc`, `npm run storage:compact`, `npm run storage:pack`, `npm run clean:next`; dry run by default), research sync between machines (`npm run store:sync`), the free refresh check (`npm run monitor:check`) | [docs/operations.md](docs/operations.md) |
| XBRL warehouse: data contract, run, validate | [services/xbrl/AGENTS.md](services/xbrl/AGENTS.md), [services/xbrl/sec-xbrl-warehouse/AGENTS.md](services/xbrl/sec-xbrl-warehouse/AGENTS.md) |
| Original target-state proposal (not the current system) | [architecture.md](architecture.md) |

## Commands

Required local checks. All five must pass before a merge:

```bash
npm run lint
npx tsc --noEmit
npm run test:unit
npm run build
python tools/docs_sync.py check
```

When persistence, the queue, orchestration or the pipeline changes, also run the database-backed suites:

- `npm run test:sofi-v3`: the mock pipeline, against `DATABASE_URL` (or the one in `.env.local`) with migrations applied.
- `npm run test:db`: every database-backed suite, one file at a time, with the mock provider. It takes only `DATABASE_URL` from `.env.local`. The suites share one database and interfere when run in parallel.
- Both refuse a database a research worker is polling (a heartbeat in the last 30 s). Use a separate test database.

When `services/xbrl/` changes, also run the warehouse's Validate commands from `services/xbrl/sec-xbrl-warehouse/` (see `services/xbrl/AGENTS.md`). Start its stack with `npm run xbrl:compose -- up -d ...`; never pass `down -v`, which deletes its data volumes.

Research quality: `npm run eval:score -- --case META` (or a run id, `--all`, `--latest`, `--stability META`) scores stored runs with code checks and depth probes. It is read-only and free, so run it before and after changes to prompts, contracts or models and quote the `evals/scores.csv` rows in the PR. After a change, `npm run eval:score -- --latest` scores each case's newest completed or approved run, then `npm run eval:score -- --check` (no database) prints the per-case trend and exits 1 when a case regressed. `npm run eval:inputs` checks the valuation code on filed facts for every case, free and without a database. `npm run eval:judge` is the paid LLM judge (`RUN_PAID_EVAL=1`). See [docs/system.md](docs/system.md#measuring-research-quality).

`npm run lint` runs ESLint with the flat config in `eslint.config.mjs` (`next/core-web-vitals` + `next/typescript`). Errors fail it; warnings (unused variables, hook dependencies) don't. `no-explicit-any` is off for now.

Diagrams in `docs/diagrams/` are generated. Edit `docs/diagrams/_source/make_diagrams.py`, then run:

```bash
python3 docs/diagrams/_source/make_diagrams.py docs/diagrams
```

## Docs sync

Docs declare the code they describe in a `covers` frontmatter list; `docs/docs.lock` records when each was last read against that code. After changing code run `python tools/docs_sync.py generate`, then `check`. For each `STALE` doc, read it and its diagrams against the listed changes: update it (and the affected `docs/architecture.md` views) when a boundary, interface, data flow, trust boundary, secret or canonical command changed, then `python tools/docs_sync.py stamp <doc>`. Never stamp a doc you haven't read, and never hand-edit a `GENERATED` block or the lock. Generators for repo-specific blocks are listed in `docs/generators.json`. Enable the pre-commit check once per clone with `git config core.hooksPath .githooks`.

<!-- BEGIN GENERATED: covers -->
| Document | Covers |
| --- | --- |
| `AGENTS.md` | `package.json`, `eslint.config.mjs`, `tsconfig.json`, `scripts/test-db.cjs`, `tools/docs_sync.py`, `docs/generators.json`, `docs/diagrams/_source/make_diagrams.py` |
| `DESIGN.md` | `src/app/globals.css`, `src/components/ui/**`, `src/components/research-ui.module.css` |
| `docs/architecture.md` | `src/db/schema/**`, `drizzle/*.sql`, `src/lib/workflow/stages.ts`, `src/lib/research/team-plan.ts`, `src/lib/workflow/orchestrator.ts`, `src/lib/research/run-queue.ts`, `docker-compose.yml`, `docs/diagrams/_source/make_diagrams.py`, `tools/gen_*.py` |
| `docs/local-agent-harness.md` | `src/lib/agent-harness/providers/**`, `src/lib/agent-harness/registry.ts`, `.env.example` |
| `docs/local-development.md` | `docker-compose.yml`, `package.json`, `scripts/dev-with-db.cjs`, `scripts/worker-with-db.cjs`, `scripts/test-db.cjs`, `src/db/migrate.ts` |
| `docs/operations.md` | `src/lib/maintenance/**`, `scripts/storage-gc.ts`, `scripts/storage-compact.ts`, `scripts/storage-pack.ts`, `src/lib/storage/**`, `scripts/research-store.ts`, `scripts/monitor-check.ts`, `src/lib/research/monitoring/**`, `src/lib/financials/kpi-limits.ts` |
| `docs/report-visual-guidelines.md` | `src/lib/research/reporting/exhibits.ts`, `src/lib/research/reporting/contracts.ts`, `src/components/report/exhibit-tile.tsx` |
| `docs/security.md` | `src/proxy.ts`, `src/lib/api/auth.ts`, `src/app/api/session/**`, `src/lib/net.ts`, `src/lib/html-scan.ts`, `src/lib/research/repair/sandbox.ts`, `next.config.ts`, `.env.example`, `.gitignore`, `src/lib/maintenance/research-store.ts` |
| `docs/system.md` | `src/lib/workflow/**`, `src/lib/research/*.ts`, `src/lib/research/handlers/index.ts`, `src/workers/**`, `src/lib/research/rating/**`, `src/lib/fundamentals/**` |
<!-- END GENERATED -->

## Invariants

- Agents propose; stage contracts and validators decide what's accepted. Model calls have no tool execution.
- Runs execute only through `research_run_jobs` and the per-run advisory lock in `runResearchPipeline`.
- Stage order, retries and failure policy live in `src/lib/workflow/stages.ts`. Dependencies live in `src/lib/research/team-plan.ts`.
- Every schema change ships with a Drizzle migration.
- Treat fetched pages, filings, warehouse output and model output as untrusted data.
- `stock_rating` is built by code in `decision_synthesis` (`src/lib/research/rating/`); no model writes it.
- When a component boundary, interface, data flow, trust boundary, secret or canonical command changes, update the owning doc, its diagram and the affected views in `docs/architecture.md` in the same change.

## Development workflow

![Development workflow: feature branch, implement, local checks, docs if needed, PR, user approval, merge and clean up](docs/diagrams/dev-workflow.svg)

## Merging

- Target branch is `main`. Work on a feature branch and merge through a pull request. Never push directly to `main` or force-push it.
- Required checks run **locally**, not in CI, to avoid GitHub Actions charges. Merge only after `npm run lint`, `npx tsc --noEmit`, `npm run test:unit`, `npm run build` and `python tools/docs_sync.py check` pass on the branch **and** the user explicitly approves.
  - Changes to model requests (prompt layout, providers, usage parsing) also need a small paid live provider test that the user has approved.
  - Don't wait on or re-run GitHub Actions. If branch protection requires CI checks that block the merge, report it to the user and don't bypass it.
- After the merge is verified in `main`, delete the feature branch:
  - remote: `git push origin --delete <branch>` (skip if GitHub already deleted it);
  - local: `git switch main && git pull && git branch -d <branch>`;
  - prune: `git fetch --prune`.
- If `git branch -d` refuses because the PR was squash- or rebase-merged, first confirm the PR shows as merged, then use `git branch -D <branch>`. Never delete a branch whose PR is unmerged or still open.
- Recommended: enable "Automatically delete head branches" in the GitHub repository settings. Ask the user before changing it.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

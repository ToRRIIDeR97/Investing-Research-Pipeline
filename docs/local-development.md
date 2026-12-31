---
covers:
  - docker-compose.yml
  - package.json
  - scripts/dev-with-db.cjs
  - scripts/worker-with-db.cjs
  - scripts/test-db.cjs
  - src/db/migrate.ts
---

# Local Pragma Research development

Repository rules and required checks are in [AGENTS.md](../AGENTS.md). Runtime topology is in the [deployment view](architecture.md#2-structural--deployment).

Start the database, apply migrations, then run the Next.js app and the durable research worker in separate terminals:

```bash
docker compose up -d postgres
DATABASE_URL=postgresql://research_os:research_os_dev@localhost:5432/research_os npm run db:migrate

DATABASE_URL=postgresql://research_os:research_os_dev@localhost:5432/research_os npm run dev
DATABASE_URL=postgresql://research_os:research_os_dev@localhost:5432/research_os \
  RESEARCH_MODEL_PROVIDER=mock RESEARCH_ACCEPTANCE_PROVIDER=mock \
  npm run worker:research
```

Compose publishes Postgres on `127.0.0.1:5432` only. Its password comes from `POSTGRES_PASSWORD` in the shell or `.env` and defaults to `research_os_dev`; change `DATABASE_URL` to match. `npm run dev` and `npm run start` bind to `127.0.0.1`.

Install the Python packages once (`python3 -m pip install -r python/requirements.txt`): backtests need pandas, numpy and yfinance, and uploads are parsed with Docling. Model-written backtest code runs under `sandbox-exec` on macOS (built in) or `bwrap` on Linux (install `bubblewrap`); without one the backtest task fails unless `BACKTEST_SANDBOX=off` is set.

The worker claims queued `research_run_jobs` atomically, renews its lease every 10 s, and records its heartbeat. It keeps polling when the database is briefly unreachable. Ctrl+C (SIGINT) or SIGTERM aborts the current model call and puts the job back in the queue without using an attempt; the next worker reruns the interrupted stage. A second Ctrl+C exits at once, and the job then waits for its 5-minute lease to expire. Use `--once` for a single queued job:

```bash
DATABASE_URL=postgresql://research_os:research_os_dev@localhost:5432/research_os \
  RESEARCH_MODEL_PROVIDER=mock RESEARCH_ACCEPTANCE_PROVIDER=mock \
  npm run worker:research -- --once
```

Create a run from the asset research UI or `POST /api/assets/:assetId/research-runs`; creation returns `201` with the run. Then `POST /api/research-runs/:runId/run-system-pipeline` queues execution and returns `202` with a job ID. The UI performs both steps. Monitor the run through `/api/research-runs/:runId/jobs`, `/api/research-workers/health`, and the UI progress view.

`src/proxy.ts` guards every `/api/*` route. It answers only the Host names `localhost`, `127.0.0.1` and `[::1]`, plus any listed in `RESEARCH_APP_ALLOWED_HOSTS`. A `POST`, `PATCH`, `PUT` or `DELETE` must also carry `Sec-Fetch-Site: same-origin` (browsers add it) or an `Origin` equal to the app's own, so add the header when calling from curl:

```bash
curl -X POST -H 'Sec-Fetch-Site: same-origin' http://127.0.0.1:3000/api/research-runs/$RUN_ID/run-system-pipeline
```

To require a token, set `RESEARCH_OS_API_TOKEN` in `.env.local` (for example `openssl rand -hex 32`) and restart the dev server. Every page, and every `/api/*` route, then needs the token. Only Next's own `/_next/*` assets and static files such as `favicon.ico` and `public/report-layouts/*` load without it. A page shows the sign-in form until you enter the token, then returns to the page you asked for. Signing in sets an HttpOnly `research_os_session` cookie for 30 days (`DELETE /api/session` clears it). Behind a TLS proxy on a host listed in `RESEARCH_APP_ALLOWED_HOSTS`, `X-Forwarded-Proto: https` makes the cookie `Secure`. Other clients send the token as a bearer header, plus the same-origin header on writes:

```bash
curl -X POST -H "Authorization: Bearer $RESEARCH_OS_API_TOKEN" -H 'Sec-Fetch-Site: same-origin' \
  http://127.0.0.1:3000/api/research-runs/$RUN_ID/run-system-pipeline
```

Left empty, the app stays open to any client that reaches the loopback port. The worker and scripts don't call the API, so they need no token.

Set `RESEARCH_RUN_ID` and run `npm run run:research:resume` to queue continuation through the same path. A running worker is required. Failed runs restart at their first failed stage; a waiting plan still requires explicit approval through the UI or approval endpoint.

To stop a run for good, use **Cancel run** on the run page or `POST /api/research-runs/:runId/cancel`. A cancelled run can't be resumed or queued again; a worker running it stops its model call within about 10 s.

For a deterministic database-backed acceptance run with no live network calls, migrate a separate test database and point `DATABASE_URL` at it:

```bash
createdb -h 127.0.0.1 -O research_os research_os_test
DATABASE_URL=postgresql://research_os:research_os_dev@localhost:5432/research_os_test npm run db:migrate
DATABASE_URL=postgresql://research_os:research_os_dev@localhost:5432/research_os_test npm run db:seed
DATABASE_URL=postgresql://research_os:research_os_dev@localhost:5432/research_os_test npm run test:sofi-v3
```

`test:sofi-v3` and `test:db` read `DATABASE_URL`, falling back to the one in `.env.local`. Both refuse to run when a research worker has sent a heartbeat to that database in the last 30 s, because the worker and the tests would claim each other's jobs.

On this Windows checkout, PostgreSQL 18 is available as the `postgresql-x64-18` service on port 5433. Docker is not running, and the local `.env` contains entries Docker Compose cannot parse. Use the configured `WINDOWS_DATABASE_ADMIN_URL` to create a separate `research_os` database, then point `DATABASE_URL` at that database before running migrations, seed, or tests, including `npm run test:sofi-v3`. The mock acceptance test passes without `SKIP_V3_CONTENT_VALIDATORS`.

On this checkout, start the worker with `npm run worker:dev` (`scripts/worker-with-db.cjs`). Like `scripts/dev-with-db.cjs` for the dev server, it derives `DATABASE_URL` for the `research_os` database from `WINDOWS_DATABASE_ADMIN_URL` in `.env`, unless `DATABASE_URL` is already set. Arguments pass through, so `npm run worker:dev -- --once` works too. The worker reads the provider and model settings when it starts, so restart it after changing `.env` or `.env.local`. Settings-page changes don't need a restart.

`worker:dev` runs the worker in its own process, with no shell or `npx` around it.

### Memory use

- `npm run start`, `worker:research` and `worker:dev` pass `--expose-gc`. The app server and the worker then collect garbage twice after each busy spell, once they have used under 3% of a core for 15 s (`src/lib/idle-memory.ts`). Started without the flag they work the same but keep that memory. No heap limit is set, because a large filing needs the room.
- The page connections in `src/db/index.ts` close after 30 s without a query and reopen on the next one.
- Parse whole filings with `loadHtml` from `src/lib/html-dom.ts`, not cheerio's `load`: it gives the same tree in about a sixth of the memory. `cheerio` and `undici` load on first use, so keep them out of top-level imports.
- The financials pages keep a company's SEC figures as objects for a minute and then compressed (`src/lib/financials/held-facts.ts`).

Run all database-backed suites one file at a time with `npm run test:db`. The suites share one database, so parallel runs let their runs, jobs and cleanup interfere. The command forces the mock provider and reads only `DATABASE_URL` from `.env.local`, and refuses a database with a live worker, as above. Suites that need a SoFi asset create their own under a unique slug and remove it afterwards, so a database may keep the real SoFi asset. Tests for research-memory features that are not built yet (AC-13, AC-15, AC-16) sit in `Implementations/research-memory/pending/`, outside the `test:db` glob; its README says how to run them.

For a live run, `scripts/new-equity-run.ts` requires `RUN_PAID_RESEARCH=1` and respects `RESEARCH_ACCEPTANCE_BUDGET_USD`. It stops at the research-plan gate. Review and explicitly approve that persisted plan before resuming paid work.

Keep credentials and provider settings in `.env.local`; do not commit them. The Settings page (`/settings`) writes its choices to the gitignored `.env.settings.local`, which overrides `.env.local` and `.env` for the keys it sets (see [local-agent-harness.md](local-agent-harness.md#settings-page)).

## npm scripts

Generated from `package.json`; paid scripts still need their flag (see [AGENTS.md](../AGENTS.md)).

<!-- BEGIN GENERATED: scripts -->
| Command | Runs |
| --- | --- |
| `npm run build` | `next build` |
| `npm run clean:next` | `node scripts/clean-next-cache.cjs` |
| `npm run db:generate` | `drizzle-kit generate` |
| `npm run db:migrate` | `tsx src/db/migrate.ts` |
| `npm run db:push` | `drizzle-kit push` |
| `npm run db:seed` | `tsx src/db/seed.ts` |
| `npm run db:studio` | `drizzle-kit studio` |
| `npm run dev` | `next dev -H 127.0.0.1` |
| `npm run eval:inputs` | `tsx scripts/check-valuation-inputs.ts` |
| `npm run eval:judge` | `tsx scripts/judge-research.ts` |
| `npm run eval:reader-thinking` | `tsx scripts/compare-reader-thinking.ts` |
| `npm run eval:score` | `tsx scripts/score-research.ts` |
| `npm run filings:import` | `tsx scripts/filings-import.ts` |
| `npm run lint` | `eslint .` |
| `npm run monitor:check` | `tsx scripts/monitor-check.ts` |
| `npm run run:meli-direct` | `RESEARCH_ACCEPTANCE_PROVIDER=direct-openai-compatible tsx scripts/new-meli-run.ts` |
| `npm run run:research:resume` | `tsx scripts/resume-research-run.ts` |
| `npm run start` | `node --expose-gc node_modules/next/dist/bin/next start -H 127.0.0.1` |
| `npm run storage:compact` | `tsx scripts/storage-compact.ts` |
| `npm run storage:gc` | `tsx scripts/storage-gc.ts` |
| `npm run store:export` | `tsx scripts/research-store.ts export` |
| `npm run store:import` | `tsx scripts/research-store.ts import` |
| `npm run store:sync` | `tsx scripts/research-store.ts sync` |
| `npm run test:db` | `node scripts/test-db.cjs` |
| `npm run test:effort-smoke` | `tsx scripts/effort-smoke.ts` |
| `npm run test:integration` | `RUN_DB_INTEGRATION=1 tsx --test tests/persistence-integration.test.ts` |
| `npm run test:meli-mock` | `tsx scripts/new-meli-run.ts` |
| `npm run test:provider-cache-smoke` | `tsx scripts/provider-cache-smoke.ts` |
| `npm run test:provider-smoke` | `tsx scripts/provider-smoke.ts` |
| `npm run test:sofi-mock` | `RESEARCH_ASSET=SOFI tsx scripts/new-equity-run.ts` |
| `npm run test:sofi-v3` | `node scripts/test-db.cjs tests/sofi-research-e2e.test.ts` |
| `npm run test:source-reader-smoke` | `tsx scripts/source-reader-smoke.ts` |
| `npm run test:unit` | `tsx --test tests/*.test.ts` |
| `npm run worker:dev` | `node --expose-gc scripts/worker-with-db.cjs` |
| `npm run worker:research` | `node --expose-gc --import tsx src/workers/research-worker.ts` |
| `npm run xbrl:compose` | `docker compose -f services/xbrl/sec-xbrl-warehouse/docker-compose.yml --project-directory services/xbrl/sec-xbrl-warehouse` |
<!-- END GENERATED -->

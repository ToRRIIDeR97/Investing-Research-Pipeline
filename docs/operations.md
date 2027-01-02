---
covers:
  - src/lib/maintenance/**
  - scripts/storage-gc.ts
  - scripts/storage-compact.ts
  - scripts/storage-pack.ts
  - src/lib/storage/**
  - scripts/research-store.ts
  - scripts/monitor-check.ts
  - src/lib/research/monitoring/**
  - src/lib/financials/kpi-limits.ts
---

# Operations

Procedures that aren't covered in [local-development.md](local-development.md). Each one changes stored data, so run it only when the user asks.

## Storage cleanup

Nothing deletes files under `storage/` during normal work. Over time three kinds of entry pile up:

- Files and folders that no database row names anymore. Test and scratch databases get dropped, but the files their runs wrote stay behind. Exports and backtests also leave folders this way.
- Copies of SEC filings stored before `storedSecFiling` reused Archives documents (audit RMEM3). SEC appends a random `<script>` tag before `</body>` on every response, so each run stored another full copy. Older copies have no tag at all.
- `storage/parses/*.txt`: a normalized-text copy of each research-memory parse. Nothing ever read these files, and new parses no longer write them (audit M5).

`scripts/storage-gc.ts` (`npm run storage:gc`) finds all three. It changes nothing unless you pass `--apply`. It reads compressed (`.br`, `.gz`) sources transparently and counts them as referenced by their plain path.

```bash
npx tsx scripts/storage-gc.ts                      # dry run: counts, bytes, 5 sample paths per category
npx tsx scripts/storage-gc.ts --list               # dry run, every path and every skipped duplicate
npx tsx scripts/storage-gc.ts --parse-texts        # also plan clearing the write-only parse texts
npx tsx scripts/storage-gc.ts --apply              # act on the plan
```

| Option | Default | Effect |
| --- | --- | --- |
| `--storage <dir>` | `./storage` | Storage folder to scan. Relative row paths (`storage/...`) resolve against its parent folder. |
| `--min-age-hours <n>` | `24` | Leaves alone anything that changed more recently than this, even when no row names it. This covers a file written just before its row is committed. |
| `--parse-texts` | off | Clears `document_parses.output_storage_path` for `storage/parses/` paths in every database, then deletes those files. |
| `--list` | off | Prints every candidate path, not just the first 5 per category. |
| `--apply` | off | Repoints duplicates and deletes entries. Without it the script only reads. |

How it decides what to remove:

1. **Databases.** The script reads references from every database on `DATABASE_URL`'s server that has a `source_documents` table: dev, `research_os_test`, worktree and scratch databases. These share `storage/` through symlinks, and `source_documents` dedupes by hash across them. If any database can't be read, the script stops without planning anything.
2. **SEC duplicates.** It groups the filing fetcher's rows (`metadata_json.source = 'sec_edgar_filing'`) by Archives URL. In each group, the oldest row whose file still matches its `file_hash` is the canonical copy. A later row is repointed only when its file equals the canonical file after the bot script is removed. Anything else is reported as left alone. A repointed row keeps its id, `file_hash`, chunks, passages and citations, so `source_locations` stay valid. Only `storage_path` changes, plus its `system-source-payload` parse path. The original path is recorded in `metadata_json.storage_deduplicated`. Since `storage_path` no longer matches `file_hash`, `storedSecFiling` skips that row and reads the canonical row before it.
3. **Unreferenced entries.** These are entries in `storage/sources`, `storage/parses` and `storage/exports` that no row names in any database. Rows can name them through `source_documents.storage_path`, `document_parses.output_storage_path`, `exports`, `backtest_artifacts`, `valuation_artifacts` or a `synthetic_report` artifact's `storagePath`. A folder counts as named when it holds a named path. For `storage/backtests/<run_id>`, the test is whether any database still has that run. `storage/evaluations` is never touched.
4. **Apply.** The script refuses to run while a research worker is sending heartbeats to any of the databases. A dry run checks too and prints a warning naming each live worker and its database, since `--apply` would refuse. Planning can take a while, so apply checks the heartbeats again before repointing and again right before deleting, and stops if a worker has started. It repoints the duplicates (one transaction per database), clears parse-text paths if `--parse-texts` was given, and reads every database again. Then it deletes only the planned entries that are still unreferenced and still older than `--min-age-hours`; an entry changed since planning is kept.

Before `--apply`:

- Run the dry run and check the counts.
- Stop the research workers and dev servers that use these databases.
- Back up the dev database (`pg_dump`) and `storage/`. Deleted files can't be recovered.

Dry run on 2026-10-14, main checkout `storage/`, 10 databases:

| Category | Entries | Size |
| --- | --- | --- |
| SEC duplicate rows to repoint | 151 in `research_os`, 151 in `rr_paidcheck` (a restored copy) | |
| Their redundant files | 151 | 355 MB |
| `storage/sources`, all unreferenced (includes the 151) | 829 | 532 MB |
| `storage/parses` | 158 | 0.2 MB |
| `storage/parses` with `--parse-texts` | 356 | 88 MB |
| `storage/exports` | 74 | 2.9 MB |
| `storage/backtests` | 113 | 41 MB |
| Total | 1,174 | 577 MB |
| Total with `--parse-texts` | 1,372 | 665 MB |

The duplicate rows' raw chunks and passages (about 62,000 `document_chunks` rows in the audit) stay. Citations point at them, so deleting them would break evidence locations.

The database also has three tables that no schema file or migration defines: `agent_sessions` (2 MB), `agent_session_messages` (10 MB, last written 2026-09-01) and `model_budget_reservations` (0.3 MB). The script leaves them alone. Dropping them needs a decision and a Drizzle migration.

## Storage compaction and cache clean-up

Fetched sources are text (SEC filings as HTML, companyfacts as JSON) and compress more than 10×.

**New files** are compressed as they are stored. `writeStoredFile` (`src/lib/storage/stored-file.ts`) writes a text file of 4 KB or more to `<path>.br` (brotli, quality 5, over 100 MB/s) after checking that it decompresses to the same bytes. It writes to a temporary name, flushes, then renames, so a crash never leaves part of a file. PDFs, small files and text that doesn't shrink stay plain. Exports and backtest folders stay plain too, because people and the backtest sandbox open them directly.

**Reading.** Rows always keep the plain `storage_path` and `file_hash`. Every reader goes through `readStoredFile`, which looks for `<path>`, then `<path>.br`, then `<path>.gz`, and refuses a file that decompresses past 256 MB. A program that opens a path itself (the Docling parser) goes through `withPlainFile`, which hands it a temporary plain copy when the stored file is compressed.

**Older files.** `scripts/storage-compact.ts` (`npm run storage:compact`, logic in `src/lib/maintenance/storage-compact.ts`) rewrites plain and `.gz` text files in `storage/sources` and `storage/parses` older than `--min-age-days` (default 7) as `<path>.br` at the highest quality (about 1 MB/s per core). It changes nothing without `--apply`. Each copy is read back from disk and compared byte for byte before it replaces the original.

```bash
npm run storage:compact                              # dry run: file count and bytes
npm run storage:compact -- --apply                   # compress them
npm run storage:compact -- --recompress --apply      # also redo files written at the fast setting (10-25% smaller)
npm run storage:compact -- --expand --apply          # write every file back uncompressed
```

To open one by hand: `node -e "process.stdout.write(require('zlib').brotliDecompressSync(require('fs').readFileSync(process.argv[1])))" <file>.br`.

Code from before 2026-12-31 reads `.gz` but not `.br`. Update every machine and worktree that shares a `storage/` or a research store before running the new code on one of them. To go back to older code, run `--expand` first (with `--min-age-days 0`) and `npm run storage:pack -- --unpack --apply`.

`npm run clean:next` reports the size of `.next/cache` and `.next/dev` (Turbopack's dev cache, which grows with every edit; 1.9 GB on 2026-11-28); `npm run clean:next -- --apply` deletes them. Stop `npm run dev` first; the next start rebuilds what it needs.

The Quant page keeps one `quant_snapshots` row per ticker: writing a day's snapshot deletes that ticker's older days.

Applied on 2026-11-28 (main checkout, backup first): storage GC repointed 150 duplicate rows and deleted 754 entries (445 MB); compaction gzipped 213 files, 242.8 MB to 17.7 MB; `clean:next` freed 1.9 GB. `storage/` went from 741 MB to 67 MB and `.next` from 1.9 GB to 54 MB; all 267 referenced sources still read (214 from `.gz`).

## Packing task inputs

A task's `research_tasks.input_json` holds the packet its model call was sent. The packets of one run repeat the same claims and artifacts, and Postgres compresses each row on its own, so they are the largest part of a run after its source chunks (87 MB of a 632 MB database in October 2026).

`scripts/storage-pack.ts` (`npm run storage:pack`, logic in `src/lib/maintenance/task-packs.ts`) moves the inputs of completed and cancelled runs into one compressed row per run in `task_input_packs` (migration `0033`). Each task keeps its short values (provider, model, versions, prompt hash) and a `$packed` reference.

```bash
npm run storage:pack                                 # dry run: tasks, runs and bytes
npm run storage:pack -- --apply                      # pack them
npm run storage:pack -- --apply --vacuum             # also return freed space to the disk
npm run storage:pack -- --unpack --apply             # put every value back
```

- **What it takes.** Tasks untouched for `--min-age-days` (default 7) with an input over 1 KB. It skips the source reader's tasks, because claim reuse queries their packets in SQL. No other application code reads the input of a finished run's task; a script that does must use `withTaskInputs`.
- **Safety.** One transaction per run. The pack is read back, its SHA-256 is checked, and each value is compared with its row before the row changes. Any difference rolls that run back.
- **Vacuum.** `--vacuum` runs `VACUUM FULL` on `research_tasks` and `document_chunks`, which also rebuilds their indexes. It locks both tables and needs free disk space for a second copy of each. It is worth running on its own schedule even with nothing to pack.
- It refuses to apply while a research worker is polling. Back up the database first (`pg_dump`).
- Packed runs sync between machines with their packs.

## Sync research between machines

Each machine runs its own local Postgres and `storage/`. Research moves between machines through the `research-store` branch of this repository, never through a shared database. `scripts/research-store.ts` (logic in `src/lib/maintenance/research-store.ts`) checks the branch out into the gitignored `./research-store/` folder and keeps it apart from `main`, so syncing never needs a pull request.

```bash
npm run store:sync      # fetch the branch, import it, export this database over it, commit and push
npm run store:import    # import the checked-out store only
npm run store:export    # export to the store folder only; no git
```

`store:sync -- --no-push` commits without pushing. `--store <dir>` uses another folder. `--allow-public` skips the privacy check below.

What one sync does:

1. Refuses to start while a research worker is polling this database (a heartbeat in the last 30 s). Stop the worker first. A sync that will push also refuses, before it exports anything, unless `gh repo view` reports every push URL of `origin` as private. That needs the GitHub CLI, logged in; an answer it can't get counts as not private.
2. Adds the worktree on first use: it checks out `origin/research-store` if it exists, or creates the branch.
3. Resets the folder to `origin/research-store`. The store is derived from the database, so an unpushed local commit is safe to drop: the export in step 5 writes those rows again.
4. Imports the store in one transaction, in foreign-key order, reading it a line at a time and inserting in batches (a row that points at another row of its table goes in after it). A failure changes nothing. Each row is merged three ways against this machine's last successful push, kept in `storage/.research-store-base.<database>.json`:
   - changed only in the store: the store's row is taken;
   - changed only here: this machine's row is kept;
   - changed on both machines: the newer `updated_at` wins, and a table without `updated_at` keeps this machine's row. Each such row is printed;
   - deleted here and unchanged in the store: it stays deleted, and store rows that point at it are left out and reported;
   - deleted on another machine (listed in the store's `tombstones/`): it is deleted here too, unless it changed here or a remaining local row still points at it. Such a row is kept and reported, so notes and saved scenarios that exist only here are never removed with their run or asset;
   - accepted on both machines for the same run and key: the later acceptance stays accepted, the other becomes `superseded`, and the clash is reported.
   A store row whose unique key (an asset slug, a file hash, a seeded definition) matches a different local row is treated as that row, and its id is rewritten to the local id wherever it appears. Files the store has and this machine lacks are copied into `storage/`. A source this machine holds in another form (plain, `.br` or `.gz`) is compared by content and not copied again. A file that differs is kept as it is here and reported. Import skips and reports any store file outside `files/storage/<dir>/`, any symlink, and any file whose target folder resolves outside `storage/<dir>`.
5. Exports every table except the machine-local ones (`EXCLUDED_TABLES`: `research_run_jobs`, `research_worker_heartbeats`, the `company_profiles` and `quant_snapshots` caches, `watchlist_items` and `quick_briefs`, the symbol map, statement cache, filing ledger and screener rows, and the personal portfolio, alert and saved-screen tables) to `tables/<table>/<first two id characters>.jsonl` (256 shards per table), one `to_jsonb` row per line, sorted by id. Rows stream through a cursor, so only one shard is in memory at a time. If a shard would pass 95 MB, export stops with an error before writing it, rather than letting GitHub reject the push. It mirrors every `storage/...` path a row names into `files/`. A compressed copy already there with the same content stays, so machines don't rewrite each other's files, and a named file this machine lacks is left in the store. It copies only regular files whose real path stays inside their `storage/<dir>`, skips and reports symlinks and files over 95 MB (GitHub's limit), and writes `manifest.json` with each table's columns. Rows this machine pushed before and has since deleted are listed in `tombstones/<table>.txt`, one `<id> <row hash>` a line; a row that exists here again is taken off the list.
6. Commits and pushes if anything changed. The base file is written only after the push succeeds (or when the branch already holds this export), so `--no-push`, `store:export` and a failed push leave it as it was.

Import refuses a store whose tables or columns differ from this database (a store written before `task_input_packs` existed is accepted). Run `npm run db:migrate` on both machines, on the same code, before syncing.

Rules and limits:

- Imported runs never start on their own, because the job queue isn't synced. Resume one from the UI on the machine that should run it.
- Work on a given run on one machine at a time. When both machines change the same row, one version wins and the other is lost.
- Deletions propagate only for rows the deleting machine had pushed before.
- The watchlist isn't synced: `watchlist_items` has no `id` column, which the store keys rows by. Each machine keeps its own.
- Two machines syncing at the same moment race on the push. The second push fails; run `store:sync` again.
- Stores written before the switch to two-character shards still import. The first export after the switch rewrites every table file once, so that sync pushes a large commit.
- A shard refused for size needs finer sharding (`shardOf` in `src/lib/maintenance/research-store.ts`) before sync works again. A failed export leaves the store folder half-written; the next sync resets it to the branch.

To set up a new machine: install Postgres, create an empty database, point `DATABASE_URL` at it, run `npm run db:migrate`, then `npm run store:sync`. Skip `npm run db:seed`, since the store already holds the seeded rows.

## Monitoring check

`npm run monitor:check` checks whether an asset's research is out of date. It is free: it makes no model call, and it never queues or starts a run. It reads EDGAR and writes one row per asset to `asset_monitor_checks`. The asset page shows the latest row.

```bash
npm run monitor:check                          # every asset with a completed run
npm run monitor:check -- meta-platforms sofi   # only these asset slugs
```

For each asset's latest `completed` pipeline-v3 run, it:

1. Takes the SEC CIK from the run's stored EDGAR filing URLs, or looks up the listing symbol in SEC's ticker map.
2. Reads `https://data.sec.gov/submissions/CIK<cik>.json` and lists the 10-Q, 10-K, 20-F and 40-F filings (amendments included) filed after the run's source cutoff. For foreign issuers it also reads the newest 12 6-K covers and lists those that name a results release. Only `data.sec.gov` and `www.sec.gov` are fetched, over HTTPS and without redirects.
3. Parses the newest four periodic reports with the deterministic filing parser, reusing a stored copy of the filing when one exists. A 6-K is listed but not parsed, because its statements sit in an exhibit.
4. Scores the run's monitoring dashboard on the new quarter. An item the statements can't answer is looked up in the operating figures of the earnings releases made since the run (SEC filers, up to four releases). An item with no reading in either is `not_checkable`.
5. Stores the result: `refresh_due` or `current`, `skipped` (no CIK) or `failed` (the error is kept in the reasons). One asset's failure doesn't stop the others.

A refresh is due when a new filing from step 2 exists, a KPI is past its danger line, or the run's `refresh_schedule.next_refresh_at` has passed. To act on it, start a new run of the asset from the UI or with `POST /api/assets/<id>/research-runs`. The new run links to the last completed run by default, and queuing it is a separate, explicit step. To schedule the check, run the command from cron or launchd. It needs only `DATABASE_URL`, which it reads from `.env.local` when the variable isn't set. Rows accumulate, and nothing prunes them. They are deleted with their asset.

Recovery: a `failed` row usually means the SEC was unreachable or rate-limited it. Run the command again later. SEC asks for a descriptive User-Agent, and the script sends the same placeholder as the pipeline (AR-SEC-6).

## KPI limits and how to handle them

The KPIs tab lists the limits that apply to the company on screen (`src/lib/financials/kpi-limits.ts`). Change that file and this table together.

| What you see | Why | What to do |
|---|---|---|
| "No company KPIs to show" for a US company | The figures are only in slides, images or loose text | Take them from the investor presentation |
| A US figure looks wrong | General rules read it; a unit or a segment can be misread | Compare it with the release. If it is wrong, fix the rule in `kpi-tables.ts`, add a test and raise `KPI_SOURCE` |
| "This company’s KPIs haven’t been checked yet" | Rules alone got 9 of 79 figures of foreign SEC filers wrong, mostly by not naming the subsidiary or segment | Check each row's newest and oldest figure and its owner against the filing, add it to `kpi-foreign-checked.ts`, raise `FOREIGN_KPI_SOURCE` |
| A checked row stops at an older quarter | The company renamed the line, or its newest release has no readable table | Look for the new name in the newest 6-K; check and add it as above |
| Vale, Petrobras, Itaú have few or no KPIs | Their quarterly releases give no tables that can be read | Use their production or results report; adding them to the list won't help |
| "… filings couldn’t be downloaded or read" | The SEC was busy or a document failed | It is tried again after six hours or a restart; filings already stored aren't asked for again |
| No KPIs for a Japanese or South Korean company | EDINET and DART need a free key, which isn't set up | Get the key, then a reader can be built. Companies that file with the SEC work already |
| No KPIs for a Brazilian, Indian or UK company | The official sites refuse or exclude automated downloads | Take them from the results release. Don't work around the block |
| A Hong Kong company's KPIs "haven’t been checked yet" | Only 39 companies are on the checked list | Check its rows as for a foreign SEC filer, add them to `kpi-readers/hkex-checked.ts`, raise the number in `hkexKpis.source` |
| A trend jumps (China Shenhua, CNBM) | The company restated earlier figures, and older periods stay on the old basis | Compare only periods from the same report |
| A company's statements stop at an old year | The SEC's data file lacks the report, and the filing couldn't be read | It is tried again after six hours. If it stays, open the filing: some tag only the cover page, and then there is nothing to read |
| Taiwan, Indonesia | Their sites don't allow automated reading | Take them from the results release |
| Chinese quarterly gaps | Half-year and nine-month totals are left out rather than shown as quarters | Use the yearly figures |

## Company profiles (logos and leadership)

Pages show each company's logo and its founders and executives from Wikidata and Wikipedia ([system](system.md#interface-design-system-key-numbers-and-company-profiles)). The first view of a company starts the lookup, and later views read the `company_profiles` table (migration `0024`).

- **Throughput.** Wikimedia's API limits (2026) allow 10 requests a minute for a User-Agent with no contact details and 200 with one. Lookups run one request at a time.
  - Without `WIKIMEDIA_CONTACT`, requests are spaced 6.5 s apart (about 9 a minute). A new company needs about 4 requests, so its logo and leadership take about 30 seconds and appear when the lookup finishes.
  - With `WIKIMEDIA_CONTACT` set, the spacing is 0.4 s and a new company takes 2 to 3 seconds.
- **Speeding lookups up.** Add `WIKIMEDIA_CONTACT=<value>` to `.env.local` and restart the app server (`npm run dev` or `npm start`). The research worker does no lookups.
  - The value is a URL or email address that you, the operator, choose, for example a project page or a role mailbox. It goes into the User-Agent, as Wikimedia's policy asks.
  - Leave it unset if you don't want to send any contact detail. Lookups still work, only slower.
  - The value is sanitised (only letters, digits and `@ . : / + ~ - _` are kept, 120 characters at most). A value with no usable characters counts as unset.
- **How to tell.**
  - The first time lookups run unidentified, the server logs one line, once per process: `[company-profiles] Wikimedia lookups are unidentified: WIKIMEDIA_CONTACT is not set …`. It names the setting and this section, never a value.
  - While a company is still pending and lookups are unidentified, `POST /api/company-profiles` answers `throttled: true`. The page then shows a quiet note under the leadership placeholder ("Still looking up this company…"), and the same text as the logo monogram's tooltip.
  - After you set `WIKIMEDIA_CONTACT` and restart, neither the line nor the note appears.
- **Switching off.** Set `COMPANY_PROFILES=off` to stop all lookups. Pages then show cached logos, monograms and initials.
- **Refreshing.** Rows refresh on their own after their TTL: 30 days when resolved, 7 days when not found, 1 hour when failed. To force a refresh, delete the row: `DELETE FROM company_profiles WHERE key = 'ticker:SOFI';`.
- **Rate limited.** A 429 from Wikimedia pauses all lookups for its Retry-After, at least 60 seconds. Nothing is cached for it, and the next view tries again.

## XBRL warehouse

The warehouse in `services/xbrl/` is optional. Without `XBRL_WAREHOUSE_URL`, runs use SEC companyfacts. Its own procedures are the source of truth: `services/xbrl/AGENTS.md` ("Run locally") and `services/xbrl/sec-xbrl-warehouse/docs/OPERATIONS.md`. Check `services/xbrl/sec-xbrl-warehouse/HANDOFF.md` before starting a worker or enqueueing jobs.

1. **Start it.** From the repository root, `npm run xbrl:compose -- <args>` runs `docker compose` on the warehouse's compose file and project directory, for example:
   - `npm run xbrl:compose -- up -d postgres clickhouse minio minio-init`
   - then `npm run xbrl:compose -- up -d api`.
   - Copy `.env.example` to `.env` in `services/xbrl/sec-xbrl-warehouse/` only on a fresh install, and set a real `XBRL_SEC_USER_AGENT`.
   - Host ports differ from the pipeline's. The warehouse publishes Postgres on 127.0.0.1:5434 (the pipeline uses 5432, the test database 5433) and Grafana on 3001 (Next dev uses 3000).
     - A `.env` carried over from the old XBRL-Parser checkout may still say `POSTGRES_PORT=5432` or `GRAFANA_PORT=3000`; change both values.
     - Don't export `POSTGRES_PASSWORD`, `POSTGRES_USER` or `POSTGRES_DB` in your shell. Both compose files read those names, and a shell value overrides each stack's own setting.
   - Never run `down -v`: it deletes the data volumes.
2. **Load an issuer.** The pipeline never writes to the warehouse.
   - Queue one company with `npm run xbrl:compose -- run --rm admin filing discover --cik <CIK>`.
   - Then run one SEC fetch worker (`worker run --job-type fetch_filing`) and parse workers, as its guide describes.
   - Run the SEC fetch worker when no research run is collecting sources. The warehouse's SEC lock covers its own processes only.
3. **Point runs at it.** Set `XBRL_WAREHOUSE_URL=http://127.0.0.1:8080` in `.env.local` and restart the worker.
   - A run then reads the warehouse when it holds the issuer's newest periodic filing by the cutoff.
   - Check which source a run used in its primary source context: `companyFactsOrigin.provider`, and `reason` when it fell back to SEC.
4. **Turn it off.** Unset `XBRL_WAREHOUSE_URL`. Stored runs keep the companyfacts they were built from.

## Adding filings by hand

For markets whose sites can't be read automatically (Indonesia, Taiwan) or publish only PDFs.

- **On the page.** Use "Have the annual report? Add it" under the source line, check the figures shown, then Accept.
- **In bulk.** Put XBRL files or ZIPs in `storage/filings-inbox/<YAHOO SYMBOL>/` (or `FILINGS_INBOX_DIR`), for example `BBCA.JK/instance.zip`, and run `npm run filings:import`. Each file is reported as accepted or rejected with the reason. Files that pass are used at once.

PDF reading needs `pip install -r python/requirements.txt`. Run `npm run db:migrate` after pulling (migrations `0029` to `0033`; `0032` drops the short-lived `filing_files` table, which held only downloads).

## Stored filings

The figures of each filing are kept in Postgres and the filing is not downloaded again ([system](system.md#company-statements-filings-first-then-yahoo-finance)). To read one company again from scratch: `DELETE FROM fundamental_snapshots WHERE symbol = 'WALMEX.MX';` rebuilds the answer from the ledger; delete its rows in `filing_ledger` too (by `source` and `entity_id`) to read its filings again. A container or machine without a persistent Postgres volume loses them.

## Quant page

- **Setup.** The page needs the `quant_snapshots` table: run `npm run db:migrate` after pulling (migration `0025_quant_snapshots`, additive). The written brief needs `quick_briefs` (migration `0028_quick_briefs`, additive).
- **First look-up.** Opening `/quant/<TICKER>` the first time fetches SEC submissions and companyfacts (or warehouse facts) and syncs about six years of daily prices for the ticker, the S&P 500 and its sector ETF. That takes a few seconds; later views that day come from the cache.
- **Refresh.** The page's Refresh button (`?refresh=1`) recomputes and replaces the day's snapshot, at most once every five minutes per ticker; a sooner refresh returns the cached one. If a refresh fails, the page keeps the snapshot it had and shows the error above it.
- **Upstream outages.** SEC unreachable, or a failed price sync with nothing stored, gives 503. A failure of SEC companyfacts, Yahoo's listing check, or the ticker, S&P 500 or sector-ETF price sync gives a snapshot from stored data that isn't cached, so the next look-up retries. Nothing needs clearing afterwards.
- **Clean up.** Reference assets created for look-ups are named `quant-<ticker>` and `benchmark-<etf>`. To drop cached snapshots: `DELETE FROM quant_snapshots;`. Removing reference assets and their bars follows the storage-cleanup procedure.

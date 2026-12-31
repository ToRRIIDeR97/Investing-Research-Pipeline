# Finance port: implementation plan

Bring the useful features of Finance-Apps, pythonfinance, FraudCheck, Stock_Screener and Financial-Dashboard-App into this app.
We port **behaviour, not stack**: everything here is TypeScript, Next.js and Postgres. The source repos sit beside this one
in `/home/user/` and are read-only references. Where a source formula is wrong, this plan says what to do instead.

## 1. Rules for both agents

1. Read `AGENTS.md`, `DESIGN.md`, this plan and `prototype/workshop/finance-port/index.html` first. This Next.js differs from
   what you know: read the relevant guide in `node_modules/next/dist/docs/` before writing routes or pages.
2. **Filings first, Yahoo second.** Company statements come only from `loadFundamentals` (package A2). Never call Yahoo for a
   statement line anywhere else. Prices, FX, index levels and news have no filing source, so they come from Yahoo directly.
3. **Never invent a number.** No fallback constants, synthetic CAPE, fabricated breadth or placeholder scores (the source apps do
   this). A missing input is `null`, shown as "—" with the reason, and is left out of any score, whose weights are renormalised.
4. **No look-ahead.** A signal computed on day t's close trades at day t+1. Fitted settings are judged on data they never saw.
5. Pure maths goes in its own module with unit tests; network and database are injected (`fetchImpl`, `sql`, `now`).
   Tests never touch the network. Include hand-computed expected values, not values copied from the code's own output.
6. Routes follow the house pattern: thin `route.ts`, zod schema, `successResponse` / `handleApiError`, `ApiError(message, status, CODE)`.
   Cap every list and body. Bound concurrency to Yahoo and SEC at 4. Outbound fetches use `fetchCapped`/`timedFetch`. Treat responses as untrusted.
7. UI: use `src/components/kit/kit.tsx`, `ui/primitives`, `Fold`, `InlineLoading`, `CompanyLogo`. Match the template's layout and wording.
   Tokens only, no raw hex. Every view has loading, empty, partial and error states written as sentences. No overflow at 375px.
   Extend the kit only by adding to it; don't change existing props.
8. Stay inside your files (section 5). Contracts, schema and migration `0029_finance_port.sql` are frozen; if one blocks you, stop and report.
9. No subagents, no pushes, no PRs, no CI, no paid model calls. Commit to your branch in small commits, one per package.
   No model identifiers in code or commit messages.
10. If a package can't be done as written, do the rest and say so plainly in your report. A stub presented as done is worse than a gap.

Before each commit: `npx tsc --noEmit`, `npm run lint` (0 errors), and your own tests. At the end: `npm run test:unit` and `npm run build`.

## 2. What already exists (don't rebuild)

PragValue and its DCF, PragTrend (Weinstein stage, trend template, RS, pocket pivots, VCP), Piotroski and Altman (`src/lib/financials/metrics.ts`),
the research backtester, the watchlist, and Yahoo search. The foundation commit added the contracts (`src/lib/fundamentals/contracts.ts`),
tables (`src/db/schema/finance-port.ts`), kit, nav links, and Quality/Timing/Calculator tab stubs on `/quant/[ticker]`.

## 3. Agent A: filings spine, screener, quality, calculator

### A1. Map Yahoo symbols to filing parsers
`src/lib/fundamentals/exchanges.ts`: one table, the only place that knows suffixes. Build `BY_SUFFIX` in `quant/benchmarks.ts` lookups on it or test that the two agree.

| Yahoo suffix | MIC | Country | Filing source | Identifier used to match |
| --- | --- | --- | --- | --- |
| none, `-A`/`-B` class shares | (from SEC) | US | sec | CIK via `resolveSecCik` |
| `.T` | XTKS | JP | edinet | securities code (4 characters; EDINET `secCode` is the code plus a trailing 0) |
| `.KS`, `.KQ` | XKRX, XKOS | KR | dart | 6-digit `stock_code` |
| `.NS`, `.BO` | XNSE, XBOM | IN | nse, then mca | exchange code, ISIN, legal name |
| `.SI` | XSES | SG | acra | legal name |
| `.L .DE .F .PA .AS .BR .MI .MC .LS .ST .CO .HE .OL .VI .IR .AT .WA .PR .BD` | their MICs | EU, UK, NO | esef | LEI, legal name |
| `.HK .SS .SZ .TW .TWO .TO .V .AX .NZ .SW .JK .KL .BK .SA .MX` and any other | their MICs | theirs | none | no parser: Yahoo, saying so |

An issuer on any exchange that is also in the SEC directory **under that exact Yahoo symbol** stays `sec`. Don't guess cross-listings (0700.HK is not TCEHY).

`src/lib/fundamentals/identity.ts`: `resolveIdentity(symbol, { sql, fetchImpl, now })` returns a `SecurityIdentity`.
Order: a stored row with `match = manual`, a fresh stored row (30 days mapped, 1 day otherwise), SEC directory, warehouse exact exchange code,
legal name. Names are normalised (NFKC, case, punctuation, legal suffixes such as plc, AG, SA, KK, Co Ltd). One exact normalised match from the right source
is `mapped`; several, or only a partial match, are `ambiguous` with candidates. Never use an ambiguous match for statements. An upstream failure is not cached as unmapped.
Also resolve in reverse (`symbolsForEntity(source, entityId)`), and store both directions in `security_identities`.

Warehouse side (`services/xbrl/sec-xbrl-warehouse`): EDINET's `secCode` and DART's `stock_code`/`corp_cls` are in the discovery responses but the adapters drop them.
Fill `Company.tickers` and `exchanges` with the **Yahoo form** (`7203.T`, `005930.KS`, `035720.KQ`), only when well formed, so `GET /v1/companies?q=` finds them.
Check that `save company` doesn't wipe tickers when a later record lacks the code. Update its docs and tests; run ruff, mypy and its unit tests if its environment installs (say if it doesn't).

`TICKER_PATTERN` rejects `7203.T`, `005930.KS` and `0700.HK`. Allow a leading digit **only with an exchange suffix**, and up to 12 characters. Check every consumer
(grep it), watchlist error text and asset slugs. `prototype` symbols such as `^GSPC` stay rejected.

API: `GET /api/securities/[symbol]` (identity) and `POST /api/securities/[symbol]` with `{ filing_source, entity_id }` to pick a candidate; accept only one the resolver offers. That sets `manual`.

### A2. `loadFundamentals(symbol, deps): Promise<Fundamentals>` in `src/lib/fundamentals/load.ts`
1. Resolve identity. 2. If mapped to SEC: `loadCompanyFacts` (warehouse, else SEC companyfacts), up to 10 annual and 12 quarterly periods.
3. If mapped to another source: warehouse `/v1/series/{key}?metrics=…` with annual, instant and quarter periods; join instants to flows on period end.
4. The parser **succeeds** when it returns at least one annual period with revenue (or net interest income) and net income, and its newest annual period ended within 18 months.
   Otherwise record a `failed`/`not_available` attempt with a plain reason and use Yahoo.
5. After a parser success, fetch Yahoo only if a code needed by our features is missing in the newest two years. Fill a gap only when currency matches, period ends are within 7 days,
   and revenue and net income agree within 2% for that period. Each filled value keeps `origin: "yahoo"`. Never overwrite a filed value.
6. If both fail, throw `FundamentalsError` with the attempts. A Yahoo outage must not sink a parser success.

One concept map, `src/lib/fundamentals/concepts.ts`: canonical code → us-gaap tags, ifrs-full tags, Yahoo series. Start from `quant/fundamentals.ts`, `yahoo-fundamentals.ts` and the warehouse's
`concept_seed.yml`. Test that every `CanonicalCode` has an entry in each column or an explicit "not published". Reuse the existing amended-filing, unit and duration (annual 350-380 days, quarter 80-100) handling.
Signs follow the contract comment. `free_cash_flow = OCF − capex` only when both exist. `total_debt` = filed total, else current plus long-term, never one part alone passed off as the total.
If the warehouse lacks a code (`ppe_net`, `retained_earnings`, `intangible_assets`), add it to `canonical_metrics.yml` and the seed per `docs/CANONICAL_MAPPING.md`, or leave it to gap filling and report it.
Cache in `fundamental_snapshots` for 24 hours; `refresh` bypasses with a 5-minute floor. API: `GET /api/fundamentals/[symbol]?refresh=1`.

### A3. Connect it to what exists
- `quant/inputs.ts`: non-SEC issuers use the spine, not Yahoo directly; SEC issuers whose companyfacts fail or are empty fall back to Yahoo with a note. Keep the PragValue parity fixtures unchanged. Extend `fundamentals_origin` and the visible notes.
- `financials/load.ts`: when a company isn't an SEC filer, or the SEC has no statements, build the Financials tab from the spine instead of returning `NOT_SEC_FILER`. Show the `SourceNote`. Segments stay SEC-only with a plain sentence.
- Search: one symbol space. `quant/directory.ts` results and the resolver must agree, and warehouse companies with a Yahoo-form ticker are findable.
- Research runs (`research/sources/corpus.ts`): for an issuer with no CIK, add the spine's statements as a source document with origin, accession and period per value. Read the evidence rules first. If this needs a contract change in the pipeline, stop at a written note.

### A4. Quality tab (from FraudCheck)
`src/lib/quality/`: score 0-100, **higher means more red flags**; bands ≤30 Low, ≤60 Medium, ≤80 High, else Severe; levels score 15/45/70/90.

| Check | Formula (annual, average balances where noted) | Low / Medium / High / Severe |
| --- | --- | --- |
| Cash behind profit | OCF / net income | ≥1.0 / ≥0.8 / ≥0.5 / below |
| Free cash behind profit | FCF / net income | ≥0.8 / ≥0.6 / ≥0.3 / below |
| Accruals | (net income − OCF) / **average** total assets | <0 / <5% / <10% / above |
| Receivables against sales | growth gap in points | <5 / <10 / <20 / above |
| Inventory against sales | growth gap in points | <5 / <10 / <20 / above |
| Gross margin | margin fell ≥ **0.5 points** while diluted EPS rose | 15, or 70 when true |
| Capex against depreciation | capex / D&A | ≥1.0 / ≥0.7 / ≥0.4 / below |
| Debt pressure | debt growth − OCF growth, points | <5 / <15 / <30 / above |

Sector checks, weighted 60% against 40% universal; no sector module means universal only. Thresholds are in `FraudCheck/backend/app/scoring/*.py` (banks, oil and gas, software, retail, industrial, REIT).
Fixes: with net income ≤ 0 the two conversion checks and with OCF ≤ 0 any ratio over OCF are "not meaningful"; negative OCF itself is a High flag. Growth needs a positive prior value. Missing checks are excluded; under 4 usable universal checks there is no score.
Banks, insurers and REITs skip inventory, gross margin, capex and conversion checks. Route REIT before retail and industrial; "consumer electronics" is not retail; insurers and exchanges are not banks; utilities are not oil and gas.
API `GET /api/quality/[symbol]`. UI: `quality-tab.tsx` as in the template, plus three `LineChart`s (revenue and net income; OCF and FCF; receivables and inventory), oldest first.

### A5. Calculator tab (BEP calculator, Excel dashboard DCF, Stock_Screener DCF)
`src/lib/calculator/`, pure and running in the browser so sliders are instant:
- DCF: `FCF_t = FCF0(1+g)^t`, `TV = FCF_n(1+tg)/(r−tg)`, equity = EV + cash + short-term investments − total debt, per share on the newest share count. Require `r − tg ≥ 1 point`. Negative FCF0: say a cash-flow value isn't meaningful; offer the break-even model.
- Defaults: g = median yearly FCF growth clamped 3-30%, else revenue growth; r 10%, tg 2.5%, 10 years. Bear, base and bull: g ∓ 0.75σ (at most 10 points).
- Reverse DCF (bisect the growth that gives today's price), sensitivity grid (r ±1, ±2; tg ±0.5), Monte Carlo (1,000 draws, **seeded**, show the 10th, 50th and 90th).
- Break-even: revenue growth and margin path to a target operating margin; first profitable year; cash runway from actual free cash burn; dilution isn't modelled and the UI says so.
- Own-history multiples: P/E, P/FCF, P/B, P/S at mean and ±1σ of 5 years of year-end multiples applied to the latest figure; skip non-positive years.
- Peers: user types up to 8 symbols; medians of EV/EBITDA .30, EV/Revenue .25, P/E .20, P/S .15, P/B .10, renormalised; outliers by 1.5 IQR when more than 3 peers.
- Currency: if statements and listing differ, convert at Yahoo's `{FROM}{TO}=X` and say so with the rate and date. If FX is missing, show no per-share value. Handle GBp, ZAc and ILA with `listingUnit`.

### A6. Screener and Compare (Stock_Screener, Stock Turnaround)
`src/lib/screener/` and `/screener` with Screen and Compare views in the URL (`?view=compare&symbols=A,B`).
- Universe: the user's watchlist, holdings, researched assets and anything they add (paste up to 200 symbols), plus a "S&P 500" list read from a checked-in, dated CSV built from `Finance-Apps/.../Stock Turnaround` lists after checking it. No scraping at request time.
- Refresh runs in small batches the page drives (`POST /api/screener/refresh`, ≤10 symbols a call, bounded concurrency), writing `screener_rows`; failures are stored per row. Rows show their age.
- Metrics from the spine and prices: market cap, P/E, P/S, P/B, EV/EBITDA, P/FCF, PEG, dividend yield, payout, ROE, ROIC (NOPAT at the actual tax rate, else 21%), gross/operating/net/FCF margin, D/E, current ratio, interest cover, revenue and EPS growth, SBC/revenue, buyback yield, beta, 52-week position, quality score.
- Score 0-5: percentile within the universe (within sector when it has ≥10), sub-scores valuation .20, growth .15, profitability .15, health .15, management .125, dividends .125. Analyst .10 has no free source, so drop it and renormalise. Negative P/E, PEG, P/FCF and EV/EBITDA rank **worst**. Zero is a value, not missing. Under 5 companies: no score.
- One rule format everywhere: `{ metric, op: "gte" | "lte" | "between", value, value2? }`, zod-validated, metric names whitelisted. Presets are the seven in `Stock_Screener/backend/app/services/seed_presets.py` plus "Turnarounds" (reads B2's exported function; until it is merged, leave the preset out).
- Server-side sort and paging, saved screens (create, rename, delete), CSV of **all** matches with formula-injection escaping. Compare 2-5 companies, navy on the better value, lower-is-better handled.

## 4. Agent B: indicators, timing, markets, portfolio

### B1. Shared maths, `src/lib/indicators/`
SMA, EMA (seeded with the first SMA), Wilder RSI (100 when there are no losses, 50 when flat), MACD 12/26/9, ATR (Wilder), Bollinger 20/2 (sample σ), Donchian, choppiness, OBV, ROC, percentile rank, SuperTrend 14/3. Output aligns with input; `null` during warm-up.
`src/lib/indicators/performance.ts`, the **one** definition for every screen: CAGR (365.25 days), volatility (√252 on trading-day series; crypto-only √365), Sharpe = √ann × mean(excess) / sample σ with rf an input (default 0, stated in the UI), Sortino, max drawdown, Calmar, win rate per round trip after fees, profit factor.
OHLC: check whether stored bars carry open, high and low on the same split basis as close before using ATR. Adjust all four.

### B2. Timing tab (bottom predictor, Bottom Detector, Stock Turnaround)
`src/lib/timing/`:
- Falls: declines of ≥10% from a running high, each ending on a 5% rebound. "Usual fall" averages only **completed** falls before today. Depth score = `min(100, current fall / usual fall × 100)`; none when fewer than 3 past falls or the current fall is under 10%.
- Top warning 0-100: RSI .30, MACD .25, Bollinger .20, volume .15, 20-day run .10, with the bands in `Finance-Apps/.../bottom_predictor/main.py`.
- Consolidation and breakout formulas from `Stock Turnaround/src/analysis/{consolidation,breakout}.py`, with **2+ years** of bars so the 252-day percentiles work. Turnaround score .40 base, .25 RSI, .20 volume, .15 decline, using the 3-month decline instead of the 1-day one.
- Patterns: double bottom, inverse head and shoulders, bullish divergence, capitulation. A swing low needs 5 later bars, so date the signal on its **confirmation** bar. Merge duplicates.
- Export `turnaround(bars): { score: number | null; label: string; asOf: string }` for the screener.
API `GET /api/timing/[symbol]`; fill `timing-tab.tsx`. Wording describes history; it never tells the reader to buy or sell.

### B3. Markets page (Market Trend, Bottom Detector dashboard, Finance News App)
`src/lib/markets/`, `/markets` with Overview, Compare and News.
- Overview: 8 indices (^GSPC ^DJI ^IXIC ^FTSE ^GDAXI ^N225 ^HSI 000001.SS), 11 sector ETFs (XLC XLY XLP XLE XLF XLV XLI XLB XLRE XLK XLU), last, day, 3-month, 1-year, distance from the true 52-week high. Heat grid from real returns.
- Regime: EMA30 − EMA60 against ±0.30 × ATR60 on ^GSPC → rising, falling or sideways, with the date it began.
- Low-point gauge: VIX .35, put/call .25, CAPE .25, P/B .15; green 100, yellow 70, red 30 with the thresholds in `Bottom_Detector(Complete0/src/indicators.py`. Use only readings with a real source (VIX from Yahoo; others only if a stable free source is reachable, else "not available"). Under 2 readings: show the readings, no score.
- Compare up to 8 symbols: rebased, % and absolute lines, volatility, Sharpe, worst fall, correlation. Align by **date** (inner join, drop pairs under 60 shared days).
- News: Yahoo Finance search news and RSS for a symbol or the market. Dedupe by URL and title similarity > .85, importance from source, recency and company mentions, matching tickers as whole words from our own symbol list. Show headline, publisher, time and link only; http(s) links only, no HTML rendering, no sentiment score.
Cache in memory 15 minutes with a bounded map.

### B4. Portfolio (Financial-Dashboard-App)
`src/lib/portfolio/`, `/portfolio` with Holdings, Allocation, Strategy tests and Activity (`?tab=`).
- Money is decimal strings end to end; compute with scaled `bigint` (8 places) and round to cents half away from zero at the end. Never sum floats.
- Worth = quantity × price × rate; gain = worth − cost at today's rate, only when every included holding has a cost and a rate. Holdings without a price or rate are listed as "not counted", never as 0.
- Buying more: new average = (old quantity × old cost + added × paid) / new quantity; unknown stays unknown.
- Prices from Yahoo for the exact symbol; the quote's currency must match the holding (GBp etc. via `listingUnit`), else say so. A manual price wins when `priced_on` is the quote's day or later. FX from Yahoo, then frankfurter.dev, and the UI names which.
- Every write goes through one function that locks, applies, records before/after in `portfolio_events`, and supports undo of the newest event that isn't undone. Refuse an undo that would overwrite a later change.
- CSV import (≤500 rows, comma or semicolon, decimal comma, preview then confirm, all or nothing) and export (escape formulas), JSON backup and restore. Daily snapshot on view, one a day per currency, skipped when anything isn't counted; the chart says it includes money added or taken out.
- Hide-amounts toggle. Reporting currency choice (at least SGD USD EUR GBP AUD MYR HKD CAD CHF IDR JPY CNY INR), kept in localStorage.

### B5. Allocation (Portfolio Allocation apps)
`src/lib/allocation/`: base mix of up to 8 symbols plus cash, regime shifts per symbol for rising, falling and sideways, monthly, quarterly or yearly rebalancing, 5 bps cost on turnover/2, proxy and years.
Weights = max(0, base + shift), normalised. The regime at close t sets weights from t+1. Trim to dates where every asset has prices and indicators are warm; **no back-fill**. Compare with the fixed mix and ^GSPC.
Optimiser: walk-forward only. Fit shifts on a 5-year window (seeded random search, bounded to ±0.5 and to a time budget), apply to the next year, roll. Report only the joined out-of-sample result, next to the unfitted settings. Default symbols VOO, SCHD, QQQ and ETH-USD are editable examples, not advice.

### B6. Strategy tests (backtester 2.0, indicator bot, backtester v1)
`src/lib/strategies/`: long or flat, position from the prior close, 10 bps per change of position (editable). Strategies: SMA cross, EMA cross 10/50, RSI 30/70, MACD, two-of-three consensus, BMSB 30/70 with ATR50 × 0.3, SuperTrend with EMA200, Markov up/down states (N = 3, buy at ≥ .55, transition counts from **past data only**).
Show against buy and hold: CAGR, Sharpe, worst fall, round trips, win rate, time invested, equity lines, and today's signal. Optional grid search splits 70/30 by date and shows both parts side by side, saying which was used for choosing.
Yahoo gives about 6 stored years by default; fetch longer for this if the provider allows it and state the real range.

### B7. Alerts (Stock_Screener)
`src/lib/alerts/`, a card on the watchlist section: price, day change, P/E, RSI or score above or below a number. One shot; switching it on again re-arms it. Checked when Home or Quant opens (at most every 15 minutes per symbol) and by `npm run monitor:check` as a free, read-mostly step. Triggered alerts show on Home until dismissed. Fundamental metrics read `screener_rows`; when there is no row, say so.

## 5. File ownership

| Agent A | Agent B |
| --- | --- |
| `src/lib/{fundamentals,quality,calculator,screener}/**`, `src/app/screener/**`, `src/app/api/{securities,fundamentals,quality,screener,screens}/**`, `src/components/screener/**`, `quant/{quality,calculator}-tab.tsx` | `src/lib/{indicators,timing,markets,portfolio,allocation,strategies,alerts}/**`, `src/app/{markets,portfolio}/**`, `src/app/api/{markets,news,timing,portfolio,allocation,strategies,alerts}/**`, `src/components/{markets,portfolio,alerts}/**`, `quant/timing-tab.tsx` |
| `src/lib/quant/**`, `src/lib/financials/**`, `src/lib/market-data/company-search.ts`, `src/lib/research/sources/**`, `services/xbrl/**` | `src/lib/market-data/{price-history,price-series,providers}` (additive only), `src/components/watchlist/**`, `src/app/page.tsx`, `scripts/monitor-check.ts` |

Agent B needs no statements except through `screener_rows`. The lead merges both branches, then updates `docs/system.md`, `docs/architecture.md`, `docs/security.md`, `DESIGN.md`, diagrams and the docs lock.

## 6. Not ported, and why

- Live order bots (HTX): unfinished, trade real money, and outside a research tool.
- The Keras direction model: its threshold was picked on test data. No Markov model exists behind its name; the real Markov strategy is in B6.
- AI-written dashboard sections and custom trackers: running model-written JavaScript in the app needs its own origin and a security review.
- The portfolio chat assistant and screenshot import: they need paid model calls. B4's validated write function is the seam to add them later.
- JWT login, Redis, Prometheus, websockets, face unlock, iCloud, the iOS widget: replaced by this app's own auth and database, or iOS-only.
- Country risk scores (hardcoded inputs), OpenBB scripts (broken), COE forecasting (a plan with no code), legacy budgeting.

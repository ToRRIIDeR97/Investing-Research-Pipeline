# Country parsers: phase 2 of the finance port

Give the markets phase 1 left on Yahoo a filing reader. The rules in section 1 of `plan.md` still bind, above all: filings first, Yahoo second, never invent a number.
Contracts, `statement_documents` and migration `0030` are written and frozen.

## What was found (live, 27 December 2026)

| Market | Source | Result |
| --- | --- | --- |
| Brazil `.SA` | CVM open data: `https://dados.cvm.gov.br/dados/CIA_ABERTA/DOC/{DFP,ITR,FCA}/DADOS/{dfp,itr,fca}_cia_aberta_{YYYY}.zip` | Works. CSV, `;`, windows-1252. Petrobras 2025: account 3.01 revenue 497,549,000 (`ESCALA_MOEDA` MIL). FCA `valor_mobiliario` maps PETR3/PETR4 (`Codigo_Negociacao`) to the CNPJ. robots.txt: crawl delay 10 s, `/api/` disallowed |
| Taiwan `.TW .TWO` | `https://mopsov.twse.com.tw/server-java/t164sb01?step=1&CO_ID=2330&SYEAR=2025&SSEASON=4&REPORT_ID=C` | Works **with an honest User-Agent; a browser-like one is refused**. big5 iXBRL, 1,330 facts for 2330, mostly `ifrs-full`. Revenue 3,809,054,272 (scaled). `t203sb02` offers quarterly ZIPs of every company |
| China `.SS .SZ` | `https://www.cninfo.com.cn/data20/financialData/{getIncomeStatement,getBalanceSheets,getCashFlowStatement}?scode=600519&sign=1` | Works for both exchanges. Five years, Chinese labels, unit 10,000 CNY |
| Hong Kong `.HK` | `https://www1.hkexnews.hk/ncms/script/eds/activestock_sehk_e.json` (code to id), `/search/titleSearchServlet.do` with `t1code=40000&t2code=40100` | Works. Finds annual report PDFs; Tencent's 2025 statements have a clean text layer (pages 130-140) |
| Indonesia `.JK` | idx.co.id | Bot check. Don't bypass: inbox |
| Mexico `.MX` | bmv.com.mx | Redirects to a maintenance page. Inbox |
| Australia `.AX` | asx.com.au | A terms page comes before each PDF. Don't accept it for the user: upload |
| Canada, Switzerland, Malaysia, Thailand, New Zealand | no free official structured source found | SEC cross-listing, then upload |

Fetch politely everywhere: the app's honest User-Agent, one request at a time per host, respect robots.txt and crawl delay, cache, no cookies, challenges or terms pages worked around. A refusal is a plain `failed` attempt, then Yahoo.

## Shape

`src/lib/fundamentals/readers/index.ts`, one interface every reader implements:

```ts
export type FilingReader = {
  source: FilingSource;
  origin: "exchange_filing" | "report_pdf";
  identify(symbol: string, deps: ReaderDeps): Promise<{ entity_scheme: SecurityIdentity["entity_scheme"]; entity_id: string; name: string } | null>;
  read(identity: SecurityIdentity, deps: ReaderDeps): Promise<Statements & { documents: { key: string; title: string; url: string | null }[] }>;
};
```

`exchanges.ts` lists sources per suffix in order. The resolver and loader try, in order: the exchange's own reader, a SEC cross-listing, an accepted document (inbox or upload), then Yahoo; each failure is an attempt with a reason.
Exact exchange codes identify the company, so no name guessing for CVM, TWSE, CNINFO, HKEX, IDX. Every reader maps to canonical codes in its own table, checked by a test, keeps the source label in `concept`, applies the scale, follows the contract's signs, and sets the reporting currency from the filing (Tencent reports CNY).
Every reader runs `checkStatements` (package D1) and drops a period that fails.

## Agent A: direct sources and cross-listings

- **C1 Registry and SEC cross-listing.** The interface, wiring in identity, load and search, `SourceNote` wording. For `.TO .V .AX .SW .HK .MX .SA .TW .JK .NZ .L` and the EU suffixes, link to an SEC filer only when the normalised legal name matches exactly one SEC issuer **and** that issuer's submissions show a 10-K, 20-F or 40-F and an address or incorporation in the listing's country. A miss is not an error.
  Verify RY.TO, SHOP.TO, BHP.AX, NOVN.SW; and that an unrelated same-name company isn't linked. Per-share values use ordinary shares, not depositary receipts: check NOVN and one ADR with a ratio other than 1.
- **C2 Brazil.** Read ZIP entries in Node without a new dependency (central directory plus `zlib.inflateRaw`; cap entry and total size, reject path tricks). Prefer consolidated (`_con_`) over individual, highest `VERSAO`, `ORDEM_EXERC` ÚLTIMO for each year (or PENÚLTIMO to extend by one). Map by `CD_CONTA` for fixed accounts and by normalised `DS_CONTA` otherwise; banks and insurers use other charts of accounts, so test ITUB4 as well as PETR4, VALE3. ITR holds both quarter and year-to-date rows: choose by dates. Cache the filtered company rows, not the ZIP; never hold more than one ZIP in memory.
- **C3 China.** The three endpoints with Chinese labels, 10,000 CNY. Values that are missing stay missing. Cross-check Moutai and Midea against Yahoo, and a bank (600036.SS). Note in code that this is the disclosure site's own web endpoint, not a documented API, so a changed shape must fail cleanly.

## Agent B: iXBRL, inbox, PDF

- **D1 Checks**, `src/lib/fundamentals/readers/checks.ts`: assets = liabilities + equity including minorities (0.5%); revenue − cost = gross profit when all three exist; subtotals don't exceed totals; revenue and total assets are positive; both years present are plausible (no 1,000× jump, which means a scale error). Returns named checks with pass, fail or not applicable. A period needs the balance check to pass, and nothing to fail.
- **D2 iXBRL reader**, `readers/ixbrl.ts` with cheerio: contexts, units, scale, sign, nil, continuation, `format` number styles, big5 and UTF-8; plain XBRL instances too. Ignore facts with dimensions. No external entities or remote schema loads; size caps.
- **D3 Taiwan.** Consolidated first (`REPORT_ID=C`), then individual (`A`). A Q4 filing carries two years, so read every other year. Verify 2330.TW, 2454.TW, a bank (2881.TW) and one `.TWO`. Pages without XBRL (before 2019) are skipped.
- **D4 Inbox** for Indonesia and Mexico, and any other XBRL file: `FILINGS_INBOX_DIR` (default `storage/filings-inbox`, git-ignored) with `<YAHOO_SYMBOL>/*.zip|*.xbrl|*.xml|*.html`; `npm run filings:import` reads new files, matches the instance's entity or code to the folder's symbol and refuses a mismatch. Safe unzip shared with C2 (agree on `readers/zip.ts`: Agent A writes it first thing in C1). Test with synthetic files shaped like the 2020 IDX taxonomy, and say that no real IDX or BMV file was tested.
- **D5 PDF reader**, `python/parsers/statement_pdf.py` run like the Docling parser, with pdfplumber on the text layer: find the consolidated income statement, balance sheet and cash flow by heading (skip contents, audit report, notes, five-year summary and parent-only statements), read year columns, unit and currency ("RMB'Million", "HK$'000", "US$m"), brackets as negatives, note-number columns, wrapped labels, statements over two pages. English labels map through a table. No model calls and no guessing: an unmatched label is ignored. Docling only when a page has no usable text and Docling is installed; otherwise reject with a reason. Time, page (600) and size (40 MB) limits; treat the file as hostile.
- **D6 Hong Kong.** Stock code to id, latest two or three annual reports, D5, D1. Store in `statement_documents`, accepted or rejected, so a report is read once per `reader_version`. The first read is slow: do it in the background with progress and show Yahoo figures meanwhile, labelled. Verify at least 0700, 0005 (bank), 0388, 1299 (insurer), 2388, 0016, 9988 and 0941 against Yahoo, and report the accept rate honestly. Prefer rejecting to accepting a wrong number.
- **D7 Upload.** `POST /api/fundamentals/[symbol]/documents` (PDF or XBRL; raise the body cap for this route only, check magic bytes, same-origin) and DELETE. UI: under the `SourceNote` when a company is on Yahoo, "Have the annual report? Add it" opens a small panel showing the figures read, the checks and Accept or Discard. Nothing is used before Accept. This covers Australia, Malaysia, Switzerland, Thailand, New Zealand and Canada.

## Ownership

Agent A: `readers/{index,zip,cvm,cninfo,sec-cross-listing}.ts`, `identity.ts`, `load.ts`, `exchanges.ts`, search. Agent B: `readers/{checks,ixbrl,twse,hkex,inbox,documents}.ts`, `python/parsers/**`, `scripts/filings-import.ts`, the documents route and panel, `src/proxy.ts` only for the body cap.
Agent B registers readers by exporting `twseReader`, `hkexReader` and `documentReader`; Agent A's registry imports those names, and the lead joins them at merge.

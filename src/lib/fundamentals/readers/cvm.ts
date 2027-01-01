// Brazil: the securities regulator's open data (dados.cvm.gov.br). ZIPs of semicolon CSVs holding every listed company.
import { fetchCapped } from "@/lib/net";
import { heldFilings, sqlLedger, type FilingLedger } from "@/lib/research/history/filing-ledger";
import type { CanonicalCode, FundamentalValue } from "../contracts";
import { daysApart, periodsFrom, ANNUAL_LIMIT, QUARTER_LIMIT, type Statements } from "../periods";
import { checkStatements, type BalanceTotals } from "./checks";
import { READER_USER_AGENT, ReaderError, type FilingReader, type ReaderDeps, type ReaderDocument } from "./index";
import { zipEntries } from "./zip";

const BASE = "https://dados.cvm.gov.br/dados/CIA_ABERTA/DOC";
/** robots.txt asks for ten seconds between requests. */
const CRAWL_DELAY_MS = 10_000;
const KEEP_MS = 24 * 3_600_000;
const MAX_ZIP = 120 * 1024 * 1024;
/** A year of quarterly reports unpacks to over 1 GB; only the entries asked for are ever unpacked, one at a time. */
const CVM_LIMITS = { maxEntries: 100, maxEntryBytes: 300 * 1024 * 1024, maxTotalBytes: 3 * 1024 * 1024 * 1024 };

type Row = Record<string, string>;

let last = 0;
let queue: Promise<unknown> = Promise.resolve();
/** One request at a time, spaced as asked. The body is null for a year that isn't published yet. */
async function download(url: string, deps: ReaderDeps, since?: string): Promise<{ body: Buffer; modified: string } | "unchanged" | null> {
  const run = async () => {
    if (!deps.fetchImpl) await new Promise((r) => setTimeout(r, Math.max(0, last + CRAWL_DELAY_MS - Date.now())));
    const fetchImpl = deps.fetchImpl ?? ((u: string, i?: RequestInit) => fetchCapped(u, i, { timeoutMs: 120_000, maxBytes: MAX_ZIP }));
    try {
      const response = await fetchImpl(url, { headers: { "User-Agent": READER_USER_AGENT, ...(since ? { "If-Modified-Since": since } : {}) } });
      if (response.status === 404) return null;
      if (since && response.status === 304) return "unchanged" as const;
      if (!response.ok) throw new Error(`CVM returned ${response.status}`);
      return { body: Buffer.from(await response.arrayBuffer()), modified: response.headers.get("last-modified") ?? "" };
    } finally { last = Date.now(); }
  };
  const next = queue.then(run, run);
  queue = next.catch(() => undefined);
  return next;
}

/**
 * Rows of one CSV entry, keeping only the lines that hold `needle` so other companies are never parsed. Lines are found
 * in the bytes and decoded one by one: a file is up to 300 MB, and a row cut from its text would keep all of it in memory.
 */
export function csvRows(file: Buffer, needle: string | null): Row[] {
  const decoder = new TextDecoder("windows-1252"), feed = 0x0a, ascii = needle && !/[^\x20-\x7e]/.test(needle) ? Buffer.from(needle, "latin1") : null;
  const lineEnd = (from: number) => { const at = file.indexOf(feed, from); return at < 0 ? file.length : at; };
  const line = (from: number, to: number) => decoder.decode(file.subarray(from, to < file.length && to > from && file[to - 1] === 0x0d ? to - 1 : to));
  const first = lineEnd(0), head = line(0, first).split(";");
  const out: Row[] = [];
  for (let start = first + 1; start < file.length;) {
    if (ascii) {
      const hit = file.indexOf(ascii, start);
      if (hit < 0) break;
      start = Math.max(start, file.lastIndexOf(feed, hit) + 1);
    }
    const end = lineEnd(start), text = line(start, end);
    start = end + 1;
    if (!text || (needle && !text.includes(needle))) continue;
    const cells = text.split(";");
    out.push(Object.fromEntries(head.map((name, n) => [name, cells[n] ?? ""])));
  }
  return out;
}

// Only filtered rows are kept, never an archive. Tests inject a fetch and get no cache.
const cache = new Map<string, { at: number; value: unknown }>();
async function remembered<T>(key: string, deps: ReaderDeps, work: () => Promise<T>): Promise<T> {
  if (deps.fetchImpl) return work();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < KEEP_MS) return hit.value as T;
  const value = await work();
  if (cache.size >= 100) cache.delete(cache.keys().next().value!);
  cache.set(key, { at: Date.now(), value });
  return value;
}

type Listing = { code: string; cnpj: string; cvmCode: string; name: string };

/** The registration form (FCA) says which company trades under a code. */
export function listingsFrom(zip: Buffer, code: string): Listing | null {
  const entries = zipEntries(zip, CVM_LIMITS);
  const file = (part: string) => entries.find((e) => new RegExp(`^fca_cia_aberta_${part}_\\d{4}\\.csv$`).test(e.name))?.read();
  const securities = file("valor_mobiliario"), general = file("geral");
  if (!securities || !general) throw new Error("CVM's registration file has an unexpected shape");
  const found = csvRows(securities, `;${code};`).filter((r) => r.Codigo_Negociacao?.trim().toUpperCase() === code);
  const row = found.find((r) => !r.Data_Fim_Negociacao) ?? found[0];
  if (!row) return null;
  const company = csvRows(general, row.CNPJ_Companhia).find((r) => r.CNPJ_Companhia === row.CNPJ_Companhia);
  return company?.Codigo_CVM ? { code, cnpj: row.CNPJ_Companhia, cvmCode: company.Codigo_CVM, name: row.Nome_Empresarial } : null;
}

async function yearly(kind: "FCA" | "DFP" | "ITR", year: number, deps: ReaderDeps) {
  const got = await download(archiveUrl(kind, year), deps);
  return got && got !== "unchanged" ? got.body : null;
}

const archiveUrl = (kind: string, year: number) => `${BASE}/${kind}/DADOS/${kind.toLowerCase()}_cia_aberta_${year}.zip`;

type Kept = { modified: string; filing: Filing | null };

/** One company's figures from a yearly archive, kept in the ledger. The archive is downloaded again only when CVM has changed it. */
export async function keptFiling(kind: "DFP" | "ITR", year: number, code: string, deps: ReaderDeps, ledger: FilingLedger | null): Promise<{ filing: Filing | null } | null> {
  const key = `${kind}:${year}`;
  const held = ((await heldFilings(ledger, "cvm", code)).find((e) => e.key === key)?.values ?? null) as Kept | null;
  // Reports for a year are refiled for some time after it, then settle.
  if (held && year <= deps.now.getUTCFullYear() - 3) return held;
  let got: Awaited<ReturnType<typeof download>>;
  try { got = await download(archiveUrl(kind, year), deps, held?.modified || undefined); }
  catch (error) { if (held) return held; throw error; }
  if (got === "unchanged") return held;
  if (!got) return held;
  const filing = filingFrom(got.body, code);
  const newest = filing?.documents.map((d) => d.DT_RECEB).filter(Boolean).sort().at(-1) ?? null;
  await ledger?.add("cvm", code, [{ key, form: kind, filed: newest, values: { modified: got.modified, filing } satisfies Kept }]).catch((error) => console.warn("CVM figures could not be stored:", error instanceof Error ? error.message : error));
  return { filing };
}

async function listing(symbol: string, deps: ReaderDeps): Promise<Listing | null> {
  const code = symbol.replace(/\.SA$/, "");
  return remembered(`fca|${code}`, deps, async () => {
    const year = deps.now.getUTCFullYear();
    const zip = (await yearly("FCA", year, deps)) ?? (await yearly("FCA", year - 1, deps));
    if (!zip) throw new Error("CVM's registration file isn't there");
    return listingsFrom(zip, code);
  });
}

/** One company's rows from a DFP or ITR archive, consolidated where it files them. */
export type Filing = {
  documents: Row[];
  income: Row[];
  assets: Row[];
  liabilities: Row[];
  cash: Row[];
  capital: Row[];
};

export function filingFrom(zip: Buffer, cvmCode: string): Filing | null {
  const entries = zipEntries(zip, CVM_LIMITS);
  const needle = `;${cvmCode};`;
  const read = (pattern: RegExp, find: string) => {
    const entry = entries.find((e) => pattern.test(e.name));
    return entry ? csvRows(entry.read(), find) : [];
  };
  const documents = read(/^(dfp|itr)_cia_aberta_\d{4}\.csv$/, needle).filter((r) => r.CD_CVM === cvmCode);
  if (!documents.length) return null;
  const statement = (name: string) => {
    const of = (scope: "con" | "ind") => read(new RegExp(`_${name}_${scope}_\\d{4}\\.csv$`), needle).filter((r) => r.CD_CVM === cvmCode);
    const consolidated = of("con");
    return consolidated.length ? consolidated : of("ind");
  };
  const indirect = statement("DFC_MI");
  return {
    documents,
    income: statement("DRE"),
    assets: statement("BPA"),
    liabilities: statement("BPP"),
    cash: indirect.length ? indirect : statement("DFC_MD"),
    capital: read(/_composicao_capital_\d{4}\.csv$/, documents[0].CNPJ_CIA).filter((r) => r.CNPJ_CIA === documents[0].CNPJ_CIA),
  };
}

const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
const depth = (code: string) => code.split(".").length;
const amount = (row: Row) => {
  const v = Number(row.VL_CONTA);
  if (!row.VL_CONTA || !Number.isFinite(v)) return null;
  // Earnings per share are in reais whatever scale the statement uses.
  return row.CD_CONTA.startsWith("3.99") || row.ESCALA_MOEDA !== "MIL" ? v : v * 1000;
};

/** Later versions of a filing replace earlier ones. */
function latest(rows: Row[]): Row[] {
  const versions = new Map<string, number>();
  for (const r of rows) versions.set(r.DT_REFER, Math.max(versions.get(r.DT_REFER) ?? 0, Number(r.VERSAO)));
  return rows.filter((r) => Number(r.VERSAO) === versions.get(r.DT_REFER));
}

type Line = { code: CanonicalCode; value: number; concept: string };
const line = (code: CanonicalCode, value: number, row: Row): Line => ({ code, value, concept: `cvm:${row.CD_CONTA} ${row.DS_CONTA}` });
function summed(code: CanonicalCode, rows: Row[], sign = 1): Line[] {
  const known = rows.filter((r) => amount(r) !== null);
  if (!known.length) return [];
  return [{ code, value: sign * known.reduce((s, r) => s + amount(r)!, 0), concept: `cvm:${known.map((r) => r.CD_CONTA).join("+")} ${known[0].DS_CONTA}` }];
}

/** The lines of one period's rows of one statement. */
function incomeLines(rows: Row[], shareClass: "ON" | "PN" | null): Line[] {
  const out: Line[] = [];
  const find = (test: (name: string, r: Row) => boolean) => rows.find((r) => test(plain(r.DS_CONTA), r) && amount(r) !== null);
  const take = (code: CanonicalCode, row: Row | undefined, sign = 1) => { if (row) out.push(line(code, sign * amount(row)!, row)); };
  const top = rows.find((r) => r.CD_CONTA === "3.01");
  const bank = !!top && /intermediacao financeira/.test(plain(top.DS_CONTA));
  if (bank) {
    // Banks use another chart: interest income less interest expense is the only top line with a clear meaning.
    // Interest income sits under 3.01 and interest expense under 3.02; some filers also list an empty expense line under 3.01.
    const earned = find((n, r) => r.CD_CONTA.startsWith("3.01.") && /^receitas? (de|com) juros/.test(n));
    const paid = find((n, r) => r.CD_CONTA.startsWith("3.02.") && /^despesas? (de|com) juros/.test(n));
    if (earned && paid) out.push({ code: "net_interest_income", value: amount(earned)! + amount(paid)!, concept: `cvm:${earned.CD_CONTA}+${paid.CD_CONTA} net interest income` });
    take("interest_expense", paid, -1);
    take("provision_for_credit_losses", find((n) => /perda.*credito esperada.*operacoes de credito|provisao para creditos de liquidacao/.test(n)), -1);
  } else {
    take("revenue", top);
    take("cost_of_revenue", find((n, r) => r.CD_CONTA === "3.02" && /custo/.test(n)), -1);
    take("gross_profit", find((n, r) => r.CD_CONTA === "3.03" && n === "resultado bruto"));
    out.push(...summed("selling_general_administrative", rows.filter((r) => /^despesas (com vendas|gerais e administrativas)$/.test(plain(r.DS_CONTA))), -1));
    take("operating_income", find((n) => /^resultado antes do resultado financeiro/.test(n)));
    take("interest_expense", find((n) => n === "despesas financeiras"), -1);
  }
  take("income_tax_expense", find((n, r) => depth(r.CD_CONTA) === 2 && /^imposto de renda e contribuicao social sobre o lucro/.test(n)), -1);
  take("net_income", find((n) => /^atribuido a socios da empresa controladora/.test(n)) ?? find((n, r) => depth(r.CD_CONTA) === 2 && /^lucro.*prejuizo.*(do periodo|consolidado)/.test(n)));
  if (shareClass) {
    const eps = (parent: string) => rows.find((r) => r.CD_CONTA.startsWith(`${parent}.`) && plain(r.DS_CONTA) === shareClass.toLowerCase() && amount(r));
    take("basic_eps", eps("3.99.01"));
    take("diluted_eps", eps("3.99.02"));
  }
  return out;
}

function balanceLines(assets: Row[], liabilities: Row[]): { lines: Line[]; totalEquity: number | null } {
  const out: Line[] = [];
  const find = (rows: Row[], pattern: RegExp, deepest = 3) => rows.find((r) => depth(r.CD_CONTA) <= deepest && pattern.test(plain(r.DS_CONTA)) && amount(r) !== null);
  const take = (code: CanonicalCode, row: Row | undefined) => { if (row) out.push(line(code, amount(row)!, row)); };
  take("total_assets", assets.find((r) => r.CD_CONTA === "1"));
  take("total_current_assets", find(assets, /^ativo circulante$/, 2));
  take("cash_and_equivalents", find(assets, /^caixa e equivalentes de caixa$/));
  take("short_term_investments", assets.find((r) => r.CD_CONTA === "1.01.02" && plain(r.DS_CONTA) === "aplicacoes financeiras"));
  take("accounts_receivable", assets.find((r) => r.CD_CONTA === "1.01.03" && plain(r.DS_CONTA) === "contas a receber"));
  take("inventory", find(assets, /^estoques$/));
  take("ppe_net", find(assets, /^imobilizado$/));
  const intangible = find(assets, /^intangivel$/);
  if (intangible) {
    const goodwill = assets.find((r) => r.CD_CONTA.startsWith(`${intangible.CD_CONTA}.`) && /goodwill|^agio/.test(plain(r.DS_CONTA)) && amount(r));
    take("goodwill", goodwill);
    out.push(line("intangible_assets", amount(intangible)! - (goodwill ? amount(goodwill)! : 0), intangible));
  }
  take("accounts_payable", liabilities.find((r) => r.CD_CONTA === "2.01.02" && plain(r.DS_CONTA) === "fornecedores"));
  take("current_debt", liabilities.find((r) => r.CD_CONTA === "2.01.04" && /^emprestimos e financiamentos/.test(plain(r.DS_CONTA))));
  take("long_term_debt", liabilities.find((r) => r.CD_CONTA === "2.02.01" && /^emprestimos e financiamentos/.test(plain(r.DS_CONTA))));
  take("total_current_liabilities", find(liabilities, /^passivo circulante$/, 2));

  const top = liabilities.filter((r) => depth(r.CD_CONTA) === 2 && r.CD_CONTA.startsWith("2."));
  const equity = top.find((r) => /^patrimonio liquido/.test(plain(r.DS_CONTA)));
  const totalEquity = equity ? amount(equity) : null;
  if (equity && totalEquity !== null) {
    out.push(...summed("total_liabilities", top.filter((r) => r !== equity)));
    const minority = liabilities.find((r) => r.CD_CONTA.startsWith(`${equity.CD_CONTA}.`) && /nao controladores/.test(plain(r.DS_CONTA)));
    out.push(line("stockholders_equity", totalEquity - (minority ? amount(minority) ?? 0 : 0), equity));
    const retained = liabilities.filter((r) => r.CD_CONTA.startsWith(`${equity.CD_CONTA}.`) && /^(reservas de lucros|lucros.prejuizos acumulados)$/.test(plain(r.DS_CONTA)));
    out.push(...summed("retained_earnings", retained));
  }
  return { lines: out, totalEquity };
}

function cashLines(rows: Row[]): Line[] {
  const out: Line[] = [];
  const total = rows.find((r) => r.CD_CONTA === "6.01" && amount(r) !== null);
  if (total) out.push(line("operating_cash_flow", amount(total)!, total));
  const under = (parent: string) => rows.filter((r) => r.CD_CONTA.startsWith(`${parent}.`) && amount(r) !== null);
  const named = (parent: string, pattern: RegExp, keep: (v: number) => boolean = () => true) => under(parent).filter((r) => pattern.test(plain(r.DS_CONTA)) && keep(amount(r)!));
  const out_ = (v: number) => v < 0;
  out.push(...summed("depreciation_amortization", named("6.01", /deprecia|amortizac/)));
  out.push(...summed("share_based_compensation", named("6.01", /pagamento baseado em acoes|remuneracao baseada em acoes/)));
  out.push(...summed("capital_expenditures", named("6.02", /(aquisic|adic|compra).*(imobilizado|intangive)|^\(aquisicao\).*(imobilizado|intangive)/, out_), -1));
  out.push(...summed("dividends_paid", named("6.03", /(dividendo|juros sobre o capital proprio|juros sobre capital proprio)/, out_), -1));
  out.push(...summed("share_repurchases", named("6.03", /recompra|(aquisic|compra).*(acoes).*(tesouraria|propria)|^acoes em tesouraria|aquisicao de acoes/, out_), -1));
  return out;
}

type Values = Map<string, Partial<Record<CanonicalCode, FundamentalValue>>>;
function put(into: Values, end: string, lines: Line[], accession: string | null) {
  let values = into.get(end);
  if (!values) into.set(end, (values = {}));
  for (const l of lines) values[l.code] ??= { value: l.value, origin: "exchange_filing", concept: l.concept, accession };
}

const groupBy = (rows: Row[]) => {
  const out = new Map<string, Row[]>();
  for (const r of rows) {
    const key = `${r.DT_INI_EXERC ?? ""}|${r.DT_FIM_EXERC}`;
    out.set(key, [...(out.get(key) ?? []), r]);
  }
  return out;
};

/** Cumulative figures from 1 January, turned into single quarters by taking the previous one away. */
function quarterFromYearToDate(into: Values, spans: Map<string, { lines: Line[]; accession: string | null }>, perShare = new Set<CanonicalCode>(["basic_eps", "diluted_eps"])) {
  for (const [key, span] of spans) {
    const [start, end] = key.split("|");
    if (daysApart(start, end) < 100) continue;
    const before = [...spans].find(([k]) => { const [s, e] = k.split("|"); return s === start && daysApart(e, end) >= 80 && daysApart(e, end) <= 100 && e < end; });
    if (!before) continue;
    const earlier = new Map(before[1].lines.map((l) => [l.code, l.value]));
    put(into, end, span.lines.filter((l) => earlier.has(l.code) && !perShare.has(l.code)).map((l) => ({ ...l, value: l.value - earlier.get(l.code)!, concept: `${l.concept} (less the earlier quarters)` })), span.accession);
  }
}

/** Shares less treasury shares. The file doesn't say whether it counts in units or thousands, so profit per share decides. */
export function sharesOutstanding(capital: Row, netIncome: number | null, eps: number | null): number | null {
  const count = Number(capital.QT_ACAO_TOTAL_CAP_INTEGR) - Number(capital.QT_ACAO_TOTAL_TESOURO || 0);
  if (!(count > 0) || netIncome === null || !eps) return null;
  const implied = netIncome / eps;
  return [count, count * 1000].find((n) => Math.abs(n - implied) <= 0.15 * Math.abs(implied)) ?? null;
}

export function cvmStatements(filings: Filing[], symbol: string): { statements: Statements; totals: BalanceTotals; documents: ReaderDocument[] } {
  // Brazilian codes end in the share class: 3 ordinary, 4–8 preferred, 11 a unit of several shares.
  const suffix = /(\d+)\.SA$/.exec(symbol)?.[1] ?? "";
  const shareClass = suffix === "3" ? "ON" : /^[4-8]$/.test(suffix) ? "PN" : null;
  const annual: Values = new Map(), quarterly: Values = new Map();
  const totals: BalanceTotals = {};
  const annualEnds = new Set<string>(), quarterEnds = new Set<string>();
  const ytd = { income: new Map<string, { lines: Line[]; accession: string | null }>(), cash: new Map<string, { lines: Line[]; accession: string | null }>() };
  const documents = new Map<string, ReaderDocument>();
  const capital: { end: string; row: Row }[] = [];

  // Newest archive first: its restated comparatives win.
  for (const filing of filings) {
    const docs = latest(filing.documents);
    const docFor = (refer: string) => docs.find((d) => d.DT_REFER === refer);
    for (const d of docs) documents.set(d.ID_DOC, { key: d.ID_DOC, title: `${d.DENOM_CIA} ${d.CATEG_DOC} ${d.DT_REFER}`, url: d.LINK_DOC || null });
    for (const row of filing.capital) capital.push({ end: row.DT_REFER, row });
    const isAnnual = docs[0]?.CATEG_DOC === "DFP";

    for (const [kind, rows] of [["income", latest(filing.income)], ["cash", latest(filing.cash)]] as const) {
      for (const [key, group] of groupBy(rows)) {
        const [start, end] = key.split("|");
        if (!start || !end) continue;
        const lines = kind === "income" ? incomeLines(group, shareClass) : cashLines(group);
        const accession = docFor(group[0].DT_REFER)?.ID_DOC ?? null;
        const length = daysApart(start, end);
        if (length >= 350 && length <= 380) { put(annual, end, lines, accession); if (kind === "income") annualEnds.add(end); }
        if (length >= 80 && length <= 100) { put(quarterly, end, lines, accession); if (kind === "income") quarterEnds.add(end); }
        if (!ytd[kind].has(key)) ytd[kind].set(key, { lines, accession });
      }
    }
    const assets = groupBy(latest(filing.assets)), liabilities = groupBy(latest(filing.liabilities));
    for (const [key, group] of assets) {
      const end = key.split("|")[1];
      const other = liabilities.get(key) ?? [];
      const sheet = balanceLines(group, other);
      const accession = docFor(group[0].DT_REFER)?.ID_DOC ?? null;
      // A year end in an annual archive belongs to the year; every date can also close a quarter.
      if (isAnnual) put(annual, end, sheet.lines, accession);
      put(quarterly, end, sheet.lines, accession);
      totals[end] ??= { total_equity: sheet.totalEquity };
    }
  }
  quarterFromYearToDate(quarterly, ytd.income);
  quarterFromYearToDate(quarterly, ytd.cash);
  for (const key of ytd.income.keys()) if (daysApart(...(key.split("|") as [string, string])) > 100) quarterEnds.add(key.split("|")[1]);

  for (const { end, row } of capital.sort((a, b) => b.end.localeCompare(a.end))) {
    const values = annual.get(end) ?? quarterly.get(end);
    // The count is checked against the year's own profit and earnings per share.
    const year = annual.get(end) ?? [...annual.entries()].sort().at(-1)?.[1];
    const eps = year?.basic_eps?.value ?? null;
    const shares = shareClass && year ? sharesOutstanding(row, year.net_income?.value ?? null, eps) : null;
    if (values && shares !== null) values.shares_outstanding ??= { value: shares, origin: "exchange_filing", concept: "cvm:composicao_capital total less treasury", accession: null };
  }

  const currency = "BRL";
  return {
    statements: {
      currency,
      annual: periodsFrom(annual, annualEnds, ANNUAL_LIMIT, "exchange_filing"),
      quarterly: periodsFrom(quarterly, [...quarterEnds].filter((e) => quarterly.get(e)?.net_income), QUARTER_LIMIT, "exchange_filing"),
    },
    totals,
    documents: [...documents.values()],
  };
}

export const cvmReader: FilingReader = {
  source: "cvm",
  origin: "exchange_filing",
  async identify(symbol, deps) {
    if (!symbol.endsWith(".SA")) return null;
    const found = await listing(symbol, deps);
    return found ? { entity_scheme: "cvm_code", entity_id: found.cvmCode, name: found.name } : null;
  },
  async read(identity, deps) {
    const code = identity.entity_id!, ledger = deps.sql ? sqlLedger(deps.sql) : null;
    const archive = (kind: "DFP" | "ITR", year: number) => remembered(`${kind}|${year}|${code}`, deps, () => keptFiling(kind, year, code, deps, ledger));
    const year = deps.now.getUTCFullYear();
    const filings: Filing[] = [];
    // This year's quarterly reports, or last year's before the first one is out.
    const quarters = (await archive("ITR", year)) ?? (await archive("ITR", year - 1));
    // Each annual archive holds two years, so every other one is read.
    const newest = (await archive("DFP", year - 1)) ? year - 1 : year - 2;
    for (const y of [newest, newest - 2]) {
      const found = await archive("DFP", y);
      if (found?.filing) filings.push(found.filing);
    }
    if (!filings.length) throw new ReaderError("CVM has no annual filings for this company.");
    if (quarters?.filing) filings.unshift(quarters.filing);
    const built = cvmStatements(filings, identity.yahoo_symbol);
    const { statements } = checkStatements(built.statements, built.totals);
    if (!statements.annual.length) throw new ReaderError("CVM's figures for this company didn't pass the arithmetic checks.");
    return { ...statements, documents: built.documents };
  },
};

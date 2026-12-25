import { extractFiledFacts, type FiledFacts } from "@/lib/research/scoring/filed-facts";

export type BriefFacts = { filed: FiledFacts; annual_form: string | null };

const INTEREST = ["us-gaap:InterestExpense", "us-gaap:InterestExpenseNonoperating", "us-gaap:InterestExpenseDebt", "us-gaap:InterestPaidNet"];
const FLOWS = ["us-gaap:NetCashProvidedByUsedInOperatingActivities", ...INTEREST];
const SUBSTITUTES: { known: string[]; other: string[] }[] = [
  { known: ["Revenues", "RevenueFromContractWithCustomerExcludingAssessedTax", "RevenuesNetOfInterestExpense"], other: ["RevenueFromContractWithCustomerIncludingAssessedTax"] },
  { known: ["DepreciationDepletionAndAmortization", "DepreciationAmortizationAndAccretionNet", "DepreciationAndAmortization"], other: ["DepreciationAmortizationAndOther", "Depreciation"] },
  { known: ["PaymentsToAcquirePropertyPlantAndEquipment", "PaymentsToAcquireProductiveAssets"], other: ["PaymentsToAcquireOtherPropertyPlantAndEquipment"] },
  { known: ["NetIncomeLoss"], other: ["ProfitLoss"] },
];
const LEASED = "us-gaap:LongTermDebtAndCapitalLeaseObligations";
const FALLBACK_DEBT = ["us-gaap:DebtInstrumentCarryingAmount", "us-gaap:ConvertibleNotesPayableNoncurrent", "us-gaap:SeniorLongTermNotes", "us-gaap:SeniorNotes"];
const DEBT = ["us-gaap:LongTermDebtNoncurrent", LEASED, "us-gaap:LongTermDebt", `${LEASED}IncludingCurrentMaturities`, "us-gaap:DebtLongtermAndShorttermCombinedAmount",
  "us-gaap:LongTermDebtCurrent", `${LEASED}Current`, "us-gaap:DebtCurrent", "us-gaap:ShortTermBorrowings", "us-gaap:CommercialPaper", ...FALLBACK_DEBT];
const BALANCES = ["us-gaap:MarketableSecuritiesCurrent", "us-gaap:ShortTermInvestments", "us-gaap:AvailableForSaleSecuritiesDebtSecuritiesCurrent", "us-gaap:LongTermInvestments",
  "us-gaap:FinanceLeaseLiability", "us-gaap:FinanceLeaseLiabilityCurrent", "us-gaap:FinanceLeaseLiabilityNoncurrent", "us-gaap:MinorityInterest", ...DEBT.slice(1)];
const DAY = 86_400_000, YEAR_END_SLACK_DAYS = 10, RECENT_DAYS = 400;

type Concepts = Record<string, { units?: Record<string, { end?: string }[]> }>;

function withSubstitutes(companyFacts: unknown, now: Date): Record<string, unknown> {
  const source = companyFacts as { facts?: Record<string, Concepts> }, gaap = source?.facts?.["us-gaap"];
  if (!gaap) return source as Record<string, unknown>;
  const since = new Date(now.getTime() - RECENT_DAYS * DAY).toISOString().slice(0, 10);
  const recent = (name: string) => Object.values(gaap[name]?.units ?? {}).flat().some((row) => (row.end ?? "") >= since);
  const added: Concepts = {};
  for (const { known, other } of SUBSTITUTES) {
    const found = known.some(recent) ? undefined : other.find(recent);
    if (found) added[known[0]] = gaap[found];
  }
  return { ...source, facts: { ...source.facts, "us-gaap": { ...gaap, ...added } } };
}

function endsFiscalYear(end: string, monthDay: string): boolean {
  const year = Number(end.slice(0, 4));
  return [year - 1, year, year + 1].some((y) => Math.abs(Date.parse(end) - Date.parse(`${y}-${monthDay.slice(0, 2)}-${monthDay.slice(2) === "29" ? "28" : monthDay.slice(2)}`)) <= YEAR_END_SLACK_DAYS * DAY);
}

export function briefFacts(companyFacts: unknown, input: { ticker: string; cik: string; submissions?: unknown; now: Date }): BriefFacts {
  const submissions = input.submissions as { fiscalYearEnd?: unknown; filings?: { recent?: { form?: unknown } } } | null | undefined;
  const forms = submissions?.filings?.recent?.form, yearEnd = String(submissions?.fiscalYearEnd ?? "");
  const filed = extractFiledFacts(withSubstitutes(companyFacts, input.now), { case: input.ticker, cik: input.cik, cutoff: input.now.toISOString().slice(0, 10) }, { flows: FLOWS, balances: BALANCES });
  const facts = /^\d{4}$/.test(yearEnd) ? Object.fromEntries(Object.entries(filed.facts).map(([name, cells]) => [name,
    cells.filter(([start, end]) => !start || Date.parse(end) - Date.parse(start) <= 340 * DAY || endsFiscalYear(end, yearEnd))]).filter(([, cells]) => cells.length)) : filed.facts;
  return { filed: { ...filed, facts }, annual_form: (Array.isArray(forms) ? forms.map(String) : []).map((form) => /^(10-K|20-F|40-F)/.exec(form)?.[1]).find(Boolean) ?? null };
}

export function totalDebt(filed: FiledFacts): { value: number; as_of: string; includes_leases: boolean } | null {
  const newest = (name: string) => filed.facts[name]?.at(-1)?.[1] ?? null;
  const at = (name: string, end: string) => filed.facts[name]?.find((cell) => cell[1] === end)?.[2] ?? null;
  const short = (end: string) => at("us-gaap:ShortTermBorrowings", end) ?? at("us-gaap:CommercialPaper", end) ?? 0;
  const current = (end: string) => at("us-gaap:DebtCurrent", end) ?? (at("us-gaap:LongTermDebtCurrent", end) ?? at(`${LEASED}Current`, end) ?? 0) + short(end);
  const options: [string, (end: string) => number][] = [
    ["us-gaap:LongTermDebtNoncurrent", current], [LEASED, current], [`${LEASED}IncludingCurrentMaturities`, short], ["us-gaap:LongTermDebt", short],
    ["us-gaap:DebtLongtermAndShorttermCombinedAmount", () => 0],
  ];
  const pick = (list: [string, (end: string) => number][]) => list.map(([name, extra]) => ({ name, extra, end: newest(name) })).filter((row) => row.end)
    .sort((a, b) => b.end!.localeCompare(a.end!))[0];
  const chosen = pick(options) ?? pick(FALLBACK_DEBT.map((name) => [name, () => 0]));
  if (!chosen) return null;
  return { value: (at(chosen.name, chosen.end!)! + chosen.extra(chosen.end!)) / 1e6, as_of: chosen.end!, includes_leases: chosen.name.startsWith(LEASED) };
}

export function yearlyInterest(filed: FiledFacts): number | null {
  const years = INTEREST.map((name) => filed.facts[name]?.filter(([start, end]) => start && Date.parse(end) - Date.parse(start) > 340 * DAY).at(-1)).filter((cell) => cell !== undefined);
  const latest = years.map((cell) => cell[1]).sort().at(-1);
  return latest ? Math.max(...years.filter((cell) => cell[1] === latest).map((cell) => Math.abs(cell[2]))) / 1e6 : null;
}

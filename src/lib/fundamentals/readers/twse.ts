// Taiwan: the inline XBRL financial report each company files with TWSE's Market Observation Post System (MOPS).
import { ReaderError, type FilingReader } from "./index";
import type { CanonicalCode } from "../contracts";
import type { Statements } from "../periods";
import { checkStatements, type PeriodChecks } from "./checks";
import { DEFAULT_MAPPING, parseInstance, statementsFromInstances, type Instance, type Mapping } from "./ixbrl";
import { politeBytes, type PoliteDeps } from "./polite";

/**
 * MOPS's robots.txt (checked 27 December 2026) disallows every path for general automated clients, so the app doesn't fetch
 * reports by itself. A report a person downloads can still be added through the inbox or upload, which read the same format.
 * Changing this is a decision for the owner of the installation.
 */
export const TWSE_AUTOMATED_FETCH = false;
export const TWSE_BLOCKED_REASON = "Taiwan’s filing site asks automated programs not to fetch its pages; add the report yourself.";

const reportUrl = (code: string, year: number, type: "C" | "A") =>
  `https://mopsov.twse.com.tw/server-java/t164sb01?step=1&CO_ID=${code}&SYEAR=${year}&SSEASON=4&REPORT_ID=${type}`;

const add = (code: CanonicalCode, tags: string[], sum?: string[], includes?: Record<string, string[]>): Mapping => ({
  [code]: { tags: [...tags, ...(DEFAULT_MAPPING[code]?.tags ?? [])], sum, includes },
});

/** The IFRS names first, then Taiwan's own extensions. Banks and financial holdings file under the same `tifrs-bsci` family. */
export const TWSE_MAPPING: Mapping = {
  ...DEFAULT_MAPPING,
  ...add("revenue", ["tifrs-bsci:NetIncomeLoss"]),
  ...add("cost_of_revenue", ["tifrs-bsci:OperatingCosts"]),
  ...add("net_interest_income", ["tifrs-bsci:NetInterestIncomeExpense"]),
  ...add("provision_for_credit_losses", ["tifrs-bsci:BadDebtExpensesAndGuaranteeLiabilityProvisions"]),
  ...add("share_repurchases", ["tifrs-scf:PaymentsToAcquireTreasuryShares"]),
  selling_general_administrative: { tags: ["ifrs-full:SellingGeneralAndAdministrativeExpense"], sum: ["ifrs-full:SellingExpense", "ifrs-full:AdministrativeExpense"] },
  depreciation_amortization: { tags: ["ifrs-full:DepreciationAndAmortisationExpense"], sum: ["ifrs-full:AdjustmentsForDepreciationExpense", "ifrs-full:AdjustmentsForAmortisationExpense"] },
  accounts_receivable: { tags: [], sum: ["tifrs-bsci:AccountsReceivableNet", "tifrs-bsci:AccountsReceivableDuefromRelatedPartiesNet"] },
  accounts_payable: { tags: [], sum: ["ifrs-full:TradeAndOtherCurrentPayablesToTradeSuppliers", "ifrs-full:TradeAndOtherCurrentPayablesToRelatedParties"] },
  current_debt: {
    tags: [],
    sum: ["ifrs-full:ShorttermBorrowings", "tifrs-bsci:LongtermLiabilitiesCurrentPortion", "ifrs-full:CurrentBondsIssuedAndCurrentPortionOfNoncurrentBondsIssued", "ifrs-full:CurrentPortionOfLongtermBorrowings"],
    includes: { "tifrs-bsci:LongtermLiabilitiesCurrentPortion": ["ifrs-full:CurrentBondsIssuedAndCurrentPortionOfNoncurrentBondsIssued", "ifrs-full:CurrentPortionOfLongtermBorrowings"] },
  },
  long_term_debt: { tags: [], sum: ["ifrs-full:NoncurrentPortionOfNoncurrentBondsIssued", "ifrs-full:LongtermBorrowings"] },
};

export type TwseRead = { statements: Statements; checks: PeriodChecks[]; documents: { key: string; title: string; url: string }[] };

/**
 * The annual reports for one company. A fourth-quarter report states two years, so every other year is read.
 * Consolidated statements are preferred; companies without subsidiaries file only their own.
 */
export async function readTwse(code: string, deps: PoliteDeps & { now?: Date } = {}): Promise<TwseRead> {
  if (!/^\d{4,6}[A-Z]?$/.test(code)) throw new Error("That isn’t a Taiwan stock code.");
  if (!TWSE_AUTOMATED_FETCH && !deps.fetchImpl) throw new ReaderError(TWSE_BLOCKED_REASON);
  const latest = (deps.now ?? new Date()).getUTCFullYear() - 1;
  const instances: Instance[] = [], documents: TwseRead["documents"] = [];
  const fetchYear = async (year: number): Promise<boolean> => {
    for (const type of ["C", "A"] as const) {
      const url = reportUrl(code, year, type);
      const instance = parseInstance(await politeBytes(url, deps));
      // A year without a report, or before 2019, is a page with no tagged facts.
      if (!instance.facts.length) continue;
      if (instance.entities.some((e) => e.id !== code)) throw new Error("The report filed there belongs to another company.");
      instances.push(instance);
      documents.push({ key: `${code}-${year}Q4-${type}`, title: `${code} ${year} annual financial report`, url });
      return true;
    }
    return false;
  };
  // Early in a year the latest report may not be out yet.
  const newest = (await fetchYear(latest)) ? latest : (await fetchYear(latest - 1)) ? latest - 1 : null;
  if (newest === null) throw new Error("No annual report with tagged figures was found.");
  for (const year of [newest - 2, newest - 4]) if (!(await fetchYear(year))) break;
  const read = statementsFromInstances(instances, "exchange_filing", { mapping: TWSE_MAPPING, accessions: documents.map((d) => d.key) });
  const checked = checkStatements(read.statements, read.totals);
  return { statements: checked.statements, checks: checked.periods, documents };
}

export const twseReader: FilingReader = {
  source: "twse",
  origin: "exchange_filing",
  async identify(symbol) {
    const code = /^(\d{4,6})\.TWO?$/i.exec(symbol)?.[1];
    return code ? { entity_scheme: "local_code", entity_id: code, name: code } : null;
  },
  async read(identity, deps) {
    // Refused here with the reason, so the page can show it and offer the upload instead.
    const { statements, documents } = await readTwse(identity.entity_id ?? "", { fetchImpl: deps.fetchImpl, now: deps.now });
    return { ...statements, documents };
  },
};

import type { RowUnit, SectionKey } from "./types";

type Get = (key: string) => number | null;
export type LineDef = {
  key: string;
  label: string;
  total?: boolean;
  unit?: RowUnit;
  heading?: string;
  out?: boolean;
  hidden?: boolean;
  tags?: string[];
  weighted?: boolean;
  derive?: (get: Get) => number | null;
  hideWith?: string;
};
export type Template = Record<Exclude<SectionKey, "segments" | "kpis">, LineDef[]>;

const minus = (a: number | null, ...parts: (number | null)[]) => a === null ? null : parts.reduce<number>((sum, p) => sum - (p ?? 0), a);
const diff = (a: number | null, b: number | null) => (a === null || b === null ? null : a - b);
const rest = (total: string, ...parts: string[]) => (get: Get) => minus(get(total), ...parts.map(get));

const PRETAX = [
  "IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest",
  "IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments",
  "IncomeLossFromContinuingOperationsBeforeIncomeTaxesDomestic", "ProfitLossBeforeTax",
];
const REVENUE = ["Revenues", "RevenueFromContractWithCustomerExcludingAssessedTax", "RevenueFromContractWithCustomerIncludingAssessedTax", "SalesRevenueNet", "SalesRevenueGoodsNet", "Revenue", "RevenueFromContractsWithCustomers", "RevenueAndOperatingIncome"];
const NET_INCOME = ["NetIncomeLoss", "ProfitLossAttributableToOwnersOfParent", "ProfitLoss", "ProfitLossFromContinuingOperations"];
// Some companies tag only one side of the balance sheet, or only its two parts.
const ASSETS = ["Assets", "LiabilitiesAndStockholdersEquity", "EquityAndLiabilities"];
const EQUITY = ["StockholdersEquity", "EquityAttributableToOwnersOfParent", "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest", "Equity"];
const DEPRECIATION = ["DepreciationDepletionAndAmortization", "DepreciationAmortizationAndAccretionNet", "DepreciationAndAmortization", "DepreciationAndAmortisationExpense", "AdjustmentsForDepreciationAndAmortisationExpense", "AdjustmentsForDepreciationExpense", "DepreciationAmortisationAndImpairmentLossReversalOfImpairmentLossRecognisedInProfitOrLoss", "Depreciation"];
const STOCK_PAY = ["ShareBasedCompensation", "AllocatedShareBasedCompensationExpense", "AdjustmentsForSharebasedPayments"];
const flows = {
  ocf: ["NetCashProvidedByUsedInOperatingActivities", "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations", "CashFlowsFromUsedInOperatingActivities", "CashFlowsFromUsedInOperatingActivitiesContinuingOperations"],
  icf: ["NetCashProvidedByUsedInInvestingActivities", "NetCashProvidedByUsedInInvestingActivitiesContinuingOperations", "CashFlowsFromUsedInInvestingActivities"],
  fin: ["NetCashProvidedByUsedInFinancingActivities", "NetCashProvidedByUsedInFinancingActivitiesContinuingOperations", "CashFlowsFromUsedInFinancingActivities"],
};

const perShare: LineDef[] = [
  { key: "epsb", label: "Earnings per share, basic", unit: "perShare", heading: "Per share", tags: ["EarningsPerShareBasic", "EarningsPerShareBasicAndDiluted", "BasicEarningsLossPerShare"] },
  { key: "eps", label: "Earnings per share, diluted", unit: "perShare", tags: ["EarningsPerShareDiluted", "EarningsPerShareBasicAndDiluted", "DilutedEarningsLossPerShare"] },
  { key: "dps", label: "Dividend per share", unit: "perShare", tags: ["CommonStockDividendsPerShareDeclared", "CommonStockDividendsPerShareCashPaid"] },
  { key: "shb", label: "Average shares, basic", unit: "shares", weighted: true, tags: ["WeightedAverageNumberOfSharesOutstandingBasic", "WeightedAverageNumberOfShareOutstandingBasicAndDiluted", "WeightedAverageShares"] },
  { key: "shd", label: "Average shares, diluted", unit: "shares", weighted: true, tags: ["WeightedAverageNumberOfDilutedSharesOutstanding", "WeightedAverageNumberOfShareOutstandingBasicAndDiluted", "AdjustedWeightedAverageShares"] },
];
const profit: LineDef[] = [
  { key: "pt", label: "Income before tax", total: true, tags: PRETAX },
  { key: "tax", label: "Income tax", tags: ["IncomeTaxExpenseBenefit", "IncomeTaxExpenseContinuingOperations"] },
  { key: "oni", label: "Minority interests and other", derive: (g) => { const v = diff(diff(g("pt"), g("tax")), g("ni")); return v === null ? null : -v; } },
  { key: "ni", label: "Net income", total: true, tags: NET_INCOME, derive: (g) => diff(g("pt"), g("tax")) },
];
const equityRows: LineDef[] = [
  { key: "pref", label: "Preferred stock", heading: "What shareholders own", tags: ["PreferredStockValue", "TemporaryEquityCarryingAmountAttributableToParent"] },
  { key: "apic", label: "Common stock and paid-in capital", tags: ["CommonStocksIncludingAdditionalPaidInCapital", "AdditionalPaidInCapital", "AdditionalPaidInCapitalCommonStock"] },
  { key: "tsy", label: "Shares bought back and held", out: true, tags: ["TreasuryStockValue", "TreasuryStockCommonValue"] },
  { key: "re", label: "Retained earnings", tags: ["RetainedEarningsAccumulatedDeficit", "RetainedEarnings"] },
  { key: "aoci", label: "Other equity", derive: rest("eq", "apic", "tsy", "re") },
  { key: "eq", label: "Shareholders' equity", total: true, tags: EQUITY },
  { key: "mi", label: "Minority interests", tags: ["MinorityInterest", "NoncontrollingInterests"] },
  { key: "so", label: "Shares outstanding", unit: "shares", heading: "Shares", tags: ["CommonStockSharesOutstanding", "EntityCommonStockSharesOutstanding", "NumberOfSharesOutstanding"], derive: (g) => g("shb") },
];

const LIABILITIES: LineDef = {
  key: "tl", label: "Total liabilities", total: true, tags: ["Liabilities"],
  derive: (g) => g("ta") === null || g("eq") === null ? null : minus(g("ta"), g("eq"), g("mi")),
};

export const COMPANY: Template = {
  income: [
    { key: "rev", label: "Revenue", total: true, heading: "Revenue to operating income", tags: REVENUE },
    { key: "cogs", label: "Cost of sales", tags: ["CostOfRevenue", "CostOfGoodsAndServicesSold", "CostOfGoodsSold", "CostOfServices", "CostOfSales"] },
    { key: "gp", label: "Gross profit", total: true, tags: ["GrossProfit"], derive: (g) => diff(g("rev"), g("cogs")) },
    { key: "rd", label: "Research and development", tags: ["ResearchAndDevelopmentExpense", "ResearchAndDevelopmentExpenseExcludingAcquiredInProcessCost", "TechnologyAndDevelopmentExpense"] },
    { key: "sga", label: "Selling, general and administrative", tags: ["SellingGeneralAndAdministrativeExpense"] },
    { key: "sm", label: "Sales and marketing", hideWith: "sga", tags: ["SellingAndMarketingExpense", "MarketingExpense", "SellingExpense"] },
    { key: "ga", label: "General and administrative", hideWith: "sga", tags: ["GeneralAndAdministrativeExpense"] },
    { key: "oox", label: "Other operating expenses", derive: (g) => g("sga") !== null ? minus(g("opex"), g("rd"), g("sga")) : minus(g("opex"), g("rd"), g("sm"), g("ga")) },
    { key: "opex", label: "Operating expenses", total: true, tags: ["OperatingExpenses"], derive: (g) => diff(g("gp"), g("oi")) },
    { key: "oi", label: "Operating income", total: true, tags: ["OperatingIncomeLoss", "ProfitLossFromOperatingActivities"] },
    { key: "oth", label: "Other income, net", heading: "Operating income to net income", derive: (g) => diff(g("pt"), g("oi")) },
    ...profit,
    ...perShare,
    { key: "ie", label: "Interest expense", heading: "Also reported", tags: ["InterestExpense", "InterestExpenseNonoperating", "InterestExpenseDebt", "FinanceCosts"] },
    { key: "ii", label: "Interest and dividend income", tags: ["InvestmentIncomeInterestAndDividend", "InvestmentIncomeInterest", "InterestIncomeOther", "FinanceIncome"] },
  ],
  balance: [
    { key: "cash", label: "Cash and equivalents", heading: "What it owns", tags: ["CashAndCashEquivalentsAtCarryingValue", "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents", "CashAndCashEquivalents", "Cash"] },
    { key: "sti", label: "Short-term investments", tags: ["MarketableSecuritiesCurrent", "ShortTermInvestments", "AvailableForSaleSecuritiesDebtSecuritiesCurrent", "AvailableForSaleSecuritiesCurrent", "CurrentInvestments"] },
    { key: "ar", label: "Accounts receivable", tags: ["AccountsReceivableNetCurrent", "ReceivablesNetCurrent", "AccountsNotesAndLoansReceivableNetCurrent", "TradeAndOtherCurrentReceivables"] },
    { key: "nta", label: "Supplier receivables", tags: ["NontradeReceivablesCurrent"] },
    { key: "inv", label: "Inventories", tags: ["InventoryNet", "Inventories"] },
    { key: "oca", label: "Other current assets", derive: rest("ca", "cash", "sti", "ar", "nta", "inv") },
    { key: "ca", label: "Current assets", total: true, tags: ["AssetsCurrent", "CurrentAssets"] },
    { key: "lti", label: "Long-term investments", tags: ["MarketableSecuritiesNoncurrent", "LongTermInvestments", "AvailableForSaleSecuritiesDebtSecuritiesNoncurrent", "AvailableForSaleSecuritiesNoncurrent"] },
    { key: "ppe", label: "Property and equipment", tags: ["PropertyPlantAndEquipmentNet", "PropertyPlantAndEquipmentAndFinanceLeaseRightOfUseAssetAfterAccumulatedDepreciationAndAmortization", "PropertyPlantAndEquipment"] },
    { key: "rou", label: "Leased assets", tags: ["OperatingLeaseRightOfUseAsset", "RightofuseAssets"] },
    { key: "gw", label: "Goodwill", tags: ["Goodwill"] },
    { key: "int", label: "Intangible assets", tags: ["IntangibleAssetsNetExcludingGoodwill", "FiniteLivedIntangibleAssetsNet", "IntangibleAssetsOtherThanGoodwill"] },
    { key: "onca", label: "Other long-term assets", derive: (g) => g("ca") === null ? null : minus(g("ta"), g("ca"), g("lti"), g("ppe"), g("rou"), g("gw"), g("int")) },
    { key: "nca", label: "Long-term assets", hidden: true, tags: ["NoncurrentAssets", "AssetsNoncurrent"] },
    { key: "ta", label: "Total assets", total: true, tags: ASSETS, derive: (g) => { const a = g("ca"), b = g("nca"); return a === null || b === null ? null : a + b; } },
    { key: "ap", label: "Accounts payable", heading: "What it owes", tags: ["AccountsPayableCurrent", "AccountsPayableTradeCurrent", "AccountsPayableAndAccruedLiabilitiesCurrent", "TradeAndOtherCurrentPayables"] },
    { key: "dr", label: "Deferred revenue", tags: ["ContractWithCustomerLiabilityCurrent", "DeferredRevenueCurrent", "CurrentContractLiabilities"] },
    { key: "cp", label: "Short-term borrowing", tags: ["CommercialPaper", "ShortTermBorrowings", "ShorttermBorrowings"] },
    { key: "std", label: "Debt due within a year", tags: ["LongTermDebtCurrent", "LongTermDebtAndCapitalLeaseObligationsCurrent", "CurrentPortionOfLongtermBorrowings"] },
    { key: "ocl", label: "Other current liabilities", derive: rest("cl", "ap", "dr", "cp", "std") },
    { key: "cl", label: "Current liabilities", total: true, tags: ["LiabilitiesCurrent", "CurrentLiabilities"] },
    { key: "ltd", label: "Long-term debt", tags: ["LongTermDebtNoncurrent", "LongTermDebtAndCapitalLeaseObligations", "LongtermBorrowings", "NoncurrentPortionOfNoncurrentBorrowings"], derive: (g) => minus(g("ltdAll"), g("std")) },
    { key: "ltdAll", label: "Long-term debt, all of it", hidden: true, tags: ["LongTermDebt"] },
    { key: "oll", label: "Leases due later", tags: ["OperatingLeaseLiabilityNoncurrent", "NoncurrentLeaseLiabilities"] },
    { key: "oncl", label: "Other long-term liabilities", derive: (g) => g("cl") === null ? null : minus(g("tl"), g("cl"), g("ltd"), g("oll")) },
    LIABILITIES,
    ...equityRows,
  ],
  cash: [
    { key: "ni2", label: "Net income", heading: "Operations", tags: ["ProfitLoss", "NetIncomeLoss"] },
    { key: "da", label: "Depreciation and amortization", tags: DEPRECIATION },
    { key: "sbc", label: "Stock-based pay", tags: STOCK_PAY },
    { key: "dtx", label: "Deferred tax", tags: ["DeferredIncomeTaxExpenseBenefit", "DeferredIncomeTaxesAndTaxCredits"] },
    { key: "car", label: "Change in receivables", out: true, tags: ["IncreaseDecreaseInAccountsReceivable", "IncreaseDecreaseInReceivables"] },
    { key: "cinv", label: "Change in inventories", out: true, tags: ["IncreaseDecreaseInInventories"] },
    { key: "cap", label: "Change in payables", tags: ["IncreaseDecreaseInAccountsPayable", "IncreaseDecreaseInAccountsPayableTrade"] },
    { key: "cdr", label: "Change in deferred revenue", tags: ["IncreaseDecreaseInContractWithCustomerLiability", "IncreaseDecreaseInDeferredRevenue"] },
    { key: "ocfo", label: "Other operating items", derive: rest("ocf", "ni2", "da", "sbc", "dtx", "car", "cinv", "cap", "cdr") },
    { key: "ocf", label: "Cash from operations", total: true, tags: flows.ocf },
    { key: "capex", label: "Capital spending", out: true, heading: "Investing", tags: ["PaymentsToAcquirePropertyPlantAndEquipment", "PaymentsToAcquireProductiveAssets", "PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities",
      // Property together with intangibles: the only figure some IFRS companies give.
      "PurchaseOfPropertyPlantAndEquipmentIntangibleAssetsOtherThanGoodwillInvestmentPropertyAndOtherNoncurrentAssets", "PaymentsToAcquireOtherPropertyPlantAndEquipment"] },
    { key: "acq", label: "Acquisitions", out: true, tags: ["PaymentsToAcquireBusinessesNetOfCashAcquired", "PaymentsToAcquireBusinessesAndInterestInAffiliates"] },
    { key: "bsec", label: "Investments bought", out: true, tags: ["PaymentsToAcquireAvailableForSaleSecuritiesDebt", "PaymentsToAcquireInvestments", "PaymentsToAcquireAvailableForSaleSecurities", "PaymentsToAcquireMarketableSecurities"] },
    { key: "msec", label: "Investments matured", tags: ["ProceedsFromMaturitiesPrepaymentsAndCallsOfAvailableForSaleSecurities", "ProceedsFromMaturitiesPrepaymentsAndCallsOfShorttermInvestments"] },
    { key: "ssec", label: "Investments sold", tags: ["ProceedsFromSaleOfAvailableForSaleSecuritiesDebt", "ProceedsFromSaleOfAvailableForSaleSecurities", "ProceedsFromSaleMaturityAndCollectionsOfInvestments"] },
    { key: "icfo", label: "Other investing items", derive: rest("icf", "capex", "acq", "bsec", "msec", "ssec") },
    { key: "icf", label: "Cash from investing", total: true, tags: flows.icf },
    { key: "div", label: "Dividends paid", out: true, heading: "Financing", tags: ["PaymentsOfDividends", "PaymentsOfDividendsCommonStock", "DividendsPaidClassifiedAsFinancingActivities"] },
    { key: "bb", label: "Share buybacks", out: true, tags: ["PaymentsForRepurchaseOfCommonStock", "PaymentsToAcquireOrRedeemEntitysShares"] },
    { key: "iss2", label: "Shares issued", tags: ["ProceedsFromIssuanceOfCommonStock", "ProceedsFromStockOptionsExercised", "ProceedsFromIssuanceOfSharesUnderIncentiveAndShareBasedCompensationPlansIncludingStockOptions"] },
    { key: "wh", label: "Tax paid on stock awards", out: true, tags: ["PaymentsRelatedToTaxWithholdingForShareBasedCompensation"] },
    { key: "iss", label: "Debt issued", tags: ["ProceedsFromIssuanceOfLongTermDebt", "ProceedsFromIssuanceOfDebt", "ProceedsFromDebtNetOfIssuanceCosts", "ProceedsFromBorrowingsClassifiedAsFinancingActivities"] },
    { key: "rep", label: "Debt repaid", out: true, tags: ["RepaymentsOfLongTermDebt", "RepaymentsOfDebt", "RepaymentsOfLongTermDebtAndCapitalSecurities", "RepaymentsOfBorrowingsClassifiedAsFinancingActivities"] },
    { key: "ccp", label: "Change in short-term borrowing", tags: ["ProceedsFromRepaymentsOfCommercialPaper", "ProceedsFromRepaymentsOfShortTermDebt"] },
    { key: "fcfo", label: "Other financing items", derive: rest("fin", "div", "bb", "iss2", "wh", "iss", "rep", "ccp") },
    { key: "fin", label: "Cash from financing", total: true, tags: flows.fin },
    { key: "txp", label: "Income tax paid in cash", heading: "Also paid", tags: ["IncomeTaxesPaidNet", "IncomeTaxesPaid"] },
    { key: "inp", label: "Interest paid in cash", tags: ["InterestPaidNet", "InterestPaid"] },
  ],
};

export const BANK: Template = {
  income: [
    { key: "iil", label: "Interest on loans", heading: "Interest", tags: ["InterestAndFeeIncomeLoansAndLeases", "InterestAndFeeIncomeLoansConsumer"] },
    { key: "iio", label: "Other interest income", derive: rest("iit", "iil") },
    { key: "iit", label: "Interest income", total: true, tags: ["InterestAndDividendIncomeOperating", "InterestIncomeOperating"] },
    { key: "ied", label: "Interest paid on deposits", tags: ["InterestExpenseDeposits"] },
    { key: "ieo", label: "Interest on debt and other", derive: rest("iet", "ied") },
    { key: "iet", label: "Interest expense", total: true, tags: ["InterestExpenseOperating"], derive: (g) => diff(g("iit"), g("nii")) },
    { key: "nii", label: "Net interest income", total: true, tags: ["InterestIncomeExpenseNet"] },
    { key: "fee", label: "Fees from customers", heading: "Fees and other income", tags: ["RevenueFromContractWithCustomerExcludingAssessedTax", "RevenueFromContractWithCustomerIncludingAssessedTax", "FeesAndCommissions"] },
    { key: "loan", label: "Loan sales, trading and other", derive: rest("nonii", "fee") },
    { key: "nonii", label: "Noninterest income", total: true, tags: ["NoninterestIncome"], derive: (g) => diff(g("rev"), g("nii")) },
    { key: "rev", label: "Total net revenue", total: true, tags: ["RevenuesNetOfInterestExpense", "Revenues"], derive: (g) => { const a = g("nii"), b = g("nonii"); return a === null || b === null ? null : a + b; } },
    { key: "comp", label: "Pay and benefits", heading: "Costs", hideWith: "cor", tags: ["LaborAndRelatedExpense"] },
    { key: "rd", label: "Technology and product development", tags: ["ResearchAndDevelopmentExpense", "CommunicationsAndInformationTechnology", "InformationTechnologyAndDataProcessing"] },
    { key: "sm", label: "Sales and marketing", tags: ["SellingAndMarketingExpense", "MarketingExpense", "MarketingAndAdvertisingExpense"] },
    { key: "cor", label: "Cost of operations", tags: ["CostOfRevenue"] },
    { key: "ga", label: "General and administrative", tags: ["GeneralAndAdministrativeExpense"] },
    { key: "occ", label: "Buildings and equipment", hideWith: "cor", tags: ["OccupancyNet"] },
    { key: "onx", label: "Other running costs", derive: (g) => (g("cor") === null ? rest("nie", "comp", "rd", "sm", "ga", "occ") : rest("nie", "rd", "sm", "cor", "ga"))(g) },
    { key: "nie", label: "Running costs", total: true, tags: ["NoninterestExpense"], derive: (g) => minus(diff(g("rev"), g("pt")), g("prov")) },
    { key: "prov", label: "Set aside for bad loans", tags: ["ProvisionForLoanLeaseAndOtherLosses", "ProvisionForCreditLossExpenseReversal", "ProvisionForLoanAndLeaseLosses", "FinancingReceivableExcludingAccruedInterestCreditLossExpenseReversal", "ProvisionForLoanLossesExpensed"] },
    { ...profit[0], heading: "Profit" },
    ...profit.slice(1),
    ...perShare,
  ],
  balance: [
    { key: "cash", label: "Cash and equivalents", heading: "What it owns", tags: ["CashAndCashEquivalentsAtCarryingValue", "CashAndDueFromBanks", "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents"] },
    { key: "rc", label: "Restricted cash", tags: ["RestrictedCashAndCashEquivalents", "RestrictedCash"] },
    { key: "sti", label: "Investment securities", tags: ["MarketableSecurities", "AvailableForSaleSecuritiesDebtSecurities", "OtherInvestments", "Investments"] },
    { key: "lhs", label: "Loans held for sale", tags: ["LoansReceivableHeldForSaleAmount", "LoansReceivableHeldForSaleNet", "LoansHeldForSaleFairValueDisclosure"] },
    { key: "lhi", label: "Loans held for investment", tags: ["FinancingReceivableExcludingAccruedInterestAfterAllowanceForCreditLoss", "LoansAndLeasesReceivableNetReportedAmount", "FinancingReceivableAfterAllowanceForCreditLoss"] },
    { key: "srv", label: "Servicing rights", tags: ["ServicingAssetAtFairValueAmount"] },
    { key: "ppe", label: "Property, equipment and software", tags: ["PropertyPlantAndEquipmentNet", "PropertyPlantAndEquipmentAndFinanceLeaseRightOfUseAssetAfterAccumulatedDepreciationAndAmortization"] },
    { key: "gw", label: "Goodwill", tags: ["Goodwill"] },
    { key: "int", label: "Intangible assets", tags: ["IntangibleAssetsNetExcludingGoodwill", "FiniteLivedIntangibleAssetsNet"] },
    { key: "oas", label: "Other assets, including loans at fair value", derive: rest("ta", "cash", "rc", "sti", "lhs", "lhi", "srv", "ppe", "gw", "int") },
    { key: "ta", label: "Total assets", total: true, tags: ASSETS },
    { key: "ibd", label: "Deposits that earn interest", heading: "What it owes", tags: ["InterestBearingDepositLiabilities"] },
    { key: "nbd", label: "Deposits that don't earn interest", tags: ["NoninterestBearingDepositLiabilities"] },
    { key: "dep", label: "Total deposits", total: true, tags: ["Deposits"] },
    { key: "debt", label: "Debt", tags: ["DebtLongtermAndShorttermCombinedAmount", "LongTermDebt", "LongTermDebtAndCapitalLeaseObligations"] },
    { key: "apl", label: "Payables and accruals", tags: ["AccountsPayableAndAccruedLiabilitiesCurrentAndNoncurrent", "AccruedLiabilitiesAndOtherLiabilities"] },
    { key: "olb", label: "Other liabilities", derive: rest("tl", "dep", "debt", "apl") },
    LIABILITIES,
    ...equityRows,
  ],
  cash: [
    { key: "ni2", label: "Net income", heading: "Operations", tags: ["ProfitLoss", "NetIncomeLoss"] },
    { key: "da", label: "Depreciation and amortization", tags: DEPRECIATION },
    { key: "sbc", label: "Stock-based pay", tags: STOCK_PAY },
    { key: "chfs", label: "Change in loans held for sale", out: true, tags: ["IncreaseDecreaseInLoansHeldForSale"] },
    { key: "coa", label: "Change in other assets", out: true, tags: ["IncreaseDecreaseInOtherOperatingAssets"] },
    { key: "ocfo", label: "Other operating items", derive: rest("ocf", "ni2", "da", "sbc", "chfs", "coa") },
    { key: "ocf", label: "Cash from operations", total: true, tags: flows.ocf },
    { key: "capex", label: "Capital spending", out: true, heading: "Investing", tags: ["PaymentsToAcquirePropertyPlantAndEquipment", "PaymentsToAcquireProductiveAssets"] },
    { key: "acq", label: "Acquisitions", out: true, tags: ["PaymentsToAcquireBusinessesNetOfCashAcquired"] },
    { key: "blo", label: "Loans made or bought", out: true, tags: ["PaymentsForProceedsFromLoansAndLeases", "PaymentsToAcquireLoansHeldForInvestment", "PaymentsForProceedsFromLoansReceivable"] },
    { key: "bsec", label: "Investments bought", out: true, tags: ["PaymentsToAcquireAvailableForSaleSecuritiesDebt"] },
    { key: "ssec", label: "Investments sold", tags: ["ProceedsFromSaleOfAvailableForSaleSecuritiesDebt"] },
    { key: "icfo", label: "Other investing items", derive: rest("icf", "capex", "acq", "blo", "bsec", "ssec") },
    { key: "icf", label: "Cash from investing", total: true, tags: flows.icf },
    { key: "cdep", label: "Change in deposits", heading: "Financing", tags: ["IncreaseDecreaseInDeposits"] },
    { key: "div", label: "Dividends paid", out: true, tags: ["PaymentsOfDividends", "PaymentsOfDividendsCommonStock"] },
    { key: "bb", label: "Share buybacks", out: true, tags: ["PaymentsForRepurchaseOfCommonStock"] },
    { key: "iss2", label: "Shares issued", tags: ["ProceedsFromIssuanceOfCommonStock"] },
    { key: "wh", label: "Tax paid on stock awards", out: true, tags: ["PaymentsRelatedToTaxWithholdingForShareBasedCompensation"] },
    { key: "fcfo", label: "Other financing items", derive: rest("fin", "cdep", "div", "bb", "iss2", "wh") },
    { key: "fin", label: "Cash from financing", total: true, tags: flows.fin },
    { key: "txp", label: "Income tax paid in cash", heading: "Also paid", tags: ["IncomeTaxesPaidNet", "IncomeTaxesPaid"] },
    { key: "inp", label: "Interest paid in cash", tags: ["InterestPaidNet", "InterestPaid"] },
  ],
};

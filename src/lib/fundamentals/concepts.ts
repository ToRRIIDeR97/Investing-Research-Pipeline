// One map from our canonical codes to what each source calls the line.
import { CANONICAL_CODES, type CanonicalCode } from "./contracts";

export type ConceptEntry = {
  kind: "duration" | "instant";
  unit: "money" | "perShare" | "shares";
  /** Tags in order of preference. Empty: not published by that source. */
  gaap: string[];
  ifrs: string[];
  /** Yahoo fundamentals-timeseries names, without the annual/quarterly prefix. */
  yahoo: string[];
};

const flow = (gaap: string[], ifrs: string[], yahoo: string[], unit: ConceptEntry["unit"] = "money"): ConceptEntry => ({ kind: "duration", unit, gaap, ifrs, yahoo });
const stock = (gaap: string[], ifrs: string[], yahoo: string[], unit: ConceptEntry["unit"] = "money"): ConceptEntry => ({ kind: "instant", unit, gaap, ifrs, yahoo });

export const CONCEPTS: Record<CanonicalCode, ConceptEntry> = {
  revenue: flow(["Revenues", "RevenueFromContractWithCustomerExcludingAssessedTax", "RevenueFromContractWithCustomerIncludingAssessedTax", "SalesRevenueNet", "RevenuesNetOfInterestExpense"],
    ["Revenue", "RevenueFromContractsWithCustomers", "RevenueFromSaleOfGoods", "RevenueAndOperatingIncome"], ["TotalRevenue", "OperatingRevenue"]),
  cost_of_revenue: flow(["CostOfRevenue", "CostOfGoodsAndServicesSold", "CostOfGoodsSold"], ["CostOfSales"], ["CostOfRevenue"]),
  gross_profit: flow(["GrossProfit"], ["GrossProfit"], ["GrossProfit"]),
  research_and_development: flow(["ResearchAndDevelopmentExpense", "ResearchAndDevelopmentExpenseExcludingAcquiredInProcessCost"], ["ResearchAndDevelopmentExpense"], ["ResearchAndDevelopment"]),
  selling_general_administrative: flow(["SellingGeneralAndAdministrativeExpense"], ["SellingGeneralAndAdministrativeExpense"], ["SellingGeneralAndAdministration"]),
  operating_income: flow(["OperatingIncomeLoss"], ["ProfitLossFromOperatingActivities"], ["OperatingIncome", "EBIT"]),
  interest_expense: flow(["InterestExpense", "InterestExpenseNonoperating", "InterestExpenseDebt"], ["FinanceCosts", "InterestExpense"], ["InterestExpense", "InterestExpenseNonOperating"]),
  income_tax_expense: flow(["IncomeTaxExpenseBenefit"], ["IncomeTaxExpenseContinuingOperations"], ["TaxProvision"]),
  net_income: flow(["NetIncomeLoss", "ProfitLoss"], ["ProfitLossAttributableToOwnersOfParent", "ProfitLoss", "ProfitLossFromContinuingOperations"], ["NetIncome", "NetIncomeCommonStockholders"]),
  basic_eps: flow(["EarningsPerShareBasic", "EarningsPerShareBasicAndDiluted"], ["BasicEarningsLossPerShare"], ["BasicEPS"], "perShare"),
  diluted_eps: flow(["EarningsPerShareDiluted", "EarningsPerShareBasicAndDiluted"], ["DilutedEarningsLossPerShare"], ["DilutedEPS"], "perShare"),
  diluted_shares: flow(["WeightedAverageNumberOfDilutedSharesOutstanding", "WeightedAverageNumberOfShareOutstandingBasicAndDiluted"], ["AdjustedWeightedAverageShares", "WeightedAverageShares"], ["DilutedAverageShares", "BasicAverageShares"], "shares"),
  operating_cash_flow: flow(["NetCashProvidedByUsedInOperatingActivities", "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations"], ["CashFlowsFromUsedInOperatingActivities"], ["OperatingCashFlow", "CashFlowFromContinuingOperatingActivities"]),
  capital_expenditures: flow(["PaymentsToAcquirePropertyPlantAndEquipment", "PaymentsToAcquireProductiveAssets"],
    ["PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities", "PurchaseOfPropertyPlantAndEquipment", "PurchaseOfPropertyPlantAndEquipmentIntangibleAssetsOtherThanGoodwillInvestmentPropertyAndOtherNoncurrentAssets"], ["CapitalExpenditure", "PurchaseOfPPE"]),
  // Always operating cash flow less capital spending, computed by us.
  free_cash_flow: flow([], [], []),
  depreciation_amortization: flow(["DepreciationDepletionAndAmortization", "DepreciationAndAmortization", "DepreciationAmortizationAndAccretionNet", "Depreciation"],
    ["DepreciationAndAmortisationExpense", "AdjustmentsForDepreciationAndAmortisationExpense", "DepreciationAmortisationAndImpairmentLossReversalOfImpairmentLossRecognisedInProfitOrLoss"],
    ["DepreciationAndAmortization", "DepreciationAmortizationDepletion", "ReconciledDepreciation"]),
  share_based_compensation: flow(["ShareBasedCompensation", "AllocatedShareBasedCompensationExpense"], ["AdjustmentsForSharebasedPayments"], ["StockBasedCompensation"]),
  share_repurchases: flow(["PaymentsForRepurchaseOfCommonStock", "PaymentsForRepurchaseOfEquity"], ["PaymentsToAcquireOrRedeemEntitysShares"], ["RepurchaseOfCapitalStock", "CommonStockPayments"]),
  dividends_paid: flow(["PaymentsOfDividends", "PaymentsOfDividendsCommonStock"], ["DividendsPaidClassifiedAsFinancingActivities", "DividendsPaid"], ["CashDividendsPaid", "CommonStockDividendPaid"]),
  cash_and_equivalents: stock(["CashAndCashEquivalentsAtCarryingValue", "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents", "Cash", "CashAndDueFromBanks"], ["CashAndCashEquivalents"], ["CashAndCashEquivalents", "CashAndDueFromBanks"]),
  short_term_investments: stock(["MarketableSecuritiesCurrent", "ShortTermInvestments", "AvailableForSaleSecuritiesDebtSecuritiesCurrent"], ["CurrentInvestments"], ["OtherShortTermInvestments"]),
  accounts_receivable: stock(["AccountsReceivableNetCurrent", "ReceivablesNetCurrent"], ["TradeAndOtherCurrentReceivables", "CurrentTradeReceivables"], ["AccountsReceivable"]),
  inventory: stock(["InventoryNet"], ["Inventories"], ["Inventory"]),
  total_current_assets: stock(["AssetsCurrent"], ["CurrentAssets"], ["CurrentAssets"]),
  ppe_net: stock(["PropertyPlantAndEquipmentNet"], ["PropertyPlantAndEquipment"], ["NetPPE"]),
  goodwill: stock(["Goodwill"], ["Goodwill"], ["Goodwill"]),
  intangible_assets: stock(["IntangibleAssetsNetExcludingGoodwill", "FiniteLivedIntangibleAssetsNet"], ["IntangibleAssetsOtherThanGoodwill"], ["OtherIntangibleAssets"]),
  total_assets: stock(["Assets", "LiabilitiesAndStockholdersEquity"], ["Assets", "EquityAndLiabilities"], ["TotalAssets"]),
  accounts_payable: stock(["AccountsPayableCurrent", "AccountsPayableAndAccruedLiabilitiesCurrent"], ["TradeAndOtherCurrentPayables"], ["AccountsPayable"]),
  deferred_revenue: stock(["ContractWithCustomerLiabilityCurrent", "DeferredRevenueCurrent"], ["CurrentContractLiabilities"], ["CurrentDeferredRevenue"]),
  total_current_liabilities: stock(["LiabilitiesCurrent"], ["CurrentLiabilities"], ["CurrentLiabilities"]),
  current_debt: stock(["DebtCurrent"], ["CurrentBorrowingsAndCurrentPortionOfNoncurrentBorrowings"], ["CurrentDebt"]),
  long_term_debt: stock(["LongTermDebtNoncurrent", "LongTermDebtAndCapitalLeaseObligations"], ["NoncurrentPortionOfNoncurrentBorrowings", "LongtermBorrowings"], ["LongTermDebt"]),
  total_debt: stock(["DebtLongtermAndShorttermCombinedAmount"], ["Borrowings"], ["TotalDebt"]),
  total_liabilities: stock(["Liabilities"], ["Liabilities"], ["TotalLiabilitiesNetMinorityInterest"]),
  retained_earnings: stock(["RetainedEarningsAccumulatedDeficit"], ["RetainedEarnings"], ["RetainedEarnings"]),
  stockholders_equity: stock(["StockholdersEquity", "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest"], ["EquityAttributableToOwnersOfParent", "Equity"], ["StockholdersEquity"]),
  shares_outstanding: stock(["CommonStockSharesOutstanding"], ["NumberOfSharesOutstanding"], ["OrdinarySharesNumber", "ShareIssued"], "shares"),
  net_interest_income: flow(["InterestIncomeExpenseNet"], [], ["NetInterestIncome"]),
  provision_for_credit_losses: flow(["ProvisionForLoanLeaseAndOtherLosses", "ProvisionForLoanAndLeaseLosses", "FinancingReceivableExcludingAccruedInterestCreditLossExpenseReversal"], [], ["CreditLossesProvision"]),
};

/** Cash paid out is a positive amount whatever sign the source uses. */
export const POSITIVE_CODES: ReadonlySet<CanonicalCode> = new Set(["capital_expenditures", "dividends_paid", "share_repurchases"]);
/** Averages and per-share figures can't be summed or differenced into quarters. */
export const NON_ADDITIVE: ReadonlySet<CanonicalCode> = new Set(["basic_eps", "diluted_eps", "diluted_shares"]);
export const ALL_CODES: readonly CanonicalCode[] = CANONICAL_CODES;

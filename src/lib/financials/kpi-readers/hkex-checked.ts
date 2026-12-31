// Hong Kong rows checked by hand against the filing: the figure, its unit, its period and whose it is.
// Only these are shown. A row read but not listed is not shown; a company not listed is marked unchecked.
import { kpiKey, type KpiFact, type KpiUnit } from "@/lib/research/history/kpi-tables";

/** The label as the reader gives it, its unit, the name to show where that one doesn't say whose figure it is, and the least the
 * figure can be where a report also gives a subsidiary's under the same label. */
type Checked = [source: string, unit: KpiUnit, shown?: string, least?: number];

const CHECKED: Record<string, Checked[]> = {
  // CK Hutchison
  "00001": [
    ["Total loyalty members in H&B segment", "count"],
  ],
  // HSBC Holdings
  "00005": [
    ["Common equity tier 1 capital ratio", "percent", "Common equity tier 1 ratio"],
    ["Common equity tier 1 ratio", "percent"],
    ["Cost efficiency ratio", "percent"],
    ["Liquidity coverage ratio", "percent"],
    ["Net interest margin", "percent"],
    ["Tier 1 ratio", "percent"],
    ["Total capital ratio", "percent"],
  ],
  // Sun Hung Kai Properties
  "00016": [
    ["Attributable land bank: Chinese Mainland (square feet)", "count"],
    ["Attributable land bank: Hong Kong (square feet)", "count"],
  ],
  // China Gas
  "00384": [
    ["Connectable residential users for city gas projects", "count"],
  ],
  // Sinopec
  "00386": [
    ["Crude oil production (barrels)", "count"],
    ["Domestic sales volume of refined oil products (tonnes)", "count"],
    ["Gasoline, diesel and kerosene production (tonnes)", "count"],
    ["Light chemical feedstock production (tonnes)", "count"],
    ["Natural gas production (cubic feet)", "count"],
    ["Oil and gas production (boe)", "count"],
    ["Refinery throughput (tonnes)", "count"],
    ["Total sales volume of refined oil products (tonnes)", "count"],
    ["Realised natural gas price (RMB/cubic meter)", "perUnit"],
  ],
  // HKEX
  "00388": [
    ["Chargeable ADV of metals contracts traded on the LME (lots)", "count"],
  ],
  // Tencent
  "00700": [
    ["Combined MAU of Weixin and WeChat", "count"],
    ["Mobile device MAU of QQ", "count"],
  ],
  // China Telecom
  "00728": [
    ["Mobile Subscribers", "count"],
    ["5G Network Subscribers", "count"],
    ["Wireline Broadband Subscribers", "count"],
  ],
  // PetroChina
  "00857": [
    ["Number of convenience stores", "count"],
  ],
  // Zhongsheng
  "00881": [
    ["New car sales volume (Units)", "count"],
  ],
  // China Construction Bank
  "00939": [
    ["Common Equity Tier 1 ratio", "percent"],
    ["Tier 1 ratio", "percent"],
    ["Total capital ratio", "percent"],
  ],
  // China Mobile
  "00941": [
    ["Mobile Customers", "count"],
    ["Mobile Communications: Net Additional Customers", "count"],
    ["Integrated Broadband Network Customers", "count"],
    ["Broadband Networks: Net Additional Customers", "count"],
  ],
  // China Taiping
  "00966": [
    ["Contractual service margin (HK$)", "money"],
    ["Group embedded value (HK$)", "money"],
  ],
  // China CITIC Bank
  "00998": [
    ["NPL ratio", "percent"],
    ["Allowance coverage ratio", "percent"],
    ["Capital adequacy ratio", "percent"],
    ["Tier 1 capital adequacy ratio", "percent"],
  ],
  // Kuaishou
  "01024": [
    ["Average DAUs", "count"],
    ["Average MAUs", "count"],
  ],
  // China Shenhua
  "01088": [
    ["Commercial coal production (tonnes)", "count"],
    ["Gross power generation (kWh)", "count"],
    ["Total power output dispatch (kWh)", "count"],
  ],
  // Wynn Macau Limited
  "01128": [
    ["Wynn Macau: Average Daily Rate (HK$)", "perUnit"],
    ["Wynn Macau: Occupancy", "percent"],
    ["Wynn Macau: REVPAR (HK$)", "perUnit"],
    ["Wynn Palace: Average Daily Rate (HK$)", "perUnit"],
    ["Wynn Palace: Occupancy", "percent"],
    ["Wynn Palace: REVPAR (HK$)", "perUnit"],
  ],
  // Agricultural Bank of China
  "01288": [
    ["Capital adequacy ratio", "percent"],
    ["Common Equity Tier 1 (CET1) capital adequacy ratio", "percent"],
    ["Non-performing loan ratio", "percent"],
    ["Tier 1 capital adequacy ratio", "percent"],
  ],
  // AIA
  "01299": [
    ["Embedded value (US$)", "money"],
    ["Tier 1 group capital coverage ratio", "percent"],
  ],
  // New China Life
  "01336": [
    ["Comprehensive solvency margin ratio", "percent"],
    ["Core solvency margin ratio", "percent"],
    ["Embedded Value (RMB)", "money"],
  ],
  // ICBC
  "01398": [
    ["Capital adequacy ratio", "percent"],
    ["Common equity tier 1 capital adequacy ratio", "percent"],
    ["Tier 1 capital adequacy ratio", "percent"],
  ],
  // China Tian Lun Gas
  "01600": [
    ["Newly added pipeline gas users", "count"],
    ["Total pipeline gas customers", "count"],
    ["Total pipeline gas users", "count", "Total pipeline gas customers"],
  ],
  // Postal Savings Bank of China
  "01658": [
    ["CET1 capital adequacy ratio", "percent"],
    ["Tier 1 capital adequacy ratio", "percent"],
    ["Capital adequacy ratio", "percent"],
    ["Non-performing loan ratio", "percent"],
  ],
  // Xiaomi
  "01810": [
    ["ASP of smartphones (RMB)", "perUnit"],
    ["Global MAU", "count"],
    ["MAU in Chinese Mainland", "count"],
    ["Smartphone shipments", "count"],
  ],
  // Sands China
  "01928": [
    ["Sands Macao: Average daily rate (US$)", "perUnit"],
    ["Sands Macao: Occupancy rate", "percent"],
    ["Sands Macao: Revenue per available room (US$)", "perUnit"],
    ["The Londoner Macao: Average daily rate (US$)", "perUnit"],
    ["The Londoner Macao: Occupancy rate", "percent"],
    ["The Londoner Macao: Revenue per available room (US$)", "perUnit"],
    ["The Parisian Macao: Average daily rate (US$)", "perUnit"],
    ["The Parisian Macao: Occupancy rate", "percent"],
    ["The Parisian Macao: Revenue per available room (US$)", "perUnit"],
    ["The Plaza Macao: Average daily rate (US$)", "perUnit"],
    ["The Plaza Macao: Occupancy rate", "percent"],
    ["The Plaza Macao: Revenue per available room (US$)", "perUnit"],
    ["The Venetian Macao: Average daily rate (US$)", "perUnit"],
    ["The Venetian Macao: Occupancy rate", "percent"],
    ["The Venetian Macao: Revenue per available room (US$)", "perUnit"],
    ["Shoppes at Four Seasons: Occupancy", "percent", "Shoppes at Four Seasons: Mall occupancy"],
    ["Shoppes at Londoner: Occupancy", "percent", "Shoppes at Londoner: Mall occupancy"],
    ["Shoppes at Parisian: Occupancy", "percent", "Shoppes at Parisian: Mall occupancy"],
    ["Shoppes at Venetian: Occupancy", "percent", "Shoppes at Venetian: Mall occupancy"],
  ],
  // Bank of Chongqing
  "01963": [
    ["Non-performing loan ratio", "percent"],
    ["Allowance coverage ratio", "percent"],
    ["Loan to deposit ratio", "percent"],
  ],
  // Ping An
  "02318": [
    ["Banking: Core tier 1 CAR", "percent", "Ping An Bank: Core tier 1 capital adequacy ratio"],
    ["Banking: Core tier 1 capital adequacy ratio (CAR)", "percent", "Ping An Bank: Core tier 1 capital adequacy ratio"],
    ["Banking: NPL ratio", "percent", "Ping An Bank: Non-performing loan ratio"],
    ["Banking: Non-performing loan ratio", "percent", "Ping An Bank: Non-performing loan ratio"],
    ["Banking: Provision coverage ratio", "percent", "Ping An Bank: Provision coverage ratio"],
    ["Banking: Net interest margin", "percent", "Ping An Bank: Net interest margin"],
    // The 2024 annual report gives Ping An Bank's 125.5 million under the group's label.
    ["Number of retail customers", "count", undefined, 200_000_000],
    ["Contracts per retail customer (contract)", "number"],
    ["Life & Health NBV (RMB)", "money"],
    ["Retail customers", "count", "Ping An Bank: Retail customers"],
    ["Retail AUM (RMB)", "money", "Ping An Bank: Retail AUM (RMB)"],
    ["Private banking customers", "count", "Ping An Bank: Private banking customers"],
    ["Private banking AUM (RMB)", "money", "Ping An Bank: Private banking AUM (RMB)"],
    ["Wealth management customers", "count", "Ping An Bank: Wealth management customers"],
  ],
  // PICC P&C
  "02328": [
    ["Core solvency margin ratio", "percent"],
  ],
  // Dah Sing Banking Group
  "02356": [
    ["Cost to income ratio", "percent"],
    ["Loan to deposit ratio", "percent"],
    ["Net interest margin", "percent"],
  ],
  // BOC Hong Kong
  "02388": [
    ["CET1 capital ratio", "percent"],
    ["Tier 1 capital ratio", "percent"],
    ["Total capital ratio", "percent"],
    ["Impaired loan ratio", "percent"],
  ],
  // China Life
  "02628": [
    ["Comprehensive solvency ratio", "percent"],
    ["Core solvency ratio", "percent"],
  ],
  // CNBM
  "03323": [
    ["Average selling price of cement and clinker (RMB per tonne)", "perUnit"],
    ["Average selling price – aggregate (RMB per tonne)", "perUnit"],
    ["Average selling price – cement (RMB per tonne)", "perUnit"],
    ["Average selling price – clinker (RMB per tonne)", "perUnit"],
    ["Average selling price – commercial concrete (RMB per m3)", "perUnit"],
    ["Sales volume – aggregate (tonnes)", "count"],
    ["Sales volume – cement (tonnes)", "count"],
    ["Sales volume – clinker (tonnes)", "count"],
    ["Carbon fiber: Average selling price (RMB per tonne)", "perUnit"],
    ["Coatings: Average selling price (RMB per tonne)", "perUnit"],
    ["Fiberglass: Average selling price (RMB per tonne)", "perUnit"],
    ["Carbon fiber: Sales volume (tonnes)", "count"],
    ["Coatings: Sales volume (tonnes)", "count"],
    ["Fiberglass: Sales volume (tonnes)", "count"],
    ["Gypsum board: Average selling price (RMB per m2)", "perUnit"],
    ["Lithium battery separator: Average selling price (RMB per m2)", "perUnit"],
    ["Waterproofing membrane: Average selling price (RMB per m2)", "perUnit"],
  ],
  // Bank of Communications
  "03328": [
    ["Capital adequacy ratio", "percent"],
    ["Tier-1 capital adequacy ratio", "percent"],
  ],
  // ZhongAn Online
  "06060": [
    ["Underwriting combined ratio", "percent"],
  ],
  // China Everbright Bank
  "06818": [
    ["NPL ratio", "percent"],
    ["Provision coverage ratio", "percent"],
  ],
  // HKT
  "06823": [
    ["Mobile subscribers", "count"],
    ["Post-paid subscribers", "count"],
    ["The Club members", "count"],
  ],
  // Haidilao
  "06862": [
    ["Number of self-operated Haidilao restaurants", "count"],
    ["Number of franchised Haidilao restaurants", "count"],
    ["Average table turnover rate for self-operated Haidilao restaurants (times/day)", "number"],
    ["Average spending per guest for self-operated Haidilao restaurants (RMB)", "perUnit"],
  ],
  // Sunshine Insurance
  "06963": [
    ["The Group: Comprehensive solvency ratio", "percent"],
    ["The Group: Core solvency ratio", "percent"],
    ["Sunshine Life: Comprehensive solvency ratio", "percent"],
    ["Sunshine Life: Core solvency ratio", "percent"],
    ["Sunshine P&C: Comprehensive solvency ratio", "percent"],
    ["Sunshine P&C: Core solvency ratio", "percent"],
    ["Underwriting combined ratio", "percent", "Sunshine P&C: Underwriting combined ratio"],
    ["Underwriting combined ratio (excluding guarantee insurance)", "percent", "Sunshine P&C: Underwriting combined ratio (excluding guarantee insurance)"],
    ["Underwriting expense ratio", "percent", "Sunshine P&C: Underwriting expense ratio"],
    ["Underwriting loss ratio", "percent", "Sunshine P&C: Underwriting loss ratio"],
    ["Assets under management entrusted to Sunshine AMC (RMB)", "money"],
    ["AUM entrusted by Company (RMB)", "money", "Sunshine AMC: AUM entrusted by the Company (RMB)"],
    ["AUM entrusted by third party (RMB)", "money", "Sunshine AMC: AUM entrusted by third parties (RMB)"],
  ],
  // MINISO
  "09896": [
    ["Number of stores on group level", "count"],
    ["Number of MINISO stores", "count"],
    ["Number of TOP TOY stores", "count"],
  ],
};

export const hasCheckedKpis = (code: string) => Object.hasOwn(CHECKED, code);

export function checkedKpis(code: string, facts: KpiFact[]): KpiFact[] {
  const listed = new Map((CHECKED[code] ?? []).map(([source, unit, shown, least]) => [`${kpiKey(source)}|${unit}`, { label: shown ?? source, least: least ?? -Infinity }]));
  return facts.flatMap((fact) => { const row = listed.get(`${kpiKey(fact.label)}|${fact.unit}`); return row && fact.value >= row.least ? [{ ...fact, label: row.label }] : []; });
}

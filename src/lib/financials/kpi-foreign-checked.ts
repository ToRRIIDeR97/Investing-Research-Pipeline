// The figures of foreign filers that were checked one by one against their filings: the value, and whose figure it is.
// A table's lines often don't say which subsidiary, segment or investee they count, so nothing else is shown.
// A company that rewords a line drops it until the new wording is checked. Raise FOREIGN_KPI_SOURCE after changing the list.
import { kpiKey, type KpiFact, type KpiUnit } from "@/lib/research/history/kpi-tables";

/** The label as the reader gives it, its unit, and the name to show where that one doesn't say whose figure it is. */
type Checked = [source: string, unit: KpiUnit, shown?: string];
const CHECKED: Record<number, Checked[]> = {
  // Ambev (ABEV)
  1565025: [
    ["Brazil Beer: Volume (hl)", "count"],
    ["Brazil NAB: Volume (hl)", "count"],
    ["Brazil: Volume (hl)", "count"],
    ["CAC: Volume (hl)", "count"],
    ["Canada: Volume (hl)", "count"],
    ["Ambev: Volume (hl)", "count", "Volume (hl)"],
  ],
  // Azul (AZUL)
  1432364: [
    ["ASK (km)", "count"],
    ["RPK (km)", "count"],
    ["Passengers", "count"],
    ["Load factor", "percent"],
    ["Break-even load factor", "percent"],
  ],
  // Cemig (CIG)
  1157557: [
    ["Distributed Energy (MWh)", "count"],
    ["Operating Highlights: Distributed Energy (MWh)", "count", "Distributed Energy (MWh)"],
    ["Energy sold GT + Holding (MWh)", "count"],
    ["Operating Highlights: Energy sold GT + Holding (MWh)", "count", "Energy sold GT + Holding (MWh)"],
  ],
  // Nu Holdings (NU)
  1691493: [
    ["CUSTOMER METRICS: Number of Customers", "count", "Customers"],
    ["CUSTOMER METRICS: Active Customers", "count", "Active customers"],
  ],
  // PagSeguro (PAGS)
  1712807: [
    ["Total Payment Volume (R$)", "count", "Total payment volume (R$)"],
    ["Total Payment Volume (TPV) (R$)", "count", "Total payment volume (R$)"],
    ["Total Clients", "count", "Total clients"],
    ["Active Banking Clients", "count", "Active banking clients"],
    ["Active Banking Clients (A+B)", "count", "Active banking clients"],
    ["Total Active Clients", "count", "Total active clients"],
    ["Total Active Clients (A+B+C)", "count", "Total active clients"],
  ],
  // Sabesp (SBS)
  1170858: [
    ["Number of Employees", "count", "Number of employees"],
    ["Employees at the end of each period", "count", "Number of employees"],
  ],
  // StoneCo (STNE)
  1745431: [
    ["Total TPV (R$)", "count"],
    ["CTPV (Card TPV) (R$)", "count"],
    ["MSMB TPV (R$)", "count"],
    ["Large Accounts TPV (R$)", "count"],
    ["Key Accounts TPV (R$)", "count"],
  ],
  // Ultrapar (UGP)
  1094972: [
    ["Total volume sold (m³)", "count", "Ipiranga: Fuel sales volume (m³)"],
  ],
  // Vale (VALE)
  917851: [
    ["Northern System: Own production (t)", "count", "Iron ore own production (t)"],
  ],
  // XP (XP)
  1787425: [
    ["Cards TPV (in R$ bn) (R$)", "count", "Cards TPV (R$)"],
  ],
  // HDFC Bank (the bank alone) (HDB)
  1144967: [
    ["Standalone: Capital Adequacy Ratio", "percent", "Standalone: Capital adequacy ratio"],
    ["Standalone: NPA Ratios: % of Gross NPAs to Gross Advances", "percent", "Standalone: Gross NPAs to gross advances"],
    ["Standalone: NPA Ratios: % of Net NPAs to Net Advances", "percent", "Standalone: Net NPAs to net advances"],
  ],
  // ICICI Bank (IBN)
  1103838: [
    ["Standalone: ii): Capital adequacy ratio (Basel III)", "percent", "Standalone: Capital adequacy ratio (Basel III)"],
    ["ii): Capital adequacy ratio (Basel III)", "percent", "Standalone: Capital adequacy ratio (Basel III)"],
    ["Standalone: iii): % of gross non-performing customer assets (net of write-off) to gross customer assets", "percent", "Standalone: Gross NPAs to gross customer assets"],
    ["iii): % of gross non-performing customer assets (net of write-off) to gross customer assets", "percent", "Standalone: Gross NPAs to gross customer assets"],
    ["Standalone: iv): % of net non-performing customer assets to net customer assets", "percent", "Standalone: Net NPAs to net customer assets"],
    ["iv): % of net non-performing customer assets to net customer assets", "percent", "Standalone: Net NPAs to net customer assets"],
    ["Gross non-performing loans as a percentage of gross loans", "percent"],
    ["Net non-performing loans as a percentage of net loans", "percent"],
    ["Total branches and extension counters", "count"],
  ],
  // Infosys (INFY)
  1067491: [
    ["Total employees", "count"],
    ["Voluntary Attrition % (LTM - IT Services)", "percent"],
  ],
  // MakeMyTrip (MMYT)
  1495153: [
    ["Unit Metrics: Hotels and Packages – Room nights", "count", "Hotels and Packages – Room nights"],
    ["Unit Metrics: Standalone Hotels – Room nights", "count", "Standalone Hotels – Online – Room nights"],
    ["Unit Metrics: Standalone Hotels – Online – Room nights", "count", "Standalone Hotels – Online – Room nights"],
  ],
  // Toyota (TM)
  1094517: [
    ["Vehicle Production (units)", "count"],
    ["Vehicle Sales (units)", "count"],
    ["Total Retail Unit Sales [Toyota, Daihatsu and Hino] (units)", "count"],
    ["Foreign Exchange Rates: Number of Employees", "count", "Number of employees"],
  ],
  // Mitsubishi UFJ (MUFG)
  67088: [
    ["Total capital ratio", "percent", "MUFG: Total capital ratio"],
    ["Tier 1 capital ratio", "percent", "MUFG: Tier 1 capital ratio"],
    ["Common Equity Tier 1 capital ratio", "percent", "MUFG: Common Equity Tier 1 capital ratio"],
    ["BK Consolidated: Total capital ratio", "percent", "MUFG Bank (consolidated): Total capital ratio"],
    ["BK Consolidated: Tier 1 capital ratio", "percent", "MUFG Bank (consolidated): Tier 1 capital ratio"],
    ["BK Non-consolidated: Total capital ratio", "percent", "MUFG Bank (non-consolidated): Total capital ratio"],
    ["BK Non-consolidated: Tier 1 capital ratio", "percent", "MUFG Bank (non-consolidated): Tier 1 capital ratio"],
    ["BK Non-consolidated: Common Equity Tier 1 capital ratio", "percent", "MUFG Bank (non-consolidated): Common Equity Tier 1 capital ratio"],
    ["TB Consolidated: Total capital ratio", "percent", "Mitsubishi UFJ Trust (consolidated): Total capital ratio"],
    ["TB Consolidated: Tier 1 capital ratio", "percent", "Mitsubishi UFJ Trust (consolidated): Tier 1 capital ratio"],
    ["TB Consolidated: Common Equity Tier 1 capital ratio", "percent", "Mitsubishi UFJ Trust (consolidated): Common Equity Tier 1 capital ratio"],
    ["TB Non-consolidated: Total capital ratio", "percent", "Mitsubishi UFJ Trust (non-consolidated): Total capital ratio"],
    ["TB Non-consolidated: Tier 1 capital ratio", "percent", "Mitsubishi UFJ Trust (non-consolidated): Tier 1 capital ratio"],
    ["TB Non-consolidated: Common Equity Tier 1 capital ratio", "percent", "Mitsubishi UFJ Trust (non-consolidated): Common Equity Tier 1 capital ratio"],
    ["BK Consolidated: Common Equity Tier 1 capital ratio", "percent", "MUFG Bank (consolidated): Common Equity Tier 1 capital ratio"],
    ["MUFG Bank: Common Equity Tier 1 capital ratio", "percent", "MUFG Bank (consolidated): Common Equity Tier 1 capital ratio"],
    ["Capital ratios: Leverage ratio", "percent", "MUFG: Leverage ratio"],
    ["Non-performing loans ratio", "percent", "MUFG: Non-performing loans ratio"],
    ["Non-consolidated: Non-performing loans ratio", "percent", "MUFG Bank (non-consolidated): Non-performing loans ratio"],
  ],
  // Sumitomo Mitsui (SMFG)
  1022837: [
    ["SMFG Consolidated: Common Equity Tier 1 risk-weighted capital ratio", "percent", "SMFG: Common Equity Tier 1 risk-weighted capital ratio"],
    ["SMFG Consolidated: Tier 1 risk-weighted capital ratio", "percent", "SMFG: Tier 1 risk-weighted capital ratio"],
    ["SMFG Consolidated: Leverage ratio", "percent", "SMFG: Leverage ratio"],
    ["Nonconsolidated: SMBC Consolidated: Common Equity Tier 1 risk-weighted capital ratio", "percent", "SMBC (consolidated): Common Equity Tier 1 risk-weighted capital ratio"],
    ["Nonconsolidated: SMBC Consolidated: Tier 1 risk-weighted capital ratio", "percent", "SMBC (consolidated): Tier 1 risk-weighted capital ratio"],
    ["Nonconsolidated: SMBC Consolidated: Leverage ratio", "percent", "SMBC (consolidated): Leverage ratio"],
    ["SMBC Nonconsolidated: Common Equity Tier 1 risk-weighted capital ratio", "percent", "SMBC (non-consolidated): Common Equity Tier 1 risk-weighted capital ratio"],
    ["SMBC Nonconsolidated: Tier 1 risk-weighted capital ratio", "percent", "SMBC (non-consolidated): Tier 1 risk-weighted capital ratio"],
    ["SMBC Nonconsolidated: Leverage ratio", "percent", "SMBC (non-consolidated): Leverage ratio"],
  ],
  // Mizuho (MFG)
  1335730: [
    ["NPL ratio[1]/[2]", "percent", "Non-performing loan ratio (consolidated)"],
    ["Non-consolidated: NPL ratio[1]/[2]", "percent", "Mizuho Bank and Mizuho Trust combined: Non-performing loan ratio"],
    ["Non-consolidated: NPL ratio[3]/[4]", "percent", "Mizuho Bank: Non-performing loan ratio"],
  ],
  // Nomura (NMR)
  1163653: [
    ["Consolidated Capital Adequacy Ratios: Common equity Tier 1 capital ratio", "percent", "Common equity Tier 1 capital ratio"],
    ["Consolidated Capital Adequacy Ratios: Tier 1 capital ratio", "percent", "Tier 1 capital ratio"],
    ["Consolidated Capital Adequacy Ratios: Consolidated capital adequacy ratio", "percent", "Consolidated capital adequacy ratio"],
    ["Consolidated Capital Adequacy Ratios: Consolidated Leverage Ratio", "percent", "Consolidated Leverage Ratio"],
    ["Cost-to-income ratio", "percent", "Wholesale: Cost-to-income ratio"],
  ],
  // KB Financial (lines that don't say whether they are the group's or the bank's are left out) (KB)
  1445930: [
    ["Delinquency ratios (at year end): Non-performing loan ratio", "percent", "KB Kookmin Card: Non-performing loan ratio"],
    ["Interest expense: Net interest margin", "percent", "Net interest margin"],
    ["Tier I capital: Total Tier I and Tier II capital adequacy ratio", "percent", "Total capital ratio"],
    ["Tier I capital: Tier II capital adequacy ratio", "percent", "Tier II capital adequacy ratio"],
    ["Kookmin Bank: Total Tier I and Tier II capital adequacy ratio", "percent"],
    ["Kookmin Bank: Tier I capital adequacy ratio", "percent"],
    ["Kookmin Bank: Common equity Tier I capital adequacy ratio", "percent"],
    ["Kookmin Bank: Tier II capital adequacy ratio", "percent"],
  ],
  // KT (KT)
  892450: [
    ["Total number of mobile subscribers", "count"],
    ["MNO mobile subscribers", "count"],
    ["PSTN and VoIP lines in service", "count"],
    ["PSTN lines in service", "count"],
    ["Local lines in service", "count"],
    ["Group lines in service", "count"],
    ["VoIP lines in service", "count"],
  ],
  // Shinhan (SHG)
  1263043: [
    ["Contents Shinhan Bank: Liquidity coverage ratio (A/B)", "percent", "Shinhan Bank: Liquidity coverage ratio"],
    ["Shinhan Bank: Liquidity coverage ratio (A/B)", "percent", "Shinhan Bank: Foreign currency liquidity coverage ratio"],
  ],
  // SK Telecom (SKM)
  1015650: [
    ["Number of subscribers: SK Telecom", "count", "SK Telecom: Wireless subscribers"],
    ["Wireless Subscribers", "count", "SK Telecom: Wireless subscribers"],
    ["5G Subscribers", "count", "SK Telecom: 5G subscribers"],
    ["Monthly Churn Rate", "percent", "SK Telecom: Monthly churn rate"],
    ["Billing ARPU (KRW)", "number", "SK Telecom: Billing ARPU (KRW)"],
  ],
  // Woori (WF)
  1264136: [
    ["Common Equity Tier 1 ratio", "percent"],
    ["Tier 1 capital ratio", "percent"],
    ["Total capital ratio", "percent"],
  ],
  // Barclays (BCS)
  312069: [
    ["Common equity tier 1 ratio", "percent"],
    ["UK leverage ratio", "percent"],
    ["Funding and liquidity: Liquidity coverage ratio", "percent", "Liquidity coverage ratio"],
    ["Barclays UK: Performance measures: Net interest margin", "percent", "Barclays UK: Net interest margin"],
    ["Barclays US Consumer Bank: Performance measures: Net interest margin", "percent", "Barclays US Consumer Bank: Net interest margin"],
  ],
  // BP (BP)
  313807: [
    ["upstream production (boe/d)", "count", "Upstream production (boe/d)"],
  ],
  // HSBC (HSBC)
  1089113: [
    ["Capital ratios: Common equity tier 1 ratio", "percent", "Common equity tier 1 ratio"],
    ["Capital ratios on a transitional basis: Common equity tier 1 ratio", "percent", "Common equity tier 1 ratio"],
    ["Capital, leverage and liquidity: Common equity tier 1 capital ratio", "percent", "Common equity tier 1 ratio"],
    ["Capital ratios on an end point basis: Common equity tier 1 ratio", "percent", "Common equity tier 1 ratio (end point basis)"],
    ["Capital ratios: Tier 1 ratio", "percent", "Tier 1 ratio"],
    ["Capital ratios on a transitional basis: Tier 1 ratio", "percent", "Tier 1 ratio"],
    ["Capital ratios on an end point basis: Tier 1 ratio", "percent", "Tier 1 ratio (end point basis)"],
    ["Capital ratios: Total capital ratio", "percent", "Total capital ratio"],
    ["Capital ratios on a transitional basis: Total capital ratio", "percent", "Total capital ratio"],
    ["Capital, leverage and liquidity: Total capital ratio", "percent", "Total capital ratio"],
    ["Capital ratios on an end point basis: Total capital ratio", "percent", "Total capital ratio (end point basis)"],
    ["Capital, leverage and liquidity: Leverage ratio", "percent", "Leverage ratio"],
    ["Capital, leverage and liquidity: Liquidity coverage ratio", "percent", "Liquidity coverage ratio"],
    ["Net interest margin", "percent"],
    ["Reported results: Net interest margin", "percent", "Net interest margin"],
    ["Cost efficiency ratio", "percent"],
    ["Reported results: Cost efficiency ratio", "percent", "Cost efficiency ratio"],
  ],
  // Lloyds (LYG)
  1160106: [
    ["CET1 ratio", "percent"],
    ["Common equity tier 1 ratio", "percent", "CET1 ratio"],
    ["Tier 2: regulatory adjustments: Common equity tier 1 capital ratio", "percent", "CET1 ratio"],
    ["Tier 1 capital ratio", "percent"],
    ["Tier 2: regulatory adjustments: Tier 1 capital ratio", "percent", "Tier 1 capital ratio"],
    ["Total capital ratio", "percent"],
    ["Tier 2: regulatory adjustments: Total capital ratio", "percent", "Total capital ratio"],
    ["Loan to deposit ratio", "percent"],
    ["Loan to deposit ratioA", "percent", "Loan to deposit ratio"],
    ["Exposure measure: UK leverage ratio", "percent", "UK leverage ratio"],
    ["Deconsolidation adjustments1: UK leverage ratio", "percent", "UK leverage ratio"],
    ["UK leverage ratio", "percent"],
    ["Exposure measure: Leverage ratio (including central bank claims)", "percent", "Leverage ratio (including central bank claims)"],
    ["Deconsolidation adjustments1: Leverage ratio (including central bank claims)", "percent", "Leverage ratio (including central bank claims)"],
    ["Exposure measure: MREL leverage ratio", "percent", "MREL leverage ratio"],
    ["Deconsolidation adjustments1: MREL leverage ratio", "percent", "MREL leverage ratio"],
  ],
  // NatWest (NWG)
  844150: [
    ["Performance key metrics and ratios: Net interest margin", "percent", "Net interest margin"],
    ["Performance key metrics and ratios: Net interest margin (NIM)", "percent", "Net interest margin"],
    ["Capital and leverage: Common Equity Tier 1 (CET1) ratio", "percent", "CET1 ratio"],
    ["Capital and leverage: Total capital ratio", "percent", "Total capital ratio"],
    ["Capital and leverage: UK leverage ratio", "percent", "UK leverage ratio"],
    ["Derivatives: UK leverage ratio", "percent", "UK leverage ratio"],
    ["UK leverage ratio", "percent"],
    ["UK average leverage ratio", "percent"],
    ["Liquidity and funding: Liquidity Coverage Ratio (LCR)", "percent", "Liquidity coverage ratio"],
    ["Liquidity and funding: Average Liquidity Coverage Ratio (LCR)", "percent", "Average liquidity coverage ratio"],
    ["Expected credit loss (ECL) provision coverage ratio", "percent", "Expected credit loss provision coverage ratio"],
    ["ECL provision coverage in Stage 2", "percent"],
    ["Assets under management and administration (AUMA) (GBP)", "count", "Assets under management and administration (GBP)"],
    ["Balance sheet: Assets under management and administration (AUMA) (GBP)", "count", "Assets under management and administration (GBP)"],
  ],
  // Shell (SHEL)
  1306965: [
    ["Oil and gas production available for sale (boe/d)", "count"],
    ["Liquids production available for sale (boe/d)", "count", "Upstream: Liquids production available for sale (b/d)"],
    ["UPSTREAM: Liquids production available for sale (boe/d)", "count", "Upstream: Liquids production available for sale (b/d)"],
    ["Natural gas production available for sale", "count", "Upstream: Natural gas production available for sale (scf/d)"],
    ["UPSTREAM: Natural gas production available for sale", "count", "Upstream: Natural gas production available for sale (scf/d)"],
    ["Total production available for sale (boe/d)", "count", "Upstream: Total production available for sale (boe/d)"],
    ["UPSTREAM: Total production available for sale (boe/d)", "count", "Upstream: Total production available for sale (boe/d)"],
    ["Marketing sales volumes (boe/d)", "count", "Marketing: Sales volumes (b/d)"],
    ["Chemicals sales volumes (t)", "count", "Chemicals: Sales volumes (t)"],
    ["CHEMICALS AND PRODUCTS: Chemicals sales volumes (t)", "count", "Chemicals: Sales volumes (t)"],
  ],
};

export const hasCheckedKpis = (cik: string) => Number(cik) in CHECKED;

export function checkedKpis(cik: string, facts: KpiFact[]): KpiFact[] {
  const listed = new Map((CHECKED[Number(cik)] ?? []).map(([source, unit, shown]) => [`${kpiKey(source)}|${unit}`, shown ?? source]));
  return facts.flatMap((fact) => { const label = listed.get(`${kpiKey(fact.label)}|${fact.unit}`); return label ? [{ ...fact, label }] : []; });
}

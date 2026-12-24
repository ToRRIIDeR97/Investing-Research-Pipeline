import type { RetrievalNeed } from "./retrieve";

export const FOUNDER_ORIGIN_NEED: RetrievalNeed = {
  key: "founder_origin",
  query: "founder founders co-founder cofounder founded founding history origin origins started began launched",
  sourceRoles: ["founder_and_company_history"],
  maxPassages: 6,
};

export const FOUNDER_FILINGS_NEED: RetrievalNeed = {
  key: "founder_origin_filings",
  query: "founded founder founders co-founder cofounder founding history organization origin",
  sourceRoles: ["regulatory_filing", "company_investor_relations", "proxy_and_governance"],
  maxPassages: 3,
};

export const GOVERNANCE_NEED: RetrievalNeed = {
  key: "governance",
  query: "voting power class B votes per share beneficial ownership controlling shareholder controlled company executive compensation repurchase",
  sourceRoles: ["regulatory_filing", "proxy_and_governance"],
  maxPassages: 8,
};

export const FOUNDER_NEED_KEYS = [FOUNDER_ORIGIN_NEED.key, FOUNDER_FILINGS_NEED.key];

const ROLE_QUERIES: Record<string, string> = {
  regulatory_filing: "revenue segment margin operating income cash flow working capital credit loss loan customer funds liquidity risk",
  company_investor_relations: "strategy business model segment customers products growth platform",
  earnings_release: "revenue net income growth margin quarter results guidance",
  earnings_exhibit: "revenue net income growth margin quarter results guidance",
  earnings_presentation: "revenue growth margin users volume guidance outlook",
  earnings_transcript: "guidance outlook margin growth competition demand investment",
  proxy_and_governance: "compensation incentive board director ownership shareholder",
  peer_company_primary: "competition market share revenue growth pricing customers",
  industry_primary: "market size industry growth competition regulation penetration",
  customer_or_channel: "customers merchants sellers buyers channel adoption",
  supplier_or_partner: "partners suppliers agreement logistics payments",
  regulatory_or_government: "regulation license regulator central bank rules compliance",
  macro_dataset: "inflation interest rate currency exchange gdp unemployment",
  market_data: "price market capitalization shares volume valuation",
};

export const HEADLINE_KPIS: Record<string, string[]> = {
  operating_company_core: ["segment revenue | revenue by segment", "paying customers | active customers | number of customers", "units shipped | unit volume", "average selling price | ASP", "employees | headcount"],
  advertising_platform: ["daily active people | DAP | daily active users | DAU", "monthly active people | monthly active users | MAU", "average revenue per person | ARPP | average revenue per user | ARPU", "ad impressions", "average price per ad", "active advertisers | number of advertisers"],
  marketplace: ["gross merchandise volume | GMV | gross merchandise value", "active buyers", "active sellers", "orders placed | number of orders", "take rate"],
  payments_network: ["total payment volume | TPV", "payment transactions | transactions processed", "active accounts", "take rate", "transaction margin"],
  lender: ["loan originations | originations", "loans receivable", "net interest margin | NIM", "provision for credit losses", "net charge-off rate | net charge-offs", "delinquency rate | delinquencies"],
  bank: ["net interest margin | NIM", "net interest income", "total deposits", "total loans | loans held for investment", "provision for credit losses", "net charge-offs", "CET1 capital ratio | common equity tier 1", "efficiency ratio"],
  logistics_network: ["shipment volume | package volume | average daily volume", "revenue per shipment | revenue per piece", "network capacity utilization | load factor", "on-time delivery"],
  subscription_software: ["annual recurring revenue | ARR", "net revenue retention | net dollar retention", "paying customers | customers with ARR", "remaining performance obligations | RPO", "paid subscribers"],
  consumer_brand: ["comparable sales | same-store sales", "units sold", "average selling price", "store count | number of stores", "gross margin"],
  industrial_hardware: ["backlog", "book-to-bill | new orders", "units shipped | deliveries", "average selling price", "capacity utilization"],
  commodity_producer: ["production volume | production", "realized price | average realized price", "unit cash cost | cash cost per", "all-in sustaining cost | AISC", "proved reserves | reserves"],
  holding_company: ["net asset value per share | NAV per share", "look-through earnings", "portfolio company values | gross asset value"],
  etf_fund: ["assets under management | AUM", "net flows | net inflows", "expense ratio", "tracking difference | tracking error"],
  emerging_market_multi_country: ["revenue by country", "local currency growth | constant currency", "foreign exchange impact | FX impact"],
};

export function headlineKpis(archetypeKeys: string[]): string[] {
  const lists = archetypeKeys.map(key => HEADLINE_KPIS[key]).filter((list): list is string[] => Boolean(list));
  return [...new Set((lists.length ? lists : [HEADLINE_KPIS.operating_company_core]).flat())];
}

export const kpiPhrases = (kpis: string[]) => [...new Set(kpis.flatMap(kpi => kpi.split("|").map(term => term.trim()).filter(Boolean)))];

const KPI_CLASSIFICATION_RULES: { archetype: string; sic?: [number, number][]; text?: RegExp; unless?: RegExp }[] = [
  { archetype: "advertising_platform", sic: [[7311, 7319]], text: /interactive media|internet content|social media|advertising|search engine/i },
  { archetype: "subscription_software", sic: [[7372, 7372]], text: /software|saas/i },
  { archetype: "bank", sic: [[6020, 6036]], text: /\bbank/i },
  { archetype: "lender", sic: [[6140, 6163]], text: /consumer finance|lending|mortgage/i },
  { archetype: "lender", text: /credit services/i, unless: /payment|card network|transaction processing|\bvisa\b|mastercard|american express/i },
  { archetype: "payments_network", text: /payment|transaction processing|card network|credit services/i },
  { archetype: "marketplace", sic: [[5961, 5961]], text: /internet retail|marketplace|e-?commerce/i },
  { archetype: "logistics_network", sic: [[4210, 4231], [4510, 4731]], text: /trucking|freight|logistics|delivery|airlines|railroads|integrated shipping/i },
  { archetype: "commodity_producer", sic: [[1000, 1499], [2911, 2911]], text: /\boil\b|\bgas\b|mining|metals|gold|copper|coal|uranium/i, unless: /utilit|regulated|distribution/i },
  { archetype: "industrial_hardware", sic: [[3500, 3569], [3580, 3599], [3700, 3799]], text: /machinery|aerospace|semiconductor equipment|electrical equipment|industrial (?:products|equipment|distribution)/i },
  { archetype: "consumer_brand", sic: [[2000, 2399], [5810, 5813]], text: /apparel|footwear|beverages|packaged foods|household|restaurants|consumer electronics|luxury/i },
  { archetype: "holding_company", sic: [[6719, 6719]], text: /holding company|conglomerate/i },
];

export function kpiArchetypes(archetypeKeys: string[], classification: { sector?: string | null; industry?: string | null; sic?: string | number | null; sicDescription?: string | null; assetKind?: string | null }): string[] {
  const sic = Number(classification.sic);
  const text = [classification.sector, classification.industry, classification.sicDescription].filter(Boolean).join(" ");
  const byText = new Set<string>();
  const bySic = new Set<string>();
  for (const rule of KPI_CLASSIFICATION_RULES) {
    if (rule.unless?.test(text)) continue;
    if (text && rule.text?.test(text)) byText.add(rule.archetype);
    else if (Number.isFinite(sic) && sic > 0 && rule.sic?.some(([low, high]) => sic >= low && sic <= high)) bySic.add(rule.archetype);
  }
  if (classification.assetKind === "fund") byText.add("etf_fund");
  const composed = archetypeKeys.filter(key => key !== "operating_company_core" && HEADLINE_KPIS[key]);
  const specific = [...new Set([...composed, ...byText, ...bySic])];
  const sicOnly = [...bySic].some(key => !byText.has(key) && !composed.includes(key));
  return specific.length && !sicOnly ? specific : [...specific, "operating_company_core"];
}

const KPI_SOURCE_ROLES = ["regulatory_filing", "earnings_release", "earnings_exhibit", "earnings_presentation", "earnings_transcript", "company_investor_relations"];

export function evidencePassageBudget(documentCount: number, env: Record<string, string | undefined> = process.env): number {
  const perDocument = Number(env.RESEARCH_EVIDENCE_PASSAGES_PER_SOURCE || 4);
  const max = Number(env.RESEARCH_EVIDENCE_PASSAGES_MAX || 128);
  return Math.max(32, Math.min(max, Math.round(documentCount * perDocument)));
}

const OVERFLOW_ROLES = ["regulatory_filing", "earnings_release"];

export function rolePassageShares(roles: string[], budget: number, counts?: Record<string, number>): Record<string, number> {
  const shares: Record<string, number> = {};
  if (!roles.length) return shares;
  if (!counts) {
    for (const role of roles) shares[role] = Math.max(3, Math.floor(budget / roles.length));
    return shares;
  }
  const cap = (role: string) => counts[role] ?? Infinity;
  let open = [...roles];
  let left = budget;
  for (;;) {
    const weight = open.reduce((sum, role) => sum + Math.sqrt(Math.max(1, counts[role] ?? 1)), 0);
    const want = new Map(open.map(role => [role, Math.max(3, Math.floor(left * Math.sqrt(Math.max(1, counts[role] ?? 1)) / weight))]));
    const capped = open.filter(role => want.get(role)! >= cap(role));
    if (!capped.length) {
      for (const role of open) shares[role] = want.get(role)!;
      break;
    }
    for (const role of capped) { shares[role] = cap(role); left -= cap(role); }
    open = open.filter(role => !capped.includes(role));
    if (!open.length) break;
  }
  let spare = budget - Object.values(shares).reduce((sum, n) => sum + n, 0);
  for (const role of [...OVERFLOW_ROLES, ...roles.filter((role) => !OVERFLOW_ROLES.includes(role))]) {
    if (spare <= 0 || !(role in shares)) continue;
    const add = Math.min(spare, cap(role) - shares[role]);
    shares[role] += add;
    spare -= add;
  }
  return shares;
}

export function evidenceNeeds(roles: string[], asset: { name: string }, options: { passageBudget?: number; kpis?: string[]; rolePassages?: Record<string, number> } = {}): RetrievalNeed[] {
  const unique = [...new Set(roles.filter(Boolean))];
  const budget = options.passageBudget || 32;
  const kpiRoles = unique.filter(role => KPI_SOURCE_ROLES.includes(role));
  const kpi: RetrievalNeed[] = options.kpis?.length && kpiRoles.length
    ? [{ key: "headline_kpis", query: kpiPhrases(options.kpis).join(" "), phrases: kpiPhrases(options.kpis), sourceRoles: kpiRoles, maxPassages: Math.max(6, Math.floor(budget / 4)) }]
    : [];
  const governanceRoles = GOVERNANCE_NEED.sourceRoles!.filter(role => unique.includes(role));
  const governance: RetrievalNeed[] = governanceRoles.length ? [{ ...GOVERNANCE_NEED, sourceRoles: governanceRoles }] : [];
  const founder = [
    ...(unique.includes("founder_and_company_history") ? [FOUNDER_ORIGIN_NEED] : []),
    ...(unique.some(role => FOUNDER_FILINGS_NEED.sourceRoles!.includes(role)) ? [FOUNDER_FILINGS_NEED] : []),
  ];
  const roleKeys = unique.filter(role => role !== "founder_and_company_history");
  const shares = rolePassageShares(roleKeys,
    budget - (kpi[0]?.maxPassages || 0) - (governance[0]?.maxPassages || 0), options.rolePassages);
  const byRole = roleKeys
    .map(role => ({ key: `role:${role}`, query: ROLE_QUERIES[role] || `${asset.name} business revenue growth risk`, sourceRoles: [role], maxPassages: shares[role] }))
    .filter(need => need.maxPassages > 0);
  return [...founder, ...kpi, ...governance, ...byRole];
}

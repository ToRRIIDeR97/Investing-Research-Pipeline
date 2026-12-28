// Which lines and words of Hong Kong results are operating figures. A line matching none of these is left out.
/** `stock` is taken on a day, `flow` over a period, `either` as its heading says. */
export type Kind = "stock" | "flow" | "either";
export type Want = "count" | "money" | "percent" | "per" | "number";
export type Term = { match: RegExp; group: string; kind: Kind; want: Want[]; /** Named like an accounting line, but the company's own measure. */ own?: true };

const CUSTOMERS = "Customers and users", SALES = "Sales growth and pricing", VOLUMES = "Volumes and activity", STORES = "Stores and locations";
const PRODUCTION = "Production and capacity", PROPERTY = "Property", BANKING = "Banking and credit";

/** The first that matches wins, so the narrow ones come first. */
export const TERMS: Term[] = [
  { match: /same[- ]store|like[- ]for[- ]like|comparable (store|restaurant|sales)/i, group: SALES, kind: "flow", want: ["percent"], own: true },
  { match: /net interest (margin|spread)\b|\bnim\b/i, group: BANKING, kind: "flow", want: ["percent"], own: true },
  { match: /cost[- ](to[- ])?income ratio|cost efficiency ratio|combined (operating )?ratio|(?<!impairment )\bloss ratio|expense ratio/i, group: BANKING, kind: "flow", want: ["percent"], own: true },
  { match: /(non[- ]performing|impaired|overdue) loans? ratio|\bnpl ratio|(provision|allowance) coverage|coverage ratio (for|of) .*(non[- ]performing|impaired)|(common equity )?tier[- ](1|one)\b.*(ratio|adequacy|\bcar\b)|\bcet[- ]?1\b.*ratio|^total capital (adequacy )?ratio|capital adequacy ratio|solvency (margin )?ratio|liquidity coverage ratio|net stable funding ratio|loan[- ]to[- ]deposit ratio|credit card delinquency/i, group: BANKING, kind: "stock", want: ["percent"], own: true },
  { match: /(value of new business|\bvonb\b|\bnbv\b|new business value).{0,20}margin|\bnbv margin|\bvonb margin/i, group: BANKING, kind: "flow", want: ["percent"], own: true },
  { match: /^(group )?(value of new business|new business value)\b|\bvonb\b|\bnbv\b|annuali[sz]ed new premiums|\banp\b|total weighted premium income|\btwpi\b/i, group: BANKING, kind: "flow", want: ["money"], own: true },
  { match: /assets under management|\baum\b|client assets|embedded value$|contractual service margin$/i, group: BANKING, kind: "stock", want: ["money"], own: true },
  // A price or revenue per head is money: without a currency it isn't plain what the figure is.
  { match: /\barpu\b|\barpa\b|\barppu\b|average (monthly )?revenue per/i, group: SALES, kind: "flow", want: ["money", "per"], own: true },
  { match: /\bdou\b|\bmou\b/i, group: SALES, kind: "flow", want: ["per", "number"], own: true },
  { match: /revpar|revenue per available|average (daily )?(room )?rate\b|\badr\b/i, group: SALES, kind: "flow", want: ["money", "per"], own: true },
  { match: /average (selling price|sales price|unit price)|\basps?\b|(average )?reali[sz]ed (\w+ ){0,2}price|average (spending|spend|check|ticket|order value) per|average (consumption|spending) per/i, group: SALES, kind: "flow", want: ["money", "per"], own: true },
  { match: /(table|seat) turnover( rate)?/i, group: SALES, kind: "flow", want: ["number"], own: true },
  { match: /load factor/i, group: VOLUMES, kind: "flow", want: ["percent"] },
  { match: /rental reversion/i, group: PROPERTY, kind: "flow", want: ["percent"] },
  { match: /occupancy/i, group: PROPERTY, kind: "either", want: ["percent"] },
  { match: /gross merchandise|\bgmv\b|gross transaction (value|volume)|total payment volume|contracted sales|attributable sales|gross bookings/i, group: SALES, kind: "flow", want: ["money"], own: true },
  { match: /(order )?backlog|order book|orders? (on|in) hand|new (orders|contracts) (secured|signed|value)/i, group: PRODUCTION, kind: "stock", want: ["money"] },
  { match: /average daily (turnover|volume|traded value|trading value)|\badtv?\b|\badv\b/i, group: VOLUMES, kind: "flow", want: ["money", "count"], own: true },
  { match: /\breserves\b.*(boe|barrel|tonne|cubic|\bcf\b|ounce|bcf|bbl)|(proved|proven|recoverable|marketable) .{0,30}reserves/i, group: PRODUCTION, kind: "stock", want: ["count"] },
  { match: /(installed|generating|generation|production|annual) capacity|capacity .{0,30}\((mw|gw)\)/i, group: PRODUCTION, kind: "stock", want: ["count", "number"] },
  { match: /gross floor area|\bgfa\b|land bank|(rentable|leasable|lettable) (floor )?area/i, group: PROPERTY, kind: "stock", want: ["count", "number"] },
  { match: /\b(passengers? (carried|traffic|numbers?|trips|boardings)|number of passengers|patronage|ridership|cargo (and mail )?(carried|volume|tonnage)|(revenue|available) (passenger|seat|tonne|freight)[- ](kilomet|tonne)|\b(rpk|ask|rtk|atk|rftk|aftk)s?\b)/i, group: VOLUMES, kind: "flow", want: ["count", "number"] },
  { match: /shipments?\b|units? sold|(vehicles?|cars) (sold|delivered|deliveries)|deliveries\b|sales volume|volume of .{0,40}sold|throughput|room nights|\bteus?\b|number of (\w+ )?(transactions|orders|trips|visits)|\border volume/i, group: VOLUMES, kind: "flow", want: ["count", "number"] },
  { match: /\bproduction\b|\boutput\b|power generat|(electricity|power) (sent out|sold|generated)|(gross|net) (power )?generation/i, group: PRODUCTION, kind: "flow", want: ["count", "number"] },
  { match: /net (additions?|additional|increase in (the )?number).*(subscriber|customer|user|member|connection|store)|(subscriber|customer|user|member|connection|store)s? .*net (additions?|adds)/i, group: CUSTOMERS, kind: "flow", want: ["count"] },
  { match: /\b(mau|maus|dau|daus)\b|(monthly|daily) active|(paying|active) (users|accounts|members)/i, group: CUSTOMERS, kind: "stock", want: ["count"] },
  { match: /contracts per (retail )?customer/i, group: CUSTOMERS, kind: "stock", want: ["number"] },
  { match: /subscribers?\b|subscriptions\b|\bcustomers\b|\bmembers\b|\busers\b|connections\b|broadband lines/i, group: CUSTOMERS, kind: "stock", want: ["count"] },
  { match: /number of .{0,30}(agents|planners|advisers)\b|^(exclusive |individual |life insurance sales )?agents$/i, group: CUSTOMERS, kind: "stock", want: ["count"] },
  { match: /\b(stores|shops|outlets|restaurants|hotels|branches|points of sale|\bpos\b|cinemas|clinics)\b|number of .{0,30}(store|shop|outlet|restaurant|hotel|aircraft|vessels|rooms|tables|gaming)|fleet size|\baircraft in (the )?fleet/i, group: STORES, kind: "stock", want: ["count"] },
  { match: /number of (full[- ]time )?employees|total (number of )?employees|headcount/i, group: VOLUMES, kind: "stock", want: ["count"] },
];

/** Money lines of the statements and their notes, and what only follows from other figures. */
export const ACCOUNTING = /revenue(?![- ](passenger|tonne|freight|seat|per ))|(?<!table |seat )turnover(?! rate)|\bcosts?\b|expense|profit|\bloss(es)?\b|income|\bassets?\b|liabilit|\bcash\b|dividend|\btax|equity|borrow|\bdebts?\b|receivable|payable|deposits?\b|loans?\b|advances?\b|depreciation|amorti|impairment|provision|\bshares?\b|consideration|investment|\bgains?\b|fair value|commission|spares|inventor|bonds?\b|securities|amounts? (due|from)|\bfees?\b|expenditure|allowance|premiums? (reserve|received)|written off|balance(s)? with|deferred|prepa|contract(s)? (asset|liabilit)|interest\b|largest|concentration|lease payments|rental(?! reversion)|retail sales|^sales of(?!.*volume)|to total assets|total equity|revenue recogni|contracts with customers|five (major|largest)/i;
/** Changes and shares that follow from the figures themselves, and what is promised. */
export const DERIVED = /chang(e|ed|es)\b|\bgrowth\b|increase[sd]?\b|decrease[sd]?\b|y\.?o\.?y|as a (percentage|%)|% of|proportion|contribution|guidance|target|forecast|expected|sensitivity|assum|threshold|requirement|minimum|maximum|weighting/i;

export const termFor = (label: string): Term | null => TERMS.find((t) => t.match.test(label)) ?? null;

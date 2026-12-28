// Operating figures a Hong Kong company gives only in sentences: "In September 2026, our global MAU reached 771.9 million."
// A sentence is used when it names the period being reported, a measure made only of known words, and one exact value.
import { kpiKey, type KpiFact, type KpiUnit } from "@/lib/research/history/kpi-tables";
import { datesIn, iso, MONTH, MONTHS } from "./hkex-periods";
import type { HkexContext } from "./hkex-tables";

/** Every word a measure's name may hold, so a name can't take in the rest of a sentence. */
const WORDS = new Set(("global globally overall total average monthly daily paying paid active smartphone smartphones tablet tablets smart tv tvs ev evs nev vehicle vehicles new connected iot devices device " +
  "users user chinese mainland china overseas hong kong macau in of our the on platform aiot weixin wechat mobile qq internet services service vas fee-based subscriptions subscription video music " +
  "mau maus dau daus shipments shipment deliveries delivery asp selling price subscribers members member membership customers customer stores store retail number excluding including and with five or more 5g broadband fixed-line").split(" "));

const MEASURE = "(?:MAUs?|DAUs?|shipments|deliveries|ASP|average selling price|subscribers|subscriptions|members|users)";
const QUALIFIER = "(?:(?:\\s(?:of|on|in)\\s(?:our\\s|the\\s)?[\\w×-]+(?:\\s[\\w×-]+){0,3}?)?)";
const PAREN = "(?:\\s?\\([^()]{0,80}\\))?";
const VERB = "(?:\\s(?:further\\s)?(?:reached|was|were|amounted to|totall?ed|stood at|(?:increased|grew|rose|decreased|declined) (?:by [\\d.]+% (?:year-over-year |year-on-year |quarter-over-quarter )?)?to))";
const VALUE = "(?:\\s(?:approximately|about|a record(?: high)?(?: of)?|an all-time high of))*\\s(?<cur>RMB|HK\\$|US\\$)?(?<num>\\d{1,3}(?:,\\d{3}){0,4}(?:\\.\\d{1,3})?|\\d{1,9}(?:\\.\\d{1,3})?)(?:\\s(?<scale>thousand|million|billion))?(?![\\d%]|[.,]\\d| ?(?:per |\\/))";
const SAID = new RegExp(`\\b(?:the |our |its )(?<subject>(?:[\\w×-]+ ){0,6}?${MEASURE})${PAREN}(?<rest>${QUALIFIER}${QUALIFIER})${PAREN}(?<middle>,? (?:in|for) [^,]{0,40}?,?)?${VERB}${VALUE}`, "gi");
/** "we delivered 108,796 new vehicles" */
const DELIVERED = /\bwe (?:also )?delivered (?:a (?:record high |total )?of )?(\d{1,3}(?:,\d{3}){1,3}) (?:new )?(?:smart )?(?:EV )?vehicles\b/i;

const UNSURE = /\b(expect|will|target|guidance|forecast|plan(s|ned)? to|aim|by the end of next|estimated to|cumulative|since|more than|over \d|exceed\w*|nearly|almost|up to|peak|record(ed)? (single|highest daily))\b|according to/i;
const ORDINAL = ["first", "second", "third", "fourth"];

type Period = { months: 0 | 3 | 12; end: string };

/** The period a sentence speaks of, when it is the one the filing reports. `stock` measures may be taken on its last day. */
function periodOf(sentence: string, context: HkexContext, stock: boolean): Period | null {
  const end = context.reported!, year = Number(end.slice(0, 4)), month = Number(end.slice(5, 7));
  const quarter = Math.ceil(((month - context.yearEndMonth + 24 - 1) % 12 + 1) / 3);
  const at = /\b(?:as of|as at|at) /i.exec(sentence), dates = datesIn(sentence);
  // A date that isn't the period's end belongs to some other figure.
  if (dates.some((d) => d.year && iso(d.year, d.month, d.day) !== end)) return null;
  if (at && dates.length) return stock && dates.every((d) => d.month === month) ? { months: 0, end } : null;
  const inMonth = new RegExp(`\\b(?:in|for) (${MONTH}) (20\\d\\d)`, "i").exec(sentence);
  if (inMonth) return stock && Number(inMonth[2]) === year && MONTHS.indexOf(inMonth[1].slice(0, 3).toLowerCase()) + 1 === month ? { months: 0, end } : null;
  const named = /\b(first|second|third|fourth) quarter(?: of (?:the year )?(20\d\d))?/i.exec(sentence);
  if (named) {
    const same = ORDINAL.indexOf(named[1].toLowerCase()) + 1 === quarter && (!named[2] || (context.yearEndMonth === 12 && Number(named[2]) === year));
    return same ? { months: 3, end } : null;
  }
  if (/\b(this quarter|the quarter|three months ended)\b/i.test(sentence)) return context.form === "final" ? null : { months: 3, end };
  if (context.form === "final" && month === context.yearEndMonth) {
    const inYear = new RegExp(`\\b(?:in|for|during) (?:the year )?${year}\\b(?! ?(?:-|to|\\d))`, "i");
    if (context.yearEndMonth === 12 && inYear.test(sentence)) return { months: 12, end };
    if (/\b(for|during) the year\b/i.test(sentence)) return { months: 12, end };
  }
  return null;
}

/** One stable name for the measure, or null when it holds a word we don't know. */
function nameOf(subject: string): string | null {
  let s = subject.replace(/\s+/g, " ").replace(/^number of /i, "").replace(/\b(the|our|its) /gi, "").trim();
  if (s.toLowerCase().split(" ").some((w) => !WORDS.has(w.replace(/[^\w-]/g, "")))) return null;
  s = s.replace(/\bmonthly active users\b/i, "MAU").replace(/\bdaily active users\b/i, "DAU").replace(/\bMAUs\b/i, "MAU").replace(/\bDAUs\b/i, "DAU").replace(/\baverage selling price\b/i, "ASP");
  // A company's shipments are worldwide unless it says where.
  s = s.replace(/^global (?=.*(shipments|deliveries))/i, "");
  return s && s[0].toUpperCase() + s.slice(1);
}

const GROUPS: [RegExp, string][] = [[/land bank/i, "Property"], [/ASP/, "Sales growth and pricing"], [/shipment|deliver/i, "Volumes and activity"], [/./, "Customers and users"]];
const SCALE: Record<string, number> = { thousand: 1e3, million: 1e6, billion: 1e9 };

/** A developer's land: "the Group’s attributable land bank in Hong Kong had reached about 56.4 million square feet". */
const LAND = new RegExp(String.raw`\battributable land bank(?: (?:in|on) (?:the )?(?<where>Hong Kong|(?:Chinese )?Mainland))?(?: of| had reached| amounted to| stood at)(?: (?:about|approximately|some))? (?<num>\d{1,3}(?:\.\d{1,2})?) million square feet(?: of gross floor area)?(?: (?:in|on) (?:the )?(?<after>Hong Kong|(?:Chinese )?Mainland))?`, "i");

export function sentenceFacts(paragraphs: string[], context: HkexContext): KpiFact[] {
  if (!context.reported) return [];
  const found = new Map<string, KpiFact[]>();
  const add = (label: string, unit: KpiUnit, period: Period, value: number) => {
    const id = `${kpiKey(label)}|${period.months}|${period.end}`;
    found.set(id, [...(found.get(id) ?? []), { label, group: GROUPS.find(([re]) => re.test(label))![1], unit, value, ...period, said: true }]);
  };
  for (const paragraph of paragraphs.slice(0, 3000)) {
    for (const sentence of paragraph.slice(0, 3000).replace(/year- /g, "year-").split(/(?<=[.;!?])\s+(?=[“"A-Z•])/)) {
      if (sentence.length > 600 || !/\d/.test(sentence) || UNSURE.test(sentence)) continue;
      const delivered = DELIVERED.exec(sentence), flow = delivered ? periodOf(sentence, context, false) : null;
      if (delivered && flow) add("Vehicles delivered", "count", flow, Number(delivered[1].replace(/,/g, "")));
      const land = LAND.exec(sentence), day = land ? periodOf(sentence, context, true) : null, where = land?.groups!.where ?? land?.groups!.after;
      if (land && day?.months === 0 && where) add(`Attributable land bank: ${/mainland/i.test(where) ? "Chinese Mainland" : "Hong Kong"} (square feet)`, "count", day, Math.round(Number(land.groups!.num) * 1e6));
      for (const hit of sentence.matchAll(SAID)) {
        const g = hit.groups!, label = nameOf(g.subject + g.rest);
        if (!label) continue;
        const price = /ASP/.test(label), counted = /shipment|deliver/i.test(label);
        // The words just before the value may name the period again; the sentence has to agree with itself.
        const period = periodOf(sentence, context, !price && !counted);
        const number = Number(g.num.replace(/,/g, "")) * (g.scale ? SCALE[g.scale.toLowerCase()] : 1);
        if (!period || (price || counted) === (period.months === 0)) continue;
        if (price ? !g.cur || g.scale : g.cur || number < 1000 || (!g.scale && !g.num.includes(","))) continue;
        // A price in any other money than the report's own isn't comparable with the rest.
        if (price && g.cur !== context.currency) continue;
        add(price ? `${label} (${g.cur})` : label, price ? "perUnit" : "count", period, Number(number.toPrecision(12)));
      }
    }
  }
  // Two different values under one name can't both be right.
  return [...found.values()].flatMap((all) => (all.every((f) => Math.abs(f.value - all[0].value) <= Math.abs(all[0].value) * 0.001) ? [all[0]] : []));
}

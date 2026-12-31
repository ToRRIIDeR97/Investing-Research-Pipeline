import { daysBetween, type Calendar } from "./dataset";
import type { SegmentsData, StatementRow } from "./types";

export type XbrlDocument = { instance: string; labels: string | null; filed: string; form: string };
type Context = { axis: string; member: string; start: string; end: string };

const AXES: Record<string, string> = {
  "us-gaap:StatementBusinessSegmentsAxis": "segment",
  "srt:ProductOrServiceAxis": "product",
  "us-gaap:ProductOrServiceAxis": "product",
  "srt:StatementGeographicalAxis": "region",
  "us-gaap:StatementGeographicalAxis": "region",
};
Object.assign(AXES, { "ifrs-full:SegmentsAxis": "segment", "ifrs-full:ProductsAndServicesAxis": "product", "ifrs-full:GeographicalAreasAxis": "region" });
const CONSOLIDATION = /(^|:)(ConsolidationItemsAxis|SegmentReportingInformationProfitLossAxis)$/;
const OPERATING = /OperatingSegmentsMember$/;
const REVENUE = ["RevenueFromContractWithCustomerExcludingAssessedTax", "Revenues", "RevenuesNetOfInterestExpense", "RevenueFromContractWithCustomerIncludingAssessedTax", "SalesRevenueNet"];
const HEADING: Record<string, string> = { segment: "Revenue by segment", product: "Revenue by product and service", region: "Revenue by region" };
const MAX_ROWS = 14;

const point = (code: number) => (code > 31 && code < 0x110000 ? String.fromCodePoint(code) : " ");
export const plainLabel = (s: string) => s.replace(/&(?:amp;)+/g, "&").replace(/&#x([0-9a-f]+);/gi, (_, h) => point(parseInt(h, 16))).replace(/&#(\d+);/g, (_, n) => point(Number(n)))
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&apos;/g, "’").replace(/&quot;/g, '"').replace(/\s*\[Member\]$/i, "").replace(/(\s*\(\d+\))+$/, "").replace(/\bThree Six Five\b/g, "365").replace(/\s+Segments?$/i, "").replace(/\s+/g, " ").trim()
  .replace(/^[A-Z][A-Z ]{5,}$/, (name) => name.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase()));

function contexts(xml: string): Map<string, Context> {
  const out = new Map<string, Context>();
  for (const m of xml.matchAll(/<(?:xbrli:)?context\s+id="([^"]+)"[^>]*>([\s\S]*?)<\/(?:xbrli:)?context>/g)) {
    const body = m[2];
    const start = /<(?:xbrli:)?startDate>([^<]+)</.exec(body)?.[1]?.trim(), end = /<(?:xbrli:)?endDate>([^<]+)</.exec(body)?.[1]?.trim();
    if (!start || !end || /typedMember/.test(body)) continue;
    const members = [...body.matchAll(/<xbrldi:explicitMember\s+dimension="([^"]+)"[^>]*>([^<]+)</g)].map((x) => [x[1], x[2].trim()]);
    const main = members.filter(([axis]) => AXES[axis]), other = members.filter(([axis]) => !AXES[axis]);
    if (!members.length) { out.set(m[1], { axis: "total", member: "", start, end }); continue; }
    if (main.length !== 1 || other.some(([axis, member]) => !(CONSOLIDATION.test(axis) && OPERATING.test(member)))) continue;
    out.set(m[1], { axis: AXES[main[0][0]], member: main[0][1], start, end });
  }
  return out;
}

export function memberLabels(xml: string | null): Map<string, string> {
  const out = new Map<string, string>(), rank = new Map<string, number>();
  if (!xml) return out;
  const names = new Map([...xml.matchAll(/<(?:link:)?loc\b[^>]*>/g)].map((m) => [/xlink:label="([^"]+)"/.exec(m[0])?.[1] ?? "", /xlink:href="[^"#]*#([^"]+)"/.exec(m[0])?.[1] ?? ""]));
  const arcs = new Map([...xml.matchAll(/<(?:link:)?labelArc\b[^>]*>/g)].map((m) => [/xlink:to="([^"]+)"/.exec(m[0])?.[1] ?? "", names.get(/xlink:from="([^"]+)"/.exec(m[0])?.[1] ?? "") ?? ""]));
  for (const m of xml.matchAll(/<(?:link:)?label\b([^>]*)>([^<]*)</g)) {
    const role = /xlink:role="[^"]*\/([A-Za-z]+)"/.exec(m[1])?.[1] ?? "";
    const id = arcs.get(/xlink:label="([^"]+)"/.exec(m[1])?.[1] ?? "");
    const score = role === "terseLabel" ? 3 : role === "label" ? 2 : 0;
    if (!id || !score || !m[2].trim() || (rank.get(id) ?? 0) >= score) continue;
    rank.set(id, score);
    out.set(id, plainLabel(m[2]));
  }
  return out;
}

const spaced = (member: string) => member.split(":").pop()!.replace(/(Segment)?Member$/, "").replace(/([a-z])([A-Z])/g, "$1 $2").trim();

function partsOf(keys: string[], values: Record<string, Record<string, number>>, measure: string): string[] {
  const totals = values[`${measure}|total|`] ?? {};
  const latest = Object.keys(totals).sort().reverse().find((p) => keys.some((k) => values[k]?.[p] !== undefined));
  if (!latest) return [];
  const held = keys.filter((k) => values[k]?.[latest] !== undefined);
  if (measure !== "rev" || held.length > 14) return held;
  const total = totals[latest], near = (sum: number) => Math.abs(sum - total) <= Math.abs(total) * 0.005;
  let best: string[] | null = null;
  for (let mask = 1; mask < 1 << held.length; mask++) {
    const chosen = held.filter((_, i) => mask & (1 << i));
    if (chosen.length > (best?.length ?? 1) && near(chosen.reduce((s, k) => s + values[k][latest], 0))) best = chosen;
  }
  return best ?? held;
}

type Measure = "rev" | "profit";
/** What one filing states about segments, without the rest of the file. */
export type SegmentFacts = { filed: string; form: string; facts: { measure: Measure; axis: string; member: string; start: string; end: string; value: number }[]; labels: Record<string, string> };
const PROFIT = /^(?:us-gaap:(?:OperatingIncomeLoss|SegmentReportingInformationOperatingIncomeLoss)|[a-z0-9]+:[A-Za-z]*ContributionProfit(?:Loss)?)$/;

export function segmentFacts(doc: XbrlDocument): SegmentFacts {
  const ctx = contexts(doc.instance), names = memberLabels(doc.labels);
  const facts: SegmentFacts["facts"] = [], labels: Record<string, string> = {};
  for (const m of doc.instance.matchAll(/<([A-Za-z0-9-]+):([A-Za-z0-9]+)\s([^>]*?)>\s*(-?[\d.]+)\s*<\//g)) {
    const concept = `${m[1]}:${m[2]}`, rank = m[1] === "us-gaap" ? REVENUE.indexOf(m[2]) : concept === "ifrs-full:Revenue" ? 0 : -1;
    const measure: Measure | null = rank >= 0 ? "rev" : PROFIT.test(concept) ? "profit" : null;
    if (!measure) continue;
    const c = ctx.get(/contextRef="([^"]+)"/.exec(m[3])?.[1] ?? "");
    if (!c || (measure === "profit" && c.axis !== "segment" && c.axis !== "total")) continue;
    facts.push({ measure, ...c, value: Number(m[4]) });
    const label = names.get(c.member.replace(":", "_"));
    if (label) labels[c.member] = label;
  }
  return { filed: doc.filed, form: doc.form, facts, labels };
}

export function readSegments(documents: (XbrlDocument | SegmentFacts)[], calendar: Calendar): SegmentsData {
  const a: SegmentsData["a"] = {}, q: SegmentsData["q"] = {}, running: SegmentsData["q"] = {};
  const names = new Map<string, string>(), order = new Map<string, number>(), meta = new Map<string, { axis: string; member: string; measure: Measure }>();
  const ordered = [...documents].sort((x, y) => y.filed.localeCompare(x.filed));
  for (const doc of ordered) {
    const { facts, labels } = "facts" in doc ? doc : segmentFacts(doc), seen = new Map<string, number>();
    for (const { measure, value, ...c } of facts) {
      const slot = calendar.place(c.end), span = daysBetween(c.start, c.end);
      if (!slot) continue;
      const key = `${measure}|${c.axis}|${c.member}`;
      const store = span >= 78 && span <= 100 ? q : span >= 345 && span <= 380 && slot.quarter === 4 ? a : Math.abs(span - slot.quarter * 91.3125) < 14 ? running : null;
      if (!store) continue;
      const period = store === a ? String(slot.year) : `${slot.year}-${slot.quarter}`, id = `${key}|${period}|${store === a ? "a" : store === q ? "q" : "r"}`;
      if (store[key]?.[period] !== undefined && !(seen.has(id) && Math.abs(value) > Math.abs(seen.get(id)!))) continue;
      (store[key] ??= {})[period] = value;
      seen.set(id, value);
      if (c.axis === "total") continue;
      if (!order.has(key)) order.set(key, order.size);
      meta.set(key, { axis: c.axis, member: c.member, measure });
      if (!names.has(c.member)) { const label = labels[c.member]; if (label) names.set(c.member, label); }
    }
  }
  for (const [key, years] of Object.entries(a)) for (const [year, total] of Object.entries(years)) {
    const target = (q[key] ??= {});
    if (target[`${year}-4`] !== undefined) continue;
    const three = [1, 2, 3].map((n) => target[`${year}-${n}`]), nine = running[key]?.[`${year}-3`];
    if (three.every((v) => v !== undefined)) target[`${year}-4`] = total - three.reduce((s, v) => s + v, 0);
    else if (nine !== undefined) target[`${year}-4`] = total - nine;
  }
  const byName = new Map<string, string>();
  for (const [key, v] of [...meta].sort((x, y) => Object.keys(q[y[0]] ?? {}).length - Object.keys(q[x[0]] ?? {}).length)) {
    const id = `${v.measure}|${v.axis}|${(names.get(v.member) ?? spaced(v.member)).toLowerCase()}`, main = byName.get(id);
    if (!main) { byName.set(id, key); continue; }
    a[main] = { ...a[key], ...a[main] }; q[main] = { ...q[key], ...q[main] }; meta.delete(key);
  }
  const newest = Math.max(0, ...Object.values(a).flatMap((y) => Object.keys(y).map(Number)));
  const rows: StatementRow[] = [];
  const add = (measure: Measure, axis: string, heading: string) => {
    const keys = [...meta].filter(([, v]) => v.axis === axis && v.measure === measure).map(([k]) => k)
      .filter((k) => a[k]?.[String(newest)] !== undefined || (q[k] && Object.keys(q[k]).some((p) => Number(p.split("-")[0]) >= newest)))
      .filter((k) => !/Total|Reportable|AllOther.*Eliminat|IntersegmentElimination|NonUs$/i.test(meta.get(k)!.member));
    if (keys.length < 2) return;
    const parts = new Set([...partsOf(keys, a, measure), ...partsOf(keys, q, measure)]);
    const size = (k: string) => Math.abs(a[k]?.[String(newest)] ?? Object.values(q[k] ?? {}).at(-1) ?? 0);
    const sorted = keys.filter((k) => !parts.size || parts.has(k)).sort((x, y) => size(y) - size(x)).slice(0, MAX_ROWS);
    sorted.forEach((key, i) => rows.push({ key: `seg:${key}`, label: names.get(meta.get(key)!.member) ?? spaced(meta.get(key)!.member), total: false, unit: "money", flow: true, ...(i ? {} : { heading }) }));
  };
  add("rev", "segment", HEADING.segment);
  add("profit", "segment", "Profit by segment");
  add("rev", "product", HEADING.product);
  add("rev", "region", HEADING.region);
  const pick = (source: Record<string, Record<string, number>>) => Object.fromEntries(rows.map((r) => [r.key, source[r.key.slice(4)] ?? {}]));
  return { rows, a: pick(a), q: pick(q), note: rows.length ? null : "This company doesn't break its revenue down in the filings we can read." };
}

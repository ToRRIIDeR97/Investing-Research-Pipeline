import { plainLabel, price as exactPrice } from "./plain-english";
import type { ResearchMemo } from "./research-memo";

export const NONE = "—";

const PRODUCT_WORDS = /^(e_?mail|i_phone|i_pad)$/i;
const lower = (text: string) => (/^[A-Z][a-z]/.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text);

export function plainProse(value: unknown): string {
  return String(value ?? "")
    .replace(/https?:\/\/\S+|\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/gi, (match) => (match.startsWith("http") || PRODUCT_WORDS.test(match) ? match : lower(plainLabel(match))))
    .replace(/-?\d+\.\d{5,}/g, (match) => String(Number(Number(match).toPrecision(4))))
    .replace(/\s+([,.;:])/g, "$1")
    .trim();
}

export function shortName(name: string): string {
  const test = /\s*\(test\)\s*$/i.test(name) ? " (Test)" : "";
  const short = name.replace(/\s*\(test\)\s*$/i, "").replace(/[,.]?\s+(incorporated|inc|corporation|corp|company|co|limited|ltd|plc|llc|holdings?|group|n\.?v|s\.?a|a\.?g)\.?$/i, "").replace(/[,\s]+$/, "");
  return `${short || name}${test}`;
}

export type View = { label: string; tone: "good" | "bad" | "neutral" };

/** The view the report reached, or the same rule applied to another price (today's). */
export function viewOf(memo: ResearchMemo, at: number | null = memo.verdict.price): View {
  return viewAt(memo.verdict.valuationComplete ? memo.verdict.values.base : null, at);
}

export function viewAt(base: number | null, price: number | null): View {
  if (base === null) return { label: "Not valued yet", tone: "neutral" };
  if (price === null) return { label: "No price to compare", tone: "neutral" };
  const gap = base / price - 1;
  if (Math.abs(gap) < 0.05) return { label: "Fairly priced", tone: "neutral" };
  return gap < 0 ? { label: "Not worth the price", tone: "bad" } : { label: "Worth more than the price", tone: "good" };
}

export function headline(memo: ResearchMemo, name: string): string {
  const { valuationComplete, values, price } = memo.verdict, who = shortName(name);
  if (!valuationComplete || values.base === null) return `We can’t put a value on ${who} yet`;
  if (price === null) return `${who} is worth about ${sharePrice(values.base, memo.currency)} a share`;
  if (values.bull !== null && values.bull < price) return `${who} costs more than even our best case says it’s worth`;
  if (values.bear !== null && values.bear > price) return `${who} costs less than even our worst case says it’s worth`;
  const gap = values.base / price - 1;
  if (Math.abs(gap) < 0.05) return `${who} is priced about right`;
  return gap < 0 ? `${who} costs more than we think it’s worth` : `${who} looks cheap for what it’s worth`;
}

export function sharePrice(value: number | null | undefined, currency = "USD"): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return NONE;
  if (value < 0) return "Below $0".replace("$", exactPrice(0, currency, true).replace(/0\.00$/, ""));
  return exactPrice(value, currency, true);
}

export function gapText(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return NONE;
  if (value <= -1) return "Wiped out";
  const rounded = Math.round(value * 100);
  return `${rounded > 0 ? "+" : rounded < 0 ? "−" : ""}${Math.abs(rounded)}%`;
}

export function dayText(value: unknown, withYear = true): string {
  if (!value) return NONE;
  const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(String(value)) ? `${value}T00:00:00Z` : String(value));
  if (Number.isNaN(date.getTime())) return NONE;
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "long", ...(withYear ? { year: "numeric" } : {}), timeZone: "UTC" });
}

export function cutLead(text: string, max = 320): { lead: string; rest: string } {
  const clean = plainProse(text);
  if (clean.length <= max) return { lead: clean, rest: "" };
  const sentences = clean.match(/[^.!?]+(?:[.!?](?!\s|$)[^.!?]*)*[.!?]+(?:\s|$)|[^.!?]+$/g) ?? [clean];
  let lead = "";
  for (const sentence of sentences) { if (lead && lead.length + sentence.length > max) break; lead += sentence; }
  return { lead: lead.trim(), rest: clean.slice(lead.length).trim() };
}

export type Odds = { bear: number; base: number; bull: number };
export function oddsOf(memo: ResearchMemo): Odds {
  const chance = (type: string) => memo.valuation?.cases.find((c) => c.type === type)?.probability ?? null;
  const bear = chance("bear"), bull = chance("bull");
  if (bear === null || bull === null || bear + bull > 1) return { bear: 25, base: 50, bull: 25 };
  const b = Math.round(bear * 100), u = Math.round(bull * 100);
  return { bear: b, base: 100 - b - u, bull: u };
}
export function moveOdds(odds: Odds, which: "bear" | "bull", value: number): Odds {
  const next = Math.max(0, Math.min(100, Math.round(value))), other = Math.min(which === "bear" ? odds.bull : odds.bear, 100 - next);
  const bear = which === "bear" ? next : other, bull = which === "bull" ? next : other;
  return { bear, bull, base: 100 - bear - bull };
}
export function weighted(values: { bear: number | null; base: number | null; bull: number | null }, odds: Odds): number | null {
  if (values.bear === null || values.base === null || values.bull === null) return null;
  return (values.bear * odds.bear + values.base * odds.base + values.bull * odds.bull) / 100;
}

export type Assumptions = { growth: number; multiple: number; wanted: number; years: number };
export function worthToday(now: number, price: number | null, a: Assumptions) {
  const later = now * (1 + a.growth / 100) ** a.years, sale = later * a.multiple, value = sale / (1 + a.wanted / 100) ** a.years;
  return { later, value, gap: price ? value / price - 1 : null, yearly: price && sale > 0 ? (sale / price) ** (1 / a.years) - 1 : null };
}

const DECISIONS: Record<string, string> = { approved_for_tracking: "Approved for tracking", approved_for_position: "Approved to buy", watchlist: "On the watchlist", reject: "Rejected", needs_more_work: "Needs more work" };
export const decisionLabel = (value: unknown): string | null => { const key = String(value ?? "").toLowerCase(); return key ? DECISIONS[key] ?? plainLabel(key) : null; };

const TEST_BASIS: Record<string, string> = { "price yfinance only": "Price trend", "price valuation fundamental": "Price, valuation and results", "asset specific external": "Outside signals" };

export function testName(name: string | null | undefined): string {
  if (!name) return "Trading-rule test";
  const [basis, ...rest] = name.split(" + "), words = plainProse(rest.join(" + ")).replace(/\s+confirmation$/i, "").toLowerCase();
  const first = TEST_BASIS[basis.trim().toLowerCase().replace(/_/g, " ")] ?? plainProse(basis);
  return words ? `${first}, confirmed by ${words}` : first;
}

export function plainFailure(raw: string | null | undefined): string | null {
  const text = String(raw ?? "");
  if (/budget|spending cap/i.test(text)) return "The research stopped because it reached its spending cap.";
  if (/financial statements are incomplete|do not reconcile/i.test(text)) return "The research stopped because the company’s financial statements were incomplete or didn’t add up.";
  if (/HTTP (401|403)\b|api key/i.test(text)) return "The AI provider didn’t accept the key. Check it in Settings.";
  if (/HTTP 429|rate.?limit/i.test(text)) return "The AI provider is busy. Try again in a few minutes.";
  if (/HTTP 5\d\d|fetch failed|ECONN|ETIMEDOUT/i.test(text)) return "A service didn’t answer. Try again in a few minutes.";
  if (/structured output|validation failed|missing required keys|attempts exhausted/i.test(text)) return "The AI’s answer didn’t come back in the expected form, even after retries.";
  const empty = /analysis module "?([a-z0-9_]+)"? has no substantive task/i.exec(text);
  if (empty) return `The ${empty[1].replace(/_/g, " ")} analysis came back without usable content.`;
  return null;
}

export function stopReason(raw: string | null | undefined): string {
  const text = String(raw ?? "").trim();
  if (!text) return "The research stopped before the report was ready.";
  const known = plainFailure(text);
  if (known) return known;
  const words = plainProse(text.replace(/\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/gi, "").replace(/\s{2,}/g, " "));
  return words.match(/^.{20,}?[.!?](?=\s|$)/)?.[0] ?? words;
}

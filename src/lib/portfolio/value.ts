// What the holdings are worth. Pure: quotes and rates are passed in.
import { listingUnit } from "@/lib/quant/benchmarks";
import { cents, formatScaled, fromNumber, parseDecimal, plain, pow10, RATE_PLACES, roundDiv, ZERO } from "./decimal";
import type { Holding } from "./types";

/** `currency` is the code Yahoo uses, which may be a minor unit such as GBp. */
export type Quote = { price: number; currency: string; day: string } | { error: string };
export type Rate = { rate: bigint; source: "Yahoo Finance" | "Frankfurter" | "same currency"; day: string | null };

export type HoldingRow = Holding & {
  price: string | null;
  price_source: "Yahoo Finance" | "your price" | "cash" | null;
  price_day: string | null;
  rate: string | null;
  /** In the reporting currency, to the cent. */
  worth: string | null;
  cost: string | null;
  gain: string | null;
  gain_share: number | null;
  share: number | null;
  /** Why the holding isn't counted. */
  reason: string | null;
  /** A problem with the quote even though a manual price was used. */
  note: string | null;
};

export type Valuation = {
  currency: string;
  rows: HoldingRow[];
  total: string | null;
  cost: string | null;
  gain: string | null;
  gain_share: number | null;
  counted: number;
  not_counted: { id: string; symbol: string; reason: string }[];
  classes: { name: string; value: string; share: number }[];
};

const CENT_DIVISOR = pow10(8 + 8 + RATE_PLACES - 2);
const MILLION = BigInt(1_000_000);
const toCents = (raw: bigint) => roundDiv(raw, CENT_DIVISOR);
const ratio = (part: bigint, whole: bigint) => (whole > ZERO ? Number((part * MILLION) / whole) / 1_000_000 : null);

function chosenPrice(h: Holding, quote: Quote | undefined): { price: bigint; source: HoldingRow["price_source"]; day: string | null; note: string | null } | { reason: string } {
  if (h.asset_class === "Cash") return { price: pow10(8), source: "cash", day: null, note: null };
  let market: { price: bigint; day: string } | null = null, problem: string | null = null;
  if (!quote || "error" in quote) problem = quote?.error ?? "No quote";
  else {
    const unit = listingUnit(quote.currency), price = fromNumber(quote.price);
    if (!unit || price === null || price <= ZERO) problem = "Yahoo Finance has no usable price";
    else if (unit.currency !== h.currency) problem = `Yahoo Finance quotes this in ${unit.currency}, but the holding is in ${h.currency}`;
    else market = { price: unit.factor === 0.01 ? roundDiv(price, BigInt(100)) : price, day: quote.day };
  }
  const manual = h.manual_price === null ? null : parseDecimal(h.manual_price);
  if (manual !== null && (!market || (h.priced_on !== null && h.priced_on >= market.day))) return { price: manual, source: "your price", day: h.priced_on, note: problem };
  return market ? { ...market, source: "Yahoo Finance", note: null } : { reason: problem! };
}

export function valueHoldings(holdings: Holding[], quotes: Map<string, Quote>, rates: Map<string, Rate | null>, currency: string): Valuation {
  let total = ZERO, totalCost = ZERO, everyCost = true;
  const classTotals = new Map<string, bigint>(), raws: (bigint | null)[] = [];
  const rows = holdings.map((h): HoldingRow => {
    const blank: HoldingRow = { ...h, price: null, price_source: null, price_day: null, rate: null, worth: null, cost: null, gain: null, gain_share: null, share: null, reason: null, note: null };
    const chosen = chosenPrice(h, quotes.get(h.symbol));
    if ("reason" in chosen) { raws.push(null); return { ...blank, reason: chosen.reason }; }
    const priced = { ...blank, price: plain(chosen.price), price_source: chosen.source, price_day: chosen.day, note: chosen.note };
    const rate = h.currency === currency ? { rate: pow10(RATE_PLACES) } : rates.get(h.currency);
    const quantity = parseDecimal(h.quantity);
    if (!rate || quantity === null) { raws.push(null); return { ...priced, reason: quantity === null ? "The quantity can’t be read" : `No exchange rate from ${h.currency} to ${currency}` }; }
    const raw = quantity * chosen.price * rate.rate;
    const unitCost = h.unit_cost === null ? null : parseDecimal(h.unit_cost);
    const rawCost = unitCost === null ? null : quantity * unitCost * rate.rate;
    total += raw; raws.push(raw);
    if (rawCost === null) everyCost = false; else totalCost += rawCost;
    classTotals.set(h.asset_class, (classTotals.get(h.asset_class) ?? ZERO) + raw);
    return { ...priced, rate: formatScaled(rate.rate, RATE_PLACES), worth: cents(toCents(raw)),
      cost: rawCost === null ? null : cents(toCents(rawCost)), gain: rawCost === null ? null : cents(toCents(raw - rawCost)),
      gain_share: rawCost === null ? null : ratio(raw - rawCost, rawCost) };
  });
  rows.forEach((row, i) => { if (raws[i] !== null) row.share = ratio(raws[i]!, total); });
  const counted = raws.filter((r) => r !== null).length;
  const gain = counted > 0 && everyCost;
  return {
    currency, rows, counted,
    total: counted ? cents(toCents(total)) : null,
    cost: gain ? cents(toCents(totalCost)) : null,
    gain: gain ? cents(toCents(total - totalCost)) : null,
    gain_share: gain ? ratio(total - totalCost, totalCost) : null,
    not_counted: rows.filter((r) => r.reason).map((r) => ({ id: r.id, symbol: r.symbol, reason: r.reason! })),
    classes: [...classTotals].sort((a, b) => (b[1] > a[1] ? 1 : b[1] < a[1] ? -1 : 0))
      .map(([name, raw]) => ({ name, value: cents(toCents(raw)), share: ratio(raw, total) ?? 0 })),
  };
}

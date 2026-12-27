// Money as decimal strings and scaled integers. No floats are ever added together.

export const PLACES = 8;
/** Exchange rates keep more places, so a small rate such as IDR to USD isn't cut to four figures. */
export const RATE_PLACES = 12;

// The compile target predates bigint literals, so constants are built with BigInt().
export const ZERO = BigInt(0);
export const pow10 = (places: number) => BigInt(`1${"0".repeat(places)}`);

const PLAIN = /^(\d{1,12})(?:\.(\d*))?$/;

/** "12.5" at 8 places → 1250000000n. Null for anything that isn't a plain non-negative number with that few decimals. */
export function parseDecimal(text: string, places = PLACES): bigint | null {
  const m = PLAIN.exec(text.trim());
  if (!m) return null;
  const fraction = (m[2] ?? "").replace(/0+$/, "");
  if (fraction.length > places) return null;
  return BigInt(m[1]) * pow10(places) + BigInt(fraction.padEnd(places, "0") || "0");
}

/** A provider's number, rounded to the given places. Only for values that arrive as floats. */
export function fromNumber(value: number, places = PLACES): bigint | null {
  return Number.isFinite(value) && value >= 0 && value < 1e12 ? parseDecimal(value.toFixed(places), places) : null;
}

/** Half away from zero. `b` must be positive. */
export function roundDiv(a: bigint, b: bigint): bigint {
  const two = BigInt(2), half = a < ZERO ? -b : b;
  return (two * a + half) / (two * b);
}

export function formatScaled(value: bigint, places: number, trim = true): string {
  const negative = value < ZERO, digits = (negative ? -value : value).toString().padStart(places + 1, "0");
  const whole = places ? digits.slice(0, -places) : digits;
  let fraction = places ? digits.slice(-places) : "";
  if (trim) fraction = fraction.replace(/0+$/, "");
  return `${negative ? "-" : ""}${whole}${fraction ? `.${fraction}` : ""}`;
}

/** Cents (as a bigint) to "1234.50". */
export const cents = (value: bigint) => formatScaled(value, 2, false);
export const plain = (value: bigint) => formatScaled(value, PLACES);

/** A stored numeric may carry trailing zeros; this is its one spelling. */
export function canonical(text: string | null | undefined): string | null {
  if (text === null || text === undefined) return null;
  const value = parseDecimal(String(text));
  return value === null ? String(text) : plain(value);
}

/** New average cost after buying more. Unknown stays unknown. Arguments are scaled by 8 places. */
export function averageCost(oldQuantity: bigint, oldCost: bigint | null, added: bigint, paid: bigint | null): bigint | null {
  if (oldQuantity === ZERO) return paid;
  if (oldCost === null || paid === null) return null;
  return roundDiv(oldQuantity * oldCost + added * paid, oldQuantity + added);
}

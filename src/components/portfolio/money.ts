const PREFIX: Record<string, string> = { SGD: "S$", USD: "US$", HKD: "HK$", AUD: "A$", CAD: "C$", GBP: "£", EUR: "€", JPY: "¥", CNY: "CN¥", INR: "₹", MYR: "RM", CHF: "CHF ", IDR: "Rp" };
export const HIDDEN = "•••";

/** For display only: the figure is already rounded to the cent by the server. */
export function amountText(value: string | null, currency: string, hidden: boolean, signed = false): string {
  if (value === null) return "—";
  if (hidden) return HIDDEN;
  const n = Number(value), digits = Math.abs(n) >= 10_000 ? 0 : 2;
  const text = Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return `${n < 0 ? "−" : signed && n > 0 ? "+" : ""}${PREFIX[currency] ?? `${currency} `}${text}`;
}

/** A price or quantity as stored, with thousands separators and no rounding away of small figures. */
export function plainText(value: string | null): string {
  if (value === null) return "—";
  const [whole, fraction] = value.split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return fraction ? `${grouped}.${fraction.slice(0, Math.abs(Number(value)) >= 1 ? 4 : 8)}` : grouped;
}
